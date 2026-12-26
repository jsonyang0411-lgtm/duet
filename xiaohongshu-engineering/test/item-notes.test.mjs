// `item-notes` (read) and `item-note-set` (write): one item's 精选笔记 table and 讲解笔记 switch / note, against a simulated platform. The simulated shapes are the page code's fields (no live
// answer of these endpoints has been recorded yet): the config NOTE_MATERIAL, the item's list row, get_featured_notes_by_item_id, search_note, list_item_notes and the three writes.
// Asserted: the page's bodies (snake_case for the featured calls, camelCase for the explainer's), the WHOLE table of a save and the old table in the undo hint, what is read before and
// after, the page's own refusals, notes the 素材库 does not offer, platform answers that are not clean, that titles / covers / tokens / authors never appear without --raw.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    EXPLAINER_PAGE_SIZE, FEATURED_MAX, INVALID_LINK_STATE, MATERIAL_CUT, NOTES_APP, NOTE_PATHS, checkItemId, checkNoteId, checkNoteType, clearBody, explainerBody, explainerGate,
    explainerQuery, featuredBody, featuredGate, judgeExplainer, judgeFeatured, materialBody, materialNeeded, mergeExplainerPages, parseEntries, readExplainerPage, readFeaturedNotes,
    readMaterialNotes, readNoteConfig, readNoteItem, readProductNoteNum, replaceCommand, saveBody,
} from '../src/ark/item-notes.mjs';
import { READ_POSTS, isReadRequest } from '../src/read-guard.mjs';
import { RISK, WRITES, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import * as readCmd from '../src/commands/item-notes.mjs';
import * as setCmd from '../src/commands/item-note-set.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const ITEM = 'I100';
const P = '/api/edith/product/';
const CONFIG = `${P}get_common_config`;
const LIST = `${P}search_item_v2`;
const FEATURED = `${P}get_featured_notes_by_item_id`;
const MATERIAL = `${P}search_note`;
const SAVE = '/api/edith/batch_save_featured_note';
const CLEAR = `${P}batch_delete_featured_note`;
const EXPLAIN = `${P}list_item_notes`;
const EXPLAIN_SET = `${P}relate_note_to_item`;
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

// what must never be printed without --raw (the sentinels sit in the fields a note row carries besides ids and counts)
const SECRETS = ['SECRET-TITLE', 'SECRET-IMAGE', 'SECRET-TOKEN', 'SECRET-AUTHOR', 'SECRET-ITEM-NAME'];

// ════════ the simulated platform ════════

const itemRow = (o = {}) => ({
    item_id: ITEM, item_freeze: false, deleted: false, is_channel: false, union_type: 0, contains_multi_package: false, is_item_attend_promotion: false, check_status: 1, item_punish_result: 1,
    sku_count: 2, buyable: true, on_shelf_sku_count: 2, min_membership_price: 0, max_membership_price: 0, item_lock_infos: [], product_note_num: 4, item_name: 'SECRET-ITEM-NAME', ...o,
});
/** A row of the table / the material as the platform would send it (snake_case), with the content fields that must stay out. `camel` gives the other casing. */
const noteWire = (n, { camel = false, withType = true } = {}) => {
    const row = {
        note_id: n.noteId, ...(withType ? { note_type: n.noteType } : {}), bind_link_state: n.linkState ?? 1, note_material_type: 1, note_title: 'SECRET-TITLE', note_image: 'https://SECRET-IMAGE',
        xsec_token: 'SECRET-TOKEN', release_time: 1760000000000, engagement: { views: 10, likes: 2, favorites: 1, comments: 0, shares: 0 }, author: { nickname: 'SECRET-AUTHOR' },
    };
    if (!camel) return row;
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]));
};
const t = (id, type = 1, linkState = 1) => ({ noteId: id, noteType: type, linkState });
const explainerRow = (id) => ({ id, title: 'SECRET-TITLE', image: 'https://SECRET-IMAGE', xsec_token: 'SECRET-TOKEN', readNum: 100, likedNum: 7, collectedNum: 3, commentedNum: 1, type: 1, publishTime: 1759000000000, user: 'SECRET-AUTHOR' });

/**
 * One item. `table` the 精选笔记 it has, `material` the 笔记素材库 by type, `explainer` { enable, related, notes: [ids] }. `save`: 'apply' (the table becomes the body's, minus `drop`),
 * 'ignore' (answers ok, changes nothing). `answer` replaces the write's answer. `lag` shows the old table for that many reads after a write. `camel` answers the featured calls in camelCase.
 */
function platform({
    config = {}, item = {}, hideItem = false, table = [], material = {}, explainer = {}, save = 'apply', drop = [], answer, lag = 0, camel = false, listAnswer, featuredAnswer, explainerPages,
    omit = {}, reorder = false,
} = {}) {
    const st = {
        table: table.map((n) => ({ ...n })), old: null, stale: 0, writes: [], reads: [],
        material: { 1: [], 2: [], 3: [], ...material }, explainer: { enable: false, related: null, notes: [], ...explainer },
    };
    const configInfo = { NOTE_MATERIAL: 'true', NOTE_MATERIAL_NORMAL: 'true', SYNC_BATCH_THRESHOLD: '15', ...config };
    const handler = (r) => {
        st.reads.push(r.pathname);
        if (r.pathname === CONFIG) return ok({ response: { success: true, code: 0, msg: '' }, configInfo });
        if (r.pathname === LIST) {
            const asked = r.body.search_filter.item_ids;
            if (listAnswer) return listAnswer;
            return ok({ items: hideItem || !asked.includes(ITEM) ? [] : [itemRow(item)], item_ids: [], total: 1 });
        }
        if (r.pathname === FEATURED) {
            if (featuredAnswer) return featuredAnswer;
            const shown = st.stale > 0 ? st.old : st.table;
            if (st.stale > 0) st.stale -= 1;
            const key = camel ? 'noteList' : 'note_list';
            return ok({ [key]: shown.map((n) => noteWire(n, { camel })) });
        }
        if (r.pathname === MATERIAL) return ok({ [camel ? 'noteList' : 'note_list']: (st.material[r.body.note_type] ?? []).map((n) => noteWire(n, { camel, withType: false })) });
        if (r.pathname === SAVE || r.pathname === CLEAR) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, method: r.method });
            if (answer) return answer;
            if (save === 'apply') {
                st.old = st.table.map((n) => ({ ...n }));
                st.stale = lag;
                st.table = r.pathname === CLEAR ? [] : r.body.notes.filter((n) => !drop.includes(n.note_id)).map((n) => ({ noteId: n.note_id, noteType: n.note_type, linkState: 1 }));
                if (reorder) st.table.sort((x, y) => (x.noteId < y.noteId ? -1 : 1));
            }
            return ok({});
        }
        if (r.pathname === EXPLAIN) {
            const ex = st.explainer;
            const size = Number(r.query.pageSize);
            const no = Number(r.query.pageNo);
            const pages = explainerPages ?? ex.notes;
            const slice = pages.slice((no - 1) * size, no * size);
            const first = no === 1;
            return ok({
                ...(omit.hasMore ? {} : { hasMore: no * size < pages.length }),
                ...(first && !omit.enable ? { enable: ex.enable } : {}),
                ...(first && ex.related ? { relatedNote: explainerRow(ex.related) } : {}),
                ...(omit.notes ? {} : { notes: slice.filter((id) => id !== ex.related).map(explainerRow) }),
            });
        }
        if (r.pathname === EXPLAIN_SET) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, method: r.method });
            if (answer) return answer;
            if (save === 'apply') {
                const ex = st.explainer;
                if (r.body.enable === false) { ex.enable = false; ex.related = null; } else if (r.body.noteIds.length) { ex.enable = true; ex.related = r.body.noteIds[0]; } else { ex.enable = true; ex.related = ex.related ?? ex.notes[0] ?? null; }
            }
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

