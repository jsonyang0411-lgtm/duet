import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as preAuditTasks from '../src/commands/qianchuan/pre-audit-tasks.mjs';
import {
    DEFAULT_DAYS_BACK, MATERIAL_TYPES, OLDEST_DAY, PAGE_SIZES, PATHS, READ_FIELDS, SECTIONS, STATUSES, STATUS_WORDS, quotaOf, taskRow, tasksBody, tasksPage, windowOf,
} from '../src/commands/qianchuan/pre-audit-tasks.mjs';
import { CONTEXT, NOW, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan pre-audit-tasks` (QC-10 / QC-11), grade B: the tools app's 素材预审 page — POST audit/get_pre_audit_task_list { Filter { SearchKeyword, Statuses,
// MaterialTypeList, CreateTimeRange }, PageParams, aavid } → data { preAuditTasks, pagination { totalNum } }, and GET audit/get_pre_audit_task_quota → data { used, quota },
// as the page's code reads them. No answer has been captured: every answer below is made up in that shape (ids, names and numbers are fake). The clock is the shared test
// clock, 2026-09-30 12:00 Beijing time: the page's default window is 2026-08-31 … 2026-09-30 and its picker reaches 2026-04-04.

const COMMANDS = { qianchuan: { 'pre-audit-tasks': preAuditTasks } };
const run = (argv, fake, { now = NOW } = {}) => runWith(['qianchuan', 'pre-audit-tasks', ...argv], fake, COMMANDS, { now });
// 2026-09-29 10:00:00 Beijing time
const T1 = 1790647200;
const task = (over = {}) => ({
    taskId: '7300000000000000001', taskName: '测试预审任务', status: 0, predictWaitingSeconds: 3600, statusDesc: '测试状态说明',
    materialCount: 6, materialCountMap: { 3: 2, 13: 3, 16: 1 }, createTime: T1, ...over,
});
const tasksAnswer = (rows, total = rows.length) => ({ status_code: 0, message: 'success', data: { preAuditTasks: rows, pagination: { totalNum: total, page: 1 } } });
const quotaAnswer = (data = { used: 12, quota: 50 }) => ({ status_code: 0, message: 'success', data });
const platform = ({ rows = [task()], quota = { used: 12, quota: 50 }, total } = {}) => (req) => {
    if (pathOf(req) === PATHS.tasks) {
        const { Page, PageSize } = JSON.parse(req.body).PageParams;
        return tasksAnswer(rows.slice((Page - 1) * PageSize, Page * PageSize), total ?? rows.length);
    }
    if (pathOf(req) === PATHS.quota) return quotaAnswer(quota);
    return { status_code: 999, message: 'unexpected' };
};

test('the requests are the page\'s: the list POST with the account in the query and LAST in the body and the page\'s empty filters and default window; the quota GET with the account only', async () => {
    const fake = fakeTransport(platform());
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => `${q.method} ${pathOf(q)}`), [`POST ${PATHS.tasks}`, `GET ${PATHS.quota}`]);
    assert.deepEqual(PATHS, { tasks: '/ad/api/tool/v1/audit/get_pre_audit_task_list', quota: '/ad/api/tool/v1/audit/get_pre_audit_task_quota' });
    const [list, quota] = fake.sent;
    assert.deepEqual([...new URL(list.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.deepEqual(list.headers, [['Content-Type', 'application/json']]);
    assert.equal(list.body,
        `{"Filter":{"SearchKeyword":"","Statuses":[],"MaterialTypeList":[],"CreateTimeRange":{"StartTime":"2026-08-31 00:00:00","EndTime":"2026-09-30 23:59:59"}},"PageParams":{"Page":1,"PageSize":10},"aavid":"${CONTEXT.aavid}"}`);
    assert.deepEqual([...new URL(quota.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.equal(quota.body, null);
    const j = r.json();
    assert.deepEqual(j.sections, ['tasks', 'quota']);
    assert.deepEqual(j.filters, { search: null, statuses: [], types: [], window: { start: '2026-08-31', end: '2026-09-30', timeZone: 'Beijing (the page uses the browser\'s clock)' } });
    assertClosed(fake);
    assert.deepEqual([SECTIONS, PAGE_SIZES, STATUSES, MATERIAL_TYPES, OLDEST_DAY, DEFAULT_DAYS_BACK], [['tasks', 'quota'], [10, 20, 50, 100], { auditing: 0, done: 1 }, { video: 3, image: 13, atlas: 16 }, 179, 30]);
});

test('the filters go where the page puts them: the search text, the statuses and kinds in the page\'s order, the window; --page-size takes the page\'s sizes', async () => {
    const fake = fakeTransport(platform());
    const r = await run(['--only', 'tasks', '--search', '测试任务', '--status', 'done,auditing', '--type', 'atlas,video', '--start', '2026-09-01', '--end', '2026-09-20', '--page-size', '20'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual(JSON.parse(fake.sent[0].body), {
        Filter: { SearchKeyword: '测试任务', Statuses: [0, 1], MaterialTypeList: [3, 16], CreateTimeRange: { StartTime: '2026-09-01 00:00:00', EndTime: '2026-09-20 23:59:59' } },
        PageParams: { Page: 1, PageSize: 20 }, aavid: CONTEXT.aavid,
    });
    assert.deepEqual(r.json().filters, { search: '测试任务', statuses: ['PreAuditing', 'PreAuditSuccess'], types: ['video', 'atlas'], window: { start: '2026-09-01', end: '2026-09-20', timeZone: 'Beijing (the page uses the browser\'s clock)' } });
    const one = fakeTransport(platform());
    await run(['--only', 'tasks', '--status', 'done', '--type', 'image'], one);
    assert.deepEqual([JSON.parse(one.sent[0].body).Filter.Statuses, JSON.parse(one.sent[0].body).Filter.MaterialTypeList], [[1], [13]]);
    // a list may be written with spaces around its items, and the same choice twice is sent once, in the page's order
    const spaced = fakeTransport(platform());
    await run(['--only', 'tasks', '--status', ' done , auditing ', '--type', ' atlas, video ,atlas'], spaced);
    assert.deepEqual([JSON.parse(spaced.sent[0].body).Filter.Statuses, JSON.parse(spaced.sent[0].body).Filter.MaterialTypeList], [[0, 1], [3, 16]]);
    assert.deepEqual(tasksBody({ window: { startTime: 'a', endTime: 'b' }, page: 2, pageSize: 50 }), {
        Filter: { SearchKeyword: '', Statuses: [], MaterialTypeList: [], CreateTimeRange: { StartTime: 'a', EndTime: 'b' } }, PageParams: { Page: 2, PageSize: 50 },
    });
});

test('the window: --start defaults to 30 days before --end; the picker\'s reach (today − 179 … today, Beijing days) and start ≤ end are usage errors otherwise', () => {
    assert.deepEqual(windowOf({}, NOW), { start: '2026-08-31', end: '2026-09-30', startTime: '2026-08-31 00:00:00', endTime: '2026-09-30 23:59:59' });
    assert.deepEqual([windowOf({ end: '2026-09-10' }, NOW).start, windowOf({ start: '2026-04-04' }, NOW).start], ['2026-08-11', '2026-04-04']);
    assert.equal(windowOf({}, Date.parse('2026-09-30T16:30:00Z')).end, '2026-10-01', 'just after midnight in Beijing it is the next day');
    // the edges are inside: the oldest day the picker reaches, a one-day window, today itself
    assert.deepEqual(windowOf({ start: '2026-04-04', end: '2026-04-04' }, NOW), { start: '2026-04-04', end: '2026-04-04', startTime: '2026-04-04 00:00:00', endTime: '2026-04-04 23:59:59' });
    assert.deepEqual(windowOf({ start: '2026-09-30', end: '2026-09-30' }, NOW), { start: '2026-09-30', end: '2026-09-30', startTime: '2026-09-30 00:00:00', endTime: '2026-09-30 23:59:59' });
    for (const [opts, pattern] of [
        [{ end: '2026-10-01' }, /after today/], [{ start: '2026-04-03' }, /before 2026-04-04/], [{ end: '2026-04-03', start: '2026-04-04' }, /--end 2026-04-03 is before/],
        [{ end: '2026-04-20' }, /the default: 30 days before --end/], [{ start: '2026-09-21', end: '2026-09-20' }, /after --end/], [{ start: '2026-9-1' }, /must be a date/],
    ]) {
        assert.throws(() => windowOf(opts, NOW), (e) => e.code === 'USAGE' && pattern.test(e.message), JSON.stringify(opts));
    }
});

test('a task is projected as the cells read it: the name, the status with the page\'s words and the waiting estimate, the materials by kind, Beijing time; unread keys named', async () => {
    const r = await run(['--only', 'tasks'], fakeTransport(platform({ rows: [task({ extraKey: 1 })] })));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual([j.total, j.returned, j.complete, j.pages], [1, 1, true, 1]);
    assert.deepEqual(j.tasks[0], {
        taskId: '7300000000000000001', name: '测试预审任务', status: { code: 0, name: 'PreAuditing', words: '预审中' }, waitSeconds: 3600, statusDesc: '测试状态说明',
        materials: { total: 6, video: 2, image: 3, atlas: 1, otherKinds: [] }, createdAt: '2026-09-29 10:00:00', createTime: String(T1), otherFields: ['extraKey'],
    });
    assert.match(j.rowShape, /unverified/);
    assert.equal(j.evidence.grade, 'B');
    const rawRun = await run(['--only', 'tasks', '--raw'], fakeTransport(platform({ rows: [task()] })));
    assert.deepEqual(rawRun.json().tasks, [task()], '--raw keeps the task as sent');
});

test('statuses, a bare task, digits for counts, an unknown kind and a numeric id: what the cells would read, nothing invented', () => {
    assert.deepEqual(STATUS_WORDS, { 0: '预审中', 1: '预审完成' });
    assert.deepEqual(taskRow(task({ status: 1 }), 'x', 0).status, { code: 1, name: 'PreAuditSuccess', words: '预审完成' });
    assert.deepEqual(taskRow(task({ status: 9 }), 'x', 0).status, { code: 9, name: null, words: null });
    const bare = taskRow({ taskId: 73 }, 'x', 0);
    assert.deepEqual(bare, {
        taskId: '73', name: null, status: { code: null, name: null, words: null }, waitSeconds: null, statusDesc: null,
        materials: { total: null, video: null, image: null, atlas: null, otherKinds: null }, createdAt: null, createTime: null, otherFields: [],
    });
    const digits = taskRow(task({ materialCount: '4', materialCountMap: { 3: '4', 99: 1 }, predictWaitingSeconds: '120' }), 'x', 0);
    assert.deepEqual([digits.materials, digits.waitSeconds], [{ total: 4, video: 4, image: null, atlas: null, otherKinds: ['99'] }, '120']);
    assert.equal(taskRow(task({ createTime: 0 }), 'x', 0).createdAt, null, '0 is no time');
    // a task that is no object is refused by name before any field is looked at
    for (const row of [null, 'x', 5, []]) assert.throws(() => taskRow(row, 'x', 3), /SCHEMA_MISMATCH.*task 3 of "preAuditTasks" is .*, not an object/, JSON.stringify(row));
    assert.deepEqual(READ_FIELDS, ['taskId', 'taskName', 'status', 'predictWaitingSeconds', 'statusDesc', 'materialCount', 'materialCountMap', 'createTime']);
});

test('no tasks: an empty list with a count of 0 and an absent list beside a count of 0 are none; a list without a pagination block reads the count as unknown', async () => {
    const empty = (await run(['--only', 'tasks'], fakeTransport(() => tasksAnswer([], 0)))).json();
    assert.deepEqual([empty.total, empty.returned, empty.complete, empty.tasks, empty.rowShape], [0, 0, true, [], undefined]);
    const absent = await run(['--only', 'tasks'], fakeTransport(() => ({ status_code: 0, message: 'ok', data: { pagination: { totalNum: '0' } } })));
    assert.equal(absent.code, 0, absent.err);
    assert.deepEqual([absent.json().total, absent.json().returned, absent.json().complete], [0, 0, true]);
    assert.deepEqual(tasksPage({ data: { preAuditTasks: [task()] } }, 'x').total, null);
});

test('paging: Page from 1 to the platform\'s count; --limit and --max-pages end it incomplete; a task seen twice makes it incomplete; a repeated first row is refused', async () => {
    const all = Array.from({ length: 23 }, (_, i) => task({ taskId: String(7300000000000000100n + BigInt(i)) }));
    const fake = fakeTransport(platform({ rows: all }));
    const r = await run(['--only', 'tasks'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [23, 23, true, 3]);
    assert.deepEqual(fake.sent.map((q) => JSON.parse(q.body).PageParams.Page), [1, 2, 3]);
    assert.deepEqual((await run(['--only', 'tasks', '--limit', '5'], fakeTransport(platform({ rows: all })))).json().complete, false);
    assert.equal((await run(['--only', 'tasks', '--max-pages', '2'], fakeTransport(platform({ rows: all })))).json().complete, false);
    const shifted = [...all.slice(0, 10), all[9], ...all.slice(10, 22)];
    const twice = (await run(['--only', 'tasks'], fakeTransport(platform({ rows: shifted, total: 23 })))).json();
    assert.deepEqual([twice.complete, twice.duplicateIds], [false, [all[9].taskId]]);
    const repeating = await run(['--only', 'tasks'], fakeTransport(() => tasksAnswer(all.slice(0, 10), 23)));
    assert.equal(repeating.code, 1);
    assert.match(repeating.err, /same first row/);
    // a LATER page that comes back empty beside a positive count ends the list as an incomplete read (only the first page may not be empty)
    const cut = fakeTransport((req) => (JSON.parse(req.body).PageParams.Page === 1 ? tasksAnswer(all.slice(0, 10), 23) : tasksAnswer([], 23)));
    const short = await run(['--only', 'tasks'], cut);
    assert.equal(short.code, 0, short.err);
    assert.deepEqual([short.json().total, short.json().returned, short.json().complete, short.json().pages], [23, 10, false, 2]);
    assert.equal(tasksPage(tasksAnswer([], 23), 'x', { page: 2 }).rows.length, 0);
    assert.throws(() => tasksPage(tasksAnswer([], 23), 'x', { page: 1 }), /SCHEMA_MISMATCH.*empty list although the count is 23/);
    assert.throws(() => tasksPage(tasksAnswer([], 23), 'x'), /SCHEMA_MISMATCH.*empty list although the count is 23/, 'a page not named is the first');
});

test('the quota: used and quota as counts (digits too), what is left and whether it is full as the page reads it; a missing field is null with a note', async () => {
    const r = await run(['--only', 'quota'], fakeTransport(platform()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().quota, { used: 12, quota: 50, left: 38, full: false, unit: 'materials a day (the page: 每日预审素材额度 used/quota条)' });
    assert.equal(r.json().tasks, undefined);
    assert.deepEqual(quotaOf(quotaAnswer({ used: '50', quota: '50' }), 'x'), { used: 50, quota: 50, left: 0, full: true });
    assert.deepEqual(quotaOf(quotaAnswer({ used: 60, quota: 50 }), 'x'), { used: 60, quota: 50, left: 0, full: true });
    assert.deepEqual(quotaOf(quotaAnswer({ used: 3, quota: 0 }), 'x'), { used: 3, quota: 0, left: 0, full: false }, 'a quota of 0 is never full: the page\'s own test');
    assert.deepEqual(quotaOf(quotaAnswer({ used: 1, quota: 1 }), 'x'), { used: 1, quota: 1, left: 0, full: true }, 'the smallest quota is full when used');
    assert.deepEqual(quotaOf(quotaAnswer({ used: 0, quota: 1 }), 'x'), { used: 0, quota: 1, left: 1, full: false });
    assert.deepEqual(quotaOf(quotaAnswer({ quota: 5 }), 'x'), { used: null, quota: 5, left: null, full: null }, 'a quota without its used count: unknown, not full');
    assert.deepEqual([r.json().evidence.grade, r.json().evidence.seenOnTheWire], ['B', false], 'no answer of these requests was ever seen');
    const missing = await run(['--only', 'quota'], fakeTransport(() => quotaAnswer({ used: 1 })));
    assert.deepEqual([missing.json().quota.quota, missing.json().quota.left, missing.json().quota.full], [null, null, null]);
    assert.match(missing.json().quota.note, /page would show 0/);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no tasks" — with or without --raw', async () => {
    const list = (rows, total) => tasksAnswer(rows, total);
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data a list': { status_code: 0, message: 'ok', data: [] },
        'list an object': { status_code: 0, message: 'ok', data: { preAuditTasks: {}, pagination: { totalNum: 1 } } },
        'list missing beside a count': { status_code: 0, message: 'ok', data: { pagination: { totalNum: 2 } } },
        'list and count missing': { status_code: 0, message: 'ok', data: {} },
        'pagination text': { status_code: 0, message: 'ok', data: { preAuditTasks: [], pagination: 'x' } },
        'count a fraction': list([], 1.5),
        'first page empty beside a count': list([], 4),
        'more tasks than the count': list([task(), task({ taskId: '7300000000000000002' })], 1),
        'task text': list(['x']),
        'task without taskId': list([task({ taskId: undefined })]),
        'taskId above 2^53': list([task({ taskId: 2 ** 60 })]),
        'name a number': list([task({ taskName: 5 })]),
        'status text': list([task({ status: '0' })]),
        'wait not a number': list([task({ predictWaitingSeconds: 'soon' })]),
        'status words a list': list([task({ statusDesc: [] })]),
        'material count negative': list([task({ materialCount: -1 })]),
        'material map a list': list([task({ materialCountMap: [] })]),
        'a kind count a fraction': list([task({ materialCountMap: { 3: 0.5 } })]),
        'created in milliseconds': list([task({ createTime: T1 * 1000 })]),
        'created a date text': list([task({ createTime: '2026-09-29' })]),
    };
    for (const [label, body] of Object.entries(broken)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run(['--only', 'tasks', ...extra], fake);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, label);
            assert.equal(r.out, '', label);
            assertClosed(fake, label);
        }
    }
    for (const [label, body] of Object.entries({
        'quota data missing': { status_code: 0, message: 'ok' },
        'used negative': quotaAnswer({ used: -1, quota: 5 }),
        'quota words': quotaAnswer({ used: 1, quota: 'lots' }),
        'quota a boolean': quotaAnswer({ used: 1, quota: true }),
    })) {
        const fake = fakeTransport(() => body);
        const r = await run(['--only', 'quota'], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assertClosed(fake, label);
    }
});

test('a refusal is the platform\'s own error; login 77; a wall 76 stops the run at its request; usage errors come before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r = await run([], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40003.*无权限/);
    assert.equal(refused.sent.length, 1);
    assertClosed(refused);
    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 1, 'the quota is not asked after a wall');
    assertClosed(wall);
    for (const argv of [
        ['--status', 'paused'], ['--status', ''], ['--type', 'audio'], ['--type', ','], ['--start', '2026-04-01'], ['--end', '2026-10-02'], ['--start', 'yesterday'],
        ['--start', '2026-09-21', '--end', '2026-09-20'], ['--only', 'permission'], ['--page-size', '15'], ['--limit', '-1'], ['--aavid', 'x1'], ['--id', '1'], ['--bogus'],
    ]) {
        const fake = fakeTransport(platform());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
    // the usage error of a choice names what was given (each unknown one, cut to 20 characters) and the page's choices in the page's order
    const said = async (argv) => (await run(argv, fakeTransport(platform()))).err;
    assert.match(await said(['--status', 'paused']), /--status: unknown "paused"; the choices are: auditing, done/);
    assert.match(await said(['--type', 'audio,video,pdf']), /--type: unknown "audio", "pdf"; the choices are: video, image, atlas/);
    const long = await said(['--status', 'x'.repeat(30)]);
    assert.match(long, new RegExp(`--status: unknown "${'x'.repeat(20)}"; the choices are`), 'a long unknown choice is cut to 20 characters');
    assert.doesNotMatch(long, new RegExp('x'.repeat(21)));
    assert.match(await said(['--status', '']), /--status needs at least one of: auditing, done/);
    assert.match(await said(['--type', ',']), /--type needs at least one of: video, image, atlas/);
});

test('over HTTP the same requests go through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch((c) => (new URL(c.url).pathname === PATHS.tasks ? tasksAnswer([]) : quotaAnswer()));
    const r = await httpRun(['qianchuan', 'pre-audit-tasks', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    const mine = ok.calls.filter((c) => [PATHS.tasks, PATHS.quota].includes(new URL(c.url).pathname));
    assert.deepEqual(mine.map((c) => c.method), ['POST', 'GET']);
    assert.equal(JSON.parse(mine[0].body).aavid, CONTEXT.aavid);
    const empty = fakeFetch((c) => (new URL(c.url).pathname === PATHS.tasks ? new Response('', { status: 200, headers: { 'content-type': 'application/json' } }) : {}));
    const r2 = await httpRun(['qianchuan', 'pre-audit-tasks', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.filter((c) => new URL(c.url).pathname === PATHS.tasks).length, 1);
});

test('--help says which page it is, the filters and the window rules, the evidence grade, what is not offered and that the HTTP form is unsampled', async () => {
    const r = await runWith(['qianchuan', 'pre-audit-tasks', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan pre-audit-tasks — /);
    assert.match(r.out, /素材预审/);
    assert.match(r.out, /today − 179/);
    assert.match(r.out, /EVIDENCE GRADE B/);
    assert.match(r.out, /writes this tool does not offer/);
    assert.match(r.out, /HTTP form has not been sampled/);
});
