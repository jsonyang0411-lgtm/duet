// `compass settlement-ad-items`: the 罗盘 收支投放分析 table of short videos with their 广告消耗 and ad results, last 7 days.
//
// Same request the page (/shop/settlement-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/common/trade/income_expense/ad_analysis/item_list with date_type 21 (近7天), begin_date = 6 days before
// yesterday, end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, author_id "" (no account filter),
// operate_type 0 (全店), ad_view 2 (AdCosted), content_type 2 (短视频), data_key trade_income_expense_ad_analysis, the page's 10
// columns in index_selected, page_no from 1 and page_size 5. The page sends no sort field (the column ad_costed_amt is the sorted
// one). The carrier the table lists is chosen on the page: content_type 2 is 短视频 in the shared enum (0 不限, 1 直播, 2 短视频,
// 3 商品卡, 4 其他, 5 图文); only 2 has been seen for this endpoint, so no carrier, account filter or sort is offered.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.ad_analysis_item_list.compass_general_table_value with basic_meta (ad_costed_amt is
// the sorted column, -1), data (rows), meta and page_result { page_no, page_size, total } (the total was above the request's page size, so the table spans more than one page). A row's
// cell_info holds entity_info { cell_type, video { video_id (string), video_title, publish_time (unix seconds), duration (a small
// number; its unit was not checked), video_status (int), is_ecom (boolean), account_type (int), play_url, video_cover, author { … } } },
// the 10 metric columns (index_values { value }) and viewable (a plain cell, unit 5, 0 or 1). Units: ad_costed_amt, ad_complex_com_amt and
// ad_receive_pay_refund_amt 3 = fen, the four ratios 4 = a fraction, ad_watch_cnt, ad_prod_show_ucnt and the efficiency ratio 5. The rows
// were ordered by ad_costed_amt descending. video_status and account_type are returned as the platform's codes.
//
// Not seen: other carriers, reading past the first page, other page sizes (5 is the only one seen, so it is also this command's cap),
// a row that is not a video.

import { LIST_OPTIONS, beijingTime, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    EFFICIENCY_NOTE, IDENTITY_NOTE, PROJECTION_NOTE, at, mismatch, metricColumn, moduleOf, optBool, optNumber, optString, pageWindow, plainColumn, tableListHelp, tablePaging,
    tableOf, todayOf, windowQuery, windowResult,
} from './common.mjs';

/** The page's 10 columns, in its order. */
export const AD_ITEM_COLUMNS = Object.freeze([
    'ad_costed_amt', 'ad_receive_amt_ratio', 'ad_complex_com_amt', 'ad_watch_cnt', 'ad_prod_show_ucnt', 'ad_prod_show_click_ucnt_ratio',
    'ad_receive_pay_refund_amt', 'ad_receive_refund_amt_ratio', 'ad_costed_efficiency_ratio_without_refund',
    'comprehensive_ad_costed_expense_ratio_without_refund',
]);

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass settlement-ad-items — 罗盘 收支投放分析: short videos with their 广告消耗 and ad results (read only)

${tableListHelp(5)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), 全店, no account filter,
ad_view 2 (AdCosted), carrier 短视频 (content_type 2), the page's own order (ad_costed_amt descending in the capture). No other
window, carrier or filter has been seen for this endpoint, so none is offered; --page-size is at most 5 (the page's own) and a
bare run is one request, the page's first view (complete false: there is more; raise --max-pages or --limit).
Each row: videoId, title, publishTime (Beijing time), duration (the platform's number, unit not checked), status and accountType
(the platform's codes), ecom, viewable (from the plain cell: 1 true, 0 false, anything else is an error), and metrics{} named as the
platform names them, each with value and its unit (fen = 分, the page shows 元 = value / 100; ratio = a fraction; count = the
platform's code 5, see below). A field the platform did not send (absent or null) is null; one of another type than the capture
showed is [SCHEMA_MISMATCH]. The video's cover, play link and author are in --raw only. An empty rows list with complete true is the
platform's own empty table; a missing or malformed list, row id or total is an error ([SCHEMA_MISMATCH], exit 1), never an empty result.
${EFFICIENCY_NOTE}
${IDENTITY_NOTE}
${PROJECTION_NOTE}
Not verified: other windows and carriers, more than one page, HTTP.
`;

const videoId = (r) => at(r, 'cell_info.entity_info.video.video_id');

/** One page of the table: rows and the table's total. Exported for tests. */
export function adItemPage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'ad_analysis_item_list', what), what, { id: videoId });
    return { list, total };
}

export function adItemRow(r, what = '罗盘投放视频') {
    const info = r.cell_info;
    const v = at(r, 'cell_info.entity_info.video');
    const publishTime = optNumber(v, 'publish_time', what);
    const viewable = plainColumn(info, 'viewable', what);
    if (viewable !== null && viewable.value !== null && viewable.value !== 0 && viewable.value !== 1) throw mismatch(what, 'viewable is neither 0 nor 1');
    return {
        videoId: v.video_id,
        title: optString(v, 'video_title', what),
        publishTime: publishTime === null ? null : beijingTime(publishTime),
        duration: optNumber(v, 'duration', what),
        status: optNumber(v, 'video_status', what),
        accountType: optNumber(v, 'account_type', what),
        ecom: optBool(v, 'is_ecom', what),
        viewable: viewable === null || viewable.value === null ? null : viewable.value === 1,
        metrics: Object.fromEntries(AD_ITEM_COLUMNS.map((c) => [c, metricColumn(info, c, what)])),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 5 });
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '罗盘投放视频', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `罗盘投放视频 page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/common/trade/income_expense/ad_analysis/item_list',
                    query: {
                        author_id: '', index_selected: AD_ITEM_COLUMNS.join(','), page_no: String(page), page_size: String(pageSize), ad_view: '2',
                        operate_type: '0', content_type: '2', ...windowQuery(w), activity_id: '', is_activity: 'false', data_key: 'trade_income_expense_ad_analysis',
                    },
                });
                return adItemPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: videoId,
            project: opts.raw ? null : adItemRow,
        });
        return {
            result: {
                site: site.id, command: 'settlement-ad-items', window: windowResult(w),
                filters: { operateType: 0, operateName: '全店', adView: 2, adViewName: 'AdCosted', contentType: 2, contentName: '短视频' },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
