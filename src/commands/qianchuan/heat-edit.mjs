// `qianchuan heat-edit` (WRITE: a preview unless --execute): change the 调控总预算 and / or the 调控时长 of ONE 放量追投 素材追投 task of a 全域推广 · 推直播间 plan — the 调控 tab's row icon
// 「编辑任务」, the task modal in its Edit mode (QC-16). Everything else of the task (its materials, its name, its mode) is sent again as the task carries it, as the modal does.
// A 控成本追投 task is edited too — see THE 控成本 BRANCH below:
//   - 直播间成交 (ExternalAction 169, DeepExternalAction 0): 调控日预算 and / or 我的出价 (--bid); that is the only way to raise a bid past a fifth of the budget
//     (qianchuan heat-bid changes the bid alone, and on an account with the flag live_r2_assist_task_material_heat_quota the page wants the budget at 5 × the bid).
//   - 净成交ROI (ExternalAction 169, DeepExternalAction 576): 调控日预算 and / or 净成交ROI目标 (--roi).
//
// AVAILABILITY, in the four levels: (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform; (3) real execution
// authorized — NO (放量 was run on 2026-12-02, docs/VALIDATION.md section 86; 控成本 branches have not been run by this command against the real platform); (4) really executed and
// read back — 放量 only (控成本: NO). EVIDENCE: grade B for 放量 (uni-pmc as served 2026-12-02, read from the page's own cache); grade A for 控成本 直播间成交 (2026-12-02 wire captures)
// and 控成本 净成交ROI budget edit (2026-12-07 wire capture); grade B for editing 净成交ROI's EcpRoi2Goal (inferred from the 2026-12-07 capture and modal code, not yet seen on the wire).
// The reads before and after are heat-tasks-common.mjs's.
//
// THE REQUEST — the task modal (index~161.d0f3e9d8.js; the row's op icon Edit 「编辑任务」, index~28.65decaa5.js @31798). In Edit mode its fields start from the row (`assistTaskInfo`):
// the budget `Cn3(assistTaskInfo.budget)` (@12136), the duration `(endTime - startTime) / 3600` hours (@12253), the ROI goal `ecpRoi2Goal` (@12280), the mode `assistTaskInfo.smartBidType`
// (@14379), the name `assistTaskInfo.name` (@29472), the materials — the row's material list, for videos without the ones that carry a `hint` (@13716). Its submit `eX` (@23658) starts from
// `{ MarGoal: primaryAdInfo.marGoal, PrimaryAID: primaryAdInfo.adId }`, in Edit mode adds `AssistTaskID = assistTaskInfo.id` and takes the request `Tvo` instead of the create's `eiz`
// (@26481) — POST /ad/api/pmc/v1/uni-promotion/ad/update-uni-prom-assist-task (index~145.f49a73bb.js @58526, re-exported index~146.d0632c67.js @6601) — and then adds every VISIBLE field in
// the form's own order (`eV`, @21612: AssistTaskScene, SmartBidType, MaterialState, …, ExternalAction, EcpRoi2Goal, Budget, Bid, Duration, Name, Audience), each through its format
// (@24268 ff.): Scene, SmartBidType, `Mids` + `VideoLegoMids` (the videos' materialId) or `AggregateCids` (the live-room items' materialId; @24468), ExternalAction / DeepExternalAction,
// EcpRoi2Goal (JSON number, @25531), Budget ← yuan × 1e5 (@25722), Bid ← yuan × 1e5 (@25664), Duration ← hours × 3600 (@25786), Name, Audience (@26208). For a 放量追投 task of a live plan
// (no goal, no bid, no audience field: heat-common.mjs createBody, the same fields as its create):
//     { "MarGoal": 2, "PrimaryAID": "<plan id>", "AssistTaskID": "<task id>", "Scene": 2, "SmartBidType": 7, "Mids": [..], "VideoLegoMids": [..] | "AggregateCids": [..],
//       "Budget": <yuan × 100000>, "Duration": <hours × 3600>, "Name": "<the task's name>" }
// The material ids are sent as the row carries them (text or number, untouched). Which of the two material kinds the modal is opened with comes from the tab's own opener (AdDetailTabs, not
// read on 2026-12-02): here it is the kind of the row's materials — all live-room items, or all videos; a mix, or none, is BLOCKED.
// THE PAGE'S RULES for these two fields (index~161): the budget `G` (@17089) for a live plan's 放量追投 runs V (a number with at most two decimals), z (@16114, 「预算需大于100元」: 100 passes),
// Y (@16893, Edit mode: a change smaller than 10 yuan is refused, 「预算修改幅度不能小于10」; no change passes) and B (@16776, not above the plan's own budget, 「不得超出全域投放预算」); the duration `j`
// (@17422): 0.5 to 24 hours in steps of 0.5. The modal's name checks: an unchanged name skips the duplicate check (`W`, @19236); its text check of the name is NOT repeated here (the name
// is the task's own, accepted when it was created) — said in the result.
// THE ANSWER: the page reads status_code 0 and nothing else of a success (「操作成功」), and `data.failedReason` (per video) of a refusal — heat-start.mjs parseCreateAnswer.
// STATE — the task list of the plan narrowed to this one task (readHeatTasks, today, AdStatusFilterType 30, AssistTaskFilter.AssistTaskIDs [task], one page — as heat-stop reads it): a task the list does not hold, a row that is not a 素材追投 task as the tab knows one, a deleted or an ended
// task, a task whose budget or times/bid/ROI the row does not carry, are BLOCKED. `operation.editOperation.editable` false BLOCKS with the platform's msg, and so does the row's
// 「编辑任务」 flag (assistTaskInfoMap[2].operation.edit) when it is not visible and editable, or when the row carries an operation block WITHOUT an "edit" key (the row then shows no 编辑任务
// icon: heat-switch.mjs judges its own key the same way); a row that carries no operation block at all leaves it unknown — said — and the platform decides.
// THE 控成本 BRANCH — SEEN ON THE WIRE:
// 1. 直播间成交 (ExternalAction 169, DeepExternalAction 0): four tasks (抖音达人 audience; three live-room, one video) captured on 2026-12-02 (docs/VALIDATION.md section 85), each answered
//    `{ data: { noticeInfos: [] }, status_code: 0 }` and read back changed:
//      { "MarGoal": 2, "PrimaryAID": "<plan id>", "AssistTaskID": "<task id>", "Scene": 2, "SmartBidType": 0, "AggregateCids": [..], "ExternalAction": 169, "DeepExternalAction": 0,
//        "Budget": <yuan × 100000>, "Bid": <yuan × 100000>, "Name": "<the task's name>", "Audience": { .. } }
//    (video task: "Mids" + "VideoLegoMids" in place of "AggregateCids"). No Duration (a 控成本 task runs until it is ended).
// 2. 净成交ROI (ExternalAction 169, DeepExternalAction 576): ONE video task's Edit submit changing Budget (with EcpRoi2Goal unchanged, Audience carrying EcomGuestType 1 and OwnAwemeNumber,
//    no GuestShopID) was captured on 2026-12-07 and answered `{ data: { noticeInfos: [] }, status_code: 0 }`:
//      { "MarGoal": 2, "PrimaryAID": "<plan id>", "AssistTaskID": "<task id>", "Scene": 2, "SmartBidType": 0, "Mids": [..], "VideoLegoMids": [..], "ExternalAction": 169,
//        "DeepExternalAction": 576, "EcpRoi2Goal": <number>, "Budget": <yuan × 100000>, "Name": "<the task's name>", "Audience": { .. } }
//    No Bid, no Duration, no GuestShopID (index~161 @26249 sends GuestShopID / GuestBrandID only in Create mode). Editing EcpRoi2Goal in this same field is inferred from that capture and the
//    modal's code (index~161 @12280, @17663, @25531) and has NOT been seen on the wire (evidence grade B + warning). Live-room AggregateCids on 净成交ROI is likewise inferred (warning).
// AUDIENCE IN EDIT MODE (`et`, index~161 @20015 + `Audience.format`, @26208): `et` lifts `ecomGuestType` and `ownAwemeNumber` out of the row's `audience`, keeps all other keys in the row's
// order, re-attaches `ecomGuestType` only when non-zero (here 1 店铺新客; 0 不限 is dropped), and re-attaches `filterOwnAweme: 1` when `ownAwemeNumber` is present. `format` then drops
// `guestShopId` / `guestBrandId` / `filterOwnAweme`, appends `ownAwemeNumber` last, and capitalises top-level keys. Both the 2026-12-02 captures (`ecomGuestType: 0`, no `ownAwemeNumber`)
// and the 2026-12-07 capture (`ecomGuestType: 1`, `ownAwemeNumber` at the tail after `EcomGuestType`) match this rule byte for byte. `qcLimitedRegion` is sent back when the row carries it.
// Keys seen: Gender, AwemeFanTimeScope, Age, District, LocationType, AwemeFanAccounts, AwemeFanBehaviors, AutoExtendEnabled, [QcLimitedRegion,] AudienceType, [EcomGuestType,] [OwnAwemeNumber].
// Any key outside those — or an `ecomGuestType` outside 0 / 1 — is BLOCKED: what the modal would send for it was never seen. A 控成本 task of another goal (such as 支付ROI) is BLOCKED.
// RULES JUDGED HERE: budget at least 100 and a change of it at least 10 (the modal's, as above; the plan's daily 控成本 total budget cap from get-assist-task-total-budget is not pre-read here —
// the platform enforces it on submit); for 直播间成交: bid 0.1 to 10000, the bid not above the budget (「出价不能高于预算」) and — ONLY when the account's whitelist (GET get-whitelist) holds
// live_r2_assist_task_material_heat_quota true — the budget at least 5 × the bid (「预算建议高于5倍出价」; the page's own floating-point test, heat-common.mjs bidQuotaProblem); for 净成交ROI: ROI goal 0.01 to 100 with at most two decimals
// (「支持范围: 0.01-100，最多两位小数」; roi2-goal/batch-get-suggestion / roi2UpperBound is not pre-read here). Platform notices on 成本保障 (changing bid >2 times/day or frequent ROI edits)
// and the page's ≤10% ROI-lowering guidance are warned of, not counted or blocked.
// --videos: an id that is the plan's or the task's own is a usage error; every video the task does not already carry is asked of the video picker before anything is sent (heat-common.mjs
// readVideoHeat — material list-optional with the plan's 抖音号, read as heat-start reads it: get-whitelist, the plan table's row) and one that is not selectable BLOCKS. A video the task
// already carries is not asked (what the picker says of a video that is being boosted by this very task was never read). A business refusal of any of those reads (get-whitelist, the
// plan table's row, the picker) BLOCKS too; a row the plan table does not find only leaves the 抖音号 out (warned). --videos is compared with ALL the row's videos, the 调控失效 ones
// included, so naming only the healthy ones removes the failed ones.
// THE READ-BACK: the same list again (patient: 2.5, 4 and 6 s while the task does not read the requested value yet — this command writes several fields at once, and a read that shows only
// some of them is read again; a refused write is not waited for). VERIFIED_SUCCESS only when the task reads the requested budget AND duration / bid / ROI (AND videos with --videos), and
// what the request sends again unchanged has not moved (runWritePlan's watchFields — CHANGED_WITH_SIDE_EFFECT otherwise): the name, the mode, the goal; without --videos the materials (as
// the modal would send them: editMaterials); for a 控成本 task the audience. THE AUDIENCE COMPARISON IS A NORMALISATION THAT WAS NEVER CHECKED AGAINST A REAL READ-BACK: only the keys the
// modal sends (AUDIENCE_SENT, AUDIENCE_TRAILING, customCrowdEnabled), sorted, with ecomGuestType 0, customCrowdEnabled 0 and empty values read as absent (a row edited by the page was seen
// to gain customCrowdEnabled: 0). Should the platform answer an equivalent audience in another form, the run ends CHANGED_WITH_SIDE_EFFECT (exit 1) and a person looks: the fail-closed side.
// A material list the read-back cannot read (the list is transiently empty at times) is read again, and is "could not be checked" — not verified — when it stays so.
// Not restorable by the base (restorable: false): the value compared is a text of several fields, not something an option takes. Never retried.

