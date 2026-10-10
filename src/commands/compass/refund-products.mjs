// `compass refund-products`: the 罗盘 退款分析 page's table of the products that make up most of the shop's refunds, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/product_rank_list with date_type 21 (近7天), begin_date = 6 days before the window's last day,
// end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0, sale_type 0,
// content_type 0, refund_stage_type -1, page_no from 1, page_size 5 and index_selected refund_amt_rate,refund_amt,pay_amt,
// refund_cnt,pay_cnt. The page sends no sort. The front-end enums (bundle text captured 2026-09-28) name the filters:
// refund_time_type 0 Pay / 1 Refund, sale_type 0 all / 1 self / 2 cooperation, content_type 0 all / 1 live / 2 video /
// 3 product_card / 4 other_content / 5 artc_video, refund_stage_type -1 All / 1 RefundBeforeSend / 2 RefundNotAccept /
// 3 RefundAccept / 4 RefundProdAccept (-999 Other). Only 0 / 0 / 0 / -1 have been seen for this endpoint, so no filter is offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered. (`compass refund` reads the stage cards and the reason table for other windows: refund.mjs.)
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path (and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str - the header NAMES of that request were checked in the capture), before any of its data requests (capture refund.json, 2026-09-28: the configuration at record 76; analyse 95,
// analyse_overview 96, carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115,
// refund_direction/list 116 - all with date_type 21 and the same window; real_time_overview at 90 with date_type 20 and one day), and its page code builds every module's query from the picker's value:
// the picker is bizType shop_trade_refund_analysis_v2 with 近7天 as its default (transaction/static/js/async/shop_refund-analysis.4cee9838.js @292258, @292355) and `Y(deps)` (@13149) spreads the picker's
// date_value into date_type / begin_date / end_date for the modules - the product table's module (J.NMO, @294568) is one of them. The picker ends its 近7天 window at the last day the platform has data for -
// usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass refund-products` with no arguments
// answered [PLATFORM_ERROR] st 100008 :: 罗盘退款商品 page 1: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08,
// two days before the day). It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request, once for the whole table) and takes the window from it: the configuration's
// range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]),
// and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run
// before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker (data_type alone, with the two headers).
//
// Answer (seen 2026-09-28): data.module_data.top_refund_product_table.compass_general_table_value with basic_meta, data (rows),
// extra { note } (the page's caption, "以下商品占全店退款金额80%+": the listed products account for over 80 % of the shop's refund
// amount), meta and page_result { page_no, page_size, total } (the whole table fit one page). A row's cell_info holds product_info
// { product: { product_id (string), product_name, product_status (int), product_audit_status (int), image and link fields } },
// the metric columns (index_values; refund_amt_rate also carries the peer figure benchmark, named by the text column
// refund_amt_rate_benchmark_type_name), refund_tags { tags: [{ tag_name, tag_code }] } (tag_name is a label such as 高销高退),
// top_refund_reason_tags { tags: [{ tag_name (a reason code such as impulse_purchase), tag_desc (a decimal string: that reason's share), tag_code (empty) }] },
// top_refund_reason_text, six trend charts and buttons (not projected; --raw has them). Units: refund_amt and pay_amt 3 = fen,
// refund_amt_rate 4 = a fraction, refund_cnt and pay_cnt 5 = counts. Inside the capture refund_amt_rate equalled refund_amt /
// pay_amt for every row, the rows were ordered by refund_amt descending, and the rows' refund_amt added up to no more than the
// stage card's total refund for the same window (refund.mjs). product_status and product_audit_status are returned as the
// platform's codes (the fxg product list of the same account used 0 and 3 for an on-sale, approved product; this endpoint's
// meaning is not verified).
//
// Not seen: an empty table, more than one page, a row without tags or with a missing column, other page sizes (5 is the only one
// seen, so it is also this command's cap).

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    APP_HEADERS, IDENTITY_NOTE, PROJECTION_NOTE, at, metricColumn, moduleOf, optNumber, optString, reasonTags, tableListHelp, tablePaging, tableOf, tagsColumn, textColumn,
    windowQuery, windowResult,
} from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this command belongs to (退款分析, /shop/refund-analysis): its configuration is read first, and the window follows from it (see "Date rule" above). The page's own request carried
 * data_type alone (no path) and the headers x-e2e-platform and Agw-Js-Conv. */
export const PICKER = Object.freeze({ biz: 'shop_trade_refund_analysis_v2', path: null, headers: APP_HEADERS });
const LABEL = '罗盘退款商品';

