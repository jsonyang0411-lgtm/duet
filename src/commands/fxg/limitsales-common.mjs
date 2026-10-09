// Shared pieces of the 单品直降 / 限时限量购 commands: `fxg limitsales-activities` (the activity list) and `fxg limitsales-disable` (the list row's 「作废」). A helper, not a command: no options /
// help / run, so it is never registered. MODULE-MAP FX-11.
//
// EVIDENCE. Nothing of these requests was captured on the wire: the 限时限量购 page was captured (2026-09-28, capture fxg-limitsales) but it sent no list request — its own code asks
// `CheckNewMerchant({ checkScene: "time_buy" })` first (captured: answered) and, for a shop it calls new, shows a guide with a 「立即新建」 button instead of the list (async/5065.cd3e8387.js
// module 54354). Everything here is read from the page's own front-end code (grade B), in the local script store (marketing centre micro-app "kratos", 2026-09-29):
//   - main.72679c3f.js module 90424 (the 限时限量购 service): `ZV` lists — `kB.ListFlashWithTimeLimit({ ...formValues, campaign_status, shop_stype, page, pageSize })` with campaign_status defaulting
//     to Enabled only when the form has none (the form's initialValue is "", so the first load sends "") and shop_stype to "", returning `{ list: response.data.flash_list || [], total:
//     Number(response.total || 0), isNew: response.data.is_newcome }` — the ROWS are `data.flash_list`, the count is the TOP-LEVEL `total`; `CV` is the row's state change —
//     `kB.SetFlashStatus({ activity_id, status }, { statusKey: "code", retry: 2, … })` (the page itself retries on a timeout message; this tool never retries).
//   - the API client of main.72679c3f.js: ListFlashWithTimeLimit = GET /marketing/promotion/v1/listFlashWithTimeLimit with { title, campaign_status, shop_stype, sort, stype, page, pageSize,
//     kol_uid, begin_time, end_time, product_id, business_code, end_time_head, end_time_tail, tool_scene, with_stock_info } (undefined ones are dropped); SetFlashStatus = POST
//     /marketing/promotion/v1/setFlashStatus with { activity_id, status } (JSON); its axios instance adds `_bid` and `from_platform=pc`.
//   - async/6453.db80a500.js module 83794 (the list): its columns read title, business_code, operate_use_mode, create_source_info, pre_begin_time (shown only when it differs from begin_time),
//     begin_time / end_time (given to dayjs as they come: a date text or milliseconds — not established), products [{ cover, product_name, product_id }] with product_total, shop_stype with
//     config_scope, campaign_status with disabling_description and has_risk_block, campaign_id, merchant_activity_id, renew_result, limit_stock_type; the row key is campaign_id followed by
//     merchant_activity_id; the page notes 「仅支持查看结束时间距今半年内的活动」.
//   - async/9949.5bb60e68.js module 45248 (the search form): 活动名称 (title), 活动状态 (campaign_status: "" 全部, 1 未开始, 2 进行中, 6 处理中, 4 已结束, 3 已失效), 优惠类型 (shop_stype: "" 全部,
//     1 一口价, 2 直降, 3 打折), 商品ID (product_id), 活动类型 (business_code: "" 全部, LimitTime 限时抢购, LimitQuantity 限量抢购, OrdinaryTimeBuy 普通降价促销, AwemeLiteExclusive 抖极专属价);
//     module 73886 (the row actions): 「作废」 (asking 「确定失效活动? 失效活动将影响商品曝光，您确定失效活动吗？」) calls `CV(id, 2)` — the INVALID state of the page's enum (0 NORMAL, 1 OUDATE,
//     2 INVALID, 3 DELETE) — with id = merchant_activity_id when it is not "" (a NEW activity) and otherwise the legacy call `(0,c.v_)("/shop/promotion/setFlashStatus", { campaign_id, status })`
//     (not offered here); after a clean answer the page WAITS ONE SECOND and refreshes the list (「该活动已失效」); 「作废」 is offered for 未开始 (1) and 进行中 (2) only; 处理中 (6) and
//     失效中 (40) rows offer nothing; 已结束 (4) and 已失效 (3) offer 删除 (state 3, not offered here).
//   - the enums: main.72679c3f.js module 40580 — campaign_status -1 ALL, 0 Unknown, 1 New, 2 Enabled, 3 Disabled, 4 Expired, 5 Deleted, 6 Processing, 7 Failed, 8 PartiallyFailed, 40 Invalid,
//     named 全部 / 未知 / 未开始 / 进行中 / 已失效 / 已结束 / 已删除 / 处理中 / 处理失败 / 部分处理失败 / 失效中; shop_stype 1 一口价, 2 直降, 3 打折; module 60844 / 62540 — business_code
//     "" (RealFlash) 限时抢购, OrdinaryTimeBuy 普通降价促销, LimitTime 限时抢购, LimitQuantity 限量抢购 (module 40580 adds AwemeLiteExclusive 抖极专属价); module 41668 — config_scope 0 SKU
//     (规格维度), 1 PRODUCT (商品维度).
//
// Requests made here (the page SDK's signature, the page code's `_` / `s` and its X-Price-Warning-UUID header — a uuid made once per page load, main.72679c3f.js module 5358 — are not
// sent):
//   GET  listFlashWithTimeLimit ?[title=…&]campaign_status=…&shop_stype=…&page=…&pageSize=…[&product_id=…][&business_code=…]&_bid=ecom_market_shop&from_platform=pc&appid=1
//   POST setFlashStatus ?_bid=ecom_market_shop&from_platform=pc&appid=1, JSON body { activity_id, status: 2 }

