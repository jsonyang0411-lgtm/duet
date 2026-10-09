// The body of the 千川 全域推广 · 全店托管 plan-create request, built the way the front end builds it, and the rules the page applies before it sends it.
// Not a command: it exports no `run`. Pure: no browser, no network. (create-body.mjs is the 商品自选 sibling: read its header first — the form engine, the lodash
// merge of every field's transformer output, and the grade of the evidence are the same; only what differs for the whole-shop form is here.)
//
// WHICH FORM THIS IS (bundle store qianchuan, read 2026-09-30; citations are "file @offset", offsets are file offsets, re-checked against the store on 2026-09-30; "pmc" is the plan-page app
// `qc/uni-pmc`, gfversion 1.0.1.1169, "create app" is `qc/uni-creation`): the plan page creates a whole-shop plan from its 全店托管 tab, through the creation modal (module 892654, pmc index~33 @74712), and
// in this build that form is the 乘方 generation: the plan it names is "<date>_乘方全店托管_<time>" (pmc index~158.c8810c57.js @52826), the ROI goal is titled "综合营销ROI目标" and the form-level transformer
// sets autoManageCmd.adlabScene 1 = OverallMarketing (pmc index~158 @52452 `overall-shop-creation-form`). Two builders exist for it, told apart by the account's whitelist flag `inUniShopMultiUid`
// (pmc index~33 @30623 ShopCard, index~34 @41865 OverallAdList): the SINGLE-抖音号 form (builder module 92090, pmc index~158 @56229; container module 6468, pmc index~34 @9132; submit module 164346,
// pmc index~34 @3502, button 「一键全店省心投放」) and the MULTI-抖音号 form (builder module 744043, pmc index~158 @45920; container module 987213, pmc index~33 @70104; submit module 674454, index~33 @59008,
// button 「一键省心投放全店」). The multi form does not use ad/create — it posts to /ad/api/creation/agw/BatchCreateAutoAwemeOrders (pmc index~162 @56533, module 87787) — and is NOT modelled here.
// The plan page has a THIRD way in, for an advertiser with no 全域 plan at all: its empty page mounts the new-customer tab (pmc index~11.bf37012b.js @38075), which shows the lazy chunk 9027
// `NewCustomerShopRoi2Creation` (the 全域 generation of the shop: `isUniPromShop` without adlabScene, name "商品全店托管", form-level transformer `CreateOrderForUniPromShop`, create app index~95.ad45bf2f.js
// @52469) when `showOverallCreation` is false — and index~37 @68482, the page that mounts it, passes none — and chunk 8063 `NewCustomerOverallShopRoi2Creation` when it is true (the chunk names are in
// the runtime's map, create app index~3cb7ae99.e7a6e2f9.js @86583). Neither chunk file is in the bundle store, so what they send is NOT modelled here (evidence request in the handoff).
//
// HOW THE SINGLE FORM BUILDS THE BODY (module 92090, its layout `ee` @~59500): the form engine runs the form-level transformers `[overall-shop-creation-form, OrderNameAutoGen…ForOverallShop]`,
// then the transformer of every field whose display is not "none", in layout order, and merges the outputs (create-body.mjs `lodashMerge`); the merged object is what `creationFormSubmit`
// POSTs as it is to /ad/api/creation/v1/ad/create (pmc index~151.374b92f5.js module 688641 @15172 `httpRequest({url, method: "POST", data})`; create app index~95 @49900). The layout has, in order:
// 抖音号, a display-only 投放标的 row (no transformer), 排除商品, AIGC, 成本项, 深度转化, 投放方式, 日预算, ROI目标, the estimate (a transformer only) and — for the whitelist flags — 智能运费险 / 智能分期免息.
// What each contributes (every transformer below was read in the pmc copy; the create-app twin is given where an earlier version of this file cited that):
//   form-level  overall-shop-creation-form  orderChannel Local(1), marGoal 1, campaignType Feed(1), deliveryCmds[0].deliveryStrategyCmd { QCPXMode ON(2), scheduleType 1 },
//                                           autoManageCmd { adlabMode 1, enableAutoManage true, isUniPromShop true, adlabScene 1 }     (pmc index~158 @52452 / @61445)
//   form-level  …ForOverallShop (name)      orderName "<Y/M/D>_乘方全店托管_<HH:mm:ss>" from the browser clock: zh-CN date (no zero padding), 24-hour time   (pmc index~158 @52826; create app index~95 @54025)
//   抖音号      AwemeInfoTransformer        extra.boundUserID [id], deliveryCmds[0].promotionObjectCmd.iesCoreUserId, …createCreativeInfo.creativeSetting.iesCoreUserId: the id is
//                                           `createInfo.userInfo.userId` of get-config-v2 (initializer AwemeInfoInitializer `{...createInfo.userInfo, advName}`, pmc index~152.cbdf07f7.js @53295,
//                                           transformer @54690; create app index~101.3f084509.js @21725) — the user does not choose it
//   排除商品    BlockProductCreateOrder     deliveryCmds[0].promotionObjectCmd.blockProductList: the excluded product ids, [] by default (module 621298, pmc index~150.5b3dc237.js @4012)
//   AIGC        …CreateOrderForUniPromShop  autoManageCmd.enableAigcCreative true (initializer value true, pmc index~151.374b92f5.js @45745; transformer @55918); the field is visible — and so sent — only
//                                           when `!ux && !Wn && !As && smartBidType is 控成本 && userId` holds (module 473580, pmc index~152 @14480, reaction @53939; the predicates are module 164646, pmc index~153
//                                           @18204: ux = official and not the "authorised and creates aweme" kind, Wn = 合作达人, As = 合作达人单视频; create app index~96.c258eb5f.js @63188, module 73580)
//   成本项      CreateOrderForOverallShop   deliveryCmds[0].deliveryStrategyCmd.overallROICostItems [BaseAdFee 3, NoCommission 4], sorted (initial value pmc index~153.b3221610.js @64388, transformer module 252951,
//                                           pmc index~154.d0f11acd.js @7032; enum OverallROICostItem index~07b822cc.ffc74bfd.js @55364); the layout entry has no component: no control changes them
//   深度转化    CreateOrderForUniPromShop   …deliveryStrategyCmd.deepExternalAction 576 = PurePayROI (pmc index~153 @30541 `CreateForOverallShop`, transformer @33165; the virtual period switch is shown only
//                                           with the flag Hit24PurPayROI)
//   投放方式    …CreateOrderForOverallShop  …deliveryStrategyCmd.smartBidType 0 = 控成本 (the initializer returns CUSTOM unconditionally, pmc index~155.d7b0f5d4.js @21502; transformer @23440)
//   日预算      CreateOrder (budget)        …deliveryStrategyCmd { budget: String(yuan × 100000), budgetMode 0 = PERDAY } (module 184788, pmc index~150 @37670, transformer @48410; `_v` module 976731, pmc index~151 @6670)
//   ROI目标     Roi2GoalCreateOrder…Shop    …deliveryStrategyCmd.ecpRoi2Goal Number(goal)    (pmc index~154 @54743; create app index~103 @37057)
//   估算        EstimateCreateOrderForUniPromShop  {} for 控成本: it returns a deliveryExtra only when the mode is 放量 (module 338227, pmc index~153 @47453, transformer @58490)
// There is no aavid in this body (the request layer puts the account in the query), no UTMParams, no orderSourceTag, no campaignScene, no schedule (the base sets scheduleType 1 = 长期投放)
// and no 智能优惠券 field (the base sets QCPXMode ON): none of them is a field of this form.
//
// FIELDS NOT MODELLED (each stops the command with the reason, or is stated in its help): 排除商品 (always []), the 智能运费险 and 智能分期免息 fields that the form adds for accounts with the
// whitelist flags inSmartShippingInsuranceWhiteList / inSmartInstallmentWhiteList (their defaults come from GetSmartShippingInsuranceSwitch and a whitelist; pmc index~158 @57900 layout
// `...a?[S,V]` and `...r?[z]`), the 无号 plan (createInfo.userInfo without a userId), the 24-hour ROI period switch (visible with the flag Hit24PurPayROI; the page's default, 576, is what is sent).
//
// GRADE OF THE EVIDENCE: B — built from the page's own front-end code, read and cited; the shop create request has not been seen on the wire (no shop can be created on the account whose
// captures exist: it already has a 全店托管 plan, and the page shows the creation card only for a shop without one, or the tip for a shop that deleted its plan — both need createInfo).
// What is assumed beyond the code is said where it matters (the shape of createInfo, which no capture holds; the answers of batch-get-suggestion and get-suggested-budget-v2; the browser's
// clock being Beijing time).

