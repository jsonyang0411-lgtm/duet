// `compass video-hotspot`: the hot words of the shop's industry on Douyin (抖音热点榜), ranked, each with the products and videos that ride it — 罗盘 内容 › 短视频 概览 (page
// /shop/video/overview; CP-05 / CP-08). Read only. It is market data of one category, not the shop's own figures: the related products and videos listed are other shops' too.
//
// The request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/search_analysis/douyin_hotspot/rank_content_luopan
//   page_no, page_size 3, is_asc false, industry_id, cate_ids (ONE id: the FIRST-level category), sort_field hot_value, hot_level 1, rank_type 1 — with both app headers (x-e2e-platform: compass and
//   Agw-Js-Conv: str). The default category is the one the page itself reads first: GET /compass_api/config_center/category/cate_list with level 1, scene 4, default_cate_to_level 2 — whose
//   data.industry_id and data.cate_id (a first-level category: industry → first level in that tree) were exactly the industry_id and cate_ids of the captured request. Only that default category
//   has been seen sent; --industry-id / --category-id are the caller's choice. The lookup carries the same two app headers as the list request (all 18 captured cate_list requests do;
//   the wave-1 rank commands, sampled live without them, send none). sort_field hot_value, hot_level 1 and rank_type 1 are the only values seen; no option changes them.
//
// Answer contract (seen 2026-09-28, page 1: 3 of 295 rows): { st: 0, msg: "", data: { module_data: { industry_douyin_hotspot_rank: { compass_general_table_value: { basic_meta, data: [{ cell_info,
//   extra: { word_code ("HW" + 15 digits), ad_tool_metric, ad_tool_url } }…], data_key_list, extra: { update_date "YYYY/MM/DD HH:mm:ss" }, meta, page_result }, data_type } } } }. A row's cells: rank
//   (cell_type 2, index_values.value only: 1, 2, 3), meta_info (the hot word, text), hot_value (a number), hot_level (text: 「S级」「A级」「B级」 in the capture), related_product_cnt /
//   related_video_cnt / self_related_product_cnt (numbers, above the 3 items listed), related_product_list (cell_type 70: product_list of 3 { product_id, product_name, product_status,
//   product_audit_status, product_image, detail_h5_url }), related_video_list (cell_type 72: video_list of 3 { video_id, video_title, publish_time, duration, video_status, is_ecom, video_cover,
//   author { author_id, nick_name } }), self_related_product_list (cell_type 70 with NO product_list key: the shop has none on these words). What hot_value measures and what the levels mean are
//   the page's (not established here); hot_level 1 in the request is the platform's filter value (the rows came in three levels).
//
//
// NO WINDOW (checked 2026-10-10, not converted to a date picker's window with the other 短视频 commands). The request carries NO date: its query keys are page_no, page_size, is_asc, industry_id, cate_ids, sort_field,
// hot_level, rank_type (capture video-overview.json, record 137, between the category lookups at 128 / 129 and top_videos at 138), and the page code agrees - the block (content/static/js/async/1827.045a72d5.js
// @62930) reads the page store's dateValue but uses only its own industry and category ids as the request's parameters. So there is no window to take from the date picker (video_rebuild) and this command reads no
// date configuration. What the result calls dateType 21 / 近7天 / window is runRankBoard's default (the 7 days ending yesterday by the clock) and is NOT SENT to the platform - the board's own date is its
// updatedAt. At 02:38 on 2026-10-10 `dy compass video-hotspot` with no arguments worked (two requests) and was accepted; no date was in its request, which is probably why the clock's window did not matter to it (an inference - the platform said
// nothing about it). It exited 0 again at 03:49 and at 04:07 that night (page transport, read only, default arguments; the main window's runs, kept outside the repository).
//
// Not seen: a page after the first, another category, another sort / level / rank type, an empty board, a self-related product. HTTP form: not yet checked.

import { LIST_OPTIONS, rowsField } from '../../read.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    epochSeconds, mismatch, needBoolean, needId, needInteger, needNumber, needObject, needString, numberCol, textCol,
} from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';
import {
    CATEGORY_OPTIONS, PRODUCT_STATUS, VIDEO_STATUS, categoryHelp, cellOf, isObject, nameOf, rankListHelp, rankOf, runRankBoard, tablePage,
} from './market-common.mjs';

export const PATH = '/compass_api/shop/mall/search_analysis/douyin_hotspot/rank_content_luopan';
export const PAGE_SIZE = 3;
const SCENE = 4;
const WHAT = '罗盘热点榜';
const METRICS = ['hot_value', 'hot_level', 'meta_info', 'related_product_cnt', 'related_video_cnt', 'self_related_product_cnt'];

