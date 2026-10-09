import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productDelete from '../src/commands/fxg/product-delete.mjs';
import * as productRecover from '../src/commands/fxg/product-delete-recover.mjs';
import * as productPurge from '../src/commands/fxg/product-delete-purge.mjs';
import * as productStatus from '../src/commands/fxg/product-status.mjs';
import { recoverFields, recoverRequest } from '../src/commands/fxg/product-delete-recover.mjs';
import { SITES } from '../src/sites.mjs';
import {
    SHOP, answered, identityAnswer, makePlatform, runCli,
} from './fxg-shelf-helpers.mjs';
import { BIN, IDS, agree, binAnswer, binRow, defineShelfMatrix, okRows, stockAnswer } from './fxg-shelf-matrix.mjs';

// fxg product-recover (registration-ready; the request and the recycle-bin reads are grade B, never seen on the wire): the whole matrix of
// test/write-reference.test.mjs (test/fxg-shelf-matrix.mjs), then what is specific to 恢复 — the literal request (product_ids only), that only a product of the recycle
// bin is sent, the platform's own operation list as a gate, and what the read-back can and cannot say (the draft box is not read). The answers of the fake platform use only
// shapes the page's code reads. Every id, name and number is made up.

const { A, B, D, GONE } = IDS;
const COMMANDS = { fxg: { 'product-recover': productRecover, 'product-delete': productDelete, 'product-purge': productPurge, 'product-status': productStatus } };
const WRITE = 'POST /product/tproduct/batchRecover';
const RECOVER_DISABLED = [{ name: '恢复', key: 'recover', status: 'disable', reason: '不允许恢复' }, { name: '删除', key: 'complete_delete', status: 'enable', reason: '' }];

const initial = () => new Map([
    [A, { status: 2, check_status: 3, name: '测试商品甲' }],
    [B, { status: 2, check_status: 7, name: '测试商品乙' }],
    [D, { status: 2, check_status: 3, name: '测试商品丁', operations: RECOVER_DISABLED }],
]);

