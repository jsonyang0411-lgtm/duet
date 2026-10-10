// `compass trade-terminals`: the 罗盘 交易分析 page's 终端 table — 成交 by the app the sale came from, last 7 days.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET /compass_api/shop/common/trade/terminal_list_v2
// with date_type 21 (近7天), begin_date = 6 days before the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"),
// activity_id "", operate_type 0 (全店), the page's 10 columns in index_selected, sort_field income_amt, is_asc false,
// page_no 1 (from 1), page_size 20 and data_key trade_shop_transaction_terminal. Unlike the other trade requests this one carries no
// is_activity, content_type or traffic_channel. The page's sort and filters are the only ones seen, so none is offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 交易分析 page (全店成交分析) asks GET /compass_api/config_center/data_range_v2 with data_type shop_transaction_overview_v3 and
// path /shop/business-part ONCE, before any of its data requests (capture business-part.json, 2026-09-28: the configuration at record 94; core_index_v3 at 139, content_account_analysis/index_card_v3 at 168,
// core_trend_v3 at 171, pie_chart_v3 at 172, this request at 175 - all five with date_type 21 and the same begin / end), and its page code keeps ONE date for the whole page: the picker's hook (bizType
// shop_transaction_overview_v3) hands its value up through changeDate and the page's store keeps it as `date`, which the modules read (transaction/static/js/async/shop_business_analysis.b151fc57.js @65633,
// @66762, @77554, @72200). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending
// yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass trade-terminals` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘终端 page 1: st <digits> — 日期校验失败 (found
// live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day).
// It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request, once for the whole table) and takes the window from it: the configuration's range
// for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date; every page of the table carries that window. When the window does not end yesterday (Beijing) one note says so
// on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is
// gone 77, another shape) ends the run before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008); `compass trade`,
// the same page's core indicators, had been run that way at 03:11.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker.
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
import { PROJECTION_NOTE, at, metricColumn, moduleOf, tableListHelp, tablePaging, tableOf, textColumn, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this table belongs to (交易分析 / 全店成交分析, /shop/business-part): its configuration is read first, and the window follows from it (see "Date rule" above). */
export const PICKER = Object.freeze({ biz: 'shop_transaction_overview_v3', path: '/shop/business-part' });
const LABEL = '罗盘终端';

/** The page's 10 columns, in its order. */
export const TERMINAL_COLUMNS = Object.freeze([
    'income_amt', 'pay_amt', 'settlement_amt_pay_time', 'pay_cnt', 'refund_amt_pay_time', 'refund_amt_rate', 'product_show_cnt',
    'product_click_cnt', 'product_show_click_cnt_ratio', 'product_click_pay_cnt_ratio',
]);

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-terminals — 罗盘 交易分析: the 终端 table, 成交 by the app the sale came from (read only)

${tableListHelp(20)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店, sorted by income_amt descending. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one
request, before page 1, alone, once for the whole table) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the
last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the
configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 is
asked — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before page 1, with its own error:
nothing falls back to "yesterday" and nothing is retried.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window, sort or filter has been seen for this endpoint, so none is offered (--page-size is at most 20, the page's own, and a bare run is one request after the configuration: the page's first view);
the result's window says which window was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
Each row: terminalCode (all 整体, aweme 抖音, other 其他, douyin_lite 抖音极速版, hongguo 红果短剧 in the capture),
terminalName and metrics{}, one entry per column named as the platform names it, each with value and its unit (fen = 分, the
page shows 元 = value / 100; ratio = a fraction; count), lastValue (the 7 days before), change and changeRatio (较上周期).
The table reports no total, so total is null and the read is complete when a page comes back shorter than the page size
(complete false: the request may not have reached the end; raise --max-pages or --limit).
An empty rows list with complete true is the platform's own empty table; a missing or malformed list, row id or total is an error
([SCHEMA_MISMATCH], exit 1), never an empty result.
${PROJECTION_NOTE}
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows, sorts and filters; other days than those runs; HTTP (the configuration read for this picker included).
`;

const terminalId = (r) => at(r, 'cell_info.terminal_code.value.value_str');

/** The rows and (absent) total of one terminal_list_v2 answer, checked against the contract above. Exported for tests. */
export function terminalPage(json, what) {
    return tableOf(moduleOf(json, 'trade_terminal_list_v2', what), what, { id: terminalId });
}

export function terminalRow(r, what = LABEL) {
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
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the table waits for the window it gives: so does this command - one read, alone, before page 1, for the whole table
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const list = await readList({
            name: LABEL, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${LABEL} page ${page}`;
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