import { DyError, usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { parseBoostDuration } from './boost-common.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    BID_MAX_UNITS, BID_MIN_UNITS, DEEP_EXTERNAL_ACTION_NET_ROI, ECOM_GUEST_TYPE, EXTERNAL_ACTION_DEAL, MAR_GOAL_LIVE, MAX_VIDEOS, ROI_MAX, ROI_MIN, SCENE_HEAT, SMART_BID, UNITS_PER_YUAN,
    FLAGS, bidQuotaProblem, capitalised, masked, parseHeatBudget, parseHeatRoi, readHeatRow, readVideoHeat, videoProblem,
} from './heat-common.mjs';
import { failedVideosOf, parseCreateAnswer } from './heat-start.mjs';
import { DELETED_CODE, MODES, WRITE_READ_METRICS, findHeatTask, notListedReason, planFacts, readHeatPlan, readHeatTasks, unrecognisedReason } from './heat-tasks-common.mjs';
import { flagValue, readWhitelist } from './overall-table.mjs';
import { parseYuan, unitsToYuan } from './plan-budget.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const UPDATE_PATH = '/ad/api/pmc/v1/uni-promotion/ad/update-uni-prom-assist-task';
export const NOT_LISTED = '(not listed)';
/** The smallest change of a budget the modal lets through in Edit mode (`Y`, index~161 @16893: 「预算修改幅度不能小于10」). */
export const MIN_BUDGET_STEP_UNITS = 10 * UNITS_PER_YUAN;
const ALL = 'all-including-deleted';
/** The list is narrowed to the one task (AssistTaskFilter.AssistTaskIDs), as heat-stop reads it: one page. */
const TARGET_PAGE_SIZE = 20;
const LIST_PAGES = 1;

export const options = {
    id: { type: 'string' }, task: { type: 'string' }, budget: { type: 'string' }, duration: { type: 'string' }, bid: { type: 'string' }, roi: { type: 'string' }, videos: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan heat-edit — change the budget and duration (放量追投), budget and bid (控成本 · 直播间成交), or budget and ROI goal (控成本 · 净成交ROI) of a 素材追投 task of a 推直播间 plan (编辑任务) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
  --task <id>          the task (digits; ONE per run) — the "id" of a row of qianchuan heat-tasks --id <plan>
  --budget <yuan>      the budget the task should have (放量: 调控总预算, not above the plan's own budget; 控成本: 调控日预算, for 直播间成交 not below the bid and, with the account flag
                       ${FLAGS.quota}, at least 5 × the bid): plain digits,
                       at most two decimals, at least 100, and — when it changes — by at least 10 yuan
  --duration <hours>   放量追投 only: the 调控时长 the task should have, counted from its start: 0.5 to 24 in steps of 0.5
  --bid <yuan>         控成本追投 (直播间成交) only: 我的出价, yuan per 成交 (0.1 to 10000, at most two decimals)
  --roi <n>            控成本追投 (净成交ROI) only: 净成交ROI目标 (0.01 to 100, at most two decimals). Changing EcpRoi2Goal is inferred from the modal's code and the 2026-12-07
                       budget-only capture (not yet seen on the wire — verify on the real platform after broadcast)
  --videos <id,…>      video tasks only (Mids): replace the task's video material list with 1 to ${MAX_VIDEOS} video materialIds (comma-separated; the same id twice,
                       the plan's id or the task's id is a usage error; BLOCKED on live-room AggregateCids tasks). The list is compared with ALL the task's videos (the 调控失效 ones too);
                       a video the task does not carry yet is asked of the video picker first (material list-optional) and BLOCKS when it cannot be boosted
                       At least one of the five; what is left out is sent as the task has it. --duration, --bid and --roi are mutually exclusive, and an option of another mode/goal BLOCKS the task.
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the 调控 tab's row icon 「编辑任务」 — the task modal in its Edit mode, with the requested fields changed and everything else sent again as the task has it. This SPENDS MONEY
when the budget goes up: the 调控预算 is additional to the plan's budget (and for 控成本追投 it is a DAILY budget with no end).
One request per run: POST ${UPDATE_PATH}
  放量追投:             { MarGoal: ${MAR_GOAL_LIVE}, PrimaryAID: <plan id>, AssistTaskID: <task id>, Scene: ${SCENE_HEAT}, SmartBidType: ${SMART_BID.nobid}, <materials>, Budget (yuan × 100000), Duration (hours × 3600), Name }
  控成本 · 直播间成交:   { MarGoal: ${MAR_GOAL_LIVE}, PrimaryAID: <plan id>, AssistTaskID: <task id>, Scene: ${SCENE_HEAT}, SmartBidType: ${SMART_BID.custom}, <materials>, ExternalAction: ${EXTERNAL_ACTION_DEAL}, DeepExternalAction: 0, Budget, Bid, Name, Audience }
  控成本 · 净成交ROI:    { MarGoal: ${MAR_GOAL_LIVE}, PrimaryAID: <plan id>, AssistTaskID: <task id>, Scene: ${SCENE_HEAT}, SmartBidType: ${SMART_BID.custom}, <materials>, ExternalAction: ${EXTERNAL_ACTION_DEAL}, DeepExternalAction: ${DEEP_EXTERNAL_ACTION_NET_ROI}, EcpRoi2Goal, Budget, Name, Audience }
  <materials>: AggregateCids [ids] | Mids [ids], VideoLegoMids [ids] — the task's own materials, as its row carries them (a video marked 调控失效 is left out, as the modal leaves it out)
Audience (控成本 only): the row's own audience with top-level keys capitalised (in row order; qcLimitedRegion only when the row carries it), then trailing keys as the modal's Edit mode sends them:
  - EcomGuestType is omitted when 0 (不限) and appended when 1 (店铺新客); GuestShopID is Create-only and is NOT sent in Edit mode; other values of ecomGuestType BLOCK.
  - OwnAwemeNumber (排除本号粉丝) is appended last when the row carries it.
