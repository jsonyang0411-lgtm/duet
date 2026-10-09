import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIST_OUTPUT, openNdjson } from '../src/list-output.mjs';
import { readNumberedPages } from '../src/paging.mjs';
import { listOptions, readList } from '../src/read.mjs';
import { readHasMorePages } from '../src/commands/buyin/authors-common.mjs';
import { readFavorites } from '../src/commands/buyin/peer-favorites-common.mjs';
import { jsonSafe } from '../src/write-plan.mjs';
import { peer, rowOf } from './buyin-peer-favorites-fake.mjs';

// The two readers under the output: readNumberedPages hands each accepted page to `onPage`, and readList with a stream returns what it returns without one while the stream writes the
// rows. Offline, no command. Every row is made up.

const row = (n) => ({ id: String(n), n });
const pages = (...sizes) => {
    let next = 1;
    return sizes.map((size) => Array.from({ length: size }, () => row(next++)));
};

// ---- readNumberedPages: onPage ------------------------------------------------------------------------------------------------------

test('onPage is called once for each accepted page, in page order, with the page number and the rows as the reader returned them — an empty page too — and the read is what it was', async () => {
    const data = pages(3, 3, 1);
    const seen = [];
    const withHook = await readNumberedPages({
        name: 't', pageSize: 3, maxPages: 9, readPage: async (n) => ({ list: data[n - 1] ?? [], total: 7 }), onPage: ({ pageNumber, list }) => { seen.push([pageNumber, list]); },
    });
    assert.deepEqual(seen.map(([n, list]) => [n, list.length]), [[1, 3], [2, 3], [3, 1]]);
    assert.strictEqual(seen[0][1], data[0], 'the rows the reader returned, not a copy');
    const without = await readNumberedPages({ name: 't', pageSize: 3, maxPages: 9, readPage: async (n) => ({ list: data[n - 1] ?? [], total: 7 }) });
    assert.deepEqual(withHook, without);
    const empty = [];
    await readNumberedPages({ name: 't', pageSize: 3, maxPages: 9, readPage: async () => ({ list: [], total: 0 }), onPage: ({ pageNumber, list }) => { empty.push([pageNumber, list.length]); } });
    assert.deepEqual(empty, [[1, 0]]);
    const zero = [];
    await readNumberedPages({ name: 't', pageSize: 3, maxPages: 2, firstPage: 0, readPage: async (n) => ({ list: data[n] ?? [], total: 7 }), onPage: ({ pageNumber }) => { zero.push(pageNumber); } });
    assert.deepEqual(zero, [0, 1]);
});

test('a page the pager refuses is not handed on: a page with no list, a page that opens with the first row of an earlier page', async () => {
    const seen = [];
    await assert.rejects(
        readNumberedPages({ name: 't', pageSize: 2, maxPages: 5, readPage: async () => ({ list: null, total: 4 }), onPage: ({ pageNumber }) => seen.push(pageNumber) }),
        /SCHEMA_MISMATCH.*page 1 has no row list/,
    );
    assert.deepEqual(seen, []);
    const same = [row(1), row(2)];
    await assert.rejects(
        readNumberedPages({ name: 't', pageSize: 2, maxPages: 5, readPage: async () => ({ list: same, total: 9 }), onPage: ({ pageNumber }) => seen.push(pageNumber) }),
        /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/,
    );
    assert.deepEqual(seen, [1], 'page 1 was accepted and handed on; page 2 was refused and was not');
});

test('what onPage throws ends the read at once (no further request), and a hook that is async is waited for before the next page is asked', async () => {
    let asked = 0;
    const data = pages(2, 2, 2);
    await assert.rejects(
        readNumberedPages({
            name: 't', pageSize: 2, maxPages: 5, readPage: async (n) => { asked += 1; return { list: data[n - 1] ?? [], total: 6 }; },
            onPage: ({ pageNumber }) => { if (pageNumber === 2) throw new Error('stop here'); },
        }),
        /stop here/,
    );
    assert.equal(asked, 2);
    const log = [];
    await readNumberedPages({
        name: 't', pageSize: 2, maxPages: 5, readPage: async (n) => { log.push(`ask ${n}`); return { list: data[n - 1] ?? [], total: 6 }; },
        onPage: async ({ pageNumber }) => { await new Promise((r) => setTimeout(r, 5)); log.push(`done ${pageNumber}`); },
    });
    assert.deepEqual(log, ['ask 1', 'done 1', 'ask 2', 'done 2', 'ask 3', 'done 3']);
});

