// `ad-notes` and src/ad/notes.mjs: the 乘风 note picker's reads, the page's judgement of a row, and the manual part of r2MaterialSetting.
//
// The account has no note (every find_notes answer so far was {total: 0, notes: []}), so each row below is the PAGE CODE's reading of a row, with fictitious values — ids, source and
// content types, flags. The three request shapes the platform was asked for live (an unknown note id: batch_note {notes: [], total: 0}, note_relate_spu {relateSpuInfos: []},
// batch-check {succNoteIdList: [], failNoteIdMap: {id: 笔记id不合法，没查到笔记信息}}) are the ones the readers are shaped on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/ad-notes.mjs';
import {
    COMPONENT, MAX_R2_NOTE_COUNT, NOTE_CONTENT, NOTE_SOURCE, NOTE_STATUS_BLOCK, PAGE_SIZES, RELATE_CHUNK, RELATION_KIND, RELATION_NAMES, batchCheckBody, batchNoteBody, beijingText, blockReasons, boundElsewhere,
    contentOption, findNotesQuery, manualEntry, manualMaterialSetting, manualNoteIdsOf, manualReadBack, noteKindLabel, noteView, pageAsksRelation, pageSizeOption, parseNoteEntry,
    planManualNotes, readBatchCheck, readBatchNotes, readNoteList, readNoteRow, readRelations, readWhitelist, relatesTo, relationKind, seenManualNoteIds, sourceDefaulted, sourceOption,
    validRelations, whitelistBody,
} from '../src/ad/notes.mjs';
import { GET_READ_EXEMPT, READ_POSTS, getLooksLikeWrite, isReadRequest } from '../src/read-guard.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const P = '/api/edith/ad/';
const SPU = 'spu-aaa-001';                     // fictitious ids throughout
const SPU2 = 'spu-bbb-002';
const N1 = 'note-0001';
const N2 = 'note-0002';
const N3 = 'note-0003';
const MARK = { title: 'TITLE-MARK', image: 'IMAGE-MARK', author: 'AUTHOR-MARK', reason: 'REASON-MARK' };

const row = (id, extra = {}) => ({
    noteId: id, noteSourceType: 1, noteType: 1, title: `${MARK.title}-${id}`, image: `https://img.example/${MARK.image}-${id}`, author: `${MARK.author}-${id}`,
    createTime: 1760000000000, status: 0, ...extra,
});

// ──────────────── the pure side ────────────────

test('findNotesQuery: the picker\'s keys in the picker\'s order, undefined dropped, an empty keyword sent as keyword=, goods carry marketingTarget 3 and live carries none', () => {
    assert.deepEqual(Object.entries(findNotesQuery({ page: 2, pageSize: 20 })), [
        ['page', 2], ['pageSize', 20], ['keyword', ''], ['noteType', 1], ['productNote', false], ['singleProductNote', false], ['multiProductNote', false], ['marketingTarget', 3],
    ]);
    const kw = findNotesQuery({ keyword: 'abc', sourceType: null, contentType: 2 });
    assert.equal('noteType' in kw, false, 'a keyword search across every tab sends no noteType');
    assert.equal(kw.noteContentType, 2);
    assert.equal(kw.keyword, 'abc');
    const live = findNotesQuery({ promote: 'live', liveUserId: 'user-live-1' });
    assert.equal('marketingTarget' in live, false);
    assert.equal('liveUserId' in live, false, 'the live picker lists with no live user (module 83613 @1538200); the live user goes into batch-check only');
});

test('findNotesQuery / batchCheckBody: defaults are the picker\'s, an explicit value (0 included) is never replaced by a default', () => {
    const d = findNotesQuery();
    assert.equal(d.page, 1);
    assert.equal(d.pageSize, 10);
    assert.equal(d.marketingTarget, 3);
    assert.equal(findNotesQuery({ marketingTarget: 0 }).marketingTarget, 0);
    assert.equal(batchCheckBody({ spuId: SPU, noteIds: [N1], marketingTarget: 0, optimizeTarget: 0 }).marketingTarget, 0);
    assert.equal(batchCheckBody({ spuId: SPU, noteIds: [N1], marketingTarget: 0, optimizeTarget: 0 }).optimizeTarget, 0, '点击量 is optimizeTarget 0: a real value');
    assert.equal(batchCheckBody({ promote: 'live', liveUserId: 'u', noteIds: [N1] }).marketingTarget, 8);
    assert.equal(batchCheckBody({ promote: 'live', liveUserId: 'u', noteIds: [N1] }).optimizeTarget, 84);
});

test('options: tabs by name or number, "any" only with a keyword, content type, page sizes the picker offers', () => {
    assert.deepEqual(sourceOption(undefined), { type: 1, name: '我的笔记' });
    assert.throws(() => sourceOption(''), usage, 'an empty --source is not the default');
    assert.throws(() => contentOption(''), usage, 'an empty --content-type is not the default');
    assert.deepEqual(contentOption('视频'), { value: 2, name: '视频笔记' });
    assert.deepEqual(contentOption('2'), { value: 2, name: '视频笔记' });
    assert.deepEqual(contentOption('1'), { value: 1, name: '图文笔记' });
    assert.deepEqual(contentOption('全部'), { value: undefined, name: 'all' });
    assert.deepEqual(contentOption('VIDEO'), { value: 2, name: '视频笔记' });
    assert.deepEqual(sourceOption('买手笔记'), { type: 7, name: '买手笔记' });
    assert.deepEqual(sourceOption('12'), { type: 12, name: '广告素材' });
    assert.deepEqual(sourceOption('any', { keyword: 'x' }), { type: null, name: 'any' });
    assert.throws(() => sourceOption('any'), usage);
    assert.throws(() => sourceOption('99'), usage);
    assert.throws(() => sourceOption('其他'), usage);
    assert.deepEqual(contentOption(undefined), { value: undefined, name: 'all' });
    assert.deepEqual(contentOption('video'), { value: 2, name: '视频笔记' });
    assert.deepEqual(contentOption('图文'), { value: 1, name: '图文笔记' });
    assert.throws(() => contentOption('gif'), usage);
    assert.equal(pageSizeOption(undefined), 10);
    assert.equal(pageSizeOption('50'), 50);
    for (const bad of ['5', '60', '15', 'x']) assert.throws(() => pageSizeOption(bad), usage, bad);
    assert.deepEqual(PAGE_SIZES, [10, 20, 30, 40, 50]);
});

test('parseNoteEntry: noteId or spuId:noteId, ids of letters, digits, - and _ only', () => {
    assert.deepEqual(parseNoteEntry(N1), { spuId: null, noteId: N1 });
    assert.deepEqual(parseNoteEntry(`${SPU}:${N1}`), { spuId: SPU, noteId: N1 });
    for (const bad of ['a:b:c', ':n', 's:', 'a b', 'note/1', '', 'n;1']) assert.throws(() => parseNoteEntry(bad), usage, bad);
});

test('planManualNotes: one SPU takes bare ids; several SPUs need spuId:noteId and every SPU needs a note; live is a plain list; the same note under two SPUs is fine, twice under one is not', () => {
    assert.deepEqual(planManualNotes({ entries: [N1, N2], spuIds: [SPU] }), { promote: 'goods', groups: [{ spuId: SPU, noteIds: [N1, N2] }], noteIds: [N1, N2] });
    assert.deepEqual(planManualNotes({ entries: [`${SPU}:${N1}`], spuIds: [SPU] }).groups, [{ spuId: SPU, noteIds: [N1] }]);
    assert.throws(() => planManualNotes({ entries: [N1], spuIds: [SPU, SPU2] }), (e) => usage(e) && /spuId.*noteId/.test(e.message));
    const two = planManualNotes({ entries: [`${SPU}:${N1}`, `${SPU2}:${N1}`, `${SPU2}:${N2}`], spuIds: [SPU, SPU2] });
    assert.deepEqual(two.groups, [{ spuId: SPU, noteIds: [N1] }, { spuId: SPU2, noteIds: [N1, N2] }]);
    assert.deepEqual(two.noteIds, [N1, N2], 'a note shared by two SPUs is one note of the plan');
    assert.throws(() => planManualNotes({ entries: [`${SPU}:${N1}`], spuIds: [SPU, SPU2] }), (e) => usage(e) && new RegExp(SPU2).test(e.message), 'an SPU with no note is refused, as the page refuses it');
    assert.throws(() => planManualNotes({ entries: [`spu-zzz:${N1}`], spuIds: [SPU] }), (e) => usage(e) && /not one of --spu-id/.test(e.message));
    assert.throws(() => planManualNotes({ entries: [N1, N1], spuIds: [SPU] }), (e) => usage(e) && /twice/.test(e.message));
    assert.throws(() => planManualNotes({ entries: [], spuIds: [SPU] }), usage);
    assert.throws(() => planManualNotes({ entries: [N1], spuIds: [] }), (e) => usage(e) && /at least one --spu-id/.test(e.message));
    const live = planManualNotes({ entries: [N1, N2], promote: 'live' });
    assert.deepEqual(live.groups, [{ spuId: null, noteIds: [N1, N2] }]);
    assert.throws(() => planManualNotes({ entries: [`${SPU}:${N1}`], promote: 'live' }), usage);
    assert.throws(() => planManualNotes({ entries: [N1, N1], promote: 'live' }), usage);
});