const run = async (cmd, opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'item-id': ITEM, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const shown = (r) => JSON.stringify(r);
const noSecrets = (r, what = 'result') => { for (const s of SECRETS) assert.equal(shown(r).includes(s), false, `${what} must not carry ${s}`); };
const WHEN = { 'item-id': ITEM, kind: 'featured', execute: true };

// ════════ ids and options ════════

test('checkItemId / checkNoteId / checkNoteType / parseEntries: ids as the platform writes them, the type 1..3, "id" or "id:type", a note given once', () => {
    assert.equal(checkItemId(ITEM), ITEM);
    for (const bad of [undefined, '', 'a b', 'a/b', 7]) assert.throws(() => checkItemId(bad), usage, String(bad));
    assert.equal(checkNoteId('64ab-C_1'), '64ab-C_1');
    for (const bad of [undefined, '', 'a b', '../x']) assert.throws(() => checkNoteId(bad), usage, String(bad));
    assert.deepEqual([checkNoteType(1), checkNoteType('2'), checkNoteType(' 3 ')], [1, 2, 3]);
    for (const bad of [undefined, '', '0', '4', '1.5', 'a', -1]) assert.throws(() => checkNoteType(bad), usage, String(bad));
    assert.deepEqual(parseEntries(['a', 'b:2'], { flag: '--add', typed: true, defaultType: 1 }), [{ noteId: 'a', noteType: 1 }, { noteId: 'b', noteType: 2 }]);
    assert.deepEqual(parseEntries(['a', 'b'], { flag: '--remove', typed: false }), [{ noteId: 'a', noteType: null }, { noteId: 'b', noteType: null }]);
    assert.throws(() => parseEntries(['a'], { flag: '--add', typed: true }), /note type is needed/);
    assert.throws(() => parseEntries(['a:1'], { flag: '--remove', typed: false }), usage);
    assert.throws(() => parseEntries(['a', 'a:2'], { flag: '--add', typed: true, defaultType: 1 }), /given twice/);
    assert.throws(() => parseEntries(['a:1:2'], { flag: '--add', typed: true }), usage);
    assert.throws(() => parseEntries(['a:9'], { flag: '--add', typed: true }), usage);
    assert.throws(() => parseEntries([], { flag: '--add', typed: true }), usage);
});

test('the bodies are the page\'s: snake_case for the featured calls (key order as the code builds them), camelCase for the explainer\'s; the paths have no /product/ segment where the page has none', () => {
    assert.equal(JSON.stringify(featuredBody(ITEM)), '{"item_id":"I100"}');
    assert.equal(JSON.stringify(materialBody({ itemId: ITEM, noteType: 2 })), '{"item_id":"I100","note_type":2,"search_orders":[{"sort_field":"views","order":"desc"},{"sort_field":"release_time","order":"desc"}]}');
    assert.equal(JSON.stringify(saveBody({ itemId: ITEM, notes: [t('a', 1), t('b', 3)] })), '{"item_id":"I100","notes":[{"note_id":"a","note_type":1},{"note_id":"b","note_type":3}]}');
    assert.equal(JSON.stringify(clearBody(ITEM)), '{"item_id":"I100","delete_all":true}');
    assert.equal(JSON.stringify(explainerBody({ itemId: ITEM, enable: true, noteIds: ['n1'] })), '{"itemId":"I100","enable":true,"noteIds":["n1"]}');
    assert.equal(JSON.stringify(explainerBody({ itemId: ITEM, enable: false })), '{"itemId":"I100","enable":false,"noteIds":[]}');
    assert.equal(JSON.stringify(explainerQuery({ itemId: ITEM, pageNo: 2 })), '{"itemId":"I100","pageNo":2,"pageSize":10}');
    assert.equal(NOTE_PATHS.save, 'edith:/batch_save_featured_note');
    assert.equal(NOTE_PATHS.clear, 'edith:/product/batch_delete_featured_note');
    assert.equal(NOTE_PATHS.explainerSet, 'edith:/product/relate_note_to_item');
    assert.equal(NOTES_APP, 'itemark');
    assert.throws(() => featuredBody('a b'), usage);
});

// ════════ readers ════════

const config = (o = {}) => ok({ response: { success: true, code: 0, msg: '' }, configInfo: { NOTE_MATERIAL: 'true', NOTE_MATERIAL_NORMAL: 'true', ...o } }).data;

test('readNoteConfig: NOTE_MATERIAL "true" is the featured module, "false" the explainer; type 3 only on NOTE_MATERIAL_NORMAL "true"; anything unstated is SCHEMA_MISMATCH, never the page\'s default', () => {
    const a = readNoteConfig(config());
    assert.deepEqual([a.featured, a.page, a.normalNotes, a.typesOffered, a.noteMaterial], [true, 'featured', true, [1, 2, 3], 'true']);
    const b = readNoteConfig(config({ NOTE_MATERIAL: 'false', NOTE_MATERIAL_NORMAL: 'false' }));
    assert.deepEqual([b.featured, b.page, b.normalNotes, b.typesOffered], [false, 'explainer', false, [1, 2]]);
    const c = readNoteConfig(config({ NOTE_MATERIAL_NORMAL: undefined }));
    assert.deepEqual([c.normalNotes, c.noteMaterialNormal, c.typesOffered], [false, null, [1, 2]], 'absent: type 3 is not offered, and it is said to be unstated');
    for (const [bad, why] of [
        [config({ NOTE_MATERIAL: undefined }), 'NOTE_MATERIAL missing'], [config({ NOTE_MATERIAL: 'TRUE' }), 'unknown spelling'], [config({ NOTE_MATERIAL: true }), 'a boolean'],
        [config({ NOTE_MATERIAL_NORMAL: 'yes' }), 'NORMAL unknown'], [{ response: { success: true } }, 'no configInfo'], [{ configInfo: { NOTE_MATERIAL: 'true' } }, 'no verdict'],
        [{ response: { success: 'yes' }, configInfo: { NOTE_MATERIAL: 'true' } }, 'verdict not boolean'], [null, 'no data'], [[], 'a list'],
    ]) assert.throws(() => readNoteConfig(bad), mismatch, why);
    assert.throws(() => readNoteConfig({ response: { success: false, code: 5, msg: '不行' }, configInfo: { NOTE_MATERIAL: 'true' } }), (e) => e.code === 'PLATFORM_ERROR' && /不行/.test(e.message));
});

test('readFeaturedNotes: the table in the platform\'s order, either casing, a row without an id is a changed shape, a row without a usable type is listed (not guessed), the content fields are not carried', () => {
    const r = readFeaturedNotes({ note_list: [noteWire(t('a', 1)), noteWire(t('b', 3, INVALID_LINK_STATE))] });
    assert.deepEqual(r.notes.map((n) => [n.noteId, n.noteType, n.typeName, n.linkState, n.invalid]), [['a', 1, '商品笔记', 1, false], ['b', 3, '普通笔记', 2, true]]);
    assert.deepEqual([r.count, r.invalidCount, r.field, r.problems], [2, 1, 'note_list', []]);
    assert.deepEqual(r.notes[0].engagement, { views: 10, likes: 2, favorites: 1, comments: 0, shares: 0 });
    assert.deepEqual(r.notes[0].releaseTime, { value: 1760000000000, beijing: '2025-10-09 16:53:20' });
    noSecrets(r, 'the parsed table');
    const camel = readFeaturedNotes({ noteList: [noteWire(t('a', 2), { camel: true })] });
    assert.deepEqual([camel.field, camel.notes[0].noteId, camel.notes[0].noteType], ['noteList', 'a', 2]);
    assert.deepEqual(readFeaturedNotes({ note_list: [] }).notes, [], 'a list that is present and empty is a real empty table');
    const odd = readFeaturedNotes({ note_list: [{ note_id: 'a' }, { note_id: 'b', note_type: 9 }, { note_id: 'c', note_type: 'x' }] });
    assert.deepEqual(odd.notes.map((n) => n.noteType), [null, null, null]);
    assert.equal(odd.problems.length, 3);
    assert.match(odd.problems[0], /states no note_type/);
    for (const [bad, why] of [
        [{}, 'no list'], [{ note_list: null }, 'null list'], [{ note_list: {} }, 'not a list'], [null, 'no data'], [{ note_list: [], noteList: [] }, 'both casings'],
        [{ note_list: [null] }, 'a row that is not an object'], [{ note_list: [{ note_type: 1 }] }, 'a row without an id'], [{ note_list: [{ note_id: 'a b', note_type: 1 }] }, 'a bad id'],
        [{ note_list: [{ note_id: 'a', note_type: 1 }, { note_id: 'a', note_type: 1 }] }, 'a note twice'], [{ note_list: [{ note_id: 'a', noteId: 'b', note_type: 1 }] }, 'casings disagree'],
        [{ note_list: [{ note_id: 'a', note_type: 1, engagement: 5 }] }, 'engagement not an object'],
    ]) assert.throws(() => readFeaturedNotes(bad), mismatch, why);
});

test('readMaterialNotes: the 笔记素材库 of a type — ids, link state and counts; a list the page cuts is flagged at its row count; rows carry no type of their own', () => {
    const m = readMaterialNotes({ note_list: [noteWire(t('a'), { withType: false }), noteWire(t('b', 1, 2), { withType: false })] });
    assert.deepEqual([m.count, m.cut, [...m.ids]], [2, false, ['a', 'b']]);
    assert.equal(m.notes[1].invalid, true);
    noSecrets(m, 'the parsed material');
    const many = readMaterialNotes({ note_list: Array.from({ length: MATERIAL_CUT }, (_, i) => ({ note_id: `n${i}` })) });
    assert.deepEqual([many.count, many.cut], [MATERIAL_CUT, true]);
    assert.throws(() => readMaterialNotes({}), mismatch);
});

test('readExplainerPage / mergeExplainerPages: hasMore and enable the platform does not state are null (not false); a missing notes list is a changed shape; the first page gives the switch and the related note; the related note is listed once', () => {
    const p1 = readExplainerPage({ hasMore: true, enable: true, relatedNote: explainerRow('r'), notes: [explainerRow('a'), explainerRow('r')] });
    assert.deepEqual([p1.hasMore, p1.enable, p1.relatedNote.noteId, p1.notes.map((n) => n.noteId)], [true, true, 'r', ['a', 'r']]);
    assert.deepEqual(p1.notes[0].engagement, { reads: 100, likes: 7, collects: 3, comments: 1 });
    noSecrets(p1, 'the parsed page');
    const p2 = readExplainerPage({ hasMore: false, relatedNote: explainerRow('r'), notes: [explainerRow('b')] });
    assert.deepEqual([p2.hasMore, p2.enable, p2.relatedNote.noteId], [false, null, 'r']);
    const merged = mergeExplainerPages([p1, p2]);
    assert.deepEqual([merged.enable, merged.relatedNoteId, merged.notes.map((n) => n.noteId), merged.pagesRead, merged.complete, merged.repeated], [true, 'r', ['r', 'a', 'b'], 2, true, []],
        'the related note comes with every page and is listed once');
    const again = mergeExplainerPages([p1, readExplainerPage({ hasMore: false, notes: [explainerRow('b'), explainerRow('a')] })]);
    assert.deepEqual([again.repeated, again.complete, again.notes.map((n) => n.noteId)], [['a'], false, ['r', 'a', 'b']], 'a note met on two pages: the paging is not stable, the read is not complete');
    const open = mergeExplainerPages([readExplainerPage({ hasMore: true, notes: [] })]);
    assert.deepEqual([open.complete, open.hasMore, open.enable], [false, true, null]);
    const unstated = mergeExplainerPages([readExplainerPage({ notes: [] })]);
    assert.deepEqual([unstated.complete, unstated.hasMore], [false, null], 'a page that does not say whether more follow is not complete');
    for (const [bad, why] of [
        [{ hasMore: false }, 'no notes'], [{ notes: null }, 'null notes'], [null, 'no data'], [{ notes: [], enable: 'yes' }, 'enable not boolean'], [{ notes: [], hasMore: 1 }, 'hasMore not boolean'],
        [{ notes: [{ title: 'x' }] }, 'a note without an id'], [{ notes: [], relatedNote: 'r' }, 'related not an object'], [{ notes: [explainerRow('a'), explainerRow('a')] }, 'a note twice'],
    ]) assert.throws(() => readExplainerPage(bad), mismatch, why);
    assert.throws(() => mergeExplainerPages([]), mismatch);
});

test('an item with no notes is answered {data: {response: {success, msg: 没有搜索到笔记}}} with no list at all (seen 2026-10-13): that is "none" and "that is all" — and only those words, from a success, with no list key claiming otherwise', () => {
    const none = readExplainerPage({ response: { success: true, msg: '没有搜索到笔记', code: 200 } });
    assert.deepEqual([none.notes, none.enable, none.hasMore, none.relatedNote], [[], null, false, null]);
    const merged = mergeExplainerPages([none]);
    assert.deepEqual([merged.notes, merged.complete, merged.enable, merged.relatedNoteId], [[], true, null, null]);
    for (const [bad, why] of [
        [{ response: { success: false, msg: '没有搜索到笔记' } }, 'a failure with the words'], [{ response: { success: true, msg: '没有搜索到笔记!' } }, 'other words'], [{ response: { success: true } }, 'no words'],
        [{ response: { success: true, msg: '没有搜索到笔记' }, notes: null }, 'a null list'], [{ response: 'x' }, 'no response object'], [{ response: null }, 'null response'],
    ]) assert.throws(() => readExplainerPage(bad), mismatch, why);
});

test('readProductNoteNum: the list row\'s count — absent is null, not 0; a non-count is a changed shape', () => {
    assert.deepEqual([readProductNoteNum({ product_note_num: 3 }), readProductNoteNum({ productNoteNum: 0 }), readProductNoteNum({}), readProductNoteNum({ product_note_num: null })], [3, 0, null, null]);
    for (const bad of ['3', -1, 1.5, true]) assert.throws(() => readProductNoteNum({ product_note_num: bad }), mismatch, String(bad));
});

test('readNoteItem: the one row of the list — listed or not, deleted, frozen, its note count; a row that was not asked for means the filter was ignored; deleted must be stated', () => {
    const row = { item_id: ITEM, deleted: false, item_freeze: true, product_note_num: 2, item_name: 'SECRET-ITEM-NAME' };
    assert.deepEqual(readNoteItem([row], ITEM), { itemId: ITEM, found: true, deleted: false, frozen: true, productNoteNum: 2 });
    assert.deepEqual(readNoteItem([{ ...row, item_freeze: undefined, product_note_num: undefined }], ITEM), { itemId: ITEM, found: true, deleted: false, frozen: null, productNoteNum: null });
    assert.deepEqual(readNoteItem([], ITEM), { itemId: ITEM, found: false, deleted: false, frozen: null, productNoteNum: null });
    noSecrets(readNoteItem([row], ITEM), 'the item');
    for (const [bad, why] of [[[{ ...row, item_id: 'OTHER' }], 'a stray row'], [{}, 'not a list'], [[{ ...row, deleted: undefined }], 'no deleted flag'], [[{ ...row, deleted: 'no' }], 'deleted not boolean'],
        [[{ ...row, item_freeze: 'yes' }], 'freeze not boolean'], [[{ ...row, product_note_num: -2 }], 'a negative count']]) assert.throws(() => readNoteItem(bad, ITEM), mismatch, why);
});

// ════════ the judgement ════════

const cfg = (o) => readNoteConfig(config(o));
const itm = (o = {}) => ({ itemId: ITEM, found: true, deleted: false, frozen: false, productNoteNum: 4, ...o });
const table = (...ns) => readFeaturedNotes({ note_list: ns.map((n) => noteWire(n)) });
const mat = (type, ...ids) => ({ [type]: readMaterialNotes({ note_list: ids.map((id) => noteWire(t(id), { withType: false })) }) });
const wantOf = (action, entries) => ({ action, entries: entries.map(([noteId, noteType = null]) => ({ noteId, noteType })) });

test('the gates are the page\'s: featured only on NOTE_MATERIAL "true", explainer only on another value and an item with published notes; an item the list does not show, a deleted item', () => {
    assert.equal(featuredGate({ config: cfg(), item: itm() }), null);
    assert.match(featuredGate({ config: cfg({ NOTE_MATERIAL: 'false' }), item: itm() }), /offers 设置讲解笔记/);
    assert.match(featuredGate({ config: cfg(), item: itm({ found: false }) }), /not in the 商品管理 list/);
    assert.match(featuredGate({ config: cfg(), item: itm({ deleted: true }) }), /is deleted/);
    const ex = cfg({ NOTE_MATERIAL: 'false' });
    assert.equal(explainerGate({ config: ex, item: itm() }), null);
    assert.match(explainerGate({ config: cfg(), item: itm() }), /offers 设置精选笔记/);
    assert.match(explainerGate({ config: ex, item: itm({ productNoteNum: 0 }) }), /no published note/);
    assert.throws(() => explainerGate({ config: ex, item: itm({ productNoteNum: null }) }), mismatch);
    assert.match(explainerGate({ config: ex, item: itm({ found: false }) }), /not in the 商品管理 list/);
    assert.equal(explainerGate({ config: ex, item: itm({ frozen: true }) }), null, 'the note drawers are not gated on the freeze: no rule is invented');
});

test('judgeFeatured add: the whole table is the old one in order plus the new notes, each of which the 素材库 offers under its type; a note already linked is kept as it is', () => {
    const current = table(t('a', 1), t('b', 2));
    const j = judgeFeatured({ want: wantOf('add', [['n1', 1], ['n2', 3]]), config: cfg(), current, material: { ...mat(1, 'n1'), ...mat(3, 'n2') } });
    assert.deepEqual(j.table.map((n) => [n.noteId, n.noteType]), [['a', 1], ['b', 2], ['n1', 1], ['n2', 3]]);
    assert.deepEqual([j.added, j.removed, j.kept], [['n1', 'n2'], [], 2]);
    const again = judgeFeatured({ want: wantOf('add', [['a', 2]]), config: cfg(), current, material: {} });
    assert.equal(again.atDesired, true);
    assert.match(again.notes[0], /already in the table as type 1/);
    const mixed = judgeFeatured({ want: wantOf('add', [['a', 1], ['n1', 1]]), config: cfg(), current, material: mat(1, 'n1') });
    assert.deepEqual([mixed.table.length, mixed.added], [3, ['n1']]);
    const notOffered = judgeFeatured({ want: wantOf('add', [['zz', 1]]), config: cfg(), current, material: mat(1, 'n1') });
    assert.match(notOffered.conflict, /not in the item's 笔记素材库 under type 1/);
    assert.match(judgeFeatured({ want: wantOf('add', [['n2', 3]]), config: cfg({ NOTE_MATERIAL_NORMAL: 'false' }), current, material: {} }).conflict, /type 3.*only when NOTE_MATERIAL_NORMAL is "true"/);
    assert.match(judgeFeatured({ want: wantOf('add', [['n2', 3]]), config: cfg({ NOTE_MATERIAL_NORMAL: undefined }), current, material: {} }).conflict, /not stated/);
    const cut = { 1: readMaterialNotes({ note_list: Array.from({ length: MATERIAL_CUT }, (_, i) => ({ note_id: `m${i}` })) }) };
    assert.match(judgeFeatured({ want: wantOf('add', [['gone', 1]]), config: cfg(), current, material: cut }).conflict, /a list the page cuts at 100/);
    assert.throws(() => judgeFeatured({ want: wantOf('add', [['n1', 1]]), config: cfg(), current, material: {} }), /was not read/, 'a caller that did not read the 素材库 is a bug, not an answer');
});

test('judgeFeatured remove / replace / clear: the table that results, the page\'s empty-table rule (--clear), the 500 limit, a type that disagrees, an order change is a change', () => {
    const current = table(t('a', 1), t('b', 2), t('c', 3));
    const rm = judgeFeatured({ want: wantOf('remove', [['b'], ['zz']]), config: cfg(), current });
    assert.deepEqual([rm.table.map((n) => n.noteId), rm.removed, rm.notes.length], [['a', 'c'], ['b'], 1]);
    assert.equal(judgeFeatured({ want: wantOf('remove', [['zz']]), config: cfg(), current }).atDesired, true);
    assert.match(judgeFeatured({ want: wantOf('remove', [['a'], ['b'], ['c']]), config: cfg(), current }).conflict, /leave the table empty.*--clear/);
    const same = judgeFeatured({ want: wantOf('replace', [['a', 1], ['b', 2], ['c', 3]]), config: cfg(), current });
    assert.equal(same.atDesired, true);
    const reorder = judgeFeatured({ want: wantOf('replace', [['c', 3], ['a', 1], ['b', 2]]), config: cfg(), current });
    assert.deepEqual([reorder.atDesired, reorder.table.map((n) => n.noteId), reorder.added, reorder.removed], [undefined, ['c', 'a', 'b'], [], []]);
    const swap = judgeFeatured({ want: wantOf('replace', [['a', 1], ['n1', 2]]), config: cfg(), current, material: mat(2, 'n1') });
    assert.deepEqual([swap.table.map((n) => n.noteId), swap.added, swap.removed], [['a', 'n1'], ['n1'], ['b', 'c']]);
    assert.match(judgeFeatured({ want: wantOf('replace', [['a', 2]]), config: cfg(), current }).conflict, /in the table as type 1 but --replace gives type 2/);
    const clear = judgeFeatured({ want: wantOf('clear', []), config: cfg(), current });
    assert.deepEqual([clear.table, clear.removed], [[], ['a', 'b', 'c']]);
    assert.equal(judgeFeatured({ want: wantOf('clear', []), config: cfg(), current: table() }).atDesired, true);
    const big = readFeaturedNotes({ note_list: Array.from({ length: FEATURED_MAX }, (_, i) => noteWire(t(`n${i}`))) });
    assert.match(judgeFeatured({ want: wantOf('add', [['x', 1]]), config: cfg(), current: big, material: mat(1, 'x') }).conflict, /501 notes.*refuses more than 500/);
    assert.equal(judgeFeatured({ want: wantOf('remove', [['n0']]), config: cfg(), current: big }).table.length, FEATURED_MAX - 1);
});

test('judgeFeatured: a row of the table without a usable type cannot be sent back (SCHEMA_MISMATCH) unless the request drops it; --clear never sends it back', () => {
    const odd = readFeaturedNotes({ note_list: [noteWire(t('a', 1)), { note_id: 'b' }] });
    assert.throws(() => judgeFeatured({ want: wantOf('add', [['n1', 1]]), config: cfg(), current: odd, material: mat(1, 'n1') }), mismatch);
    assert.throws(() => judgeFeatured({ want: wantOf('replace', [['a', 1], ['b', 1]]), config: cfg(), current: odd }), mismatch);
    const dropped = judgeFeatured({ want: wantOf('remove', [['b']]), config: cfg(), current: odd });
    assert.deepEqual(dropped.table.map((n) => n.noteId), ['a']);
    assert.deepEqual(judgeFeatured({ want: wantOf('clear', []), config: cfg(), current: odd }).removed, ['a', 'b']);
    assert.equal(replaceCommand(ITEM, odd.notes), null, 'a table with a note of unknown type has no put-back command');
    assert.equal(replaceCommand(ITEM, []), `xhs item-note-set --item-id ${ITEM} --kind featured --clear --execute`);
    assert.equal(replaceCommand(ITEM, table(t('a', 1), t('b', 3)).notes), `xhs item-note-set --item-id ${ITEM} --kind featured --replace a:1,b:3 --execute`);
});

test('materialNeeded: only the types of notes that are new to the table, and only types the page offers', () => {
    const current = table(t('a', 1));
    assert.deepEqual(materialNeeded({ want: wantOf('add', [['a', 1], ['n1', 2], ['n2', 2], ['n3', 3]]), current, config: cfg() }), [2, 3]);
    assert.deepEqual(materialNeeded({ want: wantOf('add', [['n3', 3]]), current, config: cfg({ NOTE_MATERIAL_NORMAL: 'false' }) }), []);
    assert.deepEqual(materialNeeded({ want: wantOf('remove', [['a']]), current, config: cfg() }), []);
    assert.deepEqual(materialNeeded({ want: wantOf('clear', []), current, config: cfg() }), []);
    assert.deepEqual(materialNeeded({ want: wantOf('replace', [['a', 1], ['n1', 1]]), current, config: cfg() }), [1]);
});

test('judgeExplainer: the switch and the note — the state must be stated; 设置为讲解笔记 needs the switch on and a note the list offers; a note already chosen is no change', () => {
    const state = (o = {}) => mergeExplainerPages([readExplainerPage({ hasMore: false, enable: true, relatedNote: explainerRow('r'), notes: [explainerRow('a'), explainerRow('r')], ...o })]);
    assert.equal(judgeExplainer({ want: { action: 'enable' }, state: state() }).atDesired, true);
    assert.deepEqual(judgeExplainer({ want: { action: 'enable' }, state: state({ enable: false }) }).send, { enable: true, noteIds: [] });
    assert.deepEqual(judgeExplainer({ want: { action: 'disable' }, state: state() }).send, { enable: false, noteIds: [] });
    assert.equal(judgeExplainer({ want: { action: 'disable' }, state: state({ enable: false }) }).atDesired, true);
    assert.deepEqual(judgeExplainer({ want: { action: 'set', noteId: 'a' }, state: state() }).send, { enable: true, noteIds: ['a'] });
    assert.equal(judgeExplainer({ want: { action: 'set', noteId: 'r' }, state: state() }).atDesired, true);
    assert.match(judgeExplainer({ want: { action: 'set', noteId: 'a' }, state: state({ enable: false }) }).conflict, /switch .* is off/);
    assert.match(judgeExplainer({ want: { action: 'set', noteId: 'zz' }, state: state() }).conflict, /not one of the item's public approved notes/);
    assert.match(judgeExplainer({ want: { action: 'set', noteId: 'zz' }, state: state({ hasMore: true }) }).conflict, /raise --max-pages/);
    assert.throws(() => judgeExplainer({ want: { action: 'enable' }, state: mergeExplainerPages([readExplainerPage({ hasMore: false, notes: [] })]) }), mismatch);
});

// ════════ the registry ════════

const send = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });

test('the registry holds item.note.featured.save to the page\'s form: item_id and 1..500 distinct {note_id, note_type 1..3} entries, nothing else; an empty table is the unbind form\'s', () => {
    const good = { item_id: ITEM, notes: [{ note_id: 'a', note_type: 1 }, { note_id: 'b', note_type: 3 }] };
    assert.equal(assertWriteRequest(send(SAVE, good), 'item.note.featured.save').id, 'item.note.featured.save');
    assert.equal(assertWriteRequest(send(SAVE, { item_id: ITEM, notes: Array.from({ length: 500 }, (_, i) => ({ note_id: `n${i}`, note_type: 2 })) }), 'item.note.featured.save').id, 'item.note.featured.save');
    for (const [bad, why] of [
        [{ ...good, notes: [] }, 'an empty table'], [{ item_id: ITEM }, 'no notes'], [{ ...good, notes: 'a' }, 'notes not a list'], [{ ...good, item_id: 'a b' }, 'bad item id'], [{ ...good, item_id: 7 }, 'numeric item id'],
        [{ notes: good.notes }, 'no item id'], [{ ...good, extra: 1 }, 'extra top-level key'], [{ itemId: ITEM, notes: good.notes }, 'camelCase item id'],
        [{ ...good, notes: [{ note_id: 'a', note_type: 4 }] }, 'type 4'], [{ ...good, notes: [{ note_id: 'a', note_type: '1' }] }, 'text type'], [{ ...good, notes: [{ note_id: 'a' }] }, 'no type'],
        [{ ...good, notes: [{ note_id: 'a', note_type: 1, bind_link_state: 1 }] }, 'extra entry key'], [{ ...good, notes: [{ noteId: 'a', noteType: 1 }] }, 'camelCase entry'],
        [{ ...good, notes: [{ note_id: 'a', note_type: 1 }, { note_id: 'a', note_type: 2 }] }, 'a note twice'], [{ ...good, notes: [{ note_id: '', note_type: 1 }] }, 'empty note id'],
        [{ ...good, notes: Array.from({ length: 501 }, (_, i) => ({ note_id: `n${i}`, note_type: 1 })) }, '501 notes'], [{ ...good, notes: ['a'] }, 'an entry that is not an object'],
    ]) assert.throws(() => assertWriteRequest(send(SAVE, bad), 'item.note.featured.save'), refused, why);
    for (const entry of [null, [], 'a', 7]) {
        assert.throws(() => assertWriteRequest(send(SAVE, { item_id: ITEM, notes: [entry] }), 'item.note.featured.save'), (e) => refused(e) && /must be an object/.test(e.message), `an entry that is ${JSON.stringify(entry)}`);
    }
    assert.throws(() => assertWriteRequest(send('/api/edith/product/batch_save_featured_note', good), 'item.note.featured.save'), refused, 'the page\'s path has no /product/ segment');
    assert.throws(() => assertWriteRequest({ ...send(SAVE, good), method: 'PUT' }, 'item.note.featured.save'), refused);
});

test('the registry holds item.note.featured.clear to {item_id, delete_all: true}: the note_ids form the page never uses is refused', () => {
    assert.equal(assertWriteRequest(send(CLEAR, { item_id: ITEM, delete_all: true }), 'item.note.featured.clear').id, 'item.note.featured.clear');
    for (const [bad, why] of [
        [{ item_id: ITEM, delete_all: false }, 'delete_all false'], [{ item_id: ITEM }, 'no delete_all'], [{ item_id: ITEM, delete_all: 'true' }, 'text true'], [{ item_id: ITEM, note_ids: ['a'] }, 'the note_ids form'],
        [{ item_id: ITEM, delete_all: true, note_ids: ['a'] }, 'both forms'], [{ delete_all: true }, 'no item'], [{ itemId: ITEM, deleteAll: true }, 'camelCase'], [{ item_id: 'a b', delete_all: true }, 'bad id'],
    ]) assert.throws(() => assertWriteRequest(send(CLEAR, bad), 'item.note.featured.clear'), refused, why);
});

test('the registry holds item.note.explainer.set to {itemId, enable, noteIds}: the switch forms and one note, camelCase; a switch-off carries no note, never two notes', () => {
    const w = (b) => assertWriteRequest(send(EXPLAIN_SET, b), 'item.note.explainer.set');
    assert.equal(w({ itemId: ITEM, enable: true, noteIds: [] }).id, 'item.note.explainer.set');
    assert.equal(w({ itemId: ITEM, enable: false, noteIds: [] }).id, 'item.note.explainer.set');
    assert.equal(w({ itemId: ITEM, enable: true, noteIds: ['n1'] }).id, 'item.note.explainer.set');
    for (const [bad, why] of [
        [{ itemId: ITEM, enable: false, noteIds: ['n1'] }, 'switch-off with a note'], [{ itemId: ITEM, enable: true, noteIds: ['a', 'b'] }, 'two notes'], [{ itemId: ITEM, enable: 'true', noteIds: [] }, 'text enable'],
        [{ itemId: ITEM, enable: true }, 'no noteIds'], [{ itemId: ITEM, noteIds: [] }, 'no enable'], [{ enable: true, noteIds: [] }, 'no item'], [{ item_id: ITEM, enable: true, noteIds: [] }, 'snake_case item'],
        [{ itemId: ITEM, enable: true, noteIds: [7] }, 'numeric note'], [{ itemId: ITEM, enable: true, noteIds: [], extra: 1 }, 'extra key'], [{ itemId: ITEM, enable: true, noteIds: 'n1' }, 'noteIds not a list'],
    ]) assert.throws(() => w(bad), refused, why);
});

test('the three writes are registered buyer-visible, read back by item-notes, none run live yet; the writes are not reads; the two reads are registered, the explainer\'s list is a GET', () => {
    for (const id of ['item.note.featured.save', 'item.note.featured.clear', 'item.note.explainer.set']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.read, e.live, e.method], [RISK.BUYER_VISIBLE, 'item-notes', null, 'POST'], id);
        assert.equal(isReadRequest('POST', e.path, '{}'), false, `${id} is not a read`);
        assert.ok(e.evidence.length > 40 && e.note.length > 20, id);
    }
    assert.equal(writeEntry('item.note.featured.clear').undo, 'item.note.featured.save');
    assert.deepEqual(setCmd.WRITE_IDS, ['item.note.featured.save', 'item.note.featured.clear', 'item.note.explainer.set']);
    for (const p of [FEATURED, MATERIAL]) {
        assert.equal(isReadRequest('POST', p, { item_id: ITEM }), true, p);
        assert.ok(READ_POSTS.some(([path, ev]) => path === p && ev.length > 30), `${p} has its evidence`);
    }
    assert.equal(isReadRequest('GET', EXPLAIN), true);
    assert.equal(isReadRequest('POST', EXPLAIN), false, 'the explainer list is a GET: a POST to it is not the page\'s read');
    for (const p of [SAVE, CLEAR, EXPLAIN_SET]) assert.equal(isReadRequest('POST', p, { delete_all: true }), false, p);
    assert.ok(WRITES.filter((w) => w.id.startsWith('item.note.')).length === 3);
});

