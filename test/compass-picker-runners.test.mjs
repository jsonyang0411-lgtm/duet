// The shared runners of the 罗盘 read commands (analysis-common.mjs runRead / runList / runParts, market-common.mjs runWindowList / runRankBoard) take their window from the page's date picker
// when the command's spec names one (`spec.picker`: { biz, path }): the picker's configuration is read FIRST and ALONE on the run's transport, one note on stderr says so when the window does not end
// yesterday, and only then are the command's own requests built and sent. A spec without a picker behaves exactly as before (the clock). Tested here with made-up specs; the commands that name a
// picker have their own tests (compass-trade, compass-service-detail, compass-product). The platform is a stand-in; every date, id and figure is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usageError } from '../src/errors.mjs';
import { READ_HELP, READ_OPTIONS, needObject, runList, runParts, runRead } from '../src/commands/compass/analysis-common.mjs';
import { windowQuery } from '../src/commands/compass/common.mjs';
import { runRankBoard, runWindowList } from '../src/commands/compass/market-common.mjs';
import { readMatrix } from './compass-analysis-harness.mjs';
import {
    LATEST_EARLY, LATEST_YESTERDAY, NOW, RANGE, RANGE_LIVE_RANK, RANGE_V3, assertConfigRequest, configFailures, datesOfQuery, isConfig, pathOf, pathsOf, pickerConfig, withPickerConfig,
} from './compass-picker-fixtures.mjs';

const PICKER = { biz: 'shop_example_picker', path: '/shop/example-page' };
const ONE = '/compass_api/probe/one';
const TWO = '/compass_api/probe/two';
const LIST = '/compass_api/probe/list';
const CATEGORIES = '/compass_api/config_center/category/cate_list';

/** A recording fake transport (the shape of the test files') with the picker's configuration answered by the wrapper. */
function platform(handler, config = {}) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    const fake = {
        sent, box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {}, headerNames: [] };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
    return withPickerConfig(fake, config);
}

/** Runs `fn(opts, ctx)` with the fake as the run's transport; every transport the run made is closed again by the time it ends, however it ends. */
async function go(fn, fake, opts = {}) {
    const notes = [];
    fake.notes = notes; // the live list of the run's notes, for a stand-in that is asked a question while the run is going on
    const ctx = { env: {}, note: (m) => notes.push(m), now: NOW, makeTransport: fake.make, transports: [] };
    let out = null;
    let error = null;
    try {
        out = await fn(opts, ctx);
    } catch (e) {
        error = e;
    }
    assert.equal(fake.box.closed, fake.box.made, 'every transport the run made is closed again');
    return { out, error, notes };
}

const probe = () => ({ st: 0, msg: '', data: 'ok' });
const readSpec = (extra = {}) => ({
    command: 'probe', label: '测试读', path: ONE, window: 'last7', picker: PICKER,
    query: (w) => ({ ...windowQuery(w), activity_id: '' }),
    read: (json, w) => ({ got: json.data, seenBy: [w.begin, w.end] }),
    ...extra,
});

// ---- runRead -------------------------------------------------------------------------------------------------------------------

