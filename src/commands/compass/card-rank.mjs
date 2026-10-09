// `compass card-rank`: the 罗盘 市场 › 商品卡榜 — the product cards (商品卡) that sold in one category, ranked (page
// /shop/chance/merchandise-product-rank).
//
// Same request the page sends (captured 2026-09-28; sent twice, identical): GET /compass_api/shop/mall/product_rank/
// product_card_hot_v2
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "",
//   category_id = "<first-level id>,<second-level id>", sort_field pay_amt, is_asc false, rank_data_type 1, brand_type -1,
//   industry_id, page_no, page_size 10, top_myshop false, price_bin "不限", search_info "".
// price_bin "不限" (= no price limit) is the first option of product_rank/price_bin (the page loaded it) and is what the page
// sent; top_myshop false, sort_field pay_amt / is_asc false, search_info "" , brand_type -1 and rank_data_type 1 are the only
// values seen. No option changes them. The window and the category are described in market-common.mjs: 近7天 only; the
// category is the page's default (the page read cate_list with scene 9 and scene 4; scene 4 is read here) unless
// --industry-id / --category-id give another.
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
// HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, RANK_DATE_TYPE_NAME, categoryHelp, idOf, isObject, listPage, mismatch, rankListHelp, runRankBoard, valueRange,
    windowQuery,
} from './market-common.mjs';

export const METRICS = ['pay_amt', 'pay_combo_cnt', 'product_click_cnt', 'click_pay_rate'];
const PAGE_SIZE = 10;
const SCENE = 4;

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass card-rank — 罗盘 商品卡榜: the product cards that sold in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. Sorted by pay_amt descending, the price filter 不限 (no limit), the search empty,
top_myshop false, as the page: no option changes them.
Each row: rank, productId, name, price (the platform's display text: a price like "¥88", or a band), shop { shopId,
shopName }, newlyOnRanking, promote (the platform's number, read from its name only), metrics (labels from the page's own
column heads): pay_amt 用户支付金额, product_click_cnt 点击次数, click_pay_rate 点击成交转化率, pay_combo_cnt 商品卡成交件数.
Every metric is a RANGE: { unit, unitCode, value: null, lower, upper } with unitCode the platform's unit string (price →
fen = 分, the page shows 元 = / 100; number → count; ratio → a fraction). total is the platform's own count of the board.
Several rows can belong to one shop. Not verified: the page's display, pages after the first, other categories.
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
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE,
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
