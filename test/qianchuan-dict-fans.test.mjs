import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fans from '../src/commands/qianchuan/dict-fan-targets.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { AAVID, GFVERSION, lostConnection, pageFactory, raw, runCommand } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import { qcAuthOf } from './qianchuan-asset-helpers.mjs';

// `qianchuan dict-fan-targets` (QC-13, read only): the 达人粉丝 dictionaries of the audience editor. EVIDENCE GRADE B: the requests are read from the plan table's own front-end code
// (index~162 @6180, index~8 @13700-15300) and the answers are what that code's mappers read; nothing was captured. Answers here are built from those mappers, with made-up values, each
// field with its own value.

const NAME = 'dict-fan-targets';
const BASE = '/ad/api/creation/v1/aweme';
const P = { categories: `${BASE}/get-aweme-star-category`, accounts: `${BASE}/get-aweme-star-account-by-category`, search: `${BASE}/search-aweme-star-category-and-account`, details: `${BASE}/get-aweme-star-category-and-account-detail` };
const CSRF = 'FAKE-CSRF-COOKIE-VALUE';

async function go(argv, handler, { expectMade = 1 } = {}) {
    const factory = pageFactory(handler, { csrf: CSRF });
    const w = watch(factory);
    const r = await runCommand(argv, w.wrap(fans), NAME, factory);
    assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory };
}
const dead = () => { throw new Error('must not send'); };
const ok = (data) => ({ status_code: 0, message: 'ok', data });

// what the page's mappers read: a category node (value, coverNumStr, fansNumStr, children), an author (labelId, categoryName, coverNumStr, totalFansNum, totalFansNumStr, awemeId, authorName)
const node = (n, over = {}) => ({ value: `测试分类${n}`, coverNumStr: `${n}.1万`, fansNumStr: `${n}.2万`, ...over });
const author = (n, over = {}) => ({
    labelId: `${7000 + n}`, categoryName: `测试分类${n}`, coverNumStr: `${n}.3万`, totalFansNum: 1000 * n + 7, totalFansNumStr: `${n}.4万`, awemeId: `${8000 + n}`, authorName: `测试达人${n}`, ...over,
});
const tree = [node(1, { children: [node(11), node(12, { children: [node(121)] })] }), node(2)];

test('the fixture tells its fields apart (every field of a node and of an author has its own value)', () => {
    const n = node(3);
    assert.equal(new Set(Object.values(n)).size, 3);
    const a = author(3);
    assert.equal(new Set(Object.values(a).map(String)).size, Object.values(a).length);
});

