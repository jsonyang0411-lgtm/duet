// `qianchuan plan-edit-schedule`: change the delivery END DATE of 千川 plans, or make them long-term — the 修改投放时间 dialog of the 全域推广 plan
// table's batch bar (QC-08 delivery time). The request carries no START date and this command sends none: the dialog edits the end only (what the platform did with the start of a plan
// made long-term when it was tried once, 2026-10-08: see START below).
//
// AVAILABILITY (the four levels, kept apart; as of 2026-10-09): (1) registered and previewable — yes; (2) execution path verified OFFLINE against a fake platform that answers only in the shapes the
// page's code reads; (3) real execution authorized — per run only, never standing: the first acceptance run (2026-09-30, docs/VALIDATION.md section 21: objects the run made itself, all removed by it) was agreed
// beforehand, and any other real run needs a new written agreement (the plans, the end date, a way back); (4) really executed and read back — YES, on test plans the tool made itself: in that first run the end
// date of a future-start plan was changed from 2026-10-08 to 2026-10-09, one write, VERIFIED_SUCCESS; on 2026-10-08 (section 33) the end date of another such plan was changed by a day (VERIFIED_SUCCESS) and the
// plan was then made LONG-TERM — CHANGED_WITH_SIDE_EFFECT: the long-term schedule took effect and the platform moved the plan's start date (paused, days away) to the day of the write (see START below).
// Not run for real: a 放量 or 推直播间 plan (refused by this command), several plans in one request, a plan whose switch is on. Request grade B (the page's own code builds it, no native request capture).
//
// THE REQUEST, as the page's own code builds it (bundle store qianchuan, app `qc/uni-pmc`, gfversion 1.0.1.1169, read 2026-09-30; request layer and
// signature: plan-common.mjs / plan-edit-common.mjs):
//   POST /ad/api/pmc/v1/batch_update_schedule_type?aavid&gfversion      Content-Type: application/json
//   body  { forceAsync: <count > 10>, adsData: [{ adId, schedule: { scheduleType, endTime } }, …] }
// Citations. The endpoint: `batchUpdateScheduleTypeOc: ${r.bL}/batch_update_schedule_type` (index~162.7d74bb51.js @71285, bL = "/ad/api/pmc/v1", module
// 864108 @54015), its wrapper `x=async e=>{…ZP(d.batchUpdateScheduleTypeOc,"POST",e); if status_code===0 return t.data…}` (@78650, exported P_ and
// re-exported P_E). The only caller: the `schedule` component (index~22.46419a59.js @50848, module 669977), whose submit `_` builds, for every row,
// `t = editDate.length===0 ? FROMTIME : STARTEND`, `o = { scheduleType: t, …(t===STARTEND ? { endTime: editDate } : {}) }`, `edited = cloneDeep(o)` (module 635680,
// index~83 @10807) and sends `P_E({ forceAsync: rows.length > 10, adsData: rows.map(e => ({ adId: e.id, schedule: { scheduleType: e.edited.scheduleType,
// endTime: dayjs(e.edited.endTime).endOf("day").unix() } })) })` (@52781). endTime is therefore the Unix seconds of 23:59:59 of the chosen date; FOR
// LONG-TERM `edited.endTime` is undefined and dayjs(undefined) is now, so the page sends the end of TODAY with scheduleType FROMTIME (the server is expected to
// ignore it — nothing shows otherwise); this command sends the same. It is opened from the batch bar's "更多 › 修改投放时间" of the 推商品 table's 商品自选 tab, for 控成本 plans only
// (index~39.697ffb4c.js @69792: the batch-bar builder `eQ` @69591 returns the SHOP bar `ej` @68330 — 开启 / 暂停 / 删除 / sp and 转移计划权限, no 修改投放时间 and no budget — when
// `isUniPromShopTab` is true, and only its other branch has the 更多 menu of the smartBidType CUSTOM plans with `schedule`; the 放量 branch has only 转移计划权限; the 推直播间 batch bar,
// module 533937, offers 开启 / 暂停 only). NOT CHECKED: whether a plan is in the 全店托管 tab cannot be read from its detail or its list row (neither carries a flag: the page knows the tab
// itself — the list request's `uniPromShopView` filter, index~39 @73804 / @73880), so this tool cannot keep a 全店托管 plan out: for one the request is not one the page builds, and what the
// platform does with it was not seen (the one captured ad-detail-plus is of a plan the page lists in its 全店托管 view; no captured detail of a 商品自选 plan is in the capture store). The result's
// notes say so whenever a request is described. More than ten plans: the page sets forceAsync and gets a task; a run here takes at most ten.
//
// THE PAGE'S OWN RULES (all of them are read from the page's code and applied here; the platform decides everything else):
//   - the list step filters out plans whose delivery state is Deleted or Frozen and plans of the "整体支付ROI" kind (`g_`: authorPureBlockHitGray not true &&
//     deepExternalAction 326 && smartBidType CUSTOM; index~141.620e630c.js @63139; its text index~22 @51233) — "已为你过滤不支持修改的计划" (index~22 @51106). The filter runs on the
//     LIST ROW (index~22 @51526 `s.value.filter(… && !g_(e))`), and the captured list row has no authorPureBlockHitGray key while the detail has one: this command reads the flag from the
//     DETAIL, so the source of the flag is not verified and a plan the page would filter (a row without the key is filtered whenever its goal is 326) may pass here;
//   - `l8` (index~141 @59671): a plan with a fixed daily duration (deliverySeconds not "0"; text @59746) and a 7-day-cycle budget plan (budgetModeView 1001, `$D`
//     index~161 @18385; text @59780) cannot be edited (`enableModification = !errorMsg`);
//   - validators: the end date must not be before today ("投放结束时间需>=当天", `Nb` index~141 @59034, text @59250) and not on or before the start date ("结束时间不能小于等于开始时间",
//     index~92 @31769 `X`). The page's date picker offers no date before tomorrow (its `disabled-date` is tomorrow, index~22 @50848; the picker disables dates up to it,
//     index~92 @33161): today passes the validator but the picker never sends it — shown as pageRules, not enforced.
// A plan the page would not offer this for (a 放量 or 推直播间 plan, or any other block above; a 乘方 plan only in a run of its own, below) is BLOCKED here: FAILED, nothing sent, the reason in the detail; the
// other plans of the run are written as usual.
// A 乘方 PLAN (adlabScene 1, plan-state.mjs `scene` 'overall') has NO such entry: it lives in the 商品乘方 plan table (uni-pmc index~34.8bde2756.js, component OverallAdList), whose batch bar is
// 开启 / 暂停 / 删除 / 预算 / 修改ROI目标 (plus 开启智能运费险 on a whitelisted account; `e6` @35977 — no 更多 menu, no `schedule`), while `key:"schedule"` occurs in the 全域 table's batch-bar builder `eQ`
// alone (index~39.697ffb4c.js: `eQ` @69591, the key @69793 inside it; the only file of the app with it) and the request's wrapper `batchUpdateScheduleTypeOc` is defined in index~162 and named in no other file. The plan's own edit is another page (/uni-creation/overall-product…, index~144.5409ecb1.js @13786
// `_`), whose form is built by the 乘方 branch below. So the plan table's batch request is never sent for a 乘方 plan: a run that names a 乘方 plan with other plans is a usage error and ONE 乘方 plan alone takes its edit form (below); a plan that already reads the requested end needs no write (NO_CHANGE_NEEDED).
// A 乘方 PLAN ALONE IS NOW CHANGED THROUGH ITS EDIT FORM (built from the saved page code of the multi-抖音号 edit form; run for real on 2026-10-11, docs/VALIDATION.md section 52): the form's schedule field (index~104 @7462, @9258) is the
// one entry the page has for a 乘方 plan's delivery time, so a run that names exactly ONE plan and that plan is a 乘方 plan takes edit-overall-write.mjs's run with the schedule spec below (the end date, or
// long-term; the body is the whole form with only scheduleType / startTime / endTime changed); a run that names a 乘方 plan together with others, or two 乘方 plans, is a USAGE error once the plans' details
// are read and before anything is written (the form edits one plan per run, and one request cannot be the page's own for both). The plan table's batch request below is the 全域 plans' way, untouched.
// A plan whose detail places it NOWHERE — it carries no adlabScene at all, or one that is neither 0 nor 1 — is BLOCKED the same way (plan-state.mjs unplacedReason): this editor exists in the 全域
// table only, and a 全域 plan's detail carries autoManageCmd.adlabScene 0 (seen live, docs/VALIDATION.md section 36). The page itself reads a row without the field as 全域, because the table it is shown
// in decides; a tool that is given a plan ID has no table to ask, so a detail that does not say 0 leaves open that the plan is one this editor was never built for — and nothing is sent on an open question.
//
// THE ANSWER as the page reads it (@52781): data.results[{ status, objId, error: { errorMessage } }], data.taskId ("0": none), data.isAsync. `status 2` is a plan
// done (`filter(e => 2 !== e.status)` are the failures); the daily-hours editor reads `status 3` as a failure; a status that carries the platform's words is a
// failure with them; anything else is an anomaly (nothing is accepted then). No answer of this endpoint has been captured. An isAsync true acknowledges nobody by itself.
//
// STATE and READ-BACK: the detail request `qianchuan campaign-detail` sends (plan-edit-common.mjs readEditState): scheduleType (FROMTIME 1 = long-term, STARTEND 2 =
// the end date, in Beijing time, of endTime), startTime, the fields a schedule change must not disturb (name, budget, budget mode and view, bid type, ROI goal, the
// switch, the start) and the delivery state (expected to move). A plan whose scheduleType is neither 1 nor 2 is BLOCKED (the dialog only ever writes those two), so is a
// plan that reads as deleted. A block that says the value cannot be COMPARED (deleted, unknown type) wins over "already at the requested value"; the write-only blocks
// matter only when a write would be sent. Units: dates are Beijing-time calendar days. Not seen: the answer, a plan of another schedule type, the HTTP form, what the
// platform stores as endTime after the write (compared by its Beijing date), the get_custom_ad_info answer the page's list step also reads (its own error texts are
// covered by the rules above; the platform's words come back in the answer).
//
// START. The request carries no start date and this command sends none (the dialog's start column is read-only). What the platform does with the START of a plan that is made
// long-term was seen once (2026-10-08, docs/VALIDATION.md section 33): a plan that had NOT STARTED yet (paused, its start days away) got the day of the write as its start — the create page calls
// FROMTIME "从今天起长期投放" and that is what the platform did. So for a plan that has not started, long-term means "from today on": one whose switch is ON would start delivering at once and spend (an inference: the plan of that run was paused); pause it first, or give an end date
// instead of long-term. What it does to a plan that HAS started was not seen (its start may be moved too). The start is compared before and after (a move is CHANGED_WITH_SIDE_EFFECT, as in that run);
// the result's notes warn for every long-term write, and a preview warns for a plan whose start date is after today; the restore entry writes back the END only — a start date this write moved is not
// restored (plan-edit-start can set a start date again, on an account the platform allows it for).
// THE END IS COMPARED BY DATE. The end a plan reads is the Beijing calendar date of endTime (the page's own list shows it the same way, index~22 @51662), so a plan that ends D 00:00:00
// reads as D and `--to D` answers NO_CHANGE_NEEDED although the dialog would store D 23:59:59; the state shows the time of day (endClock), and the restore of a date writes 23:59:59 of it:
// the time of day of an old end date is not restored.

