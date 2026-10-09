import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as exclusive from '../src/commands/buyin/exclusive-plans.mjs';
import * as targeting from '../src/commands/buyin/targeting-plans.mjs';
import * as stepped from '../src/commands/buyin/stepped-plans.mjs';
import * as ladder from '../src/commands/buyin/ladder-plans.mjs';
import { blockPage, checkPlanRows, flatListPage, rowHash, rowShape } from '../src/commands/buyin/plans-common.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 百应 plan lists (BY-03): exclusive-plans, targeting-plans, stepped-plans, ladder-plans. Every captured answer (2026-09-28) was EMPTY, so no plan row
// has ever been seen: the rows below are made up and only exercise paging, the shape reduction (the default output of a row is its SHAPE — a plan row
// concerns named creators) and the checks around a row. The page path uses a fake transport (counting how many were made and closed); the HTTP path an
// injected fetch. Every id and name is made up.

const CASES = {
    'exclusive-plans': {
        mod: exclusive, path: '/api/exclusive/getExclusivePlanList', size: 20, block: null,
        query: (page, size) => ({ page: String(page), pageSize: String(size), promotion_status: '0', sample_style: '0' }),
        filters: { promotion_status: '0', sample_style: '0' },
    },
    'targeting-plans': {
        mod: targeting, path: '/api/plan/targeting/getOrienPlanList', size: 10, block: 'product_orien_list',
        query: (page, size) => ({
            product_info: '', uid: '', expire_time: '3', plan_status: '0', apply_type: '0', product_id: '', cos_ratio_bottom: '0', cos_ratio_top: '100',
            page: String(page), page_size: String(size), product_ids: '',
        }),
        filters: { product_info: '', uid: '', expire_time: '3', plan_status: '0', apply_type: '0', product_id: '', cos_ratio_bottom: '0', cos_ratio_top: '100', product_ids: '' },
    },
    'stepped-plans': {
        mod: stepped, path: '/api/plan/stepped/getSteppedPlanList', size: 10, block: 'product_stepped_list',
        query: (page, size) => ({ uid: '', product_info: '', expire_time: '3', plan_status: '0', apply_type: '0', page: String(page), page_size: String(size) }),
        filters: { uid: '', product_info: '', expire_time: '3', plan_status: '0', apply_type: '0' },
    },
    'ladder-plans': {
        mod: ladder, path: '/api/ladder/getLadderPlanList', size: 10, block: 'list',
        query: (page, size) => ({ page: String(page), page_size: String(size) }), filters: undefined,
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
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), made: fake?.state.made ?? 0, closed: fake?.state.closed ?? 0 };
}
const cleaned = (r, fake) => { assert.equal(fake.state.closed, fake.state.made, 'every transport made was closed'); return r; };

const extra = { log_id: 'log-made-up', now: 1790000000 };
/** An answer in the form of `name`: `rows` may be null (the block form's empty list). */
const answer = (name, rows, { total = Array.isArray(rows) ? rows.length : 0, page = 1 } = {}) => {
    const c = CASES[name];
    if (c.block === null) return { st: 0, code: 0, msg: 'success', extra, data: rows, total };
    return { st: 0, code: 0, msg: '', data: { [c.block]: rows, total }, total, current: page, extra };
};
const plan = (n) => ({ plan_ref: `P${n}`, label: `测试计划${n}`, weight: 100 + n });
const queryOf = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;

/** A handler answering a listing of `total` made-up rows, `size` per page, pages from 1 (the page key differs per command). */
const paged = (name, total) => (req) => {
    const q = queryOf(req);
    const size = Number(q.pageSize ?? q.page_size);
    const page = Number(q.page);
    const from = (page - 1) * size;
    const rows = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => plan(from + i + 1));
    return answer(name, rows, { total, page });
};

