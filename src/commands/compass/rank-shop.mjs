// `compass rank-shop`: the 罗盘 市场 › 店铺榜 — the shops of one category, ranked (page /shop/chance/rank-shop).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/market/shop_rank
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the window the page's date picker gives; as captured, the 7 days ending the capture day's yesterday), activity_id "",
//   is_activity false, rank_type 0, content_type 0, brand_type 0, pay_amt_lower -1, pay_amt_upper -1, sort_field pay_amt,
//   page_no, page_size 20, industry_id, category_id = ONE second-level category id (this list sends the id alone; the
//   other lists send "<first-level>,<second-level>"), and index_selected = pay_amt,pay_cnt,product_show_ucnt,
//   pay_user_unit_price,product_click_ucnt,pay_ucnt — the page's saved selection: config_center/shop/index_config?
//   scene_identity=market_shop_overall_rank answered exactly these six as selected_index_list, in this order, and named
//   two more (product_show_click_ratio, product_click_pay_ratio) that have never been requested here.
// rank_type 0 is the only value seen: the page's tabs are 「总榜」 (overall; that config's scene is called "overall rank" too)
// and 「飙升榜」 (rising), and this request is the 总榜 one. The page's own code (the captured shop_rank_shop chunk) builds it in
// its TOP200 mode — brand_type, pay_amt_lower and pay_amt_upper are only sent in that mode; the other positions (ROUND10_SELF,
// ROUND10_GOOD, ROUND10_BASE: the ten shops around your own rank / the good / the medium benchmark rank of
// shop_benchmark_list) send ranking_position_type instead — and declares extraItemsCount 1 for TOP200 (2 for the ROUND10
// positions) in its pagination. The
// page's table helper adds that count to EVERY page's size (page_size + extra rows a page; its own "共 N 条" total leaves the
// extras out): the extra item is the pinned own-shop row described below, so it is expected on every page, not only the first. pay_amt_lower / upper -1 / -1 means "no pay-amount filter" on that
// request (the filter bins come from index_range_list, which is not read here), sort_field pay_amt is the sort the answer marks
// as active. No option changes any of them.
// The window and the category are described in market-common.mjs: 近7天 only; the category is the page's default (read from
// cate_list scene 6) unless --industry-id / --category-id give another.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 店铺榜 page asks GET /compass_api/config_center/data_range_v2 with data_type market_shop_rank_abnormal_gmv and path
// /shop/chance/rank-shop once on load, before the board and the benchmark (capture rank-shop.json, 2026-09-28: the configuration at record 79, cate_list at 98, shop_benchmark_list at 99, shop_rank at 101), and the
// picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. The page has this one picker only, so the order of the captured requests is not
// ambiguous; the page code agrees: the 总榜 tab's picker is built with bizType "market_shop_rank_abnormal_gmv" (the default of the picker component; the 搜索榜 tab has market_shop_rank_search_abnormal_gmv, another
// board), its dateValue goes into the page's store, and the board request is built from that dateValue first, before index_selected, rank_type and the category (shop_market/static/js/shop_rank_shop.17d5d2f6.js
// @155742, @161777). This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass rank-shop` with no arguments answered [PLATFORM_ERROR] st 100008 :: 店铺榜 page 1:
// st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the
// day). It now reads the configuration first and alone - before the category lookup (src/commands/compass/picker-window.mjs, through runRankBoard's spec.picker: one GET, the picker's own request) - and takes the
// window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another
// shape) ends the run before the category and the board, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): with the configuration read first this command exited 0 at 03:52 - the window 近7天 2026-10-02 … 2026-10-08, which is the
// configuration's range and the platform's last day with data, and one [WINDOW_NOT_YESTERDAY] note - and exited 0 again at 04:08 on this code. At 02:38 the clock's window had been refused (st 100008, above): the
// platform accepts the window the picker gives on THIS endpoint.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the rows against the page's display; pages after the first; the HTTP form of the configuration read (over HTTP only the shop_product_list picker's was read, at 02:56).
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: { module_data: { search_shop_rank: {
//   compass_general_table_value: { basic_meta, data: [{ cell_info, extra }…], data_key_list, meta: [], page_result:
//   { page_no: 1, page_size: 20, total } , extra: { has_comp_permission, show_comp } }, data_type } } } }.
// Page 1 answered 21 rows for page_size 20: row 0 was the CALLER'S OWN shop (is_self 1, exact values, its own rank — not
// among the 20 below it), rows 1…20 the board's ranks 1…20 (is_self 0, consecutive). Whether later pages repeat the own row
// is unknown. So the rows are split by the is_self flag: `rows` = the board rows, `self` = the own row (first one seen).
// Every row must carry an is_self of 0 or 1, a shop id and its six metric cells (the own row too), and at most one row may be the
// own one, or it is SCHEMA_MISMATCH.
// Cells: rank (cell_type 2: index_values value, last_value, last_period_change, extra_value.first_on_rank), shop (54:
// shop { shop_id (string), shop_name, shop_logo, qr_code? }), six metric cells (2), product_list (70: 3 products),
// is_self (1: value 0/1), rank_position_tag_list (6, no payload). Other shops' metrics are RANGES (extra_value lower /
// upper, all six metrics on all 20 rows, lower ≤ upper); only the own row has exact values. Units (the front end's enumeration,
// market-common.mjs): pay_amt and pay_user_unit_price 3 (PRICE: fen, shown as ¥ = value / 100), the other four 5 (NUMBER); rank
// cells 5. Independent corroboration: the own row's pay_amt was very close to, and a little below, the same shop's 交易 overview
// pay_amt for the same window (unit 3 in both; the rank row covers one category, so not equal), the other metrics were
// smaller (a category is a subset), none 100× apart. Page display not compared.
// rankChange = last_period_change = lastRank − rank on every row that carried both (20/20; positive = moved up); the one
// row with no previous rank (unit 6) had first_on_rank 1, the others 0 — the page's rank cell calls it is_first_on_rank (first
// time on the board).
// page_result.total was a fixed board size (the same on every board captured, several pages of 20): the read ends when that many
// board rows have been read, on an empty page, or at the page cap.
//
// Not seen: any page after the first, another category, another rank_type / content_type / brand_type, an empty board, a
// board that contains the caller's shop among its rows (the rows would then lose it to `self` and the read would report
// complete false — conservative), rows without a product list. product status is the front end's enum (statusName),
// auditStatus stays a code. HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, cellOf, idOf, metric, mismatch, numberOf, productsOf, rankListHelp,
    rankOf, runRankBoard, tablePage, windowQuery,
} from './market-common.mjs';

export const METRICS = ['pay_amt', 'pay_cnt', 'product_show_ucnt', 'pay_user_unit_price', 'product_click_ucnt', 'pay_ucnt'];
const PAGE_SIZE = 20;
const SCENE = 6;
/** The date picker of the page (店铺榜, /shop/chance/rank-shop; the 总榜 tab's): its configuration is read first, and the window follows from it (see the header). rank-shop-benchmark reads the same picker. */
export const PICKER = Object.freeze({ biz: 'market_shop_rank_abnormal_gmv', path: '/shop/chance/rank-shop' });

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-shop — 罗盘 店铺榜: the shops of one category, ranked (read only)

${categoryHelp(1, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21) — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before).
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before the category lookup and the board, alone) and
takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. With the picker's window (2026-10-02 … 2026-10-08) the command exited 0 at 03:52 and again at 04:08 (read only, page transport, default arguments): the platform accepts the window the picker gives on this endpoint. When the
window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the board is asked — and the result's window says it too: { begin, end, latestDate (the configuration's last day with
data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the category lookup,
with its own error: nothing falls back to "yesterday" and nothing is retried. compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads. No other window has been seen sent to this
endpoint, so none is offered. Sorted by pay_amt, as the page: the 总榜 (overall) tab in its TOP200 mode
(rank_type 0, no pay-amount filter); the 飙升榜 tab and the three ROUND10 positions were never requested here.
The platform puts YOUR OWN shop's row first on page 1 (is_self, exact values, your own rank). It is returned apart, as
"self"; "rows" are the board's shops only. Each row: rank, lastRank (null when the shop had none), rankChange (= lastRank −
rank, positive = moved up), firstOnRank (the platform's flag, 1 for a shop with no previous rank), isSelf, shopId, shopName,
metrics and products (up to 3: productId, name, status / statusName (the front end's product enum: ONSALE …), auditStatus code).
metrics (labels from the page's own indicator config): pay_amt 用户支付金额, pay_cnt 成交订单数, product_show_ucnt 商品曝光人数,
pay_user_unit_price 客单价, product_click_ucnt 商品点击人数, pay_ucnt 商品成交人数. Each metric is { unit, unitCode, value,
lower, upper }: OTHER shops' figures are RANGES (lower / upper, value null); only "self" has exact values. unit fen = 分 (the
page shows 元 = / 100), count. total is the platform's own count of the board.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display (no row
was compared with it), pages after the first, other categories, the caller's own shop being among the board rows; other days than those runs; the HTTP form of the configuration read (over HTTP only the
shop_product_list picker's was read, at 02:56).
`;

/**
 * One page of the shop board, checked against the contract above. The row of the caller's own shop (is_self 1) is not a
 * board row: it is kept in kept.self (the first one seen) and the list holds the others; `carried` counts the rows the answer
 * held, the own one included (a page of the own row alone is not an empty page). Exported for tests.
 */
export function shopPage(json, what = 'rank-shop', kept = {}) {
    const { list, total } = tablePage(json, 'search_shop_rank', what, (row) => idOf(cellOf(row, 'shop')?.shop?.shop_id), 'shop id', METRICS);
    const board = [];
    let own = 0;
    list.forEach((row, i) => {
        const flag = numberOf(cellOf(row, 'is_self'));
        if (flag !== 0 && flag !== 1) throw mismatch(what, `row ${i} of "data" has no is_self flag of 0 or 1`);
        if (flag === 0) {
            board.push(row);
            return;
        }
        own += 1;
        if (kept.self === undefined) kept.self = row;
    });
    if (own > 1) throw mismatch(what, `${own} rows are marked is_self; the page had one`);
    return { list: board, total, carried: list.length };
}

export function shopRow(row) {
    const shop = cellOf(row, 'shop')?.shop ?? {};
    return {
        ...rankOf(cellOf(row, 'rank')),
        isSelf: numberOf(cellOf(row, 'is_self')) === 1,
        shopId: idOf(shop.shop_id),
        shopName: typeof shop.shop_name === 'string' && shop.shop_name ? shop.shop_name : null,
        metrics: Object.fromEntries(METRICS.map((m) => [m, metric(cellOf(row, m))])),
        products: productsOf(cellOf(row, 'product_list')),
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'rank-shop', label: '店铺榜', path: '/compass_api/shop/mall/market/shop_rank',
        pageSize: PAGE_SIZE, categoryParts: 1, scene: SCENE, picker: PICKER,
        query: ({ page, pageSize, window, category }) => ({
            ...windowQuery(window), activity_id: '', is_activity: 'false', index_selected: METRICS.join(','), rank_type: '0',
            industry_id: category.industryId, category_id: category.categoryId, content_type: '0', brand_type: '0',
            pay_amt_lower: '-1', pay_amt_upper: '-1', page_size: String(pageSize), page_no: String(page), sort_field: 'pay_amt',
        }),
        readPage: (json, what, kept) => shopPage(json, what, kept),
        rowKey: (row) => idOf(cellOf(row, 'shop')?.shop?.shop_id),
        project: shopRow,
        extra: (kept, o) => ({ self: kept.self === undefined ? null : (o.raw ? kept.self : shopRow(kept.self)) }),
    });
}
