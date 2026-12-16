// 2026-09-30 update: one authorized 控成本 推商品 test supplied on/off, budget, ROI, rename and deleted (adDeliveryType 4) read-backs.
// The older capture inventory below describes the implementation baseline; no live/standard/frozen-plan coverage was added.
// The read side of the 千川 plan-lifecycle writes (plan-switch, plan-budget, plan-delete, plan-rename): one plan's state and the
// fields a write must not disturb, from the same request `qianchuan campaign-detail` sends (GET /ad/api/creation/v1/ad/ad-detail-plus
// ?adid=<plan id>&aavid&gfversion, captured 2026-09-28: 3 requests on 3 pages, one plan each time; every one of them carried the
// fields read below, and the plan table's own switch refreshes the row with this same request after a write — uni-pmc
// index~37 @17038 `Lgu({adid, needCanDeliveryVerticalImage:"1"})`, whose extra flag no capture shows).
//
// Used for the pre-read, the compare-and-set re-read and the independent read-back of those writes. It is a module of its own, not
// a command: it exports no `run`.
//
// The switch is `adOptType`, the plan's own switch: the page shows it as on when it is 0 (list rows: `adOptType === 0`, see planStatus
// in common.mjs). The page's own AdOptType enum (plan table uni-pmc index~101.244f3338.js @46157 and the tools app index~72
// @46083, both read 2026-09-29) is -1 Unknown, 0 Enable, 1 Disable, 2 Frozen, 3 QuotaDisable, 4 UniPromDisable, 5 SystemDisable:
// 0 and 1 are the two manual positions of the switch, and 4 (UniPromDisable — observed on wire 2026-12-07 with adDeliveryType 52
// 「系统暂停」) is resumable to on via `optType: 1` (shown as `(系统暂停: adOptType 4)` — never turned into plain on or off, allowed
// for `--to on` and blocked for `--to off`). Any other code outside 0 / 1 / 4 is kept as `(unknown: adOptType <n>)` and blocked in
// both directions (with the enum's name in the reason: OPT_TYPE_NAMES). `adOptType` is REQUIRED (every captured instance had it,
// as a JSON integer): missing or of another type is SCHEMA_MISMATCH, not an unknown state. `marGoal` is required the same way (a JSON
// integer in every capture; 1 = 推商品, 2 = 推直播间). The delivery state (adDeliveryType / adDeliveryName) is NOT the switch: it also
// folds in review, freezing, budget and schedule. adDeliveryType 4 is the page's AdDeliveryType.Delete (index~101 @22599): a plan
// that reads so has been deleted (`deleted` below); what the platform answers for a deleted plan's detail has NOT been captured.
//
// The locks: `operation.optStatusOperation.editable` false is the page locking the plan's switch, `operation.budgetEditOperation
// .editable` false is the page disabling the budget edit (each with a `msg` that says why). When the detail carries no such flag the
// lock is unknown (null), not "editable". The plan table ACTS on these flags, which is why the write commands BLOCK a plan whose lock reads
// false (lockReason below; the page code, read 2026-09-29): the row switch is `disabled` when `optStatusOperation.editable === false`
// (index~32.cacf31fe.js @48545 `C`, @52209 `disabled:C.value`, the `msg` as its tooltip @51984); the budget cell hands its click to nothing while
// `budgetEditOperation.msg` is set (index~36.c1718432.js @66641 `disabledEditMsg`, index~27.8a6becfc.js @17259 the setting item) and its batch
// dialog filters out every plan whose `budgetEditOperation.editable` is not true ("已为你过滤不支持修改的计划", index~22.46419a59.js @18326-18523); the
// ROI cell is not editable when `roi2GoalOperation.editable` is not true (index~32 @44582 `W`) and its batch dialog filters the same way
// (index~22 @24274, index~21.106ecf94.js @72315). The reasons are PLATFORM TEXT: what they repeat (an account or shop id) is masked here, once,
// so that no consumer — a block reason, the result's `state`, a file written with --out — can print it (the plan's own id stays).
// `optStatusOperation.hasUniPromInvalidMaterial` (a boolean in every capture, false) is the
// flag on which the page's start dialog of a 推直播间 plan warns that starting it deletes materials (index~37 @25500-31000 texts; the dialog
// shows it for marGoal 2 only): absent is null, a value that is not a boolean is SCHEMA_MISMATCH.
//
// For the ROI goal edit (`plan-roi`): `ecpRoi2Goal` (the goal, absent on a 放量 plan — every captured detail was one), `deepExternalAction` (an
// integer in every capture, 576 in the captured list rows) and `overallRoiCostItems` (a list in every capture, empty) are read as they come,
// `operation.roi2GoalOperation.editable` is the third lock. `overallRoiCostItems` present but not a list is SCHEMA_MISMATCH.
//
// Not seen: the answer for a plan the platform does not know, a plan whose switch, budget or ROI goal is locked, a 标准推广 or 推直播间 plan's
// detail, a 控成本 plan's detail (its ecpRoi2Goal and the items of overallRoiCostItems), a plan whose hasUniPromInvalidMaterial is true.
// HTTP form: not sampled.

