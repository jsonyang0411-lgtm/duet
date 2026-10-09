// `buyin promotion-overview`: the 推广概览 card of the 推广管理 page — counts of the shop's promotions by kind and the products the platform suggests to work on. Function BY-04.
// (The card sits above the 已推广商品 table; its code is the page's `promotion-overview` module.) Read only.
//
// Same request the page sends (captured 2026-09-28, 1 answer): GET /pc/api/promotion/condition/circle/mechanism/traction — no query at all. The page's client method is
// ConditionCircleMechanismTraction.
//
// Answer contract (1 captured answer): { st, code, msg, data: { overview: { 12 whole numbers }, good_products: { product_info_list: [], suggestion_type: <int>, size: <int>,
// excellent_cos_ratio: <int> }, normal_products: { the same four keys, one product row }, required_cover_kol_num: <int> }, total, extra }. Every key is required and typed as seen;
// the overview's twelve numbers are counts (whole numbers of 0 or more) — promoting_cnt, good_partner_cnt, potential_cnt, high_commission_cnt, to_traction_cnt,
// good_product_rights_pending_cnt, normal_product_rights_pending_cnt, excellent_estimate_exposure_kol_num, good_estimate_exposure_kol_num, excellent_cos_ratio, recoverable_cnt and
// benefit_pay_amt. A product row of either list carries promotion_id and product_id (texts of digits), title and cover (texts) and first_cate_v2 { id, name }; cos_ratio is optional
// (the captured row had none) and a whole number when present. Rows of `good_products` were never seen (the list was empty), and are read with the same contract.
//
// What the page's code shows (5136_a603eb6d8a.js, its promotion-overview module): the card counts a list by its `size` or, without one, its length; `benefit_pay_amt` is drawn as money
// through the page's formatter `e/100` in yuan ("¥…", 万 from 10000 yuan) next to the words "爆品合伙人权益，上周贡献成交额", so it is FEN — the one unit the code establishes; the other eleven numbers
// are counts or, for excellent_cos_ratio, a commission; their kinds are the platform's names and unverified here. What "good" and "normal" products mean is unverified.
// CITE 5136_a603eb6d8a.js @159582 good_partner_cnt)&&void 0!==R?R:0)>0||(null!==(D=eo.potential_cnt)&&void 0!==D?D:0)>0,el=(null!==(z=eo.benefit_pay_amt)&&void 0!==z?z:0)>0;(0,a.useEffect)(()=>{if(!ei||w.Gj){V(!1);return}try{V("1"!==localStorage.getItem(E))}catch(e){!function(e){try{var i,n,t,o,a,l=(null===(n=window)||void 0===n?voi
// CITE 5136_a603eb6d8a.js @162897 benefit_pay_amt)&&void 0!==M?M:0)}),(0,o.jsx)("span",{className:"".concat(N.Z.hotPartnerReviewAction," ").concat(F?"":N.Z.hotPartnerReviewActionUnread),children:"查看复盘"}),(0,o.jsx)("svg",{className:N.Z.hotPartnerReviewArrow,width:"14",height:"14",viewBox:"0 0 14 14",fill:"none
// CITE smallShop_14614dd942.js @3375116 ConditionCircleMechanismTraction(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/promotion/condition/circle/mechanism/traction${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}ConditionCircleMechanismSupportProductList(t,n){let r=(0,X.Xl)(t),o=`${this.uri
// Not verified: the meaning of the counts (except benefit_pay_amt's unit), the rows of good_products, other shops, the HTTP form.

import { camel } from './data-common.mjs';
import { count, infoCommand, isObject, kindOf, mismatch, need, objectField, rowsField } from './promotion-info-common.mjs';

const OVERVIEW = ['promoting_cnt', 'good_partner_cnt', 'potential_cnt', 'high_commission_cnt', 'to_traction_cnt', 'good_product_rights_pending_cnt', 'normal_product_rights_pending_cnt',
    'excellent_estimate_exposure_kol_num', 'good_estimate_exposure_kol_num', 'excellent_cos_ratio', 'recoverable_cnt', 'benefit_pay_amt'];

/** One product row of a suggestion list, checked and projected (the cover link is required as a text and not printed). */
function productOf(row, path, what) {
    if (!isObject(row)) throw mismatch(what, `"${path}" is ${kindOf(row)}, not an object`);
    const cate = row.first_cate_v2;
    if (!isObject(cate)) throw mismatch(what, `"${path}.first_cate_v2" is ${kindOf(cate)}, not an object`);
    need(row, 'cover', 'text', `${path}.cover`, what);
    return {
        promotionId: need(row, 'promotion_id', 'digits', `${path}.promotion_id`, what),
        productId: need(row, 'product_id', 'digits', `${path}.product_id`, what),
        title: need(row, 'title', 'text', `${path}.title`, what),
        category: { id: need(cate, 'id', 'int', `${path}.first_cate_v2.id`, what), name: need(cate, 'name', 'text', `${path}.first_cate_v2.name`, what) },
        cosRatio: row.cos_ratio === undefined || row.cos_ratio === null ? null : need(row, 'cos_ratio', 'int', `${path}.cos_ratio`, what),
    };
}

/** A suggestion block { product_info_list, suggestion_type, size, excellent_cos_ratio }. */
function blockOf(data, key, what) {
    const b = objectField(data, key, what);
    const path = `data.${key}`;
    return {
        suggestionType: need(b, 'suggestion_type', 'int', `${path}.suggestion_type`, what),
        size: count(b, 'size', `${path}.size`, what),
        excellentCosRatio: need(b, 'excellent_cos_ratio', 'int', `${path}.excellent_cos_ratio`, what),
        products: rowsField(b, 'product_info_list', what).map((row, i) => productOf(row, `${path}.product_info_list[${i}]`, what)),
    };
}

const cmd = infoCommand({
    command: 'promotion-overview', path: '/pc/api/promotion/condition/circle/mechanism/traction', query: null, what: '推广概览', title: 'the 推广概览 card of the 推广管理 page',
    doc: `Fields: overview — the platform's twelve numbers under their camelCase names (promotingCnt, goodPartnerCnt, potentialCnt, highCommissionCnt, toTractionCnt,
goodProductRightsPendingCnt, normalProductRightsPendingCnt, excellentEstimateExposureKolNum, goodEstimateExposureKolNum, excellentCosRatio, recoverableCnt, benefitPayAmt): counts, except
excellentCosRatio (a commission) and benefitPayAmt, which the page draws as money from a value in FEN (its formatter divides by 100); the others' meaning is unverified.
goodProducts and normalProducts — each { suggestionType, size, excellentCosRatio, products [{ promotionId, productId, title, category { id, name }, cosRatio (null when the row has none) }] } —
and requiredCoverKolNum (a whole number). The cover link is not printed (--raw returns the whole answer).`,
    read(json, what) {
        const data = objectField(json, 'data', what);
        const o = objectField(data, 'overview', what);
        const overview = {};
        for (const key of OVERVIEW) overview[camel(key)] = count(o, key, `data.overview.${key}`, what);
        return {
            overview,
            goodProducts: blockOf(data, 'good_products', what),
            normalProducts: blockOf(data, 'normal_products', what),
            requiredCoverKolNum: count(data, 'required_cover_kol_num', 'data.required_cover_kol_num', what),
        };
    },
});
export const { options, help, run } = cmd;
