// `qianchuan search-boost-switch` (WRITE: a preview unless --execute): 暂停或继续一条「搜索抢首屏」任务（暂停调控 / 继续调控）。
// 对应页面「调控 → 搜索抢首屏」行操作图标弹窗（module 117122 → module 203714 → POST /ad/api/pmc/v1/batch_update_operation）。
// 默认仅预览；加 --execute 才发一次且不重试，写后读回任务列表校验开关状态。
//
// 证据等级：
// - 暂停（--to off，optType 2）：证据等级 A（2026-12-03 抓包 490-search-pause.json，{ objects: [{ objectID, type: 1 }], optType: 2 }，页面确认「确定暂停所选的任务吗？」）。
// - 继续（--to on，optType 1）：证据等级 B（前端 uni-pmc 2026-12-02 / 12-03 同一操作弹窗 index~28 module 117122 @33493 [Start]: OperationType.Enable = 1，
//   index~104 @74817 OperationType.Enable = 1；且 2026-12-03 实测已暂停搜索抢首屏任务行 assistTaskInfoMap["3"].operation.start 为 visible: true, editable: true；
//   尚未在 Scene 3 上抓到真实 --to on 线上写包）。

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
    DELETED_CODE, OPT_ENABLE, OPT_PAUSE, PATHS, SEARCH_BOOST_AVAILABILITY_HELP,
    findSearchBoostTask, notListedReason, readSearchBoostTasks, refusedByFlags, searchBoostSwitchBody, unrecognisedReason,
} from './search-boost-common.mjs';

export const ON = 'on';
export const OFF = 'off';
export const NOT_LISTED = '(not listed)';
/** adDeliveryType 5：已暂停 · 手动暂停；52：已暂停 · 系统暂停（adOptType 4 可 --to on 恢复，--to off 拦截）；119：已暂停 · 全域主计划投放后自动开启。 */
export const MANUAL_PAUSE_CODE = 5;
export const OPT_SYSTEM_PAUSED = 4;
export const SYSTEM_PAUSE_CODE = 52;
export const WAIT_PRIMARY_CODE = 119;
const ALL = 'all-including-deleted';
const LIST_PAGES = 10;
const WORDS = Object.freeze({ [ON]: '继续调控', [OFF]: '暂停调控' });
const FLAG_KEY = Object.freeze({ [ON]: 'start', [OFF]: 'pause' });

