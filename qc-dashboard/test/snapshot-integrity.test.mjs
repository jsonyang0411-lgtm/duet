import assert from 'node:assert/strict';
import test from 'node:test';
import { canArchive } from '../snapshot-integrity.mjs';

test('只要一个计划读取异常，当日归档就保留上一轮；无需查询的分区不影响归档', () => {
  const sections = { heat: { status: 'ok' }, search: { status: 'empty' }, videos: { status: 'ok' },
    boost: { status: 'empty' }, heating: { status: 'empty' } };
  const meta = { complete: true, day: '2026-12-01', planId: '1', sections };
  const other = { ...meta, planId: '2', sections: { ...sections, heat: { status: 'unsupported' }, search: { status: 'skipped' } } };
  const snapshot = { meta, planSnapshots: { 1: { meta }, 2: { meta: other } } };
  assert.ok(canArchive(snapshot));
  assert.equal(canArchive({ ...snapshot, planSnapshots: {} }), false);
  for (const part of [{ complete: false }, { error: '缺页' }, { sections: null }, { sections: {} },
                      { sections: { ...sections, heat: { status: 'error' } } }]) {
    snapshot.planSnapshots[2].meta = { ...other, ...part };
    assert.equal(canArchive(snapshot), false);
  }
  assert.ok(canArchive({ meta: { complete: true } }));
});
