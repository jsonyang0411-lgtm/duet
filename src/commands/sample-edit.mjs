// 改寄样单（寄样管理 → 编辑 → 保存）：只改「待审核」的单，能删商品、加商品、改数量、换快递。写；默认只预览。
// 接口照页面（2026-11-12 运营在页面上改单时录的请求）：保存还是建单用的 POST /api/market/daren/sampleOrder/saveV3，
// orders[0] 带 sampleOrderNo 就是改这张单，整张单（收件人、快递、全部商品）重新提交、覆盖原来的。
// 页面保存前先查重 POST /daren/sampleOrder/checkHasRepeatForCreate（productList 每项带 sampleOrderNo）。
// 所以这里先按单号读出原单（GET /daren/sampleOrder/loadBySampleOrderNo），只换要改的部分，其余照原样回填；
// 原单的收件人电话平台给的是完整号码，只在请求里用，不出现在输出里。
// 同一张单可以同时有店铺商品（SHOP_SPU）和仓库货品（ERP_SPU）：页面改单时就这么存过。
// 写请求只发一次、不重试；之后按单号读回，商品数量和快递都对上才算成功。
import { readFileSync } from 'node:fs';
import { usage, CliError } from '../errors.mjs';
import { resolveGoods, resolveErpGoods, findLogistics, currentAccount } from './sample-create.mjs';

const M = '/api/market';
const EDIT_KEYS = ['orderNo', 'logistics', 'remove', 'qty', 'add', 'allowRepeat'];
const ADD_KEYS = ['platform', 'shop', 'product', 'title', 'sku', 'qty'];
const PRODUCT_ID = { DY: /^\d{6,25}$/, XHS: /^[0-9a-f]{24}$/i };
const gap = () => Number(process.env.JST_READBACK_GAP_MS ?? 1500);
const squeeze = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function unknownKeys(obj, keys, where) {
  const extra = Object.keys(obj).filter((k) => !keys.includes(k));
  if (extra.length) throw usage(`${where}里有不认识的字段：${extra.join('、')}`);
}

const qtyOk = (n) => Number.isInteger(n) && n >= 1 && n <= 99;