test('runRead with a picker: the configuration first and alone (the picker\'s own request), then the command\'s request with the dates the configuration gives — not yesterday\'s', async () => {
    const fake = platform(probe, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go((opts, ctx) => runRead(opts, ctx, readSpec()), fake);
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(pathsOf(fake.order.slice(0, 2)), [RANGE, ONE], 'the configuration, then the request');
    assertConfigRequest(fake.order[0], PICKER);
    assert.equal(fake.configs.length, 1);
    const q = Object.fromEntries(new URL(fake.sent.at(-1).url).searchParams);
    assert.deepEqual(q, { begin_date: '2026/09/21 00:00:00', end_date: '2026/09/27 00:00:00', date_type: '21', activity_id: '' });
    assert.deepEqual(r.out.result.seenBy, ['2026-09-21', '2026-09-27'], 'read() is handed the same window');
    assert.deepEqual(r.out.result.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual(r.notes, ['[WINDOW_NOT_YESTERDAY] 测试读: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet']);
});

test('runRead with a picker whose last day with data is yesterday: the request is the clock\'s, no note, endsYesterday true; --raw keeps the answer', async () => {
    const fake = platform(probe, { config: pickerConfig({ latest: LATEST_YESTERDAY }) });
    const r = await go((opts, ctx) => runRead(opts, ctx, readSpec()), fake);
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(Object.fromEntries(new URL(fake.sent[0].url).searchParams), { begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '' });
    assert.deepEqual(r.out.result.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.deepEqual(r.notes, []);
    const raw = await go((opts, ctx) => runRead(opts, ctx, readSpec()), platform(probe), { raw: true });
    assert.equal(raw.error, null);
    assert.equal(raw.out.result.response.data, 'ok');
    assert.equal(raw.out.result.window.endsYesterday, true);
});

test('runRead: each window kind takes its own date type from the configuration (yesterday 20, last7 21, last30 23)', async () => {
    const early = pickerConfig({ latest: LATEST_EARLY });
    for (const [kind, dateType, begin, from] of [['yesterday', '20', '2026-09-27', 'max_date'], ['last7', '21', '2026-09-21', 'data_range_map 21'], ['last30', '23', '2026-08-29', 'data_range_map 23']]) {
        const fake = platform(probe, { config: early });
        const r = await go((opts, ctx) => runRead(opts, ctx, readSpec({ window: kind })), fake);
        assert.equal(r.error, null, `${kind}: ${r.error}`);
        const q = Object.fromEntries(new URL(fake.sent[0].url).searchParams);
        assert.deepEqual([q.date_type, q.begin_date, q.end_date], [dateType, `${begin.replace(/-/g, '/')} 00:00:00`, '2026/09/27 00:00:00'], kind);
        assert.equal(r.out.result.window.from, from, kind);
    }
});

test('runRead without a picker is what it was: no configuration is read, the window is the clock\'s and has the four fields (the real-time window and a spec with no window included)', async () => {
    const plain = platform(probe, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go((opts, ctx) => runRead(opts, ctx, readSpec({ picker: undefined })), plain);
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(pathsOf(plain.order), [ONE]);
    assert.deepEqual(r.out.result.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
    assert.deepEqual(r.notes, []);
    const today = platform(() => ({ st: 0, msg: '', data: 'ok' }));
    const t = await go((opts, ctx) => runRead(opts, ctx, readSpec({ window: 'today', picker: undefined })), today);
    assert.equal(t.error, null, String(t.error));
    assert.deepEqual(pathsOf(today.order), [ONE], 'kind today without a picker: the real-time window is the clock\'s');
    assert.deepEqual(t.out.result.window, { dateType: '1', dateTypeName: '实时', begin: '2026-09-29', end: '2026-09-29' });
    const none = platform(probe);
    const n = await go((opts, ctx) => runRead(opts, ctx, readSpec({ window: null, picker: undefined, query: () => ({}), read: (json) => ({ got: json.data }) })), none);
    assert.equal(n.error, null, String(n.error));
    assert.deepEqual(pathsOf(none.order), [ONE], 'a spec with no window (and so no picker) has nothing to read a window for');
    assert.equal(n.out.result.window, undefined);
});

test('a spec that names a picker but no window kind it can take from it (real-time, none, an unknown kind) is the command\'s bug: a TypeError before anything is opened, read or sent - in all three runners', async () => {
    for (const window of ['today', null, undefined, 'last90', 'toString']) {
        for (const [name, fn] of [
            ['runRead', (opts, ctx) => runRead(opts, ctx, readSpec({ window }))],
            ['runList', (opts, ctx) => runList(opts, ctx, listSpec({ window }))],
            ['runParts', (opts, ctx) => runParts(opts, ctx, partsSpec({ window }))],
        ]) {
            const fake = platform(() => { throw new Error('must not send'); });
            const r = await go(fn, fake);
            assert.ok(r.error instanceof TypeError, `${name} window ${String(window)}: ${r.error}`);
            assert.match(r.error.message, /spec\.picker needs spec\.window yesterday, last7 or last30/);
            assert.deepEqual([fake.order.length, fake.box.made], [0, 0], `${name} window ${String(window)}: nothing opened, nothing sent`);
        }
    }
});

test('runRead: a configuration that cannot be read ends the run with its own error before the command\'s request; the transport is closed, nothing is asked twice', async () => {
    for (const [name, c] of Object.entries(configFailures('测试读'))) {
        const fake = platform(() => { throw new Error('must not send'); }, { config: c.config, status: c.status ?? 200 });
        const r = await go((opts, ctx) => runRead(opts, ctx, readSpec()), fake);
        assert.ok(r.error, name);
        assert.equal(r.error.exitCode, c.code, name);
        assert.match(r.error.message, c.error, name);
        assert.deepEqual(pathsOf(fake.order), [RANGE], `${name}: the configuration was asked once, nothing after it`);
        assert.equal(fake.sent.length, 0, name);
        assert.deepEqual(r.notes, [], `${name}: no note`);
    }
});

test('runRead: the options are checked before the transport exists (nothing is read or sent), and spec.windowLabel / windowOut / body see the picker\'s window', async () => {
    const fake = platform(() => { throw new Error('must not send'); });
    const bad = await go((opts, ctx) => runRead(opts, ctx, readSpec({ check: () => { throw usageError('bad option'); } })), fake);
    assert.equal(bad.error.exitCode, 2);
    assert.deepEqual([fake.order.length, fake.box.made], [0, 0]);
    const f2 = platform((req) => (pathOf(req) === ONE ? probe() : (() => { throw new Error(pathOf(req)); })()), { config: pickerConfig({ latest: LATEST_EARLY }) });
    const spec = readSpec({
        windowLabel: '页面标签', method: 'POST', headers: [['Content-Type', 'application/json']], query: () => ({}),
        body: (w) => ({ dateType: '7d', endDate: w.end, beginDate: w.begin }),
        windowOut: (w) => ({ own: [w.begin, w.end], latestDate: w.latestDate, endsYesterday: w.endsYesterday, from: w.from }),
    });
    const r = await go((opts, ctx) => runRead(opts, ctx, spec), f2);
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(JSON.parse(f2.sent[0].body), { dateType: '7d', endDate: '2026-09-27', beginDate: '2026-09-21' });
    assert.deepEqual(r.out.result.window, { own: ['2026-09-21', '2026-09-27'], latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.match(r.notes[0], /^\[WINDOW_NOT_YESTERDAY\] 页面标签: /, 'the note leads with the spec\'s windowLabel');
    const refused = platform(() => ({ st: 0, msg: '', data: 'ok' }), { config: { st: 7, msg: '测试拒绝' } });
    const e = await go((opts, ctx) => runRead(opts, ctx, readSpec({ windowLabel: '页面标签' })), refused);
    assert.match(e.error.message, /^\[PLATFORM_ERROR\] 页面标签 date configuration \(data_range_v2\): st 7 — 测试拒绝$/);
});

// ---- runList -------------------------------------------------------------------------------------------------------------------

const listPlatform = (total, config) => platform((req) => {
    const q = Object.fromEntries(new URL(req.url).searchParams);
    const page = Number(q.page_no);
    const size = Number(q.page_size);
    const rows = [];
    for (let n = (page - 1) * size + 1; n <= Math.min(total, page * size); n += 1) rows.push({ id: `100${n}`, n });
    return { st: 0, msg: '', data: rows, total };
}, config);
const listSpec = (extra = {}) => ({
    command: 'probe-list', label: '测试列表', path: LIST, pageSize: 2, window: 'last30', picker: PICKER,
    query: (page, pageSize, w) => ({ ...windowQuery(w), page_no: String(page), page_size: String(pageSize) }),
    readPage: (json) => ({ list: json.data, total: json.total }),
    rowKey: (row) => row.id, project: (row) => row, ...extra,
});

test('runList with a picker: the configuration once, then page 1, then the rest — every page with the picker\'s window; the result and the note say what the window is', async () => {
    const fake = listPlatform(5, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go((opts, ctx) => runList(opts, ctx, listSpec()), fake, { 'max-pages': '5' });
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(pathsOf(fake.order), [RANGE, LIST, LIST, LIST]);
    assert.equal(fake.configs.length, 1, 'one read of the configuration for the whole listing');
    for (const req of fake.sent) assert.deepEqual(datesOfQuery(req), { begin: '2026-08-29', end: '2026-09-27' });
    assert.deepEqual(r.out.result.window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-29', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 23' });
    assert.deepEqual([r.out.result.total, r.out.result.returned, r.out.result.complete], [5, 5, true]);
    assert.equal(r.notes.length, 1);
    const one = listPlatform(5);
    const first = await go((opts, ctx) => runList(opts, ctx, listSpec()), one);
    assert.deepEqual(pathsOf(one.order), [RANGE, LIST], 'a bare run: the configuration, then the first page');
    assert.equal(first.out.result.window.endsYesterday, true);
    assert.deepEqual(first.notes, []);
    const raw = await go((opts, ctx) => runList(opts, ctx, listSpec()), listPlatform(3), { raw: true });
    assert.equal(raw.out.result.rows.length, 2, '--raw: the platform\'s rows');
});

test('runList: a configuration that cannot be read ends the run before page 1; without a picker nothing about the listing changes', async () => {
    const fake = listPlatform(5, { config: { st: 7, msg: '测试拒绝' } });
    const r = await go((opts, ctx) => runList(opts, ctx, listSpec()), fake, { 'max-pages': '5' });
    assert.match(r.error.message, /^\[PLATFORM_ERROR\] 测试列表 date configuration \(data_range_v2\): st 7 — 测试拒绝$/);
    assert.deepEqual(pathsOf(fake.order), [RANGE]);
    const plain = listPlatform(5, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const p = await go((opts, ctx) => runList(opts, ctx, listSpec({ picker: undefined })), plain, { 'max-pages': '5' });
    assert.deepEqual(pathsOf(plain.order), [LIST, LIST, LIST]);
    assert.deepEqual(p.out.result.window, { dateType: '23', dateTypeName: '近30天', begin: '2026-08-30', end: '2026-09-28' });
});

// ---- runParts ------------------------------------------------------------------------------------------------------------------

const partsSpec = (extra = {}) => ({
    command: 'probe-parts', label: '测试分块', window: 'last7', picker: PICKER,
    parts: {
        one: { label: '测试一', path: ONE, query: (w) => windowQuery(w), read: (json, w) => ({ n: 1, end: w.end }) },
        two: { label: '测试二', path: TWO, query: (w) => windowQuery(w), read: (json, w) => ({ n: 2, end: w.end }) },
    },
    ...extra,
});

test('runParts with a picker: ONE configuration read for all the parts, before the first; --part reads the configuration and that part only; an unknown --part is a usage error before anything is read', async () => {
    const fake = platform(probe, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go((opts, ctx) => runParts(opts, ctx, partsSpec()), fake);
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(pathsOf(fake.order), [RANGE, ONE, TWO]);
    for (const req of fake.sent) assert.deepEqual(datesOfQuery(req), { begin: '2026-09-21', end: '2026-09-27' });
    assert.equal(r.out.result.one.end, '2026-09-27');
    assert.deepEqual(r.out.result.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.match(r.notes[0], /^\[WINDOW_NOT_YESTERDAY\] 测试分块: /, 'a spec of parts is labelled by its label, else its command');
    const bare = platform(probe, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const b = await go((opts, ctx) => runParts(opts, ctx, partsSpec({ label: undefined })), bare);
    assert.match(b.notes[0], /^\[WINDOW_NOT_YESTERDAY\] probe-parts: /, 'no label and no windowLabel: the command\'s name');
    const one = platform(probe, { config: pickerConfig({ latest: LATEST_EARLY }) });
    await go((opts, ctx) => runParts(opts, ctx, partsSpec()), one, { part: 'two' });
    assert.deepEqual(pathsOf(one.order), [RANGE, TWO]);
    const unknown = platform(() => { throw new Error('must not send'); });
    const u = await go((opts, ctx) => runParts(opts, ctx, partsSpec()), unknown, { part: 'nope' });
    assert.equal(u.error.exitCode, 2);
    assert.deepEqual([unknown.order.length, unknown.box.made], [0, 0]);
    const named = platform(probe, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const n = await go((opts, ctx) => runParts(opts, ctx, partsSpec({ label: undefined, command: 'probe-parts', windowLabel: '页面标签' })), named);
    assert.match(n.notes[0], /^\[WINDOW_NOT_YESTERDAY\] 页面标签: /);
});

test('runParts: a configuration that cannot be read ends the run before the first part', async () => {
    const fake = platform(() => { throw new Error('must not send'); }, { config: '', status: 200 });
    const r = await go((opts, ctx) => runParts(opts, ctx, partsSpec()), fake);
    assert.match(r.error.message, /^\[SCHEMA_MISMATCH\] 测试分块 date configuration \(data_range_v2\): the answer is not JSON/);
    assert.deepEqual(pathsOf(fake.order), [RANGE]);
});

// ---- runWindowList and runRankBoard (market-common.mjs: the 近7天 window of the shop's own lists and the rank boards) ---------------------------------------------

const windowListSpec = (extra = {}) => ({
    command: 'probe-window-list', label: '测试窗口列表', path: LIST, pageSize: 2, picker: PICKER,
    query: ({ page, pageSize, window }) => ({ ...windowQuery(window), page_no: String(page), page_size: String(pageSize) }),
    readPage: (json) => ({ list: json.data, total: json.total }), rowKey: (row) => row.id, project: (row) => row, ...extra,
});

test('runWindowList with a picker: the configuration once, then the pages with the picker\'s 近7天 window; the result\'s window is { begin, end } plus latestDate, endsYesterday, from', async () => {
    const fake = listPlatform(3, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go((opts, ctx) => runWindowList(opts, ctx, windowListSpec()), fake, { 'max-pages': '3' });
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(pathsOf(fake.order), [RANGE, LIST, LIST]);
    assertConfigRequest(fake.order[0], PICKER);
    for (const req of fake.sent) assert.deepEqual(datesOfQuery(req), { begin: '2026-09-21', end: '2026-09-27' });
    assert.deepEqual(r.out.result.window, { begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual([r.out.result.dateType, r.out.result.dateTypeName], ['21', '近7天']);
    assert.match(r.notes[0], /^\[WINDOW_NOT_YESTERDAY\] 测试窗口列表: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday's data \(2026-09-28\) is not ready yet$/);
    const usual = listPlatform(3, { config: pickerConfig({ latest: LATEST_YESTERDAY }) });
    const u = await go((opts, ctx) => runWindowList(opts, ctx, windowListSpec()), usual);
    assert.deepEqual(datesOfQuery(usual.sent[0]), { begin: '2026-09-22', end: '2026-09-28' });
    assert.deepEqual(u.out.result.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.deepEqual(u.notes, []);
});

test('runWindowList: without a picker it is what it was (no configuration, { begin, end } only); a configuration that cannot be read ends the run before page 1', async () => {
    const plain = listPlatform(3, { config: pickerConfig({ latest: LATEST_EARLY }) });
    const p = await go((opts, ctx) => runWindowList(opts, ctx, windowListSpec({ picker: undefined })), plain);
    assert.deepEqual(pathsOf(plain.order), [LIST]);
    assert.deepEqual(p.out.result.window, { begin: '2026-09-22', end: '2026-09-28' });
    const refused = listPlatform(3, { config: { st: 7, msg: '测试拒绝' } });
    const r = await go((opts, ctx) => runWindowList(opts, ctx, windowListSpec()), refused);
    assert.match(r.error.message, /^\[PLATFORM_ERROR\] 测试窗口列表 date configuration \(data_range_v2\): st 7 — 测试拒绝$/);
    assert.deepEqual(pathsOf(refused.order), [RANGE]);
});

const boardPlatform = (config) => platform((req) => {
    if (pathOf(req) === CATEGORIES) {
        return {
            st: 0, msg: '', data: {
                industry_id: 1, industry_name: '测试行业', cate_id: 3, cate_name: '测试类目',
                cate_list: [{ cate_id: 1, cate_name: '测试行业', children: [{ cate_id: 2, cate_name: '测试一级', children: [{ cate_id: 3, cate_name: '测试二级' }] }] }],
            },
        };
    }
    const q = Object.fromEntries(new URL(req.url).searchParams);
    return { st: 0, msg: '', data: [{ id: `100${q.page_no}` }], total: 1 };
}, config);
const boardSpec = (extra = {}) => ({
    command: 'probe-board', label: '测试榜', path: LIST, pageSize: 2, categoryParts: 1, scene: 5, picker: PICKER,
    query: ({ page, pageSize, window, category }) => ({ ...windowQuery(window), cate: category.categoryId, page_no: String(page), page_size: String(pageSize) }),
    readPage: (json) => ({ list: json.data, total: json.total }), rowKey: (row) => row.id, project: (row) => row, ...extra,
});

test('runRankBoard with a picker: the configuration first and alone — before the default-category lookup, which comes before the pages — and the result\'s window carries the three fields', async () => {
    const fake = boardPlatform({ config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await go((opts, ctx) => runRankBoard(opts, ctx, boardSpec()), fake);
    assert.equal(r.error, null, String(r.error));
    assert.deepEqual(pathsOf(fake.order), [RANGE, CATEGORIES, LIST]);
    assert.deepEqual(datesOfQuery(fake.sent.at(-1)), { begin: '2026-09-21', end: '2026-09-27' });
    assert.deepEqual(r.out.result.window, { begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.out.result.category.categoryId, '3');
    assert.equal(r.notes.length, 1);
    const given = boardPlatform({ config: pickerConfig({ latest: LATEST_YESTERDAY }) });
    const g = await go((opts, ctx) => runRankBoard(opts, ctx, boardSpec()), given, { 'industry-id': '1', 'category-id': '3' });
    assert.deepEqual(pathsOf(given.order), [RANGE, LIST], 'a category given: the configuration, then the pages');
    assert.deepEqual(g.out.result.window, { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    const bad = boardPlatform();
    const u = await go((opts, ctx) => runRankBoard(opts, ctx, boardSpec()), bad, { 'industry-id': '1' });
    assert.equal(u.error.exitCode, 2);
    assert.deepEqual([bad.order.length, bad.box.made], [0, 0], 'a usage error reads nothing, not even the configuration');
});

test('runRankBoard: without a picker it is what it was; a configuration that cannot be read ends the run before the category lookup', async () => {
    const plain = boardPlatform({ config: pickerConfig({ latest: LATEST_EARLY }) });
    const p = await go((opts, ctx) => runRankBoard(opts, ctx, boardSpec({ picker: undefined })), plain);
    assert.deepEqual(pathsOf(plain.order), [CATEGORIES, LIST]);
    assert.deepEqual(p.out.result.window, { begin: '2026-09-22', end: '2026-09-28' });
    const refused = boardPlatform({ config: { st: 7, msg: '测试拒绝' } });
    const r = await go((opts, ctx) => runRankBoard(opts, ctx, boardSpec()), refused);
    assert.match(r.error.message, /^\[PLATFORM_ERROR\] 测试榜 date configuration \(data_range_v2\): st 7 — 测试拒绝$/);
    assert.deepEqual(pathsOf(refused.order), [RANGE], 'no category lookup, no page');
    assert.ok(refused.order.every(isConfig));
});

// ---- every runner takes any of the three configuration endpoints --------------------------------------------------------------------------------
// A page whose picker asks date_range_v3 (the 结算 page) or live_rank/data_range (the live rank board) instead of data_range_v2 names it in the spec's picker - { endpoint, sceneKey } / { endpoint, biz, path } -
// and nothing else about the runner changes: the configuration of that endpoint is read first and alone, the window follows from it, one note says so, and an unreadable configuration ends the run before
// the first data request with an error that names the endpoint.

const V3 = { endpoint: 'date_range_v3', sceneKey: 'shop_example_scene' };
const LIVE = { endpoint: 'live_rank/data_range', biz: 'shop_example_rank', path: '/shop/example-rank' };
const SIBLINGS = [['date_range_v3', V3, RANGE_V3], ['live_rank/data_range', LIVE, RANGE_LIVE_RANK]];

/** The five runners, each with a stand-in platform, a call that takes the picker, the paths of its own requests (after the configuration) for the options given, and where the result keeps its window. */
const RUNNERS = [
    ['runRead', (config) => platform(probe, config), (picker) => (opts, ctx) => runRead(opts, ctx, readSpec({ picker })), {}, [ONE]],
    ['runList', (config) => listPlatform(3, config), (picker) => (opts, ctx) => runList(opts, ctx, listSpec({ picker, window: 'last7' })), { 'max-pages': '3' }, [LIST, LIST]],
    ['runParts', (config) => platform(probe, config), (picker) => (opts, ctx) => runParts(opts, ctx, partsSpec({ picker })), {}, [ONE, TWO]],
    ['runWindowList', (config) => listPlatform(3, config), (picker) => (opts, ctx) => runWindowList(opts, ctx, windowListSpec({ picker })), { 'max-pages': '3' }, [LIST, LIST]],
    ['runRankBoard', (config) => boardPlatform(config), (picker) => (opts, ctx) => runRankBoard(opts, ctx, boardSpec({ picker })), {}, [CATEGORIES, LIST]],
];

test('every shared runner with a sibling endpoint\'s picker: that endpoint\'s configuration first and alone, in its own request, then the command\'s requests with the window it gives and ONE note', async () => {
    for (const [endpoint, picker, configPath] of SIBLINGS) {
        for (const [name, fakeOf, call, opts, dataPaths] of RUNNERS) {
            const fake = fakeOf({ config: pickerConfig({ latest: LATEST_EARLY }) });
            const r = await go(call(picker), fake, opts);
            assert.equal(r.error, null, `${endpoint} ${name}: ${r.error}`);
            assert.deepEqual(pathsOf(fake.order), [configPath, ...dataPaths], `${endpoint} ${name}: the configuration, then the command's requests`);
            assert.equal(fake.configs.length, 1, `${endpoint} ${name}: one read`);
            assertConfigRequest(fake.order[0], picker);
            assert.equal(fake.sent.length, dataPaths.length, `${endpoint} ${name}: the configuration is not among the command's own requests`);
            for (const req of fake.sent.filter((q) => pathOf(q) !== CATEGORIES)) assert.deepEqual(datesOfQuery(req), { begin: '2026-09-21', end: '2026-09-27' }, `${endpoint} ${name}: every request carries the picker's window`);
            const w = r.out.result.window;
            assert.deepEqual([w.begin, w.end, w.latestDate, w.endsYesterday, w.from], ['2026-09-21', '2026-09-27', '2026-09-27', false, 'data_range_map 21'], `${endpoint} ${name}`);
            assert.equal(r.notes.length, 1, `${endpoint} ${name}: one note`);
            assert.match(r.notes[0], /^\[WINDOW_NOT_YESTERDAY\] [^:]+: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday's data \(2026-09-28\) is not ready yet$/, `${endpoint} ${name}`);
            // a configuration that ends yesterday: the usual window, no note
            const usual = fakeOf({ config: pickerConfig({ latest: LATEST_YESTERDAY }) });
            const u = await go(call(picker), usual, opts);
            assert.equal(u.error, null, `${endpoint} ${name}: ${u.error}`);
            assert.deepEqual([u.out.result.window.end, u.out.result.window.endsYesterday, u.notes], ['2026-09-28', true, []], `${endpoint} ${name}`);
        }
    }
});

test('every shared runner with a sibling endpoint\'s picker: a configuration that cannot be read ends the run before the first data request, with an error that names the endpoint; the transport is closed, nothing is asked twice', async () => {
    for (const [endpoint, picker, configPath] of SIBLINGS) {
        for (const [name, fakeOf, call, opts] of RUNNERS) {
            for (const [what, c] of Object.entries(configFailures(null, { endpoint }))) {
                const fake = fakeOf({ config: c.config, status: c.status ?? 200 });
                const r = await go(call(picker), fake, opts);
                assert.ok(r.error, `${endpoint} ${name}: ${what}`);
                assert.equal(r.error.exitCode, c.code, `${endpoint} ${name}: ${what}`);
                assert.match(r.error.message, c.error, `${endpoint} ${name}: ${what}`);
                assert.deepEqual(pathsOf(fake.order), [configPath], `${endpoint} ${name}: ${what}: the configuration was asked once, nothing after it`);
                assert.equal(fake.sent.length, 0, `${endpoint} ${name}: ${what}`);
                assert.deepEqual(r.notes, [], `${endpoint} ${name}: ${what}: no note`);
            }
        }
    }
});

test('a spec whose picker does not fit its endpoint is a TypeError in every runner - nothing is sent', async () => {
    for (const picker of [{ endpoint: 'date_range_v3' }, { endpoint: 'date_range_v3', sceneKey: 'shop_example_scene', biz: 'shop_example_picker' }, { endpoint: 'no_such_endpoint', biz: 'x', path: '/shop/x' }]) {
        for (const [name, fakeOf, call, opts] of RUNNERS) {
            const fake = fakeOf({});
            const r = await go(call(picker), fake, opts);
            assert.ok(r.error instanceof TypeError, `${name} ${JSON.stringify(picker)}: ${r.error}`);
            assert.equal(fake.sent.length, 0, `${name}: nothing sent`);
            assert.deepEqual(fake.configs, [], `${name}: no configuration read either`);
        }
    }
});

/** Records, for every request that is not a configuration read, how many notes the run had written when the request was made (the stand-in sees `fake.notes`, which go() sets). */
function notesAtData(fake) {
    const seen = [];
    const make = fake.make;
    fake.make = (...args) => {
        const t = make(...args);
        const request = t.request.bind(t);
        t.request = async (req, ...rest) => { if (!isConfig(req)) seen.push(fake.notes.length); return request(req, ...rest); };
        return t;
    };
    return seen;
}
/** Makes the platform refuse every request that is not a configuration read. */
function refuseData(fake) {
    const make = fake.make;
    fake.make = (...args) => {
        const t = make(...args);
        const request = t.request.bind(t);
        t.request = async (req, ...rest) => (isConfig(req) ? request(req, ...rest)
            : { sent: true, status: 200, text: JSON.stringify({ st: 100704, msg: '测试：服务器错误' }), responseURL: req.url, signing: {}, headerNames: [] });
        return t;
    };
}

test('every shared runner writes the [WINDOW_NOT_YESTERDAY] note BEFORE its first data request, whichever endpoint the picker names - and when that request is refused the note is still the only one', async () => {
    for (const [endpoint, picker] of [['data_range_v2', PICKER], ...SIBLINGS]) {
        for (const [name, fakeOf, call, opts] of RUNNERS) {
            const fake = fakeOf({ config: pickerConfig({ latest: LATEST_EARLY }) });
            const seen = notesAtData(fake);
            const r = await go(call(picker), fake, opts);
            assert.equal(r.error, null, `${endpoint} ${name}: ${r.error}`);
            assert.ok(seen.length >= 1, `${endpoint} ${name}: the run made data requests`);
            assert.deepEqual(seen, seen.map(() => 1), `${endpoint} ${name}: the one note was written before every data request (notes at each request: ${seen})`);
            assert.equal(r.notes.length, 1, `${endpoint} ${name}: and it is the only one`);
            // the data request is refused: the run ends with that error, after the note
            const refused = fakeOf({ config: pickerConfig({ latest: LATEST_EARLY }) });
            refuseData(refused);
            const atRefusal = notesAtData(refused);
            const f = await go(call(picker), refused, opts);
            assert.ok(f.error, `${endpoint} ${name}: the refusal ends the run`);
            assert.match(f.error.message, /\[PLATFORM_ERROR\] .+: st 100704 — 测试：服务器错误/, `${endpoint} ${name}`);
            assert.deepEqual(atRefusal, [1], `${endpoint} ${name}: the first data request ended the run, and the note was already written when it was made`);
            assert.equal(f.notes.length, 1, `${endpoint} ${name}: the note is the only one`);
            assert.match(f.notes[0], /^\[WINDOW_NOT_YESTERDAY\] /, `${endpoint} ${name}`);
        }
    }
});

test('a spec whose picker omits its path is a TypeError in every runner (nothing is sent); path null is the spelling of "data_type alone" and sends exactly that', async () => {
    for (const picker of [{ biz: 'shop_example_picker' }, { biz: 'shop_example_picker', path: undefined }, { biz: 'shop_example_picker', path: '' }]) {
        for (const [name, fakeOf, call, opts] of RUNNERS) {
            const fake = fakeOf({});
            const r = await go(call(picker), fake, opts);
            assert.ok(r.error instanceof TypeError, `${name} path ${String(picker.path)}: ${r.error}`);
            assert.equal(fake.sent.length, 0, `${name}: nothing sent`);
            assert.deepEqual(fake.configs, [], `${name}: no configuration read either`);
        }
    }
    for (const [name, fakeOf, call, opts] of RUNNERS) {
        const picker = { biz: 'shop_example_picker', path: null };
        const fake = fakeOf({});
        const r = await go(call(picker), fake, opts);
        assert.equal(r.error, null, `${name}: ${r.error}`);
        assertConfigRequest(fake.order[0], picker);
        assert.equal(fake.order[0].url, 'https://compass.jinritemai.com/compass_api/config_center/data_range_v2?data_type=shop_example_picker', `${name}: data_type alone`);
    }
});

// The shared test matrix a converted command gets (test/compass-analysis-harness.mjs readMatrix, cfg.picker) runs for a command on each sibling endpoint too: the configuration read first, alone and once, in the
// endpoint's own form (over HTTP as well), the window, the note, and every unreadable configuration ending the run. The command is a made-up one on runRead.
for (const [endpoint, picker] of SIBLINGS) {
    const command = `probe-${endpoint.replace(/[^a-z0-9]+/g, '-')}`;
    const mod = {
        PATH: ONE, PICKER: picker, options: { ...READ_OPTIONS },
        help: `dy compass ${command} — a made-up command on the ${endpoint} picker (read only)\n\n${READ_HELP}Not verified: everything; it is a stand-in for the tests.\n`,
        run: (opts, ctx) => runRead(opts, ctx, { command, label: '测试读', path: ONE, window: 'last7', picker, query: (w) => ({ ...windowQuery(w), activity_id: '' }), read: (json) => ({ got: needObject(json, 'data', '测试读') }) }),
    };
    readMatrix({
        command, mod, path: ONE, picker, pickerLabel: '测试读',
        expectedQuery: () => ({ begin_date: '2026/09/22 00:00:00', end_date: '2026/09/28 00:00:00', date_type: '21', activity_id: '' }),
        answer: () => ({ st: 0, msg: '', data: { value: 7 } }),
        expectResult: (res) => {
            assert.deepEqual(res.got, { value: 7 });
            assert.deepEqual(res.window, { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
        },
        breakers: { 'data an empty list': (a) => { a.data = []; } },
    });
}
