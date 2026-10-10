// `compass video-flow-source`: where the views and sales of the shop's short videos came from — advertised / not advertised, and within each the traffic
// channel — last 7 days — 罗盘 内容 › 短视频 › 流量来源 (账号分析 page /shop/video/self; CP-05). Read only.
//
// Same request the page sends (captured 2026-09-28; the 概览 page's capture is the same request): GET /compass_api/shop/video/account_analysis/flow_source
//   date_type 21, begin_date / end_date "YYYY/MM/DD 00:00:00" (the page's 近7天 window), activity_id "", account_type 1 (自营账号), range_type 0, author_id "",
//   page_no 1, page_size 20, index_selected watch_cnt,product_show_cnt,product_click_cnt,pay_amt,pay_cnt,gpm,live_pay_amt,live_watch_cnt,live_pay_cnt,
//   sort_field product_show_cnt, with_channel true, is_asc false, cart_type 1 (挂车: the front end's IS_CART, video-common.mjs).
// Only these values have been seen sent, so no filter, sort or window option is offered. ONE request per run: the table reports no total (no page_result), the
// page asks for page 1 of 20 and the answer held far fewer rows; a full page of 20 rows would be reported as not complete.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { table: { compass_general_table_value: { basic_meta, data: [{ cell_info, children? }…],
//   meta: [] } } } } } — note the module key is "table". A top row (one per ad kind: 2 in the capture): ad_type (text: the platform's label), channel_name (text), is_ad (a
//   number cell, 1 / 0) and nine metric cells { value, benchmark, value_ratio? }: watch_cnt, product_show_cnt, product_click_cnt, pay_cnt, live_watch_cnt, live_pay_cnt (unit
//   5, count), pay_amt, live_pay_amt, gpm (unit 3, fen; gpm is amount per thousand exposures by its name); value_ratio (unit 4) on watch_cnt, pay_amt, live_pay_amt. The advertised
//   row carried five children — one per channel: channel_code (text: general_search, homepage_hot, homepage_follow, other_profile, other in the capture), channel_name and the
//   same nine metric cells without a benchmark; a child's gpm was { unit 3 } with no number on three of them (no exposures). What the live_* columns count
//   (video-side live figures?) is NOT established beyond their names.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 账号分析 page (/shop/video/self) asks GET /compass_api/config_center/data_range_v2 with data_type video_rebuild and path /shop/video/self before it asks this request
// (capture video-self.json, 2026-09-28: the configuration at record 91, flow_source at 121), and the picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// The page reads the picker's value into its store (content/static/js/async/shop_video_self.84df5e05.js: the 账号分析 store's dateValue, accountType SELF_EMPLOY by default; the picker: 168.1f1c3057.js module 99117; see
// video-common.mjs VIDEO_PICKERS). The 概览 page sends this endpoint too (capture video-overview.json: video_rebuild with path /shop/video/overview at record 84, flow_source at 133) - its 流量来源 block takes the date from
// its store as well (4973.337f0cd6.js) and lets the user choose the account / cart filter (7389.e4fca171.js video_filter). And the two requests are the same: compared key by key in the raw captures (booleans only), they have
// the same keys in the same order and, apart from the page's own signature and log parameters, the same value for every key - account_type 1 and cart_type 1 included, equal to what this command sends - and the two captured
// configuration answers (records 84 and 91) are identical as whole answers. So the filters do not tell the pages apart, and which page's picker this command takes is NOT decided by evidence: the 账号分析 page's is named
// because the endpoint is under /account_analysis/ (a choice by name). The two pickers share the bizType and had the same last day with data at 02:44; `dy compass date-windows --biz video_rebuild --path /shop/video/self`
// and the same with `--path /shop/video/overview` show whether they ever differ.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass video-flow-source` with no arguments worked (exit 0, one request) with the window 2026-10-03 … 2026-10-09 it computed from the clock
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). The platform accepted that window, whose last day (2026-10-09) was after its last day with data - accepted does not mean the page would have asked for it.
// It now reads the configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the table is asked, with its own error: nothing falls back to
// "yesterday" and nothing is retried. SEEN LIVE, with the configuration read first (page transport, read only, default arguments; the main window's runs of that night, kept outside the repository): exit 0 at 03:49 on
// 2026-10-10 with the window 2026-10-02 … 2026-10-08, and again at 04:07 (exit 0) - the platform accepted that window on this endpoint, as it had the clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days than those runs; the HTTP form (the configuration read included).
//
// Not seen: an empty table, more than two top rows, a grandchild, another channel code. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, mismatch, runRead, tableIn, textCol } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { VIDEO_PICKERS, childrenOf, flagCol, metricsOf, pickerWindowHelp, seenWithPicker } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/account_analysis/flow_source';
export const PAGE_SIZE = 20;
/** The 账号分析 page's date picker (video-common.mjs VIDEO_PICKERS; the header says why this one of the two pages'). */
export const PICKER = VIDEO_PICKERS.account;
export const METRICS = Object.freeze(['watch_cnt', 'product_show_cnt', 'product_click_cnt', 'pay_amt', 'pay_cnt', 'gpm', 'live_pay_amt', 'live_watch_cnt', 'live_pay_cnt']);
const WHAT = '罗盘短视频流量来源';

