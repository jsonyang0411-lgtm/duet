// `compass video-list`: the shop's OWN short videos (自营账号 挂车视频) with their sales figures of the last 7 days — 罗盘 内容 › 短视频 (概览 page
// /shop/video/overview and 账号分析 page /shop/video/self; CP-05). Read only.
//
// Same request both pages send (captured 2026-09-28, the two captures identical): GET /compass_api/shop/video/overview/video_list
//   page_no, page_size 10, begin_date / end_date "YYYY/MM/DD 00:00:00" (the page's 近7天 window), date_type 21, activity_id "",
//   account_type 1, author_id "", range_type 0, cart_type 1, ad_type 0, index_selected watch_cnt,pay_amt,refund_amt,live_pay_amt,
//   search_pay_amt,lead_shop_pay_amt, sort_field "".
// The front end's enumerations (video-common.mjs): account_type 1 = 自营账号 (the shop's own accounts), cart_type 1 = IS_CART (videos with a cart),
// ad_type 0 = all; author_id "" is the page's "all accounts" (its code sends "" when the account picker says all). range_type 0 has no name
// in the code that was read. Only these values have been seen sent, so no filter, sort or window option is offered: the answer came
// ordered by pay_amt, largest first (checked on the 6 captured rows), which is the platform's default for sort_field "".
//
// Answer contract (seen 2026-09-28, page 1, holding every row: page_result.total 6 = the rows shown, below the page size 10):
//   { st: 0, msg: "", data: { module_data: { core_data_0: { compass_general_table_value: { basic_meta, data: [{ cell_info }…], meta: [],
//   page_result: { page_no, page_size, total } }, data_type } } } }. A row's cells: video (cell_type 52, video: { video_id, video_title, publish_time,
//   duration, video_status, is_ecom, is_ad, author { author_id, nick_name, short_id, fans_cnt, … }, … }), product (cell_type 50, product: { product_id,
//   product_name, sale_price, … }), publish_ts (a sort column: metric cell, unit 2 TIME, equal to video.publish_time on all 6 rows; not
//   projected, the video's own publish_time is), and six metric cells
//   (watch_cnt unit 5; pay_amt, refund_amt, live_pay_amt, search_pay_amt, lead_shop_pay_amt unit 3) each { value, last_value (the 7 days
//   before, same unit), out_period_ratio }. Inside the capture: live_pay_amt + search_pay_amt + lead_shop_pay_amt <= pay_amt and refund_amt <= pay_amt on
//   every row, so the four amount columns read as parts of / next to the video's pay amount; what each of them counts (the page's own column
//   labels were not captured) is NOT established beyond their names. The captured out_period_ratio was { unit: 6 } (no value) on every cell.
//
// Units: 3 = fen (the front end's PRICE: value × 0.01 as 元), 5 = count, 2 = TIME (epoch seconds here). Not compared with the page's display.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 概览 page (/shop/video/overview) asks GET /compass_api/config_center/data_range_v2 with data_type video_rebuild and path /shop/video/overview before it asks this request
// (capture video-overview.json, 2026-09-28: the configuration at record 84, video_list at 136), and the picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// The block reads the picker's value from the page store (content/static/js/async/3085.7fbcc48d.js @8260: the 概览 store's dateValue -> deps -> the video_list service; the picker: 168.1f1c3057.js module 99117; see
// video-common.mjs VIDEO_PICKERS). The 账号分析 page (/shop/video/self) sends the same request after ITS configuration (capture video-self.json: video_rebuild with path /shop/video/self at record 91, video_list at 123),
// and the two requests are the same: compared key by key in the raw captures (booleans only), they have the same keys in the same order and, apart from the page's own signature and log parameters, the same value for every
// key - account_type 1 and cart_type 1 included (ad_type 0 too), equal to what this command sends - and the two captured configuration answers (records 84 and 91) are identical as whole answers. So the filters do not tell
// the pages apart, and which page's picker this command takes is NOT decided by evidence: the 概览 page's is named because the endpoint is under /overview/ (a choice by name). The two pickers share the bizType and had the same
// last day with data at 02:44 (the facts file: all 38 pairs read that night had max_date 2026-10-08, the live list's aside); `dy compass date-windows --biz video_rebuild --path /shop/video/overview` and the same with
// `--path /shop/video/self` show whether they ever differ.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass video-list` with no arguments answered [SCHEMA_MISMATCH] 罗盘短视频列表 page 1: "data" is missing, not a list
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day; the platform's st was 0 and it gave no reason).
// It now reads the configuration first and alone (picker-window.mjs, through runList's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the list is asked, with its own error: nothing falls back to
// "yesterday" and nothing is retried. SEEN LIVE, with the configuration read first (page transport, read only, default arguments; the main window's runs of that night, kept outside the repository): exit 0 at 03:49 on
// 2026-10-10 with the window 2026-10-02 … 2026-10-08, and again at 04:07 (exit 0) - the platform accepted that window on this endpoint, which had answered "data" is missing to the clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: pages after the first; other days than those runs; the HTTP form (the configuration read included).
//
// Not seen: a page after the first, an empty list, a video with a status other than 1 (PUBLIC), an is_ad false video, another sort, account type or
// cart type. HTTP form: not yet checked.

