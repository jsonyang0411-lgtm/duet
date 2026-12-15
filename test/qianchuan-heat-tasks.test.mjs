import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatTasks from '../src/commands/qianchuan/heat-tasks.mjs';
import {
    DEFAULT_METRICS, ENDED_CODES, LIST_MODULES, PAGE_SIZES, STATUS_FILTERS, camelCase, findHeatTask, goalCode, heatConfigFrom, heatListBody, heatStatus, readHeatTasks, resolveMetrics,
} from '../src/commands/qianchuan/heat-tasks-common.mjs';
import {
    AAVID, CAPTURED_NAMES, CONFIG_PATH, DATASET, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, MODULE, OTHER_SHOP, OTHER_TASK as OTHER, OVERALL, PRODUCT, SHOP, T1, T2, T3, T4, capturedConfig, camelOf,
    freshHeat, get, heatPlatform, overallHeatConfig, makeHeatGo, materialsOf, noSecrets, post, seenOf, sentTo, task, today,
} from './qianchuan-heat-tasks-helpers.mjs';
import { pageFactory } from './qianchuan-write-helpers.mjs';
import { SITES } from '../src/sites.mjs';
import { main } from '../src/cli.mjs';

// The read `qianchuan heat-tasks` against a fake 千川 platform behind the real page transport. FIDELITY: the configuration request is the captured one (notes E) and the list request is the one
// the 调控 tab's builder builds (uni-pmc as served 2026-11-25, AdDetailTabs~15 @31799 → index~165 module 596151 toParamsNext, sent through the origin path of the request layer), pinned as the
// exact JSON TEXT — key order included. The fake answers only in shapes the tab reads; the configuration is the captured answer. Every id, name and number is made up.

const go = makeHeatGo(heatTasks, 'heat-tasks');
const ARGS = ['--id', LIVE];
const listBodies = (r) => sentTo(r, LIST_PATH).map((s) => s.body);
const DAY = today();
/** The list body text the tab's builder serialises for the default call of this command (one page of 100, the default metrics, no filter). */
const defaultListText = (over = {}) => {
    const { page = 1, pageSize = 100, metrics = DEFAULT_METRICS, adFilter = '', having = '', day = DAY } = over;
    return `{"_origin_ajax_":1,"UseNewChain":true,"Params":{"SophonxDataSetKey":"${DATASET}","AdFilter":{"MarGoal":2${adFilter},"DataTimeRange":{"StartTime":"${day} 00:00:00","EndTime":"${day} 23:59:59"},`
        + `"AssistTaskFilter":{"PrimaryAID":"${LIVE}","AssistTaskScene":2}},"OrderBy":{"Type":2,"Field":"create_time"},"PageParams":{"Page":${page},"PageSize":${pageSize}},`
        + `"Metrics":${JSON.stringify(metrics)},"ListAdsModules":[10,31,9,30,7,36,44]${having}},"aavid":"${AAVID}"}`;
};

test('the help says what this is, that the numbers are the day\'s, the captured configuration form, and the four availability levels with the evidence grades', () => {
    const help = heatTasks.help;
    assert.match(help.split('\n')[0], /^dy qianchuan heat-tasks — the 素材追投 tasks of one 推直播间 plan with their numbers of one day \(read only\)$/);
    assert.match(help, /The numbers are that DAY's \(00:00:00–23:59:59\), not a task's lifetime/);
    assert.match(help, /\{ ModuleId: "7396885770868359178" \} \(the captured form; the page itself also sends FilterParams/);
    assert.match(help, /\(3\) real execution authorized: NO; \(4\) really run and read back: NO/);
    assert.match(help, /Evidence grade B for the task list/);
    assert.match(help, /grade A for the column\nconfiguration only/);
    assert.match(help, /a code it does not list has name null \(the page\nwould show 「调控中」\)/);
    assert.match(help, /--page-size must be 10, 20, 50, 100/);
    assert.match(help, /a DAILY budget: it spends every day the room is live until the task is ended/);
    assert.ok(help.includes(`(default: ${DEFAULT_METRICS.join(', ')})`), 'help lists DEFAULT_METRICS including 调控净成交ROI');
    assert.ok(DEFAULT_METRICS.includes('total_prepay_and_pay_settle_roi2_1h_assist'));
    for (const flag of ['--id', '--date', '--status', '--mode', '--spent', '--metrics', '--fields', '--format', '--raw', '--limit', '--max-pages', '--aavid', '--out']) assert.ok(help.includes(flag), flag);
});

test('usage errors come first, before anything is made or sent', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', 'abc'], /not an id/],
        [['--id', `${LIVE},${PRODUCT}`], /at most 1/],
        [[...ARGS, '--date', '2026-13-01'], /--date must be a date/],
        [[...ARGS, '--date', '2999-01-01'], /--date is after today/],
        [[...ARGS, '--status', 'ended'], /--status must be one of: all-including-deleted, running, paused-manual/],
        [[...ARGS, '--mode', 'cheap'], /--mode must be one of: custom, nobid/],
        [[...ARGS, '--spent', 'maybe'], /--spent must be one of: yes, no/],
        [[...ARGS, '--metrics', ''], /--metrics needs/],
        [[...ARGS, '--metrics', 'Stat-Cost'], /is not a metric name/],
        [[...ARGS, '--metrics', 'stat_cost_for_roi2_assist,stat_cost_for_roi2_assist'], /names stat_cost_for_roi2_assist twice/],
        [[...ARGS, '--metrics', 'all,show_cnt_for_roi2_assist'], /--metrics all stands alone/],
        [[...ARGS, '--page-size', '30'], /--page-size must be one of 10, 20, 50, 100/],
        [[...ARGS, '--page-size', '200'], /--page-size must be at most 100/],
        [[...ARGS, '--aavid', 'abc'], /--aavid must be digits/],
        [[...ARGS, '--bogus'], /unknown option --bogus/],
        [[...ARGS, '--execute'], /unknown option --execute/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeat(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
    }
});

test('REQUEST FIDELITY: the plan, the captured configuration request, then the tab\'s list request as exact text — account in the query, the origin envelope, the builder\'s key order', async () => {
    const r = await go(ARGS, freshHeat());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)]);
    const [conf] = sentTo(r, CONFIG_PATH);
    assert.equal(conf.body, '{"ModuleId":"7396885770868359178"}', 'the captured form: the module alone');
    assert.deepEqual(conf.query, { aavid: AAVID, gfversion: '1.0.0.1' });
    const [list] = sentTo(r, LIST_PATH);
    assert.deepEqual(list.query, { aavid: AAVID, gfversion: '1.0.0.1' });
    assert.equal(list.body, defaultListText());
    assert.ok(!list.body.includes('AdlabMode'), 'AdlabMode is set by the builder and left out of the list body');
    for (const dropped of ['CreateTimeRange', 'ExternalActionConfig', 'SearchFilter', 'Dimensions', 'HavingFilter', 'SmartBidType', 'AdStatusFilterType', 'NeedRequestOptional', 'DiscardTotalNum']) {
        assert.ok(!list.body.includes(dropped), `${dropped} is not sent without its filter`);
    }
    assert.deepEqual(r.factory.sent.find((s) => s.path === DETAIL_PATH).query, { adid: LIVE, aavid: AAVID, gfversion: '1.0.0.1' });
    noSecrets(r);
});

