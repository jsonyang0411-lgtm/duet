// `qianchuan boost-start` (WRITE: a preview unless --execute): create a 一键起量 task on ONE 全域推广 plan — a 推商品 plan's 调控工具 → 一键起量 「创建」, or a 推直播间 plan's 调控工具 → 一键调速
// 「创建」 in its raise mode (一键起量) (QC-16). The budget of a boost is an EXTRA, independent budget that the platform spends within the duration you give; a boost is ended with
// `qianchuan boost-stop` (「结束调控」), which cannot be undone: this command's own `restore` is empty on purpose (`restorable: false`).
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes once registered; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only
// in shapes the page's front-end code reads; (3) real execution authorized — NO; (4) really executed and read back — NO. EVIDENCE GRADE B for the request: the plan table's own code (cited in
// boost-common.mjs: the modal, its field components, its validators, the request wrapper — point 1 for 推商品, point 4 for 推直播间, read in uni-pmc as served 2026-11-25); no request of this command
// has been seen on the wire, no answer has been captured, and no account of the operator has ever had an 一键起量 task, so the answer of the create and the detail's `assistTaskInfoMap` after it are unknown.
//
// THE REQUEST: POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task?aavid&gfversion, JSON
//   推商品 (marGoal 1):   { MarGoal: 1, PrimaryAID: "<plan id>", Scene: 1, Budget: <yuan × 100000>, Duration: <hours × 3600>, Name: "<text>" }
//   推直播间 (marGoal 2): { MarGoal: 2, PrimaryAID: "<plan id>", Scene: 1, InterfereType: 1, ExternalAction: 169 | 492, DeepExternalAction: 0, Budget: <yuan × 100000>, Duration: <hours × 3600>, Name: "<text>" }
// — exactly the keys the page sends for scene ROI2Raise (every other field of the form is invisible there, the SmartBidType choice included; see boost-common.mjs for each one), in the order of the
// form's own object (uni-pmc as served 2026-11-25 index~160.c061ef5c.js `eV` @21612, merged by the submit `eX` @23658-26800). The account is in the query only. For a live plan, InterfereType 1 is
// the 调控方式 一键起量 (Raise) and ExternalAction the 起量探索目标: --target buy → 169 直播间购买 (the page's default), --target popularity → 492 直播间人气. The 调控方式 一键控量 (Slow, another endpoint)
// is NOT offered. --target is the live form's field only: given for a 推商品 plan it BLOCKS the plan (the plan's kind is known only once its detail is read, so it is not a usage error).
//
// BEFORE THE WRITE (reads, made by the preview as well): the plan's detail (qianchuan campaign-detail's request: kind, budget, whether it reads as deleted, and `assistTaskInfoMap` — a task
// already listed is shown, not refused); the plan's row in the plan table's own lists (商品自选 / 全店托管 of its bid type, at most five pages of 20 each — the four 全域 views; a 乘方 plan, adlabScene 1,
// is in none of them and is not looked for: its create flag is then not read, and the run says so) for the platform's create flag
// `assistTaskAggInfo.create` — a flag that reads exactly false is WARNED of (stderr, `warnings`, the preview's detail), not a block, because that the plan table's control is built from that field was not seen;
// a row that is not found leaves the flag unknown; either way the platform decides; and the page's two name checks: isOrderNameExist (a name that exists is refused: 「任务名称重复，请修改」) and check-text (words the platform flags are refused). The page's
// own validators are applied before anything is made: budget at most two decimals and at least 100 yuan, duration 0.5 to 24 hours in steps of 0.5, a name of weight at most 100, no emoji; a plan whose
// daily budget is below the requested 调控预算 is BLOCKED (「不得超出全域投放预算」). The live raise form has the very same validators (boost-common.mjs point 4: `G` = V, z, B; `j`; `U`), so the same
// checks run; it differs in its words only (the budget is labelled 「调控总预算」, the page's default name is `<date>_一键起量_直播间购买_<time>`, the plan-not-delivering text says 一键调速).
// A LIVE plan's gates are the ones the page's 一键调速 cell applies before it offers 「创建」, read from the plan's ROW as the plan table builds it (heat-common.mjs readHeatRow, with scene 1: GET
// get-whitelist for the account's flags, the live view's list-required search by plan id, list-optional with the table's modules; uni-pmc as served 2026-11-25): BLOCKED when the row is not found
// or list-optional does not answer it, when the row reads interfereToolInfo.interfereToolStatusForShow Raising 3 / Slowing 9 (the container then shows the older 一键调速 panel, no cell: index~36
// @27355), when its assistTaskInfoMap["1"] is absent (the page asks module 29, AssistTaskROI2Raise, for a 控成本 view only, index~163 @41610 — a 放量 plan's row has no entry, so no 「创建」), reads
// showStatus 2 (CanNot, with the platform's reason) or does not offer create visible + editable (index~35 @40914, @41240; heat-common.mjs createGate), when the 调控总预算 is above the row's own
// budget (the page compares with Cn3(row.budget), index~165.2d07fdb8.js @24252) or neither the detail nor the row carries a budget. The row's facts are in `checks.createFlag` / `checks.planBudget`.
// A live plan of the 乘方 scene (adlabScene 1) is BLOCKED before any of that: only the 全域 plan table's live create was read.
//
// THE READ-BACK (after the one send): the plan's detail again — a task of scene 1 that was not listed before, compared with the request where the entry carries the fields (name, budget in
// units, start and end time in Unix seconds → duration) — and the page's own 起量任务 list (POST get-ad-lab-interfere-list, latest entry first): a NEW latest entry whose Budget and (End − Start)
// equal the request confirms the same. The newest entry before the write is read first, only for a run that is about to write, and it is the BASELINE that makes an entry "new": a list that could
// not be read before the write has no baseline, and then the list confirms NOTHING (an entry that was there all along reads the same as the one this write made) — the run ends ACCEPTED_UNVERIFIED
// unless the plan's detail shows the task (`readBack.baseline: "unavailable"` says so). An answer the platform accepted with neither read showing the
// task is ACCEPTED_UNVERIFIED (the platform may take a while: read `qianchuan boost-tasks` and the plan's detail before anything else; do NOT run this command again first — a second run creates
// a second task); an answer lost or unreadable whose read-back shows the task is OBSERVED_DESIRED_STATE. The 起量任务 list is asked for the latest entry only, so a task that starts much later than
// its creation (the page advises creating it 10 minutes ahead) may not show yet. For a live plan the read-back also compares the 起量探索目标 where the entry carries it: the detail entry's
// `externalAction` (169 / 492) and the list entry's RaiseTarget (1 / 2; 2 ↔ 492 is the page's own filter, 1 ↔ 169 the other choice) — and an entry that carries neither (a code 0 or none) does not
// confirm the target: the run is then ACCEPTED_UNVERIFIED with `readBack.notCarried: ["target"]`, never VERIFIED_SUCCESS (a 169 / 492 swap would pass unseen). What a live task looks like
// after a create is NOT known (boost-common.mjs point 4: the platform may list it in the row's map — which the detail is taken to mirror — or flag the row Raising, which this tool does not read):
// the detail may then show nothing and the run rests on the 起量任务 list; with neither showing the task it is ACCEPTED_UNVERIFIED — read boost-tasks and the page, do not run again first.
//
// Not covered: 一键控量 (a live plan's slow mode, another endpoint: not offered), a live plan of the 乘方 scene (blocked), the other tool cards, editing / pausing / resuming / deleting a task, HTTP
// (a write never goes over it).

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, safeText, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import {
    OVERALL_LIVE_INFERRED,
    BOOST_AVAILABILITY_HELP, BOOST_SCENE_ENTRY, BUDGET_MIN_UNITS, DEFAULT_LIVE_TARGET, INTERFERE_SHOW, LIVE_TARGETS, PATHS, SCENE_RAISE, assistShape, boostShape, checkTaskName, createBody,
    createFlagWarning, findBoostRow, liveRowFacts, parseBoostBudget, parseBoostDuration, parseLiveTarget, readBoostState, readDangerWords, readLatestInterfere, readLiveRaiseTasks, readNameExists, secondsBetween, unitsYuan,
} from './boost-common.mjs';
import { readPatiently } from './read-back.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { maskingNote } from './material-write-common.mjs';
import { budgetUnits } from './plan-budget.mjs';
import {
    ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts,
} from './plan-common.mjs';
import { COMMAND_UNRUN, readWhitelist } from './overall-table.mjs';
import { MAR_GOAL_LIVE, MAR_GOAL_PRODUCT, addSceneNotes, isOverallPlan } from './plan-state.mjs';
import { SMART_BID, createGate, readHeatRow } from './heat-common.mjs';

