import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as squareConf from '../src/commands/buyin/author-square-conf.mjs';
import { COMMON_FAILURES, assertNothingStarted, fakeTransport, flat, keys, p, q, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin author-square-conf`: the 达人广场's dictionaries. The fake platform answers the shape of the captured answer (2026-09-28, on the home page: the four crowds,
// smart_remind, provinces with their cities, categories some with sub-categories, content types, dark-horse categories); every name and number is made up.

const NAME = 'author-square-conf';
const conf = (over = {}) => ({
    user_group_info: { all_purchased_cnt: 1201, live_purchased_cnt: 802, video_purchased_cnt: 403, product_interested_cnt: 5004 },
    smart_remind: { total_num: 3, img_list: [] },
    author_location: [{ province: '测试省', city_list: ['测试市一', '测试市二'] }, { province: '测试直辖市', city_list: ['测试直辖市'] }],
    main_cates: [{ id: 101, name: '测试服饰', sub_cates: [{ id: 10101, name: '测试女装' }, { id: 10102, name: '测试男装' }] }, { id: 102, name: '测试食品' }],
    content_types: ['测试穿搭', '测试美食', '测试剧情'],
    dark_horse_cates: [{ id: 201, name: '测试黑马类目一' }, { id: 202, name: '测试黑马类目二' }],
    ...over,
});
const answer = (over) => ({ code: 0, st: 0, msg: 'success', log_id: 'log-made-up', data: conf(over) });
const go = (argv, fake, extra) => run(NAME, squareConf, argv, fake, extra);

test('author-square-conf: one GET of squareConf with type 2 by default; --type all / video / live ask 1 / 3 / 2 — the selector\'s mapping', async () => {
    for (const [argv, type, label] of [[[], '2', '直播达人'], [['--type', 'all'], '1', '全部达人'], [['--type', 'video'], '3', '视频达人'], [['--type', 'live'], '2', '直播达人']]) {
        const fake = fakeTransport(() => answer());
        const r = await go(argv, fake);
        assert.equal(r.code, 0, r.err);
        assert.equal(fake.sent.length, 1);
        assert.equal(fake.sent[0].method, 'GET');
        assert.equal(fake.sent[0].body, null);
        assert.equal(p(fake.sent[0]), '/square_pc_api/common/square/squareConf');
        assert.deepEqual(keys(fake.sent[0]), ['type']);
        assert.equal(q(fake.sent[0]).type, type);
        assert.deepEqual(r.json().type, { name: argv[1] ?? 'live', value: Number(type), label });
    }
});

test('author-square-conf: the dictionaries with the filter key each feeds, the shop\'s four crowds with the page\'s labels, the 智能提醒 total and the counts', async () => {
    const r = await go([], fakeTransport(() => answer()));
    assert.equal(r.code, 0, r.err);
    const out = r.json();
    assert.deepEqual(out.categories, [
        { id: 101, name: '测试服饰', subCategories: [{ id: 10101, name: '测试女装' }, { id: 10102, name: '测试男装' }] },
        { id: 102, name: '测试食品', subCategories: null },
    ]);
    assert.deepEqual(out.contentTypes, ['测试穿搭', '测试美食', '测试剧情']);
    assert.deepEqual(out.darkHorseCategories, [{ id: 201, name: '测试黑马类目一' }, { id: 202, name: '测试黑马类目二' }]);
    assert.deepEqual(out.locations, [{ province: '测试省', cities: ['测试市一', '测试市二'] }, { province: '测试直辖市', cities: ['测试直辖市'] }]);
    assert.deepEqual(out.crowds, { allPurchased: 1201, livePurchased: 802, videoPurchased: 403, productInterested: 5004 });
    assert.match(out.crowdLabels.allPurchased, /^全部购买人群（近30日，购买过店铺商品的用户）$/);
    assert.match(out.crowdLabels.productInterested, /^商品兴趣人群/);
    assert.deepEqual(out.smartRemind, { totalNum: 3 });
    assert.deepEqual(out.counts, { categories: 2, subCategories: 2, contentTypes: 3, darkHorseCategories: 2, provinces: 2, cities: 3 });
    assert.deepEqual(out.filterKeys, { categories: 'indus_cate', contentTypes: 'content_types', darkHorseCategories: 'dark_horse', locations: 'author_location', crowds: 'user_group' });
    assert.equal(out.page, '/dashboard/servicehall/daren-square');
    // a crowd of 0 is a 0, sub_cates null is "none", empty dictionaries are empty
    const bare = await go([], fakeTransport(() => answer({
        user_group_info: { all_purchased_cnt: 0, live_purchased_cnt: 0, video_purchased_cnt: 0, product_interested_cnt: 0 }, main_cates: [{ id: 1, name: '测试', sub_cates: null }],
        content_types: [], dark_horse_cates: [], author_location: [],
    })));
    assert.equal(bare.code, 0, bare.err);
    assert.deepEqual(bare.json().crowds, { allPurchased: 0, livePurchased: 0, videoPurchased: 0, productInterested: 0 });
    assert.equal(bare.json().categories[0].subCategories, null);
    assert.deepEqual(bare.json().counts, { categories: 1, subCategories: 0, contentTypes: 0, darkHorseCategories: 0, provinces: 0, cities: 0 });
    // the pictures of smart_remind are not in the projection
    assert.ok(!JSON.stringify(out).includes('img_list'));
});

test('author-square-conf: --raw returns the whole answer, and checks it first', async () => {
    const body = answer({ smart_remind: { total_num: 1, img_list: ['https://example.invalid/a.png'] } });
    const r = await go(['--raw'], fakeTransport(() => body));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, body);
    assert.equal(r.json().categories, undefined);
    const bad = await go(['--raw'], fakeTransport(() => answer({ main_cates: null })));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH/);
    assert.equal(bad.out, '');
});

test('author-square-conf: an answer of another shape is SCHEMA_MISMATCH — a missing part is never an empty dictionary, a missing crowd never a zero', async () => {
    const crowds = (over) => ({ all_purchased_cnt: 1, live_purchased_cnt: 2, video_purchased_cnt: 3, product_interested_cnt: 4, ...over });
    const bad = {
        'no data': { code: 0, st: 0, msg: '' },
        'data a list': { code: 0, st: 0, msg: '', data: [] },
        ...Object.fromEntries(['main_cates', 'content_types', 'dark_horse_cates', 'author_location', 'user_group_info', 'smart_remind'].map((k) => [`no ${k}`, answer({ [k]: undefined })])),
        'main_cates an object': answer({ main_cates: { 101: '测试' } }),
        'a category that is a text': answer({ main_cates: ['测试'] }),
        'a category id as a text': answer({ main_cates: [{ id: '101', name: '测试' }] }),
        'a category id that is not whole': answer({ main_cates: [{ id: 1.5, name: '测试' }] }),
        'a category without a name': answer({ main_cates: [{ id: 101 }] }),
        'sub_cates not a list': answer({ main_cates: [{ id: 101, name: '测试', sub_cates: { id: 1 } }] }),
        'a sub-category without an id': answer({ main_cates: [{ id: 101, name: '测试', sub_cates: [{ name: '测试' }] }] }),
        'a content type that is a number': answer({ content_types: [1] }),
        'a dark-horse category without a name': answer({ dark_horse_cates: [{ id: 1, name: null }] }),
        'a location without a province': answer({ author_location: [{ city_list: [] }] }),
        'a location whose cities are not a list': answer({ author_location: [{ province: '测试省', city_list: '测试市' }] }),
        'a city that is a number': answer({ author_location: [{ province: '测试省', city_list: [7] }] }),
        'user_group_info a list': answer({ user_group_info: [1, 2, 3, 4] }),
        ...Object.fromEntries(Object.keys(crowds()).map((k) => [`no ${k}`, answer({ user_group_info: crowds({ [k]: undefined }) })])),
        'a crowd as a text': answer({ user_group_info: crowds({ live_purchased_cnt: '2' }) }),
        'a negative crowd': answer({ user_group_info: crowds({ video_purchased_cnt: -1 }) }),
        'smart_remind without total_num': answer({ smart_remind: { img_list: [] } }),
        'smart_remind img_list not a list': answer({ smart_remind: { total_num: 0, img_list: null } }),
    };
    for (const [label, body] of Object.entries(bad)) {
        const r = await go([], fakeTransport(() => body));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
    }
});

test('author-square-conf: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes', async () => {
    for (const f of COMMON_FAILURES) {
        const fake = fakeTransport(() => f.answer());
        const r = await go([], fake);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(fake.sent.length, 1, `${f.label}: one request, no retry`);
        assert.equal(r.out, '', f.label);
    }
});

test('author-square-conf: usage errors come before any transport', async () => {
    for (const argv of [['--type', '2'], ['--type', 'LIVE'], ['--type', 'recommend'], ['--max-pages', '1'], ['--scene', 'rank'], ['x']]) {
        const fake = fakeTransport(() => answer());
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('author-square-conf over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: squareConf } };
    const fetch = fakeFetch(() => answer());
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file, '--type', 'video'], { fetch, extra: { commands } });
    assert.equal(ok.code, 0, ok.err);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.pathname, '/square_pc_api/common/square/squareConf');
    assert.deepEqual(Object.fromEntries(url.searchParams), { type: '3' });
    assert.equal(ok.json().transport.kind, 'http');
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('author-square-conf: the help says what each dictionary is, what was captured and what was not', () => {
    const h = flat(squareConf.help);
    assert.match(h, /^dy buyin author-square-conf — .* \(read only\)/);
    assert.match(h, /captured on the home page/);
    assert.match(h, /never captured/);
    assert.match(h, /indus_cate, content_types, dark_horse, author_location, user_group/);
    assert.match(h, /Not verified/);
});