export const options = { ...READ_OPTIONS };

export const help = `dy compass video-flow-source — 罗盘 短视频流量来源: views and sales of the shop's videos by ad kind and channel, last 7 days (read only)

${READ_HELP}
${pickerWindowHelp(PICKER, seenWithPicker('was accepted (accepted does not mean the page would have asked for that window)'),
    '自营账号 (account_type 1), 挂车 (cart_type 1), all accounts (author_id ""), sorted by product_show_cnt — the only values seen sent to this endpoint, so no other is offered. One page-1 request per run (page 1 of 20) after the configuration; the table has no total.')}
Each row: adType (the platform's label), channelName, isAd (the platform's 0 / 1 flag read as false / true), metrics — { value, unit, unitCode, lastValue,
changeRatio, share, benchmark } for watch_cnt, product_show_cnt, product_click_cnt, pay_cnt, live_watch_cnt, live_pay_cnt (count), pay_amt, live_pay_amt, gpm (fen
= 分, the page shows 元 = / 100) — and children, one per traffic channel: { channelCode, channelName, metrics }. A metric of unit none, or a fen cell with no number
(no exposures), has value null (never 0). complete is false when the page came back full (20 rows: there may be more). What the live_* columns count is not
established beyond their names.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, an empty table, more than two top rows, other channel codes, other days than those runs, the HTTP form (the configuration read included).
`;

/** The rows of one answer, checked against the contract above. Exported for tests. */
export function flowRows(json, what = WHAT) {
    const { list } = tableIn(json, 'table', what, { columns: METRICS });
    const rows = list.map((row) => ({
        adType: textCol(row, 'ad_type', what), channelName: textCol(row, 'channel_name', what), isAd: flagCol(row, 'is_ad', what),
        metrics: metricsOf(row, METRICS, what),
        children: childrenOf(row, what, (child, w) => ({ channelCode: textCol(child, 'channel_code', w), channelName: textCol(child, 'channel_name', w), metrics: metricsOf(child, METRICS, w) })),
    }));
    const keys = rows.map((r) => String(r.isAd));
    if (new Set(keys).size !== keys.length) throw mismatch(what, 'two top rows carry the same ad flag');
    return rows;
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'video-flow-source', label: WHAT, path: PATH, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        query: (w) => ({
            ...windowQuery(w), activity_id: '', account_type: '1', range_type: '0', author_id: '', page_no: '1', page_size: String(PAGE_SIZE),
            index_selected: METRICS.join(','), sort_field: 'product_show_cnt', with_channel: 'true', is_asc: 'false', cart_type: '1',
        }),
        read: (json) => {
            const rows = flowRows(json);
            return { complete: rows.length < PAGE_SIZE, rows };
        },
    });
}
