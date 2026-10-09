// `compass settlement-breakdown`: the 罗盘 结算分析 page's split of 广告消耗 (ad_costed_amt) by 售卖类型 and 载体, last 7 days.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/overview/pie_chart with date_type 21 (近7天), begin_date = 6 days before
// yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, index_name ad_costed_amt,
// operate_type 0, content_type 0, traffic_channel 1, first_dim operate_type and second_dim content_type. Only ad_costed_amt and
// this view have been seen for this endpoint, so they are all that is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): the trade breakdown's shape (trade-breakdown.mjs) — data.module_data.trade_core_index_pie_and_bar
// .compass_general_multi_index_card_value, data[0] mapping "<operate>#<content>#ad_costed_amt" and "<operate>#total" to
// { index_value: { value, value_ratio, last_value, … } } (12 keys), with extra_value.data_not_ready_flag cells. Inside the
// capture the two totals added up to the settlement card's ad_costed_amt (settlement.mjs): value is the amount in its unit
// (fen), value_ratio a fraction.
//
// Not seen: other indicators, other views, other windows, a group missing from the answer.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, breakdownRows, cardOf, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators whose breakdown request has been seen on this page. */
export const SETTLEMENT_BREAKDOWN_INDEXES = Object.freeze(['ad_costed_amt']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-breakdown — 罗盘 结算分析: 广告消耗 by 售卖类型 and 载体 for the last 7 days (read only)

  --index <name>       ad_costed_amt (the only indicator whose breakdown request has been seen on this page)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店 · 不限载体 · 不限投放时段,
split by 售卖类型 then 载体 (first_dim operate_type, second_dim content_type). No other window or view has been seen for
this endpoint, so none is offered. Each row: operate (self_employed 自营, bring_goods 合作) and content (live 直播, video 短视频,
product_card 商品卡, artc_video 图文, other_content 其他, or total) with value and its unit (fen = 分, the page shows
元 = value / 100), share = its fraction, and — where the platform sent them — lastValue, change, changeRatio and the peer
benchmark. A field the platform did not send is null (not 0). There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Not verified: other indicators, windows and views, HTTP.
`;

/** The rows of one overview/pie_chart answer, checked against the contract above. Exported for tests. */
export function settlementBreakdown(json) {
    const what = '罗盘结算构成';
    const { values } = cardOf(moduleOf(json, 'trade_core_index_pie_and_bar', what), what);
    return breakdownRows(values, what);
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'ad_costed_amt';
    if (!SETTLEMENT_BREAKDOWN_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${SETTLEMENT_BREAKDOWN_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense/overview/pie_chart',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', index_name: index, operate_type: '0', content_type: '0',
                traffic_channel: '1', first_dim: 'operate_type', second_dim: 'content_type',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘结算构成' });
        return {
            result: {
                site: site.id, command: 'settlement-breakdown', window: windowResult(w), index, view: { firstDim: 'operate_type', secondDim: 'content_type' },
                ...(opts.raw ? { response: json } : { rows: settlementBreakdown(json) }),
            },
        };
    } finally {
        t.close();
    }
}
