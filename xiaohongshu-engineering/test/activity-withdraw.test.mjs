// `activity-withdraw` (撤销报名) against a simulated platform that answers what the page's code says the real one does (and what was read live 2026-10-13 for the sub-activity and for an
// empty registered list). The account has no registered row, so the row shape is the page's: every value here is fictitious. What is asserted: the request the page sends (a DELETE with
// item_id in the query, no body), that nothing is sent unless the page's own rules offer 撤销报名, what is read before and after, every outcome that is not clean, that no name of the
// account is in a result, and that a write never goes over direct HTTP.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    findTarget, judgeWithdraw, readFormConfig, readSubActivity, readTargetRow, withdrawObserved,
} from '../src/ark/activity-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { RISK } from '../src/write-guard.mjs';
import * as cmd from '../src/commands/activity-withdraw.mjs';
import { HttpTransport } from '../src/http.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, session, usage } from './support/http-harness.mjs';
import { END, ITEM, ITEM2, PAST, SECRETS, SKU, SKU2, SUB, platform, row, subActivity } from './support/activity-platform.mjs';

const BASE = '/api/edith/campaign';
const NOW_MS = NOW.getTime();
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const run = async (opts = {}, cfg = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(`${BASE}/`, '').replace(SUB, '<sub>').replace(SKU, '<sku>')}`);
const READS = ['GET sub_activity/<sub>', 'POST search-signup-target'];
const sub = (over) => readSubActivity(subActivity(over), SUB);
const asRow = (over) => readTargetRow(row(over));

// ════════ the pure parts ════════

test('readSubActivity: the type, the end in epoch SECONDS, lock_stock and the form as the real answer has them; a 13-digit end, a missing type or another id is SCHEMA_MISMATCH', () => {
    const s = sub();
    assert.deepEqual([s.id, s.activityType, s.endTime, s.lockStock, s.form.primary, s.form.fields], [SUB, 1, END, false, 'sku_id', ['activityPrice']]);
    assert.equal(sub({ lockStock: true }).lockStock, true);
    assert.throws(() => readSubActivity(subActivity({ end: END * 1000 }), SUB), (e) => mismatch(e) && /epoch SECONDS/.test(e.message));
    assert.throws(() => readSubActivity(subActivity({ end: 0 }), SUB), mismatch);
    assert.throws(() => readSubActivity({ ...subActivity(), activity_type: '1' }, SUB), mismatch);
    assert.throws(() => readSubActivity({ ...subActivity(), lock_stock: 'no' }, SUB), mismatch);
    assert.throws(() => readSubActivity(subActivity({ id: 'other0000000000000000000' }), SUB), (e) => mismatch(e) && /another sub-activity/.test(e.message));
    assert.throws(() => readSubActivity({ ...subActivity(), id: undefined }, SUB), (e) => mismatch(e) && /no id/.test(e.message));
    assert.throws(() => readSubActivity([], SUB), mismatch);
    assert.throws(() => readSubActivity(null, SUB), mismatch);
    // no form_config is a sub-activity without a form (null), not an error; a form_config that is not one is
    assert.equal(readSubActivity({ ...subActivity(), form_config: undefined }, SUB).form, null);
    assert.equal(readSubActivity({ ...subActivity(), form_config: '' }, SUB).form, null);
    assert.throws(() => readFormConfig('not json'), mismatch);
    assert.throws(() => readFormConfig('{"a":1}'), mismatch);
    assert.throws(() => readFormConfig(5), mismatch);
});

test('readTargetRow: the id, the status (one the page knows), pending_cancel, the item id from the info texts; a row of a shape the page does not describe is SCHEMA_MISMATCH', () => {
    const r = asRow();
    assert.deepEqual([r.targetId, r.status, r.pendingCancel, r.itemId, r.activityPrice, r.activityStock, r.sellableStock, r.taxType, r.formValue], [SKU, 3, false, ITEM, 12.5, 10, 40, 0, null]);
    assert.equal(JSON.stringify(r).includes('SECRET'), false, 'names are not carried');
    // the item id from either info text; both naming different items is a changed answer
    assert.equal(asRow({ sku_target_info: JSON.stringify({ stock: 3 }) }).itemId, ITEM, 'from item_target_info');
    assert.equal(asRow({ item_target_info: '' }).itemId, ITEM, 'from sku_target_info');
    assert.equal(asRow({ sku_target_info: '', item_target_info: '' }).itemId, null);
    assert.throws(() => asRow({ item_target_info: JSON.stringify({ item_id: ITEM2 }) }), (e) => mismatch(e) && /different items/.test(e.message));
    // strings for numbers are read, nonsense is not
    assert.equal(asRow({ activity_price: '12.50' }).activityPrice, 12.5);
    assert.throws(() => asRow({ activity_price: 'cheap' }), mismatch);
    assert.throws(() => asRow({ activity_stock: {} }), mismatch);
    for (const bad of [{ target_id: '' }, { target_id: undefined }, { status: 1 }, { status: 10 }, { status: 99 }, { status: '3' }, { status: undefined }, { pending_cancel: 'no' },
        { sku_target_info: '{bad' }, { sku_target_info: '[]' }, { sku_target_info: 5 }, { form_value: '{bad' }, { form_value: '[1]' }]) {
        assert.throws(() => asRow(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readTargetRow(null), mismatch);
    assert.throws(() => readTargetRow('x'), mismatch);
    // an absent pending_cancel is "not stated" (null): the withdrawal rule needs it, other uses do not
    assert.equal(asRow({ pending_cancel: undefined }).pendingCancel, null);
    assert.deepEqual(asRow({ form_value: '{"__a":1}' }).formValue, { __a: 1 });
});

test('findTarget: the row of the id among the raw rows — others are only looked at for their id (a state this tool does not know cannot stop a decision about another row); two rows for one id are refused', () => {
    const rows = [row({ target_id: SKU2, status: 10 }), row({ target_id: SKU, status: 3 })];
    assert.equal(findTarget(rows, SKU).status, 3);
    assert.equal(findTarget(rows, 'nobody000000000000000000'), null);
    assert.throws(() => findTarget([row(), row()], SKU), (e) => mismatch(e) && /2 rows for target/.test(e.message));
    assert.throws(() => findTarget([row({ target_id: SKU, status: 10 })], SKU), mismatch, 'the row asked for must be readable');
    assert.equal(findTarget([{ targetId: SKU, status: 3, pendingCancel: false }], SKU).targetId, SKU, 'the page\'s own spelling of a key is read too');
});

test('judgeWithdraw: the page\'s rule — status 2 / 3 / 5 / 8 (and 12 / 13 / 15 / 17 for type 31), the sub-activity not ended, nothing pending, not a 星光赞助奖品 that is 活动中', () => {
    const j = (over = {}, subOver = {}) => judgeWithdraw({ sub: sub(subOver), row: asRow(over), itemId: ITEM, nowMs: NOW_MS });
    for (const status of [2, 3, 5, 8]) assert.deepEqual([status, j({ status }).ready], [status, true]);
    assert.equal(j({ status: 3 }).approved, true);
    assert.equal(j({ status: 2 }).approved, false);
    for (const status of [4, 9, 12, 13, 14, 15, 16, 17]) assert.match(j({ status }).conflict, new RegExp(`this registration is ${status} `), `status ${status}`);
    for (const status of [12, 13, 15, 17]) assert.equal(j({ status }, { type: 31 }).ready, true, `type 31 status ${status}`);
    for (const status of [4, 9, 14, 16]) assert.match(j({ status }, { type: 31 }).conflict, /type 31/);
    // already withdrawn / under review is the requested state
    assert.match(j({ status: 6 }).why, /already 6 撤销报名/);
    assert.match(j({ status: 7 }).why, /under review/);
    assert.match(j({ status: 3, pending_cancel: true }).why, /under review/);
    // pending_cancel not stated: the rule cannot be applied to a row the page would offer the link for
    assert.throws(() => j({ pending_cancel: undefined }), (e) => mismatch(e) && /pending_cancel is not stated/.test(e.message));
    // …but it is not asked about a row that is refused for its status anyway
    assert.match(j({ status: 4, pending_cancel: undefined }).conflict, /this registration is 4 /);
    // the star-light prize: not offered once 活动中, offered before
    assert.match(j({ status: 3 }, { type: 29 }).conflict, /星光直播间赞助奖品/);
    assert.equal(j({ status: 2 }, { type: 29 }).ready, true);
    // the end: the second it ends is already "ended"
    assert.equal(judgeWithdraw({ sub: sub({ end: Math.floor(NOW_MS / 1000) + 1 }), row: asRow(), itemId: ITEM, nowMs: NOW_MS }).ready, true);
    assert.match(judgeWithdraw({ sub: sub({ end: Math.floor(NOW_MS / 1000) }), row: asRow(), itemId: ITEM, nowMs: NOW_MS }).conflict, /has ended/);
    assert.match(j({}, { end: PAST }).conflict, /has ended/);
    // the item: named by the row; the command line's must be the same
    assert.match(judgeWithdraw({ sub: sub(), row: asRow(), itemId: ITEM2, nowMs: NOW_MS }).conflict, /is not the item of this registration/);
    assert.throws(() => judgeWithdraw({ sub: sub(), row: asRow({ sku_target_info: '', item_target_info: '' }), itemId: ITEM, nowMs: NOW_MS }), (e) => mismatch(e) && /states an item id/.test(e.message));
});

test('withdrawObserved: 6, 7, a pending flag or a row gone from the list are the withdrawn state; the old status is not', () => {
    assert.deepEqual(withdrawObserved(asRow({ status: 6 })), { withdrawn: true });
    assert.deepEqual(withdrawObserved(asRow({ status: 7 })), { withdrawn: true });
    assert.deepEqual(withdrawObserved(asRow({ status: 3, pending_cancel: true })), { withdrawn: true });
    assert.deepEqual(withdrawObserved(null), { withdrawn: true });
    for (const status of [2, 3, 5, 8]) assert.deepEqual(withdrawObserved(asRow({ status })), { withdrawn: false }, `status ${status}`);
});

// ════════ the write guard ════════

test('the registered write: buyer-visible, no undo (registering again is another write), a DELETE with item_id and no body; the guard holds the ids of the path and the query', () => {
    const e = writeEntry('activity.registration.withdraw');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.noBody, e.query, e.live], ['DELETE', '/api/edith/campaign/sub_activity/*/target/*', RISK.BUYER_VISIBLE, null, true, ['item_id'], null]);
    const url = (path, search = `?item_id=${ITEM}`) => `https://ark.xiaohongshu.com${path}${search}`;
    const good = { method: 'DELETE', url: url(`${BASE}/sub_activity/${SUB}/target/${SKU}`), headers: [] };
    assert.equal(assertWriteRequest(good, 'activity.registration.withdraw').id, 'activity.registration.withdraw');
    for (const [bad, why] of [
        [{ ...good, method: 'POST' }, 'the wrong method'], [{ ...good, method: 'PUT' }, 'a PUT'], [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target/${SKU}`, '') }, 'no item_id'],
        [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target/${SKU}`, `?item_id=${ITEM}&force=1`) }, 'a query key the page does not send'],
        [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target/${SKU}`, `?item_id=${ITEM}&item_id=${ITEM2}`) }, 'item_id twice'],
        [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target/${SKU}`, '?item_id=x') }, 'an item id too short'],
        [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target/${SKU}`, '?item_id=a%2Fb%3Fc') }, 'an item id that carries a path'],
        [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target/ab`) }, 'a target id too short'],
        [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target/${SKU}/extra`) }, 'a longer path'],
        [{ ...good, body: '{"force":true}' }, 'a body'], [{ ...good, body: '{}' }, 'an empty body'],
        [{ ...good, url: 'https://evil.example/api/edith/campaign/sub_activity/x/target/y?item_id=z' }, 'another origin'],
        [{ ...good, url: url(`${BASE}/sub_activity/${SUB}/target`) }, 'the list path of the same prefix'],
    ]) assert.throws(() => assertWriteRequest(bad, 'activity.registration.withdraw'), refused, why);
});

// ════════ the command ════════

test('preview: the exact DELETE — item_id in the query, no body — and nothing read, nothing sent; the request passes the registry', async () => {
    const { r, it, h, out } = await run();
    assert.deepEqual([h.seen.length, out.exitCode, r.executed, r.summary.overall, it.outcome], [0, 0, false, 'PREVIEW_ONLY', 'PREVIEW']);
    assert.deepEqual(it.request, { method: 'DELETE', url: `https://ark.xiaohongshu.com${BASE}/sub_activity/${SUB}/target/${SKU}?item_id=${ITEM}` });
    assert.equal('body' in it.request, false);
    assert.deepEqual([r.write.id, r.write.risk, r.write.undo, r.write.validatedLive], ['activity.registration.withdraw', 'buyer-visible', null, false]);
    assert.match(r.note, /nothing was read or sent/);
    assert.match(r.note, /cannot be undone here/);
    assert.equal(assertWriteRequest({ method: it.request.method, url: it.request.url, headers: [] }, r.write.id).id, r.write.id);
});

