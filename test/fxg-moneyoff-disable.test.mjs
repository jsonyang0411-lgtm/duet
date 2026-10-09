import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as disable from '../src/commands/fxg/moneyoff-disable.mjs';
import { blockReason, readTarget, stateText } from '../src/commands/fxg/moneyoff-disable.mjs';
import { disableBody, disableRequest } from '../src/commands/fxg/moneyoff-common.mjs';
import { SITES } from '../src/sites.mjs';
import { LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';
import { IDENTITY, M1, M2, M3, M_NUM, freshMoneyoff, moneyoffListAnswer, moneyoffPlatform } from './fxg-promo-platform.mjs';

// fxg moneyoff-disable: the whole matrix of test/write-reference.test.mjs for a write that ENDS one target (the 满减 row's 「设为失效」): preview writes nothing, a real write with the identity
// check, conflict, blocked states, not found, refusal, lost answer, empty answer, accepted-but-not-applied, wall, login, token step, usage errors and the list read-back. Through the real
// dispatch (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform that answers only in the shapes the page's code reads. Every number is made up.

const COMMANDS = { fxg: { 'moneyoff-disable': disable } };
const READ = 'GET /marketing/activity/v1/query_full_discount_activity';
const WRITE = 'POST /marketing/activity/v2/disable_product_activity';

const go = async (argv, state, { env } = {}) => {
    const p = moneyoffPlatform(state);
    const r = await runCli(['fxg', 'moneyoff-disable', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);
const statusOf = (state, id) => state.rows.find((x) => String(x.activity_id) === id).activity_status;

test('a preview reads the list once and writes nothing: the activity\'s state now, "disabled" as the request, the request a run would send, and the row as it read', async () => {
    const { r, p, state } = await go(['--id', M1], freshMoneyoff());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['activity_id', M1, 'active', 'disabled', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: '/marketing/activity/v2/disable_product_activity', query: { _bid: 'ecom_market_shop', appid: '1' }, body: { activity_id: M1 } });
    assert.deepEqual(res.previous.activityId, M1);
    assert.deepEqual([res.previous.statusName, res.previous.tiers[0].text], ['进行中', '满2件打9.5折']);
    assert.deepEqual(res.lookup, { pages: 1, scanned: 4, total: 4, complete: true });
    assert.match(res.ends, /the page offers no way to switch it back on/);
    assert.match(res.note, /request: what a run with --execute would send/);
    noSecrets(r);
});

test('request fidelity: the POST the page\'s helper makes — method, path, the query (_bid, appid), JSON content type, the body { activity_id } as the row carries it; nothing the page SDK adds', async () => {
    const { r, p } = await go(['--id', M1, '--execute'], freshMoneyoff());
    assert.equal(r.code, 0, r.err);
    const write = p.requests.find((x) => x.method === 'POST');
    assert.equal(write.url, 'https://fxg.jinritemai.com/marketing/activity/v2/disable_product_activity?_bid=ecom_market_shop&appid=1');
    assert.deepEqual(write.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(write.body, `{"activity_id":"${M1}"}`);
    for (const added of ['_', 's', 'a_bogus', 'verifyFp', 'fp', 'from_platform', '__token']) assert.equal(new URL(write.url).searchParams.has(added), false, added);
    assert.equal(disableRequest(SITES.fxg, M1).body, write.body);
    assert.deepEqual(disableBody(M1), { activity_id: M1 });
    const read = p.requests[0];
    assert.equal(read.url, 'https://fxg.jinritemai.com/marketing/activity/v1/query_full_discount_activity?activity_status=0&page=1&pageSize=20&_bid=ecom_market_shop&appid=1');
});

test('a real write: identity first, the list read, ONE write, the read-back shows 已失效 — VERIFIED_SUCCESS; restorable is false and restore stays empty on purpose', async () => {
    const { r, p, state } = await go(['--id', M1, '--execute', '--expect-shop-id', SHOP], freshMoneyoff());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.equal(statusOf(state, M1), 4);
    assert.equal(statusOf(state, M2), 1, 'the other activities are untouched');
    const res = r.json();
    assert.deepEqual([res.overall, res.platformWrites, item(r).outcome, item(r).observedValue], ['VERIFIED', 1, 'VERIFIED_SUCCESS', 'disabled']);
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 4);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    assert.match(res.restoreNote, /cannot be undone/);
    noSecrets(r);
});

test('a 未开始 activity is written too; a row whose activity_id the list sends as a number is sent as that number (the page posts the row\'s own value)', async () => {
    const { r, state } = await go(['--id', M2, '--execute'], freshMoneyoff());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).currentValue, 'not-started');
    assert.equal(statusOf(state, M2), 4);
    const num = await go(['--id', M_NUM, '--execute'], freshMoneyoff());
    assert.equal(num.r.code, 0, num.r.err);
    assert.equal(num.state.writes[0].text, `{"activity_id":${M_NUM}}`);
    assert.equal(item(num.r).outcome, 'VERIFIED_SUCCESS');
    // the preview shows that number too — the value a run would send, not the text of --id (the write base compares the two as text, so only this test tells them apart)
    const preview = await go(['--id', M_NUM], freshMoneyoff());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.deepEqual(preview.r.json().request.body, { activity_id: Number(M_NUM) });
    assert.deepEqual(preview.state.writes, []);
});

