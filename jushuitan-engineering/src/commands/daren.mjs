// 达人相关的命令：quota、mine、find、lookup、add。
import { usage, CliError } from '../errors.mjs';
import { parseYuan } from '../args.mjs';
import { projectDaren, checkPlatform } from '../daren.mjs';

const M = '/api/market';

function platformArg(args, { required = true } = {}) {
  if (args.platform === undefined && !required) return undefined;
  const p = checkPlatform(args.platform);
  if (!p) throw usage('--platform 要是 DY（抖音）、XHS（小红书）、KS（快手）或 WXSPH（视频号）');
  return p;
}

function pageArgs(args) {
  const pageNum = args.page ?? 1;
  const pageSize = args['page-size'] ?? 20;
  if (pageNum < 1 || pageSize < 1 || pageSize > 100) throw usage('--page 从 1 开始，--page-size 在 1 到 100 之间');
  return { pageNum, pageSize };
}

// 按本机时区（北京时间）取日期，不用 toISOString：凌晨时 UTC 还是前一天
function dateStr(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 每月添加达人的额度：添加前先看还剩多少。 */
export const quota = {
  name: 'quota',
  summary: '本月添加达人的额度（只读）',
  flags: {},
  async run({ client }) {
    const { data } = await client.get(`${M}/daren/common/monthlyAddQuota`);
    return {
      month: data.addDate,
      limit: data.addLimitNum,
      added: data.addedNum,
      remaining: data.remainNum,
      overLimit: data.overLimit,
      version: data.coVersion,
    };
  },
};

/** 我的达人（达人管理首页的列表），带近 30 日销售数据。 */
export const mine = {
  name: 'mine',
  summary: '我的达人列表，带近 30 日销售数据（只读）',
  flags: { platform: 'string', no: 'string', page: 'number', 'page-size': 'number' },
  help: `  --platform DY|XHS|KS|WXSPH   必填
  --no <号码,号码>            只看这些抖音号 / 小红书号
  --page <n> --page-size <n>  分页（默认 1、20，每页最多 100）`,
  async run({ client, args }) {
    const platform = platformArg(args);
    const end = new Date(Date.now() - 86400000);
    const start = new Date(end.getTime() - 29 * 86400000);
    const pre = new Date(start.getTime() - 30 * 86400000);
    const body = {
      sortMap: { _created: 'desc' },
      ...pageArgs(args),
      platforms: [platform],
      startDate: dateStr(start),
      endDate: dateStr(end),
      preDate: dateStr(pre),
      statisticsDateType: 'THIRTY',
      queryType: 'company',
    };
    if (args.no) body.platformNos = args.no.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await client.post(`${M}/daren/list/platform`, body);
    return { platform, total: res.total, hasNext: res.hasNext, rows: (res.data || []).map(projectDaren) };
  },
};

function findBody(args, platform) {
  const body = {
    ...pageArgs(args),
    platform,
    preferLeafCategoryIds: [],
    preferParentCategoryIds: [],
  };
  if (args.query) body.fuzzyQuery = args.query.trim();
  const sMin = parseYuan(args['sales-min'], '--sales-min');
  const sMax = parseYuan(args['sales-max'], '--sales-max');
  if (sMin !== undefined) body.gmvMin30d = sMin;
  if (sMax !== undefined) body.gmvMax30d = sMax;
  const lMin = parseYuan(args['live-avg-min'], '--live-avg-min');
  const lMax = parseYuan(args['live-avg-max'], '--live-avg-max');
  if (lMin !== undefined) body.gmvLiveAvgMin = lMin;
  if (lMax !== undefined) body.gmvLiveAvgMax = lMax;
  if (args['fans-min'] !== undefined) body.fansNumMin = args['fans-min'];
  if (args['fans-max'] !== undefined) body.fansNumMax = args['fans-max'];
  if (args['not-added']) body.unImportFlag = 1;
  if (args['level-min'] !== undefined || args['level-max'] !== undefined) {
    const lo = args['level-min'] ?? 0;
    const hi = args['level-max'] ?? 7;
    if (!(Number.isInteger(lo) && Number.isInteger(hi) && lo >= 0 && hi <= 7 && lo <= hi)) throw usage('--level-min / --level-max 是 0 到 7 的整数，min 不大于 max');
    body.userLevels = Array.from({ length: hi - lo + 1 }, (_, i) => String(lo + i));
  }
  if (args.category) body.categorys = args.category.split(',').map((s) => s.trim()).filter(Boolean);
  // 最近带货类目（细分类目编号，用 categories 命令按名字查）：页面「最近带货类目」，只认叶子类目
  if (args['goods-category']) body.preferLeafCategoryIds = args['goods-category'].split(',').map((s) => s.trim()).filter(Boolean);
  const pMin = parseYuan(args['price-min'], '--price-min');
  const pMax = parseYuan(args['price-max'], '--price-max');
  if (pMin !== undefined || pMax !== undefined) body.averagePriceList = [{ averagePriceMin: pMin, averagePriceMax: pMax }];
  return body;
}

// 找达人每页只能 20 条（页面的分页器只有 20）；连续请求会被限流，页与页之间要等
const FIND_PAGE_SIZE = 20;
const FIND_PAGE_GAP_MS = 4000; // 可用环境变量 JST_FIND_GAP_MS 改（毫秒）

/** 去平台找达人：聚水潭的达人广场（抖音一千多万人），按销售额等条件筛。 */
export const find = {
  name: 'find',
  summary: '去平台找达人：按销售额、粉丝数等筛选（只读）',
  flags: {
    platform: 'string', query: 'string', 'sales-min': 'string', 'sales-max': 'string',
    'live-avg-min': 'string', 'live-avg-max': 'string', 'fans-min': 'number', 'fans-max': 'number',
    'not-added': 'boolean', 'level-min': 'number', 'level-max': 'number', category: 'string', 'goods-category': 'string', 'price-min': 'string', 'price-max': 'string', page: 'number', pages: 'number',
  },
  help: `  --platform DY|XHS|KS|WXSPH          必填
  --query <文字>                      昵称或抖音号 / 小红书号（平台模糊匹配）
  --sales-min / --sales-max <金额>    近 30 日销售总额（抖音），如 25w、100万、250000
  --live-avg-min / --live-avg-max     直播场均销售额（小红书看这个）
  --fans-min / --fans-max <人数>      粉丝数
  --not-added                         只看还没加进我的达人的
  --level-min / --level-max <n>       达人带货等级（LV0–LV7），如 --level-min 2 --level-max 5
  --category <类目,类目>              一级带货类目，按页面上的名字：服饰内衣、钟表配饰、鞋靴箱包、美妆……
  --goods-category <编号,编号>        最近带货的细分类目（比 --category 细得多），编号用 categories 命令查。
                                      例：帽子（服装>服装配饰>帽子）是 1000003461
  --price-min / --price-max <金额>    件单价（达人卖出的货平均每件多少钱），如 80
  --page <n>                          从第几页开始（默认 1）。平台每页固定 20 条（页面只给 20，传别的会返回空）
  --pages <n>                         连着读几页（默认 1，最多 5）。页与页之间等 ${FIND_PAGE_GAP_MS / 1000} 秒：
                                      连续请求会被限流（"请求太频繁"）；中途被限流就停下，交出已读到的
  输出：avgPrice 件单价；recentGoods 近 30 天带货的全部细分品类和占比（如 大衣 38.07%）；
  fans 粉丝画像（性别、年龄、人群、粉丝客单价）。
  筛选按平台的区间计算：比如 --sales-min 25w 会返回区间下限 ≥ 25 万的达人。`,
  async run({ client, args, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    const platform = platformArg(args);
    const first = args.page ?? 1;
    const pages = args.pages ?? 1;
    if (first < 1 || pages < 1 || pages > 5) throw usage('--page 从 1 开始，--pages 在 1 到 5 之间');
    const rows = [];
    let total = null;
    let hasNext = false;
    let stopped = null;
    for (let i = 0; i < pages; i++) {
      if (i > 0) await sleep(Number(process.env.JST_FIND_GAP_MS ?? FIND_PAGE_GAP_MS));
      let res;
      try {
        res = await client.post(`${M}/daren/findDarenList`, findBody({ ...args, page: first + i, 'page-size': FIND_PAGE_SIZE }, platform));
      } catch (e) {
        // 第一页就失败照常报错；后面的页被限流，交出前面已经读到的
        if (i === 0 || e.tag !== 'RISK') throw e;
        stopped = `第 ${first + i} 页被限流，已停下：${e.message}`;
        break;
      }
      total = res.total;
      hasNext = res.hasNext;
      rows.push(...(res.data || []).map(projectDaren));
      if (!res.hasNext) break;
    }
    return { platform, total, pagesRead: Math.ceil(rows.length / FIND_PAGE_SIZE), hasNext, stopped, rows };
  },
};

/** 按名字查细分类目编号，给 find --goods-category 用。目前只查抖音的类目树。 */
export const categories = {
  name: 'categories',
  summary: '按名字查细分类目的编号，给 find --goods-category 用（只读）',
  flags: { name: 'string' },
  help: `  --name <类目名>   必填，如 帽子、围巾、贝雷帽
  只返回叶子类目（能直接筛的）；同名的可能有好几个（比如宠物帽子），看 path 选对的那个。目前是抖音的类目树。`,
  async run({ client, args }) {
    if (!args.name) throw usage('--name 必填');
    const res = await client.get(`${M}/daren/queryCategoryTreeBySearch`, { shopType: 'TouTiaoFXG', categoryName: args.name.trim() });
    const rows = (res.data || [])
      .map((g) => g.categoryResultList || [])
      .filter((list) => list.length && list[list.length - 1].isLeaf)
      .map((list) => ({ id: list[list.length - 1].categoryId, name: list[list.length - 1].categoryName, path: list.map((c) => c.categoryName).join(' > ') }));
    return { name: args.name, rows };
  },
};

/** 按号码精确找一位达人：先模糊搜，再只认号码完全相同的那一行。 */
export async function lookupOne(client, platform, no) {
  const res = await client.post(`${M}/daren/findDarenList`, findBody({ query: no, 'page-size': FIND_PAGE_SIZE }, platform));
  const rows = (res.data || []).filter((r) => String(r.platformNo) === no);
  if (rows.length === 0) return { found: false, raw: null };
  if (rows.length > 1) throw new CliError(`号码 ${no} 对上了 ${rows.length} 位达人，不能确定是哪一位`, 1, 'AMBIGUOUS');
  return { found: true, raw: rows[0] };
}

export const lookup = {
  name: 'lookup',
  summary: '按抖音号 / 小红书号查一位达人的销售数据、是否已加入（只读）',
  flags: { platform: 'string', no: 'string' },
  help: `  --platform DY|XHS|KS|WXSPH   必填
  --no <抖音号或小红书号>       必填，要和平台上的号码完全一致`,
  async run({ client, args }) {
    const platform = platformArg(args);
    if (!args.no) throw usage('--no 必填');
    const { found, raw } = await lookupOne(client, platform, args.no.trim());
    if (!found) return { platform, no: args.no, found: false, note: '聚水潭的达人广场里没有这个号码：核对号码，或者达人没有带货权限' };
    return { platform, no: args.no, found: true, daren: projectDaren(raw) };
  },
};

const ADD_MODES = { normal: '仅导入达人', belong: '导入并认领（跟进人是当前登录的账号）' };

/** 把达人加进我的达人：页面「去平台找达人 → 加入」。默认只预览，--execute 才写。 */
export const add = {
  name: 'add',
  summary: '把一位达人加进我的达人（写；默认只预览，--execute 才写入）',
  flags: { platform: 'string', no: 'string', mode: 'string', execute: 'boolean' },
  help: `  --platform DY|XHS|KS|WXSPH   必填
  --no <抖音号或小红书号>       必填，要和平台上的号码完全一致
  --mode normal|belong         normal 仅导入（默认）；belong 导入并认领给当前登录的账号
  --execute                    真的写入。不加只读平台、打印将要写什么
  会占用本月添加额度（见 quota）。已经在我的达人里的，不再发请求。写入只发一次、不重试，写完按号码读回。`,
  async run({ client, args }) {
    const platform = platformArg(args);
    if (!args.no) throw usage('--no 必填');
    const mode = args.mode ?? 'normal';
    if (!ADD_MODES[mode]) throw usage('--mode 只能是 normal 或 belong');
    const no = args.no.trim();

    const { found, raw } = await lookupOne(client, platform, no);
    if (!found) return { outcome: 'FAILED', platform, no, note: '达人广场里没有这个号码，什么都没发' };
    const daren = projectDaren(raw);
    if (daren.added) return { outcome: 'ALREADY_ADDED', platform, no, daren, note: '已经在我的达人里，什么都没发' };

    const quotaInfo = await quota.run({ client });
    if (typeof quotaInfo.remaining === 'number' && quotaInfo.remaining <= 0) {
      return { outcome: 'FAILED', platform, no, quota: quotaInfo, note: '本月添加额度用完了，什么都没发' };
    }
    const body = {
      platform,
      exportType: mode,
      addScene: 'findDaren',
      darenList: [{ platformUid: raw.referrerId, nickName: raw.referrerName, platform }],
    };
    if (!args.execute) {
      return { outcome: 'PREVIEW', platform, no, mode: ADD_MODES[mode], daren, quota: quotaInfo, request: { path: `${M}/daren/addForFindDaren`, body }, note: '只是预览，加 --execute 才写入' };
    }
    const res = await client.post(`${M}/daren/addForFindDaren`, body, { write: true });
    // 写已经发出、额度可能已经扣了：读回出错（限流、登录失效）不能把这次写入吞掉
    let after;
    try {
      after = await lookupOne(client, platform, no);
    } catch (e) {
      return {
        outcome: 'ACCEPTED_UNVERIFIED', platform, no, mode: ADD_MODES[mode], daren, platformAnswer: res.data ?? null,
        note: `平台收下了，但读回失败（${e.message}）：过一会儿再 lookup，不要重发`,
      };
    }
    const ok = after.found && projectDaren(after.raw).added;
    return {
      outcome: ok ? 'VERIFIED_SUCCESS' : 'ACCEPTED_UNVERIFIED',
      platform,
      no,
      mode: ADD_MODES[mode],
      daren: after.found ? projectDaren(after.raw) : daren,
      platformAnswer: res.data ?? null,
      note: ok ? '已加入，按号码读回确认' : '平台收下了，但读回还没显示已加入：过一会儿再 lookup，不要重发',
    };
  },
};
