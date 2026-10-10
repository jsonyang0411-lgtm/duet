// `compass refund`: the 罗盘 退款分析 page — refund by stage, and the refund-reason table — for a date window.
//
// Same requests the page (/shop/trade-analysis/refund-analysis) sends (captured 2026-09-28), the page's default
// window being 近7天 (date_type 21, the 7 days its date picker gives, see CHANGED below):
// - GET /compass_api/shop/trade/refund_analyse_v2/analyse → one card per refund stage (total_refund, saling_refund,
//   ship_refund, received_refund, received_return_refund, unknown_refund), each with refund_amt, refund_ucnt,
//   refund_cnt, refund_amt_rate (value, value_ratio = share of the total, out_period_ratio = 较上周期);
// - GET …/reason_compose_list → the reason table, paged by page_no / page_size, page_result.total;
// - GET …/code_map_name → names for the reason codes (refund_code_map_name, at the top level of the answer).
// Cells and units: see common.mjs.
//
// Window: --days 7 (21, the page's default), 1 (20) or 30 (23) are the page's quick options and take the dates the page's date picker gives (see "CHANGED" below);
// --date <day> reads one past day as 日 (date_type 2), the type that answered the home page's own numbers - the CALLER'S day, never the picker's.
//
// CHANGED 2026-10-10 - the window of --days is the page's date picker's, not the clock's. The 退款分析 page (/shop/refund-analysis) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type shop_trade_refund_analysis_v2 and NO path (and with the headers x-e2e-platform: compass
// and Agw-Js-Conv: str - the header NAMES of that request were checked in the capture), before any of its data requests (capture refund.json, 2026-09-28: the configuration at record 76; analyse 95,
// analyse_overview 96, carrier_index 97, compose_graphic 98, refund_direction/graphic 99, reason_compose_list 111, carrier_list 112, rank_list 113, product_rank_list 114, compose_list 115,
// refund_direction/list 116 - all with date_type 21 and the same window; real_time_overview at 90 with date_type 20 and one day), and its page code builds every module's query from the picker's value:
// the picker is bizType shop_trade_refund_analysis_v2 with 近7天 as its default (transaction/static/js/async/shop_refund-analysis.4cee9838.js @292258, @292355) and `Y(deps)` (@13149) spreads the picker's
// date_value into date_type / begin_date / end_date for the modules - analyse (J.WQ1, @278617: the module asks nothing until
// the picker has a value) and the reason table (J.Pnc, @341546) are two of them; code_map_name carries no dates. The picker ends its 近1天 / 近7天 / 近30天 window at the last day the platform has data for -
// usually yesterday, in the early hours the day before. This command used to send the days ending yesterday by the clock; at 02:38 on 2026-10-10 that was answered st 101002 「框架数据查询异常」
// (`dy compass refund` with no arguments: `[PLATFORM_ERROR] st 101002 :: 退款分析 analyse: st <digits> — 框架数据查询异常`; found live, read only, in the main window's sweep of the 107 罗盘 read commands; the
// configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). Probed at 03:14 the same night (page transport, --max-pages 1): --date 2026-10-08, a day the platform has
// data for, exit 0; --date 2026-10-09 (yesterday: no data yet) and --days 1 (the clock's yesterday) the same st 101002 - so this endpoint answers a day without data with 101002, not 100008, and its night failure
// in the sweep IS the missing day. It now reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request, once for the whole run - analyse, the names and every
// page of the reason table carry the same window) and takes the window from it: the configuration's range for the type (data_range_map 20 / 21 / 23) when it sets both dates, else the 1 / 7 / 30 days ending its
// max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot
// be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before analyse is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// --date is untouched: the caller named the day, no configuration is read for it, and the platform's answer for a day it has no data for yet is returned as it is. SEEN LIVE: `compass refund` with no arguments (the default --days 7) and the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, 4 requests, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on these endpoints, which had answered the clock's window with st 101002 at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: --days 1 and --days 30 with the configuration read first; --date with this code (the old command's --date answers of 03:14 were seen); other days (every run with the configuration
// read first was made on 2026-10-10); the HTTP form of the configuration read for this picker (data_type alone, with the two headers).

import { DyError, usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions, beijingDate, dateOption } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { APP_HEADERS, cell, cellNumber, pickerFields, todayOf } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