/** 检查改单的单子。不对就报参数错误（退出码 2），什么都不发。 */
export function checkEdit(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw usage('单子要是一个 JSON 对象');
  unknownKeys(raw, EDIT_KEYS, '单子');
  const orderNo = squeeze(raw.orderNo);
  if (!/^YP\d{6,}$/.test(orderNo)) throw usage('orderNo 必填：YP 开头的寄样单号');

  let logistics = null;
  if (raw.logistics !== undefined && raw.logistics !== null && raw.logistics !== '') {
    logistics = squeeze(raw.logistics);
    if (!/^[A-Za-z0-9_.-]+$/.test(logistics)) throw usage('logistics 写快递代码（node bin/jst.mjs logistics 列出全部），不写名称');
  }

  const remove = [];
  if (raw.remove !== undefined) {
    if (!Array.isArray(raw.remove)) throw usage('remove 要是 ERP 商品编码的列表');
    for (const c of raw.remove) {
      const s = squeeze(c);
      if (!s || /[\s,]/.test(s)) throw usage(`remove 里的「${c}」要是一个 ERP 商品编码`);
      if (!remove.includes(s)) remove.push(s);
    }
  }

  const qty = {};
  if (raw.qty !== undefined) {
    if (!raw.qty || typeof raw.qty !== 'object' || Array.isArray(raw.qty)) throw usage('qty 要是 {"ERP 商品编码": 数量}');
    for (const [k, n] of Object.entries(raw.qty)) {
      if (!qtyOk(n)) throw usage(`qty 里 ${k} 的数量要是 1 到 99 的整数`);
      if (remove.includes(k)) throw usage(`${k} 既要删又要改数量：二选一`);
      qty[k] = n;
    }
  }

  const add = [];
  if (raw.add !== undefined) {
    if (!Array.isArray(raw.add)) throw usage('add 要是列表，每项和 sample-create 的 goods 一样');
    raw.add.forEach((g, i) => {
      const at = `add[${i}]`;
      if (!g || typeof g !== 'object' || Array.isArray(g)) throw usage(`${at} 要是对象`);
      unknownKeys(g, ADD_KEYS, `${at} `);
      const platform = String(g.platform ?? '').toUpperCase();
      const n = g.qty === undefined ? 1 : g.qty;
      if (!qtyOk(n)) throw usage(`${at}.qty 要是 1 到 99 的整数`);
      const sku = squeeze(g.sku);
      if (!sku) throw usage(`${at}.sku 必填（ERP 商品编码；店铺商品也可以写店铺 SKU ID 或规格）`);
      if (platform === 'ERP') {
        if (/[\s,]/.test(sku)) throw usage(`${at}.sku 里不能有空格或逗号`);
        add.push({ platform, sku, qty: n });
        return;
      }
      if (!PRODUCT_ID[platform]) throw usage(`${at}.platform 要是 DY、XHS（店铺商品）或 ERP（仓库货品）`);
      const shop = String(g.shop ?? '').trim();
      if (!/^\d{1,20}$/.test(shop)) throw usage(`${at}.shop 要是聚水潭的店铺 ID`);
      const product = String(g.product ?? '').trim();
      if (!PRODUCT_ID[platform].test(product)) throw usage(`${at}.product 不是${platform === 'DY' ? '抖店' : '小红书'}的商品 ID`);
      const title = squeeze(g.title);
      if (!title) throw usage(`${at}.title 必填（店铺商品只能按标题搜）`);
      add.push({ platform, shop, product, title, sku, qty: n });
    });
  }

  if (raw.allowRepeat !== undefined && typeof raw.allowRepeat !== 'boolean') throw usage('allowRepeat 要是 true 或 false');
  if (!logistics && !remove.length && !add.length && !Object.keys(qty).length) throw usage('什么都没改：写 logistics、remove、qty 或 add');
  return { orderNo, logistics, remove, qty, add, allowRepeat: raw.allowRepeat === true };
}

async function listRow(client, orderNo) {
  const res = await client.post(`${M}/daren/sampleOrder/list`, {
    pageNum: 1, pageSize: 1, orderNos: [orderNo], orderIds: null, sort: 'apply_time desc', statusList: [],
  });
  return (res.data || []).find((r) => r.orderNo === orderNo) ?? null;
}

async function loadOrder(client, orderNo) {
  return (await client.get(`${M}/daren/sampleOrder/loadBySampleOrderNo`, { sampleOrderNo: orderNo })).data ?? null;
}

/** 照页面保存时的样子：一项商品只留这几个字段（读出来的 promoteId、isNoNeedReturn 等页面不回传）。 */
function goodsItem(g) {
  return {
    productPlatform: g.productPlatform ?? null, productPic: g.productPic ?? null, productType: g.productType,
    productId: g.productId, shopId: g.shopId ?? null, productName: g.productName ?? '', shopName: g.shopName ?? null,
    productLinkUrl: g.productLinkUrl ?? null,
    skuList: g.skuList.map((k) => ({
      itemCode: k.itemCode, shopSkuId: k.shopSkuId, itemName: k.itemName ?? '', pic: k.pic ?? '', price: k.price ?? 0,
      properties: k.properties ?? '', styleCode: k.styleCode ?? g.productId, itemCount: k.itemCount,
    })),
  };
}

/** resolveGoods / resolveErpGoods 的结果换成页面 goodsList 的一项。 */
function fromResolved(g) {
  const erp = g.productType === 'ERP_SPU';
  return {
    productPlatform: erp ? null : g.platform, productPic: g.pic ?? null, productType: erp ? 'ERP_SPU' : 'SHOP_SPU',
    productId: g.productId, shopId: erp ? null : g.shopId, productName: g.title ?? '', shopName: erp ? null : g.shopName ?? null,
    productLinkUrl: erp ? null : g.link ?? null,
    skuList: g.skus.map((k) => ({
      itemCode: k.itemCode, shopSkuId: k.shopSkuId, itemName: k.name ?? '', pic: k.pic ?? '', price: k.price ?? 0,
      properties: k.properties ?? '', styleCode: k.styleCode ?? g.productId, itemCount: k.qty,
    })),
  };
}

