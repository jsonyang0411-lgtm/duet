import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as promotionData from '../src/commands/compass/promotion-data.mjs';
import * as promotionCoupons from '../src/commands/compass/promotion-coupons.mjs';
import { METRIC_NAMES, dateRange, figure, needMetricNames, sourceOf } from '../src/commands/compass/promotion-common.mjs';
import { NOW, fakeTransport as harnessTransport, listMatrix, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { LATEST_EARLY, RANGE as CONFIG_RANGE, addDays, dataCalls, pathsOf, pickerConfig, withPickerFetch } from './compass-picker-fixtures.mjs';

// `compass promotion-data | promotion-coupons` (CP-11) against a stand-in platform. Every number and text here is made up; the shapes are the ones the 2026-09-28 page captures showed.
// The test clock is 2026-09-29 10:00 Beijing time: the last 7 days are 2026-09-22 … 2026-09-28.

const COMMANDS = { compass: { 'promotion-data': promotionData, 'promotion-coupons': promotionCoupons } };
// `promotion-data` reads its page's date picker first (src/commands/compass/picker-window.mjs): the fakes of this file answer that read themselves (the usual configuration, whose last day with data is
// yesterday of the test clock; `{ picker: { config, status } }` gives another). The configuration's request does not reach fake.sent, which keeps the command's own requests. `promotion-coupons`
// never asks for it, and nothing changes for it.
const fakeTransport = (handler, opts = { picker: true }) => harnessTransport(handler, opts);
const DAYS = ['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28'];
const HEADERS = [['X-Ecom-Platform-Source', 'helpdesk|compass'], ['Agw-Js-Conv', 'str']];
const epoch = (day, time = '00:00:00') => Date.parse(`${day}T${time}+08:00`) / 1000;
const RANGE = JSON.stringify({ end_time_str: '2026/09/28 00:00:00', start_time_str: '2026/09/22 00:00:00', start_time: epoch('2026-09-22'), end_time: epoch('2026-09-28') });
const WINDOW = { dateType: '2', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' };
const SUMMARY_QUERY = (sourceType) => ({ date_type: '2', date_range: RANGE, source_type: String(sourceType) });
/** The window a request asked for (its date_range text, the page's JSON), as Beijing days. */
const windowOfRequest = (req) => {
    const r = JSON.parse(new URL(req.url).searchParams.get('date_range'));
    const day = (stamp) => stamp.slice(0, 10).replace(/\//g, '-');
    return { begin: day(r.start_time_str), end: day(r.end_time_str) };
};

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

const PICKER = { biz: 'promotion_tool_analysis', path: '/shop/sell-analysis' };

readMatrix({
    command: 'promotion-data', label: '--part summary', argv: ['--part', 'summary'], mod: promotionData, path: promotionData.PATHS.summary,
    picker: PICKER, pickerLabel: '罗盘营销数据', datesOf: windowOfRequest,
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
const trendMetric = (label, type, k, days = DAYS) => ({
    data_trend: { 0: points(type, k * 100, days), 1: points(type, k * 100 + 10, days), 2: points(type, k * 100 + 20, days), 3: points(type, k * 100 + 30, days) }, data_source_list: [], field_name: label,
});
// the trend carries the SAME names as the summary: three metrics of their own, the rest fillers (k 9: their values differ from the three)
const TREND_SPECIAL = ['coupon_apply_cnt', 'market_pay_amount', 'market_rate'];
const trendFillerNames = (source = 'all') => METRIC_NAMES[source].filter((n) => !TREND_SPECIAL.includes(n));
const trendAnswer = (source = 'all', days = DAYS) => ({
    code: 0, msg: '',
    data: {
        coupon_apply_cnt: trendMetric('趋势领取', 1, 1, days), market_pay_amount: trendMetric('趋势金额', 2, 2, days), market_rate: trendMetric('趋势占比', 3, 3, days),
        ...Object.fromEntries(trendFillerNames(source).map((n) => [n, trendMetric('趋势填充', 1, 9, days)])),
    },
});
/** The trend answer for the window the request asked for: seven points a series, on the window's days. */
const trendFor = (req) => {
    const { end } = windowOfRequest(req);
    return trendAnswer('all', Array.from({ length: 7 }, (_, i) => addDays(end, i - 6)));
};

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
    picker: PICKER, pickerLabel: '罗盘营销数据', datesOf: windowOfRequest, answerFor: trendFor,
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
        'a series with eight points (the first day twice)': tm('market_rate', (m) => { m.data_trend[0].push({ ...m.data_trend[0][0] }); }),
        'a series with a day twice in a row': tm('market_rate', (m) => { m.data_trend[0].splice(3, 0, { ...m.data_trend[0][3] }); }),
        'a series with a gap (the middle point missing)': tm('market_rate', (m) => { m.data_trend[0].splice(3, 1); }),
        'a series with a day before the window': tm('market_rate', (m) => { m.data_trend[0].unshift({ ...m.data_trend[0][0], timestamp: m.data_trend[0][0].timestamp - 86400 }); }),
        'a series with a day after the window': tm('market_rate', (m) => { m.data_trend[0].push({ ...m.data_trend[0][6], timestamp: m.data_trend[0][6].timestamp + 86400 }); }),
        'a series of the right length, all of it one day late': tm('market_rate', (m) => { for (const p of m.data_trend[0]) p.timestamp += 86400; }),
        'a series of the right length, all of it one day early': tm('market_rate', (m) => { for (const p of m.data_trend[0]) p.timestamp -= 86400; }),
        'a series with two points swapped': tm('market_rate', (m) => { const s = m.data_trend[0]; [s[2], s[3]] = [s[3], s[2]]; }),
        'a series whose days run backwards': tm('market_rate', (m) => { m.data_trend[0].reverse(); }),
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
    assert.match(h, /shortSeries/, 'a series that holds fewer days than the window is documented');
    assert.match(h, /\[TREND_SERIES_SHORT\]/, 'and so is the note');
    assert.match(h, /gap, a repeated day, a day out of order/, 'and what stays a changed answer');
    assert.match(h, /Not verified/);
    for (const o of ['execute', 'date-type', 'window', 'status', 'coupon-type', 'date-range']) assert.equal(Object.hasOwn(promotionData.options, o), false, `no --${o}`);
});

// --- compass promotion-data reads its page's date picker first -----------------------------------------------------------------
// The 销售分析 page (/shop/sell-analysis) asks GET data_range_v2 with data_type promotion_tool_analysis and path /shop/sell-analysis once on load (capture sell.json, 2026-09-28: record 57), then the coupon
// list (58) and the summary and trend (64, 65; again 66, 67). The page code says where the marketing request's window comes from: the page's picker is built with bizType "promotion_tool_analysis", and its
// onChange turns the picker's value into the request's date_type (the marketing service's own enum: 近7天 -> LAST_7_DAYS 2) and date_range { end_time_str, start_time_str, start_time, end_time } from the
// picker's begin_date / end_date (marketing/static/js/async/shop_business_part.70b3db70.js, the component R) - so the window is the picker's, not the clock's. At 02:38 on 2026-10-10 `dy compass promotion-data`
// with no arguments answered [SCHEMA_MISMATCH] 罗盘营销数据趋势 coupon_apply_cnt series 0: has 6 points, not the 7 days of the window (the request's window ended on 2026-10-09; the platform's last day with
// data was 2026-10-08). With the picker's window, 2026-10-02 … 2026-10-08, the main window read the platform's answer at 03:52 the same night: series 1, 2 and 3 held the seven days, series 0 (the shop's own)
// held SIX - 2026-10-02 … 2026-10-07 - for every indicator looked at, each point carrying its own timestamp. So the missing point was not a day the platform lacked: a series can end before the window does,
// and the command reads such a series as it is (the tests below).

const SUMMARY_URL_BEFORE = 'https://compass.jinritemai.com/marketing/marketing_data/v1/query_promotion_data_compass?date_type=2&date_range=%7B%22end_time_str%22%3A%222026%2F09%2F28+00%3A00%3A00%22%2C%22start_time_str%22%3A%222026%2F09%2F22+00%3A00%3A00%22%2C%22start_time%22%3A1790006400%2C%22end_time%22%3A1790524800%7D&source_type=1';
const TREND_URL_BEFORE = 'https://compass.jinritemai.com/marketing/marketing_data/v1/query_promotion_data_trend_compass?date_type=2&date_range=%7B%22end_time_str%22%3A%222026%2F09%2F28+00%3A00%3A00%22%2C%22start_time_str%22%3A%222026%2F09%2F22+00%3A00%3A00%22%2C%22start_time%22%3A1790006400%2C%22end_time%22%3A1790524800%7D&source_type=1';
const dataOf = (req) => (new URL(req.url).pathname === promotionData.PATHS.summary ? summaryAnswer() : trendFor(req));

test('compass promotion-data: with a last day with data of yesterday both requests are byte-for-byte what they were before the configuration was read (URL, headers, body)', async () => {
    const fake = fakeTransport(dataOf);
    const r = await run(['compass', 'promotion-data'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [CONFIG_RANGE, promotionData.PATHS.summary, promotionData.PATHS.trend]);
    assert.deepEqual(fake.sent.map((q) => q.url), [SUMMARY_URL_BEFORE, TREND_URL_BEFORE]);
    assert.deepEqual(fake.sent.map((q) => q.headers), [HEADERS, HEADERS]);
    assert.deepEqual(fake.sent.map((q) => q.body), [null, null]);
    assert.deepEqual(r.json().window, WINDOW);
    assert.equal(r.err, '');
});

test('compass promotion-data: a last day with data two days before today puts that day in the date_range of both requests; the configuration is read once for both parts; ONE note; the trend\'s seven points are the window\'s seven days', async () => {
    const fake = fakeTransport(dataOf, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'promotion-data'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(fake.order), [CONFIG_RANGE, promotionData.PATHS.summary, promotionData.PATHS.trend], 'one read of the configuration for both parts, before the first');
    for (const req of fake.sent) {
        assert.deepEqual(windowOfRequest(req), { begin: '2026-09-21', end: '2026-09-27' });
        const range = JSON.parse(new URL(req.url).searchParams.get('date_range'));
        assert.deepEqual([range.start_time, range.end_time], [epoch('2026-09-21'), epoch('2026-09-27')]);
        assert.equal(new URL(req.url).searchParams.get('date_type'), '2', 'the marketing service\'s own date_type for the last 7 days, whatever the picker\'s window');
    }
    assert.deepEqual(r.json().window, { dateType: '2', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 罗盘营销数据: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n');
    assert.equal(r.json().trend.metrics[0].series[0].points.length, 7);
    assert.equal(r.json().trend.metrics[0].series[0].points[6].date, '2026-09-27');
});

// The live shape (the main window, 2026-10-10 03:52, page transport, read only; key names and days only): for the window 2026-10-02 … 2026-10-08 the trend answer held, per indicator, series 1, 2 and 3 with the
// seven days and series 0 with SIX - 2026-10-02 … 2026-10-07. The same shape here, on the test clock's window 2026-09-21 … 2026-09-27: series 0 holds 09-21 … 09-26.
const shortOwn = (req) => {
    const a = trendFor(req);
    for (const m of Object.values(a.data)) m.data_trend[0] = m.data_trend[0].slice(0, 6);
    return a;
};
const SHORT_NOTE = '[TREND_SERIES_SHORT] 罗盘营销数据趋势: the window is 2026-09-21 … 2026-09-27 (7 days), but series 0 (本店铺) holds 2026-09-21 … 2026-09-26 (6 days) on 14 of 14 metrics — every point is labelled by its own timestamp, trend.shortSeries lists the short series\n';
const WINDOW_NOTE = '[WINDOW_NOT_YESTERDAY] 罗盘营销数据: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n';

test('compass promotion-data: a trend series that holds fewer days than the window (the night of 2026-10-10: the shop\'s own series one day short, the comparison series whole) is read as it is - every point labelled by its own timestamp, the result lists the short series and ONE note on stderr says which days it holds', async () => {
    const fake = fakeTransport(shortOwn, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'promotion-data', '--part', 'trend'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const { metrics, shortSeries } = r.json().trend;
    assert.deepEqual(windowOfRequest(fake.sent[0]), { begin: '2026-09-21', end: '2026-09-27' });
    const own = metrics[0].series.map((x) => [x.key, x.points.map((p) => p.date)]);
    assert.deepEqual(own[0], [0, ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26']], 'series 0 holds six days, each dated by its own timestamp');
    for (const [key, dates] of own.slice(1)) assert.equal(dates.length, 7, `series ${key} holds the whole window`);
    assert.deepEqual(metrics[0].series[0].points.map((p) => p.timestamp), ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26'].map((d) => epoch(d)), 'the timestamps are the platform\'s');
    assert.deepEqual(shortSeries, [{ key: 0, name: '本店铺', from: '2026-09-21', to: '2026-09-26', days: 6, metrics: Object.keys(shortOwn(fake.sent[0]).data) }], 'the result says which days the short series holds, and on which metrics');
    assert.equal(shortSeries[0].metrics.length, 14);
    assert.equal(r.err, WINDOW_NOTE + SHORT_NOTE, 'the window note first, then ONE note for all 14 short series');
});

test('compass promotion-data: with both parts the short-series note comes when the trend is read - after the summary request, after the window note - and --raw keeps the platform\'s answer as sent', async () => {
    const answers = (req) => (new URL(req.url).pathname === promotionData.PATHS.summary ? summaryAnswer() : shortOwn(req));
    const both = fakeTransport(answers, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const r = await run(['compass', 'promotion-data'], both, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, WINDOW_NOTE + SHORT_NOTE);
    assert.deepEqual(Object.keys(r.json().trend), ['metrics', 'shortSeries']);
    assert.equal(r.json().summary.metrics.length, 16, 'the summary is as it was');
    const only = fakeTransport(answers, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const s = await run(['compass', 'promotion-data', '--part', 'summary'], only, COMMANDS);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.err, WINDOW_NOTE, 'no trend is read, so no series can be short');
    const raw = fakeTransport(answers, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const w = await run(['compass', 'promotion-data', '--part', 'trend', '--raw'], raw, COMMANDS);
    assert.equal(w.code, 0, w.err);
    assert.deepEqual(w.json().response, { trend: shortOwn(raw.sent[0]) }, 'the answer as the platform sent it');
    assert.equal(w.err, WINDOW_NOTE + SHORT_NOTE, 'the answer is checked with --raw too, and says so');
});

test('compass promotion-data: a series is any run of consecutive days of the window - it may end early, start late, sit in the middle or be a single day - and every group of short series is named in the note and the result', async () => {
    const days = (from, to) => DAYS.slice(from, to + 1);
    const a = trendAnswer();
    const cut = (metric, series, from, to) => { a.data[metric].data_trend[series] = a.data[metric].data_trend[series].filter((p) => days(from, to).includes(new Date(p.timestamp * 1000 + 8 * 3600e3).toISOString().slice(0, 10))); };
    cut('coupon_apply_cnt', 0, 0, 5);   // ends early
    cut('coupon_use_cnt', 0, 1, 6);     // starts late
    cut('market_rate', 2, 2, 4);        // in the middle
    cut('market_pay_amount', 3, 6, 6);  // a single day
    const r = await run(['compass', 'promotion-data', '--part', 'trend'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const held = (metric, series) => r.json().trend.metrics.find((m) => m.metric === metric).series.find((x) => x.key === series).points.map((p) => p.date);
    assert.deepEqual(held('coupon_apply_cnt', 0), days(0, 5));
    assert.deepEqual(held('coupon_use_cnt', 0), days(1, 6));
    assert.deepEqual(held('market_rate', 2), days(2, 4));
    assert.deepEqual(held('market_pay_amount', 3), days(6, 6));
    assert.deepEqual(r.json().trend.shortSeries, [
        { key: 0, name: '本店铺', from: '2026-09-22', to: '2026-09-27', days: 6, metrics: ['coupon_apply_cnt'] },
        { key: 0, name: '本店铺', from: '2026-09-23', to: '2026-09-28', days: 6, metrics: ['coupon_use_cnt'] },
        { key: 2, name: '同行标杆', from: '2026-09-24', to: '2026-09-26', days: 3, metrics: ['market_rate'] },
        { key: 3, name: '同行基准', from: '2026-09-28', to: '2026-09-28', days: 1, metrics: ['market_pay_amount'] },
    ], 'one entry for each series and held range - ordered by series, then by the days held - with the metrics that have it, in the answer\'s order');
    assert.equal(r.err, '[TREND_SERIES_SHORT] 罗盘营销数据趋势: the window is 2026-09-22 … 2026-09-28 (7 days), but series 0 (本店铺) holds 2026-09-22 … 2026-09-27 (6 days) on 1 of 14 metrics; series 0 (本店铺) holds 2026-09-23 … 2026-09-28 (6 days) on 1 of 14 metrics; series 2 (同行标杆) holds 2026-09-24 … 2026-09-26 (3 days) on 1 of 14 metrics; series 3 (同行基准) holds 2026-09-28 … 2026-09-28 (1 day) on 1 of 14 metrics — every point is labelled by its own timestamp, trend.shortSeries lists the short series\n');
});

test('compass promotion-data: an empty series is empty, not short - and a trend whose series all hold the whole window has no shortSeries and says nothing on stderr', async () => {
    const a = trendAnswer();
    a.data.market_rate.data_trend[1] = [];
    const r = await run(['compass', 'promotion-data', '--part', 'trend'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().trend.metrics[2].series[1], { key: 1, name: '同行顶尖', points: [] });
    assert.deepEqual(Object.keys(r.json().trend), ['metrics'], 'nothing short, nothing listed');
    assert.equal(r.err, '');
});

test('compass promotion-data: a point outside the window, a gap, a repeated day, a day out of order or a time that is not Beijing midnight is still a changed answer (SCHEMA_MISMATCH) - the error says which point and why', async () => {
    const cases = {
        'a day after the window': [(m) => { m.data_trend[0].push({ ...m.data_trend[0][6], timestamp: m.data_trend[0][6].timestamp + 86400 }); }, /series 0 point 7 is the day 2026-09-29, which is not a day of the window \(2026-09-22 … 2026-09-28\)/],
        'a day before the window': [(m) => { m.data_trend[0].unshift({ ...m.data_trend[0][0], timestamp: m.data_trend[0][0].timestamp - 86400 }); }, /series 0 point 0 is the day 2026-09-21, which is not a day of the window/],
        'a gap': [(m) => { m.data_trend[0].splice(3, 1); }, /series 0 point 3 is the day 2026-09-26, not the day after point 2 \(2026-09-24\)/],
        'a repeated day': [(m) => { m.data_trend[0].splice(3, 0, { ...m.data_trend[0][2] }); }, /series 0 point 3 is the day 2026-09-24, not the day after point 2 \(2026-09-24\)/],
        'a day out of order': [(m) => { const s = m.data_trend[0]; [s[1], s[2]] = [s[2], s[1]]; }, /series 0 point 1 is the day 2026-09-24, not the day after point 0 \(2026-09-22\)/],
        'a time that is not midnight': [(m) => { m.data_trend[0][1].timestamp += 3600; }, /series 0 point 1 .*Beijing midnight/],
    };
    for (const [name, [damage, error]] of Object.entries(cases)) {
        const a = trendAnswer();
        damage(a.data.market_rate);
        const r = await run(['compass', 'promotion-data', '--part', 'trend'], fakeTransport(() => a), COMMANDS);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\] 罗盘营销数据趋势 market_rate/, name);
        assert.match(r.err, error, name);
        assert.equal(r.out, '', name);
        assert.doesNotMatch(r.err, /TREND_SERIES_SHORT/, `${name}: a refused answer is not described as a short series`);
    }
});

test('compass promotion-data: with a last day with data two days before today the picker\'s window asks for the seven days that have data, and the whole answer is seven points a series with no note beyond the window\'s', async () => {
    const early = fakeTransport(trendFor, { picker: { config: pickerConfig({ latest: LATEST_EARLY }) } });
    const ok = await run(['compass', 'promotion-data', '--part', 'trend'], early, COMMANDS);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(windowOfRequest(early.sent[0]), { begin: '2026-09-21', end: '2026-09-27' }, 'the window ends on the last day with data');
    assert.equal(ok.json().trend.metrics[0].series[0].points.length, 7);
    assert.equal(ok.err, WINDOW_NOTE);
});

test('compass promotion-data: a configuration that cannot be read ends the run before the summary - the part asked for is not sent, nothing is retried', async () => {
    for (const part of [[], ['--part', 'summary'], ['--part', 'trend']]) {
        const fake = fakeTransport(() => { throw new Error('must not send'); }, { picker: { config: { st: 7, msg: '测试拒绝' } } });
        const r = await run(['compass', 'promotion-data', ...part], fake, COMMANDS);
        assert.equal(r.code, 1, part.join(' '));
        assert.match(r.err, /\[PLATFORM_ERROR\] 罗盘营销数据 date configuration \(data_range_v2\): st 7 — 测试拒绝/);
        assert.equal(r.out, '');
        assert.deepEqual(pathsOf(fake.order), [CONFIG_RANGE]);
        assert.equal(fake.sent.length, 0);
    }
});

test('compass promotion-data over HTTP: the configuration first, once, then the two requests of the parts with its window; the configuration read is one request more', async () => {
    const file = sessionAt(['compass']);
    const early = fakeFetch(withPickerFetch(({ url }) => (url.pathname === promotionData.PATHS.summary ? summaryAnswer() : trendFor({ url: url.href })), () => pickerConfig({ latest: LATEST_EARLY })));
    const r = await runHttp(['compass', 'promotion-data', '--transport', 'http', '--session-file', file], { fetch: early, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(early.calls.map((c) => new URL(c.url).pathname), [CONFIG_RANGE, promotionData.PATHS.summary, promotionData.PATHS.trend]);
    assert.deepEqual([...new URL(early.calls[0].url).searchParams], [['data_type', 'promotion_tool_analysis'], ['path', '/shop/sell-analysis']]);
    assert.equal(dataCalls(early).length, 2);
    assert.equal(r.json().transport.platformRequests, 3, 'the configuration read is one request more than the two parts alone');
    assert.deepEqual(r.json().window.end, '2026-09-27');
    assert.match(r.err, /\[WINDOW_NOT_YESTERDAY\]/);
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
