import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as hotSet from '../src/commands/fxg/stock-hot-alarm-set.mjs';
import { NONE, readTarget } from '../src/commands/fxg/stock-hot-alarm-set.mjs';
import { hotSetFields, hotSetRequest } from '../src/commands/fxg/stock-hot-alarm-common.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, formPairs, makePlatform, runCli,
} from './fxg-write-helpers.mjs';
import { A1, P1, P2, P3, freshHot, hotPlatform, settingAnswer } from './fxg-stock-hot-platform.mjs';

// fxg stock-hot-alarm-set: the whole matrix of test/write-reference.test.mjs for a command with ONE target (a product's hot-sell alarm value: CREATE when it has no row, UPDATE when it has one),
// through the real dispatch (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform that answers only in the shapes the page's code reads. Every number here is made up.

const COMMANDS = { fxg: { 'stock-hot-alarm-set': hotSet } };
const QUERY = 'appid=1&_bid=ffa_order&aid=4272';
const READ = 'GET /order/alarm/getorderalarmsetting';
const WRITE = 'POST /order/alarm/hotsellproductsetting';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const P_NUM = '3000000000000003'; // the second row's product, sent as a JSON number

const go = async (argv, state, { env } = {}) => {
    const p = hotPlatform(state);
    const r = await runCli(['fxg', 'stock-hot-alarm-set', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);
const countOf = (state, productId) => { const row = state.rows.find((x) => String(x.product_id) === productId); return row === undefined ? null : Number(row.alarm_count); };

test('a preview of an UPDATE reads the settings once and writes nothing: the value now and the value asked, and the request a run would send (with the row\'s id, which the printed request masks and `alertId` shows)', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--alarm-count', '3000'], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['product_id', P1, '1500', '3000', 'PREVIEW']);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/order/alarm/hotsellproductsetting', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        body: { product_id: P1, id: '<digits>', alarm_count: 3000, appid: 1, _bid: 'ffa_order', aid: 4272 }, // the printed request hides digit runs that are not a target's id; the alarm id is in `alertId`
    });
    assert.match(res.effect, /^update/);
    assert.equal(res.alertId, A1);
    assert.match(res.note, /request: what a run with --execute would send/);
    noSecrets(r);
});

test('a preview of a CREATE (the product has no row): current (none), no id in the request, the effect says create', async () => {
    const { r, p } = await go(['--product-id', P3, '--alarm-count', '1500'], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['(none)', '1500', 'PREVIEW']);
    assert.deepEqual(r.json().request.body, { product_id: P3, alarm_count: 1500, appid: 1, _bid: 'ffa_order', aid: 4272 });
    assert.match(r.json().effect, /^create/);
    assert.equal(r.json().alertId, null);
});

test('request fidelity: the POST the page code makes — method, path, query, the form content type, the body string the page\'s encoder makes with its key order, nothing the page SDK adds', async () => {
    const update = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot());
    assert.equal(update.r.code, 0, update.r.err);
    const [read, write] = update.p.requests;
    assert.deepEqual([read.method, read.body, read.url], ['GET', null, `https://fxg.jinritemai.com/order/alarm/getorderalarmsetting?${QUERY}`]);
    assert.deepEqual([write.method, write.url], ['POST', `https://fxg.jinritemai.com/order/alarm/hotsellproductsetting?${QUERY}`]);
    assert.deepEqual(write.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    assert.equal(write.body, `product_id=${P1}&id=${A1}&alarm_count=3000&appid=1&_bid=ffa_order&aid=4272`);
    assert.deepEqual(formPairs(write.body), [['product_id', P1], ['id', A1], ['alarm_count', '3000'], ['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272']]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) {
        assert.equal(new URL(write.url).searchParams.has(added), false, added);
        assert.equal(write.body.includes(`${added}=`), false, added);
    }
    assert.equal(hotSetRequest(SITES.fxg, { productId: P1, alertId: A1, count: 3000 }).body, write.body);
    const create = await go(['--product-id', P3, '--alarm-count', '1500', '--execute'], freshHot());
    assert.equal(create.p.requests[1].body, `product_id=${P3}&alarm_count=1500&appid=1&_bid=ffa_order&aid=4272`);
    assert.deepEqual(hotSetFields({ productId: P3, alertId: null, count: 1500 }), { product_id: P3, alarm_count: 1500, appid: 1, _bid: 'ffa_order', aid: 4272 });
});

