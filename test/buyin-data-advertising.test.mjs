import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as dataAdvertising from '../src/commands/buyin/data-advertising.mjs';
import { COMMON_FAILURES, assertNothingStarted, envelope, fakeTransport, flat, keys, p, q, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin data-advertising`: the 投流数据 / 双佣金数据 pages. The requests and the reading are the page's own code (grade B: neither page was ever captured), so the fake
// platform answers only that shape: the cards { data: [{ item_info, type }] } and the trend { data: [lines] } or { data: { lines } }. Every value is made up.

const NAME = 'data-advertising';
const card = (type, over = {}) => ({ item_info: { name: `测试指标${type}`, value: `${type * 11}`, unit: '', change: '+1.1%', rise: true, overstep: '-', hover: `说明${type}`, other_text: '' }, type, ...over });
const cardsAnswer = (entries = [card(7), card(9), card(11)]) => envelope(entries, { total: 0 });
const line = (trendType) => ({ trend_type: trendType, items: [{ time: '20261001', num: '10' }, { time: '20261002', num: 12 }] });
const trendAnswer = (lines, { wrapped = false } = {}) => envelope(wrapped ? { lines } : lines, { total: 0 });
/** A fake platform: the cards for the overview path, the trend for the trend path (the lines of the types asked). */
const platform = ({ cards = cardsAnswer(), trend = null, wrapped = false } = {}) => fakeTransport((req) => {
    if (p(req).endsWith('/overview')) return typeof cards === 'function' ? cards(req) : cards;
    if (trend) return typeof trend === 'function' ? trend(req) : trend;
    return trendAnswer(q(req).trend_types.split(',').map(Number).map(line), { wrapped });
});
const go = (argv, fake, extra) => run(NAME, dataAdvertising, argv, fake, extra);

test('data-advertising: 投流数据 by default — the cards of time_range 2, then the trend of the first two cards\' types, as the page asks on load', async () => {
    const fake = platform();
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2);
    assert.deepEqual(fake.sent.map((x) => [x.method, p(x)]), [['GET', '/pc/api/flow/overview'], ['GET', '/pc/api/flow/trend']]);
    assert.deepEqual(keys(fake.sent[0]), ['time_range']);
    assert.deepEqual(q(fake.sent[0]), { time_range: '2' });
    assert.deepEqual(keys(fake.sent[1]), ['time_range', 'trend_types']);
    assert.deepEqual(q(fake.sent[1]), { time_range: '2', trend_types: '7,9' });
    const out = r.json();
    assert.deepEqual(out.page, { name: 'flow', path: '/dashboard/data-square/advertising', label: '投流数据' });
    assert.deepEqual(out.window, { name: '7d', timeRange: 2, label: '近7天' });
    assert.deepEqual(out.trendTypes, [7, 9]);
    assert.equal(out.requests, 2);
    assert.match(out.evidence, /^B /);
});

test('data-advertising: --page double asks the double_cos endpoints; each page\'s own windows; --trend-types and --no-trend', async () => {
    for (const [argv, range] of [[['--page', 'double'], '2'], [['--page', 'double', '--window', 'today'], '0'], [['--page', 'double', '--window', '30d'], '3'], [['--window', 'yesterday'], '1'], [['--window', '30d'], '3']]) {
        const fake = platform();
        const r = await go(argv, fake);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        const prefix = argv.includes('double') ? '/pc/api/double_cos' : '/pc/api/flow';
        assert.deepEqual(fake.sent.map((x) => p(x)), [`${prefix}/overview`, `${prefix}/trend`], argv.join(' '));
        assert.equal(q(fake.sent[0]).time_range, range);
        assert.equal(q(fake.sent[1]).time_range, range);
    }
    const chosen = platform();
    const c = await go(['--trend-types', '11'], chosen);
    assert.equal(c.code, 0, c.err);
    assert.equal(q(chosen.sent[1]).trend_types, '11');
    const two = platform();
    await go(['--trend-types', '11,7'], two);
    assert.equal(q(two.sent[1]).trend_types, '11,7');
    const none = platform();
    const n = await go(['--no-trend'], none);
    assert.equal(n.code, 0, n.err);
    assert.equal(none.sent.length, 1);
    assert.equal(n.json().trends, null);
    assert.equal(n.json().trendTypes, null);
    assert.equal(n.json().requests, 1);
});

test('data-advertising: the cards as the page draws them and the lines named after their cards, from a list or from data.lines', async () => {
    const r = await go([], platform());
    assert.equal(r.code, 0, r.err);
    const out = r.json();
    assert.equal(out.cards.length, 3);
    assert.deepEqual(out.cards[0], { type: 7, name: '测试指标7', value: '77', unit: '', change: '+1.1%', rise: true, overstep: '-', hover: '说明7', otherText: '' });
    assert.deepEqual(out.trends, [
        { trendType: 7, name: '测试指标7', items: [{ time: '20261001', date: '2026-10-01', num: '10' }, { time: '20261002', date: '2026-10-02', num: 12 }] },
        { trendType: 9, name: '测试指标9', items: [{ time: '20261001', date: '2026-10-01', num: '10' }, { time: '20261002', date: '2026-10-02', num: 12 }] },
    ]);
    const wrapped = await go([], platform({ wrapped: true }));
    assert.equal(wrapped.code, 0, wrapped.err);
    assert.deepEqual(wrapped.json().trends.map((l) => l.trendType), [7, 9]);
    // a line of a type no card has keeps no name; a card's optional fields may be absent
    const odd = await go(['--trend-types', '5'], platform({ cards: cardsAnswer([{ item_info: { name: '测试', value: 1 }, type: 7 }]) }));
    assert.equal(odd.code, 0, odd.err);
    assert.equal(odd.json().trends[0].name, null);
    assert.deepEqual(odd.json().cards[0], { type: 7, name: '测试', value: 1, unit: null, change: null, rise: null, overstep: null, hover: null, otherText: null });
});

test('data-advertising: with one card or none, the trend types fall back to 1 and to 0 and 1, as the page\'s own choice does', async () => {
    const one = platform({ cards: cardsAnswer([card(7)]) });
    assert.equal((await go([], one)).code, 0);
    assert.equal(q(one.sent[1]).trend_types, '7,1');
    const none = platform({ cards: cardsAnswer([]) });
    const r = await go([], none);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(none.sent[1]).trend_types, '0,1');
    assert.deepEqual(r.json().cards, []);
});

test('data-advertising: --raw returns both answers whole, and checks them first', async () => {
    const r = await go(['--raw'], platform());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().overview, cardsAnswer());
    assert.deepEqual(r.json().trend.data.map((l) => l.trend_type), [7, 9]);
    assert.equal(r.json().cards, undefined);
    const bad = await go(['--raw'], platform({ trend: envelope({ series: [] }) }));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH/);
    assert.equal(bad.out, '');
});

test('data-advertising: an answer of another shape is SCHEMA_MISMATCH — never an empty page; a broken card answer sends no trend request', async () => {
    const badCards = {
        'no data': { st: 0, code: 0, msg: '' },
        'data an object': envelope({ item_list: [] }),
        'an entry that is a text': cardsAnswer(['x']),
        'an entry without item_info': cardsAnswer([{ type: 1 }]),
        'item_info a list': cardsAnswer([{ item_info: [], type: 1 }]),
        'a type that is a text': cardsAnswer([card(1, { type: '1' })]),
        'no type': cardsAnswer([{ item_info: { name: 'x', value: '1' } }]),
        'a name that is a number': cardsAnswer([{ item_info: { name: 1, value: '1' }, type: 1 }]),
        'no value': cardsAnswer([{ item_info: { name: 'x' }, type: 1 }]),
    };
    for (const [label, body] of Object.entries(badCards)) {
        const fake = platform({ cards: body });
        const r = await go([], fake);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assert.equal(fake.sent.length, 1, `${label}: no trend request after a broken card answer`);
    }
    const badTrends = {
        'no data': { st: 0, code: 0, msg: '' },
        'data a text': envelope('lines'),
        'data an object without lines': envelope({ series: [] }),
        'lines an object': envelope({ lines: {} }),
        'a line that is a text': trendAnswer(['x']),
        'a line without a trend_type': trendAnswer([{ items: [] }]),
        'a trend_type that is a text': trendAnswer([{ trend_type: '7', items: [] }]),
        'a line without items': trendAnswer([{ trend_type: 7 }]),
        'an item without time': trendAnswer([{ trend_type: 7, items: [{ num: '1' }] }]),
        'an item without num': trendAnswer([{ trend_type: 7, items: [{ time: '20261001' }] }]),
    };
    for (const [label, body] of Object.entries(badTrends)) {
        const r = await go([], platform({ trend: body }));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
    }
});

test('data-advertising: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes — at the cards or at the trend', async () => {
    for (const f of COMMON_FAILURES) {
        const atCards = fakeTransport(() => f.answer());
        const r = await go([], atCards);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(atCards.sent.length, 1, `${f.label}: one request, no retry`);
        const atTrend = platform({ trend: () => f.answer() });
        const t = await go([], atTrend);
        assert.equal(t.code, f.exit, `${f.label} at the trend`);
        assert.equal(atTrend.sent.length, 2, `${f.label} at the trend: no retry`);
        assert.equal(t.out, '', `${f.label} at the trend: no half result`);
    }
});

test('data-advertising: usage errors come before any transport', async () => {
    for (const argv of [
        ['--page', 'advertising'], ['--window', 'today'], ['--window', '90d'], ['--page', 'double', '--window', '90d'], ['--trend-types', '1,2,3'], ['--trend-types', 'a'],
        ['--trend-types', '1,1'], ['--trend-types', ''], ['--trend-types', '1', '--no-trend'], ['--max-pages', '1'], ['x'],
    ]) {
        const fake = platform();
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('data-advertising over HTTP: the same requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: dataAdvertising } };
    const fetch = fakeFetch(({ url }) => (url.pathname.endsWith('/overview') ? cardsAnswer() : trendAnswer([line(7), line(9)])));
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file, '--page', 'double'], { fetch, extra: { commands } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => new URL(c.url).pathname), ['/pc/api/double_cos/overview', '/pc/api/double_cos/trend']);
    assert.deepEqual(Object.fromEntries(new URL(fetch.calls[1].url).searchParams), { time_range: '2', trend_types: '7,9' });
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('data-advertising: the help says the evidence is page code only and what is not verified', () => {
    const h = flat(dataAdvertising.help);
    assert.match(h, /^dy buyin data-advertising — .* \(read only\)/);
    assert.match(h, /grade B/);
    assert.match(h, /neither page was ever captured/);
    assert.match(h, /today on the double page only/);
    assert.match(h, /Not verified/);
});
