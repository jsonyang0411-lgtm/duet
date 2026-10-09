// `qianchuan campaign-detail --id <adId>`: one plan's detail (QC-02 plan detail, QC-05 status and lock reasons).
//
// Same request the 全域推广 / 标准推广 pages send when a plan is opened (captured 2026-09-28, 3 requests on 3 pages, the
// same plan each time): GET /ad/api/creation/v1/ad/ad-detail-plus?adid=<plan id>&aavid&gfversion. The page's a_bogus and
// app headers are not sent.
//
// Answer contract (seen 2026-09-28, one 全域推广 · 推商品 plan, 放量投放): { data: { adDetailInfo: { …66 fields… },
// goodsInfos: [product…], roomInfos: [], boundUser: [], orderKeywordInfo, userInfoMap, moduleSequence, configVersion,
// createSceneKey, formatAdDetailInfo: { adBaseInfo | delivery | creative: { title, keyList, items: [{ key, label, value,
// displayValue, … }] } } }, status_code, message }. adDetailInfo.id was the requested id (a string); goodsInfos held one entry
// per product and createMultiProductsCreative one per product too; ids are strings, none above 2^53 travels as a JSON number.
// Checked: `data` and `adDetailInfo` must be objects and adDetailInfo.id must be the plan asked for; goodsInfos, the other
// lists and formatAdDetailInfo, when present, must have their seen types; deliverySeconds, when present, must be a whole
// number of seconds (a digit string was seen) and every operation flag a boolean, an object or null — anything else is
// SCHEMA_MISMATCH, never a null. Enum names are looked up in the tables' own entries only (a code sent as text such as
// "constructor" has no name). A plan the platform does not know: what the
// platform answers for one has NOT been captured. A business error is passed through as PLATFORM_ERROR with its own code
// and words; an answer that says success but carries no plan detail (or another plan's) is SCHEMA_MISMATCH and quotes the
// platform's own status_code and message — never a detail full of nulls, never an empty result.
//
// Projection: `plan` has the columns of the list rows (uni-campaigns: status, budget with budgetYuan, times, products), so a
// plan reads the same in both — including its SCENE: `plan.adlabScene` (the platform's number) and `plan.scene` ('uni' for a 全域 plan, 'overall' for a 商品乘方 plan, null when the detail says
// none), read by the page's own kind test (common.mjs sceneOf: adlabScene, else autoManageCmd.adlabScene …). A 乘方 plan's detail was read live once (2026-10-09, 推商品 控成本): its
// autoManageCmd.adlabScene was 1 and its overallRoiCostItems were not empty (a 全域 plan's: 0 and empty); `detail` adds what only the detail has; `operations` is what the platform says may be done to
// the plan (each flag with the platform's reason when it is false); `display` is the page's own labelled items
// (formatAdDetailInfo), the platform's words for the codes; hints / limits / overallRoiCostItems are the platform's lists
// (only empty ones were seen, so their rows are passed through unread).
//
// Units and codes:
//   - budget is 1/100000 yuan (a plan's 日预算 on the page, "每日<n>元", was n × 100000 in this capture and on 2026-09-28
//     in the list; budgetYuan is that division).
//   - Names come from the 千川 front end's own enums, read from the captured bundles (2026-09-28): marGoal (Unknown 0,
//     VideoPromGoods 1, LivePromGoods 2, BrandExposure 3, All 10), promWay, scheduleType (FROMTIME 1 … WEEKLY 4), pricingType
//     (CPM 1 … OCPM 9 …), smartBidType (CUSTOM 0 … NO_BID 7 …), budgetMode, flowControlMode, qcpxMode, deliveryRange,
//     adCostProtectStatus, labAdType. The captured page text agrees where it can be compared: marGoal 1 = 推商品, scheduleType
//     1 = 从今天起长期投放, pricingType 9 = OCPM, smartBidType 7 = 放量投放, budgetMode 0 = 每日, qcpxMode 2 = 启用. The other
//     codes (promWay, flowControlMode, deliveryRange, adCostProtectStatus, labAdType) have their front-end names only. A code
//     with no name stays its number with name null; creativeType and deepBidType are left as codes (their enums are ambiguous).
//   - status is planStatus() of common.mjs. The detail carries roi2EffectiveDelivery itself, so the diagnosis tag needs no
//     list-optional here. frozenReasonType is not in the detail (null).
//   - endTime came as a date in the 2030s together with scheduleType 1 (从今天起长期投放): a far-future end, not a real end
//     date — reported as the time it is.
//
// Not seen: a 标准推广 or 推直播间 plan's detail (roomInfos, keyword lists), a 控成本 plan's ROI goal (ecpRoi2Goal is read from the
// detail when there, null otherwise — the 放量 plan had none), a plan with an operation locked by review or freezing, non-empty
// adDeliveryHints / adLimits / overallRoiCostItems, and the answer for an unknown plan id.

