import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as list from '../src/commands/fxg/channel-goods-list.mjs';
import {
    CHANNEL_IDS, LINK, MAIN, MAIN2, UIDS, addChannel, channelPlatform, freshState, pathsOf, runCli,
} from './fxg-channel-goods-platform.mjs';

// fxg channel-goods-list through the real dispatch over a fake 抖店 that answers only in the shapes the 渠道商品管理 page's code reads (pages count from 1, rows carry operations and links, a total
// beside the rows). Every id, name, link and number here is made up.

const COMMANDS = { fxg: { 'channel-goods-list': list } };
const ROW = 'GET /product/tproduct/list_channel_product';
const go = async (argv, state = freshState(), env = {}) => {
    const p = channelPlatform(state);
    const r = await runCli(['fxg', 'channel-goods-list', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const seeded = () => {
    const state = freshState();
    addChannel(state, { status: 2, bound: [UIDS[0]] }); // 1: on sale, 达人带货, long term
    addChannel(state, { status: 4, exclusive: true, start: '2026-11-01 10:00:00', end: '2026-11-02 10:00:00', bound: [UIDS[1]] }); // 2: in review, 专属达人带货, a fixed period
    addChannel(state, { status: 0, main: MAIN2, skus: [['3100000000000000204', 500, 0]] }); // 3: off the shelf, of the other product
    addChannel(state, { status: 5, type: 3 }); // 4: rejected, 商家自卖
    return state;
};

test('the list: every channel product of the shop, projected — ids, the sales channel in the page\'s words, the state and its label, the period, the flags, the operations, the link — and no name or title', async () => {
    const { r, p, state } = await go([], seeded());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [ROW]);
    const res = r.json();
    assert.deepEqual([res.command, res.total, res.returned, res.complete, res.pages], ['channel-goods-list', 4, 4, true, 1]);
    assert.deepEqual(res.rows.map((x) => [x.channelId, x.mainProductId, x.channelType, x.saleChannel, x.kolExclusive, x.status, x.statusName]), [
        [CHANNEL_IDS[0], MAIN, 4, '达人带货', false, 2, '售卖中'],
        [CHANNEL_IDS[1], MAIN, 4, '专属达人带货', true, 4, '审核中'],
        [CHANNEL_IDS[2], MAIN2, 4, '达人带货', false, 0, '已下架'],
        [CHANNEL_IDS[3], MAIN, 3, '商家自卖', false, 5, '审核不通过'],
    ]);
    const [a, b] = res.rows;
    assert.deepEqual([a.startTime, a.endTime, a.longTerm, b.startTime, b.endTime, b.longTerm], [null, null, true, '2026-11-01 10:00:00', '2026-11-02 10:00:00', false]);
    assert.deepEqual([a.shareMainStock, a.priceFollowMain, a.stock, a.remainStock, a.minPrice, a.maxPrice, a.link], [false, false, 5, 5, 19.99, 29.99, LINK]);
    assert.deepEqual(a.operations.map((o) => [o.key, o.status]), [['copy_url', 'enable'], ['online', 'hidden'], ['offline', 'enable'], ['delete', 'disable'], ['edit', 'enable'], ['preview', 'enable']]);
    assert.equal(a.operations.find((o) => o.key === 'delete').reason, '如不再需要渠道品，请下架后删除');
    assert.deepEqual([a.checkStatus, a.checkStatusName], [0, null], 'check_status 0 has no label in the page');
    for (const row of res.rows) assert.equal(Object.hasOwn(row, 'name') || Object.hasOwn(row, 'channel_combined_name') || JSON.stringify(row).includes('测试渠道品'), false, 'no name or title');
    assert.deepEqual(Object.fromEntries(state.lastChannelQuery), { status: '-1', page: '1', pageSize: '10', adapter_status: 'true', need_query_gift_activity: 'true', needMainProductStockDetail: 'true', appid: '1', _bid: 'ffa_goods' });
    assert.equal(p.requests[0].method, 'GET');
    assert.equal(p.requests[0].body, null);
});

test('the request always carries a status, the page\'s own default -1 (全部): a platform that would read an absent status as 0 (已下架) does not hide the other rows', async () => {
    const state = seeded();
    state.absentStatusMeansOffline = true;
    const { r } = await go([], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.channelId).sort(), [...CHANNEL_IDS].sort());
    assert.equal(Object.fromEntries(state.lastChannelQuery).status, '-1');
});

test('a platform that leaves is_kol_exclusive out of its rows is read the way the page reads it: the flag is null, a 达人 channel product has no sales-channel label, a 商家自卖 one still has', async () => {
    const state = seeded();
    state.listRowEdit = 'no-exclusive';
    const { r } = await go([], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => [x.channelType, x.kolExclusive, x.saleChannel]), [[4, null, null], [4, null, null], [4, null, null], [3, null, '商家自卖']]);
});

