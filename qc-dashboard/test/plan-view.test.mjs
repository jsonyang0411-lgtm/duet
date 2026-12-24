import assert from 'node:assert/strict';
import test from 'node:test';
import {
  budgetProgress, costControlGoal, hourLabels, isRunning, liveOptions, modeName, planGoal, reportOptions,
  reportQuery, sectionNote, selectLive, spendHistory,
} from '../public/plan-view.mjs';

function fixture() {
  const day = '2026-01-02';
  const rows = [
    { id: '101', scene: 'overall', bid: 'nobid', aweme: { id: '7' }, cost: 200, budgetYuan: 1000 },
    { id: '102', scene: 'overall', bid: 'custom', aweme: { id: '7' }, roi2Goal: 11.5 },
    { id: '103', scene: 'uni', bid: 'custom', aweme: { id: '8' } },
    { id: '104', scene: 'uni', bid: 'nobid', aweme: { id: '8' } },
  ];
  return {
    meta: { planId: '101', day }, plans: { main: rows },
    planSnapshots: Object.fromEntries(rows.map(p => [p.id,
      { meta: { day, planId: p.id, awemeId: p.aweme.id } }])),
    daySummaries: { 7: { planIds: ['101', '102'], cost: 230 }, 8: { planIds: ['103', '104'] } },
  };
}

test('四视图名称、预算进度及放量无目标 ROI，缺数与零分开', () => {
  const rows = fixture().plans.main;
  assert.deepEqual(rows.map(modeName), ['乘方 · 放量', '乘方 · 控本', '全域 · 控本', '全域 · 放量']);
  assert.equal(planGoal({ ...rows[0], roi2Goal: 11.5 }), null);
  assert.equal(planGoal(rows[1]), 11.5);
  assert.equal(budgetProgress(rows[0]), 20);
  assert.equal(budgetProgress({ ...rows[0], cost: 0 }), 0);
  assert.equal(budgetProgress({ ...rows[0], cost: null }), null);
  assert.equal(budgetProgress({ ...rows[0], budgetYuan: 0 }), null);
});

test('自动跟随与显式查看独立，场中换计划或全部暂停后保留同日快照', () => {
  const data = fixture();
  assert.equal(selectLive(data, 'follow').plan.id, '101');
  data.meta.planId = '102';
  assert.equal(selectLive(data, 'follow').plan.id, '102');
  assert.equal(selectLive(data, 'plan:101').snapshot.meta.planId, '101');
  assert.equal(isRunning({ isDelivering: false, status: { deliveryTypeName: 'DeliveryOk' } }), false);
  assert.equal(isRunning({ status: { switch: 'off', delivery: '投放中' } }), false);
  assert.equal(isRunning({ status: { switch: 'on', deliveryTypeName: 'LiveRoomOff' } }), false);
  for (const p of data.plans.main) p.status = { switch: 'off' };
  assert.deepEqual(liveOptions(data).map(o => o.value),
    ['follow', 'day:7', 'plan:101', 'plan:102', 'day:8', 'plan:103', 'plan:104']);
  assert.deepEqual(liveOptions({}), [{ value: 'follow', label: '跟随采集计划' }]);
});

test('达人合计限定当天计划，旧快照、错达人或缺计划不会显示在指定视图', () => {
  const data = fixture();
  data.daySummaries[7].planIds.push('103', '101');
  const day = selectLive(data, 'day:7');
  assert.deepEqual(day.rows.map(r => r.id), ['101', '102']);
  assert.equal(day.summary.cost, 230);
  data.planSnapshots[101].meta.day = '2026-01-01';
  data.planSnapshots[102].meta.awemeId = '8';
  for (const invalid of ['plan:101', 'plan:102', 'plan:404', 'day:404']) {
    assert.equal(selectLive(data, invalid).unavailable, true);
  }
});

test('分时快照保留零和未知，平台回调不产生负消耗或虚构的增量', () => {
  const points = [2.1, 2.1, 4.56, null, 5, 4.9].map(cost => ({ cost }));
  assert.deepEqual(spendHistory(points).map(p => p.delta), [null, 0, 2.46, null, null, null]);
  assert.deepEqual(spendHistory([]), []);
});

test('子模块区分平台不支持、真实空列表和失败保留的上次时间', () => {
  assert.equal(sectionNote({ status: 'ok' }), '');
  assert.equal(sectionNote({ status: 'empty' }), '暂无数据');
  assert.equal(sectionNote({ status: 'unsupported' }), '平台不支持');
  assert.match(sectionNote({ status: 'error', readAt: '2026-01-01T00:15:26Z' }), /接口异常.*08:15:26/);
  assert.doesNotMatch(sectionNote({ status: 'error', readAt: null }), /上次数据/);
  assert.equal(sectionNote({ status: 'error', readAt: null, message: '素材分时查询异常，暂无可用数据' }),
    '接口异常 · 暂无可用数据');
});

test('复盘和 CSV 用同一周期、达人、完整计划 ID 条件', () => {
  const id = '9988776655443322110';
  assert.deepEqual(reportOptions([{ id, awemeId: '7' }]).map(p => p.value), ['', 'awemeId:7', 'planId:' + id]);
  assert.equal(reportQuery('all', 'planId:' + id), 'scope=all&planId=' + id);
  assert.equal(reportQuery('7d', 'awemeId:7'), 'scope=7d&awemeId=7');
  assert.equal(reportQuery('2026-01-02', ''), 'scope=2026-01-02');
});

test('旧归档按原始模式标记，全天分时在手机和桌面均保留首尾且刻度不重叠', () => {
  assert.equal(modeName({ scene: 'overall', mode: '乘方 · CUSTOM' }), '乘方 · 控本');
  assert.equal(modeName({ scene: 'uni', mode: 'NO_BID' }), '全域 · 放量');
  assert.equal(planGoal({ mode: 'NO_BID', roi2Goal: 8 }), null);
  assert.deepEqual([...hourLabels(1, 360)], [0]);
  for (const width of [320, 640]) {
    const ticks = [...hourLabels(25, width)];
    assert.equal(ticks[0], 0);
    assert.equal(ticks.at(-1), 24);
    assert.ok(ticks.length <= Math.floor(width / 62) + 1);
  }
});

test('放量页匹配同达人同场景控成本目标，选中控本时只读自身', () => {
  const data = fixture();
  const plans = data.plans.main;
  const follow = selectLive(data, 'follow');
  const goal = () => costControlGoal(follow, plans);
  assert.equal(goal(), 11.5);
  assert.equal(costControlGoal(selectLive(data, 'day:7'), plans), 11.5);
  plans.push({ ...plans[1], id: '105', roi2Goal: 8 });
  assert.equal(goal(), null);
  plans.at(-1).isDelivering = true;
  assert.equal(goal(), 8);
  assert.equal(costControlGoal(selectLive(data, 'plan:102'), plans), 11.5);
  plans.at(-1).scene = 'uni';
  plans[1].aweme = { id: '8' };
  assert.equal(goal(), null);
});
