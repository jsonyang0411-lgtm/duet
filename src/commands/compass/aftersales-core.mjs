// `compass aftersales-core`: the shop's 售后分析 core indicators over the last 30 days — 罗盘 体验 › 售后分析 (page
// /shop/service/aftersales-analysis; CP-12).
//
// Same request the page sends (captured 2026-09-28): GET
// /compass_api/shop/promise/after_sale_analysis/core_data with date_type 23 (近30天) and begin_date / end_date "YYYY/MM/DD 00:00:00" =
// the 30 days ending the last day the platform has data for (the capture: 2026/08/29 … 2026/09/27, taken on 09/28 - yesterday that day), activity_id "". No other window has been seen
// sent to this endpoint, so none is offered; no filter exists.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 售后分析 page asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_promise_after_sale_analysis and path /shop/service/aftersales-analysis before it asks this card (capture aftersales.json, 2026-09-28: the configuration at record 70, this card at
// 83; the page code feeds the card from the page's one picker - promise-common.mjs has the evidence for both pages, the sections that read the picker's window and the picker's rule), and
// the picker ends its 近30天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 30 days ending yesterday
// by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass aftersales-core` with no arguments answered [PLATFORM_ERROR] st 100008 :: 售后分析核心指标: st <digits> — 日期校验失败 (found live,
// read only, in the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the
// day). It now reads the configuration first and alone (picker-window.mjs, through runPromiseCard's spec.picker: one GET, the picker's own request) and takes the window from it: the
// configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on
// stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a
// login that is gone 77, another shape) ends the run before the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE: this command with the configuration read first, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that night, cpw-live-findings.md, kept
// outside the repository, the service section): exit 0, two requests (the configuration, the card), 近30天 2026-09-09 … 2026-10-08 - the platform's last day with data was then 2026-10-08 -
// and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read.
//
// Answer: six indicators (aftsale_cnt, aftsale_order_cnt_rate, rfnd_only_selfdur, return_rfnd_selfdur, aftsale_rfsd_rate,
// shop_blamed_rate), each its own row of `data`, listed in `meta`; the shape, the units and what is left out are in
// promise-common.mjs. The labels come from the answer's own meta (page UI text). Units seen: aftsale_cnt count (5), the three rates
// fraction (4), the two 时长 indicators code 2 (TIME; the page's formatter reads it as seconds — not compared with its display).
// Each indicator also carries a 30-point trend (the page's chart), the last-period change, the peer lines `ahead` and `benchmark`
// and `extra` cells whose meaning is not established.
//
// Not seen: an answer with an empty `data`, an indicator without its chart (refused, see promise-common.mjs), another window. HTTP form: not yet checked (the configuration read first included).

import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AFTERSALES_PICKER, runPromiseCard } from './promise-common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/core_data';
/** The date picker of the page this card belongs to (售后分析, /shop/service/aftersales-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = AFTERSALES_PICKER;

export const options = { ...TRANSPORT_OPTIONS, raw: { type: 'boolean' }, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass aftersales-core — 罗盘 售后分析: the shop's after-sales core indicators, last 30 days (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the card is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the
card request, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window has been seen sent to this endpoint, so none is offered, and the page has no filter here. Two requests per run: the configuration, then the card.
Each indicator: indicator (the platform's name), label (the page's own text), value with its unit — fen = 分, ratio = a fraction (the
page shows × 100 %), count, time = the platform's code 2 (TIME: the page's shared formatter reads such a number as seconds; its display
was not compared), none = the platform sent no value ("-") — changeRatio (较上周期, a fraction; null when the cell has none), ahead and
benchmark (the peer lines as cells: { value, unit, unitCode }; their meaning is not established beyond their names), valueRatio,
extra (the cells the platform sends in extra_value under their own names; meanings not established) and trend ({ unit, unitCode, points:
[{ date, label, value }] }: the page's chart — exactly 30 points, one per window day, label MM/DD, date the window day of the label). An empty answer, an
indicator without its chart, or a chart of another length is refused (SCHEMA_MISMATCH): what a shop without after-sales gets was not seen.
Seen live (03:48 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (ending the platform's last day with data), two requests (the configuration, the
card) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display of any figure, other windows, other days than that run, the HTTP form (the configuration read included).
`;

export function run(opts, ctx) {
    return runPromiseCard(opts, ctx, { command: 'aftersales-core', label: '售后分析核心指标', path: PATH, picker: PICKER });
}
