// What a 数据中心 block's numbers mean (src/ark/datacenter-semantics.mjs) and how the metric reference is made (tools/extract-metrics.mjs). Every expectation here is a fact read from the
// page code or checked against data (docs/VALIDATION.md §二十七), stated independently of the code under test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    DATE_MODES, SEMANTICS, TIMEZONE, agrees, calendarFilter, columnInfo, dateFilter, dayList, lastDataDay, metricReference, mondayOf, nameHint, parseStatisticsDate, periodOf, previousWindowFilter, ratioCheck, verifiedUnits,
} from '../src/ark/datacenter-semantics.mjs';
import { buildReference, buildTable, enclosingObject, extractDeclarations, resolveType, topProps } from '../tools/extract-metrics.mjs';

const NOW = new Date('2026-09-29T08:00:00Z');                          // Beijing 16:00 on 2026-09-29: the last day with data is 2026-09-28

// ── units ──

test('a metric\'s unit is what the platform declares, else what the page code declares for that key, else none — and a guess from the name is only ever a hint marked inferred', () => {
    const ref = { resolved: { payGmv: 'money', upr: 'percent', payPkgCnt: 'count', avgWaitHours: 'hour' } };
    const col = (key, name, extra = {}) => columnInfo({ key, name, valueType: 'decimal', ...extra }, 'metric', {}, ref);
    assert.deepEqual([col('payGmv', '支付金额').unit, col('payGmv', '支付金额').label, col('payGmv', '支付金额').source], ['yuan', '元', 'page code']);
    assert.deepEqual([col('upr', '支付转化率').unit, col('upr', '支付转化率').kind], ['fraction', 'ratio']);
    assert.deepEqual([col('payPkgCnt', '支付订单数').unit, col('payPkgCnt', '支付订单数').kind], ['count', 'count']);
    // the platform's own declaration in the meta wins over the page code
    const meta = col('avgWaitHours', '平均等待', { extendAttributes: { unit: 'h' } });
    assert.deepEqual([meta.unit, meta.source], ['hour', 'platform meta']);
    assert.equal(col('x', '占比', { extendAttributes: { valueType: 'percent' } }).unit, 'fraction');
    // a metric no page declares has NO unit; the name gives a hint marked inferred
    const unknown = col('create_gmv', '下单金额');
    assert.equal(unknown.unit, null);
    assert.equal(unknown.source, null);
    assert.deepEqual(unknown.unitHint, { kind: 'money', basis: 'the column name', inferred: true });
    assert.equal(col('noHintAtAll', '备注X').unitHint, undefined);
    // a unit established by reconciling the block with another module ranks after the platform's meta and the page code, and carries its evidence
    const reconciled = { metrics: { goodsRefundSuccessAmt: { type: 'money', evidence: 'equals the after-sales list, 元' }, payGmv: { type: 'count', evidence: 'x' } } };
    const viaRec = columnInfo({ key: 'goodsRefundSuccessAmt', name: '成功退款金额', valueType: 'decimal' }, 'metric', {}, ref, reconciled);
    assert.deepEqual([viaRec.unit, viaRec.source, viaRec.evidence], ['yuan', 'reconciliation', 'equals the after-sales list, 元']);
    assert.equal(columnInfo({ key: 'payGmv', name: '支付金额', valueType: 'decimal' }, 'metric', {}, ref, reconciled).source, 'page code', 'the page code outranks a reconciliation');
    assert.equal(columnInfo({ key: 'payGmv', name: '支付金额', valueType: 'decimal', extendAttributes: { unit: 'h' } }, 'metric', {}, ref, reconciled).source, 'platform meta');
    // the real file: only entries that carry evidence
    for (const [key, e] of Object.entries(verifiedUnits().metrics)) { assert.ok(e.evidence.length > 40, `${key} needs its evidence`); assert.ok(['money', 'count', 'percent'].includes(e.type), key); assert.equal(metricReference().resolved[key], undefined, `${key} is typed by the page code: it needs no reconciliation entry`); }
    assert.equal(Object.keys(verifiedUnits().metrics).length >= 2, true);
    // text is text whatever the meta says (the search word is declared `number`), nested is nested, a dimension has no unit
    assert.equal(columnInfo({ key: 'searchWord', name: '搜索词', valueType: 'number' }, 'metric', { text: true }, ref).kind, 'text');
    assert.equal(columnInfo({ key: 'userBasic', name: '用户信息', valueType: 'string' }, 'dimension', { nested: true }, ref).kind, 'nested');
    assert.deepEqual([columnInfo({ key: 'dtm', name: '时间', valueType: 'string' }, 'dimension', {}, ref).kind, columnInfo({ key: 'dtm', name: '时间', valueType: 'string' }, 'dimension', {}, ref).unit], ['text', null]);
    assert.deepEqual([columnInfo({ key: 'dtm', name: '时间', valueType: 'number' }, 'dimension', {}, ref).kind], ['label']);
    // the comparison figures the block declares
    assert.deepEqual(col('payGmv', 'x', { extendMetrics: ['ratio', 'lastData'] }).comparison, ['ratio', 'lastData']);
    assert.deepEqual(col('payGmv', 'x').comparison, []);
});

