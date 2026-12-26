import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    LONG_TASK_HEADER, LONG_TASK_PATHS, longTaskBody, parseSubmitAnswer, parseTaskDetail, pollLongTask, taskDetailSpec, taskVerdict,
} from '../src/ark/long-task.mjs';
import { longTaskCheck } from '../src/write-guard.mjs';
import { runWritePlan } from '../src/write-plan.mjs';

const ok = (data = {}) => ({ env: { ok: true, code: 0, success: true, message: '成功' }, data });
const finished = (result, extra = {}) => ({ task: { id: 'T1', status: 3, result, ...extra } });

test('longTaskBody: the page\'s envelope, the nested keys converted the way the request layer converts them, the fixed alias', () => {
    const body = longTaskBody({
        taskName: 'promotion_active_group', moduleName: 'jpromotion-service-longtask',
        extra: { group_id: 'G1', active: 'offline' },
    });
    assert.deepEqual(body, { task_name: 'promotion_active_group', module_name: 'jpromotion-service-longtask', input: { extra: { group_id: 'G1', active: 'offline' } }, subsystem_alias: 'ark' });
    assert.deepEqual(Object.keys(body), ['task_name', 'module_name', 'input', 'subsystem_alias']);
    const edit = longTaskBody({
        taskName: 'promotion_single_edit', moduleName: 'jpromotion-service-longtask',
        extra: { addTargets: [{ targetId: 'SKU-1', promotionPrice: '19.90' }], startTime: 1700000000, autoRenew: false },
        fileInfo: { fileId: 'F', cloudType: 1, bizName: 'b', scene: 's' },
    });
    assert.deepEqual(edit.input.extra, { add_targets: [{ target_id: 'SKU-1', promotion_price: '19.90' }], start_time: 1700000000, auto_renew: false });
    assert.deepEqual(edit.input.file_info, { file_id: 'F', cloud_type: 1, biz_name: 'b', scene: 's' });
});

test('longTaskBody refuses a name that is not the page\'s kind of name, and an extra that is not an object', () => {
    assert.throws(() => longTaskBody({ taskName: 'PromotionActive', moduleName: 'm', extra: {} }), /snake_case task name/);
    assert.throws(() => longTaskBody({ taskName: 'x', moduleName: 'Bad Module', extra: {} }), /module name/);
    assert.throws(() => longTaskBody({ taskName: 'x', moduleName: 'm', extra: [] }), /extra is an object/);
});

test('taskDetailSpec: GET with the page\'s business header as a [name, value] pair; the id is text of letters and digits', () => {
    const spec = taskDetailSpec('65f0c0ffee0123456789abcd');
    assert.deepEqual(spec, { method: 'GET', query: { task_id: '65f0c0ffee0123456789abcd' }, headers: [['x-subsystem', 'ark']] });
    assert.deepEqual(LONG_TASK_HEADER, ['x-subsystem', 'ark']);
    assert.equal(LONG_TASK_PATHS.detail, '/api/edith/long_task/task/detail');
    assert.equal(LONG_TASK_PATHS.submit, '/api/edith/long_task/task/submit');
    assert.throws(() => taskDetailSpec('a b'), /task id/);
    assert.throws(() => taskDetailSpec(''), /task id/);
    assert.throws(() => taskDetailSpec(12), /task id/);
});

test('parseSubmitAnswer: task_id or taskId, text or a whole number; anything else is a problem to report, not a throw (the write has been sent)', () => {
    assert.deepEqual(parseSubmitAnswer({ task_id: 'abc123' }), { taskId: 'abc123', problem: null });
    assert.deepEqual(parseSubmitAnswer({ taskId: 'abc123' }), { taskId: 'abc123', problem: null });
    assert.deepEqual(parseSubmitAnswer({ task_id: 77 }), { taskId: '77', problem: null });
    assert.equal(parseSubmitAnswer({}).taskId, null);
    assert.match(parseSubmitAnswer({}).problem, /no task id/);
    assert.match(parseSubmitAnswer({ task_id: '' }).problem, /not an id/);
    assert.match(parseSubmitAnswer({ task_id: 1.5 }).problem, /not an id/);
    assert.match(parseSubmitAnswer({ task_id: { a: 1 } }).problem, /not an id/);
    assert.match(parseSubmitAnswer(undefined).problem, /without a data object/);
    assert.match(parseSubmitAnswer([]).problem, /without a data object/);
});

test('parseTaskDetail: the page\'s statuses — 0/1/2 pending, 3 finished, 4 timeout, 5 error', () => {
    for (const status of [0, 1, 2]) assert.equal(parseTaskDetail({ task: { status } }).state, 'pending');
    assert.equal(parseTaskDetail(finished({ success: true, msg: 'Finished' })).state, 'finished');
    assert.equal(parseTaskDetail({ task: { status: 4 } }).state, 'timeout');
    assert.equal(parseTaskDetail({ task: { status: 5, result: { success: false, msg: 'boom' } } }).state, 'error');
});

