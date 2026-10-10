// `compass video-after-watch`: the shop's videos that are waiting for the 看后搜 (search-after-watch) configuration, with their viewing and sales figures of the last 7 days — 罗盘 内容 ›
// 短视频 › 看后搜 (page /shop/video/self; CP-05 / CP-08). Read only. The page offers to configure or optimise each video; this command lists the videos and their figures and changes nothing.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/dd_search/after_watch/author_video_list, query in this order:
//   audit_status 6, content_type -1, video_date_info (a JSON TEXT: { "date_type": 999, "begin_date": "YYYY-MM-DD 00:00:00" (59 days before the end), "end_date": "YYYY-MM-DD 00:00:00" (yesterday by the clock),
//   "activity_id": "" }), page_no, page_size 5, date_type 21, end_date / begin_date ("YYYY/MM/DD 00:00:00": the page's 近7天 window — the window of the figures), activity_id "",
//   is_activity false, source 0, video_publish_date (= video_date_info.begin_date), sort_field "", is_asc false, scene_type 1. Header Agw-Js-Conv: str alone.
// The page's own code (compass/search/static/js/async/3028.7ff4885b.js, read 2026-09-29): video_date_info is the 发布时间 filter whose default is 近60天 (quick ranges 近1天 / 近7天 / 近30天 / 近60天),
// mapQueryParams sets video_publish_date to its begin_date and scene_type to 1, and the filters are 配置状态 (audit_status: 0 全部, 1 待优化, 2 已优化, 3 审核中, 4 审核不通过, 5 权益失效, 6 待配置),
// 发布来源, 内容ID and the content type (content_type: -1 全部, 0 短视频, 1 图文). Only audit_status 6 (待配置) and content_type -1 have been seen SENT, so no filter is offered: the list is the
// page's first view, the videos still to be configured. The other values are named by the page's code and are not offered until they have been seen on the wire.
//
// Answer contract (seen 2026-09-28, page 1 holding 5 of 97 rows): { st: 0, msg: "", data: { module_data: { info_list: { compass_general_table_value: { basic_meta, data: [{ cell_info }…],
//   data_key_list (33 names), extra: { can_opt, star_1, star_4, star_tip_show, star_total } (texts), meta: [], page_result: { page_no, page_size, total } }, data_type } } } }. A row's cells: video
//   (cell_type 52, video: { video_id, video_title, publish_time, duration, video_status, is_ecom, author, … }), author (55), graphic (53), seven figures as metric cells (watch_cnt, prod_show_ucnt,
//   pay_ucnt, pay_amt, all_prod_show_ucnt, prod_show_ucnt_rate, pay_show_rate), four code cells kept as numbers (audit_status, source, content_type, can_opt), and cells this command does not
//   project because their meaning is not established (the estimates and optimisation texts, hover texts, the recommended / related products and queries, the tracing data): --raw keeps them.
//   Every captured row said audit_status 6 (the filter's value); the row's content_type and can_opt codes are passed on as numbers.
//   A video can have NO title (the main window's live read of 2026-10-10, key names only: in one row of page 1 the video object held author, duration, is_ecom, play_url, publish_time, qr_code, video_cover,
//   video_id and video_status - and no video_title; every row of the 2026-09-28 capture had one): the title is optional in this list, null when the key is absent (video-common.mjs videoOf, `titleOptional`); a title
//   that is there must be text, and every other field of the video is required as before.
//
//
// THE TWO WINDOWS (CHANGED 2026-10-10). The figures' window is the page's date picker's, not the clock's. The 看后搜 block of the 账号分析 page (/shop/video/self) asks GET /compass_api/config_center/data_range_v2 with
// data_type doudian_search_after_watch_author_video and NO path before it asks this request (capture video-self.json, 2026-09-28: the configuration at record 195 - its query keys were data_type alone -, the list at
// 261; the block's counters, video-after-watch-counts, at 197), and the picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. Page code
// (read 2026-10-10 from the local bundle store): the block is the "search-operation" micro-app (search/static/js/async/3028.7ff4885b.js @19813: a form whose date_value item is the date picker with
// bizType "doudian_search_after_watch_author_video"; the list request takes date_type / begin_date / end_date from that item); the picker component (module 68470, search/static/js/async/3984.9fbc6309.js @276175)
// asks the configuration with { data_type: bizType } and nothing else - which is why the captured request has no path - and for 近1天 / 近7天 / 近30天 takes the configuration's own range for the type when
// it sets both dates, otherwise the days ending its max_date (the function L there; the same rule as every other 罗盘 picker, date-windows.mjs quickWindowOf). The default type of the picker is the date_info.date_type
// of the permission answer (GET .../after_watch/permission_v2?item_type=2: 21 in the capture; the page's fallback when that read fails is 21 too), so 近7天 is what the capture shows, not a constant of the page.
// The 发布时间 window (video_date_info, video_publish_date) is NOT the picker's: it is another control, the range picker "近60天", and the page builds that range from the clock - dayjs() minus 60 days … dayjs()
// minus 1 day (search/static/js/async/5564.e8052eb7.js, module 71040: the map from "近60天" to the range, and k() which writes it as { date_type 999, begin_date, end_date, activity_id } with "YYYY-MM-DD 00:00:00") - so
// this command keeps sending the 60 days ending yesterday BY THE CLOCK whatever the figures' window is, and its result's publishWindow says which days those were.
// At 02:38 on 2026-10-10 `dy compass video-after-watch` with no arguments, which sent both windows from the clock (figures 2026-10-03 … 2026-10-09), answered [PLATFORM_ERROR] st 621100601 罗盘短视频看后搜列表 page 1:
// 参数校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the
// configuration first and alone (picker-window.mjs, through runList's
// spec.picker: one GET, the picker's own request) and takes the figures' window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the
// window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform
// error, a verification wall 76, a login that is gone 77, another shape) ends the run before the list is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, with the
// configuration read first (page transport, read only, default arguments; the main window's runs of that night, kept outside the repository): at 03:49 on 2026-10-10, and again at 04:07, page 1 was ANSWERED (st 0) with
// the figures' window from the picker and the 发布时间 window the page builds from the clock, ending 2026-10-09 - the same 发布时间 window as at 02:38, so only the figures' window had changed, and a 发布时间 window ending
// yesterday was accepted with it - and the command then refused a video without video_title ([SCHEMA_MISMATCH] 罗盘短视频看后搜列表 video: "video_title" is missing). A video without a title is read with the title null now.
// SEEN LIVE, the reading since the change: in the sweeps of the 罗盘 read commands that began at 05:22, at 07:47, at 09:14 and at 15:34 on 2026-10-10 (page transport, read only, default arguments;
// docs/VALIDATION.md sections 48, 49, 50 and 51; key names, nulls and counts only), exit 0 each time: page 1 returned 5 rows, one of them with title null - a video without a title, read with the title null.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: pages after the first; the rows against the page's display; other days than those runs; the HTTP form (the configuration read included).
//
// Not seen: a page after the first, an empty list, any other audit_status or content type, a row with a status other than 6. HTTP form: not yet checked.