// ════════ item-notes (read) ════════

test('item-notes: the module the page offers (NOTE_MATERIAL "true" → featured) is read with config, the item row and the table; ids, types, link state and counts — no title, cover, token or author', async () => {
    const { out, r, h } = await run(readCmd, {}, { table: [t('a', 1), t('b', 3, 2)] });
    assert.deepEqual(seq(h), ['POST product/get_common_config', 'POST product/search_item_v2', 'POST product/get_featured_notes_by_item_id']);
    assert.deepEqual(h.seen[0].body, { configName: [25] });
    assert.deepEqual(h.seen[2].body, { item_id: ITEM });
    assert.equal(out.exitCode ?? 0, 0);
    assert.equal(out.sensitive, false);
    assert.deepEqual(r.config, { NOTE_MATERIAL: 'true', NOTE_MATERIAL_NORMAL: 'true', pageOffers: 'featured', typesOffered: [1, 2, 3] });
    assert.deepEqual(r.item, { listed: true, deleted: false, frozen: false, productNoteNum: 4 });
    assert.deepEqual([r.kind, r.explainer, r.material], ['auto', null, null]);
    assert.deepEqual([r.featured.count, r.featured.invalidCount, r.featured.problems], [2, 1, []]);
    assert.deepEqual(r.featured.notes.map((n) => [n.noteId, n.noteType, n.typeName, n.linkState, n.invalid]), [['a', 1, '商品笔记', 1, false], ['b', 3, '普通笔记', 2, true]]);
    assert.deepEqual(r.featured.notes[0].engagement, { views: 10, likes: 2, favorites: 1, comments: 0, shares: 0 });
    assert.ok(r.withheld.includes('note title') && r.withheld.includes('xsec_token'));
    assert.ok(r.notes.some((n) => /no live answer of these note endpoints/.test(n)));
    assert.match(r.units.counts, /plain counts/);
    noSecrets(r);
    assert.equal(h.seen.every((s) => s.method === 'GET' || isReadRequest('POST', s.pathname, s.body)), true, 'only reads were sent');
    assert.equal(h.seen.some((s) => [SAVE, CLEAR, EXPLAIN_SET].includes(s.pathname)), false);
});

