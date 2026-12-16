import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatSwitch from '../src/commands/qianchuan/heat-switch.mjs';
import { OFF, ON, switchBody, switchState } from '../src/commands/qianchuan/heat-switch.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, CONFIG_PATH, DETAIL_PATH, IDENTITY, LIST_PATH, LIVE, OP_PATH, OTHER_SHOP, OTHER_TASK, SHOP, T1, T4, freshHeat, get, item, makeHeatGo, noSecrets, pausedOps, post, sentTo, task, writesOf,
} from './qianchuan-heat-tasks-helpers.mjs';

// The write `qianchuan heat-switch`: a fake 千川 platform behind the real page transport, and the request FIDELITY check — the body equals, literally, the one the 调控 tab's row dialog builds
// for 「暂停调控」 / 「继续调控」 (uni-pmc as served 2026-12-02: index~28 module 117122 @32930, submit @33922 / @33974 → index~161 module 203714 @10196: POST
// /ad/api/pmc/v1/batch_update_operation { objects: [{ objectID: <task id>, type: 1 }], optType: 2 | 1 }). It is a PAUSE (2) or an ENABLE (1) — never 6 (Frozen, 结束调控). The fake answers
// only in shapes that code reads; nothing of it was ever seen on the wire. Every id and name is made up.

const go = makeHeatGo(heatSwitch, 'heat-switch');
const OFF_ARGS = ['--id', LIVE, '--task', T1, '--to', 'off'];
const ON_ARGS = ['--id', LIVE, '--task', T1, '--to', 'on'];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const READS = [get(DETAIL_PATH), post(CONFIG_PATH), post(LIST_PATH)];
const taskOf = (state, id = T1) => state.tasks[LIVE].find((tk) => tk.id === id);
/** One task paused by hand as the tab shows it: 已暂停 · 手动暂停, the row offers 继续调控. */
const paused = (over = {}) => task({ adDeliveryType: 5, assistTaskInfoMap: { 2: { showStatus: 0, operation: pausedOps() } }, ...over });
const only = (tk, over = {}) => freshHeat({ tasks: { [LIVE]: [tk] }, ...over });

