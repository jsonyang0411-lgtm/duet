// 达人行的整理：平台给的销售额是区间（单位元），这里换成 {min, max, label}。
//   -1 ~ -1         平台没有数据（页面显示 "-"）  → { available: false }
//   10000000 ~ 0    上限 0 表示没有上限（页面显示 "1000万+"）→ max: null
//   字段缺失（null） 这个平台不提供这项数据 → null
// 只做换算，不判断寄几样：分档规则写在调用方的约束文档里。

export function yuanLabel(n) {
  if (n >= 1e8) return `${+(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e4) return `${+(n / 1e4).toFixed(2)}万`;
  return `${n}元`;
}

export function band(min, max) {
  if (min === null || min === undefined) return null;
  const lo = Number(min);
  const hi = max === null || max === undefined ? null : Number(max);
  if (lo === -1 || hi === -1) return { available: false, label: '无数据' };
  const open = hi === null || (hi === 0 && lo > 0);
  return {
    available: true,
    min: lo,
    max: open ? null : hi,
    label: open ? `${yuanLabel(lo)}以上` : `${yuanLabel(lo)}~${yuanLabel(hi)}`,
  };
}

/** 平台有的字段是 JSON 字符串，有的是数组；解析不了就返回 null。 */
function jsonList(v) {
  if (!v) return null;
  try {
    const list = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** salePrefer：[{classname, ratio}]，全部返回（判断上装 + 下装 + 配饰的连带要看全表）。 */
function recentGoods(salePrefer) {
  const list = jsonList(salePrefer);
  return list ? list.map((g) => ({ name: g.classname, ratio: g.ratio })) : null;
}

const PORTRAIT_KEYS = { SEX: 'sex', AGE: 'age', REGION: 'region', CROWD: 'crowd', CATEGORY: 'category', PRICE: 'price' };

/** fansPortraits：[{type, value, rate}] → { sex: "女性 96.00%", age: "50岁以上 42.47%", ... } */
function fansPortrait(v) {
  const list = jsonList(v);
  if (!list) return null;
  const out = {};
  for (const p of list) {
    const key = PORTRAIT_KEYS[p.type];
    if (key) out[key] = `${p.value} ${p.rate ?? ''}`.trim();
  }
  return out;
}

/** 直播、视频近 30 日销售额比下限，多的一边就是主播类型；两边都没数据或一样多时用平台的标签。 */
function channelBySales(r) {
  const lo = (min, max) => {
    const b = band(min, max);
    return b && b.available ? b.min : 0;
  };
  const live = lo(r.gmvLiveMin30d, r.gmvLiveMax30d);
  const video = lo(r.gmvVideoMin30d, r.gmvVideoMax30d);
  if (live > video) return '直播';
  if (video > live) return '视频';
  return r.bestSellPart ?? null;
}

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** 我的达人列表（list/platform）和找达人（findDarenList）共用的一行。不含手机号、微信号。 */
export function projectDaren(r) {
  const out = {
    id: r.id,
    platform: r.platform,
    platformNo: r.platformNo, // 抖音号 / 小红书号
    uid: r.referrerId ?? null, // 平台用户 ID，添加达人时用
    nickName: r.referrerName ?? null,
    fansNum: num(r.fansNum),
    level: num(r.userLevel),
    sales30d: band(r.gmvMin30d, r.gmvMax30d), // 近 30 日销售总额（抖音有，小红书没有）
    liveAvg: band(r.gmvLiveAvgMin, r.gmvLiveAvgMax), // 直播场均销售额（小红书看这个）
    mainChannel: r.bestSellPart ?? null, // 平台标的主播类型："直播" 或 "视频"（页面上的"直播带货为主 / 视频带货为主"）
    channelBySales: channelBySales(r), // 按近 30 日直播、视频销售额哪边多定的主播类型（运营 10-26 定：以这个为准）
    sales30dLive: band(r.gmvLiveMin30d, r.gmvLiveMax30d), // 近 30 日直播销售额
    sales30dVideo: band(r.gmvVideoMin30d, r.gmvVideoMax30d), // 近 30 日视频销售额
    region: [r.province, r.city].filter(Boolean).join(' ') || null,
    avgPrice: r.averagePrice === null || r.averagePrice === undefined ? null : +Number(r.averagePrice).toFixed(2), // 件单价（元）
    category: r.category ?? null, // 带货类目，如 "服饰内衣/个护家清"
    recentGoods: recentGoods(r.salePrefer), // 近 30 天带货的细分品类和占比（全部），如 [{name: "大衣", ratio: "38.07%"}]
    fans: fansPortrait(r.fansPortraits ?? r.fansInfo), // 粉丝画像：性别、年龄、人群、粉丝客单价
  };
  if ('importFlag' in r) out.added = r.importFlag === 1 || r.importFlag === '1';
  if ('updated' in r) out.dataUpdated = r.updated ?? null;
  // 我的达人列表才有：在我们店的合作数据（统计区间是 mine 的近 30 天，金额单位元）
  if ('distrOrderCnt' in r) {
    out.coop30d = {
      orders: num(r.distrOrderCnt) ?? 0, // 订单数（平台给的，含后来退款的）
      amount: num(r.distrOrderAmt) ?? 0, // 成交额
      netAmount: num(r.netDistrOrderAmt) ?? 0, // 扣掉退款后的净额
      commission: num(r.commissionAmt) ?? 0, // 佣金
    };
  }
  return out;
}

export const PLATFORMS = ['DY', 'XHS', 'KS', 'WXSPH'];

export function checkPlatform(p) {
  const v = String(p || '').toUpperCase();
  if (!PLATFORMS.includes(v)) return null;
  return v;
}
