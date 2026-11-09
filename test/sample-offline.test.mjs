// 线下寄样单（自建达人 · 线下 + 仓库的货品）的离线测试：假的平台应答，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.mjs';
import { colourSpec } from '../src/commands/sample-create.mjs';

process.env.JST_READBACK_GAP_MS = '0';
process.env.JST_GOODS_GAP_MS = '0';
const ME = '900001';
const TOKEN = `x.${Buffer.from(JSON.stringify({ coId: 100001, uid: Number(ME), exp: 4102444800 })).toString('base64url')}.y`;
const SESSION = async () => ({ token: TOKEN, source: 'test', expiry: null });
const DIR = mkdtempSync(join(tmpdir(), 'jst-offline-'));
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

async function run(argv, routes) {
  const { impl, calls } = fakeFetch(routes);
  let out = '';
  let err = '';
  const code = await main(argv, {
    fetchImpl: impl, loadSession: SESSION,
    stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } },
  });
  let json = null;
  try { json = JSON.parse(out); } catch { /* 不是 JSON */ }
  return { code, out, err, json, calls };
}

const RECEIVER = { name: '测试收件人', phone: '13900002222', state: '某省', city: '某市', district: '某区', address: '某某路 200 号 某酒店' };
const SPEC = {
  daren: { platform: 'OFFLINE', name: '测试线下' },
  logistics: 'SF',
  receiver: RECEIVER,
  goods: [{ platform: 'ERP', sku: 'T200-BLK', qty: 1 }, { platform: 'ERP', sku: 'T200-WHT', qty: 2 }],
};
const ERP_SKU_ROWS = [
  { iid: 'T200', skuId: 'T200-BLK', enabled: 1 },
  { iid: 'T200', skuId: 'T200-BLK2', enabled: 1 }, // 模糊搜带回来的别的编码：不认
  { iid: 'T200', skuId: 'T200-WHT', enabled: 1 },
];
const ERP_DETAIL = [
  { colour: '黑色', spec: '均码', erpStyleCode: 'T200', itemCode: 'T200-BLK', name: '测试线下帽 黑色', originColourSpec: '黑色均码', pic: 'b.jpg', supplyPrice: 50 },
  { colour: '白色', spec: '', erpStyleCode: 'T200', itemCode: 'T200-WHT', name: '测试线下帽 白色', originColourSpec: '白色', pic: 'w.jpg', supplyPrice: 50 },
  { colour: '黑色', spec: '大码', erpStyleCode: 'T200', itemCode: 'T200-BLK2', name: '测试线下帽 黑色大码', originColourSpec: '黑色大码', pic: 'b2.jpg', supplyPrice: 55 },
];
const SELF_ROW = (extra = {}) => ({
  id: 'S1', platform: 'SELF', subPlatform: 'SELF_XX', platformUid: 'SU1', referrerId: 'SU1', referrerName: '测试线下', belongUsers: [], ...extra,
});
const SAVED = { id: 'A1', receiverName: '测试收件人', receiverPhone: '13900002222', receiverState: '某省', receiverCity: '某市', receiverDistrict: '某区', receiverAddress: '某某路 200 号 某酒店' };
const LOGISTICS = ok({ logisticsList: [{ lcId: 'SF', logisticsCompany: '菜鸟顺丰-优惠陆运' }] });
const QUOTA = ok({ addDate: '2026-11', addLimitNum: 800, addedNum: 3, remainNum: 797, overLimit: false });
const WRITES = ['addForSelfDaren', 'addForFindDaren', 'belongTo', 'saveAddress', 'saveV3'];
const wrote = (calls) => calls.filter((c) => WRITES.some((w) => c.key.endsWith(`/${w}`))).map((c) => c.key.split('/').at(-1));

