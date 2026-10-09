import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/search-effect.mjs';
import { EFFECT_PATH, WEEKLY_PATH, effectOf, weeklyOf } from '../src/commands/compass/search-effect.mjs';
import { fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// 罗盘 搜索 数据周报 (weekly_report_summary) and 优化效果 (optimize_effect_agg, action_type 1). Every number is made up; the shapes are the ones the 2026-09-28 capture of the
// 搜索 › 流量分析 page showed. Each part is one request (readMatrix with --part), then both together.

const cmds = { compass: { 'search-effect': mod } };
const go = (argv, fake) => run(['compass', 'search-effect', ...argv], fake, cmds);

const weekly = () => ({
    st: 0, msg: '',
    data: { is_hide: false, pay_amt_incr: { out_period_ratio: { unit: 4, value: 0.125 }, value: { unit: 3, value: 1234500 } }, show_ucnt_incr: { out_period_ratio: { unit: 4, value: -0.05 }, value: { unit: 5, value: 6789 } } },
});
const effect = () => ({ st: 0, msg: '', data: { product_effect_data: { order_cnt_incr: 37, product_cnt: 12 } } });
const both = (req) => (new URL(req.url).pathname === WEEKLY_PATH ? weekly() : effect());

readMatrix({
    command: 'search-effect', label: '--part weekly', argv: ['--part', 'weekly'], mod, path: WEEKLY_PATH,
    expectedQuery: () => ({}),
    expectedHeaders: { 'Agw-Js-Conv': 'str' },
    answer: weekly,
    rawOf: (a) => ({ weekly: a }),
    expectResult: (r) => {
        assert.deepEqual(r.weekly, {
            hidden: false,
            payAmtIncr: { label: '上周搜索用户支付金额', value: 1234500, unit: 'fen', unitCode: 3, changeRatio: 0.125 },
            showUcntIncr: { value: 6789, unit: 'count', unitCode: 5, changeRatio: -0.05 },
        });
        assert.equal(r.effect, undefined, 'only the part asked for');
    },
    extraUsage: [['--part', 'all'], ['--part', 'WEEKLY'], ['--part', 'constructor'], ['--part', '']],
    breakers: {
        'is_hide missing': (a) => { delete a.data.is_hide; },
        'is_hide a number': (a) => { a.data.is_hide = 0; },
        'pay_amt_incr missing': (a) => { delete a.data.pay_amt_incr; },
        'pay_amt_incr without its value cell': (a) => { delete a.data.pay_amt_incr.value; },
        'a value as text': (a) => { a.data.pay_amt_incr.value.value = '1234500'; },
        'a value cell without a unit': (a) => { delete a.data.pay_amt_incr.value.unit; },
        'a ratio that is text': (a) => { a.data.pay_amt_incr.out_period_ratio = '0.1'; },
        'a ratio value as text': (a) => { a.data.pay_amt_incr.out_period_ratio.value = '0.1'; },
        'show_ucnt_incr missing': (a) => { delete a.data.show_ucnt_incr; },
        'show_ucnt_incr a list': (a) => { a.data.show_ucnt_incr = []; },
    },
    rawBreak: (a) => { delete a.data.pay_amt_incr; },
});

readMatrix({
    command: 'search-effect', label: '--part effect', argv: ['--part', 'effect'], mod, path: EFFECT_PATH,
    expectedQuery: () => ({ action_type: '1' }),
    expectedHeaders: { 'Agw-Js-Conv': 'str' },
    answer: effect,
    rawOf: (a) => ({ effect: a }),
    expectResult: (r) => {
        assert.deepEqual(r.effect, { productCnt: 12, orderCntIncr: 37 });
        assert.equal(r.weekly, undefined);
    },
    breakers: {
        'product_effect_data missing': (a) => { delete a.data.product_effect_data; },
        'product_cnt missing': (a) => { delete a.data.product_effect_data.product_cnt; },
        'product_cnt as text': (a) => { a.data.product_effect_data.product_cnt = '12'; },
        'product_cnt negative': (a) => { a.data.product_effect_data.product_cnt = -1; },
        'product_cnt fractional': (a) => { a.data.product_effect_data.product_cnt = 1.5; },
        'order_cnt_incr missing': (a) => { delete a.data.product_effect_data.order_cnt_incr; },
        'order_cnt_incr as text': (a) => { a.data.product_effect_data.order_cnt_incr = '37'; },
        'order_cnt_incr fractional': (a) => { a.data.product_effect_data.order_cnt_incr = 3.5; },
    },
    rawBreak: (a) => { delete a.data.product_effect_data; },
});

test('search-effect: a bare run makes both requests in order — the weekly report, then the effect — each with Agw-Js-Conv only, over one transport', async () => {
    const fake = fakeTransport(both);
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => new URL(q.url).pathname), [WEEKLY_PATH, EFFECT_PATH]);
    assert.deepEqual(fake.sent.map((q) => query(q)), [{}, { action_type: '1' }]);
    for (const q of fake.sent) {
        assert.equal(headerOf(q, 'agw-js-conv'), 'str');
        assert.equal(headerOf(q, 'x-e2e-platform'), undefined, 'not on the captured requests');
    }
    assert.deepEqual([fake.box.made, fake.box.closed], [1, 1]);
    assert.deepEqual(Object.keys(r.json()).filter((k) => k === 'weekly' || k === 'effect'), ['weekly', 'effect']);
    assert.equal(r.json().window, undefined, 'the requests carry no date');
});

