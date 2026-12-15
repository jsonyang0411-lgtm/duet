import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as searchBoostTasks from '../src/commands/qianchuan/search-boost-tasks.mjs';
import {
    DEFAULT_METRICS, LIST_MODULES, MODULE_ID, PAGE_SIZES, searchBoostConfigFrom, searchBoostListBody,
} from '../src/commands/qianchuan/search-boost-common.mjs';
import { LIST_OUTPUT_OPTIONS } from '../src/list-output.mjs';
import { main } from '../src/cli.mjs';
import { pageFactory } from './qianchuan-write-helpers.mjs';
import {
    AAVID, CONFIG_NAMES, CONFIG_PATH, DATASET, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, MODULE, OTHER_SHOP, OVERALL, PRODUCT, SHOP, T1, T2, T3,
    capturedSearchBoostConfig, freshSearchBoost, get, makeSearchBoostGo, noSecrets, post, searchBoostPlatform, searchTask, sentTo, today,
} from './qianchuan-search-boost-helpers.mjs';

const go = makeSearchBoostGo(searchBoostTasks, 'search-boost-tasks');
const ARGS = ['--id', LIVE];
const DAY = today();

const defaultListText = (over = {}) => {
    const { page = 1, pageSize = 100, metrics = DEFAULT_METRICS, adFilter = '', having = '', search = '', day = DAY } = over;
    return `{"_origin_ajax_":1,"UseNewChain":true,"Params":{"SophonxDataSetKey":"${DATASET}","AdFilter":{"MarGoal":2${adFilter},"DataTimeRange":{"StartTime":"${day} 00:00:00","EndTime":"${day} 23:59:59"},`
        + `"AssistTaskFilter":{"PrimaryAID":"${LIVE}","AssistTaskScene":3}},"OrderBy":{"Type":2,"Field":"create_time"},"PageParams":{"Page":${page},"PageSize":${pageSize}},`
        + `"Metrics":${JSON.stringify(metrics)},"ListAdsModules":[10,31,39,36]${having}${search}},"aavid":"${AAVID}"}`;
};

test('help contract and LIST_OPTIONS sharing match repository rules', () => {
    const first = searchBoostTasks.help.split('\n')[0];
    assert.match(first, /^dy qianchuan search-boost-tasks — .+ \(read only\)$/);
    assert.equal(searchBoostTasks.options.fields, LIST_OUTPUT_OPTIONS.fields);
    assert.equal(searchBoostTasks.options.format, LIST_OUTPUT_OPTIONS.format);
    assert.equal(Object.hasOwn(searchBoostTasks.options, 'execute'), false);
    assert.match(searchBoostTasks.help, /--fields <[^>]+>/);
    assert.match(searchBoostTasks.help, /--format <f>/);
    assert.match(searchBoostTasks.help, /ndjson/);
    assert.match(searchBoostTasks.help, new RegExp(MODULE_ID));
    assert.deepEqual(LIST_MODULES, [10, 31, 39, 36]);
    assert.deepEqual(PAGE_SIZES, [10, 20, 50, 100]);
});

test('usage errors come first before any transport is created', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', 'abc'], /not an id/],
        [['--id', `${LIVE},${PRODUCT}`], /at most 1/],
        [[...ARGS, '--date', '2026-13-01'], /--date must be a date/],
        [[...ARGS, '--date', '2999-01-01'], /--date is after today/],
        [[...ARGS, '--status', 'unknown'], /--status must be one of/],
        [[...ARGS, '--spent', 'maybe'], /--spent must be one of/],
        [[...ARGS, '--search', '   '], /--search must be non-empty/],
        [[...ARGS, '--metrics', ''], /--metrics needs/],
        [[...ARGS, '--metrics', 'Bad-Metric'], /is not a metric name/],
        [[...ARGS, '--page-size', '30'], /--page-size must be one of 10, 20, 50, 100/],
        [[...ARGS, '--aavid', 'notdigits'], /--aavid must be digits/],
        [[...ARGS, '--execute'], /unknown option --execute/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshSearchBoost(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('REQUEST FIDELITY: config request and Scene 3 list-required body match 2026-12-03 capture byte-for-byte', async () => {
    const r = await go(ARGS, freshSearchBoost());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)]);
    const [conf] = sentTo(r, CONFIG_PATH);
    assert.equal(conf.body, `{"ModuleId":"${MODULE}"}`);
    assert.deepEqual(conf.query, { aavid: AAVID, gfversion: '1.0.0.1' });
    const [list] = sentTo(r, LIST_PATH);
    assert.equal(list.body, defaultListText());
    noSecrets(r);
});

