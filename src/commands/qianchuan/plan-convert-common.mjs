// What the two CONVERSION writes share — plan-upgrade-overall (a 全域 · 控成本 plan becomes a 商品乘方 plan, in place) and plan-downgrade-uni (the way back): the two request bodies, the read the page's
// 升级乘方 dialog makes before it writes, the plan state with the fields the page's preconditions read, the page's rule for "more than one 抖音号", and the reading of the answer. Not a command: it
// exports no `run`. (Read from the saved page code of the plan app, bundle store qianchuan, 2026-10-09; the investigations' reports are in the handoff of this work. File @offset is a 0-based
// JS string index. PMC = qc/uni-pmc/static/js/, RPM = qc/qc-pmc/static/js/async/ — the React remote.)
//
// THE REQUEST. Both directions are ONE request to the ROI endpoint (plan-common.mjs ROI_PATH, POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi), with an element that carries the scene:
//   upgrade (the single-plan dialog, PMC index~25.4f1d3a60.js `ek` @76281 → `W6m`):
//     { UpdateRoi2Infos: [{ ID: "<planId>", value: <the goal>, AdlabScene: 1, DeepExternalAction: 576, OverallROICostItems: [<items>] }] }
//   downgrade (PMC index~25 module 455493 `et`, the call @11179, its keys @11398; the React detail's own, RPM 601.72eee48d6d.js `ax` @50560 → body @50653, sends the same with ID as String and value as a Number):
//     { UpdateRoi2Infos: [{ ID: "<planId>", value: <the typed 净成交 ROI goal>, AdlabScene: 0, DeepExternalAction: 576, OverallROICostItems: [] }] }
// DeepExternalAction is 576 (NetOrderPay) in both whatever the plan had; no ForceAsync, no OptType (the BATCH form, E3, adds OptType 27 — not offered). The upgrade's `OverallROICostItems` is the list of
// the read below, sorted (the page's `.sort()` sorts as text, which differs from the numeric sort only above 9; the platform's items are 1 to 4); the downgrade's is empty. `value` is a JSON number here (the
// page sends the plan's own `ecpRoi2Goal` as the detail carries it, or what the operator typed through an editor whose output type is not decided offline; the endpoint takes numbers and text, and took a number in
// the four live conversions of 2026-10-10, docs/VALIDATION.md section 44).
//
// THE READ BEFORE THE UPGRADE. GET /ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad?MarGoal=<marGoal>&AdID=<planId>&aavid&gfversion (PMC index~162 @77240 `A6Y`; read live 2026-10-09: a 控成本 plan and a
// 放量 plan answered an entry, a 乘方 plan an EMPTY map) answers { data: { overallMarketingUpgradeAdMap: { "<planId>": { adId, marGoal, isUniPromShop, overallRoiCostItems, smartBidType,
// isUniPromShopMultiAweme } } } }. The dialog takes the cost items FROM THIS ENTRY — never from the detail (a 全域 plan's detail carries an empty list) — and stops with 系统异常，请刷新重试 when the entry has
// none (index~25 `eI` @77916). The tool does the same: items come from here, are never defaulted, and an empty map or an entry without items is the platform's answer that the plan cannot be upgraded.
//
// THE PLAN STATE (convertStateFrom) is plan-state.mjs's, plus what the page's preconditions read from the same detail (GET ad-detail-plus): the schedule (compared before and after), the 乘方 twin
// (`adDetailInfo.roi2BrotherAdInfo.adlabScene === 1`: the button is greyed "该计划已升级为乘方", AdDetailTabs~5.20b825ea.js `ef` @14524), the AnchorForbid limit (`adLimits[].adLimitType === 1`, PMC
// index~144.5409ecb1.js `CaT` @14966 and `E7s`, whose reason is the greyed button's text), the shop test (`uniPromShopId` truthy: index~144 `M` @15586) and the platform's own multi flag
// (`isMultiAwemeUid`, index~144 `U`), and the creatives' accounts for the rule below.
//
// THE RULE FOR "MORE THAN ONE 抖音号" (the reverse is disabled for such a plan, "计划中有多个抖音号在投，无法切换到全域投放": React RPM 601 `ah` @72375, Vue AdDetailTabs~5 `ed`, both built on
// `createMultiProductsCreative`): the creatives are grouped by `productId`, the set of their `awemeUid`s is made, and the plan is multi when the set holds more than one. The detail the plan commands
// read (ad-detail-plus) is the one the page's header reads, and the only 全域 plan captured carries NO `awemeUid` on its creatives, while the edit form's detail (GET adDetail, read live for a
// 乘方 plan on 2026-10-09: edit-form-detail.mjs) does; a 乘方 plan's ad-detail-plus carries them too (2026-10-10, docs/VALIDATION.md section 44: one creative, one account, decided by the first read). So the rule is
// applied to the first read when every creative names its account, and to the second otherwise (readAdDetailSpread, the fallback); a plan whose
// creatives cannot be told apart by either read is NOT written (plan-downgrade-uni blocks it, saying so). The accounts themselves are never printed — account identifiers do not go into results.
//
// THE ANSWER as the page reads it: status_code 0 and data.results[0].flag === true is success; anything else (including a missing list) is the failure toast. parseConvertAnswer is the
// operation endpoints' reading (plan-common.mjs parseOperationAnswer) plus that rule: no results list, or one of any other length than the one plan's, is an anomaly — nothing is acknowledged
// by it, and the read-back decides (OBSERVED_DESIRED_STATE at best, never VERIFIED_SUCCESS).

