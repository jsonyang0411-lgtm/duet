// One answered 数据中心 block, checked and turned into a result (src/ark/datacenter-block.mjs). Hand-made blocks: what is REFUSED (a changed answer) and what is REPORTED (a problem the read
// still returns), each with the counterexample that shows it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBlock, answerBlocks, classifyDisagreements, compareWithPrevious, leafRows } from '../src/ark/datacenter-block.mjs';

const NOW = new Date('2026-09-29T08:00:00Z');
const REC7 = { dateSelectType: 'recent_7', dateType: 2 };
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';

const dim = (key, name = key, valueType = 'string') => ({ key, name, valueType });
const met = (key, name = key, extra = {}) => ({ key, name, valueType: 'decimal', ...extra });
const cell = (value, more = {}) => ({ value, ...more });
/** A block with the given columns and rows; `rows` are plain objects of cells. */
const block = (type, dimensions, metrics, data, extra = {}) => ({ blockKey: 'testBlock', blockName: '测试块', blockType: type, count: 0, statisticsDate: '20260928', meta: { dimensions, metrics }, data, ...extra });
const summary = (metrics, row, extra) => block('single_data', [dim('dtm')], metrics, [{ dtm: cell(20260928), ...row }], extra);
const spec = (type, more = {}) => ({ key: 'testBlock', type, rowsPolicy: 'shown', ...more });
const analyse = (b, s, ctx = {}) => analyzeBlock(b, s, { filterMap: REC7, now: NOW, ...ctx });

test('answerBlocks: each asked key comes back exactly once, in the order asked; a missing or repeated block is a changed answer', () => {
    const a = { blockKey: 'a' };
    const b = { blockKey: 'b' };
    assert.deepEqual(answerBlocks([b, a], ['a', 'b']), [a, b]);
    assert.throws(() => answerBlocks([a], ['a', 'b']), (e) => mismatch(e) && /no block b/.test(e.message));
    assert.throws(() => answerBlocks([a, a], ['a']), (e) => mismatch(e) && /a 2 times/.test(e.message));
    assert.throws(() => answerBlocks({ a }, ['a']), mismatch);
    assert.throws(() => answerBlocks(null, ['a']), mismatch);
    assert.deepEqual(answerBlocks([a, b, { blockKey: 'extra' }], ['a']), [a], 'a block that was not asked for is left alone');
});

test('a changed answer is refused, not repaired: the wrong block type, no data list, no meta, a declared column missing from a row, a cell that is not {value}', () => {
    const ok = summary([met('payGmv')], { payGmv: cell(5) });
    assert.doesNotThrow(() => analyse(ok, spec('single_data')));
    assert.throws(() => analyse(ok, spec('time_line')), (e) => mismatch(e) && /is a single_data, the view expects a time_line/.test(e.message));
    assert.throws(() => analyse({ ...ok, blockType: 'pie' }, spec('single_data')), (e) => mismatch(e) && /unknown blockType/.test(e.message));
    assert.throws(() => analyse({ ...ok, data: undefined }, spec('single_data')), (e) => mismatch(e) && /no data list; a missing list is not an empty result/.test(e.message));
    assert.throws(() => analyse({ ...ok, data: null }, spec('single_data')), mismatch);
    assert.throws(() => analyse({ ...ok, meta: undefined }, spec('single_data')), mismatch);
    assert.throws(() => analyse({ ...ok, meta: { dimensions: [], metrics: 'x' } }, spec('single_data')), mismatch);
    assert.throws(() => analyse(summary([met('payGmv'), met('payPkgCnt')], { payGmv: cell(5) }), spec('single_data')), (e) => mismatch(e) && /no cell for the declared column payPkgCnt; a missing cell is not zero/.test(e.message));
    assert.throws(() => analyse(summary([met('payGmv')], { payGmv: 5 }), spec('single_data')), (e) => mismatch(e) && /not \{value, …\}/.test(e.message));
    assert.throws(() => analyse(summary([met('payGmv')], { payGmv: null }), spec('single_data')), mismatch);
    assert.throws(() => analyse(summary([met('payGmv'), met('payGmv')], { payGmv: cell(5) }), spec('single_data')), (e) => mismatch(e) && /twice/.test(e.message));
    assert.throws(() => analyse(summary([{ name: 'no key' }], {}), spec('single_data')), (e) => mismatch(e) && /without a key/.test(e.message));
    assert.throws(() => analyse(block('single_data', [], [met('a')], ['not a row']), spec('single_data')), mismatch);
});

