import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as reportDownloadDelete from '../src/commands/qianchuan/report-download-delete.mjs';
import { deletionText, stillListed } from '../src/commands/qianchuan/report-download-delete.mjs';
import { READ_BACK_WAITS_MS } from '../src/commands/qianchuan/read-back.mjs';
import { LIST_STATUS, LIST_STATUS_LABELS } from '../src/commands/qianchuan/report-common.mjs';
import { readBackTask } from '../src/commands/qianchuan/report-download-common.mjs';
import {
    AAVID, GFVERSION, ID, LIST_PATH, NOW, NOW_S, OTHER_SHOP, SHOP, UPDATE_PATH, assertSigned, fresh, item, makeGo, noSecrets, pageFactory, platform, raw, task, writesOf, WRITE_PATHS,
} from './qianchuan-report-platform.mjs';
import { assertWriteMatrixExtras } from './qianchuan-report-matrix.mjs';
import { assertClosesItself } from './qianchuan-report-direct.mjs';

// `qianchuan report-download-delete`: DELETE one export task (QC-15) against a fake platform behind the REAL page transport. The request is built from the 下载任务 page's
// own code (grade B); the platform below answers only in shapes that code reads. The matrix of test/write-reference.test.mjs applies to it: a preview writes nothing, a real
// write goes through the identity check, a drifted expectation is not sent, a refusal / a lost answer / an empty answer / an accepted-but-unapplied write / a wall / a login
// answer each end as their own outcome, the absence read-back is proven (never assumed), and usage errors come before anything is made. Every id and name is made up.
// The read-back is PATIENT (read-back.mjs): while the task is still listed, the list of its day is read again after 2.5 s, 4 s and 6 s — reads only. The runner records the waits a command
// asks for (r.waits, from ctx.sleep) and never waits; the fake's 'lag' / 'slowlag' / 'lostlag' write modes make its list drop the task late.

const go = makeGo(reportDownloadDelete, 'report-download-delete');
const ARGS = ['--id', ID(1)];
const NAME_1 = '导出文件1.csv';
/** Every wait the read-back has: the list was read four times and still showed the task. */
const ALL_WAITS = [2500, 4000, 6000];
/** The requests that read the list of the 下载任务 page: the locating read before the write, then the read-backs. */
const listReads = (r) => r.factory.sent.filter((s) => s.path === LIST_PATH);
const updatesOf = (r) => r.factory.sent.filter((s) => s.path === UPDATE_PATH);

