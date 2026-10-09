import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as asyncPlanDelete from '../src/commands/qianchuan/async-plan-delete.mjs';
import { targetsOf } from '../src/commands/qianchuan/async-plan-delete.mjs';
import {
    AAVID, DEL_PATH, DETAIL_PATH, GFVERSION, ID, OPT_PATH, OTHER_SHOP, SHOP, SYNC_OP_PATH, TASK_ID, assertSignedPost, fresh, idsOf, item, makeGo, noSecrets, pageFactory, plan, plans, platform, runCommand, writesOf, WRITE_PATHS,
} from './qianchuan-async-platform.mjs';
import { assertWriteMatrixExtras } from './qianchuan-report-matrix.mjs';
import { assertClosesItself } from './qianchuan-report-direct.mjs';

// `qianchuan async-plan-delete`: DELETE more than ten plans as one asynchronous task (QC-18) — a delete, never a pause, and it cannot be undone. Against a fake platform behind the REAL
// page transport; the request is the plan table's batch bar's asynchronous branch, built from the page's own code (grade B; spelled out literally below).

const go = makeGo(asyncPlanDelete, 'async-plan-delete');
const TWELVE = idsOf(12).join(',');
const ARGS = ['--id', TWELVE];
const detailReads = (r) => r.seen.filter((s) => s === `GET ${DETAIL_PATH}`).length;
const agreementFile = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-async-del-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

test('a preview reads every plan and writes nothing: the request the batch bar would send (a delete carries no isPause), each plan\'s name and what it would become, and the warnings', async () => {
    const state = fresh();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.equal(detailReads(r), 12);
    assert.equal(r.seen.length, 12);
    assert.equal(state.bodies.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.request, { method: 'POST', path: DEL_PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { forceAsync: true, adsData: idsOf(12).map((adId) => ({ adId })) } });
    assert.deepEqual([item(r, ID(3)).currentValue, item(r, ID(3)).desiredValue, item(r, ID(3)).outcome], ['测试计划3', 'deleted', 'PREVIEW']);
    assert.equal(res.restorable, false);
    assert.deepEqual(res.restore, []);
    assert.equal(res.endpoint, DEL_PATH);
    assert.equal(res.evidence.grade, 'B');
    assert.match(res.platformEffects.join(' '), /删除后不可恢复/);
    noSecrets(r);
});

test('a real delete: identity first, every plan read, the ONE signed POST exactly as the batch bar builds it, every plan read back as deleted — VERIFIED_SUCCESS, no way back', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.seen.filter((s) => s === `POST ${DEL_PATH}`).length, 1);
    assert.equal(detailReads(r), 24);
    const [sent] = writesOf(r);
    assert.equal(sent.path, DEL_PATH);
    assert.deepEqual(sent.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(JSON.parse(sent.body), { forceAsync: true, adsData: idsOf(12).map((adId) => ({ adId })) });
    assert.deepEqual(Object.keys(JSON.parse(sent.body)), ['forceAsync', 'adsData']);
    assertSignedPost(sent);
    assert.equal(state.syncBodies.length, 0);
    assert.ok(Object.values(state.plans).every((p) => p.adDeliveryType === 4));
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.ok(res.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.observedValue === 'deleted'));
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.task.taskId, TASK_ID);
    assert.equal(res.task.poll, `qianchuan async-task-status --id ${TASK_ID}`);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    noSecrets(r);
});

