// `compass video-distribution`: how the shop's short-video pay amount splits — by account kind (概览 page 账号分布) or by cart (账号分析 page 挂车分布),
// each further split into advertised / not advertised videos, last 7 days — 罗盘 内容 › 短视频 (CP-05). Read only.
//
// Two pages, two endpoints, one shape (--scope):
//   overview  GET /compass_api/shop/video/overview/account_distribution    (captured 2026-09-28) begin_date / end_date (the page's 近7天 window),
//             date_type 21, activity_id "", index_selected pay_amt, range_type 0, with_channel true, account_type 0 (全部)
//   account   GET /compass_api/shop/video/account_analysis/cart_distribution (captured 2026-09-28) the same with account_type 1 (自营账号)
// Only these values have been seen sent, so no other indicator, window or account type is offered.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { core_data_0: { compass_general_table_value: { basic_meta, data: [{ cell_info,
//   children: [{ cell_info }…] }…], meta: [] }, data_type } } } } — no page_result. A top row's cells: operate_type (text: self_employed / bring_goods in the
//   capture) on the overview, is_bind (a number cell, 1 in the capture) on the account page, and pay_amt = { value (unit 3, fen), value_ratio (unit 4, the row's share
//   of the total) }. Each row's children split it: ad_type (text, the platform's label for advertised / not advertised) and the same pay_amt block. Inside
//   both captures the top rows' value_ratio summed to 1 and each row's pay_amt equalled the sum of its children's — which is what "split" means here.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). Each page asks GET /compass_api/config_center/data_range_v2 with data_type video_rebuild and its own path before it asks its request:
// the 概览 page (--scope overview, path /shop/video/overview; capture video-overview.json, 2026-09-28: the configuration at record 84, account_distribution at 116) and the 账号分析 page (--scope account, path
// /shop/video/self; video-self.json: the configuration at 91, cart_distribution at 104). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// Each page reads the picker's value into its store (content/static/js/async/168.1f1c3057.js module 99117; shop_video_overview.d5d6bd50.js, shop_video_self.84df5e05.js; see video-common.mjs VIDEO_PICKERS).
// The blocks of these two requests (account_distribution, cart_distribution) were not traced one by one in the page code: they are chosen by the capture - the request carries the page's one window, as every block of the page does.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass video-distribution` (the overview scope; the account scope was not run) worked (exit 0, one request) with the window 2026-10-03 … 2026-10-09 it computed from the clock
// (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). The platform accepted that window, whose last day (2026-10-09) was after its last day with data - accepted does not mean the page would have asked for it.
// It now reads the picker's configuration first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request, the page's of the scope) and takes the window from it: the configuration's range
// for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's
// window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the table is asked, with its own
// error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, with the configuration read first (page transport, read only, default arguments - the overview scope; the main window's runs of that night, kept
// outside the repository): exit 0 at 03:49 on 2026-10-10 with the window 2026-10-02 … 2026-10-08, and again at 04:07 (exit 0) - the platform accepted that window on this endpoint, as it had the clock's at 02:38.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: the account scope; other days than those runs; the HTTP form (the configuration read included).
//
// Not seen: an empty table, a row without children, a grandchild, another operate_type. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, column, mismatch, ownMetric, runRead, tableIn, textCol } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { VIDEO_PICKERS, accountPickerHelp, childrenOf, flagCol, operateOf, pickerWindowHelp, scopeOption, seenWithPicker } from './video-common.mjs';

export const SCOPES = Object.freeze({
    overview: { path: '/compass_api/shop/video/overview/account_distribution', accountType: '0', keyed: 'operate' },
    account: { path: '/compass_api/shop/video/account_analysis/cart_distribution', accountType: '1', keyed: 'bind' },
});
/** The date picker of each scope's page (video-common.mjs VIDEO_PICKERS): the 概览 page's for overview, the 账号分析 page's for account. */
export const PICKERS = VIDEO_PICKERS;
const WHAT = '罗盘短视频成交分布';

export const options = { scope: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass video-distribution — 罗盘 短视频: the split of the short-video pay amount by account kind or cart, last 7 days (read only)

  --scope <s>          overview (default: the 概览 page's 账号分布, all accounts, by account kind) | account (the 账号分析 page's 挂车分布, 自营账号, by cart)
${READ_HELP}
${pickerWindowHelp(PICKERS.overview, `${seenWithPicker('was accepted (accepted does not mean the page would have asked for that window)')} Only the overview scope (the default) was run.`,
    `Indicator pay_amt only — the only values seen sent. One request per run after the configuration; the table has no total and no paging. ${accountPickerHelp()}`)}
Each row: operateType / operateName (overview: the platform's code and the home bundle's name) or isBind (account: the platform's 0 / 1 flag read as
false / true by its name), payAmt { value (fen = 分, the page shows 元 = / 100), share (a fraction of the total) } and children — the row split by ad
kind: [{ adType (the platform's own label), payAmt }]. In the captures the row shares summed to 1 and each row's amount equalled the sum of its children's.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, the account scope, an empty table, rows without children, other days than those runs, the HTTP form (the configuration read included).
`;

/** A pay_amt cell block: { value, share } — the amount (fen) and its share of the total; both null when the cell carries none (unit 6). */
function payOf(row, what) {
    const m = ownMetric(column(row, 'pay_amt', what), `${what} pay_amt`);
    return { value: m.value, unit: m.unit, unitCode: m.unitCode, share: m.share };
}

/** The rows of one answer for a scope, checked against the contract above. Exported for tests. */
export function distributionRows(json, scope, what = WHAT) {
    const { list } = tableIn(json, 'core_data_0', what, { columns: ['pay_amt'] });
    const rows = list.map((row) => ({
        ...(SCOPES[scope].keyed === 'operate' ? operateOf(row, what) : { isBind: flagCol(row, 'is_bind', what) }),
        payAmt: payOf(row, what),
        children: childrenOf(row, what, (child, w) => ({ adType: textCol(child, 'ad_type', w), payAmt: payOf(child, w) })),
    }));
    const keys = rows.map((r) => (r.operateType ?? String(r.isBind)));
    if (new Set(keys).size !== keys.length) throw mismatch(what, 'two rows carry the same key');
    return rows;
}

export function run(opts, ctx) {
    const scope = scopeOption(opts);
    const s = SCOPES[scope];
    return runRead(opts, ctx, {
        command: 'video-distribution', label: WHAT, path: s.path, window: 'last7', picker: PICKERS[scope], headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', index_selected: 'pay_amt', range_type: '0', with_channel: 'true', account_type: s.accountType }),
        read: (json) => ({ rows: distributionRows(json, scope) }),
        extra: () => ({ scope }),
    });
}

