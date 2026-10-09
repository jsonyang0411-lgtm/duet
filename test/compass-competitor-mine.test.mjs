import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as competitorMine from '../src/commands/compass/competitor-mine.mjs';
import { fakeTransport, readMatrix, run } from './compass-analysis-harness.mjs';

// `compass competitor-mine` (CP-14, the own side only) against a stand-in platform. Every number and text here is made up; the shape is the one the 2026-09-28 page capture
// showed. The test clock is 2026-09-29 10:00 Beijing time: the last 7 days are 2026-09-22 … 2026-09-28.

const COMMANDS = { compass: { 'competitor-mine': competitorMine } };
const APP = [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']];

// [key, value unit, value, change unit, change]
const ROWS = [
    ['flow_index', 'number', 812, 'ratio', 0.125], ['flow_index_rank', 'number', 77, 'number', -4], ['cvr_index', 'number', 640, 'ratio', -0.25], ['cvr_index_rank', 'number', 12, 'number', 3],
    ['pay_index', 'number', 705, 'ratio', 0.0625], ['pay_index_rank', 'number', 41, 'number', 0], ['pay_amt', 'price', 123456, 'ratio', 0.5], ['product_click_ucnt', 'number', 9000, 'ratio', -0.125],
    ['product_click_pay_ucnt_ratio', 'ratio', 0.0625, 'ratio', 0.25],
];
const answer = () => ({
    st: 0, msg: '',
    data: {
        ...Object.fromEntries(ROWS.map(([key, u, v, cu, c], i) => [key, { index_name: key, index_display: `标签${key}`, index_tip: i % 2 === 0 ? `说明${key}` : '', value: { unit: u, value: v }, change_value: { unit: cu, value: c } }])),
        shop_info: { author_info: { author_nick_name: '测试达人', author_id: '7700456' }, first_cate: '测试类目', is_brand: false, on_sale_product_count: 12, shop_id: '7700123', shop_logo: 'https://example.invalid/l.png', shop_name: '测试店铺' },
    },
});
const at = (key, fn) => (a) => fn(a.data[key]);
const unitName = { price: 'fen', number: 'count', ratio: 'ratio' };

readMatrix({
    command: 'competitor-mine', mod: competitorMine, path: competitorMine.PATH,
    expectedQuery: () => ({ begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '' }), answer,
    expectResult: (res) => {
        assert.deepEqual(res.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
        assert.deepEqual(res.indicators.map((i) => i.indicator), ROWS.map(([k]) => k), 'in the platform\'s order');
        assert.deepEqual(res.indicators, ROWS.map(([key, u, v, cu, c], i) => ({
            indicator: key, label: `标签${key}`, tip: i % 2 === 0 ? `说明${key}` : null,
            value: { value: v, unit: unitName[u], unitCode: u }, change: { value: c, unit: unitName[cu], unitCode: cu },
        })));
        const text = JSON.stringify(res);
        for (const word of ['shop_info', 'shop_id', 'shop_name', '测试店铺', '测试达人', '测试类目', '7700123', '7700456', 'example.invalid', 'author_info']) assert.equal(text.includes(word), false, word);
        assert.equal(res.indicators.find((i) => i.indicator === 'pay_index_rank').value.value, 41);
        assert.equal(res.indicators.find((i) => i.indicator === 'pay_index_rank').change.value, 0, 'a rank change of 0 stays 0');
    },
    breakers: {
        'data an object without indicators': (a) => { a.data = { shop_info: a.data.shop_info }; },
        'a headline indicator missing (flow_index)': (a) => { delete a.data.flow_index; },
        'a rank missing (cvr_index_rank)': (a) => { delete a.data.cvr_index_rank; },
        'pay_amt missing': (a) => { delete a.data.pay_amt; },
        'the last indicator missing (product_click_pay_ucnt_ratio)': (a) => { delete a.data.product_click_pay_ucnt_ratio; },
        'only three of the nine indicators': (a) => { for (const k of ['flow_index', 'cvr_index', 'pay_index', 'flow_index_rank', 'cvr_index_rank', 'pay_index_rank']) delete a.data[k]; },
        'an indicator that is a string': (a) => { a.data.flow_index = 'x'; },
        'an indicator that is null': (a) => { a.data.flow_index = null; },
        'index_name missing': at('flow_index', (n) => { delete n.index_name; }),
        'index_name of another key': at('flow_index', (n) => { n.index_name = 'cvr_index'; }),
        'index_display missing': at('flow_index', (n) => { delete n.index_display; }),
        'index_tip missing': at('flow_index', (n) => { delete n.index_tip; }),
        'value missing': at('flow_index', (n) => { delete n.value; }),
        'value not an object': at('flow_index', (n) => { n.value = 5; }),
        'value without a unit': at('flow_index', (n) => { delete n.value.unit; }),
        'value with a numeric unit': at('flow_index', (n) => { n.value.unit = 5; }),
        'value in text': at('flow_index', (n) => { n.value.value = '812'; }),
        'change_value missing': at('flow_index', (n) => { delete n.change_value; }),
        'change_value in text': at('flow_index', (n) => { n.change_value.value = '0.1'; }),
        'a rank that is fractional': at('flow_index_rank', (n) => { n.value.value = 7.5; }),
        'a rank that is negative': at('cvr_index_rank', (n) => { n.value.value = -1; }),
        'a rank in text': at('pay_index_rank', (n) => { n.value.value = '41'; }),
    },
    extraUsage: [['--competitor', '1'], ['--compare-ids', '1'], ['--activity-id', '1']],
});

test('competitor-mine: the request carries the page\'s two app headers and no competitor; the shop\'s identity block is optional and never read', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'competitor-mine'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent[0].headers, APP);
    assert.equal(new URL(fake.sent[0].url).searchParams.has('compare_ids'), false, 'no competitor is chosen or named');
    const a = answer();
    delete a.data.shop_info;
    const without = await run(['compass', 'competitor-mine'], fakeTransport(() => a), COMMANDS);
    assert.equal(without.code, 0, without.err);
    assert.equal(without.json().indicators.length, 9);
    const b = answer();
    b.data.shop_info = 'garbage';
    const odd = await run(['compass', 'competitor-mine'], fakeTransport(() => b), COMMANDS);
    assert.equal(odd.code, 0, 'the identity block is not read, so a change in it is not this command\'s business');
});

