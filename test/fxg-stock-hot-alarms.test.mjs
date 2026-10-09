import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockHotAlarms from '../src/commands/fxg/stock-hot-alarms.mjs';
import { hotRow } from '../src/commands/fxg/stock-hot-alarms.mjs';
import {
    globalText, hotRowOf, hotSettingRequest, parseHotRow, parseHotSetting,
} from '../src/commands/fxg/stock-hot-alarm-common.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';
import { A1, P1, P2, P3, freshHot, hotPlatform, initialRows, settingAnswer } from './fxg-stock-hot-platform.mjs';

// fxg stock-hot-alarms: the 热卖预警 settings (GET /order/alarm/getorderalarmsetting). Run through the real dispatch by the io.commands hook (a fake DevTools connection behind the real
// PageTransport), and once over HTTP through an injected fetch. The answer shape is the one the page's code reads (no capture holds an answer of this endpoint); every id, name and number
// here is made up.

const COMMANDS = { fxg: { 'stock-hot-alarms': stockHotAlarms } };
const URL_OF = 'https://fxg.jinritemai.com/order/alarm/getorderalarmsetting?appid=1&_bid=ffa_order&aid=4272';
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');
const run = (argv, state) => { const p = hotPlatform(state); return runCli(['fxg', 'stock-hot-alarms', ...argv], p, COMMANDS).then((r) => ({ r, p })); };
const answerWith = (mutate) => { const a = settingAnswer(freshHot()); mutate(a.data); return a; };

test('the fixture tells its fields apart: distinct alarm ids, products, values, names and status texts; ids and numbers as text and as numbers', () => {
    const rows = initialRows();
    for (const key of ['id', 'product_id', 'alarm_count', 'operate_type', 'product_name', 'product_status_desp']) assert.equal(new Set(rows.map((r) => String(r[key]))).size, rows.length, key);
    assert.deepEqual(new Set(rows.map((r) => typeof r.id)), new Set(['string', 'number']));
    assert.deepEqual(new Set(rows.map((r) => typeof r.product_id)), new Set(['string', 'number']));
    assert.deepEqual(new Set(rows.map((r) => typeof r.alarm_count)), new Set(['number', 'string']));
});

test('request fidelity: one GET with the ffa-order common query and nothing else (no filter, no paging), and none of the fields the page SDK adds', async () => {
    const { r, p } = await run([], freshHot());
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    assert.deepEqual([p.requests[0].method, p.requests[0].body, p.requests[0].url], ['GET', null, URL_OF]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(new URL(p.requests[0].url).searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read');
    assert.equal(hotSettingRequest(SITES.fxg).url, URL_OF);
    closedAll(p);
});

test('projection: the global alarm as the page reads it, the product rows with numbers as numbers and ids as text — nothing else of the row (the picture stays out)', async () => {
    const { r, p } = await run([], freshHot());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.site, 'fxg');
    assert.equal(res.command, 'stock-hot-alarms');
    assert.deepEqual(res.global, { enabled: true, switchValue: 1, count: 20000 });
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [2, 2, true, 1]);
    assert.deepEqual(res.rows, [
        { productId: P1, alertId: '5100000000000001', alarmCount: 1500, operateType: 1, active: true, productName: '测试商品甲', statusText: '售卖中' },
        { productId: '3000000000000003', alertId: '5100000000000002', alarmCount: 2500, operateType: 2, active: false, productName: '测试商品乙', statusText: '已下架' },
    ]);
    assert.equal(JSON.stringify(res).includes('example.invalid'), false);
    closedAll(p);
});

