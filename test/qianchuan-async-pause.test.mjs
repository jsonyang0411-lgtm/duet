import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as asyncPlanPause from '../src/commands/qianchuan/async-plan-pause.mjs';
import { targetsOf } from '../src/commands/qianchuan/async-plan-pause.mjs';
import {
    AAVID, DETAIL_PATH, GFVERSION, ID, OFF, OPT_PATH, OTHER_SHOP, SHOP, SYNC_OP_PATH, TASK_ID, assertSignedPost, fresh, idsOf, item, makeGo, noSecrets, pageFactory, plan, plans, platform, runCommand, writesOf, WRITE_PATHS,
} from './qianchuan-async-platform.mjs';
import { assertWriteMatrixExtras } from './qianchuan-report-matrix.mjs';
import { assertClosesItself } from './qianchuan-report-direct.mjs';

// `qianchuan async-plan-pause`: pause MORE THAN TEN plans as one asynchronous task (QC-18), against a fake platform behind the REAL page transport. The request is the plan table's
// batch bar's asynchronous branch, built from the page's own code (grade B; spelled out literally below); the platform answers ONE task for the batch and the verdict of each plan
// is the plan's own state read back. The matrix of test/write-reference.test.mjs applies. Every id, name and number is made up.

const go = makeGo(asyncPlanPause, 'async-plan-pause');
const TWELVE = idsOf(12).join(',');
const ARGS = ['--id', TWELVE];
const detailReads = (r) => r.seen.filter((s) => s === `GET ${DETAIL_PATH}`).length;

test('a preview reads every plan and writes nothing: exit 0, the request the page\'s batch bar would send, the switch each plan has and would get, and what a pause does to other plans', async () => {
    const state = fresh();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.seen.length, 12);
    assert.equal(detailReads(r), 12, 'one detail read per plan, nothing else');
    assert.equal(state.bodies.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.request, {
        method: 'POST', path: OPT_PATH, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { forceAsync: true, adsData: idsOf(12).map((adId) => ({ adId, isPause: true })) },
    });
    assert.deepEqual([item(r, ID(1)).currentValue, item(r, ID(1)).desiredValue, item(r, ID(1)).outcome], ['on', 'off', 'PREVIEW']);
    assert.equal(res.items.length, 12);
    assert.equal(res.endpoint, OPT_PATH);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.match(res.evidence.answer, /grade C/);
    assert.match(res.platformEffects.join(' '), /小店随心推订单终止后不可恢复/);
    assert.equal(res.task, undefined, 'nothing was submitted: no task');
    noSecrets(r);
});

test('a real pause: identity first, every plan read, the ONE signed POST exactly as the batch bar builds it, every plan read back — VERIFIED_SUCCESS, with the task and how to poll it', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.seen[0], 'GET /ad/api/v1/account/user/info');
    assert.equal(r.seen.filter((s) => s === `POST ${OPT_PATH}`).length, 1);
    assert.equal(detailReads(r), 24, 'twelve reads before the write, twelve after');
    assert.equal(r.seen.indexOf(`POST ${OPT_PATH}`), 13, 'the write comes after the identity read and the twelve state reads');
    const [sent] = writesOf(r);
    assert.equal(sent.method, 'POST');
    assert.equal(sent.path, OPT_PATH);
    assert.deepEqual(sent.query, { aavid: AAVID, gfversion: GFVERSION }, 'the plan table\'s request layer carries the account in the query only');
    assert.deepEqual(JSON.parse(sent.body), { forceAsync: true, adsData: idsOf(12).map((adId) => ({ adId, isPause: true })) });
    assert.deepEqual(Object.keys(JSON.parse(sent.body)), ['forceAsync', 'adsData']);
    assert.equal(Object.hasOwn(JSON.parse(sent.body), 'aavid'), false);
    assertSignedPost(sent);
    assert.equal(state.syncBodies.length, 0, 'the synchronous endpoint is never used');
    assert.equal(state.bodies.length, 1);
    assert.ok(Object.values(state.plans).every((p) => p.adOptType === OFF.adOptType));
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.ok(res.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.observedValue === 'off'));
    assert.deepEqual(res.task, {
        taskId: TASK_ID, poll: `qianchuan async-task-status --id ${TASK_ID}`,
        note: 'the task runs on the platform: the plans\' own state (qianchuan campaign-detail --id <plan id>, or the command\'s preview) is what says which of them changed; the task\'s counters only count',
    });
    assert.equal(res.restore.length, 12);
    assert.deepEqual(res.restore[0], { targetId: ID(1), to: 'on', from: 'off' });
    assert.match(res.notes.join(' '), /the way back from this pause is a start/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    noSecrets(r);
});

