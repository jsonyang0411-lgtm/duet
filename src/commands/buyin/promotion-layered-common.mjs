// Shared pieces of the two LAYERED create flows of the 百应 推广管理 create page — `buyin promotion-strategy-create-designated` (指定达人佣金) and the layered part of `buyin
// promotion-strategy-create` (公开分层佣金: the double default and the 圈选达人 strategies): the bodies the page's builders make, the value / end-time / creator parsing, the page's
// bounds, and the strict readers of the answers the flows read first. Function BY-04.09 / BY-04.30. This file is a helper module: it has no `run`, sends nothing by itself and is
// registered nowhere.
//
// EVIDENCE GRADE B FOR THE REQUESTS, NONE FOR THE ANSWERS. Every request and body below is what the create page's own front-end code builds (bundle store, read offline 2026-10-20: the
// module of the layered builders is 161264 in 481_ab448a41d8.js). Nothing of either flow has ever been captured on the wire, and NO ANSWER of the readers below has ever been seen:
// getPromotionData, allKolCosLimit with product ids, check/user and getStrategyKolList were never captured, and neither was the strategy scene of the filter. Each reader checks its answer
// strictly against what the page's code READS from it: a part the page needs unconditionally, or whose absence this tool would have to read as permission, is required and a missing or
// retyped one is SCHEMA_MISMATCH, never a default; a part the page reads with a fallback is typed when present, and absent means "none" — which is, for each of them, the refusing direction.
//
// THE BODY OF 指定达人佣金 (the layered builder `h`, export EH): one entry in orient_kol_strategy, key order as the code writes it — is_check_swap, product_ids, all_kol_strategy {},
// condition_circle_strategy [], orient_kol_strategy [{ user_info, cos_ratio, cos_ratio_info, end_time }] — with cos_ratio[] elements { cos_ratio, ladder_bar, ladder_cos_ratio,
// cos_ratio_type, ad_requirement } and cos_ratio_info[] elements without ladder_bar, one of each per product in the order of product_ids; a fixed commission has ladder 0 / 0, a double one
// has ladder_bar null (the page's Number(undefined) written by JSON as null) and ad_requirement the 投放内容要求 list ([] when none); a creator is { user_id (the typed text), app_id,
// kol_source 1 }, no recommend_source:
// CITE 481_ab448a41d8.js @174055 h=e=>{var{productIds:i,strategyProductCount:t,strategyProductList:o,currentDarenList:n,values:r,endTime:d}=e
// CITE 481_ab448a41d8.js @174164 a=(null==r?void 0:r.rate_type)===l.FN.different,_=(null==r?void 0:r.cos_ratio_type)===l.gJ.fixed,s=(null==r?void 0:r.cos_ratio_type)===l.gJ.double?null==r?void 0:r.ad_requirement:[]
// CITE 481_ab448a41d8.js @174822 ladder_bar:_?0:Number(null==r?void 0:r.ladder_bar),ladder_cos_ratio:_?0:Number(null==r?void 0:r.ladder_cos_ratio),cos_ratio_type:Number(null==r?void 0:r.cos_ratio_type),ad_requirement:s}))
// CITE 481_ab448a41d8.js @175348 cos_ratio:Number(null==r?void 0:r.cos_ratio),ladder_cos_ratio:_?0:Number(null==r?void 0:r.ladder_cos_ratio),cos_ratio_type:Number(null==r?void 0:r.cos_ratio_type),ad_requirement:s}));return{is_check_swap
// CITE 481_ab448a41d8.js @175531 return{is_check_swap:!0,product_ids:i,all_kol_strategy:{},condition_circle_strategy:[],orient_kol_strategy:[{user_info:n.map(e=>({user_id:String(null==e?void 0:e.uid)
// THE BODY OF 公开分层佣金 (the layered builder `v`, export dQ, and the commission helper `c`): is_check_swap, product_ids, all_kol_strategy ({ is_create, cos_ratio [numbers], cos_ratio_info
// [c(…)] } when the default is editable and given, else {}), orient_kol_strategy [], condition_circle_strategy [{ condition_circle_info, cos_ratio [numbers], cos_ratio_info [c(…)], end_time }];
// ONE value for every product (there is no per-product branch), the same ad_requirement list for every double strategy of the request, the default carries no end_time:
// CITE 481_ab448a41d8.js @170733 c=(e,i,t,o)=>({cos_ratio:Number(i),ladder_cos_ratio:e===l.gJ.fixed?0:Number(t),cos_ratio_type:Number(e),ad_requirement:e===l.gJ.double&&null!=o?o:[]})
// CITE 481_ab448a41d8.js @172490 v=e=>{var{productIds:i,strategyProductCount:t,strategies:o,adRequirement:n,endTime:l,publicModeState:r}=e,d=o.find(e=>e.is_default),a=o.filter(e=>!e.is_default);return{is_check_swap:!0,product_ids:i,all_kol_strategy:"editable"===r.readonlyMode&&d?{is_create:!0,cos_ratio:Array.from({length:
// WHAT THE PAGE CHECKS BEFORE IT SENDS. The 指定达人 submit: at least one creator, no more than strategy_single_edit_limit (200 when the platform gives none; never more than 2000), no ladder
// commission with a 西瓜头条 creator, an end time more than three minutes ahead, the commission validators; the public submit: a default (其余达人) strategy where the default is editable and at
// least one circle where it is read-only:
// CITE 481_ab448a41d8.js @190416 ex=(i=(0,o._)(function*(e,i){var t,o,n=(yield null===(t=(0,u.t)())||void 0===t?void 0:t.getStrategySingleEditLimit())||200
// CITE 481_ab448a41d8.js @191190 \u5934\u6761\u897F\u74DC\u8FBE\u4EBA\u4E0D\u652F\u6301\u9636\u68AF\u4F63\u91D1\uFF0C\u8BF7\u4FEE\u6539\u540E\u63D0\u4EA4
// CITE 4318_d53e11fdac.js @156772 i.unix()-m()().unix()<180?Promise.reject(Error("\u7ED3\u675F\u65F6\u95F4\u9700\u5927\u4E8E\u5F53\u524D\u65F6\u95F43\u5206\u949F"))
// CITE 481_ab448a41d8.js @172190 x=e=>{var{strategies:i,publicModeState:t}=e,o=i.find(e=>e.is_default),n=i.filter(e=>!e.is_default),l="editable"!==t.readonlyMode;return l||o?l&&!n.length?"\u8BF7\u81F3\u5C11\u6DFB\u52A0\u4E00\u6761\u5708\u9009\u8FBE\u4EBA\u7B56\u7565":void 0:"\u8BF7\u586B\u5199\u5176\u4F59\u8FBE\u4EBA\u7B5
// WHICH PRODUCTS THE PUBLIC MODE IS OFFERED FOR (module 589878, `Z` over the rows of getPromotionData): a product "has a public commission" when its cos_ratio is above -1 and "has circles" when
// bool_has_circle_strategy; no product with circles and either none or all with a public commission — "editable" (default required, circles optional) or "singleAll" / "batchAll"
// (the default is read-only: all_kol_strategy {}, at least one circle) — else the 公开分层佣金 mode is disabled (商品已设置公开招募佣金，仅支持新增指定达人; 指定达人佣金 stays possible):
// CITE 481_ab448a41d8.js @176655 y=e=>{var i,t=Number(null!==(i=null==e?void 0:e.cos_ratio)&&void 0!==i?i:-1)>-1;return{hasAll:t,hasCircle:!!(null==e?void 0:e.bool_has_circle_strategy)}}
// CITE 481_ab448a41d8.js @181065 return r||!(d||a)?{publicDisabled:!0,publicTooltip:p,specifyDisabled:!1
// THE BOUNDS THE PAGE APPLIES to a commission (UI checks, not platform facts). 指定达人: the unified form takes 0 to the activity cap (80 without one) and, for a double commission's second
// value, 0 to 80; per product (分别设置) the product's own limit entry (allKolCosLimit's orien_kol_cos_ratio_limit[product]: lower_limit to the cap) and, for a double commission's second
// value, lower_limit to the entry's RAW upper_limit. A product WITHOUT an entry has NO fallback in that per-product form: its minimum is `B[product]?.lower_limit`, undefined, so the validator
// (`Number(t)>=e` with e undefined is false) rejects EVERY value of a fixed or a double commission — only the cap falls back to 80 — and an entry without upper_limit does the same for a double
// commission's second value; a ladder takes a default of 1 to 79 (the cap less one per product), a threshold of 1 to 100000 and an upgraded value above the default up to the cap, and is not
// affected. 公开分层佣金: every strategy row takes the highest lower_limit to the lowest upper_limit of the products' cos_ratio_limit entries, or — with none — the highest low_cos_limit (1 without)
// to 80:
// CITE 4318_d53e11fdac.js @145955 r=o===T.qW.some?0:X,a=o===T.qW.some?80:$,s=ee?(0,Z.oL)(ee):a
// CITE 4318_d53e11fdac.js @133122 ei=(e,i,o,t,l,n)=>{var r=e?1:i,a=o;return t===T.qW.some&&(r=e?1:l,a=e?n-1:n),{min_ratio:r,max_ratio:a}}
// CITE 4318_d53e11fdac.js @151576 N=e=>{var i;return(null==e?void 0:e.upper_limit_type)===2?(null==e?void 0:e.activity_upper_limit)?e.activity_upper_limit/100:80:null!==(i=null==e?void 0:e.upper_limit)&&void 0!==i?i:80}
// CITE 4318_d53e11fdac.js @146958 f=()=>(e,i)=>i?String(i).indexOf(".")>-1?Promise.reject(Error("\u4F63\u91D1\u7387\u9700\u4E3A\u6574\u6570")):Number(i)>=1&&79>=Number(i)
// CITE 481_ab448a41d8.js @139181 eo=(0,_.useMemo)(()=>(null==W?void 0:W.length)>0?Math.max(...W.map(e=>{var i,t;return null!==(t=null===(i=e.low_cos_info)||void 0===i?void 0:i.low_cos_limit)&&void 0!==t?t:1})):1,[W]),{minRatio:en,maxRatio:el}=(0,_.useMemo)(()=>{var e=Object.values(q);return e.length?{minRatio:Math.max(...
// CITE 481_ab448a41d8.js @139365 {minRatio:en,maxRatio:el}=(0,_.useMemo)(()=>{var e=Object.values(q);return e.length?{minRatio:Math.max(...e.map(e=>e.lower_limit)),maxRatio:Math.min(...e.map(e=>e.upper_limit))}:{minRatio:eo,maxRatio:80}},[q,eo]);(0,_.useEffect)(()=>{ei&&b.buyin_plan_api_serviceClient.AllKolStrategyCosRati
// CITE 4318_d53e11fdac.js @134385 D=null==B?void 0:null===(x=B[null==a?void 0:a.product_id])||void 0===x?void 0:x.lower_limit
// CITE 4318_d53e11fdac.js @134817 {min_ratio:z,max_ratio:L}=ei(o,M,b,p,D,N)
// CITE 4318_d53e11fdac.js @138602 g=null==B?void 0:null===(s=B[null==i?void 0:i.product_id])||void 0===s?void 0:s.upper_limit;return(0,n.jsx)("div",{children:(0,n.jsx)(_.Z.Item,{noStyle:!0,shouldUpdate:!0,children:e=>{var{getFieldValue:i}=e,{min_ratio:r,max_ratio:a}=ei(o,u,p,i("daren_range"),x,g)
// THE LOW-COMMISSION RULE. Every commission input of the three forms (the unified and the per-product 指定达人 forms, the public rows) is wrapped by one form item (module 25113) that reads the
// shop's low_cos_config.low_cos_status from the shop's switches (the navigation answer: 1 WarningPeriod, 2 EffectPeriod) and takes the form's floor from the products of the form — the highest
// low_cos_info.low_cos_limit of getPromotionData's rows, 1 for a row without one. In the EFFECT period a value below the floor is rejected AFTER the range validator passed (最低佣金N%); in the
// WARNING period it only shows a warning (未达到最低佣金门槛 … 建议调整至N%以上); in any other state the wrapper adds nothing. A ladder's threshold is not a commission and is not wrapped:
// CITE 4846_7ccc2bc808.js @5772 {low_cos_config:Z}=j||{},{low_cos_status:k,low_cos_rule_url:I,low_cos_time:N}=Z||{},C=k===_.LowCosStatus.WarningPeriod,S=k===_.LowCosStatus.EffectPeriod
// CITE 4846_7ccc2bc808.js @8350 if(C)P(Number(e)<f);else if(S&&Number(e)<h)return Promise.reject(Error("\u6700\u4F4E\u4F63\u91D1".concat(h,"%")))
// CITE smallShop_14614dd942.js @3414475 l={WarningPeriod:1,EffectPeriod:2},d={NoCircleShop:1
// CITE 4318_d53e11fdac.js @131642 U=(null==d?void 0:d.length)>0?Math.max(...null==d?void 0:d.map(e=>{var i,o;return null!==(o=null===(i=e.low_cos_info)||void 0===i?void 0:i.low_cos_limit)&&void 0!==o?o:z.a})):z.a
// CITE 4318_d53e11fdac.js @196529 },P=1;i.Z=e=>{var i,o,z,U,Y,F,{visible:B
// CITE 4318_d53e11fdac.js @149292 lower_limit:u,lower_limit_v2:u,max:s,children:e=>(0,n.jsx)(a.Z,(0,l._)((0,t._)({},e),{unit:"%",showStepper:!1,style:{width:253}}))
// CITE 4318_d53e11fdac.js @146042 (0,Z.zL)(o,l,n,r,a,el,en,U,s,o===T.qW.some?(0,Z.L3)(ee,"\u6307\u5B9A\u8FBE\u4EBA"):void 0)
// CITE 481_ab448a41d8.js @144946 rules:[{validator:(0,Z.cd)(en,el)}],lower_limit:eo,lower_limit_v2:eo,max:el,children:e=>(0,a.jsx)(p.Z,{label:"\u65E5\u5E38\u4F63\u91D1"
// THE 公开分层佣金 MODE HAS NO END TIME. The create page's end-time component is given the mode: for the public mode its 设置结束时间 button is disabled (tooltip 佣金策略为公开分层佣金时不允许设置结束时间),
// so time_radio stays at its initial 长期有效 and the public submit takes the long-term constant the submit hook is given — "3000-01-01 00:00:00" — for every circle:
// CITE 481_ab448a41d8.js @159351 (0,n.jsx)(p.Z,{mode:i,timeFieldName:"time_radio",endTimeFieldName:"end_time",tooltip:"\u4F63\u91D1\u7B56\u7565\u4E3A\u516C\u5F00\u5206\u5C42\u4F63\u91D1\u65F6\u4E0D\u5141\u8BB8\u8BBE\u7F6E\u7ED3\u675F\u65F6\u95F4"})
// CITE 481_ab448a41d8.js @212867 title:i===_.gO.public?"\u4F63\u91D1\u7B56\u7565\u4E3A\u516C\u5F00\u5206\u5C42\u4F63\u91D1\u65F6\u4E0D\u5141\u8BB8\u8BBE\u7F6E\u7ED3\u675F\u65F6\u95F4":"",children:(0,o.jsx)(d.ZP.Button,{value:s.end,disabled:i===_.gO.public,children:"\u8BBE\u7F6E\u7ED3\u675F\u65F6\u95F4"})
// CITE 481_ab448a41d8.js @193152 z=(null==j?void 0:j.time_radio)===N._.long?K:eu(null==j?void 0:j.end_time),O=(0,M.dQ)({productIds:U,
// CITE 481_ab448a41d8.js @167354 longTime:"3000-01-01 00:00:00",setLoading:Y,mode:U
// AT MOST 4 CIRCLES IN A CREATE. The strategy rows of the public form (the default and the circles) are capped by `$ = isEdit ? 30 : 4`: the add button is disabled once the NON-default rows reach it
// (tooltip 最多支持 N 个人群策略) and its handler adds nothing beyond $ + 1 rows in all:
// CITE 481_ab448a41d8.js @138979 $=o?30:4,ee=(0,_.useMemo)(()=>F(K),[K])
// CITE 481_ab448a41d8.js @142326 y=e.filter(e=>{var i;return!(null==X?void 0:null===(i=X[e.name])||void 0===i?void 0:i.is_default)}).length>=$;
// CITE 481_ab448a41d8.js @150644 title:y?"\u6700\u591A\u652F\u6301 ".concat($," \u4E2A\u4EBA\u7FA4\u7B56\u7565"):""
// CITE 481_ab448a41d8.js @150987 if(!(i.length>=$+1)){var o=i.findIndex(e=>null==e?void 0:e.is_default);_({key:"strategy_".concat(Date.now()),is_default:!1,cos_ratio_type:h.gJ.double}
// WHAT THE DRAWER GIVES BACK OF A CIRCLE. The page loads a strategy row into its own edit form with `condition_circle_info` taken from the row's circle_condition.condition_circle_info (and
// condition_circle_info_edit as the pending one), without checking it: that is the only place that shows what the platform keeps of the conditions a create sent, and it has never been seen:
// CITE 481_ab448a41d8.js @178706 condition_circle_info:null===(i=e.circle_condition)||void 0===i?void 0:i.condition_circle_info,init_condition_circle_info:null===(t=e.circle_condition)||void 0===t?void 0:t.condition_circle_info,pending_condition_circle_info
// THE READS. getPromotionData: the product list of the form, Object.values(data) (a map or a list), each product's cos_ratio, bool_has_circle_strategy, need_show_subsidy_agreement,
// low_cos_info; empty means 商品状态异常. allKolCosLimit: data.cos_ratio_limit and data.orien_kol_cos_ratio_limit, a map by product id. check/user (开始识别): the answer's four maps are
// keyed by the typed UID, a creator is addable only when it is a key of user_success_result. getStrategyKolList: the creators of a strategy, entries { kol_info }:
// CITE 481_ab448a41d8.js @197968 GetPromotionData({product_id:e.join(","),date_filter:1}).then(i=>{var o,n,r=Object.values(null!==(n=null==i?void 0:i.data)&&void 0!==n?n:{})
// CITE 4318_d53e11fdac.js @132250 AllKolStrategyCosRatioLimit({product_ids:null==d?void 0:d.map(e=>e.product_id).join(","),need_industry_category:!1})
// CITE 4318_d53e11fdac.js @108479 var e={add_users:F.map(e=>({app_id:U,user_id:e.value})),product_ids:S,strategy_id:(null==H?void 0:H.value)||E,is_check_swap:!0}
// CITE 4318_d53e11fdac.js @109611 error:(null===(p=Object.keys((null==e?void 0:null===(x=e.data)||void 0===x?void 0:x.user_success_result)||{}))||void 0===p?void 0:p.includes(null==i?void 0:i.value))?0:1
// CITE 4318_d53e11fdac.js @113992 var e={product_id:ek,strategy_id:eO,page:1,pageSize:eY||eB||eF?2e3:200};eF&&(e.user_info=eL,e.kol_source=eR),Z.buyin_plan_api_serviceClient.GetStrategyKolList(e).then(e=>{var i,n;ed((0,l._)((0,t._)({},et),{[o]:null!==(n=null==e?void 0:null===(i=e.data)||void 0===i?void 0:i.map(e=>(eF&&e.ko
// CITE configs_api_6955da4a9a.js @377933 StrategyCheckUser(e,t){let r=`${this.uriPrefix}/pc/api/strategy/check/user`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}
//
// WHAT IS NOT KNOWN (the open questions, each settled only by a capture or a real answer): the wire form of both bodies; check/user's real answer and whether it has side effects (it is a
// POST the page itself sends on 开始识别 before anything is committed); whether the platform moves a creator out of another designated strategy of the same product (is_check_swap true; the
// page's column is called 策略变更提醒 and its texts are the only place the platform says it); what succ_strategy_count counts for one orient entry or for several strategies; the real bounds;
// the zone end_time is read in; what a new strategy's creators look like in getStrategyKolList (masked or encrypted uids are possible); the effect on the named creators (a notification,
// when it takes effect: the page tags creators 提交后次日0点生效); how a designated strategy is undone (the strategy drawer's 关闭 / 删除; this tool's strategy commands refuse that kind).

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { findRepeatedKey } from '../../write-command.mjs';
import { mismatch as schemaMismatch } from './data-common.mjs';
import { strategyOf } from './promotion-strategy-common.mjs';
import { JSON_HEADERS, SITE } from './promotion-write-common.mjs';

