// `buyin promotion-strategy-create-designated`: CREATE a 指定达人佣金 strategy — named creators get their own commission on promoted products — what the 推广管理 create page does after
// 已推广商品 › 批量新增策略 › 指定达人佣金 › 添加达人 (达人平台, UID, 开始识别, 确定添加) › 佣金率 (固定 / 阶梯 / 双佣金, 统一 / 分别设置) › 策略结束时间 › 提交. Function BY-04.30.
// AVAILABILITY: implemented, registered-ready (the registration lines are in the handoff, not yet in src/cli.mjs) and previewable (a write is sent only with --execute); the execution path
// is verified OFFLINE against a fake platform that answers only the shapes the page's code shows; it has NEVER been run against the platform and real execution is NOT authorized.
// Evidence grade B: the requests are what the create page's own front-end code builds (bundle store, read offline 2026-10-20); nothing of this flow has been captured on the wire, and no
// answer of the reads it makes (getPromotionData, allKolCosLimit with product ids, check/user, getStrategyKolList) has ever been seen — each is read against a strict contract and a
// shape that is not the code's is SCHEMA_MISMATCH, never a default. The pieces shared with the public create are described in promotion-layered-common.mjs.
//
// WHICH REQUEST THAT IS. The button "批量新增策略" only opens the create page (promotion-strategy-create.mjs says so); with is_multi_level true that page is the LAYERED one, whose second mode
// card is 指定达人佣金. Its "提交" sends ONE StrategyCreate — POST /pc/api/strategy/create, JSON — built by the layered builder `h`:
//   { is_check_swap: true, product_ids: "a,b", all_kol_strategy: {}, condition_circle_strategy: [], orient_kol_strategy: [ { user_info: [{ user_id, app_id, kol_source: 1 }],
//     cos_ratio: [{ cos_ratio, ladder_bar, ladder_cos_ratio, cos_ratio_type, ad_requirement }], cos_ratio_info: [{ cos_ratio, ladder_cos_ratio, cos_ratio_type, ad_requirement }], end_time } ] }
// one cos_ratio and one cos_ratio_info element per product in the order of product_ids; the creators and the end time are shared. The 样品规则 step before it is a separate write
// (POST /apply_sample_pc_api/merchant/configure) that the page skips when every product's match_sample is true: it is NOT part of this body and this command never saves sample rules
// (a product whose match_sample is false is said in the preview; whether the platform refuses its create is not known).
//
// WHAT IT READS BEFORE THE SEND (page transport, all reads; the answers have never been captured): the shop's switches (GET /pc/api/strategy/navigation: is_multi_level must be true — only
// the layered body is specified —, is_ad_double_cos for a double commission, strategy_single_edit_limit); the products' rows (GET getDeliveredProductList, status 2 or 3 as the page's
// button wants); the products of the form (GET getPromotionData: every product present, and none asking for the subsidy agreement — the page signs that agreement the moment its box is
// ticked and this tool NEVER signs for anyone: such a product is blocked); the limits (GET allKolCosLimit); the creators' check (POST /pc/api/strategy/check/user, the page's 开始识别: a POST
// that, as far as the page's code shows, only reads, sent for every creator against the products that can be sent — a creator that fails for one product fails the run, as in the page); and each product's strategy
// drawer (GET getStrategyList) — the "before" set. The preview prints every creator's verdict and the platform's own texts (the 策略变更提醒, the reasons, the per-product errors): the page's
// request carries is_check_swap and its column is called 策略变更提醒, so those texts are the only place where the platform says whether a creator is MOVED out of another strategy.
// Just before the send the rows and the drawers are read again; a product that moved is not sent, and a dated --end is judged against the clock of that moment too (the page's three
// minutes: 结束时间需大于当前时间3分钟), so a run that waited too long for its reads does not send an end the page would refuse.
//
// THE READ-BACK, per product: the drawer's list again. Success is exactly ONE new strategy (an id that was not in the "before" set) of kind 2 (指定达人), status 生效中 or 待生效, with the
// requested type, values and end_time — and then that strategy's creators (GET getStrategyKolList) must hold every requested UID and none other. When the list cannot show them (the uids
// masked or encrypted, a shape the code does not describe) the product is ACCEPTED_UNVERIFIED with that reason, never VERIFIED_SUCCESS; two or more new strategies, or none, are reported
// as they are, not as a success. `createdStrategies` in the result lists every new strategy id.
//
// RESTORE: not a value (restorable: false). `promotion-strategy-close`, `-recover` and `-delete` refuse a designated-creator strategy (kind 2: a close notifies its creators at 00:00, a
// delete makes their cooperation information unviewable) UNLESS they are given --designated (the user's decision of 2026-10-20): a strategy this command created is closed with
// `buyin promotion-strategy-close --product <id> --id <strategy id> --designated` (reversible with `-recover … --designated`) or deleted with `buyin promotion-strategy-delete … --designated`
// (cannot be undone), exactly where its row offers the action; the PAGE's strategy drawer (已推广商品 › 查看 › 策略 › 关闭 / 删除) does the same. `promotion-strategy-cos-ratio` still refuses
// kind 2. `buyin promotion-strategy-state --product <id>` lists it.
//
// NOT KNOWN (the open questions of the spec): the wire form of the body (key order, ladder_bar null versus 0 for a double commission, ad_requirement []); check/user's real answer and whether
// it has side effects; whether the platform moves a creator out of another designated strategy; what succ_strategy_count counts for one orient entry; the real bounds; the zone end_time
// is read in; whether a missing 样品规则 or an unsigned agreement is refused by the platform itself or only by the page; what the named creators see and when it takes effect.
//
// THE CODE THIS FOLLOWS (every CITE line is checked against the bundle store: file, 0-based character offset, a fragment of the minified code that occurs within 700 characters of it):
// THE BODY (the layered builder `h`, export EH of module 161264) and the submit that calls it:
// CITE 481_ab448a41d8.js @174055 h=e=>{var{productIds:i,strategyProductCount:t,strategyProductList:o,currentDarenList:n,values:r,endTime:d}=e
// CITE 481_ab448a41d8.js @174822 ladder_bar:_?0:Number(null==r?void 0:r.ladder_bar),ladder_cos_ratio:_?0:Number(null==r?void 0:r.ladder_cos_ratio),cos_ratio_type:Number(null==r?void 0:r.cos_ratio_type),ad_requirement:s}))
// CITE 481_ab448a41d8.js @175348 cos_ratio:Number(null==r?void 0:r.cos_ratio),ladder_cos_ratio:_?0:Number(null==r?void 0:r.ladder_cos_ratio),cos_ratio_type:Number(null==r?void 0:r.cos_ratio_type),ad_requirement:s}));return{is_check_swap
// CITE 481_ab448a41d8.js @175531 return{is_check_swap:!0,product_ids:i,all_kol_strategy:{},condition_circle_strategy:[],orient_kol_strategy:[{user_info:n.map(e=>({user_id:String(null==e?void 0:e.uid)
// CITE 481_ab448a41d8.js @193789 eg=(r=(0,o._)(function*(){var e,i=yield p.validateFields();
// CITE 481_ab448a41d8.js @194636 _=(0,M.EH)({productIds:U,strategyProductCount:V,strategyProductList:G,currentDarenList:r,values:i,endTime:a})
// CITE 481_ab448a41d8.js @194759 void 0!==c&&(_.strategy_source=c);var u=(0,g.fF)();void 0!==u&&Object.assign(_,{source:u})
// CITE 481_ab448a41d8.js @194941 StrategyCreate(_).then(e=>{(null==e?void 0:e.code)===0?ep(null==e?void 0:e.data,{hasSpecificStrategy:!0,isDoubleCosType:m},i)
// THE PAGE CHECKS BEFORE IT SENDS (creators: at most the limit, never 2000, none: no; ladder with 西瓜头条: no):
// CITE 481_ab448a41d8.js @190416 ex=(i=(0,o._)(function*(e,i){var t,o,n=(yield null===(t=(0,u.t)())||void 0===t?void 0:t.getStrategySingleEditLimit())||200
// CITE 481_ab448a41d8.js @190748 if(l.length>n)return d.ZP.error("\u6307\u5B9A\u8FBE\u4EBA\u7B56\u7565\u7684\u8FBE\u4EBA\u6570\u4E0D\u5F97\u5927\u4E8E".concat(n)),!1
// CITE 481_ab448a41d8.js @191190 \u5934\u6761\u897F\u74DC\u8FBE\u4EBA\u4E0D\u652F\u6301\u9636\u68AF\u4F63\u91D1\uFF0C\u8BF7\u4FEE\u6539\u540E\u63D0\u4EA4
// WHAT IT DOES WITH THE ANSWER (a non-empty error_strategy opens the failure modal, whose reason is pro_error_reason, an HTML text, and whose strategy_type 2 is 指定达人):
// CITE 481_ab448a41d8.js @189172 ep=(e,i,t)=>{if(null==e?void 0:null===(o=e.error_strategy)||void 0===o?void 0:o.length){ec(e),e_(!0);return}
// CITE 481_ab448a41d8.js @202791 title:"\u90E8\u5206\u7B56\u7565\u521B\u5EFA\u5931\u8D25"
// CITE 481_ab448a41d8.js @203618 dataIndex:"strategy_type",render:e=>1===e?"\u5168\u90E8\u8FBE\u4EBA":2===e?"\u6307\u5B9A\u8FBE\u4EBA":"\u6309\u6761\u4EF6\u9009\u8FBE\u4EBA"
// CITE 481_ab448a41d8.js @204429 dataIndex:"pro_error_reason",render:(e,i)=>{var t;return(0,o.jsx)("div",{className:v.Z.error_wrapper,children:(0,o.jsx)("div",{dangerouslySetInnerHTML:{__html:null!==(t=null==i?void 0:i.pro_error_reason)&&void 0!==t?t:""}})})}
// WHICH PAGE (the layered one when is_multi_level; the 指定达人佣金 card is never disabled by the products in a create; the form gets its products from getPromotionData):
// CITE 481_ab448a41d8.js @261009 2===E&&(K?(null==Q?void 0:Q.is_multi_level)?(0,l.jsx)(p.Z,{}):(0,l.jsx)(m.Z,{}):(0,l.jsx)(a.Z,{spinning:!0}))
// CITE 481_ab448a41d8.js @159570 (0,n.jsx)(c.ZP,{form:S,formKey:"0",scene:"layer",darenRangeProps:{hideRangeSelector:!0,hideAllStrategyAlert:!0,lockRange:m.qW.some,allowedRanges:[m.qW.some]}})
// CITE 481_ab448a41d8.js @181065 return r||!(d||a)?{publicDisabled:!0,publicTooltip:p,specifyDisabled:!1
// CITE 481_ab448a41d8.js @197968 GetPromotionData({product_id:e.join(","),date_filter:1}).then(i=>{var o,n,r=Object.values(null!==(n=null==i?void 0:i.data)&&void 0!==n?n:{})
// CITE 481_ab448a41d8.js @198356 l.ZP.error("\u5546\u54C1\u72B6\u6001\u5F02\u5E38")
// THE SUBSIDY AGREEMENT (a product that needs it disables 提交 until a box is ticked, and ticking it SIGNS the agreement at once — this tool never does):
// CITE 481_ab448a41d8.js @100624 disabled:j||O&&!z,style:{marginLeft:8,marginRight:24},onClick:()=>k(!0),children:"\u63D0\u4EA4"
// CITE 481_ab448a41d8.js @96418 O=null!==(i=null==N?void 0:N.some(e=>null==e?void 0:e.need_show_subsidy_agreement))&&void 0!==i&&i
// CITE 481_ab448a41d8.js @96620 Sign({agreement_name:"subsidy_agreement"})
// THE 添加达人 DRAWER (the platform radio: 1128 / 13; the UID text as typed; 开始识别 sends check/user; a creator is addable only as a key of user_success_result, whose texts are the 策略变更提醒; the limit and the empty check):
// CITE 4318_d53e11fdac.js @103336 [U,Y]=(0,d.useState)(1128)
// CITE 4318_d53e11fdac.js @107316 value:13,children:[(0,a.jsx)("span",{children:"\u897F\u74DC\u5934\u6761"})
// CITE 4318_d53e11fdac.js @108479 var e={add_users:F.map(e=>({app_id:U,user_id:e.value})),product_ids:S,strategy_id:(null==H?void 0:H.value)||E,is_check_swap:!0}
// CITE 4318_d53e11fdac.js @109611 error:(null===(p=Object.keys((null==e?void 0:null===(x=e.data)||void 0===x?void 0:x.user_success_result)||{}))||void 0===p?void 0:p.includes(null==i?void 0:i.value))?0:1
// CITE 4318_d53e11fdac.js @102996 title:"\u7B56\u7565\u53D8\u66F4\u63D0\u9192",key:"2",dataIndex:"result",render:(e,i)=>null==i?void 0:i.userSuccessResult
// CITE 4318_d53e11fdac.js @105249 i=F.filter(i=>e.some(e=>e.uid===i.label)).map(e=>({uid:e.value,u_name:e.u_name,img_url:e.img_url,app_id:U,kol_source:w.KolSource.UidAdd,is_add:!0,is_del:!1}))
// CITE 4318_d53e11fdac.js @108199 if($(!0),!F||0===F.length){et({daren:"\u8BF7\u8F93\u5165uid",strategy:""});return}if(F.length>q){et({daren:"uid\u4E0D\u5F97\u8D85\u8FC7".concat(q,"\u4E2A")
// THE RANGES (a fixed / double value: required, integer, within the product's range; a ladder: default 1-79, threshold 1-100000, upgraded above the default; the limits come from allKolCosLimit):
// CITE 4318_d53e11fdac.js @146605 v=(e,i)=>(o,t)=>""===t||(0,r.isNil)(t)?Promise.reject(Error("\u8BF7\u8F93\u5165\u4F63\u91D1\u7387"))
// CITE 4318_d53e11fdac.js @147253 y=()=>(e,i)=>i?String(i).indexOf(".")>-1?Promise.reject(Error("\u8BA2\u5355\u91CF\u9700\u4E3A\u6574\u6570")):Number(i)>=1&&1e5>=Number(i)
// CITE 4318_d53e11fdac.js @147573 j=(e,i)=>(o,t)=>t?Number(t)<=Number(e)?Promise.reject(Error("\u5347\u4F63\u540E\u7684\u4F63\u91D1\u7387\u4E0D\u5F97\u5C0F\u4E8E\u5347\u4F63\u524D"
// CITE 4318_d53e11fdac.js @132489 Q(null!==(l=null==e?void 0:null===(o=e.data)||void 0===o?void 0:o.orien_kol_cos_ratio_limit)&&void 0!==l?l:{})
// PER PRODUCT (分别设置, values that differ between products) a product WITHOUT a limit entry has NO range: the form's minimum is the entry's lower_limit (undefined without one) and its validator
// rejects every value of a fixed or a double commission — only the cap falls back to 80 —, and an entry without upper_limit leaves a double commission's second value without a maximum: such a
// product is blocked with that reason and nothing is sent for it (a ladder has its own 1-79 range and is not affected). The same bounds are cited in promotion-layered-common.mjs:
// CITE 4318_d53e11fdac.js @134385 D=null==B?void 0:null===(x=B[null==a?void 0:a.product_id])||void 0===x?void 0:x.lower_limit
// CITE 4318_d53e11fdac.js @134817 {min_ratio:z,max_ratio:L}=ei(o,M,b,p,D,N)
// THE LOW-COMMISSION RULE (every commission input is wrapped by one form item that, in the shop's low-commission EFFECT period — low_cos_status 2 of the shop's switches —, rejects a value below
// the highest low_cos_limit of the form's products, 1 for a product without one, with 最低佣金N%, after the range was judged; in the WARNING period, status 1, it only warns). The command reads
// both (navigation, getPromotionData) and refuses such a value in the effect period; in the warning period the preview says it:
// CITE 4846_7ccc2bc808.js @8350 if(C)P(Number(e)<f);else if(S&&Number(e)<h)return Promise.reject(Error("\u6700\u4F4E\u4F63\u91D1".concat(h,"%")))
// CITE 4318_d53e11fdac.js @131642 U=(null==d?void 0:d.length)>0?Math.max(...null==d?void 0:d.map(e=>{var i,o;return null!==(o=null===(i=e.low_cos_info)||void 0===i?void 0:i.low_cos_limit)&&void 0!==o?o:z.a})):z.a
// NOT MIRRORED: the page also disables 阶梯佣金 for an 即时零售 small shop (isImmediateSmallshop: account_type 11 and account_child_type 4 of the account info the page keeps in its session). This
// command does not read the account info, so for such a shop a ladder request is still built and sent — the platform decides:
// CITE 4318_d53e11fdac.js @143875 disabled:l===T.qW.all||l===T.qW.beta||G||el||en,img:
// CITE 4318_d53e11fdac.js @91159 {isImmediateSmallshop:(null==e?void 0:e.account_type)===11&&(null==e?void 0:e.account_child_type)===4
// 投放内容要求, THE END TIME (long-term text, the three minutes) AND THE SHOP'S SWITCHES (double offered by is_ad_double_cos, the creators limit by strategy_single_edit_limit):
// CITE 4318_d53e11fdac.js @155420 name:"ad_requirement",children:(0,n.jsx)(d.ZP.Group,{options:[{label:"\u771F\u4EBA\u51FA\u955C",value:1},{label:"\u672C\u4EBA\u53E3\u64AD",value:2},{label:"\u5FC5\u987B\u539F\u521B",value:3}]})
// CITE 4318_d53e11fdac.js @155928 name:"time_radio",initialValue:T.long,hidden:r===g.gJ.increment&&l!==x.qW.all
// CITE 4318_d53e11fdac.js @156772 i.unix()-m()().unix()<180?Promise.reject(Error("\u7ED3\u675F\u65F6\u95F4\u9700\u5927\u4E8E\u5F53\u524D\u65F6\u95F43\u5206\u949F"))
// CITE 481_ab448a41d8.js @188796 eu=e=>e?_()(e).format("YYYY-MM-DD HH:mm:ss"):K
// CITE 5547_be913fd927.js @10497 GetStrategyNavigation({extra:{}}).then(e=>{var n,o;return l(null!==(o=null==e?void 0:null===(n=e.data)||void 0===n?void 0:n.is_ad_double_cos)
// CITE 8817_cacc1336b2.js @2782 getStrategySingleEditLimit(){return this.fetchPromise.then(()=>{var i;return null!==(i=this.fetchRemoteData.strategy_single_edit_limit)&&void 0!==i?i:200}).catch(()=>200)}
// THE ENDPOINTS (POST create, GET getPromotionData, GET getStrategyKolList, GET allKolCosLimit) AND THE ENUMS (the page's AppId 1128 / 13, KolSource 1, CosRatioType 1 / 2 / 3):
// CITE configs_api_6955da4a9a.js @381418 StrategyCreate(e,t){let r=`${this.uriPrefix}/pc/api/strategy/create`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}
// CITE configs_api_6955da4a9a.js @382280 GetPromotionData(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/pc/api/strategy/getPromotionData${r}`
// CITE configs_api_6955da4a9a.js @382568 GetStrategyKolList(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/pc/api/strategy/getStrategyKolList${r}`
// CITE configs_api_6955da4a9a.js @382717 AllKolStrategyCosRatioLimit(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/pc/api/strategy/allKolCosLimit${r}`
// CITE smallShop_14614dd942.js @3405893 o={TOUTIAO:13,XIGUA:32,HOTSOON:1112,AWEME:1128
// CITE smallShop_14614dd942.js @3406090 a={UidAdd:1,SmartRecommend:2,IMInvite:3}
// CITE smallShop_14614dd942.js @3414752 m={normal:1,stepped:2,ad_double_cos:3}
// A NEW CREATOR IS TAGGED 提交后次日0点生效 IN THE PAGE (so the creators of a new strategy may appear late):
// CITE 4318_d53e11fdac.js @116876 \u63D0\u4EA4\u540E\u6B21\u65E50\u70B9\u751F\u6548

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { stopOf } from '../../write-plan.mjs';
import { parseIdList } from '../../write-command.mjs';
import { navigationOf } from './promotion-features.mjs';
import {
    APP_ID, DEFAULT_UID_LIMIT, NAVIGATION_PATH, PLATFORM_WORDS, TYPE, TYPE_NAME, adWords, boundProblems, commissionKey, commissionWords, endLeadWords, floorWarnings, lowCosRule, orientBounds,
    orientCreateRequest, parseAdRequirement, parseCommission, parseEnd, parseUids, readCheckUser, readCosLimits, readKolList, readLayeredAgreement, readPromotionData, strategyLine,
} from './promotion-layered-common.mjs';
import { runCreateFlow } from './promotion-layered-run.mjs';
import { kindText, statusText } from './promotion-strategy-common.mjs';
import {
    AGREEMENT_OPTIONS, MAX_TARGETS, OUTCOME_HELP, SITE, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, statusWords,
} from './promotion-write-common.mjs';

