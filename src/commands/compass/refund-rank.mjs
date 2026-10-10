// `compass refund-rank`: the 罗盘 退款分析 page's 低退款商品 ranking — the top 200 same-category products by low refund rate.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/rank_list with date_type 21 (近7天), begin_date = 6 days before the window's last day,
// end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0 (Pay), rank_type 2,
// sort_field "", is_asc false, page_no from 1, page_size 5 and price_bin "不限" (no price limit; the page's price-range picker
// takes its choices from rank_price_range_list, which this command does not read). The front-end enum for rank_type is
// 1 LowRefundShop, 2 LowRefundProduct, 3 BuyAfterRefund; the page describes type 2 as "与本店退款商品同一叶子类目、同一经营层级的top200
// 商品，按照退款率由低到高排" — other shops' products of the same leaf category and business tier, the 200 with the lowest refund
// rate, in that order (the page's own words say top 200, and the answer's total matched). Only type 2 with "不限" has been seen, so nothing else is offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path (and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str - the header NAMES of that request were checked in the capture), before any of its data requests (capture refund.json, 2026-09-28: the configuration at record 76; analyse 95,
// analyse_overview 96, carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115,
// refund_direction/list 116 - all with date_type 21 and the same window; real_time_overview at 90 with date_type 20 and one day), and its page code builds every module's query from the picker's value:
// the picker is bizType shop_trade_refund_analysis_v2 with 近7天 as its default (transaction/static/js/async/shop_refund-analysis.4cee9838.js @292258, @292355) and `Y(deps)` (@13149) spreads the picker's
// date_value into date_type / begin_date / end_date for the modules - the ranking module (J.pgW, @246309) is one of them: it takes `date_value` from the picker's value. The picker ends its 近7天 window at the last day the platform has data for -
// usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass refund-rank` with no arguments
// answered [PLATFORM_ERROR] st 100008 :: 罗盘低退款商品 page 1: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08,
// two days before the day). It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request, once for the whole ranking) and takes the window from it: the configuration's
// range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]),
// and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run
// before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker (data_type alone, with the two headers).
//
// Answer (seen 2026-09-28): data.module_data.GetRefundRankList.compass_general_table_value with basic_meta (refund_amt_rate is
// the column sorted), data (rows), meta and page_result { page_no, page_size, total }. A row's cell_info holds rank (a plain
// cell, unit 5), product_info.product { product_id (string), product_name, sku_min_price, sku_max_price (numbers), sku_price_range
// (the display string), is_low_price_product, product_status, product_audit_status, shop { shop_id, shop_name, shop_logo }, image
// and link fields } and the columns refund_amt_rate, refund_amt, pay_amt and loss_ucnt. The competitors' figures are NOT exact:
// each column's value cell had only a unit (6, no value) and the number came as a range in extra_value.lower / extra_value.upper
// (lower ≤ upper; units 3 for the amounts, 4 for the rate); loss_ucnt had neither. sku prices are in fen: the display string
// equalled min / 100 and max / 100 for every row. rank ran 1..5 consecutively on the first page.
//
// Not seen: a second page, other rank types, other price bins, exact values in a row.

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    APP_HEADERS, IDENTITY_NOTE, PROJECTION_NOTE, at, metricColumn, moduleOf, optNumber, optObject, optString, plainColumn, rangeColumn, tableListHelp, tablePaging, tableOf,
    windowQuery, windowResult,
} from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this command belongs to (退款分析, /shop/refund-analysis): its configuration is read first, and the window follows from it (see "Date rule" above). The page's own request carried
 * data_type alone (no path) and the headers x-e2e-platform and Agw-Js-Conv. */
export const PICKER = Object.freeze({ biz: 'shop_trade_refund_analysis_v2', path: null, headers: APP_HEADERS });
const LABEL = '罗盘低退款商品';

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-rank — 罗盘 退款分析: the 低退款商品 ranking, the 200 same-category products with the lowest refund rate (read only)