test('a real UPDATE: identity first, the settings read, ONE write, the read-back — VERIFIED_SUCCESS; the restore is the same command with the old value guarded by the new', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute', '--expect-shop-id', SHOP], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.equal(countOf(state, P1), 3000);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, '3000');
    assert.deepEqual(res.restore, [{ targetId: P1, to: '1500', from: '3000' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 4);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    assert.equal(res.alertIdAfter, A1, 'the edit changed the same row');
    // and back, with the restore's own numbers
    const back = await go(['--product-id', P1, '--alarm-count', '1500', '--from', '3000', '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.equal(countOf(state, P1), 1500);
    noSecrets(r);
});

test('a real CREATE: the row appears, VERIFIED_SUCCESS, the new row\'s id is reported, and there is NO value to restore (the way back is the delete)', async () => {
    const { r, p, state } = await go(['--product-id', P3, '--alarm-count', '1500', '--execute', '--expect-shop-id', SHOP], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.equal(countOf(state, P3), 1500);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r).currentValue, item(r).observedValue], ['(none)', '1500']);
    assert.deepEqual(r.json().restore, []);
    assert.equal(item(r).restore, null);
    assert.match(r.json().alertIdAfter, /^51\d{14}$/);
    assert.match(r.json().restoreNote, /stock-hot-alarm-delete/);
});

test('an answer that carries data as well is fine (the page reads nothing of it); the read-back is what verifies', async () => {
    const { r } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('ok-with-data'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute', '--expect-shop-id', SHOP], freshHot('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(countOf(state, P1), 1500);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the product already has the value: NO_CHANGE_NEEDED, nothing is sent, nothing to restore; a value given as the row\'s text-typed number counts too', async () => {
    const same = await go(['--product-id', P1, '--alarm-count', '1500', '--execute'], freshHot());
    assert.equal(same.r.code, 0, same.r.err);
    assert.equal(item(same.r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(paths(same.p), [READ]);
    assert.equal(same.r.json().platformWrites, 0);
    assert.deepEqual(same.r.json().restore, []);
    assert.equal(same.r.json().overall, 'NO_CHANGE');
    const text = await go(['--product-id', P_NUM, '--alarm-count', '2500', '--execute'], freshHot());
    assert.equal(item(text.r).outcome, 'NO_CHANGE_NEEDED', 'the platform sent "2500" as text: the same number');
    assert.deepEqual(text.state.writes, []);
});

test('a NEW product is blocked while the global hot-sell alarm is off (the page\'s add button is disabled then): FAILED, notSent, nothing sent, with or without --execute; an UPDATE is not gated', async () => {
    const off = () => freshHot('ok', { global: { on: false, count: 20000 } });
    const preview = await go(['--product-id', P3, '--alarm-count', '1500'], off());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).blocked, true);
    assert.equal(preview.r.json().request, undefined, 'nothing would be sent');
    const run = await go(['--product-id', P3, '--alarm-count', '1500', '--execute'], off());
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r).outcome, 'FAILED');
    assert.equal(item(run.r).notSent, true);
    assert.match(item(run.r).detail, /the global hot-sell alarm is not on: the page only lets a product be ADDED while it is on/);
    assert.deepEqual(run.state.writes, []);
    const update = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], off());
    assert.equal(update.r.code, 0, update.r.err);
    assert.equal(item(update.r).outcome, 'VERIFIED_SUCCESS', 'a row\'s edit link is not gated by the switch on the page');
    assert.equal(countOf(update.state, P1), 3000);
});

test('the boundaries: a NEW product takes 1000 to 1000000 (1000 is the page\'s add box minimum, 1000000 this tool\'s own ceiling there), an existing row 1 to 1000000 (the page\'s edit) — 999 is blocked for a create and fine for an update; 1000000 fits, 1000001 is a usage error', async () => {
    const low = await go(['--product-id', P3, '--alarm-count', '999', '--execute'], freshHot());
    assert.equal(low.r.code, 1);
    assert.equal(item(low.r).notSent, true);
    assert.match(item(low.r).detail, /add box, which takes a whole number of at least 1000 \(got 999\)/);
    assert.deepEqual(low.state.writes, []);
    const edge = await go(['--product-id', P3, '--alarm-count', '1000', '--execute'], freshHot());
    assert.equal(item(edge.r).outcome, 'VERIFIED_SUCCESS');
    const small = await go(['--product-id', P1, '--alarm-count', '1', '--execute'], freshHot());
    assert.equal(item(small.r).outcome, 'VERIFIED_SUCCESS', 'the page\'s edit only needs a truthy value');
    const max = await go(['--product-id', P1, '--alarm-count', '1000000', '--execute'], freshHot());
    assert.equal(item(max.r).outcome, 'VERIFIED_SUCCESS');
    const over = await go(['--product-id', P1, '--alarm-count', '1000001'], freshHot());
    assert.equal(over.r.code, 2);
    assert.equal(over.p.made, 0);
});

