// `compass trend`: the 罗盘 home page's intraday trend of 成交金额 (income_amt) — today by hour, against yesterday.
//
// Same request the home page (/shop, captured 2026-09-28) sends: GET /compass_api/shop/common/homepage/core_trend_v3
// with begin_date = end_date = "YYYY/MM/DD 00:00:00" (today), date_type 1 (实时), activity_id "", index_name income_amt,
// operate_type 0 and trend_benchmark_type 1. The page takes trend_benchmark_type from the indicator's own card
// (core_index_v3 extra_value.benchmark_type: 1 for income_amt in that capture); the page polls this endpoint every 60 s in
// 实时. Only income_amt with type 1 has been seen in a page request, so it is the only indicator offered.
//
// Date rule: with date_type 1 the platform ignores the dates (established for core_index_v3, core-index.mjs); no other
// date_type has been seen for THIS endpoint, so no --date is offered: it reads today.
//
// Answer (seen 2026-09-28): data.module_data.homepage_core_index_trend.unify_chart_info with axis_config [{ index_name,
// index_display, index_unit }], axis_data { <index>: [point…], <index>_last_value: [point…] } and unit_type. A point is
// { index_name, x_str "HH:00", x_timestamp (0 in the capture), y }; there were 24 points a series, and the points for the
// hours after the time of the request had NO y at all (projected as value null, never 0). y was non-decreasing over the
// hours: a running total. The last point of <index>_last_value equalled the same capture's core_index_v3 last_value for the
// indicator (which the page labels 昨日 in 实时), so the comparison series is yesterday. Unit: index_unit 3 = fen, the unit
// of the same indicator's card (common.mjs); the platform's own number is returned.
//
// Not seen: other indicators, other date types, an answer at the start of the day (whether all y are missing then).

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { chartOf, mismatch, moduleOf, pageWindow, seriesRole, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators whose trend request has been seen, with the trend_benchmark_type the page sent for each. */
export const TREND_INDEXES = Object.freeze({ income_amt: { benchmarkType: '1' } });

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trend — 罗盘 home: today's trend of 成交金额 by hour, against yesterday (read only)

  --index <name>       income_amt (the only indicator whose trend request has been seen)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads today (date_type 1, 实时); the platform ignores the dates with that type, so no --date is offered, and no other
window has been seen for this endpoint. series[]: role value = today, lastValue = yesterday (the page's 昨日); each
point is { label "HH:00", value } and the value is the running total up to that hour in the unit shown (fen = 分, the
page shows 元 = value / 100). A value null means the platform sent none for that hour (seen for the hours after the time of
the request) — it is not 0. A series the platform sends with no points is returned empty, and a comparison series the answer
does not carry is simply absent from series[]; a missing asked-for series, a malformed point or a unit code that is not a number is
an error ([SCHEMA_MISMATCH], exit 1).
trend_benchmark_type is sent as the constant 1, the value in the page's request in the capture: the page takes it from the
indicator's own card, which this command does not read (not read here, so it is not checked against this shop's card).
Not verified: other indicators, other windows, HTTP.
`;

/** The series of one core_trend_v3 answer, checked against the contract above. Exported for tests. */
export function trendSeries(json, index) {
    const what = '罗盘首页趋势';
    const { series } = chartOf(moduleOf(json, 'homepage_core_index_trend', what), what);
    if (!series.some((s) => s.name === index)) throw mismatch(what, `axis_data has no series "${index}"`);
    return series.map((s) => ({ ...s, role: seriesRole(s.name, index) }));
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'income_amt';
    if (!Object.hasOwn(TREND_INDEXES, index)) {
        throw usageError(`--index ${index} is not offered: only ${Object.keys(TREND_INDEXES).join(', ')} has been seen in a page request for this endpoint`,
            'The page takes trend_benchmark_type from the indicator\'s card; that has not been checked for the other indicators.');
    }
    const w = pageWindow('today', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/homepage/core_trend_v3',
            query: { ...windowQuery(w), activity_id: '', index_name: index, operate_type: '0', trend_benchmark_type: TREND_INDEXES[index].benchmarkType },
        });
        const json = await readJson(t, site, request, { what: '罗盘首页趋势' });
        return {
            result: {
                site: site.id, command: 'trend', window: windowResult(w), index,
                ...(opts.raw ? { response: json } : { series: trendSeries(json, index) }),
            },
        };
    } finally {
        t.close();
    }
}
