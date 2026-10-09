import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as priceSet from '../src/commands/fxg/price-set.mjs';
import { MAX_SKUS, readTargets } from '../src/commands/fxg/price-set.mjs';
import { LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, identityAnswer, makePlatform, runCli } from './fxg-write-helpers.mjs';

// fxg price-set: registered and previewable ONLY — the request that changes a SKU price is not in the local script store, so `--execute` is refused before
// anything is read or sent. What is tested is what the command does deliver: the input rules and units, the read it previews from, the plan, the approved-price
// guard, the identity precheck, the refusal, and that nothing is ever sent as a write. Every id, name and price here is made up.

const COMMANDS = { fxg: { 'price-set': priceSet } };
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const S11 = '1734000000000011';
const S12 = 1734000000000012;
const S21 = '1734000000000021';
const BAD = '1734000000000099';

const previews = () => new Map([
    [P1, { product_id: P1, spec_prices: [
        { id: S11, price: 1990, stock_num: 5, sell_properties: [{ value_name: '红色' }] },
        { id: S12, price: 2090, stock_num: 7, sell_properties: [{ value_name: '蓝色' }] },
    ] }],
    [P2, { product_id: P2, spec_prices: [{ id: S21, price: 590, stock_num: 3 }] }],
]);

function pricePlatform(state = { previews: previews() }) {
    return makePlatform(({ url }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname !== '/product/tproduct/previewDetail') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const data = state.previews.get(url.searchParams.get('product_id'));
        if (state.answer) return answered(url.href, state.answer);
        return data === undefined ? answered(url.href, { code: 10001, msg: '商品不存在' }) : answered(url.href, { code: 0, msg: 'success', data });
    });
}
const go = async (argv, state, { env } = {}) => {
    const p = pricePlatform(state);
    const r = await runCli(['fxg', 'price-set', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p };
};
const item = (r, id = S11) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const agree = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-price-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
const PREVIEW = 'GET /product/tproduct/previewDetail';

test('the fixture tells its fields apart: every SKU has its own id, price and stock', () => {
    const skus = [...previews().values()].flatMap((p) => p.spec_prices);
    for (const key of ['id', 'price', 'stock_num']) assert.equal(new Set(skus.map((s) => s[key])).size, skus.length, key);
});

test('a preview reads each product once and sends no write: the current and the requested price in yuan, the fen numbers, executable:false, no request, and a note that says so', async () => {
    const { r, p } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [PREVIEW], 'one read, no write of any kind');
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['19.90', '25.00', 'PREVIEW']);
    assert.equal(res.items[0].targetKind, 'sku_id');
    assert.deepEqual(res.fen, { [S11]: { current: 1990, desired: 2500 } });
    assert.deepEqual(res.productOfSku, { [S11]: P1 });
    assert.equal(res.executable, false);
    assert.match(res.notExecutable, /the request that changes a SKU price .* is not established/);
    assert.equal(res.request, undefined, 'no request is established, so none is shown');
    assert.match(res.note, /nothing was written and nothing can be: `--execute` is not available/);
    assert.doesNotMatch(res.note, /add --execute to write/);
    assert.match(r.err, /has no execution path/);
    assert.match(res.unit, /yuan with two decimals; the pages' code holds prices in fen \(price \/ 100; not seen on the wire\)/);
    assert.doesNotMatch(res.unit, /the platform holds prices in fen/);
    assert.match(res.evidence, /^B for the read .*C for the write/);
});

test('--execute is refused BEFORE anything is opened, read or sent: exit 2, the reason in words; --execute=false is an ordinary preview', async () => {
    for (const argv of [['--execute'], ['--execute=true'], ['--execute', '--expect-shop-id', SHOP]]) {
        const p = pricePlatform();
        const r = await runCli(['fxg', 'price-set', '--product-id', P1, '--sku-id', S11, '--to', '25', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, /--execute is not available for `fxg price-set`: the request that changes a SKU price/);
        assert.match(r.err, /Run it without --execute to preview/);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
    // with an agreement too
    const p = pricePlatform();
    const a = await runCli(['fxg', 'price-set', '--product-id', P1, '--agreement', agree([{ id: S11, to: '25' }]), '--execute'], p, COMMANDS);
    assert.equal(a.code, 2);
    assert.equal(p.made, 0);
    const preview = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute=false']);
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(preview.r.json().executed, false);
});

test('the amounts: 19.9 is 19.90, the price it already has is NO_CHANGE_NEEDED, a price above and below, and the fen numbers are exact', async () => {
    const { r } = await go(['--product-id', P1, '--sku-id', `${S11},${S12}`, '--to', '19.9']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([item(r, S11).outcome, item(r, S11).desiredValue], ['NO_CHANGE_NEEDED', '19.90']);
    assert.deepEqual([item(r, String(S12)).outcome, item(r, String(S12)).currentValue, item(r, String(S12)).desiredValue], ['PREVIEW', '20.90', '19.90']);
    assert.deepEqual(r.json().fen, { [S11]: { current: 1990, desired: 1990 }, [String(S12)]: { current: 2090, desired: 1990 } });
    const cheap = await go(['--product-id', P2, '--sku-id', S21, '--to', '0.01']);
    assert.equal(item(cheap.r, S21).currentValue, '5.90');
    assert.equal(item(cheap.r, S21).desiredValue, '0.01');
    assert.equal(cheap.r.json().fen[S21].desired, 1);
});

test('a SKU the products do not hold is not found (never "no price"); the found SKUs are still shown', async () => {
    const { r } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 25 }, { id: BAD, to: 25 }, { id: S21, to: '6.5' }])]);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, BAD).unlocated, true);
    assert.equal(item(r, BAD).currentValue, '(not found)');
    assert.deepEqual([item(r, S11).desiredValue, item(r, S21).desiredValue], ['25.00', '6.50']);
    assert.deepEqual(Object.keys(r.json().fen).sort(), [S11, S21].sort());
    assert.equal(r.json().productOfSku[S21], P2);
});