/** 读的那几条路由：仓库里两个编码都在、有货；还没有这位线下达人。selfRows：自建达人列表（带 id 查也回整个列表：平台不认 id）。 */
function reads(over = {}, { selfRows = () => [] } = {}) {
  return {
    'POST /api/goods/erpGoods/queryErpSkuPageForDaren': () => ok(ERP_SKU_ROWS),
    'POST /api/goods/erpGoods/queryErpSpuPage': () => ok([{ styleCode: 'T200', itemName: '测试线下帽', pic: 's.jpg', supplyPrice: 50 }]),
    'POST /api/goods/erpGoods/queryErpItemDetailInfo': () => ok({ itemSkuList: ERP_DETAIL }),
    'POST /api/goods/erpGoods/queryErpItemStockInfo': () => ok([{ itemCode: 'T200-BLK', availableStock: 5 }, { itemCode: 'T200-WHT', availableStock: 0 }]),
    'GET /api/market/daren/config/queryCompanySampleConfig': () => ok({ costShopRequiredEnable: false }),
    'POST /api/market/daren/simpleDarenListIncludeDict': () => ok(selfRows()),
    'POST /api/market/daren/receive/address/addressDetailList': () => ok([]),
    'GET /api/market/daren/logistics/querySampleLogisticsScope': () => LOGISTICS,
    'POST /api/market/daren/sampleOrder/checkHasRepeatForCreate': () => ok([]),
    'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA,
    ...over,
  };
}

/** 寄样单列表：提交前是 old，提交后多出 created。 */
function orderList(created, { old = [{ orderNo: 'YP000', applyDaren: { darenId: 'D9' } }] } = {}) {
  let submitted = false;
  return {
    submit: () => { submitted = true; },
    route: () => ok(submitted && created ? [created, ...old] : old),
  };
}
const NEW_ORDER = (extra = {}) => ({
  orderNo: 'YP2611050000001', status: 'INIT', applyDaren: { darenId: 'S1' }, shopInfo: null,
  sampleOrderItemVo: { itemInfoVoList: [{ itemCode: 'T200-BLK', itemCount: 1 }, { itemCode: 'T200-WHT', itemCount: 2 }] }, ...extra,
});
const LOADED = () => ok({
  sampleOrderNo: 'YP2611050000001', sampleLogisticsVo: { lcId: 'SF', logisticsCompany: '菜鸟顺丰-优惠陆运' },
  goodsList: [{ productId: 'T200', skuList: [{ itemCode: 'T200-BLK', itemCount: 1 }, { itemCode: 'T200-WHT', itemCount: 2 }] }],
});

/** 提交那一段的路由：新建线下达人（建成后列表里就有她；应答里的 id 和列表里的不一样，和真的一样）、存地址、提交、读回。 */
function executeRoutes({ add, list = orderList(NEW_ORDER()), over = {} } = {}) {
  let created = false;
  return reads({
    'POST /api/market/daren/addForSelfDaren': (b) => {
      const answer = add ? add(b) : ok({ successCount: 1, failCount: 0, successList: [{ id: 'NEW1' }] });
      if (answer.data?.successList?.length) created = true;
      return answer;
    },
    'POST /api/market/daren/receive/address/saveAddress': () => ok('A9'),
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED(),
    ...over,
  }, { selfRows: () => (created ? [SELF_ROW()] : []) });
}

test('颜色;规格：照页面拼，两样都没有是「无颜色;无规格」', () => {
  assert.equal(colourSpec('黑色', '均码'), '黑色;均码');
  assert.equal(colourSpec('白色', ''), '白色');
  assert.equal(colourSpec(null, '均码'), '均码');
  assert.equal(colourSpec('', null), '无颜色;无规格');
});

