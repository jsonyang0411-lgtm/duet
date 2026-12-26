// 人群运营 · 编辑老客 (the 「编辑老客」 page, /app-circle/edit-old-customer: ark-app-circle chunk 4313 module 63786): the page's own reading of the five tiers, its validation, the request it
// sends for a tier and the read-back rules. Pure — no browser, no network.
//
// What the page does (read from its code, @10500–19400 of the chunk; none of it has been seen live — the account checked has no such rows, see below). It loads the official crowd list
// (`GET crm/crowd_v2?pageNo=1&pageSize=12&version=10&custom=false`, the first page only) and turns every returned row into a TIER card, 档位一 … 档位五 (`label: crowdDesc`):
//
//   rule = JSON.parse(row.baseCondition)   →   min = Number(rule.children[0].v), max = Number(rule.children[1].v) (NaN for the last tier, which has none)
//   the calculation cycle = Number(rule.children[0].k)   — one select for all five: 近30天 7000049, 近90天 7000050, 近180天 7000051, 近365天 7000052, 历史所有 7000053
//   amounts are 历史支付金额 in whole 元 (an InputNumber with min 0, precision 0); the last tier has no upper bound (「以上」)
//
// Its rules, applied when 确认 is pressed (`_(true)`), tier by tier and between neighbours:
//   every tier needs a lower bound ("请填写金额下限"); every tier but the last needs an upper bound too ("最高档位右区间可不输入（其余档位左右区间都必须填写内容）");
//   lower < upper ("金额下限需小于金额上限"); the tiers climb: the upper bound of a tier may not be above the lower bound of the next ("低档位的金额上限不得高于更高一级的金额下限" — equal is fine,
//   and the ranges need not be contiguous: "允许金额区间不连续").
//
// Then, after a dialog ("人群编辑后，对绑定的优惠券也生效，但不影响已领券的消费者政策核销，只影响后续领券用户，确认编辑人群么?"), ONE `POST /api/edith/crm/crowd` per tier, all five at once with
// Promise.all and no rollback (transform:false, so the keys are the code's):
//
//   {recCrowdInfo: {baseCondition: JSON.stringify({relation: "and", children: [{k: cycle, v: min, o: "GREATER"}, {k: cycle, v: max, o: "LESS_EQUAL"}]}),
//                   overrideCrowdId: row.overrideCrowdId, custom: true, name: "老客",
//                   crowdDesc: "历史支付金额 <min>~<max> 元的用户"  |  "历史支付金额 <min> 元及以上的用户"}}
//
// (the LESS_EQUAL leaf only when max is truthy; amounts printed with thousands separators). The same path without overrideCrowdId is the creation of a custom crowd — another write.
//
// What this tool does with it: ONE tier at a time. The five rows are read, the proposed set of five is put through the page's rules above, and only that tier's request is sent (the
// other four are what they are). It sends nothing unless the five rows can be read as the page reads them — and on the account checked (2026-10-13) they cannot: its official list has the
// five 用户资产 types (了解 兴趣 新客 老客 亲密), each one `EQUAL` tag, with no `ableEdit` and no `overrideCrowdId`, so the page's 编辑 button on those rows is disabled and its 编辑老客 page
// would show them as five meaningless tiers. A row is taken as a tier only with `ableEdit === true` (the page's gate on the official table's 编辑), an `overrideCrowdId` and a rule of the
// page's shape.

import { XhsError, usageError } from '../errors.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]+$/;
const sameId = (a, b) => String(a) === String(b);

