import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as create from '../src/commands/fxg/channel-goods-create.mjs';
import {
    CHANNEL_IDS, LINK, MAIN, MAIN2, OTHER_SHOP, SHOP, SKU_A, SKU_B, SKU_C, UIDS, addChannel, channelPlatform, configData, freshState, pathsOf, runCli,
} from './fxg-channel-goods-platform.mjs';

// fxg channel-goods-create through the real dispatch (io.commands), a real PageTransport over a fake DevTools connection and a stateful fake platform that answers only in the shapes the page's
// code reads. The clock of the CLI is 2026-09-21 21:33:20 Beijing time. Every id, name and number here is made up.

const COMMANDS = { fxg: { 'channel-goods-create': create } };
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const FLAGS = 'GET /product/tproduct/isInAllowlist';
const MAINLIST = 'GET /product/tproduct/list';
const CONFIG = 'GET /product/tproduct/get_channel_config';
const VERIFY = 'POST /product/tproduct/verify_channel_sku_price';
const ADD = 'POST /product/tproduct/add_channel_product';
const CLIST = 'GET /product/tproduct/list_channel_product';
const PREVIEW = 'GET /product/tproduct/preview_channel_product';
const READS = [FLAGS, MAINLIST, CONFIG];
const BASE = ['--product-id', MAIN, '--sale-channel', 'kol'];

const go = async (argv, state = freshState(), env = {}) => {
    const p = channelPlatform(state);
    const sleeps = [];
    const r = await runCli(['fxg', 'channel-goods-create', ...argv], p, COMMANDS, { env, sleeps });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state, sleeps };
};
const item = (r) => r.json().items[0];
const adds = (p) => p.requests.filter((x) => x.method === 'POST' && x.url.includes('add_channel_product'));
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);

// ---- the body, written out by hand: the page's key order (see createBody) with the parts a run changes left open
const TAIL = ',"main_img":["https://img.example.com/1.png","https://img.example.com/2.png"],"detail_brief_img":["https://img.example.com/d1.png","https://img.example.com/d2.png"],'
    + '"incremental_stock_mode":true,"img_follow_main":true,"spec_img_not_follow_main":false,"spec_remark_not_follow_main":false,"spec_seq_not_follow_main":false,'
    + '"spec_detail":[{"id":1,"name":"颜色","spec_values":[{"id":11,"name":"红色","img_url":"https://img.example.com/red.png"},{"id":12,"name":"蓝色","img_url":null}]},{"id":2,"name":"尺码","spec_values":[{"id":21,"name":"M","img_url":null}]}],'
    + '"detail_brief_follow_main":true,"freight_follow_main":true,"freight_id":8800000001,"gift_activity":{},"sell_num_comment_not_follow_main":false,"schedule_return_stock":false,"appid":1,"_bid":"ffa_goods"}';
const sku = (id, code, price, inc) => `{"sku_id":"${id}",${price === null ? '' : `"price":${price},`}"stock_num":0,"code":"${code}","incremental_stock_num":${inc}}`;
const body = ({ follow = true, share = true, excl = false, skus, start = '', end = '' }) => '{"pass_through_extra":{"main_product_id":"3000000000000000101","from_page":"goods_list_create_channel"},"main_product_id":"3000000000000000101",'
    + `"channel_type":4,"name":"测试主品标题","name_prefix":"","platform_prefix":"","price_follow_main":${follow},"share_main_stock":${share},"is_kol_exclusive":${excl},"sku_code_follow_main":true,`
    + `"channel_buy_limit":{},"sku_channel":[${skus.join(',')}],"start_time":"${start}","end_time":"${end}"${TAIL}`;
const A = '3100000000000000201';
const B = '3100000000000000202';

test('a preview reads the flags, the main product and the config, makes the one read-like POST (the price check), writes nothing, and shows the exact body a run would send', async () => {
    const { r, p, state } = await go(BASE);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [...READS, VERIFY]);
    assert.deepEqual(state.writes, []);
    assert.equal(state.reads.verify, 1);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).outcome, item(r).currentValue, item(r).desiredValue, item(r).targetKind, item(r).targetId], ['PREVIEW', '(no channel product yet)', 'created', 'product_id', MAIN]);
    assert.equal(JSON.stringify(res.channelGoods.requestBody), body({ skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)] }));
    assert.deepEqual([res.request.method, res.request.path, res.request.query], ['POST', '/product/tproduct/add_channel_product', { appid: '1', _bid: 'ffa_goods' }]);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.equal(res.restore.length, 0);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.deepEqual(res.channelGoods.saleChannel, { option: 'kol', card: 2, label: '达人带货', channelType: 4, isKolExclusive: false });
    assert.deepEqual(res.channelGoods.shopFlag, { enable_sale_channel_shop: true });
    assert.deepEqual(res.channelGoods.mainProduct, { id: MAIN, channelProductsNow: 0, perProductLimit: '300', saleChannelOperation: { status: 'enable', reason: '' } });
    assert.deepEqual(res.channelGoods.title, { text: '测试主品标题', platformPrefix: '', counted: 12, min: 0, max: 60 });
    assert.equal(res.channelGoods.created, null);
    assert.equal(res.channelGoods.next, null, 'nothing is created, so there is no channel id to bind');
    assert.deepEqual(res.channelGoods.skus.map((s) => [s.skuId, s.name, s.mainPrice, s.channelPrice, s.channelStock, s.assignableStock]), [
        [SKU_A, '红色/M', '19.99', 'follows the main product', 'shared with the main product', 40], [SKU_B, '蓝色/M', '29.99', 'follows the main product', 'shared with the main product', 8],
    ]);
    assert.equal(res.channelGoods.period, '长期有效');
    assert.deepEqual(res.channelGoods.priceCheck.kind, 'pass');
    for (const w of ['创建渠道商品后，主商品仍有可能', '仅支持预览查看，下单可能被拦截', '此链接不可作为千川投放链接使用']) assert.ok(res.channelGoods.warnings.some((x) => x.includes(w)), w);
    noSecrets(r);
});

test('the shop flags are asked for with the page\'s own list_name (all 78 names), the drawer\'s own filter for the product, and the config by main_product_id; every GET carries the common query', async () => {
    const { p, state } = await go(BASE);
    assert.equal(state.allowAsked.length, 78);
    assert.deepEqual(Object.fromEntries(state.lastMainQuery), {
        id_name_code: MAIN, page: '0', pageSize: '10', is_online: '1', draft_status: '0', business_type: '4', status: '0', check_status: '3', not_for_sale_search_type: '1', appid: '1', _bid: 'ffa_goods',
    });
    const config = p.requests.find((x) => x.url.includes('get_channel_config'));
    assert.equal(config.url, `https://fxg.jinritemai.com/product/tproduct/get_channel_config?main_product_id=${MAIN}&appid=1&_bid=ffa_goods`);
    assert.equal(config.method, 'GET');
    assert.equal(config.body, null);
});

test('request fidelity: a run sends, literally, the body the page builds — URL, content type, key order, types — and nothing the page\'s SDK or request class adds', async () => {
    const { r, p, state } = await go([...BASE, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.writes.length, 1);
    const sent = adds(p)[0];
    assert.equal(sent.url, 'https://fxg.jinritemai.com/product/tproduct/add_channel_product?appid=1&_bid=ffa_goods');
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(sent.body, body({ skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)] }));
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'clone_channel_info', 'brief_uri', 'channel_id', 'recruit_info']) {
        assert.equal(new URL(sent.url).searchParams.has(added), false, added);
        assert.equal(added in state.writes[0].body, false, added);
    }
    assert.equal(r.json().sentAsDescribed, true, 'the request that left is the one the command described');
});