test('the switch is read the page\'s way (1 === Number(x)): 1 and "1" are on; 0, 2, another number and a missing count are off / null, with the number the platform sent', async () => {
    const off2 = await run([], freshHot('ok', { global: { on: false, count: 100 }, offValue: 2 }));
    assert.deepEqual(off2.r.json().global, { enabled: false, switchValue: 2, count: 100 });
    const off0 = await run([], freshHot('ok', { global: { on: false, count: 100 }, offValue: 0 }));
    assert.deepEqual(off0.r.json().global, { enabled: false, switchValue: 0, count: 100 });
    const odd = await run([], freshHot('ok', { readAnswer: () => answerWith((d) => { d.order_setting.hot_sell_alarm = 5; }) }));
    assert.deepEqual(odd.r.json().global, { enabled: false, switchValue: 5, count: 20000 });
    const text = await run([], freshHot('ok', { readAnswer: () => answerWith((d) => { d.order_setting.hot_sell_alarm = '1'; d.order_setting.hot_sell_alarm_count = '3000'; }) }));
    assert.deepEqual(text.r.json().global, { enabled: true, switchValue: 1, count: 3000 });
    for (const none of [null, undefined]) {
        const s = await run([], freshHot('ok', { readAnswer: () => answerWith((d) => { d.order_setting.hot_sell_alarm_count = none; }) }));
        assert.equal(s.r.code, 0, s.r.err);
        assert.equal(s.r.json().global.count, null, String(none));
    }
    const zero = await run([], freshHot('ok', { readAnswer: () => answerWith((d) => { d.order_setting.hot_sell_alarm_count = 0; }) }));
    assert.equal(zero.r.json().global.count, 0, 'a real zero stays 0');
});

test('--product-id keeps the asked products in the list\'s order and names the ones without an alarm row; the totals are the list\'s', async () => {
    const some = await run(['--product-id', `${P3},3000000000000003`], freshHot());
    assert.equal(some.r.code, 0, some.r.err);
    assert.deepEqual(some.r.json().rows.map((x) => x.productId), ['3000000000000003']);
    assert.deepEqual(some.r.json().notFound, [P3]);
    assert.deepEqual([some.r.json().total, some.r.json().returned], [2, 1]);
    assert.deepEqual(some.r.json().filter, { productIds: [P3, '3000000000000003'] });
    const none = await run(['--product-id', P3], freshHot());
    assert.deepEqual([none.r.json().rows, none.r.json().notFound, none.r.json().returned], [[], [P3], 0]);
    const all = await run([], freshHot());
    assert.equal('notFound' in all.r.json(), false);
    assert.equal(all.r.json().filter.productIds, null);
});