test('planManualNotes: 200 different notes are the page\'s limit for one plan (goods); 201 are refused before anything is read, live has no cap of the picker\'s own', () => {
    const ids = (n) => Array.from({ length: n }, (_, i) => `note-${String(i).padStart(4, '0')}`);
    assert.equal(planManualNotes({ entries: ids(MAX_R2_NOTE_COUNT), spuIds: [SPU] }).noteIds.length, MAX_R2_NOTE_COUNT);
    assert.throws(() => planManualNotes({ entries: ids(MAX_R2_NOTE_COUNT + 1), spuIds: [SPU] }), (e) => usage(e) && /200/.test(e.message));
    assert.equal(planManualNotes({ entries: ids(MAX_R2_NOTE_COUNT + 1), promote: 'live' }).noteIds.length, MAX_R2_NOTE_COUNT + 1);
});

test('readNoteRow: noteId is required, the fields a decision rests on are checked by type, a missing field stays null (the page\'s defaults are not applied), unknown fields are reported by name', () => {
    const r = readNoteRow(row(N1, { hasShopCard: true, someNewField: 7 }));
    assert.equal(r.noteId, N1);
    assert.equal(r.noteSourceType, 1);
    assert.equal(r.hasShopCard, true);
    assert.deepEqual(r.unreadFields, ['someNewField']);
    const bare = readNoteRow({ noteId: N2 });
    assert.equal(bare.noteSourceType, null, 'not stated is not 我的笔记');
    assert.equal(bare.noteType, null);
    assert.equal(bare.status, null);
    assert.equal(bare.hasShopCard, null);
    for (const bad of [{}, { noteId: '' }, { noteId: 5 }, { noteId: 'a b' }, null, 'x', [row(N1)]]) assert.throws(() => readNoteRow(bad), mismatch, JSON.stringify(bad));
    for (const bad of [{ status: '2' }, { disable: 'yes' }, { noteSourceType: 1.5 }, { hasShopCard: 'true' }, { cooperateState: 2 }, { createTime: {} }, { title: 5 }, { invalidItem: 'x' }]) {
        assert.throws(() => readNoteRow({ noteId: N1, ...bad }), mismatch, JSON.stringify(bad));
    }
    assert.equal(readNoteRow({ noteId: N1, hasShopCard: 1 }).hasShopCard, true, '0 and 1 are read as flags');
    assert.equal(readNoteRow({ noteId: N1, hasShopCard: 0 }).hasShopCard, false);
});

test('readNoteList: total is required; a missing notes list is empty only when the total is 0; the real empty answer is {total: 0, notes: []}', () => {
    assert.deepEqual(readNoteList({ total: 0, notes: [] }), { total: 0, rows: [], keys: ['notes', 'total'] });
    assert.equal(readNoteList({ total: 0 }).rows.length, 0, 'an empty list may be left out when the total says there is nothing');
    assert.equal(readNoteList({ total: 2, notes: [row(N1), row(N2)] }).rows.length, 2);
    assert.throws(() => readNoteList({ total: 3 }), mismatch, 'a missing list with a total is a changed answer, not an empty result');
    assert.throws(() => readNoteList({ notes: [] }), mismatch, 'no total');
    assert.throws(() => readNoteList({ total: '2', notes: [] }), mismatch);
    assert.throws(() => readNoteList({ total: -1, notes: [] }), mismatch);
    assert.throws(() => readNoteList({ total: 1, notes: {} }), mismatch);
    assert.throws(() => readNoteList(null), mismatch);
    assert.throws(() => readNoteList({ total: 1, notes: [{ title: 'no id' }] }), mismatch);
});

test('readBatchNotes: an asked id may be absent (unknown note), a row nobody asked for or one returned twice is a changed answer; the real unknown-id answer is {notes: [], total: 0}', () => {
    const none = readBatchNotes({ notes: [], total: 0 }, [N1]);
    assert.deepEqual(none.missing, [N1]);
    assert.deepEqual(none.rows, []);
    const some = readBatchNotes({ notes: [row(N2)], total: 1 }, [N1, N2]);
    assert.deepEqual(some.missing, [N1]);
    assert.equal(some.rows[0].noteId, N2);
    assert.throws(() => readBatchNotes({ notes: [row(N3)] }, [N1]), (e) => mismatch(e) && /not asked for/.test(e.message));
    assert.throws(() => readBatchNotes({ notes: [row(N1), row(N1)] }, [N1]), (e) => mismatch(e) && /twice/.test(e.message));
    assert.throws(() => readBatchNotes({ notes: 'x' }, [N1]), mismatch);
    assert.throws(() => readBatchNotes({ total: 0 }, [N1]), (e) => mismatch(e) && /no notes list/.test(e.message), 'a missing list is not an empty result: the real answer to an unknown id has the key');
    assert.throws(() => readBatchNotes({ notes: null }, [N1]), mismatch);
    assert.throws(() => readBatchNotes(null, [N1]), mismatch);
});

test('readRelations: grouped by note, the same (note, spu) pair once, hasValidSku kept as stated; an unasked note or a row without ids is a changed answer; the real unknown-id answer is {relateSpuInfos: []}', () => {
    const r = readRelations({ relateSpuInfos: [
        { noteId: N1, spuId: SPU, hasValidSku: true }, { noteId: N1, spuId: SPU, hasValidSku: true }, { noteId: N1, spuId: SPU2, hasValidSku: false }, { noteId: N2, spuId: SPU },
    ] }, [N1, N2, N3]);
    assert.deepEqual(r.byNote.get(N1), [{ spuId: SPU, hasValidSku: true }, { spuId: SPU2, hasValidSku: false }]);
    assert.deepEqual(r.byNote.get(N2), [{ spuId: SPU, hasValidSku: null }], 'a flag the row does not state is null, not false');
    assert.equal(r.byNote.has(N3), false);
    assert.equal(readRelations({ relateSpuInfos: [] }, [N1]).byNote.size, 0);
    assert.throws(() => readRelations({ relateSpuInfos: [{ noteId: N3, spuId: SPU }] }, [N1]), mismatch);
    assert.throws(() => readRelations({ relateSpuInfos: [{ noteId: N1 }] }, [N1]), mismatch);
    assert.throws(() => readRelations({ relateSpuInfos: [{ noteId: N1, spuId: SPU, hasValidSku: 'y' }] }, [N1]), mismatch);
    assert.throws(() => readRelations({ relateSpuInfos: {} }, [N1]), mismatch);
    assert.throws(() => readRelations({}, [N1]), (e) => mismatch(e) && /no relateSpuInfos list/.test(e.message), 'a missing list is not an empty relation: the real answer to an unknown id has the key');
    assert.throws(() => readRelations({ relateSpuInfos: null }, [N1]), mismatch);
});

