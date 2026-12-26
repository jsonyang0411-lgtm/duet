// `activity-carry` (一键延期) against a simulated platform. The page offers it only for the two sub-activities written into its hook and only while POST is_enrolled says false; the real
// platform answered that read with HTTP 500 «pls set activity or subActivity id» on 2026-10-13 (the simulation has that case too). What is asserted: the request the page sends, that
// nothing is sent unless is_enrolled says false, that an unreadable is_enrolled stops the run, the read-back, every outcome that is not clean, and that a write never goes over HTTP.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CARRY_ORIGINS, carryBody, carryObserved, carryRequested, checkCarryOrigin, isEnrolledBody, judgeCarry, readIsEnrolled,
} from '../src/ark/activity-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import * as cmd from '../src/commands/activity-carry.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, usage } from './support/http-harness.mjs';
import { SUB, platform } from './support/activity-platform.mjs';

const ORIGIN = '66f3f8ca318b980001bc6ba2';
const ORIGIN2 = '66f3f89ae74f1b000109ee6d';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const run = async (opts = {}, cfg = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'sub-activity-id': ORIGIN, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);

test('checkCarryOrigin: only the two sub-activities the page\'s hook names; anything else is a usage error that says so', () => {
    assert.deepEqual([checkCarryOrigin(ORIGIN), checkCarryOrigin(` ${ORIGIN2} `)], [ORIGIN, ORIGIN2]);
    assert.deepEqual(Object.values(CARRY_ORIGINS), ['单品直降', '跨店满减']);
    for (const bad of [SUB, '', 'x', `${ORIGIN}/x`, undefined]) assert.throws(() => checkCarryOrigin(bad), usage, String(bad));
    assert.throws(() => checkCarryOrigin(SUB), (e) => usage(e) && /not one the page offers 一键延期 for/.test(e.message));
});

