// Shared pieces of the 满减 (full-discount activity) commands: `fxg moneyoff-activities` (the list with its rows), `fxg moneyoff-detail` (one activity) and
// `fxg moneyoff-disable` (the list row's 「设为失效」). A helper, not a command: no options / help / run, so it is never registered. MODULE-MAP FX-09.
//
// EVIDENCE. One request of the family was captured on the wire (2026-09-28, the 满减 page, capture fxg-moneyoff): GET /marketing/activity/v1/query_full_discount_activity with the query
// activity_status, page, pageSize, _bid, appid (plus the page code's `_`, `s` and the page SDK's signature), answered { code: 0, msg, st: 0, data: { total: 0, page, size } } — EMPTY, no row
// list at all. Everything else here is read from the page's own front-end code (grade B), in the local script store (marketing centre micro-app "kratos", 2026-09-29):
//   - main.72679c3f.js module 84946 (the 满减 service): `q6` lists — GET query_full_discount_activity with `{ ...formValues, page, pageSize, activity_status }` and returns
//     `{ list: response.data.data || [], total: response.data.total || 0 }`: the ROWS are `data.data` (absent in an empty answer, which is what the capture shows) and the count is `data.total`;
//     `b3` reads one — GET get_full_discount_activity with the params it is given; `HX` is the 「设为失效」 write — POST /marketing/activity/v2/disable_product_activity with `{ activity_id }`
//     (note the v2; the v1 path is another, older endpoint); `tu` / `bH` create / update (not offered here).
//   - async/8834.020b1220.js module 59922 (the 满减 list page): the table's columns read activity_name, discounts[{ condition_value, discount }] with activity_type and discount_type,
//     start_time / end_time (as unix seconds: `dayjs.unix(n)`), activity_status, has_failed_operation, last_operate_failed, activity_id (the row key and the id every action takes) and
//     merchant_activity_id; the list's first load asks activity_status 0 (`w.LyA.Unknown`, which the page's status-name table calls 全部; the status filter's own options are 处理中 / 未开始 / 进行中 / 已结束 / 已失效); the
//     row actions by status: 未开始 and 进行中 offer 编辑 / 复制 / 「设为失效」 (and 数据), 已结束 and 已失效 only 查看 / 复制 (/ 数据), 处理中 nothing. 「设为失效」 asks 「将活动设置失效? 确定将该活动设为失效？」,
//     then calls HX(activity_id) and treats `code === 0` as done (「设置活动失效成功」) and refreshes the list; there is no way back on the page (a 已失效 row offers no re-enable).
//   - async/1209.a3425e22.js module 24657 (the activity-data page): `kB.GetFullDiscountActivity({ activity_id }, { statusKey: "code" })` — the API client of main.72679c3f.js, which builds
//     GET get_full_discount_activity with { activity_id, merchant_activity_id, draft_record_id } (undefined ones are dropped) on the axios instance that adds `_bid` and `from_platform=pc` —
//     and reads `data.full_discount_activity` { start_time, end_time, activity_type, discount_type, discounts }; async/2718.0fea4f8d.js (the create / edit page) reads the same object for
//     activity_name, enable_use_coupon (false = 「不允许」 叠加店铺券), merchant_activity_id and activity_products, whose items it builds as { product_id, name, img, stock_num, max_price, min_price,
//     channel_id, channel_type }.
//   - the enums: main.72679c3f.js module 90228 — activity_status 0 Unknown, 1 New, 2 Enable, 3 Expired, 4 Disable, 7 Operating; activity_type 1 Price (满N元), 2 Amount (满N件), 3 MuiltPiece;
//     module 92913 — the status names 1 未开始, 2 进行中, 3 已结束, 4 已失效, 7 处理中 (0 is the filter's 全部) and the type names 2 满N件优惠, 1 满N元优惠 (module 90228 names 3 多件优惠);
//     module 406 — discount_type 1 Discount, 2 FixedPrice, 3 ReducePrice, 4 Gift. The tier text is the page's own formula (the list page and the activity-data page use the same one):
//     满{condition}{元 for Price, 件 otherwise}{打 for Discount, 减 otherwise}{discount}{折 for Discount, 元 otherwise}, with the condition divided by 100 unless the type is Amount (so a price
//     condition is in 分) and the discount divided by 10 for Discount (95 = 9.5折) and by 100 otherwise (分); a tier without both values reads "--" (the list page's placeholder; the activity-data
//     page writes "-"). The division is the page's number-precision helper (`cs`), done here on the digits so that no float rounding enters the text.
//   - the newer list page (the one with the 满N件优惠 / 第N件优惠 tabs) notes 「仅支持查看结束时间距今半年内的活动」: the list shows only activities whose end time is within half a year of now.
// The page's note on the 满N元 type (async/8834.020b1220.js): 「满减工具的满N元优惠玩法已下线，该活动已无法编辑或复制」 — edit and copy are off for it; 「设为失效」 is still offered.
// The page's other tab, 第N件优惠 (query_multi_piece_discount_activity, the multi-piece tool), is a different endpoint and is not read here.
//
// Requests made here (marketing requests of this app carry `_bid=ecom_market_shop` and `appid=1`; the page SDK's signature, the page code's `_` / `s` and its X-Price-Warning-UUID header —
// a uuid made once per page load, main.72679c3f.js module 5358 — are not sent; the module's other marketing reads are answered without them):
//   GET  query_full_discount_activity ?[activity_name=…&]activity_status=…&page=…&pageSize=…&_bid=ecom_market_shop&appid=1   (the captured key order; activity_name is the form's first field)
//   GET  get_full_discount_activity   ?activity_id=…&_bid=ecom_market_shop&from_platform=pc&appid=1                        (the API client's instance adds from_platform)
//   POST /marketing/activity/v2/disable_product_activity ?_bid=ecom_market_shop&appid=1, JSON body { activity_id }          (module 5358's POST helper: axios posts an object as JSON)

