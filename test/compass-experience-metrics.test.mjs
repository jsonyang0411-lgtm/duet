import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as experienceMetrics from '../src/commands/compass/experience-metrics.mjs';
import { EMPTY_SCORE } from '../src/commands/compass/analysis-common.mjs';
import { fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';

// `compass experience-metrics` (CP-12) against a stand-in platform. Every number and text here is made up; the answer shape is the one the 2026-09-28
// page capture showed (the node ids are the platform's fixed metric numbers, the same for every shop).

const COMMANDS = { compass: { 'experience-metrics': experienceMetrics } };
const EMPTY = -9999;
const PERIOD_DATES = ['20260927', '20260920', '20260913', '20260829'];

const mainMetric = (node, k, { vt = 2, dp = 5, dir = 2, level = '优秀', empty = false } = {}) => ({
    node_id: node, title: `测试指标${node}`, ...(level === null ? {} : { level }),
    value: { value_figure: empty ? EMPTY : 0.125 * k, value_type: vt, decimal_places: dp, metric_direction: dir },
    value_period: PERIOD_DATES.map((date, i) => ({ date, value: empty ? EMPTY : 0.125 * k + i / 64, industry_excellent_value: 0.0625 * k })),
    surpass_peers: empty ? EMPTY : 0.5, compare_with_self: empty ? EMPTY : -0.25 * k,
    calculate_numerator: [{ sub_title: `分子${node}`, value: { value_figure: empty ? 4 : 10 + k, value_type: 7, decimal_places: 0 } }],
    calculate_denominator: { sub_title: `分母${node}`, value: { value_figure: empty ? 0 : 80 + k, value_type: 7, decimal_places: 0 } },
    diagnosis_display: { is_display: k % 2 === 0, is_diag_shop: false },
});
const bonusMetric = (node, k, { vt = 9, dp = 0, dir = 0, withRatio = false } = {}) => ({
    node_id: node, title: `测试加减分${node}`, value: { value_figure: k, value_type: vt, decimal_places: dp, metric_direction: dir },
    ...(withRatio ? {
        calculate_numerator: [{ sub_title: `分子${node}`, value: { value_figure: 3, value_type: 7, decimal_places: 0 } }],
        calculate_denominator: { sub_title: `分母${node}`, value: { value_figure: 30, value_type: 7, decimal_places: 0 } },
    } : {}),
    ...(node >= 701 ? { extra_info: { some_info: { count: 1 } } } : {}), score: k,
});

const MAINS = [[108, 1, { vt: 4, dp: 4, dir: 1, level: null, empty: true }], [103, 2, {}], [211, 3, { vt: 3, dp: 4 }], [203, 4, { dir: 1 }], [212, 5, { dp: 6 }],
    [309, 6, { vt: 6, dp: 3, level: '较差' }], [316, 7, { vt: 3, dp: 4 }], [317, 8, {}], [318, 9, { dp: 6 }]];
const BONUS = [[501, 0, {}], [505, 0, {}], [506, 0, {}], [701, 0, { vt: 2, dp: 4, dir: 1, withRatio: true }], [702, 2, { vt: 0 }], [703, 0, { vt: 2, dp: 4, dir: 1, withRatio: true }]];

const answer = () => ({
    st: 0, code: 0, msg: '',
    data: {
        shop_id: 4000000001, shop_name: '', category: '测试类目', shop_order_latest_30_cnt: 321, begin_date: '20260829', current_date: '20260927', has_data: true, score_type: 1,
        done_info: { update_time: 1790500000, done_date: '20260927' }, industry_brand_type: 3, is_qic_shop: false,
        formal_score_metric_info: {
            dajian_shop_type: 0,
            metrics: [...MAINS.map(([n, k, o]) => mainMetric(n, k, o)), ...BONUS.map(([n, k, o]) => bonusMetric(n, k, o))],
            shop_sub_score: [[1, '测试体验分', 81, 1, 0.6], [2, '测试商品', 88, 0, 0.2], [3, '测试物流', 87, -1, 0.2], [5, '测试扣分', 0, 0, 1], [7, '测试加分', 2, 0, 1]].map(([node, name, s, rise, weight], i) => ({
                sub_score_node: node, sub_score_name: name, score: s, rise_than_yesterday: rise, is_mask_detail: false, weight,
                ...(i < 3 ? { intervene_label_info: { is_transfer_xinjiang_shop: false, is_dajian_shop: false } } : {}),
            })),
        },
    },
    page: 0, size: 0, total: 0,
});

const metricAt = (i, fn) => (a) => fn(a.data.formal_score_metric_info.metrics[i], a.data.formal_score_metric_info);
const subAt = (i, fn) => (a) => fn(a.data.formal_score_metric_info.shop_sub_score[i]);

readMatrix({
    command: 'experience-metrics', mod: experienceMetrics, path: experienceMetrics.PATH, expectedQuery: () => ({ module_id: '500229', page_id: '20906', exp_version: 'v10' }), answer,
    expectResult: (res) => {
        assert.deepEqual(
            [res.hasData, res.beginDate, res.currentDate, res.doneDate, res.updateTime, res.scoreType, res.industryBrandType, res.dajianShopType, res.isQicShop, res.shopOrderLatest30Cnt],
            [true, '2026-08-29', '2026-09-27', '2026-09-27', 1790500000, 1, 3, 0, false, 321],
        );
        assert.deepEqual(res.subScores, [
            { node: 1, name: '测试体验分', score: 81, riseThanYesterday: 1, isMaskDetail: false, weight: 0.6 },
            { node: 2, name: '测试商品', score: 88, riseThanYesterday: 0, isMaskDetail: false, weight: 0.2 },
            { node: 3, name: '测试物流', score: 87, riseThanYesterday: -1, isMaskDetail: false, weight: 0.2 },
            { node: 5, name: '测试扣分', score: 0, riseThanYesterday: 0, isMaskDetail: false, weight: 1 },
            { node: 7, name: '测试加分', score: 2, riseThanYesterday: 0, isMaskDetail: false, weight: 1 },
        ]);
        assert.deepEqual(res.metrics.map((m) => m.nodeId), [108, 103, 211, 203, 212, 309, 316, 317, 318, 501, 505, 506, 701, 702, 703], 'in the platform\'s order');
        // a main metric, whole
        assert.deepEqual(res.metrics[3], {
            nodeId: 203, title: '测试指标203', level: '优秀',
            value: { value: 0.5, valueType: 2, unit: 'ratio', unitLabel: '%', decimalPlaces: 5, metricDirection: 1, rounding: 'ceil' },
            score: null, surpassPeers: 0.5, compareWithSelf: -1,
            numerator: [{ title: '分子203', value: { value: 14, valueType: 7, unit: 'order', unitLabel: '单', decimalPlaces: 0 } }],
            denominator: { title: '分母203', value: { value: 84, valueType: 7, unit: 'order', unitLabel: '单', decimalPlaces: 0 } },
            period: PERIOD_DATES.map((d, i) => ({ date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, value: 0.5 + i / 64, industryExcellent: 0.25 })),
            diagnosis: { isDisplay: true, isDiagShop: false },
        });
        assert.deepEqual(res.metrics[3].period.map((p) => p.date), ['2026-09-27', '2026-09-20', '2026-09-13', '2026-08-29'], 'newest first, as the platform lists them');
        // the metric with no data: every -9999 is null, the rest is read as itself (its numerator 4 and denominator 0 stay numbers)
        const none = res.metrics[0];
        assert.equal(none.level, null);
        assert.deepEqual([none.value.value, none.surpassPeers, none.compareWithSelf], [null, null, null]);
        assert.deepEqual(none.period.map((p) => p.value), [null, null, null, null]);
        assert.deepEqual(none.period.map((p) => p.industryExcellent), [0.0625, 0.0625, 0.0625, 0.0625]);
        assert.deepEqual([none.numerator[0].value.value, none.denominator.value.value], [4, 0]);
        assert.deepEqual([none.value.unit, none.value.unitLabel, none.value.rounding], ['point', '分', 'ceil']);
        // bonus and penalty nodes: a score, no history, no standing
        const [b501, , , b701, b702] = [res.metrics[9], res.metrics[10], res.metrics[11], res.metrics[12], res.metrics[13]];
        assert.deepEqual([b501.score, b501.period, b501.surpassPeers, b501.compareWithSelf, b501.numerator, b501.denominator, b501.diagnosis, b501.level], [0, null, null, null, null, null, null, null]);
        assert.deepEqual([b501.value.unit, b501.value.rounding], ['count', 'half-up']);
        assert.equal(b701.numerator[0].value.value, 3);
        assert.equal(b701.denominator.value.value, 30);
        assert.deepEqual([b702.score, b702.value.value, b702.value.valueType, b702.value.unit, b702.value.unitLabel], [2, 2, 0, null, '']);
        // nothing that identifies the shop, and none of the detail objects
        const text = JSON.stringify(res);
        for (const word of ['shop_id', 'shop_name', 'category', 'shopId', 'shopName', '测试类目', '4000000001', 'extra_info', 'some_info', 'intervene']) assert.equal(text.includes(word), false, word);
        assert.equal(text.includes('-9999'), false);
    },
    breakers: {
        'has_data false': (a) => { a.data.has_data = false; },
        'has_data missing': (a) => { delete a.data.has_data; },
        'has_data text': (a) => { a.data.has_data = 'true'; },
        'done_info missing': (a) => { delete a.data.done_info; },
        'done_date not YYYYMMDD': (a) => { a.data.done_info.done_date = '2026-09-27'; },
        'update_time text': (a) => { a.data.done_info.update_time = '1790500000'; },
        'begin_date missing': (a) => { delete a.data.begin_date; },
        'current_date not YYYYMMDD': (a) => { a.data.current_date = '2026/09/27'; },
        'score_type text': (a) => { a.data.score_type = '1'; },
        'industry_brand_type missing': (a) => { delete a.data.industry_brand_type; },
        'is_qic_shop missing': (a) => { delete a.data.is_qic_shop; },
        'shop_order_latest_30_cnt text': (a) => { a.data.shop_order_latest_30_cnt = '321'; },
        'formal_score_metric_info missing': (a) => { delete a.data.formal_score_metric_info; },
        'dajian_shop_type missing': (a) => { delete a.data.formal_score_metric_info.dajian_shop_type; },
        'metrics missing': (a) => { delete a.data.formal_score_metric_info.metrics; },
        'metrics an object': (a) => { a.data.formal_score_metric_info.metrics = {}; },
        'a metric that is null': metricAt(0, (m, info) => { info.metrics[0] = null; }),
        'node_id missing': metricAt(1, (m) => { delete m.node_id; }),
        'node_id text': metricAt(1, (m) => { m.node_id = '103'; }),
        'the same node twice': metricAt(2, (m, info) => { m.node_id = info.metrics[1].node_id; }),
        'title missing': metricAt(1, (m) => { delete m.title; }),
        'value missing': metricAt(1, (m) => { delete m.value; }),
        'value not an object': metricAt(1, (m) => { m.value = 5; }),
        'value_figure missing': metricAt(1, (m) => { delete m.value.value_figure; }),
        'value_figure text': metricAt(1, (m) => { m.value.value_figure = '0.25'; }),
        'value_type text': metricAt(1, (m) => { m.value.value_type = '2'; }),
        'value_type fractional': metricAt(1, (m) => { m.value.value_type = 2.5; }),
        'decimal_places missing': metricAt(1, (m) => { delete m.value.decimal_places; }),
        'decimal_places negative': metricAt(1, (m) => { m.value.decimal_places = -1; }),
        'decimal_places fractional': metricAt(1, (m) => { m.value.decimal_places = 1.5; }),
        'metric_direction missing': metricAt(1, (m) => { delete m.value.metric_direction; }),
        'metric_direction text': metricAt(1, (m) => { m.value.metric_direction = '1'; }),
        'level a number': metricAt(1, (m) => { m.level = 5; }),
        'score text': metricAt(9, (m) => { m.score = '0'; }),
        'surpass_peers text': metricAt(1, (m) => { m.surpass_peers = '0.5'; }),
        'compare_with_self text': metricAt(1, (m) => { m.compare_with_self = '0'; }),
        'value_period an object': metricAt(1, (m) => { m.value_period = {}; }),
        'a period point that is null': metricAt(1, (m) => { m.value_period[0] = null; }),
        'a period point without a date': metricAt(1, (m) => { delete m.value_period[0].date; }),
        'a period date not YYYYMMDD': metricAt(1, (m) => { m.value_period[0].date = '2026-09-27'; }),
        'a period day twice': metricAt(1, (m) => { m.value_period[1].date = m.value_period[0].date; }),
        'a period value in text': metricAt(1, (m) => { m.value_period[0].value = '0.5'; }),
        'a period value missing': metricAt(1, (m) => { delete m.value_period[0].value; }),
        'industry_excellent_value missing': metricAt(1, (m) => { delete m.value_period[0].industry_excellent_value; }),
        'calculate_numerator an object': metricAt(1, (m) => { m.calculate_numerator = {}; }),
        'a numerator entry that is a string': metricAt(1, (m) => { m.calculate_numerator[0] = 'x'; }),
        'a numerator without sub_title': metricAt(1, (m) => { delete m.calculate_numerator[0].sub_title; }),
        'a numerator without value': metricAt(1, (m) => { delete m.calculate_numerator[0].value; }),
        'a numerator value without value_type': metricAt(1, (m) => { delete m.calculate_numerator[0].value.value_type; }),
        'calculate_denominator not an object': metricAt(1, (m) => { m.calculate_denominator = 5; }),
        'a denominator without sub_title': metricAt(1, (m) => { delete m.calculate_denominator.sub_title; }),
        'a denominator value in text': metricAt(1, (m) => { m.calculate_denominator.value.value_figure = '80'; }),
        'diagnosis_display not an object': metricAt(1, (m) => { m.diagnosis_display = true; }),
        'is_display text': metricAt(1, (m) => { m.diagnosis_display.is_display = 'false'; }),
        'is_diag_shop missing': metricAt(1, (m) => { delete m.diagnosis_display.is_diag_shop; }),
        'shop_sub_score missing': (a) => { delete a.data.formal_score_metric_info.shop_sub_score; },
        'shop_sub_score an object': (a) => { a.data.formal_score_metric_info.shop_sub_score = {}; },
        'a sub-score that is null': (a) => { a.data.formal_score_metric_info.shop_sub_score[0] = null; },
        'a sub-score node missing': subAt(0, (s) => { delete s.sub_score_node; }),
        'a sub-score node twice': subAt(1, (s) => { s.sub_score_node = 1; }),
        'a sub-score name missing': subAt(0, (s) => { delete s.sub_score_name; }),
        'a sub-score score in text': subAt(0, (s) => { s.score = '81'; }),
        'rise_than_yesterday missing': subAt(0, (s) => { delete s.rise_than_yesterday; }),
        'is_mask_detail text': subAt(0, (s) => { s.is_mask_detail = 'false'; }),
        'weight missing': subAt(0, (s) => { delete s.weight; }),
    },
    extraUsage: [['--part', 'x'], ['--version', 'v9'], ['--module-id', '1']],
});

test('experience-metrics: the sentinel -9999 is "no value" (null) wherever the page prints "-": a value, a change, a standing, a score, a sub-score, a period point, a weight, a numerator', async () => {
    const a = answer();
    const info = a.data.formal_score_metric_info;
    info.metrics[1].value.value_figure = EMPTY;
    info.metrics[1].surpass_peers = EMPTY;
    info.metrics[1].compare_with_self = EMPTY;
    info.metrics[1].value_period[2].value = EMPTY;
    info.metrics[1].value_period[3].industry_excellent_value = EMPTY;
    info.metrics[1].calculate_numerator[0].value.value_figure = EMPTY;
    info.metrics[1].calculate_denominator.value.value_figure = EMPTY;
    info.metrics[13].score = EMPTY;
    info.shop_sub_score[2].score = EMPTY;
    info.shop_sub_score[2].rise_than_yesterday = EMPTY;
    info.shop_sub_score[2].weight = EMPTY;
    const r = await run(['compass', 'experience-metrics'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    const m = res.metrics[1];
    assert.deepEqual([m.value.value, m.surpassPeers, m.compareWithSelf, m.period[2].value, m.period[3].industryExcellent, m.numerator[0].value.value, m.denominator.value.value], Array(7).fill(null));
    assert.equal(m.period[0].value, 0.25, 'a neighbouring point is untouched');
    assert.equal(res.metrics[13].score, null);
    assert.deepEqual([res.subScores[2].score, res.subScores[2].riseThanYesterday, res.subScores[2].weight], [null, null, null]);
    assert.equal(res.subScores[1].score, 88);
    assert.equal(r.out.includes('-9999'), false);
    // a value that is near but not the sentinel stays a number, and -9999 in --raw is the platform's own number
    const b = answer();
    b.data.formal_score_metric_info.metrics[1].value.value_figure = -9998;
    b.data.formal_score_metric_info.metrics[2].compare_with_self = -9999.5;
    const ok = await run(['compass', 'experience-metrics'], fakeTransport(() => b), COMMANDS);
    assert.equal(ok.json().metrics[1].value.value, -9998);
    assert.equal(ok.json().metrics[2].compareWithSelf, -9999.5);
    const raw = await run(['compass', 'experience-metrics', '--raw'], fakeTransport(() => a), COMMANDS);
    assert.equal(raw.json().response.data.formal_score_metric_info.metrics[1].value.value_figure, EMPTY);
});

test('experience-metrics: the page\'s unit codes are named as its own table names them, and the rounding rule follows metric_direction', () => {
    const table = {
        1: ['plain', ''], 2: ['ratio', '%'], 3: ['hour', '小时'], 4: ['point', '分'], 5: ['piece', '条'], 6: ['second', '秒'], 7: ['order', '单'], 8: ['time', '次'], 9: ['count', '个'], 10: ['round', '轮'],
    };
    for (const [code, [unit, label]] of Object.entries(table)) assert.deepEqual([experienceMetrics.VALUE_TYPES[code].unit, experienceMetrics.VALUE_TYPES[code].label], [unit, label], code);
    assert.deepEqual(Object.keys(experienceMetrics.VALUE_TYPES), Object.keys(table));
    assert.equal(EMPTY_SCORE, -9999);
});

test('experience-metrics: an unknown value_type has no name and no suffix, and its direction picks the rounding: 1 ceil, 2 floor, anything else half-up', async () => {
    const a = answer();
    const ms = a.data.formal_score_metric_info.metrics;
    ms[1].value.value_type = 11;
    ms[1].value.metric_direction = 1;
    ms[2].value.value_type = 0;
    ms[2].value.metric_direction = 2;
    ms[3].value.metric_direction = 0;
    ms[4].value.metric_direction = 3;
    const r = await run(['compass', 'experience-metrics'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const v = r.json().metrics.map((m) => m.value);
    assert.deepEqual([v[1].unit, v[1].unitLabel, v[1].valueType, v[1].rounding], [null, '', 11, 'ceil']);
    assert.deepEqual([v[2].unit, v[2].unitLabel, v[2].valueType, v[2].rounding], [null, '', 0, 'floor']);
    assert.equal(v[3].rounding, 'half-up');
    assert.equal(v[4].rounding, 'half-up');
    assert.deepEqual([v[3].metricDirection, v[4].metricDirection], [0, 3], 'the platform\'s number is passed on');
});

test('experience-metrics: one request per run, over one transport, with none of the app headers (the captured request carries none)', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'experience-metrics'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual(fake.sent[0].headers, []);
    assert.equal(fake.box.made, 1);
});
