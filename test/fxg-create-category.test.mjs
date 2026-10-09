import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as categoryDetail from '../src/commands/fxg/create-category-detail.mjs';
import * as categorySearch from '../src/commands/fxg/create-category-search.mjs';
import { categoryDetailRequest, categoryDetailRows } from '../src/commands/fxg/create-category-detail.mjs';
import { categoryIdText, categoryPath, categorySearchPage, categorySearchRequest, categorySearchRow } from '../src/commands/fxg/create-category-search.mjs';
import { SITES } from '../src/sites.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-create-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// fxg category-search and fxg category-detail: the category picker's keyword search and its label lookup by id (read only), run through the real dispatch (io.commands) over a
// stand-in platform behind the real PageTransport. The requests and the row fields are read from the page's code (grade B; the headers of the command files cite it) — no capture
// holds either answer, so the answers here are only the shapes the page's code reads. Every id and name is made up.

const COMMANDS = { fxg: { 'category-search': categorySearch, 'category-detail': categoryDetail } };
const site = SITES.fxg;
const SEARCH = '/product/tproduct/searchCategoryN';
const DETAIL = '/product/tproduct/getCategoryDetail';

// Every field of a row has its own value: the ids, the names and the codes differ from one another, from row to row and from level to level.
const ROW_A = { first_cid: 10, second_cid: 101, third_cid: 1013, fourth_cid: 47134, first_name: '测试一级甲', second_name: '测试二级乙', third_name: '测试三级丙', fourth_name: '测试四级丁', enable: 1, industry_status: 0 };
const ROW_B = { first_cid: 20, second_cid: 202, third_cid: 2023, fourth_cid: 0, first_name: '测试一级戊', second_name: '测试二级己', third_name: '测试三级庚', fourth_name: '', enable: 1, industry_status: 2 };
const ROW_C = { first_cid: 30, second_cid: 303, third_cid: 0, fourth_cid: 0, first_name: '测试一级辛', second_name: '测试二级壬', enable: 0, industry_status: 0 };
const search = (rows) => ({ code: 0, msg: 'ok', data: rows });
const detail = (rows) => ({ code: 0, msg: 'ok', data: rows });
const D_A = { first_cid: 10, second_cid: 101, third_cid: 1013, fourth_cid: 47134, first_cname: '测试一级甲', second_cname: '测试二级乙', third_cname: '测试三级丙', fourth_cname: '测试四级丁' };
const D_B = { first_cid: 20, second_cid: 202, third_cid: 2023, fourth_cid: 0, first_cname: '测试一级戊', second_cname: '测试二级己', third_cname: '测试三级庚', fourth_cname: '' };

test('the fixture tells its fields apart: every id and every name of the rows differs', () => {
    const values = [ROW_A, ROW_B, ROW_C].flatMap((r) => [r.first_cid, r.second_cid, r.third_cid, r.fourth_cid].filter(Boolean));
    assert.equal(new Set(values).size, values.length);
    const names = [ROW_A, ROW_B, ROW_C].flatMap((r) => [r.first_name, r.second_name, r.third_name, r.fourth_name].filter(Boolean));
    assert.equal(new Set(names).size, names.length);
});

/** A platform answering every request with `answer(url)` (a body or a pageRequest result) and recording what it was asked. */
function platform(answer) {
    const p = makePlatform(({ url }) => {
        const out = answer(url);
        return out.sent === undefined && out.text === undefined && out.status === undefined ? answered(url.href, out) : out;
    });
    return p;
}
const go = async (command, argv, p) => {
    const r = await runCli(['fxg', command, ...argv], p, COMMANDS);
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return r;
};

// ---------------------------------------------------------------------------------------------------------------------------------
// category-search

