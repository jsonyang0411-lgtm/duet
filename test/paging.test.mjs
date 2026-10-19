import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readList } from '../src/read.mjs';
import { lastPage, readNumberedPages, reportedTotal } from '../src/paging.mjs';

test('no total is not zero', () => {
    assert.equal(reportedTotal(null), null);
    assert.equal(reportedTotal(''), null);
    assert.equal(reportedTotal('12'), 12);
    assert.equal(reportedTotal(-1), null);
    assert.equal(reportedTotal(1.5), null);
});

test('a short page does not end the read while the total says more rows exist', async () => {
    const data = Array.from({ length: 5 }, (_, i) => ({ id: i }));
    const pages = [[data[0], data[1]], [data[2]], [data[3], data[4]]];
    const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, readPage: async (n) => ({ list: pages[n - 1] ?? [], total: 5 }) });
    assert.equal(res.rows.length, 5);
    assert.equal(res.complete, true);
});

test('without a total, a full page is not the last page', async () => {
    const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, readPage: async (n) => ({ list: n === 1 ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }], total: null }) });
    assert.equal(res.rows.length, 3);
});

test('a repeated page is refused rather than read twice', async () => {
    await assert.rejects(
        readNumberedPages({ name: 'plans', pageSize: 2, maxPages: 5, readPage: async () => ({ list: [{ id: 1 }, { id: 2 }], total: 10 }) }),
        /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/,
    );
});

test('pages can count from zero and the cap is reported', async () => {
    const seen = [];
    const res = await readNumberedPages({ name: 't', pageSize: 1, maxPages: 2, firstPage: 0, readPage: async (n) => { seen.push(n); return { list: [{ id: n }], total: 9 }; } });
    assert.deepEqual(seen, [0, 1]);
    assert.equal(res.complete, false);
});

// ---- `confirmEnd`: a FULL page whose rows reach the total is not the end (2026-10-16, the colleague's finding) ---------------------------------------------------------------------------------------
// The platform's total lags behind its rows after a recent write (the 乘方 table: 73 rows against a total of 72, 201 against 200). When the stale total is exactly a multiple of the page size, a reader that
// stops as soon as its rows reach the total stops on a full page and never asks for the page behind it: the last row is cut off, and a comparison of two reads calls that plan deleted. Ending on a full
// page is not proven, so with `confirmEnd` one more page is asked: empty, it confirms the total; with rows, it shows the total was late. It is OPT-IN: the plan tables of 千川 read that way; every other
// list ends as it always did (a total that is a whole number of pages ends without an extra request — about sixty tests pin that).

/** Pages of `rows` rows each of size `pageSize`, the last one short; every page answers the total it is given. */
const pagesOf = (rows, pageSize, total, asked = []) => async (n) => {
    asked.push(n);
    const all = Array.from({ length: rows }, (_, i) => ({ id: i + 1 }));
    return { list: all.slice((n - 1) * pageSize, n * pageSize), total };
};

test('confirmEnd: a full last page whose rows equal the total — one more page is asked and it is empty: the total was right, the read is complete, and it cost one request', async () => {
    for (const concurrency of [1, 3]) {
        const asked = [];
        const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, concurrency, confirmEnd: true, readPage: pagesOf(4, 2, 4, asked) });
        assert.deepEqual(asked.slice(0, 3), [1, 2, 3], `concurrency ${concurrency}`);
        assert.deepEqual([res.rows.length, res.total, res.complete, res.pages], [4, 4, true, 3], `concurrency ${concurrency}`);
        assert.ok(!asked.includes(4), 'and no page after the empty one');
    }
});

test('confirmEnd, a LATE total (the platform says 4, there are 5 rows): the page behind the full page is read, the row on it is kept, and readList says the total was exceeded — not complete, but not missing the last row either', async () => {
    for (const concurrency of [1, 3]) {
        const asked = [];
        const list = await readList({ name: 't', pageSize: 2, maxPages: 10, concurrency, confirmEnd: true, readPage: async (n, size) => pagesOf(5, size, 4, asked)(n), rowKey: (row) => row.id });
        assert.deepEqual(list.rows.map((r) => r.id), [1, 2, 3, 4, 5], `concurrency ${concurrency}: the fifth row is read`);
        assert.deepEqual([list.total, list.returned, list.complete, list.pages], [4, 5, false, 3]);
        assert.deepEqual(list.totalExceeded, { reported: 4, returned: 5 });
    }
});

test('WITHOUT confirmEnd (the default) nothing changed: the rows reaching the total end the read on a full page — no extra request, and the late total hides the last row as it always did', async () => {
    const asked = [];
    const exact = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, readPage: pagesOf(4, 2, 4, asked) });
    assert.deepEqual(asked, [1, 2]);
    assert.deepEqual([exact.rows.length, exact.complete, exact.pages], [4, true, 2]);
    const late = await readList({ name: 't', pageSize: 2, maxPages: 10, readPage: async (n, size) => pagesOf(5, size, 4)(n) });
    assert.deepEqual([late.returned, late.complete], [4, true], 'the old read: complete, and one row short');
    const concurrent = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, concurrency: 3, readPage: pagesOf(4, 2, 4) });
    assert.deepEqual([concurrent.rows.length, concurrent.pages], [4, 2]);
});

