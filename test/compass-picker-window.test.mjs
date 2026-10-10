// src/commands/compass/picker-window.mjs: the window a 罗盘 command takes from its page's date picker (the picker's configuration, GET data_range_v2, read first and alone), not from the clock.
// Found live at 02:38 on 2026-10-10: 48 of the 107 罗盘 read commands answered st 100008 「日期校验失败」 because they sent a window ending "yesterday" while the platform's last day with data was
// the day before; `compass product-list`, which reads the configuration first, worked. The platform here is a stand-in; every date and name is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SITES } from '../src/sites.mjs';
import * as aftersalesHandling from '../src/commands/compass/aftersales-handling.mjs';
import * as cardList from '../src/commands/compass/card-list.mjs';
import * as trade from '../src/commands/compass/trade.mjs';
import { configRequest } from '../src/commands/compass/date-windows.mjs';
import { pageWindow, pickerFields, todayOf, windowResult, yesterdayOf } from '../src/commands/compass/common.mjs';
import { PICKER_KINDS, notePickerWindow, pickerWindow, readPickerWindow } from '../src/commands/compass/picker-window.mjs';
import {
    CONFIG_PATHS, LATEST_EARLY, LATEST_YESTERDAY, NOW, RANGE, RANGE_LIVE_RANK, RANGE_V3, assertConfigRequest, configFailures, dataCalls, isConfig, pickerConfig, withPickerConfig, withPickerFetch,
} from './compass-picker-fixtures.mjs';

const PICKER = { biz: 'shop_example_picker', path: '/shop/example-page' };
const site = SITES.compass;
const ctxOf = (notes = []) => ({ now: NOW, note: (m) => notes.push(m) });

/** A transport stand-in that records what it is asked and answers `answer` (an object, a text, or a function of the request) with HTTP `status`. */
function transportFor(answer, status = 200) {
    const sent = [];
    return {
        sent,
        t: {
            async request(req) {
                sent.push(req);
                const out = typeof answer === 'function' ? answer(req) : answer;
                return { sent: true, status, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {}, headerNames: [] };
            },
        },
    };
}

// ---- readPickerWindow ----------------------------------------------------------------------------------------------------------

test('readPickerWindow: one request, the picker\'s own (data_type then path, the header Agw-Js-Conv), and the window of each kind the picker builds from the answer', async () => {
    const config = pickerConfig({ latest: '2026-10-08', today: '2026-10-10' });
    const expected = {
        yesterday: { kind: 'yesterday', dateType: '20', dateTypeName: '近1天', begin: '2026-10-08', end: '2026-10-08', latestDate: '2026-10-08', from: 'max_date' },
        last7: { kind: 'last7', dateType: '21', dateTypeName: '近7天', begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', from: 'data_range_map 21' },
        last30: { kind: 'last30', dateType: '23', dateTypeName: '近30天', begin: '2026-09-09', end: '2026-10-08', latestDate: '2026-10-08', from: 'data_range_map 23' },
    };
    assert.deepEqual(PICKER_KINDS, ['yesterday', 'last7', 'last30']);
    for (const kind of PICKER_KINDS) {
        const { sent, t } = transportFor(config);
        const w = await readPickerWindow(t, site, PICKER, kind, '测试读');
        assert.equal(sent.length, 1, kind);
        assertConfigRequest(sent[0], PICKER);
        assert.deepEqual(w, expected[kind], kind);
        assert.deepEqual(sent[0], configRequest(site, PICKER), 'the request is date-windows.mjs\'s configRequest, not a copy of it');
    }
});

test('readPickerWindow: the picker\'s rule — the date type\'s own range when it sets both bounds, else the days ending max_date; a picker named without a path sends data_type alone', async () => {
    const own = pickerConfig({ latest: '2026-10-08', own: { 21: { from: '2026-10-01', to: '2026-10-05' } } });
    assert.deepEqual(await readPickerWindow(transportFor(own).t, site, PICKER, 'last7', '测试读'),
        { kind: 'last7', dateType: '21', dateTypeName: '近7天', begin: '2026-10-01', end: '2026-10-05', latestDate: '2026-10-08', from: 'data_range_map 21' });
    assert.equal((await readPickerWindow(transportFor(own).t, site, PICKER, 'last30', '测试读')).begin, '2026-09-09', 'the entry of another type changes nothing');
    const bare = pickerConfig({ latest: '2026-10-08', without: [21, 23] });
    assert.deepEqual((await readPickerWindow(transportFor(bare).t, site, PICKER, 'last7', '测试读')).from, 'max_date − 6 days');
    assert.deepEqual((await readPickerWindow(transportFor(bare).t, site, PICKER, 'last30', '测试读')).from, 'max_date − 29 days');
    const half = pickerConfig({ latest: '2026-10-08', own: { 21: { from: 0, to: '2026-10-05' } } });
    assert.deepEqual((await readPickerWindow(transportFor(half).t, site, PICKER, 'last7', '测试读')).from, 'max_date − 6 days', 'a bound that is 0 is not set');
    const { sent, t } = transportFor(pickerConfig());
    await readPickerWindow(t, site, { biz: 'shop_example_picker', path: null }, 'last7', '测试读');
    assertConfigRequest(sent[0], { biz: 'shop_example_picker', path: null });
    const withHeaders = transportFor(pickerConfig());
    await readPickerWindow(withHeaders.t, site, { biz: 'shop_example_picker', path: null, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] }, 'last7', '测试读');
    assertConfigRequest(withHeaders.sent[0], { biz: 'shop_example_picker', path: null, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] });
});

