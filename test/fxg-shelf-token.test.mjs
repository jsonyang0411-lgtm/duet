import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productOnline from '../src/commands/fxg/product-shelf-online.mjs';
import * as productOffline from '../src/commands/fxg/product-offline.mjs';
import { REQUEST_EXTRA_PLACEHOLDER, SPEC, onlineFields, onlineRequest } from '../src/commands/fxg/product-shelf-online.mjs';
import {
    LAUNCH_KEY, SignatureError, launchRequestExtra, launchSalt, unsignLaunch,
} from '../src/commands/fxg/product-shelf-token.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, SHOP, answered, formPairs, identityAnswer, makePlatform, runCli,
} from './fxg-shelf-helpers.mjs';
import { IDS, okRows, stockAnswer } from './fxg-shelf-matrix.mjs';

// The launch's request_extra (product-shelf-token.mjs) and `fxg product-online --with-request-extra`. The vectors below were made by the PAGE'S OWN routine (the expression assigned to `l` in
// async/50815.64301eb7.js, run in a Node vm with a stub window: atob / btoa) for made-up ids; a scratch differential over 5000 random shop ids and product-id lists gave the identical object every
// time. The fake platform answers only in the shapes the page's code reads. Every id, name and number here is made up.

const { A, B, GONE } = IDS;
const COMMANDS = { fxg: { 'product-online': productOnline, 'product-offline': productOffline } };
const WRITE = 'POST /product/tproduct/batchLaunchProduct';
const CANONLINE = 'POST /product/tproduct/canOnline';
const STOCK = 'POST /stock/manage/list';
const SHOPINFO = 'GET /shopuser/cb/price/shopInfo';

// [shop id, product ids, the page's value, the salt, the rounds]
const VECTORS = [
    ['9100000000000001', ['2000000000000000201'], 'T1RFd201EQXdNREF3TURBd01EQXdNVEF3TURBd01EQXdNREF5TVRZd09BPT0=', '000000000021608', 2],
    ['9100000000000001', ['2000000000000000201', '2000000000000000202'], 'T1RFd201EQXdNREF3TURBd01EQXdNVEF3TURBd01EQXdNREF5TVRZd09BPT0=', '000000000021608', 2],
    ['9100000000000002', ['2000000000000000299'], 'T1RFd201EQXdNREF3TURBd01EQXdNakF3TURBd01EQXdNREF5TWpNNU1nPT0=', '000000000022392', 2],
    ['1234567', ['1000000000000000001'], 'TVRJe2k5EVTJOekF3TURBd01EQXdNREF4T0E9PQ==', '000000000018', 2],
    ['9100000000000001', ['1'], 'T1RFd201EQXdNREF3TURBd01EQXdNVEV3', '10', 2],
    ['9100000000000001', ['12345678901'], 'T1RFd201EQXdNREF3TURBd01EQXdNVEV3T1RnM05qVTBNekl4TUE9PQ==', '109876543210', 2],
    ['9100000000000001', ['9999999999999999999'], 'T1RFd201EQXdNREF3TURBd01EQXdNVGs1T1RrNU9UazVPVGs1TnprNU9UazVPVGt5', '99999999999799999992', 2],
    // a salt with no digit from 2 to 4: the page keeps its previous round count; this tool uses the page's initial one (2)
    ['9100000000000001', ['1111111111111111111'], 'T1RFd201EQXdNREF3TURBd01EQXdNVEV4TVRFeE1URXhNVEV4T0RnNE9EZzRPRGc9', '1111111111188888888', 2],
    // 5 is not one of the digits the scan looks for (2 to 4): a salt made of 5s and a 0 has none, so the initial 2 stands; one whose 8x part ends in 8 after the 5s finds a 4
    ['9100000000000001', ['55555555555'], 'T1RFd201EQXdNREF3TURBd01EQXdNVFUxTlRVMU5UVTFOVFUxTUE9PQ==', '555555555550', 2],
    ['9100000000000001', ['555555555556'], 'VkRGU41JtUXdNVVZSV0dST1VrVkdNMVJWVWtKa01ERkZVVmhrVGxaR1ZYaFViRkpXVFZVMVZWWlVSazlXUmxWNFZHdFNibEJSUFQwPQ==', '5555555555548', 4],
    ['9100000000000001', ['5555555555555555555'], 'VkRGU41JtUXdNVVZSV0dST1VrVkdNMVJWVWtKa01ERkZVVmhrVGxaR1ZYaFViRkpXVFZVMVZWWlVSazlXUmxWNFZHdFNVazFGTlVWVlZFSlBVa1pHTXc9PQ==', '55555555555444444440', 4],
];

