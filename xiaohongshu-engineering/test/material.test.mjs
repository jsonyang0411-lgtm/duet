// 商品素材 (`material`), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md) and behaving as it was probed to behave: card types 12 and 13 list the
// on-shelf items; has_valid_live_replay / exist_featured_note partition them; whole_keywords takes ids, a comma list and 商家编码; the replay list leaves `liveReplayList` out when the
// number is 0; no key is ever snake_cased by hand. Every value here is invented. Asserted: what is sent (the page's bodies and key order, the signing app), the strict reading, what is
// withheld without --raw, the filters held to totals and rows, the page's gates, the refusals before sending, and that nothing but registered reads goes out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import {
    CARD_TYPE, MATERIAL_PATHS, checkKeyword, checkOrder, featuredBody, keywordTerms, noteCountBody, noteListBody, notesBody, partitionEntry, playbackCountBody, playbackListBody,
    readConfig, readFeatured, readLiveAuth, readNoteLibrary, readNoteList, readPlaybackList, readReplays, readTotal, replaysBody, tabsOf,
} from '../src/ark/material.mjs';
import * as materialCmd from '../src/commands/material.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

// ── the simulated catalogue ──

const P = {
    config: '/api/edith/product/get_common_config', auth: '/api/edith/live/commerce/user/live/auth', v2: '/api/edith/product/search_item_v2', v3: '/api/edith/product/search_item_v3',
    replays: '/api/edith/product/search_live_replay_list', featured: '/api/edith/product/get_featured_notes_by_item_id', notes: '/api/edith/product/search_note',
};
const SELLER = 'SELLER-ID-FAKE-0001';
const LINK = 'https://video.example/fake-replay-1.mp4';
const IMAGE = 'http://img.example/fake-image-1.jpeg';
const NOTE_AUTHOR = 'fake-note-author';
const BASE = 1_791_000_000_000;

/** An item: id, name, 商家编码, creation time (ms), live replays ({id, valid}), featured note count. */
const item = (n, { replays = [], notes = 0, name = `样品商品 ${n}`, article = `ART-${String(n).padStart(4, '0')}`, created = BASE - n * 60_000, on = false } = {}) => ({
    id: `item-${String(n).padStart(6, '0')}`, name, article, created, replays, notes, on,
});
const CATALOGUE = [
    item(1), item(2, { replays: [{ id: 'rp-1', valid: true }], on: true }), item(3, { notes: 2 }), item(4, { replays: [{ id: 'rp-2', valid: false }] }), item(5, { name: 'red cap 样品', notes: 1 }),
];
const validReplays = (it) => it.replays.filter((r) => r.valid);

const v3Row = (it) => ({
    image_descriptions: [], images: [{ path: 'material_space/fake', extension: '.jpeg', width: 10, height: 10, link: IMAGE, size: 1, material_id: 'm-1' }],
    first_buyable_sku_id: `sku-${it.id}`, is_channel: false, source: 1, use_playback: it.on ? 1 : 0, seller_id: SELLER, is_deleted: false, attributes: [],
    live_replay_info: {
        live_replay_list: it.replays.map((r) => ({ replay_id: r.id, replay_url: LINK, video_cover: IMAGE })), has_unread_material: false,
        available_live_replay_list: validReplays(it).map((r) => ({ replay_id: r.id, replay_url: LINK })), available_display_num: validReplays(it).length, auto_update_replay: true, use_playback: it.on,
    },
    item_id: it.id, name: it.name, article_no: it.article, biz_id: 'E_COMMERCE',
});
const v2Row = (it) => ({
    item_id: it.id, item_name: it.name, article_no: it.article, create_time: it.created, seller_id: SELLER, images: [{ link: IMAGE }], product_note_num: 0, order_note_num: 0, is_channel: false,
    ...(it.notes ? { featured_note_count: it.notes, last_featured_note_time: BASE } : {}),
});

const matches = (it, text) => {
    const terms = text.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    return terms.length === 0 || terms.some((t) => it.id === t || it.article === t || it.name.includes(t));
};

/**
 * The platform. cfg: items, flags (configInfo overrides), auth (has_live_auth), ignore (filter names it drops), ignoreOrder, replies, notesByType, noList (drop items), pageCap.
 */
