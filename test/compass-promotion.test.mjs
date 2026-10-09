import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as promotionData from '../src/commands/compass/promotion-data.mjs';
import * as promotionCoupons from '../src/commands/compass/promotion-coupons.mjs';
import { METRIC_NAMES, dateRange, figure, needMetricNames, sourceOf } from '../src/commands/compass/promotion-common.mjs';
import { fakeTransport, listMatrix, query, readMatrix, run } from './compass-analysis-harness.mjs';

// `compass promotion-data | promotion-coupons` (CP-11) against a stand-in platform. Every number and text here is made up; the shapes are the ones the 2026-09-28 page captures showed.
// The test clock is 2026-09-29 10:00 Beijing time: the last 7 days are 2026-09-22 … 2026-09-28.

const COMMANDS = { compass: { 'promotion-data': promotionData, 'promotion-coupons': promotionCoupons } };
const DAYS = ['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28'];
const HEADERS = [['X-Ecom-Platform-Source', 'helpdesk|compass'], ['Agw-Js-Conv', 'str']];
const epoch = (day, time = '00:00:00') => Date.parse(`${day}T${time}+08:00`) / 1000;
const RANGE = JSON.stringify({ end_time_str: '2026/09/28 00:00:00', start_time_str: '2026/09/22 00:00:00', start_time: epoch('2026-09-22'), end_time: epoch('2026-09-28') });
const WINDOW = { dateType: '2', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' };
const SUMMARY_QUERY = (sourceType) => ({ date_type: '2', date_range: RANGE, source_type: String(sourceType) });

const fig = (type, val, ratio = '') => ({ val, ratio, val_type: type });
const stat = (label, val, { trend = 0, compare = fig(0, 0), rate = fig(0, 0), industry = null } = {}) => ({
    val, field_name: label, ratio_trend: trend, compare_data: compare, rate_data: rate, data_val_list: [], industry_data: industry,
});

// ---- the summary ------------------------------------------------------------------------------------------------------------------------

// Every captured answer of a source carried ALL of its metric names (14 for source all, 22 for coupon: METRIC_NAMES), so a fixture does too: three metrics with values of their own,
// two names the captures never carried (market_avg_price, market_odd: read and passed on), and a filler for every other required name.
const SPECIAL = ['coupon_apply_cnt', 'market_pay_amount', 'market_rate', 'market_avg_price', 'market_odd'];
const fillerNames = (source = 'all') => METRIC_NAMES[source].filter((n) => !SPECIAL.includes(n));
const fillerStat = () => stat('测试填充', fig(1, 0));
const summaryStats = (source = 'all') => ({
    coupon_apply_cnt: stat('测试领取数', fig(1, 12), { trend: 1, compare: fig(3, 250, '2.50%'), industry: { level: 1, industry_name: '测试行业', data: fig(1, 30) } }),
    market_pay_amount: stat('测试支付金额', fig(2, 123456), { trend: -1, compare: fig(3, 1234, '12.34%'), rate: fig(3, 4567, '45.67%') }),
    market_rate: stat('测试占比', fig(3, 812, '8.12%')),
    market_avg_price: stat('测试均值', fig(4, 35)),
    market_odd: stat('测试无值', fig(9, 0)),
    ...Object.fromEntries(fillerNames(source).map((n) => [n, fillerStat()])),
});
const summaryAnswer = (source = 'all') => ({ code: 0, msg: '', data: { stats_data: summaryStats(source), promotion_base_info: null, prod_list: null } });

const expectedFiller = (name) => ({
    metric: name, label: '测试填充', value: { value: 0, text: null, valueType: 1, unit: 'count', percent: null },
    change: { value: null, text: null, valueType: 0, unit: null, percent: null, trend: 0 }, rate: { value: null, text: null, valueType: 0, unit: null, percent: null }, industry: null, series: [],
});
const expectedSummary = (source = 'all') => [
    {
        metric: 'coupon_apply_cnt', label: '测试领取数', value: { value: 12, text: null, valueType: 1, unit: 'count', percent: null },
        change: { value: 250, text: '2.50%', valueType: 3, unit: 'rate', percent: 2.5, trend: 1 }, rate: { value: null, text: null, valueType: 0, unit: null, percent: null },
        industry: { level: 1, name: '测试行业', value: { value: 30, text: null, valueType: 1, unit: 'count', percent: null } }, series: [],
    },
    {
        metric: 'market_pay_amount', label: '测试支付金额', value: { value: 123456, text: null, valueType: 2, unit: 'fen', percent: null },
        change: { value: 1234, text: '12.34%', valueType: 3, unit: 'rate', percent: 12.34, trend: -1 }, rate: { value: 4567, text: '45.67%', valueType: 3, unit: 'rate', percent: 45.67 },
        industry: null, series: [],
    },
    {
        metric: 'market_rate', label: '测试占比', value: { value: 812, text: '8.12%', valueType: 3, unit: 'rate', percent: 8.12 },
        change: { value: null, text: null, valueType: 0, unit: null, percent: null, trend: 0 }, rate: { value: null, text: null, valueType: 0, unit: null, percent: null }, industry: null, series: [],
    },
    {
        metric: 'market_avg_price', label: '测试均值', value: { value: 35, text: null, valueType: 4, unit: 'number', percent: null },
        change: { value: null, text: null, valueType: 0, unit: null, percent: null, trend: 0 }, rate: { value: null, text: null, valueType: 0, unit: null, percent: null }, industry: null, series: [],
    },
    {
        metric: 'market_odd', label: '测试无值', value: { value: null, text: null, valueType: 9, unit: null, percent: null },
        change: { value: null, text: null, valueType: 0, unit: null, percent: null, trend: 0 }, rate: { value: null, text: null, valueType: 0, unit: null, percent: null }, industry: null, series: [],
    },
    ...fillerNames(source).map(expectedFiller),
];

const metricAt = (name, fn) => (a) => fn(a.data.stats_data[name], a.data.stats_data);

readMatrix({
    command: 'promotion-data', label: '--part summary', argv: ['--part', 'summary'], mod: promotionData, path: promotionData.PATHS.summary,
    expectedQuery: () => SUMMARY_QUERY(1), answer: summaryAnswer, rawOf: (a) => ({ summary: a }),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'source', 'summary'], 'only the part asked for');
        assert.deepEqual(res.window, WINDOW);
        assert.deepEqual(res.source, { source: 'all', sourceType: 1 });
        assert.deepEqual(res.summary.metrics, expectedSummary());
    },
    breakers: {
        'stats_data missing': (a) => { delete a.data.stats_data; },
        'stats_data a list': (a) => { a.data.stats_data = []; },
        'stats_data empty': (a) => { a.data.stats_data = {}; },
        'a required metric missing (a filler)': (a) => { delete a.data.stats_data.coupon_use_cnt; },
        'a required metric missing (one with values of its own)': (a) => { delete a.data.stats_data.market_pay_amount; },
        'the last required metric missing': (a) => { delete a.data.stats_data[METRIC_NAMES.all.at(-1)]; },
        'only the names the captures never carried': (a) => { a.data.stats_data = { market_avg_price: a.data.stats_data.market_avg_price, market_odd: a.data.stats_data.market_odd }; },
        'a metric that is a string': (a) => { a.data.stats_data.market_rate = 'x'; },
        'a metric that is null': (a) => { a.data.stats_data.market_rate = null; },
        'val missing': metricAt('market_rate', (m) => { delete m.val; }),
        'val not an object': metricAt('market_rate', (m) => { m.val = 5; }),
        'val.val in text': metricAt('market_rate', (m) => { m.val.val = '812'; }),
        'val.val_type in text': metricAt('market_rate', (m) => { m.val.val_type = '3'; }),
        'val.val_type fractional': metricAt('market_rate', (m) => { m.val.val_type = 3.5; }),
        'val.ratio missing': metricAt('market_rate', (m) => { delete m.val.ratio; }),
        'val.ratio a number': metricAt('market_rate', (m) => { m.val.ratio = 8.12; }),
        'field_name missing': metricAt('market_rate', (m) => { delete m.field_name; }),
        'ratio_trend missing': metricAt('market_rate', (m) => { delete m.ratio_trend; }),
        'ratio_trend in text': metricAt('market_rate', (m) => { m.ratio_trend = '1'; }),
        'compare_data missing': metricAt('market_rate', (m) => { delete m.compare_data; }),
        'compare_data.val missing': metricAt('market_pay_amount', (m) => { delete m.compare_data.val; }),
        'rate_data missing': metricAt('market_rate', (m) => { delete m.rate_data; }),
        'rate_data.ratio missing': metricAt('market_pay_amount', (m) => { delete m.rate_data.ratio; }),
        'industry_data missing': metricAt('market_rate', (m) => { delete m.industry_data; }),
        'industry_data a string': metricAt('market_rate', (m) => { m.industry_data = 'x'; }),
        'industry_data without level': metricAt('coupon_apply_cnt', (m) => { delete m.industry_data.level; }),
        'industry_data without industry_name': metricAt('coupon_apply_cnt', (m) => { delete m.industry_data.industry_name; }),
        'industry_data without data': metricAt('coupon_apply_cnt', (m) => { delete m.industry_data.data; }),
        'data_val_list missing': metricAt('market_rate', (m) => { delete m.data_val_list; }),
        'data_val_list an object': metricAt('market_rate', (m) => { m.data_val_list = {}; }),
    },
    extraUsage: [['--part', 'other'], ['--part', 'constructor'], ['--part', ''], ['--source', '5'], ['--source', 'x'], ['--source', ''], ['--date-type', '3'], ['--window', '30']],
});