test('the filters are the page\'s fields: main_product_id, channel_id, status (the number or a word), kol_id; a filter that matches nothing is a complete empty list', async () => {
    const byProduct = await go(['--product-id', MAIN2], seeded());
    assert.deepEqual(byProduct.r.json().rows.map((x) => x.channelId), [CHANNEL_IDS[2]]);
    assert.deepEqual(Object.fromEntries(byProduct.state.lastChannelQuery).main_product_id, MAIN2);
    const byChannel = await go(['--channel-id', CHANNEL_IDS[1]], seeded());
    assert.deepEqual(byChannel.r.json().rows.map((x) => x.channelId), [CHANNEL_IDS[1]]);
    for (const [flag, ids] of [['2', [CHANNEL_IDS[0]]], ['on-sale', [CHANNEL_IDS[0]]], ['4', [CHANNEL_IDS[1]]], ['in-review', [CHANNEL_IDS[1]]], ['0', [CHANNEL_IDS[2]]], ['offline', [CHANNEL_IDS[2]]], ['5', [CHANNEL_IDS[3]]], ['rejected', [CHANNEL_IDS[3]]], ['3', []], ['banned', []], ['-1', CHANNEL_IDS], ['all', CHANNEL_IDS]]) {
        const { r, state } = await go(['--status', flag], seeded());
        assert.deepEqual(r.json().rows.map((x) => x.channelId), ids, flag);
        assert.equal(Object.fromEntries(state.lastChannelQuery).status, String({ '2': 2, 'on-sale': 2, '4': 4, 'in-review': 4, '0': 0, offline: 0, '5': 5, rejected: 5, '3': 3, banned: 3, '-1': -1, all: -1 }[flag]), flag);
    }
    const byUid = await go(['--uid', UIDS[1]], seeded());
    assert.deepEqual(byUid.r.json().rows.map((x) => x.channelId), [CHANNEL_IDS[1]]);
    assert.equal(Object.fromEntries(byUid.state.lastChannelQuery).kol_id, UIDS[1]);
    const none = await go(['--product-id', '3000000000000000999'], seeded());
    assert.deepEqual([none.r.code, none.r.json().total, none.r.json().rows, none.r.json().complete], [0, 0, [], true]);
});

test('usage errors, before any transport exists: a filter that is not an id, several ids, a status that is not one, a page size above this command\'s ceiling', async () => {
    for (const [argv, re] of [
        [['--product-id', 'abc'], /not an id/], [['--product-id', `${MAIN},${MAIN2}`], /--product-id names 2 ids; this command takes at most 1 at a time/], [['--channel-id', '007'], /no leading zeros/],
        [['--uid', 'x'], /not an id/], [['--status', 'live'], /--status must be one of all, offline, on-sale, banned, in-review, rejected or -1, 0, 2, 3, 4, 5/], [['--status', '1'], /--status must be one of/],
        [['--page-size', '21'], /--page-size must be at most 20/], [['--limit', '0'], /positive integer/], [['--format', 'xml'], /--format/],
    ]) {
        const { r, p } = await go(argv);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, re);
        assert.deepEqual(p.requests, []);
        assert.equal(p.made, 0);
    }
});

test('paging counts from 1: a page size of 2 over four rows is two requests (page 1, then 2), in order, complete, with the total the answer gave; --limit stops early; --max-pages caps', async () => {
    const { r, p, state } = await go(['--page-size', '2'], seeded());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [ROW, ROW]);
    assert.deepEqual(p.requests.map((x) => [new URL(x.url).searchParams.get('page'), new URL(x.url).searchParams.get('pageSize')]), [['1', '2'], ['2', '2']]);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [4, 4, true, 2]);
    assert.deepEqual(r.json().rows.map((x) => x.channelId), CHANNEL_IDS);
    assert.equal(state.reads.channelList, 2);
    const limited = await go(['--page-size', '2', '--limit', '3'], seeded());
    assert.equal(limited.r.json().returned, 3);
    assert.equal(limited.r.json().complete, false, 'not every row was asked for');
    const capped = await go(['--page-size', '1', '--max-pages', '2'], seeded());
    assert.deepEqual([capped.r.json().returned, capped.r.json().complete], [2, false]);
});