const lines = (goodsList) => goodsList.flatMap((g) => g.skuList.map((k) => ({
  itemCode: k.itemCode, qty: k.itemCount, name: g.productName, spec: squeeze(k.properties), type: g.productType === 'ERP_SPU' ? '仓库货品' : '店铺商品',
})));
const countsOf = (goodsList) => new Map(lines(goodsList).map((l) => [String(l.itemCode), Number(l.qty)]));
const sameCounts = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** 读：原单、要加的商品、快递、查重。拦得住的问题放进 blocked。 */
async function survey(client, spec, who) {
  const blocked = [];
  const row = await listRow(client, spec.orderNo);
  if (!row) throw usage(`找不到寄样单 ${spec.orderNo}（单号不对，或者这个子账号看不到）：什么都没发`);
  if (row.status !== 'INIT') throw usage(`${spec.orderNo} 是 ${row.status}，只有待审核（INIT）的单能改：审核过的到页面上处理。什么都没发`);
  const order = await loadOrder(client, spec.orderNo);
  const d = order?.darenList?.[0];
  if (!order || !d || !Array.isArray(order.goodsList)) throw new CliError(`读不出寄样单 ${spec.orderNo} 的详情：什么都没发`, 1, 'FAILED');
  if ((order.darenList || []).length !== 1) blocked.push('这张单不止一位达人：到页面上改');
  if (String(d.receiverPhone ?? '').includes('*')) blocked.push('平台给的收件人电话是打码的，回填会把电话改坏：到页面上改');

  const before = order.goodsList.map(goodsItem);
  const have = countsOf(before);
  for (const c of spec.remove) if (!have.has(c)) blocked.push(`单子里没有商品编码 ${c}，删不了`);
  for (const c of Object.keys(spec.qty)) if (!have.has(c)) blocked.push(`单子里没有商品编码 ${c}，改不了数量`);

  // 要加的：店铺商品照建单找（只认在售、商品 ID 完全对上），仓库货品按编码找
  const shopAdds = spec.add.filter((g) => g.platform !== 'ERP');
  const erpAdds = spec.add.filter((g) => g.platform === 'ERP');
  for (const g of shopAdds) {
    if (order.shopId && String(g.shop) !== String(order.shopId)) blocked.push(`要加的 ${g.product} 在店铺 ${g.shop}，这张单挂在店铺 ${order.shopId}：店铺商品只能加同一个店铺的`);
  }
  const added = [];
  if (shopAdds.length) added.push(...(await resolveGoods(client, shopAdds, blocked)).map((g) => fromResolved({ ...g, productType: 'SHOP_SPU' })));
  if (erpAdds.length) added.push(...(await resolveErpGoods(client, erpAdds, blocked, who)).map(fromResolved));
  for (const g of added) for (const k of g.skuList) {
    if (have.has(String(k.itemCode)) && !spec.remove.includes(String(k.itemCode))) {
      blocked.push(`商品编码 ${k.itemCode} 单子里已经有了：改数量用 qty`);
    }
  }

  let logistics = order.sampleLogisticsVo ? { code: String(order.sampleLogisticsVo.lcId ?? ''), name: order.sampleLogisticsVo.logisticsCompany ?? null } : null;
  if (spec.logistics) logistics = await findLogistics(client, spec.logistics, blocked);
  if (!logistics?.code) blocked.push('读不出原单的快递，也没写 logistics');

  // 新清单：先删、改数量，再把加的并进去（同一商品的 SKU 放进同一项）
  let after = before.map((g) => ({
    ...g,
    skuList: g.skuList.filter((k) => !spec.remove.includes(String(k.itemCode)))
      .map((k) => (spec.qty[k.itemCode] ? { ...k, itemCount: spec.qty[k.itemCode] } : k)),
  })).filter((g) => g.skuList.length);
  for (const g of added) {
    const same = after.find((x) => x.productType === g.productType && String(x.productId) === String(g.productId));
    if (same) same.skuList.push(...g.skuList);
    else after.push(g);
  }
  if (!after.length) blocked.push('改完一件商品都不剩：要取消这张单到页面上做');
  if (after.reduce((n, g) => n + g.skuList.length, 0) > 50) blocked.push('一张单最多 50 个 SKU');

  // 查重：只查新加的款；命中的是这张单自己的不算
  let repeats = [];
  if (added.length) {
    const res = await client.post(`${M}/daren/sampleOrder/checkHasRepeatForCreate`, {
      batchList: [{ darenIdList: [d.darenId], productList: added.map((g) => ({ sampleOrderNo: spec.orderNo, productId: g.productId, productType: g.productType })) }],
    });
    repeats = (Array.isArray(res.data) ? res.data : []).slice(0, 10)
      .map((h) => ({ productId: h?.productId ?? null, productName: h?.productName ?? null, orderNo: h?.sampleOrderNo ?? h?.orderNo ?? null }))
      .filter((h) => h.orderNo !== spec.orderNo);
    if (repeats.length && !spec.allowRepeat) blocked.push(`她寄过同款：${repeats.map((h) => `${h.productName ?? h.productId}（${h.orderNo ?? '?'}）`).join('、')}；确认还要寄写 "allowRepeat": true`);
  }
  return { row, order, d, before, after, logistics, repeats, blocked };
}

