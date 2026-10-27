// 离线测试：假的平台应答，不连浏览器、不发真实请求。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { band } from '../src/daren.mjs';
import { parseYuan } from '../src/args.mjs';

const SESSION = async () => ({ token: 't', source: 'test', expiry: Date.now() + 86400000 });

/** routes: { 'POST /api/...': (body, url) => 应答对象 }；记录每次请求。 */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ key, body, headers: init.headers, query: Object.fromEntries(u.searchParams) });
    const handler = routes[key];
    if (!handler) return new Response(JSON.stringify({ success: false, code: '404', message: `no route ${key}` }));
    return new Response(JSON.stringify(handler(body, u, calls)));
  };
  return { impl, calls };
}

async function run(argv, routes) {
  const { impl, calls } = fakeFetch(routes);
  let out = '';
  let err = '';
  const code = await main(argv, {
    fetchImpl: impl,
    loadSession: SESSION,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
  });
  let json = null;
  try { json = JSON.parse(out); } catch { /* 不是 JSON */ }
  return { code, out, err, json, calls };
}

const ok = (data, extra = {}) => ({ success: true, code: '0000', message: null, data, ...extra });
const ROW = {
  id: 'X1', platform: 'DY', platformNo: '10000000001', referrerId: '1000000000000001', referrerName: '测试达人',
  fansNum: '446000', userLevel: '3', gmvMin30d: 250000, gmvMax30d: 500000, province: '某省', city: '某市', importFlag: 0,
  category: '钟表配饰', salePrefer: '[{"classname":"发箍","ratio":"91.67%"},{"classname":"帽子","ratio":"5%"}]',
  averagePrice: 262.9927, bestSellPart: '直播', gmvLiveMin30d: 250000, gmvLiveMax30d: 500000, gmvVideoMin30d: -1, gmvVideoMax30d: -1,
  fansPortraits: [{ type: 'SEX', value: '女性', rate: '96.00%' }, { type: 'AGE', value: '50岁以上', rate: '42.47%' }, { type: 'PRICE', value: '客单价50-100元', rate: '28.39%' }],
  mobile: '13800000000', wxNo: 'wx_secret',
};
const QUOTA = ok({ addDate: '2026-10', addLimitNum: 800, addedNum: 0, remainNum: 800, overLimit: false, coVersion: '企业版' });

test('销售额区间换算：无数据、开口区间、普通区间、缺字段', () => {
  assert.deepEqual(band(-1, -1), { available: false, label: '无数据' });
  assert.deepEqual(band(10000000, 0), { available: true, min: 10000000, max: null, label: '1000万以上' });
  assert.deepEqual(band(250000, 500000), { available: true, min: 250000, max: 500000, label: '25万~50万' });
  assert.equal(band(0, 100).label, '0元~100元');
  assert.equal(band(null, null), null);
});

test('金额参数：25w、25万、250000 都是 25 万', () => {
  assert.equal(parseYuan('25w'), 250000);
  assert.equal(parseYuan('25万'), 250000);
  assert.equal(parseYuan('250000'), 250000);
  assert.throws(() => parseYuan('abc', '--sales-min'));
});

