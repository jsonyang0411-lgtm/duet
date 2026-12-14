// 千川「搜索抢首屏」离线测试共用假平台与夹具（不是测试文件：文件名不含 ".test."）。
// 所有 ID、名称、数字均为编造数据；应答结构严格对齐 2026-12-03 线上只读抓包及操作证据（95/470/490）。

import assert from 'node:assert/strict';
import { DETAIL_PATH, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

export { AAVID, GFVERSION, OTHER_SHOP, SHOP, DETAIL_PATH, lostConnection, raw, seenOf };

export const CONFIG_PATH = '/ad/api/data/v1/common/getUserConfAndDataSet';
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const OPTIONAL_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';
export const CREATE_PATH = '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task';
export const ROI_PATH = '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi';
export const OP_PATH = '/ad/api/pmc/v1/batch_update_operation';
export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
export const BUDGET_LIMIT_PATH = '/ad/api/pmc/v1/uni-promotion/ad/get-assist-task-total-budget';
export const GRAB_LIMIT_PATH = '/ad/api/pmc/v1/uni-promotion/ad/check-grab-first-screen-limit';
export const CHECK_TEXT_PATH = '/ad/api/creation/v1/material/check-text';
export const NAME_EXISTS_PATH = '/ad/api/creation/v1/ad/isOrderNameExist';

export const WRITE_PATHS = [CREATE_PATH, ROI_PATH, OP_PATH];
export const MODULE = '7419092534330130459';
export const DATASET = 'live_roi2_grab_first_screen_list';

/** 全部为编造测试 ID。 */
export const LIVE = '1000000000000000401';
export const PRODUCT = '1000000000000000402';
export const OVERALL = '1000000000000000403';
export const LIVE_NOBID = '1000000000000000404';
export const T1 = '1800000000000000501';
export const T2 = '1800000000000000502';
export const T3 = '1800000000000000503';
export const CREATED = '1800000000000000599';
export const OTHER_TASK = '1800000000000000588';

const group = (key, zh, rows) => ({
    GroupKey: key,
    GroupNameZh: zh,
    MetricOrDimension: rows.map(([name, nameZh, unit]) => ({
        Sortable: true,
        AsDefault: true,
        Name: name,
        NameZh: nameZh,
        MetricItemInfo: { Format: 2, Unit: unit },
        Type: 1,
        Source: 1,
    })),
});

/** 对齐 2026-12-03 线上抓到的模块 7419092534330130459 列配置结构（编造子集覆盖全部默认与净成交指标）。 */
export const capturedSearchBoostConfig = () => ({
    data: {
        ModuleInfo: {
            ModuleId: MODULE,
            DataSetInfo: {
                Identifier: DATASET,
                Name: '直播ROI2-计划详情-搜索抢首屏',
                DataSetGroupInfos: [
                    group('basic_effect', '基础效果', [
                        ['show_cnt_for_roi2_assist', '调控展示次数', 0],
                        ['click_cnt_for_roi2_assist', '调控点击次数', 0],
                        ['ctr_for_roi2_assist', '调控点击率', 10],
                        ['convert_rate_for_roi2_assist', '调控转化率', 10],
                        ['stat_cost_for_roi2_assist', '调控消耗', 3],
                        ['total_pay_order_count_for_roi2_assist', '调控成交订单数', 0],
                        ['total_pay_order_gmv_include_coupon_for_roi2_assist', '调控成交金额', 3],
                        ['total_prepay_and_pay_order_roi2_assist', '调控支付ROI', 0],
                        ['total_cost_per_pay_order_for_roi2_assist', '调控成交订单成本', 3],
                        ['total_pay_order_gmv_for_roi2_assist', '调控用户实际支付金额', 3],
                        ['total_pay_order_coupon_amount_for_roi2_assist', '调控成交智能优惠券金额', 3],
                    ]),
                    group('pure_roi_sub', '净成交效果', [
                        ['total_order_settle_amount_for_roi2_1h_assist', '调控净成交金额', 3],
                        ['total_prepay_and_pay_settle_roi2_1h_assist', '调控净成交ROI', 0],
                        ['total_order_settle_count_for_roi2_1h_assist', '调控净成交订单数', 0],
                        ['total_refund_order_gmv_for_roi2_1h_rate_assist', '调控1小时内退款率', 10],
                    ]),
                ],
            },
            SelectInfos: [
                'show_cnt_for_roi2_assist',
                'click_cnt_for_roi2_assist',
                'ctr_for_roi2_assist',
                'convert_rate_for_roi2_assist',
                'stat_cost_for_roi2_assist',
                'total_pay_order_count_for_roi2_assist',
                'total_pay_order_gmv_include_coupon_for_roi2_assist',
                'total_prepay_and_pay_order_roi2_assist',
                'total_cost_per_pay_order_for_roi2_assist',
                'total_order_settle_amount_for_roi2_1h_assist',
                'total_prepay_and_pay_settle_roi2_1h_assist',
            ].map((name) => ({ SelectMetricsOrDimension: name, SelectType: 1 })),
        },
    },
    status_code: 0,
    message: 'success',
});

export const CONFIG_NAMES = capturedSearchBoostConfig().data.ModuleInfo.DataSetInfo.DataSetGroupInfos.flatMap((g) => g.MetricOrDimension.map((m) => m.Name));

const allowed = () => ({ visible: true, editable: true, reason: '' });
export const runningSearchOps = () => ({ statistics: allowed(), pause: allowed(), delete: allowed() });
export const pausedSearchOps = () => ({ statistics: allowed(), start: allowed(), delete: allowed() });

/** 构造一条搜索抢首屏任务行（对齐 2026-12-03 线上抓到的真实形状）。 */
export const searchTask = (over = {}) => ({
    id: T1,
    name: '测试搜索抢首屏A',
    marGoal: 2,
    smartBidType: 0,
    budget: '20000000',
    ecpRoi2Goal: 5.8,
    externalAction: 169,
    externalActionName: '直播间支付',
    deepExternalAction: 576,
    deepExternalActionName: '净成交ROI',
    deepBidType: 1,
    adDeliveryType: 0,
    adDeliveryName: '调控中',
    adOptType: 0,
    startTime: '1796227200',
    endTime: '2111846400',
    createTime: '1796284513',
    modifyTime: '1796290000',
    compensateStatusInfo: { success: true, compensateStatus: 2, reason: '成本保障生效中' },
    operation: {
        editOperation: { editable: true, code: 0, msg: '' },
        roi2GoalOperation: { editable: true, msg: '' },
    },
    assistTaskInfoMap: {
        3: { operation: runningSearchOps() },
    },
    ...over,
});

export const pausedSearchTask = (over = {}) => searchTask({
    id: T2,
    name: '测试搜索抢首屏B',
    ecpRoi2Goal: 4.8,
    adDeliveryType: 5,
    adDeliveryName: '已暂停',
    adOptType: 1,
    createTime: '1796280000',
    assistTaskInfoMap: { 3: { operation: pausedSearchOps() } },
    ...over,
});

export const endedSearchTask = (over = {}) => searchTask({
    id: T3,
    name: '测试搜索抢首屏C',
    adDeliveryType: 51,
    adDeliveryName: '已终止',
    adOptType: 1,
    createTime: '1796270000',
    assistTaskInfoMap: { 3: { operation: { statistics: allowed(), delete: allowed() } } },
    ...over,
});

export const DEFAULT_FIGURES = Object.freeze({
    stat_cost_for_roi2_assist: [16.5, '16.50', 1],
    total_pay_order_count_for_roi2_assist: [2, '2', 1],
    total_pay_order_gmv_include_coupon_for_roi2_assist: [520, '520.00', 1],
    total_prepay_and_pay_order_roi2_assist: [31.52, '31.52', 1],
    total_cost_per_pay_order_for_roi2_assist: [8.25, '8.25', 1],
    total_order_settle_amount_for_roi2_1h_assist: [420, '420.00', 1],
    total_prepay_and_pay_settle_roi2_1h_assist: [25.45, '25.45', 1],
    show_cnt_for_roi2_assist: [120, '120', 1],
    click_cnt_for_roi2_assist: [12, '12', 1],
    ctr_for_roi2_assist: [10, '10.00%', 1],
    convert_rate_for_roi2_assist: [16.67, '16.67%', 1],
    total_pay_order_gmv_for_roi2_assist: [500, '500.00', 1],
    total_pay_order_coupon_amount_for_roi2_assist: [20, '20.00', 1],
    total_order_settle_count_for_roi2_1h_assist: [1, '1', 1],
    total_refund_order_gmv_for_roi2_1h_rate_assist: [19.23, '19.23%', 1],
});

export const camelOf = (name) => name.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()).replace(/(\d)([a-z])/g, (_, d, c) => `${d}${c.toUpperCase()}`);

