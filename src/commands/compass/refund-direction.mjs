// `compass refund-direction`: the 罗盘 退款分析 page's 退款去向 table — refunding users by where they went afterwards, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/refund_direction/list with date_type 21 (近7天), begin_date = 6 days before
// the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0, refund_stage_type
// -1, sort_field refund_ucnt, is_asc false, page_no from 1 and page_size 10. The page says this module supports no refund-time,
// account or carrier filter, and shows nothing for 大促 / 自定义 windows. Only these values have been seen, so no filter is offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path (and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str - the header NAMES of that request were checked in the capture), before any of its data requests (capture refund.json, 2026-09-28: the configuration at record 76; analyse 95,
// analyse_overview 96, carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115,
// refund_direction/list 116 - all with date_type 21 and the same window; real_time_overview at 90 with date_type 20 and one day), and its page code builds every module's query from the picker's value:
// the picker is bizType shop_trade_refund_analysis_v2 with 近7天 as its default (transaction/static/js/async/shop_refund-analysis.4cee9838.js @292258, @292355) and `Y(deps)` (@13149) spreads the picker's
// date_value into date_type / begin_date / end_date for the modules - the direction table's module (J.rn_, @139682) is one of them. The picker ends its 近7天 window at the last day the platform has data for -
// usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass refund-direction` with no arguments
// answered [PLATFORM_ERROR] st 100008 :: 罗盘退款去向 page 1: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08,
// two days before the day). It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request, once for the whole table) and takes the window from it: the configuration's
// range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]),
// and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run
// before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker (data_type alone, with the two headers).
//
// Answer (seen 2026-09-28): data.module_data.refund_direction_table.compass_general_table_value with basic_meta, data (rows),
// meta and page_result { page_no, page_size, total }. A row's cell_info holds refund_destination_type (a text cell whose
// value_str is a CODE — "-1", "5", "3" in the capture; the page turns it into words with a lookup this project has not read,
// so no name is given), refund_ucnt (index_values { value, value_ratio, last_value, last_period_change, out_period_ratio }; unit 5
// = a count of users, value_ratio a fraction) and an operation button; a row may carry children, rows of the same shape (codes
// "1" and "2" under one row). THE TOTAL WAS 0 while the table held rows, so the read never trusts a total of 0 next to rows: it
// falls back to "a page shorter than page_size is the last", and the platform's own number is reported as platformTotal.
//
// Not seen: a table whose total matches its rows, more than one page, a code name.

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { APP_HEADERS, PROJECTION_NOTE, at, metricColumn, mismatch, moduleOf, tableListHelp, tablePaging, tableOf, textColumn, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this command belongs to (退款分析, /shop/refund-analysis): its configuration is read first, and the window follows from it (see "Date rule" above). The page's own request carried
 * data_type alone (no path) and the headers x-e2e-platform and Agw-Js-Conv. */
export const PICKER = Object.freeze({ biz: 'shop_trade_refund_analysis_v2', path: null, headers: APP_HEADERS });
const LABEL = '罗盘退款去向';

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-direction — 罗盘 退款分析: the 退款去向 table, refunding users by destination (read only)

${tableListHelp(10)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — all stages, sorted by refund_ucnt descending. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, no path - the page's own request carried data_type
alone, with x-e2e-platform and Agw-Js-Conv; one request, before page 1, alone, once for the whole table) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day
with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read
at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before page 1 — and the result's window
says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before page 1, with its own error: nothing falls back to
"yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/data_range_v2 --query '{"data_type":"${PICKER.biz}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read);
compass date-windows --biz ${PICKER.biz} shows the configuration too, but sends Agw-Js-Conv alone (the page's request also carried x-e2e-platform).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window, sort or filter has been seen for this endpoint, so none is offered; --page-size is at most 10 (the page's own) and a bare run is one request after the configuration, the page's first view. Each row: destination (the platform's CODE for the refund destination, as a string; no name is
given because the page's own lookup was not read), metrics.refund_ucnt (the number of refunding users, unit count; share = its
fraction of the total, lastValue / change / changeRatio for the comparison) and children[] (rows of the same shape, or null when
the row has none). The platform's page_result.total was 0 next to a non-empty table in the capture, so the read ignores a total
of 0 when rows are present and stops on a short page; total is then null and platformTotal shows the platform's number
(complete false: the request may not have reached the end; raise --max-pages or --limit).
An empty rows list with complete true is the platform's own empty table; a missing or malformed list, row id or total is an error
([SCHEMA_MISMATCH], exit 1), never an empty result.
${PROJECTION_NOTE}
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows and filters, code names, more than one page; other days than those runs; HTTP (the configuration read for this picker included).
`;

const directionId = (r) => at(r, 'cell_info.refund_destination_type.value.value_str');

function directionRow(r, what, top = true) {
    const info = r.cell_info;
    let children = null;
    if (top && r.children !== undefined) {
        if (!Array.isArray(r.children)) throw mismatch(what, '"children" is not a list');
        children = r.children.map((c, i) => {
            if (!c || typeof c !== 'object' || !c.cell_info || typeof c.cell_info !== 'object') throw mismatch(what, `children[${i}] has no cell_info`);
            return directionRow(c, what, false);
        });
    }
    return {
        destination: textColumn(info, 'refund_destination_type', what),
        metrics: { refund_ucnt: metricColumn(info, 'refund_ucnt', what) },
        ...(top ? { children } : {}),
    };
}

/** One page of the table: rows and the platform's total. Exported for tests. */
export function directionPage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'refund_direction_table', what), what, { id: directionId });
    return { list, total };
}

export const directionProjection = (what = LABEL) => (r) => directionRow(r, what);

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 10 });
    const t = await makeTransport(site, opts, ctx);
    let platformTotal;
    try {
        // the page's date picker reads its configuration first and the table waits for the window it gives: so does this command - one read, alone, before page 1, for the whole table
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const list = await readList({
            name: LABEL, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${LABEL} page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/trade/refund_analyse_v2/refund_direction/list',
                    query: {
                        refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', refund_stage_type: '-1',
                        page_size: String(pageSize), page_no: String(page), sort_field: 'refund_ucnt', is_asc: 'false',
                    },
                });
                const { list: rows, total } = directionPage(await readJson(t, site, request, { what }), what);
                if (platformTotal === undefined) platformTotal = total;
                // A total of 0 next to rows contradicts itself (seen 2026-09-28): it must not end the read.
                return { list: rows, total: total === 0 && rows.length > 0 ? null : total };
            },
            rowKey: directionId,
            project: opts.raw ? null : directionProjection(),
        });
        return {
            result: {
                site: site.id, command: 'refund-direction', window: windowResult(w),
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', refundStageType: -1, refundStageTypeName: 'All' },
                platformTotal: platformTotal ?? null, ...list,
            },
        };
    } finally {
        t.close();
    }
}
