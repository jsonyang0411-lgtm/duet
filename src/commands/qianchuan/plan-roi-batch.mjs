// `qianchuan plan-roi-batch`: change the ROI goal (综合营销ROI目标) of MANY 商品乘方 plans — the 乘方 table's own batch dialog 「为 N 个计划修改综合ROI目标」, ten plans to a request (QC-08).
//
// WHY (2026-10-20): `plan-roi` changes ONE plan per run (the row cell), and every run opens its transport, reads the account, the account's 乘方 table, the plan, re-reads it, writes and reads it
// back: a few hundred 乘方 plans were estimated at seven hours. The page's own batch dialog — and the 阿明查查 extension (dy-ztc.js `updateUniPromotionRoiRecursion`, read 2026-10-20 from the
// deobfuscated v2.0.390 in ~/Desktop/taobao运营/阿明查查CLI项目, outside this repo) — sends up to TEN plans in one request of the same endpoint. This command does that: one transport, one account,
// one read of the 乘方 table's kind, then groups of ten, each read, written with ONE request and read back. Nothing of plan-roi is changed; its checks are reused here as they are.
//
// THE REQUEST, as the React 乘方 table's batch dialog builds it (qc-pmc 27.e82f7d4770.js, the component with triggerType "overall-batch-roi", save handler `ep`; read 2026-10-20 from the saved page code
// in the evidence directory):
//   POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi?aavid&gfversion      Content-Type: application/json
//   body  { ForceAsync: <count > 10>, OptType: 28, UpdateRoi2Infos: [{ value, ID, DeepExternalAction, OverallROICostItems }, …] }
// `rYL({ForceAsync:B.length>10,OptType:28,UpdateRoi2Infos:B.map(e=>({value:e.editRoiGoal,ID:e.id,DeepExternalAction:e.deepExternalAction,OverallROICostItems:e.overallRoiCostItems}))})` — `rYL` is the
// endpoint wrapper the row cell uses too (plan-roi.mjs: async-main.7592535af6.js @236307). A group here is at most ten plans, so ForceAsync is always false: more than ten is the page's asynchronous task
// (a taskId, no per-plan results), which this command never asks for. The cost items are the plan's own list, as the dialog sends the row's (not re-sorted). `value` is sent as a NUMBER (plan-roi's
// choice: the endpoint took a number on a 乘方 plan, docs/VALIDATION.md section 44; 阿明 sends a number too, the dialog sends what its input holds).
// The dialog offers a plan only when `operation.roi2GoalOperation.editable` is TRUE and its deepExternalAction is not 606 ("已为你过滤不支持修改的计划"); this command blocks the same plans
// (an unstated lock blocks here, where plan-roi lets the platform decide: the dialog leaves such a plan out). What it does NOT do of the dialog: the dialog checks each typed goal against the plan's
// suggested bounds (roi2LowerBound / roi2UpperBound of getSuggestedRoiGoal, `I(e, K[id])`; the confirm button stays off while a row has an error); no suggestion is read here, so a goal the dialog
// would refuse can be sent — the platform decides and answers per plan.
// THE ANSWER as the dialog reads it: data.results[{ flag, object: { objectId }, error: { errorMessage } }] — a plan whose row says flag false (or carries an error) failed with those words; the others
// succeeded. plan-common.mjs parseOperationAnswer reads exactly that.
//
// WHAT IS KEPT FROM plan-roi (the same functions, imported): the goal's format and bounds (parseRoi: at most two decimals, 0.01 <= goal < 10000), the plan's state from its detail (readPlanState), every
// block (blockReasons: not a 控成本 plan, no goal, deleted, no integer deepExternalAction, cost items that are not integers, a 乘方 detail without its cost items; lockReason), "already at the goal" is
// NO_CHANGE_NEEDED, the fields that must not move (WATCH_FIELDS) and the ones expected to (EXPECT_FIELDS), the read-back of every written plan from its detail, the restore list.
// WHAT DIFFERS: a group's plans are read concurrently (four at a time) immediately before its request, and that read is the baseline `from` is checked against — there is no second re-read per plan
// right before the send (plan-roi's conflictCheck): the read IS right before the send. Only 乘方 plans: a plan that is not one is BLOCKED (its goal is changed with plan-roi, whose 全域 body differs),
// and so is every plan when the account's 乘方 table is not the React page (the Vue table's batch request was not read for this command): the whole batch is refused before anything is read per plan.
//
// HOW A RUN GOES:
//   1. The targets (an agreement of up to 1000, or --id with up to 1000 ids and one --to) are checked before a transport exists.
//   2. One transport, the account, the account's 乘方 table (readOverallTable: the whitelist, and user/info when no flag decides). Not the React page: refused, nothing written.
//   3. The targets in the order given, ten to a group. Per group: read the ten plans, decide each (blocked / no change / to write), send ONE request with the plans to write, read those back.
//      A preview does the reads and shows, per group, the request a run would send; nothing is written.
//   4. The batch STOPS after a group that met a wall (76), a lost login (77) or another login than expected (79), whose request may have left without an answer (INDETERMINATE), whose read-back is not
//      a verified success for a plan the platform accepted (ACCEPTED_UNVERIFIED, OBSERVED_DESIRED_STATE, CHANGED_WITH_SIDE_EFFECT), whose run lists an anomaly, in which EVERY plan sent was refused
//      by the platform, or whose reads failed. A plan the platform refuses by name next to plans it accepts does not stop the batch (the dialog shows such a list too). The groups after a stop are
//      NOT sent: their plans are listed in `batch.notAttempted`. Nothing is retried, nothing is restored automatically.
//   5. Between two groups a pause (--wait-between, 0.5 s). Ctrl-C between or inside a group prints one line: the group, whether its request was being sent or had left (read-back), and how many write
//      requests were handed over in the run so far (src/interrupt.mjs; it prints only).
//
// THE REPORT: the rows of every group (`items`, one per target that was read), their summary, `platformWrites` (one per request that left), `restore` (every written plan's goal before), `batch` (the
// groups: their ids, the request each sent or would send, its outcome counts; where the batch stopped and why; the plans not attempted; `unknown`: the plans of a group whose run threw after its request
// was handed over), `overallTable`, `state` per plan. A batch that stopped never reads VERIFIED or NO_CHANGE (PARTIAL, or UNCERTAIN with unknown plans). The exit code is 0 only when every target read
// is VERIFIED_SUCCESS or NO_CHANGE_NEEDED and the batch did not stop.
//
// CURRENT VERIFICATION (2026-10-20): OFFLINE ONLY (a fake 千川 platform behind the real page transport and the real dispatcher). The batch body has NOT been sent by this tool to the real platform;
// the row cell's single-plan body (plan-roi) has (section 44). Not seen: the answer of a request with more than one 乘方 plan, OptType 28 on the wire.

