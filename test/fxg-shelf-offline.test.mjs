import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as productOffline from '../src/commands/fxg/product-offline.mjs';
import * as productStatus from '../src/commands/fxg/product-status.mjs';
import { offlineFields, offlineRequest } from '../src/commands/fxg/product-offline.mjs';
import { newOperationId, parseBatchProductAnswer as parseOfflineAnswer, runShelfCommand } from '../src/commands/fxg/product-shelf-common.mjs';
import { pageFormEncode } from '../src/commands/fxg/product-shelf-form.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, formPairs, identityAnswer, loseConnection, makePlatform, refusedBeforeStart, runCli,
} from './fxg-shelf-helpers.mjs';
import * as matrix from './fxg-shelf-matrix.mjs';

// fxg product-offline (registration-ready; the request is grade B, never seen on the wire): the whole matrix of test/write-reference.test.mjs for one write command, through the real
// dispatch (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform. The batch answer of
// POST /product/tproduct/batchOffline is a LIST of { product_id, code, msg } inside `data` (what the page's code reads); the tests
// use that shape, plus the shapes it can go wrong in. Every id, name and number is made up.

const COMMANDS = { fxg: { 'product-offline': productOffline, 'product-status': productStatus } };
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const P3 = '2000000000000000203';
const NOW = 1790000000000;
const OPERATION_ID = /^batch_offline_1790000000000_[0-9a-f]{12}-[0-9a-f]{6}-[0-9a-f]{12}$/;
// The base masks every run of six or more digits that is not a target's id when it prints the request (an account or shop id must never
// be shown), so the operation id in a result reads batch_offline_<digits>_…: the tests compare the masked form.
const masked = (text) => text.replace(/\d{6,}/g, '<digits>');

const initial = () => new Map([
    [P1, { status: 0, check_status: 3, name: '测试商品甲' }],
    [P2, { status: 0, check_status: 3, name: '测试商品乙' }],
    [P3, { status: 1, check_status: 7, name: '测试商品丙' }],
]);
const fresh = (write = 'ok', extra = {}) => ({ products: initial(), write, writes: [], reads: {}, ...extra });

const productRow = (id, p) => ({
    product_id: id, product_name: p.name, status: p.status, check_status: p.check_status, draft_status: 0, stock_type: 0, total_stock_num: 30, spot_stock_num: 10,
    future_stock_num: 20, total_occupied_stock_num: 5, total_unoccupied_stock_num: 25, is_alarming: false, forbid_edit: false, skus: [],
});
const rowsFor = (ids, products) => ids.filter((id) => products.has(id)).map((id) => productRow(id, products.get(id)));
const okRows = (ids) => ids.map((id) => ({ product_id: id, code: 0, msg: '' }));