test('a preview reads the task list and writes nothing: exit 0, the task and what it would become side by side, the request that would be sent', async () => {
    const state = fresh();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${LIST_PATH}`], 'one list read (the task is on the first page)');
    assert.equal(state.updates.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], [NAME_1, 'deleted', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'GET', path: UPDATE_PATH, query: { downloadId: ID(1), operateType: 3, aavid: '<digits>', gfversion: GFVERSION } });
    assert.match(res.note, /nothing was written; add --execute/);
    assert.equal(res.restorable, false);
    assert.deepEqual(res.restore, []);
    assert.equal(res.task.downloadId, ID(1));
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.deepEqual(r.waits, [], 'a preview has no read-back to wait for');
    assert.equal(Object.hasOwn(res, 'readBack'), false);
    noSecrets(r);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    // the list read is the page's own: newest first, the picker's whole reach as the window, the tool's default page size
    assert.deepEqual(state.listQueries[0], {
        page: '1', pageSize: '10', sortField: 'createTime', sortType: '2', startTime: '2026-09-01 00:00:00', endTime: '2026-09-30 23:59:59', aavid: AAVID, gfversion: GFVERSION,
    });
});

test('a real delete: identity first, the task located, the ONE signed GET the page sends, the read-back of the day — VERIFIED_SUCCESS, with no way back', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${LIST_PATH}`, `GET ${UPDATE_PATH}`, `GET ${LIST_PATH}`]);
    const [sent] = writesOf(r);
    assert.equal(sent.method, 'GET');
    assert.equal(sent.path, UPDATE_PATH);
    assert.deepEqual([...new URL(sent.url).searchParams], [['downloadId', ID(1)], ['operateType', '3'], ['aavid', AAVID], ['gfversion', GFVERSION]]);
    assert.equal(sent.body, null);
    assertSigned(sent);
    assert.equal(state.tasks.some((t) => t.downloadId === ID(1)), false, 'the fake platform did delete it');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'deleted');
    assert.deepEqual(res.restore, [], 'a delete cannot be undone: nothing to write back');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    // the read-back asked for the day the task was created, not for the whole window
    assert.deepEqual([state.listQueries.at(-1).startTime, state.listQueries.at(-1).endTime], ['2026-09-30 00:00:00', '2026-09-30 23:59:59']);
    // the task was gone from the list at once: nothing was waited for, the list was read once after the write, and the result says nothing about reads
    assert.deepEqual(r.waits, []);
    assert.equal(listReads(r).length, 2, 'the locating read and one read-back');
    assert.equal(Object.hasOwn(res, 'readBack'), false);
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent — not the list, not the write', async () => {
    const state = fresh('ok', undefined, { shop: '9100000000000002' });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.updates.length, 0);
    assert.equal(state.tasks.length, 3);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const r = await go([...ARGS, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('--from guards the file name: the name as expected is deleted (with one more read just before), another name is STATE_CONFLICT and nothing is sent', async () => {
    const ok = fresh();
    const r = await go([...ARGS, '--from', NAME_1, '--execute'], ok);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${LIST_PATH}`, `GET ${LIST_PATH}`, `GET ${UPDATE_PATH}`, `GET ${LIST_PATH}`], 'locate, the conflict re-read, the write, the read-back');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const drift = fresh();
    const r2 = await go([...ARGS, '--from', '别的文件.csv', '--execute'], drift);
    assert.equal(r2.code, 1);
    assert.equal(item(r2).outcome, 'STATE_CONFLICT');
    assert.match(item(r2).detail, /approved baseline was 别的文件\.csv, but this target currently reads 导出文件1\.csv/);
    assert.equal(drift.updates.length, 0);
    assert.equal(r2.json().overall, 'REFUSED');
    assert.deepEqual(r2.waits, [], 'nothing was sent, so there is no read-back to wait between');
    // a preview with a drifted --from shows STATE_CONFLICT, says so on stderr and still exits 0
    const r3 = await go([...ARGS, '--from', '别的文件.csv'], fresh());
    assert.equal(r3.code, 0, r3.err);
    assert.equal(item(r3).outcome, 'STATE_CONFLICT');
    assert.match(r3.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    // the task disappears between the first read and the write: the conflict re-read finds nothing, nothing is sent
    const vanishing = fresh();
    let listReads = 0;
    const base = vanishing.tasks;
    vanishing.listBroken = (q) => {
        listReads += 1;
        const rows = listReads === 1 ? base : [];
        return { status_code: 0, message: 'success', data: { downloadTaskDtOs: rows, pagination: { totalNum: String(rows.length) } }, q };
    };
    const r4 = await go([...ARGS, '--from', NAME_1, '--execute'], vanishing);
    assert.equal(item(r4).outcome, 'STATE_CONFLICT');
    assert.match(item(r4).detail, /could not be re-read immediately before writing/);
    assert.equal(vanishing.updates.length, 0);
});

test('a task that is not in the window (or a window that could not be read to its end) is not sent: FAILED, notSent, exit 1 — and the reason says which', async () => {
    const state = fresh();
    const r = await go(['--id', ID(99), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(item(r).unlocated, true);
    assert.match(item(r).detail, /no task with this downloadId between 2026-09-01 and 2026-09-30 \(3 of 3 task\(s\)/);
    assert.equal(state.updates.length, 0);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().task, null);
    // the preview of an unknown task is a preview: exit 0, "not found; nothing would be sent"
    const p = await go(['--id', ID(99)], fresh());
    assert.equal(p.code, 0, p.err);
    assert.equal(item(p).unlocated, true);
    // a listing that says more exist than it delivers was not read to its end: the task MAY exist, and that is what is said
    const lying = fresh('ok', undefined, { lieTotal: (n) => n + 4 });
    const r2 = await go(['--id', ID(99), '--execute'], lying);
    assert.match(item(r2).detail, /was not read to its end.*so the task may exist/);
    assert.equal(lying.updates.length, 0);
    // narrowing the window to a period the task is not in
    const old = fresh('ok', [task(1, { createTime: NOW_S - 20 * 86400 })]);
    const r3 = await go([...ARGS, '--start', '2026-09-28', '--end', '2026-09-30', '--execute'], old);
    assert.match(item(r3).detail, /no task with this downloadId between 2026-09-28 and 2026-09-30/);
    assert.equal(old.updates.length, 0);
});

test('a listed task whose createTime is not Unix seconds (a time in milliseconds) stops the run BEFORE the write: the read-back window is the day of createTime, and the emptiness of a garbage window must never read as "deleted"', async () => {
    // the platform lists the task for any sane window but sends its createTime in milliseconds, acknowledges the delete WITHOUT applying it, and answers an empty list for a window that is no calendar day
    const state = fresh('ignored', [task(1)]);
    const windows = [];
    state.listBroken = (q) => {
        windows.push(q.startTime);
        if (!/^\d{4}-\d{2}-\d{2} /.test(q.startTime)) return { status_code: 0, message: 'success', data: { downloadTaskDtOs: [], pagination: { totalNum: '0' } } };
        return { status_code: 0, message: 'success', data: { downloadTaskDtOs: [{ ...state.tasks[0], createTime: state.tasks[0].createTime * 1000 }], pagination: { totalNum: '1' } } };
    };
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /SCHEMA_MISMATCH.*"createTime" is \d+.*not a Unix time in seconds/);
    assert.equal(state.updates.length, 0, 'nothing was written');
    assert.equal(r.json === undefined || r.out === '', true, 'and no result claims a deletion');
    assert.deepEqual(windows.filter((w) => !/^\d{4}-\d{2}-\d{2} /.test(w)), [], 'a window that is no calendar day was never asked for');
    // the read-back itself refuses a createTime it cannot make a day of — before any request
    const none = { request() { throw new Error('no request may be made for a garbage window'); }, close() {} };
    for (const createTime of [1790000000000, 0, -1, 1.5, Number.NaN, '1790000000', null, undefined]) {
        await assert.rejects(() => readBackTask(none, { aavid: '5550001' }, ID(1), createTime, (x) => x), (e) => e.code === 'SCHEMA_MISMATCH' && /read-back/.test(e.message), String(createTime));
    }
});

test('the page shuts an 优化师 login (pageRole 515) out of the download tasks — the help and EVERY result (preview and run) say that this tool does not check the role and sends the request the page would never build', async () => {
    assert.match(reportDownloadDelete.help, /优化师[^\n]*pageRole 515/);
    assert.match(reportDownloadDelete.help, /does not check the login's role/);
    const preview = await go(ARGS, fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.json().roleLimit, /builds no[^\n]*button.*优化师[^\n]*pageRole 515.*does not check the login's role.*never been seen/s);
    const real = await go([...ARGS, '--execute'], fresh());
    assert.equal(typeof real.json().roleLimit, 'string');
    assert.equal(real.json().roleLimit, preview.json().roleLimit, 'the same words in the run as in the preview');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms the task is still there, ONE write, exit 1 — and nothing is waited for: a refused delete applied nothing', async () => {
    const state = fresh('refuse');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.equal(r.seen.filter((s) => s === `GET ${UPDATE_PATH}`).length, 1, 'never retried');
    assert.equal(state.tasks.length, 3);
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
    // (c) the read-back shows the task still listed and would be repeated for any other answer; for a refusal it is read once
    assert.deepEqual(r.waits, []);
    assert.equal(listReads(r).length, 2, 'the locating read and one read-back');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false);
});

test('the answer is lost after the platform applied the delete: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const state = fresh('lost');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(state.tasks.some((t) => t.downloadId === ID(1)), false, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.seen.filter((s) => s === `GET ${UPDATE_PATH}`).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.waits, [], 'the task was gone at once: a lost answer is not waited for either');
});

test('an empty 200 is not an answer: applied → OBSERVED_DESIRED_STATE; not applied (a lost delete that did nothing) stays INDETERMINATE', async () => {
    const applied = await go([...ARGS, '--execute'], fresh('empty'));
    assert.equal(item(applied).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(applied).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(applied.code, 1);
    assert.deepEqual(applied.waits, []);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED — the read-back still shows the task, and says what it reads (never "deleted") — after every wait the read-back has (the day is read four times in all, reads only)', async () => {
    const state = fresh('ignored');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, 'not deleted (Finished (生成完成))');
    assert.match(item(r).detail, /a later read shows not deleted \(Finished \(生成完成\)\), which is neither the previous value \(导出文件1\.csv\) nor the requested deleted/);
    // (e) accepted and never applied: the task is listed every time, so every wait is used and the verdict is the one it always was
    assert.deepEqual(r.waits, ALL_WAITS);
    assert.equal(listReads(r).length, 5, 'the locating read, then the read-back four times');
    assert.deepEqual(r.json().readBack, { reads: 4 });
    assert.equal(r.json().platformWrites, 1);
    assert.equal(updatesOf(r).length, 1, 'the delete was sent once, however long the read-back waited');
    assert.equal(state.updates.length, 1);
    assert.equal(state.tasks.some((t) => t.downloadId === ID(1)), true);
});

test('the list drops the deleted task only a moment after the write (a lagging list): the day is read again after ONE wait of 2.5 s and the run ends as if the task had been gone at once — VERIFIED_SUCCESS, deleted, says it took two reads, and the delete was sent once', async () => {
    const state = fresh('lag');
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, [2500], 'one wait between the two read-backs');
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'deleted');
    assert.deepEqual(r.json().readBack, { reads: 2 }, 'the result says how many reads it took');
    assert.deepEqual(r.json().restore, []);
    // READS ONLY: the locating read, the ONE delete, the day read twice — nothing else
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${LIST_PATH}`, `GET ${UPDATE_PATH}`, `GET ${LIST_PATH}`, `GET ${LIST_PATH}`]);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(writesOf(r).length, 1);
    assert.equal(state.updates.length, 1);
    assert.equal(state.tasks.some((t) => t.downloadId === ID(1)), false, 'the fake platform did delete it');
    assert.equal(r.json().task.downloadId, ID(1), 'the rest of the result is what it is for a task that was gone at once');
    noSecrets(r);
});

