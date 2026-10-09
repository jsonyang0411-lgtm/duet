// `qianchuan shop-plan-excluded`: the products EXCLUDED from the shop's 全店托管 plan(s) (排除商品), read the way the plan pages read them
// (QC-02 the 全店托管 plans, QC-09 the products of a plan). Read only. A caller that is about to create a 商品自选 plan for a product of the shop reads this
// first: the page's own words for deleting such a plan are "删除商品后，若未在全店托管计划中手动排除，该商品及商品下添加的自选素材会自动加入全店探索范围
// （素材同步至自选素材范围）；已排除的商品不会自动加入。" (the plan table's delete dialog AdDeleteModal, uni-pmc index~31.06859b53.js module 11009 @60087;
// the sentence is shown only when `QPb(plan, EG$())` holds — the account has an available 全店托管 plan, of the plan's 抖音号 when the plan has one; EG$ is
// GET /ad/api/creation/v1/shop-prom/get-ad-info → { hasAvailableAd, adInfo }, uni-pmc index~142.36946386.js @43822 — and the plan is not a 全店托管 plan
// itself, `!kco(plan)`, @61059). Which product to pick is the caller's decision; this command only reads.
//
// WHERE THE PAGE KEEPS THE LIST (bundle store qianchuan, read 2026-10-08; "uni-pmc" is the 全域推广 plan table app qc/uni-pmc 1.0.1.1169, "qc-pmc" the newer plan
// table app qc/qc-pmc; offsets are file offsets): there is NO request of its own for the excluded products, and no edit form of a 全店托管 plan in the store
// (the creation form's 排除商品 field, module 621298 of uni-pmc index~150.5b3dc237.js @3503, has create initializers only — BlockProductCreate @3619 and
// BlockProductCreateMultiForOverallShop (全店多品) @3874, both value []). Every page reader takes the list from the PLAN OBJECT it holds, under the key
// `blockedProductIds`, and only for a 全店托管 plan — the page's test for that is `kco` = module 924816's `M = e => !!e?.uniPromShopId` (uni-pmc
// index~144.5409ecb1.js, module @6560, kco exported @6750, M @15561):
//   - the ROI editor of the plan table, `pop` (uni-pmc index~26.0ea00338.js @41991; props adInfo / detailInfo / scene, @43823; `ed = kco(adInfo)` @43882):
//     `blockProductList: ed ? (adInfo?.blockedProductIds) || [] : void 0`, twice (@58569, @58734) — in the list scene adInfo is the table's row;
//   - its newer twin `new-pop` (uni-pmc index~32.cacf31fe.js @28160, `eb = kco(adInfo)` @31654): the same read @34988; its scene is "list" (adInfo = the row) or
//     "adDetail" (adInfo from the plan's detail; the detail scene's caller is outside the store — new-pop is exposed to other apps, index~46 module 456405 @11325);
//   - qc-pmc's ROI drawer (async/266.ba446374c3.js @192315: `blockProductIds: Array.isArray(p.blockedProductIds) ? p.blockedProductIds.map(e => String(e)) : void 0`)
//     and its suggestion input (@195637, next to `isUniPromShop: r(e.uniPromShopId)` @195571).
// All of them hand the list to the ROI / budget suggestion requests; none shows it. The page reads a missing key as "nothing excluded" (`|| []`, or no list at all).
// THE TABLE'S ROW is the row of list-optional, not of list-required: the plan table first builds its rows from list-required (uni-pmc index~160.46a67148.js,
// the row builder `g` @35316 takes `e.data.adInfos` of the answer it is given; `S=g(I,w,!1)` @37529), then asks list-optional with that answer's sessionId
// (`$Lb({SessionID:a,ListAdsModules:x})` @37794) and, when it answers status_code 0, REBUILDS every row from list-optional's adInfos (`S=g(A,[...w,...x],!0)`
// @38194, then `t({list:S,…})`); the table of the 全店托管 shop view does the same (index~158.c8810c57.js: `N=f(i,[…ListAdsModules,…ListAdsOptionalModules],!0)`
// @75374, `setAdList(N,{isOptional:!0})`; `f` builds from `e.data.adInfos` @71245). Only when list-optional fails does the table keep the list-required rows.
// The plan table's detail store (uni-pmc index~160 @47787, store "adDetail") reads a plan's detail with ad-detail-plus (`T8f` = getAdDetailPlus, @47969; the
// path is index~162.7d74bb51.js @67358, the GET @73660) with `{ adid, needCanDeliveryVerticalImage: "1" }`, after ad-detail-basic (`Lgu` @48223); the captured
// requests carry adid alone (besides the account and the page's signature), the form of the other callers of T8f (`T8f({adid})`, uni-pmc index~30.997c778d.js
// @51380, index~32 @31187), and this command sends that captured form.
//
// THE REQUESTS (all grade A: seen on the wire, 2026-09-28):
//   1. the plan table's 全店托管 view, both bid types — POST /ad/api/pmc/v1/uni-promotion/ad/list-required with the flat body of qianchuan uni-campaigns --view
//      shop (uniBody of uni-campaigns.mjs: uniPromShopView 2, smartBidType 0 and 7, today's window), paged as the page pages it. Captured: the 全店托管 view's
//      answer (uni-prom-click.json: its 16 metrics and no ad_cost_status), its row carrying uniPromShopId (text). Skipped with --id.
//   2. after every page of 1 that has rows — POST /ad/api/pmc/v1/uni-promotion/ad/list-optional { _origin_ajax_: 1, SessionID: <that answer's sessionId>,
//      ListAdsModules: the bid type's modules (BIDS of uni-campaigns.mjs), aavid }, the request qianchuan uni-campaigns merges. Captured once, after the
//      全店托管 view's list-required (uni-prom-click.json, 19 modules): its row is a superset of the list-required row (uniPromShopId included). Skipped with --id.
//   3. one plan's detail — GET /ad/api/creation/v1/ad/ad-detail-plus?adid=<plan id>&aavid&gfversion, the request qianchuan campaign-detail sends. Captured for a
//      全店托管 plan (2026-09-28, three captures of one plan: its adDetailInfo carries uniPromShopId, uniPromShopInfo and topPotentialProductIds, 66 keys).
// One request at a time; at most MAX_PLANS details a run.
//
// THE ANSWER, per plan: `blockedProductIds` of up to three objects the page holds for it — the detail's adDetailInfo (the detail view's object), its
// list-required row and its list-optional row (the table's object once list-optional answers) — grade B: the page's code reads that key; the key itself has
// NEVER been seen on the wire. The captured 全店托管 plan carried it neither in its detail (66 keys), nor in its list-required or list-optional row, nor in
// get-config-v2's availableAdInfo, and shop-prom/get-ad-info's adInfo (the account's available 全店托管 plan, captured on the creation page
// create-uni-product.json: userId, adDeliveryType, adId, smartBidType, autoManageCmd) has no such key either: it may be that the platform leaves an empty
// list out, or that the list lives elsewhere — not known. So:
//   - a list in any of them (the elements are ids: digits, or a whole number the platform sent as one, as the page's String(e) allows): the excluded set is
//     known (an empty list is "nothing excluded" — the only way this command says so); `source` names the objects that carried it, `keyMissingIn` the ones
//     read without it;
//   - two lists that are not the same set (a change between the reads, or a platform inconsistency): excluded is null, `disagreement` lists every list, and
//     the result is not complete;
//   - missing (or null) in every object read: SCHEMA_MISMATCH. Never an empty list: on the account whose pages were captured that is what the command
//     answers, unless the platform sends the key;
//   - list-optional that does not answer usably (a refusal, an answer of another shape, no sessionId to ask it with, no row for the plan): that row is
//     UNREAD — named in the plan's `unread`, the result is not complete (a disagreement cannot be ruled out), and when no object read carries the key the
//     plan's excluded is null (unknown), not SCHEMA_MISMATCH. Losing the page, the login or the answer (NO_ANSWER, a wall) still stops the run.
// A row (list-required or list-optional) of the 全店托管 view without uniPromShopId (the page's own shop-plan test), a listed plan whose detail has none, a
// detail of another plan, a list that is not a list or holds something that is not an id: SCHEMA_MISMATCH. list-optional rows of plans list-required did
// not answer are named (optionalOnlyIds) and the result is not complete. A plan given with --id whose detail has no uniPromShopId is not a 全店托管 plan:
// it is reported (shopPlan false, excluded null) and the result is not complete. The page's other per-plan lists (topPotentialProductIds, goodsInfos) are
// NOT exclusions and are not read.
//
// HTTP: no. The detail request answered an EMPTY 200 to a request without the page signature (qianchuan campaign-detail is in HTTP_UNSUPPORTED, 2026-09-29, one
// observation), and so did list-optional (qianchuan uni-campaigns skips it over HTTP); this command refuses --transport http (a usage error, nothing sent),
// like a command of that table.