test('competitor-mine: every indicator the capture carried is required (nine), and one the capture never carried is read like the others and passed on', async () => {
    const a = answer();
    a.data.extra_index = { index_name: 'extra_index', index_display: '标签extra', index_tip: '', value: { unit: 'number', value: 5 }, change_value: { unit: 'ratio', value: 0.5 } };
    const r = await run(['compass', 'competitor-mine'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().indicators.length, 10);
    assert.deepEqual(r.json().indicators.at(-1), { indicator: 'extra_index', label: '标签extra', tip: null, value: { value: 5, unit: 'count', unitCode: 'number' }, change: { value: 0.5, unit: 'ratio', unitCode: 'ratio' } });
    for (const key of ROWS.map(([k]) => k)) {
        const b = answer();
        delete b.data[key];
        const gone = await run(['compass', 'competitor-mine'], fakeTransport(() => b), COMMANDS);
        assert.equal(gone.code, 1, key);
        assert.match(gone.err, /SCHEMA_MISMATCH.*1 of the 9 indicators/s, key);
        assert.match(gone.err, new RegExp(key), `the missing indicator is named (${key})`);
        assert.equal(gone.out, '', key);
        const raw = await run(['compass', 'competitor-mine', '--raw'], fakeTransport(() => b), COMMANDS);
        assert.equal(raw.code, 1, `${key} --raw: the answer is still checked`);
    }
});

test('competitor-mine: help says the competitors are not read and what identity is left out', () => {
    const h = competitorMine.help;
    assert.match(h.split('\n')[0], /^dy compass competitor-mine — .* \(read only\)$/);
    assert.match(h, /competitors themselves are not read/);
    assert.match(h, /shop_info/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(competitorMine.options, 'execute'), false);
    assert.equal(Object.hasOwn(competitorMine.options, 'compare-ids'), false);
});
