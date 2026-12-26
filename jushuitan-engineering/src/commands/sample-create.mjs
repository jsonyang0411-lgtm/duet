// 建寄样单（达人管理 → 寄样管理 → 新增寄样单），和它要用的两个只读命令：logistics、shop-goods。
// 一张单 = 一位达人 + 一个收货地址 + 一个快递 + 一个店铺里的一批 SKU（店铺商品：抖店、小红书店里「在售」的）。
// 默认只预览，全是读请求；--execute 才写：达人不在达人库就先加入，没认领就认领到当前登录的账号，新地址存到达人名下，
// 再提交（saveV3），然后从寄样单列表找出新单号、按单号读回核对。写请求都只发一次、不重试。
// 请求体照运营用这套接口真实建过几十张单的记录（2026-10）。提交后单子进寄样管理，审核后仓库发货；平台没有试运行。
// 店铺 ID 由调用方给：几个人各用自己的子账号，店铺不一样，这里不写死。
//
// 线下寄样（2026-11-05）：收件人不是平台上的达人（赞助、线下活动，没有抖音号 / 小红书号）。照寄样单页的前端代码（2026-11-05 读的
// common 和 p__DarenManagement__DarenSampleOrders 两个分包）：
// · 达人：页面「快速添加达人 → 自建达人」，平台选「线下」= platform SELF、subPlatform SELF_XX；表单只有 nickName（必填、30 字内）和
//   platformNo（「平台号」，选填、30 字内）。新建走 POST /daren/addForSelfDaren {addScene: "manual", darenInfos: [表单], exportType,
//   checkNameExists: true}：应答 hasSelfDarenRepeat 是自建达人里重名（页面报错、不建），resultCode "NAMES_EXIST" 是平台上有同名达人
//   （页面弹框问，「继续新增」才用 checkNameExists: false 再发一次），建成的在 successList[0].id。那个 id 不是达人列表里那一行的 id，
//   按 id 查列表（{id, pageSize: 1}）平台也不认 id、只回最新的一位（2026-11-05 第一次真建看到的），所以建完照预览按昵称再找她。
//   exportType 是 normal（仅导入、没有跟进人）：寄样单里打开的这个弹框是 NEW_ADD_DAREN 场景，不显示导入方式，固定 normal。
// · 商品：仓库的货品（productType ERP_SPU，productId 是 ERP 款号），按商品编码选：SKU 那一行照页面的 SKU 选择框
//   （queryErpItemDetailInfo 的 itemSkuList）：shopSkuId 是「颜色;规格」，price 是供货价，properties 是 originColourSpec；
//   goodsList 那一项没有 productPlatform、shopId、shopName、链接（页面的 $e 里这几项是 undefined，JSON 里没有）。
// · 寄样单那一行：platform SELF、subPlatform SELF_XX，platformUid / referrerId 都用达人那一行的 platformUid（没有就 referrerId）；
//   仓库货品的单不带 shopId（页面只在「归属成本店铺」必选时才有，queryCompanySampleConfig 的 costShopRequiredEnable）。
import { readFileSync } from 'node:fs';
import { usage, CliError } from '../errors.mjs';
import { checkPlatform } from '../daren.mjs';
import { decodeToken } from '../session.mjs';
import { quota } from './daren.mjs';

const M = '/api/market';
const G = '/api/goods';
// 店铺商品的平台：抖店、小红书店（寄样单的 productPlatform 用 DY / XHS）
const SHOP_TYPES = { DY: 'TouTiaoFXG', XHS: 'Xiaohs' };
// 线下：单子里写 OFFLINE；平台上是自建达人（SELF）里的「线下」（SELF_XX）
const OFFLINE = 'OFFLINE';
const SELF = 'SELF';
const SELF_OFFLINE = 'SELF_XX';
// 仓库的货品（ERP 的款）：单子里写 ERP
const ERP = 'ERP';
const NAMES_EXIST = 'NAMES_EXIST';
const SELF_PAGES = 5; // 找已有的线下达人：每页 100 位，最多读 5 页
const PRODUCT_ID = { DY: /^\d{6,25}$/, XHS: /^[0-9a-f]{24}$/i, TB: /^\d{6,20}$/ };
// 只用来查商品（shop-goods）：淘宝店的商品建单时按商家编码走 ERP 货品，不挂淘宝店
const LOOKUP_TYPES = { ...SHOP_TYPES, TB: 'Taobao', TM: 'Tmall', KS: 'KWaiShop', WXSPH: 'WXChannel' };
const PLATFORM_BY_TYPE = new Map(Object.entries(LOOKUP_TYPES).map(([p, type]) => [type, p]));
const READBACK_TRIES = 3;
const READBACK_GAP_MS = 2000; // 可用环境变量 JST_READBACK_GAP_MS 改（毫秒）
// 一张单几十款时，每款要搜一次、取一次 SKU：款与款之间等一下，免得被限流（1016）。JST_GOODS_GAP_MS 可改
const GOODS_GAP_MS = 500;
const SPEC_KEYS = ['daren', 'logistics', 'receiver', 'goods', 'allowRepeat'];
const RECEIVER_KEYS = ['name', 'phone', 'state', 'city', 'district', 'address'];
const OUTSIDE_MAINLAND = [
  { state: '香港', code: '852', local: /^[2-9]\d{7}$/, hint: '8 位' },
  { state: '澳门', code: '853', local: /^[2-9]\d{7}$/, hint: '8 位' },
  { state: '台湾', code: '886', local: /^0?9\d{8}$/, hint: '09 开头 10 位' },
];
const GOODS_KEYS = ['platform', 'shop', 'product', 'title', 'sku', 'qty'];
const ERP_GOODS_KEYS = ['platform', 'sku', 'qty'];
const OFFLINE_KEYS = ['platform', 'name', 'platformNo', 'allowSameName'];