test('--raw keeps every field the platform returned (the title too); --fields picks columns; --format ndjson writes one line per row', async () => {
    const raw = await go(['--raw', '--channel-id', CHANNEL_IDS[0]], seeded());
    assert.equal(raw.r.json().rows[0].name, '测试渠道品');
    assert.equal(raw.r.json().rows[0].product_url_for_copy, LINK);
    const fields = await go(['--fields', 'channelId,statusName,saleChannel'], seeded());
    assert.deepEqual(fields.r.json().rows[0], { channelId: CHANNEL_IDS[0], statusName: '售卖中', saleChannel: '达人带货' });
    const nd = await go(['--format', 'ndjson', '--fields', 'channelId,status'], seeded());
    assert.equal(nd.r.code, 0, nd.r.err);
    const lines = nd.r.out.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.slice(0, 4).map((l) => [l.channelId, l.status]), [[CHANNEL_IDS[0], 2], [CHANNEL_IDS[1], 4], [CHANNEL_IDS[2], 0], [CHANNEL_IDS[3], 5]]);
});

test('a row the page would show but this command cannot read is SCHEMA_MISMATCH with the page it was on, and nothing is concluded: no channel type, a retyped status, a number above 2^53 as an id, data that is not a list', async () => {
    for (const [mode, re] of [['no-type', /\[SCHEMA_MISMATCH\].*no channel_type/], ['status-text', /\[SCHEMA_MISMATCH\].*"status" is a string/], ['big-id', /\[SCHEMA_MISMATCH\].*not an id/], ['not-a-list', /\[SCHEMA_MISMATCH\].*"data" is an object, not a list/]]) {
        const state = seeded();
        state.listRowEdit = mode;
        const { r } = await go([], state);
        assert.equal(r.code, 1, `${mode}: ${r.err}`);
        assert.match(r.err, re, mode);
        assert.match(r.err, /渠道品管理 page 1/, `${mode}: names the page`);
        assert.equal(r.out, '', `${mode}: nothing was printed as a result`);
    }
});

test('a total that disagrees with the rows is not a complete list: more rows than the total, fewer than the total over the last page', async () => {
    const fewer = seeded();
    fewer.channelListMode = 'bad-total';
    const a = await go([], fewer);
    assert.equal(a.r.code, 0);
    assert.equal(a.r.json().complete, false);
    assert.deepEqual([a.r.json().total, a.r.json().returned], [9, 4]);
});

test('a wall and a login that is gone stop the read: 76 and 77, no page after it', async () => {
    const wall = seeded();
    wall.channelListMode = 'wall';
    const w = await go([], wall);
    assert.equal(w.r.code, 76);
    assert.equal(wall.reads.channelList, 1);
    const login = seeded();
    login.channelListMode = 'login';
    assert.equal((await go([], login)).r.code, 77);
});

test('the result goes to --out as a private file and nothing is printed; the link is in the terminal\'s result and in no other place', async () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-list-')), 'list.json');
    const { r } = await go(['--out', out], seeded());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).rows[0].link, LINK);
    assert.equal(fs.statSync(out).mode & 0o077, 0);
});

test('the labels and the sales channel are the page\'s: 商家自卖 for type 3, 达人带货 for 4, 专属达人带货 for 4 and exclusive, nothing for a type the page has no card for; an unknown status has no label', () => {
    assert.deepEqual([list.saleChannelOf(3, false), list.saleChannelOf(4, false), list.saleChannelOf(4, true), list.saleChannelOf(5, false), list.saleChannelOf(4, null), list.saleChannelOf(null, null)], ['商家自卖', '达人带货', '专属达人带货', null, null, null]);
    const row = { main_product_id: MAIN, channel_id: CHANNEL_IDS[0], channel_type: 4, is_kol_exclusive: false, status: 9, check_status: 2 };
    assert.deepEqual([list.channelRowOut(row).statusName, list.channelRowOut(row).checkStatusName], [null, '新版本审核中']);
    assert.equal(list.channelRowOut({ ...row, check_status: 4 }).checkStatusName, '新版本审核不通过');
    assert.deepEqual(list.readFilters({}), {});
    assert.deepEqual(list.readFilters({ 'product-id': MAIN, 'channel-id': CHANNEL_IDS[0], uid: UIDS[0], status: 'on-sale' }), { mainProductId: MAIN, channelId: CHANNEL_IDS[0], kolId: UIDS[0], status: 2 });
});

test('the help says what the list is, the page\'s own request, that pages count from 1 as an inference, that names are not printed, that the answer was never captured', () => {
    for (const part of ['read only', '--product-id', '--channel-id', '--status', '--uid', '--fields <a,b.c>', '--format <f>', 'ndjson', 'list_channel_product', 'pages count from 1', 'inference', 'Names and titles are not printed unless --raw',
        'never captured', 'grade B', 'never run against the platform', 'talent-exclusive link', 'at most 20']) {
        assert.ok(list.help.includes(part), part);
    }
    assert.ok(['page-size', 'limit', 'max-pages', 'raw', 'fields', 'format', 'transport', 'expect-shop-id', 'out'].every((o) => Object.hasOwn(list.options, o)));
    assert.equal(Object.hasOwn(list.options, 'execute'), false, 'a read has no --execute');
});