function platform(cfg = {}) {
    const items = cfg.items ?? CATALOGUE;
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `POST ${P.config}`) {
            assert.deepEqual(r.body, {}, 'get_common_config is asked with an empty object');
            return ok({ response: { success: true, msg: '', code: 0 }, configInfo: { VIDEO_REPLAY: 'true', NOTE_MATERIAL: 'true', NOTE_MATERIAL_NORMAL: 'true', SYNC_BATCH_THRESHOLD: '15', MULTI_WAREHOUSE: 'true', ...(cfg.flags ?? {}) } });
        }
        if (key === `GET ${P.auth}`) return ok({ has_live_auth: cfg.auth ?? true });
        const drop = new Set(cfg.ignore ?? []);
        const listPlatform = (card, rowOf, filterKey, test) => {
            const b = r.body;
            let rows = items.filter((it) => (b.search_filter?.[filterKey] === undefined || drop.has(filterKey) ? true : test(it) === b.search_filter[filterKey]));
            if (typeof b.search_filter?.whole_keywords === 'string' && !drop.has('whole_keywords')) rows = rows.filter((it) => matches(it, b.search_filter.whole_keywords));
            const order = (b.search_orders?.[0] ?? b.search_order)?.order ?? 'desc';
            rows = [...rows].sort((x, y) => (order === 'asc' && !cfg.ignoreOrder ? x.created - y.created : y.created - x.created));
            const size = b.page_size;
            assert.ok(Number.isInteger(size) && size >= 1 && size <= (cfg.pageCap ?? 100), `page_size ${size}`);
            const page = b.page_no ?? 1;
            const slice = rows.slice((page - 1) * size, page * size).map(rowOf);
            return ok({ ...(card === 12 ? { response: { success: true, code: 200 } } : {}), total: rows.length, ...(cfg.noList ? {} : { items: slice }), item_ids: slice.map((x) => x.item_id) });
        };
        if (key === `POST ${P.v3}`) {
            assert.equal(r.body.card_type, 13, 'search_item_v3 asks for card type 13');
            return listPlatform(13, v3Row, 'has_valid_live_replay', (it) => validReplays(it).length > 0);
        }
        if (key === `POST ${P.v2}`) {
            assert.equal(r.body.search_filter.card_type, 12, 'the material list asks for card type 12');
            return listPlatform(12, v2Row, 'exist_featured_note', (it) => it.notes > 0);
        }
        const target = items.find((it) => it.id === (r.body?.itemId ?? r.body?.item_id));
        if (key === `POST ${P.replays}`) {
            assert.deepEqual(Object.keys(r.body).sort(), ['itemId', 'replayTypes'], 'the replay list is asked in camelCase');
            const n = (cfg.replayNumber ?? ((target?.replays.length) ?? 0));
            if (cfg.omitList) return ok({ liveReplayNumber: n });
            return ok(n === 0 ? { liveReplayNumber: 0 } : { liveReplayNumber: n, liveReplayList: (target?.replays ?? []).map((x) => ({ replayId: x.id, replayUrl: LINK, videoCover: IMAGE })) });
        }
        if (key === `POST ${P.featured}`) {
            assert.deepEqual(Object.keys(r.body), ['item_id']);
            return ok({ note_list: Array.from({ length: target?.notes ?? 0 }, (_, i) => ({ note_id: `note-${i + 1}`, note_type: 1, author: NOTE_AUTHOR, title: '样品笔记' })) });
        }
        if (key === `POST ${P.notes}`) {
            assert.deepEqual(Object.keys(r.body), ['item_id', 'note_type']);
            const list = (cfg.notesByType ?? { 1: 2, 2: 0, 3: 1 })[r.body.note_type] ?? 0;
            return ok({ note_list: Array.from({ length: list }, (_, i) => ({ note_id: `lib-${r.body.note_type}-${i + 1}`, author: NOTE_AUTHOR })), total: list });
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(materialCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(materialCmd, platform, opts, cfg, check);
const paths = (h) => h.seen.map((x) => `${x.method} ${x.pathname.replace('/api/edith/', '')}`);
const everything = (r) => JSON.stringify(r);

// ════════ the pure parts ════════

test('the requests: the page\'s keys in snake_case and in its order, only the filters given', () => {
    assert.equal(JSON.stringify(playbackListBody({ page: 1, size: 20 })),
        '{"page_no":1,"page_size":20,"card_type":13,"search_filter":{"whole_keywords":""},"search_orders":[{"sort_field":"create_time","order":"desc"}]}', 'the page\'s own first request');
    assert.deepEqual(playbackListBody({ page: 2, size: 5, keyword: 'a,b', replay: false, order: 'asc' }), {
        page_no: 2, page_size: 5, card_type: 13, search_filter: { whole_keywords: 'a,b', has_valid_live_replay: false }, search_orders: [{ sort_field: 'create_time', order: 'asc' }],
    });
    assert.equal(JSON.stringify(noteListBody({ page: 1, size: 20 })),
        '{"page_no":1,"page_size":20,"search_order":{"sort_field":"create_time","order":"desc"},"search_filter":{"whole_keywords":"","card_type":12},"search_item_detail_option":{"with_featured_note_info":true}}');
    assert.deepEqual(Object.keys(noteListBody({ related: true }).search_filter), ['whole_keywords', 'exist_featured_note', 'card_type'], 'the filter keys keep the page\'s order');
    assert.equal(noteListBody({ sort: 'latest_feature_note_bind_time', order: 'asc' }).search_order.sort_field, 'latest_feature_note_bind_time');
    assert.equal(JSON.stringify(noteCountBody({ related: false })), '{"page_size":1,"search_filter":{"card_type":12,"exist_featured_note":false}}', 'the 精选笔记 diagnosis request');
    assert.equal(JSON.stringify(playbackCountBody({ replay: false })), '{"page_size":1,"card_type":13,"search_filter":{"has_valid_live_replay":false}}', 'the 直播切片 diagnosis request');
    assert.equal(JSON.stringify(playbackCountBody()), '{"page_size":1,"card_type":13}');
    assert.deepEqual(replaysBody('item-000001'), { itemId: 'item-000001', replayTypes: [1, 2] });
    assert.deepEqual(featuredBody('item-000001'), { item_id: 'item-000001' });
    assert.deepEqual(notesBody('item-000001', 2), { item_id: 'item-000001', note_type: 2 });
    assert.equal(CARD_TYPE.note, 12);
    assert.equal(CARD_TYPE.playback, 13);
});

test('the requests refuse what the platform would silently drop or mis-answer, before anything is sent', () => {
    for (const page of [0, -1, 1.5, '1', null]) assert.throws(() => playbackListBody({ page }), usage, String(page));
    for (const size of [0, 101, 2.5, '20']) assert.throws(() => noteListBody({ size }), usage, String(size));
    for (const order of ['ASC', 'ascend', 'up', '', null]) assert.throws(() => playbackListBody({ order }), usage, String(order));
    assert.throws(() => noteListBody({ sort: 'update_time' }), usage);
    assert.throws(() => notesBody('item-000001', 4), usage);
    assert.throws(() => notesBody('item-000001', '0'), usage);
    for (const id of ['', 'a b', 'x', '../etc', 'ITEM;DROP']) assert.throws(() => replaysBody(id), usage, id);
});

test('the gray switches: true, false or none; any other text is a changed answer; both tabs gone means the page leaves', () => {
    const r = readConfig({ configInfo: { VIDEO_REPLAY: 'true', NOTE_MATERIAL: 'false', MULTI_WAREHOUSE: 'true' } });
    assert.deepEqual(r.flags, { VIDEO_REPLAY: true, NOTE_MATERIAL: false, NOTE_MATERIAL_NORMAL: null });
    assert.equal(r.switchesInAnswer, 3);
    assert.equal('MULTI_WAREHOUSE' in r.flags, false, 'the other pages\' switches are not returned');
    assert.throws(() => readConfig({ configInfo: { VIDEO_REPLAY: 'yes' } }), mismatch);
    assert.throws(() => readConfig({ configInfo: { VIDEO_REPLAY: true } }), mismatch, 'a boolean is not the platform\'s text');
    for (const bad of [null, {}, { configInfo: null }, { configInfo: [] }, { configInfo: 'x' }]) assert.throws(() => readConfig(bad), mismatch, JSON.stringify(bad));
    const t = tabsOf({ VIDEO_REPLAY: false, NOTE_MATERIAL: null, NOTE_MATERIAL_NORMAL: true });
    assert.equal(t.tabs.playback.available, false);
    assert.equal(t.tabs.note.available, true, 'a missing switch is not a "false": the tab is read and the switch said to be missing');
    assert.equal(t.pageOpens, true);
    assert.equal(tabsOf({ VIDEO_REPLAY: false, NOTE_MATERIAL: false }).pageOpens, false);
});

test('the live permission needs a boolean has_live_auth', () => {
    assert.deepEqual(readLiveAuth({ has_live_auth: false }), { hasLiveAuth: false });
    for (const bad of [{}, { liveAuth: true }, { has_live_auth: 'true' }, null, { has_live_auth: null }]) assert.throws(() => readLiveAuth(bad), mismatch, JSON.stringify(bad));
});

test('the 直播切片 rows: every part of live_replay_info is required, the zero and false ones too; nothing but the page\'s facts is returned', () => {
    const rows = [v3Row(CATALOGUE[1]), v3Row(CATALOGUE[0])];
    const out = readPlaybackList({ total: 7, items: rows, item_ids: rows.map((r) => r.item_id) }, { size: 20 });
    assert.equal(out.total, 7);
    assert.deepEqual(out.rows[0], {
        itemId: 'item-000002', name: '样品商品 2', articleNo: 'ART-0002', usePlayback: true, autoUpdateReplay: true, availableDisplayNum: 1, replayCount: 1, availableReplayCount: 1,
        hasUnreadMaterial: false, isChannel: false,
    });
    const text = JSON.stringify(out.rows);
    for (const secret of [SELLER, LINK, IMAGE]) assert.equal(text.includes(secret), false, `${secret} is not in the rows`);
    assert.equal(out.raw[0].seller_id, SELLER, 'the platform\'s row is kept for --raw');
    const without = (path, ...keys) => {
        const r = structuredClone(rows[0]);
        let o = r;
        for (const k of path) o = o[k];
        for (const k of keys) delete o[k];
        return r;
    };
    const asked = (row) => ({ total: 1, items: [row], item_ids: [row.item_id] });
    for (const k of ['use_playback', 'auto_update_replay', 'has_unread_material', 'available_display_num', 'live_replay_list', 'available_live_replay_list']) {
        assert.throws(() => readPlaybackList(asked(without(['live_replay_info'], k)), { size: 20 }), mismatch, k);
    }
    assert.throws(() => readPlaybackList(asked(without([], 'live_replay_info')), { size: 20 }), mismatch);
    assert.throws(() => readPlaybackList(asked(without([], 'item_id')), { size: 20 }), mismatch);
});

test('the row\'s own use_playback must agree with live_replay_info.use_playback: a disagreement is reported', () => {
    const row = { ...v3Row(CATALOGUE[0]), use_playback: 1 };
    const out = readPlaybackList({ total: 1, items: [row], item_ids: [row.item_id] }, { size: 20 });
    assert.equal(out.problems.length, 1);
    assert.match(out.problems[0], /use_playback 1 disagrees/);
    const same = readPlaybackList({ total: 1, items: [v3Row(CATALOGUE[1])], item_ids: ['item-000002'] }, { size: 20 });
    assert.deepEqual(same.problems, []);
});

test('a list answer must be one consistent page: total, items, item_ids in order, no more rows than asked, no repeat', () => {
    const rows = CATALOGUE.slice(0, 3).map(v3Row);
    const good = { total: 5, items: rows, item_ids: rows.map((r) => r.item_id) };
    assert.equal(readPlaybackList(good, { size: 3 }).rows.length, 3);
    const bad = [
        { ...good, total: undefined }, { ...good, total: -1 }, { ...good, total: '5' }, { ...good, items: undefined }, { ...good, item_ids: undefined },
        { ...good, item_ids: [...good.item_ids].reverse() }, { ...good, item_ids: good.item_ids.slice(0, 2) }, { ...good, items: [...rows, rows[0]], item_ids: [...good.item_ids, rows[0].item_id] }, null, [],
    ];
    for (const b of bad) assert.throws(() => readPlaybackList(b, { size: 3 }), mismatch, JSON.stringify(b)?.slice(0, 50));
    assert.throws(() => readPlaybackList(good, { size: 2 }), mismatch, 'more rows than the page size asked: the platform ignored page_size');
    assert.equal(readTotal({ total: 0, items: [], item_ids: [] }, 'x'), 0, 'an empty answer has its lists present and empty');
    assert.throws(() => readTotal({ total: 3, items: rows.slice(0, 2), item_ids: rows.slice(0, 2).map((r) => r.item_id) }, 'x'), mismatch, 'a count query asks for one row');
    assert.throws(() => readTotal({ items: [], item_ids: [] }, 'x'), mismatch, 'a missing total is not 0');
});

test('the 精选笔记 rows: the counts the page\'s columns read are validated when present and null when not', () => {
    const rows = [v2Row(CATALOGUE[2]), v2Row(CATALOGUE[0])];
    const out = readNoteList({ response: { success: true }, total: 2, items: rows, item_ids: rows.map((r) => r.item_id) }, { size: 20 });
    assert.equal(out.rows[0].featuredNoteCount, 2);
    assert.equal(out.rows[0].lastFeaturedNoteTime, BASE);
    assert.equal(out.rows[1].featuredNoteCount, null, 'no featured_note_count on the row: unknown, not 0');
    assert.equal(out.rows[1].lastFeaturedNoteTime, null);
    assert.equal(out.rows[1].createTime, CATALOGUE[0].created);
    assert.equal(JSON.stringify(out.rows).includes(SELLER), false);
    for (const over of [{ featured_note_count: -1 }, { featured_note_count: 'two' }, { product_note_num: 1.5 }, { create_time: 'yesterday' }, { last_featured_note_time: 'x' }]) {
        const row = { ...v2Row(CATALOGUE[0]), ...over };
        assert.throws(() => readNoteList({ total: 1, items: [row], item_ids: [row.item_id] }, { size: 20 }), mismatch, JSON.stringify(over));
    }
});

test('one item\'s lists: a missing replay list is an empty one only when the number says 0; the others carry their lists', () => {
    assert.deepEqual(readReplays({ liveReplayNumber: 0 }), { total: 0, listed: 0, rows: [], listPresent: false, problems: [] });
    assert.equal(readReplays({ liveReplayNumber: 2, liveReplayList: [{}, {}] }).listed, 2);
    assert.equal(readReplays({ liveReplayNumber: 0, liveReplayList: [] }).listPresent, true);
    assert.deepEqual(readReplays({ liveReplayNumber: 1, liveReplayList: [{}, {}] }).problems.length, 1, 'more entries than the number says is reported');
    for (const bad of [{ liveReplayNumber: 3 }, {}, { liveReplayNumber: '0' }, { liveReplayNumber: 0, liveReplayList: 'x' }, null]) assert.throws(() => readReplays(bad), mismatch, JSON.stringify(bad));
    assert.equal(readFeatured({ note_list: [{}, {}] }).count, 2);
    for (const bad of [{}, { note_list: null }, null]) assert.throws(() => readFeatured(bad), mismatch);
    assert.equal(readNoteLibrary({ note_list: [], total: 0 }).total, 0);
    assert.equal(readNoteLibrary({ note_list: [{}, {}], total: 1 }).problems.length, 1);
    for (const bad of [{ note_list: [] }, { total: 0 }, { note_list: [], total: -1 }]) assert.throws(() => readNoteLibrary(bad), mismatch, JSON.stringify(bad));
});

test('the keyword is held to id, 商家编码 and name — and only ever partial', () => {
    assert.deepEqual(keywordTerms('a, b，c ,, '), ['a', 'b', 'c']);
    const rows = [{ itemId: 'item-1', articleNo: 'ART-1', name: 'Red Cap' }, { itemId: 'item-2', articleNo: 'ART-2', name: null }, { itemId: 'item-3', articleNo: '', name: 'blue' }];
    const e = checkKeyword(rows, 'item-1,ART-2,red cap');
    assert.equal(e.rows_checked, 2, 'item-1 by id (and name), item-2 by 商家编码; the third matches no term');
    assert.equal(e.rows_unverifiable, 1);
    assert.equal(e.verdict, 'partial');
    assert.equal(e.strength, 'partial');
    assert.equal(checkKeyword([], 'x').verdict, 'unverified', 'an empty answer cannot tell an ignored filter from no match');
    assert.equal(checkKeyword(rows.slice(0, 1), 'item-1').verdict, 'partial', 'even when every row matches: the platform matches more than this can see');
});

test('the order is held to the field of the rows; a break is an error, a missing field or one row is unverified', () => {
    const rows = (...ts) => ts.map((createTime, i) => ({ itemId: `i${i}`, createTime }));
    assert.equal(checkOrder(rows(5, 4, 4, 1), { field: 'createTime', order: 'desc', label: 'create_time' }).verdict, 'verified', 'ties are not a break');
    assert.equal(checkOrder(rows(1, 2, 2, 5), { field: 'createTime', order: 'asc', label: 'create_time' }).verdict, 'verified');
    assert.throws(() => checkOrder(rows(5, 6), { field: 'createTime', order: 'desc', label: 'create_time' }), mismatch);
    assert.throws(() => checkOrder(rows(6, 5), { field: 'createTime', order: 'asc', label: 'create_time' }), mismatch);
    assert.equal(checkOrder(rows(5), { field: 'createTime', order: 'desc', label: 'create_time' }).verdict, 'unverified', 'one row shows no order');
    assert.equal(checkOrder([], { field: 'createTime', order: 'desc', label: 'create_time' }).verdict, 'unverified');
    const none = checkOrder([{ itemId: 'a' }, { itemId: 'b' }], { field: 'createTime', order: 'desc', label: 'create_time' });
    assert.equal(none.verdict, 'unverified');
    assert.equal(none.unverifiable[0].reason, 'field_missing');
    const mixed = checkOrder([{ createTime: 3 }, { itemId: 'x' }, { createTime: 2 }], { field: 'createTime', order: 'desc', label: 'create_time' });
    assert.equal(mixed.verdict, 'partial', 'a row without the field is not checked on it');
});

test('a boolean filter is held to the platform\'s own totals: the two sides must add up to all', () => {
    const base = { filter: 'replay', asked: 'none', rule: 'r', rows: 3 };
    const yes = partitionEntry({ ...base, filtered: 4, complement: 1, all: 5 });
    assert.equal(yes.totalCheck.agree, true);
    assert.equal(yes.verdict, 'partial');
    assert.equal(yes.rows_unverifiable, 3, 'no row field says it');
    const no = partitionEntry({ ...base, filtered: 5, complement: 5, all: 5 });
    assert.equal(no.totalCheck.agree, false, 'a platform that ignored the filter answers all for both sides');
    assert.equal(no.verdict, 'unverified');
    assert.equal(partitionEntry({ ...base, filtered: 0, complement: 0, all: 0, rows: 0 }).totalCheck.agree, true);
});

// ════════ the command ════════

test('the default run asks the page\'s five reads in its order and returns the facts without the platform\'s rows', async () => {
    const { h, r } = await runWith({});
    assert.deepEqual(paths(h), [`POST product/get_common_config`, `GET live/commerce/user/live/auth`, `POST product/search_item_v2`, `POST product/search_item_v3`, `POST product/search_item_v3`]);
    assert.deepEqual(h.seen[2].body, { page_size: 1, search_filter: { card_type: 12, exist_featured_note: false } });
    assert.deepEqual(h.seen[3].body, { page_size: 1, card_type: 13, search_filter: { has_valid_live_replay: false } });
    assert.equal(h.seen[4].rawBody, '{"page_no":1,"page_size":20,"card_type":13,"search_filter":{"whole_keywords":""},"search_orders":[{"sort_field":"create_time","order":"desc"}]}');
    assert.equal(r.page.pageOpens, true);
    assert.deepEqual(r.page.switches, { VIDEO_REPLAY: true, NOTE_MATERIAL: true, NOTE_MATERIAL_NORMAL: true });
    assert.equal(r.overview.liveAuth.hasLiveAuth, true);
    assert.match(r.overview.liveAuth.note, /liveAuth/);
    assert.equal(r.overview.diagnosis.playback.itemsWithoutValidReplay, 4, 'items 1, 3, 4 (an expired replay) and 5 have no valid replay');
    assert.equal(r.overview.diagnosis.note.itemsWithoutFeaturedNote, 3, 'items 3 and 5 have featured notes');
    assert.equal(r.list.total, 5);
    assert.equal(r.list.read, 5);
    assert.equal(r.list.complete, true);
    assert.equal(r.list.rows.length, 5);
    assert.deepEqual(r.list.rows.map((x) => x.itemId), CATALOGUE.map((x) => x.id), 'newest first');
    assert.equal(r.list.rows[1].usePlayback, true, 'the 回看讲解挂件 is on for item 2');
    assert.equal(r.list.rows[0].usePlayback, false);
    assert.equal(r.list.rows[1].availableReplayCount, 1);
    assert.equal(r.list.rows[3].replayCount, 1, 'an expired replay is in live_replay_list but not in the available list');
    assert.equal(r.list.rows[3].availableReplayCount, 0);
    assert.equal(r.complete, true);
    assert.deepEqual(r.problems, []);
    const diag = r.checks.find((c) => c.name.startsWith('the diagnosis count'));
    assert.equal(diag.ok, true);
    assert.equal(diag.detail.derivedWith, 1);
    const text = everything(r);
    for (const secret of [SELLER, LINK, IMAGE, NOTE_AUTHOR]) assert.equal(text.includes(secret), false, `${secret} is not returned without --raw`);
    assert.ok(r.list.withheld.includes('seller id'));
    assert.equal(r.unseen.length, 2, 'what no row of the account shows is listed');
});

test('--raw returns the platform\'s rows as sent and marks the result sensitive; without it nothing is sensitive', async () => {
    const plain = await runWith({});
    assert.equal(plain.out.sensitive, false);
    const raw = await runWith({ raw: true });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.list.rows[0].seller_id, SELLER);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
    assert.equal((await runWith({ raw: true, view: 'overview' })).out.sensitive, false, 'no rows were returned');
});

test('--view overview asks no list; --view list asks the switches and the list only', async () => {
    const o = await runWith({ view: 'overview' });
    assert.deepEqual(paths(o.h), ['POST product/get_common_config', 'GET live/commerce/user/live/auth', 'POST product/search_item_v2', 'POST product/search_item_v3']);
    assert.equal(o.r.list, undefined);
    const l = await runWith({ view: 'list', 'page-size': '2' });
    assert.deepEqual(paths(l.h), ['POST product/get_common_config', 'POST product/search_item_v3']);
    assert.equal(l.r.overview, undefined);
    assert.equal(l.r.list.rows.length, 2);
    assert.equal(l.r.list.complete, false, 'one page of a longer list');
    assert.equal(l.r.complete, false);
});

test('the 精选笔记 tab: the page\'s request, the featured counts, the order held to create_time', async () => {
    const { h, r } = await runWith({ tab: 'note', view: 'list' });
    assert.equal(h.seen[1].rawBody, '{"page_no":1,"page_size":20,"search_order":{"sort_field":"create_time","order":"desc"},"search_filter":{"whole_keywords":"","card_type":12},"search_item_detail_option":{"with_featured_note_info":true}}');
    assert.deepEqual(r.list.rows.map((x) => x.featuredNoteCount), [null, null, 2, null, 1]);
    const order = r.list.filtersChecked.find((f) => f.filter === 'order');
    assert.equal(order.verdict, 'verified');
    assert.equal(order.rows_checked, 5);
    assert.equal(r.list.label, '精选笔记');
});

test('the 直播切片 rows carry no create_time: the order is reported unverified, not verified', async () => {
    const { r } = await runWith({ view: 'list' });
    const order = r.list.filtersChecked.find((f) => f.filter === 'order');
    assert.equal(order.verdict, 'unverified');
    assert.equal(order.unverifiable[0].reason, 'field_missing');
});

test('--replay none: the two sides are read and must add up; the list total is the diagnosis count', async () => {
    const { h, r } = await runWith({ replay: 'none' });
    const asked = h.seen.filter((x) => x.pathname === P.v3).map((x) => x.body);
    assert.equal(asked[asked.length - 3].search_filter.has_valid_live_replay, false, 'the list');
    assert.deepEqual(asked.slice(-2).map((b) => b.search_filter?.has_valid_live_replay), [true, undefined], 'then the other side and the unfiltered total, page size 1');
    assert.equal(asked.at(-1).page_size, 1);
    const e = r.list.filtersChecked.find((f) => f.filter === 'replay');
    assert.deepEqual(e.totalCheck, { filteredTotal: 4, complementTotal: 1, unfilteredTotal: 5, agree: true });
    assert.equal(e.verdict, 'partial');
    assert.equal(r.list.total, 4);
    assert.equal(r.checks.find((c) => c.name.startsWith('the list of items without')).ok, true);
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.list.rows.map((x) => x.itemId), ['item-000001', 'item-000003', 'item-000004', 'item-000005']);
});

