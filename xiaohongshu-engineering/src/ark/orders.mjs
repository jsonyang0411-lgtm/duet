// 订单 (fulfillmentorderark): list and detail, read only. Pure: request bodies and output fields.
//
// From the 订单管理 page (/app-order/order/query, captured 2026-09-28) and its bundle:
//   POST /api/edith/fulfillment/order/page  {page_no, page_size, status[], time_range_list[{time_type, start_time,
//        end_time}], sort_by{sort_field, desc}, …} → data {packages[], total}   (rows camelCase)
//   POST /api/edith/fulfillment/order/detail {package_id} → data {fulfillment_package}   (snake_case)
// time_type: 3 下单时间 (the page's default: the last 6 months), 8 完成时间, 10 承诺发货时间; days in Beijing time.
//
// The rows carry the buyer's name, phone, address and ID-card fields (userInfo / user_info) and waybill numbers.
// The commands output only the order, amount, SKU and carrier fields below; --raw returns the answer as is.
// The same app has plaintext-decrypt endpoints (work_order/user_info_plaintext, fulfillment-data/decrypt/*):
// this tool never calls them.

import { usageError } from '../errors.mjs';
import { addMonths, beijingDayEnd, beijingDayStart, checkDate, todayInShanghai } from '../dates.mjs';

export const ORDER_PATHS = Object.freeze({ page: 'edith:/fulfillment/order/page', detail: 'edith:/fulfillment/order/detail', stats: 'edith:/fulfillment/order_stats' });
export const ORDER_APP = 'fulfillmentorderark';
export const TIME_TYPE = Object.freeze({ ordered: 3, finished: 8, 'promise-ship': 10 });

/**
 * The unit of the money fields (actual_paid, sku_sold_price, shipping_fee …): 元. Checked 2026-09-29 on every order line of the account: the item SKU's
 * price on the item list (in 分) is exactly 100 × the line's sku_raw_price (nine SKUs, each an exact factor of 100), and the after-sales module's amounts for the same
 * orders are the same numbers. Until 2026-09-29 this tool's help, README and notes called the order amounts
 * 分; that was wrong by a factor of 100 (docs/VALIDATION.md §二十五).
 */
export const ORDER_UNITS = Object.freeze({ money: '元 — a line whose SKU is priced 12900 分 on the item list shows 129 here (checked on nine SKUs: the item price is exactly 100 times the line\'s raw price)' });

/** Status codes the order page's own tabs count with (fulfillmentorderark bundle, getCountParams). */
export const ORDER_TABS = Object.freeze({
    'wait-pay': { label: '待付款', status: [1] },
    'wait-delivery': { label: '待发货', status: [4, 5] },
    'partial-delivery': { label: '部分发货', status: [55] },
    shipped: { label: '已发货待签收', status: [6] },
    finished: { label: '已完成', status: [7, 71] },
});
/**
 * The status codes of an order and what the order page calls them. A row's own `statusDesc` is the platform's word and is what a caller should read; this table is
 * how the page groups the codes into tabs (fulfillmentorderark chunk 822, `all` = 1,2,21,26,31,4,5,55,6,65,7,71,997,998; the 已完成 tab holds 7 and 71) and, for the codes
 * this account has orders of, the row's own word (checked 2026-09-29 on every order of the account: 65 已签收, 7 已完成, 71 已关闭, 998 已取消). 31 and 997 are in the page's
 * 全部 list with no tab and no name there; the account has none, so they have none here either.
 */
export const ORDER_STATUS_NAMES = Object.freeze({ 1: '待付款', 2: '已支付', 21: '已支付', 26: '海关申报中', 4: '待发货', 5: '待发货', 55: '部分发货', 6: '已发货待签收', 65: '已签收', 7: '已完成', 71: '已关闭', 998: '已取消' });
/** Every status code of the page's own 全部 list. */
export const KNOWN_STATUS = Object.freeze([1, 2, 4, 5, 6, 7, 21, 26, 31, 55, 65, 71, 997, 998]);

/**
 * Status codes from --status values and/or a --tab preset. Integers only; codes outside KNOWN_STATUS are
 * returned in `unknown` (sent as given — the caller decides — but worth a warning).
 */
export function statusCodes({ status = [], tab } = {}) {
    const codes = [];
    for (const v of status) {
        const text = String(v).trim();
        if (!/^\d+$/.test(text)) throw usageError(`--status takes integer codes (got "${v}")`);
        codes.push(Number(text));
    }
    if (tab !== undefined) {
        const preset = ORDER_TABS[tab];
        if (!preset) throw usageError(`--tab must be one of ${Object.keys(ORDER_TABS).join(', ')}`);
        codes.push(...preset.status);
    }
    const unique = [...new Set(codes)];
    return { codes: unique, unknown: unique.filter((c) => !KNOWN_STATUS.includes(c)) };
}

/**
 * The time window: whole Beijing days. Neither given: the page's default, six months back from today (dayjs
 * month arithmetic: 08-31 → 02-28). Only --end: six months back from it. Only --start: up to today.
 */
export function orderWindow({ start, end, now } = {}) {
    const today = todayInShanghai(now);
    if (start !== undefined) checkDate('start', start);
    if (end !== undefined) checkDate('end', end);
    const e = end ?? today;
    const s = start ?? addMonths(e, -6);
    if (e < s) throw usageError('--end is before --start');
    return { start: s, end: e };
}