import { usageError } from '../../errors.mjs';
import { objectField, readJson, rowsField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, BUDGET_MODES, accountGet, checkAccountOption, enumName, mismatch, planRow, qianchuanContext,
} from './common.mjs';

const PATH = '/ad/api/creation/v1/ad/ad-detail-plus';

// The front end's enums (captured bundles, 2026-09-28).
export const MAR_GOALS = Object.freeze({ 0: 'Unknown', 1: 'VideoPromGoods', 2: 'LivePromGoods', 3: 'BrandExposure', 10: 'All' });
export const PROM_WAYS = Object.freeze({ 0: 'Unknown', 1: 'Simple', 2: 'Standard', 3: 'ScenePlantGrass', 4: 'SceneProductPreHeat', 5: 'SceneLiveHeat', 6: 'NewCustomerTransformation' });
export const SCHEDULE_TYPES = Object.freeze({ 1: 'FROMTIME', 2: 'STARTEND', 3: 'DAYS', 4: 'WEEKLY' });
export const PRICING_TYPES = Object.freeze({ 1: 'CPM', 2: 'CPC', 3: 'CPT', 4: 'NOC', 5: 'FREE', 6: 'GD', 7: 'CPA', 8: 'CPSD', 9: 'OCPM', 10: 'CPV', 11: 'ECPC' });
export const SMART_BID_TYPES = Object.freeze({
    0: 'CUSTOM', 1: 'BAOSHOU', 2: 'JIJIN', 3: 'MAX_CONVERSION', 5: 'LITE_PACING', 6: 'AWEME_LITE_PACING', 7: 'NO_BID', 8: 'GD_PROMOTE',
    9: 'Target_Cost_Pro', 104: 'GUARANTEED_SHOW', 106: 'MAXCV',
});
export const FLOW_CONTROL_MODES = Object.freeze({ 0: 'ASAP', 1: 'SMOOTH', 2: 'HOURLY', 3: 'BALANCE', 4: 'TWO_PHASE' });
export const QCPX_MODES = Object.freeze({ 0: 'UNSUPPORTTED', 1: 'DISABLED', 2: 'ACTIVATED' });
export const DELIVERY_RANGES = Object.freeze({ 1: 'LOCAL_ONLY', 2: 'UNION_ONLY', 3: 'UNIVERSAL_DELIVERY' });
export const AD_COST_PROTECT_STATUS = Object.freeze({ 0: 'Default', 1: 'Protecting', 2: 'Calculating', 3: 'Done', 4: 'Invalid', 5: 'End' });
export const LAB_AD_TYPES = Object.freeze({ 0: 'NotLabAd', 1: 'ParentLabAd', 2: 'ChildLabAd' });

