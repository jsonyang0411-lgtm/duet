import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as stockSet from '../src/commands/fxg/stock-set.mjs';
import * as skuList from '../src/commands/fxg/sku-list.mjs';
import { batchUpdateStockBody, batchUpdateStockRequest, parseStockAnswer, readTargets, updateStockItems } from '../src/commands/fxg/stock-set.mjs';
import { SITES } from '../src/sites.mjs';
import {
    LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, identityAnswer, loseConnection, makePlatform, refusedBeforeStart, runCli,
} from './fxg-write-helpers.mjs';

// fxg stock-set: the whole matrix of test/write-reference.test.mjs for one write command, through the real dispatch (io.commands), a real PageTransport
// over a fake DevTools connection, and a stateful fake platform. The platform answers only in the shapes the page's code reads: the list of the
// 「批量改库存」 modal (need_sku=1, rows with skus) and the per-product results of POST /product/tproduct/batchUpdateStock. Every id, name and number
// here is made up.

const COMMANDS = { fxg: { 'stock-set': stockSet, 'sku-list': skuList } };
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const P3 = '2000000000000000203';
const S11 = '1734000000000011'; // P1, sent by the platform as a string
const S12 = 1734000000000012; // P1, sent by the platform as a JSON number — the request must send it back as a number
const S21 = '1734000000000021'; // P2, a product without specs
const S31 = '1734000000000031'; // P3
const BAD = '1734000000000099'; // no such SKU
const D1 = 7100000000000001;
const D2 = '7100000000000002';
const D3 = 7100000000000003;
const D4 = 7100000000000004;
const QUERY = 'appid=1&_bid=ffa_goods';
// The limits are written out here on purpose: the page's number input is `max: 1e7` (raw 21543 of 57569.ec2b9d8d.js) and this tool takes at most 100 SKUs a run.
const CEILING = 10000000;
const SKU_CEILING = 100;

const initial = () => new Map([
    [P1, { name: '测试商品甲', skus: new Map([
        [S11, { raw: S11, stock: 5, props: [{ value_name: '红色', value_spec_detail_id: D1 }, { value_name: 'M', value_spec_detail_id: D2 }] }],
        [String(S12), { raw: S12, stock: 7, props: [{ value_name: '蓝色', value_spec_detail_id: D3 }, { value_name: 'L', value_spec_detail_id: D4 }] }],
    ]) }],
    [P2, { name: '测试商品乙', skus: new Map([[S21, { raw: S21, stock: 3, props: [] }]]) }],
    [P3, { name: '测试商品丙', skus: new Map([[S31, { raw: S31, stock: 9, props: [{ value_name: '黑色', value_spec_detail_id: 7100000000000005 }] }]]) }],
]);
const fresh = (write = 'ok', extra = {}) => ({ products: initial(), write, writes: [], lists: 0, listAsked: [], ...extra });
const stockOf = (state, product, sku) => state.products.get(product).skus.get(String(sku)).stock;

const rowOf = (id, p) => ({
    product_id: id, name: p.name, stock_num: [...p.skus.values()].reduce((a, s) => a + s.stock, 0), status: 0, check_status: 3,
    skus: [...p.skus.values()].map((s) => ({ id: s.raw, stock_num: s.stock, ...(s.props.length ? { sell_properties: s.props } : {}) })),
});

/** The platform: identity, the modal's list (need_sku) with an x-tt-logid per list answer, and POST /product/tproduct/batchUpdateStock with the failure mode `state.write`. */
function stockPlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/product/tproduct/list') {
            state.lists += 1;
            const ids = (url.searchParams.get('id_name_code') ?? '').split(',');
            state.listAsked.push(ids);
            state.onList?.(ids, state.lists);
            const rows = ids.filter((id) => state.products.has(id)).map((id) => rowOf(id, state.products.get(id)));
            return answered(url.href, { st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 100 }, state.noLogId ? {} : { logId: state.logIdOf ? state.logIdOf(state.lists) : `LOGLIST${state.lists}` });
        }
        if (url.pathname === '/product/tproduct/batchUpdateStock') {
            const b = JSON.parse(body);
            state.writes.push({ url: url.href, query: [...url.searchParams], headers, text: body, body: b });
            const ids = b.update_stock_items.map((it) => it.product_id);
            const apply = (skip = []) => {
                for (const it of b.update_stock_items) {
                    if (skip.includes(it.product_id)) continue;
                    for (const s of it.stock_item_info) {
                        const sku = state.products.get(it.product_id).skus.get(String(s.sku_id));
                        if (b.stock_incremental) sku.stock += s.stock_inc_info.stock_inc_num;
                        else sku.stock = s.stock_num;
                    }
                }
            };
            const okRows = (list) => list.map((id) => ({ product_id: id, code: 0, msg: '' }));
            switch (state.write) {
                case 'ok': apply(); return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
                case 'ignored': return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
                case 'named-failure':
                    apply([ids[0]]);
                    return answered(url.href, { code: 0, msg: 'success', data: [{ product_id: ids[0], code: 5001, msg: `库存设置失败 ${state.shop ?? SHOP}` }, ...okRows(ids.slice(1))] });
                case 'unnamed-failure': apply(); return answered(url.href, { code: 0, msg: 'success', data: [{ code: 5002, msg: 'system busy' }, ...okRows(ids)] });
                case 'not-a-list': apply(); return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'no-data': apply(); return answered(url.href, { code: 0, msg: 'success' });
                case 'empty-list': apply(); return answered(url.href, { code: 0, msg: 'success', data: [] });
                case 'bad-rows': apply(); return answered(url.href, { code: 0, msg: 'success', data: [null, { product_id: ids[0], code: '0' }, ...okRows(ids)] });
                case 'stranger': apply(); return answered(url.href, { code: 0, msg: 'success', data: [...okRows(ids), { product_id: P3, code: 0, msg: '' }] });
                case 'twice': apply(); return answered(url.href, { code: 0, msg: 'success', data: [...okRows(ids), ...okRows(ids.slice(0, 1))] });
                case 'one-missing': apply(); return answered(url.href, { code: 0, msg: 'success', data: okRows(ids.slice(0, 1)) });
                case 'huge-id': apply(); return answered(url.href, null, { text: `{"code":0,"msg":"success","data":[{"product_id":${ids[0]},"code":0,"msg":""}]}` });
                case 'refuse': return answered(url.href, { code: 40001, msg: `库存设置失败 ${state.shop ?? SHOP}` });
                case 'lost': apply(); return loseConnection();
                case 'lost-unapplied': return loseConnection();
                case 'empty': apply(); return answered(url.href, null, { text: '' });
                case 'wall': return answered(url.href, {}, { status: 429 });
                case 'login': return answered(url.href, LOGIN_ANSWER);
                case 'server-error': apply(); return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
                case 'not-started': return refusedBeforeStart;
                case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
                case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
                case 'concurrent-order': // an order took 2 items from every SKU between our read and the platform applying the write
                    for (const it of b.update_stock_items) for (const s of it.stock_item_info) state.products.get(it.product_id).skus.get(String(s.sku_id)).stock -= 2;
                    apply();
                    return answered(url.href, { code: 0, msg: 'success', data: okRows(ids) });
                default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
            }
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}

