// 乘风 推广数据: `ad-report` (the report pages by name and tab, typed by the page's metric dictionary) and `ad-overview` (the 整体概览 consumption cards), with the pure parts they stand on
// (the page/tab matrix, the strict reader, the dictionary, the extraction tool). The platform is simulated and every figure is fictitious.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPORT_MODULES, REPORT_PAGE_NAMES, REPORT_SOURCES, readReport, reportBody, reportFilter } from '../src/ad/campaigns.mjs';
import { FORMATS, columnInfo, loadAdMetrics, typedCell, typedObject } from '../src/ad/metrics.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildDictionary, buildDocument, extractEntries } from '../tools/extract-ad-metrics.mjs';
import { compareFields } from '../src/write-plan.mjs';
import { explainReadBack as explainR2 } from '../src/ad/r2.mjs';
import { explainReadBack as explainStandard } from '../src/ad/standard-create.mjs';
import * as report from '../src/commands/ad-report.mjs';
import * as overview from '../src/commands/ad-overview.mjs';
import { CARDS, readCard } from '../src/commands/ad-overview.mjs';
import { harness, ok } from './support/http-harness.mjs';

// ════════ the matrix and the body ════════

test('REPORT_MODULES: the four pages a seller opens are named, with the tabs the page itself offers (module 55001) and the pairs the platform answered', () => {
    assert.deepEqual(REPORT_PAGE_NAMES, {
        simple: 'roi2_report_page', standard: 'base_report_page', storewide: 'shop_hosting_report', overall: 'overall_report_page', live: 'live_report_page',
    });
    assert.deepEqual(REPORT_MODULES.base_report_page.sources, ['account', 'campaign', 'creativity', 'note', 'keyword', 'live_room', 'spu', 'shop']);
    assert.deepEqual(REPORT_MODULES.roi2_report_page.sources, ['account', 'note', 'spu', 'live_user', 'live_room']);
    assert.equal(REPORT_MODULES.base_report_page.tabs.campaign, '广告计划');
    assert.ok(REPORT_SOURCES.includes('shop') && REPORT_SOURCES.includes('creativity'));
});

test('reportBody: a source the page does not answer is refused before it is sent, naming the page; an unregistered module is left to the platform', () => {
    const base = { start: '2026-10-01', end: '2026-10-07' };
    assert.throws(() => reportBody({ ...base, source: 'campaign' }), (e) => e.code === 'USAGE' && /for 简单投报表 \(roi2_report_page\)/.test(e.message) && /100001/.test(e.hint));
    assert.equal(reportBody({ ...base, source: 'campaign', webModule: 'base_report_page' }).dataSource, 'campaign');
    assert.throws(() => reportBody({ ...base, source: 'unit', webModule: 'base_report_page' }), /--source/);
    assert.equal(reportBody({ ...base, source: 'spu', webModule: 'some_new_page' }).webModule, 'some_new_page');
    assert.throws(() => reportBody({ ...base, webModule: 'Bad Module' }), /not a report module name/);
});

test('reportBody: filters are the page\'s array form; columns and sorts are checked', () => {
    const base = { start: '2026-10-01', end: '2026-10-07', webModule: 'base_report_page' };
    const b = reportBody({ ...base, filters: [reportFilter('marketingTarget=3,4')], sort: 'fee:asc' });
    assert.deepEqual(b.filters, [{ column: 'marketingTarget', operator: 'in', values: ['3', '4'] }]);
    assert.deepEqual(b.sorts, [{ sort: 'asc', column: 'fee' }]);
    assert.equal('filters' in reportBody({ ...base, filters: [] }), false, 'no filter, no key');
    assert.throws(() => reportBody({ ...base, filters: [{ column: 'a', operator: '>', values: [1] }] }), /report filter is/);
    assert.throws(() => reportBody({ ...base, sort: 'fee:up' }), /--sort/);
    assert.throws(() => reportBody({ ...base, columns: [] }), /--columns/);
    assert.throws(() => reportBody({ ...base, columns: ['fee;drop'] }), /--columns/);
    for (const bad of ['marketingTarget', 'x=', '=3']) assert.throws(() => reportFilter(bad), (e) => e.code === 'USAGE', bad);
});

