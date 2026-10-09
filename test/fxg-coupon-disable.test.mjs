import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as disable from '../src/commands/fxg/coupon-disable.mjs';
import { WAIT_MS, blockReason, readTarget, stateText } from '../src/commands/fxg/coupon-disable.mjs';
import { disableBody, disableRequest } from '../src/commands/fxg/coupon-common.mjs';
import { SITES } from '../src/sites.mjs';
import { LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, makePlatform } from './fxg-write-helpers.mjs';
import { IDENTITY, K1, K2, K3, K4, couponListAnswer, couponPlatform, freshCoupons, runPromo } from './fxg-promo-platform.mjs';

// fxg coupon-disable: the whole write matrix for the 优惠券 row's 「作废」 (ONE target, ends it): preview, a real write with the identity check, conflict, blocked states (the page's own), not
// listed, a search that lists another coupon, refusal, lost answer, empty answer, accepted-but-not-applied, the one patient re-read (1.5 s, reads only), wall, login, token step, usage errors.
// Through the real dispatch (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform in the shapes the page's code reads. Every number is made up.

const COMMANDS = { fxg: { 'coupon-disable': disable } };
const READ = 'GET /marketing/coupons/v1/list';
const WRITE = `POST /marketing/coupons/v1/shopcoupons/${K1}`;

const go = async (argv, state, { env } = {}) => {
    const p = couponPlatform(state);
    const r = await runPromo(['fxg', 'coupon-disable', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r) => r.json().items[0];
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);
const statusOf = (state, id) => state.rows.find((x) => x.coupon_meta_id === id).status;

test('a preview reads the coupon by the page\'s 优惠券ID search once and writes nothing: its state now, "abolished" as the request, the request a run would send ({ action: 1 })', async () => {
    const { r, p, state } = await go(['--id', K1], freshCoupons());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [READ]);
    assert.equal(new URL(p.requests[0].url).searchParams.get('templateIds'), K1);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['coupon_meta_id', K1, 'active', 'abolished', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: `/marketing/coupons/v1/shopcoupons/${K1}`, query: { _bid: 'ecom_market_shop', appid: '1' }, body: { action: 1 } });
    assert.deepEqual([res.previous.couponId, res.previous.statusName, res.previous.discountText], [K1, '生效中', '满100减10']);
    assert.match(res.ends, /coupons buyers already claimed stay usable/);
    assert.deepEqual(res.lookup, { search: 'templateIds', exceed: false });
    assert.equal(r.waits.length, 0);
    assert.match(res.evidence, /^B:.*no `_` \/ `s`, no X-Price-Warning-UUID header and no page SDK signature/);
    noSecrets(r);
});

test('request fidelity: the POST the page\'s helper makes — the id in the path, query (_bid, appid), JSON content type, the body { action: 1 }; the search is the page\'s list query with templateIds', async () => {
    const { r, p } = await go(['--id', K1, '--execute'], freshCoupons());
    assert.equal(r.code, 0, r.err);
    const write = p.requests.find((x) => x.method === 'POST');
    assert.equal(write.url, `https://fxg.jinritemai.com/marketing/coupons/v1/shopcoupons/${K1}?_bid=ecom_market_shop&appid=1`);
    assert.deepEqual(write.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(write.body, '{"action":1}');
    for (const added of ['_', 's', 'a_bogus', 'verifyFp', 'fp', 'from_platform']) assert.equal(new URL(write.url).searchParams.has(added), false, added);
    assert.equal(disableRequest(SITES.fxg, K1).url, write.url);
    assert.deepEqual(disableBody(), { action: 1 });
    assert.equal(p.requests[0].url, `https://fxg.jinritemai.com/marketing/coupons/v1/list?templateIds=${K1}&coupon_type_group=0&favoured_type=0&status=0&page=1&size=20&sort_by_stock=false&_bid=ecom_market_shop&appid=1`);
});

test('a real write: identity first, the search, ONE write, the search again shows 已作废 — VERIFIED_SUCCESS without waiting; restorable false, restore empty on purpose', async () => {
    const { r, p, state } = await go(['--id', K1, '--execute', '--expect-shop-id', SHOP], freshCoupons());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, READ, WRITE, READ]);
    assert.equal(statusOf(state, K1), 2);
    assert.equal(statusOf(state, K2), 13, 'the other coupons are untouched');
    const res = r.json();
    assert.deepEqual([res.overall, res.platformWrites, item(r).outcome, item(r).observedValue], ['VERIFIED', 1, 'VERIFIED_SUCCESS', 'abolished']);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.readBack, { reads: 1, waitedMs: 0 });
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    noSecrets(r);
});

