// Shared pieces of the 百应 promotion write commands (src/commands/buyin/promotion-*.mjs). This file is a helper module: it has no `run` and is
// registered nowhere. Nothing here sends anything by itself; the commands do, through write-plan.mjs.
//
// THE PAGE AND ITS REQUESTS (evidence grade B: the requests as the page's OWN front-end code builds them, read offline in the local bundle store
// on 2026-09-29; no request of these writes has been captured on the wire yet, and none has been sent to a real platform). The page is 推广管理
// (/dashboard/product/promote-manage, the "已推广商品" table), the same table `buyin delivered-products` reads. Its writes go through the
// generated client `buyin_plan_api_serviceClient` (smallShop_14614dd942.js), which sends POST with JSON bodies. Every CITE line in these files
// is checked against the bundle store (file, offset within 700 characters, at most 300 characters).
//   The default headers of the generated clients — the Content-Type is application/json exactly, no charset:
// CITE smallShop_14614dd942.js @2813611 let i={"Content-Type":"application/json"},o="GET";function a(t,n){let r=[];for(let n in t)!function t(n,i){let o=Object.prototype.toString.call(n);if("[object Array]"===o)n.forEach((n,r)=>{t(n,`${i}[$
//   The fetch-style wrapper that the clients call defaults to that header and turns the body into JSON text when the header says JSON:
// CITE smallShop_14614dd942.js @3958156 {method:i="GET",body:o={},headers:u={"content-type":"application/json"}}=n,{resolveType:s=U.RESOLVE}=r||{},c=s===U.RESOLVE_DOWNLOAD?{responseType:"blob"}:{};return(null==i?void 0:i.toUpperCase())==="G
// CITE smallShop_14614dd942.js @3950240 d=(i=n,"application/json"===((null==(o=r)?void 0:null===(a=o.headers)||void 0===a?void 0:a["content-type"])||(null==o?void 0:null===(u=o.headers)||void 0===u?void 0:u["Content-Type"]))?JSON.stringify(i):(null==o?void 0:o.noStringify)?i:(0,c.stringify)(i)),f=(0
//   The page counts an answer as success only when its `st` is 0; anything else is an error toast:
// CITE smallShop_14614dd942.js @3952426 M=(t,n)=>{if((null==t?void 0:t.data)&&(null==t?void 0:null===(r=t.data)||void 0===r?void 0:r.st)===0)return null==t?void 0:t.data;var r,i,o,a,u,s,c,l,d,f,p,h=(null==t?void 0:t.data)&&(null==t?void 0:n
// The page SDK adds a_bogus / verifyFp / fp (and, when the buyin_secure_sdk switch is on, ewid / seraph_did — in no captured request) and the
// anti-forgery token step; the page transport supplies them, so they are not part of what a command builds.
//
// WHICH PAGE THE LIVE ACCOUNT USES. The 百应 menu lists two promotion pages (投商品 › 投放计划 › 普通商品, the old common-plan page, and 推商品 › 商品投放 ›
// 佣金推广, this one). The page's own code decides which one an account gets: the new one when the platform forces it, or the shop is_use_new, or is_new_shop, or has no old version:
// CITE 9449_83e7062a78.js @10041 ,{children:x})};var O=(n=(0,a._)(function*(e,o){var t=(0,h.t)();return(yield null==t?void 0:t.getAllData().then(t=>{var{isForcedNewVersion:n,originData:l}=t;return n||l.isUseNew||l.isNewShop||!l.availableVersion.includes(1)?{path:"manage"===e?"/dashboard/product/promote-manage":"/dashboard/alliance-
//   strategy/navigation answers is_use_new true, is_new_shop true and version 3 for the account (every one of the 36 captured answers), the old list (GET /api/promotion/getList, statuses
//   0-4) answered EMPTY and this page's table holds the shop's promotions: the account is on this model, and the old page is not the one the code would send it to. The old pages
//   are also being shut down by the platform: its own notices say the old plans can no longer be created or edited, and later no longer viewed, and its components carry an
//   operate switch (add / edit) that turns them into disabled, greyed-out controls:
// CITE 9449_83e7062a78.js @6969 NoOperate:e=>(0,u.jsxs)("span",{children:[e,"起，旧版普通/专属/定向/阶梯计划将无法再新建和编辑。请您尽快开始使用新版并做好数据迁移，详见",(0,u.jsx)("a",{onClick:E,style:{color:"var(--color-primary-brand)"},rel:"noreferrer",children:"《联盟推广操作手册》"
// CITE 9449_83e7062a78.js @7894 ForcedNew:e=>(0,u.jsxs)("span",{children:[e,"起，旧版合作计划将无法再查看。请您尽快开始使用新版并做好数据迁移，详见",(0,u.jsx)("a",{onClick:E,style:{color:"var(--color-primary-brand)"},rel:"noreferrer",children:"《联盟推广操作手册》"}),"。"]})},b
// CITE 9449_83e7062a78.js @8323 b=(0,a._)(function*(){var e,o,t=null!==(o=yield null===(e=(0,h.t)())||void 0===e?void 0:e.getOldPlanOperate())&&void 0!==o?o:{[f.Operate.ADD]:1,[f.Operate.EDIT]:1};return{edit:!!t[f.Operate.EDIT],add:!!t[f.Operate.ADD]}})(),y=e=>{
//   So the old page's writes (updateXdPromotionsStatus — close 3 / open 2 / delete 99, updateXdPromotionsCosRatio, createXdPromotions, opExclusivePlan) are NOT built: the account has
//   no object on that page to read back, the page code sends an account like this one to the new page, and the platform is retiring them.
//
// TARGETS ARE PRODUCTS. The page acts on rows of the table and finds rows by the product ids in its search box; the write bodies need the row's
// OTHER ids: promotion_id (open / close / recover / delete) or strategy_id (commission). The page maps product to strategy the same way:
// CITE 4318_d53e11fdac.js @260848 function g(e,i){var o=new Map(e.map(e=>[e.product_id,e.strategy_id])),t=i.map(e=>o.get(e));if(!t.some(e=>!e))return t}function h(e){var{productId:i,ratio:o}=e;return{product_ids:i,all_kol_strategy:{is
//   and its own widgets read specific rows with product_info = the ids and pageSize = their number:
// CITE 1598_ba00bc86b5.js @290468 GetDeliveredProductList((0,n._)({page:e,pageSize:(null==t?void 0:t.length)?t.length:i,status:2},l?{ad_cost_filter:1}:{qianchuan_benefit_filter:!0},(null==t?void 0:t.length)?{product_info:t.join(",")}:
//   the search takes at most 50 ids at a time ("商品信息最多同时搜索50个"):
// CITE 1598_ba00bc86b5.js @259675 u.ZP.info("商品信息最多同时搜索50个");return}iZ.current=e4.product_info}}catch(e){!function(e){try{var i,t,n,l,o,a=(null===(t=window)||void 0===t?void 0:null===(i=t.buyinMeraMap)||void 0===i?void 0:i.buyin_shop)
// So a command takes product ids (as `buyin delivered-products` prints them, productId), reads their rows in ONE request and builds the body
// from those rows. Not seen on the wire: the `product_info` filter answering (every captured main-table request had product_info=''); a filter
// that is not applied leaves the targets "not found" — nothing is sent for a target whose row was not read. NO row proves a product is absent
// only when the answer is COMPLETE (every row of the answer's own total was returned): a partial answer proves nothing. So `promotion-delete`
// never calls a target deleted on a partial answer, and `promotion-create` never sends a product it cannot tell has no promotion — neither in
// the first read, nor in the read just before the send, nor in the read-back (nothing shows what promotionCreate does to a product that has a promotion).
//
// WHAT A ROW SAYS (captured 2026-09-28, the main table, every row of 2 answers; `stateOf` checks it): promotion_id, product_id and strategy_id
// are three different 19-digit texts (strategy_id equals strategy_info.all_strategy_id); status is a whole number (seen 2 and 4); cos_ratio a
// whole number; cos_info.all_cos_ratio_type 1 on every row (the page's enum, Fixed 1, Ladder 2, AdDoubleCos 3):
// CITE smallShop_14614dd942.js @3412170 d={NoLimit:0,Fixed:1,Ladder:2,AdDoubleCos:3},f={NoLimit:0,HighCos:1,PotentialHot:2,HotPartner:3},p={NoLimit:0,HighCosFlowPackage:1,HotPartnerTopBenefit:2},h={NoLimit:0,Locked:1,Unlocked:2,SubmittedPen
//   is_next_day_close / is_one_day_close are booleans, absent on a few rows; activity_info is absent on all. Not seen: any row with status 3, 5
//   or 6, a pending close, an activity, a double commission (cos_info.cos_ratio_ad, which the page's code reads for it), a remove_reason.
//   An activity lock type of 1 is the industry-zone lock:
// CITE smallShop_14614dd942.js @3412422 v={IndustryZoneActivityLock:1},g={Default:0,HighPriceContronl:1},y={Default:0,HighPriceContronl:1,HighPriceContronlOver:2,DefaultNew:3},_={None:0,HasAllAuthorNoCircle:1,NoAllAuthorNoCircle:2},b={Expan
//
// THE REQUESTS, one line each (the command files cite the code that shows how the page reads the answer and which rows it offers the action for):
//   POST /pc/api/strategy/edit_all        {strategy_ids, cos_ratio, cos_ratio_info: {cos_ratio_type, cos_ratio, ladder_cos_ratio}}   promotion-cos-ratio
//   POST /pc/api/promotion/batch_close    {promotion_ids}                                                                          promotion-close
//   POST /pc/api/promotion/recover        {promotion_id}                                                                           promotion-recover
//   POST /pc/api/promotion/open           {promotion_id}       one product ("开启" of a row)                                        promotion-open
//   POST /pc/api/promotion/batch_open     {promotion_ids}      several products ("批量开启")                                       promotion-open
//   POST /pc/api/promotion/del            {promotion_id}       one product ("删除" of a row)                                        promotion-delete
//   POST /pc/api/promotion/batch_del      {promotion_ids}      several products ("批量删除")                                       promotion-delete
//   POST /pc/api/strategy/promotionCreate {product_ids, filter_tag}  products of the 未推广商品 tab                                  promotion-create
//   POST /pc/api/strategy/create          {is_check_swap, product_ids, all_kol_strategy, orient_kol_strategy, condition_circle_strategy}   promotion-strategy-create (the body of the create page's submit)
//   POST /pc/api/autolaunch/operateAutoLaunchConf  {operate: 2}                                                                    promotion-auto-launch
//   POST /api/shop/auto_recover/config    {enabled}                                                                                promotion-auto-recover
//   POST /pc/api/strategy/close           {strategy_ids: "a,b"}   the strategy drawer's 关闭 / 批量关闭 (a comma-joined text)            promotion-strategy-close
//   POST /pc/api/strategy/recover         {strategy_id}           the strategy drawer's 恢复推广 (one strategy)                        promotion-strategy-recover
//   POST /pc/api/strategy/del             {strategy_ids: "a,b"}   the strategy drawer's 删除 / 批量删除 (a comma-joined text)            promotion-strategy-delete
//   GET  /pc/api/risk_kol/operate         ?product_id&promotion_id&open_status (one) | ?product_id=0&promotion_id=0&open_status&operate_list_str (several)   promotion-risk-shield
//   POST /api/promotion/productHighlights   promotion_id=&product_highlights=&media_product_highlights= (form-encoded, qs.stringify)   promotion-highlights
//   POST /pc/api/strategy/edit            {strategy_id, is_check_swap, cos_ratio, cos_ratio_info}   the strategy drawer's 修改佣金率 (one strategy)                          promotion-strategy-cos-ratio
//   POST /pc/api/strategy/edit_all        {strategy_ids: [..], cos_ratio, cos_ratio_info}           the drawer's 批量设置佣金率 (several strategies, one value; BatchEditAllCos)   promotion-strategy-cos-ratio
//   POST /pc/api/strategy/batchEditStrategyCosRatio  {edit_strategy_cos_ratio_input: [{strategy_id, product_id, cos_ratio_info}]}   the 低佣金 drawer's submit (own value per strategy)   promotion-low-cos-edit