import { usageError } from '../../errors.mjs';
import { beijingDate, beijingTime } from '../../read.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, enumName, mismatch, qianchuanContext } from './common.mjs';
import { SCHEDULE_TYPES } from './campaign-detail.mjs';
import {
    ID_HINT, MAX_PLANS, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts,
} from './plan-common.mjs';
import {
    BID_CUSTOM, DEEP_LIVE_ROI, DELIVERY_FROZEN, SCHEDULE_PATH, SCHEDULE_TYPE, VIEW_7DAY, answerFlags, parseScheduleAnswer, readEditState,
} from './plan-edit-common.mjs';
import { DELIVERY_DELETED, isOverallPlan, unplacedReason } from './plan-state.mjs';
import { dayjsUnix } from './edit-form-body.mjs';
import { withSchedule } from './edit-overall-body.mjs';
import { readSectional } from './edit-overall-detail.mjs';
import { runOverallEdit, withOverall } from './edit-overall-write.mjs';

/** The word for "no end date". */
export const LONG_TERM = 'long-term';
/** The plan kind the page offers this editor for: 全域推广 推商品 (marGoal 1) 控成本 (smartBidType CUSTOM). */
const MAR_GOAL_PRODUCT = 1;

// Fields a schedule change must leave alone (a change is CHANGED_WITH_SIDE_EFFECT), and fields whose change is only reported.
const WATCH_FIELDS = ['name', 'budget', 'budgetMode', 'budgetModeView', 'smartBidType', 'ecpRoi2Goal', 'adOptType', 'startSeconds'];
const EXPECT_FIELDS = ['adDeliveryType', 'adDeliveryName', 'modifyTime'];

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** The availability paragraph of this command's help (not plan-edit-common.mjs editAvailability, which says "never executed": this command was really run once; see AVAILABILITY in the header). */
const SCHEDULE_AVAILABILITY = `Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform that answers only in the shapes
the page's code shows. Really executed, on plans the tool made itself: in the first acceptance run (2026-09-30, docs/VALIDATION.md section 21) the end date of a plan with a future start was changed from
2026-10-08 to 2026-10-09, one write, VERIFIED_SUCCESS (acknowledged and read back); on 2026-10-08 (section 33) the end date of another such plan was changed by a day (VERIFIED_SUCCESS) and the plan was then made
long-term: CHANGED_WITH_SIDE_EFFECT — the long-term schedule took effect and the platform moved the plan's start date, days away, to the day of the write. Each approval covered its run only: there is no standing
authorization, and a new real run needs a new written agreement.
Not run for real: a 放量 or 推直播间 plan (this command refuses them), several plans in one request, a plan whose switch is on.
Request-source evidence: the request is grade B (the plan table's own dialog code; no native request capture); seenOnTheWire refers to a native-UI request capture, not the tool's real execution.
`;