function view(spec, s) {
  return {
    orderNo: spec.orderNo, status: s.row.status, daren: s.d.darenSimpleInfo?.nickName ?? s.row.applyDaren?.nickName ?? null,
    logistics: {
      before: s.order.sampleLogisticsVo?.logisticsCompany ?? null,
      after: s.logistics?.name ?? null, changed: !!spec.logistics && s.logistics?.code !== String(s.order.sampleLogisticsVo?.lcId ?? ''),
    },
    goodsBefore: lines(s.before),
    goodsAfter: lines(s.after),
    removed: spec.remove, qtyChanged: spec.qty, repeats: s.repeats,
  };
}

function saveBody(spec, s, me) {
  const d = s.d;
  return {
    orders: [{
      sampleOrderNo: spec.orderNo,
      darenList: [{
        darenId: d.darenId, platform: d.platform, subPlatform: d.subPlatform ?? null,
        platformUid: d.platformUid ?? null, referrerId: d.referrerId ?? d.platformUid ?? null,
        addressSource: d.addressSource ?? 'DAREN', addressId: d.addressId ?? null,
        receiverState: d.receiverState, receiverCity: d.receiverCity, receiverDistrict: d.receiverDistrict, receiverStreet: d.receiverStreet ?? null,
        receiverName: d.receiverName, receiverPhone: d.receiverPhone, receiverAddress: d.receiverAddress,
        country: d.country ?? 'CN', houseNo: d.houseNo ?? null, postcode: d.postcode ?? null, email: d.email ?? null,
        shopId: s.order.shopId ?? null, comments: s.order.comments ?? null,
        sampleLogisticsVo: { lcId: s.logistics.code, logisticsCompany: s.logistics.name },
        annexList: s.order.annexList ?? [], belongUid: s.order.belongUid ?? me,
      }],
      goodsList: s.after,
    }],
  };
}

