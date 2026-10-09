import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as orderRemark from '../src/commands/fxg/order-remark.mjs';
import * as orderRemarks from '../src/commands/fxg/order-remarks.mjs';
import { ORDER_PAGE_ONLY, remarkActionRefusal, remarkFields, remarkLength, remarkRequest, restoreGroups, restoreRefusal, stateText, writeBackRefusal } from '../src/commands/fxg/order-remark.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, formPairs, identityAnswer, loseConnection, makePlatform, refusedBeforeStart, runCli,
} from './fxg-shelf-helpers.mjs';

// fxg order-remark (registration-ready; the request is grade B, never seen on the wire): the whole matrix of test/write-reference.test.mjs for one write command, through the real
// dispatch (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform. The command is page-only. Every id, remark and number is made up. The answer of POST /api/order/addremarks is of a shape nobody has seen, so the fake
// answers with a plain business success and the tests prove that the READ-BACK decides.

const COMMANDS = { fxg: { 'order-remark': orderRemark, 'order-remarks': orderRemarks } };
const O1 = '1000000000000000101';
const O2 = '1000000000000000102';
const O3 = '1000000000000000103';
const NEW_REMARK = '测试新备注';
const EMOJI = '\u{1F600}'; // one character for the page, two UTF-16 code units
const WANT = stateText(4, NEW_REMARK);

const initial = () => new Map([
    [O1, { remark: '测试旧备注甲', star: 1 }],
    [O2, { remark: '测试旧备注乙', star: 2 }],
    [O3, { remark: '', star: 0 }],
]);
const fresh = (write = 'ok', extra = {}) => ({ orders: initial(), write, writes: [], reads: {}, ...extra });

const orderRow = (id, o) => ({ shop_order_id: id, order_id: '', remark: o.remark, star: o.star, order_status: 2, buyer_words: 'SECRET-BUYER-WORDS', receiver_info: { name: 'SECRET-RECEIVER' }, ...(Object.hasOwn(o, 'action_map') ? { action_map: o.action_map } : {}) });

/** The platform: identity, the order list (order_id filter), and POST /api/order/addremarks with the failure mode `state.write`. */
function remarkPlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/api/order/searchlist') {
            const id = url.searchParams.get('order_id');
            state.reads[id] = (state.reads[id] ?? 0) + 1;
            state.onRead?.(id, state.reads[id]);
            const o = state.orders.get(id);
            const rows = o ? [orderRow(id, o)] : [];
            return answered(url.href, { st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 10 });
        }
        if (url.pathname === '/api/order/addremarks') {
            const fields = Object.fromEntries(formPairs(body));
            state.writes.push({ query: [...url.searchParams], pairs: formPairs(body), body, contentType: headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] });
            const ids = fields.order_id.split(',');
            const apply = (skip = []) => {
                for (const id of ids) if (!skip.includes(id) && state.orders.has(id)) state.orders.set(id, { ...state.orders.get(id), remark: fields.seller_words, star: Number(fields.star) });
            };
            switch (state.write) {
                case 'ok': apply(); return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'ignored': return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'partial': apply([ids[0]]); return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'normalised': apply(); state.orders.set(ids[0], { remark: fields.seller_words.slice(0, 2), star: Number(fields.star) }); return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'refuse': return answered(url.href, { code: 40001, msg: `备注失败 ${state.shop ?? SHOP}` });
                case 'lost': apply(); return loseConnection();
                case 'lost-unapplied': return loseConnection();
                case 'empty': apply(); return answered(url.href, null, { text: '' });
                case 'empty-ignored': return answered(url.href, null, { text: '' });
                case 'wall': return answered(url.href, {}, { status: 429 });
                case 'login': return answered(url.href, LOGIN_ANSWER);
                case 'server-error': apply(); return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
                case 'not-started': return refusedBeforeStart;
                case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
                case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
                case 'token-down': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: false, error: 'ECONNREFUSED: the connection could not be made' } };
                default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
            }
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}

const go = async (argv, state, { env } = {}) => {
    const p = remarkPlatform(state);
    const r = await runCli(['fxg', 'order-remark', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = O1) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /SECRET|FAKE-/);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const READ = 'GET /api/order/searchlist';
const WRITE = 'POST /api/order/addremarks';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const args = (ids, extra = []) => ['--order-id', ids, '--star', '4', '--remark', NEW_REMARK, ...extra];
const agree = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-remark-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

test('the fixture tells its fields apart, and the desired state differs from every current one', () => {
    const rows = [...initial().values()];
    assert.equal(new Set(rows.map((o) => o.remark)).size, 3);
    assert.equal(new Set(rows.map((o) => o.star)).size, 3);
    for (const o of rows) assert.notEqual(stateText(o.star, o.remark), WANT);
    assert.notEqual(WANT, stateText(4, ''), 'star and remark are separate parts of the state');
    assert.notEqual(stateText(1, 'x'), stateText('x', 1));
});

test('a preview reads each target and writes nothing: the current and the requested state side by side, the request that a run would send', async () => {
    const { r, p, state } = await go(args(`${O1},${O2}`), fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ, READ], 'reads only');
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], [stateText(1, '测试旧备注甲'), WANT, 'PREVIEW']);
    assert.deepEqual([item(r, O2).currentValue, item(r, O2).desiredValue], [stateText(2, '测试旧备注乙'), WANT]);
    assert.equal(res.items[0].targetKind, 'order_id');
    assert.deepEqual(res.request, {
        method: 'POST', path: '/api/order/addremarks', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        body: { star: 4, seller_words: NEW_REMARK, overwrite: true, order_id: `${O1},${O2}`, appid: 1, _bid: 'ffa_order', aid: 4272 },
    });
    assert.match(res.note, /nothing was written; add --execute/);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.match(res.requestContentType, /application\/x-www-form-urlencoded/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.equal(res.transport.platformRequests, 2);
    noSecrets(r);
});

test('request fidelity: the request a run sends is, literally, the one the page code builds (method, path, query, content type, form body and its encoding)', async () => {
    const { p, state } = await go(['--order-id', `${O1},${O2}`, '--star', '4', '--remark', 'test note', '--execute'], fresh());
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => x.method === 'POST');
    const url = new URL(sent.url);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/api/order/addremarks?appid=1&_bid=ffa_order&aid=4272');
    assert.equal(sent.body, 'star=4&seller_words=test%20note&overwrite=true&order_id=1000000000000000101%2C1000000000000000102&appid=1&_bid=ffa_order&aid=4272');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) {
        assert.equal(url.searchParams.has(added), false, added);
        assert.equal(formPairs(sent.body).some(([k]) => k === added), false, added);
    }
    // the same request from the exported builders (what the preview shows is what is sent)
    const built = remarkRequest(SITES.fxg, [O1, O2], { star: 4, remark: 'test note' });
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.deepEqual(remarkFields([O1], { star: 0, remark: '' }), { star: 0, seller_words: '', overwrite: true, order_id: O1, appid: 1, _bid: 'ffa_order', aid: 4272 });
    // a flag of 0 and an empty remark are values, not missing: they are sent
    assert.equal(remarkRequest(SITES.fxg, [O1], { star: 0, remark: '' }).body, 'star=0&seller_words=&overwrite=true&order_id=1000000000000000101&appid=1&_bid=ffa_order&aid=4272');
    // a remark with the characters that need encoding travels encoded by the page's encoder
    assert.equal(remarkRequest(SITES.fxg, [O1], { star: 1, remark: 'a&b=c d,e' }).body, 'star=1&seller_words=a%26b%3Dc%20d%2Ce&overwrite=true&order_id=1000000000000000101&appid=1&_bid=ffa_order&aid=4272');
});