test('the launch token equals what the page\'s own routine made for the same shop and products (fixed vectors from that routine), and its provenance is in the code', () => {
    assert.equal(LAUNCH_KEY, '_aToken');
    for (const [shopId, productIds, page, salt, rounds] of VECTORS) {
        const made = launchRequestExtra({ shopId, productIds });
        assert.deepEqual(made.extra, { _aToken: page }, `${shopId} ${productIds.join(',')}`);
        assert.equal(made.key, '_aToken');
        assert.equal(made.rounds, rounds);
        assert.equal(launchSalt(productIds[0]), salt);
        assert.deepEqual(unsignLaunch(page), { rounds, plain: `${shopId}${salt}` }, 'the value decodes back to the shop id and the salt: it is an identifier');
    }
    // only the FIRST product enters the value, as in the page
    assert.deepEqual(launchRequestExtra({ shopId: '9100000000000001', productIds: [A, B] }).extra, launchRequestExtra({ shopId: '9100000000000001', productIds: [A] }).extra);
    assert.notDeepEqual(launchRequestExtra({ shopId: '9100000000000001', productIds: [A] }).extra, launchRequestExtra({ shopId: '9100000000000001', productIds: [B] }).extra);
    assert.notDeepEqual(launchRequestExtra({ shopId: '9100000000000001', productIds: [A] }).extra, launchRequestExtra({ shopId: '9100000000000002', productIds: [A] }).extra);
});

test('the salt and the rounds: the first 11 characters reversed, then eight times the number the rest reads as; the rounds are the last digit 2..4 from the end (2 when there is none)', () => {
    assert.equal(launchSalt('12345678901234567'), '10987654321' + String(8 * 234567));
    assert.equal(launchSalt('12345678901'), '10987654321' + '0', 'an id of exactly 11 characters has an empty rest: Number("") is 0');
    assert.equal(launchSalt('1'), '1' + '0');
    assert.equal(launchSalt('0000000000012'), '00000000000' + String(8 * 12));
    // the rounds: a salt whose LAST digit from 2 to 4 (from the end) is 4 / 3 / 2
    const roundsFor = (id) => launchRequestExtra({ shopId: '5', productIds: [id] }).rounds;
    assert.equal(roundsFor('10000000000' + '1'), 2, 'salt 00000000001 + 8: last digit 8 → then 0 …, the first 2..4 digit from the end');
    for (const id of ['10000000000', '20000000000', '30000000000', '40000000000', '99999999999', '11111111111']) {
        const salt = launchSalt(id);
        const expected = [...salt].reverse().map(Number).find((n) => n >= 2 && n <= 4) ?? 2;
        assert.equal(roundsFor(id), expected, id);
    }
});

test('the value is what the shop id and the id say and nothing else: the rounds digit is at index 5, base64 is applied that many times, and the decoder is the exact inverse', () => {
    for (const [shopId, productIds] of VECTORS.map((v) => [v[0], v[1]])) {
        const { extra, rounds } = launchRequestExtra({ shopId, productIds });
        const value = extra._aToken;
        assert.equal(value[5], String(rounds));
        let plain = `${value.slice(0, 5)}${value.slice(6)}`;
        for (let i = 0; i < rounds; i += 1) plain = Buffer.from(plain, 'base64').toString('latin1');
        assert.equal(plain, `${shopId}${launchSalt(productIds[0])}`);
    }
    assert.throws(() => unsignLaunch('abcde'), SignatureError);
    assert.throws(() => unsignLaunch('abcde0fgh'), /no round count at index 5/);
});