test('the approved price (--from): a SKU that no longer reads it shows STATE_CONFLICT (a run would refuse it) with exit 0 and a warning; a price that holds is clean; --from 19.9 means 19.90', async () => {
    const drift = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '18']);
    assert.equal(drift.r.code, 0, drift.r.err);
    assert.equal(item(drift.r).outcome, 'STATE_CONFLICT');
    assert.match(item(drift.r).detail, /approved baseline was 18\.00, but this target currently reads 19\.90/);
    assert.match(drift.r.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    const holds = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '19.9']);
    assert.equal(item(holds.r).outcome, 'PREVIEW');
    assert.doesNotMatch(holds.r.err, /PREVIEW\]/);
    const viaAgreement = await go(['--product-id', P1, '--agreement', agree([{ id: S11, to: 25, from: 19.9 }, { id: String(S12), to: '25', from: '20.00' }])]);
    assert.deepEqual([item(viaAgreement.r).outcome, item(viaAgreement.r, String(S12)).outcome], ['PREVIEW', 'STATE_CONFLICT']);
});

test('--online-data reaches the read: the 商品管理 page\'s own call (online_data=1 with the goods app\'s fields) instead of the 库存管理 picker\'s (the order app\'s fields), and only then', async () => {
    const on = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--online-data']);
    assert.equal(on.r.code, 0, on.r.err);
    assert.equal(on.p.requests[0].url, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P1}&online_data=1&appid=1&_bid=ffa_goods`);
    const off = await go(['--product-id', P1, '--sku-id', S11, '--to', '25']);
    assert.equal(off.p.requests[0].url, `https://fxg.jinritemai.com/product/tproduct/previewDetail?product_id=${P1}&appid=1&_bid=ffa_order&aid=4272`);
});

test('the identity precheck runs like for every write: another login is exit 79 and only the identity request is sent; a matching one lets the preview through', async () => {
    const other = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--expect-shop-id', SHOP], { previews: previews(), shop: OTHER_SHOP });
    assert.equal(other.r.code, 79);
    assert.deepEqual(paths(other.p), ['GET /shopuser/cb/price/shopInfo']);
    const same = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--expect-shop-id', SHOP]);
    assert.equal(same.r.code, 0, same.r.err);
    assert.deepEqual(paths(same.p), ['GET /shopuser/cb/price/shopInfo', PREVIEW]);
    assert.equal(same.r.json().transport.identity.verdict, 'MATCH');
});

test('the reads: one request per product, a few at a time; the platform\'s errors, a login answer and a wall are passed on (exit 1 / 77 / 76), the answer\'s shape is checked (SCHEMA_MISMATCH)', async () => {
    const two = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 25 }, { id: S21, to: 7 }])]);
    assert.deepEqual(paths(two.p), [PREVIEW, PREVIEW]);
    const missing = await go(['--product-id', '2000000000000000299', '--sku-id', S11, '--to', '25']);
    assert.equal(missing.r.code, 1);
    assert.match(missing.r.err, /\[PLATFORM_ERROR\].*code 10001.*商品不存在/);
    const login = await go(['--product-id', P1, '--sku-id', S11, '--to', '25'], { previews: previews(), answer: LOGIN_ANSWER });
    assert.equal(login.r.code, 77);
    const shape = await go(['--product-id', P1, '--sku-id', S11, '--to', '25'], { previews: previews(), answer: { code: 0, msg: 'success', data: { spec_prices: {} } } });
    assert.equal(shape.r.code, 1);
    assert.match(shape.r.err, /\[SCHEMA_MISMATCH\].*"data.spec_prices" is an object, not a list/);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'price-set', '--product-id', P1, '--sku-id', S11, '--to', '25'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.closed, wall.made);
    // the same SKU under two products is not something the tool can act on
    const dup = previews();
    dup.get(P2).spec_prices[0].id = S11;
    const d = await go(['--product-id', `${P1},${P2}`, '--sku-id', S11, '--to', '25'], { previews: dup });
    assert.equal(d.r.code, 1);
    assert.match(d.r.err, /SKU 1734000000000011 appears under two products/);
});

