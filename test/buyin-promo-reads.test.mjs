import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as strategies from '../src/commands/buyin/promotion-strategies.mjs';
import * as unpromoted from '../src/commands/buyin/promotion-unpromoted.mjs';
import { rowHash, rowShape } from '../src/commands/buyin/plans-common.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// The two exploratory reads of the promotion family: promotion-strategies (the 查看 drawer's GET /pc/api/strategy/getStrategyList) and promotion-unpromoted (the
// 未推广商品 tab's GET /api/promotion/batchGetProducts). The requests are what the page's own code builds (grade B); NO non-empty answer of either was ever seen, so the
// rows below are made up and only exercise paging, the shape reduction (the default output of a row is its SHAPE — a strategy concerns creators) and the checks around
// a row. The page path uses a fake transport that counts how many were made and closed; the HTTP path an injected fetch. Every id and name is made up.

const PRODUCT = '1000000000000000001';
const CASES = {
    'promotion-strategies': {
        mod: strategies, path: '/api/none', argv: ['--id', PRODUCT], size: 50, real: '/pc/api/strategy/getStrategyList', label: 'strategy',
        query: (page, size) => ({ page: String(page), status: '0', product_id: PRODUCT, pageSize: String(size) }), filters: { status: '0' },
    },
    'promotion-unpromoted': {
        mod: unpromoted, argv: [], size: 20, real: '/api/promotion/batchGetProducts', label: 'unpromoted',
        query: (page, size) => ({
            page: String(page), pageSize: String(size), page_size: String(size), title: '', is_new_platform: 'true', is_opportunity_product: 'false',
            re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0',
        }),
        filters: { title: '', is_new_platform: 'true', is_opportunity_product: 'false', re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0' },
    },
};
const NAMES = Object.keys(CASES);

function fakeTransport(handler) {
    const sent = [];
    const state = { made: 0, closed: 0 };
    return {
        sent, state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { state.closed += 1; },
            };
        },
    };
}