test('what cannot be made is refused, never guessed: a shop id or a product id that is not digits, no products, a non-list', () => {
    const bad = (input) => assert.throws(() => launchRequestExtra(input), (err) => err instanceof SignatureError);
    for (const shopId of [undefined, null, '', ' 91', '91 ', 'abc', '9.1', '-9', 9100000000000001, {}, [], '9'.repeat(33), '１２３']) bad({ shopId, productIds: [A] });
    for (const productIds of [undefined, null, [], 'x', A, {}, [''], [' 1'], ['1e3'], ['a'], [1], [null], [A, 'x'], ['9'.repeat(33)]]) bad({ shopId: '9100000000000001', productIds });
    for (const key of ['constructor', '__proto__', 'toString']) bad({ shopId: key, productIds: [A] });
    assert.throws(() => launchRequestExtra({}), SignatureError);
    assert.throws(() => launchRequestExtra(), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------------
// fxg product-online --with-request-extra

const products = () => new Map([[A, { status: 1, check_status: 7, name: '测试商品甲' }], [B, { status: 1, check_status: 7, name: '测试商品乙' }]]);
const fresh = (extra = {}) => ({ products: products(), writes: [], checks: [], shopInfo: 'ok', ...extra });

function platform(state) {
    return makePlatform(({ url, body, headers }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') {
            state.shopReads = (state.shopReads ?? 0) + 1;
            switch (state.shopInfo) {
                case 'ok': return identityAnswer(url, state.shop ?? SHOP);
                case 'no-id': return answered(url.href, { code: 0, msg: '', data: {} });
                case 'non-digit': return identityAnswer(url, 'shop-x');
                case 'refuse': return answered(url.href, { code: 40001, msg: '店铺信息失败' });
                case 'login': return answered(url.href, LOGIN_ANSWER);
                case 'wall': return answered(url.href, {}, { status: 429 });
                default: return answered(url.href, { code: 999, msg: 'unknown mode' });
            }
        }
        if (url.pathname === '/stock/manage/list') return stockAnswer(url, body, state.products);
        if (url.pathname === '/product/tproduct/canOnline') {
            state.checks.push({ body: JSON.parse(body) });
            return answered(url.href, { code: 0, msg: 'success', data: {} });
        }
        if (url.pathname === '/product/tproduct/batchLaunchProduct') {
            const pairs = formPairs(body);
            const ids = pairs.filter(([k]) => k === 'product_ids[]').map(([, v]) => v);
            state.writes.push({ query: [...url.searchParams], pairs, body, ids, headers, fields: Object.fromEntries(pairs.filter(([k]) => k !== 'product_ids[]')) });
            for (const id of ids) if (state.products.has(id)) Object.assign(state.products.get(id), { status: 0, check_status: 3 });
            return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}
const go = async (argv, state, { env } = {}) => {
    const p = platform(state);
    const r = await runCli(['fxg', 'product-online', ...argv], p, COMMANDS, { env, now: () => 1790000000000 });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
const TOKEN_A = launchRequestExtra({ shopId: SHOP, productIds: [A] }).extra._aToken;
const TOKEN_B = launchRequestExtra({ shopId: SHOP, productIds: [B] }).extra._aToken;
const leaks = (r, p) => {
    const text = r.out + r.err + JSON.stringify(p.ledger);
    for (const secret of [TOKEN_A, TOKEN_B, Buffer.from(SHOP).toString('base64'), SHOP]) assert.equal(text.includes(secret), false, `${secret.slice(0, 8)}… is not printed`);
};

test('OFF by default: without --with-request-extra nothing about the token happens — no shop id read, no request_extra in the launch, and the result says so', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [STOCK, STOCK, CANONLINE, WRITE, STOCK, STOCK], 'the reads, the check, the launch, the read-back: no shop id read');
    assert.equal(state.shopReads, undefined);
    assert.equal(state.writes[0].pairs.some(([k]) => k.startsWith('request_extra')), false);
    assert.deepEqual(r.json().requestExtra, { sent: false, why: 'OFF by default: pass --with-request-extra to send the page\'s request_extra' });
    assert.match(r.json().evidence.notSent, /request_extra — the client-side token the page adds to this request; this tool does not compute or imitate it/);
    assert.match(r.json().evidence.unknown, /^whether the platform accepts a launch without it; whether the list's host supplies its own confirm dialog \(renderShelveOrOffModal/, 'the extras of the page\'s own dialog are not the whole story: a host dialog is not ruled out');
});

test('--with-request-extra: the shop id is read first, the launch carries request_extra[_aToken] in the page\'s own place (after the operation id, before the common data) and nothing else changes; the value equals what the page\'s routine makes for that shop and the first product', async () => {
    const { r, p, state } = await go(['--product-id', `${A},${B}`, '--with-request-extra', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [SHOPINFO, STOCK, STOCK, CANONLINE, WRITE, STOCK, STOCK], 'the shop id first (a read), then everything as before');
    assert.equal(state.shopReads, 1);
    const sent = p.requests.find((x) => x.method === 'POST' && new URL(x.url).pathname === '/product/tproduct/batchLaunchProduct');
    const operationId = state.writes[0].fields.operation_id;
    assert.match(operationId, /^batch_online_1790000000000_[0-9a-f]{12}-[0-9a-f]{6}-[0-9a-f]{12}$/);
    assert.deepEqual(state.writes[0].pairs.map(([k]) => k), ['product_ids[]', 'product_ids[]', 'channel_type', 'operation_id', 'request_extra[_aToken]', 'appid', '_bid']);
    assert.equal(state.writes[0].fields['request_extra[_aToken]'], TOKEN_A, 'made from the FIRST product of the batch');
    assert.equal(sent.body, `product_ids%5B%5D=${A}&product_ids%5B%5D=${B}&channel_type=10&operation_id=${operationId}&request_extra%5B_aToken%5D=${encodeURIComponent(TOKEN_A)}&appid=1&_bid=ffa_goods`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    assert.deepEqual(unsignLaunch(state.writes[0].fields['request_extra[_aToken]']), { rounds: 2, plain: `${SHOP}${launchSalt(A)}` });
    // the launch check the page runs first does not carry it (its wrapper has no request_extra)
    assert.deepEqual(Object.keys(state.checks[0].body), ['product_ids', 'channel_type', 'operation_id', 'appid', '_bid']);
    // the builders agree
    const built = onlineRequest(SITES.fxg, [A, B], operationId, { _aToken: TOKEN_A });
    assert.equal(built.body, sent.body);
    assert.deepEqual(onlineFields([A], 'x', { k: 'v' }), { product_ids: [A], channel_type: '10', operation_id: 'x', request_extra: { k: 'v' }, appid: 1, _bid: 'ffa_goods' });
    assert.deepEqual(r.json().requestExtra, {
        sent: true, key: '_aToken', printed: false, madeBy: 'this tool, with the page\'s own routine (product-shelf-token.mjs), from the shop id and the first product id',
    });
    assert.doesNotMatch(r.json().evidence.notSent, /request_extra/, 'it is no longer among the parts this tool does not send');
    assert.match(r.json().evidence.notSent, /__token and _lid/);
    assert.match(r.json().evidence.unknown, /^whether the platform accepts this launch token \(.*never seen on the wire.*\); whether the list's host supplies its own confirm dialog \(renderShelveOrOffModal/, 'the token option says it is unverified whether the value is accepted, and keeps the host dialog caveat');
    assert.equal(r.json().evidence.grade, 'B');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, [{ targetId: A, to: 'offline', from: 'on-sale' }, { targetId: B, to: 'offline', from: 'on-sale' }], 'the way back is unchanged: an agreement for product-offline');
});

test('the first product decides the value: the same products in another order make another token', async () => {
    const { state } = await go(['--product-id', `${B},${A}`, '--with-request-extra', '--execute'], fresh());
    assert.equal(state.writes[0].fields['request_extra[_aToken]'], TOKEN_B);
    assert.notEqual(TOKEN_A, TOKEN_B);
});

test('the value encodes the shop id, so it is never printed: the preview shows a placeholder, and no result, stderr, note or ledger line holds the token, its base64, or the shop id', async () => {
    const preview = await go(['--product-id', A, '--with-request-extra'], fresh());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.deepEqual(paths(preview.p), [SHOPINFO, STOCK], 'a preview reads the shop id and the product; it sends no write and no launch check');
    assert.deepEqual(preview.state.writes, []);
    const body = preview.r.json().request.body;
    assert.deepEqual(body.request_extra, { _aToken: REQUEST_EXTRA_PLACEHOLDER });
    assert.deepEqual(Object.keys(body), ['product_ids', 'channel_type', 'operation_id', 'request_extra', 'appid', '_bid']);
    leaks(preview.r, preview.p);
    const run = await go(['--product-id', `${A},${B}`, '--with-request-extra', '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(run.r.code, 0, run.r.err);
    assert.deepEqual(run.r.json().request.body.request_extra, { _aToken: REQUEST_EXTRA_PLACEHOLDER }, 'what a run prints of the request it sent is the placeholder too');
    leaks(run.r, run.p);
    assert.equal(run.p.requests.filter((x) => x.body && x.body.includes(encodeURIComponent(TOKEN_A))).length, 1, 'the token was in exactly one request, the launch');
});

test('with the identity check and the token both asked for, the shop is read twice (the check, then the token) and the write goes out after both', async () => {
    const { r, p } = await go(['--product-id', A, '--with-request-extra', '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [SHOPINFO, SHOPINFO, STOCK, CANONLINE, WRITE, STOCK]);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
});

test('the shop id cannot be had: a platform refusal, an answer without one, one that is not digits, a login answer, a wall — nothing is written, no launch check is asked, exit as the failure says', async () => {
    const cases = [['refuse', 1, /code 40001/], ['no-id', 1, /SCHEMA_MISMATCH.*no usable shop id/], ['non-digit', 1, /SCHEMA_MISMATCH.*no usable shop id/], ['login', 77, /SESSION_EXPIRED|10008/], ['wall', 76, /RISK_CONTROL|429/]];
    for (const [mode, code, message] of cases) {
        for (const execute of [[], ['--execute']]) {
            const { r, p, state } = await go(['--product-id', A, '--with-request-extra', ...execute], fresh({ shopInfo: mode }));
            assert.equal(r.code, code, `${mode} ${execute.join('')}: ${r.err}`);
            assert.match(r.err, message, mode);
            assert.deepEqual(paths(p), [SHOPINFO], `${mode}: nothing else was sent`);
            assert.deepEqual(state.writes, []);
            assert.equal(state.checks.length, 0);
            assert.equal(r.err.includes(SHOP), false);
        }
    }
});

test('the option is a switch: with a value it is a usage error before a transport, and the other commands of the family do not take it', async () => {
    const p = platform(fresh());
    const r = await runCli(['fxg', 'product-online', '--product-id', A, '--with-request-extra=yes'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.equal(p.made, 0);
    const offline = platform(fresh());
    const other = await runCli(['fxg', 'product-offline', '--product-id', A, '--with-request-extra'], offline, COMMANDS);
    assert.equal(other.code, 2, 'the option belongs to the launch alone');
    assert.equal(offline.made, 0);
    assert.equal(Object.hasOwn(productOnline.options, 'with-request-extra'), true);
    assert.equal(Object.hasOwn(productOffline.options, 'with-request-extra'), false);
    const http = platform(fresh());
    const refused = await runCli(['fxg', 'product-online', '--product-id', A, '--with-request-extra', '--transport', 'http'], http, COMMANDS);
    assert.equal(refused.code, 2);
    assert.equal(http.made, 0);
});

test('a product the launch cannot take does not stop the token from being made for the ones it can: the first product OF THE BATCH (after the blocked and absent are left out) is the one the value is made from', async () => {
    const state = fresh();
    state.products.get(A).check_status = 4; // blocked: not directly launchable
    const { r } = await go(['--product-id', `${A},${B},${GONE}`, '--with-request-extra', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.writes.length, 1);
    assert.deepEqual(state.writes[0].ids, [B]);
    assert.equal(state.writes[0].fields['request_extra[_aToken]'], TOKEN_B, 'A was blocked and never sent, so the batch starts with B');
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
});

test('the help says what the option does, that the value is never printed, that it is off by default and that whether the platform needs it is not known', () => {
    const text = productOnline.help.replace(/\s+/g, ' ');
    for (const word of [
        '--with-request-extra also send the page\'s request_extra field', 'encodes the shop id, so it is never printed', 'OFF by default', 'costs one more read (the shop id)', 'is NOT known',
        'unless --with-request-extra is given this tool does not compute or imitate it', 'the result says which way the run went',
    ]) assert.ok(text.includes(word), word);
    assert.equal(typeof SPEC.prepare, 'function');
    assert.equal(typeof SPEC.describeFields, 'function');
});
