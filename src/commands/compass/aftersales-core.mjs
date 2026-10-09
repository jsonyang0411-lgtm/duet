// `compass aftersales-core`: the shop's 售后分析 core indicators over the last 30 days — 罗盘 体验 › 售后分析 (page
// /shop/service/aftersales-analysis; CP-12).
//
// Same request the page sends (captured 2026-09-28): GET
// /compass_api/shop/promise/after_sale_analysis/core_data with date_type 23 (近30天) and begin_date / end_date "YYYY/MM/DD 00:00:00" =
// the 30 days ending yesterday (the capture: 2026/08/29 … 2026/09/27, taken on 09/28), activity_id "". No other window has been seen
// sent to this endpoint, so none is offered; no filter exists.
//
// Answer: six indicators (aftsale_cnt, aftsale_order_cnt_rate, rfnd_only_selfdur, return_rfnd_selfdur, aftsale_rfsd_rate,
// shop_blamed_rate), each its own row of `data`, listed in `meta`; the shape, the units and what is left out are in
// promise-common.mjs. The labels come from the answer's own meta (page UI text). Units seen: aftsale_cnt count (5), the three rates
// fraction (4), the two 时长 indicators code 2 (TIME; the page's formatter reads it as seconds — not compared with its display).
// Each indicator also carries a 30-point trend (the page's chart), the last-period change, the peer lines `ahead` and `benchmark`
// and `extra` cells whose meaning is not established.
//
// Not seen: an answer with an empty `data`, an indicator without its chart (refused, see promise-common.mjs), another window. HTTP form: not yet checked.

import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { runPromiseCard } from './promise-common.mjs';

export const PATH = '/compass_api/shop/promise/after_sale_analysis/core_data';

export const options = { ...TRANSPORT_OPTIONS, raw: { type: 'boolean' }, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass aftersales-core — 罗盘 售后分析: the shop's after-sales core indicators, last 30 days (read only)

  --raw                keep the platform's whole answer instead of the projected fields
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own 近30天 (date_type 23, the 30 days ending yesterday, Beijing time); no other window has been seen sent to this
endpoint, so none is offered, and the page has no filter here. One request per run.
Each indicator: indicator (the platform's name), label (the page's own text), value with its unit — fen = 分, ratio = a fraction (the
page shows × 100 %), count, time = the platform's code 2 (TIME: the page's shared formatter reads such a number as seconds; its display
was not compared), none = the platform sent no value ("-") — changeRatio (较上周期, a fraction; null when the cell has none), ahead and
benchmark (the peer lines as cells: { value, unit, unitCode }; their meaning is not established beyond their names), valueRatio,
extra (the cells the platform sends in extra_value under their own names; meanings not established) and trend ({ unit, unitCode, points:
[{ date, label, value }] }: the page's chart — exactly 30 points, one per window day, label MM/DD, date the window day of the label). An empty answer, an
indicator without its chart, or a chart of another length is refused (SCHEMA_MISMATCH): what a shop without after-sales gets was not seen.
Not verified: the page's display of any figure, other windows, the HTTP form.
`;

export function run(opts, ctx) {
    return runPromiseCard(opts, ctx, { command: 'aftersales-core', label: '售后分析核心指标', path: PATH });
}