import { sleep } from '../../cdp.mjs';
import { EXIT, urgencyOf, usageError } from '../../errors.mjs';
import { onInterrupt } from '../../interrupt.mjs';
import { OUTCOME, OUTCOMES_UNCERTAIN, OUTCOMES_WITH_WRITE, summarize } from '../../outcome.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { overallTableBlock, readOverallTable, viaWords } from './overall-table.mjs';
import { ID_HINT, ROI_PATH, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { EXPECT_FIELDS, WATCH_FIELDS, blockReasons, costItemsText, parseRoi, roiText, sortedCostItems, unsoundReasons } from './plan-roi.mjs';
import { isOverallPlan, lockReason, readPlanState } from './plan-state.mjs';

/** Plans to a request: the page's synchronous batch (ForceAsync is `count > 10`). */
export const GROUP_SIZE = 10;
/** Targets to a run. */
export const MAX_TARGETS = 1000;
/** The dialog's OptType for the 综合ROI目标 of 乘方 plans. */
export const OPT_TYPE = 28;
/** The deepExternalAction the dialog filters out. */
export const UNSUPPORTED_ACTION = 606;
/** Plans read at once (mapLimit's default; at most 8 there). */
const READ_LIMIT = 4;
const WAIT_DEFAULT_S = 0.5;
const WAIT_MAX_S = 60;

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, 'wait-between': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-roi-batch — change the ROI goal of MANY 商品乘方 plans, ten to a request (WRITE: a preview unless --execute)

  --agreement <file>   { "targets": [ { "id": "…", "to": …, "from": …, "note": "…" } ] } — up to ${MAX_TARGETS} plans, each with its own goal
                       ("from": the goal the plan is approved to have now; a plan that no longer reads it is not written)
  --id <id>[,<id>…]    or: up to ${MAX_TARGETS} plan ids (the "id" of a row of qianchuan uni-campaigns --scene overall) …
  --to <roi>           … and the one goal they should all end at (plain digits, at most two decimals, at least 0.01 and below 10000)
  --from <roi>         (optional, with --id) the goal every one of them is approved to have now
  --wait-between <s>   seconds between two groups (0 to ${WAIT_MAX_S}, default ${WAIT_DEFAULT_S}); each group sends at most one request
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the batch dialog of the React 乘方 table, 「为 N 个计划修改综合ROI目标」. One request per group of up to ${GROUP_SIZE} plans:
POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi { ForceAsync: false, OptType: ${OPT_TYPE}, UpdateRoi2Infos: [{ value, ID, DeepExternalAction,
OverallROICostItems }, …] } (qc-pmc 27.e82f7d4770.js, save handler \`ep\`); the answer names each plan (results[].flag / object.objectId / error.errorMessage).
More than ${GROUP_SIZE} plans in one request is the page's asynchronous task: never sent here. Not the page's: the dialog also checks each goal against the
platform's suggested bounds for that plan (roi2LowerBound / roi2UpperBound, from a suggestion request) and sends the typed text; this command reads no
suggestion and sends the goal as a number (as plan-roi does) — the platform decides and answers per plan in its own words.

Per group: the plans are read (four at a time), each is decided as plan-roi decides it — the same bounds, the same blocks, "already at the goal" is
NO_CHANGE_NEEDED, a "from" that no longer matches is STATE_CONFLICT — ONE request carries the rest, and every plan written is read back from its detail
(VERIFIED_SUCCESS when it shows the goal and nothing else it watches moved). Blocked as the dialog leaves them out: a plan that is not a 商品乘方 plan
(use plan-roi), whose roi2GoalOperation.editable is not true, or whose deepExternalAction is ${UNSUPPORTED_ACTION}. An account whose 乘方 table is not the React page is
refused before any plan is read (that table's batch request was not read for this command).

The batch stops after a group with a wall (76), a lost login (77), another login than expected (79), a request whose answer was lost (INDETERMINATE), a plan
accepted but not confirmed by its read-back (or changed with a side effect), an anomaly, a request in which every plan was refused, or a read that failed.
The groups after it are not sent (batch.notAttempted); a group whose run ended with an error after its request was handed over is listed in batch.unknown
(read those plans back). A plan refused by name next to plans accepted does not stop it. Nothing is retried or restored by itself.
${ID_HINT}
Verification: offline only. The single-plan body (plan-roi) was accepted on a 乘方 plan (docs/VALIDATION.md section 44); this batch body has not been sent by
this tool to the real platform — try it on a few test plans first.
`;

/** The targets: [{ id, to, from }] from the agreement or from --id/--to/--from; every problem is a usage error. */
export function targetsOf(opts) {
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        return readAgreement(opts.agreement, { max: MAX_TARGETS }).map((t) => ({
            id: t.id,
            to: parseRoi(t.to, { label: `agreement target ${t.id}: "to"` }),
            from: t.from === null ? null : parseRoi(t.from, { label: `agreement target ${t.id}: "from"`, maxDecimals: 6, bounded: false }),
        }));
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: the ROI goal');
    const ids = parseIdList(opts.id, { name: 'id', max: MAX_TARGETS });
    const to = parseRoi(opts.to, { label: '--to' });
    const from = opts.from === undefined ? null : parseRoi(opts.from, { label: '--from', maxDecimals: 6, bounded: false });
    return ids.map((id) => ({ id, to, from }));
}

/** --wait-between in milliseconds: a plain decimal of seconds from 0 to WAIT_MAX_S. */
export function waitOf(opts) {
    if (opts['wait-between'] === undefined) return WAIT_DEFAULT_S * 1000;
    const raw = String(opts['wait-between']);
    if (!/^\d{1,2}(\.\d{1,3})?$/.test(raw) || Number(raw) > WAIT_MAX_S) throw usageError(`--wait-between must be seconds from 0 to ${WAIT_MAX_S} (at most three decimals; got ${JSON.stringify(raw.slice(0, 20))})`);
    return Math.round(Number(raw) * 1000);
}

/** The targets in groups of GROUP_SIZE, in the order given. */
export function groupsOf(targets) {
    const groups = [];
    for (let i = 0; i < targets.length; i += GROUP_SIZE) groups.push(targets.slice(i, i + GROUP_SIZE));
    return groups;
}

/**
 * The request body for a group: the React 乘方 table's batch dialog's, one element per plan with value, ID, DeepExternalAction and the plan's cost items (a copy, in the plan's order).
 * 1 to GROUP_SIZE plans, so ForceAsync is false.
 */
export function batchBody(entries) {
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > GROUP_SIZE) throw new RangeError(`batchBody takes 1 to ${GROUP_SIZE} plans`);
    return {
        ForceAsync: entries.length > GROUP_SIZE,
        OptType: OPT_TYPE,
        UpdateRoi2Infos: entries.map(({ id, value, deepExternalAction, costItems }) => {
            if (typeof id !== 'string' || typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(deepExternalAction) || !Array.isArray(costItems)) {
                throw new TypeError('batchBody: a plan id, a goal, an integer deepExternalAction and a list of cost items are needed');
            }
            return { value, ID: id, DeepExternalAction: deepExternalAction, OverallROICostItems: [...costItems] };
        }),
    };
}

/** Why the dialog would not offer this plan (beyond plan-roi's blocks), as a list: not a 乘方 plan, a lock that is not stated true, deepExternalAction 606. */
export function dialogReasons(state) {
    const reasons = [];
    if (!isOverallPlan(state)) {
        reasons.push(`the plan is not a 商品乘方 plan (scene ${state.scene ?? 'unknown'}): this command sends the 乘方 table's batch request; change its goal with qianchuan plan-roi`);
    }
    if (state.roiEditable === null) {
        reasons.push('the plan\'s detail does not state operation.roi2GoalOperation.editable: the batch dialog offers only plans for which it is true, so this tool does not send it either');
    }
    if (state.deepExternalAction === UNSUPPORTED_ACTION) {
        reasons.push(`the plan's deepExternalAction is ${UNSUPPORTED_ACTION}: the batch dialog filters such plans out (已为你过滤不支持修改的计划)`);
    }
    return reasons;
}

/** What stops the batch after this group's run, in words, or null. */
export function groupStop(run) {
    if (run.stop) return `${run.stop.kind === 'wall' ? 'a wall (risk control)' : 'a lost login'}: ${run.stop.message}`;
    if ((run.anomalies ?? []).length > 0) return `the run lists ${run.anomalies.length} anomal${run.anomalies.length === 1 ? 'y' : 'ies'} (see anomalies)`;
    const uncertain = run.items.filter((it) => OUTCOMES_UNCERTAIN.has(it.outcome));
    if (uncertain.length > 0) return `${uncertain.length} plan(s) not confirmed (${[...new Set(uncertain.map((it) => it.outcome))].join(', ')}): read them back before going on`;
    const sent = run.items.filter((it) => OUTCOMES_WITH_WRITE.has(it.outcome) && it.notSent !== true);
    if (sent.length > 0 && sent.every((it) => it.outcome === OUTCOME.FAILED)) return `every plan of the request was refused (${sent.length})`;
    // FAILED and not sent, but neither blocked nor not found: the request was refused before it left (a stopped transport, a request that named the wrong plans)
    const unsent = run.items.filter((it) => it.outcome === OUTCOME.FAILED && it.notSent === true && it.blocked !== true && it.unlocated !== true);
    if (unsent.length > 0) return `the request did not leave (${String(unsent[0].detail).slice(0, 200)})`;
    return null;
}

/** The plans of runWritePlan for one group, from the states read for it (plan-roi's rules, plus the dialog's). */
function plansOf(group, states, what) {
    return group.map((target, i) => {
        const state = states[i];
        const current = roiText(state, what(state));
        const noChange = unsoundReasons(state, what(state)).length === 0 && current === target.to.text;
        const lock = lockReason(state, 'roi');
        const blocked = noChange ? [] : [...blockReasons(state, what(state)), ...(lock === null ? [] : [lock]), ...dialogReasons(state)];
        return {
            id: target.id, current: current ?? '(no ROI goal)', desired: target.to.text, noChange,
            ...(blocked.length ? { blocked } : {}),
            approvedCurrent: target.from === null ? undefined : target.from.text,
            watched: Object.fromEntries([...WATCH_FIELDS, ...EXPECT_FIELDS].map((f) => [f, f === 'costItems' ? costItemsText(state) : state[f]])),
        };
    });
}

/** The state block of one plan in the result (plan-roi's). */
const stateRow = (s, what) => ({
    id: s.id, roi: roiText(s, what(s)), smartBidType: s.smartBidType, deepExternalAction: s.deepExternalAction,
    costItems: isOverallPlan(s) && s.overallRoiCostItems === null ? null : sortedCostItems(s),
    delivery: s.adDeliveryName, deleted: s.deleted, roiEditable: s.roiEditable, roiLockedBecause: s.roiLockedBecause, adlabScene: s.adlabScene, scene: s.scene,
});

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const targets = targetsOf(opts);
    const waitMs = waitOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    let unregister = () => {};
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const table = await readOverallTable(t, account);
        if (table.table !== 'react') {
            throw usageError(
                'plan-roi-batch: this account\'s 乘方 table is the Vue page, whose batch request was not read for this command; nothing was read per plan and nothing was sent',
                'Change the goals one plan at a time with qianchuan plan-roi (it builds the Vue table\'s body), or in the page.',
            );
        }
        const what = (s) => `计划 ${s.id} 的ROI目标`;
        const wanted = new Map(targets.map((target) => [target.id, target.to]));
        const groups = groupsOf(targets);
        const items = [];
        const restore = [];
        const anomalies = [];
        const notes = [];
        const stateRows = [];
        const groupRows = [];
        let platformWrites = 0;
        let stop = null;
        let stoppedBy = null;
        let thrown = null;
        let unknown = [];
        let lastGroup = -1;
        // what the Ctrl-C line says: the group, and the write requests handed over so far — counted by the write base (writeAttempts), so a group whose request has left and is being read back says so
        const progress = { group: 0, inFlight: false, groupSent: false };
        const writesAtStart = writeAttempts(t);
        unregister = onInterrupt(({ write } = {}) => {
            const handed = writeAttempts(t) - writesAtStart;
            const where = progress.inFlight ? 'its request was being sent'
                : progress.groupSent ? 'its request had left and its plans were being read back' : 'its plans were being read, or the run was waiting before it';
            const line = `[BATCH_INTERRUPTED] plan-roi-batch: group ${progress.group + 1} of ${groups.length}: ${where}; ${handed} write request(s) handed over in this run so far; `
                + 'the plans of later groups were not sent. Read the plans back (qianchuan uni-campaigns --scene overall) before running the rest.\n';
            try { (write ?? ((text) => process.stderr.write(text)))(line); } catch { /* the terminal is gone */ }
        });
        for (let g = 0; g < groups.length; g += 1) {
            const group = groups[g];
            progress.group = g;
            progress.inFlight = false;
            progress.groupSent = false;
            if (g > 0 && opts.execute && waitMs > 0) await (ctx.sleep ?? sleep)(waitMs);
            let states;
            let groupRun;
            let phase = 'read';
            const writesBefore = writeAttempts(t);
            try {
                states = await mapLimit(group, (target) => readPlanState(t, account, target.id), { limit: READ_LIMIT });
                const stateOf = new Map(states.map((s) => [s.id, s]));
                let described = [];
                const request = (accepted) => {
                    described = accepted.map((p) => p.id);
                    return planWriteParts(account, ROI_PATH, batchBody(accepted.map((p) => {
                        const s = stateOf.get(p.id);
                        return { id: p.id, value: wanted.get(p.id).number, deepExternalAction: s.deepExternalAction, costItems: s.overallRoiCostItems ?? [] };
                    })));
                };
                const plans = plansOf(group, states, what);
                phase = 'run';
                groupRun = await runWritePlan({
                    execute: opts.execute, plans, idKind: 'adId', endpointName: 'update_uni_promotion_roi',
                    attempts: () => writeAttempts(t),
                    describeRequest: request,
                    send: async (accepted) => {
                        progress.inFlight = true;
                        try {
                            return await sendWrite(t, site, buildPlanWrite(request(accepted)));
                        } finally {
                            progress.inFlight = false;
                            progress.groupSent = true;
                        }
                    },
                    parse: parseOperationAnswer,
                    verify: async (asked) => new Map(await mapLimit(asked, async (p) => {
                        const row = await readPlanState(t, account, p.id);
                        return [p.id, { ...row, costItems: costItemsText(row) }];
                    }, { limit: READ_LIMIT })),
                    readValue: (row) => roiText(row, what(row)),
                    watchFields: WATCH_FIELDS, expectFields: EXPECT_FIELDS,
                    restorable: true, maxTargets: GROUP_SIZE,
                });
                groupRow(groupRun, described);
            } catch (err) {
                // The reads of the group failed (a wall, a login, another login, an answer of another shape): nothing of this group was sent. Or the group's run threw — the write base returns
                // what its send meets, so this is not expected: whether a request handed over in it left is then not known here, and the batch says so.
                thrown = err;
                const handed = writeAttempts(t) - writesBefore;
                platformWrites += handed;
                const said = safeText(String(err?.message ?? err)).slice(0, 300);
                if (phase === 'run' && handed > 0) unknown = group.map((target) => target.id);
                // a wall or a lost login met here is the batch's stop, as one met by a group's run is (finishWrite says it and exits 76 / 77)
                if (err?.exitCode === EXIT.RISK || err?.exitCode === EXIT.AUTH) {
                    stop = { kind: err.exitCode === EXIT.RISK ? 'wall' : 'login', requestSent: handed > 0, message: said.replace(/^\[[A-Z_]+\]\s*/, '') };
                }
                stoppedBy = phase === 'read' || handed === 0
                    ? { group: g + 1, why: `${phase === 'read' ? 'reading the plans of' : 'the run of'} group ${g + 1} failed, nothing of it was sent: ${said}` }
                    : { group: g + 1, why: `the run of group ${g + 1} ended with an error (${handed} write request(s) handed over in it; whether one left is not known here — read its plans back): ${said}` };
                break;
            }
            lastGroup = g;
            platformWrites += groupRun.platformWrites;
            if (groupRun.stop && stop === null) stop = groupRun.stop;
            items.push(...groupRun.items);
            restore.push(...(groupRun.restore ?? []));
            anomalies.push(...(groupRun.anomalies ?? []).map((a) => `group ${g + 1}: ${a}`));
            notes.push(...(groupRun.notes ?? []).map((n) => `group ${g + 1}: ${n}`));
            stateRows.push(...states.map((s) => stateRow(s, what)));
            const why = opts.execute ? groupStop(groupRun) : null;
            if (why !== null) { stoppedBy = { group: g + 1, why }; break; }
        }
        // a goal read with more than two decimals has no restore entry (plan-roi's rule: this command writes two)
        const dropped = [];
        for (const it of items) {
            if (it.restore && it.restore.to && /\.\d{3,}$/.test(String(it.restore.to))) { dropped.push(it.targetId); it.restore = null; }
        }
        const kept = restore.filter((r) => !dropped.includes(r.targetId));
        if (dropped.length) notes.push(`no restore entry for ${dropped.join(', ')}: the ROI goal it read before has more than two decimals, which this command does not write`);
        const attempted = new Set(items.map((it) => it.targetId));
        // the plans of a group whose run threw are neither attempted-and-reported nor not attempted: `unknown`
        const notAttempted = targets.filter((target) => !attempted.has(target.id) && !unknown.includes(target.id)).map((target) => target.id);
        if (thrown !== null && platformWrites === 0 && items.length === 0) throw thrown; // nothing was read to the end and nothing written: the error as it is
        const summary = summarize(items);
        // the rows of a batch that stopped can all be good while plans after them were never attempted (or are unknown): the headline does not read kinder than the batch
        if (stoppedBy !== null && opts.execute && (summary.overall === 'VERIFIED' || summary.overall === 'NO_CHANGE')) summary.overall = unknown.length ? 'UNCERTAIN' : 'PARTIAL';
        const runAll = {
            executed: opts.execute === true, items, summary, platformWrites, restore: kept, anomalies, notes, stop,
            ...(groupRows.find((row) => row.request) ? { request: groupRows.find((row) => row.request).request } : {}),
        };
        const done = finishWrite({
            site, command: 'plan-roi-batch', execute: opts.execute, run: runAll, ctx,
            extra: {
                evidence: {
                    grade: 'B', seenOnTheWire: false, dataSeen: true,
                    basis: 'the React 乘方 table\'s batch dialog builds this request (qc-pmc 27.e82f7d4770.js, triggerType "overall-batch-roi", save handler `ep`); the 阿明查查 extension sends the same endpoint ten plans to a request; '
                        + 'this tool has not sent the batch body to the real platform (the single-plan body of plan-roi was accepted on a 乘方 plan, docs/VALIDATION.md section 44)',
                },
                overallTable: overallTableBlock({ ...table, ids: stateRows.filter((s) => s.scene === 'overall').map((s) => s.id), style: 'react' }),
                batch: {
                    targets: targets.length, groupSize: GROUP_SIZE, groups: groups.length, groupsRun: lastGroup + 1, requestsSent: platformWrites,
                    waitBetweenMs: waitMs, stopped: stoppedBy, notAttempted, ...(unknown.length ? { unknown } : {}), groupsDetail: groupRows,
                },
                requested: targets.filter((target) => attempted.has(target.id)).map((target) => ({ id: target.id, roi: target.to.text, value: target.to.number })),
                state: stateRows,
            },
        });
        // a batch that stopped is never exit 0; a thrown stop keeps its own exit code where it is more urgent
        let { exitCode } = done;
        if (thrown !== null && urgencyOf(thrown) < urgencyOf({ exitCode })) exitCode = thrown.exitCode;
        if (stoppedBy !== null && exitCode === EXIT.OK) exitCode = EXIT.FAILURE;
        if (stoppedBy !== null) {
            ctx.note?.(`[BATCH_STOPPED] after group ${stoppedBy.group} of ${groups.length}: ${stoppedBy.why}. ${notAttempted.length} plan(s) were not attempted (batch.notAttempted); nothing was retried.`);
        }
        ctx.note?.(`note: ${groups.length} group(s) of up to ${GROUP_SIZE}; ${opts.execute ? `${platformWrites} request(s) sent` : 'a preview: nothing was sent'}; the 乘方 table is the React page (${viaWords(table)})`);
        return { ...done, exitCode };

        function groupRow(r, ids) {
            const counts = {};
            for (const it of r.items) counts[it.outcome] = (counts[it.outcome] ?? 0) + 1;
            groupRows.push({ group: groupRows.length + 1, ids: r.items.map((it) => it.targetId), requestIds: ids, platformWrites: r.platformWrites, counts, ...(r.request ? { request: r.request } : {}) });
        }
    } finally {
        unregister();
        t.close();
    }
}
