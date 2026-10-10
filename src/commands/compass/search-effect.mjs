// `compass search-effect`: the 罗盘 搜索 page's 数据周报 and 优化效果 lines — last week's search-user payment amount with its change, and how many products were optimised for
// search in the last 7 days with the search orders that brought (CP-08: 周报 / 优化效果, dd_search/*). Read only.
//
// Two requests, both made by the 搜索 › 流量分析 page on load (the page captured as "search-overview", /shop/search/traffic-analysis, 2026-09-28: grade A for the methods, paths,
// query keys, the header and the answers' shapes; B for the one query value), both with the header Agw-Js-Conv: str only (as captured):
//   weekly  GET /compass_api/shop/mall/dd_search/search_analysis/weekly_report_summary — no query. The page (search/static/js/async/3780.7f9b4a75.js @99810, `(0,p.YAJ)({},…)`;
//           YAJ is weekly_report_summary in search/static/js/async/7622.3a2f8048.js) shows data.pay_amt_incr as 「上周搜索用户支付金额」 (a price, its out_period_ratio as the
//           change) when the answer is a success and that value is not empty. It reads nothing else of the answer: is_hide and show_ucnt_incr are passed on with the platform's
//           names, their meaning not established.
//   effect  GET /compass_api/shop/mall/dd_search/search_analysis/optimize_effect_agg?action_type=1. The page asks with action_type 1 (search_traffic_analysis.ad0bff86.js @4799,
//           `(0,S.WVQ)({action_type:1})`; WVQ is optimize_effect_agg in 7622.3a2f8048.js) and words the answer 「近7天优化了 {product_cnt} 个商品，搜索成交订单 {order_cnt_incr}」;
//           its code reads data.product_effect_data only for action_type 1 (types 3 and 4 answer other fields: 3780.7f9b4a75.js @97255), and the captured answer carried exactly
//           product_effect_data { order_cnt_incr, product_cnt } — so the captured request was type 1, the only one offered.
//
// weekly_report_summary was captured on two more pages, the same answer shape each time: the 搜索词 page (Agw-Js-Conv only, like the search page) and the 搜索榜 page, whose request
// also carried x-e2e-platform; this command copies the 搜索 › 流量分析 page's request.
//
// Answer contracts (one capture each; the weekly report three): weekly { st: 0, msg, data: { is_hide: bool, pay_amt_incr: { value { unit, value }, out_period_ratio { unit, value } }, show_ucnt_incr: { same } } };
// effect { st: 0, msg, data: { product_effect_data: { order_cnt_incr: int, product_cnt: int } } }. Unit codes are 罗盘's (common.mjs UNITS: 3 fen, 4 ratio, 5 count, 6 no value — null).
//
// The effect answer can be EMPTY (SEEN LIVE, 2026-10-10 03:52, the main window, read only, page transport; key names only): { st: 0, msg, data: {} } - no product_effect_data, while the weekly report beside it
// had its three fields. This command refused that answer ("product_effect_data" is missing) at 02:38 - the answer's shape was not looked at then -, at 03:52 and at 04:08. The page does not call it a changed
// shape, it shows nothing for it: its hook asks optimize_effect_agg with action_type 1 (search_traffic_analysis.ad0bff86.js @4677, the request @4791) and sets the message 「近7天优化了 N 个商品，搜索成交订单 M」
// only when BOTH data.product_effect_data.order_cnt_incr and .product_cnt are there (lodash isNil, module 94127, is false for each), reading them with optional chaining; the block (@5495, class effectAnnounce)
// renders the message only when it is set (@5687) and nothing in its place otherwise, keeping its link; the generic hook of module 2662 in 3780.7f9b4a75.js (@97234 - @97863) is the same for action type 1.
// (The hook has no error branch: an answer without the two numbers, whatever its st, sets no message. This command still reports a platform refusal as the error it is.) So an empty data object is an answer,
// "nothing to show": effect { productCnt: null, orderCntIncr: null, nothingToShow: true } - null, never 0, as for a value of unit 6. Only the EMPTY object is that: a data object with other fields but no
// product_effect_data, a product_effect_data that is null, empty or has only one of the two numbers is not what the page's line was built on and stays SCHEMA_MISMATCH.
// Not seen: is_hide true, an empty weekly report, the other action types, the effect answer with a product_effect_data of 0 / 0 (read as figures, not as nothing to show). HTTP form: not yet checked.

import { UNITS } from './common.mjs';
import { CONV_HEADERS, READ_HELP, READ_OPTIONS, isObject, mismatch, needBoolean, needInteger, needObject, runParts } from './analysis-common.mjs';
import { nameOf } from './market-common.mjs';

export const WEEKLY_PATH = '/compass_api/shop/mall/dd_search/search_analysis/weekly_report_summary';
export const EFFECT_PATH = '/compass_api/shop/mall/dd_search/search_analysis/optimize_effect_agg';
export const ACTION_TYPE = '1';