test('a missing figure (null) and a real zero are both kept as they came, and counted apart: null is what the platform has no figure for, 0 is a zero', () => {
    const b = summary([met('payGmv'), met('notePayGmv'), met('livePayGmv'), met('payRefundRate')], { payGmv: cell(100), notePayGmv: cell(null), livePayGmv: cell(0), payRefundRate: cell(null) });
    const a = analyse(b, spec('single_data'));
    assert.deepEqual(a.rows[0], { dtm: 20260928, payGmv: 100, notePayGmv: null, livePayGmv: 0, payRefundRate: null });
    assert.equal(a.rows[0].notePayGmv === 0, false);
    assert.equal(a.rows[0].livePayGmv === null, false);
    assert.deepEqual(a.nullCells, { total: 2, byColumn: { notePayGmv: 1, payRefundRate: 1 } });
    assert.deepEqual(a.problems, []);
    // a trend keeps its zeros too, and counts nothing missing
    const t = block('time_line', [dim('dtm')], [met('payGmv')], [-6, -5, -4, -3, -2, -1, 0].map((n, i) => ({ dtm: cell(`2026-09-${22 + i}`), payGmv: cell(0) })));
    const ta = analyse(t, spec('time_line'));
    assert.deepEqual([ta.rows.map((r) => r.payGmv), ta.nullCells.total, ta.problems], [[0, 0, 0, 0, 0, 0, 0], 0, []]);
});

test('a column the meta does not declare is not returned, and said so — a silently dropped column is a changed answer too; a tree\'s children are expected', () => {
    const b = summary([met('payGmv')], { payGmv: cell(1), mystery: cell('SECRET-VALUE'), other: cell(2) });
    const a = analyse(b, spec('single_data'));
    assert.match(a.problems.join(), /row\(s\) carry column\(s\) the block meta does not declare \(mystery, other\): their values are not returned/);
    assert.equal(JSON.stringify(a).includes('SECRET-VALUE'), false, 'the value of an undeclared column is nowhere in the result');
    assert.deepEqual(a.rows[0], { dtm: 20260928, payGmv: 1 });
    assert.deepEqual(analyse(summary([met('payGmv')], { payGmv: cell(1) }), spec('single_data')).problems, []);
    const many = analyse(summary([met('payGmv')], Object.fromEntries([['payGmv', cell(1)], ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => [k, cell(0)])])), spec('single_data'));
    assert.match(many.problems.join(), /\(a, b, c, d, e, f, …\)/, 'the first six are named');
    const tree = block('tree_table', [dim('dtm')], [met('refundPayGmv')], [{ dtm: cell(20260928), refundPayGmv: cell(10), children: { value: [{ refundPayGmv: cell(4) }] } }], { count: 1 });
    assert.deepEqual(analyse(tree, spec('tree_table')).problems, [], 'children is a tree list\'s own field');
    const notATree = block('flat_table', [dim('dtm')], [met('refundPayGmv')], [{ dtm: cell(20260928), refundPayGmv: cell(10), children: { value: [] } }], { count: 1 });
    assert.match(analyse(notATree, spec('flat_table')).problems.join(), /\(children\)/, 'but in a flat list it is an undeclared column');
});

