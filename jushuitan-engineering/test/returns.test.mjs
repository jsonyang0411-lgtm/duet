// 退样单的离线测试：假的平台应答，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';

process.env.JST_READBACK_GAP_MS = '0';
const TOKEN = `x.${Buffer.from(JSON.stringify({ coId: 100001, uid: 900001, exp: 4102444800 })).toString('base64url')}.y`;
const SESSION = async () => ({ token: TOKEN, source: 'test', expiry: null });
const ok = (data, extra = {}) => ({ success: true, code: '0000', message: null, data, ...extra });
const FIND = 'POST /api/market/daren/simpleDarenListIncludeDict';
const STAT = 'POST /api/market/daren/sampleOrder/return/batchDarenStatistic';
const LIST = 'POST /api/market/daren/sampleOrder/return/orderList';
const SAVE = 'POST /api/market/daren/sampleOrder/return/sampleReturnOrderSave';

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ key, body });
    const handler = routes[key];
    if (!handler) return new Response(JSON.stringify({ success: false, code: '404', message: `no route ${key}` }));
    const answer = handler(body, calls);
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer));
  };
  return { impl, calls };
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
  return { code, out, err, json, calls, writes: calls.filter((c) => c.key === SAVE) };
}

const DAREN = (over = {}) => ({
  id: 'D1', platform: 'DY', platformNo: 'test_no_1', referrerId: '1000000000000001', referrerName: '测试达人',
  belongUsers: [{ belongUid: '900001', belongUserName: '测试运营' }], ...over,
});
const RET = (orderNo, lid, darenId = 'D1') => ({
  orderNo, status: 'INIT', logisticsLid: lid, comments: '', applyTime: '2026-11-16 10:00:00',
  applyDaren: { darenId, nickName: '测试达人', platformNo: 'test_no_1' }, afterSaleOrderVoList: null, sampleOrderItemVo: null,
});
const base = (list) => ({
  [FIND]: () => ok([DAREN(), DAREN({ id: 'D2', platformNo: 'other', referrerName: '测试达人二号' })]),
  [STAT]: () => ok([{ notReturnedSkuQty: 3, sampleOrderSkuQty: 3, returnedSkuQty: 0 }]),
  [LIST]: list,
});
const lister = (first, after = first) => { let n = 0; return () => ok(n++ === 0 ? first : after, { hasNext: false }); };

test('预览：找到达人、读未退回件数，什么都不写', async () => {
  const r = await run(['return-create', '--daren', '测试达人', '--no', 'test_no_1', '--lid', 'SF0000000000001', '--comments', '3件'],
    base(lister([])));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'PREVIEW');
  assert.equal(r.json.daren.darenId, 'D1');
  assert.equal(r.json.daren.belongUid, '900001');
  assert.equal(r.json.samples.notReturned, 3);
  assert.equal(r.writes.length, 0);
});

test('执行：照页面的请求体建单，读回列表确认', async () => {
  const r = await run(['return-create', '--daren', '测试达人', '--no', 'test_no_1', '--lid', 'SF0000000000001', '--comments', '3件', '--execute'], {
    ...base(lister([], [RET('TY0000000000001', 'SF0000000000001')])),
    [SAVE]: () => ok({ orderNos: ['TY0000000000001'] }),
  });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS');
  assert.deepEqual(r.json.orderNos, ['TY0000000000001']);
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.writes[0].body, {
    annexList: [], comments: '3件',
    darenInfoList: [{ platform: 'DY', darenId: 'D1', logisticsLidList: ['SF0000000000001'], belongUid: '900001' }],
  });
});

test('这个单号已经建过退样单：不再建', async () => {
  const r = await run(['return-create', '--daren', '测试达人', '--no', 'test_no_1', '--lid', 'SF0000000000001', '--execute'],
    { ...base(lister([RET('TY0000000000009', 'SF0000000000001')])), [SAVE]: () => ok({ orderNos: ['X'] }) });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'ALREADY_DONE');
  assert.equal(r.writes.length, 0);
});

test('昵称对上几位、或者找不到：报错，什么都不发', async () => {
  const two = await run(['return-create', '--daren', '测试达人', '--lid', 'SF0000000000001', '--execute'], {
    ...base(lister([])), [FIND]: () => ok([DAREN(), DAREN({ id: 'D3', platformNo: 'x2' })]),
  });
  assert.notEqual(two.code, 0);
  assert.match(two.err, /对上了 2 位/);
  const none = await run(['return-create', '--daren', '测试', '--lid', 'SF0000000000001', '--execute'], base(lister([])));
  assert.notEqual(none.code, 0);
  assert.match(none.err, /找不到/);
  assert.equal(two.writes.length + none.writes.length, 0);
});

test('没有跟进人或几个跟进人：不建', async () => {
  const r = await run(['return-create', '--daren', '测试达人', '--no', 'test_no_1', '--lid', 'SF0000000000001', '--execute'],
    { ...base(lister([])), [FIND]: () => ok([DAREN({ belongUsers: [] })]) });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /跟进人没有/);
  assert.equal(r.writes.length, 0);
});

test('提交没拿到应答、读回也没有：不确定，不重发', async () => {
  const r = await run(['return-create', '--daren', '测试达人', '--no', 'test_no_1', '--lid', 'SF0000000000001', '--execute'], {
    ...base(lister([])), [SAVE]: () => new TypeError('socket hang up'),
  });
  assert.equal(r.json.outcome, 'INDETERMINATE');
  assert.equal(r.writes.length, 1);
});

test('returns：按单号、按达人筛', async () => {
  const rows = [RET('TY1', 'SF0000000000001'), { ...RET('TY2', 'SF0000000000002'), applyDaren: { darenId: 'D9', nickName: '别人', platformNo: 'zz' } }];
  const a = await run(['returns', '--lid', 'SF0000000000002'], { [LIST]: lister(rows) });
  assert.deepEqual(a.json.rows.map((x) => x.orderNo), ['TY2']);
  const b = await run(['returns', '--daren', '测试'], { [LIST]: lister(rows) });
  assert.deepEqual(b.json.rows.map((x) => x.orderNo), ['TY1']);
});
