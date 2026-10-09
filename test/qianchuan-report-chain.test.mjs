import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { main } from '../src/cli.mjs';
import * as chain from '../src/commands/qianchuan/report-export.mjs';
import { WAIT_MAX_SECONDS, WAIT_PAUSES_MS } from '../src/commands/qianchuan/report-export.mjs';
import {
    CANARY, ID, NOW, URL_GET, assertNoLink, fetchPlatform, fileHost, fresh, linkOf, pageFactory, raw, runWithWorld, task, tmpdir,
} from './qianchuan-report-fetch-helpers.mjs';
import { OTHER_SHOP, SHOP } from './qianchuan-write-helpers.mjs';
import { csvText, xlsx, zip } from './table-fixtures.mjs';

// `qianchuan report-export` (src/commands/qianchuan/report-export.mjs): submit, wait, download, parse, delete — one chain of the commands that exist, against the fake
// platform (the real page transport with a stubbed connection) and a fake file host. NOTHING here is real: no task, no link, no file was ever seen on the platform. Every id,
// name and byte is made up; the waits are recorded, never slept.

const NAME = 'report-export';
const CREATED = ID(901); // the id the fake platform gives the first task an export makes
const TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const FINAL_NAME = '近两年数据下载-全域推广-2026-09-20-2026-09-21-901.xlsx';
const WORKBOOK = xlsx({ sheets: [{ name: 'S', rows: [['日期', '消耗'], ['2026-09-20', { v: '0.10' }], ['2026-09-21', { v: '98765.4321' }]] }] });
const EXPORT = ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-20', '--end', '2026-09-21'];

const serves = (bytes = WORKBOOK, type = TYPE_XLSX) => fileHost(() => new Response(bytes, { status: 200, headers: { 'content-type': type } }));
/** From the n-th list request on, the task the export made is Finished, has its link and its final name. */
const finishAt = (n, name = FINAL_NAME) => (st, count) => {
    const row = st.tasks.find((r) => r.downloadId === CREATED);
    if (row && count >= n) Object.assign(row, { downloadStatus: 2, downloadUrl: linkOf(901), downloadFileName: name });
};
const world = (over = {}, tasks = []) => Object.assign(fresh('ok', tasks), { onList: finishAt(4) }, over);
const go = (argv, w = {}) => runWithWorld(argv, chain, NAME, w);
const files = (dir) => fs.readdirSync(dir).sort();
const writes = (r) => r.factory.sent.filter((s) => s.path === '/ad/api/data/v1/common/statQuery' || s.path === '/ad/api/tool/v1/task/download/update');
const identity = (r) => r.seen.filter((s) => s.endsWith('/account/user/info')).length;
const seenWithout = (r) => r.seen.filter((s) => !s.endsWith('/account/user/info'));

function usageRefusal(r, label) {
    assert.equal(r.code, 2, `${label}: exit 2 (${r.err.slice(0, 200)})`);
    assert.equal(r.factory.made, 0, `${label}: no transport was made`);
    assert.deepEqual(r.seen, [], `${label}: nothing was sent to the platform — so no export was made and none is left behind`);
    assert.equal(r.host.calls.length, 0, `${label}: nothing was requested from the file host`);
    assert.equal(r.out, '', `${label}: nothing printed`);
}

// ---- a preview -----------------------------------------------------------------------------------------------------------------------------------------

test('a preview runs the submit\'s own preview and says what would follow: nothing is written, nothing is fetched, the destination was checked', async () => {
    const dir = tmpdir('chain');
    const to = path.join(dir, 'report.xlsx');
    const rows = path.join(dir, 'rows.json');
    const state = world();
    const r = await go([...EXPORT, '--to', to, '--rows-out', rows], { state });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['POST /ad/api/data/v1/common/getUserConfAndDataSet', 'GET /ad/api/tool/v1/task/download/list'], 'the reads of the submit\'s preview, and not one write');
    assert.equal(state.bodies.length, 0, 'the export request was not sent');
    assert.equal(r.host.calls.length, 0);
    assert.deepEqual(files(dir), []);
    const res = r.json();
    assert.deepEqual([res.command, res.executed, res.overall], ['report-export', false, 'PREVIEW_ONLY']);
    assert.equal(res.steps.submit.executed, false, 'the full preview of the submit is in the result');
    assert.equal(res.steps.submit.request.path, '/ad/api/data/v1/common/statQuery');
    assert.deepEqual(res.export.window, { start: '2026-09-20', end: '2026-09-21' });
    assert.deepEqual(res.plan.steps, [
        'submit the export (a write)', 'wait up to 120 s for the file', `fetch it to ${fs.realpathSync(dir)}/report.xlsx`, `read it back (rows to ${fs.realpathSync(dir)}/rows.json)`, 'delete the task (a write)',
    ]);
    assert.deepEqual([res.plan.parse, res.plan.keepTask, res.plan.waitSeconds, res.plan.source, res.plan.hostBasis], [true, false, 120, 'list', 'default']);
    assert.match(res.note, /nothing was written and nothing was fetched/);
    assert.equal(res.steps.delete, undefined, 'the delete cannot be previewed: the task does not exist');
});

// ---- the whole chain -----------------------------------------------------------------------------------------------------------------------------------