export const OLD_CUSTOMER_NAME = '老客';
export const TIER_COUNT = 5;
export const TIER_NAMES = Object.freeze(['档位一', '档位二', '档位三', '档位四', '档位五']);
/** The page's calculation-cycle select (a: value 7000049 … 7000053). */
export const CYCLES = Object.freeze([
    Object.freeze({ code: 7000049, key: '30', label: '近30天' }),
    Object.freeze({ code: 7000050, key: '90', label: '近90天' }),
    Object.freeze({ code: 7000051, key: '180', label: '近180天' }),
    Object.freeze({ code: 7000052, key: '365', label: '近365天' }),
    Object.freeze({ code: 7000053, key: 'all', label: '历史所有' }),
]);
export const CYCLE_KEYS = Object.freeze(CYCLES.map((c) => c.key));
export const cycleLabel = (code) => CYCLES.find((c) => c.code === Number(code))?.label ?? null;
/** The page's confirmation dialog, word for word. */
export const DIALOG = '人群编辑后，对绑定的优惠券也生效，但不影响已领券的消费者政策核销，只影响后续领券用户，确认编辑人群么?';
/** The page's validation messages. */
export const ERRORS = Object.freeze({
    noMin: '请填写金额下限',
    noMax: '最高档位右区间可不输入（其余档位左右区间都必须填写内容）',
    order: '金额下限需小于金额上限',
    over: '低档位的金额上限不得高于更高一级的金额下限',
    under: '高档位的金额下限不得低于更低一级的金额上限',
});

// ── options ──

export function checkTier(value) {
    const t = typeof value === 'string' ? value.trim() : '';
    if (!/^[1-5]$/.test(t)) throw usageError('--tier is required: 1 to 5 (档位一 … 档位五, in the order the page lists them)');
    return Number(t);
}
export function checkAmount(value, name) {
    const t = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{1,15}$/.test(t)) throw usageError(`--${name} must be a whole number of 元, 0 or more (the page's input has precision 0 and min 0)`);
    const n = Number(t);
    if (!Number.isSafeInteger(n)) throw usageError(`--${name} is too large`);
    return n;
}
export function checkCycle(value) {
    const key = typeof value === 'string' ? value.trim() : '';
    const c = CYCLES.find((x) => x.key === key);
    if (!c) throw usageError(`--cycle must be one of ${CYCLE_KEYS.join(' | ')} (近30天 近90天 近180天 近365天 历史所有)`);
    return c.code;
}

// ── the page's sentence and rule ──

/** `toLocaleString("en")` of a whole number: thousands separators. */
export const formatAmount = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** crowdDesc of a tier: the page writes the two-bound form when it pushed two leaves (max truthy), else the open-ended one. */
export const describeTier = (min, max) => (max ? `历史支付金额 ${formatAmount(min)}~${formatAmount(max)} 元的用户` : `历史支付金额 ${formatAmount(min)} 元及以上的用户`);

/** The rule the page builds for a tier. */
export function tierRule({ cycle, min, max }) {
    const children = [{ k: cycle, v: min, o: 'GREATER' }];
    if (max) children.push({ k: cycle, v: max, o: 'LESS_EQUAL' });
    return { relation: 'and', children };
}

/** The request body for one tier, as the page builds it (the keys in the page's order). */
export function overrideBody({ cycle, min, max, overrideCrowdId }) {
    return { recCrowdInfo: { baseCondition: JSON.stringify(tierRule({ cycle, min, max })), overrideCrowdId, custom: true, name: OLD_CUSTOMER_NAME, crowdDesc: describeTier(min, max) } };
}

// ── reading the tiers ──

const validOverrideId = (v) => (typeof v === 'string' && ID.test(v)) || (Number.isSafeInteger(v) && v > 0);

/**
 * The page's rule shape: {relation: "and", children: [GREATER leaf, optional LESS_EQUAL leaf]} over one of the five cycles, with whole-number amounts. `numbers` is the writing form (k and v are
 * numbers, the leaves have exactly k, v, o); reading also takes numeric text (the platform's own rows write "k":"7000056"; the page applies Number()). Null when it is not that shape.
 */