test('the name hint: ratio words first (支付金额占比 is a ratio although it names an amount), then duration, then amount, then count', () => {
    for (const [name, kind] of [
        ['支付金额占比', 'ratio'], ['支付转化率', 'ratio'], ['退款率（支付时间）', 'ratio'], ['首购用户占比', 'ratio'],
        ['平均响应时长', 'duration'], ['支付金额', 'money'], ['客单价', 'money'], ['退款金额（退款时间）', 'money'],
        ['退款订单数（退款时间）', 'count'], ['商品访客数', 'count'], ['支付件数', 'count'], ['新增加购人数', 'count'],
    ]) assert.equal(nameHint(name), kind, name);
    assert.equal(nameHint('备注'), null);
    assert.equal(nameHint(undefined), null);
});

test('the reference read from the page code types the metrics the pages declare — and only where the declarations agree', () => {
    const ref = metricReference();
    assert.equal(ref.app, 'datacenterark');
    for (const [key, type] of [['payGmv', 'money'], ['upr', 'percent'], ['goodsUv', 'count'], ['payPerUser', 'money']]) assert.equal(ref.resolved[key], type, key);
    // recomputed here, independently: a key is typed exactly when at least 90% of its declarations share one unit type (bigMoney is money, bigCount is count)
    const unit = (t) => ({ bigMoney: 'money', bigCount: 'count' })[t] ?? t;
    let typed = 0;
    for (const [key, entry] of Object.entries(ref.metrics)) {
        const counts = {};
        let total = 0;
        for (const [t, n] of Object.entries(entry.types)) { counts[unit(t)] = (counts[unit(t)] ?? 0) + n; total += n; }
        const [best, n] = total ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0] : [null, 0];
        if (total && n / total >= 0.9) { assert.equal(ref.resolved[key], best, key); typed += 1; } else assert.equal(ref.resolved[key], undefined, `${key} has disagreeing or no declarations: it is not typed`);
    }
    assert.equal(typed, Object.keys(ref.resolved).length);
    assert.ok(typed >= 200, 'about two hundred keys are typed');
    assert.ok(Object.keys(ref.metrics).length > typed, 'and the pages declare keys that have no type');
});

// ── periods ──

