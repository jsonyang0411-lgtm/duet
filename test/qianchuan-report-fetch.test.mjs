import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from '../src/args.mjs';
import { declareInvocation } from '../src/write-transports.mjs';
import * as fetchCommand from '../src/commands/qianchuan/report-download-fetch.mjs';
import { DOWNLOAD_LIMITS, FILE_HOST_SUFFIXES } from '../src/file-download.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import {
    AAVID, CANARY, FILE_HOST, URL_GET, URL_POST, assertNoLink, fileHost, fresh, fetchPlatform, ID, linkOf, raw, runWithWorld, task, tmpdir, pageFactory,
} from './qianchuan-report-fetch-helpers.mjs';
import { OTHER_SHOP, SHOP } from './qianchuan-write-helpers.mjs';
import { csvText, encodeText, xlsx, zip } from './table-fixtures.mjs';

// `qianchuan report-download-fetch` (src/commands/qianchuan/report-download-fetch.mjs): the file of a finished export task, fetched by one plain GET and saved 0600.
// The platform is the fake behind the real page transport; the file host is a function behind the dispatcher's `fetch`. GRADE B: no real link, host or file was ever seen,
// so every answer here is built from what the page's own code reads. Every id, name, link and byte is made up; CANARY is in every link.

const NAME = 'report-download-fetch';
const WORKBOOK = xlsx({ sheets: [{ name: 'S', rows: [['日期', '消耗'], ['2026-09-20', { v: '0.10' }], ['2026-09-21', { v: '12.50' }]] }] });
const TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const finished = (n = 1, over = {}) => task(n, { downloadStatus: 2, downloadUrl: linkOf(n), downloadFileName: `近两年数据下载-全域推广-2026-09-20-2026-09-21-${n}.xlsx`, ...over });
const serves = (bytes = WORKBOOK, type = TYPE_XLSX) => fileHost(() => new Response(bytes, { status: 200, headers: { 'content-type': type } }));
const dirFiles = (dir) => fs.readdirSync(dir).sort();

/** A run of the command with the world around it; `argv` is after the command name. */
const go = (argv, world = {}) => runWithWorld(argv, fetchCommand, NAME, world);

/** Nothing was made, asked or written: a usage error found before a transport existed. */
function refusedEarly(r, label) {
    assert.equal(r.code, 2, `${label}: exit 2 (${r.err.slice(0, 200)})`);
    assert.equal(r.factory.made, 0, `${label}: no transport was made`);
    assert.equal(r.factory.sent.length, 0, `${label}: nothing was sent to the platform`);
    assert.equal(r.host.calls.length, 0, `${label}: nothing was requested from the file host`);
    assert.equal(r.out, '', `${label}: nothing printed`);
}

// ---- the happy path ----------------------------------------------------------------------------------------------------------------------------------

test('--source list: the task\'s row is read, the file is fetched with one plain GET, saved 0600, and the result says what and how much — and never the link', async () => {
    const dir = tmpdir();
    const to = path.join(dir, 'report.xlsx');
    const state = fresh('ok', [finished(1)]);
    const host = serves();
    const r = await go(['--id', ID(1), '--to', to], { state, host });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/tool/v1/task/download/list'], 'one platform read');
    assert.equal(host.calls.length, 1, 'one request to the file host');
    assert.equal(host.calls[0].url, linkOf(1));
    assert.ok(fs.readFileSync(to).equals(WORKBOOK), 'the saved bytes are the downloaded bytes');
    assert.equal(fs.statSync(to).mode & 0o777, 0o600);
    assert.deepEqual(dirFiles(dir), ['report.xlsx'], 'no temporary file is left');
    const res = r.json();
    assert.equal(res.site, 'qianchuan');
    assert.equal(res.command, 'report-download-fetch');
    assert.equal(res.downloadId, ID(1));
    assert.equal(res.source, 'list');
    assert.deepEqual(res.task, { fileName: `近两年数据下载-全域推广-2026-09-20-2026-09-21-${1}.xlsx`, status: { code: 2, name: 'Finished', label: '生成完成' }, createdAt: '2026-09-30 11:00:00' });
    assert.deepEqual(res.file, {
        path: fs.realpathSync(dir) + '/report.xlsx', bytes: WORKBOOK.length, sha256: crypto.createHash('sha256').update(WORKBOOK).digest('hex'), mode: '0600', replaced: false, kind: 'xlsx', sheets: 1, entries: 6,
    });
    assert.deepEqual(res.link, { host: FILE_HOST, hostBasis: 'default', upgradedToHttps: false, redirects: 0, status: 200, contentType: TYPE_XLSX, contentLength: null });
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.anomalies, undefined);
    assert.equal(res.transport.platformRequests, 1);
    assertNoLink(r.out, r.err);
});

