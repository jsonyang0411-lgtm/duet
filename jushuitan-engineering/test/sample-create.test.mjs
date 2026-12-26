// 建寄样单的离线测试：假的平台应答，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.mjs';

process.env.JST_READBACK_GAP_MS = '0';
process.env.JST_GOODS_GAP_MS = '0';
const ME = '900001';
const TOKEN = `x.${Buffer.from(JSON.stringify({ coId: 100001, uid: Number(ME), exp: 4102444800 })).toString('base64url')}.y`;
const SESSION = async () => ({ token: TOKEN, source: 'test', expiry: null });
const DIR = mkdtempSync(join(tmpdir(), 'jst-sample-'));
const ok = (data, extra = {}) => ({ success: true, code: '0000', message: null, data, ...extra });

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ key, body, query: Object.fromEntries(u.searchParams) });
    const handler = routes[key];
    if (!handler) return new Response(JSON.stringify({ success: false, code: '404', message: `no route ${key}` }));
    const answer = handler(body, u, calls);
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer));
  };
  return { impl, calls };
}

let n = 0;
function specFile(spec) {
  const file = join(DIR, `spec-${++n}.json`);
  writeFileSync(file, JSON.stringify(spec));
  return file;
}

async function run(argv, routes, { session = SESSION } = {}) {
  const { impl, calls } = fakeFetch(routes);
  let out = '';
  let err = '';
  const code = await main(argv, {
    fetchImpl: impl, loadSession: session,
    stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } },
  });
  let json = null;
  try { json = JSON.parse(out); } catch { /* 不是 JSON */ }
  return { code, out, err, json, calls };
}

const SHOP = '30000001';
const PRODUCT = '3600000000000000001';
const SPEC = {
  daren: { platform: 'DY', account: 'test_daren_01' },
  logistics: 'SF',
  receiver: { name: '测试收货人', phone: '13900001111', state: '某省', city: '某市', district: '某区', address: '某某路 100 号 1 栋' },
  goods: [
    { platform: 'DY', shop: SHOP, product: PRODUCT, title: '测试贝雷帽', sku: 'T100-BLK', qty: 1 },
    { platform: 'DY', shop: SHOP, product: PRODUCT, title: '测试贝雷帽', sku: '1700000000000000002', qty: 2 },
  ],
};
const SPU = { shopStyleCode: PRODUCT, itemName: '测试贝雷帽 秋冬', image: 'https://img.example/p.jpg', shopLink: 'https://shop.example/p', shopName: '测试抖店' };
const SKUS = [
  { itemCode: 'T100-BLK', shopSkuId: '1700000000000000001', itemName: '测试贝雷帽 黑色', pic: 'b.jpg', salePrice: 199, originColourSpec: '均码黑色', stock: 100 },
  { itemCode: 'T100-WHT', shopSkuId: '1700000000000000002', itemName: '测试贝雷帽 白色', pic: 'w.jpg', salePrice: 199, originColourSpec: '均码白色', stock: 100 },
];
const DAREN_ROW = (extra = {}) => ({
  id: 'D1', platform: 'DY', platformNo: 'test_daren_01', platformUid: '5000000001', referrerId: '5000000001',
  referrerName: '测试达人', fansNum: 12000, belongUsers: [{ belongUid: ME, belongUserName: '我' }], mobile: '13800000000', ...extra,
});
const SAVED = { id: 'A1', receiverName: '测试收货人', receiverPhone: '13900001111', receiverState: '某省', receiverCity: '某市', receiverDistrict: '某区', receiverAddress: '某某路 100 号 1 栋' };
const LOGISTICS = ok({ logisticsList: [{ lcId: 'SF', logisticsCompany: '菜鸟顺丰-优惠陆运' }, { lcId: 'SF.COLLECT', logisticsCompany: '顺丰陆运到付' }] });
const QUOTA = ok({ addDate: '2026-10', addLimitNum: 800, addedNum: 3, remainNum: 797, overLimit: false });
const WRITES = ['addForFindDaren', 'belongTo', 'saveAddress', 'saveV3'];
const wrote = (calls) => calls.filter((c) => WRITES.some((w) => c.key.endsWith(`/${w}`))).map((c) => c.key.split('/').at(-1));

