// `buyin promotion-tips`: the notices the 推广管理 page shows above its table — the platform's tips about the shop's promotions (a plan about to close, an agreement to supply).
// Function BY-04.
//
// Same request the page sends (captured 2026-09-28, 1 answer): GET /api/promotion/getProductTips — no query at all.
//
// Answer contract (1 captured answer, 4 tips): { st, code, msg, data: { total: <int>, product_ids: null, tips: [ { type: <int>, shop_agreement_supply_tip?: { msg, detail_url },
// plan_close_tip?: { msg, detail_url } } ] }, total, extra }. Every key of `data` is required; a tip carries its `type` and, as the captured ones did, one of the two tip objects (each
// `msg` and `detail_url` a text). `product_ids` was null: a list of texts is passed on, anything else is SCHEMA_MISMATCH. The tip sentences are the platform's own words, passed on as
// sent; what `type` numbers mean is unverified (the captured tips had different types for the two kinds).
// CITE smallShop_14614dd942.js @3360066 GetProductTips(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/api/promotion/getProductTips${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}api_plan_targeting_duplicate(t,n){let r=`${this.uriPrefix}/ap
// Not verified: other tip kinds, a non-null product_ids, other shops, the HTTP form.

import { count, infoCommand, isObject, kindOf, maybe, mismatch, need, objectField, rowsField } from './promotion-info-common.mjs';

/** A tip object { msg, detail_url } of a tip, or null when the tip has none of that kind. */
function tipOf(tip, key, path, what) {
    const o = maybe(tip, key, 'object', path, what);
    return o === null ? null : { msg: need(o, 'msg', 'text', `${path}.msg`, what), detailUrl: need(o, 'detail_url', 'text', `${path}.detail_url`, what) };
}

const cmd = infoCommand({
    command: 'promotion-tips', path: '/api/promotion/getProductTips', query: null, what: '推广管理 提示', title: "the platform's tips above the 推广管理 table",
    doc: `Fields: total (a count), productIds (null, or the list of product ids the tips are about, as sent), tips — one per tip, in the platform's order: type (a whole number, meaning
unverified), shopAgreementSupplyTip and planCloseTip ({ msg, detailUrl }: the platform's sentence and its link, as sent), null for a kind the tip does not carry.`,
    read(json, what) {
        const data = objectField(json, 'data', what);
        const productIds = maybe(data, 'product_ids', 'list', 'data.product_ids', what);
        if (productIds !== null && !productIds.every((x) => typeof x === 'string')) throw mismatch(what, '"data.product_ids" holds an element that is not a text');
        return {
            total: count(data, 'total', 'data.total', what),
            productIds,
            tips: rowsField(data, 'tips', what).map((tip, i) => {
                if (!isObject(tip)) throw mismatch(what, `"data.tips[${i}]" is ${kindOf(tip)}, not an object`);
                const path = `data.tips[${i}]`;
                return {
                    type: need(tip, 'type', 'int', `${path}.type`, what),
                    shopAgreementSupplyTip: tipOf(tip, 'shop_agreement_supply_tip', `${path}.shop_agreement_supply_tip`, what),
                    planCloseTip: tipOf(tip, 'plan_close_tip', `${path}.plan_close_tip`, what),
                };
            }),
        };
    },
});
export const { options, help, run } = cmd;
