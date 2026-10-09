// `compass aftersales-handling`: how the shop's after-sales (refund) cases were handled over the last 30 days — the counts of refund-only and return-refund cases the
// platform agreed and the shop agreed, and, for refund-only, at which shipping stage — 罗盘 体验 › 售后分析 (page /shop/service/aftersales-analysis; CP-12). Read only.
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/promise/after_sale_analysis/core_data_scale_refund_v2
//   date_type 23 (近30天), end_date / begin_date "YYYY/MM/DD 00:00:00" (the 30 days ending yesterday), activity_id "". Only this window has been seen sent to this endpoint.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info: { <name>: { <name>_index_values: { cell_type, index_values } } } } … ], extra: {…},
//   meta: [ { index_name, index_display, index_tip } … ] } — TEN rows of one indicator each, all listed in meta once: plat_agree_only_refund_aftsale_cnt,
//   shop_agree_only_refund_aftsale_cnt, plat_agree_return_refund_aftsale_cnt, shop_agree_return_refund_aftsale_cnt, and for refund-only the three shipping stages
//   (before_ship, ship_not_sign, ship_and_sign) each for plat_agree_ and shop_agree_. Every cell: value (unit 5, count) with, on the captured one that carried them,
//   out_period_ratio (unit 4), value_ratio (unit 4), ahead (unit 6) and benchmark (unit 5) — the shape and the reading rules are promise-common.mjs's (no chart on this card).
//   The platform's own labels for each indicator come in meta (page UI text). What "plat_agree" and "shop_agree" mean exactly (who agreed) is read from the names only.
//
// Not seen: an answer with an empty data list, another window. HTTP form: not yet checked.

import { promiseCards } from './promise-common.mjs';
import { READ_HELP, READ_OPTIONS, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/core_data_scale_refund_v2';
const WHAT = '罗盘售后处理分布';

export const options = { ...READ_OPTIONS };

export const help = `dy compass aftersales-handling — 罗盘 售后分析: how the last 30 days' after-sales cases were handled (read only)

${READ_HELP}
Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); no other window has been seen sent to this endpoint, so none is offered, and the
page has no filter here. One request per run.
Each indicator (in the answer's own order): indicator (the platform's name), label (the page's own text), value with its unit — count, none = the platform sent no value
("-") — changeRatio (较上周期, a fraction), ahead and benchmark (the peer lines as cells), valueRatio (the share), extra. The ten indicators count refund-only and
return-refund after-sales cases by who agreed (plat_agree_ / shop_agree_) and, for refund-only, the shipping stage (before_ship / ship_not_sign / ship_and_sign): the
meanings are read from the names and the labels only. An empty answer is refused (SCHEMA_MISMATCH).
Not verified: the page's display of any figure, other windows, the HTTP form.
`;

/** The indicators of one answer, checked against the contract above. Exported for tests. */
export function handlingIndicators(json, what = WHAT) {
    return promiseCards(json, what, null, { charts: false }).indicators.map(({ trend, ...i }) => i);
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'aftersales-handling', label: WHAT, path: PATH, window: 'last30', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '' }),
        read: (json) => ({ indicators: handlingIndicators(json) }),
    });
}