async function run(name, argv, fake) {
    const out = [];
    const err = [];
    const code = await main(['buyin', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' },
        makeTransport: fake?.make, commands: { buyin: { [name]: CASES[name].mod } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}
const cleaned = (r, fake) => { assert.equal(fake.state.closed, fake.state.made, 'every transport made was closed'); assert.equal(fake.state.made, 1); return r; };

const extra = { log_id: 'log-made-up', now: 1790000000 };
const answer = (rows, { total = rows.length, page = 1, size = 20 } = {}) => ({ st: 0, code: 0, msg: '', data: rows, total, current: page, page_size: size, extra });
const row = (n) => ({ ref: `R${n}`, label: `测试策略${n}`, weight: 100 + n });
const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;
const pagedAnswer = (total) => (req) => {
    const q = queryOf(req);
    const size = Number(q.pageSize);
    const page = Number(q.page);
    const from = (page - 1) * size;
    return answer(Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => row(from + i + 1)), { total, page, size });
};

for (const name of NAMES) {
    const c = CASES[name];

    test(`${name}: the request is the page's own (GET, ${c.real}, its keys in its order) and an empty answer is an empty, complete listing`, async () => {
        const fake = fakeTransport(() => answer([]));
        const r = cleaned(await run(name, c.argv, fake), fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        const req = fake.sent[0];
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.equal(pathOf(req), c.real);
        assert.equal(new URL(req.url).origin, 'https://buyin.jinritemai.com');
        assert.deepEqual([...new URL(req.url).searchParams.keys()], Object.keys(c.query(1, c.size)), 'the page\'s key order, and nothing the page SDK adds');
        assert.deepEqual(queryOf(req), c.query(1, c.size));
        const res = r.json();
        assert.equal(res.site, 'buyin');
        assert.equal(res.command, name);
        assert.deepEqual([res.total, res.returned, res.complete, res.pages, res.rows], [0, 0, true, 1, []]);
        assert.deepEqual(res.filters, c.filters);
        assert.match(res.rowsAre, /^shapes only/);
    });

    test(`${name}: rows are shapes over several pages (the default); --limit, --max-pages and a smaller page size`, async () => {
        const fake = fakeTransport(pagedAnswer(c.size * 2 + 3));
        const r = cleaned(await run(name, c.argv, fake), fake);
        const res = r.json();
        assert.deepEqual([res.total, res.returned, res.complete, res.pages], [c.size * 2 + 3, c.size * 2 + 3, true, 3]);
        assert.deepEqual(res.rows[0], { label: 'string', ref: 'string', weight: 'number' });
        assert.doesNotMatch(r.out, /测试策略|"R\d/, 'no value of a row reaches the output by default');
        assert.deepEqual(fake.sent.map((q) => queryOf(q).page), ['1', '2', '3']);
        const lim = fakeTransport(pagedAnswer(c.size * 2 + 3));
        const l = cleaned(await run(name, [...c.argv, '--limit', '4'], lim), lim);
        assert.deepEqual([l.json().returned, l.json().complete, lim.sent.length], [4, false, 1]);
        const cap = fakeTransport(pagedAnswer(c.size * 2 + 3));
        const m = cleaned(await run(name, [...c.argv, '--max-pages', '2'], cap), cap);
        assert.deepEqual([m.json().pages, m.json().complete, cap.sent.length], [2, false, 2]);
        const small = fakeTransport(pagedAnswer(5));
        const s = cleaned(await run(name, [...c.argv, '--page-size', '10'], small), small);
        assert.equal(s.json().returned, 5);
        assert.equal(queryOf(small.sent[0]).pageSize, '10');
    });

    test(`${name}: --raw returns the rows exactly as sent and still checks the answer first; a row with creators, uids and contact fields is a shape by default`, async () => {
        const fake = fakeTransport(pagedAnswer(3));
        const r = cleaned(await run(name, [...c.argv, '--raw'], fake), fake);
        assert.deepEqual(r.json().rows, [row(1), row(2), row(3)]);
        assert.equal(r.json().rowsAre, 'the platform\'s rows as sent');
        const bad = fakeTransport(() => answer([row(1), null], { total: 2 }));
        const b = cleaned(await run(name, [...c.argv, '--raw'], bad), bad);
        assert.equal(b.code, 1);
        assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
        assert.equal(b.out, '');
        const nested = () => ({ strategy_id: '5000000000000000001', creators: [{ uid: '6000000000000000001', author_name: '测试达人甲', contact: { phone: '13800000000' } }], owner: { name: '测试负责人', level: 3 }, operations: [{ type: 2 }] });
        const shape = fakeTransport(() => answer([nested()], { total: 1 }));
        const s = cleaned(await run(name, c.argv, shape), shape);
        assert.doesNotMatch(s.out, /测试达人甲|6000000000000000001|13800000000|测试负责人|5000000000000000001/);
        assert.deepEqual(s.json().rows[0], { creators: 'list', operations: 'list', owner: { level: 'number', name: 'string' }, strategy_id: 'string' });
        assert.deepEqual(rowShape(nested()), s.json().rows[0]);
        assert.notEqual(rowHash(nested()), rowHash({ ...nested(), owner: { name: 'x', level: 3 } }));
    });

    test(`${name}: a whole number above 2^53 in a row is SCHEMA_MISMATCH, nested or not, --raw or not; a fraction and a safe integer are fine`, async () => {
        const wrap = (rowJson) => `{"st":0,"code":0,"msg":"","data":[${rowJson}],"total":1,"current":1,"page_size":20,"extra":{}}`;
        for (const rowJson of ['{"strategy_id":9007199254740993}', '{"a":{"b":[1,9007199254740993]}}']) {
            for (const argv of [c.argv, [...c.argv, '--raw']]) {
                const fake = fakeTransport(() => wrap(rowJson));
                const r = cleaned(await run(name, argv, fake), fake);
                assert.equal(r.code, 1, rowJson);
                assert.match(r.err, /\[SCHEMA_MISMATCH\].*a number above 2\^53/);
                assert.equal(r.out, '');
            }
        }
        const ok = fakeTransport(() => wrap('{"rate":0.5,"strategy_id":9007199254740991}'));
        assert.equal(cleaned(await run(name, [...c.argv, '--raw'], ok), ok).code, 0);
    });

    test(`${name}: an answer that is not the expected shape is SCHEMA_MISMATCH (exit 1), never an empty list; one request, no retry`, async () => {
        const good = answer([row(1)]);
        const mut = (fn) => { const b = structuredClone(good); fn(b); return b; };
        const variants = [
            ['data missing', mut((b) => { delete b.data; })], ['data null', mut((b) => { b.data = null; })], ['data an object', mut((b) => { b.data = { 0: row(1) }; })], ['data a text', mut((b) => { b.data = 'x'; })],
            ['total missing', mut((b) => { delete b.total; })], ['total malformed', mut((b) => { b.total = 'many'; })], ['total negative', mut((b) => { b.total = -1; })], ['total null', mut((b) => { b.total = null; })],
            ['a row that is null', answer([null], { total: 1 })], ['a row that is a text', answer(['x'], { total: 1 })], ['a row that is an empty object', answer([{}], { total: 1 })], ['a row that is a list', answer([[1]], { total: 1 })],
        ];
        for (const [label, body] of variants) {
            const fake = fakeTransport(() => body);
            const r = cleaned(await run(name, c.argv, fake), fake);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(r.out, '', label);
            assert.equal(fake.sent.length, 1, `${label}: one request, no retry`);
        }
    });

    test(`${name}: a total BELOW the rows is not refused (百应 answers 0 next to a non-empty list) — the listing is reported as not complete and read no further; a page that repeats the first row is SCHEMA_MISMATCH`, async () => {
        const fake = fakeTransport(() => answer([row(1), row(2)], { total: 0 }));
        const r = cleaned(await run(name, c.argv, fake), fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().complete, false);
        assert.deepEqual(r.json().totalExceeded, { reported: 0, returned: 2 });
        assert.equal(fake.sent.length, 1);
        const stuck = fakeTransport(() => answer(Array.from({ length: c.size }, (_, i) => row(i + 1)), { total: c.size * 3 }));
        const s = cleaned(await run(name, c.argv, stuck), stuck);
        assert.equal(s.code, 1);
        assert.match(s.err, /opens with the same first row as page 1; the page parameter is not being honoured/);
        assert.equal(stuck.sent.length, 2);
    });

    test(`${name}: a platform business error passes through with its code and words (exit 1); a login answer is exit 77; a wall is 76`, async () => {
        const refused = fakeTransport(() => ({ st: 5001, code: 5001, msg: '系统繁忙，请稍后再试', data: null }));
        const r = cleaned(await run(name, c.argv, refused), refused);
        assert.equal(r.code, 1);
        assert.match(r.err, /code 5001 — 系统繁忙，请稍后再试/);
        const login = fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }));
        assert.equal(cleaned(await run(name, c.argv, login), login).code, 77);
        const wall = fakeTransport(() => ({ st: 0, code: 0, msg: '', data: null }));
        wall.make = ((make) => () => { const t = make(); const request = t.request; t.request = async (req) => ({ ...(await request(req)), status: 429 }); return t; })(wall.make);
        assert.equal(cleaned(await run(name, c.argv, wall), wall).code, 76);
    });

    test(`${name}: usage errors come before any transport is made or any request is sent; the help says what it reads, what the rows are and what was not verified`, async () => {
        const base = name === 'promotion-strategies' ? ['--id', PRODUCT] : [];
        const cases = [
            [[...base, '--page-size', '0'], /page-size/], [[...base, '--page-size', 'abc'], /page-size/], [[...base, '--page-size', '51'], /at most 50|--page-size must be/], [[...base, '--limit', 'x'], /limit/],
            [[...base, '--max-pages', '0'], /max-pages/], [[...base, '--transport', 'nope'], /--transport must be one of/], [[...base, '--bogus'], /unknown|unexpected|--bogus/i],
            [[...base, 'extra-word'], /unexpected argument/], [[...base, '--session-file', '/x/y.json'], /applies to --transport http only/], [[...base, '--expect-shop-id', 'abc'], /shop|expect/i],
        ];
        if (name === 'promotion-strategies') {
            cases.push([[], /--id .* is required/], [['--id', 'abc'], /is not an id/], [['--id', `${PRODUCT},1000000000000000002`], /at most 1 at a time/], [['--id', '0123'], /no leading zeros/],
                [['--id', 'constructor'], /is not an id/]);
        } else {
            cases.push([['--title', ' '], /--title needs a text/], [['--page-size', '7'], /--page-size must be 10, 20, 50/], [['--page-size', '20', '--id', PRODUCT], /unknown|unexpected|--id/i]);
        }
        for (const [argv, re] of cases) {
            const fake = fakeTransport(() => answer([]));
            const r = await run(name, argv, fake);
            assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, re, argv.join(' '));
            assert.equal(fake.state.made, 0, `${argv.join(' ')}: no transport made`);
            assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing sent`);
        }
        const h = await run(name, ['--help'], undefined);
        assert.equal(h.code, 0);
        assert.match(h.out.split('\n')[0], new RegExp(`^dy buyin ${name} — .* \\(read only\\)$`));
        assert.match(h.out, /--transport <t>/);
        assert.match(h.out, /the default rows are SHAPES only/);
        assert.match(h.out, /An empty result means/);
        assert.match(h.out, /Not verified:/);
    });

    test(`${name}: over HTTP the same request goes through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly one request (never "no data")`, async () => {
        const file = sessionAt(['buyin']);
        const ok = fakeFetch(() => answer([]));
        const r = await runHttp(['buyin', name, ...c.argv, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: { buyin: { [name]: c.mod } } } });
        assert.equal(r.code, 0, r.err);
        assert.equal(ok.calls.length, 1);
        const url = new URL(ok.calls[0].url);
        assert.equal(ok.calls[0].method, 'GET');
        assert.equal(url.pathname, c.real);
        assert.deepEqual(Object.fromEntries(url.searchParams), c.query(1, c.size));
        assert.equal(r.json().transport.kind, 'http');
        assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
        const empty = fakeFetch(() => new Response('', { status: 200 }));
        const e = await runHttp(['buyin', name, ...c.argv, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { buyin: { [name]: c.mod } } } });
        assert.equal(e.code, 1);
        assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
        assert.equal(e.out, '');
        assert.equal(empty.calls.length, 1, 'no retry, no fallback');
    });
}

test('promotion-unpromoted: --title is the tab\'s search text (trimmed, sent as given); a title of product ids is joined by commas', async () => {
    const fake = fakeTransport(() => answer([]));
    const r = cleaned(await run('promotion-unpromoted', ['--title', '  1000000000000000001,1000000000000000002 '], fake), fake);
    assert.equal(queryOf(fake.sent[0]).title, '1000000000000000001,1000000000000000002');
    assert.equal(r.json().filters.title, '1000000000000000001,1000000000000000002');
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams.keys()], Object.keys(CASES['promotion-unpromoted'].query(1, 20)), 'the title takes its place in the key order');
});

test('promotion-strategies: the product id goes into the query as a text, once; the drawer\'s filter keys are not sent', async () => {
    const fake = fakeTransport(() => answer([]));
    const r = cleaned(await run('promotion-strategies', ['--id', PRODUCT], fake), fake);
    const q = queryOf(fake.sent[0]);
    assert.equal(q.product_id, PRODUCT);
    assert.deepEqual(Object.keys(q), ['page', 'status', 'product_id', 'pageSize']);
    for (const key of ['valid_kol_filters', 'cos_type', 'cos_range_filter', 'is_old_exclusive', 'valid_kol_filter']) assert.equal(key in q, false, key);
    assert.equal(r.json().productId, PRODUCT);
});