test('REQUEST FIDELITY of every filter: status, mode, spent (yes / no), date, page size and metrics — each where the builder puts it', async () => {
    const cases = [
        [['--status', 'running'], defaultListText({ adFilter: ',"AdStatusFilterType":28' })],
        [['--status', 'all-including-deleted'], defaultListText({ adFilter: ',"AdStatusFilterType":30' })],
        [['--status', 'paused-uni-prom'], defaultListText({ adFilter: ',"AdStatusFilterType":26' })],
        [['--status', 'deleted'], defaultListText({ adFilter: ',"AdStatusFilterType":1' })],
        [['--mode', 'nobid'], defaultListText({ adFilter: ',"SmartBidType":7' })],
        [['--mode', 'custom', '--status', 'paused-manual'], defaultListText({ adFilter: ',"SmartBidType":0,"AdStatusFilterType":4' })],
        [['--spent', 'yes'], defaultListText({ having: ',"HavingFilter":{"IsZero":false,"Metric":"stat_cost_for_roi2_assist"}' })],
        [['--spent', 'no'], defaultListText({ having: ',"HavingFilter":{"IsZero":true,"Metric":"stat_cost_for_roi2_assist"}' })],
        [['--date', '2026-11-20'], defaultListText({ day: '2026-11-20' })],
        [['--page-size', '20'], defaultListText({ pageSize: 20 })],
        [['--metrics', 'total_prepay_and_pay_settle_roi2_1h_assist,stat_cost_for_roi2_assist'], defaultListText({ metrics: ['total_prepay_and_pay_settle_roi2_1h_assist', 'stat_cost_for_roi2_assist'] })],
        [['--metrics', 'all'], defaultListText({ metrics: CAPTURED_NAMES })],
    ];
    for (const [extra, text] of cases) {
        const r = await go([...ARGS, ...extra], freshHeat());
        assert.equal(r.code, 0, `${extra.join(' ')}: ${r.err}`);
        assert.equal(listBodies(r)[0], text, extra.join(' '));
    }
    assert.equal(CAPTURED_NAMES.length, 34);
});

test('the row projection, field by field, for the four kinds of task (直播间成交, 支付ROI, 放量, ended) — and the result around it', async () => {
    const r = await go(ARGS, freshHeat());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.command, 'heat-tasks');
    assert.equal(res.planId, LIVE);
    assert.deepEqual(res.plan, { id: LIVE, name: '测试直播计划', marGoal: 2, adlabScene: 0, scene: 'uni', deleted: false, smartBidType: 0 });
    assert.equal(res.day, DAY);
    assert.deepEqual(res.window, { start: `${DAY} 00:00:00`, end: `${DAY} 23:59:59`, means: 'the numbers are this day\'s (Beijing), not a task\'s lifetime' });
    assert.deepEqual(res.config, {
        moduleId: MODULE, dataSetKey: DATASET, metricsListed: 34, selectedByUser: capturedConfig().data.ModuleInfo.SelectInfos.map((s) => s.SelectMetricsOrDimension),
        sentAs: 'the captured form { ModuleId } (the page also sends FilterParams)',
    });
    assert.deepEqual(res.metrics.map((m) => [m.name, m.key, m.label, m.unit]), [
        ['stat_cost_for_roi2_assist', 'statCostForRoi2Assist', '调控消耗', 'Yuan'],
        ['total_pay_order_count_for_roi2_assist', 'totalPayOrderCountForRoi2Assist', '调控成交订单数', 'None'],
        ['total_pay_order_gmv_include_coupon_for_roi2_assist', 'totalPayOrderGmvIncludeCouponForRoi2Assist', '调控成交金额', 'Yuan'],
        ['total_prepay_and_pay_order_roi2_assist', 'totalPrepayAndPayOrderRoi2Assist', '调控支付ROI', 'None'],
        ['total_prepay_and_pay_settle_roi2_1h_assist', 'totalPrepayAndPaySettleRoi21HAssist', '调控净成交ROI', 'None'],
        ['total_cost_per_pay_order_for_roi2_assist', 'totalCostPerPayOrderForRoi2Assist', '调控成交订单成本', 'Yuan'],
        ['show_cnt_for_roi2_assist', 'showCntForRoi2Assist', '调控展示次数', 'None'],
        ['click_cnt_for_roi2_assist', 'clickCntForRoi2Assist', '调控点击次数', 'None'],
    ]);
    assert.deepEqual([res.total, res.totalReported, res.returned, res.complete, res.readToEnd, res.pages, res.tasksWithoutStats], [4, true, 4, true, true, 1, 0], 'the fake\'s default filter leaves out deleted tasks only');
    assert.equal(res.unrecognised, undefined);
    assert.equal(res.incompleteBecause, undefined);
    assert.deepEqual(res.evidence, { configuration: { grade: 'A', seenOnTheWire: true }, list: { grade: 'B', seenOnTheWire: false, basis: 'the 调控 tab\'s own code, uni-pmc as served 2026-11-25' } });
    const ops = { statistics: { visible: true, editable: true, reason: null }, pause: { visible: true, editable: true, reason: null }, finish: { visible: true, editable: true, reason: null }, edit: { visible: true, editable: true, reason: null }, delete: { visible: true, editable: true, reason: null } };
    const figures = (over = {}) => ({
        stat_cost_for_roi2_assist: { valueStr: '25.30', value: 25.3, controlType: null, label: '调控消耗', unit: 'Yuan', known: true },
        total_pay_order_count_for_roi2_assist: { valueStr: '0', value: 0, controlType: null, label: '调控成交订单数', unit: 'None', known: true },
        total_pay_order_gmv_include_coupon_for_roi2_assist: { valueStr: '0.00', value: 0, controlType: null, label: '调控成交金额', unit: 'Yuan', known: true },
        total_prepay_and_pay_order_roi2_assist: { valueStr: '0.00', value: 0, controlType: null, label: '调控支付ROI', unit: 'None', known: true },
        total_prepay_and_pay_settle_roi2_1h_assist: { valueStr: '0.00', value: 0, controlType: null, label: '调控净成交ROI', unit: 'None', known: true },
        total_cost_per_pay_order_for_roi2_assist: { valueStr: '-', value: 0, controlType: null, label: '调控成交订单成本', unit: 'Yuan', known: true },
        show_cnt_for_roi2_assist: { valueStr: '1,200', value: 1200, controlType: null, label: '调控展示次数', unit: 'None', known: true },
        click_cnt_for_roi2_assist: { valueStr: '36', value: 36, controlType: null, label: '调控点击次数', unit: 'None', known: true }, ...over,
    });
    const [a, b, c, d] = [T1, T2, T3, T4].map((id) => res.rows.find((row) => row.id === id) ?? null);
    assert.deepEqual([d.status, d.operations, d.bidYuan], [{ code: 51, group: 'ended', name: '调控结束', detail: '已终止' }, { statistics: { visible: true, editable: true, reason: null }, delete: { visible: true, editable: true, reason: null } }, '30']);
    assert.deepEqual(a, {
        id: T1, name: '测试追投任务A', status: { code: 0, group: 'running', name: '调控中', detail: null }, mode: { code: 0, name: '控成本追投' },
        goal: { externalAction: 169, deepExternalAction: 0, deepBidType: 0, code: 169, name: '直播间成交' }, budgetYuan: '300', bidYuan: '30', ecpRoi2Goal: 0,
        startTime: '1795000000', startTimeText: '2026-11-18 19:06:40', endTime: '1795086400', endTimeText: '2026-11-19 19:06:40', createTime: '1795000123', createTimeText: '2026-11-18 19:08:43',
        longRunning: true, materials: [{ kind: 'video', materialId: '7400000000000000501', videoId: 'v0d00fg10000madeup0001', invalid: false }],
        metrics: figures(), operations: ops, editOperation: { editable: true, msg: null }, recognised: true,
    });
    assert.deepEqual(b.goal, { externalAction: 169, deepExternalAction: 326, deepBidType: 1, code: 10326, name: '支付ROI' });
    assert.equal(b.bidYuan, null, 'a bid of "0" is no bid');
    assert.equal(b.ecpRoi2Goal, 2.5);
    assert.deepEqual(b.materials, [{ kind: 'video', materialId: '74000000000' + T2.slice(-8), videoId: `v0d00fg10000madeup${T2.slice(-4)}`, invalid: false }]);
    assert.deepEqual([a.recognised, b.recognised, c.recognised, d.recognised], [true, true, true, true]);
    assert.deepEqual([c.mode, c.goal.name, c.goal.code, c.bidYuan, c.budgetYuan, c.longRunning, c.ecpRoi2Goal], [{ code: 7, name: '放量追投' }, null, null, null, '500', false, null]);
    assert.ok(Object.hasOwn(res, 'rowShape'));
});

