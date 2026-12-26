// 店铺商品查淘宝的离线测试：假的平台应答，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';

process.env.JST_GOODS_GAP_MS = '0';
const TOKEN = `x.${Buffer.from(JSON.stringify({ coId: 100001, uid: 900001, exp: 4102444800 })).toString('base64url')}.y`;
const SESSION = async () => ({ token: TOKEN, source: 'test', expiry: null });
const ok = (data) => ({ success: true, code: '0000', message: null, data });

function fakeFetch() {
  const calls = [];
  const impl = async (url, init) => {
    const key = `${init.method} ${new URL(url).pathname}`;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ key, body });
    if (key === 'POST /api/goods/shopManage/queryShopItemSpuListForDaren') {
      return new Response(JSON.stringify(ok([{ shopStyleCode: '1000000000001', itemName: '测试帽子', shopId: '30000001', shopName: '测试淘宝店' }])));
    }
    if (key === 'POST /api/goods/shopItemDetail/queryShopItemSkuDetailInfo') {
      return new Response(JSON.stringify(ok({ itemSkuList: [{ itemCode: 'T900A-F', shopSkuId: '7001', itemName: '测试帽子', salePrice: 199, originColourSpec: '黑色;均码' }] })));
    }
    return new Response(JSON.stringify({ success: false, code: '404', message: `no route ${key}` }));
  };
  return { impl, calls };
}

async function run(argv) {
  const { impl, calls } = fakeFetch();
  let out = '';
  const code = await main(['shop-goods', ...argv], { fetchImpl: impl, loadSession: SESSION, stdout: { write: (s) => { out += s; } }, stderr: { write: () => {} } });
  return { code, json: out ? JSON.parse(out) : null, calls };
}

test('按标题查淘宝店：请求带 Taobao 类型，--skus 顺带列出商家编码', async () => {
  const r = await run(['--platform', 'TB', '--title', '测试', '--skus']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls[0].body.shopTypeList, ['Taobao']);
  assert.equal(r.json.rows[0].productId, '1000000000001');
  assert.equal(r.json.rows[0].skus[0].itemCode, 'T900A-F');
  assert.equal(r.json.rows[0].skus[0].properties, '黑色;均码');
});

test('不加 --skus 只列商品，不取 SKU', async () => {
  const r = await run(['--platform', 'TB', '--title', '测试']);
  assert.equal(r.code, 0);
  assert.equal(r.calls.length, 1);
  assert.equal(r.json.rows[0].skus, undefined);
});

test('寄样单的商品不能写 TB（淘宝的款按商家编码写成 ERP 货品）', async () => {
  const { checkSpec } = await import('../src/commands/sample-create.mjs');
  assert.throws(() => checkSpec({ daren: { platform: 'DY', uid: '1' }, logistics: 'SF', goods: [{ platform: 'TB', shop: '1', product: '1000000000001', title: 'x', sku: 'T900A-F', qty: 1 }] }, { execute: false }));
});
