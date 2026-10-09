// A helper of the 抖店 shelf commands (`fxg product-publish-cancel` reads and reads back through it), not a command: no options / help / run, so it is never registered.
// It asks the 商品管理 goods list (GET /product/tproduct/list) for ONE product on the 全部 tab and checks the row it answers with. MODULE-MAP FX-03.
//
// EVIDENCE GRADE B, and NEVER seen on the wire for this tab or this filter. What was captured (2026-09-28): the on-sale tab's request (18 complete rows recovered from the head of a truncated
// answer). Read in the local script store (ffa-goods, 2026-09-30; raw character offsets):
//   - the request the list page builds for a tab (async/75102.7c02e520.js `ec` @9553): the form's values plus `tab: R.Lu[tab]`, then `business_type=4, is_online=1, not_for_sale_search_type=1`,
//     and `from_mng=1` for the tabs 全部 / 售卖中 / 已售罄 / 已下架 / 封禁中 (@9881); the switch after it has a case for every tab but 全部 — 售卖中 and 已售罄 set check_status 3 and status 0, 回收站
//     blanks check_status and is_online and sets status 2 and tab deleted, 已下架 blanks is_online and sets is_offline 1, 封禁中 blanks is_online and sets is_forbidden 1, 仓库中 sets status 1 —
//     so the 全部 tab asks for nothing else. The form's product id field `product_id` (「商品编号」, async/18349.06b84c8f.js @9188) is wrapped as a list by `ec`,
//     `if(l.goodsType=null,l.product_id){var d=l.product_id;l.product_id=[d]}` (@11087), which the page's GET encoder writes as `product_id[]=<id>` (main.72e835e5.js `g` @365966). The page's BIG search box is another
//     field, `id_name_code` (「请输入商品名称/商品ID/商家编码，多条可用逗号隔开」, @7129: the same key the batch-stock modal sends, fx-stock's sku-list.mjs); which of the two the platform honours for an id, and whether
//     both do, has not been seen: `product_id[]` is the exact-id field and is what this request uses (E-11 asks the page for both).
//   - the tab names (main.72e835e5.js, module 45036): `{全部:"all",售卖中:"onSale",已售罄:"sellOut",…}` (@156149), the tab ids `S={全部:"0",售卖中:"1",已下架:"2",封禁中:"3",回收站:"4",…}` (@158276)
//     and the id → name map `Lu` (@158487): 全部 is `tab=all`.
//   - the defaults of the form, from the captured on-sale request: draft_status 0, order_field audit_time, sort desc (and the empty form fields comment_percent, group_id, sku_type,
//     supply_status and the flags need_auto_rectify_info, need_pay_no_stock_skus, which `fxg products` — answered live on 2026-09-29 — leaves out, so this request does too).
// Request: GET /product/tproduct/list?page=0&pageSize=10&draft_status=0&tab=all&business_type=4&is_online=1&not_for_sale_search_type=1&from_mng=1&order_field=audit_time&sort=desc&product_id[]=<id>&appid=1&_bid=ffa_goods
// The request class's own __token / _lid, its four X-TT-From-* headers (product-shelf-common.mjs) and the signature are not sent (this list is answered without them: `fxg products` was, live).
//
// The answer, from the captured on-sale rows (18 of 18 carry every field named here): { st, code, msg, data: [row…], total, page, size }; a row has product_id (a digit string), status and
// check_status (integers; the page's enums are in product-shelf-common.mjs), draft_status (an integer: the audit state of the product's NEW version, the draft. Its names are the page's own
// enum, async/420.692e619a.js module 30392 (export `Xy`, @2542, next to the status and check_status enums): 0 初始化, 1 草稿待提交, 2 草稿审核中, 3 草稿审核通过, 4 草稿审核驳回 — so 0 is a member of
// that enum and not only the filter's value; the 18 captured rows all read 3, so whether a row can read 0 has not been seen. The list's 「草稿审核」 filter, async/18349.06b84c8f.js @12434, labels the same numbers 0 全部 (the
// filter's "no filter"), 1 待提交, 2 待审核, 3 审核通过, 4 审核不通过 (the popover of the row says 「新版本审核中」 for 2); the page's own helper calls a row "auditing" when check_status or
// draft_status is 2, async/3243.8c263fc1.js @10298; the 18 captured rows read 3), publish_id (a JSON number: 18 of 18 captured rows are 16-digit numbers that are exact — none is above 2^53, so a
// number that JSON.parse has already rounded is reasoning about the page's code, NEVER seen on real data) and publish_id_str (its exact text; 16 digits in the captured rows, equal to String(publish_id) in
// 18 of 18). A row without one of these, or with another type, is SCHEMA_MISMATCH — never a null. A row whose publish_id is a safe integer must read the same digits as its publish_id_str
// (0 with "" or "0" is a row that records no submission: `publishIdOf` says null and the cancel is blocked for it).
// The filter has never been seen honoured: an answer that lists products but not the one asked for is SCHEMA_MISMATCH (a filter that was ignored must not read as "no such product"), an empty
// list with total 0 is "the list holds no such product" (what an empty search answers has not been seen either: `fxg products` was answered with code 500 「商品查询失败」 for a page past the
// end, and that is thrown as a platform error here, never read as an empty list).
//
// Not verified: the request on the wire (the tab, the filter, the empty values), any row of the 全部 tab, the answer of a search without a match, that a product with a new version in review
// (draft_status 2) is listed under it, what publish_id / publish_id_str look like for a product that was never submitted, HTTP.

import { readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { GOODS_QUERY } from './product-shelf-common.mjs';
import { idText, mismatch } from './product-shelf-form.mjs';

/**
 * The page's own names for the audit state of a product's new version (the enum next to the status and check_status enums, async/420.692e619a.js module 30392 export `Xy` @2542), by number; the goods
 * list's 「草稿审核」 filter (async/18349.06b84c8f.js @12434) labels the same numbers 待提交 / 待审核 / 审核通过 / 审核不通过 (and 0 全部, which is the filter's "no filter"). Object.hasOwn keeps a prototype key
 * from being read as a name; a number the page has no name for is given none.
 */
export const DRAFT_STATUS_NAMES = Object.freeze({ 0: '初始化', 1: '草稿待提交', 2: '草稿审核中', 3: '草稿审核通过', 4: '草稿审核驳回' });
export const DRAFT_IN_REVIEW = 2;

/**
 * The goods list's request for ONE product on the 全部 tab (see the header): the form defaults the captured on-sale request shows, the tab's own parameters from `ec`, and the search's
 * product id as `product_id[]`. `productId: null` asks for the tab's first page with no search.
 */
export function goodsAllTabRequest(site, productId, { page = 0, pageSize = 10 } = {}) {
    return buildRequest({
        site, path: '/product/tproduct/list',
        query: {
            page: String(page), pageSize: String(pageSize), draft_status: '0', tab: 'all', business_type: '4', is_online: '1', not_for_sale_search_type: '1', from_mng: '1',
            order_field: 'audit_time', sort: 'desc', ...(productId === null ? {} : { 'product_id[]': productId }), ...GOODS_QUERY,
        },
    });
}

/** The submission a row records: its exact publish id as digits, or null when the row carries none (a text that is not a positive whole number). */
export function publishIdOf(row) {
    return typeof row.publish_id_str === 'string' && /^[1-9]\d{0,31}$/.test(row.publish_id_str) ? row.publish_id_str : null;
}

/**
 * The fields of a goods-list row the cancel needs, checked: product_id as text (an id above 2^53 is only exact as text), status / check_status / draft_status as whole numbers,
 * publish_id as a number and publish_id_str as text — and the two must agree when the number can be read exactly. Every captured row (18 of 18) has them; anything else is SCHEMA_MISMATCH.
 */
export function checkGoodsRow(row, what) {
    if (typeof row.product_id !== 'string') throw mismatch(what, 'product_id is not a string (an id above 2^53 is only exact as text)');
    for (const field of ['status', 'check_status', 'draft_status']) {
        if (!Number.isInteger(row[field])) throw mismatch(what, `"${field}" is missing or not a whole number (every captured row of this list has it as an integer)`);
    }
    if (typeof row.publish_id !== 'number' || !Number.isInteger(row.publish_id)) throw mismatch(what, '"publish_id" is missing or not a whole number (every captured row of this list has it as a number)');
    if (typeof row.publish_id_str !== 'string') throw mismatch(what, '"publish_id_str" is missing or not text (every captured row of this list has it as text)');
    if (Number.isSafeInteger(row.publish_id)) {
        // the same id as a number and as text; a row that records no submission reads 0 (its text, if it says anything, is "" or "0")
        const agree = row.publish_id === 0 ? row.publish_id_str === '' || row.publish_id_str === '0' : String(row.publish_id) === row.publish_id_str;
        if (!agree) throw mismatch(what, '"publish_id" and "publish_id_str" name different ids (they are the same id, as a number and as text, in every captured row)');
    }
    return row;
}

/**
 * The row of one lookup answer: null when the list is empty with total 0, otherwise the row of the product asked for. A total that is smaller than the rows, a list that is empty while the
 * total is not, an answer that lists products but not this one (the filter may not have been honoured), the product twice, or a row without the fields above is SCHEMA_MISMATCH.
 */
export function lookupGoodsRow(json, productId, what = '商品列表查询') {
    const list = rowsField(json, 'data', what, { id: 'product_id' });
    const total = totalField(json, 'total', what);
    if (total < list.length) throw mismatch(what, `the answer lists ${list.length} product(s) but reports a total of only ${total}`);
    if (list.length === 0) {
        if (total !== 0) throw mismatch(what, `the list is empty but the answer reports a total of ${total}`);
        return null;
    }
    const mine = list.filter((row) => idText(row.product_id) === productId);
    if (mine.length === 0) throw mismatch(what, `the answer lists ${list.length} product(s) (total ${total}) but not the one asked for; the product_id filter may not have been honoured`);
    if (mine.length > 1) throw mismatch(what, 'the answer lists the product more than once');
    return checkGoodsRow(mine[0], what);
}

/** One product's row on the 全部 tab (or null) through `t`. A read: a platform refusal, a wall or a login answer is thrown. */
export async function readGoodsRow(t, site, productId) {
    const what = `商品列表 ${productId}`;
    return lookupGoodsRow(await readJson(t, site, goodsAllTabRequest(site, productId), { what }), productId, what);
}