test('item-notes: a shop whose NOTE_MATERIAL is not "true" is read as 讲解笔记 — the switch, the chosen note and the item\'s notes, 10 a page; nothing the platform did not state is read as off', async () => {
    const ex = { enable: true, related: 'x2', notes: ['x1', 'x2', 'x3'] };
    const { r, h } = await run(readCmd, {}, { config: { NOTE_MATERIAL: 'false' }, explainer: ex });
    assert.deepEqual(seq(h), ['POST product/get_common_config', 'POST product/search_item_v2', 'GET product/list_item_notes']);
    assert.deepEqual(h.seen[2].query, { itemId: ITEM, pageNo: '1', pageSize: '10' });
    assert.equal(r.config.pageOffers, 'explainer');
    assert.deepEqual([r.featured, r.explainer.enable, r.explainer.relatedNoteId, r.explainer.complete, r.explainer.count, r.explainer.problems], [null, true, 'x2', true, 3, []]);
    assert.deepEqual(r.explainer.notes.map((n) => [n.noteId, n.related]), [['x2', true], ['x1', false], ['x3', false]]);
    assert.deepEqual(r.explainer.notes[0].engagement, { reads: 100, likes: 7, collects: 3, comments: 1 });
    noSecrets(r);
    const lost = await run(readCmd, {}, { config: { NOTE_MATERIAL: 'false' }, omit: { enable: true, hasMore: true }, explainer: ex });
    assert.equal(lost.r.explainer.enable, null);
    assert.equal(lost.r.explainer.complete, false);
    assert.equal(lost.r.explainer.problems.length, 2);
    await assert.rejects(() => run(readCmd, {}, { config: { NOTE_MATERIAL: 'false' }, omit: { notes: true }, explainer: ex }), mismatch);
});