test('--replay has reuses the overview\'s count for the other side (one read fewer)', async () => {
    const withOverview = await runWith({ replay: 'has' });
    const counts = withOverview.h.seen.filter((x) => x.pathname === P.v3 && x.body.page_size === 1);
    assert.equal(counts.length, 2, 'the diagnosis (the other side, shared) and the unfiltered total');
    assert.equal(withOverview.r.list.total, 1);
    assert.equal(withOverview.r.list.filtersChecked.find((f) => f.filter === 'replay').totalCheck.agree, true);
    const listOnly = await runWith({ replay: 'has', view: 'list' });
    assert.equal(listOnly.h.seen.filter((x) => x.pathname === P.v3 && x.body.page_size === 1).length, 2, 'without the overview the other side is read too');
});

test('a platform that ignores the filter is caught by the totals: nothing adds up, the run is not complete', async () => {
    const { r } = await runWith({ replay: 'none' }, { ignore: ['has_valid_live_replay'] });
    const e = r.list.filtersChecked.find((f) => f.filter === 'replay');
    assert.equal(e.totalCheck.agree, false);
    assert.equal(e.verdict, 'unverified');
    assert.ok(r.problems.some((p) => /do not add up/.test(p)));
    assert.equal(r.complete, false);
});

test('--related no on the note tab: the same totals check, with exist_featured_note', async () => {
    const { h, r } = await runWith({ tab: 'note', related: 'no', view: 'list' });
    const counts = h.seen.filter((x) => x.pathname === P.v2).map((x) => x.body).filter((b) => b.page_size === 1);
    assert.deepEqual(counts.map((b) => b.search_filter.exist_featured_note), [true, undefined]);
    const e = r.list.filtersChecked.find((f) => f.filter === 'related');
    assert.deepEqual(e.totalCheck, { filteredTotal: 3, complementTotal: 2, unfilteredTotal: 5, agree: true }, 'three items have no featured note, two have: 3 + 2 = 5');
    assert.equal(e.verdict, 'partial');
    assert.deepEqual(r.list.rows.map((x) => x.itemId), ['item-000001', 'item-000002', 'item-000004']);
});

