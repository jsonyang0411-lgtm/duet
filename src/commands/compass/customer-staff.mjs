// `compass customer-staff`: the shop's customer-service staff with their conversation figures over the last 30 days — 罗盘 体验 › 客服分析 › 客服明细 (page
// /shop/service/customer-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/customer_analysis/customer_detail_list
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending the last day the platform has data for - yesterday on the capture's day), activity_id "", is_asc false,
//   page_no, page_size 10. Only these values have been seen sent, so no sort or window option is offered.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 客服分析 page asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_promise_customer_analysis and path /shop/service/customer-analysis before it asks this table (capture customer.json, 2026-09-28: the configuration at record 77, this table at 91;
// the page code feeds the table - async/shop_customerServiceAnalysis.6afd64f1.js @16142, GET customer_detail_list with the page context's commonParams plus the paging and the sort - from
// the page's one picker - promise-common.mjs has the evidence for both pages, the sections that read the picker's window and the picker's rule), and the picker ends its 近30天 window at the
// last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10
// that was refused: `dy compass customer-staff` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘客服明细 page 1: st <digits> — 日期校验失败 (found live, read only, in the main window's
// sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration
// first and alone (picker-window.mjs, through runList's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近30天 (data_range_map
// 23) when it sets both dates, else the 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's
// window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run
// before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE: this command with the configuration read first, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that night, cpw-live-findings.md, kept
// outside the repository, the service section): exit 0, two requests (the configuration, page 1 - the default run reads page 1 only), 近30天 2026-09-09 … 2026-10-08 - the platform's last day
// with data was then 2026-10-08 - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); a page after the first; the HTTP form of the configuration read.
//
// Answer contract (seen 2026-09-28, page 1 holding the only row): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, … } … ], page_result: { page_no, page_size, total } } —
//   FLAT value cells, cell_info.<name>.<name>_value = { cell_type, value: { unit, value | value_str } }: customer_id and customer_name (text: the staff member's id and name — these are the
//   shop's own staff, not buyers), online_days, manual_conv_cnt, un_serv_conv_cnt, avg_reply_dur, valid_convcmnt_cnt, unsatisfied_convcmnt_cnt, unsatisfied_cmnt_cate1…7_convcmnt_cnt (all
//   unit 5, count — avg_reply_dur too, although the core card codes the same kind of figure as unit 2, TIME) and unsatisfied_convcmnt_rate (unit 4, a fraction). meta lists the sixteen
//   columns in the page's order. What the seven unsatisfied categories are is not established (the page's labels are in meta).
//
// Not seen: a page after the first, an empty list, a cell of unit 6 in a row. HTTP form: not yet checked (the configuration read first included).

import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, flatIn, flatNumber, flatText, listHelp, mismatch, needId, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { CUSTOMER_PICKER } from './promise-common.mjs';

export const PATH = '/compass_api/shop/promise/customer_analysis/customer_detail_list';
export const PAGE_SIZE = 10;
export const COLUMNS = Object.freeze([
    'online_days', 'manual_conv_cnt', 'un_serv_conv_cnt', 'avg_reply_dur', 'valid_convcmnt_cnt', 'unsatisfied_convcmnt_rate', 'unsatisfied_convcmnt_cnt',
    'unsatisfied_cmnt_cate1_convcmnt_cnt', 'unsatisfied_cmnt_cate2_convcmnt_cnt', 'unsatisfied_cmnt_cate3_convcmnt_cnt', 'unsatisfied_cmnt_cate4_convcmnt_cnt',
    'unsatisfied_cmnt_cate5_convcmnt_cnt', 'unsatisfied_cmnt_cate6_convcmnt_cnt', 'unsatisfied_cmnt_cate7_convcmnt_cnt',
]);
const WHAT = '罗盘客服明细';
/** The date picker of the page this command reads (客服分析, /shop/service/customer-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = CUSTOMER_PICKER;

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass customer-staff — 罗盘 客服分析: the customer-service staff and their conversation figures, last 30 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone, once for the whole listing) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
Ordered as the platform answers with is_asc false — the only values seen sent to this endpoint, so no sort or other window is offered. One request per page, the configuration before the first.
Each row: customerId and customerName (the shop's own staff member) and metrics — { value, unit, unitCode } for online_days, manual_conv_cnt, un_serv_conv_cnt, avg_reply_dur,
valid_convcmnt_cnt, unsatisfied_convcmnt_cnt and the seven unsatisfied_cmnt_cate*_convcmnt_cnt (all coded count — avg_reply_dur too: the platform's number is passed on unconverted, read
it with its code) and unsatisfied_convcmnt_rate (a fraction). A cell of unit none has value null, never 0. What the seven categories are is not established (the page's labels are in the
answer's meta; --raw keeps them). total is the platform's own count.
Seen live (03:48 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (ending the platform's last day with data), two requests (the configuration,
page 1 - page 1 only, as the default run reads) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, an empty list, the durations' unit, other days than that run, the HTTP form (the configuration read included).
`;

const idOf = (row) => row?.cell_info?.customer_id?.customer_id_value?.value?.value_str;

/** One page of the list, checked against the contract above. Exported for tests. */
export function staffPage(json, what = WHAT) {
    const page = flatIn(json, what, { id: idOf, idName: 'customer id', paged: true, meta: true });
    for (const c of ['customer_id', 'customer_name', ...COLUMNS]) if (!page.meta.some((m) => m.index_name === c)) throw mismatch(what, `"meta" does not name the column ${c}`);
    return page;
}

/** One row as documented in the help. Exported for tests. */
export function staffRow(row) {
    return {
        customerId: needId(flatText(row, 'customer_id', WHAT), WHAT, 'customer_id'), customerName: flatText(row, 'customer_name', WHAT),
        metrics: Object.fromEntries(COLUMNS.map((c) => [c, flatNumber(row, c, WHAT)])),
    };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'customer-staff', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', is_asc: 'false', page_no: String(page), page_size: String(pageSize) }),
        readPage: staffPage,
        rowKey: idOf,
        project: staffRow,
    });
}
