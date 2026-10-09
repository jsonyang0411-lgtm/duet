import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { readList, rowsField, totalField } from '../src/read.mjs';
import { readNumberedPages } from '../src/paging.mjs';
import { orderRow } from '../src/commands/fxg/orders.mjs';

// Answer contracts: a success code with the list missing or turned into an object is a changed answer
// (SCHEMA_MISMATCH, exit 1), never "the account has no data". All values here are made up.

function fake(answer) {
    return () => ({
        async request() { return { sent: true, status: 200, text: JSON.stringify(answer), responseURL: 'https://x/', signing: {} }; },
        async evaluate() { return { aavid: '777' }; },
        close() {},
    });
}

async function run(argv, answer) {
    const out = [];
    const err = [];
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake(answer) });
    return { code, err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const qcData = (data) => ({ status_code: 0, message: 'success', data });
const qcEmpty = { adInfos: [], adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 10 } };

const CASES = [
    {
        name: 'fxg products', argv: ['fxg', 'products'],
        ok: null, // an empty 商品列表 has not been seen live
        missing: { st: 0, code: 0, msg: '', total: 0 },
        object: { st: 0, code: 0, msg: '', total: 0, data: {} },
    },
    {
        name: 'fxg orders', argv: ['fxg', 'orders'],
        ok: { st: 0, code: 0, msg: '', data: [], total: 0, page: 0, size: 0 },
        missing: { st: 0, code: 0, msg: '', total: 0 },
        object: { st: 0, code: 0, msg: '', total: 0, data: { list: [] } },
    },
    {
        name: 'buyin promotions', argv: ['buyin', 'promotions'],
        ok: { st: 0, code: 0, msg: 'success', data: [], total: 0 },
        missing: { st: 0, code: 0, msg: 'success', total: 0 },
        object: { st: 0, code: 0, msg: 'success', total: 0, data: {} },
    },
    {
        name: 'qianchuan uni-campaigns', argv: ['qianchuan', 'uni-campaigns', '--view', 'shop', '--bid', 'custom'],
        ok: qcData({ ...qcEmpty, pagination: { page: 1, pageSize: 10, totalNum: '0' } }),
        missing: qcData({ ...qcEmpty, adInfos: undefined, pagination: { page: 1, pageSize: 10, totalNum: '0' } }),
        object: qcData({ ...qcEmpty, adInfos: {}, pagination: { page: 1, pageSize: 10, totalNum: '0' } }),
    },
    {
        name: 'fxg stock', argv: ['fxg', 'stock'],
        ok: { code: 0, msg: 'success', data: [], total: 0, page: 1, size: 0 },
        missing: { code: 0, msg: 'success', total: 0 },
        object: { code: 0, msg: 'success', total: 0, data: {} },
    },
    {
        name: 'qianchuan audience-packages', argv: ['qianchuan', 'audience-packages'],
        ok: qcData({ audiencePackageInfos: [], pagination: { page: 1, pageSize: 10, totalNum: '0', totalPage: 0 }, upperLimit: '1' }),
        missing: qcData({ pagination: { page: 1, pageSize: 10, totalNum: '0', totalPage: 0 } }),
        object: qcData({ audiencePackageInfos: {}, pagination: { page: 1, pageSize: 10, totalNum: '0', totalPage: 0 } }),
    },
    {
        name: 'qianchuan materials', argv: ['qianchuan', 'materials', '--type', 'image'],
        ok: qcData({ personalPictures: [], total: '0', hasMore: false, isHitWhiteList: false }),
        missing: qcData({ total: '0', hasMore: false }),
        object: qcData({ personalPictures: {}, total: '0', hasMore: false }),
    },
    {
        name: 'qianchuan campaigns', argv: ['qianchuan', 'campaigns'],
        ok: qcData(qcEmpty),
        missing: qcData({ ...qcEmpty, adInfos: undefined }),
        object: qcData({ ...qcEmpty, adInfos: { list: [] } }),
    },
];