test('status: the tab\'s own table, an ended task through the all-including-deleted filter, Frozen by mode, OfflineBudget paused for a live plan, an unknown code is name null — never 「调控中」', async () => {
    const r = await go([...ARGS, '--status', 'all-including-deleted'], freshHeat({ tasks: { [LIVE]: [...freshHeat().tasks[LIVE], task({ id: '1800000000000000305', adDeliveryType: 777 }), task({ id: '1800000000000000306', adDeliveryType: 4 })] } }));
    assert.equal(r.code, 0, r.err);
    const by = Object.fromEntries(r.json().rows.map((row) => [row.id, row.status]));
    assert.deepEqual(by[T4], { code: 51, group: 'ended', name: '调控结束', detail: '已终止' });
    assert.deepEqual(by['1800000000000000305'], { code: 777, group: null, name: null, detail: null });
    assert.deepEqual(by['1800000000000000306'], { code: 4, group: 'deleted', name: '已删除', detail: null });
    assert.deepEqual(heatStatus(51, 7), { code: 51, group: 'ended', name: '调控结束', detail: '手动关停' });
    assert.deepEqual(heatStatus(42, 0), { code: 42, group: 'paused', name: '已暂停', detail: '任务预算不足' });
    assert.deepEqual(heatStatus(12, 0), { code: 12, group: 'ended', name: '调控结束', detail: '到达投放时间' });
    assert.deepEqual(heatStatus(56, 7), { code: 56, group: 'ended', name: '调控结束', detail: '素材删除' });
    assert.deepEqual(heatStatus(41, 0), { code: 41, group: 'failed', name: '调控失败', detail: '审核不通过' });
    assert.deepEqual(heatStatus(119, 0), { code: 119, group: 'paused', name: '已暂停', detail: '全域主计划投放后自动开启' });
    assert.deepEqual(heatStatus(null, 0), { code: null, group: null, name: null, detail: null });
    assert.deepEqual(heatStatus(9, 0), { code: 9, group: null, name: null, detail: null }, 'Draft 9 is not in the tab\'s table');
    assert.deepEqual([...ENDED_CODES], [51, 12, 56]);
    for (const [code, main] of [[0, '调控中'], [2, '调控中'], [3, '调控中'], [45, '调控中'], [111, '调控中'], [44, '调控中'], [8, '调控中'], [21, '调控中'], [7, '已暂停'], [110, '已暂停'], [118, '已暂停'], [5, '已暂停'], [43, '已暂停'], [55, '已暂停'], [52, '已暂停'], [113, '已暂停'], [114, '已暂停'], [57, '已暂停']]) {
        assert.equal(heatStatus(code, 0).name, main, `adDeliveryType ${code}`);
    }
});