Wire evidence:
  - 控成本 · 直播间成交: SEEN ON THE WIRE (the page's own, 2026-12-02: four tasks with a 抖音达人 audience, three live-room and one video, each accepted and read back); a 直播间成交 task without
    抖音达人 keys follows the same rule (warned). Rules: bid 0.1 to 10000 and not above the budget (「出价不能高于预算」); with the account flag ${FLAGS.quota} on (GET get-whitelist,
    read for a 直播间成交 task) the budget at least 5 × the bid (「预算建议高于5倍出价」), compared as the page compares it, in floating point (5 × 20.01 against 100.05 is refused).
  - NOT seen on the wire (evidence grade B, warned): replacing the videos (--videos), an Audience that carries CustomCrowdEnabled, live-room AggregateCids on 净成交ROI.
  - 控成本 · 净成交ROI (改预算): SEEN ON THE WIRE (the page's own, 2026-12-07: one video task with EcomGuestType 1 and OwnAwemeNumber, no GuestShopID, Budget changed with EcpRoi2Goal unchanged,
    answered status_code 0). Editing EcpRoi2Goal (--roi) and live-room AggregateCids on 净成交ROI follow the modal's code (index~161) and have NOT been seen on the wire (evidence grade B / warned).
  - The platform's daily 控成本追投 total budget limit (get-assist-task-total-budget) and ROI suggestion upper bound (roi2-goal/batch-get-suggestion) are not pre-read here; the platform decides.
    The platform takes the 成本保障 from a task whose bid was changed more than twice in a day, and frequent ROI edits may lose 保障资格 (the page also advises lowering ROI by at most 10% per step):
    this command warns and does not count or block.
The page's rules, judged before anything is sent: the budget at least 100 yuan (「预算需大于100元」), a change of it at least 10 yuan (「预算修改幅度不能小于10」), for 放量 not above the plan's own
budget (「不得超出全域投放预算」); the duration 0.5 to 24 hours in steps of 0.5; ROI goal 0.01 to 100 with at most two decimals (「支持范围: 0.01-100，最多两位小数」). The modal's text check of the
(unchanged) name is not repeated.
Before the write (a preview too) the plan's detail and its task list are read (qianchuan heat-tasks' requests, today, every status including deleted, narrowed to this task). BLOCKED, nothing sent: a task the list
does not hold; a row that is not a 素材追投 task as the tab knows one; a deleted or an ended task (调控结束: create a new one with qianchuan heat-start); a 控成本追投 task of a goal other
than 直播间成交 or 净成交ROI (e.g. 支付ROI), or whose audience carries a key (or ecomGuestType other than 0 / 1) this command has not seen the modal send; an option for another mode or goal
(--bid / --roi for 放量, --duration for 控成本, --roi for 直播间成交, --bid for 净成交ROI); a task whose row carries no budget, start/end time (放量), bid (直播间成交), or ecpRoi2Goal (净成交ROI),
or a duration that is not whole half hours while --duration is not given, or an ecpRoi2Goal outside 0.01–100 / >2 decimals while --roi is not given; materials that are neither all live-room items nor
all videos, or no usable one; the row's edits disabled (operation.editOperation.editable false, with the platform's msg), its 「编辑任务」 flag not visible and editable, or an operation block
that carries no "edit" flag (the row shows no 编辑任务 icon then). A row that carries no operation block at all leaves it unknown: said on stderr and in "warnings", and the platform decides.
A task that already has the requested values needs nothing (NO_CHANGE_NEEDED).
The answer: success is status_code 0 only (what the page reads); a data.failedReason (per video) is shown as "failedVideos". The read-back is the same list again — patient: after 2.5, 4 and
6 seconds while the task does not read the requested values yet (reads only; the write is never sent again). VERIFIED_SUCCESS only when the task then reads the requested budget and
duration / bid / ROI (and videos). What the request sends again unchanged must not have moved — the name, the mode, the goal, without --videos the materials, for 控成本 the audience
(compared by a normalisation never checked against a real read-back: an equivalent audience in another form would read as moved) — else CHANGED_WITH_SIDE_EFFECT (exit 1). Anything else
is ACCEPTED_UNVERIFIED (acknowledged) or INDETERMINATE (the answer was lost): read qianchuan heat-tasks --status all-including-deleted and look at the task in the 调控 tab before doing
anything else. "restore" is empty on purpose: to put a task back, run this command again with the values "task" shows (what it read before the write).