/** Kept for callers of the first version. */
export function defaultWindow(now = new Date()) {
    return orderWindow({ now });
}
export { beijingDayStart, beijingDayEnd };

/** The list body as the order page sends it (captured 2026-09-28), with the caller's filters. */
export function orderPageBody({ status = [], tab, timeType = 'ordered', start, end, pageNo = 1, pageSize = 20, now } = {}) {
    const tt = TIME_TYPE[timeType];
    if (tt === undefined) throw usageError(`--time-type must be one of ${Object.keys(TIME_TYPE).join(', ')}`);
    const { codes } = statusCodes({ status, tab });
    const win = orderWindow({ start, end, now });
    return {
        page_no: pageNo,
        page_size: pageSize,
        order_tag_list: [],
        order_type_list: [],
        status: codes,
        time_range_list: [{ time_type: tt, start_time: beijingDayStart(win.start), end_time: beijingDayEnd(win.end) }],
        seller_mark_priority_list: [],
        seller_mark_note_status_list: [],
        overdue_status: -2,
        sort_by: { sort_field: 'ordered_at', desc: true },
        need_declare_info: true,
        need_declare_times: true,
        allow_es_fallback: true,
    };
}

export const ORDER_FIELDS = Object.freeze([
    'packageId', 'orderId', 'status', 'statusDesc', 'type', 'typeDesc', 'orderedAt', 'paidAt', 'updatedAt',
    'promiseLastShipAt', 'expectedFinishTime', 'afterSaleStatus', 'afterSaleStatusDesc', 'totalOrderAmount', 'actualPaid',
    'actualSellerReceiveAmount', 'discountedAmount', 'sellerDiscountAmount', 'redDiscountAmount', 'allowance', 'shippingFee',
    'originShippingFee', 'totalChangedOrderAmount', 'logisticsType', 'expressCompanyName', 'overdueStatus', 'cancelSource',
    'orderTagList', 'presaleType', 'warehouseDesc',
]);
export const ORDER_SKU_FIELDS = Object.freeze([
    'skuId', 'itemId', 'skuName', 'displayName', 'skuSpecification', 'skuQuantity', 'skuRawPrice', 'skuSoldPrice',
    'skuTotalPaidAmount', 'skuTotalMerchantDiscount', 'skuTotalRedDiscount', 'afterSaleStatus', 'afterSaleStatusDesc', 'shipped',
]);
export const DETAIL_FIELDS = Object.freeze([
    'package_id', 'status', 'status_desc', 'type', 'type_desc', 'ordered_at', 'paid_at', 'confirmed_at', 'shipped_at',
    'latest_shipped_at', 'promise_last_ship_at', 'expected_finish_time', 'after_sale_status', 'after_sale_status_desc',
    'total_order_amount', 'actual_paid', 'actual_seller_receive_amount', 'merchant_discount_amount', 'red_discount_amount',
    'out_promotion_amount', 'shipping_fee', 'origin_shipping_fee', 'total_changed_order_amount', 'logistics_type',
    'express_company_name', 'overdue_status', 'cancel_source', 'order_tag_list', 'presale_info',
]);
export const DETAIL_SKU_FIELDS = Object.freeze([
    'sku_id', 'sku_name', 'display_name', 'sku_specification', 'sku_quantity', 'sku_raw_price', 'sku_sold_price',
    'sku_total_paid_amount', 'sku_total_merchant_discount', 'sku_total_red_discount', 'after_sale_status', 'after_sale_status_desc',
    'shipped', 'can_ship', 'cannot_ship_reason',
]);

const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

export function orderRow(pkg) {
    return { ...pick(pkg, ORDER_FIELDS), skus: (pkg?.skus ?? []).map((s) => pick(s, ORDER_SKU_FIELDS)) };
}

/** The seller's mark on a package, without the text of the note and without who wrote it: { priority, colour, noteLength, updatedAt } or null for a package never marked. */
export function markSummary(p) {
    const m = p?.seller_mark_info;
    if (m === undefined || m === null) return null;
    const names = { 1: '灰', 2: '红', 3: '橙', 4: '绿', 5: '蓝', 6: '紫' };
    return {
        priority: m.seller_mark_priority ?? null, colour: names[m.seller_mark_priority] ?? null,
        noteLength: typeof m.seller_mark_note === 'string' ? [...m.seller_mark_note].length : null, updatedAt: typeof m.updated_at === 'string' ? m.updated_at : null,
    };
}

export function orderDetail(p) {
    return {
        ...pick(p, DETAIL_FIELDS),
        seller_mark: markSummary(p),
        skus: (p?.skus ?? []).map((s) => pick(s, DETAIL_SKU_FIELDS)),
        delivery_packages: (p?.delivery_packages ?? []).map((d) => pick(d, ['delivery_package_id', 'status', 'status_desc', 'express_company_name', 'pickup_at', 'shipped_at', 'signed_at'])),
        after_sale_list: (p?.after_sale_list ?? []).map((a) => pick(a, ['returns_id', 'sku_id', 'sku_after_sale_status'])),
    };
}
