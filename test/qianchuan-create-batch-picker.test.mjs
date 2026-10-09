import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { P, PRODUCTS, compactFlags, createsOf, freshBatch, makeGoBatch, product, writeRequests } from './qianchuan-create-batch-helpers.mjs';

// The product picker's check that `qianchuan plan-create-uni-product` makes where qc-create-precheck is merged (main since ce47f4f): before its verdict and again just before its send, the single
// command reads the picker for each product, and a product the picker marks unavailable (a plan of the same kind already holds it, a gray-out, an authorization missing …) BLOCKS the target with the
// page's own words. The batch runs the single command's own `run` for every target, so it gets that check for free: this file pins that, as the review of the batch asked once the check was
// merged — a refusal that shows in the sweep before the first create sends NOTHING for the whole batch; a refusal that only shows in a target's own round (the second lookup of the single
// command, just before ITS send) stops the batch at that target, after the targets before it were created and before anything of that target is sent.
//
// On a tree where the single command does not read the picker yet (this branch before it is merged) there is nothing to pin and the tests SKIP — the helpers of the fake platform have no picker then.
// Every id, name and number here is made up.

const HAS_PICKER = typeof P.listProducts === 'string' && typeof product.pickerRow === 'function';
const SKIP = HAS_PICKER ? false : 'plan-create-uni-product does not read the product picker in this tree (qc-create-precheck is not merged here): nothing to pin';
const go = makeGoBatch(batch);
const HOLDER = '1000000000000000401'; // a plan that holds a product (made up)
/** The state in which the picker marks product `id` as held by an existing 控成本 plan of the same 抖音号. */
const held = (id) => ({ picker: { [id]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: HOLDER } } } });
const lookups = (r, k) => r.factory.sent.filter((s) => s.path === P.listProducts && s.query.keyword === PRODUCTS[k - 1]).length;
const statuses = (r) => r.json().targets.map((t) => t.status);

test('a product the picker marks unavailable blocks ITS target in the sweep, with the page\'s words (the existing plan\'s id masked like the single command\'s own rows); a run is then refused up front and sends NOTHING — no create for the targets that were fine either', { skip: SKIP }, async () => {
    const pre = await go(compactFlags(), freshBatch(held(PRODUCTS[1])));
    assert.equal(pre.code, 0, pre.err);
    const res = pre.json();
    assert.deepEqual(statuses(pre), ['WOULD_CREATE', 'BLOCKED', 'WOULD_CREATE']);
    assert.match(res.targets[1].blocked[0], new RegExp(`^商品选择器不可选 ${PRODUCTS[1]}：.*existing-plan；已有计划 控成本 <digits>`), 'the product id of the target stays, the plan\'s id is a number of the platform\'s');
    assert.ok(!res.targets[1].blocked[0].includes(HOLDER));
    assert.equal(res.batchSummary.executable, false);
    assert.match(pre.err, /^\[PREVIEW_BLOCKED\] a run with --execute would send NOTHING: 1 target\(s\) would be refused/m);
    assert.deepEqual([1, 2, 3].map((k) => lookups(pre, k)), [1, 1, 1], 'one lookup of the picker per target in the sweep');
    const run = await go([...compactFlags(), '--execute'], freshBatch(held(PRODUCTS[1])));
    assert.equal(run.code, 1, run.err);
    assert.deepEqual(statuses(run), ['NOT_ATTEMPTED', 'BLOCKED', 'NOT_ATTEMPTED']);
    assert.deepEqual(writeRequests(run), [], 'not one write for any target');
    assert.equal(run.json().platformWrites, 0);
    assert.match(run.err, /^\[BATCH_REFUSED\] nothing was sent: 1 target\(s\) cannot be created as they stand — target 2 \("DY批量2"\): 商品选择器不可选 /m);
    assert.deepEqual([1, 2, 3].map((k) => lookups(run, k)), [1, 1, 1], 'the sweep only: no target ran, so no second round');
    // the full words, with the plan that holds the product, are the single command's own result in the block
    assert.match(run.json().targets[1].result.blocked[0], new RegExp(`已有计划 控成本 ${HOLDER}`));
});

test('a refusal that only shows in a target\'s OWN round — the single command\'s lookup just before its send — stops the batch at that target: the target before it was created, nothing of this one was sent, the rest are not attempted', { skip: SKIP }, async () => {
    let seen = 0;
    const r = await go([...compactFlags(), '--execute', '--wait-between', '0'], freshBatch(), { override: ({ url }, state) => {
        // the lookups of product 2: the sweep (1st), the first round of its own run (2nd), the check just before its send (3rd) — the platform changes its mind before the third
        if (url.pathname === P.listProducts && url.searchParams.get('keyword') === PRODUCTS[1]) {
            seen += 1;
            if (seen === 3) state.picker[PRODUCTS[1]] = { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: HOLDER } };
        }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.equal(seen, 3);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1, 'the second create was never sent');
    const block = r.json().targets[1];
    assert.deepEqual([block.planExists, block.platformWrites], [false, 0]);
    assert.match(block.why, /商品选择器不可选 /);
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3/m);
    assert.deepEqual(r.json().goOn.notAttempted.map((t) => t.n), [3]);
    assert.equal(lookups(r, 3), 1, 'nothing was asked about the third target after the stop');
});
