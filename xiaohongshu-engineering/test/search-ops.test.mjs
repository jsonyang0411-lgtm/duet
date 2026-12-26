// 搜索运营 (`search-ops`), against a simulated platform shaped like the real answers of 2026-10-13 (test/fixtures/search-ops-shapes.json: the shapes, every value made up) and
// behaving as the platform was probed to behave: no sort → a short list for the shop, a sort → the whole pool sorted; an unknown sort field is dropped without a word; an unknown
// crowd value is ignored, an unknown intent group is a server error; an unknown queryGroup is not refused; page 0 is page 1; relatedItems is absent on a word with no related item.
// Asserted: what is sent (the page's keys and values, the signing of noteark — also for the category lookup, which the path alone would sign as itemark), the strict reading,
// what is withheld without --raw, every filter held to the rows, the refusals before sending, and that nothing but registered reads goes out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    ITEM_GROUPS, NOTE_DATA_CARDS, NOTE_GROUPS, ORDERS, PATHS, SORTS, TABS, checkNoteRows, checkWordRows, childrenBody, innerVerdict, itemListBody, listBody, noteListBody,
    readChildCategories, readFilterDictionary, readFirstCategories, readItemList, readNoteData, readNoteList, readWordList, resolveCategory, resolveOption, resolveSort,
    resolveTab, summarizeRows, totalCheck,
} from '../src/ark/search-ops.mjs';
import * as searchOps from '../src/commands/search-ops.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const SHAPES = JSON.parse(fs.readFileSync(new URL('./fixtures/search-ops-shapes.json', import.meta.url), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const platformError = (e) => e.code === 'PLATFORM_ERROR';

// ── the simulated pool: 36 words in three first-level categories ──

const CATS = [
    { id: 'cat-a-0000000000000001', name: '类目甲', children: [{ id: 'cat-a-0000000000000011', name: '类目甲一' }, { id: 'cat-a-0000000000000012', name: '类目甲二' }] },
    { id: 'cat-b-0000000000000002', name: '类目乙', children: [{ id: 'cat-b-0000000000000021', name: '类目乙一' }, { id: 'cat-b-0000000000000022', name: '类目乙二' }] },
    { id: 'cat-c-0000000000000003', name: '类目丙', children: [{ id: 'cat-c-0000000000000031', name: '类目丙一' }, { id: 'cat-c-0000000000000032', name: '类目丙二' }] },
];
const pad = (n) => String(n).padStart(2, '0');
/** Word i: category by i % 3, second level by i % 2; search index falls with i; deal index 0 on every fifth; 9 of the 36 relate to the shop's items (i % 4 === 0), the blue-ocean ones carry a tag. */
function wordAt(i) {
    const first = CATS[i % 3];
    const second = first.children[i % 2];
    const own = i % 4 === 0 ? (i % 8 === 0 ? 3 : 1) : 0;
    const row = clone(SHAPES.wordRow);
    Object.assign(row, {
        keywordId: `kw${pad(i)}`.padEnd(32, '0'), keyword: `词${pad(i)}`, keywordTags: i % 12 === 0 ? ['标签甲'] : [], firstCategoryId: first.id, firstCategoryName: first.name,
        secondCategoryId: second.id, secondCategoryName: second.name, searchQv7dIndex: 100000 - i * 1000 + (i % 2 ? 0.5 : 0), searchQv7dIndexRatio: 0.1, searchQv7dRatio: 0.1, searchQv7d: 1000 - i,
        goodsNoteDgmv7dIndex: i % 5 === 0 ? 0 : 50000 + i * 300, relatedItemCnt: own,
        relatedHotNotes: clone(SHAPES.wordRow.relatedHotNotes).map((n, k) => ({ ...n, id: `note-${pad(i)}-${k}` })),
    });
    if (own > 0) row.relatedItems = Array.from({ length: Math.min(own, 6) }, (_, k) => ({ ...clone(SHAPES.wordRow.relatedItems[0]), id: `item-${pad(i)}-${k}`, targetSkuId: `sku-${pad(i)}-${k}` }));
    else delete row.relatedItems;
    return row;
}
const POOL = Array.from({ length: 36 }, (_, i) => wordAt(i));
const CROWDS = { 1: new Set([0, 4, 8, 12, 13, 14]), 2: new Set([1, 2, 3]) };    // the word indexes of each crowd (hidden from rows)
const INTENTS = { 1: new Set([0, 1, 4, 5, 8]), 2: new Set([2, 3]), 3: new Set([6, 7]) };
const indexOf = (row) => Number(row.keywordId.slice(2, 4));