export const options = {
    id: { type: 'string' }, uid: { type: 'string' }, platform: { type: 'string' }, to: { type: 'string' }, 'ladder-bar': { type: 'string' }, 'ladder-to': { type: 'string' },
    'ad-requirement': { type: 'string' }, end: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-strategy-create-designated — CREATE a 指定达人佣金 strategy: named creators get their own commission on promoted products (WRITE: a preview unless --execute)

  --id <ids>           product ids (digits, comma separated, 1 to ${MAX_TARGETS}), as "buyin delivered-products" prints them (productId)
  --uid <uids>         the creators' UIDs: digits only, comma or space separated, no duplicate; at most the account's strategy_single_edit_limit (read from the shop's switches,
                       ${DEFAULT_UID_LIMIT} when it gives none) and never more than 2000
  --platform <p>       douyin (default: 抖音火山, app_id 1128) | xigua (西瓜头条, app_id 13) — one platform per run
  --to <n>             a fixed commission, a whole percent: --to 25
  --to <n>/<m>         a double commission (双佣金): 日常佣金 n / 投放期佣金 m, whole percents (only where the shop is offered it: is_ad_double_cos)
  --to <n> --ladder-bar <orders> --ladder-to <m>
                       a ladder commission (阶梯佣金): 默认佣金率 n (1-79), 升佣门槛订单量 (1-100000), 升佣后佣金率 m (above n); not for 西瓜头条; needs an --end date-time
  --ad-requirement <l> a double commission only, optional: 投放内容要求 — 1 真人出镜, 2 本人口播, 3 必须原创 (the numbers or the words, comma separated)
  --end <e>            策略结束时间: long (the default: 长期有效, 3000-01-01 00:00:00) or "YYYY-MM-DD HH:mm:ss" in Beijing time, at least 3 minutes from now (checked again just before the send)
  --agreement <file>   the written agreement as a JSON file — instead of --id / --to / --ladder-bar / --ladder-to, with the shared parts and the values of each product (分别设置):
                       { "uids": ["…"], "platform": "douyin", "end": "long", "adRequirement": [1], "targets": [ { "id": "<product id>", "to": 25 | "20/30" | { "base": 10, "bar": 100, "to": 20 },
                       "note": "…" } ] }; every target of one run has the same commission TYPE (one strategy has one type), its own values; unknown keys are refused, so is a flag
                       (--uid, --platform, --end, --ad-requirement) next to an agreement that already gives the same part; a create has no current value, so there is no "from"
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品 › 批量新增策略 › 创建策略 (the layered page: the shop's is_multi_level is true) › 指定达人佣金. The button only opens the create page; its 提交 sends the one
StrategyCreate this command sends, with the body the page's layered builder makes (the body is in the header of the source file). The 样品规则 step of the page is a separate write that this
command NEVER does: a product whose match_sample is false is said in the preview, and what the platform does about it is not known.
Availability: previewable (without --execute nothing is written, but the creators' check — a POST that, as far as the page's code shows, only reads — is sent); verified OFFLINE only, against a fake platform that answers only the shapes
the page's code shows; never run against the platform (evidence grade B); real execution is NOT authorized — a real run is a separate decision, with the objects, the allowed changes and the way back
agreed in writing first.
What it does: reads the shop's switches, the products' rows, the products of the form (a product that asks for the subsidy agreement is blocked: this tool never signs an agreement), the
limits, each product's strategy drawer and — through the page's own 开始识别 request, a POST that, as far as the page's code shows, only reads — the verdict on every creator for the products that can be sent; the preview prints
the verdicts and the platform's texts (the 策略变更提醒 is the only place where the platform says whether a creator is moved out of another strategy). With --execute it reads the rows and the
drawers once more, sends ONE request, POST /pc/api/strategy/create, and reads each product's drawer back: success is exactly one new designated-creator strategy with the requested
terms whose creators (getStrategyKolList) hold every requested UID — a list that cannot show them is ACCEPTED_UNVERIFIED with the reason, never a success.
A created designated strategy names its creators: whether and when they are told is not known (the page tags new creators 提交后次日0点生效).
The page's bounds, as far as this command mirrors them: a unified value (every product the same) 0 to the activity cap (80 without one); per product (the targets' values differ) the product's own
limit entry of allKolCosLimit — a product WITHOUT an entry has no range in the page's per-product form (its validator rejects every value of a fixed or a double commission, and a double
commission's second value also needs the entry's upper_limit), so it is BLOCKED with that reason instead of being held to 0-80: give the products one and the same value to use the unified form;
a ladder 1-79, 1-100000 orders, an upgraded value above the default up to the cap. In the shop's low-commission EFFECT period (low_cos_status 2 of its switches) the page also refuses a value
below the highest low_cos_limit of the products (最低佣金N%, 1 for a product without one) and so does this command; in the WARNING period (status 1) the page only warns and so does the preview.
NOT mirrored: the page disables 阶梯佣金 for an 即时零售 shop (isImmediateSmallshop: account_type 11, account_child_type 4 of the account info it keeps); this command does not read that, so a
ladder request is still sent for such a shop and the platform decides.
Restore: not a value. A strategy created here is closed with "buyin promotion-strategy-close --product <id> --id <strategy id> --designated" (reversible with "-recover … --designated") or
deleted with "buyin promotion-strategy-delete … --designated" (cannot be undone) — without --designated those commands REFUSE a designated-creator strategy on purpose, and
"-cos-ratio" always does — or in the PAGE's strategy drawer (关闭 / 删除); the result lists the new strategy ids (createdStrategies), and "buyin promotion-strategy-state --product <id>" shows them.
Not verified: the request itself (a capture of the page's own submit would confirm it) and every answer this command reads — getPromotionData, allKolCosLimit, check/user, the strategy
drawer's list, getStrategyKolList have never been seen; the real commission bounds (the page's own are applied, from the answers' limits); the zone end_time is read in (Beijing time is assumed);
whether the platform refuses a create for a product whose 样品规则 is not set or whose agreement is unsigned; the effect on the creators.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

// ---------------------------------------------------------------------------------------------------------------------
// The input: every check that needs no read, before anything is made

const PLATFORMS = Object.freeze(['douyin', 'xigua']);

/** The run's input from the flags or the agreement: { targets: [{ id, commission, note }], uids, platform, appId, type, ad, end, mode }. Usage errors only. */
export function designatedInput(opts, nowMs) {
    const hasAgreement = opts.agreement !== undefined;
    let data = {};
    let given;
    if (hasAgreement) {
        for (const flag of ['id', 'to', 'ladder-bar', 'ladder-to']) {
            if (opts[flag] !== undefined) throw usageError(`give --agreement, or --id with --to, not both (--${flag} is given next to --agreement)`);
        }
        const read = readLayeredAgreement(opts.agreement, { topKeys: ['targets', 'uids', 'platform', 'end', 'adRequirement', 'note'], max: MAX_TARGETS, requireTo: true });
        data = read.data;
        for (const [key, flag] of [['uids', 'uid'], ['platform', 'platform'], ['end', 'end'], ['adRequirement', 'ad-requirement']]) {
            if (data[key] !== undefined && opts[flag] !== undefined) throw usageError(`the agreement gives "${key}": do not give --${flag} next to it`);
        }
        given = read.targets.map((x) => ({ id: x.id, commission: parseCommission(x.to, `target ${x.id}: to`), note: x.note }));
    } else {
        if (opts.id === undefined) throw usageError('--id (product ids, as "buyin delivered-products" prints them) or --agreement is required');
        if (opts.to === undefined) throw usageError('--to is required: the commission (25, 20/30, or — with --ladder-bar and --ladder-to — the ladder\'s default)');
        const ids = parseIdList(opts.id, { name: 'id', max: MAX_TARGETS });
        let commission;
        if (opts['ladder-bar'] !== undefined || opts['ladder-to'] !== undefined) {
            if (opts['ladder-bar'] === undefined || opts['ladder-to'] === undefined) throw usageError('a ladder commission needs --to (默认佣金率), --ladder-bar (升佣门槛订单量) and --ladder-to (升佣后佣金率) together');
            if (/\//.test(opts.to)) throw usageError('--to N/M is a double commission: it cannot be given with --ladder-bar / --ladder-to');
            commission = parseCommission({ base: opts.to, bar: opts['ladder-bar'], to: opts['ladder-to'] }, '--to / --ladder-bar / --ladder-to');
        } else {
            commission = parseCommission(opts.to, '--to');
        }
        given = ids.map((id) => ({ id, commission, note: null }));
    }
    const types = new Set(given.map((x) => x.commission.type));
    if (types.size > 1) {
        const parts = [...types].map((ty) => `${TYPE_NAME[ty]} for ${given.filter((x) => x.commission.type === ty).map((x) => x.id).join(', ')}`).join('; ');
        throw usageError(`the targets mix commission types (${parts}): one request makes one strategy of one type — run it once per type`);
    }
    const type = [...types][0];
    const uidSource = data.uids !== undefined ? data.uids : opts.uid;
    if (uidSource === undefined) throw usageError('--uid (the creators\' UIDs: digits, comma or space separated) or "uids" in the agreement is required');
    const uids = parseUids(uidSource, data.uids !== undefined ? 'agreement "uids"' : '--uid');
    const platform = data.platform !== undefined ? data.platform : (opts.platform ?? 'douyin');
    if (typeof platform !== 'string' || !PLATFORMS.includes(platform)) throw usageError(`${data.platform !== undefined ? 'agreement "platform"' : '--platform'} must be ${PLATFORMS.join(' or ')} (got ${JSON.stringify(String(platform).slice(0, 40))})`);
    if (type === TYPE.ladder && platform === 'xigua') throw usageError('a ladder commission is not offered for 西瓜头条 creators (the page: 头条西瓜达人不支持阶梯佣金，请修改后提交)');
    const adSource = data.adRequirement !== undefined ? data.adRequirement : opts['ad-requirement'];
    let ad = [];
    if (adSource !== undefined) {
        if (type !== TYPE.double) throw usageError('--ad-requirement (投放内容要求) is drawn by the page only for a double commission');
        ad = parseAdRequirement(adSource, data.adRequirement !== undefined ? 'agreement "adRequirement"' : '--ad-requirement');
    }
    const end = parseEnd(data.end !== undefined ? data.end : opts.end, nowMs, data.end !== undefined ? 'agreement "end"' : '--end');
    if (type === TYPE.ladder && end.long) throw usageError('a ladder commission needs an end date-time: the page hides 长期有效 for it (give --end "YYYY-MM-DD HH:mm:ss")');
    const mode = new Set(given.map((x) => commissionKey(x.commission))).size === 1 ? 'same' : 'different';
    return { targets: given, uids, platform, appId: APP_ID[platform], type, ad, end, mode };
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

const endWords = (end) => (end.long ? 'ends never (长期有效, 3000-01-01 00:00:00)' : `ends ${end.text} (Beijing time)`);
/** The state a product's read-back must show, as text (the plan's `desired`). */
const desiredOf = (input, target) => `exactly one new designated-creator strategy (kind 2, 指定达人) with ${commissionWords(target.commission)}${input.type === TYPE.double ? `, 投放内容要求 ${adWords(input.ad)}` : ''}, `
    + `${input.end.long ? 'long-term' : `ending ${input.end.text}`}, holding all ${input.uids.length} requested creator(s) of ${PLATFORM_WORDS[input.platform]} and no other`;

/** The words of one creator's verdict. */
function verdictWords(v) {
    const parts = [v.addable ? 'addable' : 'NOT addable'];
    if (v.reminder !== null) parts.push(`策略变更提醒: ${v.reminder}`);
    if (v.reason !== null) parts.push(`reason: ${v.reason}`);
    for (const e of v.errors) parts.push(`product ${e.productId ?? '?'}: ${e.reason ?? '(no reason)'}${e.confirmText ? ` [${e.confirmText}]` : ''}`);
    return parts.join(' — ');
}

export async function run(opts, ctx) {
    const input = designatedInput(opts, (typeof ctx.now === 'function' ? ctx.now : Date.now)());
    const unifiedEntries = (prepared) => [...prepared.limits.orient.values()];
    const hooks = {
        command: 'promotion-strategy-create-designated',
        targets: input.targets.map((x) => ({ id: x.id, commission: x.commission, note: x.note })),
        async prepare(t, { ids }) {
            const nav = navigationOf(await readJson(t, SITE, buildRequest({ site: SITE, path: NAVIGATION_PATH }), { what: '推广管理 店铺开关' }), '推广管理 店铺开关');
            const pd = await readPromotionData(t, ids, { required: ['subsidy'] });
            const limits = await readCosLimits(t, ids);
            const limit = nav.strategySingleEditLimit > 0 ? nav.strategySingleEditLimit : DEFAULT_UID_LIMIT;
            // the page's low-commission wrapper: the shop's low_cos_status (navigation) and the highest low_cos_limit of the form's products
            const rule = lowCosRule(nav.lowCosConfig.status, [...pd.byProduct.values()].map((r) => r.lowCosLimit));
            const runBlocked = [];
            if (!nav.isMultiLevel) runBlocked.push('the shop\'s create page is the legacy one (is_multi_level is false): only the layered page\'s body is specified, so nothing is sent (a capture of the legacy submit would be needed)');
            if (input.type === TYPE.double && !nav.isAdDoubleCos) runBlocked.push('the shop is not offered the double commission (is_ad_double_cos is false): the page does not show 双佣金');
            if (input.uids.length > limit) runBlocked.push(`${input.uids.length} creators are given but the account's strategy_single_edit_limit is ${limit}: the page refuses more (指定达人策略的达人数不得大于${limit})`);
            return { nav, pd, limits, limit, rule, runBlocked };
        },
        async inspect(t, { ids, rows, prepared, ctx: run }) {
            const candidates = ids.filter((id) => {
                const state = (rows.byProduct.get(id) ?? []);
                const pd = prepared.pd.byProduct.get(id);
                return state.length === 1 && (state[0].status === 2 || state[0].status === 3) && pd !== undefined && pd.needsAgreement === false;
            });
            if (prepared.runBlocked.length > 0) return { check: null, candidates, problems: [], skipped: 'the run is refused before the creators are checked' };
            if (candidates.length === 0) return { check: null, candidates, problems: [], skipped: 'no product can be sent, so the creators are not checked' };
            // a preview of a write that sends a POST says so: the page sends this one before anything is committed, and its code shows it only reads
            run.note?.(`note: the creators' check (POST /pc/api/strategy/check/user, the page's 开始识别) is being sent for ${input.uids.length} creator(s) against ${candidates.length} product(s); the page sends it before anything is committed and its code shows it only reads, but its answer has never been seen, so whether it has a side effect is not known`);
            const check = await readCheckUser(t, { appId: input.appId, uids: input.uids, productIds: candidates });
            const problems = check.verdicts.filter((v) => !v.addable).map((v) => `creator ${v.uid} cannot be added (check/user: not a key of user_success_result): ${verdictWords(v)}`);
            return { check, candidates, problems, skipped: null };
        },
        evaluate({ state, target, prepared, inspected, list, matchSample }) {
            const id = target.id;
            const blocked = [...prepared.runBlocked];
            if (state.status !== 2 && state.status !== 3) blocked.push(`${statusWords(state.status)}: the page's 批量新增策略 is enabled only for status 2 and 3`);
            const pd = prepared.pd.byProduct.get(id);
            if (pd === undefined) blocked.push('the product is not among the products the create form gets (getPromotionData): the page answers 商品状态异常 and leaves');
            else if (pd.needsAgreement) blocked.push('the product asks for the 《精选联盟服务协议补充协议》 (need_show_subsidy_agreement): the page signs it the moment its box is ticked and this tool never signs an agreement — sign it in the page, then run again');
            if (!list.complete) blocked.push(`the product's strategy list is not known to be complete (${list.rows.length} rows over ${list.pages} page(s)${list.total === null ? '' : `, the answer's total is ${list.total}`}): a new strategy could not be told from an old one`);
            const bounds = orientBounds({ type: input.type, mode: input.mode, entry: prepared.limits.orient.get(id), entries: unifiedEntries(prepared), ratio: target.commission.ratio });
            for (const problem of boundProblems(target.commission, bounds, prepared.rule)) blocked.push(`${problem} (${bounds.source})`);
            if (inspected !== null && inspected.problems.length > 0) blocked.push(...inspected.problems);
            const where = `product ${id}, ${statusWords(state.status)}, ${list.rows.length} strateg${list.rows.length === 1 ? 'y' : 'ies'} in its drawer${list.rows.length > 0 ? ` (kinds ${[...new Set(list.rows.map((r) => r.kind ?? '?'))].join(',')})` : ''}`;
            const warn = (matchSample === false ? '; WARNING 样品规则: match_sample is false for this product — the page forces its 样品规则 step first, this command never saves sample rules, and whether the platform refuses the create is not known' : '')
                + floorWarnings(target.commission, prepared.rule).map((w) => `; WARNING 低佣金门槛: ${w}`).join('');
            return {
                blocked,
                desired: desiredOf(input, target),
                previewDetail: blocked.length > 0
                    ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})`
                    : `${where} -> create ONE designated-creator strategy: ${commissionWords(target.commission)}${input.type === TYPE.double ? `, 投放内容要求 ${adWords(input.ad)}` : ''}; ${endWords(input.end)}; ${input.uids.length} creator(s) of ${PLATFORM_WORDS[input.platform]}${warn}`,
            };
        },
        request: (accepted) => orientCreateRequest({
            productIds: accepted.map((a) => a.id), creators: input.uids.map((uid) => ({ uid, appId: input.appId })), type: input.type,
            values: accepted.map((a) => ({ ratio: a.target.commission.ratio, bar: a.target.commission.bar, second: a.target.commission.second })), ad: input.ad, endTime: input.end.text,
        }),
        // the end's lead of three minutes is the page's rule at the moment of the submit: it is judged again just before the send, with the clock of then
        beforeSend({ nowMs }) {
            if (input.end.long) return null;
            const late = endLeadWords(input.end.text, nowMs);
            return late === null ? null : `the end time ${late}`;
        },
        async observe({ t, id, target, before, after }) {
            const desired = desiredOf(input, target);
            const described = (s) => ({ strategyId: s.strategyId, kind: s.kind, status: s.status, type: s.cosRatioType, ratio: s.cosRatio, second: s.ladderCosRatio, bar: s.ladderBar, endTime: s.endTime });
            if (before === null || !before.complete) return { text: 'the strategy list before the write was not complete, so no strategy can be told to be new', created: [] };
            const beforeIds = new Set(before.rows.map((r) => r.strategyId));
            const fresh = after.rows.filter((r) => !beforeIds.has(r.strategyId));
            const created = fresh.map(described);
            if (!after.complete) return { text: `the strategy list after the write is not known to be complete (${after.rows.length} rows over ${after.pages} page(s)${after.total === null ? '' : `, the answer's total is ${after.total}`}), so the new strategy cannot be told`, created };
            if (fresh.length === 0) return { text: `no new strategy appeared in the drawer's list (${after.rows.length} listed, ${before.rows.length} before)`, created };
            if (fresh.length > 1) return { text: `${fresh.length} new strategies appeared, not one: ${fresh.map(strategyLine).join('; ')}`, created };
            const s = fresh[0];
            const c = target.commission;
            const differs = [];
            const gaps = [];
            if (s.kind === null) gaps.push('its kind (valid_kol_range) is not stated, so it cannot be told to be a designated-creator strategy');
            else if (s.kind !== 2) differs.push(`its kind is ${s.kind}${kindText(s.kind) ? ` (${kindText(s.kind)})` : ''}, not 2 (指定达人)`);
            if (s.status !== 1 && s.status !== 4) differs.push(`its status is ${s.status}${statusText(s.status) ? ` (${statusText(s.status)})` : ''}, not 1 (生效中) or 4 (待生效)`);
            if (s.cosRatioType !== c.type) differs.push(`its commission type is ${s.cosRatioType ?? 'not stated'}, not ${c.type}`);
            if (s.cosRatio !== c.ratio) differs.push(`its commission is ${s.cosRatio ?? 'not stated'}, not ${c.ratio}`);
            if (c.type === TYPE.fixed) {
                if (s.ladderCosRatio !== null && s.ladderCosRatio !== 0) differs.push(`its second value is ${s.ladderCosRatio}, not none`);
            } else if (s.ladderCosRatio !== c.second) differs.push(`its second value is ${s.ladderCosRatio ?? 'not stated'}, not ${c.second}`);
            if (c.type === TYPE.ladder) {
                if (s.ladderBar === null) gaps.push('its ladder threshold (ladder_bar) is not given back');
                else if (s.ladderBar !== c.bar) differs.push(`its ladder threshold is ${s.ladderBar}, not ${c.bar}`);
            }
            if (c.type === TYPE.double) {
                if (s.adRequirement === null) { if (input.ad.length > 0) gaps.push('its 投放内容要求 (strategy_info.ad_requirement) is not given back'); }
                else if (s.adRequirement.join(',') !== input.ad.join(',')) differs.push(`its 投放内容要求 is ${adWords(s.adRequirement)}, not ${adWords(input.ad)}`);
            }
            if (s.endTime === null) differs.push('its end_time is not stated');
            else if (input.end.long ? !s.endTime.startsWith('3000-') : s.endTime !== input.end.text) differs.push(`its end_time is ${s.endTime}, not ${input.end.long ? 'long-term (year 3000)' : input.end.text}`);
            const line = strategyLine(s);
            if (differs.length > 0) return { text: `one new strategy appeared, ${line}, but it differs from the request: ${differs.join('; ')}`, created };
            let reason = null;
            let creators = null;
            try {
                creators = await readKolList(t, id, s.strategyId);
            } catch (err) {
                if (stopOf(err)) throw err; // a wall or a login that has gone ends the run: it is never read as "the list could not show the creators"
                reason = `the creators of the new strategy could not be read: ${String(err?.message ?? err).slice(0, 300)}`;
            }
            let listed = null;
            if (creators !== null) {
                const wanted = new Set(input.uids);
                const have = new Set(creators.creators.map((x) => x.uid));
                const missing = input.uids.filter((u) => !have.has(u));
                const extra = creators.creators.filter((x) => !wanted.has(x.uid));
                const otherApp = creators.creators.filter((x) => wanted.has(x.uid) && x.appId !== null && x.appId !== input.appId);
                listed = { listed: creators.creators.length, missing: missing.length, extra: extra.length };
                if (!creators.complete) reason = `the creators list is not complete (${creators.creators.length} rows, the answer's total is ${creators.total})`;
                else if (missing.length > 0 && creators.creators.some((x) => !/^\d+$/.test(x.uid))) {
                    reason = `the creators list shows uids that are not the typed digits (masked or encrypted?): ${missing.length} of the ${input.uids.length} requested creator(s) cannot be compared with the ${creators.creators.length} listed`;
                } else if (missing.length > 0) reason = `${missing.length} of the ${input.uids.length} requested creator(s) are not listed (the page tags new creators 提交后次日0点生效: they may appear later)`;
                else if (extra.length > 0) reason = `the list also holds ${extra.length} creator(s) that were not requested`;
                else if (otherApp.length > 0) reason = `${otherApp.length} listed creator(s) carry another app_id than ${input.appId}`;
            }
            if (reason !== null || gaps.length > 0) {
                return { text: `one new strategy appeared, ${line}, with the requested terms${gaps.length ? ` (not comparable: ${gaps.join('; ')})` : ''}, but ${reason ?? 'the read-back could not compare everything'}`, created, newStrategyId: s.strategyId, ...(listed ? { creators: listed } : {}) };
            }
            return { text: desired, created, newStrategyId: s.strategyId, creators: listed };
        },
        watchFields: ['promotionId', 'strategyId', 'cosRatio'],
        expectFields: ['status'],
        extra({ read, observed, prepared, inspected }) {
            const created = observed === null ? [] : [...observed].flatMap(([productId, o]) => (o.created ?? []).map((s) => ({ productId, ...s })));
            return {
                evidence: 'grade B: the requests are what the create page\'s own code builds; no answer of getPromotionData, allKolCosLimit (with product ids), check/user, the strategy drawer\'s list or getStrategyKolList has ever been captured, and this command has never been run against the platform',
                navigation: { isMultiLevel: prepared.nav.isMultiLevel, isAdDoubleCos: prepared.nav.isAdDoubleCos, strategySingleEditLimit: prepared.limit },
                creators: {
                    platform: input.platform, appId: input.appId, count: input.uids.length,
                    check: inspected !== null && inspected.check !== null
                        ? { askedFor: inspected.candidates, verdicts: inspected.check.verdicts.map((v) => ({ uid: v.uid, addable: v.addable, reminder: v.reminder, reason: v.reason, errors: v.errors })) }
                        : { askedFor: [], skipped: inspected?.skipped ?? 'not asked' },
                },
                commission: { type: TYPE_NAME[input.type], mode: input.mode === 'same' ? '统一设置' : '分别设置', perProduct: input.targets.map((x) => ({ productId: x.id, ratio: x.commission.ratio, bar: x.commission.bar, second: x.commission.second })) },
                end: { text: input.end.text, longTerm: input.end.long },
                adRequirement: input.ad,
                lowCommission: { status: prepared.rule.status, floor: prepared.rule.floor, rule: prepared.rule.mode === 'refuse' ? 'effect period: a value below the floor is refused' : prepared.rule.mode === 'warn' ? 'warning period: a value below the floor is only warned about' : 'not in a low-commission period: no floor' },
                sampleRules: { saved: false, matchSampleFalse: [...read.matchSample].filter(([, v]) => v === false).map(([id]) => id), note: 'this command never saves sample rules (the page\'s 样品规则 step is a separate write)' },
                ...(created.length > 0 ? { createdStrategies: created } : {}),
                undoHint: 'close a new strategy with "buyin promotion-strategy-close --product <product id> --id <strategy id> --designated" (reversible with "-recover … --designated") or delete it with '
                    + '"buyin promotion-strategy-delete … --designated" (cannot be undone) — without --designated they refuse kind 2 on purpose — or in the page\'s strategy drawer (已推广商品 › 查看 › 策略 › 关闭 / 删除); '
                    + '"buyin promotion-strategy-state --product <product id>" lists the new strategies',
                effectNote: 'creating a designated strategy names its creators; the 策略变更提醒 texts of the creators\' check are the only place where the platform says whether a creator is moved out of another strategy, and whether the creators are told is not known',
            };
        },
    };
    return runCreateFlow(hooks, opts, ctx);
}