test('a list that lags for longer than the waits cover (the task is gone from the tenth read): the day is read four times in all, every wait is used, and the run ends as it always ended — ACCEPTED_UNVERIFIED, not deleted — with ONE delete', async () => {
    const state = fresh('slowlag');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, 'not deleted (Finished (生成完成))');
    assert.match(item(r).detail, /a later read shows not deleted \(Finished \(生成完成\)\), which is neither the previous value \(导出文件1\.csv\) nor the requested deleted/);
    assert.deepEqual(r.waits, ALL_WAITS);
    assert.deepEqual(r.json().readBack, { reads: 4 });
    assert.deepEqual(r.seen, [`GET ${LIST_PATH}`, `GET ${UPDATE_PATH}`, ...Array(4).fill(`GET ${LIST_PATH}`)], 'the delete once, then reads and nothing else');
    assert.equal(r.json().platformWrites, 1);
    assert.equal(writesOf(r).length, 1, 'never a second delete, however long the wait');
    assert.equal(state.updates.length, 1);
    assert.equal(state.tasks.some((t) => t.downloadId === ID(1)), true, 'the platform had not dropped the task when the read-back ended');
});

test('the task is gone at the LAST read the read-back has (the fourth): every wait was used and the absence is found — VERIFIED_SUCCESS after four reads; one read later (the fifth) it is too late and the run ends unverified', async () => {
    const last = await go([...ARGS, '--execute'], fresh('lag', undefined, { lagAfter: 3 }));
    assert.equal(last.code, 0, last.err);
    assert.equal(item(last).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(last).observedValue, 'deleted');
    assert.deepEqual(last.waits, ALL_WAITS);
    assert.deepEqual(last.json().readBack, { reads: 4 });
    assert.equal(listReads(last).length, 5, 'the locating read, then the read-back four times');
    assert.equal(updatesOf(last).length, 1);
    const late = await go([...ARGS, '--execute'], fresh('lag', undefined, { lagAfter: 4 }));
    assert.equal(late.code, 1);
    assert.equal(item(late).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(late).observedValue, 'not deleted (Finished (生成完成))');
    assert.deepEqual(late.waits, ALL_WAITS);
    assert.deepEqual(late.json().readBack, { reads: 4 });
    assert.equal(updatesOf(late).length, 1);
});

