// `compass video-after-watch-counts`: how many of the shop's videos sit in each 看后搜 configuration status — the counters of the tabs above the list on 罗盘 内容 › 短视频 › 看后搜 (page
// /shop/video/self; CP-05 / CP-08). Read only.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/dd_search/after_watch/video_cnt_v2 — date_type 20 (近1天), begin_date and end_date both the same day (yesterday, in
// the capture; "YYYY/MM/DD 00:00:00"), activity_id "", in that order; header Agw-Js-Conv: str alone.
//
// Answer contract (seen 2026-09-28, one capture): { st: 0, msg: "", video_cnt: { "0" … "6": whole numbers } } — no `data` object: the counts sit beside st. The keys are the page's audit_status codes
// (0 全部, 1 待优化, 2 已优化, 3 审核中, 4 审核不通过, 5 权益失效, 6 待配置: the page's 配置状态 options, compass/search/static/js/async/3028.7ff4885b.js). Inside the capture key 0 equalled the sum of the
// other six (not asserted: only that no status count exceeds key 0 is). The list on the same page (video-after-watch) uses a different window (7 days, videos published in 60), so its total is
// not comparable with these counts (in the capture it equalled none of them).
//
//
// WHERE THE WINDOW COMES FROM (CHANGED 2026-10-10) - NOT A DATE PICKER. This block does not ask a date picker's configuration (data_range_v2) for the counters. It asks GET
// /compass_api/shop/mall/dd_search/after_watch/permission_v2 with item_type 1 and sends the answer's data.date_info - { date_type, begin_date, end_date, activity_id } - to video_cnt_v2 unchanged
// (page code, read 2026-10-10 from the local bundle store: search/static/js/async/3028.7ff4885b.js @7569 - 8500: the permission read for item_type 1 -> D, then the counters' request with
// date_type D.date_info.date_type, begin_date / end_date written from D.date_info.begin_date / end_date by TimeTools.getParamsFormatTime, activity_id ""; the request is made only when date_info is there).
// The capture video-self.json (2026-09-28) agrees: record 182 is the permission read (query keys item_type alone, item_type 1), its date_info was date_type 20 with begin_date and end_date the same
// epoch second as TEXT (the start of 2026-09-27 in Beijing: gateway integers come as text under Agw-Js-Conv: str), and record 197 is the counters, date_type 20, 2026/09/27 00:00:00 for both dates - exactly
// that date_info. (The second permission read in the capture, item_type 2, answered date_type 21 over the 7 days of the list next to it, video-after-watch; that command takes its
// window from its date picker, whose DEFAULT TYPE is this answer's date_type, and not from this date_info: search/static/js/async/3984.9fbc6309.js module 68470, defaultAnchor.) The headers of the permission read are
// the capture's: records 182 (item_type 1) and 183 (item_type 2) of video-self.json carry Agw-Js-Conv: str and no x-e2e-platform (header names and one boolean each were read), exactly what this command sends - and so
// does the counters' own record, 197.
// This command used to send yesterday by the clock; at 02:38 on 2026-10-10 `dy compass video-after-watch-counts` with no arguments answered [PLATFORM_ERROR] st 100008 罗盘短视频看后搜数量: 日期校验失败 (found
// live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations of the date pickers read at 02:44 said their last day with data was 2026-10-08, two days before the day; this block
// has no such picker, and what its permission answer's date_info said at that hour was not read). It now reads the permission answer first and alone (one GET) and asks the counters with its date_info as the
// page does: date_type as given, both dates as the Beijing days of the epoch seconds. The reader refuses what the page would not send - no date_info (the page then asks for no counters), a date_type that is
// not a whole number, a date that is not digits, 0 or not the start of a Beijing day (how the page formats such a value is not known), a range that ends before it starts - with SCHEMA_MISMATCH before the
// counters are asked. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too: latestDate is null (this source names no
// last day with data), endsYesterday, from "permission_v2 date_info (item_type 1)". A permission read that fails (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run
// before the counters, with its own error; nothing falls back to "yesterday" and nothing is retried. SEEN LIVE (page transport, read only, default arguments; the main window's runs of that night, kept outside the repository):
// at 03:49 on 2026-10-10 a build that still asked yesterday by the clock was refused again, st 100008; at 04:07 this command, with the permission read first, ANSWERED - exit 0. The window its date_info gave in that
// run is not recorded in the notes this branch was given.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the permission answer's
// date_info gave the one day 2026-10-09 … 2026-10-09, which ends yesterday, and the command exited 0 with no [WINDOW_NOT_YESTERDAY] note. The sweeps of 05:22, 07:47 and 09:14 had date_info at
// the one day 2026-10-08 … 2026-10-08, with the note.
// NOT SEEN: what date_info says on other days than 2026-10-10 (every run with the permission answer read first was made on 2026-10-10); date_info for an account without the block; the HTTP form (the permission read included).
//
// Not seen: a status missing from the counts, a count for another status, a window other than a one-day 近1天. HTTP form: not yet checked.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { CONV_HEADERS, READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needObject } from './analysis-common.mjs';
import { windowQuery, windowResult, yesterdayOf } from './common.mjs';
import { DATE_TYPES, day } from './date-windows.mjs';
import { nameOf } from './market-common.mjs';
import { AUDIT_STATUS } from './video-after-watch.mjs';

