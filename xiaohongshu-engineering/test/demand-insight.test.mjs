// 买点洞察 (`demand-insight`), against a simulated platform shaped like the real answers of 2026-10-13 (docs/VALIDATION.md) and behaving as the platform was probed to behave: an unknown,
// malformed or non-leaf category id asked for its demands is answered with an EMPTY list (like a leaf without demands), a leaf answers an empty category list and an unknown category id data
// null, the notes answer carries its own verdict (data.result: a demand that is not the leaf's is -802, a page past the end 999) and an order name it does not know is an empty list,
// not an error, an unknown demand's detail is code 999. Every id, name and figure here is made up.
// Asserted: what is sent (the page's forms and order, the signing of sellerark), the strict reading, what is withheld without --raw, the checks on the rows, the refusals before sending,
// and that nothing but registered reads goes out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIGN_PROFILES, decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    CATEGORY_ID, CROWD_STATUS, DETAIL_FIELDS, GRAY_SCENARIO, ORDERS, PATHS, categoryId, categoryPath, crowdScale, demandId, demandsQuery, detailQuery, grayQuery, itemsBody, noteOrder, notesQuery,
    readCategoryChildren, readCategorySearch, readDemandDetail, readDemandList, readGray, readItems, readNotes, searchBody, treeBody,
} from '../src/ark/demand-insight.mjs';
import * as insightCmd from '../src/commands/demand-insight.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

// ── made-up ids and answers (24 lowercase hex characters, like the platform's) ──

const cid = (n) => `b${String(n).padStart(23, '0')}`;
const C1 = cid(1);       // first level, not a leaf
const C2 = cid(2);       // first level, not a leaf
const L11 = cid(11);     // leaf, level 2 under C1: has demands
const M12 = cid(12);     // not a leaf, level 2 under C1
const L121 = cid(121);   // leaf, level 3 under M12: no demands
const L21 = cid(21);     // leaf, level 2 under C2: one demand, no on-shelf items
const GHOST = cid(999);  // the platform does not know it

const node = (id, name, level, isLeaf) => ({ category_id: id, category_name: name, level, is_leaf: isLeaf });
const NAMES = { [C1]: '类目甲', [C2]: '类目乙', [L11]: '叶子甲', [M12]: '中类乙', [L121]: '叶子丙', [L21]: '叶子丁' };
const TREE = {
    root: [node(C1, NAMES[C1], 1, false), node(C2, NAMES[C2], 1, false)],
    children: {
        [C1]: [node(L11, NAMES[L11], 2, true), node(M12, NAMES[M12], 2, false)],
        [M12]: [node(L121, NAMES[L121], 3, true)],
        [C2]: [node(L21, NAMES[L21], 2, true)],
    },
    leaves: new Set([L11, L121, L21]),
};
const PATH_OF = { [L11]: [C1, L11], [L121]: [C1, M12, L121], [L21]: [C2, L21] };
const ALL_NODES = Object.fromEntries([...TREE.root, ...Object.values(TREE.children).flat()].map((n) => [n.category_id, n]));

const demandRow = (leaf, id, title, scale, over = {}) => ({
    demand_id: id, demand_title: title, crowd_id: -1, is_risk_word: false, leaf_category_id: leaf, leaf_category_name: NAMES[leaf], ...(scale === null ? {} : { crowd_scale: scale }), ...over,
});
const DEMANDS = {
    [L11]: [demandRow(L11, 9001, '解决问题甲', '1234万'), demandRow(L11, 9002, '解决问题乙', '980'), demandRow(L11, 9003, '解决问题丙', null)],
    [L21]: [demandRow(L21, 9101, '解决问题丁', '1.5亿')],
};
const BUYABLE = { [L11]: 12, [L21]: 0 };

const DETAIL = {
    9001: {
        demand_scene: '场景文字甲',
        crowd_profile_list: [{ crowd_id: 5001, crowd_name: '人群甲', crowd_tag: '标签甲|标签乙', crow_status: 1 }, { crowd_id: 5002, crowd_name: '人群乙', crowd_tag: '标签丙', crow_status: 0 }],
        related_selling_point_list: [{ selling_point_name: '卖点甲', is_risk_word: false }, { selling_point_name: '卖点乙', is_risk_word: true, risk_description: '风险说明乙' }],
        creative_inspiration_list: [{ name: '灵感甲', is_risk_word: false }, { name: '灵感乙', is_risk_word: false }],
        deductive_direction_list: [{ name: '演绎文字甲' }],
        inspiration_crowd_list: [{ inspiration_name: '灵感甲', score: 99, crowd_name: '人群甲' }, { inspiration_name: '灵感乙', score: 80, crowd_name: '人群乙' }],
    },
    9002: { demand_scene: '场景文字乙', crowd_profile_list: [], related_selling_point_list: [{ selling_point_name: '卖点丙', is_risk_word: false }] },
    9003: { demand_scene: '', crowd_profile_list: [{ crowd_id: 5003, crowd_name: '人群丙', crow_status: 3 }], related_selling_point_list: [], creative_inspiration_list: [], deductive_direction_list: [], inspiration_crowd_list: [], brand_new_field: 1 },
    9101: { demand_scene: '场景文字丁', crowd_profile_list: [], related_selling_point_list: [], creative_inspiration_list: [], deductive_direction_list: [], inspiration_crowd_list: [] },
};

/** The notes of demand 9001 under each order: different candidate sets (as probed), made-up counts; titles and texts are marked so a leak is visible. */
const NOTE_COUNTS = { exposure: 25, click: 18, gmv: 7, interaction: 12 };
const note = (order, n) => ({
    note_id: `${order[0]}${String(n).padStart(23, '0')}`, note_title: `TITLE-ZZZ-${n}`, note_content: `CONTENT-ZZZ-${n}-0123456789`, note_image_link: `//img.example/${n}`, inspiration: n % 2 ? '灵感甲' : '灵感乙',
    user_id: `u${String(n).padStart(23, '0')}`, user_nick_name: `AUTHOR-ZZZ-${n}`, user_avatar_link: `//img.example/a${n}`, xsec_token: `TOKEN-ZZZ-${n}`, like_count: 100 - n, comment_count: n, collect_count: n * 2,
});
const itemRow = (n) => ({ item_id: `i${String(n).padStart(23, '0')}`, first_sku_id: `s${String(n).padStart(23, '0')}`, item_name: `ITEM-NAME-${n}`, item_image: `//img.example/item${n}`, min_price: 1000 + n, max_price: 2000 + n, stock: 50 + n, month_sales: 45 - n });
const ITEM_TOTAL = 45;

/**
 * The platform. cfg: gray, tree, demands, details, notes (count per order, or a function), items (rows), itemsTotal, itemsBuyable, dropListLeaf (answer a demand list whose rows are another leaf's),
 * noteFail (inner result of the notes call), pastEnd (answer an inner 999 for pages past the end, as probed — always on).
 */
