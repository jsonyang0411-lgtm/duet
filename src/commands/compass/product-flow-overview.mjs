// `compass product-flow-overview`: the shop's product traffic overview — exposure, click and payment users of the whole shop's
// products and their conversion rates — 罗盘 商品 › 商品流量分析 (page /shop/commodity/traffic-analysis; CP-07).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/product/product_flow_analysis/flow_overview_card
//   date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "", is_activity
//   false, index_selected = product_show_cnt,product_show_ucnt,product_click_cnt,product_click_ucnt,
//   product_new_cus_click_ucnt_rate,product_old_cus_click_ucnt_rate,pay_ucnt,product_show_click_converse_uv_rate,
//   product_click_pay_converse_uv_rate,product_show_pay_converse_uv_rate,per_user_price,gmv_per_user (the page's 12 cards; the
//   answer's meta named exactly these, in this order). The only window offered is 近7天 (date_type 21, the 7 days ending
//   yesterday, Beijing time): no other date_type was ever sent to this endpoint.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: [ { cell_info } ] (exactly one row), meta: [{ index_name,
//   index_display, index_tip }…], extra: { update_time } }. cell_info.<name>.<name>_index_value and .<name>_index_values
//   (the same content twice) = { cell_type, index_values: { value { unit, value }, out_period_ratio, ahead, benchmark } }.
// Labels (the answer's own meta): product_show_cnt 商品曝光次数, product_show_ucnt 商品曝光人数, product_click_cnt 商品点击次数,
// product_click_ucnt 商品点击人数, product_new_cus_click_ucnt_rate 新客点击占比, product_old_cus_click_ucnt_rate 老客点击占比,
// pay_ucnt 商品成交人数, product_show_click_converse_uv_rate 曝光点击率, product_click_pay_converse_uv_rate 点击支付率,
// product_show_pay_converse_uv_rate 曝光支付率, per_user_price 客单价, gmv_per_user UV价值.
// Units (common.mjs codes): counts 5, the rates and shares 4 (fractions), per_user_price and gmv_per_user 3 (fen), out_period_ratio 4,
// ahead 4 (a fraction in [0, 1] on all 12 cards), benchmark in the unit of its value. The six funnel figures of
// product-flow-funnel were exactly equal to the same figures here (same window). `ahead` and `benchmark` are read from their
// names alone (what peers, what percentile: not stated by anything captured); the page's display was not compared.
// extra.update_time is the platform's own data-time text (19 characters); it is passed on as `updateTime` unchanged — its time
// zone is not stated.
//
// meta must name every one of the 12 indicators the request asked for (the rows come from meta, so an empty or short meta would
// read as "no indicators"): otherwise SCHEMA_MISMATCH. One it names but the row does not carry is listed with present false.
//
// Not seen: any other window, an empty card, a shop with no traffic, other index sets. HTTP form: not yet checked.

import { beijingDate, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { RANK_DATE_TYPE_NAME, flowCardRows, last7Days, nowOf, windowQuery } from './market-common.mjs';

export const INDEXES = [
    'product_show_cnt', 'product_show_ucnt', 'product_click_cnt', 'product_click_ucnt', 'product_new_cus_click_ucnt_rate',
    'product_old_cus_click_ucnt_rate', 'pay_ucnt', 'product_show_click_converse_uv_rate', 'product_click_pay_converse_uv_rate',
    'product_show_pay_converse_uv_rate', 'per_user_price', 'gmv_per_user',
];

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass product-flow-overview — 罗盘 商品流量分析: the shop's product traffic cards (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Window: the page's own ${RANK_DATE_TYPE_NAME} (date_type 21, the 7 days ending yesterday, Beijing time); no other window has been seen
sent to this endpoint, so none is offered. Each row: indicator (the platform's name), label (the page's own head text),
present, unit (fen = 分, the page shows 元 = / 100; count; ratio = a fraction, the page shows × 100 %), unitCode, value,
changeRatio (较上周期, a fraction), ahead (a fraction in [0, 1]) and benchmark (a figure in the value's unit) — the last two
read from their names alone. An indicator the answer names but does not carry is listed with present false and null numbers, and
in "missing". updateTime is the platform's own data-time text. The 12 cards: 商品曝光次数, 商品曝光人数, 商品点击次数,
商品点击人数, 新客点击占比, 老客点击占比, 商品成交人数, 曝光点击率, 点击支付率, 曝光支付率, 客单价, UV价值. Not verified: the page's
display, other windows, what ahead / benchmark compare against.
`;

export async function run(opts, ctx) {
    const site = SITES.compass;
    const window = last7Days(beijingDate(0, nowOf(ctx)));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/product/product_flow_analysis/flow_overview_card',
            query: { ...windowQuery(window), activity_id: '', is_activity: 'false', index_selected: INDEXES.join(',') },
        });
        const json = await readJson(t, site, request, { what: '商品流量概览' });
        // The answer is checked with --raw too: a changed answer is never returned as if it were the page's.
        const shaped = flowCardRows(json, '商品流量概览', INDEXES);
        const updated = json.extra?.update_time;
        return {
            result: {
                site: site.id, command: 'product-flow-overview', dateType: window.dateType, dateTypeName: RANK_DATE_TYPE_NAME,
                window: { begin: window.begin, end: window.end },
                ...(opts.raw ? { response: json } : {
                    updateTime: typeof updated === 'string' && updated ? updated : null,
                    ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows,
                }),
            },
        };
    } finally {
        t.close();
    }
}
