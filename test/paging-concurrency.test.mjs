// Reading the pages of a listing a few at a time (src/paging.mjs readNumberedPages / readConcurrently, src/read.mjs readList and concurrencyOption / listOptions).
// The platform is a hand-settled stand-in (paging-helpers.mjs): the tests choose when, and in which order, each request answers. Every row, id and total is made up.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { DyError } from '../src/errors.mjs';
import { MAX_CONCURRENCY, pageWasTaken, readNumberedPages } from '../src/paging.mjs';
import { concurrencyOption, listOptions, readList } from '../src/read.mjs';
import { PageFailure, drive, flush, makeGate, rows, seeded } from './paging-helpers.mjs';

// A test that waits for an answer nobody will give (a reader that misbehaves) fails after 20 s instead of hanging the run (these tests need a second of CPU in all).
const test = (name, fn) => nodeTest(name, { timeout: 20000 }, fn);

/** What page `page` of a listing of `total` rows answers, `pageSize` a page, pages counted from `firstPage`. */
const listing = (total, pageSize, firstPage = 1) => (page) => {
    const k = page - firstPage;
    return { list: rows(k * pageSize + 1, Math.max(0, Math.min(pageSize, total - k * pageSize))), total };
};
const ids = (list) => list.map((r) => r.id);
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const read = (gate, opts) => readNumberedPages({ name: 'test list', readPage: (n) => gate.readPage(n), ...opts });
/** Settle every pending request in page order until the read ends. */
const finish = (gate, reading, answers) => drive(gate, reading, { outcome: answers });

// ---- the pool --------------------------------------------------------------------------------------------------------------------------

test('page 1 is read alone; then at most n requests are in flight, started in page order, a finished one freeing its place at once', async () => {
    const gate = makeGate();
    const answers = listing(100, 10);
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 });
    await flush();
    assert.deepEqual(gate.started, [1], 'nothing else is asked before the total is known');
    gate.answer(1, answers(1));
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5]);
    assert.equal(gate.inFlight, 4);
    gate.answer(4, answers(4)); // not the oldest one
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5, 6], 'the next page, in page order, starts at once');
    assert.equal(gate.inFlight, 4);
    gate.answer(2, answers(2));
    gate.answer(3, answers(3));
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5, 6, 7, 8], 'two places freed, two pages started');
    assert.equal(gate.most, 4, 'never more than 4, and 4 were reached');
    const res = await finish(gate, reading, answers);
    assert.deepEqual(gate.started, range(1, 10), 'ten pages hold 100 rows: no page 11');
    assert.equal(res.value.complete, true);
    assert.equal(res.value.pages, 10);
    assert.equal(res.value.total, 100);
    assert.deepEqual(ids(res.value.rows), range(1, 100));
    assert.ok(gate.most <= 4);
});

test('the rows are put together in page order, whatever order the pages answer in', async () => {
    const answers = listing(47, 5);
    for (const [label, choose] of [
        ['oldest first', (pages) => pages[0]],
        ['newest first', (pages) => pages.at(-1)],
        ['the middle one', (pages) => pages[Math.floor(pages.length / 2)]],
    ]) {
        const gate = makeGate();
        const reading = read(gate, { pageSize: 5, maxPages: 50, concurrency: 5 });
        const res = await drive(gate, reading, { outcome: answers, choose });
        assert.deepEqual(ids(res.value.rows), range(1, 47), label);
        assert.deepEqual([res.value.complete, res.value.pages, res.value.total], [true, 10, 47], label);
        assert.ok(gate.most <= 5, label);
        assert.deepEqual(gate.started, range(1, 10), label);
    }
});

test('a listing of one page is one request, whatever concurrency was asked', async () => {
    const gate = makeGate();
    const res = await finish(gate, read(gate, { pageSize: 10, maxPages: 50, concurrency: 8 }), listing(7, 10));
    assert.deepEqual(gate.started, [1]);
    assert.deepEqual([res.value.complete, res.value.pages, res.value.rows.length], [true, 1, 7]);
    const empty = makeGate();
    const none = await finish(empty, read(empty, { pageSize: 10, maxPages: 50, concurrency: 8 }), listing(0, 10));
    assert.deepEqual(empty.started, [1]);
    assert.deepEqual([none.value.complete, none.value.pages, none.value.rows.length, none.value.total], [true, 1, 0, 0]);
});

test('the pages asked for are the pages the total needs: ceil(total / page size), counted from the first page — also from 0', async () => {
    for (const firstPage of [0, 1]) {
        const gate = makeGate();
        const res = await finish(gate, read(gate, { pageSize: 10, maxPages: 50, concurrency: 8, firstPage }), listing(25, 10, firstPage));
        assert.deepEqual(gate.started, [firstPage, firstPage + 1, firstPage + 2], `from page ${firstPage}: three pages hold 25 rows, nothing past them is asked`);
        assert.deepEqual([res.value.complete, res.value.pages, res.value.rows.length], [true, 3, 25]);
    }
    const exact = makeGate();
    await finish(exact, read(exact, { pageSize: 10, maxPages: 50, concurrency: 8 }), listing(30, 10));
    assert.deepEqual(exact.started, [1, 2, 3], 'a whole number of pages needs no page after the last');
});

test('a listing that reports no total is read one page at a time: the end cannot be known ahead', async () => {
    const gate = makeGate();
    const pages = { 1: rows(1, 4), 2: rows(5, 4), 3: rows(9, 4), 4: rows(13, 2) };
    const reading = read(gate, { pageSize: 4, maxPages: 50, concurrency: 8 });
    const res = await drive(gate, reading, {
        outcome: (page) => ({ list: pages[page], total: null }),
        choose: (pending) => { assert.ok(pending.length <= 1, 'one request in flight'); return pending[0]; },
    });
    assert.equal(gate.most, 1);
    assert.deepEqual(gate.started, [1, 2, 3, 4]);
    assert.deepEqual([res.value.complete, res.value.pages, res.value.rows.length, res.value.total], [true, 4, 14, null]);
});

test('concurrency 1 (also the default) is one request after another, in page order', async () => {
    for (const opts of [{ concurrency: 1 }, {}]) {
        const gate = makeGate();
        const reading = read(gate, { pageSize: 10, maxPages: 50, ...opts });
        const res = await drive(gate, reading, { outcome: listing(35, 10), choose: (pending) => { assert.equal(pending.length, 1); return pending[0]; } });
        assert.equal(gate.most, 1);
        assert.deepEqual(gate.started, [1, 2, 3, 4]);
        assert.deepEqual(gate.log, ['start 1', 'answer 1', 'start 2', 'answer 2', 'start 3', 'answer 3', 'start 4', 'answer 4']);
        assert.equal(res.value.rows.length, 35);
    }
});