test('a read-back that cannot be read at all ends at once: a SCHEMA_MISMATCH at the first read after the write is the run\'s report (the delete stays ACCEPTED_UNVERIFIED, sent once) and nothing is waited for', async () => {
    const state = fresh('ok');
    state.listBroken = () => (state.updates.length === 0 ? undefined : { status_code: 0, message: 'success', data: { downloadTaskDtOs: 'none', pagination: { totalNum: '0' } } });
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed/);
    assert.deepEqual(r.waits, []);
    assert.equal(listReads(r).length, 2, 'the locating read and the one read that failed');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false);
    assert.equal(updatesOf(r).length, 1);
});

test('a delete whose answer was lost and whose task is gone from the list a moment later: it IS waited for (the outcome is unknown, not refused) — the read finds it gone: OBSERVED_DESIRED_STATE after one wait, ONE delete', async () => {
    const state = fresh('lostlag');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.deepEqual(r.waits, [2500]);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', 'the task is gone, the answer was lost: observed, not verified');
    assert.equal(item(r).observedValue, 'deleted');
    assert.deepEqual(r.json().readBack, { reads: 2 });
    assert.equal(updatesOf(r).length, 1);
    assert.equal(state.updates.length, 1);
});

test('a wall met by a later read of the read-back ends the run with 76 and the delete\'s own outcome: the read that failed is the command\'s to report, the delete stays sent once, and no key claims a read that did not finish', async () => {
    const state = fresh('lag');
    let afterWrite = 0;
    state.listBroken = () => {
        if (state.updates.length === 0) return undefined; // the locating read before the write
        afterWrite += 1;
        return afterWrite === 2 ? raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : undefined;
    };
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'what the send gave the row stays');
    assert.match(item(r).detail, /verification read stopped/);
    assert.deepEqual(r.waits, [2500], 'one wait, then the read that met the wall');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false);
    assert.equal(updatesOf(r).length, 1);
    assert.equal(r.json().platformWrites, 1);
});

