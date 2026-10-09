import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as hotDelete from '../src/commands/fxg/stock-hot-alarm-delete.mjs';
import { readTarget } from '../src/commands/fxg/stock-hot-alarm-delete.mjs';
import { hotDeleteFields, hotDeleteRequest } from '../src/commands/fxg/stock-hot-alarm-common.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, formPairs, makePlatform, runCli,
} from './fxg-write-helpers.mjs';
import { A1, P1, P2, P3, freshHot, hotPlatform, settingAnswer } from './fxg-stock-hot-platform.mjs';

// fxg stock-hot-alarm-delete: the whole matrix of test/write-reference.test.mjs for a DELETE with ONE target (a product's own hot-sell alarm row): preview writes nothing, a real delete with the identity
// check, conflict, refusal, lost answer, empty answer, accepted-but-not-applied, wall, login, token step, usage errors, and the absence read-back. Through the real dispatch (io.commands), a real
// PageTransport over a fake DevTools connection, and a stateful fake platform that answers only in the shapes the page's code reads. Every number here is made up.

const COMMANDS = { fxg: { 'stock-hot-alarm-delete': hotDelete } };
const QUERY = 'appid=1&_bid=ffa_order&aid=4272';
const READ = 'GET /order/alarm/getorderalarmsetting';
const WRITE = 'POST /order/alarm/operateproductsetting';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const P_NUM = '3000000000000003'; // the second row's product, sent as a JSON number
const A2 = '5100000000000002';

const go = async (argv, state, { env } = {}) => {
    const p = hotPlatform(state);
    const r = await runCli(['fxg', 'stock-hot-alarm-delete', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);
const has = (state, productId) => state.rows.some((x) => String(x.product_id) === productId);

test('a preview reads the settings once and deletes nothing: the row as it is now, "deleted" as the request, and the delete request a run would send', async () => {
    const { r, p, state } = await go(['--product-id', P1], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.rows.length, 2);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['product_id', P1, '1500', 'deleted', 'PREVIEW']);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/order/alarm/operateproductsetting', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        body: { id: '<digits>', operate_type: '3', appid: 1, _bid: 'ffa_order', aid: 4272 }, // the printed request hides digit runs that are not a target's id
    });
    assert.deepEqual(res.previous, { alertId: A1, alarmCount: 1500, operateType: 1, active: true });
    assert.deepEqual(res.recreation, { possible: true });
    assert.match(res.deletes, /a delete, not a pause/);
    assert.match(res.note, /request: what a run with --execute would send/);
    noSecrets(r);
});

test('request fidelity: the POST the page code makes — method, path, query, the form content type, the body string the page\'s encoder makes with its key order (id, operate_type "3"), nothing the page SDK adds', async () => {
    const { r, p } = await go(['--product-id', P1, '--execute'], freshHot());
    assert.equal(r.code, 0, r.err);
    const [read, write] = p.requests;
    assert.deepEqual([read.method, read.body, read.url], ['GET', null, `https://fxg.jinritemai.com/order/alarm/getorderalarmsetting?${QUERY}`]);
    assert.deepEqual([write.method, write.url], ['POST', `https://fxg.jinritemai.com/order/alarm/operateproductsetting?${QUERY}`]);
    assert.deepEqual(write.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    assert.equal(write.body, `id=${A1}&operate_type=3&appid=1&_bid=ffa_order&aid=4272`);
    assert.deepEqual(formPairs(write.body), [['id', A1], ['operate_type', '3'], ['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272']]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) {
        assert.equal(new URL(write.url).searchParams.has(added), false, added);
        assert.equal(write.body.includes(`${added}=`), false, added);
    }
    assert.equal(hotDeleteRequest(SITES.fxg, A1).body, write.body);
    assert.deepEqual(hotDeleteFields(A1), { id: A1, operate_type: '3', appid: 1, _bid: 'ffa_order', aid: 4272 });
});

test('a real delete: identity first, the settings read, ONE write, the read-back finds NO row — VERIFIED_SUCCESS; restorable is false and restore stays empty on purpose', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute', '--expect-shop-id', SHOP], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.equal(has(state, P1), false);
    assert.equal(has(state, P_NUM), true, 'the other row is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, null, 'the read-back saw no row');
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 4);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    assert.match(res.restoreNote, /cannot be undone by this tool/);
    noSecrets(r);
});

