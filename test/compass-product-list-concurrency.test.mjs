// `compass product-list --concurrency`: the pages of the list read a few at a time (src/paging.mjs readConcurrently through src/read.mjs readList).
// The platform is a stand-in whose answers the test releases page by page (paging-helpers.mjs gateRequests); every id, name and figure is made up.
// Measured live 2026-10-09 (see the command's header): 4 requests in flight read the whole list in 9.4 s, 8 in flight in 6.4 s, one after another took about 39 s — and the platform
// refuses any page size above 10 (st 602).

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CONCURRENCY, CEILING_PAGES, help, pagingOf } from '../src/commands/compass/product-list.mjs';
import { MAX_CONCURRENCY } from '../src/paging.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';
import { BASE, COMMANDS, LIST, NOW, RANGE, answer, configAnswer, pageOfList, pid, platform, q, row, slice, start, withRange } from './compass-product-list-fixtures.mjs';
import { drive, flush, gateRequests } from './paging-helpers.mjs';

// A test that waits for an answer nobody will give (a reader that misbehaves) fails after 60 s instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 60000 }, fn);

const oldest = (pending) => pending[0];
const newest = (pending) => pending.at(-1);
const reasons = (res) => (res.incomplete ?? []).map((r) => r.reason);

/** One run with the list pages held until `choose` lets them go; resolves the run's result and the gate. */
async function gatedRun(argv, p, { choose = newest } = {}) {
    const gated = gateRequests(p.make, pageOfList);
    const running = start(argv, { make: gated.make, box: p.box });
    const res = await drive(gated.gate, running, { outcome: () => 'go', choose });
    assert.ok('value' in res, `the command ended: ${res.error?.stack}`);
    return { ...res.value, gate: gated.gate };
}

// ---- the default and the option -----------------------------------------------------------------------------------------------------------------

test('--all reads page 1 alone and then 4 pages at a time by default, the rows in page order whatever order the pages answer in', async () => {
    const p = platform({ total: 250 });
    const gated = gateRequests(p.make, pageOfList);
    const running = start([...BASE, '--all'], { make: gated.make, box: p.box });
    await flush();
    assert.deepEqual(gated.gate.started, [1], 'page 1 alone: its total says how many pages there are');
    const res = await drive(gated.gate, running, { outcome: () => 'go', choose: newest });
    assert.equal(res.value.code, 0, res.value.err);
    assert.equal(gated.gate.most, ALL_CONCURRENCY);
    assert.equal(ALL_CONCURRENCY, 4);
    const out = res.value.json();
    assert.deepEqual([out.total, out.returned, out.pages, out.complete], [250, 250, 25, true]);
    assert.deepEqual(out.rows.map((r) => r.productId), Array.from({ length: 250 }, (_, i) => pid(i + 1)));
    assert.deepEqual(gated.gate.started, Array.from({ length: 25 }, (_, i) => i + 1), 'one request a page, started in page order, none twice');
    assert.deepEqual(p.lists().map((r) => Number(q(r).page_no)).sort((a, b) => a - b), gated.gate.started, 'and every one of them reached the platform');
    assert.equal(res.value.err, '', 'a complete read says nothing on stderr');
});

test('--concurrency: the requests in flight at most; 4 with --all or --max-pages 0, 1 otherwise; the most is reached', async () => {
    const cases = [
        [['--all'], 4],
        [['--all', '--concurrency', '8'], 8],
        [['--all', '--concurrency', '2'], 2],
        [['--all', '--concurrency', '1'], 1],
        [['--concurrency', '3', '--max-pages', '6'], 3],
        [['--max-pages', '6'], 1],
        [['--max-pages', '0'], 4],
        [['--all', '--limit', '100'], 4],
        [['--limit', '100'], 1],
        [['--limit', '100', '--concurrency', '5'], 5],
        [['--concurrency', '6'], 1], // page 1 only: nothing to read ahead
    ];
    for (const [argv, most] of cases) {
        const p = platform({ total: 400 });
        const r = await gatedRun([...BASE, ...argv], p, { choose: oldest });
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        assert.equal(r.gate.most, most, argv.join(' '));
    }
    const nothing = platform({ total: 400 });
    const one = await gatedRun([...BASE, '--concurrency', '6'], nothing);
    assert.deepEqual(one.gate.started, [1], 'page 1 only: one request');
});

