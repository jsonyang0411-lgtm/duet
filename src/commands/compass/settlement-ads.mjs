// `compass settlement-ads`: the 罗盘 收支投放分析 card — 广告消耗 by 售卖类型 and 载体 with each one's efficiency, last 7 days.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/ad_analysis/index_card with date_type 21 (近7天), begin_date = 6 days before
// yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, author_id "" (no account filter),
// operate_type 0 (全店), ad_view 2 and data_key trade_income_expense_ad_analysis. The page's front-end enum for ad_view is
// 1 AdCost, 2 AdCosted (and it forces 1 for 实时); only 2 has been seen, so it is the only value offered, and no account filter is.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.get_ad_analysis_index_card.compass_general_multi_index_card_value with basic_meta
// and data[0], which maps "<operate>#<content>#all_region_ad_costed_amt" (operate all, self_employed 自营 or bring_goods 合作;
// content all, live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他; 18 keys) to { index_value: { value,
// value_ratio, out_period_ratio? }, extension: { "<key>_trend": chart, "<key without _amt>_efficiency_ratio_without_refund":
// index_values (unit 5), "..._expense_ratio_without_refund": index_values (unit 4), "..._ad_income_amt_ratio": one value cell (unit 4)
// } }. Inside the capture the all#all amount equalled the settlement card's ad_costed_amt for the same window (settlement.mjs) and
// the content pieces, like the two operate groups, added up to it, so value is an amount in fen (unit 3), value_ratio a fraction.
// The trend charts are not projected (--raw has them). What the efficiency and expense ratios are named after on the page (the
// page's tooltip describes the expense ratio as ad cost / (ad-driven sales − their refunds)) was not checked against a screen.
//
// Not seen: other ad_view values, an account filter, a key missing from the answer.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { EFFICIENCY_NOTE, PROJECTION_NOTE, breakdownRows, cardOf, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-ads — 罗盘 收支投放分析: 广告消耗 by 售卖类型 and 载体 with efficiency ratios (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店, no account filter,
ad_view 2 (AdCosted). No other window or view has been seen for this endpoint, so none is offered. Each row: operate (all,
self_employed 自营, bring_goods 合作) and content (all, live 直播, video 短视频, product_card 商品卡, artc_video 图文,
other_content 其他) with the ad cost value and its unit (fen = 分, the page shows 元 = value / 100), share = its fraction,
changeRatio where the platform sends one, and extension[] — the entry's efficiency ratio (unit count = the platform's code for a
money-to-money ratio), expense ratio (a fraction) and income share, each { name, value, unit }. A field the platform did not
send is null (not 0); the trend charts are in --raw only. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
${EFFICIENCY_NOTE}
Not verified: other windows, views and account filters, HTTP.
`;

/** The rows of one ad_analysis/index_card answer, checked against the contract above. Exported for tests. */
export function adRows(json) {
    const what = '罗盘收支投放分析';
    const { values } = cardOf(moduleOf(json, 'get_ad_analysis_index_card', what), what);
    return breakdownRows(values, what, { extension: true });
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/income_expense/ad_analysis/index_card',
            query: { ...windowQuery(w), activity_id: '', is_activity: 'false', author_id: '', operate_type: '0', ad_view: '2', data_key: 'trade_income_expense_ad_analysis' },
        });
        const json = await readJson(t, site, request, { what: '罗盘收支投放分析' });
        return {
            result: {
                site: site.id, command: 'settlement-ads', window: windowResult(w), filters: { operateType: 0, operateName: '全店', adView: 2, adViewName: 'AdCosted' },
                ...(opts.raw ? { response: json } : { rows: adRows(json) }),
            },
        };
    } finally {
        t.close();
    }
}