const go = async (argv, state, { env } = {}) => {
    const p = stockPlatform(state);
    const r = await runCli(['fxg', 'stock-set', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = S11) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const LIST = 'GET /product/tproduct/list';
const WRITE = 'POST /product/tproduct/batchUpdateStock';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const agree = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-stock-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

test('the fixture tells its fields apart: every SKU has its own id, stock and spec ids, the ids come in both types, and the two products differ', () => {
    const skus = [...initial().values()].flatMap((p) => [...p.skus.values()]);
    for (const key of ['raw', 'stock']) assert.equal(new Set(skus.map((s) => s[key])).size, skus.length, key);
    const details = skus.flatMap((s) => s.props.map((x) => x.value_spec_detail_id));
    assert.equal(new Set(details.map(String)).size, details.length);
    assert.deepEqual(new Set(skus.map((s) => typeof s.raw)), new Set(['string', 'number']));
    assert.equal(new Set([...initial().values()].map((p) => p.name)).size, 3);
    assert.equal(rowOf(P1, initial().get(P1)).stock_num, 12, 'the product\'s stock is the sum of its SKUs, not any one of them');
});

test('a preview reads once and writes nothing: the current and requested stock side by side, and the request a run would send, req_token from the list answer', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [LIST], 'one read, no write');
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['5', '25', 'PREVIEW']);
    assert.equal(res.items[0].targetKind, 'sku_id');
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, '/product/tproduct/batchUpdateStock');
    assert.deepEqual(res.request.query, { appid: '1', _bid: 'ffa_goods' });
    assert.deepEqual(Object.keys(res.request.body), ['req_token', 'stock_incremental', 'update_stock_items', 'appid', '_bid']);
    assert.equal(res.request.body.req_token, 'LOGLIST1');
    assert.equal(res.request.body.stock_incremental, false);
    assert.equal(res.request.body.update_stock_items[0].stock_item_info[0].stock_num, 25);
    assert.equal(res.reqToken.available, true);
    assert.equal('restoreAgreement' in res, false, 'nothing may have changed, so there is nothing to hand out an agreement for');
    assert.equal(res.stockMode.startsWith('set'), true);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.doesNotMatch(r.err, /did not hand over the x-tt-logid/);
    noSecrets(r);
});

test('request fidelity, --to: the request a run sends is, literally, the one the page code builds (method, path, query, content type, JSON body and its key order)', async () => {
    const { p, state, r } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = p.requests.find((x) => x.method === 'POST');
    assert.equal(sent.url, `https://fxg.jinritemai.com/product/tproduct/batchUpdateStock?${QUERY}`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(sent.body, '{"req_token":"LOGLIST1","stock_incremental":false,"update_stock_items":[{"product_id":"2000000000000000201","stock_item_info":['
        + '{"spec_detail_ids":["7100000000000001","7100000000000002"],"stock_num":25,"sku_type":0,"stock_num_map":{},"sku_id":"1734000000000011","sku_name":"红色/M","exclude_stock":false}]}],"appid":1,"_bid":"ffa_goods"}');
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'update_scene']) {
        assert.equal(new URL(sent.url).searchParams.has(added), false, added);
        assert.equal(added in state.writes[0].body, false, added);
    }
    // the same request from the exported builder
    const built = batchUpdateStockRequest(SITES.fxg, { reqToken: 'LOGLIST1', incremental: false, entries: [{ product: P1, sku: { specDetailIds: ['7100000000000001', '7100000000000002'], stockNum: 5, skuIdRaw: S11, name: '红色/M' }, value: 25 }] });
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
});

test('request fidelity, --add: stock_incremental true, stock_num stays the SKU\'s current stock, stock_inc_info carries the increment; a numeric SKU id goes back as a number; a product without specs sends empty spec ids and name', async () => {
    const { p, state, r } = await go(['--product-id', `${P1},${P2}`, '--sku-id', `${S12},${S21}`, '--add', '4', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.find((x) => x.method === 'POST').body, '{"req_token":"LOGLIST1","stock_incremental":true,"update_stock_items":['
        + '{"product_id":"2000000000000000201","stock_item_info":[{"spec_detail_ids":["7100000000000003","7100000000000004"],"stock_num":7,"sku_type":0,"stock_num_map":{},"sku_id":1734000000000012,"sku_name":"蓝色/L","stock_inc_info":{"stock_inc_num":4},"exclude_stock":false}]},'
        + '{"product_id":"2000000000000000202","stock_item_info":[{"spec_detail_ids":[],"stock_num":3,"sku_type":0,"stock_num_map":{},"sku_id":"1734000000000021","sku_name":"","stock_inc_info":{"stock_inc_num":4},"exclude_stock":false}]}],"appid":1,"_bid":"ffa_goods"}');
    assert.equal(stockOf(state, P1, S12), 11);
    assert.equal(stockOf(state, P2, S21), 7);
    assert.equal(item(r, String(S12)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, S21).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore.map((x) => [x.targetId, x.to, x.from]), [[String(S12), '7', '11'], [S21, '3', '7']]);
    assert.match(r.json().stockMode, /^add/);
});

test('two SKUs of one product are one entry with two stock_item_info; SKUs of two products are two entries, in the order asked; the request names a product once', async () => {
    const { state, r } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S21, to: 30 }, { id: String(S12), to: 31 }, { id: S11, to: 32 }]), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const items = state.writes[0].body.update_stock_items;
    assert.deepEqual(items.map((i) => i.product_id), [P2, P1]);
    assert.deepEqual(items[1].stock_item_info.map((s) => s.sku_id), [S12, S11]);
    assert.deepEqual(items[1].stock_item_info.map((s) => s.stock_num), [31, 32]);
    assert.equal(state.writes.length, 1);
});