import {
    CONV_HEADERS, LIST_OPTIONS, READ_HELP, READ_OPTIONS, beijingDate, entityCol, listHelp, metricCol, mismatch, needId, runList, tableIn,
} from './analysis-common.mjs';
import { windowQuery, yesterdayOf } from './common.mjs';
import { nameOf } from './market-common.mjs';
import { pickerWindowHelp, videoOf } from './video-common.mjs';

export const PATH = '/compass_api/shop/mall/dd_search/after_watch/author_video_list';
/** The date picker of the 看后搜 block (search-operation micro-app): data_type alone, the page's request carries no path (see the header). Used for the figures' window only. */
export const PICKER = Object.freeze({ biz: 'doudian_search_after_watch_author_video', path: null });
export const PAGE_SIZE = 5;
/** The days of the 发布时间 filter the page starts with (近60天: the 60 days ending yesterday by the clock - the page builds that range from dayjs(), not from the date picker). */
export const PUBLISH_DAYS = 60;
export const METRICS = Object.freeze(['watch_cnt', 'prod_show_ucnt', 'pay_ucnt', 'pay_amt', 'all_prod_show_ucnt', 'prod_show_ucnt_rate', 'pay_show_rate']);
/** The page's 配置状态 options (audit_status) and content types (content_type), by code — from its own code (see the header). */
export const AUDIT_STATUS = Object.freeze({ 0: '全部', 1: '待优化', 2: '已优化', 3: '审核中', 4: '审核不通过', 5: '权益失效', 6: '待配置' });
export const CONTENT_TYPES = Object.freeze({ '-1': '全部', 0: '短视频', 1: '图文' });
const WHAT = '罗盘短视频看后搜列表';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass video-after-watch — 罗盘 短视频 看后搜: the shop's videos still to be configured for search-after-watch, with their figures, last 7 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
${pickerWindowHelp(PICKER, 'Found live at 02:38 on 2026-10-10 (the platform\'s last day with data was 2026-10-08): this command, which then sent the clock\'s windows (figures ending 2026-10-09), answered st 621100601 「参数校验失败」. Seen live with the configuration read first (page transport, read only, default arguments): at 03:49 on 2026-10-10, and again at 04:07, page 1 was answered (st 0) with the figures\' window from the picker and the 发布时间 window the page builds from the clock, ending 2026-10-09 - the same 发布时间 window as at 02:38, so only the figures\' window had changed - and the command refused a video without video_title; that video is read with the title null now.',
    `These are the FIGURES' window. The videos are the ones published in the page's default 发布时间 window 近60天 - the 60 days ending yesterday BY THE CLOCK (the page builds that range from dayjs(), not from the date picker, so it does not move with the figures' window; the result's publishWindow says which days), in the page's first view — 配置状态 待配置 (audit_status 6), all content types (content_type -1), every publish source. Only these values have been seen sent, so no filter is
offered; the page's other 配置状态 tabs (全部, 待优化, 已优化, 审核中, 审核不通过, 权益失效) and content types (短视频, 图文) are named by its code and not offered until seen sent. Nothing is configured
or optimised by this command.`)}
Each row: video { videoId, title (the platform's text; null when the video has none - the platform answered a video without a title, 2026-10-10), publishTime (Beijing time; also publishTimestamp), duration (the platform's number), status / statusName, isEcom, author { authorId, name, shortId, fansCnt } },
metrics — { value, unit, unitCode, lastValue, changeRatio, share, benchmark } for watch_cnt, prod_show_ucnt, pay_ucnt, pay_amt (fen = 分), all_prod_show_ucnt, prod_show_ucnt_rate, pay_show_rate
(what the rates are the ratio of is the page's; not established here) — and auditStatus { code, name }, contentType { code, name }, source and canOptimize (the platform's codes; the names are the page's
filter names, not compared with the row values). The estimates, optimisation texts and recommended products are not projected (--raw). total is the platform's own count.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Seen live, the reading since the change: in the sweeps of the 罗盘 read commands that began at 05:22, at 07:47, at 09:14 and at 15:34 on 2026-10-10 (page transport, read only, default arguments;
docs/VALIDATION.md sections 48, 49, 50 and 51; key names, nulls and counts only), exit 0 each time: page 1 returned 5 rows, one of them with title null - a video without a title, read
with the title null.
Not verified: the page's display, pages after the first, an empty list, other filters, what source and canOptimize mean, other days than those runs, the HTTP form (the configuration read included).
`;

const idOfRow = (row) => row?.cell_info?.video?.video?.video_id;

/** One page, checked against the contract above. Exported for tests. */
export function afterWatchPage(json, what = WHAT) {
    return tableIn(json, 'info_list', what, { id: idOfRow, idName: 'video id', columns: [...METRICS, 'audit_status', 'source', 'content_type', 'can_opt'], paged: true });
}

/** A code kept in a metric-shaped cell: { code, name } with the page's name or null. The value must be a whole number. */
function codeOf(row, name, names, what) {
    const m = metricCol(row, name, what);
    if (m.value === null || !Number.isInteger(m.value)) throw mismatch(what, `the "${name}" cell is not a whole-number code`);
    return { code: m.value, name: nameOf(names, m.value) };
}

/** One row as documented in the help. Exported for tests. */
export function afterWatchRow(row) {
    return {
        video: videoOf(entityCol(row, 'video', 'video', WHAT), `${WHAT} video`, { titleOptional: true }),
        metrics: Object.fromEntries(METRICS.map((m) => [m, metricCol(row, m, WHAT)])),
        auditStatus: codeOf(row, 'audit_status', AUDIT_STATUS, WHAT),
        contentType: codeOf(row, 'content_type', CONTENT_TYPES, WHAT),
        source: codeOf(row, 'source', {}, WHAT).code,
        canOptimize: codeOf(row, 'can_opt', {}, WHAT).code,
    };
}

/** The 发布时间 window the page starts with: the PUBLISH_DAYS days ending on the window's last day (yesterday). */
export function publishWindow(w) {
    return { begin: beijingDate(-(PUBLISH_DAYS - 1), Date.parse(`${w.end}T12:00:00+08:00`)), end: w.end };
}

export function run(opts, ctx) {
    // the 发布时间 window is the clock's - 60 days ending yesterday - whatever the figures' window (the picker's) is: see the header
    const publish = publishWindow({ end: yesterdayOf(ctx) });
    return runList(opts, ctx, {
        command: 'video-after-watch', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', picker: PICKER, headers: CONV_HEADERS,
        query: (page, pageSize, w) => {
            const p = publish;
            const q = windowQuery(w);
            return {
                audit_status: '6', content_type: '-1',
                video_date_info: { date_type: 999, begin_date: `${p.begin} 00:00:00`, end_date: `${p.end} 00:00:00`, activity_id: '' },
                page_no: String(page), page_size: String(pageSize), date_type: q.date_type, end_date: q.end_date, begin_date: q.begin_date, activity_id: '', is_activity: 'false',
                source: '0', video_publish_date: `${p.begin} 00:00:00`, sort_field: '', is_asc: 'false', scene_type: '1',
            };
        },
        readPage: (json, what) => afterWatchPage(json, what),
        rowKey: (row) => needId(idOfRow(row), WHAT, 'video id'),
        project: afterWatchRow,
        extra: () => ({ publishWindow: publish }),
    });
}