test('the task is not done when the plans are read back: ACCEPTED_UNVERIFIED (the plans still read on), exit 1, with the task to poll; a task that skipped one plan leaves that plan unverified and the rest verified', async () => {
    const deferred = fresh('deferred');
    const r = await go([...ARGS, '--execute'], deferred);
    assert.equal(r.code, 1);
    assert.ok(r.json().items.every((it) => it.outcome === 'ACCEPTED_UNVERIFIED'));
    assert.match(item(r, ID(1)).detail, /a later read still shows the previous value/);
    assert.equal(r.json().task.taskId, TASK_ID);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.seen.filter((s) => s === `POST ${OPT_PATH}`).length, 1, 'never retried');
    const partial = await go([...ARGS, '--execute'], fresh('partial'));
    assert.equal(partial.code, 1);
    assert.equal(item(partial, ID(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(idsOf(11, 2).every((id) => item(partial, id).outcome === 'VERIFIED_SUCCESS'));
    assert.equal(partial.json().overall, 'UNCERTAIN', 'one plan is not confirmed: the headline never reads kinder than a row');
    assert.equal(partial.json().restore.length, 12, 'every plan that MAY have changed keeps its way back — the unconfirmed one included; only a refused or unsent plan keeps none');
});

test('an answer that names no task is what the page reads as "not submitted": every plan INDETERMINATE — read back off it is OBSERVED_DESIRED_STATE, never a success; nothing done stays INDETERMINATE', async () => {
    const applied = await go([...ARGS, '--execute'], fresh('notask'));
    assert.equal(applied.code, 1);
    assert.ok(applied.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
    assert.match(item(applied, ID(1)).detail, /names no task \(data\.taskId is missing, empty or "0"\)/);
    assert.equal(applied.json().task, undefined);
    const idle = await go([...ARGS, '--execute'], fresh('notaskidle'));
    assert.ok(idle.json().items.every((it) => it.outcome === 'INDETERMINATE'));
    assert.equal(idle.json().task, undefined);
    const text = await go([...ARGS, '--execute'], fresh('asynctext'));
    assert.ok(text.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'), 'an isAsync that is not true/false is an anomaly: not attributed, only observed');
    // a task id that is not digits makes the answer unreadable: no verification read follows, every plan is INDETERMINATE
    const bad = await go([...ARGS, '--execute'], fresh('badtask'));
    assert.ok(bad.json().items.every((it) => it.outcome === 'INDETERMINATE'));
    assert.match(item(bad, ID(1)).detail, /the answer could not be read.*taskId/);
    assert.equal(detailReads(bad), 12, 'no read-back after an unreadable answer');
});

test('the submit answer is read as the platform sent it: an error count, an error list or a per-plan list beside the task id is never "no reported error" — no plan is VERIFIED_SUCCESS on an answer that says something went wrong', async () => {
    const unattributed = await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: { errorCount: 3, errorDetails: [{ msg: '部分计划不允许暂停' }] } }));
    assert.equal(unattributed.code, 1);
    assert.ok(unattributed.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'), JSON.stringify(unattributed.json().items.map((it) => it.outcome)));
    assert.notEqual(unattributed.json().overall, 'VERIFIED');
    assert.match(unattributed.json().notes.join(' '), /部分计划不允许暂停/);
    assert.match(item(unattributed, ID(1)).detail, /did not attribute to any target/);
    // one plan named as refused, and the task skipped it: FAILED with the platform's words; the other eleven keep the verdict of their own read-back
    const named = await go([...ARGS, '--execute'], fresh('partial', plans(12), { answerExtra: { errorCount: 1, errorDetails: [{ msg: '计划不允许暂停', result: { id: ID(1) } }] } }));
    assert.equal(named.code, 1);
    assert.equal(item(named, ID(1)).outcome, 'FAILED');
    assert.match(item(named, ID(1)).detail, /计划不允许暂停/);
    assert.ok(idsOf(11, 2).every((id) => item(named, id).outcome === 'VERIFIED_SUCCESS'));
    // a refusal the read-back contradicts (the plan reads off): INDETERMINATE, never a success
    const contradicted = await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: { errorCount: 1, errorDetails: [{ msg: '计划不允许暂停', result: { id: ID(1) } }] } }));
    assert.equal(item(contradicted, ID(1)).outcome, 'INDETERMINATE');
    assert.match(item(contradicted, ID(1)).detail, /REFUSED this write.*计划不允许暂停/);
    // a per-plan list that names only some of the plans
    const listed = await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: { list: [{ id: ID(1) }] } }));
    assert.ok(listed.json().items.every((it) => it.outcome !== 'VERIFIED_SUCCESS' && it.outcome !== 'ACCEPTED_UNVERIFIED'), JSON.stringify(listed.json().items.map((it) => it.outcome)));
    assert.match(listed.json().anomalies.join(' '), /appears nowhere in the answer/);
    // nothing but the task id (and isAsync) is still the clean acknowledgement
    assert.equal((await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: {} }))).json().overall, 'VERIFIED');
});