test('线下的单子写错了不发请求，退出码 2', async () => {
  const bad = [
    { ...SPEC, receiver: undefined }, // 线下必须写收件人
    { ...SPEC, daren: { platform: 'OFFLINE', name: '测试线下', account: 'x' } },
    { ...SPEC, daren: { platform: 'OFFLINE', name: '一'.repeat(31) } },
    { ...SPEC, daren: { platform: 'OFFLINE' } },
    { ...SPEC, daren: { platform: 'OFFLINE', name: '测试线下', allowSameName: 'yes' } },
    { ...SPEC, goods: [{ platform: 'ERP', sku: 'T200-BLK', shop: '30000001' }] },
    { ...SPEC, goods: [{ platform: 'ERP', sku: 'T200-BLK' }, { platform: 'ERP', sku: 'T200-BLK', qty: 2 }] },
    { ...SPEC, goods: [{ platform: 'ERP', sku: 'T200 BLK' }] },
    { ...SPEC, goods: [{ platform: 'ERP', sku: 'T200-BLK' }, { platform: 'DY', shop: '30000001', product: '3600000000000000001', title: '测试', sku: 'X' }] },
  ];
  for (const spec of bad) {
    const r = await run(['sample-create', '--spec', specFile(spec)], reads());
    assert.equal(r.code, 2, JSON.stringify(spec));
    assert.equal(r.calls.length, 0);
  }
});

test('线下预览：全是读请求；仓库货品按编码找款、SKU 照页面的选择框；没有这位线下达人就说要新建', async () => {
  const noPhone = { ...SPEC, receiver: { ...RECEIVER, phone: null } };
  const r = await run(['sample-create', '--spec', specFile(noPhone)], reads());
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(r.json.outcome, 'PREVIEW');
  assert.deepEqual(wrote(r.calls), []);
  assert.deepEqual(r.json.willDo, ['新建线下达人「测试线下」（自建达人 · 线下；和页面一样仅导入，没有跟进人）', '新增收货地址', '提交寄样单']);
  assert.deepEqual([r.json.daren.platform, r.json.daren.subPlatform, r.json.daren.inLibrary], ['SELF', 'SELF_XX', false]);
  assert.equal(r.json.goods.length, 1, '同一款的 SKU 在一项里');
  const g = r.json.goods[0];
  assert.deepEqual([g.platform, g.productType, g.productId, g.title, g.shopId], ['ERP', 'ERP_SPU', 'T200', '测试线下帽', null]);
  assert.deepEqual(g.skus.map((k) => [k.itemCode, k.shopSkuId, k.price, k.properties, k.qty, k.availableStock]),
    [['T200-BLK', '黑色;均码', 50, '黑色均码', 1, 5], ['T200-WHT', '白色', 50, '白色', 2, 0]]);
  assert.equal(r.json.totalCount, 3);
  assert.ok(r.json.notes.some((x) => /可用库存是 0：T200-WHT/.test(x)));
  assert.equal(r.json.receiver.source, '新增到达人名下');
  assert.doesNotMatch(r.out, /13900002222|测试收件人|某某路 200 号/);

  const body = (path) => r.calls.find((c) => c.key.endsWith(path)).body;
  assert.deepEqual(body('/queryErpSkuPageForDaren'), { pageNum: 1, pageSize: 20, itemCodes: 'T200-BLK,T200-WHT', itemCodeVague: 1 });
  assert.deepEqual(body('/queryErpSpuPage'), { pageNum: 1, pageSize: 1, styleCodeVague: 1, styleCodes: 'T200' });
  assert.deepEqual(body('/queryErpItemDetailInfo'), { erpStyleCode: 'T200', supplierCoId: '100001', uid: ME });
  assert.deepEqual(body('/queryErpItemStockInfo'), { itemCodeList: ['T200-BLK', 'T200-WHT'], needAvailableStock: true });
  assert.deepEqual(body('/simpleDarenListIncludeDict'), { platform: 'SELF', queryType: 'PRIVATE_UNCLAIMED', pageNum: 1, pageSize: 100 });
  assert.ok(r.calls.some((c) => c.key.endsWith('/queryCompanySampleConfig')), '看成本店铺是不是必选');
  assert.ok(!r.calls.some((c) => c.key.endsWith('/checkHasRepeatForCreate')), '新达人没法查重');
  assert.ok(!r.calls.some((c) => c.key.endsWith('/addressDetailList')), '新达人没有已存地址');
});