test('item-notes --all / --pages / --page-size: pages of 讲解笔记 until hasMore is not true, the cap said, the page size as asked', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `x${i}`);
    const base = { config: { NOTE_MATERIAL: 'false' }, explainer: { enable: true, related: null, notes: ids } };
    const one = await run(readCmd, {}, base);
    assert.deepEqual([one.r.explainer.pagesRead, one.r.explainer.count, one.r.explainer.complete], [1, 10, false]);
    assert.match(one.r.explainer.problems[0], /more notes exist than the 1 page/);
    const all = await run(readCmd, { all: true }, base);
    assert.deepEqual([all.r.explainer.pagesRead, all.r.explainer.count, all.r.explainer.complete, all.r.explainer.problems], [3, 25, true, []]);
    assert.deepEqual(all.h.seen.filter((s) => s.pathname === EXPLAIN).map((s) => s.query.pageNo), ['1', '2', '3']);
    const capped = await run(readCmd, { all: true, 'max-pages': '2' }, base);
    assert.deepEqual([capped.r.explainer.pagesRead, capped.r.explainer.complete], [2, false]);
    const unstable = await run(readCmd, { all: true }, { ...base, explainer: { ...base.explainer, notes: [] }, explainerPages: [...ids.slice(0, 10), ids[9], ...ids.slice(10, 15)] });
    assert.equal(unstable.r.explainer.complete, false);
    assert.match(unstable.r.explainer.problems[0], /came back on more than one page \(x9\).*not stable/);
    const sized = await run(readCmd, { 'page-size': '25' }, base);
    assert.deepEqual([sized.h.seen.at(-1).query.pageSize, sized.r.explainer.complete], ['25', true]);
    await assert.rejects(() => run(readCmd, { 'page-size': '51' }, base), usage);
});

test('item-notes --kind both / featured on an explainer shop / --material: the other module is read all the same and said to be the other; the 素材库 per type with what is linked; type 3 only where offered; a cut list is said', async () => {
    const mats = { 1: [t('m1'), t('a')], 2: [t('m2')], 3: [t('m3')] };
    const both = await run(readCmd, { kind: 'both' }, { table: [t('a', 1)], explainer: { enable: false, related: null, notes: [] }, material: mats });
    assert.deepEqual([both.r.featured.count, both.r.explainer.enable, both.r.config.pageOffers], [1, false, 'featured']);
    assert.ok(both.r.notes.some((n) => /the other module is read all the same/.test(n)));
    const m = await run(readCmd, { material: 'all' }, { table: [t('a', 1)], material: mats });
    assert.deepEqual(Object.keys(m.r.material), ['1', '2', '3']);
    assert.deepEqual(m.r.material[1].notes.map((n) => [n.noteId, n.noteType, n.linked]), [['m1', 1, false], ['a', 1, true]]);
    assert.deepEqual(seq(m.h).slice(3), ['POST product/search_note', 'POST product/search_note', 'POST product/search_note']);
    assert.deepEqual(m.h.seen.slice(3).map((s) => s.body.note_type), [1, 2, 3]);
    assert.deepEqual(m.h.seen[3].body.search_orders, [{ sort_field: 'views', order: 'desc' }, { sort_field: 'release_time', order: 'desc' }]);
    noSecrets(m.r);
    const two = await run(readCmd, { material: 'all' }, { config: { NOTE_MATERIAL_NORMAL: 'false' }, table: [], material: mats });
    assert.deepEqual(Object.keys(two.r.material), ['1', '2']);
    const asked3 = await run(readCmd, { material: '3,1' }, { config: { NOTE_MATERIAL_NORMAL: 'false' }, table: [], material: mats });
    assert.deepEqual(Object.keys(asked3.r.material), ['1']);
    assert.ok(asked3.r.notes.some((n) => /type 3.*only when NOTE_MATERIAL_NORMAL/.test(n)));
    const cut = await run(readCmd, { material: '1' }, { table: [], material: { 1: Array.from({ length: MATERIAL_CUT }, (_, i) => t(`m${i}`)) } });
    assert.deepEqual([cut.r.material[1].cut, cut.r.notes.some((n) => /may be cut/.test(n))], [true, true]);
});

test('item-notes --raw: the platform\'s answers as they are, the result marked sensitive and warned about; without --raw none of them appear', async () => {
    const p = platform({ table: [t('a', 1)] });
    const h = harness(p.handler);
    const out = await readCmd.run({ 'item-id': ITEM, raw: true }, h.ctx);
    assert.equal(out.sensitive, true);
    assert.deepEqual(out.result.raw.map((x) => x.path), [CONFIG, LIST, FEATURED]);
    assert.equal(shown(out.result.raw).includes('SECRET-TITLE'), true, '--raw carries the content');
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
    assert.deepEqual(out.result.withheld, []);
    const plain = await run(readCmd, {}, { table: [t('a', 1)] });
    noSecrets(plain.r);
    assert.equal('raw' in plain.r, false);
});

test('item-notes: an item the list does not show is reported as not found and its notes are not read; a deleted or frozen item is said as it is', async () => {
    const gone = await run(readCmd, {}, { hideItem: true });
    assert.deepEqual([gone.r.notFound, gone.r.item, gone.r.featured, seq(gone.h)], [true, { listed: false }, undefined, ['POST product/get_common_config', 'POST product/search_item_v2']]);
    const wrong = await run(readCmd, { 'item-id': 'OTHER' }, {});
    assert.equal(wrong.r.notFound, true);
    const frozen = await run(readCmd, {}, { item: { item_freeze: true, deleted: true } });
    assert.deepEqual([frozen.r.item.frozen, frozen.r.item.deleted], [true, true]);
});

test('item-notes: an answer that is not what the page reads is SCHEMA_MISMATCH, never an empty result — no config, a config without NOTE_MATERIAL, no table, a list row with a bad count', async () => {
    await assert.rejects(() => run(readCmd, {}, { config: { NOTE_MATERIAL: undefined } }), mismatch);
    await assert.rejects(() => run(readCmd, {}, { featuredAnswer: ok({}) }), mismatch);
    await assert.rejects(() => run(readCmd, {}, { featuredAnswer: ok(null) }), mismatch);
    await assert.rejects(() => run(readCmd, {}, { item: { product_note_num: 'many' } }), mismatch);
    await assert.rejects(() => run(readCmd, {}, { listAnswer: ok({ total: 0 }) }), mismatch);
    const empty = await run(readCmd, {}, { table: [] });
    assert.deepEqual([empty.r.featured.count, empty.r.featured.notes], [0, []], 'a table that is present and empty is a real answer');
});

