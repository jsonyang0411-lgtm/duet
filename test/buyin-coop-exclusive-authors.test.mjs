import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as exclusiveAuthors from '../src/commands/buyin/exclusive-authors.mjs';
import { statusWord } from '../src/commands/buyin/coop-exclusive-common.mjs';
import { answered, balanced, creatorId, run } from './buyin-coop-harness.mjs';
import { AUTHOR_PATH, author, authorFake } from './buyin-coop-exclusive-fake.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// The read of the creators bound to the shop's exclusive plans (exclusive-authors): the request is the creator tab's search form's (grade B: read from the page's code, never captured), the
// answer is the shape the table component reads ({ data: [rows], total }). The fake platform answers ONLY that shape; every id, name and number is made up.

const read = (argv, p) => run('exclusive-authors', exclusiveAuthors, argv, p);
// Four creators that tell their fields apart: two channels the page names (1128) and two it does not, both statuses, distinct ids and names.
const creators = () => [
    author(1), author(2, { status: 2 }), author(3, { app_id: 13, status: 2 }), author(4, { app_id: 1112, status: 1, user_name: '测试达人四' }),
];
const fake = (over = {}) => authorFake({ authors: creators(), ...over });
const sendBack = (mutate, rows = [author(1), author(2, { status: 2 })]) => (payload, url) => {
    if (url.pathname !== AUTHOR_PATH) return undefined;
    const a = { st: 0, code: 0, msg: 'success', data: structuredClone(rows), total: rows.length };
    mutate(a);
    return answered(payload, a);
};

test('the fixture tells its fields apart: distinct ids and names, both statuses, a channel the page names and two it does not', () => {
    const rows = creators();
    for (const key of ['user_id', 'user_name']) assert.equal(new Set(rows.map((r) => r[key])).size, rows.length, key);
    assert.deepEqual([...new Set(rows.map((r) => r.status))].sort(), [1, 2]);
    assert.deepEqual([...new Set(rows.map((r) => r.app_id))].sort((a, b) => a - b), [13, 1112, 1128]);
});

test('the page\'s own request: page 1, pageSize 20 and the channel select\'s initial value 0 — nothing else; the rows are reduced to ids and states, the name is not shown', async () => {
    const p = fake();
    const r = await read([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [`GET ${AUTHOR_PATH}`]);
    assert.deepEqual(Object.entries(p.reads[0]), [['page', '1'], ['pageSize', '20'], ['app_id', '0']]);
    const res = r.json();
    assert.deepEqual(res.rows, [
        { userId: creatorId(1), appId: 1128, appName: '抖音', status: 1, state: 'promotable' },
        { userId: creatorId(2), appId: 1128, appName: '抖音', status: 2, state: 'not-promotable' },
        { userId: creatorId(3), appId: 13, appName: null, status: 2, state: 'not-promotable' },
        { userId: creatorId(4), appId: 1112, appName: null, status: 1, state: 'promotable' },
    ]);
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [4, 4, true, 1]);
    assert.deepEqual(res.filters, { app_id: '0' });
    assert.doesNotMatch(r.out, /测试达人/, 'a creator\'s display name is not in the default rows');
    assert.ok(balanced(r));
});

test('--names adds the creator\'s name; --raw returns the rows exactly as sent (name included); the two are not combined', async () => {
    const p = fake();
    const named = await read(['--names'], p);
    assert.deepEqual(named.json().rows.map((x) => x.userName), ['测试达人1', '测试达人2', '测试达人3', '测试达人四']);
    const raw = await read(['--raw'], fake());
    assert.deepEqual(raw.json().rows, creators());
    const both = await read(['--raw', '--names'], fake());
    assert.equal(both.code, 2);
    assert.equal(both.made, 0);
    assert.ok(balanced(named) && balanced(raw));
});

test('the filters go out as the search form sends them — in its order (user_id, app_id, status), an empty one dropped — and the result says which were asked', async () => {
    const all = await read(['--user-id', creatorId(2), '--app-id', '1128', '--status', 'not-promotable'], fake({ filters: true }));
    assert.equal(all.code, 0, all.err);
    const p = fake({ filters: true });
    const r = await read(['--user-id', creatorId(2), '--app-id', '1128', '--status', 'not-promotable'], p);
    assert.deepEqual(Object.entries(p.reads[0]), [['page', '1'], ['pageSize', '20'], ['user_id', creatorId(2)], ['app_id', '1128'], ['status', '2']]);
    assert.deepEqual(r.json().filters, { app_id: '1128', user_id: creatorId(2), status: '2' });
    assert.deepEqual(r.json().rows.map((x) => x.userId), [creatorId(2)]);
    const promotable = fake({ filters: true });
    const s = await read(['--status', 'promotable'], promotable);
    assert.deepEqual(Object.entries(promotable.reads[0]), [['page', '1'], ['pageSize', '20'], ['app_id', '0'], ['status', '1']]);
    assert.deepEqual(s.json().rows.map((x) => x.userId), [creatorId(1), creatorId(4)]);
    assert.ok(balanced(all) && balanced(r) && balanced(s));
});

test('an empty answer (data [], total 0) is an empty result that still passed the shape check — complete, nothing returned', async () => {
    const r = await read([], fake({ authors: [] }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
    assert.ok(balanced(r));
});

test('an answer that changed shape is SCHEMA_MISMATCH, never an empty list and never rows', async () => {
    const two = [author(1), author(2, { status: 2 })];
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['data null', (a) => { a.data = null; }], ['data an object', (a) => { a.data = { rows: two }; }], ['data a text', (a) => { a.data = 'none'; }],
        ['total missing', (a) => { delete a.total; }], ['total null', (a) => { a.total = null; }], ['total a word', (a) => { a.total = 'many'; }], ['total negative', (a) => { a.total = -1; }],
        ['total fractional', (a) => { a.total = 1.5; }], ['total below the rows', (a) => { a.total = 1; }],
        ['a row null', (a) => { a.data[1] = null; }], ['a row empty', (a) => { a.data[1] = {}; }], ['a row a text', (a) => { a.data[1] = 'x'; }],
        ['user_id missing', (a) => { delete a.data[0].user_id; }], ['user_id empty', (a) => { a.data[0].user_id = ''; }], ['user_id an object', (a) => { a.data[0].user_id = { id: 1 }; }],
        ['user_id above 2^53', (a) => { a.data[0].user_id = 9007199254740993; }], ['user_id not digits', (a) => { a.data[0].user_id = 'constructor'; }],
        ['app_id missing', (a) => { delete a.data[0].app_id; }], ['app_id a word', (a) => { a.data[0].app_id = 'dy'; }], ['app_id null', (a) => { a.data[0].app_id = null; }], ['app_id a flag', (a) => { a.data[0].app_id = true; }],
        ['status missing', (a) => { delete a.data[0].status; }], ['status a word', (a) => { a.data[0].status = 'on'; }], ['status null', (a) => { a.data[0].status = null; }],
        ['user_name a number', (a) => { a.data[0].user_name = 7; }], ['the same creator twice on the page', (a) => { a.data[1] = { ...a.data[0], user_name: 'other' }; }],
        ['the page shorter than its place in the total (a capped page size)', (a) => { a.total = 45; }], ['the page longer than a page', (a) => { a.data = Array.from({ length: 21 }, (_, i) => author(i + 1)); a.total = 21; }],
    ];
    for (const [label, mutate] of broken) {
        const p = fake({ override: sendBack(mutate, two) });
        const r = await read([], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', `${label}: nothing is printed for an answer that cannot be trusted`);
        assert.ok(balanced(r), label);
    }
});

test('the platform\'s own error passes through with its code and words; a login answer is 77; a wall is 76; every transport is closed', async () => {
    const refuse = await read([], fake({ override: (payload, url) => (url.pathname === AUTHOR_PATH ? answered(payload, { st: 2001, code: 2001, msg: '无权限访问专属计划', data: null }) : undefined) }));
    assert.equal(refuse.code, 1);
    assert.match(refuse.err, /2001/);
    assert.match(refuse.err, /无权限访问专属计划/);
    const login = await read([], fake({ override: (payload, url) => (url.pathname === AUTHOR_PATH ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined) }));
    assert.equal(login.code, 77);
    const wall = await read([], fake({ override: (payload, url) => (url.pathname === AUTHOR_PATH ? answered(payload, {}, { status: 429 }) : undefined) }));
    assert.equal(wall.code, 76);
    for (const r of [refuse, login, wall]) assert.ok(balanced(r));
});

test('paging: 45 creators are three requests of twenty (20, 20, 5) and complete; --limit and --max-pages end the read and say it is not complete', async () => {
    const many = Array.from({ length: 45 }, (_, i) => author(i + 1, { status: (i % 2) + 1 }));
    const p = authorFake({ authors: many });
    const all = await read([], p);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(p.reads.map((q) => q.page), ['1', '2', '3']);
    assert.deepEqual([all.json().returned, all.json().total, all.json().complete, all.json().pages], [45, 45, true, 3]);
    assert.equal(new Set(all.json().rows.map((x) => x.userId)).size, 45);
    const limited = authorFake({ authors: many });
    const l = await read(['--limit', '25'], limited);
    assert.deepEqual(limited.reads.map((q) => q.page), ['1', '2']);
    assert.deepEqual([l.json().returned, l.json().complete], [25, false]);
    const capped = authorFake({ authors: many });
    const c = await read(['--max-pages', '1'], capped);
    assert.deepEqual([c.json().returned, c.json().complete, c.json().total], [20, false, 45]);
    for (const r of [all, l, c]) assert.ok(balanced(r));
});

test('paging: a platform that ignores the page number (the same first row again) is SCHEMA_MISMATCH; a creator that comes twice on different pages makes the read incomplete', async () => {
    const many = Array.from({ length: 45 }, (_, i) => author(i + 1));
    const ignoring = authorFake({ authors: many, override: (payload, url) => {
        if (url.pathname !== AUTHOR_PATH) return undefined;
        return answered(payload, { st: 0, code: 0, msg: 'success', data: structuredClone(many.slice(0, 20)), total: 45 });
    } });
    const a = await read([], ignoring);
    assert.equal(a.code, 1);
    assert.match(a.err, /SCHEMA_MISMATCH/);
    assert.match(a.err, /same first row/);
    const shifted = authorFake({ authors: many, override: (payload, url) => {
        if (url.pathname !== AUTHOR_PATH) return undefined;
        const page = Number(url.searchParams.get('page'));
        const rows = many.slice((page - 1) * 20, page * 20);
        if (page === 2) rows[5] = many[2]; // a creator of page 1 shows up again on page 2, not as its first row
        return answered(payload, { st: 0, code: 0, msg: 'success', data: structuredClone(rows), total: 45 });
    } });
    const b = await read([], shifted);
    assert.equal(b.code, 0, b.err);
    assert.equal(b.json().complete, false);
    assert.deepEqual(b.json().duplicateIds, [`${creatorId(3)}/1128`]);
    assert.ok(balanced(a) && balanced(b));
});

test('usage errors come before any transport is made and nothing is sent, prototype keys included', async () => {
    const bad = [
        ['--user-id', 'abc'], ['--user-id', '0'], ['--user-id', '012'], ['--user-id', `${creatorId(1)},${creatorId(2)}`], ['--user-id', ''], ['--user-id', 'constructor'],
        ['--app-id', '5'], ['--app-id', '1128.0'], ['--app-id', ' 0'], ['--app-id', ''], ['--app-id', 'constructor'], ['--app-id', '__proto__'],
        ['--status', 'x'], ['--status', ''], ['--status', 'constructor'], ['--status', '__proto__'], ['--status', 'toString'], ['--status', '1'], ['--status', 'PROMOTABLE'],
        ['--limit', '0'], ['--limit', 'x'], ['--limit', '-1'], ['--max-pages', '0'], ['--max-pages', 'x'], ['--page-size', '10'], ['--raw', '--names'], ['--transport', 'nope'], ['--bogus'],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await read(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

test('a status code the table does not name keeps its code, and a prototype key is never a name', () => {
    assert.equal(statusWord(1), 'promotable');
    assert.equal(statusWord(2), 'not-promotable');
    assert.equal(statusWord(7), 'status-7');
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.equal(statusWord(key), `status-${key}`);
});

test('over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const ok = fakeFetch(() => ({ st: 0, code: 0, msg: 'success', data: [author(1), author(2, { status: 2 })], total: 2 }));
    const r = await httpRun(['buyin', 'exclusive-authors', '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: ok, extra: { commands: { buyin: { 'exclusive-authors': exclusiveAuthors } } } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(url.pathname, AUTHOR_PATH);
    assert.deepEqual([...url.searchParams.entries()], [['page', '1'], ['pageSize', '20'], ['app_id', '0']]);
    assert.equal(r.json().rows.length, 2);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['buyin', 'exclusive-authors', '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: empty, extra: { commands: { buyin: { 'exclusive-authors': exclusiveAuthors } } } });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH/);
    assert.equal(empty.calls.length, 1);
});

test('--help says what it reads, what the rows are, and what is not verified (the request was never captured)', () => {
    assert.match(exclusiveAuthors.help, /^dy buyin exclusive-authors — .*\(read only\)/);
    assert.match(exclusiveAuthors.help, /coop-exclusive-author-status/);
    assert.match(exclusiveAuthors.help, /EVERYTHING about the answer/);
    assert.match(exclusiveAuthors.help, /never captured/);
    assert.match(exclusiveAuthors.help, /--names/);
    assert.match(exclusiveAuthors.help, /--status/);
});