test('camelCase is lodash\'s: all 34 captured metric names map to the keys the tab reads — digit runs are words of their own ("roi2_1h" → "Roi21H", as the page\'s own literal metrics.totalPrepayAndPaySettleRoi21H shows)', () => {
    const expected = {
        show_cnt_for_roi2_assist: 'showCntForRoi2Assist', click_cnt_for_roi2_assist: 'clickCntForRoi2Assist', ctr_for_roi2_assist: 'ctrForRoi2Assist',
        convert_rate_for_roi2_assist: 'convertRateForRoi2Assist', stat_cost_for_roi2_assist: 'statCostForRoi2Assist', total_pay_order_count_for_roi2_assist: 'totalPayOrderCountForRoi2Assist',
        total_pay_order_gmv_include_coupon_for_roi2_assist: 'totalPayOrderGmvIncludeCouponForRoi2Assist', total_prepay_and_pay_order_roi2_assist: 'totalPrepayAndPayOrderRoi2Assist',
        total_cost_per_pay_order_for_roi2_assist: 'totalCostPerPayOrderForRoi2Assist', total_pay_order_gmv_for_roi2_assist: 'totalPayOrderGmvForRoi2Assist',
        total_pay_order_coupon_amount_for_roi2_assist: 'totalPayOrderCouponAmountForRoi2Assist', total_ecom_platform_subsidy_amount_for_roi2_assist: 'totalEcomPlatformSubsidyAmountForRoi2Assist',
        total_unfinished_estimate_order_gmv_for_roi2_assist: 'totalUnfinishedEstimateOrderGmvForRoi2Assist', pay_convert_cost_for_roi2_assist: 'payConvertCostForRoi2Assist',
        pay_convert_cnt_for_roi2_assist: 'payConvertCntForRoi2Assist', total_order_settle_amount_for_roi2_1h_assist: 'totalOrderSettleAmountForRoi21HAssist',
        total_prepay_and_pay_settle_roi2_1h_assist: 'totalPrepayAndPaySettleRoi21HAssist', total_order_settle_count_for_roi2_1h_assist: 'totalOrderSettleCountForRoi21HAssist',
        convert_rate_for_roi2_1h_assist: 'convertRateForRoi21HAssist', total_cost_per_pay_order_settle_for_roi2_1h_assist: 'totalCostPerPayOrderSettleForRoi21HAssist',
        total_order_real_settle_amount_for_roi2_1h_assist: 'totalOrderRealSettleAmountForRoi21HAssist', no_refund_ecom_coupon_amount_for_roi2_assist: 'noRefundEcomCouponAmountForRoi2Assist',
        no_refund_ecom_platform_subsidy_amount_for_roi2_assist: 'noRefundEcomPlatformSubsidyAmountForRoi2Assist', total_order_settle_amount_rate_for_roi2_1h_assist: 'totalOrderSettleAmountRateForRoi21HAssist',
        total_order_settle_count_rate_for_roi2_1h_assist: 'totalOrderSettleCountRateForRoi21HAssist', total_refund_order_count_for_roi2_1h_assist: 'totalRefundOrderCountForRoi21HAssist',
        total_refund_order_gmv_for_roi2_1h_all_assist: 'totalRefundOrderGmvForRoi21HAllAssist', total_refund_order_gmv_for_roi2_1h_rate_assist: 'totalRefundOrderGmvForRoi21HRateAssist',
        total_prepay_and_pay_settle_roi2_7d_assist: 'totalPrepayAndPaySettleRoi27DAssist', total_order_settle_amount_for_roi2_7d_assist: 'totalOrderSettleAmountForRoi27DAssist',
        total_order_settle_count_for_roi2_7d_assist: 'totalOrderSettleCountForRoi27DAssist', total_cost_per_pay_order_settle_for_roi2_7d_assist: 'totalCostPerPayOrderSettleForRoi27DAssist',
        total_order_settle_amount_rate_for_roi2_7d_assist: 'totalOrderSettleAmountRateForRoi27DAssist', total_order_settle_count_rate_for_roi2_7d_assist: 'totalOrderSettleCountRateForRoi27DAssist',
    };
    assert.deepEqual(Object.keys(expected), CAPTURED_NAMES, 'the table covers every captured name, in the configuration\'s order');
    for (const [name, key] of Object.entries(expected)) {
        assert.equal(camelCase(name), key, name);
        assert.equal(camelOf(name), key, `the fake answers under the same key: ${name}`);
    }
    // the page's own literal keys (AdDetailTabs~15 @33897, index~11 @76109) and lodash's documented cases
    assert.equal(camelCase('total_prepay_and_pay_settle_roi2_1h'), 'totalPrepayAndPaySettleRoi21H');
    assert.equal(camelCase('total_budget_for_roi2_assist'), 'totalBudgetForRoi2Assist');
    for (const [input, out] of [['Foo Bar', 'fooBar'], ['--foo-bar--', 'fooBar'], ['__FOO_BAR__', 'fooBar'], ['HTTPServer', 'httpServer'], ['a1b2c3', 'a1B2C3'], ['1st_place', '1stPlace'], ['', '']]) {
        assert.equal(camelCase(input), out, JSON.stringify(input));
    }
    assert.throws(() => camelCase('调控'), TypeError);
    assert.throws(() => camelCase(7), TypeError);
});

test('the configuration is read as the page reads it: the dataset key, nested Groups flattened, the last entry of a name winning, units by the page\'s enum; another shape is SCHEMA_MISMATCH', () => {
    const conf = heatConfigFrom(capturedConfig());
    assert.equal(conf.dataSetKey, DATASET);
    assert.deepEqual(conf.order, CAPTURED_NAMES);
    assert.equal(conf.selected.length, 16);
    assert.deepEqual(conf.metrics.get('ctr_for_roi2_assist'), { name: 'ctr_for_roi2_assist', key: 'ctrForRoi2Assist', label: '调控点击率', unitCode: 10, unit: 'Percent', group: 'basicEffect' });
    const nested = capturedConfig();
    nested.data.ModuleInfo.DataSetInfo.DataSetGroupInfos[0].Groups = [{ GroupKey: 'inner', MetricOrDimension: [{ Name: 'inner_metric_x', NameZh: '内层', MetricItemInfo: { Unit: 2 } }, { Name: 'a_dimension', DimensionItemInfo: {} }] }];
    const n = heatConfigFrom(nested);
    assert.equal(n.order.indexOf('inner_metric_x'), 15, 'a nested group is read right after its parent group, as the page flattens');
    assert.equal(n.metrics.get('inner_metric_x').unit, 'Fen');
    assert.equal(n.skipped, 1, 'an entry without MetricItemInfo is no metric');
    for (const [mutate, pattern] of [
        [(c) => { c.data.ModuleInfo.ModuleId = '7600300037932597298'; }, /not the module asked for/],
        [(c) => { delete c.data.ModuleInfo.DataSetInfo.Identifier; }, /Identifier/],
        [(c) => { c.data.ModuleInfo.DataSetInfo.DataSetGroupInfos = {}; }, /not a list/],
        [(c) => { c.data.ModuleInfo.DataSetInfo.DataSetGroupInfos[0].MetricOrDimension[0].MetricItemInfo.Unit = '3'; }, /Unit/],
        [(c) => { c.data.ModuleInfo.DataSetInfo.DataSetGroupInfos = []; }, /lists no metric/],
    ]) {
        const c = capturedConfig();
        mutate(c);
        assert.throws(() => heatConfigFrom(c), (err) => err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), String(pattern));
    }
    assert.throws(() => resolveMetrics(conf, ['no_such_metric'], { given: true }), (err) => err.code === 'USAGE' && /does not list no_such_metric/.test(err.message));
    assert.throws(() => resolveMetrics(conf, ['no_such_metric']), (err) => err.code === 'SCHEMA_MISMATCH');
    assert.equal(resolveMetrics(conf, ['all']).length, 34);
});