export function ruleShape(rule, { numbers = false } = {}) {
    if (!isObject(rule) || rule.relation !== 'and' || !Array.isArray(rule.children) || rule.children.length < 1 || rule.children.length > 2) return null;
    if (numbers && Object.keys(rule).join() !== 'relation,children') return null;
    const num = (x) => {
        if (typeof x === 'number') return x;
        if (!numbers && typeof x === 'string' && /^\d+$/.test(x.trim())) return Number(x.trim());
        return NaN;
    };
    const leaves = [];
    for (const leaf of rule.children) {
        if (!isObject(leaf) || (numbers && Object.keys(leaf).join() !== 'k,v,o')) return null;
        const k = num(leaf.k);
        const v = num(leaf.v);
        if (!Number.isSafeInteger(k) || !Number.isSafeInteger(v) || v < 0) return null;
        leaves.push({ k, v, o: leaf.o });
    }
    const [low, high] = leaves;
    if (low.o !== 'GREATER' || !CYCLES.some((c) => c.code === low.k)) return null;
    if (high !== undefined && (high.o !== 'LESS_EQUAL' || high.k !== low.k || high.v <= low.v)) return null;
    return { cycle: low.k, min: low.v, max: high === undefined ? null : high.v };
}

/**
 * The official list as the 编辑老客 page loads it (page 1, 12 a page, custom false): the rows with the fields a tier needs. Strict on the envelope; a row's tier-ness is judged later
 * (`tierOf`), because rows that are not tiers are the normal case for an account without the feature.
 */
export function readOfficialRows(data) {
    if (!isObject(data)) throw changed('官方推荐人群: the answer\'s data is not an object');
    if (!Number.isInteger(data.count) || data.count < 0) throw changed(`官方推荐人群: count ${JSON.stringify(data.count)} is not a row count`);
    if (!Array.isArray(data.recCrowdInfoList)) throw changed('官方推荐人群: the answer has no recCrowdInfoList; a missing list is not an empty result');
    const rows = data.recCrowdInfoList.map((c, i) => {
        if (!isObject(c) || c.id === undefined || c.id === null) throw changed(`官方推荐人群 ${i + 1} has no id`);
        if (c.custom !== false) throw new XhsError('SCHEMA_MISMATCH', `官方推荐人群 answered a ${c.custom ? 'custom' : 'non-recommended'} crowd for the recommended tab: the platform did not apply custom=false`, { hint: 'Nothing was returned.' });
        return { position: i + 1, id: c.id, ableEdit: c.ableEdit, overrideCrowdId: c.overrideCrowdId, baseCondition: c.baseCondition, description: typeof c.crowdDesc === 'string' ? c.crowdDesc : null };
    });
    return { count: data.count, rows };
}

/** One row as a tier: {ok: true, position, id, overrideCrowdId, cycle, min, max, description} or {ok: false, position, why: [reasons]}. Reasons name no value. */
export function tierOf(row) {
    const why = [];
    if (row.ableEdit !== true) why.push('ableEdit is not true (the page enables 编辑 only for such a row)');
    if (!validOverrideId(row.overrideCrowdId)) why.push('no overrideCrowdId');
    let rule = row.baseCondition;
    if (typeof rule === 'string') {
        try { rule = JSON.parse(rule); } catch { rule = null; }
    }
    const shape = ruleShape(rule);
    if (!shape) why.push('the rule is not 历史支付金额 > min [<= max] over one of the five cycles');
    // the page's own card: every tier but the last has both bounds, the last is 「以上」 (its upper bound is not an input; a loaded one would be re-sent unseen, so it is not a tier here)
    else if (row.position < TIER_COUNT && shape.max === null) why.push('a tier before the last has no upper bound in its rule');
    else if (row.position === TIER_COUNT && shape.max !== null) why.push('the last tier has an upper bound in its rule (the page shows it as 以上)');
    if (why.length) return { ok: false, position: row.position, why };
    return { ok: true, position: row.position, id: row.id, overrideCrowdId: row.overrideCrowdId, cycle: shape.cycle, min: shape.min, max: shape.max, description: row.description };
}