test('a read-back that fails at a LATER read still says how many reads it had completed before it — a wall (76), a login that is gone (77), a list the tool cannot read: the count is what was read, not what was tried, and the delete was sent once', async () => {
    const answers = {
        wall: [76, () => raw({ sent: true, status: 429, text: '{}', headerNames: [] })],
        login: [77, () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })],
        unreadable: [1, () => ({ status_code: 0, message: 'success', data: { downloadTaskDtOs: 'none', pagination: { totalNum: '0' } } })],
    };
    // the read-back the failure falls on (1 = the first read after the write); the waits made before it (one after each read that completed and still showed the task); the reads that completed
    const positions = [[1, [], undefined], [2, [2500], undefined], [3, [2500, 4000], 2], [4, ALL_WAITS, 3]];
    for (const [kind, [code, broken]] of Object.entries(answers)) {
        for (const [failAt, waits, completed] of positions) {
            const label = `${kind} at read-back ${failAt}`;
            // 'ignored': the platform never drops the task, so every read that completes is waited for and the failure is the only thing that ends the read-back
            const state = fresh('ignored');
            let afterWrite = 0;
            state.listBroken = () => {
                if (state.updates.length === 0) return undefined; // the locating read before the write
                afterWrite += 1;
                return afterWrite === failAt ? broken() : undefined;
            };
            const r = await go([...ARGS, '--execute'], state);
            assert.equal(r.code, code, label);
            assert.deepEqual(r.waits, waits, `${label}: a wait after each read that completed, none after the one that failed`);
            assert.equal(afterWrite, failAt, `${label}: no read after the one that failed`);
            assert.equal(listReads(r).length, 1 + failAt, label);
            assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', `${label}: what the send gave the row stays`);
            assert.match(item(r).detail, kind === 'unreadable' ? /verification read failed/ : /verification read stopped/, label);
            // the reads that completed, counted as they complete; a run that completed one prints nothing about reads, as a run that needed one always did
            assert.equal(Object.hasOwn(r.json(), 'readBack'), completed !== undefined, label);
            assert.deepEqual(r.json().readBack, completed === undefined ? undefined : { reads: completed }, label);
            assert.equal(updatesOf(r).length, 1, `${label}: the delete is never sent again`);
            assert.equal(r.json().platformWrites, 1, label);
            assert.equal(state.tasks.some((t) => t.downloadId === ID(1)), true, label);
        }
    }
});