test('the request to the file host is the page\'s navigation and nothing more: a GET with no cookie, no authorization and no body, redirects by hand, the site\'s Referer', async () => {
    const host = serves();
    const r = await go(['--id', ID(1), '--to', path.join(tmpdir(), 'r.xlsx')], { state: fresh('ok', [finished(1)]), host });
    assert.equal(r.code, 0, r.err);
    const { init } = host.calls[0];
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.body, undefined);
    assert.deepEqual(Object.keys(init.headers).sort(), ['accept', 'referer', 'user-agent']);
    assert.equal(init.headers.referer, 'https://qianchuan.jinritemai.com/');
});

test('the list is asked for the page\'s whole reach by default (today − 29 … today), newest first, and --start / --end narrow it', async () => {
    const state = fresh('ok', [finished(1)]);
    const r = await go(['--id', ID(1), '--to', path.join(tmpdir(), 'r.xlsx')], { state, host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.equal(state.listQueries.length, 1);
    assert.deepEqual([state.listQueries[0].startTime, state.listQueries[0].endTime, state.listQueries[0].sortType, state.listQueries[0].pageSize], ['2026-09-01 00:00:00', '2026-09-30 23:59:59', '2', '10']);
    const narrow = fresh('ok', [finished(1)]);
    const r2 = await go(['--id', ID(1), '--to', path.join(tmpdir(), 'r.xlsx'), '--start', '2026-09-29', '--end', '2026-09-30'], { state: narrow, host: serves() });
    assert.equal(r2.code, 0, r2.err);
    assert.deepEqual([narrow.listQueries[0].startTime, narrow.listQueries[0].endTime], ['2026-09-29 00:00:00', '2026-09-30 23:59:59']);
});

test('a task on a later page of the list is found: the pages are read newest first until it appears, and no further', async () => {
    const dir = tmpdir();
    const tasks = Array.from({ length: 23 }, (_, i) => finished(i + 1));
    const state = fresh('ok', tasks);
    const r = await go(['--id', ID(12), '--to', path.join(dir, 'r.xlsx')], { state, host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.listQueries.map((q) => q.page), ['1', '2'], 'the second page holds it (the 11th to the 20th task, newest first); the third is never asked for');
    assert.equal(r.json().downloadId, ID(12));
    assert.equal(r.json().task.fileName, '近两年数据下载-全域推广-2026-09-20-2026-09-21-12.xlsx');
});

test('--source poll: the link is the answer of get_download_url (the data pages\' button), in either form — one platform read, no list', async () => {
    for (const [form, want] of [['report', `GET ${URL_GET}`], ['plan', `POST ${URL_POST}`]]) {
        const dir = tmpdir();
        const state = fresh('ok', [finished(1)]);
        const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx'), '--source', 'poll', ...(form === 'plan' ? ['--form', 'plan'] : [])], { state, host: serves() });
        assert.equal(r.code, 0, `${form}: ${r.err}`);
        assert.deepEqual(r.seen, [want], form);
        assert.deepEqual(state.polls.map((p) => p.asked), [ID(1)]);
        const res = r.json();
        assert.equal(res.source, 'poll');
        assert.equal(res.form, form);
        assert.deepEqual(res.task, { status: { code: 2, name: 'SUCCESS', label: null } }, 'a poll knows the status, not the file name');
        assert.equal(res.file.kind, 'xlsx');
        assertNoLink(r.out, r.err);
    }
});

test('what the platform may send besides the file: a gzip content encoding, redirects within the allowed hosts, an http:// link (upgraded as the page does), an old workbook, a CSV, a ZIP of one', async () => {
    const csv = encodeText(csvText([['日期', '消耗'], ['2026-09-20', '1']]), 'gbk');
    const kinds = [
        ['csv', csv, 'text/csv', 'csv', '.csv'],
        ['zip', zip([{ name: 'a.csv', data: 'x,y\n1,2\n' }]), 'application/zip', 'zip', '.zip'],
        ['xls', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3, 4]), 'application/vnd.ms-excel', 'xls', '.xls'],
    ];
    for (const [label, bytes, type, kind, ext] of kinds) {
        const dir = tmpdir();
        const to = path.join(dir, `r${ext}`);
        const r = await go(['--id', ID(1), '--to', to], { state: fresh('ok', [finished(1, { downloadFileName: `export${ext}` })]), host: serves(bytes, type) });
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(r.json().file.kind, kind, label);
        assert.ok(fs.readFileSync(to).equals(bytes), label);
    }
    // redirects and an http:// link
    const dir = tmpdir();
    const hops = [new Response(null, { status: 302, headers: { location: 'https://cdn.byteimg.com/real' } }), new Response(WORKBOOK, { status: 200, headers: { 'content-type': TYPE_XLSX } })];
    const host = fileHost(() => hops.shift());
    const state = fresh('ok', [finished(1, { downloadUrl: linkOf(1).replace('https:', 'http:') })]);
    const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx')], { state, host });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(host.calls.map((c) => new URL(c.url).host), ['files.byteimg.com', 'cdn.byteimg.com']);
    assert.ok(host.calls[0].url.startsWith('https://'), 'the http:// link was requested as https://');
    assert.deepEqual([r.json().link.redirects, r.json().link.upgradedToHttps, r.json().link.host], [1, true, 'cdn.byteimg.com']);
    assertNoLink(r.out, r.err);
});

test('a file name that says one kind while the bytes are another is saved as it came and said (anomalies); an announced length that matches is reported', async () => {
    const dir = tmpdir();
    const bytes = encodeText(csvText([['a', 'b'], ['1', '2']]), 'utf8');
    const host = fileHost(() => new Response(bytes, { status: 200, headers: { 'content-type': 'text/csv', 'content-length': String(bytes.length) } }));
    const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx')], { state: fresh('ok', [finished(1)]), host });
    assert.equal(r.code, 0, r.err);
    assert.match(r.json().anomalies[0], /file name says xlsx but the bytes are csv/);
    assert.equal(r.json().link.contentLength, bytes.length);
});

// ---- every refusal before anything happens -------------------------------------------------------------------------------------------------------------

test('arguments are checked before a transport exists: no id, a bad id, no destination, a bad source, form or window with the wrong source, bad limits, bad host list, a bad account', async () => {
    const dir = tmpdir();
    const to = path.join(dir, 'r.xlsx');
    const cases = {
        'no --id': ['--to', to], '--id not digits': ['--id', 'abc', '--to', to], '--id twice': ['--id', `${ID(1)},${ID(2)}`, '--to', to], '--id zero': ['--id', '0', '--to', to],
        'no --to': ['--id', ID(1)], 'empty --to': ['--id', ID(1), '--to', ''], '--source bad': ['--id', ID(1), '--to', to, '--source', 'both'],
        '--form with list': ['--id', ID(1), '--to', to, '--form', 'plan'], '--form bad': ['--id', ID(1), '--to', to, '--source', 'poll', '--form', 'other'],
        '--start with poll': ['--id', ID(1), '--to', to, '--source', 'poll', '--start', '2026-09-01'], '--end with poll': ['--id', ID(1), '--to', to, '--source', 'poll', '--end', '2026-09-01'],
        '--start before the picker': ['--id', ID(1), '--to', to, '--start', '2026-08-01'], '--end after today': ['--id', ID(1), '--to', to, '--end', '2026-10-05'],
        '--download-host a URL': ['--id', ID(1), '--to', to, '--download-host', 'https://example.com'], '--download-host an IP': ['--id', ID(1), '--to', to, '--download-host', '10.0.0.1'],
        '--max-bytes 0': ['--id', ID(1), '--to', to, '--max-bytes', '0'], '--max-bytes text': ['--id', ID(1), '--to', to, '--max-bytes', 'big'],
        '--max-bytes over the hard limit': ['--id', ID(1), '--to', to, '--max-bytes', String(DOWNLOAD_LIMITS.hardMaxBytes + 1)],
        '--timeout 0': ['--id', ID(1), '--to', to, '--timeout', '0'], '--timeout over the hard limit': ['--id', ID(1), '--to', to, '--timeout', String(DOWNLOAD_LIMITS.hardTimeoutMs + 1)],
        '--aavid not digits': ['--id', ID(1), '--to', to, '--aavid', 'abc'], 'an unknown option': ['--id', ID(1), '--to', to, '--cookie', 'x'],
        '--out is --to': ['--id', ID(1), '--to', to, '--out', to],
        // (a disk that ignores letter case makes these one file, and neither is there yet to be told by its inode)
        '--out is --to in other letters': ['--id', ID(1), '--to', to, '--out', path.join(dir, 'R.XLSX')],
    };
    for (const [label, argv] of Object.entries(cases)) refusedEarly(await go(argv, { state: fresh('ok', [finished(1)]), host: serves() }), label);
    assert.deepEqual(dirFiles(dir), []);
});

test('the destination is checked first: inside a git working tree, inside the tool\'s own directory, in a directory that is not there, a directory, a symbolic link, an existing file — and --force replaces only a regular file', async () => {
    const dir = tmpdir();
    const repoFile = path.join(process.cwd(), 'zz-report-must-not-be-here.xlsx');
    refusedEarly(await go(['--id', ID(1), '--to', repoFile], { state: fresh('ok', [finished(1)]), host: serves() }), 'inside the repository');
    assert.equal(fs.existsSync(repoFile), false);
    const gitDir = path.join(dir, 'work');
    fs.mkdirSync(path.join(gitDir, '.git'), { recursive: true });
    const inGit = await go(['--id', ID(1), '--to', path.join(gitDir, 'r.xlsx')], { state: fresh('ok', [finished(1)]), host: serves() });
    refusedEarly(inGit, 'inside a git working tree');
    assert.match(inGit.err, /inside a git working tree/);
    refusedEarly(await go(['--id', ID(1), '--to', path.join(dir, 'missing', 'r.xlsx')], { state: fresh('ok', [finished(1)]), host: serves() }), 'a missing directory');
    refusedEarly(await go(['--id', ID(1), '--to', dir], { state: fresh('ok', [finished(1)]), host: serves() }), 'a directory');
    fs.symlinkSync(path.join(dir, 'target'), path.join(dir, 'link.xlsx'));
    refusedEarly(await go(['--id', ID(1), '--to', path.join(dir, 'link.xlsx'), '--force'], { state: fresh('ok', [finished(1)]), host: serves() }), 'a symbolic link, also with --force');
    const existing = path.join(dir, 'old.xlsx');
    fs.writeFileSync(existing, 'old');
    const overwrite = await go(['--id', ID(1), '--to', existing], { state: fresh('ok', [finished(1)]), host: serves() });
    refusedEarly(overwrite, 'an existing file');
    assert.match(overwrite.err, /already exists and is not overwritten/);
    assert.equal(fs.readFileSync(existing, 'utf8'), 'old');
    const forced = await go(['--id', ID(1), '--to', existing, '--force'], { state: fresh('ok', [finished(1)]), host: serves() });
    assert.equal(forced.code, 0, forced.err);
    assert.equal(forced.json().file.replaced, true);
    assert.ok(fs.readFileSync(existing).equals(WORKBOOK));
    assert.equal(fs.statSync(existing).mode & 0o777, 0o600);
});

// ---- a task that cannot be fetched ----------------------------------------------------------------------------------------------------------------------

test('a task that is not there, or not finished, or has no link is refused before the file host is asked — and nothing is written', async () => {
    const cases = [
        ['not in the list', fresh('ok', []), ['--id', ID(1)], 'TASK_NOT_FOUND', /no task with this downloadId between 2026-09-01 and 2026-09-30/],
        ['still generating', fresh('ok', [finished(1, { downloadStatus: 1, downloadUrl: '' })]), ['--id', ID(1)], 'TASK_NOT_FINISHED', /Generating \(生成中\), not finished/],
        ['stopped', fresh('ok', [finished(1, { downloadStatus: 3 })]), ['--id', ID(1)], 'TASK_NOT_FINISHED', /Stoped \(已终止\), not finished/],
        ['expired', fresh('ok', [finished(1, { downloadStatus: 4 })]), ['--id', ID(1)], 'TASK_NOT_FINISHED', /Expired \(已过期\), not finished/],
        ['a status the page has no text for', fresh('ok', [finished(1, { downloadStatus: 9 })]), ['--id', ID(1)], 'TASK_NOT_FINISHED', /status 9, not finished/],
        ['finished with no link', fresh('ok', [finished(1, { downloadUrl: '' })]), ['--id', ID(1)], 'TASK_NO_LINK', /row carries no download link/],
        ['poll: not finished', fresh('ok', [finished(1, { downloadStatus: 1, downloadUrl: '' })]), ['--id', ID(1), '--source', 'poll'], 'TASK_NOT_FINISHED', /poll says 1|poll says PENDING/],
        ['poll: unknown task', fresh('ok', []), ['--id', ID(1), '--source', 'poll'], 'PLATFORM_ERROR', /code 40004/],
    ];
    for (const [label, state, argv, code, pattern] of cases) {
        const dir = tmpdir();
        const host = serves();
        const r = await go([...argv, '--to', path.join(dir, 'r.xlsx')], { state, host });
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, new RegExp(`\\[${code}\\]`), label);
        assert.match(r.err, pattern, label);
        assert.equal(host.calls.length, 0, `${label}: the file host was not asked`);
        assert.deepEqual(dirFiles(dir), [], `${label}: nothing written`);
        assert.equal(r.out, '', label);
        assertNoLink(r.err);
    }
    // the poll for a finished task whose answer has no link; a poll that says nothing yet
    for (const [label, answer, code] of [
        ['poll: success without a link', { status_code: 0, data: { downloadStatus: 2, downloadMode: 0 } }, 'TASK_NO_LINK'],
        ['poll: an empty answer', { status_code: 0, data: {} }, 'TASK_NOT_FINISHED'],
        ['poll: offline mode', { status_code: 0, data: { downloadStatus: 1, downloadMode: 1 } }, 'TASK_NOT_FINISHED'],
    ]) {
        const dir = tmpdir();
        const state = fresh('ok', [finished(1)]);
        state.poll = () => answer;
        const host = serves();
        const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx'), '--source', 'poll'], { state, host });
        assert.equal(r.code, 1, label);
        assert.match(r.err, new RegExp(`\\[${code}\\]`), label);
        assert.equal(host.calls.length, 0);
        assert.deepEqual(dirFiles(dir), []);
    }
});

