// `compass trade-trend`: the 罗盘 交易分析 page's daily trend of 成交金额 (income_amt) over the last 7 days and the 7 before.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET /compass_api/shop/common/trade/core_trend_v3
// with date_type 21 (近7天), begin_date = 6 days before yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"),
// activity_id "", is_activity false, operate_type 0 (全店), content_type 0 (不限), traffic_channel 1 (不限), index_selected
// income_amt, trend_type 1 and trend_benchmark_type 2. trend_type is the page's view switch (front-end enum: 1 看整体,
// 2 看售卖类型, 3 看载体, 4 看投放时段, 5 趋势对比); only 1 has been seen. The page takes trend_benchmark_type from the
// indicator's own card (this capture's core_index_v3 card of income_amt said 2 = 同行顶尖); only income_amt with type 2 has
// been seen, so it is the only indicator offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.trade_core_index_trend.unify_chart_info — axis_config [{ index_name,
// index_display, index_unit 3 }], axis_data { income_amt: [point…], income_amt_benchmark: [point…] }, extra { begin_date "7",
// end_date "13" }. A point is { index_name, x_str "MM/DD", x_timestamp (0), y }. Each series had 14 points, the 7 days before
// the window and then the 7 days of the window; extra's two numbers are the positions (0-based) of the window's first and last
// day among the points (x_str[7] and x_str[13] were the window's own first and last day). Inside the capture the sum of the
// window's 7 points equalled the trade card's income_amt value, and the sum of the 7 before equalled its last_value (trade.mjs),
// so y is a daily amount in the card's unit (fen). The second series is the peer benchmark of type 2.
//
// Not seen: other indicators, other views, other windows, a point without y in this chart.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { chartOf, mismatch, moduleOf, pageWindow, seriesRole, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators whose trend request has been seen on this page, with the trend_benchmark_type the page sent. */
export const TRADE_TREND_INDEXES = Object.freeze({ income_amt: { benchmarkType: 2 } });

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-trend — 罗盘 交易分析: daily trend of 成交金额 for the last 7 days and the 7 before (read only)

  --index <name>       income_amt (the only indicator whose trend request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店 · 不限载体 · 不限投放时段,
overall view (trend_type 1). No other window or view has been seen for this endpoint, so none is offered.
series[]: role value = 成交金额 by day, benchmark = the peer series, which the platform labels itself (series[].display; 同行顶尖 in
the capture); each point is { label "MM/DD", value } in the unit shown (fen = 分, the page shows 元 = value / 100). The series
cover the 7 days before the window first and then the window; windowPoints gives the positions of the window's first and last day
among the points as the platform reports them (null when its extra does not carry a pair of positions). A value null means the platform sent no number for that day
(not 0). A series the platform sends with no points is returned empty, and a comparison series the answer does not carry is simply
absent from series[]; a missing asked-for series, a malformed point or a unit code that is not a number is an error
([SCHEMA_MISMATCH], exit 1).
filters.trendBenchmarkType is what was SENT: trend_benchmark_type 2, the value in the page's request in the capture. The page takes it
from the indicator's own card, which this command does not read (not read here, so it is not checked against this shop's card); the
result therefore names no peer tier of its own, only the platform's series label.
Not verified: other indicators, windows and views, HTTP.
`;

/** The series of one core_trend_v3 answer, checked against the contract above. Exported for tests. */
export function tradeTrend(json, index) {
    const what = '罗盘交易趋势';
    const { series, extra } = chartOf(moduleOf(json, 'trade_core_index_trend', what), what);
    if (!series.some((s) => s.name === index)) throw mismatch(what, `axis_data has no series "${index}"`);
    const first = extra && /^\d+$/.test(String(extra.begin_date)) ? Number(extra.begin_date) : null;
    const last = extra && /^\d+$/.test(String(extra.end_date)) ? Number(extra.end_date) : null;
    return {
        windowPoints: first !== null && last !== null ? { first, last } : null,
        series: series.map((s) => ({ ...s, role: seriesRole(s.name, index) })),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'income_amt';
    if (!Object.hasOwn(TRADE_TREND_INDEXES, index)) {
        throw usageError(`--index ${index} is not offered: only ${Object.keys(TRADE_TREND_INDEXES).join(', ')} has been seen in a page request for this endpoint`,
            'The page takes trend_benchmark_type from the indicator\'s card; that has not been checked for the other indicators.');
    }
    const benchmarkType = TRADE_TREND_INDEXES[index].benchmarkType;
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/core_trend_v3',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', operate_type: '0', content_type: '0', traffic_channel: '1',
                index_selected: index, trend_type: '1', trend_benchmark_type: String(benchmarkType),
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘交易趋势' });
        return {
            result: {
                site: site.id, command: 'trade-trend', window: windowResult(w), index,
                filters: { trendType: 1, trendBenchmarkType: benchmarkType },
                ...(opts.raw ? { response: json } : tradeTrend(json, index)),
            },
        };
    } finally {
        t.close();
    }
}