test('the task is not done at read-back: ACCEPTED_UNVERIFIED with what the read shows (never "deleted"); a task that skipped one plan leaves that plan unverified', async () => {
    const r = await go([...ARGS, '--execute'], fresh('deferred'));
    assert.equal(r.code, 1);
    assert.ok(r.json().items.every((it) => it.outcome === 'ACCEPTED_UNVERIFIED'));
    assert.equal(item(r, ID(1)).observedValue, 'not deleted (on)');
    assert.match(item(r, ID(1)).detail, /a later read shows not deleted \(on\), which is neither the previous value \(测试计划1\) nor the requested deleted/);
    assert.match(r.json().notes.join(' '), /"not deleted \(on\)" is what the read-back showed/);
    assert.equal(r.json().task.taskId, TASK_ID);
    const partial = await go([...ARGS, '--execute'], fresh('partial'));
    assert.equal(item(partial, ID(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(idsOf(11, 2).every((id) => item(partial, id).outcome === 'VERIFIED_SUCCESS'));
});

test('an answer that names no task leaves every plan INDETERMINATE (read back deleted: OBSERVED_DESIRED_STATE); an unreadable task id ends without a read-back', async () => {
    const applied = await go([...ARGS, '--execute'], fresh('notask'));
    assert.ok(applied.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
    assert.equal(applied.json().task, undefined);
    const idle = await go([...ARGS, '--execute'], fresh('notaskidle'));
    assert.ok(idle.json().items.every((it) => it.outcome === 'INDETERMINATE'));
    const bad = await go([...ARGS, '--execute'], fresh('badtask'));
    assert.ok(bad.json().items.every((it) => it.outcome === 'INDETERMINATE'));
    assert.equal(detailReads(bad), 12);
});

test('the submit answer is read as the platform sent it: an error count, an error list or a per-plan list beside the task id is never "no reported error" — no plan is VERIFIED_SUCCESS on an answer that says something went wrong', async () => {
    // errors the platform does not tie to a plan: every plan is unattributed — the work was done, so the read-back shows deleted: OBSERVED_DESIRED_STATE, never a success — and the platform's words are kept
    const unattributed = await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: { errorCount: 3, errorDetails: [{ msg: '部分计划不允许删除' }] } }));
    assert.equal(unattributed.code, 1);
    assert.ok(unattributed.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'), JSON.stringify(unattributed.json().items.map((it) => it.outcome)));
    assert.notEqual(unattributed.json().overall, 'VERIFIED');
    assert.match(unattributed.json().notes.join(' '), /部分计划不允许删除/);
    assert.match(item(unattributed, ID(1)).detail, /did not attribute to any target/);
    // one plan named as refused and the task skipped it: that plan is FAILED with the platform's own words; the other eleven are attributed to nobody's error and verified by the read-back
    const named = await go([...ARGS, '--execute'], fresh('partial', plans(12), { answerExtra: { errorCount: 1, errorDetails: [{ msg: '计划不允许删除', result: { id: ID(1) } }] } }));
    assert.equal(named.code, 1);
    assert.equal(item(named, ID(1)).outcome, 'FAILED');
    assert.match(item(named, ID(1)).detail, /计划不允许删除/);
    assert.ok(idsOf(11, 2).every((id) => item(named, id).outcome === 'VERIFIED_SUCCESS'), 'a plan the platform did not name keeps the verdict of its own read-back');
    // the platform names a plan as refused but that plan reads deleted: the refusal and the object disagree — INDETERMINATE, never a success
    const contradicted = await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: { errorCount: 1, errorDetails: [{ msg: '计划不允许删除', result: { id: ID(1) } }] } }));
    assert.equal(item(contradicted, ID(1)).outcome, 'INDETERMINATE');
    assert.match(item(contradicted, ID(1)).detail, /REFUSED this write.*计划不允许删除/);
    // a per-plan list that names only some of the plans: the others are never mentioned, so nothing is attributed — no success
    const listed = await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: { list: [{ id: ID(1) }] } }));
    assert.ok(listed.json().items.every((it) => it.outcome !== 'VERIFIED_SUCCESS' && it.outcome !== 'ACCEPTED_UNVERIFIED'), JSON.stringify(listed.json().items.map((it) => it.outcome)));
    assert.match(listed.json().anomalies.join(' '), /appears nowhere in the answer/);
    // an answer with nothing but the task id is still the clean acknowledgement (the shape the page reads)
    const clean = await go([...ARGS, '--execute'], fresh('ok', plans(12), { answerExtra: { isAsync: true } }));
    assert.equal(clean.json().overall, 'VERIFIED');
});