Availability (four levels): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform; (3) real execution authorized: NO; (4) really run and
read back: 放量 only (控成本 直播间成交 and 净成交ROI: NO). Evidence: grade A for 控成本 直播间成交 (2026-12-02 captures) and 净成交ROI budget edit (2026-12-07 capture); grade B for 放量 (uni-pmc
as served 2026-12-02) and for changing 净成交ROI's EcpRoi2Goal (inferred from modal code + 2026-12-07 capture; never seen on the wire). A result that a read-back cannot confirm is
ACCEPTED_UNVERIFIED or INDETERMINATE, never VERIFIED_SUCCESS.
${OUTCOMES_HELP}`;

const digits = (v) => (typeof v === 'string' && /^\d{1,32}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v >= 0 ? String(v) : null);
const hoursText = (seconds) => (seconds % 3600 === 0 ? String(seconds / 3600) : (seconds / 3600).toFixed(4).replace(/0+$/, ''));
const isNetRoiGoal = (goal) => goal?.externalAction === EXTERNAL_ACTION_DEAL && goal?.deepExternalAction === DEEP_EXTERNAL_ACTION_NET_ROI;

/** A task row's ecpRoi2Goal (positive number or numeric text) as { number, text }, else null. */
export function roiGoalOf(v) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return { number: v, text: String(v) };
    if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) {
        const number = Number(v);
        if (Number.isFinite(number) && number > 0) return { number, text: String(number) };
    }
    return null;
}

/**
 * What this command reads of a task: { budgetUnits (digits or null), seconds (endTime − startTime, a whole number or null) } — the two values the modal starts its Edit mode from.
 * A task the list does not hold is null.
 */
export function editFacts(entry) {
    if (entry === null) return null;
    const ad = entry.raw?.ad ?? {};
    const budgetUnits = digits(ad.budget);
    const start = digits(ad.startTime);
    const end = digits(ad.endTime);
    const span = start !== null && end !== null ? Number(BigInt(end) - BigInt(start)) : null;
    return { budgetUnits, seconds: span !== null && Number.isSafeInteger(span) && span > 0 ? span : null };
}

/** The value a run compares: "budget <yuan> yuan, <hours> h", from digits of 1/100000 yuan and seconds; an unknown part reads "unknown". */
export const editWords = (budgetUnits, seconds) => `budget ${budgetUnits === null ? 'unknown' : unitsToYuan(budgetUnits)} yuan, ${seconds === null ? 'unknown' : hoursText(seconds)} h`;

export const videoKey = (ids) => [...new Set(ids.map(String))].sort().join(',');

export function editValue(entry, includeVideos = false) {
    if (entry === null) return NOT_LISTED;
    const f = editFacts(entry);
    let base;
    if (entry.row?.mode?.code === MODES.custom.code) {
        if (isNetRoiGoal(entry.row?.goal)) {
            const roi = roiGoalOf(entry.raw?.ad?.ecpRoi2Goal);
            base = netRoiWords(f.budgetUnits, roi === null ? null : roi.text);
        } else {
            base = customWords(f.budgetUnits, digits(entry.raw?.ad?.bid));
        }
    } else {
        base = editWords(f.budgetUnits, f.seconds);
    }
    if (!includeVideos) return base;
    // with --videos the list is ALL the row's videos (the 调控失效 ones too): what --videos is compared with, and what the read-back must show gone
    const all = allVideoIds(entry);
    return `${base}, videos ${all === null ? 'unknown' : videoKey(all)}`;
}

/** Every video of the row's material list (materialId as text, "(no id)" for one without a usable id; the ones marked 调控失效 included), or null when the list is absent, empty, or not all videos. */
export function allVideoIds(entry) {
    const list = entry?.raw?.materialList;
    if (!Array.isArray(list) || list.length === 0) return null;
    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (!list.every((m) => isObj(m) && isObj(m.videoMaterial))) return null;
    const ids = list.map((m) => (typeof m.materialId === 'string' && /^\d{1,32}$/.test(m.materialId) ? m.materialId.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(m.materialId) && m.materialId > 0 ? String(m.materialId) : null));
    return ids.map((id) => id ?? '(no id)');
}

/**
 * The row's audience as the read-back compares it (see the header: a normalisation never checked against a real read-back): the keys the modal sends, sorted, with ecomGuestType 0,
 * customCrowdEnabled 0 and empty values read as absent. A row without an audience object reads "(none)".
 */
export function audienceKey(entry) {
    const a = entry?.raw?.ad?.audience;
    if (a === null || typeof a !== 'object' || Array.isArray(a)) return '(none)';
    const kept = {};
    for (const k of [...AUDIENCE_SENT, ...AUDIENCE_TRAILING, 'customCrowdEnabled'].sort()) {
        if (!Object.hasOwn(a, k)) continue;
        const v = a[k];
        if (v === undefined || v === null || v === '') continue;
        if ((k === 'ecomGuestType' || k === 'customCrowdEnabled') && v === 0) continue;
        kept[k] = v;
    }
    return JSON.stringify(kept);
}

/**
 * What the read-back compares of a task (plain values only): `value` (editValue) and what the request sends again unchanged — the name, the mode, the goal; without --videos the materials
 * as the modal would send them (editMaterials: the 调控失效 videos left out; NOT carried when the row's list cannot be read, so that it is "could not be checked", not "moved"); for a
 * 控成本 task the audience (audienceKey).
 */
export function editState(entry, includeVideos = false) {
    const { row } = entry;
    const state = { value: editValue(entry, includeVideos), name: row.name ?? null, modeCode: row.mode.code ?? null, goalCode: row.goal.code ?? null };
    if (!includeVideos) {
        const mat = editMaterials(entry);
        if (!mat.problem) state.materialsKey = `${mat.key} ${videoKey(mat.ids)}`;
    }
    if (row.mode.code === MODES.custom.code) state.audienceKey = audienceKey(entry);
    return state;
}

/** The fields of editState a run watches (runWritePlan's watchFields). */
export const watchedFields = (includeVideos, custom) => ['name', 'modeCode', 'goalCode', ...(includeVideos ? [] : ['materialsKey']), ...(custom ? ['audienceKey'] : [])];

/** The value a run compares for a 控成本 (直播间成交) task: "budget <yuan> yuan, bid <yuan> yuan". */
export const customWords = (budgetUnits, bidUnits) => `budget ${budgetUnits === null ? 'unknown' : unitsToYuan(budgetUnits)} yuan, bid ${bidUnits === null || bidUnits === '0' ? 'unknown' : unitsToYuan(bidUnits)} yuan`;

/** The value a run compares for a 控成本 (净成交ROI) task: "budget <yuan> yuan, ROI <n>". */
export const netRoiWords = (budgetUnits, roiText) => `budget ${budgetUnits === null ? 'unknown' : unitsToYuan(budgetUnits)} yuan, ROI ${roiText === null ? 'unknown' : roiText}`;

/** The audience keys kept in the row's own order (capitalised) in Edit mode. */
export const AUDIENCE_SENT = Object.freeze(['gender', 'awemeFanTimeScope', 'age', 'district', 'locationType', 'awemeFanAccounts', 'awemeFanBehaviors', 'autoExtendEnabled', 'qcLimitedRegion', 'audienceType']);
/**
 * Audience keys that the modal's Edit init (`et`, index~161 @20015) lifts out and re-attaches at the tail in fixed order:
 * `ecomGuestType` is omitted when 0 (不限) and appended when 1 (店铺新客; GuestShopID is Create-only, @26249);
 * `ownAwemeNumber` (排除本号粉丝) is appended last when present (`filterOwnAweme: 1` → `ownAwemeNumber`, @26280).
 */
export const AUDIENCE_TRAILING = Object.freeze(['ecomGuestType', 'ownAwemeNumber']);

/** The Edit body's `Audience` from the row's own `audience`: { audience, fans, shopNewCustomer, excludeOwnFans } or { problem }. */
export function customAudience(entry) {
    const a = entry.raw?.ad?.audience;
    if (a === null || typeof a !== 'object' || Array.isArray(a)) return { problem: 'its row carries no audience: the modal sends the task\'s audience again' };
    const strange = Object.keys(a).filter((k) => !AUDIENCE_SENT.includes(k) && !AUDIENCE_TRAILING.includes(k) && k !== 'customCrowdEnabled');
    if (strange.length) return { problem: `its audience carries ${strange.map((k) => JSON.stringify(k.slice(0, 40))).join(', ')}, which this command has not seen the modal send back` };
    const kept = {};
    for (const [k, v] of Object.entries(a)) {
        if (k === 'customCrowdEnabled') {
            if (v !== 0 && v !== undefined && v !== null) {
                return { problem: `its audience carries customCrowdEnabled ${JSON.stringify(v)}: only 0 (未开启自定义人群包) is supported in Edit` };
            }
            if (v === 0) kept.customCrowdEnabled = 0;
        } else if (AUDIENCE_SENT.includes(k)) {
            kept[k] = v;
        }
    }
    let shopNewCustomer = false;
    if (Object.hasOwn(a, 'ecomGuestType') && a.ecomGuestType !== undefined && a.ecomGuestType !== null && a.ecomGuestType !== ECOM_GUEST_TYPE.none) {
        if (a.ecomGuestType !== ECOM_GUEST_TYPE.shop) {
            return { problem: `its audience carries ecomGuestType ${JSON.stringify(a.ecomGuestType)}: only 0 (不限) and 1 (店铺新客) have been seen in Edit` };
        }
        kept.ecomGuestType = ECOM_GUEST_TYPE.shop;
        shopNewCustomer = true;
    }
    let excludeOwnFans = false;
    if (Object.hasOwn(a, 'ownAwemeNumber') && a.ownAwemeNumber !== undefined && a.ownAwemeNumber !== null && a.ownAwemeNumber !== '') {
        const v = a.ownAwemeNumber;
        const ok = (typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v)) || (Number.isSafeInteger(v) && v > 0);
        if (!ok) return { problem: 'its audience carries an unusable ownAwemeNumber' };
        kept.ownAwemeNumber = v;
        excludeOwnFans = true;
    }
    return { audience: capitalised(kept), fans: Object.hasOwn(a, 'awemeFanAccounts'), shopNewCustomer, excludeOwnFans };
}

/**
 * The body of the modal's Edit submit for a 控成本追投 task of a live plan, in the captured key order (see the header):
 *   goal 'deal' (default): ExternalAction 169, DeepExternalAction 0, Budget, Bid, Name, Audience
 *   goal 'net-roi':        ExternalAction 169, DeepExternalAction 576, EcpRoi2Goal, Budget, Name, Audience (no Bid, no GuestShopID)
 */
export function customBody({ planId, taskId, goal = 'deal', materials, budgetUnits, bidUnits = null, roi = null, name, audience }) {
    const idText = (v) => typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v);
    if (!idText(planId) || !idText(taskId)) throw new TypeError('customBody: planId and taskId must be ids as text');
    if (goal !== 'deal' && goal !== 'net-roi') throw new TypeError('customBody: goal is deal or net-roi');
    if (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0) throw new TypeError('customBody: budgetUnits must be a whole number above 0');
    if (goal === 'deal') {
        if (!Number.isSafeInteger(bidUnits) || bidUnits <= 0) throw new TypeError('customBody: bidUnits must be a whole number above 0');
        if (roi !== null) throw new TypeError('customBody: a deal task has no roi');
    } else {
        if (typeof roi !== 'number' || !Number.isFinite(roi) || roi < ROI_MIN || roi > ROI_MAX) throw new TypeError('customBody: a net-roi task needs roi (0.01 to 100)');
        if (bidUnits !== null) throw new TypeError('customBody: a net-roi task has no bidUnits');
    }
    if (typeof name !== 'string' || name === '') throw new TypeError('customBody: name must be text');
    if (materials?.key !== 'Mids' && materials?.key !== 'AggregateCids') throw new TypeError('customBody: materials is { key: "Mids" | "AggregateCids", ids }');
    if (audience === null || typeof audience !== 'object' || Array.isArray(audience)) throw new TypeError('customBody: audience is the capitalised object');
    const body = { MarGoal: MAR_GOAL_LIVE, PrimaryAID: planId, AssistTaskID: taskId, Scene: SCENE_HEAT, SmartBidType: SMART_BID.custom };
    if (materials.key === 'Mids') { body.Mids = [...materials.ids]; body.VideoLegoMids = [...materials.ids]; } else body.AggregateCids = [...materials.ids];
    body.ExternalAction = EXTERNAL_ACTION_DEAL;
    if (goal === 'net-roi') {
        body.DeepExternalAction = DEEP_EXTERNAL_ACTION_NET_ROI;
        body.EcpRoi2Goal = roi;
        body.Budget = budgetUnits;
    } else {
        body.DeepExternalAction = 0;
        body.Budget = budgetUnits;
        body.Bid = bidUnits;
    }
    body.Name = name;
    body.Audience = audience;
    return body;
}

/** --bid as the modal judges it without a read: at most two decimals, 0.1 to 10000 yuan. */
export function parseEditBid(value) {
    const bid = parseYuan(value, { label: '--bid', maxDecimals: 2 });
    if (bid.units < BID_MIN_UNITS) throw usageError('--bid is below 0.1 yuan (the page: "出价不能低于0.1元")');
    if (bid.units > BID_MAX_UNITS) throw usageError('--bid is above 10000 yuan (the page: "出价不能高于10,000元")');
    return bid;
}

/** --roi as the modal judges it without a read (validator `q`, index~161 @17663): at most two decimals, 0.01 to 100. */
export function parseEditRoi(value) {
    if (value === undefined || value === '') throw usageError('--roi must be a 净成交ROI goal (0.01 to 100, at most two decimals; the page: "请输入期望的ROI目标")');
    return parseHeatRoi(value);
}

/** Resolve materials for Edit: keep the row's materials unless --videos is given (video tasks only). */
function resolveEditMaterials(entry, wantVideos) {
    const current = editMaterials(entry);
    if (wantVideos === null) return { materials: current, videosChanged: false };
    if (current.key === 'AggregateCids') {
        return { materials: { problem: 'is a 直播间画面 task (AggregateCids): --videos applies only to video tasks' }, videosChanged: false };
    }
    // compared with ALL the row's videos, the 调控失效 ones included (editMaterials leaves those out): naming only the healthy ones is a change — it removes the failed ones
    const all = allVideoIds(entry);
    if (all === null) return { materials: current, videosChanged: false };
    return { materials: { key: 'Mids', ids: wantVideos }, videosChanged: videoKey(all) !== videoKey(wantVideos) };
}

/** The three readings of the row's 「编辑任务」 flag (as heat-switch.mjs reads its own key): no operation block — unknown, warned; a block without the key — BLOCKED; a key not visible and editable — BLOCKED. */
function editFlagChecks(row, taskId, planId, { blocked, warnings }) {
    if (row.operations === null) {
        warnings.push('the task\'s row carries no 编辑任务 flag (assistTaskInfoMap[2].operation.edit: the row carries no operation flags at all): whether the tab offers the edit is unknown; the platform decides');
        return;
    }
    if (!Object.hasOwn(row.operations, 'edit')) {
        blocked.push(`the tab does not offer 编辑任务 for task ${taskId} (assistTaskInfoMap[2].operation carries no "edit" flag): nothing is sent`);
        return;
    }
    const flag = row.operations.edit;
    if (flag.visible !== true || flag.editable !== true) {
        const reason = flag.reason === null ? 'no reason given' : `the platform's reason: ${safeText(flag.reason, [taskId, planId]).slice(0, 200)}`;
        blocked.push(`the tab ${flag.visible !== true ? 'does not offer' : 'disables'} 编辑任务 for task ${taskId} (operation.edit: visible ${flag.visible}, editable ${flag.editable}; ${reason}; the row offers it only when both are true): nothing is sent`);
    }
}