test('search: the request is the page\'s — GET searchCategoryN with the keyword under `key`, then appid and _bid; a read, no body', async () => {
    const p = platform(() => search([ROW_A]));
    const r = await go('category-search', ['--key', '测试'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    const sent = p.requests[0];
    assert.equal(sent.method, 'GET');
    assert.equal(sent.url, `https://fxg.jinritemai.com${SEARCH}?key=%E6%B5%8B%E8%AF%95&appid=1&_bid=ffa_goods`);
    assert.equal(sent.body, null);
    assert.equal(categorySearchRequest(site, 'a b&c=d').url, `https://fxg.jinritemai.com${SEARCH}?key=a+b%26c%3Dd&appid=1&_bid=ffa_goods`, 'the keyword is data, not query syntax');
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(new URL(sent.url).searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read');
    assert.equal(r.json().transport.platformRequests, 1);
});

test('search: the projection — the path of ids, the names, the leaf, the codes, and whether the page would offer the row (enable truthy and industry_status other than 2)', async () => {
    const p = platform(() => search([ROW_A, ROW_B, ROW_C]));
    const r = await go('category-search', ['--key', '测试'], p);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.key, res.total, res.returned, res.complete, res.pages], ['fxg', 'category-search', '测试', null, 3, true, 1]);
    assert.deepEqual(res.rows, [
        { leafId: '47134', path: ['10', '101', '1013', '47134'], names: ['测试一级甲', '测试二级乙', '测试三级丙', '测试四级丁'], fullName: '测试一级甲/测试二级乙/测试三级丙/测试四级丁', enable: 1, industryStatus: 0, selectable: true },
        { leafId: '2023', path: ['20', '202', '2023'], names: ['测试一级戊', '测试二级己', '测试三级庚'], fullName: '测试一级戊/测试二级己/测试三级庚', enable: 1, industryStatus: 2, selectable: false },
        { leafId: '303', path: ['30', '303'], names: ['测试一级辛', '测试二级壬'], fullName: '测试一级辛/测试二级壬', enable: 0, industryStatus: 0, selectable: false },
    ]);
    // the keyword is trimmed; a missing enable is unknown, not "not offered"
    const bare = platform(() => search([{ first_cid: '77', first_name: '测试单级' }]));
    const b = await go('category-search', ['--key', '  测试  '], bare);
    assert.equal(bare.requests[0].url.includes('key=%E6%B5%8B%E8%AF%95&'), true);
    assert.deepEqual(b.json().rows, [{ leafId: '77', path: ['77'], names: ['测试单级'], fullName: '测试单级', enable: null, industryStatus: null, selectable: null }]);
});

test('search: a legitimate empty list is "no category matches" — the platform\'s answer, checked like any other', async () => {
    const p = platform(() => search([]));
    const r = await go('category-search', ['--key', '没有'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().returned, r.json().complete, r.json().rows], [0, true, []]);
});

test('search: an answer that is not what the page reads is SCHEMA_MISMATCH (exit 1, nothing on stdout) — never "no result"', async () => {
    const good = { ...ROW_A };
    const cases = {
        'no data': [{ code: 0 }, /"data" is missing, not a list/],
        'data is an object': [{ code: 0, data: {} }, /"data" is an object, not a list/],
        'data is null': [{ code: 0, data: null }, /"data" is null, not a list/],
        'a row that is null': [search([null]), /row 0 of "data" is null, not an object/],
        'a row that is a list': [search([[]]), /row 0 of "data" is a list, not an object/],
        'a row without a first id but with the levels below it': [search([{ ...good, first_cid: undefined }]), /row 0: "second_cid" is set below a level that has no id/],
        'a row with no ids at all': [search([{ first_name: '测试' }]), /row 0 carries no category id \(first_cid\)/],
        'a first id of 0': [search([{ ...good, first_cid: 0, second_cid: undefined, third_cid: undefined, fourth_cid: undefined }]), /carries no category id/],
        'an id that is not digits': [search([{ ...good, second_cid: 'x1' }]), /"second_cid" is string "x1", not a category id/],
        'an id with a leading zero': [search([{ ...good, second_cid: '0101' }]), /"second_cid" is string "0101", not a category id/],
        'an id above 2^53': [search([{ ...good, third_cid: 90071992547409931234 }]), /"third_cid" is number .* not a category id/],
        'a negative id': [search([{ ...good, third_cid: -5 }]), /"third_cid" is number -5, not a category id/],
        'a fractional id': [search([{ ...good, third_cid: 1.5 }]), /not a category id/],
        'an id that is a boolean': [search([{ ...good, fourth_cid: true }]), /"fourth_cid" is boolean true, not a category id/],
        'a level below a missing one': [search([{ ...good, second_cid: 0 }]), /"third_cid" is set below a level that has no id/],
        'a name that is a number': [search([{ ...good, first_name: 5 }]), /"first_name" is number 5, not text/],
        'a name that is a list': [search([{ ...good, third_name: [] }]), /"third_name" is a list, not text/],
        'no first-level name': [search([{ ...good, first_name: undefined }]), /has no name for its first level \(first_name\)/],
        'an empty first-level name': [search([{ ...good, first_name: '' }]), /has no name for its first level/],
        'enable that is text': [search([{ ...good, enable: 'yes' }]), /"enable" is string "yes", not a whole number/],
        'enable that is a boolean': [search([{ ...good, enable: true }]), /"enable" is boolean true, not a whole number/],
        'industry_status that is a list': [search([{ ...good, industry_status: [2] }]), /"industry_status" is a list, not a whole number/],
        'industry_status above 2^53': [search([{ ...good, industry_status: 90071992547409931234 }]), /"industry_status" is number .* not a whole number/],
        'the second row is the bad one': [search([good, { ...good, first_cid: 'x' }]), /row 1: "first_cid" is string "x"/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = platform(() => answer);
        const r = await go('category-search', ['--key', '测试'], p);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: nothing on stdout`);
        assert.equal(p.requests.length, 1, `${label}: one request, no retry`);
    }
    for (const [label, text, pattern] of [['an empty body', '', /the answer is not JSON \(HTTP 200, 0 bytes\); an empty body is not an answer/], ['not JSON', 'oops', /the answer is not JSON/]]) {
        const p = makePlatform(({ url }) => answered(url.href, null, { text }));
        const r = await go('category-search', ['--key', '测试'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
    }
});

test('search: the platform\'s own refusal passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — and nothing is retried', async () => {
    const refused = platform(() => ({ code: 50001, msg: '搜索太频繁' }));
    const a = await go('category-search', ['--key', '测试'], refused);
    assert.equal(a.code, 1);
    assert.match(a.err, /\[PLATFORM_ERROR\].*类目搜索 "测试": code 50001 — 搜索太频繁/, 'the page would show an empty result for this; the command reports it');
    assert.equal(a.out, '');
    assert.equal(refused.requests.length, 1);
    const login = platform(() => LOGIN_ANSWER);
    const b = await go('category-search', ['--key', '测试'], login);
    assert.equal(b.code, 77);
    assert.match(b.err, /SESSION_EXPIRED/);
    const wall = platform((url) => answered(url.href, {}, { status: 429 }));
    const c = await go('category-search', ['--key', '测试'], wall);
    assert.equal(c.code, 76);
    assert.match(c.err, /RISK_CONTROL/);
    assert.equal(wall.requests.length, 1);
    const lost = makePlatform(() => { throw new Error('the connection was lost'); });
    const d = await go('category-search', ['--key', '测试'], lost);
    assert.equal(d.code, 1);
    const server = platform((url) => answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 }));
    assert.equal((await go('category-search', ['--key', '测试'], server)).code, 1);
});

test('search: --limit stops after that many rows (complete: false), --raw hands on the platform\'s rows untouched, and a row seen twice is reported, not read twice', async () => {
    const rows = [ROW_A, ROW_B, ROW_C];
    const limited = await go('category-search', ['--key', '测试', '--limit', '2'], platform(() => search(rows)));
    assert.equal(limited.code, 0, limited.err);
    assert.deepEqual([limited.json().returned, limited.json().complete], [2, false]);
    assert.deepEqual(limited.json().rows.map((row) => row.leafId), ['47134', '2023']);
    const exact = await go('category-search', ['--key', '测试', '--limit', '3'], platform(() => search(rows)));
    assert.deepEqual([exact.json().returned, exact.json().complete], [3, true], 'a limit that covers every row still reads them all');
    const raw = await go('category-search', ['--key', '测试', '--raw'], platform(() => search(rows)));
    assert.deepEqual(raw.json().rows, rows);
    // --raw hands on rows as they are; the default projection is checked either way (an odd row is refused before anything is shown)
    const dup = await go('category-search', ['--key', '测试'], platform(() => search([ROW_A, ROW_B, { ...ROW_A }])));
    assert.equal(dup.code, 0, dup.err);
    assert.deepEqual(dup.json().duplicateIds, ['10,101,1013,47134']);
    assert.equal(dup.json().complete, false);
    assert.equal(dup.json().returned, 3);
});

test('search: usage errors come before anything is opened or sent — no keyword, a blank one, a long one, a repeated one, --limit, an unknown option', async () => {
    const cases = [
        [[], /--key is required/],
        [['--key', ''], /--key is required/],
        [['--key', '   '], /--key is required/],
        [['--key', 'x'.repeat(61)], /--key is longer than 60 characters/],
        [['--key', 'a', '--key', 'b'], /--key is given 2 times; give it once/],
        [['--key', 'a', '--limit', '0'], /--limit/],
        [['--key', 'a', '--limit', 'x'], /--limit/],
        [['--key', 'a', '--page-size', '5'], /unknown option --page-size/],
        [['--key', 'a', '--transport', 'ftp'], /--transport/],
    ];
    for (const [argv, pattern] of cases) {
        const p = platform(() => search([ROW_A]));
        const r = await runCli(['fxg', 'category-search', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `${argv.join(' ')}: no transport was made`);
    }
});

test('search: the row functions are strict on their own — ids as text, the page\'s own filter, the odd member names of a platform row are data', () => {
    assert.equal(categoryIdText(77001), '77001');
    assert.equal(categoryIdText('77001'), '77001');
    for (const bad of [0, '0', '', '007', -1, 1.5, '1.5', 2 ** 60, null, undefined, {}, [], true, '1'.repeat(17)]) assert.equal(categoryIdText(bad), null, String(bad));
    assert.deepEqual(categorySearchRow(ROW_C, 'w', 0), { leafId: '303', path: ['30', '303'], names: ['测试一级辛', '测试二级壬'], fullName: '测试一级辛/测试二级壬', enable: 0, industryStatus: 0, selectable: false });
    assert.equal(categorySearchRow({ ...ROW_A, enable: 2 }, 'w', 0).selectable, true, 'the page tests enable for truth, not for 1');
    assert.equal(categorySearchRow({ ...ROW_A, industry_status: 1 }, 'w', 0).selectable, true, 'only industry_status 2 hides a row');
    // names may be missing below the first level: the id is still on the path, its name is null, and the full name joins the names there are
    assert.deepEqual(categoryPath({ first_cid: 1, second_cid: 2, first_name: 'a' }, 'w', 0, 'name'), { leafId: '2', path: ['1', '2'], names: ['a', null], fullName: 'a' });
    // members with prototype names are data, not lookups
    assert.deepEqual(categoryPath(JSON.parse('{"__proto__":{"x":1},"constructor":5,"first_cid":1,"first_name":"a"}'), 'w', 0, 'name'), { leafId: '1', path: ['1'], names: ['a'], fullName: 'a' });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// category-detail

test('detail: the request is the page\'s — GET getCategoryDetail with the ids comma-joined in ONE parameter category_leaf_ids, then appid and _bid', async () => {
    const p = platform(() => detail([D_A, D_B]));
    const r = await go('category-detail', ['--leaf-id', '47134,2023'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    assert.equal(p.requests[0].method, 'GET');
    assert.equal(p.requests[0].url, `https://fxg.jinritemai.com${DETAIL}?category_leaf_ids=47134%2C2023&appid=1&_bid=ffa_goods`);
    assert.equal(p.requests[0].body, null);
    assert.equal(categoryDetailRequest(site, ['5']).url, `https://fxg.jinritemai.com${DETAIL}?category_leaf_ids=5&appid=1&_bid=ffa_goods`);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request']);
});

test('detail: the projection — the path, the names and the leaf of each requested category; requested ids without a row are notFound (not an error)', async () => {
    const p = platform(() => detail([D_A]));
    const r = await go('category-detail', ['--leaf-id', '47134,2023'], p);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.requested, res.found, res.notFound], ['fxg', 'category-detail', 2, 1, ['2023']]);
    assert.deepEqual(res.rows, [{ leafId: '47134', path: ['10', '101', '1013', '47134'], names: ['测试一级甲', '测试二级乙', '测试三级丙', '测试四级丁'], fullName: '测试一级甲/测试二级乙/测试三级丙/测试四级丁' }]);
    const both = await go('category-detail', ['--leaf-id', '47134,2023'], platform(() => detail([D_B, D_A])));
    assert.deepEqual(both.json().rows.map((row) => row.leafId), ['2023', '47134'], 'in the platform\'s order');
    assert.deepEqual(both.json().notFound, []);
    const none = await go('category-detail', ['--leaf-id', '99999'], platform(() => detail([])));
    assert.equal(none.code, 0, none.err);
    assert.deepEqual([none.json().found, none.json().notFound, none.json().rows], [0, ['99999'], []]);
    const raw = await go('category-detail', ['--leaf-id', '47134', '--raw'], platform(() => detail([D_A])));
    assert.deepEqual(raw.json().rows, [D_A]);
});

test('detail: an answer that is not what the page reads, or is not for this request, is SCHEMA_MISMATCH', async () => {
    const cases = {
        'no data': [{ code: 0 }, /"data" is missing, not a list/],
        'data is an object': [{ code: 0, data: { first_cid: 10 } }, /"data" is an object, not a list/],
        'a row that is null': [detail([null]), /row 0 of "data" is null, not an object/],
        'a row without an id': [detail([{ first_cname: 'a' }]), /carries no category id/],
        'an id that is not digits': [detail([{ ...D_A, second_cid: 'x' }]), /"second_cid" is string "x", not a category id/],
        'a name that is a number': [detail([{ ...D_A, second_cname: 7 }]), /"second_cname" is number 7, not text/],
        'no first-level name': [detail([{ ...D_A, first_cname: undefined }]), /has no name for its first level \(first_cname\)/],
        'a category that was not asked for': [detail([D_A, D_B]), /row 1 is the category 2023, which was not asked for/],
        'the same category twice': [detail([D_A, { ...D_A }]), /the category 47134 is in the answer twice/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = platform(() => answer);
        const r = await go('category-detail', ['--leaf-id', '47134'], p);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', label);
        assert.equal(p.requests.length, 1, label);
    }
    // the name fields are cname here, not name: a search-shaped row is not a detail row
    const wrongShape = platform(() => detail([ROW_A]));
    assert.match((await go('category-detail', ['--leaf-id', '47134'], wrongShape)).err, /has no name for its first level \(first_cname\)/);
});

test('detail: the platform\'s own refusal passes through (exit 1); a login answer is 77; a wall is 76 — nothing is retried', async () => {
    const refused = platform(() => ({ code: 50002, msg: '类目不存在' }));
    const a = await go('category-detail', ['--leaf-id', '47134'], refused);
    assert.equal(a.code, 1);
    assert.match(a.err, /\[PLATFORM_ERROR\].*类目详情 47134: code 50002 — 类目不存在/);
    assert.equal((await go('category-detail', ['--leaf-id', '47134'], platform(() => LOGIN_ANSWER))).code, 77);
    const wall = platform((url) => answered(url.href, {}, { status: 429 }));
    assert.equal((await go('category-detail', ['--leaf-id', '47134'], wall)).code, 76);
    assert.equal(wall.requests.length, 1);
});

test('detail: usage errors come before anything is opened or sent — no id, bad ids, duplicates, too many, a repeated option', async () => {
    const many = Array.from({ length: 21 }, (_, i) => String(1000 + i)).join(',');
    const cases = [
        [[], /--leaf-id needs at least one id/],
        [['--leaf-id', ''], /--leaf-id needs at least one id/],
        [['--leaf-id', 'abc'], /--leaf-id: "abc" is not an id/],
        [['--leaf-id', '007'], /"007" is not an id \(no leading zeros/],
        [['--leaf-id', '1,1'], /names the same id twice/],
        [['--leaf-id', many], /names 21 ids; this write takes at most 20 at a time/],
        [['--leaf-id', '1', '--leaf-id', '2'], /--leaf-id is given 2 times; give it once \(several ids go in one comma-separated list\)/],
        [['--leaf-id', '1', '--limit', '2'], /unknown option --limit/],
    ];
    for (const [argv, pattern] of cases) {
        const p = platform(() => detail([D_A]));
        const r = await runCli(['fxg', 'category-detail', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, argv.join(' '));
    }
    // 20 ids is the most
    const twenty = Array.from({ length: 20 }, (_, i) => String(1000 + i));
    const p = platform(() => detail([]));
    const ok = await go('category-detail', ['--leaf-id', twenty.join(',')], p);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(new URL(p.requests[0].url).searchParams.get('category_leaf_ids'), twenty.join(','));
});

test('detail: the row function checks the answer against what was asked, in a pure call as well', () => {
    const rows = categoryDetailRows(detail([D_B, D_A]), ['47134', '2023', '5'], 'w');
    assert.deepEqual(rows.rows.map((r) => r.leafId), ['2023', '47134']);
    assert.equal(rows.list.length, 2);
    assert.throws(() => categoryDetailRows(detail([D_A]), ['2023'], 'w'), /which was not asked for/);
    assert.throws(() => categoryDetailRows({ data: 'x' }, ['1'], 'w'), /"data" is a string, not a list/);
    assert.deepEqual(categorySearchPage(search([ROW_A]), 'w'), [ROW_A]);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// the two commands' help, and the HTTP form (an empty 200 is SCHEMA_MISMATCH with exactly one request sent)

test('the helps: first line as `dy` lists it, the platform request, the evidence grade and what is not verified', () => {
    for (const [mod, name, flags] of [[categorySearch, 'category-search', ['--key', '--limit', '--raw']], [categoryDetail, 'category-detail', ['--leaf-id', '--raw']]]) {
        assert.match(mod.help.split('\n')[0], new RegExp(`^dy fxg ${name} — .* \\(read only\\)$`));
        for (const flag of flags) assert.ok(mod.help.includes(flag), `${name} ${flag}`);
        assert.match(mod.help, /grade B/);
        assert.match(mod.help, /Not verified: the request and the answer on the wire/);
        assert.match(mod.help, /has never run against the platform/);
        for (const key of ['transport', 'expect-shop-id', 'no-open', 'out', 'raw']) assert.ok(key in mod.options, `${name} ${key}`);
    }
    assert.match(categorySearch.help, /GET \/product\/tproduct\/searchCategoryN\?key=<keyword>/);
    assert.match(categoryDetail.help, /GET \/product\/tproduct\/getCategoryDetail\?category_leaf_ids=/);
    assert.match(categorySearch.help, /selectable/);
    assert.match(categoryDetail.help, /notFound/);
});

const httpPlatform = (answer) => fakeFetch(({ url, init }) => {
    if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
    return answer({ url, init });
});

test('over HTTP the same GET goes through fetch and projects the same answer; a 200 with a 0-byte body is SCHEMA_MISMATCH, not "no result", and the read is sent exactly once', async () => {
    const fetch = httpPlatform(() => search([ROW_A]));
    const r = await httpRun(['fxg', 'category-search', '--key', '测试', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    const gets = fetch.calls.filter((c) => c.method === 'GET');
    assert.equal(gets.length, 1);
    assert.equal(gets[0].url, `https://fxg.jinritemai.com${SEARCH}?key=%E6%B5%8B%E8%AF%95&appid=1&_bid=ffa_goods`);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().rows[0].leafId, '47134');
    assert.doesNotMatch(r.out + r.err, /FAKE-TOKEN|FAKE-SESSION/);
    for (const [command, argv] of [['category-search', ['--key', '测试']], ['category-detail', ['--leaf-id', '47134']]]) {
        const empty = httpPlatform(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
        const e = await httpRun(['fxg', command, ...argv, '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch: empty, extra: { commands: COMMANDS } });
        assert.equal(e.code, 1, command);
        assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/, command);
        assert.equal(empty.calls.filter((c) => c.method === 'GET').length, 1, `${command}: one request, no retry`);
        assert.equal(e.out, '', command);
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round of tests, written from what an automated mutation check of the first round left alive.

test('search: a level with no id is any of absent, null, empty, 0 or "0"; a code with no value is null; a keyword of exactly sixty characters is fine; a list is never an id', async () => {
    for (const none of [undefined, null, '', 0, '0']) {
        const p = platform(() => search([{ first_cid: '5', second_cid: none, third_cid: none, first_name: '测试甲', enable: 1 }]));
        const r = await go('category-search', ['--key', '测试'], p);
        assert.equal(r.code, 0, `${JSON.stringify(none)}: ${r.err}`);
        assert.deepEqual(r.json().rows[0].path, ['5'], JSON.stringify(none));
    }
    for (const none of [undefined, null, '']) {
        const r = await go('category-search', ['--key', '测试'], platform(() => search([{ ...ROW_C, enable: none, industry_status: none }])));
        assert.deepEqual([r.json().rows[0].enable, r.json().rows[0].industryStatus, r.json().rows[0].selectable], [null, null, null], JSON.stringify(none));
    }
    const sixty = await go('category-search', ['--key', 'x'.repeat(60)], platform(() => search([ROW_A])));
    assert.equal(sixty.code, 0, sixty.err);
    for (const bad of [[5], ['5'], [], {}, { toString: 1 }]) assert.equal(categoryIdText(bad), null, JSON.stringify(bad));
    // an id in a list is not an id: the row is refused
    const listed = await go('category-search', ['--key', '测试'], platform(() => search([{ ...ROW_A, first_cid: [10] }])));
    assert.equal(listed.code, 1);
    assert.match(listed.err, /"first_cid" is a list, not a category id/);
});

test('detail: the message names the first three ids and says there are more', async () => {
    const p = platform(() => ({ code: 50002, msg: '类目不存在' }));
    const r = await go('category-detail', ['--leaf-id', '1001,1002,1003,1004'], p);
    assert.match(r.err, /类目详情 1001,1002,1003,…: code 50002/);
    const three = await go('category-detail', ['--leaf-id', '1001,1002,1003'], platform(() => ({ code: 50002, msg: '类目不存在' })));
    assert.match(three.err, /类目详情 1001,1002,1003: code 50002/);
    assert.doesNotMatch(three.err, /1003,…/);
});