test('the keyword: sent as the page sends it, held to the rows, partial', async () => {
    const { h, r } = await runWith({ keyword: 'item-000002,ART-0003', view: 'list' });
    assert.equal(h.seen[1].body.search_filter.whole_keywords, 'item-000002,ART-0003');
    assert.deepEqual(r.list.rows.map((x) => x.itemId), ['item-000002', 'item-000003']);
    const e = r.list.filtersChecked.find((f) => f.filter === 'keyword');
    assert.equal(e.rows_checked, 2);
    assert.equal(e.verdict, 'partial');
    const none = await runWith({ keyword: 'no-such-thing-at-all', view: 'list' });
    assert.equal(none.r.list.total, 0);
    assert.equal(none.r.list.filtersChecked.find((f) => f.filter === 'keyword').verdict, 'unverified');
    const ignored = await runWith({ keyword: 'item-000002', view: 'list' }, { ignore: ['whole_keywords'] });
    const k = ignored.r.list.filtersChecked.find((f) => f.filter === 'keyword');
    assert.equal(k.rows_unverifiable, 4, 'four rows the keyword cannot explain are listed, not hidden');
});

test('a platform that ignores the sort is an error, not a different list', async () => {
    await failsWith({ order: 'asc', view: 'list', tab: 'note' }, { ignoreOrder: true }, mismatch);
    const { r } = await runWith({ order: 'asc', view: 'list', tab: 'note' });
    assert.deepEqual(r.list.rows.map((x) => x.itemId), [...CATALOGUE].reverse().map((x) => x.id));
    assert.equal(r.list.filtersChecked.find((f) => f.filter === 'order').verdict, 'verified');
});

