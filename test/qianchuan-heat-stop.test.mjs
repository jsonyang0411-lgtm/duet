import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatStop from '../src/commands/qianchuan/heat-stop.mjs';
import { ENDED, NOT_LISTED, batchFinishBody, finishBody, refusedByFlags, stopValue } from '../src/commands/qianchuan/heat-stop.mjs';
import { refusedIdsByFlags } from '../src/commands/qianchuan/heat-tasks-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, CONFIG_PATH, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, OP_PATH, OTHER_SHOP, OTHER_TASK, OVERALL, PRODUCT, SHOP, T1, T2, T3, T4, freshHeat, get, item, liveTasks, makeHeatGo, noSecrets,
    overallHeatConfig, post, sentTo, task, writesOf,
} from './qianchuan-heat-tasks-helpers.mjs';

// The write `qianchuan heat-stop`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport, and the request FIDELITY check — the body equals,
// literally, the one the 调控 tab's row dialog builds (uni-pmc as served 2026-11-25: AdDetailTabs~15 @13430 → index~28 module 117122 @33895 → index~160 module 203714 @10195: POST
// /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID: <task id>, type: 1 }], optType: 6 }, aavid and gfversion in the QUERY only, the request layer's signature headers). It is a
// FINISH (optType 6, Frozen) — not 2 (Pause), not 3 (Delete). The fake answers only in shapes that code reads; nothing of it was ever seen on the wire. Every id and name is made up.

const go = makeHeatGo(heatStop, 'heat-stop');
const ARGS = ['--id', LIVE, '--task', T1];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const READS = [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)];
const listStatus = (r) => sentTo(r, LIST_PATH).map((s) => JSON.parse(s.body).Params.AdFilter.AdStatusFilterType);
const statusOf = (state, id) => state.tasks[LIVE].find((tk) => tk.id === id).adDeliveryType;