test('execute (a 活动中 registration): the sub-activity and the row are read, ONE DELETE, the row read again → 撤销审核中 (7) is VERIFIED_SUCCESS; no undo', async () => {
    const { r, it, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), [...READS, 'DELETE sub_activity/<sub>/target/<sku>', 'POST search-signup-target']);
    assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, st.writes.length], ['VERIFIED_SUCCESS', 0, 'VERIFIED', 1]);
    assert.deepEqual(h.seen[2].query, { item_id: ITEM });
    assert.equal(h.seen[2].rawBody, null, 'a DELETE with no body');
    assert.deepEqual(it.readBack.matched, ['withdrawn']);
    assert.deepEqual(it.state.registration.status, { before: 3, after: 7 });
    assert.match(it.state.registration.note, /files a withdrawal for review/);
    assert.deepEqual(it.readBack.info.status, { status: 7, name: '撤销审核中', pendingCancel: false });
    assert.equal('undo' in it, false);
    assert.equal('recheck' in it, false);
    // the list is searched the page's way: the target id as keyword, the SKU keyword type, the page's key order
    const body = JSON.parse(h.seen[1].rawBody);
    assert.deepEqual(Object.keys(body), ['sub_activity_id', 'page', 'per_page', 'target_status_list', 'keyword', 'keyword_type']);
    assert.deepEqual([body.sub_activity_id, body.keyword, body.keyword_type, body.target_status_list], [SUB, SKU, 'sku', []]);
    assert.equal(h.notes.some((n) => /\[WRITE\]/.test(n)), true);
});

