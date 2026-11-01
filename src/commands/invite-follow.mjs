// invite-follow：查发过邀约卡的达人回没回，回了或拒了就在这台 Mac 上弹通知。只读，不发私信。
// 百应的达人 uid 每次搜索都变，所以每位先搜一次，再每 20 位读一次状态
// （POST /connection/pc/im/chat/batch/status，达人广场按钮用的就是它）。
// 邀约时段不查：查询和发送的请求叠在一起容易触发风控。
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CliError, usage } from '../errors.mjs';
import { openBuyin } from '../buyin.mjs';
import { invitedBefore, ledgerPath } from './invite.mjs';

const STATUS_PATH = '/connection/pc/im/chat/batch/status';
const STATUS_WORDS = {
  1: '邀约带货', 2: '继续沟通 · 待回复', 3: '已拒绝', 4: '已建联', 99: '不能沟通', 100: '在线沟通', 101: '不能沟通',
};
const NOT_DELIVERED = 1; // 台账说发了、平台还是「邀约带货」：卡没到她那里
const WAITING = 2;
const REJECTED = 3;
const CONNECTED = 4;
const FINAL = new Set([REJECTED, CONNECTED, 99, 100, 101]);

const CHUNK = 20;
const DEFAULT_MAX = 20;
const FOLLOW_DAYS = 14;
const FRESH_EVERY_MIN = 25; // 发卡 2 天内多久查一次
const OLD_EVERY_MIN = 115;
const PROBLEM_EVERY_MS = 2 * 3600 * 1000;
const OPEN_HOURS = [9, 23]; // 北京时间
const SEND_WINDOWS = [['10:00', '11:40'], ['14:00', '16:40'], ['21:00', '22:40']]; // 和 kb 合作政策的邀约时段一致，各留出收尾时间

const gapMs = () => Number(process.env.JST_FOLLOW_GAP_MS ?? 4000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const statePath = () => join(dirname(ledgerPath()), 'invite-follow.json');
const changesPath = () => join(dirname(ledgerPath()), 'invite-follow.jsonl');
const beijing = (now) => new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(11, 16);

function closed(now) {
  const hhmm = beijing(now);
  if (hhmm < `${String(OPEN_HOURS[0]).padStart(2, '0')}:00` || hhmm >= `${OPEN_HOURS[1]}:00`) return `北京时间 ${OPEN_HOURS.join('～')} 点之外不查`;
  const window = SEND_WINDOWS.find(([from, to]) => hhmm >= from && hhmm < to);
  return window ? `邀约时段 ${window.join('–')} 不查（--now 可以强制查）` : '';
}

function readState() {
  if (!existsSync(statePath())) return { creators: {}, problem: null };
  try {
    const state = JSON.parse(readFileSync(statePath(), 'utf8'));
    return { problem: null, ...state, creators: state.creators || {} };
  } catch {
    return { creators: {}, problem: null };
  }
}

function saveState(state) {
  mkdirSync(dirname(statePath()), { recursive: true, mode: 0o700 });
  writeFileSync(statePath(), JSON.stringify(state, null, 1) + '\n', { mode: 0o600 });
}

/** 该查的抖音号：发卡 FOLLOW_DAYS 天内、还没有最终状态的，最久没查的先查。 */
export function dueCreators(sent, creators, now, max) {
  const due = [];
  for (const [dy, at] of sent) {
    const known = creators[dy] || {};
    const age = now - new Date(at);
    if (FINAL.has(known.status) || age > FOLLOW_DAYS * 86400000) continue;
    const every = (age < 2 * 86400000 ? FRESH_EVERY_MIN : OLD_EVERY_MIN) * 60000;
    if (known.checkedAt && now - new Date(known.checkedAt) < every) continue;
    due.push([known.checkedAt || '', dy]);
  }
  return due.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, max).map(([, dy]) => dy);
}

async function uidOf(buyin, dy) {
  const data = await buyin.post('/square_pc_api/square/search_feed_author', { page: 1, refresh: false, type: 1, query: dy, filters: {} });
  const hits = (data?.list || []).filter((x) => x?.author_base?.aweme_id === dy);
  return hits.length === 1 ? { uid: hits[0].author_base.uid, nickname: hits[0].author_base.nickname || '' } : null;
}