test('--execute 新的线下达人：新建、按昵称读回（不用应答里的 id）、存地址、提交，请求体照页面，读回核对一致才算成功', async () => {
  const r = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], executeRoutes());
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS', r.out);
  assert.equal(r.json.orderNo, 'YP2611050000001');
  assert.deepEqual(wrote(r.calls), ['addForSelfDaren', 'saveAddress', 'saveV3']);
  assert.deepEqual(r.json.done, ['新建线下达人', '新增收货地址', '提交寄样单']);

  assert.deepEqual(r.calls.find((c) => c.key.endsWith('/addForSelfDaren')).body, {
    addScene: 'manual', darenInfos: [{ platform: 'SELF', subPlatform: 'SELF_XX', nickName: '测试线下' }], exportType: 'normal', checkNameExists: true,
  });
  const lists = r.calls.filter((c) => c.key.endsWith('/simpleDarenListIncludeDict')).map((c) => c.body);
  const selfList = { platform: 'SELF', queryType: 'PRIVATE_UNCLAIMED', pageNum: 1, pageSize: 100 };
  assert.deepEqual(lists, [selfList, selfList], '预览找一次，新建后按昵称再找一次；不按 id 查');
  assert.deepEqual(r.calls.find((c) => c.key.endsWith('/saveAddress')).body, {
    platform: 'SELF', platformUid: 'SU1', darenId: 'S1', country: 'CN', receiverName: '测试收件人', receiverPhone: '13900002222',
    receiverState: '某省', receiverCity: '某市', receiverDistrict: '某区', receiverAddress: '某某路 200 号 某酒店',
  });
  assert.deepEqual(r.calls.find((c) => c.key.endsWith('/saveV3')).body, {
    orders: [{
      darenList: [{
        darenId: 'S1', platform: 'SELF', subPlatform: 'SELF_XX', platformUid: 'SU1', referrerId: 'SU1', addressId: 'A9',
        receiverState: '某省', receiverCity: '某市', receiverDistrict: '某区',
        receiverName: '测试收件人', receiverPhone: '13900002222', receiverAddress: '某某路 200 号 某酒店', country: 'CN',
        sampleLogisticsVo: { lcId: 'SF', logisticsCompany: '菜鸟顺丰-优惠陆运' }, belongUid: ME,
      }],
      goodsList: [{
        productPic: 's.jpg', productType: 'ERP_SPU', productId: 'T200', productName: '测试线下帽',
        skuList: [
          { itemCode: 'T200-BLK', shopSkuId: '黑色;均码', itemName: '测试线下帽 黑色', pic: 'b.jpg', price: 50, properties: '黑色均码', styleCode: 'T200', itemCount: 1 },
          { itemCode: 'T200-WHT', shopSkuId: '白色', itemName: '测试线下帽 白色', pic: 'w.jpg', price: 50, properties: '白色', styleCode: 'T200', itemCount: 2 },
        ],
      }],
    }],
  });
  assert.ok(!r.calls.some((c) => /\/(addForFindDaren|belongTo)$/.test(c.key)), '线下达人不加入平台达人库、不认领');
  assert.doesNotMatch(r.out, /13900002222/);
});

test('平台上有同名达人（NAMES_EXIST）：没写 allowSameName 就停；写了照页面「继续新增」再发一次。不输出同名的是谁', async () => {
  const names = (b) => (b.checkNameExists
    ? ok({ resultCode: 'NAMES_EXIST', repeatCount: 2, repeatList: [{ nickName: '别人家的达人' }] })
    : ok({ successCount: 1, failCount: 0, successList: [{ id: 'S1' }] }));
  const stop = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], executeRoutes({ add: names }));
  assert.equal(stop.code, 1);
  assert.equal(stop.json.outcome, 'FAILED');
  assert.match(stop.json.note, /已有 2 位叫「测试线下」.*allowSameName/);
  assert.deepEqual(wrote(stop.calls), ['addForSelfDaren']);
  assert.doesNotMatch(stop.out, /别人家的达人/);

  const spec = { ...SPEC, daren: { ...SPEC.daren, allowSameName: true } };
  const go = await run(['sample-create', '--spec', specFile(spec), '--execute'], executeRoutes({ add: names }));
  assert.equal(go.json.outcome, 'VERIFIED_SUCCESS', go.out);
  assert.deepEqual(go.calls.filter((c) => c.key.endsWith('/addForSelfDaren')).map((c) => c.body.checkNameExists), [true, false]);
  assert.deepEqual(go.json.done, ['新建线下达人', '新建线下达人（同名也建）', '新增收货地址', '提交寄样单']);
  assert.doesNotMatch(go.out, /别人家的达人/);
});

