import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as coreCrowd from '../src/commands/compass/core-crowd.mjs';
import { fakeTransport, query, readMatrix, run } from './compass-analysis-harness.mjs';

// `compass core-crowd` (CP-10) against a stand-in platform. Every id, name and number here is made up; the shapes are the ones the 2026-09-28
// page captures showed. The two parts are tested as two requests (readMatrix with --part), then together.
//
// The test clock is 2026-09-29 10:00 Beijing time: "yesterday" is 2026-09-28, begin_date 1790553600 (that date at 00:00 UTC) and
// begin_date_format the same instant in +08:00.

const COMMANDS = { compass: { 'core-crowd': coreCrowd } };
const PATHS = coreCrowd.PATHS;
const BEGIN = { date: '2026-09-28', timestamp: 1790553600, format: '2026-09-28T08:00:00+08:00' };

// ---- overview -----------------------------------------------------------------------------------------------------------------------

const STAGES = [
    ['product_show', 5200, 300], ['product_click', 1300, -20], ['first_pay', 210, 5], ['repay', 61, 0], ['touch', 4100, 40],
    ['interest', 900, -10], ['new', 350, 12], ['loyal', 88, 2], ['fans_group', 44, 1],
];
const TREND = [['09/24', 5000], ['09/25', 5100], ['09/26', 5300], ['09/27', 5250], ['09/28', 5200]];
const FEATURE_RATES = [0.25, 0.375, 0.125, 0.5, 0.0625];
const featureOverview = (n) => Array.from({ length: n }, (_, i) => ({ icon: '', category: `类别${i + 1}`, name: `特征${i + 1}`, rate: { value: FEATURE_RATES[i], unit: 'ratio' } }));
const FLOW = [['product_click', 1300], ['first_pay', 210], ['repay', 61]];

const overviewAnswer = () => ({
    st: 0, msg: '',
    data: {
        index_selected: ['product_show'],
        data_head: STAGES.map(([n, v, c]) => ({ index_name: n, index_display: `标签${n}`, value: { value: v, unit: 'number' }, change_value: { value: c, unit: 'number' }, index_tip: `说明${n}` })),
        data: {
            uv_value: { value: 1250, unit: 'price' },
            order_ratio: { value: 0.125, unit: 'ratio' },
            trend: { unit: { product_show: 'number' }, value: TREND.map(([x, n]) => ({ x, y: { product_show: n } })) },
            feature_overview: featureOverview(4),
            flow_data: { index_name: 'product_show', index_display: '标签流转', flow_num_list: FLOW.map(([n, c]) => ({ index_name: n, index_display: `标签${n}`, flow_num: c, flow_dir: -1 })) },
        },
    },
});
const inner = (fn) => (a) => fn(a.data.data, a.data);
const head = (i, fn) => (a) => fn(a.data.data_head[i]);