// ---- the trend ------------------------------------------------------------------------------------------------------------------------

const points = (type, base, days = DAYS) => days.map((d, i) => ({ timestamp: epoch(d), data: fig(type, base + i, type === 3 ? `${base + i}.00%` : '') }));
const trendMetric = (label, type, k) => ({
    data_trend: { 0: points(type, k * 100), 1: points(type, k * 100 + 10), 2: points(type, k * 100 + 20), 3: points(type, k * 100 + 30) }, data_source_list: [], field_name: label,
});
// the trend carries the SAME names as the summary: three metrics of their own, the rest fillers (k 9: their values differ from the three)
const TREND_SPECIAL = ['coupon_apply_cnt', 'market_pay_amount', 'market_rate'];
const trendFillerNames = (source = 'all') => METRIC_NAMES[source].filter((n) => !TREND_SPECIAL.includes(n));
const trendAnswer = (source = 'all') => ({
    code: 0, msg: '',
    data: {
        coupon_apply_cnt: trendMetric('趋势领取', 1, 1), market_pay_amount: trendMetric('趋势金额', 2, 2), market_rate: trendMetric('趋势占比', 3, 3),
        ...Object.fromEntries(trendFillerNames(source).map((n) => [n, trendMetric('趋势填充', 1, 9)])),
    },
});

