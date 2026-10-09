import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as promotionReview from '../src/commands/compass/promotion-review.mjs';
import { fakeTransport, cell, query, readMatrix, run } from './compass-analysis-harness.mjs';

// `compass promotion-review` (CP-11) against a stand-in platform. Every id, name and number here is made up; the shapes are the ones the
// 2026-09-28 page captures showed. The four parts are tested as four requests (readMatrix with --part), then together.

const COMMANDS = { compass: { 'promotion-review': promotionReview } };
const PATHS = promotionReview.PATHS;
const base = (extra) => ({ BaseResp: { StatusCode: 0, StatusMessage: '' }, st: 0, msg: '', ...extra });
const metaOf = (names) => names.map((n) => ({ children: [], index_display: `标签${n}`, index_name: n, index_tip: `说明${n}` }));

// ---- index and overview: cards of one row -------------------------------------------------------------------------------------------

const INDEX = { pay_amt: [3, 8100, 0.375, 2200], pay_cnt: [5, 45, 0.5, 15], prod_show_cnt: [5, 91000, 0.125, 11000] };
const indexAnswer = () => base({
    data: [{ cell_info: Object.fromEntries(Object.entries(INDEX).map(([n, [u, v, r, inc]]) => [n, {
        [`${n}_index_values`]: { cell_type: 2, children: [], index_values: { value: cell(u, v), extra_value: { promotion_incr_ratio: cell(4, r), promotion_incr_value: cell(u, inc) } } },
    }])) }],
    meta: metaOf(Object.keys(INDEX)),
});
const OVERVIEW = { apply_activity_cnt: 3, apply_live_cnt: 7, apply_product_cnt: 12 };
const overviewAnswer = () => base({
    data: [{ cell_info: Object.fromEntries(Object.entries(OVERVIEW).map(([n, v]) => [n, { [`${n}_index_values`]: { cell_type: 2, children: [], index_values: { extra_value: {}, value: cell(5, v) } } }])) }],
    meta: metaOf(Object.keys(OVERVIEW)),
});
const editCard = (fn) => (a) => fn(a.data[0].cell_info, a);

readMatrix({
    command: 'promotion-review', label: '--part index', argv: ['--part', 'index'], mod: promotionReview, path: PATHS.index,
    expectedQuery: () => ({}), answer: indexAnswer, rawOf: (a) => ({ index: a }),
    expectResult: (res) => {
        assert.deepEqual(Object.keys(res).filter((k) => !['site', 'command'].includes(k)), ['index'], 'only the part asked for');
        assert.deepEqual(res.index.indicators.map((i) => i.indicator), ['pay_amt', 'pay_cnt', 'prod_show_cnt'], 'in meta\'s order');
        const [pay, cnt, show] = res.index.indicators;
        assert.deepEqual([pay.label, pay.value, pay.unit, pay.changeRatio], ['标签pay_amt', 8100, 'fen', null]);
        assert.deepEqual(pay.extra, { promotion_incr_ratio: { value: 0.375, unit: 'ratio', unitCode: 4 }, promotion_incr_value: { value: 2200, unit: 'fen', unitCode: 3 } });
        assert.deepEqual([cnt.value, cnt.unit, cnt.extra.promotion_incr_value.value, cnt.extra.promotion_incr_value.unit, cnt.extra.promotion_incr_ratio.value], [45, 'count', 15, 'count', 0.5]);
        assert.deepEqual([show.value, show.extra.promotion_incr_value.value, show.extra.promotion_incr_ratio.value], [91000, 11000, 0.125]);
        for (const i of res.index.indicators) assert.equal(i.trend, undefined, 'no chart is part of this card');
    },
    breakers: {
        'BaseResp missing': (a) => { delete a.BaseResp; },
        'BaseResp code 5': (a) => { a.BaseResp.StatusCode = 5; },
        'BaseResp code text': (a) => { a.BaseResp.StatusCode = '0'; },
        'no row': (a) => { a.data = []; },
        'meta missing': (a) => { delete a.meta; },
        'meta empty while the row has indicators': (a) => { a.meta = []; },
        'meta names an indicator the row lacks': (a) => { a.meta.push({ index_name: 'extra_one', index_display: 'x' }); },
        'the row carries an indicator meta does not name': (a) => { a.meta.pop(); },
        'an indicator without its wrapper': editCard((c) => { delete c.pay_amt.pay_amt_index_values; }),
        'an indicator without index_values': editCard((c) => { delete c.pay_amt.pay_amt_index_values.index_values; }),
        'an indicator without a value cell': editCard((c) => { delete c.pay_amt.pay_amt_index_values.index_values.value; }),
        'a value in text': editCard((c) => { c.pay_amt.pay_amt_index_values.index_values.value = { unit: 3, value: '1' }; }),
        'an extra entry that is not a cell': editCard((c) => { c.pay_amt.pay_amt_index_values.index_values.extra_value.promotion_incr_ratio = 5; }),
        'extra_value text': editCard((c) => { c.pay_amt.pay_amt_index_values.index_values.extra_value = 'x'; }),
    },
    extraUsage: [['--part', 'other'], ['--part', 'constructor'], ['--part', '']],
});