test('a metric the configuration does not list: --metrics is a usage error, a default one is SCHEMA_MISMATCH — and the task list is never asked', async () => {
    const r = await go([...ARGS, '--metrics', 'stat_cost_for_roi2_assist,no_such_metric_assist'], freshHeat());
    assert.equal(r.code, 2);
    assert.match(r.err, /--metrics: the tab's column configuration does not list no_such_metric_assist/);
    assert.deepEqual(r.seen, [get(DETAIL_PATH), post(CONFIG_PATH)]);
    const missing = await go(ARGS, freshHeat({ configMutate: (c) => { c.data.ModuleInfo.DataSetInfo.DataSetGroupInfos[0].MetricOrDimension.splice(4, 1); } }));
    assert.equal(missing.code, 1);
    assert.match(missing.err, /SCHEMA_MISMATCH.*no longer lists the default metric stat_cost_for_roi2_assist/);
    assert.deepEqual(missing.seen, [get(DETAIL_PATH), post(CONFIG_PATH)]);
    for (const mode of ['error', 'garbled', 'other']) {
        const bad = await go(ARGS, freshHeat({ configMode: mode }));
        assert.equal(bad.code, 1, mode);
        assert.deepEqual(bad.seen, [get(DETAIL_PATH), post(CONFIG_PATH)], `${mode}: no list`);
    }
});

test('a plan that is not a 推直播间 plan is NOT_MODELLED after its detail alone; a plan the platform does not know is its error', async () => {
    const r = await go(['--id', PRODUCT], freshHeat());
    assert.equal(r.code, 1);
    assert.match(r.err, /NOT_MODELLED/);
    assert.match(r.err, /is not a 推直播间 plan \(marGoal 1\)/);
    assert.deepEqual(r.seen, [get(DETAIL_PATH)]);
    const gone = await go(['--id', '1000000000000000999'], freshHeat());
    assert.equal(gone.code, 1);
    assert.match(gone.err, /计划不存在/);
});

test('乘方推直播间计划（adlabScene 1）：读乘方列配置模块 7600300037932597298，列表体与全域同构、数据集为 overall_live_combine_heat，且不带 _origin_ajax_ 与 body 内 aavid（实抓 React 详情页形态）', async () => {
    const r = await go(['--id', OVERALL], freshHeat({ configMode: overallHeatConfig, tasks: { [OVERALL]: [task({ id: T1 })] } }));
    assert.equal(r.code, 0, r.err);
    const [conf] = sentTo(r, CONFIG_PATH);
    assert.deepEqual(JSON.parse(conf.body), { ModuleId: '7600300037932597298' });
    const [list] = listBodies(r).map((b) => JSON.parse(b));
    assert.deepEqual(Object.keys(list), ['UseNewChain', 'Params']);
    assert.equal(list.Params.SophonxDataSetKey, 'overall_live_combine_heat');
    assert.deepEqual(list.Params.AdFilter.AssistTaskFilter, { PrimaryAID: OVERALL, AssistTaskScene: 2 });
    assert.equal(Object.hasOwn(list.Params.AdFilter, 'AdlabScene'), false);
    assert.deepEqual(list.Params.ListAdsModules, [10, 31, 9, 30, 7, 36, 44]);
    const res = r.json();
    assert.equal(res.plan.adlabScene, 1);
    assert.equal(res.config.moduleId, '7600300037932597298');
    assert.equal(res.returned, 1);
    assert.equal(res.evidence.list.grade, 'A');
    // 全域计划的请求逐字不变
    const uni = await go(ARGS, freshHeat());
    assert.equal(uni.code, 0, uni.err);
    assert.deepEqual(JSON.parse(sentTo(uni, CONFIG_PATH)[0].body), { ModuleId: MODULE });
    assert.deepEqual(Object.keys(JSON.parse(listBodies(uni)[0])), ['_origin_ajax_', 'UseNewChain', 'Params', 'aavid']);
});

test('paging and completeness: page after page by the answer\'s total (number or text); no total → the short page ends it and a note says so; a total that the rows do not reach is not complete; a repeated row is not complete; --limit and --max-pages', async () => {
    const many = Array.from({ length: 23 }, (_, i) => task({ id: String(1800000000000001000n + BigInt(i)), createTime: String(1795001000 - i) }));
    for (const totalMode of ['number', 'string']) {
        const r = await go([...ARGS, '--page-size', '10'], freshHeat({ tasks: { [LIVE]: many }, totalMode }));
        assert.equal(r.code, 0, r.err);
        const res = r.json();
        assert.deepEqual([res.total, res.totalReported, res.returned, res.complete, res.pages], [23, true, 23, true, 3], totalMode);
        assert.deepEqual(listBodies(r).map((b) => JSON.parse(b).Params.PageParams), [{ Page: 1, PageSize: 10 }, { Page: 2, PageSize: 10 }, { Page: 3, PageSize: 10 }]);
    }
    for (const totalMode of ['absent', 'none']) {
        const r = await go([...ARGS, '--page-size', '10'], freshHeat({ tasks: { [LIVE]: many }, totalMode }));
        assert.equal(r.code, 0, r.err);
        const res = r.json();
        assert.deepEqual([res.total, res.totalReported, res.returned, res.complete, res.pages], [null, false, 23, true, 3], totalMode);
        assert.match(res.notes.join(' '), /carried no pagination\.totalNum/);
        assert.match(r.err, /carried no pagination\.totalNum/);
    }
    const ten = many.slice(0, 10);
    const exact = await go([...ARGS, '--page-size', '10'], freshHeat({ tasks: { [LIVE]: ten }, totalMode: 'absent' }));
    assert.equal(exact.json().pages, 2, 'a full page without a total is not the end: the next page (empty) confirms it');
    assert.equal(exact.json().complete, true);
    const more = await go([...ARGS, '--page-size', '10'], freshHeat({ tasks: { [LIVE]: many }, totalMode: 'more' }));
    assert.equal(more.json().complete, false, 'the rows never reach the answer\'s own total');
    // P3 — a total that lags behind the rows (千川 totals lag after a write: paging.mjs rule 5) keeps every row and says the listing is not complete; it is no error
    const over = await go(ARGS, freshHeat({ totalMode: 'over' }));
    assert.equal(over.code, 0, over.err);
    assert.deepEqual([over.json().returned, over.json().complete, over.json().readToEnd], [4, false, false]);
    assert.deepEqual(over.json().totalExceeded, { reported: 3, returned: 4 });
    assert.match(over.json().notes.join(' '), /the answer's own total \(3\) is below the rows it gave \(4\): 千川 totals lag behind a write/);
    const dup = await go([...ARGS, '--page-size', '10'], freshHeat({ tasks: { [LIVE]: [...many.slice(0, 15), many[3], ...many.slice(15)] } }));
    assert.equal(dup.json().complete, false);
    assert.deepEqual(dup.json().duplicateIds, [many[3].id]);
    const limited = await go([...ARGS, '--page-size', '10', '--limit', '5'], freshHeat({ tasks: { [LIVE]: many } }));
    assert.deepEqual([limited.json().returned, limited.json().complete, limited.json().pages], [5, false, 1]);
    const capped = await go([...ARGS, '--page-size', '10', '--max-pages', '2'], freshHeat({ tasks: { [LIVE]: many } }));
    assert.deepEqual([capped.json().returned, capped.json().complete, capped.json().pages], [20, false, 2]);
    const empty = await go(ARGS, freshHeat({ tasks: { [LIVE]: [] } }));
    assert.deepEqual([empty.json().total, empty.json().returned, empty.json().complete, empty.json().rows], [0, 0, true, []]);
    assert.equal(empty.json().rowShape, undefined);
});

test('P6 — the numbers are read where the tab reads them, and ABSENT IS UNKNOWN, NOT ZERO: keys the platform spells otherwise stop the read (SCHEMA_MISMATCH, never a column of nulls); a task with no stats entry is unknown and counted; a missing cell is unknown', async () => {
    const r = await go([...ARGS, '--metrics', 'total_prepay_and_pay_settle_roi2_1h_assist,stat_cost_for_roi2_assist'], freshHeat({
        figures: { [T1]: { total_prepay_and_pay_settle_roi2_1h_assist: [1.5, '1.50'], stat_cost_for_roi2_assist: [3, '3.00'] } },
        statsKeys: (name) => (name === 'total_prepay_and_pay_settle_roi2_1h_assist' ? 'totalPrepayAndPaySettleRoi21hAssist' : camelOf(name)),
    }));
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*no cell under the key the tab reads for total_prepay_and_pay_settle_roi2_1h_assist .*totalPrepayAndPaySettleRoi21hAssist.*no number is read as zero/);
    assert.equal(r.out, '', 'no result with a column of nulls');
    const all = await go(ARGS, freshHeat({ statsKeys: (name) => name.replace(/_/g, '') }));
    assert.equal(all.code, 1, 'the reviewer\'s probe: every key spelled otherwise');
    assert.match(all.err, /SCHEMA_MISMATCH/);
    const noStats = await go(ARGS, freshHeat({ noStats: [T1] }));
    assert.equal(noStats.code, 0, noStats.err);
    const res = noStats.json();
    const bare = res.rows.find((x) => x.id === T1);
    assert.equal(bare.statsSent, false);
    assert.deepEqual(bare.metrics.stat_cost_for_roi2_assist, { valueStr: null, value: null, controlType: null, label: '调控消耗', unit: 'Yuan', known: false });
    assert.deepEqual(bare.metricsUnknown, [...DEFAULT_METRICS]);
    assert.equal(res.tasksWithoutStats, 1);
    assert.match(res.notes.join(' '), /1 task has no entry in adStatsMap: its numbers are UNKNOWN \(known false\), not zero/);
    assert.match(noStats.err, /numbers are UNKNOWN/);
    assert.equal(res.rows.find((x) => x.id === T2).metrics.stat_cost_for_roi2_assist.known, true);
    const gap = await go(ARGS, freshHeat({ figures: { [T1]: { stat_cost_for_roi2_assist: [7, '7.00', 1] } } }));
    assert.equal(gap.code, 0, gap.err);
    const one = gap.json().rows.find((x) => x.id === T1);
    assert.deepEqual(one.metrics.stat_cost_for_roi2_assist, { valueStr: '7.00', value: 7, controlType: 1, label: '调控消耗', unit: 'Yuan', known: true }, 'value, valueStr and controlType as sent');
    assert.equal(one.metrics.total_pay_order_count_for_roi2_assist.known, false, 'no cell, no other key: unknown, not zero');
    assert.equal(one.metrics.total_prepay_and_pay_settle_roi2_1h_assist.known, false, 'no cell for 净成交ROI: unknown, not zero');
    assert.equal(one.metricsUnknown.length, 7);
    assert.match(gap.json().notes.join(' '), /lacks a cell for some asked metric \(metricsUnknown\): absent is unknown, not zero/);
    assert.match(heatTasks.help, /ABSENT IS UNKNOWN, NOT ZERO/);
});

test('MEMBERSHIP — the answer names no primary plan for a row: the plan itself among its rows is SCHEMA_MISMATCH; a row without its own material list (or empty material list with no task ops) or with another smartBidType is listed as not recognised, named, noted, and the listing is not called complete', async () => {
    const itself = await go(ARGS, freshHeat({ tasks: { [LIVE]: [task(), task({ id: LIVE })] } }));
    assert.equal(itself.code, 1);
    assert.match(itself.err, /SCHEMA_MISMATCH.*lists the plan 1000000000000000201 itself among its 素材追投 tasks: the platform did not apply AssistTaskFilter/);
    const OTHER_PLAN = '1000000000000000299';
    const T5 = '1800000000000000305';
    const state = freshHeat({
        tasks: {
            [LIVE]: [
                task(),
                task({ id: OTHER_PLAN, assistTaskInfoMap: undefined, operation: undefined }),
                task({ id: T2, smartBidType: 3 }),
                task({ id: T3, assistTaskInfoMap: undefined }),
                task({ id: T4, assistTaskInfoMap: { 2: { operation: { create: { visible: true, editable: true, reason: '' } } } } }),
                task({ id: T5 }), // genuine assist task with runningOps(), transient Module 30 empty materialList []
            ],
        },
        materials: { [OTHER_PLAN]: null, [T3]: [], [T4]: [], [T5]: [] },
    });
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.complete, res.readToEnd, res.unrecognised], [false, true, [OTHER_PLAN, T2, T3, T4]]);
    assert.deepEqual(res.incompleteBecause, ['4 row(s) are not 素材追投 tasks as the tab knows them']);
    const by = Object.fromEntries(res.rows.map((x) => [x.id, x]));
    assert.equal(by[T1].recognised, true);
    assert.equal(by[T5].recognised, true, 'genuine task with assistTaskInfoMap["2"].operation stays recognised when Module 30 transiently returns []');
    assert.deepEqual([by[OTHER_PLAN].recognised, by[OTHER_PLAN].notRecognisedBecause], [false, 'the answer carries no assistTaskMaterialInfoMap entry for it']);
    assert.equal(by[T2].notRecognisedBecause, 'its smartBidType is 3, neither 0 (控成本追投) nor 7 (放量追投)');
    assert.equal(by[T3].notRecognisedBecause, 'its material list is empty');
    assert.equal(by[T4].notRecognisedBecause, 'its material list is empty');
    assert.match(res.notes.join(' '), /1 recognised task carried an empty material list/);
    assert.match(r.err, /NOT A 素材追投 TASK AS THE TAB KNOWS ONE: 4 rows of the answer/);

    // 全部行都是真实任务且平台 Module 30 偶发全部返回空数组 []：列表仍 complete: true
    const allEmpty = await go(ARGS, freshHeat({ materials: { [T1]: [], [T2]: [], [T3]: [], [T4]: [] } }));
    assert.equal(allEmpty.code, 0, allEmpty.err);
    assert.equal(allEmpty.json().complete, true);
    assert.equal(allEmpty.json().unrecognised, undefined);
    assert.match(allEmpty.json().notes.join(' '), /4 recognised tasks carried an empty material list/);
});