test('--concurrency is checked before anything is opened: 0, a negative or fractional number, text, and more than 8 are usage errors; so is --list-categories with it', async () => {
    for (const v of ['0', '-1', '1.5', 'x', '', '9', '100']) {
        const p = platform();
        const r = await start([...BASE, '--all', '--concurrency', v], p);
        assert.equal(r.code, 2, JSON.stringify(v));
        assert.match(r.err, v === '9' || v === '100' ? /--concurrency must be at most 8/ : /--concurrency must be a positive integer/, JSON.stringify(v));
        assert.equal(p.box.made, 0, `${JSON.stringify(v)}: no transport was made`);
        assert.equal(p.sent.length, 0, `${JSON.stringify(v)}: nothing was sent`);
    }
    const p = platform();
    const l = await start([...BASE, '--list-categories', '--concurrency', '2'], p);
    assert.equal(l.code, 2);
    assert.match(l.err, /--list-categories prints the category tree only; it does not go with --concurrency/);
    assert.equal(p.sent.length, 0);
    const twice = await start([...BASE, '--concurrency', '2', '--concurrency', '3'], platform());
    assert.equal(twice.code, 2, 'two different values would let the later one win silently');
});

test('pagingOf: concurrency is the option, else 4 when every page is asked for (--all, --max-pages 0) on the page transport and 1 otherwise; at most the reader\'s own limit', () => {
    const c = (opts) => pagingOf(opts).concurrency;
    assert.equal(c({}), 1);
    assert.equal(c({ all: true }), ALL_CONCURRENCY);
    assert.equal(c({ 'max-pages': '0' }), ALL_CONCURRENCY);
    assert.equal(c({ 'max-pages': '5' }), 1);
    assert.equal(c({ limit: '30' }), 1);
    assert.equal(c({ all: true, limit: '30' }), ALL_CONCURRENCY);
    assert.equal(c({ all: true, concurrency: '2' }), 2);
    assert.equal(c({ concurrency: '7' }), 7);
    assert.equal(c({ concurrency: String(MAX_CONCURRENCY) }), MAX_CONCURRENCY);
    assert.throws(() => c({ concurrency: String(MAX_CONCURRENCY + 1) }), /--concurrency must be at most 8/);
    assert.throws(() => c({ concurrency: '0' }), /--concurrency must be a positive integer/);
    // the rest of what pagingOf says is unchanged
    assert.deepEqual([pagingOf({ all: true }).maxPages, pagingOf({ all: true }).cap, pagingOf({}).maxPages, pagingOf({}).cap], [CEILING_PAGES, 'ceiling', 1, 'default']);
});

test('over HTTP the default is 1 even with --all: 4 was measured on the page transport only; the option still asks for more', () => {
    const c = (opts, kind) => pagingOf(opts, kind).concurrency;
    assert.equal(c({ all: true }, 'page'), ALL_CONCURRENCY);
    assert.equal(c({ all: true }), ALL_CONCURRENCY, 'the page transport is the default');
    assert.equal(c({ all: true }, 'http'), 1);
    assert.equal(c({ 'max-pages': '0' }, 'http'), 1);
    assert.equal(c({ all: true, limit: '30' }, 'http'), 1);
    assert.equal(c({}, 'http'), 1);
    assert.equal(c({ all: true, concurrency: '4' }, 'http'), 4, 'asked for, it is what is used');
    assert.equal(c({ 'max-pages': '6', concurrency: '3' }, 'http'), 3);
    assert.equal(c({ all: true, concurrency: '1' }, 'page'), 1);
    assert.throws(() => c({ concurrency: String(MAX_CONCURRENCY + 1) }, 'http'), /--concurrency must be at most 8/);
});

// ---- the same read: results, reasons, notes -------------------------------------------------------------------------------------------------------