test('--execute: submit, wait, download, parse, delete — in that order, each request once, the task gone at the end, the file and the rows saved 0600, exit 0', async () => {
    const dir = tmpdir('chain');
    const to = path.join(dir, 'report.xlsx');
    const rows = path.join(dir, 'rows.json');
    const state = world();
    const host = serves();
    const r = await go([...EXPORT, '--to', to, '--rows-out', rows, '--execute'], { state, host });
    assert.equal(r.code, 0, r.err);
    // the submit (config, baseline, WRITE, read-back), the wait (two reads), the download (one list read, then the file host), the delete (locate, the write base's re-read, WRITE, read-back)
    const LIST = 'GET /ad/api/tool/v1/task/download/list';
    assert.deepEqual(seenWithout(r), [
        'POST /ad/api/data/v1/common/getUserConfAndDataSet', LIST, 'POST /ad/api/data/v1/common/statQuery', LIST,
        LIST, LIST,
        LIST,
        LIST, LIST, 'GET /ad/api/tool/v1/task/download/update', LIST,
    ]);
    assert.equal(writes(r).length, 2, 'two writes: the export and the delete');
    assert.equal(writes(r)[0].path, '/ad/api/data/v1/common/statQuery');
    assert.equal(writes(r)[1].path, '/ad/api/tool/v1/task/download/update');
    assert.equal(writes(r)[1].query.downloadId, CREATED);
    assert.equal(writes(r)[1].query.operateType, '3');
    assert.equal(host.calls.length, 1);
    assert.equal(r.factory.made, 3, 'a transport for the submit, one for the reads, one for the delete');
    assert.deepEqual(r.waits, [2000], 'one pause between the two reads of the wait');
    assert.equal(state.tasks.length, 0, 'the task is deleted');
    assert.ok(fs.readFileSync(to).equals(WORKBOOK));
    assert.equal(fs.statSync(to).mode & 0o777, 0o600);
    assert.equal(fs.statSync(rows).mode & 0o777, 0o600);
    assert.deepEqual(files(dir), ['report.xlsx', 'rows.json']);
    const saved = JSON.parse(fs.readFileSync(rows, 'utf8'));
    assert.deepEqual(saved.header, ['日期', '消耗']);
    assert.deepEqual(saved.rows, [['2026-09-20', '0.10'], ['2026-09-21', '98765.4321']]);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.stoppedAt, res.platformWrites], [true, 'COMPLETE', null, 2]);
    assert.deepEqual(res.task, { downloadId: CREATED, fileName: FINAL_NAME, createdAt: '2026-09-30 12:00:00', status: { code: 2, name: 'Finished', label: '生成完成' } });
    assert.deepEqual([res.file.kind, res.file.bytes, res.file.mode], ['xlsx', WORKBOOK.length, '0600']);
    assert.deepEqual(res.parsed.header, ['日期', '消耗']);
    assert.equal(res.parsed.counts.dataRows, 2);
    assert.deepEqual([res.rowsFile.rows, res.rowsFile.mode], [2, '0600']);
    assert.deepEqual(Object.keys(res.steps), ['submit', 'wait', 'download', 'parse', 'delete']);
    assert.deepEqual([res.steps.submit.outcome, res.steps.delete.outcome, res.steps.delete.operateType], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 3]);
    assert.deepEqual([res.steps.wait.state, res.steps.wait.reads, res.steps.wait.waitedMs], ['finished', 2, 2000]);
    assert.equal(res.remaining, undefined);
    // what the result must not hold: the link, a row
    assertNoLink(r.out, r.err);
    assert.doesNotMatch(r.out + r.err, /98765\.4321/, 'no figure on the terminal');
    assert.equal(res.rows, undefined);
    assert.match(r.err, /note: export task 7400000000000000901 created \(VERIFIED_SUCCESS\); waiting up to 120 s/);
    assert.match(r.err, /saved \d+ bytes \(xlsx\) to /);
    assert.match(r.err, /read 2 data row\(s\) × 2 column\(s\); 2 row\(s\) written to /);
    assert.match(r.err, /deleting the task 7400000000000000901/);
});

test('the task is deleted with the name the list gives it NOW as its guard: a task that is named after it was created (here it changes while it is generated) is still deleted; one renamed after the wait is not', async () => {
    // the name changes between creation and finish — the first run of the smoke test of this chain found the old guard refusing exactly this
    const dir = tmpdir('chain');
    const state = world({ onList: (st, n) => { const row = st.tasks.find((x) => x.downloadId === CREATED); if (row) { row.downloadFileName = n >= 4 ? FINAL_NAME : '正在生成.xlsx'; if (n >= 4) Object.assign(row, { downloadStatus: 2, downloadUrl: linkOf(901) }); } } });
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state, host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.equal(state.tasks.length, 0);
    assert.equal(r.json().task.fileName, FINAL_NAME);
    // renamed again between the wait and the delete: the guard holds, nothing is deleted
    const dir2 = tmpdir('chain');
    const state2 = world({ onList: (st, n) => { finishAt(4)(st, n); const row = st.tasks.find((x) => x.downloadId === CREATED); if (row && n >= 6) row.downloadFileName = '别人改的名字.xlsx'; } });
    const r2 = await go([...EXPORT, '--to', path.join(dir2, 'r.xlsx'), '--execute'], { state: state2, host: serves() });
    assert.equal(r2.code, 1);
    assert.equal(r2.json().steps.delete.outcome, 'STATE_CONFLICT');
    assert.equal(writes(r2).filter((s) => s.path.endsWith('/update')).length, 0, 'the delete was not sent');
    assert.equal(state2.tasks.length, 1, 'the task is still there');
    assert.deepEqual(files(dir2), ['r.xlsx'], 'the file was saved');
    assert.equal(r2.json().stoppedAt, 'delete');
    assert.match(r2.json().remaining[0], /report-download-delete --id 7400000000000000901/);
});

