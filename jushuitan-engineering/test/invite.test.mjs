// invite 的离线测试：假的百应页面，不连浏览器、不发真实请求。数据都是编的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.mjs';

process.env.JST_BUYIN_GAP_MS = '0';
process.env.JST_INVITE_GAP_MS = '0';

const TEXT = '老师好~我们是测试品牌，想邀请老师挑几款免费试戴，老师加一下卡片上的微信~';
const BASE = ['--text', TEXT, '--wechat', 'Test-0001', '--phone', '13800000000'];
const tier = { shop_type_name: '1万≤上周结算金额<10万', total_l01: 2500, total_l23: 2500, total_l45: 1000, total_l67: 200, used_l01: 0, used_l23: 0, used_l45: 1000, used_l67: 0 };
const AUTHORS = {
  dy_aaa: { uid: 'v2_aaaaaaaaaaaaaaaaaaaaaaaa01', nickname: '编的达人甲', author_level: 3, fans_num: 1000 },
  dy_bbb: { uid: 'v2_bbbbbbbbbbbbbbbbbbbbbbbb02', nickname: '编的达人乙', author_level: 2, fans_num: 2000 },
  dy_blocked: { uid: 'v2_cccccccccccccccccccccccc03', nickname: '检查不过', author_level: 2, fans_num: 10 },
  dy_lv5: { uid: 'v2_dddddddddddddddddddddddd04', nickname: '额度用完', author_level: 5, fans_num: 10 },
  dy_talked: { uid: 'v2_eeeeeeeeeeeeeeeeeeeeeeee05', nickname: '页面上发过卡', author_level: 2, fans_num: 10 },
};
const SETTING = (uid) => [
  { product_id: `p1_${uid.slice(-2)}`, author_sample_status: 0, orient_cos_ratio_detail: { suggest_orient_kol_cos_ratio: 11, cos_ratio_range: { low: 5, high: 80, low_v2: 5 } } },
  { product_id: `p2_${uid.slice(-2)}`, author_sample_status: 0 },
];

function fakeBuyin({ send = () => ({ biz_success_count: 1, biz_failed_count: 0 }), ewid = 'e'.repeat(32) } = {}) {
  const calls = [];
  const page = {
    ewid: async () => ewid,
    async get(path, query) {
      calls.push({ method: 'GET', path, query });
      if (path.endsWith('/shop_contact_rights_info')) return { shop_gmv_type: 1, online_rights: [tier] };
      if (path.endsWith('/account_check')) return { is_passed: query.account_id !== AUTHORS.dy_blocked.uid, popwindow_type: -1, need_strong_template: false };
      if (path.endsWith('/card/sender/msg')) return { invite_card_info: { buy_sample_info: SETTING(query.uid), product_infos: [{ product_id: `p1_${query.uid.slice(-2)}`, base_info: { title: '编的帽子' } }] } };
      throw new Error(`没有 GET ${path}`);
    },
    async post(path, body) {
      calls.push({ method: 'POST', path, body });
      if (path.endsWith('/search_feed_author')) {
        const a = AUTHORS[body.query];
        return { list: [{ author_base: { uid: 'v2_other', aweme_id: `${body.query}_x`, author_level: 1 } },
          ...(a ? [{ author_base: { ...a, aweme_id: body.query } }] : [])] };
      }
      if (path.endsWith('/chat/batch/status')) {
        return body.receivers.map(({ account_id }) => ({ receiver: { account_id }, status: account_id === AUTHORS.dy_talked.uid ? 2 : 1, hover_text: '' }));
      }
      if (path.endsWith('/shangda/msgs/send')) return send(body);
      throw new Error(`没有 POST ${path}`);
    },
  };
  return { calls, open: async () => page };
}

async function run(argv, buyin = fakeBuyin()) {
  let out = '';
  let err = '';
  const code = await main(['invite', ...argv], {
    loadSession: async () => { throw new Error('invite 不该取聚水潭令牌'); },
    openBuyinPage: buyin.open,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
  });
  let json = null;
  try { json = JSON.parse(out); } catch { /* 不是 JSON */ }
  return { code, json, err };
}