test('the end of a read: an empty page always; a SHORT page once the rows reach the total; a full page not with confirmEnd — rows over the total or exactly at it — and without one; no total, no change', () => {
    const page = (n) => Array.from({ length: n }, (_, i) => ({ id: i }));
    const last = (list, readSoFar, total, over = {}) => lastPage({ list, pageSize: 2, readSoFar, total, ...over });
    const confirm = { confirmEnd: true };
    assert.equal(last([], 4, 4, confirm), true, 'an empty page ends the read');
    assert.equal(last([], 0, 9, confirm), true, 'whatever the total says');
    assert.equal(last(page(1), 3, 3, confirm), true, 'a short page at the total: the end');
    assert.equal(last(page(1), 3, 5, confirm), false, 'a short page before the total: rule 3, the read goes on');
    assert.equal(last(page(2), 4, 4, confirm), false, 'a FULL page whose rows equal the total: not proven, one more page');
    assert.equal(last(page(2), 4, 3, confirm), false, 'a full page whose rows are over the total: not proven either');
    assert.equal(last(page(2), 4, 9, confirm), false, 'a full page before the total: the read goes on');
    assert.equal(last(page(3), 3, 3, confirm), false, 'an overfull page is a full page');
    assert.equal(last(page(2), 4, 4), true, 'by default a full page whose rows equal the total is the end, as it always was');
    assert.equal(last(page(3), 3, 3), true, 'an overfull page too');
    assert.equal(last(page(2), 4, null, confirm), false, 'without a total a full page is not the last page (as ever, with or without confirmEnd)');
    assert.equal(last(page(1), 3, null, confirm), true, 'and a short one is');
    for (const unknown of [Infinity, NaN, null, 0, undefined]) {
        assert.equal(lastPage({ list: page(2), pageSize: unknown, readSoFar: 4, total: 4, confirmEnd: true }), true, `a listing with no page size to compare with (${String(unknown)}) ends as it did`);
    }
});

test('confirmEnd: the extra page counts against the cap — a list of exactly maxPages full pages whose total is right cannot be confirmed: the read says the cap ended it (complete false), not that it is whole', async () => {
    const asked = [];
    const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 2, confirmEnd: true, readPage: pagesOf(4, 2, 4, asked) });
    assert.deepEqual(asked, [1, 2]);
    assert.deepEqual([res.rows.length, res.complete, res.pages], [4, false, 2]);
});

test('confirmEnd, a platform that answers a page BEYOND its last with a page it already gave (it clamps the page number): the confirming page is no error and brings no rows — the read ends with the rows it has, and the stream is handed an empty page; anywhere else a repeated page is still refused', async () => {
    const pages = [[{ id: 1 }, { id: 2 }], [{ id: 3 }, { id: 4 }]];
    const clamped = async (n) => ({ list: pages[Math.min(n, 2) - 1], total: 4 });
    for (const concurrency of [1, 3]) {
        const handed = [];
        const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, concurrency, confirmEnd: true, readPage: clamped, onPage: ({ list }) => handed.push(list.length) });
        assert.deepEqual([res.rows.map((r) => r.id), res.complete, res.pages], [[1, 2, 3, 4], true, 3], `concurrency ${concurrency}`);
        assert.deepEqual(handed, [2, 2, 0], 'the repeated rows are not handed on');
    }
    // one full page whose total is right: the confirming page repeats page 1
    const single = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, confirmEnd: true, readPage: async () => ({ list: [{ id: 1 }, { id: 2 }], total: 2 }) });
    assert.deepEqual([single.rows.length, single.complete, single.pages], [2, true, 2]);
    // the same platform without confirmEnd never asks for the page beyond: nothing changed
    const plain = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, readPage: clamped });
    assert.deepEqual([plain.rows.length, plain.pages], [4, 2]);
    // a repeated page that is NOT the confirming one (the rows have not reached the total) is refused, with confirmEnd as without it
    await assert.rejects(
        readNumberedPages({ name: 'plans', pageSize: 2, maxPages: 5, confirmEnd: true, readPage: async () => ({ list: [{ id: 1 }, { id: 2 }], total: 10 }) }),
        /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/,
    );
    // …and so is a page that repeats an earlier one after the late total sent the read past the confirming page: the rows over the total are new rows, the next page must be new or empty
    const late = [[{ id: 1 }, { id: 2 }], [{ id: 3 }, { id: 4 }], [{ id: 5 }, { id: 6 }], [{ id: 5 }, { id: 6 }]];
    const walked = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, confirmEnd: true, readPage: async (n) => ({ list: late[n - 1], total: 4 }) });
    assert.deepEqual([walked.rows.length, walked.complete, walked.pages], [6, true, 4], 'rows over a total that is late: each full page is confirmed by the next, and a repeat of the last one ends the read');
    // the confirming flag is cleared by the page that follows: when that page reports a bigger total the rows are short of it again, and a repeated page is no confirmation any more — it is refused
    const grown = [[{ id: 1 }, { id: 2 }], [{ id: 3 }, { id: 4 }], [{ id: 5 }, { id: 6 }], [{ id: 5 }, { id: 6 }]];
    await assert.rejects(
        readNumberedPages({ name: 'plans', pageSize: 2, maxPages: 10, confirmEnd: true, readPage: async (n) => ({ list: grown[n - 1], total: n >= 3 ? 100 : 4 }) }),
        /SCHEMA_MISMATCH.*page 4 opens with the same first row as page 3/,
    );
});