/** The page's 5 columns, in its order. */
export const PRODUCT_COLUMNS = Object.freeze(['refund_amt_rate', 'refund_amt', 'pay_amt', 'refund_cnt', 'pay_cnt']);

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-products — 罗盘 退款分析: the products behind most of the shop's refunds (read only)

${tableListHelp(5)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — all stages (refund_stage_type -1), by payment time (refund_time_type 0), all sale types and carriers. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, no path - the page's own request carried data_type
alone, with x-e2e-platform and Agw-Js-Conv; one request, before page 1, alone, once for the whole table) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day
with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read
at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 — and the result's window
says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before page 1, with its own error: nothing falls back to
"yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/data_range_v2 --query '{"data_type":"${PICKER.biz}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read);
compass date-windows --biz ${PICKER.biz} shows the configuration too, but sends Agw-Js-Conv alone (the page's request also carried x-e2e-platform).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window or filter has been seen for this endpoint, so none is offered; --page-size is at most 5 (the page's own) and a bare run is one request, the page's first view
(complete false: there is more; raise --max-pages or --limit). note is the page's caption for the table.
Each row: productId, name, status and auditStatus (the platform's codes), metrics{} named as the platform names them
(refund_amt, refund_amt_rate, pay_amt, refund_cnt, pay_cnt), each with value and its unit (fen = 分, the page shows
元 = value / 100; ratio = a fraction; count), refundRateBenchmark (the platform's name for the peer figure, and the figure in
metrics.refund_amt_rate.benchmark), refundTags[], topReasons[] { name, share, description } and topReasonText. A reason's
share is its tag_desc as a number: in every capture tag_desc was a decimal string, the values of one row added up to at most 1, and
the page's own code shows it as a ratio beside the reason (so: the reason's fraction of the row's refunds — read from the capture
and the page's code, not from the screen); other text stays in description (share null). Rows come in the platform's order (by
refund_amt descending in the capture). The trend charts and product images are in --raw only.
A field the platform did not send (absent or null) is null; one of another type than the capture showed is [SCHEMA_MISMATCH].
An empty rows list with complete true is the platform's own empty table; a missing or malformed list, row id or total is an error
([SCHEMA_MISMATCH], exit 1), never an empty result.
${IDENTITY_NOTE}
${PROJECTION_NOTE}
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows and filters, an empty table, more than one page; other days than those runs; HTTP (the configuration read for this picker included).
`;

const productId = (r) => at(r, 'cell_info.product_info.product.product_id');

/** One page of the table: rows, the table's total and its caption. Exported for tests. */
export function productPage(json, what) {
    const { list, total, table } = tableOf(moduleOf(json, 'top_refund_product_table', what), what, { id: productId });
    const note = table.extra && typeof table.extra.note === 'string' ? table.extra.note : null;
    return { list, total, note };
}

export function productRow(r, what = LABEL) {
    const info = r.cell_info;
    const p = at(r, 'cell_info.product_info.product');
    const tags = tagsColumn(info, 'refund_tags', what);
    return {
        productId: p.product_id,
        name: optString(p, 'product_name', what),
        status: optNumber(p, 'product_status', what),
        auditStatus: optNumber(p, 'product_audit_status', what),
        metrics: Object.fromEntries(PRODUCT_COLUMNS.map((c) => [c, metricColumn(info, c, what)])),
        refundRateBenchmark: textColumn(info, 'refund_amt_rate_benchmark_type_name', what),
        refundTags: tags === null ? null : tags.map((t) => t.tag_name),
        topReasons: reasonTags(info, 'top_refund_reason_tags', what),
        topReasonText: textColumn(info, 'top_refund_reason_text', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 5 });
    const t = await makeTransport(site, opts, ctx);
    let note = null;
    try {
        // the page's date picker reads its configuration first and the table waits for the window it gives: so does this command - one read, alone, before page 1, for the whole table
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const list = await readList({
            name: LABEL, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${LABEL} page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/trade/refund_analyse_v2/product_rank_list',
                    query: {
                        refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', sale_type: '0', page_no: String(page),
                        page_size: String(pageSize), content_type: '0', refund_stage_type: '-1', index_selected: PRODUCT_COLUMNS.join(','),
                    },
                });
                const answer = productPage(await readJson(t, site, request, { what }), what);
                if (note === null) note = answer.note;
                return { list: answer.list, total: answer.total };
            },
            rowKey: productId,
            project: opts.raw ? null : productRow,
        });
        return {
            result: {
                site: site.id, command: 'refund-products', window: windowResult(w),
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', saleType: 0, contentType: 0, refundStageType: -1, refundStageTypeName: 'All' },
                note, ...list,
            },
        };
    } finally {
        t.close();
    }
}
