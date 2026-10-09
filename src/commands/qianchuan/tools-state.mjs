import { readJson, objectField, rowsField, totalField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet, mismatch } from './common.mjs';
import { rulePage } from './auto-rules.mjs';
import { packagePage } from './audience-packages.mjs';
import { canonical, fingerprint, object } from './tools-spec.mjs';
import { compareAudience } from './tools2-audience-form.mjs';

export const RULE_BASE = '/ad/ecom/marketing/api/v1/automaticRules/';
export const AUD_BASE = '/ad/ecom/marketing/api/v1/audience/';
export const audiencePaths = (api) => api === 'legacy' ? {
    list: '/ad/ecom/marketing/api/v1/targetPkg/list', detail: '/ad/ecom/marketing/api/v1/targetPkg/detail',
    create: '/ad/ecom/marketing/api/v1/targetPkg/create', update: `${AUD_BASE}updatePkg`, delete: `${AUD_BASE}del`,
} : {
    list: '/ad/api/creation/agw/targetPkg/getPkgList', detail: '/ad/api/creation/v1/targetPkg/getTargetPkgDetail',
    create: '/ad/api/creation/v1/targetPkg/createAudiencePackage', update: '/ad/api/creation/audience/update', delete: `${AUD_BASE}del`,
};
export const get = (t, account, path, query = {}) => readJson(t, SITES.qianchuan, accountGet(SITES.qianchuan, account, path, query), { what: path });
export function answerId(v, field) {
    if (typeof v !== 'string' || !/^[1-9]\d{0,31}$/.test(v)) throw mismatch(field, 'expected an exact positive digit string ID');
    return v;
}

// Writes may need to prove absence. Never infer that from a truncated page, changing total or duplicated row.
// The 100-page cap is a read bound, not a platform quota: reaching it fails closed.
async function completePages(readPage, idKey, what) {
    const rows = [], seen = new Set(); let total = null;
    // The rule list also answers the account's rule counters (allowMaxCount, advRuleCount); the page disables 新建 when the count reaches the limit. They ride on the
    // returned list as a property that does not enumerate, so every user of the list is unaffected.
    // The package list answers the account's package ceiling (`upperLimit`, as the platform sent it): the page disables 新建定向包 and 复制 when the count reaches it.
    const keepCounters = (result) => {
        if (result.allowMaxCount !== undefined) Object.defineProperty(rows, 'counters', { value: { allowMaxCount: result.allowMaxCount, advRuleCount: result.advRuleCount }, configurable: true });
        if (result.upperLimit !== undefined) Object.defineProperty(rows, 'upperLimit', { value: result.upperLimit, configurable: true });
    };
    for (let page = 1; page <= 100; page += 1) {
        const result = await readPage(page, 50);
        if (page === 1) keepCounters(result);
        if (!Number.isSafeInteger(result.total) || result.total < 0 || (total !== null && total !== result.total)) throw mismatch(what, 'total changed or is not a safe count');
        total = result.total;
        for (const row of result.list) {
            if (!object(row)) throw mismatch(what, 'row is not an object');
            const id = answerId(row[idKey], `${what}.${idKey}`);
            if (seen.has(id)) throw mismatch(what, 'duplicate IDs across pages; completeness unknown');
            seen.add(id); rows.push(row);
        }
        if (rows.length > total) throw mismatch(what, 'rows exceed reported total');
        if (rows.length === total) return rows;
        if (!result.list.length) throw mismatch(what, 'empty page before total reached');
    }
    throw mismatch(what, '100-page read bound reached; completeness unknown');
}
export async function toolsList(t, account, kind, api = 'upgraded') {
    return completePages(async (page, pageSize) => {
        if (kind === 'rule') return rulePage(await get(t, account, `${RULE_BASE}ruleList`, { page, pageSize }), 'ruleList');
        const need = api === 'legacy' ? 'needRelatedAdCount' : 'NeedRelatedAdCount';
        return packagePage(await get(t, account, audiencePaths(api).list, { page, pageSize, campaignType: 1, [need]: true }), 'getPkgList');
    }, kind === 'rule' ? 'ruleId' : 'id', `${kind} list`);
}
export async function packageAds(t, account, id) {
    return completePages(async (page, pageSize) => {
        const d = objectField(await get(t, account, `${AUD_BASE}adList`, { pkgId: id, page, pageSize }), 'data', 'package ads');
        return { list: rowsField(d, 'audiencePackageRelatedAds', 'package ads'), total: totalField(objectField(d, 'pagination', 'package ads'), 'totalNum', 'package ads') };
    }, 'adId', 'package ads');
}
export const rowId = (kind, row) => row[kind === 'rule' ? 'ruleId' : 'id'];
export const rowName = (kind, row) => row[kind === 'rule' ? 'ruleName' : 'name'];