test('a real write: identity first, the SKUs read once, ONE write, the read-back — VERIFIED_SUCCESS, with what it was before; the restore is the old value', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, LIST, WRITE, LIST]);
    assert.equal(state.writes.length, 1);
    assert.equal(stockOf(state, P1, S11), 25);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 25);
    assert.deepEqual(res.restore, [{ targetId: S11, to: '5', from: '25' }], 'the way back: --to 5, guarded by 25');
    assert.deepEqual(res.productOfSku, { [S11]: P1 });
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 4);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    assert.equal(state.writes[0].body.req_token, 'LOGLIST1', 'the token of the list answer the SKU rows came from');
    noSecrets(r);
});

test('req_token is the x-tt-logid of the LATEST list answer read before the send — the page reads it at submit time, the newest /product/tproduct/list answer that carried one — so after a conflict re-read it is the re-read\'s', async () => {
    const { state, r, p } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '5', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [LIST, LIST, WRITE, LIST]);
    assert.equal(state.lists, 3);
    assert.equal(state.writes[0].body.req_token, 'LOGLIST2', 'the re-read just before the send is the newest list answer');
    assert.equal(r.json().request.body.req_token, 'LOGLIST2', 'the request the result shows is the one that was sent');
    assert.equal(r.json().reqToken.available, true);
    // without a conflict re-read the pre-read is the latest one
    const plain = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh());
    assert.equal(plain.state.writes[0].body.req_token, 'LOGLIST1');
    // two guarded products are re-read one after the other: the LAST of those reads is the newest
    const two = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 15, from: 5 }, { id: S21, to: 17, from: 3 }]), '--execute'], fresh());
    assert.equal(two.r.code, 0, two.r.err);
    assert.equal(two.state.lists, 4, 'pre-read, one re-read per product, read-back');
    assert.equal(two.state.writes[0].body.req_token, 'LOGLIST3');
    // an answer that carries no x-tt-logid is not recorded by the page (only answers with the header enter window.logids): the older token stays the newest one
    const bare = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '5', '--execute'], fresh('ok', { logIdOf: (n) => (n === 2 ? undefined : `LOGLIST${n}`) }));
    assert.equal(bare.r.code, 0, bare.r.err);
    assert.equal(bare.state.writes[0].body.req_token, 'LOGLIST1');
    // the preview does no conflict re-read, so it shows the pre-read's token
    const preview = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '5'], fresh());
    assert.equal(preview.r.json().request.body.req_token, 'LOGLIST1');
    // a newest answer whose logId leaves no token (nothing before its first "-") means no request is built: nothing is sent
    const empty = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '5', '--execute'], fresh('ok', { logIdOf: (n) => (n === 2 ? '-x' : `LOGLIST${n}`) }));
    assert.equal(empty.r.code, 1);
    assert.deepEqual(empty.state.writes, []);
    assert.equal(item(empty.r).notSent, true);
});

test('req_token is the x-tt-logid cut at its first "-", the way the page cuts it (it keeps "<ts>-<logid>-<path>-<status>" and reads the second piece): the preview and the sent body agree', async () => {
    const asked = ['--product-id', P1, '--sku-id', S11, '--to', '25'];
    const preview = await go(asked, fresh('ok', { logIdOf: () => 'AB12-CD34-EF56' }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(preview.r.json().request.body.req_token, 'AB12');
    assert.equal(preview.r.json().reqToken.available, true);
    const real = await go([...asked, '--execute'], fresh('ok', { logIdOf: (n) => `TR${n}-zzq-9` }));
    assert.equal(real.r.code, 0, real.r.err);
    assert.equal(real.state.writes[0].body.req_token, 'TR1');
    assert.equal(real.state.writes[0].text.includes('zzq'), false, 'nothing after the first "-" is sent');
    assert.equal(item(real.r).outcome, 'VERIFIED_SUCCESS');
});

test('a logId with nothing before its first "-" is no token: a preview shows req_token null, a real run sends NOTHING (FAILED, notSent)', async () => {
    const preview = await go(['--product-id', P1, '--sku-id', S11, '--to', '25'], fresh('ok', { logIdOf: () => '-x' }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(preview.r.json().request.body.req_token, null);
    assert.equal(preview.r.json().reqToken.available, false);
    assert.match(preview.r.err, /did not hand over the x-tt-logid/);
    const real = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('ok', { logIdOf: () => '-x' }));
    assert.equal(real.r.code, 1);
    assert.deepEqual(real.state.writes, []);
    assert.deepEqual(paths(real.p), [LIST]);
    assert.equal(item(real.r).outcome, 'FAILED');
    assert.equal(item(real.r).notSent, true);
    assert.match(item(real.r).detail, /nothing before its first "-"/);
    assert.equal(real.r.json().platformWrites, 0);
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(paths(p), [IDENTITY]);
    assert.deepEqual(state.writes, []);
    assert.equal(stockOf(state, P1, S11), 5);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate)', async () => {
    const { r } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the targets: already at the stock is NO_CHANGE_NEEDED, a SKU the products do not hold is never sent, a SKU of a product that is not listed is not found — and only the SKU that changes is in the request', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 5 }, { id: String(S12), to: 8 }, { id: BAD, to: 1 }, { id: S31, to: 1 }]), '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r, S11).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, String(S12)).outcome, 'VERIFIED_SUCCESS');
    for (const id of [BAD, S31]) {
        assert.equal(item(r, id).outcome, 'FAILED', id);
        assert.equal(item(r, id).unlocated, true, id);
        assert.equal(item(r, id).notSent, true, id);
        assert.equal(item(r, id).currentValue, '(not found)', id);
    }
    assert.match(item(r, BAD).detail, /not found; nothing was sent for it|no SKU with this id among the SKUs of the listed products/);
    assert.deepEqual(state.writes[0].body.update_stock_items, [{ product_id: P1, stock_item_info: [state.writes[0].body.update_stock_items[0].stock_item_info[0]] }]);
    assert.equal(state.writes[0].body.update_stock_items[0].stock_item_info[0].sku_id, S12);
    assert.equal(stockOf(state, P3, S31), 9, 'P3 was not one of the listed products and is untouched');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
});

