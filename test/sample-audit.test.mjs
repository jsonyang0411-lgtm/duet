// 审核寄样单的离线测试：假的平台应答，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';

process.env.JST_READBACK_GAP_MS = '0';
const TOKEN = `x.${Buffer.from(JSON.stringify({ coId: 100001, uid: 900001, exp: 4102444800 })).toString('base64url')}.y`;
const SESSION = async () => ({ token: TOKEN, source: 'test', expiry: null });
const ok = (data, extra = {}) => ({ success: true, code: '0000', message: null, data, ...extra });
const LIST = 'POST /api/market/daren/sampleOrder/list';
const STATUS = 'POST /api/market/daren/sampleOrder/sampleOrderStatus';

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
  return { code, out, err, json, calls, writes: calls.filter((c) => c.key === STATUS) };
}

const ROW = (orderNo, status) => ({
  orderNo, status, platform: 'XHS', applyDaren: { nickName: '测试达人' }, sampleOrderItemVo: { totalCount: 1, itemInfoVoList: [] },
});

/** 列表接口：先按 statuses 给，第 n 次（读回）起给 after。 */
function lister(statuses, after = statuses) {
  let n = 0;
  return (body) => {
    const now = n++ === 0 ? statuses : after;
    return ok(body.orderNos.filter((no) => now[no] !== undefined).map((no) => ROW(no, now[no])), { total: 1, hasNext: false });
  };
}

test('预览：只读状态，说会审哪几张，什么都不写', async () => {
  const r = await run(['sample-audit', '--order-no', 'YP2611040000001'], { [LIST]: lister({ YP2611040000001: 'INIT' }) });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'PREVIEW');
  assert.deepEqual(r.json.willAudit, ['YP2611040000001']);
  assert.equal(r.writes.length, 0);
});

test('--execute：页面「审核通过」那个请求发一次，读回待发货才算成功', async () => {
  const r = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT' }, { YP2611040000001: 'WAITING_SEND' }),
    [STATUS]: () => ok({ successCount: 1, failCount: 0, failList: [] }),
  });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS');
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.writes[0].body, { orderNos: ['YP2611040000001'], status: 'WAITING_SEND' });
  assert.deepEqual(r.json.results, [{ orderNo: 'YP2611040000001', status: 'WAITING_SEND', why: null }]);
});

test('几张一起：只发待审核的，审过的不再发', async () => {
  const r = await run(['sample-audit', '--order-no', 'YP2611040000001,YP2611040000002', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT', YP2611040000002: 'WAITING_SEND' },
      { YP2611040000001: 'WAITING_SEND', YP2611040000002: 'WAITING_SEND' }),
    [STATUS]: () => ok({ successCount: 1, failCount: 0, failList: [] }),
  });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.outcome, 'VERIFIED_SUCCESS');
  assert.deepEqual(r.writes[0].body.orderNos, ['YP2611040000001']);
  assert.deepEqual(r.json.alreadyPassed, ['YP2611040000002']);
});

test('都审过了：什么都不发，退出码 0', async () => {
  for (const status of ['WAITING_SEND', 'SENT', 'SIGNED']) {
    const r = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
      [LIST]: lister({ YP2611040000001: status }), [STATUS]: () => ok({}),
    });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.outcome, 'ALREADY_DONE');
    assert.equal(r.writes.length, 0);
  }
});

test('单号不对、找不到、已取消或已拒绝的：参数错误，什么都不发', async () => {
  const cases = [
    [['sample-audit'], {}],
    [['sample-audit', '--order-no', 'abc'], {}],
    [['sample-audit', '--order-no', 'YP2611040000009', '--execute'], { YP2611040000001: 'INIT' }],
    [['sample-audit', '--order-no', 'YP2611040000001,YP2611040000002', '--execute'], { YP2611040000001: 'INIT', YP2611040000002: 'DELETED' }],
    [['sample-audit', '--order-no', 'YP2611040000001', '--execute'], { YP2611040000001: 'REJECT' }],
  ];
  for (const [argv, statuses] of cases) {
    const r = await run(argv, { [LIST]: lister(statuses), [STATUS]: () => ok({}) });
    assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
    assert.match(r.err, /^\[USAGE\]/);
    assert.equal(r.writes.length, 0);
  }
});

test('平台在 failList 里说没审（比如没有审核权限）：读回还是待审核，FAILED、说原因', async () => {
  const r = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT' }),
    [STATUS]: () => ok({ successCount: 0, failCount: 1, failList: [{ orderNo: 'YP2611040000001', failReason: '没有审核权限' }] }),
  });
  assert.equal(r.code, 1);
  assert.equal(r.json.outcome, 'FAILED');
  assert.match(r.json.note, /没有审核权限/);
  assert.equal(r.writes.length, 1);
});

test('平台整个拒绝：报 REFUSED，只发了一次，不读回、不重试', async () => {
  const r = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT' }),
    [STATUS]: () => ({ success: false, code: '9999', message: '无权限' }),
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /^\[REFUSED\].*无权限/);
  assert.equal(r.writes.length, 1);
  assert.equal(r.calls.filter((c) => c.key === LIST).length, 1);
});

test('没拿到应答：先读回，已经是待发货就算成功；还是待审核就是 INDETERMINATE，不重发', async () => {
  const lost = () => new TypeError('fetch failed');
  const done = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT' }, { YP2611040000001: 'WAITING_SEND' }), [STATUS]: lost,
  });
  assert.equal(done.code, 0, done.err);
  assert.equal(done.json.outcome, 'VERIFIED_SUCCESS');
  assert.match(done.json.note, /没拿到应答/);
  const unsure = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT' }), [STATUS]: lost,
  });
  assert.equal(unsure.code, 1);
  assert.equal(unsure.json.outcome, 'INDETERMINATE');
  assert.equal(unsure.writes.length, 1);
});

test('风控、登录失效：原样停下（76 / 77），不读回', async () => {
  const risk = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT' }), [STATUS]: () => ({ success: false, code: '1016', message: '操作过于频繁' }),
  });
  assert.equal(risk.code, 76);
  const login = await run(['sample-audit', '--order-no', 'YP2611040000001', '--execute'], {
    [LIST]: lister({ YP2611040000001: 'INIT' }), [STATUS]: () => ({ success: false, code: '1006', message: '登录状态已失效' }),
  });
  assert.equal(login.code, 77);
});
