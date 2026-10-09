// `buyin data-operating`: the 数据 › 经营数据 page (推广概览) — summary cards, seven-day trends, the platform's analysis blocks,
// and the author ranking by order growth (function BY-13).
//
// Same requests the page (/dashboard/data/operating) sends (captured 2026-09-28, both answers non-empty, HTTP 200, code 0):
//   summary  GET /pc/api/operation/getOperatingData?media_type=0&time_range=2&trend_type=1,2
//   authors  GET /pc/api/operation/getOperatingList?media_type=0&time_range=2&trend_type=1,2&list_type=1
// The page SDK adds a_bogus / verifyFp / fp; 百应 enforces the page signature on most endpoints and whether these two accept an
// unsigned request over HTTP has not been tried (an empty 200 is reported as SCHEMA_MISMATCH).
//
// Only the values the captured requests carried are offered: media_type 0, time_range 2 (the page's default 近7天: the page's own
// TimeRange enum has 昨日 / 近7天 / 近30天 / 近90天, but only 2 = 近7天 was captured, in every 数据 request, and the answer's
// period was the seven days ending yesterday; the codes of the other windows are not in any capture), trend_type 1,2 (the page's
// default trend selection: 投放商品数 and 动销商品数), list_type 1 (the page's 达人 tab: columns 成交订单增幅排名 / 达人信息 / 成交订单增幅 /
// 成交单量 / 成交金额; the page's other tab lists products — 商品信息 / 成交订单增幅 / 出单达人数 / 成交单量 / 成交金额, answered in
// product_list — but its request was not captured, so it is not offered). media_type 0 is the page's 全部 option (its radio also has 直播 /
// 视频 / 图文, whose codes were not captured).
//
// Answer contract (seen 2026-09-28): see data-common.mjs for the summary answer { data: { item_list, trend_list, analysis_data,
// period } } and the author ranking { data: { author_list } }. Both carry total: 0 next to non-empty data, so total is not a row count.
// Cards (item_list, types 1–8 in the capture: 投放商品数, 动销商品数, 成交单量, 退款单量, 带货达人数, 成交金额, 退款金额, 预估佣金支出):
// value is a display string, unit "" | "万" | "元" is what the platform sent next to it, change is "<signed %>" or "-", hover the
// page's tooltip. Nothing is converted. Trend items: the platform sends the last day first and then the other days ascending
// (the page sorts by time); the projection keeps the platform's order and adds date. analysis_data: three blocks in the capture
// (sold_product_ratio, product_refund_rate, avg_cos_ratio) each { val, level, rise, change, overstep, suggestion }; val was a
// decimal string below 1 (a fraction; unit unverified), the rest are the platform's texts.
// Author rows: author_info { name, avatar, level, category, area, uid } (uid is a long encrypted string; the avatar picture URL is
// left out, --raw keeps it), pay_order_change (成交订单增幅: the page's tooltip defines it as (this period's orders − last period's) / last period's ×
// 100%; the answer is a 6-decimal string with magnitude above 1 on the captured rows, so most likely the fraction before ×100 — unit
// unverified, passed on as sent), pay_order_cnt,
// pay_order_amount ("￥99.99"), data_visible_status (1 and 2 seen: rows with 2 carried "" in pay_order_cnt and pay_order_amount, rows
// with 1 carried values, on two rows — the meaning of the codes is not proven; "" is projected as null). Rows are numbered by
// position, as the page does; whether the ranking is cut at N rows is unknown (complete is null).
//
// Row contract (authors; SCHEMA_MISMATCH, never a null, when it is not met): the 2 captured rows carried, on both, author_info with
// name, level, category, area and a non-empty uid, and the columns pay_order_change, rise, pay_order_cnt, pay_order_amount and
// data_visible_status. Each must exist as a key on every row ("" and null are values: "" is what a hidden row carries); a renamed or
// dropped column is a changed answer, not a row without data.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { TIME_RANGE, authorOf, authorPage, blankToNull, rankingResult, sent, summaryOf, viewOption } from './data-common.mjs';

