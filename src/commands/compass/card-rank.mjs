// `compass card-rank`: the 罗盘 市场 › 商品卡榜 — the product cards (商品卡) that sold in one category, ranked (page
// /shop/chance/merchandise-product-rank).
//
// Same request the page sends (captured 2026-09-28; sent twice, identical): GET /compass_api/shop/mall/product_rank/
// product_card_hot_v2
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the platform has data for - on the capture's day, yesterday), activity_id "",
//   category_id = "<first-level id>,<second-level id>", sort_field pay_amt, is_asc false, rank_data_type 1, brand_type -1,
//   industry_id, page_no, page_size 10, top_myshop false, price_bin "不限", search_info "".
// price_bin "不限" (= no price limit) is the first option of product_rank/price_bin (the page loaded it) and is what the page
// sent; top_myshop false, sort_field pay_amt / is_asc false, search_info "" , brand_type -1 and rank_data_type 1 are the only
// values seen. No option changes them. The window and the category are described in market-common.mjs: 近7天 only; the
// category is the page's default (the page read cate_list with scene 9 and scene 4; scene 4 is read here) unless
// --industry-id / --category-id give another.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品榜 component of the 市场 app has one date picker per board tab and shows the one of the open tab: for the tab
// 商品卡榜 (rank_type "3") that is the default branch of its hook, multi_product_rank (shop_market/static/js/1244.608677c8.js: the hook @13956 - product_refund_rank for the two refund tabs, search_product_rank for
// 搜索榜, multi_product_live_rank for 直播榜, product_rank_author for 达人带货榜, multi_product_rank for the rest, @14661 -, the picker's onChange writing the store's date_value @16626, and the card board - the component
// rendered for rank_type "3" @76991, which calls product_card_hot_v2 as module 2280's aA1 (@7984) with `{...api_params.date_value, category_id, sort_field, …}` @8941, api_params.date_value being the store's @79859).
// The page asks GET /compass_api/config_center/data_range_v2
// for ALL FIVE pickers when it loads (capture card-rank.json, 2026-09-28: data_type multi_product_rank, product_rank_author, search_product_rank, product_refund_rank, multi_product_live_rank, all with path
// /shop/chance/merchandise-product-rank, at records 74 … 78; the first product_card_hot_v2 request at 100), so the ORDER of the captured requests does not say which picker this request follows - the page's code does
// (evidence B: the tab → picker mapping and the board's use of date_value are read from the code, never seen in a request). The picker ends its 近7天 window at the last day the platform has data for - usually
// yesterday, in the early hours the day before.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass card-rank` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」 on page 1
// (the line "card-rank [PLATFORM_ERROR] st 100008 :: 商品卡榜 page 1: st <digits> — 日期校验失败" of the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day
// with data was 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs, through runRankBoard's spec.picker: one GET, the picker's own request, before the default
// category's lookup and before page 1) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end
// yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification
// wall 76, a login that is gone 77, another shape) ends the run before the category lookup and page 1, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE, twice: this command with the configuration read first, at 03:52 and again at 04:07 on 2026-10-10 (page transport, read only; the main window's runs of that night, kept outside the repository): exit 0 both times,
// with the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the
// platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10);
// which path the page's picker sends when the board is opened from another page (the 商品榜 component is also mounted on /shop/chance/product-rank and /shop/chance/rank-product, where the captures asked the same five
// pickers with those paths). (This command has no HTTP form: HTTP_UNSUPPORTED, below.)
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: { card_list: [row…], data_head: [{ index_name,
//   index_display }], page_result: { page_no: 1, page_size: 10, total }, has_comp_permission, show_comp } }.
// Each row: rank (1…10 consecutive), product_info { id (19-digit string), name, price_bin (the displayed price, or a band),
// image, desc, price {}, leaf_category_id, product_detail_h5_url, qr_code }, shop_info { shop_id, shop_name, shop_logo,
// author_info { … } }, newly_on_ranking, promote { unit: "number", value }, figure cells { value_range: [{ unit, value },
// { unit, value }] } (lower then upper, lower < upper on every cell; every figure of every row was a range): pay_amt
// (price), pay_combo_cnt (number), product_click_cnt (number), click_pay_rate (ratio, all bounds in [0, 1]), and empty
// objects for show_cnt and pay_cnt (columns this board does not fill).
// The page's own column labels (data_head, page UI text): pay_amt 用户支付金额, product_click_cnt 点击次数, click_pay_rate
// 点击成交转化率, pay_combo_cnt 商品卡成交件数. "promote" is read from its name only (unit string "number").
// Units: "price" is fen — on the captured rows the unit price implied by pay_amt / pay_combo_cnt contained the displayed price
// × 100 on every single-price row and × 1 on none — "number" a count, "ratio" a fraction. Product ids were unique on the
// page while several rows shared a shop.
//
// Every row must carry the four projected figure cells WITH their value_range (all 10 captured rows did; the empty objects are
// show_cnt / pay_cnt, which are not projected), or it is SCHEMA_MISMATCH.
//
// Not seen: any page after the first, another category, another sort / price_bin / top_myshop / brand_type, an empty
// board. The two identical requests answered slightly different bodies (a few bytes apart): the board moves between requests.
// HTTP form: none. This command is in HTTP_UNSUPPORTED (transports.mjs): the platform answered code 11001 「当前网络不稳定」 to the request without the page's signature (2026-09-29, one observation), so
// --transport http is refused before anything is sent; the configuration read changes nothing about that (the offline tests still exercise the form of both requests over a stand-in fetch).

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, idOf, isObject, listPage, mismatch, rankListHelp, runRankBoard, valueRange,
    windowQuery,
} from './market-common.mjs';

export const METRICS = ['pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'click_pay_rate'];
const PAGE_SIZE = 10;
const SCENE = 4;
/** The date picker of the board this command reads (the tab 商品卡榜 of the 商品榜 component, page /shop/chance/merchandise-product-rank): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'multi_product_rank', path: '/shop/chance/merchandise-product-rank' });

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass card-rank — 罗盘 商品卡榜: the product cards that sold in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for - usually yesterday (Beijing time), in the early hours the day
before. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone - before the default
category's lookup and before page 1) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does
not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused - st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with
data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr - [WINDOW_NOT_YESTERDAY], before anything else is asked - and the result's window says it too: window { begin, end,
latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another
shape) ends the run before the category lookup and page 1, with its own error: nothing falls back to "yesterday" and nothing is retried. (--transport http is refused for this command before anything is sent -
HTTP_UNSUPPORTED: the platform refused the board request without the page's signature; the configuration read changes nothing about that.) compass date-windows --biz ${PICKER.biz} --path ${PICKER.path}
shows what the page reads. No other window has been seen sent to this endpoint, so none is offered. Sorted by pay_amt descending, the price filter 不限 (no limit), the search empty,
top_myshop false, as the page: no option changes them.
Each row: rank, productId, name, price (the platform's display text: a price like "¥88", or a band), shop { shopId,
shopName }, newlyOnRanking, promote (the platform's number, read from its name only), metrics (labels from the page's own
column heads): pay_amt 用户支付金额, product_click_cnt 点击次数, click_pay_rate 点击成交转化率, pay_combo_cnt 商品卡成交件数.
Every metric is a RANGE: { unit, unitCode, value: null, lower, upper } with unitCode the platform's unit string (price →
fen = 分, the page shows 元 = / 100; number → count; ratio → a fraction). total is the platform's own count of the board.
Several rows can belong to one shop.
Seen live twice with the configuration read first (03:52 and 04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, other categories, other days than those runs.
`;

/** One page of the card board, checked against the contract above. Exported for tests. */
export function cardPage(json, what = 'card-rank') {
    const page = listPage(json, 'card_list', what, (row) => idOf(row.product_info.id), 'product id', (row) => row.rank);
    page.list.forEach((row, i) => {
        for (const m of METRICS) {
            // a projected column must carry its value_range: the empty object is what this board sends for show_cnt / pay_cnt,
            // the columns it does NOT fill (and does not project)
            if (!isObject(row[m]) || !('value_range' in row[m])) throw mismatch(what, `row ${i} has no "${m}" cell carrying a value_range`);
            valueRange(row[m], `${what} row ${i} ${m}`);
        }
        if (row.shop_info !== undefined && !isObject(row.shop_info)) throw mismatch(what, `row ${i}: "shop_info" is not an object`);
    });
    return page;
}

const text = (v) => (typeof v === 'string' && v ? v : null);

export function cardRow(row) {
    const p = row.product_info;
    const shop = isObject(row.shop_info) ? row.shop_info : null;
    return {
        rank: typeof row.rank === 'number' ? row.rank : null,
        productId: idOf(p.id),
        name: text(p.name),
        price: text(p.price_bin),
        shop: shop ? { shopId: idOf(shop.shop_id), shopName: text(shop.shop_name) } : null,
        newlyOnRanking: typeof row.newly_on_ranking === 'boolean' ? row.newly_on_ranking : null,
        promote: typeof row.promote?.value === 'number' ? row.promote.value : null,
        metrics: Object.fromEntries(METRICS.map((m) => [m, valueRange(row[m], m)])),
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'card-rank', label: '商品卡榜', path: '/compass_api/shop/mall/product_rank/product_card_hot_v2',
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE, picker: PICKER,
        query: ({ page, pageSize, window, category }) => ({
            ...windowQuery(window), activity_id: '', category_id: category.categoryId, sort_field: 'pay_amt', is_asc: 'false',
            rank_data_type: '1', brand_type: '-1', industry_id: category.industryId, page_no: String(page), page_size: String(pageSize),
            top_myshop: 'false', price_bin: '不限', search_info: '',
        }),
        readPage: (json, what) => cardPage(json, what),
        rowKey: (row) => idOf(row.product_info.id),
        project: cardRow,
    });
}
