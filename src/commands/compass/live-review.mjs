// `compass live-review`: one live account's 直播复盘 over the last 7 days — the overview cards, the five core figures against the excellent line, the abnormal-session counters, the
// trend of one index, the session table and the hot-selling product boards — 罗盘 直播 › 直播复盘 (page /shop/live-review; CP-04). Read only. Eight GETs the page makes for ONE account
// (--part picks one); live-common.mjs has the base query, the figures and the evidence grade of each reader.
//
//   overview  GET /compass_api/content_live/shop/live_review/account_overview     (carries x-e2e-platform and Agw-Js-Conv)   captured with data
//   cards     GET …/live_review/formula_info                                                                              captured with data (5 cards)
//   abnormal  GET …/live_review/abnormal_overview                                                                         captured with data (the room_info object was empty)
//   indexes   GET …/live_review/query_index                                                                               captured with data (6 index codes)
//   roi       GET …/live_review/roi_info                                                                                  captured with data
//   trend     GET …/live_review/live_trend     + index_code                                                               captured EMPTY (trends: [])
//   table     GET …/live_review/trend_analysis_table + index_selected "", sort_field "", is_asc false                     captured EMPTY (data_result: [])
//   products  GET …/live_review/product_board_v2                                                                          captured EMPTY (the three boards)
// (the seven but the first carry Agw-Js-Conv alone). The account is given with --author-id (from `compass live-accounts`). index_code: only watch_ucnt has been seen sent; the page's own
// list of index codes is the answer of query_index (watch_ucnt, pay_ucnt, pay_amt, live_duration, watch_ucnt_per_hour, pay_amt_per_hour), which it offers as the trend's choices: --index takes
// one of those, the default is the one seen.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 直播复盘 page (/shop/live-review) asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_live_review and path /shop/live-review before it asks the account list or any part (capture live-review.json, 2026-09-28: the configuration at record 77, account_list at 78, the eight parts at 92 …
// 109), and every part is asked with the picker's value: the page code (compass/content/static/js/async/shop_live_review.543fad5a.js) builds the picker with bizType "shop_live_review" (@3795; 近7天 is
// its default type, `Z.Uv.seven`), shows it only once its configuration is there, and puts what its onChange gives - date_type, begin_date, end_date, is_activity, p_date - into the page's common
// parameters, which every request carries (@4778; live-common.mjs has p_date). The page has ONE picker, so there is no choice between pickers. The picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; it needs --author-id, so the 02:38 sweep on 2026-10-10
// did not run it (exit 2); run at 03:18 the same night with an author id from live-accounts it was ACCEPTED (exit 0, 8 requests) with the window ending 2026-10-09 although the configurations read at 02:44
// said the last day with data was 2026-10-08 (the main window's follow-up) - accepted does not mean the page would have asked for that window (this account had no live session in the window on the
// capture, so several answers are empty). It now reads the configuration first and alone (picker-window.mjs, called by this command: one GET, the picker's own request, once for all the parts, also with
// --part) and sends the picker's 近7天 window: the configuration's range (data_range_map 21) when it sets both dates, else the 7 days ending its max_date; p_date is the epoch of the configuration's max_date,
// as the page sends it. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A
// configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before any part is asked, with its own error: nothing falls back to
// "yesterday" and nothing is retried; a usage error (a missing or malformed --author-id, an unknown --part or --index) is raised before anything is opened, so it never reads the configuration.
// SEEN LIVE, once: this command with the configuration read first, at 03:49 on 2026-10-10 (page transport, read only, with an author id taken from a saved output of live-accounts; the main window's live
// results of that night, cpw-live-findings.md, kept outside the repository): exit 0, 9 requests - the eight parts and the configuration read - the 近7天 window 2026-10-02 … 2026-10-08, ending the platform's
// last day with data. The platform accepted the picker's window, as it had accepted the clock's at 03:18.
// SEEN LIVE again, twice in the daytime: this command in the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10 (page transport, read only, the author id taken from that
// sweep's own outputs; docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09,
// which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration
// read first was made on 2026-10-10); what the answers held (the record holds the exit code, the window and the request count only), so the rows of the parts that were empty in the capture stay grade B; the HTTP form of
// the configuration read (over HTTP only the shop_product_list picker's configuration was read, at 02:56).
//
// Where an answer was EMPTY in the capture (the account had no live session in the window), the rows of that part are read the way the page's own code reads them (evidence grade B, never
// seen in an answer); the other five parts are read against answers that held data (grade A for the request and the answer).
//
// Not seen: any live session of the account (so no trend point, no table row, no board row), an account of another app, a data_range other than 0, a window other than 7 days. HTTP form: not yet checked.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { READ_HELP, READ_OPTIONS, oneOf } from './analysis-common.mjs';
import { windowQuery, windowResult } from './common.mjs';
import {
    APP_HEADERS, CONV_ONLY, LIVE_APP_ID, abnormalOf, cardsOf, epochOf, indexesOf, overviewOf, productsOf, roiOf, tableOf, trendOf,
} from './live-common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page these parts belong to (直播复盘, /shop/live-review): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'shop_live_review', path: '/shop/live-review' });
/** The words that lead the configuration's errors and the note: the command's, as the parts' own labels (罗盘直播复盘…) lead theirs. */
const WINDOW_LABEL = '罗盘直播复盘';
const BASE = '/compass_api/content_live/shop/live_review';
/** The parts, in the order the page asks for them. Own keys only. */
const PARTS = Object.freeze({
    overview: { path: `${BASE}/account_overview`, label: '罗盘直播复盘概览', headers: APP_HEADERS },
    cards: { path: `${BASE}/formula_info`, label: '罗盘直播复盘核心指标', headers: CONV_ONLY },
    abnormal: { path: `${BASE}/abnormal_overview`, label: '罗盘直播复盘异常场次', headers: CONV_ONLY },
    indexes: { path: `${BASE}/query_index`, label: '罗盘直播复盘指标列表', headers: CONV_ONLY },
    roi: { path: `${BASE}/roi_info`, label: '罗盘直播复盘ROI版本', headers: CONV_ONLY },
    trend: { path: `${BASE}/live_trend`, label: '罗盘直播复盘趋势', headers: CONV_ONLY },
    table: { path: `${BASE}/trend_analysis_table`, label: '罗盘直播复盘场次表', headers: CONV_ONLY },
    products: { path: `${BASE}/product_board_v2`, label: '罗盘直播复盘热卖商品榜', headers: CONV_ONLY },
});
/** The trend's index codes: the page's own list (the answer of query_index); watch_ucnt is the one seen sent. */
export const INDEX_CODES = Object.freeze({ watch_ucnt: true, pay_ucnt: true, pay_amt: true, live_duration: true, watch_ucnt_per_hour: true, pay_amt_per_hour: true });
export const DEFAULT_INDEX = 'watch_ucnt';

