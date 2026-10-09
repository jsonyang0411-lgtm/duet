// `compass video-core`: the core indicators of the shop's short videos for the last 7 days — sales, orders, exposure, refunds, ad spend and the sales that
// videos lead to the shop or to other places — 罗盘 内容 › 短视频 (概览 page /shop/video/overview, 账号分析 page /shop/video/self; CP-05). Read only.
//
// One endpoint, two requests the pages send (--scope): GET /compass_api/shop/video/account_analysis/core_index (captured 2026-09-28)
//   overview  on the 概览 page: begin_date / end_date (the 7 days ending yesterday), date_type 21, activity_id "", range_type 0, index_selected <18 indicators>,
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
//
// Not seen: an indicator missing from meta, a second data item, another account type or index list. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, metaCardIn, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { scopeOption } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/account_analysis/core_index';
export const OVERVIEW_INDEXES = Object.freeze([
    'pay_amt', 'pay_cnt', 'product_show_cnt', 'refund_success_amt', 'ad_costed', 'settle_amt', 'trans_amt', 'trans_refund_amt', 'ad_costed_efficiency', 'ad_costed_roi',
    'ad_receive_amt', 'ad_receive_pay_refund_amt', 'live_pay_amt', 'search_pay_amt', 'lead_shop_pay_amt', 'lead_to_other_pay_amt', 'live_ad_costed', 'live_ad_costed_efficiency',
]);
export const SCOPES = Object.freeze({
    overview: { accountType: '0', indexSelected: OVERVIEW_INDEXES.join(',') },
    account: { accountType: '1', indexSelected: '' },
});
const WHAT = '罗盘短视频核心指标';

export const options = { scope: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass video-core — 罗盘 短视频: the shop's short-video core indicators, last 7 days (read only)

  --scope <s>          overview (default: the 概览 page's request, all accounts, 18 indicators) | account (the 账号分析 page's request, 自营账号, the platform's default 8)
${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); range_type 0. One request per run.
Each indicator (in the page's own order, from the answer's meta): indicator (the platform's name), label (the page's own text), value with its unit — fen = 分, the
page shows 元 = / 100; count; ratio = a fraction; none = the platform sent no value ("-"), so value is null, never 0 — lastValue (the 7 days before), changeRatio
(较上周期), share and benchmark (the peer figure as a cell { value, unit, unitCode }; what peers it is computed from is not stated). Indicators whose meaning the page
labels but this project has not compared with its display — the ad columns and the two "lead" amounts — are passed on as the platform sends them.
There is no empty result: an answer without its card, with a second card item, or whose meta and item disagree is an error ([SCHEMA_MISMATCH], exit 1).
Not verified: the page's display of any figure, other indicator lists or account types, the HTTP form.
`;

/** The indicators of one answer, checked against the contract above. Exported for tests. */
export function coreIndicators(json, what = WHAT) {
    return metaCardIn(json, 'core_data_0', what).items;
}

export function run(opts, ctx) {
    const scope = scopeOption(opts);
    const s = SCOPES[scope];
    return runRead(opts, ctx, {
        command: 'video-core', label: WHAT, path: PATH, window: 'last7', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', range_type: '0', index_selected: s.indexSelected, account_type: s.accountType }),
        read: (json) => ({ indicators: coreIndicators(json) }),
        extra: () => ({ scope }),
    });
}