test('a task id the platform sends as a JSON number beyond 2^53 has lost its digits: no task to poll, but the batch WAS sent — the plans are still read back (never a bare INDETERMINATE that throws the read away), and none is VERIFIED_SUCCESS', async () => {
    const r = await go([...ARGS, '--execute'], fresh('bigtask'));
    assert.equal(r.code, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(detailReads(r), 24, 'twelve reads before the write, twelve after: the read-back does not depend on the task id');
    assert.ok(r.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' && it.observedValue === 'off'), JSON.stringify(r.json().items.map((it) => it.outcome)));
    assert.equal(r.json().task, undefined, 'there is no task id to poll');
    assert.match(r.json().anomalies.join(' '), /data\.taskId is a JSON number beyond 2\^53.*cannot be polled/);
});

test('a preview applies the run\'s own count rule: when ten or fewer plans would be left to send it describes NO request and says so per plan — as a run, which sends nothing either', async () => {
    const few = () => fresh('ok', plans(12, (n) => (n <= 3 ? { ...OFF } : {})));
    const preview = await go(ARGS, few());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().request, undefined, 'no request is described: a run would send none');
    assert.equal(preview.json().platformWrites, 0);
    for (const id of idsOf(9, 4)) {
        assert.equal(item(preview, id).blocked, true, id);
        assert.match(item(preview, id).detail, /only 9 plan\(s\) are left to pause once the blocked and the already-paused ones are left out.*use qianchuan plan-switch --to off/, id);
    }
    assert.match(preview.err, /only 9 plan\(s\) are left to pause/, 'and a note on stderr says it');
    assert.equal(item(preview, ID(1)).outcome, 'NO_CHANGE_NEEDED', 'a plan already off is left out, as in a run');
    const run = await go([...ARGS, '--execute'], few());
    assert.equal(run.json().platformWrites, 0);
    assert.ok(idsOf(9, 4).every((id) => item(run, id).outcome === 'STATE_CONFLICT'));
    // with eleven left the request is described, forceAsync true
    const eleven = await go(['--id', idsOf(14).join(',')], fresh('ok', plans(14, (n) => (n <= 3 ? { ...OFF } : {}))));
    assert.deepEqual(eleven.json().request.body.adsData.map((a) => a.adId), idsOf(11, 4));
    assert.equal(eleven.json().request.body.forceAsync, true);
    assert.equal(eleven.err.includes('are left to pause'), false, 'no count note when the count rule holds');
    // a plan whose approved state drifted is not sent by a run either: it does not count — 11 - 1 = 10 left
    const targets = idsOf(11).map((id, i) => ({ id, to: 'off', from: i === 4 ? 'off' : 'on' }));
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-async-pause-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    const drift = await go(['--agreement', file], fresh('ok', plans(11)));
    assert.equal(drift.json().request, undefined);
    assert.equal(item(drift, ID(5)).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, ID(1)).detail, /only 10 plan\(s\) are left to pause/);
});

