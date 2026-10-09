// `compass refund-compose-chart`: the 罗盘 退款分析 page's 退款构成 chart — per carrier, the refund amount, the 自营 / 合作 refund rates against their peer benchmark, each one's share,
// and which carrier the platform says needs attention (CP-03: the graphic form of the refund composition). Read only.
//
// The request (one; grade A for the method, path, query keys, headers and the answer's shape — the refund page capture of 2026-09-28 has it once — and B for the values): GET
// /compass_api/shop/trade/refund_analyse_v2/compose_graphic with the headers x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request) and the query keys in the
// captured order refund_time_type, date_type, end_date, begin_date, activity_id, is_activity. The page (transaction/static/js/async/shop_refund-analysis.4cee9838.js @102326) calls
// `(0,J.$41)({...Y(refundQueryData), refund_stage_type: <the section's stage, unset on the capture>})`; $41 is compose_graphic in transaction/static/js/async/6204.a74e8371.js, and Y
// (@13149) spreads the page's refund query { refund_time_type, date_value } into { refund_time_type, date_type, end_date, begin_date, activity_id, is_activity } — the captured
// order. The values are the page's state on load, the same the other refund commands send for this page (refund-compose.mjs, refund-breakdown.mjs): refund_time_type 0 (by payment
// time), 近7天 (date_type 21, the 7 days ending yesterday), activity_id "", is_activity false. No stage is sent (the capture sent none).
//
// Answer contract (one capture): data.module_data.core_data.unify_chart_info = { axis_config: [{ index_name, index_display, index_unit } × 8], axis_data: { <series>: [{ index_name,
// x_str, x_timestamp, y? } × 5] × 8 }, unit_type: { <series>: code }, chart_type, item_type, y_type }. The x axis is the carrier: the page sums each series by x_str into
// 「carrierAmounts」 and shows the x_str whose need_focus point is 1 with 「退款金额占比高，且退款率与同行同层差距大的部分，需重点关注！」 (@102326). The captured series:
// refund_amt, self_employed_refund_amt_rate / _benchmark / _ratio, bring_goods_refund_amt_rate / _benchmark / _ratio, need_focus. (The page code also reads
// self_employed_refund_amt and bring_goods_refund_amt, which the captured answer did not carry: they are read when present, like every series.) A point without y has no value
// (null, never 0). Units are 罗盘's codes (common.mjs: 3 fen, 4 ratio, 5 count, 6 none).
//
// Not seen: another window, a stage, a refund time type other than 0, an empty chart. HTTP form: not yet checked (the other refund reads answered over HTTP on 2026-09-29).

import { APP_HEADERS, chartOf, moduleOf, windowQuery } from './common.mjs';
import { READ_HELP, READ_OPTIONS, mismatch, runRead } from './analysis-common.mjs';

export const PATH = '/compass_api/shop/trade/refund_analyse_v2/compose_graphic';
const WHAT = '罗盘退款构成图';

export const options = { ...READ_OPTIONS };

export const help = `dy compass refund-compose-chart — 罗盘 退款分析 退款构成 chart: per carrier, refund amount, 自营 / 合作 refund rates against peers, shares, the carrier to watch (read only)

${READ_HELP}
One request, the page's own: GET ${PATH} with refund_time_type 0 (by payment time), the page's 近7天 (date_type 21, the 7 days ending yesterday, Beijing time),
activity_id "" and is_activity false. No other window, time type or stage has been seen sent, so none is offered.
Result: series [{ name, display (the platform's label), unit, unitCode }] and carriers [{ carrier (the x label as the platform sends it), needFocus (true where the
platform's need_focus point is 1: the page then says 「退款金额占比高，且退款率与同行同层差距大的部分，需重点关注！」; false for 0; null when it sent none), values
{ <series>: number | null } }] in the platform's order. The captured series: refund_amt (fen = 分; the page shows 元 = / 100), self_employed_refund_amt_rate and
bring_goods_refund_amt_rate (自营 / 合作 refund rates, fractions), their _benchmark (the peer figure) and their _ratio (each one's share). A point the platform sent
without a value is null, never 0. An empty or changed chart is SCHEMA_MISMATCH (exit 1).
Not verified: the page's display, other windows, time types and stages, the HTTP form.
`;

/** The chart of one compose_graphic answer, pivoted by carrier, checked against the contract above. Exported for tests. */
export function composeChartOf(json, what = WHAT) {
    const { series } = chartOf(moduleOf(json, 'core_data', what), what);
    const carriers = new Map();
    for (const s of series) {
        const seen = new Set();
        for (const p of s.points) {
            if (seen.has(p.label)) throw mismatch(`${what} series ${s.name}`, `the carrier "${p.label.slice(0, 20)}" appears twice`);
            seen.add(p.label);
            if (!carriers.has(p.label)) carriers.set(p.label, { carrier: p.label, needFocus: null, values: {} });
            const row = carriers.get(p.label);
            if (s.name === 'need_focus') row.needFocus = p.value === 1 ? true : p.value === 0 ? false : null;
            else row.values[s.name] = s.unitCode === 6 ? null : p.value;
        }
    }
    // no series, or series without points: an empty chart is not "no refunds"
    if (carriers.size === 0) throw mismatch(what, 'the chart has no points (an empty chart is not "no refunds")');
    const names = series.filter((s) => s.name !== 'need_focus').map((s) => s.name);
    for (const row of carriers.values()) for (const n of names) if (!Object.hasOwn(row.values, n)) row.values[n] = null;
    return {
        series: series.map(({ name, display, unit, unitCode }) => ({ name, display, unit, unitCode })),
        carriers: [...carriers.values()],
    };
}

export async function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'refund-compose-chart', label: WHAT, path: PATH, window: 'last7', headers: APP_HEADERS,
        query: (w) => {
            const d = windowQuery(w);
            return { refund_time_type: '0', date_type: d.date_type, end_date: d.end_date, begin_date: d.begin_date, activity_id: '', is_activity: 'false' };
        },
        read: (json) => composeChartOf(json),
    });
}
