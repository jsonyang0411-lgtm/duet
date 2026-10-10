// `compass video-authors`: the shop's own short-video ACCOUNTS ranked by what they sold in the last 7 days — 罗盘 内容 › 短视频概览 › 作者榜
// (page /shop/video/overview; CP-05). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/video/overview/author_rank
//   begin_date / end_date "YYYY/MM/DD 00:00:00" (the page's 近7天 window), date_type 21, activity_id "", account_type 1 (自营账号: the front
//   end's SELF_EMPLOY, video-common.mjs), page_no, page_size 5, sort_field pay_amt, is_asc false.
// Only these values have been seen sent, so no filter, sort or window option is offered; the answer is ordered by pay_amt, largest first.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 概览 page (/shop/video/overview) asks GET /compass_api/config_center/data_range_v2 with data_type video_rebuild and
// path /shop/video/overview before it asks this request (capture video-overview.json, 2026-09-28: the configuration at record 84, author_rank at 120), and the picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. The block reads the picker's value from the page store (content/static/js/async/4376.c0891a06.js, module 98593: the store's
// dateValue -> begin_date, end_date, date_type; the picker itself: 168.1f1c3057.js module 99117; see video-common.mjs VIDEO_PICKERS). This command used to send the 7 days ending yesterday by the clock; at 02:38
// on 2026-10-10 `dy compass video-authors` with no arguments answered [SCHEMA_MISMATCH] 罗盘短视频作者榜 page 1: "data" is missing, not a list (found live, read only, in the main window's sweep of the 107 罗盘
// read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day; the platform's st was 0 and it gave no reason). It now reads the configuration first and alone (picker-window.mjs, through runList's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range
// for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's
// window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the list is
// asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, with the configuration read first (page transport, read only, default arguments; the main window's runs of that night,
// kept outside the repository): exit 0 at 03:49 on 2026-10-10 with the window 2026-10-02 … 2026-10-08, and again at 04:07 (exit 0) - the platform accepted that window on this endpoint, which had answered "data" is
// missing to the clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: pages after the first; other days than those runs; the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28, page 1 holding every row: total 1, page size 5): { st: 0, msg: "", data: { module_data: { video_author_rank: {
//   compass_general_table_value: { basic_meta, data: [{ cell_info }…], data_key_list, meta: [], page_result: { page_no, page_size, total } }, data_type } } } }.
//   A row's cells: author (cell_type 55, author: { author_id, author_type (a two-character text label), cover_url, fans_cnt, nick_name, short_id }) and
//   seven metric cells — pay_amt, lead_shop_pay_amt, live_pay_amt, search_pay_amt, lead_to_other_pay_amt (unit 3, fen) and pay_cnt, product_click_cnt
//   (unit 5, count) — each { value, out_period_ratio } (no last_value in this table). What lead_shop_pay_amt / lead_to_other_pay_amt / live_pay_amt /
//   search_pay_amt count (the page's column labels were not captured) is NOT established beyond their names.
//
// Not seen: a page after the first, an empty list, more than one account, a last_value or benchmark on these cells. HTTP form: not yet checked.

import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, entityCol, listHelp, needId, needString, runList, tableIn } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { VIDEO_PICKERS, authorOf, metricsOf, pickerWindowHelp, seenWithPicker } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/overview/author_rank';
/** The 概览 page's date picker (video-common.mjs VIDEO_PICKERS). */
export const PICKER = VIDEO_PICKERS.overview;
export const PAGE_SIZE = 5;
export const METRICS = Object.freeze(['pay_amt', 'pay_cnt', 'product_click_cnt', 'live_pay_amt', 'lead_shop_pay_amt', 'search_pay_amt', 'lead_to_other_pay_amt']);
const WHAT = '罗盘短视频作者榜';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass video-authors — 罗盘 短视频概览: the shop's own video accounts ranked by sales, last 7 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
${pickerWindowHelp(PICKER, seenWithPicker('answered "data" is missing (st 0, no reason given)'),
    '自营账号 only (account_type 1), ordered by pay_amt, largest first — the only values seen sent to this endpoint, so no other is offered.')}
Each row: author { authorId, name, shortId, fansCnt, authorType (the platform's text label) } and metrics — { value, unit, unitCode, lastValue,
changeRatio, share, benchmark } for pay_amt, lead_shop_pay_amt, live_pay_amt, search_pay_amt, lead_to_other_pay_amt (fen = 分, the page shows 元 =
/ 100) and pay_cnt, product_click_cnt (count). A metric of unit none has no figure (null, never 0). What the four sub-amounts count is not
established beyond their names. total is the platform's own count.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, an empty list, the sub-amounts' meaning, other days than those runs, the HTTP form (the configuration read included).
`;

const idOfRow = (row) => row?.cell_info?.author?.author?.author_id;

/** One page of the ranking, checked against the contract above. Exported for tests. */
export function authorPage(json, what = WHAT) {
    return tableIn(json, 'video_author_rank', what, { id: idOfRow, idName: 'author id', columns: METRICS, paged: true });
}

/** One row as documented in the help. Exported for tests. */
export function authorRow(row) {
    const a = entityCol(row, 'author', 'author', WHAT);
    return { author: { ...authorOf(a, `${WHAT} author`), authorType: needString(a, 'author_type', `${WHAT} author`) }, metrics: metricsOf(row, METRICS, WHAT) };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'video-authors', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', account_type: '1', page_no: String(page), page_size: String(pageSize), sort_field: 'pay_amt', is_asc: 'false' }),
        readPage: authorPage,
        rowKey: (row) => needId(idOfRow(row), WHAT, 'author id'),
        project: authorRow,
    });
}

