// `compass video-top`: the top of the industry's 带货视频榜 as the 短视频 overview page shows it — the videos that sold most in one category in the last 7 days, and the caller's own
// video when it is on the board — 罗盘 内容 › 短视频 概览 (page /shop/video/overview; CP-05). Read only. It is market data of one category: the videos listed are other shops' too (their
// sales come as ranges, never a point). The full board with paging and more columns is `compass rank-video`; this is the overview page's own 3-row request to its own endpoint.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/video/overview/top_videos
//   page_no, page_size 3, is_asc false, date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the page's 近7天 window), activity_id "", industry_id,
//   category_id = "<first-level id>,<second-level id>", ranking_type 1 — with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request).
//   The default category is the one the page itself reads first: cate_list scene 4 (level 4, default_cate_to_level 2 — the page's own request, the same as the video board's),
//   whose default second-level category under the default industry gives industry_id and the two-part category_id. The lookup carries the same two app headers as the board request
//   (all 18 captured cate_list requests do; the wave-1 rank commands, sampled live without them, send none). ranking_type 1 is the only value seen (rank-video's header
//   names it, from the front end: COMMERCE_VIDEO_RANKING); no option changes it.
//
// Answer contract (seen 2026-09-28, page 1: 3 of 200 rows): { st: 0, msg: "", data: { module_data: { video_bring_goods_rank: { compass_general_table_value: { basic_meta (4 names), data:
//   [{ cell_info }…], data_key_list (10 names), meta: [], page_result: { page_no, page_size 3, total } }, data_type 600 } } } }. A row's cells: rank (cell_type 2: index_values value 1…3,
//   last_value / last_period_change — unit 6 on a row with no previous rank, which then carries extra_value.new_in_rank 「新上榜」), index (the row's position, equal to the rank on all 3), is_my_rank
//   (0 on all 3), shop_id (a number), is_viewable (1) with not_viewable_reason (text cell, empty), video (cell_type 52: video { video_id (19-digit text), video_title, publish_time (10-digit
//   epoch seconds), duration (fractional number), is_ecom, video_status (1), author { author_id, nick_name, short_id, fans_cnt, cover_url, qr_code }, play_url, video_cover } — no tags), watch_cnt
//   and pay_amt (cell_type 2, RANGES only: index_values.extra_value { lower, upper } with units 5 and 3 (fen), lower < upper on all 3). Units are the front end's (market-common.mjs): pay_amt
//   fen, watch_cnt count. duration reads as seconds by the same inference rank-video makes (fractional, tens to hundreds): passed on unchanged, unit unverified.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 概览 page (/shop/video/overview) asks GET /compass_api/config_center/data_range_v2 with data_type video_rebuild and path /shop/video/overview before it asks the category list and this board
// (capture video-overview.json, 2026-09-28: the configuration at record 84, the category lookups at 128 and 129, top_videos at 138), and the picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// The board's block (content/static/js/async/1827.045a72d5.js @41053: the tabs 视频销量榜 / 引流直播榜 / 看后搜榜 with ranking_type 1 / 2 / 4, GetTopVideos) takes date_type, begin_date and end_date from the page
// store's dateValue, the value the page-level picker writes (the picker: 168.1f1c3057.js module 99117; see video-common.mjs VIDEO_PICKERS). The configuration is read BEFORE the category lookup, as the page does.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass video-top` with no arguments answered [PLATFORM_ERROR] st 20002 罗盘短视频概览榜 page 1: 服务器错误
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). The platform's words do not name the dates.
// It now reads the configuration first and alone (picker-window.mjs, through runRankBoard's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the category lookup and the board, with its own error: nothing falls back to
// "yesterday" and nothing is retried. SEEN LIVE, with the configuration read first (page transport, read only, default arguments - the default category; the main window's runs of that night, kept outside the repository):
// exit 0 at 03:49 on 2026-10-10 with the window 2026-10-02 … 2026-10-08, and again at 04:07 (exit 0) - the platform accepted that window on this endpoint, which had answered st 20002 「服务器错误」 to the clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other categories; pages after the first; other days than those runs; the HTTP form (the configuration read included).
//
// Every row must carry its rank, its id and both metric cells, and a video with every field listed above, or the answer is SCHEMA_MISMATCH (nothing is shown as "no data").
// Not seen: a page after the first, another category, an own row (is_my_rank 1), an empty board, a video_status other than 1. HTTP form: not yet checked.

import { LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { epochSeconds, mismatch, needBoolean, needId, needInteger, needNumber, needObject, needString, maybeString } from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';
import {
    CATEGORY_OPTIONS, VIDEO_STATUS, categoryHelp, cellOf, cellValue, flagOf, isObject, metric, nameOf, numberOf, rankListHelp, rankOf, runRankBoard, tablePage, textOf, windowQuery,
} from './market-common.mjs';
import { VIDEO_PICKERS, pickerWindowHelp, seenWithPicker } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/overview/top_videos';
/** The 概览 page's date picker (video-common.mjs VIDEO_PICKERS). */
export const PICKER = VIDEO_PICKERS.overview;
export const PAGE_SIZE = 3;
const SCENE = 4;
const WHAT = '罗盘短视频概览榜';
export const METRICS = Object.freeze(['watch_cnt', 'pay_amt']);

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass video-top — 罗盘 短视频概览: the top videos of one category's 带货视频榜, last 7 days (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Market data of one category (other shops' videos); the shop's own video is marked when it is on the board.
${pickerWindowHelp(PICKER, `${seenWithPicker('answered st 20002 「服务器错误」 (the words do not name the dates)')} The configuration is read before the category lookup (the default category costs one more request).`,
    'ranking_type 1 is the only value seen sent, so no other is offered. The full board (paging, more columns, tags, products) is dy compass rank-video.')}
