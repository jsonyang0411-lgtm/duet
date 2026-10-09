// The reads `qianchuan plan-create-shop` makes: what the plan page reads before it shows the 全店托管 creation form (account type and whitelist, get-option, get-config-v2), what the form
// reads once it is shown (the suggested budget), the platform's risk decision for creating an order, and the created plan read back. Not a command: it exports no `run`. Every request
// goes through readJson; every answer is checked against the shape a capture shows (marked A) or that the page's own code reads (marked C).
//
//   GET /ad/api/v1/account/user/info                   — accountInfo.ecpAccountType (A: an integer in every capture); the plan page loads the shop config only for Fxg (1).
//   GET /ad/api/v1/account/user/get-whitelist          — the account's flags (A: an object of booleans); the ones this form reads are listed in FLAGS.
//   GET /ad/api/creation/v1/shop-prom/get-option       — data.supportUniPromShop / supportNoAweme (A: two booleans in every capture, 4 captures).
//   GET /ad/api/creation/v1/shop-prom/get-config-v2    — the query is the plan page's own (pmc index~160.46a67148.js @53847 `I`; the same 15 flags in the same order as the captured
//                                                        uni-prom page request). data.hasAd / hasAvailableAd / availableAdId / availableAdInfo are captured (A) for an account that HAS a
//                                                        shop plan; `createInfo` (canCreate, userInfo.userId, isAllowMall) and `pcCreateInfoHint` are read from the page's code only (C): no
//                                                        capture holds them, because the only captured account already has a plan and then the answer carries no createInfo.
//   POST /ad/api/creation/v1/uni_prom/get-suggested-budget-v2 — the form's budget suggestion (create app index~95.ad45bf2f.js @14241; request C, answer C). Its `budget`, `budgetMin`
//                                                        and `budgetMax` are what the page's budget validator holds the amount to.
//   GET  /ad/api/creation/v1/aweme/get-account-risk-defense?event=order_create — as for every create (create-reads.mjs readRiskDecision); a rejection stops the run (76).
//   GET  /ad/api/promotion/agw/IsAdvHitGrandPromotion   — the promotion-period flag the plan page reads at start-up (pmc index~160.46a67148.js @56456 `q`): data.IsHit520 / IsHit618 are captured
//                                                        booleans (A: 5 captures, query aavid + gfversion); data.ThemeStage is read by the page (`!= null` counts) and is in none of the
//                                                        five answers (C). Asked only for a shop that deleted its plan: it decides whether the page shows the tip that opens the form.
//   GET  /ad/api/creation/v1/ad/ad-detail-plus?adid=    — the created plan (A: captured for a shop plan of the 全域 generation; the fields the 乘方 generation adds — adlabScene 1, a non-empty
//                                                        overallRoiCostItems, an ecpRoi2Goal — are C until a plan of that kind has been read).