${tableListHelp(5)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — rank_type 2 (LowRefundProduct), price_bin 不限. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, no path - the page's own request carried data_type
alone, with x-e2e-platform and Agw-Js-Conv; one request, before page 1, alone, once for the whole ranking) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day
with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read
at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 — and the result's window
says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before page 1, with its own error: nothing falls back to
"yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/data_range_v2 --query '{"data_type":"${PICKER.biz}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read);
compass date-windows --biz ${PICKER.biz} shows the configuration too, but sends Agw-Js-Conv alone (the page's request also carried x-e2e-platform).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window, rank type or price bin has been seen for this endpoint, so none is offered; --page-size is at most 5 (the page's own). A bare run is ONE request after the configuration, the page's first view: the ranking holds 200 products, so reading all of it at
the page's own size takes 40 requests (--max-pages 40); complete false says the run stopped before the end. These are OTHER
shops' products: the platform gives their figures as ranges, so a metric has lower and upper with rangeUnit / rangeUnitCode (the unit
of the bounds: fen = 分, the page shows 元 = value / 100; ratio = a fraction), while value is null and unit none (the platform sent no
exact value; the row's unit is not the bounds' unit). Each row: rank, productId, name, shop { id, name }, priceRange (the page's
text), minPrice and maxPrice (fen) and metrics{} (refund_amt_rate, refund_amt, pay_amt, loss_ucnt as the platform names them). A
field the platform did not send (absent or null) is null; one of another type than the capture showed is [SCHEMA_MISMATCH]. Product
images, links and the shop logo are in --raw only. An empty rows list with complete true is the platform's own empty table; a
missing or malformed list, row id or total is an error ([SCHEMA_MISMATCH], exit 1), never an empty result.
${IDENTITY_NOTE}
${PROJECTION_NOTE}
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows, rank types and price bins, exact values; other days than those runs; HTTP (the configuration read for this picker included).
`;

const rankId = (r) => at(r, 'cell_info.product_info.product.product_id');

/** One page of the ranking: rows and the table's total. Exported for tests. */
export function rankPage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'GetRefundRankList', what), what, { id: rankId });
    return { list, total };
}

export function rankRow(r, what = LABEL) {
    const info = r.cell_info;
    const p = at(r, 'cell_info.product_info.product');
    const shop = optObject(p, 'shop', what);
    return {
        rank: plainColumn(info, 'rank', what)?.value ?? null,
        productId: p.product_id,
        name: optString(p, 'product_name', what),
        shop: shop === null ? null : { id: optString(shop, 'shop_id', `${what} shop`), name: optString(shop, 'shop_name', `${what} shop`) },
        priceRange: optString(p, 'sku_price_range', what),
        minPrice: optNumber(p, 'sku_min_price', what),
        maxPrice: optNumber(p, 'sku_max_price', what),
        metrics: {
            refund_amt_rate: rangeColumn(info, 'refund_amt_rate', what), refund_amt: rangeColumn(info, 'refund_amt', what),
            pay_amt: rangeColumn(info, 'pay_amt', what), loss_ucnt: metricColumn(info, 'loss_ucnt', what),
        },
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 5 });
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the ranking waits for the window it gives: so does this command - one read, alone, before page 1, for the whole ranking
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const list = await readList({
            name: LABEL, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${LABEL} page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/trade/refund_analyse_v2/rank_list',
                    query: {
                        refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', rank_type: '2', sort_field: '', is_asc: 'false',
                        page_no: String(page), page_size: String(pageSize), price_bin: '不限',
                    },
                });
                return rankPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: rankId,
            project: opts.raw ? null : rankRow,
        });
        return {
            result: {
                site: site.id, command: 'refund-rank', window: windowResult(w),
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', rankType: 2, rankTypeName: 'LowRefundProduct', priceBin: '不限' },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
