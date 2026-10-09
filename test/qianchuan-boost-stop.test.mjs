import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boostStop from '../src/commands/qianchuan/boost-stop.mjs';
import { FINISHED, NO_TASK, stopValue } from '../src/commands/qianchuan/boost-stop.mjs';
import { assistOf } from '../src/commands/qianchuan/boost-common.mjs';
import {
    A, AAVID, B, DETAIL_PATH, LATEST_PATH, LIVE, OP_PATH, OTHER_SHOP, SHOP, TASK, TASK_2, assertSignedPost, bj, freshBoost, historyEntry, item, makeBoostGo, noSecrets, plan, sentTo,
    raw, taskEntry, writesOf,
} from './qianchuan-boost-helpers.mjs';

// The write `qianchuan boost-stop`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport, and the request FIDELITY check — the request the command
// builds equals, literally, the one derived from the plan table's own 「结束调控」 dialog (uni-pmc index~28 module 117122 → module 203714 → the batch_update_operation wrapper: POST
// /ad/api/pmc/v1/batch_update_operation with { objects: [{ objectID: <task id>, type: 1 }], optType: 6 }, aavid and gfversion in the QUERY only). It is a FINISH: optType 6 (Frozen), not 2 (Pause) and
// not 3 (Delete). The fake answers only in shapes that code reads; nothing of the detail's assistTaskInfoMap or of the 起量任务 list was ever seen for a plan with a task. Every id and name is made up.

const go = makeBoostGo(boostStop, 'boost-stop');
const get = (p) => `GET ${p}`;
const post = (p) => `POST ${p}`;
const IDENTITY = get('/ad/api/v1/account/user/info');
const ARGS = ['--id', A];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const running = (write = 'ok', over = {}) => freshBoost(write, { tasks: { [A]: taskEntry() }, ...over });
/** The present moment as a window of the 起量任务 list: it started a minute ago and ends in an hour (Beijing time, the page's form). */
const nowWindow = () => { const s = Math.floor(Date.now() / 1000); return historyEntry({ StartTime: bj(s - 60), EndTime: bj(s + 3600) }); };

