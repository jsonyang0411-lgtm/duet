// `compass settlement-ads`: the 罗盘 收支投放分析 card — 广告消耗 by 售卖类型 and 载体 with each one's efficiency, last 7 days.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/ad_analysis/index_card with date_type 21 (近7天), begin_date = 6 days before
// the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, author_id "" (no account filter),
// operate_type 0 (全店), ad_view 2 and data_key trade_income_expense_ad_analysis. The page's front-end enum for ad_view is
// 1 AdCost, 2 AdCosted (and it forces 1 for 实时); only 2 has been seen, so it is the only value offered, and no account filter is.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 结算分析 page's date pickers ask GET /compass_api/config_center/date_range_v3 with scene_key - not data_range_v2 - before
// the page's data requests (capture settlement.json, 2026-09-28: the configurations at records 62 and 68; this request at 99, with date_type 21 and the same window as the others), and this request belongs to the
// 投放分析 picker, scene trade_income_expense_ad_analysis (the card module (M.ixj, @12749) takes the picker's value as the form's date_info); what the capture and the page code show, and what the answer holds, is in settlement-window.mjs's header. The picker ends its 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass settlement-ads` with no
// arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘收支投放分析: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations of the 38 data_range_v2 pickers read at 02:44 said the
// last day with data was 2026-10-08, two days before the day). It now reads the scene's configuration first and alone (src/commands/compass/picker-window.mjs: one GET date_range_v3, the picker's own request) and takes the window from it:
// the configuration's range for 近7天 (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr
// ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another
// shape) ends the run before the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE (2026-10-10, page transport, read only; the main window's facts file and live results of that night, kept outside the repository): the date_range_v3 configuration of this scene was read once at 03:46 on 2026-10-10 (`dy api --execute`, one GET):
// st 0, the fields of a data_range_v2 answer, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08); and this command with the configuration read first, run with no arguments at 04:06 the same night: exit 0 with the window of this
// scene's picker, accepted by the platform on this endpoint, which had answered the clock's window with st 100008 at 02:38 (and still at 03:48, before the command was changed).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days than those runs; the HTTP form of the configuration read.
//
// Answer (seen 2026-09-28): data.module_data.get_ad_analysis_index_card.compass_general_multi_index_card_value with basic_meta
// and data[0], which maps "<operate>#<content>#all_region_ad_costed_amt" (operate all, self_employed 自营 or bring_goods 合作;
// content all, live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他; 18 keys) to { index_value: { value,
// value_ratio, out_period_ratio? }, extension: { "<key>_trend": chart, "<key without _amt>_efficiency_ratio_without_refund":
// index_values (unit 5), "..._expense_ratio_without_refund": index_values (unit 4), "..._ad_income_amt_ratio": one value cell (unit 4)
// } }. Inside the capture the all#all amount equalled the settlement card's ad_costed_amt for the same window (settlement.mjs) and
// the content pieces, like the two operate groups, added up to it, so value is an amount in fen (unit 3), value_ratio a fraction.
// The trend charts are not projected (--raw has them). What the efficiency and expense ratios are named after on the page (the
// page's tooltip describes the expense ratio as ad cost / (ad-driven sales − their refunds)) was not checked against a screen.
//
// Not seen: other ad_view values, an account filter, a key missing from the answer.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { EFFICIENCY_NOTE, PROJECTION_NOTE, breakdownRows, cardOf, moduleOf, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';
import { AD_PICKER } from './settlement-window.mjs';

/** The date picker this command's request belongs to: the 结算分析 page's 投放分析 picker, asked through date_range_v3 with scene_key (settlement-window.mjs) - its configuration is read first, and the window follows
 * from it (see "CHANGED" above). */
export const PICKER = AD_PICKER;
const LABEL = '罗盘收支投放分析';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-ads — 罗盘 收支投放分析: 广告消耗 by 售卖类型 and 载体 with efficiency ratios (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店, no account filter, ad_view 2 (AdCosted). The command reads the picker's date configuration first (GET /compass_api/config_center/date_range_v3, scene_key ${PICKER.sceneKey} — the 结算分析 page's pickers ask this endpoint, not data_range_v2;
one request, before any other, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at
02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」. When the window does not end yesterday (Beijing) one note says so on stderr —
[WINDOW_NOT_YESTERDAY], before the card is asked — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
dy api --site compass --path /compass_api/config_center/date_range_v3 --query '{"scene_key":"${PICKER.sceneKey}"}' --header "x-e2e-platform: compass" --header "Agw-Js-Conv: str" --execute shows what the page reads (a read).
The result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }.
No other window or view has been seen for this endpoint, so none is offered. Each row: operate (all,
self_employed 自营, bring_goods 合作) and content (all, live 直播, video 短视频, product_card 商品卡, artc_video 图文,
other_content 其他) with the ad cost value and its unit (fen = 分, the page shows 元 = value / 100), share = its fraction,
changeRatio where the platform sends one, and extension[] — the entry's efficiency ratio (unit count = the platform's code for a
money-to-money ratio), expense ratio (a fraction) and income share, each { name, value, unit }. A field the platform did not
send is null (not 0); the trend charts are in --raw only. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
${EFFICIENCY_NOTE}
Seen live (page transport, read only): this scene's date_range_v3 configuration, read once at 03:46 on 2026-10-10 (dy api, one GET): st 0, the data_range_v2 fields, max_date 2026-10-08, an entry of its own for 近1天 and for 近7天 (2026-10-02 … 2026-10-08);
and this command with the configuration read first, run with no arguments at 04:06 that night: exit 0 with the window of this scene's picker, accepted on this endpoint, which had answered the old command's clock window
with st 100008 at 02:38 (and still at 03:48, before the command was changed).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows, views and account filters; other days than those runs; HTTP (the configuration read included).
`;

/** The rows of one ad_analysis/index_card answer, checked against the contract above. Exported for tests. */
export function adRows(json) {
    const what = LABEL;
    const { values } = cardOf(moduleOf(json, 'get_ad_analysis_index_card', what), what);
    return breakdownRows(values, what, { extension: true });
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the card waits for the window it gives: so does this command - one read, alone, before the request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense/ad_analysis/index_card',
            query: { ...windowQuery(w), activity_id: '', is_activity: 'false', author_id: '', operate_type: '0', ad_view: '2', data_key: 'trade_income_expense_ad_analysis' },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        return {
            result: {
                site: site.id, command: 'settlement-ads', window: windowResult(w), filters: { operateType: 0, operateName: '全店', adView: 2, adViewName: 'AdCosted' },
                ...(opts.raw ? { response: json } : { rows: adRows(json) }),
            },
        };
    } finally {
        t.close();
    }
}
