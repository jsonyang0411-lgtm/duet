// `compass product-flow-loss-card`: how many of the shop's product clickers left without buying — the headline of the 流量流失 section — 罗盘 商品 › 商品流量分析 (page
// /shop/commodity/traffic-analysis; CP-07). Read only. The destinations (which products they went to) are `compass product-flow-loss`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_loss_card
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the platform has data for - on the capture's day, yesterday), activity_id "", is_activity false — with both app headers (x-e2e-platform: compass
//   and Agw-Js-Conv: str, both on the captured request). No option changes the window.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品流量分析 page (/shop/commodity/traffic-analysis) has ONE date picker, bizType product_flow_analysis
// (merchandise/static/js/async/shop_product_flow_analysis.6ece8382.js @12847, controlled), whose value the page puts in a React context (@13355) that every section reads (useContext(…).dateValue) and spreads
// into its request: the loss card (989.e16992a1.js: the context read @11688, the request - flow_loss_card, module 68146's myu - @12174, called with `dateValue` as it is). The capture product-traffic.json
// (2026-09-28) has ONE data_range_v2 request (data_type product_flow_analysis, path /shop/commodity/traffic-analysis), at record 58, before every data request (records 70 … 81; this endpoint's request is at
// record 76), so the picker is established by the capture's order (evidence A for the request) and by the page's code (evidence B for the section's use of the context). The picker ends its 近7天 window at the
// last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy
// compass product-flow-loss-card` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」 (the line "product-flow-loss-card [PLATFORM_ERROR] st 100008 :: 罗盘商品流失人数: st <digits> — 日期校验失败" of the main
// window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration first and
// alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request, before the card request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too
// (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the card request, with its own
// error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, twice: this command with the configuration read first, at 03:52 and again at 04:07 on 2026-10-10 (page transport, read only; the main
// window's runs of that night, kept outside the repository): exit 0 both times, with the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the
// platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, twice in the daytime: this command in the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10 (page transport, read only, default arguments;
// docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and
// no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info: { flow_out_ucnt: { flow_out_ucnt_index_value, flow_out_ucnt_index_values (identical) } } } ] (exactly one
//   row), meta: [ { index_name "flow_out_ucnt", index_display "流失人数", index_tip } ] }. The cell is { cell_type 2, index_values: { value { unit 5, value }, out_period_ratio { unit 4,
//   value } } }. The platform's own definition (index_tip, the page shows it as the hover text): the users who clicked one of the shop's products in the selected time but placed no order
//   of the shop in it, in any channel or genre. out_period_ratio is the change against the previous period (a fraction). Both the value and the ratio are the platform's numbers,
//   not compared with the page's display.
//
// Not seen: another window, a value of 0, an answer without out_period_ratio. HTTP form: not yet checked (the configuration read included).

import { rowsField } from '../../read.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needString, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { countOf, twinMetric } from './flow-loss-common.mjs';

export const PATH = '/compass_api/shop/product/product_flow_analysis/flow_loss_card';
const WHAT = '罗盘商品流失人数';
/** The date picker of the page this command reads (商品流量分析, /shop/commodity/traffic-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'product_flow_analysis', path: '/shop/commodity/traffic-analysis' });

export const options = { ...READ_OPTIONS };

export const help = `dy compass product-flow-loss-card — 罗盘 商品流量分析 › 流量流失: how many product clickers left without buying (read only)

${READ_HELP}
Window: the page's own 近7天 (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for —
usually yesterday (Beijing time), in the early hours the day before. The command reads the picker's date configuration first (GET
/compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone —
before the card request) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise
the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command,
which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the
platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before the card request — and the result's window says it too: window { dateType, dateTypeName, begin, end,
latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A
configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the card
request, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes
first. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window has been seen sent.
Result: indicator flow_out_ucnt, label (the platform's 流失人数), definition (the platform's own hover text: the users who clicked a product of the shop in the selected time but placed no
order of the shop in it, in any channel or genre), value (a count of users), unit / unitCode and changeRatio (the change against the previous period, a fraction; null when the platform
sends none). Which products those users went to: dy compass product-flow-loss.
Seen live twice with the configuration read first (03:52 and 04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, twice in the daytime (the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10; page transport, read only, default arguments;
docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no
[WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, other windows, a value of 0, other days than those runs, the HTTP form (the configuration read included).
`;

/** The card of one flow_loss_card answer, checked against the contract above. Exported for tests. */
export function lossCardOf(json, what = WHAT) {
    const data = rowsField(json, 'data', what);
    if (data.length !== 1 || !isObject(data[0]) || !isObject(data[0].cell_info)) throw mismatch(what, '"data" is not the one row with a cell_info the capture held');
    if (Object.keys(data[0].cell_info).join() !== 'flow_out_ucnt') throw mismatch(what, 'cell_info is not exactly the one "flow_out_ucnt" cell');
    const meta = rowsField(json, 'meta', what);
    if (meta.length !== 1 || meta[0]?.index_name !== 'flow_out_ucnt') throw mismatch(what, '"meta" is not the one "flow_out_ucnt" entry');
    const label = needString(meta[0], 'index_display', what);
    const tip = needString(meta[0], 'index_tip', what);
    const m = countOf(twinMetric(data[0], 'flow_out_ucnt', what), what, 'flow_out_ucnt');
    return { indicator: 'flow_out_ucnt', label: label === '' ? null : label, definition: tip === '' ? null : tip, ...m };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'product-flow-loss-card', label: WHAT, path: PATH, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', is_activity: 'false' }),
        read: (json) => lossCardOf(json),
    });
}