test('the approved value (--from) no longer holds: STATE_CONFLICT and no write; "none" approves a product without a row; a preview says so and still exits 0; a value that holds is clean', async () => {
    const stale = await go(['--product-id', P1, '--alarm-count', '3000', '--from', '999', '--execute'], freshHot());
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was 999, but this target currently reads 1500/);
    assert.deepEqual(paths(stale.p), [READ]);
    assert.deepEqual(stale.state.writes, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const hasRow = await go(['--product-id', P1, '--alarm-count', '3000', '--from', 'none', '--execute'], freshHot());
    assert.equal(item(hasRow.r).outcome, 'STATE_CONFLICT', '"none" is not what a product with a row reads');
    assert.match(item(hasRow.r).detail, /approved baseline was \(none\), but this target currently reads 1500/);
    const noRow = await go(['--product-id', P3, '--alarm-count', '1500', '--from', 'none', '--execute'], freshHot());
    assert.equal(item(noRow.r).outcome, 'VERIFIED_SUCCESS');
    const preview = await go(['--product-id', P1, '--alarm-count', '3000', '--from', '999'], freshHot());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.r.json().request, undefined);
    const holds = await go(['--product-id', P1, '--alarm-count', '3000', '--from', '1500'], freshHot());
    assert.equal(item(holds.r).outcome, 'PREVIEW');
    assert.doesNotMatch(holds.r.err, /PREVIEW\]/);
});

test('the value changed between the read and the send: the conflict re-read finds it — STATE_CONFLICT, no write (only with --from: without it nothing is re-read)', async () => {
    const moving = freshHot('ok', { onRead: (n) => { if (n === 2) moving.rows[0].alarm_count = 1700; } });
    const { r, p } = await go(['--product-id', P1, '--alarm-count', '3000', '--from', '1500', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved 1500, now 1700\)/);
    assert.deepEqual(paths(p), [READ, READ]);
    assert.deepEqual(moving.writes, []);
    const plain = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot());
    assert.deepEqual(paths(plain.p), [READ, WRITE, READ], 'no --from: no second read before the write');
});

test('the row vanished between the read and the send: the platform\'s refusal is FAILED with its words, the read-back finds no row, ONE write, never retried', async () => {
    const vanishing = freshHot('ok', { beforeWrite: () => { vanishing.rows.shift(); } }); // the row is gone by the time the write arrives
    const { r, p } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], vanishing);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40002 — 设置失败/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(countOf(vanishing, P1), null);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 预警设置失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(countOf(state, P1), 1500);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent; the restore is kept', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('lost'));
    assert.equal(countOf(state, P1), 3000, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: P1, to: '1500', from: '3000' }]);
});

test('the connection is lost and the platform never applied the write: counted and INDETERMINATE (the read-back shows the old value), never "not sent"', async () => {
    const { r, state } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(countOf(state, P1), 1500);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old value), exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    const create = await go(['--product-id', P3, '--alarm-count', '1500', '--execute'], freshHot('ignored'));
    assert.equal(item(create.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(create.r).detail, /a later read reported no value for the field this write changed/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(login.r.json().stop.requestSent, true);
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the write was sent, the row says the read stopped, exit 76', async () => {
    const state = freshHot('ok');
    const p = makePlatform(({ url, body }) => {
        if (body) { state.writes.push(body); state.rows[0].alarm_count = 3000; return answered(url.href, { code: 0, msg: 'success' }); }
        state.reads += 1;
        return state.reads > 1 ? answered(url.href, {}, { status: 429 }) : answered(url.href, settingAnswer(state));
    });
    const r = await runCli(['fxg', 'stock-hot-alarm-set', '--product-id', P1, '--alarm-count', '3000', '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.equal(p.closed, p.made);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the read counts');
});

test('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
});

test('the read must fit the contract: a changed answer is SCHEMA_MISMATCH and nothing is written; the platform\'s error, a login and a wall pass through', async () => {
    const bad = freshHot('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: { order_setting: { hot_sell_alarm: 1 } } }) });
    const { r } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], bad);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*host_sell_alarm_product_setting/);
    assert.deepEqual(bad.writes, []);
    const refused = await go(['--product-id', P1, '--alarm-count', '3000'], freshHot('ok', { readAnswer: () => ({ code: 500, msg: '查询失败' }) }));
    assert.equal(refused.r.code, 1);
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    const login = await go(['--product-id', P1, '--alarm-count', '3000'], freshHot('ok', { readAnswer: () => LOGIN_ANSWER }));
    assert.equal(login.r.code, 77);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'stock-hot-alarm-set', '--product-id', P1, '--alarm-count', '3000'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.closed, wall.made);
    // a read-back that no longer fits the contract does not turn a write into a success
    const state = freshHot('ok', { readAnswer: (n) => (n === 1 ? settingAnswer(state) : { code: 0, msg: 'success', data: {} }) });
    const after = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], state);
    assert.equal(after.r.code, 1);
    assert.notEqual(item(after.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(after.r).detail, /verification read failed/);
    assert.equal(after.r.json().platformWrites, 1);
});

