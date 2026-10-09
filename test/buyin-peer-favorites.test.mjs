import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as peerFavorites from '../src/commands/buyin/peer-favorites.mjs';
import { answered, balanced, run } from './buyin-coop-harness.mjs';
import { CATE, LIST, favoritesFake, peer, rowOf, token } from './buyin-peer-favorites-fake.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin peer-favorites`: 同行参考 › 我的收藏, through the REAL page transport over a stand-in debugging connection (buyin-coop-harness.mjs), against a fake that answers the
// shape the page reads (the captured 同行店铺 list's: the tab itself was never captured). Every token, name and number is made up.

const NAME = 'peer-favorites';
const go = (argv, platform) => run(NAME, peerFavorites, argv, platform);
const many = (n) => Array.from({ length: n }, (_, i) => peer(i + 1));
const KEYS = ['page_no', 'page_size', 'query', 'log_id', 'main_cate', 'first_cate', 'sort_field', 'sort_type'];

test('peer-favorites: the tab\'s own category lookup (scene Collect) first, then the list of the shop\'s own category with the page\'s defaults, in the page\'s key order', async () => {
    const p = favoritesFake({ favorites: many(3) });
    const r = await go([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [`GET ${CATE}`, `GET ${LIST}`]);
    assert.deepEqual(p.reads[0].query, { scene: '1' });
    assert.deepEqual(Object.keys(p.reads[1].query), KEYS);
    assert.deepEqual(p.reads[1].query, { page_no: '1', page_size: '20', query: '', log_id: '', main_cate: '12', first_cate: '', sort_field: 'sale_settle', sort_type: '1' });
    const out = r.json();
    assert.deepEqual(out.mainCate, { value: '12', source: 'shop category (the tab\'s lookup, scene Collect)' });
    assert.equal(out.tab, '我的收藏');
    assert.match(out.evidence, /^B /);
    assert.ok(balanced(r));
});

test('peer-favorites: --main-cate skips the lookup ("all" asks every category); a lookup that names no own category asks every category and says so', async () => {
    const all = favoritesFake({ favorites: many(1) });
    const a = await go(['--main-cate', 'all'], all);
    assert.deepEqual(all.log, [`GET ${LIST}`]);
    assert.equal(all.reads[0].query.main_cate, '');
    assert.deepEqual(a.json().mainCate, { value: '', source: 'option' });
    const one = favoritesFake({ favorites: many(1) });
    await go(['--main-cate', '7'], one);
    assert.equal(one.reads[0].query.main_cate, '7');
    const none = favoritesFake({ favorites: many(1), own: null });
    const n = await go([], none);
    assert.equal(none.reads[1].query.main_cate, '');
    assert.match(n.json().mainCate.source, /names no own category/);
    assert.ok([a, n].every(balanced));
});

test('peer-favorites: rows are the 同行店铺 columns plus favorited; collect_status 1 is a favourite, 0 is not, another code is null', async () => {
    const p = favoritesFake({ favorites: many(3) });
    p.override = (payload, url) => {
        if (url.pathname !== LIST) return undefined;
        const rows = [rowOf(peer(1)), { ...rowOf(peer(2)), collect_status: 0 }, { ...rowOf(peer(3)), collect_status: 5 }];
        return answered(payload, { st: 0, code: 0, msg: '', log_id: 'log-1', data: { shop_list: rows, total_count: 3, has_more: false, log_id: 'log-1' } });
    };
    const r = await go(['--main-cate', 'all'], p);
    assert.equal(r.code, 0, r.err);
    const rows = r.json().rows;
    assert.deepEqual(rows[0], {
        secShopId: token(1), shopId: 0, name: '测试同行店铺1', mainCate: ['测试类目'], isFlagShip: false, sale30d: { status: 0, statusName: 'NORMAL', low: 1000, high: 5000 },
        saleSettle30d: { status: 0, statusName: 'NORMAL', low: 800, high: 4000 }, authorNum: 11, promotionNum: 201, collectStatus: 1, favorited: true,
    });
    assert.equal(rows[1].favorited, false);
    assert.equal(rows[2].favorited, null);
    const raw = await go(['--main-cate', 'all', '--raw'], favoritesFake({ favorites: many(1) }));
    assert.deepEqual(raw.json().rows, [rowOf(peer(1))]);
});

test('peer-favorites: pages until has_more false — the later pages carry the first answer\'s log_id, as the page\'s scroll does; a short page does not end the read', async () => {
    const p = favoritesFake({ favorites: many(45), pageCap: 19 });
    const r = await go(['--main-cate', 'all'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.reads.map((x) => [x.query.page_no, x.query.log_id]), [['1', ''], ['2', 'log-list-1'], ['3', 'log-list-1']]);
    // the fake answers at most 19 of each page's 20 slots: 19 + 19 + 5 rows; the short pages did not end the read, has_more false did
    assert.equal(r.json().returned, 43);
    assert.equal(r.json().complete, true);
    assert.equal(r.json().pages, 3);
});

test('peer-favorites: a later page carries the answers\' TOP-LEVEL log_id, never data.log_id — the first non-empty one, which the page stores and keeps', async () => {
    // the fake's two log_ids differ (log-list-<n> at the top, data-log-<n> in data): page 2 and 3 carry the first answer's top-level one
    const plain = favoritesFake({ favorites: many(45) });
    await go(['--main-cate', 'all'], plain);
    assert.deepEqual(plain.reads.map((x) => x.query.log_id), ['', 'log-list-1', 'log-list-1']);
    // a first answer without a top-level log_id stores nothing: page 2 goes out with "", and page 3 with page 2's (the page's !z.current&&(z.current=t))
    const late = favoritesFake({ favorites: many(45) });
    late.override = (payload, url, q) => {
        if (url.pathname !== LIST) return undefined;
        q.reads.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
        const page = Number(url.searchParams.get('page_no'));
        const rows = q.favorites.slice((page - 1) * 20, page * 20).map((s) => rowOf(s));
        return answered(payload, { st: 0, code: 0, msg: '', ...(page === 1 ? {} : { log_id: `top-${page}` }), data: { shop_list: rows, total_count: 45, has_more: page * 20 < 45, log_id: `data-${page}` } });
    };
    const r = await go(['--main-cate', 'all'], late);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(late.reads.map((x) => [x.query.page_no, x.query.log_id]), [['1', ''], ['2', ''], ['3', 'top-2']]);
    assert.equal(r.json().returned, 45);
});

test('peer-favorites: --max-pages defaults to 50 (the page\'s limit of 1000 favourites); --limit and --max-pages cut the read and say it is not complete; an empty tab is an empty result', async () => {
    const endless = favoritesFake({ favorites: many(1200) });
    const e = await go(['--main-cate', 'all'], endless);
    assert.equal(endless.reads.length, 50);
    assert.equal(e.json().returned, 1000);
    assert.equal(e.json().complete, false);
    const limited = favoritesFake({ favorites: many(45) });
    const l = await go(['--main-cate', 'all', '--limit', '5'], limited);
    assert.deepEqual([l.json().returned, l.json().complete, limited.reads.length], [5, false, 1]);
    const capped = await go(['--main-cate', 'all', '--max-pages', '2'], favoritesFake({ favorites: many(45) }));
    assert.deepEqual([capped.json().returned, capped.json().complete], [40, false]);
    const empty = await go(['--main-cate', 'all'], favoritesFake({ favorites: [] }));
    assert.deepEqual([empty.json().returned, empty.json().complete, empty.json().rows], [0, true, []]);
    assert.ok([e, l, capped, empty].every(balanced));
});

test('peer-favorites: a list or a lookup of another shape is SCHEMA_MISMATCH, never "no favourites"', async () => {
    const broken = [
        ['shop_list missing', (a) => { delete a.data.shop_list; }], ['shop_list an object', (a) => { a.data.shop_list = {}; }], ['data missing', (a) => { delete a.data; }],
        ['a row without sec_shop_id', (a) => { delete a.data.shop_list[0].sec_shop_id; }], ['sec_shop_id a number', (a) => { a.data.shop_list[0].sec_shop_id = 7; }],
        ['has_more missing', (a) => { delete a.data.has_more; }], ['has_more a text', (a) => { a.data.has_more = 'yes'; }], ['total_count a word', (a) => { a.data.total_count = 'many'; }],
    ];
    for (const [label, mutate] of broken) {
        const p = favoritesFake({ favorites: many(2) });
        p.override = (payload, url) => {
            if (url.pathname !== LIST) return undefined;
            const a = { st: 0, code: 0, msg: '', log_id: 'l', data: { shop_list: [rowOf(peer(1)), rowOf(peer(2))], total_count: 2, has_more: false, log_id: 'l' } };
            mutate(a);
            return answered(payload, a);
        };
        const r = await go(['--main-cate', 'all'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.ok(balanced(r), label);
    }
    const lookup = favoritesFake({ favorites: many(1) });
    lookup.override = (payload, url) => (url.pathname === CATE ? answered(payload, { st: 0, code: 0, msg: '', data: { shop_cate: [{ id: 'twelve' }] } }) : undefined);
    const l = await go([], lookup);
    assert.equal(l.code, 1);
    assert.match(l.err, /SCHEMA_MISMATCH.*shop_cate/);
    assert.deepEqual(lookup.log, [`GET ${CATE}`], 'nothing listed after a broken lookup');
    const repeat = favoritesFake({ favorites: many(45) });
    repeat.override = (payload, url) => (url.pathname === LIST ? answered(payload, { st: 0, code: 0, msg: '', log_id: 'l', data: { shop_list: many(20).map((s) => rowOf(s)), total_count: 45, has_more: true, log_id: 'l' } }) : undefined);
    const rr = await go(['--main-cate', 'all'], repeat);
    assert.equal(rr.code, 1);
    assert.match(rr.err, /same first row/);
});

test('peer-favorites: the platform\'s error passes through, a login answer is 77, a wall is 76; usage errors make no transport', async () => {
    const refuse = favoritesFake();
    refuse.override = (payload, url) => (url.pathname === LIST ? answered(payload, { st: 5001, code: 5001, msg: '无权限', data: null }) : undefined);
    const r = await go(['--main-cate', 'all'], refuse);
    assert.equal(r.code, 1);
    assert.match(r.err, /code 5001 — 无权限/);
    const login = favoritesFake();
    login.override = (payload, url) => (url.pathname === CATE ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined);
    assert.equal((await go([], login)).code, 77);
    const wall = favoritesFake();
    wall.override = (payload, url) => (url.pathname === LIST ? answered(payload, {}, { status: 429 }) : undefined);
    assert.equal((await go(['--main-cate', 'all'], wall)).code, 76);
    for (const argv of [['--main-cate', 'x1'], ['--page-size', '30'], ['--max-pages', '0'], ['--limit', 'many'], ['--query', 'x'], ['--transport', 'pigeon']]) {
        const p = favoritesFake();
        const u = await go(argv, p);
        assert.equal(u.code, 2, argv.join(' '));
        assert.equal(u.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

test('peer-favorites over HTTP: the same requests through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: peerFavorites } };
    const fetch = fakeFetch(({ url }) => (url.pathname === LIST ? { st: 0, code: 0, msg: '', log_id: 'l', data: { shop_list: [rowOf(peer(1))], total_count: 1, has_more: false, log_id: 'l' } } : { st: 0, code: 0, msg: '', data: { shop_cate: [] } }));
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => new URL(c.url).pathname), [CATE, LIST]);
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file, '--main-cate', 'all'], { fetch: blank, extra: { commands } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('peer-favorites: the help says the tab was never captured and what the token is', () => {
    const h = peerFavorites.help.replace(/\s+/g, ' ');
    assert.match(h, /^dy buyin peer-favorites — .* \(read only\)/);
    assert.match(h, /grade B/);
    assert.match(h, /never captured/);
    assert.match(h, /same token in every answer is not established/);
    assert.match(h, /--max-pages <n> stop after this many requests \(default 50\)/);
});