test('a summary whose every figure is missing is a window with no rows — said so, not read as zeros; a trend row of all zeros may be a filled day, and is listed', () => {
    const cols = [met('payGmv'), met('goodsUv'), met('word', '词', { valueType: 'string' })];
    const none = analyse(summary(cols, { payGmv: cell(null), goodsUv: cell(null), word: cell('x') }), spec('single_data'));
    assert.equal(none.allMissing, true);
    assert.match(none.notes.join(), /every one of the 2 figures is missing \(null\): the platform has no rows for this window — these are not zeros/);
    assert.equal(none.rows[0].payGmv, null);
    const measured = analyse(summary(cols, { payGmv: cell(0), goodsUv: cell(4), word: cell('x') }), spec('single_data'));
    assert.equal(measured.allMissing, undefined, 'a zero is a figure');
    assert.equal(analyse(summary(cols, { payGmv: cell(null), goodsUv: cell(4), word: cell('x') }), spec('single_data')).allMissing, undefined, 'one figure is enough');
    assert.equal(analyse(summary([met('word', '词', { valueType: 'string' })], { word: cell('x') }), spec('single_data')).allMissing, undefined, 'no numeric figure: nothing to say');
    const day = (d, pay, uv) => ({ dtm: cell(d), payGmv: cell(pay), goodsUv: cell(uv) });
    const t = block('time_line', [dim('dtm')], [met('payGmv'), met('goodsUv')], [day('2026-09-22', 0, 0), day('2026-09-23', 0, 0), day('2026-09-24', 0, 5), day('2026-09-25', null, null), day('2026-09-26', 3, 4), day('2026-09-27', 0, null), day('2026-09-28', 1, 1)]);
    const a = analyse(t, spec('time_line'));
    assert.deepEqual(a.zeroRows.days, ['2026-09-22', '2026-09-23', '2026-09-27'], 'all zeros, or zeros and missing; a row with any figure, or with nothing but missing figures, is not listed');
    assert.match(a.zeroRows.why, /a day the platform has no rows for, which a trend fills with 0/);
    assert.match(a.notes.join(), /3 trend row\(s\) are all zeros \(2026-09-22, 2026-09-23, 2026-09-27\)/);
    assert.deepEqual(a.rows.map((r) => r.payGmv), [0, 0, 0, null, 3, 0, 1], 'nothing is turned into anything');
    assert.equal(analyse(block('time_line', [dim('dtm')], [met('payGmv')], [-6, -5, -4, -3, -2, -1, 0].map((n, i) => ({ dtm: cell(`2026-09-${22 + i}`), payGmv: cell(1) }))), spec('time_line')).zeroRows, undefined);
});

test('the comparison figures are flattened beside the value: key__ratio, key__lastData, key__proportion — and a ratio that is not value / lastData − 1 is reported', () => {
    const cols = [met('payGmv', '支付金额', { extendMetrics: ['ratio', 'lastData', 'proportion'] }), met('goodsUv', '商品访客数', { extendMetrics: ['ratio', 'lastData'] })];
    const good = analyse(summary(cols, { payGmv: cell(100, { ratio: -0.6, lastData: 250, proportion: 1 }), goodsUv: cell(40, { ratio: 0.25, lastData: 32 }) }), spec('single_data'));
    assert.deepEqual(good.rows[0], { dtm: 20260928, payGmv: 100, payGmv__ratio: -0.6, payGmv__lastData: 250, payGmv__proportion: 1, goodsUv: 40, goodsUv__ratio: 0.25, goodsUv__lastData: 32 });
    assert.deepEqual([good.checks.ratio.checked, good.checks.ratio.agree, good.problems], [2, 2, []]);
    const bad = analyse(summary(cols, { payGmv: cell(100, { ratio: 0.5, lastData: 250, proportion: 1 }), goodsUv: cell(40, { ratio: 0.25, lastData: 32 }) }), spec('single_data'));
    assert.deepEqual([bad.checks.ratio.checked, bad.checks.ratio.agree], [2, 1]);
    assert.equal(bad.checks.ratio.disagree[0].column, 'payGmv');
    assert.match(bad.problems[0], /1 of 2 cells carry a ratio that is not value \/ lastData − 1/);
});