test('without --parse nothing is read back; with --parse the result has the header and the counts and no rows; --keep-task leaves the task', async () => {
    const dir = tmpdir('chain');
    const plain = world();
    const a = await go([...EXPORT, '--to', path.join(dir, 'a.xlsx'), '--execute', '--keep-task'], { state: plain, host: serves() });
    assert.equal(a.code, 0, a.err);
    assert.equal(a.json().parsed, undefined);
    assert.equal(a.json().steps.parse, undefined);
    assert.deepEqual(a.json().steps.delete, { ran: false, reason: '--keep-task' });
    assert.equal(plain.tasks.length, 1, 'the task is still in the list');
    assert.equal(writes(a).length, 1, 'only the export was written');
    assert.equal(a.factory.made, 2);
    assert.equal(a.json().platformWrites, 1);
    const parsed = world();
    const b = await go([...EXPORT, '--to', path.join(dir, 'b.xlsx'), '--parse', '--execute'], { state: parsed, host: serves() });
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().parsed.header, ['日期', '消耗']);
    assert.equal(b.json().rowsFile, undefined);
    assert.doesNotMatch(b.out + b.err, /98765/);
    assert.deepEqual(files(dir), ['a.xlsx', 'b.xlsx']);
    // a CSV export parses too, and parse options reach the reader
    const csv = world();
    const c = await go([...EXPORT, '--to', path.join(dir, 'c.csv'), '--parse', '--header-row', '2', '--execute'], { state: csv, host: serves(Buffer.from(csvText([['title'], ['h1', 'h2'], ['1', '2']])), 'text/csv') });
    assert.equal(c.code, 0, c.err);
    assert.deepEqual(c.json().parsed.header, ['h1', 'h2']);
    assert.equal(c.json().parsed.counts.skippedBeforeHeader, 1);
});

test('a header name longer than 80 characters is cut in the result of the run and whole in the rows file: a title row taken for the header must not flood the terminal', async () => {
    const dir = tmpdir('chain');
    const long = '标'.repeat(300);
    const rowsFile = path.join(dir, 'rows.json');
    const book = xlsx({ sheets: [{ name: 'S', rows: [[long, 'b'], ['1', '2']] }] });
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--rows-out', rowsFile, '--execute'], { state: world(), host: serves(book) });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().parsed.header, [`${'标'.repeat(80)}…`, 'b']);
    assert.equal(r.json().parsed.headerCut, 1);
    assert.doesNotMatch(r.out + r.err, new RegExp('标'.repeat(81)));
    const saved = JSON.parse(fs.readFileSync(rowsFile, 'utf8'));
    assert.deepEqual(saved.header, [long, 'b'], 'the rows file has the name whole');
    assert.equal(saved.headerCut, undefined);
    assert.deepEqual(saved.rows, [['1', '2']]);
});

test('a task that is Finished when the read-back sees it needs no wait at all', async () => {
    const dir = tmpdir('chain');
    const state = world({ onList: finishAt(2) });
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state, host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, []);
    assert.deepEqual([r.json().steps.wait.state, r.json().steps.wait.reads, r.json().steps.wait.waitedMs], ['finished', 0, 0]);
    assert.equal(state.tasks.length, 0);
});

test('--source poll: the link comes from get_download_url, the status from the list, and the rest is the same', async () => {
    const dir = tmpdir('chain');
    const state = world();
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--source', 'poll', '--execute'], { state, host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.ok(r.seen.includes(`GET ${URL_GET}`));
    assert.equal(r.json().steps.download.source, 'poll');
    assert.equal(state.tasks.length, 0);
    assertNoLink(r.out, r.err);
});

// ---- the waiting ---------------------------------------------------------------------------------------------------------------------------------------

