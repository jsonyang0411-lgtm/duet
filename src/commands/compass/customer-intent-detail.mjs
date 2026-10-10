// `compass customer-intent-detail`: the second level of the customer-service intents — how the manual conversations (人工会话量) split into the platform's sub-intents over the last
// 30 days — 罗盘 体验 › 客服分析 › 意图明细 (page /shop/service/customer-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28, the first of two drill-down captures): GET /compass_api/shop/promise/customer_analysis/detail_intent
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending the last day the platform has data for), activity_id "", customer_type 1, first_intent_name 人工会话量 (the page's own
//   label of the first-level intent it drilled into — the label of manual_conv_cnt on the core card), intent_type 2, page_no, page_size 10. The second capture (intent_type 3 with
//   second_intent_name 全部) is the third level and is not offered: only the first drill-down is. No other first_intent_name has been seen, so none is offered.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 客服分析 page asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_promise_customer_analysis and path /shop/service/customer-analysis before it asks this table (capture customer.json, 2026-09-28: the configuration at record 77, the first
// drill-down request at 97 (the third-level request, which is not offered, at 110); the page code feeds the table - async/shop_customerServiceAnalysis.6afd64f1.js @43081 and the lines
// after it, GET detail_intent with the page context's commonParams plus customer_type, intent_type and the intent names - from the page's one picker - promise-common.mjs has the evidence
// for both pages, the sections that read the picker's window and the picker's rule), and the picker ends its 近30天 window at the last day the platform has data for - usually yesterday, in
// the early hours the day before. This command used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass customer-intent-detail` with no
// arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘客服意图明细 page 1: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 answered so;
// the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs, through
// runList's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近30天 (data_range_map 23) when it sets both dates, else the 30 days
// ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before page 1 is asked, with
// its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE: this command with the configuration read first, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that night, cpw-live-findings.md, kept
// outside the repository, the service section): exit 0, two requests (the configuration, page 1 - the default run reads page 1 only), 近30天 2026-09-09 … 2026-10-08 - the platform's last day
// with data was then 2026-10-08 - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); a page after the first; the HTTP form of the configuration read.
//
// Answer contract (seen 2026-09-28, page 1 holding the only rows): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size,
//   total } }. A row: intent_name (a flat text cell, intent_name_value), manual_conv_cnt (a metric cell, manual_conv_cnt_index_values: value unit 5, value_ratio unit 4, out_period_ratio
//   unit 6 no value) and manual_conv_cnt_value_ratio (a metric cell whose value is unit 4: the share). meta lists the three columns.
//   THE FIRST ROW IS A SUMMARY ROW: its intent_name is 「全部」 (the label the page itself sends as second_intent_name for "all"), its count equalled the sum of the other rows' and
//   its share was 1. The answer's total counted the OTHER rows only (total 5 with 6 rows shown), so the summary row is set aside — at most one — and reported as `summary`, and only
//   the remaining rows are compared with the total and listed in `rows`.
//
// Not seen: a page after the first, an empty list, another first-level intent or level. HTTP form: not yet checked (the configuration read first included).

import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatMetric, flatText, listHelp, mismatch, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { CUSTOMER_PICKER } from './promise-common.mjs';

export const PATH = '/compass_api/shop/promise/customer_analysis/detail_intent';
export const PAGE_SIZE = 10;
export const FIRST_INTENT = '人工会话量';
const WHAT = '罗盘客服意图明细';
/** The date picker of the page this command reads (客服分析, /shop/service/customer-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = CUSTOMER_PICKER;

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass customer-intent-detail — 罗盘 客服分析: the sub-intents of the manual conversations, last 30 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone, once for the whole listing) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
customer_type 1, the drill-down into 人工会话量 (first_intent_name, intent_type 2) — the only values seen sent for this level, so no other is offered. One request per page, the configuration before the first.
Each row: intentName (the platform's text), manualConvCnt { value (count), unit, unitCode, lastValue, changeRatio, share, benchmark } and share (the row's
manual_conv_cnt_value_ratio, a fraction). The platform pins a summary row 「全部」 on top of the list (its count is the total of the others): it is returned as \`summary\`
(from the first page) and is not one of the rows. A cell of unit none has value null, never 0. total is the platform's own count of the rows without the summary.
Seen live (03:48 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (ending the platform's last day with data), two requests (the configuration,
page 1 - page 1 only, as the default run reads) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, an empty list, other intents and levels, other days than that run, the HTTP form (the configuration read included).
`;

export const SUMMARY_NAME = '全部';
const nameOf = (row) => row?.cell_info?.intent_name?.intent_name_value?.value?.value_str;

/** One page of the list, checked against the contract above; the pinned 「全部」 row is stored in kept.summary (first page). Exported for tests. */
export function intentPage(json, what = WHAT, kept = {}) {
    const page = flatIn(json, what, { id: nameOf, idName: 'intent name', paged: true, meta: true, pinned: (row) => nameOf(row) === SUMMARY_NAME });
    for (const c of ['intent_name', 'manual_conv_cnt', 'manual_conv_cnt_value_ratio']) if (!page.meta.some((m) => m.index_name === c)) throw mismatch(what, `"meta" does not name the column ${c}`);
    if (page.pinned.length === 1 && kept.summary === undefined) kept.summary = intentRow(page.pinned[0]);
    return page;
}

/** One row as documented in the help. Exported for tests. */
export function intentRow(row) {
    const share = flatMetric(row, 'manual_conv_cnt_value_ratio', WHAT);
    return { intentName: flatText(row, 'intent_name', WHAT), manualConvCnt: flatMetric(row, 'manual_conv_cnt', WHAT), share: share.value };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'customer-intent-detail', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', customer_type: '1', first_intent_name: FIRST_INTENT, intent_type: '2', page_no: String(page), page_size: String(pageSize) }),
        readPage: intentPage,
        rowKey: nameOf,
        project: intentRow,
        extra: (o, kept) => ({ summary: kept.summary ?? null }),
    });
}
