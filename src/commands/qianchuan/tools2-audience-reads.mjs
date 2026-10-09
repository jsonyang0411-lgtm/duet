// Reads around the audience package (QC-12): the plans a package can still be linked to, its invalidated crowds, the platform's district
// reversal and the page's own name check. Read only; each is one GET the page's own code makes (front-end code, grade B, read 2026-09-30):
//   - bindable plans   GET /ad/ecom/marketing/api/v1/audience/getPkgAdList  { Page, PageSize (the page asks 10), pkgId, Keyword, CampaignScene: 0, CampaignID? }
//                      -> data.audiencePackageNotRelatedAds[] (a row carries `id` or `adId`, which the page reads as `e.id || e.adId`), data.pagination.totalNum.
//                      async_Create.e50fa825.js @270382-271602 (getAds), module 63183 (5808.1031394b.js @11900) `p`. CampaignScene 0 is hard-coded by the
//                      page: only 日常销售 plans are offered, and the page's own words say more: 仅支持应用至日常销售-通投-自定义计划中 (search / express /
//                      managed plans are filtered out). 全域 plans (`uni-campaigns`) are not among them.
//   - invalidated crowds  GET agw/targetPkg/getInActiveCrowdOnAudiencePackage { AudiencePackageID } (upgraded) | targetPkg/getInActiveCrowdOnAudiencePackage
//                      { pkgId } (legacy); 8145.471ddc12.js module 74558 @206470 / module 84542 @190700. Answer shape: NOT seen on the wire. The page's own reader (the bind page,
//                      async_Create.e50fa825.js @289298) says `if (!r.data) return` — an answer without data is "no invalidated crowds", nothing is shown — and otherwise reads
//                      `existInActiveCrowd` (by truthiness) and `inActiveRetargetingTags` (`a && a.map(e => ({ id: e.retargetingTag, name: e.name, type: e.inActiveType }))`;
//                      module 39746 setInActiveRetargetingTags does the same), so: no data is an explicit empty result, `data` is otherwise returned as the platform sends it
//                      with the two fields type-checked and projected.
//   - district reversal  GET /ad/api/creation/v1/district/get-districts-reverse { codes (comma list), version, level: 0 } -> data (the page assigns `data` itself
//                      to the region list it submits; module 31701 @208216 `p` and module 71002 `L4`). Answer shape: NOT seen; a list of region codes is what the page
//                      needs, anything else is SCHEMA_MISMATCH.
//   - name check       GET agw/targetPkg/checkIsNameRepeated { Name, campaignType: 1 } (upgraded) | { name, campaignType: 1 } (legacy) -> data.isExisted
//                      (8145 module 74558 and the name validator @546760).
// The HTTP form of these endpoints has not been sampled. Nothing here was answered by the real platform yet: see the evidence requests of the handoff.

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, listOptions, objectField, readJson, readList, rowsField, totalField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, accountGet, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { id as inputId, packageName } from './tools-spec.mjs';
import { AUD_BASE } from './tools-state.mjs';
import { apiHelp, apiOf, apiOptions, common } from './tools-options.mjs';

const site = SITES.qianchuan;

export const BINDABLE_PATH = `${AUD_BASE}getPkgAdList`;
export const DISTRICT_REVERSE_PATH = '/ad/api/creation/v1/district/get-districts-reverse';
export const packagePaths = (api) => (api === 'legacy'
    ? { inactive: '/ad/ecom/marketing/api/v1/targetPkg/getInActiveCrowdOnAudiencePackage', nameCheck: '/ad/ecom/marketing/api/v1/targetPkg/checkIsNameRepeated' }
    : { inactive: '/ad/api/creation/agw/targetPkg/getInActiveCrowdOnAudiencePackage', nameCheck: '/ad/api/creation/agw/targetPkg/checkIsNameRepeated' });

/** The page asks ten plans per request (`ye = 10`, async_Create @260315). */
const PAGE_SIZE_DEFAULT = 10;
const PAGE_SIZE_MAX = 50;

const digitsId = (v, what) => {
    if (typeof v === 'number' || typeof v === 'string') {
        const text = String(v);
        if ((typeof v === 'string' || Number.isSafeInteger(v)) && /^[1-9]\d{0,31}$/.test(text)) return text;
    }
    throw mismatch(what, 'expected an exact positive digit id (a JSON number above 2^53 has already lost its digits)');
};

/** The id of a bindable-plan row: `id` or `adId` as the page reads them; when both are there they must be the same. */
export function bindableRowId(row, what) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) throw mismatch(what, 'row is not an object');
    if (row.id === undefined && row.adId === undefined) throw mismatch(what, 'row carries neither id nor adId');
    const a = row.id === undefined ? null : digitsId(row.id, `${what}.id`);
    const b = row.adId === undefined ? null : digitsId(row.adId, `${what}.adId`);
    if (a !== null && b !== null && a !== b) throw mismatch(what, 'id and adId disagree');
    return a ?? b;
}