test('parseTaskDetail: a finished task\'s verdict, the platform\'s words, extra_json parsed (either spelling), the failure file only as a flag and a link kept apart', () => {
    const t = parseTaskDetail(finished({ success: true, msg: 'Finished', extra_json: '{"total":3,"successCount":2,"failCount":1}', file_url: 'https://files.example/failed.xlsx' }));
    assert.deepEqual([t.success, t.message, t.extra, t.hasFailureFile], [true, 'Finished', { total: 3, successCount: 2, failCount: 1 }, true]);
    assert.equal(t.failureFileUrl, 'https://files.example/failed.xlsx');
    const camel = parseTaskDetail(finished({ success: false, msg: 'no', extraJson: '{"a":1}', fileUrl: '' }));
    assert.deepEqual([camel.success, camel.extra, camel.hasFailureFile, camel.failureFileUrl], [false, { a: 1 }, false, null]);
    const bare = parseTaskDetail(finished({ success: true }));
    assert.deepEqual([bare.message, bare.extra, bare.hasFailureFile], [null, null, false]);
});

test('parseTaskDetail: a shape it has no description of is SCHEMA_MISMATCH — nothing is guessed', () => {
    const bad = (data, re) => assert.throws(() => parseTaskDetail(data), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message));
    bad(undefined, /no data object/);
    bad({}, /data\.task is missing/);
    bad({ task: [] }, /data\.task is missing/);
    bad({ task: { status: 'done' } }, /status/);
    bad({ task: { status: 6 } }, /status/);
    bad({ task: { status: 3 } }, /no result/);
    bad({ task: { status: 3, result: { msg: 'x' } } }, /no success/);
    bad({ task: { status: 3, result: { success: 'yes' } } }, /true or false/);
    bad({ task: { status: 3, result: { success: true, msg: 5 } } }, /not text/);
    bad({ task: { status: 3, result: { success: true, extra_json: '{nope' } } }, /not valid JSON/);
    bad({ task: { status: 3, result: { success: true, extra_json: '[1]' } } }, /not an object/);
    bad({ task: { status: 3, result: { success: true, extra_json: 5 } } }, /JSON text/);
    bad({ task: { status: 3, result: { success: true, file_url: 5 } } }, /not text/);
    bad({ task: { status: 3, result: 'ok' } }, /not an object/);
});

test('pollLongTask follows with reads only: pending → pending → finished, the interval between reads, the id each time, never more than maxPolls', async () => {
    const answers = [{ task: { status: 1 } }, { task: { status: 2 } }, finished({ success: true, msg: 'Finished' })];
    const asked = [];
    const slept = [];
    const out = await pollLongTask({ read: async (id) => { asked.push(id); return answers.shift(); }, taskId: 'T1', intervalMs: 250, sleep: async (ms) => { slept.push(ms); } });
    assert.deepEqual([out.state, out.success, out.polls, out.settled], ['finished', true, 3, true]);
    assert.deepEqual(asked, ['T1', 'T1', 'T1']);
    assert.deepEqual(slept, [250, 250]);
});

