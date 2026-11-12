// 改寄样单的离线测试：假的平台应答，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.mjs';

process.env.JST_READBACK_GAP_MS = '0';
process.env.JST_GOODS_GAP_MS = '0';
const TOKEN = `x.${Buffer.from(JSON.stringify({ coId: 100001, uid: 900001, exp: 4102444800 })).toString('base64url')}.y`;
const SESSION = async () => ({ token: TOKEN, source: 'test', expiry: null });
const ok = (data, extra = {}) => ({ success: true, code: '0000', message: null, data, ...extra });
const NO = 'YP2611120000001';
const SHOP = '20000001';
const SAVE = 'POST /api/market/daren/sampleOrder/saveV3';
const LOAD = 'GET /api/market/daren/sampleOrder/loadBySampleOrderNo';

const ORDER = () => ({
  sampleOrderNo: NO, shopId: SHOP, shopName: '测试小红书店', belongUid: '900001', comments: null, annexList: [],
  sampleLogisticsVo: { lcId: 'ZTO', logisticsCompany: '中通速递' },
  darenList: [{
    darenId: 'D1', platform: 'XHS', subPlatform: null, platformUid: 'u1', addressSource: 'DAREN', addressId: 'A1',
    receiverState: '测试省', receiverCity: '测试市', receiverDistrict: '测试区', receiverStreet: null,
    receiverName: '测试收件人', receiverPhone: '13800000000', receiverAddress: '测试路 1 号', country: 'CN',
    darenSimpleInfo: { nickName: '测试达人' },
  }],
  goodsList: [
    { productType: 'SHOP_SPU', productPlatform: 'XHS', productId: 'aaaaaaaaaaaaaaaaaaaaaaa1', shopId: SHOP, shopName: '测试小红书店', productName: '帽子一', promoteId: 9,
      skuList: [{ itemCode: 'T001A-M', shopSkuId: 's1', itemName: '帽子一', price: 100, properties: '黑色 M', styleCode: 'aaaaaaaaaaaaaaaaaaaaaaa1', itemCount: 1, isNoNeedReturn: null }] },
    { productType: 'SHOP_SPU', productPlatform: 'XHS', productId: 'aaaaaaaaaaaaaaaaaaaaaaa2', shopId: SHOP, shopName: '测试小红书店', productName: '帽子二',
      skuList: [{ itemCode: 'T002A-M', shopSkuId: 's2', itemName: '帽子二', price: 120, properties: '白色 M', styleCode: 'aaaaaaaaaaaaaaaaaaaaaaa2', itemCount: 1 }] },
  ],
});

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ key, body });
    const handler = routes[key];
    if (!handler) return new Response(JSON.stringify({ success: false, code: '404', message: `no route ${key}` }));
    return new Response(JSON.stringify(handler(body, calls)));
  };
  return { impl, calls };
}

function routes({ status = 'INIT', order = ORDER(), after = null } = {}) {
  let loads = 0;
  return {
    'POST /api/market/daren/sampleOrder/list': () => ok([{ orderNo: NO, status, applyDaren: { nickName: '测试达人' } }]),
    [LOAD]: () => ok(loads++ === 0 || !after ? order : after),
    'GET /api/market/daren/logistics/querySampleLogisticsScope': () => ok({ logisticsList: [{ lcId: 'ZTO', logisticsCompany: '中通速递' }, { lcId: 'SF.TEST', logisticsCompany: '顺丰测试' }] }),
    'POST /api/goods/shopManage/queryShopItemSpuListForDaren': () => ok([{ shopStyleCode: 'aaaaaaaaaaaaaaaaaaaaaaa3', itemName: '帽子三', shopName: '测试小红书店', image: 'p3' }]),
    'POST /api/goods/shopItemDetail/queryShopItemSkuDetailInfo': () => ok({ itemSkuList: [{ itemCode: 'T003A-M', shopSkuId: 's3', itemName: '帽子三', salePrice: 150, originColourSpec: '卡其 M' }] }),
    'POST /api/market/daren/sampleOrder/checkHasRepeatForCreate': () => ok([]),
    [SAVE]: () => ok({ successCount: 1, failCount: 0 }),
  };
}

async function run(spec, r, extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'jst-edit-'));
  const f = join(dir, 'spec.json');
  writeFileSync(f, JSON.stringify(spec));
  const { impl, calls } = fakeFetch(r);
  let out = '';
  let err = '';
  const code = await main(['sample-edit', '--spec', f, ...extra], {
    fetchImpl: impl, loadSession: SESSION, stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } },
  });
  let json = null;
  try { json = JSON.parse(out); } catch { /* 不是 JSON */ }
  return { code, out, err, json, calls, saves: calls.filter((c) => c.key === SAVE) };
}