test('readTarget: what the options mean — one product, a whole alarm value, the approved value; prototype keys and loose numbers are usage errors', () => {
    assert.deepEqual(readTarget({ 'product-id': P1, 'alarm-count': '3000' }), { productId: P1, count: 3000, from: null });
    assert.deepEqual(readTarget({ 'product-id': P1, 'alarm-count': '1000000', from: 'none' }), { productId: P1, count: 1000000, from: NONE });
    assert.deepEqual(readTarget({ 'product-id': P1, 'alarm-count': '1', from: '1500' }), { productId: P1, count: 1, from: '1500' });
    for (const bad of ['0', '-1', '1000001', '01', '1e3', ' 12 ', '12.5', '1,5', 'abc', '', 'constructor', '__proto__', '+5', '0x10', '10000000']) {
        assert.throws(() => readTarget({ 'product-id': P1, 'alarm-count': bad }), (e) => e.exitCode === 2, `--alarm-count ${JSON.stringify(bad)}`);
    }
    for (const bad of ['', '0', '01', '1000001', 'None', 'NONE', '1.5', ' 5', 'constructor', '__proto__', '-1']) {
        assert.throws(() => readTarget({ 'product-id': P1, 'alarm-count': '3000', from: bad }), (e) => e.exitCode === 2, `--from ${JSON.stringify(bad)}`);
    }
    assert.throws(() => readTarget({ 'product-id': P1 }), /--alarm-count <n> is required/);
    assert.throws(() => readTarget({ 'alarm-count': '3000' }), /--product-id needs at least one id/);
    assert.throws(() => readTarget({ 'product-id': `${P1},${P2}`, 'alarm-count': '3000' }), /names 2 ids; this write takes at most 1 at a time/);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const cases = [
        [], ['--product-id', P1], ['--alarm-count', '3000'], ['--product-id', `${P1},${P2}`, '--alarm-count', '3000'], ['--product-id', 'abc', '--alarm-count', '3000'], ['--product-id', '0', '--alarm-count', '3000'],
        ['--product-id', P1, '--alarm-count', '0'], ['--product-id', P1, '--alarm-count', '1000001'], ['--product-id', P1, '--alarm-count', '12.5'], ['--product-id', P1, '--alarm-count', '1e3'],
        ['--product-id', P1, '--alarm-count', '3000', '--from', ''], ['--product-id', P1, '--alarm-count', '3000', '--from', 'NONE'], ['--product-id', P1, '--alarm-count', '3000', '--from', '__proto__'],
        ['--product-id', P1, '--alarm-count', '3000', '--execute=maybe'], ['--product-id', P1, '--alarm-count', '3000', '--bogus'], ['--product-id', P1, '--alarm-count', '3000', '--agreement', '/x'],
        ['--product-id', P1, '--alarm-count', '3000', '--sku-id', '5'], ['--product-id', P1, '--alarm-count', '3000', '--transport', 'http'], ['--product-id', P1, '--alarm-count', '3000', '--session-file', '/x'],
        ['--product-id', P1, '--alarm-count', '3000', '--out', '/nonexistent-dir/x.json'],
    ];
    for (const argv of cases) {
        const p = hotPlatform(freshHot());
        const r = await runCli(['fxg', 'stock-hot-alarm-set', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = hotPlatform(freshHot());
    const r = await runCli(['fxg', 'stock-hot-alarm-set', '--product-id', P1, '--alarm-count', '3000', '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await go(['--product-id', P1, '--alarm-count', '3000'], freshHot(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers and shows the fields, not the form string', async () => {
    const { r } = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.equal(typeof r.json().request.body, 'object');
    assert.match(r.json().requestContentType, /application\/x-www-form-urlencoded/);
    assert.match(r.json().evidence, /^B:/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('help: says what it is, what page function it drives, both effects, the boundaries, the gate on adding, the restore, the evidence grade and the availability', () => {
    assert.match(hotSet.help.split('\n')[0], /^dy fxg stock-hot-alarm-set — .* \(WRITE: a preview unless --execute\)$/);
    const text = hotSet.help.replace(/\s+/g, ' ');
    for (const word of ['热卖预警', '添加预警商品', '「编辑」', 'CREATE', 'UPDATE', 'POST /order/alarm/hotsellproductsetting', 'GET /order/alarm/getorderalarmsetting', '--alarm-count <n>', 'from 1 to 1000000',
        'at least 1000', 'items SOLD', '--from <n|none>', 'sent ONCE and never retried', '--transport http is refused', 'ADDING while the GLOBAL hot-sell alarm is on', 'NO_CHANGE_NEEDED', 'stock-hot-alarm-delete',
        'evidence grade B', 'never executed for real']) {
        assert.ok(text.includes(word), word);
    }
});

test('the ceiling of a NEW row is this tool\'s own, not the page\'s: the page refuses more than 1000000 in a row\'s edit and in the global value, its add box has a minimum and NO maximum — the help says whose limit is whose', () => {
    const text = hotSet.help.replace(/\s+/g, ' ');
    for (const word of ['1000000 is the page\'s ceiling for a row\'s edit and for the global value', 'the page\'s add box has a minimum of 1000 and NO maximum', 'for a NEW row it is this tool\'s own ceiling, stricter than the page']) {
        assert.ok(text.includes(word), word);
    }
    assert.doesNotMatch(text, /1000000 is the page's ceiling for an alarm value/);
});

test('an UPDATE compares the row\'s own switch (operate_type): a platform that re-activates a paused row when its value is edited is CHANGED_WITH_SIDE_EFFECT with the move in the words, never a plain success', async () => {
    // the second fixture row (its product is sent as a JSON number) is paused: operate_type "2"
    const flipping = freshHot('ok', { beforeWrite: () => { flipping.rows[1].operate_type = '1'; } });
    const { r } = await go(['--product-id', P_NUM, '--alarm-count', '3000', '--execute'], flipping);
    assert.equal(countOf(flipping, P_NUM), 3000, 'the requested value applied');
    assert.equal(flipping.rows[1].operate_type, '1', 'and the fake platform re-activated the row');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /ALSO changed 1 field\(s\) that were not part of it — operateType: 2 -> 1/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.equal(flipping.writes.length, 1, 'nothing was sent again and nothing was rolled back');
    assert.match(r.json().restoreNote, /it sets the value only, never the row's own switch/);
    // a platform that leaves the switch alone: a plain success that names the switch as checked
    const still = await go(['--product-id', P_NUM, '--alarm-count', '3000', '--execute'], freshHot());
    assert.equal(item(still.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(still.r).detail, /Checked unchanged: operateType/);
    assert.equal(still.state.rows[1].operate_type, '2');
    // a row that reads active stays active: checked the same way
    const active = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], freshHot());
    assert.equal(item(active.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(active.r).detail, /Checked unchanged: operateType/);
    // a CREATE has no row to compare with: a plain success, no switch asked of it
    const created = await go(['--product-id', P3, '--alarm-count', '1500', '--execute'], freshHot());
    assert.equal(item(created.r).outcome, 'VERIFIED_SUCCESS');
    assert.doesNotMatch(item(created.r).detail, /operateType/);
    // a row that reads without an operate_type at all cannot show a move of it: the same plain success
    const bare = freshHot('ok', { rows: [{ id: A1, product_id: P1, alarm_count: 1500 }] });
    const b = await go(['--product-id', P1, '--alarm-count', '3000', '--execute'], bare);
    assert.equal(item(b.r).outcome, 'VERIFIED_SUCCESS');
});

test('the switch that moved is not hidden by the value that did not: the platform ignores the edit and also flips the switch — not a success either way, the read-back says the value is still the old one', async () => {
    const odd = freshHot('ignored', { beforeWrite: () => { odd.rows[1].operate_type = '1'; } });
    const { r } = await go(['--product-id', P_NUM, '--alarm-count', '3000', '--execute'], odd);
    assert.equal(countOf(odd, P_NUM), 2500, 'the value did not change');
    assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.notEqual(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', 'the requested change did not apply, so there is no "applied, but also" to report');
    assert.match(item(r).detail, /operateType: 2 -> 1/, 'the moved switch is still in the words');
});