test('--sort bind-time is sent, and held to last_featured_note_time (only the rows that have one can be)', async () => {
    const { h, r } = await runWith({ tab: 'note', sort: 'bind-time', view: 'list' });
    assert.equal(h.seen[1].body.search_order.sort_field, 'latest_feature_note_bind_time');
    const order = r.list.filtersChecked.find((f) => f.filter === 'order');
    assert.equal(order.rows_checked, 2, 'the two rows that have a featured note carry a time and are compared');
    assert.equal(order.rows_unverifiable, 3, 'the three that have none carry no time: not checked on it');
    assert.equal(order.verdict, 'partial');
    assert.match(order.asked, /latest_feature_note_bind_time/);
});

test('paging: --all reads every page to the total, the page size is the one asked', async () => {
    const many = Array.from({ length: 45 }, (_, i) => item(i + 1));
    const { h, r } = await runWith({ all: true, 'page-size': '20', view: 'list' }, { items: many });
    assert.equal(r.list.read, 45);
    assert.equal(r.list.pages, 3);
    assert.equal(r.list.complete, true);
    assert.deepEqual(h.seen.filter((x) => x.pathname === P.v3).map((x) => x.body.page_no), [1, 2, 3]);
    assert.equal(new Set(r.list.rows.map((x) => x.itemId)).size, 45);
    const capped = await runWith({ 'page-size': '20', pages: '1', view: 'list' }, { items: many });
    assert.equal(capped.r.list.complete, false);
    assert.ok(capped.h.notes.some((n) => /INCOMPLETE/.test(n)));
});

