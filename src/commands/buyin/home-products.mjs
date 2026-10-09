// `buyin home-products`: the product card of the 百应 merchant home page (/dashboard) — how many of the shop's 抖店 products are in 精选联盟 and how many are not, the
// counts the card calls out (out-of-stock best sellers, opportunity products, products that should be advertised, same-style higher-price products about to lose
// promotion, products to re-price), the 近7天商品榜 (the top three products of the last 7 days) and the card's product tabs (function BY-05).
//
// THE REQUEST: GET /api/frontpage/getFrontPageProductInfo, no query (the home page's own request; it asks again when the card is refreshed):
// CITE configs_api_6955da4a9a.js @377203 GetFrontPageProductInfo(e={},t){let r=`${this.uriPrefix}/api/frontpage/getFrontPageProductInfo`;return(0,i.Ro)(r,{method:o.UD,headers:o.A},t)}GetHighPricePopupP
// EVIDENCE: captured once on the home page (2026-09-28, HTTP 200, code 0, non-empty) — grade A for the request and the answer's shape; the meaning of each count is
// the page's own label (grade B).
//
// THE ANSWER (seen once): { st, code, msg, data: { product_cnt: { total_cnt, not_in_alli_cnt, alliance_cnt, hot_cnt, high_price_cnt, high_price_warning_cnt, chance_cnt,
// flow_product_cnt } (whole numbers), product_list: [3 × { product_id, title, cover, first_cid, pay_amount, cos_range } (texts)], tab_list: [] }, total, extra }.
// The page reads it so:
// CITE 7587_28339b9ae6.js @849158 _.buyin_plan_api_serviceClient.GetFrontPageProductInfo().then(e=>{var{product_cnt:i,product_list:n,tab_list:t=[]}=e.data||{},a=M(n||[]),l=null==t?void 0:t.filter(e=>{var i;return null===(i=e.product_list)||void 0===i?void 0:i.length});if((null==l?void 0:l.length)>=2){var _=null==l?void 0:l.filter(e=
// and labels the counts — total_cnt 抖店商品; not_in_alli_cnt 待推广商品 (「包含可进联盟但没有进联盟的商品数以及治理清退或不符合门槛的商品数」), of which hot_cnt 缺货爆品 and
// chance_cnt 机会商品; alliance_cnt 推广中商品, of which flow_product_cnt 「个商品需要尽快投广」 and high_price_warning_cnt 「个同款高价商品即将暂停推广」, else
// high_price_cnt 「个待改价商品」:
// CITE 7587_28339b9ae6.js @863202 var{product_cnt:i,tab_list:n=[],reset:r}=e,{openDrawer:p,Comp:m}=(0,u.Jb)(),I=(0,t.useMemo)(()=>(0,o.jsxs)("div",{className:A()("font-type-2 fs-12 lh-16"),children:[(0,o.jsx)("div",{children:"\u6296\u5E97\u5546\u54C1"}),(0,o.jsx)("div",{className:A()(l.Z.numberFont,"mt-4","fs-18","lh-24"),children:(
// CITE 7587_28339b9ae6.js @863742 (0,d.w)("\u5F85\u63A8\u5E7F\u5546\u54C1","\u5305\u542B\u53EF\u8FDB\u8054\u76DF\u4F46\u6CA1\u6709\u8FDB\u8054\u76DF\u7684\u5546\u54C1\u6570\u4EE5\u53CA\u6CBB\u7406\u6E05\u9000\u6216\u4E0D\u7B26\u5408\u
// CITE 7587_28339b9ae6.js @864503 "\u4E2A\u7F3A\u8D27\u7206\u54C1",(0,o.jsx)(a.ZP.RightIcon,{}
// CITE 7587_28339b9ae6.js @864889 "\u4E2A\u673A\u4F1A\u5546\u54C1",(0,o.jsx)(a.ZP.RightIcon,{}
// CITE 7587_28339b9ae6.js @865066 children:"\u63A8\u5E7F\u4E2D\u5546\u54C1"}),(0,o.jsx)("div",{className:A()(l.Z.numberFont,"mt-4","fs-18","lh-24"),children:(null==i?void 0:i.alliance_cnt)||0}),!!(null==i?void 0:i.flow_product_cnt)&&(
// CITE 7587_28339b9ae6.js @866187 "\u4E2A\u540C\u6B3E\u9AD8\u4EF7\u5546\u54C1\u5373\u5C06\u668
// CITE 7587_28339b9ae6.js @866625 "\u4E2A\u5F85\u6539\u4EF7\u5546\u54C1 ",(0,o.jsx)("span",{cl
// product_list is the 近7天商品榜 (the page pads it to three placeholder rows when it has fewer; this command does not), and tab_list entries carry a tab_type —
// PriceCut 1, PublishProduct 2, HighPriceWarning 3 — with pids and a product_list (never seen non-empty: page code only):
// CITE 7587_28339b9ae6.js @862708 children:"\u8FD17\u5929\u5546\u54C1\u699C"}),(0,o.jsxs)("div
// CITE smallShop_14614dd942.js @3354512 {PriceCut:1,PublishProduct:2,HighPriceWarning:3}},727485:function(){},351943:fun
// The page keeps only the tabs whose product_list is non-empty and draws each as a product-traffic card from the tab's total (「当前<total>个商品建议改价提曝光」 for
// PriceCut), pids, tab_type and its first two products, each read as { title, cover, tag, cut_price, price, product_id, type, exposure_num } with a button 立即改价
// (PriceCut / HighPriceWarning) or 立即推广 — page code only; the buttons open other flows and are not offered here:
// CITE 7587_28339b9ae6.js @870461 i.Z=e=>{var i,{total:n,reset:_,product_list:s,pids:g=[],tab_type:x,openBatchChangePriceDrawer:m}=e,{openDrawer:M,Comp:h}=(0,p.Jb)(),N=(0,l.useMemo)(()=>{if(0===n)return(0,a.jsx)("div",{className:"pb-22"});if(x===c.ProductTabType.PriceCut)return(0,a.j
// CITE 7587_28339b9ae6.js @867447 I=e=>{var{title:i,cover:n,tag:o,cut_price:t,price:A,product_id:g,type:I,exposure_num:M,tab_type:h=c.ProductTabType.PriceCut,reset:N}=e,j=(0,l.useCallback)(()=>{(0,p.CQ)("show_price_drawe_button_click",{model_name:h===c.ProductTabT
//
// The contract: data must be an object; product_cnt an object carrying the eight counts as whole numbers (all eight were in the capture); product_list a list of
// objects each with a non-empty product_id text (title, cover, first_cid, pay_amount and cos_range are passed on as sent); tab_list a list (empty in the capture) of
// objects with a whole-number tab_type, a count as total when present and pids / product_list lists when present; a tab product an object with a non-empty
// product_id text, its other fields passed on as sent. Anything else is SCHEMA_MISMATCH: a missing count is never a zero. pay_amount and cos_range are the
// platform's display texts, and a tab product's price, cut_price and exposure_num are passed on as sent (no unit is established for any of them).
//
// HTTP: not tried for this endpoint: an empty 200 is reported as SCHEMA_MISMATCH, never as no data.