test('the help says what it stops, that it cannot be undone, how the answer is judged, and the four availability levels', () => {
    const help = heatStop.help;
    assert.match(help.split('\n')[0], /^dy qianchuan heat-stop — END a 素材追投 task of a 推直播间 plan \(结束调控; it cannot be started again\) \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /「停止后不可恢复」/);
    assert.match(help, /restorable false/);
    assert.match(help, /a 控成本追投 task has a DAILY budget and no end date, so until it is ended it spends up to that budget every day the room is live/);
    assert.match(help, /optType: 6 \} for one task \(the row dialog's body; 6 is the page's\nOperationType\.Frozen\) and \{ OptType: 6, Objects: \[\{ type: 1, objectID: <task id> \}, …\] \} for two to 10 \(the batch bar 「停止」's body/);
    assert.match(help, /the page's dialog says 「操作成功」 even when the platform refused \(status_code not 0\); this command judges status_code AND the flag of every entry/);
    assert.match(help, /\(3\) real execution authorized: NO; \(4\) really run and read back: NO/);
    assert.match(help, /http is refused for this command/);
    for (const flag of ['--id', '--task', '--execute', '--out', '--aavid', '--expect-shop-id']) assert.ok(help.includes(flag), flag);
});

test('usage errors come first, before anything is made or sent', async () => {
    const cases = [
        [[], /--id is required/],
        [['--task', T1], /--id is required/],
        [['--id', LIVE], /--task is required/],
        [['--id', 'x', '--task', T1], /not an id/],
        [['--id', LIVE, '--task', 'abc'], /--task: "abc" is not an id/],
        [['--id', LIVE, '--task', Array.from({ length: 11 }, (_, i) => String(1800000000000000400n + BigInt(i))).join(',')], /at most 10/],
        [['--id', LIVE, '--task', `${T1},${T1}`], /twice|repeated|duplicate/],
        [['--id', LIVE, '--task', `${T1},${LIVE}`], /--task names the plan's own id/],
        [['--id', LIVE, '--task', LIVE], /--task names the plan's own id/],
        [[...ARGS, '--aavid', 'abc'], /--aavid must be digits/],
        [[...ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
        [[...ARGS, '--pause'], /unknown option --pause/],
        [[...ARGS, '--to', 'ended'], /unknown option --to/],
        [[...ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], /--out/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeat(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
    }
});

test('a preview reads only (the plan, the configuration, the list of every status) and prints the request the row\'s 「结束调控」 would send', async () => {
    const state = freshHeat();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, READS);
    assert.deepEqual(listStatus(r), [30], 'every status, the deleted ones included');
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).desiredValue], ['PREVIEW', '调控中 (adDeliveryType 0)', ENDED]);
    assert.match(item(r).detail, new RegExp(`will end 素材追投 task ${T1} of plan <digits> \\(结束调控; it cannot be started again\\)`), 'the write base masks every digit run that is not the target id');
    assert.deepEqual(res.request, { method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { objects: [{ objectID: T1, type: 1 }], optType: 6 } });
    assert.deepEqual([res.to, res.optType, res.restorable], [ENDED, 6, false]);
    assert.deepEqual(res.task, {
        id: T1, name: '测试追投任务A', status: { code: 0, group: 'running', name: '调控中', detail: null }, mode: { code: 0, name: '控成本追投' }, budgetYuan: '300', bidYuan: '30',
        createTimeText: '2026-11-18 19:08:43', finishFlag: { visible: true, editable: true, reason: null },
    });
    assert.deepEqual(res.listing, { total: 1, returned: 1, complete: true, readToEnd: true, status: 'all-including-deleted' });
    assert.deepEqual(JSON.parse(sentTo(r, LIST_PATH)[0].body).Params.AdFilter.AssistTaskFilter.AssistTaskIDs, [T1]);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(statusOf(state, T1), 0, 'nothing changed');
    noSecrets(r);
});

test('REQUEST FIDELITY and a real finish with the identity check: ONE batch_update_operation with the dialog\'s body, then the list read back — VERIFIED_SUCCESS', async () => {
    const state = freshHeat();
    const r = await go([...ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, post(OP_PATH), post(LIST_PATH)]);
    const [finish] = writesOf(r);
    assert.equal(finish.body, `{"objects":[{"objectID":"${T1}","type":1}],"optType":6}`, 'the dialog\'s keys, order and types: the id as text');
    assert.deepEqual(finish.query, { aavid: AAVID, gfversion: '1.0.0.1' });
    assert.ok(!finish.body.includes(AAVID) && !finish.body.includes(LIVE), 'the body names the TASK only; the account is in the query');
    assertSignedPost(finish);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual([item(r).outcome, item(r).observedValue], ['VERIFIED_SUCCESS', ENDED]);
    assert.deepEqual(res.readBack.task.status, { code: 51, group: 'ended', name: '调控结束', detail: '已终止' });
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.next, undefined);
    assert.equal(statusOf(state, T1), 51);
    assert.equal(sentTo(r, OP_PATH).length, 1);
    assert.deepEqual(r.waits, [], 'a read-back that shows the change does not wait');
    noSecrets(r);
});

test('without --expect-* a real finish says so once and goes out; another login is 79 and nothing else is sent', async () => {
    const r = await go([...ARGS, '--execute'], freshHeat());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    const other = freshHeat({ shop: OTHER_SHOP });
    const refused = await go([...ARGS, ...EXEC], other);
    assert.equal(refused.code, 79);
    assert.deepEqual(refused.seen, [IDENTITY]);
    assert.equal(statusOf(other, T1), 0);
});

test('THE MATRIX — refused with flag false although status_code is 0: FAILED with the platform\'s words, never the page\'s 「操作成功」; refused with status_code ≠ 0: FAILED; each sent once', async () => {
    const flagged = await go([...ARGS, '--execute'], freshHeat({ write: 'flagfalse' }));
    assert.equal(flagged.code, 1);
    assert.equal(item(flagged).outcome, 'FAILED');
    assert.match(item(flagged).detail, /^任务状态不允许操作/);
    assert.equal(sentTo(flagged, OP_PATH).length, 1);
    assert.deepEqual(flagged.waits, [], 'a refusal is not waited for');
    const refuse = await go([...ARGS, '--execute'], freshHeat({ write: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.equal(sentTo(refuse, OP_PATH).length, 1, 'never retried');
    noSecrets(refuse);
});

test('THE MATRIX — the answer is lost or empty after the platform ended the task: OBSERVED_DESIRED_STATE from the read-back, never a success, never re-sent', async () => {
    for (const write of ['lost', 'empty']) {
        const state = freshHeat({ write });
        const r = await go([...ARGS, '--execute'], state);
        assert.equal(statusOf(state, T1), 51, `${write}: the fake did apply it`);
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.equal(sentTo(r, OP_PATH).length, 1, write);
        assert.match(r.json().next, /may or may not have ended\. Nothing was retried/);
    }
});

test('THE MATRIX — a wall in the answer: INDETERMINATE, exit 76, nothing read after it; the platform\'s login words are 77', async () => {
    const wall = await go([...ARGS, '--execute'], freshHeat({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.deepEqual(wall.seen, [...READS, post(OP_PATH)], 'nothing after the wall');
    const login = await go([...ARGS, '--execute'], freshHeat({ write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(sentTo(login, OP_PATH).length, 1);
});

test('the read-back is patient and only reads: a list that lags is read again after 2.5 s and shows the end; one that never shows it ends ACCEPTED_UNVERIFIED after four reads; an answer naming another object is only observed', async () => {
    const lag = await go([...ARGS, '--execute'], freshHeat({ lagReads: 1 }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500]);
    assert.equal(lag.json().readBack.reads, 2);
    assert.equal(sentTo(lag, OP_PATH).length, 1);
    const ignored = await go([...ARGS, '--execute'], freshHeat({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(ignored, LIST_PATH).length, 5, 'the state read and four read-backs');
    assert.equal(sentTo(ignored, OP_PATH).length, 1, 'the write is never sent again');
    const stranger = await go([...ARGS, '--execute'], freshHeat({ write: 'stranger' }));
    assert.equal(stranger.code, 1);
    assert.equal(item(stranger).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(stranger.json().anomalies.join(' '), new RegExp(`id ${T1} was a target of this write but appears nowhere in the answer`));
});

test('a task that already reads 调控结束 needs nothing (NO_CHANGE_NEEDED, nothing sent), in a preview and in a run', async () => {
    for (const extra of [[], ['--execute']]) {
        const r = await go(['--id', LIVE, '--task', T4, ...extra], freshHeat());
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r, T4).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(r).length, 0);
    }
    for (const code of [12, 56]) {
        const r = await go(['--id', LIVE, '--task', T1, '--execute'], freshHeat({ tasks: { [LIVE]: [task({ adDeliveryType: code })] } }));
        assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED', `adDeliveryType ${code}`);
        assert.equal(writesOf(r).length, 0);
    }
});

test('BLOCKS — nothing is sent: a task the plan does not hold, one not in an incomplete list, a deleted task, a finish the tab hides or disables (with the platform\'s words)', async () => {
    const cases = [
        [['--id', LIVE, '--task', OTHER_TASK], freshHeat(), /is not in plan <digits>'s 素材追投 task list as read now \(every status, the deleted ones included\): another plan's task, or not listed yet; nothing was sent — read qianchuan heat-tasks --id <the plan> --status all-including-deleted again shortly/],
        [['--id', LIVE, '--task', OTHER_TASK], freshHeat({ totalMode: 'more' }), /is not in the rows read of plan <digits>'s 素材追投 task list, and the listing is incomplete \(0 rows; the listing was not read to its end/],
        [ARGS, freshHeat({ tasks: { [LIVE]: [task({ adDeliveryType: 4 })] } }), /reads as deleted \(已删除\)/],
        [ARGS, freshHeat({ tasks: { [LIVE]: [task({ assistTaskInfoMap: { 2: { operation: { finish: { visible: true, editable: false, reason: '任务开启后需运行满1小时' } } } } })] } }), /disables 结束调控 .*editable false; the platform's reason: 任务开启后需运行满1小时/],
        [ARGS, freshHeat({ tasks: { [LIVE]: [task({ assistTaskInfoMap: { 2: { operation: { finish: { visible: false, editable: true, reason: '' } } } } })] } }), /does not offer 结束调控 .*no reason given/],
    ];
    for (const [argv, state, pattern] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], state);
            const it = r.json().items[0];
            assert.equal(it.outcome, extra.length ? 'FAILED' : 'PREVIEW', String(pattern));
            assert.match(it.detail, pattern);
            assert.equal(writesOf(r).length, 0, `nothing sent: ${pattern}`);
            assert.equal(r.code, extra.length ? 1 : 0);
        }
    }
});

test('a row that carries no 结束调控 flag: unknown, said on stderr and in warnings, the platform decides — the finish is sent once', async () => {
    const r = await go([...ARGS, '--execute'], freshHeat({ tasks: { [LIVE]: [task({ assistTaskInfoMap: undefined })] } }));
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /carries no 结束调控 flag .*the row carries no operation flags at all.*the platform decides/);
    assert.match(r.json().warnings[0], /whether the tab offers the finish is unknown/);
    assert.equal(r.json().task.finishFlag, 'not carried');
    assert.equal(sentTo(r, OP_PATH).length, 1);
});

test('the plan must be a 推直播间 plan: a 推商品 plan is NOT_MODELLED and nothing but its detail is read; a 乘方推直播间 plan reads with the 乘方 module and previews the same finish body; an answer of another shape stops the run before any write', async () => {
    const r = await go(['--id', PRODUCT, '--task', T1, '--execute'], freshHeat());
    assert.equal(r.code, 1);
    assert.match(r.err, /NOT_MODELLED/);
    assert.deepEqual(r.seen, [get(DETAIL_PATH)]);
    const ov = await go(['--id', OVERALL, '--task', T1], freshHeat({ configMode: overallHeatConfig, tasks: { [OVERALL]: [task({ id: T1 })] } }));
    assert.equal(ov.code, 0, ov.err);
    assert.deepEqual(JSON.parse(sentTo(ov, CONFIG_PATH)[0].body), { ModuleId: '7600300037932597298' });
    assert.equal(writesOf(ov).length, 0, 'a preview writes nothing');
    const garbled = await go([...ARGS, '--execute'], freshHeat({ listMode: () => ({ status_code: 0, message: 'success', data: { adInfos: {} } }) }));
    assert.equal(garbled.code, 1);
    assert.match(garbled.err, /SCHEMA_MISMATCH/);
    assert.equal(writesOf(garbled).length, 0);
});

test('stopValue and finishBody', () => {
    assert.equal(stopValue(null), NOT_LISTED);
    assert.equal(stopValue({ row: { status: { code: 51, group: 'ended', name: '调控结束', detail: '已终止' } } }), ENDED);
    assert.equal(stopValue({ row: { status: { code: 5, group: 'paused', name: '已暂停', detail: '手动暂停' } } }), '已暂停 · 手动暂停 (adDeliveryType 5)');
    assert.equal(stopValue({ row: { status: { code: 777, group: null, name: null, detail: null } } }), 'unknown status (adDeliveryType 777)');
    assert.deepEqual(finishBody(T1), { objects: [{ objectID: T1, type: 1 }], optType: 6 });
    assert.throws(() => finishBody(1800000000000000301), TypeError);
    const no = (id) => ({ flag: false, object: { objectId: id }, error: { errorMessage: 'x' } });
    assert.equal(refusedByFlags({ results: [no(T1)] }, [T1]), true);
    assert.equal(refusedByFlags({ results: [no(T1), { flag: true, object: { objectId: T2 } }] }, [T1, T2]), false, 'one applied: the read-back is waited for');
    assert.equal(refusedByFlags({ results: [no(T1)] }, [T1, T2]), false, 'a task the answer does not name may have applied');
    assert.equal(refusedByFlags({ results: [{ flag: false, error: { errorMessage: 'x' } }] }, [T1]), false);
    assert.equal(refusedByFlags({}, [T1]), false);
    assert.ok(liveTasks().some((tk) => tk.id === T2 && tk.id !== T3));
});

// ---- two to ten tasks: the batch bar 「停止」 (AssistTaskBatchActionModal, AdDetailTabs~15 @16627) --------------------------------------------------------------------------------------

test('REQUEST FIDELITY of the batch bar: several tasks go in ONE request with the modal\'s capitalised body — OptType first, each object { type: 1, objectID } — and every task is read back', async () => {
    const state = freshHeat();
    const r = await go(['--id', LIVE, '--task', `${T1},${T2},${T3}`, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, post(OP_PATH), post(LIST_PATH)]);
    const [finish] = writesOf(r);
    assert.equal(finish.body, `{"OptType":6,"Objects":[{"type":1,"objectID":"${T1}"},{"type":1,"objectID":"${T2}"},{"type":1,"objectID":"${T3}"}]}`);
    assertSignedPost(finish);
    const res = r.json();
    assert.deepEqual(res.items.map((it) => [it.targetId, it.outcome]), [[T1, 'VERIFIED_SUCCESS'], [T2, 'VERIFIED_SUCCESS'], [T3, 'VERIFIED_SUCCESS']]);
    assert.equal(res.evidence.caller, 'batch-bar');
    assert.deepEqual(res.tasks.map((x) => x.id), [T1, T2, T3]);
    assert.deepEqual(res.readBack.tasks.map((x) => x.status.detail), ['已终止', '已终止', '手动关停'], 'a 放量 task ends as 手动关停');
    assert.equal(res.task, undefined);
    for (const id of [T1, T2, T3]) assert.equal(statusOf(state, id), 51);
    const preview = await go(['--id', LIVE, '--task', `${T1},${T2}`], freshHeat());
    assert.deepEqual(preview.json().request.body, { OptType: 6, Objects: [{ type: 1, objectID: T1 }, { type: 1, objectID: T2 }] });
    assert.equal(writesOf(preview).length, 0);
});

test('a batch sends only the tasks that pass their checks: an ended task is NO_CHANGE_NEEDED, one the plan does not hold or that is deleted is FAILED, the rest go in the one request', async () => {
    const tasks = [...freshHeat().tasks[LIVE], task({ id: '1800000000000000306', adDeliveryType: 4 })];
    const state = freshHeat({ tasks: { [LIVE]: tasks } });
    const r = await go(['--id', LIVE, '--task', `${T1},${T4},${OTHER_TASK},1800000000000000306,${T3}`, '--execute'], state);
    assert.equal(r.code, 1, 'a blocked task is a failure of the run');
    const [finish] = writesOf(r);
    assert.equal(finish.body, `{"OptType":6,"Objects":[{"type":1,"objectID":"${T1}"},{"type":1,"objectID":"${T3}"}]}`);
    assert.deepEqual(r.json().items.map((it) => [it.targetId, it.outcome]), [[T1, 'VERIFIED_SUCCESS'], [T4, 'NO_CHANGE_NEEDED'], [OTHER_TASK, 'FAILED'], ['1800000000000000306', 'FAILED'], [T3, 'VERIFIED_SUCCESS']]);
    assert.deepEqual(r.json().tasks[2], { id: OTHER_TASK, listed: false });
    const one = await go(['--id', LIVE, '--task', `${T1},${T4}`, '--execute'], freshHeat());
    assert.equal(writesOf(one)[0].body, `{"OptType":6,"Objects":[{"type":1,"objectID":"${T1}"}]}`, 'two named, one left: still the batch bar\'s body (it is the bar\'s request for one selected row too)');
    const none = await go(['--id', LIVE, '--task', `${T4},${OTHER_TASK}`, '--execute'], freshHeat());
    assert.equal(writesOf(none).length, 0, 'nothing left: nothing sent');
});

test('a batch the platform answers per task: one task failed by name is FAILED with its words, the others are read back; every task refused is not waited for; a lost answer leaves each to the read-back', async () => {
    const partial = await go(['--id', LIVE, '--task', `${T1},${T2}`, '--execute'], freshHeat({ write: 'partial' }));
    assert.equal(partial.code, 1);
    assert.deepEqual(partial.json().items.map((it) => [it.targetId, it.outcome]), [[T1, 'FAILED'], [T2, 'VERIFIED_SUCCESS']]);
    assert.match(item(partial, T1).detail, /^任务状态不允许操作/);
    assert.equal(sentTo(partial, OP_PATH).length, 1);
    const refused = await go(['--id', LIVE, '--task', `${T1},${T2}`, '--execute'], freshHeat({ write: 'flagfalse' }));
    assert.deepEqual(refused.json().items.map((it) => it.outcome), ['FAILED', 'FAILED']);
    assert.deepEqual(refused.waits, []);
    const lost = await go(['--id', LIVE, '--task', `${T1},${T2}`, '--execute'], freshHeat({ write: 'lost' }));
    assert.deepEqual(lost.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(sentTo(lost, OP_PATH).length, 1, 'never retried');
    assert.match(lost.json().next, /they may or may not have ended\. Nothing was retried/);
    assert.deepEqual(batchFinishBody([T1]), { OptType: 6, Objects: [{ type: 1, objectID: T1 }] });
    assert.throws(() => batchFinishBody([]), TypeError);
    assert.throws(() => batchFinishBody(Array.from({ length: 11 }, () => T1)), TypeError);
});

// ---- the review of 2026-11-25 (round 2): the probe scenarios as tests ------------------------------------------------------------------------------------------------------------

test('P1 / P1b — a finish flag the row carries must read visible true AND editable true (the row shows the icon only when visible, acts only when editable): {} and { visible: true } are BLOCKED, nothing sent', async () => {
    for (const finish of [{}, { visible: true }, { editable: true }, { visible: true, editable: null }]) {
        const s = freshHeat({ tasks: { [LIVE]: [task({ assistTaskInfoMap: { 2: { operation: { statistics: { visible: true, editable: true }, finish } } } })] } });
        const r = await go([...ARGS, '--execute'], s);
        assert.equal(r.code, 1, JSON.stringify(finish));
        assert.equal(item(r).outcome, 'FAILED', JSON.stringify(finish));
        assert.match(item(r).detail, /结束调控 for task 1800000000000000301 \(operation\.finish: visible .*the row offers it only when both are true\): nothing is sent/);
        assert.equal(writesOf(r).length, 0, `nothing sent: ${JSON.stringify(finish)}`);
    }
    const both = await go([...ARGS, '--execute'], freshHeat({ tasks: { [LIVE]: [task({ assistTaskInfoMap: { 2: { operation: { finish: { visible: true, editable: true } } } } })] } }));
    assert.equal(item(both).outcome, 'VERIFIED_SUCCESS');
});

test('P2 — MEMBERSHIP: a row the AssistTaskFilter did not keep out is never ended — another plan listed as a row (no material list, no flags) is BLOCKED; the plan itself among the rows stops the run; a row with another smartBidType is BLOCKED', async () => {
    const OTHER_PLAN = '1000000000000000299';
    const s = freshHeat({ tasks: { [LIVE]: [task({ id: OTHER_PLAN, name: '别的直播计划', assistTaskInfoMap: undefined, operation: undefined }), task()] }, materials: { [OTHER_PLAN]: null } });
    const r = await go(['--id', LIVE, '--task', OTHER_PLAN, '--execute'], s);
    assert.equal(r.code, 1);
    assert.equal(item(r, OTHER_PLAN).outcome, 'FAILED');
    assert.match(item(r, OTHER_PLAN).detail, /is not a 素材追投 task as the tab knows one \(the answer carries no assistTaskMaterialInfoMap entry for it\); the answer names no primary plan for a row/);
    assert.equal(writesOf(r).length, 0, 'nothing ended');
    assert.deepEqual([r.json().listing.complete, r.json().listing.unrecognised], [false, [OTHER_PLAN]]);
    const batch = await go(['--id', LIVE, '--task', `${OTHER_PLAN},${T1}`, '--execute'], s);
    assert.equal(writesOf(batch)[0].body, `{"OptType":6,"Objects":[{"type":1,"objectID":"${T1}"}]}`, 'only the recognised task goes out');
    const itself = await go(['--id', LIVE, '--task', T1, '--execute'], freshHeat({ tasks: { [LIVE]: [task(), task({ id: LIVE })] }, ignoreTaskIdFilter: true }));
    assert.equal(itself.code, 1);
    assert.match(itself.err, /SCHEMA_MISMATCH.*did not apply AssistTaskFilter/);
    assert.equal(writesOf(itself).length, 0);
    const mode = await go([...ARGS, '--execute'], freshHeat({ tasks: { [LIVE]: [task({ smartBidType: 106 })] } }));
    assert.match(item(mode).detail, /its smartBidType is 106, neither 0/);
    assert.equal(writesOf(mode).length, 0);
    const emptyNoOps = await go([...ARGS, '--execute'], freshHeat({ tasks: { [LIVE]: [task({ assistTaskInfoMap: undefined })] }, materials: { [T1]: [] } }));
    assert.match(item(emptyNoOps).detail, /its material list is empty/);
    assert.equal(writesOf(emptyNoOps).length, 0);
    const emptyCreateOp = await go([...ARGS, '--execute'], freshHeat({
        tasks: { [LIVE]: [task({ assistTaskInfoMap: { 2: { operation: { create: { visible: true, editable: true, reason: '' } } } } })] },
        materials: { [T1]: [] },
    }));
    assert.match(item(emptyCreateOp).detail, /its material list is empty/);
    assert.equal(writesOf(emptyCreateOp).length, 0);
});

test('P3 — a total that lags behind the rows (as after a create) does not stop the stop: the listing is not complete, a target it holds is judged and ended; one it does not hold is blocked saying the listing is incomplete', async () => {
    const r = await go([...ARGS, '--execute'], freshHeat({ totalMode: 'over' }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([r.json().listing.complete, r.json().listing.readToEnd], [false, false]);
    const missing = await go(['--id', LIVE, '--task', `${T1},${OTHER_TASK}`, '--execute'], freshHeat({ totalMode: 'over' }));
    assert.match(item(missing, OTHER_TASK).detail, /and the listing is incomplete \(1 rows; the listing was not read to its end, or its rows and its total disagree\)/);
    assert.equal(item(missing, T1).outcome, 'VERIFIED_SUCCESS', 'the listed target is still judged and ended');
    assert.equal(writesOf(missing).length, 1);
});

test('回归：多任务批量 heat-stop 遭遇 Module 30 偶发空素材列表（65 行大列表全空 materials: []）时，凭 AssistTaskIDs 精准查询与 assistTaskInfoMap["2"].operation 识别成功关停全部目标', async () => {
    const extra60 = Array.from({ length: 60 }, (_, i) => task({ id: String(1800000000000002000n + BigInt(i)), name: `历史任务${i}` }));
    const T5 = '1800000000000000305';
    const fourIds = [T1, T2, T3, T5];
    const allTasks = [task({ id: T1 }), task({ id: T2 }), task({ id: T3, smartBidType: 7 }), task({ id: T5, smartBidType: 7 }), ...extra60];
    const emptyMaterials = Object.fromEntries(allTasks.map((tk) => [tk.id, []]));
    const state = freshHeat({ tasks: { [LIVE]: allTasks }, materials: emptyMaterials });

    const r = await go(['--id', LIVE, '--task', fourIds.join(','), ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    const listReqs = sentTo(r, LIST_PATH).map((s) => JSON.parse(s.body));
    assert.equal(listReqs.length, 2, '写前精准查 1 次 + 写后精准读回 1 次');
    assert.deepEqual(listReqs[0].Params.AdFilter.AssistTaskFilter.AssistTaskIDs, fourIds);
    assert.deepEqual(listReqs[1].Params.AdFilter.AssistTaskFilter.AssistTaskIDs, fourIds);
    assert.equal(r.json().listing.total, 4);
    assert.equal(r.json().listing.complete, true);
    assert.equal(writesOf(r).length, 1);
    assert.deepEqual(r.json().items.map((it) => [it.targetId, it.outcome]), fourIds.map((id) => [id, 'VERIFIED_SUCCESS']));
    for (const id of fourIds) assert.equal(statusOf(state, id), 51);
});

test('P7 — a task not in the list (a create seconds ago, the day window) is never called "not this plan\'s task": what is known is said, with what to do', async () => {
    const NEW = '1800000000000000398';
    const r = await go(['--id', LIVE, '--task', NEW, '--execute'], freshHeat());
    assert.equal(item(r, NEW).outcome, 'FAILED');
    assert.match(item(r, NEW).detail, /is not in plan <digits>'s 素材追投 task list as read now \(every status, the deleted ones included\): another plan's task, or not listed yet; nothing was sent — read qianchuan heat-tasks --id <the plan> --status all-including-deleted again shortly/);
    assert.doesNotMatch(item(r, NEW).detail, /not this plan's task/);
    assert.equal(writesOf(r).length, 0);
});

/** A configuration that no longer lists the 净成交 ROI metric (one of heat-tasks' DEFAULT_METRICS): a write's reads ask for the 消耗 metric alone and must not depend on it. */
const withoutNetRoi = (conf) => {
    for (const g of conf.data.ModuleInfo.DataSetInfo.DataSetGroupInfos) g.MetricOrDimension = g.MetricOrDimension.filter((m) => m.Name !== 'total_prepay_and_pay_settle_roi2_1h_assist');
};
const listBodiesOf = (r) => sentTo(r, LIST_PATH).map((s) => JSON.parse(s.body));
/** A plan with more tasks than ten pages of 100 hold, the target the oldest of them (the last row of the whole table). */
const crowded = (target) => [...Array.from({ length: 1005 }, (_, i) => task({ id: String(1800000000000010000n + BigInt(i)), name: `历史任务${i}` })), target];

// ---- the audit of 2026-12-14 ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('a row that carries its operation flags WITHOUT a finish key is BLOCKED (the tab does not offer 结束调控: a task that never started, a 控成本 task in delivery) — nothing is sent; a batch sends only the others', async () => {
    const yes = () => ({ visible: true, editable: true, reason: '' });
    // the shapes of the real rows (docs/VALIDATION.md sections 85 and 86): status 119 with start / statistics / edit / delete, and a task in delivery with statistics / pause / delete
    const neverStarted = () => task({ adDeliveryType: 119, adOptType: 1, assistTaskInfoMap: { 2: { operation: { start: yes(), statistics: yes(), edit: yes(), delete: yes() } } } });
    const inDelivery = () => task({ assistTaskInfoMap: { 2: { operation: { statistics: yes(), pause: yes(), delete: yes() } } } });
    for (const make of [neverStarted, inDelivery]) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...ARGS, ...extra], freshHeat({ tasks: { [LIVE]: [make()] } }));
            assert.equal(r.code, extra.length ? 1 : 0);
            assert.equal(item(r).outcome, extra.length ? 'FAILED' : 'PREVIEW');
            assert.equal(item(r).blocked, true);
            assert.match(item(r).detail, /the tab does not offer 结束调控 for task 1800000000000000301 \(assistTaskInfoMap\[2\]\.operation carries no "finish" flag\): nothing is sent/);
            if (make === inDelivery) {
                assert.match(item(r).detail, /pause it instead: qianchuan heat-switch --id <plan> --task 1800000000000000301 --to off/, 'names the stop the tab does offer');
                assert.doesNotMatch(item(r).detail, /spends nothing/);
            } else {
                assert.match(item(r).detail, /has not started delivering \(adDeliveryType 119.*spends nothing.*delete it in the tab/);
                assert.doesNotMatch(item(r).detail, /heat-switch/, 'a task that never started is not paused');
            }
            assert.equal(writesOf(r).length, 0, 'nothing sent');
            assert.equal(r.json().task.finishFlag, 'not carried');
            assert.equal(r.json().warnings, undefined, 'a block, not a warning');
        }
    }
    const state = freshHeat({ tasks: { [LIVE]: [inDelivery(), task({ id: T2, name: '测试追投任务B' })] } });
    const batch = await go(['--id', LIVE, '--task', `${T1},${T2}`, '--execute'], state);
    assert.equal(batch.code, 1);
    assert.deepEqual(batch.json().items.map((it) => [it.targetId, it.outcome]), [[T1, 'FAILED'], [T2, 'VERIFIED_SUCCESS']]);
    assert.equal(writesOf(batch).length, 1);
    assert.equal(writesOf(batch)[0].body, `{"OptType":6,"Objects":[{"type":1,"objectID":"${T2}"}]}`, 'only the task the tab offers the finish for');
    assert.deepEqual([statusOf(state, T1), statusOf(state, T2)], [0, 51]);
    assert.match(heatStop.help, /a row that carries its operation flags WITHOUT a finish flag is BLOCKED too/);
});

test('a batch the platform answers per task: a task it refused by name is not waited for — only a task that may still change is', async () => {
    const partial = await go(['--id', LIVE, '--task', `${T1},${T2}`, '--execute'], freshHeat({ write: 'partial' }));
    assert.deepEqual(partial.json().items.map((it) => [it.targetId, it.outcome]), [[T1, 'FAILED'], [T2, 'VERIFIED_SUCCESS']]);
    assert.deepEqual(partial.waits, [], 'T2 read ended at once; T1 was refused by name: nothing to wait for');
    assert.equal(partial.json().readBack.reads, undefined);
    assert.equal(sentTo(partial, LIST_PATH).length, 2, 'the state read and ONE read-back');
    // the task that was not refused still lags: it alone is waited for
    const lagging = await go(['--id', LIVE, '--task', `${T1},${T2}`, '--execute'], freshHeat({ write: 'partial', lagReads: 1 }));
    assert.deepEqual(lagging.json().items.map((it) => [it.targetId, it.outcome]), [[T1, 'FAILED'], [T2, 'VERIFIED_SUCCESS']]);
    assert.deepEqual(lagging.waits, [2500]);
    assert.equal(lagging.json().readBack.reads, 2);
    assert.equal(sentTo(lagging, OP_PATH).length, 1, 'the write is never sent again');
    // nothing refused by name and nothing changed: the full patience, as before
    const ignored = await go(['--id', LIVE, '--task', `${T1},${T2}`, '--execute'], freshHeat({ write: 'ignored' }));
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.deepEqual(ignored.json().items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    const no = (id) => ({ flag: false, object: { objectId: id }, error: { errorMessage: 'x' } });
    const yes = (id) => ({ flag: true, object: { objectId: id } });
    assert.deepEqual([...refusedIdsByFlags({ results: [no(T1), yes(T2)] }, [T1, T2])], [T1]);
    assert.deepEqual([...refusedIdsByFlags({ results: [no(T1), yes(T1)] }, [T1])], [], 'named both ways: not a refusal by name');
    assert.deepEqual([...refusedIdsByFlags({ results: [no(OTHER_TASK), { flag: false }] }, [T1])], [], 'another object, or none named');
    assert.deepEqual([...refusedIdsByFlags({}, [T1])], []);
    assert.deepEqual([...refusedIdsByFlags(null, [T1])], []);
});

test('the reads ask for the 消耗 metric alone: a configuration that does not list the 净成交 ROI metric does not stop the stop', async () => {
    const preview = await go(ARGS, freshHeat({ configMutate: withoutNetRoi }));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'PREVIEW');
    const r = await go([...ARGS, '--execute'], freshHeat({ configMutate: withoutNetRoi }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    for (const b of listBodiesOf(r)) assert.deepEqual(b.Params.Metrics, ['stat_cost_for_roi2_assist']);
    assert.equal(crowded(task()).length, 1006);
});
