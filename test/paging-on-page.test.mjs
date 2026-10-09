// `onPage` of readNumberedPages / readList while the pages are read a few at a time (src/paging.mjs readConcurrently). What `--format ndjson` (src/list-output.mjs) needs from the reader:
// every page the book accepted is handed on ONCE, in PAGE order, ONE AT A TIME, and the call is awaited; a page the book refused, and a page that came after the end of the read, is never
// handed on; what the call throws or rejects with (a refused write: the reader of stdout has gone, the file cannot be written, a signal) ends the read as a refused page does.
// The platform is a hand-settled stand-in (paging-helpers.mjs): the tests choose when, and in which order, each request answers. Every row, id and total is made up.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { readNumberedPages } from '../src/paging.mjs';
import { LIST_OUTPUT, openNdjson } from '../src/list-output.mjs';
import { readList } from '../src/read.mjs';
import { jsonSafe } from '../src/write-plan.mjs';
import { PageFailure, drive, flush, makeGate, rows, seeded } from './paging-helpers.mjs';

// A test that waits for an answer nobody will give (a reader that misbehaves) fails after 30 s instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 30000 }, fn);

/** What page `page` of a listing of `total` rows answers, `pageSize` a page. */
const listing = (total, pageSize) => (page) => ({ list: rows((page - 1) * pageSize + 1, Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize))), total });
const newest = (pending) => pending.at(-1);
const oldest = (pending) => pending[0];
const read = (gate, opts) => readNumberedPages({ name: 'test list', pageSize: 10, maxPages: 50, readPage: (n) => gate.readPage(n), ...opts });
const settledOf = (promise) => promise.then((value) => ({ value }), (error) => ({ error }));

// ---- which pages are handed on ---------------------------------------------------------------------------------------------------------------

for (const concurrency of [1, 4]) {
    test(`concurrency ${concurrency}: every accepted page is handed on once, in page order — the empty page that ends the read included, the pages asked for beyond it not`, async () => {
        const seen = [];
        const gate = makeGate();
        const reading = read(gate, { concurrency, onPage: ({ pageNumber, list }) => { seen.push([pageNumber, list.length]); } });
        const res = await drive(gate, reading, { outcome: (page) => ({ list: page === 3 ? [] : rows((page - 1) * 10 + 1, 10), total: 99 }), choose: newest });
        assert.equal(res.value.pages, 3);
        assert.deepEqual(seen, [[1, 10], [2, 10], [3, 0]], 'the empty page 3 is accepted and handed on; pages 4 and up, asked for ahead and answered first, are dropped and are not');
        if (concurrency > 1) assert.ok(gate.started.some((page) => page > 3), 'the pages beyond the end were asked for, as the pool reads ahead (the test would prove nothing otherwise)');
    });

    test(`concurrency ${concurrency}: a page the book refuses is not handed on, and nothing after it is`, async () => {
        const seen = [];
        const gate = makeGate();
        const reading = read(gate, { concurrency, onPage: ({ pageNumber }) => { seen.push(pageNumber); } });
        const res = await drive(gate, reading, { outcome: (page) => ({ list: page === 3 ? rows(1, 10) : rows((page - 1) * 10 + 1, 10), total: 99 }), choose: newest });
        assert.equal(res.error.code, 'SCHEMA_MISMATCH', 'page 3 opens with the first row of page 1');
        assert.deepEqual(seen, [1, 2]);
        const noList = [];
        const g2 = makeGate();
        const r2 = await drive(g2, read(g2, { concurrency, onPage: ({ pageNumber }) => { noList.push(pageNumber); } }), { outcome: (page) => ({ list: page === 2 ? null : rows((page - 1) * 10 + 1, 10), total: 99 }), choose: newest });
        assert.equal(r2.error.code, 'SCHEMA_MISMATCH', 'page 2 has no list');
        assert.deepEqual(noList, [1]);
        const firstRefused = [];
        const g3 = makeGate();
        const r3 = await drive(g3, read(g3, { concurrency, onPage: ({ pageNumber }) => { firstRefused.push(pageNumber); } }), { outcome: () => ({ list: null, total: 99 }), choose: newest });
        assert.equal(r3.error.code, 'SCHEMA_MISMATCH', 'page 1 has no list');
        assert.deepEqual(firstRefused, [], 'the first page, refused by the book, is not handed on either — and nothing else was asked for');
        assert.deepEqual(g3.started, [1]);
    });

    test(`concurrency ${concurrency}: the rows handed on are the rows the reader returns, page after page — and the read is the read without a hook`, async () => {
        const answers = listing(87, 10);
        const handed = [];
        const gate = makeGate();
        const withHook = await drive(gate, read(gate, { concurrency, onPage: ({ list }) => { handed.push(...list); } }), { outcome: answers, choose: newest });
        const plain = makeGate();
        const without = await drive(plain, read(plain, { concurrency }), { outcome: answers, choose: newest });
        assert.deepEqual(withHook.value, without.value);
        assert.deepEqual(handed, without.value.rows, 'every row once, in order');
        assert.equal(handed.length, 87);
    });
}