import { readJson, objectField, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { mismatch, nameOf, sent } from './data-common.mjs';

export const PATH = '/api/frontpage/getFrontPageProductInfo';
/** The eight counts, the names this command gives them and the page's own labels. */
export const COUNTS = Object.freeze({
    total_cnt: ['total', '抖店商品'],
    not_in_alli_cnt: ['notInAlliance', '待推广商品'],
    hot_cnt: ['outOfStockBestSellers', '缺货爆品 (within 待推广商品)'],
    chance_cnt: ['opportunity', '机会商品 (within 待推广商品)'],
    alliance_cnt: ['inAlliance', '推广中商品'],
    flow_product_cnt: ['shouldAdvertise', '需要尽快投广的商品'],
    high_price_warning_cnt: ['highPriceWarning', '同款高价商品即将暂停推广'],
    high_price_cnt: ['toReprice', '待改价商品'],
});
/** The card's tab types (the page's ProductTabType). */
export const TAB_TYPES = Object.freeze({ 1: 'PriceCut', 2: 'PublishProduct', 3: 'HighPriceWarning' });

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin home-products — the home page's product card: the shop's products in and out of 精选联盟, its call-outs and the 7-day top products (read only)

  --raw                return the platform's whole answer instead of the projection
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Result: counts — total (抖店商品), notInAlliance (待推广商品: products that could enter the alliance and have not, plus those cleared out or below a
threshold), outOfStockBestSellers (缺货爆品) and opportunity (机会商品) within it, inAlliance (推广中商品), shouldAdvertise (需要尽快投广), highPriceWarning
(same-style products priced higher, about to lose promotion) and toReprice (待改价商品) — the page's own labels; rank7d (近7天商品榜, at most three:
productId, title, cover, firstCid, payAmount, cosRange — display texts as sent); tabs (the card's suggestion tabs: tabType with its name, total, productIds,
products — productId, title, cover, tag, price, cutPrice, type, exposureNum, as sent; page code only). A missing count, a product without its id or a changed
shape is SCHEMA_MISMATCH. Evidence: the answer was captured once on the home page (non-empty counts and three products; no tab); the labels are the page's.
Not verified: tabs with products (their shape is the page code's), the units of payAmount and of a tab product's prices, and the HTTP form (an empty 200 is
reported as SCHEMA_MISMATCH).
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** The eight counts, each a whole number of 0 or more; SCHEMA_MISMATCH for a missing or retyped one. */
export function countsOf(data, what) {
    const cnt = objectField(data, 'product_cnt', what);
    const out = {};
    for (const [key, [name]] of Object.entries(COUNTS)) {
        const v = cnt[key];
        if (!Number.isSafeInteger(v) || v < 0) throw mismatch(what, `"data.product_cnt.${key}" is ${kindOf(v)}${typeof v === 'number' ? ` (${v})` : ''}, not a count`);
        out[name] = v;
    }
    return out;
}

/** The product object at `where`, which must carry its product_id as a non-empty text; SCHEMA_MISMATCH otherwise. */
function product(p, what, where) {
    if (!isObject(p)) throw mismatch(what, `${where} is ${kindOf(p)}, not an object`);
    if (typeof p.product_id !== 'string' || p.product_id === '') throw mismatch(what, `${where} has "product_id" as ${kindOf(p.product_id)}, not a product id text`);
    return p;
}

/** A row of the 近7天商品榜 as reported (the product_id is required: a non-empty text). */
export function productRow(row, what, where) {
    const p = product(row, what, where);
    return {
        productId: p.product_id, title: sent(p.title), cover: sent(p.cover), firstCid: sent(p.first_cid), payAmount: sent(p.pay_amount), cosRange: sent(p.cos_range),
    };
}

/** A product of a tab, as the card reads it (page code only): the product_id is required (a non-empty text), the rest as sent. */
export function tabProductRow(row, what, where) {
    const p = product(row, what, where);
    return {
        productId: p.product_id, title: sent(p.title), cover: sent(p.cover), tag: sent(p.tag), price: sent(p.price), cutPrice: sent(p.cut_price), type: sent(p.type),
        exposureNum: sent(p.exposure_num),
    };
}

/** The card's tabs (never seen non-empty): tab_type a whole number, total a count when present, pids and product_list lists when present. */
export function tabsOf(data, what) {
    return rowsField(data, 'tab_list', what).map((tab, i) => {
        const where = `data.tab_list[${i}]`;
        if (!isObject(tab)) throw mismatch(what, `${where} is ${kindOf(tab)}, not an object`);
        if (!Number.isInteger(tab.tab_type)) throw mismatch(what, `${where} has "tab_type" as ${kindOf(tab.tab_type)}, not a whole number`);
        if (tab.total !== undefined && tab.total !== null && (!Number.isSafeInteger(tab.total) || tab.total < 0)) throw mismatch(what, `${where} has "total" as ${kindOf(tab.total)}, not a count`);
        for (const key of ['pids', 'product_list']) {
            if (tab[key] !== undefined && tab[key] !== null && !Array.isArray(tab[key])) throw mismatch(what, `${where} has "${key}" as ${kindOf(tab[key])}, not a list`);
        }
        return {
            tabType: tab.tab_type, tabName: nameOf(TAB_TYPES, tab.tab_type), total: sent(tab.total), productIds: Array.isArray(tab.pids) ? tab.pids : null,
            products: Array.isArray(tab.product_list) ? tab.product_list.map((p, j) => tabProductRow(p, what, `${where}.product_list[${j}]`)) : null,
        };
    });
}

/** The whole answer as reported. */
export function productsOf(json, what) {
    const data = objectField(json, 'data', what);
    const counts = countsOf(data, what);
    const rank7d = rowsField(data, 'product_list', what).map((p, i) => productRow(p, what, `data.product_list[${i}]`));
    return { counts, rank7d, tabs: tabsOf(data, what) };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '首页商品';
        const json = await readJson(t, site, buildRequest({ site, path: PATH }), { what });
        const products = productsOf(json, what); // checked whether or not --raw
        return {
            result: {
                site: site.id, command: 'home-products', page: '/dashboard',
                ...(opts.raw ? { response: json } : { ...products, labels: Object.fromEntries(Object.values(COUNTS).map(([name, label]) => [name, label])) }),
            },
        };
    } finally {
        t.close();
    }
}