test('the row of the second product (its id sent as a JSON number, its value as text) is found and deleted by ITS alarm id', async () => {
    const { r, p, state } = await go(['--product-id', P_NUM, '--execute'], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests[1].body, `id=${A2}&operate_type=3&appid=1&_bid=ffa_order&aid=4272`);
    assert.equal(has(state, P_NUM), false);
    assert.equal(has(state, P1), true);
    assert.equal(item(r).currentValue, '2500');
});

test('an answer that carries data as well is fine (the page reads nothing of it); the read-back is what verifies', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshHot('ok-with-data'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the delete', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute', '--expect-shop-id', SHOP], freshHot('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(has(state, P1), true);
});

test('without --expect-* a real delete says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('a product without a row: NO_CHANGE_NEEDED, nothing is sent, nothing to restore (there is no request to make and no previous row)', async () => {
    const { r, p, state } = await go(['--product-id', P3, '--execute'], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r).currentValue, '(none)');
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().overall, 'NO_CHANGE');
    assert.equal('previous' in r.json(), false);
    const preview = await go(['--product-id', P3], freshHot());
    assert.equal(preview.r.json().request, undefined, 'a preview of nothing to do has no request');
});

test('the row can be made again only with a value `stock-hot-alarm-set` writes for a NEW row (1000 is the page\'s add box minimum, 1000000 this tool\'s own ceiling) and while the global alarm is on: recreation says which, with a note on stderr when it cannot', async () => {
    const low = freshHot('ok', { rows: [{ id: A1, product_id: P1, alarm_count: 500, operate_type: 1 }] });
    const l = await go(['--product-id', P1], low);
    assert.deepEqual(l.r.json().recreation, { possible: false, why: 'the row\'s value 500 is below 1000, the least the page\'s add box takes' });
    assert.match(l.r.err, /cannot be made again by `fxg stock-hot-alarm-set` as it is \(the row's value 500 is below 1000/);
    const off = await go(['--product-id', P1], freshHot('ok', { global: { on: false, count: 20000 } }));
    assert.deepEqual(off.r.json().recreation, { possible: false, globalAlarm: 'off: the page only adds a product while the global hot-sell alarm is on' });
    assert.match(off.r.err, /cannot be made again/);
    const both = await go(['--product-id', P1], freshHot('ok', { global: { on: false, count: 20000 }, rows: [{ id: A1, product_id: P1, alarm_count: 999, operate_type: 1 }] }));
    assert.equal(both.r.json().recreation.possible, false);
    assert.equal('why' in both.r.json().recreation && 'globalAlarm' in both.r.json().recreation, true);
    const edge = await go(['--product-id', P1], freshHot('ok', { rows: [{ id: A1, product_id: P1, alarm_count: 1000, operate_type: 1 }] }));
    assert.deepEqual(edge.r.json().recreation, { possible: true });
    const top = await go(['--product-id', P1], freshHot('ok', { rows: [{ id: A1, product_id: P1, alarm_count: 1000000, operate_type: 1 }] }));
    assert.deepEqual(top.r.json().recreation, { possible: true });
    const over = await go(['--product-id', P1], freshHot('ok', { rows: [{ id: A1, product_id: P1, alarm_count: 1000001, operate_type: 1 }] }));
    assert.equal(over.r.json().recreation.possible, false);
    assert.match(over.r.json().recreation.why, /above 1000000/);
});

test('the approved value (--from) no longer holds: STATE_CONFLICT and no delete; a preview says so and still exits 0; a value that holds is clean; a product with no row at the FIRST read has nothing to delete — NO_CHANGE_NEEDED whatever was approved', async () => {
    const stale = await go(['--product-id', P1, '--from', '999', '--execute'], freshHot());
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was 999, but this target currently reads 1500/);
    assert.deepEqual(paths(stale.p), [READ]);
    assert.deepEqual(stale.state.writes, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const preview = await go(['--product-id', P1, '--from', '999'], freshHot());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.r.json().request, undefined);
    const holds = await go(['--product-id', P1, '--from', '1500'], freshHot());
    assert.equal(item(holds.r).outcome, 'PREVIEW');
    assert.doesNotMatch(holds.r.err, /PREVIEW\]/);
    const gone = await go(['--product-id', P3, '--from', '1500'], freshHot());
    assert.equal(item(gone.r).outcome, 'NO_CHANGE_NEEDED', 'a product with no row has nothing to delete, whatever was approved');
});