test('a declared comparison figure that is absent, a figure the meta does not declare (proportion is under-declared by the platform), and an unknown cell field', () => {
    const cols = [met('payGmv', '支付金额', { extendMetrics: ['ratio', 'lastData'] })];
    const absent = analyse(summary(cols, { payGmv: cell(5, { ratio: 1 }) }), spec('single_data'));
    assert.match(absent.problems.join(), /declared comparison figure\(s\) absent from the cells: payGmv\.lastData/);
    const extra = analyse(summary(cols, { payGmv: cell(5, { ratio: 1, lastData: 2.5, proportion: 0.5 }) }), spec('single_data'));
    assert.deepEqual(extra.problems, [], 'a proportion the meta did not declare is passed through');
    assert.equal(extra.rows[0].payGmv__proportion, 0.5);
    const unknown = analyse(summary(cols, { payGmv: cell(5, { ratio: 1, lastData: 2.5, mystery: 1 }) }), spec('single_data'));
    assert.match(unknown.problems.join(), /unknown field mystery/);
    assert.equal('payGmv__mystery' in unknown.rows[0], false, 'an unknown field is reported, not passed through');
});

test('number columns hold numbers: text in one is reported, and a column that mixes text and numbers is reported (a text column is text)', () => {
    const rows = [{ name: cell('甲'), amount: cell(5), label: cell('a') }, { name: cell('乙'), amount: cell('5元'), label: cell(7) }];
    const b = block('flat_table', [dim('name')], [met('amount', '金额', { extendMetrics: [] }), met('label', '标签', { valueType: 'string' })], rows, { count: 2 });
    const a = analyse(b, spec('flat_table'));
    const text = a.problems.join(' | ');
    assert.match(text, /column amount mixes numbers and text/);
    assert.match(text, /column label mixes numbers and text/);
    const onlyText = analyse(block('flat_table', [dim('name')], [met('word', '词', { valueType: 'number' })], [{ name: cell('x'), word: cell('搜索词') }], { count: 1 }), spec('flat_table'));
    assert.deepEqual(onlyText.problems, [], 'a column declared number that holds text only is text (the search word is declared number by the platform)');
    assert.equal(onlyText.columns.find((c) => c.key === 'word').kind, 'text');
});

