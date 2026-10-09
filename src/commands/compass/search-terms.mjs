// `compass search-terms`: the 罗盘 搜索词榜 — the search words of one category, ranked (pages /shop/search/drainage-terms
// and /shop/chance/rank-search; both sent this same request when captured, 2026-09-28).
//
// Same request the pages send: GET /compass_api/shop/mall/search_analysis/industry_words/compass_rank_v3
//   page_no, page_size 10, rank_type 1, search_intent 0, sort_field "", is_asc false, activity_id "", is_activity false,
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday),
//   industry_id, cate_id = category_id = <second-level category id>, total_cate_id = "<first-level id>,<second-level id>",
//   index_selected = search_show_ucnt,search_ucnt,pay_amt,product_show_ucnt,prod_show_click_ratio,prod_click_pay_ratio.
// index_selected is the page's saved default selection: config_center/shop/index_config?scene_identity=
// industry_search_word_rank_v3 answered exactly these six as selected_index_list, in this order, is_default true, and named
// eight more indicators (related_product_cnt, compete_index, pay_cnt, pay_ucnt, …) that have never been requested here.
// The date window and the category are described in market-common.mjs: 近7天 only, the category is the page's default
// (read from cate_list scene 9, the scene these two pages use) unless --industry-id / --category-id give another.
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

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass search-terms — 罗盘 搜索词榜: the search words of one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. The same list is on the 搜索 › 搜索词 page and the 市场 › 搜索榜 page.
Each row: rank, query (the word), isCategoryQuery (the platform's is_cate_query flag), metrics and hotProducts (up to 3
products the platform shows for the word: productId, name, status / statusName (the front end's product enum), auditStatus code).
metrics (labels from the page's own indicator config): search_ucnt 搜索人数, search_show_ucnt 搜索结果曝光人数,
product_show_ucnt 商品曝光人数, prod_show_click_ratio 商品点击率（人数）, pay_amt 搜索用户支付金额,
prod_click_pay_ratio 商品点击-成交转化率（人数）. Each metric is { unit, unitCode, value, lower, upper, changeRatio }: the
market figures are RANGES (lower / upper, value null), unit fen = 分 (the page shows 元 = / 100), count, ratio = a fraction;
changeRatio = 较上周期. total is the platform's own count of the list. Not verified: the page's display, pages after the
first, other categories, other rank_type / search_intent values.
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
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE,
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