test('the help says what the switch is, what it is not, the request and how it is judged', () => {
    const help = heatSwitch.help;
    assert.match(help.split('\n')[0], /^dy qianchuan heat-switch — PAUSE or START AGAIN a 素材追投 task of a 推直播间 plan \(暂停调控 \/ 继续调控\) \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /--to on\|off +the switch the task should end at: off = 暂停调控 \(optType 2\), on = 继续调控 \(optType 1\)/);
    assert.match(help, /It does not END a task \(qianchuan heat-stop, which cannot be undone\) and does not delete one/);
    assert.match(help, /\{ objects: \[\{ objectID: <task id>, type: 1 \}\], optType: 2 \| 1 \}/);
    assert.match(help, /the page's dialog says 「操作成功」 even when the platform refused \(status_code not 0\); this command judges status_code AND the flag of every entry/);
    assert.match(help, /\(3\) real execution authorized: NO; \(4\) really run and read back: NO/);
    assert.match(help, /http is refused for this command/);
    for (const flag of ['--id', '--task', '--to', '--execute', '--out', '--aavid', '--expect-shop-id']) assert.ok(help.includes(flag), flag);
});

test('the body is the row dialog\'s: the id as text, type 1, optType 2 for off and 1 for on', () => {
    assert.equal(JSON.stringify(switchBody(T1, OFF)), `{"objects":[{"objectID":"${T1}","type":1}],"optType":2}`);
    assert.equal(JSON.stringify(switchBody(T1, ON)), `{"objects":[{"objectID":"${T1}","type":1}],"optType":1}`);
    assert.throws(() => switchBody(T1, 'ended'), /to is "on" or "off"/);
    assert.throws(() => switchBody(123, OFF), /taskId must be an id as text/);
});

test('usage errors come first, before anything is made or sent', async () => {
    const cases = [
        [[], /--id is required/],
        [['--task', T1, '--to', 'off'], /--id is required/],
        [['--id', LIVE, '--to', 'off'], /--task is required/],
        [['--id', LIVE, '--task', T1], /--to is required: on \(继续调控\) or off \(暂停调控\)/],
        [['--id', LIVE, '--task', T1, '--to', 'pause'], /--to is required/],
        [['--id', 'x', '--task', T1, '--to', 'off'], /not an id/],
        [['--id', LIVE, '--task', `${T1},${T4}`, '--to', 'off'], /at most 1|one/i],
        [['--id', LIVE, '--task', LIVE, '--to', 'off'], /--task names the plan's own id/],
        [[...OFF_ARGS, '--aavid', 'abc'], /--aavid must be digits/],
        [[...OFF_ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
        [[...OFF_ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], /--out/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeat(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
    }
});

test('a preview reads only (the plan, the configuration, the list of every status) and prints the request 「暂停调控」 would send', async () => {
    const state = freshHeat();
    const r = await go(OFF_ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, READS);
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).desiredValue], ['PREVIEW', ON, OFF]);
    assert.match(item(r).detail, new RegExp(`will pause 素材追投 task ${T1} of plan <digits> \\(暂停调控\\)`));
    assert.deepEqual(res.request, { method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { objects: [{ objectID: T1, type: 1 }], optType: 2 } });
    assert.deepEqual([res.to, res.optType], [OFF, 2]);
    assert.deepEqual(res.task.switch, { value: ON, basis: 'operation flags' }, 'a running row offers 暂停调控 and carries no adOptType');
    assert.equal(res.task.adOptType, 'not carried');
    assert.equal(res.evidence.grade, 'B');
    assert.equal(taskOf(state).adDeliveryType, 0, 'nothing changed');
    noSecrets(r);
});

test('REQUEST FIDELITY and a real pause with the identity check: ONE batch_update_operation with the dialog\'s body (optType 2), then the list read back — VERIFIED_SUCCESS', async () => {
    const state = freshHeat();
    const r = await go([...OFF_ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, ...READS, post(OP_PATH), post(LIST_PATH)]);
    const [write] = writesOf(r);
    assert.equal(write.body, `{"objects":[{"objectID":"${T1}","type":1}],"optType":2}`, 'the dialog\'s keys, order and types: the id as text');
    assert.deepEqual(write.query, { aavid: AAVID, gfversion: '1.0.0.1' });
    assert.ok(!write.body.includes(AAVID) && !write.body.includes(LIVE), 'the body names the TASK only; the account is in the query');
    assertSignedPost(write);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual([item(r).outcome, item(r).observedValue], ['VERIFIED_SUCCESS', OFF]);
    assert.deepEqual(res.readBack.task.status, { code: 5, group: 'paused', name: '已暂停', detail: '手动暂停' });
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.next, undefined);
    assert.equal(taskOf(state).adDeliveryType, 5);
    assert.equal(sentTo(r, OP_PATH).length, 1);
    assert.deepEqual(r.waits, [], 'a read-back that shows the change does not wait');
    noSecrets(r);
});

test('a real start of a task paused by hand: optType 1, read back as on — VERIFIED_SUCCESS; and the way back is the same command the other way', async () => {
    const state = only(paused());
    const r = await go([...ON_ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    const [write] = writesOf(r);
    assert.equal(write.body, `{"objects":[{"objectID":"${T1}","type":1}],"optType":1}`);
    assertSignedPost(write);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).observedValue], ['VERIFIED_SUCCESS', OFF, ON]);
    assert.equal(taskOf(state).adDeliveryType, 0);
    const back = await go([...OFF_ARGS, '--execute'], state);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.equal(taskOf(state).adDeliveryType, 5);
});

test('a task that already reads the requested value needs nothing (NO_CHANGE_NEEDED, nothing sent), in a preview and in a run', async () => {
    for (const extra of [[], ['--execute']]) {
        const off = await go([...OFF_ARGS, ...extra], only(paused()));
        assert.equal(off.code, 0, off.err);
        assert.equal(item(off).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(off).length, 0);
        const on = await go([...ON_ARGS, ...extra], freshHeat());
        assert.equal(item(on).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writesOf(on).length, 0);
    }
});

test('the switch is read from adOptType when the row carries it — also while the status words say something else (a room that is not live)', async () => {
    // on by its switch, 已暂停 · 关联直播间未开播 by its status: a pause is confirmed by adOptType 1 although the words stay 「关联直播间未开播」
    const state = only(task({ adOptType: 0, adDeliveryType: 114 }), { pausedCode: 114 });
    assert.deepEqual(switchState({ row: { status: { code: 114, group: 'paused', name: '已暂停', detail: '关联直播间未开播' }, operations: null }, raw: { ad: { adOptType: 0 } } }), { value: ON, basis: 'adOptType' });
    const r = await go([...OFF_ARGS, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).observedValue], ['VERIFIED_SUCCESS', ON, OFF]);
    assert.deepEqual(r.json().readBack.task.switch, { value: OFF, basis: 'adOptType' });
    assert.equal(r.json().readBack.task.status.detail, '关联直播间未开播');
    assert.deepEqual([taskOf(state).adOptType, taskOf(state).adDeliveryType], [1, 114]);
    // a value that is neither on (0), off (1) nor 系统暂停 (4) is the platform's own stop: BLOCKED in both directions, nothing sent
    for (const code of [-1, 2, 3, 5]) {
        for (const argv of [ON_ARGS, OFF_ARGS]) {
            const frozen = await go([...argv, '--execute'], only(task({ adOptType: code, adDeliveryType: 55 })));
            assert.equal(frozen.code, 1, `${code} ${argv.join(' ')}`);
            assert.equal(item(frozen).outcome, 'FAILED', `${code}`);
            assert.match(item(frozen).detail, new RegExp(`the switch of task \\d+ reads adOptType ${code}; 已暂停 · 全域投放已暂停 \\(adDeliveryType 55\\): neither on \\(0\\) nor off \\(1\\)`));
            assert.equal(writesOf(frozen).length, 0);
        }
    }
});