/** editChecks for a 控成本追投 task (直播间成交 or 净成交ROI): the same shape, with target and the audience. */
function customChecks(entry, taskId, planId, want, quotaFlag) {
    const { row } = entry;
    const stop = (reason) => ({ noChange: false, warnings: [], blocked: [reason], target: null, materials: null });
    if (want.duration !== null) return stop(`task ${taskId} is a 控成本追投 task: it has no 调控时长 (it runs until it is ended) — leave --duration out; nothing is sent`);
    const ad = entry.raw?.ad ?? {};
    const deal = row.goal.externalAction === EXTERNAL_ACTION_DEAL && (row.goal.deepExternalAction ?? 0) === 0;
    const netRoi = isNetRoiGoal(row.goal);
    if (!deal && !netRoi) {
        // the goal's NAME is 直播间成交 for externalAction 169 with any deepExternalAction this tool does not know (heat-tasks-common.mjs goalCode): the codes say what the row carries
        const codes = `externalAction ${row.goal.externalAction ?? 'none'}, deepExternalAction ${row.goal.deepExternalAction ?? 'none'}`;
        const goal = row.goal.code === EXTERNAL_ACTION_DEAL
            ? `whose goal carries ${codes}, which this command has not seen (it edits deepExternalAction 0 直播间成交 and ${DEEP_EXTERNAL_ACTION_NET_ROI} 净成交ROI)`
            : `of the goal ${row.goal.name ?? 'unknown'}, not 直播间成交 or 净成交ROI (${codes})`;
        return stop(`task ${taskId} is a 控成本追投 task ${goal}: the modal's Edit body for it was never seen; nothing is sent`);
    }
    if (deal && want.roi !== null) return stop(`task ${taskId} is a 控成本追投 (直播间成交) task: it has a bid, not an ROI goal — leave --roi out; nothing is sent`);
    if (netRoi && want.bid !== null) return stop(`task ${taskId} is a 控成本追投 (净成交ROI) task: it has an ROI goal (--roi), not a bid — leave --bid out; nothing is sent`);
    const blocked = [];
    const warnings = [];
    const budgetUnits = digits(ad.budget);
    if (budgetUnits === null) blocked.push(`the row of task ${taskId} carries no budget: the modal's Edit mode starts from it`);
    const bidUnits = deal ? digits(ad.bid) : null;
    const currentRoi = netRoi ? roiGoalOf(ad.ecpRoi2Goal) : null;
    if (deal && (bidUnits === null || bidUnits === '0')) blocked.push(`the row of task ${taskId} carries no bid: the modal sends it again`);
    if (netRoi && currentRoi === null) blocked.push(`the row of task ${taskId} carries no ROI goal (ecpRoi2Goal): the modal sends it again`);
    if (typeof row.name !== 'string' || row.name === '') blocked.push(`the row of task ${taskId} carries no name: the modal sends it again`);
    if (blocked.length) return { noChange: false, warnings, blocked, target: null, materials: null };
    const wantVideos = want.videos ?? null;
    const mat = resolveEditMaterials(entry, wantVideos);
    const target = netRoi
        ? { budgetUnits: want.budget === null ? budgetUnits : want.budget.unitsText, roi: want.roi === null ? currentRoi : want.roi, ...(wantVideos !== null ? { videos: wantVideos } : {}) }
        : { budgetUnits: want.budget === null ? budgetUnits : want.budget.unitsText, bidUnits: want.bid === null ? bidUnits : String(want.bid.units), ...(wantVideos !== null ? { videos: wantVideos } : {}) };
    const unchanged = !mat.materials.problem && !mat.videosChanged && (netRoi
        ? target.budgetUnits === budgetUnits && target.roi.text === currentRoi.text
        : target.budgetUnits === budgetUnits && target.bidUnits === bidUnits);
    if (unchanged) return { noChange: true, warnings, blocked, target, materials: null, custom: true, goal: netRoi ? 'net-roi' : 'deal', roiChanged: false, videosChanged: false };
    const diff = BigInt(target.budgetUnits) - BigInt(budgetUnits);
    const step = diff < 0n ? -diff : diff;
    if (BigInt(target.budgetUnits) < BigInt(100 * UNITS_PER_YUAN)) blocked.push(`the task's budget would be ${unitsToYuan(target.budgetUnits)} yuan, below 100 (the page: 预算需大于100元)`);
    if (step !== 0n && step < BigInt(MIN_BUDGET_STEP_UNITS)) blocked.push(`the budget would change by ${unitsToYuan(step.toString())} yuan (${unitsToYuan(budgetUnits)} → ${unitsToYuan(target.budgetUnits)}): the page refuses a change smaller than 10 yuan (预算修改幅度不能小于10)`);
    if (deal) {
        // the page's own arithmetic on the same texts (index~160 @15292 `R`, as heat-bid.mjs bidChecks runs it): `Number(bid) > Number(budget)` always, and `5*Number(bid) > Number(budget)`
        // in floating point ONLY with the account flag live_r2_assist_task_material_heat_quota — so 20.01 against 100.05 is refused exactly where the page refuses it
        const bid = { text: unitsToYuan(target.bidUnits) };
        const budget = { text: unitsToYuan(target.budgetUnits) };
        if (Number(bid.text) > Number(budget.text)) blocked.push(`the bid ${bid.text} yuan is above the budget ${budget.text} yuan: the page refuses it (出价不能高于预算) — nothing is sent`);
        else if (quotaFlag === true) {
            const problem = bidQuotaProblem(bid, budget);
            if (problem !== null) blocked.push(`${problem} — nothing is sent`);
        }
    }
    if (netRoi && (target.roi.number < ROI_MIN || target.roi.number > ROI_MAX || !/^\d+(\.\d{1,2})?$/.test(target.roi.text))) {
        blocked.push(`the task's ROI goal reads ${target.roi.text}, not 0.01 to 100 with at most two decimals (the page: 支持范围: 0.01-100，最多两位小数): give --roi`);
    }
    const materials = mat.materials;
    if (materials.problem) blocked.push(`task ${taskId}: ${materials.problem}; nothing is sent`);
    const audience = customAudience(entry);
    if (audience.problem) blocked.push(`task ${taskId}: ${audience.problem}; nothing is sent`);
    const edit = row.editOperation;
    if (edit !== null && edit.editable === false) {
        blocked.push(`the tab disables the edits of task ${taskId} (operation.editOperation.editable false; ${edit.msg === null ? 'no reason given' : `the platform's msg: ${safeText(edit.msg, [taskId, planId]).slice(0, 200)}`}): nothing is sent`);
    }
    editFlagChecks(row, taskId, planId, { blocked, warnings });
    const customCrowd = !audience.problem && Object.hasOwn(audience.audience, 'CustomCrowdEnabled');
    if (customCrowd) warnings.push('the task\'s audience carries customCrowdEnabled 0: it is sent back as CustomCrowdEnabled 0, a key that was not in any captured Edit body (not seen on the wire)');
    const roiChanged = netRoi && target.roi.text !== currentRoi.text;
    if (deal && !audience.problem && !audience.fans) warnings.push('a 控成本 task without a 抖音达人 audience: its Audience follows the rule read from the captured bodies (the row\'s audience without ecomGuestType) but was not itself seen on the wire');
    if (deal && target.bidUnits !== bidUnits) warnings.push('the bid changes: the platform takes the 成本保障 from a task whose bid was changed more than twice in a day (this command does not count the changes)');
    if (netRoi && !materials.problem && materials.key === 'AggregateCids') {
        warnings.push('a 控成本 · 净成交ROI task on the live-room material (AggregateCids): follows the modal\'s shared material formatter (captured on 直播间成交 tasks), but was not itself seen on the wire for 净成交ROI');
    }
    if (roiChanged) {
        warnings.push('the ROI goal changes: editing EcpRoi2Goal via update-uni-prom-assist-task is inferred from the 2026-12-07 budget-only capture and modal code (not yet seen on the wire — verify on the real platform after broadcast); roi2-goal/batch-get-suggestion (roi2UpperBound) is not pre-read here');
        warnings.push(`the ROI goal changes (${currentRoi.text} → ${target.roi.text}): frequent ROI edits may lose 成本保障 / 保障资格${target.roi.number < currentRoi.number ? '; when lowering ROI, the page advises steps of at most 10%' : ''}`);
    }
    if (mat.videosChanged) {
        warnings.push(`the video list changes (${wantVideos.length} video(s)): replacing Mids/VideoLegoMids via update-uni-prom-assist-task follows the task modal's Edit submit`);
    }
    return {
        noChange: false, warnings, blocked, target, materials: materials.problem ? null : materials, audience: audience.problem ? null : audience.audience,
        custom: true, goal: netRoi ? 'net-roi' : 'deal', roiChanged, videosChanged: mat.videosChanged, customCrowd,
    };
}

/**
 * The materials of the edit body from the row's own material list (as the platform sent it): { key: 'AggregateCids', ids } for live-room items, { key: 'Mids', ids } for videos (the ones
 * that carry a `hint` left out, as the modal's Edit mode leaves them out), or { problem }.
 */
export function editMaterials(entry) {
    const list = entry.raw?.materialList;
    if (!Array.isArray(list) || list.length === 0) return { problem: 'its row carries no material list' };
    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const kinds = new Set(list.map((m) => (isObj(m?.videoMaterial) ? 'video' : isObj(m?.roomMaterial) ? 'room' : 'unknown')));
    if (kinds.size !== 1 || kinds.has('unknown')) return { problem: `its materials are not all live-room items or all videos (${[...kinds].join(', ')}): which of the two the modal would be opened with is not known` };
    const usable = kinds.has('video') ? list.filter((m) => !isObj(m.hint)) : list;
    const ids = usable.map((m) => m.materialId);
    const idOk = (v) => (typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v)) || (Number.isSafeInteger(v) && v > 0);
    if (ids.length === 0) return { problem: 'every video of the task is marked 调控失效: the modal would have no material to send' };
    if (!ids.every(idOk)) return { problem: 'a material of its row carries no usable materialId' };
    return { key: kinds.has('video') ? 'Mids' : 'AggregateCids', ids };
}