import fs from 'node:fs';
import path from 'node:path';
import { sleep } from '../../cdp.mjs';
import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { checkCounted, mismatch, nameOf } from './data-common.mjs';
import { STATUS_NAMES, VIEWS, deliveredPage } from './delivered-products.mjs';

export const SITE = SITES.buyin;
export { TRANSPORT_HELP, TRANSPORT_OPTIONS, AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS };

/**
 * The most targets one run takes: the page lets at most 50 rows be selected ("ig=e=>{var i;return eU.length>=50&&!iv.includes(e[B.Li[ey]])||…",
 * 1598_ba00bc86b5.js @248801) and its product search takes at most 50 ids.
 */
export const MAX_TARGETS = 50;

/** The Content-Type the page's client sends for these writes: exactly `application/json` (no charset), see the header. */
export const JSON_HEADERS = Object.freeze([['Content-Type', 'application/json']]);

const PATHS = Object.freeze({
    editAll: '/pc/api/strategy/edit_all',
    batchClose: '/pc/api/promotion/batch_close',
    batchOpen: '/pc/api/promotion/batch_open',
    open: '/pc/api/promotion/open',
    recover: '/pc/api/promotion/recover',
    del: '/pc/api/promotion/del',
    batchDel: '/pc/api/promotion/batch_del',
    promotionCreate: '/pc/api/strategy/promotionCreate',
    strategyCreate: '/pc/api/strategy/create',
    autoLaunch: '/pc/api/autolaunch/operateAutoLaunchConf',
    autoRecover: '/api/shop/auto_recover/config',
    strategyClose: '/pc/api/strategy/close',
    strategyRecover: '/pc/api/strategy/recover',
    strategyDel: '/pc/api/strategy/del',
    riskScope: '/pc/api/risk_kol/operate',
    highlights: '/api/promotion/productHighlights',
    strategyEdit: '/pc/api/strategy/edit',
    lowCosBatchEdit: '/pc/api/strategy/batchEditStrategyCosRatio',
});

/** The request a command sends, as the page's client builds it: POST, JSON, one body. Pure. */
function postJson(path, body) {
    return buildRequest({ site: SITE, path, method: 'POST', body, headers: JSON_HEADERS.map(([k, v]) => [k, v]) });
}

/**
 * BatchEditAllCos, "批量设置全部达人佣金率" (1598_ba00bc86b5.js @135840): the commission of the all-creator strategy of each selected row. The body is what
 * the ratio modal builds — {strategy_ids, cos_ratio, cos_ratio_info: {cos_ratio_type, cos_ratio, ladder_cos_ratio}}: type 1 (固定佣金) with
 * ladder_cos_ratio 0, or type 3 (双佣金: 日常佣金 cos_ratio and 投放期佣金率 ladder_cos_ratio; `adCosRatio` is that second value).
 */
export const editAllRequest = (strategyIds, cosRatio, adCosRatio = null) => postJson(PATHS.editAll, {
    strategy_ids: strategyIds, cos_ratio: cosRatio,
    cos_ratio_info: { cos_ratio_type: adCosRatio === null ? 1 : 3, cos_ratio: cosRatio, ladder_cos_ratio: adCosRatio === null ? 0 : adCosRatio },
});
/** BatchPromotionClose (1598_ba00bc86b5.js @336082 and @346739): {promotion_ids: [ids]}. */
export const closeRequest = (promotionIds) => postJson(PATHS.batchClose, { promotion_ids: promotionIds });
/** BatchPromotionOpen (1598_ba00bc86b5.js @252348): {promotion_ids: [ids]}. */
export const openRequest = (promotionIds) => postJson(PATHS.batchOpen, { promotion_ids: promotionIds });
/** PromotionOpen, the row's "开启" (1598_ba00bc86b5.js @334273): {promotion_id: id} — one promotion. */
export const openOneRequest = (promotionId) => postJson(PATHS.open, { promotion_id: promotionId });
/** PromotionRecover (1598_ba00bc86b5.js @340122): {promotion_id: id} — one promotion, there is no batch form. */
export const recoverRequest = (promotionId) => postJson(PATHS.recover, { promotion_id: promotionId });
/** PromotionDel, the row's "删除" (1598_ba00bc86b5.js @333890): {promotion_id: id} — one promotion. */
export const deleteRequest = (promotionId) => postJson(PATHS.del, { promotion_id: promotionId });
/** BatchPromotionDel, "批量删除" (1598_ba00bc86b5.js @346051): {promotion_ids: [ids]}. */
export const batchDeleteRequest = (promotionIds) => postJson(PATHS.batchDel, { promotion_ids: promotionIds });
/**
 * StrategyPromotionCreate on the 未推广商品 tab (1598_ba00bc86b5.js @256509): {product_ids: "a,b,c", filter_tag: ""}. The page sets filter_tag to
 * "buyin_weituiguang_dacu" only in its 大促 mode, and adds `source` when its URL carries promotionSource (a number) or, embedded in 抖店's main frame
 * (the host flag Gj: platform=doudian / an fxg.jinritemai page), source DoudianMainFrame. A top-level 百应 tab without promotionSource sends none of these,
 * and neither does this: the body is the two keys. (Whether the shop's tab runs embedded shows in a capture of the page's own request.)
 */
export const promotionCreateRequest = (productIds) => postJson(PATHS.promotionCreate, { product_ids: productIds.join(','), filter_tag: '' });
/**
 * StrategyCreate, the public (all-creator) fixed commission of products that have none — the body the full CREATE PAGE's submit builds (481_ab448a41d8.js
 * @221697, builder `eU`, with the all-creator branch at @222777): is_check_swap first, then product_ids, all_kol_strategy { is_create, cos_ratio [n per product],
 * cos_ratio_info [{ cos_ratio, ladder_cos_ratio 0, cos_ratio_type 1, ad_requirement [] } per product] }, no directed and no circle strategy. The arrays run in the
 * order of product_ids (one value for all is the page's "same" branch, one per product its "different" branch: the same shape). `strategy_source` is added
 * by the page only when its URL carries strategySource (a number); a top-level tab does not, and this does not. NOT the body of the 建议优化 / 风险达人佣金 popup (its builders h and v set
 * is_support_edit true inside all_kol_strategy and add no ad_requirement of their own, 4318_d53e11fdac.js @260900) or of the batch double-commission dialog (use-batchSetDobuleRate, 1598 @313829: cos_ratio_type 3, ad_requirement [], is_support_edit true) — other flows of the same endpoint.
 * What the double-commission dialog does to a product that already has a strategy is not known, so this tool has no double-commission create (a capture of that dialog's request, and a read of the product's strategies before and after a real one, would settle it).
 * `items` is [{ productId, cosRatio }].
 */