export const options = { part: { type: 'string' }, 'author-id': { type: 'string' }, index: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass live-review — 罗盘 直播复盘: one live account's last 7 days (read only)

  --author-id <id>     the live account (required; the authorId of \`dy compass live-accounts\`, digits)
  --part <p>           read only one of the eight GETs: overview | cards | abnormal | indexes | roi | trend | table | products (default: all eight, as the page asks)
  --index <code>       the trend's index — watch_ucnt (default, the one seen sent) | pay_ucnt | pay_amt | live_duration | watch_ucnt_per_hour | pay_amt_per_hour (the page's own list, the
                       answer of query_index; only watch_ucnt has been seen sent)
${READ_HELP}
Window: the page's own 近7天 (date_type 21): the 7 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any part, alone, once for all the
parts — also with --part) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data); p_date is
the epoch of the configuration's max_date, as the page sends it. The clock does not decide: found live at 03:18 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was accepted
(exit 0, 8 requests) although the platform's last day with data was 2026-10-08 (read at 02:44); accepted is not what the page would have asked for. When the window does not end yesterday (Beijing) one
note says so on stderr — [WINDOW_NOT_YESTERDAY], before the first part is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last day
with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before any
part is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
商品数据范围 data_range 0 (本店的商品), app_id 1128 (Douyin) — the only values seen sent, so none is offered. The account is yours to name; nothing else of it is asked. Every part is one GET and answers
for that one account.
Result (only the parts read): window, author, and
  overview  { author { appId, authorId, name, type, awemeId, level, industry }, indexes: [{ index, label, tip, value, change, total }] } — a figure is { value, unit, unitName }: unit is the platform's
            word (nan = no value → value null, number, price = fen, ratio = a fraction, time: the platform's number, never converted)
  cards     { cards: [{ index, label, tip, value, excellent, change, excellentCompared }] } — the five core figures (pay_amt, live_duration, avg_hour_live_show_cnt, watch_live_show_cnt_ratio, gpm)
            against the platform's excellent line
  abnormal  { days, flowFluctuateCount, flowLowCount, roiVersion, roomInfo (the platform's object; {} when no session is flagged) }
  indexes   { indexes: [{ code, name }] } — the codes --index takes
  roi       { roiVersion }
  trend     { index, unit { word, name }, points: [{ label, value, series, timestamp, name, problemRoom }] }
  table     { columns: [{ indicator, label }], groups: [{ group, label, indexes }], selected, rows: [{ roomId, title, cover, startTime, duration, metrics, diagnosis, operation }] }
  products  { boards: { pay_amt_board | gpm_board | new_pay_ucnt_board: { title, amount { key, unit, unitName }, rows: [{ productId, name, image, liveCount, amount }] } } }
An account with no live session in the window answers empty trend, table and boards; that is a result, not an error (an answer without the list itself is SCHEMA_MISMATCH). The rows of trend, table
and products were never seen in an answer: they are read as the page's own front-end code reads them (evidence grade B); the other five parts are read against answers that held data.
Seen live once (03:49 on 2026-10-10, page transport, read only): exit 0, 9 requests - the eight parts and the configuration read - with the picker's window, 近7天 2026-10-02 … 2026-10-08, ending the platform's
last day with data; the platform accepted the picker's window, as it had accepted the clock's at 03:18.
Seen live again, twice in the daytime (the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10; page transport, read only, the author id taken from that sweep's own outputs;
docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no
[WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, any live session's rows, other accounts, what the excellent line and the ROI version mean, other days than that run, the HTTP form (the configuration read included).
`;

/** The account: digits (the captured author_id is 14 digits); validated before anything is opened. */
function authorOption(v) {
    if (v === undefined) throw usageError('--author-id is required (the authorId of `dy compass live-accounts`)');
    if (typeof v !== 'string' || !/^[1-9]\d{0,31}$/.test(v)) throw usageError(`--author-id must be digits without a leading zero (got "${String(v).slice(0, 40)}")`);
    return v;
}

export async function run(opts, ctx) {
    const partName = oneOf(opts.part, PARTS, '--part');
    const authorId = authorOption(opts['author-id']);
    const index = oneOf(opts.index, INDEX_CODES, '--index') ?? DEFAULT_INDEX;
    const site = SITES.compass;
    const wanted = Object.keys(PARTS).filter((p) => partName === null || partName === p);
    const extras = { trend: { index_code: index }, table: { index_selected: '', sort_field: '', is_asc: 'false' } };
    const readers = {
        overview: (json, what) => overviewOf(json, what), cards: (json, what) => cardsOf(json, what), abnormal: (json, what) => abnormalOf(json, what), indexes: (json, what) => indexesOf(json, what),
        roi: (json, what) => roiOf(json, what), trend: (json, what) => trendOf(json, what, index), table: (json, what) => tableOf(json, what), products: (json, what) => productsOf(json, what),
    };
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and every part waits for the window it gives: so does this command - one read, alone, before the first part
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', WINDOW_LABEL);
        const q = windowQuery(w);
        // p_date is the picker configuration's own max_date (the page code, see live-common.mjs); the window's last day for a configuration that names none
        const base = {
            data_range: '0', date_type: q.date_type, begin_date: q.begin_date, end_date: q.end_date, is_activity: 'false', p_date: String(epochOf(w.latestDate ?? w.end)), app_id: LIVE_APP_ID, author_id: authorId,
        };
        const got = {};
        const raw = {};
        for (const name of wanted) {
            const part = PARTS[name];
            const json = await readJson(t, site, buildRequest({ site, path: part.path, query: { ...base, ...(extras[name] ?? {}) }, headers: part.headers }), { what: part.label });
            got[name] = readers[name](json, part.label);
            raw[name] = json;
        }
        return { result: { site: site.id, command: 'live-review', window: windowResult(w), authorId, ...(opts.raw ? { response: raw } : got) } };
    } finally {
        t.close();
    }
}