test('usage errors come before anything is opened or sent (and before a transport is made): prices in every form the page\'s arithmetic would round or reject', async () => {
    const tooManySkus = Array.from({ length: MAX_SKUS + 1 }, (_, i) => String(1734000000100000 + i)).join(',');
    const ok = ['--product-id', P1, '--sku-id', S11];
    const cases = [
        [], ['--sku-id', S11, '--to', '5'], ['--product-id', P1, '--to', '5'], ['--product-id', P1, '--sku-id', S11],
        ['--product-id', 'abc', '--sku-id', S11, '--to', '5'], ['--product-id', P1, '--sku-id', 'abc', '--to', '5'], ['--product-id', P1, '--sku-id', tooManySkus, '--to', '5'],
        ['--product-id', 'constructor', '--sku-id', S11, '--to', '5'], ['--product-id', P1, '--sku-id', '__proto__', '--to', '5'], ['--product-id', P1, '--sku-id', 'toString', '--to', '5'],
        ...['', '0', '0.00', '-1', '1.005', '1e3', ' 12 ', '12.', '.5', '1,000', '0x10', '+5', 'abc', '10000000', 'constructor', '__proto__', '19,90', '19元'].map((v) => [...ok, '--to', v]),
        [...ok, '--to', '5', '--from', 'abc'], [...ok, '--to', '5', '--from', '0'], [...ok, '--to', '5', '--from', '-1'], [...ok, '--to', '5', '--from', ''],
        ['--product-id', P1, '--sku-id', `${S11},${S21}`, '--to', '5', '--from', '5'],
        ['--product-id', P1, '--agreement', '/nonexistent/agreement.json'], ['--agreement', agree([{ id: S11, to: 5 }])],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5 }]), '--sku-id', S11], ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5 }]), '--to', '5'],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5 }]), '--from', '5'],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: 0 }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: -1 }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: 1.005 }])],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: '1e3' }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: true }])],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5, from: 'x' }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5, from: 0 }])],
        [...ok, '--to', '5', '--execute=maybe'], [...ok, '--to', '5', '--bogus'],
        [...ok, '--to', '5', '--transport', 'http'], [...ok, '--to', '5', '--transport', 'http', '--session-file', '/x'], [...ok, '--to', '5', '--session-file', '/x'],
    ];
    for (const argv of cases) {
        const p = pricePlatform();
        const r = await runCli(['fxg', 'price-set', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 130)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 130));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 130)}`);
    }
});

test('--transport http is refused like for every write; DY_TRANSPORT does not turn the preview into an HTTP run', async () => {
    const p = pricePlatform();
    const r = await runCli(['fxg', 'price-set', '--product-id', P1, '--sku-id', S11, '--to', '25', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await go(['--product-id', P1, '--sku-id', S11, '--to', '25'], undefined, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('readTargets: the prices as fen, the guard on one SKU, agreement targets in yuan text or numbers', () => {
    const t = (o) => readTargets({ 'product-id': P1, ...o });
    assert.deepEqual(t({ 'sku-id': S11, to: '19.9' }), { productIds: [P1], targets: [{ id: S11, fen: 1990, from: null }] });
    assert.deepEqual(t({ 'sku-id': `${S11},${S21}`, to: '0.01' }).targets.map((x) => x.fen), [1, 1]);
    assert.equal(t({ 'sku-id': S11, to: '5', from: '4.5' }).targets[0].from, 450);
    const file = agree([{ id: S11, to: 19.9, from: '20' }, { id: S21, to: '0.07' }]);
    assert.deepEqual(t({ agreement: file }).targets, [{ id: S11, fen: 1990, from: 2000 }, { id: S21, fen: 7, from: null }]);
});

test('help: says what it is, that --execute is not available and why, the evidence grade, the units and that there is no request in the result', () => {
    const first = priceSet.help.split('\n')[0];
    // the first line is what `dy` prints in its command list: it must not tell an operator that a command which can never write "is a preview unless --execute" (both reviewers of the third round)
    assert.match(first, /^dy fxg price-set — .*\(WRITE command, PREVIEW ONLY: --execute is refused, no execution path\)$/);
    assert.doesNotMatch(first, /a preview unless --execute/);
    const text = priceSet.help.replace(/\s+/g, ' ');
    // the option list must not describe --execute as something that writes: it is refused
    assert.doesNotMatch(text, /--execute write it|Without this flag nothing is written|a preview unless --execute/);
    assert.match(text, /--execute REFUSED \(exit 2, before anything is read or sent\): this command has no execution path\. Without it the run is the preview: the SKUs are read, nothing is written\./);
    assert.match(text, /--expect-shop-id/);
    for (const word of ['registered and previewable ONLY', 'evidence grade C for the key request', '`--execute` is refused before anything is read or sent (exit 2)', 'the pages\' code holds prices in fen', 'not seen on the wire',
        'currentValue / desiredValue', 'has no `request`', '--from <yuan>', '--agreement']) assert.ok(text.includes(word), word);
});