test('the period: the statistics date is checked against the window the answer says it covers, and reported when it does not fit', () => {
    const b = (stat) => summary([met('payGmv')], { payGmv: cell(1) }, { statisticsDate: stat });
    assert.deepEqual(analyse(b('20260928'), spec('single_data')).problems, []);
    assert.deepEqual(analyse(b('20260928'), spec('single_data')).period.window, { start: '2026-09-22', end: '2026-09-28' });
    assert.match(analyse(b('20260929'), spec('single_data')).problems.join(), /after the last day with data \(2026-09-28\)/);
    assert.match(analyse(b('garbage'), spec('single_data')).problems.join(), /is not a day/);
    const custom = { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-01', endDate: '2026-09-10' };
    assert.deepEqual(analyse(b('20260910'), spec('single_data'), { filterMap: custom }).problems, []);
    assert.match(analyse(b('20260909'), spec('single_data'), { filterMap: custom }).problems.join(), /neither the end of the custom window/);
    assert.equal(analyse(b('20260928'), spec('single_data'), { filterMap: null }).period, null, 'a block asked without a window has no period to check');
});

test('a trend has the window\'s days — the last 7 for a one-day window, the last 12 complete months for a month — and the days that have not happened are marked as padding', () => {
    const days = (start, n) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000); return d.toISOString().slice(0, 10); });
    const trend = (ds, stat = '20260928') => block('time_line', [dim('dtm')], [met('payGmv')], ds.map((d) => ({ dtm: cell(d), payGmv: cell(1) })), { statisticsDate: stat });
    assert.deepEqual(analyse(trend(days('2026-09-22', 7)), spec('time_line')).problems, []);
    assert.match(analyse(trend(days('2026-09-22', 6)), spec('time_line')).problems.join(), /the trend's days \(6: 2026-09-22…2026-09-27\) are not the 7 days expected \(2026-09-22…2026-09-28\)/);
    assert.match(analyse(trend(days('2026-09-21', 7)), spec('time_line')).problems.join(), /are not the 7 days expected/, 'seven days, but not this window\'s');
    const day1 = { dateSelectType: 'recent_1', dateType: 1 };
    assert.deepEqual(analyse(trend(days('2026-09-22', 7)), spec('time_line'), { filterMap: day1 }).problems, [], 'recent_1: the last 7 days');
    assert.match(analyse(trend(days('2026-09-28', 1)), spec('time_line'), { filterMap: day1 }).problems.join(), /are not the 7 days expected/);
    const custom3 = { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-26', endDate: '2026-09-28' };
    assert.deepEqual(analyse(trend(days('2026-09-26', 3)), spec('time_line'), { filterMap: custom3 }).problems, [], 'a custom window: exactly its days');
    // a running calendar week: 0 for the days that have not happened, said so
    const week = calendarWeek();
    const w = analyse(week, spec('time_line'), { filterMap: { dateSelectType: 'week', dateType: 4, date: '2026-09-28' } });
    assert.deepEqual(w.problems, []);
    assert.deepEqual(w.period.notYetAvailable, ['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']);
    assert.match(w.notes.join(), /days after the last day with data \(2026-09-29.*2026-10-04\) are in the window: the platform shows 0 for them — padding, not a measurement/);
    assert.deepEqual(w.rows.map((r) => r.payGmv), [0, 0, 0, 0, 0, 0, 0], 'the zeros are kept as returned, not turned into null');
    assert.deepEqual(w.zeroRows.days, ['2026-09-28'], 'the days that have not happened are padding (said above), not listed again as filled days');
    // a month's trend
    const months = Array.from({ length: 12 }, (_, i) => `${i < 4 ? 2025 : 2026}-${String(((8 + i) % 12) + 1).padStart(2, '0')}`);
    const m = block('time_line', [dim('dtm')], [met('payGmv')], months.map((d) => ({ dtm: cell(d), payGmv: cell(0) })), { statisticsDate: '20260831' });
    assert.deepEqual(analyse(m, spec('time_line'), { filterMap: { dateType: 5, date: '2025-06-01' } }).problems, []);
    m.data.pop();
    assert.match(analyse(m, spec('time_line'), { filterMap: { dateType: 5, date: '2025-06-01' } }).problems.join(), /are not the last 12 complete months \(2025-09…2026-08\)/);
    function calendarWeek() { return block('time_line', [dim('dtm')], [met('payGmv')], days('2026-09-28', 7).map((d) => ({ dtm: cell(d), payGmv: cell(0) })), { statisticsDate: '20261004' }); }
});

test('a summary\'s dtm that is not the statistics date is noted, not held against the answer (the refund-by-pay-time blocks in a custom window do it)', () => {
    const b = summary([met('payGmv')], { payGmv: cell(1), dtm: cell(20260924) });
    const a = analyse(b, spec('single_data'));
    assert.deepEqual(a.problems, []);
    assert.match(a.notes.join(), /1 row\(s\) carry a dtm \(20260924\) that is not the statistics date 20260928/);
    assert.deepEqual(analyse(summary([met('payGmv')], { payGmv: cell(1), dtm: cell(null) }), spec('single_data')).notes, [], 'a null dtm is nothing to note');
});