export async function toolState(t, account, kind, id, api = 'upgraded', listed = null) {
    const list = listed ?? await toolsList(t, account, kind, api);
    const row = list.find((x) => rowId(kind, x) === id);
    if (!row) return null;
    const path = kind === 'rule' ? `${RULE_BASE}getRuleDetail` : audiencePaths(api).detail;
    const d = objectField(await get(t, account, path, kind === 'rule' ? { RuleId: id } : { id }), 'data', path);
    const detail = kind === 'rule' ? objectField(d, 'ruleInfo', path) : d;
    const name = kind === 'rule' ? detail.ruleName : detail.name;
    if (typeof name !== 'string' || name !== rowName(kind, row)) throw mismatch(path, 'detail name disagrees with the selected list row');
    for (const key of kind === 'rule' ? ['ruleId'] : ['id', 'pkgId']) {
        if (detail[key] !== undefined && answerId(detail[key], key) !== id) throw mismatch(path, 'detail ID disagrees with request');
    }
    let linked;
    if (kind === 'rule') {
        if (!Number.isSafeInteger(row.status)) throw mismatch('ruleList', 'missing integer status');
        rowsField(detail, 'conditions', path); rowsField(detail, 'actions', path); objectField(detail, 'executeTime', path);
        const bindings = objectField(await get(t, account, `${RULE_BASE}getRuleBindObjects`, { RuleId: id }), 'data', 'rule bindings');
        linked = rowsField(bindings, 'objectList', 'rule bindings');
        const seen = new Set();
        for (const x of linked) {
            const key = answerId(x?.objectId, 'objectId');
            if (seen.has(key) || x.objectType !== detail.objectType) throw mismatch('rule bindings', 'duplicate ID or mismatched object type');
            seen.add(key);
        }
        if (detail.objectType !== 1 && String(row.bindObjectCount) !== String(linked.length)) throw mismatch('rule bindings', 'list count does not match binding list; completeness unknown');
    } else {
        objectField(detail, 'audience', path);
        if (typeof detail.desc !== 'string') throw mismatch(path, 'missing package description');
        linked = await packageAds(t, account, id);
    }
    const linkedIds = linked.map((x) => x[kind === 'rule' ? 'objectId' : 'adId']).sort();
    // Do not fingerprint volatile counters or spend; guard the definition, status and complete binding set.
    const snapshot = { detail, linkedIds, ...(kind === 'rule' ? { status: row.status } : {}) };
    return { id, detail, linked, linkedIds, status: row.status ?? null, fingerprint: fingerprint(snapshot) };
}

export const ruleDefinition = (state) => ({
    definition: Object.fromEntries(['ruleName', 'objectType', 'executeLogic', 'conditions', 'actions', 'executeTime', 'noticeType', 'noticeTerminals', 'noticeFrequencyRule'].map((key) => [key, state.detail[key]])),
    linkedIds: state.linkedIds,
});

// Normalize only documented representations. Missing requested fields remain missing (never manufactured).
const lower = (k) => k[0].toLowerCase() + k.slice(1);
const ordered = (v) => [...v].sort((a, b) => canonical(a).localeCompare(canonical(b)));
function fields(read, wanted) {
    return Object.fromEntries(Object.entries(wanted).map(([k, v]) => {
        let found = read?.[lower(k)];
        if (['Value', 'LimitValue'].includes(k) && found !== undefined) found = String(found);
        if (k === 'FrequencyCount' && typeof found === 'string' && /^\d+$/.test(found) && Number.isSafeInteger(Number(found))) found = Number(found);
        if (['NoticeType', 'NoticeFrequencyRule'].includes(k) && [0, 1, false, true].includes(found)) found = Boolean(found);
        if (Array.isArray(v) && Array.isArray(found)) found = ordered(found);
        return [k, found];
    }));
}
/**
 * The stored rule against the requested one, field by field. `equal` is what a read-back may call a match; `differences` lists every field that does not
 * (for conditions and actions: each requested item that no stored one matches, and each stored one nobody asked for — they are compared as sets, each item
 * field by field in the platform's lower-case spelling, an omitted optional field must be absent or zero in the stored one); `normalizations` lists the
 * representations that were read as the requested value, each with its evidence grade.
 *
 * Normalisations (grade B: the page's own reader of a stored rule, async_RuleDetail `setDetailToFormValue` @142241, reads an ABSENT notice field as its default
 * — `noticeTerminals` as [] and the two check boxes as unchecked, which its submit sends as 0). A notice field the platform states is compared as it is. Nothing
 * else is ignored: no rule has been read back live yet (the account cannot create rules), so anything the platform spells differently stays a difference.
 */
