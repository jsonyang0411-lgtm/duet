// `compass search-terms`: the 罗盘 搜索词榜 — the search words of one category, ranked (pages /shop/search/drainage-terms
// and /shop/chance/rank-search; both sent this same request when captured, 2026-09-28).
//
// Same request the pages send: GET /compass_api/shop/mall/search_analysis/industry_words/compass_rank_v3
//   page_no, page_size 10, rank_type 1, search_intent 0, sort_field "", is_asc false, activity_id "", is_activity false,
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the window the page's date picker gives; as captured, the 7 days ending the capture day's yesterday),
//   industry_id, cate_id = category_id = <second-level category id>, total_cate_id = "<first-level id>,<second-level id>",
//   index_selected = search_show_ucnt,search_ucnt,pay_amt,product_show_ucnt,prod_show_click_ratio,prod_click_pay_ratio.
// index_selected is the page's saved default selection: config_center/shop/index_config?scene_identity=
// industry_search_word_rank_v3 answered exactly these six as selected_index_list, in this order, is_default true, and named
// eight more indicators (related_product_cnt, compete_index, pay_cnt, pay_ucnt, …) that have never been requested here.
// The date window and the category are described in market-common.mjs: 近7天 only, the category is the page's default
// (read from cate_list scene 9, the scene these two pages use) unless --industry-id / --category-id give another.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). Each of the two pages asks GET /compass_api/config_center/data_range_v2 with data_type search_operation_word_rank and its own path
// - /shop/search/drainage-terms (capture search-terms.json, 2026-09-28: the configuration at record 194, cate_list at 215, compass_rank_v3 at 225) and /shop/chance/rank-search (rank-search.json: 65, 85, 86) - once,
// before the category and the list, and the picker ends its 近7天 window at the last day the platform has data for: usually yesterday, in the early hours the day before. Each page has this one picker only, so the
// order of the captured requests is not ambiguous; the page code agrees: the word-rank component both pages embed builds its picker with bizType "search_operation_word_rank" and its list request takes date_value
// from it (shop_market/static/js/8222.cd6290d2.js @76888). The command takes the 搜索词 page's path (/shop/search/drainage-terms): its name and the facts file of 2026-10-10 pair it with that page; the 市场 › 搜索榜
// page's configuration (same data_type, path /shop/chance/rank-search) was read at 02:44 as well and had the same last day with data - whether the platform ever answers the two paths differently is not known, and
// no option picks the other page. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass search-terms` with no arguments answered [PLATFORM_ERROR] st 100008 ::
// 搜索词榜 page 1: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days
// before the day). It now reads the configuration first and alone - before the category lookup (src/commands/compass/picker-window.mjs, through runRankBoard's spec.picker: one GET, the picker's own request) - and
// takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on
// stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77,
// another shape) ends the run before the category and the list, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): with the configuration read first this command exited 0 at 03:52 - the window 近7天 2026-10-02 … 2026-10-08, which is the
// configuration's range and the platform's last day with data, and one [WINDOW_NOT_YESTERDAY] note - and exited 0 again at 04:08 on this code. At 02:38 the clock's window had been refused (st 100008, above): the
// platform accepts the window the picker gives on THIS endpoint.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the rows against the page's display; a page after the first; the HTTP form of the configuration read (the command is HTTP_UNSUPPORTED: --transport http is refused before anything is sent, with or without the
// configuration read).
// rank_type 1, search_intent 0 and the ascending / sort fields are the only values seen; no option changes them.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { info_list: { compass_general_table_value:
//   { basic_meta, data: [{ cell_info }…], data_key_list, meta: [], page_result: { page_no, page_size, total } }, data_type } } } }.
// Row cells: rank (cell_type 1, value { unit 5, value }; 1…10 on page 1), query (cell_type 1, value { unit 1, value_str }),
// six metric cells (cell_type 2, index_values { extra_value { lower, upper }, out_period_ratio }), is_cate_query (0 or 1),
// hot_product (cell_type 70, product_list of up to 3 products), and cells that carried no payload: shop_show_product,
// shop_product_diagnosis, origin_search_cate_id / origin_search_industry_id (unit 1, no text).
// Every metric of every row was a RANGE (lower / upper) — the market figures of a search word are not exact — with
// out_period_ratio (较上周期) as a fraction (values below 0 occur). page_result.total counted the whole list (it is not the
// fixed board size the boards have) and the read ends when it is reached, on an empty page, or at the page cap.
// Units (common.mjs codes): pay_amt 3 (fen), search_ucnt / search_show_ucnt / product_show_ucnt 5 (count),
// prod_show_click_ratio / prod_click_pay_ratio 4 (a fraction in [0, 1]), out_period_ratio 4. The magnitude of unit 3 was
// corroborated on the shop rank (see market-common.mjs); the page's display was not compared.
// The indicator labels below come from that index_config answer (page UI text), not from a page display check.
//
// Every row must carry all six metric cells (cell_type 2, index_values; all 20 captured rows did): a row that lacks one is a changed
// answer (SCHEMA_MISMATCH), not a null metric. A first page with no rows while total counts some is SCHEMA_MISMATCH too.
//
// Not seen: a page after the first (page_no, the page's own size 10 and the total are the only paging facts), another
// category than the default, rank_type / search_intent other than 1 / 0, an empty list, rows whose hot_product cell has no
// product list. The meaning of is_cate_query (name only) is not verified. HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, cellOf, flagOf, metric, numberOf, productsOf, rankListHelp, runRankBoard,
    tablePage, textOf, windowQuery,
} from './market-common.mjs';

