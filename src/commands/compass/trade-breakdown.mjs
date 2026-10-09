// `compass trade-breakdown`: the 罗盘 交易分析 page's split of 成交金额 (income_amt) by 售卖类型 and 载体, last 7 days.
//
// Same request the page (/shop/business-part, captured 2026-09-28) sends: GET /compass_api/shop/common/trade/pie_chart_v3
// with date_type 21 (近7天), begin_date = 6 days before yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"),
// activity_id "", is_activity false, index_name income_amt, operate_type 0, content_type 0, traffic_channel 1,
// first_dim operate_type and second_dim content_type (the page's "看售卖类型 › 下拆载体" view; the front end also offers 看载体 and
// 看投放时段 views with other first_dim / second_dim values, which no request has been seen for). Only income_amt and this view
// are offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.trade_core_index_pie_and_bar.compass_general_multi_index_card_value with
// basic_meta [{ index_name, index_display }] and data[0], which maps "<operate>#<content>#income_amt" (operate self_employed
// 自营 or bring_goods 合作; content live 直播, video 短视频, product_card 商品卡, artc_video 图文, other_content 其他) and
// "<operate>#total" to { index_value: { value, value_ratio, last_value, last_period_change, out_period_ratio, benchmark,
// extra_value } }, each cell { unit, value }; 12 keys. Inside the capture the content pieces of each operate group added up
// to the group's total, and the two totals added up to the trade card's income_amt (trade.mjs), so value is the amount in the
// card's unit (fen) and value_ratio a fraction. Cells with no history answered only { value } (no last_value / ratio).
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
export const BREAKDOWN_INDEXES = Object.freeze(['income_amt']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass trade-breakdown — 罗盘 交易分析: 成交金额 by 售卖类型 and 载体 for the last 7 days (read only)

  --index <name>       income_amt (the only indicator whose breakdown request has been seen on this page)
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

/** The rows of one pie_chart_v3 answer, checked against the contract above. Exported for tests. */
export function breakdown(json) {
    const what = '罗盘交易构成';
    const { values } = cardOf(moduleOf(json, 'trade_core_index_pie_and_bar', what), what);
    return breakdownRows(values, what);
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'income_amt';
    if (!BREAKDOWN_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${BREAKDOWN_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/trade/pie_chart_v3',
            query: {
                ...windowQuery(w), activity_id: '', is_activity: 'false', index_name: index, operate_type: '0', content_type: '0',
                traffic_channel: '1', first_dim: 'operate_type', second_dim: 'content_type',
            },
        });
        const json = await readJson(t, site, request, { what: '罗盘交易构成' });
        return {
            result: {
                site: site.id, command: 'trade-breakdown', window: windowResult(w), index, view: { firstDim: 'operate_type', secondDim: 'content_type' },
                ...(opts.raw ? { response: json } : { rows: breakdown(json) }),
            },
        };
    } finally {
        t.close();
    }
}