test('pollLongTask: a task still pending at the cap is reported as not settled (not as failed, not as done); a timeout or an error ends the polling at once', async () => {
    let reads = 0;
    const pending = await pollLongTask({ read: async () => { reads += 1; return { task: { status: 0 } }; }, taskId: 'T', maxPolls: 4, sleep: async () => {} });
    assert.deepEqual([pending.state, pending.settled, pending.polls, reads], ['pending', false, 4, 4]);
    let more = 0;
    const timeout = await pollLongTask({ read: async () => { more += 1; return { task: { status: 4 } }; }, taskId: 'T', sleep: async () => {} });
    assert.deepEqual([timeout.state, timeout.settled, timeout.polls, more], ['timeout', true, 1, 1]);
    const errored = await pollLongTask({ read: async () => ({ task: { status: 5, result: { success: false, msg: 'x' } } }), taskId: 'T', sleep: async () => {} });
    assert.deepEqual([errored.state, errored.settled], ['error', true]);
    await assert.rejects(() => pollLongTask({ read: async () => ({}), taskId: 'T', maxPolls: 0 }), /maxPolls/);
    await assert.rejects(() => pollLongTask({ read: async () => ({ task: { status: 99 } }), taskId: 'T', sleep: async () => {} }), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('taskVerdict: finished and successful → nothing to say; finished but failed, timed out, errored → refused (the plan reads the object back against it); pending → a note, never a failure', () => {
    const task = (o) => ({ status: 3, state: 'finished', success: true, message: 'Finished', extra: null, hasFailureFile: false, failureFileUrl: null, polls: 2, settled: true, ...o });
    assert.deepEqual(taskVerdict(task({})), { refused: null, notes: [] });
    assert.match(taskVerdict(task({ success: false, message: '商品不在活动里' })).refused, /finished unsuccessfully: 商品不在活动里/);
    assert.match(taskVerdict(task({ success: false, hasFailureFile: true })).refused, /file of the rows that failed; it is not downloaded/);
    assert.deepEqual(taskVerdict(task({ hasFailureFile: true })).refused, null);
    assert.match(taskVerdict(task({ hasFailureFile: true })).notes[0], /some rows may not have been applied/);
    assert.match(taskVerdict(task({ state: 'timeout', status: 4, success: null })).refused, /timed out/);
    assert.match(taskVerdict(task({ state: 'error', status: 5, success: false, message: 'x' })).refused, /failed: x/);
    const pending = taskVerdict(task({ state: 'pending', status: 1, success: null, settled: false, polls: 60 }));
    assert.equal(pending.refused, null);
    assert.match(pending.notes[0], /still running after 60 reads.*do not submit again/);
    assert.match(taskVerdict(task({ state: 'pending', status: 1, success: null, polls: 1 })).notes[0], /after 1 read:/);
});

test('longTaskCheck pins the task, the module, the alias and the shape of input; extra decides the rest; a spreadsheet only where the page sends one', () => {
    const check = longTaskCheck({
        taskName: 'promotion_active_group', moduleName: 'jpromotion-service-longtask',
        extra: (e) => (typeof e.group_id === 'string' && ['online', 'offline'].includes(e.active) && Object.keys(e).length === 2 ? null : 'extra must be {group_id, active}'),
    });
    const good = { task_name: 'promotion_active_group', module_name: 'jpromotion-service-longtask', input: { extra: { group_id: 'G', active: 'offline' } }, subsystem_alias: 'ark' };
    assert.equal(check(good), null);
    assert.match(check({ ...good, task_name: 'single_promotion_target_delete' }), /task_name must be "promotion_active_group"/);
    assert.match(check({ ...good, module_name: 'other' }), /module_name must be/);
    assert.match(check({ ...good, subsystem_alias: 'x' }), /subsystem_alias must be "ark"/);
    assert.match(check({ ...good, input: [] }), /input must be an object/);
    assert.match(check({ ...good, input: { extra: { group_id: 'G', active: 'offline' }, file_info: {} } }), /input carries "file_info"/);
    assert.match(check({ ...good, input: { extra: [] } }), /input\.extra must be an object/);
    assert.match(check({ ...good, input: { extra: { group_id: 'G', active: 'pause' } } }), /extra must be \{group_id, active\}/);
    const withFile = longTaskCheck({ taskName: 'a', moduleName: 'b', extra: () => null, fileInfo: true });
    assert.equal(withFile({ task_name: 'a', module_name: 'b', subsystem_alias: 'ark', input: { extra: {}, file_info: {} } }), null);
    assert.match(withFile({ task_name: 'a', module_name: 'b', subsystem_alias: 'ark', input: { extra: {}, other: 1 } }), /input carries "other"/);
});

test('a task that finished unsuccessfully is a refusal found by the read-back: not at the requested state → FAILED with the platform\'s words; at the requested state → OBSERVED_DESIRED_STATE; the write is sent once', async () => {
    const target = (id) => ({ kind: 'promotion-group', id, request: { method: 'POST', url: 'https://x/long_task/task/submit' }, requested: { active: 'offline' } });
    const run = async (observedActive) => {
        let sends = 0;
        const plan = await runWritePlan({
            targets: [target('G1')], execute: true,
            send: async () => { sends += 1; return ok({ task_id: 'T1' }); },
            readAfter: async () => {
                const task = parseTaskDetail(finished({ success: false, msg: '促销活动已结束' }));
                const { refused, notes } = taskVerdict({ ...task, polls: 2, settled: true });
                return { observed: { active: observedActive }, ...(refused ? { refused } : {}), notes };
            },
        });
        return { sends, row: plan.items[0] };
    };
    const notReached = await run('online');
    assert.equal(notReached.sends, 1);
    assert.equal(notReached.row.outcome, 'FAILED');
    assert.match(notReached.row.detail, /refused the object: the task finished unsuccessfully: 促销活动已结束; the read-back shows the requested state was not reached/);
    const reached = await run('offline');
    assert.equal(reached.row.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(reached.row.detail, /yet the read-back shows the requested state/);
});

test('a task that finished well and an object read back at the requested state → VERIFIED_SUCCESS; a task still running → ACCEPTED_UNVERIFIED with the note, never a second send', async () => {
    const target = { kind: 'promotion-group', id: 'G1', request: { method: 'POST', url: 'https://x/long_task/task/submit' }, requested: { active: 'offline' } };
    let sends = 0;
    const good = await runWritePlan({
        targets: [target], execute: true,
        send: async () => { sends += 1; return ok({ task_id: 'T1' }); },
        readAfter: async () => ({ observed: { active: 'offline' }, ...taskVerdict({ ...parseTaskDetail(finished({ success: true, msg: 'Finished' })), polls: 1, settled: true }) }),
    });
    assert.equal(good.items[0].outcome, 'VERIFIED_SUCCESS');
    const running = await runWritePlan({
        targets: [target], execute: true,
        send: async () => { sends += 1; return ok({ task_id: 'T2' }); },
        readAfter: async () => ({ observed: { active: 'offline' }, ...taskVerdict({ ...parseTaskDetail({ task: { status: 1 } }), polls: 60, settled: false }) }),
    });
    assert.equal(running.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(running.items[0].detail, /still running after 60 reads/);
    assert.equal(sends, 2);
});
