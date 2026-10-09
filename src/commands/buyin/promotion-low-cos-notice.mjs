// `buyin promotion-low-cos-notice`: the platform's low-commission notice for the shop — whether some of its cooperation plans fall below the minimum-commission threshold ("待调佣" on
// the 推广管理 page's 专属 tab: "部分合作计划不满足最低佣金门槛") and the commission floor the shop sees. Function BY-04. Companion read of the commission commands.
//
// Same request the page sends (captured 2026-09-28, 4 answers on 2 pages): GET /pc/api/low_cos_limit/notice — no query at all. The page's client method is LowCosProductNotice.
//
// Answer contract (4 captured answers, one key set): { st, code, msg, data: { items: [], total: <int>, has_shop_target_low_cos: <bool>, shop_view_low_cos_limit: <int> }, total: <int>,
// extra }. Every key is required and typed as seen. `items` was an empty list in every capture, so its rows have never been seen: they are shown as SHAPES (names and value types,
// no value; --raw returns them) and no whole number above 2^53 is accepted in one; more rows than `data.total` is SCHEMA_MISMATCH.
//
// What the page does with it (5136_a603eb6d8a.js and 1598_ba00bc86b5.js): `has_shop_target_low_cos` alone decides whether the 待调佣 badge on the tab is drawn and whether the tab's
// rule text is shown; `items` is not read by the page's code found. `shop_view_low_cos_limit` is passed on as the platform's whole number (a commission floor; unit unverified — the
// page's commission fields are whole percent, this was not compared).
// CITE 5136_a603eb6d8a.js @98229 has_shop_target_low_cos:s}=(null==n?void 0:n.data)||{},{strategyNavigation:c}=(0,_.G)(),{low_cos_status:u}=(null==c?void 0:c.low_cos_config)||{},[m,p]=(0,l.Z)("has_showed_target_low_cos_tag".concat(u));return((0,r.useEffect)(()=>{i&&s&&p("1")},[i,s]),"1"===m||i||!s)?null:(0,t.jsx)(o.Z,{count:"待调佣",s
// CITE smallShop_14614dd942.js @3403774 LowCosProductNotice(t={},n){let r=`${this.uriPrefix}/doudian_pc/pc/api/low_cos_limit/notice`;return(0,i.Ro)(r,{method:X.UD,headers:X.A},n)}LowCosProductNotice(t={},n){let r=`${this.uriPrefix}/pc/api/low_cos_limit/notice`;return(0,i.Ro)(r,{method:X.UD,headers:X.A},n)}GetShopLowCosStrategyLi
// Not verified: what a non-empty `items` row holds, the unit of shop_view_low_cos_limit, other shops, the HTTP form.

import { checkCounted, checkPlanRows, count, infoCommand, need, objectField, rowShape, rowsField, totalField } from './promotion-info-common.mjs';

const cmd = infoCommand({
    command: 'promotion-low-cos-notice', path: '/pc/api/low_cos_limit/notice', query: null, what: '低佣金门槛提示', title: "the platform's low-commission notice for the shop",
    doc: `Fields: hasShopTargetLowCos (true: the page draws the 待调佣 badge — some cooperation plans do not meet the minimum-commission threshold), shopViewLowCosLimit (the platform's
whole number: the commission floor the shop sees; unit unverified), total (a count) and items — the rows the platform lists, never seen non-empty, so shown as shapes (--raw
returns them).`,
    read(json, what) {
        const data = objectField(json, 'data', what);
        totalField(json, 'total', what);
        const items = checkPlanRows(rowsField(data, 'items', what), 'items', what);
        const total = count(data, 'total', 'data.total', what);
        checkCounted(items.length, total, what);
        return {
            hasShopTargetLowCos: need(data, 'has_shop_target_low_cos', 'bool', 'data.has_shop_target_low_cos', what),
            shopViewLowCosLimit: need(data, 'shop_view_low_cos_limit', 'int', 'data.shop_view_low_cos_limit', what),
            total, items: items.map(rowShape),
        };
    },
});
export const { options, help, run } = cmd;