test('item-notes: usage is checked before anything is read; every request is signed as itemark; either casing of the featured answer is read', async () => {
    for (const opts of [{ 'item-id': '' }, { 'item-id': 'a b' }, { kind: 'both,featured' }, { kind: 'x' }, { material: '4' }, { material: '1;2' }, { material: '' }, { 'page-size': '0' }, { pages: '1', all: true }]) {
        const h = harness(() => { throw new Error('nothing should be read'); });
        await assert.rejects(() => readCmd.run({ 'item-id': ITEM, ...opts }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const p = platform({ table: [t('a', 2)], camel: true });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const tr = make(...a);
        const request = tr.request.bind(tr);
        tr.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return tr;
    };
    const out = await readCmd.run({ 'item-id': ITEM }, h.ctx);
    assert.deepEqual([...new Set(apps)], ['itemark']);
    assert.equal(apps.length, 3);
    assert.deepEqual(out.result.featured.notes.map((n) => [n.noteId, n.noteType]), [['a', 2]]);
});

// ════════ item-note-set: featured ════════

const MATS = { 1: [t('m1'), t('m2')], 2: [t('m3')], 3: [t('m4')] };

test('preview: the exact request where it is known (--replace, --clear), nothing read, nothing sent, no transport made; --add / --remove say the table is read at --execute', async () => {
    const view = async (opts) => {
        const h = harness(() => { throw new Error('nothing should be read or sent'); });
        h.ctx.transportFactory = () => { throw new Error('no transport expected'); };
        const out = await setCmd.run({ 'item-id': ITEM, kind: 'featured', ...opts }, h.ctx);
        assert.deepEqual([h.seen.length, out.result.executed, out.result.summary.overall, out.exitCode], [0, false, 'PREVIEW_ONLY', 0]);
        return out.result;
    };
    const rep = await view({ replace: ['a:1,b:2'] });
    assert.deepEqual(rep.items[0].request.body, { item_id: ITEM, notes: [{ note_id: 'a', note_type: 1 }, { note_id: 'b', note_type: 2 }] });
    assert.match(rep.items[0].request.url, /\/api\/edith\/batch_save_featured_note$/);
    assert.deepEqual([rep.write.id, rep.write.risk, rep.write.validatedLive], ['item.note.featured.save', 'buyer-visible', false]);
    assert.deepEqual(rep.items[0].cannotVerify.map((c) => c.field), ['order']);
    const clr = await view({ clear: true });
    assert.deepEqual(clr.items[0].request.body, { item_id: ITEM, delete_all: true });
    assert.match(clr.items[0].request.url, /\/product\/batch_delete_featured_note$/);
    assert.equal(clr.write.id, 'item.note.featured.clear');
    assert.equal('cannotVerify' in clr.items[0], false);
    const add = await view({ add: ['n1', 'n2:3'], 'note-type': '1' });
    assert.match(add.items[0].request.body.notes[0], /current table, read when --execute runs/);
    assert.deepEqual(add.items[0].request.body.notes.slice(1), [{ note_id: 'n1', note_type: 1 }, { note_id: 'n2', note_type: 3 }]);
    assert.deepEqual(add.notes, [{ noteId: 'n1', noteType: 1, typeName: '商品笔记' }, { noteId: 'n2', noteType: 3, typeName: '普通笔记' }]);
    assert.match(add.note, /WHOLE table/);
    const rm = await view({ remove: ['n1'] });
    assert.match(rm.items[0].request.body.notes[0], /without n1/);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${SAVE}`, body: JSON.stringify(add.items[0].request.body) }, 'item.note.featured.save'), refused,
        'the placeholder preview of --add is not a request the guard lets out');
    const ex = await view({ kind: 'explainer', enable: true });
    assert.deepEqual(ex.items[0].request.body, { itemId: ITEM, enable: true, noteIds: [] });
    assert.equal(ex.items[0].undo, `xhs item-note-set --item-id ${ITEM} --kind explainer --disable --execute`);
});

test('execute add: config, item row, table and the 素材库 of the new note\'s type are read, ONE batch_save_featured_note with the WHOLE table (old order, new last), the table read again; the order is not verifiable; the undo is the old table', async () => {
    const { r, h, st, it, out } = await run(setCmd, { ...WHEN, add: ['m1'], 'note-type': '1' }, { table: [t('a', 1), t('b', 2)], material: MATS });
    assert.deepEqual(seq(h), ['POST product/get_common_config', 'POST product/search_item_v2', 'POST product/get_featured_notes_by_item_id', 'POST product/search_note',
        'POST batch_save_featured_note', 'POST product/get_featured_notes_by_item_id']);
    assert.deepEqual(h.seen[3].body.note_type, 1);
    const sent = h.seen[4];
    assert.equal(sent.rawBody, JSON.stringify({ item_id: ITEM, notes: [{ note_id: 'a', note_type: 1 }, { note_id: 'b', note_type: 2 }, { note_id: 'm1', note_type: 1 }] }));
    assert.equal(st.writes.length, 1);
    assert.deepEqual([it.outcome, out.exitCode, it.targetId], ['ACCEPTED_UNVERIFIED', 1, ITEM]);
    assert.deepEqual(it.readBack.matched, ['noteIds']);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['order']);
    assert.match(it.detail, /sent but not verifiable: order/);
    assert.equal(it.readBack.info.orderAsSent, true);
    assert.deepEqual(it.state, { table: { before: 2, after: 3, added: ['m1'], removed: [] } });
    assert.equal(it.undo, `xhs item-note-set --item-id ${ITEM} --kind featured --replace a:1,b:2 --execute`);
    assert.match(it.recheck, /xhs item-notes --item-id I100 --kind featured/);
    assert.deepEqual(it.answer.code, 0);
    assert.equal(r.executed, true);
    assert.match(h.notes.find((n) => /^\[WRITE\]/.test(n)), /ONE batch_save_featured_note/);
    noSecrets(r);
});

test('execute add to an empty table: the table sent is the new note alone, the undo is --clear; a note in the 素材库 of another type is not found', async () => {
    const { it, h } = await run(setCmd, { ...WHEN, add: ['m3:2'] }, { table: [], material: MATS });
    assert.equal(h.seen.find((s) => s.pathname === SAVE).rawBody, JSON.stringify({ item_id: ITEM, notes: [{ note_id: 'm3', note_type: 2 }] }));
    assert.equal(it.undo, `xhs item-note-set --item-id ${ITEM} --kind featured --clear --execute`);
    const wrongTab = await run(setCmd, { ...WHEN, add: ['m3:1'] }, { table: [], material: MATS });
    assert.deepEqual([wrongTab.it.outcome, wrongTab.st.writes.length, wrongTab.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(wrongTab.it.detail, /not in the item's 笔记素材库 under type 1/);
});

test('execute add: several notes of different types read one 素材库 per type; a note already in the table is kept and not looked up; all of them already there is NO_CHANGE_NEEDED', async () => {
    const { h, it } = await run(setCmd, { ...WHEN, add: ['a:1', 'm3:2', 'm4:3'] }, { table: [t('a', 1)], material: MATS });
    assert.deepEqual(seq(h).filter((s) => /search_note/.test(s)).length, 2);
    assert.deepEqual(h.seen.filter((s) => s.pathname === MATERIAL).map((s) => s.body.note_type), [2, 3]);
    assert.deepEqual(JSON.parse(h.seen.find((s) => s.pathname === SAVE).rawBody).notes.map((n) => n.note_id), ['a', 'm3', 'm4']);
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    const same = await run(setCmd, { ...WHEN, add: ['a:1'] }, { table: [t('a', 1)], material: MATS });
    assert.deepEqual([same.it.outcome, same.out.exitCode, same.st.writes.length, same.h.seen.some((s) => s.pathname === MATERIAL)], ['NO_CHANGE_NEEDED', 0, 0, false]);
});

test('the page\'s refusals before anything is sent: NOTE_MATERIAL not "true", an item the list does not show, a deleted item, type 3 where it is not offered, a table over 500 — STATE_CONFLICT, no write', async () => {
    const cases = [
        [{ config: { NOTE_MATERIAL: 'false' } }, /offers 设置讲解笔记/, 2],
        [{ hideItem: true }, /not in the 商品管理 list/, 2],
        [{ item: { deleted: true } }, /is deleted/, 2],
        [{ config: { NOTE_MATERIAL_NORMAL: 'false' }, material: MATS, add: ['m4:3'] }, /type 3.*only when NOTE_MATERIAL_NORMAL/, 3],
        [{ table: Array.from({ length: FEATURED_MAX }, (_, i) => t(`n${i}`)), material: MATS, add: ['m1:1'] }, /501 notes/, 4],
    ];
    for (const [cfg0, why, reads] of cases) {
        const { add = ['m1:1'], ...platformCfg } = cfg0;
        const { it, st, out, h } = await run(setCmd, { ...WHEN, add }, { material: MATS, ...platformCfg });
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], JSON.stringify(cfg0).slice(0, 60));
        assert.match(it.detail, why);
        assert.ok(h.seen.length >= reads - 1, 'the reads that settle it were made');
    }
    const gated = await run(setCmd, { ...WHEN, add: ['m1:1'] }, { config: { NOTE_MATERIAL: 'false' } });
    assert.deepEqual(seq(gated.h), ['POST product/get_common_config', 'POST product/search_item_v2'], 'a gate that refuses stops the reads');
});

test('execute remove: the table without those notes is sent whole; a note that is not there is said; taking out the last note is refused (--clear is the unbind form); nothing to take out is NO_CHANGE_NEEDED', async () => {
    const { h, it } = await run(setCmd, { ...WHEN, remove: ['b', 'zz'] }, { table: [t('a', 1), t('b', 2), t('c', 3)] });
    assert.equal(h.seen.find((s) => s.pathname === SAVE).rawBody, JSON.stringify({ item_id: ITEM, notes: [{ note_id: 'a', note_type: 1 }, { note_id: 'c', note_type: 3 }] }));
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.matched, ['noteIds']);
    assert.equal(it.undo, `xhs item-note-set --item-id ${ITEM} --kind featured --replace a:1,b:2,c:3 --execute`);
    assert.equal(h.seen.some((s) => s.pathname === MATERIAL), false, 'taking a note out looks nothing up');
    const last = await run(setCmd, { ...WHEN, remove: ['a'] }, { table: [t('a', 1)] });
    assert.deepEqual([last.it.outcome, last.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(last.it.detail, /leave the table empty.*--clear/);
    const none = await run(setCmd, { ...WHEN, remove: ['zz'] }, { table: [t('a', 1)] });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('execute replace: the table is exactly the given notes in the given order; notes new to the table are looked up; a type that disagrees with the table is refused; the same table is NO_CHANGE_NEEDED', async () => {
    const { h, it } = await run(setCmd, { ...WHEN, replace: ['m3:2,a:1'] }, { table: [t('a', 1), t('b', 2)], material: MATS });
    assert.equal(h.seen.find((s) => s.pathname === SAVE).rawBody, JSON.stringify({ item_id: ITEM, notes: [{ note_id: 'm3', note_type: 2 }, { note_id: 'a', note_type: 1 }] }));
    assert.deepEqual(it.state.table, { before: 2, after: 2, added: ['m3'], removed: ['b'] });
    assert.equal(it.readBack.info.orderAsSent, true);
    assert.deepEqual(it.readBack.matched, ['noteIds']);
    const own = await run(setCmd, { ...WHEN, replace: ['m3:2,a:1'] }, { table: [t('a', 1), t('b', 2)], material: MATS, reorder: true });
    assert.equal(own.it.readBack.info.orderAsSent, false, 'the platform kept its own order: reported, not judged');
    assert.deepEqual([own.it.outcome, own.it.readBack.matched, own.it.readBack.mismatched], ['ACCEPTED_UNVERIFIED', ['noteIds'], []]);
    const same = await run(setCmd, { ...WHEN, replace: ['a:1,b:2'] }, { table: [t('a', 1), t('b', 2)] });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const retype = await run(setCmd, { ...WHEN, replace: ['a:2'] }, { table: [t('a', 1)] });
    assert.deepEqual([retype.it.outcome, retype.st.writes.length], ['STATE_CONFLICT', 0]);
    const reorder = await run(setCmd, { ...WHEN, replace: ['b:2,a:1'] }, { table: [t('a', 1), t('b', 2)] });
    assert.deepEqual([reorder.st.writes.length, reorder.it.outcome], [1, 'ACCEPTED_UNVERIFIED'], 'the same set in another order is a change the caller asked for');
});

test('execute clear: batch_delete_featured_note {item_id, delete_all}, the table read back empty → VERIFIED_SUCCESS (nothing unverifiable); the undo is the old table; an empty table is NO_CHANGE_NEEDED', async () => {
    const { h, it, out, r } = await run(setCmd, { ...WHEN, clear: true }, { table: [t('a', 1), t('b', 3)] });
    assert.deepEqual(seq(h), ['POST product/get_common_config', 'POST product/search_item_v2', 'POST product/get_featured_notes_by_item_id', 'POST product/batch_delete_featured_note', 'POST product/get_featured_notes_by_item_id']);
    assert.equal(h.seen[3].rawBody, JSON.stringify({ item_id: ITEM, delete_all: true }));
    assert.deepEqual([it.outcome, out.exitCode, it.readBack.matched], ['VERIFIED_SUCCESS', 0, ['noteIds']]);
    assert.equal(it.undo, `xhs item-note-set --item-id ${ITEM} --kind featured --replace a:1,b:3 --execute`);
    assert.deepEqual([r.write.id, it.state.table], ['item.note.featured.clear', { before: 2, after: 0, added: [], removed: ['a', 'b'] }]);
    const empty = await run(setCmd, { ...WHEN, clear: true }, { table: [] });
    assert.deepEqual([empty.it.outcome, empty.st.writes.length, empty.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const ignored = await run(setCmd, { ...WHEN, clear: true }, { table: [t('a', 1)], save: 'ignore' });
    assert.equal(ignored.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.it.readBack.mismatched, [{ field: 'noteIds', requested: [], observed: ['a'] }]);
});

test('a platform that says ok without applying a save → ACCEPTED_UNVERIFIED with both sets, the note named, the recheck read; nothing is sent twice', async () => {
    const { it, st, out } = await run(setCmd, { ...WHEN, add: ['m1:1'] }, { table: [t('a', 1)], material: MATS, save: 'ignore' });
    assert.equal(st.writes.length, 1);
    assert.deepEqual([it.outcome, out.exitCode], ['ACCEPTED_UNVERIFIED', 1]);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'noteIds', requested: ['a', 'm1'], observed: ['a'] }]);
    assert.ok(it.readBack.notes.some((n) => /note m1 was sent but is not in the read-back/.test(n)));
    assert.match(it.recheck, /read before sending anything again: a second save replaces the table again/);
    assert.ok(it.readBack.reads >= 2, 'the read-back was repeated (reads only) before it was believed');
    assert.equal(st.reads.filter((p) => p === FEATURED).length, 1 + 4, 'once before, then the read-back and its three repeats');
});

test('a note the platform drops (judged invalid): reported as such — one that was already marked invalid, one that was kept and one that was new — never as success', async () => {
    const tbl = [t('a', 1), t('bad', 2, INVALID_LINK_STATE), t('old', 3)];
    const { it } = await run(setCmd, { ...WHEN, add: ['m1:1'] }, { table: tbl, material: MATS, drop: ['bad', 'old', 'm1'] });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched[0].requested, ['a', 'bad', 'm1', 'old']);
    const notes = it.readBack.notes.join('\n');
    assert.match(notes, /note bad was already marked invalid \(bindLinkState 2\)/);
    assert.match(notes, /note old was in the table and was sent back, but is not in the read-back/);
    assert.match(notes, /note m1 was sent but is not in the read-back/);
    assert.match(it.detail, /read back differently: noteIds/);
});

test('a note that appears in the table without being sent is reported (someone else changed it); a read-back that lags is read again with a wait, the write sent once', async () => {
    const { it, st } = await run(setCmd, { ...WHEN, remove: ['b'] }, { table: [t('a', 1), t('b', 2)], lag: 2 });
    assert.equal(st.writes.length, 1);
    assert.deepEqual([it.readBack.reads, it.readBack.matched], [3, ['noteIds']]);
    const p = platform({ table: [t('a', 1), t('b', 2)], material: MATS });
    const h = harness(p.handler);
    const base = p.handler;
    let extra = false;
    const h2 = harness((r) => {
        const out = base(r);
        if (r.pathname === SAVE && !extra) { extra = true; p.st.table.push({ noteId: 'stranger', noteType: 1, linkState: 1 }); }
        return out;
    });
    const res = await setCmd.run({ ...WHEN, remove: ['b'] }, h2.ctx);
    assert.ok(res.result.items[0].readBack.notes.some((n) => /note stranger is in the table now but was not sent/.test(n)));
    assert.equal(h.seen.length, 0);
    assert.deepEqual(h2.sleeps.length > 0, true);
});

test('the platform saying no is FAILED with its words, no read-back, exit 1; a table with a note of no usable type is SCHEMA_MISMATCH before the send (FAILED / notSent), --clear still works', async () => {
    const no = await run(setCmd, { ...WHEN, add: ['m1:1'] }, { table: [t('a', 1)], material: MATS, answer: { code: -1, success: false, msg: '笔记不存在' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.it.detail, /笔记不存在/);
    assert.equal(no.st.reads.filter((p) => p === FEATURED).length, 1, 'no read-back after a "no"');
    const odd = platform({ table: [t('a', 1)], material: MATS });
    odd.st.table.push({ noteId: 'b', noteType: undefined, linkState: 1 });
    const h = harness(odd.handler);
    const stuck = await setCmd.run({ ...WHEN, add: ['m1:1'] }, h.ctx);
    assert.deepEqual([stuck.result.items[0].outcome, stuck.result.items[0].notSent], ['FAILED', true]);
    assert.match(stuck.result.items[0].detail, /SCHEMA_MISMATCH.*no usable note_type/);
    assert.equal(odd.st.writes.length, 0);
    const clear = await setCmd.run({ ...WHEN, clear: true }, harness(odd.handler).ctx);
    assert.equal(clear.result.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal('undo' in clear.result.items[0], false, 'a table with a note of unknown type has no put-back command');
});

test('a login stop ends the run: the first read answered 401 → exit 77, nothing sent', async () => {
    const h = harness(() => { throw new Error('unreachable'); });
    h.ctx.transportFactory = () => ({ request: async () => ({ sent: true, status: 401, text: '', responseURL: 'https://ark.xiaohongshu.com/x', contentType: 'text/plain' }), close() {} });
    const out = await setCmd.run({ ...WHEN, clear: true }, h.ctx);
    assert.deepEqual([out.result.items[0].outcome, out.result.items[0].notSent, out.exitCode], ['FAILED', true, 77]);
});

test('--read-current: a preview that reads (read only), shows the whole table and what --execute would do, sends nothing; a conflict is shown as one', async () => {
    const p = platform({ table: [t('a', 1), t('b', 2)], material: MATS });
    const h = harness(p.handler);
    const out = await setCmd.run({ 'item-id': ITEM, kind: 'featured', add: ['m1:1'], 'read-current': true }, h.ctx);
    const r = out.result;
    assert.deepEqual([r.executed, r.summary.overall, out.exitCode, p.st.writes.length], [false, 'PREVIEW_ONLY', 0, 0]);
    assert.deepEqual(seq(h), ['POST product/get_common_config', 'POST product/search_item_v2', 'POST product/get_featured_notes_by_item_id', 'POST product/search_note']);
    assert.deepEqual(r.items[0].request.body, { item_id: ITEM, notes: [{ note_id: 'a', note_type: 1 }, { note_id: 'b', note_type: 2 }, { note_id: 'm1', note_type: 1 }] });
    assert.deepEqual(r.executeWould, { outcome: 'SEND', tableSize: 3, added: ['m1'], removed: [] });
    assert.deepEqual(r.current, { pageOffers: 'featured', listed: true, tableSize: 2, invalidCount: 0 });
    assert.equal(assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${SAVE}`, body: JSON.stringify(r.items[0].request.body) }, 'item.note.featured.save').id, 'item.note.featured.save');
    assert.match(r.note, /nothing was sent/);
    const conflict = await run(setCmd, { 'item-id': ITEM, kind: 'featured', add: ['nope:1'], 'read-current': true }, { table: [], material: MATS });
    assert.equal(conflict.r.executeWould.outcome, 'STATE_CONFLICT');
    assert.match(conflict.r.executeWould.why, /not in the item's 笔记素材库/);
    assert.equal(conflict.st.writes.length, 0);
    const same = await run(setCmd, { 'item-id': ITEM, kind: 'featured', add: ['a:1'], 'read-current': true }, { table: [t('a', 1)] });
    assert.equal(same.r.executeWould.outcome, 'NO_CHANGE_NEEDED');
    await assert.rejects(() => setCmd.run({ 'item-id': ITEM, kind: 'featured', add: ['m1:1'], 'read-current': true, transport: 'http' }, harness(() => { throw new Error('no'); }).ctx), usage,
        'a read-current preview goes through the page transport like the write itself');
});

