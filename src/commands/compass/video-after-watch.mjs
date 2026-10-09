// `compass video-after-watch`: the shop's videos that are waiting for the 看后搜 (search-after-watch) configuration, with their viewing and sales figures of the last 7 days — 罗盘 内容 ›
// 短视频 › 看后搜 (page /shop/video/self; CP-05 / CP-08). Read only. The page offers to configure or optimise each video; this command lists the videos and their figures and changes nothing.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/dd_search/after_watch/author_video_list, query in this order:
//   audit_status 6, content_type -1, video_date_info (a JSON TEXT: { "date_type": 999, "begin_date": "YYYY-MM-DD 00:00:00" (59 days before the end), "end_date": "YYYY-MM-DD 00:00:00" (yesterday),
//   "activity_id": "" }), page_no, page_size 5, date_type 21, end_date / begin_date ("YYYY/MM/DD 00:00:00": the 7 days ending yesterday — the window of the figures), activity_id "",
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
//
// Not seen: a page after the first, an empty list, any other audit_status or content type, a row with a status other than 6. HTTP form: not yet checked.

import {
    CONV_HEADERS, LIST_OPTIONS, READ_HELP, READ_OPTIONS, beijingDate, entityCol, listHelp, metricCol, mismatch, needId, runList, tableIn,
} from './analysis-common.mjs';
import { pageWindow, todayOf, windowQuery } from './common.mjs';
import { nameOf } from './market-common.mjs';
import { videoOf } from './video-common.mjs';

export const PATH = '/compass_api/shop/mall/dd_search/after_watch/author_video_list';
export const PAGE_SIZE = 5;
/** The days of the 发布时间 filter the page starts with (近60天: the 60 days ending yesterday). */
export const PUBLISH_DAYS = 60;
export const METRICS = Object.freeze(['watch_cnt', 'prod_show_ucnt', 'pay_ucnt', 'pay_amt', 'all_prod_show_ucnt', 'prod_show_ucnt_rate', 'pay_show_rate']);
/** The page's 配置状态 options (audit_status) and content types (content_type), by code — from its own code (see the header). */
export const AUDIT_STATUS = Object.freeze({ 0: '全部', 1: '待优化', 2: '已优化', 3: '审核中', 4: '审核不通过', 5: '权益失效', 6: '待配置' });
export const CONTENT_TYPES = Object.freeze({ '-1': '全部', 0: '短视频', 1: '图文' });
const WHAT = '罗盘短视频看后搜列表';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass video-after-watch — 罗盘 短视频 看后搜: the shop's videos still to be configured for search-after-watch, with their figures, last 7 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
Window: the figures are the page's 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); the videos are the ones published in the page's default 发布时间 window 近60天 (the 60 days
ending yesterday), in the page's first view — 配置状态 待配置 (audit_status 6), all content types (content_type -1), every publish source. Only these values have been seen sent, so no filter is
offered; the page's other 配置状态 tabs (全部, 待优化, 已优化, 审核中, 审核不通过, 权益失效) and content types (短视频, 图文) are named by its code and not offered until seen sent. Nothing is configured
or optimised by this command.
Each row: video { videoId, title, publishTime (Beijing time; also publishTimestamp), duration (the platform's number), status / statusName, isEcom, author { authorId, name, shortId, fansCnt } },
metrics — { value, unit, unitCode, lastValue, changeRatio, share, benchmark } for watch_cnt, prod_show_ucnt, pay_ucnt, pay_amt (fen = 分), all_prod_show_ucnt, prod_show_ucnt_rate, pay_show_rate
(what the rates are the ratio of is the page's; not established here) — and auditStatus { code, name }, contentType { code, name }, source and canOptimize (the platform's codes; the names are the page's
filter names, not compared with the row values). The estimates, optimisation texts and recommended products are not projected (--raw). total is the platform's own count.
Not verified: the page's display, pages after the first, an empty list, other filters, what source and canOptimize mean, the HTTP form.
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
        video: videoOf(entityCol(row, 'video', 'video', WHAT), `${WHAT} video`),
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
    const publish = publishWindow(pageWindow('last7', todayOf(ctx)));
    return runList(opts, ctx, {
        command: 'video-after-watch', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', headers: CONV_HEADERS,
        query: (page, pageSize, w) => {
            const p = publishWindow(w);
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
