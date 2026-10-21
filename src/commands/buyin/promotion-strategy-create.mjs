// `buyin promotion-strategy-create`: CREATE the public (all-creator) commission strategy of promoted products that have none — what the 推广管理 page's "批量新增策略" of
// the 已推广商品 tab (and a row's 新增策略) leads to, for products in status 2 or 3 (status 3: 策略关闭, 商品暂无生效中佣金策略) or with no all-creator strategy. Function BY-04.
// Together with `buyin promotion-create` this is the whole "put a product into promotion with a commission" flow.
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against a fake platform that answers only in the shapes
// the page's code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade B: the request as the page's own front-end code builds it
// (bundle store, read offline 2026-09-29); nothing of it has been captured on the wire (a capture of the create page's own submit, compared with this body, would confirm it), and no
// status-3 row has ever been captured.
//
// WHICH REQUEST THAT IS. On the 已推广商品 tab the button "批量新增策略" (and a row's 新增策略) sends NOTHING itself: it only opens the full create page (推广管理 › 创建策略,
// /dashboard/alliance-plan/promote, type create, the product ids in the URL). It is that page's "创建" that calls StrategyCreate — and this command sends that call, with the
// body the create page's submit builds (481_ab448a41d8.js, builder eU) for a public fixed commission:
//   POST /pc/api/strategy/create, Content-Type application/json, body
//     { is_check_swap: true, product_ids: "a,b", all_kol_strategy: { is_create: true, cos_ratio: [n, m], cos_ratio_info: [{cos_ratio: n, ladder_cos_ratio: 0, cos_ratio_type: 1,
//       ad_requirement: []}, …] }, orient_kol_strategy: [], condition_circle_strategy: [] }
//   The arrays run in the order of product_ids (one value for all is the page's "same" branch, one per product its "different" branch: the same shape). The page adds
//   strategy_source only when its own URL carries strategySource (a number, which the button copies to the create page's URL): a top-level tab without it sends none, and so
//   does this. Not built here (the create page has them, the public fixed commission does not): specified-creator and circle strategies, ladder / double commission
//   (ladder_bar, ad_requirement filled), end_time.
// CITE 1598_ba00bc86b5.js @251384 action:()=>{var e,i;(0,w.HK)("click_button",{panel_name:null!==(e=P.kZ[ey])&&void 0!==e?e:"",page_name:null!==(i=P.kZ[ey])&&void 0!==i?i:"",button_for:"批量新增策略"}),(0,T.OQ)("create","",iv.join(","))}},{label:"批量删除",key:"batch_del",icon:(0,r.jsx)(_.ZP.DeleteIcon,{}),disabledTip:"已选商品中，包含推广中状态
// CITE 1598_ba00bc86b5.js @333336 (0,T.OQ)(et===E.jT.UNDELIVERED?"publish":"create","",a.product_id);break;case B.tw.DELETE_PRODUCT:if((0,b.HK)("click_button",{panel_name:null!==(S=E.kZ[E.jT.DELIVERED])&&void 0!==S?S:"",page_name:null!==(I=E.kZ[E.jT.DELIVERED])&&v
// CITE 3119_3da6980a5a.js @6593 g=(0,u.q7)("/dashboard/alliance-plan/promote"),_=new URLSearchParams,y=(e,t)=>{void 0!==t&&""!==t&&_.set(e,String(t))};y("type",p.type),y("productIds",p.productIds),y("strategyIds",p.strategyIds),y("r
// CITE 3119_3da6980a5a.js @6712 y("type",p.type),y("productIds",p.productIds),y("strategyIds",p.strategyIds),y("recommendDarenIds",p.recommendDarenIds),y("createDarenRange",p.createDarenRange),y("action",p.action),y("kolSource",p.kolSource),y("promotionSource",v),y("strategySource",f),y("page_source",p.pageSour
//   the create page's submit — the body, its all-creator branch, and the call:
// CITE 481_ab448a41d8.js @221697 d={is_check_swap:!0,product_ids:ei.map(e=>e.product_id).join(","),all_kol_strategy:{},orient_kol_strategy:[],condition_circle_strategy:[]},a=(0,P.O4)();void 0!==a&&(d.strategy_source=a);var _=0,s=!1,c=!1,u=!1,m=!1,x=!1,v=(0,n._)({},eN);if(null==l||l.forEach(e=>{var{k:i,v:o}=e;(null==o?void
// CITE 481_ab448a41d8.js @222777 r=ei.map(()=>({cos_ratio:null==o?void 0:o.cos_ratio,ladder_cos_ratio:(null==o?void 0:o.cos_ratio_type)===k.gJ.fixed?0:Number(null==o?void 0:o.ladder_cos_ratio),cos_ratio_type:Number(null==o?void 0:o.cos_ratio_type),ad_requirement:(null==o?void 0:o.cos_ratio_type)===k.gJ.double?null==o?void
// CITE 481_ab448a41d8.js @227477 ez(!0),"move"===H&&(d.is_check_swap=!0),Z.buyin_plan_api_serviceClient.StrategyCreate(d).then((e=(0,o._)(function*(e){var i,t;if((null==e?void 0:null===(t=e.data)||void 0===t?void 0:null===(i=t.error_strategy)||void 0===i?void 0:i.length)===0){var o,n,d,{feelgood:a}=null===(o=window.Garfis
//   strategy_source is the URL's strategySource, read as a number (the page's query is location.search parsed):
// CITE 3119_3da6980a5a.js @9972 n=e=>{var t=(0,o.ZP)(),r=null==t?void 0:t[e];if(null!=r&&""!==r)return String(r)},a=e=>{var t=n(e);if(void 0!==t){var r=Number(t);return Number.isFinite(r)?r:void 0}},i=()=>n("promotionSource"),u=()=>n("strategySource"),c=()=>a("promotionSource"),s=()=>a("strategySource")}}]);
// CITE smallShop_14614dd942.js @3939133 20051:function(t,n,r){"use strict";r.d(n,{Dm:function(){return c},WC:function(){return a},ZP:function(){return o},ch:function(){return u},m3:function(){return s}});var i=r("221216");function o(){try{var t=location.search.slice(1);return(0,i.parse)(t)}catch(t){return!function(t){try{var n,r
//   The commission type is the page's enum (fixed 1, increment 2, double 3):
// CITE 4318_d53e11fdac.js @131450 L={fixed:1,increment:2,double:3},R=(0,S.I)();i.ZP=e=>{var{form:i,productHasAllStr:o}=e,{state:{strategyProductList:d,strategyType:S},action:{setCurrRatioProduct:P}}=(0,y.useContext
//   The Content-Type is application/json exactly (promotion-write-common.mjs header). At most 50 rows are selected at once.
//
// NOT THIS REQUEST. The 风险达人佣金 guide popup (BatchRiskCreatorCommissionModal, "按推荐设置佣金", opened only when the platform answers need_continue with a guide scene) and the batch
// double-commission dialog also call StrategyCreate, with a DIFFERENT body: is_support_edit true, no ad_requirement, and (the popups) no is_check_swap first — the popup's entries
// are its own ratio object. Nothing shows what is_support_edit changes on the platform's side (an upsert of an existing strategy is not excluded), so it is left out; those builders
// are not used here, and their button is not this one.
// CITE 4318_d53e11fdac.js @260966 function h(e){var{productId:i,ratio:o}=e;return{product_ids:i,all_kol_strategy:{is_create:!0,cos_ratio:[o.cos_ratio],cos_ratio_info:[o],is_support_edit:!0},orient_kol_strategy:[],condition_circle_strategy:[],is_check_swap:!0}}function v(e){var{productIds:i,ratio:o}=e;return{product_ids:i.join(","),a
// CITE 1598_ba00bc86b5.js @210421 if("create"===t.mode){var e,n,o=yield x.buyin_plan_api_serviceClient.StrategyCreate((0,C.VZ)({productIds:l,ratio:i}));if(0!==o.code)throw Error(o.msg);return null===(n=o.data)||void 0===n?void 0:n.succ_product_count}var{strategyIds:a}=t;if(a){var r=yield x.buyin_plan_api_serviceClient.BatchEditAll
//
// WHICH ROWS OFFER IT: "批量新增策略" is enabled for rows of status 2 or 3 only (tip: 已选商品中，包含非推广中状态商品，暂不支持批量新增策略). This command creates the ALL-CREATOR
// strategy, of which a product has one: the create page's own message for a product that already has a public commission is "商品已设置公开招募佣金，仅支持新增指定达人", and one submission
// may hold only one all-creator strategy ("全部达人策略只能存在一个"). So a row that already carries one (strategy_id present) is BLOCKED: its commission is changed with
// `buyin promotion-cos-ratio`. The table calls status 3 策略关闭 (tip: 商品暂无生效中佣金策略: no effective commission strategy); no status-3 row was captured, but ONE captured
// status-2 row has no all-creator strategy (strategy_id absent, cos_ratio -1, an empty all_strategy_id, a directed-creator strategy only — kol_type 2): the other state this command fits.
// CITE 1598_ba00bc86b5.js @249451 case"batch_add":return["2","3"].includes(n);case"batch_del":return"2"!==n;case"batch_repaying":return"6"===n;case"batch_close":var l,o,a,r,s=!!(null==i?void 0:null===(l=i.cos_info)||void 0===l?void 0:l.exist_ladder_cos),d=!!(null==i?void 0:i.is_next_day_close),c=!!(null==i?void 0:i.is_one_
// The page's create flow decides "this product already has a public (all-creator) commission" by the ROW'S cos_ratio being above -1 (the -1 is its "none"), and then offers
// only the addition of specified creators ("商品已设置公开招募佣金，仅支持新增指定达人"). So a row is treated as having one when it carries a strategy_id OR a cos_ratio above -1:
// CITE 481_ab448a41d8.js @176655 y=e=>{var i,t=Number(null!==(i=null==e?void 0:e.cos_ratio)&&void 0!==i?i:-1)>-1;return{hasAll:t,hasCircle:!!(null==e?void 0:e.bool_has_circle_strategy)}},b=(e,i)=>{var t,l,r,d=null!==(t=null==e?void 0:e.find(e=>null==e?void 0:e.is_default))&&void 0!==t?t:(0,u.eU)(),a=null!==(l=null==e?void 0:e.f
// CITE 481_ab448a41d8.js @176109 p="\u5546\u54C1\u5DF2\u8BBE\u7F6E\u516C\u5F00\u62DB\u52DF\u4F63\u91D1\uFF0C\u4EC5\u652F\u6301\u65B0
//
// THE COMMISSION. A whole number: the create form rejects a text with a "." ("佣金率需为整数") and checks it against the range of the product's own limits (GET
// /pc/api/strategy/allKolCosLimit with the product ids → cos_ratio_limit[<product>].{lower_limit, upper_limit}); only while that answer is empty does it fall back to 0-50.
// This command does not read the per-product limits (that request, with product_ids, has never been captured) and holds every value to 1-50 as ITS OWN bound: the create
// form's fallback range (with 1 as the floor: a commission of 0 is none), and what "buyin promotion-cos-ratio" and the page's edit modals accept later, so what is created
// here can be changed there. It is NOT the page's own check for this flow, and it is said so in the usage error and the help. A value above 50 that a product's own range would
// allow is not offered until that answer has been captured (a capture of the per-product limits request, allKolCosLimit with the product ids, would settle it); a value the
// product's range refuses is refused by the platform with its words. The page
// also enforces the low-commission minimum (the row's low_cos_limit) — shown in the preview, not enforced here.
// CITE 4318_d53e11fdac.js @132608 var{minRatio:X,maxRatio:$}=(0,r.useMemo)(()=>{var e=Object.values(Y);if(0===e.length)return{minRatio:0,maxRatio:50};var i=Math.min(...e.map(e=>e.upper_limit));return{minRatio:Math.max(...e.map(e=>e.lower_limit)),maxRatio:i}},[Y]),ee=(0,r.useMemo)(()=>{var e=Object.values(B).filter(e=>2===e
// CITE 4318_d53e11fdac.js @146605 v=(e,i)=>(o,t)=>""===t||(0,r.isNil)(t)?Promise.reject(Error("请输入佣金率")):String(t).indexOf(".")>-1?Promise.reject(Error("佣金率需为整数")):Number(t)<=i&&Number(t)>=e?Promise.resolve():Promise.reject(Error("请输入".concat(e,"-").concat(i,"范围内的佣金率"))),f=()=>(e,i)=>i?String(i).indexOf(".")>-1?Promise.rej
//
// THE ANSWER: data.succ_product_count (a count), data.error_strategy (failures; an entry names its product_id), data.succ_strategy_count. The create page itself reads
// error_strategy (an empty list is its success) and succ_strategy_count; the two popups read succ_product_count — one endpoint, one answer object. A product named in
// error_strategy is FAILED, a count below the number asked with nobody named leaves every target INDETERMINATE (the read-back then decides), a count equal to it is
// acknowledgement only. An answer without succ_product_count is read the way the create page reads it when its error_strategy is an empty list (nothing failed: every product is
// acknowledged, and its succ_strategy_count, when there, is held to the same arithmetic); an answer with neither that nor a count is an anomaly (every target INDETERMINATE, the
// read-back decides). Success is `st` 0 (the page also throws when `code` is not 0).
// CITE 1598_ba00bc86b5.js @314184 NCHUAN_BENEFIT){var u,p,m,h=null!==(p=null==c?void 0:c.data.error_strategy)&&void 0!==p?p:[],v=[...new Set(h.map(e=>e.product_id).filter(e=>!!e))],x=null!==(m=null==c?void 0:c.data.succ_product_count)&&void 0!==m?m:0,f=x<d.length&&0===v.length?d:v;return K(f),et({totalCount:d.length,successCount:x,e
// CITE 4318_d53e11fdac.js @261684 function j(e,i){if(void 0!==e&&Number.isInteger(e)&&!(e<0)&&!(e>i))return e}function b(e,i){return i?"确定设置佣金":"create"===e?"按推荐设置佣金":"
// READ-BACK: the row's strategy_id is present and its cos_ratio is the requested one (`buyin delivered-products` main table, found by product id). Expected to
// change with it (reported, not a side effect): status and strategy_id. What a new strategy does to a status-3 row's status is not known.
// RESTORE: none as a list (restorable: false). A created strategy is stopped with the strategy drawer's own commands: its id is read with `buyin promotion-strategy-state --product
// <product id>` (the drawer's list; `createdStrategies` in the result and a verified item's detail also show the strategy_id the main table reads after the create), then
// `buyin promotion-strategy-close --product <product id> --id <strategy id>` closes it (reversible: `buyin promotion-strategy-recover`) or `buyin promotion-strategy-delete` deletes
// it (cannot be undone). `buyin promotion-delete` removes the whole promotion with its strategies, and only while it is not promoting.
//
// THE LAYERED PUBLIC CREATE (公开分层佣金; added 2026-10-20, verified OFFLINE only, never run against the platform, real execution NOT authorized, evidence grade B). Beside the fixed commission
// above the command takes what the layered create page's 公开分层佣金 mode offers: a DOUBLE commission for the default (其余达人) strategy (--to N/M, with --ad-requirement), and 圈选达人
// strategies (the agreement's "circles": each { conditions, to, note }, at most four in one create: the page's add button stops there). Such a request is the body of the page's layered builder
// `v` — one value for every product, the default carries no end_time, the circles carry the long-term constant (the page has no end time in this mode: --end takes "long" only) — and not the
// body above; every other input (a fixed commission for the all-creator strategy, per product or not) is sent as it always was, byte for byte, and makes none of the reads below. The layered flow reads the shop's switches (is_multi_level must be true), getPromotionData (the page's own rows: which
// products it offers the mode for — see promotion-layered-common.mjs —, the subsidy agreement, which this tool never signs), allKolCosLimit (the page's bounds) and, for circles, the filter
// (GET /square_pc_api/square/filter, type 1, req_scene 10007: the circle conditions are named by its field names and converted as the page converts them,
// promotion-circle-conditions.mjs); then reads each product's strategy drawer before and after the send (the new circle strategies are a set difference). The whole of it is in
// promotion-public-layered.mjs.
// CITE 481_ab448a41d8.js @192857 var S=null!==(e=null==j?void 0:j.strategies)&&void 0!==e?e:[],C=(0,M.d4)({strategies:S,publicModeState:Y});if(C){d.ZP.error(C);return}if(!en||(yield B(S,en))){var I=(0,g.O4)(),A=(0,g.fF)(),D=S.some(e=>e.cos_ratio_typ
// CITE 481_ab448a41d8.js @172490 v=e=>{var{productIds:i,strategyProductCount:t,strategies:o,adRequirement:n,endTime:l,publicModeState:r}=e,d=o.find(e=>e.is_default),a=o.filter(e=>!e.is_default);return{is_check_swap:!0,product_ids:i,all_kol_strategy:

