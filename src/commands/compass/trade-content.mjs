// `compass trade-content`: the 罗盘 交易分析 content/account card — 成交金额 by 售卖类型 and 载体 with each one's ad cost and settlement.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/content_account_analysis/index_card_v3 with date_type 21 (近7天), begin_date = 6 days before
// the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"), activity_id "", select_ad_cost ad_costed_amt, select_transaction_index
// income_amt, view_dim_order 1 and data_key trade_shop_transaction_analysis. The request carries no operate_type, content_type or
// traffic_channel. Only these values have been seen for this endpoint, so nothing is offered. The page's table under the card
// (content_list_v3, one row per live account with a summary row) is not read by this command.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 交易分析 page (全店成交分析) asks GET /compass_api/config_center/data_range_v2 with data_type shop_transaction_overview_v3 and
// path /shop/business-part ONCE, before any of its data requests (capture business-part.json, 2026-09-28: the configuration at record 94; core_index_v3 at 139, this request at 168, core_trend_v3 at 171,
// pie_chart_v3 at 172, terminal_list_v2 at 175 - all five with date_type 21 and the same begin / end), and its page code keeps ONE date for the whole page: the picker's hook (bizType
// shop_transaction_overview_v3) hands its value up through changeDate and the page's store keeps it as `date`, which the modules read (transaction/static/js/async/shop_business_analysis.b151fc57.js @65633,
// @66762, @77554, @72200). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending
// yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass trade-content` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘交易内容分析: st <digits> — 日期校验失败 (found live,
// read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now
// reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the card is asked, with its own error:
// nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008); `compass trade`,
// the same page's core indicators, had been run that way at 03:11.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker.
//
// Answer (seen 2026-09-28): data.module_data.get_trade_content_account_analysis_index_card_v3.compass_general_multi_index_card_value
// with basic_meta and data[0], which maps "<operate>#<content>#income_amt" (operate all, self_employed 自营 or bring_goods 合作;
// content all, live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他; 18 keys) to { index_value: { value,
// value_ratio?, out_period_ratio?, benchmark?, extra_value }, extension: { "<key without _income_amt>#ad_costed_amt": index_values,
// "...#settlement_amt": index_values, "...#income_amt_trend": chart } }. Inside the capture every key it shares with the trade
// pie (trade-breakdown.mjs) had the same value (10 of 10), and the ad cost of an entry equalled the settlement-ads figure for
// the same key (settlement-ads.mjs), so value is an amount in fen (unit 3). The trend charts are not projected (--raw has them).
//
// Not seen: other filters, a key missing from the answer.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, breakdownRows, cardOf, moduleOf, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this card belongs to (交易分析 / 全店成交分析, /shop/business-part): its configuration is read first, and the window follows from it (see "Date rule" above). */
export const PICKER = Object.freeze({ biz: 'shop_transaction_overview_v3', path: '/shop/business-part' });
const LABEL = '罗盘交易内容分析';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-content — 罗盘 交易分析: 成交金额 by 售卖类型 and 载体 with ad cost and settlement (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before). The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and
takes the configuration's own range for 近7天 (min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at
02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was
2026-10-08. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the card is asked — and the result's window says it too. A configuration that cannot
be read (an error, a verification wall, a login that is gone, another shape) ends the run before the card request, with its own error: nothing falls back to "yesterday" and nothing is retried.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window or filter has been seen for this endpoint, so none is offered; the result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with
data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. Each row: operate (all, self_employed 自营, bring_goods 合作) and content (all,
live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他) with the income value and its unit (fen = 分,
the page shows 元 = value / 100), share = its fraction where sent, changeRatio and the peer benchmark where sent, and
extension[] — the entry's ad cost and settlement ({ name, value, unit, … }). A field the platform did not send is null (not 0);
the trend charts are in --raw only. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other windows and filters; other days than those runs; HTTP (the configuration read for this picker included).
`;

/** The rows of one index_card_v3 answer, checked against the contract above. Exported for tests. */
export function contentCardRows(json) {
    const what = LABEL;
    const { values } = cardOf(moduleOf(json, 'get_trade_content_account_analysis_index_card_v3', what), what);
    return breakdownRows(values, what, { extension: true });
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the card waits for the window it gives: so does this command - one read, alone, before the card's request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/content_account_analysis/index_card_v3',
            query: {
                activity_id: '', ...windowQuery(w), select_ad_cost: 'ad_costed_amt', select_transaction_index: 'income_amt', view_dim_order: '1',
                data_key: 'trade_shop_transaction_analysis',
            },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        return { result: { site: site.id, command: 'trade-content', window: windowResult(w), ...(opts.raw ? { response: json } : { rows: contentCardRows(json) }) } };
    } finally {
        t.close();
    }
}
