// `compass rank-video`: the 罗盘 市场 › 短视频榜 — the videos that sold in one category, ranked (page /shop/chance/video-rank).
// (The page route /shop/chance/rank-video is the LIVE board, rank-live; the two route names are crossed with what they show.)
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/video/video_rank/bring_good_flow_hot_v2
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the page's 近7天 window), activity_id "",
//   ranking_type 1, search_type 1, account_type 1, page_no, page_size 20, industry_id,
//   category_id = "<first-level id>,<second-level id>".
// ranking_type 1, search_type 1 and account_type 1 are the only values seen; no option changes them. The page's own code
// (front-end enums in the captured rank-video chunk) names them: ranking_type 1 COMMERCE_VIDEO_RANKING (带货视频榜; the same page
// also has 2 LIVE_HEAD_VIDEO_RANKING and 3 HOT_VIDEO_RANKING, never requested here), search_type 1 VIDEO_NAME (the search box's
// kind; the others are 2 AUTHOR_NAME, 3 PRODUCT_NAME, 4 VIDEO_ID; no search_info was sent), account_type 1 self-employed (the
// account filter's enum: all 0, self_employed 1, bring_goods 2). The window and the category are described in
// market-common.mjs: 近7天 only; the category is the page's default (cate_list scene 4, the one this page uses) unless
// --industry-id / --category-id give another. The page declares extraItemsCount 1 in the pagination of all three of its video
// boards (its table helper adds it to every page's size): an extra pinned row — probably the caller's own video — can be
// present besides the 20; when the caller has none, as in the capture, the page is just the 20.
//
// Answer contract (seen 2026-09-28, page 1 only): { st: 0, msg: "", data: { module_data: { video_bring_goods_rank: {
//   compass_general_table_value: { basic_meta: [{ index_name }…], data: [{ cell_info }…], data_key_list, meta: [],
//   page_result: { page_no: 1, page_size: 20, total } }, data_type } } } }. 20 rows, ranks 1…20 consecutive. Cells:
//   rank (2: index_values value, last_value, last_period_change, and for rows with no previous rank extra_value.new_in_rank
//   { unit 1, value_str: 「新上榜」 } — last_value / last_period_change then carry unit 6 only), index (2: the row's position),
//   is_my_rank (2: index_values.value 0 or 1; 0 on all rows seen), shop_id (1: a number, 7–9 digits), is_viewable (1: 1 or
//   0) with not_viewable_reason (1: value_str on the rows with 0), video (52: video { video_id (string), video_title,
//   publish_time (10-digit unix seconds), duration, is_ecom, video_status, tags [{ tag_code, tag_name, tag_desc, tag_type,
//   extra }], author { author_id, nick_name, short_id, fans_cnt, … }, play_url, video_cover }), watch_cnt and pay_amt
//   (2: RANGES, extra_value lower / upper), like_cnt, comment_cnt, share_video_cnt (2: exact index_values.value, unit 5),
//   product_list (70: product_list [{ product_id, product_name, product_status, product_audit_status, sale_price, … }]).
// Units (the front end's enumeration, market-common.mjs): pay_amt 3 (PRICE: fen) and the rest 5 (NUMBER); watch_cnt is a count of
// unit 5 (the 短视频 overview page's component for the same table, video_bring_goods_rank, heads it 播放次数, plays). publish_time: 10-digit seconds,
// read as Beijing time; on the rows captured no publish time was after the window and most were before it (a video can sell
// after it was published). duration: no display code for it was found in the captured chunks and the answer states no unit; all 20
// values were FRACTIONAL (up to three decimals, millisecond precision) and lay between about 10 and 250 — the lengths of short videos in
// SECONDS (as milliseconds they would be videos of a hundredth to a quarter of a second) — so the number reads as seconds; that is
// an inference from the values, not a comparison with the page's display, and it is passed on unchanged under `duration`, unit
// unverified. sale_price: the page's product popup shows it with the shared formatter's unit "price" (value × 0.01, ¥) — and hands
// the formatter { unit: 6 } (no value, shown "-") when sale_price is falsy — so a positive sale_price is fen (salePriceFen) and a
// sale_price of 0 is "no price", null there (--raw keeps the 0; all 20 captured were positive). video_status: the front end's enum
// (DEFAULT 0, PUBLIC 1, PRIVACY 2, DELETED 3) — 1 PUBLIC on every row captured; product_status the product enum in
// market-common.mjs. is_my_rank: the page reads is_my_rank 1 as "this is the caller's own video" (it shows a self tag) and
// highlights a FIRST row that carries it, so the own video is probably the pinned extra row (see above); no captured row carried
// it. Unlike the shop board's single own-shop row, own videos can be several and can also sit at their natural rank (the tag
// is shown at any position), so flagged rows are NOT split off: every row stays in `rows` with its isMyRank, and an own video
// that appears twice on a page would be listed in duplicateIds and make complete false. The column labels were not captured (basic_meta carried names
// only): like_cnt, comment_cnt, share_video_cnt are read from their names. rankChange = last_period_change = lastRank − rank on
// every row that carried both.
//
// Every row must carry its five metric cells (index_values; all 20 captured rows did), or it is SCHEMA_MISMATCH.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 短视频榜 page (/shop/chance/video-rank) asks GET /compass_api/config_center/data_range_v2 with data_type video_rank and path /shop/chance/video-rank before it asks the category list and this board
// (capture video-rank.json, 2026-09-28: the configuration at record 76, the category lookup at 83, bring_good_flow_hot_v2 at 89), and the picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// The page has three boards (ranking_type 1 带货视频榜, 2 引流直播榜, 3 热点视频榜) and a date picker for each, all with bizType "video_rank" (shop_market/static/js/7849.bc915db2.js @3031, @5564 and @8750: the
// components T, R and G, each writing its own date state - flow, hot, sales); this command's ranking_type 1 is the 带货视频榜, but the bizType is the same for all three, so the configuration request is the same. The default
// type of each is 近7天 unless the URL gives one. The configuration is read BEFORE the category lookup, as the page does. NOT the capture rank-video.json: that one is the LIVE board (the route names are crossed, see
// above), whose picker is content_rank asked from /compass_api/shop/live/live_rank/data_range.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass rank-video` with no arguments answered [PLATFORM_ERROR] st 100008 短视频榜 page 1: 日期校验失败
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). The platform's own cause is stated: it refuses a window that ends after its last day with data.
// It now reads the configuration first and alone (picker-window.mjs, through runRankBoard's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the category lookup and the board, with its own error: nothing falls back to
// "yesterday" and nothing is retried. SEEN LIVE, with the configuration read first (page transport, read only, default arguments - the default category; the main window's runs of that night, kept outside the repository):
// exit 0 at 03:49 on 2026-10-10 with the window 2026-10-02 … 2026-10-08, and again at 04:07 (exit 0) - the platform accepted that window on this endpoint, which had answered st 100008 「日期校验失败」 to the clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other categories; pages after the first; other days than those runs; the HTTP form (the configuration read included).
//
// HTTP: none - the CLI refuses --transport http for this command before anything is sent (HTTP_UNSUPPORTED in src/transports.mjs: 罗盘, the platform's risk control); the configuration read changes nothing about that,
// and the offline tests still run the command's HTTP form (their fetch stand-in answers the configuration first) so the day the board is answered over HTTP the order is known to be right.
//
// Not seen: any page after the first, another category, other ranking_type / search_type / account_type values, an empty
// board, is_my_rank 1, tags of another type than "classification", a video_status other than 1. HTTP form: not yet checked.