test('a coupon with 自动续期 that was already renewed is written like any other (the page offers 「作废」 for it); previous shows the switch and status, and the result says the renewal coupon is not affected', async () => {
    const renewed = freshCoupons();
    renewed.rows[0].renew_result = { renew_switch_on: true, activity_renew_status: 2, renew_core_activity_id: '7500000000000000901', renew_merchant_activity_id: '' };
    const { r, state } = await go(['--id', K1, '--execute'], renewed);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.writes.length, 1);
    assert.deepEqual([r.json().previous.autoRenew, r.json().previous.renewStatus, r.json().previous.renewStatusName], [true, 2, 'Success']);
    assert.match(r.json().ends, /a renewal coupon the platform already made from it \(自动续期\) is not affected/);
});

test('未开始 and 未生效 coupons are written too; an answer with data is fine', async () => {
    const ns = await go(['--id', K2, '--execute'], freshCoupons());
    assert.equal(ns.r.code, 0, ns.r.err);
    assert.equal(item(ns.r).currentValue, 'not-started');
    const unapplied = freshCoupons();
    unapplied.rows[0].status = 1;
    const u = await go(['--id', K1, '--execute'], unapplied);
    assert.equal(u.r.code, 0, u.r.err);
    assert.equal(item(u.r).currentValue, 'unapplied');
    assert.equal(item((await go(['--id', K1, '--execute'], freshCoupons('ok-with-data'))).r).outcome, 'VERIFIED_SUCCESS');
});

