import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as shipDelayRule from '../src/commands/fxg/ship-delay-rule.mjs';
import { SHOP_MODE_KEYS, delayRule } from '../src/commands/fxg/ship-delay-rule.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-shelf-helpers.mjs';

// fxg ship-delay-rule: one GET, the shop's delayed-shipping rule and the platform's. Run through the real dispatch by the io.commands hook.
// Every number here is made up (a unix second is a made-up instant).

const COMMANDS = { fxg: { 'ship-delay-rule': shipDelayRule } };

const answer = (over = {}) => ({
    errno: 0, st: 0, msg: '', code: 0, page: 0, total: 0, size: 0,
    data: {
        value: { shop_mode: 1, start_time: 1790000000, end_time: 1790086399, config_type: 5, config_value: 1790259199 },
        rule: { enable: true, start_time: 1789900000, end_time: 1789990000, config_type: 6, config_value: 1790100000, delay_rule_filter_mode: 3, delay_rule_show_time: 4 },
        ...over,
    },
});
const platformOf = (body) => makePlatform(({ url }) => answered(url.href, typeof body === 'function' ? body() : body));
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');

test('the fixture tells its fields apart: every number of the shop\'s rule and the platform\'s rule is different', () => {
    const a = answer().data;
    const numbers = [...Object.values(a.value), ...Object.entries(a.rule).filter(([k]) => k !== 'enable').map(([, v]) => v)];
    assert.equal(new Set(numbers).size, numbers.length);
});