import { DyError, riskStop } from '../../errors.mjs';
import { objectField, readJson, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { planDetail } from './campaign-detail.mjs';
import { accountGet } from './common.mjs';
import { PATHS, planFacts, readRiskDecision } from './create-reads.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { numberLike } from './create-shop-roi.mjs';
import { SHOP_BUDGET_DEFAULTS } from './create-shop-body.mjs';

const site = SITES.qianchuan;

export const SHOP_PATHS = Object.freeze({
    userInfo: PATHS.userInfo,
    whitelist: PATHS.whitelist,
    option: '/ad/api/creation/v1/shop-prom/get-option',
    config: '/ad/api/creation/v1/shop-prom/get-config-v2',
    budgetSuggestion: '/ad/api/creation/v1/uni_prom/get-suggested-budget-v2',
    promotion: '/ad/api/promotion/agw/IsAdvHitGrandPromotion',
    create: PATHS.create,
    detail: PATHS.planDetail,
});

/**
 * The query of the plan page's shop-config request (pmc index~160.46a67148.js @53847), value "true" each, in the page's order. The multi-抖音号 page adds isMultiAweme and needAutoFetchInfo:
 * not asked here, that form is not modelled.
 */
export const SHOP_CONFIG_PARAMS = Object.freeze({
    checkHasAd: true, needCreateInfo: true, checkIsNobidKeyAdvertiser: true, needCreateInfoWhenCannotCreate: true, checkHasAvailableAd: true, needPcCreateInfoHint: true,
    needAvailableAdInfo: true, needHitPriorityGuidedGroup: true, needGuideInfo: true, needPriorityConfig: true, checkHasUndeletedAd: true, needAvailableAdTopPotentialProducts: true,
    needAvailableBrotherAd: true, checkShowGuideForTopPotentialProducts: true, needIncentiveInfo: true,
});

/** The whitelist flags this form reads (each is the page's own window.whiteList key). */
export const FLAGS = Object.freeze([
    'inUniShopMultiUid', 'inSmartShippingInsuranceWhiteList', 'inSmartInstallmentWhiteList', 'HitOverallMarketingSuggestRoiGraph', 'hitCommissionFreeUpgrade', 'Hit24PurPayROI', 'inOverallMarketingWhiteList',
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** A flag the page reads with `window.whiteList.x`: absent is false, a boolean is itself, anything else is a changed answer. */
function flagOf(obj, name, what) {
    const v = obj[name];
    if (v === undefined || v === null) return false;
    if (typeof v !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a boolean`);
    return v;
}

/**
 * user/info + get-whitelist: what the plan page knows about the account before it decides to load the shop config. Both are the page's own start-up requests (aavid in the query, no gfversion,
 * as captured). `ecpAccountType` is REQUIRED (an integer in every capture); a flag that is absent is false, as the page reads it.
 * @returns {Promise<{ ecpAccountType: number, flags: Record<string, boolean>, graph: boolean }>}
 */
export async function readShopFacts(t, account) {
    const startUp = { aavid: account.aavid };
    const infoWhat = '千川账号信息 user/info';
    const info = objectField(await readJson(t, site, accountGet(site, startUp, SHOP_PATHS.userInfo), { what: infoWhat }), 'data', infoWhat);
    const accountInfo = objectField(info, 'accountInfo', infoWhat);
    const type = accountInfo.ecpAccountType;
    if (!Number.isSafeInteger(type)) throw schemaMismatch(infoWhat, `"accountInfo.ecpAccountType" is ${kind(type)}, not an integer`);
    const listWhat = '千川功能白名单 get-whitelist';
    const white = objectField(await readJson(t, site, accountGet(site, startUp, SHOP_PATHS.whitelist), { what: listWhat }), 'data', listWhat);
    const flags = Object.fromEntries(FLAGS.map((name) => [name, flagOf(white, name, listWhat)]));
    // the page's own definition (create app module 85988, index~103 @37277): the suggestion graph is on for these two flags
    return { ecpAccountType: type, flags, graph: flags.HitOverallMarketingSuggestRoiGraph || flags.hitCommissionFreeUpgrade };
}

/** get-option: whether the plan page shows the 全店托管 tab at all. Both fields are booleans in every capture: anything else is a changed answer. */
export async function readShopOption(t, account) {
    const what = '全店托管开关 shop-prom/get-option';
    const data = objectField(await readJson(t, site, accountGet(site, account, SHOP_PATHS.option), { what }), 'data', what);
    for (const name of ['supportUniPromShop', 'supportNoAweme']) {
        if (typeof data[name] !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(data[name])}, not a boolean`);
    }
    return { supportUniPromShop: data.supportUniPromShop, supportNoAweme: data.supportNoAweme };
}

/** A boolean the page reads with `!!`: absent is false, a boolean is itself, another type is a changed answer. */
function boolOf(obj, name, what) {
    const v = obj[name];
    if (v === undefined || v === null) return false;
    if (typeof v !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a boolean`);
    return v;
}

/** A boolean the answer may leave out, and whose absence must stay visible: absent or null is null (NOT false), a boolean is itself, another type is a changed answer. */
function triOf(obj, name, what) {
    const v = obj[name];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a boolean`);
    return v;
}

/**
 * An id the platform sends as text of digits (or, unless `number` is false, a JSON number that holds it exactly); absent or empty is null; anything else is a changed answer.
 * The id that goes INTO the create request (the 抖音号) is read with `number: false`: the page would send a JSON number as a number, this command sends the id as text and does
 * not guess whether the platform takes it so, and the AIGC rule reads the id by its own test — a shape no capture shows (every id in a captured answer is text) stops the run.
 */
function idOf(v, what, name, { number = true } = {}) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string' && /^\d+$/.test(v)) return v;
    if (typeof v === 'number' && !number) throw schemaMismatch(what, `"${name}" is a number, not text of digits: the page would send it as a number, this command sends this id as text and does not guess`);
    if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v);
    throw schemaMismatch(what, `"${name}" is ${typeof v === 'number' ? 'a number that cannot be read exactly' : kind(v)}, not an id`);
}