test('an answer that carries data as well is fine (the page reads only the code); the read-back is what verifies', async () => {
    const { r } = await go(['--id', M1, '--execute'], freshMoneyoff('ok-with-data'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('another login: exit 79 and NOTHING else is sent — not the list, not the write', async () => {
    const { r, p, state } = await go(['--id', M1, '--execute', '--expect-shop-id', SHOP], freshMoneyoff('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(statusOf(state, M1), 2);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--id', M1, '--execute'], freshMoneyoff());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('an activity that already reads 已失效: NO_CHANGE_NEEDED, nothing is sent, nothing to restore; a preview of it describes no request', async () => {
    const state = freshMoneyoff();
    state.rows[0].activity_status = 4;
    const { r, p } = await go(['--id', M1, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([item(r).outcome, item(r).currentValue, r.json().platformWrites, r.json().overall], ['NO_CHANGE_NEEDED', 'disabled', 0, 'NO_CHANGE']);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    const again = freshMoneyoff();
    again.rows[0].activity_status = 4;
    assert.equal((await go(['--id', M1], again)).r.json().request, undefined);
});

test('states the page offers no 「设为失效」 for (已结束, 处理中, anything else) are blocked: FAILED and not sent in a run, a warning in a preview — never a request', async () => {
    const ended = await go(['--id', M3, '--execute'], freshMoneyoff());
    assert.equal(ended.r.code, 1);
    assert.deepEqual([item(ended.r).outcome, item(ended.r).notSent, ended.r.json().platformWrites], ['FAILED', true, 0]);
    assert.match(item(ended.r).detail, /blocked \(the activity reads 已结束 \(3\); the page offers 「设为失效」 only for 未开始 and 进行中\)/);
    assert.deepEqual(ended.state.writes, []);
    const preview = await go(['--id', M3], freshMoneyoff());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.match(preview.r.err, /\[PREVIEW\] nothing would be written by a run with --execute: 1 blocked/);
    const processing = freshMoneyoff();
    processing.rows[0].activity_status = 7;
    const pr = await go(['--id', M1, '--execute'], processing);
    assert.match(item(pr.r).detail, /处理中 \(7\)/);
    assert.deepEqual(processing.writes, []);
    const odd = freshMoneyoff();
    odd.rows[0].activity_status = 9;
    const o = await go(['--id', M1, '--execute'], odd);
    assert.match(item(o.r).detail, /activity_status 9/);
    assert.equal(item(o.r).currentValue, '(status 9)');
    assert.deepEqual(odd.writes, []);
});

test('an activity the list does not show: not found, nothing sent; the detail says whether the whole list was read or only the first --max-pages pages', async () => {
    const { r, p, state } = await go(['--id', '7199000000000000001', '--execute'], freshMoneyoff());
    assert.equal(r.code, 1);
    assert.deepEqual([item(r).outcome, item(r).notSent, item(r).currentValue], ['FAILED', true, '(not listed)']);
    assert.match(item(r).detail, /not in the 满减 list \(the whole list was read\)/);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    const many = freshMoneyoff();
    many.rows = Array.from({ length: 45 }, (_, i) => ({ activity_id: `71000000000001${String(i).padStart(5, '0')}`, activity_status: 2 }));
    many.rows.push({ activity_id: '7199000000000000002', activity_status: 2 });
    const capped = await go(['--id', '7199000000000000002', '--max-pages', '2', '--execute'], many);
    assert.match(item(capped.r).detail, /not found in the first 2 page\(s\) of the 满减 list \(40 of 46 activities read; --max-pages reads more\)/);
    assert.deepEqual(many.writes, []);
    const enough = await go(['--id', '7199000000000000002', '--execute'], many);
    assert.equal(enough.r.code, 0, enough.r.err);
    assert.deepEqual(paths(enough.p), [READ, READ, READ, WRITE, READ, READ, READ], 'the row on page 3: three pages before the write and three after');
    assert.deepEqual(enough.r.json().lookup, { pages: 3, scanned: 46, total: 46, complete: true });
});

test('the approved state (--from) no longer holds: STATE_CONFLICT and no write; a preview says so and exits 0; a state that holds is clean', async () => {
    const stale = await go(['--id', M1, '--from', 'not-started', '--execute'], freshMoneyoff());
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was not-started, but this target currently reads active/);
    assert.deepEqual(stale.state.writes, []);
    const preview = await go(['--id', M1, '--from', 'not-started'], freshMoneyoff());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    const holds = await go(['--id', M1, '--from', 'active'], freshMoneyoff());
    assert.equal(item(holds.r).outcome, 'PREVIEW');
});

test('the state changed between the read and the send: the re-read finds it — STATE_CONFLICT, no write (only with --from: without it nothing is re-read)', async () => {
    const moving = freshMoneyoff('ok', { onRead: (n) => { if (n === 2) moving.rows[0].activity_status = 3; } });
    const { r, p } = await go(['--id', M1, '--from', 'active', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved active, now expired\)/);
    assert.deepEqual(paths(p), [READ, READ]);
    assert.deepEqual(moving.writes, []);
    const gone = freshMoneyoff('ok', { onRead: (n) => { if (n === 2) gone.rows.shift(); } });
    const g = await go(['--id', M1, '--from', 'active', '--execute'], gone);
    assert.match(item(g.r).detail, /now \(not listed\)/);
    const plain = await go(['--id', M1, '--execute'], freshMoneyoff());
    assert.deepEqual(paths(plain.p), [READ, WRITE, READ], 'no --from: no second read before the write');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back still shows the old state, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--id', M1, '--execute'], freshMoneyoff('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 活动状态不允许操作 <digits>/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(statusOf(state, M1), 2);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('the answer is lost after the platform applied it: OBSERVED_DESIRED_STATE, never a success, never re-sent; lost before it applied: INDETERMINATE, never "not sent"', async () => {
    const lost = await go(['--id', M1, '--execute'], freshMoneyoff('lost'));
    assert.equal(statusOf(lost.state, M1), 4);
    assert.equal(lost.r.code, 1);
    assert.equal(item(lost.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(lost.p).filter((x) => x === WRITE).length, 1);
    const unapplied = await go(['--id', M1, '--execute'], freshMoneyoff('lost-unapplied'));
    assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
    assert.notEqual(item(unapplied.r).notSent, true);
    assert.equal(unapplied.r.json().platformWrites, 1);
});

test('an empty 200 and a server error are not answers: OBSERVED_DESIRED_STATE at best, exit 1', async () => {
    const empty = await go(['--id', M1, '--execute'], freshMoneyoff('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--id', M1, '--execute'], freshMoneyoff('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(server.r.code, 1);
});

test('accepted but the list does not show 已失效 (unchanged, or 处理中 right after): ACCEPTED_UNVERIFIED, exit 1 — read it again later, do not re-send', async () => {
    const ignored = await go(['--id', M1, '--execute'], freshMoneyoff('ignored'));
    assert.equal(ignored.r.code, 1);
    assert.equal(item(ignored.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored.r).detail, /a later read still shows the previous value/);
    const processing = await go(['--id', M1, '--execute'], freshMoneyoff('ok', { after: 7 }));
    assert.equal(item(processing.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(processing.r).detail, /a later read shows processing, which is neither the previous value \(active\) nor the requested disabled/);
    assert.equal(processing.r.json().overall, 'UNCERTAIN');
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent; a wall met by the read-back: 76 with requestSent false', async () => {
    const wall = await go(['--id', M1, '--execute'], freshMoneyoff('wall'));
    assert.equal(wall.r.code, 76);
    assert.deepEqual([item(wall.r).outcome, wall.r.json().stop.kind, wall.r.json().stop.requestSent], ['INDETERMINATE', 'wall', true]);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--id', M1, '--execute'], freshMoneyoff('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.requestSent, true);
    const state = freshMoneyoff();
    const p = makePlatform(({ url, body }) => {
        if (body) { state.writes.push(body); state.rows[0].activity_status = 4; return answered(url.href, { code: 0, msg: 'success' }); }
        state.reads += 1;
        return state.reads > 1 ? answered(url.href, {}, { status: 429 }) : answered(url.href, moneyoffListAnswer(state, url));
    });
    const r = await runCli(['fxg', 'moneyoff-disable', '--id', M1, '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.deepEqual([r.json().platformWrites, r.json().stop.kind, r.json().stop.requestSent], [1, 'wall', false]);
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(p.closed, p.made);
});

test('the page could not start the request, or the token step stopped it: FAILED, notSent, nothing counted as a write (77 / 76 for a login page / a wall at the token step)', async () => {
    const notStarted = await go(['--id', M1, '--execute'], freshMoneyoff('not-started'));
    assert.equal(notStarted.r.code, 1);
    assert.deepEqual([item(notStarted.r).outcome, item(notStarted.r).notSent, notStarted.r.json().platformWrites], ['FAILED', true, 0]);
    const tokenLogin = await go(['--id', M1, '--execute'], freshMoneyoff('token-login'));
    assert.equal(tokenLogin.r.code, 77);
    assert.deepEqual([item(tokenLogin.r).notSent, tokenLogin.r.json().platformWrites], [true, 0]);
    const tokenWall = await go(['--id', M1, '--execute'], freshMoneyoff('token-wall'));
    assert.equal(tokenWall.r.code, 76);
    assert.equal(item(tokenWall.r).notSent, true);
});

test('the list must fit the contract: a changed answer is SCHEMA_MISMATCH and nothing is written; its error, a login and a wall pass through; a read-back that no longer fits is no success', async () => {
    const bad = freshMoneyoff('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: { total: 2 } }) });
    const { r } = await go(['--id', M1, '--execute'], bad);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*first page carries no rows/);
    assert.deepEqual(bad.writes, []);
    const refused = await go(['--id', M1], freshMoneyoff('ok', { readAnswer: () => ({ code: 500, msg: '查询失败' }) }));
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    assert.equal((await go(['--id', M1], freshMoneyoff('ok', { readAnswer: () => LOGIN_ANSWER }))).r.code, 77);
    const state = freshMoneyoff('ok', { readAnswer: (n, url) => (n === 1 ? moneyoffListAnswer(state, url) : { code: 0, msg: 'success', data: [] }) });
    const after = await go(['--id', M1, '--execute'], state);
    assert.equal(after.r.code, 1);
    assert.notEqual(item(after.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(after.r).detail, /verification read failed/);
    assert.equal(after.r.json().platformWrites, 1);
});

test('readTarget, stateText and blockReason: one id, an optional approved state, a bounded page count; anything else is a usage error', () => {
    assert.deepEqual(readTarget({ id: M1 }), { activityId: M1, from: null, maxPages: 10 });
    assert.deepEqual(readTarget({ id: M1, from: 'active', 'max-pages': '50' }), { activityId: M1, from: 'active', maxPages: 50 });
    for (const bad of ['disabled', 'expired', 'Active', '2', '', 'constructor']) assert.throws(() => readTarget({ id: M1, from: bad }), (e) => e.exitCode === 2, `--from ${bad}`);
    assert.throws(() => readTarget({ id: M1, 'max-pages': '51' }), /--max-pages must be at most 50/);
    assert.throws(() => readTarget({}), /--id <activity id> is required/);
    assert.throws(() => readTarget({ id: `${M1},${M2}` }), /takes at most 1/);
    assert.deepEqual([1, 2, 3, 4, 7, 9].map((s) => stateText({ activity_status: s })), ['not-started', 'active', 'expired', 'disabled', 'processing', '(status 9)']);
    assert.equal(blockReason({ activity_status: 1 }), null);
    assert.equal(blockReason({ activity_status: 2 }), null);
    assert.equal(blockReason({ activity_status: 4 }), null, 'already disabled is NO_CHANGE_NEEDED, not blocked');
    assert.match(blockReason({ activity_status: 3 }), /已结束 \(3\)/);
});

test('usage errors come before anything is opened or sent (and before a transport is made); --transport http is refused; DY_TRANSPORT never makes this an HTTP write', async () => {
    const cases = [
        [], ['--from', 'active'], ['--id', `${M1},${M2}`], ['--id', 'abc'], ['--id', '0'], ['--id', '0123'], ['--id', M1, '--from', ''], ['--id', M1, '--from', 'disabled'],
        ['--id', M1, '--max-pages', '0'], ['--id', M1, '--max-pages', '51'], ['--id', M1, '--execute=maybe'], ['--id', M1, '--bogus'], ['--id', M1, '--agreement', '/x'],
        ['--id', M1, '--transport', 'http'], ['--id', M1, '--session-file', '/x'], ['--id', M1, '--out', '/nonexistent-dir/x.json'],
    ];
    for (const argv of cases) {
        const p = moneyoffPlatform(freshMoneyoff());
        const r = await runCli(['fxg', 'moneyoff-disable', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
    const http = moneyoffPlatform(freshMoneyoff());
    const h = await runCli(['fxg', 'moneyoff-disable', '--id', M1, '--execute', '--transport', 'http'], http, COMMANDS);
    assert.match(h.err, /--transport http is not available for this write command/);
    const env = await go(['--id', M1], freshMoneyoff(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers', async () => {
    const { r } = await go(['--id', M1, '--execute'], freshMoneyoff());
    noSecrets(r);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.match(r.json().requestContentType, /application\/json/);
    assert.match(r.json().evidence, /^B:.*no `_` \/ `s`, no X-Price-Warning-UUID header and no page SDK signature/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('the request budget the help states: with --from and the activity on page 3, three list pages before, three right before the send, ONE write, three after — 3 × pages GETs', async () => {
    const many = freshMoneyoff();
    many.rows = Array.from({ length: 45 }, (_, i) => ({ activity_id: `71000000000001${String(i).padStart(5, '0')}`, activity_status: 2 }));
    many.rows.push({ activity_id: '7199000000000000002', activity_status: 2 });
    const { r, p } = await go(['--id', '7199000000000000002', '--from', 'active', '--max-pages', '3', '--execute'], many);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ, READ, READ, READ, READ, READ, WRITE, READ, READ, READ]);
    assert.equal(r.json().transport.platformRequests, 3 * 3 + 1);
});

test('help: says it ends the activity and cannot be undone, the page function it drives, the states it acts on, the list read-back, the evidence grade and the availability', () => {
    assert.match(disable.help.split('\n')[0], /^dy fxg moneyoff-disable — 「设为失效」 one 满减 activity: ends it, CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)$/);
    const text = disable.help.replace(/\s+/g, ' ');
    for (const word of ['「设为失效」', '将活动设置失效? 确定将该活动设为失效？', 'POST /marketing/activity/v2/disable_product_activity', 'sent ONCE and never retried', '--transport http is refused',
        'only for 未开始 and 进行中', 'NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS only when the activity reads 已失效', 'ACCEPTED_UNVERIFIED', 'do not re-send', 'restorable is false',
        '`restore` stays empty', 'evidence grade B', 'never executed for real', 'agree the object first', '--max-pages',
        'at most 3 × --max-pages GETs (30 at the default 10, 150 at 50) and the one POST', 'X-Price-Warning-UUID header']) {
        assert.ok(text.includes(word), word);
    }
});
