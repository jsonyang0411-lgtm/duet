// 千川「搜索抢首屏」（AssistTaskScene GrabFirstScreen = 3）命令组共用模块：
// 供 search-boost-tasks / search-boost-start / search-boost-edit-roi / search-boost-switch 复用。
// 不是命令模块，不导出 `run`。
//
// 证据与口径（严禁在代码或测试中写入真实账号、计划、任务或店铺信息）：
// - 证据等级 A（2026-12-03 线上只读与页面操作抓包）：
//   1. 列配置：POST /ad/api/data/v1/common/getUserConfAndDataSet，ModuleId "7419092534330130459"
//      （uniPromLiveGrabFirstScreen），DataSetInfo.Identifier "live_roi2_grab_first_screen_list"（50 项指标）。
//   2. 任务列表：POST /ad/api/pmc/v1/uni-promotion/ad/list-required（origin 信封，UseNewChain: true），
//      Params: { SophonxDataSetKey, AdFilter: { MarGoal: 2, [AdStatusFilterType], DataTimeRange, AssistTaskFilter: { PrimaryAID, AssistTaskScene: 3 } },
//                OrderBy: { Type: 2, Field: "create_time" }, PageParams, Metrics, ListAdsModules: [10, 31, 39, 36], [HavingFilter], [SearchFilter] }。
//      任务行携带 adOptType（0 开 / 1 关）、adDeliveryType、budget、ecpRoi2Goal、externalAction (169)、deepExternalAction (576)、
//      compensateStatusInfo、operation.{editOperation, roi2GoalOperation}、assistTaskInfoMap["3"].operation.{start, pause, statistics, delete}。
//   3. 可用预算额度：GET /ad/api/pmc/v1/uni-promotion/ad/get-assist-task-total-budget
//      ?PrimaryAID=<plan>&AssistTaskScene=3&MarGoal=2&SmartBidType=0
//      返回 currentBudget、budgetUpperLimit（与素材追投-控成本 Scene 2 共用每日调控总预算，如 2400 元）及 assistTaskTotalBudgeDetails。
//   4. 准入校验：GET /ad/api/pmc/v1/uni-promotion/ad/check-grab-first-screen-limit → { data: { canUse } }。
//   5. 创建请求（95-search-first-screen-create.json）：
//      POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task
//      体：{ MarGoal: 2, PrimaryAID, Scene: 3, EcpRoi2Goal, ExternalAction: 169, DeepExternalAction: 576, Budget, Name }，
//      成功应答：{ data: { id }, status_code: 0, message: "success" }。
//   6. 修改 ROI 请求（470-search-roi-4.8.json）：
//      POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi
//      体：{ UpdateRoi2Infos: [{ ID, Value, DeepExternalAction: 576 }] }，
//      成功应答：{ data: { isAsync, taskId, results: [{ flag, object: { objectId, type } }] }, status_code: 0 }。
//   7. 暂停请求（490-search-pause.json）：
//      POST /ad/api/pmc/v1/batch_update_operation
//      体：{ objects: [{ objectID, type: 1 }], optType: 2 }。
// - 证据等级 B（前端页面代码 uni-pmc 2026-12-02 / 2026-12-03 AdDetailTabs~15 / index~161 / index~28 / index~104）：
//   继续调控（--to on）：同一行操作弹窗 module 117122（Start → OperationType.Enable = 1，Pause → OperationType.Pause = 2）→ module 203714 →
//   POST /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID, type: 1 }], optType: 1 }；实测暂停任务行 assistTaskInfoMap["3"].operation.start 可见可点。