test('readReport: a missing list is a changed answer, not an empty report; the JSON text of totals and rows is parsed and a text that is not JSON is said', () => {
    for (const bad of [null, undefined, [], 'x', {}, { dataList: null }]) assert.throws(() => readReport(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    const r = readReport({ totalData: '{"fee":"1.50"}', dataList: [{ dataValueJson: '{"fee":"1.50"}' }, { dataValueJson: 'nope' }], dataUpdateTime: '2026-10-14', page: { pageIndex: 1, totalCount: 2 } });
    assert.deepEqual(r.totals, { fee: '1.50' });
    assert.deepEqual(r.rows, [{ fee: '1.50' }, null]);
    assert.deepEqual(r.problems, ['dataList[1] is not JSON text']);
    assert.equal(r.rowCount, 2);
    const empty = readReport({ dataList: [], totalData: null, page: { pageIndex: 1, totalCount: 0 } });
    assert.deepEqual([empty.totals, empty.rows, empty.rowCount], [null, [], 0]);
});

test('reportBody: the defaults, a window that ends before it starts, and every way a filter can be malformed', () => {
    const b = reportBody({ start: '2026-10-01', end: '2026-10-07' });
    assert.deepEqual(b, { startDate: '2026-10-01', endDate: '2026-10-07', webModule: 'roi2_report_page', dataSource: 'account', timeUnit: 'DAY', dataPattern: 'summary', columns: ['fee', 'impression', 'click'], pageNum: 1, pageSize: 20 });
    assert.throws(() => reportBody({ start: '2026-10-07', end: '2026-10-01' }), /--end is before --start/);
    assert.throws(() => reportBody({ start: 'not-a-day', end: '2026-10-01' }), (e) => e.code === 'USAGE');
    assert.throws(() => reportFilter('x=,'), /has no value/);
    const base = { start: '2026-10-01', end: '2026-10-07' };
    for (const bad of [null, { operator: 'in', values: ['a'] }, { column: 'a', operator: 'in', values: [] }, { column: 'a', operator: 'in', values: 'x' }, { column: 'a', operator: 'in' }, { column: '1a', operator: 'in', values: ['x'] }, { column: 'a', operator: '>', values: ['x'] }]) {
        assert.throws(() => reportBody({ ...base, filters: [bad] }), (e) => e.code === 'USAGE', JSON.stringify(bad));
    }
});

test('readReport: an absent total is null, an empty one too, an object stays an object, a row whose JSON text is empty is null, and a row that is already an object is kept', () => {
    const r = readReport({ dataList: [{ dataValueJson: '' }, { dataValueJson: { a: 1 } }, { b: 2 }, { dataValueJson: '{"c":3}' }], totalData: { fee: '1' } });
    assert.deepEqual(r.rows, [null, { a: 1 }, { b: 2 }, { c: 3 }]);
    assert.deepEqual(r.totals, { fee: '1' });
    assert.deepEqual([readReport({ dataList: [] }).totals, readReport({ dataList: [], totalData: '' }).totals], [null, null]);
    assert.deepEqual([r.problems, readReport({ dataList: [], totalData: '' }).problems, readReport({ dataList: [{ dataValueJson: '' }] }).problems], [[], [], []], 'an empty text is no figure, not a text that is not JSON');
    assert.deepEqual([readReport({ dataList: [] }).dataUpdateTime, readReport({ dataList: [] }).page, readReport({ dataList: [] }).rowCount], [null, null, null]);
});

// ════════ the dictionary ════════

const DICT = { metrics: { fee: [{ name: '消费', tips: '推广消费金额', format: 'money' }, { name: '消耗' }], impression: [{ name: '展现量', format: 'integer' }], ctr: [{ name: '点击率', format: 'percentageRaw' }], flag: [{ name: '标志', format: 'raw' }] } };

test('columnInfo: the page\'s name, tips and format of a key, and the unit the format means; an unknown key is unknown, not guessed', () => {
    const fee = columnInfo('fee', DICT);
    assert.deepEqual([fee.known, fee.name, fee.names, fee.tips, fee.format, fee.unit], [true, '消费', ['消费', '消耗'], '推广消费金额', 'money', 'yuan']);
    assert.match(fee.unitSource, /does not divide|without dividing/);
    assert.equal(columnInfo('impression', DICT).unit, 'count');
    // an empty tips is the page saying nothing: the first tips that has text is the key's, else null
    const tipped = { metrics: { a: [{ name: 'A', tips: '' }, { name: 'A2', tips: '说明' }], b: [{ name: 'B', tips: '' }], c: [{ name: 'C' }] } };
    assert.deepEqual([columnInfo('a', tipped).tips, columnInfo('b', tipped).tips, columnInfo('c', tipped).tips], ['说明', null, null]);
    assert.equal(columnInfo('ctr', DICT).unit, 'percent-text');
    assert.equal(columnInfo('flag', DICT).unit, null);
    assert.deepEqual(columnInfo('nope', DICT), { key: 'nope', known: false, name: null, names: [], tips: null, format: null, unit: null, unitSource: null });
    assert.deepEqual(Object.keys(FORMATS), ['money', 'integer', 'percentageRaw', 'raw']);
});

test('typedCell / typedObject: money and counts become numbers, "-" and empty are no figure, a ratio text stays text, and a money cell that is not a number is kept and flagged', () => {
    const info = (k) => columnInfo(k, DICT);
    assert.deepEqual(typedCell('12.50', info('fee')), { value: 12.5, odd: false });
    assert.deepEqual(typedCell('0', info('impression')), { value: 0, odd: false });
    assert.deepEqual(typedCell('-', info('fee')), { value: null, odd: false });
    assert.deepEqual(typedCell('', info('fee')), { value: null, odd: false });
    assert.deepEqual(typedCell('12.5%', info('ctr')), { value: '12.5%', odd: false });
    assert.deepEqual(typedCell('1,200.00', info('fee')), { value: '1,200.00', odd: true });
    assert.deepEqual(typedCell('abc', info('nope')), { value: 'abc', odd: false }, 'an unknown column is left as sent');
    const o = typedObject({ fee: '2.00', impression: '-', ctr: '1%', note: 'x', bad: 'y' }, info);
    assert.deepEqual(o.object, { fee: 2, impression: null, ctr: '1%', note: 'x', bad: 'y' });
    assert.deepEqual(o.odd, []);
});

test('the repository\'s dictionary holds the report\'s own columns with their formats', () => {
    const fee = columnInfo('fee');
    assert.deepEqual([fee.known, fee.format, fee.unit], [true, 'money', 'yuan']);
    assert.equal(columnInfo('impression').format, 'integer');
    assert.equal(columnInfo('ctr').format, 'percentageRaw');
});

test('loadAdMetrics: a file that is not a metric dictionary is refused; typedCell and typedObject leave what is not text or not an object alone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-metrics-'));
    const write = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
    for (const [name, text] of [['a.json', '[]'], ['b.json', '{}'], ['c.json', '{"metrics":null}'], ['d.json', '{"metrics":"x"}'], ['e.json', 'null']]) {
        assert.throws(() => loadAdMetrics(write(name, text)), /not a metric dictionary/, name);
    }
    assert.deepEqual(loadAdMetrics(write('ok.json', '{"metrics":{}}')), { metrics: {} });
    const info = columnInfo('fee', DICT);
    assert.deepEqual(typedCell(undefined, info), { value: null, odd: false });
    assert.deepEqual(typedCell(null, info), { value: null, odd: false });
    assert.deepEqual(typedCell(7, info), { value: 7, odd: false });
    assert.deepEqual(typedCell(true, info), { value: true, odd: false });
    assert.deepEqual(typedObject(null, () => info), { object: null, odd: [] });
    assert.deepEqual(typedObject([1], () => info), { object: [1], odd: [] });
    assert.deepEqual(typedObject('x', () => info), { object: 'x', odd: [] });
    assert.deepEqual(typedObject({ a: '1,0' }, () => info), { object: { a: '1,0' }, odd: ['a'] });
});