import {
    BUDGET_MODE_PERDAY, CAMPAIGN_TYPE_FEED, CreateInputError, EXTERNAL_ACTION_PURE_PAY_ROI, MAR_GOAL_PRODUCT, QCPX_MODES, SCHEDULE_TYPES, SMART_BID_TYPES, checkRoi,
    fragmentAigc, fragmentAweme, fragmentBudget, fragmentDeepExternalAction, fragmentOverallCostItems, fragmentRoiGoal, fragmentSmartBidType, mergeFragments, parseAmount,
} from './create-body.mjs';

/** orderChannel Local — pmc module 449631 `G2v` / create app module 49631 `G2v`: Local 1 (also ORDER_CHANNEL_LOCAL of create-body-live.mjs). */
export const ORDER_CHANNEL_LOCAL = 1;
/** AdlabScene.OverallMarketing — create app index~71.5352b926.js @119039: Default 0, OverallMarketing 1. */
export const ADLAB_SCENE_OVERALL_MARKETING = 1;
/** OverallROICostItem — index~07b822cc.ffc74bfd.js @55364: StarMaterial 1, AllianceCostRatio 2, BaseAdFee 3, NoCommission 4. */
export const OVERALL_ROI_COST_ITEM = Object.freeze({ starMaterial: 1, allianceCostRatio: 2, baseAdFee: 3, noCommission: 4 });
/** The cost items this form sends: its initial value [BaseAdFee, NoCommission] (pmc index~153 @64388); the form has no control that changes them. */
export const SHOP_COST_ITEMS = Object.freeze([OVERALL_ROI_COST_ITEM.baseAdFee, OVERALL_ROI_COST_ITEM.noCommission]);
/** EcpAccountType.Fxg — pmc index~105.6a6a72c2.js @9202: the plan page loads the shop config only for such an account (module 722192, index~161.faf99eb4.js @35751). */
export const ECP_ACCOUNT_TYPE_FXG = 1;
/** The label the page puts in the plan's name (index~158 @52826). */
export const SHOP_NAME_LABEL = '乘方全店托管';
/** Budget bounds in yuan the page falls back to when the platform names none (pmc module 770247, index~150.5b3dc237.js @37195, through `G7` of module 884393 @56674: zQ 300 for 控成本, dM 30 for 放量, RV 999999999.99; create app module 70247). */
export const SHOP_BUDGET_DEFAULTS = Object.freeze({ min: 300, max: 999999999.99 });
/** AuthType values of the 抖音号 rows (aweme-accounts.mjs AUTH_TYPES): 1 Official, 2 Self, 3 AwemeCooperator, 4 AwemeCooperatorSingleVideo, 5 AwemeCooperatorLiveRoom. */
const AUTH = Object.freeze({ official: 1, self: 2, cooperator: 3, cooperatorSingleVideo: 4 });
/** HighestAuthType AccountAuthorizationAndCreateAweme (create-body.mjs). */
const HIGHEST_ACCOUNT_AUTH_AND_CREATE = 5;

