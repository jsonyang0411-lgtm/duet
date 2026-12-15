// The reads of the 推直播间 create page (/uni-creation/live) whose answers decide whether the page lets a value through — the ROI suggestion and the suggested budget — and the
// page's rules with them; the page's orderChannel rule, checked on the user/info answer the command already reads; and the one point of the body that is not verified for a
// 合作达人-直播 抖音号. Not a command: it exports no `run`. Every request goes through readJson. NOTHING HERE CHANGES THE CREATE BODY: the body is what the page's form engine merges
// (create-body-live.mjs) and a field-by-field check against uni-creation as served 2026-11-25 found it unchanged; what the page does and plan-create-uni-live did not are these
// two READS, whose answers make the page refuse (or only warn about) a value the command would otherwise send.
//
// Citations are "file @offset" in the bundle store `…/qc/uni-creation/static/js/` of uni-creation AS SERVED 2026-11-25 (the citations of create-body-live.mjs name the
// 2026-09-29 build, whose chunks no longer exist). GRADE: both requests are the page's code (B); no capture holds either ANSWER, so the shapes read here are the ones the page's
// code reads (C). Neither read has been sent to the real platform.
//
// THE ROI SUGGESTION — POST /ad/api/creation/v1/roi2-goal/batch-get-suggestion (module 95718 `LO`, index~107.78a35031.js @48992, the URL @49036; signed as every POST of the page's
// request layer, aavid and gfversion in the query — create-shop-roi.mjs suggestionRequest). The live ROI field (index~110.c39cd3ac.js) runs the reaction
// OverallSuggestRoi2GoalForUniPromLive (@20574 → index~106.ee796374.js @45919 `Q`, registered @73465): once the 抖音号 has a userId and the mode is not 放量, in 成本优化范围 BASIC
// (@47022; BASIC is the create default, index~105.34f4d68e.js @54538) it calls `$` (@41374) with ONE input per ROI type, keys in this order — { marGoal 2, authorId <the 抖音号
// row's userId, "0" without one>, deepExternalAction, adId <0 on a create> } (@41615) — 整体支付ROI (326) first, 净成交ROI (576) second (@41836). From
// `data.getSuggestedRoiGoalOutputs` it keeps (@42564): [0].ecpRoi2Goal (the 整体支付ROI suggestion), [1].ecpRoi2Goal (pureEcpRoi2Goal, the 净成交ROI suggestion) and the
// roi2UpperBound of [1] for the ROI type 576 (of [0] for 326). A failure of the read is swallowed (@43006): no suggestion, no bound.
// The field's validator is OverallValidatorForUniPromLive (index~110 @20373 → module 86503 `r8`, Roi2GoalOverallValidatorForUniPromLive, index~107 @30433). For 576 in BASIC (@31284)
// it runs the chain at @28463: the range rule (module 28184 `y` @19298, roiRangeValidator @20326) holds the goal to [0.01, roi2UpperBound || 10000] — outside it is an ERROR,
// "支持范围：0.01 ~ <the maximum in en-US digits>，最多两位小数", and an error blocks 发布计划 — then roiPeerRoiValidator (@21805): a goal above pureEcpRoi2Goal (when that is above 0)
// is a WARNING, worded after ONE MORE suggestion read made with the goal (filledRoi2Goal, baseLineRoi2Goal, @22240): "从建议值<s>提高到<goal>，预计净成交金额-X%，请谨慎修改" when its
// gmvEstimation is 5 or more (@22662), else "超过建议值<s>，可能会带来净成交金额下降" (@22698). That third read only chooses the words of a warning; it is NOT made here, and the
// warning says so. (A goal above 10000 is an error there too, @22094; the command refuses it before anything is opened.)
//
// THE SUGGESTED BUDGET — GET /ad/api/creation/v1/uni_prom/get-suggested-budget (index~98.350e37d9.js: function L @20723, the request @20919 with checkStatusCode false). The live budget
// field (index~110 @18808: reaction SuggestForUniPromLive, validator BudgetValidatorForUniPromLive) runs W (@23606, registered @24832): once the 抖音号 has a userId and the mode is set,
// it asks with the query { awemeId <userId>, smartBidType <0 for 控成本>, marGoal 2, externalAction 169 (LiveSuccessOrderPay, index~1.1440efb7.js @4408), adId <only when editing a
// 放量 plan: absent>, deepExternalAction <the DEA field's value> } (@23928). The DEA field's create default is 净成交ROI (576) on an account with the whitelist flag
// uni_net_roi_nobid_adv, else 整体支付ROI (326) (index~105 @36681), and the live page gives that field no reaction (index~110 @24138). L counts an answer only with status_code 0 and a
// data; M (@20344) then clamps the suggested budget into [300, 999999999.99] and takes budgetMin || 300 and budgetMax || 999999999.99, and W keeps them only when the clamped suggestion,
// rounded to the yuan, is not 0 (@24256) — which it is whenever the answer names a budget (an absent one is NaN in Math.min, a null one is 0 and clamps to 300). The validator
// (@34062) makes a budget outside [budgetMin, budgetMax] an ERROR, "预算不少于<min>元，不超过<max in en-US digits>元，请正确输入" (ey @32183; the defaults: module 84393 @36255 with
// module 70247 @18108), and a 控成本 budget below the suggestion a WARNING, "预算偏低，请参考日消耗填写全天预算，系统将根据直播规划均衡调控" (eO @33243; `$A` is 控成本, module 59321,
// index~107 @50840). Amounts are compared the way currency.js (module 9744) holds them, at two decimals; the suggestion at whole yuan.
//
// A READ THAT GIVES NOTHING. The page's validators apply only a bound they have: without one the page holds the goal to 0.01 ~ 10000 and the budget to 300 ~ 999999999.99, which the
// command checks before anything is opened. So a business REFUSAL of either read (PLATFORM_ERROR), an answer without data, without the entry or without the field is
// `available: false` with the reason — the run goes on as the page does — and the check returns an `unread` sentence the caller must show (a bound that was not read is never
// "allowed" in silence). A field of the wrong TYPE is a changed answer (SCHEMA_MISMATCH) and stops the run, like every read of this tool; a wall (76), a lost login (77) and
// every other failure stop it too.
//
// THE ORDER CHANNEL. The form-level transformer live-r2-create-order (index~110 @32556) sends orderChannel from module 26911 (index~111.8c6922b0.js @66644): Local (1) unless the
// page's user info — `data.userInfo` of GET user/info (the store of module 82817 @50551, getUserInfo @52024) — has enterFrom or loginFrom "buyin" (@66790); then it is
// JumpFromBaiYing (3), or MCNJumpFromBaiYing (5) for a 百应 institution (the enum: index~0.b9c6f69f.js @4268). The command sends 1: liveOrderChannel says whether the page would too.
//
// THE 合作达人-直播 抖音号 (authTypes contains 5). The live block-material field (index~110 @22508) starts with isChangeBlock false, and its create transformer (index~99.97f0db1a.js
// @70028) sends nothing then. Its reaction BlockMaterialOnMaterialTypeChangeForUniPromLive (@66719, trigger DepsChange of the 素材类型 and the 抖音号) resets the field for such an
// 抖音号 without 智能优选, the value change sets isChangeBlock (@66485), and from then on the page sends deliveryCmds[0].createCreativeInfo.proceduralCreative.blockVideoMaterial: []
// and .blockImageMaterials: []. Whether that reaction fires on the real page depends on when its trigger runs, which the code does not settle (inferred, not read). The command does
// not send the two lists — the body is not changed on an inference — and cooperatorLiveWarning says so for every such 抖音号.