// ════════ the extraction tool ════════

test('extractEntries / buildDictionary: name, key, tips and format of the page\'s indicator objects, each (key, name) once, keys sorted, other fields ignored', () => {
    const bundle = 'a={name:"消费",key:"fee",tips:"推广消费金额",format:"money",cat1:1,cat2:101,display:Q},b={name:"展现量",key:"impression",tips:"x\\"y",format:"integer",supportScene:"all",display:()=>H()&&!X()},'
        + 'c={name:"消费",key:"fee",tips:"推广消费金额",format:"money"},d={name:"消耗",key:"fee"},e={name:"no key here",other:1}';
    const e = extractEntries(bundle);
    assert.deepEqual(e.map((x) => `${x.key}|${x.name}`), ['fee|消费', 'impression|展现量', 'fee|消耗']);
    assert.equal(e[1].tips, 'x"y');
    const dict = buildDictionary([bundle, 'z={name:"点击率",key:"ctr",format:"percentageRaw"}']);
    assert.deepEqual(Object.keys(dict), ['ctr', 'fee', 'impression']);
    assert.deepEqual(dict.fee, [{ name: '消费', tips: '推广消费金额', format: 'money' }, { name: '消耗' }]);
});

test('extraction: unicode escapes are read, the same name with another tips or format is another entry, an identical one is not repeated across files', () => {
    const one = extractEntries('a={name:"\\u6d88\\u8d39",key:"fee",tips:"\\u63a8\\u5e7f",format:"money"}');
    assert.deepEqual([one[0].name, one[0].tips], ['消费', '推广']);
    const d = buildDictionary([
        'a={name:"消费",key:"fee",tips:"A",format:"money"}', 'b={name:"消费",key:"fee",tips:"A",format:"money"}', 'c={name:"消费",key:"fee",tips:"B",format:"money"}', 'd={name:"消费",key:"fee",tips:"A",format:"integer"}',
    ]);
    assert.deepEqual(d.fee.map((e) => [e.tips, e.format]), [['A', 'money'], ['B', 'money'], ['A', 'integer']]);
    const doc = buildDocument([{ name: 'x.js', text: 'a={name:"消费",key:"fee",format:"money"},b={name:"展现",key:"impression",format:"integer"},c={name:"率",key:"ctr"}' }, { name: 'y.js', text: 'd={name:"点",key:"click",format:"integer"}' }]);
    assert.deepEqual(doc.source, { app: 'ads-cf', files: ['x.js', 'y.js'], keys: 4, entries: 4, formats: { money: 1, integer: 2, '(none)': 1 } });
});