test('readBatchCheck: every asked note must be accounted for in succNoteIdList or failNoteIdMap; the real unknown-id answer carries the platform\'s words per note', () => {
    const r = readBatchCheck({ succNoteIdList: [N1], failNoteIdMap: { [N2]: '笔记id不合法，没查到笔记信息' } }, [N1, N2]);
    assert.deepEqual([...r.ok], [N1]);
    assert.equal(r.failed.get(N2), '笔记id不合法，没查到笔记信息');
    assert.deepEqual([...readBatchCheck({ succNoteIdList: [], failNoteIdMap: { [N1]: 'x' } }, [N1]).ok], []);
    assert.deepEqual([...readBatchCheck({ succNoteIdList: [N1] }, [N1]).ok], [N1], 'an empty map may be left out');
    assert.equal(readBatchCheck({ failNoteIdMap: { [N1]: 'no' } }, [N1]).failed.size, 1, 'and so may an empty list');
    assert.throws(() => readBatchCheck({ succNoteIdList: [N1] }, [N1, N2]), (e) => mismatch(e) && /neither/.test(e.message), 'a note in neither is unanswered');
    assert.throws(() => readBatchCheck({}, [N1]), mismatch);
    assert.throws(() => readBatchCheck({ succNoteIdList: [N3] }, [N1]), (e) => mismatch(e) && /not asked for/.test(e.message));
    assert.throws(() => readBatchCheck({ succNoteIdList: [N1], failNoteIdMap: { [N1]: 'x' } }, [N1]), (e) => mismatch(e) && /both/.test(e.message));
    assert.throws(() => readBatchCheck({ succNoteIdList: 'x' }, [N1]), mismatch);
});

test('readWhitelist: every name asked for must be answered with a boolean (an absent one is not "off" here)', () => {
    const names = ['note_disable_white_list', 'arkad_r2_ube'];
    assert.deepEqual(readWhitelist({ note_disable_white_list: false, arkad_r2_ube: true, extra: true }, names), { note_disable_white_list: false, arkad_r2_ube: true });
    assert.throws(() => readWhitelist({ note_disable_white_list: false }, names), mismatch);
    assert.throws(() => readWhitelist({ note_disable_white_list: false, arkad_r2_ube: 'true' }, names), mismatch);
    assert.deepEqual(whitelistBody(names), { checkNameList: names });
});

test('relationKind / noteKindLabel / pageAsksRelation follow the page\'s own helpers (module 59653 K_, module 57744 yy)', () => {
    const n = (extra) => readNoteRow({ noteId: N1, ...extra });
    assert.equal(relationKind(n({ hasShopCard: true })), RELATION_KIND.shopCard);
    assert.equal(relationKind(n({ cooperateState: true, cooperateComponentType: COMPONENT.goods })), RELATION_KIND.pgyComponent);
    assert.equal(relationKind(n({ cooperateState: true, cooperateComponentType: COMPONENT.shop })), RELATION_KIND.none, 'a shop component is not a goods component');
    assert.equal(relationKind(n({ noteSourceType: NOTE_SOURCE['买手笔记'] })), RELATION_KIND.buyer);
    assert.equal(relationKind(n({ hasShopGoods: true })), RELATION_KIND.shopping);
    assert.equal(relationKind(n({})), RELATION_KIND.none);
    assert.equal(relationKind(n({ hasShopCard: true, hasShopGoods: true })), RELATION_KIND.shopCard, 'the first matching kind wins');
    assert.equal(noteKindLabel(n({ hasShopCard: true })), '商品笔记');
    assert.equal(noteKindLabel(n({ hasShop: true })), '店铺笔记');
    assert.equal(noteKindLabel(n({ templateName: 'tpl' })), '私信笔记');
    assert.equal(noteKindLabel(n({ templateName: '' })), '普通笔记');
    assert.equal(noteKindLabel(n({ hasLiveTrailer: true })), '直播预告笔记');
    assert.equal(noteKindLabel(n({ pgyNoteType: 1 })), '商单笔记');
    assert.equal(noteKindLabel(n({ pgyNoteType: 2 })), '集市授权笔记');
    assert.equal(noteKindLabel(n({})), '普通笔记');
    // the pickers ask for the relation of 买手笔记 rows and of 我的笔记 rows that are 购物笔记
    assert.equal(pageAsksRelation(n({ noteSourceType: 7 })), true);
    assert.equal(pageAsksRelation(n({ noteSourceType: 1, hasShopGoods: true })), true);
    assert.equal(pageAsksRelation(n({ noteSourceType: 1, hasShopCard: true, hasShopGoods: true })), false, 'a 商品笔记 is not asked');
    assert.equal(pageAsksRelation(n({ noteSourceType: 2, hasShopGoods: true })), false);
    assert.equal(pageAsksRelation(n({ noteSourceType: 1 })), false);
});

test('blockReasons: a status of the page\'s table, the 禁用 flag only on note_disable_white_list, the shop component and the invalid buyer-note product only for goods — and nothing else', () => {
    const n = (extra) => readNoteRow({ noteId: N1, ...extra });
    assert.deepEqual(blockReasons(n({ status: 0 })), []);
    assert.deepEqual(blockReasons(n({ status: 1 })), [], 'status 1 (不属于该客户) is a known value that does not disable a row');
    for (const code of Object.keys(NOTE_STATUS_BLOCK)) {
        const r = blockReasons(n({ status: Number(code) }));
        assert.equal(r.length, 1, `status ${code}`);
        assert.equal(r[0].rule, 'status');
        assert.equal(r[0].label, NOTE_STATUS_BLOCK[code].label);
    }
    assert.deepEqual(blockReasons(n({ status: 99 })), [], 'a status the page has no entry for does not block');
    assert.deepEqual(blockReasons(n({ disable: 1 })), [], 'disable counts only for accounts on note_disable_white_list');
    assert.equal(blockReasons(n({ disable: 1, disableReason: MARK.reason }), { useApiNoteDisable: true })[0].rule, 'disable');
    assert.deepEqual(blockReasons(n({ disable: 0 }), { useApiNoteDisable: true }), []);
    const shop = n({ cooperateState: true, cooperateComponentType: COMPONENT.shop });
    assert.equal(blockReasons(shop)[0].rule, 'shop-component');
    assert.deepEqual(blockReasons(shop, { goods: false }), [], 'the rule is the goods flows\'');
    assert.deepEqual(blockReasons(n({ cooperateState: false, cooperateComponentType: COMPONENT.shop })), []);
    assert.deepEqual(blockReasons(n({ cooperateState: true, cooperateComponentType: COMPONENT.goods })), []);
    const buyer = n({ noteSourceType: 7, invalidItem: true });
    assert.equal(blockReasons(buyer)[0].rule, 'invalid-item');
    assert.deepEqual(blockReasons(buyer, { goods: false }), []);
    assert.deepEqual(blockReasons(n({ noteSourceType: 1, invalidItem: true })), [], 'invalidItem blocks 买手笔记 only');
    assert.equal(blockReasons(n({ status: 3, noteSourceType: 7, invalidItem: true })).length, 2, 'reasons add up');
});

test('boundElsewhere: a 买手笔记 or 购物笔记 whose related products do not include this SPU is 「已绑定其他商品」; no relation rows is left to the platform; other notes are never bound', () => {
    const buyer = readNoteRow({ noteId: N1, noteSourceType: 7 });
    const shopping = readNoteRow({ noteId: N2, noteSourceType: 1, hasShopGoods: true });
    const plain = readNoteRow({ noteId: N3, noteSourceType: 1 });
    const v = (spuId, hasValidSku = true) => ({ spuId, hasValidSku });
    assert.equal(boundElsewhere(buyer, SPU, [v(SPU)]), null);
    assert.match(boundElsewhere(buyer, SPU, [v(SPU2)]), /已绑定其他商品/);
    assert.match(boundElsewhere(shopping, SPU, [v(SPU2), v('spu-ccc')]), /购物笔记已绑定其他商品/);
    assert.equal(boundElsewhere(shopping, SPU, [v(SPU2), v(SPU)]), null, 'related to several products, one of them this one');
    assert.equal(boundElsewhere(buyer, SPU, []), null);
    assert.equal(boundElsewhere(buyer, SPU, undefined), null);
    assert.equal(boundElsewhere(plain, SPU, [v(SPU2)]), null);
    // spuInfo holds the relation rows with a valid SKU only (the wrapper filters on hasValidSku): a relation the page would not keep does not bind
    assert.equal(boundElsewhere(buyer, SPU, [v(SPU2, false)]), null);
    assert.equal(boundElsewhere(buyer, SPU, [{ spuId: SPU2, hasValidSku: null }]), null, 'a flag the row does not state is not "valid"');
    assert.match(boundElsewhere(buyer, SPU, [v(SPU2, false), v('spu-ccc')]), /已绑定其他商品/);
});