/** The lists the existing tests read one page after another, as `list(page, size)` functions, with the argv each is read with. */
const FIXTURES = {
    'a whole list of 25': { argv: ['--all'], total: 25 },
    'a list of a whole number of pages': { argv: ['--all'], total: 40 },
    'one page': { argv: ['--all'], total: 7 },
    'an empty list': { argv: ['--all'], total: 0 },
    'a short page in the middle of 347 rows': {
        argv: ['--all'],
        list: (page, size) => { const rows = slice((page - 1) * size + 1, page * size, 347); return answer(page === 30 ? rows.slice(1) : rows, 347, page, size); },
    },
    'two short pages': {
        argv: ['--all'],
        list: (page, size) => { const rows = slice((page - 1) * size + 1, page * size, 100); return answer(page === 3 ? rows.slice(4) : page === 7 ? rows.slice(2) : rows, 100, page, size); },
    },
    'a short page whose rows later add up to the total': {
        argv: ['--all'],
        list: (page, size) => answer(page === 1 ? slice(1, 10, 25) : page === 2 ? slice(11, 17, 25) : slice(18, 25, 25), 25, page, size),
    },
    'an empty page before the total': { argv: ['--all'], list: (page, size) => answer(page === 1 ? slice(1, 10, 99) : [], 99, page, size) },
    'a total that changes between pages': {
        argv: ['--all'],
        list: (page, size) => (page === 1 ? answer(slice(1, 10, 25), 25, page, size) : answer(slice((page - 1) * size + 1, page * size, 24), 24, page, size)),
    },
    'a total that grows': {
        argv: ['--all'],
        list: (page, size) => (page === 1 ? answer(slice(1, 10, 25), 25, page, size) : answer(slice((page - 1) * size + 1, page * size, 34), 34, page, size)),
    },
    'a product id on two pages': {
        argv: ['--all'],
        list: (page, size) => (page === 2 ? answer([row(99, pid(5)), ...slice(12, 20, 40)], 40, page, size) : answer(slice((page - 1) * size + 1, page * size, 40), 40, page, size)),
    },
    'a page that opens with the first row of an earlier page': { argv: ['--all'], code: 1, list: (page, size) => answer(slice(1, 10, 90), 90, page, size) },
    'a page that is not a list of rows': { argv: ['--all'], code: 1, list: (page, size) => (page === 4 ? { st: 0, msg: '', data: 'x', page_result: { total: 90 } } : answer(slice((page - 1) * size + 1, page * size, 90), 90, page, size)) },
    'more rows than the page size': { argv: ['--all'], list: (page, size) => answer(slice(1, 12, 12), 12, page, size) },
    'more rows than the total': { argv: ['--all'], list: (page, size) => answer(slice(1, 3, 3), 2, page, size) },
    'the page cap': { argv: ['--max-pages', '7'], total: 1000 },
    'the default: page 1 only': { argv: [], total: 523 },
    '--limit': { argv: ['--all', '--limit', '15'], total: 523 },
    '--limit of whole pages': { argv: ['--limit', '20'], total: 523 },
    // 500 pages each, of one row (--page-size 1) to keep the answers small: one setting of the pool is enough to show it, and they are left out of the second test below
    'the ceiling': { argv: ['--all', '--page-size', '1'], total: 9000, heavy: true },
    'exactly the ceiling': { argv: ['--all', '--page-size', '1'], total: CEILING_PAGES, heavy: true },
};