// ---- readList with a stream -----------------------------------------------------------------------------------------------------

function sink() {
    const out = [];
    const io = { stdout: { write: (text, callback) => { out.push(text); if (callback) setImmediate(callback, null); return true; } }, stderr: { write: () => true } };
    const output = openNdjson({ io, fields: null, safe: jsonSafe });
    return { output, lines: () => out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

const SCENARIOS = {
    'a total and three pages': () => ({ pageSize: 3, maxPages: 9, readPage: async (n, size) => ({ list: pages(3, 3, 1)[n - 1] ?? [], total: 7 }), rowKey: (r) => r.id }),
    'no total, a short last page': () => ({ pageSize: 3, maxPages: 9, readPage: async (n) => ({ list: pages(3, 2)[n - 1] ?? [], total: null }), rowKey: (r) => r.id }),
    'an id on two pages': () => ({ pageSize: 2, maxPages: 9, readPage: async (n) => ({ list: [[row(1), row(2)], [row(2), row(3)]][n - 1] ?? [], total: 4 }), rowKey: (r) => r.id }),
    'more rows than the total': () => ({ pageSize: 2, maxPages: 9, readPage: async () => ({ list: [row(1), row(2)], total: 1 }), rowKey: (r) => r.id }),
    'a limit inside the second page': () => ({ pageSize: 3, limit: 4, maxPages: 2, readPage: async (n) => ({ list: pages(3, 3, 3)[n - 1] ?? [], total: 9 }), rowKey: (r) => r.id }),
    'the page cap before the end': () => ({ pageSize: 3, maxPages: 2, readPage: async (n) => ({ list: pages(3, 3, 3)[n - 1] ?? [], total: 9 }) }),
    'a projection': () => ({ pageSize: 3, maxPages: 9, readPage: async (n) => ({ list: pages(3, 3, 1)[n - 1] ?? [], total: 7 }), project: (r, index) => ({ at: index, double: r.n * 2 }) }),
    'nothing at all': () => ({ pageSize: 3, maxPages: 9, readPage: async () => ({ list: [], total: 0 }), rowKey: (r) => r.id }),
    'pages from 0': () => ({ pageSize: 2, maxPages: 9, firstPage: 0, readPage: async (n) => ({ list: pages(2, 2, 1)[n] ?? [], total: 5 }), rowKey: (r) => r.id }),
};

test('readList with a stream returns what it returns without one — total, returned, complete, pages, duplicates, the total exceeded, the rows — and the stream wrote those rows', async () => {
    for (const [label, make] of Object.entries(SCENARIOS)) {
        const plain = await readList({ name: label, ...make() });
        const t = sink();
        const streamed = await readList({ name: label, ...make(), [LIST_OUTPUT]: t.output });
        assert.deepEqual(streamed, plain, label);
        assert.deepEqual(t.lines(), plain.rows, `${label}: the lines are the rows`);
    }
});

test('a projection is called once for each returned row — with the row and its place, as Array.map would — whether or not a stream is there; a row past the limit is never projected', async () => {
    for (const streamed of [false, true]) {
        const calls = [];
        const t = sink();
        const result = await readList({
            name: 'projection', pageSize: 3, limit: 4, maxPages: 2, readPage: async (n) => ({ list: pages(3, 3, 3)[n - 1] ?? [], total: 9 }),
            project: (r, index) => { calls.push([r.n, index]); return { n: r.n }; },
            ...(streamed ? { [LIST_OUTPUT]: t.output } : {}),
        });
        assert.deepEqual(calls, [[1, 0], [2, 1], [3, 2], [4, 3]], `streamed ${streamed}`);
        assert.deepEqual(result.rows, [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }]);
    }
});

test('the rows are written while the read goes on: the stream has page 1 before page 2 is asked for, and an error on page 2 leaves page 1 written', async () => {
    const t = sink();
    const log = [];
    await assert.rejects(
        readList({
            name: 'list', pageSize: 2, maxPages: 5, [LIST_OUTPUT]: t.output,
            readPage: async (n) => {
                log.push(`ask ${n} (${t.lines().length} lines written)`);
                if (n === 2) throw new Error('page 2 failed');
                return { list: pages(2, 2)[n - 1], total: 4 };
            },
        }),
        /page 2 failed/,
    );
    assert.deepEqual(log, ['ask 1 (0 lines written)', 'ask 2 (2 lines written)']);
    assert.equal(t.output.rowsWritten, 2);
});

const HAS_MORE = {
    'three pages, the last says there is no more': () => ({ pageSize: 2, limit: null, maxPages: 9, readPage: async (n) => ({ list: pages(2, 2, 1)[n - 1] ?? [], hasMore: n < 3, total: null }), rowKey: (r) => r.id }),
    'a limit inside the second page': () => ({ pageSize: 2, limit: 3, maxPages: 9, readPage: async (n) => ({ list: pages(2, 2, 2)[n - 1] ?? [], hasMore: true, total: 6 }), rowKey: (r) => r.id }),
    'the page cap before the end': () => ({ pageSize: 2, limit: null, maxPages: 2, readPage: async (n) => ({ list: pages(2, 2, 2)[n - 1] ?? [], hasMore: true, total: null }), rowKey: (r) => r.id }),
    'an id on two pages': () => ({ pageSize: 2, limit: null, maxPages: 9, readPage: async (n) => ({ list: [[row(1), row(2)], [row(3), row(2)]][n - 1] ?? [], hasMore: n < 2, total: null }), rowKey: (r) => r.id }),
    'an empty page although there is more': () => ({ pageSize: 2, limit: null, maxPages: 9, readPage: async (n) => ({ list: [[row(1), row(2)], []][n - 1] ?? [], hasMore: true, total: null }), rowKey: (r) => r.id }),
    'a projection': () => ({ pageSize: 2, limit: 4, maxPages: 9, readPage: async (n) => ({ list: pages(2, 2, 2)[n - 1] ?? [], hasMore: n < 3, total: null }), rowKey: (r) => r.id, project: (r, index) => ({ at: index, id: r.id }) }),
};

test('readHasMorePages (the has_more reader of the 百应 lists) with a stream returns what it returns without one, and the stream wrote those rows', async () => {
    for (const [label, make] of Object.entries(HAS_MORE)) {
        const plain = await readHasMorePages({ name: label, ...make() });
        const t = sink();
        const streamed = await readHasMorePages({ name: label, ...make(), [LIST_OUTPUT]: t.output });
        assert.deepEqual(streamed, plain, label);
        assert.deepEqual(t.lines(), plain.rows, `${label}: the lines are the rows`);
    }
});

test('readHasMorePages with a stream calls the projection once for each returned row, as without one', async () => {
    for (const streamed of [false, true]) {
        const calls = [];
        const t = sink();
        const result = await readHasMorePages({
            name: 'projection', pageSize: 2, limit: 3, maxPages: 9, readPage: async (n) => ({ list: pages(2, 2, 2)[n - 1] ?? [], hasMore: true, total: null }), rowKey: (r) => r.id,
            project: (r, index) => { calls.push([r.n, index]); return { n: r.n }; }, ...(streamed ? { [LIST_OUTPUT]: t.output } : {}),
        });
        assert.deepEqual(calls, [[1, 0], [2, 1], [3, 2]], `streamed ${streamed}`);
        assert.deepEqual(result.rows, [{ n: 1 }, { n: 2 }, { n: 3 }]);
    }
});

test('readFavorites (peer-favorites\' reader) hands the stream to the has_more reader: its pages are written as they arrive and the result is the one without a stream', async () => {
    const shops = Array.from({ length: 5 }, (_, i) => peer(i + 1));
    const make = (log) => ({
        async request(req) {
            const url = new URL(req.url);
            const page = Number(url.searchParams.get('page_no'));
            const size = Number(url.searchParams.get('page_size'));
            log?.(page);
            const from = (page - 1) * size;
            const data = { shop_list: shops.slice(from, from + size).map((s) => rowOf(s)), total_count: shops.length, has_more: from + size < shops.length, log_id: `data-log-${page}` };
            return { sent: true, status: 200, text: JSON.stringify({ st: 0, code: 0, msg: '', log_id: `log-${page}`, data }), responseURL: req.url, signing: {} };
        },
    });
    const plain = await readFavorites(make(), { pageSize: 2, maxPages: 5 });
    const t = sink();
    const asked = [];
    const streamed = await readFavorites(make((page) => asked.push([page, t.lines().length])), { pageSize: 2, maxPages: 5, [LIST_OUTPUT]: t.output });
    assert.deepEqual(streamed, plain);
    assert.equal(plain.rows.length, 5);
    assert.deepEqual(asked, [[1, 0], [2, 2], [3, 4]], 'the rows of a page were out before the next page was asked for');
    assert.deepEqual(t.lines(), plain.rows);
});

test('readHasMorePages: a page that opens with the first row of an earlier page is refused before its rows are written', async () => {
    const t = sink();
    await assert.rejects(
        readHasMorePages({ name: 'list', pageSize: 2, limit: null, maxPages: 5, [LIST_OUTPUT]: t.output, readPage: async () => ({ list: [row(1), row(2)], hasMore: true, total: null }), rowKey: (r) => r.id }),
        /SCHEMA_MISMATCH.*page 2 opens with the same first row as page 1/,
    );
    assert.equal(t.lines().length, 2, 'only page 1');
});

test('listOptions hands the stream on under a symbol key — not in the keys, not in JSON — and only when there is one; copies of the options keep it', () => {
    const plain = listOptions({}, { defaultPageSize: 10, maxPageSize: 50 });
    assert.deepEqual(plain, { pageSize: 10, limit: null, maxPages: 50 });
    assert.deepEqual(Object.getOwnPropertySymbols(plain), []);
    const t = sink();
    const opts = { limit: '7', [LIST_OUTPUT]: t.output };
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    assert.strictEqual(paging[LIST_OUTPUT], t.output);
    assert.deepEqual(Object.keys(paging), ['pageSize', 'limit', 'maxPages']);
    assert.equal(JSON.stringify(paging), '{"pageSize":10,"limit":7,"maxPages":1}');
    assert.deepEqual(paging, { pageSize: 10, limit: 7, maxPages: 1, [LIST_OUTPUT]: t.output });
    assert.strictEqual({ ...paging }[LIST_OUTPUT], t.output, 'spread into readList as the commands do');
    assert.strictEqual(listOptions({ ...opts, 'max-pages': '3' }, { defaultPageSize: 10, maxPageSize: 50 })[LIST_OUTPUT], t.output, 'a command that copies its options before it asks keeps it');
});

// ---- the pace of the reader of stdout -------------------------------------------------------------------------------------------

/** A stdout that keeps the callbacks of what it is written until the test lets them go: a pipe whose reader has not read. */
function slowSink() {
    const held = [];
    const io = { stdout: { write: (text, callback) => { held.push(callback); return true; } }, stderr: { write: () => true } };
    return { output: openNdjson({ io, fields: null, safe: jsonSafe }), held };
}
const turns = async (n) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

for (const [label, read] of [
    ['readList', (output, asked) => readList({ name: 'list', pageSize: 2, maxPages: 9, [LIST_OUTPUT]: output, rowKey: (r) => r.id, readPage: async (n) => { asked.push(n); return { list: pages(2, 2, 2)[n - 1] ?? [], total: 6 }; } })],
    ['readHasMorePages', (output, asked) => readHasMorePages({ name: 'list', pageSize: 2, limit: null, maxPages: 9, [LIST_OUTPUT]: output, rowKey: (r) => r.id, readPage: async (n) => { asked.push(n); return { list: pages(2, 2, 2)[n - 1] ?? [], hasMore: n < 3, total: null }; } })],
]) {
    test(`${label} with a stream: the next page is asked for when the lines of the page before it have left — and the read stops at the page the pipe refuses`, async () => {
        const sink = slowSink();
        const asked = [];
        const running = read(sink.output, asked);
        const outcome = running.then(() => 'done', (error) => error);
        await turns(10);
        assert.deepEqual(asked, [1], 'page 1 is in and its lines are on their way: nothing more is asked for');
        sink.held.shift()(null);
        await turns(10);
        assert.deepEqual(asked, [1, 2], 'they left: page 2');
        sink.held.shift()(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })); // the pipe refuses the lines of page 2
        const error = await outcome;
        assert.equal(error.code, 'OUTPUT_CLOSED');
        assert.match(error.message, /\(EPIPE\); the read stopped after 2 rows/);
        assert.deepEqual(asked, [1, 2], 'page 3 was not asked for');
    });
}