test('自建达人里重名（hasSelfDarenRepeat）、平台说没建成、读回找不到新达人或有两位：FAILED，后面的都不发', async () => {
  const repeat = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], executeRoutes({ add: () => ok({ hasSelfDarenRepeat: true }) }));
  assert.equal(repeat.json.outcome, 'FAILED');
  assert.match(repeat.json.note, /达人昵称已重复.*platformNo/);
  assert.deepEqual(wrote(repeat.calls), ['addForSelfDaren']);

  const withNo = { ...SPEC, daren: { ...SPEC.daren, platformNo: 'P1' } };
  const repeat2 = await run(['sample-create', '--spec', specFile(withNo), '--execute'], executeRoutes({ add: () => ok({ hasSelfDarenRepeat: true }) }));
  assert.match(repeat2.json.note, /昵称\+平台号已重复/);
  assert.deepEqual(repeat2.calls.find((c) => c.key.endsWith('/addForSelfDaren')).body.darenInfos, [{ platform: 'SELF', subPlatform: 'SELF_XX', nickName: '测试线下', platformNo: 'P1' }]);

  const refused = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], executeRoutes({
    add: () => ok({ successCount: 0, failCount: 1, failList: [{ errorMsg: '昵称不合规' }], successList: [] }),
  }));
  assert.equal(refused.json.outcome, 'FAILED');
  assert.match(refused.json.note, /被拒：昵称不合规/);
  assert.deepEqual(wrote(refused.calls), ['addForSelfDaren']);

  const lost = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/addForSelfDaren': () => ok({ successCount: 1, failCount: 0, successList: [{ id: 'NEW1' }] }),
  }));
  assert.equal(lost.json.outcome, 'FAILED');
  assert.match(lost.json.note, /「测试线下」建了，按昵称读回没找到.*不要再新建/);
  assert.deepEqual(wrote(lost.calls), ['addForSelfDaren']);
  const addAt = lost.calls.findIndex((c) => c.key.endsWith('/addForSelfDaren'));
  assert.equal(lost.calls.slice(addAt).filter((c) => c.key.endsWith('/simpleDarenListIncludeDict')).length, 3, '读回试三次（读请求）');

  let made = false;
  const twice = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/addForSelfDaren': () => { made = true; return ok({ successCount: 1, failCount: 0, successList: [{ id: 'NEW1' }] }); },
  }, { selfRows: () => (made ? [SELF_ROW(), SELF_ROW({ id: 'S2' })] : []) }));
  assert.equal(twice.json.outcome, 'FAILED');
  assert.match(twice.json.note, /建了，读回时线下达人里有 2 位叫「测试线下」.*单子没有建/);
  assert.deepEqual(wrote(twice.calls), ['addForSelfDaren']);

  const noId = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], executeRoutes({ add: () => ok({ successCount: 1, failCount: 0 }) }));
  assert.equal(noId.json.outcome, 'FAILED');
  assert.match(noId.json.note, /没有新达人的 id.*不要直接重发/);
});