test('a task list that cannot be read to its end says so instead of "not found", and a platform error passes through with its words', async () => {
    const state = fresh('ok', [finished(2), finished(3)]);
    state.lieTotal = () => 50;
    const r = await go(['--id', ID(1), '--to', path.join(tmpdir(), 'r.xlsx')], { state, host: serves() });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[TASK_NOT_FOUND\]/);
    assert.match(r.err, /so the task may exist|was not read to its end/);
    const broken = fresh('ok', [finished(1)]);
    broken.listBroken = () => ({ status_code: 50001, message: '系统繁忙' });
    const r2 = await go(['--id', ID(1), '--to', path.join(tmpdir(), 'r.xlsx')], { state: broken, host: serves() });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /\[PLATFORM_ERROR\].*50001.*系统繁忙/);
});

// ---- the file host's side -------------------------------------------------------------------------------------------------------------------------------------

test('a link to a host that is not allowed is refused before a byte is requested, with the host named; --download-host replaces the list', async () => {
    const dir = tmpdir();
    const state = fresh('ok', [finished(1, { downloadUrl: linkOf(1, 'files.example.invalid') })]);
    const refused = serves();
    const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx')], { state, host: refused });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[DOWNLOAD_HOST_NOT_ALLOWED\].*files\.example\.invalid.*not on the list of file hosts/);
    assert.match(r.err, /--download-host files\.example\.invalid/);
    assert.equal(refused.calls.length, 0);
    assertNoLink(r.err);
    // the operator names it: allowed, and the result says the basis
    const allowed = serves();
    const r2 = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx'), '--download-host', 'example.invalid'], { state: fresh('ok', [finished(1, { downloadUrl: linkOf(1, 'files.example.invalid') })]), host: allowed });
    assert.equal(r2.code, 0, r2.err);
    assert.deepEqual([r2.json().link.host, r2.json().link.hostBasis], ['files.example.invalid', 'operator']);
    // and the default family is no longer allowed once the operator's list REPLACES it
    const replaced = await go(['--id', ID(1), '--to', path.join(dir, 'other.xlsx'), '--download-host', 'example.invalid'], { state: fresh('ok', [finished(1)]), host: serves() });
    assert.equal(replaced.code, 1);
    assert.match(replaced.err, /\[DOWNLOAD_HOST_NOT_ALLOWED\]/);
    assert.deepEqual(FILE_HOST_SUFFIXES.includes('byteimg.com'), true);
});

