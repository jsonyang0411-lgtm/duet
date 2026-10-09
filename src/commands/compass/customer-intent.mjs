// `compass customer-intent`: what the shop's customers came to the customer service for over the last 30 days — the count of manual (human) conversations and its split
// by first-level intent (product, after-sales, logistics, shop / activity, deal, order, other, unclassified) — 罗盘 体验 › 客服分析 (page /shop/service/customer-analysis;
// CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/customer_analysis/core_data_intent
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "", customer_type 1. Only these values have been seen sent
//   (customer_type 1 has no name in the code that was read).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info: { <name>: { <name>_index_values: { cell_type, index_values } } } } ] , extra: {…}, meta: [...] } —
//   ONE row with nine indicators, all listed in meta: manual_conv_cnt (the total, unit 5, count) and intent_product, intent_after_sale, intent_logistics,
//   intent_shop_or_activity, intent_deal, intent_order, intent_no_classify, intent_other (unit 5 with value_ratio unit 4, the share of the total). Two of the eight intents
//   (intent_order, intent_shop_or_activity) carried { unit 6 } in value and share (no figure) in the capture. out_period_ratio was { unit 6 } on all nine. The reading rules
//   (units, unit 6, extra) are promise-common.mjs's; the card has no chart.
//
// Not seen: an empty data list, an intent with a change ratio, another customer_type or window. HTTP form: not yet checked.

import { promiseCards } from './promise-common.mjs';
import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/promise/customer_analysis/core_data_intent';
const WHAT = '罗盘客服意图分布';

export const options = { ...READ_OPTIONS };

export const help = `dy compass customer-intent — 罗盘 客服分析: manual conversations and their split by first-level intent, last 30 days (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time), customer_type 1 — the only values seen sent to this endpoint, so no other is
offered. One request per run.
Each indicator (in the answer's own order): indicator (manual_conv_cnt = manual conversations in total; intent_* = a first-level intent), label (the page's own text), value
(count; none = the platform sent no value, so null, never 0), changeRatio (较上周期), valueRatio (the intent's share of the total, a fraction), ahead, benchmark, extra. An empty
answer is refused (SCHEMA_MISMATCH).
Not verified: the page's display of any figure, other windows and customer types, the HTTP form.
`;

/** The indicators of one answer, checked against the contract above. Exported for tests. */
export function intentIndicators(json, what = WHAT) {
    return promiseCards(json, what, null, { charts: false }).indicators.map(({ trend, ...i }) => i);
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'customer-intent', label: WHAT, path: PATH, window: 'last30', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', customer_type: '1' }),
        read: (json) => ({ indicators: intentIndicators(json) }),
    });
}
