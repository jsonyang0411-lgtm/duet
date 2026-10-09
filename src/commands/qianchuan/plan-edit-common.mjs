// What the 千川 plan-EDIT write commands share (plan-edit-schedule, plan-edit-hours, plan-edit-aigc): the read of one plan for them (the
// detail request `qianchuan campaign-detail` sends, plus the schedule, daily-hours and AIGC fields those commands compare), the
// platform's own permission flags of a plan, and how the answers of the three endpoints are read. Not a command: it exports no `run`.
//
// WHAT THESE COMMANDS ARE. The 全域推广 plan table (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-30) edits a
// plan beyond budget / ROI / name / switch in only three places that have a request of their own — each is copied here, and nothing else is:
//   1. 修改投放时间 (the batch bar's "更多" menu of the 推商品 table's 商品自选 tab, smartBidType CUSTOM only — index~39.697ffb4c.js @69793: the branch of the batch-bar builder `eQ`
//      that the 全店托管 tab does not take (for `isUniPromShopTab` it returns the shop bar `ej` @68330, which has no 修改投放时间) — which opens the generic batch-edit-date dialog,
//      index~92.4161b3de.js @33903, filled by the `schedule` component, index~22.46419a59.js @50848):
//      POST /ad/api/pmc/v1/batch_update_schedule_type  { forceAsync, adsData: [{ adId, schedule: { scheduleType, endTime } }] }
//   2. 每日投放时长 (the row editor of a 推直播间 放量 plan, index~37.c33bfa16.js @7875 / @6920; shown only for marGoal 推直播间 && smartBidType 放量,
//      @9522): POST /ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds  { adsData: [{ adId, dailyDeliverySeconds }] }
//   3. 开启AIGC动态创意 (a suggestion card — "建议N" — of the 推直播间 banner, index~38 @43669, and of the 推商品 全店托管 banner, index~39 @49083: the only two call sites of the
//      confirm wrapper `aB`, index~160 @39945, in the bundle store; NOT a row action of the table): POST /ad/api/creation/uni-prom/batch-update-aigc-creative-status
//      { UpdateAigcCreativeInfos: [{ ID, EnableAigcCreative: true }] } — ID is the plan's own id only for a 控成本 plan: the shop banner's `L = (e, t) => e.SmartBidType === CUSTOM ? e.ID : t`
//      (@48342, called @49099 as `aB(L(c, c.AvailableBrotherAdID))`) hands the id of the BROTHER plan over for any other plan, and the live banner's request is made for 控成本 only.
// Everything else the page lets an operator change on an existing plan (products, materials/creatives, the aweme account, QCPX, the start date,
// the whole edit form) goes through ONE other request, POST /ad/api/creation/v1/ad/update, that the page's edit mode (`?type=edit`, uni-creation
// index~104 @10963) builds from every field of its form: no command here builds it (docs: the handoff of qc-edit, evidence requests).
//
// THE REQUEST LAYER is the plan table's (plan-common.mjs): the account rides in the QUERY (aavid, gfversion), the body has none, the page
// SDK adds a_bogus / verifyFp / fp, and the request layer signs the JSON text (qc-date / qc-key / qc-auth: buildPlanWrite). All three
// endpoints are called through the same request function (`ZP`, module 273641) as the budget / ROI / switch calls.
//
// THE READ is the detail request of plan-state.mjs (GET ad-detail-plus, captured 2026-09-28: 3 requests, one plan each time). THAT ONE PLAN is listed by the page in its
// 全店托管 view (create-shop-reads.mjs documents the capture as a shop plan of the 全域 generation): no detail of a 推直播间 plan was captured, and none of a 商品自选 plan is in the capture store (Codex's real
// create of 2026-09-30 read one back; its raw answer is outside it), so "in every capture" below means those three reads of that one plan. Fields read here beyond plan-state: scheduleType (integer in every capture; FROMTIME 1,
// STARTEND 2 — the schedule dialog's two choices and Codex's verified create request agree), startTime / endTime (strings of Unix seconds in every capture),
// deliverySeconds (a string of digits, "0" in every capture; the page's own reading: a non-zero value is a FIXED daily duration that blocks the schedule editor, index~141
// @59671 `l8` — a different quantity from the daily hours, see below), authorPureBlockHitGray (a boolean in every capture), autoManageCmd.enableAigcCreative (a boolean in
// every capture) and the platform's permission flags operation.{editOperation.editable, dailyDeliverySecondsOperation.editable, aigcCreativeEditOperation.editable,
// copyOperation.copyable, bidEditOperation.editable} (a boolean each, with a `msg`, in every capture). A field that every capture has is REQUIRED when a command needs
// it (SCHEMA_MISMATCH, never a null); a missing permission flag is unknown, not a lock. THE DAILY HOURS are read from `dailyDeliverySeconds` ONLY (optional): it is the
// field the plan edit form reads (`adDetailInfo.dailyDeliverySeconds`, uni-creation index~104.a7ab25ba.js @3928 — the `adDetail` endpoint's answer, not this read's) and the
// one the row editor reads from the LIST row; the captured detail has NO such key while the captured list row has `dailyDeliverySeconds` and `deliverySeconds` as two
// keys ("0" each). `deliverySeconds` is never taken for the hours: when `dailyDeliverySeconds` is absent the hours are UNKNOWN (null). `aigcCreativeEditOperation` is
// not referenced anywhere in the page's front-end code (0 of 482 bundle files): it is platform data, not a gate the page consults.
//
// Not seen: any answer of the three write endpoints (only the page's reading of them is known), a 推直播间 plan's detail (so whether `ad-detail-plus` carries
// `dailyDeliverySeconds` for such a plan is not known, and a detail without it leaves the hours unknown), a plan whose scheduleType is not 1 or 2, an asynchronous
// answer of any of them, the HTTP form.