test('what the file host can answer instead of a report — an error page, JSON, an empty body, a cut archive, a status, a login redirect, too large a file, a wall — saves nothing and says which', async () => {
    const respond = (status, body = '', type = 'application/octet-stream') => () => new Response(body, { status, headers: { 'content-type': type } });
    const cases = [
        ['an HTML page typed as a spreadsheet', respond(200, '<!doctype html><html>登录</html>', TYPE_XLSX), 1, 'DOWNLOAD_NOT_REPORT'],
        ['an HTML content type', respond(200, WORKBOOK, 'text/html'), 1, 'DOWNLOAD_NOT_REPORT'],
        ['JSON', respond(200, '{"code":10008,"msg":"x"}', 'application/json'), 1, 'DOWNLOAD_NOT_REPORT'],
        ['an empty body', respond(200, ''), 1, 'DOWNLOAD_EMPTY'],
        ['a cut archive', respond(200, WORKBOOK.subarray(0, WORKBOOK.length - 40)), 1, 'FILE_CORRUPT'],
        ['binary data', respond(200, Buffer.from([1, 2, 0, 3, 9, 9])), 1, 'DOWNLOAD_FORMAT_UNKNOWN'],
        ['403', respond(403, 'denied'), 1, 'DOWNLOAD_HTTP_STATUS'],
        ['404', respond(404), 1, 'DOWNLOAD_HTTP_STATUS'],
        ['a redirect to a login page', () => new Response(null, { status: 302, headers: { location: 'https://sso.jinritemai.com/login' } }), 1, 'DOWNLOAD_NEEDS_LOGIN'],
        ['a wall', respond(429), 76, 'RISK_CONTROL'],
        ['a lost connection', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }, 1, 'DOWNLOAD_FAILED'],
    ];
    for (const [label, handler, exit, code] of cases) {
        const dir = tmpdir();
        const host = fileHost(handler);
        const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx')], { state: fresh('ok', [finished(1)]), host });
        assert.equal(r.code, exit, `${label}: ${r.err}`);
        assert.match(r.err, new RegExp(`\\[${code}\\]`), label);
        assert.deepEqual(dirFiles(dir), [], `${label}: nothing was saved, not even a temporary file`);
        assert.equal(r.out, '', label);
        assert.equal(host.calls.length, 1, `${label}: one request, no retry`);
        assertNoLink(r.err);
    }
    const dir = tmpdir();
    const big = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx'), '--max-bytes', '100'], { state: fresh('ok', [finished(1)]), host: serves() });
    assert.equal(big.code, 1);
    assert.match(big.err, /\[DOWNLOAD_TOO_LARGE\]/);
    assert.deepEqual(dirFiles(dir), []);
});

