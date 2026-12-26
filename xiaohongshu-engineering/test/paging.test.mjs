import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readNumberedPages, reportedTotal } from '../src/paging.mjs';

test('no total is not zero', () => {
    assert.equal(reportedTotal(null), null);
    assert.equal(reportedTotal(''), null);
    assert.equal(reportedTotal('12'), 12);
    assert.equal(reportedTotal(-1), null);
    assert.equal(reportedTotal(1.5), null);
});

test('a short page does not end the read while the total says more rows exist — but the read is not complete', async () => {
    const data = Array.from({ length: 5 }, (_, i) => ({ id: i }));
    const pages = [[data[0], data[1]], [data[2]], [data[3], data[4]]];
    const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, readPage: async (n) => ({ list: pages[n - 1] ?? [], total: 5 }) });
    assert.equal(res.rows.length, 5);
    assert.equal(res.complete, false, 'a short page in the middle can hide a gap');
    assert.match(res.problems[0], /page 2 was short/);
});

test('complete: exactly the reported total, all pages full but the last', async () => {
    const pages = [[{ id: 1 }, { id: 2 }], [{ id: 3 }]];
    const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, rowKey: (r) => r.id, readPage: async (n) => ({ list: pages[n - 1] ?? [], total: 3 }) });
    assert.equal(res.complete, true);
    assert.equal(res.stop, 'total-reached');
    assert.deepEqual(res.problems, []);
});

test('an empty page before the reported total is not the end of the list', async () => {
    const pages = [[{ id: 1 }, { id: 2 }]];
    const res = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, readPage: async (n) => ({ list: pages[n - 1] ?? [], total: 9 }) });
    assert.equal(res.rows.length, 2);
    assert.equal(res.stop, 'empty-page');
    assert.equal(res.complete, false);
    assert.match(res.problems[0], /empty after 2 of the reported 9/);
});

test('a total that changes between pages, or rows that repeat, make the read incomplete', async () => {
    const shifted = await readNumberedPages({ name: 't', pageSize: 2, maxPages: 10, rowKey: (r) => r.id,
        readPage: async (n) => (n === 1 ? { list: [{ id: 1 }, { id: 2 }], total: 4 } : n === 2 ? { list: [{ id: 2 }, { id: 3 }], total: 5 } : { list: [], total: 5 }) });
    assert.equal(shifted.complete, false);
    assert.ok(shifted.problems.some((p) => /total changed from 4 to 5/.test(p)));
    assert.ok(shifted.problems.some((p) => /1 row\(s\) repeated/.test(p)));
});

test('more rows than the reported total is not complete', async () => {
    const res = await readNumberedPages({ name: 't', pageSize: 3, maxPages: 10, readPage: async () => ({ list: [{ id: 1 }, { id: 2 }, { id: 3 }], total: 2 }) });
    assert.equal(res.complete, false);
    assert.match(res.problems.join(), /more than the reported 2/);
});

test('the page cap is not complete, and says so', async () => {
    const res = await readNumberedPages({ name: 't', pageSize: 1, maxPages: 2, readPage: async (n) => ({ list: [{ id: n }], total: 9 }) });
    assert.equal(res.stop, 'page-cap');
    assert.equal(res.complete, false);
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