export const options = { ...LIST_OPTIONS, ...CATEGORY_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass video-hotspot — 罗盘 热点榜: the hot words of the industry on Douyin, with the products and videos that ride them (read only)

${categoryHelp(1, SCENE, { level: 1, shape: '<first-level category id>' })}${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Market data of one category, not the shop's own figures. The filters are the page's own and the only ones seen sent (sort_field hot_value, hot_level 1, rank_type 1): none is offered. The request carries no date
(the page sends none): the result's dateType 21 / 近7天 / window is the shared board runner's default, the 7 days ending yesterday by the clock, and is not sent; the board's own date is updatedAt.
Each row: rank, word (the hot word), wordCode (the platform's code for it), hotValue (the platform's number), hotLevel (the platform's text: S级 / A级 / B级 in the capture), relatedProductCount /
relatedVideoCount / selfRelatedProductCount (the platform's counts, above the few items listed), relatedProducts [{ productId, name, status / statusName (the front end's product enum),
auditStatus (code) }], relatedVideos [{ videoId, title, publishTime (Beijing time; also publishTimestamp), duration (the platform's number, unit not stated), status / statusName, isEcom,
author { authorId, name } }], selfRelatedProducts (the shop's own products on the word; [] when the platform sends none). The result's updatedAt is the platform's update_date of the board
(text); total is the platform's own count. Images and page links are left out (--raw has them).
Not verified: the page's display, pages after the first, other categories, what hot_value and the levels mean, an empty board, the HTTP form.
`;

const idOfRow = (row) => (typeof row?.extra?.word_code === 'string' && row.extra.word_code !== '' ? row.extra.word_code : undefined);

/** One page, checked against the contract above; the board's update time is kept in kept.updatedAt. Exported for tests. */
export function hotspotPage(json, what = WHAT, kept = {}) {
    const got = tablePage(json, 'industry_douyin_hotspot_rank', what, idOfRow, 'word_code', METRICS);
    const table = json.data.module_data.industry_douyin_hotspot_rank.compass_general_table_value;
    const upd = table.extra?.update_date;
    if (typeof upd !== 'string' || upd === '') throw mismatch(what, '"extra.update_date" is missing');
    if (got.list.length > got.total) throw mismatch(what, `"page_result.total" is ${got.total} but the page shows ${got.list.length} rows`);
    if (kept.updatedAt === undefined) kept.updatedAt = upd;
    return got;
}

const listOf = (cell, key, what, { required }) => {
    const v = cell?.[key];
    if (v === undefined && !required) return [];
    return rowsField(cell, key, what);
};

function productList(cell, key, what, required) {
    return listOf(cell, key, what, { required }).map((p, i) => {
        const w = `${what} product ${i}`;
        if (!isObject(p)) throw mismatch(what, `${key}[${i}] is not an object`);
        return {
            productId: needId(p.product_id, w, 'product_id'), name: needString(p, 'product_name', w), status: needInteger(p, 'product_status', w), statusName: nameOf(PRODUCT_STATUS, p.product_status),
            auditStatus: needInteger(p, 'product_audit_status', w),
        };
    });
}

function videoList(cell, what) {
    return rowsField(cell, 'video_list', what).map((v, i) => {
        const w = `${what} video ${i}`;
        if (!isObject(v)) throw mismatch(what, `video_list[${i}] is not an object`);
        const a = needObject(v, 'author', w);
        return {
            videoId: needId(v.video_id, w, 'video_id'), title: needString(v, 'video_title', w), publishTime: epochSeconds(v.publish_time, w, 'publish_time'), publishTimestamp: needInteger(v, 'publish_time', w),
            duration: needNumber(v, 'duration', w), status: needInteger(v, 'video_status', w), statusName: nameOf(VIDEO_STATUS, v.video_status), isEcom: needBoolean(v, 'is_ecom', w),
            author: { authorId: needId(a.author_id, w, 'author_id'), name: needString(a, 'nick_name', w) },
        };
    });
}

function count(row, name) {
    const c = numberCol(row, name, WHAT);
    if (c.value === null || !Number.isInteger(c.value) || c.value < 0) throw mismatch(WHAT, `the "${name}" cell is not a whole number of 0 or more`);
    return c.value;
}

/** One row as documented in the help. Exported for tests. */
export function hotspotRow(row) {
    const w = `${WHAT} row`;
    const word = textCol(row, 'meta_info', w);
    if (word === null) throw mismatch(w, 'the "meta_info" cell (the hot word) is empty');
    const level = textCol(row, 'hot_level', w);
    const hot = numberCol(row, 'hot_value', w);
    if (hot.value === null) throw mismatch(w, 'the "hot_value" cell carries no number');
    const related = cellOf(row, 'related_product_list');
    const relatedVideos = cellOf(row, 'related_video_list');
    const own = cellOf(row, 'self_related_product_list');
    if (related === null || relatedVideos === null || own === null) throw mismatch(w, 'a product or video list cell is missing');
    return {
        rank: rankOf(cellOf(row, 'rank')).rank, word, wordCode: idOfRow(row), hotValue: hot.value, hotLevel: level,
        relatedProductCount: count(row, 'related_product_cnt'), relatedVideoCount: count(row, 'related_video_cnt'), selfRelatedProductCount: count(row, 'self_related_product_cnt'),
        relatedProducts: productList(related, 'product_list', w, true), relatedVideos: videoList(relatedVideos, w), selfRelatedProducts: productList(own, 'product_list', w, false),
    };
}

export function run(opts, ctx) {
    return runRankBoard(opts, ctx, {
        command: 'video-hotspot', label: WHAT, path: PATH, pageSize: PAGE_SIZE, categoryParts: 1, scene: SCENE, categoryLevel: '1', categoryDepth: 2, headers: APP_HEADERS, categoryHeaders: APP_HEADERS,
        query: ({ page, pageSize, category }) => ({
            page_no: String(page), page_size: String(pageSize), is_asc: 'false', industry_id: category.industryId, cate_ids: category.categoryId, sort_field: 'hot_value', hot_level: '1', rank_type: '1',
        }),
        readPage: (json, what, kept) => hotspotPage(json, what, kept),
        rowKey: (row) => idOfRow(row),
        project: hotspotRow,
        extra: (kept) => ({ updatedAt: kept.updatedAt }),
    });
}