test('请求头带令牌和两个固定头，不带签名', async () => {
  const r = await run(['quota'], { 'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA });
  assert.equal(r.code, 0);
  assert.equal(r.json.remaining, 800);
  assert.deepEqual(
    { a: r.calls[0].headers.Authorization, s: r.calls[0].headers.Source, c: r.calls[0].headers.appCode },
    { a: 't', s: 'SUPPLIER', c: 'sc.scm121.com' },
  );
});

test('code 1006 判登录失效，退出码 77', async () => {
  const r = await run(['quota'], {
    'GET /api/market/daren/common/monthlyAddQuota': () => ({ success: false, code: '1006', message: '登录状态已失效，请重新登录。' }),
  });
  assert.equal(r.code, 77);
  assert.match(r.err, /NOT_LOGGED_IN/);
});

test('"请求太频繁"判限流，退出码 76', async () => {
  const r = await run(['quota'], {
    'GET /api/market/daren/common/monthlyAddQuota': () => ({ success: false, code: '5000', message: '[10001]请求太频繁啦，请稍后再试' }),
  });
  assert.equal(r.code, 76);
  assert.match(r.err, /RISK/);
});

test('平台拒绝时退出码 1，带平台原话', async () => {
  const r = await run(['quota'], {
    'GET /api/market/daren/common/monthlyAddQuota': () => ({ success: false, code: '5000', message: '系统繁忙' }),
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /系统繁忙/);
});

test('find 把筛选条件换成平台的字段，输出里没有手机号和微信号', async () => {
  const r = await run(['find', '--platform', 'dy', '--sales-min', '25w', '--sales-max', '100万', '--not-added', '--query', ' 测试 ', '--category', '服饰内衣, 钟表配饰', '--price-min', '80'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW], { total: 1, hasNext: false }),
  });
  assert.equal(r.code, 0);
  const body = r.calls[0].body;
  assert.equal(body.platform, 'DY');
  assert.equal(body.gmvMin30d, 250000);
  assert.equal(body.gmvMax30d, 1000000);
  assert.equal(body.unImportFlag, 1);
  assert.equal(body.fuzzyQuery, '测试');
  assert.deepEqual(body.categorys, ['服饰内衣', '钟表配饰']);
  assert.deepEqual(r.json.rows[0].recentGoods, [{ name: '发箍', ratio: '91.67%' }, { name: '帽子', ratio: '5%' }]);
  assert.deepEqual(body.averagePriceList, [{ averagePriceMin: 80, averagePriceMax: undefined }].map((o) => JSON.parse(JSON.stringify(o))));
  assert.equal(r.json.rows[0].avgPrice, 262.99);
  assert.equal(r.json.rows[0].mainChannel, '直播');
  assert.equal(r.json.rows[0].channelBySales, '直播');
  assert.equal(r.json.rows[0].sales30dLive.label, '25万~50万');
  assert.equal(r.json.rows[0].sales30dVideo.available, false);
  assert.deepEqual(r.json.rows[0].fans, { sex: '女性 96.00%', age: '50岁以上 42.47%', price: '客单价50-100元 28.39%' });
  assert.equal(r.json.rows[0].sales30d.label, '25万~50万');
  assert.equal(r.json.rows[0].added, false);
  assert.doesNotMatch(r.out, /13800000000|wx_secret/);
});

test('参数错误不发请求，退出码 2', async () => {
  for (const argv of [['find'], ['find', '--platform', 'TB'], ['find', '--platform', 'DY', '--bogus', '1'], ['add', '--platform', 'DY']]) {
    const r = await run(argv, {});
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(r.calls.length, 0, argv.join(' '));
  }
});

test('lookup 只认号码完全相同的那一行', async () => {
  const r = await run(['lookup', '--platform', 'DY', '--no', '10000000001'], {
    'POST /api/market/daren/findDarenList': () => ok([{ ...ROW, platformNo: '100000000010' }, ROW]),
  });
  assert.equal(r.json.found, true);
  assert.equal(r.json.daren.platformNo, '10000000001');
  const none = await run(['lookup', '--platform', 'DY', '--no', '1'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
  });
  assert.equal(none.json.found, false);
});

test('add 不加 --execute 只预览，不发写请求', async () => {
  const r = await run(['add', '--platform', 'DY', '--no', '10000000001'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
    'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA,
  });
  assert.equal(r.code, 0);
  assert.equal(r.json.outcome, 'PREVIEW');
  assert.ok(!r.calls.some((c) => c.key.endsWith('/addForFindDaren')));
  assert.deepEqual(r.json.request.body.darenList, [{ platformUid: '1000000000000001', nickName: '测试达人', platform: 'DY' }]);
});

test('add --execute 只发一次，读回确认已加入', async () => {
  let added = false;
  const r = await run(['add', '--platform', 'DY', '--no', '10000000001', '--execute'], {
    'POST /api/market/daren/findDarenList': () => ok([{ ...ROW, importFlag: added ? 1 : 0 }]),
    'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA,
    'POST /api/market/daren/addForFindDaren': () => { added = true; return ok(null); },
  });
  assert.equal(r.code, 0);
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS');
  assert.equal(r.calls.filter((c) => c.key.endsWith('/addForFindDaren')).length, 1);
  assert.equal(r.calls.at(-1).key, 'POST /api/market/daren/findDarenList');
});

test('add 读回没显示已加入：ACCEPTED_UNVERIFIED，退出码 1', async () => {
  const r = await run(['add', '--platform', 'DY', '--no', '10000000001', '--execute'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
    'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA,
    'POST /api/market/daren/addForFindDaren': () => ok(null),
  });
  assert.equal(r.code, 1);
  assert.equal(r.json.outcome, 'ACCEPTED_UNVERIFIED');
});

test('add：已经加入的、额度用完的，都不发写请求', async () => {
  const already = await run(['add', '--platform', 'DY', '--no', '10000000001', '--execute'], {
    'POST /api/market/daren/findDarenList': () => ok([{ ...ROW, importFlag: 1 }]),
  });
  assert.equal(already.json.outcome, 'ALREADY_ADDED');
  assert.equal(already.code, 0);
  const noQuota = await run(['add', '--platform', 'DY', '--no', '10000000001', '--execute'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
    'GET /api/market/daren/common/monthlyAddQuota': () => ok({ remainNum: 0, addLimitNum: 800, addedNum: 800 }),
  });
  assert.equal(noQuota.code, 1);
  for (const r of [already, noQuota]) assert.ok(!r.calls.some((c) => c.key.endsWith('/addForFindDaren')));
});

test('add 写请求没拿到应答：INDETERMINATE，不重发', async () => {
  const { impl, calls } = fakeFetch({
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
    'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA,
  });
  const failing = async (url, init) => {
    if (String(url).endsWith('/addForFindDaren')) { calls.push({ key: 'POST add' }); throw new Error('socket hang up'); }
    return impl(url, init);
  };
  let err = '';
  const code = await main(['add', '--platform', 'DY', '--no', '10000000001', '--execute'], {
    fetchImpl: failing, loadSession: SESSION, stdout: { write() {} }, stderr: { write: (s) => { err += s; } },
  });
  assert.equal(code, 1);
  assert.match(err, /INDETERMINATE/);
  assert.equal(calls.filter((c) => c.key === 'POST add').length, 1);
});

test('samples 默认不输出收件信息，--raw 才给原样数据', async () => {
  const SAMPLE = {
    orderNo: 'YP1', status: 'SENT', platform: 'DY', orderType: 'SALES_APPLY',
    applyDaren: { darenId: 'D1', platform: 'DY', platformNo: 'test_daren_02', nickName: '某达人' },
    darenReceiveAddressVo: { receiverName: '张三', receiverMobile: '13900000000', address: '某路 1 号' },
    sampleOrderItemVo: { totalCount: 1, itemInfoVoList: [{ itemCode: 'A1-F', itemName: '帽子', itemSkuStr: '黑色', itemCount: 1, sentCount: 1 }] },
    erpOrderVoList: [{ orderNo: 'E1', logisticsName: '顺丰', logisticsNo: 'SF1', sendTime: '2026-10-23 21:35:22' }],
  };
  const route = { 'POST /api/market/daren/sampleOrder/list': () => ok([SAMPLE], { total: 1 }) };
  const r = await run(['samples', '--status', 'sent'], route);
  assert.deepEqual(r.calls[0].body.statusList, ['SENT']);
  assert.equal(r.json.rows[0].erpOrders[0].logisticsNo, 'SF1');
  assert.equal(r.json.rows[0].items[0].itemCode, 'A1-F');
  assert.doesNotMatch(r.out, /张三|13900000000|某路/);
  const raw = await run(['samples', '--raw'], route);
  assert.equal(raw.json.sensitive, true);
  assert.match(raw.out, /13900000000/);
  assert.equal((await run(['samples', '--status', 'LOST'], route)).code, 2);
});

test('find --pages：每页 20 条，中途被限流就停下并交出已读到的', async () => {
  process.env.JST_FIND_GAP_MS = '0';
  let n = 0;
  const r = await run(['find', '--platform', 'DY', '--pages', '3'], {
    'POST /api/market/daren/findDarenList': () => {
      n += 1;
      if (n === 2) return { success: false, code: '5000', message: '[10001]请求太频繁啦，请稍后再试' };
      return ok([ROW], { total: 100, hasNext: true });
    },
  });
  assert.equal(r.code, 0);
  assert.equal(n, 2);
  assert.equal(r.json.rows.length, 1);
  assert.match(r.json.stopped, /第 2 页被限流/);
  assert.equal(r.calls[0].body.pageSize, 20);
  assert.equal((await run(['find', '--platform', 'DY', '--pages', '6'], {})).code, 2);
  delete process.env.JST_FIND_GAP_MS;
});

test('categories 只返回叶子类目和完整路径；find --goods-category 传叶子类目编号', async () => {
  const r = await run(['categories', '--name', '帽子'], {
    'GET /api/market/daren/queryCategoryTreeBySearch': () => ok([
      { categoryResultList: [{ categoryId: '1000003282', categoryName: '服装', isLeaf: false }, { categoryId: '1000003289', categoryName: '服装配饰', isLeaf: false }, { categoryId: '1000003461', categoryName: '帽子', isLeaf: true }] },
      { categoryResultList: [{ categoryId: '9', categoryName: '某类', isLeaf: false }] },
    ]),
  });
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls[0].query, { shopType: 'TouTiaoFXG', categoryName: '帽子' });
  assert.deepEqual(r.json.rows, [{ id: '1000003461', name: '帽子', path: '服装 > 服装配饰 > 帽子' }]);
  const f = await run(['find', '--platform', 'DY', '--goods-category', '1000003461'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
  });
  assert.deepEqual(f.calls[0].body.preferLeafCategoryIds, ['1000003461']);
});

