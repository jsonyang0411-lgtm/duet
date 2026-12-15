// `qianchuan search-boost-start` (WRITE: a preview unless --execute): 在一条全域推广 · 推直播间控成本计划下创建「搜索抢首屏」任务（AssistTaskScene = 3）。
// 默认仅预览，不发任何写请求；加 --execute 才发一次且不重试，写后从搜索抢首屏任务列表读回校验。
//
// 证据等级 A（2026-12-03 线上操作抓包 95-search-first-screen-create.json）：
//   POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task
//   体：{ MarGoal: 2, PrimaryAID, Scene: 3, EcpRoi2Goal, ExternalAction: 169, DeepExternalAction: 576, Budget (元×100000), Name }
//   成功应答：{ data: { id }, status_code: 0, message: "success" }
// 注意：搜索抢首屏与素材追投-控成本追投（Scene 2）共用每日调控总预算额度（如 2400 元/日），写前自动调用 get-assist-task-total-budget 校验剩余额度。

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import { boostShape, checkTaskName, readDangerWords, readNameExists, unitsYuan } from './boost-common.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { readHeatRow } from './heat-common.mjs';
import { maskingNote } from './material-write-common.mjs';
import { flagValue, readWhitelist } from './overall-table.mjs';
import { budgetUnits } from './plan-budget.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { isOverallPlan, readPlanState } from './plan-state.mjs';
import { readPatiently } from './read-back.mjs';
import {
    BUDGET_MIN_UNITS, DEEP_EXTERNAL_ACTION_NET_ROI, DELETED_CODE, EXTERNAL_ACTION_LIVE_PAY, MAR_GOAL_LIVE, PATHS, PURE_ROI_ALLCUT_FLAG, ROI_GUARANTEE_WARNING,
    SCENE_SEARCH_BOOST, SEARCH_BOOST_AVAILABILITY_HELP, SMART_BID, masked, parseSearchBoostBudget, parseSearchBoostRoi,
    SEARCH_BOOST_OVERALL_INFERRED, readGrabFirstScreenLimit, readSearchBoostBudgetLimit, readSearchBoostTasks, searchBoostBudgetLimitProblem, searchBoostCreateBody, searchBoostCreateGate,
} from './search-boost-common.mjs';

export const TASK_LIST_STATUS = 'all-including-deleted';
export const TASK_LIST_PAGES = 10;
const ID_RE = /^[1-9]\d{0,31}$/;

export const SEARCH_BOOST_PAUSE = Object.freeze({
    command: (planId, taskId) => `qianchuan search-boost-switch --id ${planId} --task ${taskId} --to off`,
});

