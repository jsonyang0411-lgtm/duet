import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as draftDelete from '../src/commands/fxg/create-draft-delete.mjs';
import { draftDeleteFields, draftDeleteRequest, isMissingProduct, parseDraftDeleteAnswer } from '../src/commands/fxg/create-draft-delete.mjs';
import { pageFormEncode } from '../src/commands/fxg/write-common.mjs';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, SOURCE, SOURCE_B, answered, formModel, identityAnswer, loseConnection, makePlatform, payloadOf, refusedBeforeStart, runCli, sourceValues,
} from './fxg-create-helpers.mjs';

// fxg product-draft-delete: the way back of `fxg product-create --mode draft` — the platform's own draft delete (deleteDraft / batchDeleteDraft), a form POST
// with product_ids[] only. The whole matrix of test/write-reference.test.mjs for one DELETE command, through the real dispatch, a real PageTransport over a
// fake DevTools connection, and a stateful fake platform: the form of a product is readable until the draft is deleted, then the platform answers 商品不存在
// (the message the page compares). The answers are the shapes the page's code shows or leaves open (create-draft-delete.mjs header). Every id is made up.

const COMMANDS = { fxg: { 'product-draft-delete': draftDelete } };
const D1 = '3000000000000000601';
const D2 = '3000000000000000602';
const D3 = '3000000000000000603';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const SCHEMA = 'POST /product/tproduct/getSchema';
const WRITE = 'POST /product/tproduct/batchDeleteDraft';
const fresh = (write = 'ok', extra = {}) => ({ drafts: new Set([D1, D2, D3]), write, writes: [], schemaGets: [], ...extra });

const okRows = (ids) => ids.map((id) => ({ product_id: id, code: 0, msg: '' }));
const formBody = (values) => ({
    code: 0, msg: 'success',
    data: { model: formModel(values), actions: [], context: { category_id: '77001', operation_type: 'normal', gray_components: [] }, global: {} },
});

function draftPlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/product/tproduct/getSchema') {
            const { context } = JSON.parse(body);
            state.schemaGets.push(context);
            state.onRead?.(context.product_id, state.schemaGets.filter((c) => c.product_id === context.product_id).length);
            if (state.readAnswer) return state.readAnswer(url, context);
            if (!state.drafts.has(context.product_id)) return answered(url.href, { code: 50001, msg: state.missingText ?? '商品不存在' });
            const out = formBody(sourceValues());
            out.data.context.product_id = context.product_id;
            return answered(url.href, out);
        }
        if (url.pathname === '/product/tproduct/batchDeleteDraft') {
            const pairs = [...new URLSearchParams(body)];
            const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
            state.writes.push({ query: [...url.searchParams], pairs, body, ids, contentType: headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1], url: url.href });
            const apply = (skip = []) => { for (const id of ids) if (!skip.includes(id)) state.drafts.delete(id); };
            switch (state.write) {
                case 'ok': apply(); return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
                case 'ok-nolist': apply(); return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'ok-nodata': apply(); return answered(url.href, { code: 0, msg: 'success' });
                case 'ok-null': apply(); return answered(url.href, { code: 0, msg: 'success', data: null });
                case 'ignored': return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
                case 'named-failure': apply([ids[0]]); return answered(url.href, { code: 0, msg: 'success', data: [{ product_id: ids[0], code: 5001, msg: `草稿正在审核 ${state.shop ?? SHOP}` }, ...okRows(ids.slice(1))] });
                case 'unnamed-failure': apply(); return answered(url.href, { code: 0, msg: 'success', data: [{ code: 5002, msg: 'system busy' }, ...okRows(ids)] });
                case 'bad-rows': apply(); return answered(url.href, { code: 0, msg: 'success', data: [null, { product_id: ids[0], code: '0' }, ...okRows(ids)] });
                case 'stranger': apply(); return answered(url.href, { code: 0, msg: 'success', data: [...okRows(ids), { product_id: '3000000000000000999', code: 0, msg: '' }] });
                case 'twice': apply(); return answered(url.href, { code: 0, msg: 'success', data: [...okRows(ids), ...okRows(ids.slice(0, 1))] });
                case 'huge-id': apply(); return answered(url.href, null, { text: `{"code":0,"msg":"success","data":[{"product_id":${ids[0]},"code":0,"msg":""}]}` });
                case 'refuse': return answered(url.href, { code: 40001, msg: `不是草稿 ${state.shop ?? SHOP}` });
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
const go = async (argv, state = fresh(), { env } = {}) => {
    const p = draftPlatform(state);
    const r = await runCli(['fxg', 'product-draft-delete', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = D1) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const count = (p, what) => paths(p).filter((x) => x === what).length;

test('a preview reads each draft\'s form and writes nothing: readable now, deleted as requested; the request a run would send', async () => {
    const { r, p, state } = await go(['--product-id', `${D1},${D2}`]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [SCHEMA, SCHEMA], 'reads only');
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome, item(r).targetKind], ['form-readable', 'deleted', 'PREVIEW', 'product_id']);
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, '/product/tproduct/batchDeleteDraft');
    assert.deepEqual(res.request.query, { appid: '1', _bid: 'ffa_goods' });
    assert.deepEqual(res.request.body, { product_ids: [D1, D2], appid: 1, _bid: 'ffa_goods' });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.match(res.irreversible, /cannot be taken back/);
    assert.doesNotMatch(r.err, /no identity check was requested/);
});

