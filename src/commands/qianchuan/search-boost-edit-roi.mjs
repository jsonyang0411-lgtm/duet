// `qianchuan search-boost-edit-roi` (WRITE: a preview unless --execute): 修改一条「搜索抢首屏」任务的净成交 ROI 目标。
// 对应页面「调控 → 搜索抢首屏」列表行内「净成交ROI目标」编辑弹窗。默认仅预览；加 --execute 才发一次且不重试，写后读回校验新 ROI。
//
// 证据等级 A（2026-12-03 线上操作抓包 470-search-roi-4.8.json）：
//   POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi
//   体：{ UpdateRoi2Infos: [{ ID: "<task id>", Value: <number>, DeepExternalAction: 576 }] }
//   应答：{ data: { isAsync, taskId, results: [{ flag, object: { objectId, type }, error? }] }, status_code: 0 }
// 页面提示（11-改ROI.jpg / 模块 174906）：频繁修改净成交ROI目标会失去搜索抢首屏单独保障资格，命令在帮助与结果中明确提醒。

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, safeText, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';
import {
    DEEP_EXTERNAL_ACTION_NET_ROI, DELETED_CODE, PATHS, ROI_GUARANTEE_WARNING, SEARCH_BOOST_AVAILABILITY_HELP,
    findSearchBoostTask, notListedReason, parseSearchBoostRoi, readSearchBoostTasks, refusedByFlags, searchBoostRoiBody, unrecognisedReason,
} from './search-boost-common.mjs';

const ALL = 'all-including-deleted';
const LIST_PAGES = 10;
/** 改 ROI 时不得被意外改动的任务字段（变动则判 CHANGED_WITH_SIDE_EFFECT），以及允许变化的字段。 */
const WATCH_FIELDS = ['name', 'budgetYuan', 'deepExternalAction', 'adOptType'];
const EXPECT_FIELDS = ['statusCode', 'modifyTime'];