test('the help says what this is (the page\'s FINISH, not a pause and not a delete), what it cannot promise and the four availability levels', () => {
    const help = boostStop.help;
    assert.match(help.split('\n')[0], /^dy qianchuan boost-stop — END the 一键起量 task of a 推商品 plan \(结束调控\) \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /It is the page's FINISH — neither a pause nor a delete/);
    assert.match(help, /optType: 6\b/);
    assert.match(help, /OperationType\.Frozen/);
    assert.match(help, /promises no way back \(restorable false\)/);
    assert.match(help, /NOT authorized for real execution and never run against the real platform/);
    assert.match(help, /Evidence grade B/);
    assert.match(help, /the two reads disagree, and the plan is BLOCKED/);
    // fail closed (review finding): what cannot be corroborated is BLOCKED too, and where the task is seen is said to be an inference
    assert.match(help, /only when the plan's 起量任务 list \(its newest entry\) corroborates it/);
    assert.match(help, /the entry's times are not in the plain "YYYY-MM-DD HH:mm:ss" form/);
    assert.match(help, /when the list cannot be read at all: no corroboration, no "nothing to stop"/);
    assert.match(help, /is an inference: the plan table's own cell reads the task from the\nplan table's row/);
    assert.match(help, /this command finds no task and sends nothing \(end it in the page\)/);
    assert.match(help, /http is refused for this command/);
    for (const flag of ['--id', '--from', '--execute', '--out', '--aavid']) assert.ok(help.includes(flag), flag);
});

test('usage errors come first and before anything is made or sent: the account, the id, --from, --out, --transport http, an unknown option', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', 'abc'], /not an id/],
        [['--id', `${A},${B}`], /at most 1|takes at most 1/],
        [['--id', '0123'], /leading zeros/],
        [['--id', ''], /--id is required/],
        [[...ARGS, '--from', 'abc'], /--from: "abc" is not an id/],
        [[...ARGS, '--from', '0123'], /leading zeros/],
        [[...ARGS, '--from', `${TASK},${TASK_2}`], /at most 1|takes at most 1/],
        [[...ARGS, '--from', ''], /--from needs at least one id/],
        [[...ARGS, '--aavid', 'abc'], /--aavid must be digits/],
        [[...ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
        [[...ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], /--out/],
        [[...ARGS, '--bogus'], /unknown option --bogus/],
        [[...ARGS, '--to', 'x'], /unknown option --to/],
        [[...ARGS, '--budget', '100'], /unknown option --budget/],
        [[...ARGS, '--agreement', 'x.json'], /unknown option --agreement/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshBoost(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
        assert.equal(r.out, '', 'nothing on stdout');
    }
});

test('a plan with a task: the preview reads the plan only, writes nothing, and prints the request the page\'s 「结束调控」 would send', async () => {
    const state = running();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [get(DETAIL_PATH)], 'a plan that has a task needs no other read');
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).desiredValue], ['PREVIEW', TASK, FINISHED]);
    assert.match(item(r).detail, new RegExp(`will end the plan's 一键起量 task ${TASK} \\(结束调控\\)`));
    assert.deepEqual(res.request, {
        method: 'POST', path: '/ad/api/pmc/v1/batch_update_operation', query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { objects: [{ objectID: TASK, type: 1 }], optType: 6 },
    });
    assert.equal(res.to, 'finished');
    assert.equal(res.optType, 6);
    assert.equal(res.restorable, false);
    assert.deepEqual(res.task, { id: TASK, name: '测试起量任务', budgetYuan: '234.5', startTime: '1790000000', endTime: '1790005400', showStatus: 2 });
    assert.equal(res.detailShape.raise.id, true);
    assert.equal(res.queue, undefined, 'the list is read only when the detail lists no task');
    assert.equal(res.evidence.grade, 'B');
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
    assert.ok(Object.hasOwn(state.tasks, A), 'nothing changed');
});

test('REQUEST FIDELITY and a real finish with the identity check first: identity, the plan, ONE batch_update_operation, the read-back — VERIFIED_SUCCESS', async () => {
    const state = running();
    const r = await go([...ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, get(DETAIL_PATH), post(OP_PATH), get(DETAIL_PATH)]);
    const [finish] = writesOf(r);
    assert.equal(finish.method, 'POST');
    assert.equal(finish.path, '/ad/api/pmc/v1/batch_update_operation');
    assert.deepEqual(finish.query, { aavid: AAVID, gfversion: '1.0.0.1' }, 'the account is in the query');
    assert.deepEqual(JSON.parse(finish.body), { objects: [{ objectID: TASK, type: 1 }], optType: 6 });
    assert.equal(finish.body, '{"objects":[{"objectID":"2000000000000000101","type":1}],"optType":6}', 'the page\'s key order');
    assert.ok(!finish.body.includes('aavid') && !finish.body.includes(AAVID));
    assert.ok(!finish.body.includes(A), 'the body names the TASK, not the plan');
    assertSignedPost(finish);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, FINISHED);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(res.restore, [], 'a finish has no restore: what a finished task can still do is not known');
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.deepEqual(res.answerShape, { status_code: 'int', message: 'text(7)', data: { results: { list: 1, of: { flag: 'boolean', object: 'object(1 keys)' } }, isAsync: 'boolean', taskId: 'text(1)' } });
    assert.equal(res.readBack.task, null);
    assert.ok(!Object.hasOwn(state.tasks, A));
    assert.equal(res.next, undefined);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
    assert.equal(sentTo(r, OP_PATH).length, 1, 'sent once');
});

test('without --expect-* a real finish says so once on stderr and still goes out; another login is 79 and nothing else is sent', async () => {
    const r = await go([...ARGS, '--execute'], running());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(sentTo(r, OP_PATH).length, 1);
    const other = running('ok', { shop: OTHER_SHOP });
    const refused = await go([...ARGS, ...EXEC], other);
    assert.equal(refused.code, 79);
    assert.deepEqual(refused.seen, [IDENTITY]);
    assert.ok(Object.hasOwn(other.tasks, A));
});