test('an answer of another shape is SCHEMA_MISMATCH, never an empty list or a guess', async () => {
    const ok = (data) => ({ status_code: 0, message: 'success', data });
    const cases = [
        [() => ok({ pagination: { totalNum: 1 } }), /adInfos/],
        [(b, page) => ok({ adInfos: page.map((x) => ({ ...x, id: 1800000000000000301 })) }), /"id" is a number/],
        [(b, page) => ok({ adInfos: page, adStatsMap: { [page[0].id]: { metrics: { statCostForRoi2Assist: 25.3 } } } }), /not a cell/],
        [(b, page) => ok({ adInfos: page, adStatsMap: [] }), /"adStatsMap" is a list/],
        [(b, page) => ok({ adInfos: page.map((x) => ({ ...x, assistTaskInfoMap: [] })) }), /"assistTaskInfoMap" is a list/],
        [(b, page) => ok({ adInfos: page.map((x) => ({ ...x, assistTaskInfoMap: { 2: { operation: { finish: { visible: 'yes' } } } } })) }), /finish\.visible is text/],
        [(b, page) => ok({ adInfos: page.map((x) => ({ ...x, operation: { editOperation: { editable: 1 } } })) }), /editOperation\.editable/],
        [(b, page) => ok({ adInfos: page.map((x) => ({ ...x, budget: 12.5 })) }), /"budget" is a number, not digits/],
        [(b, page) => ok({ adInfos: page.map((x) => ({ ...x, adDeliveryType: '0' })) }), /"adDeliveryType" is text/],
        [(b, page) => ok({ adInfos: page, assistTaskMaterialInfoMap: { [page[0].id]: { materialId: 1 } } }), /not a list/],
        [(b, page) => ok({ adInfos: page, pagination: { totalNum: 'many' } }), /totalNum/],
        [() => ({ status_code: 40002, message: '任务列表获取失败' }), /PLATFORM_ERROR|任务列表获取失败/],
    ];
    for (const [listMode, pattern] of cases) {
        const r = await go(ARGS, freshHeat({ listMode }));
        assert.equal(r.code, 1, String(pattern));
        assert.match(r.err, pattern);
        assert.equal(r.out, '', 'no result');
    }
});