// ---------------------------------------------------------------------------------------------------------------------
// Fragments (one per page transformer; the ones create-body.mjs already transcribes are reused, the whole-shop ones are here)

/** The form-level `overall-shop-creation-form` (pmc index~158.c8810c57.js @52452 / @61445): the base keys and the first deliveryCmds element. */
export function fragmentShopBase() {
    return {
        transformer: 'overall-shop-creation-form', module: 92090,
        data: {
            orderChannel: ORDER_CHANNEL_LOCAL, marGoal: MAR_GOAL_PRODUCT, campaignType: CAMPAIGN_TYPE_FEED,
            deliveryCmds: [{ deliveryStrategyCmd: { QCPXMode: QCPX_MODES.on, scheduleType: SCHEDULE_TYPES.fromTime } }],
            autoManageCmd: { adlabMode: 1, enableAutoManage: true, isUniPromShop: true, adlabScene: ADLAB_SCENE_OVERALL_MARKETING },
        },
    };
}

/** The form-level `OrderNameAutoGenTransformerForOverallShop` (index~158 @52826): the plan name, made from the browser's clock at submit. */
export function fragmentShopName(name) {
    return { transformer: 'OrderNameAutoGenTransformerForOverallShop', module: 92090, data: { orderName: name } };
}

/** `BlockProductCreateOrder` (pmc module 621298, index~150.5b3dc237.js @4012): the ids of the excluded products — [] unless 排除商品 was used (not offered here). */
export function fragmentBlockProducts(ids = []) {
    return { transformer: 'BlockProductCreateOrder', module: 621298, data: { deliveryCmds: [{ promotionObjectCmd: { blockProductList: [...ids] } }] } };
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * The plan name the page generates (`OrderNameAutoGenTransformerForOverallShop`, index~158 @52826): [toLocaleDateString("zh-CN"), "乘方全店托管", toLocaleTimeString("zh-CN", {hour12:false})]
 * joined with "_". Made here from the Beijing clock (UTC+8, no daylight saving) without Intl, so it does not depend on the ICU data of the machine: the date has no zero padding
 * ("2026/9/30"), the time is 24-hour with two digits ("09:05:03"; "00:…" at midnight — an engine that writes 24:… there would differ in that hour only). The page uses the operator's own
 * browser clock; that it is Beijing time is an assumption.
 */
export function shopOrderName(nowMs) {
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError('shopOrderName: nowMs must be a whole number of milliseconds');
    const d = new Date(nowMs + 8 * 3600 * 1000);
    return [`${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`, SHOP_NAME_LABEL, `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`].join('_');
}

/**
 * Whether the page's AIGC field is visible, hence sent (create app module 73580, index~100.62f0d5e2.js @10248, with the predicates of module 64646, index~101 @55585): the 抖音号 exists,
 * the mode is 控成本 (always, here), and the 抖音号 is not a 合作达人 (auth type 3), a 合作达人单视频 (4), nor an official account that is not the "authorised and creates aweme" kind.
 * `userInfo` is createInfo.userInfo, whose fields no capture shows: authTypes / highestAuthType are read when it carries them, as the page reads them.
 */
export function showAigcForShop(userInfo) {
    if (userInfo === null || typeof userInfo !== 'object' || Array.isArray(userInfo)) return false;
    const types = Array.isArray(userInfo.authTypes) ? userInfo.authTypes : [];
    const official = types.includes(AUTH.official);
    const officialNotCreator = official && userInfo.highestAuthType !== HIGHEST_ACCOUNT_AUTH_AND_CREATE;
    const cooperator = types.includes(AUTH.cooperator);
    const single = types.includes(AUTH.cooperatorSingleVideo);
    return !officialNotCreator && !cooperator && !single && typeof userInfo.userId === 'string' && userInfo.userId !== '';
}

/**
 * The whole 全店托管 create body for these decisions, and the fragments it was merged from, in the order the page runs them: the two form-level transformers, then the fields in layout order.
 * @param {object} p
 * @param {string} p.userId       createInfo.userInfo.userId (the 抖音号 the platform names for the shop)
 * @param {string} p.budgetUnits  the day budget in 1/100000 yuan, as text
 * @param {number} p.roi          the 综合营销ROI goal, a number
 * @param {string} p.name         the plan name (shopOrderName)
 * @param {boolean|null} p.aigc   true when the AIGC field is visible (showAigcForShop), null when it is not (nothing is sent for it)
 */
export function buildShopBody(p) {
    if (typeof p.userId !== 'string' || p.userId === '') throw new TypeError('buildShopBody: userId must be the 抖音号 id as text');
    if (typeof p.budgetUnits !== 'string' || !/^[1-9]\d*$/.test(p.budgetUnits)) throw new TypeError('buildShopBody: budgetUnits must be text of digits (yuan × 100000)');
    if (typeof p.roi !== 'number' || !Number.isFinite(p.roi) || p.roi <= 0) throw new TypeError('buildShopBody: roi must be a positive number');
    if (typeof p.name !== 'string' || p.name === '') throw new TypeError('buildShopBody: name must be text');
    if (p.aigc !== null && typeof p.aigc !== 'boolean') throw new TypeError('buildShopBody: aigc must be true, false or null');
    // create-body.mjs transcribes the same field code for the 商品自选 form; the output is identical, the label says which transformer of THIS form it stands for.
    const as = (fragment, transformer, module) => ({ ...fragment, transformer, module });
    const fragments = [
        fragmentShopBase(),
        fragmentShopName(p.name),
        fragmentAweme({ userId: p.userId }),
        fragmentBlockProducts([]),
        ...(p.aigc === null ? [] : [as(fragmentAigc(p.aigc), 'EnableAigcCreativeCreateOrderForUniPromShop', 93653)]),
        as(fragmentOverallCostItems(SHOP_COST_ITEMS), 'CreateOrderForOverallShop (overallROICostItems)', 252951),
        as(fragmentDeepExternalAction(EXTERNAL_ACTION_PURE_PAY_ROI), 'CreateOrderForUniPromShop (deepExternalAction)', 40648),
        as(fragmentSmartBidType(SMART_BID_TYPES.custom), 'SmartBidTypeCreateOrderForOverallShop', 71826),
        fragmentBudget(p.budgetUnits),
        as(fragmentRoiGoal(p.roi), 'Roi2GoalCreateOrderForUniPromShop', 19884),
    ];
    return { body: mergeFragments(fragments), fragments };
}

// ---------------------------------------------------------------------------------------------------------------------
// The rules the page applies to the two numbers the caller decides

/** What a usage error of this file is (create-body.mjs's class: the command turns it into its own usage error). */
export { CreateInputError };

/** The day budget as typed: a plain decimal of at most two decimals and more than 0. The RANGE is the platform's (shopBudgetRangeProblem): it comes with the suggestion. Returns { yuan, units, cents }. */
export function checkShopBudget(value) {
    const { text, cents } = parseAmount(value, 'budget (yuan)');
    if (cents < 1n) throw new CreateInputError('budget must be more than 0 yuan (the range comes from the platform: the page reads it with get-suggested-budget-v2)');
    return { yuan: text, units: String(cents * 1000n), cents };
}

/** The ROI goal as typed: 0.01 ~ 10000, at most two decimals (checkRoi of create-body.mjs). The account's cap is the platform's (shopRoiProblems). Returns the number the page sends. */
export const checkShopRoi = checkRoi;

/** A number the page coerces with Number(): a finite non-negative number, or text of a plain decimal; anything else is not one. */
const asNumber = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : null);