test('the read-back decides what "finished" means: the entry gone or its finish not offered (visible false) is finished; an entry that still offers it, or says nothing, is not called finished', async () => {
    const verified = await go([...ARGS, '--execute'], running('ok', { finish: 'flag' }));
    assert.equal(verified.code, 0, verified.err);
    assert.equal(item(verified).outcome, 'VERIFIED_SUCCESS');
    assert.equal(verified.json().readBack.task.id, TASK, 'the entry stays in the detail with its finish no longer offered');
    const stay = await go([...ARGS, '--execute'], running('ok', { finish: 'stay' }));
    assert.equal(stay.code, 1);
    assert.equal(item(stay).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(stay).detail, /a later read shows still listed \(finish offered\)/);
    assert.match(stay.json().next, /read the plan's detail .* before anything else: the task may or may not be finished\. Nothing was retried/);
    const bare = await go([...ARGS, '--execute'], running('ok', { finish: 'bare' }));
    assert.equal(bare.code, 1);
    assert.equal(item(bare).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(bare).detail, /its entry does not say whether the finish is still offered/);
    const ignored = await go([...ARGS, '--execute'], running('ignored'));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(sentTo(ignored, OP_PATH).length, 1);
});

test('the platform fails the object by name: FAILED with its words, the read-back confirms the task is still listed, ONE request; a refusal is FAILED with the platform\'s words (an account id masked)', async () => {
    const partial = await go([...ARGS, '--execute'], running('partial'));
    assert.equal(partial.code, 1);
    assert.equal(item(partial).outcome, 'FAILED');
    assert.match(item(partial).detail, /^任务状态不允许操作/);
    assert.match(item(partial).detail, /A later read confirms the value did not change|a later read/i);
    assert.deepEqual(partial.json().restore, []);
    assert.equal(sentTo(partial, OP_PATH).length, 1);
    const refuse = await go([...ARGS, '--execute'], running('refuse'));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.equal(sentTo(refuse, OP_PATH).length, 1, 'never retried');
    noSecrets(refuse);
});

test('the answer is lost after the platform finished the task: INDETERMINATE → the read-back shows it finished → OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    for (const write of ['lost', 'empty']) {
        const state = running(write);
        const r = await go([...ARGS, '--execute'], state);
        assert.ok(!Object.hasOwn(state.tasks, A), `${write}: the fake platform did apply it`);
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.match(r.err, /OUTCOME_UNKNOWN/);
        assert.equal(sentTo(r, OP_PATH).length, 1, write);
    }
});