test('execute (a 待审核 registration → 撤销报名 6; one that is gone from the list is withdrawn too; an item-level enrolment is searched by item)', async () => {
    const waiting = await run({ execute: true }, { rows: [row({ status: 2 })] });
    assert.deepEqual([waiting.it.outcome, waiting.it.state.registration.status], ['VERIFIED_SUCCESS', { before: 2, after: 6 }]);
    const gone = await run({ execute: true }, { rows: [row({ status: 2 })], withdraw: 'gone' });
    assert.deepEqual([gone.it.outcome, gone.it.readBack.info.rowInList, gone.it.state.registration.status.after], ['VERIFIED_SUCCESS', false, null]);
    const itemLevel = await run({ 'target-id': ITEM, execute: true }, { sub: subActivity({ type: 37, primary: 'item_id', fields: [] }), rows: [row({ target_id: ITEM, status: 3 })] });
    assert.deepEqual([itemLevel.it.outcome, JSON.parse(itemLevel.h.seen[1].rawBody).keyword_type], ['VERIFIED_SUCCESS', 'item']);
});

test('nothing is sent unless the page offers 撤销报名: a status it gives none for, an ended sub-activity, a 星光赞助奖品 activity, another item, a row that is not there → STATE_CONFLICT, no DELETE', async () => {
    const cases = [
        [{ rows: [row({ status: 4 })] }, /this registration is 4 审核驳回/, 'rejected'],
        [{ rows: [row({ status: 9 })] }, /this registration is 9 已清退/, 'removed'],
        [{ sub: subActivity({ end: PAST }) }, /has ended/, 'ended'],
        [{ sub: subActivity({ type: 29 }) }, /星光直播间赞助奖品/, 'star-light prize'],
        [{ rows: [] }, /no registered row has target_id .* 0 row\(s\)/, 'no rows'],
        [{ rows: [row({ target_id: SKU2 })] }, /no registered row has target_id/, 'another target'],
        [{ sub: subActivity({ primary: 'seller_id', fields: [] }) }, /keyed by seller_id/, 'a seller-level enrolment'],
        [{ sub: subActivity({ form: '' }) }, /keyed by no form_config/, 'no form'],
    ];
    for (const [cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method !== 'DELETE'), true, why);
    }
    const item = await run({ 'item-id': ITEM2, execute: true });
    assert.equal(item.it.outcome, 'STATE_CONFLICT');
    assert.match(item.it.detail, /--item-id .* is not the item of this registration/);
    assert.equal(item.st.writes.length, 0);
    // the end of the sub-activity is checked against the command's clock
    const clock = harness(platform({ sub: subActivity({ end: Math.floor(NOW_MS / 1000) - 1 }) }).handler);
    const ended = await cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, execute: true }, clock.ctx);
    assert.equal(ended.result.items[0].outcome, 'STATE_CONFLICT');
});

