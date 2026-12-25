import assert from 'node:assert/strict';
import test from 'node:test';
import { canArchive } from '../snapshot-integrity.mjs';

test('有计划明细时，归档逐项核对日期和计划编号，不能用主计划的身份代替', () => {
  const meta = { day: '2026-12-01', complete: true, planId: '1' };
  const other = { ...meta, planId: '2' };
  const data = { meta, planSnapshots: { 1: { meta }, 2: { meta: other } } };
  assert.ok(canArchive(data));
  for (const bad of [{ day: '2026-11-30' }, { day: undefined }, { planId: '1' }, { planId: undefined }]) {
    data.planSnapshots[2].meta = { ...other, ...bad };
    assert.equal(canArchive(data), false);
  }
  assert.equal(canArchive({ meta: { complete: true, planId: '1' },
    planSnapshots: { 1: { meta: { complete: true, planId: '1' } } } }), false);
  assert.ok(canArchive({ meta: { complete: true, day: meta.day, planId: '' }, planSnapshots: {} }));
});