test('系统暂停 (adOptType 4, adDeliveryType 52, exact wire shape): --to on previews and executes optType 1, marks previous state as 系统暂停, verifies read-back (including live-room-offline 114)', async () => {
    const sysPaused = (over = {}) => task({
        adOptType: 4,
        adDeliveryType: 52,
        adDeliveryName: '系统暂停',
        assistTaskInfoMap: {
            2: {
                operation: {
                    start: { visible: true, editable: true },
                    statistics: { visible: true, editable: true },
                    edit: { visible: true, editable: true },
                    delete: { visible: true, editable: true },
                },
            },
        },
        ...over,
    });

    // Preview
    const preview = await go(ON_ARGS, only(sysPaused()));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0);
    const pj = preview.json();
    assert.deepEqual([pj.executed, pj.overall, pj.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(preview).outcome, item(preview).blocked, item(preview).currentValue, item(preview).desiredValue], [
        'PREVIEW', false, '(系统暂停: adOptType 4; adDeliveryType 52)', ON,
    ]);
    assert.match(item(preview).detail, /原状态为「系统暂停」/);
    assert.deepEqual(pj.request.body, { objects: [{ objectID: T1, type: 1 }], optType: 1 });
    assert.deepEqual(pj.task.switch, { value: '(系统暂停: adOptType 4; adDeliveryType 52)', basis: 'adOptType', systemPaused: true });
    assert.equal(pj.task.adOptType, 4);
    assert.equal(pj.evidence.grade, 'A');
    assert.equal(pj.evidence.seenOnTheWire, true);
    assert.match(pj.notes.join(' '), new RegExp(`task ${T1} 原状态为「系统暂停」\\(系统暂停: adOptType 4; adDeliveryType 52\\)`));
    noSecrets(preview);

    // Execute with identity check: ONE signed POST optType 1, read-back adOptType 0 -> VERIFIED_SUCCESS, no fake restore back to 系统暂停
    const state = only(sysPaused());
    const exec = await go([...ON_ARGS, ...EXEC], state);
    assert.equal(exec.code, 0, exec.err);
    assert.deepEqual(exec.seen, [IDENTITY, ...READS, post(OP_PATH), post(LIST_PATH)]);
    const [write] = writesOf(exec);
    assert.equal(write.body, `{"objects":[{"objectID":"${T1}","type":1}],"optType":1}`);
    assertSignedPost(write);
    const ej = exec.json();
    assert.equal(ej.overall, 'VERIFIED');
    assert.equal(ej.platformWrites, 1);
    assert.deepEqual([item(exec).outcome, item(exec).currentValue, item(exec).observedValue], ['VERIFIED_SUCCESS', '(系统暂停: adOptType 4; adDeliveryType 52)', ON]);
    assert.deepEqual(ej.restore, [], 'no un-executable restore entry back to 系统暂停');
    assert.equal(item(exec).restore, null);
    assert.equal(ej.task.adOptType, 4);
    assert.equal(ej.readBack.task.adOptType, 0);
    assert.deepEqual(ej.readBack.task.switch, { value: ON, basis: 'adOptType' });
    assert.match(ej.notes.join(' '), /原状态为「系统暂停」/);
    assert.equal(sentTo(exec, OP_PATH).length, 1);
    noSecrets(exec);

    // Real-world scenario: live room is offline (adDeliveryType becomes 114 on read-back), adOptType 4 -> 0 still confirms ON
    const offlineState = only(sysPaused(), { resumedCode: 114 });
    const offline = await go([...ON_ARGS, '--execute'], offlineState);
    assert.equal(offline.code, 0, offline.err);
    assert.deepEqual([item(offline).outcome, item(offline).currentValue, item(offline).observedValue], ['VERIFIED_SUCCESS', '(系统暂停: adOptType 4; adDeliveryType 52)', ON]);
    assert.deepEqual(offline.json().restore, []);
    assert.equal(item(offline).restore, null);
    assert.equal(offline.json().readBack.task.status.detail, '关联直播间未开播');
    assert.equal(offline.json().readBack.task.adOptType, 0);

    // Patient read-back lag: waits and succeeds without retrying the write
    const lagged = await go([...ON_ARGS, '--execute'], only(sysPaused(), { lagReads: 2 }));
    assert.equal(lagged.code, 0, lagged.err);
    assert.equal(item(lagged).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lagged.waits, [2500, 4000]);
    assert.equal(lagged.json().readBack.reads, 3);
    assert.equal(sentTo(lagged, OP_PATH).length, 1);

    // Read-back still adOptType 4 after all waits: ACCEPTED_UNVERIFIED, never retried
    const ignored = await go([...ON_ARGS, '--execute'], only(sysPaused(), { write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(ignored).observedValue, '(系统暂停: adOptType 4; adDeliveryType 52)');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(ignored, OP_PATH).length, 1);
});

