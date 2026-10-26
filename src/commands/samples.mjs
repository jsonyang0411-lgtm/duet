// 寄样单（达人管理 → 寄样管理）：列表和单张详情，只读。
// 收件人姓名、电话、地址默认不输出，--raw 才给平台原样的数据。
import { usage } from '../errors.mjs';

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
  flags: { status: 'string', 'order-no': 'string', page: 'number', 'page-size': 'number', raw: 'boolean' },
  help: `  --status <状态,状态>      ${SAMPLE_STATUS.join(' | ')}（不给就是全部）
  --order-no <单号,单号>    只看这些寄样单（YP 开头）
  --page <n> --page-size <n>  分页（默认 1、20，每页最多 100）
  --raw                     平台原样的数据，含收件人姓名、电话、地址：结果按敏感数据处理`,
  async run({ client, args }) {
    const statusList = args.status ? args.status.split(',').map((s) => s.trim().toUpperCase()) : [];
    const bad = statusList.filter((s) => !SAMPLE_STATUS.includes(s));
    if (bad.length) throw usage(`不认识的状态：${bad.join(',')}`);
    const pageNum = args.page ?? 1;
    const pageSize = args['page-size'] ?? 20;
    if (pageNum < 1 || pageSize < 1 || pageSize > 100) throw usage('--page 从 1 开始，--page-size 在 1 到 100 之间');
    const res = await client.post(`${M}/daren/sampleOrder/list`, {
      pageNum,
      pageSize,
      orderNos: args['order-no'] ? args['order-no'].split(',').map((s) => s.trim()) : null,
      orderIds: null,
      sort: 'apply_time desc',
      statusList,
    });
    const rows = res.data || [];
    return { total: res.total, hasNext: res.hasNext, rows: args.raw ? rows : rows.map(projectSample), sensitive: !!args.raw };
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