test('request fidelity: the delete is, literally, the form POST the page\'s wrapper builds — path, query, body, content type — and the reads ask the edit form of each product', async () => {
    const { r, p, state } = await go(['--product-id', `${D1},${D2}`, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => new URL(x.url).pathname === '/product/tproduct/batchDeleteDraft');
    assert.equal(sent.method, 'POST');
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/batchDeleteDraft?appid=1&_bid=ffa_goods');
    assert.equal(sent.body, `product_ids%5B%5D=${D1}&product_ids%5B%5D=${D2}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'request_extra', 'channel_type', 'operation_id']) {
        assert.equal(new URL(sent.url).searchParams.has(added), false, added);
        assert.equal(state.writes[0].pairs.some(([k]) => k === added), false, added);
    }
    // the same request from the exported builders; one id is still an array
    assert.equal(draftDeleteRequest(SITES.fxg, [D1, D2]).body, sent.body);
    assert.equal(draftDeleteRequest(SITES.fxg, [D3]).body, `product_ids%5B%5D=${D3}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(draftDeleteFields([D1]), { product_ids: [D1], appid: 1, _bid: 'ffa_goods' });
    assert.equal(pageFormEncode(draftDeleteFields([D1])), `product_ids%5B%5D=${D1}&appid=1&_bid=ffa_goods`);
    // the reads: the edit form of each draft, publish ids without a shop prefix, the same id before and after
    const asked = state.schemaGets.filter((c) => c.product_id === D1);
    assert.equal(asked.length, 2, 'once before, once after');
    assert.match(asked[0].feature.session_publish_id, /^1790000000000\d{2}$/);
    assert.deepEqual(asked[0], { product_id: D1, feature: { session_publish_id: asked[0].feature.session_publish_id } });
    assert.equal(asked[1].feature.session_publish_id, asked[0].feature.session_publish_id);
});

test('a real write: identity first, every draft read, ONE delete, every draft read again — VERIFIED_SUCCESS only where the form is gone; no way back, and the run says so on purpose', async () => {
    const { r, p, state } = await go(['--product-id', `${D1},${D2}`, '--execute', '--expect-shop-id', SHOP]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, SCHEMA, SCHEMA, WRITE, SCHEMA, SCHEMA]);
    assert.equal(state.writes.length, 1);
    assert.deepEqual(state.writes[0].ids, [D1, D2]);
    assert.equal([...state.drafts].sort().join(), D3);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, null, 'the form is gone');
    assert.deepEqual(res.restore, [], 'a deleted draft cannot be taken back');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 6);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request', 'request']);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP), 'no shop id on the terminal');
});

