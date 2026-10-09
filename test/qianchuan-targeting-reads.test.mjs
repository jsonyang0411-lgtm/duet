import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as customCrowds from '../src/commands/qianchuan/custom-crowds.mjs';
import * as districts from '../src/commands/qianchuan/districts.mjs';
import * as industryTags from '../src/commands/qianchuan/industry-tags.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { AAVID, GFVERSION, lostConnection, pageFactory, raw, runCommand } from './qianchuan-write-helpers.mjs';

// The 千川 targeting-helper reads (QC-13): `industry-tags`, `districts`, `custom-crowds`. The platform is a stand-in behind the real page
// transport; every id, name and number here is made up, in the structure the 2026-09-28 captures showed.

async function go(argv, module, name, handler, { expectMade = 1, context } = {}) {
    const factory = pageFactory(handler, context === undefined ? {} : { context });
    const r = await runCommand(argv, module, name, factory);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory };
}
const dead = () => { throw new Error('must not send'); };
const wall = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });

// ------------------------------------------------------------------------------------------------ industry-tags

const TAGS_PATH = '/ad/api/data/v1/dmp/industry_category';
const tag = (n, over = {}) => ({
    tag_id: String(1000000000 + n),
    tag_info: JSON.stringify({ industry: `测试行业${n}`, first_category: `测试一级${n}/测试二级${n}`, type: `测试类型${n}` }),
    pack_params: JSON.stringify({ audience_type: n % 2 ? 'core' : 'potential', shopping_category: String(2000000000 + n), type_name: `测试名${n}` }),
    ...over,
});
const tagAnswer = (rows, data = {}) => ({ data: { status: 0, msg: 'success', tag_infos: rows, ...data } });
const tagsRun = (argv, handler, o) => go(argv, industryTags, 'industry-tags', handler, o);

test('industry-tags: the fixture tells its fields apart (tag_id, industry, first_category, type, audience_type, shopping_category, type_name all differ)', () => {
    const row = tag(1);
    const info = JSON.parse(row.tag_info);
    const pack = JSON.parse(row.pack_params);
    const values = [row.tag_id, info.industry, info.first_category, info.type, pack.audience_type, pack.shopping_category, pack.type_name];
    assert.equal(new Set(values).size, values.length, values.join(' | '));
    assert.notEqual(tag(1).tag_id, tag(2).tag_id);
});

test('industry-tags: the request is the page\'s (type and account only, no gfversion), rows are projected with tag_info and pack_params parsed', async () => {
    const r = await tagsRun([], () => tagAnswer([tag(1), tag(2, { tag_info: JSON.stringify({ industry: '测试行业二', type: '测试类型二' }) })]));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.sent.length, 1);
    const s = r.factory.sent[0];
    assert.equal(s.method, 'GET');
    assert.equal(s.path, TAGS_PATH);
    assert.deepEqual(s.query, { type: 'shopping_category', aavid: AAVID }, 'the page sent no gfversion');
    assert.equal(s.body, null);
    const res = r.json();
    assert.deepEqual([res.type, res.total, res.complete, res.returned, res.pages], ['shopping_category', null, null, 2, 1]);
    assert.deepEqual(res.rows[0], {
        tagId: '1000000001', tagInfo: { industry: '测试行业1', firstCategory: '测试一级1/测试二级1', type: '测试类型1' },
        params: { audienceType: 'core', shoppingCategory: '2000000001', typeName: '测试名1' },
    });
    assert.deepEqual(res.rows[1].tagInfo, { industry: '测试行业二', firstCategory: null, type: '测试类型二' }, 'a row without first_category (20 of the 176 captured had none) has null there');
    assert.equal(res.rows[1].params.audienceType, 'potential');
});

test('industry-tags: a legit empty taxonomy is an empty result', async () => {
    const r = await tagsRun([], () => tagAnswer([]));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().returned, r.json().complete], [[], 0, null]);
});

