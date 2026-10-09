// `compass video-authors`: the shop's own short-video ACCOUNTS ranked by what they sold in the last 7 days — 罗盘 内容 › 短视频概览 › 作者榜
// (page /shop/video/overview; CP-05). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/video/overview/author_rank
//   begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), date_type 21, activity_id "", account_type 1 (自营账号: the front
//   end's SELF_EMPLOY, video-common.mjs), page_no, page_size 5, sort_field pay_amt, is_asc false.
// Only these values have been seen sent, so no filter, sort or window option is offered; the answer is ordered by pay_amt, largest first.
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
import { authorOf, metricsOf } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/overview/author_rank';
export const PAGE_SIZE = 5;
export const METRICS = Object.freeze(['pay_amt', 'pay_cnt', 'product_click_cnt', 'live_pay_amt', 'lead_shop_pay_amt', 'search_pay_amt', 'lead_to_other_pay_amt']);
const WHAT = '罗盘短视频作者榜';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass video-authors — 罗盘 短视频概览: the shop's own video accounts ranked by sales, last 7 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); 自营账号 only (account_type 1), ordered by pay_amt, largest
first — the only values seen sent to this endpoint, so no other is offered.
Each row: author { authorId, name, shortId, fansCnt, authorType (the platform's text label) } and metrics — { value, unit, unitCode, lastValue,
changeRatio, share, benchmark } for pay_amt, lead_shop_pay_amt, live_pay_amt, search_pay_amt, lead_to_other_pay_amt (fen = 分, the page shows 元 =
/ 100) and pay_cnt, product_click_cnt (count). A metric of unit none has no figure (null, never 0). What the four sub-amounts count is not
established beyond their names. total is the platform's own count.
Not verified: the page's display, pages after the first, an empty list, the sub-amounts' meaning, the HTTP form.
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
        command: 'video-authors', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', headers: APP_HEADERS,
        query: (page, pageSize, w) => ({ ...windowQuery(w), activity_id: '', account_type: '1', page_no: String(page), page_size: String(pageSize), sort_field: 'pay_amt', is_asc: 'false' }),
        readPage: authorPage,
        rowKey: (row) => needId(idOfRow(row), WHAT, 'author id'),
        project: authorRow,
    });
}

