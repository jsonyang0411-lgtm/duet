// `compass refund-carriers`: the 罗盘 退款分析 page's table of refunds by 载体 (live, video, product card, other), last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/carrier_list with date_type 21 (近7天), begin_date = 6 days before yesterday,
// end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0, refund_stage_type -1,
// content_type 0, sale_type 0, sort_field "" (the page's default), is_asc false, page_no from 1 and page_size 10. The enums
// behind the filters are named in refund-products.mjs; only these values have been seen for this endpoint, so no filter is
// offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.GetRefundCarrierList.compass_general_table_value with basic_meta (3 names), data
// (rows) and meta, and NO page_result: the table reports no total (result total is null, not 0), and a page shorter than
// page_size is the last. A row's cell_info holds content_name (a text cell with the carrier's own name: 直播, 商品卡, 其他, 短视频 in
// the capture), refund_amt (index_values { value, value_ratio }: the amount and the carrier's fraction of it), refund_amt_rate
// (index_values { value }) and refund_amt_rate_benchmark_type_name (only a cell_type in this capture's rows, no text, so refundRateBenchmark is null). Units: refund_amt 3 =
// fen, its share and refund_amt_rate 4 = a fraction. Inside the capture the rows were ordered by refund_amt descending, and each
// row's refund_amt equalled the carrier index's total figure for the same carrier and window (refund-breakdown.mjs).
//
// Not seen: a row with a peer benchmark name, an empty table, more rows than the four carriers, other page sizes.

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, at, metricColumn, moduleOf, pageWindow, tableListHelp, tablePaging, tableOf, textColumn, todayOf, windowQuery, windowResult } from './common.mjs';

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-carriers — 罗盘 退款分析: refunds by 载体 (live, video, product card, other) (read only)

${tableListHelp(10)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), all stages, by payment time,
all sale types. No other window or filter has been seen for this endpoint, so none is offered; --page-size is at most 10 (the
page's own) and a bare run is one request, the page's first view. Each row: contentName (the platform's own name of the carrier) and metrics{} — refund_amt (value in the unit shown:
fen = 分, the page shows 元 = value / 100; share = the carrier's fraction of the total) and refund_amt_rate (a fraction) —
plus refundRateBenchmark, the platform's name for the peer figure when it sends one. The table reports no total, so total is
null and the read is complete when a page comes back shorter than the page size (complete false: the request may not have
reached the end; raise --max-pages or --limit). Rows come in the platform's order (by refund_amt descending in the capture).
An empty rows list with complete true is the platform's own empty table; a missing or malformed list, row id or total is an error
([SCHEMA_MISMATCH], exit 1), never an empty result.
${PROJECTION_NOTE}
Not verified: other windows and filters, HTTP.
`;

const carrierId = (r) => at(r, 'cell_info.content_name.value.value_str');

/** One page of the table: rows and (absent) total. Exported for tests. */
export function carrierPage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'GetRefundCarrierList', what), what, { id: carrierId });
    return { list, total };
}

export function carrierRow(r, what = '罗盘退款载体') {
    const info = r.cell_info;
    return {
        contentName: textColumn(info, 'content_name', what),
        metrics: { refund_amt: metricColumn(info, 'refund_amt', what), refund_amt_rate: metricColumn(info, 'refund_amt_rate', what) },
        refundRateBenchmark: textColumn(info, 'refund_amt_rate_benchmark_type_name', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 10 });
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '罗盘退款载体', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `罗盘退款载体 page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/trade/refund_analyse_v2/carrier_list',
                    query: {
                        refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', refund_stage_type: '-1', content_type: '0',
                        sale_type: '0', sort_field: '', is_asc: 'false', page_no: String(page), page_size: String(pageSize),
                    },
                });
                return carrierPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: carrierId,
            project: opts.raw ? null : carrierRow,
        });
        return {
            result: {
                site: site.id, command: 'refund-carriers', window: windowResult(w),
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', saleType: 0, contentType: 0, refundStageType: -1, refundStageTypeName: 'All' },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