test('pages counted from 0 are handed on with their own numbers', async () => {
    const seen = [];
    const gate = makeGate();
    const answers = (page) => ({ list: rows(page * 10 + 1, Math.max(0, Math.min(10, 35 - page * 10))), total: 35 });
    await drive(gate, read(gate, { firstPage: 0, concurrency: 3, onPage: ({ pageNumber }) => { seen.push(pageNumber); } }), { outcome: answers, choose: newest });
    assert.deepEqual(seen, [0, 1, 2, 3]);
});

// ---- the call is awaited, one page at a time ---------------------------------------------------------------------------------------------------

test('a call that is slow holds the pool back and the next page waits for it: nothing new is asked while it is pending, the requests in flight are waited for, nothing deadlocks, the pages stay in order', async () => {
    const answers = listing(60, 10);
    const gate = makeGate();
    const seen = [];
    let release = null;
    const reading = read(gate, {
        concurrency: 3,
        onPage: async ({ pageNumber }) => { seen.push(pageNumber); if (pageNumber === 2) await new Promise((resolve) => { release = resolve; }); },
    });
    const settled = settledOf(reading);
    await flush();
    gate.answer(1, answers(1));
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4]);
    gate.answer(2, answers(2));
    gate.answer(3, answers(3));
    await flush();
    assert.deepEqual(seen, [1, 2], 'page 2 is with the consumer; page 3 has arrived and waits for its turn');
    assert.deepEqual(gate.started, [1, 2, 3, 4], 'two places in the pool are free and nothing new is asked: the consumer is slow');
    assert.equal(gate.inFlight, 1);
    release();
    await flush();
    assert.deepEqual(seen, [1, 2, 3]);
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5, 6], 'the consumer has caught up: the pool is filled again');
    for (const page of [4, 5, 6]) { gate.answer(page, answers(page)); await flush(); }
    const res = await settled;
    assert.equal(res.value.pages, 6);
    assert.deepEqual(seen, [1, 2, 3, 4, 5, 6]);
});

test('the first page is handed on before anything else is asked: a consumer that is slow with it holds the whole read, and one that refuses it ends the read with nothing else asked', async () => {
    const answers = listing(100, 10);
    const gate = makeGate();
    let release = null;
    const reading = read(gate, { concurrency: 4, onPage: async ({ pageNumber }) => { if (pageNumber === 1) await new Promise((resolve) => { release = resolve; }); } });
    const settled = settledOf(reading);
    await flush();
    gate.answer(1, answers(1));
    await flush();
    assert.deepEqual(gate.started, [1], 'page 1 is with the consumer: nothing is asked');
    release();
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5]);
    await drive(gate, settled.then((x) => (x.error ? Promise.reject(x.error) : x.value)), { outcome: answers });
    const gone = makeGate();
    const boom = new Error('the reader of stdout is gone');
    const refusing = read(gone, { concurrency: 4, onPage: () => { throw boom; } });
    const refusedRead = settledOf(refusing);
    await flush();
    gone.answer(1, answers(1));
    const res = await refusedRead;
    assert.equal(res.error, boom);
    assert.deepEqual(gone.started, [1], 'no page past the first was asked');
});