/**
 * The range the page holds the day budget to (pmc: the field's validator BudgetValidatorForUniPromShop = module 33879 @54759 of index~150.5b3dc237.js, whose `rangeValidator` is module 253618 @51887:
 * `budgetMin || 300` .. `budgetMax || 999999999.99` yuan, message `预算不少于${min}元，不超过${Number(max).toLocaleString("en-US")}元，请正确输入`; the suggestion reaction `Z`, @42949, sets the field's
 * `suggestBudget` only when the rounded budget is truthy; create app module 50652 `h`, index~95 @8528, is the twin): the platform's own numbers count only when its answer carried a suggested budget
 * at all. Returns the message of the page when the amount is outside, or null.
 * @param {string} yuanText  the amount as typed (already checked by checkShopBudget)
 * @param {{ budget: number|null, budgetMin: number|null, budgetMax: number|null }|null} suggestion  readShopBudgetSuggestion's answer, or null for none
 */
export function shopBudgetRangeProblem(yuanText, suggestion) {
    const { cents } = parseAmount(yuanText, 'budget (yuan)');
    const use = suggestion !== null && suggestion !== undefined && suggestion.budget !== null && suggestion.budget !== undefined;
    const min = use && suggestion.budgetMin ? suggestion.budgetMin : SHOP_BUDGET_DEFAULTS.min;
    const max = use && suggestion.budgetMax ? suggestion.budgetMax : SHOP_BUDGET_DEFAULTS.max;
    const minCents = BigInt(Math.round(min * 100));
    const maxCents = BigInt(Math.round(max * 100));
    if (cents >= minCents && cents <= maxCents) return null;
    return `预算不少于${min}元，不超过${Number(max).toLocaleString('en-US')}元，请正确输入`;
}