import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { safeText } from '../../write-plan.mjs';
import { ADDETAIL_PATH, adDetailQuery } from './edit-form-detail.mjs';
import { accountGet, mismatch } from './common.mjs';
import { parseOperationAnswer } from './plan-common.mjs';
import { editStateFrom } from './plan-edit-common.mjs';
import { PLAN_DETAIL_PATH } from './plan-state.mjs';

export const UPGRADE_INFO_PATH = '/ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad';
/** The goal type both directions send: the page's NetOrderPay (PMC index~142 @48348). */
export const OVERALL_DEEP_EXTERNAL_ACTION = 576;
/** The page's AdLimitType.AnchorForbid (PMC index~101.244f3338.js @54316). */
const ANCHOR_FORBID = 1;
/** The page's enumeration of the cost items of a 乘方 plan (PMC index~142.36946386.js @48386: StarMaterial 1, AllianceCostRatio 2, BaseAdFee 3, NoCommission 4; also index~101 @93856, CRE index~2 @7848). */
export const COST_ITEMS = Object.freeze({ 1: 'StarMaterial', 2: 'AllianceCostRatio', 3: 'BaseAdFee', 4: 'NoCommission' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

const checkGoal = (name, id, value) => {
    if (typeof id !== 'string' || id === '' || typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name}: a plan id (text) and a goal (a finite number) are needed`);
};

/** The 升级乘方 dialog's request body for the plan (see the header): `items` are the platform's, sorted ascending as a copy; at least one, whole numbers. */
export function upgradeBody({ id, value, items }) {
    checkGoal('upgradeBody', id, value);
    if (!Array.isArray(items) || items.length === 0 || !items.every((n) => Number.isSafeInteger(n))) throw new TypeError('upgradeBody: the cost items must be a non-empty list of whole numbers (they come from get_overall_marketing_upgrade_ad)');
    return { UpdateRoi2Infos: [{ ID: id, value, AdlabScene: 1, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [...items].sort((a, b) => a - b) }] };
}

/** The reverse dialog's request body (切换为全域投放): the typed 净成交 ROI goal, scene 0, no cost items. */
export function downgradeBody({ id, value }) {
    checkGoal('downgradeBody', id, value);
    return { UpdateRoi2Infos: [{ ID: id, value, AdlabScene: 0, DeepExternalAction: OVERALL_DEEP_EXTERNAL_ACTION, OverallROICostItems: [] }] };
}

/** The scene as the write base compares it: 'uni', 'overall', or a sentence that says why the plan is placed in neither table (never equal to either word). */
export function sceneText(state) {
    if (state.scene === 'uni' || state.scene === 'overall') return state.scene;
    if (typeof state.sceneProblem === 'string') return `(no scene: ${state.sceneProblem})`;
    return state.adlabScene === null || state.adlabScene === undefined ? '(no scene: the detail carries no adlabScene)' : `(no scene: adlabScene ${state.adlabScene} is neither 0 nor 1)`;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the read of the upgrade dialog

const optionalInt = (obj, field, what, entry) => {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (!Number.isSafeInteger(v)) throw mismatch(what, `${entry} "${field}" is ${kind(v)}, not a whole number`);
    return v;
};
const optionalBool = (obj, field, what, entry) => {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw mismatch(what, `${entry} "${field}" is ${kind(v)}, not true/false`);
    return v;
};

/**
 * The answer of get_overall_marketing_upgrade_ad for plan `id`, checked against the contract above: { found (the map has an entry for the plan), mapEntries, otherEntries, items (the entry's
 * cost items, an ascending copy — null when the entry has none), marGoal, smartBidType, isUniPromShop, isUniPromShopMultiAweme (null for what the entry leaves out) }. An answer of another shape is
 * SCHEMA_MISMATCH: a map that is not an object, an entry that is not, items that are not whole numbers, a flag that is not true/false, an entry that says it is about another plan.
 */
export function upgradeInfoFrom(json, id, what) {
    const data = objectField(json, 'data', what);
    const map = data.overallMarketingUpgradeAdMap;
    if (!isObject(map)) throw mismatch(what, `"overallMarketingUpgradeAdMap" is ${kind(map)}, not an object`);
    const keys = Object.keys(map);
    const found = Object.hasOwn(map, id);
    const out = { found, mapEntries: keys.length, otherEntries: keys.filter((k) => k !== id).length, items: null, marGoal: null, smartBidType: null, isUniPromShop: null, isUniPromShopMultiAweme: null };
    if (!found) return out;
    const entry = map[id];
    const at = `the entry of plan ${id}`;
    if (!isObject(entry)) throw mismatch(what, `${at} is ${kind(entry)}, not an object`);
    if (entry.adId !== undefined && entry.adId !== null && String(entry.adId) !== id) throw mismatch(what, `${at} says it is about another plan (adId ${JSON.stringify(String(entry.adId).slice(0, 40))})`);
    const raw = entry.overallRoiCostItems;
    if (raw !== undefined && raw !== null) {
        if (!Array.isArray(raw)) throw mismatch(what, `${at} "overallRoiCostItems" is ${kind(raw)}, not a list`);
        if (!raw.every((n) => Number.isSafeInteger(n))) throw mismatch(what, `${at} "overallRoiCostItems" holds a value that is not a whole number`);
        out.items = [...raw].sort((a, b) => a - b);
    }
    out.marGoal = optionalInt(entry, 'marGoal', what, at);
    out.smartBidType = optionalInt(entry, 'smartBidType', what, at);
    out.isUniPromShop = optionalBool(entry, 'isUniPromShop', what, at);
    out.isUniPromShopMultiAweme = optionalBool(entry, 'isUniPromShopMultiAweme', what, at);
    return out;
}

/** Ask the platform what the page's 升级乘方 dialog asks (one GET): the upgrade info of plan `id`. `marGoal` is the plan's own, as the page sends it. */
export async function readUpgradeInfo(t, account, id, marGoal) {
    const site = SITES.qianchuan;
    const what = `升级乘方信息 get_overall_marketing_upgrade_ad ${id}`;
    return upgradeInfoFrom(await readJson(t, site, accountGet(site, account, UPGRADE_INFO_PATH, { MarGoal: String(marGoal), AdID: id }), { what }), id, what);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the plan state

/** The account of a creative as text: a non-empty string, or a whole number (as its digits); anything else names none. */
const uidText = (v) => (typeof v === 'string' && v !== '' ? v : Number.isSafeInteger(v) ? String(v) : null);

/**
 * The page's rule for the 抖音号 of a plan, from its `createMultiProductsCreative` (see the header): { decidable, count, elements }. `count` is the number of DISTINCT accounts and is
 * given only when the rule can be applied — the list is not empty and EVERY creative names its account (a creative that names none could be any account: the spread is then unknown, not one).
 */
export function awemeSpreadOf(creatives) {
    if (!Array.isArray(creatives)) return { decidable: false, count: 0, elements: 0 };
    const accounts = new Set();
    let decidable = creatives.length > 0;
    for (const creative of creatives) {
        const uid = isObject(creative) ? uidText(creative.awemeUid) : null;
        if (uid === null) decidable = false;
        else accounts.add(uid);
    }
    return { decidable, count: decidable ? accounts.size : 0, elements: creatives.length };
}

const digitsOrNull = (v) => {
    if (typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(Number(v))) return v.replace(/^0+(?=\d)/, '');
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
    return null;
};
const idOrNull = (v) => (typeof v === 'string' && /^\d+$/.test(v) ? v : null);

/**
 * One plan for the conversion commands, from an ad-detail-plus answer: plan-edit-common's edit state (plan-state's, with the platform's edit lock) and
 * { scheduleType, startSeconds, endSeconds (null when the detail lacks them: they are compared before and after, not required), brother (null, or { adlabScene, adId }), anchorForbid (null, or
 * the platform's reason text, masked), shopPlan, multiFlag (the page's M and U), awemeSpread }.
 */
export function convertStateFrom(json, id, what) {
    const state = editStateFrom(json, id, what, []);
    const info = json.data.adDetailInfo;
    const twin = info.roi2BrotherAdInfo;
    if (twin !== undefined && twin !== null && !isObject(twin)) throw mismatch(what, `"roi2BrotherAdInfo" is ${kind(twin)}, not an object`);
    let anchorForbid = null;
    if (Array.isArray(info.adLimits)) {
        const limit = info.adLimits.find((l) => isObject(l) && l.adLimitType === ANCHOR_FORBID);
        if (limit !== undefined) anchorForbid = typeof limit.reason === 'string' ? safeText(limit.reason, [id]) : '';
    }
    return {
        ...state,
        scheduleType: Number.isSafeInteger(info.scheduleType) ? info.scheduleType : null,
        startSeconds: digitsOrNull(info.startTime),
        endSeconds: digitsOrNull(info.endTime),
        brother: twin === undefined || twin === null ? null : { adlabScene: Number.isSafeInteger(twin.adlabScene) ? twin.adlabScene : null, adId: idOrNull(twin.adId) },
        anchorForbid,
        shopPlan: Boolean(info.uniPromShopId),
        multiFlag: Boolean(info.isMultiAwemeUid),
        awemeSpread: awemeSpreadOf(info.createMultiProductsCreative),
    };
}

/** Ask the platform for plan `id` and read it for the conversion commands (one GET: the request campaign-detail sends). */
export async function readConvertState(t, account, id) {
    const site = SITES.qianchuan;
    const what = `计划 ${id} 的状态`;
    return convertStateFrom(await readJson(t, site, accountGet(site, account, PLAN_DETAIL_PATH, { adid: id }), { what }), id, what);
}

/**
 * The second read for the rule above (one GET: the edit form's detail, edit-form-detail.mjs): the spread of the accounts in `adDetailInfo.createMultiProductsCreative`. Only what the rule
 * needs is read, leniently — this answer's shape for a 乘方 plan is not the one the edit-form reader was built on. The answer must be about the plan asked for.
 */
export async function readAdDetailSpread(t, account, id) {
    const site = SITES.qianchuan;
    const what = `编辑表单 adDetail ${id}`;
    const info = objectField(objectField(await readJson(t, site, accountGet(site, account, ADDETAIL_PATH, adDetailQuery(id)), { what }), 'data', what), 'adDetailInfo', what);
    if (String(info.id) !== id) throw mismatch(what, `adDetailInfo.id is ${JSON.stringify(info.id ?? null)}, not the plan asked for (${id})`);
    const list = info.createMultiProductsCreative;
    if (list !== undefined && list !== null && !Array.isArray(list)) throw mismatch(what, `"createMultiProductsCreative" is ${kind(list)}, not a list`);
    return awemeSpreadOf(list);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// what stops either direction, and the answer

/**
 * Why a permission flag that the detail does not STATE stops the page's button: the page reads it as `!get(detail, '…editable')` (Vue AdDetailTabs~5 `er` @13102 / `el` @12500, React qc-pmc 601 `as` / `an`
 * @71450), so a flag that is absent, null or an object without a true/false disables the button as a false one does. `flag` names the flag (`operation.editOperation.editable`), `because` is the platform's
 * words if it said any (masked already), `button` what is disabled and `action` how ('disables' | 'greys'), `place` where in the page code.
 */
export function unstatedLockReason(flag, because, button, action, place) {
    return `the plan's detail does not state ${flag} (it is absent or carries no true/false${because ? `; the platform says: ${because}` : ''}): the page ${action} the ${button} button unless it reads true (${place}), `
        + 'so this tool sends no request the page never builds';
}

/**
 * The platform's own locks on editing the plan, as block reasons (empty: none): `operation.editOperation.editable` false — or not stated: the page reads the flag as `!get(…editable)`, so a detail that
 * does not state it disables the button too — and an AnchorForbid limit: the two things the page's header button is disabled by (the upgrade's `ef` AdDetailTabs~5 @14524, the reverse's `as` RPM 601 @71800).
 * `verb` names what the button does, `place` where in the page code.
 */
export function editLockReasons(state, verb, place) {
    const reasons = [];
    if (state.flags.edit.allowed === false) {
        reasons.push(`the platform locks editing this plan (operation.editOperation.editable false${state.flags.edit.because ? `: ${state.flags.edit.because}` : ', no reason given'}): the page disables the ${verb} button for such a plan (${place}), `
            + 'so this tool sends no request the page never builds');
    } else if (state.flags.edit.allowed !== true) {
        reasons.push(unstatedLockReason('operation.editOperation.editable', state.flags.edit.because, verb, 'disables', place));
    }
    if (state.anchorForbid !== null) {
        reasons.push(`the plan carries an AnchorForbid limit (adLimits${state.anchorForbid ? `: ${state.anchorForbid}` : ''}): the page disables the ${verb} button for such a plan (${place}; PMC index~144.5409ecb1.js \`CaT\` @14966), `
            + 'so this tool sends no request the page never builds');
    }
    return reasons;
}

/**
 * The answer of a conversion: parseOperationAnswer (results[].flag / object.objectId, the base's attribution) plus the page's own rule — success is results[0].flag === true, so no results
 * list, or a list of any other length than the one plan's, is an anomaly (nothing is acknowledged; the read-back decides).
 */
export function parseConvertAnswer(data, options) {
    const parsed = parseOperationAnswer(data, options);
    const results = data?.results;
    const extra = [];
    if (!Array.isArray(results) || results.length === 0) extra.push('the answer carries no results list: the page reads success only from results[0].flag === true (and shows 升级失败 otherwise)');
    else if (results.length !== 1) extra.push(`the answer lists ${results.length} results for a one-plan request; the page reads results[0] only`);
    if (extra.length === 0) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, ...extra], trustworthy: false };
}
