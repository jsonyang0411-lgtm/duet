// `compass product-flow-loss`: where the shop's product clickers went without buying — the products other shops (or the shop itself) sold them instead, most lost users first — 罗盘 商品 ›
// 商品流量分析 › 流量流失 (page /shop/commodity/traffic-analysis; CP-07). Read only. The headline number is `compass product-flow-loss-card`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_loss_product_list
//   sort_field flow_out_ucnt, is_asc false, page_no, page_size 5, category_id_selected "" (no category filter), date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days
//   ending yesterday), activity_id "", is_activity false — with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request). The sort, the empty
//   category filter and the window are the only values seen; no option changes them (the page has a category tree for the filter, flow_loss_category; it was read but never applied).
//
// Answer contract (seen 2026-09-28, page 1: 5 of 50 rows): { st: 0, msg: "", data: [ { cell_info } … ], meta: [ { index_name, index_display, index_tip, sorted? } ] (four columns, in this
//   order: product_info 「流失去向商品」, shop_info 「商家名称」, flow_out_ucnt 「流失人数」 (sorted -1: descending), same_category_product_info 「本店同类目商品」), page_result: { page_no, page_size 5,
//   total } } (rows at the top level). A row's cells: product_info (group: product_id (19-digit text), product_name, product_price (TEXT such as "¥349", not a number), product_image,
//   product_detail_h5_url, product_qr_code), shop_info (group: shop_id (text of digits), shop_name, shop_logo, official_author_aweme_id), flow_out_ucnt (twin metric cell, unit 5: the number of
//   users who went to that product instead — the platform's 流失人数 for the row; the page's header tip is the card's definition), same_category_product_info (cell_type 4, info_list
//   without content on all 5 rows: the shop's own products of the same category, never seen filled, so not projected). The 5 rows came in descending order of flow_out_ucnt and every
//   destination product was listed once. Images, links and QR codes are left out of the default projection (--raw keeps them).
//
// Every row must carry its destination product id, both groups' fields and its count, or the answer is SCHEMA_MISMATCH. Not seen: a page after the first, a category filter, an empty list,
// a filled same_category_product_info. HTTP form: not yet checked.

import { flatIn, LIST_OPTIONS, READ_HELP, READ_OPTIONS, listHelp, mismatch, needId, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { countOf, groupString, twinMetric } from './flow-loss-common.mjs';

export const PATH = '/compass_api/shop/product/product_flow_analysis/flow_loss_product_list';
export const PAGE_SIZE = 5;
export const COLUMNS = Object.freeze(['product_info', 'shop_info', 'flow_out_ucnt', 'same_category_product_info']);
const WHAT = '罗盘商品流失去向';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass product-flow-loss — 罗盘 商品流量分析 › 流量流失: the products the shop's clickers went to instead, most lost users first (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); sort flow_out_ucnt descending, no category filter: the only values seen sent, so none is offered.
The headline number (how many clickers left without buying) is dy compass product-flow-loss-card.
Each row: product { productId, name, priceText (the platform's text such as "¥349": a text, not a number) } — the destination product —, shop { shopId, name } (the shop that sells it), and
lostUsers { value (a count of users who went there instead), unit, unitCode, changeRatio (null when the platform sends none) }. total is the platform's own count. The shop's own same-category
products column and the images, links and QR codes are left out (--raw has them).
Not verified: the page's display, pages after the first, a category filter, an empty list, a filled same-category column, the HTTP form.
`;

const idOfRow = (row) => {
    const v = row?.cell_info?.product_info?.product_id?.value?.value_str;
    return typeof v === 'string' && v !== '' ? v : undefined;
};

/** One page of the list, checked against the contract above. Exported for tests. */
export function lossPage(json, what = WHAT) {
    const got = flatIn(json, what, { id: idOfRow, idName: 'destination product id', paged: true, meta: true, columns: COLUMNS });
    if (got.meta.map((m) => m.index_name).join() !== COLUMNS.join()) throw mismatch(what, `"meta" does not name ${COLUMNS.join(', ')} in that order`);
    return { list: got.list, total: got.total };
}

/** One row as documented in the help. Exported for tests. */
export function lossRow(row) {
    const w = `${WHAT} row`;
    const name = groupString(row, 'product_info', 'product_name', w);
    const price = groupString(row, 'product_info', 'product_price', w);
    const shopName = groupString(row, 'shop_info', 'shop_name', w);
    for (const f of ['product_image', 'product_detail_h5_url', 'product_qr_code']) groupString(row, 'product_info', f, w);
    for (const f of ['shop_logo', 'official_author_aweme_id']) groupString(row, 'shop_info', f, w);
    return {
        product: { productId: needId(idOfRow(row), w, 'product_id'), name: name === '' ? null : name, priceText: price === '' ? null : price },
        shop: { shopId: needId(groupString(row, 'shop_info', 'shop_id', w), w, 'shop_id'), name: shopName === '' ? null : shopName },
        lostUsers: countOf(twinMetric(row, 'flow_out_ucnt', w), w, 'flow_out_ucnt'),
    };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'product-flow-loss', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', headers: APP_HEADERS,
        query: (page, pageSize, w) => ({
            sort_field: 'flow_out_ucnt', is_asc: 'false', page_no: String(page), page_size: String(pageSize), category_id_selected: '', ...windowQuery(w), activity_id: '', is_activity: 'false',
        }),
        readPage: (json, what) => lossPage(json, what),
        rowKey: idOfRow,
        project: lossRow,
    });
}