readMatrix({
    command: 'core-crowd', label: '--part overview', argv: ['--part', 'overview'], mod: coreCrowd, path: PATHS.overview,
    expectedQuery: () => ({
        pay_account_type: 'all', fans_account_type: 'official', index_selected: 'product_show', date_type: '23', begin_date: String(BEGIN.timestamp), begin_date_format: BEGIN.format,
    }),
    answer: overviewAnswer, rawOf: (a) => ({ overview: a }),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['begin', 'overview'], 'only the part asked for');
        assert.deepEqual(res.begin, { date: BEGIN.date, timestamp: BEGIN.timestamp });
        const o = res.overview;
        assert.deepEqual(o.heads.map((h) => h.indicator), STAGES.map(([n]) => n), 'in the platform\'s order');
        assert.deepEqual(o.heads[0], {
            indicator: 'product_show', label: '标签product_show', value: { value: 5200, unit: 'count', unitCode: 'number' }, change: { value: 300, unit: 'count', unitCode: 'number' }, tip: '说明product_show',
        });
        assert.deepEqual(o.heads.map((h) => [h.value.value, h.change.value]), STAGES.map(([, v, c]) => [v, c]), 'every stage is read as itself (values and changes told apart)');
        assert.deepEqual(o.uvValue, { value: 1250, unit: 'fen', unitCode: 'price' });
        assert.equal(o.orderRatio, 0.125);
        assert.deepEqual(o.trend.unit, { product_show: { unit: 'count', unitCode: 'number' } });
        assert.deepEqual(o.trend.points, TREND.map(([label, n]) => ({ label, values: { product_show: n } })));
        assert.deepEqual(o.features, [0, 1, 2, 3].map((i) => ({ category: `类别${i + 1}`, name: `特征${i + 1}`, rate: FEATURE_RATES[i] })));
        assert.deepEqual(o.flow, {
            indicator: 'product_show', label: '标签流转', stages: FLOW.map(([n, c]) => ({ indicator: n, label: `标签${n}`, count: c, direction: -1 })),
        });
        assert.equal(new Set(STAGES.map(([, v]) => v)).size, STAGES.length, 'the fixture tells its stages apart');
    },
    breakers: {
        'index_selected missing': inner((d, data) => { delete data.index_selected; }),
        'index_selected another stage': inner((d, data) => { data.index_selected = ['product_click']; }),
        'index_selected two stages': inner((d, data) => { data.index_selected = ['product_show', 'product_click']; }),
        'index_selected a text': inner((d, data) => { data.index_selected = 'product_show'; }),
        'data_head missing': inner((d, data) => { delete data.data_head; }),
        'data_head an object': inner((d, data) => { data.data_head = {}; }),
        'data_head empty': inner((d, data) => { data.data_head = []; }),
        'a head that is null': inner((d, data) => { data.data_head[0] = null; }),
        'a head that is a string': inner((d, data) => { data.data_head[0] = 'x'; }),
        'a head without index_name': head(1, (h) => { delete h.index_name; }),
        'a head without index_display': head(1, (h) => { delete h.index_display; }),
        'a head without index_tip': head(1, (h) => { delete h.index_tip; }),
        'a head without value': head(1, (h) => { delete h.value; }),
        'a head value that is a number': head(1, (h) => { h.value = 5; }),
        'a head value in text': head(1, (h) => { h.value.value = '1'; }),
        'a head value that is not finite': head(1, (h) => { h.value.value = null; }),
        'a head value without a unit': head(1, (h) => { delete h.value.unit; }),
        'a head value with a numeric unit': head(1, (h) => { h.value.unit = 5; }),
        'a head value with an empty unit': head(1, (h) => { h.value.unit = ''; }),
        'a head without change_value': head(1, (h) => { delete h.change_value; }),
        'a head change_value in text': head(1, (h) => { h.change_value.value = '1'; }),
        'the same stage twice': inner((d, data) => { data.data_head[1].index_name = data.data_head[0].index_name; }),
        'data.data missing': (a) => { delete a.data.data; },
        'data.data a list': (a) => { a.data.data = []; },
        'uv_value missing': inner((d) => { delete d.uv_value; }),
        'uv_value in another unit': inner((d) => { d.uv_value.unit = 'number'; }),
        'uv_value in text': inner((d) => { d.uv_value.value = '12'; }),
        'order_ratio missing': inner((d) => { delete d.order_ratio; }),
        'order_ratio in another unit': inner((d) => { d.order_ratio.unit = 'price'; }),
        'order_ratio in text': inner((d) => { d.order_ratio.value = '0.1'; }),
        'trend missing': inner((d) => { delete d.trend; }),
        'trend.unit missing': inner((d) => { delete d.trend.unit; }),
        'trend.unit a unit that is not a text': inner((d) => { d.trend.unit.product_show = 5; }),
        'trend.value an object': inner((d) => { d.trend.value = {}; }),
        'trend.value missing': inner((d) => { delete d.trend.value; }),
        'a point that is null': inner((d) => { d.trend.value[0] = null; }),
        'a point without a label': inner((d) => { delete d.trend.value[0].x; }),
        'a point label that is not MM/DD': inner((d) => { d.trend.value[0].x = '2026-09-24'; }),
        'a point without y': inner((d) => { delete d.trend.value[0].y; }),
        'a point value that names no unit': inner((d) => { d.trend.value[0].y.product_click = 5; }),
        'a point value in text': inner((d) => { d.trend.value[0].y.product_show = '5000'; }),
        'two points with one label': inner((d) => { d.trend.value[1].x = d.trend.value[0].x; }),
        'feature_overview missing': inner((d) => { delete d.feature_overview; }),
        'feature_overview an object': inner((d) => { d.feature_overview = {}; }),
        'a feature that is a string': inner((d) => { d.feature_overview[0] = 'x'; }),
        'a feature without category': inner((d) => { delete d.feature_overview[0].category; }),
        'a feature without name': inner((d) => { delete d.feature_overview[0].name; }),
        'a feature without rate': inner((d) => { delete d.feature_overview[0].rate; }),
        'a feature rate in another unit': inner((d) => { d.feature_overview[0].rate.unit = 'number'; }),
        'a feature rate in text': inner((d) => { d.feature_overview[0].rate.value = '0.1'; }),
        'flow_data missing': inner((d) => { delete d.flow_data; }),
        'flow_data without index_name': inner((d) => { delete d.flow_data.index_name; }),
        'flow_num_list missing': inner((d) => { delete d.flow_data.flow_num_list; }),
        'flow_num_list an object': inner((d) => { d.flow_data.flow_num_list = {}; }),
        'a flow entry that is a string': inner((d) => { d.flow_data.flow_num_list[0] = 'x'; }),
        'a flow entry without index_name': inner((d) => { delete d.flow_data.flow_num_list[0].index_name; }),
        'a flow_num in text': inner((d) => { d.flow_data.flow_num_list[0].flow_num = '5'; }),
        'a flow_dir that is fractional': inner((d) => { d.flow_data.flow_num_list[0].flow_dir = 0.5; }),
        'a flow_dir missing': inner((d) => { delete d.flow_data.flow_num_list[0].flow_dir; }),
    },
    extraUsage: [['--part', 'other'], ['--part', 'constructor'], ['--part', ''], ['--stage', 'first_pay'], ['--account-type', 'official'], ['--date', 'x']],
});