test('goods 默认只列启用的，按名字搜，并补上每款的可用库存', async () => {
  const r = await run(['goods', '--name', ' 贝雷帽 ', '--sort', 'hot30'], {
    'POST /api/goods/erpGoods/queryErpSpuPageForDaren': () => ok([{ styleCode: 'S1', itemName: '法式复古贝雷帽', brand: 'ACE7CN', category: '帽子', supplyPrice: 436, enabled: '1', monthSale: 8 }], { total: 1 }),
    'POST /api/goods/erpGoods/queryErpSpuItemStockInfo': () => ok([{ styleCode: 'S1', availableStock: 5 }]),
  });
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls[0].body.enabledList, ['1']);
  assert.equal(r.calls[0].body.itemName, '贝雷帽');
  assert.equal(r.calls[0].body.topQueryParam, 'SALE_THIRTY');
  assert.deepEqual(r.calls[1].body, { styleCodeList: ['S1'] });
  assert.equal(r.json.rows[0].availableStock, 5);
  assert.equal(r.json.rows[0].sale30d, 8);
});

test('goods-detail 带公司和用户 ID，列出每个 SKU 的三个库存数', async () => {
  const { impl, calls } = fakeFetch({
    'POST /api/goods/erpGoods/queryErpItemDetailInfo': () => ok({ itemSkuList: [{ itemCode: 'A1-F', name: '贝雷帽', colour: '黑色', spec: '均码', supplyPrice: 220 }] }),
    'POST /api/goods/erpGoods/queryErpItemStockInfo': () => ok([{ itemCode: 'A1-F', stock: 100, virtualQty: 100, availableStock: 0 }]),
  });
  const token = `x.${Buffer.from(JSON.stringify({ coId: 100001, uid: 900001 })).toString('base64url')}.y`;
  let out = '';
  const code = await main(['goods-detail', '--style-code', 'S1'], {
    fetchImpl: impl, loadSession: async () => ({ token, source: 'test', expiry: null }),
    stdout: { write: (s) => { out += s; } }, stderr: { write() {} },
  });
  assert.equal(code, 0);
  assert.deepEqual(calls[0].body, { erpStyleCode: 'S1', supplierCoId: '100001', uid: '900001' });
  assert.deepEqual(JSON.parse(out).skus[0], { itemCode: 'A1-F', name: '贝雷帽', colour: '黑色', spec: '均码', supplyPrice: 220, stock: 100, virtualQty: 100, availableStock: 0 });
});