/** 读的那几条路由：达人在库、归我、地址已存、没寄过。 */
function reads(over = {}) {
  return {
    'POST /api/goods/shopManage/queryShopItemSpuListForDaren': () => ok([{ ...SPU, shopStyleCode: '3600000000000000009' }, SPU]),
    'POST /api/goods/shopItemDetail/queryShopItemSkuDetailInfo': () => ok({ itemSkuList: SKUS }),
    'POST /api/market/daren/simpleDarenListIncludeDict': () => ok([DAREN_ROW()]),
    'POST /api/market/daren/receive/address/addressDetailList': () => ok([SAVED]),
    'GET /api/market/daren/logistics/querySampleLogisticsScope': () => LOGISTICS,
    'POST /api/market/daren/sampleOrder/checkHasRepeatForCreate': () => ok([]),
    'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA,
    ...over,
  };
}

/** 寄样单列表：提交前是 old，提交后多出 created。 */
function orderList(created, { old = [{ orderNo: 'YP000', applyDaren: { darenId: 'D1' } }] } = {}) {
  let submitted = false;
  return {
    submit: () => { submitted = true; },
    route: () => ok(submitted && created ? [created, ...old] : old),
  };
}
const NEW_ORDER = (extra = {}) => ({
  orderNo: 'YP2610260000001', status: 'INIT', applyDaren: { darenId: 'D1' }, shopInfo: { shopId: SHOP },
  sampleOrderItemVo: { itemInfoVoList: [{ itemCode: 'T100-BLK', itemCount: 1 }, { itemCode: 'T100-WHT', itemCount: 2 }] },
  darenReceiveAddressVo: { receiverName: '测试收货人', receiverMobile: '13900001111' }, ...extra,
});
const LOADED = (extra = {}) => ok({
  sampleOrderNo: 'YP2610260000001', sampleLogisticsVo: { lcId: 'SF', logisticsCompany: '菜鸟顺丰-优惠陆运' },
  goodsList: [{ productId: PRODUCT, skuList: [{ itemCode: 'T100-BLK', itemCount: 1 }, { itemCode: 'T100-WHT', itemCount: 2 }] }], ...extra,
});

test('预览：全是读请求，SKU 按 ERP 编码和店铺 SKU ID 都能对上，收件人打码', async () => {
  const r = await run(['sample-create', '--spec', specFile(SPEC)], reads());
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'PREVIEW');
  assert.deepEqual(wrote(r.calls), []);
  assert.deepEqual(r.json.goods[0].skus.map((k) => [k.itemCode, k.shopSkuId, k.qty]), [['T100-BLK', '1700000000000000001', 1], ['T100-WHT', '1700000000000000002', 2]]);
  assert.equal(r.json.totalCount, 3);
  assert.equal(r.json.receiver.source, '用达人名下已存的地址');
  assert.deepEqual(r.json.willDo, ['提交寄样单']);
  assert.equal(r.json.daren.belongs, 'mine');
  assert.doesNotMatch(r.out, /13900001111|13800000000|测试收货人|某某路 100 号/);
  assert.match(r.out, /139\*\*\*\*1111/);
  const spu = r.calls.find((c) => c.key.endsWith('/queryShopItemSpuListForDaren')).body;
  assert.deepEqual([spu.shopTypeList, spu.shopIds, spu.itemName, spu.enabledStatus], [['TouTiaoFXG'], [SHOP], '测试贝雷帽', 'ON_SALE']);
  assert.deepEqual(r.calls.find((c) => c.key.endsWith('/simpleDarenListIncludeDict')).body.platformNoList, ['test_daren_01']);
  assert.equal(r.calls.filter((c) => c.key.endsWith('/queryShopItemSkuDetailInfo')).length, 1, '同一个商品只查一次 SKU');
});

test('预览可以不给电话（电话是占位符的时候）；--execute 必须给', async () => {
  const noPhone = { ...SPEC, receiver: { ...SPEC.receiver, phone: null } };
  const p = await run(['sample-create', '--spec', specFile(noPhone)], reads());
  assert.equal(p.json.outcome, 'PREVIEW');
  assert.equal(p.json.receiver.source, '和已存的一条一样（电话提交时再核对）');
  const x = await run(['sample-create', '--spec', specFile(noPhone), '--execute'], reads());
  assert.equal(x.code, 2);
  assert.equal(x.calls.length, 0);
});