Each row: rank, lastRank (null when the video had none), rankChange (= lastRank − rank, positive = moved up), newInRank (the platform's label for a video new on the board), position (the
page's index column), isMyRank (true for the shop's own video), shopId, viewable (the platform's is_viewable) and notViewableReason, video { videoId, title, publishTime (Beijing time; also
publishTimestamp, the platform's epoch seconds), duration (the platform's number, unit not stated: fractional values of tens to hundreds read as seconds — an inference, not a comparison
with the page's display), status / statusName (the front end's video enum: PUBLIC …), isEcom, author { authorId, name, shortId, fansCnt } } and metrics watch_cnt / pay_amt, both RANGES
({ unit, unitCode, value: null, lower, upper }; unit count / fen = 分, the page shows 元 = / 100). total is the platform's own count of the board (the page shows its top 3).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, other categories, an own row, an empty board, other days than those runs, the HTTP form (the configuration read included).
`;

const idOfRow = (row) => {
    const v = cellOf(row, 'video')?.video?.video_id;
    return typeof v === 'string' && v !== '' ? v : undefined;
};

/** One page of the board, checked against the contract above; the total may not be below the rows shown. Exported for tests. */
export function topPage(json, what = WHAT) {
    const got = tablePage(json, 'video_bring_goods_rank', what, idOfRow, 'video id', METRICS);
    if (got.list.length > got.total) throw mismatch(what, `"page_result.total" is ${got.total} but the page shows ${got.list.length} rows`);
    return got;
}

/** A required 0 / 1 flag in a metric cell's index_values.value (is_my_rank): true for 1, false for 0; unit none or another number is a changed answer. */
function flag(row, name, w) {
    const f = flagOf(cellOf(row, name));
    if (f === null) throw mismatch(w, `the "${name}" cell carries no 0 / 1 flag`);
    return f;
}

/** One row as documented in the help. Exported for tests. */
export function topRow(row) {
    const w = `${WHAT} row`;
    const rank = rankOf(cellOf(row, 'rank'));
    if (rank.rank === null) throw mismatch(w, 'the "rank" cell carries no number');
    const position = cellValue(cellOf(row, 'index')?.index_values?.value);
    if (position === null) throw mismatch(w, 'the "index" cell carries no number');
    const shop = numberOf(cellOf(row, 'shop_id'));
    const viewable = numberOf(cellOf(row, 'is_viewable'));
    if (viewable !== 0 && viewable !== 1) throw mismatch(w, 'the "is_viewable" cell is not 0 or 1');
    const videoCell = cellOf(row, 'video');
    const video = videoCell?.video;
    if (!isObject(video)) throw mismatch(w, 'the "video" cell has no video object');
    const vw = `${w} video`;
    const author = needObject(video, 'author', vw);
    if (!Number.isSafeInteger(shop) || shop <= 0) throw mismatch(w, 'the "shop_id" cell carries no id that can be read exactly');
    return {
        ...rank,
        position,
        isMyRank: flag(row, 'is_my_rank', w),
        shopId: String(shop),
        viewable: viewable === 1,
        notViewableReason: textOf(cellOf(row, 'not_viewable_reason')),
        video: {
            videoId: needId(video.video_id, vw, 'video_id'), title: needString(video, 'video_title', vw), publishTime: epochSeconds(video.publish_time, vw, 'publish_time'),
            publishTimestamp: needInteger(video, 'publish_time', vw), duration: needNumber(video, 'duration', vw), status: needInteger(video, 'video_status', vw),
            statusName: nameOf(VIDEO_STATUS, video.video_status), isEcom: needBoolean(video, 'is_ecom', vw),
            author: { authorId: needId(author.author_id, vw, 'author_id'), name: needString(author, 'nick_name', vw), shortId: maybeString(author, 'short_id', vw), fansCnt: needNumber(author, 'fans_cnt', vw) },
        },
        metrics: Object.fromEntries(METRICS.map((m) => [m, metric(cellOf(row, m))])),
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'video-top', label: WHAT, path: PATH, pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE, picker: PICKER, headers: APP_HEADERS, categoryHeaders: APP_HEADERS,
        query: ({ page, pageSize, window, category }) => ({
            page_no: String(page), page_size: String(pageSize), is_asc: 'false', ...windowQuery(window), activity_id: '', industry_id: category.industryId, category_id: category.categoryId, ranking_type: '1',
        }),
        readPage: (json, what) => topPage(json, what),
        rowKey: idOfRow,
        project: topRow,
    });
}