import { beijingTime, LIST_OPTIONS } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    CATEGORY_OPTIONS, PRODUCT_STATUS, VIDEO_STATUS, categoryHelp, cellOf, flagOf, idOf, metric, nameOf, numberOf,
    rankListHelp, rankOf, runRankBoard, tablePage, textOf, windowQuery,
} from './market-common.mjs';
import { pickerWindowHelp, seenWithPicker } from './video-common.mjs';

export const METRICS = ['watch_cnt', 'pay_amt', 'like_cnt', 'comment_cnt', 'share_video_cnt'];
/** The 短视频榜 page's date picker (data_type video_rank, asked with the page's path; see the header). */
export const PICKER = Object.freeze({ biz: 'video_rank', path: '/shop/chance/video-rank' });
const PAGE_SIZE = 20;
const SCENE = 4;

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass rank-video — 罗盘 短视频榜: the videos that sold in one category, ranked (read only)

${categoryHelp(2, SCENE)}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

${pickerWindowHelp(PICKER, `${seenWithPicker('was refused - st 100008 「日期校验失败」, the platform\'s own words for a window that ends after its last day with data')} The configuration is read before the category lookup (the default category costs one more request).`,
    'No other window has been seen sent to this endpoint, so none is offered (nor other ranking / account kinds: only the page\'s default was captured).')}