test('readPickerWindow: a configuration that gives no window is SCHEMA_MISMATCH in the product-list words; one that cannot be read ends with its own error', async () => {
    const none = transportFor(pickerConfig({ latest: 0 }));
    await assert.rejects(readPickerWindow(none.t, site, PICKER, 'last7', '测试读'), (e) => e.code === 'SCHEMA_MISMATCH'
        && /^\[SCHEMA_MISMATCH\] 测试读 date configuration \(data_range_v2\): the configuration has no last day with data \(max_date is 0\) and no range of its own for 近7天/.test(e.message));
    for (const [name, c] of Object.entries(configFailures('测试读'))) {
        const { sent, t } = transportFor(c.config, c.status ?? 200);
        await assert.rejects(readPickerWindow(t, site, PICKER, 'last7', '测试读'), (e) => e.exitCode === c.code && c.error.test(e.message), name);
        assert.equal(sent.length, 1, `${name}: asked once, not retried`);
    }
});

test('readPickerWindow: kind today (实时) reads no configuration, and a kind it has no rule for is a programming error — nothing is sent either way', async () => {
    const { sent, t } = transportFor(pickerConfig());
    await assert.rejects(readPickerWindow(t, site, PICKER, 'today', '测试读'), TypeError);
    await assert.rejects(readPickerWindow(t, site, PICKER, 'last90', '测试读'), TypeError);
    await assert.rejects(readPickerWindow(t, site, PICKER, 'toString', '测试读'), TypeError);
    await assert.rejects(readPickerWindow(t, site, { path: PICKER.path }, 'last7', '测试读'), TypeError, 'a picker without its name');
    assert.equal(sent.length, 0);
    const today = await pickerWindow(t, site, ctxOf(), PICKER, 'today', '测试读');
    assert.deepEqual(today, pageWindow('today', '2026-09-29'));
    assert.equal(sent.length, 0, 'the real-time window stays the clock\'s and asks nothing');
});

// ---- notePickerWindow ----------------------------------------------------------------------------------------------------------