// ---------------------------------------------------------------------------------------------------------------------
// Words, enums, constants

/** cos_ratio_type: the page's `{ fixed: 1, increment: 2, double: 3 }` (smallShop CosRatioType: normal 1, stepped 2, ad_double_cos 3). */
export const TYPE = Object.freeze({ fixed: 1, ladder: 2, double: 3 });
export const TYPE_NAME = Object.freeze({ 1: 'fixed', 2: 'ladder', 3: 'double' });
/** 达人平台 → app_id: 抖音火山 1128, 西瓜头条 13 (the drawer's radio). */
export const APP_ID = Object.freeze({ douyin: 1128, xigua: 13 });
export const PLATFORM_WORDS = Object.freeze({ douyin: '抖音火山', xigua: '西瓜头条' });
/** The end_time the page sends for 长期有效. */
export const LONG_TERM = '3000-01-01 00:00:00';
/** The page's own limits: creators per request (200 unless navigation says otherwise) and its hard cap; the end time's lead. */
export const DEFAULT_UID_LIMIT = 200;
export const HARD_UID_CAP = 2000;
export const MIN_END_LEAD_SECONDS = 180;
/** The create page's cap of circle (人群) strategies in one create (`$ = isEdit ? 30 : 4`; its add button says 最多支持 4 个人群策略). */
export const MAX_CIRCLES = 4;
/** The page's own sentence for why 公开分层佣金 has no end time (the tooltip of the disabled 设置结束时间 button). */
export const PUBLIC_NO_END = '佣金策略为公开分层佣金时不允许设置结束时间';
/** low_cos_config.low_cos_status of the shop's switches: the page's LowCosStatus { WarningPeriod: 1, EffectPeriod: 2 }. */
export const LOW_COS = Object.freeze({ warning: 1, effect: 2 });
/** 投放内容要求 (double commission only): 1 真人出镜, 2 本人口播, 3 必须原创 (smallShop AdRequirementType). */
export const AD_REQUIREMENTS = Object.freeze({ 1: '真人出镜', 2: '本人口播', 3: '必须原创' });
const AD_BY_WORD = Object.freeze(Object.fromEntries(Object.entries(AD_REQUIREMENTS).map(([k, w]) => [w, Number(k)])));
/** 创建策略的 kol_source: UID添加 (smallShop KolSource.UidAdd). */
export const KOL_SOURCE_UID = 1;

