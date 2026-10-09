// `buyin promotion-circle-suggestions`: the products the platform suggests for a condition-circle (圈选人群) strategy on the 推广管理 page. Function BY-04. Read only.
//
// Same request the page sends (captured 2026-09-28, 1 answer): GET /pc/api/promotion/condition/circle/sug/product?page=1&page_size=10 — page counted from 1, the page asked 10 rows.
//
// Answer contract (1 captured answer, 10 rows): { st, code, msg, data: { product_info_list: [row…], total: <int>, suggestion_type: <int> }, total: <int>, current: <int>, extra }.
// Every captured row carried promotion_id and product_id (texts of digits), title, cover (texts), first_cate_v2 { id: <int>, name: <text> } and cos_ratio (a whole number); each is
// REQUIRED, a missing or retyped one is SCHEMA_MISMATCH. `data.total` is a row count (more rows than it is SCHEMA_MISMATCH); suggestion_type is the platform's whole number (meaning
// unverified). The cover link is not printed.
//
// Enumerations and units: cos_ratio is a whole number (the page's commissions are whole percent; not compared here: unit unverified). Nothing here says why a product is suggested.
// CITE smallShop_14614dd942.js @3375850 ConditionCircleSugProduct(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/promotion/condition/circle/sug/product${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}CampaignBattleBanner(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/promotion/campaign/ba
// Not verified: what makes a product suggested, other shops, page sizes other than 10, the HTTP form.

import { checkCounted, count, infoListCommand, isObject, kindOf, mismatch, need, objectField, rowsField, totalField } from './promotion-info-common.mjs';

/** One suggested product, checked against what every captured row carried, projected (the cover link is required as a text and not printed). */
export function suggestionOf(row, i, what) {
    if (!isObject(row)) throw mismatch(what, `row ${i} is not an object`);
    const at = (k) => `row ${i}.${k}`;
    const cate = row.first_cate_v2;
    if (!isObject(cate)) throw mismatch(what, `"${at('first_cate_v2')}" is ${kindOf(cate)}, not an object`);
    need(row, 'cover', 'text', at('cover'), what);
    return {
        promotionId: need(row, 'promotion_id', 'digits', at('promotion_id'), what),
        productId: need(row, 'product_id', 'digits', at('product_id'), what),
        title: need(row, 'title', 'text', at('title'), what),
        category: { id: need(cate, 'id', 'int', at('first_cate_v2.id'), what), name: need(cate, 'name', 'text', at('first_cate_v2.name'), what) },
        cosRatio: need(row, 'cos_ratio', 'int', at('cos_ratio'), what),
    };
}

const cmd = infoListCommand({
    command: 'promotion-circle-suggestions', path: '/pc/api/promotion/condition/circle/sug/product', pageSize: 10, what: '圈选人群 建议商品', title: 'the products suggested for a condition-circle strategy',
    doc: `Rows (the platform's order): promotionId, productId, title, category { id, name }, cosRatio (a whole number; unit unverified). The cover link is not printed (--raw returns the
rows as sent). suggestionType (the platform's whole number; meaning unverified) is reported next to the list.`,
    // the rows the list reader returns are the platform's own (each checked), so --raw returns them as sent; the default projects them
    rowKey: (r) => r.product_id,
    project: (r) => suggestionOf(r, 0, '圈选人群 建议商品'),
    listOf(json, what, seen) {
        const data = objectField(json, 'data', what);
        const list = rowsField(data, 'product_info_list', what);
        list.forEach((row, i) => suggestionOf(row, seen + i, what));
        const total = count(data, 'total', 'data.total', what);
        totalField(json, 'total', what);
        count(json, 'current', 'current', what);
        need(data, 'suggestion_type', 'int', 'data.suggestion_type', what);
        checkCounted(seen + list.length, total, what);
        return { list, total };
    },
    extra: (json, what) => ({ suggestionType: need(json.data, 'suggestion_type', 'int', 'data.suggestion_type', what) }),
});
export const { options, help, run } = cmd;
