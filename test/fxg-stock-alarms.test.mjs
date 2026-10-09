import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockAlarms from '../src/commands/fxg/stock-alarms.mjs';
import { alarmListRequest, alarmPage, canonDecimal, filterAudit, parseAlarmRow, productRule, rulesText, skuRule, withFilterAudit } from '../src/commands/fxg/stock-alarm-common.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-write-helpers.mjs';
import { A1, A2, A3, P1, P2, P3, S11, S12, alarmPlatform, freshAlarms, initialRules, rowOf } from './fxg-stock-alarm-platform.mjs';

// fxg stock-alarms: the rules list of 自定义预警 (GET /stock/alarm/custom_setting_list). Run through the real dispatch by the io.commands hook (a fake DevTools
// connection behind the real PageTransport), and once over HTTP through an injected fetch. The answer shape is the one the page's code reads (no capture holds an
// answer of this endpoint); every id, name and number here is made up.

const COMMANDS = { fxg: { 'stock-alarms': stockAlarms } };
const BASE = 'https://fxg.jinritemai.com/stock/alarm/custom_setting_list';
const COMMON = 'appid=1&_bid=ffa_order&aid=4272';
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');

test('the fixture tells its fields apart: distinct rule ids, product ids, SKU ids, thresholds; a product rule with two types, a SKU rule, an id sent as a number', () => {
    const rules = [...initialRules().values()];
    for (const key of ['alarm_id', 'product_id']) assert.equal(new Set(rules.map((r) => String(r[key]))).size, key === 'product_id' ? 2 : 3, key);
    assert.equal(new Set(rules.flatMap((r) => r.settings.map((s) => s.alarm_threshold))).size, 4);
    assert.equal(typeof A2, 'number');
    assert.deepEqual(rules.map((r) => r.settings.length), [2, 1, 1]);
});