test('channelBySales：看直播、视频哪边卖得多，不看平台标签；一样多时用标签', async () => {
  const route = (row) => ({ 'POST /api/market/daren/findDarenList': () => ok([{ ...ROW, ...row }]) });
  const live = await run(['find', '--platform', 'DY'], route({ bestSellPart: '视频', gmvLiveMin30d: 10000000, gmvLiveMax30d: 0, gmvVideoMin30d: 2500000, gmvVideoMax30d: 5000000 }));
  assert.equal(live.json.rows[0].mainChannel, '视频');
  assert.equal(live.json.rows[0].channelBySales, '直播');
  const tie = await run(['find', '--platform', 'DY'], route({ bestSellPart: '视频', gmvLiveMin30d: -1, gmvLiveMax30d: -1, gmvVideoMin30d: -1, gmvVideoMax30d: -1 }));
  assert.equal(tie.json.rows[0].channelBySales, '视频');
});

test('mine 带出在我们店近 30 天的合作数据；没有成交的记 0', async () => {
  const r = await run(['mine', '--platform', 'DY'], {
    'POST /api/market/daren/list/platform': () => ok([
      { ...ROW, distrOrderCnt: 218, distrOrderAmt: 83177.0, netDistrOrderAmt: 44187.0, commissionAmt: 10542.13, updated: '2026-10-26' },
      { ...ROW, distrOrderCnt: null, distrOrderAmt: null, netDistrOrderAmt: null, commissionAmt: null, updated: '2026-10-26' },
    ], { total: 2 }),
  });
  assert.deepEqual(r.json.rows[0].coop30d, { orders: 218, amount: 83177, netAmount: 44187, commission: 10542.13 });
  assert.deepEqual(r.json.rows[1].coop30d, { orders: 0, amount: 0, netAmount: 0, commission: 0 });
});