test('a page does not start more than 2 x n pages ahead of the page the read waits for: a slow page cannot let the read run away', async () => {
    const gate = makeGate();
    const answers = listing(200, 10);
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 2 });
    await flush();
    gate.answer(1, answers(1));
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3]);
    // page 2 stays pending; every other page answers at once
    for (let i = 0; i < 12; i += 1) {
        const other = gate.pendingPages.filter((p) => p !== 2);
        if (other.length === 0) break;
        gate.answer(other[0], answers(other[0]));
        await flush();
    }
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5], 'page 2 + 2 x 2 - 1: no page 6 until page 2 has answered');
    assert.deepEqual(gate.pendingPages, [2]);
    gate.answer(2, answers(2));
    const res = await finish(gate, reading, answers);
    assert.deepEqual(ids(res.value.rows), range(1, 200));
    assert.deepEqual(gate.started, range(1, 20));
});

test('concurrency must be a whole number from 1 to MAX_CONCURRENCY: anything else is refused before a page is asked', async () => {
    assert.equal(MAX_CONCURRENCY, 8);
    for (const bad of [0, -1, 1.5, 9, 100, '2', null, NaN, Infinity]) {
        const gate = makeGate();
        await assert.rejects(() => read(gate, { pageSize: 10, maxPages: 5, concurrency: bad }), /concurrency must be a whole number from 1 to 8/, String(bad));
        assert.deepEqual(gate.started, [], `${String(bad)}: nothing asked`);
    }
    const gate = makeGate();
    const reading = read(gate, { pageSize: 10, maxPages: 5, concurrency: undefined });
    await flush();
    assert.deepEqual(gate.started, [1], 'undefined is the default, 1');
    gate.answer(1, listing(5, 10)(1));
    assert.equal((await reading).complete, true);
});

// ---- the rules of a complete read, with pages arriving out of order -------------------------------------------------------------------------------

test('an empty page before the total ends the read there; the pages asked for beyond it are dropped, whatever they carried', async () => {
    const gate = makeGate();
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 });
    const res = await drive(gate, reading, {
        outcome: (page) => ({ list: page === 2 ? [] : rows((page - 1) * 10 + 1, 10), total: 99 }),
        choose: (pending) => pending.at(-1), // the later pages answer first
    });
    assert.deepEqual(gate.started, range(1, 9), 'pages 3 to 9 were asked for before page 2 answered — as far ahead as the read-ahead allows (page 2 + 2 x 4 - 1) — and nothing after');
    assert.deepEqual(ids(res.value.rows), range(1, 10));
    assert.deepEqual([res.value.pages, res.value.total, res.value.complete], [2, 99, true], 'complete here is the page reader\'s: readList judges the rows against the total');
});

test('an overfull page ends the read once the rows reach the total, as it does one page after another; the pages behind it are dropped', async () => {
    const gate = makeGate();
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 });
    const res = await drive(gate, reading, {
        outcome: (page) => ({ list: page === 1 ? rows(1, 10) : page === 2 ? rows(11, 20) : rows((page - 1) * 10 + 1, 10), total: 30 }),
        choose: (pending) => pending.at(-1),
    });
    assert.deepEqual(ids(res.value.rows), range(1, 30));
    assert.deepEqual([res.value.pages, res.value.complete], [2, true]);
});

test('a short page does not end the read while the total says more: the page after the planned ones is asked only when the page before it is taken', async () => {
    const gate = makeGate();
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 });
    await flush();
    gate.answer(1, { list: rows(1, 10), total: 25 });
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3], '25 rows: three pages are planned');
    gate.answer(3, { list: rows(21, 5), total: 25 });
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3], 'page 3 answered, page 2 has not: nothing more');
    gate.answer(2, { list: rows(11, 7), total: 25 }); // 7 of the 10: 22 rows, the total says 25
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4], 'with 2 and 3 taken the rows are 22 of 25: page 4 is asked for, as one page after another does');
    gate.answer(4, { list: [], total: 25 });
    const res = await reading;
    assert.deepEqual([res.pages, res.rows.length, res.total], [4, 22, 25]);
    assert.equal(res.complete, true, 'the empty page ends the page reader\'s read; readList reports 22 of 25 as not complete');
});

test('a total that changes between pages: the latest total in PAGE order decides, and a bigger one carries the read past the planned pages', async () => {
    const shrink = makeGate();
    const a = await drive(shrink, read(shrink, { pageSize: 10, maxPages: 50, concurrency: 4 }), {
        outcome: (page) => ({ list: rows((page - 1) * 10 + 1, 10), total: page >= 3 ? 30 : 50 }),
        choose: (pending) => pending.at(-1),
    });
    assert.deepEqual([a.value.pages, a.value.total, a.value.rows.length], [3, 30, 30], 'page 3 says 30: the 30 rows read are all of it');
    const grow = makeGate();
    const b = await drive(grow, read(grow, { pageSize: 10, maxPages: 50, concurrency: 4 }), {
        outcome: (page) => ({ list: page === 4 ? rows(31, 5) : rows((page - 1) * 10 + 1, 10), total: page === 1 ? 25 : 35 }),
        choose: (pending) => pending.at(-1),
    });
    assert.deepEqual(grow.started, [1, 2, 3, 4]);
    assert.deepEqual([b.value.pages, b.value.total, b.value.rows.length], [4, 35, 35]);
});

test('a total in text, or one that is no count, is read as one page after another reads it', async () => {
    const gate = makeGate();
    const res = await drive(gate, read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 }), {
        outcome: (page) => ({ list: rows((page - 1) * 10 + 1, page === 3 ? 5 : 10), total: page === 1 ? '25' : page === 2 ? 'many' : -1 }),
    });
    assert.deepEqual(gate.started, [1, 2, 3]);
    assert.deepEqual([res.value.pages, res.value.total, res.value.rows.length], [3, 25, 25]);
});

test('a page that opens with an earlier page\'s first row is refused (SCHEMA_MISMATCH) as one page after another refuses it: the lowest such page, whatever answered first', async () => {
    const same = (page) => ({ list: page === 1 ? rows(1, 10) : rows(1, 10), total: 100 });
    const gate = makeGate();
    const res = await drive(gate, read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 }), { outcome: same, choose: (pending) => pending.at(-1) });
    assert.ok(res.error instanceof DyError);
    assert.equal(res.error.code, 'SCHEMA_MISMATCH');
    assert.match(res.error.message, /test list page 2 opens with the same first row as page 1; the page parameter is not being honoured/);
    assert.deepEqual(gate.started, range(1, 9), 'the pages ahead were asked before page 2 answered (as far as page 2 + 2 x 4 - 1); no page after the refusal');
    const late = makeGate();
    const l = await drive(late, read(late, { pageSize: 10, maxPages: 50, concurrency: 4 }), {
        outcome: (page) => ({ list: page === 3 ? rows(11, 10) : rows((page - 1) * 10 + 1, 10), total: 100 }), // page 3 repeats page 2's first row
        choose: (pending) => pending.at(-1),
    });
    assert.match(l.error.message, /page 3 opens with the same first row as page 2/);
});