//
// LIVE (推直播间, marGoal 2) — added 2026-09-30 by the qc-live package, additive: the state of a live plan is read with this same request (the plan table refreshes a
// row after a switch with it for every kind of plan: index~32.cacf31fe.js module 535834 `Z`, and the detail page of a live plan is the same route). What no capture holds is
// a LIVE plan's detail: the captured details are 推商品 plans, so which extra fields a live detail carries is a reading of the page's code. The page's own reading of a live
// plan's 抖音号 is the detail's `boundUser[0]` (uni-pmc index~161 module 920845 `s`: `awemeId: get(e, "boundUser[0].id")`, `awemeName: "boundUser[0].name"`; the captured
// 推商品 detail also carries `boundUser` as a list of one), so `awemeId` is read from there, leniently: absent or of another shape is null, never an error (a pause or a budget
// change must not stop because a display field is odd). `kind` names the plan's marGoal ('product' 1, 'live' 2, 'other'). The daily delivery hours of a 放量 live plan are NOT
// read here: the captured detail carries only `deliverySeconds` and the row cell reads `dailyDeliverySeconds` from the LIST row (live-common.mjs readLiveRowById).

import { DyError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { safeText } from '../../write-plan.mjs';
import { planDetail } from './campaign-detail.mjs';
import { ADLAB_SCENE_OVERALL, accountGet, mismatch, sceneOf, sceneProblem } from './common.mjs';

export const PLAN_DETAIL_PATH = '/ad/api/creation/v1/ad/ad-detail-plus';

/** The values of the switch as the tool spells them (planStatus of common.mjs says 'on' / 'off' too). */
export const SWITCH_VALUES = Object.freeze(['on', 'off']);

/** The names the page's own AdOptType enum gives the codes that are NOT a position of the switch (0 Enable and 1 Disable are). */
export const OPT_TYPE_NAMES = Object.freeze({ '-1': 'Unknown', 2: 'Frozen', 3: 'QuotaDisable', 4: 'UniPromDisable', 5: 'SystemDisable' });

/** adOptType 4 (UniPromDisable in the page's AdOptType enum): 「系统暂停」 (2026-12-07 wire capture showed adOptType 4 + adDeliveryType 52 resumable via optType 1). */
export const OPT_TYPE_SYSTEM_PAUSED = 4;

/**
 * How `switchText` spells adOptType 4 (系统暂停): distinct from 'on'/'off' and wrapped in parentheses so `runWritePlan`'s `knownValue`
 * does not emit an un-executable restore entry back to 系统暂停 (only the platform imposes adOptType 4; manual pause is `--to off`).
 */
export const SYSTEM_PAUSED_TEXT = '(系统暂停: adOptType 4)';

/** The page's AdDeliveryType.Delete (uni-pmc index~101 @22599; also DELIVERY_TYPES of common.mjs): a plan that reads so was deleted. */
export const DELIVERY_DELETED = 4;

/**
 * The page's MarGoal.VideoPromGoods (推商品; uni-pmc index~144 `Tyy`): the plans whose start the page always pre-checks, and the only kind the page's own
 * code offers 删除 for (plan-delete.mjs header).
 */
export const MAR_GOAL_PRODUCT = 1;
/**
 * The page's MarGoal.LivePromGoods (推直播间; uni-pmc index~144 `$QK`): the plans whose start dialog warns about invalid materials (index~37 @28189-28436) and
 * whose start the plan detail header pre-checks where a whitelist flag is set (index~37 @17631, index~27 @48573).
 */
export const MAR_GOAL_LIVE = 2;

/** What kind of plan a marGoal is: 'product' (推商品, 1), 'live' (推直播间, 2) or 'other' (3 brand exposure, anything unknown). */
export function planKind(marGoal) {
    return marGoal === MAR_GOAL_PRODUCT ? 'product' : marGoal === MAR_GOAL_LIVE ? 'live' : 'other';
}

// THE SCENE of a plan (`adlabScene` / `scene` of the state, common.mjs sceneOf): a 乘方 plan (scene 'overall') is a plan of ANOTHER plan table than the 全域 one the plan commands were
// written against (read-only investigation of the page code, 2026-10-09): the 商品乘方 table (uni-pmc index~34.8bde2756.js, component OverallAdList, page /uni-prom/overall). Its batch bar is
// `e6` @35977: 开启 (start), 暂停 (pause), 删除 (delete), 预算 (budget) and 修改ROI目标 (overallBatchRoi), plus 开启智能运费险 on a whitelisted account — and nothing for the delivery time, the daily hours or the AIGC card. The commands whose
// page entry exists there keep working for it and say the scene (sceneNotes: plan-switch, plan-budget, plan-roi, plan-rename, plan-delete, the async variants, boost-start / boost-stop); the ones whose entry exists in the 全域 table ONLY
// (plan-edit-schedule, plan-edit-aigc, plan-edit-hours) are blocked for a 乘方 plan — and, because a tool that is given a plan ID has no table to ask which one it is in, for a plan whose detail does not place it in the 全域 table either
// (unplacedReason: no adlabScene, or a number that is neither 0 nor 1).

/** Is this plan (a state of planStateFrom, or anything with a `scene`) a 商品乘方 plan? Only the scene 'overall' counts: no scene (null) is unknown and is no 乘方 plan (a write whose page entry is in the 全域 table only asks isUniPlan / unplacedReason instead). */
export const isOverallPlan = (state) => state !== null && typeof state === 'object' && state.scene === 'overall';

/**
 * Does the plan's detail PLACE it in the 全域 table — is its scene 'uni' (adlabScene 0)? Only that scene does: no scene (null: the detail carries no adlabScene) and a number that is neither
 * 0 nor 1 place the plan nowhere. For the writes whose page entry exists in the 全域 table ONLY (plan-edit-schedule, plan-edit-aigc, plan-edit-hours) that is the condition to write; the writes
 * both tables have (switch, budget, ROI, delete, boost …) do not ask it.
 */
export const isUniPlan = (state) => state !== null && typeof state === 'object' && state.scene === 'uni';

/**
 * Why the detail of a plan does not place it in the 全域 table, as a phrase for a block reason; null when it does (scene 'uni') and also null for a plan the other two scene checks already stop,
 * each with its own reason (a 乘方 plan — isOverallPlan; an adlabScene that is not a whole number — `sceneProblem`), so a plan gets ONE scene reason, not two for the same fact.
 */
export function unplacedReason(state) {
    if (isUniPlan(state) || isOverallPlan(state) || typeof state?.sceneProblem === 'string') return null;
    const number = state?.adlabScene;
    return number === null || number === undefined
        ? 'its detail carries no adlabScene'
        : `its detail says adlabScene ${number}, which is neither 0 (全域) nor 1 (商品乘方)`;
}

/** How many plan ids a note names before it says "and N more" (the state block of the result lists the scene of every plan). */
const NOTE_IDS = 10;

/**
 * The note of a run about its 乘方 plans (a preview and a run alike): ONE sentence naming them, which plan table they live in and what the page offers them for the write at hand (`entry`,
 * the command's own words with the page-code place). A run without a 乘方 plan says nothing (an empty list): its output is what it was.
 */
export function sceneNotes(states, entry) {
    const overall = states.filter(isOverallPlan);
    if (overall.length === 0) return [];
    // 推直播间（marGoal 2）的乘方计划在乘方页的推直播间视图里，由 uni-live-campaigns --scene overall 列出；其余（推商品）照旧
    const live = overall.filter((s) => s.marGoal === MAR_GOAL_LIVE);
    const product = overall.filter((s) => s.marGoal !== MAR_GOAL_LIVE);
    const lines = [];
    const say = (group, where) => {
        const ids = group.map((s) => s.id);
        const one = ids.length === 1;
        const named = ids.length > NOTE_IDS ? `${ids.slice(0, NOTE_IDS).join(', ')} and ${ids.length - NOTE_IDS} more (state lists the scene of every plan)` : ids.join(', ');
        lines.push(`${one ? 'plan' : 'plans'} ${named} ${one ? 'is a 乘方 plan' : 'are 乘方 plans'} (adlabScene ${ADLAB_SCENE_OVERALL}): ${one ? 'it lives' : 'they live'} in ${where(one)}; ${entry}`);
    };
    if (product.length) say(product, (one) => `the 商品乘方 plan table (page /uni-prom/overall), not in the four 全域 views of qianchuan uni-campaigns (read ${one ? 'it' : 'them'} with --scene overall)`);
    if (live.length) say(live, (one) => `the 乘方推直播间 plan table (page /overall-prom, 推直播间 view), not in the 全域 views of qianchuan uni-live-campaigns (read ${one ? 'it' : 'them'} with qianchuan uni-live-campaigns --scene overall)`);
    return lines;
}

/** Adds the note of sceneNotes to the notes of a run (the run's object is the command's own to add to, as for every other note a command adds). Nothing for a run without a 乘方 plan. */
export function addSceneNotes(outcome, states, entry) {
    const lines = sceneNotes(states, entry);
    if (lines.length) outcome.notes = [...(outcome.notes ?? []), ...lines];
}

/** The 抖音号 of the plan as the page reads it (`boundUser[0].id`): a string of digits or a safe whole number as text; anything else (absent, another shape) is null. */
export function awemeIdOf(json) {
    const first = json?.data?.boundUser;
    if (!Array.isArray(first) || first.length === 0 || first[0] === null || typeof first[0] !== 'object' || Array.isArray(first[0])) return null;
    const id = first[0].id;
    if (typeof id === 'string' && /^\d+$/.test(id)) return id;
    if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) return String(id);
    return null;
}

