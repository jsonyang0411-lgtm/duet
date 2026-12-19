import test from 'node:test';
import assert from 'node:assert/strict';
import { taskNumbers } from '../task-numbers.mjs';

test('机器人短号按北京时间业务日切换，仅使用完整任务 ID', () => {
  const files = {
    'limits.json': { runtime: {} },
    'sessions/2026-12-18-index.json': { map: { '1000000000012586': 122, '1000000000022586': 123 }, retired: [1] },
  };
  const read = file => files[file];
  const now = new Date('2026-12-19T05:59:59+08:00');
  const m = taskNumbers(read, now);
  assert.equal(m.get('1000000000012586'), 122);
  assert.equal(m.get('1000000000022586'), 123);
  assert.equal(m.has('2586'), false);
  assert.equal(taskNumbers(read, new Date(+now + 1000)).size, 0);
  files['limits.json'].runtime.business_day_start_hour = 4;
  assert.equal(taskNumbers(read, now).size, 0);
});

test('编号重复、已停用或索引缺失时不显示短号', () => {
  for (const index of [null, {map:{a:1}}, {map:{a:1,b:1}, retired:[]}, {map:{a:1}, retired:[1]}]) {
    const read = file => file === 'limits.json' ? {runtime:{}} : index;
    assert.equal(taskNumbers(read, new Date()).size, 0);
  }
});