import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { parseWriteResponse, safeText } from '../../write-plan.mjs';
import { planDetail } from './campaign-detail.mjs';
import { accountGet, mismatch } from './common.mjs';
import { PLAN_DETAIL_PATH, planStateFrom } from './plan-state.mjs';

export const SCHEDULE_PATH = '/ad/api/pmc/v1/batch_update_schedule_type';
export const HOURS_PATH = '/ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds';
export const AIGC_PATH = '/ad/api/creation/uni-prom/batch-update-aigc-creative-status';

/** The page's schedule types the dialog sends (`Ixo`: FROMTIME 1 = 长期投放, STARTEND 2 = 具体日期); 3 DAYS and 4 WEEKLY exist in the enum and the dialog never sends them. */
export const SCHEDULE_TYPE = Object.freeze({ FROMTIME: 1, STARTEND: 2 });
/** The page's AdDeliveryType.Frozen (DELIVERY_TYPES of common.mjs): the schedule dialog filters plans that read Frozen or Deleted out. */
export const DELIVERY_FROZEN = 51;
/** The page's ExternalAction.LiveROIAction (uni-pmc index~142 @56259): 整体支付ROI. */
export const DEEP_LIVE_ROI = 326;
/** smartBidType of a 控成本 plan (`lO2.CUSTOM`) and of a 放量 plan (`lO2.NO_BID`). */
export const BID_CUSTOM = 0;
export const BID_NO_BID = 7;
/** The page's budget-mode view of a 7-day-cycle budget plan (`DeliveryPackage7Day`, plan-budget MODE_VIEW_NAMES). */
export const VIEW_7DAY = 1001;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A detail field that carries Unix seconds or a duration: a string of digits (the captures) or a safe whole number; anything else is SCHEMA_MISMATCH. */
function digitsField(info, field, what, { required }) {
    const v = info[field];
    if (v === undefined || v === null) {
        if (required) throw mismatch(what, `"${field}" is missing or null, not a string of digits`);
        return null;
    }
    if (typeof v === 'string' && /^\d+$/.test(v) && Number.isSafeInteger(Number(v))) return v.replace(/^0+(?=\d)/, '');
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
    throw mismatch(what, `"${field}" is ${typeof v === 'string' ? JSON.stringify(v.slice(0, 40)) : typeof v}, not a string of digits`);
}

