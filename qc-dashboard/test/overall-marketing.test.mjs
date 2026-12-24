import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const collector = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'collector.mjs');

/** 用离线夹具（--from-dir）跑一轮采集，返回落盘的看板快照。 */
function collectSnapshot(t, listing, rows = [], liveRoom = {}, complete = true, heat = []) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-overall-marketing-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const fixtures = path.join(temp, 'fixtures');
  fs.mkdirSync(fixtures);
  fs.writeFileSync(path.join(fixtures, 'uni.json'), JSON.stringify({ window: { start: '2026-12-16' }, listings: [listing] }));
  fs.writeFileSync(path.join(fixtures, 'videos.json'), JSON.stringify({ complete, rows, liveRoom }));
  fs.writeFileSync(path.join(fixtures, 'heat.json'), JSON.stringify({ rows: heat }));
  for (const name of ['search', 'boost', 'heating']) fs.writeFileSync(path.join(fixtures, `${name}.json`), '{}');
  execFileSync(process.execPath, [collector, '--from-dir', fixtures], {
    env: { ...process.env, DASHBOARD_DATA_DIR: path.join(temp, 'output'), QC_PLAN_ID: '', REMOTE_INGEST_URL: '', INGEST_TOKEN: '' },
    stdio: 'pipe',
  });
  return JSON.parse(fs.readFileSync(path.join(temp, 'output', 'live.json'), 'utf8'));
}

function collectMeta(t, listing) {
  return collectSnapshot(t, listing).meta;
}

const planRow = (stats) => ({
  id: 'plan-1', name: '在投计划', status: { deliveryTypeName: 'DeliveryOk' }, stats,
});
const coreStats = { overall: { costYuan: 100, netRoi: 1.5 }, basic: { costYuan: 80, netRoi: 1.4 } };

test('乘方主计划：meta.overallMarketing 取 stats.overallMarketing.overall 三项', (t) => {
  const meta = collectMeta(t, {
    scene: 'overall',
    rows: [planRow({
      ...coreStats,
      overallMarketing: {
        overall: { roi: 3.01, costYuan: 302, settleAmountYuan: 303 },
        basic: { roi: 9.99, costYuan: 402, settleAmountYuan: 0 },
      },
    })],
  });
  assert.equal(meta.scene, 'overall');
  assert.deepEqual(meta.overallMarketing, { roi: 3.01, costYuan: 302, settleAmountYuan: 303 });
});

test('乘方主计划：缺 overallMarketing 时三项为 null，不拿净成交 ROI 顶替', (t) => {
  const meta = collectMeta(t, { scene: 'overall', rows: [planRow(coreStats)] });
  assert.deepEqual(meta.overallMarketing, { roi: null, costYuan: null, settleAmountYuan: null });
});

test('乘方主计划：overall 里个别项为 null / 缺失时逐项为 null（0 保留为 0）', (t) => {
  const meta = collectMeta(t, {
    scene: 'overall',
    rows: [planRow({ ...coreStats, overallMarketing: { overall: { roi: null, costYuan: 0 }, basic: {} } })],
  });
  assert.deepEqual(meta.overallMarketing, { roi: null, costYuan: 0, settleAmountYuan: null });
});

test('全域主计划：meta.overallMarketing 为 null', (t) => {
  const meta = collectMeta(t, {
    scene: 'uni',
    rows: [planRow({ ...coreStats, overallMarketing: { overall: { roi: 3.01, costYuan: 302, settleAmountYuan: 303 } } })],
  });
  assert.equal(meta.scene, 'uni');
  assert.equal(meta.overallMarketing, null);
});

test('listing 没写 scene 时按全域处理：meta.overallMarketing 为 null', (t) => {
  const meta = collectMeta(t, { rows: [planRow(coreStats)] });
  assert.equal(meta.overallMarketing, null);
});

