// `qianchuan boost-stop` (WRITE: a preview unless --execute): END the 一键起量 task of ONE 全域推广 · 推商品 plan — the plan table's 调控工具 → 一键起量 「结束调控」 (QC-16). It is the page's
// FINISH, not a pause and not a delete: the page's confirm dialog says 「确定要结束调控吗？」 and sends optType Frozen; pausing (「确定暂停所选的任务吗？」, optType Pause), resuming (Start / Enable) and
// deleting (「确定删除所选的任务吗？删除后不可恢复」) are other operations of the same dialog and are NOT offered here. What a finished task can still do is not known, so this command promises no way back:
// `restorable: false`.
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes once registered; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in
// shapes the page's front-end code reads; (3) real execution authorized — NO; (4) really executed and read back — NO. EVIDENCE GRADE B for the request: the plan table's own dialog code (cited in
// boost-common.mjs: module 117122 @51538, module 203714 @6040, the batch_update_operation wrapper); no request of this command has been seen on the wire, no answer has been captured, and no
// account of the operator has ever had an 一键起量 task, so what the plan's detail shows for a running and a finished task is a reading of the page's code.
//
// THE REQUEST: POST /ad/api/pmc/v1/batch_update_operation?aavid&gfversion, JSON { objects: [{ objectID: "<task id>", type: 1 }], optType: 6 } — the task id is the `id` of the plan detail's
// `assistTaskInfoMap[1]` entry (the page passes `assistTaskInfo.id`; a task is operated as an ad, object type 1), optType 6 is the page's OperationType.Frozen (what 「结束调控」 sends). The answer is
// read as every batch_update_operation answer is (plan-common.mjs parseOperationAnswer: data.results[{ flag, object: { objectId }, error: { errorMessage } }]), the page's own reading.
//
// STATE: the plan's detail (qianchuan campaign-detail's request) and its `adDetailInfo.assistTaskInfoMap[1]`: an entry that carries an `id` is the plan's task. That the detail lists the task this way
// is an INFERENCE: the plan table's own cell reads the task (its id, times, operations) from the plan-table ROW, and the page reads the detail's map for truthiness only (boost-common.mjs, point 3 and
// WHAT IS NOT KNOWN); no capture shows either carrying a task. If the platform lists the task only on the row, this command finds no task and SENDS NOTHING — end the task in the page.
// A plan with NO task listed needs nothing (NO_CHANGE_NEEDED) — but because of that, the claim is made ONLY when the page's 起量任务 list (newest entry) corroborates it: the list was read and is empty, or
// its newest entry's time window does not contain the present moment. FAIL CLOSED: the plan is BLOCKED (nothing sent) rather than called finished when (1) the entry's window contains the present moment
// while the detail lists no task — a DISAGREEMENT of the two reads; (2) the entry's times are not in the plain form this code reads (boost-common.mjs parseListTime: the format was never seen), so it cannot be
// placed against the present moment — `queue.windowContainsNow` is null; (3) the list could not be read (`queue.unavailable`): nothing corroborates "no task". A task whose own flag `operation.finish`
// reads visible false or editable false is WARNED of (stderr, `warnings`, the preview's detail) — not a block: the platform decides. The optional guard --from is the task id the operator expects: a plan whose task is another one (or none)
// is not written (STATE_CONFLICT).
//
// THE READ-BACK: the plan's detail again. The task is "finished" when the detail no longer lists a task with that id, or lists it with `operation.finish.visible` false — unless its finish was not
// offered before the write either (then that read shows nothing new); it is "still listed" when its entry still offers the finish (`visible` not false); an entry that carries no `operation` says nothing, so
// the target is then ACCEPTED_UNVERIFIED — never VERIFIED_SUCCESS on a guess.
//
// The plan's kind is not tested: the finish dialog does not depend on it (module 117122 reads only the scene, the operation and the task), so a task that a 推直播间 plan's detail lists under scene 1 is finished
// by the same request. Read again 2026-11-25 in uni-pmc AS SERVED 2026-11-25 for a 推直播间 plan (citations of that build): the live row's 一键调速 cell offers the same 结束调控 (the cell reads
// `assistTaskInfoMap["1"]` of the row, index~30.ab181971.js @39581), its dialog sends `{ [Finish]: Frozen }` with the task's id (index~28.12f9e809.js @33892) through module 203714
// (index~160.c061ef5c.js @10315: `rcU({objects:[{objectID:e,type:1}],optType:t})`) — this command's body, unchanged. (That dialog toasts 「操作成功」 even when status_code is not 0 — the wrapper then
// returns no msg; this command reads the status and the per-object flags itself.)
// THE OLDER PATH, NOT SENT: a live row whose `interfereToolInfo.interfereToolStatusForShow` reads Raising 3 / Slowing 9 is shown by the 调控工具 container in an older 一键调速 panel instead of the
// cell (index~31.e7b95d8e.js module 838100 @27343), and that panel stops it with POST /ad/api/pmc/agw/bff/uni-promotion/set-roi2-raise (Raising) or POST
// /ad/ecom/marketing/api/v1/uni/prom/set_roi2_budget_slow (Slowing), body { adId: <PLAN id>, interfereOptType: 2 } (index~31 @31733; endpoints index~145.945322cf.js @9165, index~144.002a806f.js @5439).
// Which of the two paths a live task created today gets is NOT known (no capture; the page supports both), this tool reads neither row field, and so it does NOT send that request: such a task is
// ended in the page. What protects the live plan here is the corroboration above: a detail that lists no task is called "nothing to stop" only when the 起量任务 list shows no task whose window holds
// the present moment (a running one BLOCKS the plan). Note that list is asked with InterfereType 1 (raise) only — no code of the page asks for a 一键控量 history (InterfereType 2), so a running
// 一键控量 is seen by neither read: the result's note says so for a live plan.
// A 推直播间 PLAN — REALLY RUN 2026-12-02 (docs/VALIDATION.md section 85; this paragraph outranks what is said of live plans above): the page's 结束调控 of a live plan's 一键起量 task was
// captured four times — POST batch_update_operation { objects: [{ objectID: <task id>, type: 1 }], optType: 6 }, answered data.results[{ flag: true, object: { objectId, type: 1 } }] — this
// command's body. The plan's DETAIL carried no assistTaskInfoMap while the task ran: the task is in the 调控 tab's 一键调速 list (boost-common.mjs readLiveRaiseTasks, seen on the wire).
// So for a live plan whose detail lists no task this command reads THAT list: the one row that is not ended (adDeliveryType not 51 / 12 / 56, not deleted) is the plan's task; none —
// nothing to stop (NO_CHANGE_NEEDED, said of the list read today); two or more — BLOCKED. The read-back is the list again: FINISHED only when the task's row then reads an ended code
// (51 「已终止」 was seen after each of the four stops); a row that is gone is not called finished.
// THE LIST IS READ TO ITS END (boost-common.mjs readAllLiveRaiseTasks: the captured PageSize 10, page by page): "none running" is said only of a list read whole — a list read in part with
// no running row BLOCKS the plan. A row that reads 41 (调控失败 in the 素材追投 tab's table) is a failed task, not a running one. The row's own finish flag
// (assistTaskInfoMap["1"].operation.finish) is the page's: a flag that is not visible and editable BLOCKS, and so does a row that carries its operations without a finish key (what an ended row
// and a real 119 「已暂停」 row read: the page offers no 结束调控 there); a row that carries no operations at all is warned of and sent (what a running row carries was never captured).
// The read-back of the list is patient (read-back.mjs: 2.5, 4, 6 s while the row still reads as not ended; READS only, the finish is never sent again; a refusal is not waited for), as
// boost-start and boost-edit read the same list.
// A 推直播间 plan of the 乘方 scene (adlabScene 1) is BLOCKED, as boost-start and boost-edit block it: only the 全域 plan's 一键调速 list and finish were captured.
// Not covered: the older path above, a 一键控量 task, pause / resume / delete of a task, a live plan of the 乘方 scene, HTTP (a write never goes over it).

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import {
    BOOST_AVAILABILITY_HELP, BOOST_SCENE_ENTRY, OPT_FINISH, PATHS, assistShape, beijingNowText, boostShape, finishBody, finishFlagWarning, liveListCoverage, readAllLiveRaiseTasks, readBoostState,
    readLatestInterfere, unitsYuan, windowContains,
} from './boost-common.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { COMMAND_UNRUN } from './overall-table.mjs';
import { MAR_GOAL_LIVE, addSceneNotes, isOverallPlan } from './plan-state.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const NO_TASK = '(no boost task)';
export const FINISHED = 'finished';
/**
 * What the result says of a 推直播间 plan (outcome.notes, preview and run alike): which of the two ways the page ends a live task this command takes, and what neither of its reads can see
 * (header: THE OLDER PATH, NOT SENT).
 */