export const strategyCreateRequest = (items) => postJson(PATHS.strategyCreate, {
    is_check_swap: true,
    product_ids: items.map((x) => x.productId).join(','),
    all_kol_strategy: {
        is_create: true, cos_ratio: items.map((x) => x.cosRatio),
        cos_ratio_info: items.map((x) => ({ cos_ratio: x.cosRatio, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] })),
    },
    orient_kol_strategy: [], condition_circle_strategy: [],
});
/**
 * `qs.stringify` as the page's own axios helper applies it to a form body (the page's module 221216 is the `qs` library, its default format RFC 3986, no key sorting): pairs in the
 * object's order, `undefined` skipped, null as `key=`, every UTF-8 byte percent-encoded (upper-case hex) except A-Z a-z 0-9 - . _ ~ . Values are texts (or null / undefined).
 */
export function qsStringify(obj) {
    const enc = (v) => encodeURIComponent(String(v)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return Object.entries(obj).filter(([, v]) => v !== undefined).map(([k, v]) => `${enc(k)}=${v === null ? '' : enc(v)}`).join('&');
}
/**
 * The row's "编辑商品亮点" modal (a product's selling point: a text of at most 100 characters and a Douyin video link, both shown to creators): the page's helper `save_api_promotion_productHighlights`
 * — POST /api/promotion/productHighlights, an axios POST whose body is `qs.stringify({ promotion_id, product_highlights, media_product_highlights })` (both texts trimmed) and whose
 * content type is the axios default for a string, application/x-www-form-urlencoded (not confirmed on the wire). `promotionId` is the row's promotion_id.
 */
export const highlightsRequest = (promotionId, text, video) => buildRequest({
    site: SITE, path: PATHS.highlights, method: 'POST', bodyType: 'form', headers: [['Content-Type', 'application/x-www-form-urlencoded']],
    body: qsStringify({ promotion_id: promotionId, product_highlights: text, media_product_highlights: video }),
});
/** OperateAutoLaunchConf with operate 2, the "关闭" of the 自动推广 hover (1598_ba00bc86b5.js @161664): {operate: 2}. */
export const autoLaunchOffRequest = () => postJson(PATHS.autoLaunch, { operate: 2 });
/** OperateAutoRecoverConf, the 清退商品自动恢复 switch (5136_a603eb6d8a.js @159035): {enabled: true|false}. */
export const autoRecoverRequest = (enabled) => postJson(PATHS.autoRecover, { enabled });
/**
 * StrategyClose, the strategy drawer's "关闭" of a row and "批量关闭" of a selection (1598_ba00bc86b5.js @419959): {strategy_ids} where the page's handler builds the value as
 * `Array.isArray(i)?i.join(","):i.strategy_id` — a TEXT of the strategy ids joined with commas (one id for a row), not a list.
 */
export const strategyCloseRequest = (strategyIds) => postJson(PATHS.strategyClose, { strategy_ids: strategyIds.join(',') });
/** StrategyRecover, the strategy drawer's "恢复推广" (1598_ba00bc86b5.js @420237): {strategy_id: id} — one strategy, the drawer has no batch form for it. */
export const strategyRecoverRequest = (strategyId) => postJson(PATHS.strategyRecover, { strategy_id: strategyId });
/** StrategyDel, the strategy drawer's "删除" of a row and "批量删除" of a selection (1598_ba00bc86b5.js @421426): {strategy_ids} — the same comma-joined text as the close. */
export const strategyDeleteRequest = (strategyIds) => postJson(PATHS.strategyDel, { strategy_ids: strategyIds.join(',') });
/**
 * OperateRiskKol, the 可屏蔽破价 / 低内容质量达人 setting of promoted products — a GET that CHANGES STATE, as the page's generated client defines it (`method: GET`, its query
 * built from the request object by the client's own query builder, smallShop_14614dd942.js @3402822). The query is what the two switches of the 推广管理 table build:
 * one product (the row's switch, builder `c`): { product_id, promotion_id, open_status }; several (批量屏蔽, at most 20, builder `u`): { product_id: 0, promotion_id: 0,
 * open_status, operate_list_str: JSON text of [{ product_id, promotion_id }] } (4318_d53e11fdac.js @87630). `scope` is the page's enum: 1 仅破价风险达人, 2 不屏蔽任何达人,
 * 3 仅低内容质量达人, 4 破价风险达人+低内容质量达人 (4318_d53e11fdac.js @84924). `items` is [{ productId, promotionId }]. No body, no header: a GET.
 */
export const riskScopeRequest = (items, scope) => buildRequest({
    site: SITE, path: PATHS.riskScope, method: 'GET',
    query: items.length === 1
        ? { product_id: items[0].productId, promotion_id: items[0].promotionId, open_status: String(scope) }
        : { product_id: '0', promotion_id: '0', open_status: String(scope), operate_list_str: JSON.stringify(items.map((x) => ({ product_id: x.productId, promotion_id: x.promotionId }))) },
});

/**
 * StrategyEdit of the strategy drawer's "修改佣金率" (1598_ba00bc86b5.js @437642, the modal's handleSure): ONE strategy —
 * { strategy_id, is_check_swap: true, cos_ratio: N, cos_ratio_info: { cos_ratio: N, ladder_cos_ratio, cos_ratio_type } } in that key order. The modal's own form gives the type (1 固定佣金,
 * 3 投广双佣金: the second value is its `ladder_cos_ratio`; for a fixed commission the page sends `e.ladder_cos_ratio ?? 0`, where the modal sets the value undefined unless the
 * type is 3, so 0). `adCosRatio` null is a fixed commission. The main table's row edit builds the same body with `is_check_swap` first (1598 @329213); the drawer's order is the one used.
 */
export const strategyEditRequest = (strategyId, cosRatio, adCosRatio = null) => postJson(PATHS.strategyEdit, {
    strategy_id: strategyId, is_check_swap: true, cos_ratio: cosRatio,
    cos_ratio_info: { cos_ratio: cosRatio, ladder_cos_ratio: adCosRatio === null ? 0 : adCosRatio, cos_ratio_type: adCosRatio === null ? 1 : 3 },
});
/**
 * BatchEditStrategyCosRatio, the submit of the 批量佣金 drawer for strategies under the minimum-commission threshold (4318_d53e11fdac.js @200600 .. @205000, `eZ`):
 * { edit_strategy_cos_ratio_input: [{ strategy_id, product_id, cos_ratio_info: { cos_ratio, ladder_cos_ratio, cos_ratio_type } }] }, one entry per SELECTED strategy in the order of
 * the drawer's list (the page walks the form's values, which it built from the list rows). Every entry carries its OWN commission. `product_id` is the row's product_info.product_id as
 * text. The values are what the form holds: cos_ratio_type 1 or 3 as chosen, cos_ratio a number, ladder_cos_ratio the second value of a double commission — and, for a fixed one, what the
 * row carried (the form's field keeps it; a row without one has none and JSON drops the key). `items` is [{ strategyId, productId, cosRatio, ladderCosRatio (number | undefined), cosRatioType }].
 */
export const lowCosBatchRequest = (items) => postJson(PATHS.lowCosBatchEdit, {
    edit_strategy_cos_ratio_input: items.map((x) => ({
        strategy_id: x.strategyId, product_id: x.productId,
        cos_ratio_info: { cos_ratio: x.cosRatio, ladder_cos_ratio: x.ladderCosRatio, cos_ratio_type: x.cosRatioType },
    })),
});

// ---------------------------------------------------------------------------------------------------------------------
// --out: checked BEFORE anything is made, so that a write is never sent for a result that cannot be saved

/**
 * The --out file of a write command must be writable: its directory exists, is a directory and can be written to, and the path is not itself a
 * directory. cli.mjs's emit no longer loses a result whose --out file cannot be written after the send (it prints the result to stdout instead and says so),
 * but the file the operator named is still known to be good BEFORE anything is sent: a usage error (exit 2), before any transport exists. Nothing is
 * created or touched.
 */
export function checkOut(opts) {
    if (opts.out === undefined) return;
    if (typeof opts.out !== 'string' || opts.out.trim() === '') throw usageError('--out needs a file path');
    const file = path.resolve(opts.out);
    const dir = path.dirname(file);
    let stat = null;
    try { stat = fs.statSync(dir); } catch { /* handled below */ }
    if (stat === null || !stat.isDirectory()) throw usageError(`--out ${opts.out}: the directory ${dir} does not exist; a write is not sent when its result cannot be saved`);
    let existing = null;
    try { existing = fs.statSync(file); } catch { /* a new file is fine */ }
    if (existing !== null && !existing.isFile()) throw usageError(`--out ${opts.out} is not a regular file`);
    try { fs.accessSync(existing === null ? dir : file, fs.constants.W_OK); } catch { throw usageError(`--out ${opts.out} cannot be written; a write is not sent when its result cannot be saved`); }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading the state of the targets

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isDigits = (v) => typeof v === 'string' && /^\d{1,32}$/.test(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const firstText = (...values) => values.find((v) => typeof v === 'string' && v.trim() !== '') ?? '';

/**
 * What a write needs from one table row, checked strictly: a part every captured row carries is REQUIRED (a missing or retyped one is
 * SCHEMA_MISMATCH, never a null), a part the captures show absent on some rows is null when absent and must have its type when present.
 * The three ids must be texts of digits (a JSON number above 2^53 has lost digits already and cannot name a promotion).
 */
export function stateOf(row, i, what) {
    // A part the captures show absent on some rows is null when it is absent; when it is there it must have the type it was seen with, and a null
    // is a changed answer, not "absent". An empty text stands for "none" only where a row may have none (the page sends `strategy_id || ""`).
    const idOf = (key, required) => {
        const v = row[key];
        if (v === undefined && !required) return null;
        if (v === '' && !required) return null;
        if (!isDigits(v)) throw mismatch(what, `row ${i} has "${key}" as ${kindOf(v)}, not a text of digits`);
        return v;
    };
    const flag = (obj, key, path) => {
        const v = obj[key];
        if (v === undefined) return null;
        if (typeof v !== 'boolean') throw mismatch(what, `row ${i} has "${path}" as ${kindOf(v)}, not true or false`);
        return v;
    };
    const whole = (obj, key, path, required) => {
        const v = obj[key];
        if (v === undefined && !required) return null;
        if (!Number.isInteger(v)) throw mismatch(what, `row ${i} has "${path}" as ${kindOf(v)}, not a whole number`);
        return v;
    };
    // Parts no capture has ever shown (a lock, a remove_reason, a double commission's second value): the page reads them by truthiness, so null
    // counts as absent; a present value still needs its type.
    const seenNever = (obj, key, path, isType, want) => {
        const v = obj[key];
        if (v === undefined || v === null) return null;
        if (!isType(v)) throw mismatch(what, `row ${i} has "${path}" as ${kindOf(v)}, not ${want}`);
        return v;
    };
    if (typeof row.cos_ratio !== 'number' || !Number.isFinite(row.cos_ratio)) throw mismatch(what, `row ${i} has "cos_ratio" as ${kindOf(row.cos_ratio)}, not a number`);
    const cosInfo = row.cos_info; // an object: deliveredPage's row contract has checked that
    if (typeof cosInfo.exist_ladder_cos !== 'boolean') throw mismatch(what, `row ${i} has "cos_info.exist_ladder_cos" as ${kindOf(cosInfo.exist_ladder_cos)}, not true or false`);
    const kolTypes = row.strategy_info.kol_type;
    const allId = row.strategy_info.all_strategy_id;
    if (allId !== undefined && allId !== '' && !isDigits(allId)) throw mismatch(what, `row ${i} has "strategy_info.all_strategy_id" as ${kindOf(allId)}, not a text of digits`);
    const strategyInfoId = allId === undefined || allId === '' ? null : allId;
    if (!kolTypes.every((k) => Number.isInteger(k))) throw mismatch(what, `row ${i} has "strategy_info.kol_type" with an element that is not a whole number`);
    let lockType = null;
    if (row.activity_lock_info !== undefined && row.activity_lock_info !== null) {
        if (!isObject(row.activity_lock_info)) throw mismatch(what, `row ${i} has "activity_lock_info" as ${kindOf(row.activity_lock_info)}, not an object`);
        lockType = seenNever(row.activity_lock_info, 'lock_type', 'activity_lock_info.lock_type', Number.isInteger, 'a whole number');
    }
    let canReopen = null;
    if (row.remove_reason !== undefined && row.remove_reason !== null) {
        if (!isObject(row.remove_reason)) throw mismatch(what, `row ${i} has "remove_reason" as ${kindOf(row.remove_reason)}, not an object`);
        canReopen = seenNever(row.remove_reason, 'can_re_open', 'remove_reason.can_re_open', (x) => typeof x === 'boolean', 'true or false');
    }
    // The double commission's second value (投放期佣金率): the page reads it as cos_info.cos_ratio_ad; no captured row carries it.
    const cosRatioAd = seenNever(cosInfo, 'cos_ratio_ad', 'cos_info.cos_ratio_ad', Number.isInteger, 'a whole number');
    // The row's low-commission minimum (the page rejects a lower commission while the shop is in its low-commission period): shown, never enforced here.
    const lowInfo = row.low_cos_limit_info;
    const lowCosLimit = isObject(lowInfo) && Number.isInteger(lowInfo.low_cos_limit) ? lowInfo.low_cos_limit : null;
    return {
        productId: idOf('product_id', true),
        promotionId: idOf('promotion_id', true),
        strategyId: idOf('strategy_id', false),
        allStrategyId: strategyInfoId,
        status: whole(row, 'status', 'status', true),
        cosRatio: row.cos_ratio,
        cosRatioAd,
        cosRatioType: whole(cosInfo, 'all_cos_ratio_type', 'cos_info.all_cos_ratio_type', false),
        existLadderCos: cosInfo.exist_ladder_cos,
        isNextDayClose: flag(row, 'is_next_day_close', 'is_next_day_close'),
        isOneDayClose: flag(row, 'is_one_day_close', 'is_one_day_close'),
        // The page reads these two as truthiness ("!!i.activity_info"): any value that is not absent / null counts.
        hasActivity: row.activity_info !== undefined && row.activity_info !== null,
        lockType,
        kolTypes,
        canReopen,
        lowCosLimit,
        // The 可屏蔽达人 setting (the page's enum 1 Price, 2 Close, 3 Content, 4 All; the column is required by the row contract, every captured row had 2). NOT checked here: a
        // value that is not a whole number or null is `openStatus` null with its kind kept, so that only the command that reads it (promotion-risk-shield) refuses it.
        // The row's product highlight (商品亮点): the text and the Douyin video link the 编辑商品亮点 modal opens with (`text_high_light`, `video_high_light`; both '' on every captured row).
        // Absent or null is "no highlight" (null here); a value of another type is kept as a kind so that only the command that writes it refuses the row.
        textHighlight: typeof row.text_high_light === 'string' ? row.text_high_light : null,
        videoHighlight: typeof row.video_high_light === 'string' ? row.video_high_light : null,
        highlightKinds: { text: row.text_high_light === undefined || row.text_high_light === null || typeof row.text_high_light === 'string' ? null : kindOf(row.text_high_light), video: row.video_high_light === undefined || row.video_high_light === null || typeof row.video_high_light === 'string' ? null : kindOf(row.video_high_light) },
        // A PENDING commission adjustment (the page's 最新调整…（待生效）, shown when `cos_info.edit_cos` or `edit_cos_ad` is truthy; every captured row has edit_cos ''): read leniently, by the
        // page's own truthiness, because it only ever adds a note or a refusal to a commission write.
        pendingCos: pendingMarker(cosInfo.edit_cos), pendingCosAd: pendingMarker(cosInfo.edit_cos_ad),
        openStatus: Number.isInteger(row.open_status) ? row.open_status : null,
        openStatusKind: row.open_status === undefined ? 'missing' : row.open_status === null ? 'null' : Number.isInteger(row.open_status) ? 'a whole number' : kindOf(row.open_status),
    };
}

/**
 * A pending-adjustment marker as the page reads it (by truthiness): null when it is absent, null, false, 0 or blank; the text when it is a non-blank text or a non-zero number; a
 * fixed phrase for any other truthy value (an object, true) — such a value still marks a pending adjustment, only its words cannot be shown.
 */
export function pendingMarker(v) {
    if (typeof v === 'string') return v.trim() === '' ? null : v;
    if (typeof v === 'number') return Number.isFinite(v) && v !== 0 ? String(v) : null;
    if (v === undefined || v === null || v === false) return null;
    return '(a value that is not text)';
}

const flagText = (v) => (v === null ? 'absent' : String(v));

/** The promotion state as one line, in the platform's own field names (what a preview prints, what an agreement's "from" quotes). */
export const stateText = (s) => `status=${s.status} is_next_day_close=${flagText(s.isNextDayClose)} is_one_day_close=${flagText(s.isOneDayClose)}`;

/** stateText read back: { status, nextDay, oneDay } ('true' | 'false' | 'absent'), or null for text that is not a state. */
export function parseStateText(text) {
    const m = /^status=(-?\d+) is_next_day_close=(true|false|absent) is_one_day_close=(true|false|absent)$/.exec(String(text));
    return m ? { status: Number(m[1]), nextDay: m[2], oneDay: m[3] } : null;
}

const statusWords = (status) => `status ${status}${nameOf(STATUS_NAMES, status) ? ` (${nameOf(STATUS_NAMES, status)})` : ''}`;
export { statusWords };

/**
 * ONE request: the main table (the page's own request, view `all`) narrowed by the target product ids — `product_info` is the page's search
 * box, page 1, 20 rows (50 when more than 20 ids are asked, as the page does). Every row is checked against the wave-1 row contract and
 * `stateOf`; rows of other products (a text search can match a title) are ignored. `total` must not be smaller than the rows read.
 * `complete` is true when the answer holds every row of its own total: only then does a target that has no row prove to be absent.
 * @returns {{ byProduct: Map<string, object[]>, answered: number, total: number, ignored: number, size: number, complete: boolean }}
 */
export async function readPromotionRows(t, ids, { what = '推广管理 商品状态' } = {}) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_TARGETS) throw new RangeError(`readPromotionRows takes 1 to ${MAX_TARGETS} product ids`);
    const size = ids.length > 20 ? 50 : 20;
    const request = buildRequest({ site: SITE, path: '/pc/api/promotion/getDeliveredProductList', query: VIEWS.all.query(1, size, ids.join(',')) });
    const { list, total } = deliveredPage(await readJson(t, SITE, request, { what }), what);
    checkCounted(list.length, total, what);
    // Every row has passed the row contract above; only the rows of the targets are read for what a write needs (the rest are counted, not used).
    const wanted = new Set(ids);
    const byProduct = new Map();
    // The row's `apply_sample_conf.match_sample` (the page's 样品规则 gate: every captured row carries it as true / false): kept as a separate map, read leniently — only a true / false
    // is kept, anything else is absent — so that no write that does not care for it can fail on it (the commands that print a warning for a false one read it from here).
    const matchSample = new Map();
    let ignored = 0;
    list.forEach((row, i) => {
        if (!isDigits(row.product_id)) throw mismatch(what, `row ${i} has "product_id" as ${kindOf(row.product_id)}, not a text of digits`);
        if (!wanted.has(row.product_id)) { ignored += 1; return; }
        const s = stateOf(row, i, what);
        const rows = byProduct.get(s.productId) ?? [];
        rows.push(s);
        byProduct.set(s.productId, rows);
        if (isObject(row.apply_sample_conf) && typeof row.apply_sample_conf.match_sample === 'boolean') matchSample.set(s.productId, row.apply_sample_conf.match_sample);
    });
    return { byProduct, answered: list.length, total, ignored, size, complete: list.length === total, matchSample };
}

// ---------------------------------------------------------------------------------------------------------------------
// The answers

/** The page's words for the strategy_type of a failed entry of StrategyCreate (smallShop StrategyType: AllKolStrategy 1, OrientKolStrategy 2, ConditionCircleStrategy 3). */
export const STRATEGY_TYPE_WORDS = Object.freeze({ 1: '全部达人', 2: '指定达人', 3: '条件圈选达人' });

/**
 * A reason text the platform sends as HTML (the create page's failure modal renders `pro_error_reason` with dangerouslySetInnerHTML), as plain text: tags removed (a line break
 * or a block end becomes a space), the entities &nbsp; &lt; &gt; &quot; &#39; &apos; and &amp; decoded (the last one last, so that "&amp;lt;" is "&lt;" and not "<"), runs of
 * white space made one space. Anything that is not a text is the empty text. Entities are decoded AFTER the tags are removed: an escaped "&lt;b&gt;" is text, not a tag.
 */
export function plainReason(value) {
    if (typeof value !== 'string') return '';
    return value
        .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ').trim();
}

const NON_EMPTY = (v) => v !== undefined && v !== null && v !== false && v !== 0 && v !== '' && !(Array.isArray(v) && v.length === 0)
    && !(isObject(v) && Object.keys(v).length === 0);
const FAILURE_KEY = /fail|error|err_|reason/i;

/** The answer kinds and, for each, the data keys this reading knows (any other failure-looking non-empty key is an anomaly). */
const ANSWER_KEYS = Object.freeze({
    edit_all: ['success_num'],
    batch_open: ['fail_data'],
    batch_close: [],
    recover: [],
    open: ['status', 'reason'],
    del: [],
    batch_del: [],
    promotion_create: ['succ_product_ids', 'error_result'],
    strategy_create: ['succ_product_count', 'succ_strategy_count', 'error_strategy'],
    auto_launch: [],
    auto_recover: ['enabled'],
    strategy_close: ['error_infos'],
    strategy_recover: [],
    strategy_del: ['error_infos'],
    risk_scope: ['is_success'],
    highlights: [],
    strategy_edit: [],
    low_cos_batch: [],
});

/**
 * What these endpoints answer, from the page's own reading of it (nothing else is known):
 *   edit_all          data.success_num — how many of the strategy_ids were changed. The answer names no failed id.
 *   batch_open        data.fail_data — a list of failures (an entry's shape is not known; one that carries the promotion_id is attributed).
 *   open              data.status: 0 opened, 1 a strategy has to be created first (the page sends the operator there), any other value is a
 *                     failure and data.reason its words.
 *   promotion_create  data.succ_product_ids — the products a promotion was created for; the page reads every product it does not list as abnormal
 *                     ("部分商品状态异常，无法创建策略"); data.error_result — failures, an entry with product_id and error_reason.
 *   strategy_create   data.succ_product_count and data.error_strategy — failures, an entry names its product_id. Without succ_product_count, an empty error_strategy LIST (the create page's own
 *                     success test) acknowledges every product, with succ_strategy_count — when there — held to the same arithmetic.
 *   auto_recover      the page takes data.enabled of the answer as the state; nothing is read from it here (the read-back decides).
 *   strategy_close, strategy_del  data.error_infos — the strategies of the request that FAILED: a non-empty list opens the page's "部分策略关闭/删除失败" dialog, whose
 *                     table shows each entry's strategy_type, cos_ratio, start_time / end_time and error_reason (`共成功…了 total − failed 条`), so an entry is one failed
 *                     strategy of the request. The dialog never shows a strategy id; an entry that carries one (strategy_id) is attributed to it, and when the request named ONE
 *                     strategy a single entry can only be about it. Several entries without ids cannot be attributed: every target is then unknown and the read-back decides.
 *   risk_scope        data.is_success — true when the change was applied; the page (single and batch) reports anything else as a failed update ("更新状态失败" / "批量更新状态失败")
 *                     and reads nothing per product, so the answer speaks for every product of the request at once: is_success false makes every target FAILED (the read-back can
 *                     contradict that), an answer without a true / false is an anomaly (every target unknown, the read-back decides).
 *   batch_close, recover, del, batch_del, auto_launch, strategy_recover, highlights: the page reads nothing from the answer (the highlight modal only toasts its success).
 *   strategy_edit     the drawer's edit modal reads nothing from the answer (it toasts by the size of the change and refreshes); the answer names no target, so a clean answer is
 *                     acknowledgement only and the read-back decides.
 *   low_cos_batch     the drawer reads the answer's `code` (0: toast "修改成功，可能需要几分钟时间处理和更新数据，请稍等"; else its `msg`) and nothing from `data`; the platform
 *                     processes it LATER, so a read-back right after may still show the old values (ACCEPTED_UNVERIFIED, not a failure).
 * Every answer must also have st 0 (the page's own success test). A failure-looking part this reading does not know makes the whole answer
 * an anomaly (every target INDETERMINATE); the read-back then decides, exactly as for an answer nobody could attribute.
 */
export function parseAnswer(kind, data, { expectedIds, idKind, endpointName, contract, knownNotices, envelope }) {
    if (!Object.hasOwn(ANSWER_KEYS, kind)) throw new RangeError(`unknown answer kind ${kind}`);
    const anomalies = [];
    if (!isObject(envelope)) anomalies.push('the answer envelope is missing');
    else if (envelope.st !== 0) anomalies.push(`the answer's st is ${JSON.stringify(envelope.st) ?? 'missing'}, not 0 (the page counts only st 0 as success)`);
    const known = ANSWER_KEYS[kind];
    for (const key of Object.keys(data ?? {})) {
        if (!known.includes(key) && FAILURE_KEY.test(key) && NON_EMPTY(data[key])) {
            anomalies.push(`the answer carries "${key}", which this command has no evidence how to read`);
        }
    }
    let normalized = {};
    const n = expectedIds.length;
    if (kind === 'edit_all') {
        const done = data?.success_num;
        if (!Number.isInteger(done) || done < 0) anomalies.push('data.success_num is missing or not a whole number, so how many strategies were changed is unknown');
        else if (done > n) anomalies.push(`data.success_num (${done}) is larger than the number of strategies asked (${n})`);
        else if (done < n) {
            normalized = {
                errorCount: n - done,
                errorDetails: Array.from({ length: n - done }, () => ({ msg: `${n - done} of the ${n} strategies were not changed and the answer does not say which` })),
            };
        }
    } else if (kind === 'batch_open') {
        const fails = data?.fail_data;
        if (fails !== undefined && fails !== null && !Array.isArray(fails)) anomalies.push('data.fail_data is present but is not a list');
        else if (Array.isArray(fails) && fails.length > 0) {
            normalized = {
                errorCount: fails.length,
                errorDetails: fails.map((f) => {
                    const id = isObject(f) && isDigits(f.promotion_id) ? f.promotion_id : undefined;
                    const said = isObject(f) ? [f.reason, f.msg, f.message].find((w) => typeof w === 'string' && w.trim() !== '') : typeof f === 'string' ? f : undefined;
                    return { ...(id !== undefined ? { [idKind]: id } : {}), msg: said ?? '' };
                }),
            };
        }
    } else if (kind === 'open') {
        const status = data?.status;
        if (n !== 1) anomalies.push('the single "open" form names one promotion; the run had more targets');
        else if (!Number.isInteger(status)) anomalies.push('data.status is missing or not a whole number, so whether the promotion was opened is unknown');
        else if (status !== 0) {
            const reason = firstText(data.reason);
            normalized = {
                errorCount: 1,
                errorDetails: [{
                    [idKind]: expectedIds[0],
                    msg: status === 1
                        ? `the platform did not open it: data.status 1 — a strategy has to be created first (the page sends the operator to the strategy page)${reason ? `: ${reason}` : ''}`
                        : `the platform did not open it: data.status ${status}${reason ? ` — ${reason}` : ''}`,
                }],
            };
        }
    } else if (kind === 'promotion_create') {
        const succ = data?.succ_product_ids;
        const errs = data?.error_result;
        const hasSucc = Array.isArray(succ);
        if (succ !== undefined && succ !== null && !hasSucc) anomalies.push('data.succ_product_ids is present but is not a list');
        if (errs !== undefined && errs !== null && !Array.isArray(errs)) anomalies.push('data.error_result is present but is not a list');
        const errorDetails = [];
        const named = new Set();
        for (const e of Array.isArray(errs) ? errs : []) {
            const id = isObject(e) && isDigits(e.product_id) ? e.product_id : undefined;
            if (id !== undefined) named.add(id);
            errorDetails.push({ ...(id !== undefined ? { [idKind]: id } : {}), msg: isObject(e) ? firstText(e.error_reason, e.msg, e.message, e.reason) : typeof e === 'string' ? e : '' });
        }
        const list = [];
        if (hasSucc) {
            const listed = new Set();
            for (const id of succ) {
                if (isDigits(id)) { list.push({ [idKind]: id }); listed.add(id); } else anomalies.push('data.succ_product_ids has an element that is not a text of digits');
            }
            // What the page does with the list: every product it does not name was abnormal and got nothing.
            for (const id of expectedIds) {
                if (!listed.has(id) && !named.has(id)) errorDetails.push({ [idKind]: id, msg: 'not among data.succ_product_ids: the page reads that as an abnormal product for which nothing was created' });
            }
        } else if (errorDetails.length === 0) {
            anomalies.push('the answer carries neither data.succ_product_ids nor data.error_result, so what was created is unknown');
        }
        normalized = { ...(hasSucc ? { list } : {}), errorCount: errorDetails.length, errorDetails };
    } else if (kind === 'risk_scope') {
        const ok = data?.is_success;
        if (ok === false) {
            normalized = {
                errorCount: n,
                errorDetails: expectedIds.map((id) => ({ [idKind]: id, msg: 'the platform answered is_success false: the page reports that as a failed update (更新状态失败)' })),
            };
        } else if (ok !== true) {
            anomalies.push('data.is_success is missing or not true / false, so whether the change was applied is unknown');
        }
    } else if (kind === 'strategy_close' || kind === 'strategy_del') {
        const errs = data?.error_infos;
        if (errs !== undefined && errs !== null && !Array.isArray(errs)) anomalies.push('data.error_infos is present but is not a list');
        const entries = Array.isArray(errs) ? errs : [];
        const errorDetails = entries.map((e) => {
            const id = isObject(e) && isDigits(e.strategy_id) ? e.strategy_id : undefined;
            const said = isObject(e) ? firstText(e.error_reason, e.msg, e.message, e.reason) : typeof e === 'string' ? e : '';
            return { ...(id !== undefined ? { [idKind]: id } : {}), msg: said };
        });
        // ONE strategy asked and ONE entry back: by the page's own arithmetic (共成功 total − entries) that entry is a failure of the request's strategies, so of this one.
        if (n === 1 && errorDetails.length === 1 && errorDetails[0][idKind] === undefined) errorDetails[0][idKind] = expectedIds[0];
        normalized = { errorCount: errorDetails.length, errorDetails };
    } else if (kind === 'strategy_create') {
        const errs = data?.error_strategy;
        if (errs !== undefined && errs !== null && !Array.isArray(errs)) anomalies.push('data.error_strategy is present but is not a list');
        const errorDetails = [];
        const named = new Set();
        for (const e of Array.isArray(errs) ? errs : []) {
            const id = isObject(e) && isDigits(e.product_id) ? e.product_id : undefined;
            if (id !== undefined) named.add(id);
            // The create page's failure modal shows `pro_error_reason` (an HTML text, rendered with dangerouslySetInnerHTML) as THE reason and the entry's `strategy_type` as the kind of
            // strategy that failed (1 全部达人, 2 指定达人, other 按条件选达人): the reason is read with its tags stripped and its entities decoded, and the kind is kept in the text.
            // CITE 481_ab448a41d8.js @204429 dataIndex:"pro_error_reason",render:(e,i)=>{var t;return(0,o.jsx)("div",{className:v.Z.error_wrapper,children:(0,o.jsx)("div",{dangerouslySetInnerHTML
            // CITE 481_ab448a41d8.js @203618 dataIndex:"strategy_type",render:e=>1===e?"\u5168\u90E8\u8FBE\u4EBA":2===e?"\u6307\u5B9A\u8FBE\u4EBA":"\u6309\u6761\u4EF6\u9009\u8FBE\u4EBA"
            const said = isObject(e) ? firstText(plainReason(e.pro_error_reason), e.error_msg, e.msg, e.message, e.error_reason, e.reason) : typeof e === 'string' ? e : '';
            const kind = isObject(e) && Number.isInteger(e.strategy_type) ? `(strategy_type ${e.strategy_type}${Object.hasOwn(STRATEGY_TYPE_WORDS, e.strategy_type) ? `: ${STRATEGY_TYPE_WORDS[e.strategy_type]}` : ''})` : '';
            errorDetails.push({ ...(id !== undefined ? { [idKind]: id } : {}), msg: [said, kind].filter((x) => x !== '').join(' ') });
        }
        // How many products got a strategy: data.succ_product_count, which the two popups of this endpoint read. The CREATE PAGE's own submit — the page this command's body comes from —
        // does not read it: it counts an answer as a success when error_strategy is an empty LIST, and reads data.succ_strategy_count (strategies, not products) only to report. So an
        // answer WITHOUT succ_product_count whose error_strategy is an empty list is read the way the create page reads it (nothing failed: every product is acknowledged, and its
        // succ_strategy_count, when it has one, is held to the same arithmetic as the products count); a present succ_product_count always decides, and anything less than that
        // (no list, a list with entries and no count) stays unreadable.
        // CITE 481_ab448a41d8.js @227477 ez(!0),"move"===H&&(d.is_check_swap=!0),Z.buyin_plan_api_serviceClient.StrategyCreate(d).then((e=(0,o._)(function*(e){var i,t;if((null==e?void 0:null===(t=e.data)||void 0===t?void 0:null===(i=t.error_strategy)||void 0===i?void 0:i.length)===0){var o,n,d,{feelgood:a}=null===(o=window.Garfish)||void 0===o?void 0:o.getGlobalObject();
        let count = data?.succ_product_count;
        let word = 'data.succ_product_count';
        if ((count === undefined || count === null) && Array.isArray(errs) && errs.length === 0) {
            const strategies = data?.succ_strategy_count;
            if (strategies === undefined || strategies === null) { count = n; word = 'the empty data.error_strategy'; } else { count = strategies; word = 'data.succ_strategy_count'; }
        }
        if (!Number.isInteger(count) || count < 0) anomalies.push(`${word} is missing or not a whole number, so how many products got a strategy is unknown`);
        else if (count > n) anomalies.push(`${word} (${count}) is larger than the number of products asked (${n})`);
        else {
            const failing = n - count;
            if (failing < named.size) anomalies.push(`data.error_strategy names ${named.size} product(s), but only ${failing} did not succeed by ${word}`);
            else for (let k = named.size; k < failing; k += 1) errorDetails.push({ msg: `${failing} of the ${n} products got no strategy and the answer does not say which` });
        }
        normalized = { errorCount: errorDetails.length, errorDetails };
    }
    const parsed = parseWriteResponse(normalized, { expectedIds, idKind, endpointName, contract, knownNotices, envelope: null });
    parsed.anomalies.push(...anomalies);
    parsed.trustworthy = parsed.anomalies.length === 0 && !parsed.hasUnattributedError;
    return parsed;
}

// ---------------------------------------------------------------------------------------------------------------------
// Targets: usage checks that run before anything is made

/**
 * The targets of a run as [{ id, to, from }] — product ids given with --id (and --to / --from where the command has them) or read from
 * --agreement. Nothing is opened here: this is the usage check that comes first.
 */
export function readTargetInput(opts, { max = MAX_TARGETS, hasValue = false, extraOptions = [] } = {}) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined || extraOptions.some((name) => opts[name] !== undefined)) {
            throw usageError('give --agreement, or --id (with --to / --from), not both');
        }
        return readAgreement(opts.agreement, { max }).map(({ id, to, from }) => ({ id, to, from }));
    }
    if (opts.id === undefined) throw usageError('--id (product ids, as "buyin delivered-products" prints them) or --agreement is required');
    if (hasValue && opts.to === undefined) throw usageError('--to is required');
    const ids = parseIdList(opts.id, { name: 'id', max });
    return ids.map((id) => ({ id, to: opts.to ?? null, from: opts.from ?? null }));
}