test('filter fidelity: status, spent, search, date, page-size and metrics', async () => {
    const cases = [
        [['--status', 'running'], defaultListText({ adFilter: ',"AdStatusFilterType":28' })],
        [['--status', 'all-including-deleted'], defaultListText({ adFilter: ',"AdStatusFilterType":30' })],
        [['--status', 'paused-manual'], defaultListText({ adFilter: ',"AdStatusFilterType":4' })],
        [['--spent', 'yes'], defaultListText({ having: ',"HavingFilter":{"IsZero":false,"Metric":"stat_cost_for_roi2_assist"}' })],
        [['--spent', 'no'], defaultListText({ having: ',"HavingFilter":{"IsZero":true,"Metric":"stat_cost_for_roi2_assist"}' })],
        [['--search', '抢首屏'], defaultListText({ search: ',"SearchFilter":{"Type":1,"Keyword":"抢首屏"}' })],
        [['--date', '2026-11-20'], defaultListText({ day: '2026-11-20' })],
        [['--page-size', '20'], defaultListText({ pageSize: 20 })],
        [['--metrics', 'stat_cost_for_roi2_assist,total_prepay_and_pay_settle_roi2_1h_assist'], defaultListText({ metrics: ['stat_cost_for_roi2_assist', 'total_prepay_and_pay_settle_roi2_1h_assist'] })],
        [['--metrics', 'all'], defaultListText({ metrics: CONFIG_NAMES })],
    ];
    for (const [extra, expectedBody] of cases) {
        const r = await go([...ARGS, ...extra], freshSearchBoost());
        assert.equal(r.code, 0, `${extra.join(' ')}: ${r.err}`);
        assert.equal(sentTo(r, LIST_PATH)[0].body, expectedBody, extra.join(' '));
    }
});

test('row projection extracts status, adOptType, budget, ROI goal, compensate, operations and metrics accurately', async () => {
    const r = await go(ARGS, freshSearchBoost());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.command, 'search-boost-tasks');
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.equal(res.evidence.configuration.grade, 'A');
    assert.equal(res.evidence.list.grade, 'A');
    const [t1, t2, t3] = [T1, T2, T3].map((id) => res.rows.find((row) => row.id === id));
    assert.equal(t1.adOptType, 0);
    assert.equal(t1.budgetYuan, '200');
    assert.equal(t1.ecpRoi2Goal, 5.8);
    assert.equal(t1.roiGoalText, '5.8');
    assert.equal(t1.goal.externalAction, 169);
    assert.equal(t1.goal.deepExternalAction, 576);
    assert.equal(t1.compensate.status, 2);
    assert.equal(t1.operations.pause.visible, true);
    assert.equal(t1.editOperation.editable, true);
    assert.equal(t1.roi2GoalOperation.editable, true);
    assert.equal(t1.recognised, true);
    assert.equal(t1.metrics.stat_cost_for_roi2_assist.valueStr, '16.50');
    assert.equal(t1.metrics.total_prepay_and_pay_settle_roi2_1h_assist.valueStr, '25.45');
    assert.equal(t1.metrics.show_cnt_for_roi2_assist.valueStr, '120');
    assert.equal(t1.metrics.click_cnt_for_roi2_assist.valueStr, '12');

    assert.equal(t2.status.code, 5);
    assert.equal(t2.status.detail, '手动暂停');
    assert.equal(t2.adOptType, 1);
    assert.equal(t2.roiGoalText, '4.8');
    assert.equal(t2.operations.start.visible, true);

    assert.equal(t3.status.group, 'ended');
});

test('a non-live plan is refused as NOT_MODELLED before asking config or list', async () => {
    const r = await go(['--id', PRODUCT], freshSearchBoost());
    assert.equal(r.code, 1);
    assert.match(r.err, /NOT_MODELLED/);
    assert.match(r.err, /not a 推直播间 plan/);
    assert.deepEqual(r.seen, [get(DETAIL_PATH)]);
});