test('validRelations / relatesTo: a relation counts when its row states hasValidSku true, as the page\'s spuInfo holds it', () => {
    const rel = [{ spuId: SPU, hasValidSku: true }, { spuId: SPU2, hasValidSku: false }, { spuId: 'spu-ccc', hasValidSku: null }];
    assert.deepEqual(validRelations(rel), [{ spuId: SPU, hasValidSku: true }]);
    assert.equal(relatesTo(rel, SPU), true);
    assert.equal(relatesTo(rel, SPU2), false, 'related, but with no valid SKU: the page does not keep it');
    assert.equal(relatesTo(rel, 'spu-ccc'), false);
    assert.equal(relatesTo(rel, 'spu-zzz'), false);
    assert.deepEqual(validRelations(undefined), []);
    assert.equal(relatesTo(null, SPU), false);
});

test('manualEntry: noteRecType 0 (非推荐笔记), the row\'s noteSourceType and noteType; a missing source is the picker\'s own default 1 and is reported; a missing noteType is not guessed', () => {
    assert.deepEqual(manualEntry(readNoteRow(row(N1, { noteSourceType: 7, noteType: 2 }))), { noteId: N1, noteSourceType: 7, noteRecType: 0, noteType: 2 });
    const noSource = readNoteRow({ noteId: N1, noteType: 1 });
    assert.equal(sourceDefaulted(noSource), true);
    assert.deepEqual(manualEntry(noSource), { noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 1 });
    assert.equal(sourceDefaulted(readNoteRow({ noteId: N1, noteSourceType: 0 })), true, 'the page\'s || treats 0 as missing as well');
    assert.equal(sourceDefaulted(readNoteRow(row(N1))), false);
    assert.throws(() => manualEntry(readNoteRow({ noteId: N1, noteSourceType: 1 })), (e) => mismatch(e) && /noteType/.test(e.message));
    assert.deepEqual(Object.keys(manualEntry(readNoteRow(row(N1)))), ['noteId', 'noteSourceType', 'noteRecType', 'noteType'], 'only the four keys the page sends');
});

test('manualMaterialSetting: goods → one entry per SPU in --spu-id order with its notes in --note-id order; live → [{noteSetting}]', () => {
    const rowsById = new Map([N1, N2, N3].map((id, i) => [id, readNoteRow(row(id, { noteType: (i % 2) + 1 }))]));
    const goods = manualMaterialSetting({ groups: [{ spuId: SPU, noteIds: [N2, N1] }, { spuId: SPU2, noteIds: [N1] }], rowsById });
    assert.deepEqual(goods, [
        { ecomBizSpuId: SPU, noteSetting: [{ noteId: N2, noteSourceType: 1, noteRecType: 0, noteType: 2 }, { noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 1 }] },
        { ecomBizSpuId: SPU2, noteSetting: [{ noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 1 }] },
    ]);
    const live = manualMaterialSetting({ promote: 'live', groups: [{ spuId: null, noteIds: [N3] }], rowsById });
    assert.deepEqual(live, [{ noteSetting: [{ noteId: N3, noteSourceType: 1, noteRecType: 0, noteType: 1 }] }]);
    assert.throws(() => manualMaterialSetting({ groups: [{ spuId: SPU, noteIds: ['note-9999'] }], rowsById }), mismatch);
});

test('the manual read-back: ids of noteRecType 0 across the entries, compared with detailData.manualNoteIds only when one SPU (or a live room) was sent', () => {
    const setting = [{ ecomBizSpuId: SPU, noteSetting: [
        { noteId: N2, noteSourceType: 1, noteRecType: 0, noteType: 1 }, { noteId: N3, noteSourceType: 1, noteRecType: 10, noteType: 1 }, { noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 1 }] }];
    assert.deepEqual(manualNoteIdsOf(setting), [N1, N2], 'recommended entries (10) are not manual; the ids are sorted');
    assert.deepEqual(manualNoteIdsOf(undefined), []);
    assert.deepEqual(manualNoteIdsOf([{ ecomBizSpuId: SPU }]), []);
    const one = manualReadBack({ ecomBizSpuIds: [SPU], r2MaterialSetting: setting });
    assert.deepEqual(one.requested, { manualNoteIds: [N1, N2] });
    assert.match(one.reason, /no read-back field/);
    assert.deepEqual(manualReadBack({ ecomBizSpuIds: [], liveUserId: 'u', r2MaterialSetting: [{ noteSetting: setting[0].noteSetting }] }).requested, { manualNoteIds: [N1, N2] }, 'a live room sends no SPU');
    const many = manualReadBack({ ecomBizSpuIds: [SPU, SPU2], r2MaterialSetting: setting });
    assert.deepEqual(many.requested, {});
    assert.match(many.reason, /2 SPUs/);
    assert.deepEqual(manualReadBack({ ecomBizSpuIds: [SPU], r2MaterialSetting: [] }), { requested: {}, reason: null });
    assert.deepEqual(seenManualNoteIds({ manualNoteIds: [N2, N1, N1] }), [N1, N2], 'sorted and distinct');
    assert.deepEqual(seenManualNoteIds({ manualNoteIds: [{ noteId: N1 }] }), [N1]);
    assert.equal(seenManualNoteIds({}), undefined, 'a detail that does not state it is unverified, never an empty list');
    assert.equal(seenManualNoteIds(null), undefined);
});

test('batchCheckBody: the r2 create page\'s prefill body (goods: ecomBizSpuId + spuType 1; live: liveUserId), keys in the page\'s order', () => {
    assert.deepEqual(Object.entries(batchCheckBody({ spuId: SPU, noteIds: [N1] })), [
        ['marketingTarget', 3], ['optimizeTarget', 83], ['promotionTarget', 1], ['placement', 4], ['ecomBizSpuId', SPU], ['spuType', 1], ['noteIdList', [N1]],
    ]);
    assert.deepEqual(Object.entries(batchCheckBody({ promote: 'live', liveUserId: 'user-live-1', noteIds: [N1, N2], marketingTarget: 8, optimizeTarget: 84 })), [
        ['marketingTarget', 8], ['optimizeTarget', 84], ['promotionTarget', 18], ['placement', 4], ['liveUserId', 'user-live-1'], ['noteIdList', [N1, N2]],
    ]);
    assert.equal('liveUserId' in batchCheckBody({ promote: 'live', noteIds: [N1] }), false);
    assert.deepEqual(batchNoteBody([N1, N2]), { noteIdList: [N1, N2] });
});

test('noteView: ids, types by name, the page label, time and relation — never a title, cover or author; a number is epoch ms with the Beijing time', () => {
    const v = noteView(readNoteRow(row(N1, { hasShopCard: true, noteType: 2 })), { relation: [{ spuId: SPU, hasValidSku: true }], blocked: [] });
    assert.deepEqual(v, {
        noteId: N1, sourceType: 1, sourceName: '我的笔记', contentType: 2, contentName: '视频笔记', kind: '商品笔记', relationKind: 1, relationName: '商品笔记',
        createTime: { epochMs: 1760000000000, beijing: beijingText(1760000000000) }, status: 0, blocked: [], selectable: true, relation: { asked: true, spus: [{ spuId: SPU, hasValidSku: true }] },
    });
    assert.match(beijingText(1760000000000), /^2025-10-\d\d \d\d:\d\d:\d\d$/);
    assert.equal(beijingText(0), '1970-01-01 08:00:00');
    assert.equal(beijingText(Number.NaN), null);
    assert.equal(beijingText(Number.POSITIVE_INFINITY), null);
    assert.equal(beijingText(8.64e15), null, 'a finite time that is past the Date range once the Beijing offset is added');
    assert.equal(JSON.stringify(v).includes(MARK.title), false);
    assert.equal(JSON.stringify(v).includes(MARK.image), false);
    assert.equal(JSON.stringify(v).includes(MARK.author), false);
    const text = noteView(readNoteRow({ noteId: N2, createTime: '2026-10-01 10:00:00' }));
    assert.equal(text.createTime, '2026-10-01 10:00:00', 'a text time is passed as sent');
    assert.equal(noteView(readNoteRow({ noteId: N2, createTime: '' })).createTime, '', 'an empty text is what the platform sent');
    assert.equal(noteView(readNoteRow({ noteId: N2 })).createTime, null);
    assert.equal(noteView(readNoteRow({ noteId: N2, noteType: 0 })).contentName, '无笔记');
    assert.equal(noteView(readNoteRow({ noteId: N2, noteSourceType: 77 })).sourceName, null, 'a source the page has no tab for has no name');
    assert.deepEqual(text.relation, { asked: false, spus: null });
    assert.equal(text.sourceName, null);
    const blocked = noteView(readNoteRow({ noteId: N3, status: 10 }), { blocked: [{ rule: 'status', label: '仅自己可见', tooltip: 'x' }] });
    assert.equal(blocked.selectable, false);
    assert.deepEqual(blocked.blocked, [{ rule: 'status', label: '仅自己可见' }]);
});

