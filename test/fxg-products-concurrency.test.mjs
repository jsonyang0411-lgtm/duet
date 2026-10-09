// `fxg products` and `fxg products-tab`: --concurrency (offered up to 4, default 1, NOT measured on this endpoint) and --page-size 100 (answered live 2026-10-09).
// The platform is a stand-in whose page answers the test releases one by one (paging-helpers.mjs gateRequests); every id, name, price and time is made up.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import * as products from '../src/commands/fxg/products.mjs';
import * as productsTab from '../src/commands/fxg/products-tab.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { fakeTransport, pathOf, runWith } from './fxg-promo-helpers.mjs';
import { drive, flush, gateRequests } from './paging-helpers.mjs';

// A test that waits for an answer nobody will give (a reader that misbehaves) fails after 60 s instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 60000 }, fn);

const COMMANDS = { fxg: { products, 'products-tab': productsTab } };
const PATH = '/product/tproduct/list';
const BOTH = {
    products: ['fxg', 'products'],
    'products-tab': ['fxg', 'products-tab', '--tab', 'all'],
};

const row = (n, over = {}) => ({
    product_id: `30000000000000${String(1000 + n)}`, name: `测试商品${n}`, status: 0, check_status: 3, price_lower: 990, price_higher: 1990, discount_price: 990, market_price: 2990,
    stock_num: 5, sell_num: 2, sell_num_30d: 1, category_name: '测试类目', create_time: '2030-01-01 00:00:00', update_time: '2030-01-02 00:00:00', ...over,
});
const answer = (rows, total) => ({ st: 0, code: 0, msg: 'success', data: rows, total, page: 0, size: 20 });
const pageOf = (req) => Number(new URL(req.url).searchParams.get('page'));
const sizeOf = (req) => Number(new URL(req.url).searchParams.get('pageSize'));
const pageOfList = (req) => (pathOf(req) === PATH ? pageOf(req) : null);
const newest = (pending) => pending.at(-1);
const oldest = (pending) => pending[0];

/** A listing of `total` products, pages counted from 0, as the platform pages it: what a request asks for. */
const listing = (total) => (req) => {
    const page = pageOf(req);
    const size = sizeOf(req);
    const rows = [];
    for (let n = page * size + 1; n <= Math.min((page + 1) * size, total); n += 1) rows.push(row(n));
    return answer(rows, total);
};

/** One run with the pages held until `choose` lets them go; the answers still come from `handler`. `status(page)` is the HTTP status of a page. */
async function gatedRun(argv, handler, { choose = newest, status = null } = {}) {
    const fake = fakeTransport(handler, { status: status ? (req) => status(pageOf(req)) : 200 });
    const gated = gateRequests(fake.make, pageOfList);
    const wrapped = { make: gated.make, sent: fake.sent, get made() { return fake.made; }, get closed() { return fake.closed; } };
    const res = await drive(gated.gate, runWith(COMMANDS, argv, wrapped), { outcome: () => 'go', choose });
    assert.ok('value' in res, `the command ended: ${res.error?.stack}`);
    return { ...res.value, gate: gated.gate, fake };
}