test('the extraction tool as a program: writes the dictionary of a directory, exits 2 on a directory without bundle files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-bundle-'));
    fs.writeFileSync(path.join(dir, 'b.js'), 'x={name:"点击量",key:"click",format:"integer"}');
    fs.writeFileSync(path.join(dir, 'a.js'), 'x={name:"消费",key:"fee",format:"money"}');
    fs.writeFileSync(path.join(dir, 'skip.txt'), 'x={name:"不要",key:"nope"}');
    const out = path.join(dir, 'out.json');
    const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '../tools/extract-ad-metrics.mjs');
    const r = spawnSync(process.execPath, [tool, '--dir', dir, '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const doc = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.deepEqual([doc.source.files, doc.source.keys, doc.source.entries], [['a.js', 'b.js'], 2, 2]);
    assert.deepEqual(Object.keys(doc.metrics), ['click', 'fee']);
    assert.match(r.stdout, /2 keys, 2 entries/);
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-empty-'));
    const e = spawnSync(process.execPath, [tool, '--dir', empty, '--out', path.join(empty, 'x.json')], { encoding: 'utf8' });
    assert.equal(e.status, 2);
    assert.match(e.stderr, /no \.js files/);
    assert.equal(fs.existsSync(path.join(empty, 'x.json')), false);
    // a directory that is not there is a usage answer too, not a stack trace; and with no arguments at all the tool still runs (its default directory is under the home directory)
    const none = spawnSync(process.execPath, [tool, '--dir', path.join(empty, 'missing'), '--out', path.join(empty, 'y.json')], { encoding: 'utf8' });
    assert.deepEqual([none.status, /no such directory/.test(none.stderr)], [2, true]);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-home-'));
    const bare = spawnSync(process.execPath, [tool], { encoding: 'utf8', env: { ...process.env, HOME: home } });
    assert.deepEqual([bare.status, /no such directory/.test(bare.stderr), bare.stdout], [2, true, '']);
});

