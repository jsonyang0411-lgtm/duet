// Shared pieces of the 优惠券 (shop coupon) commands: `fxg coupons` (the coupon list), `fxg coupon-detail` (one coupon) and `fxg coupon-disable` (the list row's 「作废」). A helper, not a
// command: no options / help / run, so it is never registered. MODULE-MAP FX-10.
//
// EVIDENCE GRADE B: nothing of these requests was captured on the wire — the 优惠券 page was captured (2026-09-28, capture fxg-coupon) and its captured requests are other ones (the product-
// activity view, the 精准营销 templates, the marketing data). Everything here is read from the page's own front-end code, in the local script store (marketing centre micro-app "kratos",
// 2026-09-29):
//   - main.72679c3f.js module 51438 (the coupon service): `KV` lists — `U2("/marketing/coupons/v1/list?" + qs.stringify(params), { retry: 2, statusKey: "code", … })` (qs drops what is
//     undefined); `KK(id)` reads one — GET /marketing/coupons/v1/shopcoupons/<id>; `EY(id, body)` posts to /marketing/coupons/v1/shopcoupons/<id> with `{ action }` (and retries a 作废 twice on a
//     timeout message — this tool never retries); module 45482 holds the same paths; the API client's GetCouponDetail builds the same GET (/marketing/coupons/v1/shopcoupons/<metaId>, its
//     draft_record_id dropped when undefined) on the instance that adds `_bid` and `from_platform=pc`.
//   - async/4905.5850f4ad.js (the 优惠券 home page): the list fetcher `zn` sends `{ coupon_info, templateIds, coupon_type_group (0 = All unless a type is chosen), favoured_type (0), status
//     (0 = All when none is given), start_apply_time, end_apply_time, page, size, sort_by_stock (false) }` and reads `{ data: rows, total, exceed, max_amount_limit }` from the answer's TOP
//     level; whenever exceed is true the page shows 「「管理优惠券」仅支持查询最近10000条优惠券数据，…」 above the table. zn's own fallback page is { current: 1, pageSize: 20 } (when it is
//     called without one); the table's first load asks { current: 1, pageSize: 10 } with status 生效中 (3), switches to 全部 when that is empty (「生效中列表为空，已自动切换到全部」), and
//     has a size changer; the search form: 优惠券名称 (coupon_info), 优惠券ID (templateIds, "多个ID用逗号隔开"), 优惠券类型, 优惠方式, 领取时间, 优惠券状态 (0 全部, 3 生效中,
//     13 未开始, 2 已作废, 4 已过期); the columns read coupon_name, coupon_meta_id (the row key and the id every action takes), status, support_type, favoured_type, threshold / credit /
//     discount, coupon_source, start_apply_time / end_apply_time / start_time / expire_time (unix seconds), period_type, valid_period_second, used_amount, apply_record (when a 生效中 coupon has
//     one, the page shows 「该优惠券已参与平台活动，无法作废」), renew_result { renew_switch_on, activity_renew_status, renew_core_activity_id, renew_merchant_activity_id } (the 自动续期
//     switch; for a coupon already renewed the page says 「对该券作废、修改、开关自动续期，不会同步到续期券上」 and names the newest renewal coupon), disable_business_edit and 处理中 (12) rows
//     get no actions at all; the row actions by status: 未生效 (1) 生效 / 编辑 / 复制 /
//     「作废」, 未开始 (13) 编辑 / 复制 / 「作废」, 生效中 (3) 编辑 / 复制 / 「作废」 / 数据, 已作废 (2) and 已过期 (4) 查看 / 复制 / 数据; a 惊喜券 (coupon_source 6) of support_type 4 offers only
//     查看. 「作废」 asks 「确定作废优惠券吗？ 活动作废后，将停止发放该券，已领取的券可继续使用」, posts EY(coupon_meta_id, { action: 1 }) — 1 is DISABLE of the page's enum (1 DISABLE, 2 ENABLE,
//     3 EDIT) — and after a clean answer WAITS ONE SECOND and reloads the list (「作废成功」).
//   - async/8768.06373779.js (the 优惠券详情 page): reads the coupon's coupon_name, kol_uid, adv_id, live_coupon_duration, start_apply_time / end_apply_time, period_type, valid_period /
//     valid_period_second, start_time / expire_time, coupon_source, favoured_type, discount / credit, total_amount with unlimited_stock, max_apply_times with unlimited_user_apply_number, goods,
//     disable_business_edit, coupon_meta_id; its cross-border variant refuses an answer whose data.status is missing. The detail page deserializes the coupon before it shows money, so the
//     units of the detail's own fields are not shown by its code; the list's text function (main.72679c3f.js module 75150) shows them for the list rows: 打{discount ÷ 100 × 10}折 for 21 / 41
//     (so 90 is 9折), 减{credit ÷ 100}元 for 22 / 42, 满{threshold ÷ 100}减{credit ÷ 100} for 23 / 43 — 分 and tenths of a 折 —, a range for a dynamic (is_dynamic) coupon, "-" otherwise; the
//     list's 优惠内容 column uses it for every row but a 惊喜券 (coupon_source 6), whose text another function makes from dynamic_coupon_info (not made here).
//   - the enums (main.72679c3f.js module 78436): status 0 All, 1 Unapply, 2 Abolished, 3 Active, 4 Timeout, 12 IsProcessing, 13 NotBegin, named 全部 / 未生效 / 已作废 / 生效中 / 已过期 / 创建中 /
//     未开始; favoured_type 21 全店通用-折扣券, 22 全店通用-立减券, 23 全店通用-满减券, 41 指定商品-折扣券, 42 指定商品-立减券, 43 指定商品-满减券 (1 / 2 / 3 门店满减 / 直减 / 折扣券); support_type
//     1 商品优惠券, 2 店铺粉丝券, 3 达人粉丝券, 4 全部新客(店铺新人券), 5 全店通用券, … (the page's own names).
// ACCOUNT IDENTIFIERS: the detail carries kol_uid (a creator's id) and adv_id (a 千川 account id) when the coupon has them; they are never shown here — not by the detail, not in a list
// row, not even with --raw (whether list rows carry them is not known: the list page's code never reads them).
//
// Requests made here (the page SDK's signature, the page code's `_` / `s` and its X-Price-Warning-UUID header — a uuid made once per page load, main.72679c3f.js module 5358 — are not
// sent):
//   GET  /marketing/coupons/v1/list ?[coupon_info=…&][templateIds=…&]coupon_type_group=0&favoured_type=0&status=…&page=…&size=…&sort_by_stock=false&_bid=ecom_market_shop&appid=1
//   GET  /marketing/coupons/v1/shopcoupons/<id> ?_bid=ecom_market_shop&from_platform=pc&appid=1
//   POST /marketing/coupons/v1/shopcoupons/<id> ?_bid=ecom_market_shop&appid=1, JSON body { action: 1 }