test('a summary block has one row; a list\'s count fits its rows and its page; a tree list is counted by its leaf rows', () => {
    assert.match(analyse(block('single_data', [dim('dtm')], [met('a')], [{ dtm: cell(1), a: cell(1) }, { dtm: cell(1), a: cell(2) }]), spec('single_data')).problems.join(), /has 2 rows, not 1/);
    const list = (n, count, extra = {}) => block('flat_table', [dim('name')], [met('amount')], Array.from({ length: n }, (_, i) => ({ name: cell(`n${i}`), amount: cell(i) })), { count, ...extra });
    assert.deepEqual(analyse(list(3, 3), spec('flat_table')).problems, []);
    assert.match(analyse(list(3, 4), spec('flat_table')).problems.join(), /answers 3 rows for a count of 4/);
    // a list without a usable count is a changed answer (refused), as for every listing here — not a list of unknown length
    for (const bad of [-1, 1.5, '3', null, undefined]) assert.throws(() => analyse(list(3, bad), spec('flat_table')), (e) => e.code === 'SCHEMA_MISMATCH' && /not a row count/.test(e.message), String(bad));
    // paged: page 2 of size 2 over 5 rows holds 2; the last page holds the rest; a page that ignores the size is reported
    assert.deepEqual(analyse(list(2, 5), spec('flat_table'), { ask: { page: 2, size: 2 } }).problems, []);
    assert.deepEqual(analyse(list(1, 5), spec('flat_table'), { ask: { page: 3, size: 2 } }).problems, []);
    assert.match(analyse(list(5, 5), spec('flat_table'), { ask: { page: 1, size: 2 } }).problems.join(), /page 1 of size 2 should hold 2 of 5 rows, it holds 5/);
    assert.match(analyse(list(1, 5), spec('flat_table'), { ask: { page: 1, size: 2 } }).problems.join(), /should hold 2 of 5 rows, it holds 1/);
    assert.deepEqual(analyse(list(0, 5), spec('flat_table'), { ask: { page: 4, size: 2 } }).problems, [], 'past the end: nothing, not a problem');
    // a tree list (the order detail) pages by its LEAF rows: 5 leaves on the page though only 2 top rows
    const child = (n) => ({ value: Array.from({ length: n }, () => ({ amount: cell(1) })) });
    const tree = (kids, count) => block('tree_table', [dim('name')], [met('amount')], kids.map((n, i) => ({ name: cell(`p${i}`), amount: cell(null), children: child(n) })), { count });
    assert.equal(leafRows(tree([2, 3], 5).data), 5);
    assert.deepEqual(analyse(tree([2, 3], 9), spec('tree_table', { countBy: 'leaves' }), { ask: { page: 1, size: 5 } }).problems, []);
    assert.match(analyse(tree([2, 3], 9), spec('tree_table'), { ask: { page: 1, size: 5 } }).problems.join(), /should hold 5 of 9 rows, it holds 2/, 'counted by top rows it does not fit: the view says countBy leaves');
    assert.match(analyse(tree([2, 2], 9), spec('tree_table', { countBy: 'leaves' }), { ask: { page: 1, size: 5 } }).problems.join(), /should hold 5 of 9 leaf rows, it holds 4/);
    // without countBy a tree is counted by its top rows (the category tree)
    assert.deepEqual(analyse(tree([3], 1), spec('tree_table')).problems, []);
});

