// `compass refund-trend`: the 罗盘 退款分析 page's refund-amount trend by day, and its split by refund time after payment, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/analyse_overview with date_type 21 (近7天), begin_date = 6 days before the window's last day,
// end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0 (Pay), trend_index_name
// refund_amt, refund_stage_type -1, content_type 0 and sale_type 0 (the enums are named in refund-products.mjs). The page
// switches trend_index_name between indicators; only refund_amt has been seen, so it is the only one offered, and no filter is.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path (and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str - the header NAMES of that request were checked in the capture), before any of its data requests (capture refund.json, 2026-09-28: the configuration at record 76; analyse 95,
// analyse_overview 96, carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115,
// refund_direction/list 116 - all with date_type 21 and the same window; real_time_overview at 90 with date_type 20 and one day), and its page code builds every module's query from the picker's value:
// the picker is bizType shop_trade_refund_analysis_v2 with 近7天 as its default (transaction/static/js/async/shop_refund-analysis.4cee9838.js @292258, @292355) and `Y(deps)` (@13149) spreads the picker's
// date_value into date_type / begin_date / end_date for the modules - the trend module (J.LtM, @279128) is one of them. The picker ends its 近7天 window at the last day the platform has data for -
// usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass refund-trend` with no arguments
// answered [PLATFORM_ERROR] st 100008 :: 罗盘退款趋势: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08,
// two days before the day). It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request) and takes the window from it: the configuration's
// range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]),
// and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run
// before the chart is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker (data_type alone, with the two headers).
//
// Answer (seen 2026-09-28): data.module_data holds two charts, each { data_type, unify_chart_info } with axis_config
// [{ index_name, index_display (empty), index_unit 3 }], axis_data and unit_type (no `extra`): refund_trend_chart — axis_data
// { refund_amt: [7 points], refund_amt_last_value: [7 points] }, x_str "MM/DD" being the window's own 7 days in BOTH series (the
// second series holds the 7 days before, placed at the same days: compare day by day); refund_time_distribution_chart —
// axis_data { refund_amt: [2 points] } with the category labels 支付后30分钟内 and 支付后1小时内 (the page's own words). y is an amount
// in fen (unit 3): inside the capture the 7 daily points added up to the stage card's total refund for the window (refund.mjs);
// the two time-distribution points did not add up to it (they are subsets, not a partition), and what they count beyond their
// labels was not read from the screen.
//
// Not seen: other indicators, other filters, a point without y in these charts.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { APP_HEADERS, chartOf, mismatch, moduleOf, seriesRole, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this command belongs to (退款分析, /shop/refund-analysis): its configuration is read first, and the window follows from it (see "Date rule" above). The page's own request carried
 * data_type alone (no path) and the headers x-e2e-platform and Agw-Js-Conv. */
export const PICKER = Object.freeze({ biz: 'shop_trade_refund_analysis_v2', path: null, headers: APP_HEADERS });
const LABEL = '罗盘退款趋势';

/** The indicators whose trend request has been seen on this page. */
export const REFUND_TREND_INDEXES = Object.freeze(['refund_amt']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-trend — 罗盘 退款分析: refund amount by day and by refund time after payment, last 7 days (read only)

  --index <name>       refund_amt (the only indicator whose trend request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — all stages, by payment time, all sale types and carriers. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, no path - the page's own request carried data_type
alone, with x-e2e-platform and Agw-Js-Conv; one request, before any other, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day
with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read
at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the chart is asked — and the result's window
says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the chart is asked, with its own error: nothing falls back to
"yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/data_range_v2 --query '{"data_type":"${PICKER.biz}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read);
compass date-windows --biz ${PICKER.biz} shows the configuration too, but sends Agw-Js-Conv alone (the page's request also carried x-e2e-platform).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window or filter has been seen for this endpoint, so none is offered.
trend[]: role value = the refund amount by day, lastValue = the same days of the 7 days before (one point per day of the
window, compare day by day); each point is { label "MM/DD", value } in the unit shown (fen = 分, the page shows 元 = value / 100).
timeDistribution[]: the page's split by refund time after payment, points labelled with the platform's own words. A value
null means the platform sent no number (not 0). A series the platform sends with no points is returned empty, and a comparison
series the answer does not carry is simply absent; a missing asked-for series, a malformed point or a unit code that is not a number
is an error ([SCHEMA_MISMATCH], exit 1).
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other indicators and filters; other days than those runs; HTTP (the configuration read for this picker included).
`;

/** The two charts of one analyse_overview answer, checked against the contract above. Exported for tests. */
export function refundTrend(json, index) {
    const what = LABEL;
    const trend = chartOf(moduleOf(json, 'refund_trend_chart', what), `${what} trend`).series;
    const dist = chartOf(moduleOf(json, 'refund_time_distribution_chart', what), `${what} time distribution`).series;
    if (!trend.some((s) => s.name === index)) throw mismatch(what, `refund_trend_chart has no series "${index}"`);
    if (!dist.some((s) => s.name === index)) throw mismatch(what, `refund_time_distribution_chart has no series "${index}"`);
    return { trend: trend.map((s) => ({ ...s, role: seriesRole(s.name, index) })), timeDistribution: dist };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'refund_amt';
    if (!REFUND_TREND_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${REFUND_TREND_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the chart waits for the window it gives: so does this command - one read, alone, before the chart's request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/trade/refund_analyse_v2/analyse_overview',
            query: {
                refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', trend_index_name: index, refund_stage_type: '-1',
                content_type: '0', sale_type: '0',
            },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        return {
            result: {
                site: site.id, command: 'refund-trend', window: windowResult(w), index,
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', saleType: 0, contentType: 0, refundStageType: -1, refundStageTypeName: 'All' },
                ...(opts.raw ? { response: json } : refundTrend(json, index)),
            },
        };
    } finally {
        t.close();
    }
}