export const options = {
    id: { type: 'string' },
    budget: { type: 'string' },
    roi: { type: 'string' },
    name: { type: 'string' },
    ...ACCOUNT_OPTIONS,
    ...WRITE_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan search-boost-start — create a 搜索抢首屏 task on a 推直播间 plan (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE per run) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间 · 控成本投放)
  --budget <yuan>      required: 调控日预算 in yuan, plain digits, at most two decimals, at least 100.
                       Shares the daily total budget quota (e.g. 2400 yuan/day) with 素材追投-控成本追投 (Scene 2), and cannot exceed the plan's own budget.
                       It is a DAILY budget with no end time: once created, it spends every day until paused.
  --roi <roi>          required: 净成交ROI目标, plain digits, at most two decimals, 0.01 to 100 (the page's range)
  --name <text>        required: task name, trimmed, non-empty, weighted length <= 100 (50 Chinese chars), no emoji, passes check-text and isOrderNameExist
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: 调控工具 → 「搜索抢首屏」 → 创建 (AssistTaskScene 3). One request per run: POST ${PATHS.create}
  body: { MarGoal: 2, PrimaryAID, Scene: 3, EcpRoi2Goal, ExternalAction: 169, DeepExternalAction: 576, Budget (yuan × 100000), Name }.
Shared quota note: 搜索抢首屏与素材追投-控成本追投（Scene 2）共用每日调控总预算额度（通常 2400 元/日）；写前自动读 get-assist-task-total-budget 校验当日可用余额。
Cost guarantee note: ${ROI_GUARANTEE_WARNING}。
Before the write (a preview reads the same): plan detail (全域 推直播间 控成本, not deleted), get-whitelist, plan row (list-required + list-optional for assistTaskInfoMap["3"] create flag),
check-grab-first-screen-limit, get-assist-task-total-budget (Scene 3), check-text and isOrderNameExist. Any problem BLOCKS the run: nothing is sent.
Read-back: reads the plan's 搜索抢首屏 task list (qianchuan search-boost-tasks, today, status all-including-deleted) after the write (patiently after 2.5, 4 and 6 s if lagging; reads only, never retries the write).
Matches the created task by the id returned in data.id (or by a new task id with the requested name against the pre-write baseline) and verifies name, budget, ROI goal and target codes (169 / 576).
The way back: pause the task with qianchuan search-boost-switch --id <plan> --task <task id> --to off (a separate command; this command's restore is empty).
Evidence: grade A for the create request and response shape (captured 2026-12-03, 95-search-first-screen-create.json).${SEARCH_BOOST_AVAILABILITY_HELP}${OUTCOMES_HELP}`;

/** 提取创建成功应答中的任务 ID（95-search-first-screen-create.json: data.id）。 */
export function createdIdOf(data) {
    const v = data?.id;
    if (typeof v === 'string' && ID_RE.test(v)) return v;
    if (Number.isSafeInteger(v) && v > 0) return String(v);
    return null;
}

/** 解析创建应答，校验 status_code 与异常字段。 */
export function parseSearchBoostCreateAnswer(data, parseOptions) {
    const failures = {};
    for (const key of ['errorCount', 'errorDetails']) if (data?.[key] !== undefined && data[key] !== null) failures[key] = data[key];
    return parseWriteResponse({ list: [{ id: parseOptions.expectedIds[0] }], ...failures }, { ...parseOptions, idKind: 'id' });
}

/** 读取计划下的搜索抢首屏任务列表快照，供创建前后比对。 */
export async function readPlanSearchBoostTasks(t, account, { planId, plan, config = null, search = null, now = Date.now() }) {
    const listing = await readSearchBoostTasks(t, account, {
        planId, day: beijingDate(0, now), status: TASK_LIST_STATUS, search, maxPages: TASK_LIST_PAGES, plan, config, allowOverall: true,
    });
    const tasks = [...listing.byId.values()].map(({ row }) => ({
        id: row.id,
        name: row.name,
        budgetUnits: row.budgetUnits,
        budgetYuan: row.budgetYuan,
        roiGoalText: row.roiGoalText,
        ecpRoi2Goal: row.ecpRoi2Goal,
        externalAction: row.goal.externalAction,
        deepExternalAction: row.goal.deepExternalAction,
        status: row.status,
        recognised: row.recognised,
    }));
    return { tasks, complete: listing.complete === true, total: listing.total, returned: listing.returned, config: listing.config };
}

const taskIdsOf = (list) => new Set(list.tasks.map((x) => x.id));
const newNamed = (baselineIds, after, name) => after.tasks.filter((x) => !baselineIds.has(x.id) && x.name === name);
const bigEq = (a, b) => a !== null && a !== undefined && BigInt(a) === BigInt(b);

/** 对比写后读回的新任务字段与请求参数，全部相符才返回目标值 `search-boost:<name>`。 */
export function observeSearchBoostStart({ baseline, after, createdId = null, request }) {
    const want = `search-boost:${request.name}`;
    const named = after.tasks.filter((x) => x.name === request.name);
    const now = named.length ? `it lists ${named.length} with this name now` : 'it lists none with this name now';
    let task = null;
    if (createdId !== null) {
        task = after.tasks.find((x) => x.id === createdId) ?? null;
        if (task === null) {
            if (after.complete !== true) {
                return {
                    value: `(the 搜索抢首屏 task list read after the write is not complete (${after.returned ?? '?'} of ${after.total ?? 'an unknown number of'} rows) and did not hold returned task ${createdId} — ${now})`,
                    listing: 'incomplete', task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
                };
            }
            return {
                value: `(returned task ${createdId} is not listed in the plan's 搜索抢首屏 task list — ${now})`,
                task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
            };
        }
    } else {
        if (baseline === null || baseline === undefined || baseline.unavailable !== undefined) {
            return {
                value: `(the 搜索抢首屏 task list could not be read before the write and the answer carried no task id — ${now})`,
                baseline: 'unavailable', task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
            };
        }
        if (baseline.complete !== true) {
            return {
                value: `(the 搜索抢首屏 task list read before the write was not complete (${baseline.returned ?? '?'} of ${baseline.total ?? 'an unknown number of'} rows), so no task can be called new — ${now})`,
                baseline: 'incomplete', task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
            };
        }
        if (after.complete !== true) {
            return {
                value: `(the 搜索抢首屏 task list read after the write is not complete (${after.returned ?? '?'} of ${after.total ?? 'an unknown number of'} rows): on a partial list no task is called new or absent — ${now})`,
                listing: 'incomplete', task: null, listedWithName: named.map((x) => x.id), compared: [], problems: [],
            };
        }
        const fresh = newNamed(taskIdsOf(baseline), after, request.name);
        if (fresh.length === 0) {
            const others = after.tasks.filter((x) => !taskIdsOf(baseline).has(x.id)).length;
            return {
                value: `(no new task with the requested name in the plan's 搜索抢首屏 task list${others ? `; ${others} other new task(s) are listed` : ''})`,
                task: null, compared: [], problems: [],
            };
        }
        if (fresh.length > 1) {
            return {
                value: `(${fresh.length} new tasks carry the requested name: ${fresh.map((x) => x.id).join(', ')})`,
                task: null, listedWithName: fresh.map((x) => x.id), compared: [], problems: [],
            };
        }
        [task] = fresh;
    }

    if (task.recognised === false) {
        return { value: `(task ${task.id} is not recognised as a 搜索抢首屏 task)`, task: null, compared: [], problems: [] };
    }
    const compared = [];
    const problems = [];
    const missing = [];
    const cmp = (field, carried, same, words) => {
        if (!carried) { missing.push(field); return; }
        compared.push(field);
        if (!same()) problems.push(words);
    };
    cmp('name', task.name !== null && task.name !== undefined, () => task.name === request.name, 'its name is not the requested one');
    cmp('budget', task.budgetUnits !== null && task.budgetUnits !== undefined, () => bigEq(task.budgetUnits, request.budgetUnits), 'its budget is not the requested one');
    cmp('roi', task.roiGoalText !== null && task.roiGoalText !== undefined, () => task.roiGoalText === request.roiText, `its ecpRoi2Goal is ${task.roiGoalText}, not ${request.roiText}`);
    // 任务行必带 externalAction / deepExternalAction（search-boost-common.mjs 文件头）：缺失即无法比对，不算校验通过。
    cmp('externalAction', task.externalAction !== null && task.externalAction !== undefined, () => task.externalAction === EXTERNAL_ACTION_LIVE_PAY, `its externalAction is ${task.externalAction}, not ${EXTERNAL_ACTION_LIVE_PAY}`);
    cmp('deepExternalAction', task.deepExternalAction !== null && task.deepExternalAction !== undefined, () => task.deepExternalAction === DEEP_EXTERNAL_ACTION_NET_ROI, `its deepExternalAction is ${task.deepExternalAction}, not ${DEEP_EXTERNAL_ACTION_NET_ROI}`);
    if (task.status?.code === DELETED_CODE) problems.push(`it reads as deleted (已删除, adDeliveryType ${DELETED_CODE})`);
    const value = problems.length ? `${want} (but ${problems.join(' and ')})`
        : missing.length ? `(task ${task.id} is listed, but its row carries no ${missing.join(', ')} to compare)` : want;
    return { value, task, compared, problems, ...(missing.length ? { notCarried: missing } : {}) };
}