test('已有这位线下达人：直接用她（已存的同一个地址也直接用），查重带 ERP_SPU；同名两位、归别人跟进的拦下；别的平台的同名不算', async () => {
  const mine = () => [SELF_ROW({ belongUsers: [{ belongUid: ME, belongUserName: '我' }] })];
  const list = orderList(NEW_ORDER());
  const r = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/market/daren/receive/address/addressDetailList': () => ok([SAVED]),
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED(),
  }, { selfRows: mine }));
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS', r.out);
  assert.deepEqual(wrote(r.calls), ['saveV3']);
  assert.deepEqual(r.calls.find((c) => c.key.endsWith('/checkHasRepeatForCreate')).body, {
    batchList: [{ darenIdList: ['S1'], productList: [{ productId: 'T200', productType: 'ERP_SPU' }] }],
  });
  const d = r.calls.find((c) => c.key.endsWith('/saveV3')).body.orders[0].darenList[0];
  assert.deepEqual([d.darenId, d.addressId, d.platformUid, d.referrerId, 'shopId' in d], ['S1', 'A1', 'SU1', 'SU1', false]);

  // 行里只有 referrerId（没有 platformUid）：两项都用它，和页面的 platformUid || referrerId 一样
  const onlyRef = () => [SELF_ROW({ platformUid: undefined, referrerId: 'R7', referrerName: undefined, nickName: '测试线下' })];
  const p = await run(['sample-create', '--spec', specFile(SPEC)], reads({}, { selfRows: onlyRef }));
  assert.equal(p.json.outcome, 'PREVIEW');
  assert.deepEqual([p.json.daren.darenId, p.json.daren.referrerId], ['S1', 'R7']);
  assert.ok(p.json.notes.some((x) => /没有跟进人/.test(x)));

  const two = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({}, { selfRows: () => [SELF_ROW(), SELF_ROW({ id: 'S2', platformNo: 'P2' })] }));
  assert.equal(two.json.outcome, 'FAILED');
  assert.ok(two.json.blocked.some((x) => /2 位叫「测试线下」.*platformNo/.test(x)));
  assert.deepEqual(wrote(two.calls), []);
  const byNo = await run(['sample-create', '--spec', specFile({ ...SPEC, daren: { ...SPEC.daren, platformNo: 'P2' } })], reads({}, { selfRows: () => [SELF_ROW(), SELF_ROW({ id: 'S2', platformNo: 'P2' })] }));
  assert.equal(byNo.json.daren.darenId, 'S2');

  const others = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({}, { selfRows: () => [SELF_ROW({ belongUsers: [{ belongUid: '900002', belongUserName: '同事' }] })] }));
  assert.equal(others.json.outcome, 'FAILED');
  assert.ok(others.json.blocked.some((x) => /归 同事 跟进/.test(x)));
  assert.deepEqual(wrote(others.calls), []);

  const otherPlatform = await run(['sample-create', '--spec', specFile(SPEC)], reads({}, { selfRows: () => [SELF_ROW({ subPlatform: 'SELF_DY' })] }));
  assert.equal(otherPlatform.json.daren.inLibrary, false, '平台不是线下的同名自建达人不用');
});

test('新建的线下达人那一行没有 uid：单子里不带 platformUid / referrerId（和页面一样）；读回的那一行昵称不一样就不是她', async () => {
  let created = false;
  const list = orderList(NEW_ORDER());
  const bare = (extra = {}) => ({ id: 'S1', platform: 'SELF', subPlatform: 'SELF_XX', referrerName: '测试线下', belongUsers: [], ...extra });
  const routes = (row) => reads({
    'POST /api/market/daren/addForSelfDaren': () => { created = true; return ok({ successCount: 1, failCount: 0, successList: [{ id: 'NEW1' }] }); },
    'POST /api/market/daren/receive/address/saveAddress': () => ok('A9'),
    'POST /api/market/daren/sampleOrder/list': list.route,
    'POST /api/market/daren/sampleOrder/saveV3': () => { list.submit(); return ok({ successCount: 1, failCount: 0 }); },
    'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => LOADED(),
  }, { selfRows: () => (created ? [row] : []) });
  const r = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], routes(bare()));
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS', r.out);
  const d = r.calls.find((c) => c.key.endsWith('/saveV3')).body.orders[0].darenList[0];
  assert.deepEqual(['platformUid' in d, 'referrerId' in d, d.subPlatform], [false, false, 'SELF_XX']);
  const addr = r.calls.find((c) => c.key.endsWith('/saveAddress')).body;
  assert.deepEqual([addr.platform, 'platformUid' in addr], ['SELF', false]);

  created = false;
  const wrong = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], routes(bare({ referrerName: '别的名字' })));
  assert.equal(wrong.json.outcome, 'FAILED');
  assert.match(wrong.json.note, /按昵称读回没找到/);
  assert.deepEqual(wrote(wrong.calls), ['addForSelfDaren']);
});

