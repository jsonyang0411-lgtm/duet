// 商品和库存（寄样单「添加商品」用的那几个接口），只读。
// 一款（款号 styleCode，如 ACE7CN202610250004）下面有多个 SKU（商品编码 itemCode，如 A7261025004B-F）。
import { usage } from '../errors.mjs';

const G = '/api/goods';
const TOP = { hot30: 'SALE_THIRTY', hot7: 'SALE_SEVEN', new: 'NEW_ITEM' };

/** 当前登录的公司 ID 和用户 ID：商品详情接口要带。从令牌里读，不另发请求。 */
function ids(session) {
  try {
    const p = JSON.parse(Buffer.from(session.token.split('.')[1], 'base64url').toString());
    return { supplierCoId: String(p.coId ?? ''), uid: String(p.uid ?? '') };
  } catch {
    return { supplierCoId: '', uid: '' };
  }
}

export const goods = {
  name: 'goods',
  summary: '商品列表（ERP 的款），带可用库存（只读）',
  flags: { name: 'string', 'style-code': 'string', sort: 'string', 'include-disabled': 'boolean', page: 'number', 'page-size': 'number' },
  help: `  --name <文字>            商品名称，如 贝雷帽
  --style-code <款号>      按款号查
  --sort hot30|hot7|new    近 30 天热卖 / 近 7 天热卖 / 近 30 天上新（平台各给前 50 款）
  --include-disabled       连停用的一起列（默认只列启用的）
  --page <n> --page-size <n>  分页（默认 1、20，每页最多 100）
  每款的 availableStock 是这一款所有 SKU 的可用库存合计；各 SKU 的库存用 goods-detail 看。`,
  async run({ client, args }) {
    const pageNum = args.page ?? 1;
    const pageSize = args['page-size'] ?? 20;
    if (pageNum < 1 || pageSize < 1 || pageSize > 100) throw usage('--page 从 1 开始，--page-size 在 1 到 100 之间');
    if (args.sort && !TOP[args.sort]) throw usage('--sort 只能是 hot30、hot7 或 new');
    const body = { pageNum, pageSize, enabledList: args['include-disabled'] ? ['1', '0'] : ['1'], isBandBrand: true };
    if (args.name) body.itemName = args.name.trim();
    if (args['style-code']) body.styleCode = args['style-code'].trim();
    if (args.sort) body.topQueryParam = TOP[args.sort];
    const res = await client.post(`${G}/erpGoods/queryErpSpuPageForDaren`, body);
    const rows = res.data || [];
    const stock = new Map();
    if (rows.length) {
      const s = await client.post(`${G}/erpGoods/queryErpSpuItemStockInfo`, { styleCodeList: rows.map((r) => r.styleCode) });
      for (const x of s.data || []) stock.set(x.styleCode, x.availableStock);
    }
    return {
      total: res.total,
      hasNext: res.hasNext,
      rows: rows.map((r) => ({
        styleCode: r.styleCode,
        name: r.itemName,
        brand: r.brand,
        category: r.category,
        supplyPrice: r.supplyPrice, // 供货价（元）
        enabled: r.enabled === '1',
        sale30d: r.monthSale ?? null,
        sale7d: r.sevenSale ?? null,
        availableStock: stock.has(r.styleCode) ? stock.get(r.styleCode) : null,
        created: r.created,
      })),
    };
  },
};

export const goodsDetail = {
  name: 'goods-detail',
  summary: '一款商品的全部 SKU（颜色、尺码、商品编码）和每个 SKU 的库存（只读）',
  flags: { 'style-code': 'string' },
  help: `  --style-code <款号>   必填，如 ACE7CN202610250004
  每个 SKU 给三个库存数：stock 库存、virtualQty 虚拟库存、availableStock 可用库存（平台原样）。`,
  async run({ client, args, session }) {
    const styleCode = args['style-code']?.trim();
    if (!styleCode) throw usage('--style-code 必填');
    const { data } = await client.post(`${G}/erpGoods/queryErpItemDetailInfo`, { erpStyleCode: styleCode, ...ids(session) });
    const skus = data?.itemSkuList || [];
    const stock = new Map();
    if (skus.length) {
      const s = await client.post(`${G}/erpGoods/queryErpItemStockInfo`, { itemCodeList: skus.map((k) => k.itemCode), needAvailableStock: true });
      for (const x of s.data || []) stock.set(x.itemCode, x);
    }
    return {
      styleCode,
      found: skus.length > 0,
      skus: skus.map((k) => {
        const st = stock.get(k.itemCode) || {};
        return {
          itemCode: k.itemCode,
          name: k.name,
          colour: k.colour,
          spec: k.spec,
          supplyPrice: k.supplyPrice,
          stock: st.stock ?? null,
          virtualQty: st.virtualQty ?? null,
          availableStock: st.availableStock ?? null,
        };
      }),
    };
  },
};