/**
 * The targets of a command that changes a STATE (close, open, recover, delete, create): product ids from --id, or from an agreement whose "to" is
 * the command's word (`word`) and whose optional "from" is the state text a preview printed (stateText) — the approved baseline of that target.
 * `noFrom`: the command has no current value to approve (a create): a "from" in the agreement is refused.
 */
export function readStateTargets(opts, { word, max = MAX_TARGETS, noFrom = false }) {
    const given = readTargetInput(opts, { max });
    return given.map((x) => {
        if (opts.agreement !== undefined) {
            if (x.to !== word) throw usageError(`target ${x.id}: "to" must be "${word}" for this command (it changes a state, not a value)`);
            if (noFrom && x.from !== null) throw usageError(`target ${x.id}: this command creates something, so there is no current value to approve: leave "from" out`);
            if (x.from !== null && (typeof x.from !== 'string' || parseStateText(x.from) === null)) {
                throw usageError(`target ${x.id}: "from" must be the state text a preview printed, like "status=2 is_next_day_close=false is_one_day_close=false"`);
            }
        }
        return { id: x.id, to: word, from: x.from ?? null };
    });
}

/**
 * The words behind the bound a commission is held to, per flow. The edit modals (BatchEditAllCos, "批量调整固定佣金" / "批量调整双佣金") check a whole number from
 * 1 to 50 themselves (1598_ba00bc86b5.js @135231 and @142799) — that is the page's own check there. The CREATE flow does not: its form checks a whole number
 * ("佣金率需为整数") against the product's own range (allKolCosLimit with the product ids → cos_ratio_limit[<id>].{lower_limit, upper_limit}) and falls back to 0-50
 * only while that answer is empty (4318_d53e11fdac.js @132608 and @146605). This tool does not read the per-product range (that request has never been captured),
 * so for a create it holds every value to 1-50 as ITS OWN bound and says so; the platform decides the rest.
 */