test('an answer without its list is SCHEMA_MISMATCH at its page, and the pages before it are still put together first', async () => {
    const gate = makeGate();
    const res = await drive(gate, read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 }), {
        outcome: (page) => ({ list: page === 4 ? null : rows((page - 1) * 10 + 1, 10), total: 100 }),
        choose: (pending) => pending.at(-1),
    });
    assert.equal(res.error.code, 'SCHEMA_MISMATCH');
    assert.match(res.error.message, /test list page 4 has no row list/);
});

test('the cap: maxPages pages, counted from the first page (also from 0), never a page beyond; complete is false and pages is maxPages', async () => {
    for (const firstPage of [0, 1]) {
        const gate = makeGate();
        const res = await finish(gate, read(gate, { pageSize: 10, maxPages: 5, concurrency: 8, firstPage }), listing(1000, 10, firstPage));
        assert.deepEqual(gate.started, range(firstPage, firstPage + 4), `from ${firstPage}`);
        assert.deepEqual([res.value.complete, res.value.pages, res.value.rows.length, res.value.total], [false, 5, 50, 1000]);
    }
    const one = makeGate();
    const r = await finish(one, read(one, { pageSize: 10, maxPages: 1, concurrency: 8 }), listing(1000, 10));
    assert.deepEqual(one.started, [1]);
    assert.deepEqual([r.value.complete, r.value.pages], [false, 1]);
    const exact = makeGate();
    const e = await finish(exact, read(exact, { pageSize: 10, maxPages: 5, concurrency: 8 }), listing(50, 10));
    assert.deepEqual([e.value.complete, e.value.pages], [true, 5], 'a listing exactly as long as the cap is read whole');
});

// ---- failures ---------------------------------------------------------------------------------------------------------------------------------

/** Start a 10-page read at concurrency 4 and answer page 1: pages 2 to 5 are in flight. `extra` goes to the reader (onHalt …). */
async function inFlightAtFour(extra = {}) {
    const gate = makeGate();
    const answers = listing(100, 10);
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 4, ...extra });
    const settled = reading.then((value) => ({ value }), (error) => ({ error }));
    await flush();
    gate.answer(1, answers(1));
    await flush();
    assert.deepEqual(gate.pendingPages, [2, 3, 4, 5]);
    return { gate, answers, settled };
}

test('nothing is retried: every page is asked for once, in a read that ends well and in one with a failing page', async () => {
    const answers = listing(100, 10);
    const asked = [];
    const res = await readNumberedPages({ name: 'test list', pageSize: 10, maxPages: 50, concurrency: 4, readPage: async (page) => { asked.push(page); return answers(page); } });
    assert.equal(res.complete, true);
    assert.deepEqual(asked, range(1, 10), 'ten pages, each once, in page order');
    const failing = [];
    await assert.rejects(readNumberedPages({
        name: 'test list', pageSize: 10, maxPages: 50, concurrency: 4,
        readPage: async (page) => { failing.push(page); if (page === 3) throw new PageFailure(3); return answers(page); },
    }), (error) => error instanceof PageFailure && error.page === 3);
    assert.equal(new Set(failing).size, failing.length, `no page twice: ${failing.join(', ')}`);
    assert.ok(failing.includes(3));
});

test('a failing page stops new requests; the ones in flight are waited for; the error is the failing page\'s, the same error object', async () => {
    const { gate, answers, settled } = await inFlightAtFour();
    const boom = new PageFailure(3);
    gate.fail(3, boom);
    await flush();
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5], 'no page 6');
    let done = false;
    settled.then(() => { done = true; });
    gate.answer(5, answers(5));
    await flush();
    assert.equal(done, false, 'pages 2 and 4 are still in flight: the read waits for them');
    gate.answer(2, answers(2));
    gate.answer(4, answers(4));
    const res = await settled;
    assert.equal(res.error, boom);
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5]);
    assert.equal(new Set(gate.started).size, gate.started.length, 'no page was asked for twice: nothing is retried');
});

test('two pages fail: of equal urgency the error is the lowest page\'s, whichever failed first', async () => {
    for (const [label, code] of [['plain failures', 1], ['walls', 76], ['logins that are gone', 77], ['logins other than expected', 79]]) {
        for (const lowFirst of [true, false]) {
            const a = await inFlightAtFour();
            const high = new PageFailure(5, code);
            const low = new PageFailure(3, code);
            const order = lowFirst ? [[3, low], [5, high]] : [[5, high], [3, low]];
            for (const [page, error] of order) {
                a.gate.fail(page, error);
                await flush();
            }
            a.gate.answer(2, a.answers(2));
            a.gate.answer(4, a.answers(4));
            const res = await a.settled;
            assert.equal(res.error, low, `${label}, ${lowFirst ? 'low' : 'high'} page first: page 3, not page 5`);
            assert.equal(res.error.exitCode, code, 'the error keeps its exit code');
        }
    }
});

test('two pages fail: the more urgent error wins whatever its page — a wall (76), then another login than expected (79), then a login that is gone (77), then the rest', async () => {
    // [the failures as [page, exit code], the page whose error the run reports]
    const cases = [
        [[[3, 1], [5, 76]], 5],  // a plain failure below a wall: the wall, or the caller keeps asking a platform that has put up a wall
        [[[2, 77], [4, 76]], 4], // a login that is gone below a wall
        [[[2, 79], [5, 76]], 5],
        [[[2, 1], [3, 77]], 3],  // a plain failure below a login that is gone
        [[[2, 1], [4, 79]], 4],
        [[[3, 77], [4, 79]], 4], // another login than expected is more urgent than a login that is gone
        [[[2, 1], [3, 77], [4, 79], [5, 76]], 5],
        [[[4, 76], [5, 1]], 4],  // the wall is also the lowest page here
    ];
    for (const [failures, winner] of cases) {
        for (const reverse of [false, true]) {
            const a = await inFlightAtFour();
            const errors = new Map(failures.map(([page, code]) => [page, new PageFailure(page, code)]));
            const pages = [...errors.keys()];
            for (const page of reverse ? pages.reverse() : pages) {
                a.gate.fail(page, errors.get(page));
                await flush();
            }
            for (const page of [2, 3, 4, 5].filter((p) => !errors.has(p))) a.gate.answer(page, a.answers(page));
            const res = await a.settled;
            const label = `${JSON.stringify(failures)}${reverse ? ', the later page first' : ''}`;
            assert.equal(res.error, errors.get(winner), label);
            assert.equal(res.error.exitCode, errors.get(winner).exitCode, `${label}: the error keeps its exit code`);
            assert.deepEqual(a.gate.started, [1, 2, 3, 4, 5], `${label}: nothing was started after the failure`);
        }
    }
});