/**
 * The unit of every money amount the platform sends: 1/100000 yuan (the day budget is yuan × 100000 too). The plan page turns the incentive into yuan with `Cn3` before it writes the label
 * 「N元推商品红包」: pmc index~160.46a67148.js @57692 `incentiveAmount: (0, f.Cn3)(w)`, module 924816's `Cn3` is module 537870's `Cn` (index~144.5409ecb1.js @5330, `v` @6459) =
 * `currency(v, { precision: 5 }).divide(1e5)`, which rounds the raw value to a whole unit and divides it (so 0.4 is 0 and the label is not shown: the container's `showRedPacket` is
 * `!ThemeStage && amount`, module 6468, index~34.8bde2756.js @11120 `w`; the label itself @8683). No capture holds an incentiveInfo: the unit is the page's code (C).
 */
export const UNITS_PER_YUAN = 100000;
/** What the page shows of a raw incentive amount, in yuan. */
export const incentiveYuan = (units) => Math.round(units) / UNITS_PER_YUAN;

/**
 * get-config-v2: the shop's plan state and the page's creation info. `hasAd` (a plan exists) is read as the page reads it, `!!`; `createInfo` is null when the answer carries none (the page then shows
 * no creation form), else { canCreate (true/false, or null when absent), userId (createInfo.userInfo.userId as text, or null: a plan without a 抖音号), isAllowMall }. `pcCreateInfoHint` is the
 * page's reason code for a shop that cannot create ("1", "2" or "3"); `existingAdlabScene` is the generation of the existing plan (0 全域, 1 乘方) and `availableAdName` its name, both from
 * availableAdInfo. Anything of another type than the page reads is SCHEMA_MISMATCH.
 * `createInfo.userInfo` is the object as the platform sent it (the AIGC rule reads authTypes / highestAuthType from it when it has them); it never leaves the run.
 * The three "a plan exists" fields are told apart from "the answer says nothing": `hasUndeletedAd` is true / false / null (null: the answer carries none — NOT false), `hasAvailableAdInfo` says whether
 * availableAdInfo is there at all and `availableAdInfoId` is the plan it names (the page's own test for "there is a plan to show", `availableAdInfo.id`, pmc index~160 @56456 `o && l`). The 抖音号 id that
 * goes into the create request must be text (idOf: a JSON number stops the run).
 * `incentive` is what the page shows on its submit button (`incentiveInfo`, asked with needIncentiveInfo: the label 「<incentiveAmount>元推商品红包」, pmc index~34.8bde2756.js module 6468 @9132 and
 * module 164346 @3502), or null when the answer carries no incentiveInfo: { amountYuan, rawAmount, exposure } as numbers (a number or plain decimal text, null where absent). The platform's
 * `incentiveAmount` is in 1/100000 yuan and the page divides it by 100000 before it labels the button (incentiveYuan: `Cn3`, C: no capture holds it); `rawAmount` is what the platform sent,
 * `amountYuan` what the page writes before 「元」; `exposure` is `estimateExposure` as the page holds it, a precision-0 currency (rounded to a whole number).
 * @returns {Promise<{ hasAd: boolean, hasAvailableAd: boolean, hasUndeletedAd: boolean|null, availableAdId: string|null, availableAdName: string|null, existingAdlabScene: number|null,
 *   hasAvailableAdInfo: boolean, availableAdInfoId: string|null,
 *   createInfo: { canCreate: boolean|null, userId: string|null, userInfo: object|null, isAllowMall: boolean|null }|null, pcCreateInfoHint: string|null,
 *   incentive: { amountYuan: number|null, rawAmount: number|null, exposure: number|null }|null }>}
 */
