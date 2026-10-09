import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productDelete from '../src/commands/fxg/product-delete.mjs';
import * as productRecover from '../src/commands/fxg/product-delete-recover.mjs';
import * as productPurge from '../src/commands/fxg/product-delete-purge.mjs';
import * as productStatus from '../src/commands/fxg/product-status.mjs';
import { purgeFields, purgeRequest } from '../src/commands/fxg/product-delete-purge.mjs';
import { SITES } from '../src/sites.mjs';
import {
    SHOP, answered, identityAnswer, makePlatform, runCli,
} from './fxg-shelf-helpers.mjs';
import { BIN, IDS, STOCK, agree, binAnswer, binRow, defineShelfMatrix, okRows, stockAnswer } from './fxg-shelf-matrix.mjs';

// fxg product-purge (registration-ready; the request and the recycle-bin reads are grade B, never seen on the wire; IRREVERSIBLE): the whole matrix of
// test/write-reference.test.mjs (test/fxg-shelf-matrix.mjs), then what is specific to the permanent deletion — the literal request (product_ids only), that only a
// product of the recycle bin is sent, the platform's own operation list as a gate, what "deleted" means for the read-back, and that no restore is promised.
// The answers of the fake platform use only shapes the page's code reads (the page never reads this call's answer: the fake answers a clean business code, with
// and without a per-product list). Every id, name and number is made up.

const { A, B, D, GONE } = IDS;
const COMMANDS = { fxg: { 'product-purge': productPurge, 'product-delete': productDelete, 'product-recover': productRecover, 'product-status': productStatus } };
const WRITE = 'POST /product/tproduct/completeDelete';

const initial = () => new Map([
    [A, { status: 2, check_status: 3, name: '测试商品甲' }],
    [B, { status: 2, check_status: 7, name: '测试商品乙' }],
    [D, { status: 0, check_status: 3, name: '测试商品丁' }],
]);

defineShelfMatrix({
    name: 'product-purge',
    mod: productPurge,
    commands: COMMANDS,
    writePath: '/product/tproduct/completeDelete',
    products: initial,
    apply: (state, id) => { state.products.delete(id); },
    isApplied: (state, id) => !state.products.has(id),
    okAnswer: () => undefined,
    listRequired: false,
    hasNoop: false,
    noopText: null,
    hasBlocked: true,
    blockedDetail: /blocked \(the page offers 彻底删除 only for a product in the recycle bin, and this one is not in it; delete it first with fxg product-delete\)/,
    staleFrom: null,
    goodFrom: 'in-recycle-bin',
    drift: (state, id) => { state.products.get(id).status = 1; },
    driftDetail: /state changed after approval \(approved in-recycle-bin, now offline\)/,
    before: 'in-recycle-bin',
    after: null,
    restore: null,
    reads: { before: [BIN], beforeWrite: [], after: [BIN, STOCK] },
    agreementTo: 'deleted',
    agreementFrom: 'in-recycle-bin',
    badArgv: [
        ['--product-id', A, '--from', 'on-sale'],
        ['--product-id', A, '--from', 'deleted'],
        ['--agreement', agree([{ id: A, to: 'in-recycle-bin' }])],
        ['--agreement', agree([{ id: A, to: 'not-in-recycle-bin' }])],
    ],
});

const fresh = (write = 'ok', extra = {}) => ({ products: initial(), write, writes: [], ...extra });