test('a failure at a higher page than the pages in flight still ends the run; nothing is returned', async () => {
    const { gate, answers, settled } = await inFlightAtFour();
    const boom = new PageFailure(5);
    gate.fail(5, boom);
    for (const p of [2, 3, 4]) gate.answer(p, answers(p));
    const res = await settled;
    assert.equal(res.error, boom);
    assert.equal('value' in res, false);
    assert.deepEqual(gate.started, [1, 2, 3, 4, 5]);
});

test('a page the book refuses counts as failed at its page: it beats a plain failure above it and loses to one below it — and to a wall above it', async () => {
    const above = await inFlightAtFour();
    above.gate.fail(5, new PageFailure(5));
    above.gate.answer(2, above.answers(2));
    above.gate.answer(3, { list: above.answers(2).list, total: 100 }); // page 3 opens with page 2's first row
    above.gate.answer(4, above.answers(4));
    const a = await above.settled;
    assert.equal(a.error.code, 'SCHEMA_MISMATCH');
    assert.match(a.error.message, /page 3 opens with the same first row as page 2/);
    const below = await inFlightAtFour();
    const low = new PageFailure(2);
    below.gate.answer(3, { list: below.answers(3).list, total: 100 });
    below.gate.answer(4, { list: below.answers(3).list, total: 100 }); // would be refused at page 4 once 3 is taken
    below.gate.fail(2, low);
    below.gate.answer(5, below.answers(5));
    const b = await below.settled;
    assert.equal(b.error, low);
    // a wall above the refused page is the more urgent error: it is what the run reports, as it is for any other failure
    const walled = await inFlightAtFour();
    const wall = new PageFailure(5, 76);
    walled.gate.fail(5, wall);
    walled.gate.answer(2, walled.answers(2));
    walled.gate.answer(3, { list: walled.answers(2).list, total: 100 });
    walled.gate.answer(4, walled.answers(4));
    const w = await walled.settled;
    assert.equal(w.error, wall, 'the wall at page 5 is more urgent than the refusal of the lower page 3');
});

test('the first page failing ends the run at once: nothing else was asked', async () => {
    const gate = makeGate();
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 });
    await flush();
    const boom = new PageFailure(1, 77);
    gate.fail(1, boom);
    await assert.rejects(reading, (error) => error === boom);
    assert.deepEqual(gate.started, [1]);
});

test('a request that throws before it returns a promise is a failure of that page like any other: the pages in flight are waited for, the lowest page\'s error wins', async () => {
    const gate = makeGate();
    const answers = listing(100, 10);
    const sync = new PageFailure(4);
    const late = new PageFailure(3);
    const reading = readNumberedPages({
        name: 'test list', pageSize: 10, maxPages: 50, concurrency: 4,
        readPage: (page) => {
            if (page === 4) throw sync;
            return gate.readPage(page);
        },
    });
    const settled = reading.then((value) => ({ value }), (error) => ({ error }));
    await flush();
    gate.answer(1, answers(1));
    await flush();
    assert.deepEqual(gate.pendingPages, [2, 3, 5], 'page 4 threw at once; the pool had already started page 5');
    let done = false;
    settled.then(() => { done = true; });
    await flush();
    assert.equal(done, false, 'the read waits for the pages in flight');
    gate.fail(3, late);
    gate.answer(2, answers(2));
    gate.answer(5, answers(5));
    const res = await settled;
    assert.equal(res.error, late, 'page 3 is below page 4');
    assert.deepEqual(gate.started, [1, 2, 3, 5], 'nothing was started after the failure, nothing twice');
    // with no lower failure the page that threw is the error
    const again = makeGate();
    const only = await readNumberedPages({
        name: 'test list', pageSize: 10, maxPages: 50, concurrency: 4,
        readPage: (page) => {
            if (page === 4) throw sync;
            return Promise.resolve(answers(page));
        },
    }).then((value) => ({ value }), (error) => ({ error }));
    assert.equal(only.error, sync);
    assert.deepEqual(again.started, []);
});

test('a failure of a page the read did not need (after the page that ended it) is still the run\'s error: its answer was not a good one and is not hidden', async () => {
    const gate = makeGate();
    const reading = read(gate, { pageSize: 10, maxPages: 50, concurrency: 4 });
    const boom = new PageFailure(4, 76);
    const res = await drive(gate, reading, {
        outcome: (page) => (page === 4 ? boom : { list: page === 2 ? [] : rows((page - 1) * 10 + 1, 10), total: 99 }),
        choose: (pending) => pending.at(-1),
    });
    assert.equal(res.error, boom, 'the read ended at the empty page 2, but page 4 had been asked for and met a wall');
});

// ---- onHalt: the caller is told that the read has failed while its requests may still be queued --------------------------------------------------------

test('onHalt is called once, as soon as a page has failed and while the other requests are still in flight — and not again when more pages fail', async () => {
    let told = 0;
    const { gate, answers, settled } = await inFlightAtFour({ onHalt: () => { told += 1; } });
    assert.equal(told, 0, 'nothing has failed yet');
    const boom = new PageFailure(3);
    gate.fail(3, boom);
    await flush();
    assert.equal(told, 1, 'told at once');
    assert.deepEqual(gate.pendingPages, [2, 4, 5], 'while the others are still in flight: the caller can still stop what is queued behind them');
    gate.fail(5, new PageFailure(5, 76));
    gate.answer(2, answers(2));
    await flush();
    gate.answer(4, answers(4));
    const res = await settled;
    assert.equal(told, 1, 'once, however many pages failed');
    assert.equal(res.error.exitCode, 76, 'and the wall is what the read reports');
});

test('onHalt is called once when the book refuses a page, too — the read is failed then', async () => {
    let told = 0;
    const { gate, answers, settled } = await inFlightAtFour({ onHalt: () => { told += 1; } });
    gate.answer(2, answers(2));
    gate.answer(3, { list: answers(2).list, total: 100 }); // page 3 opens with page 2's first row
    await flush();
    assert.equal(told, 1);
    assert.deepEqual(gate.pendingPages, [4, 5]);
    gate.answer(4, answers(4));
    gate.answer(5, answers(5));
    const res = await settled;
    assert.equal(res.error.code, 'SCHEMA_MISMATCH');
    assert.equal(told, 1);
});