export const LIVE_STOP_NOTE = 'the plan is a 推直播间 plan: its 一键起量 task is read from the plan\'s detail and, when the detail lists none, from the 调控 tab\'s 一键调速 list (where a live plan\'s task was '
    + 'seen on 2026-12-02), and ended as the page\'s 结束调控 ends it (batch_update_operation optType 6 on the task id; really run that day). A 一键控量 task is in neither read, so "no task" is said of 一键起量 only; '
    + 'the older 一键调速 panel\'s requests (set-roi2-raise / set_roi2_budget_slow) are not sent';

export const options = {
    id: { type: 'string' }, from: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan boost-stop — END the 一键起量 task of a 推商品 plan (结束调控) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE per run) — the "id" of a row of qianchuan uni-campaigns (全域推广 · 推商品) or qianchuan uni-live-campaigns (推直播间);
                       its task is the one its detail lists
  --from <task id>     (optional) the id of the task you expect the plan to have NOW (digits): a plan whose task is another one, or has none, is not written
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the plan table's 调控工具 → 一键起量 「结束调控」 (the confirm dialog 「确定要结束调控吗？」). It is the page's FINISH — neither a pause nor a delete (those are other operations of the
same dialog and are not offered here) — and this command promises no way back (restorable false): what a finished task can still do is not known. One request per run: POST ${PATHS.operation}
{ objects: [{ objectID: <the plan's task id>, type: 1 }], optType: ${OPT_FINISH} } (${OPT_FINISH} is the page's OperationType.Frozen).
The task is the entry of scene 1 of the plan detail's assistTaskInfoMap that carries an id. That the detail lists the task so is an inference: the plan table's own cell reads the task from the
plan table's row, and no capture shows either carrying a task — if the platform lists it only on the row, this command finds no task and sends nothing (end it in the page). A plan with no task listed needs
nothing (NO_CHANGE_NEEDED) only when the plan's 起量任务 list (its newest entry) corroborates it (empty, or the entry's window does not contain the present moment). An entry that shows a task running right now while
the detail lists none: the two reads disagree, and the plan is BLOCKED (nothing sent) instead of being called finished — and so it is when the entry's times are not in the plain "YYYY-MM-DD HH:mm:ss" form (the
format was never seen, so the entry cannot be placed against the present moment) and when the list cannot be read at all: no corroboration, no "nothing to stop". A task whose own finish flag
(operation.finish) reads false is WARNED of (stderr, "warnings", the preview's detail), not blocked: the platform decides. The read-back is the plan's detail again: finished = no task with that id is listed any more, or its finish is not
offered (visible false) although it was offered before; an entry that says nothing about it leaves the target ACCEPTED_UNVERIFIED.
The plan's kind is not tested (the finish dialog does not depend on it): a task that a 推直播间 plan's detail lists under scene 1 is finished the same way — the 结束调控 of the live 一键调速 cell
(page code as served 2026-11-25). NOT covered, and never sent: a live row that the plan table shows in its older 一键调速 panel (interfereToolInfo.interfereToolStatusForShow Raising 3 / Slowing 9)
is stopped by another request (POST set-roi2-raise or set_roi2_budget_slow with { adId: <plan id>, interfereOptType: 2 }); which path a live task gets is not known and this tool reads neither row
field — end it in the page. A live plan whose detail lists no task is still never called "nothing to stop" while its 起量任务 list shows a task running now (BLOCKED, as above); a 一键控量 task is in
neither read (the list is asked for raise tasks only), so for a live plan "nothing to stop" speaks of 一键起量 only (the result's notes say so).
A 推直播间 plan — REALLY RUN on 2026-12-02: the plan's detail listed no task while one ran, so for a live plan whose detail lists none this command reads the 调控 tab's 一键调速 list
(list-required, AssistTaskScene 1; seen on the wire): its one row that is not ended is the task; none is NO_CHANGE_NEEDED; the read-back is that list again, finished = the row reads an
ended status (51 「已终止」). This outranks what the paragraph above says of live plans. The list is read to its end (10 rows a page, a few pages at most): a list read only in part with no
running row is BLOCKED, never "nothing to stop". A row that reads 41 (调控失败) is a failed task, not a running one. The row's own finish flag decides before anything is sent: not visible and
editable, or no finish among the operations the row carries (an ended row, a paused 119 row) is BLOCKED; a row that carries no operations is warned of and sent. The read-back waits 2.5, 4 and 6 s
while the row still reads as not ended (reads only; the finish is sent once).
A 乘方 plan (adlabScene 1) has the same 调控工具 column in its own table: the command runs as for a 全域 plan and says the scene (plan.adlabScene, plan.scene and one note).
That is a 推商品 plan of the 乘方 scene; a 推直播间 plan of the 乘方 scene is BLOCKED (nothing sent): its 一键调速 list and finish were never read — end the task in the page.
${BOOST_AVAILABILITY_HELP}${OUTCOMES_HELP}`;

const summaryOf = (task) => (task === null ? null : { id: task.id, name: task.name, budgetYuan: task.budgetUnits === null ? null : unitsYuan(task.budgetUnits), startTime: task.startTime, endTime: task.endTime, showStatus: task.showStatus });

/** A platform text shortened for a message (the platform's own words, never more than 40 characters of them). */
const clip = (text) => (typeof text === 'string' && text.length > 40 ? `${text.slice(0, 40)}…` : text);

/**
 * What a read-back shows about the task: 'finished', 'still listed (finish offered)' or 'still listed (…cannot be told)'. An entry whose finish was NOT offered before the write either (`before`, the
 * state read first) shows nothing new by not offering it now, so it is never called finished on that alone.
 */
export function stopValue(after, taskId, before = null) {
    const task = after.assist.raise;
    if (task === null) return FINISHED;
    if (task.id !== taskId) return FINISHED;
    const op = Object.hasOwn(task.operation, 'finish') ? task.operation.finish : null;
    if (op !== null && op.visible === false) {
        const was = before?.assist.raise?.id === taskId && before.assist.raise.operation.finish?.visible === false;
        return was ? 'still listed (its finish was not offered before the write either: this read shows nothing new)' : FINISHED;
    }
    if (op !== null && op.visible === true) return 'still listed (finish offered)';
    return 'still listed (its entry does not say whether the finish is still offered)';
}

export const STILL_NOT_ENDED = 'still listed as not ended';

/**
 * What the 一键调速 list shows of the task after the write: FINISHED only on an ended code; a row that is gone or still not ended is said as it is. `listing` (the read the row was looked for
 * in) makes "gone" honest: a row not found in a list read only in part is said to be outside the pages read.
 */
export function liveStopValue(row, listing = null) {
    if (row === null && listing !== null && listing.complete === false) return `not in the pages of the 一键调速 list that were read (${liveListCoverage(listing)}; whether it was finished cannot be told)`;
    if (row === null) return 'not in the 一键调速 list any more (whether it was finished cannot be told)';
    if (row.ended) return FINISHED;
    if (row.deleted) return 'reads as deleted';
    if (row.failed) return `reads as failed, not ended (adDeliveryType ${row.deliveryType}${row.deliveryName === null ? '' : ` ${row.deliveryName}`})`;
    return `${STILL_NOT_ENDED} (adDeliveryType ${row.deliveryType}${row.deliveryName === null ? '' : ` ${row.deliveryName}`})`;
}

const safeName = (name) => (typeof name === 'string' ? name.slice(0, 40) : '');

/**
 * What the 一键调速 list's row says of its own 结束调控 (assistTaskInfoMap["1"].operation.finish), before anything is sent: { blocked, warning } (each text or null). The page shows the control only
 * when the flag is there, visible and editable. A row that carries its operations WITHOUT a finish key offers none (an ended row reads so, and a real 119 「已暂停」 row did: docs/VALIDATION.md) —
 * blocked. A row that carries no operations at all says nothing (what a running row carries was never captured): a warning, and the platform decides.
 */
export function liveFinishCheck(task, planId) {
    const flag = Object.hasOwn(task.operation, 'finish') ? task.operation.finish : null;
    const status = `adDeliveryType ${task.deliveryType}${task.deliveryName === null ? '' : ` ${safeText(task.deliveryName, [task.id, planId]).slice(0, 40)}`}`;
    if (flag !== null) {
        if (flag.visible === true && flag.editable === true) return { blocked: null, warning: null };
        const reason = flag.reason === null ? 'no reason given' : `the platform's reason: ${safeText(flag.reason, [task.id, planId]).slice(0, 200)}`;
        return {
            blocked: `the 一键调速 list ${flag.visible !== true ? 'does not offer' : 'disables'} 结束调控 for task ${task.id} (operation.finish: visible ${flag.visible}, editable ${flag.editable}; ${reason}; ${status}; `
                + 'the page offers it only when both are true): nothing is sent — end it in the page if the page offers it',
            warning: null,
        };
    }
    if (task.operationSeen) {
        return {
            blocked: `the row of task ${task.id} in the 一键调速 list carries its operations but no 结束调控 among them (no operation.finish; ${status}): the page does not offer the finish for it, `
                + 'so nothing is sent. The task is NOT ended by that (a paused task may start again by itself): read it in the page',
            warning: null,
        };
    }
    return {
        blocked: null,
        warning: `the row of task ${task.id} in the 一键调速 list carries no operation flags at all (${status}): whether the page offers 结束调控 for it is unknown; the platform decides`,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account option is the first of them.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan whose 一键起量 task is to be ended', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const from = opts.from === undefined ? null : parseIdList(opts.from, { name: 'from', max: 1 })[0];
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const before = await readBoostState(t, account, id);
        let task = before.assist.raise;
        const blocked = [];
        const warnings = [];
        let corroboration = null;
        // A 推直播间 plan of the 乘方 scene: neither its 一键调速 list nor its finish was ever read (boost-tasks: NOT_MODELLED; boost-start and boost-edit block it) — nothing is read further, nothing sent.
        const overallLive = before.state.marGoal === MAR_GOAL_LIVE && isOverallPlan(before.state);
        if (overallLive) {
            blocked.push(`the plan is a 推直播间 plan of the 乘方 scene (adlabScene ${before.state.adlabScene}): this command ends the 一键起量 task of a 全域 plan, read from the 全域 plan's 一键调速 list, and the `
                + '乘方 tables\' live 一键调速 list and finish were never read — not covered, so neither "nothing to stop" nor a finish is claimed: end the task in the page');
        }
        // A live plan whose detail lists no task: its task is in the 一键调速 list (header: A 推直播间 PLAN).
        const fromList = !overallLive && task === null && before.state.kind === 'live';
        const liveRunning = async () => (await readAllLiveRaiseTasks(t, account, id)).tasks.filter((x) => x.running);
        let liveList = null;
        let failedListed = 0;
        if (fromList) {
            const listing = await readAllLiveRaiseTasks(t, account, id);
            const running = listing.tasks.filter((x) => x.running);
            const failed = listing.tasks.filter((x) => x.failed);
            failedListed = failed.length;
            liveList = {
                day: listing.day, listed: listing.tasks.length, running: running.map((x) => x.id), ...(failed.length ? { failed: failed.map((x) => x.id) } : {}),
                total: listing.total, pages: listing.pages, complete: listing.complete,
            };
            if (running.length === 1) {
                [task] = running;
                const check = liveFinishCheck(task, id);
                if (check.blocked !== null) blocked.push(check.blocked);
                if (check.warning !== null) {
                    warnings.push(check.warning);
                    ctx.note?.(`note: ${check.warning}`);
                }
            } else if (running.length > 1) blocked.push(`the plan's 一键调速 list shows ${running.length} tasks that are not ended (${running.map((x) => x.id).join(', ')}): the platform allows one, so this tool cannot tell which to end; nothing is sent — end them in the page`);
            else if (!listing.complete) {
                blocked.push(`the plan's 一键调速 list was not read to its end (${liveListCoverage(listing)}) and no running task is among the rows read: this tool does not say "no task is running" of a list `
                    + 'it read in part. Nothing is sent: read the list with qianchuan boost-tasks, or end a running task in the page');
            }
        }
        if (task === null && !fromList && !overallLive) {
            // "Nothing to stop" rests on a reading of the detail nobody has seen answer with a task (and the page's own cell reads the task from the plan-table row: boost-common.mjs, point 3), so it is
            // claimed ONLY when the plan's own 起量任务 list corroborates it — the list is empty, or its newest entry's window does not contain the present moment. Everything else BLOCKS the plan
            // (nothing is sent): an entry running now (the two reads disagree), an entry whose times cannot be placed against the present moment (a form that was never seen) and a list that cannot be read.
            try {
                const { latest } = await readLatestInterfere(t, account, id);
                if (latest !== null) {
                    const running = windowContains(latest, beijingNowText());
                    corroboration = { newest: { startTime: latest.startTime, endTime: latest.endTime, budgetYuan: unitsYuan(latest.budgetUnits) }, windowContainsNow: running };
                    if (running === true) {
                        blocked.push('the plan\'s 起量任务 list shows a task whose window contains the present moment, but the plan\'s detail lists no task: the two reads disagree, so this tool cannot tell what to finish '
                            + '(nothing is sent; read the plan in the page, or qianchuan boost-tasks, and end a running task there — this tool ends only a task the plan\'s detail lists; give its id with --from once the detail lists it)');
                    } else if (running === null) {
                        blocked.push(`the plan's detail lists no 一键起量 task, and the newest entry of the plan's 起量任务 list (start ${JSON.stringify(clip(latest.startTime))}, end ${JSON.stringify(clip(latest.endTime))}) has times in a form this tool `
                            + 'does not read (only the plain "YYYY-MM-DD HH:mm:ss" is compared; the format of that list was never seen), so whether a task is running now cannot be told — and the detail\'s map was never seen with a task either, '
                            + 'so "nothing to stop" is not claimed. Nothing is sent: read the plan in the page, or qianchuan boost-tasks, and end a running task there (this tool ends only a task the plan\'s detail lists)');
                    }
                } else corroboration = { newest: null };
            } catch (err) {
                if (stopOf(err) !== null) throw err;
                const said = String(err?.message ?? err).replace(/\d{6,}/g, '<digits>');
                corroboration = { unavailable: said };
                blocked.push(`the plan's detail lists no 一键起量 task, and the plan's 起量任务 list could not be read (${said}), so nothing corroborates "no task is running" (the detail's map was never seen with a task) and this tool `
                    + 'does not claim it. Nothing is sent: read the plan in the page, or qianchuan boost-tasks, and end a running task there (this tool ends only a task the plan\'s detail lists)');
                ctx.note?.(`note: the plan's 起量任务 list could not be read (${said}), so "no task is running" cannot be confirmed: the plan is blocked, nothing is sent`);
            }
        } else if (task !== null && !fromList) {
            const warning = finishFlagWarning(task);
            if (warning !== null) {
                warnings.push(warning);
                ctx.note?.(`note: ${warning}`);
            }
        }
        // An expectation (--from) that the plan does not meet is a conflict, not "nothing to do".
        const noChange = task === null && blocked.length === 0 && from === null;
        const plan = {
            id, current: task === null ? NO_TASK : task.id, desired: FINISHED, noChange,
            ...(blocked.length ? { blocked } : {
                previewDetail: task === null ? (fromList ? `no running 一键起量 task is in the plan's 一键调速 list (${liveList.listed} listed for ${liveList.day}, none running${failedListed ? `; ${failedListed} failed (调控失败, adDeliveryType 41), which is not running` : ''})` : 'no 一键起量 task is listed on the plan')
                    : `will end the plan's 一键起量 task ${task.id}${fromList ? ` 「${safeName(task.name)}」, read from the 一键调速 list` : ''} (结束调控)${warnings.length ? (fromList ? ' — WARNING: the row does not say whether the page offers the finish (see warnings)' : ' — WARNING: the platform\'s own finish flag for this task reads false (see warnings); it will most likely refuse') : ''}`,
            }),
            approvedCurrent: from ?? undefined,
            conflictCheck: fromList ? async () => { const now = await liveRunning(); return now.length === 1 ? now[0].id : now.length === 0 ? NO_TASK : `${now.length} running tasks`; }
                : async () => (await readBoostState(t, account, id)).assist.raise?.id ?? NO_TASK,
        };
        let answered = null;
        let parts = null;
        let observed = null;
        let reads = 1;
        let objectRefused = false;
        const request = () => { parts = planWriteParts(account, PATHS.operation, finishBody(task.id)); return parts; };
        const { flag: refusal, send } = watchRefusal(async () => {
            const sent = await sendWrite(t, site, buildPlanWrite(request()));
            answered = boostShape(sent.envelope);
            const rows = Array.isArray(sent.data?.results) ? sent.data.results : [];
            objectRefused = rows.length > 0 && rows.every((r) => r !== null && typeof r === 'object' && r.flag === false);
            return sent;
        });
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'adId', endpointName: 'batch_update_operation', attempts: () => writeAttempts(t),
            platformIdOf: () => (task === null ? id : task.id),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            // The list may lag behind the finish (boost-start and boost-edit wait on the same list): READS only, while the row still reads as not ended; never after a refusal.
            verify: fromList ? patientVerify(async () => {
                // only the task's own row is looked for: the paging stops at its page (boost-common.mjs readAllLiveRaiseTasks untilId)
                const listing = await readAllLiveRaiseTasks(t, account, id, { untilId: task.id });
                const row = listing.tasks.find((x) => x.id === task.id) ?? null;
                observed = { value: liveStopValue(row, listing), shape: null, task: row === null ? null : { ...summaryOf(row), deliveryType: row.deliveryType, deliveryName: row.deliveryName } };
                return new Map([[id, observed]]);
            }, (p, obs) => obs !== undefined && typeof obs.value === 'string' && obs.value.startsWith(STILL_NOT_ENDED), {
                pause: ctx.sleep, refused: () => refusal.refused || objectRefused, onReads: (n) => { reads = n; },
            }) : async () => {
                const after = await readBoostState(t, account, id);
                observed = { value: stopValue(after, task.id, before), shape: assistShape(after.assist), task: summaryOf(after.assist.raise) };
                return new Map([[id, observed]]);
            },
            readValue: (o) => o.value,
            restorable: false, maxTargets: 1,
        });
        // The scene note speaks of the 商品乘方 table (a 推商品 plan's); a live plan of the 乘方 scene is blocked with its own reason instead.
        if (before.state.kind !== 'live') addSceneNotes(outcome, [before.state], `${BOOST_SCENE_ENTRY}; ${COMMAND_UNRUN} — this command promises no way back`);
        if (before.state.kind === 'live') outcome.notes = [...(outcome.notes ?? []), LIVE_STOP_NOTE];
        const item = outcome.items[0];
        const wrote = outcome.platformWrites > 0;
        return finishWrite({
            site, command: 'boost-stop', execute: opts.execute, run: outcome, ctx,
            extra: {
                to: FINISHED, optType: OPT_FINISH, restorable: false,
                plan: { id, marGoal: before.state.marGoal, kind: before.state.kind, adlabScene: before.state.adlabScene, scene: before.state.scene, deleted: before.state.deleted },
                task: summaryOf(task), detailShape: assistShape(before.assist), ...(warnings.length ? { warnings } : {}),
                ...(corroboration === null ? {} : { queue: corroboration }),
                ...(liveList === null ? {} : { liveList }),
                ...(answered === null ? {} : { answerShape: answered }),
                ...(observed === null ? {} : { readBack: { detailShape: observed.shape, task: observed.task, ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : fromList ? {
                    grade: 'A', seenOnTheWire: true,
                    basis: 'the page\'s own 结束调控 of a 推直播间 plan\'s 一键起量 task was captured four times on 2026-12-02 with exactly this body and answered flag true; the task and its ended state (adDeliveryType 51) were read from the 一键调速 list (docs/VALIDATION.md section 85)',
                } : {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the plan table\'s 「结束调控」 dialog builds exactly this request (uni-pmc index~28 module 117122 @51538 → module 203714 @6040 → batch_update_operation)',
                },
                ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED
                    ? {
                        next: fromList
                            ? `read the plan's 一键调速 list (qianchuan boost-tasks --id ${id}) before anything else: the task may or may not be finished. Nothing was retried`
                            : 'read the plan\'s detail (qianchuan campaign-detail) before anything else: the task may or may not be finished. Nothing was retried',
                    } : {}),
            },
        });
    } finally {
        t.close();
    }
}