/** A value a comparison can hold: strings, numbers and booleans as they are, null for nothing, anything else as its JSON text. */
const scalar = (v) => {
    if (v === undefined || v === null) return null;
    return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : JSON.stringify(v);
};

/** 'on' / 'off' for 0 / 1, '(系统暂停: adOptType 4)' for 4; any other code stays '(unknown: adOptType <n>)', spelled so that no plan can be "at" it. */
export function switchText(adOptType) {
    if (adOptType === 0) return 'on';
    if (adOptType === 1) return 'off';
    if (adOptType === OPT_TYPE_SYSTEM_PAUSED) return SYSTEM_PAUSED_TEXT;
    return `(unknown: adOptType ${adOptType})`;
}

/**
 * Why a plan whose switch reads `adOptType` cannot be written to, or null when it reads on (0), off (1), or (when `allowSystemPaused` is true) 系统暂停 (4).
 * Names come from the table's own entries only.
 */
export function unclassifiedReason(adOptType, { allowSystemPaused = false } = {}) {
    if (adOptType === 0 || adOptType === 1) return null;
    if (allowSystemPaused && adOptType === OPT_TYPE_SYSTEM_PAUSED) return null;
    if (adOptType === OPT_TYPE_SYSTEM_PAUSED) {
        return 'the switch reads adOptType 4 (系统暂停 / UniPromDisable in the page\'s AdOptType enum): already paused by the system, not on (0) or manual off (1); pausing (--to off) is not supported (use --to on to resume)';
    }
    const name = Object.hasOwn(OPT_TYPE_NAMES, adOptType) ? OPT_TYPE_NAMES[adOptType] : null;
    return `the switch reads adOptType ${adOptType}${name === null ? '' : ` (${name} in the page's AdOptType enum)`}, neither on (0) nor off (1); this tool does not write to a plan in a state it cannot classify`;
}

/** The three locks the write commands read: the flag and the reason on the plan state, the operation the platform names them by, and what each one locks. */
const LOCKS = Object.freeze({
    switch: { editable: 'editable', because: 'lockedBecause', operation: 'optStatusOperation', what: 'the on/off switch' },
    budget: { editable: 'budgetEditable', because: 'budgetLockedBecause', operation: 'budgetEditOperation', what: 'the daily budget edit' },
    roi: { editable: 'roiEditable', because: 'roiLockedBecause', operation: 'roi2GoalOperation', what: 'the ROI goal edit' },
});

/**
 * Why the platform's own lock stops a write to this plan, or null when there is none. The platform says, per plan, whether the switch / the daily
 * budget / the ROI goal may be changed (`operation.<name>.editable`, with a `msg`), and the plan table acts on it (see the header): a lock that reads
 * exactly `false` is a plan for which the page builds no request, so none is sent — the plan is BLOCKED (FAILED, nothing sent; the other plans of the
 * run are written as usual). A flag that is missing or not true / false is unknown (null) and does not block: the platform decides. `kind` is
 * 'switch', 'budget' or 'roi'; each is read from its own flag, never from another's.
 */
export function lockReason(state, kind) {
    if (typeof kind !== 'string' || !Object.hasOwn(LOCKS, kind)) throw new TypeError(`lockReason: no lock called ${String(kind).slice(0, 40)}`);
    const lock = LOCKS[kind];
    if (state[lock.editable] !== false) return null;
    const because = state[lock.because];
    return `the platform locks ${lock.what} of this plan (operation.${lock.operation}.editable false${typeof because === 'string' && because !== '' ? `: ${because}` : ', no reason given'}); `
        + 'the plan table disables it for such a plan, so this tool sends no request the page never builds';
}

/**
 * The state of plan `id`, checked against the contract above.
 * @returns {{id: string, switch: string, adOptType: number, marGoal: number, editable: boolean|null, lockedBecause: string|null,
 *            budgetEditable: boolean|null, budgetLockedBecause: string|null, roiEditable: boolean|null, roiLockedBecause: string|null,
 *            hasInvalidMaterial: boolean|null, deleted: boolean, kind: 'product'|'live'|'other', adlabScene: number|null, scene: 'uni'|'overall'|null, sceneProblem: string|null, awemeId: string|null,
 *            name: *, budget: *, budgetMode: *, budgetModeView: *, smartBidType: *,
 *            ecpRoi2Goal: *, deepExternalAction: *, overallRoiCostItems: *[]|null, adDeliveryType: *, adDeliveryName: *, modifyTime: *}}
 */
export function planStateFrom(json, id, what) {
    // planDetail checks the answer (data and adDetailInfo objects, adDetailInfo.id is the plan asked for, the seen types of the rest).
    const { operations } = planDetail(json, id, what);
    const info = json.data.adDetailInfo;
    for (const field of ['adOptType', 'marGoal']) {
        const v = info[field];
        if (typeof v !== 'number' || !Number.isSafeInteger(v)) {
            throw new DyError('SCHEMA_MISMATCH', `${what}: "${field}" is ${v === undefined || v === null ? 'missing or null' : typeof v}, not an integer; the answer's shape is not the one this command was built on`,
                { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
        }
    }
    const code = info.adOptType;
    const op = operations?.optStatusOperation ?? null;
    const budgetOp = operations?.budgetEditOperation ?? null;
    const roiOp = operations?.roi2GoalOperation ?? null;
    const costItems = info.overallRoiCostItems; // a list or nothing: planDetail above refuses anything else (SCHEMA_MISMATCH)
    // A lock's reason is the platform's text: a run of six or more digits in it is masked, except the plan's own id (safeText, the write base's rule).
    const said = (operation) => (operation !== null && operation.allowed === false ? (typeof operation.reason === 'string' ? safeText(operation.reason, [id]) : operation.reason) : null);
    const invalid = info.operation?.optStatusOperation?.hasUniPromInvalidMaterial;
    if (invalid !== undefined && invalid !== null && typeof invalid !== 'boolean') {
        throw mismatch(what, `"operation.optStatusOperation.hasUniPromInvalidMaterial" is ${typeof invalid}, not true/false`);
    }
    // The scene (全域 or 商品乘方) by the page's own kind test (common.mjs sceneOf). Read LENIENTLY — a place that holds something other than a whole number reads as nothing and never stops
    // a pause, a budget or a delete, which judge by nothing of it — with the finding kept in `sceneProblem` (a sentence, null when there is none): plan-edit-schedule, plan-edit-aigc and plan-edit-hours,
    // whose page entry is in the 全域 table only, BLOCK a plan whose scene they cannot read. No place at all reads null — unknown, not 全域 (those three block that too: unplacedReason).
    const { adlabScene, scene } = sceneOf(info);
    return {
        id,
        switch: switchText(code),
        adOptType: code,
        marGoal: info.marGoal,
        editable: op === null ? null : op.allowed,
        lockedBecause: said(op),
        budgetEditable: budgetOp === null ? null : budgetOp.allowed,
        budgetLockedBecause: said(budgetOp),
        roiEditable: roiOp === null ? null : roiOp.allowed,
        roiLockedBecause: said(roiOp),
        hasInvalidMaterial: invalid ?? null,
        deleted: info.adDeliveryType === DELIVERY_DELETED,
        kind: planKind(info.marGoal),
        adlabScene,
        scene,
        sceneProblem: sceneProblem(info),
        awemeId: awemeIdOf(json),
        name: scalar(info.name),
        budget: scalar(info.budget),
        budgetMode: scalar(info.budgetMode),
        budgetModeView: scalar(info.budgetModeView),
        smartBidType: scalar(info.smartBidType),
        ecpRoi2Goal: scalar(info.ecpRoi2Goal),
        deepExternalAction: scalar(info.deepExternalAction),
        overallRoiCostItems: Array.isArray(costItems) ? costItems.map(scalar) : null,
        adDeliveryType: scalar(info.adDeliveryType),
        adDeliveryName: scalar(info.adDeliveryName),
        modifyTime: scalar(info.modifyTime),
    };
}

/** Ask the platform for plan `id` and read its state. One GET; throws a DyError for anything the answer or the transport did wrong. */
export async function readPlanState(t, account, id) {
    const site = SITES.qianchuan;
    const what = `计划 ${id} 的状态`;
    const json = await readJson(t, site, accountGet(site, account, PLAN_DETAIL_PATH, { adid: id }), { what });
    return planStateFrom(json, id, what);
}
