import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as disable from '../src/commands/fxg/limitsales-disable.mjs';
import { WAIT_MS, blockReason, readTarget, stateText } from '../src/commands/fxg/limitsales-disable.mjs';
import { disableBody, disableRequest } from '../src/commands/fxg/limitsales-common.mjs';
import { SITES } from '../src/sites.mjs';
import { LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, makePlatform } from './fxg-write-helpers.mjs';
import { C_OLD, IDENTITY, L1, L2, L3, freshLimitsales, limitsalesListAnswer, limitsalesPlatform, runPromo } from './fxg-promo-platform.mjs';

// fxg limitsales-disable: the whole write matrix for the 单品直降 / 限时限量购 row's 「作废」 (ONE target, ends it): preview, a real write with the identity check, conflict, blocked states,
// legacy activities and campaign ids, not found, refusal, lost answer, empty answer, accepted-but-not-applied, the one patient re-read (1.5 s, reads only), wall, login, token step, usage errors.
// Through the real dispatch (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform in the shapes the page's code reads. Every number is made up.

const COMMANDS = { fxg: { 'limitsales-disable': disable } };
const READ = 'GET /marketing/promotion/v1/listFlashWithTimeLimit';
const WRITE = 'POST /marketing/promotion/v1/setFlashStatus';
const C1 = '7400000000000000001'; // the campaign id of L1

