// `compass product-flow-conversion`: the shop's own products with their traffic conversion — exposure, click and payment users and
// rates per product — 罗盘 商品 › 商品流量分析 (page /shop/commodity/traffic-analysis; CP-07).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_conversion_product_list_v2
//   page_no, page_size 5, is_asc false, date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending
//   yesterday), activity_id "", is_activity false, index_selected = product_show_ucnt,product_click_ucnt,pay_ucnt,
//   product_show_click_converse_uv_rate,product_click_pay_converse_uv_rate,product_show_pay_converse_uv_rate, content_type 1,
//   ad_delivery_type all. No sort_field is sent: the answer's first metric column is the active sort
//   (product_show_ucnt, descending — meta marked it sorted; the rows came in that order). content_type 1, ad_delivery_type all
//   and the index set are the only values seen; no option changes them. The only window offered is 近7天 (date_type 21, the 7
//   days ending yesterday, Beijing time).
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: [row…], meta, page_result: { page_no, page_size,
//   total } } (rows at the top level). Each row { cell_info }: product_info = { product_id (19-digit string), product_name,
//   product_price (text, "¥199" style), product_image, product_detail_h5_url, product_qr_code } (cell_type 1, value.value_str)
//   and the six metrics as cell_info.<name>.<name>_index_value(s) = { cell_type, index_values: { value { unit, value },
//   out_period_ratio } }. Labels (the answer's own meta): product_info 商品, product_show_ucnt 商品曝光人数, product_click_ucnt 商品点击人数,
//   pay_ucnt 商品成交人数, product_show_click_converse_uv_rate 曝光点击率, product_click_pay_converse_uv_rate 点击支付率,
//   product_show_pay_converse_uv_rate 曝光支付率.
// Units (common.mjs codes): user counts 5, rates 4 (fractions), out_period_ratio 4 (unit 6 = none on the captured rows). The rates
// are exactly the ratios of the counts: click / show, pay / click and pay / show equalled the three rate cells on all five rows.
// The largest product exposure was within the shop's overview total for the same window (product-flow-overview).
//
// Every row must carry all six metric cells (each with its index_values), or it is SCHEMA_MISMATCH.
//
// Not seen: any page after the first, an empty list, another content_type / ad_delivery_type, rows with no numbers.
// HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { RANK_DATE_TYPE_NAME, flatListPage, groupText, nestedMetric, rankListHelp, runWindowList, windowQuery } from './market-common.mjs';

export const INDEXES = [
    'product_show_ucnt', 'product_click_ucnt', 'pay_ucnt', 'product_show_click_converse_uv_rate', 'product_click_pay_converse_uv_rate',
    'product_show_pay_converse_uv_rate',
];
const PAGE_SIZE = 5;

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass product-flow-conversion — 罗盘 商品流量分析: the shop's own products with their traffic conversion (read only)

${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. content_type 1 and ad_delivery_type all are the page's own; no option changes them.
Ordered as the platform answers: by product_show_ucnt, largest first. Each row: productId, name, price (the platform's display
text, e.g. "¥199") and metrics: product_show_ucnt 商品曝光人数, product_click_ucnt 商品点击人数, pay_ucnt 商品成交人数,
product_show_click_converse_uv_rate 曝光点击率, product_click_pay_converse_uv_rate 点击支付率,
product_show_pay_converse_uv_rate 曝光支付率 — each { unit, unitCode, value, lastValue, changeRatio } (count; ratio = a
fraction, the page shows × 100 %; changeRatio = 较上周期, null where the platform sent no number). total is the platform's own
count of the list. Not verified: the page's display, pages after the first.
`;

/** One page of the product conversion list, checked against the contract above. Exported for tests. */
export function conversionPage(json, what = 'product-flow-conversion') {
    return flatListPage(json, what, (row) => groupText(row, 'product_info', 'product_id'), 'product id', INDEXES);
}

export function conversionRow(row) {
    return {
        productId: groupText(row, 'product_info', 'product_id'),
        name: groupText(row, 'product_info', 'product_name'),
        price: groupText(row, 'product_info', 'product_price'),
        metrics: Object.fromEntries(INDEXES.map((m) => [m, nestedMetric(row, m)])),
    };
}

export function run(opts, ctx) {
    return runWindowList(opts, ctx, {
        command: 'product-flow-conversion', label: '商品流量转化', path: '/compass_api/shop/product/product_flow_analysis/flow_conversion_product_list_v2',
        pageSize: PAGE_SIZE,
        query: ({ page, pageSize, window }) => ({
            page_no: String(page), page_size: String(pageSize), is_asc: 'false', ...windowQuery(window), activity_id: '', is_activity: 'false',
            index_selected: INDEXES.join(','), content_type: '1', ad_delivery_type: 'all',
        }),
        readPage: (json, what) => conversionPage(json, what),
        rowKey: (row) => groupText(row, 'product_info', 'product_id'),
        project: conversionRow,
    });
}
