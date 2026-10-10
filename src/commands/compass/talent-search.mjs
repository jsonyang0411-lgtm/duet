// `compass talent-search`: the search the shop's cooperating talents bring, over the last 7 days — the three search indicators (search_pay_amt, search_exp_ucnt,
// search_pay_exp_rate; the platform's names) with their split by channel, and the two top-keyword figures — 罗盘 达人 › 合作达人 › 搜索分析 (page /shop/talent-core-analysis, the capture talent-core; CP-09). Read
// only. Two GETs the page makes (--part picks one).
//
// The requests, as the page sends them (captured 2026-09-28): GET /compass_api/shop/author/cooperate/search_analysis/…
//   cards     card_list     date_type 21, end_date (the date picker's last day with data - yesterday in the daytime, "YYYY/MM/DD 00:00:00")
//   keywords  top_keyword   date_type 21, end_date
// with the header `Agw-Js-Conv: str` (talent-common.mjs has the answer contracts and the evidence for the window and the header). The page's third request of this section,
// top_keyword/author_list, carries a query_word the page takes from somewhere the captures do not show (a keyword the operator picked): it is not read.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 合作达人 data page (/shop/talent-core-analysis) asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_author_cooperate and path /shop/talent-core-analysis before it asks these two (capture talent-core.json, 2026-09-28: the configuration at record 67, search_analysis/card_list at 77, top_keyword at 78),
// and takes date_type and end_date of every section from that picker (talent-common.mjs has the page code and the one-picker finding; the 搜索分析 section is the one at @31730 of the page's bundle); the
// picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on
// 2026-10-10 `dy compass talent-search` with no arguments was ACCEPTED (exit 0, window 2026-10-03 … 2026-10-09, 2 requests) although the configurations read at 02:44 said the last day with data was 2026-10-08
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands) - accepted does not mean the page would have asked for that window. It now reads the configuration first and alone
// (picker-window.mjs, through runParts' spec.picker: one GET, the picker's own request, also with --part) and sends the picker's 近7天 window: the configuration's range (data_range_map 21) when it sets both
// dates, else the 7 days ending its max_date; the requests carry date_type 21 and that window's last day as end_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77,
// another shape) ends the run before any part is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE, once: this command with the configuration read first, at 03:49 on 2026-10-10 (page transport, read only, no arguments; the main window's live results of that night, cpw-live-findings.md, kept
// outside the repository): exit 0, the 近7天 window 2026-10-02 … 2026-10-08, ending the platform's last day with data. The platform accepted the picker's window on these endpoints, as it had accepted the
// clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read (over HTTP only the shop_product_list picker's configuration was read, at 02:56).
//
// Not verified: the page's display, an empty card list, what the two keyword figures are beyond the platform's own labels, the HTTP form.

import { CONV_HEADERS, READ_HELP, READ_OPTIONS, runParts } from './analysis-common.mjs';
import { CORE_PICKER, TALENT_WINDOW, keywordCards, searchCards, talentQuery } from './talent-common.mjs';

/** The date picker of the page these sections belong to (合作达人 data page, /shop/talent-core-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = CORE_PICKER;
const BASE = '/compass_api/shop/author/cooperate/search_analysis';
export const PATHS = Object.freeze({ cards: `${BASE}/card_list`, keywords: `${BASE}/top_keyword` });

export const options = { part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass talent-search — 罗盘 合作达人 搜索分析: the search the cooperating talents bring over the last 7 days (read only)

  --part <p>           read only one of the two: cards | keywords (default: both, two requests)
${READ_HELP}
Window: the page's own 近7天 (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone — also with --part)
and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at
02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was accepted (exit 0) although the platform's last day with data was 2026-10-08 (read at 02:44); accepted is not what the
page would have asked for. The requests carry date_type 21 and end_date (the window's last day) only, no begin_date. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before the first part is asked — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the
run before any part is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
Result (only the parts read):
  window    { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) } (begin is the picker's first day; the
              request carries end_date only)
  cards     [{ indicator, label, tip, level, value { value, unit, unitCode }, benchmark { value, unit, unitCode },
              breakdown: [{ channel (live | video | product_card), label, value }] }] — search_pay_amt (fen), search_exp_ucnt (count), search_pay_exp_rate (a fraction);
              the breakdown values are fractions (the channels' shares); "benchmark" is not established
  keywords  [{ label, tip, value { value, unit, unitCode } }] — the page's two top-keyword figures (fractions), by the platform's own labels
Units: the platform's strings price / number / ratio, named fen / count / ratio (price = 分, the page shows 元 = / 100). Not compared with the page's display.
Seen live once (03:49 on 2026-10-10, page transport, read only): exit 0 with the picker's window, 近7天 2026-10-02 … 2026-10-08, ending the platform's last day with data - the platform accepted the picker's window
on these endpoints, as it had accepted the clock's at 02:38.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, an empty card list, what the keyword figures are beyond their labels, other days than that run, the HTTP form (the configuration read included).
`;

export async function run(opts, ctx) {
    return runParts(opts, ctx, {
        command: 'talent-search', window: TALENT_WINDOW, picker: PICKER, windowLabel: '罗盘合作达人搜索分析', headers: CONV_HEADERS,
        parts: {
            cards: { label: '罗盘合作达人搜索分析指标卡', path: PATHS.cards, query: (w) => talentQuery(w), read: (json, w, label) => searchCards(json, label).cards },
            keywords: { label: '罗盘合作达人搜索关键词', path: PATHS.keywords, query: (w) => talentQuery(w), read: (json, w, label) => keywordCards(json, label).cards },
        },
    });
}