readMatrix({
    command: 'promotion-review', label: '--part overview', argv: ['--part', 'overview'], mod: promotionReview, path: PATHS.overview,
    expectedQuery: () => ({}), answer: overviewAnswer, rawOf: (a) => ({ overview: a }),
    expectResult: (res) => {
        assert.deepEqual(res.overview.indicators.map((i) => [i.indicator, i.label, i.value, i.unit]), [
            ['apply_activity_cnt', '标签apply_activity_cnt', 3, 'count'], ['apply_live_cnt', '标签apply_live_cnt', 7, 'count'], ['apply_product_cnt', '标签apply_product_cnt', 12, 'count'],
        ]);
        assert.deepEqual(res.overview.indicators[0].extra, {});
        assert.equal(new Set(Object.values(OVERVIEW)).size, 3, 'the fixture tells its three counts apart');
    },
    breakers: {
        'BaseResp missing': (a) => { delete a.BaseResp; },
        'no row': (a) => { a.data = []; },
        'an indicator column missing': editCard((c) => { delete c.apply_live_cnt; }),
        'a value without a number type': editCard((c) => { c.apply_live_cnt.apply_live_cnt_index_values.index_values.value = { unit: 5, value: null }; }),
    },
});

// ---- trend ----------------------------------------------------------------------------------------------------------------------

const day = (i) => new Date(Date.parse('2026-08-01T00:00:00Z') + i * 86400e3).toISOString().slice(0, 10).replace(/-/g, '/');
const points = (name, n, base0) => Array.from({ length: n }, (_, i) => ({ extra: {}, index_name: name, x_str: day(i), y: base0 + i * 3 }));
const TREND = { pay_amt: [3, 6, 5000], pay_cnt: [5, 4, 70], prod_show_cnt: [5, 5, 9000] };
const trendAnswer = () => base({
    data: [{ cell_info: Object.fromEntries(Object.entries(TREND).map(([n, [u, len, b0]]) => [n, {
        [`${n}_chart`]: { cell_type: 3, children: [], chart: {
            axis_config: [{ children: [], index_display: `图${n}`, index_name: n, index_tip: '' }], axis_data: { [n]: points(n, len, b0) }, chart_type: 1, extra: {}, item_type: 1, unit_type: { [n]: u },
        } },
    }])) }],
    meta: metaOf(Object.keys(TREND)),
});
const chartOfCard = (a, n) => a.data[0].cell_info[n][`${n}_chart`].chart;

