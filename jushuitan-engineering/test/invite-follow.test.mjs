// invite-follow 的离线测试：假的百应页面，不连浏览器。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.mjs';
import { riskError } from '../src/errors.mjs';
import { dueCreators } from '../src/commands/invite-follow.mjs';

process.env.JST_FOLLOW_GAP_MS = '0';

const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

function ledger(rows) {
  const file = join(mkdtempSync(join(tmpdir(), 'jst-follow-')), 'invites.jsonl');
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  process.env.JST_INVITE_LEDGER = file;
  return file;
}
const accepted = (dy, h = 1) => ({ at: hoursAgo(h), dy, nickname: dy, outcome: 'ACCEPTED' });

function fakeBuyin(statuses, { failOn } = {}) {
  const calls = [];
  const page = {
    async post(path, body) {
      calls.push({ path, body });
      if (path.endsWith('/search_feed_author')) {
        if (body.query === failOn) throw riskError('百应限流或风控：操作频繁');
        return { list: body.query in statuses ? [{ author_base: { uid: `v2_${body.query}_${calls.length}`, aweme_id: body.query, nickname: `昵称${body.query}` } }] : [] };
      }
      if (path.endsWith('/chat/batch/status')) {
        return body.receivers.map(({ account_id }) => ({ receiver: { account_id }, status: statuses[account_id.split('_')[1]] }));
      }
      throw new Error(`没有 POST ${path}`);
    },
  };
  return { calls, open: async () => page };
}

async function run(argv, buyin) {
  let out = '';
  let err = '';
  const code = await main(['invite-follow', '--no-notify', ...argv], {
    loadSession: async () => { throw new Error('不该取聚水潭令牌'); },
    openBuyinPage: buyin.open,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
  });
  let json = null;
  try { json = JSON.parse(out); } catch { /* 不是 JSON */ }
  return { code, json, err };
}

test('回了和拒了的记成变化，待回复的不算，卡没到的单独列出', async () => {
  const file = ledger([accepted('dya'), accepted('dyb'), accepted('dyc'), accepted('dyd')]);
  const b = fakeBuyin({ dya: 2, dyb: 4, dyc: 3, dyd: 1 });
  const { code, json } = await run(['--now'], b);
  assert.equal(code, 0);
  assert.equal(json.checked, 4);
  assert.deepEqual(json.changes.map((c) => [c.dy, c.to]), [['dyb', 4], ['dyc', 3]]);
  assert.deepEqual(json.notDelivered, ['dyd']);
  assert.deepEqual([json.replied, json.rejected, json.waiting], [1, 1, 1]);
  assert.equal(readFileSync(file.replace('invites.jsonl', 'invite-follow.jsonl'), 'utf8').trim().split('\n').length, 2);
  assert.equal(b.calls.filter((c) => c.path.endsWith('/batch/status')).length, 1);
});

test('刚查过的不再查，已经有结果的以后不查', async () => {
  ledger([accepted('dya'), accepted('dyb')]);
  await run(['--now'], fakeBuyin({ dya: 2, dyb: 4 }));
  const again = fakeBuyin({ dya: 4, dyb: 4 });
  const { json } = await run(['--now'], again);
  assert.equal(json.checked, 0);
  assert.equal(again.calls.length, 0);
});

test('已有结果、超过 14 天、刚查过的都不在该查的名单里', () => {
  const now = new Date();
  const sent = new Map([['old', hoursAgo(72)], ['fresh', hoursAgo(1)], ['done', hoursAgo(1)], ['expired', hoursAgo(24 * 15)]]);
  const creators = {
    old: { status: 2, checkedAt: hoursAgo(1) }, // 发卡久了，隔 115 分钟才查
    fresh: { status: 2, checkedAt: hoursAgo(1) },
    done: { status: 4, checkedAt: hoursAgo(50) },
  };
  assert.deepEqual(dueCreators(sent, creators, now, 10), ['fresh']);
});

test('--max 限制一轮查几位，最久没查的先查', () => {
  const now = new Date();
  const sent = new Map([['a', hoursAgo(1)], ['b', hoursAgo(1)], ['c', hoursAgo(1)]]);
  assert.deepEqual(dueCreators(sent, { a: { checkedAt: hoursAgo(3) }, b: { checkedAt: hoursAgo(5) } }, now, 2), ['c', 'b']);
});

test('风控时停下，退出码 76，已查到的留着，下一轮接着查', async () => {
  const file = ledger([accepted('dya'), accepted('dyb')]);
  const { code, err } = await run(['--now'], fakeBuyin({ dya: 2, dyb: 2 }, { failOn: 'dyb' }));
  assert.equal(code, 76);
  assert.match(err, /风控/);
  const state = JSON.parse(readFileSync(file.replace('invites.jsonl', 'invite-follow.json'), 'utf8'));
  assert.match(state.problem.why, /风控/);
});

test('搜不到的列出来，不算查过状态', async () => {
  ledger([accepted('nobody')]);
  const { json } = await run(['--now'], fakeBuyin({}));
  assert.deepEqual(json.notFound, ['nobody']);
  assert.equal(json.checked, 0);
});

test('没发过卡时不开百应页面', async () => {
  const file = ledger([{ at: hoursAgo(1), dy: 'dyx', outcome: 'REJECTED' }]);
  const { json, code } = await run(['--now'], { open: async () => { throw new Error('不该开页面'); } });
  assert.equal(code, 0);
  assert.equal(json.checked, 0);
  assert.equal(existsSync(file), true);
});

test('--max 不是数字时报用法错误', async () => {
  ledger([]);
  const { code } = await run(['--now', '--max', 'abc'], fakeBuyin({}));
  assert.equal(code, 2);
});