test('a destination that appeared while the file was coming is not overwritten: the write is refused (exit 2) and the other file is intact', async () => {
    const dir = tmpdir();
    const to = path.join(dir, 'r.xlsx');
    const host = fileHost(() => {
        fs.writeFileSync(to, 'written by somebody else while the download ran');
        return new Response(WORKBOOK, { status: 200, headers: { 'content-type': TYPE_XLSX } });
    });
    const r = await go(['--id', ID(1), '--to', to], { state: fresh('ok', [finished(1)]), host });
    assert.equal(r.code, 2);
    assert.match(r.err, /appeared since it was checked and is not overwritten/);
    assert.equal(fs.readFileSync(to, 'utf8'), 'written by somebody else while the download ran');
    assert.deepEqual(dirFiles(dir), ['r.xlsx']);
});

// ---- the platform's side: walls, logins, identity ------------------------------------------------------------------------------------------------------------

test('a wall or a login problem met while the task is looked up stops the run (76 / 77) before the file host is asked', async () => {
    const dir = tmpdir();
    const control = serves();
    const fine = await go(['--id', ID(1), '--to', path.join(dir, 'a.xlsx')], { state: fresh('ok', [finished(1)]), host: control });
    assert.equal(fine.code, 0, 'control: the same run without a wall works');
    const walled = fresh('ok', [finished(1)]);
    walled.listRaw = raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    const h1 = serves();
    const r1 = await go(['--id', ID(1), '--to', path.join(dir, 'b.xlsx')], { state: walled, host: h1 });
    assert.equal(r1.code, 76);
    assert.match(r1.err, /\[RISK_CONTROL\]/);
    assert.equal(h1.calls.length, 0);
    const login = fresh('ok', [finished(1)]);
    login.listBroken = () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' });
    const h2 = serves();
    const r2 = await go(['--id', ID(1), '--to', path.join(dir, 'c.xlsx')], { state: login, host: h2 });
    assert.equal(r2.code, 77);
    assert.equal(h2.calls.length, 0);
    assert.deepEqual(dirFiles(dir), ['a.xlsx'], 'only the control wrote a file');
});

