// `compass customer-core`: the shop's 客服分析 core indicators over the last 30 days — 罗盘 体验 › 客服分析 (page
// /shop/service/customer-analysis; CP-12).
//
// Same request the page sends (captured 2026-09-28): GET
// /compass_api/shop/promise/customer_analysis/core_data with date_type 23 (近30天) and begin_date / end_date "YYYY/MM/DD 00:00:00" =
// the 30 days ending yesterday, activity_id "". No other window has been seen sent to this endpoint, so none is offered.
//
// Answer: three indicators (manual_conv_cnt, avg_reply_round_dur, unsatisfied_rate) in ONE row of `data`, listed in `meta`; the shape,
// the units and what is left out are in promise-common.mjs. Units seen: manual_conv_cnt count (5), unsatisfied_rate fraction (4),
// avg_reply_round_dur code 2 (TIME; the page's formatter reads it as seconds — not compared with its display). The two rate / duration
// indicators carry `extra` cells (twelve excellent_service_* / level / warning names) that held only a unit in the capture.
//
// Not seen: an answer with an empty `data`, an indicator without its chart, another window. HTTP form: not yet checked.

import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { runPromiseCard } from './promise-common.mjs';

export const PATH = '/compass_api/shop/promise/customer_analysis/core_data';

export const options = { ...TRANSPORT_OPTIONS, raw: { type: 'boolean' }, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass customer-core — 罗盘 客服分析: the shop's customer-service core indicators, last 30 days (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); no other window has been seen sent to this
endpoint, so none is offered, and the page has no filter here. One request per run.
Each indicator: indicator (the platform's name), label (the page's own text), value with its unit — ratio = a fraction (the page shows
× 100 %), count, time = the platform's code 2 (TIME: the page's shared formatter reads such a number as seconds; its display was not
compared), none = the platform sent no value ("-") — changeRatio (较上周期, a fraction; null when the cell has none), ahead and
benchmark (the peer lines as cells: { value, unit, unitCode }; meanings not established beyond their names), valueRatio, extra (the cells
the platform sends in extra_value under their own names — the excellent_service_* ones carried only a unit in the capture; meanings not
established) and trend ({ unit, unitCode, points: [{ date, label, value }] }: the page's chart — exactly 30 points, one per window day, label MM/DD,
date the window day of the label). An empty answer, an indicator without its chart, or a chart of another length is refused (SCHEMA_MISMATCH).
Not verified: the page's display of any figure, other windows, the HTTP form.
`;

export function run(opts, ctx) {
    return runPromiseCard(opts, ctx, { command: 'customer-core', label: '客服分析核心指标', path: PATH });
}