export const COMMISSION_BASIS = Object.freeze({
    edit: '(the page\'s own check: 佣金率必须为整数, 佣金率范围1%-50%)',
    /** The strategy drawer's single-edit modal takes its range from the product's own limits (allKolCosLimit: lower_limit .. upper_limit, 100 when it has none), which this tool does not read. */
    strategy: '(this tool\'s bound: the batch modals\' own check, 佣金率范围1%-50%; the drawer\'s single-edit modal takes its range from the product\'s own limits, allKolCosLimit, which is not read here; the platform decides)',
    create: '(this tool\'s bound for a create: the create form\'s fallback range when it has no per-product range, and what "buyin promotion-cos-ratio" accepts later; the '
        + 'per-product range (allKolCosLimit with the product ids) is not read here; the platform decides)',
});

/** A commission as a promotion write takes it: a whole number from 1 to 50; `basis` says whose bound that is (COMMISSION_BASIS.edit unless the caller says otherwise). */
export function commissionOf(v, where, { basis = COMMISSION_BASIS.edit } = {}) {
    const text = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : '') : typeof v === 'string' ? v.trim() : '';
    if (!/^\d{1,3}$/.test(text) || (text.length > 1 && text.startsWith('0'))) {
        throw usageError(`${where}: the commission must be a whole number from 1 to 50 ${basis}`);
    }
    const n = Number(text);
    if (n < 1 || n > 50) throw usageError(`${where}: the commission must be a whole number from 1 to 50 ${basis}`);
    return n;
}