test('industry-tags: an answer that is not the seen shape is SCHEMA_MISMATCH (one request, nothing on stdout); no status at all is not a success', async () => {
    const info = (o) => JSON.stringify({ industry: '甲', type: '乙', ...o });
    const pack = (o) => JSON.stringify({ audience_type: 'core', shopping_category: '2000000009', type_name: '丙', ...o });
    const answers = {
        'data missing': { status_code: 0, message: 'success' }, 'data is a list': { status_code: 0, data: [] },
        'tag_infos missing': { data: { status: 0, msg: 'success' } }, 'tag_infos null': tagAnswer(null), 'tag_infos is an object': tagAnswer({}),
        'row without tag_id': tagAnswer([{ tag_info: info(), pack_params: pack() }]), 'row with an empty tag_id': tagAnswer([tag(1, { tag_id: '' })]),
        'tag_id a number': tagAnswer([tag(1, { tag_id: 1000000001 })]), 'tag_id not digits': tagAnswer([tag(1, { tag_id: '10x' })]),
        'row that is not an object': tagAnswer(['1000000001']), 'row is null': tagAnswer([null]),
        'tag_info missing': tagAnswer([tag(1, { tag_info: undefined })]), 'tag_info not JSON': tagAnswer([tag(1, { tag_info: '测试类目一>测试类目二' })]),
        'tag_info a JSON list': tagAnswer([tag(1, { tag_info: '[1]' })]), 'tag_info an object already': tagAnswer([tag(1, { tag_info: { industry: 'a', type: 'b' } })]),
        'tag_info without industry': tagAnswer([tag(1, { tag_info: JSON.stringify({ type: 'b' }) })]), 'tag_info without type': tagAnswer([tag(1, { tag_info: JSON.stringify({ industry: 'a' }) })]),
        'industry of another type': tagAnswer([tag(1, { tag_info: info({ industry: 5 }) })]), 'first_category of another type': tagAnswer([tag(1, { tag_info: info({ first_category: 5 }) })]),
        'pack_params missing': tagAnswer([tag(1, { pack_params: undefined })]), 'pack_params not JSON': tagAnswer([tag(1, { pack_params: 'x' })]),
        'pack_params without audience_type': tagAnswer([tag(1, { pack_params: pack({ audience_type: undefined }) })]), 'pack_params without shopping_category': tagAnswer([tag(1, { pack_params: pack({ shopping_category: undefined }) })]),
        'pack_params without type_name': tagAnswer([tag(1, { pack_params: pack({ type_name: undefined }) })]), 'pack_params shopping_category a number': tagAnswer([tag(1, { pack_params: pack({ shopping_category: 5 }) })]),
        'the same tag_id twice': tagAnswer([tag(1), tag(1)]),
    };
    for (const [name, a] of Object.entries(answers)) {
        const r = await tagsRun([], () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[(SCHEMA_MISMATCH|PLATFORM_ERROR)\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
        if (!['data missing', 'data is a list'].includes(name)) assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
    }
    const noStatus = await tagsRun([], () => ({ data: { tag_infos: [] } }));
    assert.equal(noStatus.code, 1);
    assert.match(noStatus.err, /\[PLATFORM_ERROR\].*code \(none\)/, 'no code anywhere is not success');
});

test('industry-tags: the gateway\'s own status is the business code — data.status passes through with its words; login words are 77; a top-level code wins; a wall is 76', async () => {
    const business = await tagsRun([], () => ({ data: { status: 5, msg: '无权限' } }));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*data\.status 5 — 无权限/);
    const login = await tagsRun([], () => ({ data: { status: 401, msg: '请先登录' } }));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const top = await tagsRun([], () => ({ status_code: 3001, message: '会话缓存信息已失效', data: { status: 0, msg: 'success', tag_infos: [] } }));
    assert.equal(top.code, 1);
    assert.match(top.err, /status_code 3001 — 会话缓存信息已失效/);
    assert.equal((await tagsRun([], wall)).code, 76);
});

test('industry-tags: --limit keeps the first rows and marks the result incomplete; --raw returns the rows untouched (their contract is checked all the same)', async () => {
    const rows = [tag(1), tag(2), tag(3)];
    const limited = await tagsRun(['--limit', '2'], () => tagAnswer(rows));
    assert.deepEqual([limited.json().returned, limited.json().complete, limited.json().rows.map((x) => x.tagId)], [2, false, ['1000000001', '1000000002']]);
    assert.deepEqual((await tagsRun(['--raw'], () => tagAnswer(rows))).json().rows, rows);
    const bad = await tagsRun(['--raw'], () => tagAnswer([tag(1, { pack_params: 'x' })]));
    assert.equal(bad.code, 1);
    assert.equal(bad.out, '');
});

test('industry-tags: usage errors come before a transport exists — the account option first, no request', async () => {
    for (const [argv, words] of [
        [['--limit', '0'], 'positive integer'], [['--limit', 'x'], 'positive integer'], [['--aavid', 'abc'], '--aavid must be digits'], [['--type', 'other'], 'unknown option'],
        [['--page-size', '5'], 'unknown option'], [['--bogus'], 'unknown option'],
    ]) {
        const r = await tagsRun(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
    assert.match((await tagsRun(['--limit', '0', '--aavid', 'abc'], dead, { expectMade: 0 })).err, /--aavid must be digits/, 'the account option is checked first');
});

test('industry-tags over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { 'industry-tags': industryTags } } };
    const fetch = fakeFetch(() => tagAnswer([tag(1)]));
    const ok = await runHttp(['qianchuan', 'industry-tags', '--transport', 'http', '--session-file', file], { fetch, extra });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const u = new URL(fetch.calls[0].url);
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${TAGS_PATH}`);
    assert.deepEqual(Object.fromEntries(u.searchParams), { type: 'shopping_category', aavid: AAVID });
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['qianchuan', 'industry-tags', '--transport', 'http', '--session-file', file], { fetch: empty, extra });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ------------------------------------------------------------------------------------------------ districts

const DISTRICTS_PATH = '/ad/api/creation/v1/district/get-all-districts-by-develop';
const region = (code, name, over = {}) => ({
    asciiName: `Test${code}`, center: [100 + Number(code) / 1e6, 30], code, description: `说明${code}`, geonameId: `g${code}`, level: 2, multiLanDesc: `{"en":"T${code}"}`, name,
    pinyin: `ceshi${code}`, quanpin: `ce shi ${code}`, type: 1, ...over,
});
const group = (code, name, kids) => ({ code, level: 1, name, subRegion: kids });
const tree = () => [
    group('001', '测试大区甲', [region('910001', '测试省甲'), region('910002', '测试省乙', { type: 2, level: 1 })]),
    group('002', '测试大区乙', [region('910003', '测试省丙', { quanpin: undefined }), region('910004', '测试省丁', { pinyin: undefined, type: undefined })]),
];
const districtAnswer = (groups = tree(), data = {}) => ({ status_code: 0, message: 'success', data: { districts: groups, version: 'v1.2', ...data } });
const distRun = (argv, handler, o) => go(argv, districts, 'districts', handler, o);

test('districts: the fixture tells its fields apart (a region\'s code, name, description, geonameId, pinyin all differ)', () => {
    const r = region('910001', '测试省甲');
    const values = [r.asciiName, r.code, r.description, r.geonameId, r.multiLanDesc, r.name, r.pinyin, r.quanpin].map(String);
    assert.equal(new Set(values).size, values.length, values.join(' | '));
});

test('districts: the page\'s request (aavid only) and the tree flattened in the platform\'s order, with parentCode, type and pinyin', async () => {
    const r = await distRun([], () => districtAnswer());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.sent.length, 1);
    const s = r.factory.sent[0];
    assert.deepEqual([s.method, s.path, s.query, s.body], ['GET', DISTRICTS_PATH, { aavid: AAVID }, null]);
    const res = r.json();
    assert.deepEqual([res.version, res.groups, res.nodes, res.total, res.returned, res.complete, res.pages], ['v1.2', 2, 6, null, 6, null, 1]);
    assert.deepEqual(res.rows.map((x) => x.code), ['001', '910001', '910002', '002', '910003', '910004']);
    assert.deepEqual(res.rows[0], { code: '001', name: '测试大区甲', level: 1, parentCode: null, type: null, pinyin: null });
    assert.deepEqual(res.rows[1], { code: '910001', name: '测试省甲', level: 2, parentCode: '001', type: 1, pinyin: 'ceshi910001' });
    assert.deepEqual(res.rows[2], { code: '910002', name: '测试省乙', level: 1, parentCode: '001', type: 2, pinyin: 'ceshi910002' }, 'a region\'s own level, not its group\'s + 1');
    assert.deepEqual([res.rows[5].type, res.rows[5].pinyin], [null, null]);
});

test('districts: --limit keeps the first rows and marks the result incomplete; --raw is the platform\'s own groups (with their subRegion lists)', async () => {
    const limited = await distRun(['--limit', '3'], () => districtAnswer());
    assert.deepEqual([limited.json().returned, limited.json().complete], [3, false]);
    const rawRun = await distRun(['--raw'], () => districtAnswer());
    assert.deepEqual(rawRun.json().rows, JSON.parse(JSON.stringify(tree())));
    assert.equal(rawRun.json().returned, 2);
    const rawLimited = await distRun(['--raw', '--limit', '1'], () => districtAnswer());
    assert.deepEqual([rawLimited.json().returned, rawLimited.json().complete], [1, false]);
});

test('districts: an answer that is not the shape seen is SCHEMA_MISMATCH; an EMPTY dictionary is not "no regions"', async () => {
    const deep = () => { let node = region('999999', '测试深'); for (let i = 0; i < 7; i += 1) node = { ...region(String(800000 + i), '测试层'), subRegion: [node] }; return [group('009', '测试深组', [node])]; };
    const answers = {
        'data missing': { status_code: 0, message: 'success' }, 'districts missing': { status_code: 0, data: { version: 'v1' } }, 'districts null': districtAnswer(null),
        'districts is an object': districtAnswer({}), 'districts empty': districtAnswer([]), 'version missing': districtAnswer(tree(), { version: undefined }), 'version not text': districtAnswer(tree(), { version: 5 }),
        'group not an object': districtAnswer([null]), 'code missing': districtAnswer([group('001', '甲', [region('', '测试省甲')])]), 'code a number': districtAnswer([group('001', '甲', [region(910001, '测试省甲')])]),
        'name missing': districtAnswer([group('001', '甲', [region('910001', undefined)])]), 'level missing': districtAnswer([group('001', '甲', [region('910001', '测试省甲', { level: undefined })])]),
        'level a string': districtAnswer([group('001', '甲', [region('910001', '测试省甲', { level: '2' })])]), 'type a string': districtAnswer([group('001', '甲', [region('910001', '测试省甲', { type: '1' })])]),
        'pinyin a number': districtAnswer([group('001', '甲', [region('910001', '测试省甲', { pinyin: 3 })])]), 'subRegion not a list': districtAnswer([{ ...group('001', '甲', []), subRegion: {} }]),
        'subRegion null': districtAnswer([{ ...group('001', '甲', []), subRegion: null }]), 'the same code twice': districtAnswer([group('001', '甲', [region('910001', 'a'), region('910001', 'b')])]),
        'a group code repeated by a region': districtAnswer([group('001', '甲', [region('001', 'a')])]), 'too deep': districtAnswer(deep()),
    };
    for (const [name, a] of Object.entries(answers)) {
        const r = await distRun([], () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
    }
    const rawEmpty = await distRun(['--raw'], () => districtAnswer([]));
    assert.equal(rawEmpty.code, 1, '--raw checks the contract too');
});

test('districts: business error passes through, login words 77, a wall 76, a lost connection is reported; usage errors first', async () => {
    const business = await distRun([], () => ({ status_code: 2001, message: '服务器开小差' }));
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 2001 — 服务器开小差/);
    assert.equal((await distRun([], () => ({ status_code: 40101, message: '请重新登录' }))).code, 77);
    assert.equal((await distRun([], wall)).code, 76);
    assert.equal((await distRun([], () => { throw lostConnection(); })).code, 1);
    for (const [argv, words] of [[['--limit', '0'], 'positive integer'], [['--aavid', 'abc'], '--aavid must be digits'], [['--level', '1'], 'unknown option']]) {
        const r = await distRun(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.ok(r.err.includes(words), r.err);
        assert.deepEqual(r.factory.sent, []);
    }
});

test('districts over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { districts } } };
    const fetch = fakeFetch(() => districtAnswer());
    const ok = await runHttp(['qianchuan', 'districts', '--transport', 'http', '--session-file', file], { fetch, extra });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const u = new URL(fetch.calls[0].url);
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${DISTRICTS_PATH}`);
    assert.deepEqual(Object.fromEntries(u.searchParams), { aavid: AAVID });
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['qianchuan', 'districts', '--transport', 'http', '--session-file', file], { fetch: empty, extra });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ------------------------------------------------------------------------------------------------ custom-crowds

const CROWDS_PATH = '/ad/api/creation/agw/ad/get-custom-crowd';
const crowd = (n, over = {}) => ({
    id: String(300000000 + n), name: `测试人群${n}`, createTime: '', modifyTime: '', status: 0, coverNum: String(1000000 * n + 7), isdel: 0, secondType: 0, source: 0, customType: 0,
    customTypeName: '', tagType: n, existAppInfo: false, existOfflineTag: false, tooltips: '', desc: '', ...over,
});
const crowdAnswer = (fixed = [crowd(1), crowd(2), crowd(3)], adv = []) => ({ status_code: 0, message: 'ok', data: { advCads: adv, fixedCads: fixed } });
const crowdRun = (argv, handler, o) => go(argv, customCrowds, 'custom-crowds', handler, o);

test('custom-crowds: the fixture\'s rows differ from each other in what a swapped read would show', () => {
    assert.notEqual(crowd(1).id, crowd(2).id);
    assert.notEqual(crowd(1).coverNum, crowd(2).coverNum);
    assert.deepEqual([crowd(1).tagType, crowd(2).tagType, crowd(3).tagType], [1, 2, 3]);
    assert.notEqual(crowd(1).id, crowd(1).coverNum);
});

test('custom-crowds: the page\'s request (awemeUserId 0 by default, the account, gfversion) and the fixed rows projected; empty texts read as null; the advertiser\'s own list as sent', async () => {
    const own = [{ whatever: { we: 'have not seen' } }];
    const r = await crowdRun([], () => crowdAnswer([crowd(1), crowd(2, { tooltips: '测试提示', desc: '测试说明', createTime: '2026-09-20', modifyTime: '2026-09-21', customTypeName: '测试类型', existAppInfo: true })], own));
    assert.equal(r.code, 0, r.err);
    const s = r.factory.sent[0];
    assert.deepEqual([s.method, s.path, s.query, s.body], ['GET', CROWDS_PATH, { awemeUserId: '0', aavid: AAVID, gfversion: GFVERSION }, null]);
    const res = r.json();
    assert.deepEqual([res.command, res.awemeUserId, res.fixed.returned, res.fixed.total, res.fixed.complete, res.advertiser.returned], ['custom-crowds', '0', 2, null, null, 1]);
    assert.deepEqual(res.fixed.rows[0], {
        id: '300000001', name: '测试人群1', coverNum: '1000007', tagType: 1, status: 0, isdel: 0, secondType: 0, source: 0, customType: 0, customTypeName: null,
        existAppInfo: false, existOfflineTag: false, tooltips: null, desc: null, createTime: null, modifyTime: null,
    });
    assert.deepEqual(res.fixed.rows[1], {
        id: '300000002', name: '测试人群2', coverNum: '2000007', tagType: 2, status: 0, isdel: 0, secondType: 0, source: 0, customType: 0, customTypeName: '测试类型',
        existAppInfo: true, existOfflineTag: false, tooltips: '测试提示', desc: '测试说明', createTime: '2026-09-20', modifyTime: '2026-09-21',
    });
    assert.deepEqual(res.advertiser.rows, own, 'the advertiser\'s own list: rows exactly as the platform sends them');
});

test('custom-crowds: --aweme-user-id goes into the request; --raw is the fixed rows untouched; an empty answer is empty', async () => {
    const withId = await crowdRun(['--aweme-user-id', '123456789'], () => crowdAnswer());
    assert.equal(withId.factory.sent[0].query.awemeUserId, '123456789');
    assert.equal(withId.json().awemeUserId, '123456789');
    const rows = [crowd(1), crowd(2)];
    assert.deepEqual((await crowdRun(['--raw'], () => crowdAnswer(rows))).json().fixed.rows, rows);
    const empty = await crowdRun([], () => crowdAnswer([], []));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().fixed.rows, empty.json().advertiser.rows], [[], []]);
});