test('--expect-shop-id: a login that is not the expected one stops the run (79) after the identity request alone — no list, no file host, no file', async () => {
    const dir = tmpdir();
    const host = serves();
    const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx'), '--expect-shop-id', OTHER_SHOP], { state: fresh('ok', [finished(1)]), host });
    assert.equal(r.code, 79, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(host.calls.length, 0);
    assert.deepEqual(dirFiles(dir), []);
    const ok = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx'), '--expect-shop-id', SHOP], { state: fresh('ok', [finished(1)]), host: serves() });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.seen, ['GET /ad/api/v1/account/user/info', 'GET /ad/api/tool/v1/task/download/list']);
});

// ---- the HTTP form: the session's cookies go to the platform and NEVER to the file host --------------------------------------------------------------------

test('--transport http: the platform read carries the session\'s cookies, the file request carries none — the session value is nowhere in it, nor in what was printed', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: '1.0.0.1' } });
    const dir = tmpdir();
    const to = path.join(dir, 'r.xlsx');
    const platformAnswer = { status_code: 0, message: 'success', data: { downloadTaskDtOs: [finished(1)], pagination: { totalNum: '1' } } };
    const fetchImpl = fakeFetch(({ url }) => (url.host === FILE_HOST
        ? new Response(WORKBOOK, { status: 200, headers: { 'content-type': TYPE_XLSX } })
        : platformAnswer));
    const r = await httpRun(['qianchuan', NAME, '--id', ID(1), '--to', to, '--transport', 'http', '--session-file', file], {
        fetch: fetchImpl, extra: { commands: { qianchuan: { [NAME]: fetchCommand } }, now: () => Date.parse('2026-09-30T12:00:00+08:00') },
    });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetchImpl.calls.length, 2);
    const [platformCall, fileCall] = fetchImpl.calls;
    assert.equal(new URL(platformCall.url).host, 'qianchuan.jinritemai.com');
    assert.match(String(platformCall.headers.cookie), /FAKE-SESSION-VALUE/, 'the platform request is the session\'s');
    assert.equal(new URL(fileCall.url).host, FILE_HOST);
    const sent = JSON.stringify(fileCall.headers);
    assert.doesNotMatch(sent, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE|cookie/i, 'no cookie of the session goes to the file host');
    assert.ok(fs.readFileSync(to).equals(WORKBOOK));
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    assertNoLink(r.out, r.err);
    assert.equal(r.json().transport.platformRequests, 1, 'the transport counts its own request; the file request is not one of them');
});

