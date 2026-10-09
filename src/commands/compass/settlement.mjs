// `compass settlement`: the 罗盘 结算分析 page's 收支 indicators for the last 7 days (全店, 不限载体, 不限投放时段).
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense_index_v3 with date_type 21 (近7天), begin_date = 6 days before yesterday,
// end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, operate_type 0, content_type 0,
// traffic_channel 1, refund_type 1, select_ad_expense_ratio ad_costed_expense_ratio_with_refund and select_ad_cost
// ad_costed_amt. The request names no indicator list: the answer carries the page's fixed set. refund_type is the page's
// 口径 switch (front-end enum: 1 PaymentDim, 2 RefundDim — the names only; what they mean on the page was not read from the
// screen); only 1 has been seen. The pickers' names for operate_type / content_type / traffic_channel are in trade.mjs; only
// 0 / 0 / 1 have been seen for this endpoint, so no filter is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.homepage_core_index.compass_general_multi_index_card_value — the same card as the
// trade page's core_index_v3 — with basic_meta, data[0] (17 indicators), meta and an `extra` object of display strings
// (shop_serv_reduction_amt_*, refund_amt_rate_is_ready, …; not projected, --raw has them). Each entry is { index_value: {
// value, last_value, last_period_change, out_period_ratio, benchmark, extra_value } } and three entries (ad_costed_amt,
// cost_amt, real_commission) also carry an `extension` with one efficiency ratio each (index_values; value unit 5). Units,
// checked inside the capture against the trade page's card for the same window: income_amt, pay_amt, refund_amt_pay_time,
// refund_amt_rate and rfndsuc_amt_pay_time were equal, so the units carry over (3 = fen for the 15 money indicators, 4 = a
// fraction for the 2 ratios). The settlement trend (settlement-trend.mjs) added up to this card's ad_costed_amt and its
// last_value, and the breakdown (settlement-breakdown.mjs) to its value. What each money indicator means on the page (which
// is 收入, which 支出) was not read from the screen: names are the platform's own.
//
// Not seen: an indicator with no value (unit 6) on this page, other windows or filters, refund_type 2.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { CONTENT_TYPES, EFFICIENCY_NOTE, OPERATE_TYPES, PROJECTION_NOTE, TRAFFIC_CHANNELS, cardOf, indicatorRows, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators the page's answer carried; one the answer lacks is reported in `missing`, one more is still returned. */
export const SETTLEMENT_SEEN = Object.freeze([
    'income_amt', 'pay_amt', 'refund_amt_pay_time', 'rfndsuc_amt_pay_time', 'refund_amt_rate', 'real_commission', 'cost_amt',
    'ad_costed_amt', 'ad_costed_expense_ratio_with_refund', 'author_subsidy_amt', 'author_subsidy_refund_amt_pay_time', 'deposit_pay_amt',
    'pay_plat_cost_amt', 'pay_qc_plat_coupon_amt', 'platform_cost_refund_amt_pay_time', 'qianchuan_platform_coupon_refund_amt_pay_time',
    'shop_serv_amt',
]);

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement — 罗盘 结算分析: the 收支 indicators for the last 7 days (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店 · 不限载体 · 不限投放时段,
refund_type 1. No other window or filter has been seen for this endpoint, so none is offered. The page's request names no
indicator list; the rows are the indicators the answer carries. Each row: value and lastValue (the 7 days before) with their
unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction; count; none = the platform sent no value, not 0),
change = value − lastValue, changeRatio = 较上周期, the peer figure benchmark with benchmarkType / benchmarkName, and
extension[] — the efficiency ratios some rows carry ({ name, value, … }; a ratio of money to money, unit shown as the platform
sends it). An indicator of the page's usual 17 that the answer lacks is listed in missing. Which indicator is income and which
is expense is the platform's naming; nothing here interprets it. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
${EFFICIENCY_NOTE}
Not verified: other windows and filters, HTTP.
`;

/** Rows of one income_expense_index_v3 answer, checked against the contract above. Exported for tests. */
export function settlementRows(json) {
    const what = '罗盘结算收支指标';
    const { values } = cardOf(moduleOf(json, 'homepage_core_index', what), what);
    const names = Object.keys(values);
    const { rows } = indicatorRows(values, names, what, { extension: true });
    return { rows, missing: SETTLEMENT_SEEN.filter((n) => !names.includes(n)) };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense_index_v3',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', operate_type: '0', content_type: '0', traffic_channel: '1',
                refund_type: '1', select_ad_expense_ratio: 'ad_costed_expense_ratio_with_refund', select_ad_cost: 'ad_costed_amt',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘结算收支指标' });
        const shaped = opts.raw ? null : settlementRows(json);
        return {
            result: {
                site: site.id, command: 'settlement', window: windowResult(w),
                filters: {
                    operateType: 0, operateName: OPERATE_TYPES[0], contentType: 0, contentName: CONTENT_TYPES[0],
                    trafficChannel: 1, trafficChannelName: TRAFFIC_CHANNELS[1], refundType: 1, refundTypeName: 'PaymentDim',
                },
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