for (const [name, base] of Object.entries(BOTH)) {
    test(`${name}: one request after another by default; --concurrency n reads page 0 alone and then n at a time, to the pages the total needs — the same result`, async () => {
        const total = 95; // five pages of 20
        const serialFake = fakeTransport(listing(total));
        const serial = await runWith(COMMANDS, base, serialFake);
        assert.equal(serial.code, 0, serial.err);
        assert.deepEqual(serialFake.sent.map(pageOf), [0, 1, 2, 3, 4]);
        const byDefault = await gatedRun(base, listing(total), { choose: oldest });
        assert.equal(byDefault.gate.most, 1, 'the default is one request in flight');
        assert.equal(byDefault.out, serial.out);
        for (const n of [2, 3, 4]) {
            for (const choose of [newest, oldest]) {
                const r = await gatedRun([...base, '--concurrency', String(n)], listing(total), { choose });
                assert.equal(r.code, 0, r.err);
                assert.equal(r.gate.most, Math.min(n, 4), `--concurrency ${n}: reached, never exceeded`);
                assert.deepEqual(r.gate.started, [0, 1, 2, 3, 4], 'five pages from 0, started in page order, none twice, none past the total');
                assert.equal(r.out, serial.out, `--concurrency ${n}: the result, byte for byte`);
                assert.equal(r.err, serial.err);
            }
        }
        const fake = fakeTransport(listing(total));
        const gated = gateRequests(fake.make, pageOfList);
        const running = runWith(COMMANDS, [...base, '--concurrency', '4'], { make: gated.make, sent: fake.sent, get made() { return fake.made; }, get closed() { return fake.closed; } });
        await flush();
        assert.deepEqual(gated.gate.started, [0], 'page 0 alone: its total says how many pages there are');
        await drive(gated.gate, running, { outcome: () => 'go' });
    });

    test(`${name}: --concurrency is a positive whole number of at most 4, checked before anything is opened`, async () => {
        for (const [v, says] of [['0', /--concurrency must be a positive integer/], ['-1', /--concurrency must be a positive integer/], ['2.5', /--concurrency must be a positive integer/],
            ['x', /--concurrency must be a positive integer/], ['5', /--concurrency must be at most 4/], ['8', /--concurrency must be at most 4/]]) {
            const fake = fakeTransport(listing(10));
            const r = await runWith(COMMANDS, [...base, '--concurrency', v], fake);
            assert.equal(r.code, 2, v);
            assert.match(r.err, says, v);
            assert.equal(fake.made, 0, `${v}: no transport was made`);
            assert.equal(fake.sent.length, 0);
        }
        const ok = fakeTransport(listing(10));
        assert.equal((await runWith(COMMANDS, [...base, '--concurrency', '4'], ok)).code, 0);
        assert.equal(sizeOf(ok.sent[0]), 20, 'the default page size is unchanged');
    });

    test(`${name}: the same read at any concurrency — a short page, an id on two pages, an empty page, a total that grows, the page cap, a limit, a repeated first row`, async () => {
        const fixtures = {
            'a short page': { handler: (req) => { const a = listing(60)(req); return pageOf(req) === 1 ? answer(a.data.slice(0, 15), 60) : a; } },
            'an empty page before the total': { handler: (req) => (pageOf(req) === 0 ? listing(100)(req) : answer([], 100)) },
            'an id on two pages': { handler: (req) => (pageOf(req) === 1 ? answer([row(2, { name: '另一行' }), ...listing(60)(req).data.slice(1)], 60) : listing(60)(req)) },
            'a total that grows': { handler: (req) => (pageOf(req) === 0 ? answer(listing(45)(req).data, 45) : listing(65)(req)) },
            'a total that shrinks': { handler: (req) => (pageOf(req) === 0 ? answer(listing(100)(req).data, 100) : answer(listing(40)(req).data, 40)) },
            'the page cap': { handler: listing(500), extra: ['--max-pages', '4'] },
            'a limit': { handler: listing(500), extra: ['--limit', '45'] },
            'a smaller page size': { handler: listing(77), extra: ['--page-size', '8'] },
            'one page': { handler: listing(12) },
            'an empty listing': { handler: listing(0) },
            'a repeated first row': { handler: () => answer([row(1)], 100), code: 1 },
        };
        for (const [label, f] of Object.entries(fixtures)) {
            const args = [...base, ...(f.extra ?? [])];
            const serial = await runWith(COMMANDS, args, fakeTransport(f.handler));
            assert.equal(serial.code, f.code ?? 0, `${label}: ${serial.err}`);
            for (const [n, choose] of [[2, newest], [4, newest], [4, oldest]]) {
                const r = await gatedRun([...args, '--concurrency', String(n)], f.handler, { choose });
                assert.equal(r.code, serial.code, `${label}, ${n}`);
                assert.equal(r.out, serial.out, `${label}, ${n}: the result`);
                assert.equal(r.err, serial.err, `${label}, ${n}: stderr`);
                assert.ok(r.gate.most <= n);
            }
        }
    });

    test(`${name}: a login answer, a wall or a platform error on one page ends the run — the pages in flight are waited for, nothing new starts, the most urgent error is the one reported (of equal urgency the lowest page's)`, async () => {
        // a login answer on page 2
        const login = await gatedRun([...base, '--concurrency', '3'], (req) => (pageOf(req) === 2 ? { code: 10008, msg: '登录信息已失效，请重新登录~' } : listing(200)(req)), { choose: oldest });
        assert.equal(login.code, 77, login.err);
        assert.equal(login.out, '');
        assert.deepEqual(login.gate.started.slice(0, 3), [0, 1, 2]);
        assert.ok(Math.max(...login.gate.started) <= 5, `pages ${login.gate.started.join(', ')}: a few beyond the login answer at most, none after it was seen`);
        assert.equal(new Set(login.gate.started).size, login.gate.started.length, 'nothing is retried');
        // a wall on page 3
        const wall = await gatedRun([...base, '--concurrency', '3'], listing(200), { choose: oldest, status: (page) => (page === 3 ? 429 : 200) });
        assert.equal(wall.code, 76, wall.err);
        assert.equal(wall.out, '');
        assert.match(wall.err, /\[RISK_CONTROL\].* page 3/);
        // a platform error on page 2 and a wall on page 4: the wall, which is not hidden behind the lower page's error
        for (const choose of [oldest, newest]) {
            const two = await gatedRun([...base, '--concurrency', '4'], (req) => (pageOf(req) === 2 ? { st: 500, code: 500, msg: '商品查询失败' } : listing(300)(req)), { choose, status: (page) => (page === 4 ? 429 : 200) });
            assert.equal(two.code, 76, two.err);
            assert.match(two.err, /\[RISK_CONTROL\].* page 4/);
            assert.doesNotMatch(two.err, /PLATFORM_ERROR/);
            assert.equal(two.out, '');
        }
        // a platform error on page 2 and a login answer on page 4: the login (77 before the rest)
        const mixed = await gatedRun([...base, '--concurrency', '4'], (req) => (pageOf(req) === 2 ? { st: 500, code: 500, msg: '商品查询失败' } : pageOf(req) === 4 ? { code: 10008, msg: '登录信息已失效，请重新登录~' } : listing(300)(req)), { choose: newest });
        assert.equal(mixed.code, 77, mixed.err);
        assert.match(mixed.err, /\[SESSION_EXPIRED\].* page 4/);
        // two platform errors: the lowest page's
        for (const choose of [oldest, newest]) {
            const both = await gatedRun([...base, '--concurrency', '4'], (req) => (pageOf(req) === 2 || pageOf(req) === 4 ? { st: 500, code: 500, msg: `商品查询失败${pageOf(req)}` } : listing(300)(req)), { choose });
            assert.equal(both.code, 1, both.err);
            assert.match(both.err, /\[PLATFORM_ERROR\].* page 2: .*商品查询失败2/);
        }
        // the first page failing: nothing else is asked
        const first = await gatedRun([...base, '--concurrency', '4'], listing(200), { status: () => 429 });
        assert.equal(first.code, 76);
        assert.deepEqual(first.gate.started, [0]);
    });

    test(`${name}: --page-size 100 is sent (the biggest the command allows; it answered 100 rows live on 2026-10-09), more is a usage error, and the pages are counted by it`, async () => {
        const fake = fakeTransport(listing(230));
        const r = await runWith(COMMANDS, [...base, '--page-size', '100'], fake);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(fake.sent.map((req) => [pageOf(req), sizeOf(req)]), [[0, 100], [1, 100], [2, 100]]);
        assert.deepEqual([r.json().total, r.json().returned, r.json().pages, r.json().complete], [230, 230, 3, true]);
        const none = fakeTransport(listing(10));
        const u = await runWith(COMMANDS, [...base, '--page-size', '101'], none);
        assert.equal(u.code, 2);
        assert.match(u.err, /--page-size must be at most 100/);
        assert.equal(none.made, 0);
    });

    test(`${name}: over HTTP the same pages go out with --concurrency, page 0 first, and the result is the serial one`, async () => {
        const file = sessionAt(['fxg']);
        const handler = ({ url }) => listing(95)({ url: url.href });
        const serialFetch = fakeFetch(handler);
        const serial = await runHttp([...base, '--transport', 'http', '--session-file', file], { fetch: serialFetch, extra: { commands: COMMANDS } });
        const f = fakeFetch(handler);
        const r = await runHttp([...base, '--concurrency', '3', '--transport', 'http', '--session-file', file], { fetch: f, extra: { commands: COMMANDS } });
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(f.calls.map((c) => pageOf(c)), [0, 1, 2, 3, 4]);
        assert.deepEqual(f.calls.map((c) => c.url), serialFetch.calls.map((c) => c.url));
        const strip = (text) => { const j = JSON.parse(text); delete j.transport; return j; };
        assert.deepEqual(strip(r.out), strip(serial.out));
    });
}

