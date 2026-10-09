// `compass product-flow-sources`: the shop's product traffic by source — one row per traffic source with its exposure, click and
// payment users and rates — 罗盘 商品 › 商品流量分析 (page /shop/commodity/traffic-analysis; CP-07).
//
// Same request the page sends (captured 2026-09-28; sent twice, identical): GET
// /compass_api/shop/product/product_flow_analysis/flow_source_detail_v2
//   sort_field product_show_ucnt, is_asc false, page_no, page_size 5, date_type 21 with begin_date / end_date
//   "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "", is_activity false, content_type 1,
//   index_selected = product_show_ucnt,product_click_ucnt,pay_ucnt,product_show_click_converse_uv_rate,
//   product_click_pay_converse_uv_rate,product_show_pay_converse_uv_rate (the answer's meta named exactly these six after the
//   source column). The sort, content_type and index set are the only values seen; no option changes them. The only window
//   offered is 近7天 (date_type 21, the 7 days ending yesterday, Beijing time).
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: [row…], meta, page_result: { page_no, page_size,
//   total } } (rows at the top level). Each row { cell_info }: flow_source = { flow_source_value: { cell_type 1, value
//   { unit 1, value_str } } } (the source's name, a short text) and the six metrics as cell_info.<name>.<name>_index_value(s)
//   = { cell_type, index_values: { value { unit, value }, out_period_ratio } }. Labels (the answer's own meta): flow_source 流量来源,
//   product_show_ucnt 商品曝光人数, product_click_ucnt 商品点击人数, pay_ucnt 商品成交人数, product_show_click_converse_uv_rate 曝光点击率,
//   product_click_pay_converse_uv_rate 点击支付率, product_show_pay_converse_uv_rate 曝光支付率.
// Some rows carried no number at all in any metric (every value unit-only): those are listed with null figures, as the
// platform sent them, and they came after the rows with numbers. One source's exposure users is not bounded by another's or
// by the shop total in any simple way (a user can be exposed through several sources): do not add the sources up.
// Units (common.mjs codes): user counts 5, rates 4 (fractions), out_period_ratio 4. The page display was not compared.
//
// Every row must carry all six metric cells (each with its index_values, even the rows with no number in any), or it is
// SCHEMA_MISMATCH.
//
// Not seen: any page after the first (how many sources there are), an empty list, another sort or content_type.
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

export const help = `dy compass product-flow-sources — 罗盘 商品流量分析: the shop's product traffic by source (read only)

${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. Sorted by product_show_ucnt, largest first, content_type 1 — the page's own; no
option changes them. Each row: source (the platform's short text for the traffic source) and metrics: product_show_ucnt
商品曝光人数, product_click_ucnt 商品点击人数, pay_ucnt 商品成交人数, product_show_click_converse_uv_rate 曝光点击率,
product_click_pay_converse_uv_rate 点击支付率, product_show_pay_converse_uv_rate 曝光支付率 — each { unit, unitCode, value,
lastValue, changeRatio } (count; ratio = a fraction, the page shows × 100 %; changeRatio = 较上周期; null where the platform
sent no number — some sources come with none at all). Sources overlap (one user can come from several): do not add them up.
total is the platform's own count of the sources. Not verified: the page's display, pages after the first.
`;

/** One page of the source list, checked against the contract above. Exported for tests. */
export function sourcesPage(json, what = 'product-flow-sources') {
    return flatListPage(json, what, (row) => groupText(row, 'flow_source', 'flow_source_value'), 'source name', INDEXES);
}

export function sourceRow(row) {
    return {
        source: groupText(row, 'flow_source', 'flow_source_value'),
        metrics: Object.fromEntries(INDEXES.map((m) => [m, nestedMetric(row, m)])),
    };
}

export function run(opts, ctx) {
    return runWindowList(opts, ctx, {
        command: 'product-flow-sources', label: '商品流量来源', path: '/compass_api/shop/product/product_flow_analysis/flow_source_detail_v2',
        pageSize: PAGE_SIZE,
        query: ({ page, pageSize, window }) => ({
            sort_field: 'product_show_ucnt', is_asc: 'false', page_no: String(page), page_size: String(pageSize), ...windowQuery(window),
            activity_id: '', is_activity: 'false', content_type: '1', index_selected: INDEXES.join(','),
        }),
        readPage: (json, what) => sourcesPage(json, what),
        rowKey: (row) => groupText(row, 'flow_source', 'flow_source_value'),
        project: sourceRow,
    });
}
