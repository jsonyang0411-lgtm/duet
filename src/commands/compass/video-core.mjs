// `compass video-core`: the core indicators of the shop's short videos for the last 7 days — sales, orders, exposure, refunds, ad spend and the sales that
// videos lead to the shop or to other places — 罗盘 内容 › 短视频 (概览 page /shop/video/overview, 账号分析 page /shop/video/self; CP-05). Read only.
//
// One endpoint, two requests the pages send (--scope): GET /compass_api/shop/video/account_analysis/core_index (captured 2026-09-28)
//   overview  on the 概览 page: begin_date / end_date (the page's 近7天 window), date_type 21, activity_id "", range_type 0, index_selected <18 indicators>,
//             account_type 0 (全部):  pay_amt,pay_cnt,product_show_cnt,refund_success_amt,ad_costed,settle_amt,trans_amt,trans_refund_amt,ad_costed_efficiency,
//             ad_costed_roi,ad_receive_amt,ad_receive_pay_refund_amt,live_pay_amt,search_pay_amt,lead_shop_pay_amt,lead_to_other_pay_amt,live_ad_costed,
//             live_ad_costed_efficiency
//   account   on the 账号分析 page: the same with account_type 1 (自营账号) and index_selected "" — the platform then answers its default 8 indicators: pay_amt,
//             pay_cnt, product_show_cnt, refund_success_amt, live_pay_amt, search_pay_amt, lead_shop_pay_amt, lead_to_other_pay_amt
// Only these two requests have been seen; no indicator, window or account-type option is offered.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { core_data_0: { compass_general_multi_index_card_value: { data: [ { <indicator>: {
//   index_value: { value, last_value?, out_period_ratio, benchmark } } } ], meta: [ { data_key, index_value: { index_display, index_name }, meta_code } ] }, … } } } }.
//   ONE data item; meta lists the indicators in the page's order and its data_key set equals the item's keys (18 = 18 and 8 = 8). Units in the overview capture: 3
//   (fen) for thirteen of the indicators (pay_amt, refund_success_amt, ad_costed, settle_amt, trans_amt, trans_refund_amt, ad_receive_amt, ad_receive_pay_refund_amt,
//   live_pay_amt, search_pay_amt, lead_shop_pay_amt, lead_to_other_pay_amt, live_ad_costed), 5 (count) for pay_cnt, product_show_cnt and ad_costed_efficiency, 4 (a
//   fraction) for ad_costed_roi, and live_ad_costed_efficiency was { unit 6 } (no value). Every benchmark was in its value's own unit; last_value was absent (unit 6) on the
//   indicators the platform had no previous figure for. What ad_costed_efficiency (a count-coded ratio: the settlement page's efficiency ratios use code 5 too), the two
//   "lead" amounts and the ad columns measure is NOT established beyond their names and the page's labels in meta.
// "No figure" comes in TWO forms (the main window's live read of 2026-10-10, key names only; 14 of the 18 indicators had their value cell): a value cell with a unit and no value (`{ unit }` - ad_costed_efficiency, ad_costed_roi
//   and live_ad_costed_efficiency there) and NO value cell at all (ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt: index_value held benchmark { unit, value }, last_value { unit } and
//   out_period_ratio { unit } only). Both are read as value null, never 0 - the second in unit none (there is no unit to report) - and the cells beside the value are checked as before; an index_value that is not an
//   object, a `value` that is there but is not a value cell (null, text, a list, a cell without a unit), a last_value in another unit than the value, or any other malformed cell is still SCHEMA_MISMATCH
//   (analysis-common.mjs metaCardIn / ownIndexValue, `valueOptional`).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). Each page asks GET /compass_api/config_center/data_range_v2 with data_type video_rebuild and its own path before it asks its request:
// the 概览 page (--scope overview, path /shop/video/overview; capture video-overview.json, 2026-09-28: the configuration at record 84, core_index at 100) and the 账号分析 page (--scope account, path
// /shop/video/self; video-self.json: the configuration at 91, core_index at 99). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// Each page reads the picker's value into its store (content/static/js/async/168.1f1c3057.js module 99117; shop_video_overview.d5d6bd50.js, shop_video_self.84df5e05.js; see video-common.mjs VIDEO_PICKERS).
// The blocks of these two requests (core_index) were not traced one by one in the page code: they are chosen by the capture - the request carries the page's one window, as every block of the page does.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass video-core` (the overview scope; the account scope was not run) answered [SCHEMA_MISMATCH] 罗盘短视频核心指标 pay_amt: the metric block has no value cell
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day; the platform's st was 0 and it gave no reason).
// It now reads the picker's configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request, the page's of the scope) and takes the window from it: the configuration's range
// for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's
// window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the card is asked, with its own
// error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, with the configuration read first (page transport, read only, default arguments - the overview scope; the main window's runs of that night, kept
// outside the repository): at 03:49 on 2026-10-10, and again at 04:07, the platform answered (st 0) and this command refused the answer - [SCHEMA_MISMATCH] 罗盘短视频核心指标 ad_costed: the metric block has no value cell. The
// first indicator without a value cell was no longer pay_amt (it was at 02:38) but ad_costed: four indicators (ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt) had an index_value with no value cell, the second
// form of "no figure" described above. That shape is read as no figure now.
// SEEN LIVE, the reading since the change: in the sweeps of the 罗盘 read commands that began at 05:22, at 07:47, at 09:14 and at 15:34 on 2026-10-10 (page transport, read only, default arguments - the overview scope;
// docs/VALIDATION.md sections 48, 49, 50 and 51; key names, nulls and counts only), exit 0 each time: the result held 18 indicators, seven of them with no figure (value null, unit code 6) - the four that had an
// index_value with no value cell at 03:49 and 04:07 (ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt) and ad_costed_efficiency, ad_costed_roi and live_ad_costed_efficiency. The result does not
// keep which of the platform's two forms of "no figure" an indicator had in those runs, so the form is not claimed: the four read as no figure each time.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: which of the two forms of "no figure" each of the seven indicators had in those runs (the result does not keep it); the account scope; the figures against the page; other days than those runs; the HTTP form (the configuration read included).
//
// Not seen: an indicator missing from meta, a second data item, another account type or index list. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, metaCardIn, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { VIDEO_PICKERS, accountPickerHelp, pickerWindowHelp, scopeOption } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/account_analysis/core_index';
export const OVERVIEW_INDEXES = Object.freeze([
    'pay_amt', 'pay_cnt', 'product_show_cnt', 'refund_success_amt', 'ad_costed', 'settle_amt', 'trans_amt', 'trans_refund_amt', 'ad_costed_efficiency', 'ad_costed_roi',
    'ad_receive_amt', 'ad_receive_pay_refund_amt', 'live_pay_amt', 'search_pay_amt', 'lead_shop_pay_amt', 'lead_to_other_pay_amt', 'live_ad_costed', 'live_ad_costed_efficiency',
]);
export const SCOPES = Object.freeze({
    overview: { accountType: '0', indexSelected: OVERVIEW_INDEXES.join(',') },
    account: { accountType: '1', indexSelected: '' },
});
/** The date picker of each scope's page (video-common.mjs VIDEO_PICKERS): the 概览 page's for overview, the 账号分析 page's for account. */
export const PICKERS = VIDEO_PICKERS;
const WHAT = '罗盘短视频核心指标';