/** SCHEMA_MISMATCH for an answer nobody has ever seen: the words say so, so that the first real run explains itself. */
const mismatch = (what, detail) => schemaMismatch(what, `${detail} (no answer of this request has ever been captured: the contract is the page code's reading of it)`);

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isDigits = (v) => typeof v === 'string' && /^\d{1,32}$/.test(v);

// ---------------------------------------------------------------------------------------------------------------------
// Requests (pure)

function postJson(path, body) {
    return buildRequest({ site: SITE, path, method: 'POST', body, headers: JSON_HEADERS.map(([k, v]) => [k, v]) });
}
export const STRATEGY_CREATE_PATH = '/pc/api/strategy/create';
export const CHECK_USER_PATH = '/pc/api/strategy/check/user';

/**
 * StrategyCreate of the 指定达人佣金 mode (the layered builder `h`). `values` is one { ratio, bar, second } per product, in the order of `productIds` (ratio: the commission / 日常佣金 /
 * 默认佣金率; bar: the ladder's threshold, second: 投放期佣金 or 升佣后佣金率; both null where the type has none); `creators` is [{ uid (the typed text), appId }]; `ad` the 投放内容要求
 * list (used for a double commission only); `endTime` the text. The page's strategy_source / source keys (from its own URL) are never present here: the page the tool stands in for was opened
 * without them.
 */
export function orientCreateBody({ productIds, creators, type, values, ad, endTime }) {
    const fixed = type === TYPE.fixed;
    const double = type === TYPE.double;
    const adList = double ? (ad ?? []) : [];
    const num = (v) => (v === null || v === undefined ? null : v); // the page's Number(undefined) is NaN, which JSON writes as null
    return {
        is_check_swap: true,
        product_ids: productIds.join(','),
        all_kol_strategy: {},
        condition_circle_strategy: [],
        orient_kol_strategy: [{
            user_info: creators.map((c) => ({ user_id: String(c.uid), app_id: c.appId, kol_source: KOL_SOURCE_UID })),
            cos_ratio: values.map((v) => ({ cos_ratio: v.ratio, ladder_bar: fixed ? 0 : num(v.bar), ladder_cos_ratio: fixed ? 0 : num(v.second), cos_ratio_type: type, ad_requirement: adList })),
            cos_ratio_info: values.map((v) => ({ cos_ratio: v.ratio, ladder_cos_ratio: fixed ? 0 : num(v.second), cos_ratio_type: type, ad_requirement: adList })),
            end_time: endTime,
        }],
    };
}
export const orientCreateRequest = (args) => postJson(STRATEGY_CREATE_PATH, orientCreateBody(args));