// ---- the logs, the result file, the cleanup ----------------------------------------------------------------------------------------------------------------

test('DY_REQUEST_LOG: the platform read and the file request are each one line, and no line has the link, its path or its query', async () => {
    const dir = tmpdir();
    const log = path.join(dir, 'requests.jsonl');
    const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx')], { state: fresh('ok', [finished(1)]), host: serves(), env: { DY_REQUEST_LOG: log } });
    assert.equal(r.code, 0, r.err);
    // the page transport of the fake keeps its own ledger; the file request goes to the dispatcher's ledger (DY_REQUEST_LOG)
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.transport, l.method, l.path, l.status, l.purpose]), [['file', 'GET', 'https://file.invalid/files.byteimg.com', 200, 'file-download']]);
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), new RegExp(`${CANARY}|x-signature|obj/report`));
});

test('--out writes the result to a file (the link is not in it); the result is the same as the one that would be printed', async () => {
    const dir = tmpdir();
    const out = path.join(dir, 'result.json');
    const r = await go(['--id', ID(1), '--to', path.join(dir, 'r.xlsx'), '--out', out], { state: fresh('ok', [finished(1)]), host: serves() });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(saved.file.kind, 'xlsx');
    assertNoLink(fs.readFileSync(out, 'utf8'));
    // an --out that cannot be written is a usage error before anything is asked
    const bad = await go(['--id', ID(1), '--to', path.join(dir, 'r2.xlsx'), '--out', path.join(dir, 'missing', 'result.json')], { state: fresh('ok', [finished(1)]), host: serves() });
    refusedEarly(bad, 'an unwritable --out');
});

