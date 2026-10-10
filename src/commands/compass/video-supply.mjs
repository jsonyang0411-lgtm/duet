// `compass video-supply`: how many videos the shop published and how many got watched, split by account kind and by whether the video carries a
// product (挂车), last 7 days — 罗盘 内容 › 短视频 › 供给数据 (概览 page /shop/video/overview, 账号分析 page /shop/video/self; CP-05). Read only.
//
// Two pages, two endpoints, one row shape (--scope):
//   overview  GET /compass_api/shop/video/overview/supply_data          (captured 2026-09-28) begin_date / end_date (the page's 近7天 window),
//             date_type 21, activity_id "", account_type 0 (全部)
//   account   GET /compass_api/shop/video/account_analysis/supply_data  (captured 2026-09-28) the same with account_type 1 (自营账号)
// Only these values have been seen sent, so no other window, account type or filter is offered.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { core_data_0: { compass_general_table_value: { basic_meta, data:
//   [{ cell_info }…], meta: [] }, data_type } } } } — NO page_result: the table reports no total and has no paging. A row's cells: operate_type (text, the
//   platform's code: self_employed / bring_goods in the capture), is_bind (a number cell holding 1 or 0, the platform's flag — read as true / false by its
//   name; the page's label for it was not captured), and metric cells { value, last_value (same unit), out_period_ratio }: watch_cnt, published_item_cnt,
//   watched_item_cnt, bind_product_cnt (unit 5, count) and, on the overview only, bind_alc_product_cnt (count); published_item_cnt and bind_alc_product_cnt
//   also carry a benchmark (unit 5). The overview capture held one row per (operate_type, is_bind) — 4 rows; the account capture 2. What each count
//   counts (published / watched items, bound products, bind_alc_) is NOT established beyond the names.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). Each page asks GET /compass_api/config_center/data_range_v2 with data_type video_rebuild and its own path before it asks its request:
// the 概览 page (--scope overview, path /shop/video/overview; capture video-overview.json, 2026-09-28: the configuration at record 84, supply_data at 101) and the 账号分析 page (--scope account, path
// /shop/video/self; video-self.json: the configuration at 91, supply_data at 100). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before.
// Each page reads the picker's value into its store (content/static/js/async/168.1f1c3057.js module 99117; shop_video_overview.d5d6bd50.js, shop_video_self.84df5e05.js; see video-common.mjs VIDEO_PICKERS).
// The blocks of these two requests (supply_data) were not traced one by one in the page code: they are chosen by the capture - the request carries the page's one window, as every block of the page does.
// This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass video-supply` (the overview scope; the account scope was not run) worked (exit 0, one request) with the window 2026-10-03 … 2026-10-09 it computed from the clock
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
// Not seen: an empty table, a text other than self_employed / bring_goods in operate_type, is_bind other than 0 / 1. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, mismatch, runRead, tableIn } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { VIDEO_PICKERS, accountPickerHelp, flagCol, metricsOf, operateOf, pickerWindowHelp, scopeOption, seenWithPicker } from './video-common.mjs';

export const SCOPES = Object.freeze({
    overview: { path: '/compass_api/shop/video/overview/supply_data', accountType: '0', metrics: ['watch_cnt', 'published_item_cnt', 'watched_item_cnt', 'bind_product_cnt', 'bind_alc_product_cnt'] },
    account: { path: '/compass_api/shop/video/account_analysis/supply_data', accountType: '1', metrics: ['watch_cnt', 'published_item_cnt', 'watched_item_cnt', 'bind_product_cnt'] },
});
/** The date picker of each scope's page (video-common.mjs VIDEO_PICKERS): the 概览 page's for overview, the 账号分析 page's for account. */
export const PICKERS = VIDEO_PICKERS;
const WHAT = '罗盘短视频供给数据';

export const options = { scope: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass video-supply — 罗盘 短视频供给数据: videos published and watched by account kind and cart, last 7 days (read only)

  --scope <s>          overview (default: the 概览 page, all accounts) | account (the 账号分析 page, 自营账号)
${READ_HELP}
${pickerWindowHelp(PICKERS.overview, `${seenWithPicker('was accepted (accepted does not mean the page would have asked for that window)')} Only the overview scope (the default) was run.`,
    `The account filter is the one each page sends (overview: account_type 0; account: 1). One request per run after the configuration; the table has no total and no paging. ${accountPickerHelp()}`)}
Each row: operateType (the platform's code: self_employed, bring_goods …) with operateName (the home bundle's 自营 / 合作 / 全店), isBind (the platform's
0 / 1 flag read as false / true by its name) and metrics — { value, unit, unitCode, lastValue (the 7 days before), changeRatio, share, benchmark } for
watch_cnt, published_item_cnt, watched_item_cnt, bind_product_cnt and (overview only) bind_alc_product_cnt (all counts). A metric of unit none has no
figure (null, never 0). What each count counts is not established beyond its name. An empty table is an empty rows list.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, the account scope, an empty table, other operate types, other days than those runs, the HTTP form (the configuration read included).
`;

/** The rows of one answer for a scope, checked against the contract above. Exported for tests. */
export function supplyRows(json, scope, what = WHAT) {
    const { list } = tableIn(json, 'core_data_0', what, { columns: SCOPES[scope].metrics });
    return list.map((row) => ({
        ...operateOf(row, what), isBind: flagCol(row, 'is_bind', what), metrics: metricsOf(row, SCOPES[scope].metrics, what),
    }));
}

export function run(opts, ctx) {
    const scope = scopeOption(opts);
    const s = SCOPES[scope];
    return runRead(opts, ctx, {
        command: 'video-supply', label: WHAT, path: s.path, window: 'last7', picker: PICKERS[scope], headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', account_type: s.accountType }),
        read: (json) => {
            const rows = supplyRows(json, scope);
            const keys = new Set(rows.map((r) => `${r.operateType}/${r.isBind}`));
            if (keys.size !== rows.length) throw mismatch(WHAT, 'two rows carry the same operate type and cart flag');
            return { rows };
        },
        extra: () => ({ scope }),
    });
}

