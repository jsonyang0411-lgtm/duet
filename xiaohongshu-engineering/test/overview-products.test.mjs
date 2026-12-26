// `overview-products`: the 商品管理 list rows joined with the 数据中心 商品排行 rows of a window. Asserted: the pure join (what a missing row means, what is summed and what is not, the
// check against the 商品总览), the sort and the filters, and the command end to end against a simulated platform — every request it makes is one of the two existing reads, nothing the list
// carries beyond the table's fields leaves the command, and an incomplete read says so. The fixtures are fictitious.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDITIVE, LIST_SORTS, attachAds, buildTable, filterRows, funnelOf, itemFacts, parseSort, salesColumns, sortRows } from '../src/ark/overview-products.mjs';
import * as cmd from '../src/commands/overview-products.mjs';
import { blockOf } from '../src/commands/overview-products.mjs';
import { gateway, harness } from './support/datacenter-platform.mjs';

// ════════ the pure part ════════

const COLUMNS = [
    { key: 'dtm', role: 'dimension', kind: 'text' },
    { key: 'nitemId', name: '商品ID', role: 'metric', kind: 'text' },
    { key: 'payGmv', name: '支付金额', role: 'metric', kind: 'money', unit: 'yuan', source: 'page code' },
    { key: 'payGmv__ratio', role: 'metric', kind: 'ratio', unit: 'fraction' },
    { key: 'payGoodsCnt', name: '支付件数', role: 'metric', kind: 'number', unitHint: { kind: 'count', inferred: true } },
    { key: 'payPkgNum', name: '支付订单数', role: 'metric', kind: 'number' },
    { key: 'goodsPv', name: '商品浏览量', role: 'metric', kind: 'number' },
    { key: 'upr', name: '支付转化率', role: 'metric', kind: 'ratio', unit: 'fraction', source: 'page code' },
    { key: 'isChannel', name: '是否渠道', role: 'metric', kind: 'number' },
];

test('salesColumns: the figure columns only — no dimension, text, comparison twin or flag — each with its name, unit and whether it adds up', () => {
    const cols = salesColumns(COLUMNS);
    assert.deepEqual(cols.map((c) => c.key), ['payGmv', 'payGoodsCnt', 'payPkgNum', 'goodsPv', 'upr']);
    assert.deepEqual(cols.map((c) => c.additive), [true, true, false, true, false]);
    assert.deepEqual([cols[0].unit, cols[0].unitSource, cols[0].name], ['yuan', 'page code', '支付金额']);
    assert.equal(cols[1].unit, null, 'a column the platform gives no unit has none; the hint stays a hint');
    assert.equal(cols[1].unitHint.inferred, true);
    assert.deepEqual(salesColumns(undefined), []);
});

test('ADDITIVE names only columns that add up over items; the order and buyer counts are not among them', () => {
    for (const k of ['payPkgNum', 'payUserNum', 'uv', 'cartUserNum', 'refundPkgNum', 'wishlistUserNum']) assert.equal(ADDITIVE.includes(k), false, k);
    for (const k of ['payGmv', 'payNetAmt', 'payGoodsCnt', 'goodsPv']) assert.equal(ADDITIVE.includes(k), true, k);
});

const ROW = {
    item_id: 'i1', item_name: 'Hat', article_no: 'A-1', category_id: 'leaf', categories: [{ level: 2, name: 'Hats', id: 'leaf' }, { level: 1, name: 'Accessories', id: 'root' }],
    min_price: 9900, max_price: 12900, total_stock: 12, sku_count: 3, on_shelf_sku_count: 3, off_shelf_sku_count: 0, on_sale_sku_count: 2, sold_out_sku_count: 1,
    buyable: true, item_audit_status: 2, item_freeze: false, deleted: false, is_channel: false,
    sale_qty_info: { sale_qty30: 4, acc_sale_qty: 9, sale_qty_update_time: 1791590400000 }, create_time: 1791000000000, on_shelf_time: 1791100000000, update_time: 1791200000000,
    product_note_num: 2, product_note_ids: ['n1', 'n2'], order_note_num: 1,
};

test('itemFacts: the category path from the levels, prices in 分, the list\'s 销量 and times with the Beijing time, and what a 全域推广 needs of the item', () => {
    const f = itemFacts(ROW);
    assert.deepEqual(f.category, { id: 'leaf', path: 'Accessories > Hats' });
    assert.deepEqual(f.price, { minFen: 9900, maxFen: 12900 });
    assert.deepEqual(f.listSales, { qty30: 4, qtyTotal: 9, updatedAt: { epochMs: 1791590400000, beijing: '2026-10-10 08:00:00' } });
    assert.deepEqual(f.notes, { count: 2, ids: ['n1', 'n2'], orderNoteCount: 1 });
    assert.deepEqual(f.adPrerequisites, { hasNotes: true, buyable: true, notFrozen: true, allMet: true });
    assert.equal(f.times.created.beijing, '2026-10-03 12:00:00');
});

test('itemFacts: a field the row does not state is null, not a default — and a count that is missing leaves the prerequisite unknown, not unmet', () => {
    const f = itemFacts({ item_id: 'i2' });
    assert.equal(f.name, null);
    assert.deepEqual(f.price, { minFen: null, maxFen: null });
    assert.deepEqual(f.notes, { count: null, ids: null, orderNoteCount: null });
    assert.deepEqual(f.listSales, { qty30: null, qtyTotal: null, updatedAt: null });
    assert.deepEqual(f.adPrerequisites, { hasNotes: null, buyable: null, notFrozen: null, allMet: null });
    assert.equal(itemFacts({ ...ROW, product_note_num: 0 }).adPrerequisites.allMet, false);
    assert.equal(itemFacts({ ...ROW, item_freeze: true }).adPrerequisites.allMet, false);
    assert.equal(itemFacts({ ...ROW, product_note_num: '2' }).notes.count, null, 'a text number is not a count');
});