const STAGES = ['total_refund', 'saling_refund', 'ship_refund', 'received_refund', 'received_return_refund', 'unknown_refund'];
const STAGE_METRICS = ['refund_amt', 'refund_ucnt', 'refund_cnt', 'refund_amt_rate'];
const DAYS = { 1: '20', 7: '21', 30: '23' };
/** --days → the window kind the date picker is asked for (picker-window.mjs): 近1天 / 近7天 / 近30天. */
const KIND_OF_DAYS = { 1: 'yesterday', 7: 'last7', 30: 'last30' };

/** The date picker of the page this command belongs to (退款分析, /shop/refund-analysis): its configuration is read first for --days, and the window follows from it (see "CHANGED" above). The page's own
 * request carried data_type alone (no path) and the headers x-e2e-platform and Agw-Js-Conv. */
export const PICKER = Object.freeze({ biz: 'shop_trade_refund_analysis_v2', path: null, headers: APP_HEADERS });
const LABEL = '退款分析';

export const options = {
    ...LIST_OPTIONS, days: { type: 'string' }, date: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass refund — 罗盘 退款分析: refund by stage and the refund-reason table (read only)

  --days <n>           1 | 7 | 30: the page's 近N天 — the window its date picker gives, ending the last day with data (default 7, as the page)
  --date <date>        one past day, YYYY-MM-DD (instead of --days): the caller's own day, the page's date configuration is not read for it
${LIST_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Each metric: value with its unit (fen = 分; ratio = a fraction; count; none = no value, the page shows "-"),
share = the stage's share of the total, changeRatio = 较上周期. --page-size and --limit apply to the reason table.
Window: --days 1 | 7 | 30 (default 7) take the page's 近1天 / 近7天 / 近30天 from the page's date picker, as the page does: the command reads the picker's date configuration first (GET
/compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, no path - the page's own request carried data_type alone, with x-e2e-platform and Agw-Js-Conv; one request, before analyse, alone, once for the
whole run) and takes the configuration's own range for the type (data_range_map 20 / 21 / 23: min_date … max_date) when it sets both (not 0), otherwise the 1 / 7 / 30 days ending its max_date (the last day with
data: usually yesterday, in the early hours the day before). The clock does not decide: found live at 02:38 on 2026-10-10 the days ending yesterday (2026-10-09) were answered st 101002 「框架数据查询异常」, and
at 03:14 the same night so was --days 1 while --date 2026-10-08, a day the platform had data for, was answered. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before analyse is asked — and the result's window says it too: { begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) };
dateType says the page's type. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before analyse, with its own error: nothing falls back to
"yesterday" and nothing is retried. --date <day> is the caller's own day (date_type 2, 日): the configuration is not read for it, the window stays { begin, end }, and the platform's answer for a day it has no
data for yet (st 101002 for yesterday in the early hours) is returned as it is.
dy api --site compass --path /compass_api/config_center/data_range_v2 --query '{"data_type":"${PICKER.biz}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read);
compass date-windows --biz ${PICKER.biz} shows the configuration too, but sends Agw-Js-Conv alone (the page's request also carried x-e2e-platform).
Seen live (page transport, read only): compass refund with no arguments (the default --days 7) and the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, 4 requests, the window 2026-10-02 … 2026-10-08
(the 7 days ending 2026-10-08, the platform's last day with data), accepted on these endpoints; the old command had answered st 101002 at 02:38, and at 03:14 for --days 1 (the clock's yesterday).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: --days 1 and --days 30 with the configuration read first; --date with this code (the old command's --date answers of 03:14 were seen); other days than those runs; HTTP (the configuration read for this picker included).
`;

export function refundWindow(opts, today = beijingDate(0)) {
    const yesterday = beijingDate(-1, Date.parse(`${today}T12:00:00+08:00`));
    if (opts.date !== undefined) {
        if (opts.days !== undefined) throw usageError('give --days or --date, not both');
        const d = dateOption(opts, 'date');
        if (d >= today) throw usageError(`--date must be a past day (today is ${today}, Beijing time)`);
        return { dateType: '2', begin: d, end: d };
    }
    const days = opts.days ?? '7';
    if (!(days in DAYS)) throw usageError('--days must be 1, 7 or 30');
    const begin = beijingDate(-(Number(days) - 1), Date.parse(`${yesterday}T12:00:00+08:00`));
    return { dateType: DAYS[days], begin, end: yesterday };
}

/**
 * What --days / --date ask for, checked before anything is opened (a usage error reads nothing, not even the configuration): { fixed: {dateType '2', begin, end} } for --date, the caller's own day, or
 * { kind } - the window kind the date picker is asked for - for --days. The checks are refundWindow's. `today` is the Beijing day the checks use (a test's clock, ctx.now).
 */
export function refundAsk(opts, today = beijingDate(0)) {
    const w = refundWindow(opts, today);
    if (opts.date !== undefined) return { fixed: w };
    return { kind: KIND_OF_DAYS[opts.days ?? '7'] };
}

function windowQuery(w) {
    return {
        refund_time_type: '0', date_type: w.dateType,
        end_date: `${w.end.replace(/-/g, '/')} 00:00:00`, begin_date: `${w.begin.replace(/-/g, '/')} 00:00:00`,
        activity_id: '', is_activity: 'false',
    };
}

function metric(iv) {
    return { ...cell(iv?.value), share: cellNumber(iv?.value_ratio), changeRatio: cellNumber(iv?.out_period_ratio) };
}

/** Stage rows from the analyse answer; a stage the answer does not carry is listed in `missing`. */
export function stageRows(json) {
    const what = 'refund analyse';
    const modules = objectField(objectField(json, 'data', what), 'module_data', what);
    const missing = [];
    const rows = [];
    for (const stage of STAGES) {
        const card = modules[stage]?.compass_general_multi_index_card_value;
        const values = Array.isArray(card?.data) ? card.data[0] : undefined;
        if (!values || typeof values !== 'object') {
            missing.push(stage);
            continue;
        }
        rows.push({
            stage,
            name: cell(values.refund_stage_name?.index_value?.value).value,
            ...Object.fromEntries(STAGE_METRICS.map((m) => [m, metric(values[m]?.index_value)])),
        });
    }
    if (rows.length === 0) throw new DyError('SCHEMA_MISMATCH', `${what}: none of the refund stage cards (${STAGES.join(', ')}) is in the answer`);
    return { rows, missing };
}

/** One page of the reason table: rows and the table's total. */
export function reasonPage(json, what) {
    const table = objectField(objectField(objectField(objectField(json, 'data', what), 'module_data', what),
        'refund_reason_detail_table', what), 'compass_general_table_value', what);
    return { list: rowsField(table, 'data', what), total: totalField(objectField(table, 'page_result', what), 'total', what) };
}

export function reasonRow(r, names = {}) {
    const c = r.cell_info ?? {};
    const code = cell(c.refund_reason?.value).value;
    return {
        reason: code,
        reasonName: (code && names[code]) || null,
        refund_amt_rate: metric(c.refund_amt_rate?.index_values),
        refund_amt: metric(c.refund_amt?.index_values),
        refund_cnt: metric(c.refund_cnt?.index_values),
        subReasons: Array.isArray(r.children) ? r.children.length : null,
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const ask = refundAsk(opts, todayOf(ctx));
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    const base = '/compass_api/shop/trade/refund_analyse_v2';
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and its modules wait for the window it gives: so does this command for --days - one read, alone, before analyse, for the whole run;
        // --date is the caller's own day and reads nothing
        const w = ask.fixed ?? await pickerWindow(t, site, ctx, PICKER, ask.kind, LABEL);
        const analyse = await readJson(t, site, buildRequest({
            site, path: `${base}/analyse`,
            query: { ...windowQuery(w), refund_stage_type: '-1', content_type: '0', sale_type: '0', sort_field: '', is_asc: 'false', page_no: '1', page_size: '1' },
        }), { what: '退款分析 analyse' });
        const names = await readJson(t, site, buildRequest({ site, path: `${base}/code_map_name` }), { what: '退款原因名称' });
        const nameMap = names.refund_code_map_name && typeof names.refund_code_map_name === 'object' ? names.refund_code_map_name : {};
        const reasons = await readList({
            name: '退款原因', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `退款原因 page ${page}`;
                const request = buildRequest({
                    site, path: `${base}/reason_compose_list`,
                    query: {
                        ...windowQuery(w), sale_type: '0', page_no: String(page), page_size: String(pageSize), content_type: '0',
                        search_reason_type: '1', refund_stage_type: '-1', index_selected: 'refund_amt_rate,refund_amt,refund_cnt',
                        sort_field: '', is_asc: 'false', needShowV1ExtraCol: 'true',
                    },
                });
                return reasonPage(await readJson(t, site, request, { what }), what);
            },
            project: opts.raw ? null : (r) => reasonRow(r, nameMap),
        });
        const stages = opts.raw ? { rows: analyse, missing: [] } : stageRows(analyse);
        return {
            result: {
                site: site.id, command: 'refund', dateType: w.dateType, window: { begin: w.begin, end: w.end, ...pickerFields(w) },
                ...(stages.missing.length ? { missingStages: stages.missing } : {}),
                stages: stages.rows, reasons,
            },
        };
    } finally {
        t.close();
    }
}