test('the calls never overlap and are made in page order, however the pages arrive — 300 random listings, three arrival orders, concurrency 2 to 8', async () => {
    const random = seeded(20261009);
    for (let n = 0; n < 300; n += 1) {
        const pageSize = 1 + Math.floor(random() * 6);
        const total = Math.floor(random() * 14 * pageSize);
        const concurrency = 2 + Math.floor(random() * 7);
        const order = ['newest', 'oldest', 'random'][n % 3];
        const choose = order === 'newest' ? newest : order === 'oldest' ? oldest : (pending) => pending[Math.floor(random() * pending.length)];
        const gate = makeGate();
        let active = 0;
        let overlap = 0;
        const seen = [];
        const reading = readNumberedPages({
            name: 'test list', pageSize, maxPages: 50, concurrency, readPage: (page) => gate.readPage(page),
            onPage: async ({ pageNumber }) => {
                active += 1;
                overlap = Math.max(overlap, active);
                seen.push(pageNumber);
                await new Promise((resolve) => setImmediate(resolve)); // a consumer that takes a moment: the next page must wait for it
                active -= 1;
            },
        });
        const res = await drive(gate, reading, { outcome: listing(total, pageSize), choose, patience: 50 });
        const label = `listing ${n}: total ${total}, page size ${pageSize}, concurrency ${concurrency}, ${order}`;
        assert.ok('value' in res, `${label}: ${res.error?.stack}`);
        assert.equal(overlap, 1, `${label}: one call at a time`);
        assert.deepEqual(seen, Array.from({ length: res.value.pages }, (_, i) => i + 1), `${label}: the pages the read used, in page order, once each`);
    }
});

test('the pages handed on are the pages of the read one page after another, with the same hook: same pages, same rows, same result — on 400 random listings with the oddities a platform has', async () => {
    const random = seeded(7);
    for (let n = 0; n < 400; n += 1) {
        const pageSize = 2 + Math.floor(random() * 5);
        const pagesWanted = 1 + Math.floor(random() * 9);
        const total = pagesWanted * pageSize - Math.floor(random() * pageSize);
        const oddity = ['none', 'empty page', 'short page', 'repeated first row', 'no list', 'total shrinks'][Math.floor(random() * 6)];
        const at = 2 + Math.floor(random() * Math.max(1, pagesWanted - 1));
        const answers = (page) => {
            const normal = listing(total, pageSize)(page);
            if (page !== at) return normal;
            if (oddity === 'empty page') return { list: [], total };
            if (oddity === 'short page') return { list: normal.list.slice(0, Math.max(0, normal.list.length - 1)), total };
            if (oddity === 'repeated first row') return { list: rows(1, pageSize), total };
            if (oddity === 'no list') return { list: null, total };
            if (oddity === 'total shrinks') return { list: normal.list, total: Math.max(1, total - pageSize) };
            return normal;
        };
        const serialSeen = [];
        const serial = await readNumberedPages({ name: 't', pageSize, maxPages: 20, concurrency: 1, readPage: async (page) => answers(page), onPage: ({ pageNumber, list }) => { serialSeen.push([pageNumber, list?.length]); } })
            .then((value) => ({ value }), (error) => ({ error }));
        for (const concurrency of [2, 4, 8]) {
            const seen = [];
            const gate = makeGate();
            const reading = readNumberedPages({ name: 't', pageSize, maxPages: 20, concurrency, readPage: (page) => gate.readPage(page), onPage: ({ pageNumber, list }) => { seen.push([pageNumber, list?.length]); } });
            const res = await drive(gate, reading, { outcome: answers, choose: n % 2 ? newest : oldest });
            const label = `listing ${n} (${oddity} at ${at}, total ${total}, page size ${pageSize}), concurrency ${concurrency}`;
            assert.deepEqual(seen, serialSeen, `${label}: the same pages handed on`);
            if ('value' in serial) assert.deepEqual(res.value, serial.value, label);
            else assert.equal(res.error?.code, serial.error.code, `${label}: the same error`);
        }
    }
});