test('the patient read-back is about the state from before the write: "the task is still listed" is waited for; a deleted task, a day that was not read to its end, a task never located, anything unjudged and any other value are not', () => {
    const day = '2026-09-30';
    const status = { code: 2, name: 'Finished', label: '生成完成' };
    assert.equal(stillListed(deletionText({ row: { status }, found: {}, day })), true);
    // whatever state the listed task is in: each of the four the list has a name for (生成中, 生成完成, 已终止, 已过期), and one it has none for
    assert.deepEqual(Object.values(LIST_STATUS), ['Generating', 'Finished', 'Stoped', 'Expired'], 'the four states the page\'s list names');
    for (const code of Object.keys(LIST_STATUS)) {
        const named = { code: Number(code), name: LIST_STATUS[code], label: LIST_STATUS_LABELS[code] };
        assert.equal(stillListed(deletionText({ row: { status: named }, found: {}, day })), true, LIST_STATUS[code]);
    }
    assert.equal(stillListed(deletionText({ row: { status: { code: 99, name: null, label: null } }, found: {}, day })), true, 'whatever state the listed task is in');
    assert.equal(stillListed(deletionText({ row: null, found: { complete: true }, day })), false, 'deleted');
    assert.equal(stillListed(deletionText({ row: null, found: { complete: false }, day })), false, 'a day that was not read to its end cannot be judged: there is no "still listed" to wait out');
    assert.equal(stillListed(deletionText({ row: null, found: { complete: false, duplicated: '1' }, day })), false);
    assert.equal(stillListed('(unknown: the task was never located, so there is nothing to read back)'), false);
    assert.equal(stillListed('deleted'), false);
    assert.equal(stillListed(undefined), false, 'a target the read could not judge');
    assert.equal(stillListed(null), false);
    assert.equal(stillListed({ row: {} }), false, 'only the text a read-back gives');
    assert.equal(stillListed('Not deleted (x)'), false);
});

test('the help says what the read-back does now — the waits (the constant\'s own), that it only reads, that a refused delete is not waited for, where the count of reads is — and nothing about the platform that is not known', () => {
    const waits = READ_BACK_WAITS_MS.map((ms) => `${ms / 1000} s`);
    assert.equal(waits.join(', '), '2.5 s, 4 s, 6 s', 'the waits this help describes are the ones the read-back has');
    const help = reportDownloadDelete.help.replace(/\s+/g, ' ');
    assert.ok(help.includes(`that read is repeated after ${waits.slice(0, -1).join(', ')} and ${waits.at(-1)} — reads only: the delete request is never repeated, and a delete the platform refused is not waited for`), help);
    assert.match(help, /a run that read the list more than once says how many reads it completed in readBack\.reads \(also when a later read met a wall, a login problem or a list it could not read\)/);
    assert.doesNotMatch(help, /list lags|lags behind|may lag/i, 'whether this list lags has not been observed, and the help does not say it does');
});

