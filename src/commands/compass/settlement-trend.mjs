// `compass settlement-trend`: the 罗盘 结算分析 page's daily trend of 广告消耗 (ad_costed_amt), last 7 days and the 7 before.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/overview/index_trend with date_type 21 (近7天), begin_date = 6 days before
// the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, index_selected ad_costed_amt,
// trend_type 1 (overall view; the front-end enum of the trade page: 1 看整体, 2 看售卖类型, 3 看载体, 4 看投放时段, 5 趋势对比),
// operate_type 0, content_type 0 and traffic_channel 1. Unlike the trade page's trend, this request carries no
// trend_benchmark_type. Only ad_costed_amt has been seen in a request for this endpoint, so it is the only indicator offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 结算分析 page's date pickers ask GET /compass_api/config_center/date_range_v3 with scene_key - not data_range_v2 - before
// the page's data requests (capture settlement.json, 2026-09-28: the configurations at records 62 and 68; this request at 104, with date_type 21 and the same window as the others), and this request belongs to the
// 收支概览 picker, scene trade_shop_trade_income_expense_overview (the chart module (M.t8U, @64068, in its "overview" view) reads the picker's value as dateValue); what the capture and the page code show, and what the answer holds, is in settlement-window.mjs's header. The picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass settlement-trend` with no
// arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘结算趋势: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations of the 38 data_range_v2 pickers read at 02:44 said the
// last day with data was 2026-10-08, two days before the day). It now reads the scene's configuration first and alone (src/commands/compass/picker-window.mjs: one GET date_range_v3, the picker's own request) and takes the window from it:
// the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another
// shape) ends the run before the chart is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE (2026-10-10, page transport, read only; the main window's facts file and live results of that night, kept outside the repository): the date_range_v3 configuration of this scene was read once at 03:46 on 2026-10-10 (`dy api --execute`, one GET):
// st 0, the fields of a data_range_v2 answer, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08); and this command with the configuration read first, run with no arguments at 04:06 the same night: exit 0 with the window of this
// scene's picker, accepted by the platform on this endpoint, which had answered the clock's window with st 100008 at 02:38 (and still at 03:48, before the command was changed).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days than those runs; the HTTP form of the configuration read.
//
// Answer (seen 2026-09-28): the trade trend's shape — data.module_data.trade_core_index_trend.unify_chart_info with axis_config,
// axis_data { ad_costed_amt: [point…], ad_costed_amt_benchmark: [point…] } (14 points each, "MM/DD": the 7 days before the
// window, then the window), extra { begin_date "7", end_date "13" } (positions of the window's first and last day) and
// unit_type 3 (fen). Inside the capture the window's 7 points added up to the settlement card's ad_costed_amt and the 7 before
// to its last_value (settlement.mjs). Which peer benchmark the second series is was not sent (the request names no type).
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
import { OVERVIEW_PICKER } from './settlement-window.mjs';

/** The date picker this command's request belongs to: the 结算分析 page's 收支概览 picker, asked through date_range_v3 with scene_key (settlement-window.mjs) - its configuration is read first, and the window follows
 * from it (see "CHANGED" above). */
export const PICKER = OVERVIEW_PICKER;
const LABEL = '罗盘结算趋势';

/** The indicators whose trend request has been seen on this page. */
export const SETTLEMENT_TREND_INDEXES = Object.freeze(['ad_costed_amt']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-trend — 罗盘 结算分析: daily trend of 广告消耗 for the last 7 days and the 7 before (read only)

  --index <name>       ad_costed_amt (the only indicator whose trend request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店 · 不限载体 · 不限投放时段, overall view (trend_type 1). The command reads the picker's date configuration first (GET /compass_api/config_center/date_range_v3, scene_key ${PICKER.sceneKey} — the 结算分析 page's pickers ask this endpoint, not data_range_v2;
one request, before any other, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at
02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before the chart is asked — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
the chart is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/date_range_v3 --query '{"scene_key":"${PICKER.sceneKey}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window or view has been seen for this endpoint, so none is offered.
series[]: role value = 广告消耗 by day, benchmark = the platform's peer series (the request names no type; the platform labels the
series itself in series[].display — 同行基准 in the capture); each point is { label "MM/DD", value } in the unit shown (fen = 分, the
page shows 元 = value / 100). The series cover the 7 days before the window first and then the window; windowPoints gives the
positions of the window's first and last day among the points as the platform reports them (null when its extra does not carry a
pair of positions). A value null
means the platform sent no number for that day (not 0). A series the platform sends with no points is returned empty, and a
comparison series the answer does not carry is simply absent from series[]; a missing asked-for series, a malformed point or a unit
code that is not a number is an error ([SCHEMA_MISMATCH], exit 1).
Seen live (page transport, read only): this scene's date_range_v3 configuration, read once at 03:46 on 2026-10-10 (dy api, one GET): st 0, the data_range_v2 fields, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08);
and this command with the configuration read first, run with no arguments at 04:06 that night: exit 0 with the window of this scene's picker, accepted on this endpoint, which had answered the old command's clock window
with st 100008 at 02:38 (and still at 03:48, before the command was changed).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other indicators, windows and views; other days than those runs; HTTP (the configuration read included).
`;

/** The series of one overview/index_trend answer, checked against the contract above. Exported for tests. */
export function settlementTrend(json, index) {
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
    const index = opts.index ?? 'ad_costed_amt';
    if (!SETTLEMENT_TREND_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${SETTLEMENT_TREND_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the chart waits for the window it gives: so does this command - one read, alone, before the request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense/overview/index_trend',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', index_selected: index, trend_type: '1', operate_type: '0',
                content_type: '0', traffic_channel: '1',
            },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        return {
            result: {
                site: site.id, command: 'settlement-trend', window: windowResult(w), index,
                ...(opts.raw ? { response: json } : settlementTrend(json, index)),
            },
        };
    } finally {
        t.close();
    }
}