import { schemaMismatch, objectField, readJson, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { idText } from './write-common.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID } from './marketing-common.mjs';

export const LIST_PATH = '/marketing/promotion/v1/listFlashWithTimeLimit';
export const STATUS_PATH = '/marketing/promotion/v1/setFlashStatus';
/** The page's own page size (pageSizeOptions 10 / 20, default 20): the default and the maximum here. */
export const PAGE_SIZE = 20;
/** The page's INVALID state, what 「作废」 sends. */
export const INVALID = 2;

/** The status filter: the option names this tool takes and what the page's form sends ("" is its 全部, the first load). */
export const STATUS_FILTER = Object.freeze({ all: '', 'not-started': 1, active: 2, processing: 6, expired: 4, disabled: 3 });
/** The page's names for campaign_status (module 40580); -1 is the filter's 全部, not a row's state. */
export const STATUS_NAMES = Object.freeze({ 0: '未知', 1: '未开始', 2: '进行中', 3: '已失效', 4: '已结束', 5: '已删除', 6: '处理中', 7: '处理失败', 8: '部分处理失败', 40: '失效中' });
export const DISCOUNT_FILTER = Object.freeze({ all: '', 'fixed-price': 1, 'straight-down': 2, discount: 3 });
export const DISCOUNT_NAMES = Object.freeze({ 1: '一口价', 2: '直降', 3: '打折' });
export const BUSINESS_FILTER = Object.freeze({ 'limit-time': 'LimitTime', 'limit-quantity': 'LimitQuantity', ordinary: 'OrdinaryTimeBuy', 'aweme-lite': 'AwemeLiteExclusive' });
export const BUSINESS_NAMES = Object.freeze({ '': '限时抢购', RealFlash: '限时抢购', OrdinaryTimeBuy: '普通降价促销', LimitTime: '限时抢购', LimitQuantity: '限量抢购', AwemeLiteExclusive: '抖极专属价' });
export const CONFIG_SCOPE_NAMES = Object.freeze({ 0: '规格维度', 1: '商品维度' });

/** The states whose row offers 「作废」 (未开始, 进行中), the state it is for (已失效), and 失效中 — the platform is already invalidating it. */
export const DISABLE_FROM = Object.freeze([1, 2]);
export const DISABLED = 3;
export const INVALIDATING = 40;

export const nameOrNull = (table, n) => (Object.hasOwn(table, String(n)) ? table[String(n)] : null);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idOrEmpty = (v) => v === '' || idText(v) !== null;

/** The activity id the page's 「作废」 names: merchant_activity_id for a new activity, null for a legacy one (merchant_activity_id ""). */
export const activityIdOf = (row) => (row.merchant_activity_id === '' || row.merchant_activity_id === undefined ? null : idText(row.merchant_activity_id));
/** The page's row key: campaign_id followed by merchant_activity_id. */
export const rowKeyOf = (row) => `${row.campaign_id ?? ''}${row.merchant_activity_id ?? ''}`;

/**
 * A row of the list: an object with a whole-number campaign_status and the ids the page keys it by — merchant_activity_id ("" for a legacy activity) and campaign_id, at least one of them an
 * id. Every other field the page reads is checked when present (a present field of another type is SCHEMA_MISMATCH; absent is null in the projection).
 */
export function checkRow(row, at) {
    if (!isObject(row)) throw schemaMismatch(at, 'is not an object');
    if (!Number.isSafeInteger(row.campaign_status)) throw schemaMismatch(at, '"campaign_status" is missing or not a whole number (the page reads it as one)');
    for (const f of ['merchant_activity_id', 'campaign_id']) {
        if (row[f] !== undefined && !idOrEmpty(row[f])) throw schemaMismatch(at, `"${f}" is not an id (or "")`);
    }
    if (activityIdOf(row) === null && idText(row.campaign_id) === null) throw schemaMismatch(at, 'has neither a merchant_activity_id nor a campaign_id (the page keys every row and every action by them)');
    const bad = (field, want) => schemaMismatch(at, `"${field}" is ${row[field] === null ? 'null' : Array.isArray(row[field]) ? 'a list' : typeof row[field]}, not ${want} (the page's code reads it as one)`);
    for (const f of ['title', 'business_code', 'disabling_description']) if (row[f] !== undefined && typeof row[f] !== 'string') throw bad(f, 'text');
    for (const f of ['shop_stype', 'config_scope', 'product_total', 'limit_stock_type']) if (row[f] !== undefined && row[f] !== null && !Number.isSafeInteger(row[f])) throw bad(f, 'a whole number');
    for (const f of ['has_risk_block', 'has_failed_operation']) if (row[f] !== undefined && typeof row[f] !== 'boolean') throw bad(f, 'true / false');
    for (const f of ['pre_begin_time', 'begin_time', 'end_time']) if (row[f] !== undefined && row[f] !== null && typeof row[f] !== 'string' && !Number.isFinite(row[f])) throw bad(f, 'a time');
    if (row.products !== undefined && row.products !== null) {
        if (!Array.isArray(row.products)) throw bad('products', 'a list');
        row.products.forEach((p, j) => { if (!isObject(p)) throw schemaMismatch(at, `products[${j}] is not an object`); });
    }
    return row;
}

/** A list row as this tool shows it (no cover image; times as the platform sends them). */
export function activityRow(row) {
    return {
        activityId: activityIdOf(row),
        campaignId: idText(row.campaign_id),
        legacy: activityIdOf(row) === null,
        title: row.title ?? null,
        status: row.campaign_status,
        statusName: nameOrNull(STATUS_NAMES, row.campaign_status),
        discountType: row.shop_stype ?? null,
        discountTypeName: nameOrNull(DISCOUNT_NAMES, row.shop_stype),
        businessCode: row.business_code ?? null,
        businessName: typeof row.business_code === 'string' ? nameOrNull(BUSINESS_NAMES, row.business_code) : null,
        configScope: row.config_scope ?? null,
        configScopeName: nameOrNull(CONFIG_SCOPE_NAMES, row.config_scope),
        preBeginTime: row.pre_begin_time ?? null,
        beginTime: row.begin_time ?? null,
        endTime: row.end_time ?? null,
        products: Array.isArray(row.products) ? row.products.map((p) => ({ productId: idText(p.product_id), name: p.product_name ?? null })) : null,
        productTotal: row.product_total ?? null,
        hasRiskBlock: row.has_risk_block ?? null,
        disablingDescription: row.disabling_description ?? null,
        hasFailedOperation: row.has_failed_operation ?? null,
        autoRenew: isObject(row.renew_result) && typeof row.renew_result.renew_switch_on === 'boolean' ? row.renew_result.renew_switch_on : null,
    };
}

/** The list request for one page; the optional filters only when given (the page's form drops what is not filled in). */
export function listRequest(site, { status = '', discount = '', title = null, productId = null, businessCode = null, page, pageSize = PAGE_SIZE }) {
    return buildRequest({
        site, path: LIST_PATH,
        query: {
            ...(title === null ? {} : { title }), campaign_status: status, shop_stype: discount, page, pageSize,
            ...(productId === null ? {} : { product_id: productId }), ...(businessCode === null ? {} : { business_code: businessCode }),
            _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID,
        },
    });
}

/**
 * One list answer: { code, msg, data: { flash_list: [row…], is_newcome }, total }. `data` must be an object; flash_list a list, anything else but a list (or absent) is SCHEMA_MISMATCH;
 * `total` (top level) a count when present (the page reads a missing one as 0; here it is null and the read ends on a short page). flash_list absent is no rows (the page reads `|| []`)
 * only beside a total that says how many there are: an answer with NEITHER a flash_list nor a total confirms nothing (the rows and the count may have moved to other fields) and is
 * SCHEMA_MISMATCH, although the page would show it as an empty list. total 0 with rows, or a FIRST page with no rows and a positive total, is SCHEMA_MISMATCH too: a contradiction is
 * never read as an empty listing.
 */
export function listPage(json, what, { page = 1 } = {}) {
    const data = objectField(json, 'data', what);
    if (data.flash_list !== undefined && !Array.isArray(data.flash_list)) {
        throw schemaMismatch(what, `"data.flash_list" is ${data.flash_list === null ? 'null' : typeof data.flash_list}, not the list of activities`);
    }
    if (data.is_newcome !== undefined && typeof data.is_newcome !== 'boolean') throw schemaMismatch(what, '"data.is_newcome" is not true / false');
    const total = totalField(json, 'total', what, { required: false });
    if (data.flash_list === undefined && total === null) {
        throw schemaMismatch(what, 'carries neither "data.flash_list" nor a top-level "total": nothing in it says how many activities there are (the rows may be under another field)');
    }
    const list = data.flash_list ?? [];
    if (total === 0 && list.length > 0) throw schemaMismatch(what, '"total" is 0 but "data.flash_list" carries rows');
    if (page === 1 && list.length === 0 && total !== null && total > 0) {
        throw schemaMismatch(what, `the first page carries no rows (no "data.flash_list") while "total" is ${total}; the rows may be under another field`);
    }
    list.forEach((row, i) => checkRow(row, `${what} row ${i}`));
    return { list, total, isNewcome: data.is_newcome ?? null };
}

/** The 「作废」 body the page's service sends for a new activity: the row's own merchant_activity_id, of the type the list gave it (text stays text, a number stays a number). */
export function disableBody(rowActivityId) {
    return { activity_id: rowActivityId, status: INVALID };
}

export function disableRequest(site, rowActivityId) {
    return buildRequest({ site, path: STATUS_PATH, method: 'POST', query: { _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID }, body: disableBody(rowActivityId) });
}

/** The default and the most pages a write command reads to find its activity in the list (20 rows each). */
export const FIND_PAGES = 10;
export const FIND_PAGES_MAX = 50;

/**
 * Find one activity in the list (every status, every discount type — the page's first load), page after page, until it is found, the list ends (a short page, or as many rows as the total) or
 * `maxPages` pages were read. It is found by its activity id (merchant_activity_id); failing that, a row whose campaign_id is that number is returned with `byCampaign: true` — a legacy
 * activity, or the campaign id of a new one; the write blocks both (see limitsales-disable). `{ row, byCampaign, pages, scanned, total, complete }`: row null when it was not found, and
 * `complete` says whether the whole list was read. A wall, a login answer or a changed answer is thrown.
 */
export async function findActivity(t, site, id, { maxPages = FIND_PAGES, what = '限时限量购活动' } = {}) {
    let scanned = 0;
    let total = null;
    let firstKey = null;
    let byCampaign = null;
    for (let page = 1; page <= maxPages; page += 1) {
        const label = `${what} page ${page}`;
        const { list, total: count } = listPage(await readJson(t, site, listRequest(site, { page }), { what: label }), label, { page });
        total = count;
        const key = list.length ? rowKeyOf(list[0]) : null;
        if (page > 1 && key !== null && key === firstKey) throw schemaMismatch(label, 'opens with the same first row as page 1; the page parameter is not being honoured');
        if (page === 1) firstKey = key;
        scanned += list.length;
        const row = list.find((r) => activityIdOf(r) === id) ?? null;
        if (row !== null) return { row, byCampaign: false, pages: page, scanned, total, complete: true };
        byCampaign ??= list.find((r) => idText(r.campaign_id) === id) ?? null;
        if (list.length < PAGE_SIZE || (total !== null && scanned >= total)) {
            return { row: byCampaign, byCampaign: byCampaign !== null, pages: page, scanned, total, complete: true };
        }
    }
    return { row: byCampaign, byCampaign: byCampaign !== null, pages: maxPages, scanned, total, complete: false };
}