test('a task id the platform sends as a JSON number beyond 2^53 has lost its digits: no task to poll, but the batch WAS sent — the plans are still read back (never a bare INDETERMINATE that throws the read away), and none is VERIFIED_SUCCESS', async () => {
    const state = fresh('bigtask');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(detailReads(r), 24, 'twelve reads before the write, twelve after: the read-back does not depend on the task id');
    assert.ok(r.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' && it.observedValue === 'deleted'), JSON.stringify(r.json().items.map((it) => it.outcome)));
    assert.equal(r.json().task, undefined, 'there is no task id to poll');
    assert.match(r.json().anomalies.join(' '), /data\.taskId is a JSON number beyond 2\^53.*cannot be polled/);
});

test('a preview applies the run\'s own count rule: when ten or fewer plans would be left to send it describes NO request and says so per plan — as a run, which sends nothing either', async () => {
    const few = () => fresh('ok', plans(12, (n) => (n <= 3 ? { marGoal: 2 } : {})));
    const preview = await go(ARGS, few());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().request, undefined, 'no request is described: a run would send none');
    assert.equal(preview.json().platformWrites, 0);
    for (const id of idsOf(9, 4)) {
        assert.equal(item(preview, id).blocked, true, id);
        assert.match(item(preview, id).detail, /only 9 plan\(s\) are left to delete once the blocked and the already-deleted ones are left out.*use qianchuan plan-delete/, id);
    }
    assert.match(preview.err, /only 9 plan\(s\) are left to delete/, 'and a note on stderr says it');
    assert.match(item(preview, ID(1)).detail, /the plan is a 推直播间 plan \(marGoal 2\)/, 'a blocked plan keeps its own reason');
    // the run with --execute agrees: nothing is sent, the nine plans are STATE_CONFLICT
    const run = await go([...ARGS, '--execute'], few());
    assert.equal(run.json().platformWrites, 0);
    assert.ok(idsOf(9, 4).every((id) => item(run, id).outcome === 'STATE_CONFLICT'));
    // with eleven left the request is described, forceAsync true
    const eleven = await go(['--id', idsOf(14).join(',')], fresh('ok', plans(14, (n) => (n <= 3 ? { marGoal: 2 } : {}))));
    assert.deepEqual(eleven.json().request.body.adsData.map((a) => a.adId), idsOf(11, 4));
    assert.equal(eleven.json().request.body.forceAsync, true);
    assert.equal(eleven.err.includes('are left to delete'), false, 'no count note when the count rule holds');
    // a preview with a drifted name counts the plan a run would refuse as not sent: 11 - 1 = 10 left, so no request is described
    const targets = idsOf(11).map((id, i) => ({ id, to: 'deleted', from: i === 4 ? '别的名字' : `测试计划${i + 1}` }));
    const drift = await go(['--agreement', agreementFile(targets)], fresh('ok', plans(11)));
    assert.equal(drift.json().request, undefined);
    assert.equal(item(drift, ID(5)).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, ID(1)).detail, /only 10 plan\(s\) are left to delete/);
});