test('the wait is bounded by --wait: pauses of 2, 3, 4 and then 5 s, the last one shortened to the budget, a last read at the end — then the chain stops and leaves the task', async () => {
    assert.deepEqual([...WAIT_PAUSES_MS], [2000, 3000, 4000, 5000]);
    assert.equal(WAIT_MAX_SECONDS, 900);
    const dir = tmpdir('chain');
    const state = world({ onList: () => {} }); // never finishes
    const host = serves();
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--wait', '12', '--execute'], { state, host });
    assert.equal(r.code, 1);
    assert.deepEqual(r.waits, [2000, 3000, 4000, 3000], '2 + 3 + 4 + the 3 s that are left of 12');
    const res = r.json();
    assert.deepEqual([res.overall, res.stoppedAt], ['INCOMPLETE', 'wait']);
    assert.deepEqual([res.steps.wait.state, res.steps.wait.reads, res.steps.wait.waitedMs, res.steps.wait.ok], ['timeout', 5, 12000, false]);
    assert.equal(res.steps.download, undefined);
    assert.equal(host.calls.length, 0, 'nothing was fetched');
    assert.equal(writes(r).length, 1, 'only the export was written: the task is left, not deleted');
    assert.equal(state.tasks.length, 1);
    assert.deepEqual(files(dir), []);
    assert.match(r.err, /\[EXPORT_NOT_READY\] the platform had not finished the file after 12 s/);
    assert.equal(res.task.downloadId, CREATED);
    assert.equal(res.platformWrites, 1);
    assert.match(res.remaining[0], /^qianchuan report-download-status --id 7400000000000000901/);
    assert.match(res.remaining[1], /^qianchuan report-download-fetch --id 7400000000000000901 --to "/);
    assert.match(res.remaining[2], /^qianchuan report-download-delete --id 7400000000000000901/);
});

test('--keep-task also keeps the delete out of the commands that go on after a stop: the task was asked to stay', async () => {
    const dir = tmpdir('chain');
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--keep-task', '--execute'], { state: world(), host: fileHost(() => new Response('', { status: 403 })) });
    assert.equal(r.code, 1);
    assert.equal(r.json().stoppedAt, 'download');
    assert.equal(r.json().remaining.length, 1);
    assert.match(r.json().remaining[0], /report-download-fetch/);
    assert.doesNotMatch(r.json().remaining.join('\n'), /report-download-delete/);
});

test('a task the platform ends without a file (stopped, expired), or that is gone from the list, stops the chain at once — nothing is fetched or deleted', async () => {
    for (const [label, change, state, want] of [
        ['stopped', (row) => { row.downloadStatus = 3; }, null, /status Stoped, 已终止/],
        ['expired', (row) => { row.downloadStatus = 4; }, null, /status Expired, 已过期/],
        // a status the page has no text for: the platform is not generating (1 is the only state that is), so there is nothing to wait for
        ['a status nobody knows', (row) => { row.downloadStatus = 9; }, null, /\(status 9, /],
    ]) {
        const dir = tmpdir('chain');
        const s = world({ onList: (st, n) => { const row = st.tasks.find((x) => x.downloadId === CREATED); if (row && n >= 3) change(row); } });
        const host = serves();
        const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state: s, host });
        assert.equal(r.code, 1, label);
        assert.equal(r.json().steps.wait.state, 'ended', label);
        assert.match(r.err, want, label);
        assert.equal(host.calls.length, 0, label);
        assert.equal(writes(r).length, 1, label);
        assert.equal(s.tasks.length, 1, label);
        assert.deepEqual(r.waits, [], `${label}: no pause: it was seen at the first read`);
    }
    const dir = tmpdir('chain');
    const gone = world({ onList: (st, n) => { if (n >= 3) st.tasks.splice(0); } });
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state: gone, host: serves() });
    assert.equal(r.code, 1);
    assert.equal(r.json().steps.wait.state, 'gone');
    assert.match(r.err, /no longer in the list/);
    assert.equal(writes(r).length, 1);
});

test('a list that could not be read to its end is not "the task is gone": the wait goes on and ends as a timeout, and the task is left', async () => {
    const dir = tmpdir('chain');
    // two other tasks are on the day's first page, ours is missing from it, and the list claims more rows than it shows: nobody can say ours is gone
    const state = world({ onList: (st, n) => { if (n >= 3) { st.tasks = st.tasks.filter((x) => x.downloadId !== CREATED); st.lieTotal = () => 5; } } }, [task(2), task(3)]);
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--wait', '6', '--execute'], { state, host: serves() });
    assert.equal(r.code, 1);
    assert.equal(r.json().steps.wait.state, 'timeout');
    assert.match(r.err, /had not finished the file after 6 s/);
    assert.doesNotMatch(r.err, /no longer in the list/);
    assert.deepEqual(r.waits, [2000, 3000, 1000], 'it waited the whole budget');
});

// ---- the submit does not end cleanly -------------------------------------------------------------------------------------------------------------------

test('a submit that cannot name a task stops the chain: refused, accepted-but-nowhere, two new tasks, a wall, a login — nothing is waited for, fetched or deleted, and the export is never sent again', async () => {
    const cases = [
        ['the platform refuses the export', { write: 'refuse' }, 1, 'FAILED'],
        ['the export is accepted and no task appears', { write: 'ignored' }, 1, 'ACCEPTED_UNVERIFIED'],
        ['two new tasks appear', { write: 'double' }, 1, 'ACCEPTED_UNVERIFIED'],
        ['a wall', { write: 'wall' }, 76, null],
        ['the login is gone', { write: 'login' }, 77, null],
    ];
    for (const [label, over, exit, outcome] of cases) {
        const dir = tmpdir('chain');
        const state = world({ onList: () => {}, ...over });
        const host = serves();
        const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--parse', '--execute'], { state, host });
        assert.equal(r.code, exit, `${label}: ${r.err}`);
        const res = r.json();
        assert.equal(res.overall, 'INCOMPLETE', label);
        assert.equal(res.stoppedAt, 'submit', label);
        if (outcome) assert.equal(res.steps.submit.outcome, outcome, label);
        assert.equal(res.steps.wait, undefined, label);
        assert.equal(host.calls.length, 0, label);
        assert.equal(state.bodies.length, 1, `${label}: the export was sent once and not again`);
        assert.equal(writes(r).filter((s) => s.path.endsWith('/update')).length, 0, `${label}: nothing was deleted`);
        assert.deepEqual(files(dir), [], label);
        assert.equal(r.factory.made, 1, `${label}: no transport for the reads or the delete`);
    }
});