test('a withdrawal that is already the state (撤销报名, 撤销审核中, a pending flag) → NO_CHANGE_NEEDED, nothing is sent', async () => {
    for (const over of [{ status: 6 }, { status: 7 }, { status: 3, pending_cancel: true }]) {
        const { it, st, out, r } = await run({ execute: true }, { rows: [row(over)] });
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, 'NO_CHANGE'], JSON.stringify(over));
        assert.match(it.detail, /already at the requested value; nothing was sent/);
    }
});

test('what cannot be read is refused before sending (FAILED, not sent), not guessed: no pending_cancel, no item id in the row, a row of an unknown status, an end in milliseconds', async () => {
    const cases = [
        [{ rows: [row({ pending_cancel: undefined })] }, /pending_cancel is not stated/],
        [{ rows: [row({ sku_target_info: '', item_target_info: '' })] }, /states an item id/],
        [{ rows: [row({ status: 10 })] }, /status 10 is not one the page knows/],
        [{ sub: subActivity({ end: END * 1000 }) }, /epoch SECONDS/],
        [{ rows: [row({ sku_target_info: '{oops' })] }, /sku_target_info is not JSON/],
        [{ rows: [row(), row()] }, /2 rows for target/],
    ];
    for (const [cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], JSON.stringify(Object.keys(cfg)));
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
});