test('add 写入后读回被限流：ACCEPTED_UNVERIFIED，不报错退出、不吞掉结果', async () => {
  let n = 0;
  const r = await run(['add', '--platform', 'DY', '--no', '10000000001', '--execute'], {
    'POST /api/market/daren/findDarenList': () => (++n === 1 ? ok([ROW]) : { success: false, code: '5000', message: '[10001]请求太频繁啦，请稍后再试' }),
    'GET /api/market/daren/common/monthlyAddQuota': () => QUOTA,
    'POST /api/market/daren/addForFindDaren': () => ok(null),
  });
  assert.equal(r.code, 1);
  assert.equal(r.json.outcome, 'ACCEPTED_UNVERIFIED');
  assert.match(r.json.note, /读回失败/);
});

test('add：额度接口没给剩余数时不当成用完', async () => {
  const r = await run(['add', '--platform', 'DY', '--no', '10000000001'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
    'GET /api/market/daren/common/monthlyAddQuota': () => ok({ addDate: '2026-10' }),
  });
  assert.equal(r.json.outcome, 'PREVIEW');
});

test('session-export 用 --file 写令牌文件，不被 --out 覆盖', async () => {
  const { mkdtempSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'jst-'));
  const file = join(dir, 's.json');
  const out = await run(['session-export', '--file', file], {});
  assert.equal(out.code, 0);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).token, 't');
  assert.equal((await run(['session-export'], {})).code, 2);
});

test('find --level-min / --level-max 换成平台的 userLevels；范围不对就报参数错误', async () => {
  const r = await run(['find', '--platform', 'DY', '--level-min', '2', '--level-max', '5'], {
    'POST /api/market/daren/findDarenList': () => ok([ROW]),
  });
  assert.deepEqual(r.calls[0].body.userLevels, ['2', '3', '4', '5']);
  assert.equal((await run(['find', '--platform', 'DY', '--level-min', '5', '--level-max', '2'], {})).code, 2);
});