/** The page's validation of a set of five tiers ({min, max} with null for none): the message of each tier, '' when it is fine. */
export function validateTiers(tiers) {
    const filled = (v) => v !== null && v !== undefined && v !== '';
    const errors = Array(TIER_COUNT).fill('');
    tiers.forEach((t, i) => {
        const last = i === TIER_COUNT - 1;
        if (!filled(t.min)) errors[i] = ERRORS.noMin;
        else if (!(last || filled(t.max))) errors[i] = ERRORS.noMax;
        else if (filled(t.max) && Number(t.min) >= Number(t.max)) errors[i] = ERRORS.order;
    });
    for (let i = 0; i < TIER_COUNT - 1; i += 1) {
        const a = tiers[i];
        const b = tiers[i + 1];
        if (filled(a.max) && filled(b.min) && Number(a.max) > Number(b.min)) {
            errors[i] = ERRORS.over;
            errors[i + 1] = ERRORS.under;
        }
    }
    return errors;
}

const range = (t) => (t.max === null ? `${formatAmount(t.min)} 元及以上` : `${formatAmount(t.min)}~${formatAmount(t.max)} 元`);

/**
 * Before anything is sent. `list` is readOfficialRows' answer. The page needs the five rows of the first page to be five tiers of ONE cycle; the proposed tier goes through its rules together
 * with the other four. At desired when the tier already has this range.
 * @returns {{ conflict?: string, atDesired?: boolean, model?: object[], target?: object }}
 */
export function judgeOldCustomer({ list, tier, min, max, cycle }) {
    if (list.count !== TIER_COUNT || list.rows.length !== TIER_COUNT) {
        return { conflict: `the official crowd list has ${list.count} crowd(s) (${list.rows.length} on the first page of 12): the page's 编辑老客 works on exactly ${TIER_COUNT} tiers, one per row; nothing was sent` };
    }
    const model = list.rows.map(tierOf);
    const bad = model.filter((t) => !t.ok);
    if (bad.length) {
        const reasons = [...new Set(bad.flatMap((t) => t.why))];
        return {
            conflict: `the official crowd list does not hold the ${TIER_COUNT} editable 老客 tiers the page works on — row${bad.length > 1 ? 's' : ''} ${bad.map((t) => t.position).join(', ')}: ${reasons.join('; ')}. `
                + 'This tool writes over a row only when it can read the five rows as the page does; nothing was sent',
        };
    }
    const cycles = new Set(model.map((t) => t.cycle));
    if (cycles.size !== 1) return { conflict: 'the five tiers are not over one calculation cycle (the page has one select for all five); nothing was sent' };
    const current = model[0].cycle;
    if (cycle !== undefined && cycle !== current) {
        return { conflict: `the tiers are over ${cycleLabel(current) ?? current} now, not ${cycleLabel(cycle) ?? cycle}: the page changes the cycle of all five tiers at once (it posts all five), which this one-tier command does not do; nothing was sent` };
    }
    const target = model[tier - 1];
    const proposed = model.map((t, i) => (i === tier - 1 ? { min, max: tier === TIER_COUNT ? null : max } : { min: t.min, max: t.max }));
    const errors = validateTiers(proposed);
    if (errors.some(Boolean)) {
        return {
            conflict: `the page's own rules refuse the five tiers with this change — ${errors.map((e, i) => (e ? `${TIER_NAMES[i]}: ${e}` : null)).filter(Boolean).join('; ')}; nothing was sent`,
            model, target,
        };
    }
    if (target.min === proposed[tier - 1].min && target.max === proposed[tier - 1].max) return { atDesired: true, model, target };
    return { model, target };
}

/** The tiers before and after, as text for the result ("档位三: 100~500 元"). */
export const tiersText = (model) => model.map((t, i) => `${TIER_NAMES[i]}: ${range(t)}`);