function platform(cfg = {}) {
    const demands = cfg.demands ?? DEMANDS;
    const details = cfg.details ?? DETAIL;
    const items = cfg.items ?? Array.from({ length: ITEM_TOTAL }, (_, i) => itemRow(i + 1));
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `GET ${PATHS.gray}`) {
            assert.deepEqual(r.query, { scenario: 'PRODUCT_DEMAND_INSIGHT' });
            return ok({ is_in_gray: cfg.gray ?? true });
        }
        if (key === `POST ${PATHS.tree}`) {
            const id = r.body.category_id;
            if (id === '') return ok({ category_list: cfg.root ?? TREE.root });
            if (TREE.children[id]) return ok({ category_list: TREE.children[id] });
            if (TREE.leaves.has(id)) return ok({ category_list: [] });
            return ok(null);                                                   // an id the platform does not know
        }
        if (key === `POST ${PATHS.search}`) {
            const text = r.body.search_key;
            const hits = [...TREE.leaves].filter((id) => PATH_OF[id].map((p) => NAMES[p]).join(' > ').includes(cfg.searchMatchesAnything ? '' : text));
            return ok({
                category_list: hits.map((id) => ({ ...ALL_NODES[id], category_path: PATH_OF[id].map((p) => NAMES[p]).join(' > ') })),
                paths: Object.fromEntries(hits.map((id) => [id, PATH_OF[id].map((p) => ALL_NODES[p])])),
            });
        }
        if (key === `GET ${PATHS.demands}`) {
            const leaf = r.query.leaf_category_id;
            if (cfg.demandsOfAnotherLeaf) return ok({ demand_info_list: [demandRow(L21, 9101, 'x', '1万')], buyable_item_count: 0 });
            return ok({ demand_info_list: demands[leaf] ?? [], buyable_item_count: (cfg.buyable ?? BUYABLE)[leaf] ?? 0 });   // unknown, malformed, non-leaf: an empty list
        }
        if (key === `GET ${PATHS.detail}`) {
            const d = details[r.query.demand_id];
            if (!d) return { code: 999, success: false, msg: 'ok', data: null };
            if (cfg.detailNull) return ok({ demand_detail: null });
            return ok({ demand_detail: d });
        }
        if (key === `GET ${PATHS.notes}`) {
            const q = r.query;
            const rows = demands[q.leaf_category_id] ?? [];
            if (!rows.some((d) => String(d.demand_id) === q.demand)) return ok({ result: { success: false, code: -802, message: '买点需求与叶子类目不匹配' } });
            if (cfg.noteFail) return ok({ result: cfg.noteFail });
            if (!Object.hasOwn(NOTE_COUNTS, q.order_field_type)) return ok({ result: { success: true }, note_list: [], total_count: 0 });   // an order it does not know: empty, no error
            const size = Number(q.page_size);
            const page = Number(q.page_no);
            const base = (typeof cfg.notes === 'object' && cfg.notes !== null ? cfg.notes[q.order_field_type] : undefined) ?? NOTE_COUNTS[q.order_field_type];
            const total = cfg.totalOnLaterPages !== undefined && page > 1 ? cfg.totalOnLaterPages : base;
            const from = (page - 1) * size;
            if (from > total) return ok({ result: { success: false, code: 999, message: `fromIndex(${from}) > toIndex(${total})` } });
            const all = Array.from({ length: base }, (_, i) => note(q.order_field_type, i + 1));
            const slice = cfg.repeatAcrossPages && page > 1 ? all.slice(0, size) : all.slice(from, from + size);
            return ok({ result: { success: true }, note_list: slice, total_count: total, ...(cfg.noMore ? { no_more_notes: true } : {}) });
        }
        if (key === `POST ${PATHS.items}`) {
            const b = r.body;
            const total = cfg.itemsTotal ?? items.length;
            return ok({ total, items: items.slice((b.page_no - 1) * b.page_size, b.page_no * b.page_size), buyable_item_count: cfg.itemsBuyable ?? total });
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(insightCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(insightCmd, platform, opts, cfg, check);
const paths = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);
const notFound = (e) => e.code === 'NOT_FOUND';
const platformError = (e) => e.code === 'PLATFORM_ERROR';

// ════════ the pure parts ════════

test('the requests: the page\'s keys in snake_case and its order; the demand goes as TEXT; page 0 is refused before sending', () => {
    assert.deepEqual(grayQuery(), { scenario: GRAY_SCENARIO });
    assert.equal(GRAY_SCENARIO, 'PRODUCT_DEMAND_INSIGHT');
    assert.deepEqual(treeBody(), { category_id: '' }, 'the root is the empty id');
    assert.deepEqual(treeBody(C1), { category_id: C1 });
    assert.deepEqual(searchBody('叶子'), { search_key: '叶子' });
    assert.deepEqual(demandsQuery(L11), { leaf_category_id: L11 });
    assert.deepEqual(detailQuery(9001), { demand_id: 9001 });
    const n = notesQuery({ leafId: L11, demand: 9001, order: 'click', page: 2, size: 20 });
    assert.deepEqual(n, { leaf_category_id: L11, demand: '9001', order_field_type: 'click', page_no: 2, page_size: 20 });
    assert.deepEqual(Object.keys(n), ['leaf_category_id', 'demand', 'order_field_type', 'page_no', 'page_size']);
    assert.equal(typeof n.demand, 'string');
    assert.deepEqual(notesQuery({ leafId: L11, demand: 9001 }), { leaf_category_id: L11, demand: '9001', order_field_type: 'exposure', page_no: 1, page_size: 10 }, 'the page\'s defaults');
    assert.deepEqual(itemsBody({ leafId: L11 }), { leaf_category_id: L11, page_no: 1, page_size: 10 });
    for (const page of [0, -1, 1.5]) {
        assert.throws(() => notesQuery({ leafId: L11, demand: 1, page }), usage, `notes page ${page}`);
        assert.throws(() => itemsBody({ leafId: L11, page }), usage, `items page ${page}`);
    }
    assert.equal(notesQuery({ leafId: L11, demand: 1, size: 1 }).page_size, 1, 'a page of one is a page');
    assert.equal(itemsBody({ leafId: L11, size: 1 }).page_size, 1);
    assert.equal(notesQuery({ leafId: L11, demand: 1, page: 1 }).page_no, 1);
    assert.equal(itemsBody({ leafId: L11, page: 1 }).page_no, 1);
    for (const size of [0, -3, 2.5]) {
        assert.throws(() => notesQuery({ leafId: L11, demand: 1, size }), usage, `notes size ${size}`);
        assert.throws(() => itemsBody({ leafId: L11, size }), usage, `items size ${size}`);
    }
});

test('what the caller types: a category id is 24 lowercase hex characters, a path is distinct ids up to the page\'s depth, a demand is digits, an order is one of the four', () => {
    assert.equal(categoryId(` ${C1} `), C1);
    for (const bad of ['', 'abc', C1.toUpperCase(), `${C1}0`, C1.slice(1), `${C1.slice(0, 23)}g`, undefined, null]) assert.throws(() => categoryId(bad), usage, String(bad));
    assert.throws(() => categoryId(0), (e) => usage(e) && /got "0"/.test(e.message) && /empty list/.test(e.message), 'the value typed is named, 0 included');
    assert.throws(() => categoryId(undefined, '--parent'), (e) => usage(e) && e.message.startsWith('[USAGE] --parent must be'));
    assert.ok(CATEGORY_ID.test(L11));
    assert.deepEqual(categoryPath(`${C1}, ${L11}`), [C1, L11]);
    assert.deepEqual(categoryPath(C1), [C1], 'a path of one level is allowed');
    for (const bad of ['', ' , ', `${C1},${C1}`, `${C1},zz`, Array.from({ length: 11 }, (_, i) => cid(i + 1)).join(','), undefined]) assert.throws(() => categoryPath(bad), usage, String(bad));
    assert.equal(categoryPath(Array.from({ length: 10 }, (_, i) => cid(i + 1)).join(',')).length, 10, 'ten levels is the page\'s own limit');
    assert.throws(() => categoryPath(0), (e) => usage(e) && /--category-path must be/.test(e.message) && /got "0"/.test(e.message));
    assert.throws(() => categoryPath(''), (e) => usage(e) && /needs the ids/.test(e.message));
    assert.throws(() => categoryPath(`${C1},${C1}`), (e) => usage(e) && /repeats an id/.test(e.message));
    assert.throws(() => categoryPath(Array.from({ length: 11 }, (_, i) => cid(i + 1)).join(',')), (e) => usage(e) && /at most 10 levels/.test(e.message));
    assert.equal(demandId('9001'), 9001);
    assert.equal(demandId(' 123456 '), 123456);
    for (const bad of ['', '0', '-1', '12a', '1.5', 'abc', '1'.repeat(16), undefined]) assert.throws(() => demandId(bad), usage, String(bad));
    assert.throws(() => demandId(0), (e) => usage(e) && /got "0"/.test(e.message));
    assert.equal(demandId('1'), 1);
    assert.equal(demandId('9'.repeat(15)), 999999999999999);
    assert.equal(noteOrder(undefined), 'exposure');
    for (const o of Object.keys(ORDERS)) assert.equal(noteOrder(o), o);
    assert.deepEqual(ORDERS, { exposure: '高曝光', click: '高点击', gmv: '高成交', interaction: '高互动' });
    for (const bad of ['', 'foo', 'Exposure', 'EXPOSURE', 'hot', 'likes']) assert.throws(() => noteOrder(bad), (e) => usage(e) && /empty list/.test(e.message), bad);
});

test('the gray check: is_in_gray must be a boolean', () => {
    assert.deepEqual(readGray({ is_in_gray: true }), { inGray: true });
    assert.deepEqual(readGray({ is_in_gray: false }), { inGray: false });
    for (const bad of [null, [], {}, { is_in_gray: 'true' }, { is_in_gray: 1 }, { isInGray: true }]) assert.throws(() => readGray(bad), mismatch, JSON.stringify(bad));
});

test('the tree: children as {id, name, level, isLeaf}; a leaf is an empty list, an unknown id is NOT_FOUND, a missing list is a changed answer; levels are checked against the parent', () => {
    const root = readCategoryChildren({ category_list: TREE.root });
    assert.deepEqual(root.children, [{ id: C1, name: '类目甲', level: 1, isLeaf: false }, { id: C2, name: '类目乙', level: 1, isLeaf: false }]);
    assert.deepEqual(readCategoryChildren({ category_list: TREE.children[C1] }, { parentId: C1, parentLevel: 1 }).children.map((c) => [c.id, c.level, c.isLeaf]), [[L11, 2, true], [M12, 2, false]]);
    assert.deepEqual(readCategoryChildren({ category_list: [] }, { parentId: L11 }).children, [], 'a leaf: present and empty');
    assert.throws(() => readCategoryChildren(null, { parentId: GHOST }), (e) => notFound(e) && e.message.includes(GHOST) && /data: null/.test(e.message));
    assert.throws(() => readCategoryChildren(null), (e) => notFound(e) && /\(root\)/.test(e.message));
    assert.throws(() => readCategoryChildren(undefined, { parentId: GHOST }), mismatch, 'data absent is not "unknown"');
    // the children of the root are level 1; of a parent whose level is known, one more; with it unknown, only that they agree
    assert.throws(() => readCategoryChildren({ category_list: TREE.children[C1] }), mismatch, 'level 2 at the root');
    assert.throws(() => readCategoryChildren({ category_list: TREE.root }, { parentId: C1, parentLevel: 1 }), mismatch, 'level 1 under a level 1 parent');
    assert.doesNotThrow(() => readCategoryChildren({ category_list: TREE.children[C1] }, { parentId: C1 }));
    for (const [what, bad] of [['null node', null], ['no id', { ...node(L11, 'a', 2, true), category_id: '' }], ['no name', { ...node(L11, 'a', 2, true), category_name: '' }], ['no leaf flag', { ...node(L11, 'a', 2, true), is_leaf: undefined }]]) {
        assert.throws(() => readCategoryChildren({ category_list: [bad] }, { parentId: C1 }), mismatch, what);
    }
    for (const level of [0, -1, 1.5, '2', null, undefined]) {
        assert.throws(() => readCategoryChildren({ category_list: [{ ...node(L11, 'a', 2, true), level }] }, { parentId: C1 }), (e) => mismatch(e) && /has no level/.test(e.message), `level ${level}`);
    }
    for (const bad of [{}, { category_list: null }, { category_list: {} }, [], 'x',
        { category_list: [node(C1, 'a', 1, false), node(C1, 'b', 1, false)] },
        { category_list: [{ ...node(C1, 'a', 1, false), category_name: '' }] }, { category_list: [{ ...node(C1, 'a', 1, false), category_id: '' }] },
        { category_list: [{ ...node(C1, 'a', 1, false), is_leaf: 'no' }] }, { category_list: [{ ...node(C1, 'a', 1, false), level: 0 }] }, { category_list: [{ ...node(C1, 'a', 1, false), level: '1' }] },
        { category_list: [null] }]) {
        assert.throws(() => readCategoryChildren(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
});

test('the search: leaf categories with their path; the chain must end at the category, count levels 1, 2 …, and spell the row\'s path; an empty result is {[], {}}', () => {
    const answer = (ids) => ({
        category_list: ids.map((id) => ({ ...ALL_NODES[id], category_path: PATH_OF[id].map((p) => NAMES[p]).join(' > ') })),
        paths: Object.fromEntries(ids.map((id) => [id, PATH_OF[id].map((p) => ALL_NODES[p])])),
    });
    const r = readCategorySearch(answer([L11, L121]), { search: '叶子' });
    assert.deepEqual(r.matches.map((m) => [m.id, m.path, m.level, m.isLeaf, m.containsSearch, m.chain.map((c) => c.id)]), [
        [L11, '类目甲 > 叶子甲', 2, true, true, [C1, L11]], [L121, '类目甲 > 中类乙 > 叶子丙', 3, true, true, [C1, M12, L121]],
    ]);
    assert.deepEqual(r.orphanPaths, []);
    assert.deepEqual(readCategorySearch(answer([L11]), { search: '丙' }).matches[0].containsSearch, false, 'the path does not contain the text: reported, not refused');
    assert.equal(readCategorySearch(answer([L11]), { search: '叶子甲'.toUpperCase() }).matches[0].containsSearch, true);
    assert.equal(readCategorySearch(answer([L11])).matches[0].containsSearch, null, 'no text asked');
    assert.deepEqual(readCategorySearch({ category_list: [], paths: {} }, { search: 'x' }), { matches: [], orphanPaths: [] });
    const extra = answer([L11]);
    extra.paths[L21] = [ALL_NODES[C2], ALL_NODES[L21]];
    assert.deepEqual(readCategorySearch(extra).orphanPaths, [L21]);
    const base = answer([L11]);
    const withChain = (chain) => ({ ...base, paths: { [L11]: chain } });
    for (const bad of [null, {}, { category_list: [] }, { category_list: [], paths: [] }, { category_list: null, paths: {} },
        { category_list: base.category_list, paths: {} }, withChain([]), withChain([ALL_NODES[C1]]), withChain([ALL_NODES[L11], ALL_NODES[C1]]),
        withChain([{ ...ALL_NODES[C1], level: 2 }, ALL_NODES[L11]]), withChain([{ ...ALL_NODES[C1], category_name: '别名' }, ALL_NODES[L11]]),
        { ...base, category_list: [{ ...base.category_list[0], category_path: '' }] }, { category_list: [base.category_list[0], base.category_list[0]], paths: base.paths }]) {
        assert.throws(() => readCategorySearch(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
    // each guard is the one that speaks (the others would also throw on these answers, with another word)
    assert.throws(() => readCategorySearch({ ...base, category_list: [{ ...base.category_list[0], category_path: '' }] }), (e) => mismatch(e) && /has no category_path/.test(e.message));
    const wrongEnd = { category_list: [{ ...ALL_NODES[L11], category_path: '类目甲 > 中类乙' }], paths: { [L11]: [ALL_NODES[C1], ALL_NODES[M12]] } };
    assert.throws(() => readCategorySearch(wrongEnd), (e) => mismatch(e) && /ends at .* not at the category itself/.test(e.message));
    assert.throws(() => readCategorySearch({ category_list: [null], paths: {} }), (e) => mismatch(e) && /not an object/.test(e.message));
    assert.throws(() => readCategorySearch({ ...base, paths: { [L11]: [null, ALL_NODES[L11]] } }), (e) => mismatch(e) && /path step 1 is not an object/.test(e.message));
});

test('crowd scale: the platform\'s text and its value in people — as exact as the text — and nothing when it is not in a form that is read', () => {
    assert.deepEqual(crowdScale('1234万'), { text: '1234万', people: 12340000 });
    assert.deepEqual(crowdScale('1.5亿'), { text: '1.5亿', people: 150000000 });
    assert.deepEqual(crowdScale('980'), { text: '980', people: 980 });
    assert.deepEqual(crowdScale('0.5万'), { text: '0.5万', people: 5000 });
    assert.deepEqual(crowdScale(' 12万 '), { text: '12万', people: 120000 });
    assert.deepEqual(crowdScale('约300万'), { text: '约300万', people: null }, 'a text that is not read keeps no number');
    assert.deepEqual(crowdScale('1234万+'), { text: '1234万+', people: null });
    for (const none of [undefined, null, '', '   ', 5, {}]) assert.equal(crowdScale(none), null, String(none));
});

test('the demand list: strict; an empty list is [] (a missing one is not "no demands"); every row must be the asked leaf\'s; crowd_scale is optional; crowd_id is passed as sent', () => {
    const l = readDemandList({ demand_info_list: DEMANDS[L11], buyable_item_count: 12 }, { leafId: L11 });
    assert.deepEqual(l.rows.map((r) => [r.demandId, r.title, r.crowdScale?.people ?? null, r.isRiskWord, r.crowdId]), [[9001, '解决问题甲', 12340000, false, -1], [9002, '解决问题乙', 980, false, -1], [9003, '解决问题丙', null, false, -1]]);
    assert.deepEqual([l.buyableItemCount, l.leaf], [12, { id: L11, name: '叶子甲' }]);
    assert.deepEqual(readDemandList({ demand_info_list: [], buyable_item_count: 0 }, { leafId: GHOST }), { rows: [], buyableItemCount: 0, leaf: null });
    const good = DEMANDS[L11];
    const wrongLeaf = [{ ...good[0], leaf_category_id: L21 }];
    const dup = [good[0], { ...good[1], demand_id: good[0].demand_id }];
    const renamed = [good[0], { ...good[1], leaf_category_name: '改名' }];
    for (const bad of [null, [], {}, { buyable_item_count: 0 }, { demand_info_list: null, buyable_item_count: 0 }, { demand_info_list: {}, buyable_item_count: 0 },
        { demand_info_list: [], buyable_item_count: '0' }, { demand_info_list: [] }, { demand_info_list: [], buyable_item_count: -1 }, { demand_info_list: [], buyable_item_count: 1.5 },
        { demand_info_list: wrongLeaf, buyable_item_count: 0 }, { demand_info_list: dup, buyable_item_count: 0 }, { demand_info_list: renamed, buyable_item_count: 0 },
        { demand_info_list: [null], buyable_item_count: 0 }, { demand_info_list: [{ ...good[0], demand_id: '9001' }], buyable_item_count: 0 }, { demand_info_list: [{ ...good[0], demand_id: 0 }], buyable_item_count: 0 },
        { demand_info_list: [{ ...good[0], demand_title: '' }], buyable_item_count: 0 }, { demand_info_list: [{ ...good[0], leaf_category_name: undefined }], buyable_item_count: 0 },
        { demand_info_list: [{ ...good[0], is_risk_word: 'no' }], buyable_item_count: 0 }, { demand_info_list: [{ ...good[0], crowd_id: '-1' }], buyable_item_count: 0 },
        { demand_info_list: [{ ...good[0], crowd_scale: 5 }], buyable_item_count: 0 }]) {
        assert.throws(() => readDemandList(bad, { leafId: L11 }), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
    assert.throws(() => readDemandList({ demand_info_list: wrongLeaf, buyable_item_count: 0 }, { leafId: L11 }), (e) => /not to the asked/.test(e.message));
    assert.equal(readDemandList({ demand_info_list: [{ ...good[0], crowd_scale: null }], buyable_item_count: 0 }, { leafId: L11 }).rows[0].crowdScale, null, 'a null scale is none');
    assert.equal(readDemandList({ demand_info_list: [{ ...good[0], demand_id: 1 }], buyable_item_count: 0 }, { leafId: L11 }).rows[0].demandId, 1, 'demand 1 is a demand');
    assert.equal(readDemandList({ demand_info_list: [{ ...good[0], crowd_id: 0 }], buyable_item_count: 0 }, { leafId: L11 }).rows[0].crowdId, 0);
});

test('the detail: each list read when it is there; one that is not there is `absent` and null (not an empty list); null detail is NOT_FOUND; wrong types are a changed answer', () => {
    const d = readDemandDetail({ demand_detail: DETAIL[9001] }, { demand: 9001 });
    assert.deepEqual(d.detail.crowds, [
        { crowdId: 5001, name: '人群甲', tag: '标签甲|标签乙', crowStatus: 1, status: 'active', detailAvailable: true },
        { crowdId: 5002, name: '人群乙', tag: '标签丙', crowStatus: 0, status: 'inactive', detailAvailable: false },
    ]);
    assert.deepEqual(d.detail.sellingPoints, [{ name: '卖点甲', isRiskWord: false, riskDescription: null }, { name: '卖点乙', isRiskWord: true, riskDescription: '风险说明乙' }]);
    assert.deepEqual(d.detail.creativeInspirations, [{ name: '灵感甲', isRiskWord: false }, { name: '灵感乙', isRiskWord: false }]);
    assert.deepEqual(d.detail.deductiveDirections, [{ text: '演绎文字甲' }]);
    assert.deepEqual(d.detail.inspirationCrowds, [{ inspiration: '灵感甲', crowd: '人群甲', score: 99 }, { inspiration: '灵感乙', crowd: '人群乙', score: 80 }]);
    assert.deepEqual([d.detail.demandId, d.detail.scene, d.absent, d.extraFields, d.problems], [9001, '场景文字甲', [], [], []]);
    assert.deepEqual(CROWD_STATUS, { 0: 'inactive', 1: 'active' });
    assert.deepEqual(Object.keys(DETAIL_FIELDS).sort(), Object.keys(DETAIL[9001]).sort(), 'every field of the detail has its meaning from the page code');
    // a list that is not in the answer is absent — and null, not []
    const thin = readDemandDetail({ demand_detail: DETAIL[9002] }, { demand: 9002 });
    assert.deepEqual(thin.absent, ['creative_inspiration_list', 'deductive_direction_list', 'inspiration_crowd_list']);
    assert.deepEqual([thin.detail.creativeInspirations, thin.detail.deductiveDirections, thin.detail.inspirationCrowds, thin.detail.crowds], [null, null, null, []]);
    assert.deepEqual(readDemandDetail({ demand_detail: {} }, { demand: 1 }).absent, ['creative_inspiration_list', 'crowd_profile_list', 'deductive_direction_list', 'demand_scene', 'inspiration_crowd_list', 'related_selling_point_list']);
    // an empty text is a scene that is empty, not absent
    const odd = readDemandDetail({ demand_detail: DETAIL[9003] }, { demand: 9003 });
    assert.deepEqual([odd.detail.scene, odd.absent, odd.extraFields], ['', [], ['brand_new_field']]);
    assert.equal(readDemandDetail({ demand_detail: { ...DETAIL[9001], crowd_profile_list: [{ crowd_id: 1, crowd_name: 'x', crowd_tag: '', crow_status: 1 }] } }, { demand: 1 }).detail.crowds[0].tag, '', 'an empty tag is an empty tag');
    assert.equal(readDemandDetail({ demand_detail: { ...DETAIL[9001], crowd_profile_list: [{ crowd_id: 1, crowd_name: 'x', crowd_tag: null, crow_status: 1 }] } }, { demand: 1 }).detail.crowds[0].tag, null);
    assert.equal(odd.detail.crowds[0].status, 'unknown');
    assert.equal(odd.detail.crowds[0].detailAvailable, true, 'only 0 is "being built", as the page reads it');
    assert.match(odd.problems[0], /crowd 5003: crow_status 3/);
    assert.throws(() => readDemandDetail({ demand_detail: null }, { demand: 9001 }), (e) => notFound(e) && /demand 9001/.test(e.message));
    const base = DETAIL[9001];
    for (const bad of [null, [], {}, { demand_detail: 'x' }, { demand_detail: [] },
        { demand_detail: { ...base, crowd_profile_list: {} } }, { demand_detail: { ...base, crowd_profile_list: null } }, { demand_detail: { ...base, related_selling_point_list: 'x' } },
        { demand_detail: { ...base, demand_scene: 5 } }, { demand_detail: { ...base, demand_scene: null } },
        { demand_detail: { ...base, crowd_profile_list: [{ crowd_id: 1, crowd_name: 'x' }] } }, { demand_detail: { ...base, crowd_profile_list: [{ crowd_id: 1, crowd_name: '', crow_status: 1 }] } },
        { demand_detail: { ...base, crowd_profile_list: [{ crowd_id: '1', crowd_name: 'x', crow_status: 1 }] } }, { demand_detail: { ...base, crowd_profile_list: [{ crowd_id: 1, crowd_name: 'x', crow_status: 1, crowd_tag: 5 }] } },
        { demand_detail: { ...base, crowd_profile_list: [null] } },
        { demand_detail: { ...base, related_selling_point_list: [{ selling_point_name: 'x' }] } }, { demand_detail: { ...base, related_selling_point_list: [{ selling_point_name: '', is_risk_word: false }] } },
        { demand_detail: { ...base, creative_inspiration_list: [{ name: 'x' }] } }, { demand_detail: { ...base, creative_inspiration_list: [{ is_risk_word: false }] } },
        { demand_detail: { ...base, creative_inspiration_list: [null] } }, { demand_detail: { ...base, related_selling_point_list: [null] } }, { demand_detail: { ...base, inspiration_crowd_list: [null] } },
        { demand_detail: { ...base, deductive_direction_list: [{}] } }, { demand_detail: { ...base, deductive_direction_list: [null] } },
        { demand_detail: { ...base, inspiration_crowd_list: [{ inspiration_name: 'x', crowd_name: 'y' }] } }, { demand_detail: { ...base, inspiration_crowd_list: [{ inspiration_name: 'x', crowd_name: '', score: 1 }] } },
        { demand_detail: { ...base, inspiration_crowd_list: [{ inspiration_name: 'x', crowd_name: 'y', score: NaN }] } }]) {
        assert.throws(() => readDemandDetail(bad, { demand: 9001 }), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
});

test('the notes: the inner verdict decides (a failure is PLATFORM_ERROR with the platform\'s words); a note is its id, tag, counts and the LENGTH of title and text; the rest is withheld or --raw', () => {
    const rows = Array.from({ length: 3 }, (_, i) => note('exposure', i + 1));
    const r = readNotes({ result: { success: true }, note_list: rows, total_count: 612 });
    assert.deepEqual([r.total, r.rows.length, r.noMoreNotes], [612, 3, null]);
    assert.deepEqual(r.rows[0], { noteId: 'e00000000000000000000001', inspiration: '灵感甲', likeCount: 99, commentCount: 1, collectCount: 2, titleLength: 'TITLE-ZZZ-1'.length, contentLength: 'CONTENT-ZZZ-1-0123456789'.length, hasImage: true });
    assert.deepEqual(r.withheld, ['note_content', 'note_image_link', 'note_title', 'user_avatar_link', 'user_id', 'user_nick_name', 'xsec_token']);
    const shown = JSON.stringify(r.rows);
    for (const secret of ['TITLE-ZZZ', 'CONTENT-ZZZ', 'AUTHOR-ZZZ', 'TOKEN-ZZZ', 'img.example', 'u000000']) assert.equal(shown.includes(secret), false, `${secret} is not returned`);
    const raw = readNotes({ result: { success: true }, note_list: rows, total_count: 3 }, { raw: true });
    assert.equal(raw.rows[0].raw.note_title, 'TITLE-ZZZ-1');
    assert.equal(raw.rows[0].raw.xsec_token, 'TOKEN-ZZZ-1');
    assert.deepEqual(raw.withheld, []);
    assert.equal(readNotes({ result: { success: true }, note_list: [], total_count: 0, no_more_notes: true }).noMoreNotes, true);
    // a note with no title / text / image link: counted as such, not an error
    const bare = readNotes({ result: { success: true }, note_list: [{ note_id: 'n1', like_count: 0, comment_count: 0, collect_count: 0 }], total_count: 1 });
    assert.deepEqual(bare.rows[0], { noteId: 'n1', inspiration: null, likeCount: 0, commentCount: 0, collectCount: 0, titleLength: null, contentLength: null, hasImage: false });
    assert.deepEqual(bare.withheld, []);
    // the verdict is inside: success false has no list at all
    const refused = { result: { success: false, code: -802, message: '买点需求与叶子类目不匹配' } };
    assert.throws(() => readNotes(refused), (e) => platformError(e) && /code -802/.test(e.message) && /买点需求与叶子类目不匹配/.test(e.message) && e.platformStated === true);
    assert.throws(() => readNotes({ result: { success: false } }), (e) => platformError(e) && /code -/.test(e.message) && /no message/.test(e.message));
    assert.throws(() => readNotes(refused), (e) => e.responseReceived === true && e.platformStated === true, 'the platform did answer, and said it');
    const tagged = readNotes({ result: { success: true }, note_list: [{ note_id: 'n1', like_count: 1, comment_count: 1, collect_count: 1, inspiration: '' }], total_count: 1, no_more_notes: false });
    assert.deepEqual([tagged.rows[0].inspiration, tagged.noMoreNotes], ['', false], 'an empty tag and a false flag are what they are, not "none"');
    const good = { result: { success: true }, note_list: rows, total_count: 3 };
    for (const bad of [null, [], {}, { note_list: rows, total_count: 3 }, { ...good, result: null }, { ...good, result: { success: 'true' } }, { ...good, note_list: undefined }, { ...good, note_list: null }, { ...good, note_list: {} },
        { ...good, total_count: undefined }, { ...good, total_count: '3' }, { ...good, total_count: -1 }, { ...good, total_count: 1.5 }, { ...good, no_more_notes: 'yes' },
        { ...good, note_list: [{ ...rows[0], note_id: '' }] }, { ...good, note_list: [{ ...rows[0], like_count: '5' }] }, { ...good, note_list: [{ ...rows[0], comment_count: undefined }] },
        { ...good, note_list: [{ ...rows[0], collect_count: -1 }] }, { ...good, note_list: [{ ...rows[0], inspiration: 5 }] }, { ...good, note_list: [null] }]) {
        assert.throws(() => readNotes(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
});

test('the items: the shop\'s own list; prices are whole 分 with min <= max, total and buyable_item_count are one number; the image link only with --raw', () => {
    const rows = Array.from({ length: 2 }, (_, i) => itemRow(i + 1));
    const r = readItems({ total: 45, items: rows, buyable_item_count: 45 });
    assert.deepEqual([r.total, r.buyableItemCount, r.problems, r.withheld], [45, 45, [], ['item_image']]);
    assert.deepEqual(r.rows[0], { itemId: 'i00000000000000000000001', firstSkuId: 's00000000000000000000001', name: 'ITEM-NAME-1', minPrice: 1001, maxPrice: 2001, stock: 51, monthSales: 44 });
    assert.equal(JSON.stringify(r.rows).includes('img.example'), false);
    assert.equal(readItems({ total: 2, items: rows, buyable_item_count: 2 }, { raw: true }).rows[0].raw.item_image, '//img.example/item1');
    assert.deepEqual(readItems({ total: 2, items: rows, buyable_item_count: 2 }, { raw: true }).withheld, []);
    assert.match(readItems({ total: 45, items: rows, buyable_item_count: 44 }).problems[0], /total \(45\) is not buyable_item_count \(44\)/);
    assert.match(readItems({ total: 1, items: [{ ...rows[0], min_price: 3000 }], buyable_item_count: 1 }).problems[0], /min_price 3000 is above max_price 2001/);
    assert.deepEqual(readItems({ total: 1, items: [{ ...rows[0], min_price: 2000, max_price: 2000 }], buyable_item_count: 1 }).problems, [], 'a single price is min = max');
    assert.deepEqual(readItems({ total: 0, items: [], buyable_item_count: 0 }).rows, []);
    assert.equal(readItems({ total: 1, items: [{ ...rows[0], first_sku_id: undefined, item_name: undefined }], buyable_item_count: 1 }).rows[0].firstSkuId, null);
    for (const bad of [null, [], {}, { total: 1, buyable_item_count: 1 }, { total: 1, items: null, buyable_item_count: 1 }, { total: 1, items: {}, buyable_item_count: 1 }, { total: '1', items: [], buyable_item_count: 1 },
        { total: 1, items: [], buyable_item_count: undefined }, { total: -1, items: [], buyable_item_count: 0 }, { total: 1, items: [{ ...rows[0], item_id: '' }], buyable_item_count: 1 },
        { total: 2, items: [rows[0], rows[0]], buyable_item_count: 2 }, { total: 1, items: [{ ...rows[0], min_price: '1' }], buyable_item_count: 1 }, { total: 1, items: [{ ...rows[0], stock: undefined }], buyable_item_count: 1 },
        { total: 1, items: [{ ...rows[0], month_sales: -1 }], buyable_item_count: 1 }, { total: 1, items: [{ ...rows[0], max_price: 1.5 }], buyable_item_count: 1 }, { total: 1, items: [null], buyable_item_count: 1 }]) {
        assert.throws(() => readItems(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
});

// ════════ the commands ════════

test('all: gray first, then the leaf\'s demands, the first demand\'s detail and its notes — the page\'s requests, its forms, signed as sellerark; the leaf is held to the rows', async () => {
    const { out, h, r } = await runWith({ leaf: L11 }, {});
    assert.deepEqual(paths(h), [`GET ${PATHS.gray}`, `GET ${PATHS.demands}`, `GET ${PATHS.detail}`, `GET ${PATHS.notes}`]);
    assert.deepEqual(h.seen.map((x) => x.query), [
        { scenario: 'PRODUCT_DEMAND_INSIGHT' }, { leaf_category_id: L11 }, { demand_id: '9001' },
        { leaf_category_id: L11, demand: '9001', order_field_type: 'exposure', page_no: '1', page_size: '10' },
    ]);
    assert.equal(h.seen[3].search, `?leaf_category_id=${L11}&demand=9001&order_field_type=exposure&page_no=1&page_size=10`, 'the page\'s order of keys');
    for (const s of h.seen) {
        const c = decodeXsCommon(s.headers['x-s-common']);
        assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'sellerark', SIGN_PROFILES.sellerark.appVersion, 'lite'], s.pathname);
        assert.ok(s.headers['x-s'] && s.headers['x-t'] && s.headers.authorization, s.pathname);
        assert.equal(s.method, 'GET');
    }
    assert.deepEqual(r.gray, { scenario: 'PRODUCT_DEMAND_INSIGHT', inGray: true });
    assert.deepEqual(r.leaf, { id: L11, via: 'option', verified: 'rows-echo', name: '叶子甲' });
    assert.deepEqual([r.demands.total, r.demands.buyableItemCount, r.demands.complete], [3, 12, true]);
    assert.match(r.demands.completeness, /no paging and no total/);
    assert.match(r.demands.completeness, /cap of 10/);
    assert.ok(r.notes.some((n) => /每周刷新/.test(n)) && r.notes.some((n) => /isRiskWord marks/.test(n)));
    assert.deepEqual(r.demands.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked, e.rows_unverifiable]), [['leaf', 'verified', 3, 0]]);
    assert.deepEqual(r.selected, { demandId: 9001, title: '解决问题甲', by: 'first listed (the page selects the first demand when the list loads)' });
    assert.equal(r.detail.scene, '场景文字甲');
    assert.deepEqual(Object.keys(r.detail.fields), Object.keys(DETAIL_FIELDS));
    assert.deepEqual([r.referenceNotes.order, r.referenceNotes.orderLabel, r.referenceNotes.total, r.referenceNotes.read, r.referenceNotes.complete, r.referenceNotes.stop], ['exposure', '高曝光', 25, 10, false, 'page-cap']);
    assert.deepEqual(r.referenceNotes.rows[0], { noteId: 'e00000000000000000000001', inspiration: '灵感甲', likeCount: 99, commentCount: 1, collectCount: 2, titleLength: 11, contentLength: 24, hasImage: true });
    assert.deepEqual(r.problems, []);
    assert.equal(r.complete, false, 'one page of 25 notes is not the whole list');
    assert.ok(h.notes.some((n) => /\[INCOMPLETE\].*read 10 of 25/.test(n)));
    assert.match(r.units.crowdScale, /people/);
    assert.match(r.units.buyableItemCount, /on-shelf/);
    assert.match(r.units.noteCounts, /likes, comments and collects/);
    assert.equal('items' in r.units, false);
    assert.ok(r.notes.some((n) => /--view items/.test(n) && /12 on-shelf/.test(n)), 'the shop has items here: said');
    assert.equal(out.sensitive, false);
    const shown = JSON.stringify(out);
    for (const secret of ['TITLE-ZZZ', 'CONTENT-ZZZ', 'AUTHOR-ZZZ', 'TOKEN-ZZZ', 'img.example', 'u000000']) assert.equal(shown.includes(secret), false, secret);
});

test('all with every page read: complete, the sort and the demand are reported as what they are — unchecked on the rows', async () => {
    const { h, r } = await runWith({ leaf: L11, order: 'gmv', all: true }, {});
    assert.deepEqual(h.seen.filter((x) => x.pathname === PATHS.notes).map((x) => [x.query.order_field_type, x.query.page_no]), [['gmv', '1']], '7 notes fit the first page of 10');
    assert.deepEqual([r.referenceNotes.total, r.referenceNotes.read, r.referenceNotes.complete, r.complete, r.problems], [7, 7, true, true, []]);
    const [demand, order] = r.referenceNotes.filtersChecked;
    assert.deepEqual([demand.filter, demand.asked, demand.verdict, demand.rows_checked, demand.rows_unverifiable, demand.unverifiable[0].reason], ['demand', '9001', 'unverified', 0, 7, 'no_row_check']);
    assert.deepEqual([order.filter, order.asked, order.verdict, order.rows_checked, order.rows_unverifiable, order.unverifiable[0].reason], ['order', 'gmv', 'unverified', 0, 7, 'no_row_check']);
    assert.match(order.unverifiable[0].detail, /no exposure, click, gmv or interaction figure/);
    assert.match(order.rule, /高成交/);
});

test('not in the gray list: the page shows nothing else, so nothing else is sent', async () => {
    for (const opts of [{ leaf: L11 }, {}, { view: 'items', leaf: L11 }, { search: '叶子' }]) {
        const { h, r, out } = await runWith(opts, { gray: false });
        assert.deepEqual(paths(h), [`GET ${PATHS.gray}`], JSON.stringify(opts));
        assert.deepEqual([r.gray.inGray, r.available, r.complete, out.sensitive], [false, false, false, false]);
        assert.match(r.problems[0], /not in the gray list/);
        assert.equal('demands' in r || 'categories' in r || 'items' in r, false);
    }
});

test('categories: the first level without --parent, the level under --parent with the levels held to the parent; a leaf is empty (and says so), an unknown id is NOT_FOUND', async () => {
    const root = await runWith({}, {});
    assert.deepEqual(paths(root.h), [`GET ${PATHS.gray}`, `POST ${PATHS.tree}`]);
    assert.deepEqual(root.h.seen[1].body, { category_id: '' });
    assert.equal(root.h.seen[1].rawBody, '{"category_id":""}');
    assert.deepEqual(root.r.categories, { parentId: null, count: 2, children: [{ id: C1, name: '类目甲', level: 1, isLeaf: false }, { id: C2, name: '类目乙', level: 1, isLeaf: false }] });
    assert.deepEqual([root.r.view, root.r.problems, root.r.complete, root.out.sensitive], ['categories', [], true, false]);
    const sub = await runWith({ parent: C1 }, {});
    assert.deepEqual(sub.h.seen[1].body, { category_id: C1 });
    assert.deepEqual(sub.r.categories.children.map((c) => [c.id, c.level, c.isLeaf]), [[L11, 2, true], [M12, 2, false]]);
    assert.equal(sub.r.categories.parentId, C1);
    assert.equal('note' in sub.r.categories, false);
    const leaf = await runWith({ parent: L11 }, {});
    assert.deepEqual([leaf.r.categories.count, leaf.r.categories.children, /leaf answers an empty list/.test(leaf.r.categories.note)], [0, [], true]);
    await failsWith({ parent: GHOST }, {}, notFound);
    // a root list that is not level 1, or an answer without the list, is not accepted
    await failsWith({}, { root: TREE.children[C1] }, mismatch);
});

test('search: leaf categories with their paths; each row is held to the text; a row the platform matched some other way is listed as unchecked, not refused', async () => {
    const hit = await runWith({ search: '叶子' }, {});
    assert.deepEqual(paths(hit.h), [`GET ${PATHS.gray}`, `POST ${PATHS.search}`]);
    assert.deepEqual(hit.h.seen[1].body, { search_key: '叶子' });
    const c = hit.r.categories;
    assert.deepEqual([c.search, c.count], ['叶子', 3]);
    assert.deepEqual(c.matches.map((m) => [m.id, m.path, m.isLeaf]), [[L11, '类目甲 > 叶子甲', true], [L121, '类目甲 > 中类乙 > 叶子丙', true], [L21, '类目乙 > 叶子丁', true]]);
    assert.deepEqual(c.matches[1].chain, [{ id: C1, name: '类目甲', level: 1, isLeaf: false }, { id: M12, name: '中类乙', level: 2, isLeaf: false }, { id: L121, name: '叶子丙', level: 3, isLeaf: true }]);
    assert.deepEqual(c.filtersChecked.map((e) => [e.filter, e.asked, e.verdict, e.rows_checked, e.rows_unverifiable]), [['search', '叶子', 'verified', 3, 0]]);
    assert.equal(hit.r.complete, true);
    const none = await runWith({ search: '没有这个类目' }, {});
    assert.deepEqual([none.r.categories.count, none.r.categories.matches, none.r.categories.filtersChecked[0].verdict, none.r.categories.filtersChecked[0].unverifiable[0].reason], [0, [], 'unverified', 'no_rows']);
    const odd = await runWith({ search: '没有这个类目' }, { searchMatchesAnything: true });
    assert.deepEqual([odd.r.categories.count, odd.r.categories.filtersChecked[0].verdict, odd.r.categories.filtersChecked[0].rows_checked, odd.r.categories.filtersChecked[0].rows_unverifiable], [3, 'unverified', 0, 3]);
    assert.equal(odd.r.categories.filtersChecked[0].unverifiable[0].reason, 'no_row_check');
});

test('--category-path: each id is looked up under the one before it; the last must be a leaf; an id that is not there is NOT_FOUND before anything else is asked', async () => {
    const { h, r } = await runWith({ 'category-path': `${C1},${L11}`, view: 'demands' }, {});
    assert.deepEqual(paths(h), [`GET ${PATHS.gray}`, `POST ${PATHS.tree}`, `POST ${PATHS.tree}`, `GET ${PATHS.demands}`]);
    assert.deepEqual(h.seen.filter((x) => x.pathname === PATHS.tree).map((x) => x.body), [{ category_id: '' }, { category_id: C1 }]);
    assert.deepEqual(r.leaf, { id: L11, name: '叶子甲', via: 'category-path', verified: 'tree', path: [{ id: C1, name: '类目甲', level: 1, isLeaf: false }, { id: L11, name: '叶子甲', level: 2, isLeaf: true }] });
    const deep = await runWith({ 'category-path': `${C1},${M12},${L121}`, view: 'demands' }, {});
    assert.equal(deep.r.leaf.verified, 'tree');
    assert.deepEqual(deep.r.demands.rows, [], 'a verified leaf with no demands: an empty list that is known to be one');
    assert.equal(deep.r.leaf.name, '叶子丙');
    assert.equal(deep.r.notes.some((n) => /use --category-path to verify/.test(n)), false, 'no "verify the id" advice when it was verified');
    const missing = await failsWith({ 'category-path': `${C1},${L21}`, view: 'demands' }, {}, (e) => notFound(e) && e.message.includes(L21) && e.message.includes(C1));
    assert.deepEqual(paths(missing), [`GET ${PATHS.gray}`, `POST ${PATHS.tree}`, `POST ${PATHS.tree}`], 'nothing about demands was asked');
    const first = await failsWith({ 'category-path': `${cid(777)},${L11}`, view: 'demands' }, {}, (e) => notFound(e) && /the root/.test(e.message) && !/a leaf/.test(e.message));
    assert.equal(first.seen.length, 2);
    await failsWith({ 'category-path': `${C1},${L11},${cid(778)}`, view: 'demands' }, {}, (e) => notFound(e) && /\(a leaf: nothing is under it\)/.test(e.message) && e.message.includes(L11));
    const notLeaf = await failsWith({ 'category-path': `${C1},${M12}`, view: 'demands' }, {}, (e) => usage(e) && /is not a leaf/.test(e.message) && e.message.includes(M12));
    assert.equal(notLeaf.seen.filter((x) => x.pathname === PATHS.demands).length, 0);
});

test('--leaf: an empty demand list proves nothing about the id (said so); rows of another category mean the answer is not for this id', async () => {
    const empty = await runWith({ leaf: L121, view: 'demands' }, {});
    assert.deepEqual([empty.r.leaf.verified, empty.r.demands.total, empty.r.demands.filtersChecked[0].verdict, empty.r.demands.filtersChecked[0].unverifiable[0].reason], ['unverified', 0, 'unverified', 'no_rows']);
    assert.ok(empty.r.notes.some((n) => /use --category-path to verify the id/.test(n)));
    const ghost = await runWith({ leaf: GHOST, view: 'demands' }, {});
    assert.deepEqual([ghost.r.demands.total, ghost.r.leaf.verified, ghost.r.complete], [0, 'unverified', true], 'an unknown id looks like a leaf without demands — which is exactly why it is said to be unverified');
    const nonLeaf = await runWith({ leaf: C1, view: 'demands' }, {});
    assert.equal(nonLeaf.r.leaf.verified, 'unverified');
    await failsWith({ leaf: L11, view: 'demands' }, { demandsOfAnotherLeaf: true }, (e) => mismatch(e) && /not to the asked/.test(e.message));
    const ok1 = await runWith({ leaf: L21, view: 'demands' }, {});
    assert.deepEqual([ok1.r.leaf, ok1.r.demands.rows[0].crowdScale, ok1.r.demands.buyableItemCount], [{ id: L21, via: 'option', verified: 'rows-echo', name: '叶子丁' }, { text: '1.5亿', people: 150000000 }, 0]);
    assert.equal(ok1.r.notes.some((n) => /--view items/.test(n)), false, 'no items here: no advice to list them');
    const oneItem = await runWith({ leaf: L21, view: 'demands' }, { buyable: { [L21]: 1 } });
    assert.ok(oneItem.r.notes.some((n) => /the shop has 1 on-shelf item\(s\)/.test(n) && /--view items/.test(n)), 'one item is an item');
});

test('--demand: it must be one of the leaf\'s listed demands (checked before the detail and the notes are asked); the default is the first listed; an empty list has none', async () => {
    const second = await runWith({ leaf: L11, demand: '9002', view: 'detail' }, {});
    assert.deepEqual(paths(second.h), [`GET ${PATHS.gray}`, `GET ${PATHS.demands}`, `GET ${PATHS.detail}`]);
    assert.deepEqual([second.h.seen[2].query, second.r.selected, second.r.detail.scene], [{ demand_id: '9002' }, { demandId: 9002, title: '解决问题乙', by: 'option' }, '场景文字乙']);
    const stranger = await failsWith({ leaf: L11, demand: '9101', view: 'all' }, {}, (e) => notFound(e) && /not one of the 3 demand/.test(e.message));
    assert.deepEqual(paths(stranger), [`GET ${PATHS.gray}`, `GET ${PATHS.demands}`], 'the platform\'s own refusals (-802, 999) are not even provoked');
    const none = await runWith({ leaf: L121, view: 'all' }, {});
    assert.deepEqual(paths(none.h), [`GET ${PATHS.gray}`, `GET ${PATHS.demands}`]);
    assert.equal(none.r.selected, null);
    assert.ok(none.r.notes.some((n) => /no demand is listed/.test(n)));
    assert.equal('detail' in none.r || 'referenceNotes' in none.r, false);
    const single = await runWith({ leaf: L21 }, {});
    assert.deepEqual([single.r.selected.demandId, single.r.detail.demandId, paths(single.h).length, single.r.referenceNotes.total], [9101, 9101, 4, 25], 'a list of one: that one');
    const only = await runWith({ leaf: L11, view: 'demands' }, {});
    assert.deepEqual(paths(only.h), [`GET ${PATHS.gray}`, `GET ${PATHS.demands}`]);
    assert.equal('selected' in only.r, false);
    assert.deepEqual(Object.keys(only.r.units), ['crowdScale', 'buyableItemCount'], 'only the units of what was read');
});

test('detail: absent lists are listed as absent; an unknown crowd status and an unknown field are problems; a refusal for an unknown demand is the platform\'s, an explicit null is NOT_FOUND', async () => {
    const thin = await runWith({ leaf: L11, demand: '9002', view: 'detail' }, {});
    assert.deepEqual(thin.r.detail.absent, ['creative_inspiration_list', 'deductive_direction_list', 'inspiration_crowd_list']);
    assert.equal(thin.r.detail.creativeInspirations, null);
    assert.deepEqual([thin.r.problems, thin.r.complete], [[], true]);
    const odd = await runWith({ leaf: L11, demand: '9003', view: 'detail' }, {});
    assert.deepEqual(odd.r.detail.extraFields, ['brand_new_field']);
    assert.equal(odd.r.problems.length, 2);
    assert.ok(odd.r.problems.some((p) => /crow_status 3/.test(p)) && odd.r.problems.some((p) => /brand_new_field/.test(p)));
    assert.equal(odd.r.complete, false);
    await failsWith({ leaf: L11, demand: '9001', view: 'detail' }, { details: {} }, (e) => platformError(e) && /code 999/.test(e.message), 'an unknown demand: the platform\'s refusal');
    await failsWith({ leaf: L11, demand: '9001', view: 'detail' }, { detailNull: true }, notFound);
});

test('notes: pages of the page size asked, the platform\'s total, every row once; --order is sent as given; each order is its own candidate set', async () => {
    const p = await runWith({ leaf: L11, view: 'notes', 'page-size': '10', all: true }, {});
    assert.deepEqual(p.h.seen.filter((x) => x.pathname === PATHS.notes).map((x) => [x.query.page_no, x.query.page_size]), [['1', '10'], ['2', '10'], ['3', '10']]);
    assert.deepEqual([p.r.referenceNotes.total, p.r.referenceNotes.read, p.r.referenceNotes.pages, p.r.referenceNotes.complete, p.r.referenceNotes.stop, p.r.complete], [25, 25, 3, true, 'total-reached', true]);
    assert.equal(new Set(p.r.referenceNotes.rows.map((x) => x.noteId)).size, 25);
    assert.deepEqual(p.h.seen.map((x) => x.pathname).slice(0, 3), [PATHS.gray, PATHS.demands, PATHS.notes], 'the notes view needs no detail');
    const big = await runWith({ leaf: L11, view: 'notes', 'page-size': '100', order: 'click' }, {});
    assert.deepEqual([big.h.seen[2].query.page_size, big.h.seen[2].query.order_field_type, big.r.referenceNotes.total, big.r.referenceNotes.complete], ['100', 'click', 18, true]);
    const totals = [];
    for (const o of Object.keys(ORDERS)) totals.push((await runWith({ leaf: L11, view: 'notes', order: o, 'page-size': '100' }, {})).r.referenceNotes.total);
    assert.deepEqual(totals, [25, 18, 7, 12]);
    const two = await runWith({ leaf: L11, view: 'notes', 'page-size': '10', pages: '2' }, {});
    assert.deepEqual([two.r.referenceNotes.read, two.r.referenceNotes.pages, two.r.referenceNotes.complete], [20, 2, false]);
    const none = await runWith({ leaf: L11, view: 'notes' }, { notes: { exposure: 0 } });
    assert.deepEqual([none.r.referenceNotes.total, none.r.referenceNotes.read, none.r.referenceNotes.rows, none.r.referenceNotes.complete], [0, 0, [], true]);
    assert.equal(none.r.referenceNotes.filtersChecked[0].unverifiable[0].reason, 'no_rows');
    const more = await runWith({ leaf: L11, view: 'notes' }, { noMore: true });
    assert.deepEqual(more.r.referenceNotes.noMoreNotesOnPages, [1]);
});

test('notes: a second page that opens like the first is refused; a total that changes while it is read is a problem; an inner refusal is PLATFORM_ERROR with its words', async () => {
    await failsWith({ leaf: L11, view: 'notes', 'page-size': '10', pages: '2' }, { repeatAcrossPages: true }, (e) => mismatch(e) && /same first row as page 1/.test(e.message));
    const moving = await runWith({ leaf: L11, view: 'notes', 'page-size': '10', all: true }, { totalOnLaterPages: 24 });
    assert.equal(moving.r.referenceNotes.complete, false);
    assert.equal(moving.r.complete, false);
    assert.ok(moving.r.problems.some((p) => /reported total changed from 25 to 24/.test(p)), moving.r.problems.join('\n'));
    // the platform's own refusals travel through the inner verdict
    await failsWith({ leaf: L11, view: 'notes' }, { noteFail: { success: false, code: 999, message: 'fromIndex(30) > toIndex(25)' } }, (e) => platformError(e) && /fromIndex\(30\)/.test(e.message) && /code 999/.test(e.message));
    await failsWith({ leaf: L11, view: 'notes' }, { noteFail: { success: false, code: -802, message: '买点需求与叶子类目不匹配' } }, (e) => platformError(e) && /买点需求与叶子类目不匹配/.test(e.message) && /code -802/.test(e.message));
    await failsWith({ leaf: L11, view: 'notes' }, { noteFail: { code: 1 } }, mismatch);       // no success flag at all: not a verdict
});

test('--raw: the notes as the platform sends them (title, text, image link, author, token) and the result is sensitive; nothing sensitive without it', async () => {
    const raw = await runWith({ leaf: L11, view: 'notes', raw: true }, {});
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.referenceNotes.rows[0].raw.note_title, 'TITLE-ZZZ-1');
    assert.equal('withheld' in raw.r.referenceNotes, false);
    assert.ok(raw.h.notes.some((n) => /\[RAW\].*other people's notes/.test(n)));
    const plain = await runWith({ leaf: L11, view: 'notes' }, {});
    assert.equal(plain.out.sensitive, false);
    assert.deepEqual(plain.r.referenceNotes.withheld, ['note_content', 'note_image_link', 'note_title', 'user_avatar_link', 'user_id', 'user_nick_name', 'xsec_token']);
    assert.equal(plain.h.notes.some((n) => /\[RAW\]/.test(n)), false);
    const empty = await runWith({ leaf: L11, view: 'notes', raw: true }, { notes: { exposure: 0 } });
    assert.equal(empty.out.sensitive, false, 'raw was asked but nothing was returned');
    assert.equal(empty.h.notes.some((n) => /\[RAW\]/.test(n)), false);
    const one = await runWith({ leaf: L11, view: 'notes', raw: true }, { notes: { exposure: 1 } });
    assert.deepEqual([one.out.sensitive, one.r.referenceNotes.rows.length], [true, 1], 'one note is enough');
    const noRaw = await runWith({ leaf: L11, view: 'notes' }, { notes: { exposure: 1 } });
    assert.equal(noRaw.out.sensitive, false);
});

test('items: the shop\'s own on-shelf items of a leaf, as the drawer asks them; names and prices, no image link; the leaf cannot be held to the rows and says so', async () => {
    const { out, h, r } = await runWith({ view: 'items', leaf: L11, 'page-size': '20' }, {});
    assert.deepEqual(paths(h), [`GET ${PATHS.gray}`, `POST ${PATHS.items}`]);
    assert.deepEqual(h.seen[1].body, { leaf_category_id: L11, page_no: 1, page_size: 20 });
    assert.equal(h.seen[1].rawBody, `{"leaf_category_id":"${L11}","page_no":1,"page_size":20}`);
    assert.deepEqual([r.items.total, r.items.buyableItemCount, r.items.read, r.items.complete, r.items.stop, r.items.withheld], [45, 45, 20, false, 'page-cap', ['item_image']]);
    assert.equal(r.notes.some((n) => /每周刷新|isRiskWord/.test(n)), false, 'nothing about demands where no demand was read');
    assert.deepEqual(r.items.rows[0], { itemId: 'i00000000000000000000001', firstSkuId: 's00000000000000000000001', name: 'ITEM-NAME-1', minPrice: 1001, maxPrice: 2001, stock: 51, monthSales: 44 });
    assert.deepEqual(r.items.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_unverifiable]), [['leaf', 'unverified', 20]]);
    assert.deepEqual(r.leaf, { id: L11, via: 'option', verified: 'unverified' });
    assert.match(r.units.items, /分/);
    assert.deepEqual(Object.keys(r.units), ['buyableItemCount', 'items']);
    assert.equal(r.complete, false);
    assert.equal(JSON.stringify(out).includes('img.example'), false);
    const all = await runWith({ view: 'items', leaf: L11, 'page-size': '20', all: true }, {});
    assert.deepEqual(all.h.seen.filter((x) => x.pathname === PATHS.items).map((x) => x.body.page_no), [1, 2, 3]);
    assert.deepEqual([all.r.items.read, all.r.items.complete, all.r.complete, all.r.problems], [45, true, true, []]);
    assert.equal(r.items.rows.length > 0 && h.notes.some((n) => /\[RAW\]/.test(n)), false, 'no raw warning without --raw');
    const rawNone = await runWith({ view: 'items', leaf: L11, raw: true }, { items: [] });
    assert.deepEqual([rawNone.out.sensitive, rawNone.h.notes.some((n) => /\[RAW\]/.test(n))], [false, false], 'raw asked, nothing returned: not sensitive, no warning');
    const rawOne = await runWith({ view: 'items', leaf: L11, raw: true }, { items: [itemRow(1)] });
    assert.deepEqual([rawOne.out.sensitive, rawOne.r.items.read], [true, 1], 'one row is enough');
    const mismatched = await runWith({ view: 'items', leaf: L11, 'page-size': '20' }, { itemsBuyable: 44 });
    assert.equal(mismatched.r.complete, false);
    assert.match(mismatched.r.problems[0], /total \(45\) is not buyable_item_count \(44\)/);
    const raw = await runWith({ view: 'items', leaf: L11, raw: true }, {});
    assert.deepEqual([raw.out.sensitive, raw.r.items.rows[0].raw.item_image, 'withheld' in raw.r.items], [true, '//img.example/item1', false]);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
    const through = await runWith({ view: 'items', 'category-path': `${C2},${L21}` }, { items: [] });
    assert.deepEqual([through.r.leaf.verified, through.r.items.total, through.r.items.rows], ['tree', 0, []]);
    assert.equal(through.r.items.filtersChecked[0].unverifiable[0].reason, 'no_rows');
});

test('usage is checked before anything is sent: views, options that belong to another view, ids that cannot be ids, an order the platform would answer with an empty list', async () => {
    const bad = [
        { view: 'x' }, { view: '' }, { view: '', leaf: L11 }, { view: 'x', leaf: L11 }, { view: 'x', parent: C1 }, { view: 'x', 'category-path': `${C1},${L11}` }, { view: 'demands' }, { view: 'notes' }, { view: 'items' }, { view: 'all' }, { view: 'detail', parent: C1 },
        { leaf: L11, 'category-path': `${C1},${L11}` }, { leaf: 'abc' }, { leaf: L11.toUpperCase() }, { 'category-path': 'a,b' }, { 'category-path': `${C1},${C1}` },
        { parent: 'abc' }, { parent: C1, search: 'x' }, { search: '   ' }, { leaf: L11, view: 'categories' }, { 'category-path': `${C1},${L11}`, view: 'categories' },
        { demand: '9001' }, { order: 'click' }, { view: 'categories', demand: '9001' }, { view: 'categories', order: 'click' }, { raw: true }, { 'page-size': '10' }, { all: true }, { pages: '2' },
        { leaf: L11, demand: 'abc' }, { leaf: L11, demand: '0' }, { leaf: L11, order: 'foo' }, { leaf: L11, order: 'Exposure' },
        { leaf: L11, view: 'demands', demand: '9001' }, { leaf: L11, view: 'demands', order: 'click' }, { leaf: L11, view: 'demands', raw: true }, { leaf: L11, view: 'demands', 'page-size': '10' },
        { leaf: L11, view: 'detail', order: 'click' }, { leaf: L11, view: 'detail', 'page-size': '10' }, { leaf: L11, view: 'detail', raw: true },
        { leaf: L11, view: 'items', demand: '9001' }, { leaf: L11, view: 'items', order: 'click' },
        { leaf: L11, view: 'notes', 'page-size': '101' }, { leaf: L11, view: 'notes', 'page-size': '0' }, { leaf: L11, view: 'items', 'page-size': '21' }, { leaf: L11, view: 'notes', all: true, pages: '2' },
        { leaf: L11, search: 'x' },
    ];
    for (const opts of bad) assert.equal((await failsWith(opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    // the reason is the right one, not just "some usage error"
    for (const [opts, why] of [[{ view: 'x', leaf: L11 }, /--view must be one of/], [{ view: '', leaf: L11 }, /--view must be one of/], [{ view: 'notes' }, /needs a leaf category/], [{ view: 'demands', demand: '1', leaf: L11 }, /--demand picks a demand/],
        [{ view: 'categories', leaf: L11 }, /pick a leaf category/], [{ view: 'categories', 'page-size': '5' }, /--page-size pages notes or items/], [{ leaf: L11, view: 'demands', 'all': true }, /--all pages notes or items/],
        [{ leaf: L11, search: 'x' }, /--search browses the category tree/], [{ leaf: L11, view: 'detail', order: 'click' }, /--order sorts the notes/], [{ leaf: L11, view: 'detail', raw: true }, /--raw is for notes and items/],
        [{ view: 'categories', raw: true }, /--raw is for notes and items/], [{ leaf: L11, 'category-path': C1 }, /--leaf or --category-path, not both/], [{ parent: C1, search: 'x' }, /--parent or --search, not both/],
        [{ search: '  ' }, /--search needs a text/], [{ view: 'categories', order: 'click' }, /--order belongs to a demand view/], [{ view: 'categories', demand: '5' }, /--demand belongs to a demand view/]]) {
        await failsWith(opts, {}, (e) => usage(e) && why.test(e.message));
    }
    // the limits themselves are allowed
    assert.equal((await runWith({ leaf: L11, view: 'notes', 'page-size': '100' }, {})).h.seen.at(-1).query.page_size, '100');
    assert.equal((await runWith({ leaf: L11, view: 'items', 'page-size': '20' }, {})).h.seen.at(-1).body.page_size, 20);
    assert.equal(insightCmd.parsePlan({ leaf: L11 }).view, 'all');
    assert.equal(insightCmd.parsePlan({}).view, 'categories');
    assert.equal(insightCmd.parsePlan({ 'category-path': `${C1},${L11}` }).view, 'all');
    assert.equal(insightCmd.parsePlan({ leaf: L11 }).order, 'exposure');
});

test('everything demand-insight sends is a registered read (GET, or the three registered POSTs); the paths are signed as sellerark; nothing creates, generates or tracks', async () => {
    const seen = [];
    for (const opts of [{ leaf: L11 }, { leaf: L11, view: 'items' }, { search: '叶子' }, { parent: C1 }, {}, { 'category-path': `${C1},${L11}`, view: 'demands' }]) seen.push(...(await runWith(opts, {})).h.seen);
    for (const s of seen) assert.ok(isReadRequest(s.method, s.pathname, s.rawBody), `${s.method} ${s.pathname}`);
    assert.deepEqual([...new Set(seen.map((s) => `${s.method} ${s.pathname}`))].sort(), [
        `GET ${PATHS.demands}`, `GET ${PATHS.detail}`, `GET ${PATHS.gray}`, `GET ${PATHS.notes}`, `POST ${PATHS.items}`, `POST ${PATHS.search}`, `POST ${PATHS.tree}`,
    ].sort());
    // all seven are listed in the path table before the home page's /edith/api/seller/ prefix default (which would sign them as XYS); the command also names the app itself
    for (const p of [PATHS.gray, PATHS.tree, PATHS.demands, PATHS.detail, PATHS.notes, PATHS.search, PATHS.items]) assert.equal(profileForPath(p).appId, 'sellerark', p);
    for (const s of seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, 'sellerark', s.pathname);
    // the platform's other calls of this page's family are not reads of this command: a POST to them is refused
    for (const p of ['get_crowdinfo_list_by_inspiration', 'get_crowd_feature_by_crowd_id', 'sellerpoint/aigc', 'agreement/operate']) {
        assert.equal(isReadRequest('POST', `/edith/api/seller/${p}`), false, p);
    }
    for (const p of ['/api/edith/note/publish', '/api/edith/note/sellerpoint/aigc', '/api/edith/note/preaudit', '/api/edith/note/demand_goods_list']) assert.equal(isReadRequest('POST', p), false, p);
});

test('through the CLI: a bad option exits 2 without touching the browser; the command is listed and has its help', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['demand-insight', '--leaf', 'abc'], ['demand-insight', '--view', 'notes'], ['demand-insight', '--leaf', L11, '--order', 'foo'], ['demand-insight', '--parent', C1, '--search', 'x'],
            ['demand-insight', '--leaf', L11, '--category-path', `${C1},${L11}`]]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n {2}demand-insight /);
        const help = await cli(['demand-insight', '--help'], {});
        assert.equal(help.code, 0);
        assert.match(help.stdout, /--category-path/);
        assert.match(help.stdout, /exposure \| click \| gmv \| interaction/);
        assert.match(help.stdout, /--raw/);
    } finally { await chrome.close(); }
});
