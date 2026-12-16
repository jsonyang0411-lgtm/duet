// Shared by the 千川 素材追投 tests (heat-tasks, heat-stop, heat-bid; not a test file: no ".test." in the name). A fake 千川 platform behind the REAL page transport (qianchuan-write-helpers.mjs):
// it answers only in shapes the plan detail's 「调控」 tab reads (uni-pmc as served 2026-11-25: data.adInfos / data.pagination.totalNum / data.adStatsMap[<id>].metrics.<camelCase>.valueStr /
// data.assistTaskMaterialInfoMap; the writes' status_code + data.results[{ flag, object: { objectId }, error: { errorMessage } }]) and, for the column configuration, in the CAPTURED shape of
// 2026-11-25 (evidence notes E: the module, the dataset key, the 34 metric names with their labels and units, the user's 16 selected columns — names of columns, no business data). Nothing of
// the task list was ever seen on the wire: it is the page's reading, not a recording. Every id, name and number below is made up.
import assert from 'node:assert/strict';
import { DETAIL_PATH, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

export { AAVID, GFVERSION, OTHER_SHOP, SHOP, DETAIL_PATH, lostConnection, raw, seenOf };

export const CONFIG_PATH = '/ad/api/data/v1/common/getUserConfAndDataSet';
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const OP_PATH = '/ad/api/pmc/v1/batch_update_operation';
export const BID_PATH = '/ad/api/promotion/v1/batch_update_bid';
export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
export const UPDATE_PATH = '/ad/api/pmc/v1/uni-promotion/ad/update-uni-prom-assist-task';
export const WRITE_PATHS = [OP_PATH, BID_PATH, UPDATE_PATH];
export const MODULE = '7396885770868359178';
export const DATASET = 'site_promotion_live_combine_heat';

/** The plans: LIVE a 全域 推直播间 plan, PRODUCT a 推商品 plan, OVERALL a 乘方 推直播间 plan. */
export const LIVE = '1000000000000000201';
export const PRODUCT = '1000000000000000202';
export const OVERALL = '1000000000000000203';
/** Tasks of LIVE (ad ids): T1 a running 控成本 直播间成交 task, T2 a running 控成本 支付ROI task, T3 a 放量 task, T4 an ended 控成本 task. */
export const T1 = '1800000000000000301';
export const T2 = '1800000000000000302';
export const T3 = '1800000000000000303';
export const T4 = '1800000000000000304';
export const OTHER_TASK = '1800000000000000399';

const group = (key, zh, rows) => ({
    GroupKey: key, GroupNameZh: zh,
    MetricOrDimension: rows.map(([name, nameZh, asDefault, format, unit, display, download]) => ({
        Sortable: true, AsDefault: asDefault, ...(download === null ? {} : { SupportDownload: download }), Name: name, NameZh: nameZh, DownloadName: '',
        MetricItemInfo: { Format: format, Unit: unit, SourceDisplayType: display, Expression: '' }, Permission: { OnlyLoginVisible: false }, Type: 1, Source: 1, Tags: [],
    })),
});

/** The captured configuration answer of module 7396885770868359178 (evidence notes E), entry for entry: Name, NameZh, AsDefault, Format, Unit, SourceDisplayType, SupportDownload. */
export const capturedConfig = () => ({
    data: {
        ModuleInfo: {
            ModuleId: MODULE,
            DataSetInfo: {
                Identifier: DATASET, Name: '直播ROI2-计划详情-调控Tab', App: 'ecp', Env: 'prod',
                DataSetExtraInfo: {
                    DownloadConf: { FileNameExpr: '', SheetsConf: '' },
                    Scenarios: [
                        { Key: "any(heatSupportBid,{# == '0'})", Name: ['pay_convert_cost_for_roi2_assist', 'pay_convert_cnt_for_roi2_assist'] },
                        { Key: "AnyIn(pure_roi_sub, ['1'])", Name: [], GroupName: ['pure_roi_sub'] },
                    ],
                },
                DataSetGroupInfos: [
                    group('basicEffect', '基础效果', [
                        ['show_cnt_for_roi2_assist', '调控展示次数', true, 1, 0, '无', true],
                        ['click_cnt_for_roi2_assist', '调控点击次数', true, 1, 0, '无', true],
                        ['ctr_for_roi2_assist', '调控点击率', true, 2, 10, '无', true],
                        ['convert_rate_for_roi2_assist', '调控转化率', true, 2, 10, '无', true],
                        ['stat_cost_for_roi2_assist', '调控消耗', true, 2, 3, '无', true],
                        ['total_pay_order_count_for_roi2_assist', '调控成交订单数', true, 1, 0, '无', true],
                        ['total_pay_order_gmv_include_coupon_for_roi2_assist', '调控成交金额', true, 2, 3, '分', true],
                        ['total_prepay_and_pay_order_roi2_assist', '调控支付ROI', true, 2, 0, '无', true],
                        ['total_cost_per_pay_order_for_roi2_assist', '调控成交订单成本', true, 2, 3, '无', true],
                        ['total_pay_order_gmv_for_roi2_assist', '调控用户实际支付金额', true, 2, 3, '分', true],
                        ['total_pay_order_coupon_amount_for_roi2_assist', '调控成交智能优惠券金额', true, 2, 3, '分', true],
                        ['total_ecom_platform_subsidy_amount_for_roi2_assist', '调控电商平台补贴金额', false, 2, 3, '分', true],
                        ['total_unfinished_estimate_order_gmv_for_roi2_assist', '调控未完结预售订单预估金额', false, 2, 3, '分', true],
                        ['pay_convert_cost_for_roi2_assist', '调控成交成本', true, 2, 3, '无', null],
                        ['pay_convert_cnt_for_roi2_assist', '调控成交人数', true, 1, 0, '无', null],
                    ]),
                    group('pure_roi_sub', '净成交效果', [
                        ['total_order_settle_amount_for_roi2_1h_assist', '调控净成交金额', true, 2, 3, '分', true],
                        ['total_prepay_and_pay_settle_roi2_1h_assist', '调控净成交ROI', true, 2, 0, '无', true],
                        ['total_order_settle_count_for_roi2_1h_assist', '调控净成交订单数', false, 1, 0, '无', true],
                        ['convert_rate_for_roi2_1h_assist', '调控净成交转化率', false, 2, 10, '无', true],
                        ['total_cost_per_pay_order_settle_for_roi2_1h_assist', '调控净成交订单成本', false, 2, 3, '元', true],
                        ['total_order_real_settle_amount_for_roi2_1h_assist', '调控用户实际支付净成交金额', false, 2, 3, '分', true],
                        ['no_refund_ecom_coupon_amount_for_roi2_assist', '调控智能优惠券未退款金额', false, 2, 3, '分', true],
                        ['no_refund_ecom_platform_subsidy_amount_for_roi2_assist', '调控电商平台补贴未退款金额', false, 2, 3, '分', true],
                        ['total_order_settle_amount_rate_for_roi2_1h_assist', '调控净成交金额结算率', false, 2, 10, '无', true],
                        ['total_order_settle_count_rate_for_roi2_1h_assist', '调控净成交订单结算率', false, 2, 10, '无', true],
                        ['total_refund_order_count_for_roi2_1h_assist', '调控1小时内退款订单数', false, 1, 0, '无', true],
                        ['total_refund_order_gmv_for_roi2_1h_all_assist', '调控1小时内退款金额', false, 2, 3, '分', true],
                        ['total_refund_order_gmv_for_roi2_1h_rate_assist', '调控1小时内退款率', true, 2, 10, '无', true],
                    ]),
                    group('settle_assist_sub', '结算效果', [
                        ['total_prepay_and_pay_settle_roi2_7d_assist', '调控7日结算ROI', false, 2, 0, '无', true],
                        ['total_order_settle_amount_for_roi2_7d_assist', '调控7日结算金额', false, 2, 3, '分', true],
                        ['total_order_settle_count_for_roi2_7d_assist', '调控7日结算订单数', false, 1, 0, '无', true],
                        ['total_cost_per_pay_order_settle_for_roi2_7d_assist', '调控7日结算订单成本', false, 2, 3, '元', true],
                        ['total_order_settle_amount_rate_for_roi2_7d_assist', '调控7日GMV结算率', false, 2, 10, '无', true],
                        ['total_order_settle_count_rate_for_roi2_7d_assist', '调控7日订单结算率', false, 2, 10, '无', true],
                    ]),
                ],
                desc: '',
            },
            SelectInfos: [
                'show_cnt_for_roi2_assist', 'click_cnt_for_roi2_assist', 'ctr_for_roi2_assist', 'convert_rate_for_roi2_assist', 'stat_cost_for_roi2_assist',
                'total_pay_order_count_for_roi2_assist', 'total_pay_order_gmv_include_coupon_for_roi2_assist', 'total_prepay_and_pay_order_roi2_assist',
                'total_cost_per_pay_order_for_roi2_assist', 'total_pay_order_gmv_for_roi2_assist', 'total_pay_order_coupon_amount_for_roi2_assist', 'pay_convert_cost_for_roi2_assist',
                'pay_convert_cnt_for_roi2_assist', 'total_order_settle_amount_for_roi2_1h_assist', 'total_prepay_and_pay_settle_roi2_1h_assist', 'total_refund_order_gmv_for_roi2_1h_rate_assist',
            ].map((name) => ({ SelectMetricsOrDimension: name, SelectType: 1 })),
        },
    },
    status_code: 0, message: 'success',
});

/** The 34 metric names of the captured configuration, in its order. */
/** 乘方推直播间的素材追投列配置应答（configMode 用）：模块按请求原样回答，7600300037932597298 的数据集为 overall_live_combine_heat（2026-12-15 实抓名称），指标沿用全域夹具。 */
export const overallHeatConfig = (body) => {
    const conf = capturedConfig();
    conf.data.ModuleInfo.ModuleId = body.ModuleId;
    conf.data.ModuleInfo.DataSetInfo.Identifier = body.ModuleId === '7600300037932597298' ? 'overall_live_combine_heat' : DATASET;
    return conf;
};

export const CAPTURED_NAMES = capturedConfig().data.ModuleInfo.DataSetInfo.DataSetGroupInfos.flatMap((g) => g.MetricOrDimension.map((m) => m.Name));

const allowed = () => ({ visible: true, editable: true, reason: '' });
/** The op block of a running task as the row's assistTaskInfoMap[2].operation may carry it (each key its own object). */
export const runningOps = () => ({ statistics: allowed(), pause: allowed(), finish: allowed(), edit: allowed(), delete: allowed() });
/** The op block of a task that is paused by hand: the row offers 「继续调控」 (start) in place of 「暂停调控」 (pause). */
export const pausedOps = () => ({ statistics: allowed(), start: allowed(), finish: allowed(), edit: allowed(), delete: allowed() });

/** A task row of the list (the fields the tab reads); `over` replaces fields. Budget / bid in 1/100000 yuan as strings of digits, times Unix seconds as strings. */
export const task = (over = {}) => ({
    id: T1, name: '测试追投任务A', adDeliveryType: 0, smartBidType: 0, budget: '30000000', bid: '3000000', ecpRoi2Goal: 0, externalAction: 169, deepExternalAction: 0, deepBidType: 0,
    startTime: '1795000000', endTime: '1795086400', createTime: '1795000123', marGoal: 2,
    operation: { editOperation: { editable: true, msg: '' } }, assistTaskInfoMap: { 2: { showStatus: 0, operation: runningOps() } },
    audience: { gender: '2', age: [3, 4, 5], district: 'all', locationType: 0, autoExtendEnabled: 0, qcLimitedRegion: 1, ecomGuestType: 0, audienceType: 2 }, ...over,
});

/** The four tasks of LIVE (newest first, as the tab sorts create_time desc). */
export const liveTasks = () => [
    task(),
    task({ id: T2, name: '测试追投任务B', bid: '0', ecpRoi2Goal: 2.5, deepExternalAction: 326, deepBidType: 1, createTime: '1795000100' }),
    task({ id: T3, name: '测试追投任务C', smartBidType: 7, budget: '50000000', bid: '', ecpRoi2Goal: null, externalAction: null, deepExternalAction: null, deepBidType: null, endTime: '1795007200', createTime: '1795000050' }),
    task({ id: T4, name: '测试追投任务D', adDeliveryType: 51, createTime: '1795000010', assistTaskInfoMap: { 2: { operation: { statistics: allowed(), delete: allowed() } } } }),
];

/** The numbers of a task: each metric's cell { value, valueStr }, as adStatsMap[<id>].metrics carries it. `figures` maps a metric NAME to [value, valueStr]. */
export const DEFAULT_FIGURES = Object.freeze({
    stat_cost_for_roi2_assist: [25.3, '25.30'], total_pay_order_count_for_roi2_assist: [0, '0'], total_pay_order_gmv_include_coupon_for_roi2_assist: [0, '0.00'],
    total_prepay_and_pay_order_roi2_assist: [0, '0.00'], total_prepay_and_pay_settle_roi2_1h_assist: [0, '0.00'],
    total_cost_per_pay_order_for_roi2_assist: [0, '-'], show_cnt_for_roi2_assist: [1200, '1,200'], click_cnt_for_roi2_assist: [36, '36'],
});

/** lodash camelCase of the captured names, as the tab reads them (pinned in the heat-tasks test). */
export const camelOf = (name) => name.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()).replace(/(\d)([a-z])/g, (_, d, c) => `${d}${c.toUpperCase()}`);