export async function readShopConfig(t, account) {
    const what = '全店托管配置 shop-prom/get-config-v2';
    const data = objectField(await readJson(t, site, accountGet(site, account, SHOP_PATHS.config, SHOP_CONFIG_PARAMS), { what }), 'data', what);
    let createInfo = null;
    const raw = data.createInfo;
    if (raw !== undefined && raw !== null) {
        if (!isObject(raw)) throw schemaMismatch(what, `"createInfo" is ${kind(raw)}, not an object`);
        const canCreate = raw.canCreate;
        if (canCreate !== undefined && canCreate !== null && typeof canCreate !== 'boolean') throw schemaMismatch(what, `"createInfo.canCreate" is ${kind(canCreate)}, not a boolean`);
        const userInfo = raw.userInfo;
        if (userInfo !== undefined && userInfo !== null && !isObject(userInfo)) throw schemaMismatch(what, `"createInfo.userInfo" is ${kind(userInfo)}, not an object`);
        const mall = raw.isAllowMall;
        if (mall !== undefined && mall !== null && typeof mall !== 'boolean') throw schemaMismatch(what, `"createInfo.isAllowMall" is ${kind(mall)}, not a boolean`);
        createInfo = {
            canCreate: canCreate ?? null,
            userId: idOf(userInfo?.userId, what, 'createInfo.userInfo.userId', { number: false }),
            userInfo: userInfo ?? null,
            isAllowMall: mall ?? null,
        };
    }
    const hint = data.pcCreateInfoHint;
    if (hint !== undefined && hint !== null && typeof hint !== 'string') throw schemaMismatch(what, `"pcCreateInfoHint" is ${kind(hint)}, not text`);
    const ad = data.availableAdInfo;
    if (ad !== undefined && ad !== null && !isObject(ad)) throw schemaMismatch(what, `"availableAdInfo" is ${kind(ad)}, not an object`);
    const auto = ad?.autoManageCmd;
    if (auto !== undefined && auto !== null && !isObject(auto)) throw schemaMismatch(what, `"availableAdInfo.autoManageCmd" is ${kind(auto)}, not an object`);
    const scene = auto?.adlabScene;
    if (scene !== undefined && scene !== null && !Number.isSafeInteger(scene)) throw schemaMismatch(what, `"availableAdInfo.autoManageCmd.adlabScene" is ${kind(scene)}, not an integer`);
    const name = ad?.name;
    if (name !== undefined && name !== null && typeof name !== 'string') throw schemaMismatch(what, `"availableAdInfo.name" is ${kind(name)}, not text`);
    const incentiveRaw = data.incentiveInfo;
    if (incentiveRaw !== undefined && incentiveRaw !== null && !isObject(incentiveRaw)) throw schemaMismatch(what, `"incentiveInfo" is ${kind(incentiveRaw)}, not an object`);
    let incentive = null;
    if (incentiveRaw !== undefined && incentiveRaw !== null) {
        const amount = numberLike(incentiveRaw.incentiveAmount, what, 'incentiveInfo.incentiveAmount');
        const exposure = numberLike(incentiveRaw.estimateExposure, what, 'incentiveInfo.estimateExposure');
        incentive = { amountYuan: amount === null ? null : incentiveYuan(amount), rawAmount: amount, exposure: exposure === null ? null : Math.round(exposure) };
    }
    return {
        hasAd: boolOf(data, 'hasAd', what),
        hasAvailableAd: boolOf(data, 'hasAvailableAd', what),
        hasUndeletedAd: triOf(data, 'hasUndeletedAd', what),
        availableAdId: idOf(data.availableAdId, what, 'availableAdId'),
        availableAdName: name ?? null,
        existingAdlabScene: scene ?? null,
        hasAvailableAdInfo: ad !== undefined && ad !== null,
        availableAdInfoId: ad === undefined || ad === null ? null : idOf(ad.id, what, 'availableAdInfo.id'),
        createInfo,
        pcCreateInfoHint: hint === undefined || hint === null || hint === '' ? null : hint,
        incentive,
    };
}

/** The input of the form's budget suggestion (create app `m`, index~95 @13300, called by the shop's reaction `f`, @4500): the shop's 抖音号 ("0" when none), 控成本, no deep goal. */
export function budgetSuggestionInput({ userId }) {
    return { awemeId: userId ?? '0', smartBidType: 0, externalAction: 96, marGoal: 1, blockProductList: [], isUniPromShop: true, deepExternalAction: null };
}

/**
 * get-suggested-budget-v2 as the form reads it (create app `s` and `f`, index~95 @13300 / @4500): the platform's `budget` is clamped to the form's 300 ~ 999999999.99 and rounded to whole yuan, and
 * counts as a suggestion only when it is a number at all; `budgetMin` / `budgetMax` are the range the budget validator then uses (`budgetMin || 300`, `budgetMax || 999999999.99`). Like the ROI
 * suggestion the page swallows a failed read (the form then uses its own range and the default budget); a PLATFORM_ERROR is reported so here (`available` false), everything else stops the run.
 * @returns {Promise<{ available: boolean, reason: string|null, budget: number|null, budgetMin: number|null, budgetMax: number|null }>}
 */
