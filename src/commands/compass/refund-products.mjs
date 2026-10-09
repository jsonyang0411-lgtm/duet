// `compass refund-products`: the 罗盘 退款分析 page's table of the products that make up most of the shop's refunds, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/product_rank_list with date_type 21 (近7天), begin_date = 6 days before yesterday,
// end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0, sale_type 0,
// content_type 0, refund_stage_type -1, page_no from 1, page_size 5 and index_selected refund_amt_rate,refund_amt,pay_amt,
// refund_cnt,pay_cnt. The page sends no sort. The front-end enums (bundle text captured 2026-09-28) name the filters:
// refund_time_type 0 Pay / 1 Refund, sale_type 0 all / 1 self / 2 cooperation, content_type 0 all / 1 live / 2 video /
// 3 product_card / 4 other_content / 5 artc_video, refund_stage_type -1 All / 1 RefundBeforeSend / 2 RefundNotAccept /
// 3 RefundAccept / 4 RefundProdAccept (-999 Other). Only 0 / 0 / 0 / -1 have been seen for this endpoint, so no filter is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
// (`compass refund` reads the stage cards and the reason table for other windows: refund.mjs.)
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
    IDENTITY_NOTE, PROJECTION_NOTE, at, metricColumn, moduleOf, optNumber, optString, pageWindow, reasonTags, tableListHelp, tablePaging, tableOf, tagsColumn, textColumn, todayOf,
    windowQuery, windowResult,
} from './common.mjs';

/** The page's 5 columns, in its order. */
export const PRODUCT_COLUMNS = Object.freeze(['refund_amt_rate', 'refund_amt', 'pay_amt', 'refund_cnt', 'pay_cnt']);

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-products — 罗盘 退款分析: the products behind most of the shop's refunds (read only)

${tableListHelp(5)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), all stages (refund_stage_type
-1), by payment time (refund_time_type 0), all sale types and carriers. No other window or filter has been seen for this
endpoint, so none is offered; --page-size is at most 5 (the page's own) and a bare run is one request, the page's first view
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
Not verified: other windows and filters, an empty table, more than one page, HTTP.
`;

const productId = (r) => at(r, 'cell_info.product_info.product.product_id');

/** One page of the table: rows, the table's total and its caption. Exported for tests. */
export function productPage(json, what) {
    const { list, total, table } = tableOf(moduleOf(json, 'top_refund_product_table', what), what, { id: productId });
    const note = table.extra && typeof table.extra.note === 'string' ? table.extra.note : null;
    return { list, total, note };
}

export function productRow(r, what = '罗盘退款商品') {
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
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    let note = null;
    try {
        const list = await readList({
            name: '罗盘退款商品', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `罗盘退款商品 page ${page}`;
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