/** The platform's permission flag `op` ({ allowed, reason } from operationsOf): a lock only when the flag reads exactly false; anything else is unknown. */
function flagOf(operations, name, id) {
    const op = operations === null || operations === undefined || !Object.hasOwn(operations, name) ? null : operations[name];
    if (op === null) return { allowed: null, because: null };
    return { allowed: op.allowed, because: typeof op.reason === 'string' ? safeText(op.reason, [id]) : null };
}

/**
 * One plan for the edit commands, from an ad-detail-plus answer: everything plan-state.mjs `planStateFrom` reads, and — for the fields `want` names
 * ('schedule', 'hours', 'aigc') — the fields those commands compare, checked against the shapes seen.
 * @returns {object} planStateFrom's state plus { scheduleType, startSeconds, endSeconds, deliverySeconds (the page's fixed duration, 'schedule' only), dailySeconds (the
 *   daily hours in seconds from `dailyDeliverySeconds` only, null when the detail has none), dailySecondsFrom ('dailyDeliverySeconds' or null),
 *   authorPureBlockHitGray, enableAigcCreative, flags: { edit, hours, aigc, copy, bid } } (a field nobody asked for is left out)
 */
export function editStateFrom(json, id, what, want = []) {
    const base = planStateFrom(json, id, what);
    const { operations } = planDetail(json, id, what);
    const info = json.data.adDetailInfo;
    const state = {
        ...base,
        flags: {
            edit: flagOf(operations, 'editOperation', id), hours: flagOf(operations, 'dailyDeliverySecondsOperation', id), aigc: flagOf(operations, 'aigcCreativeEditOperation', id),
            copy: flagOf(operations, 'copyOperation', id), bid: flagOf(operations, 'bidEditOperation', id),
        },
    };
    if (want.includes('schedule')) {
        if (!Number.isSafeInteger(info.scheduleType)) throw mismatch(what, `"scheduleType" is ${info.scheduleType === undefined || info.scheduleType === null ? 'missing or null' : typeof info.scheduleType}, not an integer`);
        state.scheduleType = info.scheduleType;
        state.startSeconds = digitsField(info, 'startTime', what, { required: true });
        state.endSeconds = digitsField(info, 'endTime', what, { required: true });
        state.deliverySeconds = digitsField(info, 'deliverySeconds', what, { required: false });
        const gray = info.authorPureBlockHitGray;
        if (gray !== undefined && gray !== null && typeof gray !== 'boolean') throw mismatch(what, '"authorPureBlockHitGray" is not true/false');
        state.authorPureBlockHitGray = gray ?? null;
    }
    if (want.includes('hours')) {
        // The daily hours are `dailyDeliverySeconds` and nothing else: the row editor reads it from the list row, the edit form from `adDetailInfo.dailyDeliverySeconds`.
        // The detail's `deliverySeconds` is another quantity (the page's FIXED duration, which blocks the schedule editor) and is NEVER taken for the hours: without
        // `dailyDeliverySeconds` the hours are unknown (null) — the captured detail has no such key.
        const daily = digitsField(info, 'dailyDeliverySeconds', what, { required: false });
        state.dailySeconds = daily;
        state.dailySecondsFrom = daily !== null ? 'dailyDeliverySeconds' : null;
    }
    if (want.includes('aigc')) {
        const auto = info.autoManageCmd;
        const on = isObject(auto) ? auto.enableAigcCreative : undefined;
        if (typeof on !== 'boolean') throw mismatch(what, `"autoManageCmd.enableAigcCreative" is ${on === undefined || on === null ? 'missing or null' : typeof on}, not true/false`);
        state.enableAigcCreative = on;
    }
    return state;
}

/** Ask the platform for plan `id` and read it for the edit commands (one GET; the request is campaign-detail's). */
export async function readEditState(t, account, id, want = []) {
    const site = SITES.qianchuan;
    const what = `计划 ${id} 的状态`;
    const json = await readJson(t, site, accountGet(site, account, PLAN_DETAIL_PATH, { adid: id }), { what });
    return editStateFrom(json, id, what, want);
}

