import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mod from '../src/commands/compass/search-effect.mjs';
import { EFFECT_PATH, WEEKLY_PATH, effectOf, weeklyOf } from '../src/commands/compass/search-effect.mjs';
import { fakeTransport, headerOf, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { fakeFetch, run as runHttpMain, sessionAt } from './http-helpers.mjs';

// 罗盘 搜索 数据周报 (weekly_report_summary) and 优化效果 (optimize_effect_agg, action_type 1). Every number is made up; the shapes are the ones the 2026-09-28 capture of the
// 搜索 › 流量分析 page showed. Each part is one request (readMatrix with --part), then both together.
//
// The 优化效果 answer can also be { st: 0, msg, data: {} } - an EMPTY data object (the main window read its shape on 2026-10-10 at 03:52, key names only, read only, page transport; the weekly report beside it had
// its three fields; this command refused the answer for the missing key at 02:38 - the shape was not looked at then -, at 03:52 and at 04:08). The page treats that as
// nothing to show: its hook sets the 「近7天优化了 N 个商品，搜索成交订单 M」 line only when order_cnt_incr and product_cnt are both present (lodash isNil on each; search_traffic_analysis.ad0bff86.js
// @4677 - @4791 the request, @5687 the line rendered only when it is set), and renders no line otherwise. So an empty data object is an answer, not a changed shape.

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
        'product_effect_data missing while data carries other fields': (a) => { delete a.data.product_effect_data; a.data.operation_action_effect = { action_cnt: 3 }; },
        'product_effect_data null': (a) => { a.data.product_effect_data = null; },
        'product_effect_data empty': (a) => { a.data.product_effect_data = {}; },
        'product_effect_data a list': (a) => { a.data.product_effect_data = [1, 2]; },
        'product_cnt missing': (a) => { delete a.data.product_effect_data.product_cnt; },
        'product_cnt as text': (a) => { a.data.product_effect_data.product_cnt = '12'; },
        'product_cnt negative': (a) => { a.data.product_effect_data.product_cnt = -1; },
        'product_cnt fractional': (a) => { a.data.product_effect_data.product_cnt = 1.5; },
        'order_cnt_incr missing': (a) => { delete a.data.product_effect_data.order_cnt_incr; },
        'order_cnt_incr as text': (a) => { a.data.product_effect_data.order_cnt_incr = '37'; },
        'order_cnt_incr fractional': (a) => { a.data.product_effect_data.order_cnt_incr = 3.5; },
    },
    rawBreak: (a) => { delete a.data.product_effect_data.product_cnt; },
});

test('search-effect: an empty data object is the platform\'s "nothing to show" - an answer: effect carries no figure (null, never 0) and says so; the weekly report beside it is read as usual', async () => {
    const empty = { st: 0, msg: '', data: {} };
    assert.deepEqual(effectOf(empty), { productCnt: null, orderCntIncr: null, nothingToShow: true });
    const fake = fakeTransport((req) => (new URL(req.url).pathname === WEEKLY_PATH ? weekly() : empty));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().effect, { productCnt: null, orderCntIncr: null, nothingToShow: true });
    assert.equal(r.json().weekly.payAmtIncr.value, 1234500, 'the other part is unaffected');
    assert.equal(r.err, '');
    const one = await go(['--part', 'effect'], fakeTransport(() => empty));
    assert.equal(one.code, 0, one.err);
    assert.deepEqual(Object.keys(one.json()).filter((k) => k === 'weekly' || k === 'effect'), ['effect']);
    assert.deepEqual(one.json().effect, { productCnt: null, orderCntIncr: null, nothingToShow: true });
    const raw = await go(['--part', 'effect', '--raw'], fakeTransport(() => empty));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().response, { effect: empty }, '--raw keeps the answer as sent');
    // a figure of 0 is a figure: the page shows 「近7天优化了0个商品」 for it
    const zero = { st: 0, msg: '', data: { product_effect_data: { order_cnt_incr: 0, product_cnt: 0 } } };
    assert.deepEqual(effectOf(zero), { productCnt: 0, orderCntIncr: 0 });
});

test('search-effect: only the EMPTY data object is nothing to show - a data object that carries other fields, a product_effect_data that is null, empty or half there, or a data that is not an object stay a changed answer (SCHEMA_MISMATCH), with words that say what was there', async () => {
    const cases = {
        'other fields, no product_effect_data': [{ operation_action_effect: { action_cnt: 3 } }, /"product_effect_data" is missing, although "data" is not empty \(it carries operation_action_effect\)/],
        'product_effect_data null': [{ product_effect_data: null }, /"product_effect_data" is not an object/],
        'product_effect_data empty': [{ product_effect_data: {} }, /"product_cnt" is missing/],
        'only product_cnt': [{ product_effect_data: { product_cnt: 3 } }, /"order_cnt_incr" is missing/],
        'only order_cnt_incr': [{ product_effect_data: { order_cnt_incr: 3 } }, /"product_cnt" is missing/],
        'data a list': [[], /"data" is not an object/],
        'data null': [null, /"data" is not an object/],
        'data text': ['{}', /"data" is not an object/],
    };
    for (const [name, [data, error]] of Object.entries(cases)) {
        const r = await go(['--part', 'effect'], fakeTransport(() => ({ st: 0, msg: '', data })));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\] 罗盘搜索优化效果/, name);
        assert.match(r.err, error, name);
        assert.equal(r.out, '', name);
    }
    const missing = await go(['--part', 'effect'], fakeTransport(() => ({ st: 0, msg: '' })));
    assert.equal(missing.code, 1);
    assert.match(missing.err, /"data" is missing/);
    // a platform refusal is an error, not "nothing to show"
    const refused = await go(['--part', 'effect'], fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误', data: {} })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704/);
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

test('search-effect: help names both requests, action_type 1, the page\'s words, what an empty data object means and what was not verified', () => {
    assert.match(mod.help, /weekly_report_summary/);
    assert.match(mod.help, /empty data object/);
    assert.match(mod.help, /nothingToShow/);
    assert.match(mod.help, /nothing to show/);
    assert.match(mod.help, /optimize_effect_agg\?action_type=1/);
    assert.match(mod.help, /上周搜索用户支付金额/);
    assert.match(mod.help, /Not verified: .*HTTP form/);
});
