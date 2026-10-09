import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as productCancel from '../src/commands/fxg/product-shelf-cancel.mjs';
import { IN_REVIEW, NOT_IN_REVIEW, SPEC, cancelFields, cancelRequest, reviewText, showExactPublishId } from '../src/commands/fxg/product-shelf-cancel.mjs';
import { DRAFT_IN_REVIEW, DRAFT_STATUS_NAMES, checkGoodsRow, goodsAllTabRequest, lookupGoodsRow, publishIdOf } from '../src/commands/fxg/product-shelf-list.mjs';
import { GOODS_COMMON, recycleBinRequest } from '../src/commands/fxg/product-shelf-common.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, formPairs, identityAnswer, loseConnection, makePlatform, refusedBeforeStart, runCli,
} from './fxg-shelf-helpers.mjs';

// fxg product-publish-cancel (registration-ready; the request and the goods-list read are grade B, never seen on the wire): the matrix of test/write-reference.test.mjs for a write that
// takes ONE target (the page's 「撤销审核」 acts on one product's submission), through the real dispatch (io.commands), a real PageTransport over a fake DevTools connection and a stateful
// fake platform that answers only in shapes the page's code or the captured goods list shows — then what is specific to this command: the literal request, the goods-list reader's
// contract, the states, the single target, the restore that is empty on purpose. Every id, name and number is made up.

const A = '2000000000000000201';
const B = '2000000000000000202';
const C = '2000000000000000203';
const D = '2000000000000000204';
const GONE = '2000000000000000299';
const PUB_A = '3000000000000301';
const PUB_B = '3000000000000302';
const PUB_C = '3000000000000303';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const LIST = 'GET /product/tproduct/list';
const WRITE = 'POST /product/tproduct/cancelPublish';
const COMMANDS = { fxg: { 'product-publish-cancel': productCancel } };

/** A: in review; B: in review; C: not in review (the new version was approved); D: in review but its row records no submission. */
const initial = () => new Map([
    [A, { name: '测试商品甲', status: 0, check_status: 3, draft_status: 2, publish_id: Number(PUB_A), publish_id_str: PUB_A }],
    [B, { name: '测试商品乙', status: 1, check_status: 7, draft_status: 2, publish_id: Number(PUB_B), publish_id_str: PUB_B }],
    [C, { name: '测试商品丙', status: 0, check_status: 3, draft_status: 3, publish_id: Number(PUB_C), publish_id_str: PUB_C }],
    [D, { name: '测试商品丁', status: 0, check_status: 3, draft_status: 2, publish_id: 0, publish_id_str: '0' }],
]);
const fresh = (write = 'ok', extra = {}) => ({ products: initial(), write, writes: [], ...extra });

const listRow = (id, p) => ({
    product_id: id, name: p.name, status: p.status, check_status: p.check_status, draft_status: p.draft_status, publish_id: p.publish_id, publish_id_str: p.publish_id_str,
    is_prize: false, operations: [{ name: '编辑', key: 'edit', status: 'enable', reason: '' }],
});

/** The goods list of the fake: the 全部 tab, asked for by product_id[]. A product that was withdrawn to a draft (`state.gone`) is no longer listed. */
function listAnswer(url, state) {
    if (url.searchParams.get('tab') !== 'all') return answered(url.href, { code: 999, msg: `this fake only knows the 全部 tab, not ${url.searchParams.get('tab')}` });
    const ids = url.searchParams.getAll('product_id[]');
    const rows = ids.filter((id) => state.products.has(id) && !(state.gone ?? new Set()).has(id)).map((id) => listRow(id, state.products.get(id)));
    return answered(url.href, { st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 10 });
}

/**
 * The cancel endpoint of the fake. `state.write` decides what it does: ok (applies it, answers a business success with an empty data), ok-list (the same with the per-product list
 * the batch calls answer with), ignored (accepts, applies nothing), named-failure (a list that names the product as failed), refuse (a business refusal), lost, lost-unapplied, empty,
 * wall, login, server-error, not-started, token-login, token-wall, not-a-list, no-data, empty-list, bad-rows, stranger, twice, huge-id, gone (applies it and the product leaves the list).
 * It refuses a publish id that is not the product's own (the fake is what the page's request is checked against).
 */