test('the list is searched until the row is found or the list is exhausted: a platform that ignores the keyword is paged; a list longer than the cap says it was not found in the part read', async () => {
    const many = Array.from({ length: 130 }, (_, i) => row({ target_id: `6bb0000000000000000${String(i).padStart(5, '0')}`, status: 2, itemId: ITEM }));
    // the platform ignores the keyword: the row is on the third page of 50
    const paged = await run({ execute: true }, { rows: [...many.slice(0, 120), row()], keywordApplied: false });
    assert.equal(paged.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(paged.h.seen.slice(1, 4).map((s) => JSON.parse(s.rawBody).page), [1, 2, 3]);
    // not there at all: the whole list was read
    const none = await run({ execute: true }, { rows: many, keywordApplied: false });
    assert.match(none.it.detail, /the sub-activity's registered list was read: 130 row\(s\)/);
    assert.equal(none.h.seen.filter((s) => s.pathname.endsWith('search-signup-target')).length, 3);
    // a list longer than the cap: not found in the part read, said so
    const huge = await run({ execute: true }, { rows: Array.from({ length: 800 }, (_, i) => row({ target_id: `6bb1000000000000000${String(i).padStart(5, '0')}`, status: 2 })), keywordApplied: false });
    assert.match(huge.it.detail, /was not found in the first 500 of 800 registered rows/);
    assert.equal(huge.st.writes.length, 0);
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the row as it is, the reads repeated without re-sending, and the recheck command', async () => {
    const { it, st, h, out } = await run({ execute: true }, { withdraw: 'none' });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.equal(h.seen.filter((s) => s.method === 'DELETE').length, 1);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.readBack.reads, 4);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'withdrawn', requested: true, observed: false }]);
    assert.match(it.detail, /read back differently: withdrawn/);
    assert.match(it.recheck, /^xhs activity-signup --sub-activity-id 6bb000000000000000000a01 --view registered .*read before sending anything again/);
    assert.equal('undo' in it, false);
});

