import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as asyncTaskStatus from '../src/commands/qianchuan/async-task-status.mjs';
import {
    ASYNC_PATHS, TASK_OPT_LABELS, TASK_OPT_TYPES, TASK_STATUS, asyncSubmitBody, submittedTaskId, taskEntry, tasksFrom,
} from '../src/commands/qianchuan/async-common.mjs';
import { CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan async-task-status` (QC-18): the poll of the plan table's task notice. GRADE B — no answer of get-task-by-ids was ever captured,
// so every answer here is built from what the page's own code reads (data.data as a map from task id to { taskStatus, batchTaskProcessNum,
// taskType }). Every id, number and word below is made up; each field of a task has ITS OWN value so a projection that reads the wrong field
// cannot pass.

const COMMANDS = { qianchuan: { 'async-task-status': asyncTaskStatus } };
const PATH = '/ad/api/tool/v1/task/center/get-task-by-ids';
const A = '7300000000000000011';
const B = '7300000000000000012';
const C = '7300000000000000013';

const task = (over = {}) => ({ taskStatus: 2, batchTaskProcessNum: { success: '11', failed: '3', total: '14' }, taskType: { objectType: 1, optType: 5 }, ...over });
const answer = (map) => ({ status_code: 0, message: 'success', data: { data: map } });
const run = (argv, fake) => runWith(['qianchuan', 'async-task-status', ...argv], fake, COMMANDS);

test('the fixtures tell their fields apart: no two fields of the task fixture hold the same value, so a projection that reads the wrong field cannot pass', () => {
    const t = task();
    const values = [t.taskStatus, ...Object.values(t.batchTaskProcessNum).map(Number), ...Object.values(t.taskType)];
    assert.equal(new Set(values).size, values.length, JSON.stringify(values));
    const running = task({ taskStatus: 1, batchTaskProcessNum: { success: '4', failed: '0', total: '12' }, taskType: { objectType: 2, optType: 3 } });
    const others = [running.taskStatus, ...Object.values(running.batchTaskProcessNum).map(Number), ...Object.values(running.taskType)];
    assert.equal(new Set(others).size, others.length, JSON.stringify(others));
});

test('the request is the notice\'s poll: GET get-task-by-ids with the ids comma-joined and the account, nothing else', async () => {
    const fake = fakeTransport(() => answer({ [A]: task(), [B]: task({ taskStatus: 1, batchTaskProcessNum: { success: '4', failed: '0', total: '12' }, taskType: { objectType: 2, optType: 3 } }) }));
    const r = await run(['--id', `${A},${B}`], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), PATH);
    assert.deepEqual(queryOf(req), { ids: `${A},${B}`, aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion });
    assert.equal(req.body, null);
    assertClosed(fake);
});

test('the projection reads each field from its own place: status, type, operation, counters and the page\'s three predicates', async () => {
    const fake = fakeTransport(() => answer({
        [A]: task(),
        [B]: task({ taskStatus: 1, batchTaskProcessNum: { success: '4', failed: '0', total: '12' }, taskType: { objectType: 2, optType: 3 } }),
        [C]: task({ batchTaskProcessNum: { success: 0, failed: 6, total: 6 }, taskType: { objectType: 5, optType: 29 } }),
    }));
    const r = await run(['--id', `${A},${B},${C}`], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.requested, res.found, res.missing, res.running, res.done], [3, 3, [], [B], [A, C]]);
    const [a, b, c] = res.tasks;
    assert.deepEqual(a, {
        id: A, found: true, status: { code: 2, name: 'DONE' }, objectType: { code: 1, name: 'AD', label: '计划' }, operation: { code: 5, name: 'UPDATE_BUDGET', label: '修改预算' },
        succeeded: 11, failed: 3, total: 14, allSucceeded: false, hasFailures: true, allFailed: false, running: false, done: true,
    });
    assert.deepEqual([b.status, b.objectType, b.operation, b.succeeded, b.failed, b.total], [{ code: 1, name: 'RUNNING' }, { code: 2, name: 'CAMPAIGN', label: '计划组' }, { code: 3, name: 'DELETE', label: '删除' }, 4, 0, 12]);
    assert.deepEqual([b.running, b.done, b.allSucceeded, b.hasFailures, b.allFailed], [true, false, null, null, null], 'a running task has no verdict yet');
    assert.deepEqual([c.objectType, c.operation], [{ code: 5, name: 'DeleteInefficientPlan', label: '低效计划' }, { code: 29, name: 'BatchDeleteInefficientPlan', label: '删除' }]);
    assert.deepEqual([c.allSucceeded, c.hasFailures, c.allFailed], [false, true, true]);
    assert.match(res.evidence.grade, /B/);
    assertClosed(fake);
});

test('the page\'s predicates as a truth table: done and all succeeded / partly failed / all failed / no failure count / a running task', () => {
    const t = (status, success, failed, total) => taskEntry('1', { taskStatus: status, batchTaskProcessNum: { success, failed, total } }, 'x');
    const flags = (e) => [e.allSucceeded, e.hasFailures, e.allFailed];
    assert.deepEqual(flags(t(2, '4', '0', '4')), [true, false, false]);
    assert.deepEqual(flags(t(2, '3', '1', '4')), [false, true, false]);
    assert.deepEqual(flags(t(2, '0', '4', '4')), [false, true, true]);
    assert.deepEqual(flags(t(2, '2', '1', '4')), [false, true, false], 'counters that do not add up are not hidden: not all succeeded');
    assert.deepEqual(flags(t(1, '4', '0', '4')), [null, null, null]);
    // a DONE task that counted NOTHING (0 of 0) is no "all succeeded": the page's two predicates disagree about it (the notice's `succNum === totalNum` reads it as success, the completion
    // callback's `totalNum > 0 && succNum === totalNum` as failed — uni-pmc index~9 @41125 and @43822), so the flag is null (unknown), not true; nothing else about 0 of 0 changes
    assert.deepEqual(flags(t(2, '0', '0', '0')), [null, false, false]);
    assert.deepEqual(flags(t(2, 0, 0, 0)), [null, false, false]);
    assert.deepEqual(flags(t(2, '1', '0', '1')), [true, false, false], 'a task that counted one plan and succeeded is still all succeeded');
    const noCounts = taskEntry('1', { taskStatus: 2 }, 'x');
    assert.deepEqual([noCounts.succeeded, noCounts.failed, noCounts.total, ...flags(noCounts)], [null, null, null, null, null, null], 'a counter the platform left out is null, not 0');
});

test('a task the answer does not carry is found:false (unknown), not done and not failed; the rest is still read', async () => {
    const fake = fakeTransport(() => answer({ [A]: task() }));
    const r = await run(['--id', `${A},${B}`], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.found, res.missing, res.done, res.running], [1, [B], [A], []]);
    assert.deepEqual(res.tasks[1], { id: B, found: false });
    // ... and an answer that carries none of them is a legitimate "nothing found", not a shape error
    const none = fakeTransport(() => answer({}));
    const r2 = await run(['--id', A], none);
    assert.equal(r2.code, 0, r2.err);
    assert.deepEqual([r2.json().found, r2.json().missing], [0, [A]]);
});

test('codes outside the page\'s enumerations keep their number and have no name; a code sent as a string of digits is read, a name is never guessed', async () => {
    const fake = fakeTransport(() => answer({ [A]: task({ taskStatus: 7, taskType: { objectType: '4', optType: 99 } }) }));
    const r = await run(['--id', A], fake);
    assert.equal(r.code, 0, r.err);
    const t = r.json().tasks[0];
    assert.deepEqual(t.status, { code: 7, name: null });
    assert.deepEqual(t.objectType, { code: 4, name: 'AssistTask', label: '任务' });
    // code 3 is named by the shared typings only (AwemeUid): a name, no text; a code nobody names keeps its number
    const aweme = fakeTransport(() => answer({ [A]: task({ taskType: { objectType: 3, optType: 1 } }) }));
    assert.deepEqual((await run(['--id', A], aweme)).json().tasks[0].objectType, { code: 3, name: 'AwemeUid', label: null });
    const unknown = fakeTransport(() => answer({ [A]: task({ taskType: { objectType: 77, optType: 1 } }) }));
    assert.deepEqual((await run(['--id', A], unknown)).json().tasks[0].objectType, { code: 77, name: null, label: null });
    assert.deepEqual(t.operation, { code: 99, name: null, label: null });
    assert.deepEqual([t.running, t.done], [false, false]);
    // REVIVE_AD (10) is in the enum but has no text of its own
    assert.deepEqual([TASK_OPT_TYPES[10], TASK_OPT_LABELS[10]], ['REVIVE_AD', undefined]);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no tasks": data / data.data / an entry / taskStatus / a counter / a stranger task', async () => {
    const good = task();
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is a list': { status_code: 0, message: 'ok', data: [] },
        'data.data missing': { status_code: 0, message: 'ok', data: {} },
        'data.data is a list': { status_code: 0, message: 'ok', data: { data: [] } },
        'data.data is null': { status_code: 0, message: 'ok', data: { data: null } },
        'data.data is a string': { status_code: 0, message: 'ok', data: { data: 'none' } },
        'entry is null': answer({ [A]: null }),
        'entry is a list': answer({ [A]: [] }),
        'taskStatus missing': answer({ [A]: { ...good, taskStatus: undefined } }),
        'taskStatus is text': answer({ [A]: { ...good, taskStatus: 'DONE' } }),
        'taskStatus is a float': answer({ [A]: { ...good, taskStatus: 1.5 } }),
        'process is a list': answer({ [A]: { ...good, batchTaskProcessNum: [] } }),
        'counter is text': answer({ [A]: { ...good, batchTaskProcessNum: { success: 'many', failed: '0', total: '1' } } }),
        'counter is negative': answer({ [A]: { ...good, batchTaskProcessNum: { success: -1, failed: 0, total: 1 } } }),
        'counter is a float': answer({ [A]: { ...good, batchTaskProcessNum: { success: 1.5, failed: 0, total: 2 } } }),
        'counter is an object': answer({ [A]: { ...good, batchTaskProcessNum: { success: {}, failed: 0, total: 1 } } }),
        'type is a string': answer({ [A]: { ...good, taskType: 'ad' } }),
        'type code is text': answer({ [A]: { ...good, taskType: { objectType: 'ad', optType: 2 } } }),
        'a task nobody asked for': answer({ [A]: good, [B]: good }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run(['--id', A], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', `${label}: no result was printed`);
        assert.equal(fake.sent.length, 1, label);
        assertClosed(fake, label);
    }
});

test('a key like __proto__ or constructor in the map is a stranger (the map is read with own keys only), and can never be the requested id', async () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
        const text = `{"status_code":0,"message":"ok","data":{"data":{"${A}":{"taskStatus":2},${JSON.stringify(key)}:{"taskStatus":2}}}}`;
        const fake = fakeTransport(() => text);
        const r = await run(['--id', A], fake);
        assert.equal(r.code, 1, key);
        assert.match(r.err, /SCHEMA_MISMATCH.*that was not asked for/, key);
        assertClosed(fake, key);
    }
    // an id that the map merely inherits (not an own key) is missing, never found
    const fake = fakeTransport(() => answer({}));
    const r = await run(['--id', A], fake);
    assert.equal(r.json().tasks[0].found, false);
});

test('a platform business error passes through with its code and words (exit 1); a login answer is 77; a wall is 76; each with one request and the transport closed', async () => {
    const refused = fakeTransport(() => ({ status_code: 40001, message: '任务不存在或无权查看' }));
    const r1 = await run(['--id', A], refused);
    assert.equal(r1.code, 1);
    assert.match(r1.err, /PLATFORM_ERROR/);
    assert.match(r1.err, /40001/);
    assert.match(r1.err, /任务不存在或无权查看/);
    assertClosed(refused);
    const login = fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    const r2 = await run(['--id', A], login);
    assert.equal(r2.code, 77);
    assertClosed(login);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    const r3 = await run(['--id', A], wall);
    assert.equal(r3.code, 76);
    assert.equal(wall.sent.length, 1, 'a wall stops: nothing is retried');
    assertClosed(wall);
});

test('usage errors happen before any transport is made: no --id, a bad id, a repeated id, too many ids, a bad --aavid', async () => {
    const many = Array.from({ length: asyncTaskStatus.MAX_TASK_IDS + 1 }, (_, i) => String(7300000000000000100n + BigInt(i))).join(',');
    for (const argv of [[], ['--id', ''], ['--id', 'abc'], ['--id', '007'], ['--id', '0'], ['--id', `${A},${A}`], ['--id', 'constructor'], ['--id', many], ['--id', A, '--aavid', 'x1'], ['--id', A, '--bogus']]) {
        const fake = fakeTransport(() => answer({}));
        const r = await run(argv, fake);
        assertRefusedEarly(r, fake, argv.join(' '));
    }
});

test('--raw keeps the platform\'s entry of each task untouched (and null for a task it did not carry)', async () => {
    const entry = task({ extra: { kept: true } });
    const fake = fakeTransport(() => answer({ [A]: entry }));
    const r = await run(['--id', `${A},${B}`, '--raw'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().tasks, [{ id: A, found: true, raw: entry }, { id: B, found: false, raw: null }]);
    // --raw only changes what is returned, not whether the answer is checked
    const bad = fakeTransport(() => answer({ [A]: { taskStatus: 'x' } }));
    const r2 = await run(['--id', A, '--raw'], bad);
    assert.equal(r2.code, 1);
});

test('over HTTP the same request goes through fetch; a 200 with an empty body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer({ [A]: task() }));
    const r = await httpRun(['qianchuan', 'async-task-status', '--id', A, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(url.pathname, PATH);
    assert.deepEqual(Object.fromEntries(url.searchParams), { ids: A, aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion });
    assert.equal(r.json().tasks[0].id, A);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'async-task-status', '--id', A, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH/);
    assert.match(r2.err, /0 bytes/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

// ---------------------------------------------------------------------------------------------------------------------
// The submit side is a DESIGN in this round: its two builders are pure and tested against the page's own code.

test('DESIGN: the async submit bodies are the batch bar\'s — forceAsync only above ten plans, isPause only on the pause, adId per plan', () => {
    const ids = Array.from({ length: 11 }, (_, i) => String(1000000000000000001n + BigInt(i)));
    const pause = asyncSubmitBody(ids, 'pause');
    assert.equal(pause.path, ASYNC_PATHS.optStatus);
    assert.equal(pause.path, '/ad/ecom/marketing/api/v1/promotion/batch_update_ad_opt_status');
    assert.deepEqual(pause.body.adsData[0], { adId: ids[0], isPause: true });
    assert.equal(pause.body.forceAsync, true);
    assert.deepEqual(Object.keys(pause.body), ['forceAsync', 'adsData']);
    assert.deepEqual(asyncSubmitBody(ids, 'start').body.adsData[10], { adId: ids[10], isPause: false });
    const del = asyncSubmitBody(ids, 'delete');
    assert.equal(del.path, '/ad/ecom/marketing/api/v1/promotion/batch_delete_ad');
    assert.deepEqual(del.body.adsData[3], { adId: ids[3] }, 'a delete carries no isPause');
    assert.equal(asyncSubmitBody(ids.slice(0, 10), 'delete').body.forceAsync, false, 'ten plans are the synchronous line');
    assert.equal(asyncSubmitBody(ids.slice(0, 11), 'delete').body.forceAsync, true);
    assert.throws(() => asyncSubmitBody([], 'pause'), TypeError);
    assert.throws(() => asyncSubmitBody(ids, 'remove'), TypeError);
    assert.throws(() => asyncSubmitBody([1], 'pause'), TypeError, 'ids are strings');
});

test('DESIGN: the task id of a submit answer is read as the page reads it — "0", empty and missing mean no task; a number above 2^53 is refused', () => {
    assert.equal(submittedTaskId({ taskId: '7300000000000000021' }, 'x'), '7300000000000000021');
    for (const none of [{}, { taskId: '0' }, { taskId: '' }, { taskId: null }, { taskId: 0 }, null, 'text']) assert.equal(submittedTaskId(none, 'x'), null, JSON.stringify(none));
    assert.equal(submittedTaskId({ taskId: 42 }, 'x'), '42');
    assert.throws(() => submittedTaskId({ taskId: 7300000000000000021 }, 'x'), /ID_PRECISION_LOST|too large/);
    assert.throws(() => submittedTaskId({ taskId: 'abc' }, 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => submittedTaskId({ taskId: {} }, 'x'), /SCHEMA_MISMATCH/);
    // a number that is no whole number, or is negative, is not a task id (and is not "too large" either)
    for (const bad of [1.5, -3, NaN, Infinity]) assert.throws(() => submittedTaskId({ taskId: bad }, 'x'), /SCHEMA_MISMATCH/, String(bad));
    assert.deepEqual(TASK_STATUS, { RUNNING: 1, DONE: 2 });
    assert.throws(() => tasksFrom({ data: { data: { x: {} } } }, [A], 'x'), /SCHEMA_MISMATCH/);
});