readMatrix({
    command: 'promotion-review', label: '--part trend', argv: ['--part', 'trend'], mod: promotionReview, path: PATHS.trend,
    expectedQuery: () => ({ index_name: 'pay_amt' }), answer: trendAnswer, rawOf: (a) => ({ trend: a }),
    expectResult: (res) => {
        assert.deepEqual(res.trend.series.map((s) => [s.indicator, s.label, s.unit, s.unitCode, s.points.length]), [
            ['pay_amt', '标签pay_amt', 'fen', 3, 6], ['pay_cnt', '标签pay_cnt', 'count', 5, 4], ['prod_show_cnt', '标签prod_show_cnt', 'count', 5, 5],
        ], 'the three series have DIFFERENT lengths, as in the capture, and each is read whole');
        assert.deepEqual(res.trend.series[0].points[0], { date: '2026-08-01', label: '2026/08/01', value: 5000 });
        assert.deepEqual(res.trend.series[0].points[5], { date: '2026-08-06', label: '2026/08/06', value: 5015 });
        assert.deepEqual(res.trend.series[1].points[3], { date: '2026-08-04', label: '2026/08/04', value: 79 });
    },
    breakers: {
        'BaseResp missing': (a) => { delete a.BaseResp; },
        'no row': (a) => { a.data = []; },
        'a chart holder missing': (a) => { delete a.data[0].cell_info.pay_amt.pay_amt_chart; },
        'a chart without its object': (a) => { delete a.data[0].cell_info.pay_amt.pay_amt_chart.chart; },
        'a series missing': (a) => { delete chartOfCard(a, 'pay_cnt').axis_data.pay_cnt; },
        'a point label with dashes': (a) => { chartOfCard(a, 'pay_amt').axis_data.pay_amt[1].x_str = '2026-08-02'; },
        'a point label missing': (a) => { delete chartOfCard(a, 'pay_amt').axis_data.pay_amt[1].x_str; },
        'a point y text': (a) => { chartOfCard(a, 'pay_amt').axis_data.pay_amt[1].y = '5'; },
        'a repeated day': (a) => { chartOfCard(a, 'pay_amt').axis_data.pay_amt[2].x_str = chartOfCard(a, 'pay_amt').axis_data.pay_amt[1].x_str; },
        'days out of order': (a) => { const s = chartOfCard(a, 'pay_amt').axis_data.pay_amt; [s[1].x_str, s[2].x_str] = [s[2].x_str, s[1].x_str]; },
        'unit_type text': (a) => { chartOfCard(a, 'pay_amt').unit_type.pay_amt = 'price'; },
        'axis_data a list': (a) => { chartOfCard(a, 'pay_amt').axis_data = []; },
        'meta names an indicator the row lacks': (a) => { a.meta.push({ index_name: 'extra_one', index_display: 'x' }); },
        'meta names an indicator twice': (a) => { a.meta[1].index_name = a.meta[0].index_name; },
        // the series are built from meta alone, so an indicator the row carries and meta does not list would be left out without a word (finding F4)
        'the row carries an indicator meta does not list': (a) => { a.data[0].cell_info.extra_one = a.data[0].cell_info.pay_cnt; },
        'the row carries an indicator meta does not list (as many as meta names, another one swapped in)': (a) => { const c = a.data[0].cell_info; c.other_one = c.prod_show_cnt; delete c.prod_show_cnt; },
    },
});