test('a submit whose answer was lost but whose task appeared is OBSERVED: the file is fetched, the task is NOT deleted (it is not certainly this run\'s), the exit code is 1, and the next step is spelled out', async () => {
    const dir = tmpdir('chain');
    const state = world({ write: 'lost', onList: finishAt(4) });
    const host = serves();
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state, host });
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.equal(res.steps.submit.outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(res.steps.download.ok, true);
    assert.equal(host.calls.length, 1, 'the file was fetched');
    assert.ok(fs.existsSync(path.join(dir, 'r.xlsx')));
    assert.equal(res.steps.delete.ran, false);
    assert.match(res.steps.delete.reason, /not a clean VERIFIED_SUCCESS/);
    assert.equal(writes(r).filter((s) => s.path.endsWith('/update')).length, 0, 'the task was not deleted');
    assert.equal(state.tasks.length, 1);
    assert.deepEqual([res.overall, res.stoppedAt], ['INCOMPLETE', 'delete']);
    assert.match(res.remaining.at(-1), /report-download-delete --id 7400000000000000901.*check task\.fileName and createdAt first/);
    assert.match(r.err, /will be fetched but NOT deleted/);
});

// ---- the download and the parse fail ---------------------------------------------------------------------------------------------------------------------

test('a download that fails leaves the task and says where to go on: a host not allowed, an error page, a wall at the file host', async () => {
    for (const [label, host, exit, code, args] of [
        ['a host that is not allowed', serves(), 1, 'DOWNLOAD_HOST_NOT_ALLOWED', ['--download-host', 'example.invalid']],
        ['an error page', fileHost(() => new Response('<html>登录</html>', { status: 200, headers: { 'content-type': TYPE_XLSX } })), 1, 'DOWNLOAD_NOT_REPORT', []],
        ['a wall at the file host', fileHost(() => new Response('', { status: 429 })), 76, 'RISK_CONTROL', []],
        ['a 403', fileHost(() => new Response('', { status: 403 })), 1, 'DOWNLOAD_HTTP_STATUS', []],
        ['a file over --max-bytes', serves(), 1, 'DOWNLOAD_TOO_LARGE', ['--max-bytes', '100']],
    ]) {
        const dir = tmpdir('chain');
        const state = world();
        const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute', ...args], { state, host });
        assert.equal(r.code, exit, `${label}: ${r.err}`);
        assert.match(r.err, new RegExp(`\\[${code}\\]`), label);
        const res = r.json();
        assert.deepEqual([res.overall, res.stoppedAt, res.steps.download.ok, res.steps.download.code], ['INCOMPLETE', 'download', false, code], label);
        assert.equal(res.steps.delete, undefined, label);
        assert.equal(writes(r).filter((s) => s.path.endsWith('/update')).length, 0, `${label}: not deleted`);
        assert.equal(state.tasks.length, 1, label);
        assert.deepEqual(files(dir), [], label);
        assert.match(res.remaining.join('\n'), /report-download-fetch --id 7400000000000000901 --to ".*r\.xlsx"/, label);
        assert.match(res.remaining.join('\n'), /report-download-delete --id 7400000000000000901/, label);
        assertNoLink(r.out, r.err);
    }
});

test('a file that cannot be read back leaves the task, and the file: the parse stops the chain before the delete', async () => {
    const dir = tmpdir('chain');
    const state = world();
    const two = zip([{ name: 'a.csv', data: 'x\n1\n' }, { name: 'b.csv', data: 'y\n2\n' }]);
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.zip'), '--parse', '--execute'], { state, host: serves(two, 'application/zip') });
    assert.equal(r.code, 1);
    const res = r.json();
    assert.deepEqual([res.overall, res.stoppedAt, res.steps.download.ok, res.steps.parse.ok, res.steps.parse.code], ['INCOMPLETE', 'parse', true, false, 'FILE_NOT_A_TABLE']);
    assert.ok(fs.existsSync(path.join(dir, 'r.zip')), 'the file is kept');
    assert.equal(state.tasks.length, 1, 'the task is kept');
    assert.match(res.remaining.join('\n'), /report-file-parse --file ".*r\.zip"/);
    assert.match(res.remaining.join('\n'), /--entry|report-download-delete/);
    // --entry makes the same archive readable
    const dir2 = tmpdir('chain');
    const ok = await go([...EXPORT, '--to', path.join(dir2, 'r.zip'), '--parse', '--entry', 'b.csv', '--execute'], { state: world(), host: serves(two, 'application/zip') });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().parsed.entry, 'b.csv');
});

test('a destination that appears while the export is being generated is not overwritten: the download stops the chain (exit 1, not 2 — an export exists), the other file is intact, the task is left', async () => {
    const dir = tmpdir('chain');
    const to = path.join(dir, 'report.xlsx');
    const state = world({ onList: (st, n) => { finishAt(4)(st, n); if (n === 3) fs.writeFileSync(to, 'somebody else wrote this while the export ran'); } });
    const r = await go([...EXPORT, '--to', to, '--execute'], { state, host: serves() });
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.deepEqual([res.overall, res.stoppedAt, res.steps.download.ok, res.steps.download.exitCode], ['INCOMPLETE', 'download', false, 1]);
    assert.match(res.steps.download.message, /appeared since it was checked and is not overwritten/);
    assert.equal(fs.readFileSync(to, 'utf8'), 'somebody else wrote this while the export ran');
    assert.equal(state.tasks.length, 1, 'the task is left');
    assert.equal(writes(r).length, 1);
    assert.match(res.remaining.join('\n'), /report-download-fetch --id 7400000000000000901/);
});

// ---- the delete does not go through --------------------------------------------------------------------------------------------------------------------

