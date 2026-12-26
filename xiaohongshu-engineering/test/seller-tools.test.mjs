// 店铺工具 / 博主合作 (`seller-tools`), against a simulated platform shaped like the real answers of 2026-10-13 (a list of one tool card with isShow false, a code mapping keyed by digit
// texts, a permission answer {response: {success: true}, permitted: false}, the legacy switch), every value made up. Asserted: what is sent (the page's requests, no body, signed as
// sellerark), the strict reading, the page's own rule for the permission, what the command refuses to send, and that the blogger page's login, balance and payment are not reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { assertReadRequest, isReadRequest } from '../src/read-guard.mjs';
import { fromWire } from '../src/ark/wire-case.mjs';
import {
    FORBIDDEN, LEGACY_CARDS, PATHS, REQUESTS, TOOLS_APP, readCodeMapping, readCommonTools, readDelayShipping, readPermission, specOf,
} from '../src/ark/seller-tools.mjs';
import * as cmd from '../src/commands/seller-tools.mjs';
import { cli } from './support/cli.mjs';
import { NOW, mismatch, ok, session, usage } from './support/http-harness.mjs';

const SELLER = 'SELLERID0123456789abcdef';
const toolRow = (over = {}) => ({
    card_code: 'Payment_Setting', card_name: '支付方式设置', card_desc: '开通用户购买的多种支付方式', card_link: '/app-merchant/payment-setting', card_icon: 'https://img.example/tool', is_show: false, ...over,
});
const TOOLS = () => ({ common_tools: [toolRow()] });
const MAPPING = () => ({
    code_mapping: {
        0: { qualification_code: '900000000000000001', qualification_name: '《资质甲》' },
        3: { qualification_code: '900000000000000001', qualification_name: '《资质甲》' },
        26: { qualification_code: '900000000000000002', qualification_name: '《资质乙》' },
        1034: { qualification_code: '900000000000000003', qualification_name: '资质丙' },
    },
});
const PERMISSION = (over = {}) => ({ response: { success: true }, permitted: false, ...over });

function platform(cfg = {}) {
    const pick = (v, d, r) => (typeof v === 'function' ? v(r) : v ?? d);
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `POST ${PATHS.tools}`) return ok(pick(cfg.tools, TOOLS(), r));
        if (key === `POST ${PATHS.codeMapping}`) return ok(pick(cfg.codeMapping, MAPPING(), r));
        if (key === `GET ${PATHS.permission}`) return ok(pick(cfg.permission, PERMISSION(), r));
        if (key === `GET ${PATHS.delayShipping}`) return ok(pick(cfg.delayShipping, { merchant_delay_shipping_config_switch: false }, r));
        throw new Error(`unexpected request ${key}`);
    };
}
function harness(handler) {
    const seen = [];
    const calls = [];
    const notes = [];
    const inner = new HttpTransport({
        session, note: () => {},
        send: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
            seen.push(entry);
            return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
        },
    });
    const transport = { request: (request, opts) => { calls.push({ method: request.method, url: request.url, app: opts?.app }); return inner.request(request, opts); }, close() {} };
    const ctx = { env: {}, now: () => NOW, note: (m) => notes.push(m), transportFactory: () => transport };
    return { ctx, seen, calls, notes };
}
async function run(opts, cfg = {}) {
    const h = harness(platform(cfg));
    const out = await cmd.run(opts, h.ctx);
    return { out, h, r: out.result };
}
const paths = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);

// ════════ requests ════════

test('the requests are the pages\': two POSTs with no body at all and two GETs with no query; specOf hands out fresh objects', () => {
    assert.deepEqual(REQUESTS.tools, { method: 'POST', path: '/edith/api/seller/shop_info/get_common_tools' });
    assert.deepEqual(REQUESTS.codeMapping, { method: 'POST', path: '/edith/api/seller/qualification/get_code_mapping' });
    assert.deepEqual(REQUESTS.permission, { method: 'GET', path: '/api/edith/crowd/creation/check_seller_permission' });
    assert.deepEqual(REQUESTS.delayShipping, { method: 'GET', path: '/api/edith/seller/delayshipping/switch' });
    for (const r of Object.values(REQUESTS)) assert.ok(Object.isFrozen(r));
    for (const name of Object.keys(REQUESTS)) assert.deepEqual(specOf(name), { method: REQUESTS[name].method }, name);
    assert.throws(() => specOf('nope'), /no such request: nope/);
    assert.equal(TOOLS_APP, 'sellerark');
});

