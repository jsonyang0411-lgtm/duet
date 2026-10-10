// `compass settlement-ad-items`: the 罗盘 收支投放分析 table of short videos with their 广告消耗 and ad results, last 7 days.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/ad_analysis/item_list with date_type 21 (近7天), begin_date = 6 days before
// the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, author_id "" (no account filter),
// operate_type 0 (全店), ad_view 2 (AdCosted), content_type 2 (短视频), data_key trade_income_expense_ad_analysis, the page's 10
// columns in index_selected, page_no from 1 and page_size 5. The page sends no sort field (the column ad_costed_amt is the sorted
// one). The carrier the table lists is chosen on the page: content_type 2 is 短视频 in the shared enum (0 不限, 1 直播, 2 短视频,
// 3 商品卡, 4 其他, 5 图文); only 2 has been seen for this endpoint, so no carrier, account filter or sort is offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 结算分析 page's date pickers ask GET /compass_api/config_center/date_range_v3 with scene_key - not data_range_v2 - before
// the page's data requests (capture settlement.json, 2026-09-28: the configurations at records 62 and 68; this request at 109, with date_type 21 and the same window as the others), and this request belongs to the
// 投放分析 picker, scene trade_income_expense_ad_analysis (the table module (M.izN, @2175) takes the picker's value as the form's date_info); what the capture and the page code show, and what the answer holds, is in settlement-window.mjs's header. The picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass settlement-ad-items` with no
// arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘投放视频 page 1: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations of the 38 data_range_v2 pickers read at 02:44 said the
// last day with data was 2026-10-08, two days before the day). It now reads the scene's configuration first and alone (src/commands/compass/picker-window.mjs: one GET date_range_v3, the picker's own request, once for the whole table) and takes the window from it:
// the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another
// shape) ends the run before page 1 is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE (2026-10-10, page transport, read only; the main window's facts file and live results of that night, kept outside the repository): the date_range_v3 configuration of this scene was read once at 03:46 on 2026-10-10 (`dy api --execute`, one GET):
// st 0, the fields of a data_range_v2 answer, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08); and this command with the configuration read first, run with no arguments at 04:06 the same night: exit 0 with the window of this
// scene's picker, accepted by the platform on this endpoint, which had answered the clock's window with st 100008 at 02:38 (and still at 03:48, before the command was changed).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days than those runs; the HTTP form of the configuration read.
//
// Answer (seen 2026-09-28): data.module_data.ad_analysis_item_list.compass_general_table_value with basic_meta (ad_costed_amt is
// the sorted column, -1), data (rows), meta and page_result { page_no, page_size, total } (the total was above the request's page size, so the table spans more than one page). A row's
// cell_info holds entity_info { cell_type, video { video_id (string), video_title, publish_time (unix seconds), duration (a small
// number; its unit was not checked), video_status (int), is_ecom (boolean), account_type (int), play_url, video_cover, author { … } } },
// the 10 metric columns (index_values { value }) and viewable (a plain cell, unit 5, 0 or 1). Units: ad_costed_amt, ad_complex_com_amt and
// ad_receive_pay_refund_amt 3 = fen, the four ratios 4 = a fraction, ad_watch_cnt, ad_prod_show_ucnt and the efficiency ratio 5. The rows
// were ordered by ad_costed_amt descending. video_status and account_type are returned as the platform's codes.
//
// Not seen: other carriers, reading past the first page, other page sizes (5 is the only one seen, so it is also this command's cap),
// a row that is not a video.

import { LIST_OPTIONS, beijingTime, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    EFFICIENCY_NOTE, IDENTITY_NOTE, PROJECTION_NOTE, at, mismatch, metricColumn, moduleOf, optBool, optNumber, optString, plainColumn, tableListHelp, tablePaging,
    tableOf, windowQuery, windowResult,
} from './common.mjs';
import { pickerWindow } from './picker-window.mjs';
import { AD_PICKER } from './settlement-window.mjs';

/** The date picker this command's request belongs to: the 结算分析 page's 投放分析 picker, asked through date_range_v3 with scene_key (settlement-window.mjs) - its configuration is read first, and the window follows
 * from it (see "CHANGED" above). */
export const PICKER = AD_PICKER;
const LABEL = '罗盘投放视频';

