// `compass rank-live`: the 罗盘 市场 › 直播榜 — the live rooms that sold in one category, ranked (page /shop/chance/rank-video;
// the route name is crossed with what the page shows — the short-video board is /shop/chance/video-rank, see rank-video).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/live/live_rank/board_list_v2
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the window the page's date picker gives; as captured, the 7 days ending the capture day's yesterday), activity_id "",
//   search_type 2, live_type 0, page_no, page_size 20, industry_id, category_id = "<first-level id>,<second-level id>".
// search_type 2 and live_type 0 are the only values seen; no option changes them (what other values select was never
// captured). The page also reads /compass_api/shop/live/live_rank/data_range (the date picker's limits; this command reads it first, see below).
// The window and the category are described in market-common.mjs: 近7天 only; the category is the page's default (cate_list
// scene 4, the one this page uses) unless --industry-id / --category-id give another.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). This page's picker does NOT read data_range_v2: it is the same date picker hook, built with requestUrl "/compass_api/shop/live/
// live_rank/data_range" and bizType "content_rank" (shop_market/static/js/7849.bc915db2.js @6141, the tab 直播交易榜), and the hook sends { data_type: bizType, path: window.location.pathname } to that URL and reads the
// answer the way it reads data_range_v2's (common_use_type, no_common_use_type, data_range_map, activity_info, max_date: the same hook, @8136). The capture has it once, before the category and the board (rank-video.json,
// 2026-09-28: GET live_rank/data_range with data_type content_rank and path /shop/chance/rank-video at record 68, cate_list at 85, board_list_v2 at 89; the header Agw-Js-Conv alone), and the captured answer holds
// the data_range_v2 contract (date-windows.mjs dateWindowsOf accepts it: the same twelve date types and one more, 1 实时 - the page's 小时榜, which this command does not read). The 直播交易榜 tab's board is the
// module this command reads, live_trade_flow_rank, and the tab list pairs it with that picker (@70353; the board reads the page's sales parameters, which the picker's onChange sets, @50913). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early
// hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass rank-live` with no arguments answered [PLATFORM_ERROR] st 621000601 :: 直播榜 page 1:
// st <digits> — 参数校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands). That is NOT the date refusal (st 100008) that 48 of those commands got, so it is not known that the window
// was the cause: the same defaults had worked in the daytime (2026-09-29, the 7 days 09-22 … 09-28). What this page's configuration said at 02:38 was not looked at (the 02:44 reads were data_range_v2 only; the live
// list's picker, live_overview_live_list, had a last day one day later than the others); read at 03:46 (GET live_rank/data_range, data_type content_rank, path /shop/chance/rank-video, the header Agw-Js-Conv
// alone, st 0) it had data_range_v2's answer shape, max_date 2026-10-08, entries for the date types 1, 2 … 8, 21, 22, 23, 24 and 29 (none for 20) and 2026-10-02 … 2026-10-08 for 近7天. The command now reads the configuration first and alone - before the category lookup (src/commands/compass/picker-window.mjs,
// through runRankBoard's spec.picker, which names the picker's endpoint live_rank/data_range - date-windows.mjs PICKER_ENDPOINTS: one GET, the picker's own request) - and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when it sets both
// dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday,
// from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the category and the board, with its own error (worded
// "date configuration (live_rank/data_range)", the endpoint this page's read goes to): nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): with the configuration read first this command exited 0 at 03:52 - the window 近7天 2026-10-02 … 2026-10-08, which is the
// configuration's range and the platform's last day with data, and one [WINDOW_NOT_YESTERDAY] note - and exited 0 again at 04:08 (the configuration request it sent then is the one it sends now, byte for byte).
// At 02:38, with the clock's window (ending 2026-10-09), it had answered st 621000601 (above): with the picker's window it answered, and no run of the clock's window after 02:38 is recorded, so the window and the
// later hour are not told apart.
// SEEN LIVE again, twice in the daytime: this command in the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10 (page transport, read only, default arguments;
// docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and
// no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the rows against the page's display; the HTTP form of the configuration read (over HTTP only the shop_product_list picker's was read, at 02:56).
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: { module_data: { live_trade_flow_rank: {
//   compass_general_table_value: { basic_meta: [{ index_name }…], data: [{ cell_info }…], data_key_list, meta: [],
//   page_result: { page_no: 1, page_size: 20, total } }, data_type } } } }. 20 rows, ranks 1…20 consecutive, is_self 0 on all
//   (no pinned own row was seen on this board, unlike the shop rank). Cells:
//   rank (2: index_values value, last_value, last_period_change; rows with no previous rank carry extra_value.new_in_rank
//   { unit 1, value_str: 「新上榜」 }), index (2: the position), top_channel (1: value_str, the room's biggest traffic source by
//   name), shop_id (1: a number, 7–9 digits), is_self, is_viewable (1: 1 on all seen) and not_viewable_reason (1: unit 1 with
//   no text), room (51: room { live_room_id (string), live_room_title, live_status, live_start_ts, live_end_ts, live_duration,
//   author { author_id, nick_name, short_id, fans_cnt, … }, cover_url }), pay_amt, watch_cnt, product_click_cnt, click_pay_rate
//   (2: RANGES, extra_value lower / upper; click_pay_rate a fraction), drainage_video_list (72: video_list [{ video_id,
//   video_title, publish_time, video_status, … }] — 2 of the 20 rows had the cell without a video_list).
// Units (the front end's enumeration, market-common.mjs): pay_amt 3 (PRICE: fen), watch_cnt and product_click_cnt 5 (NUMBER),
// click_pay_rate 4 (RATIO: a fraction in [0, 1], shown × 100 %). live_start_ts / live_end_ts: 10-digit unix seconds (read as Beijing
// time; all rows started and ended inside the window). live_duration is SECONDS: the page formats it with formatDuration
// (hours = floor(s / 3600), minutes, seconds), and it equalled live_end_ts − live_start_ts on nearly every row (one row
// differed). live_status: the front end's enum (UNKNOW 0, PREPARE 1, LIVING 2, PAUSE 3, FINISH 4); every row captured was 4 =
// FINISH, consistent with rooms that started and ended inside the window. The column labels were not captured (basic_meta
// carried names only): watch_cnt and the others are read from their names. rankChange = last_period_change = lastRank − rank on
// every row that carried both. is_self: the platform's flag for the caller's own room (0 on every row captured; whether an own
// room would be pinned first as on the shop board is not known, and one that appears twice on a page would be listed in
// duplicateIds and make complete false).
//
// Every row must carry its four metric cells (index_values; all 20 captured rows did), or it is SCHEMA_MISMATCH.
//
// Not seen: any page after the first, another category, other search_type / live_type values, an empty board, a room whose
// live_status is not 4, is_self 1, is_viewable 0 on this board. HTTP form: not yet checked.

import { beijingTime, LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PICKER_ENDPOINTS } from './date-windows.mjs';
import {
    CATEGORY_OPTIONS, LIVE_STATUS, RANK_DATE_TYPE_NAME, VIDEO_STATUS, categoryHelp, cellOf, idOf, metric, nameOf, numberOf, rankListHelp,
    rankOf, runRankBoard, tablePage, textOf, windowQuery,
} from './market-common.mjs';

export const METRICS = ['pay_amt', 'watch_cnt', 'product_click_cnt', 'click_pay_rate'];
const PAGE_SIZE = 20;
const SCENE = 4;
/**
 * The date picker of the page (直播榜, /shop/chance/rank-video; the 直播交易榜 tab's): it reads its configuration from live_rank/data_range, not data_range_v2 - the foundation's endpoint of that name (date-windows.mjs
 * PICKER_ENDPOINTS); the configuration is read first, and the window follows from it (see the header).
 */
export const PICKER = Object.freeze({ endpoint: 'live_rank/data_range', biz: 'content_rank', path: '/shop/chance/rank-video' });
const CONFIG_PATH = PICKER_ENDPOINTS[PICKER.endpoint].path;

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-live — 罗盘 直播榜: the live rooms that sold in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21) — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before).
The command reads the picker's date configuration first (GET ${CONFIG_PATH}, data_type ${PICKER.biz}, path ${PICKER.path} — this page's picker reads that URL, not data_range_v2; one request, before the category
lookup and the board, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not
decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), answered st 621000601 「参数校验失败」 (not the date refusal st 100008). This page's configuration, read at 03:46
(GET ${CONFIG_PATH}, data_type ${PICKER.biz}, path ${PICKER.path}), said max_date 2026-10-08 (近7天: 2026-10-02 … 2026-10-08); with the picker's window the command exited 0 at 03:52 and again at 04:08
(read only, page transport, default arguments) - no run of the clock's window after 02:38 is recorded, so the window and the later hour are not told apart. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the board is asked — and the result's window
says it too: { begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a
login that is gone, another shape) ends the run before the category lookup, with its own error (worded "date configuration (live_rank/data_range)"): nothing falls back to
"yesterday" and nothing is retried. No other window has been seen sent to this endpoint, so none is offered (nor other board kinds: only the page's default was captured).
Each row: rank, lastRank (null when the room had none), rankChange (= lastRank − rank, positive = moved up), firstOnRank,
newInRank (the platform's label for a room new on the board), isSelf, shopId, viewable and notViewableReason, topChannel
(the platform's text), room { roomId, title, status and statusName (the front end's enum: FINISH …), startTime, endTime (Beijing
time), duration (seconds), author { authorId, name, shortId, fansCnt } }, metrics and videos (the videos the platform shows for
the room: videoId, title, publishTime, status / statusName; null when the row has none listed). metrics (platform names; labels
not captured): pay_amt, watch_cnt, product_click_cnt, click_pay_rate — all RANGES ({ unit, unitCode, value: null, lower, upper }).
unit fen = 分 (the page shows 元 = / 100), count, ratio = a fraction. total is the platform's own count of the board.
Seen live again, twice in the daytime (the sweeps of the 罗盘 read commands that began at 07:47 and at 09:14 on 2026-10-10; page transport, read only, default arguments;
docs/VALIDATION.md sections 49 and 50): both times the configuration's last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no
[WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display (no row was compared with it), pages after the first, other categories, other days than those runs, the meaning of the metrics beyond their names;
the HTTP form (the configuration read included: over HTTP only the shop_product_list picker's was read, at 02:56).
`;

/** One page of the live board, checked against the contract above. Exported for tests. */
export function livePage(json, what = 'rank-live') {
    return tablePage(json, 'live_trade_flow_rank', what, (row) => idOf(cellOf(row, 'room')?.room?.live_room_id), 'live room id', METRICS);
}

const text = (v) => (typeof v === 'string' && v ? v : null);

export function liveRow(row) {
    const room = cellOf(row, 'room')?.room ?? {};
    const author = room.author ?? {};
    const viewable = numberOf(cellOf(row, 'is_viewable'));
    const self = numberOf(cellOf(row, 'is_self'));
    const videos = cellOf(row, 'drainage_video_list')?.video_list;
    return {
        ...rankOf(cellOf(row, 'rank')),
        isSelf: self === 1 ? true : self === 0 ? false : null,
        shopId: idOf(numberOf(cellOf(row, 'shop_id'))),
        viewable: viewable === 1 ? true : viewable === 0 ? false : null,
        notViewableReason: textOf(cellOf(row, 'not_viewable_reason')),
        topChannel: textOf(cellOf(row, 'top_channel')),
        room: {
            roomId: idOf(room.live_room_id),
            title: text(room.live_room_title),
            status: room.live_status ?? null,
            statusName: nameOf(LIVE_STATUS, room.live_status),
            startTime: beijingTime(room.live_start_ts),
            endTime: beijingTime(room.live_end_ts),
            duration: typeof room.live_duration === 'number' ? room.live_duration : null,
            author: {
                authorId: idOf(author.author_id), name: text(author.nick_name), shortId: text(author.short_id),
                fansCnt: typeof author.fans_cnt === 'number' ? author.fans_cnt : null,
            },
        },
        metrics: Object.fromEntries(METRICS.map((m) => [m, metric(cellOf(row, m))])),
        videos: Array.isArray(videos) ? videos.map((v) => ({
            videoId: idOf(v?.video_id), title: text(v?.video_title), publishTime: beijingTime(v?.publish_time), status: v?.video_status ?? null,
            statusName: nameOf(VIDEO_STATUS, v?.video_status),
        })) : null,
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'rank-live', label: '直播榜', path: '/compass_api/shop/live/live_rank/board_list_v2',
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE, picker: PICKER,
        query: ({ page, pageSize, window, category }) => ({
            page_no: String(page), page_size: String(pageSize), ...windowQuery(window), activity_id: '', search_type: '2',
            live_type: '0', industry_id: category.industryId, category_id: category.categoryId,
        }),
        readPage: (json, what) => livePage(json, what),
        rowKey: (row) => idOf(cellOf(row, 'room')?.room?.live_room_id),
        project: liveRow,
    });
}
