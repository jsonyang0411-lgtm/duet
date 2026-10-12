import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { PRODUCTS, compactFlags, createsOf, freshBatch, makeGoBatch } from './qianchuan-create-batch-helpers.mjs';

// `--scene uni|overall` of `qianchuan plan-create-batch`: the option itself. `uni` (the default) is the batch of 全域 · 推商品 plans as it was — the differential test holds that to the byte — and `overall`
// is the batch of 商品乘方 plans (qianchuan-create-batch-overall-*.test.mjs). What is tested here is only how the scene is chosen. Every id, name and number here is made up.

const go = makeGoBatch(batch);

test('--scene is an option of the command with a text value; the default scene is uni', () => {
    assert.equal(batch.options.scene.type, 'string');
    assert.equal(batch.DEFAULT_SCENE, 'uni');
    assert.deepEqual([...batch.SCENE_NAMES], ['uni', 'overall']);
});

test('a scene that is neither uni nor overall is a usage error that names the option and both values — before a transport exists, whatever else is wrong with the arguments', async () => {
    for (const bad of ['bogus', 'Uni', 'OVERALL', '', ' uni', 'uni,overall', 'all', 'shop']) {
        const r = await go([...compactFlags(), '--execute', `--scene=${bad}`], freshBatch());
        assert.equal(r.code, 2, `"${bad}": ${r.err}`);
        assert.match(r.err, /--scene must be uni .* or overall /, `"${bad}"`);
        assert.match(r.err, /\[USAGE\]/);
        assert.equal(r.factory.made, 0, `"${bad}": no transport`);
        assert.deepEqual(r.factory.sent, []);
        assert.equal(r.out, '');
    }
    // the scene comes first: with no targets at all the scene is what is wrong, and said
    const none = await go(['--scene', 'bogus'], freshBatch());
    assert.equal(none.code, 2);
    assert.match(none.err, /--scene must be uni/);
    assert.doesNotMatch(none.err, /no targets/);
    // a long value is cut in the message
    const long = await go([...compactFlags(), `--scene=${'x'.repeat(500)}`], freshBatch());
    assert.equal(long.code, 2);
    assert.ok(long.err.length < 800, `${long.err.length} characters`);
});

test('--scene needs a value, and given twice with different values is the parser\'s own usage error; with the same value twice it is the same as once', async () => {
    const none = await go([...compactFlags(), '--scene'], freshBatch());
    assert.equal(none.code, 2);
    assert.match(none.err, /--scene needs a value/);
    const next = await go([...compactFlags(), '--scene', '--execute'], freshBatch());
    assert.equal(next.code, 2);
    assert.match(next.err, /--scene needs a value, and the next argument is the option --execute/);
    const twice = await go([...compactFlags(), '--scene', 'uni', '--scene', 'overall'], freshBatch());
    assert.equal(twice.code, 2);
    assert.match(twice.err, /--scene was given twice with different values/);
    assert.equal(twice.factory.made, 0);
    const same = await go([...compactFlags(), '--scene', 'uni', '--scene=uni', '--wait-between', '0', '--execute'], freshBatch());
    assert.equal(same.code, 0, same.err);
    assert.equal(createsOf(same).length, 3);
});

test('--scene uni and no --scene at all are the same batch: the result a run prints is the same JSON, byte for byte (the full proof is the differential test)', async () => {
    const plain = await go([...compactFlags(), '--execute', '--wait-between', '0'], freshBatch());
    const named = await go([...compactFlags(), '--execute', '--wait-between', '0', '--scene', 'uni'], freshBatch());
    assert.equal(plain.code, 0, plain.err);
    assert.equal(named.code, 0, named.err);
    assert.deepEqual(JSON.parse(named.out).batch, JSON.parse(plain.out).batch, 'the uni batch says nothing about a scene');
    assert.equal(Object.hasOwn(JSON.parse(named.out).batch, 'scene'), false);
    assert.equal(named.out, plain.out);
    assert.equal(named.err, plain.err);
    assert.deepEqual(named.seen, plain.seen);
    assert.equal(PRODUCTS.length >= 3, true);
});