/**
 * One answer of getPkgAdList, checked: the rows (each with its `adId` added and all the platform's fields kept; `raw` leaves the rows exactly as sent),
 * their ids, the answer's own total.
 */
export function bindablePage(json, what, { raw = false } = {}) {
    const data = objectField(json, 'data', what);
    const rows = rowsField(data, 'audiencePackageNotRelatedAds', what);
    const total = totalField(objectField(data, 'pagination', what), 'totalNum', what);
    const ids = rows.map((row, i) => bindableRowId(row, `${what} row ${i}`));
    return { list: raw ? rows : rows.map((row, i) => ({ ...row, adId: ids[i] })), ids, total };
}

/** The request of one page of bindable plans. `Page` and `PageSize` are capitalised in this endpoint (the page's own query keys). */
export function bindableQuery(pkgId, page, pageSize, { keyword = '', campaignId = null } = {}) {
    return { Page: page, PageSize: pageSize, pkgId, Keyword: keyword, CampaignScene: 0, ...(campaignId === null ? {} : { CampaignID: campaignId }) };
}

/**
 * Look for `wanted` ids among the plans the platform offers for linking to package `pkgId`, page by page, stopping as soon as all are found.
 * `complete` is true only when the platform's list was read to its end (or to its own total) — an id that is not in a COMPLETE list is not
 * bindable; one that is not found within `maxPages` pages is unknown (the platform decides). The page size is the page's own (10): a server that
 * caps the page size cannot make the paging skip rows.
 */
export async function findBindable(t, account, pkgId, wanted, { maxPages = 10, pageSize = PAGE_SIZE_DEFAULT } = {}) {
    const found = new Set();
    const seen = new Set();
    let total = null;
    let pages = 0;
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `getPkgAdList page ${page}`;
        const answer = bindablePage(await readJson(t, site, accountGet(site, account, BINDABLE_PATH, bindableQuery(pkgId, page, pageSize)), { what }), what);
        pages += 1;
        if (total !== null && total !== answer.total) throw mismatch(what, 'total changed while reading; completeness unknown');
        total = answer.total;
        for (const adId of answer.ids) {
            if (seen.has(adId)) throw mismatch(what, 'duplicate plan across pages; completeness unknown');
            seen.add(adId);
            if (wanted.has(adId)) found.add(adId);
        }
        if (seen.size > total) throw mismatch(what, 'rows exceed the reported total');
        if (found.size === wanted.size) return { found, complete: false, total, pages, exhausted: seen.size === total };
        if (seen.size === total) return { found, complete: true, total, pages, exhausted: true };
        if (answer.list.length === 0) throw mismatch(what, 'an empty page before the total was reached');
    }
    return { found, complete: false, total, pages, exhausted: false };
}

/**
 * The invalidated crowds of a package, as the platform sends them (`data`, an object). The page reads an answer without data as "no invalidated crowds" (async_Create @289298,
 * `if (!r.data) return`): that is an explicit empty result here, flagged `answeredWithoutData`. Otherwise `existInActiveCrowd` must be true or false when it is there and
 * `inActiveRetargetingTags` a list of objects (or null) — what the page reads; anything else is SCHEMA_MISMATCH, never read as "none".
 */
export async function fetchInactiveCrowds(t, account, pkgId, api) {
    const path = packagePaths(api).inactive;
    const query = api === 'legacy' ? { pkgId } : { AudiencePackageID: pkgId };
    const json = await readJson(t, site, accountGet(site, account, path, query), { what: path });
    if (json.data === undefined || json.data === null) return { path, data: { existInActiveCrowd: false, inActiveRetargetingTags: [] }, answeredWithoutData: true };
    const data = objectField(json, 'data', path);
    if (data.existInActiveCrowd !== undefined && typeof data.existInActiveCrowd !== 'boolean') throw mismatch(path, '"existInActiveCrowd" is not true or false');
    const tags = data.inActiveRetargetingTags;
    if (tags !== undefined && tags !== null && (!Array.isArray(tags) || tags.some((row) => row === null || typeof row !== 'object' || Array.isArray(row)))) {
        throw mismatch(path, '"inActiveRetargetingTags" is not a list of objects');
    }
    return { path, data };
}

const idOrNull = (v) => ((typeof v === 'string' || Number.isSafeInteger(v)) && /^[1-9]\d{0,31}$/.test(String(v)) ? String(v) : null);

