// `compass rank-product`: the 罗盘 市场 › 商品榜 (热销榜) — the products that sold in one category, ranked (pages
// /shop/chance/rank-product and /shop/chance/product-rank; both sent this same request when captured, 2026-09-28).
//
// Same request the pages send: GET /compass_api/shop/product/product_rank/market_hot_sale
//   page_no, page_size 10, industry_id, category_id = "<first-level id>,<second-level id>", brand_type -1, price_bin "不限",
//   search_info "", rank_data_type 1, date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the
//   platform has data for - on the captures' day, yesterday), activity_id "".
// price_bin "不限" (= no price limit) is the first option of GET /compass_api/shop/product/product_rank/price_bin (six options
// on that answer: 不限 and five bands) and is what both pages sent; search_info "" is an empty search; brand_type -1,
// rank_data_type 1 are the only values seen. No option changes any of them. The window and the category are described in
// market-common.mjs: 近7天 only; the category is the page's default (both pages read cate_list with scene 9 and scene 4, and
// the two answers gave the same category; scene 4 is read here) unless --industry-id / --category-id give another.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品榜 component of the 市场 app has one date picker per board tab and shows the one of the open tab: for the tab
// 总榜 (rank_type "1", the default when the page's URL names none, @79223) that is the default branch of its hook, multi_product_rank (shop_market/static/js/1244.608677c8.js: the hook @13956 - product_refund_rank for the
// two refund tabs, search_product_rank for 搜索榜, multi_product_live_rank for 直播榜, product_rank_author for 达人带货榜, multi_product_rank for the rest, @14661 -, the picker's onChange writing the store's date_value
// @16626, and the board of 总榜 - the component rendered for rank_type "1" @76790, whose apiFunc is module 68146's Oe9 = market_hot_sale (@41147) - fetching with the store's date_value through api_params @79859). The page asks
// GET /compass_api/config_center/data_range_v2 for ALL FIVE pickers when it loads (captures rank-product.json, page /shop/chance/rank-product, and product-rank.json, page /shop/chance/product-rank, 2026-09-28: data_type
// multi_product_rank, product_rank_author, search_product_rank, product_refund_rank, multi_product_live_rank, with the page's path, at records 74 … 78 and 67 … 71; the first market_hot_sale request at 102 and 98), so the
// ORDER of the captured requests does not say which picker this request follows - the page's code does (evidence B: the tab → picker mapping and the board's use of date_value are read from the code, never seen in a
// request). The command names the path /shop/chance/rank-product (the page of its name and of its first capture); the other page, /shop/chance/product-rank, asks the same picker with its own path. The picker ends
// its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// This command used to send the 7 days ending yesterday by the clock. At 02:38 on 2026-10-10 `dy compass rank-product` with no arguments answered [PLATFORM_ERROR] st 621000704 「调用下游失败，请稍后重试」 on page 1
// (the line "rank-product [PLATFORM_ERROR] st 621000704 :: 商品榜 page 1: st <digits> — 调用下游失败，请稍后重试" of the main window's sweep of the 107 罗盘 read commands) - NOT the st 100008 「日期校验失败」 that 48 of the
// others answered, so the platform did not state the window as the cause; whether the window it sent (ending 2026-10-09, two days after the last day with data of 2026-10-08, which the configurations read at 02:44 gave) was
// the cause is NOT known. The same defaults had answered with rows in the daytime (2026-09-29, the 7 days ending that day's yesterday). The window is now the page's (what the runs of the night showed is below, at SEEN LIVE).
// It now reads the configuration first and alone (picker-window.mjs, through runRankBoard's spec.picker: one GET, the picker's own request, before the default category's
// lookup and before page 1) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday
// (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a
// login that is gone 77, another shape) ends the run before the category lookup and page 1, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE, twice: this command with the configuration read first, at 03:52 and again at 04:07 on 2026-10-10 (page transport, read only; the main window's runs of that night, kept outside the repository): exit 0 both times,
// with the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the
// platform accepted that window on this endpoint. That is all the runs show about the st 621000704 of 02:38: the platform never named the window as its cause, and whether it was the cause is still not known.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); whether the two pages' configurations agree (both were read at 02:44 and had the same
// data_range_map keys and max_date, but only this page's path is sent); the HTTP form (the configuration read included).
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
// an empty board, a row without shop_list. HTTP form: not yet checked (the configuration read included).

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, idOf, isObject, listPage, mismatch, rankListHelp, runRankBoard, valueRange,
    windowQuery,
} from './market-common.mjs';

export const METRICS = ['new_pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'product_click_pay_cnt_ratio'];
const PAGE_SIZE = 10;
const SCENE = 4;
/** The date picker of the board this command reads (the tab 总榜 of the 商品榜 component, page /shop/chance/rank-product): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'multi_product_rank', path: '/shop/chance/rank-product' });

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-product — 罗盘 商品榜 (热销): the products that sold in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for - usually yesterday (Beijing time), in the early hours the day
before. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone - before the default
category's lookup and before page 1) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does
not decide. Found live at 02:38 on 2026-10-10: this command, which sent the 7 days ending yesterday (2026-10-09), answered st 621000704 「调用下游失败，请稍后重试」 - not the st 100008 「日期校验失败」 of the commands
whose window the platform refused - so the window is not the stated cause, and whether it was the cause is not known (the same defaults answered with rows in the daytime of 2026-09-29); the configurations read at 02:44
said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr - [WINDOW_NOT_YESTERDAY], before anything else is asked - and the result's window says
it too: window { begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a
login that is gone, another shape) ends the run before the category lookup and page 1, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. No other window has been seen sent to this endpoint, so none is offered. The price filter is the page's 不限
(no limit), the search is empty, and brand_type is -1 as on the page: no option changes them. The same list is on the 市场 › 商品榜 (/shop/chance/rank-product) and 商品 › 商品榜 (/shop/chance/product-rank) pages;
the picker is the same on both, and this command sends the first page's path.
Each row: rank, productId, name, price (the platform's display text: a price like "¥88", or a band), newlyOnRanking,
categoryIds { category, second, third, leaf } (the platform's numbers), shops [{ shopId, shopName }], metrics — the
platform's own names: new_pay_amt, pay_combo_cnt, product_click_cnt, product_click_pay_cnt_ratio. Every metric is a RANGE:
{ unit, unitCode, value: null, lower, upper } with unitCode the platform's unit string (price → fen = 分, the page shows
元 = / 100; number → count; ratio → a fraction). total is the platform's own count of the board.
Seen live twice with the configuration read first (03:52 and 04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint. That is all the runs show about the st 621000704 of 02:38: the platform never named the window as its cause, and whether it was the cause is still not known.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, other categories, the meaning of new_pay_amt beyond its name, other days than those runs, the HTTP form (the configuration read included).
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
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE, picker: PICKER,
        query: ({ page, pageSize, window, category }) => ({
            page_no: String(page), page_size: String(pageSize), industry_id: category.industryId, category_id: category.categoryId,
            brand_type: '-1', price_bin: '不限', search_info: '', rank_data_type: '1', ...windowQuery(window), activity_id: '',
        }),
        readPage: (json, what) => hotSalePage(json, what),
        rowKey: (row) => idOf(row.product_info.id),
        project: hotSaleRow,
    });
}