test('the bodies: is_enrolled {sub_activity_id}, carry {origin_sub_activity_id} — the page\'s camelCase in snake_case; isEnrolled must be a boolean', () => {
    assert.deepEqual(isEnrolledBody(ORIGIN), { sub_activity_id: ORIGIN });
    assert.deepEqual(carryBody(ORIGIN2), { origin_sub_activity_id: ORIGIN2 });
    assert.throws(() => carryBody('x'), usage);
    assert.equal(readIsEnrolled({ is_enrolled: true }), true);
    assert.equal(readIsEnrolled({ isEnrolled: false }), false, 'the page\'s own spelling');
    for (const bad of [null, [], {}, { is_enrolled: 'yes' }, { is_enrolled: 1 }, { is_enrolled: null }]) assert.throws(() => readIsEnrolled(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(judgeCarry({ isEnrolled: true }).atDesired, true);
    assert.deepEqual(judgeCarry({ isEnrolled: false }), { ready: true });
    assert.deepEqual([carryRequested(), carryObserved(true)], [{ isEnrolled: true }, { isEnrolled: true }]);
});

test('the registered write: buyer-visible, undone by withdrawing the carried registrations; the guard accepts the two ids and a body of exactly origin_sub_activity_id', () => {
    const e = writeEntry('activity.item.carry');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.keys, e.live], ['POST', '/api/edith/campaign/item/carry', RISK.BUYER_VISIBLE, 'activity.registration.withdraw', ['origin_sub_activity_id'], null]);
    const req = (body) => ({ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/campaign/item/carry', body: JSON.stringify(body), headers: [] });
    for (const id of [ORIGIN, ORIGIN2]) assert.equal(assertWriteRequest(req({ origin_sub_activity_id: id }), 'activity.item.carry').id, 'activity.item.carry');
    for (const [bad, why] of [
        [{ origin_sub_activity_id: SUB }, 'a sub-activity the page does not offer'], [{ origin_sub_activity_id: 'x' }, 'a short id'], [{}, 'no id'], [{ origin_sub_activity_id: 5 }, 'a number'],
        [{ origin_sub_activity_id: ORIGIN, sub_activity_id: ORIGIN }, 'a second key'], [{ origin_sub_activity_id: ORIGIN, force: true }, 'a continue flag'], [{ originSubActivityId: ORIGIN }, 'the page\'s camelCase (the wire is snake_case)'],
    ]) assert.throws(() => assertWriteRequest(req(bad), 'activity.item.carry'), refused, why);
});

test('preview: the exact carry request, nothing read or sent', async () => {
    const { r, it, h, out } = await run();
    assert.deepEqual([h.seen.length, out.exitCode, it.outcome, r.summary.overall, r.offeredFor], [0, 0, 'PREVIEW', 'PREVIEW_ONLY', '单品直降']);
    assert.deepEqual(it.request, { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/campaign/item/carry', headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body: { origin_sub_activity_id: ORIGIN } });
    assert.deepEqual([r.write.id, r.write.risk], ['activity.item.carry', 'buyer-visible']);
    assert.match(it.undo, /xhs activity-withdraw/);
    assert.equal(assertWriteRequest({ method: 'POST', url: it.request.url, body: JSON.stringify(it.request.body), headers: [] }, r.write.id).id, r.write.id);
});

test('execute (is_enrolled false): is_enrolled with the page\'s body, ONE carry, is_enrolled again → true; the carried registrations cannot be read back, so ACCEPTED_UNVERIFIED at best', async () => {
    const { it, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), ['POST is_enrolled', 'POST campaign/item/carry', 'POST is_enrolled']);
    assert.deepEqual(h.seen[0].body, { sub_activity_id: ORIGIN });
    assert.deepEqual(h.seen[1].body, { origin_sub_activity_id: ORIGIN });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(it.readBack.matched, ['isEnrolled']);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['carriedRegistrations']);
    assert.deepEqual(it.state.isEnrolled, { before: false, after: true });
    assert.match(it.detail, /sent but not verifiable: carriedRegistrations/);
    assert.match(it.recheck, /a second carry could clone twice/);
    assert.match(it.undo, /xhs activity-withdraw/);
});

test('is_enrolled true → NO_CHANGE_NEEDED, nothing sent; an is_enrolled the platform cannot answer (the real one, 2026-10-13) stops the run: FAILED, not sent, with its words', async () => {
    const yes = await run({ execute: true }, { isEnrolled: true });
    assert.deepEqual([yes.it.outcome, yes.st.writes.length, yes.out.exitCode, yes.r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, 'NO_CHANGE']);
    assert.match(yes.it.detail, /already at the requested value; nothing was sent/);
    const broken = await run({ execute: true }, { isEnrolled: 'error' });
    assert.deepEqual([broken.it.outcome, broken.it.notSent, broken.st.writes.length, broken.out.exitCode], ['FAILED', true, 0, 1]);
    assert.match(broken.it.detail, /^not sent: the current state could not be read \(.*pls set activity or subActivity id/);
    assert.deepEqual(seq(broken.h), ['POST is_enrolled']);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with is_enrolled as it is, the read repeated without re-sending; a lagging read is repeated; a failing re-read is not a failure', async () => {
    const none = await run({ execute: true }, { carry: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.h.sleeps, none.it.readBack.reads], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000, 2000], 4]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'isEnrolled', requested: true, observed: false }]);
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.readBack.reads, lag.st.writes.length, lag.it.readBack.matched], [3, 1, ['isEnrolled']]);
    const down = await run({ execute: true }, { listFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
});

