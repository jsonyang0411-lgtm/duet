import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as reportExportConfig from '../src/commands/qianchuan/report-export-config.mjs';
import {
    EXPORT_FRAME_ID, EXPORT_TYPES, TASK_CENTER_TAG, exportBody, exportChoices, exportOrderBy, exportWindow, moduleConfig,
} from '../src/commands/qianchuan/report-common.mjs';
import {
    CONTEXT, NOW, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// The long-time export's building blocks (QC-15): the module-configuration read, the derivation of the dataset and the metrics, the page's own date and choice rules, and
// the request body the 新建任务 dialog builds. GRADE B — the dialog's front-end code; the module configuration's SHAPE is captured for other modules. Every id, name and
// number is made up; each field of an entry has its own value.

const COMMANDS = { qianchuan: { 'report-export-config': reportExportConfig } };
const CONFIG_PATH = '/ad/api/data/v1/common/getUserConfAndDataSet';
const DATASET = 'qianchuan_common_ad_long_time_stats';
const A = '5550001';

const entry = (name, over = {}) => ({ Name: name, NameZh: `${name}中文`, MetricItemInfo: { Unit: 1 }, SupportDownload: true, AsDefault: false, ...over });
const GROUPS = [
    { GroupKey: 'g1', GroupNameZh: '基础', MetricOrDimension: [entry('stat_cost_for_roi2'), { Name: 'ecp_app_id', NameZh: '下单平台' }] },
    {
        GroupKey: 'g2', GroupNameZh: '成交',
        Groups: [
            { GroupKey: 'g2a', MetricOrDimension: [entry('pay_order_count')] },
            { GroupKey: 'g2b', MetricOrDimension: [entry('total_pay_order_gmv', { SupportDownload: false })] },
        ],
        MetricOrDimension: [entry('ignored_own_list')],
    },
];
const config = (groups = GROUPS, key = DATASET) => ({
    status_code: 0, message: 'success', data: { ModuleInfo: { ModuleId: '7418098267902181426', DataSetInfo: { Identifier: key, Name: '测试数据集', App: 'qc', DataSetGroupInfos: groups } } },
});
const run = (argv, fake) => runWith(['qianchuan', 'report-export-config', ...argv], fake, COMMANDS, { now: NOW });
const PLAN_ARGS = ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-20'];

test('report-export-config: the read is the dialog\'s — POST getUserConfAndDataSet { ModuleId, aavid } with the module of the chosen type, the account in the query as well', async () => {
    for (const [type, moduleId] of [['overall', '7418098267902181426'], ['standard', '7315033784376623131']]) {
        const fake = fakeTransport(() => config());
        const r = await run(['--type', type], fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        const req = fake.sent[0];
        assert.equal(req.method, 'POST');
        assert.equal(pathOf(req), CONFIG_PATH);
        assert.deepEqual(queryOf(req), { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion });
        assert.equal(req.body, JSON.stringify({ ModuleId: moduleId, aavid: CONTEXT.aavid }), 'the body is the module and — as the last key — the account');
        assert.deepEqual(r.json().type, { key: type, label: EXPORT_TYPES[type].label, moduleId });
        assertClosed(fake);
    }
});

test('report-export-config: the dataset key and the metrics are derived as the dialog derives them — a group\'s subgroups win over its own list, dimensions are left out, duplicates are counted', async () => {
    const fake = fakeTransport(() => config());
    const r = await run(['--type', 'overall'], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.dataSetKey, DATASET);
    assert.deepEqual(res.metrics, ['stat_cost_for_roi2', 'pay_order_count', 'total_pay_order_gmv']);
    assert.deepEqual([res.metricCount, res.entries, res.notDownloadable, res.duplicateMetrics], [3, 4, 1, 0]);
    assert.equal(res.plan, null);
    assert.deepEqual(res.choices, { types: ['overall', 'standard'], grains: ['day', 'total'], goals: ['live', 'product'] });
    assert.doesNotMatch(r.out, /ignored_own_list|ecp_app_id"/, 'an entry of a group that has subgroups is not read, and a dimension is not a metric');
    const short = await run(['--type', 'overall', '--no-metrics'], fakeTransport(() => config()));
    assert.equal(short.json().metrics, undefined);
    assert.equal(short.json().metricCount, 3);
    // a name that two groups both list is sent twice by the page: counted, not removed
    const dup = moduleConfig(config([{ GroupKey: 'a', MetricOrDimension: [entry('x1')] }, { GroupKey: 'b', MetricOrDimension: [entry('x1'), entry('x2')] }]), 'x');
    assert.deepEqual([dup.metrics, dup.duplicateMetrics], [['x1', 'x1', 'x2'], 1]);
    // MetricItemInfo is read for truthiness, as the page does: an empty object counts, null / 0 / "" / false do not
    const truth = moduleConfig(config([{ GroupKey: 'a', MetricOrDimension: [entry('t1', { MetricItemInfo: {} }), entry('t2', { MetricItemInfo: null }), entry('t3', { MetricItemInfo: 0 }), entry('t4', { MetricItemInfo: '' }), entry('t5', { MetricItemInfo: 1 })] }]), 'x');
    assert.deepEqual(truth.metrics, ['t1', 't5']);
});

test('report-export-config: the request an export would send, from the page\'s own rules — every combination of type, grain and goal', () => {
    const window = { startTime: '2026-09-01 00:00:00', endTime: '2026-09-20 23:59:59' };
    const metrics = ['stat_cost_for_roi2', 'pay_order_count'];
    const build = (type, grain, goal) => exportBody({ aavid: A, dataSetKey: DATASET, metrics, type, grain, goal, window });
    const conditions = (body) => body.Filters.Conditions;
    // 全域投放 · 分天 · 推直播间
    const a = build('overall', 'day', 'live');
    assert.deepEqual(a.Dimensions, ['ecp_app_id', 'stat_time_day', 'anchor_show_id', 'marketing_goal']);
    assert.deepEqual(conditions(a), [
        { Field: 'advertiser_id', Values: A, Operator: 7 }, { Field: 'marketing_goal', Values: ['2'], Operator: 7 },
        { Field: 'adlab_mode', Values: ['1'], Operator: 7 }, { Field: 'pricing_category', Values: ['2'], Operator: 7 },
    ]);
    assert.equal(JSON.stringify(a.OrderBy), '[{"Type":2,"Field":"stat_time_day"}]', 'an OrderBy element is { Type, Field } in that order: the page\'s OrderBy class assigns Type, then Field (tools index~28.939a8b93.js @53387; the dialog calls setOrderBy(field, "Desc") @57875)');
    assert.equal(typeof conditions(a)[0].Values, 'string', 'the advertiser condition carries the account as TEXT, as the page does (`searchParams.get("aavid")`)');
    // 全域投放 · 分天 · 推商品
    const b = build('overall', 'day', 'product');
    assert.deepEqual(b.Dimensions, ['ecp_app_id', 'stat_time_day', 'marketing_goal', 'ad_id']);
    assert.deepEqual(conditions(b)[1], { Field: 'marketing_goal', Values: ['1'], Operator: 7 });
    // 全域投放 · 汇总
    const c = build('overall', 'total', 'live');
    assert.deepEqual(c.Dimensions, ['ecp_app_id', 'anchor_show_id', 'marketing_goal']);
    assert.equal(JSON.stringify(c.OrderBy), '[{"Type":2,"Field":"stat_cost_for_roi2"}]');
    assert.deepEqual(build('overall', 'total', 'product').Dimensions, ['ecp_app_id', 'marketing_goal', 'ad_id']);
    // 标准投放: no goal, the module's own condition, and ordering only for 分天
    const d = build('standard', 'day', null);
    assert.deepEqual(d.Dimensions, ['marketing_goal', 'anchor_show_id', 'ad_id', 'ecp_app_id', 'stat_time_day']);
    assert.deepEqual(conditions(d), [{ Field: 'advertiser_id', Values: A, Operator: 7 }, { Field: 'pricing_category', Operator: 7, Values: ['2'] }]);
    assert.equal(JSON.stringify(d.OrderBy), '[{"Type":2,"Field":"stat_time_day"}]');
    const e = build('standard', 'total', null);
    assert.equal(Object.hasOwn(e, 'OrderBy'), false, 'nothing to sort a standard summary by: no OrderBy key');
    assert.deepEqual(exportOrderBy({ type: 'standard', grain: 'total' }), []);
    // the parts every export shares, and the body's key order (the page's builder assigns in this order; aavid is last)
    for (const body of [a, b, c, d, e]) {
        assert.equal(body.DataSetKey, DATASET);
        assert.deepEqual(body.Metrics, metrics);
        assert.equal(body.StartTime, '2026-09-01 00:00:00');
        assert.equal(body.EndTime, '2026-09-20 23:59:59');
        assert.equal(body.IsDownload, true);
        assert.deepEqual(body.Extra, { download_type: '2', is_fill_time: 'false', is_fill_dimension: 'false', download_tags: JSON.stringify([TASK_CENTER_TAG]) });
        assert.equal(JSON.parse(body.Extra.download_tags)[0], '7418840603285848115');
        assert.equal(body.Filters.ConditionRelationshipType, 1);
        assert.equal(Object.keys(body).at(-1), 'aavid');
        assert.equal(body.aavid, A);
    }
    assert.equal(a.refer, `ecp,${EXPORT_FRAME_ID},7418098267902181426,${DATASET}`);
    assert.equal(d.refer, `ecp,7315033784376639515,7315033784376623131,${DATASET}`);
    assert.deepEqual(Object.keys(a), ['DataSetKey', 'Metrics', 'Dimensions', 'refer', 'StartTime', 'EndTime', 'Filters', 'IsDownload', 'Extra', 'OrderBy', 'aavid']);
    assert.deepEqual(Object.keys(e), ['DataSetKey', 'Metrics', 'Dimensions', 'refer', 'StartTime', 'EndTime', 'Filters', 'IsDownload', 'Extra', 'aavid']);
    // the tables the page's choices come from are not shared between calls: a body cannot change the table
    conditions(d)[1].Values.push('9');
    assert.deepEqual(EXPORT_TYPES.standard.conditions[0].Values, ['2']);
    assert.throws(() => exportBody({ aavid: '', dataSetKey: DATASET, metrics, type: 'overall', grain: 'day', goal: 'live', window }), TypeError);
    assert.throws(() => exportBody({ aavid: A, dataSetKey: '', metrics, type: 'overall', grain: 'day', goal: 'live', window }), TypeError);
    assert.throws(() => exportBody({ aavid: A, dataSetKey: DATASET, metrics: [], type: 'overall', grain: 'day', goal: 'live', window }), TypeError);
});

test('report-export-config with the choices: shows the export request without sending anything, the account hidden, and the page\'s own builder check (an OrderBy field must be a metric or a dimension)', async () => {
    const fake = fakeTransport(() => config());
    const r = await run(PLAN_ARGS, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1, 'one read, no export');
    const plan = r.json().plan;
    assert.deepEqual(plan.dimensions, ['ecp_app_id', 'stat_time_day', 'anchor_show_id', 'marketing_goal']);
    assert.deepEqual(plan.window, { start: '2026-09-01', end: '2026-09-20' });
    assert.equal(plan.refer, `ecp,${EXPORT_FRAME_ID},7418098267902181426,${DATASET}`);
    assert.equal(JSON.stringify(plan.orderBy), '[{"Type":2,"Field":"stat_time_day"}]', 'shown as it goes on the wire: { Type, Field }');
    assert.equal(plan.isDownload, true);
    // Extra is shown as it goes on the wire: download_tags is the JSON TEXT of the list, and the keys are in the page's order
    assert.deepEqual(plan.extra, { download_type: '2', is_fill_time: 'false', download_tags: '["7418840603285848115"]', is_fill_dimension: 'false' });
    assert.deepEqual(Object.keys(plan.extra), ['download_type', 'is_fill_time', 'download_tags', 'is_fill_dimension']);
    assert.equal(plan.metricCount, 3);
    assert.deepEqual(plan.filters[0], { Field: 'advertiser_id', Values: '<the account>', Operator: 7 });
    assert.doesNotMatch(r.out, new RegExp(CONTEXT.aavid), 'the account is not printed');
    // 全域 + 汇总 sorts by stat_cost_for_roi2: a configuration that does not list it cannot be exported by the page's own builder
    const noCost = fakeTransport(() => config([{ GroupKey: 'a', MetricOrDimension: [entry('pay_order_count')] }]));
    const r2 = await run(['--type', 'overall', '--grain', 'total', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-20'], noCost);
    assert.equal(r2.code, 2);
    assert.match(r2.err, /EXPORT_NOT_BUILDABLE.*stat_cost_for_roi2/);
    assertClosed(noCost);
});

test('the page\'s own date rules: end at most yesterday, start not before today\'s month and day two years ago, at most 180 days from start to end; both required', () => {
    const w = (start, end) => exportWindow({ start, end }, NOW); // today is 2026-09-30
    assert.deepEqual(w('2026-09-01', '2026-09-29'), { start: '2026-09-01', end: '2026-09-29', startTime: '2026-09-01 00:00:00', endTime: '2026-09-29 23:59:59' });
    assert.throws(() => w('2026-09-01', '2026-09-30'), /after 2026-09-29/);
    assert.throws(() => w('2026-09-01', '2026-10-05'), /after 2026-09-29/);
    assert.doesNotThrow(() => w('2024-09-30', '2024-10-15'), 'two years back, same month and day: the earliest day');
    assert.throws(() => w('2024-09-29', '2024-10-15'), /too far back.*2024-09-30/);
    assert.throws(() => w('2023-12-01', '2023-12-20'), /too far back/);
    assert.doesNotThrow(() => w('2024-10-01', '2024-10-02'));
    assert.doesNotThrow(() => w('2026-03-01', '2026-08-28'), '180 days from start to end');
    assert.throws(() => w('2026-03-01', '2026-08-29'), /181 days.*at most 180/);
    assert.throws(() => w('2026-09-10', '2026-09-01'), /after --end/);
    assert.throws(() => exportWindow({ start: '2026-09-01' }, NOW), /--start and --end are required/);
    assert.throws(() => exportWindow({ end: '2026-09-01' }, NOW), /--start and --end are required/);
    assert.throws(() => exportWindow({ start: '2026-9-1', end: '2026-09-02' }, NOW), /--start must be a date/);
    // the same day is a range of one day
    assert.deepEqual(w('2026-09-05', '2026-09-05').startTime, '2026-09-05 00:00:00');
});

test('the choices come from the page\'s own tables; a name that is not in a table (prototype keys included) and a --goal for 标准投放 are usage errors', () => {
    assert.deepEqual(exportChoices({ type: 'overall', grain: 'day', goal: 'live' }), { type: 'overall', grain: 'day', goal: 'live' });
    assert.deepEqual(exportChoices({ type: 'standard', grain: 'total' }), { type: 'standard', grain: 'total', goal: null });
    for (const bad of [
        {}, { type: 'overall' }, { type: 'overall', grain: 'day' }, { type: 'constructor', grain: 'day' }, { type: 'overall', grain: '__proto__', goal: 'live' }, { type: 'overall', grain: 'day', goal: 'toString' },
        { type: 'standard', grain: 'day', goal: 'live' }, { type: 'Overall', grain: 'day', goal: 'live' }, { type: '', grain: 'day' },
    ]) assert.throws(() => exportChoices(bad), /USAGE/, JSON.stringify(bad));
});

test('report-export-config: a configuration the derivation cannot read is SCHEMA_MISMATCH — never an empty metric list', async () => {
    const ok = config();
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'ModuleInfo missing': { status_code: 0, message: 'ok', data: {} },
        'ModuleInfo is a list': { status_code: 0, message: 'ok', data: { ModuleInfo: [] } },
        'DataSetInfo missing': { status_code: 0, message: 'ok', data: { ModuleInfo: {} } },
        'no dataset key': config(GROUPS, ''),
        'the dataset key is a number': config(GROUPS, 5),
        'groups is an object': { status_code: 0, message: 'ok', data: { ModuleInfo: { DataSetInfo: { Identifier: DATASET, DataSetGroupInfos: {} } } } },
        'a group is null': config([null]),
        'a subgroup is a string': config([{ GroupKey: 'g', Groups: ['x'] }]),
        'an entry list is an object': config([{ GroupKey: 'g', MetricOrDimension: {} }]),
        'an entry is null': config([{ GroupKey: 'g', MetricOrDimension: [null] }]),
        'an entry name is a number': config([{ GroupKey: 'g', MetricOrDimension: [entry('x', { Name: 5 })] }]),
        'a metric without a name': config([{ GroupKey: 'g', MetricOrDimension: [entry('x', { Name: undefined })] }]),
        'no groups at all': config([]),
        'only dimensions': config([{ GroupKey: 'g', MetricOrDimension: [{ Name: 'ecp_app_id' }] }]),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run(['--type', 'overall'], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
    assert.equal(moduleConfig(ok, 'x').metrics.length, 3);
});

test('report-export-config: platform error, login answer and wall behave as for every read; usage errors come before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    assert.match((await run(['--type', 'overall'], refused)).err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    assert.equal((await run(['--type', 'overall'], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run(['--type', 'overall'], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    for (const argv of [
        [], ['--type', ''], ['--type', 'constructor'], ['--type', 'overall', '--grain', 'week'], ['--type', 'overall', '--grain', 'day'], ['--type', 'overall', '--grain', 'day', '--goal', 'live'],
        ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-01'], ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-30'],
        ['--type', 'standard', '--grain', 'day', '--goal', 'live', '--start', '2026-09-01', '--end', '2026-09-20'], ['--type', 'overall', '--aavid', 'x1'], ['--type', 'overall', '--bogus'],
    ]) {
        const fake = fakeTransport(() => config());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('report-export-config over HTTP: the configuration read is a POST (a token request first, then the POST once); an empty 200 is SCHEMA_MISMATCH and the POST is not retried', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } }) : config()));
    const r = await httpRun(['qianchuan', 'report-export-config', '--type', 'standard', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: () => NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(ok.calls.map((c) => c.method), ['HEAD', 'POST']);
    assert.equal(new URL(ok.calls[1].url).pathname, CONFIG_PATH);
    assert.equal(ok.calls[1].body, JSON.stringify({ ModuleId: '7315033784376623131', aavid: CONTEXT.aavid }));
    const empty = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } }) : new Response('', { status: 200, headers: { 'content-type': 'application/json' } })));
    const r2 = await httpRun(['qianchuan', 'report-export-config', '--type', 'standard', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.filter((c) => c.method === 'POST').length, 1, 'the POST is sent once and never retried');
});