const squeeze = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const same = (a, b) => squeeze(a) === squeeze(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chars = (s) => [...String(s ?? '')];

// ── 单子（--spec 的 JSON 文件）────────────────────────────────────────────

function text(v, what, { max, optional = false }) {
  if (v === undefined || v === null || v === '') {
    if (optional) return '';
    throw usage(`单子里缺 ${what}`);
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw usage(`${what} 要是文字`);
  const s = squeeze(v);
  if (!s && !optional) throw usage(`单子里缺 ${what}`);
  if (chars(s).length > max) throw usage(`${what} 太长（最多 ${max} 个字）`);
  if (/[\u0000-\u001f\u007f]/.test(s)) throw usage(`${what} 里有控制字符`);
  return s;
}

function unknownKeys(obj, keys, where) {
  const extra = Object.keys(obj).filter((k) => !keys.includes(k));
  if (extra.length) throw usage(`${where}里有不认识的字段：${extra.join('、')}`);
}

/** 检查单子，换成统一的样子。不对就报参数错误（退出码 2），什么都不发。 */
export function checkSpec(raw, { execute }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw usage('单子要是一个 JSON 对象');
  if (raw.orderNo !== undefined) throw usage('往已有的寄样单里加商品（orderNo）还没做：在页面上改，或者另建一张');
  unknownKeys(raw, SPEC_KEYS, '单子');

  const d = raw.daren;
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw usage('单子里缺 daren：{platform, account 或 uid}，线下是 {platform: "OFFLINE", name}');
  let daren;
  if (String(d.platform ?? '').toUpperCase() === OFFLINE) {
    // 线下：没有平台账号，按昵称（加平台号）认这位自建达人；页面的表单只有这两项
    unknownKeys(d, OFFLINE_KEYS, 'daren ');
    const name = text(d.name, 'daren.name（线下收件对象的称呼，页面的「达人昵称」）', { max: 30 });
    const platformNo = text(d.platformNo, 'daren.platformNo（页面的「平台号」）', { max: 30, optional: true });
    if (d.allowSameName !== undefined && typeof d.allowSameName !== 'boolean') throw usage('daren.allowSameName 要是 true 或 false');
    daren = { platform: OFFLINE, name, platformNo: platformNo || null, allowSameName: d.allowSameName === true };
  } else {
    if (d.nickName !== undefined) throw usage('建单不按昵称找达人（昵称是模糊搜，可能找错人）：用 account（抖音号 / 小红书号）或 uid');
    unknownKeys(d, ['platform', 'account', 'uid'], 'daren ');
    const platform = checkPlatform(d.platform);
    if (!platform) throw usage('daren.platform 要是 DY、XHS、KS、WXSPH，或者 OFFLINE（线下，不是平台上的达人）');
    const by = ['account', 'uid'].filter((k) => d[k] !== undefined && d[k] !== null && d[k] !== '');
    if (by.length !== 1) throw usage('daren 里 account（抖音号 / 小红书号）和 uid（达人 UID）给一个');
    const id = text(d[by[0]], `daren.${by[0]}`, { max: 64 });
    if (/[\s,]/.test(id)) throw usage(`daren.${by[0]} 里不能有空格或逗号`);
    daren = { platform, [by[0]]: id };
  }

  const code = text(raw.logistics, 'logistics（快递代码，如 SF）', { max: 40 });
  if (!/^[A-Za-z0-9_.-]+$/.test(code)) throw usage('logistics 写快递代码（node bin/jst.mjs logistics 列出全部），不写名称：顺丰就有好几种');

  let receiver = null;
  if (raw.receiver !== undefined && raw.receiver !== null) {
    const r = raw.receiver;
    if (typeof r !== 'object' || Array.isArray(r)) throw usage('receiver 要是对象');
    unknownKeys(r, RECEIVER_KEYS, 'receiver ');
    let phone = null;
    if (r.phone !== undefined && r.phone !== null && r.phone !== '') {
      phone = String(r.phone).replace(/[\s-]/g, '').replace(/^\+?86(?=1\d{10}$)/, '');
      // 港澳台地址填当地号码，按网页建单的写法存成「+852 12345678」
      const area = OUTSIDE_MAINLAND.find((a) => String(r.state ?? '').startsWith(a.state));
      if (area) {
        const local = phone.replace(new RegExp(`^\\+?${area.code}`), '');
        if (!area.local.test(local)) throw usage(`receiver.phone 要是${area.state}的号码（${area.hint}），可以带 +${area.code}`);
        phone = `+${area.code} ${local}`;
      } else if (!/^1[3-9]\d{9}$/.test(phone)) throw usage('receiver.phone 要是 11 位手机号（港澳台地址的 state 写「香港特别行政区」等）');
    }
    if (phone === null && execute) throw usage('真的建单（--execute）时 receiver.phone 必填');
    receiver = {
      name: text(r.name, 'receiver.name（收货人）', { max: 30 }),
      phone,
      state: text(r.state, 'receiver.state（省）', { max: 20 }),
      city: text(r.city, 'receiver.city（市）', { max: 20 }),
      district: text(r.district, 'receiver.district（区县）', { max: 20, optional: true }),
      address: text(r.address, 'receiver.address（详细地址）', { max: 120 }),
    };
  }

  if (!Array.isArray(raw.goods) || raw.goods.length === 0) throw usage('goods 要是非空的列表');
  if (raw.goods.length > 50) throw usage('一张单最多 50 个 SKU');
  const goods = [];
  const seen = new Set();
  raw.goods.forEach((g, i) => {
    const at = `goods[${i}]`;
    if (!g || typeof g !== 'object' || Array.isArray(g)) throw usage(`${at} 要是对象`);
    const gp = String(g.platform ?? '').toUpperCase();
    if (gp === ERP) {
      // 仓库的货品：只按 ERP 商品编码选，不挂店铺
      unknownKeys(g, ERP_GOODS_KEYS, `${at} `);
      const sku = text(g.sku, `${at}.sku（ERP 商品编码，如 DEMO001C-F）`, { max: 64 });
      if (/[\s,]/.test(sku)) throw usage(`${at}.sku 里不能有空格或逗号`);
      const qty = g.qty === undefined ? 1 : g.qty;
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw usage(`${at}.qty 要是 1 到 99 的整数`);
      if (seen.has(`ERP|${sku}`)) throw usage(`${at}：同一个 SKU 写了两次，数量写在一处`);
      seen.add(`ERP|${sku}`);
      goods.push({ platform: ERP, sku, qty });
      return;
    }
    unknownKeys(g, GOODS_KEYS, `${at} `);
    if (!SHOP_TYPES[gp]) throw usage(`${at}.platform 要是 DY（抖店的商品）、XHS（小红书店的商品）或 ERP（仓库的货品，按商品编码）`);
    const shop = String(g.shop ?? '').trim();
    if (!/^\d{1,20}$/.test(shop)) throw usage(`${at}.shop 要是聚水潭的店铺 ID（一串数字，不同子账号的店铺不一样）`);
    const product = String(g.product ?? '').trim();
    if (!PRODUCT_ID[gp].test(product)) throw usage(`${at}.product 要是${gp === 'DY' ? '抖店的商品 ID（数字）' : '小红书的商品 ID（24 位）'}`);
    const title = text(g.title, `${at}.title（店铺商品只能按标题搜：写标题或能搜到它的关键词，shop-goods 可以查）`, { max: 100 });
    const sku = text(g.sku, `${at}.sku（ERP 商品编码、店铺 SKU ID 或规格文字）`, { max: 64 });
    const qty = g.qty === undefined ? 1 : g.qty;
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw usage(`${at}.qty 要是 1 到 99 的整数`);
    const key = `${shop}|${product}|${sku}`;
    if (seen.has(key)) throw usage(`${at}：同一个 SKU 写了两次，数量写在一处`);
    seen.add(key);
    goods.push({ platform: gp, shop, product, title, sku, qty });
  });
  const erp = goods.filter((g) => g.platform === ERP).length;
  if (erp && erp !== goods.length) throw usage('仓库的货品（ERP）和店铺商品不放在同一张单：分成几张单');
  if (!erp && new Set(goods.map((g) => g.shop)).size > 1) throw usage('一张单只放一个店铺的商品：分成几张单');
  if (daren.platform === OFFLINE && raw.receiver == null) throw usage('线下的单要写 receiver（收件人、电话、地址）');

  if (raw.allowRepeat !== undefined && typeof raw.allowRepeat !== 'boolean') throw usage('allowRepeat 要是 true 或 false');
  return { daren, logistics: code, receiver, goods, allowRepeat: raw.allowRepeat === true };
}

// ── 读：商品、达人、地址、快递、查重 ──────────────────────────────────────

function skuOf(k, qty) {
  return {
    itemCode: k.itemCode ?? null, // ERP 商品编码，如 DEMO001A-F
    shopSkuId: k.shopSkuId ?? k.activitySkuId ?? k.id ?? null, // 店铺（平台）的 SKU ID
    name: k.itemName ?? null,
    pic: k.pic ?? null,
    price: k.salePrice ?? null,
    properties: k.originColourSpec || [k.spec, k.colour].filter(Boolean).join('') || null, // 规格文字，如 均码白色
    qty,
    platformStock: k.stock ?? null, // 平台同步的库存，不是仓库实际库存
  };
}

function skuMatches(k, want) {
  const ids = [k.itemCode, k.shopSkuId, k.activitySkuId, k.id].filter((v) => v !== undefined && v !== null).map(String);
  if (ids.includes(want)) return true;
  const spec = k.originColourSpec || [k.spec, k.colour].filter(Boolean).join('');
  return !!spec && squeeze(spec).replace(/\s/g, '') === want.replace(/\s/g, '');
}

async function spuSearch(client, { platform, shop, title, itemCode }) {
  const body = {
    pageSize: 20, searchType: 1, createdSort: 'DESC',
    shopTypeList: platform === 'ALL' ? Object.values(LOOKUP_TYPES) : [LOOKUP_TYPES[platform]], shopIds: shop ? [shop] : [],
    ...(title ? { itemName: title } : {}),
    ...(itemCode ? { itemCodes: itemCode, itemCodeVague: '1' } : {}),
    enabledStatus: 'ON_SALE', allianceProductOnly: false,
  };
  const rows = [], seenPages = new Set();
  let more = false, total = 0;
  for (let pageNum = 1; ; pageNum++) {
    const res = await client.post(`${G}/shopManage/queryShopItemSpuListForDaren`, { pageNum, ...body });
    const page = Array.isArray(res.data) ? res.data : res.data?.list;
    if (!itemCode) return page || []; // 原有标题搜索和寄样单仍只读第一页。
    if (!Array.isArray(page)) throw new CliError('店铺商品列表格式异常，无法确认编码查询结果');
    total = Math.max(total, Number(res.total ?? res.data.total) || 0);
    const hasNext = res.hasNext ?? res.data.hasNext;
    if (!page.length && (more || hasNext || rows.length < total)) throw new CliError('店铺商品分页缺失，查询结果不完整');
    const key = JSON.stringify(page.map(r => [r.shopType, r.shopId, r.shopStyleCode, r.itemCode]));
    if (seenPages.has(key)) throw new CliError('店铺商品分页重复，查询结果不完整');
    seenPages.add(key);
    rows.push(...page);
    more = hasNext === true || rows.length < total;
    if (!more && (hasNext === false || total || page.length < body.pageSize)) return rows;
    await sleep(Number(process.env.JST_GOODS_GAP_MS ?? GOODS_GAP_MS));
  }
}

async function skuDetail(client, shop, product) {
  const res = await client.post(`${G}/shopItemDetail/queryShopItemSkuDetailInfo`, { shopId: shop, shopStyleCode: product });
  return res.data?.itemSkuList || [];
}

/** 每个商品：按标题搜在售的 SPU、只认商品 ID 完全相同的那条，再取 SKU 明细、选出单子里的 SKU（同一商品只查一次）。 */
export async function resolveGoods(client, specGoods, blocked) {
  const groups = new Map();
  for (const g of specGoods) {
    const key = `${g.platform}|${g.shop}|${g.product}`;
    if (!groups.has(key)) groups.set(key, { ...g, wanted: [] });
    groups.get(key).wanted.push({ sku: g.sku, qty: g.qty });
  }
  const out = [];
  const gap = Number(process.env.JST_GOODS_GAP_MS ?? GOODS_GAP_MS);
  for (const g of groups.values()) {
    if (out.length || blocked.length) await sleep(gap);
    const rows = await spuSearch(client, g);
    const spu = rows.find((r) => String(r.shopStyleCode) === g.product);
    if (!spu) {
      blocked.push(`店铺 ${g.shop} 里按标题「${g.title}」搜不到在售的商品 ${g.product}：只有「在售」的店铺商品能寄样（新品可能还没同步），或者换个能搜到它的标题关键词`);
      continue;
    }
    const all = await skuDetail(client, g.shop, g.product);
    const skus = [];
    for (const w of g.wanted) {
      const hits = all.filter((k) => skuMatches(k, w.sku));
      if (hits.length === 1) {
        skus.push(skuOf(hits[0], w.qty));
        continue;
      }
      const list = all.slice(0, 12).map((k) => `${k.itemCode ?? '?'} ${k.originColourSpec || [k.spec, k.colour].filter(Boolean).join('')}`.trim()).join('；');
      blocked.push(hits.length === 0
        ? `商品 ${g.product} 没有 SKU「${w.sku}」（它的 SKU：${list || '读不到'}）`
        : `商品 ${g.product} 的 SKU「${w.sku}」对上了 ${hits.length} 个，不能确定：写 ERP 商品编码`);
    }
    const codes = skus.map((k) => k.itemCode);
    if (new Set(codes).size !== codes.length) blocked.push(`商品 ${g.product} 里同一个 SKU 被选了两次（写法不同）：数量写在一处`);
    out.push({
      platform: g.platform, shopId: g.shop, shopName: spu.shopName ?? null, productId: g.product,
      title: spu.itemName ?? g.title, pic: spu.image ?? null, link: spu.shopLink ?? null, skus,
    });
  }
  return out;
}

/** 页面的「颜色;规格」（SKU 选择框里 ERP 货品的 shopSkuId）：两样都没有是「无颜色;无规格」。 */
export function colourSpec(colour, spec) {
  return !colour && !spec ? '无颜色;无规格' : [colour, spec].filter(Boolean).join(';');
}

/**
 * 仓库的货品（ERP 的款）：按商品编码找到款号（queryErpSkuPageForDaren，只认编码完全相同的那一行），每款读一次 SKU 明细
 * （queryErpItemDetailInfo，带公司和账号，和页面的 SKU 选择框一样）和款的名字、主图（queryErpSpuPage），再读一次可用库存。
 * 停用的、找不到的放进 blocked。返回和店铺商品一样的样子（productType ERP_SPU，没有店铺）。
 */
export async function resolveErpGoods(client, specGoods, blocked, who) {
  if (!who.coId) {
    blocked.push('登录令牌里看不出公司（coId），读不了仓库货品的 SKU 明细：重新登录聚水潭');
    return [];
  }
  const codes = specGoods.map((g) => g.sku);
  const res = await client.post(`${G}/erpGoods/queryErpSkuPageForDaren`, {
    pageNum: 1, pageSize: Math.min(100, Math.max(20, codes.length * 2)), itemCodes: codes.join(','), itemCodeVague: 1,
  });
  const byCode = new Map();
  for (const r of res.data || []) if (codes.includes(String(r.skuId))) byCode.set(String(r.skuId), r);
  const missing = codes.filter((c) => !byCode.has(c));
  if (missing.length) blocked.push(`仓库里没有这些商品编码：${missing.join('、')}（核对编码，goods-detail 可以按款号看全部编码）`);
  const off = codes.filter((c) => byCode.has(c) && String(byCode.get(c).enabled ?? '1') === '0');
  if (off.length) blocked.push(`这些商品编码在仓库里停用了：${off.join('、')}`);
  const styles = [...new Set(codes.filter((c) => byCode.has(c)).map((c) => String(byCode.get(c).iid)))];
  if (!styles.length) return [];
  const gap = Number(process.env.JST_GOODS_GAP_MS ?? GOODS_GAP_MS);
  const spuRes = await client.post(`${G}/erpGoods/queryErpSpuPage`, {
    pageNum: 1, pageSize: styles.length, styleCodeVague: 1, styleCodes: styles.join(','),
  });
  const spus = new Map((spuRes.data || []).filter((r) => styles.includes(String(r.styleCode))).map((r) => [String(r.styleCode), r]));
  const out = [];
  for (const style of styles) {
    await sleep(gap);
    const detail = await client.post(`${G}/erpGoods/queryErpItemDetailInfo`, { erpStyleCode: style, supplierCoId: who.coId, uid: who.uid });
    const all = detail.data?.itemSkuList || [];
    const spu = spus.get(style);
    if (!spu) blocked.push(`读不到款 ${style} 的名字和主图（queryErpSpuPage 没有这一款）`);
    const skus = [];
    for (const g of specGoods.filter((x) => byCode.has(x.sku) && String(byCode.get(x.sku).iid) === style)) {
      const hit = all.filter((k) => String(k.itemCode) === g.sku);
      if (hit.length !== 1) {
        blocked.push(`款 ${style} 的 SKU 明细里${hit.length ? `有 ${hit.length} 个` : '没有'}商品编码 ${g.sku}`);
        continue;
      }
      const k = hit[0];
      skus.push({
        itemCode: k.itemCode, shopSkuId: colourSpec(k.colour, k.spec), name: k.name ?? null, pic: k.pic ?? null,
        price: k.supplyPrice ?? null, properties: k.originColourSpec ?? null, styleCode: k.erpStyleCode ?? style, qty: g.qty,
        colour: k.colour ?? null, spec: k.spec ?? null, availableStock: null,
      });
    }
    out.push({
      platform: ERP, productType: 'ERP_SPU', shopId: null, shopName: null, productId: style,
      title: spu?.itemName ?? null, pic: spu?.pic ?? null, link: null, skus,
    });
  }
  // 可用库存只是提醒（页面在这一步也只显示，不拦）：没货的写进 notes
  const items = out.flatMap((g) => g.skus.map((k) => k.itemCode));
  if (items.length) {
    const st = await client.post(`${G}/erpGoods/queryErpItemStockInfo`, { itemCodeList: items, needAvailableStock: true });
    const stock = new Map((st.data || []).map((x) => [String(x.itemCode), x.availableStock ?? null]));
    for (const g of out) for (const k of g.skus) k.availableStock = stock.has(k.itemCode) ? stock.get(k.itemCode) : null;
  }
  return out;
}

/** 线下（自建）达人那一行里认得出的几项：platformUid、referrerId 照原样留着，页面建单、存地址就这么用。 */
function darenOf(r, me) {
  const followers = (r.belongUsers || []).map((u) => ({ uid: String(u.belongUid ?? ''), name: u.belongUserName ?? null }));
  return {
    darenId: r.id ?? null,
    platform: SELF,
    subPlatform: r.subPlatform ?? null,
    platformNo: r.platformNo ?? null,
    platformUid: r.platformUid ?? null,
    referrerId: r.referrerId ?? null,
    nickName: r.referrerName ?? r.nickName ?? null,
    fansNum: r.fansNum ?? null,
    inLibrary: r.id !== undefined && r.id !== null && r.id !== '',
    belongs: followers.some((u) => u.uid === me) ? 'mine' : followers.length ? 'others' : 'none',
    followers: followers.map((u) => u.name || u.uid),
  };
}

/**
 * 线下的收件对象：在当前账号能选的自建达人里（页面「寄样对象」那一栏同一个列表：platform SELF、queryType PRIVATE_UNCLAIMED）
 * 找平台是「线下」、昵称一样（写了平台号也要一样）的那一位。找到一位就用她；没有就提交时新建；两位以上拦下。
 */
async function findSelfDaren(client, want, me, blocked) {
  const hits = [];
  for (let page = 1; page <= SELF_PAGES; page++) {
    const res = await client.post(`${M}/daren/simpleDarenListIncludeDict`, { platform: SELF, queryType: 'PRIVATE_UNCLAIMED', pageNum: page, pageSize: 100 });
    const rows = Array.isArray(res.data) ? res.data : res.data?.list || [];
    for (const r of rows) {
      if (r.subPlatform !== SELF_OFFLINE || !same(r.referrerName ?? r.nickName, want.name)) continue;
      if (want.platformNo && !same(r.platformNo, want.platformNo)) continue;
      hits.push(r);
    }
    if (rows.length < 100 || res.hasNext === false) break;
  }
  if (hits.length > 1) {
    blocked.push(`线下达人里有 ${hits.length} 位叫「${want.name}」：在 daren 里写 platformNo（平台号）区分是哪一位`);
    return null;
  }
  if (hits.length === 1) {
    const daren = darenOf(hits[0], me);
    if (daren.belongs === 'others') blocked.push(`线下达人「${want.name}」归 ${daren.followers.join('、')} 跟进，不是当前登录的账号`);
    return daren;
  }
  return {
    darenId: null, platform: SELF, subPlatform: SELF_OFFLINE, platformNo: want.platformNo, platformUid: null, referrerId: null,
    nickName: want.name, fansNum: null, inLibrary: false, belongs: 'none', followers: [],
  };
}

/** 读回刚建的线下达人：和预览一样按昵称（写了平台号也要一样）找，正好一位才用（不按 id：见文件开头）。 */
async function newSelfDaren(client, want, me) {
  const gap = Number(process.env.JST_READBACK_GAP_MS ?? READBACK_GAP_MS);
  for (let i = 0; i < READBACK_TRIES; i++) {
    if (i > 0) await sleep(gap);
    const blocked = [];
    const back = await findSelfDaren(client, want, me, blocked);
    if (blocked.length) return { blocked };
    if (back.inLibrary) return { daren: back };
  }
  return {};
}

/** 公司的寄样设置：「归属成本店铺」必选时仓库货品的单要选店铺，这里还没做。 */
async function costShopRequired(client) {
  const res = await client.get(`${M}/daren/config/queryCompanySampleConfig`);
  return res.data?.costShopRequiredEnable === true;
}

/** 按号码或 UID 精确找达人（模糊搜回来的只认完全相同的那一行）。 */
async function findDaren(client, want, me, blocked) {
  const body = { platform: want.platform, pageNum: 1, pageSize: 20, needCompanyHitTotal: true };
  if (want.account) body.platformNoList = [want.account];
  else body.platformUidList = [want.uid]; // 不能写成 referrerIdList：那样会被忽略，返回不相干的人
  const res = await client.post(`${M}/daren/simpleDarenListIncludeDict`, body);
  const rows = (Array.isArray(res.data) ? res.data : res.data?.list || []).filter((r) => (want.account
    ? String(r.platformNo) === want.account
    : String(r.platformUid ?? r.referrerId) === want.uid));
  const who = want.account ? `号码 ${want.account}` : `UID ${want.uid}`;
  if (rows.length === 0) {
    blocked.push(`聚水潭里找不到${who}的达人：核对号码，或者先在页面上「搜不到达人？点此收录达人」`);
    return null;
  }
  if (rows.length > 1) {
    blocked.push(`${who}对上了 ${rows.length} 位达人，不能确定是哪一位`);
    return null;
  }
  const r = rows[0];
  const followers = (r.belongUsers || []).map((u) => ({ uid: String(u.belongUid ?? ''), name: u.belongUserName ?? null }));
  const daren = {
    darenId: r.id ?? null, // 聚水潭的达人 ID：只有在达人库里才有
    platform: want.platform,
    platformNo: r.platformNo ?? null,
    platformUid: r.platformUid ?? r.referrerId ?? null,
    referrerId: r.referrerId ?? r.platformUid ?? null,
    nickName: r.referrerName ?? r.nickName ?? null,
    fansNum: r.fansNum ?? null,
    inLibrary: r.id !== undefined && r.id !== null && r.id !== '',
    belongs: followers.some((u) => u.uid === me) ? 'mine' : followers.length ? 'others' : 'none',
    followers: followers.map((u) => u.name || u.uid),
  };
  if (daren.belongs === 'others') {
    blocked.push(`这位达人现在归 ${daren.followers.join('、')} 跟进，不是当前登录的账号：请管理员在页面上分配给这个账号，或者由跟进的人建单`);
  }
  return daren;
}

async function savedAddresses(client, darenId) {
  const res = await client.post(`${M}/daren/receive/address/addressDetailList`, [darenId]);
  return (Array.isArray(res.data) ? res.data : []).map((a) => ({
    id: a.id ?? a.addressId ?? null,
    name: a.receiverName ?? null,
    phone: a.receiverPhone ?? a.receiverMobile ?? null,
    state: a.receiverState ?? null,
    city: a.receiverCity ?? null,
    district: a.receiverDistrict ?? '',
    address: a.receiverAddress ?? null,
  }));
}

const samePlace = (a, b) => same(a.name, b.name) && same(a.state, b.state) && same(a.city, b.city)
  && same(a.district, b.district) && same(a.address, b.address);

/** 用哪个收货地址：单子写了就找一模一样的已存地址（没有就新增）；没写就要达人名下正好有一个。 */
function chooseReceiver(want, saved, blocked) {
  if (want) {
    const hit = saved.find((a) => samePlace(a, want) && (want.phone === null || same(a.phone, want.phone)));
    if (!hit) return { source: 'new', addressId: null, ...want };
    return { source: want.phone === null ? 'saved-unconfirmed' : 'saved', addressId: hit.id, ...want };
  }
  if (saved.length === 1) return { source: 'saved-only', addressId: saved[0].id, ...saved[0] };
  blocked.push(saved.length === 0
    ? '达人名下没有收货地址：单子里要写 receiver'
    : `达人名下有 ${saved.length} 个收货地址：单子里要写 receiver（和已存的一样就直接用那一条）`);
  return null;
}

export async function findLogistics(client, code, blocked) {
  const res = await client.get(`${M}/daren/logistics/querySampleLogisticsScope`);
  const list = res.data?.logisticsList || [];
  const hit = list.find((l) => String(l.lcId) === code);
  if (!hit) {
    blocked.push(`没有快递代码 ${code}（能选的：${list.slice(0, 20).map((l) => `${l.lcId} ${l.logisticsCompany}`).join('；') || '读不到'}）`);
    return null;
  }
  return { code: String(hit.lcId), name: hit.logisticsCompany ?? null };
}

async function checkRepeat(client, darenId, goods) {
  const res = await client.post(`${M}/daren/sampleOrder/checkHasRepeatForCreate`, {
    batchList: [{ darenIdList: [darenId], productList: goods.map((g) => ({ productId: g.productId, productType: g.productType ?? 'SHOP_SPU' })) }],
  });
  const hits = Array.isArray(res.data) ? res.data : [];
  // 只留看得懂的几项，不带平台给的其他字段（可能有收件信息）
  return hits.slice(0, 10).map((h) => ({
    productId: h?.productId ?? null,
    productName: h?.productName ?? null,
    orderNo: h?.sampleOrderNo ?? h?.orderNo ?? null,
  }));
}

/** 预览和提交前都走一遍：全是读请求。拦得住的问题放进 blocked，有一条就不提交。who: 当前账号 {uid, coId}。 */
async function survey(client, spec, who) {
  const me = who.uid;
  const blocked = [];
  const erp = spec.goods[0].platform === ERP;
  const goods = erp ? await resolveErpGoods(client, spec.goods, blocked, who) : await resolveGoods(client, spec.goods, blocked);
  if (erp && await costShopRequired(client)) {
    blocked.push('公司设置了寄样单必须选「归属成本店铺」：仓库货品的单命令行还不会选店铺，到页面上建');
  }
  const offline = spec.daren.platform === OFFLINE;
  const daren = offline ? await findSelfDaren(client, spec.daren, me, blocked) : await findDaren(client, spec.daren, me, blocked);
  let receiver = null;
  let quotaInfo = null;
  let repeat = null;
  if (daren) {
    const saved = daren.inLibrary ? await savedAddresses(client, daren.darenId) : [];
    receiver = chooseReceiver(spec.receiver, saved, blocked);
    if (!daren.inLibrary) {
      quotaInfo = await quota.run({ client });
      // 自建达人占不占这个额度没见过：线下的只显示、不拦（平台不让建会拒，拒了什么都没建）
      if (!offline && quotaInfo.remaining !== undefined && quotaInfo.remaining <= 0) {
        blocked.push('达人不在达人库，要先加入，可本月添加达人的额度用完了');
      }
    }
  }
  const logistics = await findLogistics(client, spec.logistics, blocked);
  if (daren?.inLibrary && goods.length) {
    repeat = await checkRepeat(client, daren.darenId, goods);
    if (repeat.length && !spec.allowRepeat) {
      blocked.push(`这位达人寄过这些商品了（${repeat.map((h) => h.orderNo || h.productId).join('、')}）：确认还要寄，单子里写 "allowRepeat": true`);
    }
  }
  return { goods, daren, receiver, logistics, repeat, quota: quotaInfo, blocked };
}

// ── 输出：收件人打码 ───────────────────────────────────────────────────────

function maskReceiver(r) {
  if (!r) return null;
  const name = chars(r.name);
  const addr = chars(r.address);
  return {
    source: { saved: '用达人名下已存的地址', 'saved-unconfirmed': '和已存的一条一样（电话提交时再核对）', 'saved-only': '用达人名下唯一的地址', new: '新增到达人名下' }[r.source],
    name: name.length ? `${name[0]}${'*'.repeat(Math.max(1, name.length - 1))}` : null,
    phone: r.phone ? `${r.phone.slice(0, 3)}****${r.phone.slice(-4)}` : '（预览里没有电话，提交时给）',
    region: [r.state, r.city, r.district].filter(Boolean).join(' '),
    address: addr.length ? `${addr.slice(0, 6).join('')}…（${addr.length} 字）` : null,
  };
}

function view(spec, s, me) {
  const will = [];
  const offline = spec.daren.platform === OFFLINE;
  if (s.daren && !s.daren.inLibrary) {
    will.push(offline ? `新建线下达人「${spec.daren.name}」（自建达人 · 线下；和页面一样仅导入，没有跟进人）` : '加入达人库（占本月添加额度）');
  }
  if (!offline && s.daren && s.daren.belongs === 'none') will.push('认领到当前登录的账号');
  if (s.receiver?.source === 'new') will.push('新增收货地址');
  will.push('提交寄样单');
  const notes = [];
  if (spec.goods[0].platform === ERP) {
    notes.push('商品是仓库的货品（ERP 的款），单子不挂店铺；availableStock 是仓库的可用库存');
    const empty = s.goods.flatMap((g) => g.skus).filter((k) => k.availableStock !== null && k.availableStock <= 0).map((k) => k.itemCode);
    if (empty.length) notes.push(`这些商品编码可用库存是 0：${empty.join('、')}（页面不拦，仓库可能发不出）`);
  } else {
    notes.push('SKU 的 platformStock 是平台同步的库存，不是仓库实际库存：有没有货看 ERP 的商品库存（goods-detail）');
  }
  if (offline && s.daren && s.daren.belongs === 'none') notes.push('线下达人没有跟进人（页面在寄样单里建的也这样）：单子照样归当前账号');
  if (offline && s.daren && !s.daren.inLibrary) notes.push('新建自建达人占不占本月添加达人的额度没见过（quota 是现在的额度）');
  notes.push('提交后单子在寄样管理里，审核后仓库发货');
  return {
    account: { uid: me },
    daren: s.daren,
    receiver: maskReceiver(s.receiver),
    logistics: s.logistics,
    goods: s.goods,
    totalCount: s.goods.reduce((n, g) => n + g.skus.reduce((m, k) => m + k.qty, 0), 0),
    repeat: s.repeat,
    quota: s.quota,
    willDo: will,
    notes,
  };
}

// ── 写：加入达人库、认领、新增地址、提交、读回 ─────────────────────────────

function orderNoOf(r) {
  return String(r?.orderNo ?? r?.sampleOrderNo ?? '');
}

async function recentOrders(client) {
  const res = await client.post(`${M}/daren/sampleOrder/list`, {
    pageNum: 1, pageSize: 20, orderNos: null, orderIds: null, sort: 'apply_time desc', statusList: [],
  });
  return res.data || [];
}

/**
 * 新建线下达人，照寄样单里的「快速添加达人 → 自建达人」：先带 checkNameExists: true 发一次。自建达人里重名（hasSelfDarenRepeat）
 * 页面报错、不建；平台上有同名达人（NAMES_EXIST）页面弹框问，单子里写了 allowSameName 才照「继续新增」带 checkNameExists: false
 * 再发一次。返回 {id}，或者 {failed: 原因}（这时单子没有建）。
 */
async function addSelfDaren(write, want) {
  const payload = {
    addScene: 'manual',
    darenInfos: [{ platform: SELF, subPlatform: SELF_OFFLINE, nickName: want.name, ...(want.platformNo ? { platformNo: want.platformNo } : {}) }],
    exportType: 'normal',
  };
  let data = (await write('新建线下达人', `${M}/daren/addForSelfDaren`, { ...payload, checkNameExists: true })).data || {};
  if (data.hasSelfDarenRepeat) {
    return { failed: want.platformNo
      ? '自建达人里已经有同昵称、同平台号的（页面：达人昵称+平台号已重复，请调整平台号进行区分），可能归别的账号跟进：单子没有建'
      : '自建达人里已经有这个昵称（页面：达人昵称已重复，请增加平台号进行区分），可能归别的账号跟进：在 daren 里写 platformNo 区分；单子没有建' };
  }
  if (data.resultCode === NAMES_EXIST) {
    if (!want.allowSameName) {
      return { failed: `平台上已有 ${data.repeatCount ?? '几'} 位叫「${want.name}」的达人（页面会问是否继续新增）：确认就是要新建，daren 里写 "allowSameName": true；单子没有建` };
    }
    data = (await write('新建线下达人（同名也建）', `${M}/daren/addForSelfDaren`, { ...payload, checkNameExists: false })).data || {};
  }
  const id = data.successList?.[0]?.id;
  if (id !== undefined && id !== null && id !== '') return { id };
  const f = data.failList?.[0];
  if (Number(data.failCount ?? 0) > 0 && Number(data.successCount ?? 0) === 0) {
    return { failed: `新建线下达人被拒：${f?.errorMsg || f?.msg || '新增达人失败'}；单子没有建` };
  }
  return { failed: `新建线下达人的应答里没有新达人的 id：单子没有建；到页面上看线下达人里有没有「${want.name}」，再预览（有就会用她），不要直接重发` };
}

/** 仓库货品的一项，照页面的 $e（productPlatform、shopId、shopName、链接是 undefined，JSON 里没有）。 */
function erpGoodsItem(g) {
  return {
    ...(g.pic ? { productPic: g.pic } : {}),
    productType: 'ERP_SPU', productId: g.productId, productName: g.title || '',
    skuList: g.skus.map((k) => ({
      itemCode: k.itemCode || '', shopSkuId: k.shopSkuId || '', itemName: k.name || '', pic: k.pic || '', price: k.price || 0,
      properties: k.properties || '', styleCode: k.styleCode || '', itemCount: k.qty,
    })),
  };
}

function saveBody({ daren, darenId, receiver, addressId, logistics, goods, me }) {
  const erp = goods[0].platform === ERP;
  // 线下（自建达人）照页面：platformUid、referrerId 都是那一行的 platformUid，没有就 referrerId；都没有页面就不带
  const self = daren.platform === SELF;
  const uid = self ? daren.platformUid || daren.referrerId || null : null;
  return {
    orders: [{
      darenList: [{
        darenId, platform: daren.platform, subPlatform: daren.subPlatform ?? null,
        ...(self ? (uid === null ? {} : { platformUid: uid, referrerId: uid }) : { platformUid: daren.platformUid, referrerId: daren.referrerId }),
        addressId,
        receiverState: receiver.state, receiverCity: receiver.city, receiverDistrict: receiver.district,
        receiverName: receiver.name, receiverPhone: receiver.phone, receiverAddress: receiver.address, country: 'CN',
        ...(erp ? {} : { shopId: goods[0].shopId }), // 店铺商品的单挂在那个店铺下；仓库货品的单不挂（成本店铺不是必选）
        sampleLogisticsVo: { lcId: logistics.code, logisticsCompany: logistics.name },
        belongUid: me,
      }],
      // 同一个商品的多个 SKU 放在同一项的 skuList 里，不拆开
      goodsList: erp ? goods.map(erpGoodsItem) : goods.map((g) => ({
        productPlatform: g.platform, productType: 'SHOP_SPU', productId: g.productId, shopId: g.shopId,
        productName: g.title, shopName: g.shopName, productPic: g.pic, productLinkUrl: g.link,
        skuList: g.skus.map((k) => ({
          itemCode: k.itemCode, shopSkuId: k.shopSkuId, itemName: k.name, pic: k.pic, price: k.price,
          properties: k.properties, styleCode: g.productId, itemCount: k.qty,
        })),
      })),
    }],
  };
}

function counts(pairs) {
  const m = new Map();
  for (const [code, n] of pairs) m.set(String(code), (m.get(String(code)) ?? 0) + Number(n));
  return m;
}
const sameCounts = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const showCounts = (m) => [...m].map(([k, v]) => `${k}×${v}`).join('、') || '（空）';

/** 读回核对：列表里那一行（达人、店铺、商品和数量）和按单号读回的详情（快递、商品和数量）。 */
function verify({ row, loaded, loadProblem, darenId, s }) {
  const problems = [];
  const want = counts(s.goods.flatMap((g) => g.skus.map((k) => [k.itemCode, k.qty])));
  if (String(row.applyDaren?.darenId ?? '') !== String(darenId)) problems.push('列表里这张单的达人对不上');
  // 仓库货品的单没挂店铺，列表里的店铺写什么没见过（第一次真建时看）：不核对
  if (s.goods[0].platform !== ERP && String(row.shopInfo?.shopId ?? '') !== String(s.goods[0].shopId)) problems.push(`列表里的店铺是 ${row.shopInfo?.shopId ?? '（空）'}`);
  const listed = counts((row.sampleOrderItemVo?.itemInfoVoList || []).map((i) => [i.itemCode, i.itemCount]));
  if (!sameCounts(want, listed)) problems.push(`列表里的商品是 ${showCounts(listed)}，应该是 ${showCounts(want)}`);
  if (!loaded) {
    problems.push(`没能按单号读回详情${loadProblem ? `（${loadProblem}）` : ''}`);
  } else {
    const lv = loaded.sampleLogisticsVo || {};
    const lcOk = lv.lcId !== undefined && lv.lcId !== null ? String(lv.lcId) === s.logistics.code : same(lv.logisticsCompany, s.logistics.name);
    if (!lcOk) problems.push(`快递读回是 ${lv.logisticsCompany ?? lv.lcId ?? '（空）'}，应该是 ${s.logistics.name}（${s.logistics.code}）`);
    const loadedGoods = counts((loaded.goodsList || []).flatMap((g) => (g.skuList || []).map((k) => [k.itemCode, k.itemCount])));
    if (!sameCounts(want, loadedGoods)) problems.push(`详情里的商品是 ${showCounts(loadedGoods)}，应该是 ${showCounts(want)}`);
  }
  return problems;
}

async function submit(client, spec, s, me, shown) {
  const done = [];
  const end = (outcome, note, extra = {}) => ({ outcome, ...shown, done, ...extra, note });
  let step = '';
  const write = async (label, path, body) => {
    step = label;
    const res = await client.post(path, body, { write: true });
    done.push(label);
    return res;
  };
  let daren = s.daren;
  try {
    let darenId = daren.darenId;
    if (daren.platform === SELF) {
      // 线下：没有就照页面新建（不加入平台达人库、不认领），按昵称读回再用她
      if (!daren.inLibrary) {
        const made = await addSelfDaren(write, spec.daren);
        if (made.failed) return end('FAILED', made.failed);
        step = '读回新建的线下达人';
        const back = await newSelfDaren(client, spec.daren, me);
        if (back.blocked) return end('FAILED', `线下达人「${spec.daren.name}」建了，读回时${back.blocked.join('；')}：单子没有建，到页面上看`);
        if (!back.daren) return end('FAILED', `线下达人「${spec.daren.name}」建了，按昵称读回没找到：单子没有建；过一会儿再预览（会用这位达人），不要再新建`);
        daren = back.daren;
        darenId = back.daren.darenId;
      }
    } else {
      if (!daren.inLibrary) {
        const res = await write('加入达人库', `${M}/daren/addForFindDaren`, {
          platform: daren.platform, exportType: 'normal', addScene: 'manual',
          darenList: [{ platformUid: daren.platformUid, nickName: daren.nickName, platform: daren.platform, addScene: 'manual' }],
        });
        darenId = res.data?.successList?.[0]?.darenId ?? null;
        const refused = res.data?.failMsgList || [];
        if (!darenId && refused.length) return end('FAILED', `加入达人库被拒：${refused.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('；').slice(0, 300)}；单子没有建`);
      }
      if (daren.belongs === 'none') {
        await write('认领到当前账号', `${M}/daren/belongTo`, { darenList: [{ platform: daren.platform, platformUid: daren.platformUid }], edit: 'BELONG' });
      }
      if (done.length) {
        step = '复查达人';
        const again = await findDaren(client, spec.daren, me, []);
        if (!again?.inLibrary || again.belongs !== 'mine') {
          return end('FAILED', `达人${daren.inLibrary ? '认领' : '加入达人库'}以后读回还没显示${again?.inLibrary ? '归当前账号' : '在达人库里'}：单子没有建，过一会儿再预览`);
        }
        darenId = again.darenId;
      }
    }

    let addressId = s.receiver.addressId;
    if (s.receiver.source === 'new') {
      const r = spec.receiver;
      const res = await write('新增收货地址', `${M}/daren/receive/address/saveAddress`, {
        // 线下照页面的地址框多带 platform 和 platformUid（那一行的 referrerId）；平台达人照原来建过的单不带
        ...(daren.platform === SELF ? { platform: SELF, ...(daren.referrerId ? { platformUid: daren.referrerId } : {}) } : {}),
        darenId, country: 'CN', receiverName: r.name, receiverPhone: r.phone,
        receiverState: r.state, receiverCity: r.city, receiverDistrict: r.district, receiverAddress: r.address,
      });
      const d = res.data;
      addressId = d !== null && typeof d === 'object' ? d.id ?? d.addressId ?? null : d ?? null;
      if (addressId === null || addressId === '') {
        step = '读回地址';
        addressId = (await savedAddresses(client, darenId)).find((a) => samePlace(a, r) && same(a.phone, r.phone))?.id ?? null;
      }
      if (addressId === null || addressId === '') return end('FAILED', '新增的收货地址读回找不到：单子没有建');
    }

    step = '记下现有的寄样单';
    const before = new Set((await recentOrders(client)).map(orderNoOf));
    const body = saveBody({ daren, darenId, receiver: s.receiver, addressId, logistics: s.logistics, goods: s.goods, me });
    let answer = null;
    let unanswered = false;
    try {
      answer = (await write('提交寄样单', `${M}/daren/sampleOrder/saveV3`, body)).data;
    } catch (e) {
      if (!(e instanceof CliError) || e.tag !== 'INDETERMINATE') throw e;
      unanswered = true;
      done.push('提交寄样单（没拿到应答）');
    }
    if (answer && typeof answer === 'object') {
      const failList = answer.failList || [];
      if (Number(answer.failCount) > 0 || failList.length || (answer.successCount !== undefined && Number(answer.successCount) === 0)) {
        const why = failList.map((f) => f?.failMsg || f?.message || f?.msg || JSON.stringify(f)).join('；').slice(0, 300);
        return end('FAILED', `平台没有建成这张单${why ? `：${why}` : ''}`, { platformAnswer: { successCount: answer.successCount ?? null, failCount: answer.failCount ?? null } });
      }
    }

    // 返回里没有单号：从寄样单列表找这位达人新多出来的那张。提交以后不再往外抛错：单子可能已经建了
    step = '找新单号';
    const gap = Number(process.env.JST_READBACK_GAP_MS ?? READBACK_GAP_MS);
    let found = [];
    try {
      for (let i = 0; i < READBACK_TRIES && found.length === 0; i++) {
        if (i > 0) await sleep(gap);
        found = (await recentOrders(client)).filter((r) => !before.has(orderNoOf(r)) && String(r.applyDaren?.darenId ?? '') === String(darenId));
      }
    } catch (e) {
      if (!(e instanceof CliError)) throw e;
      return end(unanswered ? 'INDETERMINATE' : 'ACCEPTED_UNVERIFIED', `提交了，但读寄样单列表时出错（${e.message}）：不要重发，过一会儿到寄样管理里看`);
    }
    if (found.length === 0) {
      return end(unanswered ? 'INDETERMINATE' : 'ACCEPTED_UNVERIFIED',
        `${unanswered ? '提交没拿到应答，' : '平台收下了，但'}寄样单列表里还没看到这张单：不要重发，过一会儿到寄样管理里看（samples）`);
    }
    if (found.length > 1) {
      const nos = found.map(orderNoOf);
      return end('ACCEPTED_UNVERIFIED', `这位达人多出了 ${nos.length} 张新单（${nos.join('、')}）：到寄样管理里核对，不要重发`, { orderNos: nos });
    }
    const row = found[0];
    const orderNo = orderNoOf(row);
    let loaded = null;
    let loadProblem = null;
    try {
      step = '按单号读回';
      loaded = (await client.get(`${M}/daren/sampleOrder/loadBySampleOrderNo`, { sampleOrderNo: orderNo })).data;
    } catch (e) {
      if (!(e instanceof CliError)) throw e;
      loadProblem = e.message;
    }
    const problems = verify({ row, loaded, loadProblem, darenId, s });
    if (problems.length) {
      return end('ACCEPTED_UNVERIFIED', `建了 ${orderNo}，但读回核对对不上：${problems.join('；')}。到寄样管理里核对，不要重发`, { orderNo, status: row.status ?? null, checks: problems });
    }
    return end('VERIFIED_SUCCESS',
      `已建单 ${orderNo}，读回核对一致${unanswered ? '（提交时没拿到应答，读回找到了这张单）' : ''}；在寄样管理里审核后仓库发货`,
      { orderNo, status: row.status ?? null, checks: [] });
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    const did = done.length ? `（已经做了：${done.join('、')}）` : '';
    if (e.tag === 'REFUSED') return end('FAILED', `${step}被平台拒绝：${e.platform?.message ?? e.message}${did}；单子没有建`);
    if (e.tag === 'INDETERMINATE') return end('INDETERMINATE', `${e.message}${did}：先在页面上看达人和地址，再重新预览，不要直接重发`);
    e.message += did ? `${did}，单子没有建` : '';
    throw e;
  }
}

// ── 命令 ───────────────────────────────────────────────────────────────────

/** 当前登录的账号 {uid, coId}：coId 只有仓库货品要（读 SKU 明细时带上，和页面一样）。 */
export function currentAccount(session) {
  const p = decodeToken(session.token);
  if (p?.uid === undefined || p?.uid === null || p?.uid === '') throw new CliError('登录令牌里看不出当前账号（uid），不能建单：重新登录聚水潭', 1, 'FAILED');
  return { uid: String(p.uid), coId: p.coId === undefined || p.coId === null ? '' : String(p.coId) };
}

export const sampleCreate = {
  name: 'sample-create',
  summary: '建一张寄样单（写；默认只预览，--execute 才提交）',
  flags: { spec: 'string', execute: 'boolean' },
  help: `  --spec <文件>   必填，单子（JSON）：
                    {
                      "daren": {"platform": "DY", "account": "抖音号"},        // 或 "uid": "达人 UID"；不按昵称找
                      "logistics": "SF",                                       // 快递代码（logistics 命令列出全部）
                      "receiver": {"name", "phone", "state", "city", "district", "address"},  // 可不写：用达人名下唯一的地址
                      "goods": [{"platform": "DY", "shop": "聚水潭店铺 ID", "product": "平台商品 ID",
                                 "title": "标题或关键词", "sku": "ERP 商品编码 / 店铺 SKU ID / 规格", "qty": 1}],
                      "allowRepeat": false                                     // 寄过同款的达人，确认还要寄才写 true
                    }
                  线下（收件人不是平台上的达人：赞助、活动）：
                      "daren": {"platform": "OFFLINE", "name": "称呼"}        // 页面的自建达人 · 线下；可加 "platformNo"（平台号）
                      "receiver": {…}                                          // 线下必填
                      "goods": [{"platform": "ERP", "sku": "ERP 商品编码", "qty": 1}]  // 仓库的货品（店铺商品也行）
                    没有这位线下达人就新建（重名不建；平台上有同名的要写 "allowSameName": true）。
                  一张单只放一个店铺的商品，或者只放仓库的货品；单子里有收件人电话，用完删掉，不要放进仓库。
  --execute       真的提交。不加只读平台、打印将要做什么（电话可以先不给）
  提交时：达人不在达人库就先加入（占本月额度），没人跟进就认领到当前登录的账号，已归别人跟进的不建（线下的照页面新建、不认领）；
  新地址存到达人名下；寄过同款的不建（除非 allowRepeat）；然后提交、从列表找新单号、按单号读回核对。
  写请求只发一次、不重试；没拿到应答不要重发，先 samples 看。多人各用子账号时加 --expect-uid。`,
  async run({ client, args, session }) {
    if (!args.spec) throw usage('--spec 必填');
    let raw;
    try {
      raw = JSON.parse(readFileSync(args.spec, 'utf8'));
    } catch (e) {
      throw usage(`读不了单子 ${args.spec}：${e.message}`);
    }
    const spec = checkSpec(raw, { execute: !!args.execute });
    const who = currentAccount(session);
    const uid = who.uid;
    const s = await survey(client, spec, who);
    const shown = view(spec, s, uid);
    if (s.blocked.length) return { outcome: 'FAILED', ...shown, blocked: s.blocked, note: '有问题，什么都没发' };
    if (!args.execute) return { outcome: 'PREVIEW', ...shown, note: '只是预览，加 --execute 才提交' };
    return submit(client, spec, s, uid, shown);
  },
};

export const logistics = {
  name: 'logistics',
  summary: '寄样能选的快递和它们的代码（只读）',
  flags: {},
  help: '  建单的 logistics 写代码（code）：顺丰有好几种（优惠陆运、到付、特快），名字容易选错。',
  async run({ client }) {
    const res = await client.get(`${M}/daren/logistics/querySampleLogisticsScope`);
    return { rows: (res.data?.logisticsList || []).map((l) => ({ code: l.lcId, name: l.logisticsCompany })) };
  },
};

export const shopGoods = {
  name: 'shop-goods',
  summary: '在售店铺商品，按编码跨平台精确查找、按标题搜索或看指定商品 SKU（只读）',
  flags: { platform: 'string', shop: 'string', title: 'string', 'item-code': 'string', 'style-code': 'string', product: 'string', skus: 'boolean' },
  help: `  --platform ALL|DY|XHS|TB|TM|KS|WXSPH  必填，ALL 跨六个平台搜索
  --item-code <商品编码>    精确匹配商品编码
  --style-code <款式编码>   精确匹配款式编码
  --title <关键词>          按标题找，可与编码组合
  --skus                   同时列出搜索结果的 SKU（商家编码、规格、售价）
  --shop <店铺 ID>          只在这个店铺里找；和 --product 一起用时必填
  --product <平台商品 ID>   看这一款的全部 SKU：ERP 商品编码、店铺 SKU ID、规格、售价、平台库存
  platformStock 是平台同步的库存，不是仓库实际库存：有没有货看 goods-detail。`,
  async run({ client, args, session }) {
    const platform = String(args.platform ?? '').toUpperCase();
    if (platform !== 'ALL' && !Object.hasOwn(LOOKUP_TYPES, platform)) throw usage('--platform 要是 ALL、DY、XHS、TB、TM、KS 或 WXSPH');
    const shop = args.shop?.trim();
    if (shop !== undefined && !/^\d{1,20}$/.test(shop)) throw usage('--shop 要是聚水潭的店铺 ID（数字）');
    const product = args.product?.trim();
    if (product !== undefined && (platform === 'ALL' || !(PRODUCT_ID[platform] || /^[0-9A-Za-z][0-9A-Za-z_-]{0,63}$/).test(product))) {
      throw usage('看 SKU 请指定来源平台及有效商品 ID');
    }
    const title = squeeze(args.title);
    const itemCode = args['item-code']?.trim(), styleCode = args['style-code']?.trim();
    for (const code of [itemCode, styleCode]) {
      if (code !== undefined && (!code || /[\s,，]/.test(code))) throw usage('一次只查一个非空编码，不能带空格或逗号');
    }
    if (!title && !styleCode && !itemCode && !product) throw usage('至少提供标题、款式编码、商品编码或商品 ID');
    if (product && !shop) throw usage('看 SKU（--product）要同时给 --shop');
    const out = { platform };
    if (title || styleCode || itemCode) {
      // 店铺列表有时不返回款号。先核对 ERP 款下的商品编码，再按这些编码精确查店铺。
      let codes = itemCode ? [itemCode] : [];
      if (styleCode) {
        const who = decodeToken(session.token);
        if (!who?.coId || !who.uid) throw usage('核对款号需要当前登录公司的账号信息');
        const { data } = await client.post(`${G}/erpGoods/queryErpItemDetailInfo`, {
          erpStyleCode: styleCode, supplierCoId: String(who.coId), uid: String(who.uid),
        });
        const matchedStyle = data?.erpStyleCode || data?.styleCode;
        if (matchedStyle && String(matchedStyle) !== styleCode) return { platform, rows: [] };
        codes = [...new Set((data?.itemSkuList || []).filter(k => !k.erpStyleCode || String(k.erpStyleCode) === styleCode)
          .map(k => String(k.itemCode ?? '')).filter(code => code && !/[\s,，]/.test(code) && (!itemCode || code === itemCode)))];
        if (!codes.length) return { platform, rows: [] };
      }
      const rows = await spuSearch(client, { platform, shop, title, itemCode: codes.join(',') });
      // 聚水潭可能忽略精确筛选，逐行复核，避免跨店同款、相似编码和缺字段的误选。
      out.rows = rows.filter(r => (!codes.length || codes.includes(String(r.itemCode ?? '')))
        && (!styleCode || !r.styleCode || String(r.styleCode) === styleCode)
        && (!shop || String(r.shopId) === shop || (!codes.length && !r.shopId))
        && (platform === 'ALL' || !r.shopType || r.shopType === LOOKUP_TYPES[platform])).map(r => ({
        platform: PLATFORM_BY_TYPE.get(r.shopType) ?? (platform === 'ALL' ? null : platform),
        productId: r.shopStyleCode ?? null, title: r.itemName ?? null, shopId: r.shopId ?? null,
        shopName: r.shopName ?? null, link: r.shopLink ?? null, styleCode: styleCode || r.styleCode || null, itemCode: r.itemCode ?? null,
      }));
      if (args.skus) {
        for (const row of out.rows) {
          if (!row.productId || !row.shopId) continue;
          row.skus = (await skuDetail(client, row.shopId, row.productId)).map((k) => {
            const { qty, ...rest } = skuOf(k, 0);
            return rest;
          });
          await sleep(Number(process.env.JST_GOODS_GAP_MS ?? GOODS_GAP_MS));
        }
      }
    }
    if (product) {
      out.productId = product;
      out.shopId = shop;
      out.skus = (await skuDetail(client, shop, product)).map((k) => {
        const { qty, ...rest } = skuOf(k, 0);
        return rest;
      });
    }
    return out;
  },
};
