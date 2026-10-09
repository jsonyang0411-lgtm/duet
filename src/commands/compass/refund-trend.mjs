// `compass refund-trend`: the 罗盘 退款分析 page's refund-amount trend by day, and its split by refund time after payment, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/analyse_overview with date_type 21 (近7天), begin_date = 6 days before yesterday,
// end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0 (Pay), trend_index_name
// refund_amt, refund_stage_type -1, content_type 0 and sale_type 0 (the enums are named in refund-products.mjs). The page
// switches trend_index_name between indicators; only refund_amt has been seen, so it is the only one offered, and no filter is.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data holds two charts, each { data_type, unify_chart_info } with axis_config
// [{ index_name, index_display (empty), index_unit 3 }], axis_data and unit_type (no `extra`): refund_trend_chart — axis_data
// { refund_amt: [7 points], refund_amt_last_value: [7 points] }, x_str "MM/DD" being the window's own 7 days in BOTH series (the
// second series holds the 7 days before, placed at the same days: compare day by day); refund_time_distribution_chart —
// axis_data { refund_amt: [2 points] } with the category labels 支付后30分钟内 and 支付后1小时内 (the page's own words). y is an amount
// in fen (unit 3): inside the capture the 7 daily points added up to the stage card's total refund for the window (refund.mjs);
// the two time-distribution points did not add up to it (they are subsets, not a partition), and what they count beyond their
// labels was not read from the screen.
//
// Not seen: other indicators, other filters, a point without y in these charts.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { chartOf, mismatch, moduleOf, pageWindow, seriesRole, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators whose trend request has been seen on this page. */
export const REFUND_TREND_INDEXES = Object.freeze(['refund_amt']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-trend — 罗盘 退款分析: refund amount by day and by refund time after payment, last 7 days (read only)

  --index <name>       refund_amt (the only indicator whose trend request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), all stages, by payment time,
all sale types and carriers. No other window or filter has been seen for this endpoint, so none is offered.
trend[]: role value = the refund amount by day, lastValue = the same days of the 7 days before (one point per day of the
window, compare day by day); each point is { label "MM/DD", value } in the unit shown (fen = 分, the page shows 元 = value / 100).
timeDistribution[]: the page's split by refund time after payment, points labelled with the platform's own words. A value
null means the platform sent no number (not 0). A series the platform sends with no points is returned empty, and a comparison
series the answer does not carry is simply absent; a missing asked-for series, a malformed point or a unit code that is not a number
is an error ([SCHEMA_MISMATCH], exit 1).
Not verified: other indicators and filters, HTTP.
`;

/** The two charts of one analyse_overview answer, checked against the contract above. Exported for tests. */
export function refundTrend(json, index) {
    const what = '罗盘退款趋势';
    const trend = chartOf(moduleOf(json, 'refund_trend_chart', what), `${what} trend`).series;
    const dist = chartOf(moduleOf(json, 'refund_time_distribution_chart', what), `${what} time distribution`).series;
    if (!trend.some((s) => s.name === index)) throw mismatch(what, `refund_trend_chart has no series "${index}"`);
    if (!dist.some((s) => s.name === index)) throw mismatch(what, `refund_time_distribution_chart has no series "${index}"`);
    return { trend: trend.map((s) => ({ ...s, role: seriesRole(s.name, index) })), timeDistribution: dist };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'refund_amt';
    if (!REFUND_TREND_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${REFUND_TREND_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/trade/refund_analyse_v2/analyse_overview',
            query: {
                refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', trend_index_name: index, refund_stage_type: '-1',
                content_type: '0', sale_type: '0',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘退款趋势' });
        return {
            result: {
                site: site.id, command: 'refund-trend', window: windowResult(w), index,
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', saleType: 0, contentType: 0, refundStageType: -1, refundStageTypeName: 'All' },
                ...(opts.raw ? { response: json } : refundTrend(json, index)),
            },
        };
    } finally {
        t.close();
    }
}