/** Why the platform's own permission flag stops a write to this plan, or null: only a flag that reads exactly false does (the reason is the platform's text). */
export function flagLock(flag, what) {
    if (flag.allowed !== false) return null;
    return `the platform says ${what} is not allowed for this plan (its permission flag reads false${flag.because ? `: ${flag.because}` : ', no reason given'})`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The answers

/**
 * Rows read from an answer's `results` list in the structure runWritePlan attributes from. `rows` are { id, ok: true | false, msg }. An answer without
 * a results list acknowledges nobody (the read-back decides); anomalies (a row that is not an object, a flag or status nobody knows, an isAsync that is
 * not true / false) leave every target INDETERMINATE rather than accepted, exactly as parseOperationAnswer does for the operation endpoint.
 */
function attribute({ rows, resultsPresent, anomalies, options }) {
    const list = [];
    const errorDetails = [];
    for (const r of rows) {
        if (r.ok === true) list.push({ id: r.id });
        else errorDetails.push({ id: r.id, msg: r.msg });
    }
    const parsed = parseWriteResponse({ ...(resultsPresent ? { list } : {}), errorCount: errorDetails.length, errorDetails }, { ...options, idKind: 'id' });
    if (anomalies.length === 0) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, ...anomalies], trustworthy: false };
}

const words = (row) => (isObject(row.error) && typeof row.error.errorMessage === 'string' && row.error.errorMessage.trim() !== '' ? row.error.errorMessage : undefined);
const hasError = (row) => row.error !== undefined && row.error !== null && row.error !== false;

/**
 * The plan a result row names, as the row gives it (a string or a number: the base attributes it and refuses a number it cannot read exactly), or undefined when it names
 * none: `objId` (the schedule dialog's rows), `ID` (the name the AIGC request gives it) or `object.objectId` (the operation endpoint's rows). The page reads the one row of
 * the hours / AIGC answers without an id, so a row that names none is the one plan's — but a row that names ANOTHER plan is not, and is handed over as that plan's id.
 */
function rowIdOf(row) {
    for (const v of [row.objId, row.ID, isObject(row.object) ? row.object.objectId : undefined]) if (v !== undefined && v !== null) return v;
    return undefined;
}

/**
 * The answer of batch_update_schedule_type as the schedule dialog reads it (index~22 @52781: `i.results` filtered by `2 !== e.status`, each failure's id in
 * `objId`, its words in `error.errorMessage`; `i.isAsync`, `i.taskId`): status 2 is a plan done, status 3 a plan that failed (the daily-hours editor's reading of
 * the same kind of row, index~37 @6920) and any other status counts only when it carries the platform's words.
 */
export function parseScheduleAnswer(data, options) {
    const { results, isAsync } = data ?? {};
    const anomalies = [];
    const rows = [];
    const resultsPresent = Array.isArray(results);
    if (results !== undefined && results !== null && !resultsPresent) anomalies.push('the answer\'s results is present but is not a list');
    for (const row of resultsPresent ? results : []) {
        if (!isObject(row)) { anomalies.push('the answer\'s results contain a row that is not an object'); continue; }
        if (row.status === 2) {
            if (hasError(row)) anomalies.push('a result row says status 2 (done) and also carries an error');
            rows.push({ id: row.objId, ok: true });
        } else if (row.status === 3 || words(row) !== undefined) {
            rows.push({ id: row.objId, ok: false, msg: words(row) });
        } else {
            anomalies.push('a result row whose status is neither 2 nor 3 and carries no words');
        }
    }
    if (isAsync !== undefined && isAsync !== null && typeof isAsync !== 'boolean') anomalies.push('the answer\'s isAsync is present but is not true or false');
    return attribute({ rows, resultsPresent, anomalies, options });
}

/**
 * The answer of batchUpdateAdDailyDeliverySeconds as the row editor reads it (index~37 @6920): `data.results[0]`, success when `status === 2` and no error, failure
 * when `status === 3` (its words in `error.errorMessage`). The request names ONE plan and the page reads the first row as that plan's, so a row without an id is
 * attributed to it — a row that names ANOTHER plan is not (it acknowledges nobody, and the base says so: rowIdOf); a list of any other length is an anomaly (nothing is called accepted).
 */