export const PATH = '/compass_api/shop/mall/dd_search/after_watch/video_cnt_v2';
/** Where the block takes its window from: the permission read for item_type 1 (data.date_info) - not a date picker's configuration. */
export const WINDOW_PATH = '/compass_api/shop/mall/dd_search/after_watch/permission_v2';
const WHAT = '罗盘短视频看后搜数量';
const WINDOW_WHAT = `${WHAT} window (after_watch/permission_v2)`;
const FROM = 'permission_v2 date_info (item_type 1)';
const CODES = Object.freeze(['0', '1', '2', '3', '4', '5', '6']);

export const options = { ...READ_OPTIONS };

export const help = `dy compass video-after-watch-counts — 罗盘 短视频 看后搜: the number of videos in each configuration status (read only)

${READ_HELP}
Window: the platform's own, as the page takes it — not a date picker's and not the clock's. The command first reads GET ${WINDOW_PATH}?item_type=1 (one request, alone, before any other) and asks the
counters with its data.date_info as it stands: date_type (20 近1天 in the capture: both dates one day) and its begin and end (epoch seconds, read as Beijing days). Found live at 02:38 on 2026-10-10 (the
date pickers' last day with data was 2026-10-08): this command, which then sent yesterday by the clock (2026-10-09), was refused — st 100008 「日期校验失败」; what date_info said at that hour was not read. Seen live (page transport, read only, default arguments): at 03:49 on 2026-10-10 a build that still asked yesterday by the clock was refused again, st 100008; at 04:07 this command, with the permission read first, answered — exit 0; the window its date_info gave in that run is not recorded here. When the
window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the counters are asked — and the result's window says it too: { dateType, dateTypeName, begin, end, latestDate
(null: this source names none), endsYesterday, from }. A permission read that fails or gives no usable date_info (missing, a date that is not the start of a Beijing day, a range that ends before it starts …)
ends the run before the counters, with its own error: nothing falls back to "yesterday" and nothing is retried. It counts videos; nothing is configured or changed.
Result: window and counts — [{ code (the platform's audit_status code, 0..6), name (the page's 配置状态 name: 全部, 待优化, 已优化, 审核中, 审核不通过, 权益失效, 待配置), count }] in code order;
code 0 is the page's 全部. In the capture code 0 equalled the sum of the other six (not asserted here: only that no status count is above the 全部 count is). The counts use a different
window from the list (video-after-watch), so the list's total is not comparable with them.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the permission
answer's date_info gave the one day 2026-10-09 … 2026-10-09, which ends yesterday; exit 0 and no [WINDOW_NOT_YESTERDAY] note. The sweeps of 05:22, 07:47 and 09:14 had date_info at
the one day 2026-10-08 … 2026-10-08, with the note.
Not verified: the page's display, a status missing from the answer, other windows, what date_info says on other days than 2026-10-10 (and what it said at 04:07: not recorded here), the HTTP form (the permission read included).
`;