export const VIEWS = Object.freeze(['summary', 'authors', 'all']);

export const SUMMARY = Object.freeze({ path: '/pc/api/operation/getOperatingData', query: { media_type: '0', time_range: TIME_RANGE.code, trend_type: '1,2' } });
export const AUTHORS = Object.freeze({ path: '/pc/api/operation/getOperatingList', query: { media_type: '0', time_range: TIME_RANGE.code, trend_type: '1,2', list_type: '1' } });

/** The metric columns every captured author row carried (author_info is checked by authorPage). */
const AUTHOR_ROW = Object.freeze({ keys: ['pay_order_change', 'rise', 'pay_order_cnt', 'pay_order_amount', 'data_visible_status'] });

export const options = { view: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin data-operating — 数据 › 经营数据: summary cards, trends, analysis and the author ranking (read only)

  --view <v>           summary | authors | all (default all: two requests, one per endpoint)
  --raw                keep the platform's whole answer for each section
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The window is the page's default 近7天 (time_range 2, seven days ending yesterday) for the page's 全部 media option (media_type 0);
no other window or media type is offered because no other code was captured. summary: cards { type, name, value, unit, change, rise, hover } — value is
the platform's display string (thousands separators), unit is what it sent next to it ("万", "元" or none), nothing is converted;
trends per trend type (the platform sends the last day first); analysis blocks with the platform's texts (val is a fraction-like
string, unit unverified). authors: the 达人 tab's ranking by 成交订单增幅 as sent, rank = position, payOrderChange unit unverified
(the page defines it as growth against the last period, ×100% for display);
a row the platform hides carries dataVisibleStatus 2 and null amounts. complete is null: the endpoint takes no paging parameter
and its total field is 0 even next to rows, so it is reported as reportedTotal and never used as a count.
A row that lacks a column every captured row carried (payOrderChange, rise, payOrderCnt, payOrderAmount, dataVisibleStatus, or
author_info's name / level / category / area) is SCHEMA_MISMATCH — a renamed column is a changed answer, not a row of nulls.
An empty authors list means "no rows for this window and media type" — not that the shop has no cooperation. Not verified: other
windows, media types, trend types and list types, and the HTTP form (an empty 200 is reported as SCHEMA_MISMATCH).
`;

/** One row of the order-growth ranking, projected (the avatar picture URL is left out; "" values are null). */
export function operatingAuthorRow(r) {
    return {
        ...authorOf(r.author_info),
        payOrderChange: sent(r.pay_order_change),
        rise: typeof r.rise === 'boolean' ? r.rise : null,
        payOrderCnt: blankToNull(r.pay_order_cnt),
        payOrderAmount: blankToNull(r.pay_order_amount),
        dataVisibleStatus: sent(r.data_visible_status),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const view = viewOption(opts, VIEWS, 'all');
    const t = await makeTransport(site, opts, ctx);
    try {
        const result = { site: site.id, command: 'data-operating', view, timeRange: TIME_RANGE, requests: {} };
        if (view !== 'authors') {
            const what = '经营数据 summary';
            const json = await readJson(t, site, buildRequest({ site, path: SUMMARY.path, query: SUMMARY.query }), { what });
            const { period, ...summary } = summaryOf(json, what, { analysis: true });
            result.requests.summary = SUMMARY.query;
            result.period = period;
            result.summary = opts.raw ? { response: json } : summary;
        }
        if (view !== 'summary') {
            const what = '经营数据 authors';
            const json = await readJson(t, site, buildRequest({ site, path: AUTHORS.path, query: AUTHORS.query }), { what });
            const page = authorPage(json, what, AUTHOR_ROW);
            result.requests.authors = AUTHORS.query;
            result.authors = rankingResult(page, operatingAuthorRow, opts.raw);
        }
        return { result };
    } finally {
        t.close();
    }
}
