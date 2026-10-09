// `compass competitor-mine`: the shop's OWN standing on the competitor-analysis page (竞店分析 › 我的店铺) over the last 7 days — the flow, conversion and payment indexes with their ranks,
// and three headline figures, each with its change against the previous period — 罗盘 竞争 › 竞店分析 (page /shop/race-contrast; CP-14). Read only. The competitors themselves are NOT read:
// every captured request of this page carried compare_ids "" (no competitor chosen), so what the comparison endpoints answer for a chosen competitor, and how a competitor is passed in,
// has not been seen (see `compass competitors` for the tracked shops and products).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/competitor_analysis/my_shop_data
//   date_type 21, begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "" — with the app's two headers x-e2e-platform: compass and Agw-Js-Conv: str
//   (the captured request carries both; common.mjs APP_HEADERS). Only these values have been seen sent, so no window or selection option is offered.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { <indicator>: { index_name (= its key), index_display, index_tip, value { unit, value }, change_value { unit, value } } …,
//   shop_info } } — nine indicators: flow_index, cvr_index, pay_index (unit "number": the platform's indexes), flow_index_rank, cvr_index_rank, pay_index_rank (unit "number": a rank, a
//   non-negative whole number; change_value in "number", a change of rank), pay_amt (unit "price" = fen), product_click_ucnt (unit "number") and product_click_pay_ucnt_ratio (unit "ratio",
//   a fraction); the change of an index or figure is a "ratio". The shop_info block — the shop's id, name, logo, category, brand flag and product count, and its account's name and ids —
//   identifies the shop and is NOT projected (`--raw` keeps it); nothing in the projection identifies the shop. No BaseResp block on this endpoint. What the indexes are (how the platform
//   computes flow_index / cvr_index / pay_index, what population the ranks are among) is the platform's; index_tip carries its words on the three indexes.
//
// All nine indicators are required (an answer that lacks one is SCHEMA_MISMATCH, not a shorter list); one the capture never carried is read like the others and passed on.
// Not seen: an answer with another indicator set, a rank of 0, a shop without a payment. HTTP form: not yet checked.

import { APP_HEADERS, windowQuery } from './common.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needObject, needString, runRead, stringFigure } from './analysis-common.mjs';

export const PATH = '/compass_api/shop/mall/competitor_analysis/my_shop_data';
const WHAT = '罗盘竞店分析我的店铺';
const IDENTITY_KEY = 'shop_info';
const RANKS = Object.freeze(['flow_index_rank', 'cvr_index_rank', 'pay_index_rank']);
/** The nine indicators the capture carried (the page's own code names six of them by key: the three figures and their three ranks, shop_market 6179.e53cece4.js @30579). All are REQUIRED. */
export const INDICATORS = Object.freeze([
    'flow_index', 'cvr_index', 'pay_index', 'flow_index_rank', 'cvr_index_rank', 'pay_index_rank', 'pay_amt', 'product_click_ucnt', 'product_click_pay_ucnt_ratio',
]);

export const options = { ...READ_OPTIONS };

export const help = `dy compass competitor-mine — 罗盘 竞店分析 我的店铺: the shop's own flow / conversion / payment indexes and ranks, last 7 days (read only)

${READ_HELP}
Window: the last 7 days as the page sends it (date_type 21, begin_date / end_date = the 7 days ending yesterday, activity_id empty) — the only values seen sent, so no other is offered. One
request per run. The competitors themselves are not read: every captured request of the page chose none, so what a comparison with a chosen competitor answers is unknown.
Result:
  window      { dateType, dateTypeName, begin, end }
  indicators  [{ indicator, label, tip, value { value, unit, unitCode }, change { value, unit, unitCode } }] in the platform's order — flow_index, cvr_index, pay_index and their ranks
              (flow_index_rank, cvr_index_rank, pay_index_rank: whole numbers), pay_amt (fen = 分, the page shows 元 = / 100), product_click_ucnt (count) and
              product_click_pay_ucnt_ratio (a fraction); change is the change against the previous period (a fraction for a figure or index, a difference for a rank)
All nine indicators must be in the answer (one that is missing is SCHEMA_MISMATCH, never a shorter list); an indicator the capture never carried is read like the others and passed on.
The shop's own identity block (shop_info: id, name, logo, category, brand flag, product count and its account's name and ids) is not projected; --raw keeps it.
Units: the platform's strings price / number / ratio, named fen / count / ratio. Not compared with the page's display.
Not verified: the page's display, what the indexes and ranks are computed from, another indicator set, the HTTP form.
`;

/** The own-side indicators of one answer, checked against the contract above. Exported for tests. */
export function mineIndicators(json, what = WHAT) {
    const data = needObject(json, 'data', what);
    const missing = INDICATORS.filter((key) => !Object.hasOwn(data, key));
    if (missing.length > 0) {
        throw mismatch(what, `${missing.length} of the ${INDICATORS.length} indicators the capture carried ${missing.length === 1 ? 'is' : 'are'} missing (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''}); an indicator that vanished is not "no data"`);
    }
    const indicators = Object.entries(data).filter(([key]) => key !== IDENTITY_KEY).map(([key, node]) => {
        const w = `${what} ${key}`;
        if (!isObject(node)) throw mismatch(what, `"${key}" is not an object`);
        if (needString(node, 'index_name', w) !== key) throw mismatch(w, '"index_name" is not the entry\'s own key');
        const value = stringFigure(node.value, `${w} value`);
        if (RANKS.includes(key) && (!Number.isSafeInteger(value.value) || value.value < 0)) throw mismatch(w, 'a rank is not a non-negative whole number');
        return { indicator: key, label: needString(node, 'index_display', w), tip: needString(node, 'index_tip', w), value, change: stringFigure(node.change_value, `${w} change_value`) };
    });
    return { indicators };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'competitor-mine', label: WHAT, path: PATH, window: 'last7', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '' }), read: (json) => mineIndicators(json, WHAT),
    });
}