/** The page's `c`: one strategy's commission info (the same value for every product of the request). */
const commissionInfo = (type, ratio, second, ad) => ({
    cos_ratio: Number(ratio), ladder_cos_ratio: type === TYPE.fixed ? 0 : Number(second), cos_ratio_type: Number(type), ad_requirement: type === TYPE.double && ad !== null && ad !== undefined ? ad : [],
});

/**
 * StrategyCreate of the 公开分层佣金 mode (the layered builder `v`): `count` products named by `productIds` (the page's strategyProductCount), `def` the default (其余达人) strategy
 * { type, ratio, second } or null (and only an "editable" default is sent: `mode`), `circles` [{ info (condition_circle_info), type, ratio, second }], `ad` the list every double strategy
 * of the request carries. One value for every product — the page's builder has no per-product branch. The circles' end_time is ALWAYS the long-term constant: the page's public mode has
 * no end time (its 设置结束时间 button is disabled), so its submit passes the constant, and this builder takes no end.
 */
export function publicLayeredBody({ productIds, mode, def, circles, ad }) {
    const n = productIds.length;
    return {
        is_check_swap: true,
        product_ids: productIds.join(','),
        all_kol_strategy: mode === 'editable' && def
            ? { is_create: true, cos_ratio: Array.from({ length: n }, () => Number(def.ratio)), cos_ratio_info: Array.from({ length: n }, () => commissionInfo(def.type, def.ratio, def.second, ad)) }
            : {},
        orient_kol_strategy: [],
        condition_circle_strategy: circles.map((e) => ({
            condition_circle_info: e.info,
            cos_ratio: Array.from({ length: n }, () => Number(e.ratio)),
            cos_ratio_info: Array.from({ length: n }, () => commissionInfo(e.type, e.ratio, e.second, ad)),
            end_time: LONG_TERM,
        })),
    };
}
export const publicLayeredRequest = (args) => postJson(STRATEGY_CREATE_PATH, publicLayeredBody(args));

/**
 * 开始识别: POST /pc/api/strategy/check/user, { add_users: [{ app_id, user_id }], product_ids (the run's whole product list, as a comma-joined text), is_check_swap: true } (no strategy_id in a create).
 * The 添加达人 drawer of the EDIT page sends the strategy it edits too — { add_users, product_ids, strategy_id, is_check_swap } in that key order (`strategyId`; the drawer is given
 * `strategyId: isEdit ? strategyId : undefined`, and `strategy_id: selected?.value || strategyId` is the page's own line):
 * CITE 4318_d53e11fdac.js @108479 var e={add_users:F.map(e=>({app_id:U,user_id:e.value})),product_ids:S,strategy_id:(null==H?void 0:H.value)||E,is_check_swap:!0}
 * CITE 4318_d53e11fdac.js @130777 b.ZP,{productId:ek,visible:ec,setVisible:eu,onOk:eG,strategyId:eY?en:void 0}
 */
export const checkUserRequest = ({ appId, uids, productIds, strategyId }) => postJson(CHECK_USER_PATH, {
    add_users: uids.map((uid) => ({ app_id: appId, user_id: uid })), product_ids: productIds.join(','),
    ...(strategyId === undefined || strategyId === null ? {} : { strategy_id: strategyId }), is_check_swap: true,
});
/** GET /pc/api/strategy/getPromotionData?product_id=<csv>&date_filter=1 — the product list of the create form. */
export const promotionDataRequest = (productIds) => buildRequest({ site: SITE, path: '/pc/api/strategy/getPromotionData', query: { product_id: productIds.join(','), date_filter: '1' } });
/** GET /pc/api/strategy/allKolCosLimit?product_ids=<csv>&need_industry_category=false — the commission limits of the products. */
export const cosLimitRequest = (productIds) => buildRequest({ site: SITE, path: '/pc/api/strategy/allKolCosLimit', query: { product_ids: productIds.join(','), need_industry_category: 'false' } });
/** GET /pc/api/strategy/getStrategyKolList?product_id&strategy_id&page=1&pageSize=2000 — the creators of one strategy (the page's edit flow asks 2000). */
export const kolListRequest = (productId, strategyId) => buildRequest({
    site: SITE, path: '/pc/api/strategy/getStrategyKolList', query: { product_id: productId, strategy_id: strategyId, page: '1', pageSize: '2000' },
});
export const NAVIGATION_PATH = '/pc/api/strategy/navigation';
/** GET /square_pc_api/square/filter?type=1&req_scene=10007 — the strategy circle's filter (the scene of `buyin author-filters --scene strategy`). */
export const filterRequest = () => buildRequest({ site: SITE, path: '/square_pc_api/square/filter', query: { type: '1', req_scene: '10007' } });

// ---------------------------------------------------------------------------------------------------------------------
// Usage-level parsing: nothing is made or read before these pass

/** A whole number written as digits (or a whole JSON number): the value, or a usage error naming `where`. */
export function wholeNumber(v, where, { min = 0, max = 100 } = {}) {
    const text = typeof v === 'number' ? (Number.isSafeInteger(v) ? String(v) : '') : typeof v === 'string' ? v.trim() : '';
    if (!/^(0|[1-9]\d{0,9})$/.test(text)) throw usageError(`${where}: must be a whole number from ${min} to ${max} (got ${typeof v === 'string' ? JSON.stringify(v.slice(0, 40)) : String(v).slice(0, 40)})`);
    const n = Number(text);
    if (n < min || n > max) throw usageError(`${where}: must be a whole number from ${min} to ${max} (got ${n})`);
    return n;
}

/**
 * A commission as the flows take it. `to`: a whole percent ("25" or 25 → fixed), "20/30" (日常佣金 / 投放期佣金 → double) or, with `allowLadder`, { base, bar, to } (默认佣金率, 升佣门槛订单量,
 * 升佣后佣金率 → ladder). Returns { type, ratio, bar, second } (bar and second null where the type has none). The page's ranges that need no read are checked here (a ladder's default
 * 1-79, its threshold 1-100000, its upgraded value above the default); the ranges that need the products' limits are checked after the reads.
 */