export const sampleEdit = {
  name: 'sample-edit',
  summary: '改待审核的寄样单（写；默认只预览，--execute 才保存）：删商品、加商品、改数量、换快递',
  flags: { spec: 'string', execute: 'boolean' },
  help: `  --spec <文件>   必填，改什么（JSON）：
                    {
                      "orderNo": "YP…",                                        // 必填，只改待审核的单
                      "logistics": "SF.DIANSHNAG",                             // 换快递（快递代码，logistics 命令列出全部）
                      "remove": ["ERP 商品编码", …],                            // 删掉这些 SKU
                      "qty": {"ERP 商品编码": 2},                               // 改数量
                      "add": [{"platform": "XHS", "shop": "店铺 ID", "product": "商品 ID", "title": "标题关键词", "sku": "…", "qty": 1},
                              {"platform": "ERP", "sku": "ERP 商品编码", "qty": 1}],  // 加商品，写法和 sample-create 的 goods 一样
                      "allowRepeat": false                                     // 新加的她寄过同款，确认还要寄才写 true
                    }
  --execute       真的保存。不加只读原单、打印改前改后的商品清单和快递
  收件人不在这里改（到页面上改）。整张单照原单回填、只换写了的部分，用页面同一个保存接口（saveV3 带单号）；
  写请求只发一次、不重试，之后按单号读回，商品和快递都对上才算成功。多人各用子账号时加 --expect-uid。`,
  async run({ client, args, session }) {
    if (!args.spec) throw usage('--spec 必填');
    let raw;
    try {
      raw = JSON.parse(readFileSync(args.spec, 'utf8'));
    } catch (e) {
      throw usage(`读不了单子 ${args.spec}：${e.message}`);
    }
    const spec = checkEdit(raw);
    const who = currentAccount(session);
    const s = await survey(client, spec, who);
    const shown = view(spec, s);
    if (s.blocked.length) return { outcome: 'FAILED', ...shown, blocked: s.blocked, note: '有问题，什么都没发' };
    if (!args.execute) return { outcome: 'PREVIEW', ...shown, note: '只是预览，加 --execute 才保存' };

    let res = null;
    let unanswered = '';
    try {
      res = await client.post(`${M}/daren/sampleOrder/saveV3`, saveBody(spec, s, who.uid), { write: true });
    } catch (e) {
      if (!(e instanceof CliError) || e.tag !== 'INDETERMINATE') throw e;
      unanswered = e.message;
    }
    const failed = res?.data && Number(res.data.failCount ?? 0) > 0 && Number(res.data.successCount ?? 0) === 0;
    if (failed) {
      const f = res.data.failList?.[0];
      return { outcome: 'FAILED', ...shown, note: `平台没保存：${f?.failReason || f?.errorMsg || f?.msg || '保存失败'}` };
    }
    if (gap() > 0) await new Promise((r) => setTimeout(r, gap()));
    let back;
    try {
      back = await loadOrder(client, spec.orderNo);
    } catch (e) {
      return { outcome: unanswered ? 'INDETERMINATE' : 'ACCEPTED_UNVERIFIED', ...shown, note: `${unanswered || '平台收下了'}；读回出错（${e.message}）：不要重发，过一会儿用 sample --order-no 看` };
    }
    const problems = [];
    const got = countsOf((back?.goodsList || []).map(goodsItem));
    const want = countsOf(s.after);
    if (!sameCounts(got, want)) problems.push(`读回的商品是 ${[...got].map(([k, v]) => `${k}×${v}`).join('、') || '（空）'}`);
    if (String(back?.sampleLogisticsVo?.lcId ?? '') !== s.logistics.code) problems.push(`读回的快递是 ${back?.sampleLogisticsVo?.logisticsCompany ?? '（空）'}`);
    if (!problems.length) return { outcome: 'VERIFIED_SUCCESS', ...shown, note: `${unanswered ? '保存时没拿到应答，但' : ''}读回商品和快递都对上了；单子还是待审核` };
    return { outcome: unanswered ? 'INDETERMINATE' : 'ACCEPTED_UNVERIFIED', ...shown, problems, note: `${unanswered || '平台收下了'}，但${problems.join('；')}：不要重发，到页面上看` };
  },
};