// ---- a call that refuses ends the read like a refused page ------------------------------------------------------------------------------------

for (const [how, hookOf] of [
    ['throws', (boom, onRefuse) => ({ pageNumber }) => { if (pageNumber === 3) { onRefuse(); throw boom; } }],
    ['rejects', (boom, onRefuse) => async ({ pageNumber }) => { if (pageNumber === 3) { onRefuse(); await flush(); throw boom; } }],
]) {
    test(`a call that ${how} ends the read: nothing new is asked, the requests in flight are waited for and then the read fails with exactly that error; nothing more is handed on`, async () => {
        const answers = listing(200, 10);
        const gate = makeGate();
        const boom = new Error('the reader of stdout is gone');
        const seen = [];
        let startedAtRefusal = null;
        const reading = read(gate, { concurrency: 4, onPage: (page) => { seen.push(page.pageNumber); return hookOf(boom, () => { startedAtRefusal = gate.started.length; })(page); } });
        const settled = settledOf(reading);
        let done = false;
        settled.then(() => { done = true; });
        await flush();
        gate.answer(1, answers(1));
        await flush();
        gate.answer(2, answers(2));
        await flush();
        gate.answer(3, answers(3));
        await flush();
        assert.equal(startedAtRefusal, 6, 'pages 1 to 6 had been asked for when the call refused page 3');
        assert.deepEqual(gate.started, [1, 2, 3, 4, 5, 6], 'and not one more afterwards');
        assert.equal(done, false, 'pages 4, 5 and 6 are in flight: they are waited for');
        gate.answer(5, answers(5));
        gate.answer(4, answers(4));
        await flush();
        assert.equal(done, false);
        gate.answer(6, answers(6));
        const res = await settled;
        assert.equal(res.error, boom, 'the very error the call threw');
        assert.deepEqual(seen, [1, 2, 3], 'pages 4, 5 and 6 arrived and were not handed on');
        assert.deepEqual(gate.started, [1, 2, 3, 4, 5, 6]);
    });
}

test('a refusing call and the other failures: a wall above it wins, a plain failure above it loses, as for a page the book refuses', async () => {
    const answers = listing(200, 10);
    for (const [label, aboveCode, winner] of [['a wall (76)', 76, 'above'], ['another login than expected (79)', 79, 'above'], ['a login that is gone (77)', 77, 'above'], ['a plain failure', 1, 'hook']]) {
        const gate = makeGate();
        const boom = new Error('the reader of stdout is gone');
        const above = new PageFailure(5, aboveCode);
        const reading = read(gate, { concurrency: 4, onPage: ({ pageNumber }) => { if (pageNumber === 3) throw boom; } });
        const settled = settledOf(reading);
        await flush();
        gate.answer(1, answers(1));
        await flush();
        gate.fail(5, above);
        gate.answer(4, answers(4));
        gate.answer(3, answers(3));
        gate.answer(2, answers(2));
        const res = await settled;
        assert.equal(res.error, winner === 'above' ? above : boom, `${label} on page 5, the call refuses page 3`);
    }
});