/** A commission value is a whole number from 1 to 50 (the page's own check for its edit modals). */
export const commissionInRange = (n) => Number.isInteger(n) && n >= 1 && n <= 50;

/** "25" or "25/30" (daily/second value) as { daily, ad }; the values are the page's 1-50 whole numbers, `ad` is null for a fixed commission. */
export function parseCommissionValue(to, adTo, where, { basis = COMMISSION_BASIS.edit } = {}) {
    const text = typeof to === 'number' ? String(to) : String(to ?? '').trim();
    const pair = /^(\d{1,3})\s*\/\s*(\d{1,3})$/.exec(text);
    if (pair) {
        if (adTo !== undefined) throw usageError(`${where}: give the second value once — as "N/M" or with --ad-to, not both`);
        return { daily: commissionOf(pair[1], where, { basis }), ad: commissionOf(pair[2], `${where} (second value)`, { basis }) };
    }
    return { daily: commissionOf(to, where, { basis }), ad: adTo === undefined ? null : commissionOf(adTo, `${where} (--ad-to)`, { basis }) };
}

/** The approved current commission, as the text a read shows: "22", or "22/28" for a double one (whole numbers, 0 or more); null for none. */
export function approvedCommission(v, where) {
    if (v === null || v === undefined) return null;
    const text = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : '') : typeof v === 'string' ? v.trim() : '';
    const m = /^(0|[1-9]\d{0,3})(?:\s*\/\s*(0|[1-9]\d{0,3}))?$/.exec(text);
    if (!m) throw usageError(`${where}: "from" must be the current commission as a whole number (0 or more), or "N/M" for a double commission`);
    return m[2] === undefined ? String(Number(m[1])) : `${Number(m[1])}/${Number(m[2])}`;
}

