import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { mergePreviousVideoRows, mergeVideoAnswers } from '../video-utils.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const collector = path.join(root, 'collector.mjs');

test('video answers merge all statuses and incomplete reads retain previous rows', () => {
  const a = { materialId: 'a', title: '投放中' };
  const b = { materialId: 'b', title: '已暂停' };
  const c = { materialId: 'c', title: '已删除' };
  const merged = mergeVideoAnswers([
    { complete: true, rows: [a] },
    { complete: true, rows: [b, a] },
    { complete: true, rows: [c] },
  ]);
  assert.equal(merged.complete, true);
  assert.deepEqual(merged.rows.map((row) => row.materialId), ['a', 'b', 'c']);

  const partial = mergeVideoAnswers([{ complete: true, rows: [a] }, {}, { complete: true, rows: [c] }]);
  assert.equal(partial.complete, false);
  const restored = mergePreviousVideoRows(partial.rows, [b], partial.complete);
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
    window: { start: '2026-12-14' }, listings: [{ rows: [plan] }],
  }));
  for (const name of ['heat', 'search', 'boost', 'heating']) fs.writeFileSync(path.join(fixtures, `${name}.json`), '{}');
  fs.writeFileSync(path.join(fixtures, 'videos.json'), JSON.stringify({
    complete: true,
    rows: [{ materialId: 'zero-video', title: '零消耗也要保留', metrics: {} }],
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
  fs.writeFileSync(path.join(fixtures, 'uni.json'), JSON.stringify({ window: { start: '2026-12-14' }, listings: [{ rows: [plan] }] }));
  fs.writeFileSync(path.join(fixtures, 'videos.json'), '{}');
  execFileSync(process.execPath, [collector, '--from-dir', fixtures], { env, stdio: 'pipe' });
  const second = JSON.parse(fs.readFileSync(path.join(output, 'live.json'), 'utf8'));
  assert.equal(second.videoMain.length, 1, 'an empty degraded read must not erase the daily report');
  assert.equal(second.videoMain[0].materialId, 'zero-video');
});

test('同名素材缺完整编号时保留原行，不按标题或账号内短号合并', () => {
  const rows = [{ title: '同名', id: '1' }, { title: '同名', id: '1' },
    { materialId: '111', title: '同名' }, { materialId: '222', title: '同名' }];
  assert.equal(mergeVideoAnswers([{ rows, complete: true }]).rows.length, 4);
  assert.equal(mergePreviousVideoRows(rows, [], false).length, 4);
});