test('a real write: identity first, the current state, the conflict re-read, ONE write, the read-back — the drifted target is refused, the agreed one is written', async () => {
    const { r, p, state } = await go([...args(`${O1},${O2}`), '--from-star', '1', '--from-remark', '测试旧备注甲', '--execute', '--expect-shop-id', SHOP], fresh());
    // O2 does not read the approved state (star 1 and the old remark of O1): it is refused without a re-read, only O1 is written
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, READ, READ, WRITE, READ]);
    assert.deepEqual(p.requests.filter((x) => new URL(x.url).pathname === '/api/order/searchlist').map((x) => new URL(x.url).searchParams.get('order_id')), [O1, O2, O1, O1],
        'the pre-reads of both, the re-read of the one that still matched, the read-back of the one that was written');
    assert.equal(state.writes.length, 1);
    assert.deepEqual(formPairs(state.writes[0].body).find(([k]) => k === 'order_id'), ['order_id', O1], 'only the agreed, still-matching order was in the request');
    assert.equal(item(r, O1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, O2).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(state.orders.get(O2).remark, '测试旧备注乙', 'the drifted one is untouched');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    noSecrets(r);
});

test('one order, nothing else in the way: VERIFIED_SUCCESS, exit 0, restore is the way back as an agreement, and the request count is exact', async () => {
    const { r, p, state } = await go([...args(O1), '--from-star', '1', '--from-remark', '测试旧备注甲', '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, READ, WRITE, READ], 'identity, the pre-read, the conflict re-read, the write, the read-back');
    assert.deepEqual(state.orders.get(O1), { remark: NEW_REMARK, star: 4 });
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, WANT);
    assert.deepEqual(res.restore, [{ targetId: O1, to: stateText(1, '测试旧备注甲'), from: WANT }], 'the way back: write the old state with the new one as the approved current value');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 5);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.match(res.note, /request: what was sent/);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(p.ledger.filter((l) => l.purpose === 'write').length, res.platformWrites);
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const { r, p, state } = await go([...args(O1), '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.orders.get(O1).star, 1);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go([...args(O1), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the approved state no longer holds: STATE_CONFLICT, and no write is sent', async () => {
    const { r, p, state } = await go([...args(O1), '--from-star', '9', '--from-remark', 'nope', '--execute'].map((x) => (x === '9' ? '3' : x)), fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the approved baseline was .*"star":3.*, but this target currently reads .*"star":1/);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    assert.equal(r.json().overall, 'REFUSED');
});

test('a preview with a drifted --from-* shows STATE_CONFLICT (a run would refuse it), says so on stderr and still exits 0', async () => {
    const { r, p } = await go([...args(O1), '--from-star', '3', '--from-remark', 'nope'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(r.json().request, undefined, 'nothing would be sent');
});

test('the order changes between the read and the send (the conflict re-read): STATE_CONFLICT and nothing is written', async () => {
    const state = fresh('ok', { onRead: (id, n) => { if (id === O1 && n === 2) state.orders.set(O1, { remark: '测试别人改的', star: 5 }); } });
    const { r, p } = await go([...args(O1), '--from-star', '1', '--from-remark', '测试旧备注甲', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval/);
    assert.deepEqual(paths(p), [READ, READ]);
    assert.deepEqual(state.writes, []);
});

test('an order the list does not hold is never sent (FAILED, notSent), and the ones that are found are written', async () => {
    const { r, p, state } = await go(args(`${O1},1000000000000000199`), fresh());
    assert.equal(r.code, 0, r.err);
    const missing = item(r, '1000000000000000199');
    assert.equal(missing.unlocated, true);
    assert.match(missing.detail, /holds no such order/);
    assert.equal(missing.currentValue, '(not found)');
    assert.equal(r.json().request.body.order_id, O1);
    const run = await go([...args(`${O1},1000000000000000199`), '--execute'], fresh());
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r, '1000000000000000199').outcome, 'FAILED');
    assert.equal(item(run.r, '1000000000000000199').notSent, true);
    assert.equal(item(run.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(run.r.json().overall, 'PARTIAL');
    assert.deepEqual(formPairs(run.state.writes[0].body).find(([k]) => k === 'order_id'), ['order_id', O1]);
    assert.equal(p.requests.length, 2);
    assert.equal(state.writes.length, 0);
});

test('an order already in the requested state needs no change: NO_CHANGE_NEEDED, no write, no request', async () => {
    const state = fresh();
    state.orders.set(O1, { remark: NEW_REMARK, star: 4 });
    const { r, p } = await go([...args(O1), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().overall, 'NO_CHANGE');
    assert.deepEqual(paths(p), [READ]);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().request, undefined);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go([...args(O1), '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 备注失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.equal(state.orders.get(O1).star, 1);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const { r, p, state } = await go([...args(O1), '--execute'], fresh('lost'));
    assert.deepEqual(state.orders.get(O1), { remark: NEW_REMARK, star: 4 }, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: O1, to: stateText(1, '测试旧备注甲'), from: WANT }]);
});

test('an empty 200 is not an answer: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const applied = await go([...args(O1), '--execute'], fresh('empty'));
    assert.equal(item(applied.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(applied.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(applied.r.code, 1);
    // the same empty answer while nothing was applied stays INDETERMINATE
    const ignored = await go([...args(O1), '--execute'], fresh('empty-ignored'));
    assert.equal(item(ignored.r).outcome, 'INDETERMINATE');
    assert.match(item(ignored.r).detail, /a later read still shows the previous value/);
    assert.equal(ignored.r.code, 1);
    assert.equal(ignored.state.orders.get(O1).star, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old state), exit 1', async () => {
    const { r } = await go([...args(O1), '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('the read-back decides per order: a clean answer, one order applied and one not — VERIFIED and ACCEPTED_UNVERIFIED side by side', async () => {
    const { r, state } = await go([...args(`${O1},${O2}`), '--execute'], fresh('partial'));
    assert.deepEqual(state.orders.get(O2), { remark: NEW_REMARK, star: 4 });
    assert.equal(state.orders.get(O1).star, 1, 'the first order was left as it was');
    assert.equal(item(r, O1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r, O2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().restore.map((x) => x.targetId), [O1, O2], 'every target that may have changed keeps its way back');
});

test('the platform stores something other than what was asked (it shortened the remark): ACCEPTED_UNVERIFIED with what the read-back showed', async () => {
    const { r } = await go([...args(O1), '--execute'], fresh('normalised'));
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows .*, which is neither the previous value/);
    assert.equal(r.code, 1);
});

test('a server error is not a refusal: INDETERMINATE -> the read-back decides, exit 1', async () => {
    const { r } = await go([...args(O1), '--execute'], fresh('server-error'));
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(r.code, 1);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const { r, p } = await go([...args(O1), '--execute'], fresh('wall'));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(p).at(-1), WRITE, 'nothing was read after the wall');
});

test('a login answer to the write: INDETERMINATE, no read-back, exit 77, the write was sent', async () => {
    const { r, p } = await go([...args(O1), '--execute'], fresh('login'));
    assert.equal(r.code, 77);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'login');
    assert.equal(r.json().stop.requestSent, true);
    assert.equal(paths(p).at(-1), WRITE);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r, p } = await go([...args(O1), '--execute'], fresh('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'the request was handed to the page once');
    assert.equal(r.json().transport.platformRequests, 1, 'only the pre-read counts: a request the page refused to start counts for nothing');
});

test('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76, a connection that cannot be made is a plain FAILED', async () => {
    const login = await go([...args(O1), '--execute'], fresh('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go([...args(O1), '--execute'], fresh('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
    assert.equal(wall.r.json().stop.requestSent, false);
    const down = await go([...args(O1), '--execute'], fresh('token-down'));
    assert.equal(down.r.code, 1);
    assert.equal(item(down.r).outcome, 'FAILED');
    assert.equal(item(down.r).notSent, true);
    assert.equal(down.r.json().platformWrites, 0);
});

test('the connection to the page is lost and the platform never applied the write: the request may have left, so it is counted and INDETERMINATE (the read-back shows the old state), never "not sent"', async () => {
    const { r, p, state } = await go([...args(O1), '--execute'], fresh('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(state.orders.get(O1).star, 1);
    assert.deepEqual(r.json().restore, [{ targetId: O1, to: stateText(1, '测试旧备注甲'), from: WANT }], 'it may have changed, so it keeps its way back');
});

test('a written agreement: several targets with their own approved states; the one that drifted is refused, the other is written', async () => {
    const file = agree([{ id: O1, to: WANT, from: stateText(1, '测试旧备注甲') }, { id: O2, to: WANT, from: stateText(9, '别的') }]);
    const { r, state } = await go(['--agreement', file, '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r, O1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, O2).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(state.writes.length, 1);
    assert.deepEqual(formPairs(state.writes[0].body).find(([k]) => k === 'order_id'), ['order_id', O1], 'only the agreed, still-matching target was in the request');
    assert.equal(state.orders.get(O2).star, 2, 'the drifted one is untouched');
});

test('the way back: a run\'s restore, written as an agreement, is accepted and executed by the same command; a moved order is not overwritten', async () => {
    const state = fresh();
    const first = await go([...args(O1), '--execute'], state);
    assert.equal(first.r.code, 0, first.r.err);
    const back = agree(first.r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.r.code, 0, undone.r.err);
    assert.deepEqual(state.orders.get(O1), { remark: '测试旧备注甲', star: 1 }, 'restored');
    assert.equal(item(undone.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.r.json().restore, [{ targetId: O1, to: WANT, from: stateText(1, '测试旧备注甲') }]);
    state.orders.set(O1, { remark: '测试第三方', star: 3 });
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.deepEqual(state.orders.get(O1), { remark: '测试第三方', star: 3 });
});

test('one order, one part: --star alone keeps the remark it read, --remark alone keeps the flag — both written back as read', async () => {
    const onlyStar = await go(['--order-id', O1, '--star', '5', '--execute'], fresh());
    assert.equal(onlyStar.r.code, 0, onlyStar.r.err);
    assert.deepEqual(onlyStar.state.orders.get(O1), { remark: '测试旧备注甲', star: 5 });
    assert.equal(formPairs(onlyStar.state.writes[0].body).find(([k]) => k === 'seller_words')[1], '测试旧备注甲');
    const onlyRemark = await go(['--order-id', O1, '--remark', '测试只改备注', '--execute'], fresh());
    assert.equal(onlyRemark.r.code, 0, onlyRemark.r.err);
    assert.deepEqual(onlyRemark.state.orders.get(O1), { remark: '测试只改备注', star: 1 });
    assert.equal(formPairs(onlyRemark.state.writes[0].body).find(([k]) => k === 'star')[1], '1');
    // clearing the remark: "" is a value
    const cleared = await go(['--order-id', O1, '--remark', '', '--execute'], fresh());
    assert.equal(cleared.r.code, 0, cleared.r.err);
    assert.deepEqual(cleared.state.orders.get(O1), { remark: '', star: 1 });
    // every flag the page offers is accepted, one past it is not
    for (const star of [0, 1, 2, 3, 4, 5]) {
        const ok = await go(['--order-id', O3, '--star', String(star), '--remark', 'x'], fresh());
        assert.equal(ok.r.code, 0, `star ${star}`);
        assert.equal(ok.r.json().request.body.star, star);
    }
});

const ACTION_REMARK = { biz_action: 'remark', biz_action_name: '备注', has_action_record: false };
const OTHER_ACTIONS = { ship: { biz_action: 'ship' }, viewOrder: { biz_action: 'view' } };

test('the platform\'s own action_map gates the write like the page does: 「添加/修改备注」 is offered only when action_map.remark is there — an order whose map lacks it is blocked and never sent; a row that says nothing is not refused', async () => {
    // declared absence: the map is there and has no remark action (or a falsy one)
    for (const [label, map] of [['a map without remark', OTHER_ACTIONS], ['an empty map', {}], ['remark: null', { ...OTHER_ACTIONS, remark: null }], ['remark: false', { remark: false }]]) {
        const state = fresh();
        state.orders.set(O1, { remark: '测试旧备注甲', star: 1, action_map: map });
        const preview = await go(args(O1), state);
        assert.equal(preview.r.code, 0, `${label}: ${preview.r.err}`);
        assert.equal(item(preview.r).blocked, true, label);
        assert.match(item(preview.r).detail, /blocked \(the order row's own action_map does not offer the remark action \(the page shows 「添加备注」 \/ 「修改备注」 only when action_map\.remark is there\)\); nothing would be sent for it/, label);
        assert.equal(preview.r.json().request, undefined, `${label}: nothing would be sent`);
        const run = await go([...args(O1), '--execute'], state);
        assert.equal(run.r.code, 1, label);
        assert.equal(item(run.r).outcome, 'FAILED', label);
        assert.equal(item(run.r).notSent, true, label);
        assert.match(item(run.r).detail, /the order row's own action_map does not offer the remark action/, label);
        assert.equal(run.r.json().platformWrites, 0, label);
        assert.deepEqual(state.writes, [], label);
        assert.deepEqual(paths(run.p), [READ], `${label}: only the pre-read`);
    }
    // offered: the row carries the remark action; or the row says nothing about actions at all (every fixture so far): both go on
    for (const [label, map] of [['action_map.remark present', { ...OTHER_ACTIONS, remark: ACTION_REMARK }], ['no action_map', undefined], ['action_map null', null], ['action_map not an object', 'x'], ['action_map a list', []]]) {
        const state = fresh();
        state.orders.set(O1, map === undefined ? { remark: '测试旧备注甲', star: 1 } : { remark: '测试旧备注甲', star: 1, action_map: map });
        const run = await go([...args(O1), '--execute'], state);
        assert.equal(run.r.code, 0, `${label}: ${run.r.err}`);
        assert.equal(item(run.r).outcome, 'VERIFIED_SUCCESS', label);
        assert.equal(state.writes.length, 1, label);
    }
    // in a batch only the refused order is left out
    const state = fresh();
    state.orders.set(O1, { remark: '测试旧备注甲', star: 1, action_map: OTHER_ACTIONS });
    const batch = await go([...args(`${O1},${O2}`), '--execute'], state);
    assert.equal(batch.r.code, 1);
    assert.equal(item(batch.r, O1).outcome, 'FAILED');
    assert.equal(item(batch.r, O1).notSent, true);
    assert.equal(item(batch.r, O2).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(formPairs(state.writes[0].body).find(([k]) => k === 'order_id'), ['order_id', O2], 'the refused order is not in the request');
    assert.equal(state.orders.get(O1).star, 1, 'untouched');
});

test('the part of the request that is written back as it was read is checked like the requested part: a remark over 500 characters or a flag outside 0..5 that this run would send unchanged is blocked (the page\'s own form could not send it) — asking for it explicitly, or needing no change, is not', async () => {
    const long = 'x'.repeat(600);
    // --star only, the order reads a 600-character remark: the remark would be written back unchanged
    const starOnly = fresh();
    starOnly.orders.set(O1, { remark: long, star: 1 });
    const a = await go(['--order-id', O1, '--star', '2'], starOnly);
    assert.equal(a.r.code, 0, a.r.err);
    assert.equal(item(a.r).blocked, true);
    assert.match(item(a.r).detail, /blocked \(the remark this order reads is 600 characters; the page's dialog allows at most 500 \(「备注信息不能超过500个字」\), so writing it back unchanged with a new flag would send what the page's own form refuses: give --remark to replace it\); nothing would be sent for it/);
    assert.equal(a.r.json().request, undefined);
    const aRun = await go(['--order-id', O1, '--star', '2', '--execute'], starOnly);
    assert.equal(aRun.r.code, 1);
    assert.equal(item(aRun.r).outcome, 'FAILED');
    assert.equal(item(aRun.r).notSent, true);
    assert.deepEqual(starOnly.writes, [], 'nothing was sent: not 600 characters, not any');
    assert.equal(aRun.r.json().platformWrites, 0);
    // --remark only, the order reads a flag the page has no option for
    const remarkOnly = fresh();
    remarkOnly.orders.set(O1, { remark: 'old', star: 7 });
    const b = await go(['--order-id', O1, '--remark', 'new', '--execute'], remarkOnly);
    assert.equal(b.r.code, 1);
    assert.equal(item(b.r).outcome, 'FAILED');
    assert.equal(item(b.r).notSent, true);
    assert.match(item(b.r).detail, /the flag this order reads \(7\) is not one of the page's flag options 0\.\.5; this run does not ask to change it, so it would write it back unchanged, which the page's own form could not send: give --star to set it/);
    assert.deepEqual(remarkOnly.writes, []);
    // the same orders with the missing part given explicitly: the requested state is a valid one, so it is written
    const both = await go(['--order-id', O1, '--star', '2', '--remark', 'fits', '--execute'], starOnly);
    assert.equal(both.r.code, 0, both.r.err);
    assert.deepEqual(starOnly.orders.get(O1), { remark: 'fits', star: 2 });
    const bothFlag = await go(['--order-id', O1, '--star', '3', '--remark', 'fits too', '--execute'], remarkOnly);
    assert.equal(bothFlag.r.code, 0, bothFlag.r.err);
    // an order that already reads the requested part needs no change: nothing is written back, so nothing is refused
    const noChange = fresh();
    noChange.orders.set(O1, { remark: long, star: 1 });
    const c = await go(['--order-id', O1, '--star', '1', '--execute'], noChange);
    assert.equal(c.r.code, 0, c.r.err);
    assert.equal(item(c.r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(c.r).blocked, false, 'needing no change is not being blocked');
    assert.deepEqual(noChange.writes, []);
    // the edges: 500 characters is written back, 501 is not; flags 0 and 5 are written back, 6 is not
    for (const [remark, ok] of [['x'.repeat(500), true], ['x'.repeat(501), false]]) {
        const s = fresh();
        s.orders.set(O1, { remark, star: 1 });
        const r = await go(['--order-id', O1, '--star', '2', '--execute'], s);
        assert.equal(r.r.code, ok ? 0 : 1, `remark of ${remark.length}`);
        assert.equal(s.writes.length, ok ? 1 : 0, `remark of ${remark.length}`);
    }
    for (const [star, ok] of [[0, true], [5, true], [6, false], [9, false]]) {
        const s = fresh();
        s.orders.set(O1, { remark: 'old', star });
        const r = await go(['--order-id', O1, '--remark', 'new', '--execute'], s);
        assert.equal(r.r.code, ok ? 0 : 1, `star ${star}`);
        assert.equal(s.writes.length, ok ? 1 : 0, `star ${star}`);
    }
    // a block and the platform's own gate at once: one reason is enough, and neither is sent
    const twice = fresh();
    twice.orders.set(O1, { remark: long, star: 1, action_map: OTHER_ACTIONS });
    const both2 = await go(['--order-id', O1, '--star', '2', '--execute'], twice);
    assert.equal(item(both2.r).notSent, true);
    assert.deepEqual(twice.writes, []);
});

test('a batch whose orders read DIFFERENT states: the flat restore is not one agreement (one request sets one flag and one remark), so the result lists restoreByState — one agreement per previous state — and each one, run on its own, puts its orders back', async () => {
    const state = fresh();
    state.orders.set(O3, { remark: '测试旧备注甲', star: 1 }); // reads the same state as O1
    const first = await go([...args(`${O1},${O2},${O3}`), '--execute'], state);
    assert.equal(first.r.code, 0, first.r.err);
    const res = first.r.json();
    assert.equal(res.restore.length, 3, 'the flat restore lists every order that was written');
    assert.deepEqual(res.restoreByState, [
        { orders: [O1, O3], to: stateText(1, '测试旧备注甲'), agreement: { targets: [{ id: O1, to: stateText(1, '测试旧备注甲'), from: WANT }, { id: O3, to: stateText(1, '测试旧备注甲'), from: WANT }] } },
        { orders: [O2], to: stateText(2, '测试旧备注乙'), agreement: { targets: [{ id: O2, to: stateText(2, '测试旧备注乙'), from: WANT }] } },
    ], 'orders that read the same state share one agreement; the groups keep the order the states first appear in');
    assert.match(res.restoreNote, /these orders read different states before the write, and one request sets one flag and one remark: run this command once per group of restoreByState, each with its own --agreement/);
    assert.match(first.r.err, /restoreByState/, 'the operator is told on stderr too');
    assert.match(res.undo, /restoreByState/);
    // asking the flat list as one agreement is what it always was: a usage error — and the message now points to the way back
    const flat = await go(['--agreement', agree(res.restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], state);
    assert.equal(flat.r.code, 2);
    assert.match(flat.r.err, /the agreement asks for different states/);
    assert.match(flat.r.err, /restoreByState/);
    assert.equal(state.writes.length, 1, 'nothing was sent by the refused agreement');
    // each group's agreement is a way back on its own
    for (const group of res.restoreByState) {
        const undone = await go(['--agreement', agree(group.agreement.targets), '--execute'], state);
        assert.equal(undone.r.code, 0, undone.r.err);
        for (const id of group.orders) assert.equal(item(undone.r, id).outcome, 'VERIFIED_SUCCESS', id);
        assert.deepEqual(formPairs(state.writes.at(-1).body).find(([k]) => k === 'order_id'), ['order_id', group.orders.join(',')], 'one request per state, holding only its own orders');
    }
    assert.deepEqual([...state.orders], [[O1, { remark: '测试旧备注甲', star: 1 }], [O2, { remark: '测试旧备注乙', star: 2 }], [O3, { remark: '测试旧备注甲', star: 1 }]], 'every order is back in the state it read');
    assert.equal(state.writes.length, 3, 'one write for the batch, one for each previous state');
    // orders that all read the same state: one group, no note — and the flat restore is itself that agreement
    const same = fresh();
    same.orders.set(O2, { remark: '测试旧备注甲', star: 1 });
    const one = await go([...args(`${O1},${O2}`), '--execute'], same);
    assert.equal(one.r.json().restoreByState.length, 1);
    assert.equal(one.r.json().restoreNote, undefined);
    assert.doesNotMatch(one.r.err, /restoreByState/);
    assert.deepEqual(one.r.json().restoreByState[0].agreement.targets, one.r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const back = await go(['--agreement', agree(one.r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], same);
    assert.equal(back.r.code, 0, back.r.err);
    // nothing written, nothing to restore
    const none = await go(args(O1), fresh());
    assert.deepEqual(none.r.json().restoreByState, []);
    assert.equal(none.r.json().restoreNote, undefined);
});

test('an order whose PREVIOUS state the page\'s own form could not send (a flag outside 0..5, a remark over 500 characters) is written when both parts are asked for — and has NO restore: the result says why, instead of advertising an agreement this same command refuses', async () => {
    for (const [label, before, reason] of [
        ['a flag of 7', { remark: '测试旧备注甲', star: 7 }, /the flag it read \(7\) is not one of the page's flag options 0\.\.5/],
        ['a flag of 6', { remark: '测试旧备注甲', star: 6 }, /the flag it read \(6\) is not one of the page's flag options 0\.\.5/],
        ['a negative flag', { remark: '测试旧备注甲', star: -1 }, /the flag it read \(-1\) is not one of the page's flag options 0\.\.5/],
        ['a remark of 501 characters', { remark: 'x'.repeat(501), star: 1 }, /the remark it read is 501 characters and the page's dialog allows at most 500/],
        ['a remark of 600 characters', { remark: 'x'.repeat(600), star: 1 }, /the remark it read is 600 characters and the page's dialog allows at most 500/],
        ['both', { remark: 'x'.repeat(501), star: 9 }, /the flag it read \(9\) is not one of the page's flag options 0\.\.5/],
    ]) {
        const state = fresh();
        state.orders.set(O1, before);
        const { r } = await go([...args(O1), '--execute'], state);
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', label);
        assert.deepEqual(state.orders.get(O1), { remark: NEW_REMARK, star: 4 }, `${label}: it was written`);
        const res = r.json();
        assert.deepEqual(res.restore, [], `${label}: no restore is advertised`);
        assert.deepEqual(res.restoreByState, [], label);
        assert.equal(item(r).restore, null, label);
        assert.match(item(r).restoreNote, reason, label);
        assert.match(item(r).restoreNote, /^no restore for this order: .*; this command asks only for states the page's own form can send, so it does not take such a state back as an agreement \(what the order read is in currentValue\)$/, label);
        assert.equal(item(r).currentValue, stateText(before.star, before.remark), `${label}: what it read is still there, for whoever puts it back by hand`);
        assert.match(res.notes.join(' '), /^no restore for 1 order\(s\) \(1000000000000000101\): the state they read before the write is one the page's own form cannot send \(a flag outside 0\.\.5, a remark over 500 characters\), and this command does not take such a state back as an agreement; what each read is in items\[\]\.currentValue$/, label);
        assert.match(r.err, /note: no restore for 1 order\(s\) \(1000000000000000101\)/, `${label}: the operator is told on stderr too`);
        assert.equal(res.restoreNote, undefined, `${label}: the "different states" note is another thing`);
        assert.match(res.undo, /an order whose previous state the page's own form could not send \(a flag outside 0\.\.5, a remark over 500 characters\) has no restore/, label);
        noSecrets(r);
    }
    // a state in limits is unchanged: its restore is there, and the same command takes it (the edges: flag 0 and 5, a remark of 0 and of exactly 500 characters)
    for (const before of [{ remark: 'old', star: 0 }, { remark: 'old', star: 5 }, { remark: '', star: 1 }, { remark: 'x'.repeat(500), star: 1 }]) {
        const state = fresh();
        state.orders.set(O1, before);
        const first = await go([...args(O1), '--execute'], state);
        assert.equal(first.r.code, 0, first.r.err);
        assert.equal(item(first.r).restoreNote, undefined);
        assert.equal(first.r.json().notes, undefined);
        assert.deepEqual(first.r.json().restore, [{ targetId: O1, to: stateText(before.star, before.remark), from: WANT }]);
        const back = await go(['--agreement', agree(first.r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], state);
        assert.equal(back.r.code, 0, back.r.err);
        assert.deepEqual(state.orders.get(O1), before, 'put back');
    }
    // a batch: the order in limits keeps its restore (and it runs), the one outside them has none and is named
    const batch = fresh();
    batch.orders.set(O2, { remark: 'old-2', star: 7 });
    const first = await go([...args(`${O1},${O2}`), '--execute'], batch);
    assert.equal(first.r.code, 0, first.r.err);
    const res = first.r.json();
    assert.deepEqual(res.restore.map((x) => x.targetId), [O1]);
    assert.deepEqual(res.restoreByState.map((g) => g.orders), [[O1]]);
    assert.notEqual(item(first.r, O1).restore, null);
    assert.equal(item(first.r, O1).restoreNote, undefined);
    assert.equal(item(first.r, O2).restore, null);
    assert.match(item(first.r, O2).restoreNote, /the flag it read \(7\)/);
    assert.match(res.notes.join(' '), /^no restore for 1 order\(s\) \(1000000000000000102\)/);
    const undone = await go(['--agreement', agree(res.restoreByState[0].agreement.targets), '--execute'], batch);
    assert.equal(undone.r.code, 0, undone.r.err);
    assert.deepEqual(batch.orders.get(O1), { remark: '测试旧备注甲', star: 1 });
    assert.deepEqual(batch.orders.get(O2), { remark: NEW_REMARK, star: 4 }, 'the other one has no way back in this tool: it stays as written');
    // two orders outside the limits are both named
    const two = fresh();
    two.orders.set(O1, { remark: 'x'.repeat(501), star: 1 });
    two.orders.set(O2, { remark: 'old-2', star: 7 });
    const both = await go([...args(`${O1},${O2}`), '--execute'], two);
    assert.deepEqual(both.r.json().restore, []);
    assert.match(both.r.json().notes.join(' '), /^no restore for 2 order\(s\) \(1000000000000000101, 1000000000000000102\)/);
    // a run that wrote nothing has no restore to withdraw, and says nothing about one
    const noneWritten = fresh();
    noneWritten.orders.set(O1, { remark: 'old', star: 7 });
    const preview = await go(args(O1), noneWritten);
    assert.deepEqual(preview.r.json().restore, []);
    assert.equal(preview.r.json().notes, undefined);
    assert.equal(item(preview.r).restoreNote, undefined);
    const refused = fresh('refuse');
    refused.orders.set(O1, { remark: 'old', star: 7 });
    const notWritten = await go([...args(O1), '--execute'], refused);
    assert.equal(item(notWritten.r).outcome, 'FAILED');
    assert.equal(item(notWritten.r).restoreNote, undefined, 'a refused write changed nothing: nothing to take back, nothing to explain');
    assert.equal(notWritten.r.json().notes, undefined);
});

test('the restore is withdrawn exactly for the states this command\'s own agreement reader refuses: restoreRefusal and the reader agree on every edge of the page\'s limits', async () => {
    const edges = [
        { star: 0, remark: '' }, { star: 5, remark: 'x'.repeat(500) }, { star: 3, remark: 'a' }, { star: 6, remark: 'a' }, { star: -1, remark: 'a' }, { star: 2, remark: 'x'.repeat(501) },
        { star: 99, remark: 'x'.repeat(501) }, { star: 1, remark: '备'.repeat(500) }, { star: 1, remark: '备'.repeat(501) },
        // the page counts a surrogate pair as ONE character: 500 emoji are at the limit (UTF-16 length 1000), 501 are over it
        { star: 1, remark: EMOJI.repeat(300) }, { star: 1, remark: EMOJI.repeat(500) }, { star: 1, remark: EMOJI.repeat(501) }, { star: 1, remark: `${EMOJI.repeat(250)}${'x'.repeat(250)}` }, { star: 1, remark: `${EMOJI.repeat(250)}${'x'.repeat(251)}` },
    ];
    for (const state of edges) {
        const file = agree([{ id: O1, to: stateText(state.star, state.remark), from: WANT }]);
        const accepted = (await go(['--agreement', file], fresh())).r.code === 0; // a preview of the agreement: a usage error (2) comes before any transport
        assert.equal(restoreRefusal(state) === undefined, accepted, `flag ${state.star}, remark of ${state.remark.length}`);
    }
    assert.equal(restoreRefusal({ star: 4, remark: 'fine' }), undefined);
    assert.equal(restoreRefusal({ star: 7, remark: 'x'.repeat(501) }), 'the flag it read (7) is not one of the page\'s flag options 0..5', 'the flag is reported first');
    assert.equal(restoreRefusal({ star: 1, remark: 'x'.repeat(501) }), 'the remark it read is 501 characters and the page\'s dialog allows at most 500');
    assert.equal(restoreRefusal({ star: 1.5, remark: 'a' }), 'the flag it read (1.5) is not one of the page\'s flag options 0..5');
});

test('one order, only --star or only --remark: the half that was not asked for is written back as read, so it is guarded like an approved baseline — re-read just before the send, and a colleague\'s edit in between is STATE_CONFLICT, not overwritten', async () => {
    const edited = fresh();
    // a colleague edits the remark after this run's first read of the order: the second read of it (the re-read the guard makes just before the send) sees the edit
    edited.onRead = (id, n) => { if (id === O1 && n === 2) edited.orders.set(O1, { remark: 'COLLEAGUE-EDIT', star: 1 }); };
    const { r, p } = await go(['--order-id', O1, '--star', '5', '--execute'], edited);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the order changed between the read and the send: the part of the request that was to stay as it was would overwrite the change, so nothing was sent for it/);
    assert.doesNotMatch(item(r).detail, /COLLEAGUE-EDIT|测试旧备注甲/, 'no remark text in the detail');
    assert.deepEqual(edited.writes, [], 'nothing was written over the colleague\'s edit');
    assert.deepEqual(edited.orders.get(O1), { remark: 'COLLEAGUE-EDIT', star: 1 });
    assert.deepEqual(paths(p), [READ, READ], 'the pre-read and the re-read just before the send');
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().overall, 'REFUSED');
    // the same for --remark only, when the FLAG moves
    const flagged = fresh();
    flagged.onRead = (id, n) => { if (id === O1 && n === 2) flagged.orders.set(O1, { remark: '测试旧备注甲', star: 4 }); };
    const f = await go(['--order-id', O1, '--remark', '测试只改备注', '--execute'], flagged);
    assert.equal(item(f.r).outcome, 'STATE_CONFLICT');
    assert.deepEqual(flagged.writes, []);
    // nothing moved: the run goes on, with the extra re-read the guard needs
    const calm = await go(['--order-id', O1, '--star', '5', '--execute'], fresh());
    assert.equal(calm.r.code, 0, calm.r.err);
    assert.deepEqual(paths(calm.p), [READ, READ, WRITE, READ], 'pre-read, re-read, write, read-back');
    assert.equal(item(calm.r).outcome, 'VERIFIED_SUCCESS');
    // both parts asked for: nothing is written back from the read, so there is nothing to guard — no re-read
    const whole = await go(['--order-id', O1, '--star', '5', '--remark', 'both', '--execute'], fresh());
    assert.deepEqual(paths(whole.p), [READ, WRITE, READ]);
    // a preview is not changed by the guard (it compares the read with itself)
    const preview = await go(['--order-id', O1, '--star', '5'], fresh());
    assert.equal(item(preview.r).outcome, 'PREVIEW');
    assert.deepEqual(paths(preview.p), [READ]);
    // an approved baseline the caller gave stays the caller's (and its own conflict text)
    const given = fresh();
    given.onRead = (id, n) => { if (id === O1 && n === 2) given.orders.set(O1, { remark: 'COLLEAGUE-EDIT', star: 1 }); };
    const g = await go(['--order-id', O1, '--star', '5', '--from-star', '1', '--from-remark', '测试旧备注甲', '--execute'], given);
    assert.equal(item(g.r).outcome, 'STATE_CONFLICT');
    assert.match(item(g.r).detail, /state changed after approval/);
    assert.deepEqual(given.writes, []);
});

test('a read command\'s usage error (order-remarks here) is worded for a read: too many ids say "this command takes at most 20 at a time", never "this write"', async () => {
    const ids = Array.from({ length: 21 }, (_, i) => `30000000000000009${String(i).padStart(2, '0')}`).join(',');
    const p = remarkPlatform(fresh());
    const r = await runCli(['fxg', 'order-remarks', '--order-id', ids], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--order-id names 21 ids; this command takes at most 20 at a time/);
    assert.doesNotMatch(r.err, /this write/);
    assert.equal(p.made, 0);
});

test('the helpers of the gates, one at a time: remarkActionRefusal reads only a declared absence (an own, truthy remark entry offers the action), writeBackRefusal only checks the parts that were not asked for, restoreGroups groups by the state read', () => {
    const offered = { remark: { biz_action: 'remark' } };
    assert.equal(remarkActionRefusal({ action_map: offered }), undefined);
    assert.equal(remarkActionRefusal({}), undefined, 'no map: the row says nothing');
    for (const nothing of [null, 'x', 7, true, []]) assert.equal(remarkActionRefusal({ action_map: nothing }), undefined, JSON.stringify(nothing));
    for (const declared of [{}, { ship: {} }, { remark: null }, { remark: false }, { remark: 0 }, { remark: '' }, { remark: undefined }]) {
        assert.match(remarkActionRefusal({ action_map: declared }), /does not offer the remark action/, JSON.stringify(declared));
    }
    // an entry the map only INHERITS is not the platform's word (a key is matched as an own key, never as a property name)
    assert.match(remarkActionRefusal({ action_map: Object.create(offered) }), /does not offer the remark action/);
    assert.equal(remarkActionRefusal({ action_map: { ...offered, constructor: null } }), undefined);
    const row = (star, remark) => ({ star, remark });
    assert.equal(writeBackRefusal(row(1, 'x'), { star: 2 }), undefined);
    assert.equal(writeBackRefusal(row(7, 'x'), { star: 2 }), undefined, 'the flag is asked for: it is not written back');
    assert.equal(writeBackRefusal(row(1, 'x'.repeat(600)), { remark: 'y' }), undefined, 'the remark is asked for: it is not written back');
    assert.match(writeBackRefusal(row(7, 'x'), { remark: 'y' }), /the flag this order reads \(7\)/);
    assert.match(writeBackRefusal(row(-1, 'x'), { remark: 'y' }), /the flag this order reads \(-1\)/);
    assert.match(writeBackRefusal(row(1, 'x'.repeat(501)), { star: 2 }), /the remark this order reads is 501 characters/);
    assert.equal(writeBackRefusal(row(1, 'x'.repeat(500)), { star: 2 }), undefined);
    assert.equal(writeBackRefusal(row(5, ''), {}), undefined, 'neither part asked for cannot happen at the command, and a valid read is fine');
    assert.match(writeBackRefusal(row(7, 'x'.repeat(501)), {}), /the flag this order reads/, 'the flag is reported first');
    // restoreGroups
    assert.deepEqual(restoreGroups([]), []);
    const a = { targetId: O1, to: stateText(1, 'a'), from: WANT };
    const b = { targetId: O2, to: stateText(2, 'b'), from: WANT };
    const c = { targetId: O3, to: stateText(1, 'a'), from: WANT };
    assert.deepEqual(restoreGroups([a, b, c]).map((g) => [g.to, g.orders]), [[stateText(1, 'a'), [O1, O3]], [stateText(2, 'b'), [O2]]]);
    assert.deepEqual(restoreGroups([a]), [{ orders: [O1], to: a.to, agreement: { targets: [{ id: O1, to: a.to, from: WANT }] } }]);
    assert.deepEqual(restoreGroups([{ targetId: O1, to: null, from: WANT }]), [], 'a previous state that is not a value has no agreement');
});

test('the reads before a write are made a few at a time: twenty orders, at most four requests in flight, and still ONE write', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `10000000000000004${String(i).padStart(2, '0')}`);
    const orders = new Map(ids.map((id, i) => [id, { remark: `测试旧备注${i}`, star: i % 6 }]));
    let inFlight = 0;
    let peak = 0;
    const writes = [];
    const p = makePlatform(async ({ url, body }) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 3));
        try {
            if (url.pathname === '/api/order/searchlist') {
                const id = url.searchParams.get('order_id');
                const o = orders.get(id);
                return answered(url.href, { st: 0, code: 0, msg: 'success', data: o ? [orderRow(id, o)] : [], total: o ? 1 : 0, page: 0, size: 10 });
            }
            writes.push(body);
            const fields = Object.fromEntries(formPairs(body));
            for (const id of fields.order_id.split(',')) orders.set(id, { remark: fields.seller_words, star: Number(fields.star) });
            return answered(url.href, { code: 0, msg: 'success', data: {} });
        } finally { inFlight -= 1; }
    });
    const r = await runCli(['fxg', 'order-remark', '--order-id', ids.join(','), '--star', '4', '--remark', NEW_REMARK, '--execute'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items.length, 20);
    assert.equal(r.json().items.every((it) => it.outcome === 'VERIFIED_SUCCESS'), true);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
    assert.equal(writes.length, 1);
    assert.equal(formPairs(writes[0]).find(([k]) => k === 'order_id')[1], ids.join(','));
    assert.equal(p.closed, p.made);
});

test('the limits at their edges: a remark of 500 characters passes and 501 does not (the page\'s rule); twenty orders pass and twenty-one do not (this tool\'s own ceiling)', async () => {
    const edge = await go(['--order-id', O1, '--star', '1', '--remark', 'x'.repeat(500)], fresh());
    assert.equal(edge.r.code, 0, edge.r.err);
    assert.equal(edge.r.json().request.body.seller_words.length, 500);
    const over = await go(['--order-id', O1, '--star', '1', '--remark', 'x'.repeat(501)], fresh());
    assert.equal(over.r.code, 2);
    assert.equal(over.p.made, 0, 'refused before a transport was made');
    assert.match(over.r.err, /501 characters/);
    const ids = (n) => Array.from({ length: n }, (_, i) => `30000000000000009${String(i).padStart(2, '0')}`).join(',');
    const state = fresh();
    for (const id of ids(21).split(',')) state.orders.set(id, { remark: '', star: 0 });
    const twenty = await go(['--order-id', ids(20), '--star', '2', '--remark', 'x'], state);
    assert.equal(twenty.r.code, 0, twenty.r.err);
    assert.equal(twenty.r.json().items.length, 20);
    const twentyOne = await go(['--order-id', ids(21), '--star', '2', '--remark', 'x'], fresh());
    assert.equal(twentyOne.r.code, 2);
    assert.equal(twentyOne.p.made, 0);
});

test('what the request lacks of the page\'s own is said, in the help and in the result, as every goods write says it — and it really is lacking: the order app\'s request class adds __token and _lid, and this write sends neither', async () => {
    const { r, p } = await go([...args(O1), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const lacking = r.json().evidence.notSent;
    assert.equal(lacking, ORDER_PAGE_ONLY);
    assert.match(lacking, /__token and _lid \(query and body\)/);
    assert.match(lacking, /the order app's request class adds to every request of the page: this tool sends neither; whether a write needs them is not known/);
    assert.doesNotMatch(lacking, /X-TT-From/, 'the order app sets no such header (main.e778811b.js has none)');
    assert.equal(r.json().evidence.grade, 'B');
    const help = orderRemark.help.replace(/\s+/g, ' ');
    assert.match(help, /Not sent, unlike the page's own request: the request class's __token and _lid \(query and body\); whether the platform requires either of them for a write is not known \(a refusal comes back as its own words, FAILED, and is never retried\)\. Availability: registered and previewable/);
    const sent = p.requests.find((x) => x.method === 'POST');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']], 'nothing but the content type is set on the request');
    const url = new URL(sent.url);
    for (const absent of ['__token', '_lid']) assert.equal(url.searchParams.has(absent), false, absent);
    assert.doesNotMatch(sent.body, /__token|_lid/);
    // the preview says it too: it is the same result shape
    const preview = await go(args(O1), fresh());
    assert.equal(preview.r.json().evidence.notSent, ORDER_PAGE_ONLY);
});

test('the remark is counted the way the page counts it: a surrogate pair is ONE character (async-validator\'s range rule), so 500 emoji pass and 501 do not; a lone surrogate counts one — the page\'s rule, not the UTF-16 length', async () => {
    assert.equal(EMOJI.length, 2, 'the fixture: one character for the page, two code units');
    assert.equal(remarkLength(''), 0);
    assert.equal(remarkLength('x'.repeat(500)), 500);
    assert.equal(remarkLength('备'.repeat(500)), 500);
    assert.equal(remarkLength(EMOJI.repeat(300)), 300, 'UTF-16 length 600');
    assert.equal(remarkLength(`a${EMOJI}备`), 3);
    assert.equal(remarkLength('\uD83D'), 1, 'a lone high surrogate');
    assert.equal(remarkLength('\uDE00'), 1, 'a lone low surrogate');
    assert.equal(remarkLength('\uDE00\uD83D'), 2, 'low before high is no pair');
    assert.equal(remarkLength('\uD83D\uD83D\uDE00'), 2, 'a lone high surrogate, then a pair');
    // the page's rule, verbatim (async-validator range, ffa-order 6215.27bede72.js @601018): the same number for every sample
    const page = (t) => t.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '_').length;
    for (const sample of ['', 'abc', EMOJI, EMOJI.repeat(7), `${EMOJI}x${EMOJI}`, '\uD83D', '\uDE00\uD83D', '\u{20BB7}\u{1F468}\u200D\u{1F469}', '备注\u{1F600}!']) assert.equal(remarkLength(sample), page(sample), JSON.stringify(sample));
    // --remark of 300 emoji (600 code units) is allowed, exactly 500 is the edge, 501 is over: usage error, before a transport
    const three = await go(['--order-id', O1, '--star', '2', '--remark', EMOJI.repeat(300)], fresh());
    assert.equal(three.r.code, 0, three.r.err);
    assert.equal(three.r.json().request.body.seller_words, EMOJI.repeat(300));
    const edge = await go(['--order-id', O1, '--star', '2', '--remark', EMOJI.repeat(500), '--execute'], fresh());
    assert.equal(edge.r.code, 0, edge.r.err);
    assert.equal(item(edge.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(edge.state.orders.get(O1).remark, EMOJI.repeat(500), 'written and read back exactly');
    assert.equal(formPairs(edge.state.writes[0].body).find(([k]) => k === 'seller_words')[1], EMOJI.repeat(500), 'the page\'s encoder wrote the pairs as UTF-8: the platform received the same 500 characters');
    const over = await go(['--order-id', O1, '--star', '2', '--remark', EMOJI.repeat(501)], fresh());
    assert.equal(over.r.code, 2);
    assert.equal(over.p.made, 0, 'refused before a transport was made');
    assert.match(over.r.err, /--remark is 501 characters; the page allows at most 500/, 'the message counts as the page counts');
    const mixed = await go(['--order-id', O1, '--star', '2', '--remark', `${EMOJI.repeat(250)}${'x'.repeat(251)}`], fresh());
    assert.equal(mixed.r.code, 2);
    assert.match(mixed.r.err, /--remark is 501 characters/);
});

test('an order whose remark is 300 emoji (600 code units, 300 characters for the page) is not blocked for a flag-only change and keeps its restore — the page\'s form could send it, so neither the write-back check nor the restore refuses it', async () => {
    const long = EMOJI.repeat(300);
    const state = fresh();
    state.orders.set(O1, { remark: long, star: 1 });
    const preview = await go(['--order-id', O1, '--star', '3'], state);
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).blocked, false, 'not blocked');
    assert.equal(item(preview.r).outcome, 'PREVIEW');
    assert.equal(preview.r.json().request.body.seller_words, long, 'written back as it was read');
    const run = await go(['--order-id', O1, '--star', '3', '--execute'], state);
    assert.equal(run.r.code, 0, run.r.err);
    assert.equal(item(run.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.orders.get(O1), { remark: long, star: 3 });
    assert.deepEqual(run.r.json().restore, [{ targetId: O1, to: stateText(1, long), from: stateText(3, long) }], 'the way back is offered');
    assert.equal(item(run.r).restoreNote, undefined);
    assert.equal(run.r.json().notes, undefined);
    // and the same command takes that restore as an agreement: the round trip
    const back = await go(['--agreement', agree(run.r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.deepEqual(state.orders.get(O1), { remark: long, star: 1 });
    // over the page's limit (501 emoji) it is still blocked and has no restore
    const over = fresh();
    over.orders.set(O1, { remark: EMOJI.repeat(501), star: 1 });
    const blocked = await go(['--order-id', O1, '--star', '3', '--execute'], over);
    assert.equal(item(blocked.r).outcome, 'FAILED');
    assert.equal(item(blocked.r).notSent, true);
    assert.match(item(blocked.r).detail, /the remark this order reads is 501 characters; the page's dialog allows at most 500/);
    assert.deepEqual(over.writes, []);
    // the units
    assert.equal(writeBackRefusal({ star: 1, remark: long }, { star: 2 }), undefined);
    assert.equal(writeBackRefusal({ star: 1, remark: EMOJI.repeat(500) }, { star: 2 }), undefined);
    assert.match(writeBackRefusal({ star: 1, remark: EMOJI.repeat(501) }, { star: 2 }), /the remark this order reads is 501 characters/);
    assert.equal(restoreRefusal({ star: 1, remark: long }), undefined);
    assert.equal(restoreRefusal({ star: 1, remark: EMOJI.repeat(500) }), undefined);
    assert.equal(restoreRefusal({ star: 1, remark: EMOJI.repeat(501) }), 'the remark it read is 501 characters and the page\'s dialog allows at most 500');
    // an order that READ 501 emoji and is written with both parts given: written, and no restore (the reader would refuse such a state)
    const both = await go(['--order-id', O1, '--star', '3', '--remark', 'short', '--execute'], over);
    assert.equal(both.r.code, 0, both.r.err);
    assert.equal(item(both.r).restore, null);
    assert.match(item(both.r).restoreNote, /the remark it read is 501 characters and the page's dialog allows at most 500/);
});

test('an agreement whose "to" or "from" is not text says which one', async () => {
    for (const [targets, pattern] of [
        [[{ id: O1, to: 4 }], /agreement target \d+: "to" must be the state as JSON text/],
        [[{ id: O1, to: WANT, from: 1 }], /agreement target \d+: "from" must be the state as JSON text/],
        [[{ id: O1, to: 'not json' }], /"to" is not the state as JSON text/],
    ]) {
        const p = remarkPlatform(fresh());
        const r = await runCli(['fxg', 'order-remark', '--agreement', agree(targets)], p, COMMANDS);
        assert.equal(r.code, 2, r.err);
        assert.match(r.err, pattern);
        assert.equal(p.made, 0);
    }
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const twentyOne = Array.from({ length: 21 }, (_, i) => `40000000000000001${String(i).padStart(2, '0')}`).join(',');
    const long = 'x'.repeat(501);
    const badAgreements = [
        ['not-json-state', [{ id: O1, to: 'not json' }]],
        ['state with an extra key', [{ id: O1, to: JSON.stringify({ star: 1, remark: 'x', more: 1 }) }]],
        ['state without star', [{ id: O1, to: JSON.stringify({ remark: 'x' }) }]],
        ['a star out of range', [{ id: O1, to: JSON.stringify({ star: 6, remark: 'x' }) }]],
        ['a fractional star', [{ id: O1, to: JSON.stringify({ star: 1.5, remark: 'x' }) }]],
        ['a remark that is not text', [{ id: O1, to: JSON.stringify({ star: 1, remark: 5 }) }]],
        ['a remark that is too long', [{ id: O1, to: JSON.stringify({ star: 1, remark: long }) }]],
        ['a state that is an array', [{ id: O1, to: '[1,2]' }]],
        ['a state with __proto__', [{ id: O1, to: '{"__proto__":{"a":1},"star":1,"remark":"x"}' }]],
        ['to that is a number', [{ id: O1, to: 4 }]],
        ['from that is not a state', [{ id: O1, to: WANT, from: 'x' }]],
        ['from that is a number', [{ id: O1, to: WANT, from: 1 }]],
        ['different states in one agreement', [{ id: O1, to: WANT }, { id: O2, to: stateText(3, 'x') }]],
    ];
    const cases = [
        [], ['--order-id', O1], ['--star', '3'], ['--remark', 'x'],
        ['--order-id', 'abc', '--star', '1'], ['--order-id', '007', '--star', '1'], ['--order-id', `${O1},${O1}`, '--star', '1', '--remark', 'x'],
        ['--order-id', 'constructor', '--star', '1'], ['--order-id', '__proto__', '--star', '1'], ['--order-id', 'toString', '--star', '1'],
        ['--order-id', twentyOne, '--star', '1', '--remark', 'x'],
        ['--order-id', O1, '--star', '6'], ['--order-id', O1, '--star', '-1'], ['--order-id', O1, '--star', 'x'], ['--order-id', O1, '--star', '3.5'], ['--order-id', O1, '--star', '03'],
        ['--order-id', O1, '--remark', long],
        ['--order-id', `${O1},${O2}`, '--star', '1'], ['--order-id', `${O1},${O2}`, '--remark', 'x'],
        ['--order-id', O1, '--star', '1', '--from-star', '1'], ['--order-id', O1, '--star', '1', '--from-remark', 'x'], ['--order-id', O1, '--star', '1', '--from-star', '-1', '--from-remark', 'x'], ['--order-id', O1, '--star', '1', '--from-star', '1.5', '--from-remark', 'x'], ['--order-id', O1, '--star', '1', '--from-star', '2718281', '--from-remark', 'x'],
        ['--order-id', O1, '--star', '1', '--transport', 'http'], ['--order-id', O1, '--star', '1', '--transport', 'http', '--session-file', '/x'],
        ['--agreement', '/nonexistent/agreement.json'],
        ['--agreement', agree([{ id: O1, to: WANT }]), '--order-id', O1], ['--agreement', agree([{ id: O1, to: WANT }]), '--star', '1'],
        ...badAgreements.map(([, targets]) => ['--agreement', agree(targets)]),
        ['--order-id', O1, '--star', '1', '--execute=maybe'], ['--order-id', O1, '--star', '1', '--bogus'],
    ];
    for (const argv of cases) {
        const p = remarkPlatform(fresh());
        const r = await runCli(['fxg', 'order-remark', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 120)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 120));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 120)}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified (usage error, nothing sent), and DY_TRANSPORT never turns this write into one', async () => {
    const p = remarkPlatform(fresh());
    const r = await runCli(['fxg', 'order-remark', ...args(O1), '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await runCli(['fxg', 'order-remark', ...args(O1)], remarkPlatform(fresh()), COMMANDS, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.code, 0, 'DY_TRANSPORT applies to the read commands only: the write stays on the page transport');
});

test('the result and stderr carry no cookie, token, header or buyer field; the request in the result has no headers', async () => {
    const { r } = await go([...args(O1), '--execute'], fresh());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
});

test('help: says what it is, that the flag is the same request, the page transport, restore, the availability and the outcome words', () => {
    const first = orderRemark.help.split('\n')[0];
    assert.match(first, /^dy fxg order-remark — .* \(WRITE: a preview unless --execute\)$/);
    const text = orderRemark.help.replace(/\s+/g, ' ');
    for (const word of [
        'the flag is the `star` field of this one request, there is no other flag endpoint', 'POST /api/order/addremarks', 'page transport is the way this write was designed for', 'over HTTP it is unverified',
        'Restore = the same command', 'Availability: registered and previewable', 'manual (offline) orders', 'VERIFIED_SUCCESS', 'ACCEPTED_UNVERIFIED', 'STATE_CONFLICT', '--execute', '--agreement',
        'The run\'s `restore` is that agreement when every order read the same state', 'restoreByState: one agreement per previous state, each run on its own with --agreement',
        'action_map does not offer the remark action', 'a flag outside 0..5 or a remark over 500 characters',
        'at most 500 characters (counted as the page counts: an emoji is one character)',
        'Not sent, unlike the page\'s own request: the request class\'s __token and _lid (query and body); whether the platform requires either of them for a write is not known (a refusal comes back as its own words, FAILED, and is never retried).',
    ]) {
        assert.ok(text.includes(word), word);
    }
    assert.doesNotMatch(text, /X-TT-From/, 'the order app\'s request class sets no such header: only the goods app\'s does');
    assert.doesNotMatch(text, /is exactly that agreement/, 'a batch of orders with different previous states has no single restore agreement');
});

test('the result names the platform function and the evidence: the flag and the remark are one request, grade B, not seen on the wire; the way back is this same command', async () => {
    const { r } = await go([...args(O1), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.match(res.platformFunction, /订单管理 › 添加备注 \/ 修改备注 \/ 批量备注 \(POST \/api\/order\/addremarks\): the remark \(seller_words\) and the flag \(star\) in one request/);
    assert.equal(res.evidence.grade, 'B');
    assert.match(res.evidence.wire, /has not been seen on the wire/);
    assert.match(res.undo, /restore is an agreement for this same command/);
    assert.equal(res.stagedNote, undefined, 'no staged marker any more');
});