for (const name of NAMES) {
    const c = CASES[name];

    test(`${name}: the request is the page's (GET, ${c.path}, its keys in its order) and an empty answer is an empty, complete listing`, async () => {
        for (const rows of c.block === null ? [[]] : [null, []]) {
            const fake = fakeTransport(() => answer(name, rows));
            const r = cleaned(await run(name, [], fake), fake);
            assert.equal(r.code, 0, r.err);
            assert.equal(fake.sent.length, 1);
            const req = fake.sent[0];
            assert.equal(req.method, 'GET');
            assert.equal(req.body, null);
            assert.equal(pathOf(req), c.path);
            assert.equal(new URL(req.url).origin, 'https://buyin.jinritemai.com');
            assert.deepEqual([...new URL(req.url).searchParams.keys()], Object.keys(c.query(1, c.size)), 'the page\'s key order, and nothing the page SDK adds');
            assert.deepEqual(queryOf(req), c.query(1, c.size));
            const res = r.json();
            assert.equal(res.site, 'buyin');
            assert.equal(res.command, name);
            assert.deepEqual([res.total, res.returned, res.complete, res.pages, res.rows], [0, 0, true, 1, []]);
            if (c.filters) assert.deepEqual(res.filters, c.filters);
        }
    });

    test(`${name}: rows are shapes over several pages (the default); --limit, --max-pages and a short last page`, async () => {
        const fake = fakeTransport(paged(name, c.size * 2 + 3));
        const r = cleaned(await run(name, [], fake), fake);
        assert.equal(r.code, 0, r.err);
        const res = r.json();
        assert.equal(res.total, c.size * 2 + 3);
        assert.equal(res.returned, c.size * 2 + 3);
        assert.equal(res.complete, true);
        assert.equal(res.pages, 3);
        assert.deepEqual(res.rows[0], { label: 'string', plan_ref: 'string', weight: 'number' }, 'field names and value types, no value');
        assert.deepEqual(res.rows.at(-1), res.rows[0]);
        assert.match(res.rowsAre, /^shapes only/);
        assert.doesNotMatch(r.out, /测试计划|"P\d/, 'no value of a row reaches the output by default');
        assert.deepEqual(fake.sent.map((q) => queryOf(q).page), ['1', '2', '3']);
        assert.equal(fake.sent.length, 3);
        // --limit stops early and says the listing is not complete
        const lim = fakeTransport(paged(name, c.size * 2 + 3));
        const l = cleaned(await run(name, ['--limit', '4'], lim), lim);
        assert.equal(l.json().returned, 4);
        assert.equal(l.json().complete, false);
        assert.equal(lim.sent.length, 1);
        // --max-pages
        const cap = fakeTransport(paged(name, c.size * 2 + 3));
        const m = cleaned(await run(name, ['--max-pages', '2'], cap), cap);
        assert.equal(m.json().pages, 2);
        assert.equal(m.json().complete, false);
        assert.equal(cap.sent.length, 2);
        // a smaller page size is allowed (the sizes above the page's own are not: see the usage test)
        const small = fakeTransport(paged(name, 5));
        const s = cleaned(await run(name, ['--page-size', '2'], small), small);
        assert.equal(s.json().returned, 5);
        assert.equal(queryOf(small.sent[0])[c.block === null ? 'pageSize' : 'page_size'], '2');
    });

    test(`${name}: --raw returns the rows exactly as sent (and says so); the shape check of the answer still runs first`, async () => {
        const fake = fakeTransport(paged(name, 3));
        const r = cleaned(await run(name, ['--raw'], fake), fake);
        assert.deepEqual(r.json().rows, [plan(1), plan(2), plan(3)]);
        assert.equal(r.json().rowsAre, 'the platform\'s rows as sent');
        const bad = fakeTransport(() => answer(name, [plan(1), null], { total: 2 }));
        const b = cleaned(await run(name, ['--raw'], bad), bad);
        assert.equal(b.code, 1);
        assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
        assert.equal(b.out, '', '--raw does not skip the contract');
    });

    // The row of a plan concerns named creators (the page's code nests them in a product row): nothing but its SHAPE reaches the output by default.
    const nestedRow = () => ({
        product_id: '1000000000000000001', title: '测试商品甲', last_cnt: 2,
        [name === 'targeting-plans' ? 'orien_plan_list' : 'stepped_plan_list']: [{ plan_id: '5000000000000000001', author_name: '测试达人甲', author_uid: '6000000000000000001', contact: { phone: '13800000000', wechat: 'made-up-wx' } }],
        owner: { name: '测试负责人', level: 3 },
    });

    test(`${name}: a row with creators, uids and contact fields is reduced to its shape by default — no value of it is printed; --raw prints it`, async () => {
        const fake = fakeTransport(() => answer(name, [nestedRow()], { total: 1 }));
        const r = cleaned(await run(name, [], fake), fake);
        assert.equal(r.code, 0, r.err);
        assert.doesNotMatch(r.out, /测试达人甲|6000000000000000001|13800000000|made-up-wx|测试商品甲|测试负责人|1000000000000000001/);
        const shape = r.json().rows[0];
        assert.equal(shape.product_id, 'string');
        assert.equal(shape.last_cnt, 'number');
        assert.equal(shape[name === 'targeting-plans' ? 'orien_plan_list' : 'stepped_plan_list'], 'list');
        assert.deepEqual(shape.owner, { level: 'number', name: 'string' }, 'two levels of an object are shown as types');
        assert.deepEqual(Object.keys(shape), [...Object.keys(shape)].sort(), 'keys are sorted');
        assert.equal(r.json().rows.length, 1);
        assert.equal(r.json().returned, 1);
        const raw = fakeTransport(() => answer(name, [nestedRow()], { total: 1 }));
        const w = cleaned(await run(name, ['--raw'], raw), raw);
        assert.deepEqual(w.json().rows, [nestedRow()]);
        assert.match(w.out, /测试达人甲/);
        // the shape reduction is a pure function of the row, and the duplicate check looks at the row, not at its shape
        assert.deepEqual(rowShape(nestedRow()), shape);
        assert.equal(rowHash(nestedRow()), rowHash(nestedRow()));
        assert.notEqual(rowHash(nestedRow()), rowHash({ ...nestedRow(), last_cnt: 3 }));
    });

    test(`${name}: two different rows with one shape are two rows (the default shape does not merge them), and the same row twice is reported as a duplicate`, async () => {
        const two = fakeTransport(() => answer(name, [plan(1), plan(2)], { total: 2 }));
        const a = cleaned(await run(name, [], two), two);
        assert.equal(a.json().returned, 2);
        assert.equal(a.json().complete, true);
        assert.equal(a.json().duplicateIds, undefined);
        const same = fakeTransport(() => answer(name, [plan(1), plan(1)], { total: 2 }));
        const b = cleaned(await run(name, [], same), same);
        assert.equal(b.json().complete, false);
        assert.deepEqual(b.json().duplicateIds, [rowHash(plan(1))], 'the hash is shown, never the row');
    });

    test(`${name}: a whole number above 2^53 in a row is SCHEMA_MISMATCH (its digits are already lost) — in a nested part too, with --raw too; a fraction and a safe integer are fine`, async () => {
        const c2 = CASES[name];
        const wrap = (rowJson) => (c2.block === null
            ? `{"st":0,"code":0,"msg":"","data":[${rowJson}],"total":1}`
            : `{"st":0,"code":0,"msg":"","data":{"${c2.block}":[${rowJson}],"total":1},"total":1,"current":1,"extra":{}}`);
        for (const [label, rowJson] of [
            ['a top-level id', '{"plan_id":9007199254740993}'], ['a nested id', '{"plan_id":"1","author":{"uid":9007199254740993}}'],
            ['an id inside a list', '{"plan_id":"1","uids":[5,9007199254740993]}'], ['a huge whole number', '{"plan_id":"1","n":123456789012345678901234567890}'], ['a huge float is a lost integer to JSON.parse', '{"plan_id":"1","big":1.5e300}'],
        ]) {
            for (const argv of [[], ['--raw']]) {
                const fake = fakeTransport(() => wrap(rowJson));
                const r = cleaned(await run(name, argv, fake), fake);
                assert.equal(r.code, 1, `${label} ${argv.join(' ')}: ${r.err}`);
                assert.match(r.err, /\[SCHEMA_MISMATCH\].*a number above 2\^53/, label);
                assert.equal(r.out, '', label);
                assert.equal(fake.sent.length, 1);
            }
        }
        for (const rowJson of ['{"plan_id":"1","rate":0.5}', '{"plan_id":9007199254740991}', '{"plan_id":"1","n":-9007199254740991,"frac":0.1}']) {
            const fake = fakeTransport(() => wrap(rowJson));
            const r = cleaned(await run(name, ['--raw'], fake), fake);
            assert.equal(r.code, 0, `${rowJson}: ${r.err}`);
        }
    });

    test(`${name}: the rows read over the pages count against the answer's total — a second page that takes the count past it is SCHEMA_MISMATCH (a total below the sum of the pages)`, async () => {
        // page 1 is full (the platform says there are size + 1 rows), page 2 answers 2 more: size + 2 rows against a total of size + 1
        const fake = fakeTransport((req) => {
            const q = queryOf(req);
            const page = Number(q.page);
            const rows = page === 1 ? Array.from({ length: c.size }, (_, i) => plan(i + 1)) : [plan(c.size + 1), plan(c.size + 2)];
            return answer(name, rows, { total: c.size + 1, page });
        });
        const r = cleaned(await run(name, [], fake), fake);
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, new RegExp(`\\[SCHEMA_MISMATCH\\].*"total" is ${c.size + 1} but ${c.size + 2} rows have been read`));
        assert.equal(fake.sent.length, 2, 'the second page was read, and it was the one that contradicted the total');
        assert.equal(r.out, '');
    });

    test(`${name}: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1), never an empty list; one request, no retry`, async () => {
        const good = answer(name, [plan(1)]);
        const variants = [];
        const mut = (fn) => { const b = structuredClone(good); fn(b); return b; };
        if (c.block === null) {
            variants.push(['data missing', mut((b) => { delete b.data; })], ['data null', mut((b) => { b.data = null; })], ['data an object', mut((b) => { b.data = { 0: plan(1) }; })],
                ['data a text', mut((b) => { b.data = 'x'; })], ['total missing', mut((b) => { delete b.total; })], ['total malformed', mut((b) => { b.total = 'many'; })],
                ['total negative', mut((b) => { b.total = -1; })], ['total below the rows', mut((b) => { b.data = [plan(1), plan(2)]; b.total = 1; })]);
        } else {
            variants.push(['data missing', mut((b) => { delete b.data; })], ['data a list', mut((b) => { b.data = [plan(1)]; })], ['data null', mut((b) => { b.data = null; })],
                [`${c.block} missing`, mut((b) => { delete b.data[c.block]; })], [`${c.block} an object`, mut((b) => { b.data[c.block] = { 0: plan(1) }; })],
                [`${c.block} a text`, mut((b) => { b.data[c.block] = 'x'; })], ['block total missing', mut((b) => { delete b.data.total; })],
                ['block total malformed', mut((b) => { b.data.total = 'many'; })], ['top total missing', mut((b) => { delete b.total; })],
                ['top total malformed', mut((b) => { b.total = null; })], ['null list next to a total of 3', mut((b) => { b.data[c.block] = null; b.data.total = 3; })],
                ['rows above the block total', mut((b) => { b.data[c.block] = [plan(1), plan(2)]; b.data.total = 1; })]);
        }
        variants.push(['a row that is null', answer(name, [null], { total: 1 })], ['a row that is a text', answer(name, ['x'], { total: 1 })],
            ['a row that is an empty object', answer(name, [{}], { total: 1 })], ['a row that is a list', answer(name, [[1]], { total: 1 })]);
        for (const [label, body] of variants) {
            const fake = fakeTransport(() => body);
            const r = cleaned(await run(name, [], fake), fake);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(r.out, '', `${label}: no result is printed`);
            assert.equal(fake.sent.length, 1, `${label}: one request, no retry`);
        }
    });

    test(`${name}: a total that contradicts the rows read over the pages, and a page that repeats the first row, are SCHEMA_MISMATCH`, async () => {
        // page 1 holds a full page and a total of 3: more rows than the total
        const over = fakeTransport(() => answer(name, Array.from({ length: c.size }, (_, i) => plan(i + 1)), { total: 3 }));
        const o = cleaned(await run(name, [], over), over);
        assert.equal(o.code, 1);
        assert.match(o.err, /\[SCHEMA_MISMATCH\]/);
        // the page parameter is ignored: page 2 opens with page 1's first row
        const stuck = fakeTransport(() => answer(name, Array.from({ length: c.size }, (_, i) => plan(i + 1)), { total: c.size * 3 }));
        const s = cleaned(await run(name, [], stuck), stuck);
        assert.equal(s.code, 1);
        assert.match(s.err, /opens with the same first row as page 1; the page parameter is not being honoured/);
        assert.equal(stuck.sent.length, 2);
    });

    test(`${name}: a platform business error passes through with its code and words (exit 1); a login answer is exit 77`, async () => {
        const refused = fakeTransport(() => ({ st: 5001, code: 5001, msg: '系统繁忙，请稍后再试', data: null }));
        const r = cleaned(await run(name, [], refused), refused);
        assert.equal(r.code, 1);
        assert.match(r.err, /code 5001 — 系统繁忙，请稍后再试/);
        const login = fakeTransport(() => ({ st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }));
        const l = cleaned(await run(name, [], login), login);
        assert.equal(l.code, 77);
        assert.equal(login.sent.length, 1);
        const wall = fakeTransport(() => ({ st: 0, code: 0, msg: '', data: null }));
        wall.make = ((make) => () => { const t = make(); const request = t.request; t.request = async (req) => ({ ...(await request(req)), status: 429 }); return t; })(wall.make);
        const w = cleaned(await run(name, [], wall), wall);
        assert.equal(w.code, 76);
    });

    test(`${name}: usage errors come before any transport is made or any request is sent`, async () => {
        const cases = [
            [['--page-size', '0'], /page-size/], [['--page-size', 'abc'], /page-size/], [['--page-size', String(c.size + 1)], new RegExp(`--page-size must be at most ${c.size}`)],
            [['--limit', 'x'], /limit/], [['--limit', '0'], /limit/], [['--max-pages', '0'], /max-pages/], [['--transport', 'nope'], /--transport must be one of/],
            [['--bogus'], /unknown|unexpected|--bogus/i], [['extra-word'], /unexpected argument/], [['--session-file', '/x/y.json'], /applies to --transport http only/],
            [['--expect-shop-id', 'abc'], /shop|expect/i],
        ];
        for (const [argv, re] of cases) {
            const fake = fakeTransport(() => answer(name, []));
            const r = await run(name, argv, fake);
            assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, re, argv.join(' '));
            assert.equal(fake.state.made, 0, `${argv.join(' ')}: no transport made`);
            assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing sent`);
        }
    });

    test(`${name}: the help is a read-only help that names the units, what an empty result means and what was not verified`, async () => {
        const r = await run(name, ['--help'], undefined);
        assert.equal(r.code, 0);
        assert.match(r.out.split('\n')[0], new RegExp(`^dy buyin ${name} — .* \\(read only\\)$`));
        assert.match(r.out, /--transport <t>/);
        assert.match(r.out, /An empty result means/);
        assert.match(r.out, /Not verified:/);
        assert.match(r.out, /no plan row has been seen/);
        assert.match(r.out, /the default rows are SHAPES only/);
        assert.match(r.out, /--raw\s+return the rows exactly as the platform sends them/);
        assert.doesNotMatch(r.out, /this flag changes nothing yet/);
    });
}

// HTTP: the same request through fetch, for one command of each answer form. Whether 百应 answers these endpoints unsigned has not been tried live.

for (const name of ['exclusive-plans', 'targeting-plans']) {
    test(`${name} over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly one request (never "no data")`, async () => {
        const c = CASES[name];
        const file = sessionAt(['buyin']);
        const ok = fakeFetch(() => answer(name, c.block === null ? [] : null));
        const r = await runHttp(['buyin', name, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: { buyin: { [name]: c.mod } } } });
        assert.equal(r.code, 0, r.err);
        assert.equal(ok.calls.length, 1);
        const call = ok.calls[0];
        const url = new URL(call.url);
        assert.equal(call.method, 'GET');
        assert.equal(call.body, undefined);
        assert.equal(url.pathname, c.path);
        assert.deepEqual(Object.fromEntries(url.searchParams), c.query(1, c.size));
        assert.match(call.headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
        assert.equal(r.json().transport.kind, 'http');
        assert.equal(r.json().transport.pageSignature, false);
        assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
        const empty = fakeFetch(() => new Response('', { status: 200 }));
        const e = await runHttp(['buyin', name, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { buyin: { [name]: c.mod } } } });
        assert.equal(e.code, 1);
        assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
        assert.match(e.err, /empty 200 is how 百应 answers a request without the page signature/);
        assert.match(e.err, /--transport page/);
        assert.equal(e.out, '', 'nothing is printed as a result');
        assert.equal(empty.calls.length, 1, 'no retry, no second page, no fallback');
    });
}

// The pure page checks

test('plan page checks: a null list is the block form\'s empty answer only next to a total of 0; rows must be objects with fields; the total bounds the rows over pages', () => {
    assert.deepEqual(blockPage({ data: { list: null, total: 0 }, total: 0 }, 'list', 'x', 0), { list: [], total: 0 });
    assert.deepEqual(blockPage({ data: { list: [], total: 0 }, total: 0 }, 'list', 'x', 0), { list: [], total: 0 });
    assert.throws(() => blockPage({ data: { list: null, total: 2 }, total: 2 }, 'list', 'x', 0), /\[SCHEMA_MISMATCH\].*is null but the block's total is 2/);
    assert.throws(() => blockPage({ data: { list: [plan(1)], total: 1 }, total: 1 }, 'list', 'x', 1), /\[SCHEMA_MISMATCH\].*"total" is 1 but 2 rows have been read/);
    assert.deepEqual(flatListPage({ data: [plan(1)], total: 3 }, 'x', 1), { list: [plan(1)], total: 3 });
    assert.throws(() => flatListPage({ data: [plan(1)], total: 0 }, 'x', 0), /SCHEMA_MISMATCH/);
    assert.throws(() => checkPlanRows([plan(1), null], 'data', 'x'), /row 1 of "data" is not an object/);
    assert.throws(() => checkPlanRows([{}], 'data', 'x'), /row 0 of "data" is an empty object/);
    assert.throws(() => flatListPage({ data: [plan(1)] }, 'x', 0), /"total" is missing, not a row count/);
});

// F5: the default output is field NAMES and value types — a NAME that is itself an id (a map keyed by a creator uid or a product id) is an identifier too

test('F5: rowShape masks a key that is an id — a map keyed by creator uids shows one "<id>" entry, never the uids; ordinary field names are untouched', () => {
    const row = {
        plan_id: 'x', creators: { '7777777777777777777': { name: 'a', level: 1 }, '7777777777777777778': { name: 'b', level: 2 } }, by_product: { '1000000000000000001': 1, '1000000000000000002': 2 },
        short: { 1234567: 1, 12: 2 }, meta: { sec_uid_9999999999: 1 }, plain: { alpha: 'x' },
    };
    const shape = rowShape(row);
    const text = JSON.stringify(shape);
    assert.doesNotMatch(text, /\d{8,}/, 'no key of eight or more digits is printed');
    assert.deepEqual(shape.creators, { '<id>': { level: 'number', name: 'string' } }, 'the two uid keys collapse into one entry, whose value shape is still shown');
    assert.deepEqual(shape.by_product, { '<id>': 'number' });
    assert.deepEqual(shape.short, { 12: 'number', 1234567: 'number' }, 'a short number is a field name, not an id');
    assert.deepEqual(shape.meta, { 'sec_uid_<id>': 'number' }, 'an id inside a name is masked');
    assert.deepEqual(shape.plain, { alpha: 'string' });
    assert.equal(shape.plan_id, 'string');
    // keys that collapse but hold different shapes are reported as mixed, not as the first one
    assert.deepEqual(rowShape({ m: { '7777777777777777777': 1, '7777777777777777778': 'x' } }).m, { '<id>': 'mixed' });
    // a key called __proto__ is a field name like any other: it must not reach the prototype
    const proto = JSON.parse('{"__proto__": {"x": 1}, "a": 1}');
    assert.deepEqual(Object.keys(rowShape(proto)).sort(), ['__proto__', 'a']);
    assert.equal(Object.getPrototypeOf(rowShape(proto)), Object.prototype);
});

for (const name of NAMES) {
    test(`F5: ${name}: a row whose map is keyed by creator uids prints no uid by default (--raw prints the row as sent)`, async () => {
        const uidRow = { plan_id: '5000000000000000001', creators: { '6000000000000000001': { name: '测试达人甲' }, '6000000000000000002': { name: '测试达人乙' } } };
        const fake = fakeTransport(() => answer(name, [uidRow], { total: 1 }));
        const r = cleaned(await run(name, [], fake), fake);
        assert.equal(r.code, 0, r.err);
        assert.doesNotMatch(r.out, /600000000000000000[12]|测试达人/);
        assert.deepEqual(r.json().rows[0].creators, { '<id>': { name: 'string' } });
        const raw = fakeTransport(() => answer(name, [uidRow], { total: 1 }));
        const w = cleaned(await run(name, ['--raw'], raw), raw);
        assert.match(w.out, /6000000000000000001/);
    });
}