export const help = `dy qianchuan plan-edit-schedule — change the delivery end date of plans, or make them long-term (WRITE: a preview unless --execute)

  --id <id>[,<id>…]    the plans' ids (digits; at most ${MAX_PLANS} per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to <date|long-term>  the end the plans should have: a date (YYYY-MM-DD, Beijing time, not before today) or "long-term" (长期投放, no end date)
  --from <date|long-term>  (optional) the end the plans are approved to have NOW: a plan that no longer reads it is not written
${AGREEMENT_HELP}${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 修改投放时间 in the batch bar of the 全域推广 plan table (the "更多" menu of the 推商品 table's 商品自选 tab, 控成本 plans). It changes the END of the
delivery window — a date or long-term. The request carries no start date and this command sends none; what the platform does with the start date when a plan is made long-term —
the create page calls it 从今天起长期投放 — was seen once (2026-10-08, docs/VALIDATION.md section 33): a plan that had not started yet (paused, its start days away) got the day of the write as its
start, so one whose switch is on would start delivering at once (an inference: the plan of that run was paused); pause it first, or give an end date instead of long-term. What happens to a plan that has started was not seen. The start is compared before and after (a change is
CHANGED_WITH_SIDE_EFFECT, which is what that run reported) and is not restored. One request per run: POST
/ad/api/pmc/v1/batch_update_schedule_type { forceAsync, adsData: [{ adId, schedule: { scheduleType, endTime } }] } — scheduleType 2 (a date) with endTime = the
Unix seconds of 23:59:59 of that day (Beijing), or scheduleType 1 (long-term); for long-term the page also sends endTime = the end of TODAY and so does this
command (the request is the page's own). More than ${MAX_PLANS} plans are the page's asynchronous task and are not offered.
${SCOPE_HELP}The page offers this only for 全域推广 推商品 plans with 控成本 投放, in the 商品自选 tab of the 推商品 table: a 放量 plan or a 推直播间 plan is BLOCKED (FAILED, nothing sent; their
schedule is changed in the plan's edit form, whose request this tool does not build). A 乘方 plan (adlabScene 1, the plans of \`qianchuan uni-campaigns --scene overall\`) is not written with this request: the 商品乘方 plan
table has no 修改投放时间 (its batch bar is 开启 / 暂停 / 删除 / 预算 / 修改ROI目标, and 开启智能运费险 on a whitelisted account; uni-pmc index~34.8bde2756.js @35977 \`e6\`), so the request would be one the page never builds for it.
乘方 plans: run on its own — ONE 乘方 plan per run; a run that names a 乘方 plan with other plans, or two 乘方 plans, is a usage error once the plans' details are read and before anything is written — the command
changes its end date, or makes it long-term, through the plan's edit FORM instead: the multi 乘方 edit page's whole-plan request (POST /ad/api/creation/v1/ad/update; the whole form, only scheduleType, startTime and endTime
changed; after the form's own reads and refusals — plan-edit-detail shows editForm.reasons). Without the whitelist flag uni_modify_delivery_date the page disables the long-term / dates choice and the start date: only a new end
date of a plan with dates is offered then. From long-term to a date the plan's own start is kept (the page would send today's 00:00 for a plan that remembers no dates). That branch is built from the saved page code (none of the page's own requests was captured)
and ran for real on 2026-10-11 on a tool-made paused test plan (docs/VALIDATION.md section 52): a new end date read back exactly; long-term applied, and the platform moved the start of that plan, which had not
started, to today — the command names adDetailInfo.startTime and ends CHANGED_WITH_SIDE_EFFECT (exit 1) for it, so pause such a plan first. Long-term back to a date ran for real the same evening (section 56): the plan's own start was kept and the new end read back exactly. The plan's scene is read from its detail (state.scene: uni | overall): only a plan whose detail places it in the 全域 table (scene uni: adlabScene 0, which a 全域 plan's detail carries) is written; a detail that says no scene, one that says a number that is neither 0 nor 1 and one whose adlabScene is not a whole number cannot place the plan and BLOCK it (a plan that already reads the requested end is NO_CHANGE_NEEDED all the same). NOT CHECKED: a plan of the 全店托管 tab — its batch bar has no 修改投放时间 (uni-pmc index~39 @68330 'ej',
returned by the builder 'eQ' @69591 when the tab is the shop tab) — cannot be told from a 商品自选 plan: neither the plan's detail nor its list row carries a flag (the page knows the tab from
its own list filter), so this tool cannot keep it out; for such a plan the request is not one the page builds, what the platform does with it was not seen, and it is the caller's
responsibility not to name one. Also blocked, as the page's dialog blocks them: a plan that reads deleted or frozen, a 整体支付ROI plan
(deepExternalAction 326 without the platform's block-gray flag; the page's own filter runs on the list row while this tool reads authorPureBlockHitGray from the plan's detail, so the
source of the flag is not verified and a plan the page would filter may pass here), a plan with a fixed daily duration (deliverySeconds not 0: "固定时长无法设置开始结束时间"), a 7-day-cycle
budget plan (budgetModeView 1001: "7日周期预算计划无法设置开始结束时间"), a plan whose scheduleType is neither 1 (long-term) nor 2 (date), and a date that is not after the
plan's start date ("结束时间不能小于等于开始时间"). A blocked plan is not written, and the other plans of the run are written as usual; a block that says the value cannot be compared
(a deleted plan, an unknown schedule type) wins over "already at the requested value" — a plan that reads the requested end already needs no write (NO_CHANGE_NEEDED)
except for those. The end is compared by calendar date only (Beijing time), as the page's own list shows it: a plan that ends D 00:00:00 reads as D (the state shows the time of day).
What this write must not change (name, budget, budget mode and view, bid type, ROI goal, the on/off switch, the start) is compared before and after; the
delivery state is expected to move. The page's own date picker offers no date before tomorrow (the validator accepts today): shown as pageRules, not enforced — the platform
decides and answers in its own words. If it says the change is processed asynchronously (isAsync), nothing is acknowledged by that alone: read the plan again later.
${SCHEDULE_AVAILABILITY}${OUTCOMES_HELP}${RESTORE_HELP}The value written back is the end the plan read before
(a date or long-term); a date in the past is not accepted by this command, so a plan that read an end date before today has no restore entry (the result says so). The restore writes
the END only: a start date this write moved is not restored, and the time of day of an old end date is not restored (a date is written as 23:59:59 Beijing time).
`;

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/**
 * An end as this command takes it: "long-term", or a calendar day YYYY-MM-DD. A value to WRITE (`today` given) must not be before today (Beijing): the page's validator.
 * Only text: a JSON number in an agreement is refused. Usage errors, nothing is made yet.
 * @returns {{ text: string, kind: 'long-term'|'date', date: string|null }}
 */