test('onHalt is not called when the read does not fail: it ends well, ends early on an empty page, or stops at the cap', async () => {
    let told = 0;
    const onHalt = () => { told += 1; };
    const ends = makeGate();
    await finish(ends, read(ends, { pageSize: 10, maxPages: 50, concurrency: 4, onHalt }), listing(100, 10));
    const early = makeGate();
    await drive(early, read(early, { pageSize: 10, maxPages: 50, concurrency: 4, onHalt }), { outcome: (page) => ({ list: page === 2 ? [] : rows((page - 1) * 10 + 1, 10), total: 99 }), choose: (pending) => pending.at(-1) });
    const capped = makeGate();
    await finish(capped, read(capped, { pageSize: 10, maxPages: 5, concurrency: 4, onHalt }), listing(1000, 10));
    assert.equal(told, 0);
});

test('onHalt is not called by a read that has nothing else in flight: the first page failing, or one request after another', async () => {
    let told = 0;
    const onHalt = () => { told += 1; };
    const first = makeGate();
    const reading = read(first, { pageSize: 10, maxPages: 50, concurrency: 4, onHalt });
    await flush();
    first.fail(1, new PageFailure(1, 76));
    await assert.rejects(reading, PageFailure);
    const serial = makeGate();
    const serialReading = read(serial, { pageSize: 10, maxPages: 50, concurrency: 1, onHalt });
    await flush();
    serial.answer(1, listing(100, 10)(1));
    await flush();
    serial.fail(2, new PageFailure(2));
    await assert.rejects(serialReading, PageFailure);
    assert.equal(told, 0);
});

test('a hook that throws, or that returns a promise that is refused, changes nothing: the read ends with the failing page\'s error as it would have', async () => {
    for (const onHalt of [() => { throw new Error('the hook broke'); }, () => Promise.reject(new Error('the hook broke later')), async () => { throw new Error('and so did this one'); }]) {
        const { gate, answers, settled } = await inFlightAtFour({ onHalt });
        const boom = new PageFailure(3);
        gate.fail(3, boom);
        gate.answer(2, answers(2));
        gate.answer(4, answers(4));
        gate.answer(5, answers(5));
        const res = await settled;
        assert.equal(res.error, boom);
    }
});

// ---- readList ---------------------------------------------------------------------------------------------------------------------------------

/** readList over a gate, the pages answered by `answers` in the order `choose` names. */
const readListOver = (gate, opts) => readList({ name: 'test list', pageSize: 10, maxPages: 50, readPage: (n) => gate.readPage(n), rowKey: (r) => r.id, ...opts });

test('readList: the same result at any concurrency — rows, total, complete, pages, duplicate ids, a total the rows exceed', async () => {
    const cases = {
        'a whole listing': (page) => listing(47, 10)(page),
        'a repeated id': (page) => ({ list: page === 2 ? [{ id: 3 }, ...rows(12, 9)] : listing(30, 10)(page).list, total: 30 }),
        'more rows than the total': (page) => ({ list: rows(1, 12), total: 11 }),
        'a short page then the end': (page) => ({ list: page === 2 ? rows(11, 4) : page === 1 ? rows(1, 10) : page === 3 ? rows(21, 5) : [], total: 25 }),
        'the cap': (page) => listing(10000, 10)(page),
    };
    for (const [label, answers] of Object.entries(cases)) {
        const serial = makeGate();
        const expected = await drive(serial, readListOver(serial, { maxPages: 12 }), { outcome: answers });
        assert.deepEqual(serial.started, range(1, serial.started.length), label);
        for (const concurrency of [2, 4, 8]) {
            const gate = makeGate();
            const got = await drive(gate, readListOver(gate, { maxPages: 12, concurrency }), { outcome: answers, choose: (pending) => pending.at(-1) });
            assert.deepEqual(got.value, expected.value, `${label}, concurrency ${concurrency}`);
            assert.ok(gate.most <= concurrency, label);
        }
    }
});

test('readList: complete is never true for a concurrent read where the read one after another is not', async () => {
    // each of these is "not complete" one page after another; the concurrent read says the same
    const incomplete = {
        'a duplicate id across pages': (page) => ({ list: page === 3 ? [{ id: 21 }, { id: 1 }, ...rows(23, 8)] : listing(40, 10)(page).list, total: 40 }),
        'a short page before the total': (page) => ({ list: page === 2 ? rows(11, 6) : listing(40, 10)(page).list, total: 40 }),
        'an empty page before the total': (page) => ({ list: page === 3 ? [] : listing(40, 10)(page).list, total: 40 }),
        'rows over the total': (page) => ({ list: page === 2 ? rows(11, 20) : listing(40, 10)(page).list, total: 25 }),
        'a total that differs between pages': (page) => ({ list: listing(40, 10)(page).list, total: page === 4 ? 38 : 40 }),
    };
    for (const [label, answers] of Object.entries(incomplete)) {
        for (const concurrency of [1, 2, 4, 8]) {
            const gate = makeGate();
            const got = await drive(gate, readListOver(gate, { concurrency }), { outcome: answers, choose: (pending) => pending.at(-1) });
            assert.equal(got.value.complete, false, `${label}, concurrency ${concurrency}`);
        }
    }
});

test('readList: limit and maxPages bound the pages asked, as one page after another', async () => {
    const answers = listing(1000, 10);
    for (const concurrency of [1, 4, 8]) {
        const gate = makeGate();
        const got = await drive(gate, readListOver(gate, { limit: 25, maxPages: 3, concurrency }), { outcome: answers });
        assert.deepEqual(gate.started, [1, 2, 3], `concurrency ${concurrency}: three pages hold the 25 rows the limit needs`);
        assert.deepEqual([got.value.returned, got.value.complete, got.value.pages], [25, false, 3]);
    }
    const gate = makeGate();
    const got = await drive(gate, readListOver(gate, { maxPages: 2, concurrency: 8, firstPage: 0, project: (r) => r.id }), { outcome: listing(1000, 10, 0) });
    assert.deepEqual(gate.started, [0, 1]);
    assert.deepEqual(got.value.rows, range(1, 20));
});

test('readList: a concurrency of 1 (the default) asks exactly the pages one after another asks, in the same order', async () => {
    const answers = (page) => ({ list: page === 2 ? [] : rows((page - 1) * 10 + 1, 10), total: 99 });
    const withDefault = makeGate();
    await drive(withDefault, readListOver(withDefault), { outcome: answers });
    const withOne = makeGate();
    await drive(withOne, readListOver(withOne, { concurrency: 1 }), { outcome: answers });
    assert.deepEqual(withDefault.log, ['start 1', 'answer 1', 'start 2', 'answer 2']);
    assert.deepEqual(withOne.log, withDefault.log);
});