test('the page\'s enumerations are carried exactly (ads-cf module 58478 oN / $$, module 1143 _Y / YT / l$, module 57744 $p) — one wrong number would send the wrong tab or judge the wrong relation', () => {
    assert.deepEqual({ ...NOTE_SOURCE }, {
        '我的笔记': 1, '蒲公英合作笔记': 2, '主理人笔记': 4, '导购笔记': 6, '买手笔记': 7, '企业笔记': 8, '授权笔记': 11, '广告素材': 12, '合作广场笔记': 13, '合作码笔记白名单': 14,
    });
    assert.deepEqual({ ...NOTE_CONTENT }, { '无笔记': 0, '图文笔记': 1, '视频笔记': 2 });
    assert.deepEqual({ ...RELATION_KIND }, { none: 0, shopCard: 1, pgyComponent: 2, buyer: 3, shopping: 4 });
    assert.deepEqual({ ...RELATION_NAMES }, { 0: '无', 1: '商品笔记', 2: '蒲公英笔记商品组件', 3: '买手笔记', 4: '购物笔记' });
    assert.deepEqual({ ...COMPONENT }, { none: 0, goods: 1, shop: 2, search: 3, dm: 4, store: 6 });
    assert.deepEqual(Object.entries(NOTE_STATUS_BLOCK).map(([code, v]) => [Number(code), v.label]), [
        [2, '笔记违规'], [3, '笔记已删除'], [7, '笔记违规'], [8, '已有营销模版'], [9, '淘宝外链'], [10, '仅自己可见'], [11, '抽奖笔记'], [12, '合作码被关闭或已失效'], [13, '授权失效'], [21, '笔记违规'], [22, '合作码失效'],
    ]);
    assert.equal(sourceOption('主理人笔记').type, 4);
    assert.equal(contentOption('image').value, 1);
});

test('readNoteRow keeps every falsy value the platform states (0, false, empty text) — only an absent field is null', () => {
    const r = readNoteRow({
        noteId: N1, noteSourceType: 0, noteType: 0, status: 0, disable: 0, pgyNoteType: 0, cooperateComponentType: 0,
        hasShopCard: false, hasShopGoods: false, hasShop: false, hasLiveTrailer: false, cooperateState: false, invalidItem: false, isAigc: false,
        templateName: '', title: '', image: '', author: '', disableReason: '', createTime: 0,
    });
    assert.deepEqual([r.noteSourceType, r.noteType, r.status, r.disable, r.pgyNoteType, r.cooperateComponentType], [0, 0, 0, 0, 0, 0]);
    assert.deepEqual([r.hasShopCard, r.hasShopGoods, r.hasShop, r.hasLiveTrailer, r.cooperateState, r.invalidItem, r.isAigc], [false, false, false, false, false, false, false]);
    assert.equal(r.hasTemplate, false);
    assert.deepEqual(r.sensitive, { title: '', image: '', author: '', disableReason: '' });
    assert.equal(r.createTime, 0);
    assert.throws(() => readNoteRow({ noteId: N1, createTime: Number.NaN }), mismatch, 'a time that is not a number or text');
    assert.throws(() => readNoteRow({ noteId: N1, createTime: true }), mismatch);
});

test('the readers refuse what is not the answer\'s shape, each with its own words', () => {
    assert.throws(() => planManualNotes({ entries: undefined, spuIds: [SPU] }), (e) => usage(e) && /at least one note id/.test(e.message));
    assert.throws(() => planManualNotes({ entries: 'note-0001', spuIds: [SPU] }), (e) => usage(e) && /at least one note id/.test(e.message));
    for (const bad of [null, 'x', 5, []]) {
        assert.throws(() => readRelations({ relateSpuInfos: [bad] }, [N1]), (e) => mismatch(e) && /is not an object/.test(e.message), JSON.stringify(bad));
    }
    assert.throws(() => readRelations({ relateSpuInfos: [{ noteId: 5, spuId: SPU }] }, [N1]), (e) => mismatch(e) && /no usable noteId/.test(e.message));
    assert.throws(() => readRelations({ relateSpuInfos: [{ noteId: N1, spuId: 7 }] }, [N1]), (e) => mismatch(e) && /no usable spuId/.test(e.message));
    assert.throws(() => readRelations(null, [N1]), (e) => mismatch(e) && /not an object/.test(e.message));
    assert.throws(() => readBatchCheck(null, [N1]), (e) => mismatch(e) && /not an object/.test(e.message));
    assert.throws(() => readBatchCheck({ succNoteIdList: [N1], failNoteIdMap: [] }, [N1]), (e) => mismatch(e) && /failNoteIdMap is not an object/.test(e.message));
    assert.throws(() => readBatchCheck({ succNoteIdList: [N1], failNoteIdMap: 'x' }, [N1]), (e) => mismatch(e) && /failNoteIdMap is not an object/.test(e.message));
    assert.throws(() => readBatchCheck({}, [N1]), (e) => mismatch(e) && /has neither succNoteIdList nor failNoteIdMap/.test(e.message));
    assert.throws(() => readBatchCheck({ succNoteIdList: null, failNoteIdMap: null }, [N1]), (e) => mismatch(e) && /has neither succNoteIdList nor failNoteIdMap/.test(e.message));
    assert.throws(() => readWhitelist(null), (e) => mismatch(e) && /not an object/.test(e.message));
    assert.throws(() => readWhitelist([true]), mismatch);
    assert.throws(() => readNoteList([]), mismatch);
});

// ──────────────── the command against a simulated platform ────────────────

/**
 * The 乘风 note endpoints. `notes` is the account's note rows (by tab = noteSourceType: find_notes answers the tab asked for); `relations` maps noteId → [[spuId, hasValidSku]];
 * `check` maps noteId → the platform's refusal words for batch-check. Every request is recorded in `st.calls`.
 */