import { DyError } from '../../errors.mjs';
import { readJson, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet } from './common.mjs';
import { EXTERNAL_ACTION_PURE_PAY_ROI, SMART_BID_TYPES } from './create-body.mjs';
import { AUTH_TYPE_COOPERATOR_LIVE_ROOM, EXTERNAL_ACTION_LIVE_PAY_ROI, MAR_GOAL_LIVE, ORDER_CHANNEL_LOCAL } from './create-body-live.mjs';
import { PATHS, flagOf } from './create-reads.mjs';
import { numberLike, suggestionRequest } from './create-shop-roi.mjs';

const site = SITES.qianchuan;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
/** A number as the page prints it in its messages: `Number(x).toLocaleString("en-US")` (module 28184 `f`, module 84393 `g`). */
const enDigits = (n) => Number(n).toLocaleString('en-US');

/** externalAction LiveSuccessOrderPay — module 31741 `w3` (index~1.1440efb7.js @4408): 169. */
export const EXTERNAL_ACTION_LIVE_SUCCESS_ORDER_PAY = 169;
/** The whitelist flag that makes the DEA field's create default 净成交ROI (index~105.34f4d68e.js @36681). */
export const DEA_FLAG = 'uni_net_roi_nobid_adv';
/** The live goal's range when the platform names no bound: 0.01 ~ 10000 (module 28184 `y`, index~107 @19298). */
export const LIVE_ROI_RANGE = Object.freeze({ min: 0.01, max: 10000 });
/** The 控成本 budget range when the platform names none, in yuan: zQ 300 and RV 999999999.99 (module 70247, index~98 @18108; module 84393 `G7` @36255). */
export const LIVE_BUDGET_RANGE = Object.freeze({ min: 300, max: 999999999.99 });
/** The NO_BID default range: module 84393 chooses module 70247 dM = 30 for NO_BID, zQ = 300 for CUSTOM. */
export const LIVE_NOBID_BUDGET_RANGE = Object.freeze({ min: 30, max: 999999999.99 });