const SERIES = ['本店铺', '同行顶尖', '同行标杆', '同行基准'];
const expectedTrend = (name, label, type, k) => ({
    metric: name, label,
    series: [0, 1, 2, 3].map((key) => ({
        key, name: SERIES[key],
        points: DAYS.map((d, i) => {
            const val = k * 100 + key * 10 + i;
            return { date: d, timestamp: epoch(d), value: figure(fig(type, val, type === 3 ? `${val}.00%` : ''), 'x') };
        }),
    })),
    sources: [],
});
const tm = (name, fn) => (a) => fn(a.data[name], a.data);

readMatrix({
    command: 'promotion-data', label: '--part trend', argv: ['--part', 'trend'], mod: promotionData, path: promotionData.PATHS.trend,
    expectedQuery: () => SUMMARY_QUERY(1), answer: trendAnswer, rawOf: (a) => ({ trend: a }),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'source', 'trend']);
        assert.deepEqual(res.window, WINDOW);
        assert.deepEqual(res.trend.metrics, [
            expectedTrend('coupon_apply_cnt', '趋势领取', 1, 1), expectedTrend('market_pay_amount', '趋势金额', 2, 2), expectedTrend('market_rate', '趋势占比', 3, 3),
            ...trendFillerNames().map((n) => expectedTrend(n, '趋势填充', 1, 9)),
        ]);
        assert.deepEqual(res.trend.metrics[2].series[0].points[0].value, { value: 300, text: '300.00%', valueType: 3, unit: 'rate', percent: 3 });
        assert.deepEqual(res.trend.metrics[1].series[3].points[6].value, { value: 236, text: null, valueType: 2, unit: 'fen', percent: null });
    },
    breakers: {
        'data an array': (a) => { a.data = []; },
        'data empty': (a) => { a.data = {}; },
        'a required metric missing (a filler)': (a) => { delete a.data.coupon_use_cnt; },
        'a required metric missing (one with values of its own)': (a) => { delete a.data.market_pay_amount; },
        'the last required metric missing': (a) => { delete a.data[METRIC_NAMES.all.at(-1)]; },
        'five required metrics missing': (a) => { for (const n of METRIC_NAMES.all.slice(0, 5)) delete a.data[n]; },
        'only a name the captures never carried': (a) => { a.data = { market_odd: a.data.market_rate }; },
        'the own-shop series 0 missing': tm('market_rate', (m) => { delete m.data_trend[0]; }),
        'the own-shop series 0 missing on a filler': (a) => { delete a.data.coupon_use_cnt.data_trend[0]; },
        'the peer series 2 missing': tm('market_rate', (m) => { delete m.data_trend[2]; }),
        'the peer series 3 missing': tm('market_rate', (m) => { delete m.data_trend[3]; }),
        'a metric that is a string': (a) => { a.data.market_rate = 'x'; },
        'field_name missing': tm('market_rate', (m) => { delete m.field_name; }),
        'data_trend missing': tm('market_rate', (m) => { delete m.data_trend; }),
        'data_trend a list': tm('market_rate', (m) => { m.data_trend = []; }),
        'a series the enum does not name': tm('market_rate', (m) => { m.data_trend[4] = points(3, 1); }),
        'a series named in text': tm('market_rate', (m) => { m.data_trend.own = points(3, 1); }),
        'a series that is an object': tm('market_rate', (m) => { m.data_trend[1] = {}; }),
        'a series with six points': tm('market_rate', (m) => { m.data_trend[0].pop(); }),
        'a series with eight points': tm('market_rate', (m) => { m.data_trend[0].push({ ...m.data_trend[0][0] }); }),
        'a point that is null': tm('market_rate', (m) => { m.data_trend[0][0] = null; }),
        'a point without a timestamp': tm('market_rate', (m) => { delete m.data_trend[0][0].timestamp; }),
        'a timestamp in text': tm('market_rate', (m) => { m.data_trend[0][0].timestamp = String(m.data_trend[0][0].timestamp); }),
        'a timestamp a day off': tm('market_rate', (m) => { m.data_trend[0][2].timestamp += 86400; }),
        'a timestamp not at midnight': tm('market_rate', (m) => { m.data_trend[0][0].timestamp += 3600; }),
        'a point without data': tm('market_rate', (m) => { delete m.data_trend[0][0].data; }),
        'a point value in text': tm('market_rate', (m) => { m.data_trend[0][0].data.val = '1'; }),
        'data_source_list missing': tm('market_rate', (m) => { delete m.data_source_list; }),
        'data_source_list an object': tm('market_rate', (m) => { m.data_source_list = {}; }),
        'a source entry that is a string': tm('market_rate', (m) => { m.data_source_list = ['x']; }),
        'a source entry without source_type': tm('market_rate', (m) => { m.data_source_list = [{ data: fig(1, 1) }]; }),
        'a source entry without data': tm('market_rate', (m) => { m.data_source_list = [{ source_type: 7 }]; }),
    },
    extraUsage: [['--part', 'other'], ['--source', '5'], ['--source', '']],
});