defineShelfMatrix({
    name: 'product-recover',
    mod: productRecover,
    commands: COMMANDS,
    writePath: '/product/tproduct/batchRecover',
    products: initial,
    // a recovered product is a draft: no list this command reads (stock list, recycle bin) holds it
    apply: (state, id) => { state.products.get(id).status = 3; },
    isApplied: (state, id) => state.products.get(id).status === 3,
    okAnswer: okRows,
    listRequired: true,
    hasNoop: false,
    noopText: null,
    hasBlocked: true,
    blockedDetail: /blocked \(the platform's own operation list marks "recover" as disable for this product \(不允许恢复\)\)/,
    staleFrom: null,
    goodFrom: 'in-recycle-bin',
    drift: (state, id) => { state.products.get(id).status = 3; },
    driftDetail: /the target could not be re-read immediately before writing; nothing was sent/,
    before: 'in-recycle-bin',
    after: 'not-in-recycle-bin',
    restore: null,
    reads: { before: [BIN], beforeWrite: [], after: [BIN] },
    agreementTo: 'not-in-recycle-bin',
    agreementFrom: 'in-recycle-bin',
    badArgv: [
        ['--product-id', A, '--from', 'on-sale'],
        ['--product-id', A, '--from', 'not-in-recycle-bin'],
        ['--agreement', agree([{ id: A, to: 'in-recycle-bin' }])],
        ['--agreement', agree([{ id: A, to: 'deleted' }])],
    ],
});

const fresh = (write = 'ok', extra = {}) => ({ products: initial(), write, writes: [], ...extra });

/** The platform of this file: identity, both lists, the recover (failure mode `state.write`) and, for the chain, the delete. */
function platform(state) {
    return makePlatform(({ url, body, headers }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/list') return binAnswer(url, state.products, { emptyIsError: state.binEmptyIsError });
        if (url.pathname === '/product/tproduct/batchRecover' || url.pathname === '/product/tproduct/batchDelete') {
            const pairs = [...new URLSearchParams(body)];
            const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
            state.writes.push({ path: url.pathname, ids, body, headers, fields: Object.fromEntries(pairs.filter(([k]) => k !== 'product_ids[]')), query: [...url.searchParams] });
            for (const id of ids) {
                const p = state.products.get(id);
                if (!p || state.write === 'ignored') continue; // 'ignored': accepted and not applied
                p.status = url.pathname.endsWith('batchRecover') ? 3 : 2;
            }
            return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}
const go = async (argv, state, { env, name = 'product-recover' } = {}) => {
    const p = platform(state);
    const r = await runCli(['fxg', name, ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);

test('request fidelity: the recover is, literally, the request the page code builds — product_ids only (no channel type, no operation id), form encoding, content type, query', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => x.method === 'POST' && new URL(x.url).pathname === '/product/tproduct/batchRecover');
    const url = new URL(sent.url);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/batchRecover?appid=1&_bid=ffa_goods');
    assert.equal(sent.body, `product_ids%5B%5D=${A}&product_ids%5B%5D=${B}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    for (const added of ['channel_type', 'operation_id', '__token', '_lid', 'a_bogus', 'request_extra']) {
        assert.equal(state.writes[0].fields[added], undefined, added);
        assert.equal(url.searchParams.has(added), false, added);
    }
    assert.deepEqual(Object.keys(r.json().request.body), ['product_ids', 'appid', '_bid']);
    const built = recoverRequest(SITES.fxg, [A, B]);
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.deepEqual(recoverFields([A]), { product_ids: [A], appid: 1, _bid: 'ffa_goods' });
});

test('what the read-back can say: the recycle bin no longer holds the product — and NOTHING about the draft box, which is not read; the result says so', async () => {
    const { r, p } = await go(['--product-id', A, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'not-in-recycle-bin');
    assert.deepEqual(paths(p), [BIN, WRITE, BIN]);
    const res = r.json();
    assert.match(res.readBackLimit, /the draft box is not, so where the product went is the platform's word, not observed/);
    assert.deepEqual(res.deletion, { kind: 'take out of the recycle bin', permanent: false, wayBack: 'none by this tool' });
    assert.match(res.undo, /the product is a draft afterwards/);
    assert.deepEqual(res.restore, []);
    const text = productRecover.help.replace(/\s+/g, ' ');
    for (const word of ['草稿箱', 'the 草稿箱 is not read, so where the product went is the platform\'s word', 'Not restorable by this tool']) assert.ok(text.includes(word), word);
});

test('the undo text says only what is known: the product is a draft afterwards and this tool cannot put it back into the recycle bin — the platform\'s own draft delete is stated as unrecoverable, so it is no way back (never "the draft\'s own delete" as one)', async () => {
    const { r } = await go(['--product-id', A, '--execute'], fresh());
    const res = r.json();
    assert.match(res.undo, /the product is a draft afterwards/);
    assert.match(res.undo, /this tool has no way to put it back into the recycle bin/);
    assert.match(res.undo, /the platform's own draft delete is stated as unrecoverable \(「草稿删除后将无法恢复」\), so it is not a way back/);
    assert.doesNotMatch(res.undo, /the draft's own delete/);
});

test('the product is still in the recycle bin after the platform accepted the recover: ACCEPTED_UNVERIFIED with the previous value read again — never a success', async () => {
    const { r } = await go(['--product-id', A, '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, 'in-recycle-bin');
    assert.match(item(r).detail, /a later read still shows the previous value/);
});

test('only a product of the recycle bin is sent: one that no bin row holds is never sent; the platform\'s own operation list gates the rest, read as the page reads it (disable, hidden, or a list that is there and does not offer recover block with the platform\'s words; enable, or a row that carries no list at all, goes on)', async () => {
    const { r, state } = await go(['--product-id', GONE, '--execute'], fresh());
    assert.equal(item(r, GONE).outcome, 'FAILED');
    assert.equal(item(r, GONE).unlocated, true);
    assert.match(item(r, GONE).detail, /the recycle bin holds no such product; nothing is sent for it/);
    assert.deepEqual(state.writes, []);
    const rowsWith = (operations) => (ids) => ids.map((id) => ({ ...binRow(id, { status: 2, check_status: 3 }), operations }));
    for (const [label, operations, sent] of [
        ['disable', RECOVER_DISABLED, false], ['hidden', [{ key: 'recover', status: 'hidden', reason: '' }], false], ['enable', [{ key: 'recover', status: 'enable', reason: '' }], true],
        ['a list without recover', [{ key: 'complete_delete', status: 'enable', reason: '' }], false], ['an empty list', [], false],
        ['a list whose entries have no usable key', [null, { name: '恢复', status: 'enable' }], false], ['no operations list', undefined, true],
    ]) {
        const state2 = fresh('ok', {});
        const p = makePlatform(({ url, body }) => {
            if (url.pathname === '/product/tproduct/list') {
                const ids = url.searchParams.getAll('product_id[]');
                const rows = rowsWith(operations)(ids);
                if (operations === undefined) rows.forEach((row) => { delete row.operations; });
                return answered(url.href, { st: 0, code: 0, msg: 'success', data: state2.products.get(A).status === 2 ? rows : [], total: state2.products.get(A).status === 2 ? rows.length : 0 });
            }
            state2.writes.push(body);
            state2.products.get(A).status = 3;
            return answered(url.href, { code: 0, msg: 'success', data: okRows([A]) });
        });
        const res = await runCli(['fxg', 'product-recover', '--product-id', A, '--execute'], p, COMMANDS);
        assert.equal(state2.writes.length === 1, sent, label);
        if (!sent) {
            assert.equal(res.code, 1, label);
            assert.equal(res.json().items[0].outcome, 'FAILED', label);
            assert.equal(res.json().items[0].blocked, true, label);
            assert.equal(res.json().items[0].notSent, true, label);
            assert.equal(res.json().platformWrites, 0, label);
            assert.equal(state2.products.get(A).status, 2, `${label}: the product is still in the recycle bin`);
        } else {
            assert.equal(res.json().items[0].outcome, 'VERIFIED_SUCCESS', label);
        }
        assert.equal(p.closed, p.made);
    }
    // the words of a list that is there and does not offer recover: what it does list
    const only = (operations) => makePlatform(({ url }) => answered(url.href, { st: 0, code: 0, msg: 'success', data: [{ ...binRow(A, { status: 2, check_status: 3 }), operations }], total: 1 }));
    const noKey = await runCli(['fxg', 'product-recover', '--product-id', A], only([{ key: 'complete_delete', status: 'enable', reason: '' }]), COMMANDS);
    assert.equal(noKey.code, 0, 'a preview still reports it, and sends nothing');
    assert.match(noKey.json().items[0].detail, /blocked \(the platform's own operation list for this product does not offer "recover" \(it lists: complete_delete\)\); nothing would be sent for it/);
    assert.equal(noKey.json().request, undefined, 'nothing would be sent, so there is no request to show');
    const empty = await runCli(['fxg', 'product-recover', '--product-id', A, '--execute'], only([]), COMMANDS);
    assert.equal(empty.code, 1);
    assert.match(empty.json().items[0].detail, /does not offer "recover" \(the list is empty\)/);
    // in a batch only the row that is not offered is left out, and only the others are in the request
    const bin = new Map([[A, [{ key: 'complete_delete', status: 'enable' }]], [B, [{ key: 'recover', status: 'enable' }, { key: 'complete_delete', status: 'enable' }]]]);
    const writes = [];
    const batchPlatform = makePlatform(({ url, body }) => {
        if (url.pathname === '/product/tproduct/list') {
            const ids = url.searchParams.getAll('product_id[]').filter((id) => bin.has(id));
            return answered(url.href, { st: 0, code: 0, msg: 'success', data: ids.map((id) => ({ ...binRow(id, { status: 2, check_status: 3 }), operations: bin.get(id) })), total: ids.length });
        }
        const sentIds = [...new URLSearchParams(body)].filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
        writes.push(sentIds);
        for (const id of sentIds) bin.delete(id);
        return answered(url.href, { code: 0, msg: 'success', data: okRows(sentIds) });
    });
    const batch = await runCli(['fxg', 'product-recover', '--product-id', `${A},${B}`, '--execute'], batchPlatform, COMMANDS);
    assert.equal(batch.code, 1);
    assert.deepEqual(writes, [[B]], 'the recover request names only the product whose row offers it');
    assert.deepEqual(batch.json().items.map((it) => [it.targetId, it.outcome]), [[A, 'FAILED'], [B, 'VERIFIED_SUCCESS']]);
    assert.equal(bin.has(A), true, 'the product whose row does not offer it is untouched');
});

test('a bin row in a state this command does not handle (status not 2) is blocked; the listing must answer the way the page reads it (a filter that was ignored is SCHEMA_MISMATCH)', async () => {
    const odd = fresh('ok', {});
    const p = makePlatform(({ url }) => answered(url.href, { st: 0, code: 0, msg: 'success', data: [{ product_id: A, status: 1, check_status: 3 }], total: 1 }));
    const r = await runCli(['fxg', 'product-recover', '--product-id', A, '--execute'], p, COMMANDS);
    assert.equal(r.json().items[0].blocked, true);
    assert.match(r.json().items[0].detail, /shows this product in a state this command does not handle: \(recycle-bin list row with status 1 下线\)/);
    assert.deepEqual(odd.writes, []);
    const ignored = makePlatform(({ url }) => answered(url.href, { st: 0, code: 0, msg: 'success', data: [{ product_id: B, status: 2, check_status: 3 }], total: 1 }));
    const bad = await runCli(['fxg', 'product-recover', '--product-id', A, '--execute'], ignored, COMMANDS);
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH.*the product_id filter may not have been honoured/);
    assert.equal(ignored.requests.length, 1, 'nothing was sent after an answer that could not be trusted');
    assert.equal(ignored.closed, ignored.made);
});

test('delete then recover: the platform takes the product out of the recycle bin to the draft box, and the tool says only what it read (the bin no longer holds it)', async () => {
    const state = fresh();
    state.products.set(IDS.C, { status: 0, check_status: 3, name: '测试商品戊' });
    const del = await go(['--product-id', IDS.C, '--execute'], state, { name: 'product-delete' });
    assert.equal(del.r.code, 0, del.r.err);
    const rec = await go(['--product-id', IDS.C, '--from', 'in-recycle-bin', '--execute'], state);
    assert.equal(rec.r.code, 0, rec.r.err);
    assert.equal(state.products.get(IDS.C).status, 3);
    assert.deepEqual(state.writes.map((w) => w.path.split('/').at(-1)), ['batchDelete', 'batchRecover']);
    // recover is not a restore of the previous shelf state: nothing lists the product any more
    const status = await go(['--product-id', IDS.C], state, { name: 'product-status' });
    assert.equal(status.r.json().found, 0);
});

test('help: says what it is, that the platform puts the product in the draft box, that only the recycle bin is sent, the page transport, the availability, and the outcome words', () => {
    const first = productRecover.help.split('\n')[0];
    assert.match(first, /^dy fxg product-recover — .* \(WRITE: a preview unless --execute\)$/);
    const text = productRecover.help.replace(/\s+/g, ' ');
    for (const word of [
        'POST /product/tproduct/batchRecover', 'does not put the product back where it was', 'Only a product that the recycle bin\'s listing holds', 'Availability: registered and previewable',
        'page transport is the way this write was designed for', 'VERIFIED_SUCCESS', 'STATE_CONFLICT', '--execute', '--agreement',
        'has a list that does not offer it at all (the page draws a row\'s actions from that list only), is blocked in the platform\'s words',
    ]) assert.ok(text.includes(word), word);
});
