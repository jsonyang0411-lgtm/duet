// `compass trade-terminals`: the 罗盘 交易分析 page's 终端 table — 成交 by the app the sale came from, last 7 days.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET /compass_api/shop/common/trade/terminal_list_v2
// with date_type 21 (近7天), begin_date = 6 days before yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"),
// activity_id "", operate_type 0 (全店), the page's 10 columns in index_selected, sort_field income_amt, is_asc false,
// page_no 1 (from 1), page_size 20 and data_key trade_shop_transaction_terminal. Unlike the other trade requests this one carries no
// is_activity, content_type or traffic_channel. The page's sort and filters are the only ones seen, so none is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.trade_terminal_list_v2.compass_general_table_value with basic_meta, data (rows)
// and meta, and NO page_result: the table reports no total (result total is null, not 0), and a page shorter than page_size is
// the last. A row is { cell_info: { terminal_code, terminal_name, <column>: { cell_type, index_values } } }; terminal_code /
// terminal_name are text cells (unit 1) and each metric column carries index_values { value, last_value, last_period_change,
// out_period_ratio }. The capture had one row per terminal: all 整体, aweme 抖音, other 其他, douyin_lite 抖音极速版, hongguo 红果短剧, ordered by
// income_amt descending. Inside the capture the all row equalled the trade card's figure for every column compared (income_amt,
// pay_amt, settlement_amt_pay_time, product_show_click_cnt_ratio), and the four terminals added up to it for income_amt, pay_amt,
// pay_cnt and product_show_cnt. Units as in trade.mjs (3 = fen, 4 = fraction, 5 = count).
//
// Not seen: another sort, other columns, other windows or filters, more terminals than the five, a row with a missing column.

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, at, metricColumn, moduleOf, pageWindow, tableListHelp, tablePaging, tableOf, textColumn, todayOf, windowQuery, windowResult } from './common.mjs';

/** The page's 10 columns, in its order. */
export const TERMINAL_COLUMNS = Object.freeze([
    'income_amt', 'pay_amt', 'settlement_amt_pay_time', 'pay_cnt', 'refund_amt_pay_time', 'refund_amt_rate', 'product_show_cnt',
    'product_click_cnt', 'product_show_click_cnt_ratio', 'product_click_pay_cnt_ratio',
]);

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-terminals — 罗盘 交易分析: the 终端 table, 成交 by the app the sale came from (read only)

${tableListHelp(20)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店, sorted by income_amt
descending. No other window, sort or filter has been seen for this endpoint, so none is offered (--page-size is at most 20,
the page's own, and a bare run is one request: the page's first view). Each row: terminalCode (all 整体, aweme 抖音, other 其他, douyin_lite 抖音极速版, hongguo 红果短剧 in the capture),
terminalName and metrics{}, one entry per column named as the platform names it, each with value and its unit (fen = 分, the
page shows 元 = value / 100; ratio = a fraction; count), lastValue (the 7 days before), change and changeRatio (较上周期).
The table reports no total, so total is null and the read is complete when a page comes back shorter than the page size
(complete false: the request may not have reached the end; raise --max-pages or --limit).
An empty rows list with complete true is the platform's own empty table; a missing or malformed list, row id or total is an error
([SCHEMA_MISMATCH], exit 1), never an empty result.
${PROJECTION_NOTE}
Not verified: other windows, sorts and filters, HTTP.
`;

const terminalId = (r) => at(r, 'cell_info.terminal_code.value.value_str');

/** The rows and (absent) total of one terminal_list_v2 answer, checked against the contract above. Exported for tests. */
export function terminalPage(json, what) {
    return tableOf(moduleOf(json, 'trade_terminal_list_v2', what), what, { id: terminalId });
}

export function terminalRow(r, what = '罗盘终端') {
    const info = r.cell_info;
    return {
        terminalCode: textColumn(info, 'terminal_code', what),
        terminalName: textColumn(info, 'terminal_name', what),
        metrics: Object.fromEntries(TERMINAL_COLUMNS.map((c) => [c, metricColumn(info, c, what)])),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 20 });
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '罗盘终端', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `罗盘终端 page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/common/trade/terminal_list_v2',
                    query: {
                        activity_id: '', ...windowQuery(w), index_selected: TERMINAL_COLUMNS.join(','), is_asc: 'false',
                        operate_type: '0', page_no: String(page), page_size: String(pageSize), sort_field: 'income_amt',
                        data_key: 'trade_shop_transaction_terminal',
                    },
                });
                const { list: rows, total } = terminalPage(await readJson(t, site, request, { what }), what);
                return { list: rows, total };
            },
            rowKey: terminalId,
            project: opts.raw ? null : terminalRow,
        });
        return { result: { site: site.id, command: 'trade-terminals', window: windowResult(w), ...list } };
    } finally {
        t.close();
    }
}