export function freshSearchBoost(over = {}) {
    return {
        plans: {
            [LIVE]: plan({ name: '测试直播主计划', marGoal: 2, smartBidType: 0, budget: '3000000000', adlabScene: 0 }),
            [PRODUCT]: plan({ name: '测试商品计划', marGoal: 1, smartBidType: 0, adlabScene: 0 }),
            [OVERALL]: plan({ name: '测试乘方直播计划', marGoal: 2, smartBidType: 0, adlabScene: 1 }),
            [LIVE_NOBID]: plan({ name: '测试放量直播计划', marGoal: 2, smartBidType: 7, adlabScene: 0 }),
        },
        tasks: { [LIVE]: [searchTask(), pausedSearchTask(), endedSearchTask()] },
        figures: {},
        rowCreate: { visible: true, editable: true, reason: '' },
        rowShowStatus: 0,
        rowOptionalMode: 'ok',
        rowFound: true,
        rowBudget: '3000000000',
        whitelist: { assist_pure_roi_allcut: true, live_grab_first_screen: true },
        grabLimit: { canUse: true },
        budgetLimit: { currentBudget: '60000000', budgetUpperLimit: '240000000' },
        dangerWords: [],
        nameExists: false,
        totalMode: 'string',
        configMode: 'ok',
        listMode: 'ok',
        write: 'ok',
        createReturnsId: true,
        createTaskId: CREATED,
        roiAsync: false,
        lagReads: 0,
        reads: [],
        configs: [],
        lists: [],
        bodies: [],
        sinceWrite: null,
        ...over,
    };
}

