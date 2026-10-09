// `compass video-flow-source`: where the views and sales of the shop's short videos came from — advertised / not advertised, and within each the traffic
// channel — last 7 days — 罗盘 内容 › 短视频 › 流量来源 (账号分析 page /shop/video/self; CP-05). Read only.
//
// Same request the page sends (captured 2026-09-28; the 概览 page's capture is the same request): GET /compass_api/shop/video/account_analysis/flow_source
//   date_type 21, begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), activity_id "", account_type 1 (自营账号), range_type 0, author_id "",
//   page_no 1, page_size 20, index_selected watch_cnt,product_show_cnt,product_click_cnt,pay_amt,pay_cnt,gpm,live_pay_amt,live_watch_cnt,live_pay_cnt,
//   sort_field product_show_cnt, with_channel true, is_asc false, cart_type 1 (挂车: the front end's IS_CART, video-common.mjs).
// Only these values have been seen sent, so no filter, sort or window option is offered. ONE request per run: the table reports no total (no page_result), the
// page asks for page 1 of 20 and the answer held far fewer rows; a full page of 20 rows would be reported as not complete.
//
// Answer contract (seen 2026-09-28): { st: 0, msg: "", data: { module_data: { table: { compass_general_table_value: { basic_meta, data: [{ cell_info, children? }…],
//   meta: [] } } } } } — note the module key is "table". A top row (one per ad kind: 2 in the capture): ad_type (text: the platform's label), channel_name (text), is_ad (a
//   number cell, 1 / 0) and nine metric cells { value, benchmark, value_ratio? }: watch_cnt, product_show_cnt, product_click_cnt, pay_cnt, live_watch_cnt, live_pay_cnt (unit
//   5, count), pay_amt, live_pay_amt, gpm (unit 3, fen; gpm is amount per thousand exposures by its name); value_ratio (unit 4) on watch_cnt, pay_amt, live_pay_amt. The advertised
//   row carried five children — one per channel: channel_code (text: general_search, homepage_hot, homepage_follow, other_profile, other in the capture), channel_name and the
//   same nine metric cells without a benchmark; a child's gpm was { unit 3 } with no number on three of them (no exposures). What the live_* columns count
//   (video-side live figures?) is NOT established beyond their names.
//
// Not seen: an empty table, more than two top rows, a grandchild, another channel code. HTTP form: not yet checked.

import { READ_HELP, READ_OPTIONS, mismatch, runRead, tableIn, textCol } from './analysis-common.mjs';
import { APP_HEADERS, windowQuery } from './common.mjs';
import { childrenOf, flagCol, metricsOf } from './video-common.mjs';

export const PATH = '/compass_api/shop/video/account_analysis/flow_source';
export const PAGE_SIZE = 20;
export const METRICS = Object.freeze(['watch_cnt', 'product_show_cnt', 'product_click_cnt', 'pay_amt', 'pay_cnt', 'gpm', 'live_pay_amt', 'live_watch_cnt', 'live_pay_cnt']);
const WHAT = '罗盘短视频流量来源';

export const options = { ...READ_OPTIONS };

export const help = `dy compass video-flow-source — 罗盘 短视频流量来源: views and sales of the shop's videos by ad kind and channel, last 7 days (read only)

${READ_HELP}
Window: the page's own 近7天 (date_type 21, the 7 days ending yesterday, Beijing time); 自营账号 (account_type 1), 挂车 (cart_type 1), all accounts (author_id
""), sorted by product_show_cnt — the only values seen sent to this endpoint, so no other is offered. One request per run (page 1 of 20); the table has no total.
Each row: adType (the platform's label), channelName, isAd (the platform's 0 / 1 flag read as false / true), metrics — { value, unit, unitCode, lastValue,
changeRatio, share, benchmark } for watch_cnt, product_show_cnt, product_click_cnt, pay_cnt, live_watch_cnt, live_pay_cnt (count), pay_amt, live_pay_amt, gpm (fen
= 分, the page shows 元 = / 100) — and children, one per traffic channel: { channelCode, channelName, metrics }. A metric of unit none, or a fen cell with no number
(no exposures), has value null (never 0). complete is false when the page came back full (20 rows: there may be more). What the live_* columns count is not
established beyond their names.
Not verified: the page's display, an empty table, more than two top rows, other channel codes, the HTTP form.
`;

/** The rows of one answer, checked against the contract above. Exported for tests. */
export function flowRows(json, what = WHAT) {
    const { list } = tableIn(json, 'table', what, { columns: METRICS });
    const rows = list.map((row) => ({
        adType: textCol(row, 'ad_type', what), channelName: textCol(row, 'channel_name', what), isAd: flagCol(row, 'is_ad', what),
        metrics: metricsOf(row, METRICS, what),
        children: childrenOf(row, what, (child, w) => ({ channelCode: textCol(child, 'channel_code', w), channelName: textCol(child, 'channel_name', w), metrics: metricsOf(child, METRICS, w) })),
    }));
    const keys = rows.map((r) => String(r.isAd));
    if (new Set(keys).size !== keys.length) throw mismatch(what, 'two top rows carry the same ad flag');
    return rows;
}

export function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'video-flow-source', label: WHAT, path: PATH, window: 'last7', headers: APP_HEADERS,
        query: (w) => ({
            ...windowQuery(w), activity_id: '', account_type: '1', range_type: '0', author_id: '', page_no: '1', page_size: String(PAGE_SIZE),
            index_selected: METRICS.join(','), sort_field: 'product_show_cnt', with_channel: 'true', is_asc: 'false', cart_type: '1',
        }),
        read: (json) => {
            const rows = flowRows(json);
            return { complete: rows.length < PAGE_SIZE, rows };
        },
    });
}