/**
 * An amount in cents as currency.js holds it at its default precision 2 (module 9744: the value times 100, `toFixed(4)`, then Math.round), the way the page's range rules compare
 * (module 28184 `p`, index~98 `eS`). 12.345 is 1235 cents there, not the 1234 of a plain Math.round(12.345 * 100).
 */
export function pageCents(v) {
    return Math.round(Number((Number(v) * 100).toFixed(4)));
}

// ---------------------------------------------------------------------------------------------------------------------
// The ROI suggestion

/** The page's two inputs for a create in 成本优化范围 BASIC (index~106.ee796374.js @41615, @41836), keys in the page's order: 整体支付ROI (326), then 净成交ROI (576). */
export function liveRoiSuggestionInputs(userId) {
    const input = (deepExternalAction) => ({ marGoal: MAR_GOAL_LIVE, authorId: userId || '0', deepExternalAction, adId: 0 });
    return [input(EXTERNAL_ACTION_LIVE_PAY_ROI), input(EXTERNAL_ACTION_PURE_PAY_ROI)];
}

/** The signed POST the page makes for the 抖音号 (`userId`: the row's userId, text). */
export function liveRoiSuggestionRequest(account, userId) {
    return suggestionRequest(account, liveRoiSuggestionInputs(userId));
}

const noRoi = (reason, outputs = 0, payRoiSuggestion = null) => ({ available: false, reason, outputs, payRoiSuggestion, pureRoiSuggestion: null, roi2UpperBound: null });

/**
 * The answer as the page reads it (index~106 @42564): `available` is true when the answer has the SECOND output, the 净成交ROI one whose roi2UpperBound the page applies to a goal of
 * the ROI type 576; then `pureRoiSuggestion` is its ecpRoi2Goal and `roi2UpperBound` its cap. `payRoiSuggestion` is the first output's ecpRoi2Goal (the 整体支付ROI suggestion, shown
 * only: the 576 validator does not use it). Missing data, outputs or entries are `available: false` with the reason; a value of the wrong type is SCHEMA_MISMATCH; a missing number
 * is null, a real 0 stays 0.
 * @returns {{ available: boolean, reason: string|null, outputs: number, payRoiSuggestion: number|null, pureRoiSuggestion: number|null, roi2UpperBound: number|null }}
 */