Each row: rank, lastRank (null when the video had none), rankChange (= lastRank − rank, positive = moved up), firstOnRank,
newInRank (the platform's label for a video new on the board), isMyRank, shopId, viewable (the platform's is_viewable) and
notViewableReason, video { videoId, title, publishTime (Beijing time), duration (the platform's number, unit not stated: on the
capture the values were fractional and between about 10 and 250, so they read as seconds — not checked against the page's display),
status and statusName (the front end's video enum: PUBLIC …), isEcom, tags [{ code, name }], author { authorId, name, shortId,
fansCnt } }, metrics and products (productId, name, status / statusName, auditStatus code unmapped, salePriceFen — fen, as the
page's formatter treats it; null when the platform sent 0, which the page shows as no price). isMyRank: 1 is the caller's own
video (the page tags it; it is probably pinned as the first row). metrics (platform names; labels not captured): watch_cnt and
pay_amt are RANGES ({ unit, unitCode, value: null, lower, upper }), like_cnt, comment_cnt, share_video_cnt exact. unit fen = 分
(the page shows 元 = / 100), count. total is the platform's own count of the board.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after
the first, other categories, duration's unit (an inference from the values), the meaning of the metrics beyond their names, other days than those runs, HTTP (none: --transport http is refused for this command before anything is sent - HTTP_UNSUPPORTED).
`;

/** One page of the video board, checked against the contract above. Exported for tests. */
export function videoPage(json, what = 'rank-video') {
    return tablePage(json, 'video_bring_goods_rank', what, (row) => idOf(cellOf(row, 'video')?.video?.video_id), 'video id', METRICS);
}

const text = (v) => (typeof v === 'string' && v ? v : null);

export function videoRow(row) {
    const video = cellOf(row, 'video')?.video ?? {};
    const author = video.author ?? {};
    const viewable = numberOf(cellOf(row, 'is_viewable'));
    const products = cellOf(row, 'product_list')?.product_list;
    return {
        ...rankOf(cellOf(row, 'rank')),
        isMyRank: flagOf(cellOf(row, 'is_my_rank')),
        shopId: idOf(numberOf(cellOf(row, 'shop_id'))),
        viewable: viewable === 1 ? true : viewable === 0 ? false : null,
        notViewableReason: textOf(cellOf(row, 'not_viewable_reason')),
        video: {
            videoId: idOf(video.video_id),
            title: text(video.video_title),
            publishTime: beijingTime(video.publish_time),
            duration: typeof video.duration === 'number' ? video.duration : null,
            status: video.video_status ?? null,
            statusName: nameOf(VIDEO_STATUS, video.video_status),
            isEcom: typeof video.is_ecom === 'boolean' ? video.is_ecom : null,
            tags: Array.isArray(video.tags) ? video.tags.map((t) => ({ code: text(t?.tag_code), name: text(t?.tag_name) })) : null,
            author: {
                authorId: idOf(author.author_id), name: text(author.nick_name), shortId: text(author.short_id),
                fansCnt: typeof author.fans_cnt === 'number' ? author.fans_cnt : null,
            },
        },
        metrics: Object.fromEntries(METRICS.map((m) => [m, metric(cellOf(row, m))])),
        products: Array.isArray(products) ? products.map((p) => ({
            productId: idOf(p?.product_id), name: text(p?.product_name), status: p?.product_status ?? null,
            statusName: nameOf(PRODUCT_STATUS, p?.product_status), auditStatus: p?.product_audit_status ?? null,
            // the page shows a falsy sale_price as no value (unit 6, "-"): 0 is no price, not a price of 0 fen
            salePriceFen: typeof p?.sale_price === 'number' && p.sale_price !== 0 ? p.sale_price : null,
        })) : null,
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'rank-video', label: '短视频榜', path: '/compass_api/shop/video/video_rank/bring_good_flow_hot_v2',
        pageSize: PAGE_SIZE, categoryParts: 2, scene: SCENE, picker: PICKER,
        query: ({ page, pageSize, window, category }) => ({
            page_no: String(page), page_size: String(pageSize), ...windowQuery(window), activity_id: '', ranking_type: '1',
            search_type: '1', account_type: '1', industry_id: category.industryId, category_id: category.categoryId,
        }),
        readPage: (json, what) => videoPage(json, what),
        rowKey: (row) => idOf(cellOf(row, 'video')?.video?.video_id),
        project: videoRow,
    });
}