test('the platform says no (code -1) → FAILED with its words; a failure row in an ok answer is read back all the same', async () => {
    const no = await run({ execute: true }, { answer: { code: -1, success: false, msg: '延期失败' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.it.detail, /the platform said no: 延期失败/);
    const stayed = await run({ execute: true }, { carry: 'none', data: { success: false, message: '没有可延期的报名' } });
    assert.equal(stayed.it.outcome, 'FAILED');
    assert.match(stayed.it.detail, /refused the object: 没有可延期的报名/);
    // the flag flipped although a failure row came back: the carried registrations cannot be read back, so the run cannot call it a success — it is reported as the platform's refusal
    const moved = await run({ execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(moved.it.outcome, 'FAILED');
    assert.match(moved.it.detail, /refused the object: 处理中/);
    assert.deepEqual(moved.it.readBack.matched, ['isEnrolled']);
});

test('--read-current: is_enrolled is read (read only) and what --execute would do is shown; an unreadable one is shown too, not thrown; not with --execute; not over HTTP', async () => {
    const f = await run({ 'read-current': true });
    assert.deepEqual([seq(f.h), f.r.current, f.r.executeWould, f.st.writes.length], [['POST is_enrolled'], { isEnrolled: false }, { outcome: 'SEND' }, 0]);
    const t = await run({ 'read-current': true }, { isEnrolled: true });
    assert.equal(t.r.executeWould.outcome, 'NO_CHANGE_NEEDED');
    const e = await run({ 'read-current': true }, { isEnrolled: 'error' });
    assert.equal(e.r.current.isEnrolled, null);
    assert.equal(e.r.executeWould.outcome, 'FAILED');
    assert.match(e.r.current.unreadable, /pls set activity or subActivity id/);
    assert.equal(e.st.writes.length, 0);
    const hh = harness(() => { throw new Error('nothing should be read'); });
    await assert.rejects(() => cmd.run({ 'sub-activity-id': ORIGIN, 'read-current': true, execute: true }, hh.ctx), usage);
    await assert.rejects(() => cmd.run({ 'sub-activity-id': ORIGIN, 'read-current': true, transport: 'http' }, hh.ctx), usage);
    assert.equal(hh.seen.length, 0);
});

test('usage is checked before anything is read or sent; every request is made as activityark; a write never goes over direct HTTP', async () => {
    for (const o of [{ 'sub-activity-id': '' }, { 'sub-activity-id': undefined }, { 'sub-activity-id': SUB }, { 'sub-activity-id': 'a b' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        h.ctx.env = via.env;
        await assert.rejects(() => cmd.run({ 'sub-activity-id': ORIGIN, execute: true, ...via.opts }, h.ctx), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'sub-activity-id': ORIGIN, execute: true }, h.ctx);
    assert.deepEqual([apps.length, [...new Set(apps)]], [3, ['activityark']]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['activity-carry'], ['activity-carry', '--sub-activity-id', SUB], ['activity-carry', '--sub-activity-id', ORIGIN, '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['activity-carry', '--sub-activity-id', ORIGIN], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { origin_sub_activity_id: ORIGIN });
        assert.equal(chrome.count(), 0);
        const http = await cli(['activity-carry', '--sub-activity-id', ORIGIN, '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  activity-carry /);
        assert.match((await cli(['activity-carry', '--help'], {})).stdout, /BUYER-VISIBLE/);
    } finally { await chrome.close(); }
});

test('a platform answer that asks to continue (a confirm / dialog code) is the platform\'s "no": FAILED with its words and code, ONE carry request, never re-sent with a flag', async () => {
    for (const [code, msg] of [[402, '存在不可延期的报名，是否继续？'], [403, '无权限'], [-22, 'reject_dialog']]) {
        const { it, st, out } = await run({ execute: true }, { answer: { code, success: false, msg } });
        assert.deepEqual([it.outcome, it.answer.code, st.writes.length, out.exitCode], ['FAILED', code, 1, 1], String(code));
        assert.match(it.detail, /the platform said no: /);
    }
});

test('--read-current: a login that ended is a stop (thrown, exit 77), not an "unreadable" line in the preview; an empty --site is an unknown site', async () => {
    const h = harness(() => { throw new Error('unused'); });
    const ctx = { ...h.ctx, transportFactory: () => ({ request: async () => ({ sent: true, status: 401, responseURL: 'https://ark.xiaohongshu.com/api/edith/is_enrolled', text: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }), contentType: 'application/json' }), close() {} }) };
    await assert.rejects(() => cmd.run({ 'sub-activity-id': ORIGIN, 'read-current': true }, ctx), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
    await assert.rejects(() => cmd.run({ 'sub-activity-id': ORIGIN, site: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});