test('the page\'s gates: a tab whose switch is "false" is reported and not asked for; both gone and nothing else is', async () => {
    const off = await runWith({}, { flags: { VIDEO_REPLAY: 'false' } });
    assert.equal(off.r.page.tabs.playback.available, false);
    assert.equal(off.r.list.available, false);
    assert.match(off.r.list.reason, /VIDEO_REPLAY/);
    assert.equal(off.h.seen.some((x) => x.pathname === P.v3), false, 'no 直播切片 request at all, not even the diagnosis count or the permission');
    assert.equal(off.h.seen.some((x) => x.pathname === P.auth), false);
    assert.equal(off.r.overview.diagnosis.playback, undefined);
    assert.equal(off.r.overview.diagnosis.note.itemsWithoutFeaturedNote, 3);
    assert.equal(off.r.complete, true);
    const both = await runWith({}, { flags: { VIDEO_REPLAY: 'false', NOTE_MATERIAL: 'false' } });
    assert.deepEqual(paths(both.h), ['POST product/get_common_config']);
    assert.equal(both.r.page.pageOpens, false);
    const missing = await runWith({ view: 'list' }, { flags: { VIDEO_REPLAY: undefined } });
    assert.equal(missing.r.page.switches.VIDEO_REPLAY, null, 'a missing switch is said to be missing');
    assert.equal(missing.r.list.available, true, 'and the tab is still read');
});

