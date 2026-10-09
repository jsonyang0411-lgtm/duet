// `compass refund-compose`: the 罗盘 退款分析 page's 退款构成 table by account — live accounts and their refunds, last 7 days.
//
// Same request the page (/shop/refund-analysis, captured 2026-09-28) sends: GET
// /compass_api/shop/trade/refund_analyse_v2/compose_list with date_type 21 (近7天), begin_date = 6 days before yesterday,
// end_date = yesterday ("YYYY/MM/DD 00:00:00"), activity_id "", is_activity false, refund_time_type 0 (Pay), refund_stage_type -1,
// sale_type 0, content_type 1, dimension 0, search_param "", index_selected refund_amt_rate,refund_amt,pay_amt,refund_cnt,pay_cnt,
// sort_field "", is_asc false, needShowV1ExtraCol true, page_no from 1 and page_size 5. The front-end enums (bundle text captured
// 2026-09-28): dimension 0 dimension_account / 1 dimension_item; content_type 0 all / 1 live / 2 video / 3 product_card /
// 4 other_content / 5 artc_video. This capture's page had content_type 1 (live) selected; no other content_type has been seen
// for this endpoint, nor dimension 1 (by product), so neither is offered; the search box's search_param is not offered either.
//
// Date rule: date_type 21 with a window ending yesterday is the only window seen for THIS endpoint; no --date is offered.
//
// Answer (seen 2026-09-28): data.module_data.search_shop_rank.compass_general_table_value with basic_meta (refund_amt is the
// column sorted, -1), data (rows), meta, extra and page_result { page_no, page_size, total }. A row's cell_info holds
// compass_author_type (a text cell: bring_goods in the capture), content_info { author { author_id (string), nick_name, short_id,
// fans_cnt, cover_url, operate_type, qr_code } }, the 5 metric columns (index_values; units as in refund-products.mjs), refund_tags
// (only a cell_type: no tags), top_refund_reason_tags { tags: [{ tag_name (a reason code), tag_desc (a decimal string: its share) }] }, top_refund_reason_text,
// competitor_product_list and six trend charts (not projected; --raw has them). refund_amt_rate equalled refund_amt / pay_amt.
//
// The row identifies a content account by id and nickname: those are the platform's own listing of the shop's accounts and are
// returned as sent.
//
// Not seen: more than one row or page, other content types, the product dimension, an empty table.

import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    IDENTITY_NOTE, PROJECTION_NOTE, at, metricColumn, moduleOf, optNumber, optString, pageWindow, reasonTags, tableListHelp, tablePaging, tableOf, tagsColumn, textColumn,
    todayOf, windowQuery, windowResult,
} from './common.mjs';

/** The page's 5 columns, in its order. */
export const COMPOSE_COLUMNS = Object.freeze(['refund_amt_rate', 'refund_amt', 'pay_amt', 'refund_cnt', 'pay_cnt']);

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass refund-compose — 罗盘 退款分析: the 退款构成 table by account, live accounts and their refunds (read only)

${tableListHelp(5)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the page's default window: 近7天, date_type 21, the 7 days ending yesterday (Beijing time), all stages, by payment time,
all sale types, carrier 直播 (content_type 1), by account (dimension 0). No other window, carrier, dimension or search has been
seen for this endpoint, so none is offered; --page-size is at most 5 (the page's own) and a bare run is one request, the page's
first view (complete false: there is more; raise --max-pages or --limit). Each row: authorId, nickName, shortId, fansCount and
authorType (the platform's text, bring_goods in the capture), metrics{} named as the platform names them (refund_amt_rate,
refund_amt, pay_amt, refund_cnt, pay_cnt), each with value and its unit (fen = 分, the page shows 元 = value / 100; ratio = a
fraction; count), refundTags[] (null when the platform sent no tags), topReasons[] { name, share, description } (share: the reason's
fraction of the row's refunds, read from tag_desc as in refund-products) and topReasonText. A field the platform did not send
(absent or null) is null; one of another type than the capture showed is [SCHEMA_MISMATCH]. An empty rows list with complete true
is the platform's own empty table; a missing or malformed list, row id or total is an error ([SCHEMA_MISMATCH], exit 1), never an
empty result.
${IDENTITY_NOTE}
${PROJECTION_NOTE}
Not verified: other windows, carriers and dimensions, more than one row, HTTP.
`;

const authorId = (r) => at(r, 'cell_info.content_info.author.author_id');

/** One page of the table: rows and the table's total. Exported for tests. */
export function composePage(json, what) {
    const { list, total } = tableOf(moduleOf(json, 'search_shop_rank', what), what, { id: authorId });
    return { list, total };
}

export function composeRow(r, what = '罗盘退款构成') {
    const info = r.cell_info;
    const a = at(r, 'cell_info.content_info.author');
    const tags = tagsColumn(info, 'refund_tags', what);
    return {
        authorId: a.author_id,
        nickName: optString(a, 'nick_name', what),
        shortId: optString(a, 'short_id', what),
        fansCount: optNumber(a, 'fans_cnt', what),
        authorType: textColumn(info, 'compass_author_type', what),
        metrics: Object.fromEntries(COMPOSE_COLUMNS.map((c) => [c, metricColumn(info, c, what)])),
        refundTags: tags === null ? null : tags.map((t) => t.tag_name),
        topReasons: reasonTags(info, 'top_refund_reason_tags', what),
        topReasonText: textColumn(info, 'top_refund_reason_text', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = tablePaging(opts, { pageSize: 5 });
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '罗盘退款构成', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `罗盘退款构成 page ${page}`;
                const request = buildRequest({
                    site, path: '/compass_api/shop/trade/refund_analyse_v2/compose_list',
                    query: {
                        refund_time_type: '0', ...windowQuery(w), activity_id: '', is_activity: 'false', page_no: String(page), page_size: String(pageSize),
                        refund_stage_type: '-1', sale_type: '0', content_type: '1', dimension: '0', search_param: '',
                        index_selected: COMPOSE_COLUMNS.join(','), sort_field: '', is_asc: 'false', needShowV1ExtraCol: 'true',
                    },
                });
                return composePage(await readJson(t, site, request, { what }), what);
            },
            rowKey: authorId,
            project: opts.raw ? null : composeRow,
        });
        return {
            result: {
                site: site.id, command: 'refund-compose', window: windowResult(w),
                filters: {
                    refundTimeType: 0, refundTimeTypeName: 'Pay', refundStageType: -1, refundStageTypeName: 'All', saleType: 0,
                    contentType: 1, contentName: '直播', dimension: 0, dimensionName: 'dimension_account',
                },
                ...list,
            },
        };
    } finally {
        t.close();
    }
}
