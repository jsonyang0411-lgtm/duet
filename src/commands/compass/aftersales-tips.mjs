// `compass aftersales-tips`: the platform's own findings about the shop's after-sales (refund) numbers over the last 30 days, each with a tag, a sentence and the tool it suggests — 罗盘 体验 ›
// 售后分析 › 智能提示与工具 (page /shop/service/aftersales-analysis; CP-12). Read only. tips-common.mjs has the request, the answer and what is left out.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/after_sale_analysis/get_tips_and_tools
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending the last day the platform has data for - yesterday on the capture's day), activity_id "", biz_id 21410,
//   refund_type 2, refund_only_type 1, with the app's two headers. Only these values have been seen sent, so no window or selection option is offered.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 售后分析 page asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_promise_after_sale_analysis and path /shop/service/aftersales-analysis before it asks this card (capture aftersales.json, 2026-09-28: the configuration at record 70, this card at
// 92; the page code feeds the card - async/6186.119a7388.js @886, GET get_tips_and_tools with the page context's commonParams plus biz_id 21410 and the selectors - from the page's one
// picker - promise-common.mjs has the evidence for both pages, the sections that read the picker's window and the picker's rule), and the picker ends its 近30天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was
// refused: `dy compass aftersales-tips` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘售后分析智能提示: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the
// 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration first and
// alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近30天 (data_range_map 23) when it
// sets both dates, else the 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says
// it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the
// card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE: this command with the configuration read first, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that night, cpw-live-findings.md, kept
// outside the repository, the service section): exit 0, two requests (the configuration, the card), 近30天 2026-09-09 … 2026-10-08 - the platform's last day with data was then 2026-10-08 -
// and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read.
//
// Not verified: the page's display, what the platform's sentences are computed from, an empty list, the HTTP form (the configuration read first included).

import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { AFTERSALES_PICKER } from './promise-common.mjs';
import { tipsOf } from './tips-common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/get_tips_and_tools';
/** The selectors the page's request of this view carries (biz_id is the page's slot for the tips card). */
export const SELECTORS = Object.freeze({ biz_id: '21410', refund_type: '2', refund_only_type: '1' });
const WHAT = '罗盘售后分析智能提示';
/** The date picker of the page this card belongs to (售后分析, /shop/service/aftersales-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = AFTERSALES_PICKER;

export const options = { ...READ_OPTIONS };

export const help = `dy compass aftersales-tips — 罗盘 售后分析 智能提示: the platform's findings about the last 30 days' after-sales numbers (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the card is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
The page's own selection (biz_id 21410, refund_type 2, refund_only_type 1) — the only values seen sent, so no other is offered. Two requests per run: the configuration, then the card.
Result:
  window  { dateType, dateTypeName, begin, end, latestDate, endsYesterday, from } — the window the picker gave, and where it came from (see above)
  tips    [{ title, tags: [name], text, actions: [{ title }] }] — the platform's own sentences, exactly as it wrote them (title and text are the joined contents of their blocks; null
          when a block has none); actions are the tool buttons' texts. The tools' links and the analytics strings stay in --raw. An empty list is an empty list.
Seen live (03:48 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (ending the platform's last day with data), two requests (the configuration, the
card) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, what the sentences are computed from, an empty list, other days than that run, the HTTP form (the configuration read included).
`;

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'aftersales-tips', label: WHAT, path: PATH, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', ...SELECTORS }), read: (json) => ({ tips: tipsOf(json, WHAT) }),
    });
}