test('the absence must be PROVEN: a day whose list cannot be read to its end after the write is unknown — ACCEPTED_UNVERIFIED, never VERIFIED_SUCCESS', async () => {
    const state = fresh('ok');
    state.lieTotal = (n) => (state.updates.length > 0 ? n + 3 : n);
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(state.tasks.some((t) => t.downloadId === ID(1)), false, 'the fake platform did delete it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /\(unknown: the task list of 2026-09-30 was not read to its end/);
    // a read that cannot reach the end of the day cannot be judged (it shows neither "still listed" nor "gone"): ONE read-back, no wait (the read-back itself asks for two pages here: the first,
    // and the empty one after it, where the listing's own count is not reached)
    assert.deepEqual(r.waits, []);
    assert.deepEqual(listReads(r).map((s) => s.query.page), ['1', '1', '2'], 'the locating read, then one read-back of two pages');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false);
    // and the text function says the same for the three states of a read-back
    const day = '2026-09-30';
    assert.equal(deletionText({ row: { status: { code: 2, name: 'Finished', label: '生成完成' } }, found: {}, day }), 'not deleted (Finished (生成完成))');
    assert.equal(deletionText({ row: null, found: { complete: true }, day }), 'deleted');
    assert.match(deletionText({ row: null, found: { complete: false }, day }), /^\(unknown/);
    assert.match(deletionText({ row: null, found: { complete: false, duplicated: '1' }, day }), /a task came twice/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76, and the run says the write was sent; a login answer is exit 77', async () => {
    const r = await go([...ARGS, '--execute'], fresh('wall'));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(r.seen.at(-1), `GET ${UPDATE_PATH}`, 'nothing was read after the wall');
    assert.deepEqual(r.waits, [], 'no read-back at all, so nothing to wait between');
    assert.equal(Object.hasOwn(r.json(), 'readBack'), false, 'a run that read nothing back says nothing about reads');
    const login = await go([...ARGS, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(item(login).outcome, 'INDETERMINATE');
    assert.equal(login.seen.at(-1), `GET ${UPDATE_PATH}`);
    assert.deepEqual(login.waits, []);
});

test('usage errors come before anything is made — no id, a bad id, two ids, an empty --from, dates outside the picker, an unwritable --out, a bad --aavid, an unknown option', async () => {
    for (const argv of [
        [], ['--id', ''], ['--id', 'abc'], ['--id', '007'], ['--id', `${ID(1)},${ID(2)}`], ['--id', ID(1), '--from', ''], ['--id', ID(1), '--start', '2026-08-31'], ['--id', ID(1), '--end', '2026-10-01'],
        ['--id', ID(1), '--start', '2026-09-30', '--end', '2026-09-29'], ['--id', ID(1), '--aavid', 'x1'], ['--id', ID(1), '--bogus'],
        ['--id', ID(1), '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'],
    ]) {
        const state = fresh();
        const r = await go(argv, state, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
    }
});

test('--transport http is refused before anything is made: HTTP writes have never been verified', async () => {
    const r = await go([...ARGS, '--execute', '--transport', 'http'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.deepEqual(r.seen, []);
});

test('the printed result carries neither the account nor the shop, nor a download link', async () => {
    const state = fresh('ok', [task(1, { downloadUrl: 'https://files.example.invalid/secret-link' })]);
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    noSecrets(r);
    assert.doesNotMatch(r.out + r.err, /secret-link/, 'the link of a task is not in the write result');
    assert.doesNotMatch(r.out, new RegExp(OTHER_SHOP));
});

test('the tab\'s csrftoken cookie rides in X-CSRFToken on the write — and nowhere else: not on a read, not in the preview, the result, the ledger; without the cookie no header is sent', async () => {
    const token = 'TEST-csrf-7f3a9c';
    const preview = await go(ARGS, fresh(), { csrf: token });
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0, 'a preview sends no write');
    const real = await go([...ARGS, '--execute'], fresh(), { csrf: token });
    assert.equal(real.code, 0, real.err);
    assert.equal(writesOf(real).length, 1);
    assertSigned(writesOf(real)[0], { csrf: token });
    for (const read of real.factory.sent.filter((x) => !WRITE_PATHS.includes(x.path))) assert.doesNotMatch(JSON.stringify(read.headers ?? []), /TEST-csrf/, 'a read never carries the cookie');
    for (const run of [preview, real]) {
        assert.doesNotMatch(run.out + run.err + JSON.stringify(run.factory.ledger), new RegExp(token), 'the token is in no result, note, request description or ledger line');
    }
    assert.doesNotMatch(JSON.stringify(real.json().request ?? {}), /csrf/i);
    const none = await go([...ARGS, '--execute'], fresh(), { csrf: null });
    assert.equal(none.code, 0, none.err);
    assertSigned(writesOf(none)[0]);
});

test('the page\'s own success test is status_code 0 AND a truthy data: an answer with no data is not "done" — INDETERMINATE, then the read-back only observes; any truthy data is an acknowledgement', async () => {
    for (const write of ['nodata', 'nulldata', 'falsedata']) {
        const r = await go([...ARGS, '--execute'], fresh(write));
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', `${write}: applied, but the answer never said done`);
        assert.match(r.json().anomalies.join(' '), /data is empty.*"not done"/, write);
        assert.equal(writesOf(r).length, 1, `${write}: sent once, never re-sent`);
        assert.deepEqual(r.waits, [], `${write}: the task was gone at the first read-back, whatever the answer said`);
    }
    for (const write of ['truedata', 'listdata']) {
        const r = await go([...ARGS, '--execute'], fresh(write));
        assert.equal(r.code, 0, `${write}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', write);
    }
    // an empty-data answer that did nothing stays INDETERMINATE (the read-back still shows the task)
    const idle = await go([...ARGS, '--execute'], fresh('ignored', undefined, {}));
    assert.equal(item(idle).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(idle.waits, ALL_WAITS, 'the task is listed every time: every wait is used');
});

test('the result says what the tab\'s page SDK does with this request — in the preview too, before --execute — and it gates nothing', async () => {
    for (const [label, answer, expected] of [
        ['protects', true, { sdk: 'present', protects: true }], ['does not', false, { sdk: 'present', protects: false }],
        ['no sdk', 'no-sdk', { sdk: 'absent', protects: null }], ['something odd', 'maybe', { sdk: 'unknown', protects: null }], ['a tab that cannot be asked', () => { throw new Error('tab gone'); }, { sdk: 'unknown', protects: null }],
    ]) {
        const preview = await go(ARGS, fresh(), { sdk: answer });
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.deepEqual(preview.json().sdk, { method: 'GET', path: UPDATE_PATH, ...expected }, label);
        assert.equal(writesOf(preview).length, 0, `${label}: the probe is JS state in the tab, not a request, and a preview writes nothing`);
        const real = await go([...ARGS, '--execute'], fresh(), { sdk: answer });
        assert.equal(real.code, 0, `${label}: a tab the SDK does not protect is still written from (a diagnostic, never a gate): ${real.err}`);
        assert.equal(writesOf(real).length, 1, label);
        assert.deepEqual(real.json().sdk, { method: 'GET', path: UPDATE_PATH, ...expected }, label);
    }
    // with no answer wired the fake tab answers its context object: that is not a boolean, so the SDK is unknown
    assert.equal((await go(ARGS, fresh())).json().sdk.protects, null);
});

test('the rows of the write-reference matrix that are left: the ledger tells the write from the reads; the account is the same everywhere and the one the identity check asked about; identity advice; DY_TRANSPORT never makes a write an HTTP write', async () => {
    await assertWriteMatrixExtras({ go, argv: ARGS, fresh: () => fresh(), writePath: UPDATE_PATH, method: 'GET', bodyAccount: false, shop: SHOP, name: 'report-download-delete', module: reportDownloadDelete });
});

test('the command closes the connection it opened by itself — called directly, with no dispatcher to close a forgotten one: a preview, a write, a failure after the connection exists, a lost answer and a wrong identity expectation end with every connection closed, and a usage error opens none', async () => {
    await assertClosesItself({
        module: reportDownloadDelete, name: 'report-download-delete', argv: ARGS, shop: SHOP, otherShop: OTHER_SHOP, now: NOW,
        factoryOf: ({ write = 'ok', ...page } = {}) => pageFactory(platform(fresh(write)), page),
    });
});