export const options = {
    id: { type: 'string' },
    task: { type: 'string' },
    to: { type: 'string' },
    from: { type: 'string' },
    ...ACCOUNT_OPTIONS,
    ...WRITE_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan search-boost-edit-roi — change the ROI goal of ONE 搜索抢首屏 task of a 推直播间 plan (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
  --task <task id>     the task (digits; ONE) — the "id" of a row of qianchuan search-boost-tasks --id <plan>
  --to <roi>           required: the target 净成交ROI目标, plain digits with at most two decimals, 0.01 to 100
  --from <roi>         (optional) the ROI goal the task is approved to have NOW: a task that no longer reads it is not written (STATE_CONFLICT)
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: 调控 → 搜索抢首屏 task row's inline 「净成交ROI目标」 editor. One request per run:
  POST ${PATHS.roi} { UpdateRoi2Infos: [{ ID: <task id>, Value: <roi number>, DeepExternalAction: ${DEEP_EXTERNAL_ACTION_NET_ROI} }] }.
Cost guarantee warning: ${ROI_GUARANTEE_WARNING}。
Before the write (a preview too): reads the plan's 搜索抢首屏 task list (today, all statuses including deleted).
A task not listed, not recognised as Scene 3, deleted, ended, lacking an ROI goal, or with deepExternalAction other than ${DEEP_EXTERNAL_ACTION_NET_ROI} is BLOCKED.
Platform locks (operation.editOperation.editable === false or operation.roi2GoalOperation.editable === false) BLOCK with the platform's message.
A task already at --to needs nothing (NO_CHANGE_NEEDED). The answer checks both status_code and data.results[].flag.
Read-back: reads the same task list patiently (after 2.5, 4 and 6 s while still at the old value; reads only, never retries the write) and verifies the new ROI goal without side effects on name, budget, deepExternalAction or adOptType.
Evidence: grade A (captured on wire 2026-12-03, 470-search-roi-4.8.json).${SEARCH_BOOST_AVAILABILITY_HELP}${OUTCOMES_HELP}Restore: the same command with --task <targetId> --to <the value it read before> --from <the value it wrote> (each entry of the run's "restore" list
is { targetId, to, from }; this command takes one task per run and has no agreement file).
`;

/** 提取用于读回和副作用检查的任务状态快照。 */
export function roiTaskState(row) {
    return {
        value: row.roiGoalText ?? '(no ROI goal)',
        name: row.name ?? null,
        budgetYuan: row.budgetYuan ?? null,
        deepExternalAction: row.goal.deepExternalAction ?? null,
        adOptType: row.adOptType ?? null,
        statusCode: row.status.code ?? null,
        modifyTime: row.modifyTime ?? null,
    };
}

/** 校验任务是否允许修改 ROI，返回 unsound（优先于 NO_CHANGE_NEEDED）、gates（仅在需写入时阻断）与 warnings。 */
export function editRoiChecks(entry, listing, { taskId, planId }) {
    const unsound = [];
    const gates = [];
    const warnings = [];
    if (entry === null) {
        unsound.push(notListedReason(taskId, planId, listing));
        return { unsound, gates, warnings };
    }
    const { row } = entry;
    const unknown = unrecognisedReason(taskId, row);
    if (unknown !== null) return { unsound: [unknown], gates, warnings };
    if (row.status.code === DELETED_CODE) unsound.push(`task ${taskId} reads as deleted (已删除): its ROI goal cannot be changed`);
    else if (row.status.group === 'ended') unsound.push(`task ${taskId} reads 调控结束: this tool does not edit an ended task`);
    if (row.roiGoalText === null) unsound.push(`task ${taskId} carries no ecpRoi2Goal, so there is no ROI goal to edit`);
    if (row.goal.deepExternalAction !== null && row.goal.deepExternalAction !== DEEP_EXTERNAL_ACTION_NET_ROI) {
        unsound.push(`task ${taskId} has deepExternalAction ${row.goal.deepExternalAction}, not ${DEEP_EXTERNAL_ACTION_NET_ROI} (净成交ROI): this command sends DeepExternalAction ${DEEP_EXTERNAL_ACTION_NET_ROI} only`);
    }
    if (row.editOperation === null) {
        warnings.push('the task\'s row carries no operation.editOperation: whether inline edit is enabled is unknown; the platform decides');
    } else if (row.editOperation.editable === false) {
        const msg = row.editOperation.msg === null ? 'no reason given' : `the platform's msg: ${safeText(row.editOperation.msg, [taskId, planId]).slice(0, 200)}`;
        gates.push(`the tab disables inline edits of task ${taskId} (operation.editOperation.editable false; ${msg}): nothing is sent`);
    }
    if (row.roi2GoalOperation !== null && row.roi2GoalOperation.editable === false) {
        const msg = row.roi2GoalOperation.msg === null ? 'no reason given' : `the platform's msg: ${safeText(row.roi2GoalOperation.msg, [taskId, planId]).slice(0, 200)}`;
        gates.push(`the platform locks the ROI goal of task ${taskId} (operation.roi2GoalOperation.editable false; ${msg}): nothing is sent`);
    }
    return { unsound, gates, warnings };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan the task belongs to', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.task === undefined || opts.task === '') throw usageError('--task is required: the 搜索抢首屏 task whose ROI goal to change (from qianchuan search-boost-tasks)');
    const [taskId] = parseIdList(opts.task, { name: 'task', max: 1 });
    if (taskId === planId) throw usageError('--task names the plan\'s own id: give the id of a 搜索抢首屏 task (use qianchuan plan-roi for the main plan)');
    const to = parseSearchBoostRoi(opts.to, { label: '--to' });
    const from = opts.from === undefined ? null : parseSearchBoostRoi(opts.from, { label: '--from', maxDecimals: 6, bounded: false });

    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const day = beijingDate(0, ctx.now?.() ?? Date.now());
        const read = (reuse) => readSearchBoostTasks(t, account, { planId, day, status: ALL, maxPages: LIST_PAGES, allowOverall: true, ...reuse });
        const listing = await read({});
        const entry = findSearchBoostTask(listing, taskId);
        const { unsound, gates, warnings } = editRoiChecks(entry, listing, { taskId, planId });
        const current = entry === null ? '(not listed)' : roiTaskState(entry.row).value;
        const noChange = unsound.length === 0 && current === to.text;
        const blocked = noChange ? [] : [...unsound, ...gates];

        if (!noChange && blocked.length === 0) warnings.push(ROI_GUARANTEE_WARNING);
        for (const w of warnings) ctx.note?.(`note: ${w}`);

        const plan = {
            id: taskId,
            current,
            desired: to.text,
            noChange,
            ...(blocked.length ? { blocked } : {
                previewDetail: noChange
                    ? `task ${taskId} already has 净成交ROI goal ${to.text}`
                    : `will change 净成交ROI goal of 搜索抢首屏 task ${taskId} (plan ${planId}) from ${current} to ${to.text} — WARNING: 频繁修改 ROI 会失去保障资格`,
            }),
            approvedCurrent: from === null ? undefined : from.text,
            conflictCheck: async () => {
                const again = findSearchBoostTask(await read({ config: listing.config, plan: listing.plan }), taskId);
                return again === null ? '(not listed)' : roiTaskState(again.row).value;
            },
            ...(entry === null ? {} : { watched: roiTaskState(entry.row) }),
        };

        let parts = null;
        const request = () => {
            parts = planWriteParts(account, PATHS.roi, searchBoostRoiBody({ taskId, value: to.number, deepExternalAction: DEEP_EXTERNAL_ACTION_NET_ROI }));
            return parts;
        };
        let lastRead = null;
        let reads = 1;
        let answered = null;
        const readBackOnce = async (asked) => {
            lastRead = await read({ config: listing.config, plan: listing.plan });
            const map = new Map();
            for (const p of asked) {
                const again = findSearchBoostTask(lastRead, p.id);
                if (again !== null) map.set(p.id, roiTaskState(again.row));
            }
            return map;
        };

        let flagRefused = false;
        const { flag: refusal, send } = watchRefusal(async () => {
            const sent = await sendWrite(t, site, buildPlanWrite(request()));
            answered = sent.data;
            flagRefused = refusedByFlags(sent.data, [taskId]);
            return sent;
        });

        const outcome = await runWritePlan({
            execute: opts.execute,
            plans: [plan],
            idKind: 'adId',
            endpointName: 'update_uni_promotion_roi',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current && observed.value !== p.desired, {
                pause: ctx.sleep,
                refused: () => refusal.refused || flagRefused,
                onReads: (n) => { reads = n; },
            }),
            readValue: (o) => o.value,
            watchFields: WATCH_FIELDS,
            expectFields: EXPECT_FIELDS,
            restorable: true,
            maxTargets: 1,
        });

        // 若改前 ROI 小数位超过 2 位，无法经本命令写回，移除 restore 条目并说明
        for (const it of outcome.items) {
            if (it.restore && /\.\d{3,}$/.test(String(it.restore.to))) {
                it.restore = null;
                outcome.restore = outcome.restore.filter((r) => r.targetId !== it.targetId);
                outcome.notes = [...(outcome.notes ?? []), `no restore entry for ${it.targetId}: the ROI goal read before has more than two decimals, which this command does not write`];
            }
        }

        const answer = answered === null ? null : {
            isAsync: typeof answered.isAsync === 'boolean' ? answered.isAsync : null,
            taskId: (typeof answered.taskId === 'string' && /^\d+$/.test(answered.taskId)) || Number.isSafeInteger(answered.taskId) ? String(answered.taskId) : null,
            results: Array.isArray(answered.results) ? answered.results.length : null,
        };
        if (answer?.isAsync === true) {
            ctx.note?.('note: the platform says this ROI change is processed asynchronously (isAsync true): read the task list again later if read-back still shows the old value');
        }

        const item = outcome.items[0];
        const wrote = outcome.platformWrites > 0;
        const after = lastRead === null ? null : findSearchBoostTask(lastRead, taskId);
        const summary = (row) => (row === null ? null : {
            id: row.id, name: row.name, status: row.status, budgetYuan: row.budgetYuan,
            ecpRoi2Goal: row.ecpRoi2Goal, roiGoalText: row.roiGoalText,
            deepExternalAction: row.goal.deepExternalAction, compensate: row.compensate,
            editOperation: row.editOperation, roi2GoalOperation: row.roi2GoalOperation,
        });

        return finishWrite({
            site,
            command: 'search-boost-edit-roi',
            execute: opts.execute,
            run: outcome,
            ctx,
            extra: {
                plan: listing.plan,
                day,
                requested: { roi: to.text, value: to.number, deepExternalAction: DEEP_EXTERNAL_ACTION_NET_ROI },
                task: summary(entry?.row ?? null),
                listing: {
                    total: listing.total, returned: listing.returned, complete: listing.complete, readToEnd: listing.readToEnd, status: ALL,
                    ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}),
                    ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                },
                ...(warnings.length ? { warnings } : {}),
                ...(answer ? { answer } : {}),
                ...(lastRead === null ? {} : { readBack: { task: summary(after?.row ?? null), ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: 'captured on wire 2026-12-03 (470-search-roi-4.8.json): POST update_uni_promotion_roi { UpdateRoi2Infos: [{ ID, Value, DeepExternalAction: 576 }] }',
                },
                ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED && item.outcome !== OUTCOME.NO_CHANGE_NEEDED
                    ? { next: `read qianchuan search-boost-tasks --id ${planId} --status all-including-deleted before anything else: the ROI goal may or may not have changed. Nothing was retried` } : {}),
            },
        });
    } finally {
        t.close();
    }
}