test('乘方推直播间计划（adlabScene 1）：读乘方列配置模块 7661915318016770074，列表体与全域同构、数据集 overall_live_roi2_grab_first_screen_list，不带 _origin_ajax_ 与 body 内 aavid（2026-12-15 实抓）', async () => {
    const configMode = (body) => {
        const conf = capturedSearchBoostConfig();
        conf.data.ModuleInfo.ModuleId = body.ModuleId;
        conf.data.ModuleInfo.DataSetInfo.Identifier = body.ModuleId === '7661915318016770074' ? 'overall_live_roi2_grab_first_screen_list' : DATASET;
        return conf;
    };
    const r = await go(['--id', OVERALL], freshSearchBoost({ configMode, tasks: { [OVERALL]: [searchTask({ id: T1 })] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(sentTo(r, CONFIG_PATH)[0].body), { ModuleId: '7661915318016770074' });
    const list = JSON.parse(sentTo(r, LIST_PATH)[0].body);
    assert.deepEqual(Object.keys(list), ['UseNewChain', 'Params']);
    assert.equal(list.Params.SophonxDataSetKey, 'overall_live_roi2_grab_first_screen_list');
    assert.deepEqual(list.Params.AdFilter.AssistTaskFilter, { PrimaryAID: OVERALL, AssistTaskScene: 3 });
    assert.deepEqual(list.Params.ListAdsModules, [10, 31, 39, 36]);
    const res = r.json();
    assert.equal(res.returned, 1);
    assert.match(res.evidence.list.basis, /乘方 detail page/);
});

test('primary plan id appearing in adInfos throws SCHEMA_MISMATCH; wrong-scene row is marked unrecognised', async () => {
    const leaked = freshSearchBoost({ tasks: { [LIVE]: [searchTask({ id: LIVE })] } });
    const r1 = await go(ARGS, leaked);
    assert.equal(r1.code, 1);
    assert.match(r1.err, /SCHEMA_MISMATCH.*AssistTaskFilter/);

    const wrongScene = freshSearchBoost({
        tasks: { [LIVE]: [searchTask({ id: T1, assistTaskInfoMap: { 2: { operation: {} } } })] },
    });
    const r2 = await go(ARGS, wrongScene);
    assert.equal(r2.code, 0, r2.err);
    const res = r2.json();
    assert.equal(res.complete, false);
    assert.deepEqual(res.unrecognised, [T1]);
    assert.equal(res.rows[0].recognised, false);
    assert.match(res.rows[0].notRecognisedBecause, /without scene 3/);
});

test('absent stats stay unknown (known: false), while mismatched metric keys fail strictNumbers with SCHEMA_MISMATCH', async () => {
    const noStats = freshSearchBoost({ noStats: [T1] });
    const r1 = await go(ARGS, noStats);
    assert.equal(r1.code, 0, r1.err);
    const row = r1.json().rows.find((x) => x.id === T1);
    assert.equal(row.statsSent, false);
    assert.equal(row.metrics.stat_cost_for_roi2_assist.known, false);
    assert.equal(row.metrics.stat_cost_for_roi2_assist.value, null);

    const badKeys = freshSearchBoost({ statsKeys: (m) => `wrong_${m}` });
    const r2 = await go(ARGS, badKeys);
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH/);
});

test('multi-page listing, --raw, --fields, --format ndjson and identity guard (79) work end to end', async () => {
    const many = Array.from({ length: 15 }, (_, i) => searchTask({ id: String(1800000000000000600n + BigInt(i)), name: `任务${i}` }));
    const r = await go([...ARGS, '--page-size', '10'], freshSearchBoost({ tasks: { [LIVE]: many } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().returned, 15);
    assert.equal(r.json().pages, 2);

    const rawRes = await go([...ARGS, '--raw'], freshSearchBoost());
    assert.equal(rawRes.code, 0, rawRes.err);
    assert.ok(rawRes.json().rows[0].ad);

    const factory = pageFactory(searchBoostPlatform(freshSearchBoost()));
    const out = [];
    const code = await main(['qianchuan', 'search-boost-tasks', ...ARGS, '--fields', 'id,roiGoalText,budgetYuan', '--format', 'ndjson'], {
        stdout: { write: (text, cb) => { out.push(text); cb?.(null); return true; } },
        stderr: { write() {} },
        env: {},
        makeTransport: factory.make,
        commands: { qianchuan: { 'search-boost-tasks': searchBoostTasks } },
    });
    assert.equal(code, 0);
    const lines = out.join('').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 4);
    assert.deepEqual(Object.keys(lines[0]).sort(), ['budgetYuan', 'id', 'roiGoalText']);
    assert.equal(lines[3]._summary.command, 'search-boost-tasks');

    const badId = await go([...ARGS, '--expect-shop-id', OTHER_SHOP], freshSearchBoost());
    assert.equal(badId.code, 79);
    assert.deepEqual(badId.seen, [IDENTITY]);
});

test('config mismatch / unknown metric / list body guardrails throw cleanly', async () => {
    const otherMod = await go(ARGS, freshSearchBoost({ configMode: 'other' }));
    assert.equal(otherMod.code, 1);
    assert.match(otherMod.err, /SCHEMA_MISMATCH.*ModuleId/);

    const unknownMetric = await go([...ARGS, '--metrics', 'not_a_real_metric'], freshSearchBoost());
    assert.equal(unknownMetric.code, 2);
    assert.match(unknownMetric.err, /does not list not_a_real_metric/);
    assert.equal(sentTo(unknownMetric, LIST_PATH).length, 0);

    assert.throws(() => searchBoostConfigFrom({ data: { ModuleInfo: { ModuleId: MODULE, DataSetInfo: { Identifier: DATASET, DataSetGroupInfos: [] } } } }), /no metric/);
    assert.throws(() => searchBoostListBody({ aavid: AAVID, dataSetKey: DATASET, planId: 'bad', day: DAY, metrics: DEFAULT_METRICS, page: 1, pageSize: 100 }), /planId/);
});
