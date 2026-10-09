// `compass search-trend`: the 搜索分析 overview's daily trend of the shop's search-driven pay amount, with the page's three
// peer benchmark lines (page /shop/search/traffic-analysis; CP-08).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/search_analysis/overview_data_trend
//   begin_date / end_date "YYYY/MM/DD 00:00:00", date_type 21, operate_type 0, content_type 0, index_name pay_amt,
//   version 1, trend_type pay_amt.
// index_name / trend_type pay_amt is the only indicator this trend was ever requested for (the page draws it for the first
// card); other values are not offered. The page's own code shows the other trend_type it can send: a radio with 「按金额」
// (pay_amt, the one requested here) and 「按占比」 (pay_amt_ratio, by share) — never requested, so not offered. Nor is any other window: date_type 21 (近7天, the 7 days ending yesterday, Beijing
// time) is the only one ever sent to this endpoint.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { mall_search_core_data: { … },
//   mall_search_core_data_trend: { unify_chart_info: { axis_config: [{ index_name, index_display, index_tip }…], axis_data:
//   { <series>: [{ index_name, x_str: "MM/DD", y }…] … }, unit_type: { <series>: unit code }, chart_type, item_type, extra }
//   , data_type } } } }. Four series of seven daily points each, x_str the window's days in order (MM/DD, no year):
//   pay_amt (the label the page shows, from axis_config: 本店搜索用户支付金额), and the peer lines pay_amt_medium_benchmark
//   (同行基准), pay_amt_good_benchmark (同行标杆) and pay_amt_top_benchmark (同行顶尖). unit_type was 3 for all four (fen, common.mjs);
//   the seven pay_amt points summed exactly to the pay_amt of the same window's search-overview card (same unit), and on
//   every day top ≥ good ≥ medium. What the three lines are computed from (which peers, which percentile) is not stated
//   by anything captured; the labels are the page's own words. The mall_search_core_data card in the same answer carries a
//   ratio, not the amount (its value was unit 4, its benchmark unit 3) and extra holds page diagnosis texts and figures:
//   neither is projected (--raw keeps the whole answer).
// A point's date is the window day whose MM/DD equals x_str (null when none does). Points must be { x_str: text, y: number };
// a series must be a list with one point per window day (seven, as on the capture — all four lines had exactly seven); the requested
// series (pay_amt) must be there and carry them all, a peer line may instead be an empty list (nothing for it: passed through as
// sent). Any other count is SCHEMA_MISMATCH: a chart with six or eight days for a seven-day window is a changed answer, and an
// empty requested series (a shop with no search-driven payments?) has never been seen.
//
// Not seen: another indicator, another window, an empty trend (refused, see above), a shop with fewer benchmark lines. HTTP form:
// not yet checked.

import { beijingDate, objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { RANK_DATE_TYPE_NAME, cellValue, isObject, last7Days, mismatch, nowOf, unitName, windowQuery } from './market-common.mjs';

export const INDICATOR = 'pay_amt';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass search-trend — 罗盘 搜索分析: the daily trend of the shop's search-driven pay amount and peer benchmark lines (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. Only the ${INDICATOR} trend has been requested (the page's first card).
"series": one entry per line of the chart — pay_amt (the page's label 本店搜索用户支付金额: the shop's own search-user pay
amount) and the three peer lines the page labels 同行基准, 同行标杆 and 同行顶尖 (pay_amt_medium_benchmark, pay_amt_good_benchmark,
pay_amt_top_benchmark; what peers they are computed from is not stated) — each with unit (fen = 分, the page shows
元 = / 100), unitCode and "points": [{ date, label, value }] (date = the window day whose MM/DD is the point's label, null
if none; value in the series' unit). Every line has one point per window day (seven); another count of points for the requested
pay_amt line, or a partial peer line (only an empty one passes), is SCHEMA_MISMATCH. Not verified: the page's display, other
indicators and windows.
`;

/** The chart's series from one overview_data_trend answer, checked against the contract above. Exported for tests. */
export function trendSeries(json, window, what = 'search-trend') {
    const module = objectField(objectField(json, 'data', what), 'module_data', what);
    const chart = objectField(objectField(module, 'mall_search_core_data_trend', what), 'unify_chart_info', what);
    const axisData = objectField(chart, 'axis_data', what);
    const unitType = objectField(chart, 'unit_type', what);
    const labels = new Map(rowsField(chart, 'axis_config', what, { id: 'index_name' }).map((a) => [a.index_name, typeof a.index_display === 'string' && a.index_display ? a.index_display : null]));
    if (!(INDICATOR in axisData)) throw mismatch(what, `"axis_data" has no "${INDICATOR}" series`);
    const days = new Map();
    for (let d = Date.parse(`${window.begin}T00:00:00Z`); d <= Date.parse(`${window.end}T00:00:00Z`); d += 86400e3) {
        const iso = new Date(d).toISOString().slice(0, 10);
        days.set(iso.slice(5).replace('-', '/'), iso);
    }
    return Object.keys(axisData).map((name) => {
        const points = rowsField(axisData, name, what);
        // One point per window day: the requested series carries all of them; a peer line all of them or (a line the platform
        // has nothing for) none. Six or eight points for a seven-day window is not the chart this command was built on.
        if (points.length !== days.size && !(points.length === 0 && name !== INDICATOR)) {
            throw mismatch(what, `"${name}" has ${points.length} points for a window of ${days.size} days`);
        }
        points.forEach((p, i) => {
            if (!isObject(p) || typeof p.x_str !== 'string' || typeof p.y !== 'number') throw mismatch(what, `point ${i} of "${name}" is not { x_str: text, y: number }`);
        });
        const unitCode = unitType[name] ?? null;
        return {
            name, label: labels.get(name) ?? null, unit: unitName(unitCode), unitCode,
            // the y of a series whose unit_type is 6 (no value) is no number, whatever y says (never seen: all four were 3)
            points: points.map((p) => ({ date: days.get(p.x_str) ?? null, label: p.x_str, value: cellValue({ unit: unitCode, value: p.y }) })),
        };
    });
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const window = last7Days(beijingDate(0, nowOf(ctx)));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/mall/search_analysis/overview_data_trend',
            query: { ...windowQuery(window), operate_type: '0', content_type: '0', index_name: INDICATOR, version: '1', trend_type: INDICATOR },
        });
        const json = await readJson(t, site, request, { what: '罗盘搜索概况趋势' });
        // The answer is checked with --raw too: a changed answer is never returned as if it were the page's.
        const series = trendSeries(json, window);
        return {
            result: {
                site: site.id, command: 'search-trend', dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end }, indicator: INDICATOR,
                ...(opts.raw ? { response: json } : { series }),
            },
        };
    } finally {
        t.close();
    }
}
