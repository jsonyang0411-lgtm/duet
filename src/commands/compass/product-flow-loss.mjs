// `compass product-flow-loss`: where the shop's product clickers went without buying — the products other shops (or the shop itself) sold them instead, most lost users first — 罗盘 商品 ›
// 商品流量分析 › 流量流失 (page /shop/commodity/traffic-analysis; CP-07). Read only. The headline number is `compass product-flow-loss-card`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_loss_product_list
//   sort_field flow_out_ucnt, is_asc false, page_no, page_size 5, category_id_selected "" (no category filter), date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days
//   ending the last day the platform has data for - on the capture's day, yesterday), activity_id "", is_activity false — with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request). The sort, the empty
//   category filter and the window are the only values seen; no option changes them (the page has a category tree for the filter, flow_loss_category; it was read but never applied).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品流量分析 page (/shop/commodity/traffic-analysis) has ONE date picker, bizType product_flow_analysis
// (merchandise/static/js/async/shop_product_flow_analysis.6ece8382.js @12847, controlled), whose value the page puts in a React context (@13355) that every section reads (useContext(…).dateValue) and spreads
// into its request: the loss list (989.e16992a1.js: the context read @11688, the request - flow_loss_product_list, module 68146's $L_ - @12782, called with `{sort_field, is_asc, page_no, page_size,
// category_id_selected, ...dateValue}`). The capture product-traffic.json (2026-09-28) has ONE data_range_v2 request (data_type product_flow_analysis, path /shop/commodity/traffic-analysis), at record 58,
// before every data request (records 70 … 81; this endpoint's request is at record 79), so the picker is established by the capture's order (evidence A for the request) and by the page's code (evidence B for
// the section's use of the context). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days
// ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass product-flow-loss` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」 on page 1 (the line "product-flow-loss
// [PLATFORM_ERROR] st 100008 :: 罗盘商品流失去向 page 1: st <digits> — 日期校验失败" of the main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data
// was 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs, through runList's spec.picker: one GET, the picker's own request, before page 1) and takes the
// window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on
// stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone
// 77, another shape) ends the run before page 1, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, twice: this command with the configuration read first, at 03:52 and again at
// 04:07 on 2026-10-10 (page transport, read only; the main window's runs of that night, kept outside the repository): exit 0 both times, with the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天
// (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the
// clock's at 02:38 (st 100008).
// SEEN LIVE again, twice in the daytime: this command in the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10 (page transport, read only, default arguments;
// docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and
// no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form (the configuration read included).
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
// a filled same_category_product_info. HTTP form: not yet checked (the configuration read included).

import { flatIn, LIST_OPTIONS, READ_HELP, READ_OPTIONS, listHelp, mismatch, needId, runList } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { countOf, groupString, twinMetric } from './flow-loss-common.mjs';

export const PATH = '/compass_api/shop/product/product_flow_analysis/flow_loss_product_list';
export const PAGE_SIZE = 5;
export const COLUMNS = Object.freeze(['product_info', 'shop_info', 'flow_out_ucnt', 'same_category_product_info']);
const WHAT = '罗盘商品流失去向';
/** The date picker of the page this command reads (商品流量分析, /shop/commodity/traffic-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'product_flow_analysis', path: '/shop/commodity/traffic-analysis' });

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass product-flow-loss — 罗盘 商品流量分析 › 流量流失: the products the shop's clickers went to instead, most lost users first (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the page's own 近7天 (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for —
usually yesterday (Beijing time), in the early hours the day before. The command reads the picker's date configuration first (GET
/compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone —
before page 1) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days
ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent
the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's
last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before page 1 — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate
(the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that
cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before page 1, with its own error:
nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
Sort flow_out_ucnt descending, no category filter: the only values seen sent, so none is offered.
The headline number (how many clickers left without buying) is dy compass product-flow-loss-card.
Each row: product { productId, name, priceText (the platform's text such as "¥349": a text, not a number) } — the destination product —, shop { shopId, name } (the shop that sells it), and
lostUsers { value (a count of users who went there instead), unit, unitCode, changeRatio (null when the platform sends none) }. total is the platform's own count. The shop's own same-category
products column and the images, links and QR codes are left out (--raw has them).
Seen live twice with the configuration read first (03:52 and 04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, twice in the daytime (the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10; page transport, read only, default arguments;
docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no
[WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, a category filter, an empty list, a filled same-category column, other days than those runs, the HTTP form (the configuration read included).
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
        command: 'product-flow-loss', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        query: (page, pageSize, w) => ({
            sort_field: 'flow_out_ucnt', is_asc: 'false', page_no: String(page), page_size: String(pageSize), category_id_selected: '', ...windowQuery(w), activity_id: '', is_activity: 'false',
        }),
        readPage: (json, what) => lossPage(json, what),
        rowKey: idOfRow,
        project: lossRow,
    });
}