function macNotify(title, text) {
  execFile('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, text], () => {});
}

function tell(changes, notify) {
  const who = (c) => c.nickname || c.dy;
  for (const c of changes.slice(0, 4)) {
    if (c.to === CONNECTED) notify('百应：达人回复了邀约', `${who(c)} 回复了：去百应「合作消息」看她说什么`);
    else if (c.to === REJECTED) notify('百应：达人拒绝了邀约', `${who(c)} 拒绝了`);
    else notify('百应：邀约状态变了', `${who(c)} 现在是「${STATUS_WORDS[c.to] || c.to}」`);
  }
  if (changes.length > 4) notify('百应：还有达人回复', `另外还有 ${changes.length - 4} 位的状态变了：去百应「合作消息」看`);
}

export const inviteFollow = {
  name: 'invite-follow',
  summary: '查发过邀约卡的达人回没回，回了或拒了弹 Mac 通知（只读）',
  flags: { max: 'string', now: 'boolean', 'no-notify': 'boolean' },
  help: `  --max <数量>     这一轮最多查几位，默认 ${DEFAULT_MAX}（每位一次搜索，请求之间隔 ${gapMs() / 1000} 秒）
  --now            邀约时段和 ${OPEN_HOURS.join('～')} 点之外也查
  --no-notify      不弹通知，只输出
  台账是 invites.jsonl；查过的状态记在同目录的 invite-follow.json，状态变化记在 invite-follow.jsonl。`,
  needsSession: false,
  needsClient: false,
  async run({ args, openBuyinPage = openBuyin }) {
    const max = args.max === undefined ? DEFAULT_MAX : Number(args.max);
    if (!Number.isInteger(max) || max < 1 || max > 100) throw usage(`--max 要是 1–100 的整数，收到 ${args.max}`);
    const now = new Date();
    const why = args.now ? '' : closed(now);
    if (why) return { skipped: why };
    const notify = args['no-notify'] ? () => {} : macNotify;

    const state = readState();
    const sent = invitedBefore();
    const due = dueCreators(sent, state.creators, now, max);
    const summary = { checked: 0, notFound: [], changes: [], notDelivered: [] };
    const stamp = () => new Date().toISOString();

    const take = (dy, nickname, status, hoverText) => {
      const known = state.creators[dy] || {};
      const at = stamp();
      state.creators[dy] = { ...known, status, nickname: nickname || known.nickname || '', hoverText: hoverText || '', checkedAt: at };
      summary.checked += 1;
      if (status === NOT_DELIVERED) summary.notDelivered.push(dy);
      if (status === known.status) return;
      state.creators[dy].changedAt = at;
      if (status === WAITING || status === NOT_DELIVERED) return;
      const change = { at, dy, nickname: state.creators[dy].nickname, from: known.status ?? null, to: status, word: STATUS_WORDS[status] || String(status) };
      summary.changes.push(change);
      appendFileSync(changesPath(), JSON.stringify(change) + '\n', { mode: 0o600 });
    };

    try {
      if (due.length) {
        const buyin = await openBuyinPage();
        const batch = new Map();
        const flush = async () => {
          if (!batch.size) return;
          await sleep(gapMs());
          const rows = await buyin.post(STATUS_PATH, { receivers: [...batch.keys()].map((account_id) => ({ account_id })) });
          for (const row of Array.isArray(rows) ? rows : []) {
            const hit = batch.get(row?.receiver?.account_id);
            if (hit) take(hit.dy, hit.nickname, row.status, row.hover_text);
          }
          batch.clear();
          saveState(state);
        };
        for (const [i, dy] of due.entries()) {
          if (i > 0) await sleep(gapMs());
          const found = await uidOf(buyin, dy);
          if (!found) {
            summary.notFound.push(dy);
            state.creators[dy] = { ...state.creators[dy], checkedAt: stamp() }; // 搜不到的这轮记一下，不老堵在最前面
            continue;
          }
          batch.set(found.uid, { dy, nickname: found.nickname });
          if (batch.size >= CHUNK) await flush();
        }
        await flush();
      }
      state.problem = null;
      saveState(state);
    } catch (e) {
      const last = state.problem?.notifiedAt ? new Date(state.problem.notifiedAt) : null;
      const notifiedAt = !last || now - last >= PROBLEM_EVERY_MS ? stamp() : state.problem.notifiedAt;
      if (notifiedAt !== state.problem?.notifiedAt) notify('百应：这次查不了达人回复', `${e.message}。处理好以后会接着查`);
      state.problem = { why: e.message, at: stamp(), notifiedAt };
      saveState(state);
      tell(summary.changes, notify);
      throw e instanceof CliError ? e : new CliError(e.message);
    }
    tell(summary.changes, notify);
    const statuses = Object.values(state.creators).map((c) => c.status);
    return {
      ...summary,
      replied: statuses.filter((s) => s === CONNECTED).length,
      rejected: statuses.filter((s) => s === REJECTED).length,
      waiting: statuses.filter((s) => s === WAITING).length,
      sent: sent.size,
    };
  },
};
