// 审核寄样单（达人管理 → 寄样管理 → 审核通过）：待审核（INIT）→ 待发货（WAITING_SEND），审过仓库就会发货。写；默认只预览。
// 接口照页面（寄样单页的前端代码，2026-11-04 读的）：POST /api/market/daren/sampleOrder/sampleOrderStatus
// {orderNos: [...], status: "WAITING_SEND"} 就是页面的「审核通过」（同一个接口 status 为 REJECT 加 rejectReason 是「拒绝」、
// INIT 是「转为待审核」、DELETED 是「取消」，这里只做审核通过）；应答 data {successCount, failCount, failList: [{orderNo, failReason}]}。
// 要这个子账号有审核权限，没有的话平台会拒绝，什么都不变。写请求只发一次、不重试；之后按单号读回状态。
import { CliError, usage } from '../errors.mjs';

const M = '/api/market';
// 审核过了的状态：待发货，之后仓库发货、她签收
const PASSED = new Set(['WAITING_SEND', 'SENT', 'SIGNED']);
const MAX_ORDERS = 50;
const gap = () => Number(process.env.JST_READBACK_GAP_MS ?? 1500);

/** 按单号读寄样单（列表接口，和 samples 一样）：单号 → 平台原样的一行。 */
async function readOrders(client, orderNos) {
  const res = await client.post(`${M}/daren/sampleOrder/list`, {
    pageNum: 1, pageSize: Math.max(orderNos.length, 1), orderNos, orderIds: null, sort: 'apply_time desc', statusList: [],
  });
  const rows = new Map();
  for (const r of res.data || []) if (orderNos.includes(r.orderNo)) rows.set(r.orderNo, r);
  return rows;
}

const view = (r) => ({
  orderNo: r.orderNo, status: r.status, platform: r.platform ?? null, daren: r.applyDaren?.nickName ?? null,
  count: r.sampleOrderItemVo?.totalCount ?? null,
});

export const sampleAudit = {
  name: 'sample-audit',
  summary: '审核寄样单（写；默认只预览，--execute 才审核）：待审核 → 待发货，审过仓库就发货',
  flags: { 'order-no': 'string', execute: 'boolean' },
  help: `  --order-no <YP…,YP…>   必填，要审核通过的寄样单（一次最多 ${MAX_ORDERS} 张）
  --execute              真的审核。不加只读出每张单的状态，说会审哪几张
  只审「待审核」的单：已经审过的（待发货、已发货、已签收）不再审，单子里有已取消、已拒绝的就整个不做，什么都不发。
  页面的「审核通过」那个请求只发一次、不重试，之后按单号读回，状态变成待发货才算成功。拒绝、取消没做，到页面上做。
  要这个子账号有审核权限；没有的话平台会拒绝，什么都不变。多人各用子账号时加 --expect-uid。`,
  async run({ client, args }) {
    const nos = [...new Set(String(args['order-no'] ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
    if (!nos.length) throw usage('--order-no 必填：YP 开头的寄样单号，几张用逗号隔开');
    const bad = nos.filter((no) => !/^YP\d{6,}$/.test(no));
    if (bad.length) throw usage(`寄样单号要是 YP 开头的：${bad.join('、')}`);
    if (nos.length > MAX_ORDERS) throw usage(`一次最多审核 ${MAX_ORDERS} 张`);
    const before = await readOrders(client, nos);
    const missing = nos.filter((no) => !before.has(no));
    if (missing.length) throw usage(`找不到这些寄样单：${missing.join('、')}（单号不对，或者这个子账号看不到）：什么都没发`);
    const orders = nos.map((no) => view(before.get(no)));
    const stuck = orders.filter((o) => o.status !== 'INIT' && !PASSED.has(o.status));
    if (stuck.length) {
      throw usage(`这些单不是待审核，不能审核通过：${stuck.map((o) => `${o.orderNo}（${o.status}）`).join('、')}：什么都没发`);
    }
    const todo = orders.filter((o) => o.status === 'INIT').map((o) => o.orderNo);
    const shown = { orders, willAudit: todo, alreadyPassed: orders.filter((o) => PASSED.has(o.status)).map((o) => o.orderNo) };
    if (!todo.length) return { outcome: 'ALREADY_DONE', ...shown, note: '都已经审核过了（待发货、已发货或已签收），没有要审的' };
    if (!args.execute) {
      return { outcome: 'PREVIEW', ...shown, note: `只是预览：加 --execute 审核通过 ${todo.length} 张（待审核 → 待发货，审过仓库就会发货）` };
    }
    let res = null;
    let unanswered = '';
    try {
      res = await client.post(`${M}/daren/sampleOrder/sampleOrderStatus`, { orderNos: todo, status: 'WAITING_SEND' }, { write: true });
    } catch (e) {
      if (!(e instanceof CliError) || e.tag !== 'INDETERMINATE') throw e;   // 平台拒绝、风控、登录失效：原样报
      unanswered = e.message;
    }
    const failList = (res?.data?.failList || []).map((f) => ({ orderNo: f.orderNo ?? null, why: f.failReason ?? null }));
    if (gap() > 0) await new Promise((r) => setTimeout(r, gap()));
    let after;
    try {
      after = await readOrders(client, todo);
    } catch (e) {
      return {
        outcome: unanswered ? 'INDETERMINATE' : 'ACCEPTED_UNVERIFIED', ...shown, failList,
        note: `${unanswered || '平台收下了'}；读回状态时出错（${e.message}）：不要重发，过一会儿用 samples --order-no 看`,
      };
    }
    const results = todo.map((no) => ({
      orderNo: no, status: after.get(no)?.status ?? null, why: failList.find((f) => f.orderNo === no)?.why ?? null,
    }));
    const passed = results.filter((r) => PASSED.has(r.status));
    if (passed.length === todo.length) {
      return {
        outcome: 'VERIFIED_SUCCESS', ...shown, results,
        note: `${unanswered ? '提交时没拿到应答，但' : ''}读回 ${todo.length} 张都是待发货（或之后的状态）：审核通过了，仓库会发货`,
      };
    }
    if (unanswered) {
      return { outcome: 'INDETERMINATE', ...shown, results, note: `${unanswered}；读回还有单不是待发货：不要重发，过一会儿用 samples --order-no 看` };
    }
    const why = results.filter((r) => !PASSED.has(r.status)).map((r) => `${r.orderNo}：${r.why || `还是 ${r.status}`}`).join('；');
    return {
      outcome: passed.length ? 'ACCEPTED_UNVERIFIED' : 'FAILED', ...shown, results,
      note: passed.length ? `只审过了一部分（${why}）：不要整批重发，到页面上看没过的那几张` : `平台没有审核通过：${why}`,
    };
  },
};
