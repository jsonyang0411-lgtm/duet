// `qianchuan heat-bid` (WRITE: a preview unless --execute): change the bid (我的出价, 元/成交) of ONE 控成本追投 素材追投 task whose goal is 直播间成交 — the 调控 tab's inline 出价 cell (QC-16).
//
// AVAILABILITY, in the four levels: (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the tab's
// code reads; (3) real execution authorized — NO; (4) really executed and read back — NO. EVIDENCE GRADE B (uni-pmc as served 2026-11-25; never seen on the wire: the account never had a 推直播间
// plan, so no task); the reads before and after are heat-tasks-common.mjs's (its configuration read is grade A).
//
// THE REQUEST — the bid cell `AssistTaskCenterBid` (AdDetailTabs~14 module 289602 @63011): it shows "-" and no editor for a task without a bid (`bid ? "" : "-"`, @63513), its edit icon is
// disabled with `operation.editOperation.msg` when `operation.editOperation.editable` is false (@63011 ff.), and its save `T` (@64406) first runs the edit modal's own bid validator
// (`x.validate(Cd.Bid)`: module 572330's `L`, index~160 @15911, with the modal opened in Edit mode on the row) and then calls `N1({ taskId: row.id, bid: currency(bid).multiply(1e5).value })`
// (currency.js, index~139 module 209744) → ~26 @29544 `nDV({ updateBidInfos: [{ id: taskId, value: bid }] })` → POST /ad/api/promotion/v1/batch_update_bid (index~144 @10629 `T`; the path
// index~165 @79627; the plan table's request layer: the account in the query only, the qc-* signature headers — plan-common.mjs planWriteParts / buildPlanWrite):
//     { "updateBidInfos": [{ "id": "<task id, the row's id as text>", "value": <yuan × 100000, a JSON number> }] }
// THE ANSWER: `T` reads it with the same parser as batch_update_operation's (index~144 @8725 `g`): success = status_code 0, then the failed objects of data.results[{ flag, object: { objectId },
// error: { errorMessage } }]; the cell then reports 「修改成功」 whenever status_code is 0 — EVEN WHEN THE ITEM FAILED (it reads only the first value of `g`'s answer): a PAGE FLAW this command
// does not copy. It judges status_code (sendWrite) AND the item's flag (plan-common.mjs parseOperationAnswer: flag false is FAILED with the platform's words).
// THE PAGE'S RULES (the validator `L` = D, S, A, C, E, R of index~160 @15292–@15911, which the inline cell runs — the same validator the create modal runs, so no rule of the create is missing
// here): not empty, a number, at least 0.1 (「出价不能低于0.1元」), at most 10000 (「出价不能高于10,000元」), at most two decimals (「仅支持最多2位小数」) — usage errors, before anything is opened;
// not above the task's own budget (`R`: `Number(bid) > Number(formValue.budget)` → 「出价不能高于预算」; formValue.budget is the task's budget in yuan, `Cn3(assistTaskInfo.budget)`, index~160
// @12136) and, when the account's whitelist holds `live_r2_assist_task_material_heat_quota` true, 5 × bid not above the budget (「根据您的出价，当前预算过低，预算建议高于5倍出价，请提高预算或降低出价」,
// @15292) — BLOCKS (nothing sent), the whitelist read with GET get-whitelist (overall-table.mjs readWhitelist; a flag the map does not hold is off, as `window.whiteList.x` reads undefined).
// STATE — the plan's task list asked for THIS task (heat-tasks-common.mjs readHeatTasks, today, every status, AssistTaskFilter.AssistTaskIDs [task], one page — as heat-stop reads it; the
// re-read before the write and the read-back are the same read): the task must be listed (else BLOCKED, with what is known: not in the list as read now — another
// plan's task or not listed yet; on a listing not read to its end, that it is incomplete), must be a 素材追投 task as the tab knows one (its own non-empty material list, smartBidType 0 / 7: the
// answer names no primary plan for a row), must not be deleted or ended (BLOCKED: this tool does not touch
// a task that is over), must be a 控成本 task (smartBidType 0) whose goal is 直播间成交 (the edit modal's own reading, index~160 @12602) and must carry a bid (BLOCKED otherwise: the cell has no
// editor); its `operation.editOperation.editable` false BLOCKS with the platform's msg; an editOperation the row does not carry is unknown — said — and the platform decides. A task that already
// has the bid needs nothing (NO_CHANGE_NEEDED). --from (optional) is the bid the operator approved it to have NOW: the task is re-read immediately before the write and is not written when it no
// longer reads that (STATE_CONFLICT).
// THE READ-BACK: the list again (reads only; patient: after 2.5, 4 and 6 s while the bid still reads as before); the name, mode, goal, budget and ROI goal must not move (CHANGED_WITH_SIDE_EFFECT
// otherwise), the status may. Restorable: the same command with --to <the old bid> --from <the new one>.

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { bidQuotaProblem } from './heat-common.mjs';
import { BID_PATH, DELETED_CODE, HEAT_AVAILABILITY_HELP, MODES, WRITE_READ_METRICS, findHeatTask, notListedReason, readHeatTasks, refusedByFlags, unrecognisedReason } from './heat-tasks-common.mjs';
import { flagValue, readWhitelist } from './overall-table.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { parseYuan } from './plan-budget.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