test('the order asked is checked on the rows: a list not in that order is reported as a sort the platform did not apply; a field that is no column is unverified', () => {
    const list = (values) => block('flat_table', [dim('name')], [met('amount')], values.map((v, i) => ({ name: cell(`n${i}`), amount: cell(v) })), { count: values.length });
    const desc = { field: 'amount', dir: 'desc' };
    assert.deepEqual(analyse(list([5, 4, 4, 1]), spec('flat_table'), { ask: { order: desc } }).checks.order, { field: 'amount', dir: 'desc', checked: 4, sorted: true }, 'ties are fine');
    const wrong = analyse(list([1, 4, 5]), spec('flat_table'), { ask: { order: desc } });
    assert.equal(wrong.checks.order.sorted, false);
    assert.match(wrong.problems.join(), /not in desc order of amount — the platform did not apply the sort/);
    assert.equal(analyse(list([1, 4, 5]), spec('flat_table'), { ask: { order: { field: 'amount', dir: 'asc' } } }).checks.order.sorted, true);
    assert.deepEqual(analyse(list([null, 5, null, 3]), spec('flat_table'), { ask: { order: desc } }).checks.order, { field: 'amount', dir: 'desc', checked: 2, sorted: true }, 'null figures are skipped, not read as 0');
    const unknown = analyse(list([1, 2]), spec('flat_table'), { ask: { order: { field: 'nope', dir: 'desc' } } });
    assert.deepEqual([unknown.checks.order.sorted, unknown.checks.order.unverified], [null, 'the field is not a column of the block']);
    assert.deepEqual(unknown.problems, []);
    assert.equal(analyse(list([1]), spec('flat_table')).checks.order, null);
});

test('rows that may carry personal data are withheld unless --raw: the count and the columns come back, the rows do not', () => {
    const b = block('flat_table', [dim('caseId')], [met('rating')], [{ caseId: cell('C1'), rating: cell(5) }], { count: 1 });
    const s = spec('flat_table', { rowsPolicy: 'withheld', withheldReason: 'buyer text' });
    const hidden = analyse(b, s);
    assert.equal(hidden.rows, null);
    assert.deepEqual(hidden.rowsWithheld, { count: 1, unit: 'rows', reason: 'buyer text' });
    assert.deepEqual(hidden.columns.map((c) => c.key), ['caseId', 'rating'], 'the columns are not personal data');
    assert.equal(JSON.stringify(hidden).includes('C1'), false, 'no value of a row is anywhere in the result');
    const shown = analyse(b, s, { raw: true });
    assert.deepEqual(shown.rows, [{ caseId: 'C1', rating: 5 }]);
    assert.equal(shown.rowsWithheld, undefined);
    assert.match(analyse(b, spec('flat_table', { rowsPolicy: 'withheld' })).rowsWithheld.reason, /--raw returns them/);
});

test('nested columns (a profile, an item) are left out unless --full, and named; tree children are flattened the same way', () => {
    const b = block('flat_table', [dim('accountUserId'), dim('userBasic')], [met('payGmv')], [{ accountUserId: cell('A1'), userBasic: cell([{ nickName: 'N', fansNum: 3 }]), payGmv: cell(9) }], { count: 1 });
    const plain = analyse(b, spec('flat_table'));
    assert.deepEqual(plain.rows, [{ accountUserId: 'A1', payGmv: 9 }]);
    assert.deepEqual(plain.columns.map((c) => c.key), ['accountUserId', 'payGmv']);
    assert.match(plain.notes.join(), /nested column\(s\) left out \(userBasic\): --full returns them/);
    const full = analyse(b, spec('flat_table'), { full: true });
    assert.deepEqual(full.rows[0].userBasic, [{ nickName: 'N', fansNum: 3 }]);
    assert.equal(full.columns.find((c) => c.key === 'userBasic').kind, 'nested');
    const tree = block('tree_table', [dim('dtm')], [met('refundPayGmv', '退款金额', { extendMetrics: ['ratio'] })],
        [{ dtm: cell(20260928), refundPayGmv: cell(10, { ratio: 1 }), children: { value: [{ refundPayGmv: cell(4, { ratio: 2 }), name: cell('二级') }] } }], { count: 1 });
    assert.deepEqual(analyse(tree, spec('tree_table')).rows, [{ dtm: 20260928, refundPayGmv: 10, refundPayGmv__ratio: 1, children: [{ refundPayGmv: 4, refundPayGmv__ratio: 2, name: '二级' }] }]);
    assert.throws(() => analyse({ ...tree, data: [{ ...tree.data[0], children: { value: 'x' } }] }, spec('tree_table')), mismatch);
    assert.throws(() => analyse({ ...tree, data: [{ ...tree.data[0], children: { value: [{ refundPayGmv: 5 }] } }] }, spec('tree_table')), mismatch, 'a child cell that is not {value}');
});