import { schemaMismatch, objectField, readJson, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { idText } from './write-common.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID } from './marketing-common.mjs';

export const LIST_PATH = '/marketing/activity/v1/query_full_discount_activity';
export const DETAIL_PATH = '/marketing/activity/v1/get_full_discount_activity';
export const DISABLE_PATH = '/marketing/activity/v2/disable_product_activity';
/** The page's own page size (pageSizeOptions 10 / 20, default 20): the default and the maximum here. */
export const PAGE_SIZE = 20;

/** The status filter: the option names this tool takes and the page's numbers (module 90228). "all" is the list's first load (0, Unknown). */
export const STATUS_FILTER = Object.freeze({ all: 0, 'not-started': 1, active: 2, expired: 3, disabled: 4, processing: 7 });
/** The page's names for a row's activity_status (module 92913). 0 is the filter's 全部, not a row's state: it has no name here. */
export const STATUS_NAMES = Object.freeze({ 1: '未开始', 2: '进行中', 3: '已结束', 4: '已失效', 7: '处理中' });
export const TYPE_NAMES = Object.freeze({ 1: '满N元优惠', 2: '满N件优惠', 3: '多件优惠' });
/** discount_type as the page's enum names it (module 406; the page has no display text for it beyond the tier's 打…折 / 减…元). */
export const DISCOUNT_TYPE_NAMES = Object.freeze({ 1: 'Discount', 2: 'FixedPrice', 3: 'ReducePrice', 4: 'Gift' });

/** The statuses whose row offers 「设为失效」 on the page (未开始, 进行中), and the state the write is for (已失效). */
export const DISABLE_FROM = Object.freeze([1, 2]);
export const DISABLED = 4;

export const nameOrNull = (table, n) => (Object.hasOwn(table, String(n)) ? table[String(n)] : null);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const wholeOrDigits = (v) => Number.isSafeInteger(v) || (typeof v === 'string' && /^\d+$/.test(v));

/**
 * The page's `cs(Number(v), 10 ** places)` on a whole number, as exact decimal text: 9950 / 100 = "99.5", 95 / 10 = "9.5", 100 / 100 = "1". null for a value that is not a whole number
 * (a digit string or a safe integer): the tier is then not turned into text.
 */
export function shiftDown(v, places) {
    let text = null;
    if (Number.isSafeInteger(v)) text = String(v);
    else if (typeof v === 'string' && /^-?\d+$/.test(v)) text = v;
    if (text === null) return null;
    const neg = text.startsWith('-');
    const digits = (neg ? text.slice(1) : text).padStart(places + 1, '0');
    const whole = digits.slice(0, -places).replace(/^0+(?=\d)/, '');
    const frac = digits.slice(-places).replace(/0+$/, '');
    return `${neg && (whole !== '0' || frac) ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/**
 * One tier as the page writes it (see the header): 满{condition}{unit}{verb}{amount}{suffix}; "--" when the tier lacks either value (the page's `t && i` test, JavaScript truthiness: a
 * text "0" is a value, the number 0 is not); null when a value is not a whole number (nothing is guessed).
 */
export function tierText(activityType, discountType, tier) {
    const cond = tier.condition_value;
    const disc = tier.discount;
    if (!cond || !disc) return '--';
    const condition = activityType === 2 ? (wholeOrDigits(cond) ? String(cond) : null) : shiftDown(cond, 2);
    const amount = discountType === 1 ? shiftDown(disc, 1) : shiftDown(disc, 2);
    if (condition === null || amount === null) return null;
    const [verb, suffix] = discountType === 1 ? ['打', '折'] : ['减', '元'];
    return `满${condition}${activityType === 1 ? '元' : '件'}${verb}${amount}${suffix}`;
}

/** The tiers of an activity: the platform's own values and the page's text for each; null when the activity carries no discounts list. */
export function tiersOf(activity) {
    if (!Array.isArray(activity.discounts)) return null;
    return activity.discounts.map((tier) => ({
        conditionValue: tier.condition_value ?? null,
        discount: tier.discount ?? null,
        text: tierText(activity.activity_type, activity.discount_type, tier),
    }));
}

/** Unix seconds (a number or digit text, as the page's dayjs.unix reads it) as Beijing time text; null for 0 / missing / anything else. */
export function secondsText(v) {
    const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
    if (!Number.isSafeInteger(n) || n <= 0) return null;
    return new Date(n * 1000 + 8 * 3600e3).toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * The fields of an activity object (a list row, or the detail's full_discount_activity) that are checked when present: a present field of another type is SCHEMA_MISMATCH, an absent one
 * is null in the projection. Nothing of this object has been seen on the wire; the types are the ones the page's code uses them as.
 */
function checkActivityFields(a, at) {
    const bad = (field, want) => schemaMismatch(at, `"${field}" is ${a[field] === null ? 'null' : Array.isArray(a[field]) ? 'a list' : typeof a[field]}, not ${want} (the page's code reads it as one)`);
    if (a.activity_name !== undefined && typeof a.activity_name !== 'string') throw bad('activity_name', 'text');
    for (const f of ['activity_type', 'discount_type']) if (a[f] !== undefined && !Number.isSafeInteger(a[f])) throw bad(f, 'a whole number');
    for (const f of ['start_time', 'end_time']) if (a[f] !== undefined && !wholeOrDigits(a[f])) throw bad(f, 'unix seconds');
    if (a.merchant_activity_id !== undefined && idText(a.merchant_activity_id) === null && a.merchant_activity_id !== '') throw bad('merchant_activity_id', 'an id');
    if (a.discounts !== undefined && a.discounts !== null) {
        if (!Array.isArray(a.discounts)) throw bad('discounts', 'a list');
        a.discounts.forEach((tier, j) => { if (!isObject(tier)) throw schemaMismatch(at, `discounts[${j}] is not an object`); });
    }
    return a;
}

/** A row of the list: an object with its activity_id (the id every action takes) and its activity_status (a whole number), the rest checked when present. */
export function checkActivityRow(row, at) {
    if (!isObject(row)) throw schemaMismatch(at, 'is not an object');
    if (idText(row.activity_id) === null) throw schemaMismatch(at, 'has no activity_id (the page keys every row and every action by it)');
    if (!Number.isSafeInteger(row.activity_status)) throw schemaMismatch(at, '"activity_status" is missing or not a whole number (the page reads it as one)');
    for (const f of ['has_failed_operation', 'last_operate_failed']) {
        if (row[f] !== undefined && typeof row[f] !== 'boolean') throw schemaMismatch(at, `"${f}" is not true / false`);
    }
    return checkActivityFields(row, at);
}

/** A list row as this tool shows it. */
export function activityRow(row) {
    return {
        activityId: idText(row.activity_id),
        merchantActivityId: row.merchant_activity_id === undefined || row.merchant_activity_id === '' ? null : idText(row.merchant_activity_id),
        name: row.activity_name ?? null,
        status: row.activity_status,
        statusName: nameOrNull(STATUS_NAMES, row.activity_status),
        type: row.activity_type ?? null,
        typeName: nameOrNull(TYPE_NAMES, row.activity_type),
        discountType: row.discount_type ?? null,
        discountTypeName: nameOrNull(DISCOUNT_TYPE_NAMES, row.discount_type),
        tiers: tiersOf(row),
        startTime: secondsText(row.start_time),
        endTime: secondsText(row.end_time),
        hasFailedOperation: row.has_failed_operation ?? null,
        lastOperateFailed: row.last_operate_failed ?? null,
    };
}

/** The list request for one page; `name` (the page's 活动名称 search) only when given. */
export function listRequest(site, { status = 0, name = null, page, pageSize = PAGE_SIZE }) {
    return buildRequest({
        site, path: LIST_PATH,
        query: { ...(name === null ? {} : { activity_name: name }), activity_status: status, page, pageSize, _bid: MARKET_BID, appid: MARKET_APPID },
    });
}

/**
 * One list answer: { code, msg, st, data: { total, page, size, data?: [row…] } }. `data` must be an object and `data.total` a count; the rows are `data.data`, absent in the one answer
 * seen (empty) — absent is no rows, anything else but a list is SCHEMA_MISMATCH. A total of 0 with rows, or a FIRST page with no rows and a positive total (the rows may sit under another
 * field), is SCHEMA_MISMATCH: a contradiction is never read as an empty listing.
 */
export function listPage(json, what, { page = 1 } = {}) {
    const data = objectField(json, 'data', what);
    const total = totalField(data, 'total', what);
    for (const f of ['page', 'size']) {
        if (data[f] !== undefined && !Number.isFinite(data[f])) throw schemaMismatch(what, `"data.${f}" is not a number`);
    }
    if (data.data !== undefined && !Array.isArray(data.data)) throw schemaMismatch(what, `"data.data" is ${data.data === null ? 'null' : typeof data.data}, not the list of activities`);
    const list = data.data ?? [];
    if (total === 0 && list.length > 0) throw schemaMismatch(what, '"data.total" is 0 but "data.data" carries rows');
    if (page === 1 && list.length === 0 && total > 0) {
        throw schemaMismatch(what, `the first page carries no rows (no "data.data") while "data.total" is ${total}; the rows may be under another field`);
    }
    list.forEach((row, i) => checkActivityRow(row, `${what} row ${i}`));
    return { list, total };
}

/** The detail request (the activity-data page's call). */
export function detailRequest(site, activityId) {
    return buildRequest({ site, path: DETAIL_PATH, query: { activity_id: activityId, _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID } });
}

/**
 * One detail answer: { code, msg, data: { full_discount_activity: {…} } }. The activity must be an object; its fields are checked when present; activity_products, when present, is a
 * list of objects that carry a product_id. An answer that names ANOTHER activity_id than the one asked for is SCHEMA_MISMATCH (never shown as the activity asked for).
 */
export function parseDetail(json, activityId, what) {
    const data = objectField(json, 'data', what);
    const activity = objectField(data, 'full_discount_activity', `${what} data`);
    checkActivityFields(activity, `${what} full_discount_activity`);
    if (activity.activity_id !== undefined && idText(activity.activity_id) !== activityId) {
        throw schemaMismatch(what, 'the answer is about another activity than the one asked for');
    }
    if (activity.enable_use_coupon !== undefined && activity.enable_use_coupon !== null && typeof activity.enable_use_coupon !== 'boolean') {
        throw schemaMismatch(what, '"enable_use_coupon" is not true / false');
    }
    if (activity.activity_products !== undefined && activity.activity_products !== null) {
        if (!Array.isArray(activity.activity_products)) throw schemaMismatch(what, '"activity_products" is not a list');
        activity.activity_products.forEach((p, j) => {
            if (!isObject(p) || idText(p.product_id) === null) throw schemaMismatch(what, `activity_products[${j}] has no product_id`);
        });
    }
    return activity;
}

/** The detail as this tool shows it (no image; prices and stock as the platform sends them). */
export function detailOf(activity, activityId) {
    return {
        activityId,
        merchantActivityId: activity.merchant_activity_id === undefined || activity.merchant_activity_id === '' ? null : idText(activity.merchant_activity_id),
        name: activity.activity_name ?? null,
        type: activity.activity_type ?? null,
        typeName: nameOrNull(TYPE_NAMES, activity.activity_type),
        discountType: activity.discount_type ?? null,
        discountTypeName: nameOrNull(DISCOUNT_TYPE_NAMES, activity.discount_type),
        tiers: tiersOf(activity),
        startTime: secondsText(activity.start_time),
        endTime: secondsText(activity.end_time),
        enableUseCoupon: activity.enable_use_coupon ?? null,
        products: Array.isArray(activity.activity_products) ? activity.activity_products.map((p) => ({
            productId: idText(p.product_id), name: p.name ?? null, stockNum: p.stock_num ?? null, minPrice: p.min_price ?? null, maxPrice: p.max_price ?? null,
            channelId: p.channel_id ?? null, channelType: p.channel_type ?? null,
        })) : null,
    };
}

/** The 「设为失效」 body as the page's helper posts it: the row's own activity_id, of the type the list gave it (text stays text, a number stays a number). */
export function disableBody(rowActivityId) {
    return { activity_id: rowActivityId };
}

export function disableRequest(site, rowActivityId) {
    return buildRequest({ site, path: DISABLE_PATH, method: 'POST', query: { _bid: MARKET_BID, appid: MARKET_APPID }, body: disableBody(rowActivityId) });
}

/** The default and the most pages a write command reads to find its activity in the list (20 rows each). */
export const FIND_PAGES = 10;
export const FIND_PAGES_MAX = 50;

/**
 * Find one activity in the list by its id: page after page of the whole list (activity_status 0), PAGE_SIZE rows each, until the row is found, the list ends (a short page, or as many rows
 * as the answer's total) or `maxPages` pages were read. `{ row, pages, scanned, total, complete }`: row is null when it was not found — `complete` says whether the whole list was read (a
 * row not found in a complete list is not in it; not found in an incomplete one is unknown). A wall, a login answer or a changed answer is thrown.
 */
export async function findActivity(t, site, activityId, { maxPages = FIND_PAGES, what = '满减活动' } = {}) {
    let scanned = 0;
    let total = null;
    let firstKey = null;
    for (let page = 1; page <= maxPages; page += 1) {
        const label = `${what} page ${page}`;
        const { list, total: count } = listPage(await readJson(t, site, listRequest(site, { page }), { what: label }), label, { page });
        total = count;
        const key = list.length ? String(idText(list[0].activity_id)) : null;
        if (page > 1 && key !== null && key === firstKey) throw schemaMismatch(label, 'opens with the same first row as page 1; the page parameter is not being honoured');
        if (page === 1) firstKey = key;
        scanned += list.length;
        const row = list.find((r) => idText(r.activity_id) === activityId) ?? null;
        if (row !== null) return { row, pages: page, scanned, total, complete: true };
        if (list.length < PAGE_SIZE || scanned >= total) return { row: null, pages: page, scanned, total, complete: true };
    }
    return { row: null, pages: maxPages, scanned, total, complete: false };
}
