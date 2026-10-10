// `compass settlement`: the 罗盘 结算分析 page's 收支 indicators for the last 7 days (全店, 不限载体, 不限投放时段).
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense_index_v3 with date_type 21 (近7天), begin_date = 6 days before the window's last day,
// end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, operate_type 0, content_type 0,
// traffic_channel 1, refund_type 1, select_ad_expense_ratio ad_costed_expense_ratio_with_refund and select_ad_cost
// ad_costed_amt. The request names no indicator list: the answer carries the page's fixed set. refund_type is the page's
// 口径 switch (front-end enum: 1 PaymentDim, 2 RefundDim — the names only; what they mean on the page was not read from the
// screen); only 1 has been seen. The pickers' names for operate_type / content_type / traffic_channel are in trade.mjs; only
// 0 / 0 / 1 have been seen for this endpoint, so no filter is offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 结算分析 page's date pickers ask GET /compass_api/config_center/date_range_v3 with scene_key - not data_range_v2 - before
// the page's data requests (capture settlement.json, 2026-09-28: the configurations at records 62 and 68; this request at 95, with date_type 21 and the same window as the others), and this request belongs to the
// 收支概览 picker, scene trade_shop_trade_income_expense_overview (the module that asks it (M.dbe, @137343) reads the picker's value as dateValue); what the capture and the page code show, and what the answer holds, is in settlement-window.mjs's header. The picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass settlement` with no
// arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘结算收支指标: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations of the 38 data_range_v2 pickers read at 02:44 said the
// last day with data was 2026-10-08, two days before the day). It now reads the scene's configuration first and alone (src/commands/compass/picker-window.mjs: one GET date_range_v3, the picker's own request) and takes the window from it:
// the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another
// shape) ends the run before the indicators are asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE (2026-10-10, page transport, read only; the main window's facts file and live results of that night, kept outside the repository): the date_range_v3 configuration of this scene was read once at 03:46 on 2026-10-10 (`dy api --execute`, one GET):
// st 0, the fields of a data_range_v2 answer, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08); and this command with the configuration read first, run with no arguments at 04:06 the same night: exit 0 with the window of this
// scene's picker, accepted by the platform on this endpoint, which had answered the clock's window with st 100008 at 02:38 (and still at 03:48, before the command was changed).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days than those runs; the HTTP form of the configuration read.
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
import { CONTENT_TYPES, EFFICIENCY_NOTE, OPERATE_TYPES, PROJECTION_NOTE, TRAFFIC_CHANNELS, cardOf, indicatorRows, moduleOf, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';
import { OVERVIEW_PICKER } from './settlement-window.mjs';

/** The date picker this command's request belongs to: the 结算分析 page's 收支概览 picker, asked through date_range_v3 with scene_key (settlement-window.mjs) - its configuration is read first, and the window follows
 * from it (see "CHANGED" above). */
export const PICKER = OVERVIEW_PICKER;
const LABEL = '罗盘结算收支指标';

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

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店 · 不限载体 · 不限投放时段, refund_type 1. The command reads the picker's date configuration first (GET /compass_api/config_center/date_range_v3, scene_key ${PICKER.sceneKey} — the 结算分析 page's pickers ask this endpoint, not data_range_v2;
one request, before any other, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at
02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before the indicators are asked — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
the indicators are asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/date_range_v3 --query '{"scene_key":"${PICKER.sceneKey}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window or filter has been seen for this endpoint, so none is offered. The page's request names no
indicator list; the rows are the indicators the answer carries. Each row: value and lastValue (the 7 days before) with their
unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction; count; none = the platform sent no value, not 0),
change = value − lastValue, changeRatio = 较上周期, the peer figure benchmark with benchmarkType / benchmarkName, and
extension[] — the efficiency ratios some rows carry ({ name, value, … }; a ratio of money to money, unit shown as the platform
sends it). An indicator of the page's usual 17 that the answer lacks is listed in missing. Which indicator is income and which
is expense is the platform's naming; nothing here interprets it. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
${EFFICIENCY_NOTE}
Seen live (page transport, read only): this scene's date_range_v3 configuration, read once at 03:46 on 2026-10-10 (dy api, one GET): st 0, the data_range_v2 fields, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08);
and this command with the configuration read first, run with no arguments at 04:06 that night: exit 0 with the window of this scene's picker, accepted on this endpoint, which had answered the old command's clock window
with st 100008 at 02:38 (and still at 03:48, before the command was changed).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows and filters; other days than those runs; HTTP (the configuration read included).
`;

/** Rows of one income_expense_index_v3 answer, checked against the contract above. Exported for tests. */
export function settlementRows(json) {
    const what = LABEL;
    const { values } = cardOf(moduleOf(json, 'homepage_core_index', what), what);
    const names = Object.keys(values);
    const { rows } = indicatorRows(values, names, what, { extension: true });
    return { rows, missing: SETTLEMENT_SEEN.filter((n) => !names.includes(n)) };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the indicators wait for the window it gives: so does this command - one read, alone, before the request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense_index_v3',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', operate_type: '0', content_type: '0', traffic_channel: '1',
                refund_type: '1', select_ad_expense_ratio: 'ad_costed_expense_ratio_with_refund', select_ad_cost: 'ad_costed_amt',
            },
        });
        const json = await readJson(t, site, request, { what: LABEL });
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