/**
 * The state of the fake. `plans` (detail answers; marGoal 2 and adlabScene 0 for LIVE), `tasks[planId]` the task rows, `figures[taskId]` the numbers (DEFAULT_FIGURES unless given),
 * `materials[taskId]` the assistTaskMaterialInfoMap entries.
 *   totalMode: 'number' (pagination.totalNum a number) | 'string' (text) | 'absent' (pagination without it) | 'none' (no pagination) | 'over' (a total smaller than the rows) | 'more' (one more than the rows)
 *   configMode: 'ok' | 'error' (business error) | 'garbled' (DataSetGroupInfos not a list) | 'other' (another module id) | a function (body) → answer
 *   listMode: 'ok' | a function (body, rows) → answer replacing the page; `statsKeys`: (name) → the key a metric is answered under (default lodash camelCase)
 *   write: 'ok' | 'refuse' (status_code ≠ 0) | 'flagfalse' (status_code 0, flag false for every object) | 'lost' (applies, then the connection drops) | 'wall' (429) | 'login' | 'empty' (applies, empty 200)
 *          | 'ignored' (answers ok, applies nothing) | 'stranger' (applies, names another object) | 'partial' (the FIRST object fails by name and is not applied, the others apply)
 *   whitelist: the flag map of get-whitelist (default { }), `lagReads`: how many read-backs still show the old state after a write, `listHook(n, state)`: called at the n-th list read
 *   (before it is answered), `sideEffect`: a bid write also moves the task's budget, `noStats`: task ids the answer's adStatsMap leaves out, `materialsMode` and `materials` (materialsOf)
 */