test('a stock of zero is a real value: --to 0 is sent (stock_num 0, never dropped), and a SKU already at 0 is NO_CHANGE_NEEDED', async () => {
    const state = fresh();
    state.products.get(P2).skus.get(S21).stock = 0;
    const one = await go(['--product-id', P1, '--sku-id', S11, '--to', '0', '--execute'], state);
    assert.equal(one.r.code, 0, one.r.err);
    assert.equal(one.state.writes[0].body.update_stock_items[0].stock_item_info[0].stock_num, 0);
    assert.equal(stockOf(one.state, P1, S11), 0);
    const same = await go(['--product-id', P2, '--sku-id', S21, '--to', '0', '--execute'], state);
    assert.equal(same.r.code, 0, same.r.err);
    assert.equal(item(same.r, S21).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(same.state.writes.length, 1, 'still only the first write');
    // the page's ceiling is fine
    const top = await go(['--product-id', P1, '--sku-id', S11, '--to', String(CEILING), '--execute'], fresh());
    assert.equal(top.r.code, 0, top.r.err);
    assert.equal(stockOf(top.state, P1, S11), CEILING);
});

test('a SKU whose stock would go below 0 is blocked (the page refuses it) and never sent; a spec-detail id that is a number above 2^53 blocks its SKU too', async () => {
    const state = fresh();
    state.products.get(P1).skus.get(S11).stock = -3; // data the platform could hold: the page validates the typed number, not this
    state.products.get(P2).skus.get(S21).props = [{ value_name: 'X', value_spec_detail_id: 9007199254740993 }];
    const { r, state: s } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 1 }, { id: S21, to: 4 }, { id: String(S12), to: 8 }]), '--execute'], state);
    assert.equal(item(r, S11).outcome, 'VERIFIED_SUCCESS', 'setting a negative stock to 1 is fine');
    assert.equal(item(r, S21).outcome, 'FAILED');
    assert.equal(item(r, S21).blocked, true);
    assert.equal(item(r, S21).notSent, true);
    assert.match(item(r, S21).detail, /a spec-detail id of this SKU is a number above 2\^53/);
    assert.equal(s.writes[0].body.update_stock_items.flatMap((i) => i.stock_item_info.map((x) => String(x.sku_id))).sort().join(), [S11, String(S12)].sort().join());
    // a stock that read below 0 cannot be written back by this command (the page's input takes 0 and up): it is not in the ready agreement, and is listed with the reason
    assert.deepEqual(r.json().restoreAgreement, { targets: [{ id: String(S12), to: '7', from: '8' }] });
    assert.deepEqual(r.json().restoreSkipped, [{ id: S11, to: '-3', why: `a stock below 0 cannot be set (the page's input takes 0 to ${CEILING})` }]);
    // --add on a negative stock that stays negative
    const neg = fresh();
    neg.products.get(P1).skus.get(S11).stock = -9;
    const add = await go(['--product-id', P1, '--sku-id', S11, '--add', '4', '--execute'], neg);
    assert.equal(item(add.r).outcome, 'FAILED');
    assert.equal(item(add.r).blocked, true);
    assert.match(item(add.r).detail, /the stock after the change would be -5.*「修改后库存不能小于0」/);
    assert.deepEqual(add.state.writes, []);
});

test('the approved stock (--from) no longer holds: STATE_CONFLICT, no write; a preview says so and still exits 0; a baseline that holds is clean', async () => {
    const stale = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '9', '--execute'], fresh());
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was 9, but this target currently reads 5/);
    assert.deepEqual(paths(stale.p), [LIST]);
    assert.deepEqual(stale.state.writes, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const preview = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '9'], fresh());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.r.json().request, undefined, 'nothing would be sent');
    const ok = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '5'], fresh());
    assert.equal(item(ok.r).outcome, 'PREVIEW');
    assert.doesNotMatch(ok.r.err, /PREVIEW\]/);
});

test('the stock moved between the read and the send: the conflict re-read finds it — STATE_CONFLICT, no write', async () => {
    const moving = fresh('ok', { onList: (ids, n) => { if (n === 2) moving.products.get(P1).skus.get(S11).stock = 6; } });
    const { r, p } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '5', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved 5, now 6\)/);
    assert.deepEqual(paths(p), [LIST, LIST]);
    assert.deepEqual(moving.writes, []);
    // a SKU that vanished from the list in between cannot be re-read: also STATE_CONFLICT
    const gone = fresh('ok', { onList: (ids, n) => { if (n === 2) gone.products.get(P1).skus.delete(S11); } });
    const g = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--from', '5', '--execute'], gone);
    assert.equal(item(g.r).outcome, 'STATE_CONFLICT');
    assert.match(item(g.r).detail, /could not be re-read immediately before writing/);
});

test('the conflict re-read is once per PRODUCT, not per SKU: four guarded SKUs of two products cost two extra reads, and the read-back is one request', async () => {
    const file = agree([{ id: S11, to: 15, from: 5 }, { id: String(S12), to: 16, from: 7 }, { id: S21, to: 17, from: 3 }]);
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--agreement', file, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [LIST, LIST, LIST, WRITE, LIST]);
    assert.deepEqual(state.listAsked, [[P1, P2], [P1], [P2], [P1, P2]], 'the pre-read names both products in ONE request; a re-read names one; the read-back names both');
    assert.equal(r.json().items.every((it) => it.outcome === 'VERIFIED_SUCCESS'), true);
});