test('the same read at any concurrency: the result JSON and stderr are the ones of a read one page after another, for every list the existing tests read', async () => {
    for (const [label, f] of Object.entries(FIXTURES)) {
        const make = () => platform({ total: f.total, list: f.list });
        const serialPlatform = make();
        const serial = await start([...BASE, ...f.argv, '--concurrency', '1'], serialPlatform);
        assert.equal(serial.code, f.code ?? 0, `${label}: ${serial.err}`);
        for (const [concurrency, choose] of f.heavy ? [['4', newest]] : [['2', newest], ['4', newest], ['4', oldest], ['8', newest]]) {
            const p = make();
            const r = await gatedRun([...BASE, ...f.argv, '--concurrency', concurrency], p, { choose });
            assert.equal(r.code, serial.code, `${label}, concurrency ${concurrency}`);
            assert.equal(r.out, serial.out, `${label}, concurrency ${concurrency}: the result JSON`);
            assert.equal(r.err, serial.err, `${label}, concurrency ${concurrency}: stderr`);
            assert.ok(r.gate.most <= Number(concurrency), `${label}: the pool`);
            // every page the serial read asked for was asked for — started in the same order, with the same query — and at most 2 x n - 1 pages more
            const wanted = serialPlatform.lists().map((x) => q(x));
            const asked = Object.fromEntries(p.lists().map((x) => [q(x).page_no, q(x)]));
            assert.deepEqual(r.gate.started.slice(0, wanted.length), wanted.map((w) => Number(w.page_no)), `${label}, concurrency ${concurrency}: the pages of the serial read come first, in order`);
            for (const w of wanted) assert.deepEqual(asked[w.page_no], w, `${label}, concurrency ${concurrency}: page ${w.page_no} is the same request`);
            assert.ok(r.gate.started.length - wanted.length <= 2 * Number(concurrency) - 1, `${label}, concurrency ${concurrency}: ${r.gate.started.length - wanted.length} pages more than the serial read asked`);
        }
    }
});

test('the default for --all (4 in flight) gives the same result as --concurrency 1 on every list, with no request that is not a page of the list but the date configuration read first', async () => {
    for (const [label, f] of Object.entries(FIXTURES)) {
        if (!f.argv.includes('--all') || f.heavy) continue;
        const serial = await start([...BASE, ...f.argv, '--concurrency', '1'], platform({ total: f.total, list: f.list }));
        const p = platform({ total: f.total, list: f.list });
        const r = await start([...BASE, ...f.argv], p);
        assert.equal(r.code, serial.code, label);
        assert.equal(r.out, serial.out, label);
        assert.equal(r.err, serial.err, label);
        assert.deepEqual(p.sent.map((x) => new URL(x.url).pathname).filter((path) => path !== LIST), [RANGE], `${label}: the one date configuration read, and nothing but pages besides`);
        assert.equal(new URL(p.sent[0].url).pathname, RANGE, `${label}: first`);
        assert.equal(new Set(p.lists().map((x) => q(x).page_no)).size, p.lists().length, `${label}: no page twice`);
    }
});

test('the reasons of an incomplete read come in page order, however the pages arrive: two short pages are reported as page 3, then page 7', async () => {
    const f = FIXTURES['two short pages'];
    for (const choose of [newest, oldest, (pending) => pending[Math.floor(pending.length / 2)]]) {
        const r = await gatedRun([...BASE, ...f.argv, '--concurrency', '4'], platform({ list: f.list }), { choose });
        const res = r.json();
        assert.deepEqual(res.incomplete.map((x) => [x.reason, x.page, x.rows, x.due]), [['short-page', 3, 6, 10], ['short-page', 7, 8, 10]]);
        assert.match(r.err, /page 3 carried 6 rows where its total said 10 were due; page 7 carried 8 rows/);
    }
});

test('pages asked for beyond the page that ended the read are not judged: an empty page 2 is the one reason, pages 3 to 9 that came back later are not short pages', async () => {
    const f = FIXTURES['an empty page before the total'];
    const p = platform({ list: f.list });
    const r = await gatedRun([...BASE, '--all', '--concurrency', '4'], p, { choose: newest });
    const res = r.json();
    assert.ok(r.gate.started.length > 2, 'pages beyond page 2 were asked for before page 2 answered');
    assert.deepEqual(res.incomplete.map((x) => [x.reason, x.page, x.due]), [['empty-page', 2, 10]]);
    assert.deepEqual([res.pages, res.returned, res.total, res.complete], [2, 10, 99, false]);
    assert.doesNotMatch(r.err, /page [3-9]/);
});