export const options = {
    ...ACCOUNT_OPTIONS, id: { type: 'string' }, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan campaign-detail — one plan's detail: status, schedule, budget, goal, products, allowed operations (read only)

  --id <adId>          the plan's id (digits; required) — the id the list commands print as "id"
${ACCOUNT_HELP}  --raw                keep the platform's whole answer instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

plan has the same columns as a list row (status.switch / delivery / diagnosis, budget in 1/100000 yuan with budgetYuan, times in
Beijing time, products, and the scene: adlabScene — the platform's number, by the page's own kind test — and scene, uni | overall, null when the
detail says none; a 商品乘方 plan reads overall and is listed by \`uni-campaigns --scene overall\`); detail adds the codes with the front end's names (null where it has none), the goal and delivery
settings; operations says which changes the platform allows for the plan and why not; display is the page's own labelled
items (label, value, text). Unknown plan: the platform's answer for a plan it does not know has not been captured; an answer
without this plan's detail is an error quoting the platform's own words, never an empty plan. The detail is one plan of one
kind (全域 推商品 放量) in the capture; other kinds have not been seen.
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nameOf = enumName; // the table's own entries only: a code sent as text ("constructor") is never a name
const codeOf = (v) => (v === undefined || v === null ? null : v);
const show = (v) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? JSON.stringify(v) : Array.isArray(v) ? 'a list' : 'an object');

/**
 * The operation flags: each { allowed, reason } from the platform's own boolean (editable / copyable / …) and msg. The
 * capture had booleans (1) and objects (15) only: an object without a boolean flag, or a null, is unknown (allowed null);
 * any other type is not a shape seen and is SCHEMA_MISMATCH, not a silent unknown.
 */
const OPERATION_FLAGS = ['editable', 'copyable', 'revivable', 'allowQcpx', 'transferable', 'allowSmartShippingInsurance', 'allowSmartInstallment'];
export function operationsOf(op, what) {
    if (op === undefined || op === null) return null;
    if (!isObject(op)) throw mismatch(what, '"operation" is not an object');
    return Object.fromEntries(Object.entries(op).map(([name, v]) => {
        if (typeof v === 'boolean') return [name, { allowed: v, reason: null }];
        if (isObject(v)) {
            const flag = OPERATION_FLAGS.find((f) => typeof v[f] === 'boolean');
            return [name, { allowed: flag ? v[flag] : null, reason: typeof v.msg === 'string' && v.msg ? v.msg : null }];
        }
        if (v === null) return [name, { allowed: null, reason: null }];
        throw mismatch(what, `operation.${name} is ${show(v)}, not a true/false or an object`);
    }));
}

/**
 * deliverySeconds: seen as a string of digits ("0"); a plain non-negative integer reads the same. Missing or null is null;
 * anything else — text, a fraction, a negative, a count no double holds exactly — is SCHEMA_MISMATCH, never a null or a
 * rounded number.
 */
function secondsOf(info, what) {
    const v = info.deliverySeconds;
    if (v === undefined || v === null) return null;
    const n = typeof v === 'string' ? (/^\d+$/.test(v) ? Number(v) : NaN) : typeof v === 'number' ? v : NaN;
    if (!Number.isSafeInteger(n) || n < 0) throw mismatch(what, `"deliverySeconds" is ${show(v)}, not a whole number of seconds`);
    return n;
}

/** The page's own labelled items (formatAdDetailInfo): the platform's words for the codes. Page widgets without a value are left out. */
export function displayOf(format, what) {
    if (format === undefined || format === null) return null;
    if (!isObject(format)) throw mismatch(what, '"formatAdDetailInfo" is not an object');
    const out = [];
    for (const [section, s] of Object.entries(format)) {
        if (!isObject(s) || !Array.isArray(s.items)) throw mismatch(what, `formatAdDetailInfo.${section} has no items list`);
        for (const item of s.items) {
            if (!isObject(item) || typeof item.key !== 'string') throw mismatch(what, `formatAdDetailInfo.${section} has an item without a key`);
            if (item.displayValue === undefined) continue;
            out.push({ section, key: item.key, label: item.label ?? null, value: item.value ?? null, text: item.displayValue, hidden: typeof item.hide === 'boolean' ? item.hide : null });
        }
    }
    return out;
}

function optionalList(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (!Array.isArray(v)) throw mismatch(what, `"${field}" is ${isObject(v) ? 'an object' : `a ${typeof v}`}, not a list`);
    return v;
}

/** The projection of one ad-detail-plus answer for plan `id`, checked against the contract above. */
export function planDetail(json, id, what) {
    const data = objectField(json, 'data', what);
    const info = data.adDetailInfo;
    if (!isObject(info) || Object.keys(info).length === 0) {
        throw mismatch(what, `the answer carries no plan detail (adDetailInfo is ${info === undefined ? 'missing' : info === null ? 'null' : Array.isArray(info) ? 'a list' : isObject(info) ? 'empty' : `a ${typeof info}`}); `
            + `the platform said status_code ${json.status_code ?? '(none)'}${typeof json.message === 'string' && json.message ? ` — ${json.message}` : ''}`);
    }
    if (String(info.id) !== id) throw mismatch(what, `adDetailInfo.id is ${JSON.stringify(info.id ?? null)}, not the plan asked for (${id})`);
    const goods = data.goodsInfos === undefined || data.goodsInfos === null ? null : rowsField(data, 'goodsInfos', what, { id: 'id' });
    const creatives = optionalList(info, 'createMultiProductsCreative', what);
    const campaign = info.campaignInfo;
    if (campaign !== undefined && campaign !== null && !isObject(campaign)) throw mismatch(what, '"campaignInfo" is not an object');
    const auto = info.autoManageCmd;
    if (auto !== undefined && auto !== null && !isObject(auto)) throw mismatch(what, '"autoManageCmd" is not an object');
    return {
        plan: planRow({ ...info, goods }, info),
        detail: {
            orderId: info.orderId ?? null,
            marGoalName: nameOf(MAR_GOALS, info.marGoal),
            promWay: codeOf(info.promWay), promWayName: nameOf(PROM_WAYS, info.promWay),
            labAdType: codeOf(info.labAdType), labAdTypeName: nameOf(LAB_AD_TYPES, info.labAdType),
            smartBidTypeName: nameOf(SMART_BID_TYPES, info.smartBidType),
            budgetModeName: nameOf(BUDGET_MODES, info.budgetMode), budgetModeView: codeOf(info.budgetModeView),
            scheduleType: codeOf(info.scheduleType), scheduleTypeName: nameOf(SCHEDULE_TYPES, info.scheduleType),
            deliverySeconds: secondsOf(info, what),
            flowControlMode: codeOf(info.flowControlMode), flowControlModeName: nameOf(FLOW_CONTROL_MODES, info.flowControlMode),
            pricingType: codeOf(info.pricingType), pricingTypeName: nameOf(PRICING_TYPES, info.pricingType),
            deepBidType: codeOf(info.deepBidType),
            qcpxMode: codeOf(info.qcpxMode), qcpxModeName: nameOf(QCPX_MODES, info.qcpxMode),
            adCostProtectStatus: codeOf(info.adCostProtectStatus), adCostProtectStatusName: nameOf(AD_COST_PROTECT_STATUS, info.adCostProtectStatus),
            externalActionShowName: info.externalActionShowName ?? null,
            deepExternalAction: codeOf(info.deepExternalAction), deepExternalActionName: info.deepExternalActionName ?? null,
            deliveryRange: codeOf(info.deliveryRange), deliveryRangeName: nameOf(DELIVERY_RANGES, info.deliveryRange),
            smartInventoryType: codeOf(info.smartInventoryType),
            creativeType: codeOf(info.creativeType), creativeCombineType: codeOf(info.creativeCombineType),
            productCreatives: creatives === null ? null : creatives.length,
            campaign: campaign ?? null,
            autoManage: auto ?? null,
            hints: optionalList(info, 'adDeliveryHints', what),
            limits: optionalList(info, 'adLimits', what),
            overallRoiCostItems: optionalList(info, 'overallRoiCostItems', what),
        },
        operations: operationsOf(info.operation, what),
        display: displayOf(data.formatAdDetailInfo, what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required', 'The plan id is the "id" of a row of qianchuan uni-campaigns / campaigns.');
    if (!/^\d+$/.test(opts.id)) throw usageError('--id must be digits');
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = `计划详情 ${opts.id}`;
        const json = await readJson(t, site, accountGet(site, account, PATH, { adid: opts.id }), { what });
        const projected = planDetail(json, opts.id, what);
        return {
            result: {
                site: site.id, command: 'campaign-detail', id: opts.id,
                ...(opts.raw ? { raw: json } : projected),
            },
        };
    } finally {
        t.close();
    }
}
