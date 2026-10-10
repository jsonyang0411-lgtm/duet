// `compass product-flow-conversion`: the shop's own products with their traffic conversion — exposure, click and payment users and
// rates per product — 罗盘 商品 › 商品流量分析 (page /shop/commodity/traffic-analysis; CP-07).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_conversion_product_list_v2
//   page_no, page_size 5, is_asc false, date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the
//   platform has data for - on the capture's day, yesterday), activity_id "", is_activity false, index_selected = product_show_ucnt,product_click_ucnt,pay_ucnt,
//   product_show_click_converse_uv_rate,product_click_pay_converse_uv_rate,product_show_pay_converse_uv_rate, content_type 1,
//   ad_delivery_type all. No sort_field is sent: the answer's first metric column is the active sort
//   (product_show_ucnt, descending — meta marked it sorted; the rows came in that order). content_type 1, ad_delivery_type all
//   and the index set are the only values seen; no option changes them. The only window offered is 近7天 (date_type 21, the 7
//   days of the page's date picker, see below).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 商品流量分析 page (/shop/commodity/traffic-analysis) has ONE date picker, bizType product_flow_analysis
// (merchandise/static/js/async/shop_product_flow_analysis.6ece8382.js @12847, controlled), whose value the page puts in a React context (@13355) that every section reads (useContext(…).dateValue) and spreads
// into its request: the conversion list (268.c83dc042.js: the context read @5635, the request - flow_conversion_product_list_v2, module 68146's UUn - @6505, called with `{...dateValue, index_selected,
// content_type, sug_id, ad_delivery_type}` @9235 and @9579). The capture product-traffic.json (2026-09-28) has ONE data_range_v2 request (data_type product_flow_analysis, path
// /shop/commodity/traffic-analysis), at record 58, before every data request (records 70 … 81; this endpoint's request is at record 74), so the picker is established by the capture's order (evidence A for
// the request) and by the page's code (evidence B for the section's use of the context). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the
// day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass product-flow-conversion` with no arguments answered [PLATFORM_ERROR] st
// 100008 「日期校验失败」 on page 1 (the line "product-flow-conversion [PLATFORM_ERROR] st 100008 :: 商品流量转化 page 1: st <digits> — 日期校验失败" of the main window's sweep of the 107 罗盘 read commands - 48 answered so; the
// configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration first and alone (picker-window.mjs, through runWindowList's spec.picker:
// one GET, the picker's own request, before page 1) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the
// window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a
// platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before page 1, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, twice: this
// command with the configuration read first, at 03:52 and again at 04:07 on 2026-10-10 (page transport, read only; the main window's runs of that night, kept outside the repository): exit 0 both times, with the window
// 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted
// that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, twice in the daytime: this command in the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10 (page transport, read only, default arguments;
// docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and
// no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP
// form (the configuration read included).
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
// HTTP form: not yet checked (the configuration read included).

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { RANK_DATE_TYPE_NAME, flatListPage, groupText, nestedMetric, rankListHelp, runWindowList, windowQuery } from './market-common.mjs';

export const INDEXES = [
    'product_show_ucnt', 'product_click_ucnt', 'pay_ucnt', 'product_show_click_converse_uv_rate', 'product_click_pay_converse_uv_rate',
    'product_show_pay_converse_uv_rate',
];
const PAGE_SIZE = 5;
/** The date picker of the page this command reads (商品流量分析, /shop/commodity/traffic-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'product_flow_analysis', path: '/shop/commodity/traffic-analysis' });

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass product-flow-conversion — 罗盘 商品流量分析: the shop's own products with their traffic conversion (read only)

${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21): the 7 days the page's date picker gives, ending the last day the
platform has data for — usually yesterday (Beijing time), in the early hours the day before. The command reads the picker's date
configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before
any other, alone — before page 1) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0),
otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 this
command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44
said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before page 1 — and the result's window says it too: window { begin, end, latestDate (the configuration's
last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error,
a verification wall, a login that is gone, another shape) ends the run before page 1, with its own error: nothing falls back to
"yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window has been seen sent to this endpoint, so none is offered. content_type 1 and ad_delivery_type all are the page's own; no option changes them.
Ordered as the platform answers: by product_show_ucnt, largest first. Each row: productId, name, price (the platform's display
text, e.g. "¥199") and metrics: product_show_ucnt 商品曝光人数, product_click_ucnt 商品点击人数, pay_ucnt 商品成交人数,
product_show_click_converse_uv_rate 曝光点击率, product_click_pay_converse_uv_rate 点击支付率,
product_show_pay_converse_uv_rate 曝光支付率 — each { unit, unitCode, value, lastValue, changeRatio } (count; ratio = a
fraction, the page shows × 100 %; changeRatio = 较上周期, null where the platform sent no number). total is the platform's own
count of the list.
Seen live twice with the configuration read first (03:52 and 04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, twice in the daytime (the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10; page transport, read only, default arguments;
docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no
[WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, other days than those runs, the HTTP form (the configuration read included).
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
        pageSize: PAGE_SIZE, picker: PICKER,
        query: ({ page, pageSize, window }) => ({
            page_no: String(page), page_size: String(pageSize), is_asc: 'false', ...windowQuery(window), activity_id: '', is_activity: 'false',
            index_selected: INDEXES.join(','), content_type: '1', ad_delivery_type: 'all',
        }),
        readPage: (json, what) => conversionPage(json, what),
        rowKey: (row) => groupText(row, 'product_info', 'product_id'),
        project: conversionRow,
    });
}