export function freshHeat(over = {}) {
    return {
        plans: {
            [LIVE]: plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: '50000000', adlabScene: 0 }),
            [PRODUCT]: plan({ name: '测试商品计划', marGoal: 1, adlabScene: 0 }),
            [OVERALL]: plan({ name: '测试乘方直播计划', marGoal: 2, smartBidType: 0, adlabScene: 1 }),
        },
        tasks: { [LIVE]: liveTasks() }, figures: {}, materials: { [T1]: [{ materialId: '7400000000000000501', videoMaterial: { videoId: 'v0d00fg10000madeup0001', title: '测试视频', coverImage: { webUrl: 'https://example.invalid/c.jpg' } } }] },
        totalMode: 'number', configMode: 'ok', listMode: 'ok', write: 'ok', whitelist: {}, lagReads: 0,
        reads: [], configs: [], lists: [], bodies: [], whitelistReads: 0, sinceWrite: null, ...over,
    };
}

/** The statuses a filter keeps in the fake (the platform's own mapping is not known: this is a stand-in). Default (no filter): every task except a deleted one. */
const keeps = (filter, code) => {
    if (filter === undefined) return code !== 4;
    if (filter === 30) return true;
    if (filter === 28) return [0, 2, 3, 45, 111, 44, 8, 21].includes(code);
    if (filter === 1) return code === 4;
    if (filter === 4) return code === 5;
    return false;
};