/** The platform: identity, the stock list (product_id_name_list), and POST /product/tproduct/batchOffline with the failure mode `state.write`. */
function offlinePlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/stock/manage/list') {
            const ids = JSON.parse(body).product_id_name_list;
            for (const id of ids) state.reads[id] = (state.reads[id] ?? 0) + 1;
            state.onRead?.(ids[0], state.reads[ids[0]]);
            const rows = rowsFor(ids, state.products);
            return answered(url.href, { code: 0, msg: 'success', log_id: 'LOG-TEST', data: rows, total: rows.length, page: 1, size: 10 });
        }
        if (url.pathname === '/product/tproduct/batchOffline') {
            const pairs = formPairs(body);
            const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
            const fields = Object.fromEntries(pairs.filter(([k]) => k !== 'product_ids[]'));
            state.writes.push({ query: [...url.searchParams], pairs, body, ids, fields, contentType: headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] });
            const apply = (skip = []) => { for (const id of ids) if (!skip.includes(id) && state.products.has(id)) state.products.get(id).status = 1; };
            switch (state.write) {
                case 'ok': apply(); return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
                case 'ignored': return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
                case 'named-failure':
                    apply([ids[0]]);
                    return answered(url.href, { code: 0, msg: 'success', data: [{ product_id: ids[0], code: 5001, msg: `商品正在活动中 ${state.shop ?? SHOP}` }, ...okRows(ids.slice(1))] });
                case 'unnamed-failure': apply(); return answered(url.href, { code: 0, msg: 'success', data: [{ code: 5002, msg: 'system busy' }, ...okRows(ids)] });
                case 'not-a-list': apply(); return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'no-data': apply(); return answered(url.href, { code: 0, msg: 'success' });
                case 'empty-list': apply(); return answered(url.href, { code: 0, msg: 'success', data: [] });
                case 'bad-rows': apply(); return answered(url.href, { code: 0, msg: 'success', data: [null, { product_id: ids[0], code: '0' }, ...okRows(ids)] });
                case 'stranger': apply(); return answered(url.href, { code: 0, msg: 'success', data: [...okRows(ids), { product_id: P3, code: 0, msg: '' }] });
                case 'twice': apply(); return answered(url.href, { code: 0, msg: 'success', data: [...okRows(ids), ...okRows(ids.slice(0, 1))] });
                case 'huge-id': apply(); return answered(url.href, null, { text: `{"code":0,"msg":"success","data":[{"product_id":${ids[0]},"code":0,"msg":""}]}` });
                case 'refuse': return answered(url.href, { code: 40001, msg: `下架失败 ${state.shop ?? SHOP}` });
                case 'lost': apply(); return loseConnection();
                case 'lost-unapplied': return loseConnection();
                case 'empty': apply(); return answered(url.href, null, { text: '' });
                case 'wall': return answered(url.href, {}, { status: 429 });
                case 'login': return answered(url.href, LOGIN_ANSWER);
                case 'server-error': apply(); return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
                case 'not-started': return refusedBeforeStart;
                case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
                case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
                default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
            }
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}