test('a list that lags the write (the old rows for a few reads) is read again with a wait; the DELETE is sent once', async () => {
    const { it, st, h } = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([it.outcome, st.writes.length, it.readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
});

test('the platform says no (HTTP 200, code -1, success false) → FAILED with its words, not read back; an answer that names a failure in data is read back all the same', async () => {
    const no = await run({ execute: true }, { answer: { code: -1, success: false, msg: '当前状态不可撤销' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, no.st.writes.length, no.h.seen.length], ['FAILED', 1, 1, 3]);
    assert.match(no.it.detail, /the platform said no: 当前状态不可撤销/);
    // an ok answer with a failure row: the row moved anyway → the requested state was read; it did not → FAILED with the read-back
    const moved = await run({ execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(moved.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(moved.it.detail, /failure rows do not mean nothing changed/);
    const stayed = await run({ execute: true }, { withdraw: 'none', data: { success: false, message: '已提交过' } });
    assert.equal(stayed.it.outcome, 'FAILED');
    assert.match(stayed.it.detail, /refused the object: 已提交过; the read-back shows the requested state was not reached/);
    assert.equal(stayed.st.writes.length, 1);
});

test('a read-back that fails after the send is ACCEPTED_UNVERIFIED (the write may have gone), never a failure', async () => {
    const down = await run({ execute: true }, { listFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length, down.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
    assert.match(down.it.recheck, /xhs activity-signup/);
});

test('a login that ended at the send stops the run (exit 77), and no second request goes out; a plain business "no" in the same code is just FAILED', async () => {
    const p = platform();
    const seen = [];
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(`${r.method} ${u.pathname}`);
                if (r.method === 'DELETE') return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.length, 3);
    assert.equal(seen.filter((s) => s.startsWith('DELETE')).length, 1);
});

test('no name of the account is in a result — not in a preview, a conflict, a read-current or after a send', async () => {
    const runs = [
        await run(),
        await run({ execute: true }),
        await run({ execute: true }, { rows: [row({ status: 4 })] }),
        await run({ 'read-current': true }),
        await run({ execute: true }, { withdraw: 'none' }),
        await run({ execute: true }, { rows: [row({ status: 2 })] }),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of SECRETS) assert.equal(text.includes(v), false, v);
    }
});

test('--read-current reads the sub-activity and the row (read only) and shows what --execute would do; nothing is sent; not with --execute; not over HTTP', async () => {
    const { r, h, st, it } = await run({ 'read-current': true });
    assert.deepEqual(seq(h), READS);
    assert.equal(st.writes.length, 0);
    assert.equal(r.executed, false);
    assert.deepEqual(r.current.subActivity, { type: 1, endsAt: '2026-11-11 23:59:59', lockStock: false });
    assert.deepEqual(r.current.registration, { status: 3, statusName: '活动中', pendingCancel: false, itemId: ITEM });
    assert.deepEqual(r.executeWould, { outcome: 'SEND', approved: true });
    assert.equal(it.outcome, 'PREVIEW');
    assert.match(r.note, /read \(read only\); nothing was sent/);
    const conflict = await run({ 'read-current': true }, { rows: [row({ status: 4 })] });
    assert.equal(conflict.r.executeWould.outcome, 'STATE_CONFLICT');
    const same = await run({ 'read-current': true }, { rows: [row({ status: 6 })] });
    assert.equal(same.r.executeWould.outcome, 'NO_CHANGE_NEEDED');
    const hh = harness(() => { throw new Error('nothing should be read'); });
    await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, 'read-current': true, execute: true }, hh.ctx), usage);
    await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, 'read-current': true, transport: 'http' }, hh.ctx), usage);
    assert.equal(hh.seen.length, 0);
});