test('--date: the page\'s three rolling periods and a custom range in the page\'s field order; nothing else', () => {
    assert.deepEqual(dateFilter('recent_1'), { dateSelectType: 'recent_1', dateType: 1 });
    assert.deepEqual(dateFilter('recent_7'), { dateSelectType: 'recent_7', dateType: 2 });
    assert.deepEqual(dateFilter('recent_30'), { dateSelectType: 'recent_30', dateType: 3 });
    assert.deepEqual(dateFilter(), { dateSelectType: 'recent_7', dateType: 2 });
    assert.deepEqual(dateFilter('2026-09-01..2026-09-07'), { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-01', endDate: '2026-09-07' });
    assert.deepEqual(Object.keys(DATE_MODES), ['recent_1', 'recent_7', 'recent_30']);
    for (const bad of ['recent_14', 'recent_90', 'recent_180', 'now', '2026-09-08..2026-09-01', '2026-02-30..2026-03-01', '2026-13-01..2026-13-02', '2025-09-01..2026-09-28', '', 'x']) {
        assert.throws(() => dateFilter(bad), (e) => e.code === 'USAGE' && /--date/.test(e.message), bad);
    }
    assert.equal(dateFilter('2026-01-01..2026-12-31').endDate, '2026-12-31', '365 days is the limit\'s edge: allowed');
    assert.throws(() => dateFilter('2026-01-01..2027-01-02'), /at most 366 days/);
});

test('calendar weeks are sent by their Monday, months by their 1st with no dateSelectType — as the customer-service page sends them', () => {
    assert.equal(mondayOf('2026-09-28'), '2026-09-28');
    assert.equal(mondayOf('2026-09-30'), '2026-09-28');
    assert.equal(mondayOf('2026-10-04'), '2026-09-28', 'Sunday belongs to the week that began the Monday before');
    assert.equal(mondayOf('2026-01-01'), '2025-12-29', 'across a year');
    assert.deepEqual(calendarFilter({ week: '2026-09-30' }), { dateSelectType: 'week', dateType: 4, date: '2026-09-28' });
    assert.deepEqual(calendarFilter({}, NOW), { dateSelectType: 'week', dateType: 4, date: '2026-09-28' }, 'the current week by default (Beijing today: 2026-09-29)');
    assert.deepEqual(calendarFilter({ month: '2026-08' }), { dateType: 5, date: '2026-08-01' });
    for (const bad of [{ week: '2026-02-30' }, { week: 'monday' }, { month: '2026-13' }, { month: '2026-8' }, { month: '2026-08-01' }, { week: '2026-09-28', month: '2026-08' }]) assert.throws(() => calendarFilter(bad), (e) => e.code === 'USAGE', JSON.stringify(bad));
});

test('the statistics date is a day (YYYYMMDD) or, for the real-time block, a time of day', () => {
    assert.deepEqual(parseStatisticsDate('20260928'), { date: '2026-09-28' });
    assert.deepEqual(parseStatisticsDate('15:55:38'), { time: '15:55:38' });
    for (const bad of ['20261301', '20260230', '2026-09-28', '', null, undefined, 20260928.5, 'x']) assert.equal(parseStatisticsDate(bad), null, String(bad));
    assert.equal(lastDataDay(NOW), '2026-09-28');
    assert.equal(lastDataDay(new Date('2026-09-28T16:30:00Z')), '2026-09-28', '00:30 Beijing on the 29th is already the 29th: yesterday is the 28th');
    assert.equal(lastDataDay(new Date('2026-09-28T15:30:00Z')), '2026-09-27', '23:30 Beijing on the 28th: yesterday is the 27th (UTC would say the 27th too, but the boundary is Beijing\'s)');
});

test('recent_N is the N days ending on the statistics date, and its comparison the N days before that', () => {
    const p7 = periodOf({ dateSelectType: 'recent_7', dateType: 2 }, '20260928', NOW);
    assert.deepEqual(p7.window, { start: '2026-09-22', end: '2026-09-28' });
    assert.deepEqual(p7.comparedWith, { label: '较前 7 日', start: '2026-09-15', end: '2026-09-21' });
    assert.deepEqual([p7.mode, p7.days, p7.problems, p7.notYetAvailable], ['recent_7', 7, [], []]);
    assert.deepEqual(p7.trendWindow, p7.window);
    const p1 = periodOf({ dateSelectType: 'recent_1', dateType: 1 }, '20260928', NOW);
    assert.deepEqual(p1.window, { start: '2026-09-28', end: '2026-09-28' });
    assert.deepEqual(p1.comparedWith, { label: '较前 1 日', start: '2026-09-27', end: '2026-09-27' });
    assert.deepEqual(p1.trendWindow, { start: '2026-09-22', end: '2026-09-28' }, 'the trend of a one-day window is the last 7 days');
    const p30 = periodOf({ dateSelectType: 'recent_30', dateType: 3 }, '20260928', NOW);
    assert.deepEqual(p30.window, { start: '2026-08-30', end: '2026-09-28' });
    assert.deepEqual(p30.comparedWith, { label: '较前 30 日', start: '2026-07-31', end: '2026-08-29' });
    // the answer says what it covers: a statistics date a day back moves the window with it
    assert.deepEqual(periodOf({ dateSelectType: 'recent_7', dateType: 2 }, '20260927', NOW).window, { start: '2026-09-21', end: '2026-09-27' });
    // today, or a day in the future, is never in a rolling window; neither is something that is not a day
    assert.match(periodOf({ dateSelectType: 'recent_7', dateType: 2 }, '20260929', NOW).problems[0], /after the last day with data \(2026-09-28\)/);
    assert.match(periodOf({ dateSelectType: 'recent_7', dateType: 2 }, '20261305', NOW).problems[0], /is not a day/);
    assert.match(periodOf({ dateSelectType: 'recent_7', dateType: 2 }, '15:55:38', NOW).problems[0], /is not a day/);
    assert.throws(() => periodOf({ dateType: 90 }, '20260928', NOW), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('a custom A..B ends on B and is compared with the same number of days before A; its statistics date must be B (or the last day with data when B is later)', () => {
    const f = dateFilter('2026-09-01..2026-09-10');
    const p = periodOf(f, '20260910', NOW);
    assert.deepEqual(p.window, { start: '2026-09-01', end: '2026-09-10' });
    assert.deepEqual(p.comparedWith, { label: '较前 1 周期（10 日）', start: '2026-08-22', end: '2026-08-31' });
    assert.deepEqual(p.problems, []);
    assert.deepEqual(previousWindowFilter(p), { dateType: 0, dateSelectType: 'custom', startDate: '2026-08-22', endDate: '2026-08-31' });
    assert.match(periodOf(f, '20260909', NOW).problems[0], /neither the end of the custom window \(2026-09-10\)/);
    assert.deepEqual(periodOf(dateFilter('2026-09-20..2026-10-05'), '20260928', NOW).problems, [], 'a window that runs into the future is answered up to the last day with data');
    assert.equal(periodOf(dateFilter('2026-09-20..2026-10-05'), '20261005', NOW).problems.length, 0, 'or up to its end');
    assert.match(periodOf(dateFilter('2026-09-20..2026-10-05'), '20261004', NOW).problems[0], /nor the last day with data \(2026-09-28\)/);
    assert.deepEqual(periodOf(dateFilter('2026-09-28..2026-09-28'), '20260928', NOW).trendWindow, { start: '2026-09-28', end: '2026-09-28' }, 'a custom day is one trend row');
    assert.equal(previousWindowFilter({ comparedWith: null }), null);
});

test('a calendar week covers all seven days, the ones that have not happened included and marked; its statistics date is the end or the last day with data', () => {
    const f = calendarFilter({ week: '2026-09-28' });
    const cur = periodOf(f, '20260928', NOW, 'single_data');
    assert.deepEqual(cur.window, { start: '2026-09-28', end: '2026-10-04' });
    assert.deepEqual(cur.notYetAvailable, ['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']);
    assert.deepEqual(cur.problems, []);
    assert.equal(cur.comparedWith, null, 'the comparison of a week was not checked: the account has no customer-service data');
    assert.deepEqual(periodOf(f, '20261004', NOW, 'time_line').problems, [], 'the trend answers the week\'s end');
    assert.match(periodOf(f, '20261003', NOW, 'time_line').problems[0], /neither the end of the week window \(2026-10-04\) nor the last day with data \(2026-09-28\)/);
    const past = periodOf(calendarFilter({ week: '2026-09-14' }), '20260920', NOW, 'single_data');
    assert.deepEqual([past.window.end, past.notYetAvailable, past.problems], ['2026-09-20', [], []]);
    assert.match(periodOf(calendarFilter({ week: '2026-09-14' }), '20260919', NOW, 'single_data').problems[0], /the end of the week window \(2026-09-20\)/);
});

test('a calendar month\'s overall answers the month (or the last day with data), its trend the last 12 complete months whichever month was asked', () => {
    const aug = periodOf(calendarFilter({ month: '2026-08' }), '20260831', NOW, 'single_data');
    assert.deepEqual(aug.window, { start: '2026-08-01', end: '2026-08-31' });
    assert.deepEqual(aug.problems, []);
    assert.deepEqual(periodOf(calendarFilter({ month: '2026-09' }), '20260928', NOW, 'single_data').problems, [], 'the running month: up to the last day with data');
    const trend = periodOf(calendarFilter({ month: '2025-06' }), '20260831', NOW, 'time_line');
    assert.equal(trend.trendMonths.length, 12);
    assert.deepEqual([trend.trendMonths[0], trend.trendMonths[11]], ['2025-09', '2026-08']);
    assert.deepEqual(trend.problems, [], 'the trend of June 2025 answers the last complete month\'s end');
    assert.match(periodOf(calendarFilter({ month: '2026-08' }), '20260930', NOW, 'time_line').problems[0], /last complete month's end \(2026-08-31\)/);
    assert.deepEqual(periodOf(calendarFilter({ month: '2026-02' }), '20260228', NOW, 'single_data').window.end, '2026-02-28', 'February 2026 has 28 days');
    assert.deepEqual(periodOf(calendarFilter({ month: '2028-02' }), '20280229', new Date('2028-03-05T00:00:00Z'), 'single_data').window.end, '2028-02-29', 'and 2028 has 29');
    assert.deepEqual(dayList('2026-09-28', '2026-10-01'), ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01']);
});

// ── cells ──

test('a ratio is value / lastData − 1 to about four places; nothing to check without all three numbers, and never against a base of 0', () => {
    assert.deepEqual(ratioCheck({ value: 100, lastData: 250, ratio: -0.6 }).ok, true);
    assert.equal(ratioCheck({ value: 100, lastData: 250, ratio: -0.5 }).ok, false);
    assert.equal(ratioCheck({ value: 2, lastData: 3, ratio: -0.3333 }).ok, true);
    assert.equal(ratioCheck({ value: 6, lastData: 1, ratio: 5 }).ok, true);
    for (const cell of [{ value: 1, ratio: 2 }, { value: 1, lastData: 0, ratio: 2 }, { value: null, lastData: 1, ratio: 1 }, { value: 1, lastData: null, ratio: 1 }, { value: 1, lastData: 2, ratio: null }, { value: 1, lastData: 2 }, null, 5, 'x']) {
        assert.equal(ratioCheck(cell), null, JSON.stringify(cell));
    }
    assert.equal(agrees(-0.6657, -0.6658), true, 'the platform rounds to about four places');
    assert.equal(agrees(0.5, 0.52), false);
    assert.equal(agrees(0.5, 0.5004), true);
});

test('the semantics say each rule once and in words a reader can act on: date, time zone, money, ratio, comparison, rolling vs custom, missing, unit', () => {
    assert.deepEqual(Object.keys(SEMANTICS), ['statisticsDate', 'timezone', 'money', 'ratio', 'comparison', 'windows', 'missing', 'unit']);
    assert.equal(TIMEZONE, 'Asia/Shanghai');
    assert.match(SEMANTICS.timezone, /Asia\/Shanghai/);
    assert.match(SEMANTICS.timezone, /not separated from UTC/, 'the boundary was not separated from UTC by data, and it says so');
    assert.match(SEMANTICS.money, /元/);
    assert.match(SEMANTICS.ratio, /fraction of 1/);
    assert.match(SEMANTICS.comparison, /previous window of the same length/);
    assert.match(SEMANTICS.windows, /custom window is not a rolling window/);
    assert.match(SEMANTICS.missing, /null/);
    assert.match(SEMANTICS.missing, /padding, not a measurement/);
    assert.match(SEMANTICS.unit, /never a guess presented as a unit/);
    assert.throws(() => { SEMANTICS.money = 'x'; }, TypeError, 'frozen');
});

// ── the metric reference generator (tools/extract-metrics.mjs) ──

test('topProps splits an object literal at its top level: nested objects, arrays, strings with commas and braces stay whole', () => {
    assert.deepEqual(topProps('{name:"支付金额",key:"payGmv",type:M.Zn.money,metricId:20}'), [['name', '"支付金额"'], ['key', '"payGmv"'], ['type', 'M.Zn.money'], ['metricId', '20']]);
    assert.deepEqual(topProps('{a:{b:1,c:[1,2]},d:"x,y}",e:f(1,2)}'), [['a', '{b:1,c:[1,2]}'], ['d', '"x,y}"'], ['e', 'f(1,2)']]);
    assert.deepEqual(topProps('{"quoted-key":1,plain:2}'), [['quoted-key', '1'], ['plain', '2']]);
});

test('enclosingObject finds the object literal around a position, strings respected going forward', () => {
    const src = 'var a=1;var t=[{name:"x",key:"payGmv",type:"money"},{name:"y",key:"upr",type:"percent"}];';
    const at = src.indexOf('key:"upr"');
    assert.equal(enclosingObject(src, at), '{name:"y",key:"upr",type:"percent"}');
    assert.equal(enclosingObject('no braces here key:"a"', 10), null);
});

test('declarations: a display type (enum or string) or a metric id beside a key is a metric; a bare `key:` is not; a nested child is its own declaration', () => {
    const src = 'a=[{name:"支付金额",key:"payGmv",type:M.Zn.money,metricId:20,carrier:[{name:"笔记支付金额",key:"notePayGmv",type:M.Zn.money}]},'
        + '{name:"转化率",key:"upr",type:"percent"},{key:"routeKey",path:"/x"},{name:"件数",key:"goods",metricId:7},{key:"weird",type:M.Zn.notAType}];';
    const d = extractDeclarations(src);
    assert.deepEqual(d.map((x) => [x.key, x.type, x.metricId]).sort(), [['goods', null, 7], ['notePayGmv', 'money', null], ['payGmv', 'money', 20], ['upr', 'percent', null]]);
    assert.equal(d.find((x) => x.key === 'payGmv').name, '支付金额');
});

test('declarations: the component library\'s NumberFormatType counts as the page enum (the 店铺主页 cards declare their types with it); a label names the metric', () => {
    const d = extractDeclarations('e=[{key:"directPayGmv",label:"店铺页支付金额",metricId:1723,type:N.NumberFormatType.bigMoney},{key:"visitPayRate",label:"进店支付转化率",type:N.NumberFormatType.percent},{key:"x",type:N.Other.money}]');
    assert.deepEqual(d, [{ key: 'directPayGmv', type: 'bigMoney', name: '店铺页支付金额', metricId: 1723 }, { key: 'visitPayRate', type: 'percent', name: '进店支付转化率', metricId: null }]);
});

test('a key\'s type is what at least 90% of its declarations agree on (bigMoney is money); a key the pages disagree on is not given a type', () => {
    const table = buildTable([
        ...Array.from({ length: 9 }, () => ({ key: 'a', type: 'money', name: '甲', metricId: 1 })), { key: 'a', type: 'bigMoney', name: '甲', metricId: 1 },
        { key: 'b', type: 'money', name: '乙', metricId: null }, { key: 'b', type: 'count', name: '乙', metricId: null },
        { key: 'c', type: 'count', name: null, metricId: 3 }, { key: 'd', type: null, name: '丁', metricId: 4 },
    ]);
    assert.deepEqual(resolveType(table.a), { type: 'money', share: 1, declarations: 10 });
    assert.equal(resolveType(table.b), null);
    assert.deepEqual(resolveType(table.c), { type: 'count', share: 1, declarations: 1 });
    assert.equal(resolveType(table.d), null, 'a metric id alone is no type');
    const ref = buildReference([{ file: 'x.js', text: 'k=[{name:"甲",key:"a",type:M.Zn.money},{name:"乙",key:"b",type:M.Zn.money},{name:"乙",key:"b",type:M.Zn.count}]' }], '2026-09-29T00:00:00.000Z');
    assert.deepEqual(ref.resolved, { a: 'money' });
    assert.deepEqual([ref.files, ref.declarations, ref.app], [1, 3, 'datacenterark']);
    assert.match(ref._note, /do not edit/);
});