function platform({ notes = [], relations = {}, whitelist = {}, check = {}, findAnswer, total } = {}) {
    const st = { calls: [], find: [], relate: [], batchNote: [], check: [] };
    const known = new Map(notes.map((n) => [n.noteId, n]));
    const handler = (r) => {
        const name = r.pathname.replace(P, '');
        st.calls.push(name);
        if (r.pathname === `${P}common/whitelist/userid`) {
            return ok(Object.fromEntries(r.body.checkNameList.map((n) => [n, whitelist[n] ?? false])));
        }
        if (r.pathname === `${P}note/find_notes`) {
            st.find.push(r.query);
            if (findAnswer) return findAnswer(r.query);
            const tab = r.query.noteType === undefined ? null : Number(r.query.noteType);
            let list = notes.filter((n) => tab === null || (n.noteSourceType ?? 1) === tab);
            if (r.query.keyword) list = list.filter((n) => n.noteId.includes(r.query.keyword) || String(n.title ?? '').includes(r.query.keyword));
            if (r.query.noteContentType) list = list.filter((n) => n.noteType === Number(r.query.noteContentType));
            const size = Number(r.query.pageSize);
            const page = Number(r.query.page);
            return ok({ notes: list.slice((page - 1) * size, page * size), total: total ?? list.length });
        }
        if (r.pathname === `${P}spu/note_relate_spu`) {
            st.relate.push(r.body);
            return ok({ relateSpuInfos: r.body.noteIdList.flatMap((id) => (relations[id] ?? []).map(([spuId, hasValidSku]) => ({ noteId: id, spuId, hasValidSku }))) });
        }
        if (r.pathname === `${P}note/batch_note`) {
            st.batchNote.push(r.body);
            const rows = r.body.noteIdList.filter((id) => known.has(id)).map((id) => known.get(id));
            return ok({ notes: rows, total: rows.length });
        }
        if (r.pathname === `${P}note/batch-check`) {
            st.check.push(r.body);
            const ids = r.body.noteIdList;
            return ok({ succNoteIdList: ids.filter((id) => !(id in check)), failNoteIdMap: Object.fromEntries(ids.filter((id) => id in check).map((id) => [id, check[id]])) });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const runAd = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};

test('list: reads the whitelist, the picker\'s page, then the relation of every listed row; rows carry ids, types, the page label and the related products — and no title, cover or author', async () => {
    const notes = [row(N1, { hasShopCard: true }), row(N2, { noteType: 2 }), row(N3, { noteSourceType: 7, status: 10 })];
    const { r, st, out } = await runAd({}, { notes, relations: { [N1]: [[SPU, true]], [N2]: [[SPU, false], [SPU2, true]] } });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/find_notes', 'spu/note_relate_spu']);
    assert.deepEqual(st.find[0], { page: '1', pageSize: '10', keyword: '', noteType: '1', productNote: 'false', singleProductNote: 'false', multiProductNote: 'false', marketingTarget: '3' });
    assert.deepEqual(st.relate[0], { noteIdList: [N1, N2] }, 'the third note is another tab: not listed');
    assert.equal(out.sensitive, false);
    assert.equal(r.mode, 'list');
    assert.equal(r.total, 2);
    assert.equal(r.complete, true);
    assert.deepEqual(r.rows.map((x) => x.noteId), [N1, N2]);
    assert.deepEqual(r.rows[0].relation, { asked: true, spus: [{ spuId: SPU, hasValidSku: true }] });
    assert.deepEqual(r.rows[1].relation.spus, [{ spuId: SPU, hasValidSku: false }, { spuId: SPU2, hasValidSku: true }]);
    assert.equal(r.rows[0].kind, '商品笔记');
    assert.equal(r.rows[1].contentName, '视频笔记');
    assert.equal(r.rowShape.seen, false);
    const text = JSON.stringify(r);
    for (const m of Object.values(MARK)) assert.equal(text.includes(m), false, `${m} must not be in the default output`);
    assert.ok(r.withheld.includes('title'));
    assert.ok(r.notes.some((n) => /no note of this list has been seen/.test(n)));
});

test('--raw returns the answers as sent (titles, covers, authors), marks the result sensitive and warns on stderr', async () => {
    const { r, out, h } = await runAd({ raw: true }, { notes: [row(N1, { disable: 1, disableReason: MARK.reason })] });
    assert.equal(out.sensitive, true);
    const text = JSON.stringify(r);
    assert.ok(text.includes(MARK.title) && text.includes(MARK.image) && text.includes(MARK.author) && text.includes(MARK.reason));
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
    assert.equal(r.rows[0].sensitive.author.startsWith(MARK.author), true);
    assert.deepEqual(r.withheld, []);
});

test('the empty account: {total: 0, notes: []} is an empty, complete list with no relation request, and the source filter says it checked nothing', async () => {
    const { r, st } = await runAd({}, { notes: [] });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/find_notes']);
    assert.equal(r.total, 0);
    assert.equal(r.complete, true);
    assert.deepEqual(r.rows, []);
    assert.equal(r.filtersChecked[0].verdict, 'unverified');
    assert.equal(r.filtersChecked[0].unverifiable[0].reason, 'no_rows');
});

test('an answer with a total but no notes list is a SCHEMA_MISMATCH, not an empty page', async () => {
    const p = platform({ findAnswer: () => ok({ total: 4 }) });
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({}, h.ctx), mismatch);
});

test('paging: --pages reads on from the total, a short run says it is incomplete, page sizes are the picker\'s', async () => {
    const notes = Array.from({ length: 25 }, (_, i) => row(`note-${String(i).padStart(4, '0')}`));
    const two = await runAd({ pages: '2' }, { notes });
    assert.equal(two.r.read, 20);
    assert.equal(two.r.complete, false);
    assert.equal(two.r.total, 25);
    assert.deepEqual(two.st.find.map((q) => q.page), ['1', '2']);
    assert.ok(two.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
    const all = await runAd({ all: true, 'page-size': '20' }, { notes });
    assert.equal(all.r.read, 25);
    assert.equal(all.r.complete, true);
    assert.equal(all.st.relate.length, 1, 'the relation read is made once over every listed row (25 ids, one chunk of 50), not once per listed page');
    assert.deepEqual(all.st.find.map((q) => q.page), ['1', '2']);
});

test('--spu-id keeps the notes the relation lists for that product, drops the rest with a count, and judges 「已绑定其他商品」 against it', async () => {
    const notes = [
        row(N1, { hasShopCard: true }),
        row(N2, { noteSourceType: 7 }),                                  // 买手笔记 bound to the OTHER product
        row('note-0004', { noteSourceType: 1, hasShopGoods: true }),     // 购物笔记 bound to this product
        row(N3),                                                         // no relation at all
    ];
    const { r, st } = await runAd({ 'spu-id': SPU, source: 'any', keyword: 'note-' }, {
        notes, relations: { [N1]: [[SPU, true]], [N2]: [[SPU2, true]], 'note-0004': [[SPU, true], [SPU2, true]] },
    });
    assert.deepEqual(r.rows.map((x) => x.noteId).sort(), [N1, 'note-0004']);
    assert.equal(r.spuFilter.rowsBefore, 4);
    assert.equal(r.spuFilter.kept, 2);
    assert.equal(r.spuFilter.notRelated, 2);
    assert.equal(r.spuFilter.withNoRelationRows, 1);
    assert.equal(st.relate[0].noteIdList.length, 4, 'the relation is asked for every listed row');
    const elsewhere = await runAd({ 'spu-id': SPU, source: 'any', keyword: 'note-' }, { notes: [row(N2, { noteSourceType: 7 })], relations: { [N2]: [[SPU2, true]] } });
    assert.equal(elsewhere.r.rows.length, 0, 'bound to the other product only: not this one\'s');
    const noSku = await runAd({ 'spu-id': SPU }, { notes: [row(N1), row(N2)], relations: { [N1]: [[SPU, false]], [N2]: [[SPU, true]] } });
    assert.deepEqual(noSku.r.rows.map((x) => x.noteId), [N2], 'a relation with no valid SKU is not one the page keeps');
    assert.equal(noSku.r.spuFilter.relatedWithoutValidSku, 1);
});

test('a row the page would grey out says why: status, 禁用 on note_disable_white_list, a shop component, an invalid buyer-note product; whitelists are reported', async () => {
    const notes = [
        row(N1, { status: 10 }), row(N2, { disable: 1, disableReason: MARK.reason }), row(N3, { cooperateState: true, cooperateComponentType: COMPONENT.shop }), row('note-0004'),
    ];
    const off = await runAd({}, { notes });
    assert.deepEqual(off.r.rows.map((x) => [x.noteId, x.selectable]), [[N1, false], [N2, true], [N3, false], ['note-0004', true]], 'the 禁用 flag only counts on the whitelist');
    const on = await runAd({}, { notes, whitelist: { note_disable_white_list: true } });
    assert.deepEqual(on.r.rows.map((x) => x.selectable), [false, false, false, true]);
    assert.deepEqual(on.r.rows[1].blocked, [{ rule: 'disable', label: '笔记违规' }]);
    assert.equal(on.r.whitelists.note_disable_white_list, true);
    assert.equal(JSON.stringify(on.r).includes(MARK.reason), false, 'the platform\'s disable text is content: --raw only');
});

test('--source and --content-type: each row is held to the filter; a row of another tab is a SCHEMA_MISMATCH (the platform did not apply it); a row that does not state it is counted unverifiable', async () => {
    const notes = [row(N1, { noteType: 2 }), row(N2, { noteType: 2 })];
    const video = await runAd({ 'content-type': 'video' }, { notes });
    const f = video.r.filtersChecked.find((x) => x.filter === 'content-type');
    assert.equal(f.verdict, 'verified');
    assert.equal(f.rows_checked, 2);
    assert.equal(video.st.find[0].noteContentType, '2');
    const p = platform({ findAnswer: () => ok({ total: 1, notes: [row(N1, { noteSourceType: 7 })] }) });
    await assert.rejects(() => cmd.run({}, harness(p.handler).ctx), mismatch);
    const p2 = platform({ findAnswer: () => ok({ total: 1, notes: [{ noteId: N1 }] }) });
    const h2 = harness(p2.handler);
    const out = await cmd.run({ 'content-type': 'image' }, h2.ctx);
    const src = out.result.filtersChecked.find((x) => x.filter === 'source');
    assert.equal(src.verdict, 'unverified');
    assert.equal(src.rows_unverifiable, 1);
    assert.equal(src.unverifiable[0].reason, 'field_missing');
});

test('--keyword is reported as partial: the id or title can show a match, the note\'s text (which the platform also searches) is not in the row', async () => {
    const notes = [row('note-abc1'), row(N2, { title: 'has KEY word' })];
    const { r, st } = await runAd({ keyword: 'abc' }, { notes });
    assert.equal(st.find[0].keyword, 'abc');
    const k = r.filtersChecked.find((x) => x.filter === 'keyword');
    assert.equal(k.verdict, 'partial');
    assert.equal(k.rows_checked, 1);
    const t = await runAd({ keyword: 'KEY' }, { notes });
    assert.equal(t.r.filtersChecked.find((x) => x.filter === 'keyword').rows_checked, 1, 'the title can show it');
});

test('--note-id looks the notes up by id (batch_note, then their relation), reports the ones the platform does not return, and lists nothing', async () => {
    const notes = [row(N1, { hasShopCard: true }), row(N2)];
    const { r, st } = await runAd({ 'note-id': [`${N1},${N2}`, 'note-9999'] }, { notes, relations: { [N1]: [[SPU, true]] } });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/batch_note', 'spu/note_relate_spu']);
    assert.deepEqual(st.batchNote[0], { noteIdList: [N1, N2, 'note-9999'] });
    assert.equal(r.mode, 'by-id');
    assert.equal(r.asked, 3);
    assert.equal(r.found, 2);
    assert.deepEqual(r.notFound, ['note-9999']);
    assert.deepEqual(r.rows.map((x) => x.noteId), [N1, N2]);
    assert.deepEqual(r.rows[0].relation.spus, [{ spuId: SPU, hasValidSku: true }]);
    assert.deepEqual(r.rows[1].relation.spus, []);
    assert.ok(r.notes.some((n) => /not returned by note\/batch_note/.test(n)));
});

test('--check asks the page\'s batch-check for the SPU and reports accepted and refused with the platform\'s words', async () => {
    const notes = [row(N1), row(N2)];
    const { r, st } = await runAd({ 'note-id': [N1, N2], 'spu-id': SPU, check: true }, { notes, check: { [N2]: '笔记不满足投放条件' } });
    assert.deepEqual(st.check[0], { marketingTarget: 3, optimizeTarget: 83, promotionTarget: 1, placement: 4, ecomBizSpuId: SPU, spuType: 1, noteIdList: [N1, N2] });
    assert.deepEqual(r.check.accepted, [N1]);
    assert.deepEqual(r.check.refused, [{ noteId: N2, why: '笔记不满足投放条件' }]);
    const live = await runAd({ 'note-id': [N1], promote: 'live', 'live-user-id': 'user-live-1', check: true }, { notes });
    assert.deepEqual(live.st.check[0], { marketingTarget: 8, optimizeTarget: 84, promotionTarget: 18, placement: 4, liveUserId: 'user-live-1', noteIdList: [N1] });
    assert.equal(live.st.find.length, 0, 'by id: nothing is listed');
    // nothing found: nothing to validate, no batch-check request
    const none = await runAd({ 'note-id': ['note-9999'], 'spu-id': SPU, check: true }, { notes });
    assert.equal(none.st.check.length, 0);
    assert.equal(none.r.check, undefined);
});

test('usage: --note-id with listing options, --check without ids or without its target, live with --spu-id, a bad id — all refused before anything is read', async () => {
    const bad = [
        [{ 'note-id': [N1], keyword: 'x' }, /--keyword/],
        [{ 'note-id': [N1], source: '买手笔记' }, /--source/],
        [{ 'note-id': [N1], all: true }, /--all/],
        [{ check: true, 'spu-id': SPU }, /--check validates/],
        [{ 'note-id': [N1], check: true }, /--spu-id/],
        [{ 'note-id': [N1], check: true, promote: 'live' }, /--live-user-id/],
        [{ promote: 'live', 'spu-id': SPU }, /--spu-id is for goods/],
        [{ promote: 'other' }, /goods or live/],
        [{ 'note-id': ['a b'] }, /not a note id/],
        [{ 'spu-id': 'a b' }, /not an SPU id/],
        [{ 'page-size': '15' }, /--page-size/],
        [{ source: 'any' }, /--keyword/],
        [{ 'content-type': 'gif' }, /--content-type/],
        [{ 'live-user-id': 'a b', check: true }, /--live-user-id/],
        [{ 'live-user-id': 'user-live-1' }, /used by --check only/],
    ];
    for (const [opts, re] of bad) {
        const p = platform();
        const h = harness(p.handler);
        await assert.rejects(() => cmd.run(opts, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
        assert.deepEqual(p.st.calls, [], `nothing may be read for ${JSON.stringify(opts)}`);
    }
});

test('--note-id is capped at the page\'s 200 notes', async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `note-${String(i).padStart(4, '0')}`);
    const p = platform();
    await assert.rejects(() => cmd.run({ 'note-id': ids }, harness(p.handler).ctx), (e) => usage(e) && /at most 200/.test(e.message));
});

test('the relation read is chunked at the most a picker page sends (50 ids a request)', async () => {
    assert.equal(RELATE_CHUNK, 50);
    const ids = Array.from({ length: 120 }, (_, i) => `note-${String(i).padStart(4, '0')}`);
    const notes = ids.map((id) => row(id));
    const { st } = await runAd({ 'note-id': ids }, { notes });
    assert.deepEqual(st.relate.map((b) => b.noteIdList.length), [50, 50, 20]);
    assert.deepEqual(st.batchNote.map((b) => b.noteIdList.length), [120], 'batch_note is one request: the page sends a campaign\'s whole list in one');
});

test('the command only reads: a GET and registered read POSTs, each through the read guard', async () => {
    const { h } = await runAd({ 'note-id': [N1], 'spu-id': SPU, check: true }, { notes: [row(N1)] });
    for (const s of h.seen) {
        assert.ok(s.method === 'GET' || ['/api/edith/ad/common/whitelist/userid', '/api/edith/ad/note/batch_note', '/api/edith/ad/spu/note_relate_spu', '/api/edith/ad/note/batch-check'].includes(s.pathname), `${s.method} ${s.pathname}`);
    }
});

test('the guard: find_notes is a GET read whose name is no change verb, and the three POSTs are registered reads with their page-code evidence — a near miss on each path is not', () => {
    assert.equal(getLooksLikeWrite(`${P}note/find_notes`), false);
    assert.equal(GET_READ_EXEMPT.some(([p]) => p === `${P}note/find_notes`), false, 'it needs no exemption');
    assert.equal(isReadRequest('GET', `${P}note/find_notes`), true);
    for (const path of [`${P}spu/note_relate_spu`, `${P}note/batch_note`, `${P}note/batch-check`]) {
        assert.equal(isReadRequest('POST', path), true, path);
        const entry = READ_POSTS.find(([p]) => p === path);
        assert.ok(entry && /页面代码 ads-cf index 模块 82256/.test(entry[1]), `${path} carries its page-code evidence`);
        assert.equal(isReadRequest('PUT', path), false);
        assert.equal(isReadRequest('DELETE', path), false);
    }
    // neighbours that are not registered: the note upload / create side of the same prefix
    for (const path of [`${P}note/create_note`, `${P}note/batch_note/delete`, `${P}spu/note_relate_spu/create`, `${P}note/batch-check2`]) assert.equal(isReadRequest('POST', path), false, path);
});

test('the relation reads are counted and chunked at exactly 50: 50 ids are one request, 51 are two, none are none', async () => {
    const mk = (n) => Array.from({ length: n }, (_, i) => `note-${String(i).padStart(4, '0')}`);
    const fifty = await runAd({ 'note-id': mk(50) }, { notes: mk(50).map((id) => row(id)) });
    assert.equal(fifty.st.relate.length, 1);
    assert.equal(fifty.r.relation.requests, 1);
    const fiftyOne = await runAd({ 'note-id': mk(51) }, { notes: mk(51).map((id) => row(id)) });
    assert.deepEqual(fiftyOne.st.relate.map((b) => b.noteIdList.length), [50, 1]);
    assert.equal(fiftyOne.r.relation.requests, 2);
    const hundred20 = await runAd({ 'note-id': mk(120) }, { notes: mk(120).map((id) => row(id)) });
    assert.equal(hundred20.r.relation.requests, 3);
    assert.equal(hundred20.r.relation.rowsAsked, 120);
    const none = await runAd({}, { notes: [] });
    assert.equal(none.r.relation.requests, 0);
    assert.equal(none.r.relation.rowsAsked, 0);
    // exactly the page's limit is accepted
    const limit = await runAd({ 'note-id': mk(200) }, { notes: [] });
    assert.equal(limit.r.asked, 200);
});

test('--raw carries every answer read, the relation included; without --raw there is no raw key', async () => {
    const notes = [row(N1, { hasShopCard: true })];
    const raw = await runAd({ raw: true }, { notes, relations: { [N1]: [[SPU, true]] } });
    assert.deepEqual(raw.r.raw.map((x) => x.path), ['/api/edith/ad/common/whitelist/userid', '/api/edith/ad/note/find_notes', 'spu/note_relate_spu']);
    assert.deepEqual(raw.r.raw[2].body, { noteIdList: [N1] });
    assert.deepEqual(raw.r.raw[1].query.noteType, 1);
    assert.equal(raw.r.raw[1].body, null);
    assert.equal(raw.r.raw[0].query, null);
    const plain = await runAd({}, { notes });
    assert.equal('raw' in plain.r, false);
    assert.equal(plain.r.keyword, null);
    const kw = await runAd({ keyword: 'note-0001' }, { notes });
    assert.equal(kw.r.keyword, 'note-0001');
});

test('--note-id with --spu-id keeps every note and judges it AGAINST that product: relatedToSpu per note, 「已绑定其他商品」 for a note bound elsewhere; listing with --spu-id never shows such a row', async () => {
    const notes = [row(N1, { hasShopCard: true }), row(N2, { noteSourceType: 7 }), row(N3)];
    const { r, st } = await runAd({ 'note-id': [N1, N2, N3], 'spu-id': SPU }, { notes, relations: { [N1]: [[SPU, true]], [N2]: [[SPU2, true]] } });
    assert.deepEqual(r.rows.map((x) => [x.noteId, x.relatedToSpu, x.selectable]), [[N1, true, true], [N2, false, false], [N3, false, true]]);
    assert.deepEqual(r.rows[1].blocked, [{ rule: 'bound-elsewhere', label: '笔记已绑定其他商品，暂不支持选择' }]);
    assert.equal('spuFilter' in r, false, 'nothing is dropped by id');
    assert.equal(st.relate.length, 1);
    const listed = await runAd({ 'spu-id': SPU }, { notes: [row(N1), row(N2, { noteSourceType: 1, hasShopGoods: true })], relations: { [N1]: [[SPU, true]], [N2]: [[SPU2, true]] } });
    assert.deepEqual(listed.r.rows.map((x) => x.noteId), [N1]);
    assert.equal(listed.r.rows[0].relatedToSpu, undefined);
    // without --spu-id there is no relatedToSpu at all
    const none = await runAd({ 'note-id': [N1] }, { notes });
    assert.equal('relatedToSpu' in none.r.rows[0], false);
});

test('--spu-id counts what it dropped: not related, no relation rows, related without a valid SKU; and says so when the list read is not complete', async () => {
    const notes = [row(N1), row(N2), row(N3), row('note-0004')];
    const { r } = await runAd({ 'spu-id': SPU }, {
        notes, relations: { [N1]: [[SPU, true]], [N2]: [[SPU, true]], [N3]: [[SPU, false]], 'note-0004': [[SPU2, true]] },
    });
    assert.deepEqual(r.rows.map((x) => x.noteId), [N1, N2]);
    assert.equal(r.spuFilter.rowsBefore, 4);
    assert.equal(r.spuFilter.kept, 2);
    assert.equal(r.spuFilter.notRelated, 2);
    assert.equal(r.spuFilter.relatedWithoutValidSku, 1);
    assert.equal(r.spuFilter.withNoRelationRows, 0);
    assert.equal(r.notes.some((n) => /list read is not complete/.test(n)), false);
    const many = Array.from({ length: 25 }, (_, i) => row(`note-${String(i).padStart(4, '0')}`));
    const part = await runAd({ 'spu-id': SPU }, { notes: many });
    assert.equal(part.r.complete, false);
    assert.ok(part.r.notes.some((n) => /list read is not complete, so --spu-id kept the matching rows of what was read only/.test(n)));
});

test('--keyword: an id match, a title match, and a row neither shows are told apart; a row with no title is not an error', async () => {
    const p = platform({ findAnswer: () => ok({ total: 4, notes: [
        { noteId: 'note-abc1', noteType: 1, noteSourceType: 1, title: 'zzz' },       // the id shows it
        { noteId: 'note-0002', noteType: 1, noteSourceType: 1, title: 'has abc inside' },   // the title shows it
        { noteId: 'note-0003', noteType: 1, noteSourceType: 1, title: 'nothing' },    // neither: the platform searched the text
        { noteId: 'note-0004', noteType: 1, noteSourceType: 1 },                      // no title at all
    ] }) });
    const out = await cmd.run({ keyword: 'abc' }, harness(p.handler).ctx);
    const k = out.result.filtersChecked.find((x) => x.filter === 'keyword');
    assert.equal(k.rows_checked, 2);
    assert.equal(k.rows_unverifiable, 2);
    assert.equal(k.verdict, 'partial');
    assert.equal(k.unverifiable[0].reason, 'no_row_check');
    const exact = platform({ findAnswer: () => ok({ total: 1, notes: [{ noteId: 'note-abc1', noteType: 1, noteSourceType: 1 }] }) });
    const o2 = await cmd.run({ keyword: 'NOTE-ABC1' }, harness(exact.handler).ctx);
    assert.equal(o2.result.filtersChecked.find((x) => x.filter === 'keyword').rows_checked, 1, 'the id is compared without case');
});

test('notes of the result: arkad_r2_ube is said only when it is off; the relation note only when rows were listed; the unseen-rows note always', async () => {
    const off = await runAd({}, { notes: [row(N1)] });
    assert.ok(off.r.notes.some((n) => /arkad_r2_ube is off/.test(n)));
    assert.ok(off.r.notes.some((n) => /relation read \(note\/spu relation\) was asked for every listed row, 50 ids a request/.test(n)));
    const on = await runAd({}, { notes: [], whitelist: { arkad_r2_ube: true } });
    assert.equal(on.r.notes.some((n) => /arkad_r2_ube is off/.test(n)), false);
    assert.equal(on.r.notes.some((n) => /relation read/.test(n)), false);
    assert.ok(on.r.notes.some((n) => /no note of this list has been seen/.test(n)));
});

test('--check for a live room reports it as the live room; --promote and --page-size edges', async () => {
    const live = await runAd({ 'note-id': [N1], promote: 'live', 'live-user-id': 'user-live-1', check: true }, { notes: [row(N1)] });
    assert.deepEqual(live.r.check.for, { live: true });
    assert.equal(live.r.promote, 'live');
    assert.equal(live.r.marketingTarget, null);
    const goods = await runAd({ 'note-id': [N1], 'spu-id': SPU, check: true }, { notes: [row(N1)] });
    assert.deepEqual(goods.r.check.for, { spuId: SPU });
    const big = await runAd({ 'page-size': '50' }, { notes: [] });
    assert.equal(big.st.find[0].pageSize, '50');
    const p = platform();
    await assert.rejects(() => cmd.run({ promote: '' }, harness(p.handler).ctx), (e) => usage(e) && /goods or live/.test(e.message));
    const liveList = await runAd({ promote: 'live' }, { notes: [row(N1, { cooperateState: true, cooperateComponentType: COMPONENT.shop })] });
    assert.equal('marketingTarget' in liveList.st.find[0], false, 'the live picker lists with no marketingTarget');
    assert.deepEqual(liveList.r.rows[0].blocked, [], 'the shop-component rule is the goods flows\'');
});

test('--note-id without --spu-id judges nothing against a product: a 买手笔记 bound to some product is not "bound elsewhere" then', async () => {
    const { r } = await runAd({ 'note-id': [N1, N2] }, { notes: [row(N1, { noteSourceType: 7 }), row(N2, { hasShopGoods: true })], relations: { [N1]: [[SPU2, true]], [N2]: [[SPU, true]] } });
    assert.deepEqual(r.rows.map((x) => [x.noteId, x.selectable, x.blocked]), [[N1, true, []], [N2, true, []]]);
    assert.equal('relatedToSpu' in r.rows[0], false);
});
