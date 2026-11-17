// 退样单（达人管理 → 退样管理）：returns 只读列表，return-create 建一张「有快递单号（一达人一包裹）」的退样单。
// 接口照页面（2026-11-16 在调试浏览器里抓的真实请求）：
//   找达人  POST /api/market/daren/simpleDarenListIncludeDict {nickName, pageNum, pageSize, queryType: "PRIVATE_UNCLAIMED", platform}
//           → data[]：id（公司达人库的 darenId）、platformNo（抖音号）、referrerId（平台 UID）、referrerName、belongUsers[{belongUid}]
//   未退件数 POST /api/market/daren/sampleOrder/return/batchDarenStatistic {applyPlatformUids: [UID]} → data[].notReturnedSkuQty
//   建单    POST /api/market/daren/sampleOrder/return/sampleReturnOrderSave
//           {annexList: [图片地址], comments, darenInfoList: [{platform, darenId, logisticsLidList: [单号], belongUid}]}
//           → data.orderNos: ["TY…"]
//   列表    POST /api/market/daren/sampleOrder/return/orderList {pageNum, pageSize}
//           → data[]：orderNo、status（INIT 退回中…）、logisticsLid、comments、applyDaren、afterSaleOrderVoList、sampleOrderItemVo
// 退回的商品不用填：仓库扫描入库后平台自动显示，并把售后单绑回原寄样单。图片（annexList）这里不传。
import { CliError, usage } from '../errors.mjs';

const R = '/api/market/daren/sampleOrder/return';
const PLATFORMS = new Set(['DY', 'XHS', 'KS', 'WXSPH']);
const LIST_PAGES = 5;
const PAGE_SIZE = 50;
const gap = () => Number(process.env.JST_READBACK_GAP_MS ?? 1500);

