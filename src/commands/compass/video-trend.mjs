// `compass video-trend`: the 短视频 overview's daily trend of the shop's short-video pay amount, with the page's peer benchmark line —
// 罗盘 内容 › 短视频概览 (page /shop/video/overview; CP-05).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/video/overview/core_index_trend
//   begin_date / end_date "YYYY/MM/DD 00:00:00", date_type 21, activity_id "", index_selected pay_amt, range_type 0.
// pay_amt with range_type 0 is the only indicator / range this trend was ever requested for; no other is offered. Nor is any other window:
// date_type 21 (近7天, the 7 days ending yesterday, Beijing time) is the only one ever sent to this endpoint (the capture: 2026/09/21 …
// 2026/09/27, taken on 09/28).
// --scope account (added with CP-05's later commands): the 账号分析 page (/shop/video/self) asks the same chart of GET
// /compass_api/shop/video/account_analysis/core_index_trend with account_type 1 (自营账号: the front end's SELF_EMPLOY, video-common.mjs) — captured 2026-09-28: begin_date /
// end_date, date_type 21, activity_id "", index_selected pay_amt, range_type 0, account_type 1; the answer has the same chart (pay_amt and pay_amt_benchmark, seven points each).
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { core_data_0: { data_type 504, unify_chart_info: { axis_config:
//   [{ index_name, index_display, index_tip }…], axis_data: { pay_amt: [point…], pay_amt_benchmark: [point…] }, unit_type: { pay_amt: 3,
//   pay_amt_benchmark: 3 }, chart_type 1, item_type 0 } } } } }. A point is { index_name, x_str "MM/DD", y }; both series had seven points
//   with the same labels. unit 3 = fen (common.mjs; the page's shared formatter shows a price cell as value × 0.01 with a ¥ prefix). The
//   benchmark line is the platform's peer figure; what peers it is computed from is not stated by anything captured, and its label is the
//   page's own word (axis_config). Nothing in this capture is compared with another endpoint's total or with the page's display.
// The requested series (pay_amt) must be there with one point per window day (seven), a peer line either seven points or an empty list; any
// other count is SCHEMA_MISMATCH (a chart with six or eight days for a seven-day window is a changed answer); a point without y is null, not 0.
//
// Not seen: another indicator or range_type, another window, an empty trend (refused), a series other than the two above. HTTP form: not yet
// checked.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS, chartOf, mismatch, moduleOf, pageWindow, seriesRole, todayOf, windowQuery, windowResult } from './common.mjs';
import { scopeOption } from './video-common.mjs';

export const INDICATOR = 'pay_amt';
export const PATH = '/compass_api/shop/video/overview/core_index_trend';
export const ACCOUNT_PATH = '/compass_api/shop/video/account_analysis/core_index_trend';

export const options = { scope: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass video-trend — 罗盘 短视频概览: the daily trend of the shop's short-video pay amount and the peer benchmark line (read only)

  --scope <s>          overview (default: the 概览 page's request) | account (the 账号分析 page's request: 自营账号, account_type 1)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen sent to this endpoint, so
none is offered, and only the ${INDICATOR} trend (range_type 0) has been requested. One request per run.
"series": one entry per line of the chart — role value (${INDICATOR}: the shop's short-video pay amount by day) and role benchmark
(${INDICATOR}_benchmark: the platform's peer line; what peers it is computed from is not stated), each with the page's own label
(display), unit (fen = 分, the page shows 元 = / 100), unitCode and "points": [{ date, label, value }] (date = the window day whose MM/DD is
the point's label, null if none; value in the series' unit; null when the platform sent no number for that day — not 0). The pay_amt line has
one point per window day (seven), a peer line seven or none; another count is SCHEMA_MISMATCH.
Not verified: the page's display, other indicators and windows, the HTTP form.
`;

const mmdd = (date) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;

/** The chart of one core_index_trend answer, checked against the contract above; `window` is pageWindow('last7'). Exported for tests. */
export function videoTrend(json, window) {
    const what = '罗盘短视频概览趋势';
    const { series } = chartOf(moduleOf(json, 'core_data_0', what), what);
    const asked = series.find((s) => s.name === INDICATOR);
    if (!asked) throw mismatch(what, `axis_data has no series "${INDICATOR}"`);
    const days = [];
    for (let d = Date.parse(`${window.begin}T00:00:00Z`); d <= Date.parse(`${window.end}T00:00:00Z`); d += 86400e3) days.push(new Date(d).toISOString().slice(0, 10));
    const byLabel = new Map(days.map((d) => [mmdd(d), d]));
    return {
        series: series.map((s) => {
            const role = seriesRole(s.name, INDICATOR);
            const allowed = s.name === INDICATOR ? [days.length] : [0, days.length];
            if (!allowed.includes(s.points.length)) throw mismatch(`${what} series ${s.name}`, `${s.points.length} points for a ${days.length}-day window`);
            return { ...s, role, points: s.points.map((p) => ({ date: byLabel.get(p.label) ?? null, label: p.label, value: p.value })) };
        }),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const scope = scopeOption(opts);
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const query = { ...windowQuery(w), activity_id: '', index_selected: INDICATOR, range_type: '0', ...(scope === 'account' ? { account_type: '1' } : {}) };
        const request = buildRequest({ site, path: scope === 'account' ? ACCOUNT_PATH : PATH, query, headers: APP_HEADERS });
        const json = await readJson(t, site, request, { what: '罗盘短视频概览趋势' });
        const shaped = videoTrend(json, w);
        return { result: { site: site.id, command: 'video-trend', window: windowResult(w), index: INDICATOR, scope, ...(opts.raw ? { response: json } : shaped) } };
    } finally {
        t.close();
    }
}