export function parseEnd(value, { label, today = null }) {
    if (typeof value !== 'string') throw usageError(`${label} must be text: a date (YYYY-MM-DD) or "${LONG_TERM}" (got ${value === null ? 'null' : typeof value})`);
    const shown = JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
    if (value === LONG_TERM) return { text: LONG_TERM, kind: 'long-term', date: null };
    if (!isDay(value)) throw usageError(`${label} must be a real date like 2026-10-08 (Beijing time) or "${LONG_TERM}" — no spaces, other formats or times (got ${shown})`);
    if (today !== null && value < today) throw usageError(`${label} ${value} is before today (${today}, Beijing): the page's validator refuses it ("投放结束时间需>=当天")`);
    return { text: value, kind: 'date', date: value };
}

/** The targets of this run: [{ id, to, from }] from the flags or the agreement; every problem is a usage error (nothing is made yet). */
export function targetsOf(opts, today) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        return readAgreement(opts.agreement, { max: MAX_PLANS }).map((t) => ({
            id: t.id,
            to: parseEnd(t.to, { label: `agreement target ${t.id}: "to"`, today }),
            from: t.from === null ? null : parseEnd(t.from, { label: `agreement target ${t.id}: "from"` }),
        }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError(`--to is required: a date (YYYY-MM-DD) or "${LONG_TERM}"`);
    const to = parseEnd(opts.to, { label: '--to', today });
    const from = opts.from === undefined ? null : parseEnd(opts.from, { label: '--from' });
    return parseIdList(opts.id, { name: 'id', max: MAX_PLANS }).map((id) => ({ id, to, from }));
}

/** The Unix seconds of 23:59:59 (Beijing time) of the day `date` (YYYY-MM-DD): the page's `dayjs(date).endOf("day").unix()` in the operator's time zone. */
export function endOfDayUnix(date) {
    if (typeof date !== 'string' || !isDay(date)) throw new TypeError('endOfDayUnix takes a real date YYYY-MM-DD');
    const [y, m, d] = date.split('-').map(Number);
    return Date.UTC(y, m - 1, d, 15, 59, 59) / 1000;
}

/** The schedule type the page sends for an end: STARTEND for a date, FROMTIME for long-term. */
export const scheduleTypeOf = (to) => (to.kind === 'date' ? SCHEDULE_TYPE.STARTEND : SCHEDULE_TYPE.FROMTIME);

/** The `endTime` the page sends for an end: 23:59:59 of the date; for long-term the end of TODAY (`dayjs(undefined)` is now — see the header). */
export const endTimeOf = (to, today) => endOfDayUnix(to.kind === 'date' ? to.date : today);

/**
 * The end a plan's detail shows, as this command spells it: "long-term" (scheduleType 1), the end date in Beijing time (scheduleType 2), or a text no plan can be "at"
 * for any other type. A date plan whose endTime is not a positive number of seconds is SCHEMA_MISMATCH — unless `strict` is false (a plan that will not be written is
 * shown, never allowed to stop the other plans of the run): then it reads "(unreadable end)".
 */
export function endText(state, what, { strict = true } = {}) {
    if (state.scheduleType === SCHEDULE_TYPE.FROMTIME) return LONG_TERM;
    if (state.scheduleType === SCHEDULE_TYPE.STARTEND) {
        const seconds = Number(state.endSeconds);
        if (!Number.isSafeInteger(seconds) || seconds <= 0) {
            if (!strict) return '(unreadable end)';
            throw mismatch(what, `"endTime" is ${JSON.stringify(String(state.endSeconds).slice(0, 40))}, not a positive number of seconds, for a plan whose scheduleType is STARTEND`);
        }
        return beijingDate(0, seconds * 1000);
    }
    return `(unknown: scheduleType ${state.scheduleType})`;
}

/** The start date (Beijing time) of the plan, for the page's "end after start" rule. */
export function startDay(state) {
    const seconds = Number(state.startSeconds);
    return Number.isSafeInteger(seconds) && seconds > 0 ? beijingDate(0, seconds * 1000) : null;
}

/** The time of day (Beijing time) of Unix seconds, HH:MM:SS: what the calendar date of an end hides (see "THE END IS COMPARED BY DATE" in the header). */
export function clockOf(seconds) {
    if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new TypeError('clockOf takes a positive whole number of Unix seconds');
    return new Date(seconds * 1000 + 8 * 3600e3).toISOString().slice(11, 19);
}

/** The end's time of day of a plan that reads a date (scheduleType STARTEND) whose endTime is a positive number of seconds; null for anything else. */
const endClockOf = (state) => {
    const seconds = Number(state.endSeconds);
    return state.scheduleType === SCHEDULE_TYPE.STARTEND && Number.isSafeInteger(seconds) && seconds > 0 ? clockOf(seconds) : null;
};

/** The request body for these plans: the page's `_` — `{ forceAsync, adsData: [{ adId, schedule: { scheduleType, endTime } }] }`, key order as the page writes it. */
export function scheduleBody(entries) {
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_PLANS) throw new RangeError(`scheduleBody takes 1 to ${MAX_PLANS} plans`);
    const rows = entries.map(({ id, scheduleType, endTime }) => {
        if (typeof id !== 'string' || id === '' || !Object.values(SCHEDULE_TYPE).includes(scheduleType) || !Number.isSafeInteger(endTime) || endTime <= 0) {
            throw new TypeError('scheduleBody: an entry needs a plan id, a schedule type of 1 or 2 and an end in Unix seconds');
        }
        return { adId: id, schedule: { scheduleType, endTime } };
    });
    return { forceAsync: entries.length > 10, adsData: rows };
}