test('every view sends the page\'s own request: the path, the body keys in the caller\'s order, the codes of the front end\'s enums, the plan table\'s signed POST with the account in the query only', async () => {
    const cases = [
        [['--view', 'categories'], P.categories, '{"behaviors":[1],"timeScope":1}', () => ok({ categories: tree })],
        [['--view', 'accounts', '--category-id', '测试分类1'], P.accounts, '{"behaviors":[1],"categoryId":"测试分类1","timeScope":1}', () => ok({ authors: [author(1)] })],
        [['--view', 'search', '--keyword', '美妆'], P.search, '{"behaviors":[1],"keyword":"美妆","timeScope":1}', () => ok({ categories: tree, authors: [author(2)] })],
        [['--view', 'by-account', '--aweme-uid', '123456789'], P.search, '{"awemeUId":"123456789","behaviors":[1],"timeScope":1}', () => ok({ authors: [author(3)] })],
        [['--view', 'details', '--categories', 'c1,c2', '--accounts', 'a1'], P.details, '{"behaviors":[1],"timeScope":1,"categories":["c1","c2"],"accounts":["a1"]}', () => ok({ categories: { c1: { value: 'x', cover_num_str: '1', fans_num_str: '2' } }, authors: { a1: { author_name: 'y', label_id: '5' } } })],
        [['--view', 'details', '--accounts', 'a1'], P.details, '{"behaviors":[1],"timeScope":1,"accounts":["a1"]}', () => ok({ authors: { a1: { author_name: 'y' } } })],
        [['--view', 'details', '--categories', 'c1'], P.details, '{"behaviors":[1],"timeScope":1,"categories":["c1"]}', () => ok({ categories: { c1: { value: 'x' } } })],
    ];
    for (const [argv, path, body, handler] of cases) {
        const r = await go(argv, handler);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        assert.equal(r.factory.sent.length, 1);
        const s = r.factory.sent[0];
        assert.equal(s.method, 'POST', argv.join(' '));
        assert.equal(s.path, path);
        assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION });
        assert.equal(s.body, body, argv.join(' '));
        assert.deepEqual(s.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
        const h = Object.fromEntries(s.headers);
        assert.equal(h['qc-auth'], qcAuthOf({ key: h['qc-key'], date: h['qc-date'], method: 'POST', path, data: s.body }));
        assert.equal(r.json().request.body && JSON.stringify(r.json().request.body), body);
        assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${CSRF}`));
    }
});

test('behaviours and the time scope use the front end\'s codes: every name its own code, 15 / 30 / 60 days are 1 / 2 / 3, several names keep the order given', async () => {
    const names = ['FOLLOWED_USER', 'COMMENTED_USER', 'LIKED_USER', 'SHARED_USER', 'LIVE_WATCH', 'LIVE_EFFECTIVE_WATCH', 'LIVE_COMMENT', 'LIVE_EXCEPTIONAL', 'LIVE_GOODS_CLICK', 'LIVE_GOODS_ORDER', 'GOODS_CARTS_CLICK', 'GOODS_CARTS_ORDER'];
    assert.deepEqual(Object.keys(fans.BEHAVIORS), names);
    assert.deepEqual(Object.values(fans.BEHAVIORS), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const all = await go(['--view', 'categories', '--behaviors', names.join(',')], () => ok({ categories: [] }));
    assert.deepEqual(JSON.parse(all.factory.sent[0].body).behaviors, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const some = await go(['--view', 'categories', '--behaviors', 'GOODS_CARTS_ORDER, LIVE_WATCH', '--time-scope-days', '60'], () => ok({ categories: [] }));
    assert.deepEqual(JSON.parse(some.factory.sent[0].body), { behaviors: [12, 5], timeScope: 3 });
    assert.deepEqual(some.json().behaviors, [{ name: 'GOODS_CARTS_ORDER', code: 12 }, { name: 'LIVE_WATCH', code: 5 }]);
    for (const [days, code] of [['15', 1], ['30', 2], ['60', 3]]) {
        const r = await go(['--view', 'categories', '--time-scope-days', days], () => ok({ categories: [] }));
        assert.equal(JSON.parse(r.factory.sent[0].body).timeScope, code);
        assert.deepEqual([r.json().timeScopeDays, r.json().timeScope], [Number(days), code]);
    }
});

test('rows come back EXACTLY as the platform sent them — no field renamed or dropped — with the counts, and the result says the row shape is unverified', async () => {
    const r = await go(['--view', 'search', '--keyword', 'x'], () => ok({ categories: tree, authors: [author(1), author(2, { extraField: { nested: true } })] }));
    const res = r.json();
    assert.deepEqual(res.categories, tree);
    assert.deepEqual(res.authors[1], author(2, { extraField: { nested: true } }), 'a field nobody expected is kept');
    assert.deepEqual(res.counts, { categories: 2, authors: 2 });
    assert.equal(res.rowShape, 'unverified');
    assert.equal(res.view, 'search');
    const details = await go(['--view', 'details', '--categories', 'c1'], () => ok({ categories: { c1: { value: 'x', cover_num_str: '1' } }, authors: { a9: { author_name: 'z' } } }));
    assert.deepEqual(details.json().counts, { categories: 1, authors: 1 });
    assert.deepEqual(details.json().authors, { a9: { author_name: 'z' } });
    assert.deepEqual((await go(['--view', 'accounts', '--category-id', 'c', '--raw'], () => ok({ authors: [author(1)] }))).json().raw, ok({ authors: [author(1)] }));
});

test('a list the answer does not carry is null — not an empty list (the page reads it as none; this command does not know that); a real empty list is empty and carries no rowShape', async () => {
    const missing = await go(['--view', 'search', '--keyword', 'x'], () => ok({ categories: [] }));
    assert.equal(missing.json().authors, null);
    assert.deepEqual(missing.json().categories, []);
    assert.deepEqual(missing.json().counts, { categories: 0, authors: null });
    assert.equal(missing.json().rowShape, undefined);
    const none = await go(['--view', 'categories'], () => ok({}));
    assert.equal(none.json().categories, null);
    assert.deepEqual((await go(['--view', 'accounts', '--category-id', 'c'], () => ok({ authors: null }))).json().authors, null);
});

test('an answer that is not what the page\'s code reads is SCHEMA_MISMATCH (one request, nothing on stdout): a list that is not a list, a node without its label, an empty shape', async () => {
    const view = (v, extra = []) => ['--view', v, ...extra];
    const cases = [
        ['data missing', view('categories'), { status_code: 0, message: 'ok' }], ['data a list', view('categories'), ok([])],
        ['categories an object', view('categories'), ok({ categories: {} })], ['categories text', view('categories'), ok({ categories: 'x' })],
        ['node without value', view('categories'), ok({ categories: [{ coverNumStr: '1' }] })], ['node with an empty value', view('categories'), ok({ categories: [node(1, { value: '' })] })],
        ['node with a numeric value', view('categories'), ok({ categories: [node(1, { value: 7 })] })], ['node that is an empty object', view('categories'), ok({ categories: [{}] })],
        ['node that is null', view('categories'), ok({ categories: [null] })], ['node that is text', view('categories'), ok({ categories: ['x'] })],
        ['children an object', view('categories'), ok({ categories: [node(1, { children: {} })] })], ['a child without value', view('categories'), ok({ categories: [node(1, { children: [{}] })] })],
        ['a tree nine levels deep', view('categories'), ok({ categories: (function deep(n) { return n === 0 ? [node(0)] : [node(n, { children: deep(n - 1) })]; }(9)) })],
        ['authors an object', view('accounts', ['--category-id', 'c']), ok({ authors: {} })], ['authors null rows', view('accounts', ['--category-id', 'c']), ok({ authors: [null] })],
        ['authors empty row', view('accounts', ['--category-id', 'c']), ok({ authors: [{}] })], ['authors text row', view('accounts', ['--category-id', 'c']), ok({ authors: ['x'] })],
        ['search authors a map', view('search', ['--keyword', 'k']), ok({ categories: [], authors: {} })],
        ['details categories a list', view('details', ['--categories', 'c']), ok({ categories: [] })], ['details entry empty', view('details', ['--categories', 'c']), ok({ categories: { c: {} } })],
        ['details entry null', view('details', ['--categories', 'c']), ok({ categories: { c: null } })], ['details authors text', view('details', ['--accounts', 'a']), ok({ authors: 'x' })],
    ];
    for (const [name, argv, a] of cases) {
        const r = await go(argv, () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
    }
    const empty = await go(view('categories'), () => raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] }));
    assert.match(empty.err, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
});

test('a platform business error passes through with its words; login words are 77; a wall is 76; a lost connection is one failed request, never retried', async () => {
    const v = ['--view', 'categories'];
    const business = await go(v, () => ({ status_code: 2001, message: '参数错误' }));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 2001 — 参数错误/);
    assert.equal((await go(v, () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }))).code, 77);
    assert.equal((await go(v, () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }))).code, 76);
    const lost = await go(v, () => { throw lostConnection(); });
    assert.equal(lost.code, 1);
    assert.equal(lost.factory.sent.length, 1);
});

test('usage errors come before a transport exists — the account option first — and nothing is sent: the view, its own flags, the behaviour names, the time scope, the ids', async () => {
    const cases = [
        [['--aavid', 'abc'], '--aavid must be digits'], [['--aavid', 'abc', '--view', 'categories'], '--aavid must be digits'],
        [[], '--view is required'], [['--view', 'nope'], '--view must be one of'], [['--view', 'constructor'], '--view must be one of'], [['--view', '__proto__'], '--view must be one of'],
        [['--view', 'toString'], '--view must be one of'],
        [['--view', 'categories', '--behaviors', 'NOPE'], 'is not a behaviour the form knows'], [['--view', 'categories', '--behaviors', 'constructor'], 'is not a behaviour the form knows'],
        [['--view', 'categories', '--behaviors', '__proto__'], 'is not a behaviour the form knows'], [['--view', 'categories', '--behaviors', 'toString'], 'is not a behaviour the form knows'],
        [['--view', 'categories', '--behaviors', '1'], 'is not a behaviour the form knows'], [['--view', 'categories', '--behaviors', ''], '--behaviors needs at least one name'],
        [['--view', 'categories', '--behaviors', 'LIVE_WATCH,LIVE_WATCH'], 'names the same behaviour twice'],
        [['--view', 'categories', '--time-scope-days', '7'], '--time-scope-days must be 15, 30, 60'], [['--view', 'categories', '--time-scope-days', 'constructor'], '--time-scope-days must be 15, 30, 60'],
        [['--view', 'categories', '--time-scope-days', '015'], '--time-scope-days must be 15, 30, 60'],
        [['--view', 'accounts'], '--category-id is required for --view accounts'], [['--view', 'accounts', '--category-id', ' x '], '--category-id must be trimmed text'],
        [['--view', 'accounts', '--category-id', 'a,b'], 'no comma or control character'], [['--view', 'accounts', '--category-id', 'x'.repeat(101)], 'at most 100 characters'],
        [['--view', 'search'], '--keyword is required for --view search'], [['--view', 'search', '--keyword', ''], '--keyword must be trimmed text'],
        [['--view', 'by-account'], '--aweme-uid is required for --view by-account'], [['--view', 'by-account', '--aweme-uid', 'abc'], '--aweme-uid must be digits'],
        [['--view', 'details'], '--view details needs --categories and/or --accounts'], [['--view', 'details', '--categories', ' , '], '--categories needs at least one id'],
        [['--view', 'details', '--categories', 'a,a'], '--categories names the same id twice'], [['--view', 'details', '--accounts', Array.from({ length: 61 }, (_, i) => `a${i}`).join(',')], 'at most 60'],
        [['--view', 'categories', '--keyword', 'x'], '--keyword belongs to --view search'], [['--view', 'search', '--keyword', 'x', '--category-id', 'c'], '--category-id belongs to --view accounts'],
        [['--view', 'accounts', '--category-id', 'c', '--categories', 'c1'], '--categories belongs to --view details'], [['--view', 'categories', '--aweme-uid', '1'], '--aweme-uid belongs to --view by-account'],
        [['--view', 'categories', '--bogus'], 'unknown option'],
    ];
    for (const [argv, words] of cases) {
        const r = await go(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
    // exactly at the limits
    assert.equal((await go(['--view', 'details', '--accounts', Array.from({ length: 60 }, (_, i) => `a${i}`).join(',')], () => ok({}))).code, 0);
    assert.equal((await go(['--view', 'accounts', '--category-id', 'x'.repeat(100)], () => ok({}))).code, 0);
});

test('over HTTP: the same POST through fetch after the anti-forgery token step; an empty 200 is SCHEMA_MISMATCH after exactly ONE POST', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { [NAME]: fans } } };
    const seen = [];
    const bodies = [];
    const handler = (answer) => ({ url, init }) => {
        seen.push(`${init.method} ${url.pathname}`);
        if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
        bodies.push(init.body);
        return answer();
    };
    const good = await runHttp(['qianchuan', NAME, '--view', 'categories', '--transport', 'http', '--session-file', file], { fetch: fakeFetch(handler(() => ok({ categories: tree }))), extra });
    assert.equal(good.code, 0, good.err);
    assert.deepEqual(seen, ['HEAD /getSecsdkCsrfToken', `POST ${P.categories}`]);
    assert.deepEqual(bodies, ['{"behaviors":[1],"timeScope":1}']);
    seen.length = 0;
    const empty = await runHttp(['qianchuan', NAME, '--view', 'categories', '--transport', 'http', '--session-file', file], {
        fetch: fakeFetch(handler(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }))), extra,
    });
    assert.equal(empty.code, 1);
    assert.match(empty.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(seen.filter((x) => x.startsWith('POST')).length, 1);
    assert.equal(empty.out, '');
});
