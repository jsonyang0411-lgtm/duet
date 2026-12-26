// invite：在巨量百应达人广场给达人发「邀约带货」卡片，照页面上勾选达人、点「批量邀约带货」发的请求做
// （2026-10-29 运营在页面上真发了一位，录下请求逐项核对：POST /connection/pc/im/shangda/msgs/send，回 biz_success_count 1）。
// 请求交给调试版 Chrome 里开着的百应页面去发（页面自己的登录和签名）。一位达人发一次：每位的推荐商品是平台按这位达人给的。
// 默认只预览；--execute 才发。发过的记进台账，同一个抖音号不再发第二次。
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { usage, CliError } from '../errors.mjs';
import { openBuyin } from '../buyin.mjs';

const MAX_DAREN = 20;
const MAX_TEXT = 150; // 页面输入框的上限
const MAX_COMMISSION = 25; // 我们的专属佣金上限
const LONG_TERM = '3000-01-01 00:00:00'; // 页面「长期有效」发的结束时间
const SEND_PATH = '/connection/pc/im/shangda/msgs/send';
const ACCOUNT_TYPE = 24; // 批量邀约里达人的 account_type（单个邀约是 1）
const ENTRY_POINT = 2; // 达人广场 · 批量邀约
const SOURCE = 5;
// 页面上的「专属权益」：专属高佣 1、免费申样 2、优质视频投放 3、视频素材支持 4
const RIGHTS = [
  { value: 1, word: 'high-commission', name: '专属高佣' },
  { value: 2, word: 'free-sample', name: '免费申样' },
  { value: 4, word: 'video-material', name: '视频素材支持' },
  { value: 3, word: 'video-boost', name: '优质视频投放' },
];
// 达人等级 → 额度分档（LV0-1、LV2-3、LV4-5、LV6-7）
const BANDS = [['l01', 'LV0-1'], ['l23', 'LV2-3'], ['l45', 'LV4-5'], ['l67', 'LV6-7']];
const bandOf = (level) => (level <= 1 ? 'l01' : level <= 3 ? 'l23' : level <= 5 ? 'l45' : 'l67');
const gapMs = () => Number(process.env.JST_BUYIN_GAP_MS ?? 1200);
const sendGapMs = () => Number(process.env.JST_INVITE_GAP_MS ?? 60000);
export const ledgerPath = () => process.env.JST_INVITE_LEDGER || join(homedir(), '.jst', 'invites.jsonl');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 百应给的达人 uid 是每次搜索临时加密的，真发时现搜现用，不存下来；输出里只给缩写
const short = (uid) => (uid && uid.length > 16 ? `${uid.slice(0, 10)}…${uid.slice(-4)}` : uid);

function listArg(text, name) {
  const items = [...new Set(String(text ?? '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean))];
  if (!items.length) throw usage(`${name} 必填，多个用逗号分开`);
  return items;
}

function rightsArg(text) {
  if (text === undefined) return [1, 2]; // 默认勾专属高佣（卡片上显示「可聊高佣」，不设比例）和免费申样
  if (String(text).trim() === 'none') return [];
  const asked = listArg(text, '--rights').map((part) => {
    const r = RIGHTS.find((x) => x.word === part || x.name === part);
    if (!r) throw usage(`--rights：${part} 不是 ${RIGHTS.map((x) => `${x.word}（${x.name}）`).join('、')} 之一`);
    return r.value;
  });
  // 按页面上的顺序
  return RIGHTS.map((r) => r.value).filter((v) => asked.includes(v));
}

/** 本周额度：按店铺所在档位（shop_gmv_type）取，基础额度 = total - used。 */
function quotaOf(rights) {
  const tier = (rights?.online_rights || [])[Number(rights?.shop_gmv_type) - 1];
  if (!tier) return null;
  const bands = {};
  for (const [key, label] of BANDS) {
    bands[key] = { label, left: Number(tier[`total_${key}`] || 0) - Number(tier[`used_${key}`] || 0), total: Number(tier[`total_${key}`] || 0) };
  }
  return { shopTier: tier.shop_type_name, bands, replyRate: rights.reply_rate ?? null };
}

/** 台账里发过的抖音号。 */
export function invitedBefore() {
  const file = ledgerPath();
  if (!existsSync(file)) return new Map();
  const seen = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r.outcome === 'ACCEPTED') seen.set(r.dy, r.at);
    } catch { /* 坏行跳过 */ }
  }
  return seen;
}

