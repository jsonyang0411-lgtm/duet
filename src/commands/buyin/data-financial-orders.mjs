// `buyin data-financial-orders`: the 数据 › 财务 page's order list (/dashboard/data/financial/list) — the shop's 精选联盟 orders paid in
// a window, with commission and settlement fields, and the page's commission-type filter dictionary (functions BY-14 and BY-13).
//
// Same requests the page sends (captured 2026-09-28, both non-empty, HTTP 200, code 0, msg "success"):
//   orders   GET /api/dataBoard/getShopOrderList?page=1&pageSize=20&time_type=pay_success&media_type_group=-1&traffic_source=0
//            &start_day=2026/09/21 00:00:00&end_day=2026/09/28 23:59:59&query_order_type=0
//   filters  GET /api/order/list/filterInfo   (no query)
// The page's default window is the 7 days before today up to today (the captured start_day / end_day; the front end subtracts 7
// days from now), formatted "YYYY/MM/DD HH:mm:ss" with 00:00:00 and 23:59:59. Pages count from 1.
// The page SDK adds a_bogus / verifyFp / fp; 百应 enforces the page signature on most endpoints and whether these two accept an
// unsigned request over HTTP has not been tried (an empty 200 is reported as SCHEMA_MISMATCH).
//
// Only the values the captured request carried are offered: time_type pay_success (付款时间), media_type_group -1 and traffic_source 0
// (both the page's "全部" defaults, front-end code), query_order_type 0 (ALL; 1 is MULTI_SETTLE, the page's other tab, which was not
// captured). The page's time_type options are pay_success / confirm (收货时间) / estimated_settle (预估结算时间) / settle (结算时间), and
// its page sizes are 10 / 20 / 50 / 100; only pay_success and 20 were captured, so the others are not offered as time types and
// --page-size is limited to the page's four sizes without claiming that 10, 50 and 100 were seen.
//
// Answer contract (seen 2026-09-28): orders { st, code, msg, extra, data: [row…], total: <int> } with total the number of orders in the
// window (a real count here, unlike the 数据 list endpoints); each row carries order_id (a 19-digit string, so no precision is
// lost) and 35 more keys, the same on every row. filters { data: [{ filter_name, default_value, items: [{ value, label }] }] }
// (one filter, cos_ratio_type_filter, 20 items in the capture).
//
// Units and enumerations, established on the capture: total_amount, ideal_cos_fee, actual_cos_fee, stage_one_pay_money,
// estimated_stepped_cos_fee and settle_stepped_cos_fee are integers in 分 (the page draws value / 100 as yuan); cos_ratio is in
// 1/10000 (the page draws value / 10000 as a percentage, and on all 20 rows of the capture ideal_cos_fee equalled
// round(total_amount * cos_ratio / 10000)). A fee of -1 is the platform's "not computed yet" (the page shows 计算中 or -), and
// actual_cos_fee is 0 until the order settles (the page shows - for unsettled orders; all captured rows were unsettled and carried 0).
// order_status: PAY_SUCC 已付款, REFUND 退货退款, SETTLE 已结算, CONFIRM 已收货 (the page's map; PAY_SUCC, REFUND and CONFIRM seen); another
// code keeps its text and orderStatusName null. cos_ratio_type with cos_ratio_type_name (the platform's own text) is described by the
// filters dictionary. Times are "YYYY/MM/DD HH:mm:ss" as the platform sends them ("-" or "" when not yet), projected with dashes.
//
// Row contract, checked on every page before anything is projected or returned (--raw included; shapeProblem in data-common.mjs): all
// 20 captured rows carried order_id (non-empty) and the 33 columns projected below, each of which must exist as a key on every row
// (null, "" and 0 are values; a renamed or dropped column is SCHEMA_MISMATCH, never a row of nulls). `total` is a real count here, so rows
// read beyond it are also SCHEMA_MISMATCH.
//
// Discounted orders (front end of the capture; NO captured row carries these keys, so the names and units come from the page's code,
// not from an answer): for an order with dynamic_ratio_type 1 (the page's 合力推增量 tag: the commission is settled by the creator's
// discount rule) the page reads original_commission_rate, original_commission and estimate_discounted_commission. When
// original_commission_rate is there, cos_ratio and ideal_cos_fee are the values AFTER the discount (让利后佣金率; 预计佣金支出), the original
// ones are original_commission_rate (1/10000, as cos_ratio) and original_commission (分, as the fees), and estimate_discounted_commission
// is the creator's discount commission (达人让利佣金, 分). All four are projected, null when the row lacks them (a real 0 stays 0).
// accuse_info (a report record on an order: the page shows its desc beside the status and opens the 抖店 report list from it) is in the
// page's code only, no captured row has it, and it stays in --raw.
//
// Buyer details are never in the projection: user_name (the buyer's nickname) and buyer_app_id (the app the buyer ordered from)
// are left out; --raw keeps the platform's whole row, as the other order commands do.