/** A parsed commission as text: "25", or "25/30" (daily/second value). */
export const commissionValueText = ({ daily, ad }) => (ad === null ? String(daily) : `${daily}/${ad}`);

/** Every target's requested value must be one value (one request sets one value): the message says how the targets split. Returns that value. */
export function oneCommissionValue(targets) {
    const groups = new Map();
    for (const x of targets) groups.set(commissionValueText(x.to), [...(groups.get(commissionValueText(x.to)) ?? []), x.id]);
    if (groups.size > 1) {
        const parts = [...groups].map(([v, ids]) => `${v} for ${ids.length} target${ids.length === 1 ? '' : 's'}`).join(', ');
        throw usageError(`the targets ask for ${groups.size} different commissions (${parts}): one run sends one request that sets one value, so run it once per value`);
    }
    return targets[0].to;
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

/**
 * One promotion write, end to end: the target rows read in one request, a plan per target, one more read right before the send (a target whose
 * state moved or is no longer offered the action is refused), ONE send, the read-back. `spec` says what the command changes:
 *   command, endpointName, answerKey (the key an answer's failure entries carry: 'promotion_id' | 'strategy_id' | 'product_id'),
 *   answer(count) → 'edit_all' | 'batch_open' | 'open' | … (which reading of the answer applies to a request that names `count` targets),
 *   maxTargets, restorable, targets [{id, to, from}],
 *   allowAbsent — a target may have no row (a create): evaluate(null, …) says what that is — but ONLY when the answer is complete (a partial answer proves no
 *     absence: the target is then not located and nothing is sent for it, in the first read and in the read just before the send),
 *   platformId(state, target) → the id the body carries for this row (null when the row has none),
 *   evaluate(state, target, { complete }) → { current, desired, matches?, noChange, blocked: string[], previewDetail, watched? },
 *   readValue(state) → the field this write changes (never called with null), watchFields, expectFields?, request(platformIds, acceptedPlans) → the built request,
 *   extra?(read, run, observed) → more fields for the result (`run` is what runWritePlan returned: items, restore, …; `observed` is what the read-back read, Map(productId → state | null), or null
 *     when nothing was read back).
 * The command's own module keeps its usage checks, its help and the citation of the code its `evaluate` and `request` follow.
 * A read-back that finds NO row is a value only when the answer was complete (see readPromotionRows): then the row is observed as absent (null).
 */
/** The pauses between the re-reads of rows that do not show a change yet, for a command that says when its change shows (`spec.settled`). */
export const PROMOTION_READ_BACK_WAITS_MS = Object.freeze([3000, 6000, 10000, 15000]);

export async function runPromotionWrite(spec, opts, ctx) {
    checkOut(opts);
    const t = await makeWriteTransport(SITE, opts, ctx); // the page transport: a write never obeys DY_TRANSPORT and --transport http is refused here
    try {
        identityAdvice(opts, ctx, t);
        const ids = spec.targets.map((x) => x.id);
        const targetOf = new Map(spec.targets.map((x) => [x.id, x]));
        const read = await readPromotionRows(t, ids);
        const platformOf = new Map();
        // ONE re-read just before the send, shared by the conflict checks and the pre-send check.
        let fresh = null;
        const freshRead = () => { fresh ??= readPromotionRows(t, ids); return fresh; };
        /** Why a partial answer proves nothing: what it holds against what it says it has. */
        const partialWhy = (answer) => `the answer holds ${answer.answered} of its ${answer.total} rows${answer.ignored > 0 ? ` (${answer.ignored} of other products)` : ''}: `
            + 'the product_info filter may not have been applied, and this tool reads no further pages, so a missing row proves nothing';
        /** The state a target reads as in `answer`: { state } (null for a PROVEN absence a create accepts) or { why } when it cannot be told. */
        const resolve = (answer, id) => {
            const rows = answer.byProduct.get(id) ?? [];
            if (rows.length > 1) return { why: `${rows.length} rows carry product ${id}: which promotion is meant cannot be told` };
            if (rows.length === 1) return { state: rows[0] };
            // A create takes "no row" as "no promotion yet" only when the answer holds every row of its own total. On a partial answer the product may have a promotion
            // beyond the rows read, and what promotionCreate does to a product that has one is not known: the create is not sent (nothing shows the platform refuses it).
            if (spec.allowAbsent) return answer.complete ? { state: null } : { why: `no row for product ${id} on a partial answer — ${partialWhy(answer)}` };
            return { why: `no row for product ${id}` };
        };
        const recheck = (id) => async () => {
            const again = await freshRead();
            const r = resolve(again, id);
            if (r.why) return { value: null, conflictDetail: `the target could not be re-read just before the write (${r.why}); nothing was sent` };
            const e = spec.evaluate(r.state, targetOf.get(id), { complete: again.complete });
            if (!e.noChange && e.blocked.length > 0) return { value: null, conflictDetail: `just before the write the target is no longer offered this action: ${e.blocked.join('; ')}; nothing was sent` };
            return { value: e.current };
        };
        const lookupNote = read.total > ids.length || read.ignored > 0
            ? `the answer reports a total of ${read.total} and ${read.ignored} row(s) of other products for ${ids.length} product id(s) asked: the product_info filter may not have been applied, and this tool reads no further pages`
            : null;
        const plans = spec.targets.map((target) => {
            const rows = read.byProduct.get(target.id) ?? [];
            const approvedCurrent = target.from === null || target.from === undefined ? undefined : String(target.from);
            if (rows.length === 0 && !spec.allowAbsent) {
                return { id: target.id, current: null, desired: null, located: false, previewDetail: `no row for product ${target.id} in the answer${lookupNote ? `; ${lookupNote}` : ''}`, approvedCurrent };
            }
            if (rows.length === 0 && !read.complete) {
                // a create, and the answer is partial: whether the product already has a promotion cannot be told, so it is not located — nothing is sent for it
                return {
                    id: target.id, current: null, desired: null, located: false, approvedCurrent,
                    previewDetail: `whether product ${target.id} already has a promotion cannot be told: ${partialWhy(read)}; nothing is sent for it (check it with "buyin delivered-products --product ${target.id}")`,
                };
            }
            if (rows.length > 1) {
                return { id: target.id, current: null, desired: null, blocked: [`${rows.length} rows carry product ${target.id}: which promotion is meant cannot be told`], approvedCurrent };
            }
            const state = rows.length === 1 ? rows[0] : null;
            const e = spec.evaluate(state, target, { complete: read.complete });
            const platformId = spec.platformId(state, target);
            if (platformId !== null) platformOf.set(target.id, platformId);
            return {
                id: target.id, current: e.current, desired: e.desired, ...(e.matches ? { matches: e.matches } : {}), noChange: e.noChange, blocked: e.blocked,
                previewDetail: e.previewDetail, approvedCurrent, conflictCheck: recheck(target.id), ...(e.watched ? { watched: e.watched } : {}),
            };
        });
        // Two targets that resolve to the same platform id (one body entry for both): which of them an answer speaks for cannot be told.
        const owners = new Map();
        for (const [id, pid] of platformOf) owners.set(pid, [...(owners.get(pid) ?? []), id]);
        for (const who of owners.values()) {
            if (who.length < 2) continue;
            for (const plan of plans) {
                if (!who.includes(plan.id)) continue;
                const why = `${who.length} targets resolve to the same platform id: the request would name it once and its answer cannot be told apart`;
                plan.blocked = [...(plan.blocked ?? []), why];
                plan.previewDetail = `blocked — ${why}; nothing is sent for it (${plan.previewDetail})`;
            }
        }
        const requestOf = (accepted) => spec.request(accepted.map((p) => platformOf.get(p.id)), accepted);
        let observedAfter = null; // what the read-back read: Map(productId → state | null)
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: 'product_id', endpointName: spec.endpointName, attempts: () => writeAttempts(t),
            platformIdOf: (id) => platformOf.get(id) ?? id, maxTargets: spec.maxTargets, restorable: spec.restorable,
            readValue: (s) => (s === null ? null : spec.readValue(s)), watchFields: spec.watchFields, expectFields: spec.expectFields ?? [],
            describeRequest: (accepted) => {
                const r = requestOf(accepted);
                const url = new URL(r.url);
                // A write is a POST with a JSON body — except the risk-creator scope, a GET whose QUERY is the request: shown as `query`, never as an empty body.
                const body = r.body === null || r.body === undefined ? undefined : r.bodyType === 'form' ? Object.fromEntries(new URLSearchParams(r.body)) : JSON.parse(r.body);
                return { method: r.method, path: url.pathname, ...(url.search !== '' ? { query: Object.fromEntries(url.searchParams) } : {}), ...(body !== undefined ? { body } : {}) };
            },
            preSendCheck: async (accepted) => {
                const again = await freshRead();
                const refusals = new Map();
                for (const p of accepted) {
                    const r = resolve(again, p.id);
                    if (r.why) { refusals.set(p.id, `the target could not be re-read just before the write (${r.why}); nothing was sent`); continue; }
                    const e = spec.evaluate(r.state, targetOf.get(p.id), { complete: again.complete });
                    if (e.blocked.length > 0) refusals.set(p.id, `just before the write the target is no longer offered this action: ${e.blocked.join('; ')}; nothing was sent`);
                    else if (String(e.current) !== String(p.current)) refusals.set(p.id, `the target moved between the first read and the write (was ${String(p.current)}, now ${String(e.current)}); nothing was sent`);
                }
                return refusals.size > 0 ? { perTarget: refusals } : null;
            },
            send: (accepted) => sendWrite(t, SITE, requestOf(accepted)),
            parse: (data, o) => parseAnswer(spec.answer(o.expectedIds.length), data, { ...o, idKind: spec.answerKey }),
            verify: async (asked) => {
                const observed = new Map();
                const readInto = async (plans) => {
                    const again = await readPromotionRows(t, plans.map((p) => p.id));
                    for (const p of plans) {
                        const rows = again.byProduct.get(p.id) ?? [];
                        if (rows.length === 1) observed.set(p.id, rows[0]);
                        else if (rows.length === 0 && again.complete) observed.set(p.id, null); // absent, and the answer holds every row it counts
                        else observed.delete(p.id);
                    }
                };
                await readInto(asked);
                // A command that knows when its change shows (spec.settled) has the rows that do not show it yet read again after a pause: the 已推广商品 table lags a little
                // after a write (a commission raise of 2026-10-21 read the old value right after the write and the new one twenty seconds later). Reads only; the write is not sent again.
                if (spec.settled) {
                    for (const wait of PROMOTION_READ_BACK_WAITS_MS) {
                        const waiting = asked.filter((p) => observed.has(p.id) && observed.get(p.id) !== null && !spec.settled(observed.get(p.id), p));
                        if (waiting.length === 0) break;
                        await (ctx.sleep ?? sleep)(wait);
                        await readInto(waiting);
                    }
                }
                observedAfter = observed;
                return observed;
            },
        });
        return finishWrite({
            site: SITE, command: spec.command, execute: opts.execute, run, ctx,
            extra: {
                lookup: { via: 'GET /pc/api/promotion/getDeliveredProductList (product_info)', asked: ids.length, rowsAnswered: read.answered, otherRowsIgnored: read.ignored, ...(lookupNote ? { note: lookupNote } : {}) },
                ...(spec.extra ? spec.extra(read, run, observedAfter) : {}),
            },
        });
    } finally {
        t.close();
    }
}