/** The platform: cfg.ignore (names of filters it drops silently: sort, category, subcategory, own, crowd), cfg.pool, cfg.noteRows, cfg.itemRows (by group), cfg.noteData. */
function platform(cfg = {}) {
    const ignore = new Set(cfg.ignore ?? []);
    const pool = cfg.pool ?? POOL;
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `POST ${PATHS.noteData}`) return { code: 200, success: true, msg: '成功', data: cfg.noteData ?? clone(SHAPES.noteData) };
        if (key === `POST ${PATHS.filter}`) return ok({ result: { success: true, code: 200, message: '成功' }, filterMap: cfg.filterMap ?? clone(SHAPES.filterMap) });
        if (key === `POST ${PATHS.categories}`) return ok({ result: { success: true, code: 200, message: '成功' }, categoryList: (cfg.categories ?? CATS).map((c, i) => ({ id: c.id, name: c.name, rank: i })) });
        if (key === `POST ${PATHS.children}`) {
            const parent = CATS.find((c) => c.id === r.body.parentCategoryId);
            return { code: 200, success: true, msg: 'ok', data: { categories: (parent?.children ?? []).map((c) => ({ id: c.id, name: c.name, level: 2, parentId: cfg.wrongParent ?? parent.id, isLeaf: true, categoryType: 1 })) } };
        }
        if (key === `POST ${PATHS.list}`) {
            const b = r.body;
            if (b.keywordIntentGroup !== undefined && !INTENTS[b.keywordIntentGroup]) return { code: 500, success: false, msg: `KeywordIntentEnumV2 not found:${b.keywordIntentGroup}`, data: null };
            const field = b.sortOrders?.[0]?.field;
            const sorted = !ignore.has('sort') && ['searchQv7dIndex', 'goodsNoteDgmv7dIndex'].includes(field);
            let rows = [...pool];
            if (!sorted) rows = rows.filter((x) => x.relatedItemCnt > 0).sort((x, y) => (indexOf(x) * 7) % 36 - (indexOf(y) * 7) % 36);
            if (b.queryGroup === 4) rows = rows.filter((x) => x.keywordTags.length > 0);
            if (b.firstCategoryId && !ignore.has('category')) rows = rows.filter((x) => x.firstCategoryId === b.firstCategoryId);
            if (b.secondCategoryIdList?.length && !ignore.has('subcategory')) rows = rows.filter((x) => b.secondCategoryIdList.includes(x.secondCategoryId));
            if (b.onlyRelatedItemOwn && !ignore.has('own')) rows = rows.filter((x) => x.relatedItemCnt > 0);
            if (b.keywordCrowd !== undefined && CROWDS[b.keywordCrowd] && !ignore.has('crowd')) rows = rows.filter((x) => CROWDS[b.keywordCrowd].has(indexOf(x)));
            if (b.keywordIntentGroup !== undefined && !ignore.has('intent')) rows = rows.filter((x) => INTENTS[b.keywordIntentGroup].has(indexOf(x)));
            if (sorted) {
                const asc = b.sortOrders[0].sortOrder === 2;
                rows.sort((x, y) => (asc ? x[field] - y[field] : y[field] - x[field]) || indexOf(x) - indexOf(y));
            }
            const page = Math.max(1, b.pageNo);
            const slice = rows.slice((page - 1) * b.pageSize, page * b.pageSize);
            const total = (cfg.total ?? rows.length) + (b.keywordCrowd !== undefined ? cfg.crowdBoost ?? 0 : 0);
            return ok(cfg.noList ? { total, slogan: cfg.slogan ?? '示例标语' } : { dataList: slice, total, slogan: cfg.slogan ?? '示例标语' });
        }
        if (key === `POST ${PATHS.notes}`) {
            const group = r.body.noteQueryGroup;
            const all = cfg.noteRows?.[group] ?? Array.from({ length: group === 2 ? 3 : 4 }, (_, i) => ({ ...clone(SHAPES.noteRow), id: `note-g${group}-${i}`, haveGoodsSeller: group === 2, type: 1 + (i % 2) }));
            const slice = all.slice((r.body.pageNo - 1) * r.body.pageSize, r.body.pageNo * r.body.pageSize);
            return { code: 0, success: true, msg: '成功', data: { result: { success: true, code: 200 }, dataList: slice, total: all.length } };
        }
        if (key === `POST ${PATHS.items}`) {
            const all = cfg.itemRows?.[r.body.itemQueryGroup] ?? [];
            return ok({ dataList: all.slice((r.body.pageNo - 1) * r.body.pageSize, r.body.pageNo * r.body.pageSize), total: all.length });
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(searchOps, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(searchOps, platform, opts, cfg, check);
const listReqs = (h) => h.seen.filter((x) => x.pathname === PATHS.list);

// ════════ the pure parts ════════

test('the list request: the page\'s keys in the page\'s order, a crowd / intent only when asked; page 0, bad sizes and unknown tabs are refused before sending', () => {
    assert.deepEqual(listBody({ tab: 'recommend' }), {
        pageSource: 5, firstCategoryId: '', secondCategoryIdList: [], onlyRelatedItemOwn: false, queryGroup: 5, pageNo: 1, pageSize: 20, sortOrders: [],
    }, 'the page\'s own first request');
    assert.equal(JSON.stringify(listBody({ tab: 'recommend' })), '{"pageSource":5,"firstCategoryId":"","secondCategoryIdList":[],"onlyRelatedItemOwn":false,"queryGroup":5,"pageNo":1,"pageSize":20,"sortOrders":[]}');
    const full = listBody({ tab: 'blue-ocean', page: 3, size: 50, categoryId: 'c', subcategoryIds: ['s1', 's2'], ownItems: true, crowd: 2, intent: 7, sort: { by: 'deal-index', order: 'asc' } });
    assert.deepEqual(Object.keys(full), ['pageSource', 'keywordCrowd', 'firstCategoryId', 'secondCategoryIdList', 'keywordIntentGroup', 'onlyRelatedItemOwn', 'queryGroup', 'pageNo', 'pageSize', 'sortOrders']);
    assert.deepEqual([full.queryGroup, full.keywordCrowd, full.keywordIntentGroup, full.sortOrders], [4, 2, 7, [{ field: 'goodsNoteDgmv7dIndex', sortOrder: 2 }]]);
    assert.deepEqual(listBody({ tab: 'hot', sort: { by: 'search-heat', order: 'desc' } }).sortOrders, [{ field: 'searchQv7dIndex', sortOrder: 1 }]);
    assert.deepEqual(Object.values(TABS).map((t) => t.queryGroup), [5, 2, 4, 1], 'the page\'s four tabs');
    assert.deepEqual([ORDERS.desc, ORDERS.asc], [1, 2]);
    assert.equal('keywordCrowd' in listBody({ tab: 'hot', crowd: undefined }), false);
    assert.equal('keywordCrowd' in listBody({ tab: 'hot', crowd: 0 }), true, 'a crowd of 0 is a value, not "not asked"');
    for (const bad of [{ tab: 'nope' }, { tab: 'hot', page: 0 }, { tab: 'hot', page: 1.5 }, { tab: 'hot', size: 0 }, { tab: 'hot', size: 51 }, { tab: 'hot', size: 20.5 }, { tab: 'hot', sort: { by: 'x', order: 'desc' } }, { tab: 'hot', sort: { by: 'search-heat', order: 'up' } }, {}]) {
        assert.throws(() => listBody(bad), usage, JSON.stringify(bad));
    }
    assert.equal(listBody({ tab: 'hot', size: 50 }).pageSize, 50);
    assert.equal(listBody({ tab: 'hot', size: 1 }).pageSize, 1);
});

test('the drawer and category requests: the page\'s keys; the id and the sizes are checked; the sort is always descending', () => {
    assert.deepEqual(childrenBody('cat-a'), { categoryBizTypes: [1], parentCategoryId: 'cat-a' });
    assert.throws(() => childrenBody(''), usage);
    const id = 'kw0000000000000000000000000000a1';
    assert.deepEqual(noteListBody({ keywordId: id }), { keywordId: id, noteQueryGroup: 2, isOnlyCurSeller: false, pageSize: 30, pageNo: 1 });
    assert.deepEqual(noteListBody({ keywordId: id, group: 'normal', onlyOwn: true, page: 2, size: 50 }), { keywordId: id, noteQueryGroup: 1, isOnlyCurSeller: true, pageSize: 50, pageNo: 2 });
    assert.deepEqual(Object.keys(noteListBody({ keywordId: id })), ['keywordId', 'noteQueryGroup', 'isOnlyCurSeller', 'pageSize', 'pageNo']);
    assert.equal(noteListBody({ keywordId: id, size: 1 }).pageSize, 1);
    assert.equal(itemListBody({ keywordId: id, size: 1 }).pageSize, 1);
    assert.equal(noteListBody({ keywordId: id, size: 50 }).pageSize, 50);
    assert.deepEqual(itemListBody({ keywordId: id }), { keywordId: id, itemQueryGroup: 1, sortOrders: [{ field: 'imp', sortOrder: 1 }], pageSize: 30, pageNo: 1 });
    assert.deepEqual(itemListBody({ keywordId: id, group: 'peer', sort: 'deal', page: 3, size: 20 }), { keywordId: id, itemQueryGroup: 2, sortOrders: [{ field: 'dgmv', sortOrder: 1 }], pageSize: 20, pageNo: 3 });
    assert.deepEqual(Object.keys(itemListBody({ keywordId: id })), ['keywordId', 'itemQueryGroup', 'sortOrders', 'pageSize', 'pageNo']);
    assert.deepEqual([NOTE_GROUPS.goods.code, NOTE_GROUPS.normal.code, ITEM_GROUPS.own.code, ITEM_GROUPS.peer.code], [2, 1, 1, 2]);
    for (const bad of [{ keywordId: '' }, { keywordId: 'short' }, { keywordId: 'has space in it!' }, { keywordId: id, group: 'x' }, { keywordId: id, page: 0 }, { keywordId: id, size: 0 }, { keywordId: id, size: 51 }, { keywordId: undefined }]) {
        assert.throws(() => noteListBody(bad), usage, JSON.stringify(bad));
    }
    for (const bad of [{ keywordId: id, group: 'x' }, { keywordId: id, sort: 'x' }, { keywordId: id, page: 0 }, { keywordId: id, size: 51 }, { keywordId: 'x' }]) {
        assert.throws(() => itemListBody(bad), usage, JSON.stringify(bad));
    }
});

test('what a person types: a tab by key or label, a sort by key, label or field with a direction, an option by value or label, a category by id, name or a part only one has', () => {
    assert.equal(resolveTab(undefined).key, 'recommend');
    assert.deepEqual([resolveTab('hot').queryGroup, resolveTab('蓝海词').key, resolveTab('SURGE').queryGroup], [2, 'blue-ocean', 1]);
    assert.throws(() => resolveTab('3'), usage);
    assert.throws(() => resolveTab(''), usage, 'an empty value is a value');
    assert.throws(() => resolveTab('  '), usage);
    assert.throws(() => resolveTab('热搜'), usage);
    assert.equal(resolveSort(undefined, undefined), null);
    assert.deepEqual(resolveSort('search-heat', undefined), { by: 'search-heat', order: 'desc', field: 'searchQv7dIndex', label: '搜索热度' });
    assert.deepEqual([resolveSort('成交指数', 'ASC').by, resolveSort('成交指数', 'ASC').order, resolveSort('goodsNoteDgmv7dIndex', 'desc').by], ['deal-index', 'asc', 'deal-index']);
    for (const [by, order] of [['bogus', undefined], [undefined, 'asc'], ['search-heat', 'up'], ['search-heat', '']]) assert.throws(() => resolveSort(by, order), usage, `${by}/${order}`);
    const opts = [{ value: 1, label: '人群甲' }, { value: 2, label: '人群乙' }];
    assert.deepEqual(resolveOption('crowd', '1', opts), { value: 1, label: '人群甲' });
    assert.deepEqual(resolveOption('crowd', '人群乙', opts), { value: 2, label: '人群乙' });
    for (const bad of ['3', '人群', '', '1.0', '01']) assert.throws(() => resolveOption('crowd', bad, opts), usage, JSON.stringify(bad));
    const cats = [{ id: 'cat-1', name: '运动鞋' }, { id: 'cat-2', name: '运动服/休闲服装' }, { id: 'cat-3', name: '女鞋' }];
    assert.deepEqual(resolveCategory('category', 'cat-2', cats), { id: 'cat-2', name: '运动服/休闲服装' });
    assert.deepEqual(resolveCategory('category', '运动鞋', cats), { id: 'cat-1', name: '运动鞋' });
    assert.deepEqual(resolveCategory('category', '休闲', cats), { id: 'cat-2', name: '运动服/休闲服装' }, 'a part only one category contains');
    assert.throws(() => resolveCategory('category', '运动', cats), (e) => usage(e) && /more than one/.test(e.message));
    assert.throws(() => resolveCategory('category', '男鞋', cats), (e) => usage(e) && /not a category the page offers/.test(e.message));
    assert.throws(() => resolveCategory('category', '  ', cats), (e) => usage(e) && /needs a category id or name/.test(e.message));
    assert.throws(() => resolveCategory('category', '', [{ id: 'only', name: 'only one' }]), (e) => usage(e) && /needs a category id or name/.test(e.message), 'an empty text is a part of every name');
    assert.deepEqual(resolveCategory('category', '女鞋', [...cats, { id: 'cat-4', name: '女鞋/靴' }]), { id: 'cat-3', name: '女鞋' }, 'an exact name wins over a part');
});

test('the dictionary: both filter dictionaries are required, the tag dictionary is not; values are whole numbers and unique; a false inner verdict is the platform saying no', () => {
    const d = readFilterDictionary({ result: { success: true, code: 200 }, filterMap: clone(SHAPES.filterMap) });
    assert.deepEqual([d.crowds.length, d.intents.length, d.tags.length, d.crowds[0]], [2, 3, 2, { value: 1, label: '人群甲' }]);
    const noTags = clone(SHAPES.filterMap);
    delete noTags.KEYWORD_TAG;
    assert.equal(readFilterDictionary({ filterMap: noTags }).tags, null, 'optional');
    assert.deepEqual(readFilterDictionary({ filterMap: { ...clone(SHAPES.filterMap), SOMETHING_NEW: [] } }).otherDictionaries, ['SOMETHING_NEW']);
    const base = clone(SHAPES.filterMap);
    for (const bad of [null, [], {}, { filterMap: null }, { filterMap: { ...base, KEYWORD_CROWD: undefined } }, { filterMap: { ...base, KEYWORD_INTENT_GROUP: null } }, { filterMap: { ...base, KEYWORD_CROWD: 'x' } },
        { filterMap: { ...base, KEYWORD_CROWD: [{ value: '1', label: 'x' }] } }, { filterMap: { ...base, KEYWORD_CROWD: [{ value: 1, label: '' }] } }, { filterMap: { ...base, KEYWORD_CROWD: [{ value: 1.5, label: 'x' }] } },
        { filterMap: { ...base, KEYWORD_CROWD: [{ value: 1, label: 'a' }, { value: 1, label: 'b' }] } }, { filterMap: { ...base, KEYWORD_CROWD: [null] } }]) {
        assert.throws(() => readFilterDictionary(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    assert.throws(() => readFilterDictionary({ result: { success: false, code: 200, message: 'no' }, filterMap: base }), platformError);
    assert.throws(() => readFilterDictionary({ result: { success: true, code: 500 }, filterMap: base }), platformError);
    assert.throws(() => readFilterDictionary({ result: 'ok', filterMap: base }), mismatch);
    assert.throws(() => readFilterDictionary({ result: {}, filterMap: base }), mismatch, 'an object with no success flag');
    assert.throws(() => readFilterDictionary({ result: null, filterMap: base }), mismatch);
    assert.throws(() => readFilterDictionary({ result: { success: 'true' }, filterMap: base }), mismatch);
    assert.doesNotThrow(() => innerVerdict({ result: { success: true } }, 'x'), 'a verdict with no code is the success flag alone');
    assert.doesNotThrow(() => innerVerdict({}, 'x'), 'an answer with no inner verdict');
    assert.throws(() => innerVerdict({ result: { success: false, code: 200, message: 'nope' } }, 'x'), (e) => platformError(e) && /nope/.test(e.message) && e.platformStated === true && e.responseReceived === true);
});

test('the categories: a list (empty is fine, missing is not), unique ids; the second level must belong to the parent asked', () => {
    const cats = readFirstCategories({ result: { success: true, code: 200 }, categoryList: CATS.map((c, i) => ({ id: c.id, name: c.name, rank: i })) });
    assert.deepEqual(cats.map((c) => c.name), ['类目甲', '类目乙', '类目丙']);
    assert.deepEqual(Object.keys(cats[0]), ['id', 'name']);
    assert.deepEqual(readFirstCategories({ categoryList: [] }), []);
    for (const bad of [null, {}, { categoryList: null }, { categoryList: [{ id: 'a' }] }, { categoryList: [{ id: '', name: 'x' }] }, { categoryList: [{ id: 'a', name: 'x' }, { id: 'a', name: 'y' }] }, { categoryList: 'x' }]) {
        assert.throws(() => readFirstCategories(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readFirstCategories({ result: { success: false, code: 200 }, categoryList: [] }), platformError);
    const answer = { categories: [{ id: 's1', name: '甲一', level: 2, parentId: 'p', isLeaf: true, categoryType: 1 }, { id: 's2', name: '甲二', level: 2, parentId: 'p', isLeaf: false, categoryType: 1 }] };
    assert.deepEqual(readChildCategories(answer, 'p'), [{ id: 's1', name: '甲一', leaf: true }, { id: 's2', name: '甲二', leaf: false }]);
    assert.throws(() => readChildCategories(answer, 'other'), (e) => mismatch(e) && /not to the one asked/.test(e.message));
    assert.deepEqual(readChildCategories({ categories: [] }, 'p'), []);
    assert.throws(() => readChildCategories({ result: { success: false, code: 200 }, categories: [] }, 'p'), platformError);
    for (const bad of [null, [], {}, { categories: null }, { categories: [null] }, { categories: ['x'] }, { categories: [{ id: '', name: 'x', parentId: 'p' }] }, { categories: [{ name: 'x', parentId: 'p' }] }, { categories: [{ id: 's', name: '', parentId: 'p' }] },
        { categories: [{ id: 's', parentId: 'p' }] }, { categories: [{ id: 's', name: 'x', parentId: 'p' }, { id: 's', name: 'y', parentId: 'p' }] }]) {
        assert.throws(() => readChildCategories(bad, 'p'), mismatch, JSON.stringify(bad));
    }
});

test('the shop block: five cards in the page\'s order with its labels; a 0 is a 0, a missing number is missing (null) and listed; the window is seven days', () => {
    const n = readNoteData(clone(SHAPES.noteData));
    assert.deepEqual(n.cards.map((c) => c.label), ['近7日笔记搜索曝光', '近7日新发笔记', '近7日曝光笔记', '笔记搜索曝光-点击转化', '笔记搜索点击-支付转化']);
    assert.deepEqual(n.cards.map((c) => c.value), [1200, 3, 9, 0.02, 0.05]);
    assert.deepEqual([n.beginDate, n.endDate, n.days, n.slogan, n.problems], ['2026-01-05', '2026-01-11', 7, '示例标语', []]);
    const first = n.cards[0];
    assert.deepEqual([first.change, first.changeLabel, first.changeShownOnPage, first.peerAverage, first.peerLabel, first.peerField, first.peerShownOnPage], [0.5, '较上周', true, 5000, '同行商家平均', 'searchImpUserNum7dExcellent', true]);
    const second = n.cards[1];
    assert.deepEqual([second.change, second.changeLabel, second.changeShownOnPage, second.peerShownOnPage], [0, null, false, true], 'sent, not printed by the page');
    assert.deepEqual(n.cards.map((c) => [c.changeShownOnPage, c.peerShownOnPage, c.changeLabel, c.kind]), [
        [true, true, '较上周', 'count'], [false, true, null, 'count'], [false, true, null, 'count'], [true, null, '较上周', 'rate'], [true, null, '较上周', 'rate']]);
    assert.deepEqual(n.cards.map((c) => c.peerField), ['searchImpUserNum7dExcellent', 'newPublishNote7dExcellent', 'searchImpNoteNum7dExcellent', null, null]);
    assert.deepEqual(n.cards.map((c) => c.change), [0.5, 0, -0.25, 0.1, 0]);
    assert.deepEqual(n.cards.map((c) => c.peerAverage), [5000, 40, 300, null, null]);
    const rate = n.cards[3];
    assert.deepEqual([rate.kind, rate.peerAverage, rate.peerField, rate.peerLabel, rate.peerShownOnPage], ['rate', null, null, null, null]);
    assert.equal(NOTE_DATA_CARDS.length, 5);
    const zeros = clone(SHAPES.noteData);
    for (const k of Object.keys(zeros.data)) zeros.data[k] = 0;
    const z = readNoteData(zeros);
    assert.deepEqual([z.cards.map((c) => c.value), z.problems], [[0, 0, 0, 0, 0], []], 'a sent 0 is a 0');
    const missing = clone(SHAPES.noteData);
    delete missing.data.searchImpUserNum7d;
    delete missing.data.searchImpUserNum7dExcellent;
    const m = readNoteData(missing);
    assert.deepEqual([m.cards[0].value, m.cards[0].peerAverage], [null, null]);
    assert.deepEqual(m.problems.length, 2);
    assert.match(m.problems[0], /searchImpUserNum7d is not in the answer \(missing, not 0\)/);
    const nulls = clone(SHAPES.noteData);
    nulls.data.newPublishNote7d = null;
    assert.equal(readNoteData(nulls).cards[1].value, null);
    const long = clone(SHAPES.noteData);
    long.endDate = '2026-01-12';
    assert.match(readNoteData(long).problems[0], /says 8 days/);
    const across = clone(SHAPES.noteData);
    [across.beginDate, across.endDate] = ['2025-12-28', '2026-01-03'];
    assert.deepEqual([readNoteData(across).days, readNoteData(across).problems], [7, []], 'a window across a year end is still seven days');
    [across.beginDate, across.endDate] = ['2028-02-24', '2028-03-01'];
    assert.equal(readNoteData(across).days, 7, 'February of a leap year');
    [across.beginDate, across.endDate] = ['2026-02-24', '2026-03-02'];
    assert.equal(readNoteData(across).days, 7);
    [across.beginDate, across.endDate] = ['2026-03-05', '2026-04-04'];
    assert.match(readNoteData(across).problems[0], /says 31 days/);
    [across.beginDate, across.endDate] = ['2026-02-30', '2026-03-05'];
    assert.throws(() => readNoteData(across), mismatch, 'not a day of the calendar');
    const odd = clone(SHAPES.noteData);
    odd.data.somethingNew = 1;
    assert.deepEqual(readNoteData(odd).extraFields, ['somethingNew']);
    for (const bad of [null, {}, { ...clone(SHAPES.noteData), data: null }, { ...clone(SHAPES.noteData), beginDate: '20260105' }, { ...clone(SHAPES.noteData), endDate: undefined },
        { ...clone(SHAPES.noteData), data: { ...clone(SHAPES.noteData).data, searchImpUserNum7d: 'many' } }, { ...clone(SHAPES.noteData), data: { ...clone(SHAPES.noteData).data, newPublishNote7d: NaN } }]) {
        assert.throws(() => readNoteData(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    assert.equal(readNoteData({ ...clone(SHAPES.noteData), slogan: undefined }).slogan, null);
});

test('the word list: strict; present-and-empty is a real empty result; relatedItems is required exactly when relatedItemCnt says so; other users\' notes are a number and field names', () => {
    const page = { dataList: [clone(SHAPES.wordRow)], total: 1, slogan: 'S' };
    const l = readWordList(page);
    assert.deepEqual([l.total, l.rows.length, l.slogan, l.extraFields], [1, 1, 'S', []]);
    assert.deepEqual(l.withheld, ['relatedHotNotes[].createTime', 'relatedHotNotes[].haveGoodsSeller', 'relatedHotNotes[].id', 'relatedHotNotes[].image', 'relatedHotNotes[].imageHeight', 'relatedHotNotes[].imageWidth',
        'relatedHotNotes[].likeCount', 'relatedHotNotes[].title', 'relatedHotNotes[].type', 'relatedHotNotes[].userId', 'relatedHotNotes[].xsec_token']);
    const r = l.rows[0];
    assert.deepEqual(r.category, { firstId: 'cat-a-0000000000000001', firstName: '类目甲', secondId: 'cat-a-0000000000000011', secondName: '类目甲一' });
    assert.deepEqual(r.searchHeat, { index: 81234.5, change: 0.125, volume: 321, volumeChange: 0.125 });
    assert.deepEqual(r.dealIndex, { index: 70000, change: 0, gmv: 0 });
    assert.deepEqual(r.ranks, { deal: 0, dealChange: 0, exposure: 0, exposureChange: 0 });
    assert.deepEqual([r.sellers, r.keywordOw, r.industryHot, r.tags], [{ exposed: 0, change: 0 }, { value: 33.33, change: 0 }, { flag: false, hint: '' }, ['标签甲']]);
    assert.deepEqual(r.hotNotes, { count: 2 });
    assert.equal(r.ownItems.count, 2);
    assert.deepEqual(r.ownItems.shown[0], { itemId: 'item-0001', name: 'ITEM-NAME-ZZZ', skuId: 'sku-0001', skuName: 'SKU-NAME-ZZZ', minPrice: 0, maxPrice: 0, exposure: 0, goodsNotes: 0 });
    const text = JSON.stringify(l.rows);
    for (const secret of ['NOTE-TITLE-ZZZ', 'AUTHOR-ID-ZZZ', 'TOKEN-ZZZ', 'img.example/note', 'note-0001']) assert.equal(text.includes(secret), false, `${secret} is another user's content: never returned by default`);
    assert.equal(text.includes('img.example/item'), false, 'the item image link is not returned either');
    // raw: the rows as sent
    const raw = readWordList(page, { raw: true });
    assert.equal(raw.rows[0].raw.relatedHotNotes[0].title, 'NOTE-TITLE-ZZZ');
    assert.deepEqual(raw.withheld, []);
    // empty and absent
    assert.deepEqual(readWordList({ dataList: [], total: 0 }).rows, []);
    assert.equal(readWordList({ dataList: [], total: 0 }).slogan, null);
    const none = clone(SHAPES.wordRow);
    none.relatedItemCnt = 0;
    delete none.relatedItems;
    assert.deepEqual(readWordList({ dataList: [none], total: 1 }).rows[0].ownItems, { count: 0, shown: [] }, 'absent relatedItems with a count of 0 is fine');
    const empty = clone(none);
    empty.relatedItems = [];
    assert.equal(readWordList({ dataList: [empty], total: 1 }).rows[0].ownItems.count, 0, 'an empty relatedItems with a count of 0 is fine too');
    // more than the shop has on the row (the page shows six of eleven): fewer shown than counted is fine
    const many = clone(SHAPES.wordRow);
    many.relatedItemCnt = 11;
    assert.deepEqual([readWordList({ dataList: [many], total: 1 }).rows[0].ownItems.count, readWordList({ dataList: [many], total: 1 }).rows[0].ownItems.shown.length], [11, 2]);
    // unknown fields are named, not dropped silently
    const odd = clone(SHAPES.wordRow);
    odd.brandNewField = 1;
    assert.deepEqual(readWordList({ dataList: [odd], total: 1 }).extraFields, ['brandNewField']);
    // decimals and whole numbers are both numbers
    const whole = clone(SHAPES.wordRow);
    whole.searchQv7dIndex = 60000;
    whole.searchKeywordOw = 33;
    assert.equal(readWordList({ dataList: [whole], total: 1 }).rows[0].searchHeat.index, 60000);
    // refusals: each one is a changed answer
    const good = clone(SHAPES.wordRow);
    const without = (field) => { const x = clone(good); delete x[field]; return { dataList: [x], total: 1 }; };
    const with_ = (field, value) => ({ dataList: [{ ...clone(good), [field]: value }], total: 1 });
    assert.throws(() => readWordList(without('keywordId')), (e) => mismatch(e) && /热词 #0: keywordId is not a text/.test(e.message));
    assert.throws(() => readWordList({ result: { success: false, code: 200, message: 'refused' }, dataList: [], total: 0 }), (e) => platformError(e) && /refused/.test(e.message), 'an inner verdict, should the list ever carry one');
    for (const bad of [null, [], { total: 0 }, { dataList: null, total: 0 }, { dataList: [], total: '0' }, { dataList: [], total: -1 }, { dataList: [], total: 1.5 }, { dataList: [null], total: 1 }, { dataList: [{}], total: 1 },
        { dataList: [], total: 0, slogan: 5 },
        without('keywordId'), without('keyword'), without('firstCategoryId'), without('secondCategoryId'), without('firstCategoryName'), without('searchQv7dIndex'), without('goodsNoteDgmv7dIndex'), without('searchQv7d'),
        without('dgmv7dRank'), without('impSellerNum7d'), without('searchKeywordOw'), without('relatedItemCnt'), without('relatedHotNotes'), without('keywordTags'), without('isIndustryHotKeyword'), without('hint'),
        with_('keywordId', ''), with_('keyword', ''), with_('firstCategoryId', ''), with_('searchQv7dIndex', '81234'), with_('searchQv7dIndex', null), with_('searchQv7dIndex', NaN), with_('relatedItemCnt', -1),
        with_('relatedItemCnt', 1.5), with_('relatedItemCnt', '2'), with_('keywordTags', 'x'), with_('keywordTags', [1]), with_('isIndustryHotKeyword', 'false'), with_('hint', null), with_('relatedHotNotes', null),
        with_('relatedItems', 'x'), with_('relatedItems', [null]), with_('relatedItems', [{ id: '', name: 'x', targetSkuId: 's', targetSkuName: 'n', minPrice: 0, maxPrice: 0, impUserNum7d: 0, goodsNoteNum: 0 }]),
        with_('relatedItemCnt', 1), with_('relatedItems', [clone(SHAPES.wordRow.relatedItems[0]), clone(SHAPES.wordRow.relatedItems[1]), clone(SHAPES.wordRow.relatedItems[0])]),
        with_('relatedItems', [{ ...clone(SHAPES.wordRow.relatedItems[0]), minPrice: 'x' }]), with_('relatedItems', [{ ...clone(SHAPES.wordRow.relatedItems[0]), name: null }]),
        { ...without('relatedItems'), dataList: [(() => { const x = clone(good); delete x.relatedItems; return x; })()], total: 1 }]) {
        assert.throws(() => readWordList(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
    const oneButNone = { ...clone(good), relatedItemCnt: 1 };
    delete oneButNone.relatedItems;
    assert.throws(() => readWordList({ dataList: [oneButNone], total: 1 }), (e) => mismatch(e) && /there is no relatedItems/.test(e.message), 'a count of exactly 1 with no list');
    assert.throws(() => readWordList({ dataList: [{ ...oneButNone, relatedItems: [] }], total: 1 }), (e) => mismatch(e) && /relatedItems is empty/.test(e.message), 'a count of exactly 1 with an empty list');
    const noItemsButCount = clone(good);
    noItemsButCount.relatedItems = [];
    assert.throws(() => readWordList({ dataList: [noItemsButCount], total: 1 }), (e) => mismatch(e) && /relatedItems is empty/.test(e.message), 'a count with an empty list');
    const noList = clone(good);
    delete noList.relatedItems;
    assert.throws(() => readWordList({ dataList: [noList], total: 1 }), (e) => mismatch(e) && /there is no relatedItems/.test(e.message));
});

function rowsFor(...indexes) {
    return readWordList({ dataList: indexes.map((i) => POOL[i]), total: indexes.length }).rows;
}
const ASK = { tab: { key: 'hot', label: '热搜词', queryGroup: 2 }, categoryId: null, subcategoryIds: [], ownItems: false, sort: null, crowd: undefined, intent: undefined };

test('the rows held to the filters: category, subcategory, own-items and the sort are errors when a row disagrees; the tab, crowd and intent group are said unverified', () => {
    const rows = rowsFor(0, 3, 6, 9);
    const base = checkWordRows(rows, ASK);
    assert.deepEqual(base.map((e) => [e.filter, e.verdict]), [['tab', 'unverified']]);
    assert.equal(base[0].unverifiable[0].reason, 'no_row_check');
    // category: rows 0, 3, 6, 9 are all in the first category
    const inA = checkWordRows(rows, { ...ASK, categoryId: CATS[0].id });
    assert.deepEqual(inA.map((e) => [e.filter, e.verdict, e.rows_checked]), [['tab', 'unverified', 0], ['category', 'verified', 4]]);
    assert.throws(() => checkWordRows(rows, { ...ASK, categoryId: CATS[1].id }), (e) => mismatch(e) && /did not apply that filter/.test(e.message));
    // subcategory: i % 2 picks the second level: 0 and 6 → child 0, 3 and 9 → child 1
    const subs = checkWordRows(rows, { ...ASK, subcategoryIds: [CATS[0].children[0].id, CATS[0].children[1].id] });
    assert.deepEqual(subs.find((e) => e.filter === 'subcategory').rows_checked, 4);
    assert.throws(() => checkWordRows(rows, { ...ASK, subcategoryIds: [CATS[0].children[0].id] }), mismatch);
    // own-items: 0 and 4 relate to the shop, 1 does not
    const ownEntry = checkWordRows(rowsFor(0, 4, 8), { ...ASK, ownItems: true }).find((e) => e.filter === 'own-items');
    assert.deepEqual([ownEntry.verdict, ownEntry.asked, ownEntry.rows_checked], ['verified', true, 3]);
    assert.throws(() => checkWordRows(rowsFor(0, 1), { ...ASK, ownItems: true }), mismatch);
    // the sort: desc on the search index (the pool falls with i), ties allowed, asc and the deal index
    const desc = { by: 'search-heat', order: 'desc', label: '搜索热度' };
    assert.deepEqual(checkWordRows(rowsFor(0, 1, 2, 3), { ...ASK, sort: desc }).find((e) => e.filter === 'sort'), {
        filter: 'sort', asked: 'search-heat:desc', rule: 'the 搜索热度 index is non-increasing in the order returned (ties allowed)', strength: 'exact', rows_checked: 4, rows_unverifiable: 0, unverifiable: [], verdict: 'verified',
    });
    assert.throws(() => checkWordRows(rowsFor(1, 0), { ...ASK, sort: desc }), (e) => mismatch(e) && /not sorted by 搜索热度 desc/.test(e.message));
    assert.equal(checkWordRows(rowsFor(3, 2, 1), { ...ASK, sort: { by: 'search-heat', order: 'asc', label: '搜索热度' } }).find((e) => e.filter === 'sort').verdict, 'verified', 'ascending: the pool falls with i, so 3 2 1 rises');
    assert.throws(() => checkWordRows(rowsFor(0, 1), { ...ASK, sort: { by: 'search-heat', order: 'asc', label: '搜索热度' } }), mismatch);
    const tie = rowsFor(0, 4);
    tie[1].searchHeat.index = tie[0].searchHeat.index;
    assert.equal(checkWordRows(tie, { ...ASK, sort: desc }).find((e) => e.filter === 'sort').verdict, 'verified', 'equal values are in order either way');
    tie[1].searchHeat.index = tie[0].searchHeat.index + 0.5;
    assert.throws(() => checkWordRows(tie, { ...ASK, sort: desc }), mismatch, 'a rise by half a unit is a rise');
    const deal = { by: 'deal-index', order: 'desc', label: '成交指数' };
    assert.throws(() => checkWordRows(rowsFor(1, 2), { ...ASK, sort: deal }), mismatch, 'the deal index of 2 (50600) is above that of 1 (50300)');
    assert.equal(checkWordRows(rowsFor(2, 1, 5, 0), { ...ASK, sort: deal }).find((e) => e.filter === 'sort').verdict, 'verified', 'the deal index falls, and 0 comes last');
    // too few rows to have an order
    const one = checkWordRows(rowsFor(0), { ...ASK, sort: desc }).find((e) => e.filter === 'sort');
    assert.deepEqual([one.verdict, one.rows_checked, one.unverifiable[0].reason, one.unverifiable[0].rows], ['unverified', 0, 'too_few_rows', 1]);
    const none = checkWordRows([], { ...ASK, categoryId: CATS[0].id, ownItems: true, sort: desc });
    assert.deepEqual(none.map((e) => e.verdict), ['unverified', 'unverified', 'unverified', 'unverified'], 'an empty answer checks nothing');
    assert.ok(none.every((e) => e.unverifiable.some((u) => u.reason === 'no_rows')));
    // the crowd and the intent group: no row can show them
    const ci = checkWordRows(rows, { ...ASK, crowd: { value: 1, label: '人群甲' }, intent: { value: 2, label: '类型乙' } });
    assert.deepEqual(ci.filter((e) => ['crowd', 'intent'].includes(e.filter)).map((e) => [e.filter, e.asked, e.verdict]), [['crowd', '1 (人群甲)', 'unverified'], ['intent', '2 (类型乙)', 'unverified']]);
    // an observation, not a rule: tags every row carries
    const tagged = rowsFor(0, 12, 24);
    assert.match(checkWordRows(tagged, ASK)[0].observation, /every one of the 3 rows carries the tag 标签甲/);
    assert.match(checkWordRows(rowsFor(0, 12), ASK)[0].observation, /every one of the 2 rows carries the tag 标签甲/, 'two rows are enough');
    assert.equal(checkWordRows(rowsFor(0, 1), ASK)[0].observation, undefined);
    assert.equal(checkWordRows(rowsFor(0), ASK)[0].observation, undefined, 'one row is not an observation');
});

test('the totals with and without a crowd / intent: narrower is applied, equal shows nothing, larger is a contradiction; the rows\' tags and own-item words are counted', () => {
    assert.deepEqual(totalCheck(5, 36), { baselineTotal: 36, filteredTotal: 5, narrowed: true, verdict: 'applied (the total shrank)' });
    assert.deepEqual([totalCheck(36, 36).narrowed, totalCheck(36, 36).verdict], [false, 'no effect shown (every word may match, or the platform ignored it)']);
    assert.match(totalCheck(40, 36).verdict, /contradiction/);
    assert.equal(totalCheck(0, 36).narrowed, true);
    const s = summarizeRows(rowsFor(0, 1, 12, 24));
    assert.deepEqual(s, { tagCounts: { 标签甲: 3 }, rowsWithOwnItems: 3 });
    assert.deepEqual(summarizeRows([]), { tagCounts: {}, rowsWithOwnItems: 0 });
});

test('the note and item lists of a drawer: strict; other users\' notes are counted by type, never shown; the item rows are not interpreted', () => {
    const notes = [clone(SHAPES.noteRow), { ...clone(SHAPES.noteRow), id: 'note-1002', type: 2, haveGoodsSeller: false }, { ...clone(SHAPES.noteRow), id: 'note-1003', type: 3 }, { ...clone(SHAPES.noteRow), id: 'note-1004', type: 9 }];
    const l = readNoteList({ result: { success: true, code: 200 }, dataList: notes, total: 4 });
    assert.deepEqual([l.total, l.read, l.types, l.withGoodsSeller], [4, 4, { normal: 1, video: 1, multi: 1, 'type 9': 1 }, 3]);
    assert.deepEqual(l.fields, ['createTime', 'haveGoodsSeller', 'id', 'image', 'imageHeight', 'imageWidth', 'likeCount', 'title', 'type', 'userAvatar', 'userId', 'userNickName', 'xsec_token']);
    assert.deepEqual(l.withheld, l.fields, 'every field name is listed as withheld');
    assert.equal(readNoteList({ dataList: notes, total: 4 }, { raw: true }).withheld.length, 0);
    assert.deepEqual(readNoteList({ dataList: [], total: 0 }).rows, []);
    for (const bad of [null, {}, { dataList: [] }, { dataList: null, total: 0 }, { dataList: [], total: '0' }, { dataList: [{}], total: 1 }, { dataList: [{ ...notes[0], type: '1' }], total: 1 },
        { dataList: [{ ...notes[0], haveGoodsSeller: 1 }], total: 1 }, { dataList: [{ ...notes[0], likeCount: null }], total: 1 }, { dataList: [{ ...notes[0], id: '' }], total: 1 }]) {
        assert.throws(() => readNoteList(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    assert.throws(() => readNoteList({ result: { success: false, code: 200 }, dataList: [], total: 0 }), platformError);
    // the group check: observed rule, so a disagreement is a problem and the entry is partial
    const goods = checkNoteRows(notes.slice(0, 1).map((n) => ({ ...n })), 'goods');
    assert.deepEqual([goods.entry.verdict, goods.entry.strength, goods.entry.rows_checked, goods.problems], ['partial', 'partial', 1, []]);
    const mixed = checkNoteRows(notes, 'goods');
    assert.deepEqual([mixed.entry.rows_checked, mixed.entry.rows_unverifiable, mixed.problems.length], [3, 1, 1]);
    assert.equal(checkNoteRows(notes.slice(1, 2), 'normal').entry.rows_checked, 1);
    assert.equal(checkNoteRows([], 'goods').entry.verdict, 'unverified');
    // items: nothing seen, so nothing interpreted
    const empty = readItemList({ dataList: [], total: 0 });
    assert.deepEqual([empty.total, empty.read, empty.fields, empty.rowStructureSeen], [0, 0, [], false]);
    assert.equal(readItemList({ dataList: [{ id: 'i1' }], total: 1 }).rowStructureSeen, true, 'one row is a row seen');
    const withRows = readItemList({ dataList: [{ id: 'i1', a: 1 }, { id: 'i2', b: 2 }], total: 2 });
    assert.deepEqual([withRows.read, withRows.fields, withRows.rowStructureSeen], [2, ['a', 'b', 'id'], true]);
    for (const bad of [null, {}, { dataList: [] }, { dataList: null, total: 0 }, { dataList: [], total: -1 }, { dataList: [1], total: 1 }]) {
        assert.throws(() => readItemList(bad), mismatch, JSON.stringify(bad));
    }
});

// ════════ the command ════════

test('search-ops, the page\'s load: the shop block, the dictionary, the categories, then the first list page — signed as noteark, the category lookup too', async () => {
    const { out, h, r } = await runWith({}, {});
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.pathname}`), [`POST ${PATHS.noteData}`, `POST ${PATHS.filter}`, `POST ${PATHS.categories}`, `POST ${PATHS.list}`]);
    assert.deepEqual(h.seen.slice(0, 3).map((x) => x.rawBody), ['{}', '{}', '{}']);
    assert.equal(h.seen[3].rawBody, '{"pageSource":5,"firstCategoryId":"","secondCategoryIdList":[],"onlyRelatedItemOwn":false,"queryGroup":5,"pageNo":1,"pageSize":20,"sortOrders":[]}');
    for (const s of h.seen) {
        const c = decodeXsCommon(s.headers['x-s-common']);
        assert.deepEqual([c.x1, c.x3], ['4.1.5-2', 'noteark'], s.pathname);
        assert.ok(s.headers['x-s'] && s.headers['x-t']);
    }
    assert.deepEqual([r.view, r.words.tab, r.words.sorted, r.words.total, r.words.read, r.words.complete, r.complete, r.problems], ['all', { key: 'recommend', label: '推荐', queryGroup: 5 }, false, 9, 9, true, true, []]);
    assert.match(r.words.totalMeans, /short list the platform picks for the shop/);
    assert.deepEqual([r.overview.window, r.overview.cards.length, r.overview.slogan], [{ beginDate: '2026-01-05', endDate: '2026-01-11', days: 7 }, 5, '示例标语']);
    assert.deepEqual([r.filters.crowds.length, r.filters.intents.length, r.filters.tags.length, r.filters.categories.length], [2, 3, 2, 3]);
    assert.deepEqual(r.words.summary, { tagCounts: { 标签甲: 3 }, rowsWithOwnItems: 9 });
    assert.equal(r.words.slogan, '示例标语');
    assert.ok(r.units.searchHeat && r.units.shopBlock);
    assert.ok(r.notes.length >= 3);
    assert.equal(out.sensitive, false);
    const text = JSON.stringify(out);
    for (const secret of ['NOTE-TITLE', 'AUTHOR-ID', 'TOKEN-ZZZ', 'img.example']) assert.equal(text.includes(secret), false, `${secret} is not in the default result`);
    assert.ok(r.words.withheld.includes('relatedHotNotes[].title'));
    assert.deepEqual(r.words.filtersChecked.map((e) => e.filter), ['tab']);
});

test('search-ops: the page\'s own request forms are the only ones sent; every request is a registered read (nothing follows, publishes or exports)', async () => {
    const seen = [];
    for (const opts of [{}, { view: 'overview' }, { view: 'filters' }, { view: 'filters', category: '类目甲' }, { tab: 'hot', sort: 'search-heat', category: '类目乙', subcategory: ['类目乙一'], crowd: '1', intent: '类型乙', 'own-items': true, 'check-filters': true },
        { view: 'detail', 'keyword-id': POOL[0].keywordId }, { view: 'detail', 'keyword-id': POOL[0].keywordId, 'note-group': 'normal', 'own-notes': true, 'item-group': 'peer', 'item-sort': 'deal' }]) {
        seen.push(...(await runWith(opts, {})).h.seen);
    }
    for (const s of seen) assert.ok(isReadRequest(s.method, s.pathname, s.rawBody), `${s.method} ${s.pathname}`);
    assert.deepEqual([...new Set(seen.map((s) => s.pathname))].sort(), Object.values(PATHS).sort(), 'exactly the seven registered reads');
    for (const p of ['keyword/list_by_item', 'goods-note/topic/create', 'search-note/overview', 'search-note/history', 'search-note/opportunity/detail', 'keyword/delete', 'keyword/follow', 'keyword/export', 'aigc-publish/attributes']) {
        assert.equal(isReadRequest('POST', `/api/edith/${p}`), false, p);
    }
    for (const p of Object.values(PATHS)) assert.equal(isReadRequest('POST', p), true, p);
    // the default signing: only the category lookup would be signed as another application by its path alone
    assert.deepEqual(Object.values(PATHS).map((p) => profileForPath(p).appId), ['noteark', 'noteark', 'noteark', 'noteark', 'itemark', 'noteark', 'noteark']);
    const lookup = seen.find((s) => s.pathname === PATHS.children);
    assert.equal(decodeXsCommon(lookup.headers['x-s-common']).x3, 'noteark', 'the lookup is signed as the page signs it, not as its path says');
});

test('search-ops --tab, --sort: queryGroup and sortOrders as the page sends them; a sorted list is the whole pool (the total says so) and is held to the rows', async () => {
    const hot = await runWith({ view: 'words', tab: 'hot' }, {});
    assert.deepEqual(hot.h.seen.length, 1);
    assert.deepEqual([hot.h.seen[0].body.queryGroup, hot.h.seen[0].body.sortOrders, hot.r.words.total, hot.r.words.tab.label], [2, [], 9, '热搜词']);
    for (const [tab, group] of [['蓝海词', 4], ['surge', 1], ['recommend', 5]]) {
        const x = await runWith({ view: 'words', tab }, {});
        assert.equal(x.h.seen[0].body.queryGroup, group, tab);
    }
    const blue = await runWith({ view: 'words', tab: 'blue-ocean' }, {});
    assert.deepEqual([blue.r.words.total, blue.r.words.summary.tagCounts, blue.r.words.filtersChecked[0].observation.includes('标签甲')], [3, { 标签甲: 3 }, true]);
    const sorted = await runWith({ view: 'words', tab: 'hot', sort: 'search-heat', 'page-size': '50' }, {});
    assert.deepEqual(sorted.h.seen[0].body.sortOrders, [{ field: 'searchQv7dIndex', sortOrder: 1 }]);
    assert.deepEqual([sorted.r.words.sorted, sorted.r.words.total, sorted.r.words.read, sorted.r.words.complete], [true, 36, 36, true]);
    assert.match(sorted.r.words.totalMeans, /whole keyword pool/);
    assert.deepEqual(sorted.r.words.asked.sort, { by: 'search-heat', field: 'searchQv7dIndex', label: '搜索热度', order: 'desc', sortOrder: 1 });
    const e = sorted.r.words.filtersChecked.find((x) => x.filter === 'sort');
    assert.deepEqual([e.verdict, e.rows_checked], ['verified', 36]);
    const idx = sorted.r.words.rows.map((r) => r.searchHeat.index);
    assert.deepEqual(idx, [...idx].sort((a, b) => b - a));
    const asc = await runWith({ view: 'words', sort: '成交指数', order: 'asc', 'page-size': '50' }, {});
    assert.deepEqual(asc.h.seen[0].body.sortOrders, [{ field: 'goodsNoteDgmv7dIndex', sortOrder: 2 }]);
    assert.equal(asc.r.words.filtersChecked.find((x) => x.filter === 'sort').verdict, 'verified');
    // a sort the platform drops without a word: the unsorted list comes back — an error, not a list in the wrong order
    await failsWith({ view: 'words', sort: 'search-heat', 'page-size': '50' }, { ignore: ['sort'] }, (err) => mismatch(err) && /did not apply the sort/.test(err.message));
    await failsWith({ view: 'words', sort: 'deal-index', order: 'asc', 'page-size': '50' }, { ignore: ['sort'] }, mismatch);
});

test('search-ops --category, --subcategory, --own-items: the dictionary is read first, ids are resolved and sent, the rows are held to them, a platform that drops one is caught', async () => {
    const byName = await runWith({ view: 'words', category: '类目乙', sort: 'search-heat', 'page-size': '50' }, {});
    assert.deepEqual(byName.h.seen.map((x) => x.pathname), [PATHS.categories, PATHS.list]);
    assert.equal(byName.h.seen[1].body.firstCategoryId, CATS[1].id);
    assert.deepEqual([byName.r.words.total, byName.r.words.asked.category, byName.r.words.filtersChecked.map((e) => [e.filter, e.verdict])], [12, { id: CATS[1].id, name: '类目乙' }, [['tab', 'unverified'], ['category', 'verified'], ['sort', 'verified']]]);
    assert.ok(byName.r.words.rows.every((r) => r.category.firstId === CATS[1].id));
    const sub = await runWith({ view: 'words', category: CATS[0].id, subcategory: ['类目甲二'], sort: 'search-heat', 'page-size': '50' }, {});
    assert.deepEqual(sub.h.seen.map((x) => x.pathname), [PATHS.categories, PATHS.children, PATHS.list]);
    assert.deepEqual(sub.h.seen[1].body, { categoryBizTypes: [1], parentCategoryId: CATS[0].id });
    assert.deepEqual([sub.h.seen[2].body.secondCategoryIdList, sub.r.words.asked.subcategories, sub.r.words.total], [[CATS[0].children[1].id], [{ id: CATS[0].children[1].id, name: '类目甲二' }], 6]);
    assert.ok(sub.r.words.rows.every((r) => r.category.secondId === CATS[0].children[1].id));
    const two = await runWith({ view: 'words', category: '类目甲', subcategory: ['类目甲一,类目甲二', CATS[0].children[0].id], sort: 'search-heat', 'page-size': '50' }, {});
    assert.deepEqual(two.h.seen[2].body.secondCategoryIdList, [CATS[0].children[0].id, CATS[0].children[1].id], 'comma lists and repeats, each once');
    const own = await runWith({ view: 'words', 'own-items': true, sort: 'search-heat', 'page-size': '50' }, {});
    assert.deepEqual([own.h.seen[0].body.onlyRelatedItemOwn, own.r.words.total, own.r.words.filtersChecked.find((e) => e.filter === 'own-items').verdict], [true, 9, 'verified']);
    // a platform that ignores the filter returns rows the filter excludes: refused
    await failsWith({ view: 'words', category: '类目乙', sort: 'search-heat', 'page-size': '50' }, { ignore: ['category'] }, (e) => mismatch(e) && /did not apply that filter/.test(e.message));
    await failsWith({ view: 'words', category: '类目甲', subcategory: ['类目甲二'], sort: 'search-heat', 'page-size': '50' }, { ignore: ['subcategory'] }, mismatch);
    await failsWith({ view: 'words', 'own-items': true, sort: 'search-heat', 'page-size': '50' }, { ignore: ['own'] }, mismatch);
    // a category the shop has no list for answers ok and empty: an empty result, said unverified
    const none = await runWith({ view: 'words', category: '类目丙' }, { pool: POOL.filter((w) => w.firstCategoryId !== CATS[2].id) });
    assert.deepEqual([none.r.words.total, none.r.words.rows, none.r.words.filtersChecked.find((e) => e.filter === 'category').verdict], [0, [], 'unverified']);
    // the lookup is for the category asked, and a lookup answered for another is refused
    await failsWith({ view: 'words', category: '类目甲', subcategory: ['类目甲一'] }, { wrongParent: 'cat-other' }, (e) => mismatch(e) && /not to the one asked/.test(e.message));
});

test('search-ops --crowd, --intent: checked against the page\'s dictionary BEFORE anything is sent (the platform ignores an unknown crowd and errors on an unknown intent); the rows cannot show them; --check-filters compares totals', async () => {
    for (const opts of [{ view: 'words', crowd: '9' }, { view: 'words', crowd: '人群丙' }, { view: 'words', intent: '9' }, { view: 'words', intent: '类型丁' }]) {
        const h = await failsWith(opts, {}, (e) => usage(e) && /not one of the page's options/.test(e.message));
        assert.deepEqual(h.seen.map((x) => x.pathname), [PATHS.filter], `only the dictionary was read: ${JSON.stringify(opts)}`);
    }
    const crowd = await runWith({ view: 'words', crowd: '人群乙', sort: 'search-heat', 'page-size': '50' }, {});
    assert.deepEqual(crowd.h.seen.map((x) => x.pathname), [PATHS.filter, PATHS.list]);
    assert.deepEqual([crowd.h.seen[1].body.keywordCrowd, 'keywordIntentGroup' in crowd.h.seen[1].body, crowd.r.words.total, crowd.r.words.asked.crowd], [2, false, 3, { value: 2, label: '人群乙' }]);
    const e = crowd.r.words.filtersChecked.find((x) => x.filter === 'crowd');
    assert.deepEqual([e.verdict, e.rows_checked, e.totalCheck], ['unverified', 0, undefined]);
    const intent = await runWith({ view: 'words', intent: '3', crowd: '1', sort: 'deal-index', 'page-size': '50' }, {});
    assert.deepEqual([intent.h.seen[1].body.keywordIntentGroup, intent.h.seen[1].body.keywordCrowd], [3, 1]);
    // --check-filters: one extra read of the same list without the two, then the totals
    const checked = await runWith({ view: 'words', crowd: '1', sort: 'search-heat', 'check-filters': true, 'page-size': '50' }, {});
    const lists = listReqs(checked.h);
    assert.deepEqual(lists.length, 2);
    assert.deepEqual([lists[0].body.keywordCrowd, 'keywordCrowd' in lists[1].body, lists[1].body.pageNo, lists[1].body.sortOrders], [1, false, 1, lists[0].body.sortOrders]);
    assert.deepEqual(checked.r.words.filtersChecked.find((x) => x.filter === 'crowd').totalCheck, { baselineTotal: 36, filteredTotal: 6, narrowed: true, verdict: 'applied (the total shrank)', scope: 'crowd' });
    // the platform ignoring the crowd: the totals are equal, which shows nothing
    const ignored = await runWith({ view: 'words', crowd: '1', sort: 'search-heat', 'check-filters': true, 'page-size': '50' }, { ignore: ['crowd'] });
    const ie = ignored.r.words.filtersChecked.find((x) => x.filter === 'crowd');
    assert.deepEqual([ie.totalCheck.narrowed, ie.totalCheck.verdict, ie.verdict], [false, 'no effect shown (every word may match, or the platform ignored it)', 'unverified']);
    assert.deepEqual([ignored.r.words.problems, ignored.r.words.complete, ignored.r.complete], [[], true, true], 'equal totals are no problem: they only show nothing');
    const both = await runWith({ view: 'words', crowd: '1', intent: '1', sort: 'search-heat', 'check-filters': true, 'page-size': '50' }, {});
    // a filtered total LARGER than the unfiltered one is a contradiction
    const wider = await runWith({ view: 'words', crowd: '1', sort: 'search-heat', 'check-filters': true, 'page-size': '50' }, { crowdBoost: 40 });
    assert.deepEqual([wider.r.words.complete, wider.r.complete], [false, false]);
    assert.ok(wider.r.words.problems.some((x) => /with the crowd \/ intent \(46\) is larger than without it \(36\)/.test(x)), wider.r.words.problems.join('; '));
    assert.equal(wider.r.words.filtersChecked.find((x) => x.filter === 'crowd').totalCheck.verdict.startsWith('contradiction'), true);
    // what was asked is said back: the intent as well
    assert.deepEqual([both.r.words.asked.crowd, both.r.words.asked.intent], [{ value: 1, label: '人群甲' }, { value: 1, label: '类型甲' }]);
    assert.deepEqual([crowd.r.words.asked.intent, intent.r.words.asked.crowd], [null, { value: 1, label: '人群甲' }]);
    assert.match(both.r.words.filtersChecked.find((x) => x.filter === 'intent').totalCheck.scope, /both filters together/);
    assert.equal(listReqs(both.h)[1].body.keywordIntentGroup, undefined);
    // --check-filters needs one of them
    assert.equal((await failsWith({ view: 'words', 'check-filters': true }, {}, usage)).seen.length, 0);
});

test('search-ops paging: pages are read in turn and the total is checked; --all is bounded by --max-pages and says it did not finish; a missing total or a repeated page is a changed answer', async () => {
    const all = await runWith({ view: 'words', sort: 'search-heat', 'page-size': '20', all: true }, {});
    assert.deepEqual(listReqs(all.h).map((x) => [x.body.pageNo, x.body.pageSize]), [[1, 20], [2, 20]]);
    assert.deepEqual([all.r.words.total, all.r.words.read, all.r.words.pages, all.r.words.complete, all.r.complete], [36, 36, 2, true, true]);
    assert.equal(new Set(all.r.words.rows.map((r) => r.keywordId)).size, 36);
    const one = await runWith({ view: 'words', sort: 'search-heat', 'page-size': '20' }, {});
    assert.deepEqual([one.r.words.read, one.r.words.complete, one.r.complete, one.r.words.stop], [20, false, false, 'page-cap']);
    assert.ok(one.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
    const capped = await runWith({ view: 'words', sort: 'search-heat', 'page-size': '5', all: true, 'max-pages': '3' }, {});
    assert.deepEqual([capped.r.words.read, capped.r.words.total, capped.r.words.complete], [15, 36, false], 'a huge pool is read as far as asked and says so');
    const pagesOpt = await runWith({ view: 'words', sort: 'search-heat', 'page-size': '10', pages: '2' }, {});
    assert.deepEqual([pagesOpt.r.words.read, listReqs(pagesOpt.h).map((x) => x.body.pageNo)], [20, [1, 2]]);
    // the total is missing: not "no more rows"
    await failsWith({ view: 'words' }, { total: 'x' }, mismatch);
    await failsWith({ view: 'words' }, { noList: true }, (e) => mismatch(e) && /no dataList/.test(e.message));
    // a platform that ignores pageNo answers the first page again
    const stuck = platform({});
    const sameFirst = (r) => { const out = stuck({ ...r, body: r.body && r.pathname === PATHS.list ? { ...r.body, pageNo: 1 } : r.body }); return out; };
    const { harness } = await import('./support/http-harness.mjs');
    const h = harness(sameFirst);
    await assert.rejects(() => searchOps.run({ view: 'words', sort: 'search-heat', 'page-size': '20', all: true }, h.ctx), (e) => mismatch(e) && /same first row/.test(e.message));
});

test('search-ops: the list\'s slogan is the platform\'s text, empty as it is', async () => {
    assert.equal((await runWith({ view: 'words' }, {})).r.words.slogan, '示例标语');
    assert.equal((await runWith({ view: 'words' }, { slogan: '' })).r.words.slogan, '');
});

test('search-ops: an empty answer is an empty result (present, total 0), a changed one is refused, a platform error stops the read with its own words', async () => {
    const empty = await runWith({ view: 'words' }, { pool: [] });
    assert.deepEqual([empty.r.words.total, empty.r.words.read, empty.r.words.rows, empty.r.words.complete, empty.r.complete], [0, 0, [], true, true]);
    assert.ok(empty.r.words.filtersChecked[0].unverifiable.some((u) => u.reason === 'no_rows'));
    const broken = platform({});
    const wrap = (mutate) => (r) => mutate(r, broken(r));
    const { harness } = await import('./support/http-harness.mjs');
    const run = async (handler, opts = { view: 'words' }) => { const h = harness(handler); return searchOps.run(opts, h.ctx); };
    await assert.rejects(() => run(wrap((r, out) => (r.pathname === PATHS.list ? { code: 200, success: false, msg: 'KeywordIntentEnumV2 not found:999', data: null } : out))), (e) => e.code === 'PLATFORM_ERROR' && /not found:999/.test(e.message));
    await assert.rejects(() => run(wrap((r, out) => (r.pathname === PATHS.list ? { ...out, data: { ...out.data, dataList: out.data.dataList.map((x) => ({ ...x, keywordId: undefined })) } } : out))), mismatch);
    await assert.rejects(() => run(wrap((r, out) => (r.pathname === PATHS.filter ? ok({ result: { success: false, code: 200, message: 'no' }, filterMap: clone(SHAPES.filterMap) }) : out)), { view: 'filters' }), platformError);
    await assert.rejects(() => run(wrap((r, out) => (r.pathname === PATHS.noteData ? { code: 200, success: true, msg: '成功', data: { data: { searchImpUserNum7d: 1 } } } : out)), { view: 'overview' }), mismatch);
    // a number the shop block does not carry is missing, said so, and makes the result not complete — without stopping the list
    const partial = await run(wrap((r, out) => {
        if (r.pathname !== PATHS.noteData) return out;
        const d = clone(SHAPES.noteData);
        delete d.data.newPublishNote7d;
        return { code: 200, success: true, msg: '成功', data: d };
    }), { view: 'all' });
    assert.deepEqual([partial.result.complete, partial.result.problems.length, partial.result.overview.cards[1].value, partial.result.words.total], [false, 1, null, 9]);
});

test('search-ops --view overview / filters: each reads only its own; --category lists its second-level categories; the list\'s options belong to the list', async () => {
    const o = await runWith({ view: 'overview' }, {});
    assert.deepEqual(o.h.seen.map((x) => x.pathname), [PATHS.noteData]);
    assert.deepEqual(['words' in o.r, 'filters' in o.r, 'notes' in o.r], [false, false, false]);
    const f = await runWith({ view: 'filters' }, {});
    assert.deepEqual(f.h.seen.map((x) => x.pathname), [PATHS.filter, PATHS.categories]);
    assert.equal('subcategories' in f.r.filters, false);
    const c = await runWith({ view: 'filters', category: '类目乙' }, {});
    assert.deepEqual(c.h.seen.map((x) => x.pathname), [PATHS.filter, PATHS.categories, PATHS.children]);
    assert.deepEqual([c.r.filters.subcategories.of, c.r.filters.subcategories.list.map((x) => x.name)], [{ id: CATS[1].id, name: '类目乙' }, ['类目乙一', '类目乙二']]);
    const w = await runWith({ view: 'words' }, {});
    assert.deepEqual(w.h.seen.map((x) => x.pathname), [PATHS.list], 'the list alone needs no dictionary');
    assert.equal('filters' in w.r, false);
    for (const opts of [{ view: '' }, { view: 'overview', tab: 'hot' }, { view: 'overview', sort: 'search-heat' }, { view: 'overview', crowd: '1' }, { view: 'filters', tab: 'hot' }, { view: 'filters', subcategory: 'x' },
        { view: 'overview', category: 'x' }, { view: 'detail', 'keyword-id': POOL[0].keywordId, tab: 'hot' }, { view: 'detail', 'keyword-id': POOL[0].keywordId, sort: 'search-heat' }]) {
        assert.equal((await failsWith(opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    }
});

test('search-ops --view detail: the drawer\'s notes (counts, never what they say) and items (the structure of whose rows is unseen); own items first, then peers as the page does', async () => {
    const id = POOL[0].keywordId;
    const d = await runWith({ view: 'detail', 'keyword-id': id }, {});
    assert.deepEqual(d.h.seen.map((x) => `${x.pathname}:${x.body.noteQueryGroup ?? x.body.itemQueryGroup}`), [`${PATHS.notes}:2`, `${PATHS.items}:1`, `${PATHS.items}:2`]);
    assert.equal(d.h.seen[0].rawBody, `{"keywordId":"${id}","noteQueryGroup":2,"isOnlyCurSeller":false,"pageSize":30,"pageNo":1}`);
    assert.equal(d.h.seen[1].rawBody, `{"keywordId":"${id}","itemQueryGroup":1,"sortOrders":[{"field":"imp","sortOrder":1}],"pageSize":30,"pageNo":1}`);
    const n = d.r.detail.notes;
    assert.deepEqual([n.group, n.total, n.read, n.types, n.withGoodsSeller, n.complete], [{ key: 'goods', label: '商品笔记', code: 2 }, 3, 3, { normal: 2, video: 1 }, 3, true]);
    assert.deepEqual([n.filtersChecked[0].filter, n.filtersChecked[0].verdict], ['note-group', 'partial']);
    assert.ok(n.withheld.includes('title') && n.withheld.includes('xsec_token'));
    assert.equal('rows' in n, false);
    const it = d.r.detail.items;
    assert.deepEqual([it.group.key, it.fellBackToPeers, it.total, it.read, it.rowStructureSeen, it.fields, 'rows' in it], ['peer', true, 0, 0, false, [], false]);
    assert.match(it.note, /no row of this list has been seen/);
    assert.equal(d.r.complete, true);
    const text = JSON.stringify(d.out);
    for (const secret of ['NOTE-TITLE', 'AUTHOR-ID', 'AUTHOR-NAME', 'TOKEN-XXX', 'img.example']) assert.equal(text.includes(secret), false, secret);
    assert.equal(d.out.sensitive, false);
    // an explicit group is read as asked, with no fall back
    const peer = await runWith({ view: 'detail', 'keyword-id': id, 'item-group': 'peer', 'item-sort': 'deal', 'note-group': 'normal', 'own-notes': true }, {});
    assert.deepEqual(peer.h.seen.map((x) => x.pathname), [PATHS.notes, PATHS.items]);
    assert.deepEqual([peer.h.seen[0].body.noteQueryGroup, peer.h.seen[0].body.isOnlyCurSeller, peer.h.seen[1].body.itemQueryGroup, peer.h.seen[1].body.sortOrders], [1, true, 2, [{ field: 'dgmv', sortOrder: 1 }]]);
    assert.deepEqual(peer.r.detail.notes.filtersChecked.map((e) => [e.filter, e.verdict]), [['note-group', 'partial'], ['own-notes', 'unverified']]);
    assert.equal(peer.r.detail.notes.filtersChecked[1].asked, true);
    assert.deepEqual([peer.r.detail.notes.onlyOwn, d.r.detail.notes.onlyOwn], [true, false]);
    const own = await runWith({ view: 'detail', 'keyword-id': id, 'item-group': 'own' }, {});
    assert.deepEqual([own.h.seen.length, own.r.detail.items.fellBackToPeers], [2, false]);
    // own items present: no fall back, the rows are counted and their fields named, not interpreted
    const withItems = await runWith({ view: 'detail', 'keyword-id': id }, { itemRows: { 1: [{ id: 'i1', name: 'ITEM-N', extra: 1 }, { id: 'i2' }] } });
    assert.deepEqual(withItems.h.seen.map((x) => x.pathname), [PATHS.notes, PATHS.items], 'own items present: no second read');
    assert.deepEqual([withItems.r.detail.items.total, withItems.r.detail.items.read, withItems.r.detail.items.fields, withItems.r.detail.items.rowStructureSeen, withItems.r.detail.items.fellBackToPeers], [2, 2, ['extra', 'id', 'name'], true, false]);
    assert.equal(JSON.stringify(withItems.out).includes('ITEM-N'), false, 'item rows only under --raw');
    const oneItem = await runWith({ view: 'detail', 'keyword-id': id }, { itemRows: { 1: [{ id: 'i1' }] } });
    assert.deepEqual([oneItem.r.detail.items.read, oneItem.r.detail.items.rowStructureSeen], [1, true]);
    assert.equal(oneItem.r.detail.items.note.startsWith('no row of this list has been seen'), true);
    // a drawer's items cut off by the page limit: the result is not complete even though the notes were read to the end
    const manyItems = Array.from({ length: 70 }, (_, i) => ({ id: `i${i}` }));
    const cut = await runWith({ view: 'detail', 'keyword-id': id }, { itemRows: { 1: manyItems } });
    assert.deepEqual([cut.r.detail.notes.complete, cut.r.detail.items.complete, cut.r.detail.items.read, cut.r.detail.items.total, cut.r.complete], [true, false, 30, 70, false]);
    // a note that disagrees with the group is a problem, not an error, and the read is not complete
    const odd = await runWith({ view: 'detail', 'keyword-id': id }, { noteRows: { 2: [{ ...clone(SHAPES.noteRow), id: 'n1', haveGoodsSeller: false }] } });
    assert.deepEqual([odd.r.detail.notes.complete, odd.r.detail.notes.problems.length, odd.r.complete], [false, 1, false]);
    assert.match(odd.r.detail.notes.problems[0], /haveGoodsSeller false/);
    // paging of a drawer: 70 notes at 30 a page
    const big = Array.from({ length: 70 }, (_, i) => ({ ...clone(SHAPES.noteRow), id: `n${i}`, haveGoodsSeller: true }));
    const paged = await runWith({ view: 'detail', 'keyword-id': id, all: true }, { noteRows: { 2: big } });
    assert.deepEqual(paged.h.seen.filter((x) => x.pathname === PATHS.notes).map((x) => [x.body.pageNo, x.body.pageSize]), [[1, 30], [2, 30], [3, 30]]);
    assert.deepEqual([paged.r.detail.notes.total, paged.r.detail.notes.read, paged.r.detail.notes.complete], [70, 70, true]);
    assert.deepEqual([paged.r.detail.notes.types, paged.r.detail.notes.withGoodsSeller], [{ normal: 70 }, 70], 'the counts of the pages add up');
    const one = await runWith({ view: 'detail', 'keyword-id': id }, { noteRows: { 2: big } });
    assert.deepEqual([one.r.detail.notes.read, one.r.detail.notes.complete, one.r.complete], [30, false, false]);
    // the id is needed, and the drawer's options belong to the drawer
    for (const opts of [{ view: 'detail' }, { view: 'detail', 'keyword-id': '  ' }, { view: 'detail', 'keyword-id': 'x' }, { view: 'words', 'keyword-id': id }, { view: 'words', 'note-group': 'goods' },
        { view: 'detail', 'keyword-id': id, 'note-group': 'x' }, { view: 'detail', 'keyword-id': id, 'item-group': 'x' }, { view: 'detail', 'keyword-id': id, 'item-sort': 'x' }, { view: 'detail', 'keyword-id': id, 'page-size': '51' }]) {
        assert.equal((await failsWith(opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    }
});

test('search-ops --raw: the rows as sent, other users\' notes included, and the result is sensitive; with nothing returned it is not', async () => {
    const raw = await runWith({ view: 'words', raw: true }, {});
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.words.rows[0].raw.relatedHotNotes[0].title, 'NOTE-TITLE-ZZZ');
    assert.equal('withheld' in raw.r.words, false);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
    const none = await runWith({ view: 'words', raw: true }, { pool: [] });
    assert.equal(none.out.sensitive, false, 'nothing sensitive was returned');
    const id = POOL[0].keywordId;
    const detail = await runWith({ view: 'detail', 'keyword-id': id, raw: true }, { itemRows: { 1: [{ id: 'i1', name: 'ITEM-N' }] } });
    assert.equal(detail.out.sensitive, true);
    assert.equal(detail.r.detail.notes.rows[0].title, 'NOTE-TITLE-XXX');
    assert.equal(detail.r.detail.items.rows[0].name, 'ITEM-N');
    assert.equal('withheld' in detail.r.detail.notes, false);
    const noRows = await runWith({ view: 'detail', 'keyword-id': id, raw: true }, { noteRows: { 2: [] } });
    assert.equal(noRows.out.sensitive, false);
    const itemsOnly = await runWith({ view: 'detail', 'keyword-id': id, raw: true }, { noteRows: { 2: [] }, itemRows: { 1: [{ id: 'i1' }] } });
    assert.deepEqual([itemsOnly.out.sensitive, itemsOnly.r.detail.items.rows.length], [true, 1]);
    const notesOnly = await runWith({ view: 'detail', 'keyword-id': id, raw: true }, {});
    assert.deepEqual([notesOnly.out.sensitive, notesOnly.r.detail.notes.rows.length, notesOnly.r.detail.items.rows], [true, 3, []]);
});

test('search-ops: the whole thing over the page transport is the same as over HTTP (the harness runs the HTTP transport); the page size and the max-pages default are the shared ones', async () => {
    const a = await runWith({ view: 'all', tab: 'hot', sort: 'search-heat', 'page-size': '50' }, {});
    const b = await runWith({ view: 'all', tab: 'hot', sort: 'search-heat', 'page-size': '50' }, {});
    assert.deepEqual(a.r, b.r, 'deterministic');
    assert.deepEqual(a.h.seen.map((x) => x.rawBody), b.h.seen.map((x) => x.rawBody));
    assert.equal(searchOps.options.raw.type, 'boolean');
    for (const flag of ['view', 'tab', 'category', 'subcategory', 'crowd', 'intent', 'own-items', 'sort', 'order', 'check-filters', 'keyword-id', 'note-group', 'own-notes', 'item-group', 'item-sort', 'page-size', 'pages', 'all', 'max-pages', 'transport', 'session-file', 'timeout', 'no-open', 'out']) {
        assert.ok(flag in searchOps.options, flag);
    }
    assert.equal(searchOps.options.subcategory.type, 'list');
    assert.equal(a.r.words.pageSize, 50);
    assert.equal(Object.keys(SORTS).length, 2);
});

test('the options are read as they were meant: what each refusal says, and what each default is', () => {
    const p = searchOps.parseSearchOptions;
    for (const [opts, re] of [[{ view: 'detail' }, /needs --keyword-id/], [{ view: 'detail', 'keyword-id': '   ' }, /needs --keyword-id/], [{ view: 'words', 'keyword-id': 'abcdefgh' }, /--keyword-id belongs to --view detail/],
        [{ view: 'overview', tab: 'hot' }, /--tab belongs to the word list/], [{ view: 'overview', category: 'x' }, /--category belongs to the word list and to --view filters/],
        [{ view: 'detail', 'keyword-id': 'abcdefgh', category: 'x' }, /--category belongs to the word list/], [{ subcategory: ['x'] }, /--subcategory needs --category/],
        [{ 'check-filters': true }, /give one of them/], [{ order: 'asc' }, /--order needs --sort/], [{ view: 'everything' }, /--view must be one of/], [{ 'note-group': 'x', view: 'detail', 'keyword-id': 'abcdefgh' }, /--note-group/],
        [{ 'item-group': 'x', view: 'detail', 'keyword-id': 'abcdefgh' }, /--item-group/], [{ 'item-sort': 'x', view: 'detail', 'keyword-id': 'abcdefgh' }, /--item-sort/]]) {
        assert.throws(() => p(opts), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
    }
    assert.throws(() => p({ view: 'overview', 'own-items': true }), (e) => usage(e) && /--own-items belongs to the word list/.test(e.message));
    assert.doesNotThrow(() => p({ view: 'overview', 'own-items': false }), 'a flag given as false is not given');
    assert.throws(() => p({ view: 'words', 'own-notes': true }), (e) => usage(e) && /--own-notes belongs to --view detail/.test(e.message));
    assert.doesNotThrow(() => p({ view: 'words', 'own-notes': false }));
    for (const flag of ['note-group', 'item-sort', 'item-group']) {
        assert.throws(() => p({ view: 'detail', 'keyword-id': 'abcdefgh', [flag]: '' }), (e) => usage(e) && new RegExp(`--${flag}`).test(e.message), `an empty --${flag} is a value`);
    }
    const d = p({});
    assert.deepEqual([d.view, d.tab.key, d.sort, d.category, d.crowd, d.intent, d.ownItems, d.checkFilters, d.pageSize, d.maxPages, d.raw], ['all', 'recommend', null, null, undefined, undefined, false, false, 20, 1, false]);
    const detail = p({ view: 'detail', 'keyword-id': ' abcdefgh12 ' });
    assert.deepEqual([detail.keywordId, detail.pageSize, detail.noteGroup, detail.itemGroup, detail.itemSort, detail.ownNotes], ['abcdefgh12', 30, 'goods', null, 'exposure', false]);
    assert.equal(p({ all: true }).maxPages, 50);
    assert.equal(p({ view: 'filters', category: 'x' }).category, 'x', 'the filters view takes a category');
    assert.deepEqual(p({ subcategory: ['a,b', 'c'], category: 'x' }).subcategories, ['a', 'b', 'c']);
});

test('through the CLI: a bad option exits 2 without touching the browser; the command is listed and has help', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['search-ops', '--view', 'nope'], ['search-ops', '--tab', 'nope'], ['search-ops', '--sort', 'nope'], ['search-ops', '--order', 'asc'], ['search-ops', '--subcategory', 'x'],
            ['search-ops', '--view', 'detail'], ['search-ops', '--view', 'overview', '--tab', 'hot'], ['search-ops', '--page-size', '51'], ['search-ops', '--check-filters'], ['search-ops', '--keyword-id', 'abcdefgh12345678']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  search-ops /);
        const help = await cli(['search-ops', '--help'], {});
        assert.equal(help.code, 0);
        assert.match(help.stdout, /--check-filters/);
        assert.match(help.stdout, /Nothing is followed, published or exported/);
    } finally { await chrome.close(); }
});