test('港澳台地址收当地号码，存成网页建单的「+852 号码」写法', async () => {
  const hk = { ...SPEC, receiver: { ...SPEC.receiver, state: '香港特别行政区', city: '新界', district: '沙田区', phone: '+85259990000' } };
  const r = await run(['sample-create', '--spec', specFile(hk)], reads());
  assert.equal(r.json.outcome, 'PREVIEW');
  assert.doesNotMatch(r.out, /59990000/);
  for (const phone of ['59990000', '852 5999 0000']) {
    const p = await run(['sample-create', '--spec', specFile({ ...hk, receiver: { ...hk.receiver, phone } })], reads());
    assert.equal(p.json.outcome, 'PREVIEW', phone);
  }
});

test('达人归别人跟进、寄过同款、商品不在售、SKU 对不上：都拦下，什么都不发', async () => {
  const others = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/simpleDarenListIncludeDict': () => ok([DAREN_ROW({ belongUsers: [{ belongUid: '900002', belongUserName: '同事' }] })]),
  }));
  assert.equal(others.code, 1);
  assert.equal(others.json.outcome, 'FAILED');
  assert.match(others.json.blocked.join(), /归 同事 跟进/);

  const repeat = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/checkHasRepeatForCreate': () => ok([{ productId: PRODUCT, sampleOrderNo: 'YP111', receiverPhone: '13900001111' }]),
  }));
  assert.match(repeat.json.blocked.join(), /寄过这些商品了（YP111）/);
  assert.doesNotMatch(repeat.out, /13900001111/);

  const offSale = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/goods/shopManage/queryShopItemSpuListForDaren': () => ok([]),
  }));
  assert.match(offSale.json.blocked.join(), /搜不到在售的商品/);

  const twins = await run(['sample-create', '--spec', specFile({ ...SPEC, goods: [{ ...SPEC.goods[0], sku: '均码黑色' }] }), '--execute'], reads({
    'POST /api/goods/shopItemDetail/queryShopItemSkuDetailInfo': () => ok({ itemSkuList: [SKUS[0], { ...SKUS[0], itemCode: 'T100-BLK2', shopSkuId: '1700000000000000003' }] }),
  }));
  assert.match(twins.json.blocked.join(), /对上了 2 个，不能确定/);
  assert.deepEqual(wrote(twins.calls), []);

  const badSku = await run(['sample-create', '--spec', specFile({ ...SPEC, goods: [{ ...SPEC.goods[0], sku: 'NOPE' }] }), '--execute'], reads());
  assert.match(badSku.json.blocked.join(), /没有 SKU「NOPE」（它的 SKU：T100-BLK 均码黑色；T100-WHT 均码白色）/);

  for (const r of [others, repeat, offSale, badSku]) {
    assert.equal(r.code, 1);
    assert.deepEqual(wrote(r.calls), []);
  }
  const again = await run(['sample-create', '--spec', specFile({ ...SPEC, allowRepeat: true })], reads({
    'POST /api/market/daren/sampleOrder/checkHasRepeatForCreate': () => ok([{ productId: PRODUCT, sampleOrderNo: 'YP111' }]),
  }));
  assert.equal(again.json.outcome, 'PREVIEW');
});

test('没写收件人：达人名下正好一个地址才用，多个就拦下', async () => {
  const spec = { ...SPEC };
  delete spec.receiver;
  const one = await run(['sample-create', '--spec', specFile(spec)], reads());
  assert.equal(one.json.receiver.source, '用达人名下唯一的地址');
  const two = await run(['sample-create', '--spec', specFile(spec)], reads({
    'POST /api/market/daren/receive/address/addressDetailList': () => ok([SAVED, { ...SAVED, id: 'A2' }]),
  }));
  assert.match(two.json.blocked.join(), /有 2 个收货地址/);
});

test('单子写错了不发请求，退出码 2', async () => {
  const bad = [
    { ...SPEC, daren: { platform: 'DY', nickName: '测试达人' } },
    { ...SPEC, daren: { platform: 'DY', account: 'a', uid: '1' } },
    { ...SPEC, logistics: '顺丰' },
    { ...SPEC, goods: [{ ...SPEC.goods[0], shop: 'douyin' }] },
    { ...SPEC, goods: [{ ...SPEC.goods[0], product: 'abc' }] },
    { ...SPEC, goods: [SPEC.goods[0], { ...SPEC.goods[1], shop: '30000002' }] },
    { ...SPEC, goods: [SPEC.goods[0], SPEC.goods[0]] },
    { ...SPEC, goods: [{ ...SPEC.goods[0], title: undefined }] },
    { ...SPEC, receiver: { ...SPEC.receiver, phone: '12345' } },
    { ...SPEC, receiver: { ...SPEC.receiver, phone: '+852 59990000' } },
    { ...SPEC, receiver: { ...SPEC.receiver, state: '香港特别行政区', phone: '5999000' } },
    { ...SPEC, orderNo: 'YP1' },
    { ...SPEC, extra: 1 },
  ];
  for (const spec of bad) {
    const r = await run(['sample-create', '--spec', specFile(spec)], reads());
    assert.equal(r.code, 2, JSON.stringify(spec).slice(0, 120));
    assert.equal(r.calls.length, 0);
  }
});