test('request fidelity: page 0, pageSize 10 by default, the ids typed into the page\'s search form comma-joined, the product name as it is, and the ffa-order common query — no page SDK fields', async () => {
    const p = alarmPlatform(freshAlarms());
    const r = await runCli(['fxg', 'stock-alarms'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    assert.deepEqual([p.requests[0].method, p.requests[0].body, p.requests[0].url], ['GET', null, `${BASE}?page=0&pageSize=10&${COMMON}`]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(new URL(p.requests[0].url).searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read');
    closedAll(p);
    const f = alarmPlatform(freshAlarms());
    const filtered = await runCli(['fxg', 'stock-alarms', '--product-id', `${P1},${P2}`, '--sku-id', S11, '--name', '测试', '--page-size', '20'], f, COMMANDS);
    assert.equal(filtered.code, 0, filtered.err);
    assert.equal(f.requests[0].url, `${BASE}?page=0&pageSize=20&product_name=%E6%B5%8B%E8%AF%95&product_id_list=${P1}%2C${P2}&sku_id_list=${S11}&${COMMON}`);
    assert.equal(alarmListRequest(SITES.fxg, { page: 3, pageSize: 10 }).url, `${BASE}?page=3&pageSize=10&${COMMON}`);
    assert.deepEqual(filtered.json().filter, { productIds: [P1, P2], skuIds: [S11], name: '测试' });
});

test('projection: the rule id, the product and SKU it belongs to, its alarm types with kind names and thresholds, the product status as the platform\'s number — nothing else of the row', async () => {
    const p = alarmPlatform(freshAlarms());
    const r = await runCli(['fxg', 'stock-alarms', '--page-size', '20'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.site, 'fxg');
    assert.equal(res.command, 'stock-alarms');
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows, [
        { alarmId: A1, productId: P1, productName: '测试商品甲', productStatus: 0, skuId: null, skuDesc: null, rules: [{ type: 1, kind: 'stock', threshold: '100' }, { type: 3, kind: 'shortage-rate', threshold: '5.5' }] },
        { alarmId: String(A2), productId: P1, productName: '测试商品甲', productStatus: 0, skuId: S11, skuDesc: '红色/M', rules: [{ type: 1, kind: 'stock', threshold: '20' }] },
        { alarmId: A3, productId: P2, productName: '测试商品乙', productStatus: 1, skuId: null, skuDesc: null, rules: [{ type: 1, kind: 'stock', threshold: '7' }] },
    ]);
    assert.doesNotMatch(r.out, /example\.invalid|pic/, 'the picture is not in the projection');
    closedAll(p);
});

test('--raw keeps the platform\'s whole row (its shape is checked all the same); the filters narrow the fake list as the page\'s would', async () => {
    const p = alarmPlatform(freshAlarms());
    const r = await runCli(['fxg', 'stock-alarms', '--product-id', P2, '--raw'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [rowOf(initialRules().get(A3))]);
    const bySku = await runCli(['fxg', 'stock-alarms', '--sku-id', S11], alarmPlatform(freshAlarms()), COMMANDS);
    assert.deepEqual(bySku.json().rows.map((x) => x.skuId), [S11]);
    const byName = await runCli(['fxg', 'stock-alarms', '--name', '乙'], alarmPlatform(freshAlarms()), COMMANDS);
    assert.deepEqual(byName.json().rows.map((x) => x.productId), [P2]);
    const bad = alarmPlatform(freshAlarms('ok', { listAnswer: () => ({ code: 0, data: {}, total: 0 }) }));
    const b = await runCli(['fxg', 'stock-alarms', '--raw'], bad, COMMANDS);
    assert.equal(b.code, 1);
    assert.match(b.err, /\[SCHEMA_MISMATCH\]/);
});

test('paging: several pages of the page\'s own sizes, the total, --limit, --max-pages; a repeated first row (the list shifted) is not a complete read', async () => {
    const many = freshAlarms();
    many.rules = new Map(Array.from({ length: 5 }, (_, i) => [`900000000000000${i}`, { alarm_id: `900000000000000${i}`, product_id: `20000000000000004${String(i).padStart(2, '0')}`, product_name: `测试商品${i}`, product_status: 0, sku_id: null, sku_desc: null, settings: [{ alarm_type: 1, alarm_threshold: String(10 + i) }] }]));
    const p = alarmPlatform(many);
    const r = await runCli(['fxg', 'stock-alarms', '--page-size', '2'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.requests.map((x) => new URL(x.url).searchParams.get('page')), ['0', '1', '2']);
    assert.equal(r.json().returned, 5);
    assert.equal(r.json().total, 5);
    assert.equal(r.json().complete, true);
    assert.equal(r.json().pages, 3);
    const limited = alarmPlatform(many);
    const l = await runCli(['fxg', 'stock-alarms', '--page-size', '2', '--limit', '3'], limited, COMMANDS);
    assert.equal(l.json().returned, 3);
    assert.equal(l.json().complete, false);
    assert.equal(limited.requests.length, 2);
    const capped = alarmPlatform(many);
    const c = await runCli(['fxg', 'stock-alarms', '--page-size', '2', '--max-pages', '1'], capped, COMMANDS);
    assert.equal(c.json().returned, 2);
    assert.equal(c.json().complete, false);
    assert.equal(capped.requests.length, 1);
    // a short last page ends the read; a list whose second page starts with the first page's row is a shifted list
    const shifted = alarmPlatform(freshAlarms('ok', { listAnswer: (rows, url) => {
        const page = Number(url.searchParams.get('page'));
        const all = [...initialRules().values()].map(rowOf);
        return { code: 0, msg: 'success', data: page === 0 ? all.slice(0, 2) : [all[1]], total: 3 };
    } }));
    const s = await runCli(['fxg', 'stock-alarms', '--page-size', '2'], shifted, COMMANDS);
    assert.equal(s.code, 0, s.err);
    assert.equal(s.json().complete, false);
    assert.deepEqual(s.json().duplicateIds, [String(A2)]);
});

test('a legitimate empty answer (no rule matches) is an empty list with total 0, exit 0 — not a schema problem', async () => {
    const p = alarmPlatform(freshAlarms('ok', { rules: new Map() }));
    const r = await runCli(['fxg', 'stock-alarms'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
    closedAll(p);
});

test('an unknown alarm type keeps its number (kind null), a sold-out rule has no threshold, a threshold sent as a number or as text reads the same, a falsy sku_id is a product-level rule', async () => {
    const odd = freshAlarms();
    odd.rules = new Map([
        ['9000000000000001', { alarm_id: '9000000000000001', product_id: P1, product_name: '测试商品甲', product_status: 0, sku_id: null, sku_desc: null, settings: [{ alarm_type: 9, alarm_threshold: '3' }, { alarm_type: 2 }] }],
    ]);
    odd.listAnswer = (rows) => ({ code: 0, msg: 'success', data: rows.map((row) => ({ ...row, sku_info: { sku_id: '', sku_desc: '' }, alarm_setting: [{ alarm_type: 9, alarm_threshold: 3 }, { alarm_type: 2, alarm_threshold: null }, { alarm_type: 1, alarm_threshold: '50.00' }, { alarm_type: 3, alarm_threshold: 0.5 }] })), total: rows.length });
    const r = await runCli(['fxg', 'stock-alarms'], alarmPlatform(odd), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows[0].rules, [
        { type: 9, kind: null, threshold: '3' }, { type: 2, kind: 'sold-out', threshold: null }, { type: 1, kind: 'stock', threshold: '50' }, { type: 3, kind: 'shortage-rate', threshold: '0.5' },
    ]);
    assert.equal(r.json().rows[0].skuId, null, 'an empty sku_id is a product-level rule (the page shows "-")');
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a changed answer never reads as "no rules"', async () => {
    const good = rowOf(initialRules().get(A1));
    const withRow = (over) => ({ code: 0, msg: 'success', data: [{ ...good, ...over }], total: 1 });
    const cases = {
        'no data': [{ code: 0, msg: 'success', total: 0 }, /"data" is missing, not a list/],
        'data is an object': [{ code: 0, msg: 'success', data: {}, total: 0 }, /"data" is an object, not a list/],
        'data is null': [{ code: 0, msg: 'success', data: null, total: 0 }, /"data" is null, not a list/],
        'no total': [{ code: 0, msg: 'success', data: [] }, /"total" is missing/],
        'a total that is not a count': [{ code: 0, msg: 'success', data: [], total: 'many' }, /"total" is a string \("many"\)/],
        'a row without an id': [withRow({ custom_alarm_id: undefined }), /row 0 of "data" has no custom_alarm_id/],
        'a null row': [{ code: 0, msg: 'success', data: [null], total: 1 }, /row 0 of "data" has no custom_alarm_id/],
        'an empty row': [{ code: 0, msg: 'success', data: [{}], total: 1 }, /row 0 of "data" has no custom_alarm_id/],
        'an id that is a fraction': [withRow({ custom_alarm_id: 1.5 }), /custom_alarm_id is a number \(not a usable id\)/],
        'an id above 2^53 as a number': [withRow({ custom_alarm_id: 9007199254740993 }), /custom_alarm_id is a number \(not a usable id\)/],
        'an id that is not digits': [withRow({ custom_alarm_id: 'abc' }), /custom_alarm_id is a string \(not a usable id\)/],
        'no product_info': [withRow({ product_info: undefined }), /"product_info" is missing, not an object/],
        'product_info is a list': [withRow({ product_info: [] }), /"product_info" is a list, not an object/],
        'a product id that is a number': [withRow({ product_info: { ...good.product_info, product_id: 2000000000000000201 } }), /product_info.product_id is a number, not a digit string/],
        'a product name that is a number': [withRow({ product_info: { ...good.product_info, product_name: 7 } }), /product_info.product_name is a number, not text/],
        'a product status that is text': [withRow({ product_info: { ...good.product_info, product_status: '0' } }), /product_info.product_status is a string, not a whole number/],
        'sku_info that is a list': [withRow({ sku_info: [] }), /"sku_info" is a list, not an object/],
        'a sku id that is a fraction': [withRow({ sku_info: { sku_id: 1.5 } }), /sku_info.sku_id is a number \(not a usable id\)/],
        'a sku_desc that is a number': [withRow({ sku_info: { sku_id: S11, sku_desc: 4 } }), /sku_info.sku_desc is a number, not text/],
        'no alarm_setting': [withRow({ alarm_setting: undefined }), /"alarm_setting" is missing, not a list/],
        'alarm_setting is an object': [withRow({ alarm_setting: {} }), /"alarm_setting" is an object, not a list/],
        'an alarm entry that is null': [withRow({ alarm_setting: [null] }), /alarm_setting\[0\] is null, not an object/],
        'an alarm type that is text': [withRow({ alarm_setting: [{ alarm_type: '1', alarm_threshold: '5' }] }), /alarm_type is a string, not a whole number/],
        'an alarm type without a value': [withRow({ alarm_setting: [{ alarm_threshold: '5' }] }), /alarm_type is missing, not a whole number/],
        'a threshold that is not a number': [withRow({ alarm_setting: [{ alarm_type: 1, alarm_threshold: 'a lot' }] }), /alarm_threshold is a string, not a plain non-negative number/],
        'a negative threshold': [withRow({ alarm_setting: [{ alarm_type: 1, alarm_threshold: -5 }] }), /alarm_threshold is a number, not a plain non-negative number/],
        'a threshold that is a list': [withRow({ alarm_setting: [{ alarm_type: 1, alarm_threshold: [5] }] }), /alarm_threshold is a list, not a plain non-negative number/],
        'an alarm type twice in one rule': [withRow({ alarm_setting: [{ alarm_type: 1, alarm_threshold: '5' }, { alarm_type: 1, alarm_threshold: '6' }] }), /alarm type 1 appears twice in one rule/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = alarmPlatform(freshAlarms('ok', { listAnswer: () => answer }));
        const r = await runCli(['fxg', 'stock-alarms'], p, COMMANDS);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: no result is printed for an answer that is not understood`);
        closedAll(p);
    }
});

test('the platform\'s own error passes through with its code and words (exit 1); a login answer is 77; a wall is 76 — each with the transport closed and nothing after the wall', async () => {
    const refused = alarmPlatform(freshAlarms('ok', { listAnswer: () => ({ code: 500, msg: '查询失败' }) }));
    const r = await runCli(['fxg', 'stock-alarms'], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 500.*查询失败/);
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'stock-alarms'], login, COMMANDS);
    assert.equal(l.code, 77);
    closedAll(login);
    let n = 0;
    const wall = makePlatform(({ url }) => { n += 1; return n === 2 ? answered(url.href, {}, { status: 429 }) : answered(url.href, { code: 0, msg: 'success', data: [rowOf(initialRules().get(A1)), rowOf(initialRules().get(A3))], total: 9 }); });
    const w = await runCli(['fxg', 'stock-alarms', '--page-size', '2'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.requests.length, 2, 'no page after the wall');
    closedAll(wall);
});

test('usage errors come before anything is opened or sent (and before a transport is made): ids, name, paging options, unknown flags', async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
    const cases = [
        ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', `${P1},${P1}`], ['--product-id', tooMany], ['--product-id', 'constructor'], ['--product-id', '__proto__'],
        ['--sku-id', ''], ['--sku-id', 'abc'], ['--sku-id', tooMany], ['--sku-id', 'toString'], ['--name', ''], ['--name', '   '], ['--name', 'x'.repeat(101)],
        ['--page-size', '21'], ['--page-size', '0'], ['--page-size', 'abc'], ['--limit', '0'], ['--max-pages', '-1'],
        ['--bogus'], ['--session-file', '/x'], ['--transport', 'ftp'],
    ];
    for (const argv of cases) {
        const p = alarmPlatform(freshAlarms());
        const r = await runCli(['fxg', 'stock-alarms', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 100)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 100));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 100)}`);
    }
});

test('helpers: canonDecimal, rulesText, parseAlarmRow, alarmPage, productRule / skuRule', () => {
    for (const [given, canon] of [['100', '100'], ['5.50', '5.5'], ['0.50', '0.5'], ['0', '0'], ['0.00', '0'], ['12.0', '12'], [7, '7'], [0.25, '0.25'], ['1.20', '1.2']]) assert.equal(canonDecimal(given), canon, String(given));
    for (const bad of ['', 'a', '-1', '1e3', '01', '.5', '5.', ' 5', '5 ', null, undefined, -1, Infinity, NaN, {}, [], true]) assert.equal(canonDecimal(bad), null, String(bad));
    assert.equal(rulesText([{ type: 3, threshold: '5.5' }, { type: 1, threshold: '100' }]), 'stock<100,shortage-rate>5.5%', 'in type order');
    assert.equal(rulesText([{ type: 2, threshold: null }, { type: 9, threshold: '3' }]), 'sold-out,type9=3');
    assert.equal(rulesText([]), '');
    assert.equal(rulesText([{ type: 1, threshold: null }]), 'stock<?');
    const rows = alarmPage({ code: 0, data: [...initialRules().values()].map(rowOf), total: 3 }).list;
    assert.equal(productRule(rows, P1).alarmId, A1);
    assert.equal(productRule(rows, P3), null);
    assert.equal(skuRule(rows, S11).alarmId, String(A2));
    assert.equal(skuRule(rows, S12), null);
    assert.equal(skuRule(rows, S11).alarmIdRaw, A2, 'the id keeps the type the platform sent');
    assert.throws(() => productRule([rows[0], rows[0]], P1), /2 product-level alarm rules for product/);
    assert.throws(() => skuRule([rows[1], rows[1]], S11), /2 alarm rules for SKU/);
    assert.equal(parseAlarmRow(rowOf(initialRules().get(A1)), 'x', 'row').skuIdRaw, null);
});

test('over HTTP: the same request through fetch (with the session\'s cookies), the same projection — and a 200 with a 0-byte body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(({ url }) => ({ code: 0, msg: 'success', data: [rowOf(initialRules().get(A1))], total: 1, page: Number(url.searchParams.get('page')) }));
    const r = await httpRun(['fxg', 'stock-alarms', '--product-id', P1, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(fetch.calls[0].url, `${BASE}?page=0&pageSize=10&product_id_list=${P1}&${COMMON}`);
    assert.equal(fetch.calls[0].headers.cookie, 'sessionid=FAKE-SESSION-VALUE; csrf_session_id=FAKE-CSRF-VALUE');
    assert.equal(r.json().rows[0].alarmId, A1);
    assert.equal(r.json().transport.kind, 'http');
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['fxg', 'stock-alarms', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('help: says what it is, the endpoint, the units, that an empty list is real, the evidence grade and that the HTTP form is unverified', () => {
    assert.match(stockAlarms.help.split('\n')[0], /^dy fxg stock-alarms — .* \(read only\)$/);
    const text = stockAlarms.help.replace(/\s+/g, ' ');
    for (const word of ['GET /stock/alarm/custom_setting_list', 'at most 20', '1 stock, 2 sold-out, 3 shortage-rate', 'a percentage for type 3', 'An empty result is a real empty list', 'Evidence grade B', 'The HTTP form is unverified']) {
        assert.ok(text.includes(word), word);
    }
});

/** A platform that ignores product_id_list, sku_id_list and product_name and answers the whole list (what a platform that renamed the filters would do). */
const ignoringFilters = () => alarmPlatform(freshAlarms('ok', { listAnswer: () => ({ code: 0, msg: 'success', data: [...initialRules().values()].map(rowOf), total: 3 }) }));

test('the ids asked for are held against the rows that come back: a platform that ignores --product-id answers the whole list — the rows are kept, unmatchedRows names the ones that do not belong, complete is false and a note says so', async () => {
    // no rule of P3 exists: each of the three rows is another product's
    const none = await runCli(['fxg', 'stock-alarms', '--product-id', P3], ignoringFilters(), COMMANDS);
    assert.equal(none.code, 0, none.err);
    const res = none.json();
    assert.equal(res.returned, 3, 'the platform\'s rows are kept as they are');
    assert.equal(res.complete, false);
    assert.deepEqual(res.unmatchedRows, { count: 3, of: 3, byFilter: { '--product-id': 3 }, ids: [A1, String(A2), A3] });
    assert.deepEqual(res.filter, { productIds: [P3], skuIds: null, name: null }, 'the filter is still echoed as it was asked');
    assert.match(none.err, /note: 3 of the 3 returned row\(s\) do not belong to the filter that was asked for \(--product-id\): the platform may not have honoured it/);
    // P1 is asked: its product-level rule and the SKU-level rule under it are its own rows; only P2's rule does not belong
    const p1 = await runCli(['fxg', 'stock-alarms', '--product-id', P1], ignoringFilters(), COMMANDS);
    assert.deepEqual(p1.json().unmatchedRows, { count: 1, of: 3, byFilter: { '--product-id': 1 }, ids: [A3] });
    assert.equal(p1.json().complete, false);
    // a list of products: a row of any of them belongs
    const both = await runCli(['fxg', 'stock-alarms', '--product-id', `${P1},${P2}`], ignoringFilters(), COMMANDS);
    assert.equal(both.json().unmatchedRows, undefined);
    assert.equal(both.json().complete, true);
    assert.doesNotMatch(both.err, /do not belong to the filter/);
    // --raw is held to the same: the platform's whole rows, the same report
    const raw = await runCli(['fxg', 'stock-alarms', '--product-id', P3, '--raw'], ignoringFilters(), COMMANDS);
    assert.equal(raw.json().unmatchedRows.count, 3);
    assert.deepEqual(raw.json().rows, [...initialRules().values()].map(rowOf));
});

test('--sku-id wants the SKU\'s own rule: a product-level rule and another SKU\'s are not its rows; both ids given must both hold; --name is the platform\'s own match and is not re-checked', async () => {
    const sku = await runCli(['fxg', 'stock-alarms', '--sku-id', S11], ignoringFilters(), COMMANDS);
    assert.deepEqual(sku.json().unmatchedRows, { count: 2, of: 3, byFilter: { '--sku-id': 2 }, ids: [A1, A3] });
    const other = await runCli(['fxg', 'stock-alarms', '--sku-id', S12], ignoringFilters(), COMMANDS);
    assert.equal(other.json().unmatchedRows.count, 3, 'no rule of S12 exists');
    const combo = await runCli(['fxg', 'stock-alarms', '--product-id', P1, '--sku-id', S11], ignoringFilters(), COMMANDS);
    assert.deepEqual(combo.json().unmatchedRows, { count: 2, of: 3, byFilter: { '--sku-id': 2, '--product-id': 1 }, ids: [A1, A3] });
    assert.match(combo.err, /\(--sku-id, --product-id\)/);
    const byName = await runCli(['fxg', 'stock-alarms', '--name', '不存在的名字'], ignoringFilters(), COMMANDS);
    assert.equal(byName.code, 0, byName.err);
    assert.equal(byName.json().unmatchedRows, undefined, 'a name match is the platform\'s (it may be fuzzy): nothing is held against it');
    assert.equal(byName.json().complete, true);
    assert.equal(byName.json().returned, 3);
    assert.match(stockAlarms.help.replace(/\s+/g, ' '), /the platform's own match: not re-checked here/);
});

test('an honest platform is not second-guessed: the filtered answers of the fake carry no unmatchedRows, no note and stay complete; --limit counts only the rows it returns', async () => {
    for (const argv of [['--product-id', P1], ['--sku-id', S11], ['--product-id', `${P1},${P2}`], ['--product-id', P1, '--sku-id', S11], ['--name', '测试'], []]) {
        const r = await runCli(['fxg', 'stock-alarms', ...argv], alarmPlatform(freshAlarms()), COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.equal('unmatchedRows' in r.json(), false, argv.join(' '));
        assert.equal(r.json().complete, true, argv.join(' '));
        assert.doesNotMatch(r.err, /do not belong to the filter/);
    }
    // only the rows the command returns are counted: a limit that stops before the stranger is clean
    const limited = await runCli(['fxg', 'stock-alarms', '--product-id', P1, '--page-size', '2', '--limit', '2'], ignoringFilters(), COMMANDS);
    assert.equal(limited.json().returned, 2);
    assert.equal(limited.json().unmatchedRows, undefined);
    const wider = await runCli(['fxg', 'stock-alarms', '--product-id', P1, '--page-size', '3'], ignoringFilters(), COMMANDS);
    assert.equal(wider.json().unmatchedRows.count, 1);
});

test('filterAudit / withFilterAudit: nothing missed leaves the list as it is; what missed is counted per filter, the first ten ids are named, and complete goes false', () => {
    const audit = filterAudit([{ name: '--a', ok: (r) => r.a === 1 }, { name: '--b', ok: (r) => r.b === 1 }]);
    for (let i = 0; i < 14; i += 1) audit.check({ a: i % 2, b: i < 12 ? 1 : 0 }, `row${i}`);
    const report = audit.report();
    assert.deepEqual(report.byFilter, { '--a': 7, '--b': 2 });
    assert.equal(report.count, 8, 'the seven even rows miss --a, rows 12 and 13 miss --b, row 12 is both: eight rows in all');
    assert.equal(report.of, 14);
    assert.equal(report.ids.length, 8);
    const notes = [];
    const list = { total: 14, returned: 14, complete: true, rows: [] };
    const shown = withFilterAudit(list, audit, { note: (m) => notes.push(m) });
    assert.deepEqual([shown.complete, shown.unmatchedRows.count, list.complete], [false, 8, true], 'the list that was passed in is not changed');
    assert.equal(notes.length, 1);
    const clean = filterAudit([{ name: '--a', ok: () => true }]);
    clean.check({}, 'x');
    assert.equal(withFilterAudit(list, clean, { note: () => assert.fail('no note for a clean read') }), list);
    const many = filterAudit([{ name: '--a', ok: () => false }]);
    for (let i = 0; i < 25; i += 1) many.check({}, `id${i}`);
    assert.equal(many.report().ids.length, 10);
    assert.equal(many.report().count, 25);
});