test('--raw keeps each task as sent with its entry of each map; --fields and --format ndjson cut and stream the projected rows', async () => {
    const r = await go([...ARGS, '--raw'], freshHeat());
    assert.equal(r.code, 0, r.err);
    const first = r.json().rows[0];
    assert.deepEqual(Object.keys(first), ['ad', 'materialList', 'stats', 'suggestedRoi2Goal']);
    assert.equal(first.ad.id, T1);
    assert.deepEqual(first.stats.metrics.statCostForRoi2Assist, { value: 25.3, valueStr: '25.30' });
    const cut = await go([...ARGS, '--fields', 'id,status.name,metrics.stat_cost_for_roi2_assist.valueStr,metrics.total_pay_order_count_for_roi2_assist.value'], freshHeat());
    assert.equal(cut.code, 0, cut.err);
    assert.deepEqual(cut.json().rows[0], { id: T1, 'status.name': '调控中', 'metrics.stat_cost_for_roi2_assist.valueStr': '25.30', 'metrics.total_pay_order_count_for_roi2_assist.value': 0 });
    // (a stand-in for stdout that calls back as a Writable does: --format ndjson waits for each page's lines to have left before it asks for the next page)
    const factory = pageFactory(heatPlatform(freshHeat()));
    const out = [];
    const code = await main(['qianchuan', 'heat-tasks', ...ARGS, '--format', 'ndjson', '--fields', 'id,bidYuan'], {
        stdout: { write: (text, cb) => { out.push(text); cb?.(null); return true; } }, stderr: { write() {} }, env: {}, makeTransport: factory.make, commands: { qianchuan: { 'heat-tasks': heatTasks } },
    });
    assert.equal(code, 0);
    const lines = out.join('').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.slice(0, 4), [{ id: T1, bidYuan: '30' }, { id: T2, bidYuan: null }, { id: T3, bidYuan: null }, { id: T4, bidYuan: '30' }]);
    assert.equal(lines[4]._summary.command, 'heat-tasks');
});