test('--execute 新达人：加入、认领、存地址、提交各一次，读回核对一致才算成功', async () => {
  let inLibrary = false;
  let mine = false;
  const list = orderList(NEW_ORDER());
  const r = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/simpleDarenListIncludeDict': () => ok([DAREN_ROW({ id: inLibrary ? 'D1' : null, belongUsers: mine ? [{ belongUid: ME, belongUserName: '我' }] : [] })]),
    'POST /api/market/daren/addForFindDaren': () => { inLibrary = true; return ok({ successList: [{ darenId: 'D1' }], failMsgList: [] }); },
    'POST /api/market/daren/belongTo': () => { mine = true; return ok(null); },
    'POST /api/market/daren/receive/address/saveAddress': () => ok('A9'),
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED(),
  }));
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS');
  assert.equal(r.json.orderNo, 'YP2610260000001');
  assert.deepEqual(wrote(r.calls), ['addForFindDaren', 'belongTo', 'saveAddress', 'saveV3']);
  assert.deepEqual(r.json.done, ['加入达人库', '认领到当前账号', '新增收货地址', '提交寄样单']);
  assert.ok(r.calls.some((c) => c.key.endsWith('/monthlyAddQuota')), '加入达人库前看额度');
  assert.ok(!r.calls.some((c) => c.key.endsWith('/checkHasRepeatForCreate')), '不在库的达人没法查重');

  const add = r.calls.find((c) => c.key.endsWith('/addForFindDaren')).body;
  assert.deepEqual(add, { platform: 'DY', exportType: 'normal', addScene: 'manual', darenList: [{ platformUid: '5000000001', nickName: '测试达人', platform: 'DY', addScene: 'manual' }] });
  assert.deepEqual(r.calls.find((c) => c.key.endsWith('/belongTo')).body, { darenList: [{ platform: 'DY', platformUid: '5000000001' }], edit: 'BELONG' });

  const order = r.calls.find((c) => c.key.endsWith('/saveV3')).body.orders[0];
  const d = order.darenList[0];
  assert.deepEqual([d.darenId, d.addressId, d.belongUid, d.shopId, d.receiverPhone, d.country], ['D1', 'A9', ME, SHOP, '13900001111', 'CN']);
  assert.deepEqual(d.sampleLogisticsVo, { lcId: 'SF', logisticsCompany: '菜鸟顺丰-优惠陆运' });
  assert.equal(order.goodsList.length, 1, '同一个商品的 SKU 放在一项里');
  const g = order.goodsList[0];
  assert.deepEqual([g.productPlatform, g.productType, g.productId, g.shopId, g.productName, g.shopName], ['DY', 'SHOP_SPU', PRODUCT, SHOP, '测试贝雷帽 秋冬', '测试抖店']);
  assert.deepEqual(g.skuList[1], { itemCode: 'T100-WHT', shopSkuId: '1700000000000000002', itemName: '测试贝雷帽 白色', pic: 'w.jpg', price: 199, properties: '均码白色', styleCode: PRODUCT, itemCount: 2 });
  assert.deepEqual(r.calls.find((c) => c.key.endsWith('/loadBySampleOrderNo')).query, { sampleOrderNo: 'YP2610260000001' });
  assert.doesNotMatch(r.out, /13900001111/);
});

test('提交没拿到应答：按列表读回，找到就算成功，找不到报 INDETERMINATE；都只发一次', async () => {
  const unanswered = () => new Error('socket hang up');
  const list = orderList(NEW_ORDER());
  const found = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return unanswered(); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED(),
  }));
  assert.equal(found.json.outcome, 'VERIFIED_SUCCESS', found.err);
  assert.match(found.json.note, /没拿到应答，读回找到了/);

  const missing = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/list': orderList(null).route,
    'POST /api/market/daren/sampleOrder/saveV3': unanswered,
  }));
  assert.equal(missing.code, 1);
  assert.equal(missing.json.outcome, 'INDETERMINATE');
  assert.match(missing.json.note, /不要重发/);
  for (const r of [found, missing]) assert.deepEqual(wrote(r.calls), ['saveV3']);
  assert.equal(missing.calls.filter((c) => c.key.endsWith('/sampleOrder/list')).length, 4, '提交前 1 次，读回 3 次');
});