test('仓库里没有、停用了的编码，公司要求选成本店铺：都拦下，什么都不写', async () => {
  const missing = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'POST /api/goods/erpGoods/queryErpSkuPageForDaren': () => ok([ERP_SKU_ROWS[1], { ...ERP_SKU_ROWS[2], enabled: 0 }]),
  }));
  assert.equal(missing.json.outcome, 'FAILED');
  assert.ok(missing.json.blocked.some((x) => /没有这些商品编码：T200-BLK/.test(x)));
  assert.ok(missing.json.blocked.some((x) => /停用了：T200-WHT/.test(x)));
  assert.deepEqual(wrote(missing.calls), []);

  const costShop = await run(['sample-create', '--spec', specFile(SPEC), '--execute'], reads({
    'GET /api/market/daren/config/queryCompanySampleConfig': () => ok({ costShopRequiredEnable: true }),
  }));
  assert.equal(costShop.json.outcome, 'FAILED');
  assert.ok(costShop.json.blocked.some((x) => /归属成本店铺/.test(x)));
  assert.deepEqual(wrote(costShop.calls), []);
});

test('店铺商品也能寄给线下达人：单子挂那个店铺，商品是 SHOP_SPU', async () => {
  const SHOP = '30000001';
  const PRODUCT = '3600000000000000001';
  const spec = { ...SPEC, goods: [{ platform: 'DY', shop: SHOP, product: PRODUCT, title: '测试贝雷帽', sku: 'T100-BLK', qty: 1 }] };
  const order = NEW_ORDER({ shopInfo: { shopId: SHOP }, sampleOrderItemVo: { itemInfoVoList: [{ itemCode: 'T100-BLK', itemCount: 1 }] } });
  const r = await run(['sample-create', '--spec', specFile(spec), '--execute'], executeRoutes({
    list: orderList(order),
    over: {
      'POST /api/goods/shopManage/queryShopItemSpuListForDaren': () => ok([{ shopStyleCode: PRODUCT, itemName: '测试贝雷帽', image: 'p.jpg', shopLink: 'https://shop.example/p', shopName: '测试抖店' }]),
      'POST /api/goods/shopItemDetail/queryShopItemSkuDetailInfo': () => ok({ itemSkuList: [{ itemCode: 'T100-BLK', shopSkuId: '1700000000000000001', itemName: '测试贝雷帽 黑色', pic: 'b.jpg', salePrice: 199, originColourSpec: '均码黑色' }] }),
      'GET /api/market/daren/sampleOrder/loadBySampleOrderNo': () => ok({ sampleLogisticsVo: { lcId: 'SF' }, goodsList: [{ skuList: [{ itemCode: 'T100-BLK', itemCount: 1 }] }] }),
    },
  }));
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS', r.out);
  const o = r.calls.find((c) => c.key.endsWith('/saveV3')).body.orders[0];
  assert.deepEqual([o.darenList[0].platform, o.darenList[0].subPlatform, o.darenList[0].shopId], ['SELF', 'SELF_XX', SHOP]);
  assert.deepEqual([o.goodsList[0].productType, o.goodsList[0].shopId], ['SHOP_SPU', SHOP]);
  assert.ok(!r.calls.some((c) => c.key.includes('/erpGoods/') || c.key.endsWith('/queryCompanySampleConfig')), '店铺商品不读仓库');
});
