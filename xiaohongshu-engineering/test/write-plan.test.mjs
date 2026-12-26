import { test } from 'node:test';
import assert from 'node:assert/strict';
import { XhsError, EXIT } from '../src/errors.mjs';
import { compareFields, planExitCode, runWritePlan } from '../src/write-plan.mjs';

const ok = (data = {}) => ({ env: { ok: true, code: 0, success: true, message: '成功' }, data });
const target = (id, requested = { a: 1 }) => ({ kind: 'campaign', id, request: { method: 'POST', url: 'https://x/y' }, requested });

test('without execute every row is a preview and nothing is called', async () => {
    let calls = 0;
    const plan = await runWritePlan({ targets: [target('1')], execute: false, send: () => { calls += 1; }, readAfter: () => { calls += 1; } });
    assert.equal(calls, 0);
    assert.equal(plan.items[0].outcome, 'PREVIEW');
    assert.equal(plan.summary.overall, 'PREVIEW_ONLY');
    assert.equal(planExitCode(plan), EXIT.OK);
});

test('sent once, clean answer, every field read back → VERIFIED_SUCCESS', async () => {
    let sends = 0;
    const plan = await runWritePlan({
        targets: [target(null)], execute: true,
        send: async () => { sends += 1; return ok({ campaignId: 7 }); },
        readAfter: async () => ({ id: '7', observed: { a: 1 } }),
    });
    assert.equal(sends, 1);
    assert.equal(plan.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(plan.items[0].targetId, '7');
    assert.equal(planExitCode(plan), EXIT.OK);
});

test('a field missing from the read-back is unverified, never a match', async () => {
    const plan = await runWritePlan({
        targets: [target(null, { a: 1, b: 2 })], execute: true,
        send: async () => ok(), readAfter: async () => ({ id: '7', observed: { a: 1 } }),
    });
    assert.equal(plan.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(plan.items[0].detail, /not found in the read-back: b/);
    assert.equal(planExitCode(plan), EXIT.FAILURE);
});

test('read-back notes keep a row from reading as verified', async () => {
    const plan = await runWritePlan({
        targets: [target(null)], execute: true,
        send: async () => ok(), readAfter: async () => ({ id: '7', observed: { a: 1 }, notes: ['2 SPUs were sent'] }),
    });
    assert.equal(plan.items[0].outcome, 'ACCEPTED_UNVERIFIED');
});

test('the platform saying no is FAILED with its words, and no read-back is made', async () => {
    let reads = 0;
    const plan = await runWritePlan({
        targets: [target(null)], execute: true,
        send: async () => ({ env: { ok: false, code: -1, success: false, message: '余额不足' } }),
        readAfter: async () => { reads += 1; },
    });
    assert.equal(plan.items[0].outcome, 'FAILED');
    assert.match(plan.items[0].detail, /余额不足/);
    assert.equal(reads, 0);
});

test('a lost answer is INDETERMINATE and stops the run; later rows are not sent', async () => {
    let sends = 0;
    const plan = await runWritePlan({
        targets: [target('1'), target('2')], execute: true,
        send: async () => { sends += 1; throw new XhsError('OUTCOME_UNKNOWN', 'no answer', { outcomeUnknown: true }); },
        readAfter: async () => ({}),
    });
    assert.equal(sends, 1);
    assert.equal(plan.items[0].outcome, 'INDETERMINATE');
    assert.match(plan.items[0].detail, /do not re-send/);
    assert.equal(plan.items[1].outcome, 'FAILED');
    assert.equal(plan.items[1].notSent, true);
    assert.equal(plan.summary.overall, 'UNCERTAIN');
});

test('a request that never left is FAILED and not counted as a write', async () => {
    const plan = await runWritePlan({
        targets: [target('1')], execute: true,
        send: async () => { throw new XhsError('NOT_SENT', 'page could not send', { requestNotSent: true }); },
        readAfter: async () => ({}),
    });
    assert.equal(plan.items[0].outcome, 'FAILED');
    assert.equal(plan.summary.wroteToPlatform, false);
});

test('a login page found before sending is not sent, stops the run, and keeps exit 77', async () => {
    const plan = await runWritePlan({
        targets: [target('1'), target('2')], execute: true,
        send: async () => { throw new XhsError('NOT_LOGGED_IN', 'tab on login page', { exitCode: EXIT.AUTH, requestNotSent: true }); },
        readAfter: async () => ({}),
    });
    assert.equal(plan.items[0].outcome, 'FAILED');
    assert.equal(plan.items[0].notSent, true);
    assert.equal(plan.items[1].notSent, true);
    assert.equal(plan.summary.wroteToPlatform, false);
    assert.equal(planExitCode(plan), EXIT.AUTH);
});

test('a login problem keeps its exit code', async () => {
    const plan = await runWritePlan({
        targets: [target('1')], execute: true,
        send: async () => { throw new XhsError('SESSION_EXPIRED', 'HTTP 401', { exitCode: EXIT.AUTH, responseReceived: true }); },
        readAfter: async () => ({}),
    });
    assert.equal(plan.stopped.code, 'SESSION_EXPIRED');
    assert.equal(planExitCode(plan), EXIT.AUTH);
});

test('already at the value → NO_CHANGE_NEEDED; not the approved state → STATE_CONFLICT; neither sends', async () => {
    let sends = 0;
    const send = async () => { sends += 1; return ok(); };
    const same = await runWritePlan({
        targets: [target('1')], execute: true, send, readAfter: async () => ({}),
        readBefore: async () => ({ a: 1 }), atDesired: (t, b) => b.a === 1,
    });
    assert.equal(same.items[0].outcome, 'NO_CHANGE_NEEDED');
    const moved = await runWritePlan({
        targets: [target('1')], execute: true, send, readAfter: async () => ({}),
        readBefore: async () => ({ a: 5 }), atDesired: () => false, conflict: (t, b) => (b.a !== 0 ? `current a is ${b.a}, approved 0` : null),
    });
    assert.equal(moved.items[0].outcome, 'STATE_CONFLICT');
    assert.equal(sends, 0);
});

test('an answer without a verdict: the read-back decides, but it is never a success', async () => {
    const plan = await runWritePlan({
        targets: [target('1')], execute: true,
        send: async () => ({ env: { ok: null, code: null, success: null, message: '' } }),
        readAfter: async () => ({ observed: { a: 1 } }),
    });
    assert.equal(plan.items[0].outcome, 'OBSERVED_DESIRED_STATE');
});

test('compareFields', () => {
    assert.deepEqual(compareFields({ a: 1, b: [1], c: 3 }, { a: 1, b: [2] }), {
        matched: ['a'], mismatched: [{ field: 'b', requested: [1], observed: [2] }], unverified: ['c'],
    });
});

test('an undo hint is shown on the preview row and, once the new object is known, on the executed row; a row that was not read back loses a hint that needed the answer', async () => {
    const undo = (t, after) => (t.id ? `xhs thing --action delete --id ${t.id}` : after?.id ? `xhs thing --action delete --id ${after.id}` : null);
    const pre = await runWritePlan({ targets: [target('5')], execute: false, undo });
    assert.equal(pre.items[0].undo, 'xhs thing --action delete --id 5');
    const preCreate = await runWritePlan({ targets: [target(null)], execute: false, undo });
    assert.equal('undo' in preCreate.items[0], false, 'a create has no id to undo before it is sent');
    const done = await runWritePlan({ targets: [target(null)], execute: true, undo, send: async () => ok({ id: 9 }), readAfter: async () => ({ id: '9', observed: { a: 1 } }) });
    assert.equal(done.items[0].undo, 'xhs thing --action delete --id 9');
    const lost = await runWritePlan({ targets: [target(null)], execute: true, undo, send: async () => { throw new XhsError('OUTCOME_UNKNOWN', 'no answer', { outcomeUnknown: true }); }, readAfter: async () => ({}) });
    assert.equal('undo' in lost.items[0], false);
});

test('report puts what moved on the row; read-back info is carried along and never judged', async () => {
    const plan = await runWritePlan({
        targets: [target('5')], execute: true,
        readBefore: async () => ({ stock: 101 }), send: async () => ok({}),
        readAfter: async () => ({ id: '5', observed: { a: 1 }, info: { log: { newestQuantity: 1 } } }),
        report: (t, before, after) => ({ stock: { before: before.stock, after: after.observed.a } }),
    });
    assert.equal(plan.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(plan.items[0].state, { stock: { before: 101, after: 1 } });
    assert.deepEqual(plan.items[0].readBack.info, { log: { newestQuantity: 1 } });
    const pre = await runWritePlan({ targets: [target('5')], execute: false, report: () => ({ x: 1 }) });
    assert.equal('state' in pre.items[0], false, 'a preview has nothing to report');
});

test('a hint given for the preview is withdrawn when the executed row can no longer give it', async () => {
    const undo = (t, after) => (after ? null : 'xhs thing --undo');
    const pre = await runWritePlan({ targets: [target('5')], execute: false, undo });
    assert.equal(pre.items[0].undo, 'xhs thing --undo');
    const done = await runWritePlan({ targets: [target('5')], execute: true, undo, send: async () => ok({}), readAfter: async () => ({ id: '5', observed: { a: 1 } }) });
    assert.equal('undo' in done.items[0], false, 'the preview\'s hint is not left on a row whose own judgement gives none');
});

test('a recheck hint is given on every uncertain row and on no clean one: the next step is a read, never a second send', async () => {
    const recheck = (t) => `xhs thing --id ${t.id}`;
    const lost = await runWritePlan({ targets: [target('1')], execute: true, recheck, send: async () => { throw new XhsError('OUTCOME_UNKNOWN', 'no answer', { outcomeUnknown: true }); }, readAfter: async () => ({}) });
    assert.deepEqual([lost.items[0].outcome, lost.items[0].recheck], ['INDETERMINATE', 'xhs thing --id 1']);
    const odd = await runWritePlan({ targets: [target('2', { a: 1, b: 2 })], execute: true, recheck, send: async () => ok(), readAfter: async () => ({ id: '2', observed: { a: 1 } }) });
    assert.deepEqual([odd.items[0].outcome, odd.items[0].recheck], ['ACCEPTED_UNVERIFIED', 'xhs thing --id 2']);
    const clean = await runWritePlan({ targets: [target('3')], execute: true, recheck, send: async () => ok(), readAfter: async () => ({ id: '3', observed: { a: 1 } }) });
    assert.equal('recheck' in clean.items[0], false);
    const failed = await runWritePlan({ targets: [target('4')], execute: true, recheck, send: async () => ({ env: { ok: false, code: -1, success: false, message: 'no' } }), readAfter: async () => ({}) });
    assert.equal('recheck' in failed.items[0], false, 'a refused write changed nothing: there is nothing to recheck');
    const pre = await runWritePlan({ targets: [target('5')], execute: false, recheck });
    assert.equal('recheck' in pre.items[0], false);
});

test('the row shows the request that went out: a read before the send may settle it (the target\'s request is replaced), and the row follows', async () => {
    const t = target('x');
    const sent = [];
    const plan = await runWritePlan({
        targets: [t], execute: true,
        preview: (tg) => ({ method: tg.request.method, url: tg.request.url, ...(tg.request.body ? { body: JSON.parse(tg.request.body) } : {}) }),
        readBefore: async (tg) => { tg.request = { method: 'POST', url: 'https://x/y', body: '{"id":4242}' }; return {}; },
        send: async (tg) => { sent.push(tg.request); return { env: { ok: true, success: true, code: 0, message: 'ok' } }; },
        readAfter: async () => ({ observed: { a: 1 } }),
    });
    assert.deepEqual(plan.items[0].request, { method: 'POST', url: 'https://x/y', body: { id: 4242 } });
    assert.equal(sent[0].body, '{"id":4242}');
    const preview = await runWritePlan({ targets: [target('y')], execute: false, preview: (tg) => ({ shown: tg.request.url }) });
    assert.deepEqual(preview.items[0].request, { shown: 'https://x/y' });
});

test('an answer that is ok but names this object in a failure row: the object is read back all the same — not at the requested state → FAILED with the platform\'s words and the read-back; at the requested state → OBSERVED_DESIRED_STATE with the undo; a read-back that fails → FAILED saying it is not known', async () => {
    const answer = { env: { ok: true, success: true, code: 0, message: '成功' }, data: { failData: [{ id: 'x', message: 'no' }] } };
    const refusal = (t, a) => (a.data.failData.length ? `${a.data.failData[0].id}: ${a.data.failData[0].message}` : null);
    let reads = 0;
    const notReached = await runWritePlan({
        targets: [target('x')], execute: true, send: async () => answer, refusal, undo: () => 'xhs back',
        readAfter: async () => { reads += 1; return { observed: { a: 2 } }; },
    });
    const a = notReached.items[0];
    assert.deepEqual([a.outcome, reads, notReached.summary.counts.FAILED, 'undo' in a], ['FAILED', 1, 1, false]);
    assert.match(a.detail, /refused the object: x: no; the read-back shows the requested state was not reached/);
    assert.deepEqual(a.readBack.mismatched, [{ field: 'a', requested: 1, observed: 2 }]);
    const reached = await runWritePlan({
        targets: [target('y')], execute: true, send: async () => answer, refusal, undo: () => 'xhs back',
        readAfter: async () => ({ observed: { a: 1 } }),
    });
    const b = reached.items[0];
    assert.deepEqual([b.outcome, b.undo, reached.summary.overall], ['OBSERVED_DESIRED_STATE', 'xhs back', 'UNCERTAIN']);
    assert.match(b.detail, /reported a failure for the object \(x: no\), yet the read-back shows the requested state/);
    const unreadable = await runWritePlan({
        targets: [target('z')], execute: true, send: async () => answer, refusal,
        readAfter: async () => { throw new Error('boom'); },
    });
    assert.equal(unreadable.items[0].outcome, 'FAILED');
    assert.match(unreadable.items[0].detail, /read-back failed \(boom\), so whether anything changed is not known/);
    const clean = await runWritePlan({
        targets: [target('w')], execute: true,
        send: async () => ({ env: { ok: true, success: true, code: 0, message: '成功' }, data: { failData: [] } }),
        refusal: (t, a) => (a.data.failData.length ? 'x' : null),
        readAfter: async () => ({ observed: { a: 1 } }),
    });
    assert.equal(clean.items[0].outcome, 'VERIFIED_SUCCESS');
});

test('the row names the keys of the answer\'s data (never the values): a task id or a failure list shows up even when nothing reads it', async () => {
    const plan = await runWritePlan({
        targets: [target('x')], execute: true,
        send: async () => ({ env: { ok: true, success: true, code: 0, message: '成功' }, data: { taskId: 'SECRET-TASK', failData: [], zeta: 1 } }),
        readAfter: async () => ({ observed: { a: 1 } }),
    });
    assert.deepEqual(plan.items[0].answer.dataKeys, ['failData', 'taskId', 'zeta']);
    assert.equal(JSON.stringify(plan).includes('SECRET-TASK'), false);
    const none = await runWritePlan({ targets: [target('y')], execute: true, send: async () => ({ env: { ok: true, success: true, code: 0, message: '成功' }, data: undefined }), readAfter: async () => ({ observed: { a: 1 } }) });
    assert.equal('dataKeys' in none.items[0].answer, false);
});

test('settle: a read-back that lags the write is read again (reads only) until it is at the requested state; the write is sent once; the last read decides', async () => {
    const run = async (staleReads, settle) => {
        let sends = 0;
        let reads = 0;
        const sleeps = [];
        const plan = await runWritePlan({
            targets: [target('x')], execute: true, settle, sleep: async (ms) => { sleeps.push(ms); },
            send: async () => { sends += 1; return ok(); },
            readAfter: async () => { reads += 1; return { observed: { a: reads > staleReads ? 1 : 0 } }; },
        });
        return { plan, sends, reads, sleeps, row: plan.items[0] };
    };
    const lag = await run(2, { attempts: 4, delayMs: 2000 });
    assert.deepEqual([lag.row.outcome, lag.sends, lag.reads, lag.sleeps, lag.row.readBack.reads], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000], 3]);
    const fresh = await run(0, { attempts: 4, delayMs: 2000 });
    assert.deepEqual([fresh.row.outcome, fresh.reads, fresh.sleeps, 'reads' in fresh.row.readBack], ['VERIFIED_SUCCESS', 1, [], false]);
    const never = await run(99, { attempts: 3, delayMs: 500 });
    assert.deepEqual([never.row.outcome, never.sends, never.reads, never.sleeps, never.row.readBack.reads], ['ACCEPTED_UNVERIFIED', 1, 4, [500, 500, 500], 4]);
    const off = await run(2, undefined);
    assert.deepEqual([off.row.outcome, off.reads, off.sleeps], ['ACCEPTED_UNVERIFIED', 1, []]);
});

test('failure hook: what the platform said beyond its words is shown on the row (its text at the end of the detail, its fields added) and never changes the outcome or overwrites a field the row has', async () => {
    const dialogBody = { code: 7, success: false, data: { reject_dialog: { title: '二次确认' } } };
    const no = { env: { ok: false, code: 7, success: false, message: 'please confirm', json: dialogBody } };
    const hook = (t, a) => ({ detail: `[dialog: ${a.env.json.data.reject_dialog.title}]`, platformDialog: { title: a.env.json.data.reject_dialog.title }, outcome: 'VERIFIED_SUCCESS', request: 'x' });
    let reads = 0;
    const plan = await runWritePlan({ targets: [target('1')], execute: true, failure: hook, send: async () => no, readAfter: async () => { reads += 1; return {}; } });
    const row = plan.items[0];
    assert.equal(row.outcome, 'FAILED');
    assert.equal(row.detail, 'the platform said no: please confirm [dialog: 二次确认]');
    assert.deepEqual(row.platformDialog, { title: '二次确认' });
    assert.notEqual(row.request, 'x', 'a field the row already has is not overwritten');
    assert.equal(reads, 0, 'a top-level no is not read back');
    // a hook that answers nothing (or a non-object) changes nothing
    for (const none of [() => null, () => undefined, () => 'text']) {
        const p = await runWritePlan({ targets: [target('2')], execute: true, failure: none, send: async () => no, readAfter: async () => ({}) });
        assert.equal(p.items[0].detail, 'the platform said no: please confirm');
        assert.equal('platformDialog' in p.items[0], false);
    }
    // without a hook nothing is added
    const bare = await runWritePlan({ targets: [target('3')], execute: true, send: async () => no, readAfter: async () => ({}) });
    assert.equal(bare.items[0].detail, 'the platform said no: please confirm');
});

test('failure hook: the failure row of an ok answer (a refusal) shows it too — read back all the same, the outcome decided by the read-back', async () => {
    const withFailure = { env: { ok: true, success: true, code: 0, message: '成功', json: { data: { failData: [{ id: 'x', message: 'no' }], reject_dialog: { title: 'T' } } } }, data: { failData: [{ id: 'x', message: 'no' }] } };
    const refusal = (t, a) => (a.data.failData.length ? 'x: no' : null);
    const failure = (t, a) => ({ detail: `[title ${a.env.json.data.reject_dialog.title}]`, platformDialog: true });
    const notReached = await runWritePlan({ targets: [target('1')], execute: true, refusal, failure, send: async () => withFailure, readAfter: async () => ({ observed: { a: 2 } }) });
    assert.equal(notReached.items[0].outcome, 'FAILED');
    assert.match(notReached.items[0].detail, /requested state was not reached \[title T\]$/);
    assert.equal(notReached.items[0].platformDialog, true);
    const reached = await runWritePlan({ targets: [target('2')], execute: true, refusal, failure, send: async () => withFailure, readAfter: async () => ({ observed: { a: 1 } }) });
    assert.equal(reached.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(reached.items[0].platformDialog, true);
    const unreadable = await runWritePlan({ targets: [target('3')], execute: true, refusal, failure, send: async () => withFailure, readAfter: async () => { throw new Error('boom'); } });
    assert.equal(unreadable.items[0].outcome, 'FAILED');
    assert.match(unreadable.items[0].detail, /read-back failed \(boom\).* \[title T\]$/);
    // a clean ok answer: the hook is not asked
    let asked = 0;
    const clean = await runWritePlan({ targets: [target('4')], execute: true, failure: () => { asked += 1; return null; }, send: async () => ok(), readAfter: async () => ({ observed: { a: 1 } }) });
    assert.equal(clean.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(asked, 0);
});

test('success true next to a code never seen with success (the page reads code 100 as a success with the platform\'s words) is not a "no": the object is read back and the read-back decides; an inner failure or success false is still FAILED without a read-back', async () => {
    const answer = (env) => ({ env: { code: 100, success: true, message: '发货成功', innerOk: null, ...env, ok: false } });
    let reads = 0;
    const read = (observed) => async () => { reads += 1; return { observed }; };
    const reached = await runWritePlan({ targets: [target('1')], execute: true, send: async () => answer({}), readAfter: read({ a: 1 }) });
    assert.equal(reached.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(reached.items[0].detail, /said success with code 100 \(发货成功\), a code not seen with success; the read-back decides/);
    const notReached = await runWritePlan({ targets: [target('2')], execute: true, send: async () => answer({}), readAfter: read({ a: 2 }) });
    assert.equal(notReached.items[0].outcome, 'INDETERMINATE');
    assert.equal(planExitCode(notReached), EXIT.FAILURE);
    assert.equal(reads, 2, 'both were read back');
    const unreadable = await runWritePlan({ targets: [target('3')], execute: true, send: async () => answer({}), readAfter: async () => { throw new Error('boom'); } });
    assert.equal(unreadable.items[0].outcome, 'INDETERMINATE');
    reads = 0;
    for (const env of [{ success: false }, { success: true, innerOk: false }]) {
        const no = await runWritePlan({ targets: [target('4')], execute: true, send: async () => answer(env), readAfter: read({ a: 1 }) });
        assert.equal(no.items[0].outcome, 'FAILED', JSON.stringify(env));
        assert.match(no.items[0].detail, /^the platform said no/);
    }
    assert.equal(reads, 0, 'a "no" is not read back');
});

test('what the row keeps of the answer and the read-back: data keys only for an object, a target id only when the read-back names one, `reads` from the second read, an empty hook text adds nothing', async () => {
    const answerWith = (data) => ({ env: { ok: true, code: 0, success: true, message: '成功' }, data });
    for (const data of ['text', ['a'], 5, null, undefined]) {
        const plan = await runWritePlan({ targets: [target('1')], execute: true, send: async () => answerWith(data), readAfter: async () => ({ observed: { a: 1 } }) });
        assert.equal('dataKeys' in plan.items[0].answer, false, JSON.stringify(data));
    }
    const noId = await runWritePlan({ targets: [target('2')], execute: true, send: async () => answerWith({}), readAfter: async () => ({ observed: { a: 1 } }) });
    assert.equal(noId.items[0].targetId, '2', 'no id in the read-back: the target\'s own id stays (not the text "undefined")');
    const created = await runWritePlan({ targets: [target(null)], execute: true, send: async () => answerWith({}), readAfter: async () => ({ observed: { a: 1 } }) });
    assert.equal(created.items[0].targetId, null, 'a create the read-back did not name: no id (not the text "undefined")');
    const nullId = await runWritePlan({ targets: [target(null)], execute: true, send: async () => answerWith({}), readAfter: async () => ({ id: null, observed: { a: 1 } }) });
    assert.equal(nullId.items[0].targetId, null);
    // exactly one re-read: `reads` is 2 (shown from the second read on)
    let reads = 0;
    const lag1 = await runWritePlan({
        targets: [target('4')], execute: true, settle: { attempts: 3, delayMs: 1 }, sleep: async () => {},
        send: async () => answerWith({}), readAfter: async () => { reads += 1; return { observed: { a: reads > 1 ? 1 : 0 } }; },
    });
    assert.deepEqual([lag1.items[0].outcome, lag1.items[0].readBack.reads], ['VERIFIED_SUCCESS', 2]);
    const once = await runWritePlan({ targets: [target('5')], execute: true, send: async () => answerWith({}), readAfter: async () => ({ observed: { a: 1 } }) });
    assert.equal('reads' in once.items[0].readBack, false);
    // a text that is empty or not text adds nothing to the failure row
    const no = { env: { ok: false, code: 7, success: false, message: 'no' } };
    for (const detail of ['', 5, null, undefined]) {
        const p = await runWritePlan({ targets: [target('6')], execute: true, failure: () => ({ detail, extra: 1 }), send: async () => no, readAfter: async () => ({}) });
        assert.equal(p.items[0].detail, 'the platform said no: no', JSON.stringify(detail));
        assert.equal(p.items[0].extra, 1);
    }
});

test('a stop condition met while the object is read back (a login that ended, a closed browser) ends the run: the targets after it are not sent', async () => {
    const answer = { env: { ok: true, code: 0, success: true, message: '成功' } };
    for (const err of [new XhsError('SESSION_EXPIRED', 'login', { exitCode: EXIT.AUTH }), new XhsError('CDP_UNREACHABLE', 'no browser'), new XhsError('CDP_CLOSED', 'closed'), new XhsError('RISK_CONTROL', 'captcha')]) {
        let sends = 0;
        const plan = await runWritePlan({
            targets: [target('1'), target('2')], execute: true,
            send: async () => { sends += 1; return answer; }, readAfter: async () => { throw err; },
        });
        assert.equal(sends, 1, err.code);
        assert.equal(plan.items[1].notSent, true, err.code);
        assert.equal(plan.stopped.code, err.code);
    }
    // another read error is that row's alone: the next target is still sent
    let sends = 0;
    const plan = await runWritePlan({
        targets: [target('1'), target('2')], execute: true,
        send: async () => { sends += 1; return answer; }, readAfter: async () => { throw new Error('boom'); },
    });
    assert.equal(sends, 2);
    assert.equal(plan.stopped, null);
});

test('a read-back that fails keeps what the command knew (opt-in through err.partial): the id the task named, the notes, the way back; a command that does not opt in is unchanged', async () => {
    const boom = (partial) => async () => { const e = new Error('connection lost'); if (partial) e.partial = partial; throw e; };
    const send = async () => ok({ taskId: 'TASK-1' });
    const opted = await runWritePlan({
        targets: [target('x')], execute: true, send,
        readAfter: boom({ id: 'NEW1', notes: ['the task named the item'], info: { taskId: 'TASK-1' } }),
        undo: (t, after) => (after?.id ? `delete ${after.id}` : null), report: (t, before, after) => (after ? { seen: after.id } : null),
    });
    const it = opted.items[0];
    assert.deepEqual([it.outcome, it.targetId, it.undo, it.state], ['ACCEPTED_UNVERIFIED', 'NEW1', 'delete NEW1', { seen: 'NEW1' }]);
    assert.deepEqual(it.readBack, { notes: ['the task named the item'], info: { taskId: 'TASK-1' } });
    assert.match(it.detail, /sent and accepted, but the read-back failed \(connection lost\)/);

    const plain = await runWritePlan({ targets: [target('y')], execute: true, send, readAfter: boom(null), undo: (t, after) => (after ? 'undo!' : null), report: (t, before, after) => (after ? { x: 1 } : null) });
    for (const k of ['undo', 'state', 'readBack']) assert.equal(k in plain.items[0], false, `${k}: not opted in, as before`);
    assert.equal(plain.items[0].targetId, 'y', 'the target\'s own id stays');

    // an undo or a report that cannot answer from so little is no answer, not a crash of the run
    const weak = await runWritePlan({ targets: [target('z')], execute: true, send, readAfter: boom({ id: null }), undo: (t, after) => (after ? after.observed.x.y : null), report: (t, before, after) => (after ? after.nope.deep : null) });
    assert.deepEqual([weak.items[0].outcome, 'undo' in weak.items[0], 'state' in weak.items[0], weak.items[0].targetId], ['ACCEPTED_UNVERIFIED', false, false, 'z']);

    // a stop condition still stops the run, with the row's knowledge kept
    const stop = Object.assign(new XhsError('RISK_CONTROL', 'risk check'), { exitCode: EXIT.FAILURE, partial: { id: 'NEW3' } });
    const stopped = await runWritePlan({ targets: [target('s1'), target('s2')], execute: true, send, readAfter: async () => { throw stop; }, undo: (t, after) => (after ? `delete ${after.id}` : null) });
    assert.deepEqual([stopped.items[0].targetId, stopped.items[0].undo, stopped.items[1].notSent, planExitCode(stopped)], ['NEW3', 'delete NEW3', true, EXIT.FAILURE]);

    // a refused object: the row stays FAILED and the way back is not offered for a refusal that changed nothing
    const refused = await runWritePlan({ targets: [target('r')], execute: true, send, refusal: () => 'the platform said no', readAfter: boom({ id: 'NEW4' }), undo: (t, after) => (after ? 'delete' : null), failure: () => ({ recheck: 'look first' }) });
    assert.deepEqual([refused.items[0].outcome, refused.items[0].targetId, 'undo' in refused.items[0], refused.items[0].recheck], ['FAILED', 'NEW4', false, 'look first']);
});

test('an auxiliary read that met a stop condition (after.stop) ends the run once the row is made from what was read; a stop that is not a stop condition does not', async () => {
    for (const [err, ends] of [
        [new XhsError('SESSION_EXPIRED', 'login', { exitCode: EXIT.AUTH }), true], [new XhsError('RISK_CONTROL', 'captcha'), true], [new XhsError('CDP_UNREACHABLE', 'no browser'), true],
        [new XhsError('PLATFORM_ERROR', 'the platform said no'), false], [new Error('boom'), false],
    ]) {
        let sends = 0;
        const plan = await runWritePlan({
            targets: [target('1'), target('2')], execute: true, send: async () => { sends += 1; return ok({}); },
            readAfter: async () => ({ id: 'N', observed: {}, notes: ['read so far'], stop: err }),
        });
        assert.equal(sends, ends ? 1 : 2, err.code ?? err.message);
        assert.equal(plan.items[0].targetId, 'N', 'the row is made from what was read');
        assert.deepEqual(plan.items[0].readBack.notes, ['read so far']);
        assert.equal(plan.stopped === null, !ends, err.code ?? err.message);
        assert.equal(plan.items[1].notSent === true, ends, 'the targets after a stop are not sent');
    }
});

test('err.partial is read only when it is an object: a text or a number on an error is not what the command knew', async () => {
    const send = async () => ok({ taskId: 'TASK-1' });
    for (const partial of ['some text', 5, true]) {
        const plan = await runWritePlan({
            targets: [target('p')], execute: true, send, undo: (t, after) => (after ? 'undo!' : null), report: (t, before, after) => (after ? { x: 1 } : null),
            readAfter: async () => { const e = new Error('connection lost'); e.partial = partial; throw e; },
        });
        for (const k of ['undo', 'state', 'readBack']) assert.equal(k in plan.items[0], false, `${JSON.stringify(partial)}: ${k}`);
        assert.equal(plan.items[0].targetId, 'p');
    }
});