function cancelAnswer(state, { url, headers, body }) {
    const pairs = formPairs(body);
    const fields = Object.fromEntries(pairs);
    state.writes.push({ query: [...url.searchParams], pairs, body, fields, contentType: headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] });
    const product = state.products.get(fields.product_id);
    const wrongId = product === undefined || product.publish_id_str !== fields.publish_id;
    const apply = () => { if (!wrongId) product.draft_status = 1; };
    const ok = (data) => answered(url.href, { code: 0, msg: 'success', ...(data === undefined ? {} : { data }) });
    const rows = [{ product_id: fields.product_id, code: 0, msg: '' }];
    switch (state.write) {
        case 'ok': apply(); return ok({});
        case 'ok-list': apply(); return ok(rows);
        case 'ignored': return ok({});
        case 'named-failure': return ok([{ product_id: fields.product_id, code: 5001, msg: `审核已完成，无法终止 ${state.shop ?? SHOP}` }]);
        case 'refuse': return answered(url.href, { code: 40001, msg: `终止发布失败 ${state.shop ?? SHOP}` });
        case 'lost': apply(); return loseConnection();
        case 'lost-unapplied': return loseConnection();
        case 'empty': apply(); return answered(url.href, null, { text: '' });
        case 'wall': return answered(url.href, {}, { status: 429 });
        case 'login': return answered(url.href, LOGIN_ANSWER);
        case 'server-error': apply(); return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
        case 'not-started': return refusedBeforeStart;
        case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
        case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
        case 'not-a-list': apply(); return ok({ result: 'done' });
        case 'no-data': apply(); return ok();
        case 'empty-list': apply(); return ok([]);
        case 'bad-rows': apply(); return ok([null, { product_id: fields.product_id, code: '0' }]);
        case 'stranger': apply(); return ok([...rows, { product_id: D, code: 0, msg: '' }]);
        case 'twice': apply(); return ok([...rows, ...rows]);
        case 'huge-id': apply(); return answered(url.href, null, { text: `{"code":0,"msg":"success","data":[{"product_id":${fields.product_id},"code":0,"msg":""}]}` });
        case 'gone': apply(); (state.gone ??= new Set()).add(fields.product_id); return ok({});
        default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
    }
}

const worldHandler = (state) => {
    let reads = 0;
    return async ({ url, body, headers }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/product/tproduct/cancelPublish') return cancelAnswer(state, { url, headers, body });
        reads += 1;
        if (state.wallAfter !== undefined && reads > state.wallAfter) return answered(url.href, {}, { status: 429 });
        state.onRead?.(url, reads);
        if (url.pathname === '/product/tproduct/list') return listAnswer(url, state);
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    };
};
const world = (state) => makePlatform(worldHandler(state));
const go = async (argv, state, { env } = {}) => {
    const p = world(state);
    const r = await runCli(['fxg', 'product-publish-cancel', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-/);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const writesSent = (p) => paths(p).filter((x) => x === WRITE).length;
const ids = (id) => ['--product-id', id];
const agree = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cancel-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

test('the fixture tells its fields apart: A, B are in review, C is not, D records no submission; every product has its own name and publish id', () => {
    const products = initial();
    assert.equal(new Set([...products.values()].map((p) => p.name)).size, 4);
    assert.equal(new Set([...products.values()].map((p) => p.publish_id_str)).size, 4);
    assert.deepEqual([...products.values()].map((p) => p.draft_status), [2, 2, 3, 2]);
    for (const p of [...products.values()].slice(0, 3)) assert.equal(String(p.publish_id), p.publish_id_str);
    assert.equal(products.has(GONE), false);
    assert.equal(DRAFT_IN_REVIEW, 2);
});

test('a preview reads the product and writes nothing: one list read, no write request, exit 0, the current and requested state side by side, the request a run would send, the submission it names', async () => {
    const { r, p, state } = await go(ids(A), fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [LIST], 'reads only');
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], [IN_REVIEW, NOT_IN_REVIEW, 'PREVIEW']);
    assert.equal(res.items[0].targetKind, 'product_id');
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, '/product/tproduct/cancelPublish');
    assert.deepEqual(res.request.query, { appid: '1', _bid: 'ffa_goods' });
    assert.equal(res.request.body.product_id, A);
    assert.equal(res.request.body.publish_id, PUB_A, 'the printed request is the request a run sends: the exact publish id of the submission it would withdraw (the base would print <digits>)');
    assert.deepEqual(res.submissions, [{ productId: A, draftStatus: 2, draftStatusName: '草稿审核中', publishId: PUB_A }]);
    assert.match(res.note, /nothing was written; add --execute/);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.match(res.note, /This withdraws the submission of the product's new version \(终止发布\); it deletes nothing and does not take the product off the shelf/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.equal(res.platformFunction.startsWith('商品管理 › 撤销审核 / 终止发布'), true);
    assert.equal(res.transport.platformRequests, 1);
    noSecrets(r);
});