export function parseHoursAnswer(data, options) {
    const { results } = data ?? {};
    const anomalies = [];
    const rows = [];
    const resultsPresent = Array.isArray(results);
    const sole = options.expectedIds.length === 1 ? String(options.expectedIds[0]) : null;
    if (results !== undefined && results !== null && !resultsPresent) anomalies.push('the answer\'s results is present but is not a list');
    if (resultsPresent && sole === null) anomalies.push('the request named several plans; this reading is only for one');
    if (resultsPresent && results.length !== 1) anomalies.push(`one plan was sent, but the answer lists ${results.length} results`);
    if (resultsPresent && results.length === 1 && sole !== null) {
        const row = results[0];
        if (!isObject(row)) anomalies.push('the answer\'s only result is not an object');
        else if (row.status === 2 && !hasError(row)) rows.push({ id: rowIdOf(row) ?? sole, ok: true });
        else if (row.status === 2) anomalies.push('the result says status 2 (done) and also carries an error');
        else if (row.status === 3) rows.push({ id: rowIdOf(row) ?? sole, ok: false, msg: words(row) });
        else anomalies.push('the result\'s status is neither 2 nor 3');
    }
    return attribute({ rows, resultsPresent: resultsPresent && rows.length > 0, anomalies, options });
}

/**
 * The answer of batch-update-aigc-creative-status as the action card reads it (index~160 @39945): `results[0]`, `flag` true is done, `flag` false with an `error`
 * carries the platform's words. One plan per request, the first row is that plan's — unless it names ANOTHER plan (rowIdOf): then it acknowledges nobody.
 */
export function parseAigcAnswer(data, options) {
    const { results } = data ?? {};
    const anomalies = [];
    const rows = [];
    const resultsPresent = Array.isArray(results);
    const sole = options.expectedIds.length === 1 ? String(options.expectedIds[0]) : null;
    if (results !== undefined && results !== null && !resultsPresent) anomalies.push('the answer\'s results is present but is not a list');
    if (resultsPresent && sole === null) anomalies.push('the request named several plans; this reading is only for one');
    if (resultsPresent && results.length !== 1) anomalies.push(`one plan was sent, but the answer lists ${results.length} results`);
    if (resultsPresent && results.length === 1 && sole !== null) {
        const row = results[0];
        if (!isObject(row)) anomalies.push('the answer\'s only result is not an object');
        else if (row.flag === true) {
            if (hasError(row)) anomalies.push('the result says flag true and also carries an error');
            rows.push({ id: rowIdOf(row) ?? sole, ok: true });
        } else if (row.flag === false) rows.push({ id: rowIdOf(row) ?? sole, ok: false, msg: words(row) });
        else anomalies.push('the result\'s flag is neither true nor false');
    }
    return attribute({ rows, resultsPresent: resultsPresent && rows.length > 0, anomalies, options });
}

/** What a run's `answer` field says about the platform's own asynchronous flags (never more than a boolean / a digit string). */
export function answerFlags(answered) {
    if (answered === null || answered === undefined) return null;
    return {
        isAsync: typeof answered.isAsync === 'boolean' ? answered.isAsync : null,
        taskId: (typeof answered.taskId === 'string' && /^\d+$/.test(answered.taskId)) || Number.isSafeInteger(answered.taskId) ? String(answered.taskId) : null,
        results: Array.isArray(answered.results) ? answered.results.length : null,
    };
}

/** The availability paragraph of the help of a plan-edit command that has never been executed for real, so no real test is claimed (plan-edit-hours; plan-edit-schedule and plan-edit-aigc were run and have paragraphs of their own). */
export const editAvailability = (evidence) => `Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform that answers only in the shapes
the page's code shows. Never executed against the real platform: no real run of it has been authorized or made, and no request of it has been seen on the wire.
Request-source evidence: the request is ${evidence}; seenOnTheWire refers to a native-UI request capture, not the tool's real execution.
`;