test('readHeatTasks for the writes and the create\'s read-back: a config and a plan passed in are reused (only the list is asked), byId holds the projected and the raw row; the body helper refuses what the tab never sends', async () => {
    const state = freshHeat();
    const factory = pageFactory(heatPlatform(state));
    const t = factory.make(SITES.qianchuan);
    const account = { aavid: AAVID, gfversion: '1.0.0.1' };
    const first = await readHeatTasks(t, account, { planId: LIVE, day: DAY, status: 'all-including-deleted' });
    assert.deepEqual(seenOf(factory), [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)]);
    assert.equal(first.byId.size, 4);
    assert.deepEqual(Object.keys(findHeatTask(first, T4)), ['row', 'raw']);
    assert.equal(findHeatTask(first, T4).row.status.group, 'ended');
    assert.equal(findHeatTask(first, T4).raw.ad.adDeliveryType, 51);
    assert.equal(findHeatTask(first, OTHER), null);
    const again = await readHeatTasks(t, account, { planId: LIVE, day: DAY, status: 'all-including-deleted', config: first.config, plan: first.plan });
    assert.deepEqual(seenOf(factory), [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH), post(LIST_PATH)], 'a read-back asks the list only');
    assert.equal(again.returned, 4);
    await assert.rejects(() => readHeatTasks(t, account, { planId: LIVE, day: DAY, plan: { id: LIVE, marGoal: 1, adlabScene: 0 } }), TypeError);
    await assert.rejects(() => readHeatTasks(t, account, { planId: LIVE, day: DAY, status: 'ended' }), TypeError);
    t.close();
    assert.throws(() => heatListBody({ aavid: AAVID, dataSetKey: DATASET, planId: LIVE, day: DAY, metrics: [], page: 1, pageSize: 100 }), /metrics/);
    assert.throws(() => heatListBody({ aavid: AAVID, dataSetKey: DATASET, planId: LIVE, day: DAY, metrics: ['x_a'], page: 1, pageSize: 30 }), /pageSize/);
    assert.throws(() => heatListBody({ aavid: AAVID, dataSetKey: DATASET, planId: LIVE, day: DAY, metrics: ['x_a'], page: 1, pageSize: 10, statusFilter: 27 }), /statusFilter/);
    assert.throws(() => heatListBody({ aavid: AAVID, dataSetKey: DATASET, planId: LIVE, day: DAY, metrics: ['x_a'], page: 1, pageSize: 10, taskIds: [] }), /taskIds/);
    assert.throws(() => heatListBody({ aavid: AAVID, dataSetKey: DATASET, planId: LIVE, day: DAY, metrics: ['x_a'], page: 1, pageSize: 10, taskIds: ['bad'] }), /taskIds/);
    assert.throws(() => heatListBody({ aavid: AAVID, dataSetKey: DATASET, planId: LIVE, day: DAY, metrics: ['x_a'], page: 1, pageSize: 10, search: '' }), /search/);
    const withFilters = heatListBody({ aavid: AAVID, dataSetKey: DATASET, planId: LIVE, day: DAY, metrics: ['x_a'], page: 1, pageSize: 10, taskIds: [T1, T2], search: '测试任务' });
    assert.deepEqual(withFilters.Params.AdFilter.AssistTaskFilter, { PrimaryAID: LIVE, AssistTaskScene: 2, AssistTaskIDs: [T1, T2] });
    assert.deepEqual(withFilters.Params.SearchFilter, { Type: 1, Keyword: '测试任务' });
    assert.deepEqual(PAGE_SIZES, [10, 20, 50, 100]);
    assert.deepEqual(LIST_MODULES, [10, 31, 9, 30, 7, 36, 44]);
    assert.deepEqual(Object.fromEntries(Object.entries(STATUS_FILTERS).map(([k, v]) => [k, v.code])), {
        'all-including-deleted': 30, running: 28, 'paused-manual': 4, 'paused-uni-prom': 26, 'paused-task-budget': 11, 'paused-balance': 10, 'paused-account-budget': 22, 'paused-room-off': 20,
        'paused-system': 23, failed: 16, deleted: 1,
    });
    assert.equal(goalCode({ smartBidType: 0, externalAction: 169, deepExternalAction: 576, deepBidType: 0 }), 576);
    assert.equal(goalCode({ smartBidType: 0, externalAction: 169, deepExternalAction: 326, deepBidType: 2 }), 169, '326 without deepBidType MIN reads back as 直播间成交 (the edit modal\'s rule)');
    assert.equal(goalCode({ smartBidType: 7, externalAction: 169, deepExternalAction: 0, deepBidType: 0 }), null);
});

test('another login than the one expected is 79 and nothing but the identity request is sent; the account and the shop never reach the output', async () => {
    const r = await go([...ARGS, '--expect-shop-id', SHOP], freshHeat({ shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, [IDENTITY]);
    const ok = await go([...ARGS, '--expect-shop-id', SHOP], freshHeat());
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.seen, [IDENTITY, get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)]);
    noSecrets(ok);
});

// ---- the audit of 2026-12-14 ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('a cell that carries neither a valueStr nor a value (an empty object) is UNKNOWN, not known: listed in metricsUnknown; a cell { value: 0, valueStr: "-" } stays known as sent', async () => {
    const base = freshHeat();
    const r = await go(ARGS, freshHeat({
        listMode: (body, page) => ({
            status_code: 0, message: 'success',
            data: {
                adInfos: page,
                adStatsMap: Object.fromEntries(page.map((tk) => [tk.id, {
                    metrics: Object.fromEntries(body.Params.Metrics.map((m) => [camelOf(m), tk.id === T1 && m === 'stat_cost_for_roi2_assist' ? {}
                        : tk.id === T1 && m === 'click_cnt_for_roi2_assist' ? { controlType: 2 } : { value: 0, valueStr: '-' }])),
                }])),
                assistTaskMaterialInfoMap: Object.fromEntries(page.map((tk) => [tk.id, materialsOf(base, tk.id)])), pagination: { totalNum: page.length },
            },
        }),
    }));
    assert.equal(r.code, 0, r.err);
    const one = r.json().rows.find((x) => x.id === T1);
    assert.deepEqual(one.metrics.stat_cost_for_roi2_assist, { valueStr: null, value: null, controlType: null, label: '调控消耗', unit: 'Yuan', known: false });
    assert.deepEqual(one.metrics.click_cnt_for_roi2_assist, { valueStr: null, value: null, controlType: 2, label: '调控点击次数', unit: 'None', known: false }, 'a controlType alone is no number');
    assert.deepEqual(one.metricsUnknown, ['stat_cost_for_roi2_assist', 'click_cnt_for_roi2_assist']);
    assert.equal(one.unmatchedMetricKeys, undefined, 'the empty cell\'s key is the asked metric\'s own');
    assert.deepEqual(one.metrics.show_cnt_for_roi2_assist, { valueStr: '-', value: 0, controlType: null, label: '调控展示次数', unit: 'None', known: true }, 'what the platform sent, as sent');
    assert.equal(r.json().rows.find((x) => x.id === T2).metricsUnknown, undefined);
    assert.match(r.json().notes.join(' '), /1 task lacks a cell for some asked metric/);
});

test('--limit: the counts and the notes are of the rows RETURNED, not of the whole page that was read', async () => {
    const state = () => freshHeat({ materials: { [T4]: null }, noStats: [T3] });
    const whole = await go(ARGS, state());
    assert.deepEqual([whole.json().returned, whole.json().unrecognised, whole.json().tasksWithoutStats], [4, [T4], 1]);
    const limited = await go([...ARGS, '--limit', '1'], state());
    assert.equal(limited.code, 0, limited.err);
    const res = limited.json();
    assert.deepEqual(res.rows.map((x) => x.id), [T1]);
    assert.deepEqual([res.returned, res.complete, res.tasksWithoutStats], [1, false, 0]);
    assert.equal(res.unrecognised, undefined, 'T4 was read but not returned');
    assert.deepEqual(res.incompleteBecause, ['the listing was not read to its end, or its rows and its total disagree']);
    assert.doesNotMatch((res.notes ?? []).join(' ') + limited.err, /NOT A 素材追投 TASK|no entry in adStatsMap/);
    const three = await go([...ARGS, '--limit', '3'], state());
    assert.deepEqual([three.json().tasksWithoutStats, three.json().unrecognised], [1, undefined], 'T3 is among the three returned, T4 is not');
    // a write's reader gives no limit: byId holds every row read
    const t = pageFactory(heatPlatform(state())).make(SITES.qianchuan);
    try {
        const listing = await readHeatTasks(t, { aavid: AAVID, gfversion: '1.0.0.1' }, { planId: LIVE, day: DAY, status: 'all-including-deleted', limit: 1 });
        assert.equal(listing.byId.size, 4);
        assert.notEqual(findHeatTask(listing, T4), null);
    } finally { t.close(); }
});