export const options = { scope: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass video-core — 罗盘 短视频: the shop's short-video core indicators, last 7 days (read only)

  --scope <s>          overview (default: the 概览 page's request, all accounts, 18 indicators) | account (the 账号分析 page's request, 自营账号, the platform's default 8)
${READ_HELP}
${pickerWindowHelp(PICKERS.overview, 'Found live at 02:38 on 2026-10-10 (the platform\'s last day with data was 2026-10-08): this command, which then sent the clock\'s window (ending 2026-10-09), answered [SCHEMA_MISMATCH] 罗盘短视频核心指标 pay_amt: the metric block has no value cell. Seen live with the configuration read first (page transport, read only, default arguments - the overview scope): at 03:49 on 2026-10-10, and again at 04:07, the platform answered (st 0) and the command refused the answer - [SCHEMA_MISMATCH] 罗盘短视频核心指标 ad_costed: the metric block has no value cell: the first indicator without a value cell was no longer pay_amt but ad_costed, and four indicators (ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt) had an index_value with no value cell. Those are read as no figure now.',
    `range_type 0. One request per run after the configuration. ${accountPickerHelp()}`)}
Each indicator (in the page's own order, from the answer's meta): indicator (the platform's name), label (the page's own text), value with its unit — fen = 分, the
page shows 元 = / 100; count; ratio = a fraction; none = the platform sent no value ("-": a value cell of unit 6, or an index_value with no value cell at all, which the platform
also answers for an indicator with no figure), so value is null, never 0 — lastValue (the 7 days before), changeRatio
(较上周期), share and benchmark (the peer figure as a cell { value, unit, unitCode }; what peers it is computed from is not stated). Indicators whose meaning the page
labels but this project has not compared with its display — the ad columns and the two "lead" amounts — are passed on as the platform sends them.
There is no empty result: an answer without its card, with a second card item, or whose meta and item disagree is an error ([SCHEMA_MISMATCH], exit 1).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Seen live, the reading since the change: in the sweeps of the 罗盘 read commands that began at 05:22, at 07:47, at 09:14 and at 15:34 on 2026-10-10 (page transport, read only, default arguments - the
overview scope; docs/VALIDATION.md sections 48, 49, 50 and 51; key names, nulls and counts only), exit 0 each time: the result held 18 indicators, seven of them with no figure
(value null, unit code 6) - the four that had an index_value with no value cell at 03:49 and 04:07 (ad_costed, ad_receive_pay_refund_amt, live_ad_costed and trans_refund_amt) and ad_costed_efficiency,
ad_costed_roi and live_ad_costed_efficiency. The result does not keep which of the platform's two forms of "no figure" an indicator had in those runs, so the form is not claimed: the four
read as no figure each time.
Not verified: the page's display of any figure, other indicator lists or account types, the account scope, which of the two forms of "no figure" each of the seven indicators had in the live runs (the result does not keep it), other days than those runs, the HTTP form (the configuration read included).
`;

/** The indicators of one answer, checked against the contract above. Exported for tests. */
export function coreIndicators(json, what = WHAT) {
    return metaCardIn(json, 'core_data_0', what, { valueOptional: true }).items;
}

export function run(opts, ctx) {
    const scope = scopeOption(opts);
    const s = SCOPES[scope];
    return runRead(opts, ctx, {
        command: 'video-core', label: WHAT, path: PATH, window: 'last7', picker: PICKERS[scope], headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', range_type: '0', index_selected: s.indexSelected, account_type: s.accountType }),
        read: (json) => ({ indicators: coreIndicators(json) }),
        extra: () => ({ scope }),
    });
}