/**
 * What the page's ROI validator says about the goal (pmc index~154.d0f11acd.js: `ValidatorForOverallShop` @55714 with its function `e9` @55204, which asks, in this order, (1) `roi2UpperBound &&
 * Number(goal) > Number(roi2UpperBound)` — an ERROR "当前设置过高，为保障基本的跑量能力，最大不超过<cap>", (2) the required / number / range validators, called with marGoal LivePromGoods, whose
 * range function `y` @65102 takes `roi2UpperBound || 10000` as the maximum, and (3) `suggestRoi && goal > suggestRoi` — a WARNING "当前设置偏高"; create app module 52435, index~103.c9aeb40a.js
 * @50345, is the twin): the ACCOUNT'S CAP is the `roi2UpperBound` of the first output of roi2-goal/batch-get-suggestion for the goal typed, written into the field's suggestInfo by the reaction
 * SuggestRoi2GoalForOverallShop (pmc index~154 @43152, the request builder `C` @40730). A goal above the platform's suggested goal is a warning the page lets through (its submit runs with
 * preserveWarning). The fixed 0.01 ~ 10000 range is checkShopRoi's.
 * @param {number} roi  the goal as sent
 * @param {{ ecpRoi2Goal: number|null, roi2UpperBound: number|null }|null} suggestion  the first output of the platform's answer, or null when none was read
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function shopRoiProblems(roi, suggestion) {
    const errors = [];
    const warnings = [];
    if (suggestion === null || suggestion === undefined) return { errors, warnings };
    const cap = asNumber(suggestion.roi2UpperBound);
    if (cap !== null && cap > 0 && roi > cap) errors.push(`当前设置过高，为保障基本的跑量能力，最大不超过${suggestion.roi2UpperBound}`);
    const suggested = asNumber(suggestion.ecpRoi2Goal);
    if (suggested !== null && suggested > 0 && roi > suggested) warnings.push('当前设置偏高（高于平台建议的ROI目标，页面只警告不拦截）');
    return { errors, warnings };
}

// ---------------------------------------------------------------------------------------------------------------------
// The gates: when the page shows the creation form at all

/**
 * What get-config-v2 says about a plan the shop already HAS, as a list of the fields that say so (empty: none does). A shop that deleted its plan answers hasAd true and none of these.
 * The fields are read as they are: a real `false` or an absent one says nothing, only `true` (and a named plan id — `availableAdId`, or the `id` of `availableAdInfo`, which is the page's own test
 * for "there is a plan to show") counts.
 * @param {{ hasUndeletedAd?: boolean|null, hasAvailableAd?: boolean, availableAdId?: string|null, availableAdInfoId?: string|null }} config
 */
export function existingPlanEvidence(config) {
    const list = [];
    if (config.hasUndeletedAd === true) list.push('hasUndeletedAd 为 true');
    if (config.hasAvailableAd === true) list.push('hasAvailableAd 为 true');
    if (config.availableAdId !== null && config.availableAdId !== undefined) list.push('availableAdId 点名了一个计划');
    if (config.availableAdInfoId !== null && config.availableAdInfoId !== undefined) list.push('availableAdInfo.id 点名了一个计划');
    return list;
}

/**
 * Whether the page's way in for this answer is the TIP for a shop that deleted its plan (hasAd true, createInfo there, nothing says a plan exists) rather than the creation card: the state in which
 * the page's rules about the tip — the promotion period among them — decide whether there is an entry at all, so the state in which the command reads the promotion flag.
 * @param {{ hasAd: boolean, createInfo: object|null }} config   readShopConfig's answer
 */
export function onTipPath(config) {
    return config.hasAd === true && config.createInfo !== null && config.createInfo !== undefined && existingPlanEvidence(config).length === 0;
}