/** Why the value of the plan's end cannot be COMPARED with the requested one (a deleted plan; a schedule type this command does not know). These win over "already at the value". */
export function unsoundReasons(state) {
    const reasons = [];
    if (state.deleted) reasons.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan's delivery end cannot be changed`);
    if (state.scheduleType !== SCHEDULE_TYPE.FROMTIME && state.scheduleType !== SCHEDULE_TYPE.STARTEND) {
        const name = enumName(SCHEDULE_TYPES, state.scheduleType);
        reasons.push(`the plan's schedule type is ${name ?? 'unknown'} (scheduleType ${state.scheduleType}), neither long-term (1) nor a date (2); the page's dialog writes only those two, and this tool does not write to a plan it cannot classify`);
    }
    return reasons;
}

/**
 * Why a plan is blocked for a WRITE of this value, as a list (empty: not blocked): the page's own rules (see the header). `target.to` is what is asked for.
 * These only matter when a write would be sent.
 */
export function blockReasons(state, target) {
    const reasons = [];
    if (isOverallPlan(state)) {
        reasons.push(`the plan is a 乘方 plan (adlabScene ${state.adlabScene}): the 商品乘方 plan table has no 修改投放时间 — its batch bar offers 开启 / 暂停 / 删除 / 预算 / 修改ROI目标 and nothing for the delivery time (uni-pmc index~34.8bde2756.js @35977 \`e6\`), `
            + 'and the editor exists only in the 全域 table\'s 更多 menu of 控成本 plans (index~39.697ffb4c.js @69793), so this tool does not send a request the page never builds for it; '
            + 'the plan\'s own edit page (/uni-creation/overall-product) is not built here');
    }
    if (typeof state.sceneProblem === 'string') {
        reasons.push(`the plan's scene cannot be read (${state.sceneProblem}): this tool cannot tell whether it is a 乘方 plan, which the page offers no 修改投放时间 for, so it sends nothing for it`);
    }
    const unplaced = unplacedReason(state);
    if (unplaced !== null) {
        reasons.push(`the plan cannot be placed in the 全域 table (${unplaced}): the 修改投放时间 editor exists only in that table (the 更多 menu of its batch bar, uni-pmc index~39.697ffb4c.js @69793) `
            + 'and a 全域 plan\'s detail carries autoManageCmd.adlabScene 0 (seen live, docs/VALIDATION.md section 36), so this tool cannot tell that the page offers it for this plan and sends nothing for it');
    }
    if (state.marGoal !== MAR_GOAL_PRODUCT || state.smartBidType !== BID_CUSTOM) {
        reasons.push(`the page offers this editor for 全域推广 推商品 plans with 控成本 投放 only (marGoal ${state.marGoal}, smartBidType ${state.smartBidType} here), in the 商品自选 tab: the batch bar's 修改投放时间 exists only in that branch, `
            + 'so this tool does not send it for such a plan');
    }
    if (state.adDeliveryType === DELIVERY_FROZEN) reasons.push(`the plan reads as frozen (adDeliveryType ${DELIVERY_FROZEN}); the page's dialog filters such plans out ("已为你过滤不支持修改的计划")`);
    if (state.authorPureBlockHitGray !== true && state.deepExternalAction === DEEP_LIVE_ROI && state.smartBidType === BID_CUSTOM) {
        reasons.push('平台已全面升级净成交，不支持更新优化目标为整体支付ROI的计划 (the plan\'s goal is 整体支付ROI, deepExternalAction 326, and the platform\'s block-gray flag is not set: the page filters it out)');
    }
    if (state.deliverySeconds !== null && state.deliverySeconds !== '0') reasons.push('固定时长无法设置开始结束时间 (the plan has a fixed daily duration: deliverySeconds is not 0)');
    if (state.budgetModeView === VIEW_7DAY) reasons.push('7日周期预算计划无法设置开始结束时间 (budgetModeView 1001, a 7-day-cycle budget plan)');
    if (target.to.kind === 'date') {
        const start = startDay(state);
        if (start !== null && target.to.date <= start) reasons.push(`结束时间不能小于等于开始时间: the requested end ${target.to.date} is not after the plan's start date ${start}`);
    }
    return reasons;
}

