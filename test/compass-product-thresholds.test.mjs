import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productThresholds from '../src/commands/compass/product-thresholds.mjs';
import { damaged, fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';

// 罗盘 商品异常阈值 (product-thresholds). Every number is made up; the shape is the one the 2026-09-28 captures of get_abnormal_threshold showed.

const COMMANDS = { compass: { 'product-thresholds': productThresholds } };
const DATA = { abnormal_threshold_1d: 31, abnormal_threshold_7d: 42, abnormal_threshold_product_show_1d: 53, abnormal_threshold_product_show_7d: 64, use_customize: true, use_customize_product_show: false };
const answer = () => ({ st: 0, msg: '', data: { ...DATA } });

readMatrix({
    command: 'product-thresholds', mod: productThresholds, path: '/compass_api/shop/product_card/common/get_abnormal_threshold', expectedQuery: () => ({}),
    expectedHeaders: { 'x-e2e-platform': 'compass', 'Agw-Js-Conv': 'str' },
    answer,
    expectResult: (r) => {
        assert.equal(r.window, undefined);
        // every field is read as itself: the four numbers and the two flags are all different, and the flags differ from each other
        assert.deepEqual(r.pay, { customized: true, oneDay: 31, sevenDays: 42 });
        assert.deepEqual(r.flow, { customized: false, oneDay: 53, sevenDays: 64 });
    },
    breakers: {
        'a number missing': (a) => { delete a.data.abnormal_threshold_1d; },
        'the 7d number missing': (a) => { delete a.data.abnormal_threshold_7d; },
        'a flow number missing': (a) => { delete a.data.abnormal_threshold_product_show_1d; },
        'the flow 7d number missing': (a) => { delete a.data.abnormal_threshold_product_show_7d; },
        'a number that is text': (a) => { a.data.abnormal_threshold_1d = '31'; },
        'a number that is null': (a) => { a.data.abnormal_threshold_7d = null; },
        'a flag missing': (a) => { delete a.data.use_customize; },
        'the flow flag missing': (a) => { delete a.data.use_customize_product_show; },
        'a flag that is text': (a) => { a.data.use_customize = 'true'; },
        'a flag that is a number': (a) => { a.data.use_customize_product_show = 0; },
        'an empty data object': (a) => { a.data = {}; },
    },
});

test('productThresholds: a real 0 and a fractional threshold are numbers, not "unset"; both flags in all four combinations are read as themselves', async () => {
    for (const [pay, flow] of [[true, true], [true, false], [false, true], [false, false]]) {
        const a = damaged(answer(), (x) => { x.data.use_customize = pay; x.data.use_customize_product_show = flow; x.data.abnormal_threshold_1d = 0; x.data.abnormal_threshold_7d = 12.5; });
        const r = await run(['compass', 'product-thresholds'], fakeTransport(() => a), COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().pay.customized, pay);
        assert.equal(r.json().flow.customized, flow);
        assert.equal(r.json().pay.oneDay, 0);
        assert.equal(r.json().pay.sevenDays, 12.5);
    }
});

test('product-thresholds: no query, both app headers, no option that writes — --execute and the threshold fields are usage errors', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run(['compass', 'product-thresholds'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(query(fake.sent[0]), {});
    assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(fake.sent[0], 'agw-js-conv'), 'str');
    for (const argv of [['--execute'], ['--one-day', '30'], ['--customized']]) {
        const bad = await run(['compass', 'product-thresholds', ...argv], fakeTransport(() => { throw new Error('nothing may be sent'); }), COMMANDS);
        assert.equal(bad.code, 2, argv.join(' '));
    }
});

test('product-thresholds: the fixture tells its fields apart', () => {
    const nums = [DATA.abnormal_threshold_1d, DATA.abnormal_threshold_7d, DATA.abnormal_threshold_product_show_1d, DATA.abnormal_threshold_product_show_7d];
    assert.equal(new Set(nums).size, 4);
    assert.notEqual(DATA.use_customize, DATA.use_customize_product_show);
});

test('product-thresholds: help says nothing is changed and what was not verified', () => {
    const h = productThresholds.help;
    assert.match(h.split('\n')[0], /^dy compass product-thresholds — .* \(read only\)$/);
    assert.match(h, /Nothing is changed/);
    assert.match(h, /Not verified/);
});