test('a delete that does not go through is the end of the chain with the file in hand: refused, accepted but not applied, a wall', async () => {
    for (const [label, mode, exit, outcome] of [['refused', 'refuse', 1, 'FAILED'], ['accepted but not applied', 'ignored', 1, 'ACCEPTED_UNVERIFIED'], ['a wall', 'wall', 76, null]]) {
        const dir = tmpdir('chain');
        const state = world({ updateWrite: mode });
        const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state, host: serves() });
        assert.equal(r.code, exit, `${label}: ${r.err}`);
        const res = r.json();
        assert.deepEqual([res.overall, res.stoppedAt], ['INCOMPLETE', 'delete'], label);
        if (outcome) assert.equal(res.steps.delete.outcome, outcome, label);
        assert.equal(res.steps.download.ok, true, label);
        assert.ok(fs.existsSync(path.join(dir, 'r.xlsx')), `${label}: the file was kept`);
        assert.equal(writes(r).filter((s) => s.path.endsWith('/update')).length, 1, `${label}: the delete was sent once, not again`);
        assert.equal(res.platformWrites, 2, `${label}: the export and the delete that did not go through were both sent`);
        assert.match(res.remaining[0], /^qianchuan report-download-delete --id 7400000000000000901/, label);
    }
});

test('a delete whose answer was lost but whose read-back finds the task gone does not send the operator to delete it again: the chain is incomplete (the platform did not say so), and what remains is a look at the list', async () => {
    const dir = tmpdir('chain');
    const state = world({ updateWrite: 'lost' });
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state, host: serves() });
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.equal(res.steps.delete.outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual([res.overall, res.stoppedAt], ['INCOMPLETE', 'delete']);
    assert.equal(state.tasks.length, 0, 'the task is gone from the list');
    assert.equal(writes(r).filter((s) => s.path.endsWith('/update')).length, 1, 'the delete was sent once, not again');
    assert.ok(fs.existsSync(path.join(dir, 'r.xlsx')), 'the file was kept');
    assert.equal(res.remaining.length, 1);
    assert.doesNotMatch(res.remaining.join('\n'), /report-download-delete/, 'a task that is gone is not deleted again');
    assert.match(res.remaining[0], /^qianchuan report-downloads /);
    assert.match(res.remaining[0], /task 7400000000000000901 is no longer in the list/);
    // a delete that is not applied (the task is still there) still sends the operator to the delete: that case is unchanged
    const kept = await go([...EXPORT, '--to', path.join(tmpdir('chain'), 'r.xlsx'), '--execute'], { state: world({ updateWrite: 'ignored' }), host: serves() });
    assert.match(kept.json().remaining[0], /^qianchuan report-download-delete --id 7400000000000000901/);
});

test('the task is looked for in the day it was created, not in a window fixed when the run began: a run that begins in the last hours of a day still finds its task the next day', async () => {
    const dir = tmpdir('chain');
    const early = NOW - 13 * 3600e3; // 2026-09-29 23:00 Beijing time: the day before the one the fake platform dates the task with (2026-09-30)
    let asked = 0;
    const state = world();
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state, host: serves(), now: () => (asked++ === 0 ? early : NOW) });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().overall, 'COMPLETE');
    assert.ok(!state.listQueries.some((q) => q.endTime === '2026-09-29 23:59:59'), 'no list was asked for with the window of the day the run began');
    assert.equal(r.host.calls.length, 1);
});

// ---- the things that must stop BEFORE anything is created ------------------------------------------------------------------------------------------------