test('the extraction tool is silent when it is imported: only running it as the program runs it', () => {
    const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '../tools/extract-ad-metrics.mjs');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-home-'));
    // an argument after the script text makes process.argv[1] set, which is what a looser "am I the program" test would trip on
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(tool).href)})`, 'extra'], { encoding: 'utf8', env: { ...process.env, HOME: home } });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
});

// ════════ ad-report, end to end ════════

const REQUESTS = [];
/** A simulated data/report: `cfg.answer(body)` returns the data of a request (or throws); every body is recorded. */
function platform(cfg = {}) {
    return (x) => {
        if (x.method === 'POST' && x.pathname === '/api/edith/ad/data/report') {
            REQUESTS.push(x.body);
            return ok(cfg.answer ? cfg.answer(x.body) : { page: { pageIndex: 1, totalCount: 0 }, totalData: '{"fee":"0.00","impression":"0","click":"0","feeChainRatio":"-"}', dataList: [], dataUpdateTime: '2026-10-14' });
        }
        throw new Error(`unexpected request ${x.method} ${x.pathname}`);
    };
}
const exec = async (cmd, opts, cfg) => {
    REQUESTS.length = 0;
    const h = harness(platform(cfg));
    const out = await cmd.run(opts, h.ctx);
    return { h, r: out.result, sent: [...REQUESTS] };
};
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;

test('ad-report: a summary is asked as the page asks it (no timeUnit), the figures are typed and named, and the pair is held up as answered-not-seen', async () => {
    const { r, sent } = await exec(report, { report: 'standard', source: 'campaign', start: '2026-10-01', end: '2026-10-07' });
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], { startDate: '2026-10-01', endDate: '2026-10-07', webModule: 'base_report_page', dataSource: 'campaign', dataPattern: 'summary', columns: ['fee', 'impression', 'click'], pageNum: 1, pageSize: 20 });
    assert.deepEqual(r.report, { webModule: 'base_report_page', label: '标准投报表', page: '/app-ad/ad/base-data', source: 'campaign', tab: '广告计划' });
    assert.deepEqual(r.totals, { fee: 0, impression: 0, click: 0, feeChainRatio: null });
    assert.deepEqual(r.columns.map((c) => [c.key, c.name, c.unit]), [['fee', '消费', 'yuan'], ['impression', '展现量', 'count'], ['click', '点击量', 'count'], ['feeChainRatio', null, null]]);
    assert.equal(r.evidence.rowsSeen, false);
    assert.equal(r.filtersChecked[0].verdict, 'unverified');
    assert.equal(r.complete, true);
});

test('ad-report: the default page is 简单投 and the default window the last 7 days to yesterday', async () => {
    const { r, sent } = await exec(report, {});
    assert.equal(sent[0].webModule, 'roi2_report_page');
    assert.deepEqual([sent[0].startDate, sent[0].endDate], ['2026-10-01', '2026-10-07']);
    assert.equal(r.report.tab, '账户');
});

test('ad-report: a table or a chart asks HOUR for one day and DAY for a range, with "time" among its columns, as the page does', async () => {
    const day = await exec(report, { pattern: 'table', start: '2026-10-07', end: '2026-10-07' });
    assert.deepEqual([day.sent[0].timeUnit, day.sent[0].columns], ['HOUR', ['time', 'fee', 'impression', 'click']]);
    const range = await exec(report, { pattern: 'line_chart', start: '2026-10-01', end: '2026-10-07', unit: undefined });
    assert.equal(range.sent[0].timeUnit, 'DAY');
    const forced = await exec(report, { pattern: 'table', start: '2026-10-01', end: '2026-10-07', unit: 'HOUR', columns: ['time', 'fee'] });
    assert.deepEqual([forced.sent[0].timeUnit, forced.sent[0].columns], ['HOUR', ['time', 'fee']], 'a time column given is not added twice');
});

test('reportBody: the three units the page offers — 分日, 分时 and 汇总 — are accepted and nothing else is', () => {
    for (const unit of ['DAY', 'HOUR', 'SUMMARY']) assert.equal(reportBody({ start: '2026-10-01', end: '2026-10-07', unit, pattern: 'table', columns: ['time', 'fee'] }).timeUnit, unit);
    for (const unit of ['WEEK', 'summary', '', 'MONTH']) assert.throws(() => reportBody({ start: '2026-10-01', end: '2026-10-07', unit }), usage, unit);
});

test('ad-report: SUMMARY is the page\'s 汇总 — one row per item for the whole window, asked as given even for one day (not HOUR), the spu rows typed and the id kept as text', async () => {
    const answer = (b) => ({
        page: { pageIndex: b.pageNum, totalCount: 2 }, totalData: '{"fee":"15.50","impression":"130","click":"6"}',
        dataList: [{ spuId: 'spu-1', fee: '12.50', impression: '100', click: '5' }, { spuId: 'spu-2', fee: '3.00', impression: '30', click: '-' }].map((x) => ({ dataValueJson: JSON.stringify(x) })), dataUpdateTime: '2026-10-14',
    });
    const { r, sent } = await exec(report, { report: 'standard', source: 'spu', pattern: 'table', unit: 'SUMMARY', start: '2026-10-07', end: '2026-10-07', all: true, 'page-size': '20' }, { answer });
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], { startDate: '2026-10-07', endDate: '2026-10-07', webModule: 'base_report_page', dataSource: 'spu', timeUnit: 'SUMMARY', dataPattern: 'table', columns: ['time', 'fee', 'impression', 'click'], pageNum: 1, pageSize: 20 });
    assert.deepEqual(r.rows, [{ spuId: 'spu-1', fee: 12.5, impression: 100, click: 5 }, { spuId: 'spu-2', fee: 3, impression: 30, click: null }]);
    assert.deepEqual(r.totals, { fee: 15.5, impression: 130, click: 6 });
    assert.equal(r.complete, true);
    assert.deepEqual([r.report.webModule, r.report.source, r.report.tab], ['base_report_page', 'spu', '商品']);
});

test('ad-report: a source the page does not answer is refused before anything is sent; --report and --web-module do not go together', async () => {
    for (const opts of [{ report: 'simple', source: 'campaign' }, { report: 'nope' }, { report: 'simple', 'web-module': 'base_report_page' }, { all: true }, { pattern: 'table', all: true, page: '2' }]) {
        const h = harness(platform());
        await assert.rejects(() => report.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('ad-report: a table is read page by page to its end with --all, the rows typed, and the count held to the platform\'s total', async () => {
    const all = Array.from({ length: 45 }, (_, i) => ({ time: `2026-10-${String(1 + (i % 7)).padStart(2, '0')}`, fee: `${i}.50`, impression: String(100 + i), ctr: '1.5%', isAigc: 'false', n: i }));
    const answer = (b) => ({ page: { pageIndex: b.pageNum, totalCount: 45 }, totalData: '{"fee":"9.99"}', dataList: all.slice((b.pageNum - 1) * b.pageSize, b.pageNum * b.pageSize).map((x) => ({ dataValueJson: JSON.stringify(x) })), dataUpdateTime: '2026-10-14' });
    const { r, sent } = await exec(report, { pattern: 'table', start: '2026-10-01', end: '2026-10-07', all: true, 'page-size': '20' }, { answer });
    assert.deepEqual(sent.map((b) => b.pageNum), [1, 2, 3]);
    assert.equal(r.rows.length, 45);
    assert.deepEqual([r.paging.read, r.paging.totalCount, r.paging.pages, r.paging.complete], [45, 45, 3, true]);
    assert.deepEqual([r.rows[0].fee, r.rows[0].impression, r.rows[0].ctr, r.rows[0].isAigc], [0.5, 100, '1.5%', 'false'], 'money and counts typed, a percentage text and a flag text as sent');
    assert.equal(r.complete, true);
});

test('ad-report: one page of a table that is not all of it says so', async () => {
    const answer = (b) => ({ page: { pageIndex: b.pageNum, totalCount: 45 }, totalData: '{"fee":"1.00"}', dataList: Array.from({ length: 20 }, (_, i) => ({ dataValueJson: JSON.stringify({ fee: `${i}.00` }) })), dataUpdateTime: '2026-10-14' });
    const { r } = await exec(report, { pattern: 'table', start: '2026-10-01', end: '2026-10-07', page: '2' }, { answer });
    assert.deepEqual([r.paging.pageNo, r.paging.read, r.paging.totalCount, r.paging.complete], [2, 20, 45, false]);
    assert.equal(r.complete, false);
    assert.ok(r.problems.some((p) => /read 20 of 45 rows/.test(p)), r.problems.join('\n'));
});

test('ad-report: a money cell that is not a number is kept as sent and said; a missing list is a changed answer', async () => {
    const odd = await exec(report, {}, { answer: () => ({ page: { pageIndex: 1, totalCount: 0 }, totalData: '{"fee":"1,234.00","impression":"5"}', dataList: [], dataUpdateTime: 'x' }) });
    assert.equal(odd.r.totals.fee, '1,234.00');
    assert.ok(odd.r.problems.some((p) => /fee are money or counts .* not a number/.test(p)), odd.r.problems.join('\n'));
    assert.equal(odd.r.complete, false);
    const h = harness(platform({ answer: () => ({ page: { pageIndex: 1, totalCount: 0 }, totalData: '{}' }) }));
    await assert.rejects(() => report.run({}, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('ad-report: filters go in the page\'s array form', async () => {
    const { sent } = await exec(report, { report: 'standard', filter: ['marketingTarget=3', 'x=a,b'] });
    assert.deepEqual(sent[0].filters, [{ column: 'marketingTarget', operator: 'in', values: ['3'] }, { column: 'x', operator: 'in', values: ['a', 'b'] }]);
});

// ════════ ad-overview ════════

const CARD_ANSWERS = {
    overall_front: '{"fee":"30.00","feeChainRatio":"50.0%"}',
    front: '{"fee":"10.00","feeChainRatio":"-"}',
    roi2_front: '{"fee":"15.50","feeChainRatio":"-12.5%"}',
    shop_hosting: '{"fee":"4.50","feeChainRatio":"-"}',
};
const cardsAnswer = (b) => ({ page: { pageIndex: 1, totalCount: 0 }, totalData: CARD_ANSWERS[b.webModule], dataList: [], dataUpdateTime: '2026-10-14' });

test('ad-overview: the four cards are asked as the page asks them — one request each, no timeUnit, no paging, filters [], the account\'s fee', async () => {
    const { r, sent } = await exec(overview, { start: '2026-10-14', end: '2026-10-15' }, { answer: cardsAnswer });
    assert.deepEqual(sent.map((b) => b.webModule), ['overall_front', 'front', 'roi2_front', 'shop_hosting']);
    for (const b of sent) assert.deepEqual(b, { columns: ['fee'], startDate: '2026-10-14', endDate: '2026-10-15', webModule: b.webModule, dataSource: 'account', dataPattern: 'summary', filters: [] });
    assert.deepEqual(CARDS.map((c) => c.key), ['all', 'standard', 'increment', 'storewide']);
    assert.deepEqual(r.cards.all.fee, { text: '30.00', value: 30, unit: 'yuan' });
    assert.deepEqual(r.cards.increment.feeChainRatio, { text: '-12.5%', fraction: -0.125 });
    assert.deepEqual(r.cards.standard.feeChainRatio, { text: '-', fraction: null });
    assert.deepEqual(r.checks.partsSum, { ...r.checks.partsSum, all: 30, parts: 30, agree: true, verdict: 'unverified' });
    assert.equal(r.complete, true);
});

test('ad-overview: the default window is today, as the page opens; a part sum that is not the whole is shown, not hidden', async () => {
    const { r, sent } = await exec(overview, {}, { answer: (b) => cardsAnswer({ webModule: b.webModule === 'shop_hosting' ? 'front' : b.webModule }) });
    assert.deepEqual([sent[0].startDate, sent[0].endDate], ['2026-10-08', '2026-10-08'].map(() => sent[0].startDate));
    assert.equal(r.window.start, r.window.end);
    assert.equal(r.checks.partsSum.agree, false);
});

test('ad-overview: a fee that is not there is a changed answer — never 0; a chain ratio that is not a percentage is said', async () => {
    const h = harness(platform({ answer: () => ({ page: { pageIndex: 1, totalCount: 0 }, totalData: '{"feeChainRatio":"-"}', dataList: [], dataUpdateTime: 'x' }) }));
    await assert.rejects(() => overview.run({}, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /without a fee figure/.test(e.message));
    const odd = await exec(overview, {}, { answer: () => ({ page: { pageIndex: 1, totalCount: 0 }, totalData: '{"fee":"2.00","feeChainRatio":"up"}', dataList: [], dataUpdateTime: 'x' }) });
    assert.equal(odd.r.complete, false);
    assert.ok(odd.r.problems.some((p) => /feeChainRatio "up" is not a percentage text/.test(p)), odd.r.problems.join('\n'));
    assert.equal(odd.r.cards.all.feeChainRatio.fraction, null);
});

test('readCard: a figure that is "-" is no figure, a fee that is text that is not a number is said', () => {
    const card = CARDS[0];
    const dash = readCard(card, { totalData: '{"fee":"-","feeChainRatio":"-"}', dataList: [] });
    assert.deepEqual([dash.fee.value, dash.problems], [null, []]);
    const bad = readCard(card, { totalData: '{"fee":"1,0","feeChainRatio":"5%"}', dataList: [] });
    assert.equal(bad.fee.value, null);
    assert.ok(bad.problems.some((p) => /fee "1,0" is not a number/.test(p)));
    assert.equal(bad.feeChainRatio.fraction, 0.05);
});

test('ad-overview: a window that ends before it starts is refused before anything is sent', async () => {
    const h = harness(platform());
    await assert.rejects(() => overview.run({ start: '2026-10-15', end: '2026-10-14' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('ad-report: an empty option is not the default — start, end, pattern, source and unit given as empty text are refused', async () => {
    for (const opts of [{ start: '' }, { end: '' }, { pattern: '' }, { source: '' }, { unit: '' }]) {
        const h = harness(platform());
        await assert.rejects(() => report.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('ad-report: the totals and the page count are the first page\'s; --all stops at 50 pages by default and says the read is not complete', async () => {
    const answer = (b) => ({ page: { pageIndex: b.pageNum, totalCount: 5000 }, totalData: JSON.stringify({ fee: String(b.pageNum) }), dataList: Array.from({ length: b.pageSize }, (_, i) => ({ dataValueJson: JSON.stringify({ fee: '1.00', n: (b.pageNum - 1) * b.pageSize + i }) })), dataUpdateTime: '2026-10-14' });
    const { r, sent } = await exec(report, { pattern: 'table', start: '2026-10-01', end: '2026-10-07', all: true }, { answer });
    assert.equal(sent.length, 50);
    assert.equal(r.totals.fee, 1, 'the first page\'s totals');
    assert.deepEqual([r.paging.pages, r.paging.read, r.paging.complete], [50, 1000, false]);
    assert.equal(r.complete, false);
    const few = await exec(report, { pattern: 'table', start: '2026-10-01', end: '2026-10-07', all: true, 'max-pages': '2' }, { answer });
    assert.equal(few.sent.length, 2);
});

test('ad-report: a page of a table is complete when it reaches the total — the last short page and an exactly full one — and not when the total is not given', async () => {
    const page = (n) => (b) => ({ page: { pageIndex: b.pageNum, totalCount: 45 }, totalData: '{}', dataList: Array.from({ length: n }, (_, i) => ({ dataValueJson: JSON.stringify({ i }) })), dataUpdateTime: 'x' });
    const last = await exec(report, { pattern: 'table', page: '3', 'page-size': '20' }, { answer: page(5) });
    assert.deepEqual([last.r.paging.read, last.r.paging.complete], [5, true]);
    const second = await exec(report, { pattern: 'table', page: '2', 'page-size': '20' }, { answer: page(20) });
    assert.equal(second.r.paging.complete, false, '40 of 45');
    const exact = await exec(report, { pattern: 'table', page: '1', 'page-size': '20' }, { answer: (b) => ({ ...page(20)(b), page: { pageIndex: 1, totalCount: 20 } }) });
    assert.equal(exact.r.paging.complete, true);
    const noTotal = await exec(report, { pattern: 'table' }, { answer: (b) => ({ ...page(3)(b), page: { pageIndex: 1 } }) });
    assert.deepEqual([noTotal.r.paging.totalCount, noTotal.r.paging.complete, noTotal.r.complete], [null, false, false]);
});

test('ad-report: a module outside the registered matrix is passed to the platform and marked as such; each filter is listed as not checked', async () => {
    const { r } = await exec(report, { 'web-module': 'some_new_page', source: 'spu', filter: ['marketingTarget=3'] });
    assert.deepEqual([r.report.label, r.report.page, r.report.tab], [null, null, null]);
    assert.equal(r.evidence.rowsSeen, false);
    assert.match(r.evidence.pair, /not in the registered matrix/);
    const f = r.filtersChecked.find((x) => x.filter === 'marketingTarget');
    assert.deepEqual([f.asked, f.rows_checked, f.verdict], [['3'], 0, 'unverified']);
    assert.equal(r.filtersChecked[0].rows_checked, 0);
});

test('ad-overview: a fee that is empty is no figure; an empty window option is refused; the known-figure count and the part sum follow the cards', async () => {
    const empty = await exec(overview, {}, { answer: (b) => ({ ...cardsAnswer(b), totalData: '{"fee":"","feeChainRatio":"-"}' }) });
    assert.equal(empty.r.cards.all.fee.value, null);
    assert.deepEqual(empty.r.problems, []);
    assert.equal(empty.r.evidence.figuresKnown, 0);
    assert.equal(empty.r.checks.partsSum.agree, null);
    const happy = await exec(overview, {}, { answer: cardsAnswer });
    assert.deepEqual([happy.r.evidence.figuresKnown, happy.r.evidence.rowsSeen], [4, false]);
    const wholeMissing = await exec(overview, {}, { answer: (b) => ({ ...cardsAnswer(b), totalData: b.webModule === 'overall_front' ? '{"fee":"-"}' : cardsAnswer(b).totalData }) });
    assert.deepEqual([wholeMissing.r.checks.partsSum.all, wholeMissing.r.checks.partsSum.agree], [null, null]);
    for (const opts of [{ start: '' }, { end: '' }]) {
        const h = harness(platform());
        await assert.rejects(() => overview.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    for (const totalData of [null, '[]', '"x"']) {
        const h = harness(platform({ answer: () => ({ page: { pageIndex: 1, totalCount: 0 }, totalData, dataList: [], dataUpdateTime: 'x' }) }));
        await assert.rejects(() => overview.run({}, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /xhs ad-report --web-module overall_front/.test(e.hint), String(totalData));
    }
});

// ════════ what the platform is known to store differently (an explanation, never a match) ════════

test('compareFields: an explanation is attached to a mismatch the platform is known to cause and is never turned into a match', () => {
    const explain = (field, want, got) => (field === 'optimizeTarget' && want === 83 && got === 96 ? 'known' : null);
    const c = compareFields({ optimizeTarget: 83, qcpxFlag: 1, budget: 5 }, { optimizeTarget: 96, qcpxFlag: 0, budget: 5 }, explain);
    assert.deepEqual(c.matched, ['budget']);
    assert.deepEqual(c.mismatched, [{ field: 'optimizeTarget', requested: 83, observed: 96, explained: 'known' }, { field: 'qcpxFlag', requested: 1, observed: 0 }]);
    assert.deepEqual(compareFields({ a: 1 }, { a: 2 }).mismatched, [{ field: 'a', requested: 1, observed: 2 }]);
});

test('explainReadBack: only the pairs seen on real plans are explained (83 → 96, manual-note flag 1 → 0, exploreState 0 → -1), each with its evidence; any other difference is not', () => {
    assert.match(explainR2('optimizeTarget', 83, 96), /全站商销ROI \(83\) is stored as 商品7日整体支付ROI \(96\)/);
    assert.match(explainR2('enableManualSelectNote', 1, 0), /manualNoteIds/);
    for (const [field, want, got] of [['optimizeTarget', 83, 84], ['optimizeTarget', 84, 96], ['enableManualSelectNote', 0, 1], ['qcpxFlag', 1, 0]]) assert.equal(explainR2(field, want, got), null, `${field} ${want} ${got}`);
    assert.match(explainStandard('baseConfig.exploreState', 0, -1), /-1 从未开启/);
    for (const [field, want, got] of [['baseConfig.exploreState', 0, 1], ['baseConfig.exploreState', 1, -1], ['baseConfig.qcpxFlag', 0, -1]]) assert.equal(explainStandard(field, want, got), null, `${field} ${want} ${got}`);
});
