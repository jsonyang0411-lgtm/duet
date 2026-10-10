// `compass refund-compose-chart`: the 罗盘 退款分析 page's 退款构成 chart — per carrier, the refund amount, the 自营 / 合作 refund rates against their peer benchmark, each one's share,
// and which carrier the platform says needs attention (CP-03: the graphic form of the refund composition). Read only.
//
// The request (one; grade A for the method, path, query keys, headers and the answer's shape — the refund page capture of 2026-09-28 has it once — and B for the values): GET
// /compass_api/shop/trade/refund_analyse_v2/compose_graphic with the headers x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request) and the query keys in the
// captured order refund_time_type, date_type, end_date, begin_date, activity_id, is_activity. The page (transaction/static/js/async/shop_refund-analysis.4cee9838.js @102326) calls
// `(0,J.$41)({...Y(refundQueryData), refund_stage_type: <the section's stage, unset on the capture>})`; $41 is compose_graphic in transaction/static/js/async/6204.a74e8371.js, and Y
// (@13149) spreads the page's refund query { refund_time_type, date_value } into { refund_time_type, date_type, end_date, begin_date, activity_id, is_activity } — the captured
// order. The values are the page's state on load, the same the other refund commands send for this page (refund-compose.mjs, refund-breakdown.mjs): refund_time_type 0 (by payment
// time), 近7天 (date_type 21, the 7 days the page's date picker gives: usually ending yesterday - see "CHANGED"), activity_id "", is_activity false. No stage is sent (the capture sent none).
//
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path (and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str - the header NAMES of that request were checked in the capture), before any of its data requests (capture refund.json, 2026-09-28: the configuration at record 76; analyse 95,
// analyse_overview 96, carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115,
// refund_direction/list 116 - all with date_type 21 and the same window; real_time_overview at 90 with date_type 20 and one day), and its page code builds every module's query from the picker's value:
// the picker is bizType shop_trade_refund_analysis_v2 with 近7天 as its default (transaction/static/js/async/shop_refund-analysis.4cee9838.js @292258, @292355) and `Y(deps)` (@13149) spreads the picker's
// date_value into date_type / begin_date / end_date for the modules - this chart's module (J.$41, @102328, the call this header cites above) is one of them. The picker ends its 近7天 window at the last day the platform has data for -
// usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass refund-compose-chart` with no arguments
// answered [PLATFORM_ERROR] st 100008 :: 罗盘退款构成图: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08,
// two days before the day). It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request, through runRead's spec.picker) and takes the window from it: the configuration's
// range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]),
// and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run
// before the chart is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker (data_type alone, with the two headers).
//
// Answer contract (one capture): data.module_data.core_data.unify_chart_info = { axis_config: [{ index_name, index_display, index_unit } × 8], axis_data: { <series>: [{ index_name,
// x_str, x_timestamp, y? } × 5] × 8 }, unit_type: { <series>: code }, chart_type, item_type, y_type }. The x axis is the carrier: the page sums each series by x_str into
// 「carrierAmounts」 and shows the x_str whose need_focus point is 1 with 「退款金额占比高，且退款率与同行同层差距大的部分，需重点关注！」 (@102326). The captured series:
// refund_amt, self_employed_refund_amt_rate / _benchmark / _ratio, bring_goods_refund_amt_rate / _benchmark / _ratio, need_focus. (The page code also reads
// self_employed_refund_amt and bring_goods_refund_amt, which the captured answer did not carry: they are read when present, like every series.) A point without y has no value
// (null, never 0). Units are 罗盘's codes (common.mjs: 3 fen, 4 ratio, 5 count, 6 none).
//
// Not seen: another window, a stage, a refund time type other than 0, an empty chart. HTTP form: not yet checked (the other refund reads answered over HTTP on 2026-09-29).

import { APP_HEADERS, chartOf, moduleOf, windowQuery } from './common.mjs';
import { READ_HELP, READ_OPTIONS, mismatch, runRead } from './analysis-common.mjs';

export const PATH = '/compass_api/shop/trade/refund_analyse_v2/compose_graphic';
const WHAT = '罗盘退款构成图';
/** The date picker of the page this chart belongs to (退款分析, /shop/refund-analysis): its configuration is read first, and the window follows from it (see "CHANGED" above). The page's own request carried
 * data_type alone (no path) and the headers x-e2e-platform and Agw-Js-Conv. */
export const PICKER = Object.freeze({ biz: 'shop_trade_refund_analysis_v2', path: null, headers: APP_HEADERS });

export const options = { ...READ_OPTIONS };

export const help = `dy compass refund-compose-chart — 罗盘 退款分析 退款构成 chart: per carrier, refund amount, 自营 / 合作 refund rates against peers, shares, the carrier to watch (read only)

${READ_HELP}
One request, the page's own: GET ${PATH} with refund_time_type 0 (by payment time), the page's 近7天 (date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for:
usually yesterday, Beijing time; in the early hours the day before), activity_id "" and is_activity false. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, no path - the page's own request carried data_type
alone, with x-e2e-platform and Agw-Js-Conv; one request, before the chart's, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day
with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read
at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the chart is asked — and the result's window
says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the chart is asked, with its own error: nothing falls back to
"yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/data_range_v2 --query '{"data_type":"${PICKER.biz}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read);
compass date-windows --biz ${PICKER.biz} shows the configuration too, but sends Agw-Js-Conv alone (the page's request also carried x-e2e-platform).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window, time type or stage has been seen sent, so none is offered.
Result: series [{ name, display (the platform's label), unit, unitCode }] and carriers [{ carrier (the x label as the platform sends it), needFocus (true where the
platform's need_focus point is 1: the page then says 「退款金额占比高，且退款率与同行同层差距大的部分，需重点关注！」; false for 0; null when it sent none), values
{ <series>: number | null } }] in the platform's order. The captured series: refund_amt (fen = 分; the page shows 元 = / 100), self_employed_refund_amt_rate and
bring_goods_refund_amt_rate (自营 / 合作 refund rates, fractions), their _benchmark (the peer figure) and their _ratio (each one's share). A point the platform sent
without a value is null, never 0. An empty or changed chart is SCHEMA_MISMATCH (exit 1).
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, other windows, time types and stages, the HTTP form (the configuration read for this picker included); other days than those runs.
`;

/** The chart of one compose_graphic answer, pivoted by carrier, checked against the contract above. Exported for tests. */
export function composeChartOf(json, what = WHAT) {
    const { series } = chartOf(moduleOf(json, 'core_data', what), what);
    const carriers = new Map();
    for (const s of series) {
        const seen = new Set();
        for (const p of s.points) {
            if (seen.has(p.label)) throw mismatch(`${what} series ${s.name}`, `the carrier "${p.label.slice(0, 20)}" appears twice`);
            seen.add(p.label);
            if (!carriers.has(p.label)) carriers.set(p.label, { carrier: p.label, needFocus: null, values: {} });
            const row = carriers.get(p.label);
            if (s.name === 'need_focus') row.needFocus = p.value === 1 ? true : p.value === 0 ? false : null;
            else row.values[s.name] = s.unitCode === 6 ? null : p.value;
        }
    }
    // no series, or series without points: an empty chart is not "no refunds"
    if (carriers.size === 0) throw mismatch(what, 'the chart has no points (an empty chart is not "no refunds")');
    const names = series.filter((s) => s.name !== 'need_focus').map((s) => s.name);
    for (const row of carriers.values()) for (const n of names) if (!Object.hasOwn(row.values, n)) row.values[n] = null;
    return {
        series: series.map(({ name, display, unit, unitCode }) => ({ name, display, unit, unitCode })),
        carriers: [...carriers.values()],
    };
}

export async function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'refund-compose-chart', label: WHAT, path: PATH, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        query: (w) => {
            const d = windowQuery(w);
            return { refund_time_type: '0', date_type: d.date_type, end_date: d.end_date, begin_date: d.begin_date, activity_id: '', is_activity: 'false' };
        },
        read: (json) => composeChartOf(json),
    });
}