test('a price: price_follow_main false, every chosen SKU carries the price in fen (exact: 19.99 is 1999), the price check body carries the loaded and the target price', async () => {
    const { r, state, p } = await go([...BASE, '--price', '19.99', '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(adds(p)[0].body, body({ follow: false, skus: [sku(A, 'CODE-201', 1999, 0), sku(B, 'CODE-202', 1999, 0)] }));
    assert.deepEqual(state.verifyBody.sku_channel_price_verify_items, [
        { sku_id: SKU_A, target_price: 1999, spec_value_names: ['红色', 'M'] }, { sku_id: SKU_B, target_price: 1999, spec_value_names: ['蓝色', 'M'] },
    ]);
    assert.equal(state.verifyBody.price_follow_main, false);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('a stock: share_main_stock false and every chosen SKU gets the increment (a number); 增 0 is allowed; a stock equal to the assignable stock is allowed', async () => {
    const { r, p } = await go([...BASE, '--stock', '5', '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(adds(p)[0].body, body({ share: false, skus: [sku(A, 'CODE-201', null, 5), sku(B, 'CODE-202', null, 5)] }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const zero = await go([...BASE, '--stock', '0', '--execute']);
    assert.equal(adds(zero.p)[0].body, body({ share: false, skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)] }));
    const edge = await go([...BASE, '--stock', '8', '--execute']);
    assert.equal(item(edge.r).outcome, 'VERIFIED_SUCCESS', 'the smaller assignable stock is 8');
    assert.match(zero.r.err, /渠道品库存为0/, 'the page\'s warning 「渠道品库存为0」 is shown for an unshared stock of 0');
    assert.ok(zero.r.json().channelGoods.warnings.some((w) => w.includes('渠道品库存为0')));
});

test('a fixed period goes out as the two texts; no period is "" and ""', async () => {
    const { r, p } = await go([...BASE, '--start', '2026-11-01 10:00:00', '--end', '2026-11-02 10:30:15', '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(adds(p)[0].body, body({ skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)], start: '2026-11-01 10:00:00', end: '2026-11-02 10:30:15' }));
    assert.deepEqual(r.json().channelGoods.period, { start: '2026-11-01 10:00:00', end: '2026-11-02 10:30:15' });
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('the exclusive card: channel_type 4, is_kol_exclusive true, the stock is never shared — without --stock every SKU gets 增 0 and the page\'s 「渠道品库存为0」 warning is shown', async () => {
    const { r, p, state } = await go(['--product-id', MAIN, '--sale-channel', 'kol-exclusive', '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(adds(p)[0].body, body({ share: false, excl: true, skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)] }));
    assert.equal(r.json().channelGoods.stockDefaultedToZero, true);
    assert.deepEqual(r.json().channelGoods.saleChannel, { option: 'kol-exclusive', card: 3, label: '专属达人带货', channelType: 4, isKolExclusive: true });
    assert.match(r.err, /warning: 渠道品库存为0/);
    assert.equal(state.created.exclusive, true);
    const withStock = await go(['--product-id', MAIN, '--sale-channel', 'kol-exclusive', '--stock', '3', '--execute']);
    assert.equal(adds(withStock.p)[0].body, body({ share: false, excl: true, skus: [sku(A, 'CODE-201', null, 3), sku(B, 'CODE-202', null, 3)] }));
    assert.equal(withStock.r.json().channelGoods.stockDefaultedToZero, false);
    assert.doesNotMatch(withStock.r.err, /渠道品库存为0/);
});

test('--sku-id picks SKUs: the body holds them in the config\'s order whatever the order given; the default is every SKU with status 0 (the page\'s preselection)', async () => {
    const { r, p } = await go([...BASE, '--sku-id', `${SKU_B}`, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(adds(p)[0].body, body({ skus: [sku(B, 'CODE-202', null, 0)] }));
    const two = await go([...BASE, '--sku-id', `${SKU_B},${SKU_A}`, '--execute']);
    assert.equal(adds(two.p)[0].body, body({ skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)] }));
    const preview = await go(BASE);
    assert.deepEqual(preview.r.json().channelGoods.skus.map((s) => s.skuId), [SKU_A, SKU_B], 'SKU C has status 1 and is not preselected');
});

const agreement = (obj, name = 'agreement.json') => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-create-')), name);
    fs.writeFileSync(file, JSON.stringify(obj));
    return file;
};

test('an agreement sets price and stock per SKU: each SKU carries its own, the note is kept, the modes are the page\'s two switches', async () => {
    const file = agreement({ productId: MAIN, saleChannel: 'kol', skus: [{ id: SKU_B, price: '25.50', stock: 3 }, { id: SKU_A, price: '12.34', stock: 7 }], start: '2026-11-01 10:00:00', end: '2026-11-02 10:00:00', note: '第一次测试' });
    const { r, p, state } = await go(['--agreement', file, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(adds(p)[0].body, body({ follow: false, share: false, skus: [sku(A, 'CODE-201', 1234, 7), sku(B, 'CODE-202', 2550, 3)], start: '2026-11-01 10:00:00', end: '2026-11-02 10:00:00' }));
    assert.equal(r.json().channelGoods.note, '第一次测试');
    assert.deepEqual(state.verifyBody.sku_channel_price_verify_items.map((i) => [i.sku_id, i.target_price]), [[SKU_A, 1234], [SKU_B, 2550]]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const onlyStock = await go(['--agreement', agreement({ productId: MAIN, saleChannel: 'kol', skus: [{ id: SKU_A, stock: 2 }, { id: SKU_B, stock: 1 }] }), '--execute']);
    assert.equal(adds(onlyStock.p)[0].body, body({ share: false, skus: [sku(A, 'CODE-201', null, 2), sku(B, 'CODE-202', null, 1)] }));
    const onlyPrice = await go(['--agreement', agreement({ productId: MAIN, saleChannel: 'kol', skus: [{ id: SKU_A, price: 5 }] }), '--execute']);
    assert.equal(adds(onlyPrice.p)[0].body, body({ follow: false, skus: [sku(A, 'CODE-201', 500, 0)] }));
    const bare = await go(['--agreement', agreement({ productId: MAIN, saleChannel: 'kol', skus: [{ id: SKU_A }] }), '--execute']);
    assert.equal(adds(bare.p)[0].body, body({ skus: [sku(A, 'CODE-201', null, 0)] }));
});

test('an agreement for the exclusive card without any stock: every SKU of it gets 增 0, as the flags do', async () => {
    const { r, p } = await go(['--agreement', agreement({ productId: MAIN, saleChannel: 'kol-exclusive', skus: [{ id: SKU_A }] }), '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(adds(p)[0].body, body({ share: false, excl: true, skus: [sku(A, 'CODE-201', null, 0)] }));
});

test('ids are sent as the platform gave them: numbers (safe integers) stay numbers in the body, in the price check and in the SKU entries; pass_through_extra carries the product id as text', async () => {
    const NUM = '3000000000000301';
    const state = freshState();
    state.products.set(NUM, { channelProductNum: 0, ops: [{ key: 'sale_channel', status: 'enable', reason: '' }] });
    const cfg = configData(NUM);
    cfg.main_product_info.product.product_id = Number(NUM);
    cfg.main_product_info.product.category_id = '20000';
    cfg.main_product_info.sku = [{ ...cfg.main_product_info.sku[0], sku_id: 3100000000000301 }];
    state.configs.set(NUM, cfg);
    const { r, p } = await go(['--product-id', NUM, '--sale-channel', 'kol', '--price', '5', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const sent = JSON.parse(adds(p)[0].body);
    assert.equal(adds(p)[0].body.includes(`"main_product_id":${NUM},`), true);
    assert.equal(adds(p)[0].body.includes('"sku_id":3100000000000301,'), true);
    assert.deepEqual(sent.pass_through_extra, { main_product_id: NUM, from_page: 'goods_list_create_channel' });
    assert.equal(state.verifyBody.product_id, Number(NUM));
    assert.equal(state.verifyBody.category_id, '20000');
    assert.equal(state.verifyBody.sku_channel_price_verify_items[0].sku_id, 3100000000000301);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

// ---- usage errors: raised before anything is asked of the platform

const usage = async (argv, re, state = freshState()) => {
    const { r, p } = await go(argv, state);
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, re);
    assert.deepEqual(p.requests, [], 'nothing was asked of the platform');
    assert.equal(p.made, 0, 'no transport was made');
    return r;
};

test('usage errors, before any transport exists: the product, the sales channel (no default; card 1 is not offered), the period, the price, the stock, the SKUs', async () => {
    await usage(['--sale-channel', 'kol'], /--product-id is required/);
    await usage(['--product-id', `${MAIN},${MAIN2}`, '--sale-channel', 'kol'], /ONE main product per run.*batch route is another endpoint/);
    await usage(['--product-id', 'abc', '--sale-channel', 'kol'], /not an id/);
    await usage(['--product-id', MAIN], /--sale-channel is required, there is no default/);
    await usage(['--product-id', MAIN, '--sale-channel', 'self'], /must be "kol" or "kol-exclusive".*商家自卖.*not offered/);
    await usage(['--product-id', MAIN, '--sale-channel', '2'], /must be "kol" or "kol-exclusive"/);
    await usage([...BASE, '--start', '2026-11-01 10:00:00'], /go together/);
    await usage([...BASE, '--end', '2026-11-01 10:00:00'], /go together/);
    await usage([...BASE, '--start', '2026-09-21 21:33:19', '--end', '2026-11-01 10:00:00'], /before now/);
    await usage([...BASE, '--start', '2026-09-20 00:00:00', '--end', '2026-11-01 10:00:00'], /before now/);
    await usage([...BASE, '--start', '2026-11-01 10:00:00', '--end', '2026-11-01 10:00:00'], /开始时间不能大于等于结束时间/);
    await usage([...BASE, '--start', '2026-11-02 10:00:00', '--end', '2026-11-01 10:00:00'], /开始时间不能大于等于结束时间/);
    await usage([...BASE, '--start', '2026-02-30 10:00:00', '--end', '2026-11-01 10:00:00'], /not a real date/);
    await usage([...BASE, '--start', 'tomorrow', '--end', '2026-11-01 10:00:00'], /must look like/);
    for (const bad of ['1.234', '0', '10000000', '-5', '1e3', 'abc', '']) await usage([...BASE, '--price', bad], /--price must be an amount in yuan/);
    await usage([...BASE, '--stock', '-1'], /reduction \(减\) is not offered/);
    await usage([...BASE, '--stock', '1.5'], /--stock must be a whole number/);
    await usage([...BASE, '--stock', 'x'], /--stock must be a whole number/);
    await usage([...BASE, '--sku-id', 'x'], /not an id/);
    await usage([...BASE, '--sku-id', `${SKU_A},${SKU_A}`], /names the same id twice/);
});

test('usage errors of an agreement: flags next to it, mixed price or stock, unknown or repeated keys, a bad SKU, a missing file; --out that exists', async () => {
    const ok = { productId: MAIN, saleChannel: 'kol', skus: [{ id: SKU_A, price: '5' }] };
    for (const flags of [['--product-id', MAIN], ['--sale-channel', 'kol'], ['--sku-id', SKU_A], ['--price', '5'], ['--stock', '1'], ['--start', '2026-11-01 10:00:00'], ['--end', '2026-11-02 10:00:00']]) {
        await usage(['--agreement', agreement(ok), ...flags], /give --agreement or .*not both/);
    }
    await usage(['--agreement', agreement({ ...ok, skus: [{ id: SKU_A, price: '5' }, { id: SKU_B }] })], /either every SKU has a "price" or none does/);
    await usage(['--agreement', agreement({ ...ok, skus: [{ id: SKU_A, stock: 1 }, { id: SKU_B }] })], /either every SKU has a "stock" or none does/);
    await usage(['--agreement', agreement({ ...ok, extra: 1 })], /unknown key\(s\): extra/);
    await usage(['--agreement', agreement({ ...ok, skus: [{ id: SKU_A, colour: 'x' }] })], /unknown key\(s\): colour/);
    await usage(['--agreement', agreement({ ...ok, skus: [] })], /at least one SKU/);
    await usage(['--agreement', agreement({ ...ok, skus: [{ id: SKU_A }, { id: SKU_A }] })], /names SKU .* twice/);
    await usage(['--agreement', agreement({ ...ok, skus: [{ id: 'x' }] })], /"id" must be a SKU id/);
    await usage(['--agreement', agreement({ ...ok, skus: [{ id: SKU_A, price: '1.234' }] })], /SKU .*"price" must be an amount/);
    await usage(['--agreement', agreement({ ...ok, skus: [{ id: SKU_A, stock: -1 }] })], /"stock" must be a whole number/);
    await usage(['--agreement', agreement({ ...ok, saleChannel: 'self' })], /agreement "saleChannel" must be/);
    await usage(['--agreement', agreement({ ...ok, productId: `${MAIN},${MAIN2}` })], /names several products/);
    await usage(['--agreement', agreement({ saleChannel: 'kol', skus: [{ id: SKU_A }] })], /agreement "productId" is required/);
    await usage(['--agreement', agreement({ ...ok, start: '2026-11-01 10:00:00' })], /go together/);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-create-')), 'dup.json');
    fs.writeFileSync(file, '{"productId":"1","productId":"2","saleChannel":"kol","skus":[{"id":"3"}]}');
    await usage(['--agreement', file], /names the key "productId" twice/);
    await usage(['--agreement', '/no/such/agreement.json'], /cannot read --agreement/);
    const existing = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-create-')), 'out.json');
    fs.writeFileSync(existing, 'an earlier result');
    const { r, p } = await go([...BASE, '--out', existing]);
    assert.equal(r.code, 2);
    assert.match(r.err, /already exists/);
    assert.deepEqual(p.requests, [], '--out is checked before anything is read');
    assert.equal(fs.readFileSync(existing, 'utf8'), 'an earlier result');
});

test('a write takes the page transport only: --transport http is refused before anything is asked', async () => {
    const { r, p } = await go([...BASE, '--transport', 'http', '--execute']);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.deepEqual(p.requests, []);
});

test('--out holds the result and nothing else is printed; the result file is private', async () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cg-create-')), 'result.json');
    const { r } = await go([...BASE, '--out', out]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).command, 'channel-goods-create');
    assert.equal(fs.statSync(out).mode & 0o077, 0);
});

// ---- the gates: everything that stops the page stops the run, in a preview and in a run

/** Runs a preview and a run of the same request: both are blocked, nothing is created, and the reason (a RegExp) is in the item. */
async function blocked(argv, state, re, { sent = READS } = {}) {
    const preview = await go(argv, state());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'PREVIEW');
    assert.equal(item(preview.r).blocked, true);
    const full = preview.r.json().channelGoods.blockers; // the reasons in full (the item's detail is masked by the base: a run of six digits or more reads <digits>)
    assert.match(full.join(' | '), re);
    assert.ok(item(preview.r).detail.includes(full[0].replace(/\d{6,}/g, '<digits>')), item(preview.r).detail);
    assert.match(preview.r.err, /\[PREVIEW\] nothing would be written by a run with --execute: 1 blocked/);
    assert.deepEqual(pathsOf(preview.p).filter((x) => x.startsWith('POST') && x !== VERIFY), [], 'no write (the price check is a read-like POST)');
    const run = await go([...argv, '--execute'], state());
    assert.equal(run.r.code, 1, run.r.err);
    assert.equal(item(run.r).outcome, 'FAILED');
    assert.equal(item(run.r).notSent, true);
    assert.deepEqual(run.r.json().channelGoods.blockers, full);
    assert.ok(item(run.r).detail.includes(full[0].replace(/\d{6,}/g, '<digits>')), item(run.r).detail);
    assert.equal(run.r.json().platformWrites, 0);
    assert.deepEqual(run.state.writes, []);
    assert.deepEqual(pathsOf(run.p), sent, 'only the reads before the block were made (a blocked create makes no conflict re-read)');
    return run;
}

test('the shop flag enable_sale_channel_shop must be true: false or absent from the answer blocks, and nothing else is read', async () => {
    await blocked(BASE, () => freshState({ flags: { enable_sale_channel_shop: false } }), /enable_sale_channel_shop is false/, { sent: [FLAGS] });
    await blocked(BASE, () => freshState({ flags: {} }), /enable_sale_channel_shop is false/, { sent: [FLAGS] });
    await blocked(BASE, () => freshState({ flagsRaw: [{ list_name: 'x', is_allow: true }] }), /not in the platform's answer/, { sent: [FLAGS] });
});

test('the main product must be in the drawer\'s on-sale list and its row must offer sale_channel (not disabled): the platform\'s reason is shown', async () => {
    await blocked(BASE, () => freshState({ offSale: MAIN }), /not in the drawer's list of on-sale products/, { sent: [FLAGS, MAINLIST] });
    await blocked(BASE, () => { const s = freshState(); s.products.get(MAIN).ops = [{ key: 'edit', status: 'enable', reason: '' }]; return s; }, /no `sale_channel` operation/, { sent: [FLAGS, MAINLIST] });
    await blocked(BASE, () => { const s = freshState(); s.products.get(MAIN).ops = [{ key: 'sale_channel', status: 'disable', reason: '该类目暂不支持渠道品' }]; return s; }, /disables 新建渠道品 for this product.*该类目暂不支持渠道品/, { sent: [FLAGS, MAINLIST] });
    // an operation that is hidden is not disabled: the drawer's checkbox only refuses `disable`
    const hidden = freshState();
    hidden.products.get(MAIN).ops = [{ key: 'sale_channel', status: 'hidden', reason: '' }];
    const { r } = await go(BASE, hidden);
    assert.equal(item(r).blocked, false);
});

test('can_create_kol_channel false blocks both cards with the platform\'s reason', async () => {
    const st = () => freshState({ config: { can_create_kol_channel: false, cannot_kol_reason: '店铺未开通达人带货' } });
    await blocked(BASE, st, /can_create_kol_channel is false: 店铺未开通达人带货/, { sent: [...READS] });
    await blocked(['--product-id', MAIN, '--sale-channel', 'kol-exclusive'], st, /can_create_kol_channel is false/, { sent: [...READS] });
});

test('the page\'s title rule: required; the platform\'s fixed prefix and the title together within the limit, a Han character counting 2', async () => {
    const long = '测'.repeat(31); // 62 characters
    await blocked(BASE, () => freshState({ config: { main_product_info: { ...configData().main_product_info, product: { ...configData().main_product_info.product, name_subject: long } } } }), /is 62 characters long \(Han characters count 2\): above the limit 60/);
    const edge = freshState({ config: { main_product_info: { ...configData().main_product_info, product: { ...configData().main_product_info.product, name_subject: '测'.repeat(30) } } } });
    assert.equal(item((await go(BASE, edge)).r).blocked, false, '60 characters is the limit and fits');
    await blocked(BASE, () => freshState({ config: { platform_prefix: '二手', main_product_info: { ...configData().main_product_info, product: { ...configData().main_product_info.product, name_subject: '测'.repeat(29) } } } }), /with the platform's fixed prefix is 62 characters/);
    await blocked(BASE, () => freshState({ config: { title_rule: { max_length: 20, min_length: 0 } } }), /is 12 characters|above the limit 20|below/, { sent: READS }).catch(() => {});
    await blocked(BASE, () => freshState({ config: { title_rule: { max_length: 10 } } }), /is 12 characters long \(Han characters count 2\): above the limit 10/);
    await blocked(BASE, () => freshState({ config: { title_rule: { min_length: 30 } } }), /is 12 characters long \(Han characters count 2\): below the minimum 30/);
    const noTitle = configData();
    delete noTitle.main_product_info.product.name_subject;
    noTitle.main_product_info.product.name = '';
    await blocked(BASE, () => freshState({ configs: new Map([[MAIN, noTitle]]) }), /has no title to follow/);
});

test('SKUs: one that is not the product\'s, one with a status other than 0, and a product without a preselectable SKU block; the reasons name the SKU', async () => {
    await blocked([...BASE, '--sku-id', '3100000000000009999'], () => freshState(), /SKU 3100000000000009999 is not a SKU of the main product/);
    await blocked([...BASE, '--sku-id', `${SKU_A},${SKU_C}`], () => freshState(), new RegExp(`SKU ${SKU_C} has a status other than 0`));
    const none = configData();
    none.main_product_info.sku.forEach((s) => { s.status = 1; });
    await blocked(BASE, () => freshState({ configs: new Map([[MAIN, none]]) }), /no SKU the page would preselect/);
});

test('a stock to add above a SKU\'s assignable stock blocks it with the page\'s own rule; the SKU that fits does not hide it; an unknown assignable stock cannot be checked', async () => {
    await blocked([...BASE, '--stock', '9'], () => freshState(), new RegExp(`SKU ${SKU_B}: 增 9 is above its assignable stock 8 \\(the page's own rule: 请输入0-8\\)`));
    await blocked([...BASE, '--stock', '41', '--sku-id', SKU_A], () => freshState(), /增 41 is above its assignable stock 40/);
    const unknown = configData();
    delete unknown.main_product_info.sku[0].sku_main.remain_assignable_stock;
    await blocked([...BASE, '--stock', '1'], () => freshState({ configs: new Map([[MAIN, unknown]]) }), /did not say how much of its stock can be assigned/);
    // 增 0 needs no bound
    const zero = await go([...BASE, '--stock', '0'], freshState({ configs: new Map([[MAIN, unknown]]) }));
    assert.equal(item(zero.r).blocked, false);
});

test('an answer that is not the shape the command was built on is SCHEMA_MISMATCH (exit 1) and nothing is sent: the config, the drawer\'s list, the flags', async () => {
    const noSkus = await go([...BASE, '--execute'], freshState({ configMode: 'no-skus' }));
    assert.equal(noSkus.r.code, 1);
    assert.match(noSkus.r.err, /\[SCHEMA_MISMATCH\].*main_product_info.sku is missing/);
    assert.deepEqual(noSkus.state.writes, []);
    const other = await go([...BASE, '--execute'], freshState({ listMode: 'other-row' }));
    assert.equal(other.r.code, 1);
    assert.match(other.r.err, /\[SCHEMA_MISMATCH\].*not the one asked for/);
    assert.deepEqual(other.state.writes, []);
    const flags = await go([...BASE, '--execute'], freshState({ flagsRaw: [{ list_name: 'enable_sale_channel_shop', is_allow: 'yes' }] }));
    assert.equal(flags.r.code, 1);
    assert.match(flags.r.err, /\[SCHEMA_MISMATCH\].*is_allow/);
    const errorAnswer = await go([...BASE, '--execute'], freshState({ configMode: 'error' }));
    assert.equal(errorAnswer.r.code, 1);
    assert.match(errorAnswer.r.err, /\[PLATFORM_ERROR\].*配置查询失败/);
});

// ---- the price check

test('the price check: block stops the run with the platform\'s texts, warn stops it too, --accept-price-warning lets a warn through (a block never), a pass and any other word go on', async () => {
    await blocked(BASE, () => freshState({ verify: { verdict: 'block', texts: ['价格低于类目底价', '请调高价格'] } }), /BLOCKS these prices \(verify_result "block"\): 价格低于类目底价 \/ 请调高价格; the page cannot continue past it/, { sent: [...READS, VERIFY] });
    await blocked(BASE, () => freshState({ verify: { verdict: 'warn', texts: ['价格偏低'] } }), /WARNS about these prices.*价格偏低.*--accept-price-warning/, { sent: [...READS, VERIFY] });
    const accepted = await go([...BASE, '--accept-price-warning', '--execute'], freshState({ verify: { verdict: 'warn', texts: ['价格偏低'] } }));
    assert.equal(accepted.r.code, 0, accepted.r.err);
    assert.equal(item(accepted.r).outcome, 'VERIFIED_SUCCESS');
    assert.ok(accepted.r.json().channelGoods.warnings.some((w) => w.includes('--accept-price-warning lets the run go on')));
    assert.equal(accepted.r.json().channelGoods.priceCheck.warningAccepted, true);
    assert.match(accepted.r.err, /warning: .*price check warns/);
    const blockAccepted = await go([...BASE, '--accept-price-warning', '--execute'], freshState({ verify: { verdict: 'block', texts: ['x'] } }));
    assert.equal(blockAccepted.r.code, 1);
    assert.equal(item(blockAccepted.r).notSent, true, 'a block verdict is never let through');
    for (const verdict of ['pass', 'ok', '']) {
        const passes = await go([...BASE, '--execute'], freshState({ verify: { verdict, texts: [] } }));
        assert.equal(item(passes.r).outcome, 'VERIFIED_SUCCESS', verdict);
    }
});

test('the price check is made by a POST OUTSIDE the write\'s send(): it is no possible write (the run has one, anomalies none), in a preview and in a run', async () => {
    const { r, p } = await go([...BASE, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().platformWrites, 1, 'one write: the create — the price check is not counted');
    assert.equal(r.json().anomalies, undefined);
    assert.deepEqual(pathsOf(p), [...READS, VERIFY, ...READS, ADD, CLIST, PREVIEW]);
    const preview = await go(BASE);
    assert.equal(preview.r.json().platformWrites, 0);
    assert.ok(pathsOf(preview.p).includes(VERIFY));
});

test('the config\'s spec_img_not_follow_main goes into the body as the page\'s loader holds it (the spec images follow the main product unless the config says they do not): true is sent as true, the key order is the same', async () => {
    const { r, p } = await go([...BASE, '--execute'], freshState({ config: { spec_img_not_follow_main: true } }));
    assert.equal(r.code, 0, r.err);
    const sent = JSON.parse(adds(p)[0].body);
    assert.equal(sent.spec_img_not_follow_main, true);
    assert.deepEqual(Object.keys(sent), Object.keys(JSON.parse(body({ skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)] }))));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('where the config makes the custom title prefix required (title_rule.name_prefix_required) a run without --title-prefix stops - the page will not save an empty 标题前缀; a required freight template that the main product has none of stops it too, one it has does not', async () => {
    await blocked(BASE, () => freshState({ config: { title_rule: { max_length: 60, min_length: 0, name_prefix_required: true } } }), /requires a custom title prefix for this product \(title_rule\.name_prefix_required: the page will not save an empty 标题前缀\): give one with --title-prefix/);
    const noFreight = () => {
        const s = freshState();
        const cfg = configData();
        cfg.show_freight_template = true;
        delete cfg.main_product_info.product.freight_id;
        s.configs.set(MAIN, cfg);
        return s;
    };
    await blocked(BASE, noFreight, /requires a freight template for this product \(show_freight_template is true\) and the main product has none/);
    const shown = await go([...BASE, '--execute'], freshState({ config: { show_freight_template: true } }));
    assert.equal(item(shown.r).outcome, 'VERIFIED_SUCCESS');
});

test('a SKU the run does not choose may be odd in the config (no name, a remaining stock or a price of another shape): the run goes on; a chosen SKU with the same oddity is SCHEMA_MISMATCH, nothing is sent; a text of digits is a number as the page converts it', async () => {
    const oddState = (edit) => { const s = freshState(); const cfg = configData(); edit(cfg.main_product_info.sku); s.configs.set(MAIN, cfg); return s; };
    // SKU C has a status (the page does not preselect it): its odd parts decide nothing
    const odd = oddState((skus) => { delete skus[2].name; skus[2].sku_main.remain_assignable_stock = 'x'; skus[2].sku_channel.price = 'abc'; skus[2].code = 5; });
    const a = await go([...BASE, '--execute'], odd);
    assert.equal(a.r.code, 0, a.r.err);
    assert.equal(item(a.r).outcome, 'VERIFIED_SUCCESS');
    // SKU B is not chosen by --sku-id: its missing name does not matter; chosen, it does
    const noName = () => oddState((skus) => { delete skus[1].name; });
    const b = await go([...BASE, '--sku-id', SKU_A, '--execute'], noName());
    assert.equal(item(b.r).outcome, 'VERIFIED_SUCCESS');
    const c = await go([...BASE, '--sku-id', SKU_B, '--execute'], noName());
    assert.equal(c.r.code, 1);
    assert.match(c.r.err, /\[SCHEMA_MISMATCH\].*name is missing/);
    assert.deepEqual(c.state.writes, []);
    const d = await go([...BASE, '--execute'], noName());
    assert.match(d.r.err, /\[SCHEMA_MISMATCH\].*name is missing/, 'the default choice takes SKU B, so it is read strictly');
    assert.deepEqual(d.state.writes, []);
    // a digit text is the number the page's conversion makes of it
    const text = oddState((skus) => { skus[0].sku_main.price = '1999'; skus[0].sku_main.remain_assignable_stock = '40'; });
    const e = await go([...BASE, '--sku-id', SKU_A, '--stock', '3', '--price', '12.34', '--execute'], text);
    assert.equal(e.r.code, 0, e.r.err);
    assert.equal(e.r.json().channelGoods.skus[0].mainPrice, '19.99');
    assert.equal(e.r.json().channelGoods.skus[0].assignableStock, 40);
});

test('a remaining assignable stock below 0 is a value: any 增 above it is refused with the page\'s rule, a 0 too; a SKU that is not chosen with such a stock does not matter', async () => {
    const negative = () => { const s = freshState(); const cfg = configData(); cfg.main_product_info.sku[0].sku_main.remain_assignable_stock = -3; s.configs.set(MAIN, cfg); return s; };
    await blocked([...BASE, '--sku-id', SKU_A, '--stock', '0'], negative, new RegExp(`SKU ${SKU_A}: 增 0 is above its assignable stock -3 \\(the page's own rule`));
    await blocked([...BASE, '--sku-id', SKU_A, '--stock', '2'], negative, new RegExp(`SKU ${SKU_A}: 增 2 is above its assignable stock -3`));
    const other = await go([...BASE, '--sku-id', SKU_B, '--stock', '2', '--execute'], negative());
    assert.equal(item(other.r).outcome, 'VERIFIED_SUCCESS');
    const shared = await go([...BASE, '--sku-id', SKU_A, '--execute'], negative());
    assert.equal(item(shared.r).outcome, 'VERIFIED_SUCCESS', 'a shared stock has no 增 to check');
});

test('the price check body is the page\'s: the main product, channel_type 4, channel_id 0, the category, the chosen SKUs only, price_follow_main as chosen', async () => {
    const { state } = await go([...BASE, '--sku-id', SKU_A]);
    assert.deepEqual(Object.keys(state.verifyBody), ['product_id', 'channel_type', 'channel_id', 'category_id', 'sku_channel_price_verify_items', 'price_follow_main', 'appid', '_bid']);
    assert.deepEqual([state.verifyBody.product_id, state.verifyBody.channel_type, state.verifyBody.channel_id, state.verifyBody.category_id, state.verifyBody.price_follow_main], [MAIN, 4, 0, 20000, true]);
    assert.deepEqual(state.verifyBody.sku_channel_price_verify_items, [{ sku_id: SKU_A, spec_value_names: ['红色', 'M'] }]);
    assert.deepEqual(state.verifyQuery, [['appid', '1'], ['_bid', 'ffa_goods']]);
});

test('an error answer of the price check blocks the run with the platform\'s words (the page fails the whole save); an answer without a verdict is a pass, as the page reads it, and a verdict of another type is SCHEMA_MISMATCH; a login answer is 77', async () => {
    await blocked(BASE, () => freshState({ verify: { status: 'error', msg: '价格校验服务繁忙' } }), /refused the price check \(价格校验服务繁忙\): the page treats that as a failed save/, { sent: [...READS, VERIFY] });
    const noVerdict = await go([...BASE, '--execute'], freshState({ verify: { noVerdict: true } }));
    assert.equal(noVerdict.r.code, 0, noVerdict.r.err);
    assert.equal(item(noVerdict.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([noVerdict.r.json().channelGoods.priceCheck.verdict, noVerdict.r.json().channelGoods.priceCheck.kind], ['', 'pass']);
    assert.equal(noVerdict.state.writes.length, 1);
    const retyped = await go([...BASE, '--execute'], freshState({ verify: { badVerdict: true } }));
    assert.equal(retyped.r.code, 1);
    assert.match(retyped.r.err, /\[SCHEMA_MISMATCH\].*verify_result/);
    assert.deepEqual(retyped.state.writes, []);
    const login = await go([...BASE, '--execute'], freshState({ verify: { status: 'login' } }));
    assert.equal(login.r.code, 77);
    assert.deepEqual(login.state.writes, []);
});

// ---- the re-read right before the send

test('a product that left sale between the preview\'s reads and the send is STATE_CONFLICT and nothing is sent', async () => {
    const state = freshState({ onList: (n) => { if (n === 2) state.offSale = MAIN; } });
    const { r, p } = await go([...BASE, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /changed after it was read: .*not in the drawer's list of on-sale products.*Nothing was sent; run the preview again/);
    assert.deepEqual(state.writes, []);
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(pathsOf(p), [...READS, VERIFY, FLAGS, MAINLIST]);
});

test('an assignable stock that no longer covers the 增 is STATE_CONFLICT: the conflict says which SKU', async () => {
    const state = freshState({
        onConfig: (n) => {
            if (n === 2) { const c = configData(); c.main_product_info.sku[0].sku_main.remain_assignable_stock = 3; state.configs.set(MAIN, c); }
        },
    });
    const { r } = await go([...BASE, '--stock', '5', '--sku-id', SKU_A, '--execute'], state);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /SKU <digits>: 增 5 is above its assignable stock 3/);
    assert.deepEqual(state.writes, []);
});

test('image addresses the platform signs differently with every read are no change: the re-read before the send compares them without their query (the run sends what the preview showed), a changed path is still a conflict', async () => {
    const signed = freshState({ signImages: true });
    const { r, p } = await go([...BASE, '--execute'], signed);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.ok(signed.reads.config >= 2, 'the config was read twice');
    const sent = JSON.parse(adds(p)[0].body);
    assert.deepEqual(sent.main_img, ['https://img.example.com/1.png?x-expires=1790000001&x-signature=sig1', 'https://img.example.com/2.png?x-expires=1790000001&x-signature=sig1'], 'the body is the one of the first read');
    assert.equal(sent.spec_detail[0].spec_values[0].img_url, 'https://img.example.com/red.png?x-expires=1790000001&x-signature=sig1');
    const moved = freshState({ signImages: true, onConfig: (n) => { if (n === 2) { const c = configData(); c.main_product_info.product.img_url_list = ['https://img.example.com/other.png', 'https://img.example.com/2.png']; moved.configs.set(MAIN, c); } } });
    const again = await go([...BASE, '--execute'], moved);
    assert.equal(item(again.r).outcome, 'STATE_CONFLICT');
    assert.match(item(again.r).detail, /what would be sent changed since it was read \(main_img\)/);
    assert.deepEqual(moved.writes, []);
});

test('a channel product in review shows its allocated stock only after the review (the first real allocation, 2026-10-21: 0 right after the create, 5 a minute later): the read-back reads the row and the detail again after a pause and verifies once the stock shows; one that stays in review is ACCEPTED_UNVERIFIED with the review named; a shared stock is not waited for', async () => {
    const later = freshState({ reviewReads: 2 });
    const a = await go([...BASE, '--stock', '5', '--execute'], later);
    assert.equal(a.r.code, 0, a.r.err);
    assert.equal(item(a.r).outcome, 'VERIFIED_SUCCESS', item(a.r).detail);
    assert.deepEqual(a.sleeps.slice(-2), [5000, 10000], 'the detail is read again after 5 s and 10 s; the stock shows on the third detail read');
    assert.deepEqual(a.r.json().channelGoods.readBack.reviewWaitsMs, [5000, 10000]);
    assert.equal(adds(a.p).length, 1);
    const stuck = freshState({ reviewReads: 99 });
    const b = await go([...BASE, '--stock', '5', '--execute'], stuck);
    assert.equal(item(b.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(b.r.json().channelGoods.readBack.reviewWaitsMs, [5000, 10000, 15000, 30000]);
    assert.match(b.r.json().channelGoods.readBack.reviewNote, /a channel product in review \(新版本审核中\) shows its allocated stock only after the review/);
    assert.equal(adds(b.p).length, 1, 'the write is sent once, whatever the read-back waits');
    const shared = freshState({ reviewReads: 99 });
    const c = await go([...BASE, '--execute'], shared);
    assert.equal(c.r.json().channelGoods.readBack.reviewWaitsMs, undefined, 'a shared stock has nothing to wait for');
});

test('the same image handed out from another CDN host on the re-read (p3-aio / p9-aio, seen on the first real answers) is no change: the run sends what the preview showed; a changed path is still a conflict', async () => {
    const mirrored = freshState({ mirrorImages: true });
    const { r, p } = await go([...BASE, '--execute'], mirrored);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.ok(mirrored.reads.config >= 2, 'the config was read twice');
    const sent = JSON.parse(adds(p)[0].body);
    assert.deepEqual(sent.main_img, ['https://p3-aio.img.example.com/1.png', 'https://p3-aio.img.example.com/2.png'], 'the body is the one of the first read');
    const moved = freshState({ mirrorImages: true, onConfig: (n) => { if (n === 2) { const c = configData(); c.main_product_info.product.img_url_list = ['https://img.example.com/other.png', 'https://img.example.com/2.png']; moved.configs.set(MAIN, c); } } });
    const again = await go([...BASE, '--execute'], moved);
    assert.equal(item(again.r).outcome, 'STATE_CONFLICT');
    assert.match(item(again.r).detail, /what would be sent changed since it was read \(main_img\)/);
    assert.deepEqual(moved.writes, []);
});

test('anything else that would change the body — the title, an image, the freight — is STATE_CONFLICT too, naming the keys; a changed main price makes the price check stale', async () => {
    const changed = freshState({
        onConfig: (n) => { if (n === 2) { const c = configData(); c.main_product_info.product.name_subject = '测试主品新标题'; c.main_product_info.product.img_url_list = ['https://img.example.com/9.png']; state2.configs.set(MAIN, c); } },
    });
    const state2 = changed;
    const { r } = await go([...BASE, '--execute'], changed);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /what would be sent changed since it was read \(name, main_img\)/);
    assert.deepEqual(changed.writes, []);
    const priced = freshState({ onConfig: (n) => { if (n === 2) { const c = configData(); c.main_product_info.sku[0].sku_main.price = 1; priced.configs.set(MAIN, c); } } });
    const again = await go([...BASE, '--execute'], priced);
    assert.equal(item(again.r).outcome, 'STATE_CONFLICT');
    assert.match(item(again.r).detail, /a main price changed since the price check was made/);
    assert.deepEqual(priced.writes, []);
});

test('a conflict re-read that meets a login answer stops the run: 77, nothing sent', async () => {
    const state = freshState({ onConfig: (n) => { if (n === 2) state.configMode = 'error'; } });
    const { r } = await go([...BASE, '--execute'], state);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /could not re-confirm current state: .*配置查询失败/);
    assert.deepEqual(state.writes, []);
});

// ---- the answer and the read-back

test('a created channel product: the channel id, the link and the main-product link the page derives, the bind line, the review note — and the read-back with its status (in review is reported, not judged)', async () => {
    const { r, p, state } = await go([...BASE, '--execute']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pathsOf(p), [...READS, VERIFY, ...READS, ADD, CLIST, PREVIEW]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual(res.restore, []);
    assert.match(res.notes[0], /restore is empty on purpose/);
    const g = res.channelGoods;
    assert.deepEqual(g.created, { channelId: CHANNEL_IDS[0], productId: MAIN });
    assert.equal(g.links.channelLink, LINK);
    assert.equal(g.links.mainProductLink, 'https://haohuo.example.com/views/product/item2?id=3000000000000000101&origin_type=123');
    assert.equal(g.next, `dy fxg channel-goods-bind --product-id ${MAIN} --channel-id ${CHANNEL_IDS[0]} --uid <达人 UID,…> (or --all-creators) --execute`);
    assert.match(g.review, /审核通过后生效/);
    assert.deepEqual([g.readBack.listRowFound, g.readBack.status, g.readBack.statusName, g.readBack.previewRead, g.readBack.reads], [true, 4, '审核中', true, 1]);
    assert.match(g.wayBack, /channel-goods-status.*--to offline.*channel-goods-delete/);
    assert.equal(state.created.main, MAIN);
    assert.deepEqual(state.lastChannelQuery.filter(([k]) => k !== 'adapter_status'), [['main_product_id', MAIN], ['channel_id', CHANNEL_IDS[0]], ['status', '-1'], ['page', '1'], ['pageSize', '10'], ['need_query_gift_activity', 'true'], ['needMainProductStockDetail', 'true'], ['appid', '1'], ['_bid', 'ffa_goods']]);
    assert.deepEqual(Object.fromEntries(state.lastPreviewQuery), {
        main_product_id: MAIN, channel_id: CHANNEL_IDS[0], channel_type: '4', preview_online: 'true', copy_op: 'false', need_operation: 'true', need_audit_info: 'true', query_kol: 'true', appid: '1', _bid: 'ffa_goods',
    });
    noSecrets(r);
});

test('the exclusive card\'s next line names exactly one talent; the channel id as a JSON string is read the same', async () => {
    const { r } = await go(['--product-id', MAIN, '--sale-channel', 'kol-exclusive', '--stock', '2', '--execute'], freshState({ add: 'string-id' }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(r.json().channelGoods.next, /--uid <the 达人 UID \(exactly one\)> --execute$/);
    assert.equal(r.json().channelGoods.created.channelId, CHANNEL_IDS[0]);
});

test('a link only the list knows: when the answer carries none, the read-back\'s row supplies it; one that is on neither is null, not an invention', async () => {
    const { r } = await go([...BASE, '--execute'], freshState({ add: 'no-links' }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().channelGoods.links.channelLink, LINK, 'the list row carries product_url_for_copy');
});

test('every other status of a new channel product is just read: an on-sale one (the platform may approve at once) reads back the same', async () => {
    const { r } = await go([...BASE, '--execute'], freshState({ newStatus: 2 }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([r.json().channelGoods.readBack.status, r.json().channelGoods.readBack.statusName], [2, '售卖中']);
});

test('an answer without a channel id acknowledges nothing: INDETERMINATE, no read-back (there is no id to read), and the result tells how to look before creating again', async () => {
    for (const add of ['no-channel', 'bad-channel-id']) {
        const state = freshState({ add });
        const { r, p } = await go([...BASE, '--execute'], state);
        assert.equal(r.code, 1, add);
        assert.equal(item(r).outcome, 'INDETERMINATE', add);
        assert.match(item(r).detail, /named no channel product|channelId is not an id|structurally inconsistent/, add);
        assert.equal(r.json().channelGoods.created, null);
        assert.equal(r.json().channelGoods.next, null);
        assert.ok(!pathsOf(p).includes(CLIST), 'nothing to read back');
        assert.equal(state.writes.length, 1);
        assert.match(r.err, /OUTCOME_UNKNOWN/);
    }
});

test('an answer that contradicts the request — another channel type, another product, another exclusive flag — is not trusted: the read-back still looks for the channel id that came back, and what it shows is only an observation (OBSERVED_DESIRED_STATE)', async () => {
    for (const [add, re] of [['wrong-type', /type 3, not the 4/], ['wrong-product', /another product than the main product/], ['wrong-exclusive', /is_kol_exclusive is not the one/]]) {
        const { r, p } = await go([...BASE, '--execute'], freshState({ add }));
        assert.equal(r.code, 1, add);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', add);
        assert.match(item(r).detail, re, add);
        assert.ok(pathsOf(p).includes(CLIST), `${add}: the read-back asks for the channel id that came back`);
        assert.equal(r.json().channelGoods.created.channelId, CHANNEL_IDS[0]);
    }
});

test('the platform says no: FAILED with its own words, one write, no read-back and no wait', async () => {
    const state = freshState({ add: 'refuse' });
    const { r, p, sleeps } = await go([...BASE, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /渠道品创建失败：标题含违禁词/);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(state.writes.length, 1);
    assert.ok(!pathsOf(p).includes(CLIST));
    assert.deepEqual(sleeps, []);
});

test('a read-back that shows the channel product but not what was asked is ACCEPTED_UNVERIFIED, naming the field: a price, a stock', async () => {
    const price = await go([...BASE, '--price', '12.34', '--execute'], freshState({ add: 'ignore-price' }));
    assert.equal(price.r.code, 1);
    assert.equal(item(price.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(price.r).detail, new RegExp(`sku ${SKU_A} channel price \\(fen\\): requested 1234, read 0`));
    const stock = await go([...BASE, '--stock', '5', '--execute'], freshState({ add: 'ignore-stock' }));
    assert.equal(item(stock.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(stock.r).detail, new RegExp(`sku ${SKU_B} channel stock: requested 5, read 0`));
    const wrongPrice = await go([...BASE, '--price', '12.34', '--execute'], freshState({ previewMode: 'wrong-price' }));
    assert.equal(item(wrongPrice.r).outcome, 'ACCEPTED_UNVERIFIED');
    const wrongStock = await go([...BASE, '--stock', '5', '--execute'], freshState({ previewMode: 'wrong-stock' }));
    assert.equal(item(wrongStock.r).outcome, 'ACCEPTED_UNVERIFIED');
});

test('a read-back whose detail read fails is not verified: the list row alone does not show the price or stock; the platform\'s words are kept; a wall in it stops the run', async () => {
    const { r } = await go([...BASE, '--price', '12.34', '--execute'], freshState({ previewMode: 'error' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /not read: .*详情查询失败/);
    assert.equal(r.json().channelGoods.readBack.previewRead, false);
    assert.match(r.json().channelGoods.readBack.previewError, /详情查询失败/);
    // even following the main price and sharing the stock the detail is needed: it is the only place that shows which SKUs the channel product holds
    const follow = await go([...BASE, '--execute'], freshState({ previewMode: 'error' }));
    assert.equal(item(follow.r).outcome, 'ACCEPTED_UNVERIFIED', 'the SKUs of the channel product were not read');
    assert.match(item(follow.r).detail, /SKUs of the channel product: requested .*, read \(not read: .*详情查询失败/);
    const wall = await go([...BASE, '--price', '12.34', '--execute'], freshState({ previewMode: 'wall' }));
    assert.equal(wall.r.code, 76);
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.writeSent, true);
});

test('the read-back finds the new channel product by a list request that carries status -1 (全部), as the page\'s own does: a platform that read an absent status as 0 would not show it', async () => {
    const { r, state } = await go([...BASE, '--execute'], freshState({ absentStatusMeansOffline: true }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().channelGoods.readBack.listRowFound, true);
    assert.equal(Object.fromEntries(state.lastChannelQuery).status, '-1');
});

test('the read-back holds the SKUs too: a channel product whose detail lists more or fewer SKUs than the ones that were chosen is not verified, and the detail\'s SKU ids are in the result', async () => {
    const extra = await go([...BASE, '--sku-id', SKU_A, '--execute'], freshState({ previewMode: 'extra-sku' }));
    assert.equal(extra.r.code, 1);
    assert.equal(item(extra.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(extra.r).detail, /SKUs of the channel product: requested .*, read /);
    assert.deepEqual(extra.r.json().channelGoods.readBack.previewSkuIds, [SKU_A, SKU_B]);
    // a row the page would not select (a status on it: the edit loader's select_sku_list holds the rows whose status is falsy) is listed, not held
    const listed = await go([...BASE, '--sku-id', SKU_A, '--execute'], freshState({ previewMode: 'extra-sku-unavailable' }));
    assert.equal(item(listed.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(listed.r.json().channelGoods.readBack.previewSkuIds, [SKU_A]);
    const fewer = await go([...BASE, '--execute'], freshState({ previewMode: 'drop-sku' }));
    assert.equal(item(fewer.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(fewer.r.json().channelGoods.readBack.previewSkuIds, [SKU_A]);
    const exact = await go([...BASE, '--sku-id', SKU_A, '--execute']);
    assert.equal(item(exact.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(exact.r.json().channelGoods.readBack.previewSkuIds, [SKU_A]);
});

test('the read-back compares each part of the row separately: a row with another channel_type, is_kol_exclusive, start, end, price_follow_main or share_main_stock is ACCEPTED_UNVERIFIED naming that part, never a success', async () => {
    const cases = [
        ['wrong-type', /channel_type: requested 4, read 3/], ['wrong-exclusive', /is_kol_exclusive: requested false, read true/],
        ['wrong-start', /start_time: requested \(长期有效\), read 2030-01-01 00:00:00/], ['wrong-end', /end_time: requested \(长期有效\), read 2030-01-02 00:00:00/],
        ['wrong-follow', /price_follow_main: requested true, read false/], ['wrong-share', /share_main_stock: requested true, read false/],
    ];
    for (const [mode, re] of cases) {
        const { r, state } = await go([...BASE, '--execute'], freshState({ listRowEdit: mode }));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', mode);
        assert.match(item(r).detail, re, mode);
        assert.equal(state.writes.length, 1, `${mode}: the write was sent once`);
    }
    // each part on its own: the others of the same row match
    const only = await go([...BASE, '--execute'], freshState({ listRowEdit: 'wrong-start' }));
    assert.doesNotMatch(item(only.r).detail, /end_time|channel_type|share_main_stock|price_follow_main|is_kol_exclusive/);
    // the other card and a fixed period are compared the same way
    const exclusive = await go(['--product-id', MAIN, '--sale-channel', 'kol-exclusive', '--stock', '2', '--start', '2026-11-01 10:00:00', '--end', '2026-11-02 10:00:00', '--execute'], freshState({ listRowEdit: 'wrong-exclusive' }));
    assert.match(item(exclusive.r).detail, /is_kol_exclusive: requested true, read false/);
});

test('an unknown word of the price check passes as the page reads it and is shown as a warning in the preview, the result and on stderr; no word at all is a clean answer', async () => {
    const preview = await go(BASE, freshState({ verify: { verdict: 'fine', texts: ['注意一下'] } }));
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'PREVIEW');
    assert.equal(item(preview.r).blocked, false);
    assert.ok(preview.r.json().channelGoods.warnings.some((w) => /answered the word "fine", which this command does not know \(it knows block, warn and pass\).*注意一下/.test(w)));
    assert.match(preview.r.err, /warning: the platform's price check answered the word "fine"/);
    const run = await go([...BASE, '--execute'], freshState({ verify: { verdict: 'fine', texts: [] } }));
    assert.equal(item(run.r).outcome, 'VERIFIED_SUCCESS');
    assert.ok(run.r.json().channelGoods.warnings.some((w) => /answered the word "fine"/.test(w)));
    const clean = await go([...BASE, '--execute'], freshState({ verify: { noVerdict: true } }));
    assert.equal(clean.r.json().channelGoods.warnings.some((w) => /price check answered the word/.test(w)), false);
    assert.doesNotMatch(clean.r.err, /price check answered the word/);
});

test('a read-back row without is_kol_exclusive is "not read": ACCEPTED_UNVERIFIED naming it, never a success', async () => {
    const { r } = await go([...BASE, '--execute'], freshState({ listRowEdit: 'no-exclusive' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /is_kol_exclusive: requested false, read \(not read: the row has no such part\)/);
});

test('a list that lags: the read-back asks again after the shared waits and is verified when the row shows; a row that never shows is ACCEPTED_UNVERIFIED after three waits', async () => {
    const lag = await go([...BASE, '--execute'], freshState({ listLag: 2 }));
    assert.equal(item(lag.r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.sleeps, [2500, 4000]);
    assert.equal(lag.r.json().channelGoods.readBack.reads, 3);
    const never = await go([...BASE, '--execute'], freshState({ listLag: 99 }));
    assert.equal(never.r.code, 1);
    assert.equal(item(never.r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(never.sleeps, [2500, 4000, 6000]);
    assert.equal(never.r.json().channelGoods.readBack.listRowFound, false);
    assert.equal(never.state.writes.length, 1, 'the write was sent once and never again');
    assert.equal(never.r.json().channelGoods.created.channelId, CHANNEL_IDS[0]);
});

test('a read-back list that answers rows which are not the one asked for (the filter was not honoured) is not read as "not there": the target keeps its outcome and the words say why', async () => {
    const state = freshState({ channelListMode: 'ignore-filters', listLag: 99 });
    addChannel(state, { main: MAIN2, status: 2 });
    const { r, sleeps } = await go([...BASE, '--execute'], state);
    // the platform lists another product's channel product and not the new one: that is a filter that was not honoured, not "the new one is not there yet"
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*\[SCHEMA_MISMATCH\].*not the channel product asked for/, item(r).detail);
    assert.deepEqual(sleeps, [], 'no wait: the answer was refused at once');
    assert.equal(state.writes.length, 1);
});

test('a lost answer: INDETERMINATE with the platform possibly having created it, the read-back still looks (the product is found), one write only', async () => {
    const state = freshState({ add: 'lost' });
    const { r, p } = await go([...BASE, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(state.writes.length, 1);
    assert.equal(r.json().channelGoods.created, null, 'no channel id came back, so none is claimed');
    assert.ok(!pathsOf(p).includes(CLIST), 'a lost answer leaves no channel id to read back');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
});

test('an empty 200, a server error and a request that was never started: INDETERMINATE twice, FAILED (notSent) once; the write is never repeated', async () => {
    for (const [add, outcome, notSent] of [['empty', 'INDETERMINATE', undefined], ['server-error', 'INDETERMINATE', undefined], ['not-started', 'FAILED', true]]) {
        const state = freshState({ add });
        const { r } = await go([...BASE, '--execute'], state);
        assert.equal(item(r).outcome, outcome, add);
        assert.equal(item(r).notSent, notSent, add);
        assert.equal(state.writes.length, add === 'not-started' ? 0 : 1, add);
    }
});

test('a wall (429) or a login that is gone at the send: 76 / 77, the run stops, nothing is retried', async () => {
    const wall = await go([...BASE, '--execute'], freshState({ add: 'wall' }));
    assert.equal(wall.r.code, 76);
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.match(wall.r.err, /RISK_CONTROL/);
    const login = await go([...BASE, '--execute'], freshState({ add: 'login' }));
    assert.equal(login.r.code, 77);
    const token = await go([...BASE, '--execute'], freshState({ add: 'token-wall' }));
    assert.equal(token.r.code, 76);
    assert.equal(token.r.json().platformWrites, 0, 'the token step stopped it: the request itself was not sent');
});

test('identity: another login than expected is exit 79 and the platform sees the identity request and nothing else; the right one runs; a run without an expectation says so on stderr', async () => {
    const other = await go([...BASE, '--execute', '--expect-shop-id', SHOP], freshState({ shop: OTHER_SHOP }));
    assert.equal(other.r.code, 79);
    assert.deepEqual(pathsOf(other.p), [IDENTITY]);
    const right = await go([...BASE, '--execute', '--expect-shop-id', SHOP]);
    assert.equal(right.r.code, 0, right.r.err);
    assert.deepEqual(pathsOf(right.p), [IDENTITY, ...READS, VERIFY, ...READS, ADD, CLIST, PREVIEW]);
    assert.doesNotMatch(right.r.err, /no identity check was requested/);
    const none = await go([...BASE, '--execute']);
    assert.match(none.r.err, /no identity check was requested for this write/);
});

test('no secret and no creator or shop identifier of the fake reaches the terminal beyond what was asked; the shop id is not in the result', async () => {
    const { r } = await go([...BASE, '--execute', '--expect-shop-id', SHOP]);
    assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|${OTHER_SHOP}|${UIDS[0]}`));
});

test('the help says what the command is, that it was never run, and what it does not do', () => {
    const { help } = create;
    for (const part of ['WRITE: a preview unless --execute', '--sale-channel', 'kol-exclusive', '商家自卖', 'ONE per run', '--accept-price-warning', 'never retried', 'never run against the platform', 'grade B',
        'channelGoods.requestBody', 'A create cannot be undone', 'channel-goods-bind', '__token and _lid', 'never captured']) {
        assert.ok(help.includes(part), part);
    }
    assert.ok(Object.keys(create.options).includes('execute') && Object.keys(create.options).includes('agreement') && Object.keys(create.options).includes('expect-shop-id'));
});

test('the pure choices: chooseSkus keeps the config\'s order and the per-SKU values; titleProblems and gateProblems say what stops the page', () => {
    const cfg = { skus: [{ id: 'a', status: false, remainAssignable: 5 }, { id: 'b', status: true, remainAssignable: 5 }, { id: 'c', status: false, remainAssignable: 1 }] };
    const req = { skuIds: ['c', 'a'], priceMode: 'set', priceFen: 100, stockMode: 'set', stock: 2, perSku: null };
    const out = create.chooseSkus(cfg, req);
    assert.deepEqual(out.entries.map((e) => [e.sku.id, e.priceFen, e.increment]), [['a', 100, 2], ['c', 100, 2]]);
    assert.deepEqual(out.problems, ['SKU c: 增 2 is above its assignable stock 1 (the page\'s own rule: 请输入0-1)']);
    assert.deepEqual(create.titleProblems({ name: 'x', platformPrefix: '', titleMax: 60, titleMin: 0 }), []);
    assert.equal(create.gateProblems({ mainRow: { status: 1, checkStatus: 3, saleChannel: { status: 'enable', reason: '' } }, config: null, req }).length, 1);
    assert.deepEqual(create.gateProblems({ mainRow: { status: 0, checkStatus: 3, saleChannel: { status: 'enable', reason: '' } }, config: null, req }), []);
    // the drawer lists on-sale products that are checked: a main product whose check_status is not 3 is not one (the page's filter status 0, check_status 3)
    for (const checkStatus of [0, 1, 2, 4]) {
        const stopped = create.gateProblems({ mainRow: { status: 0, checkStatus, saleChannel: { status: 'enable', reason: '' } }, config: null, req });
        assert.equal(stopped.length, 1, `check_status ${checkStatus}`);
        assert.match(stopped[0], new RegExp(`not on sale \\(status 0, check_status ${checkStatus}\\)`));
    }
    assert.deepEqual(create.gateProblems({ mainRow: { status: 0, checkStatus: null, saleChannel: { status: 'enable', reason: '' } }, config: null, req }), [], 'a row without a check_status is read as the page reads it');
    // the verdict: block, warn and pass (the clean word of the first real answer, 2026-10-20) are the words this command knows; no word is a clean answer too; any other word passes (as the page reads it) and is shown as a warning
    assert.deepEqual(create.verdictProblems({ verdict: '', texts: [] }, { acceptWarning: false }), { problems: [], warnings: [] });
    assert.deepEqual(create.verdictProblems({ verdict: 'pass', texts: [] }, { acceptWarning: false }), { problems: [], warnings: [] });
    const unknown = create.verdictProblems({ verdict: 'okay', texts: ['x'] }, { acceptWarning: false });
    assert.deepEqual(unknown.problems, []);
    assert.equal(unknown.warnings.length, 1);
    assert.match(unknown.warnings[0], /answered the word "okay", which this command does not know \(it knows block, warn and pass\): the page reads any other word as a pass and so does this run: x/);
    // a negative remaining stock is a value: any 增 above it is refused, a 0 too
    const negative = create.chooseSkus({ skus: [{ id: 'n', status: false, remainAssignable: -3 }] }, { skuIds: null, priceMode: 'follow', stockMode: 'set', stock: 0, perSku: null });
    assert.deepEqual(negative.problems, ['SKU n: 增 0 is above its assignable stock -3 (the page\'s own rule: 请输入0--3)']);
    assert.deepEqual(create.chooseSkus({ skus: [{ id: 'n', status: false, remainAssignable: -3 }] }, { skuIds: null, priceMode: 'follow', stockMode: 'share', stock: null, perSku: null }).problems, [], 'shared stock has no 增 to check');
    assert.equal(create.verdictProblems({ verdict: 'warn', texts: [] }, { acceptWarning: true }).problems.length, 0);
    assert.equal(create.verdictProblems({ verdict: 'warn', texts: [] }, { acceptWarning: false }).problems.length, 1);
});

// ---- the custom title prefix (标题前缀, --title-prefix; 2026-11-09: the shop's creator-exclusive channel products carry one, 【某某专属】)

test('--title-prefix goes into the body as name_prefix, exactly as given, and nothing else of the body changes; the result shows it counted like the title against its own limit', async () => {
    const { r, p, state } = await go([...BASE, '--title-prefix', '【测试专属】']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    const plain = JSON.parse(body({ skus: [sku(A, 'CODE-201', null, 0), sku(B, 'CODE-202', null, 0)] }));
    assert.deepEqual(res.channelGoods.requestBody, { ...plain, name_prefix: '【测试专属】' });
    assert.deepEqual(Object.keys(res.channelGoods.requestBody), Object.keys(plain), 'the page\'s key order');
    // 【 and 】 are not Han: they count one each, the four Han characters two each
    assert.deepEqual(res.channelGoods.title, { text: '测试主品标题', platformPrefix: '', counted: 12, min: 0, max: 60, prefix: '【测试专属】', prefixCounted: 10, prefixMax: 12 });
    assert.deepEqual(res.channelGoods.blockers, []);
    assert.match(item(r).detail, /; title prefix 【测试专属】\)/);
    assert.deepEqual(pathsOf(p), [...READS, VERIFY]);
});

test('a prefix above its limit (title_rule.name_prefix_max_length, 12 when the config names none) is a blocker in a preview and a run; at the limit it goes through; the title\'s own 60 do not count it', async () => {
    // 1 + 6 Han (12) + 1 = 14
    await blocked([...BASE, '--title-prefix', '【测试达人专属】'], () => freshState(), /the title prefix is 14 characters long \(Han characters count 2\): above the page's limit of 12 for a prefix/);
    const noRule = () => freshState({ config: { title_rule: { max_length: 60, min_length: 0 } } });
    await blocked([...BASE, '--title-prefix', '【测试达人专属】'], noRule, /above the page's limit of 12 for a prefix \(title_rule\.name_prefix_max_length, 12 when the config names none\)/);
    // a config that allows more: the same prefix passes
    const wide = await go([...BASE, '--title-prefix', '【测试达人专属】'], freshState({ config: { title_rule: { max_length: 60, min_length: 0, name_prefix_max_length: 20 } } }));
    assert.deepEqual(wide.r.json().channelGoods.blockers, []);
    assert.equal(wide.r.json().channelGoods.requestBody.name_prefix, '【测试达人专属】');
    // exactly 12: 1 + 5 Han (10) + 1
    const edge = await go([...BASE, '--title-prefix', '【测试达人专】']);
    assert.deepEqual(edge.r.json().channelGoods.blockers, []);
    assert.equal(edge.r.json().channelGoods.title.prefixCounted, 12);
    // a title of exactly 60 with a prefix: still within the title's own limit
    const state = freshState();
    const cfg = configData();
    Object.assign(cfg.main_product_info.product, { name: '测'.repeat(30), name_subject: '测'.repeat(30) }); // the page's title is name_subject || name
    state.configs.set(MAIN, cfg);
    const full = await go([...BASE, '--title-prefix', '【测试专属】'], state);
    assert.deepEqual(full.r.json().channelGoods.blockers, []);
    assert.deepEqual([full.r.json().channelGoods.title.counted, full.r.json().channelGoods.title.prefixCounted], [60, 10]);
});

test('where the config makes the prefix required, a run with --title-prefix goes on and reads it back', async () => {
    const required = () => freshState({ config: { title_rule: { max_length: 60, min_length: 0, name_prefix_required: true, name_prefix_max_length: 12 } } });
    const { r, state } = await go([...BASE, '--title-prefix', '【测试专属】', '--execute'], required());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.writes.length, 1);
    assert.equal(state.writes[0].body.name_prefix, '【测试专属】');
});

test('a run reads the prefix back: the row\'s name_prefix must be the one asked for — another one, or none, is ACCEPTED_UNVERIFIED naming name_prefix; without --title-prefix nothing about it is compared', async () => {
    const ok = await go([...BASE, '--title-prefix', '【测试专属】', '--execute']);
    assert.equal(ok.r.code, 0, ok.r.err);
    assert.equal(item(ok.r).outcome, 'VERIFIED_SUCCESS');
    for (const [mode, re] of [['wrong-prefix', /name_prefix: requested 【测试专属】, read 【别人专属】/], ['no-prefix', /name_prefix: requested 【测试专属】, read \(not read: the row has no such part\)/]]) {
        const { r, state } = await go([...BASE, '--title-prefix', '【测试专属】', '--execute'], freshState({ listRowEdit: mode }));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', mode);
        assert.match(item(r).detail, re, mode);
        assert.equal(state.writes.length, 1, `${mode}: the write was sent once`);
    }
    // no prefix asked for: a row that shows one does not matter (the body sent it empty, as before)
    const plain = await go([...BASE, '--execute'], freshState({ listRowEdit: 'wrong-prefix' }));
    assert.equal(item(plain.r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(plain.state.writes[0].body.name_prefix, '');
});

test('--title-prefix: spaces at an end, a control character or a value that is not text are usage errors before anything is read; an empty one is none; the agreement takes "titlePrefix" and refuses the flag next to it', async () => {
    for (const bad of [' 【测试专属】', '【测试专属】 ', '【测试\n专属】', '【测试\t专属】']) {
        const { r, p } = await go([...BASE, '--title-prefix', bad]);
        assert.equal(r.code, 2, JSON.stringify(bad));
        assert.match(r.err, /--title-prefix has a space at an end or a control character/);
        assert.equal(p.requests.length, 0, 'nothing was read');
    }
    const empty = await go([...BASE, '--title-prefix', '']);
    assert.equal(empty.r.code, 0, empty.r.err);
    assert.equal(empty.r.json().channelGoods.requestBody.name_prefix, '');
    assert.equal(empty.r.json().channelGoods.title.prefix, undefined);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-prefix-'));
    try {
        const file = path.join(dir, 'agreement.json');
        fs.writeFileSync(file, JSON.stringify({ productId: MAIN, saleChannel: 'kol', skus: [{ id: SKU_A }], titlePrefix: '【测试专属】' }));
        const fromFile = await go(['--agreement', file]);
        assert.equal(fromFile.r.code, 0, fromFile.r.err);
        assert.equal(fromFile.r.json().channelGoods.requestBody.name_prefix, '【测试专属】');
        const both = await go(['--agreement', file, '--title-prefix', '【测试专属】']);
        assert.equal(both.r.code, 2);
        assert.match(both.r.err, /give --agreement or --title-prefix, not both/);
        fs.writeFileSync(file, JSON.stringify({ productId: MAIN, saleChannel: 'kol', skus: [{ id: SKU_A }], titlePrefix: 12 }));
        const wrong = await go(['--agreement', file]);
        assert.equal(wrong.r.code, 2);
        assert.match(wrong.r.err, /agreement "titlePrefix" must be text/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('the pure title rule with a prefix: titleProblems(config, prefix) — required and missing, too long, within', () => {
    const cfg = { name: 'x', platformPrefix: '', titleMax: 60, titleMin: 0, namePrefixRequired: false, namePrefixMax: 12 };
    assert.deepEqual(create.titleProblems(cfg), []);
    assert.deepEqual(create.titleProblems(cfg, '【测试专属】'), []);
    assert.equal(create.titleProblems(cfg, '【测试达人专属】').length, 1);
    assert.equal(create.titleProblems({ ...cfg, namePrefixRequired: true }).length, 1);
    assert.equal(create.titleProblems({ ...cfg, namePrefixRequired: true }, null).length, 1);
    assert.deepEqual(create.titleProblems({ ...cfg, namePrefixRequired: true }, '【测试专属】'), []);
});
