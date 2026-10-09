// `compass settlement-summary`: the 罗盘 home page's 收支 summary card — income, cost, ad cost and settlement for today.
//
// Same request the home page (/shop, captured 2026-09-28) sends: GET /compass_api/shop/common/homepage/summary_core_index_v3
// with begin_date = end_date = "YYYY/MM/DD 00:00:00" (today), date_type 1 (实时), activity_id "", select_ad_expense_ratio
// ad_costed_expense_ratio_without_refund,overall_ad_costed_expense_ratio_without_refund, select_ad_cost ad_costed_amt,
// select_settlement_amt settlement_amt_pay_time, has_deposit_pay_amt true and operate_type 0. The "select_*" names are the
// indicators the page asks the platform to include. It is the home page's function (CP-01); the command carries the settlement
// prefix because it is the page's income / expense summary, a sibling of `compass settlement`, and no home request named
// trend / content / trade would describe it.
//
// Date rule: with date_type 1 the platform ignores the dates (established for core_index_v3, core-index.mjs); no other date_type has
// been seen for THIS endpoint, so no --date is offered: it reads today.
//
// Answer (seen 2026-09-28): data.module_data.homepage_core_index.compass_general_multi_index_card_value — the card of the home
// core indicators — with basic_meta, data[0] (14 indicators), meta and an `extra` object of display strings (not projected); each entry is { index_value: { value,
// last_value, last_period_change, out_period_ratio, benchmark, extra_value } } and three entries (ad_costed_amt, cost_amt,
// real_commission) also carry an `extension` with one efficiency ratio (index_values; unit 5). Some entries have only value /
// last_value / last_period_change (no ratio, no benchmark). Units: the money indicators 3 = fen, refund_amt_rate and the two expense
// ratios 4 = a fraction. The figures are today's running values (they change while the day goes on); last_value is yesterday, which
// the page labels 昨日 in 实时: for income_amt, pay_amt, settlement_amt_pay_time and refund_amt_rate it equalled the home core index's
// last_value in the same capture. Which indicator is income and which is expense is the platform's naming; nothing here interprets it.
//
// Not seen: an indicator with no value (unit 6) among the 14, other windows, a missing indicator.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { EFFICIENCY_NOTE, PROJECTION_NOTE, cardOf, indicatorRows, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators the page's answer carried; one the answer lacks is reported in `missing`, one more is still returned. */
export const SUMMARY_SEEN = Object.freeze([
    'income_amt', 'pay_amt', 'refund_amt_pay_time', 'refund_amt_rate', 'settlement_amt_pay_time', 'real_commission', 'cost_amt',
    'ad_costed_amt', 'ad_costed_expense_ratio_without_refund', 'overall_ad_costed_expense_ratio_without_refund', 'homepage_other_pay_amt',
    'pay_plat_cost_amt', 'pay_qc_plat_coupon_amt', 'shop_serv_amt',
]);

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-summary — 罗盘 home: the 收支 summary card for today (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads today (date_type 1, 实时); the platform ignores the dates with that type, so no --date is offered, and no other window
has been seen for this endpoint. The figures are running values for today. The rows are the indicators the answer carries.
Each row: value and lastValue (yesterday) with their unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction; none = the
platform sent no value, not 0), change, changeRatio (较上周期) and the peer figure benchmark where the platform sends one, and
extension[] — the efficiency ratios some rows carry. An indicator of the page's usual 14 that the answer lacks is listed in
missing. Which indicator is income and which is expense is the platform's naming; nothing here interprets it.
There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
${EFFICIENCY_NOTE}
Not verified: other windows, HTTP.
`;

/** Rows of one summary_core_index_v3 answer, checked against the contract above. Exported for tests. */
export function summaryRows(json) {
    const what = '罗盘首页收支概览';
    const { values } = cardOf(moduleOf(json, 'homepage_core_index', what), what);
    const names = Object.keys(values);
    const { rows } = indicatorRows(values, names, what, { extension: true });
    return { rows, missing: SUMMARY_SEEN.filter((n) => !names.includes(n)) };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = pageWindow('today', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/homepage/summary_core_index_v3',
            query: {
                ...windowQuery(w), activity_id: '', select_ad_expense_ratio: 'ad_costed_expense_ratio_without_refund,overall_ad_costed_expense_ratio_without_refund',
                select_ad_cost: 'ad_costed_amt', select_settlement_amt: 'settlement_amt_pay_time', has_deposit_pay_amt: 'true', operate_type: '0',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘首页收支概览' });
        const shaped = opts.raw ? null : summaryRows(json);
        return {
            result: {
                site: site.id, command: 'settlement-summary', window: windowResult(w),
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
