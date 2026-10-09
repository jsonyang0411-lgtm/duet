import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as homeOverview from '../src/commands/buyin/home-overview.mjs';
import { COMMON_FAILURES, assertNothingStarted, envelope, fakeTransport, flat, keys, p, q, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin home-overview`: the home page's 看数据 card. The fake platform answers the shape the two captured answers had (2026-09-28: eight cards, two trend lines of
// seven days, a period, the two banner fields and the to-do bar's counts); every value is made up.

const NAME = 'home-overview';
const CARD_NAMES = ['动销商品数', '合作达人数', '合作内容数', '预估佣金支出', '成交单量', '成交金额', '退款单量', '退款金额'];
const card = (i, over = {}) => ({ name: CARD_NAMES[i], value: `${(i + 1) * 11}`, unit: i === 3 ? '元' : '', rise: i % 2 === 0, change: i % 2 === 0 ? '+1.11%' : '-2.22%', hover: `说明${i}`, type: i + 1, ...over });
const days = ['20261001', '20261002', '20261003', '20261004', '20261005', '20261006', '20261007'];
const line = (trendType, name) => ({ name, trend_type: trendType, items: days.map((time, i) => ({ time, num: String(100 + i) })) });
const data = (over = {}) => ({
    item_list: CARD_NAMES.map((_, i) => card(i)), trend_list: [line(1, '成交金额'), line(2, '成交单量')], period: ['20261001', '20261007'],
    industry_zone_sale: 0, industry_zone_status: 0, double_cos_info: { today_pending_ad_cos_video_cnt: 0, all_pending_ad_cos_video_cnt: 3 }, ...over,
});
const answer = (over) => envelope(data(over), { total: 0 });
const go = (argv, fake, extra) => run(NAME, homeOverview, argv, fake, extra);

test('home-overview: one GET with time_range 2 by default; --window yesterday / 30d ask 1 / 3 — the card\'s switch', async () => {
    for (const [argv, range, label] of [[[], '2', '近7天'], [['--window', 'yesterday'], '1', '昨日'], [['--window', '30d'], '3', '近30天'], [['--window', '7d'], '2', '近7天']]) {
        const fake = fakeTransport(() => answer());
        const r = await go(argv, fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(p(fake.sent[0]), '/api/frontpage/getFrontPageOperatingData');
        assert.deepEqual(keys(fake.sent[0]), ['time_range']);
        assert.equal(q(fake.sent[0]).time_range, range);
        assert.deepEqual(r.json().window, { name: argv[1] ?? '7d', timeRange: Number(range), label });
    }
});

test('home-overview: the period, the eight cards by their own names, the two trend lines with ISO dates, the banners and the to-do counts', async () => {
    const r = await go([], fakeTransport(() => answer({ double_cos_gmv: 12.5, industry_zone_status: 1, industry_zone_sale: 30 })));
    assert.equal(r.code, 0, r.err);
    const out = r.json();
    assert.deepEqual(out.period, { start: '2026-10-01', end: '2026-10-07', raw: ['20261001', '20261007'] });
    assert.equal(out.cards.length, 8);
    assert.deepEqual(out.cards[3], { type: 4, name: '预估佣金支出', value: '44', unit: '元', change: '-2.22%', rise: false, hover: '说明3' });
    assert.deepEqual(out.cards.map((c) => c.name), CARD_NAMES);
    assert.equal(out.trends.length, 2);
    assert.deepEqual(out.trends[0].items[0], { time: '20261001', date: '2026-10-01', num: '100' });
    assert.equal(out.trends[1].trendType, 2);
    assert.deepEqual(out.industryZone, { sale: 30, status: 1 });
    assert.deepEqual(out.doubleCos, { todayPendingAdCosVideoCnt: 0, allPendingAdCosVideoCnt: 3 });
    assert.equal(out.doubleCosGmv, 12.5);
    // the banner fields are passed on when present and null when not
    const bare = await go([], fakeTransport(() => answer({ industry_zone_sale: undefined, industry_zone_status: undefined, double_cos_info: undefined })));
    assert.equal(bare.code, 0, bare.err);
    assert.deepEqual(bare.json().industryZone, { sale: null, status: null });
    assert.equal(bare.json().doubleCos, null);
    assert.equal(bare.json().doubleCosGmv, null);
});

test('home-overview: --raw returns the whole answer, and checks it first', async () => {
    const body = answer();
    const r = await go(['--raw'], fakeTransport(() => body));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, body);
    assert.equal(r.json().cards, undefined);
    const bad = await go(['--raw'], fakeTransport(() => answer({ item_list: null })));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH/);
});

test('home-overview: an answer of another shape is SCHEMA_MISMATCH and never a result', async () => {
    const bad = {
        'no data': { st: 0, code: 0, msg: '' },
        'no item_list': answer({ item_list: undefined }),
        'a card without an integer type': answer({ item_list: [card(0, { type: '1' })] }),
        'a card without a name': answer({ item_list: [card(0, { name: 7 })] }),
        'a card without a value': answer({ item_list: [card(0, { value: undefined })] }),
        'no trend_list': answer({ trend_list: undefined }),
        'a trend line without items': answer({ trend_list: [{ name: 'x', trend_type: 1 }] }),
        'a trend item without time': answer({ trend_list: [{ name: 'x', trend_type: 1, items: [{ num: '1' }] }] }),
        'a period of one day': answer({ period: ['20261001'] }),
        'a period of numbers': answer({ period: [20261001, 20261007] }),
        'industry_zone_sale as a text': answer({ industry_zone_sale: '30%' }),
        'industry_zone_status as true': answer({ industry_zone_status: true }),
        'double_cos_info as a list': answer({ double_cos_info: [1, 2] }),
        'a double_cos_info count as a text': answer({ double_cos_info: { today_pending_ad_cos_video_cnt: '1' } }),
        'double_cos_gmv as a text': answer({ double_cos_gmv: '12%' }),
    };
    for (const [label, body] of Object.entries(bad)) {
        const r = await go([], fakeTransport(() => body));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
    }
});

test('home-overview: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes', async () => {
    for (const f of COMMON_FAILURES) {
        const fake = fakeTransport(() => f.answer());
        const r = await go([], fake);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(fake.sent.length, 1, `${f.label}: one request, no retry`);
    }
});

test('home-overview: usage errors come before any transport', async () => {
    for (const argv of [['--window', '1'], ['--window', 'week'], ['--max-pages', '1'], ['extra']]) {
        const fake = fakeTransport(() => answer());
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('home-overview over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: homeOverview } };
    const fetch = fakeFetch(() => answer());
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands } });
    assert.equal(ok.code, 0, ok.err);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.pathname, '/api/frontpage/getFrontPageOperatingData');
    assert.deepEqual(Object.fromEntries(url.searchParams), { time_range: '2' });
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('home-overview: the help says what was captured and what was not', () => {
    const h = flat(homeOverview.help);
    assert.match(h, /^dy buyin home-overview — .* \(read only\)/);
    assert.match(h, /captured twice/);
    assert.match(h, /never captured/);
    assert.match(h, /Not verified/);
});
