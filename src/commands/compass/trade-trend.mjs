// `compass trade-trend`: the 罗盘 交易分析 page's daily trend of 成交金额 (income_amt) over the last 7 days and the 7 before.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET /compass_api/shop/common/trade/core_trend_v3
// with date_type 21 (近7天), begin_date = 6 days before the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"),
// activity_id "", is_activity false, operate_type 0 (全店), content_type 0 (不限), traffic_channel 1 (不限), index_selected
// income_amt, trend_type 1 and trend_benchmark_type 2. trend_type is the page's view switch (front-end enum: 1 看整体,
// 2 看售卖类型, 3 看载体, 4 看投放时段, 5 趋势对比); only 1 has been seen. The page takes trend_benchmark_type from the
// indicator's own card (this capture's core_index_v3 card of income_amt said 2 = 同行顶尖); only income_amt with type 2 has
// been seen, so it is the only indicator offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 交易分析 page (全店成交分析) asks GET /compass_api/config_center/data_range_v2 with data_type shop_transaction_overview_v3 and
// path /shop/business-part ONCE, before any of its data requests (capture business-part.json, 2026-09-28: the configuration at record 94; core_index_v3 at 139, content_account_analysis/index_card_v3 at 168,
// this request at 171, pie_chart_v3 at 172, terminal_list_v2 at 175 - all five with date_type 21 and the same begin / end), and its page code keeps ONE date for the whole page: the picker's hook (bizType
// shop_transaction_overview_v3) hands its value up through changeDate and the page's store keeps it as `date`, which the modules read (transaction/static/js/async/shop_business_analysis.b151fc57.js @65633,
// @66762, @77554, @72200). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending
// yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass trade-trend` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘交易趋势: st <digits> — 日期校验失败 (found live, read only,
// in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the
// configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both
// dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday,
// from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the chart is asked, with its own error: nothing falls back to
// "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008); `compass trade`,
// the same page's core indicators, had been run that way at 03:11.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker.
//
// Answer (seen 2026-09-28): data.module_data.trade_core_index_trend.unify_chart_info — axis_config [{ index_name,
// index_display, index_unit 3 }], axis_data { income_amt: [point…], income_amt_benchmark: [point…] }, extra { begin_date "7",
// end_date "13" }. A point is { index_name, x_str "MM/DD", x_timestamp (0), y }. Each series had 14 points, the 7 days before
// the window and then the 7 days of the window; extra's two numbers are the positions (0-based) of the window's first and last
// day among the points (x_str[7] and x_str[13] were the window's own first and last day). Inside the capture the sum of the
// window's 7 points equalled the trade card's income_amt value, and the sum of the 7 before equalled its last_value (trade.mjs),
// so y is a daily amount in the card's unit (fen). The second series is the peer benchmark of type 2.
//
// Not seen: other indicators, other views, other windows, a point without y in this chart.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { chartOf, mismatch, moduleOf, seriesRole, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this chart belongs to (交易分析 / 全店成交分析, /shop/business-part): its configuration is read first, and the window follows from it (see "Date rule" above). */
export const PICKER = Object.freeze({ biz: 'shop_transaction_overview_v3', path: '/shop/business-part' });
const LABEL = '罗盘交易趋势';

/** The indicators whose trend request has been seen on this page, with the trend_benchmark_type the page sent. */
export const TRADE_TREND_INDEXES = Object.freeze({ income_amt: { benchmarkType: 2 } });

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-trend — 罗盘 交易分析: daily trend of 成交金额 for the last 7 days and the 7 before (read only)

  --index <name>       income_amt (the only indicator whose trend request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店 · 不限载体 · 不限投放时段, overall view (trend_type 1). The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path
${PICKER.path}; one request, before any other, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day
with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read
at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the chart is asked — and the
result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the chart request, with its own error: nothing
falls back to "yesterday" and nothing is retried.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window or view has been seen for this endpoint, so none is offered; the result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with
data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
series[]: role value = 成交金额 by day, benchmark = the peer series, which the platform labels itself (series[].display; 同行顶尖 in
the capture); each point is { label "MM/DD", value } in the unit shown (fen = 分, the page shows 元 = value / 100). The series
cover the 7 days before the window first and then the window; windowPoints gives the positions of the window's first and last day
among the points as the platform reports them (null when its extra does not carry a pair of positions). A value null means the platform sent no number for that day
(not 0). A series the platform sends with no points is returned empty, and a comparison series the answer does not carry is simply
absent from series[]; a missing asked-for series, a malformed point or a unit code that is not a number is an error
([SCHEMA_MISMATCH], exit 1).
filters.trendBenchmarkType is what was SENT: trend_benchmark_type 2, the value in the page's request in the capture. The page takes it
from the indicator's own card, which this command does not read (not read here, so it is not checked against this shop's card); the
result therefore names no peer tier of its own, only the platform's series label.
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other indicators, windows and views; other days than those runs; HTTP (the configuration read for this picker included).
`;

/** The series of one core_trend_v3 answer, checked against the contract above. Exported for tests. */
export function tradeTrend(json, index) {
    const what = LABEL;
    const { series, extra } = chartOf(moduleOf(json, 'trade_core_index_trend', what), what);
    if (!series.some((s) => s.name === index)) throw mismatch(what, `axis_data has no series "${index}"`);
    const first = extra && /^\d+$/.test(String(extra.begin_date)) ? Number(extra.begin_date) : null;
    const last = extra && /^\d+$/.test(String(extra.end_date)) ? Number(extra.end_date) : null;
    return {
        windowPoints: first !== null && last !== null ? { first, last } : null,
        series: series.map((s) => ({ ...s, role: seriesRole(s.name, index) })),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'income_amt';
    if (!Object.hasOwn(TRADE_TREND_INDEXES, index)) {
        throw usageError(`--index ${index} is not offered: only ${Object.keys(TRADE_TREND_INDEXES).join(', ')} has been seen in a page request for this endpoint`,
            'The page takes trend_benchmark_type from the indicator\'s card; that has not been checked for the other indicators.');
    }
    const benchmarkType = TRADE_TREND_INDEXES[index].benchmarkType;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the chart waits for the window it gives: so does this command - one read, alone, before the chart's request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/core_trend_v3',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', operate_type: '0', content_type: '0', traffic_channel: '1',
                index_selected: index, trend_type: '1', trend_benchmark_type: String(benchmarkType),
            },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        return {
            result: {
                site: site.id, command: 'trade-trend', window: windowResult(w), index,
                filters: { trendType: 1, trendBenchmarkType: benchmarkType },
                ...(opts.raw ? { response: json } : tradeTrend(json, index)),
            },
        };
    } finally {
        t.close();
    }
}
