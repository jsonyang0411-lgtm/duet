// `compass product-flow-funnel`: the shop's product traffic funnel — exposure users → click users → payment users and the three
// conversion rates — 罗盘 商品 › 商品流量分析 (page /shop/commodity/traffic-analysis; CP-07).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_source_funnel
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "", is_activity
//   false, content_type 1. content_type 1 is the only value seen (what other values select was never captured). The only window
//   offered is 近7天 (date_type 21, the 7 days ending yesterday, Beijing time): no other date_type was ever sent to this endpoint.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info } ] (exactly one row), meta: [{ index_name,
//   index_display }…] } — six indicators, each cell_info.<name>.<name>_index_value(s) = { cell_type, index_values: { value
//   { unit, value }, out_period_ratio } }. Labels (the answer's own meta): product_show_ucnt 商品曝光人数, product_click_ucnt
//   商品点击人数, pay_ucnt 商品成交人数, product_show_click_converse_uv_rate 曝光点击率, product_click_pay_converse_uv_rate 点击支付率,
//   product_show_pay_converse_uv_rate 曝光支付率.
// Units (common.mjs codes): the three user counts 5, the three rates 4 (fractions), out_period_ratio 4. The six figures were
// exactly equal to the same six of product-flow-overview for the same window; the rates are the ratios of the counts (checked
// exactly on the five rows of the conversion table of product-flow-conversion, all three rate identities).
//
// meta must name all six of these (INDEXES), otherwise SCHEMA_MISMATCH: the rows come from meta, so an empty or short meta would
// read as "no indicators".
//
// Not seen: any other window or content_type, an empty funnel. HTTP form: not yet checked.

import { beijingDate, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { RANK_DATE_TYPE_NAME, flowCardRows, last7Days, nowOf, windowQuery } from './market-common.mjs';

/** The six indicators the funnel's meta named on the capture (the request sends no index_selected: the card's set is the page's). */
export const INDEXES = [
    'product_show_ucnt', 'product_click_ucnt', 'pay_ucnt', 'product_show_click_converse_uv_rate', 'product_click_pay_converse_uv_rate',
    'product_show_pay_converse_uv_rate',
];

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass product-flow-funnel — 罗盘 商品流量分析: the shop's product traffic funnel (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered (nor another content_type: 1 is the page's). Each row: indicator (the platform's
name), label (the page's own head text), present, unit (count; ratio = a fraction, the page shows × 100 %), unitCode, value,
changeRatio (较上周期, a fraction); ahead and benchmark are null on this endpoint. The funnel: 商品曝光人数, 商品点击人数,
商品成交人数, 曝光点击率, 点击支付率, 曝光支付率. Not verified: the page's display, other windows and content types.
`;

export async function run(opts, ctx) {
    const site = SITES.compass;
    const window = last7Days(beijingDate(0, nowOf(ctx)));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/product/product_flow_analysis/flow_source_funnel',
            query: { ...windowQuery(window), activity_id: '', is_activity: 'false', content_type: '1' },
        });
        const json = await readJson(t, site, request, { what: '商品流量漏斗' });
        // The answer is checked with --raw too: a changed answer is never returned as if it were the page's.
        const shaped = flowCardRows(json, '商品流量漏斗', INDEXES);
        return {
            result: {
                site: site.id, command: 'product-flow-funnel', dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end },
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}