test('every argument of the whole chain is checked before the export is created: a destination that could not take the file leaves no task behind', async () => {
    const dir = tmpdir('chain');
    const to = path.join(dir, 'report.xlsx');
    fs.writeFileSync(to, 'old');
    const rowsExisting = path.join(dir, 'rows.json');
    fs.writeFileSync(rowsExisting, 'old rows');
    const inGit = path.join(dir, 'work');
    fs.mkdirSync(path.join(inGit, '.git'), { recursive: true });
    const cases = {
        'the file exists': [...EXPORT, '--to', to, '--execute'],
        'the rows file exists': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--rows-out', rowsExisting, '--execute'],
        'the file is inside a git working tree': [...EXPORT, '--to', path.join(inGit, 'r.xlsx'), '--execute'],
        'the file is inside the repository': [...EXPORT, '--to', path.join(process.cwd(), 'zz-report.xlsx'), '--execute'],
        'the rows file is inside a git working tree': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--rows-out', path.join(inGit, 'rows.json'), '--execute'],
        'the directory is not there': [...EXPORT, '--to', path.join(dir, 'missing', 'r.xlsx'), '--execute'],
        'the rows file is the report file': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--rows-out', path.join(dir, 'fresh.xlsx'), '--execute'],
        '--out is the report file': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--out', path.join(dir, 'fresh.xlsx'), '--execute'],
        'the rows file is the report file in other letters': [...EXPORT, '--to', path.join(dir, 'Fresh.xlsx'), '--rows-out', path.join(dir, 'fresh.xlsx'), '--force', '--execute'],
        '--out is the report file in other letters': [...EXPORT, '--to', path.join(dir, 'Fresh.xlsx'), '--out', path.join(dir, 'FRESH.xlsx'), '--execute'],
        '--out is the rows file': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--rows-out', path.join(dir, 'rows-new.json'), '--out', path.join(dir, 'rows-new.json'), '--execute'],
        '--out exists': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--out', rowsExisting, '--execute'],
        'no --to': [...EXPORT, '--execute'],
        'a bad --wait': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--wait', '0', '--execute'],
        '--wait over the limit': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--wait', String(WAIT_MAX_SECONDS + 1), '--execute'],
        '--sheet without --parse': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--sheet', '2', '--execute'],
        '--entry without --parse': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--entry', 'a.csv', '--execute'],
        '--limit text': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--parse', '--limit', 'x', '--execute'],
        'a bad host list': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--download-host', 'http://x.com', '--execute'],
        '--form with --source list': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--source', 'list', '--form', 'plan', '--execute'],
        'no --type': ['--grain', 'day', '--goal', 'live', '--start', '2026-09-20', '--end', '2026-09-21', '--to', path.join(dir, 'fresh.xlsx'), '--execute'],
        'an end after yesterday': ['--type', 'overall', '--grain', 'day', '--goal', 'live', '--start', '2026-09-20', '--end', '2026-09-30', '--to', path.join(dir, 'fresh.xlsx'), '--execute'],
        'the page transport only': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--transport', 'http', '--execute'],
        'a bad --aavid': [...EXPORT, '--to', path.join(dir, 'fresh.xlsx'), '--aavid', 'abc', '--execute'],
    };
    for (const [label, argv] of Object.entries(cases)) {
        const state = world();
        const r = await go(argv, { state });
        usageRefusal(r, label);
        assert.equal(state.bodies.length, 0, `${label}: no export request`);
    }
    assert.equal(fs.readFileSync(to, 'utf8'), 'old');
    assert.equal(fs.readFileSync(rowsExisting, 'utf8'), 'old rows');
    assert.equal(fs.existsSync(path.join(process.cwd(), 'zz-report.xlsx')), false);
    // the same arguments in a PREVIEW are refused just the same
    const preview = await go([...EXPORT, '--to', to], { state: world() });
    usageRefusal(preview, 'a preview with an existing file');
});

test('--out may be neither the report file nor the rows file: the result would replace the one or the other, and the words say which', async () => {
    const dir = tmpdir('chain');
    for (const [label, flags, pattern] of [
        ['the report', ['--to', path.join(dir, 'r.xlsx'), '--out', path.join(dir, 'r.xlsx')], /--out is the same file as --to: the result would replace it/],
        ['the rows file', ['--to', path.join(dir, 'r.xlsx'), '--rows-out', path.join(dir, 'rows.json'), '--out', path.join(dir, 'rows.json')], /--out is the same file as --rows-out: the result would replace it/],
    ]) {
        const r = await go([...EXPORT, ...flags, '--execute'], { state: world() });
        usageRefusal(r, label);
        assert.match(r.err, pattern, label);
    }
});

// ---- identity, walls, interruptions ------------------------------------------------------------------------------------------------------------------

test('--expect-shop-id: another login stops the chain at the submit (79) before the export is sent; the right one is asked once for each step that talks to the platform', async () => {
    const dir = tmpdir('chain');
    const wrong = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--expect-shop-id', OTHER_SHOP, '--execute'], { state: world(), host: serves() });
    assert.equal(wrong.code, 79, wrong.err);
    assert.deepEqual(wrong.seen, ['GET /ad/api/v1/account/user/info']);
    assert.deepEqual(files(dir), []);
    const right = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--expect-shop-id', SHOP, '--execute'], { state: world(), host: serves() });
    assert.equal(right.code, 0, right.err);
    assert.equal(identity(right), 3, 'the submit, the reads and the delete each check who the login is');
});

test('a wall met while the file is awaited stops the chain there (76) with the task left', async () => {
    const dir = tmpdir('chain');
    const state = world({ onList: (st, n) => { if (n >= 3) st.listRaw = raw({ sent: true, status: 429, text: '{}', headerNames: [] }); } });
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--execute'], { state, host: serves() });
    assert.equal(r.code, 76, r.err);
    assert.equal(r.json().stoppedAt, 'wait');
    assert.equal(r.json().steps.wait.code, 'RISK_CONTROL');
    assert.equal(writes(r).length, 1);
    assert.equal(r.json().task.downloadId, CREATED);
});

test('an interrupt while the chain waits names the task it created and the commands that go on; the hook is gone when the chain ends, whichever way', async () => {
    const before = interruptRegistry().hooks.length;
    const said = [];
    const dir = tmpdir('chain');
    const pages = pageFactory(fetchPlatform(world({ onList: () => {} })));
    const out = [];
    // an injected sleep that "interrupts" during the first pause: the hooks of the registry are run, as bin/dy.mjs runs them on Ctrl-C
    const code = await main(['qianchuan', NAME, ...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--wait', '3', '--execute'], {
        stdout: { write: (s) => out.push(s) }, stderr: { write() {} }, env: {}, makeTransport: pages.make, commands: { qianchuan: { [NAME]: chain } },
        now: () => Date.parse('2026-09-30T12:00:00+08:00'), fetch: serves().fetch,
        sleep: async () => { await runInterruptHooks(100, (text) => said.push(text)); },
    });
    assert.equal(code, 1);
    assert.ok(said.some((t) => /\[INTERRUPTED\] export task 7400000000000000901 was created by this run and may not be deleted yet \(stopped at wait\)/.test(t)), said.join(''));
    assert.ok(said.some((t) => /report-download-fetch --id 7400000000000000901/.test(t) && /report-download-delete --id 7400000000000000901/.test(t)));
    assert.equal(interruptRegistry().hooks.length, before, 'the hook was taken out again');
    // a run that fails before there is a task registers none
    await go([...EXPORT, '--to', path.join(dir, 'r2.xlsx'), '--execute'], { state: world({ write: 'refuse' }), host: serves() });
    assert.equal(interruptRegistry().hooks.length, before);
});