test('notePickerWindow: a window that does not end yesterday gets ONE note in the product-list words and endsYesterday false; one that does gets none and endsYesterday true', () => {
    const early = { kind: 'last7', dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', from: 'data_range_map 21' };
    const notes = [];
    const a = notePickerWindow(ctxOf(notes), '测试读', early);
    assert.deepEqual(a, { ...early, endsYesterday: false });
    assert.deepEqual(notes, ['[WINDOW_NOT_YESTERDAY] 测试读: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet']);
    const usual = { ...early, begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28' };
    const quiet = [];
    assert.deepEqual(notePickerWindow(ctxOf(quiet), '测试读', usual), { ...usual, endsYesterday: true });
    assert.deepEqual(quiet, []);
    const ahead = [];
    notePickerWindow(ctxOf(ahead), '测试读', { ...usual, end: '2026-09-29', latestDate: '2026-09-29' });
    assert.match(ahead[0], /^\[WINDOW_NOT_YESTERDAY\] 测试读: the platform has data up to 2026-09-29; the 近7天 window is 2026-09-22 … 2026-09-29 — it ends after yesterday \(2026-09-28\)$/);
    assert.doesNotMatch(ahead[0], /not ready/);
    const unnamed = [];
    notePickerWindow(ctxOf(unnamed), '测试读', { ...early, latestDate: null });
    assert.match(unnamed[0], /^\[WINDOW_NOT_YESTERDAY\] 测试读: the date configuration names no last day with data; the 近7天 window is 2026-09-21 … 2026-09-27 — /);
    assert.doesNotThrow(() => notePickerWindow({ now: NOW }, '测试读', early), 'a context with no note function is fine');
});

test('notePickerWindow follows the injected clock, in Beijing time: yesterday is the Beijing day before today, whatever the UTC date is', () => {
    const w = { kind: 'yesterday', dateType: '20', dateTypeName: '近1天', begin: '2026-09-28', end: '2026-09-28', latestDate: '2026-09-28', from: 'max_date' };
    const at = (iso) => { const notes = []; const r = notePickerWindow({ now: () => Date.parse(iso), note: (m) => notes.push(m) }, 'x', w); return [r.endsYesterday, notes.length]; };
    assert.deepEqual(at('2026-09-29T00:30:00+08:00'), [true, 0], '00:30 on the 29th in Beijing');
    assert.deepEqual(at('2026-09-28T16:30:00Z'), [true, 0], 'the same instant in UTC');
    assert.deepEqual(at('2026-09-30T00:30:00+08:00'), [false, 1], 'a day later the window is two days old');
    assert.equal(yesterdayOf({ now: NOW }), '2026-09-28');
    assert.equal(todayOf({ now: NOW }), '2026-09-29');
});

// ---- pickerWindow ---------------------------------------------------------------------------------------------------------------

test('pickerWindow: one read of the configuration, ONE note by the time it returns - so before the caller\'s own request can be made (the command-level tests pin that against a request) - and the window with endsYesterday', async () => {
    const notes = [];
    const early = transportFor(pickerConfig({ latest: LATEST_EARLY }));
    const atRequest = [];
    const request = early.t.request;
    early.t.request = async (req) => { atRequest.push(notes.length); return request(req); };
    const w = await pickerWindow(early.t, site, ctxOf(notes), PICKER, 'last7', '测试读');
    assert.deepEqual(w, { kind: 'last7', dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', from: 'data_range_map 21', endsYesterday: false });
    assert.equal(early.sent.length, 1);
    assert.deepEqual(atRequest, [0], 'the note needs the configuration, so it cannot come before the read');
    assert.equal(notes.length, 1, 'and it is written when pickerWindow returns, without the transport being closed');
    const usual = transportFor(pickerConfig({ latest: LATEST_YESTERDAY }));
    const quiet = [];
    assert.equal((await pickerWindow(usual.t, site, ctxOf(quiet), PICKER, 'last30', '测试读')).endsYesterday, true);
    assert.deepEqual(quiet, []);
    const failing = transportFor({ st: 7, msg: '测试拒绝' });
    await assert.rejects(pickerWindow(failing.t, site, ctxOf(), PICKER, 'last7', '测试读'), /\[PLATFORM_ERROR\] 测试读 date configuration \(data_range_v2\): st 7 — 测试拒绝/);
    assert.equal(failing.sent.length, 1);
});

// ---- the window in a result ------------------------------------------------------------------------------------------------------

test('windowResult: a window computed from the clock is the four fields it always was; a window taken from a picker adds latestDate, endsYesterday and from', async () => {
    assert.deepEqual(windowResult(pageWindow('last7', '2026-09-29')), { dateType: '21', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
    assert.deepEqual(pickerFields(pageWindow('last7', '2026-09-29')), {});
    const { t } = transportFor(pickerConfig({ latest: LATEST_EARLY }));
    const w = await pickerWindow(t, site, ctxOf(), PICKER, 'last7', '测试读');
    assert.deepEqual(windowResult(w), { dateType: '21', dateTypeName: '近7天', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual(pickerFields(w), { latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.deepEqual(Object.keys(windowResult(w)), ['dateType', 'dateTypeName', 'begin', 'end', 'latestDate', 'endsYesterday', 'from'], 'the order the result documents');
});

test('windowResult: a window read from a picker but not passed through notePickerWindow is a programming error, not a result without endsYesterday', async () => {
    const w = await readPickerWindow(transportFor(pickerConfig()).t, site, PICKER, 'last7', '测试读');
    assert.throws(() => windowResult(w), TypeError);
    assert.throws(() => pickerFields(w), /notePickerWindow/);
});

// ---- the request of a picker with headers of its own ---------------------------------------------------------------------------------

test('configRequest: a picker may name the headers its captured request carried (the 退款 page\'s data_type-only request also sent x-e2e-platform); without them the one header Agw-Js-Conv', () => {
    assert.deepEqual(configRequest(site, { biz: 'shop_example_picker', path: null }).headers, [['Agw-Js-Conv', 'str']]);
    assert.deepEqual(configRequest(site, { biz: 'shop_example_picker', path: null, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] }).headers,
        [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    assert.equal(new URL(configRequest(site, { biz: 'shop_example_picker', path: '/shop/example-page', headers: [] }).url).pathname, RANGE);
});

// ---- the other endpoints a page's date picker asks ----------------------------------------------------------------------------------
// Two captured pages ask their date configuration through a sibling of data_range_v2 with the same answer shape: the 结算 page GET /compass_api/config_center/date_range_v3 with scene_key alone (settlement.json,
// records 62 and 68, one per picker; both x-e2e-platform and Agw-Js-Conv) and the live rank board GET /compass_api/shop/live/live_rank/data_range with data_type and path (rank-video.json, record 68; Agw-Js-Conv alone).
// Read live at 03:46 on 2026-10-10 (the main window's facts file, section 5): both answered like data_range_v2, date_range_v3 with an entry for 近1天 of its own, live_rank/data_range with one for 1 and none for 20.

const V3 = { endpoint: 'date_range_v3', sceneKey: 'shop_example_scene' };
const LIVE = { endpoint: 'live_rank/data_range', biz: 'shop_example_rank', path: '/shop/example-rank' };
/** The three endpoints: the name the errors carry, a picker of it, its path, and the configuration a stand-in answers (date_range_v3's has an entry for 近1天, as the live one did). */
const ENDPOINTS = [
    ['data_range_v2', PICKER, RANGE, (opts) => pickerConfig(opts)],
    ['date_range_v3', V3, RANGE_V3, (opts) => pickerConfig({ ...opts, own: { 20: { from: opts?.latest ?? LATEST_YESTERDAY, to: opts?.latest ?? LATEST_YESTERDAY }, ...opts?.own } })],
    ['live_rank/data_range', LIVE, RANGE_LIVE_RANK, (opts) => pickerConfig(opts)],
];

test('configRequest: the requests of the three endpoints are the captured ones - path, query in the captured key order, headers - and naming the default endpoint is naming none', () => {
    const v2 = configRequest(site, { biz: 'shop_product_list', path: '/shop/commodity/product-list' });
    assert.equal(v2.url, 'https://compass.jinritemai.com/compass_api/config_center/data_range_v2?data_type=shop_product_list&path=%2Fshop%2Fcommodity%2Fproduct-list');
    assert.deepEqual(v2.headers, [['Agw-Js-Conv', 'str']]);
    assert.deepEqual(configRequest(site, { endpoint: 'data_range_v2', biz: 'shop_product_list', path: '/shop/commodity/product-list' }), v2);
    for (const sceneKey of ['trade_shop_trade_income_expense_overview', 'trade_income_expense_ad_analysis']) {
        const v3 = configRequest(site, { endpoint: 'date_range_v3', sceneKey });
        assert.deepEqual([v3.method, v3.body, v3.bodyType], ['GET', null, null]);
        assert.equal(v3.url, `https://compass.jinritemai.com/compass_api/config_center/date_range_v3?scene_key=${sceneKey}`, 'scene_key alone');
        assert.deepEqual(v3.headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'the 结算 page sent both');
        assert.deepEqual(v3.sentQueryKeys, ['scene_key']);
    }
    const live = configRequest(site, { endpoint: 'live_rank/data_range', biz: 'content_rank', path: '/shop/chance/rank-video' });
    assert.deepEqual([live.method, live.body], ['GET', null]);
    assert.equal(live.url, 'https://compass.jinritemai.com/compass_api/shop/live/live_rank/data_range?data_type=content_rank&path=%2Fshop%2Fchance%2Frank-video');
    assert.deepEqual(live.headers, [['Agw-Js-Conv', 'str']]);
    assert.deepEqual(live.sentQueryKeys, ['data_type', 'path']);
    // a picker may name the headers of its own request on any endpoint
    assert.deepEqual(configRequest(site, { endpoint: 'date_range_v3', sceneKey: 'shop_example_scene', headers: [['Agw-Js-Conv', 'str']] }).headers, [['Agw-Js-Conv', 'str']]);
    assert.deepEqual(configRequest(site, { endpoint: 'live_rank/data_range', biz: 'shop_example_rank', path: '/shop/example-rank', headers: [] }).headers, []);
});

test('readPickerWindow on a sibling endpoint: the same single read, the endpoint\'s own request, and the window each kind takes from its answer', async () => {
    const expected = {
        'date_range_v3': { yesterday: { begin: '2026-10-08', end: '2026-10-08', from: 'data_range_map 20' }, last7: { begin: '2026-10-02', end: '2026-10-08', from: 'data_range_map 21' }, last30: { begin: '2026-09-09', end: '2026-10-08', from: 'data_range_map 23' } },
        'live_rank/data_range': { yesterday: { begin: '2026-10-08', end: '2026-10-08', from: 'max_date' }, last7: { begin: '2026-10-02', end: '2026-10-08', from: 'data_range_map 21' }, last30: { begin: '2026-09-09', end: '2026-10-08', from: 'data_range_map 23' } },
    };
    for (const [name, picker, path, configOf] of ENDPOINTS.slice(1)) {
        for (const kind of PICKER_KINDS) {
            const { sent, t } = transportFor(configOf({ latest: '2026-10-08', today: '2026-10-10' }));
            const w = await readPickerWindow(t, site, picker, kind, '测试读');
            assert.equal(sent.length, 1, `${name} ${kind}: one read`);
            assertConfigRequest(sent[0], picker);
            assert.equal(new URL(sent[0].url).pathname, path);
            assert.deepEqual(sent[0], configRequest(site, picker), `${name}: the request is date-windows.mjs's configRequest, not a copy of it`);
            assert.deepEqual(w, { kind, dateType: { yesterday: '20', last7: '21', last30: '23' }[kind], dateTypeName: { yesterday: '近1天', last7: '近7天', last30: '近30天' }[kind], latestDate: '2026-10-08', ...expected[name][kind] }, `${name} ${kind}`);
        }
    }
    // an early configuration through pickerWindow: the window, endsYesterday false and the one note, as for data_range_v2
    for (const [name, picker, , configOf] of ENDPOINTS.slice(1)) {
        const notes = [];
        const { sent, t } = transportFor(configOf({ latest: LATEST_EARLY }));
        const w = await pickerWindow(t, site, ctxOf(notes), picker, 'last7', '测试读');
        assert.deepEqual([w.end, w.latestDate, w.endsYesterday, w.from], [LATEST_EARLY, LATEST_EARLY, false, 'data_range_map 21'], name);
        assert.equal(sent.length, 1, name);
        assert.deepEqual(notes, ['[WINDOW_NOT_YESTERDAY] 测试读: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet'], name);
    }
});

test('readPickerWindow on a sibling endpoint: the errors name the endpoint they read, every unreadable configuration ends with its own error after one request, and nothing falls back to another endpoint', async () => {
    for (const [name, picker] of ENDPOINTS) {
        const refused = transportFor({ st: 7, msg: '测试拒绝' });
        await assert.rejects(readPickerWindow(refused.t, site, picker, 'last7', '测试读'), (e) => e.message === `[PLATFORM_ERROR] 测试读 date configuration (${name}): st 7 — 测试拒绝`, name);
        assert.deepEqual(refused.sent.map((r) => new URL(r.url).pathname), [new URL(configRequest(site, picker).url).pathname], `${name}: one request`);
        const none = transportFor(pickerConfig({ latest: 0 }));
        await assert.rejects(readPickerWindow(none.t, site, picker, 'last7', '测试读'), (e) => e.code === 'SCHEMA_MISMATCH'
            && e.message.startsWith(`[SCHEMA_MISMATCH] 测试读 date configuration (${name}): the configuration has no last day with data`), name);
        for (const [what, c] of Object.entries(configFailures('测试读', { endpoint: name }))) {
            const { sent, t } = transportFor(c.config, c.status ?? 200);
            await assert.rejects(readPickerWindow(t, site, picker, 'last7', '测试读'), (e) => e.exitCode === c.code && c.error.test(e.message), `${name}: ${what}`);
            assert.equal(sent.length, 1, `${name}: ${what}: asked once, not retried`);
        }
    }
});

test('a picker that does not fit its endpoint is the command\'s bug - a TypeError from readPickerWindow and from configRequest, before anything is sent', async () => {
    const bad = {
        'an endpoint that is not one of the three': { endpoint: 'data_range_v3', biz: 'shop_example_picker', path: '/shop/example-page' },
        'an endpoint named like an object member': { endpoint: 'toString', biz: 'shop_example_picker', path: '/shop/example-page' },
        'an empty endpoint name': { endpoint: '', biz: 'shop_example_picker', path: '/shop/example-page' },
        'an endpoint that is null': { endpoint: null, biz: 'shop_example_picker', path: '/shop/example-page' },
        'an endpoint that is not text': { endpoint: 3, biz: 'shop_example_picker', path: '/shop/example-page' },
        'date_range_v3 without its scene key': { endpoint: 'date_range_v3' },
        'date_range_v3 with an empty scene key': { endpoint: 'date_range_v3', sceneKey: '' },
        'date_range_v3 with a scene key that is not text': { endpoint: 'date_range_v3', sceneKey: 7 },
        'date_range_v3 with a data_type it does not send': { endpoint: 'date_range_v3', sceneKey: 'shop_example_scene', biz: 'shop_example_picker' },
        'date_range_v3 with a path it does not send': { endpoint: 'date_range_v3', sceneKey: 'shop_example_scene', path: '/shop/example-page' },
        'data_range_v2 with a scene key it does not send': { biz: 'shop_example_picker', path: '/shop/example-page', sceneKey: 'shop_example_scene' },
        'live_rank/data_range with a scene key it does not send': { endpoint: 'live_rank/data_range', biz: 'shop_example_rank', path: '/shop/example-rank', sceneKey: 'shop_example_scene' },
        'live_rank/data_range without its data_type': { endpoint: 'live_rank/data_range', path: '/shop/example-rank' },
        'live_rank/data_range without a path (no captured request carried data_type alone)': { endpoint: 'live_rank/data_range', biz: 'shop_example_rank' },
        'live_rank/data_range with a path that is null': { endpoint: 'live_rank/data_range', biz: 'shop_example_rank', path: null },
        'live_rank/data_range with an empty path': { endpoint: 'live_rank/data_range', biz: 'shop_example_rank', path: '' },
        'no picker': null,
        'a picker that is text': 'shop_example_picker',
    };
    for (const [what, picker] of Object.entries(bad)) {
        const { sent, t } = transportFor(pickerConfig());
        await assert.rejects(readPickerWindow(t, site, picker, 'last7', '测试读'), TypeError, what);
        assert.throws(() => configRequest(site, picker), TypeError, what);
        assert.equal(sent.length, 0, `${what}: nothing sent`);
    }
    // the TypeError says what is wrong in the picker's own words
    assert.throws(() => configRequest(site, { endpoint: 'data_range_v3', biz: 'x' }), /unknown date configuration endpoint "data_range_v3".*data_range_v2.*date_range_v3.*live_rank\/data_range/);
    assert.throws(() => configRequest(site, { endpoint: 'date_range_v3' }), /sceneKey/);
    assert.throws(() => configRequest(site, { endpoint: 'date_range_v3', sceneKey: 'shop_example_scene', biz: 'shop_example_picker' }), /biz/);
    assert.throws(() => configRequest(site, { biz: 'shop_example_picker', path: '/shop/example-page', sceneKey: 'shop_example_scene' }), /sceneKey/);
});

test('a picker without a path does not send data_type alone: an omitted or empty path is a TypeError, and null is the one spelling of "data_type alone" (the two captured requests that carried it)', async () => {
    // the bug: { biz } (or path undefined, or '') sent GET data_range_v2?data_type=<biz>&path= - a request the page never made
    for (const picker of [{ biz: 'shop_example_picker' }, { biz: 'shop_example_picker', path: undefined }, { biz: 'shop_example_picker', path: '' }]) {
        const { sent, t } = transportFor(pickerConfig());
        await assert.rejects(readPickerWindow(t, site, picker, 'last7', '测试读'), TypeError, `path ${String(picker.path)}`);
        assert.throws(() => configRequest(site, picker), TypeError, `path ${String(picker.path)}`);
        assert.equal(sent.length, 0, 'nothing sent');
    }
    assert.throws(() => configRequest(site, { biz: 'shop_example_picker' }), /path.*null.*data_type alone/);
    const { sent, t } = transportFor(pickerConfig());
    await readPickerWindow(t, site, { biz: 'shop_example_picker', path: null }, 'last7', '测试读');
    assert.equal(sent[0].url, 'https://compass.jinritemai.com/compass_api/config_center/data_range_v2?data_type=shop_example_picker', 'null: data_type alone');
});

test('the fixtures know the three endpoints: a configuration request to any of them is answered by withPickerConfig and withPickerFetch, kept out of sent and dataCalls, and assertConfigRequest tells them apart', async () => {
    assert.deepEqual(CONFIG_PATHS, [RANGE, RANGE_V3, RANGE_LIVE_RANK]);
    const sent = [];
    const fake = { sent, make: () => ({ async request(req) { sent.push(req); return { sent: true, status: 200, text: '{"st":0,"data":"ok"}', responseURL: req.url, signing: {} }; }, close() {} }) };
    withPickerConfig(fake);
    const t = fake.make();
    for (const [, picker] of ENDPOINTS) {
        const answer = await t.request(configRequest(site, picker));
        assert.equal(JSON.parse(answer.text).data.max_date, pickerConfig().data.max_date, 'answered by the wrapper');
    }
    assert.deepEqual([fake.configs.length, fake.order.length, sent.length], [3, 3, 0]);
    assert.ok(fake.order.every(isConfig));
    const data = await t.request({ url: 'https://compass.jinritemai.com/compass_api/probe/one', method: 'GET', headers: [], body: null });
    assert.equal(JSON.parse(data.text).data, 'ok');
    assert.deepEqual([fake.order.length, sent.length], [4, 1]);
    // fetch stand-ins
    const handler = withPickerFetch(() => ({ st: 0, data: 'ok' }));
    const calls = [];
    const fetch = async (url, init) => { calls.push({ url, method: init.method }); return new Response(JSON.stringify(handler({ url: new URL(url), init, n: calls.length })), { status: 200 }); };
    fetch.calls = calls;
    for (const path of [...CONFIG_PATHS, '/compass_api/probe/one']) await fetch(`https://compass.jinritemai.com${path}?data_type=x`, { method: 'GET' });
    assert.deepEqual(dataCalls(fetch).map((c) => new URL(c.url).pathname), ['/compass_api/probe/one']);
    // assertConfigRequest pins the request of the picker's endpoint: another endpoint's request, or the headers of another, does not pass
    assertConfigRequest(configRequest(site, V3), V3);
    assertConfigRequest(configRequest(site, LIVE), LIVE);
    assert.throws(() => assertConfigRequest(configRequest(site, LIVE), V3));
    assert.throws(() => assertConfigRequest(configRequest(site, V3), LIVE));
    assert.throws(() => assertConfigRequest(configRequest(site, { ...V3, headers: [['Agw-Js-Conv', 'str']] }), V3), 'date_range_v3 carries both headers');
    assert.throws(() => assertConfigRequest(configRequest(site, { ...LIVE, headers: [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']] }), LIVE), 'live_rank/data_range carries Agw-Js-Conv alone');
});

// ---- the fixture itself ------------------------------------------------------------------------------------------------------------

test('pickerConfig is the shape the platform answered at 02:44 on 2026-10-10: the 12 date types, entries for 近7天 and 近30天 that are the days ending max_date and none for 近1天, max_range 0', () => {
    const c = pickerConfig({ latest: '2026-10-08', today: '2026-10-10' });
    assert.deepEqual(Object.keys(c.data.data_range_map), ['2', '3', '4', '5', '6', '7', '8', '21', '22', '23', '24', '29']);
    const day = (s) => new Date(s * 1000 + 8 * 3600e3).toISOString().slice(0, 10);
    const e = c.data.data_range_map;
    assert.deepEqual([day(e[21].min_date), day(e[21].max_date)], ['2026-10-02', '2026-10-08']);
    assert.deepEqual([day(e[22].min_date), day(e[22].max_date)], ['2026-10-06', '2026-10-08']);
    assert.deepEqual([day(e[23].min_date), day(e[23].max_date)], ['2026-09-09', '2026-10-08']);
    assert.deepEqual([day(e[24].min_date), day(e[24].max_date)], ['2026-07-11', '2026-10-08']);
    assert.deepEqual([day(e[29].min_date), day(e[29].max_date)], ['2026-09-25', '2026-10-08']);
    assert.equal(Object.hasOwn(e, '20'), false);
    assert.ok(Object.values(e).every((r) => r.max_range === 0 && (r.min_date + 8 * 3600) % 86400 === 0 && (r.max_date + 8 * 3600) % 86400 === 0), 'max_range 0, dates at midnight Beijing time');
    assert.equal(c.data.max_date, e[21].max_date);
    assert.equal(day(c.data.current_date), '2026-10-10');
    assert.deepEqual(c.data.activity_info, []);
    assert.ok(Array.isArray(c.data.common_use_type) && Array.isArray(c.data.no_common_use_type));
});

// ---- what the commands and this module say about live verification ------------------------------------------------------------------------
// The statements must match the facts file of the night (compass-night-windows-facts.md, kept outside the repository): section 4 — the three converted commands were run once at 03:11 on 2026-10-10 (page
// transport, read only), each exit 0 with the window the configuration gave, the one note, accepted by the platform on its own endpoint (all three had answered st 100008 at 02:38 with the clock's window), card-list
// page 1 only; the configuration read over HTTP, without the page signature, once at 02:56, for the shop_product_list picker only — and section 5, the configurations of the two sibling endpoints read at 03:46.

/** A text on one line: the line breaks of a wrapped comment (and its leading //) or help paragraph are single spaces, so a sentence is found wherever it was wrapped. */
const flat = (text) => text.replace(/\n\/\/\s*/g, ' ').replace(/\s+/g, ' ');
/** The comment at the top of a source file of src/commands/compass/ (everything before its first import), on one line. */
const headerOf = (file) => { const text = readFileSync(new URL(`../src/commands/compass/${file}`, import.meta.url), 'utf8'); return flat(text.slice(0, text.indexOf('\nimport '))); };

test('trade, aftersales-handling and card-list say what was seen live - their one run at 03:11 on 2026-10-10 (page transport, read only: exit 0, the window the configuration gave, accepted by the platform which had refused the clock\'s at 02:38) - and what was not, in the help and in the header', () => {
    // (the last: the command saw the daytime of 2026-10-10 - test/compass-daytime-statements.test.mjs - so its texts keep "other days", not "other hours or days", as not seen)
    const cases = [
        ['trade.mjs', trade.help, '2026-10-02 … 2026-10-08', 'data_range_map 21', true],
        ['aftersales-handling.mjs', aftersalesHandling.help, '2026-09-09 … 2026-10-08', 'data_range_map 23', false],
        ['card-list.mjs', cardList.help, '2026-10-02 … 2026-10-08', 'data_range_map 21', true],
    ];
    for (const [file, help, window, from, daytime] of cases) {
        for (const [where, text] of [['help', flat(help)], ['header', headerOf(file)]]) {
            const at = `${file} ${where}`;
            assert.match(text, /03:11 on 2026-10-10/, `${at}: the live run is named`);
            assert.match(text, /page transport, read only/, `${at}: how it was run`);
            assert.ok(text.includes(window), `${at}: the window it read`);
            assert.ok(text.includes(from), `${at}: where the window came from`);
            assert.match(text, /st 100008/, `${at}: the refusal of the clock's window at 02:38`);
            assert.match(text, /accepted/, `${at}: the platform accepted the window`);
            assert.match(text, daytime ? /other days/ : /other hours (and|or) days/, `${at}: what was not seen`);
            if (daytime) assert.doesNotMatch(text, /other hours/, `${at}: other hours were seen (the daytime of 2026-10-10)`);
            assert.doesNotMatch(text, /offline tests only/, `${at}: it was not offline only`);
            assert.doesNotMatch(text, /only `compass product-list`/, `${at}: product-list was not the only one run that way`);
            assert.doesNotMatch(text, /was not\)/, `${at}: no "the platform accepting the window ... was not" any more`);
        }
    }
    for (const [where, text] of [['help', flat(cardList.help)], ['header', headerOf('card-list.mjs')]]) assert.match(text, /page 1 only/, `card-list ${where}: only the first page was read`);
    for (const [where, text] of [['help', flat(trade.help)], ['header', headerOf('trade.mjs')]]) assert.match(text, /HTTP/, `trade ${where}: the HTTP statement is still there`);
    for (const [file, help] of [['aftersales-handling.mjs', aftersalesHandling.help], ['card-list.mjs', cardList.help]]) {
        assert.match(flat(help), /Not verified: .*the HTTP form \(the configuration read included\)/, `${file}: the HTTP form of these commands was not seen`);
    }
});

test('picker-window.mjs says what was seen live - product-list (02:34), the three worked examples (03:11), the HTTP read of the shop_product_list picker only (02:56), the sibling configurations (03:46), every converted read command in its default form (05:22), the daytime sweeps (07:47, 09:14) - and what was not: the daytime form of 37 commands, the non-default uses, the read before the two writes', () => {
    const text = headerOf('picker-window.mjs');
    assert.match(text, /02:34/, 'product-list');
    assert.match(text, /03:11[^]*compass trade[^]*aftersales-handling[^]*card-list/, 'the three worked examples');
    assert.match(text, /the configuration of the shop_product_list picker was read at 02:56/, 'the HTTP read, for that picker');
    assert.match(text, /configurations of date_range_v3 \(both scene keys\) and of live_rank\/data_range were read at 03:46/, 'the sibling configurations');
    assert.match(text, /At 05:22 the same night[^]*each command that reads a picker's configuration in its default form answered, exit 0/, 'the sweep of the merged tree');
    assert.match(text, /Not run that way: a use that is not the default \(core-index --date-type 20, refund --days 1 or 30, any filter or option\) and the list read follow-product \/ unfollow-product make before their write/, 'what the sweep did not run');
    assert.match(text, /SEEN LIVE in the daytime \(2026-10-10[^]*seen for 42 of the 79 commands, for 11 of them twice; for the other 37 it is offline tests only/, 'the daytime form is seen for 42 commands, offline only for 37 (test/compass-daytime-statements.test.mjs pins the lists)');
    assert.doesNotMatch(text, /the daytime run of any of them/, 'the daytime run of some of them was seen');
    assert.match(text, /NOT SEEN: the daytime form of those 37 commands, other days than 2026-10-10, pages after the first of a list/, 'what is still not seen');
    assert.doesNotMatch(text, /no command that uses them was run/, 'the 结算 commands, ad-material-rank and rank-live were run at 05:22');
    assert.doesNotMatch(text, /NOT SEEN: every other command/, 'the other commands were run at 05:22');
    assert.match(text, /HTTP form of any other picker/, 'the HTTP read of other pickers was not seen');
    assert.doesNotMatch(text, /any command but product-list/);
    assert.doesNotMatch(text, /was not checked live/);
    assert.doesNotMatch(text, /product-list's one live run/);
});

test('the header of picker-window.mjs quotes no figure of the account - the size of the product list is a business number: product-list\'s live run was "complete", and nothing more is said of its size', () => {
    const text = headerOf('picker-window.mjs');
    assert.match(text, /the window 2026-10-02 … 2026-10-08, complete/);
    assert.doesNotMatch(text, /\b\d+ pages\b/);
});

test('trade.mjs names its page as the platform and the project do - 交易分析, route title 全店成交分析 (/shop/business-part) - and not by the name of another command (交易构成 is trade-breakdown\'s)', () => {
    const text = readFileSync(new URL('../src/commands/compass/trade.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(text, /交易构成/);
    assert.match(headerOf('trade.mjs'), /The 交易分析 page \(全店成交分析\) asks GET \/compass_api\/config_center\/data_range_v2/);
    assert.match(text, /page this card belongs to \(交易分析 \/ 全店成交分析, \/shop\/business-part\)/);
});

// ---- load order ------------------------------------------------------------------------------------------------------------------------

test('every module of the picker\'s window can be the first one a process loads: no import cycle makes the order matter', () => {
    const dir = fileURLToPath(new URL('../src/commands/compass/', import.meta.url));
    for (const first of ['picker-window', 'analysis-common', 'market-common', 'date-windows', 'common', 'trade', 'aftersales-handling', 'card-list']) {
        const url = pathToFileURL(`${dir}${first}.mjs`).href;
        const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)}); await import(${JSON.stringify(pathToFileURL(`${dir}picker-window.mjs`).href)});`], { encoding: 'utf8' });
        assert.equal(r.status, 0, `${first} first: ${r.stderr.slice(0, 400)}`);
    }
});

// ---- the test helpers the families build on ------------------------------------------------------------------------------------------

test('withPickerConfig: the fake answers the configuration itself - it never reaches the fake\'s own sent, every request is in order, and a second wrap only changes the answer', async () => {
    const sent = [];
    const fake = { sent, make: () => ({ async request(req) { sent.push(req); return { sent: true, status: 200, text: '{"st":0,"data":"ok"}', responseURL: req.url, signing: {} }; }, close() {} }) };
    const wrapped = withPickerConfig(fake);
    assert.equal(wrapped, fake, 'the same object, changed in place');
    const t = fake.make();
    const data = { url: 'https://compass.jinritemai.com/compass_api/probe/one', method: 'GET', headers: [], body: null };
    await t.request(data);
    const cfg = await t.request(configRequest(site, PICKER));
    assert.deepEqual(fake.order.map((r) => new URL(r.url).pathname), ['/compass_api/probe/one', RANGE]);
    assert.deepEqual(fake.configs.length, 1);
    assert.deepEqual(sent, [data], 'the fake\'s own sent keeps the command\'s requests only');
    assert.equal(JSON.parse(cfg.text).data.max_date, pickerConfig().data.max_date, 'the usual configuration by default');
    // a function sees the request and the number of the configuration read; a text and a status are passed on as they are
    withPickerConfig(fake, { config: (req, n) => `text ${n}`, status: 429 });
    const again = await fake.make().request(configRequest(site, PICKER));
    assert.deepEqual([again.text, again.status], ['text 2', 429]);
    assert.equal(fake.order.length, 3, 'one list, not two: the second wrap did not wrap again');
    assert.equal(sent.length, 1);
});

test('withPickerFetch answers the configuration of a fetch stand-in and leaves the rest to the handler; dataCalls lists the other calls', async () => {
    const seen = [];
    const handler = withPickerFetch(({ url }) => { seen.push(url.pathname); return { st: 0, data: 'ok' }; }, () => pickerConfig({ latest: LATEST_EARLY }));
    const calls = [];
    const fetch = async (url, init) => { calls.push({ url, method: init.method }); const out = handler({ url: new URL(url), init, n: calls.length }); return new Response(JSON.stringify(out), { status: 200 }); };
    fetch.calls = calls;
    await fetch(`https://compass.jinritemai.com${RANGE}?data_type=x`, { method: 'GET' });
    await fetch('https://compass.jinritemai.com/compass_api/probe/one', { method: 'GET' });
    assert.deepEqual(seen, ['/compass_api/probe/one']);
    assert.deepEqual(dataCalls(fetch).map((c) => new URL(c.url).pathname), ['/compass_api/probe/one']);
});