/**
 * The way back of a run whose requests set ONE value, as agreements the command accepts (`--agreement <file>`). The run's restore list is [{ targetId, to, from }] — the shape every
 * write of the project reports, not an agreement (it names the target "targetId" and may hold several values) — and one request sets ONE value, so targets that read different
 * values before cannot go back together: one agreement per value to go back to (`to`), in the order the values first appear, each { targets: [{ id, to, from }] }.
 */
export function restoreAgreements(restore) {
    const groups = new Map();
    for (const r of restore) {
        const key = `${r.to}\u0000${r.from}`;
        groups.set(key, [...(groups.get(key) ?? []), { id: r.targetId, to: r.to, from: r.from }]);
    }
    return [...groups.values()].map((targets) => ({ targets }));
}

/** The outcome words, for the help of every promotion write. */
export const OUTCOME_HELP = `Outcomes, per target: VERIFIED_SUCCESS (acknowledged and the requested state read back), ACCEPTED_UNVERIFIED (acknowledged, the read-back
does not show it yet), OBSERVED_DESIRED_STATE (the answer was not clean or was lost, the requested state was read back), INDETERMINATE (sent, unknown),
FAILED (the platform refused, or nothing was sent), STATE_CONFLICT (the approved current value no longer holds, or the target moved before the send;
nothing was sent), NO_CHANGE_NEEDED. Exit 0 only for a preview, verified targets and targets that needed no change; 76 / 77 stop at a wall / a login
problem; anything else 1. A write is sent once and never retried. Just before the send the rows are read once more: a target whose state moved or is
no longer offered the action is not sent. --out is checked before anything is made: a write is not sent when its result cannot be saved.
`;

export const TRANSPORT_NOTE = `The page transport is the way these writes were designed for: the page adds its signature and its anti-forgery header. Over HTTP the
request is unverified, so --transport http is refused. The request is what the page's own front-end code builds; it has not been confirmed on
the wire yet (evidence grade B), and this command has never been run against the real platform.`;