test('without the live permission the page hides the list: said, and the list is still read', async () => {
    const { r } = await runWith({}, { auth: false });
    assert.equal(r.overview.liveAuth.hasLiveAuth, false);
    assert.match(r.overview.liveAuth.pageShows, /申请直播权限/);
    assert.equal(r.list.available, true);
});

test('one item: looked up first, then the two drawers\' reads; the lists are counted and withheld', async () => {
    const { h, r } = await runWith({ item: 'item-000003' });
    assert.deepEqual(paths(h), ['POST product/get_common_config', 'POST product/search_item_v3', 'POST product/search_live_replay_list', 'POST product/get_featured_notes_by_item_id']);
    assert.equal(h.seen[1].body.search_filter.whole_keywords, 'item-000003');
    assert.deepEqual(r.detail.replays, { total: 0, listed: 0, listPresent: false });
    assert.equal(r.detail.featuredNotes.count, 2);
    assert.deepEqual(r.detail.featuredNotes.fieldNames, ['author', 'note_id', 'note_type', 'title']);
    assert.equal(r.detail.featuredNotes.withheld, 2);
    assert.equal(r.detail.featuredNotes.rows, undefined);
    assert.equal(everything(r).includes(NOTE_AUTHOR), false);
    assert.equal(r.complete, true);
});

test('one item with replays: the list is present, counted, and its links stay withheld until --raw', async () => {
    const { r } = await runWith({ item: 'item-000002' });
    assert.equal(r.detail.replays.total, 1);
    assert.equal(r.detail.replays.listPresent, true);
    assert.equal(r.detail.replays.withheld, 1);
    assert.equal(everything(r).includes(LINK), false);
    const raw = await runWith({ item: 'item-000002', raw: true });
    assert.equal(raw.r.detail.replays.rows[0].replayUrl, LINK);
    assert.equal(raw.out.sensitive, true);
});

test('--library reads the candidate library per note type: totals only, never the notes', async () => {
    const { h, r } = await runWith({ item: 'item-000003', library: true });
    assert.deepEqual(h.seen.filter((x) => x.pathname === P.notes).map((x) => x.body.note_type), [1, 2, 3]);
    assert.deepEqual(Object.values(r.detail.library.byType).map((x) => [x.label, x.total]), [['商品笔记', 2], ['晒单笔记', 0], ['普通笔记', 1]]);
    assert.equal(everything(r).includes(NOTE_AUTHOR), false);
});

test('an item that is not on the shelf list is NOT_FOUND and nothing else is asked', async () => {
    const h = await failsWith({ item: 'item-999999' }, {}, (e) => e.code === 'NOT_FOUND');
    assert.deepEqual(paths(h), ['POST product/get_common_config', 'POST product/search_item_v3']);
});

test('an answer that says replays and leaves the list out is a changed answer', async () => {
    await failsWith({ item: 'item-000002' }, { omitList: true }, mismatch);
});

test('a list answer without its list is a changed answer, not an empty shelf', async () => {
    await failsWith({ view: 'list' }, { noList: true }, mismatch);
});

test('the refusals before anything is sent', async () => {
    const cases = [
        [{ tab: 'video' }], [{ view: 'rows' }], [{ order: 'ASC' }], [{ replay: 'yes' }], [{ related: 'has' }], [{ tab: 'note', replay: 'has' }], [{ replay: 'none', related: 'no' }], [{ sort: 'bind-time' }],
        [{ tab: 'note', sort: 'update' }], [{ keyword: '  ' }], [{ view: 'overview', keyword: 'x' }], [{ view: 'overview', 'page-size': '5' }], [{ library: true }], [{ item: 'x' }],
        [{ item: 'item-000001', keyword: 'x' }], [{ item: 'item-000001', view: 'list' }], [{ item: 'item-000001', all: true }], [{ 'page-size': '101' }],
    ];
    for (const [opts] of cases) {
        const h = await failsWith(opts, {}, usage);
        assert.deepEqual(h.seen, [], `nothing sent for ${JSON.stringify(opts)}`);
    }
});

