// `compass trade-breakdown`: the 罗盘 交易分析 page's split of 成交金额 (income_amt) by 售卖类型 and 载体, last 7 days.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET /compass_api/shop/common/trade/pie_chart_v3
// with date_type 21 (近7天), begin_date = 6 days before the window's last day, end_date = that day (the page's date picker gives it: usually yesterday - see "Date rule"; "YYYY/MM/DD 00:00:00"),
// activity_id "", is_activity false, index_name income_amt, operate_type 0, content_type 0, traffic_channel 1,
// first_dim operate_type and second_dim content_type (the page's "看售卖类型 › 下拆载体" view; the front end also offers 看载体 and
// 看投放时段 views with other first_dim / second_dim values, which no request has been seen for). Only income_amt and this view
// are offered.
//
// Date rule: date_type 21 is the only window seen for THIS endpoint; no --date is offered.
// CHANGED 2026-10-10 - the window's dates are the page's date picker's, not the clock's. The 交易分析 page (全店成交分析) asks GET /compass_api/config_center/data_range_v2 with data_type shop_transaction_overview_v3 and
// path /shop/business-part ONCE, before any of its data requests (capture business-part.json, 2026-09-28: the configuration at record 94; core_index_v3 at 139, content_account_analysis/index_card_v3 at 168,
// core_trend_v3 at 171, this request at 172, terminal_list_v2 at 175 - all five with date_type 21 and the same begin / end), and its page code keeps ONE date for the whole page: the picker's hook (bizType
// shop_transaction_overview_v3) hands its value up through changeDate and the page's store keeps it as `date`, which the modules read (transaction/static/js/async/shop_business_analysis.b151fc57.js @65633,
// @66762, @77554, @72200). The picker ends its 近7天 window at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending
// yesterday by the clock; at 02:38 on 2026-10-10 that was refused: `dy compass trade-breakdown` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘交易构成: st <digits> — 日期校验失败 (found live,
// read only, in the main window's sweep of the 107 罗盘 read commands - 48 of them answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now
// reads the configuration first and alone (src/commands/compass/picker-window.mjs: one GET, the picker's own request) and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window says it too (latestDate,
// endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the chart is asked, with its own error:
// nothing falls back to "yesterday" and nothing is retried. SEEN LIVE: this command with the configuration read first, run with no arguments at about 03:48 and again at 04:06 on 2026-10-10 (page transport, read only; the main window's live results of that night, kept outside the repository):
// exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data) - the platform accepted it on this endpoint, which had refused the clock's window at 02:38 (st 100008); `compass trade`,
// the same page's core indicators, had been run that way at 03:11.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 50):
// the configuration's last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read for this picker.
//
// Answer (seen 2026-09-28): data.module_data.trade_core_index_pie_and_bar.compass_general_multi_index_card_value with
// basic_meta [{ index_name, index_display }] and data[0], which maps "<operate>#<content>#income_amt" (operate self_employed
// 自营 or bring_goods 合作; content live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他) and
// "<operate>#total" to { index_value: { value, value_ratio, last_value, last_period_change, out_period_ratio, benchmark,
// extra_value } }, each cell { unit, value }; 12 keys. Inside the capture the content pieces of each operate group added up
// to the group's total, and the two totals added up to the trade card's income_amt (trade.mjs), so value is the amount in the
// card's unit (fen) and value_ratio a fraction. Cells with no history answered only { value } (no last_value / ratio).
//
// Not seen: other indicators, other views, other windows, a group missing from the answer.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, breakdownRows, cardOf, moduleOf, windowQuery, windowResult } from './common.mjs';
import { pickerWindow } from './picker-window.mjs';

/** The date picker of the page this chart belongs to (交易分析 / 全店成交分析, /shop/business-part): its configuration is read first, and the window follows from it (see "Date rule" above). */
export const PICKER = Object.freeze({ biz: 'shop_transaction_overview_v3', path: '/shop/business-part' });
const LABEL = '罗盘交易构成';

/** The indicators whose breakdown request has been seen on this page. */
export const BREAKDOWN_INDEXES = Object.freeze(['income_amt']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-breakdown — 罗盘 交易分析: 成交金额 by 售卖类型 and 载体 for the last 7 days (read only)

  --index <name>       income_amt (the only indicator whose breakdown request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21 — the 7 days the page's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day
before) — 全店 · 不限载体 · 不限投放时段, split by 售卖类型 then 载体 (first_dim operate_type, second_dim content_type). The command reads the picker's date configuration first (GET
/compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes the configuration's own range for 近7天 (min_date … max_date) when it
sets both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday
(2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday (Beijing) one note says so
on stderr — [WINDOW_NOT_YESTERDAY], before the chart is asked — and the result's window says it too. A configuration that cannot be read (an error, a verification wall, a login that is gone, another
shape) ends the run before the chart request, with its own error: nothing falls back to "yesterday" and nothing is retried.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
No other window or view has been seen for this endpoint, so none is offered; the result's window says which one was read: { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with
data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. Each row: operate (self_employed 自营, bring_goods 合作) and content (live 直播, video 短视频,
product_card 商品卡, artc_video 图文, other_content 其他, or total) with value and its unit (fen = 分, the page shows
元 = value / 100), share = its fraction, and — where the platform sent them — lastValue, change, changeRatio and the peer
benchmark. A field the platform did not send is null (not 0). There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Seen live (no arguments, page transport, read only): with the configuration read first, at about 03:48 and again at 04:06 on 2026-10-10 - exit 0 each time, the window 2026-10-02 … 2026-10-08 (the 7 days ending 2026-10-08, the platform's last day with data);
the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 09:14 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 50): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: other indicators, windows and views; other days than those runs; HTTP (the configuration read for this picker included).
`;

/** The rows of one pie_chart_v3 answer, checked against the contract above. Exported for tests. */
export function breakdown(json) {
    const what = LABEL;
    const { values } = cardOf(moduleOf(json, 'trade_core_index_pie_and_bar', what), what);
    return breakdownRows(values, what);
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'income_amt';
    if (!BREAKDOWN_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${BREAKDOWN_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        // the page's date picker reads its configuration first and the chart waits for the window it gives: so does this command - one read, alone, before the chart's request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', LABEL);
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/pie_chart_v3',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', index_name: index, operate_type: '0', content_type: '0',
                traffic_channel: '1', first_dim: 'operate_type', second_dim: 'content_type',
            },
        });
        const json = await readJson(t, site, request, { what: LABEL });
        return {
            result: {
                site: site.id, command: 'trade-breakdown', window: windowResult(w), index, view: { firstDim: 'operate_type', secondDim: 'content_type' },
                ...(opts.raw ? { response: json } : { rows: breakdown(json) }),
            },
        };
    } finally {
        t.close();
    }
}