test('the answer names another object than the task: the answer cannot be attributed (INDETERMINATE), the read-back only observes — attribution is by the TASK id, not the plan id', async () => {
    const r = await go([...ARGS, '--execute'], running('stranger'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.json().anomalies.join(' '), /the answer list names id <digits>, which was not a target of this write/, 'a stranger\'s id is masked');
    assert.match(r.json().anomalies.join(' '), new RegExp(`id ${TASK} was a target of this write but appears nowhere in the answer`), 'the TASK is the target the answer must name');
    assert.match(item(r).detail, /structurally inconsistent|cannot be attributed|observed/);
});

test('a wall in the answer: INDETERMINATE, nothing read after it, exit 76; the platform\'s login words are 77', async () => {
    const wall = await go([...ARGS, '--execute'], running('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), post(OP_PATH));
    const login = await go([...ARGS, '--execute'], running('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    assert.equal(sentTo(login, OP_PATH).length, 1);
});

test('no task listed: NO_CHANGE_NEEDED, nothing sent — and the claim is cross-checked with the plan\'s 起量任务 list (its newest entry), shown in the result', async () => {
    const empty = await go([...ARGS, '--execute'], freshBoost());
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.seen, [get(DETAIL_PATH), post(LATEST_PATH)]);
    assert.equal(item(empty).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(empty.json().platformWrites, 0);
    assert.equal(sentTo(empty, OP_PATH).length, 0);
    assert.equal(empty.json().task, null);
    assert.deepEqual(empty.json().queue, { newest: null });
    // an OLD entry agrees with "nothing is running"
    const old = await go(ARGS, freshBoost('ok', { history: { [A]: [historyEntry()] } }));
    assert.equal(old.code, 0);
    assert.equal(item(old).outcome, 'NO_CHANGE_NEEDED', 'a preview already says there is nothing to do');
    assert.equal(old.json().queue.windowContainsNow, false);
    assert.equal(old.json().queue.newest.budgetYuan, '345.6');
});

test('no task listed but the 起量任务 list shows a task running RIGHT NOW: the two reads disagree — BLOCKED (nothing sent), not "nothing to stop"', async () => {
    const state = freshBoost('ok', { history: { [A]: [nowWindow()] } });
    const preview = await go(ARGS, state);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).blocked, true);
    assert.match(item(preview).detail, /the two reads disagree, so this tool cannot tell what to finish/);
    assert.equal(preview.json().queue.windowContainsNow, true);
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(sentTo(r, OP_PATH).length, 0);
    assert.equal(r.json().platformWrites, 0);
});

test('no task listed and the newest entry\'s times are in a form this tool does not read: the entry cannot be placed against the present moment, so "nothing to stop" is NOT claimed — BLOCKED, nothing sent, the raw times in the result (fail closed; the review finding: this ended NO_CHANGE_NEEDED, exit 0)', async () => {
    const now = Math.floor(Date.now() / 1000);
    const forms = {
        'an ISO time with an offset': (t) => `${bj(t).replace(' ', 'T')}+08:00`,
        'an ISO time in UTC (Z)': (t) => new Date(t * 1000).toISOString(),
        'slashes': (t) => bj(t).replace(/-/g, '/'),
        'Unix seconds as text': (t) => String(t),
        'Unix milliseconds as text': (t) => String(t * 1000),
        'a plain time with an offset after it': (t) => `${bj(t)}+08:00`,
    };
    for (const [label, fmt] of Object.entries(forms)) {
        // a task that IS running now (the case that used to read "nothing to stop")
        const state = freshBoost('ok', { detail: 'nomap', history: { [A]: [historyEntry({ StartTime: fmt(now - 600), EndTime: fmt(now + 3000), Budget: 12345000 })] } });
        const preview = await go(ARGS, state);
        assert.equal(preview.code, 0, `${label}: a preview never fails`);
        assert.equal(item(preview).blocked, true, label);
        assert.notEqual(item(preview).outcome, 'NO_CHANGE_NEEDED', label);
        assert.match(item(preview).detail, /the newest entry of the plan's 起量任务 list \(start ".*", end ".*"\) has times in a form this tool does not read \(only the plain "YYYY-MM-DD HH:mm:ss" is compared; the format of that list was never seen\)/, label);
        assert.match(item(preview).detail, /"nothing to stop" is not claimed\. Nothing is sent: read the plan in the page, or qianchuan boost-tasks, and end a running task there/, label);
        assert.equal(preview.json().queue.windowContainsNow, null, label);
        assert.equal(preview.json().queue.newest.startTime, fmt(now - 600), `${label}: the raw text of the platform is in the result: the first real run shows the format`);
        assert.equal(preview.json().overall, 'PREVIEW_ONLY', label);
        const r = await go([...ARGS, ...EXEC], state);
        assert.equal(r.code, 1, label);
        assert.equal(item(r).outcome, 'FAILED', label);
        assert.equal(item(r).notSent, true, label);
        assert.equal(r.json().platformWrites, 0, label);
        assert.equal(r.json().overall, 'FAILED', label);
        assert.equal(sentTo(r, OP_PATH).length, 0, `${label}: nothing was sent`);
        // with --from the same: the plan is blocked before any expectation is compared
        const from = await go([...ARGS, '--from', TASK, '--execute'], state);
        assert.equal(from.code, 1, label);
        assert.equal(item(from).outcome, 'FAILED', label);
        assert.equal(item(from).notSent, true, label);
        assert.equal(sentTo(from, OP_PATH).length, 0, label);
    }
    // a long platform text is shortened in the MESSAGE (40 characters) and whole in the result
    const longText = await go(ARGS, freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: 'x'.repeat(60), EndTime: 'y'.repeat(60) })] } }));
    assert.match(item(longText).detail, new RegExp(`\\(start "${'x'.repeat(40)}…", end "${'y'.repeat(40)}…"\\)`));
    assert.equal(longText.json().queue.newest.startTime, 'x'.repeat(60));
    // an OLD entry in such a form cannot be told from a running one either: blocked, not "already over"
    const old = await go([...ARGS, '--execute'], freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: '2020-01-01T00:00:00Z', EndTime: '2020-01-01T01:00:00Z' })] } }));
    assert.equal(old.code, 1);
    assert.equal(item(old).notSent, true);
    assert.equal(old.json().queue.windowContainsNow, null);
    // the forms that ARE read are placed: the T form of the plain time running now is the disagreement (true), an old one is nothing to stop (false)
    const tRunning = await go(ARGS, freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: bj(now - 60).replace(' ', 'T'), EndTime: bj(now + 3600).replace(' ', 'T') })] } }));
    assert.equal(tRunning.json().queue.windowContainsNow, true);
    assert.match(item(tRunning).detail, /the two reads disagree/);
    const tOld = await go(ARGS, freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: '2020-01-01T00:00:00', EndTime: '2020-01-01T01:00:00' })] } }));
    assert.equal(tOld.json().queue.windowContainsNow, false);
    assert.equal(item(tOld).outcome, 'NO_CHANGE_NEEDED');
    // an entry that has not started yet is not running either (and is placed): nothing to stop now
    const future = await go(ARGS, freshBoost('ok', { history: { [A]: [historyEntry({ StartTime: bj(now + 7200), EndTime: bj(now + 10800) })] } }));
    assert.equal(future.json().queue.windowContainsNow, false);
});