test('every request is a read; the blogger page\'s login, balance, payment order and creation flow are not', () => {
    assert.equal(isReadRequest('POST', PATHS.tools, null), true);
    assert.equal(isReadRequest('POST', PATHS.codeMapping, null), true);
    assert.equal(isReadRequest('GET', PATHS.permission), true);
    assert.equal(isReadRequest('GET', PATHS.delayShipping), true);
    for (const [method, p] of [
        ['POST', '/api/solar/ark-login'], ['POST', '/api/solar/account/createRechargeOrder'],
        ['POST', '/api/edith/crowd/creation/query_create_param'], ['POST', '/api/edith/query_crowd_creation_task'], ['POST', '/api/edith/query_crowd_data_overall'],
        ['POST', '/api/edith/crowd/creation/check_seller_permission'], ['POST', '/api/edith/seller/delayshipping/switch'],
        ['POST', '/edith/api/seller/shop_info/update_common_tools'],
    ]) assert.equal(isReadRequest(method, p, '{}'), false, `${method} ${p}`);
    // the 蒲公英 calls go to another host: whatever their method, a read never sends there
    for (const [method, url] of [
        ['GET', 'https://pgy.xiaohongshu.com/api/solar/account/getAccount'], ['GET', 'https://pgy.xiaohongshu.com/api/solar/kol/get/cooperate/sign'],
        ['POST', 'https://pgy.xiaohongshu.com/api/solar/ark-login'],
    ]) assert.throws(() => assertReadRequest({ method, url }), (e) => e.code === 'READ_GUARD' && /not an origin of a covered site/.test(e.message), url);
    // the wire names are the page's camelCase names through its request layer
    assert.deepEqual(Object.keys(fromWire(toolRow())).sort(), ['cardCode', 'cardDesc', 'cardIcon', 'cardLink', 'cardName', 'isShow']);
    assert.deepEqual(Object.keys(fromWire({ code_mapping: { 0: { qualification_code: 'a', qualification_name: 'b' } } }).codeMapping[0]).sort(), ['qualificationCode', 'qualificationName']);
    assert.deepEqual(fromWire({ merchant_delay_shipping_config_switch: true }), { merchantDelayShippingConfigSwitch: true });
    assert.deepEqual(Object.keys(fromWire({ common_tools: [] })), ['commonTools']);
});

// ════════ the readers ════════

test('tools: the cards with their name, description, link and the platform\'s red-dot flag; the icon is not returned', () => {
    const r = readCommonTools({ common_tools: [toolRow(), toolRow({ card_code: 'Other_Tool', card_name: '工具乙', is_show: true, card_link: `/app-x/y?sellerId=${SELLER}&b=1`, card_icon: '' })] });
    assert.deepEqual([r.count, r.duplicateCodes, r.withARedDot, r.extraFields], [2, [], ['Other_Tool'], []]);
    assert.deepEqual(r.tools[0], { code: 'Payment_Setting', name: '支付方式设置', desc: '开通用户购买的多种支付方式', link: '/app-merchant/payment-setting', opensLink: true, hasIcon: true, isShow: false, redDotUntilClicked: false });
    assert.equal(r.tools[1].link, '/app-x/y?sellerId=<id withheld>&b=1');
    assert.deepEqual([r.tools[1].hasIcon, r.tools[1].redDotUntilClicked, r.tools[1].isShow], [false, true, true]);
    assert.doesNotMatch(JSON.stringify(r), /img\.example|SELLERID0123/);
    // optional parts that are absent are null, not "" or false
    const bare = readCommonTools({ common_tools: [{ card_code: 'C', card_name: 'N' }] }).tools[0];
    assert.deepEqual([bare.desc, bare.link, bare.opensLink, bare.isShow, bare.redDotUntilClicked, bare.hasIcon], [null, null, false, null, false, false]);
    assert.deepEqual([readCommonTools({ common_tools: [toolRow({ card_link: '' })] }).tools[0].link, readCommonTools({ common_tools: [toolRow({ card_link: '' })] }).tools[0].opensLink], [null, false]);
    assert.deepEqual(readCommonTools({ common_tools: [toolRow(), toolRow()] }).duplicateCodes, ['Payment_Setting']);
    assert.deepEqual(readCommonTools({ common_tools: [] }).tools, [], 'a present empty list is an empty result');
    assert.deepEqual(readCommonTools({ common_tools: [toolRow({ novelty: 1 })], extra: true }).tools[0].extraFields, ['novelty']);
    assert.deepEqual(readCommonTools({ common_tools: [], extra: true }).extraFields, ['extra']);
});