test('the help: first line in the registry\'s form, the options it lists are the ones it parses, the evidence and the honest unknowns are in it', () => {
    assert.match(fetchCommand.help.split('\n')[0], /^dy qianchuan report-download-fetch — .+ \(read only\)$/);
    for (const name of Object.keys(fetchCommand.options)) {
        if (['help'].includes(name)) continue;
        assert.ok(fetchCommand.help.includes(`--${name}`), `--${name} is in the help`);
    }
    for (const word of ['GRADE B'.replace('GRADE B', 'grade B'), 'credential', 'NOT seen', 'mode 0600', 'no cookie', 'git working tree', '--download-host', 'report-file-parse']) {
        assert.ok(fetchCommand.help.includes(word), `the help says: ${word}`);
    }
    // the live status as docs/VALIDATION.md section 35 records it: the fetch was seen on the wire once, inside report-export; this command run on its own was not
    const flat = fetchCommand.help.replace(/\s+/g, ' ');
    for (const word of ['Seen on the wire once, inside qianchuan report-export, which runs this same fetch (2026-10-09, docs/VALIDATION.md section 35)', 'fetched by one plain GET with no login state, answered with an .xlsx',
        'the host was under oceanengine.com, which the default list allows', 'NOT recorded then: its redirects and its content type', 'a host that wants a cookie, a link of another host, --source poll',
        'This command run on its own has not been run on the real platform.']) assert.ok(flat.includes(word), word);
    assert.doesNotMatch(flat, /NOT seen on the wire: a real link|Offline only|Not run on the real platform\./);
});

test('the command closes the transport it opened, itself, whichever way it ends — a result, a refusal after the platform was asked, an error of the file host — and opens none for a usage error', async () => {
    const dir = tmpdir();
    const direct = async (argv, state, host) => {
        const factory = pageFactory(fetchPlatform(state));
        const { opts } = parseArgs(argv, { help: { type: 'boolean' }, ...fetchCommand.options });
        const notes = [];
        const ctx = { env: {}, note: (m) => notes.push(m), makeTransport: factory.make, fetch: host.fetch, now: () => Date.parse('2026-09-30T12:00:00+08:00'), command: 'qianchuan report-download-fetch', transports: [] };
        declareInvocation(ctx, { execute: false });
        let error = null;
        let out = null;
        try { out = await fetchCommand.run(opts, ctx); } catch (e) { error = e; }
        assert.equal(factory.closed, factory.made, `closed by the command itself (${argv.join(' ').slice(0, 40)})`);
        assert.ok(factory.transports.every((t) => t.conn === null), 'no connection left open');
        return { error, out, made: factory.made };
    };
    const ok = await direct(['--id', ID(1), '--to', path.join(dir, 'a.xlsx')], fresh('ok', [finished(1)]), serves());
    assert.equal(ok.error, null);
    assert.equal(ok.made, 1);
    const missing = await direct(['--id', ID(1), '--to', path.join(dir, 'b.xlsx')], fresh('ok', []), serves());
    assert.equal(missing.error.code, 'TASK_NOT_FOUND');
    assert.equal(missing.made, 1);
    const hostile = await direct(['--id', ID(1), '--to', path.join(dir, 'c.xlsx')], fresh('ok', [finished(1)]), fileHost(() => new Response('<html>', { status: 200 })));
    assert.equal(hostile.error.code, 'DOWNLOAD_NOT_REPORT');
    assert.equal(hostile.made, 1);
    const usage = await direct(['--to', path.join(dir, 'd.xlsx')], fresh('ok', [finished(1)]), serves());
    assert.equal(usage.error.exitCode, 2);
    assert.equal(usage.made, 0);
    assert.deepEqual(dirFiles(dir), ['a.xlsx']);
});