/** The start day (Beijing) of a plan that has not started yet (its start date is after `today`) when the write makes it long-term; null otherwise. */
function notStartedDay(state, to, today) {
    if (to.kind !== 'long-term') return null;
    const start = startDay(state);
    return start !== null && start > today ? start : null;
}

/** What the result says whenever a request is described: the tab of a plan cannot be read, and the page's 全店托管 bar has no such editor. */
const SCOPE_NOTE = 'scope not checked: this tool cannot tell a 商品自选 plan from a 全店托管 plan (neither the plan\'s detail nor its list row carries a flag; the page knows the tab itself), '
    + 'and the batch bar of the page\'s 全店托管 tab has no 修改投放时间 — if a plan named here is a 全店托管 plan, the request is not one the page builds for it, and what the platform does with it was not seen';

/**
 * What the result says when a write makes plans long-term: the request has no start date; what the one real long-term run (2026-10-08, docs/VALIDATION.md section 33, and START in the header
 * above) saw the platform do with the start of a plan that had not started; and that what it does with the start of a plan that has started was not seen.
 */
const LONG_TERM_NOTE = 'long-term: the request carries no start date; the one real run (2026-10-08, docs/VALIDATION.md section 33) gave a plan that had not started the day of the write as its start '
    + '(the create page calls long-term 从今天起长期投放), so one whose switch is on would start delivering at once (an inference: that plan was paused); '
    + 'what the platform does with the start of a plan that has started was not seen — '
    + 'the start is read before and after and a move is reported as CHANGED_WITH_SIDE_EFFECT, but it is not restored (plan-edit-start can set a start date again, on an account the platform allows it for)';

// ---------------------------------------------------------------------------------------------------------------------
// ONE 乘方 PLAN, THROUGH ITS EDIT FORM (edit-overall-write.mjs). The end the plan\'s facts show, as this command spells it: long-term, or the Beijing date of endTime.

const END_KEY = 'orderInfo.adUpdateInfo.endTime';
const START_KEY = 'orderInfo.adUpdateInfo.startTime';
const TYPE_KEY = 'orderInfo.adUpdateInfo.scheduleType';

function overallEndText(facts) {
    if (facts.scheduleType === SCHEDULE_TYPE.FROMTIME) return LONG_TERM;
    if (facts.scheduleType === SCHEDULE_TYPE.STARTEND) return beijingDate(0, Number(facts.endTime) * 1000);
    return `(unknown: scheduleType ${facts.scheduleType})`;
}

/** The plan\'s own start in Unix seconds, from the detail the form reads (dayjs.unix round trip), or null when it holds none the form can read (not a positive time). */
const ownStartOf = (facts) => (Number(facts.startTime) > 0 ? dayjsUnix(Number(facts.startTime)) : null);

/** What the result says when a 乘方 plan is made long-term: the request is the form\'s, and what the one real long-term run saw. */
const LONG_TERM_FORM_NOTE = 'long-term: the request is the form\'s (scheduleType 1, no start or end — how the page says 长期); the one real long-term run (2026-10-08, docs/VALIDATION.md section 33; a 全域 plan, the plan table\'s batch request) '
    + 'gave a plan that had not started the day of the write as its start (the create page calls long-term 从今天起长期投放), so one whose switch is on would start delivering at once; whether the form\'s request does the same '
    + 'for a 乘方 plan, and what happens to a plan that has started, was not seen — the start is read before and after and a move is reported as CHANGED_WITH_SIDE_EFFECT, but it is not restored '
    + '(plan-edit-start can set a start date again, on an account the platform allows it for)';