export const options = {
    id: { type: 'string' }, budget: { type: 'string' }, duration: { type: 'string' }, name: { type: 'string' }, target: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan boost-start — create a 一键起量 task on a 推商品 or 推直播间 plan (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE per run) — the "id" of a row of qianchuan uni-campaigns (全域推广 · 推商品) or qianchuan uni-live-campaigns (全域推广 · 推直播间)
  --budget <yuan>      the 调控预算 (for a 推直播间 plan the page says 调控总预算): an EXTRA budget, independent of the plan's own (total = base + boost); plain digits, at most two
                       decimals, at least 100 and not above the plan's own daily budget
  --duration <hours>   the 调控时长: 0.5 to 24 hours in steps of 0.5 (0.5, 1, 1.5 … 24); the platform spends the budget about evenly within it
  --name <text>        the task's name (required): not empty, no leading or trailing spaces, at most 50 Chinese characters (a Chinese character counts 2; 100 in all), no
                       emoji, no word the platform's text check flags, and a name the platform does not already know
  --target <t>         推直播间 plans only — the 起量探索目标: buy (直播间购买, ExternalAction 169; the default, as in the page) | popularity (直播间人气, 492). Given for a 推商品
                       plan it BLOCKS the plan (its form has no such field; the plan's kind is known only after its detail is read)
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the plan table's 调控工具 → 一键起量 「创建」 of a 推商品 plan (scene ROI2Raise), and of a 推直播间 plan the 调控工具 → 一键调速 「创建」 in its raise mode
(调控方式 一键起量). One request per run: POST ${PATHS.create}
  推商品:   { MarGoal: 1, PrimaryAID, Scene: 1, Budget (yuan × 100000), Duration (hours × 3600), Name }
  推直播间: { MarGoal: 2, PrimaryAID, Scene: 1, InterfereType: 1, ExternalAction: 169 | 492, DeepExternalAction: 0, Budget, Duration, Name }
(the keys in the page's order; the live form read in the page code as served 2026-11-25). This SPENDS MONEY: the boost budget is additional to the plan's budget. The page advises
creating a boost about 10 minutes before it is needed. NOT OFFERED: 一键控量, the slow mode of a live plan's 一键调速 (another request, set_roi2_budget_slow; its budget caps the main
plan's spend for a fixed 0.5 hour) — no option of this command sends it.
Before the write the plan's detail, its row's create flag (assistTaskAggInfo.create: a flag that reads false is WARNED of — on stderr, in "warnings" and in the preview's detail — and does not block:
that the plan table's control is built from that field was not seen, so the platform decides and will most likely refuse; a row not found in the first five pages of the plan table's lists leaves the flag
unknown; a 乘方 plan (adlabScene 1) is not looked for in them: its row is in the other table, so its create flag is not read (the run says so) and the platform decides) and the page's two name
checks (name exists, words flagged) are read; a plan of another kind, a deleted plan, --target on a 推商品 plan are BLOCKED (a 推直播间 plan of the 乘方 scene is read from the 乘方 table and its create body is INFERRED from the 全域 one: see the warning it prints), so is a budget above the plan's own
daily budget, a name that exists and words the text check flags. A 推直播间 plan is gated as the page's 一键调速 cell gates its 「创建」, from the plan's row read as the plan table builds it
(get-whitelist, the live view's list-required search, list-optional): BLOCKED when the row is not found, when it reads Raising / Slowing (an older-panel task is running: end it in the page), when its
assistTaskInfoMap["1"] is absent (the page shows no 「创建」 — typically a 放量 plan: the table asks that module for a 控成本 view only), reads CanNot or does not offer create (the platform's reason),
and when the 调控总预算 is above the row's budget; the row's facts are in checks.createFlag and checks.planBudget. A task already listed on the plan is shown (existingTask), not refused: the platform decides whether a second one may exist.
That the plan's detail lists a task at all is an inference: the plan table's own cell reads the task from the plan table's row, and no capture shows either carrying one — so the 起量任务 list may be the only read that shows it.
For a 推直播间 plan it is not even known whether a new task is listed in the row's map at all or the row is flagged Raising instead (the page's code supports both).
The write is read back by the plan's detail (a task that was not listed before, compared with the request where the entry carries the fields — for a live plan its externalAction too) and by the
page's 起量任务 list (a new newest entry with the requested budget and duration, and for a live plan the RaiseTarget 1 / 2 of the requested target). For a live plan an entry that carries no target
(no externalAction, no RaiseTarget 1 / 2) does not confirm the run: ACCEPTED_UNVERIFIED, readBack.notCarried ["target"]. "new" is judged against the newest entry read just before the write, so when that list could not be read before the write it confirms nothing and the run ends
ACCEPTED_UNVERIFIED unless the plan's detail shows the task). For a 推直播间 plan, the read-back reads the 调控 tab's 一键调速 list (list-required, AssistTaskScene 1; same reader as boost-stop, patient after 2.5, 4 and 6 s while the new task is not listed yet), matching by the task id answered in data.id or (when absent) a new task with the requested name, and comparing name, budget, duration and externalAction. A create the read-back does not show is ACCEPTED_UNVERIFIED: read qianchuan boost-tasks and the plan's detail, and
do NOT run this command again first — a second run creates a second task. The way back is qianchuan boost-stop (结束调控, which cannot be undone); this command's own restore is empty on purpose.
${BOOST_AVAILABILITY_HELP}${OUTCOMES_HELP}`;

/**
 * The create's answer as runWritePlan attributes from it: status_code 0 acknowledges the one target (what the page reads — the answer itself has never been seen); the base's own failure
 * vocabulary that the answer's `data` may carry, `errorCount` and `errorDetails`, is passed on as it is (an answer that says something failed without saying which is not an acknowledgement:
 * the target is INDETERMINATE, and one that names the plan fails it), and a `failedReason` the page reads only on a failed create of another tool is an anomaly here.
 */
export function parseCreateAnswer(data, parseOptions) {
    const failures = {};
    for (const key of ['errorCount', 'errorDetails']) if (data?.[key] !== undefined && data[key] !== null) failures[key] = data[key];
    const parsed = parseWriteResponse({ list: [{ id: parseOptions.expectedIds[0] }], ...failures }, { ...parseOptions, idKind: 'id' });
    const failed = data?.failedReason;
    if (failed === undefined || failed === null || (typeof failed === 'object' && Object.keys(failed).length === 0)) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, 'the answer carries a failedReason although its status_code says success (the page reads it only for a failed create of another tool)'], trustworthy: false };
}

const summaryOf = (task) => (task === null ? null : {
    id: task.id, name: task.name, budgetYuan: task.budgetUnits === null ? null : unitsYuan(task.budgetUnits), startTime: task.startTime, endTime: task.endTime, showStatus: task.showStatus,
    ...(task.externalAction === undefined ? {} : { externalAction: task.externalAction }),
    ...(task.deliveryType === undefined ? {} : { deliveryType: task.deliveryType, deliveryName: task.deliveryName ?? null }),
});

/** Extract the created task id from create-uni-prom-assist-task's data.id (seen on the wire as a 16-digit string), or null when absent/unusable. */
export function createdTaskIdOf(data) {
    const id = data?.id;
    if (typeof id === 'string' && /^[1-9]\d{0,31}$/.test(id)) return id;
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) return String(id);
    return null;
}

/**
 * Compare a located task row (from the detail map or from a live plan's 一键调速 list) with the requested values.
 * For a live plan (`target !== null`), `externalAction` MUST be carried and equal `target.externalAction` — an entry without it never confirms the run (`notCarried: ['target']`).
 * `required` names fields that must be CARRIED for a confirmation (the 一键调速 list's row, whose captured shape carries name, budget and both times): a required field the row does not carry
 * is named in `notCarried` and the value is not the requested state. Without `required` (the detail's entry, never seen with a task) only the fields the entry carries are compared.
 */
function compareTask(task, { budgetUnits: units, durationSeconds, name, target = null, source, required = [] }) {
    const want = `boost:${name}`;
    const compared = [];
    const problems = [];
    const notCarried = [];
    if (task.name !== null) { compared.push('name'); if (task.name !== name) problems.push('its name is not the requested one'); } else if (required.includes('name')) notCarried.push('name');
    if (task.budgetUnits !== null) { compared.push('budget'); if (task.budgetUnits !== String(units)) problems.push('its budget is not the requested one'); } else if (required.includes('budget')) notCarried.push('budget');
    if (task.startTime !== null && task.endTime !== null) {
        compared.push('duration');
        if (BigInt(task.endTime) - BigInt(task.startTime) !== BigInt(durationSeconds)) problems.push('its duration is not the requested one');
    } else if (required.includes('duration')) notCarried.push('duration');
    if (target !== null) {
        if (task.externalAction === undefined) notCarried.push('target');
        else {
            compared.push('target');
            if (task.externalAction !== target.externalAction) problems.push('its 起量探索目标 (externalAction) is not the requested one');
        }
    }
    const more = notCarried.length ? { notCarried } : {};
    if (compared.length === 0) return { value: `(a new task ${task.id} is listed, but its entry carries none of the requested fields to compare)`, source, task: summaryOf(task), compared, problems, ...more };
    const missingFields = notCarried.filter((f) => f !== 'target');
    const value = problems.length ? `${want} (but ${problems.join(' and ')})`
        : missingFields.length ? `(a new task ${task.id} is listed with the requested ${compared.join(', ')}, but its row carries no ${missingFields.join(', ')}${notCarried.includes('target') ? ' and no externalAction' : ''}: those are not confirmed)`
            : notCarried.length ? `(a new task ${task.id} is listed with the requested ${compared.join(', ')}, but its entry carries no externalAction: its 起量探索目标 was not readable, so the requested ${target.label} (${target.externalAction}) is not confirmed)`
                : want;
    return { value, source, task: summaryOf(task), compared, problems, ...more };
}

/** The fields the 一键调速 list's row must carry for a live create to be confirmed (its captured shape carries all of them). */
const LIVE_REQUIRED = Object.freeze(['name', 'budget', 'duration', 'target']);

/**
 * A row of the 一键调速 list found for the live create, compared: a row that reads ended, deleted or failed (41 调控失败) is NOT the requested state whatever its fields say — the task that
 * was asked for is not running. (119 「已暂停」, which a new task may read before the plan delivers, is not ended: it is compared as any row.)
 */
function compareLiveRow(row, wanted) {
    const compared = compareTask(row, { ...wanted, source: 'live-raise-list', required: LIVE_REQUIRED });
    if (!(row.ended || row.deleted || row.failed)) return compared;
    const how = row.deleted ? 'deleted' : row.failed ? 'failed (调控失败)' : 'ended';
    const status = `adDeliveryType ${row.deliveryType}${row.deliveryName ? ` ${safeText(row.deliveryName, [row.id]).slice(0, 40)}` : ''}`;
    return { ...compared, value: `(task ${row.id} is listed but reads ${how}: ${status})`, problems: [...compared.problems, `it reads ${how}`] };
}

/**
 * Live-plan read-back from the 调控 tab's 一键调速 list (boost-common.mjs readLiveRaiseTasks, where live raise tasks actually appear — seen on the wire 2026-12-02 / 12-03).
 * Matches by the task id answered in data.id when present, else by a task not in `liveBefore` carrying the requested name.
 */
export function observeLiveStart({ liveBefore, liveAfter, createdId = null, budgetUnits: units, durationSeconds, name, target }) {
    const tasks = liveAfter?.tasks ?? [];
    if (createdId !== null) {
        const hit = tasks.find((x) => x.id === createdId) ?? null;
        if (hit !== null) return compareLiveRow(hit, { budgetUnits: units, durationSeconds, name, target });
        return { value: `(task ${createdId} answered by the create is not in the plan's 一键调速 list yet)`, source: 'live-raise-list', compared: [], problems: [] };
    }
    const baselineRead = liveBefore !== undefined && liveBefore !== null && liveBefore.unavailable === undefined;
    if (!baselineRead) {
        const named = tasks.filter((x) => x.name === name);
        return {
            value: `(the plan's 一键调速 list could not be read before the write and the create answer carried no task id, so a new task cannot be told apart from one that was there already — it lists ${named.length ? named.length : 'none'} with this name now)`,
            source: 'live-raise-list', compared: [], problems: [], baseline: 'unavailable',
        };
    }
    const beforeIds = new Set((liveBefore.tasks ?? []).map((x) => x.id));
    const fresh = tasks.filter((x) => !beforeIds.has(x.id) && x.name === name);
    if (fresh.length === 1) return compareLiveRow(fresh[0], { budgetUnits: units, durationSeconds, name, target });
    if (fresh.length > 1) return { value: `(${fresh.length} new tasks carry the requested name in the plan's 一键调速 list: ${fresh.map((x) => x.id).join(', ')})`, source: 'live-raise-list', compared: [], problems: [] };
    return { value: '(no new task with the requested name in the plan\'s 一键调速 list)', source: 'live-raise-list', compared: [], problems: [] };
}

/**
 * What the read-back shows about the requested task, as the value the plan compares ('boost:<name>' is the requested state; anything else says what was seen). A new task of the detail's map is
 * compared with the request field by field (only the fields the entry carries); else a NEW newest entry of the 起量任务 list is compared by budget and duration. "New" needs a BASELINE: the newest
 * entry read before the write (`latestBefore.latest`, which may be null when the list was empty). A list that could not be read before the write (`latestBefore` unavailable, null or absent) has
 * no baseline, and without one an entry that was there all along cannot be told from the one this write made — so it confirms nothing: the result is "cannot be told apart" (ACCEPTED_UNVERIFIED).
 * `target` (a LIVE_TARGETS entry; null for a 推商品 plan, which has none) adds the 起量探索目标 to what is compared: the detail entry's `externalAction`, the list entry's RaiseTarget 1 or 2
 * (2 ↔ 492 is the page's own filter, 1 ↔ 169 the other choice — boost-common.mjs point 4). For a live plan the target is REQUIRED for a confirmation: an entry that does not carry it (no
 * externalAction; a RaiseTarget that is 0, absent or another code) cannot show that the requested target was applied — a 169 / 492 swap would pass unseen — so the value is then NOT the requested
 * state (ACCEPTED_UNVERIFIED), it says what was compared and that the 起量探索目标 was not readable, and `notCarried: ['target']` names it. A target that is carried and differs is a mismatch.
 */
export function observeStart({ before, after, latestBefore, latestAfter, budgetUnits: units, durationSeconds, name, target = null }) {
    const want = `boost:${name}`;
    const task = after.assist.raise;
    const isNew = task !== null && (before.assist.raise === null || before.assist.raise.id !== task.id);
    if (isNew) return compareTask(task, { budgetUnits: units, durationSeconds, name, target, source: 'detail' });
    const listed = latestAfter?.latest ?? null;
    const baselineRead = latestBefore !== undefined && latestBefore !== null && latestBefore.unavailable === undefined;
    const was = baselineRead ? (latestBefore.latest ?? null) : null;
    const freshEntry = baselineRead && listed !== null && (was === null || was.startTime !== listed.startTime || was.endTime !== listed.endTime || was.budgetUnits !== listed.budgetUnits);
    if (freshEntry) {
        const seconds = secondsBetween(listed.startTime, listed.endTime);
        const compared = ['budget', 'duration'];
        const problems = [];
        if (listed.budgetUnits !== String(units)) problems.push('its budget is not the requested one');
        if (seconds === null) problems.push('its start and end times are not in a form that gives a duration');
        else if (seconds !== durationSeconds) problems.push('its duration is not the requested one');
        const notCarried = [];
        if (target !== null) {
            if (listed.raiseTarget === 1 || listed.raiseTarget === 2) {
                compared.push('target');
                if (listed.raiseTarget !== target.raiseTarget) problems.push('its RaiseTarget is not the requested 起量探索目标');
            } else notCarried.push('target');
        }
        return {
            value: problems.length ? `${want} (but the new 起量任务 entry: ${problems.join(' and ')})`
                : notCarried.length ? `(a new 起量任务 entry is listed with the requested budget and duration, but it carries no RaiseTarget 1 / 2 (${listed.raiseTarget === null ? 'none' : `RaiseTarget ${listed.raiseTarget}`}): its 起量探索目标 was not readable, so the requested ${target.label} (${target.externalAction}) is not confirmed)`
                    : want,
            source: 'interfere-list', ...(notCarried.length ? { notCarried } : {}),
            entry: {
                startTime: listed.startTime, endTime: listed.endTime, budgetYuan: unitsYuan(listed.budgetUnits), raiseTarget: listed.raiseTarget,
                ...(listed.childAdId === undefined ? {} : { childAdId: listed.childAdId }),
            },
            compared, problems,
        };
    }
    if (!baselineRead) {
        // Not "no new entry": the list may well show one. It is not used, because nothing was read to compare it with.
        const shows = latestAfter === undefined || latestAfter === null ? 'nothing (it could not be read after the write either)' : listed === null ? 'no entry' : 'an entry';
        return {
            value: `(no new task in the plan's detail; the plan's 起量任务 list could not be read before the write, so a new entry cannot be told apart from one that was there already — it shows ${shows} now)`,
            source: null, compared: [], problems: [], baseline: 'unavailable',
        };
    }
    return { value: '(no new task in the plan\'s detail and no new entry in the plan\'s 起量任务 list)', source: null, compared: [], problems: [] };
}

/** What the result says once of a live plan's create (outcome.notes): the evidence of its form and where the read-back reads the created task. */
export const LIVE_CREATE_NOTE = 'the plan is a 推直播间 plan: the request is the raise mode (调控方式 一键起量) of the plan table\'s 一键调速 modal as the page code served 2026-11-25 builds it '
    + '(uni-pmc index~160.c061ef5c.js @21612, @23658-26800; boost-common.mjs point 4; really run 2026-12-02 and 2026-12-03, answering data.id). The plan\'s detail carries no assistTaskInfoMap '
    + 'for a live raise task, so the read-back reads the 调控 tab\'s 一键调速 list (boost-common.mjs readLiveRaiseTasks, same as boost-stop)';

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account option is the first of them.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan to boost', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const budget = parseBoostBudget(opts.budget);
    const duration = parseBoostDuration(opts.duration);
    const name = checkTaskName(opts.name);
    // Its value is checked here; whether the plan HAS such a field (a 推直播间 plan) is known only once its detail is read — a target for a 推商品 plan is a block below.
    const targetGiven = parseLiveTarget(opts.target);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const before = await readBoostState(t, account, id);
        const { state } = before;
        const live = state.marGoal === MAR_GOAL_LIVE;
        const targetName = live ? (targetGiven ?? DEFAULT_LIVE_TARGET) : null;
        const target = targetName === null ? null : LIVE_TARGETS[targetName];
        const blocked = [];
        if (state.deleted) blocked.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan has no 一键起量`);
        if (state.marGoal !== MAR_GOAL_PRODUCT && !live) {
            blocked.push(`the plan is a plan of another kind (marGoal ${state.marGoal}); this command builds the 一键起量 form of a 推商品 plan (marGoal 1) and of a 推直播间 plan (marGoal 2) only`);
        }
        if (!live && targetGiven !== null) {
            blocked.push(`--target ${targetGiven} was given, but the plan is ${state.marGoal === MAR_GOAL_PRODUCT ? 'a 推商品 plan' : `not a 推直播间 plan (marGoal ${state.marGoal})`}: the 起量探索目标 is a field of the 推直播间 form only `
                + '(the 推商品 form has none), so the request asked for cannot be built — run it without --target');
        }
        // 乘方推直播间计划：行在乘方表（readHeatRow 的乘方分支），一键调速列表读乘方数据集；新建请求体按全域构造推断（见 OVERALL_LIVE_INFERRED）
        const overallLive = live && isOverallPlan(state);
        let planBudget = null;
        if (typeof state.budget === 'string' && /^\d+$/.test(state.budget)) planBudget = budgetUnits(state, `计划 ${id} 的日预算`);
        if (planBudget !== null && BigInt(budget.unitsText) > BigInt(planBudget)) {
            blocked.push(`the 调控预算 ${budget.text} yuan is above the plan's own daily budget ${unitsYuan(planBudget)} yuan (the page: 不得超出全域投放预算，请正确填写)`);
        }
        const warnings = [];
        if (overallLive) { warnings.push(OVERALL_LIVE_INFERRED); ctx.note?.(`note: ${OVERALL_LIVE_INFERRED}`); }
        const checks = { nameExists: 'skipped', dangerWords: 'skipped', createFlag: 'skipped' };
        let row = null;
        // A 推直播间 plan: the gates the page's 一键调速 cell applies before it offers 「创建」, read from the plan's ROW as the plan table builds it (heat-common.mjs readHeatRow: the account's flags,
        // the table's search in the plan's live view, then list-optional with the table's modules — which hold AssistTaskROI2Raise 29 for a 控成本 view only, index~163 @41610). A row not found,
        // a row in the older panel's state (Raising / Slowing: no cell at all), an entry "1" that the cell would not offer 「创建」 for (absent, CanNot, create not visible + editable) and a 调控总预算
        // above the row's budget BLOCK the plan; the row's facts go into `checks`. (uni-pmc as served 2026-11-25: the container index~36 @27355, the cell index~35 @40914 / @41240.)
        if (live && blocked.length === 0) {
            if (state.smartBidType !== SMART_BID.custom && state.smartBidType !== SMART_BID.nobid) {
                blocked.push(`the plan's own smartBidType reads ${JSON.stringify(state.smartBidType)}, neither 0 (控成本) nor 7 (放量): the live view its row is in — the row whose 一键调速 cell offers 「创建」 — cannot be told`);
            } else {
                const view = state.smartBidType === SMART_BID.custom ? '控成本投放' : '放量投放';
                const flags = await readWhitelist(t, account);
                row = await readHeatRow(t, account, id, { smartBidType: state.smartBidType, flags, scene: SCENE_RAISE, overall: overallLive });
                if (!row.found) blocked.push(`the plan was not found by the plan table's own search in its live view (${view}): the row whose 一键调速 cell offers 「创建」 cannot be read`);
                else if (row.optionalError !== null) blocked.push(`the plan table's 调控工具 cell is drawn only from the row list-optional answers, and it did not: ${row.optionalError}`);
                else {
                    const facts = liveRowFacts(row.row, `推直播间计划 ${id} list-optional`);
                    checks.createFlag = {
                        source: 'the plan table row (list-required → list-optional)', view, raiseModuleAsked: row.modules.includes(29), interfereToolStatusForShow: facts.statusForShow,
                        state: row.entry.state, showStatus: row.entry.showStatus, reason: row.entry.reason, create: row.entry.create,
                    };
                    if (facts.statusForShow === INTERFERE_SHOW.Raising || facts.statusForShow === INTERFERE_SHOW.Slowing) {
                        blocked.push(`the plan's row reads interfereToolInfo.interfereToolStatusForShow ${facts.statusForShow} (${facts.statusForShow === INTERFERE_SHOW.Raising ? 'Raising' : 'Slowing'}): a task of the older 一键调速 panel `
                            + 'is running, and the plan table then shows that panel instead of the 一键调速 cell, so it offers no 「创建」 (uni-pmc index~36 @27355) — end that task in the page first (its stop, set-roi2-raise / '
                            + 'set_roi2_budget_slow, is not sent by this tool)');
                    } else {
                        const gate = createGate(row.entry, SCENE_RAISE);
                        if (gate !== null) blocked.push(gate);
                    }
                    checks.planBudget = { detailYuan: planBudget === null ? null : unitsYuan(planBudget), rowYuan: facts.budgetUnits === null ? null : unitsYuan(facts.budgetUnits) };
                    if (planBudget === null && facts.budgetUnits === null) blocked.push('neither the plan\'s detail nor its row carries the plan\'s budget, which caps the 调控总预算 (the page: 不得超出全域投放预算; it compares with the row\'s budget)');
                    if (facts.budgetUnits !== null && BigInt(budget.unitsText) > BigInt(facts.budgetUnits)) {
                        blocked.push(`the 调控总预算 ${budget.text} yuan is above the plan's own budget ${unitsYuan(facts.budgetUnits)} yuan as its plan table row carries it (the page: 不得超出全域投放预算，请正确填写)`);
                    }
                }
            }
        }
        if (blocked.length === 0) {
            // The page's own words for a plan that is not delivering (the assist cell's disabled text, index~30 @62520: 「仅在投放中状态下支持开启」 + the tool's name — 一键调速 for a live plan, uni-pmc as
            // served 2026-11-25 index~30.ab181971.js @39273-39358): the plan's own switch is what this tool can read of it.
            if (state.switch !== 'on') {
                const off = `the plan's own switch reads ${state.switch} (adOptType ${state.adOptType}); the page's words for a plan that is not delivering are 「仅在投放中状态下支持开启${live ? '一键调速' : '一键起量'}」 — the platform will most likely refuse. This is a warning, not a block`;
                warnings.push(off);
                ctx.note?.(`note: ${off}`);
            }
            const exists = await readNameExists(t, account, name);
            checks.nameExists = exists.exists;
            if (exists.exists === true) blocked.push('the name already exists (the platform\'s isOrderNameExist says so; the page: 任务名称重复，请修改)');
            const danger = await readDangerWords(t, account, name);
            checks.dangerWords = danger.words === null ? null : danger.words.length;
            if (danger.words !== null && danger.words.length > 0) blocked.push(`the platform's text check flags ${danger.words.length} word(s) of the name (the page: 请修改“…”，否则无法进行下一步); they are in checks.flaggedWords`);
            if (danger.words !== null && danger.words.length > 0) checks.flaggedWords = danger.words;
            if (live) {
                // The live row and its 一键调速 entry were read above (readHeatRow) and gate the plan there; findBoostRow lists the 推商品 views (mar_goal 1), where a live plan never is.
            } else if (isOverallPlan(state)) {
                // The plan is in the 商品乘方 table: findBoostRow lists the four 全域 views, where it is never found — and would then blame the pages ("not found in the first five pages"), not the table.
                checks.createFlag = 'not read: the plan is a 乘方 plan, in the 商品乘方 table, which the lookup of the create flag (the four 全域 views) does not list';
                ctx.note?.('note: the create flag was not read: the plan is a 乘方 plan, in the 商品乘方 table, which the lookup of the create flag does not list (it reads the four 全域 views); the platform decides.');
            } else {
                row = await findBoostRow(t, account, id, typeof state.smartBidType === 'number' ? state.smartBidType : null);
                const warning = createFlagWarning(row.create);
                checks.createFlag = row.found ? (row.create === null ? 'the row carries no assistTaskAggInfo.create' : { visible: row.create.visible, editable: row.create.editable, reason: row.create.reason, view: row.view }) : 'the plan was not found in the first pages of the plan table\'s lists';
                if (warning !== null) {
                    warnings.push(warning);
                    ctx.note?.(`note: ${warning}`);
                } else if (!row.found) ctx.note?.('note: the plan was not found in the first five pages of the plan table\'s lists, so the platform\'s create flag could not be read; the platform decides.');
            }
        }
        const body = blocked.length ? null : createBody({
            planId: id, marGoal: state.marGoal, budgetUnits: budget.units, durationSeconds: duration.seconds, name, externalAction: target === null ? null : target.externalAction,
        });
        const desired = `boost:${name}`;
        const what = live
            ? `will create a 一键调速 task in its raise mode (一键起量) on 推直播间 plan ${id}: extra budget ${budget.text} yuan, ${duration.text} hour(s), 起量探索目标 ${target.label} `
                + `(ExternalAction ${target.externalAction}${targetGiven === null ? ', the page\'s default' : ''}), named as given`
            : `will create a 一键起量 task on plan ${id}: extra budget ${budget.text} yuan, ${duration.text} hour(s), named as given`;
        const plan = {
            id, current: before.assist.raise === null ? '(no boost task)' : `task ${before.assist.raise.id}`, desired,
            ...(blocked.length ? { blocked } : { previewDetail: what + (warnings.length ? ' — WARNING: see warnings (the platform will most likely refuse)' : '') }),
        };
        // The baseline before the write — only for a run that is about to write (the preview reads what it needs to show, nothing more).
        // Live plans: the 调控 tab's 一键调速 list (readLiveRaiseTasks, where live raise tasks actually live); product plans: the newest 起量任务 entry.
        let latestBefore = null;
        let liveBefore = null;
        if (opts.execute && blocked.length === 0) {
            if (live) {
                try {
                    liveBefore = await readLiveRaiseTasks(t, account, id, undefined, { overall: overallLive });
                } catch (err) {
                    if (stopOf(err) !== null) throw err;
                    liveBefore = { unavailable: String(err?.message ?? err).replace(/\d{6,}/g, '<digits>') };
                }
            } else {
                try {
                    latestBefore = await readLatestInterfere(t, account, id);
                } catch (err) {
                    if (stopOf(err) !== null) throw err;
                    latestBefore = { unavailable: String(err?.message ?? err).replace(/\d{6,}/g, '<digits>') };
                }
            }
        }
        const answers = [];
        let createdId = null;
        let refused = false;
        let observed = null;
        let reads = 1;
        let parts = null;
        const request = () => { parts = planWriteParts(account, PATHS.create, body); return parts; };
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'id', endpointName: 'create-uni-prom-assist-task', attempts: () => writeAttempts(t),
            describeRequest: request,
            send: async () => {
                try {
                    const sent = await sendWrite(t, site, buildPlanWrite(request()));
                    answers.push(boostShape(sent.envelope));
                    createdId = createdTaskIdOf(sent.data);
                    return sent;
                } catch (err) {
                    if (err?.kind === 'refused') refused = true;
                    throw err;
                }
            },
            parse: parseCreateAnswer,
            verify: live ? async () => {
                const liveBeforeIds = liveBefore !== null && liveBefore.unavailable === undefined ? new Set(liveBefore.tasks.map((x) => x.id)) : null;
                const foundIn = (listing) => (createdId !== null
                    ? listing.tasks.some((x) => x.id === createdId)
                    : liveBeforeIds !== null && listing.tasks.some((x) => !liveBeforeIds.has(x.id) && x.name === name));
                const settled = (listing) => refused || (createdId === null && liveBeforeIds === null) || foundIn(listing);
                const { result, reads: n } = await readPatiently(() => readLiveRaiseTasks(t, account, id, undefined, { overall: overallLive }), settled, { pause: ctx.sleep });
                reads = n;
                observed = observeLiveStart({ liveBefore, liveAfter: result, createdId, budgetUnits: budget.units, durationSeconds: duration.seconds, name, target });
                observed.detailShape = null;
                return new Map([[id, observed]]);
            } : async () => {
                const after = await readBoostState(t, account, id);
                let latestAfter = null;
                try {
                    latestAfter = await readLatestInterfere(t, account, id);
                } catch (err) {
                    if (stopOf(err) !== null) throw err;
                }
                observed = observeStart({ before, after, latestBefore, latestAfter, budgetUnits: budget.units, durationSeconds: duration.seconds, name, target });
                observed.detailShape = assistShape(after.assist);
                return new Map([[id, observed]]);
            },
            readValue: (o) => o.value,
            restorable: false, maxTargets: 1,
        });
        // The scene note speaks of the 商品乘方 table (a 推商品 plan's); a live plan of the 乘方 scene is blocked with its own reason instead.
        if (!live) addSceneNotes(outcome, [state], `${BOOST_SCENE_ENTRY}; the row lookup of the create flag was not made (it reads the four 全域 views); ${COMMAND_UNRUN} — this spends money`);
        if (live && blocked.length === 0) outcome.notes = [...(outcome.notes ?? []), LIVE_CREATE_NOTE];
        const item = outcome.items[0];
        const wrote = outcome.platformWrites > 0;
        // The task's id: the one the read-back found, else the one the create answered (data.id) — a list that lags does not lose it; `taskIdSource` says which (an answered id is not a read one).
        const readId = observed?.task?.id ?? null;
        const taskId = readId ?? (wrote ? createdId : null);
        const taskIdSource = readId !== null ? 'read-back' : taskId !== null ? 'create-answer' : null;
        // The way back is named only where a task may exist: never for a create the platform refused (and the read-back confirmed nothing moved) or that was never sent.
        const undo = !wrote || item.outcome === OUTCOME.FAILED ? undefined
            : taskId !== null ? `qianchuan boost-stop --id ${id} --from ${taskId} (结束调控 of this task; a separate command, and it cannot be undone)`
                : live ? `qianchuan boost-stop --id ${id} (结束调控 of the plan's task once qianchuan boost-tasks lists it; a separate command, and it cannot be undone)`
                    : `qianchuan boost-stop --id ${id} (结束调控 of the plan's task once the detail lists it; a separate command, and it cannot be undone)`;
        return finishWrite({
            site, command: 'boost-start', execute: opts.execute, run: outcome, ctx,
            extra: {
                plan: { id, marGoal: state.marGoal, kind: state.kind, adlabScene: state.adlabScene, scene: state.scene, name: state.name, dailyBudgetYuan: planBudget === null ? null : unitsYuan(planBudget), deleted: state.deleted },
                requestedValues: {
                    budgetYuan: budget.text, budgetUnits: budget.units, durationHours: duration.text, durationSeconds: duration.seconds, minBudgetYuan: unitsYuan(String(BUDGET_MIN_UNITS)),
                    ...(target === null ? {} : { target: { name: targetName, externalAction: target.externalAction, label: target.label, given: targetGiven !== null } }),
                    ...(!live && targetGiven !== null ? { target: { name: targetGiven, given: true, usable: false } } : {}),
                },
                existingTask: summaryOf(before.assist.raise), detailShape: assistShape(before.assist), checks, ...(warnings.length ? { warnings } : {}),
                ...(latestBefore === null ? {} : { newestBoostEntryBefore: latestBefore.unavailable !== undefined ? { unavailable: latestBefore.unavailable } : latestBefore.latest }),
                ...(liveBefore === null ? {} : { liveListBefore: liveBefore.unavailable !== undefined ? { unavailable: liveBefore.unavailable } : { day: liveBefore.day, listed: liveBefore.tasks.length } }),
                ...(answers.length ? { answerShape: answers[0] } : {}),
                ...(observed === null ? {} : {
                    readBack: {
                        source: observed.source, compared: observed.compared, problems: observed.problems, ...(observed.notCarried ? { notCarried: observed.notCarried } : {}),
                        ...(observed.baseline ? { baseline: observed.baseline } : {}),
                        ...(observed.task ? { task: observed.task } : {}), ...(observed.entry ? { entry: observed.entry } : {}),
                        ...(reads > 1 ? { reads } : {}), detailShape: observed.detailShape,
                    },
                }),
                ...(taskId === null ? {} : { taskId, taskIdSource }),
                evidence: parts === null ? null : {
                    grade: 'B', seenOnTheWire: false,
                    basis: live
                        ? 'the plan table\'s 一键调速 「新建调控任务」 modal of a 推直播间 plan, raise mode, builds exactly this request (uni-pmc as served 2026-11-25: index~160.c061ef5c.js form object @21612, submit @23658-26800 → wrapper index~144.002a806f.js @58487)'
                        : 'the plan table\'s 一键起量 「创建」 modal builds exactly this request (uni-pmc index~157 @19502-22500 → wrapper index~142 @29803)',
                },
                ...(undo === undefined ? {} : { undo }),
                ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED
                    ? { next: 'read the plan\'s detail (qianchuan campaign-detail) and qianchuan boost-tasks before anything else. Do NOT run this command again first: a second run creates a second task' } : {}),
                ...(maskingNote(name) === undefined ? {} : { requestMasking: maskingNote(name) }),
            },
        });
    } finally {
        t.close();
    }
}