test('a legitimate empty list (no product has its own alarm value) is an empty result, exit 0 — not a schema problem', async () => {
    const { r, p } = await run([], freshHot('ok', { rows: [] }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
    assert.equal(r.json().global.enabled, true);
    closedAll(p);
});

test('--raw keeps the platform\'s order_setting and rows as they were sent (their shape is checked all the same)', async () => {
    const state = freshHot();
    const { r } = await run(['--raw'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().global, settingAnswer(state).data.order_setting);
    assert.deepEqual(r.json().rows, initialRows());
    const bad = await run(['--raw'], freshHot('ok', { readAnswer: () => ({ code: 0, msg: 'success', data: {} }) }));
    assert.equal(bad.r.code, 1);
    assert.match(bad.r.err, /\[SCHEMA_MISMATCH\]/);
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a changed answer never reads as "no hot-sell alarms"', async () => {
    const row = initialRows()[0];
    const withRow = (over) => answerWith((d) => { d.host_sell_alarm_product_setting = [{ ...row, ...over }]; });
    const cases = {
        'no data': [{ code: 0, msg: 'success' }, /"data" is missing, not an object/],
        'data is a list': [{ code: 0, msg: 'success', data: [] }, /"data" is a list, not an object/],
        'no order_setting': [answerWith((d) => { delete d.order_setting; }), /"order_setting" is missing, not an object/],
        'order_setting is a list': [answerWith((d) => { d.order_setting = []; }), /"order_setting" is a list, not an object/],
        'no switch': [answerWith((d) => { delete d.order_setting.hot_sell_alarm; }), /"data.order_setting.hot_sell_alarm" is missing/],
        'a switch that is null': [answerWith((d) => { d.order_setting.hot_sell_alarm = null; }), /hot_sell_alarm" is null/],
        'a switch that is a boolean': [answerWith((d) => { d.order_setting.hot_sell_alarm = true; }), /hot_sell_alarm" is a boolean/],
        'a switch that is text': [answerWith((d) => { d.order_setting.hot_sell_alarm = 'on'; }), /hot_sell_alarm" is a string/],
        'a switch that is a fraction': [answerWith((d) => { d.order_setting.hot_sell_alarm = 1.5; }), /hot_sell_alarm" is a number/],
        'a negative switch': [answerWith((d) => { d.order_setting.hot_sell_alarm = -1; }), /hot_sell_alarm" is a number/],
        'a global value that is text': [answerWith((d) => { d.order_setting.hot_sell_alarm_count = 'lots'; }), /hot_sell_alarm_count" is a string/],
        'a global value that is negative': [answerWith((d) => { d.order_setting.hot_sell_alarm_count = -5; }), /hot_sell_alarm_count" is a number/],
        'a global value that is a list': [answerWith((d) => { d.order_setting.hot_sell_alarm_count = [1]; }), /hot_sell_alarm_count" is a list/],
        'no product list': [answerWith((d) => { delete d.host_sell_alarm_product_setting; }), /"host_sell_alarm_product_setting" is missing, not a list/],
        'the product list is an object': [answerWith((d) => { d.host_sell_alarm_product_setting = {}; }), /"host_sell_alarm_product_setting" is an object, not a list/],
        'a null row': [answerWith((d) => { d.host_sell_alarm_product_setting = [null]; }), /row 0 of "data.host_sell_alarm_product_setting" is null, not an object/],
        'a row that is a list': [answerWith((d) => { d.host_sell_alarm_product_setting = [[]]; }), /is a list, not an object/],
        'an empty row': [answerWith((d) => { d.host_sell_alarm_product_setting = [{}]; }), /id is missing/],
        'no alarm id': [withRow({ id: undefined }), /: id is missing/],
        'an alarm id that is a fraction': [withRow({ id: 1.5 }), /: id is a number \(not a usable id\)/],
        'an alarm id above 2^53': [withRow({ id: 9007199254740993 }), /: id is a number \(not a usable id\)/],
        'an alarm id that is not digits': [withRow({ id: 'A1' }), /: id is a string \(not a usable id\)/],
        'no product id': [withRow({ product_id: undefined }), /: product_id is missing/],
        'a product id with a leading zero': [withRow({ product_id: '0123' }), /: product_id is a string \(not a usable id\)/],
        'no alarm value': [withRow({ alarm_count: undefined }), /: alarm_count is missing, not a whole number/],
        'an alarm value that is text': [withRow({ alarm_count: 'lots' }), /: alarm_count is a string, not a whole number/],
        'an alarm value that is a fraction': [withRow({ alarm_count: 1.5 }), /: alarm_count is a number, not a whole number/],
        'an alarm value that is null': [withRow({ alarm_count: null }), /: alarm_count is null, not a whole number/],
        'an operate_type that is text': [withRow({ operate_type: 'on' }), /: operate_type is a string, not a whole number/],
        'an operate_type that is a boolean': [withRow({ operate_type: true }), /: operate_type is a boolean, not a whole number/],
        'a name that is a number': [withRow({ product_name: 7 }), /: product_name is a number, not text/],
        'a picture that is a list': [withRow({ product_image: [] }), /: product_image is a list, not text/],
        'a status text that is a number': [withRow({ product_status_desp: 0 }), /: product_status_desp is a number, not text/],
        'the same product twice': [answerWith((d) => { d.host_sell_alarm_product_setting = [row, { ...row, id: '5100000000000077' }]; }), /product 2000000000000000201 has more than one hot-sell alarm row/],
        'the same alarm id twice': [answerWith((d) => { d.host_sell_alarm_product_setting = [row, { ...row, product_id: P2 }]; }), /alarm id 5100000000000001 appears on more than one row/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const { r, p } = await run([], freshHot('ok', { readAnswer: () => answer }));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: no result is printed for an answer that is not understood`);
        closedAll(p);
    }
});

test('the platform\'s own error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — each with the transport closed', async () => {
    const refused = await run([], freshHot('ok', { readAnswer: () => ({ code: 500, msg: '查询失败' }) }));
    assert.equal(refused.r.code, 1);
    assert.match(refused.r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    closedAll(refused.p);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'stock-hot-alarms'], login, COMMANDS);
    assert.equal(l.code, 77);
    closedAll(login);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'stock-hot-alarms'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.requests.length, 1);
    closedAll(wall);
});

test('usage errors come before anything is opened or sent (and before a transport is made): the ids, unknown flags, the transport options', async () => {
    const many = Array.from({ length: 51 }, (_, i) => String(3000000000000000 + i + 1)).join(',');
    const cases = [
        ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '0'], ['--product-id', '0123'], ['--product-id', `${P1},${P1}`], ['--product-id', many], ['--product-id', 'constructor'], ['--product-id', '__proto__'],
        ['--bogus'], ['--alarm-count', '5'], ['--session-file', '/x'], ['--transport', 'ftp'],
    ];
    for (const argv of cases) {
        const p = hotPlatform(freshHot());
        const r = await runCli(['fxg', 'stock-hot-alarms', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 100)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 100));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 100)}`);
    }
});

test('helpers: parseHotRow keeps the raw row and reads the page\'s Number() fields; parseHotSetting and hotRowOf; globalText names the switch and the value', () => {
    const rows = initialRows();
    const row = parseHotRow(rows[1], 'x', 'row');
    assert.equal(row.row, rows[1]);
    assert.deepEqual([row.alertId, row.productId, row.alarmCount, row.operateType, row.active], ['5100000000000002', '3000000000000003', 2500, 2, false]);
    assert.equal(parseHotRow(rows[0], 'x', 'row').active, true);
    assert.equal(parseHotRow({ ...rows[0], operate_type: 3 }, 'x', 'row').active, false);
    assert.equal(parseHotRow({ ...rows[0], operate_type: undefined }, 'x', 'row').operateType, null);
    const setting = parseHotSetting(settingAnswer(freshHot()));
    assert.equal(hotRowOf(setting, P1).alertId, A1);
    assert.equal(hotRowOf(setting, P3), null);
    assert.equal(globalText(setting), 'on/20000');
    assert.equal(globalText(parseHotSetting(settingAnswer(freshHot('ok', { global: { on: false, count: 7 } })))), 'off/7');
    assert.equal(globalText(parseHotSetting(settingAnswer(freshHot('ok', { global: { on: false, count: 7 }, offValue: 0 })))), 'off/7');
    assert.equal(globalText(parseHotSetting(settingAnswer(freshHot('ok', { global: { on: true, count: null } })))), 'on/(none)');
    assert.equal(globalText(parseHotSetting(answerWith((d) => { d.order_setting.hot_sell_alarm = 4; }))), '(unrecognised: 4)');
    assert.equal(hotRow(parseHotRow(rows[0], 'x', 'row')).statusText, '售卖中');
});

test('over HTTP: the same request through fetch (with the session\'s cookies), the same projection — and a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => settingAnswer(freshHot()));
    const r = await httpRun(['fxg', 'stock-hot-alarms', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.deepEqual([fetch.calls[0].method, fetch.calls[0].url], ['GET', URL_OF]);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(r.json().rows[0].productId, P1);
    assert.equal(r.json().transport.kind, 'http');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'stock-hot-alarms', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('help: says what it is, the endpoint, the options, that the alarm value counts items SOLD, that an empty list is real, the evidence grade and that the HTTP form is unverified', () => {
    assert.match(stockHotAlarms.help.split('\n')[0], /^dy fxg stock-hot-alarms — .* \(read only\)$/);
    const text = stockHotAlarms.help.replace(/\s+/g, ' ');
    for (const word of ['GET /order/alarm/getorderalarmsetting', '--product-id <a,b,…>', 'notFound', '--raw', 'enabled', 'switchValue', 'alertId', 'a count of items SOLD', 'not a stock count',
        'a real empty result', 'Evidence grade B', 'The HTTP form is unverified']) {
        assert.ok(text.includes(word), word);
    }
});
