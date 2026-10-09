// `compass settlement-trend`: the 罗盘 结算分析 page's daily trend of 广告消耗 (ad_costed_amt), last 7 days and the 7 before.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/overview/index_trend with date_type 21 (近7天), begin_date = 6 days before
// yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, index_selected ad_costed_amt,
// trend_type 1 (overall view; the front-end enum of the trade page: 1 看整体, 2 看售卖类型, 3 看载体, 4 看投放时段, 5 趋势对比),
// operate_type 0, content_type 0 and traffic_channel 1. Unlike the trade page's trend, this request carries no
// trend_benchmark_type. Only ad_costed_amt has been seen in a request for this endpoint, so it is the only indicator offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): the trade trend's shape — data.module_data.trade_core_index_trend.unify_chart_info with axis_config,
// axis_data { ad_costed_amt: [point…], ad_costed_amt_benchmark: [point…] } (14 points each, "MM/DD": the 7 days before the
// window, then the window), extra { begin_date "7", end_date "13" } (positions of the window's first and last day) and
// unit_type 3 (fen). Inside the capture the window's 7 points added up to the settlement card's ad_costed_amt and the 7 before
// to its last_value (settlement.mjs). Which peer benchmark the second series is was not sent (the request names no type).
//
// Not seen: other indicators, other views, other windows, a point without y in this chart.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { chartOf, mismatch, moduleOf, pageWindow, seriesRole, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators whose trend request has been seen on this page. */
export const SETTLEMENT_TREND_INDEXES = Object.freeze(['ad_costed_amt']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-trend — 罗盘 结算分析: daily trend of 广告消耗 for the last 7 days and the 7 before (read only)

  --index <name>       ad_costed_amt (the only indicator whose trend request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店 · 不限载体 · 不限投放时段,
overall view (trend_type 1). No other window or view has been seen for this endpoint, so none is offered.
series[]: role value = 广告消耗 by day, benchmark = the platform's peer series (the request names no type; the platform labels the
series itself in series[].display — 同行基准 in the capture); each point is { label "MM/DD", value } in the unit shown (fen = 分, the
page shows 元 = value / 100). The series cover the 7 days before the window first and then the window; windowPoints gives the
positions of the window's first and last day among the points as the platform reports them (null when its extra does not carry a
pair of positions). A value null
means the platform sent no number for that day (not 0). A series the platform sends with no points is returned empty, and a
comparison series the answer does not carry is simply absent from series[]; a missing asked-for series, a malformed point or a unit
code that is not a number is an error ([SCHEMA_MISMATCH], exit 1).
Not verified: other indicators, windows and views, HTTP.
`;

/** The series of one overview/index_trend answer, checked against the contract above. Exported for tests. */
export function settlementTrend(json, index) {
    const what = '罗盘结算趋势';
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
    const index = opts.index ?? 'ad_costed_amt';
    if (!SETTLEMENT_TREND_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${SETTLEMENT_TREND_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense/overview/index_trend',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', index_selected: index, trend_type: '1', operate_type: '0',
                content_type: '0', traffic_channel: '1',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘结算趋势' });
        return {
            result: {
                site: site.id, command: 'settlement-trend', window: windowResult(w), index,
                ...(opts.raw ? { response: json } : settlementTrend(json, index)),
            },
        };
    } finally {
        t.close();
    }
}