const go = async (argv, state, { env } = {}) => {
    const p = limitsalesPlatform(state);
    const r = await runPromo(['fxg', 'limitsales-disable', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);
const statusOf = (state, id) => state.rows.find((x) => x.merchant_activity_id === id).campaign_status;

test('a preview reads the list once and writes nothing: the state now, "disabled" as the request, the request a run would send ({ activity_id, status: 2 }), the row as it read', async () => {
    const { r, p, state } = await go(['--id', L1], freshLimitsales());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['activity_id', L1, 'active', 'disabled', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: '/marketing/promotion/v1/setFlashStatus', query: { _bid: 'ecom_market_shop', from_platform: 'pc', appid: '1' }, body: { activity_id: L1, status: 2 } });
    assert.deepEqual([res.previous.activityId, res.previous.statusName, res.previous.businessName], [L1, '进行中', '普通降价促销']);
    assert.deepEqual(res.lookup, { pages: 1, scanned: 4, total: 4, complete: true });
    assert.equal(res.readBack, undefined, 'a preview reads nothing back');
    assert.equal(r.waits.length, 0);
    assert.match(res.evidence, /^B:.*no `_` \/ `s`, no X-Price-Warning-UUID header and no page SDK signature/);
    noSecrets(r);
});

test('request fidelity: the POST the page\'s API client makes — path, query (_bid, from_platform, appid), JSON content type, the body { activity_id, status: 2 }; the list request is the page\'s first load', async () => {
    const { r, p } = await go(['--id', L1, '--execute'], freshLimitsales());
    assert.equal(r.code, 0, r.err);
    const write = p.requests.find((x) => x.method === 'POST');
    assert.equal(write.url, 'https://fxg.jinritemai.com/marketing/promotion/v1/setFlashStatus?_bid=ecom_market_shop&from_platform=pc&appid=1');
    assert.deepEqual(write.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(write.body, `{"activity_id":"${L1}","status":2}`);
    for (const added of ['_', 's', 'a_bogus', 'verifyFp', 'fp', '__token']) assert.equal(new URL(write.url).searchParams.has(added), false, added);
    assert.equal(disableRequest(SITES.fxg, L1).body, write.body);
    assert.deepEqual(disableBody(L1), { activity_id: L1, status: 2 });
    assert.equal(p.requests[0].url, 'https://fxg.jinritemai.com/marketing/promotion/v1/listFlashWithTimeLimit?campaign_status=&shop_stype=&page=1&pageSize=20&_bid=ecom_market_shop&from_platform=pc&appid=1');
});

test('a real write: identity first, the list, ONE write, the read-back shows 已失效 at once — VERIFIED_SUCCESS without waiting; restorable false, restore empty on purpose', async () => {
    const { r, p, state } = await go(['--id', L1, '--execute', '--expect-shop-id', SHOP], freshLimitsales());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.equal(statusOf(state, L1), 3);
    assert.equal(statusOf(state, L2), 1, 'the other activities are untouched');
    const res = r.json();
    assert.deepEqual([res.overall, res.platformWrites, item(r).outcome, item(r).observedValue], ['VERIFIED', 1, 'VERIFIED_SUCCESS', 'disabled']);
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.deepEqual(res.readBack, { reads: 1, waitedMs: 0 });
    assert.deepEqual(r.waits, []);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    noSecrets(r);
});

test('a 未开始 activity is written too; an answer with data is fine (the page reads only the code)', async () => {
    const ns = await go(['--id', L2, '--execute'], freshLimitsales());
    assert.equal(ns.r.code, 0, ns.r.err);
    assert.equal(item(ns.r).currentValue, 'not-started');
    assert.equal(statusOf(ns.state, L2), 3);
    const data = await go(['--id', L1, '--execute'], freshLimitsales('ok-with-data'));
    assert.equal(item(data.r).outcome, 'VERIFIED_SUCCESS');
});

test('a row whose merchant_activity_id the list sends as a JSON number: the preview and the write carry that number, as the page posts the row\'s own value', async () => {
    const NUM = 7300000000000004; // a made-up id below 2^53, sent by the fake as a number
    const withNumber = () => {
        const s = freshLimitsales();
        s.rows.push({ merchant_activity_id: NUM, campaign_id: '7400000000000000004', title: '测试直降丁', campaign_status: 2, shop_stype: 2, business_code: '' });
        return s;
    };
    const preview = await go(['--id', String(NUM)], withNumber());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.deepEqual(preview.r.json().request.body, { activity_id: NUM, status: 2 });
    const state = withNumber();
    const { r } = await go(['--id', String(NUM), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes[0].text, `{"activity_id":${NUM},"status":2}`);
    assert.equal(state.rows.at(-1).campaign_status, 3);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).targetId, String(NUM));
});

test('the read-back waits ONCE (1.5 s) when the list still shows the old state or 失效中, and only reads again: the write is never repeated', async () => {
    const ignored = await go(['--id', L1, '--execute'], freshLimitsales('ignored'));
    assert.equal(ignored.r.code, 1);
    assert.deepEqual(paths(ignored.p), [READ, WRITE, READ, READ]);
    assert.deepEqual(ignored.r.waits, [WAIT_MS]);
    assert.equal(WAIT_MS, 1500);
    assert.equal(item(ignored.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.json().readBack, { reads: 2, waitedMs: 1500 });
    assert.equal(ignored.state.writes.length, 1, 'one write');
    // 失效中 first, 已失效 by the second read: verified after the wait
    const slow = freshLimitsales('ok', { after: 40, onRead: (n) => { if (n === 3) slow.rows[0].campaign_status = 3; } });
    const s = await go(['--id', L1, '--execute'], slow);
    assert.equal(s.r.code, 0, s.r.err);
    assert.equal(item(s.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(s.r.waits, [1500]);
    // 失效中 throughout: not confirmed
    const stuck = await go(['--id', L1, '--execute'], freshLimitsales('ok', { after: 40 }));
    assert.equal(item(stuck.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(stuck.r).detail, /a later read shows invalidating, which is neither the previous value \(active\) nor the requested disabled/);
    // a REFUSED write is not waited for
    const refused = await go(['--id', L1, '--execute'], freshLimitsales('refuse'));
    assert.deepEqual(refused.r.waits, []);
    assert.deepEqual(paths(refused.p), [READ, WRITE, READ]);
    // another state after the write (not the old one, not 失效中) is not waited for either
    const other = await go(['--id', L1, '--execute'], freshLimitsales('ok', { after: 7 }));
    assert.deepEqual(other.r.waits, []);
    assert.equal(item(other.r).outcome, 'ACCEPTED_UNVERIFIED');
});

test('another login: exit 79 and nothing else is sent; without --expect-* the write says so once and still goes out', async () => {
    const wrong = await go(['--id', L1, '--execute', '--expect-shop-id', SHOP], freshLimitsales('ok', { shop: OTHER_SHOP }));
    assert.equal(wrong.r.code, 79);
    assert.deepEqual(paths(wrong.p), [IDENTITY]);
    assert.deepEqual(wrong.state.writes, []);
    const plain = await go(['--id', L1, '--execute'], freshLimitsales());
    assert.match(plain.r.err, /no identity check was requested for this write/);
});

test('already 已失效: NO_CHANGE_NEEDED, nothing sent; 已结束, 处理中, 失效中 and unnamed states are blocked: FAILED and not sent in a run, a warning in a preview', async () => {
    const done = freshLimitsales();
    done.rows[0].campaign_status = 3;
    const d = await go(['--id', L1, '--execute'], done);
    assert.deepEqual([d.r.code, item(d.r).outcome, item(d.r).currentValue, d.r.json().platformWrites], [0, 'NO_CHANGE_NEEDED', 'disabled', 0]);
    assert.deepEqual(done.writes, []);
    const ended = await go(['--id', L3, '--execute'], freshLimitsales());
    assert.equal(ended.r.code, 1);
    assert.deepEqual([item(ended.r).outcome, item(ended.r).notSent], ['FAILED', true]);
    assert.match(item(ended.r).detail, /已结束 \(4\); the page offers 「作废」 only for 未开始 and 进行中/);
    for (const [status, words] of [[40, /失效中 \(40\): the platform is already invalidating it/], [6, /处理中 \(6\)/], [11, /campaign_status 11/]]) {
        const s = freshLimitsales();
        s.rows[0].campaign_status = status;
        const r = await go(['--id', L1, '--execute'], s);
        assert.match(item(r.r).detail, words, String(status));
        assert.deepEqual(s.writes, [], String(status));
    }
    const preview = await go(['--id', L3], freshLimitsales());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.match(preview.r.err, /\[PREVIEW\] nothing would be written by a run with --execute: 1 blocked/);
});

test('a legacy activity (no merchant_activity_id) named by its campaign id is blocked (another endpoint, not sent); a campaign id of a new activity is blocked with its activity id named', async () => {
    const legacy = await go(['--id', C_OLD, '--execute'], freshLimitsales());
    assert.equal(legacy.r.code, 1);
    assert.deepEqual([item(legacy.r).outcome, item(legacy.r).notSent], ['FAILED', true]);
    assert.match(item(legacy.r).detail, /a legacy activity \(no merchant_activity_id\).*\/shop\/promotion\/setFlashStatus/);
    assert.deepEqual(legacy.state.writes, []);
    const campaign = await go(['--id', C1, '--execute'], freshLimitsales());
    assert.match(item(campaign.r).detail, /this is the campaign id of an activity whose own activity id is another number \(previous\.activityId\); the page's 「作废」 names the activity by its activity id: give that as --id/);
    assert.deepEqual(campaign.state.writes, []);
    assert.equal(campaign.r.json().previous.activityId, L1);
    // already 已失效 changes nothing: a campaign id is never taken as naming the target, so it is blocked, not NO_CHANGE_NEEDED
    const doneLegacy = freshLimitsales();
    doneLegacy.rows[3].campaign_status = 3;
    const dl = await go(['--id', C_OLD, '--execute'], doneLegacy);
    assert.deepEqual([dl.r.code, item(dl.r).outcome, item(dl.r).notSent, dl.r.json().platformWrites], [1, 'FAILED', true, 0]);
    assert.match(item(dl.r).detail, /blocked \(a legacy activity \(no merchant_activity_id\)/);
    const doneCampaign = freshLimitsales();
    doneCampaign.rows[0].campaign_status = 3;
    const dc = await go(['--id', C1, '--execute'], doneCampaign);
    assert.deepEqual([dc.r.code, item(dc.r).outcome, item(dc.r).notSent], [1, 'FAILED', true]);
    assert.match(item(dc.r).detail, /blocked \(this is the campaign id of an activity/);
    assert.deepEqual([doneLegacy.writes, doneCampaign.writes], [[], []]);
});

test('an activity the list does not show: not found, nothing sent; a capped search says how much it read', async () => {
    const { r, state } = await go(['--id', '7399000000000000001', '--execute'], freshLimitsales());
    assert.deepEqual([item(r).outcome, item(r).notSent, item(r).currentValue], ['FAILED', true, '(not listed)']);
    assert.match(item(r).detail, /not in the 限时限量购 list \(the whole list was read\)/);
    assert.deepEqual(state.writes, []);
    const many = freshLimitsales();
    many.rows = Array.from({ length: 41 }, (_, i) => ({ merchant_activity_id: `73000000000001${String(i).padStart(5, '0')}`, campaign_id: `74000000000001${String(i).padStart(5, '0')}`, campaign_status: 2 }));
    many.rows.push({ merchant_activity_id: '7399000000000000002', campaign_id: '7499000000000000002', campaign_status: 2 });
    const capped = await go(['--id', '7399000000000000002', '--max-pages', '1', '--execute'], many);
    assert.match(item(capped.r).detail, /not found in the first 1 page\(s\) of the 限时限量购 list \(20 of 42 activities read; --max-pages reads more\)/);
    const found = await go(['--id', '7399000000000000002', '--execute'], many);
    assert.equal(found.r.code, 0, found.r.err);
    assert.deepEqual(paths(found.p), [READ, READ, READ, WRITE, READ, READ, READ]);
    // the budget the help states: --from re-reads right before the send, and a read-back that still shows the old state reads once more — 4 × pages GETs and ONE write
    const worst = freshLimitsales('ignored');
    worst.rows = Array.from({ length: 41 }, (_, i) => ({ merchant_activity_id: `73000000000001${String(i).padStart(5, '0')}`, campaign_id: `74000000000001${String(i).padStart(5, '0')}`, campaign_status: 2 }));
    worst.rows.push({ merchant_activity_id: '7399000000000000002', campaign_id: '7499000000000000002', campaign_status: 2 });
    const w = await go(['--id', '7399000000000000002', '--from', 'active', '--max-pages', '3', '--execute'], worst);
    assert.deepEqual(paths(w.p), [READ, READ, READ, READ, READ, READ, WRITE, READ, READ, READ, READ, READ, READ]);
    assert.equal(w.r.json().transport.platformRequests, 4 * 3 + 1);
    assert.equal(worst.writes.length, 1);
});

test('--from: the approved state must still hold, at the first read and right before the send (only then is it re-read)', async () => {
    const stale = await go(['--id', L1, '--from', 'not-started', '--execute'], freshLimitsales());
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.deepEqual(stale.state.writes, []);
    const moving = freshLimitsales('ok', { onRead: (n) => { if (n === 2) moving.rows[0].campaign_status = 4; } });
    const m = await go(['--id', L1, '--from', 'active', '--execute'], moving);
    assert.equal(item(m.r).outcome, 'STATE_CONFLICT');
    assert.match(item(m.r).detail, /approved active, now expired/);
    assert.deepEqual(paths(m.p), [READ, READ]);
    const holds = await go(['--id', L1, '--from', 'active', '--execute'], freshLimitsales());
    assert.equal(item(holds.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(paths(holds.p), [READ, READ, WRITE, READ]);
});

test('the platform refuses: FAILED with its words, masked account id, ONE write; a lost answer: OBSERVED_DESIRED_STATE or INDETERMINATE, never "not sent"; empty / server error: not answers', async () => {
    const refused = await go(['--id', L1, '--execute'], freshLimitsales('refuse'));
    assert.equal(refused.r.code, 1);
    assert.match(item(refused.r).detail, /code 40001 — 活动状态不允许操作 <digits>/);
    assert.equal(paths(refused.p).filter((x) => x === WRITE).length, 1);
    assert.doesNotMatch(refused.r.out + refused.r.err, new RegExp(SHOP));
    const lost = await go(['--id', L1, '--execute'], freshLimitsales('lost'));
    assert.equal(item(lost.r).outcome, 'OBSERVED_DESIRED_STATE');
    const unapplied = await go(['--id', L1, '--execute'], freshLimitsales('lost-unapplied'));
    assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
    assert.notEqual(item(unapplied.r).notSent, true);
    assert.deepEqual(unapplied.r.waits, [1500], 'an unknown answer is waited for: only reads');
    for (const mode of ['empty', 'server-error']) {
        const x = await go(['--id', L1, '--execute'], freshLimitsales(mode));
        assert.equal(item(x.r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(x.r.code, 1, mode);
    }
});

test('walls and logins: in the write\'s answer (76 / 77, nothing read after), at the token step (not sent), and in the read-back (76, requestSent false)', async () => {
    const wall = await go(['--id', L1, '--execute'], freshLimitsales('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(paths(wall.p).at(-1), WRITE);
    const login = await go(['--id', L1, '--execute'], freshLimitsales('login'));
    assert.equal(login.r.code, 77);
    const tokenLogin = await go(['--id', L1, '--execute'], freshLimitsales('token-login'));
    assert.deepEqual([tokenLogin.r.code, item(tokenLogin.r).notSent, tokenLogin.r.json().platformWrites], [77, true, 0]);
    const tokenWall = await go(['--id', L1, '--execute'], freshLimitsales('token-wall'));
    assert.equal(tokenWall.r.code, 76);
    const notStarted = await go(['--id', L1, '--execute'], freshLimitsales('not-started'));
    assert.deepEqual([notStarted.r.code, item(notStarted.r).notSent, notStarted.r.json().platformWrites], [1, true, 0]);
    const state = freshLimitsales();
    const p = makePlatform(({ url, body }) => {
        if (body) { state.writes.push(body); state.rows[0].campaign_status = 3; return answered(url.href, { code: 0, msg: 'success' }); }
        state.reads += 1;
        return state.reads > 1 ? answered(url.href, {}, { status: 429 }) : answered(url.href, limitsalesListAnswer(state, url));
    });
    const r = await runPromo(['fxg', 'limitsales-disable', '--id', L1, '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.deepEqual([r.json().platformWrites, r.json().stop.requestSent], [1, false]);
    assert.equal(p.closed, p.made);
});

test('the list must fit the contract before anything is written; a read-back that does not fit is no success', async () => {
    const bad = freshLimitsales('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: { flash_list: {} }, total: 1 }) });
    const { r } = await go(['--id', L1, '--execute'], bad);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*flash_list/);
    assert.deepEqual(bad.writes, []);
    // neither a row list nor a total: not "the whole list was read and the activity is not in it" — nothing is concluded, nothing is written
    const silent = freshLimitsales('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: { is_newcome: false } }) });
    const s = await go(['--id', L1, '--execute'], silent);
    assert.equal(s.r.code, 1);
    assert.match(s.r.err, /\[SCHEMA_MISMATCH\].*neither "data\.flash_list" nor a top-level "total"/);
    assert.deepEqual(paths(s.p), [READ]);
    assert.deepEqual(silent.writes, []);
    assert.equal((await go(['--id', L1], freshLimitsales('ok', { readAnswer: () => LOGIN_ANSWER }))).r.code, 77);
    const state = freshLimitsales('ok', { readAnswer: (n, url) => (n === 1 ? limitsalesListAnswer(state, url) : { code: 0, msg: 'success', data: [] }) });
    const after = await go(['--id', L1, '--execute'], state);
    assert.notEqual(item(after.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(after.r).detail, /verification read failed/);
});

test('readTarget, stateText and blockReason; usage errors before any transport; --transport http refused', async () => {
    assert.deepEqual(readTarget({ id: L1 }), { activityId: L1, from: null, maxPages: 10 });
    assert.throws(() => readTarget({ id: L1, from: 'disabled' }), /--from must be not-started or active/);
    assert.throws(() => readTarget({ id: L1, 'max-pages': '60' }), /at most 50/);
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 40, 12].map((s) => stateText({ campaign_status: s })),
        ['unknown', 'not-started', 'active', 'disabled', 'expired', 'deleted', 'processing', 'failed', 'partially-failed', 'invalidating', '(status 12)']);
    assert.equal(blockReason({ campaign_status: 2, merchant_activity_id: L1 }, false), null);
    assert.equal(blockReason({ campaign_status: 3, merchant_activity_id: L1 }, false), null);
    for (const argv of [[], ['--id', 'x'], ['--id', `${L1},${L2}`], ['--id', L1, '--from', 'expired'], ['--id', L1, '--max-pages', '0'], ['--id', L1, '--status', 'all'], ['--id', L1, '--transport', 'http'], ['--id', L1, '--out', '/nonexistent-dir/x.json']]) {
        const p = limitsalesPlatform(freshLimitsales());
        const r = await runPromo(['fxg', 'limitsales-disable', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.made, 0, argv.join(' '));
    }
});

test('help: ends the activity and cannot be undone, the page function, the page\'s own retry that this tool does not do, the legacy rows, the one patient re-read, grade B, availability', () => {
    assert.match(disable.help.split('\n')[0], /^dy fxg limitsales-disable — 「作废」 one 单品直降 \/ 限时限量购 activity: ends it, CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)$/);
    const text = disable.help.replace(/\s+/g, ' ');
    for (const word of ['「作废」', '确定失效活动? 失效活动将影响商品曝光，您确定失效活动吗？', 'POST /marketing/promotion/v1/setFlashStatus', '{ activity_id, status: 2 }', "the page's INVALID",
        'sent ONCE and never retried', 'the page itself retries it on a timeout; this tool does not', 'only for 未开始 and 进行中', 'LEGACY activity', 'once more after 1.5 s', 'the write never is',
        'VERIFIED_SUCCESS only when the activity reads 已失效', 'restorable is false', 'evidence grade B', 'never executed for real', 'agree the object first',
        'at most 4 × --max-pages GETs (40 at the default 10, 200 at 50) and the one POST', 'X-Price-Warning-UUID header']) {
        assert.ok(text.includes(word), word);
    }
});