test('core-crowd --part overview: a unit the code does not know is passed on by its text with no name; a flow list and a legitimately empty trend are lists, not faults', async () => {
    const a = overviewAnswer();
    a.data.data_head[2].value.unit = 'percent';
    a.data.data.trend.value = [];
    a.data.data.flow_data.flow_num_list = [];
    a.data.data.feature_overview = [];
    const r = await run(['compass', 'core-crowd', '--part', 'overview'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const o = r.json().overview;
    assert.deepEqual(o.heads[2].value, { value: 210, unit: null, unitCode: 'percent' });
    assert.deepEqual(o.trend.points, []);
    assert.deepEqual(o.flow.stages, []);
    assert.deepEqual(o.features, []);
});

// ---- features -------------------------------------------------------------------------------------------------------------------------

const KEYS = ['sex_dis', 'age_dis', 'time_dis', 'consumer_dis', 'province_dis', 'category_prefer', 'first_prefer'];
const dist = (prefix, values) => values.map((value, i) => ({ name: `${prefix}${i + 1}`, value }));
const HOURS = Array.from({ length: 24 }, (_, i) => ({ name: `${String(i).padStart(2, '0')}:00`, value: (i + 1) / 300 }));
const AMOUNTS = [640, 320, 40];
const featuresAnswer = () => ({
    st: 0, msg: '',
    data: {
        feature_overview: featureOverview(5),
        sex_dis: dist('测试性别', [0.25, 0.75]),
        age_dis: dist('测试年龄', [0.125, 0.25, 0.5, 0.125]),
        time_dis: HOURS.map((h) => ({ ...h })),
        consumer_dis: dist('测试消费', [0.5, 0.25, 0.25]),
        province_dis: dist('测试省份', [0.5, 0.375, 0.125]).map((x, i) => ({ ...x, amount: AMOUNTS[i] })),
        category_prefer: dist('测试品类', [0.75, 0.25]),
        first_prefer: dist('测试一级', [0.625, 0.375]),
    },
});
const shares = (list) => list.map((x) => [x.name, x.share]);

readMatrix({
    command: 'core-crowd', label: '--part features', argv: ['--part', 'features'], mod: coreCrowd, path: PATHS.features,
    expectedQuery: () => ({ user_scope: 'pay', user_type: 'product_show', account_type: 'all', date_type: '23', begin_date: String(BEGIN.timestamp) }),
    answer: featuresAnswer, rawOf: (a) => ({ features: a }),
    emptyAnswer: () => ({ st: 0, msg: '', data: Object.fromEntries([['feature_overview', []], ...KEYS.map((k) => [k, []])]) }),
    expectEmpty: (res) => {
        assert.deepEqual(res.features, { features: [], sex: [], age: [], time: [], consumer: [], categoryPrefer: [], firstPrefer: [], province: [] });
    },
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['begin', 'features'], 'only the part asked for');
        assert.deepEqual(res.begin, { date: BEGIN.date, timestamp: BEGIN.timestamp });
        const f = res.features;
        assert.deepEqual(f.features.map((x) => [x.category, x.name, x.rate]), [0, 1, 2, 3, 4].map((i) => [`类别${i + 1}`, `特征${i + 1}`, FEATURE_RATES[i]]));
        assert.deepEqual(shares(f.sex), [['测试性别1', 0.25], ['测试性别2', 0.75]]);
        assert.deepEqual(shares(f.age), [['测试年龄1', 0.125], ['测试年龄2', 0.25], ['测试年龄3', 0.5], ['测试年龄4', 0.125]]);
        assert.deepEqual(f.time.map((x) => x.name), HOURS.map((h) => h.name), 'the 24 hours in the platform\'s order');
        assert.deepEqual(f.time.map((x) => x.share), HOURS.map((h) => h.value));
        assert.deepEqual(shares(f.consumer), [['测试消费1', 0.5], ['测试消费2', 0.25], ['测试消费3', 0.25]]);
        assert.deepEqual(f.province, [
            { name: '测试省份1', share: 0.5, amount: 640 }, { name: '测试省份2', share: 0.375, amount: 320 }, { name: '测试省份3', share: 0.125, amount: 40 },
        ]);
        assert.deepEqual(shares(f.categoryPrefer), [['测试品类1', 0.75], ['测试品类2', 0.25]]);
        assert.deepEqual(shares(f.firstPrefer), [['测试一级1', 0.625], ['测试一级2', 0.375]]);
        for (const list of [f.sex, f.age, f.time, f.consumer, f.categoryPrefer, f.firstPrefer]) for (const x of list) assert.equal(x.amount, undefined, 'only the provinces carry an amount');
    },
    breakers: {
        'feature_overview missing': (a) => { delete a.data.feature_overview; },
        'feature_overview an object': (a) => { a.data.feature_overview = {}; },
        'a feature rate in another unit': (a) => { a.data.feature_overview[0].rate.unit = 'price'; },
        'a feature without rate': (a) => { delete a.data.feature_overview[0].rate; },
        ...Object.fromEntries(KEYS.flatMap((k) => [
            [`${k} missing`, (a) => { delete a.data[k]; }],
            [`${k} an object`, (a) => { a.data[k] = {}; }],
            [`${k} null`, (a) => { a.data[k] = null; }],
            [`${k}: an entry that is a string`, (a) => { a.data[k][0] = 'x'; }],
            [`${k}: an entry without a name`, (a) => { delete a.data[k][0].name; }],
            [`${k}: an entry without a value`, (a) => { delete a.data[k][0].value; }],
            [`${k}: a value in text`, (a) => { a.data[k][0].value = '0.5'; }],
            [`${k}: a share above 1`, (a) => { a.data[k][0].value = 1.5; }],
            [`${k}: a negative share`, (a) => { a.data[k][0].value = -0.125; }],
            [`${k}: a name twice`, (a) => { a.data[k][1].name = a.data[k][0].name; }],
        ])),
        'a province without amount': (a) => { delete a.data.province_dis[0].amount; },
        'a province amount in text': (a) => { a.data.province_dis[0].amount = '640'; },
        'a province amount that is fractional': (a) => { a.data.province_dis[0].amount = 6.5; },
    },
    extraUsage: [['--part', 'other'], ['--part', 'toString'], ['--user-type', 'first_pay'], ['--scope', 'pay']],
});