export function ruleComparison(state, spec) {
    if (!state) return { equal: false, differences: [{ field: '(rule)', requested: 'present', read: null }], normalizations: [] };
    const d = state.detail, differences = [], notes = new Set();
    const diff = (field, requested, read) => differences.push({ field, requested: requested ?? null, read: read ?? null });
    if (d.ruleName !== spec.Name) diff('Name', spec.Name, d.ruleName);
    if (d.objectType !== spec.ObjectType) diff('ObjectType', spec.ObjectType, d.objectType);
    if (d.executeLogic !== spec.ExecuteLogic) diff('ExecuteLogic', spec.ExecuteLogic, d.executeLogic);
    if (spec.ObjectType !== 1 && canonical(ordered(state.linkedIds)) !== canonical(ordered(spec.ObjectIds))) diff('ObjectIds', ordered(spec.ObjectIds), ordered(state.linkedIds));
    const sets = [['Conditions', spec.Conditions, d.conditions, ['ExternalAction', 'DeepExternalAction', 'DeepBidType', 'Options']],
        ['actions', spec.actions, d.actions, ['Value', 'ValueType', 'LimitType', 'LimitValue', 'FrequencyScope', 'FrequencyCount']]];
    for (const [label, requested, stored, optional] of sets) {
        if (!Array.isArray(stored)) { diff(label, requested, stored); continue; }
        const remaining = [...stored];
        for (const item of requested) {
            const at = remaining.findIndex((row) => canonical(fields(row, item)) === canonical(item)
                // An omitted conversion filter/limit is not permission to ignore a retained, active server value.
                && optional.every((key) => Object.hasOwn(item, key) || [undefined, null, 0, '0', ''].includes(row[lower(key)])));
            if (at < 0) diff(`${label}(requested, no stored item matches)`, item, null);
            else remaining.splice(at, 1);
        }
        for (const row of remaining) diff(`${label}(stored, not requested)`, null, row);
    }
    const time = { ...spec.ExecuteTime, ExecuteWeek: ordered(spec.ExecuteTime.ExecuteWeek) };
    const readTime = fields(d.executeTime, time);
    for (const key of Object.keys(time)) if (canonical(readTime[key]) !== canonical(time[key])) diff(`ExecuteTime.${key}`, time[key], readTime[key]);
    const notices = { NoticeType: Boolean(spec.NoticeType), NoticeTerminals: ordered(spec.NoticeTerminals), NoticeFrequencyRule: Boolean(spec.NoticeFrequencyRule) };
    const readNotices = fields(d, notices);
    for (const [key, field, fallback, text] of [['NoticeType', 'noticeType', false, 'false'], ['NoticeTerminals', 'noticeTerminals', [], '[]'], ['NoticeFrequencyRule', 'noticeFrequencyRule', false, 'false']]) {
        if (d[field] === undefined) { readNotices[key] = fallback; notes.add(`B: ${field} absent reads ${text} (the page's reader of a stored rule, and its submit's ?? default)`); }
        if (canonical(readNotices[key]) !== canonical(notices[key])) diff(key, notices[key], readNotices[key]);
    }
    return { equal: differences.length === 0, differences, normalizations: [...notes].sort() };
}
export const ruleMatches = (state, spec) => ruleComparison(state, spec).equal;
/**
 * The stored package against the requested one, field by field (see compareAudience in tools2-audience-form.mjs for what counts as the same:
 * the three representations seen live on 2026-09-30 in standalone basic packages, and the page's own tolerant reading for the fields that were
 * never read back live; nothing else is ignored). `equal` is what a read-back may call a match.
 */
export function audienceComparison(state, spec) {
    if (!state) return { equal: false, differences: [{ field: '(package)', requested: 'present', read: null }], normalizations: [] };
    const compared = compareAudience(state.detail.audience, spec.audience);
    const differences = [...compared.differences];
    if (state.detail.desc !== spec.desc) differences.unshift({ field: 'desc', requested: spec.desc, read: state.detail.desc });
    if (state.detail.name !== spec.name) differences.unshift({ field: 'name', requested: spec.name, read: state.detail.name });
    return { equal: differences.length === 0, differences, normalizations: compared.normalizations };
}
export function audienceMatches(state, spec) {
    return audienceComparison(state, spec).equal;
}