test('readList passes onHalt to the reader: a failing page tells the caller while the other requests are in flight', async () => {
    let told = 0;
    const gate = makeGate();
    const answers = listing(100, 10);
    const reading = readListOver(gate, { concurrency: 4, onHalt: () => { told += 1; } });
    const settled = reading.then((value) => ({ value }), (error) => ({ error }));
    await flush();
    gate.answer(1, answers(1));
    await flush();
    const boom = new PageFailure(4, 76);
    gate.fail(4, boom);
    await flush();
    assert.equal(told, 1);
    assert.deepEqual(gate.pendingPages, [2, 3, 5]);
    for (const page of [2, 3, 5]) gate.answer(page, answers(page));
    assert.equal((await settled).error, boom);
    // and a read that is not given a hook reads as before
    const plainGate = makeGate();
    const res = await finish(plainGate, readListOver(plainGate, { concurrency: 4 }), listing(30, 10));
    assert.equal(res.value.complete, true);
});

test('pageWasTaken: the pages a read used are firstPage … firstPage + pages - 1', () => {
    assert.deepEqual(range(0, 6).filter((p) => pageWasTaken(p, { firstPage: 1, pages: 3 })), [1, 2, 3]);
    assert.deepEqual(range(0, 6).filter((p) => pageWasTaken(p, { firstPage: 0, pages: 3 })), [0, 1, 2]);
    assert.equal(pageWasTaken(2, { pages: 2 }), true, 'pages count from 1 unless said');
    assert.equal(pageWasTaken(3, { pages: 2 }), false);
    assert.equal(pageWasTaken(1.5, { pages: 3 }), false);
    assert.equal(pageWasTaken(1, { pages: 0 }), false);
});

// ---- --concurrency, validated -------------------------------------------------------------------------------------------------------------

test('concurrencyOption: a positive whole number up to the command\'s max; the fallback when it is not given; a usage error otherwise', () => {
    assert.equal(concurrencyOption({}, { max: 4 }), 1);
    assert.equal(concurrencyOption({}, { max: 4, fallback: 3 }), 3);
    assert.equal(concurrencyOption({ concurrency: '4' }, { max: 4 }), 4);
    assert.equal(concurrencyOption({ concurrency: '1' }, { max: 8, fallback: 4 }), 1, 'given beats the fallback');
    for (const bad of ['0', '-1', '1.5', 'x', '', ' 2', '2 ', '1e1']) {
        assert.throws(() => concurrencyOption({ concurrency: bad }, { max: 4 }), (e) => e.code === 'USAGE' && e.exitCode === 2 && /--concurrency must be a positive integer/.test(e.message), JSON.stringify(bad));
    }
    assert.throws(() => concurrencyOption({ concurrency: '5' }, { max: 4 }), (e) => e.code === 'USAGE' && /--concurrency must be at most 4/.test(e.message));
    assert.throws(() => concurrencyOption({ concurrency: '9' }, { max: 8 }), /--concurrency must be at most 8/);
    for (const max of [0, 9, 1.5, undefined]) assert.throws(() => concurrencyOption({}, { max }), TypeError, String(max));
});

test('listOptions: without the concurrency config the result is exactly what it always was; with it, concurrency is added', () => {
    const base = { defaultPageSize: 20, maxPageSize: 100 };
    assert.deepEqual(listOptions({}, base), { pageSize: 20, limit: null, maxPages: 50 });
    assert.deepEqual(Object.keys(listOptions({ concurrency: '3' }, base)), ['pageSize', 'limit', 'maxPages'], 'a command that does not offer the option does not read it');
    assert.deepEqual(listOptions({ limit: '45', 'page-size': '10' }, base), { pageSize: 10, limit: 45, maxPages: 5 });
    assert.deepEqual(listOptions({}, { ...base, concurrency: { max: 4 } }), { pageSize: 20, limit: null, maxPages: 50, concurrency: 1 });
    assert.deepEqual(listOptions({ concurrency: '3', limit: '45', 'page-size': '10' }, { ...base, concurrency: { max: 4, fallback: 1 } }), { pageSize: 10, limit: 45, maxPages: 5, concurrency: 3 });
    assert.throws(() => listOptions({ concurrency: '5' }, { ...base, concurrency: { max: 4 } }), /--concurrency must be at most 4/);
    assert.throws(() => listOptions({ 'page-size': '101' }, { ...base, concurrency: { max: 4 } }), /--page-size must be at most 100/);
});

// ---- the oracle: the reader as it was before concurrency -------------------------------------------------------------------------------------------

// The reader of main 5dcba61, copied here unchanged apart from names (the oracle): one request after another. The new reader at concurrency 1 must be the same function of the
// answers — the same requests in the same order, the same result, the same error — and at any other concurrency the same result and error, from a few more requests.
const oracleReportedTotal = (value) => {
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
    if (typeof value === 'string') {
        const text = value.trim();
        if (!/^\d+$/.test(text)) return null;
        const n = Number(text);
        return Number.isSafeInteger(n) ? n : null;
    }
    return null;
};
const oraclePageKey = (list) => (Array.isArray(list) && list.length > 0 ? JSON.stringify(list[0]) : null);
const oracleLastPage = ({ list, pageSize, readSoFar, total }) => {
    if (!Array.isArray(list) || list.length === 0) return true;
    if (total !== null) return readSoFar >= total;
    return list.length < pageSize;
};
async function oracleReadNumberedPages({ name, pageSize, maxPages, readPage, firstPage = 1 }) {
    const rowsRead = [];
    const seen = new Map();
    let total = null;
    for (let n = 0; n < maxPages; n += 1) {
        const pageNumber = firstPage + n;
        const { list, total: count } = await readPage(pageNumber);
        if (!Array.isArray(list)) {
            throw new DyError('SCHEMA_MISMATCH', `${name} page ${pageNumber} has no row list`,
                { hint: 'Nothing was returned: an answer without its list is not an empty listing.' });
        }
        const key = oraclePageKey(list);
        if (key !== null && seen.has(key)) {
            throw new DyError('SCHEMA_MISMATCH',
                `${name} page ${pageNumber} opens with the same first row as page ${seen.get(key)}; the page parameter is not being honoured`,
                { hint: 'Reading on would repeat rows. Nothing was returned.' });
        }
        if (key !== null) seen.set(key, pageNumber);
        rowsRead.push(...list);
        const reported = oracleReportedTotal(count);
        if (reported !== null) total = reported;
        if (oracleLastPage({ list, pageSize, readSoFar: rowsRead.length, total })) return { rows: rowsRead, total, complete: true, pages: n + 1 };
    }
    return { rows: rowsRead, total, complete: false, pages: maxPages };
}
async function oracleReadList({ name, pageSize, limit, maxPages, firstPage = 1, readPage, rowKey = null, project = null }) {
    const res = await oracleReadNumberedPages({ name, pageSize, maxPages, firstPage, readPage: (n) => readPage(n, pageSize) });
    const seen = new Set();
    const duplicates = [];
    if (rowKey) {
        for (const row of res.rows) {
            const k = String(rowKey(row));
            if (seen.has(k)) duplicates.push(k);
            seen.add(k);
        }
    }
    const rowsOut = limit ? res.rows.slice(0, limit) : res.rows;
    const overTotal = res.total !== null && res.rows.length > res.total;
    const complete = res.complete && duplicates.length === 0
        && (res.total === null || rowsOut.length === res.total) && rowsOut.length === res.rows.length;
    return {
        total: res.total, returned: rowsOut.length, complete, pages: res.pages,
        ...(duplicates.length ? { duplicateIds: duplicates } : {}),
        ...(overTotal ? { totalExceeded: { reported: res.total, returned: res.rows.length } } : {}),
        rows: project ? rowsOut.map(project) : rowsOut,
    };
}