import { usageError } from '../../errors.mjs';
import { layeredPublicInput, runPublicLayered } from './promotion-public-layered.mjs';
import {
    COMMISSION_BASIS, MAX_TARGETS, OUTCOME_HELP, TRANSPORT_HELP, TRANSPORT_NOTE, WRITE_HELP, AGREEMENT_OPTIONS, TRANSPORT_OPTIONS, WRITE_OPTIONS,
    commissionOf, readTargetInput, runPromotionWrite, statusWords, strategyCreateRequest,
} from './promotion-write-common.mjs';

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, 'ad-requirement': { type: 'string' }, end: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-strategy-create — CREATE the public (all-creator) commission strategy of promoted products that have none (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, at most ${MAX_TARGETS}), as "buyin delivered-products" prints them (productId)
  --to <n>             the commission, a whole number from 1 to 50 — this tool's bound, not the page's check for a create (the create form's fallback range when it has no
                       per-product range; the per-product range, allKolCosLimit with the product ids, is not read here and the platform decides); one value for every id
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "<product id>", "to": <commission>, "note": "…" } ] } — instead of --id/--to; each
                       target may have its own commission; a create has no current value, so "from" is refused
  --to <n>/<m>         (公开分层佣金) a DOUBLE commission for the default (其余达人) strategy: 日常佣金 n / 投放期佣金 m, whole percents — only on the layered create page (the shop's
                       is_multi_level) and only where the shop is offered it (is_ad_double_cos); one value for every product
  --ad-requirement <l> (a double commission only, optional) 投放内容要求: 1 真人出镜, 2 本人口播, 3 必须原创 (the numbers or the words, comma separated); the same for every double strategy of the request
  --end <e>            (the layered mode) "long" only: the page has no end time for 公开分层佣金 (佣金策略为公开分层佣金时不允许设置结束时间), so every circle is long-term
                       (3000-01-01 00:00:00, what the page's submit sends) and any other value is refused with the page's sentence
                       the agreement may also hold, for the layered mode: "circles": [ { "conditions": { "<field_name of the filter>": value | [values] }, "to": 25 | "20/30", "note": "…" } ]
                       (at most 4 in one create), "end": "long", "adRequirement": [1, 3]; the conditions are named by the fields of "buyin author-filters --scene strategy" and each circle must
                       narrow at least one of them (请选择达人圈选条件)
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品, "批量新增策略" (and a row's "新增策略"). The button itself only opens the full create page (创建策略); it is that page's "创建" that sends
the page's StrategyCreate. This command sends that request — the body the create page's submit builds for an all-creator (全部达人) fixed commission — without going through
the page. (The 风险达人佣金 popup and the batch double-commission dialog also call StrategyCreate, with a different body — is_support_edit true, no ad_requirement — that is
not used here.) It is the second half of "put a product into promotion" after "buyin promotion-create". The table calls status 3 策略关闭 (tip: 商品暂无生效中佣金策略); what
a new promotion of promotion-create shows was never captured, and one captured status-2 row has no all-creator strategy either (a directed strategy only).
Only a row the page offers the action for is sent: status 2 or 3 and no all-creator strategy yet — no strategy_id and no commission set (cos_ratio -1, the page's "none");
a row that has either is blocked: change its commission with "buyin promotion-cos-ratio" (which takes 1-50, like the bound here, so what is created can be changed). A product
that has no row in 已推广商品 is not found (create its promotion first).
What it does: reads the target rows (one request), then — with --execute — reads them once more, sends ONE request, POST /pc/api/strategy/create (a public fixed
commission per product, ad_requirement [], no directed and no circle strategy), and reads the rows back: the requested state is a row with a strategy and its cos_ratio equal
to the requested value; status and strategy_id are expected to change with it.
Restore: none as a list. Read the new strategy's id with "buyin promotion-strategy-state --product <product id>" (the drawer's own list; the result's createdStrategies and a
verified item's detail also show the strategy_id the main table reads after the create), then stop it with "buyin promotion-strategy-close --product <product id> --id <strategy id>"
(reversible: "buyin promotion-strategy-recover") or "buyin promotion-strategy-delete" (cannot be undone).
Not enforced here (the platform decides): the product's own commission range, the low-commission minimum. Not verified: the request itself (a capture of the create page's own
submit would confirm it), what the platform answers, what a status-3 row looks like before and after.
The LAYERED mode (a double default, circles; verified offline only, never run against the platform, real execution not authorized): the body is the page's layered builder, not the one
above. It reads the shop's switches (is_multi_level must be true), getPromotionData (the products of the create form: a product that asks for the subsidy agreement is blocked — this tool
never signs an agreement —, and the page's rule for which products 公开分层佣金 is offered for: no product with circles, and all products with a public commission — then the default is
READ-ONLY, --to is refused and at least one circle is required — or none — then the default is required and circles are optional; any product with circles or a mixed selection is blocked),
allKolCosLimit (the page's bounds of its strategy rows: the highest lower_limit to the lowest upper_limit of the products' cos_ratio_limit, or — with none — their low-commission minimum to 80)
and, for circles, the strategy filter; each product's strategy drawer is read before and after (the read-back: the default through the row as always — and, for a double default with a
投放内容要求, through its new kind-1 strategy —, the circles as the new kind-3 strategies of the drawer: exactly the requested ones by commission and end, carrying the sent conditions
(circle_condition.condition_circle_info, compared as numbers / digit texts and lists in any order; a row that does not carry them leaves the circle at ACCEPTED_UNVERIFIED, "conditions not
compared"), never as a success when the list is not complete). In the shop's low-commission EFFECT period the page refuses a value below the products' highest low_cos_limit and this command
refuses it too (in the WARNING period the preview only warns). Samples of the 样品规则 are never saved here (a product whose match_sample is false is said in the preview).
The page adds open_status (the 可屏蔽达人 scope, default 全部) to the layered body for a shop whose scope is editable: this command never sends it, and a shop that needs it may see the
platform refuse or default it.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // A double default, circles, --end or --ad-requirement ask for the layered public create (promotion-public-layered.mjs); every other input is what this command has always done.
    const layered = layeredPublicInput(opts);
    if (layered !== null) return runPublicLayered(layered, opts, ctx);
    const given = readTargetInput(opts, { hasValue: true });
    for (const x of given) if (x.from !== null) throw usageError(`target ${x.id}: a create has no current value to approve: leave "from" out`);
    const targets = given.map((x) => ({ id: x.id, to: commissionOf(x.to, `target ${x.id}: to`, { basis: COMMISSION_BASIS.create }), from: null }));
    const valueOf = new Map(targets.map((x) => [x.id, x.to]));
    return runPromotionWrite({
        command: 'promotion-strategy-create', endpointName: 'strategy/create', answerKey: 'product_id', answer: () => 'strategy_create',
        maxTargets: MAX_TARGETS, restorable: false, targets,
        platformId: (s) => s.productId,
        evaluate(s, target) {
            const to = valueOf.get(target.id);
            const current = `status=${s.status} strategy=${s.strategyId ?? 'none'} cos_ratio=${s.cosRatio}`;
            const blocked = [];
            if (s.status !== 2 && s.status !== 3) blocked.push(`${statusWords(s.status)}: the page's 批量新增策略 is enabled only for status 2 and 3`);
            if (s.strategyId !== null) blocked.push('the row already carries an all-creator strategy (strategy_id is set): a product has one, change its commission with promotion-cos-ratio');
            else if (s.cosRatio > -1) blocked.push(`the row shows a commission (cos_ratio ${s.cosRatio}, above the page's "none" of -1), which the page reads as a public commission that already exists: change it with promotion-cos-ratio`);
            const where = `product ${s.productId}, ${statusWords(s.status)}, ${s.strategyId === null ? 'no all-creator strategy' : 'an all-creator strategy exists'}`;
            const lowest = s.lowCosLimit !== null && s.lowCosLimit > to
                ? `. The row's low-commission minimum is ${s.lowCosLimit}: the page rejects a lower commission while the shop is in its low-commission period; this command does not check that` : '';
            return {
                current, desired: String(to), noChange: false, blocked,
                previewDetail: blocked.length ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})`
                    : `${where} -> create the public strategy with a fixed commission of ${to}${lowest}`,
                watched: { status: s.status, strategyId: s.strategyId, promotionId: s.promotionId },
            };
        },
        readValue: (s) => (s.strategyId === null ? null : String(s.cosRatio)),
        watchFields: ['promotionId'],
        expectFields: ['status', 'strategyId'],
        request: (_productIds, accepted) => strategyCreateRequest(accepted.map((p) => ({ productId: p.id, cosRatio: valueOf.get(p.id) }))),
        extra: (_read, _run, observed) => {
            // the strategy each product shows after the create, as the MAIN TABLE reads it (the all-creator strategy): the drawer's own ids are read with promotion-strategy-state
            const created = observed === null ? [] : [...observed].filter(([, s]) => s !== null && s.strategyId !== null).map(([productId, s]) => ({ productId, strategyId: s.strategyId }));
            return {
                undoHint: 'read the new strategy\'s id with "buyin promotion-strategy-state --product <product id>", then "buyin promotion-strategy-close --product <product id> --id <strategy id>" '
                    + '(reversible with "buyin promotion-strategy-recover") or "buyin promotion-strategy-delete" (cannot be undone)',
                ...(created.length > 0 ? { createdStrategies: created } : {}),
            };
        },
    }, opts, ctx);
}