test('乘方素材保留整体数据，区分零值和缺失，零展示不计算千次成本', (t) => {
  const { videoMain } = collectSnapshot(t, { scene: 'overall', rows: [planRow(coreStats)] }, [
    { materialId: '1', overall: { costYuan: 98.67, liveShowCount: 1163, liveWatchCount: 57, payOrderCount: 2 },
      metrics: { live_cvr_rate_for_roi2_v2: { value: 4.9 } } },
    { materialId: '2', overall: { liveShowCount: 0, liveWatchCount: 0, payOrderCount: 0 } },
    { materialId: '3', overall: {} },
  ]);
  assert.deepEqual(videoMain.map(r => [r.show, r.watch, r.click, r.clk, r.cpm, r.ctr, r.ord]), [
    [1163, 57, null, null, 84.84, 4.9, 2], [0, 0, null, null, null, null, 0], Array(7).fill(null),
  ]);
});

test('乘方总览只列基础消耗，素材明细仍含追投，分项不套用整体成交', (t) => {
  const plan = { scene: 'overall', rows: [planRow({ overall: { costYuan: 240.46 }, basic: { costYuan: 48.63 } })] };
  const rows = [{ materialId: '1', basic: { costYuan: 3.27 }, overall: { costYuan: 184.21, payOrderGmvYuan: 700 } }];
  const room = { basic: { costYuan: 45.36 }, overall: { costYuan: 56.25, payOrderGmvYuan: 1395.1 } };
  const snap = collectSnapshot(t, plan, rows, room);
  assert.deepEqual(snap.overviewRows.slice(0, 4).map(x => x.cost), [240.46, 48.63, 45.36, 3.27]);
  assert.equal(snap.videoMain[0].cost, 184.21);
  for (const r of snap.overviewRows.slice(2, 4)) assert.deepEqual([r.ord, r.gmv, r.netRoi], [null, null, null]);
  const missing = collectSnapshot(t, plan, rows, {}, false);
  for (const r of missing.overviewRows.slice(2, 4)) assert.deepEqual([r.cost, r.share], [null, null]);
});

test('追投净成交 ROI 用净成交金额，不能用支付 GMV', (t) => {
  const metrics = {
    stat_cost_for_roi2_assist: { value: 10 },
    total_pay_order_gmv_include_coupon_for_roi2_assist: { value: 100 },
    total_order_settle_amount_for_roi2_1h_assist: { value: 60 },
  };
  const snap = collectSnapshot(t, { scene: 'overall', rows: [planRow(coreStats)] }, [], {}, true,
    ['叠投', '铺底', '控本'].map(name => ({ name, metrics, mode: { name: name === '控本' ? '控成本追投' : '' } })));
  assert.deepEqual(snap.overviewRows.slice(4, 7).map(r => r.netRoi), [6, 6, 6]);
});

test('乘方素材调控消耗取千川原值，不重复计入整体，区分零值与缺失', (t) => {
  const snap = collectSnapshot(t, { scene: 'overall', rows: [planRow(coreStats)] }, [
    { materialId: '1', overall: { costYuan: 169.06 }, basic: { costYuan: 0.36 }, assist: { costYuan: 168.70 } },
    { materialId: '2', overall: { costYuan: 6.51 }, basic: { costYuan: 6.51 }, assist: { costYuan: 0 } },
    { materialId: '3', overall: { costYuan: 1 }, basic: { costYuan: 0 } },
  ]);
  assert.deepEqual(snap.videoMain.map(r => [r.cost, r.assistCost]), [[169.06, 168.70], [6.51, 0], [1, null]]);
  assert.equal(snap.overviewRows[3].cost, 6.87);
});