test('only reads are sent: every request is a GET or a registered POST, none is one of the page\'s writes', async () => {
    const all = [
        await runWith({}), await runWith({ tab: 'note', related: 'yes' }), await runWith({ replay: 'has' }), await runWith({ item: 'item-000002', library: true }),
        await runWith({ view: 'list', keyword: 'ART-0001' }),
    ];
    const seen = all.flatMap((x) => x.h.seen);
    assert.ok(seen.length > 20);
    for (const x of seen) assert.equal(isReadRequest(x.method, x.pathname, x.body), true, `${x.method} ${x.pathname}`);
    for (const w of ['edit_live_replay_switch', 'bind_live_replay', 'batch_save_featured_note', 'batch_delete_featured_note']) {
        assert.equal(isReadRequest('POST', `/api/edith/product/${w}`), false, w);
        assert.equal(seen.some((x) => x.pathname.endsWith(w)), false);
    }
    const src = ['../src/commands/material.mjs', '../src/ark/material.mjs'].map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\/\/.*$/gm, ''));
    for (const text of src) {
        for (const w of ['edit_live_replay_switch', 'bind_live_replay', 'batch_save_featured_note', 'batch_delete_featured_note', 'material_space/']) assert.equal(text.includes(w), false, `${w} is not in the code`);
        assert.equal(/transport\.request|callPlatform|writePlatform|\.request\(/.test(text), false, 'the command sends only through readPlatform');
    }
});

test('the signing: every request names itemark, and the registered reads are the page\'s', async () => {
    for (const p of ['/api/edith/product/search_item_v3', '/api/edith/product/get_common_config', '/api/edith/product/search_live_replay_list', '/api/edith/product/search_note']) {
        assert.equal(profileForPath(p).appId, 'itemark', p);
        assert.equal(isReadRequest('POST', p), true, p);
    }
    assert.equal(profileForPath(`/api/edith/live/commerce/user/live/auth`).guessed, true, 'the permission path has no default profile: the command names the app');
    const { h } = await runWith({ tab: 'note' });
    assert.ok(h.seen.length > 0);
    for (const x of h.seen) {
        const names = Object.keys(x.headers ?? {}).map((k) => k.toLowerCase());
        assert.equal(names.includes('x-s'), false, 'over HTTP an XYS app is sent unsigned (its x3 is the page\'s)');
    }
});

test('through the CLI: it is a command, its help names the filters, and a bad option exits 2 without touching the browser', async () => {
    const chrome = await fakeChrome();
    try {
        const help = await cli(['material', '--help'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(help.code, 0);
        for (const word of ['--tab', '--replay', '--related', '--item', '--library', 'ON-SHELF']) assert.ok(help.stdout.includes(word), word);
        const bad = await cli(['material', '--replay', 'maybe'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(bad.code, 2);
        assert.equal(chrome.count(), 0);
    } finally {
        await chrome.close();
    }
});

test('the paths the command uses are the ones registered', () => {
    assert.deepEqual(Object.values(MATERIAL_PATHS).map((p) => p.replace('edith:', '/api/edith')).sort(), Object.values(P).sort());
});

// ════════ edges found by the mutation check ════════

test('a note answer without a data object is a changed answer (the featured list and the library alike); a page size of exactly the cap is accepted', async () => {
    for (const fn of [readFeatured, readNoteLibrary]) assert.throws(() => fn(null), mismatch);
    assert.throws(() => readNoteLibrary({ note_list: [], total: 'x' }), mismatch);
    const cap = await runWith({ view: 'list', 'page-size': '100' });
    assert.equal(cap.h.seen.find((x) => x.pathname === P.v3).body.page_size, 100);
    await assert.rejects(() => runWith({ view: 'list', 'page-size': '101' }), usage);
    await assert.rejects(() => runWith({ view: 'list', 'page-size': '0' }), usage);
});

test('the row\'s own use_playback of 0 against live_replay_info true is a disagreement too', () => {
    const row = { ...v3Row(CATALOGUE[0]), use_playback: 0 };
    row.live_replay_info = { ...row.live_replay_info, use_playback: true };
    const out = readPlaybackList({ total: 1, items: [row], item_ids: [row.item_id] }, { size: 20 });
    assert.equal(out.problems.length, 1);
    assert.match(out.problems[0], /use_playback 0 disagrees/);
});

test('--raw with nothing to return is not sensitive and not warned; rows without --raw are not warned either; a tab whose switch is "false" is not "available" on the item either', async () => {
    const warned = (r) => r.h.notes.some((n) => /\[RAW\]/.test(n));
    const empty = await runWith({ item: CATALOGUE[0].id, raw: true }, {});    // item 1: no replay and no featured note, so nothing is returned whole
    assert.deepEqual([empty.out.sensitive, warned(empty)], [false, false]);
    const full = await runWith({ item: CATALOGUE[2].id, raw: true }, {});     // item 3: two featured notes
    assert.deepEqual([full.out.sensitive, warned(full)], [true, true]);
    const quiet = await runWith({ view: 'list' }, {});
    assert.equal(warned(quiet), false, 'rows were read but --raw was not asked');
    assert.equal(quiet.out.sensitive, false);
    const off = await runWith({ item: CATALOGUE[0].id }, { flags: { NOTE_MATERIAL: 'false' } });
    assert.equal(off.r.detail.featuredNotes.available, false);
});

test('the diagnosis count equal to the list total is within it (no problem); one above is a problem', async () => {
    const none = CATALOGUE.map((it) => ({ ...it, replays: [] }));
    const equal = await runWith({ view: 'all' }, { items: none });
    assert.equal(equal.r.problems.some((p) => /the diagnosis card counts/.test(p)), false);
});
