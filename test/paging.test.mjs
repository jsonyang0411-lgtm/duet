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