/** What must be so after the write: the tier's cycle, range and sentence (null for no upper bound). */
export const requestedAfter = ({ cycle, min, max }) => ({ cycle, min, max: max ? max : null, description: describeTier(min, max) });

/** What the official list after the write says about the tier (found by its overrideCrowdId), and which other tiers moved. */
export function observedAfter({ after, target, before }) {
    const model = after.rows.map(tierOf);
    const mine = model.filter((t) => t.ok && sameId(t.overrideCrowdId, target.overrideCrowdId));
    const row = mine.length === 1 ? mine[0] : null;
    const moved = [];
    for (const old of before) {
        if (sameId(old.overrideCrowdId, target.overrideCrowdId)) continue;
        const now = model.find((t) => t.ok && sameId(t.overrideCrowdId, old.overrideCrowdId));
        if (!now) moved.push(`${TIER_NAMES[old.position - 1]} is no longer readable as a tier`);
        else if (now.min !== old.min || now.max !== old.max || now.cycle !== old.cycle) moved.push(`${TIER_NAMES[old.position - 1]}: ${range(old)} → ${range(now)}`);
    }
    return {
        id: target.overrideCrowdId,
        observed: row ? { cycle: row.cycle, min: row.min, max: row.max, description: row.description } : {},
        moved,
        info: { rowsAfter: after.rows.length, tierFound: row !== null, ...(mine.length > 1 ? { duplicates: mine.length } : {}) },
    };
}

// ── the registry's body check (src/write-guard.mjs) ──

/** The page's override body: exactly its five keys, the tier's rule in the page's form, the sentence the page writes for that range. A problem text or null. */
export function overrideTierProblem(b) {
    const top = Object.keys(b).filter((k) => k !== 'recCrowdInfo');
    if (top.length) return `the body carries ${top.join(', ')} beside recCrowdInfo`;
    const c = b.recCrowdInfo;
    if (!isObject(c)) return 'recCrowdInfo must be an object';
    const want = ['baseCondition', 'overrideCrowdId', 'custom', 'name', 'crowdDesc'];
    const extra = Object.keys(c).filter((k) => !want.includes(k));
    if (extra.length) return `recCrowdInfo carries ${extra.join(', ')}: the 编辑老客 page's request has only ${want.join(', ')}`;
    const missing = want.filter((k) => !(k in c));
    if (missing.length) return `recCrowdInfo has no ${missing.join(', ')}: this is the 编辑老客 write, which names the official crowd it overrides (the same path without overrideCrowdId creates a custom crowd)`;
    if (c.custom !== true) return 'custom must be true, as the page sends it';
    if (c.name !== OLD_CUSTOMER_NAME) return `name must be ${OLD_CUSTOMER_NAME}, as the page sends it`;
    if (!validOverrideId(c.overrideCrowdId)) return 'overrideCrowdId must be the tier row\'s overrideCrowdId (a text or a whole number)';
    if (typeof c.baseCondition !== 'string') return 'baseCondition must be JSON text';
    let rule;
    try { rule = JSON.parse(c.baseCondition); } catch { return 'baseCondition must be JSON text'; }
    const shape = ruleShape(rule, { numbers: true });
    if (!shape) return 'baseCondition must be {relation: "and", children: [{k, v, o: "GREATER"}, optional {k, v, o: "LESS_EQUAL"}]} with a cycle code of the page\'s select as k and whole 元 as v (the upper bound above the lower)';
    if (c.baseCondition !== JSON.stringify(tierRule({ cycle: shape.cycle, min: shape.min, max: shape.max }))) return 'baseCondition must be the compact JSON text of the page\'s rule';
    const sentence = describeTier(shape.min, shape.max);
    return c.crowdDesc === sentence ? null : `crowdDesc must be the page's sentence for this range (${JSON.stringify(sentence)})`;
}