test('plans that cannot or need not be paused are left out and the rest goes: locked, unclassifiable, deleted and already-off plans', async () => {
    const all = plans(16, (n) => (n === 1 ? { editable: false, lockMessage: '锁定测试' } : n === 2 ? { adOptType: 5 } : n === 3 ? { ...OFF } : {}));
    const state = fresh('ok', { ...all, [ID(4)]: plan(4, { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' }) });
    const r = await go(['--id', idsOf(16).join(','), '--execute'], state);
    assert.equal(r.code, 1, 'four plans were not written: not a clean run');
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).adsData.map((a) => a.adId), idsOf(12, 5), 'twelve plans go: not the locked, the unclassifiable, the already-off or the deleted one');
    assert.equal(item(r, ID(1)).outcome, 'FAILED');
    assert.equal(item(r, ID(1)).notSent, true);
    assert.match(item(r, ID(1)).detail, /the platform locks the on\/off switch of this plan.*锁定测试/);
    assert.equal(item(r, ID(2)).outcome, 'FAILED');
    assert.match(item(r, ID(2)).detail, /adOptType 5 \(SystemDisable in the page's AdOptType enum\)/);
    assert.equal(item(r, ID(3)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, ID(4)).outcome, 'FAILED');
    assert.match(item(r, ID(4)).detail, /reads as deleted/);
    assert.ok(idsOf(12, 5).every((id) => item(r, id).outcome === 'VERIFIED_SUCCESS'));
    assert.equal(r.json().platformWrites, 1);
});

test('with ten or fewer plans left the page would use the synchronous batch: STATE_CONFLICT for every plan that was to go, nothing is sent, and the words say plan-switch', async () => {
    const all = plans(12, (n) => (n <= 3 ? { editable: false, lockMessage: '锁定测试' } : {}));
    const state = fresh('ok', all);
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.bodies.length, 0);
    assert.equal(r.json().platformWrites, 0);
    assert.ok(idsOf(9, 4).every((id) => item(r, id).outcome === 'STATE_CONFLICT'));
    assert.match(item(r, ID(4)).detail, /only 9 plan\(s\) are left to pause.*use qianchuan plan-switch --to off/);
    assert.ok(idsOf(3).every((id) => item(r, id).outcome === 'FAILED' && item(r, id).notSent === true));
});

test('--from is the switch you approved: a plan that reads another one is STATE_CONFLICT and not sent; one that flips between the first read and the write is caught by the re-read; the rest goes', async () => {
    // every plan reads on, the approval says off: all conflict (a preview says so and exits 0; a run sends nothing)
    const drift = fresh('ok', plans(13, (n) => (n === 2 ? { ...OFF } : {})));
    const preview = await go(['--id', idsOf(13).join(','), '--from', 'off'], drift);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview, ID(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(preview, ID(1)).detail, /approved baseline was off, but this target currently reads on; a run with --execute would not send it/);
    assert.equal(item(preview, ID(2)).outcome, 'PREVIEW'.replace('PREVIEW', 'NO_CHANGE_NEEDED'), 'a plan already off needs nothing whatever the approval says');
    assert.match(preview.err, /\[PREVIEW\] 12 target\(s\) would be refused/);
    const refused = await go(['--id', idsOf(13).join(','), '--from', 'off', '--execute'], fresh('ok', plans(13, (n) => (n === 2 ? { ...OFF } : {}))));
    assert.equal(refused.code, 1);
    assert.equal(refused.json().platformWrites, 0);
    // the approval holds at the first read; plan 2 flips off right after it: the re-read before the send finds it, and only it is left out
    const flipping = fresh('ok', plans(13));
    flipping.onRead = (id, n) => { if (id === ID(2) && n === 1) flipping.plans[ID(2)] = plan(2, { ...OFF }); };
    const r = await go(['--id', idsOf(13).join(','), '--from', 'on', '--execute'], flipping);
    assert.equal(r.code, 1);
    assert.equal(item(r, ID(2)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, ID(2)).detail, /state changed after approval \(approved on, now off\)/);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).adsData.map((a) => a.adId), idsOf(13).filter((id) => id !== ID(2)));
    assert.ok(idsOf(13).filter((id) => id !== ID(2)).every((id) => item(r, id).outcome === 'VERIFIED_SUCCESS'));
});

test('an agreement lists the plans, each with its approved switch; "to" must be off; a batch of ten or fewer is refused with the reason', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-async-agreement-'));
    const write = (targets) => { const file = path.join(dir, `a${Math.random()}.json`); fs.writeFileSync(file, JSON.stringify({ targets })); return file; };
    const ok = write(idsOf(11).map((id) => ({ id, to: 'off', from: 'on' })));
    const r = await go(['--agreement', ok, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(writesOf(r)[0].body).adsData.length, 11);
    for (const [label, targets] of [
        ['a start', idsOf(11).map((id) => ({ id, to: 'on' }))], ['a delete', idsOf(11).map((id) => ({ id, to: 'deleted' }))], ['a bad from', idsOf(11).map((id) => ({ id, to: 'off', from: 'sideways' }))],
        ['ten targets', idsOf(10).map((id) => ({ id, to: 'off' }))],
    ]) {
        const bad = await go(['--agreement', write(targets)], fresh(), { expectMade: 0 });
        assert.equal(bad.code, 2, label);
        assert.deepEqual(bad.seen, [], label);
    }
    assert.throws(() => targetsOf({ id: idsOf(10).join(',') }), /the plan table's batch bar submits an asynchronous task only for MORE THAN 10 plans.*plan-switch/);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the plans read back unchanged, ONE write, exit 1; a lost answer that was applied is OBSERVED_DESIRED_STATE, never re-sent', async () => {
    const refused = fresh('refuse');
    const r = await go([...ARGS, '--execute'], refused);
    assert.equal(r.code, 1);
    assert.ok(r.json().items.every((it) => it.outcome === 'FAILED'));
    assert.match(item(r, ID(1)).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.equal(r.seen.filter((s) => s === `POST ${OPT_PATH}`).length, 1);
    assert.ok(Object.values(refused.plans).every((p) => p.adOptType === 0));
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
    const lost = await go([...ARGS, '--execute'], fresh('lost'));
    assert.equal(lost.code, 1);
    assert.ok(lost.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(lost.seen.filter((s) => s === `POST ${OPT_PATH}`).length, 1);
    const empty = await go([...ARGS, '--execute'], fresh('empty'));
    assert.ok(empty.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
});

test('a wall in the write\'s answer: every plan INDETERMINATE, no read-back, exit 76; a login answer is exit 77; another login is exit 79 with nothing else sent', async () => {
    const wall = await go([...ARGS, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.ok(wall.json().items.every((it) => it.outcome === 'INDETERMINATE'));
    assert.equal(wall.seen.at(-1), `POST ${OPT_PATH}`, 'nothing was read after the wall');
    assert.match(wall.err, /The write was sent/);
    assert.equal((await go([...ARGS, '--execute'], fresh('login'))).code, 77);
    const other = fresh('ok', plans(12), { shop: '9100000000000002' });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], other);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(other.bodies.length, 0);
});

test('a pause that also changed something it was not meant to is CHANGED_WITH_SIDE_EFFECT (the plan\'s ROI goal is watched)', async () => {
    const r = await go([...ARGS, '--execute'], fresh('sideeffect'));
    assert.equal(r.code, 1);
    assert.ok(r.json().items.every((it) => it.outcome === 'CHANGED_WITH_SIDE_EFFECT'));
    assert.match(item(r, ID(1)).detail, /ecpRoi2Goal: 2\.5 -> 3\.5/);
});

test('usage errors come before anything is made — no id, ten plans or fewer, more than fifty, a repeated or bad id, a bad --from, both an id and an agreement, an unwritable --out, a bad --aavid; --transport http is refused', async () => {
    for (const argv of [
        [], ['--id', ''], ['--id', idsOf(10).join(',')], ['--id', idsOf(51).join(',')], ['--id', `${idsOf(11).join(',')},${ID(1)}`], ['--id', `${idsOf(10).join(',')},abc`], ['--id', `${idsOf(10).join(',')},007`],
        [...ARGS, '--from', 'sideways'], [...ARGS, '--agreement', '/nonexistent.json'], [...ARGS, '--aavid', 'x1'], [...ARGS, '--bogus'],
        [...ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], [...ARGS, '--execute', '--transport', 'http'],
    ]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
    }
    assert.equal(SYNC_OP_PATH.includes('batch_update_operation'), true);
});

test('the request of a run never goes to the synchronous endpoint, whatever happens; and a run over the largest allowed batch (50 plans) is one write', async () => {
    for (const write of ['ok', 'lost', 'notask', 'partial', 'refuse']) {
        const state = fresh(write);
        await go([...ARGS, '--execute'], state);
        assert.equal(state.syncBodies.length, 0, write);
    }
    const big = fresh('ok', plans(50));
    const r = await go(['--id', idsOf(50).join(','), '--execute'], big);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(writesOf(r)[0].body).adsData.length, 50);
    assert.equal(r.json().platformWrites, 1);
});

test('the tab\'s csrftoken cookie rides in X-CSRFToken on the write — and nowhere else: not on a read, not in the preview, the result, the ledger; without the cookie no header is sent', async () => {
    const token = 'TEST-csrf-7f3a9c';
    const preview = await go(ARGS, fresh(), { csrf: token });
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0, 'a preview sends no write');
    const real = await go([...ARGS, '--execute'], fresh(), { csrf: token });
    assert.equal(real.code, 0, real.err);
    assert.equal(writesOf(real).length, 1);
    assertSignedPost(writesOf(real)[0], { csrf: token });
    for (const read of real.factory.sent.filter((x) => !WRITE_PATHS.includes(x.path))) assert.doesNotMatch(JSON.stringify(read.headers ?? []), /TEST-csrf/, 'a read never carries the cookie');
    for (const run of [preview, real]) {
        assert.doesNotMatch(run.out + run.err + JSON.stringify(run.factory.ledger), new RegExp(token), 'the token is in no result, note, request description or ledger line');
    }
    assert.doesNotMatch(JSON.stringify(real.json().request ?? {}), /csrf/i);
    const none = await go([...ARGS, '--execute'], fresh(), { csrf: null });
    assert.equal(none.code, 0, none.err);
    assertSignedPost(writesOf(none)[0]);
});

test('the result says what the tab\'s page SDK does with this request — in the preview too, before --execute — and it gates nothing', async () => {
    for (const [label, answer, expected] of [
        ['protects', true, { sdk: 'present', protects: true }], ['does not', false, { sdk: 'present', protects: false }],
        ['no sdk', 'no-sdk', { sdk: 'absent', protects: null }], ['something odd', 'maybe', { sdk: 'unknown', protects: null }], ['a tab that cannot be asked', () => { throw new Error('tab gone'); }, { sdk: 'unknown', protects: null }],
    ]) {
        const preview = await go(ARGS, fresh(), { sdk: answer });
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.deepEqual(preview.json().sdk, { method: 'POST', path: OPT_PATH, ...expected }, label);
        assert.equal(writesOf(preview).length, 0, `${label}: the probe is JS state in the tab, not a request, and a preview writes nothing`);
        const real = await go([...ARGS, '--execute'], fresh(), { sdk: answer });
        assert.equal(real.code, 0, `${label}: a tab the SDK does not protect is still written from (a diagnostic, never a gate): ${real.err}`);
        assert.equal(writesOf(real).length, 1, label);
        assert.deepEqual(real.json().sdk, { method: 'POST', path: OPT_PATH, ...expected }, label);
    }
    // with no answer wired the fake tab answers its context object: that is not a boolean, so the SDK is unknown
    assert.equal((await go(ARGS, fresh())).json().sdk.protects, null);
});

test('the rows of the write-reference matrix that are left: the ledger tells the write from the reads; the account is the same everywhere and the one the identity check asked about; identity advice; DY_TRANSPORT never makes a write an HTTP write', async () => {
    await assertWriteMatrixExtras({ go, argv: ARGS, fresh: () => fresh(), writePath: OPT_PATH, method: 'POST', bodyAccount: false, shop: SHOP, name: 'async-plan-pause', module: asyncPlanPause });
});

test('the reads before and after a write are made a few at a time, not all at once: twelve plans, at most four requests in flight', async () => {
    const state = fresh();
    const base = platform(state);
    let open = 0;
    let most = 0;
    const handler = async (req) => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setTimeout(resolve, 3));
        open -= 1;
        return base(req);
    };
    const factory = pageFactory(handler, {});
    const r = await runCommand([...ARGS, '--execute'], asyncPlanPause, 'async-plan-pause', factory);
    assert.equal(r.code, 0, r.err);
    assert.equal(factory.closed, factory.made);
    assert.ok(most >= 2 && most <= 4, `requests in flight: ${most}`);
});

test('the command closes the connection it opened by itself — called directly, with no dispatcher to close a forgotten one: a preview, a write, a failure after the connection exists, a lost answer and a wrong identity expectation end with every connection closed, and a usage error opens none', async () => {
    await assertClosesItself({
        module: asyncPlanPause, name: 'async-plan-pause', argv: ARGS, shop: SHOP, otherShop: OTHER_SHOP,
        factoryOf: ({ write = 'ok', ...page } = {}) => pageFactory(platform(fresh(write)), page),
    });
});