const keeps = (filter, code) => {
    if (filter === undefined) return code !== 4;
    if (filter === 30) return true;
    if (filter === 28) return [0, 2, 3, 45, 111, 44, 8, 21].includes(code);
    if (filter === 1) return code === 4;
    if (filter === 4) return code === 5;
    return false;
};

const okBody = (data = {}) => ({ status_code: 0, message: 'success', data });

const locate = (state, taskId) => {
    for (const [pid, list] of Object.entries(state.tasks)) {
        const i = list.findIndex((tk) => tk.id === taskId);
        if (i >= 0) return { pid, i };
    }
    return null;
};

export function searchBoostPlatform(state) {
    const preface = (body) => {
        state.bodies.push(body);
        if (state.write === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (state.write === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        if (state.write === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        return null;
    };
    const finishOp = (ids, apply, extra = {}) => {
        if (state.write !== 'ignored' && state.write !== 'flagfalse') {
            for (const id of ids) {
                const at = locate(state, id);
                if (at !== null) apply(state.tasks[at.pid][at.i]);
            }
            state.sinceWrite = 0;
        }
        if (state.write === 'lost') throw lostConnection();
        if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
        return okBody({
            ...extra,
            results: ids.map((id) => (state.write === 'flagfalse'
                ? { flag: false, object: { objectId: id, type: 1 }, error: { errorMessage: '当前任务状态不允许修改' } }
                : { flag: true, object: { objectId: state.write === 'stranger' ? OTHER_TASK : id, type: 1 } })),
        });
    };

    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            state.reads.push(id);
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const out = detailOf(id, state.plans[id]);
            if (state.plans[id].adlabScene !== undefined) out.data.adDetailInfo.adlabScene = state.plans[id].adlabScene;
            return out;
        }
        if (p === WHITELIST_PATH) {
            return okBody({ hitProductNobidAllowList: true, ...state.whitelist });
        }
        if (p === GRAB_LIMIT_PATH) {
            return okBody(state.grabLimit);
        }
        if (p === BUDGET_LIMIT_PATH) {
            return okBody({
                currentBudget: state.budgetLimit.currentBudget,
                budgetUpperLimit: state.budgetLimit.budgetUpperLimit,
                assistTaskTotalBudgeDetails: [
                    { unfinishBudget: '0', deleteCost: '50000000', currentBudget: '0', currentCost: '50000000', scene: 2 },
                    { unfinishBudget: '0', deleteCost: '10000000', currentBudget: '0', currentCost: '10000000', scene: 3 },
                ],
            });
        }
        if (p === CHECK_TEXT_PATH) {
            return okBody({ dangerWords: state.dangerWords });
        }
        if (p === NAME_EXISTS_PATH) {
            return okBody({ isExisted: state.nameExists });
        }
        if (p === CONFIG_PATH) {
            state.configs.push(body);
            if (typeof state.configMode === 'function') return state.configMode(body);
            if (state.configMode === 'error') return { status_code: 40002, message: '配置读取失败' };
            const conf = capturedSearchBoostConfig();
            if (state.configMode === 'garbled') conf.data.ModuleInfo.DataSetInfo.DataSetGroupInfos = {};
            if (state.configMode === 'other') conf.data.ModuleInfo.ModuleId = '7396885770868359178';
            if (state.configMutate) state.configMutate(conf);
            return conf;
        }
        if (p === OPTIONAL_PATH) {
            if (state.rowOptionalMode === 'error') return { status_code: 40002, message: '会话缓存失效' };
            if (state.rowOptionalMode === 'empty') return okBody({ adInfos: [] });
            const entry = state.rowEntryOverride !== undefined ? state.rowEntryOverride : {
                showStatus: state.rowShowStatus,
                reason: state.rowReason ?? '',
                operation: state.rowCreate === null ? {} : { create: state.rowCreate },
            };
            const map = state.rowNoMap ? undefined : state.rowNoScene3 ? { 2: { showStatus: 0 } } : { 3: entry };
            return okBody({
                adInfos: [{
                    id: LIVE,
                    budget: state.rowBudget,
                    marGoal: 2,
                    smartBidType: 0,
                    ...(map === undefined ? {} : { assistTaskInfoMap: map }),
                }],
                adRoomInfoMap: { [LIVE]: [{ id: '3000000000000001' }] },
            });
        }
        if (p === LIST_PATH) {
            // 区分主计划表搜索（扁平体，readHeatRow 发来）与调控搜索抢首屏任务列表（UseNewChain 嵌套体）
            if (!body.UseNewChain) {
                if (!state.rowFound) return okBody({ adInfos: [], adRoomInfoMap: {}, pagination: { totalNum: '0' } });
                return okBody({
                    adInfos: [{
                        id: LIVE, name: '测试直播主计划', marGoal: 2, smartBidType: 0, budget: state.rowBudget, budgetMode: 0,
                        adDeliveryType: 0, adDeliveryName: '投放中', adOptType: 0, ecpRoi2Goal: 15.5,
                        startTime: '1796140800', endTime: '2111760000', createTime: '1796179720', modifyTime: '1796284113',
                        externalAction: 169, deepExternalAction: 576, deepBidType: 1, adlabScene: 0,
                        operation: { optStatusOperation: { editable: true, msg: '' } },
                    }],
                    adRoomInfoMap: { [LIVE]: [{ id: '3000000000000001' }] },
                    sessionId: state.rowNoSession ? '' : 'session-mock-001',
                    pagination: { totalNum: '1' },
                });
            }
            state.lists.push(body);
            state.listHook?.(state.lists.length, state);
            if (state.sinceWrite !== null) state.sinceWrite += 1;
            const params = body.Params;
            const f = params.AdFilter;
            const all = state.tasks[f.AssistTaskFilter.PrimaryAID] ?? [];
            const lagging = state.sinceWrite !== null && state.sinceWrite <= state.lagReads && state.before;
            const source = lagging ? state.before : all;
            const cost = (tk) => (state.figures[tk.id] ?? DEFAULT_FIGURES).stat_cost_for_roi2_assist?.[0] ?? 0;
            const keyword = params.SearchFilter?.Keyword ?? null;
            const rows = source
                .filter((tk) => keeps(f.AdStatusFilterType, tk.adDeliveryType))
                .filter((tk) => params.HavingFilter === undefined || (params.HavingFilter.IsZero ? cost(tk) === 0 : cost(tk) > 0))
                .filter((tk) => keyword === null || tk.id === keyword || String(tk.name ?? '').includes(keyword));
            const { Page, PageSize } = params.PageParams;
            const page = rows.slice((Page - 1) * PageSize, Page * PageSize).map((tk) => structuredClone(tk));
            if (typeof state.listMode === 'function') return state.listMode(body, page, rows);
            const keyOf = state.statsKeys ?? camelOf;
            const adStatsMap = Object.fromEntries(page.filter((tk) => !(state.noStats ?? []).includes(tk.id)).map((tk) => {
                const figures = state.figures[tk.id] ?? DEFAULT_FIGURES;
                const metrics = Object.fromEntries(params.Metrics.filter((m) => Object.hasOwn(figures, m)).map((m) => [keyOf(m), {
                    value: figures[m][0], valueStr: figures[m][1], ...(figures[m].length > 2 ? { controlType: figures[m][2] } : {}),
                }]));
                return [tk.id, { metrics }];
            }));
            const total = { number: rows.length, string: String(rows.length), over: Math.max(0, page.length - 1), more: rows.length + 1 }[state.totalMode];
            const pagination = state.totalMode === 'none' ? undefined : { page: Page, pageSize: PageSize, ...(total === undefined ? {} : { totalNum: total }) };
            return okBody({
                adInfos: page,
                adStatsMap,
                suggestedRoi2GoalMap: {},
                moduleErrors: {},
                ...(pagination ? { pagination } : {}),
            });
        }
        if (p === CREATE_PATH) {
            const early = preface(body);
            if (early) return early;
            state.before = structuredClone(state.tasks[body.PrimaryAID] ?? []);
            if (state.write !== 'ignored') {
                const newTask = searchTask({
                    id: state.createTaskId,
                    name: body.Name,
                    budget: String(state.wrongReadBackBudget ?? body.Budget),
                    ecpRoi2Goal: state.wrongReadBackRoi ?? body.EcpRoi2Goal,
                    externalAction: body.ExternalAction,
                    deepExternalAction: body.DeepExternalAction,
                    adDeliveryType: 0,
                    adDeliveryName: '调控中',
                    adOptType: 0,
                });
                state.tasks[body.PrimaryAID] = [newTask, ...(state.tasks[body.PrimaryAID] ?? [])];
                state.sinceWrite = 0;
            }
            if (state.write === 'lost') throw lostConnection();
            if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            return okBody(state.createReturnsId ? { id: state.createTaskId } : {});
        }
        if (p === ROI_PATH) {
            const early = preface(body);
            if (early) return early;
            const ids = body.UpdateRoi2Infos.map((x) => x.ID);
            state.before = structuredClone(state.tasks[LIVE]);
            const values = new Map(body.UpdateRoi2Infos.map((x) => [x.ID, x.Value]));
            return finishOp(ids, (tk) => {
                tk.ecpRoi2Goal = values.get(tk.id);
                tk.modifyTime = '1796299999';
                if (state.sideEffect) tk.budget = '45000000';
            }, { isAsync: state.roiAsync, taskId: '0' });
        }
        if (p === OP_PATH) {
            const early = preface(body);
            if (early) return early;
            const ids = body.objects.map((o) => o.objectID);
            const opt = body.optType;
            state.before = structuredClone(state.tasks[LIVE]);
            const flip = (off) => (tk) => {
                tk.adDeliveryType = off ? (state.pausedCode ?? 5) : (state.resumedCode ?? 0);
                tk.adDeliveryName = off ? '已暂停' : '调控中';
                if (Object.hasOwn(tk, 'adOptType')) tk.adOptType = off ? 1 : 0;
                if (tk.assistTaskInfoMap?.[3]?.operation) {
                    tk.assistTaskInfoMap = { 3: { operation: off ? pausedSearchOps() : runningSearchOps() } };
                }
            };
            return finishOp(ids, flip(opt === 2));
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

export function makeSearchBoostGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, now } = {}) {
        const factory = pageFactory(searchBoostPlatform(state), context === undefined ? {} : { context });
        const w = watch(factory);
        const r = await runCommand(argv, w.wrap(module), name, factory, { env, ...(now === undefined ? {} : { now }) });
        assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const sentTo = (r, path) => r.factory.sent.filter((s) => s.path === path);
export const writesOf = (r) => r.factory.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const item = (r, id = T1) => r.json().items.find((it) => it.targetId === id);
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
export const get = (p) => `GET ${p}`;
export const post = (p) => `POST ${p}`;
export const IDENTITY = get('/ad/api/v1/account/user/info');
export const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

/** 帮助文字里出现的每个 --选项 都必须是本命令 options 的键（others：帮助里引用的别的命令的选项，以及全局的 --help）。 */
export function assertHelpOptionsExist(module, others = []) {
    const known = new Set([...Object.keys(module.options), 'help', ...others]);
    const named = [...new Set(module.help.match(/--[a-z][a-z-]*/g) ?? [])].map((x) => x.slice(2));
    assert.deepEqual(named.filter((x) => !known.has(x)), [], 'the help names only options the command takes');
}