test('调控成交订单数直接取支付订单数，整体订单不累加调控订单', (t) => {
  const snap = collectSnapshot(t, { scene: 'overall', rows: [planRow(coreStats)] }, [
    { materialId: '1', overall: { costYuan: 3, payOrderCount: 5 }, assist: { payOrderCount: 2 } },
    { materialId: '2', overall: { costYuan: 2, payOrderCount: 1 }, assist: { payOrderCount: 0 } },
    { materialId: '3', overall: { costYuan: 1, payOrderCount: 0 } },
  ]);
  assert.deepEqual(snap.videoMain.map(r => [r.ord, r.assistOrd]), [[5, 2], [1, 0], [0, null]]);
});

test('乘方主计划按整体扣调控，退款只落在画面，支付和净成交分开计算', (t) => {
  const stats = {
    overall: { payOrderCount: 24, payOrderGmvYuan: 6564.4 },
    basic: { payOrderCount: 10, payOrderGmvYuan: 2554.2 },
    overallMarketing: { basic: { settleAmountYuan: 2249.2 }, overall: { settleAmountYuan: 6259.4 } },
  };
  const room = { basic: { costYuan: 146.82 },
    overall: { payOrderCount: 15, payOrderGmvYuan: 3949.3, netOrderAmountYuan: 3644.3 },
    assist: { payOrderCount: 5, payOrderGmvYuan: 1395.1 } };
  const video = { materialId: '1', basic: { costYuan: 36.84 },
    overall: { payOrderCount: 9, payOrderGmvYuan: 2615.1, netOrderAmountYuan: 2615.1 },
    assist: { payOrderCount: 9, payOrderGmvYuan: 2615.1 } };
  const run = () => collectSnapshot(t, { scene: 'overall', rows: [planRow(stats)] }, [video], room)
    .overviewRows.slice(2, 4).map(r => [r.ord, r.gmv, r.netRoi]);
  assert.deepEqual(run(), [[10, 2554.2, 15.32], [0, 0, 0]]);
  stats.overall.payOrderCount++;
  stats.overall.payOrderGmvYuan += 305;
  assert.deepEqual(run(), [[null, null, null], [null, null, null]]);
  stats.overall.payOrderCount--;
  stats.overall.payOrderGmvYuan -= 305;
  video.assist.payOrderCount--;
  video.assist.payOrderGmvYuan -= 305;
  stats.basic.payOrderCount++;
  stats.basic.payOrderGmvYuan += 305;
  stats.overallMarketing.basic.settleAmountYuan += 305;
  video.overall.netOrderAmountYuan -= 305;
  stats.overallMarketing.overall.settleAmountYuan -= 305;
  assert.deepEqual(run(), [[10, 2554.2, null], [1, 305, null]]);
});

test('乘方、全域及追投保留视频原始标题和话题，不套简称、不截断', (t) => {
  const title = '秋冬帽子选这顶，复古老钱风短檐爵士帽上身提气质还彰显时尚态度 #短檐爵士帽   #秋冬帽子';
  const rows = [{ materialId: '1', title, metrics: {
    basic_stat_cost_for_roi2_v2: { value: 3 },
    additional_delivery_stat_cost_for_roi2_assist: { value: 2 },
  } }, { materialId: '2', title: '其他超过十四个字的标题也要按原文保留 #帽子' }];
  for (const scene of ['overall', 'uni']) {
    const snap = collectSnapshot(t, { scene, rows: [planRow(coreStats)] }, rows);
    assert.deepEqual(snap.videoMain.map(r => r.title), rows.map(r => r.title));
    if (scene === 'uni') assert.equal(snap.videoAssist[0].title, title);
  }
});