const freshLedger = () => { process.env.JST_INVITE_LEDGER = join(mkdtempSync(join(tmpdir(), 'jst-invite-')), 'invites.jsonl'); return process.env.JST_INVITE_LEDGER; };

test('预览：只认抖音号完全相同的，检查不过、额度用完的不发，什么都不发', async () => {
  freshLedger();
  const b = fakeBuyin();
  const { code, json } = await run(['--dy', 'dy_aaa,dy_blocked,dy_lv5,dy_none', ...BASE], b);
  assert.equal(code, 0);
  assert.equal(json.outcome, 'PREVIEW');
  assert.equal(json.willInvite, 1);
  const by = Object.fromEntries(json.darens.map((d) => [d.dy, d]));
  assert.equal(by.dy_aaa.canInvite, true);
  assert.deepEqual(by.dy_aaa.products, ['编的帽子', 'p2_01']);
  assert.match(by.dy_blocked.why, /不能邀约/);
  assert.match(by.dy_lv5.why, /额度用完/);
  assert.match(by.dy_none.why, /搜不到/);
  assert.ok(!b.calls.some((c) => c.path.endsWith('/msgs/send')));
  assert.ok(!JSON.stringify(json).includes(AUTHORS.dy_aaa.uid), '完整的 uid 不输出');
});

test('请求体照页面录到的：一位一条、account_type 24、推荐商品和申样设置原样、web_did 是 ewid', async () => {
  freshLedger();
  const sent = [];
  const b = fakeBuyin({ send: (body) => { sent.push(body); return { biz_success_count: 1, biz_failed_count: 0 }; } });
  const { code, json } = await run(['--dy', 'dy_aaa,dy_bbb', ...BASE, '--execute'], b);
  assert.equal(code, 0);
  assert.equal(json.outcome, 'ALL_ACCEPTED');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], {
    receiver_messages: [{ receiver: { account_id: AUTHORS.dy_aaa.uid, account_type: 24 } }],
    message_content: {
      invite_card: { content: TEXT, rights: [{ right: 1 }, { right: 2 }], product_ids: ['p1_01', 'p2_01'], product_setting: SETTING(AUTHORS.dy_aaa.uid), is_open_feed: true },
      contact_info: { phone: '13800000000', wechat: 'Test-0001' },
    },
    event_param: { client_form: 'pc', web_did: 'e'.repeat(32), seraph_did: '', x_pigeon_did: '' },
    source: 5,
    entry_point: 2,
  });
  assert.deepEqual(sent[1].message_content.invite_card.product_ids, ['p1_02', 'p2_02']);
});

test('发过的记进台账，再跑同一个抖音号不发', async () => {
  const ledger = freshLedger();
  await run(['--dy', 'dy_aaa', ...BASE, '--execute']);
  const lines = readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].outcome, 'ACCEPTED');
  const b = fakeBuyin();
  const { code, json } = await run(['--dy', 'dy_aaa', ...BASE, '--execute'], b);
  assert.equal(code, 1);
  assert.equal(json.outcome, 'NONE_SENT');
  assert.match(json.darens[0].why, /已经邀约过/);
  assert.ok(!b.calls.some((c) => c.path.endsWith('/msgs/send')));
});

test('平台回失败记 REJECTED，整体 PARTIAL、退出码 1', async () => {
  freshLedger();
  let n = 0;
  const b = fakeBuyin({ send: () => (++n === 2 ? { biz_success_count: 0, biz_failed_count: 1 } : { biz_success_count: 1, biz_failed_count: 0 }) });
  const { code, json } = await run(['--dy', 'dy_aaa,dy_bbb', ...BASE, '--execute'], b);
  assert.equal(code, 1);
  assert.equal(json.outcome, 'PARTIAL');
  assert.equal(json.darens.find((d) => d.dy === 'dy_bbb').result, 'REJECTED');
});

test('发的时候出错（结果不确定）就停下，不接着发后面的', async () => {
  freshLedger();
  let n = 0;
  const b = fakeBuyin({ send: () => { n += 1; throw new Error('连接断了'); } });
  const { code, json } = await run(['--dy', 'dy_aaa,dy_bbb', ...BASE, '--execute'], b);
  assert.equal(code, 1);
  assert.equal(n, 1);
  assert.equal(json.darens.find((d) => d.dy === 'dy_aaa').result, 'UNKNOWN');
});