test('unit coverage says how many of a block\'s numeric metrics have a unit and how many only a hint; the benchmark block carries its inferred reading', () => {
    const b = summary([met('payGmv', '支付金额'), met('mysteryAmt', '神秘金额'), met('mysteryX', '神秘X'), met('word', '词', { valueType: 'string' })], { payGmv: cell(1), mysteryAmt: cell(2), mysteryX: cell(3), word: cell('x') });
    const a = analyse(b, spec('single_data'));
    assert.deepEqual(a.unitCoverage, { metrics: 3, withUnit: 1, hinted: 1 });
    assert.equal(a.columns.find((c) => c.key === 'mysteryAmt').unit, null);
    assert.equal(a.columns.find((c) => c.key === 'mysteryAmt').unitHint.inferred, true);
    const peer = { platformName: '客服行业优秀趋势数据', reading: 'inferred', note: '...' };
    assert.deepEqual(analyse(b, spec('single_data', { peer })).peer, peer);
    assert.equal(analyse(b, spec('single_data')).peer, undefined);
});

test('compareWithPrevious: lastData must be the separate read\'s value and ratio value / previous − 1; a base of 0 and non-numbers are skipped and counted', () => {
    const cols = [met('a'), met('b'), met('c'), met('d'), met('e')].map((c) => ({ ...c, role: 'metric' }));
    const cur = { rows: [{ a: 10, a__ratio: 1, a__lastData: 5, b: 6, b__ratio: 5, c: 3, c__ratio: 0, d: null, d__ratio: null, e: 7, e__ratio: 0.5 }], columns: cols };
    const prev = { rows: [{ a: 5, b: 2, c: 0, d: 4, e: 4 }] };
    const r = compareWithPrevious(cur, prev);
    assert.deepEqual([r.cells, r.lastData, r.ratio, r.skipped], [5, { checked: 1, agree: 1 }, { checked: 3, agree: 1 }, { noBase: 1, notNumber: 1 }]);
    assert.deepEqual(r.disagree.map((d) => [d.column, d.what]), [['b', 'ratio'], ['e', 'ratio']]);
    assert.equal(r.disagree[0].expected, 2);
    const wrongLast = compareWithPrevious({ rows: [{ a: 10, a__ratio: 1, a__lastData: 6 }], columns: cols }, { rows: [{ a: 5 }] });
    assert.deepEqual(wrongLast.disagree.map((d) => d.what), ['lastData']);
    assert.match(compareWithPrevious({ rows: [{}, {}], columns: cols }, prev).unavailable, /one-row summary/);
    assert.match(compareWithPrevious({ rows: null, columns: cols }, prev).unavailable, /one-row summary/);
});

test('classifyDisagreements: a column whose current window read as custom is not the rolling value is mode-sensitive (a distinct count); one whose value is the same either way is a real disagreement', () => {
    const cols = [met('visitors'), met('amount')].map((c) => ({ ...c, role: 'metric' }));
    const cur = { rows: [{ visitors: 40, visitors__ratio: 0.5, amount: 100, amount__ratio: 0.5 }], columns: cols };
    const prev = { rows: [{ visitors: 120, amount: 700 }] };
    const cmp = compareWithPrevious(cur, prev);
    assert.equal(cmp.disagree.length, 2, 'both disagree with the custom read of the previous window');
    const sameWindowCustom = { rows: [{ visitors: 44, amount: 100 }] };
    const split = classifyDisagreements(cmp, cur, sameWindowCustom);
    assert.deepEqual(split.modeSensitive, [{ column: 'visitors', what: 'ratio', rolling: 40, custom: 44 }]);
    assert.deepEqual(split.disagree.map((d) => d.column), ['amount']);
    assert.equal(split.ratio.notComparable, 1);
    assert.equal(split.ratio.checked, 2);
});