import { DyError, usageError } from '../../errors.mjs';
import { LIST_OUTPUT } from '../../list-output.mjs';
import { reportedTotal } from '../../paging.mjs';
import { beijingTime, objectField, readJson, readList, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { unitsYuan } from './boost-common.mjs';
import { accountGet, accountQuery, mismatch } from './common.mjs';
import { BUDGET_MIN_UNITS, MAR_GOAL_LIVE, PATHS as HEAT_PATHS, SHOW_STATUS_CANNOT, SMART_BID, UNITS_PER_YUAN, masked } from './heat-common.mjs';
import {
    CONFIG_PATH, COST_METRIC, DELETED_CODE, DEFAULT_PAGE_SIZE, ENDED_CODES, LIST_PATH, MAX_METRICS, METRIC_NAME, OPERATION_PATH, PAGE_SIZES, SPENT, STATUS_FILTERS,
    TASK_OPERATIONS, UNIT_NAMES, camelCase, heatStatus, metricsOption, planFacts, refusedByFlags,
} from './heat-tasks-common.mjs';
import { parseYuan, unitsToYuan } from './plan-budget.mjs';
import { OBJECT_TYPE_AD, ROI_PATH } from './plan-common.mjs';
import { canonicalDecimal } from './plan-roi.mjs';
import { readPlanState } from './plan-state.mjs';

export {
    BUDGET_MIN_UNITS, CONFIG_PATH, COST_METRIC, DELETED_CODE, DEFAULT_PAGE_SIZE, ENDED_CODES, LIST_PATH, MAR_GOAL_LIVE, MAX_METRICS, METRIC_NAME, OBJECT_TYPE_AD,
    OPERATION_PATH, PAGE_SIZES, ROI_PATH, SHOW_STATUS_CANNOT, SMART_BID, SPENT, STATUS_FILTERS, TASK_OPERATIONS, UNIT_NAMES, UNITS_PER_YUAN,
    camelCase, heatStatus, masked, metricsOption, planFacts, refusedByFlags,
};

export const PATHS = Object.freeze({
    create: HEAT_PATHS.create,
    config: CONFIG_PATH,
    listRequired: LIST_PATH,
    roi: ROI_PATH,
    operation: OPERATION_PATH,
    budgetLimit: HEAT_PATHS.budgetLimit,
    grabLimit: '/ad/api/pmc/v1/uni-promotion/ad/check-grab-first-screen-limit',
});

/** AssistTaskScene.GrabFirstScreen（搜索抢首屏）。 */
export const SCENE_SEARCH_BOOST = 3;
/** 全域直播计划「调控 → 搜索抢首屏」列配置模块 ID（uniPromLiveGrabFirstScreen，2026-12-03 线上抓包确认）。 */
export const MODULE_ID = '7419092534330130459';
/**
 * 乘方推直播间计划（adlabScene 1）的「调控 → 搜索抢首屏」列配置模块 overallPromLiveGrabFirstScreen。2026-12-15 在 React 乘方详情页实抓（证据 ~/.douyin-engineering/evidence-2026-12-15/tabrec-1.json）：
 * 数据集 overall_live_roi2_grab_first_screen_list；任务列表请求与全域逐键同构（AssistTaskScene 3，ListAdsModules [10, 31, 39, 36]），只有数据集不同，且不带 _origin_ajax_ 与 body 内 aavid；应答同形。
 * 只放开读（search-boost-tasks）；乘方计划上的搜索抢首屏写请求未抓，写命令仍为 NOT_MODELLED。
 */
export const OVERALL_MODULE_ID = '7661915318016770074';
/** 乘方推直播间计划上的搜索抢首屏新建未实抓（2026-12-15 该计划已有一个任务，平台不再开放新建）；开关与改 ROI 已实抓、与全域逐字一致，新建按同一 Vue 组件 UniAssistTask 的全域构造推断。 */
export const SEARCH_BOOST_OVERALL_INFERRED = 'INFERRED for a 乘方推直播间 plan: the 搜索抢首屏 create was not captured on a 乘方 plan (2026-12-15: the plan already had a task, so the page offered no create); the body is the 全域 one, inferred from the same Vue component UniAssistTask whose switch and ROI edit on this plan were captured identical to the 全域 ones — capture it once before relying on it';
/** 列配置对应的数据集标识（DataSetInfo.Identifier）。 */
export const DEFAULT_DATASET = 'live_roi2_grab_first_screen_list';
/** 直播搜索抢首屏列表模块：AdStats(10), PrimaryAdInfo(31), GrabFirstScreenCompensate(39), Roi2TcSuggestedRoi2Goal(36)。 */
export const LIST_MODULES = Object.freeze([10, 31, 39, 36]);
/** 创建与改 ROI 使用的转化目标常量（95-search-first-screen-create.json / 470-search-roi-4.8.json）。 */
export const EXTERNAL_ACTION_LIVE_PAY = 169;
export const DEEP_EXTERNAL_ACTION_NET_ROI = 576;
/** OperationType 开关常量（index~104 @74817 / module 117122）。 */
export const OPT_ENABLE = 1;
export const OPT_PAUSE = 2;
/** 页面搜索抢首屏 ROI 范围校验（index~161 校验器 q）：0.01–100，最多两位小数。 */
export const ROI_MIN_HUNDREDTHS = 1;
export const ROI_MAX_HUNDREDTHS = 10000;
/** 账号开关名：开启后搜索抢首屏使用净成交 ROI（DeepExternalAction 576）。 */
export const PURE_ROI_ALLCUT_FLAG = 'assist_pure_roi_allcut';

/** 运营查看搜索抢首屏任务列表所需的默认指标（均位于模块 7419092534330130459 的 50 项指标中）。 */
export const DEFAULT_METRICS = Object.freeze([
    COST_METRIC,
    'total_pay_order_count_for_roi2_assist',
    'total_pay_order_gmv_include_coupon_for_roi2_assist',
    'total_prepay_and_pay_order_roi2_assist',
    'total_cost_per_pay_order_for_roi2_assist',
    'total_order_settle_amount_for_roi2_1h_assist',
    'total_prepay_and_pay_settle_roi2_1h_assist',
    'show_cnt_for_roi2_assist',
    'click_cnt_for_roi2_assist',
    'ctr_for_roi2_assist',
    'convert_rate_for_roi2_assist',
]);

/** 搜索抢首屏修改 ROI 时的成本保障提醒（来自页面 11-改ROI.jpg 与前端模块 174906）。 */
export const ROI_GUARANTEE_WARNING = '搜索抢首屏根据单独的保障规则提供保障福利（不计入全域投放成本保障），频繁修改净成交ROI目标会失去保障资格，请谨慎修改';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : `a ${typeof v}`);
const present = (v) => v !== undefined && v !== null;
const ID = /^[1-9]\d{0,31}$/;

/** 从数字文本或安全整数读取非负整数字符串，其余返回 null。 */
const unitsText = (v) => (typeof v === 'string' && /^\d{1,32}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

function digitsOf(row, field, at, what) {
    const v = row[field];
    if (!present(v) || v === '') return null;
    const d = unitsText(v);
    if (d !== null) return d;
    throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not digits or a whole number`);
}

function codeOf(row, field, at, what) {
    const v = row[field];
    if (!present(v)) return null;
    if (!Number.isSafeInteger(v)) throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not a whole number`);
    return v;
}

function textOf(row, field, at, what) {
    const v = row[field];
    if (!present(v)) return null;
    if (typeof v !== 'string') throw mismatch(what, `${at}: "${field}" is ${kindOf(v)}, not text`);
    return v;
}

function opOf(op, at, what) {
    if (!present(op)) return null;
    if (!isObject(op)) throw mismatch(what, `${at} is ${kindOf(op)}, not an object`);
    for (const f of ['visible', 'editable']) if (present(op[f]) && typeof op[f] !== 'boolean') throw mismatch(what, `${at}.${f} is ${kindOf(op[f])}, not true/false`);
    if (present(op.reason) && typeof op.reason !== 'string') throw mismatch(what, `${at}.reason is ${kindOf(op.reason)}, not text`);
    return { visible: op.visible ?? null, editable: op.editable ?? null, reason: typeof op.reason === 'string' && op.reason !== '' ? masked(op.reason) : null };
}

function editableOpOf(e, at, what) {
    if (!present(e)) return null;
    if (!isObject(e)) throw mismatch(what, `${at} is ${kindOf(e)}, not an object`);
    if (present(e.editable) && typeof e.editable !== 'boolean') throw mismatch(what, `${at}.editable is ${kindOf(e.editable)}, not true/false`);
    if (present(e.msg) && typeof e.msg !== 'string') throw mismatch(what, `${at}.msg is ${kindOf(e.msg)}, not text`);
    return { editable: e.editable ?? null, msg: typeof e.msg === 'string' && e.msg !== '' ? masked(e.msg) : null };
}

function cellOf(cell, at, what) {
    if (!isObject(cell)) throw mismatch(what, `${at} is ${kindOf(cell)}, not a cell { value, valueStr }`);
    if (present(cell.valueStr) && typeof cell.valueStr !== 'string') throw mismatch(what, `${at}.valueStr is ${kindOf(cell.valueStr)}, not text`);
    if (present(cell.value) && typeof cell.value !== 'number' && typeof cell.value !== 'string') throw mismatch(what, `${at}.value is ${kindOf(cell.value)}, not a number or text`);
    if (present(cell.controlType) && !Number.isSafeInteger(cell.controlType)) throw mismatch(what, `${at}.controlType is ${kindOf(cell.controlType)}, not a whole number`);
    return cell;
}