/**
 * Why the page would NOT offer this account the single-抖音号 全店托管 creation form, as a list of reasons (empty: it would). Each rule is the page's, with its source:
 *  - the plan page loads the shop config only for a 小店 account, ecpAccountType Fxg (pmc index~161.faf99eb4.js @35751 module 722192; index~157.0b50d0af.js @42859 module 540773);
 *  - the 全店托管 tab exists only when get-option says supportUniPromShop (pmc index~160.46a67148.js @53847 store `uniPromShopConfig`, `isUniPromShopTab`);
 *  - there are TWO ways in to the same form (the creation modal, module 892654 of index~33 @74712, which mounts module 6468 of index~34 @9132 → the form builder `et` of module 92090), and both need `createInfo`:
 *    (1) a shop with no plan: `showUniPromShopCreation = !!createInfo && !hasAd` (index~160 @55366 `U`), the tab's card 「新建乘方全店托管」 (ShopCard, module 31931 of index~33 @30623, the label @33426) opens the modal;
 *    (2) a shop that DELETED its plan: the tip (module 726522 of index~33 @76447, mounted for a non-multi account by OverallAdList, index~34 @41300: `!multi && isUniPromShopTab && showUniPromShopCreationTip`),
 *        which opens the same modal with the scene QC_PC_OVERALL_SHOP_MAIN_TIP. The tip flag is `R = F ? createInfo.canCreate === false : D` with `D = (showGuideForTopPotentialProducts && path !==
 *        "/uni-prom/overall") ? (!["1","2","3"].includes(pcCreateInfoHint) && !!createInfo && hasAd) : (!!createInfo && hasAd)` (index~160 @54855 `D`, @55201 `R`) and `F = !!(IsHit520 || IsHit618 || ThemeStage != null)`
 *        (the promotion flag, @56456 `q`). So in a PROMOTION PERIOD the page offers this tip to a shop that can create (canCreate true) not at all. The tip's own words follow the hint: 1 「您已删除全店计划，
 *        当前无在投的全店托管，您可立即开启全店托管」 (the only one that invites the form for this state), 2 「…请新建无号计划投放商品卡方图」, 3 「…请新建全店计划选择“可投商城”抖音号进行投放」, and for any
 *        other hint, or none, 「全店计划暂不支持投放」 with a click that only shows the reasons why it cannot (the same module, @76447);
 *    a shop that HAS a plan gets neither: the card's button reads 「升级为乘方全店托管」 and goes to that plan's detail (ShopCard, `hasAd` ? jump to the plan : open the modal) — not this command;
 *  - with `canCreate` false the modal shows its "cannot create" panel instead of the form (`pcCreateInfoHint` 1 / 2 / 3 say why; index~33 @74990, @34493);
 *  - the multi-抖音号 form (whitelist inUniShopMultiUid), the 智能运费险 / 智能分期免息 fields (whitelist flags) and a plan without a 抖音号 are what this command does not model.
 * THE TIP'S ENTRY IS AN ALLOW-LIST (the state has no sample on the wire, and the write spends money and cannot be undone): it is offered only when the answer says, in so many words, everything the tip
 * is built on — hasAd true, hasUndeletedAd explicitly false, no availableAdInfo at all, the hint 1, createInfo.canCreate true, and no promotion period. A missing or contradictory field blocks, and the
 * reason names it; the page's own test for the tip is looser (`createInfo && hasAd`), but it has no second plan to fear, this command writes one. Pure: the promotion flag is an argument — a caller
 * must pass the answer of readShopPromotion whenever `onTipPath(config)` holds (nothing else reads it), or this throws.
 * @param {{ ecpAccountType: number, flags: object }} facts   readShopFacts' answer
 * @param {{ supportUniPromShop: boolean }} option             readShopOption's answer
 * @param {{ hasAd: boolean, hasUndeletedAd?: boolean|null, hasAvailableAd?: boolean, availableAdId?: string|null, hasAvailableAdInfo?: boolean, availableAdInfoId?: string|null, createInfo: object|null,
 *   pcCreateInfoHint: string|null, existingAdlabScene: number|null }} config   readShopConfig's answer
 * @param {{ active: boolean, hit520?: boolean, hit618?: boolean, themeStage?: string|number|null }|null} [promotion]   readShopPromotion's answer (needed on the tip's path only)
 */
export function shopGateReasons({ facts, option, config, promotion = null }) {
    const reasons = [];
    if (facts.ecpAccountType !== ECP_ACCOUNT_TYPE_FXG) {
        reasons.push(`账户类型不是小店（user/info 的 accountInfo.ecpAccountType 读到 ${facts.ecpAccountType}，页面只对 Fxg=${ECP_ACCOUNT_TYPE_FXG} 的账户读取全店托管配置），页面没有全店托管入口`);
    }
    if (!option.supportUniPromShop) reasons.push('get-option 的 supportUniPromShop 不是 true：页面不显示「全店托管」页签');
    const existing = existingPlanEvidence(config);
    if (existing.length > 0) {
        const generation = config.existingAdlabScene === 0 ? '（现有计划是全域代的全店托管，adlabScene 0；页面对它给的是「升级为乘方全店托管」，跳到该计划的详情，不是这个创建表单）'
            : config.existingAdlabScene === ADLAB_SCENE_OVERALL_MARKETING ? '（现有计划已经是乘方全店托管，adlabScene 1）' : '';
        const contradiction = config.hasAd === true ? '' : '；hasAd 却不是 true，应答自相矛盾';
        reasons.push(`这个店铺已经有全店托管计划（get-config-v2：${existing.join('、')}${contradiction}）${generation}：一个店铺只有一个全店托管计划，页面只给没有计划的店铺「新建乘方全店托管」的卡片，`
            + '给删除过计划的店铺一条提示条，本命令不建第二个');
    } else if (config.createInfo === null) {
        reasons.push(config.hasAd === true
            ? 'get-config-v2 没有返回 createInfo（hasAd 为 true，店铺删除过计划）：页面的创建卡片和「点击开启全店托管」提示条都要 createInfo，两个入口都不显示'
            : 'get-config-v2 没有返回 createInfo：页面不显示创建表单');
    } else if (onTipPath(config)) {
        reasons.push(...tipEntryReasons(config, promotion));
    }
    if (config.createInfo !== null && config.createInfo.canCreate !== true) {
        const hint = config.pcCreateInfoHint === null ? '' : `（pcCreateInfoHint ${config.pcCreateInfoHint}）`;
        reasons.push(`createInfo.canCreate 不是 true${hint}：页面显示的是「暂不支持创建」面板，不是表单`);
    }
    if (config.createInfo !== null && config.createInfo.userId === null) {
        reasons.push('createInfo.userInfo 没有 userId（无号计划）：本命令没有建模无号计划的请求');
    }
    if (facts.flags.inUniShopMultiUid) {
        reasons.push('账户白名单 inUniShopMultiUid 为真：页面给的是多抖音号全店托管表单（BatchCreateAutoAwemeOrders），本命令没有建模');
    }
    if (facts.flags.inSmartShippingInsuranceWhiteList) reasons.push('账户白名单 inSmartShippingInsuranceWhiteList 为真：页面表单多一个「智能运费险」字段，本命令没有建模它的默认值和请求字段');
    if (facts.flags.inSmartInstallmentWhiteList) reasons.push('账户白名单 inSmartInstallmentWhiteList 为真：页面表单多一个「智能分期免息」开关，本命令没有建模它的默认值和请求字段');
    return reasons;
}