/** The platform of this file: identity, both lists, the purge (failure mode `state.write`) and, for the chain, the delete. */
function platform(state) {
    return makePlatform(({ url, body, headers }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/list') {
            if (state.binRows) return answered(url.href, { st: 0, code: 0, msg: 'success', data: state.binRows(url.searchParams.getAll('product_id[]')), total: state.binRows(url.searchParams.getAll('product_id[]')).length, page: 0, size: 10 });
            return binAnswer(url, state.products, { emptyIsError: state.binEmptyIsError });
        }
        if (url.pathname === '/product/tproduct/completeDelete' || url.pathname === '/product/tproduct/batchDelete') {
            const pairs = [...new URLSearchParams(body)];
            const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
            state.writes.push({ path: url.pathname, ids, body, headers, fields: Object.fromEntries(pairs.filter(([k]) => k !== 'product_ids[]')), query: [...url.searchParams] });
            const purge = url.pathname.endsWith('completeDelete');
            for (const id of ids) {
                if (!state.products.has(id) || state.write === 'ignored') continue; // 'ignored': accepted and not applied
                if (purge) state.products.delete(id); else state.products.get(id).status = 2;
            }
            if (state.answer === 'none') return answered(url.href, { code: 0, msg: 'success' });
            if (state.answer === 'empty-object') return answered(url.href, { code: 0, msg: 'success', data: {} });
            return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}
const go = async (argv, state, { env, name = 'product-purge' } = {}) => {
    const p = platform(state);
    const r = await runCli(['fxg', name, ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);

test('request fidelity: the purge is, literally, the request the page code builds — product_ids only (no channel type, no operation id), form encoding, content type, query', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => x.method === 'POST' && new URL(x.url).pathname === '/product/tproduct/completeDelete');
    const url = new URL(sent.url);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/completeDelete?appid=1&_bid=ffa_goods');
    assert.equal(sent.body, `product_ids%5B%5D=${A}&product_ids%5B%5D=${B}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    for (const added of ['channel_type', 'operation_id', '__token', '_lid', 'a_bogus', 'request_extra', 'sync_sub_product']) {
        assert.equal(state.writes[0].fields[added], undefined, added);
        assert.equal(url.searchParams.has(added), false, added);
    }
    assert.deepEqual(Object.keys(r.json().request.body), ['product_ids', 'appid', '_bid']);
    const built = purgeRequest(SITES.fxg, [A, B]);
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.deepEqual(purgeFields([A]), { product_ids: [A], appid: 1, _bid: 'ffa_goods' });
});

test('the permanent deletion says so and promises nothing: irreversible, no restore, the platform\'s own words, and what the read-back can and cannot claim', async () => {
    const { r } = await go(['--product-id', A, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.irreversible, true);
    assert.deepEqual(res.deletion, { kind: 'permanent deletion from the recycle bin', permanent: true, wayBack: 'none' });
    assert.match(res.undo, /a purged product cannot be recovered and its review records are deleted with it; this tool promises no restore/);
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, null, '"deleted" is the absence of the product from both lists');
    assert.match(res.platformFunction, /彻底删除; POST \/product\/tproduct\/completeDelete/);
    const text = productPurge.help.replace(/\s+/g, ' ');
    for (const word of [
        'CANNOT BE UNDONE', '删除后，商品将无法恢复且审核记录将同步删除', 'There is no restore and none is promised', 'a read of two lists, not a proof of what the platform destroyed',
        'has a list that does not offer it at all (the page draws a row\'s actions from that list only), is blocked in the platform\'s words',
    ]) assert.ok(text.includes(word), word);
});

test('only a product of the recycle bin is sent: one that is on sale is blocked (the page offers 彻底删除 only there) and says what to do first; nothing is sent for it', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${D}`, '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, D).outcome, 'FAILED');
    assert.equal(item(r, D).notSent, true);
    assert.equal(item(r, D).currentValue, 'on-sale');
    assert.match(item(r, D).detail, /delete it first with fxg product-delete/);
    assert.deepEqual(state.writes[0].ids, [A]);
    assert.equal(state.products.has(D), true, 'the on-sale product is untouched');
    assert.deepEqual(paths(p).slice(0, 3).sort(), [BIN, BIN, STOCK].sort(), 'the bin is asked first; only the product it does not hold is looked up in the stock list');
});

test('the platform\'s own operation list is a gate, read as the page reads it (the page draws a row\'s actions from that list only): not enabled, hidden, or not offered by a list that is there blocks with its words — the purge is irreversible, so nothing is sent; enabled, or a row that carries no list at all, goes on', async () => {
    const op = (status, reason = '') => [{ name: '删除', key: 'complete_delete', status, reason }, { name: '恢复', key: 'recover', status: 'enable', reason: '' }];
    // a world whose recycle bin answers with rows of the given operations (`operationsOf(id)`; undefined = a row that carries no list) and forgets a product the purge deleted
    const world = (operationsOf) => {
        const state = fresh('ok');
        state.binRows = (ids) => ids.filter((id) => state.products.has(id)).map((id) => {
            const operations = operationsOf(id);
            return { ...binRow(id, { status: 2, check_status: 3 }), ...(operations === undefined ? { operations: undefined } : { operations }) };
        });
        return state;
    };
    const same = (operations) => world(() => operations);
    for (const [label, operations, sent] of [
        ['disable with a reason', op('disable', '审核记录保留中'), false], ['hidden', op('hidden'), false], ['enable', op('enable'), true],
        ['a list without complete_delete', [{ name: '恢复', key: 'recover', status: 'enable', reason: '' }], false], ['an empty list', [], false],
        ['a list whose entries have no usable key', [null, { name: '删除', status: 'enable' }], false], ['no operations list', undefined, true],
    ]) {
        const state = same(operations);
        const { r, p } = await go(['--product-id', A, '--execute'], state);
        if (sent) {
            assert.equal(state.writes.length, 1, label);
            assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', label);
        } else {
            assert.equal(r.code, 1, label);
            assert.equal(item(r).outcome, 'FAILED', label);
            assert.equal(item(r).blocked, true, label);
            assert.equal(item(r).notSent, true, label);
            assert.deepEqual(state.writes, [], label);
            assert.equal(r.json().platformWrites, 0, label);
            assert.equal(paths(p).some((x) => x === WRITE), false, `${label}: no purge request left`);
            assert.equal(state.products.has(A), true, `${label}: the product is untouched`);
        }
    }
    const disabled = same(op('disable', '审核记录保留中'));
    assert.match(item((await go(['--product-id', A, '--execute'], disabled)).r).detail, /the platform's own operation list marks "complete_delete" as disable for this product \(审核记录保留中\)/);
    const noStatus = same([{ key: 'complete_delete' }]);
    assert.match(item((await go(['--product-id', A, '--execute'], noStatus)).r).detail, /marks "complete_delete" as not enabled for this product/);
    // the words of a list that does not offer it: what the list does have, so the operator can see what the platform lists for this row
    const noKey = await go(['--product-id', A], same([{ name: '恢复', key: 'recover', status: 'enable', reason: '' }]));
    assert.equal(noKey.r.code, 0, 'a preview still reports it, and sends nothing');
    assert.equal(item(noKey.r).blocked, true);
    assert.match(item(noKey.r).detail, /blocked \(the platform's own operation list for this product does not offer "complete_delete" \(it lists: recover\)\); nothing would be sent for it/);
    assert.equal(noKey.r.json().request, undefined, 'nothing would be sent, so there is no request to show');
    assert.match(item((await go(['--product-id', A, '--execute'], same([]))).r).detail, /does not offer "complete_delete" \(the list is empty\)/);
    // in a batch only the row that is not offered is left out, and only the others are in the request
    const mixed = world((id) => (id === A ? [{ key: 'recover', status: 'enable' }] : op('enable')));
    const batch = await go(['--product-id', `${A},${B}`, '--execute'], mixed);
    assert.equal(batch.r.code, 1);
    assert.equal(item(batch.r, A).outcome, 'FAILED');
    assert.equal(item(batch.r, A).notSent, true);
    assert.equal(item(batch.r, B).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(mixed.writes.map((w) => w.ids), [[B]], 'the purge request names only the product whose row offers it');
    assert.equal(mixed.products.has(A), true, 'the product whose row does not offer it is untouched');
    assert.equal(mixed.products.has(B), false);
});

test('an answer that is a per-product list is attributed like its siblings\'; one that is nothing, or an empty object, is only "accepted" and the read-back decides', async () => {
    for (const answer of ['none', 'empty-object', 'rows']) {
        const { r, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh('ok', { answer }));
        assert.equal(r.code, 0, `${answer}: ${r.err}`);
        assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS', answer);
        assert.equal(state.products.size, 1, answer);
    }
});

test('the read-back after a purge asks the recycle bin and then the stock list, and says what it saw: the product still in the bin is ACCEPTED_UNVERIFIED, a product that shows up on sale is neither the previous nor the requested', async () => {
    const stays = await go(['--product-id', A, '--execute'], fresh('ignored'));
    assert.equal(item(stays.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(stays.r).observedValue, 'in-recycle-bin');
    assert.match(item(stays.r).detail, /still shows the previous value/);
    const odd = fresh();
    const p = makePlatform(({ url, body }) => {
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, new Map([[A, { status: 0, check_status: 3 }]]));
        if (url.pathname === '/product/tproduct/list') return binAnswer(url, odd.products);
        odd.writes.push(body);
        odd.products.delete(A);
        return answered(url.href, { code: 0, msg: 'success' });
    });
    const r = await runCli(['fxg', 'product-purge', '--product-id', A, '--execute'], p, COMMANDS);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, 'on-sale');
    assert.match(item(r).detail, /neither the previous value \(in-recycle-bin\) nor the requested deleted/);
});

test('the recycle-bin listing errors for "nothing found" (an answer nobody has seen): after a purge the read-back fails, the target stays ACCEPTED_UNVERIFIED — never VERIFIED_SUCCESS from silence', async () => {
    const { r, state } = await go(['--product-id', A, '--execute'], fresh('ok', { binEmptyIsError: true }));
    assert.equal(state.products.has(A), false, 'the fake platform did purge it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*商品查询失败/);
});

test('the chain the platform offers — delete, then purge — and the purge cannot be taken back: a purged product is neither in the stock list nor in the bin, and product-recover finds nothing to take out', async () => {
    const state = fresh();
    const del = await go(['--product-id', D, '--execute'], state, { name: 'product-delete' });
    assert.equal(del.r.code, 0, del.r.err);
    assert.equal(state.products.get(D).status, 2);
    const purge = await go(['--product-id', D, '--from', 'in-recycle-bin', '--execute'], state);
    assert.equal(purge.r.code, 0, purge.r.err);
    assert.equal(state.products.has(D), false);
    const recover = await go(['--product-id', D, '--execute'], state, { name: 'product-recover' });
    assert.equal(recover.r.code, 1);
    assert.equal(item(recover.r, D).unlocated, true);
    assert.deepEqual(state.writes.map((w) => w.path.split('/').at(-1)), ['batchDelete', 'completeDelete']);
});

test('a product no list holds is never sent; a bin row in a state this command does not handle is blocked', async () => {
    const { r, state } = await go(['--product-id', GONE, '--execute'], fresh());
    assert.equal(item(r, GONE).unlocated, true);
    assert.match(item(r, GONE).detail, /neither the recycle bin nor the stock list holds this product/);
    assert.deepEqual(state.writes, []);
    const odd = fresh('ok', { binRows: (ids) => ids.map((id) => ({ product_id: id, status: 1, check_status: 3 })) });
    const blocked = await go(['--product-id', A, '--execute'], odd);
    assert.equal(item(blocked.r).blocked, true);
    assert.match(item(blocked.r).detail, /shows this product in a state this command does not handle: \(recycle-bin list row with status 1 下线\)/);
    assert.deepEqual(odd.writes, []);
});

test('help: says what it is, that it CANNOT BE UNDONE, that only the recycle bin is sent, the page transport, the availability, and the outcome words', () => {
    const first = productPurge.help.split('\n')[0];
    assert.match(first, /^dy fxg product-purge — .* \(WRITE: a preview unless --execute\) — CANNOT BE UNDONE$/);
    const text = productPurge.help.replace(/\s+/g, ' ');
    for (const word of [
        'POST /product/tproduct/completeDelete', 'IRREVERSIBLE', 'Only a product that the recycle bin\'s listing holds', 'delete it first with `fxg product-delete`', 'Availability: registered and previewable',
        'page transport is the way this write was designed for', 'VERIFIED_SUCCESS', 'STATE_CONFLICT', '--execute', '--agreement',
    ]) assert.ok(text.includes(word), word);
});
