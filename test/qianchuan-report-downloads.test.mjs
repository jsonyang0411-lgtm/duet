import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as reportDownloads from '../src/commands/qianchuan/report-downloads.mjs';
import * as reportDownloadTags from '../src/commands/qianchuan/report-download-tags.mjs';
import * as reportDownloadStatus from '../src/commands/qianchuan/report-download-status.mjs';
import { CREATE_TIME_MAX, CREATE_TIME_MIN, dayOf, downloadPage, downloadRow, listWindow, tagDictionary } from '../src/commands/qianchuan/report-common.mjs';
import {
    CONTEXT, NOW, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// The 下载任务 reads (QC-15): the task list, the file-scene dictionary and the link poll. GRADE B — no answer of these endpoints was ever captured, so every answer
// below is built from what the page's own code reads. Every id, file name, link and number is made up; each field of a row has ITS OWN value.

const COMMANDS = { qianchuan: { 'report-downloads': reportDownloads, 'report-download-tags': reportDownloadTags, 'report-download-status': reportDownloadStatus } };
const LIST = '/ad/api/tool/v1/task/download/list';
const TAGS = '/ad/api/tool/v1/task/download/tags';
const URL_GET = '/ad/api/data/v1/common/get_download_url';
const URL_POST = '/ad/marketing/data/api/v1/report/get_download_url';
const TAG_TASK_CENTER = '7418840603285848115';
const TAG_MATERIAL = '7264481899911839804';
const ID = (n) => String(7400000000000000000n + BigInt(n));

const row = (n, over = {}) => ({
    downloadId: ID(n), downloadStatus: n, createTime: 1790000000 + n * 100000, downloadFileName: `导出文件${n}.csv`,
    downloadUrl: `https://files.example.invalid/x${n}`, downloadTags: [n % 2 ? TAG_TASK_CENTER : TAG_MATERIAL], ...over,
});
const page = (rows, total = rows.length) => ({ status_code: 0, message: 'success', data: { downloadTaskDtOs: rows, pagination: { totalNum: String(total) } } });
const run = (name, argv, fake, opts) => runWith(['qianchuan', name, ...argv], fake, COMMANDS, { now: NOW, ...opts });
const list = (argv, fake) => run('report-downloads', argv, fake);

test('report-downloads: the request is the 下载任务 page\'s — its own query keys in its own order, the page\'s default window (7 days to today, Beijing time), newest first', async () => {
    const fake = fakeTransport(() => page([]));
    const r = await list([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(pathOf(req), LIST);
    assert.deepEqual([...new URL(req.url).searchParams], [
        ['page', '1'], ['pageSize', '10'], ['sortField', 'createTime'], ['sortType', '2'], ['startTime', '2026-09-24 00:00:00'], ['endTime', '2026-09-30 23:59:59'],
        ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion],
    ]);
    assert.equal(req.body, null);
    assert.deepEqual(r.json().window, { start: '2026-09-24', end: '2026-09-30' });
    assertClosed(fake);
    // the chosen filters ride along (tag and status only when chosen), the order flips sortType, the window follows --start / --end
    const chosen = fakeTransport(() => page([]));
    const r2 = await list(['--tag', TAG_MATERIAL, '--status', '3', '--order', 'asc', '--start', '2026-09-05', '--end', '2026-09-20', '--page-size', '20'], chosen);
    assert.equal(r2.code, 0, r2.err);
    assert.deepEqual(queryOf(chosen.sent[0]), {
        page: '1', pageSize: '20', sortField: 'createTime', sortType: '1', startTime: '2026-09-05 00:00:00', endTime: '2026-09-20 23:59:59', tag: TAG_MATERIAL, status: '3',
        aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion,
    });
    assert.deepEqual(r2.json().filters, { tag: TAG_MATERIAL, status: 3, order: 'asc' });
});

test('report-downloads: the projection reads every field from its own place, keeps the link out unless asked, and the status texts are the page\'s', async () => {
    const rows = [row(1), row(2), row(3), row(4)];
    const fake = fakeTransport(() => page(rows));
    const r = await list([], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.total, res.returned, res.complete, res.empty, res.pages], [4, 4, true, false, 1]);
    assert.deepEqual(res.rows[0], {
        downloadId: ID(1), createdAt: '2026-09-23 02:00:00', createTime: 1790100000, fileName: '导出文件1.csv', status: { code: 1, name: 'Generating', label: '生成中' },
        tags: [TAG_TASK_CENTER], hasUrl: true,
    });
    assert.deepEqual(res.rows.map((x) => x.status.name), ['Generating', 'Finished', 'Stoped', 'Expired']);
    assert.deepEqual(res.rows.map((x) => x.status.label), ['生成中', '生成完成', '已终止', '已过期']);
    assert.deepEqual(res.rows.map((x) => x.tags[0]), [TAG_TASK_CENTER, TAG_MATERIAL, TAG_TASK_CENTER, TAG_MATERIAL]);
    assert.equal(new Set(res.rows.map((x) => x.createdAt)).size, 4, 'each row has its own time');
    assert.doesNotMatch(r.out, /files\.example\.invalid/, 'no download link without --show-url');
    const shown = await list(['--show-url'], fakeTransport(() => page(rows)));
    assert.equal(shown.json().rows[1].url, 'https://files.example.invalid/x2');
    // a status code outside the page's table keeps its number and has no name; optional fields absent are null, not invented
    const odd = await list([], fakeTransport(() => page([{ downloadId: ID(9), downloadStatus: 7, createTime: '1790500000' }])));
    assert.deepEqual(odd.json().rows[0], { downloadId: ID(9), createdAt: '2026-09-27 17:06:40', createTime: 1790500000, fileName: null, status: { code: 7, name: null, label: null }, tags: null, hasUrl: false });
});

test('report-downloads: a legitimately empty answer — an empty list, or NO list, only when the platform\'s own count is 0 — is a result with no rows, complete', async () => {
    for (const data of [{ downloadTaskDtOs: [], pagination: { totalNum: '0' } }, { pagination: { totalNum: '0' } }, { downloadTaskDtOs: null, pagination: { totalNum: 0 } }]) {
        const fake = fakeTransport(() => ({ status_code: 0, message: 'success', data }));
        const r = await list([], fake);
        assert.equal(r.code, 0, `${JSON.stringify(data)}: ${r.err}`);
        assert.deepEqual([r.json().rows, r.json().total, r.json().complete, r.json().empty], [[], 0, true, true]);
        assertClosed(fake);
    }
});

test('report-downloads: contract violations are SCHEMA_MISMATCH (exit 1), never "no tasks"', async () => {
    const ok = row(1);
    const mk = (data) => ({ status_code: 0, message: 'success', data });
    const broken = {
        'data missing': { status_code: 0, message: 'success' },
        'data is a list': mk([]),
        'pagination missing': mk({ downloadTaskDtOs: [] }),
        'totalNum missing': mk({ downloadTaskDtOs: [], pagination: {} }),
        'totalNum malformed': mk({ downloadTaskDtOs: [], pagination: { totalNum: 'many' } }),
        'totalNum negative': mk({ downloadTaskDtOs: [], pagination: { totalNum: '-1' } }),
        'list missing with a positive total': mk({ pagination: { totalNum: '3' } }),
        'list null with a positive total': mk({ downloadTaskDtOs: null, pagination: { totalNum: '3' } }),
        'list is an object': mk({ downloadTaskDtOs: {}, pagination: { totalNum: '0' } }),
        'list is a string': mk({ downloadTaskDtOs: 'none', pagination: { totalNum: '0' } }),
        'more rows than the total': mk({ downloadTaskDtOs: [ok, row(2)], pagination: { totalNum: '1' } }),
        'an empty list although the total says tasks exist (the first page has no row and a positive count)': mk({ downloadTaskDtOs: [], pagination: { totalNum: '3' } }),
        'row is null': mk({ downloadTaskDtOs: [null], pagination: { totalNum: '1' } }),
        'row without downloadId': mk({ downloadTaskDtOs: [{ ...ok, downloadId: undefined }], pagination: { totalNum: '1' } }),
        'downloadId is an empty text': mk({ downloadTaskDtOs: [{ ...ok, downloadId: '' }], pagination: { totalNum: '1' } }),
        'downloadId is not digits': mk({ downloadTaskDtOs: [{ ...ok, downloadId: 'task-1' }], pagination: { totalNum: '1' } }),
        'downloadId is an object': mk({ downloadTaskDtOs: [{ ...ok, downloadId: {} }], pagination: { totalNum: '1' } }),
        'downloadStatus missing': mk({ downloadTaskDtOs: [{ ...ok, downloadStatus: undefined }], pagination: { totalNum: '1' } }),
        'downloadStatus is text': mk({ downloadTaskDtOs: [{ ...ok, downloadStatus: 'done' }], pagination: { totalNum: '1' } }),
        'downloadStatus is a float': mk({ downloadTaskDtOs: [{ ...ok, downloadStatus: 2.5 }], pagination: { totalNum: '1' } }),
        'createTime missing': mk({ downloadTaskDtOs: [{ ...ok, createTime: undefined }], pagination: { totalNum: '1' } }),
        'createTime is a date text': mk({ downloadTaskDtOs: [{ ...ok, createTime: '2026-09-23' }], pagination: { totalNum: '1' } }),
        'createTime is negative': mk({ downloadTaskDtOs: [{ ...ok, createTime: -5 }], pagination: { totalNum: '1' } }),
        'createTime is in milliseconds (not Unix seconds)': mk({ downloadTaskDtOs: [{ ...ok, createTime: 1790000000000 }], pagination: { totalNum: '1' } }),
        'createTime is 15 digits (beyond any date)': mk({ downloadTaskDtOs: [{ ...ok, createTime: '999999999999999' }], pagination: { totalNum: '1' } }),
        'createTime is 0 (no time)': mk({ downloadTaskDtOs: [{ ...ok, createTime: 0 }], pagination: { totalNum: '1' } }),
        'createTime is a small count, not a time': mk({ downloadTaskDtOs: [{ ...ok, createTime: 1 }], pagination: { totalNum: '1' } }),
        'file name is a number': mk({ downloadTaskDtOs: [{ ...ok, downloadFileName: 5 }], pagination: { totalNum: '1' } }),
        'url is a number': mk({ downloadTaskDtOs: [{ ...ok, downloadUrl: 5 }], pagination: { totalNum: '1' } }),
        'tags is an object': mk({ downloadTaskDtOs: [{ ...ok, downloadTags: {} }], pagination: { totalNum: '1' } }),
        'a tag is not an id': mk({ downloadTaskDtOs: [{ ...ok, downloadTags: ['__proto__'] }], pagination: { totalNum: '1' } }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await list([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', `${label}: nothing was printed`);
        assert.equal(fake.sent.length, 1, label);
        assertClosed(fake, label);
    }
    // an id sent as a JSON number above 2^53 has lost digits already: refused with its own code, never attributed
    const big = fakeTransport(() => `{"status_code":0,"message":"ok","data":{"downloadTaskDtOs":[{"downloadId":7400000000000000011,"downloadStatus":2,"createTime":1790000000}],"pagination":{"totalNum":"1"}}}`);
    const r = await list([], big);
    assert.equal(r.code, 1);
    assert.match(r.err, /ID_PRECISION_LOST/);
    assertClosed(big);
    // the same rule through the projection function: a safe number id is read as text
    assert.equal(downloadRow({ downloadId: 42, downloadStatus: 1, createTime: 1790000000 }, 'x').downloadId, '42');
});

test('report-downloads: paging — several pages, the count ends the read, --limit and --max-pages end it incomplete, a page that repeats a first row is refused', async () => {
    const all = Array.from({ length: 25 }, (_, i) => row(i + 10));
    const fake = fakeTransport((req) => {
        const p = Number(queryOf(req).page);
        return page(all.slice((p - 1) * 10, p * 10), all.length);
    });
    const r = await list([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().returned, r.json().total, r.json().complete, r.json().pages], [25, 25, true, 3]);
    assert.deepEqual(fake.sent.map((x) => queryOf(x).page), ['1', '2', '3']);
    assertClosed(fake);
    const limited = fakeTransport((req) => { const p = Number(queryOf(req).page); return page(all.slice((p - 1) * 10, p * 10), all.length); });
    const r2 = await list(['--limit', '12'], limited);
    assert.deepEqual([r2.json().returned, r2.json().complete, limited.sent.length], [12, false, 2]);
    const capped = fakeTransport((req) => { const p = Number(queryOf(req).page); return page(all.slice((p - 1) * 10, p * 10), all.length); });
    const r3 = await list(['--max-pages', '1'], capped);
    assert.deepEqual([r3.json().returned, r3.json().complete, r3.json().pages], [10, false, 1]);
    const repeating = fakeTransport(() => page(all.slice(0, 10), 25));
    const r4 = await list([], repeating);
    assert.equal(r4.code, 1);
    assert.match(r4.err, /same first row/);
    assertClosed(repeating);
    // a short page does not end the read while the count says more exists; an empty page before the count is an incomplete read
    const short = fakeTransport((req) => (queryOf(req).page === '1' ? page(all.slice(0, 4), 25) : page([], 25)));
    const r5 = await list([], short);
    assert.equal(r5.code, 0, r5.err);
    assert.deepEqual([r5.json().returned, r5.json().complete], [4, false]);
    // a duplicated id inside one read is reported and makes it incomplete
    const dup = fakeTransport((req) => (queryOf(req).page === '1' ? page([row(1), row(2)], 3) : page([row(2)], 3)));
    const r6 = await list(['--page-size', '2'], dup);
    assert.equal(r6.code, 0, r6.err);
    assert.deepEqual([r6.json().complete, r6.json().duplicateIds], [false, [ID(2)]]);
});

test('report-downloads: a platform error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 and stops at once', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限查看下载任务' }));
    const r1 = await list([], refused);
    assert.equal(r1.code, 1);
    assert.match(r1.err, /PLATFORM_ERROR.*40003.*无权限查看下载任务/);
    assertClosed(refused);
    const login = fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal((await list([], login)).code, 77);
    assertClosed(login);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    const r3 = await list([], wall);
    assert.equal(r3.code, 76);
    assert.equal(wall.sent.length, 1);
    assertClosed(wall);
});

test('report-downloads: usage errors come before any transport is made — dates outside the picker, a bad tag / status / order / page size / account, an unknown option', async () => {
    for (const argv of [
        ['--start', '2026-08-31'], ['--start', '2026-09-01', '--end', '2026-08-31'], ['--end', '2026-10-01'], ['--end', '2026-08-15'], ['--start', '2026-09-30', '--end', '2026-09-24'],
        ['--start', '2026-13-01'], ['--start', 'yesterday'], ['--tag', 'constructor'], ['--tag', '12x'], ['--status', '0'], ['--status', '5'], ['--status', 'done'], ['--status', '1,2'],
        ['--order', 'up'], ['--page-size', '0'], ['--page-size', '51'], ['--limit', '0'], ['--aavid', 'x1'], ['--bogus'],
    ]) {
        const fake = fakeTransport(() => page([]));
        assertRefusedEarly(await list(argv, fake), fake, argv.join(' '));
    }
    // the edges of the picker are accepted: today − 29 and today
    assert.deepEqual(listWindow({ start: '2026-09-01', end: '2026-09-30' }, NOW), { start: '2026-09-01', end: '2026-09-30', startTime: '2026-09-01 00:00:00', endTime: '2026-09-30 23:59:59' });
    assert.throws(() => listWindow({ start: '2026-08-31' }, NOW), /before 2026-09-01/);
});

test('report-downloads: --raw keeps the platform\'s rows untouched (link included) and still checks the answer', async () => {
    const rows = [row(1, { extraField: { kept: true } }), row(2)];
    const r = await list(['--raw'], fakeTransport(() => page(rows)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, rows);
    const bad = await list(['--raw'], fakeTransport(() => page([{ downloadId: ID(1), downloadStatus: 'x', createTime: 1 }])));
    assert.equal(bad.code, 1);
});

test('report-downloads: a first page with no rows although the platform counts some is SCHEMA_MISMATCH — never "empty: true" beside a positive total; a LATER empty page stays an honest incomplete read', async () => {
    for (const data of [{ downloadTaskDtOs: [], pagination: { totalNum: '3' } }, { downloadTaskDtOs: [], pagination: { totalNum: 3 } }]) {
        const fake = fakeTransport(() => ({ status_code: 0, message: 'success', data }));
        const r = await list([], fake);
        assert.equal(r.code, 1, r.out);
        assert.match(r.err, /SCHEMA_MISMATCH.*"downloadTaskDtOs" is an empty list although totalNum is 3/);
        assert.equal(r.out, '', 'nothing was printed: no result with empty: true');
        assertClosed(fake);
    }
    // the page checker itself: page 1 is refused, a later page is not (the listing may have shifted while it was read)
    const answer = page([], 25);
    assert.throws(() => downloadPage(answer, 'x'), /SCHEMA_MISMATCH.*empty list although totalNum is 25/);
    assert.throws(() => downloadPage(answer, 'x', { page: 1 }), /SCHEMA_MISMATCH/);
    assert.deepEqual(downloadPage(answer, 'x', { page: 2 }), { rows: [], total: 25 });
    assert.deepEqual(downloadPage(page([], 0), 'x'), { rows: [], total: 0 }, 'a count of 0 is the legitimate empty form');
});

test('report-downloads: createTime is Unix SECONDS — the page multiplies it by 1000; a time in milliseconds, a value beyond any date or a count that is no time is SCHEMA_MISMATCH, never a garbage date (and never a RangeError)', async () => {
    assert.equal(CREATE_TIME_MIN, 1_000_000_000);
    assert.equal(CREATE_TIME_MAX, 4_102_444_800);
    assert.equal(downloadRow({ downloadId: ID(1), downloadStatus: 2, createTime: CREATE_TIME_MIN }, 'x').createdAt, '2001-09-09 09:46:40');
    assert.equal(downloadRow({ downloadId: ID(1), downloadStatus: 2, createTime: String(CREATE_TIME_MAX) }, 'x').createdAt, '2100-01-01 08:00:00');
    for (const createTime of [1790000000000, '1790000000000', '999999999999999', 999999999999999, CREATE_TIME_MAX + 1, CREATE_TIME_MIN - 1, 0, 1, '0']) {
        assert.throws(() => downloadRow({ downloadId: ID(1), downloadStatus: 2, createTime }, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /"createTime" is .*Unix time in seconds/.test(e.message), String(createTime));
    }
    // a Unix time of a day in 2026 gives that Beijing day
    assert.equal(dayOf(1790000000), '2026-09-21');
    const ms = fakeTransport(() => page([row(1, { createTime: 1790100000000 })]));
    const r = await list([], ms);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*"createTime" is 1790100000000.*not a Unix time in seconds/);
    assert.doesNotMatch(r.err, /RangeError|Invalid time value/);
    assertClosed(ms);
});

test('report-downloads and report-download-status: --raw keeps EVERY field the platform sent, the signed link included — the help and the note say so (the link is off by default only in the projection)', async () => {
    const rows = [row(1), row(2)];
    const r = await list(['--raw'], fakeTransport(() => page(rows)));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /files\.example\.invalid\/x1/, '--raw prints the link (as every other field)');
    assert.match(r.json().note, /--raw keeps the signed download link of every task/);
    assert.doesNotMatch((await list([], fakeTransport(() => page(rows)))).json().note, /--raw keeps/, 'without --raw the note is about --show-url only');
    assert.match(reportDownloads.help, /--show-url[^\n]*\n?[^\n]*--raw/s, 'the --show-url line is next to a statement about --raw');
    assert.match(reportDownloads.help, /--raw also keeps the link/);
    const st = await status(['--id', ID(11), '--raw'], fakeTransport(() => link({ downloadStatus: 2, downloadUrl: 'https://files.example.invalid/ready', downloadMode: 1 })));
    assert.equal(st.code, 0, st.err);
    assert.match(st.out, /files\.example\.invalid\/ready/);
    assert.match(st.json().note, /--raw keeps the signed download link/);
    assert.doesNotMatch((await status(['--id', ID(11)], fakeTransport(() => link({ downloadStatus: 2, downloadUrl: 'https://files.example.invalid/ready' })))).json().note, /--raw keeps/);
    assert.match(reportDownloadStatus.help, /--raw also keeps the link/);
});

test('report-downloads over HTTP: the same request through fetch; a 200 with an empty body is SCHEMA_MISMATCH with exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => page([row(1)]));
    const r = await httpRun(['qianchuan', 'report-downloads', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS, now: () => NOW } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(url.pathname, LIST);
    assert.deepEqual(Object.fromEntries(url.searchParams), {
        page: '1', pageSize: '10', sortField: 'createTime', sortType: '2', startTime: '2026-09-24 00:00:00', endTime: '2026-09-30 23:59:59', aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion,
    });
    assert.equal(r.json().rows[0].downloadId, ID(1));
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'report-downloads', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: () => NOW } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

// ---------------------------------------------------------------------------------------------------------------------
// report-download-tags

const dictionary = (obj) => ({ status_code: 0, message: 'success', data: JSON.stringify(obj) });
const tags = (argv, fake) => run('report-download-tags', argv, fake);

test('report-download-tags: GET the dictionary; the answer\'s data is a JSON TEXT keyed by the tag value; each entry has a label', async () => {
    const fake = fakeTransport(() => dictionary({ [TAG_TASK_CENTER]: { label: '任务中心下载' }, [TAG_MATERIAL]: { label: '素材分析', extra: 1 } }));
    const r = await tags([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(pathOf(fake.sent[0]), TAGS);
    assert.deepEqual(queryOf(fake.sent[0]), { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion });
    assert.deepEqual(r.json().scenes, [{ tag: TAG_TASK_CENTER, label: '任务中心下载' }, { tag: TAG_MATERIAL, label: '素材分析' }]);
    assert.deepEqual([r.json().total, r.json().empty], [2, false]);
    assertClosed(fake);
    const rawRun = await tags(['--raw'], fakeTransport(() => dictionary({ [TAG_MATERIAL]: { label: '素材分析', extra: 1 } })));
    assert.deepEqual(rawRun.json().scenes, [{ tag: TAG_MATERIAL, label: '素材分析', extra: 1 }]);
    const none = await tags([], fakeTransport(() => dictionary({})));
    assert.deepEqual([none.code, none.json().scenes, none.json().empty], [0, [], true]);
});

test('report-download-tags: contract violations are SCHEMA_MISMATCH — data not text, not JSON, not an object; a key that is no tag value; an entry without a text label', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is an object (the page would fail to parse it)': { status_code: 0, message: 'ok', data: { [TAG_MATERIAL]: { label: 'x' } } },
        'data is not JSON': { status_code: 0, message: 'ok', data: 'not json' },
        'data is a JSON list': dictionary([]),
        'data is JSON null': { status_code: 0, message: 'ok', data: 'null' },
        'a key is not a tag value': dictionary({ scene: { label: 'x' } }),
        'entry without label': dictionary({ [TAG_MATERIAL]: {} }),
        'label is a number': dictionary({ [TAG_MATERIAL]: { label: 5 } }),
        'entry is a string': dictionary({ [TAG_MATERIAL]: 'x' }),
        'entry is null': dictionary({ [TAG_MATERIAL]: null }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await tags([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assertClosed(fake, label);
    }
    // a "__proto__" key of the JSON text is an own key like any other, and not a tag value
    const proto = fakeTransport(() => ({ status_code: 0, message: 'ok', data: '{"__proto__":{"label":"x"}}' }));
    assert.equal((await tags([], proto)).code, 1);
    assert.throws(() => tagDictionary({ data: '{"7":{"label":"a"},"constructor":{"label":"b"}}' }, 'x'), /not a tag value/);
    for (const argv of [['--aavid', 'x1'], ['--bogus']]) {
        const fake = fakeTransport(() => dictionary({}));
        assertRefusedEarly(await tags(argv, fake), fake, argv.join(' '));
    }
});

test('report-download-tags: a platform error, a login answer and a wall behave as for every read; over HTTP an empty 200 is one request and SCHEMA_MISMATCH', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r1 = await tags([], refused);
    assert.match(r1.err, /40003.*无权限/);
    assert.equal((await tags([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    assert.equal((await tags([], fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] })))).code, 76);
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await httpRun(['qianchuan', 'report-download-tags', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.equal(empty.calls.length, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// report-download-status

const link = (data) => ({ status_code: 0, message: 'success', data });
const status = (argv, fake) => run('report-download-status', argv, fake);

test('report-download-status: the button\'s poll — GET get_download_url?download_id by default, POST report/get_download_url { downloadId } with --form plan', async () => {
    const fake = fakeTransport(() => link({ downloadStatus: 2, downloadUrl: 'https://files.example.invalid/ready', downloadMode: 1 }));
    const r = await status(['--id', ID(11)], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(pathOf(fake.sent[0]), URL_GET);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams], [['download_id', ID(11)], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.equal(fake.sent[0].body, null);
    const res = r.json();
    assert.deepEqual([res.downloadId, res.form, res.status, res.mode, res.ready, res.hasUrl], [ID(11), 'report', { code: 2, name: 'SUCCESS' }, { code: 1, name: 'OffLine' }, true, true]);
    assert.equal(res.url, undefined);
    assert.doesNotMatch(r.out, /files\.example\.invalid/);
    assert.equal((await status(['--id', ID(11), '--show-url'], fakeTransport(() => link({ downloadStatus: 2, downloadUrl: 'https://files.example.invalid/ready' })))).json().url, 'https://files.example.invalid/ready');
    assertClosed(fake);
    const plan = fakeTransport(() => link({ downloadStatus: 1 }));
    const r2 = await status(['--id', ID(12), '--form', 'plan'], plan);
    assert.equal(r2.code, 0, r2.err);
    assert.equal(plan.sent[0].method, 'POST');
    assert.equal(pathOf(plan.sent[0]), URL_POST);
    assert.deepEqual(queryOf(plan.sent[0]), { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion });
    assert.deepEqual(JSON.parse(plan.sent[0].body), { downloadId: ID(12) });
    assert.deepEqual([r2.json().status, r2.json().mode, r2.json().ready, r2.json().hasUrl], [{ code: 1, name: 'PENDING' }, null, false, false]);
});

test('report-download-status: the button\'s enumerations (PENDING 1, SUCCESS 2, FAILED 3, EXPIRED 4; Line 0, OffLine 1); a code outside them has no name; ready needs SUCCESS and a link', async () => {
    const codes = [[1, 'PENDING'], [2, 'SUCCESS'], [3, 'FAILED'], [4, 'EXPIRED'], [8, null]];
    for (const [code, name] of codes) {
        const r = await status(['--id', ID(5)], fakeTransport(() => link({ downloadStatus: code, downloadUrl: 'https://files.example.invalid/u', downloadMode: 0 })));
        assert.deepEqual([r.json().status.code, r.json().status.name, r.json().mode.name, r.json().ready], [code, name, 'Line', code === 2], String(code));
    }
    const noLink = await status(['--id', ID(5)], fakeTransport(() => link({ downloadStatus: 2 })));
    assert.deepEqual([noLink.json().ready, noLink.json().hasUrl], [false, false], 'SUCCESS without a link is not ready');
    // an answer with none of the three fields says nothing (the page keeps polling): it is reported as not informative, never as a state
    const nothing = await status(['--id', ID(5)], fakeTransport(() => link({})));
    assert.deepEqual([nothing.json().status, nothing.json().mode, nothing.json().ready, nothing.json().informative], [null, null, false, false]);
    assert.equal(noLink.json().informative, true);
    const oddMode = await status(['--id', ID(5)], fakeTransport(() => link({ downloadStatus: 1, downloadMode: 5 })));
    assert.deepEqual(oddMode.json().mode, { code: 5, name: null });
});

test('report-download-status: contract violations are SCHEMA_MISMATCH; --raw keeps the whole data and still checks it; errors pass through', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is a list': { status_code: 0, message: 'ok', data: [] },
        'data is null': { status_code: 0, message: 'ok', data: null },
        'status is text': link({ downloadStatus: 'done' }),
        'status is a float': link({ downloadStatus: 1.5 }),
        'mode is text': link({ downloadStatus: 1, downloadMode: 'offline' }),
        'url is a number': link({ downloadStatus: 2, downloadUrl: 5 }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await status(['--id', ID(5)], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assertClosed(fake, label);
    }
    const data = { downloadStatus: 2, downloadUrl: 'https://files.example.invalid/r', downloadMode: 0, extraField: 1 };
    const rawRun = await status(['--id', ID(5), '--raw'], fakeTransport(() => link(data)));
    assert.deepEqual(rawRun.json().data, data);
    assert.equal((await status(['--id', ID(5), '--raw'], fakeTransport(() => link({ downloadStatus: 'x' })))).code, 1);
    const refused = fakeTransport(() => ({ status_code: 40004, message: '下载任务不存在' }));
    assert.match((await status(['--id', ID(5)], refused)).err, /40004.*下载任务不存在/);
    assert.equal((await status(['--id', ID(5)], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    assert.equal((await status(['--id', ID(5)], fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] })))).code, 76);
});

test('report-download-status: usage errors before any transport — no id, a bad id, two ids, an unknown --form (constructor included), a bad --aavid', async () => {
    for (const argv of [[], ['--id', ''], ['--id', 'abc'], ['--id', '007'], ['--id', `${ID(1)},${ID(2)}`], ['--id', ID(1), '--form', 'constructor'], ['--id', ID(1), '--form', 'Report'], ['--id', ID(1), '--aavid', 'x1']]) {
        const fake = fakeTransport(() => link({ downloadStatus: 1 }));
        assertRefusedEarly(await status(argv, fake), fake, argv.join(' '));
    }
});

test('report-download-status over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH with exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => link({ downloadStatus: 1 }));
    const r = await httpRun(['qianchuan', 'report-download-status', '--id', ID(3), '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(new URL(ok.calls[0].url).pathname, URL_GET);
    assert.equal(new URL(ok.calls[0].url).searchParams.get('download_id'), ID(3));
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'report-download-status', '--id', ID(3), '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1, 'never retried');
    // the POST form: over HTTP a POST is preceded by the anti-forgery token request (a HEAD, not a business request); the POST itself is sent once
    const post = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r3 = await httpRun(['qianchuan', 'report-download-status', '--id', ID(3), '--form', 'plan', '--transport', 'http', '--session-file', file], { fetch: post, extra: { commands: COMMANDS } });
    assert.equal(r3.code, 1);
    assert.equal(post.calls.filter((c) => c.method === 'POST').length <= 1, true, 'the POST is never retried');
});