test('the read-back waits ONCE (1.5 s) while the search still shows the old state, only reads again, and not after a refusal', async () => {
    const ignored = await go(['--id', K1, '--execute'], freshCoupons('ignored'));
    assert.equal(ignored.r.code, 1);
    assert.deepEqual(paths(ignored.p), [READ, WRITE, READ, READ]);
    assert.deepEqual(ignored.r.waits, [WAIT_MS]);
    assert.equal(WAIT_MS, 1500);
    assert.equal(item(ignored.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.json().readBack, { reads: 2, waitedMs: 1500 });
    const slow = freshCoupons('ignored', { onRead: (n) => { if (n === 3) slow.rows[0].status = 2; } });
    const s = await go(['--id', K1, '--execute'], slow);
    assert.equal(item(s.r).outcome, 'VERIFIED_SUCCESS', 'applied by the second read: verified');
    const refused = await go(['--id', K1, '--execute'], freshCoupons('refuse'));
    assert.deepEqual(refused.r.waits, []);
    assert.deepEqual(paths(refused.p), [READ, WRITE, READ]);
    const other = await go(['--id', K1, '--execute'], freshCoupons('ok', { after: 12 }));
    assert.deepEqual(other.r.waits, [], 'a state that is not the old one is not waited for');
    assert.equal(item(other.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(other.r).detail, /a later read shows creating/);
});

test('another login: exit 79 and nothing else is sent; without --expect-* the write says so once and still goes out', async () => {
    const wrong = await go(['--id', K1, '--execute', '--expect-shop-id', SHOP], freshCoupons('ok', { shop: OTHER_SHOP }));
    assert.equal(wrong.r.code, 79);
    assert.deepEqual(paths(wrong.p), [IDENTITY]);
    const plain = await go(['--id', K1, '--execute'], freshCoupons());
    assert.match(plain.r.err, /no identity check was requested for this write/);
});

test('already 已作废: NO_CHANGE_NEEDED; what the page does not offer is blocked — 已过期, 创建中, disable_business_edit, a 惊喜券 of support_type 4, a coupon in a platform activity', async () => {
    const done = freshCoupons();
    done.rows[0].status = 2;
    const d = await go(['--id', K1, '--execute'], done);
    assert.deepEqual([d.r.code, item(d.r).outcome, d.r.json().platformWrites], [0, 'NO_CHANGE_NEEDED', 0]);
    assert.deepEqual(done.writes, []);
    const expired = await go(['--id', K3, '--execute'], freshCoupons());
    assert.deepEqual([expired.r.code, item(expired.r).outcome, item(expired.r).notSent], [1, 'FAILED', true]);
    assert.match(item(expired.r).detail, /已过期 \(4\); the page offers 「作废」 only for 未生效, 未开始 and 生效中/);
    const inActivity = await go(['--id', K4, '--execute'], freshCoupons());
    assert.match(item(inActivity.r).detail, /「该优惠券已参与平台活动，无法作废」/);
    assert.deepEqual(inActivity.state.writes, []);
    for (const [change, words] of [
        [{ status: 12 }, /创建中 \(12\): the page gives it no actions/],
        [{ disable_business_edit: true }, /disable_business_edit: the page gives it no actions/],
        [{ coupon_source: 6, support_type: 4 }, /a 惊喜券 of support_type 4: the page offers only 查看/],
        [{ status: 99 }, /status 99/],
    ]) {
        const s = freshCoupons();
        Object.assign(s.rows[0], change);
        const r = await go(['--id', K1, '--execute'], s);
        assert.match(item(r.r).detail, words, JSON.stringify(change));
        assert.deepEqual(s.writes, [], JSON.stringify(change));
    }
    const preview = await go(['--id', K3], freshCoupons());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.match(preview.r.err, /\[PREVIEW\] nothing would be written by a run with --execute: 1 blocked/);
    // a coupon of another state with an apply_record is not blocked for it: only a 生效中 coupon carries the page's sentence
    const ns = freshCoupons();
    ns.rows[1].apply_record = [{ activity_info: { name: 'x' } }];
    assert.equal(item((await go(['--id', K2, '--execute'], ns)).r).outcome, 'VERIFIED_SUCCESS');
    // only a 惊喜券 that is ALSO of support_type 4 is view-only on the page: either one alone offers 「作废」 as usual
    for (const change of [{ coupon_source: 1, support_type: 4 }, { coupon_source: 6, support_type: 1 }]) {
        const s = freshCoupons();
        Object.assign(s.rows[0], change);
        const r = await go(['--id', K1, '--execute'], s);
        assert.equal(item(r.r).outcome, 'VERIFIED_SUCCESS', JSON.stringify(change));
        assert.equal(s.writes.length, 1, JSON.stringify(change));
    }
});

test('a coupon the search does not list: not found, nothing sent (an answer that covers only the latest 10000 coupons says so); a search answer that lists another coupon is SCHEMA_MISMATCH and nothing is sent', async () => {
    const { r, state } = await go(['--id', '7599000000000000001', '--execute'], freshCoupons());
    assert.deepEqual([r.code, item(r).outcome, item(r).notSent, item(r).currentValue], [1, 'FAILED', true, '(not listed)']);
    assert.match(item(r).detail, /the 优惠券ID search does not list this coupon; nothing would be sent for it/);
    assert.doesNotMatch(item(r).detail, /10000/);
    assert.deepEqual(state.writes, []);
    const older = freshCoupons('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: [], total: 0, exceed: true, max_amount_limit: 0 }) });
    const o = await go(['--id', '7599000000000000001', '--execute'], older);
    assert.deepEqual([o.r.code, item(o.r).outcome, item(o.r).notSent], [1, 'FAILED', true]);
    assert.match(item(o.r).detail, /does not list this coupon \(the answer says the list covers only the latest 10000 coupons — exceed —, so an older coupon is not found by the search\); nothing would be sent/);
    assert.deepEqual(o.r.json().lookup, { search: 'templateIds', exceed: true });
    assert.deepEqual(paths(o.p), [READ]);
    assert.deepEqual(older.writes, []);
    const ignoring = freshCoupons('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: [{ coupon_meta_id: K2, status: 13 }, { coupon_meta_id: K1, status: 3 }], total: 2 }) });
    const i = await go(['--id', K1, '--execute'], ignoring);
    assert.equal(i.r.code, 1);
    assert.match(i.r.err, /\[SCHEMA_MISMATCH\].*templateIds filter may not have been honoured/);
    assert.deepEqual(ignoring.writes, []);
});

test('--from: the approved state must still hold, at the first read and right before the send (only then is it re-read)', async () => {
    const stale = await go(['--id', K1, '--from', 'not-started', '--execute'], freshCoupons());
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    const moving = freshCoupons('ok', { onRead: (n) => { if (n === 2) moving.rows[0].status = 4; } });
    const m = await go(['--id', K1, '--from', 'active', '--execute'], moving);
    assert.equal(item(m.r).outcome, 'STATE_CONFLICT');
    assert.match(item(m.r).detail, /approved active, now expired/);
    assert.deepEqual(paths(m.p), [READ, READ]);
    assert.deepEqual(moving.writes, []);
    const holds = await go(['--id', K1, '--from', 'active', '--execute'], freshCoupons());
    assert.deepEqual(paths(holds.p), [READ, READ, WRITE, READ]);
});

test('refusal, lost answers, empty and server-error answers: never a success, never re-sent, never "not sent"', async () => {
    const refused = await go(['--id', K1, '--execute'], freshCoupons('refuse'));
    assert.equal(item(refused.r).outcome, 'FAILED');
    assert.match(item(refused.r).detail, /code 40001 — 活动状态不允许操作 <digits>/);
    assert.equal(paths(refused.p).filter((x) => x === WRITE).length, 1);
    assert.doesNotMatch(refused.r.out + refused.r.err, new RegExp(SHOP));
    assert.equal(item((await go(['--id', K1, '--execute'], freshCoupons('lost'))).r).outcome, 'OBSERVED_DESIRED_STATE');
    const unapplied = await go(['--id', K1, '--execute'], freshCoupons('lost-unapplied'));
    assert.equal(item(unapplied.r).outcome, 'INDETERMINATE');
    assert.equal(unapplied.r.json().platformWrites, 1);
    for (const mode of ['empty', 'server-error']) assert.equal(item((await go(['--id', K1, '--execute'], freshCoupons(mode))).r).outcome, 'OBSERVED_DESIRED_STATE', mode);
});

test('walls and logins: in the write\'s answer (76 / 77), at the token step (not sent), in the read-back (76, requestSent false); the page could not start the request: not sent', async () => {
    assert.equal((await go(['--id', K1, '--execute'], freshCoupons('wall'))).r.code, 76);
    assert.equal((await go(['--id', K1, '--execute'], freshCoupons('login'))).r.code, 77);
    const tokenLogin = await go(['--id', K1, '--execute'], freshCoupons('token-login'));
    assert.deepEqual([tokenLogin.r.code, item(tokenLogin.r).notSent], [77, true]);
    assert.equal((await go(['--id', K1, '--execute'], freshCoupons('token-wall'))).r.code, 76);
    const ns = await go(['--id', K1, '--execute'], freshCoupons('not-started'));
    assert.deepEqual([ns.r.code, item(ns.r).notSent, ns.r.json().platformWrites], [1, true, 0]);
    const state = freshCoupons();
    const p = makePlatform(({ url, body }) => {
        if (body) { state.writes.push(body); state.rows[0].status = 2; return answered(url.href, { code: 0, msg: 'success' }); }
        state.reads += 1;
        return state.reads > 1 ? answered(url.href, {}, { status: 429 }) : answered(url.href, couponListAnswer(state, url));
    });
    const r = await runPromo(['fxg', 'coupon-disable', '--id', K1, '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.deepEqual([r.json().platformWrites, r.json().stop.requestSent], [1, false]);
});

test('the search must fit the contract before anything is written; a login passes through; a read-back that does not fit is no success', async () => {
    const bad = freshCoupons('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: {}, total: 1 }) });
    const { r } = await go(['--id', K1, '--execute'], bad);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
    assert.deepEqual(bad.writes, []);
    assert.equal((await go(['--id', K1], freshCoupons('ok', { readAnswer: () => LOGIN_ANSWER }))).r.code, 77);
    const state = freshCoupons('ok', { readAnswer: (n, url) => (n === 1 ? couponListAnswer(state, url) : { code: 0, msg: 'success', data: null }) });
    const after = await go(['--id', K1, '--execute'], state);
    assert.notEqual(item(after.r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(after.r).detail, /verification read failed/);
});

test('readTarget, stateText and blockReason; usage errors before any transport; --transport http refused', async () => {
    assert.deepEqual(readTarget({ id: K1 }), { couponId: K1, from: null });
    assert.deepEqual(readTarget({ id: K1, from: 'unapplied' }), { couponId: K1, from: 'unapplied' });
    assert.throws(() => readTarget({ id: K1, from: 'abolished' }), /--from must be one of unapplied, not-started, active/);
    assert.deepEqual([1, 2, 3, 4, 12, 13, 7].map((s) => stateText({ status: s })), ['unapplied', 'abolished', 'active', 'expired', 'creating', 'not-started', '(status 7)']);
    assert.equal(blockReason({ status: 3 }), null);
    assert.equal(blockReason({ status: 2, disable_business_edit: true }), null, 'already abolished is NO_CHANGE_NEEDED, never blocked');
    assert.equal(blockReason({ status: 3, apply_record: [] }), null);
    for (const argv of [[], ['--id', 'x'], ['--id', `${K1},${K2}`], ['--id', K1, '--from', 'expired'], ['--id', K1, '--max-pages', '2'], ['--id', K1, '--transport', 'http'], ['--id', K1, '--session-file', '/x']]) {
        const p = couponPlatform(freshCoupons());
        const r = await runPromo(['fxg', 'coupon-disable', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.made, 0, argv.join(' '));
    }
});

test('help: stops the coupon and cannot be undone, claimed coupons stay usable, the page function, the page\'s own retry this tool does not do, the blocks, the patient re-read, grade B', () => {
    assert.match(disable.help.split('\n')[0], /^dy fxg coupon-disable — 「作废」 one shop coupon: it stops being handed out, CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)$/);
    const text = disable.help.replace(/\s+/g, ' ');
    for (const word of ['「作废」', '确定作废优惠券吗？ 活动作废后，将停止发放该券，已领取的券可继续使用', 'POST /marketing/coupons/v1/shopcoupons/<id>', '{ action: 1 }', "the page's DISABLE",
        'the page itself retries it on a timeout; this tool does not', 'Coupons buyers have already claimed stay usable', 'nothing is sent to buyers', '优惠券ID search', 'templateIds',
        '「该优惠券已参与平台活动，无法作废」', 'once more after 1.5 s', 'VERIFIED_SUCCESS only when the coupon reads 已作废', 'restorable is false', 'evidence grade B', 'never executed for real',
        '「作废」 does not carry over to the renewal coupon', '「对该券作废、修改、开关自动续期，不会同步到续期券上」', 'latest 10000 coupons', 'lookup.exceed',
        'at most 4 GETs of the 优惠券ID search', 'X-Price-Warning-UUID header']) {
        assert.ok(text.includes(word), word);
    }
});
