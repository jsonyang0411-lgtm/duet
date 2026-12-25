import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const collector = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'collector.mjs');
const cell = (value, valueStr = String(value)) => ({ value, valueStr });

test('collector exposes normalized heating and real boost net/refund metrics', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-feature-fields-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const fixtures = path.join(temp, 'fixtures');
  fs.mkdirSync(fixtures);
  fs.writeFileSync(path.join(fixtures, 'uni.json'), JSON.stringify({
    window: { start: '2026-12-14' },
    listings: [{ rows: [{
      id: 'plan-1', name: '今日大计划', status: { deliveryTypeName: 'Disable' },
      stats: { overall: { costYuan: 1 }, basic: { costYuan: 1 } },
    }] }],
  }));
  fs.writeFileSync(path.join(fixtures, 'videos.json'), JSON.stringify({ complete: true, rows: [] }));
  for (const name of ['heat', 'search']) fs.writeFileSync(path.join(fixtures, `${name}.json`), '{}');
  fs.writeFileSync(path.join(fixtures, 'heating.json'), JSON.stringify({ rows: [{
    id: 'heat-1', name: '弱量加热', createTime: '2026-12-14 00:00:00',
    mode: { label: '控成本投放' }, status: { deliveryTypeName: 'DeliveryOk', delivery: '投放中' },
    metrics: { cost: cell(3), show: cell(0), click: cell(0), effectiveViewCount: cell(0), effectiveViewCost: cell(0) },
  }] }));
  fs.writeFileSync(path.join(fixtures, 'boost.json'), JSON.stringify({ rows: [{
    id: 'boost-1', name: '一键起量测试', status: { running: true, name: '投放中' },
    createTimeText: '2026-12-14 12:00:00', budgetYuan: 300,
    metrics: {
      stat_cost_for_roi2_assist: cell(179),
      show_cnt_for_roi2_assist: cell(2401),
      click_cnt_for_roi2_assist: cell(206),
      total_pay_order_count_for_roi2_assist: cell(6),
      total_pay_order_gmv_include_coupon_for_roi2_assist: cell(1180.5),
      total_order_settle_amount_for_roi2_1h_assist: cell(655.14),
      total_prepay_and_pay_settle_roi2_1h_assist: cell(3.66),
      total_prepay_and_pay_order_roi2_assist: cell(6.59),
      total_refund_order_gmv_for_roi2_1h_rate_assist: cell(0.445, '44.50%'),
    },
  }] }));

  execFileSync(process.execPath, [collector, '--from-dir', fixtures], {
    env: { ...process.env, DASHBOARD_DATA_DIR: path.join(temp, 'output'), QC_PLAN_ID: '', REMOTE_INGEST_URL: '', INGEST_TOKEN: '' },
    stdio: 'pipe',
  });
  const live = JSON.parse(fs.readFileSync(path.join(temp, 'output', 'live.json'), 'utf8'));
  const heating = live.plans.heating[0];
  assert.deepEqual(
    { cost: heating.cost, show: heating.show, click: heating.click, ctr: heating.ctr, effectiveViewCount: heating.effectiveViewCount, effectiveViewCost: heating.effectiveViewCost },
    { cost: 3, show: 0, click: 0, ctr: 0, effectiveViewCount: 0, effectiveViewCost: 0 },
  );
  assert.equal(heating.weak, false);
  assert.equal(heating.deliveryMinutes, 0);
  assert.equal(heating.deliverySince, live.meta.updatedAt);

  const boost = live.chase.boost[0];
  assert.equal(boost.netGmv, 655.14);
  assert.equal(boost.netRoi, 3.66);
  assert.equal(boost.payRoi, 6.59);
  assert.equal(boost.refundRate, 44.5);
  assert.equal(boost.flag, '退款率高 · 建议关');
  const total = live.overviewRows.find((row) => row.label === '一键起量合计');
  assert.equal(total.netRoi, 3.66);
  assert.equal(total.payRoi, 6.59);
  assert.equal(total.refundRate, 44.5);
});

test('直播加热只累计连续在投时间，暂停、删除、采集中断后重新计时', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-heating-time-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const output = path.join(dir, 'live.json');
  fs.writeFileSync(path.join(dir, 'uni.json'), JSON.stringify({ aavid: '1111', shopId: '2222' }));
  const active = { deliveryTypeName: 'DeliveryOk', switch: 'on' };
  const row = { id: 'A', createTime: '2020-01-01 00:00:00', metrics: { cost: cell(1), show: cell(1) } };
  function poll(status) {
    fs.writeFileSync(path.join(dir, 'heating.json'), JSON.stringify({ rows: [{ ...row, status }] }));
    execFileSync(process.execPath, [collector, '--from-dir', dir], {
      env: { ...process.env, DASHBOARD_DATA_DIR: dir, QC_POLL_SECONDS: '60', REMOTE_INGEST_URL: '', INGEST_TOKEN: '' },
      stdio: 'pipe',
    });
    return JSON.parse(fs.readFileSync(output)).plans.heating[0];
  }
  function seed(minutes, gap = 60) {
    const live = JSON.parse(fs.readFileSync(output));
    live.meta.updatedAt = new Date(Date.now() - gap * 1000).toISOString();
    live.plans.heating[0].deliverySince = new Date(Date.now() - minutes * 60000).toISOString();
    fs.writeFileSync(output, JSON.stringify(live));
  }
  assert.equal(poll(active).deliveryMinutes, 0);
  seed(29);
  assert.equal(poll(active).weak, false);
  seed(30);
  assert.equal(poll(active).weak, true);
  for (const stopped of [{ ...active, switch: 'off' }, { deliveryTypeName: 'Disable' }, { deliveryTypeName: 'Delete' }]) {
    seed(50);
    const paused = poll(stopped);
    assert.equal(paused.deliverySince, null);
    assert.equal(paused.weak, false);
    assert.equal(paused.cost, 1);
    assert.equal(poll(active).deliveryMinutes, 0);
  }
  seed(50, 300);
  assert.equal(poll(active).deliveryMinutes, 0);
});