// ════════ item-note-set: explainer ════════

const EX = { config: { NOTE_MATERIAL: 'false' }, explainer: { enable: false, related: null, notes: ['x1', 'x2', 'x3'] } };

test('explainer --enable: the item row\'s note count and the switch are read, ONE relate_note_to_item {itemId, enable: true, noteIds: []}, the switch read back → VERIFIED_SUCCESS; the note the platform picked is reported', async () => {
    const { h, it, out, r } = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', enable: true, execute: true }, EX);
    assert.deepEqual(seq(h), ['POST product/get_common_config', 'POST product/search_item_v2', 'GET product/list_item_notes', 'POST product/relate_note_to_item', 'GET product/list_item_notes']);
    assert.equal(h.seen[3].rawBody, JSON.stringify({ itemId: ITEM, enable: true, noteIds: [] }));
    assert.deepEqual([it.outcome, out.exitCode, it.readBack.matched, r.write.id], ['VERIFIED_SUCCESS', 0, ['enable'], 'item.note.explainer.set']);
    assert.deepEqual(it.state, { explainer: { enable: { before: false, after: true }, relatedNoteId: { before: null, after: 'x1' } } });
    assert.equal(it.readBack.info.relatedNoteId, 'x1');
    assert.match(it.readBack.info.note, /picks the explainer note itself/);
    assert.equal(it.undo, `xhs item-note-set --item-id ${ITEM} --kind explainer --disable --execute`);
    noSecrets(r);
});

