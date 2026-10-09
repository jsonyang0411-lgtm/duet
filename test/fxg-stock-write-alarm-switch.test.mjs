import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockAlarmSwitch from '../src/commands/fxg/stock-alarm-switch.mjs';
import { TARGET, parseAlarmSwitch, readRequest, writeBody, writeRequest } from '../src/commands/fxg/stock-alarm-switch.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, identityAnswer, loseConnection, makePlatform, refusedBeforeStart, runCli,
} from './fxg-write-helpers.mjs';

// fxg stock-alarm-switch: the whole matrix of test/write-reference.test.mjs for a command with ONE target (the shop-wide 「自定义预警」 switch), through the real dispatch
// (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform that answers only in the shapes the page's code reads: the GET answers
// data.stock_setting_list (a list of { setting_type, setting_status }, 0 = on, 1 = off, other settings around the custom_alarm one); the POST is read only for its business
// code. Every number here is made up.

const COMMANDS = { fxg: { 'stock-alarm-switch': stockAlarmSwitch } };
const QUERY = 'appid=1&_bid=ffa_order&aid=4272';
const READ = 'GET /stock/shop_setting';
const WRITE = 'POST /stock/shop_setting_edit';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const READ_URL = `https://fxg.jinritemai.com/stock/shop_setting?setting_types=custom_alarm&${QUERY}`;
const WRITE_URL = `https://fxg.jinritemai.com/stock/shop_setting_edit?${QUERY}`;

/** `sw` is the custom_alarm entry's setting_status (undefined: the list holds none); other settings sit around it with statuses that would mislead a wrong pick. */
const fresh = (write = 'ok', extra = {}) => ({ sw: 1, write, writes: [], reads: 0, ...extra });
const listOf = (sw) => ({
    code: 0, msg: 'success',
    data: { stock_setting_list: [{ setting_type: 'sell_out_alarm', setting_status: 1 }, ...(sw === undefined ? [] : [{ setting_type: 'custom_alarm', setting_status: sw }]), { setting_type: 'industry_alarm', setting_status: 0 }] },
});

function switchPlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/stock/shop_setting') {
            state.reads += 1;
            state.onRead?.(state.reads);
            if (url.searchParams.get('setting_types') !== 'custom_alarm') return answered(url.href, { code: 999, msg: 'the read did not ask for custom_alarm' });
            if (state.readAnswer) return answered(url.href, state.readAnswer(state.reads));
            return answered(url.href, listOf(state.sw));
        }
        if (url.pathname !== '/stock/shop_setting_edit') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const b = JSON.parse(body);
        state.writes.push({ url: url.href, query: [...url.searchParams], headers, text: body, body: b });
        if (b.setting_type !== 'custom_alarm') return answered(url.href, { code: 999, msg: 'the write did not name custom_alarm' });
        switch (state.write) {
            case 'ok': state.sw = b.setting_status; return answered(url.href, { code: 0, msg: 'success' });
            case 'ok-with-data': state.sw = b.setting_status; return answered(url.href, { code: 0, msg: 'success', data: {} });
            case 'ignored': return answered(url.href, { code: 0, msg: 'success' });
            case 'refuse': return answered(url.href, { code: 40001, msg: `预警开关设置失败 ${state.shop ?? SHOP}` });
            case 'lost': state.sw = b.setting_status; return loseConnection();
            case 'lost-unapplied': return loseConnection();
            case 'empty': state.sw = b.setting_status; return answered(url.href, null, { text: '' });
            case 'wall': return answered(url.href, {}, { status: 429 });
            case 'login': return answered(url.href, LOGIN_ANSWER);
            case 'server-error': state.sw = b.setting_status; return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
            case 'not-started': return refusedBeforeStart;
            case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
            case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
            default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
        }
    });
}