export function parseCommission(to, where, { allowLadder = true } = {}) {
    if (isObject(to)) {
        if (!allowLadder) throw usageError(`${where}: a ladder commission is not offered here`);
        const keys = Object.keys(to);
        const extra = keys.filter((k) => !['base', 'bar', 'to'].includes(k));
        if (extra.length > 0 || !['base', 'bar', 'to'].every((k) => keys.includes(k))) {
            throw usageError(`${where}: a ladder commission is { "base": <默认佣金率>, "bar": <升佣门槛订单量>, "to": <升佣后佣金率> } and nothing else${extra.length ? ` (unknown key(s): ${extra.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')})` : ''}`);
        }
        const base = wholeNumber(to.base, `${where}.base`, { min: 1, max: 79 });
        const bar = wholeNumber(to.bar, `${where}.bar`, { min: 1, max: 100000 });
        const second = wholeNumber(to.to, `${where}.to`, { min: 1, max: 100 });
        if (second <= base) throw usageError(`${where}: the upgraded commission (${second}) must be above the default (${base}) — the page: 升佣后的佣金率不得小于升佣前`);
        return { type: TYPE.ladder, ratio: base, bar, second };
    }
    const text = typeof to === 'number' ? String(to) : typeof to === 'string' ? to.trim() : '';
    const pair = /^(\d{1,3})\s*\/\s*(\d{1,3})$/.exec(text);
    if (pair) {
        return { type: TYPE.double, ratio: wholeNumber(pair[1], `${where} (日常佣金)`), bar: null, second: wholeNumber(pair[2], `${where} (投放期佣金)`) };
    }
    return { type: TYPE.fixed, ratio: wholeNumber(to, where), bar: null, second: null };
}

/** The one-line words of a parsed commission. */
export function commissionWords(c) {
    if (c.type === TYPE.fixed) return `fixed commission ${c.ratio}%`;
    if (c.type === TYPE.double) return `double commission ${c.ratio}% (日常) / ${c.second}% (投放期)`;
    return `ladder commission: default ${c.ratio}%, ${c.second}% from ${c.bar} orders`;
}
/** The text two parsed commissions are compared as. */
export const commissionKey = (c) => `${c.type}:${c.ratio}:${c.bar ?? '-'}:${c.second ?? '-'}`;

/** UIDs from `--uid` (or an agreement's "uids"): digits only, comma / space separated, no duplicate, at least one, never more than 2000. Returns the typed texts. */
export function parseUids(source, where = '--uid') {
    const list = Array.isArray(source)
        ? source.map((x, i) => {
            if (typeof x === 'number') {
                if (!Number.isSafeInteger(x) || x < 0) throw usageError(`${where}[${i}]: a number that is too large to be read exactly — write a UID as text`);
                return String(x);
            }
            if (typeof x !== 'string') throw usageError(`${where}[${i}]: a UID must be text of digits`);
            return x.trim();
        })
        : String(source ?? '').split(/[,\s]+/).filter((x) => x !== '');
    if (list.length === 0) throw usageError(`${where} needs at least one UID (digits only, comma or space separated)`);
    for (const uid of list) if (!/^\d+$/.test(uid)) throw usageError(`${where}: "${uid.slice(0, 40)}" is not a UID (digits only: the page's own check, UID格式错误)`);
    if (new Set(list).size !== list.length) throw usageError(`${where} names the same UID twice`);
    if (list.length > HARD_UID_CAP) throw usageError(`${where} names ${list.length} UIDs; the page never takes more than ${HARD_UID_CAP} for one designated strategy`);
    return list;
}

/** 投放内容要求 from `--ad-requirement` (or an agreement's "adRequirement"): the numbers 1, 2, 3 or the page's words 真人出镜, 本人口播, 必须原创 (comma separated, or a list); sorted, without repeats. */
export function parseAdRequirement(source, where = '--ad-requirement') {
    const items = Array.isArray(source) ? source : String(source ?? '').split(/[,，\s]+/).filter((x) => x !== '');
    if (items.length === 0) throw usageError(`${where} needs at least one of 1 (真人出镜), 2 (本人口播), 3 (必须原创)`);
    const out = new Set();
    for (const item of items) {
        const text = typeof item === 'number' ? String(item) : typeof item === 'string' ? item.trim() : '';
        let value;
        if (/^[123]$/.test(text)) value = Number(text);
        else if (Object.hasOwn(AD_BY_WORD, text)) value = AD_BY_WORD[text];
        else throw usageError(`${where}: ${JSON.stringify(String(item).slice(0, 40))} is not a 投放内容要求: use 1 真人出镜, 2 本人口播, 3 必须原创 (the numbers or the words)`);
        out.add(value);
    }
    return [...out].sort((a, b) => a - b);
}
export const adWords = (list) => (list.length === 0 ? 'none' : list.map((v) => `${v} ${AD_REQUIREMENTS[v]}`).join(', '));

/** "YYYY-MM-DD HH:mm:ss" (Beijing time) as the UTC milliseconds it stands for, or null for text that is not a real date and time. */
export function beijingTextToMs(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
    if (!m) return null;
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    const ms = Date.UTC(y, mo - 1, d, h, mi, s);
    const back = new Date(ms);
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h || back.getUTCMinutes() !== mi || back.getUTCSeconds() !== s) return null;
    return ms - 8 * 3600e3;
}

/**
 * The end of a strategy: `long` (or nothing: 长期有效, "3000-01-01 00:00:00") or "YYYY-MM-DD HH:mm:ss" in Beijing time, at least three minutes after `nowMs` (the page: 结束时间需大于当前时间3分钟).
 * Returns { text, long }.
 */
export function parseEnd(source, nowMs, where = '--end') {
    if (source === undefined || source === null) return { text: LONG_TERM, long: true };
    const text = typeof source === 'string' ? source.trim() : '';
    if (text === 'long' || text === LONG_TERM) return { text: LONG_TERM, long: true };
    const ms = beijingTextToMs(text);
    if (ms === null) throw usageError(`${where}: must be "long" or a date and time like "2026-12-31 23:59:59" (Beijing time; got ${JSON.stringify(String(source).slice(0, 40))})`);
    const late = endLeadWords(text, nowMs);
    if (late !== null) throw usageError(`${where}: ${late}`);
    return { text, long: false };
}

/**
 * The page's rule for a dated end ("YYYY-MM-DD HH:mm:ss", Beijing time) against the clock `nowMs`: null when it is at least three minutes ahead, else the words of the refusal (the page:
 * 结束时间需大于当前时间3分钟). The end is checked when the input is read and AGAIN just before the send (the request waits for reads in between; the clock moves on).
 */
export function endLeadWords(text, nowMs) {
    const ms = beijingTextToMs(text);
    if (ms === null) return `${text} is not a date and time`;
    if (ms - nowMs >= MIN_END_LEAD_SECONDS * 1000) return null;
    return `${text} is less than ${MIN_END_LEAD_SECONDS / 60} minutes from now (Beijing time); the page: 结束时间需大于当前时间3分钟`;
}

/**
 * The end of the 公开分层佣金 mode: the page has none (its 设置结束时间 button is disabled and the circles carry the long-term constant), so only "long" — or nothing, or the constant
 * itself — is taken, and anything else is a usage error in the page's own words. Returns { text, long: true }.
 */
export function publicEndOf(source, where = '--end') {
    if (source === undefined || source === null) return { text: LONG_TERM, long: true };
    const text = typeof source === 'string' ? source.trim() : '';
    if (text === 'long' || text === LONG_TERM) return { text: LONG_TERM, long: true };
    throw usageError(`${where}: ${PUBLIC_NO_END} (the page's 设置结束时间 button is disabled in the 公开分层佣金 mode and the circles always carry the long-term end ${LONG_TERM}); leave ${where} out or give "long"`);
}

// ---------------------------------------------------------------------------------------------------------------------
// The agreement file of these flows: the same strictness as readAgreement (write-command.mjs), with the shared parts and richer targets

const AGREEMENT_ID = /^[1-9]\d{0,31}$/;
const exactNumber = (v) => Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v));

/** The names an error lists: the first three, each cut, and how many more. */
function namedKeys(keys) {
    const cut = (k) => (k.length > 40 ? `${k.slice(0, 40)}…` : k);
    return `${keys.slice(0, 3).map(cut).join(', ')}${keys.length > 3 ? ` (and ${keys.length - 3} more)` : ''}`;
}

/**
 * The written agreement of a layered create, read from a file: { data (the parsed top-level object), targets: [{ id, to, note }] }. Strict like readAgreement: a regular file of at most 1 MB,
 * valid JSON, no key written twice anywhere, the top level an object with only `topKeys`, `targets` a non-empty list of at most `max` objects with only id / to / note, ids canonical and
 * unique, `to` present where `requireTo` (a text, a number or — for a ladder — an object), notes text, numbers exact. An unknown key is refused (a typo must not silently drop what it stands
 * for). The file's content is never echoed in an error beyond a short name.
 */
