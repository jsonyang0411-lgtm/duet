// `compass rank-product`: the 罗盘 市场 › 商品榜 (热销榜) — the products that sold in one category, ranked (pages
// /shop/chance/rank-product and /shop/chance/product-rank; both sent this same request when captured, 2026-09-28).
//
// Same request the pages send: GET /compass_api/shop/product/product_rank/market_hot_sale
//   page_no, page_size 10, industry_id, category_id = "<first-level id>,<second-level id>", brand_type -1, price_bin "不限",
//   search_info "", rank_data_type 1, date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending
//   yesterday), activity_id "".
// price_bin "不限" (= no price limit) is the first option of GET /compass_api/shop/product/product_rank/price_bin (six options
// on that answer: 不限 and five bands) and is what both pages sent; search_info "" is an empty search; brand_type -1,
// rank_data_type 1 are the only values seen. No option changes any of them. The window and the category are described in
// market-common.mjs: 近7天 only; the category is the page's default (both pages read cate_list with scene 9 and scene 4, and
// the two answers gave the same category; scene 4 is read here) unless --industry-id / --category-id give another.
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: { data_result: [row…], page_result:
//   { page_no: 1, page_size: 10, total }, has_comp_permission, show_comp, main_industry, up_rank_num, version } }.
// Each row: product_info { id (19-digit string), name, rank (1…10 consecutive), price_bin (the product's displayed price,
// "¥88", or a band "¥100-¥200" for some rows), newly_on_ranking, is_follow, brand_type, category_id,
// second_category_id, third_category_id, leaf_category_id, shop_list [{ shop_id, shop_name, image, author_info }],
// image_url, url_list, product_detail_h5_url, … }, four figure cells and flags. The figure cells are
//   { value_range: [{ unit, value }, { unit, value }] } — lower then upper, lower < upper on every cell — with the unit STRINGS
//   price / number / ratio: new_pay_amt (price), pay_combo_cnt (number), product_click_cnt (number),
//   product_click_pay_cnt_ratio (ratio; all bounds in [0, 1]). Every figure of every row was a range.
// flow_index, hot_index and trade_index were empty strings and key_point_list an empty list on every row: not projected.
// Units: "price" is fen — in the captured rows the unit price implied by new_pay_amt / pay_combo_cnt contained the displayed
// price × 100 on every single-price row and × 1 on none — "number" a count, "ratio" a fraction. The labels of the columns
// were not captured for this board; new_pay_amt is read from its name ("new" and how it differs from a plain pay amount is
// not stated anywhere captured).
//
// Every row must carry the four figure cells WITH their value_range (all 10 captured rows did); the empty object is what a board
// sends for a column it does not fill, and none of these four was empty — so an empty one is a changed answer (SCHEMA_MISMATCH).
//
// Not seen: any page after the first, another category, another price_bin / brand_type / search_info / rank_data_type,
// an empty board, a row without shop_list. HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, idOf, isObject, listPage, mismatch, rankListHelp, runRankBoard, valueRange,
    windowQuery,
} from './market-common.mjs';

export const METRICS = ['new_pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'product_click_pay_cnt_ratio'];
const PAGE_SIZE = 10;
const SCENE = 4;

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-product — 罗盘 商品榜 (热销): the products that sold in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. The price filter is the page's 不限 (no limit), the search is empty, and
brand_type is -1 as on the page: no option changes them. The same list is on the 市场 › 商品榜 and 商品 › 商品榜 pages.
Each row: rank, productId, name, price (the platform's display text: a price like "¥88", or a band), newlyOnRanking,
categoryIds { category, second, third, leaf } (the platform's numbers), shops [{ shopId, shopName }], metrics — the
platform's own names: new_pay_amt, pay_combo_cnt, product_click_cnt, product_click_pay_cnt_ratio. Every metric is a RANGE:
{ unit, unitCode, value: null, lower, upper } with unitCode the platform's unit string (price → fen = 分, the page shows
元 = / 100; number → count; ratio → a fraction). total is the platform's own count of the board. Not verified: the page's
display, pages after the first, other categories, the meaning of new_pay_amt beyond its name.
`;

/** One page of the product board, checked against the contract above. Exported for tests. */
export function hotSalePage(json, what = 'rank-product') {
    const page = listPage(json, 'data_result', what, (row) => idOf(row.product_info.id), 'product id', (row) => row.product_info.rank);
    page.list.forEach((row, i) => {
        for (const m of METRICS) {
            // a projected column must carry its value_range: the empty object is what a board sends for a column it does NOT fill
            if (!isObject(row[m]) || !('value_range' in row[m])) throw mismatch(what, `row ${i} has no "${m}" cell carrying a value_range`);
            valueRange(row[m], `${what} row ${i} ${m}`);
        }
        if (row.product_info.shop_list !== undefined && !Array.isArray(row.product_info.shop_list)) throw mismatch(what, `row ${i}: "shop_list" is not a list`);
    });
    return page;
}

const text = (v) => (typeof v === 'string' && v ? v : null);
const num = (v) => (typeof v === 'number' ? v : null);

export function hotSaleRow(row) {
    const p = row.product_info;
    return {
        rank: num(p.rank),
        productId: idOf(p.id),
        name: text(p.name),
        price: text(p.price_bin),
        newlyOnRanking: typeof p.newly_on_ranking === 'boolean' ? p.newly_on_ranking : null,
        categoryIds: { category: num(p.category_id), second: num(p.second_category_id), third: num(p.third_category_id), leaf: num(p.leaf_category_id) },
        shops: Array.isArray(p.shop_list) ? p.shop_list.map((s) => ({ shopId: idOf(s?.shop_id), shopName: text(s?.shop_name) })) : null,
        metrics: Object.fromEntries(METRICS.map((m) => [m, valueRange(row[m], m)])),
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'rank-product', label: '商品榜', path: '/compass_api/shop/product/product_rank/market_hot_sale',
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE,
        query: ({ page, pageSize, window, category }) => ({
            page_no: String(page), page_size: String(pageSize), industry_id: category.industryId, category_id: category.categoryId,
            brand_type: '-1', price_bin: '不限', search_info: '', rank_data_type: '1', ...windowQuery(window), activity_id: '',
        }),
        readPage: (json, what) => hotSalePage(json, what),
        rowKey: (row) => idOf(row.product_info.id),
        project: hotSaleRow,
    });
}