test('a real write: identity first, the read, ONE write, the read-back — VERIFIED_SUCCESS; the restore is empty on purpose and says so', async () => {
    const { r, p, state } = await go([...ids(A), '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, LIST, WRITE, LIST]);
    assert.equal(writesSent(p), 1);
    assert.equal(state.writes.length, 1);
    assert.equal(state.products.get(A).draft_status, 1, 'the fake platform applied it');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, NOT_IN_REVIEW);
    assert.deepEqual(res.restore, [], 'not restorable: the run\'s restore is empty');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.match(r.err, /restore is empty on purpose/);
    assert.match(res.undo, /not restorable by this tool: a withdrawn submission is submitted again by publishing the product from the page/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.equal(p.ledger.filter((l) => l.purpose === 'write').length, 1, 'the ledger tells the one write from the reads');
    assert.equal(p.ledger[0].purpose, 'identity-precheck');
    assert.match(res.note, /each target has its own outcome/);
    noSecrets(r);
});

test('request fidelity: the request a run sends is, literally, the one the page code builds — POST, form body { product_id, publish_id } with the exact publish_id_str, appid and _bid in query and body, the content type of a string body, nothing else', async () => {
    const { r, p, state } = await go([...ids(A), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const sent = p.requests.find((x) => x.method === 'POST');
    const url = new URL(sent.url);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/cancelPublish?appid=1&_bid=ffa_goods');
    assert.equal(sent.body, `product_id=${A}&publish_id=${PUB_A}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    assert.deepEqual(state.writes[0].pairs, [['product_id', A], ['publish_id', PUB_A], ['appid', '1'], ['_bid', 'ffa_goods']]);
    for (const added of ['product_ids[]', 'channel_type', 'operation_id', '__token', '_lid', 'a_bogus', 'request_extra', '_signError']) {
        assert.equal(state.writes[0].fields[added], undefined, added);
        assert.equal(url.searchParams.has(added), false, added);
    }
    const built = cancelRequest(SITES.fxg, A, PUB_A);
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.equal(built.method, 'POST');
    assert.deepEqual(built.headers, sent.headers);
    assert.deepEqual(cancelFields(A, PUB_A), { product_id: A, publish_id: PUB_A, ...GOODS_COMMON });
    assert.deepEqual(Object.keys(r.json().request.body), ['product_id', 'publish_id', 'appid', '_bid']);
});

test('the request the page makes is the one built here, for ids the page\'s own encoder would write differently from a naive join: the ids are text, never numbers', () => {
    // a publish id above 2^53 is SYNTHETIC here: none of the 18 captured rows has one (all are exact 16-digit numbers); this pins the reasoning about the page's code, not anything seen on real data
    const big = cancelRequest(SITES.fxg, '2000000000000000201', '9999999999999999999');
    assert.equal(big.body, 'product_id=2000000000000000201&publish_id=9999999999999999999&appid=1&_bid=ffa_goods', 'an id above 2^53 stays exact: it is text all the way');
    assert.throws(() => SPEC.fields(['1'], null, []), /names one product and its publish id/);
    assert.throws(() => SPEC.fields(['1'], null, [{ id: '1', data: { publishId: null } }]), /names one product and its publish id/);
    assert.throws(() => SPEC.fields(['1', '2'], null, [{ id: '1', data: { publishId: '5' } }, { id: '2', data: { publishId: '6' } }]), /names one product and its publish id/);
    assert.deepEqual(SPEC.fields(['1'], null, [{ id: '1', data: { publishId: '5' } }]), { product_id: '1', publish_id: '5', ...GOODS_COMMON });
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const { r, p, state } = await go([...ids(A), '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.products.get(A).draft_status, 2);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go([...ids(A), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the states: a product that is not in review is NO_CHANGE_NEEDED and nothing is sent; one the list does not hold is never sent; one whose row records no submission is blocked and never sent', async () => {
    const noop = await go([...ids(C), '--execute'], fresh());
    assert.equal(noop.r.code, 0, noop.r.err);
    assert.equal(item(noop.r, C).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(noop.r, C).currentValue, NOT_IN_REVIEW);
    assert.equal(noop.r.json().overall, 'NO_CHANGE');
    assert.deepEqual(paths(noop.p), [LIST], 'nothing was sent, not even a read-back');
    assert.deepEqual(noop.r.json().submissions, [{ productId: C, draftStatus: 3, draftStatusName: '草稿审核通过', publishId: PUB_C }]);
    const gone = await go([...ids(GONE), '--execute'], fresh());
    assert.equal(gone.r.code, 1);
    assert.equal(item(gone.r, GONE).outcome, 'FAILED');
    assert.equal(item(gone.r, GONE).unlocated, true);
    assert.equal(item(gone.r, GONE).notSent, true);
    assert.match(item(gone.r, GONE).detail, /the goods list \(tab 全部\) holds no such product; nothing is sent for it/);
    assert.deepEqual(gone.state.writes, []);
    assert.deepEqual(gone.r.json().submissions, [], 'nothing was found for it, so no submission is named');
    const blocked = await go([...ids(D), '--execute'], fresh());
    assert.equal(blocked.r.code, 1);
    assert.equal(item(blocked.r, D).outcome, 'FAILED');
    assert.equal(item(blocked.r, D).blocked, true);
    assert.equal(item(blocked.r, D).notSent, true);
    assert.match(item(blocked.r, D).detail, /the row reads in review \(draft_status 2\) but records no submission to withdraw \(publish_id_str is "0", not a positive whole number\)/);
    assert.deepEqual(blocked.state.writes, []);
    assert.equal(blocked.r.json().platformWrites, 0);
    assert.equal(blocked.state.products.get(D).draft_status, 2);
});

test('the approved state: --from in-review that holds goes through; one that no longer holds is STATE_CONFLICT when the product is still to be written, and a drift between the read and the send is caught by the re-read', async () => {
    const good = await go([...ids(A), '--from', 'in-review', '--execute'], fresh());
    assert.equal(good.r.code, 0, good.r.err);
    assert.deepEqual(paths(good.p), [LIST, LIST, WRITE, LIST], 'the read, the conflict re-read just before the send, the write, the read-back');
    assert.equal(item(good.r).outcome, 'VERIFIED_SUCCESS');
    // the new version was decided (approved) between the read and the send: the guarded target is not written over
    const moving = fresh('ok');
    let n = 0;
    moving.onRead = () => { n += 1; if (n === 2) moving.products.get(A).draft_status = 3; };
    const drifted = await go([...ids(A), '--from', 'in-review', '--execute'], moving);
    assert.equal(drifted.r.code, 1);
    assert.equal(item(drifted.r).outcome, 'STATE_CONFLICT');
    assert.match(item(drifted.r).detail, /state changed after approval \(approved in-review, now not-in-review\); skipped rather than overwriting it/);
    assert.equal(writesSent(drifted.p), 0, 'nothing was written');
    assert.deepEqual(drifted.state.writes, []);
    // a preview with a baseline that no longer holds shows nothing to do, not a conflict: a product that is not in review needs no change
    const already = await go([...ids(C), '--from', 'in-review'], fresh());
    assert.equal(already.r.code, 0);
    assert.equal(item(already.r, C).outcome, 'NO_CHANGE_NEEDED');
    // drift the other way in a preview: the product reads in review and the approved state names it — no conflict
    const preview = await go([...ids(A), '--from', 'in-review'], fresh());
    assert.equal(preview.r.code, 0);
    assert.equal(item(preview.r).outcome, 'PREVIEW');
});

test('the platform names the product as failed in a per-product list: FAILED with its words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go([...ids(A), '--execute'], fresh('named-failure'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /^审核已完成，无法终止 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(state.products.get(A).draft_status, 2);
    assert.equal(writesSent(p), 1);
    assert.deepEqual(r.json().restore, []);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('an answer the page never reads: an object, no data, an empty list or the per-product list are all only "accepted" and the read-back makes it VERIFIED; a list that is malformed, names a stranger or repeats the product is never a success by itself', async () => {
    for (const mode of ['ok', 'ok-list', 'not-a-list', 'no-data', 'empty-list']) {
        const { r } = await go([...ids(A), '--execute'], fresh(mode));
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', mode);
    }
    for (const mode of ['bad-rows', 'stranger', 'twice']) {
        const { r, state } = await go([...ids(A), '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(state.writes.length, 1, mode);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(item(r).detail, /structurally inconsistent|did not attribute/, mode);
    }
});

test('an id the platform sends as a number too large to be read exactly cannot be attributed: INDETERMINATE, no read-back is trusted, exit 1', async () => {
    const { r, p } = await go([...ids(A), '--execute'], fresh('huge-id'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the answer could not be read/);
    assert.equal(paths(p).at(-1), WRITE, 'no read-back after an unreadable answer');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go([...ids(A), '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 终止发布失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writesSent(p), 1, 'never retried');
    assert.equal(state.products.get(A).draft_status, 2);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost after the platform applied it: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent; lost and not applied: INDETERMINATE, counted', async () => {
    const lost = await go([...ids(A), '--execute'], fresh('lost'));
    assert.equal(lost.state.products.get(A).draft_status, 1, 'the fake platform did apply it');
    assert.equal(lost.r.code, 1);
    assert.equal(item(lost.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.r.err, /OUTCOME_UNKNOWN/);
    assert.equal(writesSent(lost.p), 1);
    assert.equal(lost.r.json().platformWrites, 1);
    assert.deepEqual(lost.r.json().restore, [], 'no restore is promised even for a write that may have gone out');
    const unapplied = await go([...ids(A), '--execute'], fresh('lost-unapplied'));
    assert.equal(unapplied.r.code, 1);
    assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
    assert.notEqual(item(unapplied.r).notSent, true, 'never "not sent"');
    assert.equal(unapplied.r.json().platformWrites, 1);
    assert.equal(unapplied.state.products.get(A).draft_status, 2);
    assert.equal(writesSent(unapplied.p), 1);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go([...ids(A), '--execute'], fresh('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go([...ids(A), '--execute'], fresh('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still reads in review), exit 1', async () => {
    const { r } = await go([...ids(A), '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, IN_REVIEW);
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('the product leaves the goods list after the platform accepted the cancel (a first submission withdrawn may become a draft): ACCEPTED_UNVERIFIED — a read that finds nothing is never a success', async () => {
    const { r } = await go([...ids(A), '--execute'], fresh('gone'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, null);
    assert.match(item(r).detail, /a later read reported no value for the field this write changed/);
    assert.match(r.json().readBackLimit, /a product that left the list \(a first submission withdrawn may become a draft\) is ACCEPTED_UNVERIFIED, not a success/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go([...ids(A), '--execute'], fresh('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go([...ids(A), '--execute'], fresh('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(login.r.json().stop.requestSent, true);
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the write was sent, the row says the read stopped, exit 76; a wall met by the pre-read stops before anything is written', async () => {
    const state = fresh('ok', { wallAfter: 1 });
    const { r, p } = await go([...ids(A), '--execute'], state);
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.equal(writesSent(p), 1);
    const early = fresh('ok', { wallAfter: 0 });
    const before = await go([...ids(A), '--execute'], early);
    assert.equal(before.r.code, 76);
    assert.deepEqual(early.writes, []);
    assert.equal(paths(before.p).includes(WRITE), false);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1; the anti-forgery token step stops it: a login page is 77, a wall is 76, and the write was NOT sent', async () => {
    const { r } = await go([...ids(A), '--execute'], fresh('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    const login = await go([...ids(A), '--execute'], fresh('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go([...ids(A), '--execute'], fresh('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
});

test('a written agreement with the one target (the run takes one): it is written; an agreement that lists two is a usage error before anything is made', async () => {
    const { r, state } = await go(['--agreement', agree([{ id: A, to: NOT_IN_REVIEW, from: IN_REVIEW }]), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.writes.length, 1);
    const two = world(fresh());
    const bad = await runCli(['fxg', 'product-publish-cancel', '--agreement', agree([{ id: A, to: NOT_IN_REVIEW }, { id: B, to: NOT_IN_REVIEW }])], two, COMMANDS);
    assert.equal(bad.code, 2);
    assert.match(bad.err, /the agreement lists 2 targets; this write takes at most 1 at a time/);
    assert.equal(two.made, 0);
    assert.equal(two.requests.length, 0);
});

test('one product per run: --product-id with two ids is a usage error before a transport is made (the page cancels one submission at a time and the base reads one answer per run)', async () => {
    const p = world(fresh());
    const r = await runCli(['fxg', 'product-publish-cancel', '--product-id', `${A},${B}`, '--execute'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--product-id names 2 ids; this write takes at most 1 at a time/);
    assert.equal(p.made, 0);
    assert.equal(p.requests.length, 0);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const cases = [
        [], ['--from', 'in-review'], ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', `${A},${A}`],
        ['--product-id', 'constructor'], ['--product-id', '__proto__'], ['--product-id', 'toString'],
        ['--product-id', A, '--from', ''], ['--product-id', A, '--from', '__proto__'], ['--product-id', A, '--from', 'constructor'], ['--product-id', A, '--from', 'nonsense'],
        ['--product-id', A, '--from', 'not-in-review'], ['--product-id', A, '--from', 'PROTOTYPE'],
        ['--product-id', A, '--transport', 'http'], ['--product-id', A, '--transport', 'http', '--session-file', '/x'], ['--product-id', A, '--session-file', '/x'],
        ['--agreement', '/nonexistent/agreement.json'],
        ['--agreement', agree([{ id: A, to: 'nonsense' }])], ['--agreement', agree([{ id: A, to: 'in-review' }])], ['--agreement', agree([{ id: A, to: NOT_IN_REVIEW, from: 'nonsense' }])],
        ['--agreement', agree([{ id: A, to: 7 }])], ['--agreement', agree([{ id: A, to: NOT_IN_REVIEW, from: 5 }])],
        ['--agreement', agree([{ id: A, to: NOT_IN_REVIEW }]), '--product-id', A], ['--agreement', agree([{ id: A, to: NOT_IN_REVIEW }]), '--from', 'in-review'],
        ['--product-id', A, '--execute=maybe'], ['--product-id', A, '--bogus'], ['--product-id', A, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'],
    ];
    for (const argv of cases) {
        const p = world(fresh());
        const r = await runCli(['fxg', 'product-publish-cancel', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 120)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 120));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 120)}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = world(fresh());
    const r = await runCli(['fxg', 'product-publish-cancel', '--product-id', A, '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await runCli(['fxg', 'product-publish-cancel', '--product-id', A], world(fresh()), COMMANDS, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.code, 0);
});

test('the result and stderr carry no cookie, token, header or account id; the request in the result has no headers; the result says what the request lacks of the page\'s own', async () => {
    const { r, p } = await go([...ids(A), '--execute'], fresh());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.match(r.json().requestContentType, /application\/x-www-form-urlencoded/);
    assert.equal(r.json().evidence.grade, 'B');
    const lacking = r.json().evidence.notSent;
    assert.match(lacking, /__token and _lid \(query and body\)/);
    assert.match(lacking, /X-TT-From-Appid \/ -End \/ -Page \/ -Version request headers/);
    const help = productCancel.help.replace(/\s+/g, ' ');
    assert.match(help, /Not sent, unlike the page's own request: the request class's __token and _lid \(query and body\) and its X-TT-From-Appid \/ -End \/ -Page \/ -Version headers/);
    const sent = p.requests.find((x) => x.method === 'POST');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']], 'nothing but the content type is set on the request');
    assert.equal(new URL(sent.url).searchParams.has('__token'), false);
    assert.doesNotMatch(sent.body, /__token|_lid/);
});

test('the reads before a write and the transports: every run closes what it made — a result, a platform refusal, a login answer, a wall, a usage error (the go() helper asserts closed === made for each)', async () => {
    for (const write of ['ok', 'refuse', 'login', 'wall', 'lost', 'empty', 'not-started', 'token-login']) await go([...ids(A), '--execute'], fresh(write));
    const p = world(fresh());
    await runCli(['fxg', 'product-publish-cancel', '--product-id', 'abc'], p, COMMANDS);
    assert.equal(p.made, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// The goods-list reader: the request and the contract of the row

const SITE = SITES.fxg;
const row = (extra = {}) => ({
    product_id: A, status: 0, check_status: 3, draft_status: 2, publish_id: Number(PUB_A), publish_id_str: PUB_A, ...extra,
});
const page = (rows, extra = {}) => ({ st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 10, ...extra });

test('the goods list request for the 全部 tab, literally: the form defaults of the captured on-sale request, the tab\'s own parameters from the page\'s `ec`, the search id as product_id[]', () => {
    const request = goodsAllTabRequest(SITE, A);
    assert.equal(request.method, 'GET');
    assert.equal(request.body, null);
    const url = new URL(request.url);
    assert.equal(`${url.origin}${url.pathname}`, 'https://fxg.jinritemai.com/product/tproduct/list');
    assert.deepEqual([...url.searchParams], [
        ['page', '0'], ['pageSize', '10'], ['draft_status', '0'], ['tab', 'all'], ['business_type', '4'], ['is_online', '1'], ['not_for_sale_search_type', '1'], ['from_mng', '1'],
        ['order_field', 'audit_time'], ['sort', 'desc'], ['product_id[]', A], ['appid', '1'], ['_bid', 'ffa_goods'],
    ]);
    for (const absent of ['check_status', 'status', 'is_offline', 'is_forbidden', '__token', '_lid', 'a_bogus', 'comment_percent', 'group_id', 'sku_type', 'supply_status', 'need_auto_rectify_info', 'need_pay_no_stock_skus']) {
        assert.equal(url.searchParams.has(absent), false, absent);
    }
    assert.deepEqual(request.headers, []);
    // no search: the tab's first page; a page and a size are the caller's
    const plain = new URL(goodsAllTabRequest(SITE, null, { page: 3, pageSize: 20 }).url);
    assert.equal(plain.searchParams.has('product_id[]'), false);
    assert.deepEqual([plain.searchParams.get('page'), plain.searchParams.get('pageSize')], ['3', '20']);
    // next to the recycle bin's request (same list, same defaults): they differ only in the tab's own parameters
    const bin = new URL(recycleBinRequest(SITE, A).url);
    const diff = [];
    for (const key of new Set([...url.searchParams.keys(), ...bin.searchParams.keys()])) {
        if (url.searchParams.get(key) !== bin.searchParams.get(key)) diff.push(key);
    }
    assert.deepEqual(diff.sort(), ['check_status', 'from_mng', 'is_online', 'status', 'tab'], 'the tab, is_online, from_mng and the two status filters of the recycle bin');
});

test('the goods list row of one product: null for an empty list with total 0, the row of the product asked for otherwise — and only in the shape the captured rows have', () => {
    assert.equal(lookupGoodsRow(page([]), A), null);
    const found = lookupGoodsRow(page([row()]), A);
    assert.equal(found.product_id, A);
    assert.equal(found.draft_status, 2);
    // the product among others (the filter was not honoured but the product is there): the row is picked by its id
    assert.equal(lookupGoodsRow(page([row({ product_id: B, publish_id: Number(PUB_B), publish_id_str: PUB_B }), row()]), A).product_id, A);
    // a publish id above 2^53 (SYNTHETIC: no captured row is that large — the 18 captured rows are exact 16-digit numbers): the number is rounded, the text is exact; they cannot be compared and are not
    const huge = lookupGoodsRow(page([row({ publish_id: 9999999999999999999, publish_id_str: '9999999999999999999' })]), A);
    assert.equal(publishIdOf(huge), '9999999999999999999');
    // a product id that arrives as a safe JSON number is compared as text and then refused as not text (an id above 2^53 is only exact as text)
    assert.throws(() => lookupGoodsRow(page([row({ product_id: Number(A.slice(0, 10)) })]), A.slice(0, 10)), /SCHEMA_MISMATCH.*product_id is not a string/);
});

test('the goods list answer breaks its contract: SCHEMA_MISMATCH for a list that is missing or not a list, a row without an id, a malformed or contradicting total, the product missing among others (the filter may not have been honoured), the product twice, and every field of the row that a captured row has', () => {
    const bad = (json, id = A) => assert.throws(() => lookupGoodsRow(json, id), (err) => err.code === 'SCHEMA_MISMATCH' && err.exitCode === 1, JSON.stringify(json).slice(0, 100));
    bad({ st: 0, code: 0 });
    bad({ data: {}, total: 0 });
    bad({ data: 'x', total: 0 });
    bad({ data: null, total: 0 });
    bad(page([row(), { name: 'no id' }]));
    bad(page([row(), null]));
    bad(page([row()], { total: 'many' }));
    bad(page([row()], { total: -1 }));
    bad(page([row()], { total: undefined }));
    bad(page([row(), row({ product_id: B })], { total: 1 }));
    bad(page([], { total: 3 }));
    bad(page([row({ product_id: B })]));
    bad(page([row(), row()], { total: 2 }));
    for (const field of ['status', 'check_status', 'draft_status']) {
        bad(page([row({ [field]: undefined })]));
        bad(page([row({ [field]: '2' })]));
        bad(page([row({ [field]: 2.5 })]));
        bad(page([row({ [field]: null })]));
    }
    bad(page([row({ publish_id: undefined })]));
    bad(page([row({ publish_id: PUB_A })]));
    bad(page([row({ publish_id: 1.5 })]));
    bad(page([row({ publish_id_str: undefined })]));
    bad(page([row({ publish_id_str: Number(PUB_A) })]));
    bad(page([row({ publish_id_str: null })]));
    bad(page([row({ publish_id: Number(PUB_B) })]));
    // an id above 2^53 (SYNTHETIC, never seen on a real row) cannot be compared with its text, so the text is the only thing that names the submission: without it (missing, or not text) the row is a mismatch, never "no submission"
    const unsafe = { publish_id: 9999999999999999999, publish_id_str: '9999999999999999999' };
    assert.equal(publishIdOf(lookupGoodsRow(page([row(unsafe)]), A)), '9999999999999999999');
    bad(page([row({ ...unsafe, publish_id_str: undefined })]));
    bad(page([row({ ...unsafe, publish_id_str: 9999999999999999999 })]));
    bad(page([row({ ...unsafe, publish_id_str: null })]));
    // the checks the write and the read-back share
    assert.throws(() => checkGoodsRow({ ...row(), draft_status: '2' }, 'x'), /"draft_status" is missing or not a whole number/);
    assert.throws(() => checkGoodsRow({ ...row(), publish_id: Number(PUB_B) }, 'x'), /name different ids/);
    // a row that records no submission (publish_id 0 with an empty text or "0") is a shape it may have: it is not a mismatch, it is "no submission to withdraw"; any other text next to a 0 is not a shape anyone has seen
    for (const empty of ['', '0']) assert.equal(publishIdOf(lookupGoodsRow(page([row({ publish_id: 0, publish_id_str: empty })]), A)), null, JSON.stringify(empty));
    for (const odd of ['007', '-5', 'abc', ' 12 ', '00']) bad(page([row({ publish_id: 0, publish_id_str: odd })]));
    // a number that is not positive is no submission either, and a positive one must read the same as its text
    assert.equal(publishIdOf(lookupGoodsRow(page([row({ publish_id: -1, publish_id_str: '-1' })]), A)), null);
    bad(page([row({ publish_id: 0, publish_id_str: PUB_A })]));
    bad(page([row({ publish_id: Number(PUB_A), publish_id_str: '0' })]));
});

test('the states and their names: in-review is draft_status 2 and nothing else; the names are the page\'s own enum (420.692e619a.js module 30392 export Xy: 0 初始化 … 4 草稿审核驳回), a number it has no name for is given none (and a prototype key is no number)', () => {
    assert.equal(reviewText({ draft_status: 2 }), IN_REVIEW);
    for (const n of [0, 1, 3, 4, 5, 6, 7, -2, 99]) assert.equal(reviewText({ draft_status: n }), NOT_IN_REVIEW, String(n));
    // the page's own enum, not the list filter's labels (待提交 / 待审核 / 审核通过 / 审核不通过, and 0 全部 = "no filter"): 0 is a member of the enum, so a row may read it
    assert.deepEqual(DRAFT_STATUS_NAMES, { 0: '初始化', 1: '草稿待提交', 2: '草稿审核中', 3: '草稿审核通过', 4: '草稿审核驳回' });
    for (const filterLabel of ['全部', '待提交', '待审核', '审核通过', '审核不通过']) assert.equal(Object.values(DRAFT_STATUS_NAMES).includes(filterLabel), false, `${filterLabel} is a filter label, not the enum's name`);
    assert.equal(Object.isFrozen(DRAFT_STATUS_NAMES), true);
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.equal(Object.hasOwn(DRAFT_STATUS_NAMES, key), false, key);
});

test('a product with an unnamed draft_status (a number the page has no name for) is shown with its number and no invented name; it is not in review and needs no change', async () => {
    const state = fresh('ok');
    state.products.get(C).draft_status = 9;
    const { r } = await go([...ids(C)], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().submissions, [{ productId: C, draftStatus: 9, draftStatusName: null, publishId: PUB_C }]);
    assert.equal(item(r, C).outcome, 'NO_CHANGE_NEEDED');
});

test('a row that reads draft_status 0 (the page\'s enum calls it 初始化; the list filter\'s 全部 is "no filter", not a row value) is named by the page\'s enum, is not in review and needs no change', async () => {
    const state = fresh('ok');
    state.products.get(C).draft_status = 0;
    const { r } = await go([...ids(C), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().submissions, [{ productId: C, draftStatus: 0, draftStatusName: '初始化', publishId: PUB_C }]);
    assert.equal(item(r, C).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(state.writes, []);
});

test('the request the result prints is the request that is sent: the exact publish id, in a run and in a run that goes wrong (the preview is asserted in the first test) — the base masks long digit runs, and the submission id is put back for the one product it was read for', async () => {
    const run = await go([...ids(A), '--execute'], fresh());
    assert.equal(run.r.code, 0, run.r.err);
    const sentFields = run.state.writes[0].fields;
    assert.deepEqual(run.r.json().request.body, { product_id: sentFields.product_id, publish_id: sentFields.publish_id, appid: 1, _bid: 'ffa_goods' }, 'the printed body and the sent body say the same');
    assert.equal(run.r.json().request.body.publish_id, PUB_A);
    assert.match(run.r.json().note, /request: what was sent\./);
    // a refusal and a lost answer: the request that was about to go out is still the one printed, exactly
    for (const write of ['refuse', 'lost', 'empty']) {
        const bad = await go([...ids(A), '--execute'], fresh(write));
        assert.equal(bad.r.json().request.body.publish_id, bad.state.writes[0].fields.publish_id, write);
        assert.equal(bad.r.json().request.body.publish_id, PUB_A, write);
    }
    // every other digit run the base prints stays masked: nothing but the submission id of this one product is put back
    assert.equal(run.r.json().request.query.appid, '1');
    assert.doesNotMatch(JSON.stringify(run.r.json().request), new RegExp(SHOP));
    // a block (D records no submission) sends nothing and prints no request
    const blocked = await go([...ids(D)], fresh());
    assert.equal(blocked.r.json().request, undefined);
});

test('showExactPublishId puts the submission id back only where it belongs: the one product whose row it was read from, as digits, into a masked publish_id — and never invents a request', () => {
    const masked = () => ({ request: { method: 'POST', path: '/x', body: { product_id: A, publish_id: '<digits>', appid: 1, _bid: 'ffa_goods' } }, submissions: [{ productId: A, draftStatus: 2, draftStatusName: '草稿审核中', publishId: PUB_A }] });
    const a = showExactPublishId(masked());
    assert.equal(a.request.body.publish_id, PUB_A);
    assert.deepEqual(Object.keys(a.request.body), ['product_id', 'publish_id', 'appid', '_bid'], 'the order of the keys is the page\'s');
    // another product's row: left alone
    const other = masked();
    other.submissions[0].productId = B;
    assert.equal(showExactPublishId(other).request.body.publish_id, '<digits>');
    // two submissions (this command takes one target): left alone
    const two = masked();
    two.submissions.push({ ...two.submissions[0], productId: B });
    assert.equal(showExactPublishId(two).request.body.publish_id, '<digits>');
    // a submission id that is not digits as the reader checks them (publishIdOf): left alone
    for (const bad of [null, undefined, '', '0', '007', '-5', 'abc', ' 12 ', 12, PUB_A + 'x']) {
        const r = masked();
        r.submissions[0].publishId = bad;
        assert.equal(showExactPublishId(r).request.body.publish_id, '<digits>', JSON.stringify(bad));
    }
    // no request, no body, no submissions, a body whose publish_id is not text: nothing to do, and nothing is invented
    for (const r of [{}, { submissions: [] }, { request: { method: 'POST', path: '/x' }, submissions: masked().submissions }, { request: { body: null }, submissions: masked().submissions }, { request: masked().request }]) {
        assert.deepEqual(showExactPublishId(structuredClone(r)), r);
    }
    const numeric = masked();
    numeric.request.body.publish_id = 5;
    assert.equal(showExactPublishId(numeric).request.body.publish_id, 5);
});

test('the pieces fit the base: the plan says one target and no restore, the parse is the lenient one for an answer the page never reads, and every result field the command adds is named', () => {
    assert.equal(SPEC.maxTargets, 1);
    assert.equal(SPEC.restorable, false);
    assert.equal(SPEC.to, NOT_IN_REVIEW);
    assert.deepEqual(SPEC.fromChoices, [IN_REVIEW]);
    assert.equal(SPEC.operationPrefix, null);
    assert.equal(SPEC.path, '/product/tproduct/cancelPublish');
    assert.equal(SPEC.idKind, 'product_id');
    assert.equal(typeof SPEC.resultExtra, 'function');
    assert.equal(Object.isFrozen(SPEC), true);
});

test('help: says what it is (not a delete, not an off-shelf), the page\'s words, that one product is taken per run, that nothing restores it, the page transport, the availability and the outcome words', () => {
    const first = productCancel.help.split('\n')[0];
    assert.match(first, /^dy fxg product-publish-cancel — .* \(WRITE: a preview unless --execute\)$/);
    const text = productCancel.help.replace(/\s+/g, ' ');
    for (const word of [
        'POST /product/tproduct/cancelPublish', '撤销审核', '终止发布', 'not a delete and not an off-shelf', 'ONE product per run', 'draft_status is 2', '草稿审核中 in the page\'s own enum', '待审核 in the list\'s 草稿审核 filter', 'NO_CHANGE_NEEDED',
        'The request shown in the result is the one that is sent, the exact publish_id of the submission included',
        'NOT restorable by this tool', 'a withdrawn submission is submitted again by publishing the product from the page', 'Availability: registered and previewable',
        'page transport is the way this write was designed for', 'VERIFIED_SUCCESS', 'STATE_CONFLICT', '--execute', '--agreement', 'ACCEPTED_UNVERIFIED',
    ]) assert.ok(text.includes(word), word);
    for (const name of ['product-id', 'from', 'agreement', 'execute', 'out', 'no-open', 'transport', 'session-file', 'expect-shop-id']) assert.ok(Object.hasOwn(productCancel.options, name), name);
    assert.equal(Object.hasOwn(productCancel.options, 'operation-id'), false);
});
