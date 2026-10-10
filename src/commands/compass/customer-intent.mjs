// `compass customer-intent`: what the shop's customers came to the customer service for over the last 30 days — the count of manual (human) conversations and its split
// by first-level intent (product, after-sales, logistics, shop / activity, deal, order, other, unclassified) — 罗盘 体验 › 客服分析 (page /shop/service/customer-analysis;
// CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/customer_analysis/core_data_intent
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending the last day the platform has data for - yesterday on the capture's day), activity_id "", customer_type 1.
//   Only these values have been seen sent (customer_type 1 has no name in the code that was read).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 客服分析 page asks GET /compass_api/config_center/data_range_v2 with data_type
// shop_promise_customer_analysis and path /shop/service/customer-analysis before it asks this card (capture customer.json, 2026-09-28: the configuration at record 77, this card at 94; the
// page code feeds the card - async/shop_customerServiceAnalysis.6afd64f1.js @54785 and @57547, GET core_data_intent with the page context's commonParams plus customer_type - from the
// page's one picker - promise-common.mjs has the evidence for both pages, the sections that read the picker's window and the picker's rule), and the picker ends its 近30天 window at the
// last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 30 days ending yesterday by the clock; at 02:38 on 2026-10-10
// that was refused: `dy compass customer-intent` with no arguments answered [PLATFORM_ERROR] st 100008 :: 罗盘客服意图分布: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep
// of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration first
// and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request) and takes the window from it: the configuration's range for 近30天 (data_range_map 23) when
// it sets both dates, else the 30 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's window
// says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before
// the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried.
// SEEN LIVE: this command with the configuration read first, at 03:48 on 2026-10-10 (page transport, read only; the main window's live findings of that night, cpw-live-findings.md, kept
// outside the repository, the service section): exit 0, two requests (the configuration, the card), 近30天 2026-09-09 … 2026-10-08 - the platform's last day with data was then 2026-10-08 -
// and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form of the configuration read.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info: { <name>: { <name>_index_values: { cell_type, index_values } } } } ] , extra: {…}, meta: [...] } —
//   ONE row with nine indicators, all listed in meta: manual_conv_cnt (the total, unit 5, count) and intent_product, intent_after_sale, intent_logistics,
//   intent_shop_or_activity, intent_deal, intent_order, intent_no_classify, intent_other (unit 5 with value_ratio unit 4, the share of the total). Two of the eight intents
//   (intent_order, intent_shop_or_activity) carried { unit 6 } in value and share (no figure) in the capture. out_period_ratio was { unit 6 } on all nine. The reading rules
//   (units, unit 6, extra) are promise-common.mjs's; the card has no chart.
//
// Not seen: an empty data list, an intent with a change ratio, another customer_type or window. HTTP form: not yet checked (the configuration read first included).

import { CUSTOMER_PICKER, promiseCards } from './promise-common.mjs';
import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/promise/customer_analysis/core_data_intent';
const WHAT = '罗盘客服意图分布';
/** The date picker of the page this command reads (客服分析, /shop/service/customer-analysis): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = CUSTOMER_PICKER;

export const options = { ...READ_OPTIONS };

export const help = `dy compass customer-intent — 罗盘 客服分析: manual conversations and their split by first-level intent, last 30 days (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23): the 30 days the page's date picker gives, ending the last day the platform has data for — usually yesterday (Beijing time), in the early hours the day before.
The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type ${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone) and takes
the configuration's own range for 近30天 (min_date … max_date) when it sets both (not 0), otherwise the 30 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on
2026-10-10 this command, which sent the 30 days ending yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the card is asked — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the configuration's last
day with data), endsYesterday, from (data_range_map 23, or max_date − 29 days) }. A configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before
the card is asked, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
customer_type 1 — the only value seen sent to this endpoint, so no other is offered. Two requests per run: the configuration, then the card.
Each indicator (in the answer's own order): indicator (manual_conv_cnt = manual conversations in total; intent_* = a first-level intent), label (the page's own text), value
(count; none = the platform sent no value, so null, never 0), changeRatio (较上周期), valueRatio (the intent's share of the total, a fraction), ahead, benchmark, extra. An empty
answer is refused (SCHEMA_MISMATCH).
Seen live (03:48 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-09-09 … 2026-10-08 (ending the platform's last day with data), two requests (the configuration, the
card) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-09-10 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display of any figure, other windows and customer types, other days than that run, the HTTP form (the configuration read included).
`;

/** The indicators of one answer, checked against the contract above. Exported for tests. */
export function intentIndicators(json, what = WHAT) {
    return promiseCards(json, what, null, { charts: false }).indicators.map(({ trend, ...i }) => i);
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'customer-intent', label: WHAT, path: PATH, window: 'last30', picker: PICKER, headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', customer_type: '1' }),
        read: (json) => ({ indicators: intentIndicators(json) }),
    });
}