export function readLayeredAgreement(file, { topKeys, max = 50, requireTo = true } = {}) {
    let text;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 1_000_000) throw usageError(`--agreement ${file}: not a regular file of at most 1 MB`);
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err?.exitCode === 2) throw err;
        throw usageError(`cannot read --agreement ${file} (${err?.code ?? 'error'})`);
    }
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        throw usageError(`--agreement ${file} is not valid JSON`);
    }
    let repeated;
    try {
        repeated = findRepeatedKey(text);
    } catch {
        throw usageError(`--agreement ${file} is nested more deeply than an agreement can be, so it cannot be checked for repeated keys`);
    }
    if (repeated) throw usageError(`--agreement ${file} names the same key twice in ${repeated.target === null ? 'the top level or a part of it' : `target ${repeated.target}`} (JSON keeps only the last one)`);
    if (!isObject(data)) throw usageError('the agreement must be an object with the shared parts and a "targets" list');
    const extra = Object.keys(data).filter((k) => !topKeys.includes(k));
    if (extra.length > 0) throw usageError(`the agreement has unknown top-level key(s): ${namedKeys(extra)} (allowed: ${topKeys.join(', ')})`);
    const targets = data.targets;
    if (!Array.isArray(targets) || targets.length === 0) throw usageError('the agreement lists no targets ({ "targets": [ { "id": "…", "to": … } ] })');
    if (targets.length > max) throw usageError(`the agreement lists ${targets.length} targets; this write takes at most ${max} at a time`);
    const seen = new Set();
    return {
        data,
        targets: targets.map((t, i) => {
            if (!isObject(t)) throw usageError(`agreement target ${i} is not an object`);
            const unknown = Object.keys(t).filter((k) => !['id', 'to', 'note'].includes(k));
            if (unknown.length > 0) throw usageError(`agreement target ${i} has unknown key(s): ${namedKeys(unknown)} (allowed: id, to, note — a create has no current value, so there is no "from")`);
            const id = typeof t.id === 'number' ? (Number.isSafeInteger(t.id) ? String(t.id) : null) : t.id;
            if (typeof id !== 'string' || !AGREEMENT_ID.test(id)) throw usageError(`agreement target ${i}: "id" must be an id (digits without leading zeros, as a string)`);
            if (seen.has(id)) throw usageError(`agreement names id ${id} twice`);
            seen.add(id);
            const hasTo = t.to !== undefined && t.to !== null;
            if (requireTo && !hasTo) throw usageError(`agreement target ${id}: "to" (the requested commission) is required`);
            if (hasTo && !(typeof t.to === 'string' || typeof t.to === 'number' || isObject(t.to))) throw usageError(`agreement target ${id}: "to" must be a number, a text like "20/30" or a ladder object`);
            if (typeof t.to === 'number' && !exactNumber(t.to)) throw usageError(`agreement target ${id}: "to" is not a number that can be read exactly`);
            if (t.note !== undefined && typeof t.note !== 'string') throw usageError(`agreement target ${id}: "note" must be text`);
            return { id, to: hasTo ? t.to : null, note: t.note ?? null };
        }),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The page's bounds

/** The page's `oL`: the cap of one 指定达人 limit entry — the activity cap (activity_upper_limit / 100, 80 without one) when upper_limit_type is 2, else upper_limit, else 80. */
export function entryCap(entry) {
    if (entry?.upperType === 2) return entry.activityUpper ? entry.activityUpper / 100 : 80;
    return entry?.upper ?? 80;
}

/** The entry the unified form takes its cap from (`ee`): of the entries with upper_limit_type 2, the one with the smallest activity_upper_limit (the first of equals). */
function activityEntry(entries) {
    const typed = entries.filter((e) => e.upperType === 2);
    if (typed.length === 0) return undefined;
    return typed.reduce((acc, e) => ((e.activityUpper ?? 0) < (acc.activityUpper ?? 0) ? e : acc), typed[0]);
}

/** What a per-product (分别设置) range says when the page has nothing to take a value from: the page's validator rejects every value. */
const NO_ENTRY_WORDS = "the page's per-product form (分别设置) has no range to take a value from for it — its minimum is undefined, so its validator rejects every value (请输入undefined-80范围内的佣金率) and the page "
    + 'would not submit; give the products one and the same value to use the unified form (统一设置), whose range does not need the product\'s limit entry';
const NO_UPPER_WORDS = "the limit entry has no upper_limit: the page's per-product form takes a double commission's second value's maximum from it (undefined here, so its validator rejects every value) and the page would not submit";

/**
 * The ranges the page applies to a 指定达人 commission, as { ratio, second, bar } = { min, max } (second and bar null where the type has none) and `source` (words). A range may instead be
 * { missing: words }: the page has no range for that value and its validator rejects every value (see NO_ENTRY_WORDS). `mode` 'same' is the page's 统一设置 (every product has the same value:
 * min 0, the smallest activity cap of the products, 80 without one), 'different' its 分别设置 (this product's own limit entry; a product WITHOUT an entry has no range for a fixed or a double
 * commission — its minimum is undefined — while a ladder's own 1 to 79 and the cap's fallback 80 stay). `entry` is the product's orien_kol_cos_ratio_limit entry or undefined; `entries` all of them
 * (the unified cap).
 */
export function orientBounds({ type, mode, entry, entries, ratio }) {
    let cap;
    let min;
    let secondMax;
    let source;
    let noEntry = false;
    if (mode === 'same') {
        const ee = activityEntry(entries);
        cap = ee === undefined ? 80 : entryCap(ee);
        min = 0;
        secondMax = 80;
        source = ee === undefined ? "the page's unified form: 0 to 80" : `the page's unified form: 0 to the activity cap ${cap}`;
    } else if (entry === undefined) {
        // the page's per-product form: the cap falls back to 80 (oL), the minimum (B[product]?.lower_limit) does not, and the double commission's second maximum (the raw upper_limit) does not either
        noEntry = true;
        cap = 80;
        min = null;
        secondMax = null;
        source = 'no limit entry for this product (orien_kol_cos_ratio_limit)';
    } else {
        cap = entryCap(entry);
        min = entry.lower;
        secondMax = entry.upper;
        source = `this product's limit entry: ${min} to ${cap}`;
    }
    if (type === TYPE.fixed) return { ratio: noEntry ? { missing: NO_ENTRY_WORDS } : { min, max: cap }, second: null, bar: null, source };
    if (type === TYPE.double) {
        const second = noEntry ? { missing: NO_ENTRY_WORDS } : secondMax === null ? { missing: NO_UPPER_WORDS } : { min, max: secondMax };
        return { ratio: noEntry ? { missing: NO_ENTRY_WORDS } : { min, max: cap }, second, bar: null, source };
    }
    // a ladder: the unified form's validator takes the default from 1 to 79 whatever the cap, the per-product table from 1 to the cap less one; the threshold 1 to 100000; the upgraded value
    // above the default (the page: 升佣后的佣金率不得小于升佣前) up to the cap
    return { ratio: { min: 1, max: mode === 'same' ? 79 : cap - 1 }, bar: { min: 1, max: 100000 }, second: { min: (ratio ?? 0) + 1, max: cap }, source };
}

/** The values of a parsed commission the page's low-commission wrapper looks at, as [name, value]: the commission, or the daily and the launch-period value, or the ladder's default and upgraded value. */
const commissionValues = (c) => [
    [c.type === TYPE.double ? '日常佣金' : c.type === TYPE.ladder ? '默认佣金率' : 'the commission', c.ratio],
    ...(c.second !== null ? [[c.type === TYPE.double ? '投放期佣金' : '升佣后佣金率', c.second]] : []),
];

/** The page's floor `U` / `eo`: the highest low_cos_limit over the products of the form (1 for a product without one, 1 with no product). `lowCosLimits` is one number or null per product. */
export const lowFloorOf = (lowCosLimits) => (lowCosLimits.length > 0 ? Math.max(...lowCosLimits.map((x) => x ?? 1)) : 1);

/**
 * What the page's low-commission wrapper does with a commission value: { mode, floor, status } — 'refuse' in the shop's low-commission EFFECT period (low_cos_status 2: a value below the
 * floor is rejected, 最低佣金N%), 'warn' in its WARNING period (status 1: the page only warns), 'none' in any other state. `status` is low_cos_config.low_cos_status of the shop's switches.
 */
export function lowCosRule(status, lowCosLimits) {
    return { status, floor: lowFloorOf(lowCosLimits), mode: status === LOW_COS.effect ? 'refuse' : status === LOW_COS.warning ? 'warn' : 'none' };
}

/**
 * The refusals (texts) of a parsed commission against ranges from orientBounds or publicBounds-shaped { ratio, second, bar } and the low-commission rule (lowCosRule, optional); [] when it is
 * inside. As in the page the range is judged first and the floor only for a value that passed it.
 */
export function boundProblems(c, bounds, rule = null) {
    const out = [];
    const check = (name, value, range, floored) => {
        if (range === null || range === undefined) return;
        if (range.missing !== undefined) { out.push(`${name} ${value}: ${range.missing}`); return; }
        if (value < range.min || value > range.max) { out.push(`${name} ${value} is outside the page's range ${range.min}-${range.max}`); return; }
        if (floored && rule !== null && rule.mode === 'refuse' && value < rule.floor) {
            out.push(`${name} ${value} is below the low-commission minimum ${rule.floor}: the shop is in its low-commission effect period (low_cos_status 2) and the page rejects it (最低佣金${rule.floor}%)`);
        }
    };
    check(c.type === TYPE.double ? '日常佣金' : c.type === TYPE.ladder ? '默认佣金率' : 'the commission', c.ratio, bounds.ratio, true);
    if (c.second !== null) check(c.type === TYPE.double ? '投放期佣金' : '升佣后佣金率', c.second, bounds.second, true);
    if (c.bar !== null) check('升佣门槛订单量', c.bar, bounds.bar, false);
    return out;
}

/** The warnings (texts) of a parsed commission against the low-commission rule in the shop's WARNING period (the page only warns there); [] in any other state or when nothing is below the floor. */
export function floorWarnings(c, rule) {
    if (rule === null || rule === undefined || rule.mode !== 'warn') return [];
    return commissionValues(c).filter(([, value]) => value < rule.floor)
        .map(([name, value]) => `${name} ${value} is below the low-commission minimum ${rule.floor}: the shop is in its low-commission warning period (low_cos_status 1), where the page only warns (未达到最低佣金门槛 … 建议调整至${rule.floor}%以上)`);
}

/**
 * The ranges every strategy row of the 公开分层佣金 mode takes: the highest lower_limit to the lowest upper_limit over the products' cos_ratio_limit entries, or — with no entry — the highest
 * low_cos_limit of the products (1 for a product without one) to 80. `limits` is the entries (as readCosLimits gives them), `lowCosLimits` one number or null per product.
 */
export function publicBounds(limits, lowCosLimits) {
    if (limits.length > 0) {
        const min = Math.max(...limits.map((e) => e.lower));
        const max = Math.min(...limits.map((e) => e.upper));
        return { ratio: { min, max }, second: { min, max }, bar: null, source: `the products' cos_ratio_limit: ${min} to ${max}` };
    }
    const min = lowCosLimits.length > 0 ? Math.max(...lowCosLimits.map((x) => x ?? 1)) : 1;
    return { ratio: { min, max: 80 }, second: { min, max: 80 }, bar: null, source: `no cos_ratio_limit answered: the highest low-commission minimum (${min}) to 80` };
}

/** The page's rule for which products the 公开分层佣金 mode is offered for (module 589878 `Z`): { mode: 'editable' | 'readonly' | 'blocked', why }. `rows`: [{ productId, cosRatio, hasCircle }]. */
export function publicModeOf(rows) {
    const withCircles = rows.filter((r) => r.hasCircle);
    if (withCircles.length > 0) {
        return { mode: 'blocked', why: `product${withCircles.length > 1 ? 's' : ''} ${withCircles.map((r) => r.productId).join(', ')} already ${withCircles.length > 1 ? 'have' : 'has'} circle strategies (bool_has_circle_strategy): the page disables 公开分层佣金 then (商品已设置公开招募佣金，仅支持新增指定达人); designated creators stay possible with "buyin promotion-strategy-create-designated"` };
    }
    const has = rows.filter((r) => r.cosRatio > -1);
    if (has.length === rows.length) return { mode: 'readonly', why: 'every product already has a public commission (cos_ratio above -1): its default (其余达人) strategy is read-only here' };
    if (has.length === 0) return { mode: 'editable', why: 'no product has a public commission and none has circles: the default (其余达人) strategy is editable' };
    return {
        mode: 'blocked',
        why: `the selection is mixed — product${has.length > 1 ? 's' : ''} ${has.map((r) => r.productId).join(', ')} ${has.length > 1 ? 'have' : 'has'} a public commission and the others have none: the page disables 公开分层佣金 for a mixed selection; run the two groups apart`,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// Strict readers (no answer of any of them has ever been seen)

/**
 * getPromotionData: { data: map or list of the products of the form }. `required` names what this caller decides on, each of which must then be present with its type:
 * 'subsidy' (need_show_subsidy_agreement, true / false), 'circle' (bool_has_circle_strategy, true / false), 'cos' (cos_ratio, a number). product_id is always required (a text of digits).
 * need_show_subsidy_agreement is the exception: the page reads it by truthiness (`some(e => e?.need_show_subsidy_agreement)`), and the first real answer (2026-10-21, a product that needs no
 * agreement) does not carry the key at all — so an ABSENT flag is the page's false; a present one must still be true or false.
 * Returns { byProduct: Map(id → { productId, needsAgreement, hasCircle, cosRatio, lowCosLimit }), order, answered }.
 */
export async function readPromotionData(t, productIds, { required = [] } = {}) {
    const what = '推广策略 getPromotionData';
    const json = await readJson(t, SITE, promotionDataRequest(productIds), { what });
    const data = json?.data;
    if (data === null || typeof data !== 'object') throw mismatch(what, `"data" is ${kindOf(data)}, not an object (a map of the products) or a list`);
    const rows = Object.values(data);
    const byProduct = new Map();
    const order = [];
    rows.forEach((row, i) => {
        if (!isObject(row)) throw mismatch(what, `product ${i} is ${kindOf(row)}, not an object`);
        if (!isDigits(row.product_id)) throw mismatch(what, `product ${i} has "product_id" as ${kindOf(row.product_id)}, not a text of digits`);
        if (byProduct.has(row.product_id)) throw mismatch(what, `product ${row.product_id} is listed twice`);
        const flag = (key, wanted) => {
            const v = row[key];
            if (v === undefined || v === null) {
                if (wanted) throw mismatch(what, `product ${row.product_id} has no "${key}" (true or false): this command decides on it and reads no absence as a default`);
                return null;
            }
            if (typeof v !== 'boolean') throw mismatch(what, `product ${row.product_id} has "${key}" as ${kindOf(v)}, not true or false`);
            return v;
        };
        const number = (key, wanted) => {
            const v = row[key];
            if (v === undefined || v === null) {
                if (wanted) throw mismatch(what, `product ${row.product_id} has no "${key}" (a number): this command decides on it and reads no absence as a default`);
                return null;
            }
            if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(what, `product ${row.product_id} has "${key}" as ${kindOf(v)}, not a number`);
            return v;
        };
        let lowCosLimit = null;
        if (row.low_cos_info !== undefined && row.low_cos_info !== null) {
            if (!isObject(row.low_cos_info)) throw mismatch(what, `product ${row.product_id} has "low_cos_info" as ${kindOf(row.low_cos_info)}, not an object`);
            const limit = row.low_cos_info.low_cos_limit;
            if (limit !== undefined && limit !== null) {
                if (typeof limit !== 'number' || !Number.isFinite(limit)) throw mismatch(what, `product ${row.product_id} has "low_cos_info.low_cos_limit" as ${kindOf(limit)}, not a number`);
                lowCosLimit = limit;
            }
        }
        byProduct.set(row.product_id, {
            productId: row.product_id, needsAgreement: flag('need_show_subsidy_agreement', false) ?? false, hasCircle: flag('bool_has_circle_strategy', required.includes('circle')),
            cosRatio: number('cos_ratio', required.includes('cos')), lowCosLimit,
        });
        order.push(row.product_id);
    });
    return { byProduct, order, answered: rows.length };
}

/**
 * allKolCosLimit: data.cos_ratio_limit (the public limits) and data.orien_kol_cos_ratio_limit (the designated ones), each a map by product id; a map the answer leaves out is empty (the page
 * reads `?? {}`; every entry is then absent and the page's fallback ranges apply), a map of another type is SCHEMA_MISMATCH. An entry must be an object with a numeric lower_limit (and, for
 * the public map, upper_limit); upper_limit (designated), upper_limit_type and activity_upper_limit are numbers when present. Returns { public: Map, orient: Map } of
 * { lower, upper, upperType, activityUpper }.
 */
export async function readCosLimits(t, productIds) {
    const what = '推广策略 allKolCosLimit';
    const json = await readJson(t, SITE, cosLimitRequest(productIds), { what });
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const mapOf = (key, upperRequired) => {
        const v = data[key];
        const out = new Map();
        if (v === undefined || v === null) return out;
        if (!isObject(v)) throw mismatch(what, `"data.${key}" is ${kindOf(v)}, not an object (a map by product id)`);
        for (const [id, e] of Object.entries(v)) {
            if (!isObject(e)) throw mismatch(what, `"data.${key}.${id.slice(0, 40)}" is ${kindOf(e)}, not an object`);
            const num = (name, wanted) => {
                const x = e[name];
                if (x === undefined || x === null) {
                    if (wanted) throw mismatch(what, `"data.${key}.${id.slice(0, 40)}" has no "${name}" (a number): the page's ranges need it`);
                    return null;
                }
                if (typeof x !== 'number' || !Number.isFinite(x)) throw mismatch(what, `"data.${key}.${id.slice(0, 40)}.${name}" is ${kindOf(x)}, not a number`);
                return x;
            };
            out.set(id, { lower: num('lower_limit', true), upper: num('upper_limit', upperRequired), upperType: num('upper_limit_type', false), activityUpper: num('activity_upper_limit', false) });
        }
        return out;
    };
    return { public: mapOf('cos_ratio_limit', true), orient: mapOf('orien_kol_cos_ratio_limit', false) };
}

/**
 * check/user (开始识别): the answer's maps — user_result_info (a text per UID), user_info (an object per UID), user_success_result (a text per UID: the 策略变更提醒), user_error_result (a list
 * of { product_id, error_reason, url, confirm_text } per UID) — are keyed by the typed UID; a map the answer leaves out is empty (the page reads `|| {}`, and an empty user_success_result makes
 * every creator not addable: the refusing direction), a map of another type, a text that is not a text or an error list that is not a list is SCHEMA_MISMATCH. A creator is addable only
 * when it is a key of user_success_result. Returns { verdicts: [{ uid, addable, reminder, reason, named, errors: [{ productId, reason, url, confirmText }] }] } in the order of `uids`.
 */
export async function readCheckUser(t, { appId, uids, productIds, strategyId }) {
    const what = '推广策略 check/user (开始识别)';
    const json = await readJson(t, SITE, checkUserRequest({ appId, uids, productIds, strategyId }), { what });
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const mapOf = (key, valueRule, ruleWords) => {
        const v = data[key];
        if (v === undefined || v === null) return {};
        if (!isObject(v)) throw mismatch(what, `"data.${key}" is ${kindOf(v)}, not an object (a map by the typed UID)`);
        for (const [uid, x] of Object.entries(v)) if (!valueRule(x)) throw mismatch(what, `"data.${key}.${uid.slice(0, 40)}" is ${kindOf(x)}, not ${ruleWords}`);
        return v;
    };
    const isText = (x) => typeof x === 'string';
    const info = mapOf('user_result_info', isText, 'a text');
    const named = mapOf('user_info', isObject, 'an object');
    const success = mapOf('user_success_result', isText, 'a text');
    const errors = mapOf('user_error_result', (x) => Array.isArray(x) && x.every(isObject), 'a list of objects');
    const text = (x) => (typeof x === 'string' && x.trim() !== '' ? x : null);
    return {
        verdicts: uids.map((uid) => ({
            uid,
            addable: Object.hasOwn(success, uid),
            reminder: Object.hasOwn(success, uid) ? text(success[uid]) : null,
            reason: Object.hasOwn(info, uid) ? text(info[uid]) : null,
            named: Object.hasOwn(named, uid),
            errors: Object.hasOwn(errors, uid)
                ? errors[uid].map((e) => ({ productId: typeof e.product_id === 'string' ? e.product_id : null, reason: text(e.error_reason), url: text(e.url), confirmText: text(e.confirm_text) }))
                : [],
        })),
    };
}

/**
 * getStrategyKolList: { data: [{ kol_info: { uid, … } }], total }. Every entry must be an object with an object kol_info whose uid is a text (the platform may mask or encrypt it: that is for the
 * caller to judge); kol_info.app_id is a whole number when present. Returns { creators: [{ uid, appId, kolSource, addTime, delTime, nowTime }], total, complete }; complete is false when the
 * answer's own total is larger than the rows. The last four are read LENIENTLY (a whole number / a text, else null — they only ever decide a refusal or a note: the first real answer, 2026-10-21,
 * carries kol_source as a number and add_time, del_time ("3000-01-01 00:00:00" while the creator is listed), now_time as texts).
 */
export async function readKolList(t, productId, strategyId) {
    const what = '推广策略 getStrategyKolList';
    const json = await readJson(t, SITE, kolListRequest(productId, strategyId), { what });
    const data = json?.data;
    if (!Array.isArray(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not a list`);
    const creators = data.map((e, i) => {
        if (!isObject(e)) throw mismatch(what, `entry ${i} is ${kindOf(e)}, not an object`);
        if (!isObject(e.kol_info)) throw mismatch(what, `entry ${i} has "kol_info" as ${kindOf(e.kol_info)}, not an object`);
        if (typeof e.kol_info.uid !== 'string' || e.kol_info.uid === '') throw mismatch(what, `entry ${i} has "kol_info.uid" as ${kindOf(e.kol_info.uid)}, not a text`);
        const appId = e.kol_info.app_id;
        if (appId !== undefined && appId !== null && !Number.isInteger(appId)) throw mismatch(what, `entry ${i} has "kol_info.app_id" as ${kindOf(appId)}, not a whole number`);
        const k = e.kol_info;
        const text = (v) => (typeof v === 'string' ? v : null);
        return { uid: k.uid, appId: appId ?? null, kolSource: Number.isInteger(k.kol_source) ? k.kol_source : null, addTime: text(k.add_time), delTime: text(k.del_time), nowTime: text(k.now_time) };
    });
    let total = null;
    if (json.total !== undefined && json.total !== null) {
        if (!Number.isInteger(json.total) || json.total < 0) throw mismatch(what, `"total" is ${kindOf(json.total)}, not a count`);
        total = json.total;
    }
    return { creators, total, complete: total === null || total <= creators.length };
}

/**
 * The strategy circle's filter (GET /square_pc_api/square/filter, type 1, req_scene 10007): data.headers as the page keeps it, checked for the shape the page's code reads — a list of groups,
 * each an object with a text name and a list `header`, each field an object (text name, field_name, type; a value that is a text or a finite number; `invalid` true / false; `children` a list of
 * the same). Returns the headers as they are. Anything else is SCHEMA_MISMATCH: an unknown filter is never read as "no condition is possible".
 */
export async function readFilterConfig(t) {
    const what = '策略圈选条件 filter (req_scene 10007)';
    const json = await readJson(t, SITE, filterRequest(), { what });
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    if (!Array.isArray(data.headers)) throw mismatch(what, `"data.headers" is ${kindOf(data.headers)}, not a list`);
    const field = (f, where, depth) => {
        if (depth > 8) throw mismatch(what, `${where} nests more than 8 levels deep`);
        if (!isObject(f)) throw mismatch(what, `${where} is ${kindOf(f)}, not an object`);
        for (const key of ['name', 'field_name', 'type']) if (f[key] !== undefined && f[key] !== null && typeof f[key] !== 'string') throw mismatch(what, `${where} has "${key}" as ${kindOf(f[key])}, not a text`);
        if (f.value !== undefined && f.value !== null && typeof f.value !== 'string' && !(typeof f.value === 'number' && Number.isFinite(f.value))) throw mismatch(what, `${where} has "value" as ${kindOf(f.value)}, not a text or a number`);
        if (f.invalid !== undefined && f.invalid !== null && typeof f.invalid !== 'boolean') throw mismatch(what, `${where} has "invalid" as ${kindOf(f.invalid)}, not true or false`);
        if (f.children !== undefined && f.children !== null) {
            if (!Array.isArray(f.children)) throw mismatch(what, `${where} has "children" as ${kindOf(f.children)}, not a list`);
            f.children.forEach((c, i) => field(c, `${where}.children[${i}]`, depth + 1));
        }
    };
    data.headers.forEach((g, i) => {
        const where = `data.headers[${i}]`;
        if (!isObject(g)) throw mismatch(what, `${where} is ${kindOf(g)}, not an object`);
        if (typeof g.name !== 'string') throw mismatch(what, `${where} has "name" as ${kindOf(g.name)}, not a text`);
        if (!Array.isArray(g.header)) throw mismatch(what, `${where} has "header" as ${kindOf(g.header)}, not a list`);
        g.header.forEach((f, j) => field(f, `${where}.header[${j}]`, 0));
    });
    return data.headers;
}

// ---------------------------------------------------------------------------------------------------------------------
// The strategy drawer's rows, a little further than strategyOf keeps them

/**
 * A drawer row read for the read-back of a create: strategyOf's row with the ladder threshold (cos_ratio.ladder_bar), the 投放内容要求 (strategy_info.ad_requirement) and a circle's conditions
 * (circle_condition.condition_circle_info). All three are only ever used to compare with what was asked, so they are read leniently — a whole number / a list of whole numbers / an object, or
 * null (unknown: "cannot be compared") — and never fail a read.
 */
export function listRow(row, i, what) {
    const base = strategyOf(row, i, what);
    const bar = row.cos_ratio?.ladder_bar;
    const ad = row.strategy_info?.ad_requirement;
    const info = row.circle_condition?.condition_circle_info;
    return {
        ...base, ladderBar: Number.isInteger(bar) ? bar : null, adRequirement: Array.isArray(ad) && ad.every(Number.isInteger) ? [...ad].sort((a, b) => a - b) : null,
        conditionInfo: isObject(info) ? info : null,
    };
}

/** The strategy text of one drawer row, for a read-back's words. */
export const strategyLine = (s) => `strategy ${s.strategyId} (kind ${s.kind ?? '?'}, status ${s.status}, type ${s.cosRatioType ?? '?'}, ratio ${s.cosRatio ?? '?'}, second ${s.ladderCosRatio ?? '-'}${s.ladderBar === null || s.ladderBar === undefined ? '' : `, bar ${s.ladderBar}`}, ends ${s.endTime ?? '?'})`;