/** The answer, checked: { counts }. The seven keys are required, each a whole number of 0 or more, none above key 0. Exported for tests. */
export function countsOf(json, what = WHAT) {
    const c = json?.video_cnt;
    if (!isObject(c)) throw mismatch(what, `"video_cnt" is ${c === undefined ? 'missing' : 'not an object'}`);
    for (const k of Object.keys(c)) if (!CODES.includes(k)) throw mismatch(what, `"video_cnt" has an unknown status key ${JSON.stringify(k.slice(0, 20))}`);
    const counts = CODES.map((code) => {
        const n = c[code];
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw mismatch(what, `"video_cnt.${code}" is ${n === undefined ? 'missing' : 'not a whole number of 0 or more'}`);
        return { code: Number(code), name: nameOf(AUDIT_STATUS, Number(code)), count: n };
    });
    const total = counts[0].count;
    for (const x of counts.slice(1)) if (x.count > total) throw mismatch(what, `"video_cnt.${x.code}" (${x.count}) is above the 全部 count (${total})`);
    return { counts };
}

/** A date_info date: epoch seconds as text (or a whole number), the start of a Beijing day, as that day. Anything else is a changed answer: how the page would format it is not known. */
function infoDay(v, name) {
    const n = typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : (typeof v === 'number' && Number.isSafeInteger(v) ? v : NaN);
    if (!Number.isSafeInteger(n) || n <= 0) throw mismatch(WINDOW_WHAT, `"date_info.${name}" is ${v === undefined ? 'missing' : 'not a count of seconds'}`);
    if ((n + 8 * 3600) % 86400 !== 0) throw mismatch(WINDOW_WHAT, `"date_info.${name}" is not the start of a Beijing day`);
    return day(n, WINDOW_WHAT, name);
}

/**
 * The window of the permission answer, as the page asks the counters with it: data.date_info { date_type (a whole number), begin_date, end_date }. Resolves { dateType (text, the query's form),
 * dateTypeName (the page's name for the type, null for one it does not name), begin, end } (Beijing days). Exported for tests.
 */
export function countsWindow(json, what = WINDOW_WHAT) {
    const data = needObject(json, 'data', what);
    const info = needObject(data, 'date_info', what);
    const dateType = needInteger(info, 'date_type', what);
    const begin = infoDay(info.begin_date, 'begin_date');
    const end = infoDay(info.end_date, 'end_date');
    if (begin > end) throw mismatch(what, `the range starts (${begin}) after it ends (${end})`);
    return { dateType: String(dateType), dateTypeName: Object.hasOwn(DATE_TYPES, dateType) ? DATE_TYPES[dateType][1] : null, begin, end };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the platform's own window first and alone, then the counters: this block asks no date picker (see the header)
        const permission = await readJson(t, site, buildRequest({ site, path: WINDOW_PATH, query: { item_type: '1' }, headers: CONV_HEADERS }), { what: WINDOW_WHAT });
        const given = countsWindow(permission);
        const yesterday = yesterdayOf(ctx);
        const w = { ...given, latestDate: null, from: FROM, endsYesterday: given.end === yesterday };
        if (!w.endsYesterday) {
            ctx?.note?.(`[WINDOW_NOT_YESTERDAY] ${WHAT}: the platform's own window for these counters (after_watch/permission_v2, item_type 1, data.date_info) is the ${w.dateTypeName ?? `date type ${w.dateType}`} window ${w.begin} … ${w.end} — it does not end yesterday (${yesterday})`);
        }
        const q = windowQuery(w);
        const request = buildRequest({ site, path: PATH, query: { date_type: q.date_type, begin_date: q.begin_date, end_date: q.end_date, activity_id: '' }, headers: CONV_HEADERS });
        const json = await readJson(t, site, request, { what: WHAT });
        const shaped = countsOf(json);
        return { result: { site: site.id, command: 'video-after-watch-counts', window: windowResult(w), ...(opts.raw ? { response: json } : shaped) } };
    } finally {
        t.close();
    }
}
