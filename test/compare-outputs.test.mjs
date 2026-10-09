import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareJson } from '../tools/compare-outputs.mjs';

// Every number here is made up.
const page = { site: 'fxg', total: 3, transport: { kind: 'page' }, rows: [{ productId: 'a', stockNum: 5, name: 'x' }, { productId: 'b', stockNum: 6, name: 'y' }] };

test('the transport block is ignored, so two runs that differ only in how they travelled are identical', () => {
    const http = structuredClone(page);
    http.transport = { kind: 'http', platformRequests: 9 };
    assert.deepEqual(compareJson(page, http), { identical: true, differences: [], notes: [] });
});

test('differences are reported as paths, kinds, counts and ids — never as values', () => {
    const http = structuredClone(page);
    http.rows[1].stockNum = 999;
    http.rows[0].name = 'changed';
    http.total = 4;
    const r = compareJson(page, http);
    assert.equal(r.identical, false);
    assert.deepEqual(r.differences.map((d) => [d.path, d.kind, d.count]).sort(), [['rows[].name', 'value', 1], ['rows[].stockNum', 'value', 1], ['total', 'value', 1]]);
    assert.deepEqual(r.differences.find((d) => d.path === 'rows[].stockNum').ids, ['b']);
    assert.doesNotMatch(JSON.stringify(r), /999|changed/);
});

test('rows are matched by id: extra and missing rows are listed, a different order is its own finding', () => {
    const http = structuredClone(page);
    http.rows = [{ productId: 'b', stockNum: 6, name: 'y' }, { productId: 'c', stockNum: 1, name: 'z' }];
    const r = compareJson(page, http);
    assert.deepEqual(r.differences.map((d) => [d.kind, d.ids]).sort(), [['only-in-a', ['a']], ['only-in-b', ['c']]]);
    const swapped = structuredClone(page);
    swapped.rows.reverse();
    assert.deepEqual(compareJson(page, swapped).differences, [{ path: 'rows', kind: 'order', count: 1 }]);
});

test('rows without an id are matched by position, and a length difference is reported', () => {
    const a = { rows: [{ v: 1 }, { v: 2 }] };
    const b = { rows: [{ v: 1 }, { v: 3 }, { v: 4 }] };
    const r = compareJson(a, b);
    assert.deepEqual(r.differences.map((d) => [d.path, d.kind]).sort(), [['rows', 'length'], ['rows[].v', 'value']]);
});

test('missing keys, changed types and explicit ignores', () => {
    const a = { x: 1, y: 'a', z: { k: 1 }, live: 5 };
    const b = { x: '1', z: {}, w: 1, live: 6 };
    const r = compareJson(a, b, { ignore: ['transport', 'live'] });
    assert.deepEqual(r.differences.map((d) => [d.path, d.kind]).sort(), [['w', 'missing-in-a'], ['x', 'type'], ['y', 'missing-in-b'], ['z.k', 'missing-in-b']]);
});