test('the helps: --concurrency (1 to 4, default 1, NOT measured), the rules of the pool, and that pageSize 100 answered live', () => {
    for (const [name, mod] of [['fxg products', products], ['fxg products-tab', productsTab]]) {
        const h = mod.help.replace(/\s+/g, ' ');
        assert.ok(h.includes('--concurrency <n> page requests in flight at once, 1 to 4 (default 1: one page after another). NOT measured on this endpoint'), name);
        assert.ok(h.includes('page 0 is read alone (it gives the total), then at most <n> of the other pages are in flight'), name);
        assert.ok(h.includes('put together in page order, whatever order they answer in'), name);
        assert.ok(h.includes('may have asked up to 2 x <n> - 1 pages more, and those are dropped'), name);
        assert.ok(h.includes('the error is the most urgent of the pages that failed — a wall, then a login that is gone, then the rest, and of equal urgency the lowest page\'s'), name);
        assert.ok(h.includes('(over --transport http the requests still waiting for their turn in the transport\'s pause between requests are not sent either)'), name);
        // the page size: 100 is this command's own ceiling; what was measured is that 100 answered 100 rows on the 全部 tab (VALIDATION sections 36 and 41) — not that it is the platform's biggest, and
        // not for any other tab
        assert.ok(h.includes('--page-size: at most 100 (this command\'s own ceiling). 100 answered 100 rows when tried live'), name);
        assert.ok(h.includes('docs/VALIDATION.md sections 36 and 41'), name);
        assert.ok(!h.includes('the tab was not recorded'), `${name}: section 41 records the tab, 全部`);
        assert.ok(h.includes('More than 100 was not asked: whether the platform would answer it is not known.'), name);
        assert.ok(!h.includes('the page\'s biggest'), `${name}: nothing shows 100 is the platform's biggest`);
        if (name === 'fxg products-tab') {
            assert.ok(h.includes('100 answered 100 rows when tried live on the 全部 tab (2026-10-09, with this command;'), name);
            assert.ok(h.includes('for 已下架 and 封禁中 no page size above the default is recorded'), name);
        } else {
            assert.ok(h.includes('with `fxg products-tab --tab all`: the same list request with another tab\'s filter'), name);
            assert.ok(h.includes('It was not asked of the 售卖中 tab itself'), name);
        }
    }
});