test('one GET with the page\'s query; the projection shows the shop\'s rule and the platform\'s, times as unix seconds and as Beijing time', async () => {
    const p = platformOf(answer());
    const r = await runCli(['fxg', 'ship-delay-rule'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    const req = p.requests[0];
    const url = new URL(req.url);
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(`${url.origin}${url.pathname}${url.search}`, 'https://fxg.jinritemai.com/product/tproduct/getShopShipDelayRule?appid=1&_bid=ffa_goods');
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(url.searchParams.has(added), false, added);
    const res = r.json();
    assert.deepEqual(res.shop, {
        shopMode: 1, shopModeName: 'shopOpen', startTime: 1790000000, startTimeBeijing: '2026-09-21 22:13:20', endTime: 1790086399, endTimeBeijing: '2026-09-22 22:13:19',
        configType: 5, configValue: 1790259199, configValueBeijing: '2026-09-24 22:13:19',
    });
    assert.deepEqual(res.platform, {
        enable: true, startTime: 1789900000, startTimeBeijing: '2026-09-20 18:26:40', endTime: 1789990000, endTimeBeijing: '2026-09-21 19:26:40',
        configType: 6, configValue: 1790100000, configValueBeijing: '2026-09-23 02:00:00', delayRuleFilterMode: 3, delayRuleShowTime: 4,
    });
    assert.deepEqual([res.site, res.command], ['fxg', 'ship-delay-rule']);
    assert.equal(res.transport.platformRequests, 1);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request']);
    closedAll(p);
});

test('every shop_mode the page has a key for is named, one it does not is null; a time of 0 is null in Beijing time (never 1970)', async () => {
    // The page's own option keys (goods-list-middle-bar.46b6623a.js, the object Q), written out here and not read back from the module under test.
    const PAGE_KEYS = [[0, 'notSupport'], [1, 'shopOpen'], [2, 'close'], [3, 'productsOpen'], [4, 'platformDefault']];
    for (const [code, name] of PAGE_KEYS) {
        const r = await runCli(['fxg', 'ship-delay-rule'], platformOf(answer({ value: { shop_mode: code, start_time: 0, end_time: 0, config_type: 0, config_value: 0 } })), COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().shop.shopModeName, name, String(code));
        assert.deepEqual([r.json().shop.startTimeBeijing, r.json().shop.endTimeBeijing, r.json().shop.configValueBeijing], [null, null, null]);
        assert.equal(r.json().shop.startTime, 0, 'the platform\'s own number is kept');
    }
    const unknown = await runCli(['fxg', 'ship-delay-rule'], platformOf(answer({ value: { shop_mode: 9, start_time: 0, end_time: 0, config_type: 0, config_value: 0 } })), COMMANDS);
    assert.equal(unknown.json().shop.shopModeName, null);
    assert.equal(unknown.json().shop.shopMode, 9);
    assert.deepEqual(Object.keys(SHOP_MODE_KEYS), ['0', '1', '2', '3', '4']);
    for (const name of ['__proto__', 'constructor', 'toString']) assert.equal(Object.hasOwn(SHOP_MODE_KEYS, name), false);
});

test('rule.enable is a boolean and both truth values pass through', async () => {
    for (const enable of [true, false]) {
        const r = await runCli(['fxg', 'ship-delay-rule'], platformOf(answer({ rule: { ...answer().data.rule, enable } })), COMMANDS);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().platform.enable, enable);
    }
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — also with --raw', async () => {
    const base = answer().data;
    const drop = (obj, key) => { const c = { ...obj }; delete c[key]; return c; };
    const cases = {
        'no data': [{ code: 0, msg: '' }, /"data" is missing, not an object/],
        'data is a list': [{ code: 0, data: [] }, /"data" is a list, not an object/],
        'data is null': [{ code: 0, data: null }, /"data" is null, not an object/],
        'no value': [{ code: 0, data: { rule: base.rule } }, /"value" is missing, not an object/],
        'no rule': [{ code: 0, data: { value: base.value } }, /"rule" is missing, not an object/],
        'value is a list': [{ code: 0, data: { value: [], rule: base.rule } }, /"value" is a list, not an object/],
        'rule is null': [{ code: 0, data: { value: base.value, rule: null } }, /"rule" is null, not an object/],
    };
    for (const key of Object.keys(base.value)) {
        cases[`value without ${key}`] = [{ code: 0, data: { value: drop(base.value, key), rule: base.rule } }, new RegExp(`data.value: "${key}" is missing or not a whole number`)];
        cases[`value.${key} as text`] = [{ code: 0, data: { value: { ...base.value, [key]: '1' }, rule: base.rule } }, new RegExp(`"${key}" is missing or not a whole number`)];
        cases[`value.${key} negative`] = [{ code: 0, data: { value: { ...base.value, [key]: -1 }, rule: base.rule } }, new RegExp(`"${key}" is missing or not a whole number`)];
        cases[`value.${key} fractional`] = [{ code: 0, data: { value: { ...base.value, [key]: 1.5 }, rule: base.rule } }, new RegExp(`"${key}" is missing or not a whole number`)];
        cases[`value.${key} null`] = [{ code: 0, data: { value: { ...base.value, [key]: null }, rule: base.rule } }, new RegExp(`"${key}" is missing or not a whole number`)];
    }
    for (const key of Object.keys(base.rule).filter((k) => k !== 'enable')) {
        cases[`rule without ${key}`] = [{ code: 0, data: { value: base.value, rule: drop(base.rule, key) } }, new RegExp(`data.rule: "${key}" is missing or not a whole number`)];
        cases[`rule.${key} as text`] = [{ code: 0, data: { value: base.value, rule: { ...base.rule, [key]: '6' } } }, new RegExp(`"${key}" is missing or not a whole number`)];
    }
    cases['rule.enable missing'] = [{ code: 0, data: { value: base.value, rule: drop(base.rule, 'enable') } }, /"enable" is missing or not true\/false/];
    cases['rule.enable as a number'] = [{ code: 0, data: { value: base.value, rule: { ...base.rule, enable: 1 } } }, /"enable" is missing or not true\/false/];
    cases['rule.enable as text'] = [{ code: 0, data: { value: base.value, rule: { ...base.rule, enable: 'true' } } }, /"enable" is missing or not true\/false/];
    for (const [label, [body, pattern]] of Object.entries(cases)) {
        for (const extra of [[], ['--raw']]) {
            const p = platformOf(body);
            const r = await runCli(['fxg', 'ship-delay-rule', ...extra], p, COMMANDS);
            assert.equal(r.code, 1, `${label} ${extra}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.match(r.err, pattern, label);
            assert.equal(r.out, '', label);
            closedAll(p);
        }
    }
});

test('--raw keeps the platform\'s whole answer', async () => {
    const p = platformOf(answer());
    const r = await runCli(['fxg', 'ship-delay-rule', '--raw'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, answer());
    assert.equal(r.json().shop, undefined);
    closedAll(p);
});

test('a platform refusal keeps its code and words, a login answer is 77, a wall is 76; a plain function agrees with the command', async () => {
    const refused = platformOf({ code: 40001, msg: '规则读取失败 测试' });
    const r = await runCli(['fxg', 'ship-delay-rule'], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 40001 — 规则读取失败 测试/);
    closedAll(refused);
    const login = platformOf(LOGIN_ANSWER);
    assert.equal((await runCli(['fxg', 'ship-delay-rule'], login, COMMANDS)).code, 77);
    closedAll(login);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    assert.equal((await runCli(['fxg', 'ship-delay-rule'], wall, COMMANDS)).code, 76);
    closedAll(wall);
    assert.equal(delayRule(answer()).shop.shopMode, 1);
});

test('usage errors come before any request or transport', async () => {
    for (const argv of [['--bogus'], ['--transport', 'ftp'], ['--session-file', '/x'], ['extra']]) {
        const p = platformOf(answer());
        const r = await runCli(['fxg', 'ship-delay-rule', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(p.requests.length, 0);
        assert.equal(p.made, 0);
    }
});

test('over HTTP the same GET is sent (no token step), and an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const fetch = fakeFetch(() => answer());
    const ok = await httpRun(['fxg', 'ship-delay-rule', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(new URL(fetch.calls[0].url).search, '?appid=1&_bid=ffa_goods');
    assert.equal(ok.json().shop.shopModeName, 'shopOpen');
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await httpRun(['fxg', 'ship-delay-rule', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
});