export async function readShopBudgetSuggestion(t, account, { userId }) {
    const what = '全店托管建议预算 get-suggested-budget-v2';
    let json;
    try {
        json = await readJson(t, site, buildSignedPost(account, SHOP_PATHS.budgetSuggestion, budgetSuggestionInput({ userId })), { what });
    } catch (err) {
        if (err instanceof DyError && err.code === 'PLATFORM_ERROR') return { available: false, reason: err.message, budget: null, budgetMin: null, budgetMax: null };
        throw err;
    }
    const data = objectField(json, 'data', what);
    const raw = numberLike(data.budget, what, 'budget');
    const budgetMin = numberLike(data.budgetMin, what, 'budgetMin');
    const budgetMax = numberLike(data.budgetMax, what, 'budgetMax');
    if (raw === null) return { available: false, reason: 'the answer carries no budget', budget: null, budgetMin, budgetMax };
    const clamped = Math.max(Math.min(raw, SHOP_BUDGET_DEFAULTS.max), SHOP_BUDGET_DEFAULTS.min);
    return { available: true, reason: null, budget: Math.round(clamped), budgetMin, budgetMax };
}

/**
 * The promotion-period flag the plan page reads at start-up (`q`, pmc index~160.46a67148.js @56456: `F = !!(IsHit520 || IsHit618 || ThemeStage != null)`, a failed read is false; the request is `dCT`,
 * a cached GET of /ad/api/promotion/agw/IsAdvHitGrandPromotion with nothing but the account in its query — five captures, each `data: { IsHit520, IsHit618 }`, both booleans, no ThemeStage). It
 * matters for ONE thing here: in a promotion period the page shows the tip that opens the form for a shop that deleted its plan only when `createInfo.canCreate === false` (store flag
 * `showUniPromShopCreationTip` = `F ? canCreate === false : D`, `R` @55201, `D` @54855), so a shop that can create has no such entry then. The flags are read as the page reads them — absent is false, `ThemeStage`
 * counts when it is anything but null (even an empty text, as `!= null`) — and a changed type is SCHEMA_MISMATCH. Like the suggestion reads, the page goes on without the flag when the platform
 * refuses it (a PLATFORM_ERROR is `available: false`, `active: false`, the words in `reason`, and the caller says the check was not made); a wall, a login and a changed shape stop the run.
 * @returns {Promise<{ available: boolean, reason: string|null, hit520: boolean, hit618: boolean, themeStage: string|number|null, active: boolean }>}
 */
export async function readShopPromotion(t, account) {
    const what = '大促标志 promotion/agw/IsAdvHitGrandPromotion';
    let json;
    try {
        json = await readJson(t, site, accountGet(site, account, SHOP_PATHS.promotion), { what });
    } catch (err) {
        if (err instanceof DyError && err.code === 'PLATFORM_ERROR') return { available: false, reason: err.message, hit520: false, hit618: false, themeStage: null, active: false };
        throw err;
    }
    const data = objectField(json, 'data', what);
    const hit520 = flagOf(data, 'IsHit520', what);
    const hit618 = flagOf(data, 'IsHit618', what);
    const stage = data.ThemeStage;
    if (stage !== undefined && stage !== null && typeof stage !== 'number' && typeof stage !== 'string') throw schemaMismatch(what, `"ThemeStage" is ${kind(stage)}, not a number or text`);
    const themeStage = stage === undefined ? null : stage;
    return { available: true, reason: null, hit520, hit618, themeStage, active: hit520 || hit618 || themeStage !== null };
}

/**
 * The platform's risk decision for creating an order, read as every create reads it (create-reads.mjs readRiskDecision). A rejection is a stop (76) even without display text: nothing is
 * created and nothing is retried. (The shop form's own submit does not ask it; the create pages do, and a platform that rejects order creation would refuse the write anyway.)
 */
export async function readShopRisk(t, account) {
    const risk = await readRiskDecision(t, account);
    if (risk.reject) throw riskStop(risk.message || 'the platform rejected order_create (no display message)');
    return risk;
}

/**
 * The created plan, read back: planFacts of its ad-detail-plus (the fields every create sets) plus `overallRoiCostItems` (a list of integers or null when the detail carries none). One GET.
 * @returns {Promise<object>} planFacts' row with `overallRoiCostItems`
 */
export async function readShopPlan(t, account, id) {
    const what = `新建计划 ${id} 的详情`;
    const json = await readJson(t, site, accountGet(site, account, SHOP_PATHS.detail, { adid: id }), { what });
    const facts = planFacts(json, id, what);
    const items = planDetail(json, id, what).detail.overallRoiCostItems;
    if (items !== null && items.some((v) => !Number.isSafeInteger(v))) throw schemaMismatch(what, '"overallRoiCostItems" holds something that is not an integer');
    return { ...facts, overallRoiCostItems: items };
}