/** The body of the modal's Edit submit for a 放量追投 task of a live plan, in the page's key order (see the header). */
export function editBody({ planId, taskId, materials, budgetUnits, durationSeconds, name }) {
    const idText = (v) => typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v);
    if (!idText(planId) || !idText(taskId)) throw new TypeError('editBody: planId and taskId must be ids as text');
    if (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0) throw new TypeError('editBody: budgetUnits must be a whole number above 0');
    if (!Number.isSafeInteger(durationSeconds) || durationSeconds <= 0) throw new TypeError('editBody: durationSeconds must be a whole number above 0');
    if (typeof name !== 'string' || name === '') throw new TypeError('editBody: name must be text');
    if (materials?.key !== 'Mids' && materials?.key !== 'AggregateCids') throw new TypeError('editBody: materials is { key: "Mids" | "AggregateCids", ids }');
    const body = { MarGoal: MAR_GOAL_LIVE, PrimaryAID: planId, AssistTaskID: taskId, Scene: SCENE_HEAT, SmartBidType: SMART_BID.nobid };
    if (materials.key === 'Mids') { body.Mids = [...materials.ids]; body.VideoLegoMids = [...materials.ids]; } else body.AggregateCids = [...materials.ids];
    body.Budget = budgetUnits;
    body.Duration = durationSeconds;
    body.Name = name;
    return body;
}

/**
 * Why a task is not edited by this run, the warnings, and what would be sent: `want` is { budget, duration, bid, roi, videos }, `planBudgetUnits` the plan's own budget (digits) or null,
 * `quotaFlag` the account's flag live_r2_assist_task_material_heat_quota (true turns the 5 × bid rule on; anything else leaves it off, as the page reads an absent flag).
 * @returns {{ blocked: string[], warnings: string[], noChange: boolean, target: object | null, materials: object | null }}
 */