import { LIST_OPTIONS, READ_HELP, READ_OPTIONS, entityCol, listHelp, metricCol, needId, runList, tableIn } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { VIDEO_PICKERS, pickerWindowHelp, productOf, seenWithPicker, videoOf } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/overview/video_list';
/** The 概览 page's date picker (video-common.mjs VIDEO_PICKERS; the header says why this one of the two pages'). */
export const PICKER = VIDEO_PICKERS.overview;
export const PAGE_SIZE = 10;
export const METRICS = Object.freeze(['watch_cnt', 'pay_amt', 'refund_amt', 'live_pay_amt', 'search_pay_amt', 'lead_shop_pay_amt']);
const WHAT = '罗盘短视频列表';

export const options = { ...LIST_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass video-list — 罗盘 短视频: the shop's own short videos and their sales, last 7 days (read only)

${listHelp(PAGE_SIZE)}${READ_HELP}
${pickerWindowHelp(PICKER, seenWithPicker('answered "data" is missing (st 0, no reason given)'),
    'The page\'s other filters are fixed to what its request carries: 自营账号 (account_type 1), 挂车 (cart_type 1), all ad types, all accounts (author_id ""), ordered by pay_amt, largest first. No other value has been seen sent to this endpoint, so none is offered.')}
Each row: video { videoId, title, publishTime (Beijing time; also publishTimestamp, the platform's epoch seconds), duration (the platform's
number, unit not stated), status / statusName (the front end's video enum: PUBLIC …), isEcom, isAd, author { authorId, name, shortId, fansCnt } },
product { productId, name, salePrice (the platform's number; unit not established for this cell) } and metrics — { value, unit, unitCode,
lastValue (the 7 days before), changeRatio, share, benchmark } for watch_cnt (count), pay_amt, refund_amt, live_pay_amt, search_pay_amt and
lead_shop_pay_amt (fen = 分, the page shows 元 = / 100). A metric of unit none has no figure (null, never 0). total is the platform's own count.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, pages after the first, an empty list, what the four sub-amounts count beyond their names, other days than those runs, the HTTP form (the configuration read included).
`;

const idOfRow = (row) => row?.cell_info?.video?.video?.video_id;

/** One page of the list, checked against the contract above. Exported for tests. */
export function videoPage(json, what = WHAT) {
    return tableIn(json, 'core_data_0', what, { id: idOfRow, idName: 'video id', columns: METRICS, paged: true });
}

/** One row as documented in the help. Exported for tests. */
export function videoRow(row) {
    return {
        video: videoOf(entityCol(row, 'video', 'video', WHAT), `${WHAT} video`, { withAd: true }),
        product: productOf(entityCol(row, 'product', 'product', WHAT), `${WHAT} product`),
        metrics: Object.fromEntries(METRICS.map((m) => [m, metricCol(row, m, WHAT)])),
    };
}

export function run(opts, ctx) {
    return runList(opts, ctx, {
        command: 'video-list', label: WHAT, path: PATH, pageSize: PAGE_SIZE, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        query: (page, pageSize, w) => ({
            page_no: String(page), page_size: String(pageSize), ...windowQuery(w), activity_id: '', account_type: '1', author_id: '', range_type: '0',
            cart_type: '1', ad_type: '0', index_selected: METRICS.join(','), sort_field: '',
        }),
        readPage: videoPage,
        rowKey: (row) => needId(idOfRow(row), WHAT, 'video id'),
        project: videoRow,
    });
}
