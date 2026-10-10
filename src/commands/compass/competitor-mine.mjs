// `compass competitor-mine`: the shop's OWN standing on the competitor-analysis page (竞店分析 › 我的店铺) over the last 7 days — the flow, conversion and payment indexes with their ranks,
// and three headline figures, each with its change against the previous period — 罗盘 竞争 › 竞店分析 (page /shop/race-contrast; CP-14). Read only. The competitors themselves are NOT read:
// every captured request of this page carried compare_ids "" (no competitor chosen), so what the comparison endpoints answer for a chosen competitor, and how a competitor is passed in,
// has not been seen (see `compass competitors` for the tracked shops and products).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/competitor_analysis/my_shop_data
//   date_type 21, begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending the last day the platform has data for - on the capture's day, yesterday), activity_id "" — with the app's two headers x-e2e-platform: compass and Agw-Js-Conv: str
//   (the captured request carries both; common.mjs APP_HEADERS). Only these values have been seen sent, so no window or selection option is offered.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 竞店分析 page (/shop/race-contrast) asks GET /compass_api/config_center/data_range_v2 ONCE, with data_type
// shop_competitor_analysis and that path (capture race-contrast.json, 2026-09-28: record 69, before my_shop_data at 72 and the comparison requests at 84 … 87). The page's code
// (shop_market/static/js/6179.e53cece4.js; evidence B) ties the request to it: the page component makes the picker with bizType shop_competitor_analysis (@59592), whose onChange is the store's
// changeData (@59528), and the own-shop header component, rendered inside it, asks my_shop_data with `{...date}` (the call is @31648, `date` read from the store @31123). The picker ends its 近7天 window
// at the last day the platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 that was
// refused: `dy compass competitor-mine` with no arguments answered [PLATFORM_ERROR] st 100008 「日期校验失败」 (the line "competitor-mine [PLATFORM_ERROR] st 100008 :: 罗盘竞店分析我的店铺: st <digits> — 日期校验失败" of the
// main window's sweep of the 107 罗盘 read commands - 48 answered so; the configurations read at 02:44 said the last day with data was 2026-10-08, two days before the day). It now reads the configuration
// first and alone (picker-window.mjs, through runRead's spec.picker: one GET, the picker's own request, before the own-shop request) and takes the window from it: the configuration's range for 近7天
// (data_range_map 21) when it sets both dates, else the 7 days ending its max_date. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]), and the result's
// window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the
// own-shop request, with its own error: nothing falls back to "yesterday" and nothing is retried. SEEN LIVE, once: this command with the configuration read first, at 04:07 on 2026-10-10 (page transport, read only; the main
// window's run of that night, kept outside the repository): exit 0, with the window 2026-10-02 … 2026-10-08 - the configuration's entry for 近7天 (data_range_map 21), ending at its max_date, 2026-10-08, the platform's
// last day with data - and the one [WINDOW_NOT_YESTERDAY] note; the platform accepted that window on this endpoint, which had refused the clock's at 02:38 (st 100008).
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the HTTP form (the configuration read included).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { <indicator>: { index_name (= its key), index_display, index_tip, value { unit, value }, change_value { unit, value } } …,
//   shop_info } } — nine indicators: flow_index, cvr_index, pay_index (unit "number": the platform's indexes), flow_index_rank, cvr_index_rank, pay_index_rank (unit "number": a rank, a
//   non-negative whole number; change_value in "number", a change of rank), pay_amt (unit "price" = fen), product_click_ucnt (unit "number") and product_click_pay_ucnt_ratio (unit "ratio",
//   a fraction); the change of an index or figure is a "ratio". The shop_info block — the shop's id, name, logo, category, brand flag and product count, and its account's name and ids —
//   identifies the shop and is NOT projected (`--raw` keeps it); nothing in the projection identifies the shop. No BaseResp block on this endpoint. What the indexes are (how the platform
//   computes flow_index / cvr_index / pay_index, what population the ranks are among) is the platform's; index_tip carries its words on the three indexes.
//
// All nine indicators are required (an answer that lacks one is SCHEMA_MISMATCH, not a shorter list); one the capture never carried is read like the others and passed on.
// Not seen: an answer with another indicator set, a rank of 0, a shop without a payment. HTTP form: not yet checked (the configuration read included).

import { APP_HEADERS, windowQuery } from './common.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needObject, needString, runRead, stringFigure } from './analysis-common.mjs';

export const PATH = '/compass_api/shop/mall/competitor_analysis/my_shop_data';
const WHAT = '罗盘竞店分析我的店铺';
/** The date picker of the page this command reads (竞店分析): its configuration is read first, and the window follows from it (see the header). */
export const PICKER = Object.freeze({ biz: 'shop_competitor_analysis', path: '/shop/race-contrast' });
const IDENTITY_KEY = 'shop_info';
const RANKS = Object.freeze(['flow_index_rank', 'cvr_index_rank', 'pay_index_rank']);
/** The nine indicators the capture carried (the page's own code names six of them by key: the three figures and their three ranks, shop_market 6179.e53cece4.js @30579). All are REQUIRED. */
export const INDICATORS = Object.freeze([
    'flow_index', 'cvr_index', 'pay_index', 'flow_index_rank', 'cvr_index_rank', 'pay_index_rank', 'pay_amt', 'product_click_ucnt', 'product_click_pay_ucnt_ratio',
]);

export const options = { ...READ_OPTIONS };

export const help = `dy compass competitor-mine — 罗盘 竞店分析 我的店铺: the shop's own flow / conversion / payment indexes and ranks, last 7 days (read only)

${READ_HELP}
Window: the page's own 近7天 as it sends it (date_type 21, begin_date / end_date, activity_id empty): the 7 days the page's date picker gives, ending the last day the platform has data for —
usually yesterday (Beijing time), in the early hours the day before. The command reads the picker's date configuration first (GET /compass_api/config_center/data_range_v2, data_type
${PICKER.biz}, path ${PICKER.path}; one request, before any other, alone — before the own-shop request) and takes the configuration's own range for 近7天 (min_date … max_date) when it sets
both (not 0), otherwise the 7 days ending its max_date (the last day with data). The clock does not decide: found live at 02:38 on 2026-10-10 the old command, which sent the 7 days ending
yesterday (2026-10-09), was refused — st 100008 「日期校验失败」; the configurations read at 02:44 said the platform's last day with data was 2026-10-08. When the window does not end yesterday
(Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the own-shop request — and the result's window says it too: window { dateType, dateTypeName, begin, end, latestDate (the
configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }. A configuration that cannot be read (an error, a verification wall, a login that is
gone, another shape) ends the run before the own-shop request, with its own error: nothing falls back to "yesterday" and nothing is retried. Over --transport http the same read goes first.
compass date-windows --biz ${PICKER.biz} --path ${PICKER.path} shows what the page reads.
The only values seen sent, so no other window is offered. One request per run, after the configuration. The competitors themselves are not read: every captured request of the page chose none, so what a comparison with a chosen competitor answers is unknown.
Result:
  window      { dateType, dateTypeName, begin, end }
  indicators  [{ indicator, label, tip, value { value, unit, unitCode }, change { value, unit, unitCode } }] in the platform's order — flow_index, cvr_index, pay_index and their ranks
              (flow_index_rank, cvr_index_rank, pay_index_rank: whole numbers), pay_amt (fen = 分, the page shows 元 = / 100), product_click_ucnt (count) and
              product_click_pay_ucnt_ratio (a fraction); change is the change against the previous period (a fraction for a figure or index, a difference for a rank)
All nine indicators must be in the answer (one that is missing is SCHEMA_MISMATCH, never a shorter list); an indicator the capture never carried is read like the others and passed on.
The shop's own identity block (shop_info: id, name, logo, category, brand flag, product count and its account's name and ids) is not projected; --raw keeps it.
Units: the platform's strings price / number / ratio, named fen / count / ratio. Not compared with the page's display.
Seen live once with the configuration read first (04:07 on 2026-10-10, page transport, read only): exit 0 with the window the configuration gave, 2026-10-02 … 2026-10-08 (data_range_map 21, ending the platform's
last day with data) and the one note - the platform accepted it on this endpoint, which had refused the old command's clock window at 02:38 (st 100008).
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display, what the indexes and ranks are computed from, another indicator set, other days than that run, the HTTP form (the configuration read included).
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
        command: 'competitor-mine', label: WHAT, path: PATH, window: 'last7', picker: PICKER, headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '' }), read: (json) => mineIndicators(json, WHAT),
    });
}