test('平台说没建成：FAILED，带平台原话；读回对不上：ACCEPTED_UNVERIFIED', async () => {
  const refused = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/list': orderList(null).route,
    'POST /api/market/daren/sampleOrder/saveV3': () => ok({ successCount: 0, failCount: 1, failList: [{ failMsg: '商品已下架' }] }),
  }));
  assert.equal(refused.code, 1);
  assert.equal(refused.json.outcome, 'FAILED');
  assert.match(refused.json.note, /商品已下架/);
  const onlyFails = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/list': orderList(null).route,
    'POST /api/market/daren/sampleOrder/saveV3': () => ok({ failCount: 1, failList: [{ message: '地址不可达' }] }),
  }));
  assert.equal(onlyFails.json.outcome, 'FAILED');
  assert.match(onlyFails.json.note, /地址不可达/);

  const list = orderList(NEW_ORDER());
  const wrongCourier = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED({ sampleLogisticsVo: { lcId: 'SF.COLLECT', logisticsCompany: '顺丰陆运到付' } }),
  }));
  assert.equal(wrongCourier.code, 1);
  assert.equal(wrongCourier.json.outcome, 'ACCEPTED_UNVERIFIED');
  assert.equal(wrongCourier.json.orderNo, 'YP2610260000001');
  assert.match(wrongCourier.json.note, /快递读回是 顺丰陆运到付/);
});

test('读回的商品数量对不上也不算成功；同一个地址换了电话就新增一条', async () => {
  const list = orderList(NEW_ORDER({ sampleOrderItemVo: { itemInfoVoList: [{ itemCode: 'T100-BLK', itemCount: 1 }] } }));
  const short = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED(),
  }));
  assert.equal(short.json.outcome, 'ACCEPTED_UNVERIFIED');
  assert.match(short.json.note, /列表里的商品是 T100-BLK×1，应该是 T100-BLK×1、T100-WHT×2/);

  const moved = await run(['sample-create', '--spec', specFile({ ...SPEC, receiver: { ...SPEC.receiver, phone: '13900002222' } })], reads());
  assert.equal(moved.json.receiver.source, '新增到达人名下');
  assert.deepEqual(moved.json.willDo, ['新增收货地址', '提交寄样单']);
});

test('前面的写被拒：FAILED，说清已经做了什么；被限流（1016）：退出码 76', async () => {
  let mine = false;
  const r = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/simpleDarenListIncludeDict': () => ok([DAREN_ROW({ belongUsers: mine ? [{ belongUid: ME }] : [] })]),
    'POST /api/market/daren/belongTo': () => { mine = true; return ok(null); },
    'POST /api/market/daren/receive/address/addressDetailList': () => ok([]),
    'POST /api/market/daren/receive/address/saveAddress': () => ({ success: false, code: '5000', message: '地址不完整' }),
  }));
  assert.equal(r.code, 1);
  assert.equal(r.json.outcome, 'FAILED');
  assert.match(r.json.note, /新增收货地址被平台拒绝：地址不完整/);
  assert.deepEqual(wrote(r.calls), ['belongTo', 'saveAddress']);

  const stuck = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/simpleDarenListIncludeDict': () => ok([DAREN_ROW({ belongUsers: [] })]),
    'POST /api/market/daren/belongTo': () => ok(null),
  }));
  assert.equal(stuck.json.outcome, 'FAILED');
  assert.match(stuck.json.note, /认领以后读回还没显示归当前账号：单子没有建/);
  assert.deepEqual(wrote(stuck.calls), ['belongTo']);

  const list = orderList(NEW_ORDER());
  let lists = 0;
  const lateWall = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/sampleOrder/list': (...a) => (++lists > 1 ? { success: false, code: '1016', message: '操作过于频繁' } : list.route(...a)),
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
  }));
  assert.equal(lateWall.code, 1, '提交以后被限流：单子可能已经建了，不能报成风控（什么都没发）');
  assert.equal(lateWall.json.outcome, 'ACCEPTED_UNVERIFIED');
  assert.match(lateWall.json.note, /不要重发/);

  const busy = await run(['sample-create', '--spec', specFile(SPEC)], reads({
    'POST /api/market/daren/simpleDarenListIncludeDict': () => ({ success: false, code: '1016', message: '操作过于频繁' }),
  }));
  assert.equal(busy.code, 76);
  assert.match(busy.err, /RISK/);
  for (const answer of [{ success: false, code: '1016', message: '请稍后' }, { success: false, code: '1020005', message: '请先验证' }]) {
    const r = await run(['sample-create', '--spec', specFile(SPEC)], reads({ 'POST /api/market/daren/simpleDarenListIncludeDict': () => answer }));
    assert.equal(r.code, 76, answer.code);
  }
});