test('the platform names one PRODUCT as failed and applies the other: every listed SKU of it is FAILED with its words (an account id masked), the other product VERIFIED — PARTIAL, exit 1', async () => {
    const { r, state } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 25 }, { id: String(S12), to: 26 }, { id: S21, to: 27 }]), '--execute'], fresh('named-failure'));
    assert.equal(r.code, 1);
    assert.equal(stockOf(state, P1, S11), 5, 'the fake platform did not apply the product it failed');
    assert.equal(stockOf(state, P2, S21), 27);
    for (const id of [S11, String(S12)]) {
        assert.equal(item(r, id).outcome, 'FAILED', id);
        assert.match(item(r, id).detail, /^库存设置失败 <digits>/, id);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/, id);
    }
    assert.equal(item(r, S21).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, [{ targetId: S21, to: '3', from: '27' }], 'only the SKU that may have changed keeps its way back');
});

test('an error the platform names nobody for while every SKU reads back as requested: nobody is a success — UNCERTAIN, exit 1, the platform\'s words in a note', async () => {
    const { r, state } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 25 }, { id: S21, to: 27 }]), '--execute'], fresh('unnamed-failure'));
    assert.equal(stockOf(state, P1, S11), 25);
    assert.equal(stockOf(state, P2, S21), 27);
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(item(r).detail, /did not attribute to any target/);
    assert.match(r.err, /system busy/);
    assert.match(r.json().notes.join(' '), /system busy/, 'the words are in the result, not only on stderr');
});

test('an answer that is not the list the page reads (an object, nothing, a stranger, a repeated product, a product it never mentions, rows without a numeric code) is never a success: the read-back decides and it is UNCERTAIN', async () => {
    for (const mode of ['not-a-list', 'no-data', 'bad-rows', 'stranger', 'twice', 'one-missing', 'empty-list']) {
        const { r, state } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 25 }, { id: S21, to: 27 }]), '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(state.writes.length, 1, mode);
        for (const id of [S11, S21]) assert.equal(item(r, id).outcome, 'OBSERVED_DESIRED_STATE', `${mode} ${id}`);
        assert.match(item(r, S11).detail, /structurally inconsistent|did not attribute|never mentioned this one/, mode);
    }
    // an EMPTY list acknowledges no product either: the page reads one { product_id, code } row per product (it does nothing at all with an empty list), so the read-back alone never makes it VERIFIED
    const empty = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('empty-list'));
    assert.equal(empty.r.code, 1);
    assert.equal(stockOf(empty.state, P1, S11), 25, 'the fake platform did apply it: the read-back shows the value, and that is all it shows');
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /product_id 2000000000000000201 was a target of this write but appears nowhere in the answer/);
});

test('two SKUs of one product that the answer never mentions: each is INDETERMINATE and the anomaly is named ONCE (the product is expected once, not once per SKU)', async () => {
    // the request lists P2 first; 'one-missing' answers only the first product of the request, so P1 (two targeted SKUs) is the one it leaves out
    const { r } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S21, to: 27 }, { id: S11, to: 25 }, { id: String(S12), to: 26 }]), '--execute'], fresh('one-missing'));
    assert.equal(r.code, 1);
    for (const id of [S11, String(S12)]) {
        const detail = item(r, id).detail;
        assert.match(detail, /product_id 2000000000000000201 was a target of this write but appears nowhere in the answer/, id);
        assert.equal(detail.split('appears nowhere in the answer').length - 1, 1, `${id}: named once`);
    }
    assert.equal(r.json().anomalies.filter((a) => /appears nowhere/.test(a)).length, 1, 'once in the run\'s anomalies too');
});

test('a product id the platform sends as a number too large to be read exactly cannot be attributed: every target INDETERMINATE, no read-back is trusted, exit 1', async () => {
    const { r, p } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('huge-id'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the answer could not be read/);
    assert.equal(paths(p).at(-1), WRITE, 'no read-back after an unreadable answer');
});

test('the platform refuses the whole batch: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 25 }, { id: S21, to: 27 }]), '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    for (const id of [S11, S21]) {
        assert.equal(item(r, id).outcome, 'FAILED', id);
        assert.match(item(r, id).detail, /the platform refused this write and said why: code 40001 — 库存设置失败 <digits>/, id);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/, id);
    }
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(stockOf(state, P1, S11), 5);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent; the restore is kept', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('lost'));
    assert.equal(stockOf(state, P1, S11), 25, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: S11, to: '5', from: '25' }]);
});

test('the connection is lost and the platform never applied the write: counted and INDETERMINATE (the read-back shows the old stock), never "not sent"', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(stockOf(state, P1, S11), 5);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old stock), exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('--add while an order takes stock: the platform adds to ITS stock, so the read-back differs from current + n and is ACCEPTED_UNVERIFIED with both numbers in the words — never VERIFIED', async () => {
    const { r, state } = await go(['--product-id', P1, '--sku-id', S11, '--add', '4', '--execute'], fresh('concurrent-order'));
    assert.equal(stockOf(state, P1, S11), 7, 'the platform kept the concurrent order: 5 - 2 + 4');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows 7, which is neither the previous value \(5\) nor the requested 9/);
    assert.equal(item(r).observedValue, 7);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(login.r.json().stop.requestSent, true);
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the write was sent, the rows say the read stopped, exit 76', async () => {
    const state = fresh('ok');
    const p = makePlatform(({ url, body }) => {
        if (url.pathname === '/product/tproduct/list') {
            state.lists += 1;
            if (state.lists > 1) return answered(url.href, {}, { status: 429 });
            const rows = (url.searchParams.get('id_name_code') ?? '').split(',').filter((id) => state.products.has(id)).map((id) => rowOf(id, state.products.get(id)));
            return answered(url.href, { st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 100 }, { logId: 'LOGLIST1' });
        }
        state.writes.push(body);
        state.products.get(P1).skus.get(S11).stock = 25;
        return answered(url.href, { code: 0, msg: 'success', data: [{ product_id: P1, code: 0, msg: '' }] });
    });
    const r = await runCli(['fxg', 'stock-set', '--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], p, COMMANDS);
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.equal(p.closed, p.made);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the pre-read counts: a request the page refused to start counts for nothing');
});

test('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--product-id', P1, '--sku-id', S11, '--to', '25', '--execute'], fresh('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
    assert.equal(wall.r.json().stop.requestSent, false);
});