/** The fields the page reads of an answer, as a flat view: `exists` (existInActiveCrowd, null when the answer does not say) and `crowds` ({ id: retargetingTag, name, type: inActiveType }). */
export function inactiveCrowdsView(data) {
    const tags = Array.isArray(data.inActiveRetargetingTags) ? data.inActiveRetargetingTags : [];
    return {
        exists: typeof data.existInActiveCrowd === 'boolean' ? data.existInActiveCrowd : null,
        crowds: tags.map((row) => ({ id: idOrNull(row.retargetingTag), name: typeof row.name === 'string' ? row.name : null, type: row.inActiveType ?? null })),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The commands

export const bindableAds = {
    options: { ...common, ...LIST_OPTIONS, id: { type: 'string' }, keyword: { type: 'string' }, 'campaign-id': { type: 'string' } },
    help: `dy qianchuan audience-package-bindable-ads — the plans a package can still be linked to (read only)

  --id <id>            the package (exact digit string)
  --keyword <text>     the page's search text (default empty)
  --campaign-id <id>   only plans of this plan group (the page's CampaignID)
${ACCOUNT_HELP}${LIST_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the result

Same request as the 关联计划 page (getPkgAdList, page size 10 as the page; up to ${PAGE_SIZE_MAX} allowed but unverified): ${BINDABLE_PATH} with CampaignScene 0.
The platform offers only 日常销售 · 通投 · 自定义 plans that are not linked yet; 全域 plans (qianchuan uni-campaigns) are not among them, and an account
without such plans answers an empty list. Each row is the platform's own with its "adId" added (the page reads \`id || adId\`; --raw returns the rows exactly as sent). Row fields other than the id
were never seen (nothing was answered yet): they are returned as sent. An empty result means "this package, CampaignScene 0, has no plan left to link".
`,
    async run(opts, ctx) {
        checkAccountOption(opts);
        const paging = listOptions(opts, { defaultPageSize: PAGE_SIZE_DEFAULT, maxPageSize: PAGE_SIZE_MAX });
        const pkgId = inputId(opts.id);
        const keyword = opts.keyword ?? '';
        const campaignId = opts['campaign-id'] === undefined ? null : inputId(opts['campaign-id'], '--campaign-id');
        const t = await makeTransport(site, opts, ctx);
        try {
            const account = await qianchuanContext(t, opts);
            let rowsSoFar = 0;
            const list = await readList({
                name: 'audience-package-bindable-ads', ...paging, firstPage: 1, rowKey: (row) => bindableRowId(row, 'row'),
                readPage: async (page, pageSize) => {
                    const what = `getPkgAdList page ${page}`;
                    const answer = bindablePage(await readJson(t, site, accountGet(site, account, BINDABLE_PATH, bindableQuery(pkgId, page, pageSize, { keyword, campaignId })), { what }), what, { raw: opts.raw === true });
                    rowsSoFar += answer.ids.length;
                    if (rowsSoFar > answer.total) throw mismatch(what, `${rowsSoFar} rows read, more than the answer's own total (${answer.total})`);
                    return answer;
                },
            });
            return { result: { site: site.id, command: 'audience-package-bindable-ads', packageId: pkgId, filters: { keyword, campaignId, campaignScene: 0 }, ...list } };
        } finally { t.close(); }
    },
};

export const inactiveCrowds = {
    options: { ...common, ...apiOptions('audience'), id: { type: 'string' } },
    help: `dy qianchuan audience-package-inactive-crowds — the invalidated crowds of a package (read only)

  --id <id>            the package (exact digit string)
${apiHelp('audience')}${ACCOUNT_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the result

Same request as the package pages (getInActiveCrowdOnAudiencePackage: { AudiencePackageID } upgraded, { pkgId } legacy). The page filters invalidated crowds
out when a package is linked to plans ("所选定向包包含已失效人群包，添加关联计划时会为你自动过滤，此操作将影响绑定该定向包的所有计划"). The answer was never seen
on the wire; the page's own reader (the bind page) says what it takes: an answer without data means no invalidated crowds (so here: "data" is then the explicit empty result and
answeredWithoutData is true), otherwise existInActiveCrowd (true or false) and inActiveRetargetingTags (rows the page reads as retargetingTag, name, inActiveType). "data" is
returned as the platform sends it, with "exists" and "crowds" (id, name, type) as the page reads them; a data that is not an object, a non-Boolean existInActiveCrowd or rows
that are not objects are SCHEMA_MISMATCH.
`,
    async run(opts, ctx) {
        checkAccountOption(opts);
        const pkgId = inputId(opts.id);
        const api = apiOf(opts, 'audience');
        const t = await makeTransport(site, opts, ctx);
        try {
            const account = await qianchuanContext(t, opts);
            const { path, data, answeredWithoutData } = await fetchInactiveCrowds(t, account, pkgId, api);
            return { result: { site: site.id, command: 'audience-package-inactive-crowds', packageId: pkgId, api, path, data, ...inactiveCrowdsView(data),
                ...(answeredWithoutData ? { answeredWithoutData: true, note: 'the platform answered without data; the page reads that as no invalidated crowds' } : {}) } };
        } finally { t.close(); }
    },
};

/** A comma list of region codes: canonical digit strings, unique, at most `max` (a GET carries them all in its URL). */
export function parseCodeList(text, { name = 'codes', max = 800 } = {}) {
    const codes = String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (codes.length === 0) throw usageError(`--${name} needs at least one region code`);
    if (codes.length > max) throw usageError(`--${name} names ${codes.length} codes; a GET carries them in its URL, at most ${max}`);
    for (const c of codes) if (!/^[1-9]\d{0,31}$/.test(c)) throw usageError(`--${name}: "${c.slice(0, 40)}" is not a region code (canonical digits)`);
    if (new Set(codes).size !== codes.length) throw usageError(`--${name} names the same code twice`);
    return codes;
}

export const districtsReverse = {
    options: { ...common, codes: { type: 'string' }, 'region-ver': { type: 'string' } },
    help: `dy qianchuan audience-districts-reverse — the platform's complement of a region selection (read only)

  --codes <a,b,...>    the region codes the operator ticked (canonical digits, unique, at most 800)
  --region-ver <v>     the region version the codes belong to (the "version" of get-all-districts; what \`qianchuan districts\` reports)
${ACCOUNT_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the result

Same request as the page's region reversal: GET ${DISTRICT_REVERSE_PATH} { codes, version, level: 0 }. The page submits the COMPLEMENT of the ticked regions
with areaReverse: true; this returns that complement so it can go into an audience spec ("city": [...], "areaReverse": true, "regionVer": the same version).
The page falls back to a local region table when this call fails; this tool does not: a failed or malformed answer is an error. The answer's shape was never seen:
a list of region codes (strings or safe integers) is what the page needs; anything else is SCHEMA_MISMATCH. The reversal is its own inverse in the page (it
applies the same call again to show the operator's selection), which \`--codes <the list it returned>\` lets you check.
`,
    async run(opts, ctx) {
        checkAccountOption(opts);
        const codes = parseCodeList(opts.codes);
        if (typeof opts['region-ver'] !== 'string' || opts['region-ver'].trim() === '' || opts['region-ver'] !== opts['region-ver'].trim() || opts['region-ver'].length > 40) {
            throw usageError('--region-ver is required (trimmed, at most 40 characters)');
        }
        const version = opts['region-ver'];
        const t = await makeTransport(site, opts, ctx);
        try {
            const account = await qianchuanContext(t, opts);
            const json = await readJson(t, site, accountGet(site, account, DISTRICT_REVERSE_PATH, { codes: codes.join(','), version, level: 0 }), { what: 'get-districts-reverse' });
            if (!Array.isArray(json.data)) throw mismatch('get-districts-reverse', '"data" is not a list of region codes');
            const reversed = json.data.map((v, i) => digitsId(v, `get-districts-reverse data[${i}]`));
            if (new Set(reversed).size !== reversed.length) throw mismatch('get-districts-reverse', 'the list names a region twice');
            return { result: { site: site.id, command: 'audience-districts-reverse', regionVer: version, codes, returned: reversed.length, reversed } };
        } finally { t.close(); }
    },
};

export const nameCheck = {
    options: { ...common, ...apiOptions('audience'), name: { type: 'string' } },
    help: `dy qianchuan audience-package-name-check — the page's own "is this package name taken" check (read only)

  --name <text>        the package name (trimmed, at most 20 characters by the page's count, no emoji)
${apiHelp('audience')}${ACCOUNT_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the result

Same request as the name field of the package form: GET checkIsNameRepeated { Name, campaignType: 1 } (legacy: { name, campaignType: 1 }); the answer's
data.isExisted must be true or false (anything else is SCHEMA_MISMATCH). The write commands do not depend on it: they compare the complete package list.
`,
    async run(opts, ctx) {
        checkAccountOption(opts);
        packageName(opts.name, '--name');
        const api = apiOf(opts, 'audience');
        const t = await makeTransport(site, opts, ctx);
        try {
            const account = await qianchuanContext(t, opts);
            const path = packagePaths(api).nameCheck;
            const json = await readJson(t, site, accountGet(site, account, path, { ...(api === 'legacy' ? { name: opts.name } : { Name: opts.name }), campaignType: 1 }), { what: path });
            const data = objectField(json, 'data', path);
            if (typeof data.isExisted !== 'boolean') throw mismatch(path, '"isExisted" is not true or false');
            return { result: { site: site.id, command: 'audience-package-name-check', api, path, exists: data.isExisted } };
        } finally { t.close(); }
    },
};
