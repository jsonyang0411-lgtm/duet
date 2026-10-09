import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/home-experience.mjs';
import { PATH, homeExperienceOf } from '../src/commands/compass/home-experience.mjs';
import { damaged, fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 首页 体验分 (prof_exp_score). Every number and text is made up; the shape is the one the home page capture of 2026-09-28 showed: one row of seven cells (five metrics with
// their unread twins, the sub-score rows, a chart), meta listing the seven, extra.score_type.

const cmds = { compass: { 'home-experience': mod } };
const go = (argv, fake) => run(['compass', 'home-experience', ...argv], fake, cmds);

const iv = (value, { change, ratio } = {}) => ({ last_period_change: change ?? { unit: 5 }, out_period_ratio: ratio ?? { unit: 4 }, value });
const metricHolder = (name, indexValues) => ({ [`${name}_index_value`]: { cell_type: 2, index_values: indexValues }, [`${name}_index_values`]: { cell_type: 2, index_values: indexValues } });
const flat = (unit, value) => ({ cell_type: 1, value: value === undefined ? { unit } : { unit, value } });
const subRow = (code, score, ratio, type) => ({
    cell_info: {
        children_exp: { exp_out_period_ratio: flat(4, ratio), exp_type: flat(5, type), exp_value: flat(5, score), name: { cell_type: 1, value: { unit: 1, value_str: code } } },
        exp_out_period_ratio: { exp_out_period_ratio_value: flat(4) }, exp_type: { exp_type_value: flat(5) }, exp_value: { exp_value_value: flat(5) }, name: { name_value: flat(1) },
    },
});
const ORDER = ['exp_score', 'deducted_score', 'exp_score_detail', 'bad_comment_rate', 'complaint_rate', 'return_rate', 'exp_score_trend'];
const answer = () => ({
    st: 0, msg: '',
    data: [{
        cell_info: {
            bad_comment_rate: metricHolder('bad_comment_rate', iv({ unit: 4, value: 0.0123 }, { ratio: { unit: 4, value: -0.1 } })),
            complaint_rate: metricHolder('complaint_rate', iv({ unit: 4, value: 0.0045 })),
            deducted_score: metricHolder('deducted_score', iv({ unit: 5, value: 2 })),
            exp_score: metricHolder('exp_score', iv({ unit: 5, value: 88 }, { change: { unit: 5, value: 1 } })),
            exp_score_detail: { exp_score_detail_children: { cell_type: 4, children: [subRow('product_exp', 91, 0.01, 1), subRow('service_exp', 87, -0.02, 2), subRow('logistics_exp', 84, 0, 3)] } },
            exp_score_trend: {
                exp_score_trend_chart: {
                    cell_type: 3,
                    chart: {
                        axis_config: [{ index_display: '测试体验分', index_name: 'exp_score' }],
                        axis_data: { exp_score: Array.from({ length: 8 }, (_, i) => ({ index_name: 'exp_score', x_str: `09/${21 + i}`, y: 80 + i })) },
                        chart_type: 1, item_type: 1, unit_type: { exp_score: 5 },
                    },
                },
            },
            return_rate: metricHolder('return_rate', iv({ unit: 4, value: 0.031 })),
        },
    }],
    extra: { score_type: 'formal' },
    meta: ORDER.map((name, i) => ({
        ...(i < 2 ? { attribute: { index_uuid: 11600 + i } } : {}), hide: name === 'exp_score_trend', index_display: `测试项${i}`, index_name: name, index_tip: i === 4 ? '' : `测试说明${i}`,
        ...(name === 'exp_score_detail' ? { children: ['product_exp', 'service_exp', 'logistics_exp', 'other_exp'].map((c) => ({ hide: false, index_display: `测试子项${c}`, index_name: c, index_tip: '' })) } : {}),
    })),
});
const cell = (a, name) => a.data[0].cell_info[name];
const values = (a, name) => cell(a, name)[`${name}_index_values`].index_values;

readMatrix({
    command: 'home-experience', mod, path: PATH,
    expectedQuery: () => ({ grow_score_usable: 'true' }),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (r) => {
        assert.equal(r.window, undefined, 'the request carries no date');
        assert.equal(r.stage, 'formal');
        assert.deepEqual([r.score, r.scoreChange, r.deductedScore], [88, 1, 2]);
        assert.deepEqual(r.subScores, [
            { code: 'product_exp', label: '商品', value: 91, unit: 'count', unitCode: 5, type: 1, changeRatio: 0.01 },
            { code: 'service_exp', label: '服务', value: 87, unit: 'count', unitCode: 5, type: 2, changeRatio: -0.02 },
            { code: 'logistics_exp', label: '物流', value: 84, unit: 'count', unitCode: 5, type: 3, changeRatio: 0 },
        ]);
        assert.deepEqual(r.indicators.map((x) => [x.indicator, x.kind]), [
            ['exp_score', 'metric'], ['deducted_score', 'metric'], ['exp_score_detail', 'rows'], ['bad_comment_rate', 'metric'], ['complaint_rate', 'metric'], ['return_rate', 'metric'], ['exp_score_trend', 'chart'],
        ], 'the platform\'s order');
        assert.deepEqual(r.indicators[3], {
            indicator: 'bad_comment_rate', label: '测试项3', definition: '测试说明3', hidden: false, kind: 'metric', value: 0.0123, unit: 'ratio', unitCode: 4, change: null, changeRatio: -0.1, tag: null, diagnosis: null,
        });
        assert.equal(r.indicators[4].definition, null, 'an empty hover text is null');
        const trend = r.indicators[6];
        assert.equal(trend.hidden, true);
        assert.deepEqual(trend.series.map((s) => [s.name, s.unitCode, s.points.length]), [['exp_score', 5, 8]]);
        assert.deepEqual(trend.series[0].points[0], { label: '09/21', value: 80 });
        assert.deepEqual(r.unlisted, []);
    },
    breakers: {
        'data an object': (a) => { a.data = {}; },
        'no row': (a) => { a.data = []; },
        'two rows': (a) => { a.data.push(a.data[0]); },
        'a row without cell_info': (a) => { delete a.data[0].cell_info; },
        'meta missing': (a) => { delete a.meta; },
        'meta an object': (a) => { a.meta = {}; },
        'a meta entry without its name': (a) => { delete a.meta[3].index_name; },
        'a meta entry listed twice': (a) => { a.meta[4].index_name = 'bad_comment_rate'; },
        'a meta entry without hide': (a) => { delete a.meta[3].hide; },
        'a meta label missing': (a) => { delete a.meta[3].index_display; },
        'a meta hover text missing': (a) => { delete a.meta[3].index_tip; },
        'a listed item with no cell': (a) => { delete a.data[0].cell_info.return_rate; },
        'a listed item whose cell is none of the three kinds': (a) => { a.data[0].cell_info.return_rate = { other: {} }; },
        'extra missing': (a) => { delete a.extra; },
        'score_type a number': (a) => { a.extra.score_type = 1; },
        'a metric without index_values': (a) => { delete cell(a, 'complaint_rate').complaint_rate_index_values.index_values; },
        'a metric without its value cell': (a) => { delete values(a, 'complaint_rate').value; },
        'a metric value as text': (a) => { values(a, 'complaint_rate').value.value = '0.1'; },
        'a metric unit missing': (a) => { delete values(a, 'complaint_rate').value.unit; },
        'a metric value that is a text cell': (a) => { values(a, 'complaint_rate').value = { unit: 1, value_str: 'x' }; },
        'a change as text': (a) => { values(a, 'exp_score').last_period_change.value = '1'; },
        'an extra_value that is a list': (a) => { values(a, 'exp_score').extra_value = []; },
        'rows that are an object': (a) => { cell(a, 'exp_score_detail').exp_score_detail_children.children = {}; },
        'a row without children_exp': (a) => { delete cell(a, 'exp_score_detail').exp_score_detail_children.children[0].cell_info.children_exp; },
        'a row without its score': (a) => { delete cell(a, 'exp_score_detail').exp_score_detail_children.children[1].cell_info.children_exp.exp_value; },
        'a row score as text': (a) => { cell(a, 'exp_score_detail').exp_score_detail_children.children[1].cell_info.children_exp.exp_value.value.value = '87'; },
        'a row name that is a number cell': (a) => { cell(a, 'exp_score_detail').exp_score_detail_children.children[0].cell_info.children_exp.name.value = { unit: 5, value: 1 }; },
        'a row name without its value cell': (a) => { delete cell(a, 'exp_score_detail').exp_score_detail_children.children[0].cell_info.children_exp.name.value; },
        'a row name cell without a unit': (a) => { delete cell(a, 'exp_score_detail').exp_score_detail_children.children[0].cell_info.children_exp.name.value.unit; },
        'a row name that is a number in value_str': (a) => { cell(a, 'exp_score_detail').exp_score_detail_children.children[0].cell_info.children_exp.name.value.value_str = 1; },
        'a chart without series': (a) => { cell(a, 'exp_score_trend').exp_score_trend_chart.chart.axis_data = {}; },
        'a chart point without its label': (a) => { delete cell(a, 'exp_score_trend').exp_score_trend_chart.chart.axis_data.exp_score[2].x_str; },
        'a chart point as text': (a) => { cell(a, 'exp_score_trend').exp_score_trend_chart.chart.axis_data.exp_score[2].y = '82'; },
        'no exp_score in the list': (a) => { a.meta = a.meta.filter((m) => m.index_name !== 'exp_score'); },
    },
});

test('home-experience: on exp_score a change of -9999 is the page\'s "-" (null) and unit 6 is no value; elsewhere the platform\'s number stands', async () => {
    const a = answer();
    values(a, 'exp_score').last_period_change = { unit: 5, value: -9999 };
    values(a, 'deducted_score').value = { unit: 6, value: 0 };
    values(a, 'bad_comment_rate').last_period_change = { unit: 4, value: -9999 };
    const r = await go([], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.scoreChange, null);
    assert.equal(j.deductedScore, null, 'unit 6: no value, not 0');
    assert.equal(j.indicators[3].change, -9999, 'the -9999 rule is the page\'s for exp_score only');
    const b = answer();
    values(b, 'exp_score').last_period_change = { unit: 5, value: -3 };
    assert.equal(homeExperienceOf(b).scoreChange, -3);
});

test('home-experience: a trend point without a value is null, never 0; a point of 0 stays 0', () => {
    const a = answer();
    const points = cell(a, 'exp_score_trend').exp_score_trend_chart.chart.axis_data.exp_score;
    delete points[3].y;
    points[4].y = null;
    points[5].y = 0;
    const trend = homeExperienceOf(a).indicators[6];
    assert.deepEqual(trend.series[0].points.slice(2, 7), [{ label: '09/23', value: 82 }, { label: '09/24', value: null }, { label: '09/25', value: null }, { label: '09/26', value: 0 }, { label: '09/27', value: 86 }]);
});

test('home-experience: tag and diagnosis come from the metric\'s extra_value when the platform sends them; a cell it does not list is named, not dropped silently', async () => {
    const a = answer();
    values(a, 'exp_score').extra_value = { exp_score_type: { unit: 5, value: 2 }, exp_score_diagnose: { unit: 5, value: 1 } };
    a.data[0].cell_info.new_cell = { new_cell_index_values: { cell_type: 2, index_values: { value: { unit: 5, value: 1 } } } };
    const r = await go([], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().indicators[0].tag, r.json().indicators[0].diagnosis], [2, 1]);
    assert.deepEqual(r.json().unlisted, ['new_cell']);
});

test('home-experience: another stage, a sub-score code the page does not name and a row with an empty name are passed on as the platform sent them', async () => {
    const a = answer();
    a.extra.score_type = 'growth';
    cell(a, 'exp_score_detail').exp_score_detail_children.children[2].cell_info.children_exp.name.value.value_str = 'new_exp';
    cell(a, 'exp_score_detail').exp_score_detail_children.children[1].cell_info.children_exp.name.value.value_str = '';
    const j = homeExperienceOf(a);
    assert.equal(j.stage, 'growth');
    assert.deepEqual([j.subScores[2].code, j.subScores[2].label], ['new_exp', null]);
    assert.deepEqual([j.subScores[1].code, j.subScores[1].label, j.subScores[1].value], [null, null, 87]);
    const b = answer();
    cell(b, 'exp_score_detail').exp_score_detail_children.children[0].cell_info.children_exp.name.value = { unit: 6, value_str: 'product_exp' };
    cell(b, 'exp_score_detail').exp_score_detail_children.children[1].cell_info.children_exp.name.value = { unit: 5, value_str: 'service_exp' };
    assert.deepEqual(homeExperienceOf(b).subScores.map((s) => [s.code, s.label]), [['product_exp', '商品'], ['service_exp', '服务'], ['logistics_exp', '物流']], 'the name is read whatever its unit, as the page reads it');
    const nodetail = damaged(answer(), (x) => { x.meta = x.meta.filter((m) => m.index_name !== 'exp_score_detail'); });
    assert.deepEqual(homeExperienceOf(nodetail).subScores, [], 'no detail item listed: no sub-scores (the cell is then unlisted)');
    assert.deepEqual(homeExperienceOf(nodetail).unlisted, ['exp_score_detail']);
});

test('home-experience: the metric is read from <name>_index_values, the cell the page reads — the twin <name>_index_value is not needed, and a twin alone is not a metric', async () => {
    const a = answer();
    delete cell(a, 'bad_comment_rate').bad_comment_rate_index_value;
    values(a, 'complaint_rate').value.value = 0.5;
    cell(a, 'complaint_rate').complaint_rate_index_value = { cell_type: 2, index_values: { value: { unit: 4, value: 0.9 } } };
    const r = await go([], fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().indicators[3].value, 0.0123, 'no twin: still read');
    assert.equal(r.json().indicators[4].value, 0.5, 'a twin that differs is not what is read');
    const twinOnly = await go([], fakeTransport(() => damaged(answer(), (x) => { delete cell(x, 'return_rate').return_rate_index_values; })));
    assert.equal(twinOnly.code, 1);
    assert.match(twinOnly.err, /SCHEMA_MISMATCH.*neither a metric, a chart nor rows/);
});

test('home-experience: help names the request, the stages, the -9999 rule and what was not verified', () => {
    assert.match(mod.help, /prof_exp_score\?grow_score_usable=true/);
    assert.match(mod.help, /正式阶段/);
    assert.match(mod.help, /-9999/);
    assert.match(mod.help, /Not verified: .*HTTP form/);
});
