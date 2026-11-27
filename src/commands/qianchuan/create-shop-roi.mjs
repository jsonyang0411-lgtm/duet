// The account-specific ROI goal cap and the platform's suggested ROI goal, as the 千川 create pages read them from roi2-goal/batch-get-suggestion: the request the page builds for each
// form, how its answer is read, and the check the page makes with it. Not a command: it exports no `run`. Requests go through readJson; the POST is signed the way the page signs a POST
// (create-signing.mjs).
//
// THE ENDPOINT: POST /ad/api/creation/v1/roi2-goal/batch-get-suggestion, body { getSuggestedRoiGoalInputs: [ … ] } (plan page, `LO`: pmc index~155.d7b0f5d4.js @26088, exported to the shop form's
// reaction; create app module 95718 `LO`, index~103.c9aeb40a.js @73043 `u`; the same path is a typed request in module 49990, index~69.b64ad3b6.js @58298). No capture holds it: request shapes
// below are the page's code (B), the ANSWER shape is the page's reading of it (C). The answer as the page reads it: `data.getSuggestedRoiGoalOutputs`, a list with one output per input; the page
// takes `[0]` for the field's suggestInfo (whole-shop form: pmc index~154.d0f11acd.js @35285 `roi2UpperBound: t.roi2UpperBound`; create app index~103 @15521 `R`) and reads on it `ecpRoi2Goal` (the
// platform's suggested goal), `roi2UpperBound` (the cap) and `whiteListMap.dualCommissionCreationDeliveryLogic`. Before it asks with the goal typed, the plan page's reaction asks once WITHOUT a
// filled goal (a baseline, pmc index~154 @40730 `C({})`); the cap it validates against is the one of the request that carries the goal, which is the one this module sends.
//
// WHERE THE CAP BINDS (this is the finding of the wave-3 review F3, resolved form by form from the validators of the page):
//  - whole-shop form (乘方全店托管): the goal above `roi2UpperBound` is an ERROR, "当前设置过高，为保障基本的跑量能力，最大不超过<cap>" (ValidatorForOverallShop, pmc index~154 @55714; create app
//    index~103 @50345), and the range rule (pmc index~154 @65102 `y`; create app module 28184 @43063) gives the goal 0.01 ~ (roi2UpperBound || 10000): create-shop-body.mjs shopRoiProblems.
//  - 商品自选 form (推商品): ValidatorForUniPromProduct (index~103 @58885) takes `getSuggestedRoiGoalOutputs[0]` of a request for the products (input below) and, for the deep conversion goal 净成交ROI
//    (576), makes the same message an ERROR when `whiteListMap.dualCommissionCreationDeliveryLogic` is true and `roi2UpperBound` is set and the goal is above it. That is productRoiCapProblem below;
//    plan-create-uni-product.mjs does not call it yet (a shared-change request in the handoff carries the patch).
//  - 推直播间 form: its range rule takes `roi2UpperBound || 10000` as the maximum for a live goal (module 28184 `f`, marGoal LivePromGoods); not modelled here: create-reads-live.mjs
//    reads the live page's two-input suggestion and applies that rule (uni-creation as served 2026-11-25: module 28184 `y`, index~107.78a35031.js @19298).
//  - whole-shop form of the 全域 generation (ValidatorForUniPromShop, index~103 @62498): the reaction that feeds it (SuggestRoi2GoalForUniPromShop, @32722) puts only ecpRoi2Goal, pureEcpRoi2Goal and
//    pureOrderPayRate into suggestInfo — no roi2UpperBound — so that form has NO cap error: the fixed 0.01 ~ 10000 range only.

import { DyError } from '../../errors.mjs';
import { objectField, readJson, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { EXTERNAL_ACTION_PURE_PAY_ROI, MAR_GOAL_PRODUCT } from './create-body.mjs';
import { ADLAB_SCENE_OVERALL_MARKETING, SHOP_COST_ITEMS } from './create-shop-body.mjs';

const site = SITES.qianchuan;

export const SUGGESTION_PATH = '/ad/api/creation/v1/roi2-goal/batch-get-suggestion';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/**
 * A number the page coerces with Number(): a finite number of 0 or more, or the text of a plain decimal; absent or null is null; anything else is a changed answer (SCHEMA_MISMATCH).
 * A real 0 stays 0.
 */
export function numberLike(v, what, name) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'number') {
        if (Number.isFinite(v) && v >= 0) return v;
        throw schemaMismatch(what, `"${name}" is a number that is ${Number.isFinite(v) ? 'negative' : 'not finite'}`);
    }
    if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) return Number(v);
    throw schemaMismatch(what, `"${name}" is ${kind(v)}${typeof v === 'string' ? ' (not a plain decimal)' : ''}, not a number`);
}