import { positiveInt } from '../../args.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { beijingDate, objectField, readJson, readList, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS, transportKind } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { isObject, kindOf } from './account-common.mjs';
import { ACCOUNT_OPTIONS, accountGet, accountQuery, checkAccountOption, enumName, mismatch, planPage, qianchuanContext } from './common.mjs';
import { BIDS, VIEWS, uniBody } from './uni-campaigns.mjs';

export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const OPTIONAL_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';
export const DETAIL_PATH = '/ad/api/creation/v1/ad/ad-detail-plus';
/** The key every page reader takes the excluded products from (grade B: never seen on the wire). */
export const KEY = 'blockedProductIds';
/** How many plan details one run reads (a shop has one 全店托管 plan and maybe its 控成本 / 放量 brother: ten is far more than the page shows). */
export const MAX_PLANS = 10;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

const SWITCH = Object.freeze({ 0: 'on', 1: 'off' });
/** The objects a plan's list is read from, in the order they are compared (the first list read is the one reported when they agree). */
const FROM = Object.freeze({
    detail: 'the plan\'s detail (adDetailInfo)',
    'list-required': 'its list-required row in the 全店托管 view',
    'list-optional': 'its list-optional row (the row the plan table holds once list-optional answers)',
});

export const options = {
    id: { type: 'string' }, 'page-size': { type: 'string' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan shop-plan-excluded — the products excluded from the shop's 全店托管 plans (排除商品), as the plan pages read them (read only)

  --id <id>[,<id>…]    read only these plans' details (digits; at most ${MAX_PLANS}) instead of the 全店托管 view of the plan table
  --page-size <n>      plans per listing request (default ${DEFAULT_PAGE_SIZE}, at most ${MAX_PAGE_SIZE})
  --max-pages <n>      stop each listing after this many requests (default 50)
  --aavid <id>         advertiser account (default: the aavid in the open 千川 tab's URL; with 千川 tabs open on several accounts it is the
                       first tab the browser lists, and the run says so on stderr)
  --no-open            do not open a background tab when no 千川 tab is open
  --transport <t>      page (the only one this command has) — the requests are made inside a logged-in 千川 tab of Chrome-Debug, signed by
                       the page; http is refused (a usage error, nothing sent): the plan detail (ad-detail-plus) and list-optional
                       answered an empty 200 to a request without the page signature (2026-09-29)
${PRECHECK_HELP}  --out <file>         write the JSON result to a file

The 全店托管 plans are the rows of the plan table's 全店托管 view (both 控成本投放 and 放量投放: the list-required requests of qianchuan
uni-campaigns --view shop, grade A); each row must carry uniPromShopId, the page's own test for a 全店托管 plan. Every page of rows
is followed by list-optional, as the page does (grade A): the plan table rebuilds its rows from that answer, so its row is the
one the page's readers hold. For each plan one detail is read (GET ${DETAIL_PATH}?adid=…, grade A, the request of
qianchuan campaign-detail) and only its excluded products are projected. There is no request of its own for them: every page
reader (the plan table's ROI editors and the newer table's ROI drawer) takes them from the plan object under "${KEY}" —
grade B, the page's code; the key has NEVER been seen on the wire (the one captured 全店托管 plan carried it neither in its
detail, nor in its list-required or list-optional row, nor in get-config-v2). Read from the detail and from both rows: a list
in any of them (ids as text) is the excluded set, [] meaning nothing excluded; two lists that differ are a disagreement
(excluded null, not complete); missing or null in all of them is SCHEMA_MISMATCH, never "nothing excluded" (the page reads a
missing key as nothing excluded; this command does not). A list-optional that does not answer usably (a refusal, another
shape, no row for the plan) leaves that row unread: the plan names it in unread and the result is not complete.
excludedUnion is the sets of all the plans read together, given only when the result is complete; a shop with no 全店托管
plan in either view (a complete listing) reads no detail and gets []. More than ${MAX_PLANS} plans: the rest are named in
unreadPlans and the result is not complete. With --id, only the details are read and excludedUnion covers only the plans
named; a plan whose detail has no uniPromShopId is not a 全店托管 plan (shopPlan false). The page's delete dialog of a 商品自选
plan says: 删除商品后，若未在全店托管计划中手动排除，该商品…会自动加入全店探索范围；已排除的商品不会自动加入. Which product to promote is
the caller's decision. Not sampled on the platform.
`;

const said = (v) => (typeof v === 'string' ? JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v) : typeof v === 'number' ? `the number ${v}` : kindOf(v));
/** The list and its elements are described without quoting text: an element that is not an id could be a product's title. */
const shapeOf = (v) => (typeof v === 'string' ? `text of ${v.length} character${v.length === 1 ? '' : 's'}` : typeof v === 'number' ? `the number ${v}` : kindOf(v));

/** An id as text: text of digits (no leading zero), or a whole number that holds one exactly; anything else is null. */
const idText = (v) => (typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : null);
/** A plan id of a row (captured as text; it goes into the detail request as it is). */
const planId = idText;

/** A product id as the page holds one (`String(e)`): text of digits, or a whole number the platform sent that holds one exactly. Anything else is SCHEMA_MISMATCH. */
function productId(v, what, at) {
    const id = idText(v);
    if (id === null) throw mismatch(what, `${at} is ${shapeOf(v)}, not a product id (digits, or a whole number that holds one exactly)`);
    return id;
}

/**
 * `blockedProductIds` of one plan object (`where` names it in a message): { present: false } when the key is missing or null (the page would read that as
 * nothing excluded — this command does not), else { present: true, ids (in the platform's order, each once), duplicates (ids that came again) }.
 * Anything but a list of ids is SCHEMA_MISMATCH.
 */
export function blockedOf(obj, what, where) {
    const v = obj?.[KEY];
    if (v === undefined || v === null) return { present: false };
    if (!Array.isArray(v)) throw mismatch(what, `${where} "${KEY}" is ${shapeOf(v)}, not a list`);
    const ids = [];
    const duplicates = [];
    const seen = new Set();
    v.forEach((x, i) => {
        const id = productId(x, what, `${where} ${KEY}[${i}]`);
        if (seen.has(id)) duplicates.push(id);
        else {
            seen.add(id);
            ids.push(id);
        }
    });
    return { present: true, ids, duplicates };
}

/**
 * uniPromShopId, the page's test for a 全店托管 plan (`!!uniPromShopId`): text when present (as captured); missing, null or "" is "not a 全店托管 plan".
 * It is the SHOP's id: only whether it is there is read, and no message quotes it.
 */
function shopIdOf(obj, what, where) {
    const v = obj?.uniPromShopId;
    if (v === undefined || v === null || v === '') return false;
    if (typeof v !== 'string') throw mismatch(what, `${where} "uniPromShopId" is ${kindOf(v)}, not text`);
    return true;
}

function textOrNull(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(what, `adDetailInfo "${field}" is ${said(v)}, not text`);
    return v;
}

function intOrNull(obj, field, what, where = 'adDetailInfo') {
    const v = obj?.[field];
    if (v === undefined || v === null) return null;
    if (!Number.isSafeInteger(v)) throw mismatch(what, `${where} "${field}" is ${said(v)}, not an integer`);
    return v;
}

/**
 * One ad-detail-plus answer for plan `id`, checked as far as this command reads it: the plan, whether it is a 全店托管 plan, the few fields that say which
 * plan it is, and its blockedProductIds. Nothing else of the detail is read (campaign-detail reads the rest).
 */
export function shopDetail(json, id, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const info = data.adDetailInfo;
    if (!isObject(info) || Object.keys(info).length === 0) {
        throw mismatch(what, `the answer carries no plan detail (adDetailInfo is ${isObject(info) ? 'empty' : kindOf(info)}); `
            + `the platform said status_code ${json.status_code ?? '(none)'}${typeof json.message === 'string' && json.message ? ` — ${json.message.slice(0, 120)}` : ''}`);
    }
    if ((typeof info.id !== 'string' && typeof info.id !== 'number') || String(info.id) !== id) {
        throw mismatch(what, `adDetailInfo.id is ${said(info.id)}, not the plan asked for (${id})`);
    }
    const auto = info.autoManageCmd;
    if (auto !== undefined && auto !== null && !isObject(auto)) throw mismatch(what, `adDetailInfo "autoManageCmd" is ${kindOf(auto)}, not an object`);
    const adOptType = intOrNull(info, 'adOptType', what);
    return {
        shopPlan: shopIdOf(info, what, 'adDetailInfo'),
        name: textOrNull(info, 'name', what),
        smartBidType: intOrNull(info, 'smartBidType', what),
        adlabScene: intOrNull(auto, 'adlabScene', what, 'adDetailInfo.autoManageCmd'),
        switch: enumName(SWITCH, adOptType) ?? (adOptType === null ? 'unknown' : `adOptType ${adOptType}`),
        delivery: textOrNull(info, 'adDeliveryName', what),
        blocked: blockedOf(info, what, 'adDetailInfo'),
    };
}

/**
 * list-optional for one page of the listing, as the page asks it: a Map plan id → the rows it answered for that plan (normally one). A platform refusal, an
 * answer of another shape (no data, adInfos not a list, a row without a plan id) or no sessionId to ask with is `error` (the page then keeps the list-required
 * rows; here those rows' list-optional reading is unread); losing the page, the login or the answer is thrown.
 */
async function readOptionalRows(t, site, account, sessionId, modules, what) {
    if (!sessionId) return { byId: null, error: 'list-required answered no sessionId, so list-optional (asked with it) was not asked' };
    const request = buildRequest({
        site, path: OPTIONAL_PATH, method: 'POST', query: accountQuery(account),
        body: { _origin_ajax_: 1, SessionID: sessionId, ListAdsModules: modules, aavid: account.aavid },
    });
    try {
        const json = await readJson(t, site, request, { what });
        const ads = rowsField(objectField(json, 'data', what), 'adInfos', what, { id: 'id' });
        const byId = new Map();
        ads.forEach((ad, i) => {
            const id = planId(ad.id);
            if (id === null) throw mismatch(what, `row ${i} has the id ${said(ad.id)}, not a plan id`);
            if (!byId.has(id)) byId.set(id, []);
            byId.get(id).push(ad);
        });
        return { byId, error: null };
    } catch (err) {
        if (err instanceof DyError && (err.code === 'PLATFORM_ERROR' || err.code === 'SCHEMA_MISMATCH')) return { byId: null, error: err.message };
        throw err;
    }
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const listed = (ids) => ({ ids: [...ids], count: ids.length });
const kinds = (readings) => [...new Set(readings.map((r) => r.from))];
const named = (r) => ({ from: r.from, ...(r.listing ? { listing: r.listing } : {}) });

/**
 * What one plan's readings say together (see the header). `readings` are { from: 'detail' | 'list-required' | 'list-optional', listing?, …blockedOf() }
 * or { from, listing, unread: reason }, the detail's first. Returns the plan entry's excluded fields; throws SCHEMA_MISMATCH when no object read carries the
 * key and none was left unread.
 */
export function excludedOf(id, readings, what) {
    const present = readings.filter((r) => r.present === true);
    const missing = readings.filter((r) => r.present === false);
    const unread = readings.filter((r) => typeof r.unread === 'string');
    if (present.length === 0 && unread.length === 0) {
        const rowsRead = readings.some((r) => r.from !== 'detail');
        throw new DyError('SCHEMA_MISMATCH',
            `${what}: no object read for plan ${id} carries "${KEY}" (missing or null in ${kinds(missing).map((k) => FROM[k]).join(', ')}`
            + `${rowsRead ? '' : '; with --id its rows in the 全店托管 view are not read'}), so its excluded products cannot be read. `
            + 'The page reads a missing key as "nothing excluded"; this command does not: the key has never been seen on the wire (the captured 全店托管 plan carried it nowhere), '
            + 'so its absence may mean an empty list the platform left out, or that the list is not in these answers',
            { hint: 'Nothing was concluded: treat this plan\'s exclusions as unknown, never as none.' });
    }
    const duplicateIds = [...new Set(present.flatMap((r) => r.duplicates))];
    const extra = {
        ...(missing.length ? { keyMissingIn: kinds(missing) } : {}),
        ...(unread.length ? { unread: unread.map((r) => ({ ...named(r), reason: r.unread })) } : {}),
        ...(duplicateIds.length ? { duplicateIds } : {}),
    };
    if (present.length === 0) return { excluded: null, source: null, ...extra };
    const source = kinds(present).join('+');
    if (present.some((r) => !sameSet(r.ids, present[0].ids))) {
        return { excluded: null, source, disagreement: present.map((r) => ({ ...named(r), ...listed(r.ids) })), ...extra };
    }
    return { excluded: listed(present[0].ids), source, ...extra };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const ids = opts.id === undefined ? null : parseIdList(opts.id, { name: 'id', max: MAX_PLANS });
    const pageSize = positiveInt(opts, 'page-size', DEFAULT_PAGE_SIZE);
    if (pageSize > MAX_PAGE_SIZE) throw usageError(`--page-size must be at most ${MAX_PAGE_SIZE}`);
    const maxPages = positiveInt(opts, 'max-pages', 50);
    if (ids !== null && (opts['page-size'] !== undefined || opts['max-pages'] !== undefined)) {
        throw usageError('--page-size and --max-pages apply to the listing; with --id nothing is listed');
    }
    if (transportKind(opts, ctx.env ?? {}, { read: true }) === 'http') {
        throw usageError('qianchuan shop-plan-excluded has no HTTP form: the plan detail (ad-detail-plus) and list-optional answered an empty 200 to a request without the page signature (2026-09-29)',
            'Run it with --transport page (the default when DY_TRANSPORT is not set; with DY_TRANSPORT=http, pass --transport page explicitly).');
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = { site: site.id, command: 'shop-plan-excluded', found: ids === null ? 'table' : 'ids' };
        // the plans, in the order they are read: { id, listed, readings: the rows' readings (list-required, then list-optional, per listing) }
        let targets;
        let listingComplete = true;
        if (ids === null) {
            const end = beijingDate(0, (ctx.now ?? Date.now)());
            result.window = { start: end, end };
            result.listings = [];
            const plansById = new Map();
            const crossDuplicates = [];
            for (const bid of Object.keys(BIDS)) {
                const listing = BIDS[bid].label;
                const label = `推商品 › ${VIEWS.shop.label} › ${listing}`;
                const notes = [];
                // A row of the listing is { id, required } (what readList compares across pages); its list-optional readings are kept beside it.
                const optionalReadings = new Map();
                const list = await readList({
                    name: label, pageSize, limit: null, maxPages, firstPage: 1,
                    readPage: async (page, size) => {
                        const what = `${label} page ${page}`;
                        const request = buildRequest({
                            site, path: LIST_PATH, method: 'POST', query: accountQuery(account),
                            body: uniBody({ aavid: account.aavid, view: 'shop', bid, start: end, end, page, pageSize: size }),
                        });
                        const answer = planPage(await readJson(t, site, request, { what }), what, { totalRequired: true });
                        // every row of this view must be a plan id (it goes into the detail request), a 全店托管 plan by the page's own test, and its list
                        // (when it has one) a list of ids
                        const rows = answer.list.map((ad, i) => {
                            const id = planId(ad.id);
                            if (id === null) throw mismatch(what, `row ${i} of the 全店托管 view has the id ${said(ad.id)}, not a plan id`);
                            if (!shopIdOf(ad, what, `row ${i} (plan ${id})`)) throw mismatch(what, `row ${i} (plan ${id}) of the 全店托管 view has no uniPromShopId: the page would not read it as a 全店托管 plan`);
                            return { id, required: { from: 'list-required', listing, ...blockedOf(ad, what, `row ${i} (plan ${id})`) } };
                        });
                        if (rows.length === 0) return { list: rows, total: answer.total };
                        const owhat = `${what} list-optional`;
                        const optional = await readOptionalRows(t, site, account, answer.sessionId, BIDS[bid].optionalModules, owhat);
                        if (optional.error) notes.push({ page, optionalError: optional.error });
                        for (const r of rows) {
                            const entries = optional.byId?.get(r.id) ?? [];
                            if (optional.error || entries.length === 0) {
                                const reason = optional.error ? `list-optional of page ${page} did not answer usably (listings[].notes)` : 'list-optional answered no row for this plan';
                                optionalReadings.set(r, [{ from: 'list-optional', listing, unread: reason }]);
                                continue;
                            }
                            optionalReadings.set(r, entries.map((ad) => {
                                const where = `the list-optional row of plan ${r.id}`;
                                if (!shopIdOf(ad, owhat, where)) throw mismatch(owhat, `${where} has no uniPromShopId: the page would not read it as a 全店托管 plan`);
                                return { from: 'list-optional', listing, ...blockedOf(ad, owhat, where) };
                            }));
                        }
                        if (optional.byId) {
                            const here = new Set(rows.map((r) => r.id));
                            const only = [...optional.byId.keys()].filter((k) => !here.has(k));
                            if (only.length) notes.push({ page, optionalOnlyIds: only });
                        }
                        return { list: rows, total: answer.total };
                    },
                    rowKey: (r) => r.id,
                });
                // a plan read again in the SAME listing (a shifted page) is already in that listing's duplicateIds; only another listing's plan is a cross
                // duplicate. Every row reading of a plan is kept: excludedOf compares them all.
                const here = new Set();
                for (const r of list.rows) {
                    const readings = [r.required, ...(optionalReadings.get(r) ?? [])];
                    const known = plansById.get(r.id);
                    if (known) {
                        if (!here.has(r.id)) crossDuplicates.push(r.id);
                        known.readings.push(...readings);
                    } else plansById.set(r.id, { id: r.id, listed: true, readings });
                    here.add(r.id);
                }
                const { rows: _rows, ...summary } = list;
                result.listings.push({
                    view: VIEWS.shop.label, bid: listing,
                    request: { mar_goal: 1, uniPromShopView: VIEWS.shop.uniPromShopView, smartBidType: BIDS[bid].smartBidType },
                    ...summary, ...(notes.length ? { notes } : {}),
                });
                listingComplete &&= list.complete && !notes.some((n) => n.optionalOnlyIds);
            }
            if (crossDuplicates.length) {
                result.crossListingDuplicateIds = crossDuplicates;
                listingComplete = false;
            }
            targets = [...plansById.values()];
        } else {
            targets = ids.map((id) => ({ id, listed: false, readings: [] }));
        }
        const unread = targets.slice(MAX_PLANS).map((p) => p.id);
        const plans = [];
        for (const p of targets.slice(0, MAX_PLANS)) {
            const what = `计划 ${p.id} 的详情 ad-detail-plus`;
            const detail = shopDetail(await readJson(t, site, accountGet(site, account, DETAIL_PATH, { adid: p.id }), { what }), p.id, what);
            const head = { id: p.id, name: detail.name, smartBidType: detail.smartBidType, adlabScene: detail.adlabScene, switch: detail.switch, delivery: detail.delivery };
            if (!detail.shopPlan) {
                // a listed plan is a 全店托管 plan by its row: a detail that says otherwise contradicts the view
                if (p.listed) throw mismatch(what, `plan ${p.id} is a row of the 全店托管 view, but its detail has no uniPromShopId`);
                plans.push({ ...head, shopPlan: false, excluded: null, note: 'not a 全店托管 plan: its detail has no uniPromShopId (the page reads excluded products only for a 全店托管 plan)' });
                continue;
            }
            plans.push({ ...head, shopPlan: true, ...excludedOf(p.id, [{ from: 'detail', ...detail.blocked }, ...p.readings], what) });
        }
        const complete = listingComplete && unread.length === 0 && plans.every((p) => p.shopPlan && p.excluded !== null && !p.unread);
        const union = [];
        if (complete) for (const p of plans) for (const id of p.excluded.ids) if (!union.includes(id)) union.push(id);
        return {
            result: {
                ...result,
                shopPlans: plans.filter((p) => p.shopPlan).length,
                plans,
                ...(unread.length ? { unreadPlans: unread } : {}),
                complete,
                excludedUnion: complete ? listed(union) : null,
                ...(ids === null ? {} : { note: 'with --id only the plans named are read: excludedUnion covers them, not necessarily every 全店托管 plan of the shop (run without --id for that)' }),
                evidence: {
                    listing: 'A (the plan table\'s 全店托管 view: the list-required body of qianchuan uni-campaigns --view shop, captured 2026-09-28; its row carries uniPromShopId)',
                    listOptional: 'A (POST list-optional with the listing answer\'s sessionId and the bid type\'s modules, captured 2026-09-28 after the 全店托管 view\'s list-required; the plan table rebuilds its rows from it)',
                    detail: 'A (GET ad-detail-plus?adid, captured 2026-09-28 for a 全店托管 plan)',
                    shopPlanTest: 'A for uniPromShopId being there (rows and detail); B for its meaning (the page\'s kco: !!uniPromShopId)',
                    [KEY]: 'B (read by the plan table\'s ROI editors and the newer table\'s ROI drawer from the plan object — the table\'s row or the detail; never seen on the wire)',
                },
            },
        };
    } finally {
        t.close();
    }
}