test('系统暂停 (adOptType 4 / adDeliveryType 52) boundaries: --to off is BLOCKED, start flag / deleted / ended / 76 / 77 / 79 guards hold', async () => {
    const sysPaused = (over = {}) => task({
        adOptType: 4, adDeliveryType: 52,
        assistTaskInfoMap: { 2: { operation: { start: { visible: true, editable: true }, statistics: { visible: true, editable: true } } } },
        ...over,
    });

    // --to off on 系统暂停: BLOCKED in preview and execute, 0 writes
    for (const extra of [[], ['--execute']]) {
        const off = await go([...OFF_ARGS, ...extra], only(sysPaused()));
        assert.equal(off.code, extra.length ? 1 : 0);
        assert.equal(item(off).outcome, extra.length ? 'FAILED' : 'PREVIEW');
        assert.equal(item(off).blocked, true);
        assert.equal(item(off).currentValue, '(系统暂停: adOptType 4; adDeliveryType 52)');
        assert.match(item(off).detail, /原状态为「系统暂停」.*不支持再执行 --to off.*--to on/);
        assert.equal(writesOf(off).length, 0);
        if (!extra.length) assert.equal(off.json().request, undefined);
    }

    // operation.start disabled or omitted when operation block is present -> BLOCKED
    const disabledStart = await go([...ON_ARGS, '--execute'], only(sysPaused({ assistTaskInfoMap: { 2: { operation: { start: { visible: true, editable: false, reason: '主计划未开启' } } } } })));
    assert.equal(disabledStart.code, 1);
    assert.equal(item(disabledStart).outcome, 'FAILED');
    assert.match(item(disabledStart).detail, /主计划未开启/);
    assert.equal(writesOf(disabledStart).length, 0);

    const noStartKey = await go([...ON_ARGS, '--execute'], only(sysPaused({ assistTaskInfoMap: { 2: { operation: { statistics: { visible: true, editable: true } } } } })));
    assert.equal(noStartKey.code, 1);
    assert.equal(item(noStartKey).outcome, 'FAILED');
    assert.match(item(noStartKey).detail, /carries no "start" flag/);
    assert.equal(writesOf(noStartKey).length, 0);

    // Deleted / ended still blocked even with adOptType 4
    const del = await go([...ON_ARGS, '--execute'], only(sysPaused({ adDeliveryType: 4 })));
    assert.equal(del.code, 1);
    assert.match(item(del).detail, /已删除/);
    assert.equal(writesOf(del).length, 0);

    const ended = await go([...ON_ARGS, '--execute'], only(sysPaused({ adDeliveryType: 51 })));
    assert.equal(ended.code, 1);
    assert.match(item(ended).detail, /调控结束/);
    assert.equal(writesOf(ended).length, 0);

    // adOptType absent, adDeliveryType 52 (系统暂停): still recognised as 系统暂停 (--to on allowed without fake restore, --to off blocked)
    const noOpt = () => task({ adDeliveryType: 52, assistTaskInfoMap: { 2: { operation: pausedOps() } } });
    const noOptOn = await go([...ON_ARGS, '--execute'], only(noOpt()));
    assert.equal(noOptOn.code, 0, noOptOn.err);
    assert.deepEqual([item(noOptOn).outcome, item(noOptOn).currentValue, item(noOptOn).observedValue], ['VERIFIED_SUCCESS', '(系统暂停: adDeliveryType 52)', ON]);
    assert.deepEqual(noOptOn.json().restore, []);
    assert.equal(item(noOptOn).restore, null);
    assert.match(noOptOn.json().notes.join(' '), /原状态为「系统暂停」/);
    const noOptOff = await go([...OFF_ARGS, '--execute'], only(noOpt()));
    assert.equal(noOptOff.code, 1);
    assert.match(item(noOptOff).detail, /原状态为「系统暂停」.*--to off/);
    assert.equal(writesOf(noOptOff).length, 0);

    // Exit codes 76 / 77 / 79
    assert.equal((await go([...ON_ARGS, '--execute'], only(sysPaused(), { write: 'wall' }))).code, 76);
    assert.equal((await go([...ON_ARGS, '--execute'], only(sysPaused(), { write: 'login' }))).code, 77);
    const badId = await go([...ON_ARGS, '--execute', '--expect-shop-id', SHOP], only(sysPaused(), { shop: OTHER_SHOP }));
    assert.equal(badId.code, 79);
    assert.equal(writesOf(badId).length, 0);
});