export function liveRoiSuggestionFromAnswer(json, what) {
    const data = json?.data;
    if (data === undefined || data === null) return noRoi('the answer carries no data');
    if (!isObject(data)) throw schemaMismatch(what, `"data" is ${kind(data)}, not an object`);
    const list = data.getSuggestedRoiGoalOutputs;
    if (list === undefined || list === null) return noRoi('the answer carries no getSuggestedRoiGoalOutputs');
    if (!Array.isArray(list)) throw schemaMismatch(what, `"getSuggestedRoiGoalOutputs" is ${kind(list)}, not a list`);
    list.slice(0, 2).forEach((o, i) => { if (!isObject(o)) throw schemaMismatch(what, `getSuggestedRoiGoalOutputs[${i}] is ${kind(o)}, not an object`); });
    if (list.length === 0) return noRoi('getSuggestedRoiGoalOutputs is empty');
    const pay = numberLike(list[0].ecpRoi2Goal, what, 'getSuggestedRoiGoalOutputs[0].ecpRoi2Goal');
    if (list.length < 2) return noRoi('getSuggestedRoiGoalOutputs has no second entry (the 净成交ROI one, whose roi2UpperBound the page applies)', list.length, pay);
    return {
        available: true, reason: null, outputs: list.length, payRoiSuggestion: pay,
        pureRoiSuggestion: numberLike(list[1].ecpRoi2Goal, what, 'getSuggestedRoiGoalOutputs[1].ecpRoi2Goal'),
        roi2UpperBound: numberLike(list[1].roi2UpperBound, what, 'getSuggestedRoiGoalOutputs[1].roi2UpperBound'),
    };
}

/**
 * Ask the platform the way the page asks for this 抖音号 and read the answer. The platform's own refusal of the read (PLATFORM_ERROR) is `available: false` with its words, as the page
 * swallows it (index~106 @43006); a wall, a lost login, a changed answer and every other failure throw.
 */
export async function readLiveRoiSuggestion(t, account, userId, what = '直播建议ROI roi2-goal/batch-get-suggestion') {
    let json;
    try {
        json = await readJson(t, site, liveRoiSuggestionRequest(account, userId), { what });
    } catch (err) {
        if (err instanceof DyError && err.code === 'PLATFORM_ERROR') return noRoi(`the platform refused the read (${err.message})`);
        throw err;
    }
    return liveRoiSuggestionFromAnswer(json, what);
}

/**
 * The page's verdict on the goal (`roi`, the number sent) with this suggestion (readLiveRoiSuggestion's answer): the range it holds, and at most one of `blocked` (the page's ERROR
 * words: the goal is outside [0.01, roi2UpperBound || 10000]) or `warning` (above the 净成交ROI suggestion: the page warns and lets it be published). `unread` is the sentence the caller
 * must show when the platform's bound was not read or not named (the range is then the page's own, which the command has already checked); null when the bound was read.
 * @returns {{ min: number, max: number, boundFromPlatform: boolean, range: string, verdict: 'ok'|'warning'|'blocked', blocked: string|null, warning: string|null, unread: string|null }}
 */
