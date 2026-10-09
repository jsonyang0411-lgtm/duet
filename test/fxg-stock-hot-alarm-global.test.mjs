import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as hotGlobal from '../src/commands/fxg/stock-hot-alarm-global.mjs';
import { TARGET, readTarget } from '../src/commands/fxg/stock-hot-alarm-global.mjs';
import { hotGlobalBody, hotGlobalRequest } from '../src/commands/fxg/stock-hot-alarm-common.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, makePlatform, runCli,
} from './fxg-write-helpers.mjs';
import { freshHot, hotPlatform, settingAnswer } from './fxg-stock-hot-platform.mjs';

// fxg stock-hot-alarm-global: the whole matrix of test/write-reference.test.mjs for a command with ONE target (the global hot-sell alarm: its switch and its value), through the real dispatch
// (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform that answers only in the shapes the page's code reads. Every number here is made up.

const COMMANDS = { fxg: { 'stock-hot-alarm-global': hotGlobal } };
const QUERY = 'appid=1&_bid=ffa_order&aid=4272';
const READ = 'GET /order/alarm/getorderalarmsetting';
const WRITE = 'POST /order/alarm/editshopsetting';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const ON = { on: true, count: 20000 };
const OFF = { on: false, count: 20000 };

const go = async (argv, state, { env } = {}) => {
    const p = hotPlatform(state);
    const r = await runCli(['fxg', 'stock-hot-alarm-global', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);

test('a preview of flipping the switch reads the settings once and writes nothing: the state now and after, and the JSON request a run would send (the value re-sent as it is)', async () => {
    const { r, p, state } = await go(['--to', 'off'], freshHot('ok', { global: ON }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['setting', TARGET, 'on/20000', 'off/20000', 'PREVIEW']);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/order/alarm/editshopsetting', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        body: { setting_type: 'hot_sell_alarm', operate: 2, alarm_count: 20000, appid: 1, _bid: 'ffa_order', aid: 4272 },
    });
    assert.match(res.action, /^flip the switch \(the value is re-sent as it is\): on\/20000 -> off\/20000$/);
    assert.match(res.note, /request: what a run with --execute would send/);
    noSecrets(r);
});

test('a preview of changing the value: the switch stays on (operate 1), the new value in the request', async () => {
    const { r, p } = await go(['--alarm-count', '1500'], freshHot('ok', { global: ON }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['on/20000', 'on/1500', 'PREVIEW']);
    assert.deepEqual(r.json().request.body, { setting_type: 'hot_sell_alarm', operate: 1, alarm_count: 1500, appid: 1, _bid: 'ffa_order', aid: 4272 });
    assert.match(r.json().action, /^change the alarm value \(the switch stays on\): on\/20000 -> on\/1500$/);
});

test('request fidelity: the POST the page code makes — method, path, query, JSON body with its key order — and nothing the page SDK adds', async () => {
    const { p, state, r } = await go(['--to', 'off', '--execute'], freshHot('ok', { global: ON }));
    assert.equal(r.code, 0, r.err);
    const [read, write] = p.requests;
    assert.deepEqual([read.method, read.body, read.url], ['GET', null, `https://fxg.jinritemai.com/order/alarm/getorderalarmsetting?${QUERY}`]);
    assert.deepEqual([write.method, write.url], ['POST', `https://fxg.jinritemai.com/order/alarm/editshopsetting?${QUERY}`]);
    assert.deepEqual(write.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(write.body, '{"setting_type":"hot_sell_alarm","operate":2,"alarm_count":20000,"appid":1,"_bid":"ffa_order","aid":4272}');
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) {
        assert.equal(new URL(write.url).searchParams.has(added), false, added);
        assert.equal(added in state.writes[0].fields, false, added);
    }
    assert.equal(hotGlobalRequest(SITES.fxg, { on: false, count: 20000 }).body, write.body);
    assert.deepEqual(hotGlobalBody({ on: true, count: 1500 }), { setting_type: 'hot_sell_alarm', operate: 1, alarm_count: 1500, appid: 1, _bid: 'ffa_order', aid: 4272 });
});

test('a real flip: identity first, the settings read, ONE write, the read-back — VERIFIED_SUCCESS; the restore lists the state before and after, and flipping back with --from works', async () => {
    const { r, p, state } = await go(['--to', 'off', '--execute', '--expect-shop-id', SHOP], freshHot('ok', { global: ON }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.deepEqual(state.global, { on: false, count: 20000 });
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'off/20000');
    assert.deepEqual(res.restore, [{ targetId: TARGET, to: 'on/20000', from: 'off/20000' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 4);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    const back = await go(['--to', 'on', '--from', 'off/20000', '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.deepEqual(state.global, { on: true, count: 20000 });
    noSecrets(r);
});

test('a real value change: the switch stays on, VERIFIED_SUCCESS, the restore is the old value guarded by the new state', async () => {
    const { r, state } = await go(['--alarm-count', '1500', '--execute'], freshHot('ok', { global: ON }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.global, { on: true, count: 1500 });
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, [{ targetId: TARGET, to: 'on/20000', from: 'on/1500' }]);
    assert.equal(state.writes[0].fields.operate, 1);
    const back = await go(['--alarm-count', '20000', '--from', 'on/1500', '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.deepEqual(state.global, { on: true, count: 20000 });
});

test('turning it on works from an "off" the platform sends as 2 or as 0; the switch state is read the page\'s way', async () => {
    for (const offValue of [2, 0]) {
        const { r, state } = await go(['--to', 'on', '--execute'], freshHot('ok', { global: OFF, offValue }));
        assert.equal(r.code, 0, `${offValue}: ${r.err}`);
        assert.equal(item(r).currentValue, 'off/20000', String(offValue));
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', String(offValue));
        assert.deepEqual(state.global, { on: true, count: 20000 }, String(offValue));
    }
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const { r, p, state } = await go(['--to', 'off', '--execute', '--expect-shop-id', SHOP], freshHot('ok', { global: ON, shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.global.on, true);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--to', 'off', '--execute'], freshHot('ok', { global: ON }));
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the setting already is as requested: NO_CHANGE_NEEDED, nothing is sent, nothing to restore', async () => {
    const on = await go(['--to', 'on', '--execute'], freshHot('ok', { global: ON }));
    assert.equal(on.r.code, 0, on.r.err);
    assert.equal(item(on.r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(paths(on.p), [READ]);
    assert.equal(on.r.json().platformWrites, 0);
    assert.deepEqual(on.r.json().restore, []);
    assert.equal(on.r.json().overall, 'NO_CHANGE');
    const same = await go(['--alarm-count', '20000', '--execute'], freshHot('ok', { global: ON }));
    assert.equal(item(same.r).outcome, 'NO_CHANGE_NEEDED');
    const off = await go(['--to', 'off', '--execute'], freshHot('ok', { global: OFF }));
    assert.equal(item(off.r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(off.state.writes, []);
});

test('what the page would refuse is blocked before anything is sent: a switch that is neither on nor off, a value the page does not take when flipping, the value while the switch is off', async () => {
    const odd = await go(['--to', 'on', '--execute'], freshHot('ok', { readAnswer: () => { const s = freshHot(); const a = settingAnswer(s); a.data.order_setting.hot_sell_alarm = 5; return a; } }));
    assert.equal(odd.r.code, 1);
    assert.equal(item(odd.r).currentValue, '(unrecognised: 5)');
    assert.equal(item(odd.r).outcome, 'FAILED');
    assert.equal(item(odd.r).notSent, true);
    assert.match(item(odd.r).detail, /the switch reads 5, which is neither on \(1\) nor off \(0 or 2\); it is not written over/);
    assert.deepEqual(odd.p.requests.map((x) => x.method), ['GET']);
    for (const [label, count] of [['no value', null], ['a zero value', 0], ['a value above the ceiling', 1000001]]) {
        const s = freshHot('ok', { global: { on: true, count } });
        const flip = await go(['--to', 'off', '--execute'], s);
        assert.equal(flip.r.code, 1, label);
        assert.equal(item(flip.r).notSent, true, label);
        assert.match(item(flip.r).detail, /the page checks the alarm value before it sends anything/, label);
        assert.deepEqual(s.writes, [], label);
        const preview = await go(['--to', 'off'], freshHot('ok', { global: { on: true, count } }));
        assert.equal(item(preview.r).blocked, true, label);
        assert.equal(preview.r.json().request, undefined, label);
    }
    const setNone = await go(['--alarm-count', '1500', '--execute'], freshHot('ok', { global: { on: true, count: null } }));
    assert.equal(item(setNone.r).outcome, 'VERIFIED_SUCCESS', 'changing the value does not need a current one');
    const whileOff = freshHot('ok', { global: OFF });
    const w = await go(['--alarm-count', '1500', '--execute'], whileOff);
    assert.equal(w.r.code, 1);
    assert.equal(item(w.r).notSent, true);
    assert.match(item(w.r).detail, /the page only lets the alarm value be changed while the switch is on/);
    assert.deepEqual(whileOff.writes, []);
    const turnOnWithNone = await go(['--to', 'on', '--execute'], freshHot('ok', { global: { on: false, count: null } }));
    assert.equal(item(turnOnWithNone.r).notSent, true, 'a flip re-sends the value, and there is none');
});

test('the value boundaries: 1 and 1000000 are values the page takes, 0 and 1000001 are usage errors', async () => {
    for (const n of ['1', '1000000']) {
        const { r, state } = await go(['--alarm-count', n, '--execute'], freshHot('ok', { global: ON }));
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', n);
        assert.equal(state.global.count, Number(n), n);
    }
    for (const n of ['0', '1000001']) {
        const { r, p } = await go(['--alarm-count', n], freshHot('ok', { global: ON }));
        assert.equal(r.code, 2, n);
        assert.equal(p.made, 0, n);
    }
});

test('the approved state (--from) no longer holds: STATE_CONFLICT and no write; a preview says so and still exits 0; a state that holds is clean; on/none is the state without a value', async () => {
    const stale = await go(['--to', 'off', '--from', 'off/20000', '--execute'], freshHot('ok', { global: ON }));
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was off\/20000, but this target currently reads on\/20000/);
    assert.deepEqual(paths(stale.p), [READ]);
    assert.deepEqual(stale.state.writes, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const preview = await go(['--to', 'off', '--from', 'on/1500'], freshHot('ok', { global: ON }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.r.json().request, undefined);
    const holds = await go(['--to', 'off', '--from', 'on/20000'], freshHot('ok', { global: ON }));
    assert.equal(item(holds.r).outcome, 'PREVIEW');
    assert.doesNotMatch(holds.r.err, /PREVIEW\]/);
    const none = await go(['--alarm-count', '1500', '--from', 'on/none', '--execute'], freshHot('ok', { global: { on: true, count: null } }));
    assert.equal(item(none.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(none.r).currentValue, 'on/(none)');
});

test('the setting changed between the read and the send: the conflict re-read finds it — STATE_CONFLICT, no write (only with --from: without it nothing is re-read)', async () => {
    const moving = freshHot('ok', { global: ON, onRead: (n) => { if (n === 2) moving.global = { on: true, count: 30000 }; } });
    const { r, p } = await go(['--to', 'off', '--from', 'on/20000', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved on\/20000, now on\/30000\)/);
    assert.deepEqual(paths(p), [READ, READ]);
    assert.deepEqual(moving.writes, []);
    const plain = await go(['--to', 'off', '--execute'], freshHot('ok', { global: ON }));
    assert.deepEqual(paths(plain.p), [READ, WRITE, READ], 'no --from: no second read before the write');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--to', 'off', '--execute'], freshHot('refuse', { global: ON }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 预警设置失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.deepEqual(state.global, ON);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent; the restore is kept', async () => {
    const { r, p, state } = await go(['--to', 'off', '--execute'], freshHot('lost', { global: ON }));
    assert.equal(state.global.on, false, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: TARGET, to: 'on/20000', from: 'off/20000' }]);
});

test('the connection is lost and the platform never applied the write: counted and INDETERMINATE (the read-back shows the old state), never "not sent"', async () => {
    const { r, state } = await go(['--to', 'off', '--execute'], freshHot('lost-unapplied', { global: ON }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(state.global.on, true);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--to', 'off', '--execute'], freshHot('empty', { global: ON }));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--to', 'off', '--execute'], freshHot('server-error', { global: ON }));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old state), exit 1', async () => {
    const { r } = await go(['--to', 'off', '--execute'], freshHot('ignored', { global: ON }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('the platform applies the switch but the value moves (an "off" that resets the value): the read-back differs from the asked state and says so — never VERIFIED', async () => {
    const state = freshHot('ok', { global: ON });
    const original = state.beforeWrite;
    state.beforeWrite = (fields) => { original?.(fields); state.afterApply = true; };
    const p = hotPlatform(state);
    // after the write is applied, the fake answers the next read with the value reset
    const answer = state.readAnswer;
    state.readAnswer = (n) => { const a = (answer ?? settingAnswer)(state); if (state.afterApply) a.data.order_setting.hot_sell_alarm_count = 0; return a; };
    const r = await runCli(['fxg', 'stock-hot-alarm-global', '--to', 'off', '--execute'], p, COMMANDS);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows off\/0, which is neither the previous value \(on\/20000\) nor the requested off\/20000/);
    assert.equal(p.closed, p.made);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--to', 'off', '--execute'], freshHot('wall', { global: ON }));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--to', 'off', '--execute'], freshHot('login', { global: ON }));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(login.r.json().stop.requestSent, true);
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the write was sent, the row says the read stopped, exit 76', async () => {
    const state = freshHot('ok', { global: ON });
    const p = makePlatform(({ url, body }) => {
        if (body) { state.writes.push(body); state.global = { on: false, count: 20000 }; return answered(url.href, { code: 0, msg: 'success' }); }
        state.reads += 1;
        return state.reads > 1 ? answered(url.href, {}, { status: 429 }) : answered(url.href, settingAnswer(state));
    });
    const r = await runCli(['fxg', 'stock-hot-alarm-global', '--to', 'off', '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.equal(p.closed, p.made);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--to', 'off', '--execute'], freshHot('not-started', { global: ON }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the read counts');
});

test('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--to', 'off', '--execute'], freshHot('token-login', { global: ON }));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--to', 'off', '--execute'], freshHot('token-wall', { global: ON }));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
});

test('the read must fit the contract: a changed answer is SCHEMA_MISMATCH and nothing is written; the platform\'s error, a login and a wall pass through', async () => {
    const bad = freshHot('ok', { global: ON, readAnswer: () => ({ code: 0, msg: 'success', data: { order_setting: { hot_sell_alarm: 'on' }, host_sell_alarm_product_setting: [] } }) });
    const { r } = await go(['--to', 'off', '--execute'], bad);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*hot_sell_alarm" is a string/);
    assert.deepEqual(bad.writes, []);
    const refused = await go(['--to', 'off'], freshHot('ok', { readAnswer: () => ({ code: 500, msg: '查询失败' }) }));
    assert.equal(refused.r.code, 1);
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    const login = await go(['--to', 'off'], freshHot('ok', { readAnswer: () => LOGIN_ANSWER }));
    assert.equal(login.r.code, 77);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'stock-hot-alarm-global', '--to', 'off'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.closed, wall.made);
    // a read-back that no longer fits the contract does not turn a write into a success
    const state = freshHot('ok', { global: ON, readAnswer: (n) => (n === 1 ? settingAnswer(state) : { code: 0, msg: 'success', data: {} }) });
    const after = await go(['--to', 'off', '--execute'], state);
    assert.equal(after.r.code, 1);
    assert.notEqual(item(after.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(after.r).detail, /verification read failed/);
    assert.equal(after.r.json().platformWrites, 1);
});

test('readTarget: exactly one of --to and --alarm-count; the approved state as on/<value>, off/<value> or on/none (written on/(none)); loose input is a usage error', () => {
    assert.deepEqual(readTarget({ to: 'on' }), { to: 'on', count: null, from: null });
    assert.deepEqual(readTarget({ to: 'off', from: 'on/20000' }), { to: 'off', count: null, from: 'on/20000' });
    assert.deepEqual(readTarget({ 'alarm-count': '1500', from: 'off/none' }), { to: null, count: 1500, from: 'off/(none)' });
    assert.deepEqual(readTarget({ 'alarm-count': '1000000', from: 'on/1000000' }), { to: null, count: 1000000, from: 'on/1000000' });
    assert.throws(() => readTarget({}), /give exactly one of --to on\|off .* or --alarm-count <n>/);
    assert.throws(() => readTarget({ to: 'on', 'alarm-count': '1500' }), /give exactly one of/);
    for (const bad of ['ON', 'true', '1', '', 'constructor', '__proto__', 'toString']) assert.throws(() => readTarget({ to: bad }), (e) => e.exitCode === 2, `--to ${JSON.stringify(bad)}`);
    for (const bad of ['0', '1000001', '-1', '01', '1e3', ' 12 ', '12.5', 'abc', '', '__proto__']) assert.throws(() => readTarget({ 'alarm-count': bad }), (e) => e.exitCode === 2, `--alarm-count ${JSON.stringify(bad)}`);
    for (const bad of ['', 'on', 'on/', 'on/0', 'on/01', 'on/1000001', 'ON/5', 'maybe/5', 'on/(none)', 'on/5/6', '20000', 'constructor', '__proto__', 'on/-5', ' on/5']) {
        assert.throws(() => readTarget({ to: 'off', from: bad }), (e) => e.exitCode === 2, `--from ${JSON.stringify(bad)}`);
    }
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const cases = [
        [], ['--from', 'on/5'], ['--to', 'on', '--alarm-count', '1500'], ['--to', ''], ['--to', 'ON'], ['--to', '1'], ['--to', 'constructor'], ['--to', '__proto__'],
        ['--alarm-count', '0'], ['--alarm-count', '1000001'], ['--alarm-count', '12.5'], ['--alarm-count', '1e3'], ['--alarm-count', ''],
        ['--to', 'on', '--from', ''], ['--to', 'on', '--from', 'ON/5'], ['--to', 'on', '--from', 'on'], ['--to', 'on', '--from', '__proto__'],
        ['--to', 'on', '--execute=maybe'], ['--to', 'on', '--bogus'], ['--to', 'on', '--agreement', '/x'], ['--to', 'on', '--product-id', '5'],
        ['--to', 'on', '--transport', 'http'], ['--to', 'on', '--session-file', '/x'], ['--to', 'on', '--out', '/nonexistent-dir/x.json'],
    ];
    for (const argv of cases) {
        const p = hotPlatform(freshHot());
        const r = await runCli(['fxg', 'stock-hot-alarm-global', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = hotPlatform(freshHot());
    const r = await runCli(['fxg', 'stock-hot-alarm-global', '--to', 'off', '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await go(['--to', 'off'], freshHot('ok', { global: ON }), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers', async () => {
    const { r } = await go(['--to', 'off', '--execute'], freshHot('ok', { global: ON }));
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.match(r.json().requestContentType, /application\/json/);
    assert.match(r.json().evidence, /^B:/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('help: says what it is, the two actions, what the page checks first, the restore, what it does not cover, the evidence grade and the availability', () => {
    assert.match(hotGlobal.help.split('\n')[0], /^dy fxg stock-hot-alarm-global — .* \(WRITE: a preview unless --execute\)$/);
    const text = hotGlobal.help.replace(/\s+/g, ' ');
    for (const word of ['GLOBAL hot-sell alarm', '--to on|off', '--alarm-count <n>', 'exactly one of --to and --alarm-count', 'items SOLD', '--from <state>', 'on/20000', 'on/none', 'POST /order/alarm/editshopsetting',
        'setting_type: "hot_sell_alarm"', 'operate: 1 | 2', 'GET /order/alarm/getorderalarmsetting', 'sent ONCE and never retried', '--transport http is refused', 'BEFORE it sends anything',
        'only while the switch is on', '(unrecognised: N)', 'Restore:', 'stock-hot-alarm-set', 'stock-hot-alarm-delete', '设置提醒方式', 'evidence grade B', 'never executed for real']) {
        assert.ok(text.includes(word), word);
    }
});
