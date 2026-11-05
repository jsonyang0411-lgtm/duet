// 寄样单（达人管理 → 寄样管理）：列表和单张详情，只读。
// 收件人姓名、电话、地址默认不输出，--raw 才给平台原样的数据。
// --mine（2026-11-05）：只留归当前登录子账号的单（平台行里的 belongUid 等于令牌里的 uid），给公司 webot 找「手动建的单」用；
// 不输出 uid、不输出跟进人和建单人的名字，只说留下几张、别人的几张、看不出归谁的几张。
import { CliError, usage } from '../errors.mjs';
import { decodeToken } from '../session.mjs';

const M = '/api/market';
export const SAMPLE_STATUS = ['INIT', 'WAITING_SEND', 'SENT', 'SIGNED', 'DELETED'];

/** 一张寄样单：单号、状态、达人、商品、ERP 订单和运单号。 */
export function projectSample(r) {
  const items = r.sampleOrderItemVo?.itemInfoVoList || [];
  return {
    orderNo: r.orderNo,
    status: r.status,
    orderType: r.orderType ?? null,
    platform: r.platform,
    applyTime: r.applyTime ?? null,
    sendTime: r.sendTime ?? null,
    signTime: r.signTime ?? null,
    daren: r.applyDaren
      ? { darenId: r.applyDaren.darenId, platform: r.applyDaren.platform, platformNo: r.applyDaren.platformNo, nickName: r.applyDaren.nickName }
      : null,
    shop: r.shopInfo ? { shopId: r.shopInfo.shopId, shopName: r.shopInfo.shopName } : null,
    items: items.map((i) => ({
      itemCode: i.itemCode, // 商品编码（ERP 的 SKU 编码）
      styleCode: i.styleCode,
      name: i.itemName,
      sku: i.itemSkuStr,
      count: i.itemCount,
      sent: i.sentCount,
      signed: i.signCount,
      price: i.price,
      status: i.itemStatus,
    })),
    totalCount: r.sampleOrderItemVo?.totalCount ?? null,
    erpOrders: (r.erpOrderVoList || []).map((o) => ({
      erpOrderNo: o.orderNo,
      logisticsCompany: o.logisticsName || o.logisticsCompany || null,
      logisticsNo: o.logisticsNo || null,
      sendTime: o.sendTime || null,
    })),
    rejectReason: r.rejectReason ?? null,
  };
}

export const samples = {
  name: 'samples',
  summary: '寄样单列表（只读；不含收件信息）',
  flags: { status: 'string', 'order-no': 'string', page: 'number', 'page-size': 'number', raw: 'boolean', mine: 'boolean' },
  help: `  --status <状态,状态>      ${SAMPLE_STATUS.join(' | ')}（不给就是全部）
  --order-no <单号,单号>    只看这些寄样单（YP 开头）
  --page <n> --page-size <n>  分页（默认 1、20，每页最多 100）
  --mine                    只留归当前登录子账号的单（在这一页里筛：别人的、看不出归谁的不要；结果的 mine 说各有几张）
  --raw                     平台原样的数据，含收件人姓名、电话、地址：结果按敏感数据处理`,
  async run({ client, args, session }) {
    const statusList = args.status ? args.status.split(',').map((s) => s.trim().toUpperCase()) : [];
    const bad = statusList.filter((s) => !SAMPLE_STATUS.includes(s));
    if (bad.length) throw usage(`不认识的状态：${bad.join(',')}`);
    const pageNum = args.page ?? 1;
    const pageSize = args['page-size'] ?? 20;
    if (pageNum < 1 || pageSize < 1 || pageSize > 100) throw usage('--page 从 1 开始，--page-size 在 1 到 100 之间');
    // 先认出登录的是谁，再发请求：看不出就什么都不读
    const me = args.mine ? String(decodeToken(session?.token ?? '')?.uid ?? '').trim() : '';
    if (args.mine && !me) throw new CliError('令牌里看不出登录的是哪个子账号，--mine 没法筛：什么都没读', 1, 'NO_UID');
    const res = await client.post(`${M}/daren/sampleOrder/list`, {
      pageNum,
      pageSize,
      orderNos: args['order-no'] ? args['order-no'].split(',').map((s) => s.trim()) : null,
      orderIds: null,
      sort: 'apply_time desc',
      statusList,
    });
    let rows = res.data || [];
    const out = { total: res.total, hasNext: res.hasNext };
    if (args.mine) {
      const owner = (r) => String(r?.belongUid ?? '').trim();
      const kept = rows.filter((r) => owner(r) === me);
      out.mine = {
        kept: kept.length,
        others: rows.filter((r) => owner(r) && owner(r) !== me).length,
        unknownOwner: rows.filter((r) => !owner(r)).length,
      };
      rows = kept;
    }
    return { ...out, rows: args.raw ? rows : rows.map(projectSample), sensitive: !!args.raw };
  },
};

export const sample = {
  name: 'sample',
  summary: '一张寄样单的详情，含 ERP 订单号和运单号（只读；不含收件信息）',
  flags: { 'order-no': 'string', raw: 'boolean' },
  help: `  --order-no <YP 开头的寄样单号>   必填
  --raw                            平台原样的数据，含收件信息`,
  async run({ client, args }) {
    const no = args['order-no']?.trim();
    if (!no) throw usage('--order-no 必填');
    // 详情接口返回的结构和列表不完全一样，运单号以列表接口为准
    const res = await client.post(`${M}/daren/sampleOrder/list`, {
      pageNum: 1, pageSize: 1, orderNos: [no], orderIds: null, sort: 'apply_time desc', statusList: [],
    });
    const row = (res.data || []).find((r) => r.orderNo === no);
    if (!row) return { orderNo: no, found: false };
    return { orderNo: no, found: true, sample: args.raw ? row : projectSample(row), sensitive: !!args.raw };
  },
};