test('itemFacts: a row that cannot be named is a changed answer', () => {
    for (const bad of [null, {}, { item_id: '' }, { item_id: 5 }]) assert.throws(() => itemFacts(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
});

const rankRow = (id, v) => ({ nitemId: id, nitemName: `name-${id}`, payGmv: v.payGmv ?? null, payGoodsCnt: v.payGoodsCnt ?? null, payPkgNum: v.payPkgNum ?? null, goodsPv: v.goodsPv ?? null, upr: v.upr ?? null });
const list = (...ids) => ids.map((id) => ({ ...ROW, item_id: id }));
const OVERVIEW = { payGmv: 130, payGoodsCnt: 7, goodsPv: 70, payPkgNum: 4 };

test('buildTable: an item the ranking has no row for has sales null (no figure), a ranking row the list does not have is reported with its figures and not dropped', () => {
    const t = buildTable({
        items: list('a', 'b', 'c'),
        rankingRows: [rankRow('a', { payGmv: 100, payGoodsCnt: 4, goodsPv: 40, payPkgNum: 3 }), rankRow('x', { payGmv: 30, payGoodsCnt: 3, goodsPv: 30, payPkgNum: 1 })],
        columns: COLUMNS, overview: OVERVIEW, rankingComplete: true,
    });
    assert.deepEqual(t.rows.map((r) => [r.itemId, r.hasRankingRow, r.sales === null ? null : r.sales.payGmv]), [['a', true, 100], ['b', false, null], ['c', false, null]]);
    assert.deepEqual([t.join.listRows, t.join.rankingRows, t.join.matched, t.join.listItemsWithoutRankingRow], [3, 2, 1, 2]);
    assert.deepEqual(t.join.rankingRowsNotInTheList, [{ itemId: 'x', payGmv: 30, payGoodsCnt: 3 }]);
    assert.equal(t.totals.sales.ofListedItems.payGmv.sum, 100);
    assert.equal(t.totals.sales.ofItemsNotInTheList.payGmv.sum, 30);
    assert.equal(t.totals.sales.ofWholeRanking.payGmv.sum, 130);
    assert.equal(t.totals.sold, 1);
    assert.deepEqual(t.problems, []);
});

test('buildTable: only the additive columns are summed, and each is held to the 商品总览 of the window', () => {
    const t = buildTable({
        items: list('a', 'b'),
        rankingRows: [rankRow('a', { payGmv: 100, payGoodsCnt: 4, goodsPv: 40, payPkgNum: 3 }), rankRow('b', { payGmv: 30, payGoodsCnt: 3, goodsPv: 30, payPkgNum: 2 })],
        columns: COLUMNS, overview: OVERVIEW, rankingComplete: true,
    });
    assert.deepEqual(Object.keys(t.totals.sales.ofWholeRanking).sort(), ['goodsPv', 'payGmv', 'payGoodsCnt']);
    assert.equal(t.totals.sales.ofWholeRanking.payPkgNum, undefined, 'orders of two items are two rows and one order in the overview: not summed');
    assert.equal(t.checks.overview.comparable, true);
    assert.deepEqual([t.checks.overview.agree, t.checks.overview.disagree, t.checks.overview.notCompared], [3, [], []]);
    assert.deepEqual(t.checks.overview.columns.find((c) => c.column === 'payGmv'), { column: 'payGmv', name: '支付金额', unit: 'yuan', rankingSum: 130, overview: 130, agree: true });
});

test('buildTable: a ranking that does not add up to the 商品总览 is a problem naming the column; money is compared to the fen', () => {
    const t = buildTable({
        items: list('a'), rankingRows: [rankRow('a', { payGmv: 0.1 + 0.2, payGoodsCnt: 7, goodsPv: 71 })], columns: COLUMNS, overview: { payGmv: 0.3, payGoodsCnt: 7, goodsPv: 70 }, rankingComplete: true,
    });
    assert.deepEqual(t.checks.overview.disagree, ['goodsPv']);
    assert.equal(t.checks.overview.columns.find((c) => c.column === 'payGmv').agree, true, '0.1 + 0.2 is 0.3 to the fen');
    assert.ok(t.problems.some((p) => /goodsPv adds up to a figure that is not the 商品总览/.test(p)));
});

test('buildTable: a ranking not read to its end is not compared with the overview (its sum is not the window), and an overview without a column leaves it not compared', () => {
    const cut = buildTable({ items: list('a'), rankingRows: [rankRow('a', { payGmv: 1 })], columns: COLUMNS, overview: OVERVIEW, rankingComplete: false });
    assert.equal(cut.checks.overview.comparable, false);
    assert.match(cut.checks.overview.why, /not read to its end/);
    const bare = buildTable({ items: list('a'), rankingRows: [rankRow('a', { payGmv: 130, payGoodsCnt: 7, goodsPv: 70 })], columns: COLUMNS, overview: { payGmv: 130 }, rankingComplete: true });
    assert.deepEqual(bare.checks.overview.notCompared.sort(), ['goodsPv', 'payGoodsCnt']);
    assert.equal(buildTable({ items: list('a'), rankingRows: [], columns: COLUMNS, overview: null, rankingComplete: true }).checks.overview, null);
});

test('buildTable: a repeated item is kept once and said; a ranking row without an id is left out and said; a cell that is not a number is read as missing and said', () => {
    const t = buildTable({
        items: [...list('a'), ...list('a')],
        rankingRows: [rankRow('a', { payGmv: 5 }), rankRow('a', { payGmv: 9 }), { nitemName: 'no id', payGmv: 1 }, { ...rankRow('b', {}), payGmv: '12' }],
        columns: COLUMNS, overview: null, rankingComplete: true,
    });
    assert.equal(t.rows.length, 1);
    assert.equal(t.rows[0].sales.payGmv, 5, 'the first row of a repeated item');
    assert.ok(t.problems.some((p) => /the list repeats item a/.test(p)));
    assert.ok(t.problems.some((p) => /the ranking repeats item a/.test(p)));
    assert.ok(t.problems.some((p) => /has no nitemId text/.test(p)));
    assert.ok(t.problems.some((p) => /1 ranking cell\(s\) are neither a number nor null \(b\.payGmv\)/.test(p)));
    assert.equal(t.join.rankingRowsNotInTheList[0].payGmv, null, 'a text figure is missing, not 12');
});

test('buildTable: a ranking without payGmv is a changed answer, not a table of nulls', () => {
    assert.throws(() => buildTable({ items: list('a'), rankingRows: [], columns: COLUMNS.filter((c) => c.key !== 'payGmv'), overview: null, rankingComplete: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /no payGmv column/.test(e.message));
});

test('totals: notes (with, without, unknown), SKUs and stock count what the rows state — a row without the field is counted missing, not 0', () => {
    const rows = [{ ...ROW, item_id: 'a', product_note_num: 3, total_stock: 10, sku_count: 2 }, { ...ROW, item_id: 'b', product_note_num: 0, total_stock: 5, sku_count: 1 }, { item_id: 'c' }];
    const t = buildTable({ items: rows, rankingRows: [], columns: COLUMNS, overview: null, rankingComplete: true });
    assert.deepEqual(t.totals.notes, { withNotes: 1, withoutNotes: 1, unknown: 1 });
    assert.deepEqual(t.totals.stock, { sum: 15, rows: 2, missing: 1 });
    assert.deepEqual(t.totals.skus, { sum: 3, rows: 2, missing: 1 });
    assert.equal(t.totals.adPrerequisitesMet, 1);
});

// ── sort and filters ──

const mk = (id, sales, extra = {}) => ({ itemId: id, hasRankingRow: sales !== null, sales, listSales: { qty30: null, qtyTotal: null }, stock: { total: null, skuCount: null }, price: { minFen: null }, notes: { count: null }, times: {}, ...extra });

test('sortRows: descending by default, a row without a value goes last in either direction, ties by item id', () => {
    const rows = [mk('c', null), mk('b', { payGmv: 10 }), mk('a', { payGmv: 10 }), mk('d', { payGmv: 50 }), mk('e', { payGmv: null })];
    assert.deepEqual(sortRows(rows, { field: 'payGmv', dir: 'desc' }).map((r) => r.itemId), ['d', 'a', 'b', 'c', 'e']);
    assert.deepEqual(sortRows(rows, { field: 'payGmv', dir: 'asc' }).map((r) => r.itemId), ['a', 'b', 'd', 'c', 'e']);
    const byList = [mk('a', null, { listSales: { qty30: 2 } }), mk('b', null, { listSales: { qty30: 9 } }), mk('c', null, { listSales: { qty30: null } })];
    assert.deepEqual(sortRows(byList, { field: 'qty30', dir: 'desc' }).map((r) => r.itemId), ['b', 'a', 'c']);
});

test('parseSort: the default, a figure column of the run or a list column, and nothing else', () => {
    assert.deepEqual(parseSort(undefined, ['payGmv']), { field: 'payGmv', dir: 'desc' });
    assert.deepEqual(parseSort('goodsPv:asc', ['payGmv', 'goodsPv']), { field: 'goodsPv', dir: 'asc' });
    assert.deepEqual(parseSort('stock', []), { field: 'stock', dir: 'desc' });
    for (const bad of ['nope', 'payGmv:up', 'payGmv:asc:x']) assert.throws(() => parseSort(bad, ['payGmv']), (e) => e.code === 'USAGE', bad);
    assert.ok(Object.keys(LIST_SORTS).includes('qty30'));
});

test('filterRows: --notes judges only rows that state a count (the others are in neither side, counted); --sold needs payGmv > 0 in the window', () => {
    const rows = [mk('a', { payGmv: 10 }, { notes: { count: 2 } }), mk('b', { payGmv: 0 }, { notes: { count: 0 } }), mk('c', null, { notes: { count: null } }), mk('d', { payGmv: 5 }, { notes: { count: 0 } })];
    const w = filterRows(rows, { notes: 'with' });
    assert.deepEqual(w.rows.map((r) => r.itemId), ['a']);
    assert.deepEqual([w.report[0].rows_checked, w.report[0].rows_unverifiable, w.report[0].verdict], [3, 1, 'partial']);
    assert.deepEqual(filterRows(rows, { notes: 'without' }).rows.map((r) => r.itemId), ['b', 'd']);
    const s = filterRows(rows, { sold: true });
    assert.deepEqual(s.rows.map((r) => r.itemId), ['a', 'd'], 'a row with payGmv 0 and a row with no figure are not sold');
    assert.deepEqual(filterRows(rows, { notes: 'without', sold: true }).rows.map((r) => r.itemId), ['d']);
    assert.deepEqual(filterRows(rows, {}).rows.length, 4);
});


test('salesColumns: an entry that is not a column, or whose key is not text, is skipped', () => {
    const cols = salesColumns([null, 7, { role: 'metric', kind: 'money', key: 5 }, { key: 'payGmv', role: 'metric', kind: 'money' }]);
    assert.deepEqual(cols.map((c) => c.key), ['payGmv']);
});

test('itemFacts: the boundaries — one note is a note, one unknown prerequisite leaves the verdict unknown, a null sale block is no figures, a missing level sorts first', () => {
    assert.equal(itemFacts({ ...ROW, product_note_num: 1 }).adPrerequisites.hasNotes, true);
    assert.equal(itemFacts({ ...ROW, product_note_num: undefined }).adPrerequisites.allMet, null, 'the note count is unknown');
    assert.equal(itemFacts({ ...ROW, buyable: undefined }).adPrerequisites.allMet, null, 'buyable is unknown');
    assert.equal(itemFacts({ ...ROW, item_freeze: undefined }).adPrerequisites.allMet, null, 'frozen is unknown');
    assert.deepEqual(itemFacts({ ...ROW, sale_qty_info: null }).listSales, { qty30: null, qtyTotal: null, updatedAt: null });
    assert.equal(itemFacts({ ...ROW, categories: [{ name: 'Leaf', level: 1 }, { name: 'Root' }] }).category.path, 'Root > Leaf');
    assert.equal(itemFacts({ ...ROW, categories: [] }).category.path, null);
    assert.equal(itemFacts({ ...ROW, categories: [null, { name: 5, level: 1 }, { name: '', level: 1 }, { name: 'Real', level: 1 }] }).category.path, 'Real', 'an entry that is no category, or has no name, is skipped');
    assert.equal(itemFacts({ ...ROW, categories: [{ name: 'B', level: 2 }, { name: 'A' }] }).category.path, 'A > B');
    assert.equal(itemFacts({ ...ROW, categories: [{ name: 'X', level: 1 }, { name: 'Y' }] }).category.path, 'Y > X', 'a missing level sorts before level 1');
    assert.equal(itemFacts({ ...ROW, categories: [{ name: 'P' }, { name: 'Q' }] }).category.path, 'P > Q', 'entries that all lack a level keep the order the platform sent');
    assert.equal(itemFacts({ ...ROW, categories: [{ name: 'Q' }, { name: 'P' }] }).category.path, 'Q > P');
    assert.equal(itemFacts({ ...ROW, categories: [{ name: 'Only', level: 1 }] }).category.path, 'Only');
});

test('buildTable: sold is payGmv above 0 (a fraction counts, 0 and no figure do not); the totals count what is without a row; a not-in-list row of 0 is 0', () => {
    const t = buildTable({
        items: list('a', 'b', 'c', 'd'),
        rankingRows: [rankRow('a', { payGmv: 0.5 }), rankRow('b', { payGmv: 0 }), rankRow('c', { payGmv: 1 }), rankRow('x', { payGmv: 0, payGoodsCnt: 0 })],
        columns: COLUMNS, overview: null, rankingComplete: true,
    });
    assert.equal(t.totals.sold, 2);
    assert.deepEqual([t.totals.withRankingRow, t.totals.withoutRankingRow], [3, 1]);
    assert.deepEqual(t.join.rankingRowsNotInTheList, [{ itemId: 'x', payGmv: 0, payGoodsCnt: 0 }]);
});

test('buildTable: adPrerequisitesMet counts the items that meet them, not the ones that do not', () => {
    const rows = [{ ...ROW, item_id: 'a' }, { ...ROW, item_id: 'b', product_note_num: 1 }, { ...ROW, item_id: 'f' }, { ...ROW, item_id: 'c', product_note_num: 0 }, { item_id: 'e' }];
    const t = buildTable({ items: rows, rankingRows: [], columns: COLUMNS, overview: null, rankingComplete: true });
    assert.equal(t.totals.adPrerequisitesMet, 3);
    assert.deepEqual(t.totals.notes, { withNotes: 3, withoutNotes: 1, unknown: 1 }, 'one note is with notes');
});

test('buildTable: a cell that is NaN or infinite is not a figure — it is read as missing and said; rows that are not lists are a changed answer', () => {
    const t = buildTable({ items: list('a'), rankingRows: [{ ...rankRow('a', { payGmv: 5 }), goodsPv: NaN, payGoodsCnt: Infinity }], columns: COLUMNS, overview: null, rankingComplete: true });
    assert.equal(t.rows[0].sales.goodsPv, null);
    assert.equal(t.rows[0].sales.payGoodsCnt, null);
    assert.ok(t.problems.some((p) => /2 ranking cell\(s\) are neither a number nor null/.test(p)), t.problems.join('\n'));
    for (const bad of [{ items: null, rankingRows: [] }, { items: [], rankingRows: null }, { items: [], rankingRows: undefined }]) {
        assert.throws(() => buildTable({ ...bad, columns: COLUMNS, overview: null, rankingComplete: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /without a list of rows/.test(e.message));
    }
});

test('sortRows: a row without a value is last even when its id sorts first; rows without values among themselves go by id', () => {
    assert.deepEqual(sortRows([mk('a', null), mk('z', { payGmv: 5 })], { field: 'payGmv', dir: 'desc' }).map((r) => r.itemId), ['z', 'a']);
    assert.deepEqual(sortRows([mk('z', { payGmv: 5 }), mk('a', null)], { field: 'payGmv', dir: 'asc' }).map((r) => r.itemId), ['z', 'a']);
    assert.deepEqual(sortRows([mk('b', null), mk('a', null)], { field: 'payGmv', dir: 'desc' }).map((r) => r.itemId), ['a', 'b']);
    assert.deepEqual(sortRows([mk('b', { payGmv: 1 }), mk('a', { payGmv: 1 })], { field: 'payGmv', dir: 'asc' }).map((r) => r.itemId), ['a', 'b']);
});

test('filterRows: one note is with notes; a fractional sale is sold; the reports say what was asked, how each was judged and why a judgment is partial', () => {
    const rows = [mk('a', { payGmv: 0.5 }, { notes: { count: 1 } }), mk('b', { payGmv: 0 }, { notes: { count: 0 } })];
    const w = filterRows(rows, { notes: 'with' });
    assert.deepEqual(w.rows.map((r) => r.itemId), ['a']);
    assert.match(w.report[0].rule, /product_note_num > 0/);
    assert.equal('why' in w.report[0], false, 'every row was judged: no reason to give');
    assert.match(filterRows(rows, { notes: 'without' }).report[0].rule, /product_note_num = 0/);
    const partial = filterRows([...rows, mk('c', null, { notes: { count: null } })], { notes: 'with' });
    assert.match(partial.report[0].why, /in neither side/);
    const s = filterRows(rows, { sold: true });
    assert.deepEqual(s.rows.map((r) => r.itemId), ['a']);
    assert.deepEqual([s.report[0].filter, s.report[0].asked, s.report[0].rows_checked, s.report[0].rows_unverifiable, s.report[0].kept, s.report[0].verdict], ['sold', true, 2, 0, 1, 'verified']);
});

// ════════ the command, end to end ════════

const RANK = 'goodsOverallSellerNItemRankListV3';
const OVERALL = 'arkSellerOverallSumData';
const FIGURES = {
    //          payGmv payNetAmt payGoodsCnt goodsPv cartGoodsCnt refundPayGmv payRefundAmt
    'item-a': [100, 80, 4, 40, 3, 20, 20],
    'gone-1': [10, 10, 1, 2, 0, 0, 0],
    'item-b': [0, 0, 0, 7, 1, 0, 0],
};
const ORDER = ['item-a', 'gone-1', 'item-b'];                       // the ranking is in payGmv order
const COLS = ['payGmv', 'payNetAmt', 'payGoodsCnt', 'goodsPv', 'cartGoodsCnt', 'refundPayGmv', 'payRefundAmt'];

const patchRanking = (row, i) => {
    row.nitemId.value = ORDER[i];
    COLS.forEach((c, k) => { row[c].value = FIGURES[ORDER[i]][k]; });
};
const patchOverview = (row) => {
    COLS.forEach((c, k) => { row[c].value = ORDER.reduce((a, id) => a + FIGURES[id][k], 0); });
};

const LISTED = [
    { ...ROW, item_id: 'item-a', item_name: 'Item A', product_note_num: 2, product_note_ids: ['n1', 'n2'], seller_id: 'SECRET-SELLER', xsec_token: 'SECRET-TOKEN', images: [{ link: 'https://example.invalid/i.jpg' }] },
    { ...ROW, item_id: 'item-b', item_name: 'Item B', product_note_num: 0, product_note_ids: [], price: 1 },
    { ...ROW, item_id: 'item-c', item_name: 'Item C', product_note_num: 0, product_note_ids: [] },
    { ...ROW, item_id: 'item-d', item_name: 'Item D', product_note_num: undefined },
];

/** The platform: the data-center gateway plus the 商品管理 list. `cfg.list` / `cfg.total` / `cfg.gateway` change what is answered. */
function platform(cfg = {}) {
    const gw = gateway({ patchRows: { [RANK]: patchRanking, [OVERALL]: patchOverview }, ...(cfg.gateway ?? {}) });
    return (x) => {
        if (x.method === 'POST' && x.path === 'product/search_item_v2') {
            // the list is paged as asked; `cfg.total` can claim more rows than exist (a list that shrank under the read): the later pages are then empty
            const all = cfg.list ?? LISTED;
            const rows = all.slice((x.body.page_no - 1) * x.body.page_size, x.body.page_no * x.body.page_size);
            return { code: 0, success: true, msg: '成功', data: { total: cfg.total ?? all.length, items: rows, item_ids: rows.map((r) => r.item_id) } };
        }
        if (x.method === 'POST' && x.path === 'ad/data/report') {
            REPORT_BODIES.push(x.body);
            const rows = cfg.report ? cfg.report(x.body) : [];
            return ok({ page: { pageIndex: x.body.pageNum, totalCount: rows.length }, totalData: '{}', dataList: rows.map((r) => ({ dataValueJson: JSON.stringify(r) })), dataUpdateTime: '2026-10-14' });
        }
        return gw(x);
    };
}
const REPORT_BODIES = [];
const ok = (data) => ({ code: 0, success: true, msg: '成功', data });
const exec = async (opts, cfg) => {
    const h = harness(platform(cfg));
    const out = await cmd.run(opts, h.ctx);
    return { h, r: out.result };
};
const refused = async (opts, check) => {
    const h = harness(platform());
    await assert.rejects(() => cmd.run(opts, h.ctx), check);
    return h;
};
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;

test('overview-products: the table joins the list with the ranking, reads only the two existing reads, and is complete when both reads are', async () => {
    const { h, r } = await exec({});
    // every request is one of the two reads: the gateway's block query or the list's search — nothing else, and nothing that is not a read
    assert.deepEqual([...new Set(h.seen.map((x) => `${x.method} ${x.path}`))].sort(), ['POST butterfly/data', 'POST product/search_item_v2']);
    assert.equal(r.complete, true);
    assert.deepEqual(r.problems, []);
    assert.deepEqual([r.sources.items.complete, r.sources.ranking.complete, r.sources.ranking.block], [true, true, RANK]);
    assert.deepEqual(r.rows.map((x) => x.itemId), ['item-a', 'item-b', 'item-c', 'item-d'], 'item-a has the sales; item-b has a row of zero sales; the others have no row, ordered by id');
    assert.deepEqual(r.rows.map((x) => x.hasRankingRow), [true, true, false, false]);
    assert.equal(r.rows[2].sales, null);
    assert.equal(r.rows[1].sales.payGmv, 0, 'a ranking row of zero is a zero');
    assert.deepEqual(r.join.rankingRowsNotInTheList.map((x) => [x.itemId, x.payGmv]), [['gone-1', 10]]);
    assert.deepEqual([r.join.listRows, r.join.rankingRows, r.join.matched], [4, 3, 2]);
    assert.equal(r.totals.sales.ofWholeRanking.payGmv.sum, 110);
    assert.deepEqual([r.checks.overview.comparable, r.checks.overview.agree, r.checks.overview.disagree], [true, 7, []]);
    assert.deepEqual(r.notes ?? null, null);
    assert.deepEqual([r.totals.notes.withNotes, r.totals.notes.withoutNotes, r.totals.notes.unknown], [1, 2, 1]);
});

test('overview-products: the list\'s own fields beyond the table never leave the command (seller id, tokens, images)', async () => {
    const { r } = await exec({});
    const text = JSON.stringify(r);
    for (const secret of ['SECRET-SELLER', 'SECRET-TOKEN', 'example.invalid']) assert.equal(text.includes(secret), false, secret);
    assert.equal(r.rows[0].name, 'Item A');
});

test('overview-products: the window is the data center\'s (recent_7 by default, --date as given) and the ranking is read page by page to its end', async () => {
    const def = await exec({});
    assert.equal(def.r.window.mode, 'recent_7');
    const rank = def.h.seen.filter((x) => x.body?.requestBody?.blockElements?.[0]?.blockKey === RANK);
    assert.deepEqual(rank.map((x) => x.body.requestBody.blockElements[0].size), [50]);
    assert.equal(rank[0].body.requestBody.blockElements[0].filterMap.dateSelectType, 'recent_7');
    const month = await exec({ date: 'recent_30' });
    assert.equal(month.r.window.mode, 'recent_30');
    assert.equal(month.h.seen.find((x) => x.body?.requestBody?.blockElements?.[0]?.blockKey === RANK).body.requestBody.blockElements[0].filterMap.dateSelectType, 'recent_30');
});

test('overview-products: --sort, --notes, --sold, --limit and --summary-only', async () => {
    const asc = await exec({ sort: 'payGmv:asc' });
    assert.deepEqual(asc.r.rows.map((x) => x.itemId), ['item-b', 'item-a', 'item-c', 'item-d'], 'ascending, the rows without a figure last');
    assert.deepEqual((await exec({ sort: 'price:desc', limit: '1' })).r.rows.map((x) => x.itemId), ['item-a']);
    const notes = await exec({ notes: 'with' });
    assert.deepEqual(notes.r.rows.map((x) => x.itemId), ['item-a']);
    assert.deepEqual([notes.r.shown.rows, notes.r.shown.of], [1, 1]);
    const f = notes.r.filtersChecked.find((x) => x.filter === 'notes');
    assert.deepEqual([f.rows_checked, f.rows_unverifiable, f.verdict], [3, 1, 'partial']);
    assert.deepEqual((await exec({ sold: true })).r.rows.map((x) => x.itemId), ['item-a']);
    const lim = await exec({ limit: '2' });
    assert.deepEqual([lim.r.rows.length, lim.r.shown.of, lim.r.totals.items], [2, 4, 4], 'the totals still cover every row');
    const sum = await exec({ 'summary-only': true });
    assert.deepEqual([sum.r.rows.length, sum.r.totals.items, sum.r.shown.rows], [0, 4, 0]);
});

test('overview-products: a wrong option is refused before anything is read', async () => {
    for (const opts of [{ tab: 'nope' }, { notes: 'some' }, { limit: '0' }, { limit: '5', 'summary-only': true }]) {
        const h = await refused(opts, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
    const h = await refused({ sort: 'nonsense' }, usage);
    assert.ok(h.seen.length > 0, 'a sort column can only be judged against the ranking\'s columns, which are read first');
});

test('overview-products: a list that was not read to its end says so (complete false, the rows it has) and the table stays what was read', async () => {
    const { r } = await exec({}, { total: 500 });
    assert.equal(r.complete, false);
    assert.equal(r.sources.items.complete, false);
    assert.ok(r.problems.some((p) => /商品管理 list was read 4 of 500 rows/.test(p)), r.problems.join('\n'));
    assert.equal(r.rows.length, 4);
});

test('overview-products: a ranking that does not add up to the 商品总览 is a problem and the run is not complete', async () => {
    const { r } = await exec({}, { gateway: { patchRows: { [RANK]: patchRanking, [OVERALL]: (row) => { patchOverview(row); row.payGmv.value += 1; } } } });
    assert.equal(r.complete, false);
    assert.deepEqual(r.checks.overview.disagree, ['payGmv']);
    assert.ok(r.problems.some((p) => /payGmv adds up to a figure that is not the 商品总览/.test(p)));
});

test('overview-products: a list row of the other kind than asked (渠道商品 on the self-listed tab) is a problem', async () => {
    const list = [...LISTED.slice(0, 3), { ...LISTED[3], is_channel: true }];
    const { r } = await exec({}, { list });
    assert.ok(r.problems.some((p) => /1 list row\(s\) are 渠道商品 although the self-listed items were asked/.test(p)), r.problems.join('\n'));
    assert.equal(r.filtersChecked.find((x) => x.filter === 'channel').verdict, 'failed');
    assert.equal(r.complete, false);
});

test('overview-products: a list row without an item id is a changed answer and nothing is returned', async () => {
    const h = harness(platform({ list: [{ ...ROW, item_id: undefined }] }));
    await assert.rejects(() => cmd.run({}, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /no item_id text/.test(e.message));
});

test('overview-products: the tab is not claimed as verified (a row does not say which tab it is on), the date and the channel flag are', async () => {
    const { r } = await exec({});
    const by = (name) => r.filtersChecked.find((x) => x.filter === name);
    assert.equal(by('tab').verdict, 'unverified');
    assert.equal(by('channel').verdict, 'verified');
    assert.equal(by('date').verdict, 'verified');
    assert.equal(by('sort').verdict, 'verified');
});

test('overview-products: the list is read to its end over several pages, and the table has the category path of every row', async () => {
    const many = Array.from({ length: 230 }, (_, i) => ({ ...ROW, item_id: `bulk-${String(i).padStart(3, '0')}`, item_name: `Bulk ${i}` }));
    const { h, r } = await exec({}, { list: many });
    assert.deepEqual([r.sources.items.total, r.sources.items.read, r.sources.items.pages, r.sources.items.complete], [230, 230, 3, true]);
    assert.equal(r.rows.length, 230);
    assert.deepEqual(h.seen.filter((x) => x.path === 'product/search_item_v2').map((x) => [x.body.page_no, x.body.page_size]), [[1, 100], [2, 100], [3, 100]]);
    assert.equal(r.rows[0].category.path, 'Accessories > Hats', 'the path is built from the raw row, which the command asks for');
    assert.equal(r.complete, true);
});

test('blockOf: the block of the section by its key; another key or section is a changed answer', () => {
    const result = { sections: [{ name: 'items', blocks: [{ blockKey: 'rank' }] }, { name: 'overall', blocks: [{ blockKey: 'sum' }] }] };
    assert.equal(blockOf(result, 'items', 'rank').blockKey, 'rank');
    for (const [section, key] of [['items', 'sum'], ['nope', 'rank'], ['overall', 'rank']]) assert.throws(() => blockOf(result, section, key), (e) => e.code === 'SCHEMA_MISMATCH', `${section}/${key}`);
});

test('overview-products: an empty tab string is not the default tab', async () => {
    const h = await refused({ tab: '' }, usage);
    assert.equal(h.seen.length, 0);
});

test('overview-products: the channel flag is judged on the rows that state it — unverified when none does, partial when some do not', async () => {
    const none = await exec({}, { list: LISTED.map((x) => ({ ...x, is_channel: undefined })) });
    const f0 = none.r.filtersChecked.find((x) => x.filter === 'channel');
    assert.deepEqual([f0.verdict, f0.rows_checked, f0.rows_unverifiable], ['unverified', 0, 4]);
    const some = await exec({}, { list: LISTED.map((x, i) => (i === 0 ? { ...x, is_channel: undefined } : x)) });
    const f1 = some.r.filtersChecked.find((x) => x.filter === 'channel');
    assert.deepEqual([f1.verdict, f1.rows_checked, f1.rows_unverifiable], ['partial', 3, 1]);
    const tab = some.r.filtersChecked.find((x) => x.filter === 'tab');
    assert.deepEqual([tab.verdict, tab.rows_checked], ['unverified', 0]);
});

test('overview-products: the channel flag of a one-row list is verified; of an empty list nothing is claimed', async () => {
    const one = await exec({}, { list: [LISTED[0]] });
    assert.deepEqual([one.r.filtersChecked.find((x) => x.filter === 'channel').verdict, one.r.filtersChecked.find((x) => x.filter === 'channel').rows_checked], ['verified', 1]);
    const none = await exec({}, { list: [] });
    assert.equal(none.r.filtersChecked.find((x) => x.filter === 'channel').verdict, 'unverified');
    assert.deepEqual([none.r.totals.items, none.r.rows.length, none.r.join.matched], [0, 0, 0]);
});

test('overview-products: a ranking with no rows leaves every item without a row — said as such, the counts are 0 and not missing', async () => {
    const { r } = await exec({}, { gateway: { tableRows: { [RANK]: 0 }, patchRows: { [OVERALL]: patchOverview } } });
    assert.deepEqual([r.sources.ranking.read, r.sources.ranking.count], [0, 0]);
    assert.deepEqual([r.join.matched, r.join.listItemsWithoutRankingRow, r.totals.withRankingRow, r.totals.withoutRankingRow], [0, 4, 0, 4]);
    assert.ok(r.rows.every((x) => x.sales === null && x.hasRankingRow === false));
});

test('overview-products: the answer without the ranking block is a changed answer, nothing is returned', async () => {
    const h = harness(platform({ gateway: { omit: [RANK] } }));
    await assert.rejects(() => cmd.run({}, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('overview-products: the table totals say how many rows of the list are without a figure of the window', async () => {
    const { r } = await exec({});
    assert.deepEqual([r.totals.items, r.totals.withRankingRow, r.totals.withoutRankingRow, r.totals.sold], [4, 2, 2, 1]);
    assert.deepEqual([r.sources.overview.block, r.shown.limit], ['arkSellerOverallSumData', null]);
});

// ════════ the derived funnel and the 推广数据 join ════════

test('funnelOf: shares are plain divisions of distinct counts — never capped, null when a step is missing or 0, not summable', () => {
    assert.deepEqual(funnelOf({ uv: 10, cartUserNum: 4, payUserNum: 1 }), { visitors: 10, cartUsers: 4, payUsers: 1, cartShare: 0.4, payShare: 0.1, cartToPayShare: 0.25, cartedNotPaid: 3 });
    const more = funnelOf({ uv: 2, cartUserNum: 1, payUserNum: 3 });
    assert.deepEqual([more.payShare, more.cartToPayShare, more.cartedNotPaid], [1.5, 3, -2], 'a buyer who did not add to the cart first: the share is above 1, the difference negative');
    assert.deepEqual(funnelOf({ uv: 0, cartUserNum: 0, payUserNum: 0 }), { visitors: 0, cartUsers: 0, payUsers: 0, cartShare: null, payShare: null, cartToPayShare: null, cartedNotPaid: 0 });
    assert.deepEqual(funnelOf({ uv: 5, cartUserNum: null }), { visitors: 5, cartUsers: null, payUsers: null, cartShare: null, payShare: null, cartToPayShare: null, cartedNotPaid: null });
    assert.deepEqual(funnelOf(null), { visitors: null, cartUsers: null, payUsers: null, cartShare: null, payShare: null, cartToPayShare: null, cartedNotPaid: null });
    assert.equal(funnelOf({ uv: '5', cartUserNum: 1, payUserNum: 1 }).visitors, null, 'text is not a count');
    // one step missing: what needs it is null, what does not is still given — the difference needs both
    assert.deepEqual(funnelOf({ uv: 5, cartUserNum: null, payUserNum: 2 }), { visitors: 5, cartUsers: null, payUsers: 2, cartShare: null, payShare: 0.4, cartToPayShare: null, cartedNotPaid: null });
    assert.deepEqual(funnelOf({ uv: 5, cartUserNum: 3, payUserNum: null }), { visitors: 5, cartUsers: 3, payUsers: null, cartShare: 0.6, payShare: null, cartToPayShare: null, cartedNotPaid: null });
});

test('sort: a measured zero is a value — it sorts among the numbers, not with the rows that have no figure — for every funnel and spend key', () => {
    const rows = [
        { itemId: 'n', funnel: null, ads: { simple: null, standard: null } },
        { itemId: 'p', funnel: { visitors: 5, cartedNotPaid: 5, cartShare: 0.5, payShare: 0.5, cartToPayShare: 0.5 }, ads: { simple: { fee: 5 }, standard: { fee: 5 } } },
        { itemId: 'z', funnel: { visitors: 0, cartedNotPaid: 0, cartShare: 0, payShare: 0, cartToPayShare: 0 }, ads: { simple: { fee: 0 }, standard: { fee: 0 } } },
    ];
    for (const field of ['visitors', 'cartedNotPaid', 'cartShare', 'payShare', 'cartToPayShare', 'adFeeSimple', 'adFeeStandard']) {
        assert.deepEqual(sortRows(rows, { field, dir: 'asc' }).map((r) => r.itemId), ['z', 'p', 'n'], `${field} asc`);
        assert.deepEqual(sortRows(rows, { field, dir: 'desc' }).map((r) => r.itemId), ['p', 'z', 'n'], `${field} desc`);
    }
});

test('itemFacts: the prerequisites are met only when every one is known and met — a known miss beside an unknown one is still "not known", not a no', () => {
    assert.equal(itemFacts({ ...ROW, product_note_num: 0, buyable: undefined }).adPrerequisites.allMet, null);
    assert.equal(itemFacts({ ...ROW, product_note_num: 0, item_freeze: undefined }).adPrerequisites.allMet, null);
    assert.equal(itemFacts({ ...ROW, buyable: false }).adPrerequisites.allMet, false);
});

test('buildTable: a row with a ranking row has its funnel, a row without has none; the funnel columns sort', () => {
    const cols = [...COLUMNS, { key: 'uv', name: '访客', role: 'metric', kind: 'number' }, { key: 'cartUserNum', name: '加购', role: 'metric', kind: 'number' }, { key: 'payUserNum', name: '买家', role: 'metric', kind: 'count', unit: 'count' }];
    const t = buildTable({
        items: list('a', 'b', 'c'),
        rankingRows: [{ ...rankRow('a', { payGmv: 1 }), uv: 10, cartUserNum: 5, payUserNum: 1 }, { ...rankRow('b', { payGmv: 2 }), uv: 4, cartUserNum: 3, payUserNum: 3 }],
        columns: cols, overview: null, rankingComplete: true,
    });
    assert.deepEqual(t.rows.map((r) => r.funnel && r.funnel.cartedNotPaid), [4, 0, null].map((x, i) => (i === 2 ? null : x)));
    assert.equal(t.rows[2].funnel, null);
    assert.deepEqual(sortRows(t.rows, { field: 'cartedNotPaid', dir: 'desc' }).map((r) => r.itemId), ['a', 'b', 'c']);
    assert.deepEqual(sortRows(t.rows, { field: 'payShare', dir: 'desc' }).map((r) => r.itemId), ['b', 'a', 'c']);
    assert.ok(['visitors', 'cartedNotPaid', 'cartShare', 'payShare', 'cartToPayShare', 'adFeeSimple', 'adFeeStandard'].every((k) => Object.keys(LIST_SORTS).includes(k)));
});

test('attachAds: a product is joined by its spuId; no row of a kind is null (nothing listed, not 0); rows of products not in the table are listed; the kinds are never added', () => {
    const rows = [{ itemId: 'a' }, { itemId: 'b' }, { itemId: 'c' }];
    const j = attachAds(rows, {
        simple: [{ spuId: 'a', fee: 12.5, impression: 100, click: 5, extra: 'x' }, { spuId: 'x', fee: 3, impression: 10, click: 0 }],
        standard: [{ spuId: 'a', fee: 1, impression: 20, click: 2 }, { spuId: 'b', fee: 0, impression: 0, click: 0 }],
    });
    assert.deepEqual(j.rows.map((r) => r.ads), [
        { simple: { fee: 12.5, impression: 100, click: 5 }, standard: { fee: 1, impression: 20, click: 2 } },
        { simple: null, standard: { fee: 0, impression: 0, click: 0 } },
        { simple: null, standard: null },
    ]);
    assert.deepEqual(j.strays.simple, [{ itemId: 'x', fee: 3, impression: 10, click: 0 }]);
    assert.deepEqual(j.strays.standard, []);
    assert.deepEqual([j.totals.simple.products, j.totals.simple.ofListedItems.fee, j.totals.simple.notInTheList], [2, { sum: 12.5, rows: 1, missing: 0 }, 1]);
    assert.equal('total' in j.totals, false, 'no sum across the kinds');
});

test('attachAds: a repeated product keeps its first row and says so; a row without a spuId is a changed answer; a column the row lacks is null', () => {
    const j = attachAds([{ itemId: 'a' }], { simple: [{ spuId: 'a', fee: 1 }, { spuId: 'a', fee: 9 }] });
    assert.deepEqual(j.rows[0].ads.simple, { fee: 1, impression: null, click: null });
    assert.ok(j.problems.some((p) => /simple report repeats product a/.test(p)));
    assert.throws(() => attachAds([{ itemId: 'a' }], { simple: [{ fee: 1 }] }), (e) => e.code === 'SCHEMA_MISMATCH' && /no spuId/.test(e.message));
    assert.throws(() => attachAds([{ itemId: 'a' }], { standard: [{ spuId: 7 }] }), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('overview-products --with-ads: the products\' 简单投 and 标准投 reports are asked for the ranking\'s window, one row per product, and joined by spuId', async () => {
    REPORT_BODIES.length = 0;
    const report = (b) => (b.webModule === 'roi2_report_page' ? [{ spuId: 'item-a', fee: '12.50', impression: '100', click: '5' }] : [{ spuId: 'item-b', fee: '3.00', impression: '30', click: '1' }]);
    const { r } = await exec({ 'with-ads': true }, { report });
    assert.deepEqual(REPORT_BODIES.map((b) => b.webModule), ['roi2_report_page', 'base_report_page']);
    for (const b of REPORT_BODIES) {
        assert.deepEqual([b.dataSource, b.dataPattern, b.timeUnit, b.columns, b.startDate, b.endDate, b.pageNum, b.pageSize], ['spu', 'table', 'SUMMARY', ['time', 'fee', 'impression', 'click'], r.window.window.start, r.window.window.end, 1, 20]);
    }
    const byId = Object.fromEntries(r.rows.map((x) => [x.itemId, x.ads]));
    assert.deepEqual(byId['item-a'], { simple: { fee: 12.5, impression: 100, click: 5 }, standard: null });
    assert.deepEqual(byId['item-b'], { simple: null, standard: { fee: 3, impression: 30, click: 1 } });
    assert.deepEqual(byId['item-c'], { simple: null, standard: null });
    assert.deepEqual([r.ads.kinds, r.ads.source, r.ads.unit], [['simple', 'standard'], 'spu', 'SUMMARY']);
    assert.equal(r.complete, true);
    const without = await exec({});
    assert.equal('ads' in without.r, false);
    assert.equal('ads' in without.r.rows[0], false);
});

test('overview-products --with-ads: a report that is not read to its end makes the run incomplete, and the ad spend can be sorted on', async () => {
    const h = harness((x) => {
        // the report claims five rows, gives one, and has nothing on the page after it (a list that shrank under the read)
        if (x.method === 'POST' && x.path === 'ad/data/report') return ok({ page: { pageIndex: x.body.pageNum, totalCount: 5 }, totalData: '{}', dataList: x.body.pageNum === 1 ? [{ dataValueJson: JSON.stringify({ spuId: 'item-a', fee: '1', impression: '1', click: '1' }) }] : [], dataUpdateTime: 'x' });
        return platform()(x);
    });
    const out = await cmd.run({ 'with-ads': true }, h.ctx);
    assert.equal(out.result.complete, false);
    assert.ok(out.result.problems.some((p) => /simple report of the products is not complete: .*page 2 was empty after 1 of the reported 5 rows/.test(p)), out.result.problems.join('\n'));
    assert.equal(out.result.rows.find((x) => x.itemId === 'item-a').ads.simple.fee, 1, 'the rows that were read are joined and kept');
    const rep = (b) => (b.webModule === 'roi2_report_page' ? [{ spuId: 'item-b', fee: '9.00', impression: '9', click: '9' }, { spuId: 'item-a', fee: '2.00', impression: '2', click: '2' }] : []);
    const sorted = await exec({ 'with-ads': true, sort: 'adFeeSimple:desc' }, { report: rep });
    assert.deepEqual(sorted.r.rows.map((x) => x.itemId).slice(0, 2), ['item-b', 'item-a']);
});