import { readJson, readList, rowsField, totalField, LIST_OPTIONS, listOptions, beijingDate, dateOption } from '../../read.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { blankToNull, checkCounted, checkRows, isShown, isText, isoTime, nameOf, sent, shapeProblem, shiftDay, slashDay, viewOption } from './data-common.mjs';

export const VIEWS = Object.freeze(['orders', 'filters']);

/** The page's order status map (front-end module of the 2026-09-28 capture). */
export const ORDER_STATUS_NAMES = Object.freeze({ PAY_SUCC: '已付款', REFUND: '退货退款', SETTLE: '已结算', CONFIRM: '已收货' });

/** The row sizes of the page's pagination (its option list); only 20 was captured. */
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);

/** The columns all 20 captured rows carried and the projection reads (the buyer fields user_name and buyer_app_id are not read). */
const ORDER_KEYS = Object.freeze([
    'product_id', 'product_name', 'order_status', 'pay_time', 'confirm_time', 'settle_time', 'estimated_settle_time', 'total_amount', 'cos_ratio',
    'ideal_cos_fee', 'actual_cos_fee', 'cos_ratio_type', 'cos_ratio_type_name', 'traffic_source', 'media_type_group_name', 'content_type', 'is_haitao',
    'stage_order', 'stage_one_pay_time', 'stage_two_pay_time', 'stage_one_pay_money', 'commission_invoice', 'is_stepped_plan', 'threshold_order_count',
    'stepped_ratio', 'estimated_stepped_cos_fee', 'settle_stepped_cos_fee', 'multi_settled', 'unsettled_event', 'unsettled_code', 'frozen_rate',
    'has_bonus_ratio', 'is_high_price_order',
]);

