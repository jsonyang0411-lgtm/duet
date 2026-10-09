// `compass refund-breakdown`: the 罗盘 退款分析 page's refund amount by 售卖类型 and 载体, with each one's refund rate, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/carrier_index with date_type 21 (近7天), begin_date = 6 days before yesterday,
// end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0, prod_id "" (no product
// filter) and refund_stage_type -1. The enums behind the filters are named in refund-products.mjs; only these values have been
// seen for this endpoint, so no filter (and no product id) is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.GetRefundCarrierIndex.compass_general_multi_index_card_value with basic_meta and
// data[0], which maps "<operate>#<content>#refund_amt" (operate total 合计, self_employed 自营 or bring_goods 合作; content all, live
// 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他) to { index_value: { value, value_ratio,
// out_period_ratio? }, extension: { "<key>_rate": { cell_type, value } } }, 18 keys; the extension cell is that entry's refund
// rate (unit 4; an entry with nothing to report sends only a cell_type, and a cell with no value is not projected). Inside the
// capture the total#all amount equalled the stage card's total refund (refund.mjs), the five carriers added up to the total, and
// bring_goods + self_employed to it too; each carrier's total figure equalled the carrier table's row (refund-carriers.mjs). Units:
// refund_amt 3 = fen, value_ratio and the rates 4 = a fraction.
//
// Not seen: other filters, a product filter, a key missing from the answer.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, breakdownRows, cardOf, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-breakdown — 罗盘 退款分析: refund amount by 售卖类型 and 载体, with refund rates (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), all stages, by payment time,
no product filter. No other window or filter has been seen for this endpoint, so none is offered. Each row: operate (total 合计,
self_employed 自营, bring_goods 合作) and content (all 不限, live 直播, video 短视频, product_card 商品卡, artc_video 图文,
other_content 其他) with the refund amount value and its unit (fen = 分, the page shows 元 = value / 100), share = its fraction,
changeRatio where the platform sends one, and extension[] — the entry's refund rate ({ name, value, unit }, a fraction). A field
the platform did not send is null (not 0). There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Not verified: other windows and filters, HTTP.
`;

/** The rows of one carrier_index answer, checked against the contract above. Exported for tests. */
export function refundBreakdown(json) {
    const what = '罗盘退款构成';
    const { values } = cardOf(moduleOf(json, 'GetRefundCarrierIndex', what), what);
    return breakdownRows(values, what, { extension: true });
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/trade/refund_analyse_v2/carrier_index',
            query: { refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', prod_id: '', refund_stage_type: '-1' },
        });
        const json = await readJson(t, site, request, { what: '罗盘退款构成' });
        return {
            result: {
                site: site.id, command: 'refund-breakdown', window: windowResult(w),
                filters: { refundTimeType: 0, refundTimeTypeName: 'Pay', refundStageType: -1, refundStageTypeName: 'All' },
                ...(opts.raw ? { response: json } : { rows: refundBreakdown(json) }),
            },
        };
    } finally {
        t.close();
    }
}