test('promotion-review --part trend: a point without y is null, not 0; a series with no point at all is an empty list', async () => {
    const a = trendAnswer();
    delete chartOfCard(a, 'pay_amt').axis_data.pay_amt[2].y;
    chartOfCard(a, 'pay_cnt').axis_data.pay_cnt = [];
    const r = await run(['compass', 'promotion-review', '--part', 'trend'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().trend.series[0].points[2].value, null);
    assert.equal(r.json().trend.series[0].points[3].value, 5009);
    assert.deepEqual(r.json().trend.series[1].points, []);
});

// ---- activities ---------------------------------------------------------------------------------------------------------------

const activityRow = (i) => ({
    activity_id: String(30000000000001 + i), activity_name: `测试大促${i + 1}`, end_date: 1790500000 + i * 100000, product_cnt: 4 + i, product_list: i === 1 ? [{ product_id: '1' }, { product_id: '2' }] : [],
    start_date: 1790000000 + i * 100000,
});
const activitiesAnswer = () => base({ data: [activityRow(0), activityRow(1)] });

readMatrix({
    command: 'promotion-review', label: '--part activities', argv: ['--part', 'activities'], mod: promotionReview, path: PATHS.activities,
    expectedQuery: () => ({ index_name: 'pay_amt' }), answer: activitiesAnswer, rawOf: (a) => ({ activities: a }),
    emptyAnswer: () => base({ data: [] }), expectEmpty: (res) => assert.deepEqual(res.activities.activities, []),
    expectResult: (res) => {
        const [a, b] = res.activities.activities;
        assert.deepEqual(a, {
            activityId: '30000000000001', name: '测试大促1', startTimestamp: 1790000000, startDate: '2026-09-21', endTimestamp: 1790500000, endDate: '2026-09-27', productCount: 4, productsListed: 0,
        });
        assert.deepEqual([b.activityId, b.name, b.startTimestamp, b.startDate, b.endDate, b.productCount, b.productsListed], ['30000000000002', '测试大促2', 1790100000, '2026-09-23', '2026-09-28', 5, 2]);
    },
    breakers: {
        'BaseResp missing': (a) => { delete a.BaseResp; },
        'data an object': (a) => { a.data = {}; },
        'a row that is a string': (a) => { a.data[0] = 'x'; },
        'activity_id missing': (a) => { delete a.data[0].activity_id; },
        'activity_id not digits': (a) => { a.data[0].activity_id = 'abc'; },
        'activity_id a number above 2^53': (a) => { a.data[0].activity_id = 30000000000000000001; },
        'the same activity twice': (a) => { a.data[1].activity_id = a.data[0].activity_id; },
        'activity_name missing': (a) => { delete a.data[0].activity_name; },
        'start_date text': (a) => { a.data[0].start_date = '1790000000'; },
        'end_date negative': (a) => { a.data[0].end_date = -1; },
        'product_cnt missing': (a) => { delete a.data[0].product_cnt; },
        'product_cnt text': (a) => { a.data[0].product_cnt = '4'; },
        'product_list missing': (a) => { delete a.data[0].product_list; },
        'product_list an object': (a) => { a.data[0].product_list = {}; },
    },
});

// ---- together --------------------------------------------------------------------------------------------------------------------

test('promotion-review: without --part the four requests are made in order and each part is in the result; --raw returns the four answers by part', async () => {
    const answers = { [PATHS.index]: indexAnswer(), [PATHS.overview]: overviewAnswer(), [PATHS.trend]: trendAnswer(), [PATHS.activities]: activitiesAnswer() };
    const fake = fakeTransport((req) => answers[new URL(req.url).pathname]);
    const r = await run(['compass', 'promotion-review'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [PATHS.index, PATHS.overview, PATHS.trend, PATHS.activities]);
    assert.deepEqual(fake.sent.map((q) => query(q)), [{}, {}, { index_name: 'pay_amt' }, { index_name: 'pay_amt' }]);
    assert.deepEqual(Object.keys(r.json()).filter((k) => !['site', 'command', 'transport'].includes(k)), ['index', 'overview', 'trend', 'activities']);
    assert.equal(fake.box.made, 1, 'one transport for the four requests');
    const raw = await run(['compass', 'promotion-review', '--raw'], fakeTransport((req) => answers[new URL(req.url).pathname]), COMMANDS);
    assert.deepEqual(raw.json().response, { index: answers[PATHS.index], overview: answers[PATHS.overview], trend: answers[PATHS.trend], activities: answers[PATHS.activities] });
});

test('promotion-review: a part that breaks stops the run and prints nothing — the parts read before it are not shown as if they were the whole', async () => {
    const answers = { [PATHS.index]: indexAnswer(), [PATHS.overview]: overviewAnswer(), [PATHS.trend]: trendAnswer(), [PATHS.activities]: { ...activitiesAnswer(), data: {} } };
    const fake = fakeTransport((req) => answers[new URL(req.url).pathname]);
    const r = await run(['compass', 'promotion-review'], fake, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(r.out, '');
    assert.equal(fake.sent.length, 4);
    const login = await run(['compass', 'promotion-review'], fakeTransport((req) => (new URL(req.url).pathname === PATHS.overview ? { st: 10008, msg: '账号未登录' } : answers[new URL(req.url).pathname])), COMMANDS);
    assert.equal(login.code, 77);
});
