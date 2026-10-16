import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { BATCH_CEILING, BATCH_CEILING_MAX, ceilingOf, ceilingProblem, planTargets } from '../src/commands/qianchuan/create-batch-plan.mjs';
import { planOverallTargets } from '../src/commands/qianchuan/create-batch-overall-plan.mjs';
import { planFile, scratch } from './qianchuan-create-batch-helpers.mjs';
import { U1, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, overallFileTarget, overallOptsOf } from './qianchuan-create-batch-overall-helpers.mjs';

// --max-targets: the ceiling of a run (20 without it) raised or lowered to a whole number from 1 to 50, for both scenes, checked with the other arguments before anything is made, read or sent. The reason for
// the ceiling stands (CEILING_WHY): it is a judgment about what a person can read and clean up by hand, and the person who raises it takes that judgment over. Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
/** n made-up product ids (distinct) and the compact options of the overall scene for them. */
const products = (n) => Array.from({ length: n }, (_, i) => String(1000000000000001000n + BigInt(i)));
const compact = (n, over = {}) => overallOptsOf({ 'products-each': products(n).join(','), ...over });

test('ceilingOf: 20 without --max-targets; 1 to 50 as a plain whole number otherwise; anything else is a usage error that names the range and the default', () => {
    assert.equal(BATCH_CEILING, 20);
    assert.equal(BATCH_CEILING_MAX, 50);
    assert.equal(ceilingOf({}), 20);
    for (const v of ['1', '20', '21', '50']) assert.equal(ceilingOf({ 'max-targets': v }), Number(v), v);
    for (const bad of ['0', '51', '100', '1000', '-1', '1.5', 'x', '', '007', ' 5', '5 ']) {
        assert.throws(() => ceilingOf({ 'max-targets': bad }), (err) => err.exitCode === 2 && /--max-targets is a whole number from 1 to 50/.test(err.message) && /without it a run takes at most 20 targets/.test(err.message), JSON.stringify(bad));
    }
});

test('the planners take the ceiling of the run: 25 targets pass with --max-targets 25 and fail without it, and the result says which ceiling it used — for both scenes', () => {
    for (const plan of [planOverallTargets]) {
        assert.throws(() => plan(compact(25)), /the batch has 25 targets; at most 20 per run/);
        const { targets, ceiling } = plan(compact(25, { 'max-targets': '25' }));
        assert.equal(targets.length, 25);
        assert.equal(ceiling, 25);
        assert.equal(plan(compact(3)).ceiling, 20);
        assert.throws(() => plan(compact(6, { 'max-targets': '5' })), /the batch has 6 targets; at most 5 per run/);
    }
    // the 全域 batch's planner reads the same flag
    const uni = (n, over = {}) => ({ 'products-each': products(n).join(','), 'name-template': 'DY全域{n}', aweme: U1, bid: 'custom', budget: '300', roi: '2.5', qcpx: 'off', ...over });
    assert.throws(() => planTargets(uni(21)), /the batch has 21 targets; at most 20 per run/);
    assert.equal(planTargets(uni(21, { 'max-targets': '21' })).ceiling, 21);
});

test('a plan file counts against the ceiling of the run too, and the compact targets add to it', () => {
    const file = (n) => planFile({ targets: products(n).map((id, i) => overallFileTarget(i + 1, { name: `DY乘方文件${i + 1}`, pairs: [`${id}:${U1}`] })) }, scratch(), `t${n}.json`);
    assert.throws(() => planOverallTargets({ agreement: file(21) }), /the batch has 21 targets; at most 20 per run/);
    assert.equal(planOverallTargets({ agreement: file(21), 'max-targets': '30' }).targets.length, 21);
    assert.throws(() => planOverallTargets({ agreement: file(3), 'max-targets': '2' }), /at most 2 per run/);
    // the file's 3 and the compact 4 are 7 targets: over a ceiling of 5, within 7
    const both = (over) => ({ agreement: file(3), ...compact(4, { 'name-template': 'DY乘方紧凑{n}', aweme: U1, 'products-each': products(7).slice(3).join(',') }), ...over });
    assert.throws(() => planOverallTargets(both({ 'max-targets': '5' })), /the batch has 7 targets; at most 5 per run/);
    assert.equal(planOverallTargets(both({ 'max-targets': '7' })).targets.length, 7);
});

test('the ceiling error is the one the batch always printed (the uni batch is held byte for byte), with the ceiling of the run in it', () => {
    assert.equal(ceilingProblem(21).hint, 'Nothing was made, read or sent. Split the targets into more than one batch.');
    assert.match(ceilingProblem(21).message, /^\[USAGE\] the batch has 21 targets; at most 20 per run \(a judgment, not a platform limit/);
    assert.match(ceilingProblem(30, 25).message, /the batch has 30 targets; at most 25 per run/);
    assert.equal(ceilingProblem(51, 50).hint, ceilingProblem(21).hint);
    assert.equal(ceilingProblem(21).exitCode, 2);
});

test('a bad --max-targets is a usage error before any transport exists; a good one is in the result (batch.ceiling) and in the help', async () => {
    for (const bad of ['0', '51', 'x']) {
        const r = await go([...overallCompactFlags(), '--max-targets', bad], freshOverallBatch());
        assert.equal(r.code, 2, bad);
        assert.match(r.err, /--max-targets is a whole number from 1 to 50/);
        assert.equal(r.factory.sent.length, 0);
        assert.equal(r.factory.made, 0);
    }
    const r = await go([...overallCompactFlags(), '--max-targets', '30'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().batch.ceiling, 30);
    assert.match(batch.help, /--max-targets <n>/);
    assert.match(batch.help, /at most 20 per run/);
});