const ADD3 = { platform: 'XHS', shop: SHOP, product: 'aaaaaaaaaaaaaaaaaaaaaaa3', title: '帽子三', sku: 'T003A-M' };

test('预览：换一款、换快递，列出改前改后，什么都不写，也不打印电话', async () => {
  const r = await run({ orderNo: NO, remove: ['T002A-M'], add: [ADD3], logistics: 'SF.TEST' }, routes());
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'PREVIEW');
  assert.deepEqual(r.json.goodsAfter.map((l) => l.itemCode), ['T001A-M', 'T003A-M']);
  assert.equal(r.json.logistics.after, '顺丰测试');
  assert.equal(r.saves.length, 0);
  assert.ok(!r.out.includes('13800000000'));
});

test('执行：整单回填（单号、原收件人、新清单、新快递），读回对上才算成功', async () => {
  const after = ORDER();
  after.sampleLogisticsVo = { lcId: 'SF.TEST', logisticsCompany: '顺丰测试' };
  after.goodsList = [after.goodsList[0], { productType: 'SHOP_SPU', productId: 'aaaaaaaaaaaaaaaaaaaaaaa3', skuList: [{ itemCode: 'T003A-M', itemCount: 1 }] }];
  const r = await run({ orderNo: NO, remove: ['T002A-M'], add: [ADD3], logistics: 'SF.TEST' }, routes({ after }), ['--execute']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS');
  assert.equal(r.saves.length, 1);
  const o = r.saves[0].body.orders[0];
  assert.equal(o.sampleOrderNo, NO);
  assert.equal(o.darenList[0].receiverPhone, '13800000000');
  assert.equal(o.darenList[0].addressId, 'A1');
  assert.equal(o.darenList[0].sampleLogisticsVo.lcId, 'SF.TEST');
  assert.deepEqual(o.goodsList.flatMap((g) => g.skuList.map((k) => k.itemCode)), ['T001A-M', 'T003A-M']);
  assert.equal(o.goodsList[0].promoteId, undefined, '读出来的多余字段不回传');
  assert.ok(!r.out.includes('13800000000'));
});

test('读回对不上：不报成功，也不重发', async () => {
  const r = await run({ orderNo: NO, logistics: 'SF.TEST' }, routes(), ['--execute']);
  assert.equal(r.json.outcome, 'ACCEPTED_UNVERIFIED');
  assert.equal(r.saves.length, 1);
  assert.notEqual(r.code, 0);
});

test('审核过的单不改', async () => {
  const r = await run({ orderNo: NO, logistics: 'SF.TEST' }, routes({ status: 'WAITING_SEND' }), ['--execute']);
  assert.equal(r.code, 2);
  assert.equal(r.saves.length, 0);
});

test('删不存在的编码、删光、加重复的：拦下，什么都不发', async () => {
  let r = await run({ orderNo: NO, remove: ['NOPE'] }, routes(), ['--execute']);
  assert.equal(r.json.outcome, 'FAILED');
  assert.equal(r.saves.length, 0);
  r = await run({ orderNo: NO, remove: ['T001A-M', 'T002A-M'] }, routes(), ['--execute']);
  assert.equal(r.json.outcome, 'FAILED');
  assert.equal(r.saves.length, 0);
  const order = ORDER();
  order.goodsList.push({ productType: 'SHOP_SPU', productId: 'aaaaaaaaaaaaaaaaaaaaaaa3', skuList: [{ itemCode: 'T003A-M', itemCount: 1 }] });
  r = await run({ orderNo: NO, add: [ADD3] }, routes({ order }), ['--execute']);
  assert.equal(r.json.outcome, 'FAILED');
  assert.equal(r.saves.length, 0);
});

test('平台给的电话是打码的：不改（回填会把电话改坏）', async () => {
  const order = ORDER();
  order.darenList[0].receiverPhone = '138****0000';
  const r = await run({ orderNo: NO, logistics: 'SF.TEST' }, routes({ order }), ['--execute']);
  assert.equal(r.json.outcome, 'FAILED');
  assert.equal(r.saves.length, 0);
});

test('什么都没写：参数错误', async () => {
  const r = await run({ orderNo: NO }, routes());
  assert.equal(r.code, 2);
});
