// `compass refund-realtime`: the 罗盘 退款分析 page's 退款 overview for the last day the platform has data for - usually yesterday, in the early hours the day before (the page's real_time_overview request).
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/real_time_overview with date_type 20 (近1天), begin_date = end_date = the picker's day
// ("YYYY/MM/DD 00:00:00") and activity_id "". Despite its name the page asked for the last day with data, not for today: this is the only
// window seen for THIS endpoint, so no --date is offered. (Other endpoints' date_type 20 answers are not evidence for this one.)
//
// CHANGED 2026-10-10 - the day is the page's, not the clock's. The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path (and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str - the header NAMES of that request were checked in the capture), before any of its data requests (capture refund.json, 2026-09-28: the configuration at record 76; analyse 95,
// analyse_overview 96, carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115,
// refund_direction/list 116 - all with date_type 21 and the same window; real_time_overview at 90 with date_type 20 and one day), and its page code builds every module's query from the picker's value:
// the picker is bizType shop_trade_refund_analysis_v2 with 近7天 as its default (transaction/static/js/async/shop_refund-analysis.4cee9838.js @292258, @292355) and `Y(deps)` (@13149) spreads the picker's
// date_value into date_type / begin_date / end_date for the modules; the real-time card is the exception that proves the rule: it takes the picker's
// CONFIGURATION (`dateMetaData.raw`, the data_range_v2 answer) and, for 近1天 (date type 20, the type it is always asked with), asks for the one day `max_date` - the last day with data - and asks nothing at all
// when max_date is 0 (shop_refund-analysis.4cee9838.js @270496, the request J.wso @271163); in the capture it comes at record 90, after the configuration (76), with begin = end = the capture's yesterday.
// This command used to send yesterday by the clock; at 02:38 on 2026-10-10 the platform ACCEPTED that (`dy compass refund-realtime` with no arguments, exit 0: window 近1天 2026-10-09 … 2026-10-09, 1 request) although
// the last day with data was 2026-10-08 (the configurations read at 02:44) - accepted is not the day the page asks for. It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one
// GET, the picker's own request) and takes the picker's window for 近1天: the configuration's range for date type 20 (data_range_map 20) when it sets both dates, else the one day max_date - the page's card takes max_date
// directly; no configuration read so far (38 at 02:44) had an entry for 20, so the two rules gave the same day, and a configuration that did would give this command the picker's range. When the day is not yesterday
// (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login
// that is gone 77, another shape) ends the run before the overview is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the one day 2026-10-08 (近1天: the platform's last day with data) - accepted on this endpoint, which had accepted the clock's yesterday (2026-10-09) at 02:38 as well.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the one day 2026-10-09 (近1天), which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10); the HTTP form of the configuration read for this picker (data_type alone, with the two headers).
//
// Answer (seen 2026-09-28): data.module_data.apply_refund and data.module_data.real_refund, each { data_type,
// compass_general_multi_index_card_value } whose data[0].refund_amt is { index_value: { value, out_period_ratio }, extension: {
// refund_amt_trend: { cell_type, chart } } }. apply_refund had a value (unit 3 = fen) and out_period_ratio (unit 4, 较上周期);
// real_refund had only { unit 6 } (no value) and an out_period_ratio. The names are the platform's own (read as "applied"
// and "actual" refunds; which is which on the page's screen was not read there), the trend charts are not projected (--raw).
//
// Not seen: a real_refund with a value, other windows.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { APP_HEADERS, PROJECTION_NOTE, cardOf, indicatorRows, mismatch, moduleOf, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this command belongs to (退款分析, /shop/refund-analysis): its configuration is read first, and the window follows from it (see "Date rule" above). The page's own request carried
 * data_type alone (no path) and the headers x-e2e-platform and Agw-Js-Conv. */
export const PICKER = Object.freeze({ biz: 'shop_trade_refund_analysis_v2', path: null, headers: APP_HEADERS });
const LABEL = '罗盘退款概览';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-realtime — 罗盘 退款分析: the refund overview for the last day with data (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's own request for this overview: 近1天, date_type 20, the one day the page's date picker gives for 近1天 — the last day the platform has data for (usually yesterday, Beijing time; in the early
hours the day before); the page asks for that day although the endpoint is called real_time_overview. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, no path - the page's own request carried data_type
alone, with x-e2e-platform and Agw-Js-Conv; one request, before any other, alone) and takes the configuration's own range for 近1天 (min_date … max_date) when it sets both (not 0), otherwise the one day max_date (the last day
with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent yesterday (2026-10-09), was accepted all the same (the last day with data was 2026-10-08); the configurations read
at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the overview is asked — and the result's window
says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the overview is asked, with its own error: nothing falls back to
"yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/data_range_v2 --query '{"data_type":"${PICKER.biz}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read);
compass date-windows --biz ${PICKER.biz} shows the configuration too, but sends Agw-Js-Conv alone (the page's request also carried x-e2e-platform).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 20, or max_date) }.
No other window has been seen for this endpoint, so none is offered.
applyRefund and realRefund are the platform's own names (apply_refund, real_refund); each carries refund_amt with its value and
unit (fen = 分, the page shows 元 = value / 100; none = the platform sent no value, not 0) and changeRatio (较上周期).
There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the one day 2026-10-08 (近1天: the platform's last day with data),
accepted on this endpoint, which had accepted the old command's clock day, 2026-10-09, at 02:38 as well.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the one day 2026-10-09 (近1天), which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows; other days than those runs; HTTP (the configuration read for this picker included).
`;

/** The two refund_amt metrics of one real_time_overview answer, checked against the contract above. Exported for tests. */
export function realtimeRefund(json) {
    const what = LABEL;
    const one = (key) => {
        const { values } = cardOf(moduleOf(json, key, what), `${what} ${key}`);
        const row = indicatorRows(values, ['refund_amt'], `${what} ${key}`).rows[0];
        if (!row.present) throw mismatch(`${what} ${key}`, 'the card has no refund_amt');
        return row;
    };
    return { applyRefund: one('apply_refund'), realRefund: one('real_refund') };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's card takes the day from the picker's configuration (the last day with data): so does this command - one read, alone, before the overview's request
        const w = await pickerWindow(t, site, ctx, PICKER, 'yesterday', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/trade/refund_analyse_v2/real_time_overview',
            query: { ...windowQuery(w), activity_id: '' },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        return {
            result: { site: site.id, command: 'refund-realtime', window: windowResult(w), ...(opts.raw ? { response: json } : realtimeRefund(json)) },
        };
    } finally {
        t.close();
    }
}
