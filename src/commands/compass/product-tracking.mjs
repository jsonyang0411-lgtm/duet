// The read the STAGED `follow-product` write stands on (pre-read, conflict re-read and read-back): is one product 重点关注 (followed)
// in 罗盘's 商品列表? Not a command: it is a query function (CP-06).
//
// It is the page's own product-list request (the one `compass product-list` copies, captured 2026-09-28: GET
// /compass_api/shop/product/product/product_list, the 近7天 window, the page's default view) with ONE change: `key_word` carries the
// product id instead of "". The page sends `key_word` from its search box, whose placeholder reads 可搜索商品名称/ID (shop_product_list
// .7c16de40.js @40394: "可搜索商品名称/ID"), so an id is what the box takes; that an id search returns exactly that product is the
// page's behaviour as its code says, NOT something any capture showed (every captured request had key_word ""). A search that finds
// no row is "not found", never "not followed": the state of a product the list does not show is unknown.
//
// The follow state of a row is the text cell product_info.is_tracked_value: the page draws the star filled when
// `1===Number(is_tracked_value)` and clicks add_focus_product / delete_focus_product accordingly (shop_product_list.7c16de40.js
// @26160, "1===Number(r)?Z.xWW:Z.Cl_"). In the 20 captured rows the cell was "" on every row (nothing was followed then): the
// followed value "1" is known from that code only, never seen in an answer. A value that is not "", "0" or "1" is SCHEMA_MISMATCH here
// (the page would read it as "not followed"; a read-back must not).
//
// The answer contract is the product list's own (productListPage): rows at the top level, page_result.total, every row carrying its 14
// metric cells; the same checks apply to a search answer. What the platform answers for a search that matches nothing was not seen
// either: an empty `data` with total 0 is accepted as "no row".

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { groupText, mismatch, windowQuery } from './market-common.mjs';
import { INDEXES, productListPage } from './product-list.mjs';

export const PRODUCT_LIST_PATH = '/compass_api/shop/product/product/product_list';

/** The follow states a read can report; `not-found` (not in the list) is a different thing and is reported as `located: false`. */
export const FOLLOW_STATES = Object.freeze({ followed: 'followed', notFollowed: 'not-followed' });

/** The query of the page's product-list request for a keyword search, page 1 of 10 rows. `window` is the 近7天 window of the 商品列表 page's date picker (follow-common.mjs reads its configuration first; last7Days() until 2026-10-10). */
export function trackingQuery({ window, keyword }) {
    return {
        ...windowQuery(window), is_activity: 'false', activity_id: '', key_word: keyword, index_selected: INDEXES.join(','),
        sale_type: '1', content_type: '1', cate_ids: '', cate_ids_original: '0', product_tab: '0', only_abnormal: 'false',
        only_drop_gmv: 'false', only_drop_product_show: 'false', use_customize_gmv: 'false', use_customize_product_show: 'false',
        abnormal_threshold_gmv: '0', abnormal_threshold_product_show: '0', new_version: 'true', page_no: '1', page_size: '10',
    };
}

/**
 * The follow state a row's is_tracked_value cell means: the cell must be there as a TEXT cell (unit 1, value_str a string — all 20 captured
 * rows had exactly that, with ""); "" and "0" are not followed, "1" is followed. A missing cell, a cell of another unit (a number cell would
 * be read as "not followed" by any text reader), a non-string value_str or any other text is SCHEMA_MISMATCH.
 */
export function followStateOf(row, what) {
    const cell = row?.cell_info?.product_info?.is_tracked_value?.value;
    if (cell === null || typeof cell !== 'object' || Array.isArray(cell)) throw mismatch(what, 'the product has no is_tracked_value cell');
    if (cell.unit !== 1 || typeof cell.value_str !== 'string') throw mismatch(what, 'the product\'s is_tracked_value is not a text cell');
    if (cell.value_str === '' || cell.value_str === '0') return FOLLOW_STATES.notFollowed;
    if (cell.value_str === '1') return FOLLOW_STATES.followed;
    throw mismatch(what, 'the product\'s is_tracked_value is neither "", "0" nor "1"');
}

/**
 * Read one product's follow state: one GET, the page's search by id. Answers { located, state, total }: `located` false (and `state`
 * null) when the search showed no row for exactly that id. More than one row for the id, or a search whose total counts rows
 * this one page did not show while none of them is the id, is a changed answer (SCHEMA_MISMATCH), not "absent".
 */
export async function readProductTracking(t, site, productId, window) {
    const what = `商品列表 keyword search for product ${productId}`;
    const request = buildRequest({ site: site ?? SITES.compass, path: PRODUCT_LIST_PATH, query: trackingQuery({ window, keyword: productId }) });
    const json = await readJson(t, site ?? SITES.compass, request, { what });
    const { list, total } = productListPage(json, what);
    const rows = list.filter((r) => groupText(r, 'product_info', 'product_id_value') === productId);
    if (rows.length > 1) throw mismatch(what, `the search shows product ${productId} on ${rows.length} rows`);
    if (rows.length === 0) {
        if (total > list.length) throw mismatch(what, `the search's total counts ${total} rows but this page shows ${list.length} and none of them is the product`);
        return { located: false, state: null, total };
    }
    return { located: true, state: followStateOf(rows[0], what), total };
}