export function makeSearchBoostStart({ readTasks }) {
    return async function run(opts, ctx) {
        const site = SITES.qianchuan;
        checkAccountOption(opts);
        if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan (from qianchuan uni-live-campaigns)', ID_HINT);
        const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
        const budget = parseSearchBoostBudget(opts.budget, '--budget');
        const roi = parseSearchBoostRoi(opts.roi, { label: '--roi' });
        const name = checkTaskName(opts.name, '--name');
        const t = await makeWriteTransport(site, opts, ctx);
        try {
            identityAdvice(opts, ctx, t);
            const account = await qianchuanContext(t, opts);
            const state = await readPlanState(t, account, id);
            const blocked = [];
            const warnings = [];
            const checks = {};
            const warn = (w) => { warnings.push(w); ctx.note?.(`note: ${w}`); };

            // 1. 校验主计划类型与状态
            if (state.deleted) blocked.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}); a deleted plan takes no 搜索抢首屏 task`);
            if (state.marGoal !== MAR_GOAL_LIVE) {
                blocked.push(`the plan is ${state.kind === 'product' ? 'a 推商品 plan' : 'a plan of another kind'} (marGoal ${state.marGoal}); 搜索抢首屏 is built for 全域推广 · 推直播间 plans only`);
            } else if (state.smartBidType !== SMART_BID.custom) {
                blocked.push(`the plan is not a 控成本 plan (smartBidType ${state.smartBidType ?? 'missing'}): 搜索抢首屏 is offered on 控成本 live plans only`);
            }
            const planBudget = typeof state.budget === 'string' && /^\d+$/.test(state.budget) ? budgetUnits(state, `计划 ${id} 的预算`) : null;
            // 乘方推直播间计划：行在乘方表（readHeatRow 的乘方分支），任务列表读乘方数据集；新建请求按全域构造推断
            const overallLive = state.marGoal === MAR_GOAL_LIVE && isOverallPlan(state);
            if (overallLive) warn(SEARCH_BOOST_OVERALL_INFERRED);

            // 2. 读取白名单开关与计划行 assistTaskInfoMap["3"] 创建资格
            let flags = null;
            let row = null;
            if (blocked.length === 0) {
                flags = await readWhitelist(t, account);
                const pureCut = flagValue(flags, PURE_ROI_ALLCUT_FLAG);
                checks.flags = { [PURE_ROI_ALLCUT_FLAG]: pureCut };
                if (pureCut === false) {
                    blocked.push(`account flag ${PURE_ROI_ALLCUT_FLAG} is false: this command sends 净成交ROI (ExternalAction 169, DeepExternalAction 576), which the page sends only when ${PURE_ROI_ALLCUT_FLAG} is on`);
                }
                row = await readHeatRow(t, account, id, { smartBidType: state.smartBidType, flags, scene: SCENE_SEARCH_BOOST, day: beijingDate(0, (ctx.now ?? Date.now)()), overall: overallLive });
                if (!row.found) {
                    blocked.push('the plan was not found by the plan table\'s own search in its 控成本 live view: the row carrying assistTaskInfoMap["3"] could not be read');
                } else if (row.optionalError !== null) {
                    blocked.push(`the plan table's 调控工具 cell is drawn only from list-optional, and it failed: ${row.optionalError}`);
                } else {
                    const gate = searchBoostCreateGate(row.entry);
                    checks.createFlag = { state: row.entry.state, showStatus: row.entry.showStatus, reason: row.entry.reason, create: row.entry.create };
                    if (gate !== null) blocked.push(gate);
                    // 页面校验器 B：不得超出主计划预算
                    const rowBudget = typeof row.row.budget === 'string' && /^\d+$/.test(row.row.budget) ? BigInt(row.row.budget).toString() : null;
                    checks.planBudget = { detailYuan: planBudget === null ? null : unitsYuan(planBudget), rowYuan: rowBudget === null ? null : unitsYuan(rowBudget) };
                    const caps = [planBudget, rowBudget].filter((x) => x !== null);
                    for (const cap of new Set(caps)) {
                        if (BigInt(budget.unitsText) > BigInt(cap)) {
                            blocked.push(`the daily budget ${budget.text} yuan is above the plan's own budget ${unitsYuan(cap)} yuan (the page: 不得超出全域投放预算，请正确填写)`);
                        }
                    }
                }
            }

            // 3. 准入检查、共享调控预算额度校验、名称合规与重名检查
            let budgetLimit = null;
            if (blocked.length === 0) {
                const grabLimit = await readGrabFirstScreenLimit(t, account);
                checks.grabFirstScreenLimit = grabLimit;
                if (grabLimit.canUse === false) {
                    blocked.push('the platform\'s check-grab-first-screen-limit reports canUse: false — 搜索抢首屏 is currently unavailable on this account');
                }
                budgetLimit = await readSearchBoostBudgetLimit(t, account, id);
                checks.budgetLimit = {
                    upperLimitYuan: unitsYuan(budgetLimit.upperUnits),
                    inUseYuan: unitsYuan(budgetLimit.currentUnits),
                    remainYuan: unitsYuan(budgetLimit.remainUnits),
                    sharedWith: '素材追投-控成本追投 (Scene 2)',
                    ...(budgetLimit.details ? { details: budgetLimit.details } : {}),
                };
                const limitProblem = searchBoostBudgetLimitProblem(budget, budgetLimit);
                if (limitProblem !== null) blocked.push(limitProblem);

                const danger = await readDangerWords(t, account, name);
                checks.dangerWords = danger.words === null ? null : danger.words.length;
                if (danger.words !== null && danger.words.length > 0) {
                    checks.flaggedWords = danger.words;
                    blocked.push(`the platform's text check flags ${danger.words.length} word(s) of the name (the page: 请修改“…”，否则无法进行下一步); they are in checks.flaggedWords`);
                }
                const exists = await readNameExists(t, account, name);
                checks.nameExists = exists.exists;
                if (exists.exists === true) blocked.push('the name already exists (isOrderNameExist: true; the page: 任务名称重复，请修改)');
            }

            if (blocked.length === 0) {
                const limitText = budgetLimit
                    ? `（今日共用上限 ${unitsYuan(budgetLimit.upperUnits)} 元，已占用 ${unitsYuan(budgetLimit.currentUnits)} 元，当前剩余 ${unitsYuan(budgetLimit.remainUnits)} 元）`
                    : '（通常每日共用上限 2400 元）';
                warn(`搜索抢首屏与素材追投-控成本追投（Scene 2）共用每日调控总预算额度${limitText}；本次日预算 ${budget.text} 元每天持续生效，需手动暂停才会停止消耗`);
                warn(ROI_GUARANTEE_WARNING);
            }

            const body = blocked.length ? null : searchBoostCreateBody({
                planId: id, roiNumber: roi.number, budgetUnits: budget.units, name,
            });
            const desired = `search-boost:${name}`;
            const plan = {
                id,
                current: row?.entry ? `(搜索抢首屏 cell: ${row.entry.state}${row.entry.showStatus === null ? '' : `, showStatus ${row.entry.showStatus}`})` : '(搜索抢首屏 cell not read)',
                desired,
                idInRequest: true,
                ...(blocked.length ? { blocked } : {
                    previewDetail: `will create a 搜索抢首屏 task on plan ${id}: daily budget ${budget.text} yuan (shared with Scene 2 quota), 净成交ROI goal ${roi.text} — see warnings`,
                }),
            };

            // 仅在真正执行前读取基线任务列表
            let baseline = null;
            if (opts.execute && blocked.length === 0) {
                try {
                    baseline = await readTasks(t, account, { planId: id, plan: state, now: (ctx.now ?? Date.now)() });
                } catch (err) {
                    if (stopOf(err) !== null) throw err;
                    baseline = { unavailable: masked(err?.message ?? err) };
                }
            }

            const request = { name, budgetUnits: budget.units, roiText: roi.text };
            const answers = [];
            let createdId = null;
            let refused = false;
            let observed = null;
            let reads = 0;
            let parts = null;
            const describe = () => { parts = planWriteParts(account, PATHS.create, body); return parts; };

            const outcome = await runWritePlan({
                execute: opts.execute,
                plans: [plan],
                idKind: 'id',
                endpointName: 'create-uni-prom-assist-task',
                attempts: () => writeAttempts(t),
                describeRequest: describe,
                send: async () => {
                    try {
                        const sent = await sendWrite(t, site, buildPlanWrite(describe()));
                        answers.push(boostShape(sent.envelope));
                        createdId = createdIdOf(sent.data);
                        return sent;
                    } catch (err) {
                        if (err?.kind === 'refused') refused = true;
                        throw err;
                    }
                },
                parse: parseSearchBoostCreateAnswer,
                verify: async () => {
                    const usableBaseline = baseline !== null && baseline.unavailable === undefined && baseline.complete === true;
                    const foundIn = (list) => (createdId !== null
                        ? list.tasks.some((x) => x.id === createdId)
                        : usableBaseline && list.complete === true && newNamed(taskIdsOf(baseline), list, name).length > 0);
                    // 读回列表不完整（千川 totalNum 写后滞后）不是终止条件：继续耐心读（只读，写不重发）。
                    const settled = (list) => refused || foundIn(list) || (createdId === null && !usableBaseline);
                    let config = baseline?.config ?? null;
                    const readOnce = async () => {
                        const list = await readTasks(t, account, { planId: id, plan: state, config, now: (ctx.now ?? Date.now)() });
                        config = list.config ?? config;
                        // 若服务端已返回新建 ID 且主列表未读全且未包含该 ID，再按 ID 精准搜索一次
                        if (createdId !== null && !list.tasks.some((x) => x.id === createdId) && list.complete !== true) {
                            const narrowed = await readTasks(t, account, { planId: id, plan: state, config, search: createdId, now: (ctx.now ?? Date.now)() });
                            if (narrowed.tasks.some((x) => x.id === createdId)) return narrowed;
                        }
                        return list;
                    };
                    const { result, reads: n } = await readPatiently(readOnce, settled, { pause: ctx.sleep });
                    reads = n;
                    observed = observeSearchBoostStart({ baseline, after: result, createdId, request });
                    return new Map([[id, observed]]);
                },
                readValue: (o) => o.value,
                restorable: false,
                maxTargets: 1,
            });

            const item = outcome.items[0];
            const wrote = outcome.platformWrites > 0;
            const taskId = observed?.task?.id ?? createdId;
            const undo = !wrote || item.outcome === OUTCOME.FAILED ? undefined
                : taskId !== null ? `${SEARCH_BOOST_PAUSE.command(id, taskId)} (暂停调控; a separate command)`
                    : `${SEARCH_BOOST_PAUSE.command(id, '<task id>')} once qianchuan search-boost-tasks --id ${id} --status all-including-deleted lists the task`;

            return finishWrite({
                site,
                command: 'search-boost-start',
                execute: opts.execute,
                run: outcome,
                ctx,
                extra: {
                    plan: {
                        id, marGoal: state.marGoal, kind: state.kind, adlabScene: state.adlabScene, scene: state.scene,
                        smartBidType: state.smartBidType, name: state.name, budgetYuan: planBudget === null ? null : unitsYuan(planBudget), deleted: state.deleted,
                    },
                    requestedValues: {
                        scene: SCENE_SEARCH_BOOST,
                        roi: roi.text,
                        roiNumber: roi.number,
                        externalAction: EXTERNAL_ACTION_LIVE_PAY,
                        deepExternalAction: DEEP_EXTERNAL_ACTION_NET_ROI,
                        budgetYuan: budget.text,
                        budgetUnits: budget.units,
                        budgetKind: 'DAILY (shares daily quota with 素材追投-控成本 Scene 2, spends every day until paused)',
                        minBudgetYuan: unitsYuan(String(BUDGET_MIN_UNITS)),
                    },
                    checks,
                    ...(warnings.length ? { warnings } : {}),
                    ...(baseline === null ? {} : {
                        taskListBefore: baseline.unavailable !== undefined
                            ? { unavailable: baseline.unavailable }
                            : { tasks: baseline.tasks.length, total: baseline.total, complete: baseline.complete, status: TASK_LIST_STATUS },
                    }),
                    ...(answers.length ? { answerShape: answers[0] } : {}),
                    ...(observed === null ? {} : {
                        readBack: {
                            source: 'the plan\'s 搜索抢首屏 task list',
                            compared: observed.compared,
                            problems: observed.problems,
                            ...(observed.baseline ? { baseline: observed.baseline } : {}),
                            ...(observed.listing ? { listing: observed.listing } : {}),
                            ...(observed.notCarried ? { notCarried: observed.notCarried } : {}),
                            ...(observed.listedWithName ? { listedWithName: observed.listedWithName } : {}),
                            ...(observed.task ? { task: observed.task } : {}),
                            ...(reads > 1 ? { reads } : {}),
                        },
                    }),
                    ...(taskId === null ? {} : { taskId }),
                    evidence: parts === null ? null : {
                        grade: 'A',
                        seenOnTheWire: true,
                        basis: 'captured from the page on 2026-12-03 (95-search-first-screen-create.json): POST create-uni-prom-assist-task with { MarGoal: 2, PrimaryAID, Scene: 3, EcpRoi2Goal, ExternalAction: 169, DeepExternalAction: 576, Budget, Name }',
                    },
                    ...(undo === undefined ? {} : { undo }),
                    ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED
                        ? { next: `read qianchuan search-boost-tasks --id ${id} --status all-including-deleted before anything else; do NOT run this command again first` } : {}),
                    ...(maskingNote(name) === undefined ? {} : { requestMasking: maskingNote(name) }),
                },
            });
        } finally {
            t.close();
        }
    };
}

export const run = makeSearchBoostStart({ readTasks: readPlanSearchBoostTasks });
