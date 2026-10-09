// `compass trade-content`: the 罗盘 交易分析 content/account card — 成交金额 by 售卖类型 and 载体 with each one's ad cost and settlement.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/content_account_analysis/index_card_v3 with date_type 21 (近7天), begin_date = 6 days before
// yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", select_ad_cost ad_costed_amt, select_transaction_index
// income_amt, view_dim_order 1 and data_key trade_shop_transaction_analysis. The request carries no operate_type, content_type or
// traffic_channel. Only these values have been seen for this endpoint, so nothing is offered. The page's table under the card
// (content_list_v3, one row per live account with a summary row) is not read by this command.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.get_trade_content_account_analysis_index_card_v3.compass_general_multi_index_card_value
// with basic_meta and data[0], which maps "<operate>#<content>#income_amt" (operate all, self_employed 自营 or bring_goods 合作;
// content all, live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他; 18 keys) to { index_value: { value,
// value_ratio?, out_period_ratio?, benchmark?, extra_value }, extension: { "<key without _income_amt>#ad_costed_amt": index_values,
// "...#settlement_amt": index_values, "...#income_amt_trend": chart } }. Inside the capture every key it shares with the trade
// pie (trade-breakdown.mjs) had the same value (10 of 10), and the ad cost of an entry equalled the settlement-ads figure for
// the same key (settlement-ads.mjs), so value is an amount in fen (unit 3). The trend charts are not projected (--raw has them).
//
// Not seen: other filters, a key missing from the answer.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, breakdownRows, cardOf, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-content — 罗盘 交易分析: 成交金额 by 售卖类型 and 载体 with ad cost and settlement (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time). No other window or filter has
been seen for this endpoint, so none is offered. Each row: operate (all, self_employed 自营, bring_goods 合作) and content (all,
live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他) with the income value and its unit (fen = 分,
the page shows 元 = value / 100), share = its fraction where sent, changeRatio and the peer benchmark where sent, and
extension[] — the entry's ad cost and settlement ({ name, value, unit, … }). A field the platform did not send is null (not 0);
the trend charts are in --raw only. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Not verified: other windows and filters, HTTP.
`;

/** The rows of one index_card_v3 answer, checked against the contract above. Exported for tests. */
export function contentCardRows(json) {
    const what = '罗盘交易内容分析';
    const { values } = cardOf(moduleOf(json, 'get_trade_content_account_analysis_index_card_v3', what), what);
    return breakdownRows(values, what, { extension: true });
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/content_account_analysis/index_card_v3',
            query: {
                activity_id: '', ...windowQuery(w), select_ad_cost: 'ad_costed_amt', select_transaction_index: 'income_amt', view_dim_order: '1',
                data_key: 'trade_shop_transaction_analysis',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘交易内容分析' });
        return { result: { site: site.id, command: 'trade-content', window: windowResult(w), ...(opts.raw ? { response: json } : { rows: contentCardRows(json) }) } };
    } finally {
        t.close();
    }
}