test('a task that is 已暂停 for another reason and tells nothing else is UNKNOWN, never guessed: the write goes out once with a warning and only the read-back decides', async () => {
    const bare = () => task({ adDeliveryType: 114, assistTaskInfoMap: undefined });
    // the platform starts it and the words become 调控中: confirmed
    const shown = only(bare());
    const ok = await go([...ON_ARGS, '--execute'], shown);
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.err, /whether the task is paused by hand is not told by its row/);
    assert.match(ok.err, /carries no 继续调控 flag .*the row carries no operation flags at all.*the platform decides/);
    assert.equal(ok.json().task.switch.basis, 'unknown');
    assert.deepEqual([item(ok).outcome, item(ok).observedValue], ['VERIFIED_SUCCESS', ON]);
    assert.equal(sentTo(ok, OP_PATH).length, 1);
    // the room is not live, so the words stay 「关联直播间未开播」 after the start: acknowledged, NOT a success
    const hidden = only(bare(), { resumedCode: 114 });
    const r = await go([...ON_ARGS, '--execute'], hidden);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(sentTo(r, OP_PATH).length, 1, 'never sent again');
    assert.match(r.json().next, /it may or may not have been switched\. Nothing was retried/);
});

test('BLOCKS — nothing is sent: a task the plan does not hold, a deleted task, an ended task, an icon the tab hides or disables (with the platform\'s words)', async () => {
    const hide = (key, flag) => task({ assistTaskInfoMap: { 2: { operation: { [key]: flag } } } });
    const cases = [
        [['--id', LIVE, '--task', OTHER_TASK, '--to', 'off'], freshHeat(), OTHER_TASK, /is not in plan <digits>'s 素材追投 task list as read now/],
        [OFF_ARGS, only(task({ adDeliveryType: 4 })), T1, /reads as deleted \(已删除\): there is nothing to switch/],
        [['--id', LIVE, '--task', T4, '--to', 'on'], freshHeat(), T4, /reads 调控结束: an ended task is not paused or started again — create a new one \(qianchuan heat-start\)/],
        [OFF_ARGS, only(hide('pause', { visible: true, editable: false, reason: '任务开启后需运行满1小时' })), T1, /disables 暂停调控 .*editable false; the platform's reason: 任务开启后需运行满1小时/],
        [ON_ARGS, only(task({ adDeliveryType: 5, assistTaskInfoMap: { 2: { operation: { start: { visible: true, editable: false, reason: '账户余额不足' } } } } })), T1, /disables 继续调控 .*the platform's reason: 账户余额不足/],
    ];
    for (const [argv, state, id, pattern] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], state);
            const it = item(r, id);
            assert.equal(it.outcome, extra.length ? 'FAILED' : 'PREVIEW', String(pattern));
            assert.match(it.detail, pattern);
            assert.equal(writesOf(r).length, 0, `nothing sent: ${pattern}`);
            assert.equal(r.code, extra.length ? 1 : 0);
        }
    }
});