test('追投按完整素材编号关联前八字，包内顺序、实时出价和原任务名均保留', (t) => {
  const videos = [
    { materialId: '10001824', title: '复古老钱风秋冬百搭的短檐爵士帽' },
    { materialId: '20001824', title: '英伦风复古报童帽，帽型非常棒' },
    { materialId: '30009968', title: '老钱风秋冬百搭的复古短檐爵士帽' },
    { materialId: '40007355', title: '老钱风秋冬百搭的短檐爵士帽' },
  ];
  const make = (id, ids) => ({ id, name: '控本-素材1824-300-出价54-1218',
    mode: { name: '控成本追投' }, status: { group: 'running' }, budgetYuan: '300', bidYuan: '50.4',
    materials: ids.map(materialId => ({ kind: 'video', materialId })) });
  const heat = [make('1', ['20001824', '10001824']), make('2', ['30009968']), make('3', [])];
  const snap = collectSnapshot(t, { scene: 'overall', rows: [planRow(coreStats)] }, videos, {}, true, heat);
  const [a,b,c] = snap.chase.kongBen.running;
  assert.deepEqual(a.videoTitles, ['英伦风复古报童帽', '复古老钱风秋冬百']);
  assert.equal(a.name, heat[0].name);
  assert.deepEqual([a.budget, a.bidYuan], [300, 50.4]);
  assert.deepEqual(b.videoTitles, ['老钱风秋冬百搭的']);
  assert.deepEqual(c.videoTitles, []);
});

test('复盘只保存原值和完整挂载顺序，缺净额不按净 ROI 倒推', (t) => {
  const ids = ['7716399493159616546', '7714960803032547355'];
  const task = { id: '10001', name: '双素材', mode: { code: 7 }, status: { group: 'running' },
    materials: ids.map(materialId => ({ kind: 'video', materialId })),
    metrics: { stat_cost_for_roi2_assist: { value: 123.83 },
      total_prepay_and_pay_settle_roi2_1h_assist: { value: 3.2 },
      total_order_settle_amount_for_roi2_1h_assist: { estimated: true, value: 396.26 },
      total_pay_order_count_for_roi2_assist: { known: false, value: 0 } } };
  const snapshot = collectSnapshot(t, { scene: 'overall', rows: [{ ...planRow(coreStats),
    budgetYuan: 1200, room: { id: '987654', statusName: 'Living' } }] }, [], {}, false, [task]);
  assert.equal(snapshot.meta.roomId, '987654');
  assert.equal(snapshot.recap.main.主计划.budgetYuan, 1200);
  assert.deepEqual(snapshot.chase.dieTou.running[0].materialIds, ids);
  assert.equal(snapshot.chase.dieTou.running[0].netGmv, null);
  const saved = snapshot.recap.tasks.rows[0];
  assert.equal(saved.metrics.stat_cost_for_roi2_assist, 123.83);
  assert.equal(saved.metrics.total_pay_order_count_for_roi2_assist, null);
  assert.equal(saved.metrics.total_order_settle_amount_for_roi2_1h_assist, null);
  assert.equal(snapshot.recap.videos.complete, false);
  assert.ok(!('opsLog' in snapshot.recap));
});

test('乘方汇总暂不一致时，画面与素材独立展示扣除调控后的明细，正式数值保持缺失', t => {
  const plan = { scene: 'overall', rows: [planRow(coreStats)] };
  const metrics = (payOrderCount, payOrderGmvYuan, netOrderAmountYuan) =>
    ({ payOrderCount, payOrderGmvYuan, netOrderAmountYuan });
  const room = { basic: { costYuan: 10 }, overall: metrics(3, 240, 180), assist: metrics(1, 40, 30) };
  const video = { materialId: '1', basic: { costYuan: 2 }, overall: metrics(1, 12, 12), assist: metrics(1, 12, 12) };
  const run = (complete = true) => collectSnapshot(t, plan, [video], room, complete).overviewRows.slice(2, 4);
  const values = row => [row.detailOrd, row.detailGmv, row.detailNetRoi];
  const rows = run();
  assert.deepEqual(rows.map(values), [[2, 200, 15], [0, 0, 0]]);
  for (const row of rows) assert.deepEqual([row.ord, row.gmv, row.netRoi], [null, null, null]);
  video.assist = metrics(2, null, 14);
  assert.deepEqual(run().map(values), [[2, 200, 15], [null, null, undefined]]);
  for (const row of run(false)) assert.ok(values(row).every(n => n == null));
});