/** The promotion flags that are on, by the page's names (for a reason). */
const promotionFlagsOn = (promotion) => [promotion.hit520 === true && 'IsHit520', promotion.hit618 === true && 'IsHit618', promotion.themeStage !== null && promotion.themeStage !== undefined && 'ThemeStage']
    .filter(Boolean).join('、');

/**
 * The reasons the tip for a shop that deleted its plan is NOT an entry (see shopGateReasons: the allow-list). Called only for a state where `onTipPath(config)` holds.
 * The hints 2 and 3 block because the tip asks for another plan than this form makes; any other hint (or none) because the tip then says 「全店计划暂不支持投放」.
 */
function tipEntryReasons(config, promotion) {
    if (promotion === null || promotion === undefined || typeof promotion !== 'object') {
        throw new TypeError('shopGateReasons: a shop that deleted its plan is judged with the promotion flag of readShopPromotion (none was passed)');
    }
    const reasons = [];
    if (config.hasUndeletedAd !== false) {
        reasons.push(`get-config-v2 没有明确说这个店铺已没有未删除的计划（hasAd 为 true，hasUndeletedAd ${config.hasUndeletedAd === true ? '为 true' : '缺失'}）：无法确认它是「删除过计划」的店铺而不是仍有计划的店铺，`
            + '页面的提示条只看 createInfo 和 hasAd，但它不建计划；本命令要写，要应答明说 hasUndeletedAd 为 false 才放行，不建可能是第二个的计划');
    }
    if (config.hasAvailableAdInfo === true) {
        reasons.push('get-config-v2 带着 availableAdInfo（没有点名计划的 id）：删除过计划的店铺的应答不该描述一个在用的计划，应答自相矛盾，本命令不建可能是第二个的计划');
    }
    if (config.pcCreateInfoHint === '2') {
        reasons.push('pcCreateInfoHint 是 2：页面的提示条是「当前店铺已解绑官方抖音号，如需继续投放，请新建无号计划投放商品卡方图」，要的是无号计划，本命令没有建模');
    } else if (config.pcCreateInfoHint === '3') {
        reasons.push('pcCreateInfoHint 是 3：页面的提示条是「当前店铺已绑定官方抖音号，如需继续投放全店托管，请新建全店计划选择“可投商城”抖音号进行投放」，'
            + '这个表单怎样选号没有证据，本命令只发 createInfo 点名的那个抖音号，不代为选择');
    } else if (config.pcCreateInfoHint !== '1') {
        const said = config.pcCreateInfoHint === null ? '缺失' : `是 ${config.pcCreateInfoHint}`;
        reasons.push(`pcCreateInfoHint ${said}：页面的提示条对 1、2、3 之外的提示码（或没有提示码）显示的是「全店计划暂不支持投放」，点击只是查看不可投原因；只有 hint 1 是页面说「您可立即开启全店托管」的状态，`
            + '本命令不在别的提示码下建计划');
    }
    if (promotion.active === true && config.createInfo.canCreate !== false) {
        reasons.push(`大促期间（${promotionFlagsOn(promotion) || '大促标志为真'}）：页面在大促期间只对 createInfo.canCreate 为 false 的店铺显示「删除过计划」的提示条（提示条的显示条件此时是 canCreate === false），`
            + 'canCreate 不是 false 的店铺没有这个入口，本命令不在页面没有入口的状态下建计划');
    }
    return reasons;
}

// ---------------------------------------------------------------------------------------------------------------------
// The read-back: what the platform must hold for this request

const same = (a, b) => a === b;
const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The per-field checks of the read-back (runWritePlan `alsoRequested`): what the platform must hold for the plan this request creates. `row` is readShopPlan's row: planFacts of the
 * plan's ad-detail-plus plus `overallRoiCostItems`. Every field a create of this form sets and a detail carries is compared strictly; `isUniPromShop` is not (the detail has no such field).
 * The AIGC value is compared only when it was sent (when the field was hidden the platform's own default is not this run's business).
 */