test('onHalt is told when a call refuses, once, while the other requests are in flight — and a read that is never refused tells nobody', async () => {
    const answers = listing(200, 10);
    let told = 0;
    const gate = makeGate();
    const reading = read(gate, { concurrency: 4, onHalt: () => { told += 1; }, onPage: ({ pageNumber }) => { if (pageNumber === 2) throw new Error('refused'); } });
    const settled = settledOf(reading);
    await flush();
    gate.answer(1, answers(1));
    await flush();
    assert.equal(told, 0);
    gate.answer(2, answers(2));
    await flush();
    assert.equal(told, 1, 'told in the turn of the refusal');
    assert.deepEqual(gate.pendingPages, [3, 4, 5], 'while the others are still in flight');
    for (const page of [3, 4, 5]) gate.answer(page, answers(page));
    await settled;
    assert.equal(told, 1);
    let quiet = 0;
    const fine = makeGate();
    await drive(fine, read(fine, { concurrency: 4, onHalt: () => { quiet += 1; }, onPage: () => {} }), { outcome: answers, choose: newest });
    assert.equal(quiet, 0);
});

test('a request that fails while the consumer is still busy tells onHalt AT ONCE, not when the consumer is done: what waits in a transport\'s queue must not be sent in the meantime', async () => {
    const answers = listing(200, 10);
    let told = 0;
    const gate = makeGate();
    let release = null;
    const reading = read(gate, {
        concurrency: 4, onHalt: () => { told += 1; },
        onPage: async ({ pageNumber }) => { if (pageNumber === 2) await new Promise((resolve) => { release = resolve; }); },
    });
    const settled = settledOf(reading);
    await flush();
    gate.answer(1, answers(1));
    await flush();
    gate.answer(2, answers(2));
    await flush();
    assert.ok(release, 'the consumer holds page 2');
    assert.equal(told, 0, 'nothing has failed yet');
    gate.fail(4, new PageFailure(4, 76));
    await flush();
    assert.equal(told, 1, 'the wall of page 4 was told while the consumer still holds page 2');
    release();
    gate.answer(3, answers(3));
    gate.answer(5, answers(5));
    const res = await settled;
    assert.equal(res.error.exitCode, 76);
    assert.equal(told, 1, 'once');
});

test('a call that is refused after pages beyond it have failed, or while a request fails: one error, the most urgent, and every request is waited for', async () => {
    const answers = listing(200, 10);
    const gate = makeGate();
    const boom = new Error('the file could not be written');
    let release = null;
    const reading = read(gate, { concurrency: 4, onPage: async ({ pageNumber }) => { if (pageNumber === 2) { await new Promise((resolve) => { release = resolve; }); throw boom; } } });
    const settled = settledOf(reading);
    await flush();
    gate.answer(1, answers(1));
    await flush();
    gate.answer(2, answers(2));
    await flush();
    gate.fail(3, new PageFailure(3, 1)); // a plain failure of a page above the one the call is about to refuse
    await flush();
    release(); // now the call rejects: page 2 is the lowest failed page
    gate.answer(4, answers(4));
    gate.answer(5, answers(5));
    const res = await settled;
    assert.equal(res.error, boom, 'a plain failure above the refused page: the refused page is the lowest');
});

// ---- readList: the stream of --format ndjson on a concurrent read ---------------------------------------------------------------------------