test('tools: a missing list, a card without its code or name, a flag that is not a boolean are SCHEMA_MISMATCH', () => {
    const bad = (data, re) => assert.throws(() => readCommonTools(data), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad([]);
    bad({}, /common_tools/);
    bad({ common_tools: null }, /common_tools/);
    bad({ common_tools: [null] });
    bad({ common_tools: [toolRow({ card_code: undefined })] }, /card_code/);
    bad({ common_tools: [toolRow({ card_code: '' })] }, /card_code/);
    bad({ common_tools: [toolRow({ card_name: undefined })] }, /card_name/);
    bad({ common_tools: [toolRow({ is_show: 'false' })] }, /is_show/);
    bad({ common_tools: [toolRow({ card_desc: 5 })] }, /card_desc/);
    bad({ common_tools: [toolRow({ card_link: {} })] }, /card_link/);
});

test('the legacy switch is a boolean, strictly', () => {
    assert.deepEqual(readDelayShipping({ merchant_delay_shipping_config_switch: true }), { merchantDelayShippingConfigSwitch: true, extraFields: [] });
    assert.equal(readDelayShipping({ merchant_delay_shipping_config_switch: false }).merchantDelayShippingConfigSwitch, false);
    assert.deepEqual(readDelayShipping({ merchant_delay_shipping_config_switch: false, novelty: 1 }).extraFields, ['novelty']);
    for (const data of [null, {}, { merchant_delay_shipping_config_switch: 'false' }, { merchant_delay_shipping_config_switch: 0 }, { merchant_delay_shipping_config_switch: null }]) {
        assert.throws(() => readDelayShipping(data), mismatch, JSON.stringify(data));
    }
    assert.equal(LEGACY_CARDS.length, 3);
});

test('code mapping: entries keyed by digit texts, each with a code and a name; the summary counts codes and qualifications', () => {
    const r = readCodeMapping(MAPPING());
    assert.deepEqual([r.entries, r.distinctQualifications, r.codesWithMoreThanOneName, r.extraFields, r.topLevelFields], [4, 3, [], [], ['code_mapping']]);
    assert.deepEqual(r.table[0], { code: '0', qualificationCode: '900000000000000001', qualificationName: '《资质甲》' });
    assert.deepEqual(r.table.map((e) => e.code), ['0', '1034', '26', '3'], 'sorted as text (a stable order, not a numeric one)');
    assert.deepEqual(readCodeMapping({ code_mapping: {} }), { ...readCodeMapping({ code_mapping: {} }), entries: 0, distinctQualifications: 0, table: [] });
    const two = readCodeMapping({ code_mapping: { 1: { qualification_code: 'Q', qualification_name: 'one' }, 2: { qualification_code: 'Q', qualification_name: 'two' } } });
    assert.deepEqual(two.codesWithMoreThanOneName, ['Q']);
    assert.deepEqual(readCodeMapping({ code_mapping: { 1: { qualification_code: 'Q', qualification_name: 'n', novelty: 1 } } }).extraFields, ['novelty']);
    const bad = (data, re) => assert.throws(() => readCodeMapping(data), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad({}, /code_mapping/);
    bad({ code_mapping: null }, /code_mapping/);
    bad({ code_mapping: [] }, /code_mapping/);
    bad({ code_mapping: { 1: null } });
    bad({ code_mapping: { 1: { qualification_name: 'n' } } }, /qualification_code/);
    bad({ code_mapping: { 1: { qualification_code: '', qualification_name: 'n' } } }, /qualification_code/);
    bad({ code_mapping: { 1: { qualification_code: 'q' } } }, /qualification_name/);
    // an empty name is a name the page shows as nothing: accepted, and counted
    const nameless = readCodeMapping({ code_mapping: { 5: { qualification_code: 'q', qualification_name: '' }, 6: { qualification_code: 'r', qualification_name: 'n' } } });
    assert.deepEqual([nameless.entries, nameless.entriesWithoutAName], [2, ['5']]);
    assert.deepEqual(readCodeMapping(MAPPING()).entriesWithoutAName, []);
    bad({ code_mapping: { 1: { qualification_code: 'q', qualification_name: 7 } } }, /qualification_name/);
});

test('permission: the page\'s rule is response.success !== false and permitted === true; not permitted shows its own words and nothing more', () => {
    const no = readPermission(PERMISSION());
    assert.deepEqual([no.permitted, no.responseSuccess, no.pagePermitted], [false, true, false]);
    assert.deepEqual(no.pageShows, { section: 'forbidden', title: '暂无访问权限', subtitle: '当前店铺暂不支持使用博主种草功能' });
    assert.deepEqual(FORBIDDEN, { title: '暂无访问权限', subtitle: '当前店铺暂不支持使用博主种草功能' });
    const yes = readPermission(PERMISSION({ permitted: true }));
    assert.deepEqual([yes.permitted, yes.pagePermitted, yes.pageShows.section], [true, true, 'continues']);
    assert.match(yes.pageShows.next, /蒲公英/);
    // no response object: the page's rule reads it as not false
    const bare = readPermission({ permitted: true });
    assert.deepEqual([bare.responseSuccess, bare.pagePermitted], [null, true]);
    assert.deepEqual(readPermission({ permitted: false }).pagePermitted, false);
    assert.deepEqual(readPermission({ ...PERMISSION(), reason: 'x' }).extraFields, ['reason']);
    // the platform saying no inside the answer is its own verdict, not "not permitted"
    assert.throws(() => readPermission({ response: { success: false }, permitted: true }), (e) => e.code === 'PLATFORM_ERROR' && e.platformStated === true && e.responseReceived === true);
    const bad = (data, re) => assert.throws(() => readPermission(data), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad({ response: { success: true } }, /permitted/);
    bad({ response: { success: true }, permitted: 'true' }, /permitted/);
    bad({ response: { success: true }, permitted: 1 }, /permitted/);
    bad({ response: null, permitted: true }, /response/);
    bad({ response: {}, permitted: true }, /response\.success/);
    bad({ response: { success: 'yes' }, permitted: true }, /response\.success/);
});

// ════════ the command ════════

test('the default run reads the tools, the code mapping and the permission — three requests, no body, signed as sellerark; the mapping is summarised, not listed', async () => {
    const { out, h, r } = await run({});
    assert.deepEqual(paths(h), [`POST ${PATHS.tools}`, `POST ${PATHS.codeMapping}`, `GET ${PATHS.permission}`]);
    assert.ok(h.seen.every((x) => x.rawBody === null && x.search === ''));
    assert.ok(h.calls.length === 3 && h.calls.every((c) => c.app === 'sellerark'));
    assert.equal(out.sensitive, false);
    assert.deepEqual([r.site, r.view, r.asOf, r.complete, r.problems], ['ark', 'all', '2026-10-08 14:35:50', true, []]);
    assert.deepEqual(r.requests, ['POST /edith/api/seller/shop_info/get_common_tools', 'POST /edith/api/seller/qualification/get_code_mapping', 'GET /api/edith/crowd/creation/check_seller_permission']);
    assert.equal(r.tools.count, 1);
    assert.equal('legacy' in r.tools, false);
    assert.equal(r.codeMapping.entries, 4);
    assert.equal('table' in r.codeMapping, false);
    assert.match(r.codeMapping.note, /--view code-mapping/);
    assert.deepEqual([r.bloggerCoop.permitted, r.bloggerCoop.pagePermitted, r.bloggerCoop.pageShows.section], [false, false, 'forbidden']);
    assert.ok(r.bloggerCoop.notRead.some((s) => /ark-login/.test(s)));
    assert.ok(r.bloggerCoop.notRead.some((s) => /query_crowd_creation_task/.test(s)));
    assert.ok(r.bloggerCoop.notRead.some((s) => /createRechargeOrder/.test(s)));
    assert.deepEqual(r.observations, []);
    assert.ok(r.notes.length >= 2);
    assert.deepEqual(h.notes, []);
});

test('each view reads only its own request; --view code-mapping lists the table; --legacy adds the one flag and the page\'s fixed cards', async () => {
    const tools = await run({ view: 'tools' });
    assert.deepEqual(paths(tools.h), [`POST ${PATHS.tools}`]);
    assert.deepEqual(Object.keys(tools.r).filter((k) => ['codeMapping', 'bloggerCoop'].includes(k)), []);
    const mapping = await run({ view: 'code-mapping' });
    assert.deepEqual(paths(mapping.h), [`POST ${PATHS.codeMapping}`]);
    assert.equal(mapping.r.codeMapping.table.length, 4);
    assert.equal('note' in mapping.r.codeMapping, false);
    const blogger = await run({ view: 'blogger-coop' });
    assert.deepEqual(paths(blogger.h), [`GET ${PATHS.permission}`]);
    const legacy = await run({ view: 'tools', legacy: true });
    assert.deepEqual(paths(legacy.h), [`POST ${PATHS.tools}`, `GET ${PATHS.delayShipping}`]);
    assert.equal(legacy.r.tools.legacy.delayShipping.merchantDelayShippingConfigSwitch, false);
    assert.equal(legacy.r.tools.legacy.fixedCards.length, 3);
    assert.match(legacy.r.tools.legacy.note, /not the page it shows/);
    const all = await run({ legacy: true });
    assert.equal(all.h.seen.length, 4);
});

test('a permitted shop continues past the check on the page; this command still reads nothing behind it', async () => {
    const { h, r } = await run({ view: 'blogger-coop' }, { permission: PERMISSION({ permitted: true }) });
    assert.equal(h.seen.length, 1);
    assert.equal(r.bloggerCoop.pageShows.section, 'continues');
    assert.equal(r.bloggerCoop.pagePermitted, true);
    assert.ok(r.bloggerCoop.notRead.length >= 4);
});

test('odd answers are reported as observations: a repeated card code, a qualification with two names, unseen fields', async () => {
    const { r } = await run({}, {
        tools: { common_tools: [toolRow(), toolRow()], extra: 1 },
        codeMapping: { code_mapping: { 1: { qualification_code: 'Q', qualification_name: 'a' }, 2: { qualification_code: 'Q', qualification_name: 'b', novelty: 1 } } },
        permission: PERMISSION({ why: 'x' }),
    });
    const obs = r.observations.join('\n');
    assert.match(obs, /card code\(s\) Payment_Setting appear more than once/);
    assert.match(obs, /get_common_tools: unseen answer field\(s\): extra/);
    assert.match(obs, /qualification code\(s\) Q carry more than one name/);
    assert.match(obs, /get_code_mapping: unseen entry field\(s\): novelty/);
    const named = await run({}, { codeMapping: { code_mapping: { 7: { qualification_code: 'Q7', qualification_name: '' } } } });
    assert.match(named.r.observations.join('\n'), /code\(s\) 7 have an empty qualification name/);
    assert.match(obs, /check_seller_permission: unseen answer field\(s\): why/);
});

test('usage errors are refused before anything is sent', async () => {
    for (const opts of [{ view: '' }, { view: 'everything' }, { view: 'code-mapping', legacy: true }, { view: 'blogger-coop', legacy: true }]) {
        const h = harness(platform());
        await assert.rejects(() => cmd.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    assert.deepEqual(cmd.parseOptions({}), { view: 'all', legacy: false });
    assert.deepEqual(cmd.parseOptions({ view: 'tools', legacy: true }), { view: 'tools', legacy: true });
});

test('the command is registered and its help says what it does not do', async () => {
    const helped = await cli(['seller-tools', '--help'], {});
    assert.equal(helped.code, 0);
    assert.match(helped.stdout, /店铺工具/);
    assert.match(helped.stdout, /博主合作/);
    assert.match(cmd.help, /none of that is read/);
    assert.match(cmd.help, /暂无访问权限/);
    const h = harness(platform());
    await assert.rejects(() => cmd.run({ transport: 'carrier-pigeon' }, { ...h.ctx, transportFactory: undefined }), usage);
});

test('code mapping: the table is sorted by code — the platform answers an object whose key order is not stable (two reads gave the same entries in two orders), so two reads compare equal', () => {
    const entry = (q, n) => ({ qualification_code: q, qualification_name: n });
    const a = readCodeMapping({ code_mapping: { 9002: entry('Q2', '乙'), 1001: entry('Q1', '甲'), 5003: entry('Q3', '丙') } });
    const b = readCodeMapping({ code_mapping: { 5003: entry('Q3', '丙'), 9002: entry('Q2', '乙'), 1001: entry('Q1', '甲') } });
    assert.deepEqual(a.table.map((e) => e.code), ['1001', '5003', '9002']);
    assert.deepEqual(a, b);
});