test('--expect-uid：登录的不是这个子账号就退出码 79，一个请求都不发', async () => {
  const wrong = await run(['sample-create', '--spec', specFile(SPEC), '--expect-uid', '900002'], reads());
  assert.equal(wrong.code, 79);
  assert.match(wrong.err, /WRONG_ACCOUNT/);
  assert.equal(wrong.calls.length, 0);
  const right = await run(['sample-create', '--spec', specFile(SPEC), '--expect-uid', ME], reads());
  assert.equal(right.code, 0);
  const doctor = await run(['doctor'], { 'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA });
  assert.equal(doctor.json.uid, ME);
});

test('logistics 列出快递代码；shop-goods 按标题找、按商品看 SKU', async () => {
  const l = await run(['logistics'], reads());
  assert.deepEqual(l.json.rows[1], { code: 'SF.COLLECT', name: '顺丰陆运到付' });
  const s = await run(['shop-goods', '--platform', 'dy', '--title', ' 测试贝雷帽 ', '--shop', SHOP, '--product', PRODUCT], reads());
  assert.equal(s.code, 0, s.err);
  assert.equal(s.json.rows[1].productId, PRODUCT);
  assert.deepEqual(s.json.skus[0], { itemCode: 'T100-BLK', shopSkuId: '1700000000000000001', name: '测试贝雷帽 黑色', pic: 'b.jpg', price: 199, properties: '均码黑色', platformStock: 100 });
  assert.equal((await run(['shop-goods', '--platform', 'DY', '--product', PRODUCT], reads())).code, 2);
});

test('一张单几款商品：每款各搜一次、各取一次 SKU，按款分组进 goodsList', async () => {
  const OTHER = '3600000000000000002';
  const spec = { ...SPEC, goods: [...SPEC.goods, { platform: 'DY', shop: SHOP, product: OTHER, title: '测试药盒帽', sku: 'T200-PNK', qty: 1 }] };
  const list = orderList(NEW_ORDER({ sampleOrderItemVo: { itemInfoVoList: [{ itemCode: 'T100-BLK', itemCount: 1 }, { itemCode: 'T100-WHT', itemCount: 2 }, { itemCode: 'T200-PNK', itemCount: 1 }] } }));
  const r = await run(['sample-create', '--spec', specFile(spec), '--execute'], reads({
    'POST /api/goods/shopManage/queryShopItemSpuListForDaren': (body) => ok(body.itemName === '测试药盒帽'
      ? [{ ...SPU, shopStyleCode: OTHER, itemName: '测试药盒帽 羊毛' }] : [SPU]),
    'POST /api/goods/shopItemDetail/queryShopItemSkuDetailInfo': (body) => ok({ itemSkuList: body.shopStyleCode === OTHER
      ? [{ itemCode: 'T200-PNK', shopSkuId: '1700000000000000009', itemName: '测试药盒帽 粉色', salePrice: 300, originColourSpec: '均码粉色' }] : SKUS }),
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED({ goodsList: [
      { productId: PRODUCT, skuList: [{ itemCode: 'T100-BLK', itemCount: 1 }, { itemCode: 'T100-WHT', itemCount: 2 }] },
      { productId: OTHER, skuList: [{ itemCode: 'T200-PNK', itemCount: 1 }] }] }),
  }));
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS', r.err + r.out);
  assert.equal(r.calls.filter((c) => c.key.endsWith('/queryShopItemSkuDetailInfo')).length, 2, '每款只取一次 SKU');
  assert.equal(r.calls.filter((c) => c.key.endsWith('/queryShopItemSpuListForDaren')).length, 2, '每款只搜一次');
  const goods = r.calls.find((c) => c.key.endsWith('/saveV3')).body.orders[0].goodsList;
  assert.deepEqual(goods.map((g) => [g.productId, g.skuList.length]), [[PRODUCT, 2], [OTHER, 1]]);
  assert.equal(r.json.totalCount, 4);
});

test('shop-goods 全部平台按款式编码 / 商品编码精确找：来源平台、来源店、商品和 SKU 都明确', async () => {
  const tb = { shopStyleCode: '800000000001', itemName: '测试淘宝贝雷帽', shopId: '30000009', shopName: '测试淘宝店',
    shopType: 'Taobao', styleCode: 'TESTSTYLE9001', itemCode: 'T9001A-F', shopLink: 'https://shop.example/tb' };
  const xhs = { shopStyleCode: 'aaaaaaaaaaaaaaaaaaaaaaaa', itemName: '测试小红书贝雷帽', shopId: '30000008',
    shopName: '测试小红书店', shopType: 'Xiaohs', itemCode: 'T9001B-F' };
  const other = { ...tb, shopStyleCode: '800000000002', shopId: '30000010', shopName: '测试天猫店', shopType: 'Tmall',
    styleCode: 'OTHERSTYLE0001', itemCode: 'T9001C-F' };
  const missing = { ...tb, shopStyleCode: '800000000003', styleCode: null, itemCode: null };
  const routes = {
    'POST /api/goods/erpGoods/queryErpItemDetailInfo': () => ok({ itemSkuList: [
      { itemCode: 'T9001A-F' }, { itemCode: 'T9001B-F' }, { itemCode: 'T9001C-F', erpStyleCode: '其他款式' },
    ] }),
    'POST /api/goods/shopManage/queryShopItemSpuListForDaren': () => ok([tb, xhs, other, missing]),
    'POST /api/goods/shopItemDetail/queryShopItemSkuDetailInfo': () => ok({ itemSkuList: [
      { itemCode: 'T9001A-F', shopSkuId: 'tb-sku-1', itemName: '测试淘宝贝雷帽 黑色', salePrice: 100, originColourSpec: '均码黑色' },
    ] }),
  };
  const byItem = await run(['shop-goods', '--platform', 'ALL', '--item-code', 'T9001A-F'], routes);
  assert.equal(byItem.code, 0, byItem.err);
  assert.deepEqual(byItem.calls[0].body.shopTypeList, ['TouTiaoFXG', 'Xiaohs', 'Taobao', 'Tmall', 'KWaiShop', 'WXChannel']);
  assert.deepEqual([byItem.calls[0].body.itemCodes, byItem.calls[0].body.itemCodeVague], ['T9001A-F', '1']);
  assert.equal(byItem.calls[0].body.itemName, undefined);
  assert.deepEqual(byItem.json.rows.map((r) => [r.platform, r.shopId, r.productId, r.title, r.itemCode]), [
    ['TB', '30000009', '800000000001', '测试淘宝贝雷帽', 'T9001A-F'],
  ], '平台混回的其他商品编码、缺失编码都不能冒充精确命中');
  const byStyle = await run(['shop-goods', '--platform', 'ALL', '--style-code', 'TESTSTYLE9001'], routes);
  assert.equal(byStyle.calls[0].body.erpStyleCode, 'TESTSTYLE9001');
  assert.equal(byStyle.calls[1].body.itemCodes, 'T9001A-F,T9001B-F');
  assert.equal(byStyle.calls[1].body.itemCodeVague, '1');
  const mismatch = await run(['shop-goods', '--platform=ALL', '--style-code=TESTSTYLE9001', '--item-code=T9001C-F'], routes);
  assert.deepEqual(mismatch.json.rows, []);
  assert.equal(mismatch.calls.length, 1);
  const wrongStyle = await run(['shop-goods', '--platform=ALL', '--style-code=TESTSTYLE9001'], {
    ...routes,
    'POST /api/goods/erpGoods/queryErpItemDetailInfo': () => ok({ erpStyleCode: '其他款式', itemSkuList: [{ itemCode: 'T9001A-F' }] }),
  });
  assert.deepEqual(wrongStyle.json.rows, []);
  assert.equal(wrongStyle.calls.length, 1);
  assert.deepEqual(byStyle.json.rows.map((r) => [r.platform, r.styleCode]), [
    ['TB', 'TESTSTYLE9001'], ['XHS', 'TESTSTYLE9001'],
  ], '款式编码相同的两行都留，不同款式编码和缺字段的行去掉');
  const combined = await run(['shop-goods', '--platform', 'ALL', '--style-code', 'TESTSTYLE9001',
    '--item-code', 'T9001A-F'], routes);
  assert.deepEqual(combined.json.rows.map((r) => r.productId), ['800000000001'], '组合编码条件必须同时满足');
  const none = await run(['shop-goods', '--platform', 'ALL', '--item-code', 'T9001A-F'], {
    'POST /api/goods/shopManage/queryShopItemSpuListForDaren': () => ok([xhs, other, missing]),
  });
  assert.deepEqual(none.json.rows, [], '平台只回相似 / 代表编码时明确返回空');
  const byTitle = await run(['shop-goods', '--platform', 'ALL', '--title', '测试'], routes);
  assert.equal(byTitle.json.rows.length, 4, '纯标题搜索不做编码过滤');
  const detail = await run(['shop-goods', '--platform', 'TB', '--shop', '30000009', '--product', '800000000001'], routes);
  assert.deepEqual([detail.json.platform, detail.json.shopId, detail.json.skus[0].itemCode, detail.json.skus[0].shopSkuId],
    ['TB', '30000009', 'T9001A-F', 'tb-sku-1']);
  for (const argv of [['--platform', 'ALL', '--shop', '30000009', '--product', '800000000001'],
    ['--platform', 'ALL', '--item-code', 'A B'], ['--platform', 'ALL']]) {
    const bad = await run(['shop-goods', ...argv], routes);
    assert.equal(bad.code, 2);
    assert.equal(bad.calls.length, 0);
  }
});

test('shop-goods 编码查询先翻完店铺列表再精确筛选，同一店铺同款的多个商品链接均保留', async () => {
  const itemCode = 'T9001A-F', styleCode = 'TESTSTYLE9001';
  const link = (id) => ({ ...SPU, shopStyleCode: String(id), shopId: SHOP, shopType: 'TouTiaoFXG',
    shopLink: 'https://shop.example/' + id, itemCode, styleCode });
  const first = [link(900001), ...Array.from({ length: 19 }, (_, i) => ({ ...link(910000 + i), itemCode: itemCode + '1' }))];
  const last = [link(900002), { ...link(900003), shopId: '30000002' }, { ...link(900004), styleCode: 'TESTSTYLE90011' }];
  const routes = {
    'POST /api/goods/erpGoods/queryErpItemDetailInfo': () => ok({ erpStyleCode: styleCode, itemSkuList: [{ itemCode }] }),
    'POST /api/goods/shopManage/queryShopItemSpuListForDaren': ({ pageNum }) => pageNum === 1
      ? ok(first, { hasNext: true, total: 23 }) : ok({ list: last }, { hasNext: false, total: 23 }),
  };
  const result = await run(['shop-goods', '--platform=ALL', '--style-code=' + styleCode, '--shop=' + SHOP, '--expect-uid=' + ME], routes);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.calls.slice(1).map(({ body }) => [body.pageNum, body.itemCodes, body.shopIds]),
    [[1, itemCode, [SHOP]], [2, itemCode, [SHOP]]]);
  assert.deepEqual(result.json.rows.map(r => [r.productId, r.link]), [
    ['900001', 'https://shop.example/900001'], ['900002', 'https://shop.example/900002'],
  ]);
  for (const info of [{ total: 21 }, {}]) {
    const byItem = await run(['shop-goods', '--platform=DY', '--item-code=' + itemCode], {
      'POST /api/goods/shopManage/queryShopItemSpuListForDaren': ({ pageNum }) =>
        ok(pageNum === 1 ? first : [link(900002)], info),
    });
    assert.equal(byItem.code, 0, byItem.err);
    assert.equal(byItem.calls.length, 2);
    assert.deepEqual(byItem.json.rows.map(r => r.productId), ['900001', '900002']);
  }
});

test('shop-goods 商品编码查询遇到残缺、重复或无法读取的分页时明确失败，不返回部分结果', async () => {
  const first = ok([{ ...SPU, itemCode: 'T9001A-F', shopId: SHOP, shopType: 'TouTiaoFXG' }], { hasNext: true, total: 2 });
  for (const second of [ok([]), first, ok({}), new Error('模拟第二页失败')]) {
    const result = await run(['shop-goods', '--platform=DY', '--item-code=T9001A-F'], {
      'POST /api/goods/shopManage/queryShopItemSpuListForDaren': ({ pageNum }) => pageNum === 1 ? first : second,
    });
    assert.equal(result.code, 1, result.err);
    assert.equal(result.calls.length, 2);
    assert.equal(result.json, null);
  }
});