export const options = { part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass search-effect — 罗盘 搜索: the 数据周报 line (last week's search-user payment amount) and the 优化效果 line (products optimised, search orders) (read only)

  --part <p>           weekly | effect (default: both, one request each)
${READ_HELP}
Two requests, the 搜索 › 流量分析 page's own: GET ${WEEKLY_PATH} (no query) and GET ${EFFECT_PATH}?action_type=1. The requests carry no date: the page's
words are 「上周」 (last week) and 「近7天」 (the last 7 days).
Result: weekly { hidden (the platform's is_hide; the page does not read it), payAmtIncr { label 上周搜索用户支付金额 (the page's words), value, unit, unitCode,
changeRatio }, showUcntIncr { value, unit, unitCode, changeRatio } (the page does not show it; what it counts is not established) } and effect { productCnt (products
optimised in the last 7 days), orderCntIncr (the search orders the page credits to that: 「近7天优化了 N 个商品，搜索成交订单 M」) }. unit fen = 分 (the page shows 元 = / 100),
ratio = a fraction; a value with unit 6 (no value) is null, never 0. A missing or changed field is SCHEMA_MISMATCH (exit 1).
An empty data object in the 优化效果 answer ({ "st": 0, "data": {} }, seen on 2026-10-10) is the platform's "nothing to show": the page then shows no 「近7天优化了 N 个商品…」 line, and this command answers
effect { productCnt: null, orderCntIncr: null, nothingToShow: true } - no figure, never 0 - and exits 0. Only the empty object is that: a data object with other fields, a product_effect_data that is null, empty or has
one of the two numbers only is SCHEMA_MISMATCH.
Not verified: the page's display, is_hide true, an empty report, the other action types, the HTTP form.
`;

/** A { value {unit, value}, out_period_ratio {unit, value} } figure as { value, unit, unitCode, changeRatio }. */
function figureOf(node, key, what) {
    const f = needObject(node, key, what);
    const w = `${what} ${key}`;
    const cell = (x, label, required) => {
        if (x === undefined || x === null) {
            if (required) throw mismatch(w, `${label} is missing`);
            return { value: null, unitCode: null };
        }
        if (!isObject(x)) throw mismatch(w, `${label} is not an object`);
        if (typeof x.unit !== 'number' || !Number.isInteger(x.unit)) throw mismatch(w, `${label} has no numeric unit`);
        if (x.value !== undefined && x.value !== null && (typeof x.value !== 'number' || !Number.isFinite(x.value))) throw mismatch(w, `${label} has a value that is not a number`);
        return { value: x.unit === 6 || typeof x.value !== 'number' ? null : x.value, unitCode: x.unit };
    };
    const v = cell(f.value, 'value', true);
    return { value: v.value, unit: nameOf(UNITS, v.unitCode), unitCode: v.unitCode, changeRatio: cell(f.out_period_ratio, 'out_period_ratio', false).value };
}

/** The weekly report of one weekly_report_summary answer. Exported for tests. */
export function weeklyOf(json, what = '罗盘搜索数据周报') {
    const data = needObject(json, 'data', what);
    return {
        hidden: needBoolean(data, 'is_hide', what),
        payAmtIncr: { label: '上周搜索用户支付金额', ...figureOf(data, 'pay_amt_incr', what) },
        showUcntIncr: figureOf(data, 'show_ucnt_incr', what),
    };
}

/**
 * The optimisation effect of one optimize_effect_agg answer (action_type 1). An EMPTY data object is "nothing to show" (the page renders no line for it): no figure, null - never 0 - and `nothingToShow`.
 * A data object that carries other fields but no product_effect_data is a changed answer, and so is anything short of both numbers. Exported for tests.
 */
export function effectOf(json, what = '罗盘搜索优化效果') {
    const data = needObject(json, 'data', what);
    if (Object.keys(data).length === 0) return { productCnt: null, orderCntIncr: null, nothingToShow: true };
    if (!Object.hasOwn(data, 'product_effect_data')) {
        const keys = Object.keys(data).slice(0, 4).map((k) => k.slice(0, 40));
        throw mismatch(what, `"product_effect_data" is missing, although "data" is not empty (it carries ${keys.join(', ')}${Object.keys(data).length > 4 ? ', …' : ''})`);
    }
    const d = needObject(data, 'product_effect_data', what);
    const productCnt = needInteger(d, 'product_cnt', what);
    if (productCnt < 0) throw mismatch(what, '"product_cnt" is negative');
    return { productCnt, orderCntIncr: needInteger(d, 'order_cnt_incr', what) };
}

export async function run(opts, ctx) {
    return runParts(opts, ctx, {
        command: 'search-effect', window: null, headers: CONV_HEADERS,
        parts: {
            weekly: { label: '罗盘搜索数据周报', path: WEEKLY_PATH, query: () => ({}), read: (json, _w, label) => weeklyOf(json, label) },
            effect: { label: '罗盘搜索优化效果', path: EFFECT_PATH, query: () => ({ action_type: ACTION_TYPE }), read: (json, _w, label) => effectOf(json, label) },
        },
    });
}