import { schemaMismatch, objectField, readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { idText } from './write-common.mjs';
import { shiftDown, secondsText } from './moneyoff-common.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID } from './marketing-common.mjs';

export const LIST_PATH = '/marketing/coupons/v1/list';
export const ONE_PATH = '/marketing/coupons/v1/shopcoupons/';
export const onePath = (id) => `${ONE_PATH}${id}`;
/**
 * 20: the list fetcher's own fallback page size (zn uses it when it is called without a page; the page's table asks 10 on its first load and has a size changer) — the default here and
 * the most this tool asks (larger sizes were never tried).
 */
export const PAGE_SIZE = 20;
/** The page's DISABLE action, what 「作废」 sends. */
export const DISABLE_ACTION = 1;

export const STATUS_FILTER = Object.freeze({ all: 0, active: 3, 'not-started': 13, abolished: 2, expired: 4 });
export const STATUS_NAMES = Object.freeze({ 1: '未生效', 2: '已作废', 3: '生效中', 4: '已过期', 12: '创建中', 13: '未开始' });
export const FAVOURED_NAMES = Object.freeze({ 21: '全店通用-折扣券', 22: '全店通用-立减券', 23: '全店通用-满减券', 41: '指定商品-折扣券', 42: '指定商品-立减券', 43: '指定商品-满减券', 2: '门店直减券', 3: '门店折扣券', 1: '门店满减券' });
export const SUPPORT_NAMES = Object.freeze({
    1: '商品优惠券', 2: '店铺粉丝券', 3: '达人粉丝券', 4: '全部新客(店铺新人券)', 5: '全店通用券', 6: '客服专享券', 7: '自有渠道券', 8: '广告单品券', 9: '会员开卡礼', 10: '团长活动券', 11: '达人专属券',
    13: '分享裂变券', 15: '订单商品复购券', 16: '直播投流券', 17: '超市门店券', 18: '超市门店商品券', 19: '人群惊喜优惠', 20: '无忧服务客服券', 21: '单单返券', 23: '电商品牌广告券', 24: '复购券',
    34: '智能优惠券', 301: '领券中心渠道券', 303: '直播时长人气券',
});

/**
 * renew_result.activity_renew_status as the page's enum names it (main.72679c3f.js module 98056: 0 Unknown, 1 NotBegin, 2 Success, 3 Failed, 4 PartiallyFailed); with the switch on the
 * page shows 2 and 4 as 「已续期」 and 3 as 「续期失败」 and, for a renewed coupon, says 「对该券作废、修改、开关自动续期，不会同步到续期券上」 (async/4905.5850f4ad.js).
 */
export const RENEW_STATUS_NAMES = Object.freeze({ 0: 'Unknown', 1: 'NotBegin', 2: 'Success', 3: 'Failed', 4: 'PartiallyFailed' });

/** The states whose row offers 「作废」 (未生效, 未开始, 生效中), and the state it is for (已作废). */
export const DISABLE_FROM = Object.freeze([1, 13, 3]);
export const ABOLISHED = 2;

export const nameOrNull = (table, n) => (Object.hasOwn(table, String(n)) ? table[String(n)] : null);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The keys of a coupon that are account identifiers (kol_uid: a creator's id; adv_id: a 千川 account id): never in a result of these commands, not even with --raw. */
export const ACCOUNT_KEYS = Object.freeze(['kol_uid', 'adv_id']);
/** A coupon object (a list row, the detail's data) without the account identifiers: a copy, its other keys as they came; anything that is not an object as it is. */
export const withoutAccountKeys = (c) => (isObject(c) ? Object.fromEntries(Object.entries(c).filter(([k]) => !ACCOUNT_KEYS.includes(k))) : c);
const wholeOrDigits = (v) => Number.isSafeInteger(v) || (typeof v === 'string' && /^\d+$/.test(v));
/** A money field for the text: undefined when absent, NaN when present but not a whole number (then no text is made: nothing is guessed), else the number. */
const amountOf = (v) => (v === undefined || v === null ? undefined : wholeOrDigits(v) ? Number(v) : NaN);

/** coupon_source of a 惊喜券: Surprise (6) of the page's create-source enum (main.72679c3f.js module 78436, which module 58446 re-exports as Ulm). */
export const SURPRISE_SOURCE = 6;

/**
 * The list row's money text, the page's own function (module 75150): 分 for threshold and credit, tenths of a 折 for discount (90 is 9折); "-" where the page shows "-" (another type, or the
 * value it needs is missing); null for a dynamic coupon (the page shows a range: not made here) and for a value that is not a whole number. Like that function, it takes the type from
 * `type` when the object has that key ("type" in e) and from favoured_type otherwise. Not for a 惊喜券 (coupon_source 6): the list's 优惠内容 column writes it with another function, from
 * dynamic_coupon_info (async/4905.5850f4ad.js, module 1937) — null here, nothing is guessed.
 */
export function discountText(c) {
    if (c.coupon_source === SURPRISE_SOURCE) return null;
    const type = Object.hasOwn(c, 'type') ? c.type : c.favoured_type;
    if (c.is_dynamic === true && (type === 22 || type === 23)) return null;
    const credit = amountOf(c.credit);
    const threshold = amountOf(c.threshold);
    const discount = amountOf(c.discount);
    const used = (type === 21 || type === 41) ? [discount] : (type === 22 || type === 42) ? [credit] : (type === 23 || type === 43) ? [credit, threshold] : [];
    if (used.some((v) => Number.isNaN(v))) return null;
    if ((type === 21 || type === 41) && discount >= 0) return `打${shiftDown(c.discount, 1)}折`;
    if ((type === 22 || type === 42) && credit >= 0) return `减${shiftDown(c.credit, 2)}元`;
    if ((type === 23 || type === 43) && credit >= 0 && threshold >= 0) return `满${shiftDown(c.threshold, 2)}减${shiftDown(c.credit, 2)}`;
    return '-';
}

/** The fields of a coupon (a list row or the detail's data) that are checked when present: a present field of another type is SCHEMA_MISMATCH; an absent one is null in the projection. */
function checkCouponFields(c, at) {
    const bad = (field, want) => schemaMismatch(at, `"${field}" is ${c[field] === null ? 'null' : Array.isArray(c[field]) ? 'a list' : typeof c[field]}, not ${want} (the page's code reads it as one)`);
    if (c.coupon_name !== undefined && typeof c.coupon_name !== 'string') throw bad('coupon_name', 'text');
    for (const f of ['support_type', 'favoured_type', 'coupon_source', 'period_type']) if (c[f] !== undefined && c[f] !== null && !Number.isSafeInteger(c[f])) throw bad(f, 'a whole number');
    for (const f of ['threshold', 'credit', 'discount', 'start_apply_time', 'end_apply_time', 'start_time', 'expire_time', 'used_amount', 'total_amount', 'max_apply_times', 'valid_period_second', 'valid_period']) {
        if (c[f] !== undefined && c[f] !== null && !wholeOrDigits(c[f])) throw bad(f, 'a whole number');
    }
    for (const f of ['disable_business_edit', 'has_failed_operation', 'is_dynamic', 'unlimited_stock', 'unlimited_user_apply_number']) {
        if (c[f] !== undefined && c[f] !== null && typeof c[f] !== 'boolean') throw bad(f, 'true / false');
    }
    if (c.apply_record !== undefined && c.apply_record !== null && !Array.isArray(c.apply_record)) throw bad('apply_record', 'a list');
    if (c.renew_result !== undefined && c.renew_result !== null) {
        if (!isObject(c.renew_result)) throw bad('renew_result', 'an object');
        const r = c.renew_result;
        if (r.renew_switch_on !== undefined && r.renew_switch_on !== null && typeof r.renew_switch_on !== 'boolean') throw schemaMismatch(at, '"renew_result.renew_switch_on" is not true / false (the page reads it as one)');
        if (r.activity_renew_status !== undefined && r.activity_renew_status !== null && !Number.isSafeInteger(r.activity_renew_status)) throw schemaMismatch(at, '"renew_result.activity_renew_status" is not a whole number (the page reads it as one)');
    }
    return c;
}

/** A row of the list: an object with its coupon_meta_id and a whole-number status, the rest checked when present. */
export function checkRow(row, at) {
    if (!isObject(row)) throw schemaMismatch(at, 'is not an object');
    if (idText(row.coupon_meta_id) === null) throw schemaMismatch(at, 'has no coupon_meta_id (the page keys every row and every action by it)');
    if (!Number.isSafeInteger(row.status)) throw schemaMismatch(at, '"status" is missing or not a whole number (the page reads it as one)');
    return checkCouponFields(row, at);
}

/** What a list row and the detail have in common, as this tool shows it. */
function couponFields(c) {
    return {
        name: c.coupon_name ?? null,
        status: c.status ?? null,
        statusName: nameOrNull(STATUS_NAMES, c.status),
        supportType: c.support_type ?? null,
        supportTypeName: nameOrNull(SUPPORT_NAMES, c.support_type),
        favouredType: c.favoured_type ?? null,
        favouredTypeName: nameOrNull(FAVOURED_NAMES, c.favoured_type),
        threshold: c.threshold ?? null,
        credit: c.credit ?? null,
        discount: c.discount ?? null,
        discountText: discountText(c),
        dynamic: c.is_dynamic ?? null,
        couponSource: c.coupon_source ?? null,
        applyStart: secondsText(c.start_apply_time),
        applyEnd: secondsText(c.end_apply_time),
        periodType: c.period_type ?? null,
        useStart: secondsText(c.start_time),
        useEnd: secondsText(c.expire_time),
        validPeriodSecond: c.valid_period_second ?? null,
        totalAmount: c.total_amount ?? null,
        maxApplyTimes: c.max_apply_times ?? null,
        disableBusinessEdit: c.disable_business_edit ?? null,
    };
}

/** A list row as this tool shows it. */
export function couponRow(row) {
    return {
        couponId: idText(row.coupon_meta_id),
        ...couponFields(row),
        usedAmount: row.used_amount ?? null,
        // the page shows its 平台活动 tag for a non-empty apply_record only: null or an empty list is none; a row without the field says nothing
        inPlatformActivity: Array.isArray(row.apply_record) ? row.apply_record.length > 0 : row.apply_record === null ? false : null,
        hasFailedOperation: row.has_failed_operation ?? null,
        // the row's 自动续期 (renew_result, the page's renewal switch and status): absent is null, never a guess
        autoRenew: isObject(row.renew_result) ? row.renew_result.renew_switch_on ?? null : null,
        renewStatus: isObject(row.renew_result) ? row.renew_result.activity_renew_status ?? null : null,
        renewStatusName: isObject(row.renew_result) ? nameOrNull(RENEW_STATUS_NAMES, row.renew_result.activity_renew_status) : null,
    };
}

/** The list request for one page, built in the order the page's qs.stringify writes its object; the name and id searches only when given. */
export function listRequest(site, { status = 0, name = null, ids = null, page, pageSize = PAGE_SIZE }) {
    return buildRequest({
        site, path: LIST_PATH,
        query: {
            ...(name === null ? {} : { coupon_info: name }), ...(ids === null ? {} : { templateIds: ids.join(',') }),
            coupon_type_group: 0, favoured_type: 0, status, page, size: pageSize, sort_by_stock: false, _bid: MARKET_BID, appid: MARKET_APPID,
        },
    });
}

/**
 * One list answer: { code, msg, data: [row…], total, exceed, max_amount_limit } — the rows are the TOP-LEVEL data list (the page hands it to its table as it is), the count the top-level total
 * (missing: null; the page reads it as 0). total 0 with rows, or a FIRST page with no rows and a positive total, is SCHEMA_MISMATCH. `exceed` (true / false, null when absent) is the
 * platform's flag that the list covers only the latest 10000 coupons: see EXCEED_WORDS.
 */
export function listPage(json, what, { page = 1 } = {}) {
    const list = rowsField(json, 'data', what);
    const total = totalField(json, 'total', what, { required: false });
    if (json.exceed !== undefined && typeof json.exceed !== 'boolean') throw schemaMismatch(what, '"exceed" is not true / false');
    if (json.max_amount_limit !== undefined && !Number.isFinite(json.max_amount_limit)) throw schemaMismatch(what, '"max_amount_limit" is not a number');
    if (total === 0 && list.length > 0) throw schemaMismatch(what, '"total" is 0 but "data" carries rows');
    if (page === 1 && list.length === 0 && total !== null && total > 0) throw schemaMismatch(what, `the first page carries no rows while "total" is ${total}`);
    list.forEach((row, i) => checkRow(row, `${what} row ${i}`));
    return { list, total, exceed: json.exceed ?? null };
}

/**
 * What the 优惠券 page says whenever an answer carries exceed: true, whatever the filter (async/4905.5850f4ad.js, an info alert above the table): the list covers only the latest 10000
 * coupons, so an older coupon is in no listing — not in a filtered one, not in the 优惠券ID search.
 */
export const EXCEED_WORDS = '「管理优惠券」仅支持查询最近10000条优惠券数据，若需查看全部历史数据，可在「优惠券数据」中进行查找';

/** The exceed flag of several pages as one: true when any page said true, false when every page that said anything said false, null when none did. */
export const exceedOf = (flags) => (flags.includes(true) ? true : flags.includes(false) ? false : null);

/** The detail request (the 优惠券详情 page's API client call). */
export function detailRequest(site, id) {
    return buildRequest({ site, path: onePath(id), query: { _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID } });
}

/**
 * One detail answer: { …, data: { coupon fields } }. data must be an object with a whole-number status (the detail page's cross-border variant refuses one without it); a coupon_meta_id that is
 * not the one asked for is SCHEMA_MISMATCH; goods, when present, a list.
 */
export function parseDetail(json, id, what) {
    const data = objectField(json, 'data', what);
    if (!Number.isSafeInteger(data.status)) throw schemaMismatch(what, '"data.status" is missing or not a whole number (the detail page refuses an answer without it)');
    if (data.coupon_meta_id !== undefined && idText(data.coupon_meta_id) !== id) throw schemaMismatch(what, 'the answer is about another coupon than the one asked for');
    if (data.goods !== undefined && data.goods !== null && !Array.isArray(data.goods)) throw schemaMismatch(what, '"goods" is not a list');
    return checkCouponFields(data, what);
}

/** The detail as this tool shows it: never kol_uid or adv_id (account identifiers). */
export function detailOf(c, id) {
    const goods = Array.isArray(c.goods) ? c.goods : null;
    return {
        couponId: id,
        ...couponFields(c),
        validPeriod: c.valid_period ?? null,
        unlimitedStock: c.unlimited_stock ?? null,
        unlimitedUserApplyNumber: c.unlimited_user_apply_number ?? null,
        liveCouponDuration: c.live_coupon_duration ?? null,
        goodsCount: goods === null ? null : goods.length,
        goods: goods === null ? null : goods.map((g) => (isObject(g) && idText(g.product_id) !== null ? { productId: idText(g.product_id), name: typeof g.name === 'string' ? g.name : null } : { productId: null, name: null })),
    };
}

/** The 「作废」 body the page posts. */
export function disableBody() {
    return { action: DISABLE_ACTION };
}

export function disableRequest(site, id) {
    return buildRequest({ site, path: onePath(id), method: 'POST', query: { _bid: MARKET_BID, appid: MARKET_APPID }, body: disableBody() });
}

/**
 * One coupon's list row, by the page's own 优惠券ID search (templateIds=<id>): `{ row, exceed }` — row null when the answer lists nothing, the row when it lists exactly that coupon; exceed
 * the answer's flag that the list covers only the latest 10000 coupons (then a coupon not listed may be an older one). Any other coupon in the answer, or the coupon twice, is
 * SCHEMA_MISMATCH — a filter that was not honoured must never be read as "this is the coupon" or "there is none".
 */
export async function findCoupon(t, site, id, { what = '优惠券' } = {}) {
    const { list, total, exceed } = listPage(await readJson(t, site, listRequest(site, { ids: [id], page: 1 }), { what }), what, { page: 1 });
    const others = list.filter((r) => idText(r.coupon_meta_id) !== id).length;
    if (others > 0) throw schemaMismatch(what, `the answer to the 优惠券ID search lists ${others} other coupon(s); the templateIds filter may not have been honoured`);
    if (list.length > 1) throw schemaMismatch(what, 'the answer lists the coupon more than once');
    if (list.length === 0 && total !== null && total > 0) throw schemaMismatch(what, `the list is empty but reports a total of ${total}`);
    return { row: list[0] ?? null, exceed };
}
