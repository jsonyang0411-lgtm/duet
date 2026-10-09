// `compass rank-live`: the 罗盘 市场 › 直播榜 — the live rooms that sold in one category, ranked (page /shop/chance/rank-video;
// the route name is crossed with what the page shows — the short-video board is /shop/chance/video-rank, see rank-video).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/live/live_rank/board_list_v2
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "",
//   search_type 2, live_type 0, page_no, page_size 20, industry_id, category_id = "<first-level id>,<second-level id>".
// search_type 2 and live_type 0 are the only values seen; no option changes them (what other values select was never
// captured). The page also read /compass_api/shop/live/live_rank/data_range (the date pickers' limits; not read here).
// The window and the category are described in market-common.mjs: 近7天 only; the category is the page's default (cate_list
// scene 4, the one this page uses) unless --industry-id / --category-id give another.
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
import {
    CATEGORY_OPTIONS, LIVE_STATUS, RANK_DATE_TYPE_NAME, VIDEO_STATUS, categoryHelp, cellOf, idOf, metric, nameOf, numberOf, rankListHelp,
    rankOf, runRankBoard, tablePage, textOf, windowQuery,
} from './market-common.mjs';

export const METRICS = ['pay_amt', 'watch_cnt', 'product_click_cnt', 'click_pay_rate'];
const PAGE_SIZE = 20;
const SCENE = 4;

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-live — 罗盘 直播榜: the live rooms that sold in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered (nor other board kinds: only the page's default was captured).
Each row: rank, lastRank (null when the room had none), rankChange (= lastRank − rank, positive = moved up), firstOnRank,
newInRank (the platform's label for a room new on the board), isSelf, shopId, viewable and notViewableReason, topChannel
(the platform's text), room { roomId, title, status and statusName (the front end's enum: FINISH …), startTime, endTime (Beijing
time), duration (seconds), author { authorId, name, shortId, fansCnt } }, metrics and videos (the videos the platform shows for
the room: videoId, title, publishTime, status / statusName; null when the row has none listed). metrics (platform names; labels
not captured): pay_amt, watch_cnt, product_click_cnt, click_pay_rate — all RANGES ({ unit, unitCode, value: null, lower, upper }).
unit fen = 分 (the page shows 元 = / 100), count, ratio = a fraction. total is the platform's own count of the board. Not
verified: the page's display, pages after the first, other categories, the meaning of the metrics beyond their names.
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
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE,
        query: ({ page, pageSize, window, category }) => ({
            page_no: String(page), page_size: String(pageSize), ...windowQuery(window), activity_id: '', search_type: '2',
            live_type: '0', industry_id: category.industryId, category_id: category.categoryId,
        }),
        readPage: (json, what) => livePage(json, what),
        rowKey: (row) => idOf(cellOf(row, 'room')?.room?.live_room_id),
        project: liveRow,
    });
}