const go = async (argv, state, { env } = {}) => {
    const p = offlinePlatform(state);
    const r = await runCli(['fxg', 'product-offline', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = P1) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-/);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const READ = 'POST /stock/manage/list';
const WRITE = 'POST /product/tproduct/batchOffline';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const agree = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-offline-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

test('the fixture tells its fields apart: three products in three different states or with three names', () => {
    const rows = [...initial().values()];
    assert.equal(new Set(rows.map((p) => p.name)).size, 3);
    assert.deepEqual(rows.map((p) => `${p.status}/${p.check_status}`), ['0/3', '0/3', '1/7']);
});

test('a preview reads each target and writes nothing: on-sale now, offline as requested; the request a run would send, with the operation id it would send', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ, READ], 'reads only');
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['on-sale', 'offline', 'PREVIEW']);
    assert.equal(res.items[0].targetKind, 'product_id');
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, '/product/tproduct/batchOffline');
    assert.deepEqual(res.request.query, { appid: '1', _bid: 'ffa_goods' });
    assert.deepEqual(Object.keys(res.request.body), ['product_ids', 'channel_type', 'operation_id', 'appid', '_bid']);
    assert.deepEqual([res.request.body.product_ids, res.request.body.channel_type, res.request.body.appid, res.request.body._bid], [[P1, P2], '10', 1, 'ffa_goods']);
    assert.match(res.request.body.operation_id, /^batch_offline_<digits>_[0-9a-f<>digits]+-[0-9a-f<>digits]+-[0-9a-f<>digits]+$/, 'the operation id as the base prints it (long digit runs masked)');
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('request fidelity: the request a run sends is, literally, the one the page code builds (method, path, query, content type, form body and its encoding)', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--execute'], fresh());
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => x.method === 'POST' && new URL(x.url).pathname === '/product/tproduct/batchOffline');
    const url = new URL(sent.url);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/batchOffline?appid=1&_bid=ffa_goods');
    const operationId = state.writes[0].fields.operation_id;
    assert.match(operationId, OPERATION_ID);
    assert.equal(sent.body, `product_ids%5B%5D=${P1}&product_ids%5B%5D=${P2}&channel_type=10&operation_id=${operationId}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'request_extra', 'sync_sub_product']) {
        assert.equal(url.searchParams.has(added), false, added);
        assert.equal(state.writes[0].pairs.some(([k]) => k === added), false, added);
    }
    assert.equal(r.json().request.body.operation_id, masked(operationId), 'what the run says it sent is what it sent (as the base prints it)');
    // the same request from the exported builders
    const built = offlineRequest(SITES.fxg, [P1, P2], operationId);
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.deepEqual(offlineFields([P1], 'x'), { product_ids: [P1], channel_type: '10', operation_id: 'x', appid: 1, _bid: 'ffa_goods' });
    // one product: still an array
    assert.equal(offlineRequest(SITES.fxg, [P3], 'op').body, `product_ids%5B%5D=${P3}&channel_type=10&operation_id=op&appid=1&_bid=ffa_goods`);
});

test('the operation id is the page\'s H5(name)_<ms>_<12 hex>-<6 hex>-<12 hex>, fresh each time, taken from the injected clock', () => {
    const a = newOperationId('batch_offline', NOW);
    const b = newOperationId('batch_offline', NOW);
    assert.match(a, OPERATION_ID);
    assert.notEqual(a, b);
    assert.match(newOperationId('batch_offline'), /^batch_offline_\d{13}_[0-9a-f]{12}-[0-9a-f]{6}-[0-9a-f]{12}$/);
});

test('the form encoder is the page\'s own: arrays as key[], objects as key[field], null and undefined nothing, text encoded', () => {
    assert.equal(pageFormEncode({ a: 1, b: 'x y', c: true, d: false, e: [1, 'z'], f: { g: 2, h: [3] }, i: null, j: undefined, k: '' }), 'a=1&b=x%20y&c=true&d=false&e%5B%5D=1&e%5B%5D=z&f%5Bg%5D=2&f%5Bh%5D%5B%5D=3&k=');
    assert.equal(pageFormEncode({ q: 'é&=+/?#' }), 'q=%C3%A9%26%3D%2B%2F%3F%23');
    assert.equal(pageFormEncode({}), '');
});

test('a real write: identity first, the current state, ONE write, the read-back — VERIFIED_SUCCESS; the way back is an agreement for product-online, with the caveats said', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, READ, WRITE, READ, READ]);
    assert.equal(state.writes.length, 1);
    assert.deepEqual(state.writes[0].ids, [P1, P2]);
    assert.deepEqual([...state.products.values()].map((x) => x.status), [1, 1, 1]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'offline');
    assert.deepEqual(res.restore, [{ targetId: P1, to: 'on-sale', from: 'offline' }, { targetId: P2, to: 'on-sale', from: 'offline' }], 'the way back: the same agreement shape product-online takes');
    assert.equal(res.notes, undefined, 'a restore that is there needs no note about a restore that is empty');
    assert.match(res.undo, /agreement for fxg product-online/);
    assert.match(res.undo, /client token this tool does not produce/);
    assert.match(res.undo, /the page's own offline confirm warns that a product put on sale again needs to be submitted for review again \(「商品再次上架售卖，需重新提交审核」\)/, 'the page\'s own warning about re-listing is in the result next to the restore');
    assert.match(res.undo, /so the restore only relaunches a product that then reads check_status 7/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 6);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request', 'request']);
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.products.get(P1).status, 0);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the shelf states: offline already is NO_CHANGE_NEEDED, a state the page calls 未知 is blocked (never sent), a product the list does not hold is never sent', async () => {
    const state = fresh();
    state.products.set(P2, { status: 0, check_status: 2, name: '测试商品乙' });
    const { r, p } = await go(['--product-id', `${P1},${P2},${P3},2000000000000000299`, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'FAILED');
    assert.equal(item(r, P2).notSent, true);
    assert.equal(item(r, P2).blocked, true);
    assert.equal(item(r, P2).currentValue, '(unrecognised: status 0, check_status 2)');
    assert.match(item(r, P2).detail, /blocked \(the page labels this state 未知 \(status 0, check_status 2\)/);
    assert.equal(item(r, P3).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, P3).currentValue, 'offline');
    assert.equal(item(r, '2000000000000000299').outcome, 'FAILED');
    assert.equal(item(r, '2000000000000000299').unlocated, true);
    assert.deepEqual(state.writes[0].ids, [P1], 'only the product that reads on-sale was in the request');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(state.products.get(P2).status, 0);
});

test('the approved state (--from on-sale) no longer holds: STATE_CONFLICT, and no write is sent; a preview says so and exits 0', async () => {
    const state = fresh();
    const stale = await go(['--product-id', P3, '--from', 'on-sale', '--execute'], state);
    assert.equal(stale.r.code, 0, 'an offline product is NO_CHANGE_NEEDED before any baseline is compared');
    assert.equal(item(stale.r, P3).outcome, 'NO_CHANGE_NEEDED');
    const drifted = fresh();
    drifted.products.set(P1, { status: 0, check_status: 2, name: '测试商品甲' });
    const one = await go(['--product-id', P1, '--from', 'on-sale', '--execute'], drifted);
    assert.equal(item(one.r).outcome, 'FAILED', 'a state the page calls 未知 is blocked first');
    // a baseline that drifted between the pre-read and the send: the conflict re-read
    const moving = fresh('ok', { onRead: (id, n) => { if (id === P1 && n === 2) moving.products.get(P1).status = 1; } });
    const { r, p } = await go(['--product-id', P1, '--from', 'on-sale', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved on-sale, now offline\)/);
    assert.deepEqual(paths(p), [READ, READ]);
    assert.deepEqual(moving.writes, []);
    // in a preview, a baseline that already does not hold is shown as STATE_CONFLICT with exit 0
    const preview = await go(['--product-id', P3, '--from', 'on-sale'], fresh());
    assert.equal(preview.r.code, 0);
});

test('the platform names one product as failed and applies the other: that one FAILED with its words (an account id masked), the other VERIFIED — PARTIAL, exit 1', async () => {
    const { r, state } = await go(['--product-id', `${P1},${P2}`, '--execute'], fresh('named-failure'));
    assert.equal(r.code, 1);
    assert.equal(state.products.get(P1).status, 0, 'the fake platform did not apply the one it failed');
    assert.equal(state.products.get(P2).status, 1);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.match(item(r, P1).detail, /^商品正在活动中 <digits>/);
    assert.doesNotMatch(item(r, P1).detail, /reported no error/, 'the platform DID report an error for this target');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, [{ targetId: P2, to: 'on-sale', from: 'offline' }], 'only the product that may have changed keeps its way back');
});

test('an error the platform names nobody for while both products read back offline: nobody is a success — UNCERTAIN, exit 1, the platform\'s words in a note', async () => {
    const { r, state } = await go(['--product-id', `${P1},${P2}`, '--execute'], fresh('unnamed-failure'));
    assert.deepEqual([...state.products.values()].map((x) => x.status), [1, 1, 1]);
    assert.equal(r.code, 1);
    assert.deepEqual([item(r, P1).outcome, item(r, P2).outcome], ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(item(r, P1).detail, /did not attribute to any target/);
    assert.match(r.err, /system busy/);
    assert.match(r.json().notes.join(' '), /system busy/, 'the words are in the result, not only on stderr');
});

test('an answer that is not the list the page reads (an object, nothing, a stranger, a repeated id, rows without a numeric code) is never a success: the read-back decides and it is UNCERTAIN', async () => {
    for (const mode of ['not-a-list', 'no-data', 'bad-rows', 'stranger', 'twice']) {
        const { r, state } = await go(['--product-id', `${P1},${P2}`, '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(state.writes.length, 1, mode);
        for (const id of [P1, P2]) assert.equal(item(r, id).outcome, 'OBSERVED_DESIRED_STATE', `${mode} ${id}`);
        assert.match(item(r, P1).detail, /structurally inconsistent|did not attribute/, mode);
    }
    // an empty list says nothing: accepted, and the read-back is what makes it VERIFIED
    const empty = await go(['--product-id', P1, '--execute'], fresh('empty-list'));
    assert.equal(empty.r.code, 0, empty.r.err);
    assert.equal(item(empty.r).outcome, 'VERIFIED_SUCCESS');
});

test('an id the platform sends as a number too large to be read exactly cannot be attributed: every target INDETERMINATE, no read-back is trusted, exit 1', async () => {
    const { r, p } = await go(['--product-id', P1, '--execute'], fresh('huge-id'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the answer could not be read/);
    assert.equal(paths(p).at(-1), WRITE, 'no read-back after an unreadable answer');
});

test('the platform refuses the whole batch: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    for (const id of [P1, P2]) {
        assert.equal(item(r, id).outcome, 'FAILED');
        assert.match(item(r, id).detail, /the platform refused this write and said why: code 40001 — 下架失败 <digits>/);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/);
    }
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(state.products.get(P1).status, 0);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute'], fresh('lost'));
    assert.equal(state.products.get(P1).status, 1, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: P1, to: 'on-sale', from: 'offline' }]);
});

test('the connection is lost and the platform never applied the write: counted and INDETERMINATE (the read-back shows on-sale), never "not sent"', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute'], fresh('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(state.products.get(P1).status, 0);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--product-id', P1, '--execute'], fresh('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--product-id', P1, '--execute'], fresh('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows on-sale), exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--product-id', P1, '--execute'], fresh('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--product-id', P1, '--execute'], fresh('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(login.r.json().stop.requestSent, true);
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the write was sent, the rows keep INDETERMINATE-or-accepted and say the read stopped, exit 76', async () => {
    let n = 0;
    const state = fresh('ok');
    const p = makePlatform(({ url, body }) => {
        if (url.pathname === '/stock/manage/list') {
            n += 1;
            if (n > 1) return answered(url.href, {}, { status: 429 });
            return answered(url.href, { code: 0, msg: 'success', data: rowsFor(JSON.parse(body).product_id_name_list, state.products), total: 1, page: 1, size: 10 });
        }
        state.writes.push(body);
        state.products.get(P1).status = 1;
        return answered(url.href, { code: 0, msg: 'success', data: okRows([P1]) });
    });
    const r = await runCli(['fxg', 'product-offline', '--product-id', P1, '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.equal(p.closed, p.made);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], fresh('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the pre-read counts: a request the page refused to start counts for nothing');
});

test('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--product-id', P1, '--execute'], fresh('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--product-id', P1, '--execute'], fresh('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
    assert.equal(wall.r.json().stop.requestSent, false);
});

test('a written agreement: several targets, each with its own baseline; the one that reads offline needs no change, the other is written', async () => {
    const file = agree([{ id: P1, to: 'offline', from: 'on-sale' }, { id: P3, to: 'offline', from: 'on-sale' }, { id: P2, to: 'offline' }]);
    const { r, state } = await go(['--agreement', file, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P3).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(state.writes[0].ids, [P1, P2], 'only the products that read on-sale were in the request');
});

test('the reads before a write are made a few at a time: twenty products, at most four in flight', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `20000000000000003${String(i).padStart(2, '0')}`);
    const state = { products: new Map(ids.map((id) => [id, { status: 0, check_status: 3, name: `测试商品${id.slice(-2)}` }])), write: 'ok', writes: [], reads: {} };
    let inFlight = 0;
    let peak = 0;
    const p = makePlatform(async ({ url, body, headers }) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 3));
        try {
            if (url.pathname === '/stock/manage/list') {
                const asked = JSON.parse(body).product_id_name_list;
                return answered(url.href, { code: 0, msg: 'success', data: rowsFor(asked, state.products), total: asked.length, page: 1, size: 10 });
            }
            state.writes.push({ body, headers });
            for (const id of ids) state.products.get(id).status = 1;
            return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
        } finally { inFlight -= 1; }
    });
    const r = await runCli(['fxg', 'product-offline', '--product-id', ids.join(','), '--execute'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items.length, 20);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
    assert.equal(p.requests.filter((x) => x.method === 'POST' && x.url.includes('batchOffline')).length, 1);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
    const cases = [
        [], ['--from', 'on-sale'], ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', `${P1},${P1}`], ['--product-id', tooMany],
        ['--product-id', 'constructor'], ['--product-id', '__proto__'], ['--product-id', 'toString'],
        ['--product-id', P1, '--from', 'offline'], ['--product-id', P1, '--from', ''], ['--product-id', P1, '--from', '__proto__'],
        ['--product-id', P1, '--transport', 'http'], ['--product-id', P1, '--transport', 'http', '--session-file', '/x'], ['--product-id', P1, '--session-file', '/x'],
        ['--agreement', '/nonexistent/agreement.json'],
        ['--agreement', agree([{ id: P1, to: 'on-sale' }])], ['--agreement', agree([{ id: P1, to: 'offline', from: 'offline' }])], ['--agreement', agree([{ id: P1, to: 7 }])],
        ['--agreement', agree([{ id: P1, to: 'offline', from: 5 }])],
        ['--agreement', agree([{ id: P1, to: 'offline' }]), '--product-id', P1], ['--agreement', agree([{ id: P1, to: 'offline' }]), '--from', 'on-sale'],
        ['--product-id', P1, '--execute=maybe'], ['--product-id', P1, '--bogus'],
    ];
    for (const argv of cases) {
        const p = offlinePlatform(fresh());
        const r = await runCli(['fxg', 'product-offline', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 120)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 120));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 120)}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = offlinePlatform(fresh());
    const r = await runCli(['fxg', 'product-offline', '--product-id', P1, '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await runCli(['fxg', 'product-offline', '--product-id', P1], offlinePlatform(fresh()), COMMANDS, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.code, 0);
});

test('parseOfflineAnswer: the rows of the page\'s list, or an anomaly for anything else — never a success by silence', () => {
    const opts = (ids) => ({ expectedIds: ids, idKind: 'product_id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: null });
    const parse = (data, ids = [P1, P2]) => parseOfflineAnswer(null, { ...opts(ids), envelope: { code: 0, data } });
    const ok = parse(okRows([P1, P2]));
    assert.deepEqual([...ok.acknowledgedIds].sort(), [P1, P2]);
    assert.equal(ok.trustworthy, true);
    assert.equal(ok.failuresById.size, 0);
    const failed = parse([{ product_id: P1, code: 5001, msg: '不能下架' }, ...okRows([P2])]);
    assert.equal(failed.failuresById.get(P1), '不能下架');
    assert.deepEqual([...failed.acknowledgedIds], [P2]);
    assert.equal(failed.trustworthy, true);
    for (const bad of [undefined, null, {}, 'x', 7]) assert.ok(parse(bad).anomalies.some((a) => /not a list of per-product results/.test(a)), String(bad));
    assert.ok(parse([null]).anomalies.some((a) => /result row 0 is not an object/.test(a)));
    assert.ok(parse([{ product_id: P1, code: '0' }]).anomalies.some((a) => /no numeric code/.test(a)));
    assert.ok(parse([{ product_id: P1 }]).anomalies.some((a) => /no numeric code/.test(a)));
    assert.equal(parse([{ code: 7, msg: 'x' }]).hasUnattributedError, true);
    // the flag follows the anomalies: an answer with any of them is not trustworthy
    for (const bad of [undefined, {}, [null], [{ product_id: P1, code: '0' }], [{ code: 7, msg: 'x' }]]) assert.equal(parse(bad).trustworthy, false, JSON.stringify(bad));
    assert.equal(parse([...okRows([P1]), ...okRows([P1])]).duplicateIds[0], P1);
    assert.equal(parse(okRows([P1, P2, P3])).extraIds[0], P3);
    assert.equal(parse(okRows([P1])).missingIds[0], P2, 'a product the non-empty list does not mention');
    assert.equal(parse([]).anomalies.length, 0, 'an empty list is not an anomaly: the read-back decides');
    assert.equal(parse(okRows([P1]), [P1]).trustworthy, true);
});

test('the result and stderr carry no cookie, token, header or account id; the request in the result has no headers', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], fresh());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.match(r.json().requestContentType, /application\/x-www-form-urlencoded/);
});

test('help: says what it is, the platform function, the page transport, the restore and its caveat, the availability, and the outcome words', () => {
    const first = productOffline.help.split('\n')[0];
    assert.match(first, /^dy fxg product-offline — .* \(WRITE: a preview unless --execute\)$/);
    const text = productOffline.help.replace(/\s+/g, ' ');
    for (const word of ['page transport is the way this write was designed for', 'over HTTP it is unverified', 'Not a delete', 'client token this tool does not produce', 'Availability: registered and previewable', 'VERIFIED_SUCCESS', 'STATE_CONFLICT', '--execute', '--agreement']) {
        assert.ok(text.includes(word), word);
    }
});

test('a request that cannot even be built (the builder throws before anything is handed to the transport) is FAILED with notSent — provably nothing was sent — never INDETERMINATE, and nothing counts as a write', async () => {
    const broken = { ...productOffline, run: (opts, ctx) => runShelfCommand({ ...productOffline.SPEC, fields: (ids, op) => { if (op !== null) throw new Error('builder refused its input'); return ids; } }, opts, ctx) };
    const state = fresh();
    const p = offlinePlatform(state);
    const r = await runCli(['fxg', 'product-offline-broken', '--product-id', `${P1},${P2}`, '--execute'], p, { fxg: { ...COMMANDS.fxg, 'product-offline-broken': broken } });
    assert.equal(r.code, 1);
    for (const id of [P1, P2]) {
        assert.equal(item(r, id).outcome, 'FAILED');
        assert.equal(item(r, id).notSent, true);
        assert.match(item(r, id).detail, /the request could not be built or was stopped before sending \(builder refused its input\); nothing was sent/);
    }
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.deepEqual(state.writes, []);
    assert.equal(paths(p).includes(WRITE), false);
    assert.equal(p.closed, p.made);
});

// The same matrix every command of the family runs (test/fxg-shelf-matrix.mjs): the shared behaviours, in one place, for this command as well.
matrix.defineShelfMatrix({
    name: 'product-offline',
    mod: productOffline,
    commands: COMMANDS,
    writePath: '/product/tproduct/batchOffline',
    products: () => new Map([
        [matrix.IDS.A, { status: 0, check_status: 3, name: '测试商品甲' }],
        [matrix.IDS.B, { status: 0, check_status: 3, name: '测试商品乙' }],
        [matrix.IDS.C, { status: 1, check_status: 7, name: '测试商品丙' }],
        [matrix.IDS.D, { status: 0, check_status: 2, name: '测试商品丁' }],
    ]),
    apply: (state, id) => { state.products.get(id).status = 1; },
    isApplied: (state, id) => state.products.get(id).status === 1,
    okAnswer: matrix.okRows,
    listRequired: true,
    hasNoop: true,
    noopText: 'offline',
    hasBlocked: true,
    blockedDetail: /blocked \(the page labels this state 未知 \(status 0, check_status 2\); only a product it labels 售卖中 or 已下架 is handled here\)/,
    staleFrom: null,
    goodFrom: 'on-sale',
    drift: (state, id) => { state.products.get(id).status = 1; },
    driftDetail: /state changed after approval \(approved on-sale, now offline\)/,
    before: 'on-sale',
    after: 'offline',
    restore: (id) => ({ targetId: id, to: 'on-sale', from: 'offline' }),
    reads: { before: [matrix.STOCK], beforeWrite: [], after: [matrix.STOCK] },
    agreementTo: 'offline',
    agreementFrom: 'on-sale',
    badArgv: [
        ['--product-id', matrix.IDS.A, '--from', 'offline'],
        ['--agreement', matrix.agree([{ id: matrix.IDS.A, to: 'on-sale' }])],
    ],
});