test('参数不对：没微信、正文超长、超过 20 位，都在打开页面之前拒绝', async () => {
  freshLedger();
  let opened = false;
  const b = { open: async () => { opened = true; return {}; } };
  for (const argv of [
    ['--dy', 'dy_aaa', '--text', TEXT, '--phone', '13800000000'],
    ['--dy', 'dy_aaa', ...BASE.slice(2), '--text', '字'.repeat(151)],
    ['--dy', Array.from({ length: 21 }, (_, i) => `d${i}`).join(','), ...BASE],
    ['--dy', 'dy_aaa', ...BASE, '--rights', 'free'],
  ]) {
    const { code } = await run(argv, b);
    assert.equal(code, 2, argv.join(' '));
  }
  assert.equal(opened, false);
});

test('页面还没有 ewid：不发，提示刷新', async () => {
  freshLedger();
  const { code, err } = await run(['--dy', 'dy_aaa', ...BASE, '--execute'], fakeBuyin({ ewid: '' }));
  assert.equal(code, 1);
  assert.match(err, /ewid/);
});

test('--skip：标题含关键词的商品不放进卡片', async () => {
  freshLedger();
  const sent = [];
  const b = fakeBuyin({ send: (body) => { sent.push(body); return { biz_success_count: 1, biz_failed_count: 0 }; } });
  const { code } = await run(['--dy', 'dy_aaa', ...BASE, '--skip', '帽子', '--execute'], b);
  assert.equal(code, 0);
  assert.deepEqual(sent[0].message_content.invite_card.product_ids, ['p2_01']);
  assert.deepEqual(sent[0].message_content.invite_card.product_setting, [SETTING(AUTHORS.dy_aaa.uid)[1]]);
});

test('不给手机号：卡片上手机号留空', async () => {
  freshLedger();
  const sent = [];
  const b = fakeBuyin({ send: (body) => { sent.push(body); return { biz_success_count: 1, biz_failed_count: 0 }; } });
  const { code } = await run(['--dy', 'dy_aaa', '--text', TEXT, '--wechat', 'Test-0001', '--execute'], b);
  assert.equal(code, 0);
  assert.deepEqual(sent[0].message_content.contact_info, { phone: '', wechat: 'Test-0001' });
});

test('withCommission：照页面填长期专属佣金，已有专属佣金的款不动', async () => {
  const { withCommission } = await import('../src/commands/invite.mjs');
  const setting = [
    { product_id: '1', orient_cos_ratio_detail: { suggest_orient_kol_cos_ratio: 11, cos_ratio_range: { low: 5, high: 80 } } },
    { product_id: '2', orient_cos_ratio_detail: { orient_kol_cos_ratio: 25, valid_time: '2027-01-01 00:00:00' } },
  ];
  assert.equal(withCommission(setting, undefined), setting);
  const [one, two] = withCommission(setting, 20);
  assert.deepEqual(one.orient_cos_ratio_detail, { orient_kol_cos_ratio: 20, time_radio: 'long', valid_time: '3000-01-01 00:00:00', suggest_orient_kol_cos_ratio: 11 });
  assert.equal(two, setting[1]);
});

test('invite --commission：超过 25 或不是整数都不发', async () => {
  for (const bad of ['26', '0', '20.5', 'x']) {
    const { invite } = await import('../src/commands/invite.mjs');
    await assert.rejects(invite.run({ args: { dy: 'a', text: 'x', wechat: 'Test-0001', commission: bad }, openBuyinPage: () => { throw new Error('不该开页面'); } }), /--commission/);
  }
});

test('invite：台账里没有、但百应里已经联系过的不发', async () => {
  freshLedger();
  const r = await run(['--dy', 'dy_talked,dy_aaa', ...BASE]);
  const t = r.json.darens.find((d) => d.dy === 'dy_talked');
  assert.equal(t.canInvite, false);
  assert.match(t.why, /已经联系过/);
  assert.equal(r.json.darens.find((d) => d.dy === 'dy_aaa').canInvite, true);
});