test('THE MATRIX — refused with flag false although status_code is 0: FAILED with the platform\'s words; refused with status_code ≠ 0: FAILED; ignored: ACCEPTED_UNVERIFIED; each sent once', async () => {
    const flagged = await go([...OFF_ARGS, '--execute'], freshHeat({ write: 'flagfalse' }));
    assert.equal(flagged.code, 1);
    assert.equal(item(flagged).outcome, 'FAILED');
    assert.match(item(flagged).detail, /^任务状态不允许操作/);
    assert.deepEqual(flagged.waits, [], 'a refusal is not waited for');
    const refuse = await go([...OFF_ARGS, '--execute'], freshHeat({ write: 'refuse' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.equal(sentTo(refuse, OP_PATH).length, 1, 'never retried');
    const ignored = await go([...OFF_ARGS, '--execute'], freshHeat({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(sentTo(ignored, OP_PATH).length, 1, 'the write is never sent again');
    const wall = await go([...OFF_ARGS, '--execute'], freshHeat({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.deepEqual(wall.seen, [...READS, post(OP_PATH)], 'nothing after the wall');
});

/** A configuration that no longer lists the 净成交 ROI metric (one of heat-tasks' DEFAULT_METRICS): a write's reads ask for the 消耗 metric alone and must not depend on it. */
const withoutNetRoi = (conf) => {
    for (const g of conf.data.ModuleInfo.DataSetInfo.DataSetGroupInfos) g.MetricOrDimension = g.MetricOrDimension.filter((m) => m.Name !== 'total_prepay_and_pay_settle_roi2_1h_assist');
};
const listBodiesOf = (r) => sentTo(r, LIST_PATH).map((s) => JSON.parse(s.body));
/** A plan with more tasks than ten pages of 100 hold, the target the oldest of them (the last row of the whole table). */
const crowded = (target) => [...Array.from({ length: 1005 }, (_, i) => task({ id: String(1800000000000010000n + BigInt(i)), name: `历史任务${i}` })), target];

// ---- the audit of 2026-12-14 ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('a task whose switch is UNKNOWN before the write gets no restore entry: its value is in brackets, not a value this command can write back', async () => {
    const bare = task({ adDeliveryType: 114, assistTaskInfoMap: undefined });
    assert.deepEqual(switchState({ row: { status: { code: 114, group: 'paused', name: '已暂停', detail: '关联直播间未开播' }, operations: null }, raw: { ad: {} } }),
        { value: '(unknown; 已暂停 · 关联直播间未开播 (adDeliveryType 114))', basis: 'unknown' });
    const r = await go([...ON_ARGS, '--execute'], only(bare));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([item(r).outcome, item(r).observedValue], ['VERIFIED_SUCCESS', ON]);
    assert.match(item(r).currentValue, /^\(unknown; .*\)$/);
    assert.equal(item(r).restore, null, 'no restore entry "--to unknown; …"');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.err, /is not told by its row \(unknown; 已暂停 · 关联直播间未开播 \(adDeliveryType 114\)\) — no adOptType/);
    // a switch that reads on / off before the write still has its way back
    const known = await go([...OFF_ARGS, '--execute'], freshHeat());
    assert.deepEqual([item(known).restore.to, known.json().restore.length], [ON, 1]);
});

test('the state is read for THIS task alone (AssistTaskIDs, one page of 20, the 消耗 metric only) before and after the write: a plan with more than 1000 tasks is one read, the target found', async () => {
    const state = freshHeat({ tasks: { [LIVE]: crowded(task()) } });
    const preview = await go(OFF_ARGS, state);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'PREVIEW');
    assert.equal(item(preview).blocked, false);
    assert.equal(sentTo(preview, LIST_PATH).length, 1, 'one list read, not ten pages');
    const r = await go([...OFF_ARGS, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const bodies = listBodiesOf(r);
    assert.equal(bodies.length, 2, 'the state read and the read-back');
    for (const b of bodies) {
        assert.deepEqual(b.Params.AdFilter.AssistTaskFilter, { PrimaryAID: LIVE, AssistTaskScene: 2, AssistTaskIDs: [T1] });
        assert.equal(b.Params.AdFilter.AdStatusFilterType, 30);
        assert.deepEqual(b.Params.PageParams, { Page: 1, PageSize: 20 });
        assert.deepEqual(b.Params.Metrics, ['stat_cost_for_roi2_assist']);
    }
    assert.deepEqual([r.json().listing.total, r.json().listing.returned, r.json().listing.complete], [1, 1, true]);
    // a task the plan does not hold: the narrowed listing is read to its end and says so
    const other = await go(['--id', LIVE, '--task', OTHER_TASK, '--to', 'off', '--execute'], state);
    assert.match(item(other, OTHER_TASK).detail, /is not in plan <digits>'s 素材追投 task list as read now/);
    assert.equal(writesOf(other).length, 0);
});

test('a configuration that does not list the 净成交 ROI metric does not stop the switch: its reads ask for the 消耗 metric alone; without that one it is SCHEMA_MISMATCH and nothing is sent', async () => {
    const preview = await go(OFF_ARGS, freshHeat({ configMutate: withoutNetRoi }));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'PREVIEW');
    const r = await go([...OFF_ARGS, '--execute'], freshHeat({ configMutate: withoutNetRoi }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const noCost = await go([...OFF_ARGS, '--execute'], freshHeat({ configMutate: (conf) => { for (const g of conf.data.ModuleInfo.DataSetInfo.DataSetGroupInfos) g.MetricOrDimension = g.MetricOrDimension.filter((m) => m.Name !== 'stat_cost_for_roi2_assist'); } }));
    assert.equal(noCost.code, 1);
    assert.match(noCost.err, /SCHEMA_MISMATCH.*stat_cost_for_roi2_assist/);
    assert.equal(writesOf(noCost).length, 0);
});
