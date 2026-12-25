import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { aggregateVideos, mergePreviousVideoRows } from '../video-utils.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const collector = path.join(root, 'collector.mjs');

test('离线回放完整列表直接替换，缺页时保留上次素材', () => {
  const a = { materialId: 'a', title: '投放中' };
  const b = { materialId: 'b', title: '已暂停' };
  const c = { materialId: 'c', title: '已删除' };
  assert.deepEqual(mergePreviousVideoRows([a, c], [b], true), [a, c]);
  const restored = mergePreviousVideoRows([a, c], [b], false);
  assert.deepEqual(new Set(restored.map((row) => row.materialId)), new Set(['a', 'b', 'c']));
});

test('offline collector keeps zero-cost videos and does not erase them after a stop', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-video-report-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const fixtures = path.join(temp, 'fixtures');
  const output = path.join(temp, 'output');
  fs.mkdirSync(fixtures);

  const plan = {
    id: 'plan-1', name: '今日大计划', status: { deliveryTypeName: 'Disable' },
    stats: { overall: { costYuan: 1 }, basic: { costYuan: 1 } },
  };
  fs.writeFileSync(path.join(fixtures, 'uni.json'), JSON.stringify({
    aavid: '1111', shopId: '2222', window: { start: '2026-12-14' }, listings: [{ rows: [plan] }],
  }));
  for (const name of ['heat', 'search', 'boost', 'heating']) fs.writeFileSync(path.join(fixtures, `${name}.json`), '{}');
  fs.writeFileSync(path.join(fixtures, 'videos.json'), JSON.stringify({
    complete: true,
    rows: [{ materialId: 'zero-video', title: '零消耗也要保留',
      metrics: { basic_stat_cost_for_roi2_v2: { value: 0 }, additional_delivery_stat_cost_for_roi2_assist: { value: 0 } } }],
  }));

  const env = {
    ...process.env,
    DASHBOARD_DATA_DIR: output,
    QC_PLAN_ID: '',
    REMOTE_INGEST_URL: '',
    INGEST_TOKEN: '',
  };
  execFileSync(process.execPath, [collector, '--from-dir', fixtures], { env, stdio: 'pipe' });
  const first = JSON.parse(fs.readFileSync(path.join(output, 'live.json'), 'utf8'));
  assert.equal(first.meta.planId, 'plan-1', 'a stopped plan with spend must still be collected');
  assert.equal(first.videoMain.length, 1);
  assert.equal(first.videoMain[0].materialId, 'zero-video');
  assert.equal(first.videoMain[0].cost, 0);

  plan.stats.overall.costYuan = 0;
  plan.stats.basic.costYuan = 0;
  fs.writeFileSync(path.join(fixtures, 'uni.json'), JSON.stringify({ aavid: '1111', shopId: '2222', window: { start: '2026-12-14' }, listings: [{ rows: [plan] }] }));
  fs.writeFileSync(path.join(fixtures, 'videos.json'), '{}');
  execFileSync(process.execPath, [collector, '--from-dir', fixtures], { env, stdio: 'pipe' });
  const second = JSON.parse(fs.readFileSync(path.join(output, 'live.json'), 'utf8'));
  assert.equal(second.videoMain.length, 1, 'an empty degraded read must not erase the daily report');
  assert.equal(second.videoMain[0].materialId, 'zero-video');
});

test('同名素材缺完整编号时保留原行，不按标题或账号内短号合并', () => {
  const rows = [{ title: '同名', id: '1' }, { title: '同名', id: '1' },
    { materialId: '111', title: '同名' }, { materialId: '222', title: '同名' }];
  assert.equal(mergePreviousVideoRows(rows, [], false).length, 4);
});

test('日报只累计各计划的日终值，按完整素材和达人隔离，保留真实零和缺数', () => {
  const materialId = '7222000011112222333';
  const day = '2026-12-04';
  const part = (planId, awemeId, cost, watch) => ({
    meta: { day, planId, awemeId, scene: 'overall', bid: planId === 'A' ? 'nobid' : 'custom' },
    videoMain: [{ materialId, cost, title: '同名', watch, click: null, ord: 0, gmv: cost * 3, netGmv: cost * 2 }],
  });
  const a = part('A', 'anchor', 10, 12);
  const today = { ...a, planSnapshots: { A: a, B: part('B', 'anchor', 30, 3), C: part('C', 'other', 7, null) } };
  const total = aggregateVideos([today]);
  assert.equal(total.plans.length, 3);
  assert.deepEqual(total.videoMain.map(r => r.cost), [40, 7]);
  const filtered = aggregateVideos([today], { awemeId: 'anchor' });
  assert.deepEqual(filtered.videoMain.map(r => [r.cost, r.watch, r.click, r.payRoi, r.roi, r.ord]), [[40, 15, null, 3, 2, 0]]);
  const single = aggregateVideos([today], { planId: 'B' });
  assert.equal(single.videoMain[0].cost, 30);
  assert.equal(single.plans.length, 3);
  assert.equal(aggregateVideos([today], { planId: 'C', awemeId: 'anchor' }).videoMain.length, 0);
  assert.equal(aggregateVideos([a]).videoMain[0].cost, 10);
});

test('历史日报整日剔除残缺档，避免只累计正常的子计划或错用旧视频', () => {
  const day = '2026-12-05';
  const meta = { day, complete: true, planId: 'A', scene: 'overall', awemeId: 'anchor' };
  const row = { materialId: '123', cost: 900 };
  const a = { meta, videoMain: [row], videoAssist: [row] };
  const sections = { heat: { status: 'ok' }, boost: { status: 'ok' }, search: { status: 'empty' },
    videos: { status: 'error' }, heating: { status: 'skipped' } };
  const bad = [
    { meta: { day } }, { meta, planSnapshots: { A: a, B: { meta: { ...meta, planId: 'B' } } } },
    { ...a, meta: { day }, planSnapshots: {} },
    { ...a, meta: { ...meta, complete: false } }, { ...a, meta: { ...meta, error: '读取异常' } },
    { ...a, meta: { ...meta, sections } }, { ...a, meta: { day, error: '旧档缺页' } },
    { ...a, meta: { day, sections } }, { ...a, planSnapshots: {} }, { ...a, videoMain: [null] }, { ...a, videoAssist: {} },
    ...[{ complete: false }, { error: '分页失败' }, { sections }, { day: '2026-12-04' },
      { planId: 'A' }, { complete: undefined }].map(patch => ({
      ...a, planSnapshots: { A: a, B: { meta: { ...meta, planId: 'B', ...patch } } },
    })),
  ];
  const valid = { meta: { ...meta, day: '2026-12-06', planId: 'C' }, videoMain: [{ ...row, cost: 0 }] };
  assert.equal(aggregateVideos([{ ...a, planSnapshots: { A: a } }]).videoMain[0].cost, 900);
  const report = aggregateVideos([...bad, valid]);
  assert.deepEqual(report.days, [valid.meta.day]);
  assert.deepEqual(report.plans.map(p => p.id), ['C']);
  assert.deepEqual(report.videoMain.map(v => [v.cost, v.ord]), [[0, null]]);
  assert.deepEqual(report.videoAssist, []);
  assert.deepEqual(aggregateVideos(bad, { planId: 'A' }).videoMain, []);
});