test('custom-crowds: an answer that is not the shape seen is SCHEMA_MISMATCH — every field of a fixed row is required', async () => {
    const answers = {
        'data missing': { status_code: 0, message: 'ok' }, 'fixedCads missing': { status_code: 0, data: { advCads: [] } }, 'fixedCads null': crowdAnswer(null), 'fixedCads an object': crowdAnswer({}),
        'advCads missing': { status_code: 0, data: { fixedCads: [] } }, 'advCads null': { status_code: 0, data: { advCads: null, fixedCads: [] } }, 'advCads row null': crowdAnswer([], [null]), 'advCads row an empty object': crowdAnswer([], [{}]),
        'advCads row a list': crowdAnswer([], [[1]]), 'row without id': crowdAnswer([crowd(1, { id: undefined })]), 'row with an empty id': crowdAnswer([crowd(1, { id: '' })]),
        'the same id twice': crowdAnswer([crowd(1), crowd(1)]), 'row not an object': crowdAnswer([null]), 'name empty': crowdAnswer([crowd(1, { name: '' })]),
    };
    for (const field of ['id', 'name', 'createTime', 'modifyTime', 'status', 'coverNum', 'isdel', 'secondType', 'source', 'customType', 'customTypeName', 'tagType', 'existAppInfo', 'existOfflineTag', 'tooltips', 'desc']) {
        answers[`${field} missing`] = crowdAnswer([crowd(1, { [field]: undefined })]);
        answers[`${field} null`] = crowdAnswer([crowd(1, { [field]: null })]);
    }
    for (const [field, wrong] of [['id', 5], ['coverNum', 5], ['coverNum', '1.5'], ['status', '0'], ['isdel', true], ['tagType', 1.5], ['existAppInfo', 'false'], ['existOfflineTag', 0], ['createTime', 5], ['desc', {}]]) {
        answers[`${field} of another type (${JSON.stringify(wrong)})`] = crowdAnswer([crowd(1, { [field]: wrong })]);
    }
    for (const [name, a] of Object.entries(answers)) {
        const r = await crowdRun([], () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
    }
    assert.equal((await crowdRun(['--raw'], () => crowdAnswer([crowd(1, { coverNum: 5 })]))).code, 1, '--raw checks the contract too');
});

test('custom-crowds: business error passes through, login words 77, a wall 76; usage errors come before a transport', async () => {
    assert.match((await crowdRun([], () => ({ status_code: 2001, message: '服务器开小差' }))).err, /\[PLATFORM_ERROR\].*status_code 2001 — 服务器开小差/);
    assert.equal((await crowdRun([], () => ({ status_code: 40101, message: '请重新登录' }))).code, 77);
    assert.equal((await crowdRun([], wall)).code, 76);
    for (const [argv, words] of [
        [['--aweme-user-id', 'abc'], '--aweme-user-id must be digits'], [['--aweme-user-id', ''], '--aweme-user-id must be digits'], [['--aweme-user-id', '1'.repeat(33)], '--aweme-user-id must be digits'],
        [['--aavid', 'abc'], '--aavid must be digits'], [['--limit', '3'], 'unknown option'], [['--bogus'], 'unknown option'],
    ]) {
        const r = await crowdRun(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
    assert.match((await crowdRun(['--aweme-user-id', 'abc', '--aavid', 'abc'], dead, { expectMade: 0 })).err, /--aavid must be digits/, 'the account option is checked first');
});

test('custom-crowds over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { 'custom-crowds': customCrowds } } };
    const fetch = fakeFetch(() => crowdAnswer());
    const ok = await runHttp(['qianchuan', 'custom-crowds', '--transport', 'http', '--session-file', file], { fetch, extra });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const u = new URL(fetch.calls[0].url);
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${CROWDS_PATH}`);
    assert.deepEqual(Object.fromEntries(u.searchParams), { awemeUserId: '0', aavid: AAVID, gfversion: GFVERSION });
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await runHttp(['qianchuan', 'custom-crowds', '--transport', 'http', '--session-file', file], { fetch: empty, extra });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
});