test('the list that cannot be read corroborates nothing: a busy service or an answer of another shape BLOCKS the plan (nothing sent, said on stderr and in the detail) instead of calling it finished; a wall or a login in it stops the run', async () => {
    for (const latest of ['error', 'garbled']) {
        const preview = await go(ARGS, freshBoost('ok', { latest }));
        assert.equal(preview.code, 0, `${latest}: a preview never fails`);
        assert.equal(item(preview).blocked, true, latest);
        assert.notEqual(item(preview).outcome, 'NO_CHANGE_NEEDED', latest);
        assert.match(item(preview).detail, /the plan's detail lists no 一键起量 task, and the plan's 起量任务 list could not be read \(.*\), so nothing corroborates "no task is running" \(the detail's map was never seen with a task\) and this tool does not claim it\. Nothing is sent/, latest);
        const r = await go([...ARGS, '--execute'], freshBoost('ok', { latest }));
        assert.equal(r.code, 1, `${latest}: ${r.err}`);
        assert.equal(item(r).outcome, 'FAILED', latest);
        assert.equal(item(r).notSent, true, latest);
        assert.equal(r.json().platformWrites, 0, latest);
        assert.ok(r.json().queue.unavailable, latest);
        assert.equal(r.json().queue.newest, undefined, latest);
        assert.match(r.err, /起量任务 list could not be read .*"no task is running" cannot be confirmed: the plan is blocked, nothing is sent/, latest);
        assert.equal(sentTo(r, OP_PATH).length, 0, latest);
    }
    // a plan whose detail DOES list a task needs no corroboration: the list is not even read, and the finish goes out
    const listed = await go([...ARGS, '--execute'], running('ok', { latest: 'error' }));
    assert.equal(listed.code, 0, listed.err);
    assert.equal(sentTo(listed, LATEST_PATH).length, 0, 'the list is read only when the detail lists no task');
    assert.equal(sentTo(listed, OP_PATH).length, 1);
    const walled = await go([...ARGS, '--execute'], freshBoost('ok', { latestBroken: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal(walled.code, 76, 'a wall in the cross-check stops the run');
    assert.equal(sentTo(walled, OP_PATH).length, 0);
    const loggedOut = await go([...ARGS, '--execute'], freshBoost('ok', { latestBroken: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) }));
    assert.equal(loggedOut.code, 77);
    assert.equal(sentTo(loggedOut, OP_PATH).length, 0);
});

test('--from is the task id the operator expects: a plan whose task is another one, or has none, is STATE_CONFLICT (nothing sent), in a preview and in a run; the right one is written', async () => {
    const wrong = await go([...ARGS, '--from', TASK_2], running());
    assert.equal(wrong.code, 0, 'a preview never fails');
    assert.equal(item(wrong).outcome, 'STATE_CONFLICT');
    assert.match(item(wrong).detail, new RegExp(`approved baseline was ${TASK_2}, but this target currently reads ${TASK}`));
    assert.match(wrong.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    const refused = await go([...ARGS, '--from', TASK_2, '--execute'], running());
    assert.equal(refused.code, 1);
    assert.equal(item(refused).outcome, 'STATE_CONFLICT');
    assert.equal(sentTo(refused, OP_PATH).length, 0);
    const none = await go([...ARGS, '--from', TASK, '--execute'], freshBoost());
    assert.equal(none.code, 1);
    assert.equal(item(none).outcome, 'STATE_CONFLICT');
    assert.match(item(none).detail, /currently reads \(no boost task\)/, 'an expectation the plan does not meet is a conflict, not "nothing to do"');
    assert.equal(sentTo(none, OP_PATH).length, 0);
    const right = await go([...ARGS, '--from', TASK, '--execute'], running());
    assert.equal(right.code, 0, right.err);
    assert.equal(item(right).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(right.seen, [get(DETAIL_PATH), get(DETAIL_PATH), post(OP_PATH), get(DETAIL_PATH)], 'the plan is read again immediately before the write');
});

test('a task that changed between the read and the send is caught by the re-read: STATE_CONFLICT, nothing sent', async () => {
    const state = running();
    let reads = 0;
    state.readBroken = () => { reads += 1; if (reads === 2) state.tasks[A] = taskEntry({ id: TASK_2 }); };
    const r = await go([...ARGS, '--from', TASK, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, new RegExp(`state changed after approval \\(approved ${TASK}, now ${TASK_2}\\)`));
    assert.equal(sentTo(r, OP_PATH).length, 0);
});

test('the platform\'s own finish flag is a WARNING, not a block: read false it is said and the finish is still sent ONCE — the platform, which enforces it, refuses with its words', async () => {
    for (const [finish, pattern] of [
        [{ visible: true, editable: false, reason: '任务已结束' }, /reads disabled for this task.*editable false.*the platform's reason: 任务已结束.*will most likely refuse the finish.*This is a warning, not a block/s],
        [{ visible: false, editable: true, reason: '' }, /reads hidden for this task.*visible false.*no reason given/s],
    ]) {
        const state = freshBoost('ok', { tasks: { [A]: taskEntry({ operation: { finish } }) } });
        const preview = await go(ARGS, state);
        assert.equal(item(preview).blocked, false);
        assert.equal(item(preview).outcome, 'PREVIEW');
        assert.match(item(preview).detail, /WARNING: the platform's own finish flag for this task reads false \(see warnings\); it will most likely refuse/);
        assert.match(preview.json().warnings.join(' '), pattern);
        assert.match(preview.err, /note: the plan table's 结束调控 control reads/);
        const r = await go([...ARGS, '--execute'], state);
        assert.equal(r.code, 1);
        assert.equal(item(r).outcome, 'FAILED', 'the read-back does not contradict the refusal (a finish that was not offered before shows nothing new by not being offered now)');
        assert.match(item(r).detail, /the platform refused this write and said why: status_code 40013 — 当前任务不支持结束调控/);
        assert.equal(sentTo(r, OP_PATH).length, 1, 'sent once, not retried');
        assert.ok(Object.hasOwn(state.tasks, A), 'the task is untouched');
        const lenient = await go([...ARGS, '--execute'], freshBoost('ok', { tasks: { [A]: taskEntry({ operation: { finish } }) }, enforceGate: false }));
        assert.equal(lenient.code, 0, lenient.err);
        assert.equal(item(lenient).outcome, 'VERIFIED_SUCCESS', 'nothing was blocked on this side');
    }
    const open = await go(ARGS, freshBoost('ok', { tasks: { [A]: taskEntry({ operation: { finish: { visible: true, editable: true } } }) } }));
    assert.equal(open.json().warnings, undefined);
    const absent = await go(ARGS, freshBoost('ok', { tasks: { [A]: taskEntry({ operation: {} }) } }));
    assert.equal(absent.json().warnings, undefined, 'a task that states no finish flag warns of nothing');
});

test('an answer of another shape stops the run BEFORE any write (SCHEMA_MISMATCH): a map that is not an object, an entry with a bad id or flag, a plan the platform does not know', async () => {
    const cases = [
        ['a map that is not an object', { mapOverride: [] }, /assistTaskInfoMap" is not an object/],
        ['an entry with an id that is not an id', { mapOverride: { 1: { id: 'abc' } } }, /"id" is text that is not an id/],
        ['a finish flag that is not true/false', { tasks: { [A]: taskEntry({ operation: { finish: { visible: 'yes' } } }) } }, /operation\.finish\.visible" is not true\/false/],
        ['a budget that is not digits', { tasks: { [A]: taskEntry({ budget: 'many' }) } }, /"budget" is not digits/],
    ];
    for (const [label, over, pattern] of cases) {
        const r = await go([...ARGS, '--execute'], freshBoost('ok', over));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.match(r.err, pattern, label);
        assert.equal(sentTo(r, OP_PATH).length, 0, `${label}: nothing was sent`);
    }
    const unknown = await go(['--id', '1000000000000000777', '--execute'], freshBoost());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /PLATFORM_ERROR.*40004.*计划不存在/s);
    assert.equal(sentTo(unknown, OP_PATH).length, 0);
});

test('a 推直播间 plan\'s task id is treated like any plan\'s here: the command finishes what the detail lists (this tool builds only the assist-task finish); a deleted plan with no task needs nothing', async () => {
    const live = freshBoost('ok', { tasks: { [LIVE]: taskEntry() } });
    const r = await go(['--id', LIVE, '--execute'], live);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, LIVE).outcome, 'VERIFIED_SUCCESS');
    const deleted = await go(ARGS, freshBoost('ok', { plans: { [A]: plan({ smartBidType: 0, budget: '50000000', adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' }) } }));
    assert.equal(deleted.code, 0);
    assert.equal(item(deleted).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(deleted.json().plan.deleted, true);
});

test('prototype keys in the platform\'s answer are data: an operation block with __proto__ / constructor / toString keys does not change what is read', async () => {
    const entry = JSON.parse(JSON.stringify(taskEntry()).replace('"finish"', '"__proto__":{"visible":false},"constructor":{"visible":false},"finish"'));
    const state = freshBoost('ok', { tasks: { [A]: entry } });
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).blocked, false);
    assert.deepEqual(r.json().detailShape.raise.operations, ['pause', 'finish', 'statistics']);
});

test('stopValue: finished when the task is gone, another task is listed, or its finish is not offered; still listed otherwise', () => {
    const after = (map) => ({ assist: assistOf({ assistTaskInfoMap: map }, 'x') });
    assert.equal(stopValue(after(undefined), TASK), FINISHED);
    assert.equal(stopValue(after({}), TASK), FINISHED);
    assert.equal(stopValue(after({ 1: taskEntry({ id: TASK_2 }) }), TASK), FINISHED, 'another task is listed now: the one asked about is gone');
    assert.equal(stopValue(after({ 1: { showStatus: 1, operation: { create: { visible: true } } } }), TASK), FINISHED, 'an entry without an id is no task');
    assert.equal(stopValue(after({ 1: taskEntry() }), TASK), 'still listed (finish offered)');
    assert.equal(stopValue(after({ 1: taskEntry({ operation: { finish: { visible: false, editable: false } } }) }), TASK), FINISHED);
    // the finish was not offered BEFORE the write either: the same read shows nothing new
    const offeredBefore = after({ 1: taskEntry() });
    const hiddenBefore = after({ 1: taskEntry({ operation: { finish: { visible: false } } }) });
    const hiddenNow = after({ 1: taskEntry({ operation: { finish: { visible: false } } }) });
    assert.equal(stopValue(hiddenNow, TASK, offeredBefore), FINISHED, 'offered before, not offered now: finished');
    assert.match(stopValue(hiddenNow, TASK, hiddenBefore), /^still listed \(its finish was not offered before the write either/, 'not offered before either: nothing new');
    assert.equal(stopValue(hiddenNow, TASK, after({})), FINISHED, 'no task listed before: the read is new');
    assert.equal(stopValue(after({}), TASK, hiddenBefore), FINISHED, 'the entry is gone: finished whatever it was before');
    assert.equal(stopValue(after({ 1: taskEntry({ operation: { finish: { editable: true } } }) }), TASK), 'still listed (its entry does not say whether the finish is still offered)');
    assert.equal(stopValue(after({ 1: { id: TASK } }), TASK), 'still listed (its entry does not say whether the finish is still offered)');
    assert.equal(NO_TASK, '(no boost task)');
});

test('the cleanup is observed: every run — preview, real, refused, blocked, conflicting, wall, login, schema mismatch, usage error — closed as many transports as it made', async () => {
    let made = 0;
    for (const [argv, state, expectMade] of [
        [ARGS, running(), 1], [[...ARGS, '--execute'], running('refuse'), 1], [[...ARGS, '--execute'], running('wall'), 1], [[...ARGS, '--execute'], running('login'), 1],
        [[...ARGS, '--execute'], freshBoost('ok', { mapOverride: [] }), 1], [[...ARGS, '--from', TASK_2, '--execute'], running(), 1],
        [[...ARGS, '--execute'], freshBoost('ok', { history: { [A]: [nowWindow()] } }), 1], [['--id', 'x'], freshBoost(), 0],
    ]) {
        const r = await go(argv, state, { expectMade });
        made += r.factory.made;
        assert.equal(r.factory.closed, r.factory.made);
    }
    assert.equal(made, 7);
});