export const options = {
    ...LIST_OPTIONS, view: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin data-financial-orders — 数据 › 财务: 精选联盟 orders paid in a window, with commission and settlement (read only)

  --view <v>           orders (default) | filters (the page's commission-type dictionary: cos_ratio_type_filter, one request)
  --start <date>       first day (by pay time), YYYY-MM-DD, Beijing time (default: 7 days before --end, as the page)
  --end <date>         last day (default: today)
  --page-size <n>      rows per request: 10, 20 (default), 50 or 100 — the page's sizes (only 20 was captured)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Orders are listed by 付款时间 (time_type pay_success), all traffic sources and channels, newest first as the platform sends them.
Amounts (totalAmount, idealCosFee, actualCosFee, stageOnePayMoney, estimatedSteppedCosFee, settleSteppedCosFee) are integers in 分
and cosRatio is in 1/10000 — both checked on the capture (page code and arithmetic); a fee of -1 means not computed yet, and
actualCosFee is 0 until the order is settled. orderStatus keeps the platform's code (PAY_SUCC / REFUND / SETTLE / CONFIRM, with the
page's names in orderStatusName). Buyer nickname and buyer app are not in the projected rows. total is the platform's own count for
the window; a total below the rows read, and a row that lacks any of the columns every captured row carried, are SCHEMA_MISMATCH.
Discounted orders: dynamicRatioType, originalCommissionRate, originalCommission and estimateDiscountedCommission are null unless the
platform sends them. For an order with dynamicRatioType 1 (the page's 合力推增量 tag) and a non-null originalCommissionRate, cosRatio and
idealCosFee are the values AFTER the creator's discount (让利后), the original rate (1/10000) and fee (分) are originalCommissionRate and
originalCommission, and estimateDiscountedCommission (分) is the creator's discount commission; the page reads these keys for such
orders only. No captured order has these four keys — names, units and meaning are from the page's code, not from an answer.
An empty result means "no orders paid in this window" — not that the shop has none. Not verified: other time types,
the multi-settle tab, other page sizes than 20, other windows' answers, settled orders (none in the capture), and the HTTP form (an
empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

/** One order as projected (documented columns; buyer nickname and buyer app left out). The four discount columns are null unless the row has them. */
export function financialOrderRow(o) {
    return {
        orderId: o.order_id,
        productId: sent(o.product_id),
        productName: sent(o.product_name),
        orderStatus: sent(o.order_status),
        orderStatusName: nameOf(ORDER_STATUS_NAMES, o.order_status),
        payTime: isoTime(o.pay_time),
        confirmTime: isoTime(o.confirm_time),
        settleTime: isoTime(o.settle_time),
        estimatedSettleTime: isoTime(o.estimated_settle_time),
        totalAmount: sent(o.total_amount),
        cosRatio: sent(o.cos_ratio),
        idealCosFee: sent(o.ideal_cos_fee),
        actualCosFee: sent(o.actual_cos_fee),
        cosRatioType: sent(o.cos_ratio_type),
        cosRatioTypeName: sent(o.cos_ratio_type_name),
        dynamicRatioType: sent(o.dynamic_ratio_type),
        originalCommissionRate: sent(o.original_commission_rate),
        originalCommission: sent(o.original_commission),
        estimateDiscountedCommission: sent(o.estimate_discounted_commission),
        trafficSource: sent(o.traffic_source),
        mediaTypeGroupName: sent(o.media_type_group_name),
        contentType: o.content_type === '-' ? null : sent(o.content_type),
        isHaitao: sent(o.is_haitao),
        stageOrder: sent(o.stage_order),
        stageOnePayTime: isoTime(o.stage_one_pay_time),
        stageTwoPayTime: isoTime(o.stage_two_pay_time),
        stageOnePayMoney: sent(o.stage_one_pay_money),
        commissionInvoice: sent(o.commission_invoice),
        isSteppedPlan: sent(o.is_stepped_plan),
        thresholdOrderCount: sent(o.threshold_order_count),
        steppedRatio: sent(o.stepped_ratio),
        estimatedSteppedCosFee: sent(o.estimated_stepped_cos_fee),
        settleSteppedCosFee: sent(o.settle_stepped_cos_fee),
        multiSettled: sent(o.multi_settled),
        unsettledEvent: blankToNull(o.unsettled_event),
        unsettledCode: blankToNull(o.unsettled_code),
        frozenRate: sent(o.frozen_rate),
        hasBonusRatio: sent(o.has_bonus_ratio),
        isHighPriceOrder: sent(o.is_high_price_order),
    };
}

/** The rows and total of one order-list answer, checked against the contract above: order_id and the row contract. */
export function financialOrderPage(json, what = '财务订单') {
    const list = rowsField(json, 'data', what, { id: 'order_id' });
    checkRows(list, 'data', what, (row) => shapeProblem(row, { keys: ORDER_KEYS }));
    return { list, total: totalField(json, 'total', what) };
}

/** The filter dictionary answer: [{ name, default, options: [{ value, label }] }]. */
export function filterDictionary(json, what = '财务订单筛选') {
    const filters = checkRows(rowsField(json, 'data', what), 'data', what,
        (r) => (!isText(r.filter_name) ? 'has no "filter_name"' : !Array.isArray(r.items) ? 'has no "items" list' : null));
    return filters.map((f, i) => ({
        name: f.filter_name,
        default: sent(f.default_value),
        options: checkRows(f.items, `data[${i}].items`, what, (r) => (!isShown(r.value) ? 'has no "value"' : !isText(r.label) ? 'has no "label"' : null))
            .map((r) => ({ value: r.value, label: r.label })),
    }));
}

/** The page's window: 7 days before `end` up to `end` (today by default), as day strings; start after end is a usage error. */
export function financialWindow(opts, today = beijingDate(0)) {
    const end = dateOption(opts, 'end', today);
    const start = dateOption(opts, 'start', shiftDay(end, -7));
    if (start > end) throw usageError('--start is after --end');
    return { start, end };
}

/** The query of one orders request, in the page's key order. */
export function ordersQuery(window, page, pageSize) {
    return {
        page: String(page), pageSize: String(pageSize), time_type: 'pay_success', media_type_group: '-1', traffic_source: '0',
        start_day: `${slashDay(window.start)} 00:00:00`, end_day: `${slashDay(window.end)} 23:59:59`, query_order_type: '0',
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const view = viewOption(opts, VIEWS, 'orders');
    if (view === 'filters') {
        for (const name of ['start', 'end', 'page-size', 'limit', 'max-pages']) {
            if (opts[name] !== undefined) throw usageError(`--${name} applies to the orders view only`);
        }
    }
    const window = view === 'orders' ? financialWindow(opts, beijingDate(0, (ctx.now ?? Date.now)())) : null;
    const paging = view === 'orders' ? listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 }) : null;
    if (paging && !PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be ${PAGE_SIZES.join(', ')} (the page's sizes)`);
    const t = await makeTransport(site, opts, ctx);
    try {
        if (view === 'filters') {
            const what = '财务订单筛选';
            const json = await readJson(t, site, buildRequest({ site, path: '/api/order/list/filterInfo' }), { what });
            const filters = filterDictionary(json, what);
            return { result: { site: site.id, command: 'data-financial-orders', view, ...(opts.raw ? { response: json } : { filters }) } };
        }
        let seen = 0;
        const list = await readList({
            name: '百应财务订单', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({ site, path: '/api/dataBoard/getShopOrderList', query: ordersQuery(window, page, pageSize) });
                const what = `财务订单 page ${page}`;
                const answer = financialOrderPage(await readJson(t, site, request, { what }), what);
                seen += answer.list.length;
                checkCounted(seen, answer.total, what);
                return answer;
            },
            rowKey: (o) => o.order_id,
            project: opts.raw ? null : financialOrderRow,
        });
        return {
            result: {
                site: site.id, command: 'data-financial-orders', view, window,
                request: { time_type: 'pay_success', media_type_group: '-1', traffic_source: '0', query_order_type: '0' },
                units: { amounts: 'fen (分)', cosRatio: '1/10000' },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