test('only 推商品 plans are deleted (the page offers 删除 for no other kind); a live plan is BLOCKED and the rest goes; already-deleted plans need nothing; ten or fewer left sends nothing', async () => {
    const all = plans(15, (n) => (n === 1 ? { marGoal: 2 } : n === 2 ? { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' } : {}));
    const state = fresh('ok', all);
    const r = await go(['--id', idsOf(15).join(','), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, ID(1)).outcome, 'FAILED');
    assert.equal(item(r, ID(1)).notSent, true);
    assert.match(item(r, ID(1)).detail, /the plan is a 推直播间 plan \(marGoal 2\).*only for 推商品 plans/);
    assert.equal(item(r, ID(2)).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).adsData.map((a) => a.adId), idsOf(13, 3));
    assert.ok(idsOf(13, 3).every((id) => item(r, id).outcome === 'VERIFIED_SUCCESS'));
    // the live plan is untouched
    assert.equal(state.plans[ID(1)].adDeliveryType, 45);
    const few = fresh('ok', plans(12, (n) => (n <= 3 ? { marGoal: 2 } : {})));
    const r2 = await go([...ARGS, '--execute'], few);
    assert.equal(r2.json().platformWrites, 0);
    assert.equal(few.bodies.length, 0);
    assert.ok(idsOf(9, 4).every((id) => item(r2, id).outcome === 'STATE_CONFLICT'));
    assert.match(item(r2, ID(4)).detail, /only 9 plan\(s\) are left to delete.*use qianchuan plan-delete/);
});

test('an agreement guards each plan by its name: a plan whose name no longer reads it is STATE_CONFLICT and not deleted; "to" must be deleted; ten or fewer targets are refused', async () => {
    const targets = idsOf(12).map((id, i) => ({ id, to: 'deleted', from: `测试计划${i + 1}` }));
    targets[4] = { id: ID(5), to: 'deleted', from: '别的名字' };
    const state = fresh();
    const r = await go(['--agreement', agreementFile(targets), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, ID(5)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, ID(5)).detail, /approved baseline was 别的名字, but this target currently reads 测试计划5/);
    assert.equal(state.plans[ID(5)].adDeliveryType, 45, 'that plan is untouched');
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).adsData.map((a) => a.adId), idsOf(12).filter((id) => id !== ID(5)));
    // the names are compared once more right before the send: a rename between the first read and the write is caught
    const renaming = fresh();
    renaming.onRead = (id, n) => { if (id === ID(3) && n === 1) renaming.plans[ID(3)] = plan(3, { name: '刚改的名字' }); };
    const r2 = await go(['--agreement', agreementFile(idsOf(12).map((id, i) => ({ id, to: 'deleted', from: `测试计划${i + 1}` }))), '--execute'], renaming);
    assert.equal(item(r2, ID(3)).outcome, 'STATE_CONFLICT');
    assert.match(item(r2, ID(3)).detail, /state changed after approval \(approved 测试计划3, now 刚改的名字\)/);
    for (const [label, bad] of [['a pause', idsOf(11).map((id) => ({ id, to: 'off' }))], ['ten targets', idsOf(10).map((id) => ({ id, to: 'deleted' }))]]) {
        const rb = await go(['--agreement', agreementFile(bad)], fresh(), { expectMade: 0 });
        assert.equal(rb.code, 2, label);
        assert.deepEqual(rb.seen, [], label);
    }
    assert.throws(() => targetsOf({ id: idsOf(10).join(',') }), /MORE THAN 10 plans.*plan-delete/);
});