for (const c of CASES) {
    test(`${c.name}: a success code without its list is SCHEMA_MISMATCH, not an empty result`, async () => {
        for (const bad of [c.missing, c.object, { ...c.missing, data: null }]) {
            const r = await run(c.argv, bad);
            assert.equal(r.code, 1, `${JSON.stringify(bad)} → ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
        }
        if (c.ok) {
            const r = await run(c.argv, c.ok);
            assert.equal(r.code, 0, r.err);
            const res = r.json();
            const listing = res.listings ? res.listings[0] : res;
            assert.deepEqual(listing.rows, []);
            assert.equal(listing.complete, true);
        }
    });
}

test('fxg and buyin: a total that is missing or not a count is SCHEMA_MISMATCH', async () => {
    for (const argv of [['fxg', 'products'], ['fxg', 'orders'], ['buyin', 'promotions']]) {
        for (const total of [undefined, null, 'many', -1]) {
            const r = await run(argv, { st: 0, code: 0, msg: '', data: [], total });
            assert.equal(r.code, 1, `${argv.join(' ')} total=${total}`);
            assert.match(r.err, /SCHEMA_MISMATCH.*"total"/);
        }
    }
});

test('rows must carry their id', async () => {
    const r = await run(['fxg', 'products'], { st: 0, code: 0, msg: '', data: [{ name: 'no id' }], total: 1 });
    assert.equal(r.code, 1);
    assert.match(r.err, /row 0 of "data" has no product_id/);
    const o = await run(['fxg', 'orders'], { st: 0, code: 0, msg: '', data: [{ order_id: '', shop_order_id: '' }], total: 1 });
    assert.match(o.err, /has no shop_order_id or order_id/);
    const q = await run(['qianchuan', 'campaigns'], qcData({ ...qcEmpty, adInfos: [{ name: 'x' }] }));
    assert.match(q.err, /row 0 of "adInfos" has no id/);
});

test('千川: a missing pagination or goods map is SCHEMA_MISMATCH; the 全域 flat answer must carry totalNum', async () => {
    for (const data of [{ ...qcEmpty, pagination: undefined }, { ...qcEmpty, adGoodsMap: null }]) {
        const r = await run(['qianchuan', 'campaigns'], qcData(data));
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH/);
    }
    const r = await run(['qianchuan', 'uni-campaigns', '--view', 'shop', '--bid', 'custom'], qcData(qcEmpty));
    assert.equal(r.code, 1);
    assert.match(r.err, /"totalNum" is missing/);
});

test('contract helpers', () => {
    assert.deepEqual(rowsField({ data: [] }, 'data', 'x'), []);
    assert.throws(() => rowsField({}, 'data', 'x'), /"data" is missing, not a list/);
    assert.throws(() => rowsField({ data: null }, 'data', 'x'), /"data" is null/);
    assert.throws(() => rowsField({ data: 'a' }, 'data', 'x'), /"data" is a string/);
    assert.equal(totalField({ total: '12' }, 'total', 'x'), 12);
    assert.equal(totalField({}, 'total', 'x', { required: false }), null);
    assert.throws(() => totalField({ total: 'x' }, 'total', 'x', { required: false }), /not a row count/);
});

test('a page reader answering no list is refused by the pager', async () => {
    await assert.rejects(
        readNumberedPages({ name: 't', pageSize: 2, maxPages: 3, readPage: async () => ({ list: null, total: 0 }) }),
        /SCHEMA_MISMATCH.*page 1 has no row list/,
    );
});

test('the same id on two pages means the listing shifted: listed, and the read is not complete', async () => {
    const pages = [[{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 3 }]];
    const res = await readList({ name: 't', pageSize: 2, maxPages: 5, readPage: async (n) => ({ list: pages[n - 1] ?? [], total: 4 }), rowKey: (r) => r.id });
    assert.deepEqual(res.duplicateIds, ['2']);
    assert.equal(res.complete, false);
    const clean = await readList({ name: 't', pageSize: 2, maxPages: 5, readPage: async (n) => ({ list: [[{ id: 1 }, { id: 2 }], [{ id: 3 }]][n - 1], total: 3 }), rowKey: (r) => r.id, project: (r) => r.id });
    assert.deepEqual(clean.rows, [1, 2, 3]);
    assert.equal(clean.complete, true);
    assert.equal(clean.duplicateIds, undefined);
});

test('more rows than the answer\'s own total is a contradiction: not complete, and the numbers are reported', async () => {
    const page = [{ id: 1 }, { id: 2 }];
    const over = await readList({ name: 't', pageSize: 2, maxPages: 5, readPage: async () => ({ list: page, total: 1 }), rowKey: (r) => r.id });
    assert.equal(over.complete, false);
    assert.deepEqual(over.totalExceeded, { reported: 1, returned: 2 });
    const exact = await readList({ name: 't', pageSize: 2, maxPages: 5, readPage: async () => ({ list: page, total: 2 }), rowKey: (r) => r.id });
    assert.equal(exact.complete, true);
    assert.equal(exact.totalExceeded, undefined);
    const none = await readList({ name: 't', pageSize: 2, maxPages: 5, readPage: async () => ({ list: [], total: 0 }) });
    assert.equal(none.complete, true, 'an empty listing that says total 0 is complete');
});

test('an order without an item list has unknown items, not none', () => {
    assert.equal(orderRow({ shop_order_id: '1' }).items, null);
    assert.deepEqual(orderRow({ shop_order_id: '1', product_item: [] }).items, []);
});

test('qianchuan materials: the read ends on hasMore, not on the reported total', async () => {
    const pages = [
        { personalVideos: [{ materialId: 'm1' }, { materialId: 'm2' }], total: '2', hasMore: true },
        { personalVideos: [{ materialId: 'm3' }], total: '2', hasMore: false },
    ];
    let n = 0;
    const make = () => ({
        async request(req) {
            assert.equal(new URL(req.url).searchParams.get('page'), String(n + 1));
            return { sent: true, status: 200, text: JSON.stringify(qcData(pages[n++])), responseURL: req.url, signing: {} };
        },
        async evaluate() { return { aavid: '777' }; },
        close() {},
    });
    const out = [];
    const code = await main(['qianchuan', 'materials', '--page-size', '2'], { stdout: { write: (x) => out.push(x) }, stderr: { write: () => {} }, env: {}, makeTransport: make });
    assert.equal(code, 0);
    const res = JSON.parse(out.join(''));
    assert.deepEqual(res.rows.map((r) => r.materialId), ['m1', 'm2', 'm3']);
    assert.equal(res.reportedTotal, 2);
    assert.equal(res.complete, true);
    const bad = await run(['qianchuan', 'materials'], qcData({ personalVideos: [], total: '0' }));
    assert.match(bad.err, /"hasMore" is not true\/false/);
});