test('an error nobody foresaw in a step after the export was created does not lose the record: the chain stops there with the task, the steps and the commands that go on — and the details go to stderr', async () => {
    const before = interruptRegistry().hooks.length;
    const dir = tmpdir('chain');
    const pages = pageFactory(fetchPlatform(world({ onList: () => {} })));
    const out = [];
    const err = [];
    const code = await main(['qianchuan', NAME, ...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--wait', '30', '--execute'], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: pages.make, commands: { qianchuan: { [NAME]: chain } },
        now: () => NOW, fetch: serves().fetch,
        sleep: async () => { throw new TypeError('a mistake nobody foresaw'); },
    });
    assert.equal(code, 1);
    const res = JSON.parse(out.join(''));
    assert.deepEqual([res.overall, res.stoppedAt, res.steps.wait.ok, res.steps.wait.code, res.steps.wait.exitCode], ['INCOMPLETE', 'wait', false, 'INTERNAL', 1]);
    assert.equal(res.task.downloadId, CREATED, 'the task the run made is in the result');
    assert.equal(res.platformWrites, 1);
    assert.match(res.steps.wait.message, /unexpected TypeError stopped the wait step/);
    assert.doesNotMatch(res.steps.wait.message, /nobody foresaw/, 'the result says what kind of error it was; its words are on stderr');
    assert.match(res.remaining.join('\n'), /report-download-fetch --id 7400000000000000901/);
    assert.match(res.remaining.join('\n'), /report-download-delete --id 7400000000000000901/);
    assert.match(err.join(''), /\[INTERNAL\] TypeError: a mistake nobody foresaw/, 'the error is shown as it always was');
    assert.equal(pages.closed, pages.made, 'every transport that was made was closed');
    assert.equal(interruptRegistry().hooks.length, before, 'the interrupt hook was taken out');
});

// ---- the contract, in the code and in the words ------------------------------------------------------------------------------------------------------

test('--out gets the result of a real run; it is refused before anything happens when it exists', async () => {
    const dir = tmpdir('chain');
    const out = path.join(dir, 'result.json');
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--out', out, '--execute'], { state: world(), host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(saved.overall, 'COMPLETE');
    assertNoLink(fs.readFileSync(out, 'utf8'));
    assert.doesNotMatch(fs.readFileSync(out, 'utf8'), new RegExp(CANARY));
});

test('an --out that appears while the chain runs is not written over: the result — the only record of the task the run created — is printed instead, and the run still ends with its own exit code', async () => {
    const dir = tmpdir('chain');
    const out = path.join(dir, 'result.json');
    // --out was free when it was checked; somebody makes it at the third list read, while the export is being generated
    const state = world({ onList: (st, n) => { finishAt(4)(st, n); if (n === 3) fs.writeFileSync(out, 'somebody else'); } });
    const r = await go([...EXPORT, '--to', path.join(dir, 'r.xlsx'), '--out', out, '--execute'], { state, host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.equal(fs.readFileSync(out, 'utf8'), 'somebody else', 'the file that appeared is intact');
    assert.equal(r.json().overall, 'COMPLETE', 'the result is on stdout instead');
    assert.equal(r.json().task.downloadId, CREATED);
    assert.match(r.err, /could not write --out .*\(EEXIST\); the result is printed here instead/);
    assert.deepEqual(files(dir), ['r.xlsx', 'result.json']);
});

test('the help: the form of the registry, every option it parses is in it, and the contract is stated — what stops, what is deleted, what is never repeated', () => {
    assert.match(chain.help.split('\n')[0], /^dy qianchuan report-export — .+ \(WRITE: a preview unless --execute\)$/);
    for (const name of Object.keys(chain.options)) {
        if (['session-file', 'session-from'].includes(name)) continue; // the options of the HTTP transport, which a write does not have
        assert.ok(chain.help.includes(`--${name}`), `--${name} is in the help`);
    }
    for (const word of [
        'one request, never retried', 'VERIFIED_SUCCESS', 'remaining', 'before the export is created', 'no link and no row', 'its own transport and identity check', 'The chain ran once for real on 2026-10-09 (docs/VALIDATION.md section 35)', 'whose fetch ran for real once inside this command',
        'written agreement', 'interrupted', '76 wall, 77 login, 79 identity',
    ]) assert.ok(chain.help.replace(/\s+/g, ' ').includes(word) || chain.help.includes(word), `the help says: ${word}`);
    assert.deepEqual(Object.keys(chain.options).filter((k) => ['id', 'form'].includes(k)), ['form'], 'there is no --id: the task is the one this run made');
    // the live status as docs/VALIDATION.md section 35 records it: one chain, one report; no longer "never run on the real platform"
    const flat = chain.help.replace(/\s+/g, ' ');
    assert.ok(flat.includes('one report (全域 · 分天 · 推商品), submitted and verified, waited for (49 s), fetched by one plain GET, parsed, the task deleted and verified; other reports have not been exported by it'));
    assert.doesNotMatch(flat, /never run on the real platform|has never run/);
});