function sink() {
    const out = [];
    const io = { stdout: { write: (text, callback) => { out.push(text); if (callback) setImmediate(callback, null); return true; } }, stderr: { write: () => true } };
    const output = openNdjson({ io, fields: null, safe: jsonSafe });
    return { output, lines: () => out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

for (const concurrency of [1, 4]) {
    test(`readList with the stream of --format ndjson at concurrency ${concurrency}: the lines are the rows of the read in page order whatever the order the pages answer in, project is called once for each row in that order, and the read is the one without a stream`, async () => {
        const answers = listing(47, 10);
        const projected = [];
        const project = (row, i) => { projected.push(row.id); return { id: row.id, i }; };
        const { output, lines } = sink();
        const gate = makeGate();
        const withStream = await drive(gate, readList({
            name: 'test list', pageSize: 10, limit: null, maxPages: 50, concurrency, readPage: (page) => gate.readPage(page), project, [LIST_OUTPUT]: output,
        }), { outcome: answers, choose: newest, patience: 50 });
        assert.ok('value' in withStream, withStream.error?.stack);
        assert.deepEqual(lines().map((l) => l.id), Array.from({ length: 47 }, (_, i) => i + 1), 'the rows, in page order');
        assert.deepEqual(projected, Array.from({ length: 47 }, (_, i) => i + 1), 'project: once for each row, in the order of the rows');
        assert.deepEqual(withStream.value.rows, lines(), 'what the read returns is what was written');
        const plain = makeGate();
        const without = await drive(plain, readList({ name: 'test list', pageSize: 10, limit: null, maxPages: 50, concurrency, readPage: (page) => plain.readPage(page), project: (row, i) => ({ id: row.id, i }) }), { outcome: answers, choose: newest });
        assert.deepEqual({ ...withStream.value, rows: null }, { ...without.value, rows: null }, 'total, returned, complete, pages: the same');
        assert.deepEqual(withStream.value.rows, without.value.rows);
    });
}

test('readList with the stream at concurrency 4: --limit writes exactly the rows it returns, and the pages the read dropped (they came after an empty page) write nothing', async () => {
    const answers = (page) => ({ list: page === 4 ? [] : rows((page - 1) * 10 + 1, 10), total: 99 });
    const { output, lines } = sink();
    const gate = makeGate();
    const res = await drive(gate, readList({ name: 'test list', pageSize: 10, limit: null, maxPages: 50, concurrency: 4, readPage: (page) => gate.readPage(page), [LIST_OUTPUT]: output }), { outcome: answers, choose: newest, patience: 50 });
    assert.equal(res.value.pages, 4);
    assert.equal(lines().length, 30, 'pages 1 to 3 — the rows of the pages asked for beyond the empty page 4 are not there');
    const limited = sink();
    const g2 = makeGate();
    const r2 = await drive(g2, readList({ name: 'test list', pageSize: 10, limit: 25, maxPages: 3, concurrency: 4, readPage: (page) => g2.readPage(page), [LIST_OUTPUT]: limited.output }), { outcome: listing(500, 10), choose: newest, patience: 50 });
    assert.equal(r2.value.returned, 25);
    assert.deepEqual(limited.lines().map((l) => l.id), Array.from({ length: 25 }, (_, i) => i + 1));
});

test('readList with the stream at concurrency 4: a write that is refused (the reader of stdout has gone) ends the read as OUTPUT_CLOSED and the platform is not asked for more', async () => {
    const answers = listing(200, 10);
    const out = [];
    let writes = 0;
    const io = {
        stdout: { write: (text, callback) => { writes += 1; out.push(text); setImmediate(callback, writes >= 2 ? Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }) : null); return true; } },
        stderr: { write: () => true },
    };
    const output = openNdjson({ io, fields: null, safe: jsonSafe });
    const gate = makeGate();
    const reading = settledOf(readList({ name: 'test list', pageSize: 10, limit: null, maxPages: 50, concurrency: 4, readPage: (page) => gate.readPage(page), [LIST_OUTPUT]: output }));
    await flush();
    gate.answer(1, answers(1));
    await flush();
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5]);
    for (const page of [2, 3, 4, 5]) gate.answer(page, answers(page));
    const res = await reading;
    assert.equal(res.error.code, 'OUTPUT_CLOSED');
    assert.match(res.error.message, /the read stopped after 10 rows/, 'the lines of page 1 left; page 2 was refused');
    assert.equal(writes, 2, 'the lines of pages 3 to 5 were not even tried');
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5], 'the platform was not asked for another page after the refusal');
});
