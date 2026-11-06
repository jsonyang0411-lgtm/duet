// samples --mine 的离线测试：假的平台应答，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';

const tokenOf = (payload) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
const MINE_UID = 900001;
const LIST = 'POST /api/market/daren/sampleOrder/list';
const ok = (data, extra = {}) => ({ success: true, code: '0000', message: null, data, ...extra });

async function run(argv, routes, payload = { coId: 100001, uid: MINE_UID, exp: 4102444800 }) {
  const calls = [];
  const impl = async (url, init) => {
    const key = `${init.method} ${new URL(url).pathname}`;
    calls.push({ key, body: init.body ? JSON.parse(init.body) : null });
    const handler = routes[key];
    return new Response(JSON.stringify(handler ? handler() : { success: false, code: '404', message: `no route ${key}` }));
  };
  let out = '';
  let err = '';
  const code = await main(argv, {
    fetchImpl: impl, loadSession: async () => ({ token: tokenOf(payload), source: 'test', expiry: null }),
    stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } },
  });
  let json = null;
  try { json = JSON.parse(out); } catch { /* 不是 JSON */ }
  return { code, out, err, json, calls };
}

const ROW = (orderNo, belongUid, extra = {}) => ({
  orderNo, status: 'SENT', platform: 'DY', applyTime: '2026-11-04 16:23:09',
  applyDaren: { darenId: 'D1', platform: 'DY', platformNo: 'test_daren_01', nickName: '测试达人' },
  belongUid, belongUser: '测试跟进人', createUser: '测试建单人',
  darenReceiveAddressVo: { receiverName: '张三', receiverMobile: '13900000000', address: '某路 1 号' },
  erpOrderVoList: [{ orderNo: 'E1', logisticsName: '测试快递', logisticsNo: 'TEST000001', sendTime: '2026-11-04 23:18:46' }],
  ...extra,
});

test('--mine 只留归当前子账号的单；不输出 uid、跟进人和建单人的名字，说清各有几张', async () => {
  const rows = [ROW('YP2611040000001', String(MINE_UID)), ROW('YP2611040000002', '900002'), ROW('YP2611040000003', undefined),
    ROW('YP2611040000004', MINE_UID)];                     // 平台给数字也认
  const r = await run(['samples', '--mine', '--status', 'WAITING_SEND,SENT,SIGNED', '--page-size', '100'],
    { [LIST]: () => ok(rows, { total: 4, hasNext: false }) });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json.rows.map((x) => x.orderNo), ['YP2611040000001', 'YP2611040000004']);
  assert.deepEqual(r.json.mine, { kept: 2, others: 1, unknownOwner: 1 });
  assert.deepEqual(r.calls[0].body.statusList, ['WAITING_SEND', 'SENT', 'SIGNED']);
  assert.equal(r.json.rows[0].erpOrders[0].logisticsNo, 'TEST000001');
  assert.equal(r.json.rows[0].daren.platformNo, 'test_daren_01');
  assert.doesNotMatch(r.out, /900001|900002|测试跟进人|测试建单人|张三|13900000000|某路/);
});

test('不带 --mine 和以前一样：不筛、没有 mine 这一项', async () => {
  const r = await run(['samples'], { [LIST]: () => ok([ROW('YP2611040000001', '900002')], { total: 1 }) });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.rows.length, 1);
  assert.equal('mine' in r.json, false);
});

test('令牌里看不出 uid：--mine 退出码 1（NO_UID），一个请求都不发', async () => {
  for (const payload of [{ coId: 100001, exp: 4102444800 }, { coId: 100001, uid: '', exp: 4102444800 }]) {
    const r = await run(['samples', '--mine'], { [LIST]: () => ok([]) }, payload);
    assert.equal(r.code, 1);
    assert.match(r.err, /NO_UID/);
    assert.equal(r.calls.length, 0);
  }
});

test('--mine 加 --raw：只给自己的单，结果照旧标敏感', async () => {
  const r = await run(['samples', '--mine', '--raw'], { [LIST]: () => ok([ROW('YP2611040000001', '900002'), ROW('YP2611040000002', String(MINE_UID))]) });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.sensitive, true);
  assert.deepEqual(r.json.rows.map((x) => x.orderNo), ['YP2611040000002']);
});