test('another login: exit 79 and NOTHING else is sent — not the reads, not the delete', async () => {
    const { r, p, state } = await go(['--product-id', D1, '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.drafts.has(D1), true);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--product-id', D1, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('a product the platform says 商品不存在 for is not found and never sent; the others go; a message that only ENDS in the platform\'s words with more before it is not "not found"', async () => {
    const { r, p, state } = await go(['--product-id', `${D1},3000000000000000699,${D2}`, '--execute']);
    assert.equal(r.code, 1);
    assert.equal(item(r, '3000000000000000699').outcome, 'FAILED');
    assert.equal(item(r, '3000000000000000699').unlocated, true);
    assert.equal(item(r, '3000000000000000699').notSent, true);
    assert.equal(item(r, '3000000000000000699').currentValue, '(not found)');
    assert.equal(item(r, D1).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.writes[0].ids, [D1, D2]);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(count(p, WRITE), 1);
    // nothing to send at all: no write, no token step
    const none = await go(['--product-id', '3000000000000000699', '--execute']);
    assert.equal(none.r.code, 1);
    assert.deepEqual(paths(none.p), [SCHEMA]);
    // a platform error that is not exactly "商品不存在" stops the run before anything is written (the state of the product is unknown)
    const other = await go(['--product-id', '3000000000000000699', '--execute'], fresh('ok', { missingText: '商品不存在，请刷新' }));
    assert.equal(other.r.code, 1);
    assert.match(other.r.err, /\[PLATFORM_ERROR\]/);
    assert.deepEqual(other.state.writes, []);
    assert.equal(isMissingProduct(new DyError('PLATFORM_ERROR', 'x: code 50001 — 商品不存在')), true);
    assert.equal(isMissingProduct(new DyError('PLATFORM_ERROR', 'x: code 50001 — 商品不存在，请刷新')), false);
    assert.equal(isMissingProduct(new DyError('SCHEMA_MISMATCH', 'x — 商品不存在')), false);
    assert.equal(isMissingProduct(new Error('x — 商品不存在')), false);
});

test('the platform names one draft as failed and deletes the other: that one FAILED with its words (a shop id masked), still readable; the other VERIFIED — PARTIAL, exit 1', async () => {
    const { r, state } = await go(['--product-id', `${D1},${D2}`, '--execute'], fresh('named-failure'));
    assert.equal(r.code, 1);
    assert.equal(state.drafts.has(D1), true);
    assert.equal(state.drafts.has(D2), false);
    assert.equal(item(r, D1).outcome, 'FAILED');
    assert.match(item(r, D1).detail, /^草稿正在审核 <digits>/);
    assert.match(item(r, D1).detail, /A later read confirms the value did not change/);
    assert.equal(item(r, D2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('an error the answer names nobody for, while both drafts read back gone: nobody is a success — UNCERTAIN, exit 1, the platform\'s words in a note', async () => {
    const { r, state } = await go(['--product-id', `${D1},${D2}`, '--execute'], fresh('unnamed-failure'));
    assert.equal(state.drafts.size, 1);
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(r.err, /system busy/);
});

test('the platform refuses: FAILED with its own words (a shop id masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--product-id', D1, '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 不是草稿 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(count(p, WRITE), 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.equal(state.drafts.has(D1), true);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('the answer is lost after the platform deleted the draft: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent; lost before it applied stays INDETERMINATE', async () => {
    const { r, p, state } = await go(['--product-id', D1, '--execute'], fresh('lost'));
    assert.equal(state.drafts.has(D1), false, 'the fake platform did delete it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(count(p, WRITE), 1);
    assert.equal(r.json().platformWrites, 1);
    const unapplied = await go(['--product-id', D1, '--execute'], fresh('lost-unapplied'));
    assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
    assert.match(item(unapplied.r).detail, /a later read still shows the previous value/);
});

test('an empty 200 is not an answer: INDETERMINATE, and what the read-back shows decides nothing more than "observed"', async () => {
    const { r } = await go(['--product-id', D1, '--execute'], fresh('empty'));
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(r.code, 1);
});

test('the platform accepts and does not delete: ACCEPTED_UNVERIFIED (the form is still readable), exit 1', async () => {
    const { r } = await go(['--product-id', D1, '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
});

test('an answer that is not a list is no anomaly — nothing in the store says what this answer holds — so the read-back decides: gone is VERIFIED_SUCCESS', async () => {
    for (const mode of ['ok-nolist', 'ok-nodata', 'ok-null']) {
        const { r } = await go(['--product-id', D1, '--execute'], fresh(mode));
        assert.equal(r.code, 0, `${mode}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', mode);
    }
    const ignored = await go(['--product-id', D1, '--execute'], fresh('ok-nolist', { write: 'ignored' }));
    assert.equal(item(ignored.r).outcome, 'ACCEPTED_UNVERIFIED');
});

test('a list answer with rows that are not the per-product shape, a stranger, an id twice or a number too large is an anomaly: nobody is called a success, nothing is re-sent', async () => {
    for (const mode of ['bad-rows', 'stranger', 'twice', 'huge-id']) {
        const { r, p } = await go(['--product-id', D1, '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS', mode);
        assert.equal(['INDETERMINATE', 'OBSERVED_DESIRED_STATE'].includes(item(r).outcome), true, `${mode}: ${item(r).outcome}`);
        assert.equal(count(p, WRITE), 1, mode);
    }
    const parse = (rows) => parseDraftDeleteAnswer({}, { expectedIds: [D1], idKind: 'product_id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: { data: rows } });
    assert.deepEqual(parse([{ product_id: D1, code: 0 }, 5]).anomalies, ['result row 1 is not an object']);
    assert.deepEqual(parse([{ product_id: D1, code: '0' }]).anomalies, ['result row 0 has no numeric code']);
    assert.deepEqual(parse([{ product_id: D1 }]).anomalies, ['result row 0 has no numeric code']);
    assert.deepEqual(parse([{ product_id: D1, code: 1.5 }]).anomalies, ['result row 0 has no numeric code']);
    assert.deepEqual(parse([null]).anomalies, ['result row 0 is not an object']);
    assert.equal(parse([{ product_id: D1, code: 0 }]).trustworthy, true);
    assert.equal(parse([{ product_id: D1, code: 0 }, 5]).trustworthy, false);
    assert.equal(parse([{ product_id: D1, code: 0 }]).acknowledgedIds.has(D1), true);
    assert.equal(parse([{ product_id: D1, code: 5001, msg: 'no' }]).failuresById.get(D1), 'no');
    assert.deepEqual(parse({}).anomalies, [], 'a non-list answer is no anomaly');
    assert.deepEqual(parse(undefined).anomalies, []);
});

test('the read-back itself can fail: another platform error, or a form that names another product — the target stays ACCEPTED_UNVERIFIED with the read\'s own failure, never a success', async () => {
    const busy = fresh('ok', { onRead: (id, n) => { if (n === 2) busy.readAnswer = (url) => answered(url.href, { code: 50000, msg: 'busy' }); } });
    const { r } = await go(['--product-id', D1, '--execute'], busy);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: \[PLATFORM_ERROR\].*code 50000 — busy/);
    const wrong = fresh('ok', { onRead: (id, n) => { if (n === 2) wrong.readAnswer = (url) => answered(url.href, { ...formBody(sourceValues()), data: { ...formBody(sourceValues()).data, context: { product_id: SOURCE_B } } }); } });
    const w = await go(['--product-id', D1, '--execute'], wrong);
    assert.equal(item(w.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(w.r).detail, /the answer names another product than the one asked for/);
    // before the write, a form that names another product stops the run
    const before = fresh('ok', { readAnswer: (url) => answered(url.href, { ...formBody(sourceValues()), data: { ...formBody(sourceValues()).data, context: { product_id: SOURCE_B } } }) });
    const b = await go(['--product-id', D1, '--execute'], before);
    assert.equal(b.r.code, 1);
    assert.match(b.r.err, /\[SCHEMA_MISMATCH\].*another product/);
    assert.deepEqual(b.state.writes, []);
});

test('a wall in the answer: INDETERMINATE, no read-back, exit 76; a login that is gone: 77; a server error: INDETERMINATE (it may have been processed)', async () => {
    const wall = await go(['--product-id', D1, '--execute'], fresh('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--product-id', D1, '--execute'], fresh('login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'INDETERMINATE');
    const server = await go(['--product-id', D1, '--execute'], fresh('server-error'));
    assert.equal(server.r.code, 1);
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE', 'the fake did delete it: read back, observed, never a success');
});

test('the anti-forgery token step stops the delete: it was NOT sent (FAILED, notSent, no write counted), at a login page (77), at a wall (76), or before it started', async () => {
    const login = await go(['--product-id', D1, '--execute'], fresh('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.state.drafts.has(D1), true);
    const wall = await go(['--product-id', D1, '--execute'], fresh('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
    const before = await go(['--product-id', D1, '--execute'], fresh('not-started'));
    assert.equal(before.r.code, 1);
    assert.equal(item(before.r).notSent, true);
    assert.equal(before.r.json().platformWrites, 0);
});

test('a login answer or a wall in the READS ends the run before anything is written', async () => {
    const login = await go(['--product-id', D1, '--execute'], fresh('ok', { readAnswer: (url) => answered(url.href, LOGIN_ANSWER) }));
    assert.equal(login.r.code, 77);
    assert.deepEqual(login.state.writes, []);
    const wall = await go(['--product-id', D1, '--execute'], fresh('ok', { readAnswer: (url) => answered(url.href, {}, { status: 429 }) }));
    assert.equal(wall.r.code, 76);
    assert.deepEqual(wall.state.writes, []);
});

test('the reads before and after the write are made a few at a time, not all at once: twelve drafts, at most four requests in flight in each phase', async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const ids = Array.from({ length: 12 }, (_, i) => String(3000000000000000700n + BigInt(i)));
    const p = draftPlatform(fresh('ok', { drafts: new Set(ids) }));
    const peak = { before: 0, after: 0 };
    let inFlight = 0;
    let written = false;
    const make = p.transport.bind(p);
    p.transport = () => {
        const t = make();
        const send = t.conn.send.bind(t.conn);
        t.conn.send = async (method, params) => {
            const url = method === 'Runtime.evaluate' ? payloadOf(params.expression).url : '';
            if (url.includes('/batchDeleteDraft')) written = true;
            if (!url.includes('/getSchema')) return send(method, params);
            const phase = written ? 'after' : 'before';
            inFlight += 1;
            peak[phase] = Math.max(peak[phase], inFlight);
            await sleep(4);
            try { return await send(method, params); } finally { inFlight -= 1; }
        };
        return t;
    };
    const r = await runCli(['fxg', 'product-draft-delete', '--product-id', ids.join(','), '--execute'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items.length, 12);
    assert.ok(r.json().items.every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    assert.equal(count(p, SCHEMA), 24, 'every draft read once before and once after');
    assert.equal(count(p, WRITE), 1, 'one delete for all twelve');
    for (const phase of ['before', 'after']) assert.ok(peak[phase] >= 2 && peak[phase] <= 4, `the reads ${phase} the write overlapped, but never more than four at a time (peak ${peak[phase]})`);
});

test('usage errors come before anything is opened or sent: ids, duplicates, too many, the transport, unknown flags', async () => {
    const cases = [
        [[], /--product-id needs at least one id|--product-id/],
        [['--product-id', ''], /needs at least one id/],
        [['--product-id', 'abc'], /is not an id \(digits only\)/],
        [['--product-id', '007'], /no leading zeros/],
        [['--product-id', `${D1},${D1}`], /names the same id twice/],
        [['--product-id', Array.from({ length: 21 }, (_, i) => String(3000000000000000700n + BigInt(i))).join(',')], /names 21 ids; this write takes at most 20 at a time/],
        [['--product-id', D1, '--transport', 'http'], /--transport http is not available for this write command/],
        [['--product-id', D1, '--from', 'x'], /unknown option --from/],
        [['--product-id', D1, '--agreement', 'a.json'], /unknown option --agreement/],
    ];
    for (const [argv, pattern] of cases) {
        const { r, p } = await go(argv, fresh());
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(p.requests, [], argv.join(' '));
        assert.equal(p.made, 0, `${argv.join(' ')}: no transport was made`);
    }
});

test('--out: an unwritable path is refused before anything is read or made; a writable one gets the whole result (irreversibility included)', async () => {
    for (const out of ['/nonexistent-dir-for-the-result/x/result.json', os.tmpdir()]) {
        const { r, p } = await go(['--product-id', D1, '--execute', '--out', out]);
        assert.equal(r.code, 2, out);
        assert.match(r.err, /--out .*(its directory does not exist|is a directory)/, out);
        assert.deepEqual(p.requests, [], out);
        assert.equal(p.made, 0, out);
    }
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-draft-out-')), 'result.json');
    const { r, state } = await go(['--product-id', D1, '--execute', '--out', file]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(written.irreversible, /cannot be taken back/);
    assert.deepEqual(written.restore, []);
    assert.equal(state.drafts.has(D1), false);
});

test('DY_TRANSPORT never turns a write into an HTTP write; over HTTP with an injected fetch the command is refused before a single request', async () => {
    const { r, p } = await go(['--product-id', D1], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(p.made, 1);
    assert.equal(r.json().transport.kind, 'page');
    const fetch = fakeFetch(() => ({ code: 999 }));
    const h = await httpRun(['fxg', 'product-draft-delete', '--product-id', D1, '--execute', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, extra: { commands: COMMANDS } });
    assert.equal(h.code, 2);
    assert.equal(fetch.calls.length, 0);
});

test('the help: first line as `dy` lists it, the platform function, that it is not the recycle-bin delete, that it cannot be undone, what is not verified', () => {
    assert.match(draftDelete.help.split('\n')[0], /^dy fxg product-draft-delete — .*CANNOT BE UNDONE \(WRITE: a preview unless --execute\)$/);
    assert.match(draftDelete.help, /deleteDraft \/ batchDeleteDraft/);
    assert.match(draftDelete.help, /NOT the recycle-bin delete/);
    assert.match(draftDelete.help, /There is NO restore/);
    assert.match(draftDelete.help, /cannot tell a draft from a live product/);
    assert.match(draftDelete.help, /Not verified: the request and the answer on the wire/);
    for (const key of ['product-id', 'execute', 'transport', 'expect-shop-id', 'no-open', 'out']) assert.ok(key in draftDelete.options, key);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round of tests, written from what an automated mutation check of the first round left alive.

test('what the preview says about each draft depends on whether the form NAMES it: the form of a product it names, one that names nobody, one that names two different products stops the run', async () => {
    const named = await go(['--product-id', D1]);
    assert.doesNotMatch(item(named.r).detail, /does not name this product/, 'the fake platform\'s form names the product it was asked for');
    assert.match(item(named.r).detail, /the product's publish form is readable, which does not show that it is a draft/);
    const namesNobody = fresh('ok', { readAnswer: (url) => answered(url.href, formBody(sourceValues())) });
    const anon = await go(['--product-id', D1], namesNobody);
    assert.equal(anon.r.code, 0, anon.r.err);
    assert.match(item(anon.r).detail, /the form the platform served does not name this product, so its existence is judged from the answer alone/);
    const conflict = fresh('ok', {
        readAnswer: (url) => {
            const body = formBody(sourceValues());
            body.data.model.product_id = { label: '商品ID', value: SOURCE_B };
            body.data.context.product_id = D1;
            return answered(url.href, body);
        },
    });
    const c = await go(['--product-id', D1, '--execute'], conflict);
    assert.equal(c.r.code, 1);
    assert.match(c.r.err, /\[SCHEMA_MISMATCH\].*the answer names two different products \(its context and its product_id node\)/);
    assert.deepEqual(c.state.writes, [], 'nothing was sent');
    // a form that names the product only through the node (not the context) is named too
    const byNode = fresh('ok', {
        readAnswer: (url, context) => {
            const body = formBody(sourceValues());
            body.data.model.product_id = { label: '商品ID', value: context.product_id };
            return answered(url.href, body);
        },
    });
    const n = await go(['--product-id', D1], byNode);
    assert.doesNotMatch(item(n.r).detail, /does not name this product/);
});