export function shopExpectations({ userId, budgetUnits, roi, aigc }) {
    const list = [
        { field: 'marGoal', desired: MAR_GOAL_PRODUCT, matches: (r) => same(r.marGoal, MAR_GOAL_PRODUCT), observed: (r) => r.marGoal },
        { field: 'budget', desired: budgetUnits, matches: (r) => same(r.budget, budgetUnits), observed: (r) => r.budget },
        { field: 'budgetMode', desired: BUDGET_MODE_PERDAY, matches: (r) => same(r.budgetMode, BUDGET_MODE_PERDAY), observed: (r) => r.budgetMode },
        { field: 'smartBidType', desired: SMART_BID_TYPES.custom, matches: (r) => same(r.smartBidType, SMART_BID_TYPES.custom), observed: (r) => r.smartBidType },
        { field: 'ecpRoi2Goal', desired: roi, matches: (r) => same(r.ecpRoi2Goal, roi), observed: (r) => r.ecpRoi2Goal },
        { field: 'deepExternalAction', desired: EXTERNAL_ACTION_PURE_PAY_ROI, matches: (r) => same(r.deepExternalAction, EXTERNAL_ACTION_PURE_PAY_ROI), observed: (r) => r.deepExternalAction },
        { field: 'scheduleType', desired: SCHEDULE_TYPES.fromTime, matches: (r) => same(r.scheduleType, SCHEDULE_TYPES.fromTime), observed: (r) => r.scheduleType },
        { field: 'qcpxMode', desired: QCPX_MODES.on, matches: (r) => same(r.qcpxMode, QCPX_MODES.on), observed: (r) => r.qcpxMode },
        { field: 'adlabScene', desired: ADLAB_SCENE_OVERALL_MARKETING, matches: (r) => same(r.autoManage?.adlabScene, ADLAB_SCENE_OVERALL_MARKETING), observed: (r) => r.autoManage?.adlabScene ?? null },
        { field: 'adlabMode', desired: 1, matches: (r) => same(r.autoManage?.adlabMode, 1), observed: (r) => r.autoManage?.adlabMode ?? null },
        { field: 'enableAutoManage', desired: true, matches: (r) => same(r.autoManage?.enableAutoManage, true), observed: (r) => r.autoManage?.enableAutoManage ?? null },
        { field: 'overallRoiCostItems', desired: SHOP_COST_ITEMS.join(','), matches: (r) => r.overallRoiCostItems !== null && sameList([...r.overallRoiCostItems].sort((a, b) => a - b), [...SHOP_COST_ITEMS]), observed: (r) => (r.overallRoiCostItems === null ? null : r.overallRoiCostItems.join(',')) },
        { field: 'aweme', desired: userId, matches: (r) => r.awemeUserIds !== null && r.awemeUserIds.length === 1 && same(r.awemeUserIds[0], userId), observed: (r) => (r.awemeUserIds === null ? null : r.awemeUserIds.join(',')) },
    ];
    if (aigc !== null) list.push({ field: 'enableAigcCreative', desired: aigc, matches: (r) => same(r.enableAigcCreative, aigc), observed: (r) => r.enableAigcCreative });
    return list;
}

// ---------------------------------------------------------------------------------------------------------------------
// What a result says about the request

/**
 * What publishing does to OTHER objects, from the page's own words (for the result). The shop form's submit (single form: module 164346, pmc index~34.8bde2756.js @3502; its multi twin 674454, index~33 @59008) asks for no confirmation that lists
 * effects — only, for a 放量 plan, a budget warning — so the page makes no promise about other plans; the texts below are what the page says elsewhere about the shop plan and its neighbours.
 */
export function platformEffects() {
    return [
        'The form\'s own submit ("一键全店省心投放", pmc module 164346) shows no publish confirmation that names other plans; what the platform pauses, ends or takes over on the server is not announced by the page and is not read back here.',
        'The page\'s FAQ on the plan list says which products the shop plan leaves out: "商品全域投放-商品自选或随心推的商品、标准投放在投的商品、商品下架、库存不足等" (pmc index~160.46a67148.js @25093). The reverse holds on the 商品自选 create page: "该商品已创建「全店托管」计划。当前计划成功创建后，全店托管计划将停止投放该商品" (create app index~6.bd7ed744.js @37914).',
        'A shop has one 全店托管 plan: the page\'s card 「新建乘方全店托管」 is offered only while the shop has none (a shop with a 全域-generation plan is offered 「升级为乘方全店托管」 instead); for a shop that deleted its plan the page says "您已删除全店计划，当前无在投的全店托管，您可立即开启全店托管" (pcCreateInfoHint 1, pmc index~33 @58051) and that tip opens the same form. A plan created here starts delivering by the platform\'s own rules and spends the budget.',
        'After a successful create the page may offer a 好物直付 SMS verification (its "计划创建成功" dialog, modules 164346 and 674454); this command does not send any message.',
    ];
}

/** How well the request of this run is evidenced, in the ledger's grades. */
export function shopEvidence() {
    return {
        grade: 'B', seenOnTheWire: false,
        basis: 'the body is what the plan page\'s own 全店托管 form (module 92090) merges from its transformers (create-shop-body.mjs cites each); the two form-level transformers and every field of the form are read, '
            + 'but no shop create request has been captured on the wire, and the shape of createInfo — where the 抖音号 comes from — and the answers of roi2-goal/batch-get-suggestion and '
            + 'get-suggested-budget-v2 are read from the page\'s code only (grade C for those three answers)',
    };
}