const splitList = (v) => [...new Set(String(v ?? '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean))];

/** 读最近的退样单（最多 LIST_PAGES 页），平台原样的行。 */
async function readReturns(client) {
  const rows = [];
  for (let page = 1; page <= LIST_PAGES; page++) {
    const res = await client.post(`${R}/orderList`, { pageNum: page, pageSize: PAGE_SIZE });
    const data = res.data || [];
    rows.push(...data);
    if (!res.hasNext || data.length < PAGE_SIZE) break;
  }
  return rows;
}

const lidsOf = (r) => splitList(r.logisticsLid);

const viewReturn = (r) => ({
  orderNo: r.orderNo,
  status: r.status,
  daren: r.applyDaren?.nickName ?? null,
  platformNo: r.applyDaren?.platformNo ?? null,
  logisticsLid: r.logisticsLid ?? null,
  comments: r.comments ?? null,
  applyTime: r.applyTime ?? null,
  afterSale: (r.afterSaleOrderVoList || []).map((a) => ({
    no: a.afterSaleOrderNo ?? null, status: a.afterSaleOrderStatus ?? null, logisticsNo: a.logisticsNo ?? null, sendTime: a.sendTime ?? null,
  })),
  items: (r.sampleOrderItemVo?.itemInfoVoList || []).map((i) => ({
    itemCode: i.itemCode ?? null, name: i.itemName ?? null, sku: i.itemSkuStr ?? null, count: i.itemCount ?? null,
  })),
});

export const returns = {
  name: 'returns',
  summary: '退样单列表：状态、退回单号、仓库收到的商品（只读）',
  flags: { lid: 'string', daren: 'string' },
  help: `  --lid <单号,单号>   只看这些退回物流单号的退样单
  --daren <昵称或抖音号>  只看这位达人的（昵称包含即可，抖音号要完全一致）
  读最近 ${LIST_PAGES * PAGE_SIZE} 张。status：INIT = 退回中；仓库收到后有 afterSale（售后单）和 items（退回的商品）。`,
  async run({ client, args }) {
    const lids = splitList(args.lid);
    const who = String(args.daren ?? '').trim();
    let rows = await readReturns(client);
    if (lids.length) rows = rows.filter((r) => lidsOf(r).some((l) => lids.includes(l)));
    if (who) rows = rows.filter((r) => (r.applyDaren?.nickName || '').includes(who) || r.applyDaren?.platformNo === who);
    return { total: rows.length, rows: rows.map(viewReturn) };
  },
};

/** 在公司达人库里按昵称找达人，再用抖音号（给了的话）对上唯一一位。 */
async function findDaren(client, platform, nick, no) {
  const res = await client.post('/api/market/daren/simpleDarenListIncludeDict', {
    nickName: nick, pageNum: 1, pageSize: 20, queryType: 'PRIVATE_UNCLAIMED', platform, needCompanyHitTotal: true,
  });
  let rows = res.data || [];
  if (no) rows = rows.filter((r) => r.platformNo === no);
  else rows = rows.filter((r) => r.referrerName === nick);
  return rows;
}

export const returnCreate = {
  name: 'return-create',
  summary: '建退样单（写；默认只预览，--execute 才提交）：一位达人、一个或几个退回物流单号',
  flags: { platform: 'string', daren: 'string', no: 'string', lid: 'string', comments: 'string', execute: 'boolean' },
  help: `  --daren <昵称>        必填，达人在聚水潭里的昵称（页面「添加达人」里搜得到的那个）
  --no <抖音号/小红书号>  建议给：昵称搜出几位时按它对上；不给就要昵称完全一致
  --lid <单号,单号>      必填，达人给的退回物流单号（几个包裹用逗号隔开）
  --comments <备注>      备注，比如「3件：药盒帽蓝、护耳马术帽咖黑」（最多 500 字）
  --platform DY|XHS|KS|WXSPH   默认 DY
  --execute             真的建单。不加只找达人、读她未退回的件数、查这个单号有没有建过，什么都不写
  只做「有快递单号（一达人一包裹）」。退回的商品不用填：仓库扫描入库后平台自动显示，并绑回原寄样单。
  这个单号已经有退样单的，不再建。建单请求只发一次、不重试，之后按单号读回列表确认。`,
  async run({ client, args }) {
    const platform = String(args.platform ?? 'DY').toUpperCase();
    if (!PLATFORMS.has(platform)) throw usage('--platform 只能是 DY、XHS、KS、WXSPH');
    const nick = String(args.daren ?? '').trim();
    if (!nick) throw usage('--daren 必填：达人在聚水潭里的昵称');
    const no = String(args.no ?? '').trim();
    const lids = splitList(args.lid);
    if (!lids.length) throw usage('--lid 必填：达人给的退回物流单号');
    const bad = lids.filter((l) => !/^[A-Za-z0-9]{8,30}$/.test(l));
    if (bad.length) throw usage(`退回物流单号格式不对：${bad.join('、')}`);
    const comments = String(args.comments ?? '').trim();
    if (comments.length > 500) throw usage('--comments 最多 500 字');

    const found = await findDaren(client, platform, nick, no);
    if (!found.length) {
      throw usage(`公司达人库里找不到「${nick}」${no ? `（号码 ${no}）` : '（昵称要完全一致，或者加 --no 抖音号）'}：什么都没发`);
    }
    if (found.length > 1) throw usage(`「${nick}」对上了 ${found.length} 位达人：加 --no 抖音号区分。什么都没发`);
    const d = found[0];
    const owners = (d.belongUsers || []).filter((b) => b.belongUid);
    if (owners.length !== 1) {
      throw usage(`「${nick}」的跟进人${owners.length ? `有 ${owners.length} 个` : '没有'}，页面只能给有一个跟进人的达人建：到页面上建。什么都没发`);
    }
    const daren = {
      darenId: d.id, nickName: d.referrerName ?? nick, platformNo: d.platformNo ?? null, uid: d.referrerId ?? null,
      belongUid: String(owners[0].belongUid), belongUser: owners[0].belongUserName ?? null,
    };

    let notReturned = null;
    if (daren.uid) {
      const st = await client.post(`${R}/batchDarenStatistic`, { applyPlatformUids: [daren.uid] });
      const row = (st.data || [])[0];
      if (row) notReturned = { notReturned: row.notReturnedSkuQty ?? null, sent: row.sampleOrderSkuQty ?? null, returned: row.returnedSkuQty ?? null };
    }

    const before = await readReturns(client);
    const dup = before.filter((r) => lidsOf(r).some((l) => lids.includes(l)));
    const shown = { platform, daren, lids, comments, samples: notReturned };
    if (dup.length) {
      return { outcome: 'ALREADY_DONE', ...shown, existing: dup.map(viewReturn), note: '这个退回物流单号已经有退样单了，没有再建' };
    }
    if (!args.execute) return { outcome: 'PREVIEW', ...shown, note: '只是预览：加 --execute 建这张退样单' };

    const body = {
      annexList: [], comments,
      darenInfoList: [{ platform, darenId: daren.darenId, logisticsLidList: lids, belongUid: daren.belongUid }],
    };
    let res = null;
    let unanswered = '';
    try {
      res = await client.post(`${R}/sampleReturnOrderSave`, body, { write: true });
    } catch (e) {
      if (!(e instanceof CliError) || e.tag !== 'INDETERMINATE') throw e;   // 平台拒绝、风控、登录失效：原样报
      unanswered = e.message;
    }
    const orderNos = res?.data?.orderNos || [];
    if (gap() > 0) await new Promise((r) => setTimeout(r, gap()));
    let after;
    try {
      after = await readReturns(client);
    } catch (e) {
      return {
        outcome: unanswered ? 'INDETERMINATE' : 'ACCEPTED_UNVERIFIED', ...shown, orderNos,
        note: `${unanswered || '平台收下了'}；读回列表时出错（${e.message}）：不要重发，过一会儿用 returns --lid 看`,
      };
    }
    const made = after.filter((r) => lidsOf(r).some((l) => lids.includes(l)) && r.applyDaren?.darenId === daren.darenId);
    if (made.length) {
      return {
        outcome: 'VERIFIED_SUCCESS', ...shown, orderNos: made.map((r) => r.orderNo), rows: made.map(viewReturn),
        note: `${unanswered ? '提交时没拿到应答，但' : ''}读回列表里有了：退样单建好了，仓库入库后会显示退回的商品`,
      };
    }
    if (unanswered) return { outcome: 'INDETERMINATE', ...shown, note: `${unanswered}；读回列表还没有：不要重发，过一会儿用 returns --lid 看` };
    return {
      outcome: orderNos.length ? 'ACCEPTED_UNVERIFIED' : 'FAILED', ...shown, orderNos,
      note: orderNos.length ? `平台回了单号 ${orderNos.join('、')}，但读回列表里还没有：不要重发，过一会儿用 returns --lid 看`
        : `平台没有建单：${res?.message || '应答里没有单号'}`,
    };
  },
};
