import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productDelete from '../src/commands/fxg/product-delete.mjs';
import * as productRecover from '../src/commands/fxg/product-delete-recover.mjs';
import * as productPurge from '../src/commands/fxg/product-delete-purge.mjs';
import * as productStatus from '../src/commands/fxg/product-status.mjs';
import { deleteFields, deleteRequest } from '../src/commands/fxg/product-delete.mjs';
import { recycleBinRequest } from '../src/commands/fxg/product-shelf-common.mjs';
import { SITES } from '../src/sites.mjs';
import {
    SHOP, answered, identityAnswer, makePlatform, runCli,
} from './fxg-shelf-helpers.mjs';
import { BIN, IDS, STOCK, agree, binAnswer, defineShelfMatrix, okRows, stockAnswer } from './fxg-shelf-matrix.mjs';

// fxg product-delete (registration-ready; the request and the recycle-bin read-back are grade B, never seen on the wire): the whole matrix of
// test/write-reference.test.mjs (test/fxg-shelf-matrix.mjs), then what is specific to a DELETE that goes to the recycle bin — the literal request, the
// recycle-bin listing request the read-back depends on, the states, what the read-back can and cannot show, and that it is not a purge and not an off-shelf.
// The answers of the fake platform use only shapes the page's code reads. Every id, name and number is made up.

const { A, B, C, D, GONE } = IDS;
const COMMANDS = { fxg: { 'product-delete': productDelete, 'product-recover': productRecover, 'product-purge': productPurge, 'product-status': productStatus } };
const WRITE = 'POST /product/tproduct/batchDelete';
const NOW = 1790000000000;
const OPERATION_ID = /^batch_delete_1790000000000_[0-9a-f]{12}-[0-9a-f]{6}-[0-9a-f]{12}$/;

const initial = () => new Map([
    [A, { status: 0, check_status: 3, name: '测试商品甲' }],
    [B, { status: 1, check_status: 7, name: '测试商品乙' }],
    [C, { status: 2, check_status: 3, name: '测试商品丙' }],
    [D, { status: 0, check_status: 2, name: '测试商品丁' }],
]);

defineShelfMatrix({
    name: 'product-delete',
    mod: productDelete,
    commands: COMMANDS,
    writePath: '/product/tproduct/batchDelete',
    products: initial,
    apply: (state, id) => { state.products.get(id).status = 2; },
    isApplied: (state, id) => state.products.get(id).status === 2,
    okAnswer: okRows,
    listRequired: true,
    hasNoop: true,
    noopText: 'in-recycle-bin',
    hasBlocked: true,
    blockedDetail: /blocked \(the page labels this state 未知 \(status 0, check_status 2\); only a product it labels 售卖中 or 已下架 is handled here\)/,
    staleFrom: 'offline',
    goodFrom: 'on-sale',
    drift: (state, id) => { state.products.get(id).status = 1; },
    driftDetail: /state changed after approval \(approved on-sale, now offline\)/,
    before: 'on-sale',
    after: 'in-recycle-bin',
    restore: null,
    reads: { before: [STOCK], beforeWrite: [], after: [BIN] },
    agreementTo: 'in-recycle-bin',
    agreementFrom: 'on-sale',
    badArgv: [
        ['--product-id', A, '--from', 'in-recycle-bin'],
        ['--agreement', agree([{ id: A, to: 'deleted' }])],
        ['--agreement', agree([{ id: A, to: 'offline' }])],
    ],
});

const fresh = (write = 'ok', extra = {}) => ({ products: initial(), write, writes: [], ...extra });

