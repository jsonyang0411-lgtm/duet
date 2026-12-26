import { test } from 'node:test';
import assert from 'node:assert/strict';
import { camelKey, fromWire, snakeKey, toWire } from '../src/ark/wire-case.mjs';

test('snakeKey: the bundle\'s own results (round 19 spec: orders-aftersale §1.2) — a digit does not cut, a single capital is a piece of its own', () => {
    const cases = {
        returnsId: 'returns_id',
        sku2Id: 'sku2_id',
        imei1Code: 'imei1_code',
        snCode: 'sn_code',
        sNCode: 's_n_code',
        needCancelOldPickUpOrder: 'need_cancel_old_pick_up_order',
        level_1: 'level_1',
        attchs: 'attchs',
        h5Url: 'h5_url',
        taskName: 'task_name',
    };
    for (const [from, want] of Object.entries(cases)) assert.equal(snakeKey(from), want, from);
});

test('snakeKey: a key of capitals (and digits 1–9) of two or more characters stays; the underscores at the ends are kept; a one-letter key stays', () => {
    for (const k of ['SKU', 'APP_ID', 'SKU1', '_', 'a', 'A']) assert.equal(snakeKey(k), k, k);
    assert.equal(snakeKey('_privateKey'), '_private_key');
    assert.equal(snakeKey('trailingKey_'), 'trailing_key_');
    assert.equal(snakeKey('__dunderKey__'), '__dunder_key__');
});

test('camelKey is the reverse of the page\'s reading: s_n_code → sNCode, extra_json → extraJson, a key of capitals stays', () => {
    assert.equal(camelKey('s_n_code'), 'sNCode');
    assert.equal(camelKey('extra_json'), 'extraJson');
    assert.equal(camelKey('task_id'), 'taskId');
    assert.equal(camelKey('SKU'), 'SKU');
    assert.equal(camelKey('_lead_key'), '_leadKey');
});

test('toWire / fromWire walk objects and arrays at every depth, keep the order, and never touch a value', () => {
    const body = { taskName: 'x', input: { extra: { addTargets: [{ targetId: 'A', promotionPrice: '19.90' }], groupId: 7 } }, list: [[{ innerKey: 1 }]], text: 'someCamelText', nothing: null, gone: undefined };
    const wire = toWire(body);
    assert.deepEqual(Object.keys(wire), ['task_name', 'input', 'list', 'text', 'nothing', 'gone']);
    assert.deepEqual(wire.input.extra, { add_targets: [{ target_id: 'A', promotion_price: '19.90' }], group_id: 7 });
    assert.deepEqual(wire.list, [[{ inner_key: 1 }]]);
    assert.equal(wire.text, 'someCamelText');
    assert.equal(wire.nothing, null);
    assert.deepEqual(fromWire(wire.input.extra), body.input.extra);
});

test('toWire leaves a non-plain value as it is and does not mutate its input', () => {
    const when = new Date(0);
    const body = { someDate: when, nested: { someKey: 1 } };
    const wire = toWire(body);
    assert.equal(wire.some_date, when);
    assert.deepEqual(body, { someDate: when, nested: { someKey: 1 } });
    assert.equal(toWire('a'), 'a');
    assert.equal(toWire(null), null);
    assert.equal(toWire(5), 5);
});