test('sortedBy and sort.confirmed are page 1\'s answer, however late the other pages come', async () => {
    const p = platform({ total: 60, list: (page, size, query) => answer(slice((page - 1) * size + 1, page * size, 60), 60, page, size, page === 1 ? {} : { meta: [] }) });
    const r = await gatedRun([...BASE, '--all', '--concurrency', '4', '--sort', 'pay_amt_exclude_refund'], p, { choose: newest });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().sortedBy, [{ field: 'pay_amt_exclude_refund', order: 'desc' }]);
    assert.equal(r.json().sort.confirmed, true);
});

test('each page is page 1\'s request with only page_no changed, in the capture\'s key order, whatever the concurrency', async () => {
    const p = platform({ total: 95 });
    const r = await gatedRun([...BASE, '--all', '--concurrency', '5'], p, { choose: newest });
    assert.equal(r.code, 0, r.err);
    const lists = p.lists();
    assert.equal(lists.length, 10);
    const first = q(lists[0]);
    const keys = (req) => [...new URL(req.url).searchParams.keys()];
    for (const later of lists.slice(1)) {
        assert.deepEqual({ ...q(later), page_no: '1' }, first);
        assert.deepEqual(keys(later), keys(lists[0]));
        assert.equal(q(later).page_size, '10');
    }
    assert.equal(first.sort_field, undefined);
});

// ---- failures ---------------------------------------------------------------------------------------------------------------------------

test('a wall on one page (HTTP 429) stops new requests; the pages in flight are waited for; exit 76, no rows, nothing after the pages already asked', async () => {
    const p = platform({ total: 400, status: (page) => (page === 3 ? 429 : 200) });
    const r = await gatedRun([...BASE, '--all'], p, { choose: oldest });
    assert.equal(r.code, 76, r.err);
    assert.match(r.err, /\[RISK_CONTROL\] 商品列表 page 3/);
    assert.equal(r.out, '');
    assert.deepEqual(r.gate.started, [1, 2, 3, 4, 5, 6], 'page 6 was asked for when page 2 answered, before the wall at page 3 was seen; nothing after');
    assert.equal(new Set(r.gate.started).size, r.gate.started.length, 'nothing is retried');
});

test('two pages fail: the more urgent error is the run\'s — a wall at page 6 is not hidden behind a platform refusal at page 4, however they arrive', async () => {
    for (const choose of [oldest, newest]) {
        const p = platform({
            total: 400, status: (page) => (page === 6 ? 429 : 200),
            list: (page, size) => (page === 4 ? { st: 602, msg: '分页参数错误' } : answer(slice((page - 1) * size + 1, page * size, 400), 400, page, size)),
        });
        const r = await gatedRun([...BASE, '--all', '--concurrency', '4'], p, { choose });
        assert.equal(r.code, 76, `the run exits with the wall, which says to stop asking the platform: ${r.err}`);
        assert.match(r.err, /\[RISK_CONTROL\] 商品列表 page 6/);
        assert.doesNotMatch(r.err, /PLATFORM_ERROR/, 'the error is the wall\'s alone');
        assert.equal(r.out, '');
    }
    // of equal urgency the lowest page\'s: a refusal at page 4 and a changed answer at page 6
    for (const choose of [oldest, newest]) {
        const p = platform({
            total: 400,
            list: (page, size) => (page === 4 ? { st: 602, msg: '分页参数错误' }
                : page === 6 ? answer(slice(1, 3, 3).map((x) => ({ ...x, cell_info: {} })), 400, page, size) : answer(slice((page - 1) * size + 1, page * size, 400), 400, page, size)),
        });
        const r = await gatedRun([...BASE, '--all', '--concurrency', '4'], p, { choose });
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /\[PLATFORM_ERROR\] 商品列表 page 4: .*602/);
    }
    // a login that is gone at page 6 beats a refusal at page 4 as well (77 before 1)
    const login = platform({
        total: 400,
        list: (page, size) => (page === 4 ? { st: 602, msg: '分页参数错误' } : page === 6 ? { st: 1, msg: '请重新登录' } : answer(slice((page - 1) * size + 1, page * size, 400), 400, page, size)),
    });
    const l = await gatedRun([...BASE, '--all', '--concurrency', '4'], login, { choose: newest });
    assert.equal(l.code, 77, l.err);
    assert.match(l.err, /\[SESSION_EXPIRED\] 商品列表 page 6/);
});