const go = async (argv, state, { env } = {}) => {
    const p = switchPlatform(state);
    const r = await runCli(['fxg', 'stock-alarm-switch', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);

test('the fixture tells the target apart from its neighbours: the other settings carry the other statuses, so a wrong pick reads the wrong state', () => {
    for (const sw of [0, 1, 2]) {
        const list = listOf(sw).data.stock_setting_list;
        assert.equal(list.length, 3);
        assert.deepEqual(list.map((e) => e.setting_status).filter((s) => s === sw).length >= 1, true);
        assert.notEqual(list[0].setting_status, list[2].setting_status, 'the neighbours differ from each other');
    }
    assert.equal(listOf(undefined).data.stock_setting_list.length, 2);
    assert.equal(parseAlarmSwitch(listOf(0)), 0);
    assert.equal(parseAlarmSwitch(listOf(1)), 1);
});

test('a preview reads the switch once and writes nothing: off and on side by side, and the request a run would send', async () => {
    const { r, p, state } = await go(['--to', 'on'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['setting', TARGET, 'off', 'on', 'PREVIEW']);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/stock/shop_setting_edit', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        body: { setting_type: 'custom_alarm', setting_status: 0, appid: 1, _bid: 'ffa_order', aid: 4272 },
    });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.match(res.meaning, /rules are kept but do not take effect/);
    noSecrets(r);
});

test('request fidelity: the GET and the POST the page code makes — method, path, query, content type, JSON body with its key order — and nothing the page SDK adds', async () => {
    const { p, state, r } = await go(['--to', 'on', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [read, write] = p.requests;
    assert.deepEqual([read.method, read.body, read.url], ['GET', null, READ_URL]);
    assert.deepEqual([write.method, write.url], ['POST', WRITE_URL]);
    assert.deepEqual(write.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(write.body, '{"setting_type":"custom_alarm","setting_status":0,"appid":1,"_bid":"ffa_order","aid":4272}');
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) {
        assert.equal(new URL(write.url).searchParams.has(added), false, added);
        assert.equal(new URL(read.url).searchParams.has(added), false, added);
        assert.equal(added in state.writes[0].body, false, added);
    }
    assert.equal(readRequest(SITES.fxg).url, read.url);
    assert.equal(writeRequest(SITES.fxg, 0).body, write.body);
    assert.equal(writeRequest(SITES.fxg, 1).body, '{"setting_type":"custom_alarm","setting_status":1,"appid":1,"_bid":"ffa_order","aid":4272}');
    assert.deepEqual(writeBody(1), { setting_type: 'custom_alarm', setting_status: 1, appid: 1, _bid: 'ffa_order', aid: 4272 });
    assert.deepEqual(Object.keys(writeBody(0)), ['setting_type', 'setting_status', 'appid', '_bid', 'aid']);
});

test('on is setting_status 0 and off is 1, the page\'s own values: turning it off sends 1', async () => {
    const { state, r } = await go(['--to', 'off', '--execute'], fresh('ok', { sw: 0 }));
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes[0].body.setting_status, 1);
    assert.equal(state.sw, 1);
    assert.equal(item(r).observedValue, 'off');
});

test('a real write: identity first, the switch read, ONE write, the read-back — VERIFIED_SUCCESS; the restore is the same write the other way', async () => {
    const { r, p, state } = await go(['--to', 'on', '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.equal(state.sw, 0);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'on');
    assert.deepEqual(res.restore, [{ targetId: TARGET, to: 'off', from: 'on' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 4);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    // and off again, guarded by what was just written
    const back = await go(['--to', 'off', '--from', 'on', '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.equal(state.sw, 1);
    assert.deepEqual(back.r.json().restore, [{ targetId: TARGET, to: 'on', from: 'off' }]);
    noSecrets(r);
});

test('an answer that carries data as well is fine (the page only reads the business code); the read-back is what verifies', async () => {
    const { r } = await go(['--to', 'on', '--execute'], fresh('ok-with-data'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const { r, p, state } = await go(['--to', 'on', '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.sw, 1);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--to', 'on', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the switch already is as requested: NO_CHANGE_NEEDED, nothing is sent, nothing to restore — for off (1) and for on (0, also as text, the way the page\'s Number() reads it)', async () => {
    const off = await go(['--to', 'off', '--execute'], fresh());
    assert.equal(off.r.code, 0, off.r.err);
    assert.equal(item(off.r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(paths(off.p), [READ]);
    assert.equal(off.r.json().platformWrites, 0);
    assert.deepEqual(off.r.json().restore, []);
    assert.equal(off.r.json().overall, 'NO_CHANGE');
    const on = await go(['--to', 'on', '--execute'], fresh('ok', { sw: 0 }));
    assert.equal(item(on.r).outcome, 'NO_CHANGE_NEEDED');
    const text = await go(['--to', 'on', '--execute'], fresh('ok', { sw: '0' }));
    assert.equal(item(text.r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(text.r).currentValue, 'on');
    assert.deepEqual(text.state.writes, []);
});

test('a status other than 0 and 1 is shown as unrecognised and never written over (blocked, notSent), with or without --execute', async () => {
    const preview = await go(['--to', 'on'], fresh('ok', { sw: 7 }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).currentValue, '(unrecognised: 7)');
    assert.equal(item(preview.r).blocked, true);
    assert.equal(preview.r.json().request, undefined, 'nothing would be sent');
    const run = await go(['--to', 'on', '--execute'], fresh('ok', { sw: 7 }));
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r).outcome, 'FAILED');
    assert.equal(item(run.r).notSent, true);
    assert.match(item(run.r).detail, /the switch reads setting_status 7, which is neither 0 \(on\) nor 1 \(off\)/);
    assert.deepEqual(run.state.writes, []);
    for (const odd of [2, 3, -1, '5', '1000000000000000']) {
        const r = await go(['--to', 'off', '--execute'], fresh('ok', { sw: odd }));
        assert.equal(item(r.r).currentValue, `(unrecognised: ${Number(odd)})`);
        assert.deepEqual(r.state.writes, []);
    }
});

test('no custom_alarm entry at all is "(not listed)": both directions are written (nothing is assumed about what it means), the read-back decides, and there is no value to restore', async () => {
    const preview = await go(['--to', 'off'], fresh('ok', { sw: undefined }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).currentValue, '(not listed)');
    assert.equal(item(preview.r).outcome, 'PREVIEW');
    assert.equal(preview.r.json().request.body.setting_status, 1);
    const on = await go(['--to', 'on', '--execute'], fresh('ok', { sw: undefined }));
    assert.equal(on.r.code, 0, on.r.err);
    assert.equal(item(on.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(on.state.sw, 0);
    assert.deepEqual(on.r.json().restore, [], 'a switch that was not listed has no value to write back');
    assert.equal(item(on.r).restore, null);
    const off = await go(['--to', 'off', '--execute'], fresh('ok', { sw: undefined }));
    assert.equal(off.r.code, 0, off.r.err);
    assert.equal(item(off.r).outcome, 'VERIFIED_SUCCESS', 'an explicit off is written, not assumed');
    assert.equal(off.state.sw, 1);
    assert.equal(off.state.writes.length, 1);
});

test('the approved state (--from) no longer holds: STATE_CONFLICT and no write; a preview says so and still exits 0; a state that holds is clean; "none" approves "not listed"', async () => {
    // the switch reads off, the operator approved "on" as the current state: it is not
    const stale = await go(['--to', 'on', '--from', 'on', '--execute'], fresh());
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was on, but this target currently reads off/);
    assert.deepEqual(paths(stale.p), [READ]);
    assert.deepEqual(stale.state.writes, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const preview = await go(['--to', 'on', '--from', 'on'], fresh());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.r.json().request, undefined);
    const holds = await go(['--to', 'on', '--from', 'off'], fresh());
    assert.equal(item(holds.r).outcome, 'PREVIEW');
    assert.doesNotMatch(holds.r.err, /PREVIEW\]/);
    const none = await go(['--to', 'on', '--from', 'none', '--execute'], fresh('ok', { sw: undefined }));
    assert.equal(none.r.code, 0, none.r.err);
    assert.equal(item(none.r).outcome, 'VERIFIED_SUCCESS');
    const noneButListed = await go(['--to', 'on', '--from', 'none', '--execute'], fresh());
    assert.equal(item(noneButListed.r).outcome, 'STATE_CONFLICT');
    assert.deepEqual(noneButListed.state.writes, []);
    const onButNotListed = await go(['--to', 'on', '--from', 'on', '--execute'], fresh('ok', { sw: undefined }));
    assert.equal(item(onButNotListed.r).outcome, 'STATE_CONFLICT');
});

test('the switch changed between the read and the send: the conflict re-read finds it — STATE_CONFLICT, no write', async () => {
    const moving = fresh('ok', { onRead: (n) => { if (n === 2) moving.sw = 0; } });
    const { r, p } = await go(['--to', 'on', '--from', 'off', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved off, now on\)/);
    assert.deepEqual(paths(p), [READ, READ]);
    assert.deepEqual(moving.writes, []);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--to', 'on', '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 预警开关设置失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(state.sw, 1);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent; the restore is kept', async () => {
    const { r, p, state } = await go(['--to', 'on', '--execute'], fresh('lost'));
    assert.equal(state.sw, 0, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: TARGET, to: 'off', from: 'on' }]);
});

test('the connection is lost and the platform never applied the write: counted and INDETERMINATE (the read-back shows off), never "not sent"', async () => {
    const { r, state } = await go(['--to', 'on', '--execute'], fresh('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(state.sw, 1);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--to', 'on', '--execute'], fresh('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--to', 'on', '--execute'], fresh('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows off), exit 1', async () => {
    const { r } = await go(['--to', 'on', '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--to', 'on', '--execute'], fresh('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--to', 'on', '--execute'], fresh('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(login.r.json().stop.requestSent, true);
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the write was sent, the row says the read stopped, exit 76', async () => {
    const state = fresh('ok');
    const p = makePlatform(({ url, body }) => {
        if (body) { state.writes.push(body); state.sw = 0; return answered(url.href, { code: 0, msg: 'success' }); }
        state.reads += 1;
        return state.reads > 1 ? answered(url.href, {}, { status: 429 }) : answered(url.href, listOf(1));
    });
    const r = await runCli(['fxg', 'stock-alarm-switch', '--to', 'on', '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.equal(p.closed, p.made);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--to', 'on', '--execute'], fresh('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the read counts');
});

test('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--to', 'on', '--execute'], fresh('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--to', 'on', '--execute'], fresh('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
});

test('the read must fit the contract: a data / list / entry / status of another shape is SCHEMA_MISMATCH (nothing is written); the platform\'s error, a login and a wall pass through', async () => {
    const entry = (status) => ({ code: 0, msg: 'success', data: { stock_setting_list: [{ setting_type: 'custom_alarm', ...(status === undefined ? {} : { setting_status: status }) }] } });
    const cases = {
        'no data': [{ code: 0, msg: 'success' }, /"data" is missing, not an object/],
        'data is a list': [{ code: 0, msg: 'success', data: [] }, /"data" is a list, not an object/],
        'no list': [{ code: 0, msg: 'success', data: {} }, /"data.stock_setting_list" is missing, not a list/],
        'list is null': [{ code: 0, msg: 'success', data: { stock_setting_list: null } }, /"data.stock_setting_list" is null, not a list/],
        'list is an object': [{ code: 0, msg: 'success', data: { stock_setting_list: {} } }, /"data.stock_setting_list" is an object, not a list/],
        'an entry is null': [{ code: 0, msg: 'success', data: { stock_setting_list: [{ setting_type: 'custom_alarm', setting_status: 1 }, null] } }, /stock_setting_list\[1\] is null, not an object/],
        'an entry is text': [{ code: 0, msg: 'success', data: { stock_setting_list: ['custom_alarm'] } }, /stock_setting_list\[0\] is a string, not an object/],
        'an entry is a list': [{ code: 0, msg: 'success', data: { stock_setting_list: [[]] } }, /stock_setting_list\[0\] is a list, not an object/],
        'two custom_alarm entries': [{ code: 0, msg: 'success', data: { stock_setting_list: [{ setting_type: 'custom_alarm', setting_status: 1 }, { setting_type: 'custom_alarm', setting_status: 0 }] } }, /holds 2 "custom_alarm" entries/],
        'status missing': [entry(undefined), /"setting_status" is missing, not a whole number/],
        'status null': [entry(null), /"setting_status" is null, not a whole number/],
        'status boolean': [entry(true), /"setting_status" is a boolean, not a whole number/],
        'status fraction': [entry(0.5), /"setting_status" is a number, not a whole number/],
        'status text': [entry('off'), /"setting_status" is a string, not a whole number/],
        'status digits then text': [entry('1abc'), /"setting_status" is a string, not a whole number/],
        'status in exponent form': [entry('1e3'), /"setting_status" is a string, not a whole number/],
        'status empty text': [entry(''), /"setting_status" is a string, not a whole number/],
        'status too long': [entry('9'.repeat(16)), /"setting_status" is a string, not a whole number/],
        'status beyond 2^53': [entry(2 ** 53), /"setting_status" is a number, not a whole number/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const state = fresh('ok', { readAnswer: () => answer });
        const { r } = await go(['--to', 'on', '--execute'], state);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.deepEqual(state.writes, [], label);
    }
    const refused = await go(['--to', 'on'], fresh('ok', { readAnswer: () => ({ code: 500, msg: '查询失败' }) }));
    assert.equal(refused.r.code, 1);
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    const login = await go(['--to', 'on'], fresh('ok', { readAnswer: () => LOGIN_ANSWER }));
    assert.equal(login.r.code, 77);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'stock-alarm-switch', '--to', 'on'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.closed, wall.made);
});

test('parseAlarmSwitch: the custom_alarm entry among others, a number or a whole number in text; no entry is null; the other settings never count', () => {
    const list = (...entries) => ({ code: 0, data: { stock_setting_list: entries } });
    const mine = (status) => ({ setting_type: 'custom_alarm', setting_status: status });
    const other = (status) => ({ setting_type: 'industry_alarm', setting_status: status });
    assert.equal(parseAlarmSwitch(list(other(0), mine(1), other(0))), 1);
    assert.equal(parseAlarmSwitch(list(other(1), mine(0), other(1))), 0);
    for (const [given, want] of [[0, 0], [1, 1], ['0', 0], ['1', 1], [7, 7], ['-2', -2], [-1, -1]]) assert.equal(parseAlarmSwitch(list(mine(given))), want, JSON.stringify(given));
    assert.equal(parseAlarmSwitch(list()), null);
    assert.equal(parseAlarmSwitch(list(other(0))), null, 'another setting is not this one');
    assert.equal(parseAlarmSwitch(list({ setting_type: 'Custom_Alarm', setting_status: 0 })), null, 'the type is matched exactly');
    assert.equal(parseAlarmSwitch(list({ setting_status: 0 })), null, 'an entry without a type is not this one');
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const cases = [
        [], ['--from', 'on'], ['--to', ''], ['--to', 'ON'], ['--to', 'true'], ['--to', '1'], ['--to', '0'], ['--to', 'none'], ['--to', 'constructor'], ['--to', '__proto__'], ['--to', 'toString'],
        ['--to', 'on', '--from', ''], ['--to', 'on', '--from', 'ON'], ['--to', 'on', '--from', '1'], ['--to', 'on', '--from', 'None'], ['--to', 'on', '--from', '__proto__'],
        ['--to', 'on', '--execute=maybe'], ['--to', 'on', '--bogus'], ['--to', 'on', '--agreement', '/x'],
        ['--to', 'on', '--transport', 'http'], ['--to', 'on', '--transport', 'http', '--session-file', '/x'], ['--to', 'on', '--session-file', '/x'],
    ];
    for (const argv of cases) {
        const p = switchPlatform(fresh());
        const r = await runCli(['fxg', 'stock-alarm-switch', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = switchPlatform(fresh());
    const r = await runCli(['fxg', 'stock-alarm-switch', '--to', 'on', '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await go(['--to', 'on'], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers', async () => {
    const { r } = await go(['--to', 'on', '--execute'], fresh());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.match(r.json().requestContentType, /application\/json/);
    assert.match(r.json().evidence, /^B:/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('help: says what it is, what page function it drives, the values, what the switch means, the evidence grade and the availability', () => {
    assert.match(stockAlarmSwitch.help.split('\n')[0], /^dy fxg stock-alarm-switch — .* \(WRITE: a preview unless --execute\)$/);
    const text = stockAlarmSwitch.help.replace(/\s+/g, ' ');
    for (const word of ['自定义预警', 'GET /stock/shop_setting?setting_types=custom_alarm', 'POST /stock/shop_setting_edit', 'on = setting_status 0, off = setting_status 1', '--from on|off|none', 'sent ONCE and never retried',
        '--transport http is refused', '(unrecognised: N)', '(not listed)', 'The restore is the same write the other way', 'do NOT take effect', 'evidence grade B', 'never executed for real', 'NO_CHANGE_NEEDED']) {
        assert.ok(text.includes(word), word);
    }
});