/** The platform of this file: identity, the stock list, the recycle-bin listing, the delete (failure mode `state.write`), and the recover for the round trip. */
function platform(state) {
    return makePlatform(({ url, body, headers }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/list') return binAnswer(url, state.products, { emptyIsError: state.binEmptyIsError });
        if (url.pathname === '/product/tproduct/batchDelete' || url.pathname === '/product/tproduct/batchRecover') {
            const pairs = [...new URLSearchParams(body)];
            const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
            state.writes.push({ path: url.pathname, ids, body, headers, fields: Object.fromEntries(pairs.filter(([k]) => k !== 'product_ids[]')), query: [...url.searchParams] });
            const recover = url.pathname.endsWith('batchRecover');
            for (const id of ids) {
                const p = state.products.get(id);
                if (!p || state.write === 'ignored') continue; // 'ignored': accepted and not applied
                if (state.prize?.has(id) && !recover) state.products.delete(id); // a prize product is deleted for good by the same request
                else p.status = recover ? 3 : 2;
            }
            return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}
const go = async (argv, state, { env, name = 'product-delete' } = {}) => {
    const p = platform(state);
    const r = await runCli(['fxg', name, ...argv], p, COMMANDS, { env, now: () => NOW });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);

test('request fidelity: the delete is, literally, the request the page code builds — form body, encoding, content type, query', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => x.method === 'POST' && new URL(x.url).pathname === '/product/tproduct/batchDelete');
    const url = new URL(sent.url);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/batchDelete?appid=1&_bid=ffa_goods');
    const operationId = state.writes[0].fields.operation_id;
    assert.match(operationId, OPERATION_ID);
    assert.equal(sent.body, `product_ids%5B%5D=${A}&product_ids%5B%5D=${B}&channel_type=10&operation_id=${operationId}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'request_extra', 'sync_sub_product', 'sync_type']) {
        assert.equal(url.searchParams.has(added), false, added);
        assert.equal(state.writes[0].fields[added], undefined, added);
    }
    const built = deleteRequest(SITES.fxg, [A, B], operationId);
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.deepEqual(deleteFields([A], 'x'), { product_ids: [A], channel_type: '10', operation_id: 'x', appid: 1, _bid: 'ffa_goods' });
});

test('the recycle-bin listing request the read-back depends on: the page\'s own list request for the 回收站 tab, asking for one product (product_id[]), literally', () => {
    const request = recycleBinRequest(SITES.fxg, A);
    const url = new URL(request.url);
    assert.equal(request.method, 'GET');
    assert.equal(request.body, null);
    assert.equal(`${url.origin}${url.pathname}`, 'https://fxg.jinritemai.com/product/tproduct/list');
    assert.deepEqual([...url.searchParams], [
        ['page', '0'], ['pageSize', '10'], ['draft_status', '0'], ['tab', 'deleted'], ['business_type', '4'], ['is_online', ''], ['not_for_sale_search_type', '1'],
        ['check_status', ''], ['status', '2'], ['order_field', 'audit_time'], ['sort', 'desc'], ['product_id[]', A], ['appid', '1'], ['_bid', 'ffa_goods'],
    ]);
    assert.equal(url.search.includes('product_id%5B%5D='), true, 'the page\'s GET encoder writes an array as key[]');
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(url.searchParams.has(added), false, added);
});

test('a delete moves the product to the recycle bin and NOTHING else: it leaves the stock list, the recycle bin holds it with status 2, it is not purged, not offline — and the result says how to get it back', async () => {
    const { r, p, state } = await go(['--product-id', A, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(state.products.get(A).status, 2);
    assert.equal(state.products.has(A), true, 'the product still exists: it is in the recycle bin');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'in-recycle-bin');
    assert.deepEqual(paths(p), [STOCK, WRITE, BIN]);
    const res = r.json();
    assert.equal(res.deletion.kind, 'move to the recycle bin (the platform\'s 删除)');
    assert.equal(res.deletion.permanent, null, 'whether it is permanent depends on the product (a prize product is deleted for good), and this command does not read that: not false');
    assert.match(res.deletion.wayBack, /^fxg product-recover \(to the draft box, not to the previous state\)/);
    assert.match(res.undo, /fxg product-recover moves the product to the draft box/);
    assert.match(res.platformFunction, /删除 \/ 批量删除 \(POST \/product\/tproduct\/batchDelete\): moves the product to the recycle bin/);
    assert.deepEqual(res.restore, [], 'no restore: the way back leads to a draft, not to the previous state');
    // the stock reader no longer finds it: absent from that list is not "deleted for good"
    const status = await go(['--product-id', A], state, { name: 'product-status' });
    assert.equal(status.r.json().found, 0);
});

test('a product that only the recycle bin holds is NO_CHANGE_NEEDED (the stock list is asked first, then the bin); a bin row in a state this command does not handle is blocked; a product nothing holds is never sent', async () => {
    const { r, p, state } = await go(['--product-id', C], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, C).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, C).currentValue, 'in-recycle-bin');
    assert.deepEqual(paths(p), [STOCK, BIN]);
    assert.deepEqual(state.writes, []);
    const odd = fresh();
    odd.products.set(C, { status: -2, check_status: 3, name: '测试商品丙' });
    // the fake bin lists only status 2, so a status -2 row is not listed: never sent
    const none = await go(['--product-id', C, '--execute'], odd);
    assert.equal(item(none.r, C).outcome, 'FAILED');
    assert.equal(item(none.r, C).unlocated, true);
    assert.match(item(none.r, C).detail, /neither the stock list nor the recycle bin holds this product/);
    // a bin row whose status is not 2 (a listing that shows something else) is a note, and blocked
    const odd2platform = makePlatform(({ url, body }) => {
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, new Map());
        return answered(url.href, { st: 0, code: 0, msg: 'success', data: [{ product_id: C, status: 1, check_status: 3 }], total: 1 });
    });
    const odd2 = await runCli(['fxg', 'product-delete', '--product-id', C, '--execute'], odd2platform, COMMANDS);
    assert.equal(item(odd2, C).outcome, 'FAILED');
    assert.equal(item(odd2, C).blocked, true);
    assert.match(item(odd2, C).detail, /the recycle-bin listing shows this product in a state this command does not handle: \(recycle-bin list row with status 1 下线\)/);
    assert.equal(odd2platform.requests.some((x) => x.method === 'POST' && x.url.includes('batchDelete')), false);
});

test('a stock-list row whose status is the page\'s 删除 (2) is a product in the recycle bin already: NO_CHANGE_NEEDED without asking the bin, nothing sent', async () => {
    const state = fresh();
    const p = makePlatform(({ url, body }) => {
        if (url.pathname === '/stock/manage/list') {
            const rows = JSON.parse(body).product_id_name_list.map((id) => ({
                product_id: id, product_name: '测试商品', status: 2, check_status: 3, draft_status: 0, stock_type: 0, total_stock_num: 1, spot_stock_num: 1, future_stock_num: 0,
                total_occupied_stock_num: 0, total_unoccupied_stock_num: 1, is_alarming: false, forbid_edit: false, skus: [],
            }));
            return answered(url.href, { code: 0, msg: 'success', data: rows, total: rows.length, page: 1, size: 10 });
        }
        state.writes.push(body);
        return answered(url.href, { code: 0, msg: 'success', data: [] });
    });
    const r = await runCli(['fxg', 'product-delete', '--product-id', A, '--execute'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r).currentValue, 'in-recycle-bin');
    assert.deepEqual(state.writes, []);
    assert.deepEqual(p.requests.map((x) => new URL(x.url).pathname), ['/stock/manage/list']);
    assert.equal(p.closed, p.made);
});

test('the read-back cannot show a product in the recycle bin: neither list holds it (a prize product is deleted for good by this request) — ACCEPTED_UNVERIFIED with the platform-independent reason, never a success', async () => {
    const state = fresh('ok', { prize: new Set([A]) });
    const { r } = await go(['--product-id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read reported no value for the field this write changed/);
    assert.equal(item(r).observedValue, null);
    assert.equal(state.products.has(A), false);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('the recycle-bin listing errors for "nothing found" (an answer nobody has seen): the read-back fails, the target stays ACCEPTED_UNVERIFIED and says the verification read failed — never VERIFIED', async () => {
    const { r } = await go(['--product-id', A, '--execute'], fresh('ignored', { binEmptyIsError: true }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*商品查询失败/);
    assert.equal(r.json().platformWrites, 1);
});

test('the bin listing ignores the product filter (rows of other products): SCHEMA_MISMATCH on the read-back, the target is not called verified, and the pre-read never sends a delete on a listing it cannot trust', async () => {
    const state = fresh();
    const p = makePlatform(({ url, body }) => {
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/list') return answered(url.href, { st: 0, code: 0, msg: 'success', data: [{ product_id: D, status: 2, check_status: 3 }], total: 1 });
        state.products.get(A).status = 2;
        return answered(url.href, { code: 0, msg: 'success', data: okRows([A]) });
    });
    const r = await runCli(['fxg', 'product-delete', '--product-id', A, '--execute'], p, COMMANDS);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*SCHEMA_MISMATCH.*the product_id filter may not have been honoured/);
    assert.equal(p.closed, p.made);
});

test('the round trip the platform offers: delete puts the product in the recycle bin, recover takes it out to the draft box — and neither brings back the previous shelf state', async () => {
    const state = fresh();
    const del = await go(['--product-id', A, '--from', 'on-sale', '--execute'], state);
    assert.equal(del.r.code, 0, del.r.err);
    const rec = await go(['--product-id', A, '--from', 'in-recycle-bin', '--execute'], state, { name: 'product-recover' });
    assert.equal(rec.r.code, 0, rec.r.err);
    assert.equal(state.products.get(A).status, 3, 'a draft afterwards: neither list this tool reads holds it');
    assert.equal(item(rec.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(rec.r).observedValue, 'not-in-recycle-bin');
    const status = await go(['--product-id', A], state, { name: 'product-status' });
    assert.equal(status.r.json().found, 0);
    assert.deepEqual(state.writes.map((w) => w.path.split('/').at(-1)), ['batchDelete', 'batchRecover']);
});

test('a prize product (奖品) is deleted for good by this same request, and the page\'s own words say so: the result never claims a recycle-bin outcome it cannot know — permanent is unknown (null), the warning is in every preview row, the note, the read-back limit and the undo text', async () => {
    const prev = await go(['--product-id', `${A},${B}`], fresh());
    assert.equal(prev.r.code, 0, prev.r.err);
    const res = prev.r.json();
    assert.equal(res.deletion.permanent, null);
    assert.notEqual(res.deletion.permanent, false);
    assert.match(res.deletion.permanentNote, /false for an ordinary product/);
    assert.match(res.deletion.permanentNote, /true for a prize product \(奖品\), which the platform's own confirm says this same request deletes for good/);
    assert.match(res.deletion.permanentNote, /this command does not read is_prize, so it cannot tell which the product is/);
    assert.match(res.deletion.wayBack, /a prize product deleted for good has none/);
    for (const id of [A, B]) {
        assert.equal(item(prev.r, id).outcome, 'PREVIEW');
        assert.match(item(prev.r, id).detail, /a prize product \(奖品\) is deleted for good by this request and cannot be recovered; this command does not read is_prize, so it cannot tell whether this product is one/, id);
    }
    assert.match(res.note, /nothing was written; add --execute to write\./, 'the base\'s note is kept');
    assert.match(res.note, /A prize product \(奖品\) is deleted for good by this request \(the page\'s confirm: 「奖品将彻底删除」\)/);
    assert.match(res.readBackLimit, /neither the recycle bin nor the stock list holds/);
    assert.match(res.readBackLimit, /what a prize product deleted for good looks like/);
    assert.match(res.undo, /a prize product \(奖品\) is deleted for good by this request and has no way back/);
    // a target that is blocked or needs no change keeps its own detail: the caveat does not replace what the base says about it
    const other = await go(['--product-id', `${C},${D}`], fresh());
    assert.equal(item(other.r, C).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(other.r, C).detail, 'already at the requested value');
    assert.match(item(other.r, D).detail, /blocked \(the page labels this state 未知/);
    assert.doesNotMatch(item(other.r, D).detail, /prize/);
    // a run for a product the platform deletes for good: nothing in either list afterwards — ACCEPTED_UNVERIFIED, never a success, and the run explains what that can be
    const run = await go(['--product-id', A, '--execute'], fresh('ok', { prize: new Set([A]) }));
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(run.r.json().deletion.permanent, null, 'the run does not claim the product went to the recycle bin either');
    assert.match(run.r.json().readBackLimit, /what a prize product deleted for good looks like/);
    assert.match(run.r.json().note, /A prize product \(奖品\) is deleted for good by this request/);
    assert.equal(run.state.products.has(A), false);
});

test('a read command\'s usage error (product-status here) is worded for a read: too many ids say "this command takes at most 20 at a time", never "this write"', async () => {
    const ids = Array.from({ length: 21 }, (_, i) => `30000000000000009${String(i).padStart(2, '0')}`).join(',');
    const p = platform(fresh());
    const r = await runCli(['fxg', 'product-status', '--product-id', ids], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--product-id names 21 ids; this command takes at most 20 at a time/);
    assert.doesNotMatch(r.err, /this write/);
    assert.equal(p.made, 0);
});

test('help: says what it is, that it is the recycle bin and not an off-shelf or a purge, the page\'s own warnings, the way back, the availability, and the outcome words', () => {
    const first = productDelete.help.split('\n')[0];
    assert.match(first, /^dy fxg product-delete — .* \(WRITE: a preview unless --execute\)$/);
    const text = productDelete.help.replace(/\s+/g, ' ');
    for (const word of [
        'POST /product/tproduct/batchDelete', 'the page\'s confirm: 商品将迁移至「回收站」列表中', 'not an off-shelf', 'not the permanent deletion', 'A prize product (奖品) is deleted for good', 'takes that plan offline',
        'NOT restorable by this tool', 'this command does not read is_prize, so it cannot tell whether a product is one', 'fxg product-recover', '草稿箱', 'Availability: registered and previewable', 'page transport is the way this write was designed for', 'VERIFIED_SUCCESS',
        'STATE_CONFLICT', '--execute', '--agreement',
    ]) assert.ok(text.includes(word), word);
});