test('a changed answer on one page is SCHEMA_MISMATCH naming the page; the first page failing sends nothing more', async () => {
    const p = platform({
        total: 400, list: (page, size) => (page === 5 ? answer(slice(1, 3, 3).map((x) => ({ ...x, cell_info: {} })), 400, page, size) : answer(slice((page - 1) * size + 1, page * size, 400), 400, page, size)),
    });
    const r = await gatedRun([...BASE, '--all'], p, { choose: newest });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*商品列表 page 5/);
    const first = platform({ total: 400, status: () => 429 });
    const w = await gatedRun([...BASE, '--all'], first);
    assert.equal(w.code, 76);
    assert.deepEqual(w.gate.started, [1], 'a wall on page 1: no other page is asked');
});

// ---- over HTTP ---------------------------------------------------------------------------------------------------------------------------------

test('over HTTP: --all with the default of 4 sends the same requests, page 1 first; the answer is the one a read one page after another gives', async () => {
    const file = sessionAt(['compass']);
    const body = (url) => { const page = Number(url.searchParams.get('page_no')); return answer(slice((page - 1) * 10 + 1, page * 10, 45), 45, page, 10); };
    const serialFetch = fakeFetch(withRange(({ url }) => body(url)));
    const serial = await runHttp([...BASE, '--all', '--concurrency', '1', '--transport', 'http', '--session-file', file], { fetch: serialFetch, extra: { commands: COMMANDS, now: NOW } });
    const ok = fakeFetch(withRange(({ url }) => body(url)));
    const r = await runHttp([...BASE, '--all', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(ok.calls.map((c) => new URL(c.url).searchParams.get('page_no')), [null, '1', '2', '3', '4', '5'], 'the date configuration first, then page 1, then the rest');
    assert.deepEqual(ok.calls.map((c) => c.url), serialFetch.calls.map((c) => c.url), 'the same URLs in the same order');
    const strip = (s) => { const j = JSON.parse(s); delete j.transport; return j; };
    assert.deepEqual(strip(r.out), strip(serial.out));
    assert.deepEqual([r.json().returned, r.json().complete, r.json().transport.kind], [45, true, 'http']);
});

/** A fetch that answers the 罗盘 list after a short delay and counts how many requests are in flight at once. */
function slowFetch(total) {
    const f = async (url, init) => {
        f.calls.push({ url, method: init.method });
        f.flying += 1;
        f.most = Math.max(f.most, f.flying);
        await new Promise((resolve) => setTimeout(resolve, 8));
        f.flying -= 1;
        if (new URL(url).pathname === RANGE) return new Response(JSON.stringify(configAnswer()), { status: 200, headers: { 'content-type': 'application/json' } });
        const page = Number(new URL(url).searchParams.get('page_no'));
        return new Response(JSON.stringify(answer(slice((page - 1) * 10 + 1, page * 10, total), total, page, 10)), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    Object.assign(f, { calls: [], flying: 0, most: 0 });
    return f;
}

test('over HTTP --all reads one page after another by default (4 in flight was measured on the page transport only) — with --transport http and with DY_TRANSPORT=http — and --concurrency still asks for more', async () => {
    const file = sessionAt(['compass']);
    const via = [
        ['--transport http', ['--transport', 'http', '--session-file', file], {}],
        ['DY_TRANSPORT=http', ['--session-file', file], { DY_TRANSPORT: 'http' }],
    ];
    for (const [label, flags, env] of via) {
        const byDefault = slowFetch(80);
        const r = await runHttp([...BASE, '--all', ...flags], { fetch: byDefault, env, extra: { commands: COMMANDS, now: NOW } });
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(r.json().transport.kind, 'http', label);
        assert.equal(byDefault.calls.length, 9, `${label}: the date configuration and the eight pages`);
        assert.equal(byDefault.most, 1, `${label}: one request after another`);
        const asked = slowFetch(80);
        const more = await runHttp([...BASE, '--all', '--concurrency', '4', ...flags], { fetch: asked, env, extra: { commands: COMMANDS, now: NOW } });
        assert.equal(more.code, 0, `${label}: ${more.err}`);
        assert.ok(asked.most > 1 && asked.most <= 4, `${label}: --concurrency 4 asks for 4 in flight and gets them (${asked.most})`);
        const strip = (text) => { const j = JSON.parse(text); delete j.transport; return j; };
        assert.deepEqual(strip(more.out), strip(r.out), `${label}: the same result`);
    }
    // the page transport keeps its default
    const p = platform({ total: 80 });
    const page = await gatedRun([...BASE, '--all'], p, { choose: oldest });
    assert.equal(page.gate.most, ALL_CONCURRENCY);
});

test('over HTTP the transport\'s own pause between requests still spaces them out, with requests in flight a few at a time', async () => {
    const file = sessionAt(['compass']);
    const times = [];
    const f = fakeFetch(({ url }) => {
        times.push(performance.now());
        if (url.pathname === RANGE) return configAnswer();
        const page = Number(url.searchParams.get('page_no'));
        return answer(slice((page - 1) * 10 + 1, page * 10, 60), 60, page, 10);
    });
    const r = await runHttp([...BASE, '--all', '--concurrency', '4', '--transport', 'http', '--session-file', file], { fetch: f, env: { DY_HTTP_MIN_INTERVAL_MS: '40' }, extra: { commands: COMMANDS, now: NOW } });
    assert.equal(r.code, 0, r.err);
    assert.equal(times.length, 7, 'the date configuration and the six pages');
    // The transport stamps a turn and then sends: a process that is descheduled for a few milliseconds between the two (a busy machine) makes one gap shorter than the pause and the next longer,
    // so the gaps are not compared one by one (that failed at 24.9 ms of 40 once, under a heavy load). What the pause does is to make the whole read take six of them: without it the seven requests
    // leave within a few milliseconds of each other, with it the first and the last are about 240 ms apart (and the bound leaves 50 ms for a descheduled process).
    const span = times.at(-1) - times[0];
    assert.ok(span >= 6 * 40 - 50, `the seven requests spread over ${span.toFixed(1)} ms: six pauses of 40 ms`);
});

// ---- the help ----------------------------------------------------------------------------------------------------------------------------------

test('help: --concurrency with its defaults and rules, the measured timings, and that the platform refuses a bigger page (st 602)', () => {
    const h = help.replace(/\s+/g, ' ');
    assert.match(h, /--concurrency <n> page requests in flight at once, 1 to 8 \(default 4 with --all or --max-pages 0 on the page transport, otherwise 1: one after another — also over --transport http, where more in flight was not measured\)/);
    assert.match(h, /Page 1 is read alone \(its answer gives the total\), then at most <n> of the other pages are in flight/);
    assert.match(h, /put together in page order, whatever order they answer in/);
    assert.match(h, /up to 2 x <n> - 1 pages more than a read one after another would have, and those are dropped/);
    assert.match(h, /stops new requests from starting \(over --transport http the requests still waiting for their turn in the transport's pause between requests are not sent either\); the ones in flight are waited for, nothing is retried, and the error is the most urgent of the pages that failed — a wall, then a login that is gone, then the rest, and of equal urgency the lowest page's — the run has no rows/);
    assert.match(h, /Over --transport http the transport's own pause between requests \(DY_HTTP_MIN_INTERVAL_MS\) spaces the requests out; the page transport adds no pause/);
    assert.doesNotMatch(h, /No pause between requests\./, 'it was true of the page transport only');
    // the page size: at most 10, and why
    assert.match(h, /--page-size <n> rows a page, at most 10 \(the page's own size; default 10\)\. The platform refuses a bigger page: 20, 50, 100 and 200 were each tried on 2026-10-09 and answered st 602 「分页参数错误」/);
    // the timing sentence
    assert.match(h, /67 pages one after another took about 39 s; with 4 in flight 9\.4 s \(a request's median 545 ms\), with 8 in flight 6\.4 s/);
    assert.doesNotMatch(h, /One request a page, one after another, with no pause between them/);
    assert.match(h, /at most 503 requests a run/, 'the date configuration read is one request more than the 502 the category tree and the thresholds left');
});