test('the platform refuses: FAILED with its words, the plans read back as they were, ONE write; a lost answer that was applied is OBSERVED_DESIRED_STATE, never re-sent; empty likewise', async () => {
    const refused = fresh('refuse');
    const r = await go([...ARGS, '--execute'], refused);
    assert.equal(r.code, 1);
    assert.ok(r.json().items.every((it) => it.outcome === 'FAILED'));
    assert.match(item(r, ID(1)).detail, /status_code 40001 — 操作失败 <digits>/);
    assert.ok(Object.values(refused.plans).every((p) => p.adDeliveryType === 45));
    assert.equal(r.seen.filter((s) => s === `POST ${DEL_PATH}`).length, 1);
    noSecrets(r);
    const lost = await go([...ARGS, '--execute'], fresh('lost'));
    assert.ok(lost.json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
    assert.equal(lost.seen.filter((s) => s === `POST ${DEL_PATH}`).length, 1);
    assert.ok((await go([...ARGS, '--execute'], fresh('empty'))).json().items.every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'));
});

test('a wall: every plan INDETERMINATE, no read-back, exit 76; a login answer is 77; another login is 79 with nothing else sent', async () => {
    const wall = await go([...ARGS, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.ok(wall.json().items.every((it) => it.outcome === 'INDETERMINATE'));
    assert.equal(wall.seen.at(-1), `POST ${DEL_PATH}`);
    assert.equal((await go([...ARGS, '--execute'], fresh('login'))).code, 77);
    const other = fresh('ok', plans(12), { shop: '9100000000000002' });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], other);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(other.bodies.length, 0);
});

test('usage errors come before anything is made; --transport http is refused; the request never goes to the synchronous endpoint or to the pause endpoint', async () => {
    for (const argv of [
        [], ['--id', ''], ['--id', idsOf(10).join(',')], ['--id', idsOf(51).join(',')], ['--id', `${idsOf(11).join(',')},${ID(1)}`], ['--id', `${idsOf(10).join(',')},abc`],
        [...ARGS, '--agreement', '/nonexistent.json'], [...ARGS, '--from', 'x'], [...ARGS, '--aavid', 'x1'], [...ARGS, '--bogus'],
        [...ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], [...ARGS, '--execute', '--transport', 'http'],
    ]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
    }
    for (const write of ['ok', 'lost', 'notask', 'partial', 'refuse']) {
        const state = fresh(write);
        const r = await go([...ARGS, '--execute'], state);
        assert.equal(state.syncBodies.length, 0, write);
        assert.deepEqual(r.factory.sent.filter((s) => [OPT_PATH, SYNC_OP_PATH].includes(s.path)), [], write);
    }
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
        assert.deepEqual(preview.json().sdk, { method: 'POST', path: DEL_PATH, ...expected }, label);
        assert.equal(writesOf(preview).length, 0, `${label}: the probe is JS state in the tab, not a request, and a preview writes nothing`);
        const real = await go([...ARGS, '--execute'], fresh(), { sdk: answer });
        assert.equal(real.code, 0, `${label}: a tab the SDK does not protect is still written from (a diagnostic, never a gate): ${real.err}`);
        assert.equal(writesOf(real).length, 1, label);
        assert.deepEqual(real.json().sdk, { method: 'POST', path: DEL_PATH, ...expected }, label);
    }
    // with no answer wired the fake tab answers its context object: that is not a boolean, so the SDK is unknown
    assert.equal((await go(ARGS, fresh())).json().sdk.protects, null);
});

test('the rows of the write-reference matrix that are left: the ledger tells the write from the reads; the account is the same everywhere and the one the identity check asked about; identity advice; DY_TRANSPORT never makes a write an HTTP write', async () => {
    await assertWriteMatrixExtras({ go, argv: ARGS, fresh: () => fresh(), writePath: DEL_PATH, method: 'POST', bodyAccount: false, shop: SHOP, name: 'async-plan-delete', module: asyncPlanDelete });
});

test('a preview with a drifted name in the agreement shows STATE_CONFLICT (a run would refuse it), says so on stderr and still exits 0 — nothing is written', async () => {
    const targets = idsOf(12).map((id, i) => ({ id, to: 'deleted', from: i === 4 ? '别的名字' : `测试计划${i + 1}` }));
    const state = fresh();
    const r = await go(['--agreement', agreementFile(targets)], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, ID(5)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, ID(5)).detail, /approved baseline was 别的名字, but this target currently reads 测试计划5.*a run with --execute would not send it/);
    assert.match(r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute \(STATE_CONFLICT\)/);
    assert.equal(state.bodies.length, 0);
    assert.equal(item(r, ID(1)).outcome, 'PREVIEW');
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
    const r = await runCommand([...ARGS, '--execute'], asyncPlanDelete, 'async-plan-delete', factory);
    assert.equal(r.code, 0, r.err);
    assert.equal(factory.closed, factory.made);
    assert.ok(most >= 2 && most <= 4, `requests in flight: ${most}`);
});

test('the command closes the connection it opened by itself — called directly, with no dispatcher to close a forgotten one: a preview, a write, a failure after the connection exists, a lost answer and a wrong identity expectation end with every connection closed, and a usage error opens none', async () => {
    await assertClosesItself({
        module: asyncPlanDelete, name: 'async-plan-delete', argv: ARGS, shop: SHOP, otherShop: OTHER_SHOP,
        factoryOf: ({ write = 'ok', ...page } = {}) => pageFactory(platform(fresh(write)), page),
    });
});