/** The page's 10 columns, in its order. */
export const AD_ITEM_COLUMNS = Object.freeze([
    'ad_costed_amt', 'ad_receive_amt_ratio', 'ad_complex_com_amt', 'ad_watch_cnt', 'ad_prod_show_ucnt', 'ad_prod_show_click_ucnt_ratio',
    'ad_receive_pay_refund_amt', 'ad_receive_refund_amt_ratio', 'ad_costed_efficiency_ratio_without_refund',
    'comprehensive_ad_costed_expense_ratio_without_refund',
]);

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-ad-items — 罗盘 收支投放分析: short videos with their 广告消耗 and ad results (read only)

${tableListHelp(5)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店, no account filter, ad_view 2 (AdCosted), carrier 短视频 (content_type 2), the page's own order (ad_costed_amt descending in the capture). The command reads the picker's date configuration first (GET /compass_api/config_center/date_range_v3, scene_key ${PICKER.sceneKey} — the 结算分析 page's pickers ask this endpoint, not data_range_v2;
one request, before page 1, alone, once for the whole table) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at
02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before page 1 — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
page 1, with its own error: nothing falls back to "yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/date_range_v3 --query '{"scene_key":"${PICKER.sceneKey}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window, carrier or filter has been seen for this endpoint, so none is offered; --page-size is at most 5 (the page's own) and a bare run is one request after the configuration, the page's first view
(complete false: there is more; raise --max-pages or --limit).
Each row: videoId, title, publishTime (Beijing time), duration (the platform's number, unit not checked), status and accountType
(the platform's codes), ecom, viewable (from the plain cell: 1 true, 0 false, anything else is an error), and metrics{} named as the
platform names them, each with value and its unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction; count = the
platform's code 5, see below). A field the platform did not send (absent or null) is null; one of another type than the capture
showed is [SCHEMA_MISMATCH]. The video's cover, play link and author are in --raw only. An empty rows list with complete true is the
platform's own empty table; a missing or malformed list, row id or total is an error ([SCHEMA_MISMATCH], exit 1), never an empty result.
${EFFICIENCY_NOTE}
${IDENTITY_NOTE}
${PROJECTION_NOTE}
Seen live (page transport, read only): this scene's date_range_v3 configuration, read once at 03:46 on 2026-10-10 (dy api, one GET): st 0, the data_range_v2 fields, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08);
and this command with the configuration read first, run with no arguments at 04:06 that night: exit 0 with the window of this scene's picker, accepted on this endpoint, which had answered the old command's clock window
with st 100008 at 02:38 (and still at 03:48, before the command was changed).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows and carriers, more than one page; other days than those runs; HTTP (the configuration read included).
`;

const videoId = (r) => at(r, 'cell_info.entity_info.video.video_id');

/** One page of the table: rows and the table's total. Exported for tests. */
export function adItemPage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'ad_analysis_item_list', what), what, { id: videoId });
    return { list, total };
}

export function adItemRow(r, what = LABEL) {
    const info = r.cell_info;
    const v = at(r, 'cell_info.entity_info.video');
    const publishTime = optNumber(v, 'publish_time', what);
    const viewable = plainColumn(info, 'viewable', what);
    if (viewable !== null && viewable.value !== null && viewable.value !== 0 && viewable.value !== 1) throw mismatch(what, 'viewable is neither 0 nor 1');
    return {
        videoId: v.video_id,
        title: optString(v, 'video_title', what),
        publishTime: publishTime === null ? null : beijingTime(publishTime),
        duration: optNumber(v, 'duration', what),
        status: optNumber(v, 'video_status', what),
        accountType: optNumber(v, 'account_type', what),
        ecom: optBool(v, 'is_ecom', what),
        viewable: viewable === null || viewable.value === null ? null : viewable.value === 1,
        metrics: Object.fromEntries(AD_ITEM_COLUMNS.map((c) => [c, metricColumn(info, c, what)])),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 5 });
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the table waits for the window it gives: so does this command - one read, alone, before page 1, for the whole table
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const list = await readList({
            name: LABEL, ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${LABEL} page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/common/trade/income_expense/ad_analysis/item_list',
                    query: {
                        author_id: '', index_selected: AD_ITEM_COLUMNS.join(','), page_no: String(page), page_size: String(pageSize), ad_view: '2',
                        operate_type: '0', content_type: '2', ...windowQuery(w), activity_id: '', is_activity: 'false', data_key: 'trade_income_expense_ad_analysis',
                    },
                });
                return adItemPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: videoId,
            project: opts.raw ? null : adItemRow,
        });
        return {
            result: {
                site: site.id, command: 'settlement-ad-items', window: windowResult(w),
                filters: { operateType: 0, operateName: '全店', adView: 2, adViewName: 'AdCosted', contentType: 2, contentName: '短视频' },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