test('explainer --note-id: needs the switch on and a note the list offers (pages read until it is found); already the explainer is NO_CHANGE_NEEDED; the undo is the note it replaced', async () => {
    const on = { ...EX, explainer: { enable: true, related: 'x1', notes: ['x1', 'x2', 'x3'] } };
    const { h, it } = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', 'note-id': 'x3', execute: true }, on);
    assert.equal(h.seen.find((s) => s.pathname === EXPLAIN_SET).rawBody, JSON.stringify({ itemId: ITEM, enable: true, noteIds: ['x3'] }));
    assert.deepEqual([it.outcome, it.readBack.matched], ['VERIFIED_SUCCESS', ['enable', 'relatedNoteId']]);
    assert.equal(it.undo, `xhs item-note-set --item-id ${ITEM} --kind explainer --note-id x1 --execute`);
    const same = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', 'note-id': 'x1', execute: true }, on);
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const off = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', 'note-id': 'x2', execute: true }, EX);
    assert.deepEqual([off.it.outcome, off.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(off.it.detail, /switch .* is off/);
    const unknown = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', 'note-id': 'zz', execute: true }, on);
    assert.deepEqual([unknown.it.outcome, unknown.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(unknown.it.detail, /not one of the item's public approved notes/);
    const many = { ...EX, explainer: { enable: true, related: null, notes: Array.from({ length: 25 }, (_, i) => `y${i}`) } };
    const deep = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', 'note-id': 'y22', execute: true }, many);
    assert.equal(deep.h.seen.filter((s) => s.pathname === EXPLAIN).length, 3 + 1, 'three pages to find it, one read-back');
    assert.equal(deep.it.outcome, 'VERIFIED_SUCCESS');
    const short = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', 'note-id': 'y22', 'max-pages': '2', execute: true }, many);
    assert.equal(short.it.outcome, 'STATE_CONFLICT');
    assert.match(short.it.detail, /raise --max-pages/);
});

test('explainer --disable: off is sent with noteIds [], the undo turns it on and names the note it had; already off is NO_CHANGE_NEEDED', async () => {
    const on = { ...EX, explainer: { enable: true, related: 'x2', notes: ['x1', 'x2'] } };
    const { h, it } = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', disable: true, execute: true }, on);
    assert.equal(h.seen.find((s) => s.pathname === EXPLAIN_SET).rawBody, JSON.stringify({ itemId: ITEM, enable: false, noteIds: [] }));
    assert.deepEqual([it.outcome, it.readBack.matched], ['VERIFIED_SUCCESS', ['enable']]);
    assert.match(it.undo, /--kind explainer --enable --execute {3}then {3}xhs item-note-set --item-id I100 --kind explainer --note-id x2 --execute/);
    const off = await run(setCmd, { 'item-id': ITEM, kind: 'explainer', disable: true, execute: true }, EX);
    assert.deepEqual([off.it.outcome, off.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('explainer: the page\'s own conditions — a shop offered 设置精选笔记, an item with no published note — and a state the platform does not state are refused before sending; a platform that ignores the write is ACCEPTED_UNVERIFIED', async () => {
    const o = { 'item-id': ITEM, kind: 'explainer', enable: true, execute: true };
    const featured = await run(setCmd, o, { ...EX, config: { NOTE_MATERIAL: 'true' } });
    assert.deepEqual([featured.it.outcome, featured.st.writes.length, featured.h.seen.length], ['STATE_CONFLICT', 0, 2]);
    assert.match(featured.it.detail, /offers 设置精选笔记/);
    const none = await run(setCmd, o, { ...EX, item: { product_note_num: 0 } });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(none.it.detail, /no published note/);
    const unstated = await run(setCmd, o, { ...EX, item: { product_note_num: undefined } });
    assert.deepEqual([unstated.it.outcome, unstated.it.notSent, unstated.st.writes.length], ['FAILED', true, 0]);
    assert.match(unstated.it.detail, /SCHEMA_MISMATCH.*no product_note_num/);
    const noEnable = await run(setCmd, o, { ...EX, omit: { enable: true } });
    assert.deepEqual([noEnable.it.outcome, noEnable.it.notSent], ['FAILED', true]);
    assert.match(noEnable.it.detail, /does not state whether 展示讲解笔记 is on/);
    const ignored = await run(setCmd, o, { ...EX, save: 'ignore' });
    assert.equal(ignored.st.writes.length, 1);
    assert.deepEqual([ignored.it.outcome, ignored.it.readBack.mismatched], ['ACCEPTED_UNVERIFIED', [{ field: 'enable', requested: true, observed: false }]]);
    assert.match(ignored.it.recheck, /xhs item-notes --item-id I100 --kind explainer/);
    const says = await run(setCmd, o, { ...EX, answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([says.it.outcome, says.out.exitCode], ['FAILED', 1]);
});

// ════════ item-note-set: usage and the transport ════════

test('usage is checked before anything is read or sent: kind, exactly one action, options of the other module, types, ids, the 500 limit', async () => {
    const bad = [
        {}, { kind: 'x', clear: true }, { kind: 'featured' }, { kind: 'featured', add: ['a:1'], remove: ['b'] }, { kind: 'featured', clear: true, replace: ['a:1'] }, { kind: 'featured', add: ['a'] },
        { kind: 'featured', add: ['a:5'] }, { kind: 'featured', add: ['a:1', 'a:1'] }, { kind: 'featured', remove: ['a:1'] }, { kind: 'featured', replace: ['a'] }, { kind: 'featured', clear: true, 'note-type': '1' },
        { kind: 'featured', remove: ['a'], 'note-type': '1' }, { kind: 'featured', add: ['a:1'], enable: true }, { kind: 'featured', add: ['a:1'], 'note-id': 'x' }, { kind: 'featured', add: ['a:1'], 'max-pages': '2' },
        { kind: 'featured', add: ['a b:1'] }, { kind: 'featured', add: ['a:1'], 'note-type': '9' }, { kind: 'featured', clear: true, 'read-current': true },
        { kind: 'featured', replace: Array.from({ length: FEATURED_MAX + 1 }, (_, i) => `n${i}:1`) },
        { kind: 'explainer' }, { kind: 'explainer', enable: true, disable: true }, { kind: 'explainer', enable: true, 'note-id': 'x' }, { kind: 'explainer', 'note-id': 'a b' },
        { kind: 'explainer', enable: true, add: ['a:1'] }, { kind: 'explainer', enable: true, clear: true }, { kind: 'explainer', enable: true, 'note-type': '1' },
        { kind: 'explainer', enable: true, 'max-pages': '2' }, { kind: 'explainer', 'note-id': 'x', 'max-pages': '0' }, { kind: 'explainer', 'note-id': 'x', 'max-pages': 'many' },
        { 'item-id': '', kind: 'featured', clear: true }, { 'item-id': 'a b', kind: 'featured', clear: true },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => setCmd.run({ 'item-id': ITEM, ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts).slice(0, 80));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('a write never goes over direct HTTP: refused before anything is announced, read or sent — by flag and by XHS_TRANSPORT; a plain preview is a preview whatever transport is asked for', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => setCmd.run({ ...WHEN, clear: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => setCmd.run({ ...WHEN, clear: true }, viaEnv.ctx), usage);
    assert.equal(viaEnv.seen.length, 0);
    const pre = await setCmd.run({ 'item-id': ITEM, kind: 'featured', clear: true, transport: 'http' }, h.ctx);
    assert.equal(pre.result.summary.overall, 'PREVIEW_ONLY');
});

test('every request of both commands is made as itemark, the application of the page, whatever the path; the featured save is signed as itemark although its path names no service', async () => {
    const apps = [];
    for (const [cmd, opts, cfg0] of [
        [setCmd, { ...WHEN, add: ['m1:1'] }, { table: [t('a', 1)], material: MATS }],
        [setCmd, { ...WHEN, clear: true }, { table: [t('a', 1)] }],
        [setCmd, { 'item-id': ITEM, kind: 'explainer', enable: true, execute: true }, EX],
    ]) {
        const p = platform(cfg0);
        const h = harness(p.handler);
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const tr = make(...a);
            const request = tr.request.bind(tr);
            tr.request = (r, o) => { apps.push([new URL(r.url).pathname, o?.app]); return request(r, o); };
            return tr;
        };
        await cmd.run(opts, h.ctx);
    }
    assert.ok(apps.length >= 14);
    assert.deepEqual([...new Set(apps.map(([, a]) => a))], ['itemark']);
    assert.ok(apps.some(([p]) => p === SAVE), 'the save path is among them');
});

test('nothing but a read, the one registered write and the reads after it is sent; no other write path is touched; secrets of the rows never reach a result', async () => {
    const r = await run(setCmd, { ...WHEN, add: ['m1:1', 'm3:2'] }, { table: [t('a', 1), t('bad', 2, 2)], material: MATS });
    for (const s of r.h.seen) assert.equal(s.method === 'GET' || isReadRequest('POST', s.pathname, s.body) || s.pathname === SAVE, true, s.pathname);
    assert.equal(r.h.seen.filter((s) => s.pathname === SAVE).length, 1);
    assert.equal(r.h.seen.some((s) => s.pathname === CLEAR || s.pathname === EXPLAIN_SET), false);
    noSecrets(r.r, 'the write result');
    for (const phrase of ['Authorization', 'cookie', 'a1=']) assert.equal(shown(r.r).includes(phrase), false, phrase);
});

// ════════ through the CLI ════════

test('through the CLI: bad options exit 2 without touching the browser, the previews need no browser, both commands are listed and helped', async () => {
    const chrome = await fakeChrome();
    try {
        const env = { XHS_CDP_ENDPOINT: chrome.endpoint };
        for (const argv of [['item-notes'], ['item-notes', '--item-id', ITEM, '--kind', 'x'], ['item-note-set'], ['item-note-set', '--item-id', ITEM], ['item-note-set', '--item-id', ITEM, '--kind', 'featured'],
            ['item-note-set', '--item-id', ITEM, '--kind', 'featured', '--add', 'a'], ['item-note-set', '--item-id', ITEM, '--kind', 'explainer', '--enable', '--disable']]) {
            assert.equal((await cli(argv, env)).code, 2, argv.join(' '));
        }
        const pre = await cli(['item-note-set', '--item-id', ITEM, '--kind', 'featured', '--clear'], env);
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { item_id: ITEM, delete_all: true });
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        assert.match(help.stdout, /\n  item-notes /);
        assert.match(help.stdout, /\n  item-note-set /);
        assert.match((await cli(['item-notes', '--help'], {})).stdout, /xsec tokens and authors/);
        assert.match((await cli(['item-note-set', '--help'], {})).stdout, /REPLACES the table/);
        assert.equal(EXPLAINER_PAGE_SIZE, 10);
    } finally { await chrome.close(); }
});

test('over HTTP the explainer read can be refused with code -1 and no words (an unsigned request to an XYS-enforcing endpoint, 2026-10-13): the error carries the hint to use the page transport; over the page it carries none', async () => {
    const p = platform({});
    const refuse = (r) => (r.pathname === EXPLAIN ? { code: -1, success: false, msg: '', data: null } : p.handler(r));
    await assert.rejects(() => readCmd.run({ 'item-id': ITEM, kind: 'explainer', transport: 'http' }, harness(refuse).ctx),
        (e) => e.code === 'PLATFORM_ERROR' && /answered code -1/.test(e.message) && /page transport/.test(e.hint) && /XYS/.test(e.hint));
    await assert.rejects(() => readCmd.run({ 'item-id': ITEM, kind: 'explainer' }, harness(refuse).ctx), (e) => e.code === 'PLATFORM_ERROR' && !e.hint);
});