/**
 * A random listing with the deviations a platform shows: short, empty and overfull pages, a repeated first row, an id seen before, a wrong, text or missing total, a page that is no list, a failing page
 * (`failureRate` of the pages fail, `wallShare` of those with a wall, exit 76; a failure-heavy listing has several failing pages, which is where the error that is reported matters).
 */
function randomListing(rand, { failureRate = 0.04, wallShare = 0.3 } = {}) {
    const pageSize = 1 + Math.floor(rand() * 6);
    const firstPage = rand() < 0.5 ? 0 : 1;
    const maxPages = 1 + Math.floor(rand() * 12);
    const truth = Math.floor(rand() * 45);
    const reportsTotal = rand() < 0.85;
    const limit = rand() < 0.2 ? 1 + Math.floor(rand() * 30) : null;
    const pick = (p) => rand() < p;
    const pages = new Map();
    for (let page = firstPage; page <= firstPage + maxPages + 2; page += 1) {
        const k = page - firstPage;
        let list = rows(k * pageSize + 1, Math.max(0, Math.min(pageSize, truth - k * pageSize)));
        let total = reportsTotal ? truth : null;
        if (pick(0.08) && list.length > 1) list = list.slice(0, 1 + Math.floor(rand() * (list.length - 1)));
        if (pick(0.05)) list = [];
        if (pick(0.05)) list = [...list, ...rows(9000 + page * 10, 1 + Math.floor(rand() * 3))];
        if (pick(0.05) && page > firstPage && Array.isArray(pages.get(firstPage)?.list) && pages.get(firstPage).list.length) list = [pages.get(firstPage).list[0], ...list.slice(1)];
        if (pick(0.05) && list.length) list = [...list.slice(0, -1), { id: 1 }];
        if (pick(0.06)) total = Math.max(0, truth + (pick(0.5) ? -1 : 1) * (1 + Math.floor(rand() * 8)));
        if (pick(0.03)) total = String(truth);
        if (pick(0.02)) total = 'many';
        if (pick(0.02)) total = -3;
        if (pick(0.03)) list = null;
        pages.set(page, { list, total, failure: pick(failureRate) ? new PageFailure(page, pick(wallShare) ? 76 : 1) : null });
    }
    return { pageSize, firstPage, maxPages, limit, pages };
}

/** The listing's answer for a page, as a value or an Error (the platform failing): what the stand-ins answer. */
const answerOf = (scenario) => (page) => {
    const p = scenario.pages.get(page);
    if (!p) throw new Error(`the reader asked for page ${page}, which is beyond the cap of the scenario`);
    return p.failure ?? { list: p.list, total: p.total };
};

/** A result or an error as plain data, to compare. */
const plain = (outcome) => ('error' in outcome
    ? { error: { message: outcome.error.message, code: outcome.error.code ?? null, exitCode: outcome.error.exitCode ?? null, page: outcome.error.page ?? null } }
    : { value: outcome.value });

async function serialOutcome(read1, scenario) {
    const asked = [];
    const answers = answerOf(scenario);
    const outcome = await read1((page) => { asked.push(page); const a = answers(page); if (a instanceof Error) throw a; return a; }).then((value) => ({ value }), (error) => ({ error }));
    return { outcome, asked };
}

const BASE = (s) => ({ name: 'test list', pageSize: s.pageSize, maxPages: s.maxPages, firstPage: s.firstPage });
const LIST = (s) => ({ ...BASE(s), limit: s.limit, rowKey: (r) => r.id, project: (r) => r.id });

test('differential: concurrency 1 (and the default) asks the same pages in the same order and answers the same as the reader before concurrency, on 600 random listings', async () => {
    const rand = seeded(20261009);
    let errors = 0;
    let values = 0;
    for (let i = 0; i < 600; i += 1) {
        const s = randomListing(rand);
        const oracle = await serialOutcome((readPage) => oracleReadNumberedPages({ ...BASE(s), readPage }), s);
        for (const opts of [{}, { concurrency: 1 }]) {
            const got = await serialOutcome((readPage) => readNumberedPages({ ...BASE(s), readPage, ...opts }), s);
            assert.deepEqual(got.asked, oracle.asked, `listing ${i}: the pages asked`);
            assert.deepEqual(plain(got.outcome), plain(oracle.outcome), `listing ${i}`);
        }
        const oracleList = await serialOutcome((readPage) => oracleReadList({ ...LIST(s), readPage }), s);
        const list = await serialOutcome((readPage) => readList({ ...LIST(s), readPage }), s);
        assert.deepEqual(list.asked, oracleList.asked, `listing ${i}: the pages asked (readList)`);
        assert.deepEqual(plain(list.outcome), plain(oracleList.outcome), `listing ${i} (readList)`);
        if ('error' in oracle.outcome) errors += 1; else values += 1;
    }
    assert.ok(errors > 40 && values > 200, `the listings cover both kinds of end (${errors} errors, ${values} results)`);
});

/** How urgent an error is, written out here on its own (the oracle of the rule, not the reader's code): a wall (76), another login than expected (79), a login that is gone (77), the rest. */
const rankOf = (error) => (error?.exitCode === 76 ? 0 : error?.exitCode === 79 ? 1 : error?.exitCode === 77 ? 2 : 3);

/**
 * The error a concurrent read must end with, from the error the read before concurrency ended with (at its last page asked) and the pages the concurrent read asked for: the same error,
 * unless a page beyond it that was asked for failed with a more urgent one — the most urgent failure decides, and of equal urgency the lowest page's.
 */