test('promotion-data: series 1 (同行顶尖) may be absent — the captures had one metric (market_pay_amount_per_user) without it, in both sources — while 0, 2 and 3 never were; a name the captures never carried is passed on', async () => {
    for (const source of ['all', 'coupon']) {
        const a = trendAnswer(source);
        delete a.data.market_pay_amount_per_user.data_trend[1];
        a.data.market_odd = trendMetric('趋势未见', 1, 7);
        const r = await run(['compass', 'promotion-data', '--part', 'trend', '--source', source], fakeTransport(() => a), COMMANDS);
        assert.equal(r.code, 0, `${source}: ${r.err}`);
        const metrics = r.json().trend.metrics;
        assert.equal(metrics.length, METRIC_NAMES[source].length + 1, source);
        assert.deepEqual(metrics.find((m) => m.metric === 'market_pay_amount_per_user').series.map((x) => x.key), [0, 2, 3], source);
        assert.deepEqual(metrics.at(-1).metric, 'market_odd', `${source}: the name the captures never carried is read like the others`);
        assert.equal(metrics.at(-1).series.length, 4);
    }
});

test('promotion-data: a series may be empty (an empty list is empty); the composition by tool names the tools the page names and no others', async () => {
    const a = trendAnswer();
    a.data.market_rate.data_trend[1] = [];
    a.data.market_rate.data_source_list = [{ source_type: 7, data: fig(1, 3) }, { source_type: 2, data: fig(2, 4500) }, { source_type: 99, data: fig(1, 1) }];
    const r = await run(['compass', 'promotion-data', '--part', 'trend'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const m = r.json().trend.metrics[2];
    assert.deepEqual(m.series[1], { key: 1, name: '同行顶尖', points: [] });
    assert.equal(m.series[0].points.length, 7);
    assert.deepEqual(m.sources, [
        { sourceType: 7, name: '优惠券', value: { value: 3, text: null, valueType: 1, unit: 'count', percent: null } },
        { sourceType: 2, name: '单品直降', value: { value: 4500, text: null, valueType: 2, unit: 'fen', percent: null } },
        { sourceType: 99, name: null, value: { value: 1, text: null, valueType: 1, unit: 'count', percent: null } },
    ]);
});

// ---- both parts, both sources ---------------------------------------------------------------------------------------------------------

test('promotion-data: without --part the two requests are made in order over one transport, each with the page\'s two headers and the same date_range; --raw returns the two answers by part', async () => {
    const answers = { [promotionData.PATHS.summary]: summaryAnswer(), [promotionData.PATHS.trend]: trendAnswer() };
    const fake = fakeTransport((req) => answers[new URL(req.url).pathname]);
    const r = await run(['compass', 'promotion-data'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [promotionData.PATHS.summary, promotionData.PATHS.trend]);
    assert.deepEqual(fake.sent.map((q) => q.method), ['GET', 'GET']);
    assert.deepEqual(fake.sent.map((q) => q.body), [null, null]);
    assert.deepEqual(fake.sent.map((q) => q.headers), [HEADERS, HEADERS]);
    assert.deepEqual(fake.sent.map((q) => query(q)), [SUMMARY_QUERY(1), SUMMARY_QUERY(1)]);
    assert.deepEqual(Object.keys(r.json()).filter((k) => !['site', 'command', 'transport'].includes(k)), ['window', 'source', 'summary', 'trend']);
    assert.equal(fake.box.made, 1);
    const raw = await run(['compass', 'promotion-data', '--raw'], fakeTransport((req) => answers[new URL(req.url).pathname]), COMMANDS);
    assert.deepEqual(raw.json().response, { summary: answers[promotionData.PATHS.summary], trend: answers[promotionData.PATHS.trend] });
    assert.deepEqual(raw.json().source, { source: 'all', sourceType: 1 }, 'the source is in the result in every mode');
});

test('promotion-data: --source coupon (or 7) sends source_type 7, all (or 1) sends 1; a part that breaks stops the run and prints nothing; a login answer is 77', async () => {
    for (const [arg, n, name] of [['coupon', 7, 'coupon'], ['7', 7, 'coupon'], ['all', 1, 'all'], ['1', 1, 'all']]) {
        const fake = fakeTransport((req) => (new URL(req.url).pathname === promotionData.PATHS.summary ? summaryAnswer(name) : trendAnswer(name)));
        const r = await run(['compass', 'promotion-data', '--source', arg], fake, COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fake.sent.map((q) => query(q).source_type), [String(n), String(n)], arg);
        assert.deepEqual(r.json().source, { source: name, sourceType: n });
        assert.equal(r.json().summary.metrics.length, METRIC_NAMES[name].length + 2, `${arg}: the source's own names, and the two the captures never carried`);
        assert.equal(r.json().trend.metrics.length, METRIC_NAMES[name].length, arg);
    }
    const broken = fakeTransport((req) => (new URL(req.url).pathname === promotionData.PATHS.summary ? summaryAnswer() : { code: 0, msg: '', data: 'x' }));
    const r = await run(['compass', 'promotion-data'], broken, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(r.out, '');
    assert.equal(broken.sent.length, 2);
    const first = fakeTransport(() => ({ st: 10008, msg: '账号未登录' }));
    const login = await run(['compass', 'promotion-data'], first, COMMANDS);
    assert.equal(login.code, 77);
    assert.equal(first.sent.length, 1);
});

test('promotion-data: the date_range is the page\'s JSON text — key order end_time_str, start_time_str, start_time, end_time; both epochs at Beijing midnight; it follows the clock', () => {
    const w = { begin: '2026-09-22', end: '2026-09-28' };
    assert.equal(dateRange(w), RANGE);
    assert.deepEqual(Object.keys(JSON.parse(dateRange(w))), ['end_time_str', 'start_time_str', 'start_time', 'end_time']);
    const parsed = JSON.parse(dateRange({ begin: '2026-12-26', end: '2027-01-01' }));
    assert.deepEqual([parsed.start_time_str, parsed.end_time_str], ['2026/12/26 00:00:00', '2027/01/01 00:00:00']);
    assert.equal(parsed.start_time, Date.parse('2026-12-25T16:00:00Z') / 1000, 'Beijing midnight is 16:00 UTC the day before');
    assert.equal(parsed.end_time - parsed.start_time, 6 * 86400);
    assert.deepEqual(sourceOf(undefined), { source: 'all', sourceType: 1 });
    assert.equal(sourceOf('5'), null);
    assert.equal(sourceOf('toString'), null);
});

test('needMetricNames: every name of the source must be there (extras are allowed); the message names the first three missing; an unknown source is a programming error', () => {
    assert.equal(METRIC_NAMES.all.length, 14);
    assert.equal(METRIC_NAMES.coupon.length, 22);
    assert.ok(METRIC_NAMES.all.every((n) => METRIC_NAMES.coupon.includes(n)), 'the 14 are among the 22, as in the captures');
    assert.doesNotThrow(() => needMetricNames(METRIC_NAMES.all, 'all', 'x'));
    assert.doesNotThrow(() => needMetricNames([...METRIC_NAMES.coupon, 'never_seen'], 'coupon', 'x'));
    assert.throws(() => needMetricNames(METRIC_NAMES.all, 'coupon', 'x'), /8 of the 22 metrics every captured answer of this source carried are missing \(coupon_use_rate, market_avg_discount_rate, market_roi_rate, …\)/);
    assert.throws(() => needMetricNames([], 'all', 'x'), /14 of the 14 metrics .* are missing/);
    assert.throws(() => needMetricNames(METRIC_NAMES.all.slice(1), 'all', 'x'), /1 of the 14 metrics every captured answer of this source carried is missing \(coupon_apply_cnt\)/);
    assert.throws(() => needMetricNames(METRIC_NAMES.all.slice(1), 'all', 'x'), (e) => e.code === 'SCHEMA_MISMATCH');
    for (const source of ['other', 'constructor', undefined]) assert.throws(() => needMetricNames([], source, 'x'), TypeError, String(source));
});

test('promotion-data: a figure reads the page\'s val_type — count, fen, rate (percent = value / 100), number; any other type is "no value", never a 0', () => {
    const f = (type, val, ratio = '') => figure({ val, ratio, val_type: type }, 'x');
    assert.deepEqual(f(1, 7), { value: 7, text: null, valueType: 1, unit: 'count', percent: null });
    assert.deepEqual(f(2, 1999), { value: 1999, text: null, valueType: 2, unit: 'fen', percent: null });
    assert.deepEqual(f(3, 1234, '12.34%'), { value: 1234, text: '12.34%', valueType: 3, unit: 'rate', percent: 12.34 });
    assert.deepEqual(f(3, 0, ''), { value: 0, text: null, valueType: 3, unit: 'rate', percent: 0 }, 'a rate of 0 is 0');
    assert.deepEqual(f(4, 3), { value: 3, text: null, valueType: 4, unit: 'number', percent: null });
    for (const type of [0, 5, 9, -1]) assert.deepEqual(f(type, 0), { value: null, text: null, valueType: type, unit: null, percent: null }, String(type));
    assert.deepEqual(f(0, 5, 'x%'), { value: null, text: null, valueType: 0, unit: null, percent: null }, 'a figure of no type has no text either');
});

test('promotion-data: help names the two sources, the window, what is not verified; no selection beyond them', () => {
    const h = promotionData.help;
    assert.match(h.split('\n')[0], /^dy compass promotion-data — .* \(read only\)$/);
    assert.match(h, /--source <s>/);
    assert.match(h, /--part <p>/);
    assert.match(h, /NOT 罗盘's 21/);
    assert.match(h, /Every metric name the captures carried for the source \(14 for all, 22 for coupon\) must be present/);
    assert.match(h, /series 0, 2 and 3 are required/);
    assert.match(h, /Not verified/);
    for (const o of ['execute', 'date-type', 'window', 'status', 'coupon-type', 'date-range']) assert.equal(Object.hasOwn(promotionData.options, o), false, `no --${o}`);
});

// ---- the coupon list -------------------------------------------------------------------------------------------------------------------

// every captured row of the list carried ALL 22 names of source 7: three with values of their own, a filler for each of the other 19
const COUPON_SPECIAL = ['coupon_apply_cnt', 'market_pay_amount', 'coupon_use_rate'];
const couponFillerNames = METRIC_NAMES.coupon.filter((n) => !COUPON_SPECIAL.includes(n));
const couponRow = (i) => ({
    stats_data: {
        coupon_apply_cnt: stat('测试领取数', fig(1, 10 + i), { compare: fig(3, 100 + i, `${1 + i / 100}%`) }),
        market_pay_amount: stat('测试支付金额', fig(2, 5000 + i)),
        coupon_use_rate: stat('测试使用率', fig(3, 2500 + i, `${25 + i / 100}%`)),
        ...Object.fromEntries(couponFillerNames.map((n) => [n, fillerStat()])),
    },
    promotion_base_info: {
        activity_id: `81000000000000${String(10 + i).padStart(2, '0')}`,
        activity_name: `测试券${i + 1}`, valid_time: { start_time: epoch(`2026-09-0${i + 1}`), end_time: epoch(`2026-09-0${i + 5}`, '23:59:59') },
        apply_time: { start_time: epoch(`2026-09-0${i + 1}`), end_time: epoch(`2026-09-0${i + 5}`, '23:59:59') }, pre_start_time: 0, promotion_tag: '', discount_type: i, discount_description: '',
        business_code: '', prod_id: '', prod_name: '', cover: `https://example.invalid/c${i}.png`, status: 0, activity_sub_type: 0, channel_id: '', jump_url: `https://example.invalid/j${i}`,
    },
    prod_list: null,
});
const couponAnswer = (rows, total = rows.length, page = 1) => ({ code: 0, msg: '', data: rows, total, page: page - 1, size: 10 });

listMatrix({
    command: 'promotion-coupons', mod: promotionCoupons, path: promotionCoupons.PATH, pageSize: 10, window: null, plainRows: true, noPageResult: true, flat: true, pageParam: 'page',
    listHolder: (a) => a, listKey: 'data', totalHolder: (a) => a,
    expectedQuery: (page, size) => ({ source_type: '7', status: '0', page: String(page), page_size: String(size), DownloadExcel: 'false', coupon_type: '1' }),
    row: couponRow, answer: couponAnswer,
    expectRows: (rows) => {
        assert.equal(rows.length, 2);
        const [a, b] = rows;
        assert.deepEqual([a.activityId, a.name, a.validFrom, a.validTo, a.applyFrom, a.applyTo, a.preStartTime, a.status, a.discountType, a.activitySubType],
            ['8100000000000010', '测试券1', '2026-09-01 00:00:00', '2026-09-05 23:59:59', '2026-09-01 00:00:00', '2026-09-05 23:59:59', null, 0, 0, 0]);
        assert.deepEqual([b.activityId, b.name, b.validFrom, b.validTo, b.discountType], ['8100000000000011', '测试券2', '2026-09-02 00:00:00', '2026-09-06 23:59:59', 1]);
        assert.deepEqual(a.metrics.map((m) => m.metric), [...COUPON_SPECIAL, ...couponFillerNames]);
        assert.equal(a.metrics.length, 22);
        assert.deepEqual(a.metrics.slice(3), couponFillerNames.map(expectedFiller), 'the fillers read like any other metric');
        assert.deepEqual(a.metrics[0].value, { value: 10, text: null, valueType: 1, unit: 'count', percent: null });
        assert.deepEqual(b.metrics[0].value, { value: 11, text: null, valueType: 1, unit: 'count', percent: null });
        assert.deepEqual(b.metrics[1].value, { value: 5001, text: null, valueType: 2, unit: 'fen', percent: null });
        assert.deepEqual(b.metrics[2].value, { value: 2501, text: '25.01%', valueType: 3, unit: 'rate', percent: 25.01 });
        assert.equal(a.metrics[0].industry, null);
        const text = JSON.stringify(rows);
        assert.equal(text.includes('example.invalid'), false, 'no cover or jump URL');
        assert.deepEqual(Object.keys(a), ['activityId', 'name', 'validFrom', 'validTo', 'applyFrom', 'applyTo', 'preStartTime', 'status', 'discountType', 'activitySubType', 'metrics']);
    },
    breakers: {
        'promotion_base_info missing': (a) => { delete a.data[0].promotion_base_info; },
        'promotion_base_info a string': (a) => { a.data[0].promotion_base_info = 'x'; },
        'activity_id missing': (a) => { delete a.data[0].promotion_base_info.activity_id; },
        'activity_id not digits': (a) => { a.data[0].promotion_base_info.activity_id = 'abc'; },
        'activity_id a number above 2^53': (a) => { a.data[0].promotion_base_info.activity_id = 8100000000000000001; },
        'activity_name missing': (a) => { delete a.data[0].promotion_base_info.activity_name; },
        'valid_time missing': (a) => { delete a.data[0].promotion_base_info.valid_time; },
        'valid_time.start_time in text': (a) => { a.data[0].promotion_base_info.valid_time.start_time = '1790000000'; },
        'valid_time.end_time negative': (a) => { a.data[0].promotion_base_info.valid_time.end_time = -1; },
        'apply_time missing': (a) => { delete a.data[0].promotion_base_info.apply_time; },
        'pre_start_time missing': (a) => { delete a.data[0].promotion_base_info.pre_start_time; },
        'status missing': (a) => { delete a.data[0].promotion_base_info.status; },
        'status in text': (a) => { a.data[0].promotion_base_info.status = '0'; },
        'discount_type missing': (a) => { delete a.data[0].promotion_base_info.discount_type; },
        'activity_sub_type fractional': (a) => { a.data[0].promotion_base_info.activity_sub_type = 0.5; },
        'stats_data missing': (a) => { delete a.data[0].stats_data; },
        'stats_data empty': (a) => { a.data[0].stats_data = {}; },
        'a required metric missing (a filler)': (a) => { delete a.data[0].stats_data.market_roi_rate; },
        'a required metric missing (one with values of its own)': (a) => { delete a.data[0].stats_data.coupon_use_rate; },
        'a required metric missing on the SECOND row only': (a) => { delete a.data[1].stats_data.coupon_use_cnt; },
        'the last required metric missing': (a) => { delete a.data[0].stats_data[METRIC_NAMES.coupon.at(-1)]; },
        'the summary\'s 14 names only (source 1\'s set is not a coupon row\'s)': (a) => { for (const n of METRIC_NAMES.coupon.filter((x) => !METRIC_NAMES.all.includes(x))) delete a.data[0].stats_data[n]; },
        'a metric without val': (a) => { delete a.data[0].stats_data.market_pay_amount.val; },
        'a metric without field_name': (a) => { delete a.data[0].stats_data.market_pay_amount.field_name; },
        'a metric without industry_data': (a) => { delete a.data[0].stats_data.market_pay_amount.industry_data; },
    },
    extraUsage: [['--status', '2'], ['--coupon-type', '2'], ['--source', 'coupon'], ['--from', '2026-09-01']],
});

test('promotion-coupons: a coupon listed twice is reported (duplicateIds) and the read is not complete, not refused', async () => {
    const rows = [couponRow(0), couponRow(1)];
    rows[1].promotion_base_info.activity_id = rows[0].promotion_base_info.activity_id;
    const r = await run(['compass', 'promotion-coupons'], fakeTransport(() => couponAnswer(rows)), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().duplicateIds, ['8100000000000010']);
    assert.equal(r.json().complete, false);
});

test('promotion-coupons: the request carries the page\'s two headers and no date; the platform\'s order is kept', async () => {
    const fake = fakeTransport(() => couponAnswer([couponRow(0), couponRow(1)]));
    const r = await run(['compass', 'promotion-coupons'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => q.headers), [HEADERS]);
    const q = query(fake.sent[0]);
    for (const k of ['date_type', 'date_range', 'begin_date', 'end_date']) assert.equal(Object.hasOwn(q, k), false, `no ${k}`);
    assert.equal(r.json().window, undefined);
    assert.deepEqual(r.json().rows.map((x) => x.activityId), ['8100000000000010', '8100000000000011']);
    assert.match(promotionCoupons.help, /No window: the request carries no date/);
    assert.doesNotMatch(promotionCoupons.help, /--execute/);
});