// ---------------------------------------------------------------------------------------------------------------------
// The inputs the pages build

/**
 * The input of the whole-shop form (`B` of SuggestRoi2GoalForOverallShop, index~103 @12650): marGoal 1, the shop's 抖音号 (authorId "0" when there is none), isUniPromShop, the excluded products,
 * the cost items, the deep conversion goal, adlabScene OverallMarketing and the whitelist flag of the suggestion graph (pmc index~154 @40730 `C`); `filledRoi2Goal` is the goal typed in the field,
 * absent for the first (baseline) request. When the account has the graph flag (HitOverallMarketingSuggestRoiGraph or hitCommissionFreeUpgrade) the page sends a LIST of inputs built from this one
 * and from the baseline's answer: graphGoalOverrides and readShopRoiSuggestion below.
 */
export function overallShopSuggestionInput({ userId, filled, graph = false, blockProductList = [] }) {
    return {
        marGoal: MAR_GOAL_PRODUCT,
        authorId: userId || '0',
        isUniPromShop: true,
        blockProductList: [...blockProductList],
        overallROICostItems: [...SHOP_COST_ITEMS],
        deepExternalAction: EXTERNAL_ACTION_PURE_PAY_ROI,
        adlabScene: ADLAB_SCENE_OVERALL_MARKETING,
        whiteListMap: { overallMarketingSuggestRoiGraph: graph === true },
        ...(filled === undefined ? {} : { filledRoi2Goal: filled }),
    };
}

/**
 * The input of the 商品自选 form (推商品; SuggestRoi2GoalForUniPromProduct, module 62383, index~103 @24566, the request `R`): { authorId, marGoal 1, deepExternalAction, productIds } — no adId on a create.
 * The page asks only once it has the 抖音号, the products and the mode 控成本 (and the deep conversion goal), and stores the answer's `getSuggestedRoiGoalOutputs` for its validator.
 */
export function productSuggestionInput({ userId, productIds, deepExternalAction = EXTERNAL_ACTION_PURE_PAY_ROI }) {
    return { authorId: userId, marGoal: MAR_GOAL_PRODUCT, deepExternalAction, productIds: [...productIds] };
}