function metricsOf(stats, metrics, at, what, { strict = false } = {}) {
    if (present(stats) && !isObject(stats)) throw mismatch(what, `${at}: its adStatsMap entry is ${kindOf(stats)}, not an object`);
    const bag = present(stats) ? stats.metrics : undefined;
    if (present(bag) && !isObject(bag)) throw mismatch(what, `${at}: its adStatsMap entry's "metrics" is ${kindOf(bag)}, not an object`);
    const out = {};
    const used = new Set();
    const missing = [];
    for (const m of metrics) {
        const has = present(bag) && Object.hasOwn(bag, m.key) && present(bag[m.key]);
        const cell = has ? cellOf(bag[m.key], `${at}: metrics.${m.key}`, what) : null;
        if (has) used.add(m.key);
        else missing.push(m.name);
        out[m.name] = {
            valueStr: cell === null ? null : (cell.valueStr ?? null),
            value: cell === null ? null : (cell.value ?? null),
            controlType: cell === null ? null : (cell.controlType ?? null),
            label: m.label,
            unit: m.unit,
            known: has,
        };
    }
    const unmatchedKeys = present(bag) ? Object.keys(bag).filter((k) => !used.has(k)) : [];
    if (strict && present(stats) && missing.length > 0 && unmatchedKeys.length > 0) {
        throw mismatch(what, `${at}: its numbers carry no cell under the key the tab reads for ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''} `
            + `(lodash camelCase of the name), but cells under other keys (${unmatchedKeys.slice(0, 3).join(', ')}${unmatchedKeys.length > 3 ? ' …' : ''}): no number is read as zero`);
    }
    return { metrics: out, unmatchedKeys, statsSent: present(stats), missing };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 参数解析（均在建立传输层前执行，非法参数抛 usageError 退出 2）

/** 解析搜索抢首屏日预算（元）：最多两位小数，不低于 100 元（与页面校验器 V/z 一致）。 */
export function parseSearchBoostBudget(value, label = '--budget') {
    if (value === undefined || value === '') throw usageError(`${label} is required: the 搜索抢首屏 调控日预算 in yuan (at least 100; shares daily quota with 素材追投-控成本)`);
    const b = parseYuan(value, { label, maxDecimals: 2 });
    if (b.units < BUDGET_MIN_UNITS) throw usageError(`${label} is below 100 yuan: the page refuses it ("预算需大于100元"; 100 itself passes)`);
    return b;
}

/**
 * 解析搜索抢首屏 ROI 目标（页面校验器 q：支持范围 0.01–100，最多两位小数）。
 * `--from` 可设 `bounded: false, maxDecimals: 6` 以兼容读回精度更高的既有值。
 */
export function parseSearchBoostRoi(value, { label = '--roi', maxDecimals = 2, bounded = true } = {}) {
    if (value === undefined || value === '') throw usageError(`${label} is required: the 净成交ROI目标 (0.01 to 100, at most two decimals)`);
    if (typeof value !== 'string' && typeof value !== 'number') throw usageError(`${label} must be an ROI goal (got ${value === null ? 'null' : typeof value})`);
    const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : 'not a finite number') : value;
    const shown = JSON.stringify(raw.length > 40 ? `${raw.slice(0, 40)}…` : raw);
    const text = canonicalDecimal(raw);
    if (text === null) throw usageError(`${label} must be plain digits with at most ${maxDecimals} decimals: no sign, unit, exponent or spaces (got ${shown})`);
    const [whole, frac = ''] = text.split('.');
    if (frac.length > maxDecimals) throw usageError(`${label} has ${frac.length} decimals; at most ${maxDecimals} are accepted (got ${shown})`);
    const hundredths = frac.length <= 2 ? Number(BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'))) : null;
    if (bounded) {
        if (hundredths === null || hundredths < ROI_MIN_HUNDREDTHS || hundredths > ROI_MAX_HUNDREDTHS) {
            throw usageError(`${label} must be between 0.01 and 100 (the page: "支持范围: 0.01-100，最多两位小数"; got ${shown})`);
        }
    }
    const number = Number(text);
    if (String(number) !== text) throw usageError(`${label} (${shown}) cannot be written exactly as a JSON number`);
    return { text, hundredths, number };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 写请求体构造（严格按抓包与前端代码键序）

/**
 * 创建搜索抢首屏任务请求体（POST create-uni-prom-assist-task，95-search-first-screen-create.json 逐键一致）：
 * { MarGoal: 2, PrimaryAID, Scene: 3, EcpRoi2Goal, ExternalAction: 169, DeepExternalAction: 576, Budget, Name }。
 */
export function searchBoostCreateBody({ planId, roiNumber, budgetUnits, name }) {
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('searchBoostCreateBody: planId must be an id as text');
    if (typeof roiNumber !== 'number' || !Number.isFinite(roiNumber) || roiNumber <= 0) throw new TypeError('searchBoostCreateBody: roiNumber must be a positive finite number');
    if (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0) throw new TypeError('searchBoostCreateBody: budgetUnits must be a whole number above 0');
    if (typeof name !== 'string' || name === '') throw new TypeError('searchBoostCreateBody: name must be text');
    return {
        MarGoal: MAR_GOAL_LIVE,
        PrimaryAID: planId,
        Scene: SCENE_SEARCH_BOOST,
        EcpRoi2Goal: roiNumber,
        ExternalAction: EXTERNAL_ACTION_LIVE_PAY,
        DeepExternalAction: DEEP_EXTERNAL_ACTION_NET_ROI,
        Budget: budgetUnits,
        Name: name,
    };
}

/**
 * 修改搜索抢首屏任务 ROI 请求体（POST update_uni_promotion_roi，470-search-roi-4.8.json 逐键一致）：
 * { UpdateRoi2Infos: [{ ID, Value, DeepExternalAction: 576 }] }。
 */
export function searchBoostRoiBody({ taskId, value, deepExternalAction = DEEP_EXTERNAL_ACTION_NET_ROI }) {
    if (typeof taskId !== 'string' || !ID.test(taskId)) throw new TypeError('searchBoostRoiBody: taskId must be an id as text');
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new TypeError('searchBoostRoiBody: value must be a positive finite number');
    if (!Number.isSafeInteger(deepExternalAction)) throw new TypeError('searchBoostRoiBody: deepExternalAction must be a whole number');
    return { UpdateRoi2Infos: [{ ID: taskId, Value: value, DeepExternalAction: deepExternalAction }] };
}

/**
 * 暂停 / 继续搜索抢首屏任务请求体（POST batch_update_operation，490-search-pause.json 与 module 117122/203714 逐键一致）：
 * { objects: [{ objectID, type: 1 }], optType: 2 | 1 }。
 */
export function searchBoostSwitchBody(taskId, to) {
    if (typeof taskId !== 'string' || !ID.test(taskId)) throw new TypeError('searchBoostSwitchBody: taskId must be an id as text');
    if (to !== 'on' && to !== 'off') throw new TypeError('searchBoostSwitchBody: to is "on" or "off"');
    return { objects: [{ objectID: taskId, type: OBJECT_TYPE_AD }], optType: to === 'on' ? OPT_ENABLE : OPT_PAUSE };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 计划与行操作解析

/** 校验计划是否为全域推直播间计划（乘方计划的搜索抢首屏列配置模块未抓包，按 NOT_MODELLED 拒绝）。 */
export function searchBoostPlanProblem(state, { allowOverall = false } = {}) {
    if (state.marGoal !== MAR_GOAL_LIVE) return `plan ${state.id} is not a 推直播间 plan (marGoal ${state.marGoal}): 搜索抢首屏 commands are built for 全域推广 · 推直播间 plans only`;
    if (state.adlabScene === 1 && allowOverall) return null;
    if (state.adlabScene === 1) return `plan ${state.id} is a 乘方推直播间 plan (adlabScene 1): its 搜索抢首屏 task list is read (qianchuan search-boost-tasks), but this write's request on the 乘方 detail page was never captured`;
    return null;
}

/** 读取主计划详情并校验其属于全域推直播间计划。 */
export async function readSearchBoostPlan(t, account, planId, { allowOverall = false } = {}) {
    const state = await readPlanState(t, account, planId);
    const problem = searchBoostPlanProblem(state, { allowOverall });
    if (problem !== null) {
        throw new DyError('NOT_MODELLED', `${problem}; nothing was asked for its 搜索抢首屏 task list`, {
            hint: 'This tool supports 全域推广 · 推直播间 plans only (qianchuan uni-live-campaigns lists them).',
        });
    }
    return state;
}

/** 解析主计划行 assistTaskInfoMap["3"] 的创建闸口（与页面 UniAssistTaskCell 一致）。 */
export function searchBoostCreateGate(entry) {
    if (entry.state === 'absent' || entry.state === 'no-entry') {
        return `the plan's row carries no 搜索抢首屏 entry (assistTaskInfoMap["${SCENE_SEARCH_BOOST}"]${entry.state === 'absent' ? ': the row has no assistTaskInfoMap at all' : ''}), so the plan table offers no 「创建」 — `
            + 'the page asks AssistTaskGrabFirstScreen (module 34) for a 控成本 live view only';
    }
    if (entry.state === 'list') {
        return `the plan's row carries assistTaskInfoMap["${SCENE_SEARCH_BOOST}"] as a list (${entry.length} entries): the plan table's cell reads it as an object, so this tool does not pick an element`;
    }
    if (entry.showStatus === SHOW_STATUS_CANNOT) {
        return `the platform says no 搜索抢首屏 task can be created on this plan now (showStatus 2, CanNot): ${entry.reason ?? '当前状态暂不支持新建搜索抢首屏'}`;
    }
    const c = entry.create;
    if (c !== null && c.visible === true && c.editable === true) return null;
    const state = c === null ? 'not stated (the entry carries no operation.create)' : `visible ${c.visible}, editable ${c.editable}`;
    return `the plan table's 「创建」 of 搜索抢首屏 is not offered for this plan (operation.create: ${state}${c?.reason ? `; the platform's reason: ${c.reason}` : ''}); nothing is sent`;
}

/**
 * 解析任务行 assistTaskInfoMap["3"].operation 与 operation.{editOperation, roi2GoalOperation}。
 * 同时返回 `otherScenes`（如果 assistTaskInfoMap 存在但没有 "3"，用于识别串入的非 Scene 3 行）。
 */
function rowOperationsOf(ad, at, what) {
    let operations = null;
    let mapPresent = false;
    let hasScene3 = false;
    let otherScenes = [];
    const map = ad.assistTaskInfoMap;
    if (present(map)) {
        if (!isObject(map)) throw mismatch(what, `${at}: "assistTaskInfoMap" is ${kindOf(map)}, not an object`);
        mapPresent = true;
        const keys = Object.keys(map).filter((k) => /^\d{1,3}$/.test(k));
        hasScene3 = Object.hasOwn(map, String(SCENE_SEARCH_BOOST));
        otherScenes = keys.filter((k) => k !== String(SCENE_SEARCH_BOOST));
        if (hasScene3) {
            const entry = map[String(SCENE_SEARCH_BOOST)];
            if (present(entry)) {
                if (!isObject(entry)) throw mismatch(what, `${at}: "assistTaskInfoMap.3" is ${kindOf(entry)}, not an object`);
                const ops = entry.operation;
                if (present(ops)) {
                    if (!isObject(ops)) throw mismatch(what, `${at}: "assistTaskInfoMap.3.operation" is ${kindOf(ops)}, not an object`);
                    operations = {};
                    for (const key of TASK_OPERATIONS) if (Object.hasOwn(ops, key)) operations[key] = opOf(ops[key], `${at}: assistTaskInfoMap.3.operation.${key}`, what);
                }
            }
        }
    }
    let editOperation = null;
    let roi2GoalOperation = null;
    const op = ad.operation;
    if (present(op)) {
        if (!isObject(op)) throw mismatch(what, `${at}: "operation" is ${kindOf(op)}, not an object`);
        editOperation = editableOpOf(op.editOperation, `${at}: operation.editOperation`, what);
        roi2GoalOperation = editableOpOf(op.roi2GoalOperation, `${at}: operation.roi2GoalOperation`, what);
    }
    return { operations, editOperation, roi2GoalOperation, mapPresent, hasScene3, otherScenes };
}

function compensateOf(ad, at, what) {
    const c = ad.compensateStatusInfo;
    if (!present(c)) return null;
    if (!isObject(c)) throw mismatch(what, `${at}: "compensateStatusInfo" is ${kindOf(c)}, not an object`);
    if (present(c.success) && typeof c.success !== 'boolean') throw mismatch(what, `${at}: "compensateStatusInfo.success" is ${kindOf(c.success)}, not true/false`);
    if (present(c.compensateStatus) && !Number.isSafeInteger(c.compensateStatus)) throw mismatch(what, `${at}: "compensateStatusInfo.compensateStatus" is ${kindOf(c.compensateStatus)}, not a whole number`);
    if (present(c.reason) && typeof c.reason !== 'string') throw mismatch(what, `${at}: "compensateStatusInfo.reason" is ${kindOf(c.reason)}, not text`);
    return {
        success: c.success ?? null,
        status: c.compensateStatus ?? null,
        reason: typeof c.reason === 'string' && c.reason !== '' ? masked(c.reason) : null,
    };
}

/**
 * 判断一行是否为合法的搜索抢首屏任务行：
 * 搜索抢首屏没有素材列表（不校验 materialList）；要求 marGoal 为 2（或缺失）、smartBidType 为 0（控成本，或缺失），
 * 且若行携带 assistTaskInfoMap 里的场景键，不能只包含其他场景而不含场景 3。
 */
export function unrecognisedSearchBoostBecause(row, { marGoal, smartBidType, mapPresent, hasScene3, otherScenes }) {
    const reasons = [];
    if (marGoal !== null && marGoal !== MAR_GOAL_LIVE) reasons.push(`its marGoal is ${marGoal}, not 2 (推直播间)`);
    if (smartBidType !== null && smartBidType !== SMART_BID.custom) reasons.push(`its smartBidType is ${smartBidType}, not 0 (控成本)`);
    if (mapPresent && !hasScene3 && otherScenes.length > 0) {
        reasons.push(`its assistTaskInfoMap carries scene(s) ${otherScenes.join(', ')} without scene ${SCENE_SEARCH_BOOST} (搜索抢首屏)`);
    }
    if (row.budgetYuan === null && row.roiGoalText === null) reasons.push('the row carries neither budget nor ecpRoi2Goal');
    return reasons.length ? reasons.join('; ') : null;
}

const timeText = (digits) => (digits === null ? null : beijingTime(digits));

/** 将原始任务行投影为结构化行对象。 */
export function searchBoostRow(entry, metrics, what = '搜索抢首屏任务', { strictNumbers = false } = {}) {
    const { ad } = entry;
    const at = `task ${ad.id}`;
    const marGoal = codeOf(ad, 'marGoal', at, what);
    const smartBidType = codeOf(ad, 'smartBidType', at, what);
    const adOptType = codeOf(ad, 'adOptType', at, what);
    const externalAction = codeOf(ad, 'externalAction', at, what);
    const deepExternalAction = codeOf(ad, 'deepExternalAction', at, what);
    const deepBidType = codeOf(ad, 'deepBidType', at, what);
    const budget = digitsOf(ad, 'budget', at, what);
    const goal = ad.ecpRoi2Goal;
    let roiGoalText = null;
    if (present(goal) && goal !== '') {
        roiGoalText = canonicalDecimal(goal);
        if (roiGoalText === null) throw mismatch(what, `${at}: "ecpRoi2Goal" is ${kindOf(goal)}, not a plain decimal number`);
    }
    const startTime = digitsOf(ad, 'startTime', at, what);
    const endTime = digitsOf(ad, 'endTime', at, what);
    const createTime = digitsOf(ad, 'createTime', at, what);
    const modifyTime = digitsOf(ad, 'modifyTime', at, what);
    const { metrics: numbers, unmatchedKeys, statsSent, missing } = metricsOf(entry.stats, metrics, at, what, { strict: strictNumbers });
    const { operations, editOperation, roi2GoalOperation, mapPresent, hasScene3, otherScenes } = rowOperationsOf(ad, at, what);
    const row = {
        id: ad.id,
        name: textOf(ad, 'name', at, what),
        status: heatStatus(codeOf(ad, 'adDeliveryType', at, what), smartBidType ?? SMART_BID.custom),
        adOptType,
        budgetYuan: budget === null ? null : unitsToYuan(budget),
        budgetUnits: budget,
        ecpRoi2Goal: roiGoalText === null ? null : Number(roiGoalText),
        roiGoalText,
        goal: {
            externalAction,
            externalActionName: textOf(ad, 'externalActionName', at, what),
            deepExternalAction,
            deepExternalActionName: textOf(ad, 'deepExternalActionName', at, what),
            deepBidType,
        },
        compensate: compensateOf(ad, at, what),
        startTime, startTimeText: timeText(startTime),
        endTime, endTimeText: timeText(endTime),
        createTime, createTimeText: timeText(createTime),
        modifyTime, modifyTimeText: timeText(modifyTime),
        metrics: numbers,
        ...(unmatchedKeys.length ? { unmatchedMetricKeys: unmatchedKeys } : {}),
        ...(statsSent ? (missing.length ? { metricsUnknown: missing } : {}) : { statsSent: false, metricsUnknown: missing }),
        operations,
        editOperation,
        roi2GoalOperation,
    };
    const why = unrecognisedSearchBoostBecause(row, { marGoal, smartBidType, mapPresent, hasScene3, otherScenes });
    row.recognised = why === null;
    if (why !== null) row.notRecognisedBecause = why;
    return row;
}

export const rawSearchBoostRow = (entry) => ({
    ad: entry.ad,
    stats: entry.stats ?? null,
    suggestedRoi2Goal: entry.suggestedRoi2Goal ?? null,
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 列配置读取

export function searchBoostConfigRequest(account, moduleId = MODULE_ID) {
    if (moduleId !== MODULE_ID && moduleId !== OVERALL_MODULE_ID) throw new TypeError('searchBoostConfigRequest: moduleId is MODULE_ID or OVERALL_MODULE_ID');
    return buildRequest({ site: SITES.qianchuan, method: 'POST', path: PATHS.config, query: accountQuery(account), body: { ModuleId: moduleId } });
}

export function searchBoostConfigFrom(json, what = '搜索抢首屏列配置 getUserConfAndDataSet', moduleId = MODULE_ID) {
    const data = objectField(json, 'data', what);
    const info = objectField(data, 'ModuleInfo', what);
    if (String(info.ModuleId ?? '') !== moduleId) {
        throw mismatch(what, `"ModuleInfo.ModuleId" is ${typeof info.ModuleId === 'string' ? 'another module' : kindOf(info.ModuleId)}, not the module asked for (${moduleId})`);
    }
    const ds = objectField(info, 'DataSetInfo', what);
    if (typeof ds.Identifier !== 'string' || ds.Identifier.trim() === '') throw mismatch(what, `"DataSetInfo.Identifier" is ${kindOf(ds.Identifier)}, not the dataset key`);
    const groups = ds.DataSetGroupInfos;
    if (!Array.isArray(groups)) throw mismatch(what, `"DataSetInfo.DataSetGroupInfos" is ${kindOf(groups)}, not a list`);
    const metrics = new Map();
    let skipped = 0;
    const queue = [...groups];
    while (queue.length) {
        const g = queue.shift();
        if (!isObject(g)) throw mismatch(what, `a group of DataSetGroupInfos is ${kindOf(g)}, not an object`);
        const list = g.MetricOrDimension;
        if (present(list) && !Array.isArray(list)) throw mismatch(what, `"MetricOrDimension" of group ${typeof g.GroupKey === 'string' ? g.GroupKey : '?'} is ${kindOf(list)}, not a list`);
        for (const m of list ?? []) {
            if (!isObject(m)) throw mismatch(what, `an entry of MetricOrDimension is ${kindOf(m)}, not an object`);
            if (typeof m.Name !== 'string' || m.Name === '') throw mismatch(what, `an entry of MetricOrDimension has "Name" ${kindOf(m.Name)}, not text`);
            const item = m.MetricItemInfo;
            if (!isObject(item) || !METRIC_NAME.test(m.Name)) { skipped += 1; continue; }
            if (present(m.NameZh) && typeof m.NameZh !== 'string') throw mismatch(what, `metric ${m.Name}: "NameZh" is ${kindOf(m.NameZh)}, not text`);
            if (present(item.Unit) && !Number.isSafeInteger(item.Unit)) throw mismatch(what, `metric ${m.Name}: "MetricItemInfo.Unit" is ${kindOf(item.Unit)}, not a whole number`);
            const unitCode = item.Unit ?? null;
            metrics.delete(m.Name);
            metrics.set(m.Name, {
                name: m.Name,
                key: camelCase(m.Name),
                label: m.NameZh ?? null,
                unitCode,
                unit: unitCode !== null && Object.hasOwn(UNIT_NAMES, unitCode) ? UNIT_NAMES[unitCode] : null,
                group: typeof g.GroupKey === 'string' ? g.GroupKey : null,
            });
        }
        if (present(g.Groups)) {
            if (!Array.isArray(g.Groups)) throw mismatch(what, `"Groups" of a group is ${kindOf(g.Groups)}, not a list`);
            queue.unshift(...g.Groups);
        }
    }
    if (metrics.size === 0) throw mismatch(what, 'the configuration lists no metric');
    const selects = info.SelectInfos;
    if (present(selects) && !Array.isArray(selects)) throw mismatch(what, `"ModuleInfo.SelectInfos" is ${kindOf(selects)}, not a list`);
    const selected = (selects ?? []).map((s) => (isObject(s) && typeof s.SelectMetricsOrDimension === 'string' ? s.SelectMetricsOrDimension : null)).filter((s) => s !== null);
    return { moduleId, dataSetKey: ds.Identifier, metrics, order: [...metrics.keys()], selected, skipped };
}

export async function readSearchBoostConfig(t, account, moduleId = MODULE_ID) {
    const what = '搜索抢首屏列配置 getUserConfAndDataSet';
    return searchBoostConfigFrom(await readJson(t, SITES.qianchuan, searchBoostConfigRequest(account, moduleId), { what }), what, moduleId);
}

export function resolveSearchBoostMetrics(config, requested, { given = false } = {}) {
    const names = requested === null || requested === undefined ? [...DEFAULT_METRICS] : requested.length === 1 && requested[0] === 'all' ? [...config.order] : [...requested];
    const unknown = names.filter((n) => !config.metrics.has(n));
    if (unknown.length) {
        const words = `${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}`;
        if (given) throw usageError(`--metrics: the tab's column configuration does not list ${words} (nothing was asked for the task list)`, `The metrics it lists: ${config.order.join(', ')}.`);
        throw mismatch('搜索抢首屏列配置 getUserConfAndDataSet', `the configuration no longer lists the default metric${unknown.length > 1 ? 's' : ''} ${words}`);
    }
    if (names.length > MAX_METRICS) throw usageError(`--metrics: at most ${MAX_METRICS} metrics`);
    return names.map((n) => {
        const m = config.metrics.get(n);
        return { name: m.name, key: m.key, label: m.label, unit: m.unit, unitCode: m.unitCode };
    });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 任务列表读取（Scene 3）

export function searchBoostListBody({ aavid, dataSetKey, planId, day, statusFilter = null, spent = null, search = null, metrics, page, pageSize, form = 'vue' }) {
    if (form !== 'vue' && form !== 'react') throw new TypeError('searchBoostListBody: form is vue (全域 detail) or react (乘方 detail)');
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('searchBoostListBody: planId must be a plan id as text');
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new TypeError('searchBoostListBody: day must be YYYY-MM-DD');
    if (typeof dataSetKey !== 'string' || dataSetKey === '') throw new TypeError('searchBoostListBody: dataSetKey must be text');
    if (statusFilter !== null && !Object.values(STATUS_FILTERS).some((s) => s.code === statusFilter)) throw new TypeError('searchBoostListBody: statusFilter is not a value the tab sends');
    if (spent !== null && !Object.hasOwn(SPENT, spent)) throw new TypeError('searchBoostListBody: spent is yes, no or null');
    if (search !== null && (typeof search !== 'string' || search.trim() === '')) throw new TypeError('searchBoostListBody: search must be non-empty text or null');
    if (!Array.isArray(metrics) || metrics.length === 0 || metrics.some((m) => typeof m !== 'string' || !METRIC_NAME.test(m)) || new Set(metrics).size !== metrics.length) {
        throw new TypeError('searchBoostListBody: metrics must be distinct metric names, at least one');
    }
    if (!Number.isSafeInteger(page) || page < 1 || !PAGE_SIZES.includes(pageSize)) {
        throw new TypeError(`searchBoostListBody: page is a whole number of 1 or more, pageSize one of ${PAGE_SIZES.join(', ')}`);
    }
    const adFilter = { MarGoal: MAR_GOAL_LIVE };
    if (statusFilter !== null) adFilter.AdStatusFilterType = statusFilter;
    adFilter.DataTimeRange = { StartTime: `${day} 00:00:00`, EndTime: `${day} 23:59:59` };
    adFilter.AssistTaskFilter = { PrimaryAID: planId, AssistTaskScene: SCENE_SEARCH_BOOST };
    const params = {
        SophonxDataSetKey: dataSetKey,
        AdFilter: adFilter,
        OrderBy: { Type: 2, Field: 'create_time' },
        PageParams: { Page: page, PageSize: pageSize },
        Metrics: [...metrics],
        ListAdsModules: [...LIST_MODULES],
    };
    if (spent !== null) params.HavingFilter = { IsZero: SPENT[spent], Metric: COST_METRIC };
    if (search !== null) params.SearchFilter = { Type: 1, Keyword: search };
    // 乘方详情页（React）实抓形态：不带 _origin_ajax_ 与 body 内 aavid
    return form === 'react' ? { UseNewChain: true, Params: params } : { _origin_ajax_: 1, UseNewChain: true, Params: params, aavid };
}

export function searchBoostPage(json, what) {
    const data = objectField(json, 'data', what);
    const ads = rowsField(data, 'adInfos', what, { id: 'id' });
    const pagination = data.pagination;
    if (present(pagination) && !isObject(pagination)) throw mismatch(what, `"pagination" is ${kindOf(pagination)}, not an object`);
    let total = null;
    if (isObject(pagination) && present(pagination.totalNum)) {
        total = reportedTotal(pagination.totalNum);
        if (total === null) throw mismatch(what, `"pagination.totalNum" is ${kindOf(pagination.totalNum)}, not a row count`);
    }
    const maps = {};
    for (const key of ['adStatsMap', 'suggestedRoi2GoalMap']) {
        const v = data[key];
        if (present(v) && !isObject(v)) throw mismatch(what, `"${key}" is ${kindOf(v)}, not an object`);
        maps[key] = isObject(v) ? v : null;
    }
    const rows = ads.map((ad, i) => {
        if (!isObject(ad)) throw mismatch(what, `row ${i} is ${kindOf(ad)}, not an object`);
        if (typeof ad.id !== 'string' || !ID.test(ad.id)) throw mismatch(what, `row ${i}: "id" is ${kindOf(ad.id)}, not a string of digits`);
        const entryOf = (map) => (map !== null && Object.hasOwn(map, ad.id) ? map[ad.id] : undefined);
        return { ad, index: i, stats: entryOf(maps.adStatsMap), suggestedRoi2Goal: entryOf(maps.suggestedRoi2GoalMap) };
    });
    const moduleErrors = isObject(data.moduleErrors) && Object.keys(data.moduleErrors).length ? data.moduleErrors : null;
    return { rows, total, moduleErrors };
}

/** 读取指定全域推直播间计划下的搜索抢首屏任务列表（分页完整读完）。 */
export async function readSearchBoostTasks(t, account, {
    planId, day, status = null, spent = null, search = null, metrics = null, metricsGiven = false,
    pageSize = DEFAULT_PAGE_SIZE, limit = null, maxPages = 10, raw = false,
    config = null, plan = null, strictNumbers = false, allowOverall = false, [LIST_OUTPUT]: output = null,
} = {}) {
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('readSearchBoostTasks: planId must be a plan id as text');
    if (status !== null && !Object.hasOwn(STATUS_FILTERS, status)) throw new TypeError('readSearchBoostTasks: status is a key of STATUS_FILTERS or null');
    const site = SITES.qianchuan;
    const state = plan ?? await readSearchBoostPlan(t, account, planId, { allowOverall });
    if (plan !== null && searchBoostPlanProblem(plan, { allowOverall }) !== null) throw new TypeError('readSearchBoostTasks: the plan given is not a 推直播间 plan this reader takes');
    const moduleId = state.adlabScene === 1 ? OVERALL_MODULE_ID : MODULE_ID;
    const conf = config ?? await readSearchBoostConfig(t, account, moduleId);
    if (conf.moduleId !== undefined && conf.moduleId !== moduleId) throw new TypeError('readSearchBoostTasks: the config given is not the one of this plan\'s scene');
    const asked = resolveSearchBoostMetrics(conf, metrics, { given: metricsGiven });
    const names = asked.map((m) => m.name);
    const notes = [];
    let reported = false;
    const name = `计划 ${planId} 的搜索抢首屏任务 ${day}`;
    const byId = new Map();
    const list = await readList({
        name, pageSize, limit, maxPages, firstPage: 1, confirmEnd: true,
        ...(output ? { [LIST_OUTPUT]: output } : {}),
        readPage: async (page, size) => {
            const what = `${name} page ${page}`;
            const request = buildRequest({
                site, method: 'POST', path: PATHS.listRequired, query: accountQuery(account),
                body: searchBoostListBody({
                    aavid: account.aavid, dataSetKey: conf.dataSetKey, planId, day,
                    statusFilter: status === null ? null : STATUS_FILTERS[status].code,
                    spent, search, metrics: names, page, pageSize: size, form: moduleId === OVERALL_MODULE_ID ? 'react' : 'vue',
                }),
            });
            const answer = searchBoostPage(await readJson(t, site, request, { what }), what);
            if (answer.rows.some((entry) => entry.ad.id === planId)) {
                throw mismatch(what, `the answer lists the plan ${planId} itself among its 搜索抢首屏 tasks: the platform did not apply AssistTaskFilter { PrimaryAID, AssistTaskScene: 3 }`);
            }
            if (answer.total !== null) reported = true;
            if (answer.moduleErrors) notes.push(`page ${page}: the answer's moduleErrors names ${Object.keys(answer.moduleErrors).slice(0, 10).join(', ')}`);
            for (const entry of answer.rows) {
                const row = searchBoostRow(entry, asked, what, { strictNumbers });
                byId.set(entry.ad.id, { row, raw: rawSearchBoostRow(entry) });
            }
            return { list: answer.rows, total: answer.total };
        },
        rowKey: (entry) => entry.ad.id,
        project: (entry) => (raw ? byId.get(entry.ad.id).raw : byId.get(entry.ad.id).row),
    });
    if (!reported && list.returned > 0) notes.push('the answer carried no pagination.totalNum: the listing ends on a page with fewer rows than the page size, and "complete" rests on that alone');
    if (list.totalExceeded) notes.push(`the answer's own total (${list.totalExceeded.reported}) is below the rows it gave (${list.totalExceeded.returned}): 千川 totals lag behind a write, so the listing is kept and called not complete`);
    const entries = [...byId.values()];
    const unrecognised = entries.filter((e) => !e.row.recognised).map((e) => e.row.id);
    if (unrecognised.length) {
        notes.push(`NOT A 搜索抢首屏 TASK AS THE TAB KNOWS ONE: ${unrecognised.length} row${unrecognised.length > 1 ? 's' : ''} (${unrecognised.slice(0, 5).join(', ')}${unrecognised.length > 5 ? ' …' : ''}) `
            + 'did not match Scene 3 task expectations; listed with recognised false and never written');
    }
    const withoutStats = entries.filter((e) => e.row.statsSent === false).length;
    if (withoutStats) notes.push(`${withoutStats} task${withoutStats > 1 ? 's have' : ' has'} no entry in adStatsMap: ${withoutStats > 1 ? 'their' : 'its'} numbers are UNKNOWN (known false), not zero`);
    const cellsMissing = entries.filter((e) => e.row.statsSent !== false && Array.isArray(e.row.metricsUnknown)).length;
    if (cellsMissing) notes.push(`${cellsMissing} task${cellsMissing > 1 ? 's lack' : ' lacks'} a cell for some asked metric (metricsUnknown): absent is unknown, not zero`);
    const incompleteBecause = [
        ...(list.complete ? [] : ['the listing was not read to its end, or its rows and its total disagree']),
        ...(unrecognised.length ? [`${unrecognised.length} row(s) are not recognised as 搜索抢首屏 tasks`] : []),
    ];
    return {
        plan: planFacts(state),
        config: conf,
        metrics: asked,
        request: { status: status === null ? null : { name: status, code: STATUS_FILTERS[status].code }, spent, search, day },
        total: list.total,
        totalReported: reported,
        returned: list.returned,
        complete: list.complete && unrecognised.length === 0,
        readToEnd: list.complete,
        pages: list.pages,
        ...(incompleteBecause.length ? { incompleteBecause } : {}),
        ...(unrecognised.length ? { unrecognised } : {}),
        tasksWithoutStats: withoutStats,
        ...(list.duplicateIds ? { duplicateIds: list.duplicateIds } : {}),
        ...(list.totalExceeded ? { totalExceeded: list.totalExceeded } : {}),
        rows: list.rows,
        byId,
        notes,
    };
}

export const findSearchBoostTask = (listing, taskId) => listing.byId.get(taskId) ?? null;

export function notListedReason(taskId, planId, listing) {
    const again = 'read qianchuan search-boost-tasks --id <the plan> --status all-including-deleted again shortly';
    if (listing.readToEnd) {
        return `task ${taskId} is not in plan ${planId}'s 搜索抢首屏 task list as read now (every status, deleted included): another plan's task, or not listed yet; nothing was sent — ${again}`;
    }
    return `task ${taskId} is not in the rows read of plan ${planId}'s 搜索抢首屏 task list, and the listing is incomplete (${listing.returned} rows; `
        + `${(listing.incompleteBecause ?? ['not read to its end']).join('; ')}): nothing was sent — ${again}`;
}

export function unrecognisedReason(taskId, row) {
    if (row.recognised) return null;
    return `the row of ${taskId} is not recognised as a 搜索抢首屏 task (${row.notRecognisedBecause}): this tool does not write it; nothing was sent`;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 搜索抢首屏创建前只读检查（预算共享额度 & 准入）

/**
 * 读取搜索抢首屏当日可用调控预算（与素材追投-控成本 Scene 2 共用每日总预算，如 2400 元）：
 * GET /ad/api/pmc/v1/uni-promotion/ad/get-assist-task-total-budget?PrimaryAID=<plan>&AssistTaskScene=3&MarGoal=2&SmartBidType=0。
 */
export async function readSearchBoostBudgetLimit(t, account, planId) {
    const site = SITES.qianchuan;
    const what = '搜索抢首屏 可用预算 get-assist-task-total-budget';
    const json = await readJson(t, site, accountGet(site, account, PATHS.budgetLimit, {
        PrimaryAID: planId,
        AssistTaskScene: String(SCENE_SEARCH_BOOST),
        MarGoal: String(MAR_GOAL_LIVE),
        SmartBidType: String(SMART_BID.custom),
    }), { what });
    const data = objectField(json, 'data', what);
    const current = unitsText(data.currentBudget);
    const upper = unitsText(data.budgetUpperLimit);
    if (current === null) throw mismatch(what, `"currentBudget" is ${kindOf(data.currentBudget)}, not an amount`);
    if (upper === null) throw mismatch(what, `"budgetUpperLimit" is ${kindOf(data.budgetUpperLimit)}, not an amount`);
    const diff = BigInt(upper) - BigInt(current);
    const detailsRaw = data.assistTaskTotalBudgeDetails;
    const details = Array.isArray(detailsRaw) ? detailsRaw.filter(isObject).map((d) => ({
        scene: Number.isSafeInteger(d.scene) ? d.scene : null,
        currentBudgetYuan: unitsText(d.currentBudget) === null ? null : unitsYuan(unitsText(d.currentBudget)),
        currentCostYuan: unitsText(d.currentCost) === null ? null : unitsYuan(unitsText(d.currentCost)),
        deleteCostYuan: unitsText(d.deleteCost) === null ? null : unitsYuan(unitsText(d.deleteCost)),
    })) : null;
    return { currentUnits: current, upperUnits: upper, remainUnits: (diff > 0n ? diff : 0n).toString(), details };
}

/** 校验搜索抢首屏日预算是否超出与追投（Scene 2）共用的当日剩余额度。 */
export function searchBoostBudgetLimitProblem(budget, limit) {
    const remain = BigInt(limit.remainUnits);
    if (remain === 0n) {
        return `the platform reports no 搜索抢首屏 budget left to add (budgetUpperLimit ${unitsYuan(limit.upperUnits)} yuan, in use ${unitsYuan(limit.currentUnits)} yuan; shares daily quota with 素材追投-控成本 Scene 2; `
            + 'the page: 设置的调控预算超过当前可用预算，请调低预算，或修改已有任务的预算/删除不需要的调控任务)';
    }
    if (BigInt(budget.unitsText) > remain) {
        return `the daily budget ${budget.text} yuan is above what may still be added, ${unitsYuan(limit.remainUnits)} yuan `
            + `(搜索抢首屏与素材追投-控成本共用每日总预算 ${unitsYuan(limit.upperUnits)} 元; the page: 不得超过当前可用预算，请重新填写)`;
    }
    return null;
}

/** 读取搜索抢首屏准入检查（GET /ad/api/pmc/v1/uni-promotion/ad/check-grab-first-screen-limit）。 */
export async function readGrabFirstScreenLimit(t, account) {
    const site = SITES.qianchuan;
    const what = '搜索抢首屏 准入检查 check-grab-first-screen-limit';
    const json = await readJson(t, site, accountGet(site, account, PATHS.grabLimit, {}), { what });
    const data = objectField(json, 'data', what);
    if (present(data.canUse) && typeof data.canUse !== 'boolean') {
        throw mismatch(what, `"canUse" is ${kindOf(data.canUse)}, not true/false`);
    }
    return { canUse: data.canUse ?? null };
}

/** 帮助文本中统一的可用性四级说明。 */
export const SEARCH_BOOST_AVAILABILITY_HELP = `
Availability (four levels): (1) registered and previewable; (2) verified OFFLINE against a fake platform matching the real 2026-12-03 wire captures and page code;
(3) real write execution by this command: NOT authorized; (4) really executed via this command: NO.
`;