export const options = {
    id: { type: 'string' },
    task: { type: 'string' },
    to: { type: 'string' },
    ...ACCOUNT_OPTIONS,
    ...WRITE_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan search-boost-switch — PAUSE or START AGAIN a 搜索抢首屏 task of a 推直播间 plan (暂停调控 / 继续调控) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
  --task <task id>     the task (digits; ONE per run) — the "id" of a row of qianchuan search-boost-tasks --id <plan>
  --to on|off          the switch the task should end at: off = 暂停调控 (optType ${OPT_PAUSE}), on = 继续调控 (optType ${OPT_ENABLE})
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: 调控 → 搜索抢首屏 task row's 「暂停调控」 (dialog: 「确定暂停所选的任务吗？」) and 「继续调控」 (dialog: 「确定要开启调控吗？」).
One request per run: POST ${PATHS.operation} { objects: [{ objectID: <task id>, type: 1 }], optType: ${OPT_PAUSE} | ${OPT_ENABLE} }.
Pausing a 搜索抢首屏 task stops spend and keeps its settings; start it again with --to on.
Before the write (a preview too): reads the plan's 搜索抢首屏 task list (today, all statuses including deleted).
Switch state is read in order from: (1) adOptType (0 on / 1 off / 4 系统暂停 — allowed for --to on with optType 1 and blocked for --to off; observed on wire 2026-12-03 & 2026-12-07), (2) status 系统暂停 (adDeliveryType 52, when adOptType absent), (3) assistTaskInfoMap["3"].operation (start vs pause), (4) adDeliveryType (5 off, running on);
deleted or ended tasks are BLOCKED. When assistTaskInfoMap["3"].operation is present on the row, the requested operation key (pause / start) must be present with visible true and editable true, else BLOCKED.
The answer checks both status_code and data.results[].flag. Read-back polls the same task list patiently (2.5 / 4 / 6 s while unchanged; reads only, never retries the write).
Evidence: --to off (optType 2) is grade A (490-search-pause.json, captured 2026-12-03); --to on (optType 1) is grade B (same front-end dialog module 117122 OperationType.Enable = 1; real paused Scene 3 row confirmed carrying operation.start visible & editable, not yet captured on wire).${SEARCH_BOOST_AVAILABILITY_HELP}${OUTCOMES_HELP}`;

const flagOf = (row, key) => (row.operations !== null && Object.hasOwn(row.operations, key) ? row.operations[key] : null);

/** 读取任务当前的手动开关状态（优先 adOptType，其次系统暂停状态，再其次行操作标志与投放状态）。 */
export function searchBoostSwitchState(entry) {
    if (entry === null) return { value: NOT_LISTED, basis: 'unknown' };
    const { row } = entry;
    const status = `${row.status.name ?? 'unknown status'}${row.status.detail ? ` · ${row.status.detail}` : ''} (adDeliveryType ${row.status.code ?? 'none'})`;
    if (row.status.group === 'ended' || row.status.code === DELETED_CODE) return { value: status, basis: 'status' };
    const opt = row.adOptType;
    if (Number.isSafeInteger(opt)) {
        if (opt === 0) return { value: ON, basis: 'adOptType' };
        if (opt === 1) return { value: OFF, basis: 'adOptType' };
        if (opt === OPT_SYSTEM_PAUSED) {
            const label = row.status.detail === '系统暂停'
                ? `(系统暂停: adOptType ${OPT_SYSTEM_PAUSED}; adDeliveryType ${row.status.code ?? 'none'})`
                : `(系统暂停: adOptType ${OPT_SYSTEM_PAUSED}; ${status})`;
            return { value: label, basis: 'adOptType', systemPaused: true };
        }
        return { value: `(adOptType ${opt}; ${status})`, basis: 'adOptType' };
    }
    if (row.status.code === SYSTEM_PAUSE_CODE) return { value: `(系统暂停: adDeliveryType ${SYSTEM_PAUSE_CODE})`, basis: 'status', systemPaused: true };
    const start = flagOf(row, 'start')?.visible === true;
    const pause = flagOf(row, 'pause')?.visible === true;
    if (start !== pause) return { value: start ? OFF : ON, basis: 'operation flags' };
    if (row.status.code === MANUAL_PAUSE_CODE) return { value: OFF, basis: 'status' };
    if (row.status.group === 'running') return { value: ON, basis: 'status' };
    // 括号值：write-plan 不把它当作可恢复的原值（未知原状态不生成 restore）。
    return { value: `(unknown; ${status})`, basis: 'unknown' };
}

export const searchBoostSwitchValue = (entry) => searchBoostSwitchState(entry).value;

export const taskSummary = (entry) => (entry === null ? null : {
    id: entry.row.id,
    name: entry.row.name,
    status: entry.row.status,
    budgetYuan: entry.row.budgetYuan,
    ecpRoi2Goal: entry.row.ecpRoi2Goal,
    createTimeText: entry.row.createTimeText,
    switch: searchBoostSwitchState(entry),
    adOptType: Number.isSafeInteger(entry.row.adOptType) ? entry.row.adOptType : 'not carried',
    pauseFlag: flagOf(entry.row, 'pause') ?? 'not carried',
    startFlag: flagOf(entry.row, 'start') ?? 'not carried',
});

/** 写前校验任务状态与操作标志。 */
export function searchBoostSwitchChecks(entry, listing, taskId, planId, to) {
    if (entry === null) return { noChange: false, warnings: [], blocked: [notListedReason(taskId, planId, listing)] };
    const { row } = entry;
    const unknown = unrecognisedReason(taskId, row);
    if (unknown !== null) return { noChange: false, warnings: [], blocked: [unknown] };
    if (row.status.code === DELETED_CODE) return { noChange: false, warnings: [], blocked: [`task ${taskId} reads as deleted (已删除): there is nothing to switch`] };
    if (row.status.group === 'ended') {
        return { noChange: false, warnings: [], blocked: [`task ${taskId} reads 调控结束: an ended task cannot be paused or started again — create a new one with qianchuan search-boost-start`] };
    }
    const state = searchBoostSwitchState(entry);
    if (state.value === to) return { noChange: true, warnings: [], blocked: [] };
    const warnings = [];
    const blocked = [];
    if (state.systemPaused === true) {
        if (to === OFF) {
            blocked.push(`task ${taskId} 原状态为「系统暂停」${state.value}，已处于系统暂停状态而非运行中/手动暂停，不支持再执行 --to off（暂停调控）；如需恢复投放请用 --to on（继续调控）; nothing is sent`);
            return { noChange: false, warnings, blocked };
        }
    } else if (state.basis === 'adOptType' && state.value !== ON && state.value !== OFF) {
        blocked.push(`the switch of task ${taskId} reads ${state.value}: neither on (0) nor off (1) but the platform's own stop; nothing is sent`);
        return { noChange: false, warnings, blocked };
    }
    if (state.basis === 'unknown') {
        warnings.push(`whether the task is paused by hand is not told by its row, which reads ${state.value}: the write is sent and only the read-back decides`);
    }
    if (to === ON && row.status.code === WAIT_PRIMARY_CODE) {
        warnings.push('task status is 119 (全域主计划投放后自动开启): when the primary plan is paused / room is offline, the platform refuses manual start until the primary plan is delivering');
    }
    const key = FLAG_KEY[to];
    const flag = flagOf(row, key);
    if (row.operations === null) {
        warnings.push(`the task's row carries no operation flags (assistTaskInfoMap["3"].operation): whether the tab offers ${WORDS[to]} is unknown; the platform decides`);
    } else if (flag === null) {
        blocked.push(`the task's row carries assistTaskInfoMap["3"].operation without "${key}" (${WORDS[to]} is not offered by the tab for this row): nothing is sent`);
    } else if (flag.visible !== true || flag.editable !== true) {
        const reason = flag.reason === null ? 'no reason given' : `the platform's reason: ${safeText(flag.reason, [taskId, planId]).slice(0, 200)}`;
        blocked.push(`the tab ${flag.visible !== true ? 'does not offer' : 'disables'} ${WORDS[to]} for task ${taskId} (operation.${key}: visible ${flag.visible}, editable ${flag.editable}; ${reason}): nothing is sent`);
    }
    return { noChange: false, warnings, blocked };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan the task belongs to', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.task === undefined || opts.task === '') throw usageError('--task is required: the 搜索抢首屏 task to pause or start again (from qianchuan search-boost-tasks)');
    const [taskId] = parseIdList(opts.task, { name: 'task', max: 1 });
    if (taskId === planId) throw usageError('--task names the plan\'s own id: give the id of a 搜索抢首屏 task (use qianchuan plan-switch for the main plan)');
    if (opts.to !== ON && opts.to !== OFF) throw usageError('--to is required: on (继续调控) or off (暂停调控)');
    const to = opts.to;
    const optType = to === ON ? OPT_ENABLE : OPT_PAUSE;

    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const day = beijingDate(0, ctx.now?.() ?? Date.now());
        const read = (reuse) => readSearchBoostTasks(t, account, { planId, day, status: ALL, maxPages: LIST_PAGES, allowOverall: true, ...reuse });
        const listing = await read({});
        const warnings = [];
        const before = findSearchBoostTask(listing, taskId);
        const beforeState = searchBoostSwitchState(before);
        const checks = searchBoostSwitchChecks(before, listing, taskId, planId, to);
        for (const w of checks.warnings) { warnings.push(`task ${taskId}: ${w}`); ctx.note?.(`note: task ${taskId}: ${w}`); }
        const fromSystemPaused = beforeState.systemPaused === true && to === ON && checks.blocked.length === 0;

        const plans = [{
            id: taskId,
            current: beforeState.value,
            desired: to,
            noChange: checks.noChange,
            ...(checks.blocked.length ? { blocked: checks.blocked } : {
                previewDetail: checks.noChange
                    ? `task ${taskId} already reads ${to}`
                    : `will ${to === ON ? 'start again' : 'pause'} 搜索抢首屏 task ${taskId} of plan ${planId} (${WORDS[to]}${fromSystemPaused ? '；原状态为「系统暂停」' : ''})${checks.warnings.length ? ' — see warnings' : ''}`,
            }),
        }];

        let parts = null;
        const request = () => {
            parts = planWriteParts(account, PATHS.operation, searchBoostSwitchBody(taskId, to));
            return parts;
        };
        let lastRead = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            lastRead = await read({ config: listing.config, plan: listing.plan });
            return new Map(asked.map((p) => [p.id, { value: searchBoostSwitchValue(findSearchBoostTask(lastRead, p.id)) }]));
        };

        let flagRefused = false;
        const { flag: refusal, send } = watchRefusal(async () => {
            const sent = await sendWrite(t, site, buildPlanWrite(request()));
            flagRefused = refusedByFlags(sent.data, [taskId]);
            return sent;
        });

        const outcome = await runWritePlan({
            execute: opts.execute,
            plans,
            idKind: 'adId',
            endpointName: 'batch_update_operation',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current, {
                pause: ctx.sleep,
                refused: () => refusal.refused || flagRefused,
                onReads: (n) => { reads = n; },
            }),
            readValue: (o) => o.value,
            maxTargets: 1,
        });

        if (fromSystemPaused) {
            outcome.notes = [
                ...(outcome.notes ?? []),
                `task ${taskId} 原状态为「系统暂停」${beforeState.value}，${opts.execute ? '本次' : '预览'}按「${WORDS[ON]}」(optType ${OPT_ENABLE}) 恢复开启`,
            ];
        }
        const wrote = outcome.platformWrites > 0;
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);

        return finishWrite({
            site,
            command: 'search-boost-switch',
            execute: opts.execute,
            run: outcome,
            ctx,
            extra: {
                to,
                optType,
                plan: listing.plan,
                day,
                task: taskSummary(before),
                listing: {
                    total: listing.total, returned: listing.returned, complete: listing.complete, readToEnd: listing.readToEnd, status: ALL,
                    ...(listing.incompleteBecause ? { incompleteBecause: listing.incompleteBecause } : {}),
                    ...(listing.unrecognised ? { unrecognised: listing.unrecognised } : {}),
                },
                ...(warnings.length ? { warnings } : {}),
                ...(lastRead === null ? {} : { readBack: { task: taskSummary(findSearchBoostTask(lastRead, taskId)), ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : to === OFF ? {
                    grade: 'A',
                    seenOnTheWire: true,
                    caller: 'row',
                    basis: 'captured on wire 2026-12-03 (490-search-pause.json): POST batch_update_operation { objects: [{ objectID, type: 1 }], optType: 2 }',
                } : {
                    grade: 'B',
                    seenOnTheWire: false,
                    caller: 'row',
                    basis: 'same front-end row dialog module 117122 (uni-pmc 2026-12-02/12-03: Start -> OperationType.Enable = 1 -> module 203714 -> batch_update_operation); real paused Scene 3 row observed carrying assistTaskInfoMap["3"].operation.start visible & editable',
                },
                ...(wrote && unsettled
                    ? { next: `read qianchuan search-boost-tasks --id ${planId} --status all-including-deleted and inspect the task in the 调控 tab: it may or may not have been switched. Nothing was retried` } : {}),
            },
        });
    } finally {
        t.close();
    }
}