/** The page's bid range in yuan (`A` and `C`, index~160 @15292 ff.) and in 1/100000 yuan. */
export const BID_MIN_UNITS = 10000;
export const BID_MAX_UNITS = 1000000000;
/** The account flag that turns on the 5 × bid rule (index~160 @15292). */
export const QUOTA_FLAG = 'live_r2_assist_task_material_heat_quota';
/** The goal that has a bid: 直播间成交 (ExternalAction LiveSuccessPayAction 169, read back by the edit modal's rule). */
const GOAL_LIVE_PAY = 169;
/** The task list the state is read from: every status, narrowed to the target task via AssistTaskFilter.AssistTaskIDs (as heat-stop reads it). */
const ALL = 'all-including-deleted';
const TARGET_PAGE_SIZE = 20;
const LIST_PAGES = 1;
/** What a bid change must not move (CHANGED_WITH_SIDE_EFFECT otherwise), and what may move. */
const WATCH_FIELDS = ['name', 'smartBidType', 'goalCode', 'budgetYuan', 'ecpRoi2Goal'];
const EXPECT_FIELDS = ['statusCode'];

export const options = {
    id: { type: 'string' }, task: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan heat-bid — change the bid of a 控成本 素材追投 task (直播间成交) of a 推直播间 plan (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 with --scene overall)
  --task <task id>     the task (digits; ONE) — the "id" of a row of qianchuan heat-tasks --id <plan>
  --to <yuan>          the bid (元/成交) the task should have: plain digits with at most two decimals, 0.1 to 10000 (the page's own limits)
  --from <yuan>        (optional) the bid the task is approved to have NOW: a task that no longer reads it is not written
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the 调控 tab's inline 出价 cell of a task row. It changes the bid of a 控成本追投 task whose goal is 直播间成交, and nothing else. One request per run:
POST ${BID_PATH} { updateBidInfos: [{ id: <task id>, value: <yuan × 100000> }] } (the cell's own conversion: 30.5 yuan is 3050000).
The answer: the page's cell says 「修改成功」 from status_code alone, even when the item failed; this command judges status_code AND the item's flag in data.results — a flag false is FAILED
with the platform's words.
Before the write (a preview too) the plan's task list is asked for this task (qianchuan heat-tasks' requests, today, every status, narrowed to the task id: one read however many tasks
the plan has) and the account's whitelist. A task it does not hold is BLOCKED, nothing
sent: not in the list as read now (another plan's task, or not listed yet — read qianchuan heat-tasks again shortly; on a listing not read to its end the block says it is incomplete); a row
that is not a 素材追投 task as the tab knows one (no own non-empty material list, a smartBidType other than 0 / 7) is BLOCKED. The task must also be not deleted, not ended,
a 控成本 task (smartBidType 0) with the goal 直播间成交 and a bid (the cell has no editor otherwise) — else BLOCKED, nothing sent. The page's rules, which the inline cell runs before it saves
(the same validator as the create modal's, so no rule is left out): 0.1 to 10000 yuan with at most two decimals (usage errors), not above the task's budget (「出价不能高于预算」), and with the
account flag ${QUOTA_FLAG} on, 5 × the bid not above the budget (「…预算建议高于5倍出价…」) — BLOCKED; both compared as the page compares them, in floating point on the texts
(so 5 × 20.01 against a budget of 100.05 is refused, as the page refuses it). The row's editOperation.editable false BLOCKS with the platform's msg; a row that does not
carry editOperation leaves it unknown (said on stderr and in "warnings"; the platform decides). A task that already has the bid is NO_CHANGE_NEEDED. --from is re-read immediately before the
write (STATE_CONFLICT when it no longer holds).
The read-back is the same list again — patient: read again after 2.5, 4 and 6 seconds while the bid still reads as before (reads only; the write is never sent again). The task's name, mode, goal,
budget and ROI goal must not move (CHANGED_WITH_SIDE_EFFECT otherwise); its status may.
${HEAT_AVAILABILITY_HELP}${OUTCOMES_HELP}${RESTORE_HELP}`;

/** The body of the inline 出价 cell for one task (~26 @29544). */
export function bidBody(taskId, units) {
    if (typeof taskId !== 'string' || !/^[1-9]\d{0,31}$/.test(taskId)) throw new TypeError('bidBody: taskId must be an id as text');
    if (!Number.isSafeInteger(units) || units < BID_MIN_UNITS || units > BID_MAX_UNITS) throw new TypeError('bidBody: units must be a bid of 0.1 to 10000 yuan in 1/100000 yuan');
    return { updateBidInfos: [{ id: taskId, value: units }] };
}

/** --to / --from as the command takes them (see the help); every problem is a usage error. */
export function bidOption(value, label) {
    if (value === undefined || value === '') throw usageError(`${label} is required: the bid in yuan per 成交 (0.1 to 10000, at most two decimals)`);
    const b = parseYuan(value, { label, maxDecimals: 2 });
    if (b.units < BID_MIN_UNITS) throw usageError(`${label} is below 0.1 yuan: the page refuses it (「出价不能低于0.1元」)`);
    if (b.units > BID_MAX_UNITS) throw usageError(`${label} is above 10000 yuan: the page refuses it (「出价不能高于10,000元」)`);
    return b;
}

/** What the read-back and the conflict check compare: the bid as yuan text and the fields a bid change must leave alone (never undefined: a field the row lacks reads null). */
export function bidState(row) {
    return {
        value: row.bidYuan ?? '(no bid)', name: row.name ?? null, smartBidType: row.mode.code ?? null, goalCode: row.goal.code ?? null, budgetYuan: row.budgetYuan ?? null,
        ecpRoi2Goal: row.ecpRoi2Goal ?? null, statusCode: row.status.code ?? null,
    };
}

/**
 * Why the task's bid is not written by this run: { unsound (the task is not one whose bid this command changes: wins over NO_CHANGE_NEEDED), gates (the platform's lock and the page's budget
 * rules: they matter only when a write would be sent), warnings, rules }.
 */
export function bidChecks(entry, listing, { taskId, planId, to, quotaFlag }) {
    const unsound = [];
    const gates = [];
    const warnings = [];
    if (entry === null) {
        unsound.push(notListedReason(taskId, planId, listing));
        return { unsound, gates, warnings, rules: null };
    }
    const { row } = entry;
    const unknown = unrecognisedReason(taskId, row);
    if (unknown !== null) return { unsound: [unknown], gates, warnings, rules: null };
    if (row.status.code === DELETED_CODE) unsound.push(`task ${taskId} reads as deleted (已删除)`);
    else if (row.status.group === 'ended') unsound.push(`task ${taskId} reads 调控结束: this tool does not change a task that is over`);
    if (row.mode.code !== MODES.custom.code) unsound.push(`task ${taskId} is not a 控成本追投 task (smartBidType ${row.mode.code ?? 'none'}): only a 控成本 task with the goal 直播间成交 has a bid`);
    else if (row.goal.code !== GOAL_LIVE_PAY) unsound.push(`task ${taskId}'s goal is ${row.goal.name ?? `not 直播间成交 (externalAction ${row.goal.externalAction ?? 'none'}, deepExternalAction ${row.goal.deepExternalAction ?? 'none'})`}: only a 直播间成交 task has a bid`);
    else if (row.bidYuan === null) unsound.push(`task ${taskId} carries no bid: the tab's 出价 cell shows "-" and offers no editor`);
    const edit = row.editOperation;
    if (edit === null) warnings.push('the task\'s row carries no editOperation: whether the tab lets its cells be edited is unknown; the platform decides');
    else if (edit.editable === false) gates.push(`the tab disables the edits of task ${taskId} (operation.editOperation.editable false; ${edit.msg === null ? 'no reason given' : `the platform's msg: ${safeText(edit.msg, [taskId, planId]).slice(0, 200)}`}): nothing is sent`);
    const rules = { budgetYuan: row.budgetYuan, notAboveBudget: null, quotaFlag, fiveTimesBid: quotaFlag === true ? null : 'not applied (the account flag is not on)' };
    if (row.budgetYuan === null) {
        gates.push(`task ${taskId} carries no budget, so the page's rule 「出价不能高于预算」 cannot be checked: nothing is sent`);
    } else {
        // the page's own arithmetic on the same texts (index~160 @15292 `R`): `Number(bid) > Number(budget)` and `5*Number(bid) > Number(budget)` in floating point — so 20.01 against 100.05
        // (5 × 20.01 = 100.05000000000001) is refused exactly where the page refuses it (heat-common.mjs bidQuotaProblem, heat-start's own implementation of that test)
        rules.notAboveBudget = !(Number(to.text) > Number(row.budgetYuan));
        if (!rules.notAboveBudget) gates.push(`the bid ${to.text} is above the task's budget ${row.budgetYuan}: the page refuses it (「出价不能高于预算」) — nothing is sent`);
        if (quotaFlag === true) {
            const problem = bidQuotaProblem({ text: to.text }, { text: row.budgetYuan });
            rules.fiveTimesBid = problem === null;
            if (problem !== null) gates.push(`for task ${taskId}: ${problem} — nothing is sent`);
        }
    }
    return { unsound, gates, warnings, rules };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists; the account option first.
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan the task belongs to', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.task === undefined || opts.task === '') throw usageError('--task is required: the 素材追投 task whose bid to change (the "id" of a row of qianchuan heat-tasks)');
    const [taskId] = parseIdList(opts.task, { name: 'task', max: 1 });
    if (taskId === planId) throw usageError('--task is the plan\'s own id: give the id of one of its 素材追投 tasks (qianchuan heat-tasks lists them)');
    const to = bidOption(opts.to, '--to');
    const from = opts.from === undefined ? null : parseYuan(opts.from, { label: '--from', maxDecimals: 5, allowZero: true });
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const day = beijingDate(0, ctx.now?.() ?? Date.now());
        const read = (reuse) => readHeatTasks(t, account, { planId, day, status: ALL, taskIds: [taskId], pageSize: TARGET_PAGE_SIZE, maxPages: LIST_PAGES, metrics: WRITE_READ_METRICS, allowOverall: true, ...reuse });
        const listing = await read({});
        const quotaFlag = flagValue(await readWhitelist(t, account), QUOTA_FLAG);
        const entry = findHeatTask(listing, taskId);
        const { unsound, gates, warnings, rules } = bidChecks(entry, listing, { taskId, planId, to, quotaFlag });
        for (const w of warnings) ctx.note?.(`note: ${w}`);
        const current = entry === null ? '(not listed)' : bidState(entry.row).value;
        const noChange = unsound.length === 0 && current === to.text;
        const blocked = noChange ? [] : [...unsound, ...gates];
        const plan = {
            id: taskId, current, desired: to.text, noChange,
            ...(blocked.length ? { blocked } : { previewDetail: noChange ? `task ${taskId} already has the bid ${to.text}` : `will set the bid of 素材追投 task ${taskId} of plan ${planId} from ${current} to ${to.text} yuan per 成交${warnings.length ? ' — see warnings' : ''}` }),
            approvedCurrent: from === null ? undefined : from.text,
            conflictCheck: async () => {
                const again = findHeatTask(await read({ config: listing.config, plan: listing.plan }), taskId);
                return again === null ? '(not listed)' : bidState(again.row).value;
            },
            ...(entry === null ? {} : { watched: bidState(entry.row) }),
        };
        let parts = null;
        const request = () => { parts = planWriteParts(account, BID_PATH, bidBody(taskId, to.units)); return parts; };
        let lastRead = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            lastRead = await read({ config: listing.config, plan: listing.plan });
            const map = new Map();
            for (const p of asked) { const again = findHeatTask(lastRead, p.id); if (again !== null) map.set(p.id, bidState(again.row)); }
            return map;
        };
        // A refusal — status_code not 0 (watchRefusal), or the item refused by name with flag false — applied nothing: the read-back is not waited for then.
        let flagRefused = false;
        const { flag: refusal, send } = watchRefusal(async () => {
            const sent = await sendWrite(t, site, buildPlanWrite(request()));
            flagRefused = refusedByFlags(sent.data, [taskId]);
            return sent;
        });
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'adId', endpointName: 'batch_update_bid', attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current && observed.value !== p.desired,
                { pause: ctx.sleep, refused: () => refusal.refused || flagRefused, onReads: (n) => { reads = n; } }),
            readValue: (o) => o.value,
            watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
            restorable: true, maxTargets: 1,
        });
        // A bid that read with more than two decimals before the write cannot be written back by this command (the page takes two): no restore entry for it.
        for (const it of outcome.items) {
            if (it.restore && /\.\d{3,}$/.test(String(it.restore.to))) {
                it.restore = null;
                outcome.restore = outcome.restore.filter((r) => r.targetId !== it.targetId);
                outcome.notes = [...(outcome.notes ?? []), `no restore entry for ${it.targetId}: the bid it read before has more than two decimals, which this command does not write; currentValue says what it was`];
            }
        }
        const item = outcome.items[0];
        const wrote = outcome.platformWrites > 0;
        const after = lastRead === null ? null : findHeatTask(lastRead, taskId);
        const summary = (row) => (row === null ? null : {
            id: row.id, name: row.name, status: row.status, mode: row.mode, goal: row.goal.name, budgetYuan: row.budgetYuan, bidYuan: row.bidYuan, editOperation: row.editOperation,
        });
        return finishWrite({
            site, command: 'heat-bid', execute: opts.execute, run: outcome, ctx,
            extra: {
                plan: listing.plan, day, requested: { yuan: to.text, value: to.units },
                task: summary(entry?.row ?? null), rules,
                listing: {
                    total: listing.total, returned: listing.returned, complete: listing.complete, readToEnd: listing.readToEnd, status: ALL,
                    ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}), ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                },
                ...(warnings.length ? { warnings } : {}),
                ...(lastRead === null ? {} : { readBack: { task: summary(after?.row ?? null), ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : {
                    grade: 'B', seenOnTheWire: false,
                    basis: 'the 调控 tab\'s inline 出价 cell builds exactly this request (uni-pmc as served 2026-11-25: AdDetailTabs~14 module 289602 @64406 → AdDetailTabs~26 @29544 → index~144 @10629 → batch_update_bid); its validator is the edit modal\'s (index~160 @15911)',
                },
                ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED
                    ? { next: 'read the task first (qianchuan heat-tasks --id <plan> --status all-including-deleted): the bid may or may not have changed. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