export const METRICS = ['search_show_ucnt', 'search_ucnt', 'pay_amt', 'product_show_ucnt', 'prod_show_click_ratio', 'prod_click_pay_ratio'];
const PAGE_SIZE = 10;
const SCENE = 9;
/** The date picker of the page (搜索 › 搜索词, /shop/search/drainage-terms; 市场 › 搜索榜 has the same picker name under /shop/chance/rank-search): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'search_operation_word_rank', path: '/shop/search/drainage-terms' });

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass search-terms — 罗盘 搜索词榜: the search words of one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21) — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before).
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before the category lookup and the list, alone) and takes
the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10
this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. With the picker's window (2026-10-02 … 2026-10-08) the command exited 0 at 03:52 and again at 04:08 (read only, page transport, default arguments): the platform accepts the window the picker gives on this endpoint. When the window does
not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the list is asked — and the result's window says it too: { begin, end, latestDate (the configuration's last day with data),
endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the category lookup, with its
own error: nothing falls back to "yesterday" and nothing is retried. (--transport http is refused for this command before anything is sent - HTTP_UNSUPPORTED; the configuration read changes nothing about that.)
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads (the 市场 › 搜索榜 page asks with --path /shop/chance/rank-search; no option picks it). No other window has been seen sent to
this endpoint, so none is offered. The same list is on the 搜索 › 搜索词 page and the 市场 › 搜索榜 page.
Each row: rank, query (the word), isCategoryQuery (the platform's is_cate_query flag), metrics and hotProducts (up to 3
products the platform shows for the word: productId, name, status / statusName (the front end's product enum), auditStatus code).
metrics (labels from the page's own indicator config): search_ucnt 搜索人数, search_show_ucnt 搜索结果曝光人数,
product_show_ucnt 商品曝光人数, prod_show_click_ratio 商品点击率（人数）, pay_amt 搜索用户支付金额,
prod_click_pay_ratio 商品点击-成交转化率（人数）. Each metric is { unit, unitCode, value, lower, upper, changeRatio }: the
market figures are RANGES (lower / upper, value null), unit fen = 分 (the page shows 元 = / 100), count, ratio = a fraction;
changeRatio = 较上周期. total is the platform's own count of the list.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display (no row
was compared with it), pages after the first, other categories, other rank_type / search_intent values; other days than those runs; the HTTP form (none: see above).
`;

/** One page of the word list, checked against the contract above. Exported for tests. */
export function termsPage(json, what = 'search-terms') {
    return tablePage(json, 'info_list', what, (row) => textOf(cellOf(row, 'query')), 'query text', METRICS);
}

export function termRow(row) {
    return {
        rank: numberOf(cellOf(row, 'rank')),
        query: textOf(cellOf(row, 'query')),
        isCategoryQuery: flagOf(cellOf(row, 'is_cate_query')),
        metrics: Object.fromEntries(METRICS.map((m) => [m, metric(cellOf(row, m))])),
        hotProducts: productsOf(cellOf(row, 'hot_product')),
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'search-terms', label: '搜索词榜', path: '/compass_api/shop/mall/search_analysis/industry_words/compass_rank_v3',
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE, picker: PICKER,
        query: ({ page, pageSize, window, category }) => {
            const second = category.categoryId.split(',')[1];
            return {
                page_no: String(page), page_size: String(pageSize), rank_type: '1', search_intent: '0', sort_field: '', is_asc: 'false',
                ...windowQuery(window), activity_id: '', is_activity: 'false', industry_id: category.industryId,
                cate_id: second, category_id: second, total_cate_id: category.categoryId, index_selected: METRICS.join(','),
            };
        },
        readPage: (json, what) => termsPage(json, what),
        rowKey: (row) => textOf(cellOf(row, 'query')),
        project: termRow,
    });
}