test('the value changed between the read and the send: the conflict re-read finds it — STATE_CONFLICT, no delete (only with --from: without it nothing is re-read)', async () => {
    const moving = freshHot('ok', { onRead: (n) => { if (n === 2) moving.rows[0].alarm_count = 1700; } });
    const { r, p } = await go(['--product-id', P1, '--from', '1500', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved 1500, now 1700\)/);
    assert.deepEqual(paths(p), [READ, READ]);
    assert.deepEqual(moving.writes, []);
    const gone = freshHot('ok', { onRead: (n) => { if (n === 2) gone.rows.shift(); } });
    const g = await go(['--product-id', P1, '--from', '1500', '--execute'], gone);
    assert.equal(item(g.r).outcome, 'STATE_CONFLICT');
    assert.match(item(g.r).detail, /state changed after approval \(approved 1500, now \(none\)\)/);
    assert.deepEqual(gone.writes, []);
    const plain = await go(['--product-id', P1, '--execute'], freshHot());
    assert.deepEqual(paths(plain.p), [READ, WRITE, READ], 'no --from: no second read before the delete');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back finds the row still there, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute'], freshHot('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 预警设置失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(has(state, P1), true);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost after the platform deleted the row: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute'], freshHot('lost'));
    assert.equal(has(state, P1), false, 'the fake platform did delete it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
});

test('the connection is lost and the platform never deleted the row: counted and INDETERMINATE (the read-back still lists the row), never "not sent"', async () => {
    const { r, state } = await go(['--product-id', P1, '--execute'], freshHot('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(has(state, P1), true);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--product-id', P1, '--execute'], freshHot('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--product-id', P1, '--execute'], freshHot('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not delete: ACCEPTED_UNVERIFIED (the read-back still lists the row), exit 1 — a row that is still there is never a confirmed delete', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshHot('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    // the row is listed with another value (a soft "delete" that changed it): still not a confirmed delete
    const changed = freshHot('ok', { readAnswer: (n) => { const s = freshHot(); if (n > 1) s.rows[0].alarm_count = 1; return settingAnswer(s); } });
    const c = await go(['--product-id', P1, '--execute'], changed);
    assert.equal(item(c.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(c.r).detail, /a later read shows 1, which is neither the previous value \(1500\) nor the requested deleted/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--product-id', P1, '--execute'], freshHot('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--product-id', P1, '--execute'], freshHot('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(login.r.json().stop.requestSent, true);
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the delete was sent, the row says the read stopped, exit 76', async () => {
    const state = freshHot('ok');
    const p = makePlatform(({ url, body }) => {
        if (body) { state.writes.push(body); state.rows.shift(); return answered(url.href, { code: 0, msg: 'success' }); }
        state.reads += 1;
        return state.reads > 1 ? answered(url.href, {}, { status: 429 }) : answered(url.href, settingAnswer(state));
    });
    const r = await runCli(['fxg', 'stock-hot-alarm-delete', '--product-id', P1, '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.equal(p.closed, p.made);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshHot('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the read counts');
});

test('the anti-forgery token step stops the request: the delete was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--product-id', P1, '--execute'], freshHot('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--product-id', P1, '--execute'], freshHot('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
});

test('the read must fit the contract: a changed answer is SCHEMA_MISMATCH and nothing is deleted; the platform\'s error, a login and a wall pass through', async () => {
    const bad = freshHot('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: { order_setting: { hot_sell_alarm: 1 } } }) });
    const { r } = await go(['--product-id', P1, '--execute'], bad);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*host_sell_alarm_product_setting/);
    assert.deepEqual(bad.writes, []);
    const refused = await go(['--product-id', P1], freshHot('ok', { readAnswer: () => ({ code: 500, msg: '查询失败' }) }));
    assert.equal(refused.r.code, 1);
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    const login = await go(['--product-id', P1], freshHot('ok', { readAnswer: () => LOGIN_ANSWER }));
    assert.equal(login.r.code, 77);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'stock-hot-alarm-delete', '--product-id', P1], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.closed, wall.made);
    // a read-back that no longer fits the contract does not turn a delete into a success
    const state = freshHot('ok', { readAnswer: (n) => (n === 1 ? settingAnswer(state) : { code: 0, msg: 'success', data: {} }) });
    const after = await go(['--product-id', P1, '--execute'], state);
    assert.equal(after.r.code, 1);
    assert.notEqual(item(after.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(after.r).detail, /verification read failed/);
    assert.equal(after.r.json().platformWrites, 1);
});

test('readTarget: one product, an optional approved value; loose numbers, prototype keys and lists are usage errors', () => {
    assert.deepEqual(readTarget({ 'product-id': P1 }), { productId: P1, from: null });
    assert.deepEqual(readTarget({ 'product-id': P1, from: '1500' }), { productId: P1, from: '1500' });
    assert.deepEqual(readTarget({ 'product-id': P1, from: '1000000' }), { productId: P1, from: '1000000' });
    for (const bad of ['', '0', '01', '1000001', 'none', 'None', '1.5', ' 5', '5 ', 'constructor', '__proto__', '-1', '1e3', '1,2']) {
        assert.throws(() => readTarget({ 'product-id': P1, from: bad }), (e) => e.exitCode === 2, `--from ${JSON.stringify(bad)}`);
    }
    assert.throws(() => readTarget({}), /--product-id needs at least one id/);
    assert.throws(() => readTarget({ 'product-id': `${P1},${P2}` }), /names 2 ids; this write takes at most 1 at a time/);
    assert.throws(() => readTarget({ 'product-id': 'constructor' }), (e) => e.exitCode === 2);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const cases = [
        [], ['--from', '1500'], ['--product-id', `${P1},${P2}`], ['--product-id', 'abc'], ['--product-id', '0'], ['--product-id', '0123'], ['--product-id', P1, '--from', ''], ['--product-id', P1, '--from', 'none'],
        ['--product-id', P1, '--from', '1e3'], ['--product-id', P1, '--from', '__proto__'], ['--product-id', P1, '--execute=maybe'], ['--product-id', P1, '--bogus'], ['--product-id', P1, '--alarm-count', '5'],
        ['--product-id', P1, '--agreement', '/x'], ['--product-id', P1, '--transport', 'http'], ['--product-id', P1, '--session-file', '/x'], ['--product-id', P1, '--out', '/nonexistent-dir/x.json'],
    ];
    for (const argv of cases) {
        const p = hotPlatform(freshHot());
        const r = await runCli(['fxg', 'stock-hot-alarm-delete', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = hotPlatform(freshHot());
    const r = await runCli(['fxg', 'stock-hot-alarm-delete', '--product-id', P1, '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await go(['--product-id', P1], freshHot(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers and shows the fields, not the form string', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshHot());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.equal(typeof r.json().request.body, 'object');
    assert.match(r.json().requestContentType, /application\/x-www-form-urlencoded/);
    assert.match(r.json().evidence, /^B:/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('help: says it is a DELETE and not a pause, what page function it drives, that it cannot be undone, the absence read-back, the way back, the evidence grade and the availability', () => {
    assert.match(hotDelete.help.split('\n')[0], /^dy fxg stock-hot-alarm-delete — DELETE .*CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)$/);
    const text = hotDelete.help.replace(/\s+/g, ' ');
    for (const word of ['DELETE', 'not a pause', '「删除」', '是否确认删除', 'POST /order/alarm/operateproductsetting', 'operate_type "3"', 'GET /order/alarm/getorderalarmsetting', '--from <n>',
        'sent ONCE and never retried', '--transport http is refused', 'NO row for the product', 'restorable is false', 'restore` stays empty', 'stock-hot-alarm-set', 'a NEW row with a new id', 'recreation',
        'NO_CHANGE_NEEDED', 'evidence grade B', 'never executed for real']) {
        assert.ok(text.includes(word), word);
    }
});

test('help: --from is STATE_CONFLICT when the row reads another value or vanished between the first read and the send; a product with no row at the first read is NO_CHANGE_NEEDED whatever was approved', async () => {
    const text = hotDelete.help.replace(/\s+/g, ' ');
    for (const word of ['if the row reads another value, or it vanished between the first read and the send', 'nothing is written (STATE_CONFLICT)',
        'A product that has no row at the FIRST read has nothing to delete: NO_CHANGE_NEEDED, whatever was approved']) {
        assert.ok(text.includes(word), word);
    }
    assert.doesNotMatch(text, /\(or the row is gone\), nothing is written \(STATE_CONFLICT\)/, 'a row that is gone at the first read is not a conflict');
    // what the help says is what the run does, for both ways a row can be gone
    const atFirst = await go(['--product-id', P3, '--from', '1500', '--execute'], freshHot());
    assert.equal(item(atFirst.r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(atFirst.r.json().platformWrites, 0);
    const gone = freshHot('ok', { onRead: (n) => { if (n === 2) gone.rows.shift(); } });
    const between = await go(['--product-id', P1, '--from', '1500', '--execute'], gone);
    assert.equal(item(between.r).outcome, 'STATE_CONFLICT');
    assert.equal(between.r.json().platformWrites, 0);
});

test('the ceiling is not the page\'s add box\'s: the page\'s add box has a minimum of 1000 and NO maximum, so a row above 1000000 (one the page itself could have created) is outside THIS TOOL\'S range for a new row — the help, recreation and restoreNote say so', async () => {
    const big = await go(['--product-id', P1], freshHot('ok', { rows: [{ id: A1, product_id: P1, alarm_count: 2000000, operate_type: 1 }] }));
    const rec = big.r.json().recreation;
    assert.equal(rec.possible, false);
    assert.match(rec.why, /^the row's value 2000000 is above 1000000, the most this tool writes for a new row \(its own ceiling: the page's add box has no maximum\)$/);
    assert.match(big.r.err, /cannot be made again by `fxg stock-hot-alarm-set` as it is \(the row's value 2000000 is above 1000000, the most this tool writes for a new row/);
    const note = big.r.json().restoreNote;
    assert.match(note, /that command writes for a new row \(1000 to 1000000: 1000 is the least the page's add box takes, 1000000 is this tool's own ceiling, the page's add box has no maximum\)/);
    assert.doesNotMatch(note, /the page's add box takes \(1000 to 1000000\)/, 'the page\'s add box does not take "1000 to 1000000": it takes 1000 and more');
    const text = hotDelete.help.replace(/\s+/g, ' ');
    assert.ok(text.includes('only with a value that command writes for a NEW row, from 1000 to 1000000 (1000000 is the page\'s ceiling for a row\'s edit and for the global value; the page\'s add box has a minimum of 1000 and NO maximum, so for a NEW row it is this tool\'s own ceiling, stricter than the page)'));
    assert.doesNotMatch(text, /a value the page's add box takes/);
});