test('without the list answer\'s x-tt-logid (the transports\' results carry none today) a real run sends NOTHING: every target FAILED, notSent, platformWrites 0, exit 1 — and says why', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--agreement', agree([{ id: S11, to: 25 }, { id: S21, to: 27 }]), '--execute'], fresh('ok', { noLogId: true }));
    assert.equal(r.code, 1);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(paths(p), [LIST], 'the pre-read only; no write, no read-back');
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    for (const id of [S11, S21]) {
        assert.equal(item(r, id).outcome, 'FAILED', id);
        assert.equal(item(r, id).notSent, true, id);
        assert.match(item(r, id).detail, /req_token is the x-tt-logid response header of the list answer/, id);
        assert.match(item(r, id).detail, /nothing was sent/, id);
    }
    assert.equal(r.json().reqToken.available, false);
    assert.deepEqual(r.json().restore, []);
    // the preview of the same call works, shows req_token null, and says on stderr that a real run would send nothing
    const preview = await go(['--product-id', P1, '--sku-id', S11, '--to', '25'], fresh('ok', { noLogId: true }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(preview.r.json().request.body.req_token, null);
    assert.match(preview.r.err, /did not hand over the x-tt-logid of the list answer/);
    assert.equal(item(preview.r).outcome, 'PREVIEW');
    // ... and a run with nothing to send needs no token: NO_CHANGE_NEEDED is fine
    const noop = await go(['--product-id', P1, '--sku-id', S11, '--to', '5', '--execute'], fresh('ok', { noLogId: true }));
    assert.equal(noop.r.code, 0, noop.r.err);
    assert.equal(item(noop.r).outcome, 'NO_CHANGE_NEEDED');
});

test('a written agreement: several SKUs, each with its own approved stock; the one that drifted is refused, the others are written; the restore of the run undoes them, and a stale restore is refused', async () => {
    const file = agree([{ id: S11, to: 15, from: 5 }, { id: String(S12), to: 16, from: 9 }, { id: S21, to: 17, from: 3 }]);
    const state = fresh();
    const first = await go(['--product-id', `${P1},${P2}`, '--agreement', file, '--execute'], state);
    assert.equal(first.r.code, 1);
    assert.equal(item(first.r, S11).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(first.r, String(S12)).outcome, 'STATE_CONFLICT');
    assert.equal(item(first.r, S21).outcome, 'VERIFIED_SUCCESS');
    assert.equal(first.r.json().overall, 'PARTIAL');
    assert.deepEqual(state.writes[0].body.update_stock_items.flatMap((i) => i.stock_item_info.map((x) => String(x.sku_id))).sort(), [S11, S21].sort(), 'only the agreed, still-matching SKUs were in the request');
    assert.equal(stockOf(state, P1, S12), 7, 'the drifted one is untouched');
    // the way back: the run's restoreAgreement is that agreement, ready to write to a file as it is (the restore entries say targetId, an agreement says id)
    const ready = first.r.json().restoreAgreement;
    assert.deepEqual(ready, { targets: [{ id: S11, to: '5', from: '15' }, { id: S21, to: '3', from: '17' }] });
    assert.match(first.r.json().restoreNote, /write `restoreAgreement` of this result to a file as JSON/);
    const back = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-stock-restore-')), 'restore.json');
    fs.writeFileSync(back, JSON.stringify(ready));
    const undone = await go(['--product-id', `${P1},${P2}`, '--agreement', back, '--execute'], state);
    assert.equal(undone.r.code, 0, undone.r.err);
    assert.equal(stockOf(state, P1, S11), 5, 'restored');
    assert.equal(stockOf(state, P2, S21), 3, 'restored');
    assert.equal(item(undone.r, S11).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.r.json().restore.map((x) => [x.targetId, x.to, x.from]), [[S11, '15', '5'], [S21, '17', '3']], 'and that write can be undone the same way');
    // the agreement guards the way back like any other: if the stock moved meanwhile, it does not overwrite it
    state.products.get(P1).skus.get(S11).stock = 40;
    const stale = await go(['--product-id', `${P1},${P2}`, '--agreement', back, '--execute'], state);
    assert.equal(item(stale.r, S11).outcome, 'STATE_CONFLICT');
    assert.equal(stockOf(state, P1, S11), 40);
});

test('the reads are few: the pre-read is ONE request for all products, the read-back ONE request for the products written', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `20000000000000003${String(i).padStart(2, '0')}`);
    const state = fresh();
    state.products = new Map(ids.map((id, i) => [id, { name: `测试商品${i}`, skus: new Map([[`17340000000001${String(i).padStart(2, '0')}`, { raw: `17340000000001${String(i).padStart(2, '0')}`, stock: 10 + i, props: [] }]]) }]));
    const skuIds = ids.map((_, i) => `17340000000001${String(i).padStart(2, '0')}`);
    const { r, p } = await go(['--product-id', ids.join(','), '--sku-id', skuIds.join(','), '--to', '50', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items.length, 20);
    assert.deepEqual(paths(p), [LIST, WRITE, LIST]);
    assert.equal(state.writes[0].body.update_stock_items.length, 20);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const tooManyProducts = Array.from({ length: 21 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
    const tooManySkus = Array.from({ length: SKU_CEILING + 1 }, (_, i) => String(1734000000100000 + i)).join(',');
    const ok = ['--product-id', P1, '--sku-id', S11];
    const cases = [
        [], ['--sku-id', S11, '--to', '5'], ['--product-id', P1, '--to', '5'], ['--product-id', P1, '--sku-id', S11],
        ['--product-id', 'abc', '--sku-id', S11, '--to', '5'], ['--product-id', tooManyProducts, '--sku-id', S11, '--to', '5'], ['--product-id', `${P1},${P1}`, '--sku-id', S11, '--to', '5'],
        ['--product-id', P1, '--sku-id', 'abc', '--to', '5'], ['--product-id', P1, '--sku-id', `${S11},${S11}`, '--to', '5'], ['--product-id', P1, '--sku-id', tooManySkus, '--to', '5'],
        ['--product-id', 'constructor', '--sku-id', S11, '--to', '5'], ['--product-id', P1, '--sku-id', '__proto__', '--to', '5'], ['--product-id', P1, '--sku-id', 'toString', '--to', '5'],
        [...ok, '--to', '5', '--add', '1'], [...ok, '--to', ''], [...ok, '--to', 'abc'], [...ok, '--to', '-1'], [...ok, '--to', '1.5'], [...ok, '--to', '1e3'], [...ok, '--to', ' 12 '],
        [...ok, '--to', '+5'], [...ok, '--to', '0x10'], [...ok, '--to', '007'], [...ok, '--to', String(CEILING + 1)], [...ok, '--to', '99999999999'], [...ok, '--to', 'constructor'], [...ok, '--to', '__proto__'],
        [...ok, '--add', '0'], [...ok, '--add', '-5'], [...ok, '--add', '-0'], [...ok, '--add', '1.5'], [...ok, '--add', '1e3'], [...ok, '--add', ' 5'], [...ok, '--add', String(CEILING + 1)], [...ok, '--add', ''],
        [...ok, '--to', '5', '--from', 'abc'], [...ok, '--to', '5', '--from', '-1'], [...ok, '--to', '5', '--from', '1.5'], [...ok, '--to', '5', '--from', ''],
        ['--product-id', P1, '--sku-id', `${S11},${S21}`, '--to', '5', '--from', '5'],
        ['--product-id', P1, '--agreement', '/nonexistent/agreement.json'], ['--agreement', agree([{ id: S11, to: 5 }])],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5 }]), '--sku-id', S11], ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5 }]), '--to', '5'],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5 }]), '--from', '5'], ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5 }]), '--add', '5'],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: -1 }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: 1.5 }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: '1e3' }])],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: true }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: String(CEILING + 1) }])],
        ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5, from: 'x' }])], ['--product-id', P1, '--agreement', agree([{ id: S11, to: 5, from: -2 }])],
        [...ok, '--to', '5', '--execute=maybe'], [...ok, '--to', '5', '--bogus'],
        [...ok, '--to', '5', '--transport', 'http'], [...ok, '--to', '5', '--transport', 'http', '--session-file', '/x'], [...ok, '--to', '5', '--session-file', '/x'],
    ];
    for (const argv of cases) {
        const p = stockPlatform(fresh());
        const r = await runCli(['fxg', 'stock-set', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 130)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 130));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 130)}`);
    }
    // the ceilings themselves are fine
    const skus = Array.from({ length: SKU_CEILING }, (_, i) => String(1734000000100000 + i));
    const fine = stockPlatform(fresh());
    const r = await runCli(['fxg', 'stock-set', '--product-id', P1, '--sku-id', skus.join(','), '--to', '5'], fine, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items.length, SKU_CEILING);
    assert.equal(r.json().items.every((x) => x.unlocated === true), true, 'none of these SKUs is in the product');
});

test('readTargets: what the options mean, exported for the tests — modes, the guard on one SKU, agreement targets', () => {
    const t = (o) => readTargets({ 'product-id': P1, ...o });
    assert.deepEqual(t({ 'sku-id': S11, to: '5' }), { productIds: [P1], mode: 'set', targets: [{ id: S11, value: 5, from: null }] });
    assert.deepEqual(t({ 'sku-id': `${S11},${S21}`, add: '3' }), { productIds: [P1], mode: 'add', targets: [{ id: S11, value: 3, from: null }, { id: S21, value: 3, from: null }] });
    assert.deepEqual(t({ 'sku-id': S11, to: '5', from: '4' }).targets[0].from, 4);
    assert.throws(() => t({ 'sku-id': S11, add: '-5' }), /a reduction is not offered/);
    assert.equal(t({ 'sku-id': S11, to: String(CEILING) }).targets[0].value, CEILING);
    assert.equal(t({ 'sku-id': S11, add: String(CEILING) }).targets[0].value, CEILING, 'the ceiling is fine for --add too');
    assert.equal(t({ 'sku-id': S11, add: '1' }).targets[0].value, 1, 'and 1 is the smallest increment');
    const file = agree([{ id: S11, to: '7', from: 5 }, { id: S21, to: 0 }]);
    assert.deepEqual(t({ agreement: file }).targets, [{ id: S11, value: 7, from: 5 }, { id: S21, value: 0, from: null }]);
    assert.equal(t({ agreement: file }).mode, 'set');
});

test('updateStockItems / batchUpdateStockBody: the page\'s eD + Jh, for the two modes — entries merged per product, the SKU id sent back as the platform sent it, no stock_inc_info in set mode', () => {
    const sku = (id, stock, name, detail) => ({ skuIdRaw: id, stockNum: stock, name, specDetailIds: detail });
    const a = sku(S11, 5, '红/M', ['1', '2']);
    const b = sku(S12, 7, '蓝/L', ['3', '4']);
    const c = sku(S21, 3, '', []);
    assert.deepEqual(updateStockItems([{ product: P1, sku: a, value: 20 }, { product: P2, sku: c, value: 0 }, { product: P1, sku: b, value: 21 }], false), [
        { product_id: P1, stock_item_info: [
            { spec_detail_ids: ['1', '2'], stock_num: 20, sku_type: 0, stock_num_map: {}, sku_id: S11, sku_name: '红/M', exclude_stock: false },
            { spec_detail_ids: ['3', '4'], stock_num: 21, sku_type: 0, stock_num_map: {}, sku_id: S12, sku_name: '蓝/L', exclude_stock: false },
        ] },
        { product_id: P2, stock_item_info: [{ spec_detail_ids: [], stock_num: 0, sku_type: 0, stock_num_map: {}, sku_id: S21, sku_name: '', exclude_stock: false }] },
    ]);
    assert.deepEqual(updateStockItems([{ product: P1, sku: a, value: 3 }], true), [{ product_id: P1, stock_item_info: [
        { spec_detail_ids: ['1', '2'], stock_num: 5, sku_type: 0, stock_num_map: {}, sku_id: S11, sku_name: '红/M', stock_inc_info: { stock_inc_num: 3 }, exclude_stock: false },
    ] }]);
    assert.deepEqual(Object.keys(updateStockItems([{ product: P1, sku: a, value: 3 }], true)[0].stock_item_info[0]), ['spec_detail_ids', 'stock_num', 'sku_type', 'stock_num_map', 'sku_id', 'sku_name', 'stock_inc_info', 'exclude_stock']);
    assert.deepEqual(Object.keys(updateStockItems([{ product: P1, sku: a, value: 3 }], false)[0].stock_item_info[0]), ['spec_detail_ids', 'stock_num', 'sku_type', 'stock_num_map', 'sku_id', 'sku_name', 'exclude_stock']);
    const body = batchUpdateStockBody({ reqToken: 'T', incremental: false, entries: [{ product: P1, sku: a, value: 20 }] });
    assert.deepEqual(Object.keys(body), ['req_token', 'stock_incremental', 'update_stock_items', 'appid', '_bid']);
    assert.deepEqual([body.req_token, body.stock_incremental, body.appid, body._bid], ['T', false, 1, 'ffa_goods']);
    assert.equal(batchUpdateStockBody({ reqToken: null, incremental: true, entries: [] }).req_token, null);
});

test('parseStockAnswer: the rows of the page\'s per-product list, or an anomaly for anything else — never a success by silence', () => {
    const opts = (ids) => ({ expectedIds: ids, idKind: 'sku_id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: null });
    const parse = (data, ids = [P1, P2]) => parseStockAnswer(null, { ...opts(ids), envelope: { code: 0, data } });
    const ok = parse([{ product_id: P1, code: 0, msg: '' }, { product_id: P2, code: 0, msg: '' }]);
    assert.deepEqual([...ok.acknowledgedIds].sort(), [P1, P2]);
    assert.equal(ok.trustworthy, true);
    const failed = parse([{ product_id: P1, code: 5001, msg: '库存不足' }, { product_id: P2, code: 0, msg: '' }]);
    assert.equal(failed.failuresById.get(P1), '库存不足');
    assert.deepEqual([...failed.acknowledgedIds], [P2]);
    assert.equal(failed.trustworthy, true);
    for (const bad of [undefined, null, {}, 'x', 7]) assert.ok(parse(bad).anomalies.some((a) => /not a list of per-product results/.test(a)), String(bad));
    assert.ok(parse([null]).anomalies.some((a) => /result row 0 is not an object/.test(a)));
    assert.ok(parse([{ product_id: P1, code: '0' }]).anomalies.some((a) => /no numeric code/.test(a)));
    assert.equal(parse([{ code: 7, msg: 'x' }]).hasUnattributedError, true);
    for (const bad of [undefined, {}, [null], [{ product_id: P1, code: '0' }], [{ code: 7, msg: 'x' }]]) assert.equal(parse(bad).trustworthy, false, JSON.stringify(bad));
    // two SKUs of one product make the product expected twice: that is not a duplicate anomaly
    const dup = parse([{ product_id: P1, code: 0, msg: '' }], [P1, P1]);
    assert.equal(dup.anomalies.length, 0);
    assert.equal(dup.trustworthy, true);
    assert.equal(parse([{ product_id: P1, code: 0, msg: '' }, { product_id: P1, code: 0, msg: '' }], [P1]).duplicateIds[0], P1);
    assert.equal(parse([{ product_id: P1, code: 0 }, { product_id: P3, code: 0 }], [P1]).extraIds[0], P3);
    assert.equal(parse([{ product_id: P1, code: 0 }], [P1, P2]).missingIds[0], P2, 'a product the non-empty list does not mention');
    assert.equal(parse([]).anomalies.length, 0, 'under an unknown contract an empty list is not an anomaly: the read-back decides');
    // the command's own contract: the page reads one row per product, so a product the list never mentions is an anomaly — an empty list too
    const required = (data, ids = [P1]) => parseStockAnswer(null, { ...opts(ids), contract: { successList: 'required', counters: 'unknown' }, envelope: { code: 0, data } });
    assert.ok(required([]).anomalies.some((a) => /was a target of this write but appears nowhere in the answer/.test(a)));
    assert.equal(required([]).trustworthy, false);
    assert.equal(required([{ product_id: P1, code: 0, msg: '' }]).trustworthy, true);
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers; spec-detail ids in it are hidden, the stock stays readable', async () => {
    const state = fresh();
    state.products.get(P1).skus.get(S11).stock = 123456;
    const { r, state: s } = await go(['--product-id', P1, '--sku-id', S11, '--to', '654321', '--execute'], state);
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    const entry = r.json().request.body.update_stock_items[0].stock_item_info[0];
    assert.equal(entry.stock_num, 654321, 'a stock is what a preview is for: numbers are not masked');
    assert.equal(entry.sku_id, S11, 'the target\'s own id stays readable');
    assert.deepEqual(entry.spec_detail_ids, ['<digits>', '<digits>'], 'long digit runs inside text that are not a target\'s id are hidden by the run\'s output rules');
    assert.equal(s.writes[0].body.update_stock_items[0].stock_item_info[0].spec_detail_ids[0], '7100000000000001', 'what was SENT is the real id');
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).observedValue], ['123456', '654321', 654321]);
    assert.match(r.json().requestContentType, /application\/json/);
    assert.match(r.json().evidence, /^B:/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = stockPlatform(fresh());
    const r = await runCli(['fxg', 'stock-set', '--product-id', P1, '--sku-id', S11, '--to', '5', '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await runCli(['fxg', 'stock-set', '--product-id', P1, '--sku-id', S11, '--to', '5'], stockPlatform(fresh()), COMMANDS, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.code, 0, env.err);
});

test('help: says what it is, what page function it drives, the two modes, the evidence grade, the req_token dependency, that reduce is not offered, the restore and the availability', () => {
    const first = stockSet.help.split('\n')[0];
    assert.match(first, /^dy fxg stock-set — .* \(WRITE: a preview unless --execute\)$/);
    const text = stockSet.help.replace(/\s+/g, ' ');
    for (const word of [
        '批量改库存', 'POST /product/tproduct/batchUpdateStock', '--to <n>', '--add <n>', '--from <n>', '--agreement', 'stock_incremental false', 'sent ONCE and never retried',
        '--transport http is refused', 'NO_CHANGE_NEEDED', 'Restore:', 'evidence grade B', 'never executed for real', 'x-tt-logid', 'Not offered: 「减」', 'VERIFIED_SUCCESS', 'STATE_CONFLICT',
    ]) assert.ok(text.includes(word), word);
});