const scheduleFormSpec = withOverall({
    command: 'plan-edit-schedule',
    currentOf: overallEndText,
    unsound: () => [],
    desiredOf: (target) => target.change.to.text,
    restoreAllowed: (entry, { today }) => entry.to === LONG_TERM || (typeof entry.to === 'string' && entry.to >= today),
    restoreNote: 'the end date it read before is earlier than today, which this command does not write (the page\'s validator refuses it); currentValue says what it was',
}, {
    blockReasons: (target, c) => {
        const reasons = [];
        const to = target.change.to;
        const long = c.facts.scheduleType === SCHEDULE_TYPE.FROMTIME;
        if (!c.accountFacts.uniModifyDeliveryDate && long !== (to.kind === 'long-term')) {
            reasons.push('the edit form locks the long-term / dates choice on this account: its whitelist has no uni_modify_delivery_date (index~106 @71133: the radios and the start picker are disabled in edit mode without it; only the end picker is live)');
        }
        if (to.kind === 'date') {
            const start = ownStartOf(c.facts);
            if (long && start === null) {
                reasons.push('the plan is long-term and its detail carries no start the form can read (startTime is not a positive time): going to a date keeps the plan\'s own start, and there is none to keep — this tool does not choose one (the page would send today\'s 00:00 for a plan that remembers no dates)');
            }
            const startDay = start === null ? null : beijingDate(0, start * 1000);
            if (startDay !== null && to.date <= startDay) reasons.push(`结束时间不能小于等于开始时间: the requested end ${to.date} is not after the plan\'s start date ${startDay}`);
            if (to.date > '2038-01-01') reasons.push(`the requested end ${to.date} is after 2038-01-01, the latest day the multi edit page\'s end picker offers (its maxSelectDate): a later day is a value the page cannot send`);
        }
        return reasons;
    },
    apply: (model, target, c) => {
        const to = target.change.to;
        if (to.kind === 'long-term') return withSchedule(model, { scheduleType: SCHEDULE_TYPE.FROMTIME, startDate: null, endDate: null });
        return withSchedule(model, { scheduleType: SCHEDULE_TYPE.STARTEND, startDate: model.schedule.startDate ?? ownStartOf(c.facts), endDate: endOfDayUnix(to.date) });
    },
    intended: (target, c) => {
        const long = c.facts.scheduleType === SCHEDULE_TYPE.FROMTIME;
        if (target.change.to.kind === 'long-term') return { body: [TYPE_KEY, START_KEY, END_KEY], required: [TYPE_KEY], detail: ['adDetailInfo.scheduleType', 'adDetailInfo.endTime'] };
        if (long) return { body: [TYPE_KEY, START_KEY, END_KEY], required: [TYPE_KEY, START_KEY, END_KEY], detail: ['adDetailInfo.scheduleType', 'adDetailInfo.endTime'] };
        return { body: [END_KEY], required: [END_KEY], detail: ['adDetailInfo.endTime'] };
    },
    // the read-back holds the platform to the second: the day alone is the main check (currentOf), the request carries 23:59:59 of it, and a start kept from the plan must read as it was sent
    alsoRequested: (target, c) => {
        const to = target.change.to;
        if (to.kind === 'long-term') return [{ field: 'scheduleType', desired: 'long-term (1)', matches: (row) => row.scheduleType === SCHEDULE_TYPE.FROMTIME, observed: (row) => `scheduleType ${row.scheduleType}` }];
        const end = endOfDayUnix(to.date);
        const out = [{ field: 'endTime', desired: beijingTime(end), matches: (row) => row.scheduleType === SCHEDULE_TYPE.STARTEND && Number(row.endTime) === end, observed: (row) => beijingTime(row.endTime) }];
        if (c.facts.scheduleType === SCHEDULE_TYPE.FROMTIME) {
            const start = ownStartOf(c.facts);
            out.push({ field: 'startTime', desired: beijingTime(start), matches: (row) => Number(row.startTime) === start, observed: (row) => beijingTime(row.startTime) });
        }
        return out;
    },
    effects: (target) => (target.change.to.kind === 'long-term'
        ? ['making the plan long-term removes its end date; the platform may start delivery on a different day than the plan\'s start (see the note)']
        : ['the platform ends the plan\'s delivery window on the end date by its own rules (23:59:59 Beijing time of the day)']),
    notes: (target) => (target.change.to.kind === 'long-term' ? [LONG_TERM_FORM_NOTE] : []),
});

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account first.
    checkAccountOption(opts);
    const nowMs = typeof ctx.now === 'function' ? ctx.now() : Date.now();
    const today = beijingDate(0, nowMs);
    const targets = targetsOf(opts, today);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const states = await mapLimit(targets, (target) => readEditState(t, account, target.id, ['schedule']));
        // A 乘方 plan has no entry in the plan table's 修改投放时间: ONE of them, alone in the run, is changed through its edit form (above); a run that names it with others, or two of them, is refused here —
        // the plans' details have been read, nothing has been written.
        // Only a 乘方 推商品 plan has that form (/uni-creation/overall-product): a 乘方 plan of another goal (推直播间) is not asked for the form's read at all — it goes the ordinary way below, where blockReasons blocks it and nothing is sent for it.
        const hasForm = (s) => isOverallPlan(s) && s.marGoal === MAR_GOAL_PRODUCT;
        const overallIds = states.filter(hasForm).map((s) => s.id);
        if (overallIds.length > 0) {
            if (targets.length > 1) {
                const others = states.filter((s) => !hasForm(s)).map((s) => s.id);
                throw usageError(
                    `plan-edit-schedule: this run names ${overallIds.length === 1 ? `the 乘方 plan ${overallIds[0]}` : `${overallIds.length} 乘方 plans (${overallIds.join(', ')})`}${others.length ? ` and plans that are not (${others.join(', ')})` : ''}: `
                    + 'a 乘方 plan has no entry in the plan table\'s 修改投放时间 (the 商品乘方 table\'s batch bar offers 开启 / 暂停 / 删除 / 预算 / 修改ROI目标: uni-pmc index~34.8bde2756.js @35977 `e6`), so its schedule is changed through the plan\'s edit form, '
                    + 'which edits one plan per run: give the 乘方 plan on its own, one plan per run; nothing was sent',
                    'Run the command once for each 乘方 plan and once for the others.',
                );
            }
            const [only] = targets;
            const writeAccount = await qianchuanWriteContext(t, opts);
            const before = await readSectional(t, writeAccount, only.id);
            return await runOverallEdit({
                opts, ctx, t, account: writeAccount, today, spec: scheduleFormSpec, before,
                target: { id: only.id, change: { to: only.to }, from: only.from === null ? null : only.from.text },
            });
        }
        const wanted = new Map(targets.map((target) => [target.id, target.to]));
        const what = (state) => `计划 ${state.id} 的投放结束`;
        const plans = targets.map((target, i) => {
            const state = states[i];
            const unsound = unsoundReasons(state);
            const writeBlocks = blockReasons(state, target);
            // A plan that will not be written is read without the strictness of one that will (its end may be unreadable and must not stop the others).
            const current = endText(state, what(state), { strict: unsound.length === 0 && writeBlocks.length === 0 });
            const noChange = unsound.length === 0 && current === target.to.text;
            const blocked = noChange ? [] : [...unsound, ...writeBlocks];
            const notStarted = !noChange && blocked.length === 0 ? notStartedDay(state, target.to, today) : null;
            return {
                id: target.id, current, desired: target.to.text, noChange,
                ...(blocked.length ? { blocked } : {}),
                ...(notStarted === null ? {} : { previewDetail: `warning: this plan has not started yet: its start date ${notStarted} is after today (${today}); the create page calls long-term 从今天起长期投放, and the one real run (2026-10-08, docs/VALIDATION.md section 33) gave a plan that had not started the day of the write as its start — the request carries no start date; a plan whose switch is on would start delivering at once (an inference: that plan was paused) — pause it first, or give an end date instead of long-term` }),
                approvedCurrent: target.from === null ? undefined : target.from.text,
                conflictCheck: async () => endText(await readEditState(t, account, target.id, ['schedule']), what(state)),
                watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        });
        let describedIds = [];
        const request = (accepted) => {
            describedIds = accepted.map((p) => p.id);
            return planWriteParts(account, SCHEDULE_PATH, scheduleBody(accepted.map((p) => {
                const to = wanted.get(p.id);
                return { id: p.id, scheduleType: scheduleTypeOf(to), endTime: endTimeOf(to, today) };
            })));
        };
        let answered = null;
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'batch_update_schedule_type',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: async (accepted) => {
                const sent = await sendWrite(t, site, buildPlanWrite(request(accepted)));
                answered = sent.data;
                return sent;
            },
            parse: parseScheduleAnswer,
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await readEditState(t, account, p.id, ['schedule'])])),
            readValue: (row) => endText(row, what(row)),
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: MAX_PLANS,
        });
        // A restore this command would refuse (an end date before today) is not offered, and the result says so.
        const droppedRestores = [];
        for (const it of outcome.items) {
            if (it.restore && typeof it.restore.to === 'string' && it.restore.to !== LONG_TERM && it.restore.to < today) { droppedRestores.push(it.targetId); it.restore = null; }
        }
        const notes = [...(outcome.notes ?? [])];
        if (droppedRestores.length) {
            outcome.restore = outcome.restore.filter((r) => !droppedRestores.includes(r.targetId));
            notes.push(`no restore entry for ${droppedRestores.join(', ')}: the end date it read before is earlier than today, which this command does not write (the page's validator refuses it); currentValue says what it was`);
        }
        // What a request that is (or would be) made rests on: said once per run, never for a run that sends nothing.
        const stateById = new Map(states.map((s) => [s.id, s]));
        if (describedIds.length) {
            notes.push(SCOPE_NOTE);
            const longTerm = describedIds.filter((id) => wanted.get(id).kind === 'long-term');
            if (longTerm.length) {
                notes.push(LONG_TERM_NOTE);
                for (const id of longTerm) {
                    const start = notStartedDay(stateById.get(id), wanted.get(id), today);
                    if (start !== null) notes.push(`plan ${id} has not started yet (its start date ${start} is after today, ${today}): the long-term schedule gave a plan like this the day of the write as its start in the one real run (2026-10-08), and one whose switch is on would start delivering at once`);
                }
            }
        }
        // The restore writes the end and nothing else: what a long-term write may have done to the start, and the time of day of an old end date, are not in it.
        if (outcome.restore.length) {
            const clocks = outcome.restore.filter((r) => r.to !== LONG_TERM).map((r) => [r.targetId, endClockOf(stateById.get(r.targetId))]).filter(([, clock]) => clock !== null && clock !== '23:59:59');
            notes.push('the restore entry writes back the end only (a date or long-term): a start date this write moved is not restored'
                + (clocks.length ? `, and the time of day of an old end date is not restored (a date is written as 23:59:59 Beijing time); it read ${clocks.map(([id, clock]) => `${clock} for ${id}`).join(', ')}` : ''));
        }
        if (notes.length) outcome.notes = notes;
        const answer = answerFlags(answered);
        if (answer?.isAsync === true) {
            ctx.note?.('note: the platform says it processes this schedule change asynchronously (isAsync true): nothing is acknowledged by that alone, and the read-back may still show the old end — read the plan again later.');
        }
        return finishWrite({
            site, command: 'plan-edit-schedule', execute: opts.execute, run: outcome, ctx,
            extra: {
                evidence: describedIds.length ? {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the batch-edit-date dialog of the plan table\'s 商品自选 tab builds exactly this request for a 控成本 plan (uni-pmc index~22 @50848 `schedule` → `P_E({forceAsync, adsData})` @52781 → wrapper index~162 @78650, endpoint @71285); nothing has been captured on the wire; a 全店托管 plan cannot be told apart and its bar has no such editor',
                } : null,
                requested: describedIds.map((id) => {
                    const to = wanted.get(id);
                    return { id, end: to.text, scheduleType: scheduleTypeOf(to), endTime: endTimeOf(to, today), endTimeIs: to.kind === 'date' ? '23:59:59 Beijing time of that day' : 'the end of TODAY (Beijing): the page sends it with long-term, the platform is expected to ignore it' };
                }),
                ...(answer ? { answer } : {}),
                pageRules: { pickerOffersNothingBefore: beijingDate(1, nowMs), note: 'the page\'s date picker offers no date before tomorrow (whether tomorrow itself is offered depends on how the picker hands its cells to the check, which was not determined); the validator, which this command applies, accepts today. Advice, not a gate.' },
                state: states.map((s) => ({
                    id: s.id, name: s.name, end: endText(s, what(s), { strict: false }),
                    scheduleType: s.scheduleType, scheduleTypeName: enumName(SCHEDULE_TYPES, s.scheduleType), startDate: startDay(s),
                    endClock: endClockOf(s), deliverySeconds: s.deliverySeconds, budgetModeView: s.budgetModeView, marGoal: s.marGoal, smartBidType: s.smartBidType,
                    authorPureBlockHitGray: s.authorPureBlockHitGray, delivery: s.adDeliveryName, deleted: s.deleted, editEditable: s.flags.edit.allowed, adlabScene: s.adlabScene, scene: s.scene, sceneProblem: s.sceneProblem,
                })),
            },
        });
    } finally {
        t.close();
    }
}