export function liveRoiCheck(roi, suggestion) {
    const read = suggestion?.available === true;
    const bound = read && suggestion.roi2UpperBound > 0 ? suggestion.roi2UpperBound : null; // the page's `roi2UpperBound || 1e4`: 0 and null are no bound
    const max = bound ?? LIVE_ROI_RANGE.max;
    const words = `支持范围：${LIVE_ROI_RANGE.min} ~ ${enDigits(max)}，最多两位小数`;
    let unread = null;
    if (!read) {
        unread = `the account's ROI cap was NOT read (roi2-goal/batch-get-suggestion: ${suggestion?.reason ?? 'not asked'}): the goal was checked against the page's own range 0.01 ~ 10,000 only, `
            + 'as the page does when it has no bound; the platform decides at the create';
    } else if (bound === null) {
        unread = 'roi2-goal/batch-get-suggestion names no roi2UpperBound for 净成交ROI (576): the page then holds the goal to 0.01 ~ 10,000, and so does this run (no cap from the platform was checked)';
    }
    const out = { min: LIVE_ROI_RANGE.min, max, boundFromPlatform: bound !== null, range: `${LIVE_ROI_RANGE.min} ~ ${enDigits(max)}`, verdict: 'ok', blocked: null, warning: null, unread };
    const cents = pageCents(roi);
    if (cents < pageCents(LIVE_ROI_RANGE.min) || cents > pageCents(max)) return { ...out, verdict: 'blocked', blocked: words };
    const pure = read ? suggestion.pureRoiSuggestion : null;
    if (pure > 0 && roi > pure) {
        return {
            ...out, verdict: 'warning',
            warning: `the ROI goal ${roi} is above the platform's 净成交ROI suggestion ${pure}: the page only WARNS (it lets the plan be published): "超过建议值${pure}，可能会带来净成交金额下降" — or, `
                + `when one more suggestion read made with the goal estimates a drop of 5 % or more, "从建议值${pure}提高到${roi}，预计净成交金额-X%，请谨慎修改"; this run does not make that read, `
                + 'so the size of the drop is not known',
        };
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The suggested budget

/** The DEA field's create default the budget read carries: 净成交ROI (576) on an account with the whitelist flag uni_net_roi_nobid_adv, else 整体支付ROI (326) (index~105 @36681). */
export function liveDeaDefault(whitelist, what = '千川功能白名单 get-whitelist') {
    return flagOf(whitelist, DEA_FLAG, what) ? EXTERNAL_ACTION_PURE_PAY_ROI : EXTERNAL_ACTION_LIVE_PAY_ROI;
}

/** The page's query for a 控成本 create (index~98 @23928), in its order; `adId` is undefined on a create and axios leaves it out. The request layer adds aavid and gfversion. */
export function liveBudgetQuery(userId, deepExternalAction, bid = 'custom') {
    if (bid !== 'custom' && bid !== 'nobid') throw new TypeError(`liveBudgetQuery: bid must be custom or nobid (got ${String(bid).slice(0, 40)})`);
    return { awemeId: userId ?? '0', smartBidType: SMART_BID_TYPES[bid], marGoal: MAR_GOAL_LIVE, externalAction: EXTERNAL_ACTION_LIVE_SUCCESS_ORDER_PAY, deepExternalAction };
}

const noBudget = (reason, over = {}) => ({ available: false, reason, budget: null, suggestedBudget: null, budgetMin: null, budgetMax: null, budgetMinText: null, ...over });

/**
 * The answer as the page keeps it (index~98 M @20344, W @24256): `available` is true when the answer names a budget (a number or text of one; null counts as 0, as Math.min reads it),
 * and then `suggestedBudget` is the page's suggestion (clamped into 300 ~ 999999999.99 and rounded to the yuan) and budgetMin / budgetMax the platform's range as answered (null
 * for a side it does not name; the page's default holds there). `budgetMinText` is budgetMin as the page prints it when the answer sent it as text. Missing data or budget is
 * `available: false` with the reason; a value of the wrong type is SCHEMA_MISMATCH.
 * @returns {{ available: boolean, reason: string|null, budget: number|string|null, suggestedBudget: number|null, budgetMin: number|null, budgetMax: number|null, budgetMinText: string|null }}
 */
export function liveBudgetFromAnswer(json, what, bid = 'custom') {
    if (bid !== 'custom' && bid !== 'nobid') throw new TypeError(`liveBudgetFromAnswer: bid must be custom or nobid (got ${String(bid).slice(0, 40)})`);
    const data = json?.data;
    if (data === undefined || data === null) return noBudget('the answer carries no data');
    if (!isObject(data)) throw schemaMismatch(what, `"data" is ${kind(data)}, not an object`);
    const budgetMin = numberLike(data.budgetMin, what, 'budgetMin');
    const budgetMax = numberLike(data.budgetMax, what, 'budgetMax');
    const budgetMinText = typeof data.budgetMin === 'string' ? data.budgetMin : null;
    if (data.budget === undefined) {
        return noBudget('the answer names no budget (the page then keeps no suggestion and holds its own range)', { budgetMin, budgetMax, budgetMinText });
    }
    const raw = data.budget === null ? 0 : numberLike(data.budget, what, 'budget');
    const range = bid === 'nobid' ? LIVE_NOBID_BUDGET_RANGE : LIVE_BUDGET_RANGE;
    const clamped = Math.max(Math.min(raw, range.max), range.min);
    const suggestedBudget = Math.round(Number(clamped.toFixed(4))); // currency.js at precision 0
    return { available: true, reason: null, budget: data.budget, suggestedBudget, budgetMin, budgetMax, budgetMinText };
}

/**
 * Ask the platform the way the page asks for this 抖音号 (`deepExternalAction`: liveDeaDefault) and read the answer. A business refusal is `available: false` with the platform's words
 * (the page asks with checkStatusCode false and keeps its defaults); a wall, a lost login, a changed answer and every other failure throw.
 */
export async function readLiveSuggestedBudget(t, account, { userId, deepExternalAction, bid = 'custom' }, what = '直播建议预算 get-suggested-budget') {
    let json;
    try {
        json = await readJson(t, site, accountGet(site, account, PATHS.suggestedBudget, liveBudgetQuery(userId, deepExternalAction, bid)), { what });
    } catch (err) {
        if (err instanceof DyError && err.code === 'PLATFORM_ERROR') return noBudget(`the platform refused the read (${err.message})`);
        throw err;
    }
    return liveBudgetFromAnswer(json, what, bid);
}

/**
 * The page's verdict on a 控成本 budget (`units`: the amount as sent, yuan × 100000, text) with this suggestion (readLiveSuggestedBudget's answer): the range it holds, and at most one of
 * `blocked` (the ERROR words: outside [budgetMin || 300, budgetMax || 999999999.99]) or `warning` (below the suggested budget: the page warns and lets it be published). `unread` is the
 * sentence to show when the platform's range was not read, or named only in part.
 * @returns {{ min: number, max: number, minFromPlatform: boolean, maxFromPlatform: boolean, range: string, verdict: 'ok'|'warning'|'blocked', blocked: string|null, warning: string|null, unread: string|null }}
 */
export function liveBudgetCheck(units, suggestion, bid = 'custom') {
    if (bid !== 'custom' && bid !== 'nobid') throw new TypeError(`liveBudgetCheck: bid must be custom or nobid (got ${String(bid).slice(0, 40)})`);
    const read = suggestion?.available === true;
    const defaults = bid === 'nobid' ? LIVE_NOBID_BUDGET_RANGE : LIVE_BUDGET_RANGE;
    const minFromPlatform = read && Boolean(suggestion.budgetMin);
    const maxFromPlatform = read && Boolean(suggestion.budgetMax);
    const min = minFromPlatform ? suggestion.budgetMin : defaults.min;
    const max = maxFromPlatform ? suggestion.budgetMax : defaults.max;
    const minText = minFromPlatform && suggestion.budgetMinText !== null ? suggestion.budgetMinText : String(min);
    const words = `预算不少于${minText}元，不超过${enDigits(max)}元，请正确输入`;
    let unread = null;
    if (!read) {
        unread = `the platform's budget range was NOT read (get-suggested-budget: ${suggestion?.reason ?? 'not asked'}): the budget was checked against the page's own range ${defaults.min} ~ ${enDigits(defaults.max)} only, `
            + 'as the page does without a suggestion; the platform decides at the create';
    } else if (!minFromPlatform || !maxFromPlatform) {
        const sides = [...(minFromPlatform ? [] : [`budgetMin (the page's ${defaults.min} holds)`]), ...(maxFromPlatform ? [] : [`budgetMax (the page's ${enDigits(defaults.max)} holds)`])];
        unread = `get-suggested-budget names no ${sides.join(' and no ')}: so does this run`;
    }
    const out = { min, max, minFromPlatform, maxFromPlatform, range: `${minText} ~ ${enDigits(max)}`, verdict: 'ok', blocked: null, warning: null, unread };
    const cents = Number(BigInt(units) / 1000n);
    if (cents < pageCents(min) || cents > pageCents(max)) return { ...out, verdict: 'blocked', blocked: words };
    if (bid === 'custom' && read && cents < suggestion.suggestedBudget * 100) {
        return {
            ...out, verdict: 'warning',
            warning: `the budget ${cents / 100} yuan is below the platform's suggested budget ${suggestion.suggestedBudget} yuan: the page only WARNS (it lets the plan be published): `
                + '"预算偏低，请参考日消耗填写全天预算，系统将根据直播规划均衡调控"',
        };
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The NO_BID estimate (the live page's own get-suggested-estimate and the five fields its create transformer sends)

/** Current live-page query (index~107, SuggestEstimateForUniPromLive): budget and seconds are numbers in this GET. */
export function liveEstimateQuery({ userId, budgetYuan, dailyDeliverySeconds, deepExternalAction }) {
    return {
        marGoal: MAR_GOAL_LIVE, smartBidType: SMART_BID_TYPES.nobid, budget: Number(budgetYuan), dailyDeliverySeconds,
        awemeId: userId || '0', deepExternalAction,
    };
}

const estimateScalar = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** Strict because these values feed deliveryExtra in the create body; an absent optional scalar stays undefined and drops out. */
export function liveEstimateFromAnswer(json, what) {
    const data = json?.data;
    if (!isObject(data)) throw schemaMismatch(what, `"data" is ${kind(data)}, not an object`);
    if (typeof data.isShowEstimate !== 'boolean') throw schemaMismatch(what, `"isShowEstimate" is ${kind(data.isShowEstimate)}, not a boolean`);
    for (const name of ['minEstimateConvert', 'estimateConvert', 'estimateRoi', 'minEstimateRoi']) {
        const v = data[name];
        if (v !== undefined && v !== null && !estimateScalar(v)) throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a string, number or boolean`);
    }
    return {
        isShowEstimate: data.isShowEstimate, minEstimateConvert: data.minEstimateConvert, estimateConvert: data.estimateConvert,
        estimateRoi: data.estimateRoi, minEstimateRoi: data.minEstimateRoi,
    };
}

/** One read-only GET; the create body cannot be built without this NO_BID estimate. */
export async function readLiveSuggestedEstimate(t, account, input) {
    const what = '直播放量权益预估 get-suggested-estimate';
    const json = await readJson(t, site, accountGet(site, account, PATHS.suggestedEstimate, liveEstimateQuery(input)), { what });
    return liveEstimateFromAnswer(json, what);
}

// ---------------------------------------------------------------------------------------------------------------------
// The order channel and the 合作达人-直播 抖音号

/**
 * What the page's orderChannel resolver (module 26911, index~111.8c6922b0.js @66644) gives for this login, from the `data` of user/info: Local (1) unless userInfo.enterFrom or
 * userInfo.loginFrom is "buyin" (@66790). `fromBuyin` names the fields that say "buyin" (empty: the page sends 1, the channel this command sends). An absent userInfo is the
 * page's `{}`; a userInfo that is not an object, or such a field that is not text, is a changed answer (SCHEMA_MISMATCH).
 * @returns {{ sent: number, pageSends: number|string, fromBuyin: string[] }}
 */
export function liveOrderChannel(info, what = '千川账号信息 user/info') {
    const user = info?.userInfo;
    const fromBuyin = [];
    if (user !== undefined && user !== null) {
        if (!isObject(user)) throw schemaMismatch(what, `"userInfo" is ${kind(user)}, not an object`);
        for (const name of ['enterFrom', 'loginFrom']) {
            const v = user[name];
            if (v === undefined || v === null) continue;
            if (typeof v !== 'string') throw schemaMismatch(what, `"userInfo.${name}" is ${kind(v)}, not text`);
            if (v === 'buyin') fromBuyin.push(`userInfo.${name}`);
        }
    }
    return { sent: ORDER_CHANNEL_LOCAL, pageSends: fromBuyin.length === 0 ? ORDER_CHANNEL_LOCAL : 'JumpFromBaiYing (3), or MCNJumpFromBaiYing (5) for a 百应 institution', fromBuyin };
}

/** The page's words for a blocked 百应 session, for the target's `blocked` list. */
export function buyinBlockReason(channel) {
    return `这个登录是从百应进入的（user/info 的 ${channel.fromBuyin.join('、')} 是 "buyin"）：页面会发另一个 orderChannel（${channel.pageSends}），本工具只建模了 1（Local），不发页面不会发的请求`;
}

/**
 * The loud warning for a 合作达人-直播 抖音号 (authTypes contains 5), or null for any other: the one point of the request that is not verified for it (see the header).
 */
export function cooperatorLiveWarning(authTypes) {
    if (!(authTypes ?? []).includes(AUTH_TYPE_COOPERATOR_LIVE_ROOM)) return null;
    return 'THE REQUEST IS UNVERIFIED ON ONE POINT for this 抖音号: it is a 合作达人-直播 account (authTypes contains 5), and for such an account the page may ALSO send '
        + 'deliveryCmds[0].createCreativeInfo.proceduralCreative.blockVideoMaterial: [] and blockImageMaterials: [] — its block-material reaction resets that field for such an account when '
        + '智能优选 is off, and whether the reaction fires depends on when its trigger runs, which the page\'s code does not settle (uni-creation as served 2026-11-25, index~99.97f0db1a.js '
        + '@66719 and @70028). This command does not send the two lists. Compare this body with the page\'s own request for this 抖音号, captured with the write blocked (nothing created), before the first real run.';
}