function expectedError(s, oracle, started) {
    const at = oracle.asked.at(-1);
    const candidates = [{ page: at, error: oracle.outcome.error }];
    for (const page of started) if (page > at && s.pages.get(page).failure) candidates.push({ page, error: s.pages.get(page).failure });
    candidates.sort((a, b) => rankOf(a.error) - rankOf(b.error) || a.page - b.page);
    return candidates[0].error;
}

/** `count` random listings (see randomListing) read at a random concurrency, in four orders of answering, against the reader before concurrency. Returns what it saw, to show the listings covered every case. */
async function differential(seed, count, listing = {}) {
    const rand = seeded(seed);
    const seen = { value: 0, error: 0, extraRequests: 0, discardedFailure: 0, stoppedByFailure: 0, moreUrgentElsewhere: 0 };
    for (let i = 0; i < count; i += 1) {
        const s = randomListing(rand, listing);
        const concurrency = 2 + Math.floor(rand() * 7);
        const answers = answerOf(s);
        // the order the pages answer in: oldest first, newest first, scattered by the round, at random
        const order = [
            (pending) => pending[0],
            (pending) => pending.at(-1),
            (pending, round) => pending[(round * 7 + 3) % pending.length],
            (pending) => pending[Math.floor(rand() * pending.length)],
        ][i % 4];
        for (const layer of ['pages', 'list']) {
            const oracle = await serialOutcome((readPage) => (layer === 'pages'
                ? oracleReadNumberedPages({ ...BASE(s), readPage })
                : oracleReadList({ ...LIST(s), readPage })), s);
            const gate = makeGate();
            const reading = layer === 'pages'
                ? readNumberedPages({ ...BASE(s), concurrency, readPage: (n) => gate.readPage(n) })
                : readList({ ...LIST(s), concurrency, readPage: (n) => gate.readPage(n) });
            const got = await drive(gate, reading, { outcome: answers, choose: order });
            const label = `listing ${i} (${layer}, concurrency ${concurrency}, pageSize ${s.pageSize}, from ${s.firstPage}, max ${s.maxPages}, started ${gate.started.join(',')})`;
            // the pool
            assert.ok(gate.most <= concurrency, `${label}: never more than ${concurrency} in flight (${gate.most})`);
            assert.equal(gate.log[0], `start ${s.firstPage}`, label);
            assert.match(gate.log[1], new RegExp(`^(answer|fail) ${s.firstPage}$`), `${label}: the first page is read alone`);
            gate.started.forEach((page, k) => assert.equal(page, s.firstPage + k, `${label}: pages start in page order`));
            assert.ok(gate.started.length <= s.maxPages, `${label}: never beyond the cap`);
            assert.equal(new Set(gate.started).size, gate.started.length, `${label}: no page twice`);
            const firstFail = gate.log.findIndex((e) => e.startsWith('fail '));
            if (firstFail >= 0) {
                assert.ok(gate.log.slice(firstFail).every((e) => !e.startsWith('start ')), `${label}: no request starts after a failure`);
                seen.stoppedByFailure += 1;
            }
            // the result
            if ('value' in oracle.outcome) {
                const expected = plain(oracle.outcome);
                if ('value' in got) {
                    assert.deepEqual(plain(got), expected, label);
                    seen.value += 1;
                } else {
                    // only a page the reader before concurrency would not have asked for may fail the run — and the one that is reported is the most urgent of those that failed
                    assert.ok(got.error instanceof PageFailure, `${label}: ${got.error?.message}`);
                    const pagesTaken = oracle.outcome.value.pages;
                    const failures = gate.started.filter((page) => s.pages.get(page).failure).map((page) => ({ page, error: s.pages.get(page).failure }));
                    for (const f of failures) {
                        assert.equal(pageWasTaken(f.page, { firstPage: s.firstPage, pages: pagesTaken }), false,
                            `${label}: page ${f.page} failed and the read before concurrency would have used pages ${s.firstPage}…${s.firstPage + pagesTaken - 1}`);
                    }
                    failures.sort((a, b) => rankOf(a.error) - rankOf(b.error) || a.page - b.page);
                    assert.equal(got.error, failures[0].error, `${label}: the most urgent failure, of equal urgency the lowest page's`);
                    seen.discardedFailure += 1;
                }
                assert.ok(gate.started.length - oracle.asked.length <= 2 * concurrency - 1 || 'error' in got,
                    `${label}: at most ${2 * concurrency - 1} requests more than ${oracle.asked.length}`);
                seen.extraRequests += Math.max(0, gate.started.length - oracle.asked.length);
            } else {
                seen.error += 1;
                assert.ok('error' in got, `${label}: the read before concurrency ended in ${oracle.outcome.error.message}`);
                const wanted = expectedError(s, oracle, gate.started);
                assert.deepEqual(plain(got), plain({ error: wanted }), label);
                if (wanted !== oracle.outcome.error) seen.moreUrgentElsewhere += 1;
            }
        }
    }
    return seen;
}

test('differential: at any concurrency the result and the error are the ones of the reader before concurrency; the requests obey the pool, the order, the stop and the waste bound — 600 random listings x answer orders', async () => {
    const seen = await differential(20261010, 600);
    assert.ok(seen.value > 200 && seen.error > 40 && seen.extraRequests > 20 && seen.discardedFailure > 0 && seen.stoppedByFailure > 40, JSON.stringify(seen));
});

test('differential, failure-heavy: with several failing pages the error is the most urgent one asked for, of equal urgency the lowest page\'s — the error of the reader before concurrency only where nothing more urgent was asked', async () => {
    const seen = await differential(20261012, 500, { failureRate: 0.22, wallShare: 0.4 });
    assert.ok(seen.error > 300 && seen.moreUrgentElsewhere > 30 && seen.stoppedByFailure > 300 && seen.discardedFailure > 5, JSON.stringify(seen));
});

test('differential: pages answering at the same moment, in a random order, give the same result as in page order (400 listings)', async () => {
    const rand = seeded(20261011);
    for (let i = 0; i < 400; i += 1) {
        const s = randomListing(rand);
        for (const p of s.pages.values()) p.failure = null; // failures have their own tests above
        const concurrency = 2 + Math.floor(rand() * 7);
        const outcomes = [];
        for (const choose of [(pending) => pending[0], (pending) => pending.at(-1), (pending) => pending[Math.floor(rand() * pending.length)]]) {
            const gate = makeGate();
            const got = await drive(gate, readList({ ...LIST(s), concurrency, readPage: (n) => gate.readPage(n) }), { outcome: answerOf(s), choose });
            outcomes.push(plain(got));
        }
        assert.deepEqual(outcomes[1], outcomes[0], `listing ${i}`);
        assert.deepEqual(outcomes[2], outcomes[0], `listing ${i}`);
    }
});
