// `compass product-flow-loss-card`: how many of the shop's product clickers left without buying — the headline of the 流量流失 section — 罗盘 商品 › 商品流量分析 (page
// /shop/commodity/traffic-analysis; CP-07). Read only. The destinations (which products they went to) are `compass product-flow-loss`.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_loss_card
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "", is_activity false — with both app headers (x-e2e-platform: compass
//   and Agw-Js-Conv: str, both on the captured request). No option changes the window.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info: { flow_out_ucnt: { flow_out_ucnt_index_value, flow_out_ucnt_index_values (identical) } } } ] (exactly one
//   row), meta: [ { index_name "flow_out_ucnt", index_display "流失人数", index_tip } ] }. The cell is { cell_type 2, index_values: { value { unit 5, value }, out_period_ratio { unit 4,
//   value } } }. The platform's own definition (index_tip, the page shows it as the hover text): the users who clicked one of the shop's products in the selected time but placed no order
//   of the shop in it, in any channel or genre. out_period_ratio is the change against the previous period (a fraction). Both the value and the ratio are the platform's numbers,
//   not compared with the page's display.
//
// Not seen: another window, a value of 0, an answer without out_period_ratio. HTTP form: not yet checked.

import { rowsField } from '../../read.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needString, runRead } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { countOf, twinMetric } from './flow-loss-common.mjs';

export const PATH = '/compass_api/shop/product/product_flow_analysis/flow_loss_card';
const WHAT = '罗盘商品流失人数';

export const options = { ...READ_OPTIONS };

export const help = `dy compass product-flow-loss-card — 罗盘 商品流量分析 › 流量流失: how many product clickers left without buying (read only)

${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen sent.
Result: indicator flow_out_ucnt, label (the platform's 流失人数), definition (the platform's own hover text: the users who clicked a product of the shop in the selected time but placed no
order of the shop in it, in any channel or genre), value (a count of users), unit / unitCode and changeRatio (the change against the previous period, a fraction; null when the platform
sends none). Which products those users went to: dy compass product-flow-loss.
Not verified: the page's display, other windows, a value of 0, the HTTP form.
`;

/** The card of one flow_loss_card answer, checked against the contract above. Exported for tests. */
export function lossCardOf(json, what = WHAT) {
    const data = rowsField(json, 'data', what);
    if (data.length !== 1 || !isObject(data[0]) || !isObject(data[0].cell_info)) throw mismatch(what, '"data" is not the one row with a cell_info the capture held');
    if (Object.keys(data[0].cell_info).join() !== 'flow_out_ucnt') throw mismatch(what, 'cell_info is not exactly the one "flow_out_ucnt" cell');
    const meta = rowsField(json, 'meta', what);
    if (meta.length !== 1 || meta[0]?.index_name !== 'flow_out_ucnt') throw mismatch(what, '"meta" is not the one "flow_out_ucnt" entry');
    const label = needString(meta[0], 'index_display', what);
    const tip = needString(meta[0], 'index_tip', what);
    const m = countOf(twinMetric(data[0], 'flow_out_ucnt', what), what, 'flow_out_ucnt');
    return { indicator: 'flow_out_ucnt', label: label === '' ? null : label, definition: tip === '' ? null : tip, ...m };
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'product-flow-loss-card', label: WHAT, path: PATH, window: 'last7', headers: APP_HEADERS,
        query: (w) => ({ ...windowQuery(w), activity_id: '', is_activity: 'false' }),
        read: (json) => lossCardOf(json),
    });
}