function remember(record) {
  const file = ledgerPath();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, JSON.stringify(record) + '\n', { mode: 0o600 });
}

/** 按抖音号在达人广场里找，只认 aweme_id 完全相同的那一位。 */
async function findDaren(buyin, dy) {
  const data = await buyin.post('/square_pc_api/square/search_feed_author', { page: 1, refresh: false, type: 1, query: dy, filters: {} });
  const hits = (data?.list || []).filter((x) => x?.author_base?.aweme_id === dy);
  return hits.length === 1 ? hits[0] : hits.length ? 'MANY' : null;
}

/** 这位达人的卡片：平台推荐的商品（使用平台推荐商品打开时）和每个商品的申样设置，照页面原样。 */
async function cardFor(buyin, uid) {
  const data = await buyin.get('/connection/pc/im/card/sender/msg', { card_type: 0, is_open_feed: true, uid });
  const info = data?.invite_card_info;
  const setting = (info?.buy_sample_info || []).filter((p) => p?.product_id);
  const titles = Object.fromEntries((info?.product_infos || []).map((p) => [p.product_id, p.base_info?.title || '']));
  return { setting, titles };
}

/**
 * 卡片上的专属佣金：照页面「设置」弹窗交的字段填进每款的 orient_cos_ratio_detail，卡发出去对这位达人生效。
 * 这位达人这款已经有专属佣金的，页面不许改，照原样带上。
 */
export function withCommission(setting, rate) {
  if (rate === undefined) return setting;
  return setting.map((p) => {
    const detail = p.orient_cos_ratio_detail || {};
    if (detail.orient_kol_cos_ratio !== undefined) return p;
    return {
      ...p,
      orient_cos_ratio_detail: {
        orient_kol_cos_ratio: rate,
        time_radio: 'long',
        valid_time: LONG_TERM,
        suggest_orient_kol_cos_ratio: detail.suggest_orient_kol_cos_ratio,
      },
    };
  });
}

export function sendBody({ uid, content, rights, setting, phone, wechat, ewid }) {
  return {
    receiver_messages: [{ receiver: { account_id: uid, account_type: ACCOUNT_TYPE } }],
    message_content: {
      invite_card: {
        content,
        rights: rights.map((right) => ({ right })),
        product_ids: setting.map((p) => p.product_id),
        product_setting: setting,
        is_open_feed: true,
      },
      contact_info: { phone, wechat },
    },
    event_param: { client_form: 'pc', web_did: ewid, seraph_did: '', x_pigeon_did: '' },
    source: SOURCE,
    entry_point: ENTRY_POINT,
  };
}