test('every request of the command is made as activityark, the application of the page', async () => {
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
    await cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, execute: true }, h.ctx);
    assert.equal(apps.length, 4);
    assert.deepEqual([...new Set(apps)], ['activityark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ 'sub-activity-id': '' }, { 'sub-activity-id': 'a b' }, { 'sub-activity-id': 'x' }, { 'target-id': undefined }, { 'target-id': 'ab' }, { 'target-id': `${SKU}/../x` },
        { 'item-id': undefined }, { 'item-id': '' }, { 'item-id': 'a?b=1c3456' }, { 'sub-activity-id': 'x'.repeat(65) }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, site: '' }, noSite.ctx), usage);
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        h.ctx.env = via.env;
        await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, 'item-id': ITEM, execute: true, ...via.opts }, h.ctx), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        const base = ['activity-withdraw', '--sub-activity-id', SUB, '--target-id', SKU, '--item-id', ITEM];
        for (const argv of [['activity-withdraw'], ['activity-withdraw', '--sub-activity-id', SUB], ['activity-withdraw', '--sub-activity-id', SUB, '--target-id', SKU], [...base, '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(base, { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.method, 'DELETE');
        assert.equal(chrome.count(), 0);
        const http = await cli([...base, '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  activity-withdraw /);
        assert.match((await cli(['activity-withdraw', '--help'], {})).stdout, /NO UNDO here/);
    } finally { await chrome.close(); }
});

test('a platform answer that asks to continue (a confirm / dialog code) is the platform\'s "no": FAILED with its words and code, ONE request, never re-sent with a flag', async () => {
    for (const [code, msg] of [[402, '该规格已有未完成的活动订单，是否继续撤销？'], [403, '无权限'], [-22, 'reject_dialog']]) {
        const { it, st, h, out } = await run({ execute: true }, { answer: { code, success: false, msg } });
        assert.deepEqual([it.outcome, it.answer.code, st.writes.length, out.exitCode], ['FAILED', code, 1, 1], String(code));
        assert.match(it.detail, /the platform said no: /);
        assert.equal(h.seen.filter((s) => s.method === 'DELETE').length, 1, 'no second request, with or without a flag');
        assert.equal('recheck' in it, false);
    }
});

test('the registered list is read to its end by its own total: a page that is full and reaches the total is the end (no further request); short pages of a capped platform are not the end; an empty page ends it; no total is a changed answer', async () => {
    const rowsOf = (n, prefix) => Array.from({ length: n }, (_, i) => row({ target_id: `${prefix}${String(i).padStart(5, '0')}`, status: 2 }));
    const searches = (h) => h.seen.filter((s) => s.pathname.endsWith('search-signup-target')).length;
    // exactly one full page (50 of 50) that does not hold the row: ONE request, the whole list was read
    const full = await run({ execute: true }, { rows: rowsOf(50, '6bb2000000000000000'), keywordApplied: false });
    assert.equal(searches(full.h), 1);
    assert.match(full.it.detail, /the sub-activity's registered list was read: 50 row\(s\)/);
    // a platform that answers 1 row a page whatever per_page says: the row on the 3rd page is still found
    const capped = await run({ execute: true }, { rows: [...rowsOf(2, '6bb3000000000000000'), row()], keywordApplied: false, pageCap: 1 });
    assert.deepEqual([capped.it.outcome, searches(capped.h)], ['VERIFIED_SUCCESS', 6], 'three pages before the send, three after');
    // a total that promises rows the platform never returns: the empty page ends the read, said as read in full
    const lie = await run({ execute: true }, { rows: rowsOf(3, '6bb4000000000000000'), keywordApplied: false, lie: true });
    assert.equal(searches(lie.h), 2);
    assert.match(lie.it.detail, /registered list was read: 3 row\(s\)/);
    // no total at all
    const noTotal = await run({ execute: true }, { noTotal: true });
    assert.deepEqual([noTotal.it.outcome, noTotal.it.notSent, noTotal.st.writes.length], ['FAILED', true, 0]);
    assert.match(noTotal.it.detail, /reports no usable total/);
});