const okBody = (data = {}) => ({ status_code: 0, message: 'success', data });

/**
 * A task's assistTaskMaterialInfoMap entry in the fake: `state.materials[id]` when the test gives one (null: the answer carries no entry for it), else one made-up video — every task of the
 * tab has its own material list (the 素材 cell reads materialList[0]); `materialsMode: 'none'` drops every entry.
 */
export function materialsOf(state, id) {
    if (state.materialsMode === 'none') return null;
    if (Object.hasOwn(state.materials, id)) return state.materials[id];
    return [{ materialId: `74000000000${id.slice(-8)}`, videoMaterial: { videoId: `v0d00fg10000madeup${id.slice(-4)}`, title: '测试视频', coverImage: { webUrl: 'https://example.invalid/c.jpg' } } }];
}

/** Where a write's task lives (planId, index) in the state, or null. */
const locate = (state, taskId) => {
    for (const [pid, list] of Object.entries(state.tasks)) {
        const i = list.findIndex((tk) => tk.id === taskId);
        if (i >= 0) return { pid, i };
    }
    return null;
};

export function heatPlatform(state) {
    const preface = (body) => {
        state.bodies.push(body);
        if (state.write === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (state.write === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        if (state.write === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        return null;
    };
    const finish = (ids, apply) => {
        if (state.write !== 'ignored' && state.write !== 'flagfalse') {
            for (const id of ids) { const at = locate(state, id); if (at !== null && !(state.write === 'partial' && id === ids[0])) apply(state.tasks[at.pid][at.i]); }
            state.sinceWrite = 0;
        }
        if (state.write === 'lost') throw lostConnection();
        if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
        return okBody({
            results: ids.map((id) => (state.write === 'flagfalse' || (state.write === 'partial' && id === ids[0])
                ? { flag: false, object: { objectId: id }, error: { errorMessage: '任务状态不允许操作' } }
                : { flag: true, object: { objectId: state.write === 'stranger' ? OTHER_TASK : id } })),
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
            state.whitelistReads += 1;
            if (state.whitelistMode === 'error') return { status_code: 40002, message: '服务繁忙' };
            return okBody({ hitProductNobidAllowList: true, ...state.whitelist });
        }
        if (p === CONFIG_PATH) {
            state.configs.push(body);
            if (typeof state.configMode === 'function') return state.configMode(body);
            if (state.configMode === 'error') return { status_code: 40002, message: '配置读取失败' };
            const conf = capturedConfig();
            if (state.configMode === 'garbled') conf.data.ModuleInfo.DataSetInfo.DataSetGroupInfos = {};
            if (state.configMode === 'other') conf.data.ModuleInfo.ModuleId = '7600300037932597298';
            if (state.configMutate) state.configMutate(conf);
            return conf;
        }
        if (p === LIST_PATH) {
            state.lists.push(body);
            state.listHook?.(state.lists.length, state);
            if (state.sinceWrite !== null) state.sinceWrite += 1;
            const params = body.Params;
            const f = params.AdFilter;
            const all = state.tasks[f.AssistTaskFilter.PrimaryAID] ?? [];
            const lagging = state.sinceWrite !== null && state.sinceWrite <= state.lagReads && state.before;
            const source = lagging ? state.before : all;
            const cost = (tk) => (state.figures[tk.id] ?? DEFAULT_FIGURES).stat_cost_for_roi2_assist?.[0] ?? 0;
            const rows = source
                .filter((tk) => keeps(f.AdStatusFilterType, tk.adDeliveryType))
                .filter((tk) => f.SmartBidType === undefined || tk.smartBidType === f.SmartBidType)
                .filter((tk) => params.HavingFilter === undefined || (params.HavingFilter.IsZero ? cost(tk) === 0 : cost(tk) > 0))
                .filter((tk) => state.ignoreTaskIdFilter || f.AssistTaskFilter?.AssistTaskIDs === undefined || f.AssistTaskFilter.AssistTaskIDs.includes(tk.id))
                .filter((tk) => state.ignoreTaskIdFilter || params.SearchFilter === undefined || tk.id === params.SearchFilter.Keyword || (typeof tk.name === 'string' && tk.name.includes(params.SearchFilter.Keyword)));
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
                adInfos: page, adStatsMap,
                assistTaskMaterialInfoMap: Object.fromEntries(page.map((tk) => [tk.id, materialsOf(state, tk.id)]).filter(([, m]) => m !== null)),
                suggestedRoi2GoalMap: {}, moduleErrors: {}, ...(pagination ? { pagination } : {}),
            });
        }
        if (p === OP_PATH) {
            const early = preface(body);
            if (early) return early;
            const objects = body.objects ?? body.Objects;
            const ids = objects.map((o) => o.objectID);
            const opt = body.optType ?? body.OptType;
            state.before = structuredClone(state.tasks[LIVE]);
            // OperationType 2 (Pause) and 1 (Enable), the hand switch of heat-switch: the status words (`pausedCode` / `resumedCode` stand in for a room that is not live), the row's adOptType
            // when the task carries one, and the row's own icons when it carries flags. Anything else is the 结束调控 (6, Frozen) this fake always applied.
            const flip = (off) => (tk) => {
                tk.adDeliveryType = off ? (state.pausedCode ?? 5) : (state.resumedCode ?? 0);
                if (Object.hasOwn(tk, 'adOptType')) tk.adOptType = off ? 1 : 0;
                if (tk.assistTaskInfoMap?.[2]?.operation) tk.assistTaskInfoMap = { 2: { showStatus: 0, operation: off ? pausedOps() : runningOps() } };
            };
            if (opt === 2) return finish(ids, flip(true));
            if (opt === 1) return finish(ids, flip(false));
            return finish(ids, (tk) => { tk.adDeliveryType = 51; tk.assistTaskInfoMap = { 2: { operation: { statistics: allowed(), delete: allowed() } } }; });
        }
        if (p === BID_PATH) {
            const early = preface(body);
            if (early) return early;
            const ids = body.updateBidInfos.map((b) => b.id);
            state.before = structuredClone(state.tasks[LIVE]);
            const values = new Map(body.updateBidInfos.map((b) => [b.id, b.value]));
            return finish(ids, (tk) => { tk.bid = String(values.get(tk.id)); if (state.sideEffect) tk.budget = '40000000'; });
        }
        if (p === UPDATE_PATH) {
            // The task modal's Edit submit (heat-edit): updates budget and duration / bid / ROI of the task named by AssistTaskID; captured success shape is status_code 0, data.noticeInfos [].
            const early = preface(body);
            if (early) return early;
            state.before = structuredClone(state.tasks[LIVE]);
            if (state.write !== 'ignored' && state.write !== 'flagfalse') {
                const at = locate(state, body.AssistTaskID);
                if (at !== null) {
                    const tk = state.tasks[at.pid][at.i];
                    tk.budget = String(body.Budget);
                    if (body.Duration !== undefined) tk.endTime = String(Number(tk.startTime) + body.Duration);
                    if (body.Bid !== undefined) tk.bid = String(body.Bid);
                    if (body.EcpRoi2Goal !== undefined) tk.ecpRoi2Goal = body.EcpRoi2Goal;
                    if (Array.isArray(body.Mids)) {
                        state.materials[tk.id] = body.Mids.map((mid) => ({ materialId: String(mid), videoMaterial: { videoId: 'v0d00fg10000madeup0001', title: `视频 ${mid}`, coverImage: { webUrl: 'https://example.invalid/c.jpg' } } }));
                    }
                    if (state.sideEffect) tk.name = `${tk.name}改`;
                }
                state.sinceWrite = 0;
            }
            if (state.write === 'lost') throw lostConnection();
            if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            return okBody({ noticeInfos: [] });
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

/**
 * A runner for one 素材追投 command: every run asserts its cleanup — the COMMAND closed every transport it made (qianchuan-watch-helpers.mjs) — and, with expectMade 0, that a usage error made none.
 */
export function makeHeatGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, now } = {}) {
        const factory = pageFactory(heatPlatform(state), context === undefined ? {} : { context });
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
/** Today in Beijing time (the default day of the list). */
export const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
