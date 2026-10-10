// `compass aftersales-handling`: how the shop's after-sales (refund) cases were handled over the last 30 days — the counts of refund-only and return-refund cases the
// platform agreed and the shop agreed, and, for refund-only, at which shipping stage — 罗盘 体验 › 售后分析 (page /shop/service/aftersales-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/after_sale_analysis/core_data_scale_refund_v2
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending the last day the platform has data for - on the capture's day, yesterday), activity_id "". Only this window has been seen sent to this endpoint.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 售后分析 page asks GET /compass_api/config_center/data_range_v2 with data_type shop_promise_after_sale_analysis and
// path /shop/service/aftersales-analysis before it asks this card (capture aftersales.json, 2026-09-28: the configuration at record 70, the card at 90), and the picker ends its 近30天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass
// aftersales-handling` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at
// 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request) and
// takes the window from it: the configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so
// on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77,
// another shape) ends the run before the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, once: this command with the configuration read first, at 03:11 on
// 2026-10-10 (page transport, read only; the main window's facts file of that night, compass-night-windows-facts.md, kept outside the repository, section 4): exit 0, 近30天 2026-09-09 … 2026-10-08 - the configuration's
// entry for 近30天 (data_range_map 23), ending at its max_date, 2026-10-08, the platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had
// refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info: { <name>: { <name>_index_values: { cell_type, index_values } } } } … ], extra: {…},
//   meta: [ { index_name, index_display, index_tip } … ] } — TEN rows of one indicator each, all listed in meta once: plat_agree_only_refund_aftsale_cnt,
//   shop_agree_only_refund_aftsale_cnt, plat_agree_return_refund_aftsale_cnt, shop_agree_return_refund_aftsale_cnt, and for refund-only the three shipping stages
//   (before_ship, ship_not_sign, ship_and_sign) each for plat_agree_ and shop_agree_. Every cell: value (unit 5, count) with, on the captured one that carried them,
//   out_period_ratio (unit 4), value_ratio (unit 4), ahead (unit 6) and benchmark (unit 5) — the shape and the reading rules are promise-common.mjs's (no chart on this card).
//   The platform's own labels for each indicator come in meta (page UI text). What "plat_agree" and "shop_agree" mean exactly (who agreed) is read from the names only.
//
// Not seen: an answer with an empty data list, another window. HTTP form: not yet checked.

import { promiseCards } from './promise-common.mjs';
import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/core_data_scale_refund_v2';
const WHAT = '罗盘售后处理分布';
/** The date picker of the page this card belongs to (售后分析, /shop/service/aftersales-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'shop_promise_after_sale_analysis', path: '/shop/service/aftersales-analysis' });

export const options = { ...READ_OPTIONS };

export const help = `dy compass aftersales-handling — 罗盘 售后分析: how the last 30 days' after-sales cases were handled (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the card is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the
card request, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window has been seen sent to this endpoint, so none is offered, and the page has no filter here. Two requests per run: the configuration, then the card.
Each indicator (in the answer's own order): indicator (the platform's name), label (the page's own text), value with its unit — count, none = the platform sent no value
("-") — changeRatio (较上周期, a fraction), ahead and benchmark (the peer lines as cells), valueRatio (the share), extra. The ten indicators count refund-only and
return-refund after-sales cases by who agreed (plat_agree_ / shop_agree_) and, for refund-only, the shipping stage (before_ship / ship_not_sign / ship_and_sign): the
meanings are read from the names and the labels only. An empty answer is refused (SCHEMA_MISMATCH).
Seen live once (03:11 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (data_range_map 23, ending the platform's last day with data) and the one
note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display of any figure, other windows, other days than that run, the HTTP form (the configuration read included).
`;

/** The indicators of one answer, checked against the contract above. Exported for tests. */
export function handlingIndicators(json, what = WHAT) {
    return promiseCards(json, what, null, { charts: false }).indicators.map(({ trend, ...i }) => i);
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'aftersales-handling', label: WHAT, path: PATH, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '' }),
        read: (json) => ({ indicators: handlingIndicators(json) }),
    });
}