test('core-crowd --part features: shares of exactly 0 and 1 are fractions; an amount of 0 is an amount; a list cut to its top entries (shares not summing to 1) is not refused', async () => {
    const a = featuresAnswer();
    a.data.sex_dis = dist('测试性别', [0, 1]);
    a.data.province_dis[2].amount = 0;
    a.data.category_prefer = dist('测试品类', [0.125, 0.125]);
    const r = await run(['compass', 'core-crowd', '--part', 'features'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(shares(r.json().features.sex), [['测试性别1', 0], ['测试性别2', 1]]);
    assert.equal(r.json().features.province[2].amount, 0);
    assert.deepEqual(shares(r.json().features.categoryPrefer), [['测试品类1', 0.125], ['测试品类2', 0.125]]);
});

// ---- together --------------------------------------------------------------------------------------------------------------------

test('core-crowd: without --part the two requests are made in order, over one transport, and both parts are in the result; --raw returns the two answers by part', async () => {
    const answers = { [PATHS.overview]: overviewAnswer(), [PATHS.features]: featuresAnswer() };
    const fake = fakeTransport((req) => answers[new URL(req.url).pathname]);
    const r = await run(['compass', 'core-crowd'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [PATHS.overview, PATHS.features]);
    assert.deepEqual(fake.sent.map((q) => q.method), ['GET', 'GET']);
    assert.deepEqual(fake.sent.map((q) => q.body), [null, null]);
    assert.deepEqual(fake.sent.map((q) => q.headers), [[['Agw-Js-Conv', 'str']], [['Agw-Js-Conv', 'str']]], 'the one header the page\'s requests carry (no x-e2e-platform)');
    assert.deepEqual(fake.sent.map((q) => query(q).begin_date), [String(BEGIN.timestamp), String(BEGIN.timestamp)], 'one begin_date for both requests');
    assert.deepEqual(Object.keys(r.json()).filter((k) => !['site', 'command', 'transport'].includes(k)), ['begin', 'overview', 'features']);
    assert.equal(fake.box.made, 1, 'one transport for the two requests');
    const raw = await run(['compass', 'core-crowd', '--raw'], fakeTransport((req) => answers[new URL(req.url).pathname]), COMMANDS);
    assert.deepEqual(raw.json().response, { overview: answers[PATHS.overview], features: answers[PATHS.features] });
});

test('core-crowd: a part that breaks stops the run and prints nothing — the part read before it is not shown as if it were the whole; a login answer is 77', async () => {
    const broken = { ...featuresAnswer(), data: {} };
    const answers = { [PATHS.overview]: overviewAnswer(), [PATHS.features]: broken };
    const fake = fakeTransport((req) => answers[new URL(req.url).pathname]);
    const r = await run(['compass', 'core-crowd'], fake, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(r.out, '');
    assert.equal(fake.sent.length, 2);
    const first = fakeTransport(() => ({ st: 10008, msg: '账号未登录' }));
    const login = await run(['compass', 'core-crowd'], first, COMMANDS);
    assert.equal(login.code, 77);
    assert.equal(first.sent.length, 1, 'the run stops at the login answer: the second request is not sent');
});

// ---- begin_date follows the clock ---------------------------------------------------------------------------------------------------

test('crowdBegin: yesterday as a BEIJING date, as epoch seconds at 00:00 UTC of that date and as the same instant in +08:00 — across a day, a UTC/Beijing day boundary and a year', () => {
    const at = (iso) => coreCrowd.crowdBegin({ now: () => Date.parse(iso) });
    assert.deepEqual(at('2026-09-29T10:00:00+08:00'), { date: '2026-09-28', seconds: 1790553600, format: '2026-09-28T08:00:00+08:00' });
    // 00:30 in Beijing on the 29th is still the 28th in UTC: yesterday is the 28th by the Beijing date
    assert.deepEqual(at('2026-09-29T00:30:00+08:00'), { date: '2026-09-28', seconds: 1790553600, format: '2026-09-28T08:00:00+08:00' });
    // 07:30 in Beijing on the 30th is 23:30 UTC on the 29th: yesterday is the 29th
    assert.deepEqual(at('2026-09-30T07:30:00+08:00'), { date: '2026-09-29', seconds: 1790553600 + 86400, format: '2026-09-29T08:00:00+08:00' });
    assert.deepEqual(at('2027-01-01T00:10:00+08:00'), { date: '2026-12-31', seconds: Date.parse('2026-12-31T00:00:00Z') / 1000, format: '2026-12-31T08:00:00+08:00' });
    for (const iso of ['2026-09-29T10:00:00+08:00', '2027-03-01T23:59:00+08:00', '2028-02-29T12:00:00+08:00']) assert.equal(at(iso).seconds % 86400, 0, 'always a UTC midnight');
});

test('core-crowd: the request date is the clock\'s — at another time both requests carry the other begin_date', async () => {
    const commands = COMMANDS;
    const answers = { [PATHS.overview]: overviewAnswer(), [PATHS.features]: featuresAnswer() };
    const out = [];
    const { main } = await import('../src/cli.mjs');
    const fake = fakeTransport((req) => answers[new URL(req.url).pathname]);
    const code = await main(['compass', 'core-crowd'], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: () => {} }, env: {}, makeTransport: fake.make, commands, now: () => Date.parse('2027-01-01T00:10:00+08:00'),
    });
    assert.equal(code, 0);
    const day = String(Date.parse('2026-12-31T00:00:00Z') / 1000);
    assert.deepEqual(fake.sent.map((q) => query(q).begin_date), [day, day]);
    assert.equal(query(fake.sent[0]).begin_date_format, '2026-12-31T08:00:00+08:00');
    assert.equal(query(fake.sent[1]).begin_date_format, undefined, 'the features request has no begin_date_format (as the page sends it)');
    assert.deepEqual(JSON.parse(out.join('')).begin, { date: '2026-12-31', timestamp: Number(day) });
});

// ---- what the command is -----------------------------------------------------------------------------------------------------------

test('core-crowd: aggregate figures only — no individual buyer, no delivery, no write; the help says what it does not know', () => {
    const h = coreCrowd.help;
    assert.match(h, /Aggregate figures of the crowd, never individual buyers/);
    assert.match(h, /date_type 23/);
    assert.match(h, /not established/);
    assert.doesNotMatch(h, /--execute/);
    assert.equal(Object.hasOwn(coreCrowd.options, 'part'), true);
    for (const o of ['execute', 'stage', 'account-type', 'user-type', 'scope', 'date', 'begin-date', 'date-type']) assert.equal(Object.hasOwn(coreCrowd.options, o), false, `no --${o}: no other selection has been seen sent`);
    for (const p of Object.values(PATHS)) assert.match(p, /^\/business_api\/shop\/(user_ans|crowd\/analysis)\//);
    assert.equal(Object.values(PATHS).some((p) => /delivery|top_result/.test(p)), false, 'the delivery endpoint (an outward action of the page) is not part of this command');
});