/** The signed POST of the suggestion for these inputs (the page's request layer signs every POST; aavid and gfversion go in the query). */
export function suggestionRequest(account, inputs) {
    return buildSignedPost(account, SUGGESTION_PATH, { getSuggestedRoiGoalInputs: inputs });
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer

/** What a read that gave no suggestion looks like: nothing is concluded from it, `reason` says why. */
const unavailable = (reason, outputs = 0) => ({ available: false, reason, outputs, ecpRoi2Goal: null, roi2UpperBound: null, dualCommissionCreationDeliveryLogic: null, historySetRoi: null });

/**
 * The first output of an answer, as the page reads it. `available` is false when the answer carries no usable first output (the page's own read then throws inside a try/catch and goes on without
 * a suggestion): nothing is concluded from it, and `reason` says why. A field of the wrong TYPE is a changed answer and throws SCHEMA_MISMATCH; a missing one is null, a real 0 stays 0.
 * `historySetRoi` is the goal the shop set last (`overallRoiHistoryData.historySetRoi`, which the page's graph flow reads from the BASELINE answer; pmc index~154 @40730).
 * @returns {{ available: boolean, reason: string|null, outputs: number, ecpRoi2Goal: number|null, roi2UpperBound: number|null, dualCommissionCreationDeliveryLogic: boolean|null, historySetRoi: number|null }}
 */
export function suggestionFromAnswer(json, what) {
    const data = objectField(json, 'data', what);
    const none = unavailable;
    const list = data.getSuggestedRoiGoalOutputs;
    if (list === undefined || list === null) return none('the answer carries no getSuggestedRoiGoalOutputs');
    if (!Array.isArray(list)) throw schemaMismatch(what, `"getSuggestedRoiGoalOutputs" is ${kind(list)}, not a list`);
    if (list.length === 0) return none('getSuggestedRoiGoalOutputs is empty');
    const first = list[0];
    if (!isObject(first)) throw schemaMismatch(what, `getSuggestedRoiGoalOutputs[0] is ${kind(first)}, not an object`);
    const map = first.whiteListMap;
    if (map !== undefined && map !== null && !isObject(map)) throw schemaMismatch(what, `getSuggestedRoiGoalOutputs[0].whiteListMap is ${kind(map)}, not an object`);
    const dual = map?.dualCommissionCreationDeliveryLogic;
    if (dual !== undefined && dual !== null && typeof dual !== 'boolean') throw schemaMismatch(what, `whiteListMap.dualCommissionCreationDeliveryLogic is ${kind(dual)}, not true/false`);
    const history = first.overallRoiHistoryData;
    if (history !== undefined && history !== null && !isObject(history)) throw schemaMismatch(what, `getSuggestedRoiGoalOutputs[0].overallRoiHistoryData is ${kind(history)}, not an object`);
    return {
        available: true, reason: null, outputs: list.length,
        ecpRoi2Goal: numberLike(first.ecpRoi2Goal, what, 'ecpRoi2Goal'),
        roi2UpperBound: numberLike(first.roi2UpperBound, what, 'roi2UpperBound'),
        dualCommissionCreationDeliveryLogic: dual ?? null,
        historySetRoi: numberLike(history?.historySetRoi, what, 'overallRoiHistoryData.historySetRoi'),
    };
}

/**
 * Ask the platform for the suggestion of `inputs` and read the first output. The page swallows every failure of this read (try/catch, index~103 @14300) and lets the goal be checked
 * against its fixed range only; this does the same for the platform's own REFUSAL of the read (PLATFORM_ERROR: `available` false, the words in `reason`), so that a business error
 * of an optional read does not stop a create — and says so. A wall (76), a login problem (77), a changed answer (SCHEMA_MISMATCH) and everything else still stop the run.
 */
export async function readRoiSuggestion(t, account, inputs, what = '建议ROI roi2-goal/batch-get-suggestion') {
    let json;
    try {
        json = await readJson(t, site, suggestionRequest(account, inputs), { what });
    } catch (err) {
        if (err instanceof DyError && err.code === 'PLATFORM_ERROR') return unavailable(err.message);
        throw err;
    }
    return suggestionFromAnswer(json, what);
}

// ---------------------------------------------------------------------------------------------------------------------
// The whole-shop form on an account with the suggestion-graph flag

/** BaseLineRoi2GoalType: AdGoal 1, SuggestGoal 2, History 3 (pmc index~107.07746184.js @10464, module 393152). */
export const BASELINE_GOAL_TYPE = Object.freeze({ adGoal: 1, suggestGoal: 2, history: 3 });

/**
 * A number the page's graph flow reads with its own zero rule (an absent suggested goal or history goal counts as nothing, written as a nullish default to zero in pmc index~154 @40730): the
 * baseline answer NAMED none, so the page's input rule says 0. The answer's types are already checked (numberLike refuses a wrong one), so this is the page's input rule for an absent
 * number and not a fallback for a changed answer.
 */
const pageZero = (v) => (v === null || v === undefined ? 0 : v);

/**
 * What the plan page adds to the suggestion inputs once a goal is typed, for an account with the suggestion-graph flag (HitOverallMarketingSuggestRoiGraph or hitCommissionFreeUpgrade): its `ho`
 * (pmc index~155.d7b0f5d4.js module 222570 @48534, used by the shop field's reaction at index~154 @40730, which first asks the BASELINE — the input without a goal — and feeds `ho` with
 * that answer's ecpRoi2Goal and overallRoiHistoryData.historySetRoi). The scenario function `l` of the same module, for the create page, where the field's roi2UpperBound has just been reset
 * to nothing (so its "above the floor" branches cannot apply) and there is no previous goal: a goal the page's own validators refuse (none, or 10000 and above) and the default scenario are
 * [{ goal }, { goal }]; a goal above the suggested goal is the same; a goal NOT above a suggested goal carries the history baseline in the first input and nothing more in the second.
 * The page sends the list as it is and reads the FIRST output. `suggestedGoal` and `historySetRoi` are 0 where the baseline named none.
 * @returns {object[]} the overrides to put over the baseline input, in the page's key order
 */
export function graphGoalOverrides({ roi, suggestedGoal = 0, historySetRoi = 0 }) {
    if (!roi || roi >= 1e4) return [{ filledRoi2Goal: roi }, { filledRoi2Goal: roi }];
    if (suggestedGoal && roi <= suggestedGoal) {
        return [{ filledRoi2Goal: roi, baseLineRoi2Goal: pageZero(historySetRoi), baseLineRoi2GoalType: BASELINE_GOAL_TYPE.history }, { filledRoi2Goal: roi }];
    }
    return [{ filledRoi2Goal: roi }, { filledRoi2Goal: roi }];
}

/**
 * The suggestion of the whole-shop form for a goal (`filled`, a number; undefined for none), asked the way the plan page asks it. Without the graph flag that is ONE input carrying the
 * goal. With it the page asks the baseline first (the input without a goal), builds the list of inputs with `graphGoalOverrides` from the baseline's answer, sends it and reads the first
 * output; with no goal the baseline's own answer is that first output (the page's list is then two copies of the baseline input), so it is not asked twice. A refused baseline is no
 * suggestion (the page's baseline read has no fallback: the field gets no cap), exactly like a refused main read. The first output is what comes back, with `baseline` (the baseline answer's
 * suggested goal and history goal) for the caller's result.
 */
export async function readShopRoiSuggestion(t, account, { userId, filled, graph }) {
    if (graph !== true) return readRoiSuggestion(t, account, [overallShopSuggestionInput({ userId, filled, graph: false })]);
    const base = overallShopSuggestionInput({ userId, graph: true });
    const baseline = await readRoiSuggestion(t, account, [base]);
    const about = { ecpRoi2Goal: baseline.ecpRoi2Goal, historySetRoi: baseline.historySetRoi };
    if (!baseline.available || filled === undefined) return { ...baseline, baseline: about };
    const inputs = graphGoalOverrides({ roi: filled, suggestedGoal: pageZero(baseline.ecpRoi2Goal), historySetRoi: pageZero(baseline.historySetRoi) }).map((o) => ({ ...base, ...o }));
    return { ...(await readRoiSuggestion(t, account, inputs)), baseline: about };
}

// ---------------------------------------------------------------------------------------------------------------------
// The cap of the 商品自选 form

/**
 * What the 商品自选 page's validator says about the goal (ValidatorForUniPromProduct, index~103.c9aeb40a.js @58885, module 46374 `R`): for the deep conversion goal 净成交ROI (576), when the first
 * output of the suggestion carries `whiteListMap.dualCommissionCreationDeliveryLogic` and a `roi2UpperBound`, a goal above the bound is an ERROR with the words below. (For the other deep goal, 326,
 * the page's rule is different and is not modelled.) Returns the page's message, or null.
 * @param {number} roi   the goal as sent
 * @param {{ available: boolean, roi2UpperBound: number|null, dualCommissionCreationDeliveryLogic: boolean|null }|null} suggestion  readRoiSuggestion's answer, or null when none was read
 * @param {number} [deepExternalAction]
 */
export function productRoiCapProblem(roi, suggestion, deepExternalAction = EXTERNAL_ACTION_PURE_PAY_ROI) {
    if (suggestion === null || suggestion === undefined || suggestion.available !== true) return null;
    if (deepExternalAction !== EXTERNAL_ACTION_PURE_PAY_ROI) return null;
    const cap = suggestion.roi2UpperBound;
    if (suggestion.dualCommissionCreationDeliveryLogic !== true || !(cap > 0)) return null; // (a null cap is not above 0)
    return roi > cap ? `当前设置过高，为保障基本的跑量能力，最大不超过${cap}` : null;
}