export function editChecks(entry, listing, taskId, planId, want, planBudgetUnits, { quotaFlag = null } = {}) {
    const stop = (reason) => ({ noChange: false, warnings: [], blocked: [reason], target: null, materials: null });
    if (entry === null) return stop(notListedReason(taskId, planId, listing));
    const { row } = entry;
    const unknown = unrecognisedReason(taskId, row);
    if (unknown !== null) return stop(unknown);
    if (row.status.code === DELETED_CODE) return stop(`task ${taskId} reads as deleted (已删除): there is nothing to edit`);
    if (row.status.group === 'ended') return stop(`task ${taskId} reads 调控结束: an ended task is not edited — create a new one (qianchuan heat-start); nothing is sent`);
    if (row.mode.code === MODES.custom.code) return customChecks(entry, taskId, planId, want, quotaFlag);
    if (row.mode.code !== MODES.nobid.code) return stop(`task ${taskId} is a task of another mode, neither 放量追投 nor 控成本追投: nothing is sent`);
    if (want.bid !== null) return stop(`task ${taskId} is a 放量追投 task: it has no bid — leave --bid out; nothing is sent`);
    if (want.roi !== null) return stop(`task ${taskId} is a 放量追投 task: it has no ROI goal — leave --roi out; nothing is sent`);
    const facts = editFacts(entry);
    const blocked = [];
    const warnings = [];
    if (facts.budgetUnits === null) blocked.push(`the row of task ${taskId} carries no budget: the modal's Edit mode starts from it`);
    if (facts.seconds === null) blocked.push(`the row of task ${taskId} carries no start and end time: the modal's Edit mode reads the duration from them`);
    if (typeof row.name !== 'string' || row.name === '') blocked.push(`the row of task ${taskId} carries no name: the modal sends it again`);
    if (blocked.length) return { noChange: false, warnings, blocked, target: null, materials: null };
    const wantVideos = want.videos ?? null;
    const mat = resolveEditMaterials(entry, wantVideos);
    const target = { budgetUnits: want.budget === null ? facts.budgetUnits : want.budget.unitsText, seconds: want.duration === null ? facts.seconds : want.duration.seconds, ...(wantVideos !== null ? { videos: wantVideos } : {}) };
    if (!mat.materials.problem && !mat.videosChanged && target.budgetUnits === facts.budgetUnits && target.seconds === facts.seconds) return { noChange: true, warnings, blocked, target, materials: null };
    // the page's rules of the two fields, in the modal's order (see the header)
    const diff = BigInt(target.budgetUnits) - BigInt(facts.budgetUnits);
    const step = diff < 0n ? -diff : diff;
    if (BigInt(target.budgetUnits) < BigInt(100 * UNITS_PER_YUAN)) blocked.push(`the task's budget would be ${unitsToYuan(target.budgetUnits)} yuan, below 100 (the page: 预算需大于100元)`);
    if (step !== 0n && step < BigInt(MIN_BUDGET_STEP_UNITS)) blocked.push(`the budget would change by ${unitsToYuan(step.toString())} yuan (${unitsToYuan(facts.budgetUnits)} → ${unitsToYuan(target.budgetUnits)}): the page refuses a change smaller than 10 yuan (预算修改幅度不能小于10)`);
    if (planBudgetUnits === null) blocked.push('the plan\'s detail carries no budget, which caps a 放量追投 budget (the page: 不得超出全域投放预算)');
    else if (BigInt(target.budgetUnits) > BigInt(planBudgetUnits)) blocked.push(`the 调控总预算 ${unitsToYuan(target.budgetUnits)} yuan is above the plan's own budget ${unitsToYuan(planBudgetUnits)} yuan (the page: 不得超出全域投放预算，请正确填写)`);
    if (target.seconds % 1800 !== 0 || target.seconds < 1800 || target.seconds > 24 * 3600) {
        blocked.push(`the task's duration reads ${hoursText(target.seconds)} hours, not whole half hours between 0.5 and 24 (the page: 调控时长范围0.5-24小时 / 需为0.5的整数倍): give --duration`);
    }
    const materials = mat.materials;
    if (materials.problem) blocked.push(`task ${taskId}: ${materials.problem}; nothing is sent`);
    if (mat.videosChanged) warnings.push(`the video list changes (${wantVideos.length} video(s)): replacing Mids/VideoLegoMids via update-uni-prom-assist-task follows the task modal's Edit submit`);
    const edit = row.editOperation;
    if (edit !== null && edit.editable === false) {
        blocked.push(`the tab disables the edits of task ${taskId} (operation.editOperation.editable false; ${edit.msg === null ? 'no reason given' : `the platform's msg: ${safeText(edit.msg, [taskId, planId]).slice(0, 200)}`}): nothing is sent`);
    }
    editFlagChecks(row, taskId, planId, { blocked, warnings });
    warnings.push('the modal\'s text check of the task\'s (unchanged) name is not repeated by this command');
    return { noChange: false, warnings, blocked, target, materials: materials.problem ? null : materials, videosChanged: mat.videosChanged };
}

/** What a result shows of a task. */
export const taskSummary = (entry) => (entry === null ? null : {
    id: entry.row.id, name: entry.row.name, status: entry.row.status, mode: entry.row.mode, goal: entry.row.goal, budgetYuan: entry.row.budgetYuan, bidYuan: entry.row.bidYuan,
    ecpRoi2Goal: entry.row.ecpRoi2Goal,
    durationHours: editFacts(entry).seconds === null ? null : hoursText(editFacts(entry).seconds), startTimeText: entry.row.startTimeText, endTimeText: entry.row.endTimeText,
    materials: entry.row.materials, editOperation: entry.row.editOperation,
    editFlag: entry.row.operations === null ? 'not carried' : Object.hasOwn(entry.row.operations, 'edit') ? entry.row.operations.edit : 'not carried',
});

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists; the account option first.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan the task belongs to', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.task === undefined || opts.task === '') throw usageError('--task is required: the 素材追投 task to edit (the "id" of a row of qianchuan heat-tasks)');
    const [taskId] = parseIdList(opts.task, { name: 'task', max: 1 });
    if (taskId === planId) throw usageError('--task names the plan\'s own id: give the id of one of its 素材追投 tasks (qianchuan heat-tasks lists them; a plan\'s budget is qianchuan plan-budget)');
    const given = (v) => v !== undefined;
    if (!given(opts.budget) && !given(opts.duration) && !given(opts.bid) && !given(opts.roi) && !given(opts.videos)) {
        throw usageError('give --budget <yuan>, --duration <hours> (放量追投), --bid <yuan> (控成本 · 直播间成交), --roi <n> (控成本 · 净成交ROI) and / or --videos <id,…> (video tasks): what the task should have (what is left out is sent as the task has it)');
    }
    if (given(opts.duration) && given(opts.bid)) throw usageError('--duration is a 放量追投 task\'s and --bid a 控成本追投 task\'s: a task has one of the two, give only that one');
    if (given(opts.duration) && given(opts.roi)) throw usageError('--duration is a 放量追投 task\'s and --roi a 控成本追投 (净成交ROI) task\'s: a task has one of the two, give only that one');
    if (given(opts.bid) && given(opts.roi)) throw usageError('--bid is a 控成本追投 (直播间成交) task\'s and --roi a 控成本追投 (净成交ROI) task\'s: a task has one of the two, give only that one');
    const want = {
        budget: given(opts.budget) ? parseHeatBudget(opts.budget, 'nobid') : null,
        duration: given(opts.duration) ? parseBoostDuration(opts.duration) : null,
        bid: given(opts.bid) ? parseEditBid(opts.bid) : null,
        roi: given(opts.roi) ? parseEditRoi(opts.roi) : null,
        videos: given(opts.videos) ? parseIdList(opts.videos, { name: 'videos', max: MAX_VIDEOS }) : null,
    };
    if (want.videos !== null && (want.videos.includes(planId) || want.videos.includes(taskId))) {
        throw usageError(`--videos names ${want.videos.includes(planId) ? 'the plan\'s' : 'the task\'s'} own id: give video materialIds (the "materials" of a row of qianchuan heat-tasks, or qianchuan plan-live-videos)`);
    }
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const day = beijingDate(0, ctx.now?.() ?? Date.now());
        const state = await readHeatPlan(t, account, planId, { allowOverall: true });
        const planBudgetUnits = digits(state.budget);
        // the one task, by its id (AssistTaskFilter.AssistTaskIDs, as heat-stop reads it): a plan with hundreds of past tasks is not paged through, before the write or after it. It asks
        // for WRITE_READ_METRICS, as the other heat writes do: the edit judges the row, not its numbers, and a metric group the account is not shown would stop the read otherwise.
        const read = (reuse) => readHeatTasks(t, account, { planId, day, status: ALL, taskIds: [taskId], pageSize: TARGET_PAGE_SIZE, maxPages: LIST_PAGES, metrics: WRITE_READ_METRICS, plan: state, allowOverall: true, ...reuse });
        const listing = await read({});
        const warnings = [];
        const before = findHeatTask(listing, taskId);
        // The 5 × bid rule is the account's (window.whiteList.live_r2_assist_task_material_heat_quota): read for a 控成本 · 直播间成交 task, as heat-bid reads it. A read that fails stops the run.
        const dealRow = before !== null && before.row.recognised && before.row.mode.code === MODES.custom.code
            && before.row.goal.externalAction === EXTERNAL_ACTION_DEAL && (before.row.goal.deepExternalAction ?? 0) === 0;
        let flags = dealRow ? await readWhitelist(t, account) : null;
        const quotaFlag = flags === null ? null : flagValue(flags, FLAGS.quota);
        const checks = editChecks(before, listing, taskId, planId, want, planBudgetUnits, { quotaFlag });
        const checked = { ...(dealRow ? { flags: { [FLAGS.quota]: quotaFlag }, fiveTimesBid: quotaFlag === true ? 'applied' : 'not applied (the account flag is not on)' } : {}) };
        // --videos: every video the task does not carry yet is asked of the video picker, with the plan's 抖音号 as heat-start reads it (the flags, the plan table's row). A video the task
        // already carries is not asked (see the header). A business refusal (PLATFORM_ERROR) of any of these reads — the whitelist, the plan table's row, the picker — BLOCKS, nothing is
        // sent; a wall, a login problem or an answer of another shape stops the run. A row the plan table's search does not find (or whose list-optional fails) only lacks the 抖音号: warned.
        if (want.videos !== null && checks.blocked.length === 0 && !checks.noChange) {
            const have = new Set(allVideoIds(before) ?? []);
            const added = want.videos.filter((id) => !have.has(id));
            if (added.length > 0) {
                const refused = (err) => err instanceof DyError && err.code === 'PLATFORM_ERROR';
                const cannot = (what, err) => `whether the ${added.length} new video(s) of --videos can be boosted could not be read (${what} was refused: ${masked(err.message).slice(0, 200)}): nothing is sent`;
                let awemeId = null;
                let rowRead = true;
                if (state.smartBidType === SMART_BID.custom || state.smartBidType === SMART_BID.nobid) {
                    try {
                        flags ??= await readWhitelist(t, account);
                        awemeId = (await readHeatRow(t, account, planId, { smartBidType: state.smartBidType, flags, day })).aweme?.id ?? null;
                    } catch (err) {
                        if (!refused(err)) throw err;
                        rowRead = false;
                        checks.blocked.push(cannot(flags === null ? 'get-whitelist' : 'the plan table\'s row (list-required)', err));
                    }
                }
                if (rowRead) {
                    if (awemeId === null) checks.warnings.push('the plan\'s 抖音号 could not be read from the plan table\'s row: the new videos were asked of the video picker without it (ObjectID "0")');
                    try {
                        const heat = await readVideoHeat(t, account, { planId, awemeId, videos: added, now: ctx.now?.() ?? Date.now() });
                        checked.videos = heat.videos;
                        for (const v of heat.videos) { const problem = videoProblem(v, want.videos.indexOf(v.materialId)); if (problem !== null) checks.blocked.push(`${problem}; nothing is sent`); }
                    } catch (err) {
                        if (!refused(err)) throw err;
                        checks.blocked.push(cannot('material list-optional', err));
                    }
                }
            }
        }
        for (const w of checks.warnings) { warnings.push(`task ${taskId}: ${w}`); ctx.note?.(`note: task ${taskId}: ${w}`); }
        const custom = checks.custom === true || (checks.target !== null && (Object.hasOwn(checks.target, 'bidUnits') || Object.hasOwn(checks.target, 'roi')));
        const netRoi = checks.goal === 'net-roi' || (checks.target !== null && Object.hasOwn(checks.target, 'roi'));
        const includeVideos = want.videos !== null;
        const baseDesired = checks.target === null ? null
            : netRoi ? netRoiWords(checks.target.budgetUnits, checks.target.roi.text)
                : custom ? customWords(checks.target.budgetUnits, checks.target.bidUnits)
                    : editWords(checks.target.budgetUnits, checks.target.seconds);
        const desired = baseDesired === null ? '(not decided)'
            : includeVideos ? `${baseDesired}, videos ${videoKey(checks.target.videos)}` : baseDesired;
        const kindLabel = netRoi ? '控成本追投 (净成交ROI)' : custom ? '控成本追投' : '放量追投';
        const currentValue = editValue(before, includeVideos);
        const plans = [{
            id: taskId, current: currentValue, desired, noChange: checks.noChange,
            ...(before === null ? {} : { watched: editState(before, includeVideos) }),
            ...(checks.blocked.length ? { blocked: checks.blocked } : {
                previewDetail: checks.noChange ? `task ${taskId} already reads ${desired}`
                    : `will edit ${kindLabel} task ${taskId} of plan ${planId} (编辑任务): ${currentValue} → ${desired}; ${includeVideos ? 'its videos are replaced as requested and ' : 'its materials, '}${custom ? 'its name and its audience' : 'its name'} are sent again as they are${checks.warnings.length ? ' — see warnings' : ''}`,
            }),
        }];
        const body = checks.blocked.length || checks.noChange ? null : netRoi ? customBody({
            planId, taskId, goal: 'net-roi', materials: checks.materials, budgetUnits: Number(checks.target.budgetUnits), roi: checks.target.roi.number, name: before.row.name, audience: checks.audience,
        }) : custom ? customBody({
            planId, taskId, goal: 'deal', materials: checks.materials, budgetUnits: Number(checks.target.budgetUnits), bidUnits: Number(checks.target.bidUnits), name: before.row.name, audience: checks.audience,
        }) : editBody({
            planId, taskId, materials: checks.materials, budgetUnits: Number(checks.target.budgetUnits), durationSeconds: checks.target.seconds, name: before.row.name,
        });
        let parts = null;
        const request = () => {
            parts = planWriteParts(account, UPDATE_PATH, body);
            return parts;
        };
        let lastRead = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            lastRead = await read({ config: listing.config });
            const map = new Map();
            for (const p of asked) { const again = findHeatTask(lastRead, p.id); if (again !== null) map.set(p.id, editState(again, includeVideos)); }
            return map;
        };
        // The platform's words for single videos (data.failedReason; the page marks them on a refusal) are reported, on a refusal and on an acknowledgement alike: they decide nothing.
        let failedVideos = [];
        const { flag: refusal, send } = watchRefusal(async () => {
            try {
                const sent = await sendWrite(t, site, buildPlanWrite(request()));
                failedVideos = failedVideosOf(sent.data?.failedReason);
                return sent;
            } catch (err) {
                if (err?.kind === 'refused') failedVideos = failedVideosOf(err.refusedData?.failedReason);
                throw err;
            }
        });
        // Several fields are written at once: a read-back that does not show the requested value yet (the old one, or only a part of the new one) is read again; so is one whose material
        // list cannot be read while the materials are watched. Reads only.
        const pending = (p, observed) => observed !== undefined && (observed.value !== p.desired || (!includeVideos && observed.materialsKey === undefined));
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'update-uni-prom-assist-task', attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseCreateAnswer,
            verify: patientVerify(readBackOnce, pending, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { reads = n; } }),
            readValue: (o) => o.value,
            watchFields: watchedFields(includeVideos, custom),
            restorable: false, maxTargets: 1,
        });
        const wrote = outcome.platformWrites > 0;
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        const after = lastRead === null ? null : findHeatTask(lastRead, taskId);
        const moved = after === null || before === null ? [] : ['name', 'mode', 'goal'].filter((k) => JSON.stringify(after.row[k]) !== JSON.stringify(before.row[k]));
        // What of THIS request no capture shows, whatever the grade of its kind: such a request is grade B.
        const unseen = [
            ...(checks.videosChanged === true ? ['a changed video list (--videos: Mids / VideoLegoMids other than the task\'s own)'] : []),
            ...(custom && checks.customCrowd === true ? ['an Audience that carries CustomCrowdEnabled'] : []),
            ...(netRoi && checks.materials?.key === 'AggregateCids' ? ['the live-room material (AggregateCids) on a 净成交ROI task'] : []),
        ];
        const lowered = (e) => (unseen.length === 0 ? e : { ...e, grade: 'B', seenOnTheWire: false, basis: `${e.basis}; NOT seen on the wire in this request: ${unseen.join('; ')}` });
        const evidence = parts === null ? null : lowered(netRoi ? (checks.roiChanged ? {
            grade: 'B', seenOnTheWire: false, caller: 'task modal (Edit mode)',
            basis: 'the 2026-12-07 capture of 控成本追投 · 净成交ROI changed Budget with EcpRoi2Goal unchanged; editing EcpRoi2Goal in the same update-uni-prom-assist-task field is inferred from that capture and the modal\'s code (uni-pmc index~161 @12280, @17663, @25531) and has not been seen on the wire',
        } : {
            grade: 'A', seenOnTheWire: true, caller: 'task modal (Edit mode)',
            basis: 'the page\'s own Edit submit of a 控成本追投 · 净成交ROI task (ExternalAction 169, DeepExternalAction 576, EcpRoi2Goal, video Mids/VideoLegoMids, Audience with EcomGuestType 1 and OwnAwemeNumber, no GuestShopID) changing Budget only was captured on 2026-12-07 and answered status_code 0; live-room AggregateCids follows the same modal code (index~161)',
        }) : custom ? {
            grade: 'A', seenOnTheWire: true, caller: 'task modal (Edit mode)',
            basis: 'the page\'s own Edit submit of four 控成本追投 tasks (直播间成交, 抖音达人 audience; three on the live-room material, one on videos) was captured on 2026-12-02, accepted and read back (docs/VALIDATION.md section 85); a task without 抖音达人 keys follows the same rule and is warned of',
        } : {
            grade: 'B', seenOnTheWire: false, caller: 'task modal (Edit mode)',
            basis: 'the task modal\'s Edit submit builds exactly this request for a 放量追投 task of a live plan (uni-pmc as served 2026-12-02: index~161.d0f3e9d8.js eX @23658, @26481 → Tvo, index~146.d0632c67.js @6601 → index~145.f49a73bb.js @58526 update-uni-prom-assist-task; the fields from the row: @12136, @12253, @13716, @14379, @29472)',
        });
        const settled = outcome.items.some((it) => it.outcome === OUTCOME.FAILED || it.outcome === OUTCOME.NO_CHANGE_NEEDED);
        return finishWrite({
            site, command: 'heat-edit', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: checks.target === null ? null : {
                    ...(netRoi ? { budgetYuan: unitsToYuan(checks.target.budgetUnits), roi: checks.target.roi.text }
                        : custom ? { budgetYuan: unitsToYuan(checks.target.budgetUnits), bidYuan: unitsToYuan(checks.target.bidUnits) }
                            : { budgetYuan: unitsToYuan(checks.target.budgetUnits), durationHours: hoursText(checks.target.seconds) }),
                    ...(includeVideos ? { videos: checks.target.videos } : {}),
                },
                plan: { ...planFacts(state), budgetYuan: planBudgetUnits === null ? null : unitsToYuan(planBudgetUnits) }, day,
                task: taskSummary(before),
                ...(Object.keys(checked).length ? { checks: checked } : {}),
                listing: {
                    total: listing.total, returned: listing.returned, complete: listing.complete, readToEnd: listing.readToEnd, status: ALL,
                    ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}), ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                },
                ...(warnings.length ? { warnings } : {}),
                ...(failedVideos.length ? { failedVideos } : {}),
                ...(lastRead === null ? {} : { readBack: { task: taskSummary(after), ...(reads > 1 ? { reads } : {}), ...(moved.length ? { movedBesides: moved } : {}) } }),
                evidence,
                ...(wrote && !settled ? { undo: 'restore is empty on purpose: to put the task back, run qianchuan heat-edit again with what "task" shows it read before the write (budgetYuan, durationHours / bidYuan / ecpRoi2Goal; --videos with its materials) — a new edit with the page\'s rules (a budget change of at least 10 yuan; 放量: the duration counts from the task\'s start)' } : {}),
                ...(wrote && unsettled
                    ? { next: 'read the task first (qianchuan heat-tasks --id <plan> --status all-including-deleted) and look at it in the 调控 tab: it may or may not have been edited. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