test('search-effect: unit 6 is no value (null, not 0); a negative order change and a missing ratio stand as sent; the first broken part ends the run with nothing printed', async () => {
    const w = weekly();
    w.data.pay_amt_incr.value = { unit: 6, value: 0 };
    delete w.data.show_ucnt_incr.out_period_ratio;
    const j = weeklyOf(w);
    assert.deepEqual(j.payAmtIncr, { label: '上周搜索用户支付金额', value: null, unit: 'none', unitCode: 6, changeRatio: 0.125 });
    assert.equal(j.showUcntIncr.changeRatio, null);
    const e = effect();
    e.data.product_effect_data.order_cnt_incr = -4;
    assert.deepEqual(effectOf(e), { productCnt: 12, orderCntIncr: -4 });
    const broken = fakeTransport((req) => (new URL(req.url).pathname === WEEKLY_PATH ? { st: 0, msg: '', data: {} } : effect()));
    const r = await go([], broken);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(broken.sent.length, 1, 'the effect part is not asked once the weekly part broke');
    assert.equal(r.out, '');
});

test('search-effect over HTTP: both parts through fetch, the same queries; an empty 200 on the second is SCHEMA_MISMATCH with no retry', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch((c) => (c.url.pathname === WEEKLY_PATH ? weekly() : effect()));
    const a = await runHttpMain(['compass', 'search-effect', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: cmds } });
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).pathname), [WEEKLY_PATH, EFFECT_PATH]);
    const half = fakeFetch((c) => (c.url.pathname === WEEKLY_PATH ? weekly() : new Response('', { status: 200 })));
    const b = await runHttpMain(['compass', 'search-effect', '--transport', 'http', '--session-file', file], { fetch: half, extra: { commands: cmds } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON/);
    assert.equal(half.calls.length, 2);
});

test('search-effect: an unknown --part is a usage error before any transport exists', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const p of ['all', 'WEEKLY', 'constructor', '__proto__', '', 'weekly ']) {
        const r = await go(['--part', p], fake);
        assert.equal(r.code, 2, `--part "${p}"`);
        assert.match(r.err, /--part must be one of: weekly, effect/);
    }
    assert.deepEqual([fake.sent.length, fake.box.made], [0, 0]);
});

test('search-effect: help names both requests, action_type 1, the page\'s words and what was not verified', () => {
    assert.match(mod.help, /weekly_report_summary/);
    assert.match(mod.help, /optimize_effect_agg\?action_type=1/);
    assert.match(mod.help, /上周搜索用户支付金额/);
    assert.match(mod.help, /Not verified: .*HTTP form/);
});