export const invite = {
  name: 'invite',
  summary: '在巨量百应达人广场给达人发「邀约带货」卡片（默认预览，--execute 才发）',
  flags: { dy: 'string', text: 'string', wechat: 'string', phone: 'string', rights: 'string', skip: 'string', commission: 'string', execute: 'boolean' },
  help: `  --dy <抖音号,…>        必填，最多 ${MAX_DAREN} 位，要和抖音号完全一致；台账里发过的跳过
  --text <邀约信息>        必填，${MAX_TEXT} 字以内（不写微信号、手机号：卡片上另有联系方式）
  --wechat <微信号>        必填，卡片上留的我们的微信
  --phone <手机号>         可选，卡片上留的我们的手机（不给就是「未设置」）
  --rights <…>             专属权益，默认 high-commission,free-sample（专属高佣不设比例、免费申样）；可选 ${RIGHTS.map((r) => `${r.word}（${r.name}）`).join('、')}，或 none
  --skip <关键词,…>        推荐商品里标题含这些词的不放进卡片（页面上点「删除」），如 草帽
  --commission <比例>      可选，专属佣金 1–${MAX_COMMISSION} 的整数：卡发出去就给这位达人开这个比例的长期专属佣金（要勾专属高佣）；不给就不开
  --execute                真发：每位之间隔约 ${sendGapMs() / 1000} 秒；平台回 biz_success_count 1 记为 ACCEPTED 并记进台账（${'~/.jst/invites.jsonl'}，JST_INVITE_LEDGER 可改）
  商品用平台按每位达人推荐的（页面「使用平台推荐商品」）。
  要先在调试版 Chrome 里打开并登录百应（https://buyin.jinritemai.com/dashboard），最好停在达人广场页。`,
  needsSession: false,
  needsClient: false,
  async run({ args, openBuyinPage = openBuyin }) {
    const dys = listArg(args.dy, '--dy');
    if (dys.length > MAX_DAREN) throw usage(`--dy 一次最多 ${MAX_DAREN} 位，收到 ${dys.length} 位`);
    const content = String(args.text ?? '').trim();
    if (!content) throw usage('--text 必填：邀约信息');
    if (content.length > MAX_TEXT) throw usage(`--text 最多 ${MAX_TEXT} 字，现在 ${content.length} 字`);
    const wechat = String(args.wechat ?? '').trim();
    if (!/^[A-Za-z][-_A-Za-z0-9]{5,19}$/.test(wechat)) throw usage(`--wechat 必填，要像微信号（字母开头 6–20 位），收到 ${wechat || '空'}`);
    const phone = String(args.phone ?? '').trim();
    if (phone && !/^1[3-9]\d{9}$/.test(phone)) throw usage(`--phone 要是 11 位手机号，收到 ${phone}`);
    const rights = rightsArg(args.rights);
    const skip = args.skip === undefined ? [] : listArg(args.skip, '--skip');
    const commission = args.commission === undefined ? undefined : Number(args.commission);
    if (commission !== undefined) {
      if (!Number.isInteger(commission) || commission < 1 || commission > MAX_COMMISSION) throw usage(`--commission 要是 1–${MAX_COMMISSION} 的整数，收到 ${args.commission}`);
      if (!rights.includes(1)) throw usage('--commission 要勾专属高佣（--rights 里有 high-commission）');
    }

    const before = invitedBefore();
    const buyin = await openBuyinPage();
    const quota = quotaOf(await buyin.get('/connection/pc/im/shop_contact_rights_info'));
    const ewid = await buyin.ewid();
    if (!ewid) throw new CliError('百应页面还没发过带 ewid 的请求：在调试版 Chrome 里刷新一下百应的达人广场页再跑（什么都没发）', 1, 'FAILED');
    const left = Object.fromEntries(Object.entries(quota?.bands || {}).map(([k, v]) => [k, v.left]));

    // 先全部查一遍（只读）
    const darens = [];
    for (const dy of dys) {
      if (before.has(dy)) {
        darens.push({ dy, canInvite: false, why: `${before.get(dy)} 已经邀约过（台账）` });
        continue;
      }
      await sleep(gapMs());
      const hit = await findDaren(buyin, dy);
      if (!hit || hit === 'MANY') {
        darens.push({ dy, canInvite: false, why: hit ? '达人广场里这个抖音号对上不止一位' : '达人广场里搜不到这个抖音号' });
        continue;
      }
      const base = hit.author_base;
      const row = { dy, nickname: base.nickname, level: base.author_level, fans: base.fans_num, uid: base.uid };
      // 台账只记得这个命令发过的卡；在百应页面上手发的、台账以前发的也要认出来（11-14 有有Youyo 被发了第二次）
      await sleep(gapMs());
      const talked = await buyin.post('/connection/pc/im/chat/batch/status', { receivers: [{ account_id: base.uid }] });
      const was = (Array.isArray(talked) ? talked : []).find((r) => r?.receiver?.account_id === base.uid);
      if (was && Number(was.status) !== 1) {
        darens.push({ ...row, canInvite: false, why: `百应里已经联系过（状态 ${was.status}${was.hover_text ? `：${was.hover_text}` : ''}）` });
        continue;
      }
      await sleep(gapMs());
      const check = await buyin.get('/connection/pc/im/account_check', { account_type: 1, account_id: base.uid, account_app_id: 1128 });
      const band = bandOf(Number(base.author_level ?? 0));
      let why = '';
      if (!check?.is_passed) why = `百应说现在不能邀约（${check?.invite_notice_info?.notice_text || `popwindow_type ${check?.popwindow_type ?? '-'}`}）`;
      else if (check?.need_strong_template) why = '平台要求用结构化模板邀约，这个命令不做，到页面上发';
      else if (Number(check?.popwindow_type ?? -1) !== -1) why = `页面会先弹窗（popwindow_type ${check.popwindow_type}），到页面上看`;
      else if (quota && left[band] <= 0) why = `本周 ${quota.bands[band].label} 的邀约额度用完了`;
      if (why) {
        darens.push({ ...row, canInvite: false, why });
        continue;
      }
      await sleep(gapMs());
      const card = await cardFor(buyin, base.uid);
      card.setting = card.setting.filter((p) => !skip.some((w) => (card.titles[p.product_id] || '').includes(w)));
      if (!card.setting.length) {
        darens.push({ ...row, canInvite: false, why: skip.length ? '平台推荐的商品去掉 --skip 的以后一款不剩' : '平台没给这位推荐商品' });
        continue;
      }
      if (quota) left[band] -= 1;
      darens.push({ ...row, canInvite: true, why: '可以邀约', setting: withCommission(card.setting, commission), products: card.setting.map((p) => card.titles[p.product_id] || p.product_id) });
    }

    const ready = darens.filter((d) => d.canInvite);
    const shown = (d) => {
      const { uid, setting, ...rest } = d;
      return { ...rest, ...(uid ? { uid: short(uid) } : {}) };
    };
    const card = { content, rights: rights.map((v) => RIGHTS.find((r) => r.value === v).name), phone, wechat, ...(commission === undefined ? {} : { commission }) };
    if (!args.execute) {
      return {
        outcome: 'PREVIEW',
        quota,
        card,
        willInvite: ready.length,
        darens: darens.map(shown),
        request: ready[0] ? { method: 'POST', url: `https://buyin.jinritemai.com${SEND_PATH}`, body: sendBody({ ...ready[0], uid: short(ready[0].uid), content, rights, phone, wechat, ewid: short(ewid) }) } : null,
        notes: ['只是预览，什么都没发。真发加 --execute'],
      };
    }

    let accepted = 0;
    for (const [i, d] of ready.entries()) {
      if (i > 0) await sleep(sendGapMs());
      let result;
      try {
        const data = await buyin.post(SEND_PATH, sendBody({ ...d, content, rights, phone, wechat, ewid }));
        result = Number(data?.biz_success_count) === 1 && !Number(data?.biz_failed_count)
          ? { outcome: 'ACCEPTED' }
          : { outcome: 'REJECTED', why: `平台回 成功 ${data?.biz_success_count ?? '-'} / 失败 ${data?.biz_failed_count ?? '-'}` };
      } catch (e) {
        if (e instanceof CliError && (e.exitCode === 76 || e.exitCode === 77)) {
          d.sent = { outcome: 'STOPPED', why: e.message };
          throw Object.assign(e, { message: `${e.message}（已发 ${accepted} 位，台账里有）` });
        }
        result = { outcome: 'UNKNOWN', why: `发了但没拿到确定的结果：${e.message}（不要重发，到百应「合作消息」里看）` };
      }
      d.sent = result;
      remember({ at: new Date().toISOString(), dy: d.dy, nickname: d.nickname, outcome: result.outcome, why: result.why ?? '', products: d.setting.map((p) => p.product_id), wechat, phone, ...(commission === undefined ? {} : { commission }) });
      if (result.outcome === 'ACCEPTED') accepted += 1;
      if (result.outcome === 'UNKNOWN') break; // 结果不确定就停，不接着发
    }
    return {
      outcome: accepted === ready.length && ready.length > 0 ? 'ALL_ACCEPTED' : accepted ? 'PARTIAL' : 'NONE_SENT',
      accepted,
      card,
      darens: darens.map((d) => ({ ...shown(d), ...(d.sent ? { result: d.sent.outcome, resultWhy: d.sent.why } : {}) })),
      ledger: ledgerPath(),
      notes: ['ACCEPTED 是平台收下了（biz_success_count 1），没有读回；达人那边看到卡片要她打开抖音。回复在百应「合作消息」里'],
    };
  },
};
