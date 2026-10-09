// `compass product-flow-trend`: the shop's product exposure trend — exposure counts and exposure users of all the shop's products, one point a day (90 of them on the capture) for the days ending at
// the window's last day — 罗盘 商品 › 商品流量分析 (page /shop/commodity/traffic-analysis; CP-07). Read only.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_overview_trend
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "", is_activity false, index_selected product_show_cnt,product_show_ucnt —
//   with both app headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured request). The index set is the page's own trend selection (two of the 12 indicators of
//   the overview cards); no option changes it or the window.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info: { trend_col: { trend_col_chart: { cell_type 3, chart: { axis_config [{ index_name, index_display }] (2),
//   axis_data { <indicator>: [ { index_name, x_str "MM/DD", y } × 90 ] }, unit_type { <indicator>: 5 }, chart_type 1, item_type 0, extra { begin_date "83", end_date "89", focused_begin_date
//   "76", focused_end_date "89" } } } } } } ] (exactly one row), meta: [ { index_name "trend_col", index_display, index_tip } ] }. The chart holds 90 consecutive days — the labels run
//   06/30 … 09/27 on the capture, i.e. they END at the window's last day — and extra names POSITIONS in that list (as text): the window is begin_date … end_date (83 … 89 = the 7 requested
//   days) and the focused range focused_begin_date … focused_end_date (76 … 89) is the window together with the 7 days before it. Checked inside the capture: for product_show_cnt the seven
//   window points add up to the product-flow-overview card's value and the seven points before them reproduce that card's out_period_ratio (so the points are days, the counts are additive);
//   for product_show_ucnt (exposure USERS) they do not add up — distinct users are not additive, and the command never sums them. unit_type 5 is the front end's NUMBER (count).
//
// Every label must be the day its place in the series stands for (consecutive days ending at the window's last day), every point a number, both lines the same length, and the extra positions
// must point at the window's first and last day (day-chart-common.mjs: the length is the series' own, 14 to 400 days, not assumed to be 90: the account chart of another page held 119), or
// the answer is SCHEMA_MISMATCH. Not seen: another window, another index set, a series of another length, a point without y. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, mismatch, needInteger, needObject, needString, runRead, unitLabel } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { checkLabels, chartDays, daysEndingAt } from './day-chart-common.mjs';
import { rowsField } from '../../read.mjs';

export { daysEndingAt };

export const PATH = '/compass_api/shop/product/product_flow_analysis/flow_overview_trend';
export const INDICATORS = Object.freeze(['product_show_cnt', 'product_show_ucnt']);
const WHAT = '罗盘商品流量趋势';

export const options = { ...READ_OPTIONS };

export const help = `dy compass product-flow-trend — 罗盘 商品流量分析: the shop's product exposure trend, one point a day (read only)

${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); the chart holds consecutive days ending at its last day (90 on the capture), the window being the last 7 of them. Indicators: the
page's own two — product_show_cnt (商品曝光次数, a count) and product_show_ucnt (商品曝光人数, distinct users). No other window or indicator has been seen sent.
Result: window, days (the number of points), from / to (the first and last day), focus { begin, end } (the window and the 7 days before it: the range the page compares), and indicators [{ indicator, label, unit,
unitCode, points: [{ date, value, inWindow }] }]. value is the platform's number for that day. The counts add up across days (the window's seven points of product_show_cnt equal the overview
card's value, checked on the capture); the users do not (distinct users), so nothing here sums them.
Not verified: the page's display, other windows or indicators, a chart of another length, the HTTP form.
`;

/** The chart of one flow_overview_trend answer, checked against the contract above, for `w` (pageWindow('last7')). Exported for tests. */
export function flowTrendOf(json, w, what = WHAT) {
    const data = rowsField(json, 'data', what);
    if (data.length !== 1) throw mismatch(what, `"data" holds ${data.length} rows, not the one row the capture held`);
    const cellInfo = needObject(data[0], 'cell_info', what);
    if (Object.keys(cellInfo).join() !== 'trend_col') throw mismatch(what, 'cell_info is not exactly the one "trend_col" cell');
    const wrapper = needObject(needObject(cellInfo, 'trend_col', what), 'trend_col_chart', what);
    if (wrapper.cell_type !== 3) throw mismatch(what, `the chart cell has cell_type ${String(wrapper.cell_type)}, not 3`);
    const chart = needObject(wrapper, 'chart', what);
    needInteger(chart, 'chart_type', what);
    needInteger(chart, 'item_type', what);
    const config = rowsField(chart, 'axis_config', what);
    if (config.length !== INDICATORS.length || config.some((c, i) => c?.index_name !== INDICATORS[i])) throw mismatch(what, `axis_config does not name ${INDICATORS.join(', ')} in that order`);
    const axis = needObject(chart, 'axis_data', what);
    if (Object.keys(axis).join() !== INDICATORS.join()) throw mismatch(what, `axis_data does not hold exactly ${INDICATORS.join(', ')}`);
    const units = needObject(chart, 'unit_type', what);
    if (Object.keys(units).join() !== INDICATORS.join()) throw mismatch(what, `unit_type does not hold exactly ${INDICATORS.join(', ')}`);
    const lengths = INDICATORS.map((name) => (Array.isArray(axis[name]) ? axis[name].length : -1));
    if (lengths.some((n) => n !== lengths[0])) throw mismatch(what, `the lines hold ${lengths.join(' and ')} points; they must be one series of the same days`);
    const { dates, begin, end, focusBegin, focusEnd } = chartDays(chart.extra, lengths[0], w, what);
    const meta = rowsField(json, 'meta', what);
    if (meta.length !== 1 || meta[0]?.index_name !== 'trend_col') throw mismatch(what, '"meta" is not the one "trend_col" entry');
    const indicators = INDICATORS.map((name, k) => {
        const label = needString(config[k], 'index_display', `${what} ${name}`);
        const code = units[name];
        if (!Number.isSafeInteger(code)) throw mismatch(what, `unit_type.${name} is not a unit code`);
        if (code === 6) throw mismatch(what, `unit_type.${name} is 6 (no value) although the chart carries numbers`);
        const pts = axis[name];
        pts.forEach((p, i) => {
            if (p === null || typeof p !== 'object' || Array.isArray(p)) throw mismatch(what, `${name} point ${i} is not an object`);
            if (p.index_name !== name) throw mismatch(what, `${name} point ${i} belongs to another indicator`);
            if (typeof p.y !== 'number' || !Number.isFinite(p.y)) throw mismatch(`${what} ${name} point ${i}`, '"y" is missing or not a number');
        });
        checkLabels(pts.map((p) => p.x_str), dates, `${what} ${name}`);
        return {
            indicator: name, label: label === '' ? null : label, unit: unitLabel(code), unitCode: code,
            points: pts.map((p, i) => ({ date: dates[i], value: p.y, inWindow: i >= begin && i <= end })),
        };
    });
    return { days: dates.length, from: dates[0], to: dates[dates.length - 1], focus: { begin: dates[focusBegin], end: dates[focusEnd] }, indicators };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'product-flow-trend', label: WHAT, path: PATH, window: 'last7', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', is_activity: 'false', index_selected: INDICATORS.join(',') }),
        read: (json, w) => flowTrendOf(json, w),
    });
}

