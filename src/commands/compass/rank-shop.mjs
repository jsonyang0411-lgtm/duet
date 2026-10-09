// `compass rank-shop`: the 罗盘 市场 › 店铺榜 — the shops of one category, ranked (page /shop/chance/rank-shop).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/market/shop_rank
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "",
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

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-shop — 罗盘 店铺榜: the shops of one category, ranked (read only)

${categoryHelp(1, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. Sorted by pay_amt, as the page: the 总榜 (overall) tab in its TOP200 mode
(rank_type 0, no pay-amount filter); the 飙升榜 tab and the three ROUND10 positions were never requested here.
The platform puts YOUR OWN shop's row first on page 1 (is_self, exact values, your own rank). It is returned apart, as
"self"; "rows" are the board's shops only. Each row: rank, lastRank (null when the shop had none), rankChange (= lastRank −
rank, positive = moved up), firstOnRank (the platform's flag, 1 for a shop with no previous rank), isSelf, shopId, shopName,
metrics and products (up to 3: productId, name, status / statusName (the front end's product enum: ONSALE …), auditStatus code).
metrics (labels from the page's own indicator config): pay_amt 用户支付金额, pay_cnt 成交订单数, product_show_ucnt 商品曝光人数,
pay_user_unit_price 客单价, product_click_ucnt 商品点击人数, pay_ucnt 商品成交人数. Each metric is { unit, unitCode, value,
lower, upper }: OTHER shops' figures are RANGES (lower / upper, value null); only "self" has exact values. unit fen = 分 (the
page shows 元 = / 100), count. total is the platform's own count of the board. Not verified: the page's display, pages
after the first, other categories, the caller's own shop being among the board rows.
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
        pageSize: PAGE_SIZE, categoryParts: 1, scene: SCENE,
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
