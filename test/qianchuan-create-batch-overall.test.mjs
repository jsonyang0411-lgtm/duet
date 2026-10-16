import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import * as single from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import { AAVID, OTHER_AAVID, SHOP, noSecrets, planFile, scratch, tabMovesTo } from './qianchuan-create-batch-helpers.mjs';
import { clockOf } from './qianchuan-pause-helpers.mjs';
import {
    OP_PATH, OVERALL_NAMES, P, PRODUCTS, U1, U2, createsOf, dayFromNow, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, overallFileTarget, pausesOf, planIdOf, quotaPaths, singleOverallFlags,
    writeRequests,
} from './qianchuan-create-batch-overall-helpers.mjs';

// `qianchuan plan-create-batch --scene overall` against a fake 千川 platform behind the REAL page transport and the REAL dispatcher: the preview of N targets, the run of N targets one after another, the
// pace, the request of each target (the same as plan-create-overall-product's, byte for byte), --pause-after-create for every target, the identity check, the two input forms, and that no plan quota is
// read. A batch of 商品乘方 plans is `qianchuan plan-create-overall-product` run once per target, as a batch of 全域 plans is plan-create-uni-product run once per target
// (qianchuan-create-batch.test.mjs is the same tests for that one). How a batch STOPS is in qianchuan-create-batch-overall-stop.test.mjs, interrupts in -overall-interrupt. Every id, name and number
// here is made up.

const go = makeGoBatchOverall(batch);
const goSingle = makeGoBatchOverall(single, 'plan-create-overall-product');
const hooksNow = () => interruptRegistry().hooks.length;

/** What the single command asks the platform, in order, for target 1: the requests are taken from a real run of it, so that the batch is held to whatever the single command does, not to a copy of it. */
const sequenceOf = async (extra) => (await goSingle([...singleOverallFlags(1), ...extra], freshOverallBatch())).seen;
const PREVIEW_READS = await sequenceOf([]);
const RUN_READS = await sequenceOf(['--execute']);
const RUN_READS_PAUSE = await sequenceOf(['--execute', '--pause-after-create']);

/** The single command's own run of target `k` on a platform on which the plans of the targets before it already exist (listed, ON), so that the plan it makes has the id the batch's k-th has. */
async function singleRun(k, extra = [], over = {}) {
    const state = freshOverallBatch(over);
    state.createCalls = k - 1;
    state.pauseCalls = k - 1;
    state.overallListed = [...state.overallListed, ...Array.from({ length: k - 1 }, (_, i) => ({ id: planIdOf(i + 1), name: OVERALL_NAMES[i] }))];
    const r = await goSingle([...singleOverallFlags(k), ...extra], state);
    const json = r.json();
    delete json.transport;
    return { ...r, json };
}

// ---- the preview ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('the reads of a preview are the single command\'s, three times over, and nothing else: no plan quota is asked (the 全域 batch asks two requests first), nothing is written — exit 0, PREVIEW_ONLY, platformWrites 0', async () => {
    const r = await go(overallCompactFlags(), freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...PREVIEW_READS, ...PREVIEW_READS, ...PREVIEW_READS]);
    assert.deepEqual(r.state.quotaReads, [], 'the quota endpoints were not asked');
    assert.ok(r.factory.sent.every((s) => !quotaPaths.includes(s.path)));
    assert.deepEqual(writeRequests(r), []);
    assert.deepEqual(r.state.bodies, []);
    assert.deepEqual(r.waits, [], 'a preview waits for nothing');
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.executed, res.overall, res.platformWrites], ['qianchuan', 'plan-create-batch', false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.batchSummary, { total: 3, wouldCreate: 3, blocked: 0, errors: 0, executable: true });
    assert.deepEqual(res.targets.map((t) => [t.n, t.name, t.status, t.source, t.index]), [[1, 'DY乘方1', 'WOULD_CREATE', 'products-each', 1], [2, 'DY乘方2', 'WOULD_CREATE', 'products-each', 2], [3, 'DY乘方3', 'WOULD_CREATE', 'products-each', 3]]);
    assert.deepEqual(res.targets.map((t) => [t.pairs, t.products, t.bid]), [0, 1, 2].map((i) => [[{ productId: PRODUCTS[i], awemeUid: U1 }], [PRODUCTS[i]], 'custom']));
    assert.ok(res.targets.every((t) => !Object.hasOwn(t, 'aweme')));
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome, i.name, i.batchTarget, i.blocked]), [['target-1', 'PREVIEW', 'DY乘方1', 1, false], ['target-2', 'PREVIEW', 'DY乘方2', 2, false], ['target-3', 'PREVIEW', 'DY乘方3', 3, false]]);
    assert.deepEqual([res.exists, res.wayBack, res.goOn], [[], null, null]);
    assert.match(res.note, /^nothing was written; add --execute to create the 3 plan\(s\) one after another/);
    assert.deepEqual([res.batch.scene, res.batch.targets, res.batch.ceiling, res.batch.pauseAfterCreate, res.batch.waitBetweenSeconds, res.batch.sources], ['overall', 3, 20, false, 2.5, { agreement: 0, productsEach: 3 }]);
    assert.ok(!r.err.includes('[PREVIEW_BLOCKED]'));
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('the quota: the batch says it did not ask — batch.quota is { asked: false, verdict NOT_ASKED, blocks: false } with the reason, and one note on stderr — and an account whose 标准推广 quota is spent blocks nothing', async () => {
    const r = await go(overallCompactFlags(), freshOverallBatch());
    const { quota } = r.json().batch;
    assert.deepEqual([quota.asked, quota.read, quota.verdict, quota.blocks, quota.needed], [false, false, 'NOT_ASKED', false, 3]);
    assert.match(quota.note, /not read for --scene overall/);
    assert.match(quota.note, /标准推广/);
    assert.match(quota.note, /plan-create-overall-product reads no plan limit either/);
    assert.match(quota.note, /the platform decides, target by target/);
    assert.ok(quota.note.length <= 400, `the note is printed cut at 400 characters (${quota.note.length})`);
    assert.equal(typeof quota.basis, 'string');
    assert.match(r.err, /^note: quota: not read for --scene overall: /m);
    // a 全域 batch against the same kind of platform would have asked, and a spent quota would have refused it; this one asks nothing, so nothing refuses it
    const spent = freshOverallBatch();
    spent.quotaAnswers = { diagnosis: { status_code: 0, message: 'success', data: {} }, check: { status_code: 0, message: 'success', data: { totalQuota: '50', usedQuota: '50' } } };
    const run = await go([...overallCompactFlags(), '--execute', '--wait-between', '0'], spent);
    assert.equal(run.code, 0, run.err);
    assert.deepEqual(spent.quotaReads, []);
    assert.equal(createsOf(run).length, 3);
});

test('each target\'s block holds the single command\'s WHOLE result of the same target — deep-equal, request and all — for a preview, a preview with --pause-after-create, and a real run', async () => {
    for (const [extra, label] of [[[], 'preview'], [['--pause-after-create'], 'preview with the pause'], [['--execute'], 'run']]) {
        const r = await go([...overallCompactFlags(), ...extra, ...(extra.includes('--execute') ? ['--wait-between', '0'] : [])], freshOverallBatch());
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        const res = r.json();
        for (const k of [1, 2, 3]) {
            const alone = await singleRun(k, extra);
            assert.equal(alone.code, 0, `${label} ${k}: ${alone.err}`);
            assert.deepEqual(res.targets[k - 1].result, alone.json, `${label}: target ${k} is the single command's result of that target`);
        }
    }
});

test('the request of every target is the single command\'s byte for byte: the create bodies of a run equal those of three runs of plan-create-overall-product (with --pause-after-create the pause bodies too)', async () => {
    for (const extra of [[], ['--pause-after-create']]) {
        const r = await go([...overallCompactFlags(), '--execute', '--wait-between', '0', ...extra], freshOverallBatch());
        assert.equal(r.code, 0, r.err);
        const alone = [];
        const alonePauses = [];
        for (const k of [1, 2, 3]) {
            const state = freshOverallBatch();
            state.createCalls = k - 1;
            state.pauseCalls = k - 1;
            const s = await goSingle([...singleOverallFlags(k), '--execute', ...extra], state);
            assert.equal(s.code, 0, s.err);
            alone.push(state.bodies[0]);
            alonePauses.push(...state.opBodies);
        }
        assert.deepEqual(r.state.bodies, alone, `the create bodies, ${extra.join(' ') || 'no pause'}`);
        assert.deepEqual(r.state.opBodies ?? [], alonePauses, 'the pause bodies');
        assert.deepEqual(createsOf(r).map((s) => [s.method, s.path, s.query.gfversion]), [1, 2, 3].map(() => ['POST', P.create, '1.0.0.1']));
        // the very text that left, target by target
        const wire = createsOf(r).map((s) => s.body);
        for (const k of [1, 2, 3]) {
            const state = freshOverallBatch();
            state.createCalls = k - 1;
            const s = await goSingle([...singleOverallFlags(k), '--execute', ...extra], state);
            assert.equal(createsOf(s)[0].body, wire[k - 1], `target ${k}: the JSON text on the wire`);
        }
    }
});

test('a preview with --pause-after-create shows both requests of every target — the create and the pause — and writes nothing', async () => {
    const r = await go([...overallCompactFlags(), '--pause-after-create'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.batch.pauseAfterCreate, true);
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['target-1', 'PREVIEW'], ['target-1:pause', 'PREVIEW'], ['target-2', 'PREVIEW'], ['target-2:pause', 'PREVIEW'], ['target-3', 'PREVIEW'], ['target-3:pause', 'PREVIEW']]);
    for (const t of res.targets) {
        assert.equal(t.result.pauseAfterCreate.status, 'PREVIEW');
        assert.equal(t.result.pauseAfterCreate.kind, 'overall');
        assert.equal(t.result.pauseAfterCreate.pause.request.path, OP_PATH);
        assert.deepEqual(t.result.pauseAfterCreate.pause.request.body.optType, 2);
    }
    assert.deepEqual(writeRequests(r), []);
});

test('the ceiling: a preview of 20 targets previews all 20 (the marker of each stderr line says [n/20]); 21 is a usage error before anything is asked', async () => {
    const r = await go(overallCompactFlags({ '--products-each': PRODUCTS.slice(0, 20).join(',') }), freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().targets.length, 20);
    assert.equal(r.seen.length, 20 * PREVIEW_READS.length);
    assert.match(r.err, /^note: \[20\/20\] "DY乘方20": preview WOULD_CREATE$/m);
    const over = await go(overallCompactFlags({ '--products-each': PRODUCTS.slice(0, 21).join(',') }), freshOverallBatch());
    assert.equal(over.code, 2);
    assert.deepEqual(over.factory.sent, []);
    assert.equal(over.factory.made, 0);
});

test('a batch of one target is a batch: previewed, then created, with no pause between targets', async () => {
    const flags = overallCompactFlags({ '--products-each': PRODUCTS[0] });
    const pre = await go(flags, freshOverallBatch());
    assert.equal(pre.json().targets.length, 1);
    const r = await go([...flags, '--execute'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().batchSummary.complete, true);
});

// ---- the page's rules, per target ------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a target the page would refuse is BLOCKED with the page\'s own words and the others are still previewed: the preview exits 0 with a loud line, executable false', async () => {
    const why = {
        'a name that is taken': [{ takenNames: new Set(['DY乘方2']) }, /计划名称重复，请修改/],
        'a dangerous word in the name': [{ dangerWords: ['危险词'] }, /计划名称含敏感词“危险词”/],
    };
    for (const [label, [over, words]] of Object.entries(why)) {
        const r = await go(overallCompactFlags(), freshOverallBatch(over));
        assert.equal(r.code, 0, `${label}: a preview cannot fail`);
        const res = r.json();
        assert.equal(res.batchSummary.executable, false, label);
        const blocked = res.targets.filter((t) => t.status === 'BLOCKED');
        assert.ok(blocked.length >= 1, label);
        assert.match(blocked[0].blocked[0], words, label);
        assert.match(r.err, /^\[PREVIEW_BLOCKED\] a run with --execute would send NOTHING: \d+ target\(s\) would be refused/m, label);
        assert.equal(res.targets.length, 3, `${label}: every target is previewed`);
        assert.deepEqual(writeRequests(r), [], label);
        assert.ok(res.items.every((i) => i.outcome === 'PREVIEW'), `${label}: the rows of a preview are previews`);
    }
});

test('a pair the multi form\'s list does not offer, a product the platform does not know and a shop the platform forbids each block the targets they concern — in the words of the single command', async () => {
    const noRow = await go(overallCompactFlags(), freshOverallBatch({ pairRows: { [`${PRODUCTS[1]}:${U1}`]: null } }));
    assert.deepEqual(noRow.json().targets.map((t) => t.status), ['WOULD_CREATE', 'BLOCKED', 'WOULD_CREATE']);
    assert.match(noRow.json().targets[1].blocked[0], /不在商品 <digits>|不在商品 \d+ 的多抖音号列表里/);
    const missing = await go(overallCompactFlags(), freshOverallBatch({ products: Object.fromEntries(Object.entries(freshOverallBatch().products).filter(([id]) => id !== PRODUCTS[2])) }));
    assert.deepEqual(missing.json().targets.map((t) => t.status), ['WOULD_CREATE', 'WOULD_CREATE', 'BLOCKED']);
    assert.match(missing.json().targets[2].blocked[0], new RegExp(`商品详情里没有这些商品：${PRODUCTS[2]}`));
    const forbidden = await go(overallCompactFlags(), freshOverallBatch({ shopLimitStatus: { shopLimitStatus: 2, reason: '店铺体验分低于60分' } }));
    assert.ok(forbidden.json().targets.every((t) => t.status === 'BLOCKED'));
    assert.match(forbidden.json().targets[0].blocked[0], /店铺体验分低于60分/);
});

test('an error in the preview of one target (a changed shape) is that target\'s alone: PREVIEW_ERROR with the error, the others are previewed, exit 1, nothing sent', async () => {
    let n = 0;
    const r = await go(overallCompactFlags(), freshOverallBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) { n += 1; return { status_code: 0, message: 'success', data: { productInfos: 'broken' } }; }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.equal(n, 1);
    const res = r.json();
    assert.deepEqual(res.targets.map((t) => t.status), ['WOULD_CREATE', 'PREVIEW_ERROR', 'WOULD_CREATE']);
    assert.equal(res.targets[1].error.code, 'SCHEMA_MISMATCH');
    assert.match(res.targets[1].error.message, /"productInfos" is a string, not an object/);
    assert.equal(res.batchSummary.errors, 1);
    assert.equal(res.batchSummary.executable, false);
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['target-1', 'PREVIEW'], ['target-2', 'FAILED'], ['target-3', 'PREVIEW']]);
    assert.deepEqual(writeRequests(r), []);
});

test('a wall, a lost login or another login met by the PREVIEW of a target ends the run where it is: no result, the code of the stop, the later targets not touched', async () => {
    let seen = 0;
    const r = await go(overallCompactFlags(), freshOverallBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) {
            seen += 1;
            return { __raw: { sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] } };
        }
        return undefined;
    } });
    assert.equal(r.code, 76, r.err);
    assert.equal(seen, 1);
    assert.equal(r.out, '');
    assert.equal(r.factory.sent.filter((s) => s.path === P.productDetail).length, 2, 'targets 1 and 2 only: the third was never asked about');
    assert.deepEqual(writeRequests(r), []);
    const login = await go(overallCompactFlags(), freshOverallBatch(), { override: ({ url }) => (url.pathname === P.shopLimitStatus ? { status_code: 40101, message: '登录信息已失效，请重新登录' } : undefined) });
    assert.equal(login.code, 77, login.err);
    assert.equal(login.factory.sent.filter((s) => s.path === P.shopLimitStatus).length, 1, 'stopped at the first');
});

// ---- the run ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a run: every target previewed, then the targets created ONE AFTER ANOTHER — each makes its own reads, its pre-send guards, the six plan listings, ONE create and its read-back — exit 0, VERIFIED, platformWrites 3', async () => {
    const before = hooksNow();
    const r = await go([...overallCompactFlags(), '--execute'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...PREVIEW_READS, ...PREVIEW_READS, ...PREVIEW_READS, ...RUN_READS, ...RUN_READS, ...RUN_READS], 'the exact order of every request');
    assert.equal(createsOf(r).length, 3);
    assert.deepEqual(pausesOf(r), []);
    assert.deepEqual(r.state.bodies.map((b) => b.orderName), OVERALL_NAMES);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [true, 'VERIFIED', 3]);
    assert.deepEqual(res.batchSummary, { total: 3, created: 3, paused: 0, notAttempted: 0, blocked: 0, errors: 0, stoppedAt: null, refusedUpFront: false, complete: true });
    assert.deepEqual(res.targets.map((t) => [t.n, t.status, t.adId, t.planState, t.planExists, t.exitCode]), [1, 2, 3].map((k) => [k, 'CREATED', planIdOf(k), 'on', true, 0]));
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome, i.adId]), [1, 2, 3].map((k) => [`target-${k}`, 'VERIFIED_SUCCESS', planIdOf(k)]));
    assert.deepEqual(res.exists.map((e) => [e.n, e.adId, e.planState, e.createVerified, e.paused]), [1, 2, 3].map((k) => [k, planIdOf(k), 'on', true, false]));
    assert.match(res.exists[0].planStateBasis, /--pause-after-create was not asked: nothing here paused it/);
    assert.equal(res.goOn, null);
    assert.deepEqual(res.wayBack.pause, [1, 2, 3].map((k) => `qianchuan plan-switch --id ${planIdOf(k)} --to off`), 'nothing paused them, so the way back starts with a pause');
    assert.equal(res.wayBack.deleteAgreements[0].targets.length, 3);
    assert.deepEqual(res.wayBack.deleteAgreements[0].targets[1], { id: planIdOf(2), to: 'deleted', from: 'DY乘方2' });
    assert.match(r.err, /^note: batch done: 3 plan\(s\) created and read back; the commands that undo them are in the result's wayBack$/m);
    assert.equal(hooksNow(), before, 'the interrupt hook is taken away at the end');
    noSecrets(r);
});

test('the pace: the pause (2.5 s) is made BETWEEN targets, after a target is read back and before the next target\'s first read of the run — not before the first, not after the last', async () => {
    const r = await go([...overallCompactFlags(), '--execute'], freshOverallBatch());
    assert.deepEqual(r.waits, [2500, 2500]);
    const afterSweep = 3 * PREVIEW_READS.length;
    assert.deepEqual(r.waitsAt, [afterSweep + RUN_READS.length, afterSweep + 2 * RUN_READS.length], 'each wait comes right after a whole run of the single command');
    const withHook = [];
    await go([...overallCompactFlags(), '--execute'], freshOverallBatch(), { onSleep: (ms, state) => withHook.push([ms, state.createCalls]) });
    assert.deepEqual(withHook, [[2500, 1], [2500, 2]]);
});

test('--wait-between sets the pause (0 = none); one target waits for nothing', async () => {
    const none = await go([...overallCompactFlags(), '--execute', '--wait-between', '0'], freshOverallBatch());
    assert.deepEqual(none.waits, []);
    assert.equal(createsOf(none).length, 3);
    const long = await go([...overallCompactFlags(), '--execute', '--wait-between', '7.5'], freshOverallBatch());
    assert.deepEqual(long.waits, [7500, 7500]);
    const explicit = await go([...overallCompactFlags(), '--execute', '--wait-between=60'], freshOverallBatch());
    assert.deepEqual(explicit.waits, [60000, 60000]);
    assert.deepEqual((await go([...overallCompactFlags(), '--wait-between', '9'], freshOverallBatch())).waits, [], 'a preview does not wait whatever it is told');
});

test('--pause-after-create applies to EVERY target: each create is followed at once by the pause of exactly that plan (create, pause, read, read), six writes in all, every plan read as off', async () => {
    const r = await go([...overallCompactFlags(), '--execute', '--pause-after-create'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...PREVIEW_READS, ...PREVIEW_READS, ...PREVIEW_READS, ...RUN_READS_PAUSE, ...RUN_READS_PAUSE, ...RUN_READS_PAUSE]);
    assert.deepEqual(writeRequests(r).map((s) => (s.path === P.create ? 'create' : 'pause')), ['create', 'pause', 'create', 'pause', 'create', 'pause']);
    assert.deepEqual(r.state.opBodies, [1, 2, 3].map((k) => ({ objects: [{ objectID: planIdOf(k), type: 1 }], optType: 2 })));
    const res = r.json();
    assert.deepEqual([res.overall, res.platformWrites], ['VERIFIED', 6]);
    assert.deepEqual(res.batchSummary, { total: 3, created: 3, paused: 3, notAttempted: 0, blocked: 0, errors: 0, stoppedAt: null, refusedUpFront: false, complete: true });
    assert.deepEqual(res.targets.map((t) => [t.status, t.planState, t.pauseVerified, t.result.pauseAfterCreate.status, t.result.pauseAfterCreate.planState, t.result.platformWrites]), [1, 2, 3].map(() => ['CREATED_AND_PAUSED', 'off', true, 'PAUSED', 'off', 2]));
    assert.deepEqual(res.targets.map((t) => t.result.pauseAfterCreate.kind), ['overall', 'overall', 'overall']);
    assert.deepEqual(res.items.map((i) => i.targetId), ['target-1', 'target-1:pause', 'target-2', 'target-2:pause', 'target-3', 'target-3:pause']);
    assert.ok(res.items.every((i) => i.outcome === 'VERIFIED_SUCCESS'));
    assert.deepEqual(res.wayBack.pause, [], 'every plan is read as off: nothing to pause');
    assert.deepEqual(res.exists.map((e) => [e.planState, e.paused]), [['off', true], ['off', true], ['off', true]]);
    assert.match(r.err, /^note: batch done: 3 plan\(s\) created and read back, 3 read as paused;/m);
    assert.deepEqual(r.waits, [2500, 2500]);
});

test('without --pause-after-create no pause is ever sent, whatever the plans; with it a pause that shows late (the platform\'s lag) is waited for and the target is still verified', async () => {
    assert.deepEqual(pausesOf(await go([...overallCompactFlags(), '--execute'], freshOverallBatch())), []);
    const lag = await go([...overallCompactFlags(), '--execute', '--pause-after-create'], freshOverallBatch({ pauseModes: ['lag', 'ok', 'ok'] }));
    assert.equal(lag.code, 0, lag.err);
    assert.deepEqual(lag.json().targets.map((t) => t.status), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    assert.deepEqual(lag.waits, [2500, 4000, 2500, 2500], 'target 1\'s pause read-back (2.5 s, 4 s: made by the target\'s own run), then the two pauses between targets');
});

test('a lag of the 乘方 table\'s total after a create (the platform\'s, seen on both real creates) is NOT waited for by the batch: the rows are the rows the table held before the send plus the plan just made, so the read is the whole list at once — the target is verified, nothing waited but the batch\'s own pause, and the result says which listing was taken for complete by the count', async () => {
    // the 乘方 table's total does not count a plan the run made for the first three reads of it
    let reads = 0;
    const state = freshOverallBatch({ summaryTotal: (rows, s) => (Object.keys(s.plans).length > 0 && reads++ < 3 ? rows - 1 : rows) });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS.slice(0, 2).join(',') }), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().targets.map((t) => t.status), ['CREATED', 'CREATED']);
    assert.deepEqual(r.waits, [2500], 'only the pause between the two targets: no wait for the total to catch up');
    assert.equal(createsOf(r).length, 2);
    const reads1 = r.json().targets[0].result.readBack.listingReads;
    assert.equal(reads1.reads, 1);
    assert.equal(reads1.settled, true);
    assert.equal(reads1.settledByCount.length, 1);
    assert.deepEqual([reads1.settledByCount[0].listing.includes('商品自选'), reads1.settledByCount[0].rows > reads1.settledByCount[0].total], [true, true], 'more rows than its total: the lag');
    assert.equal(r.json().targets[0].result.readBack.otherPlans.complete, true);
});

test('the timings of --pause-after-create are each target\'s own (the clock is injected): every target\'s result carries the numbers the single command measures', async () => {
    const r = await go([...overallCompactFlags(), '--execute', '--pause-after-create'], freshOverallBatch(), { now: clockOf() });
    assert.equal(r.code, 0, r.err);
    for (const t of r.json().targets) {
        const timings = t.result.pauseAfterCreate.timings;
        assert.equal(typeof timings.createAnswerToPauseAnsweredMs, 'number', `target ${t.n}`);
        assert.equal(typeof timings.createRequestToAnswerMs, 'number', `target ${t.n}`);
    }
});

// ---- the two input forms ----------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('the compact form and the plan file give the SAME requests: three runs of the same plans spelled both ways send the same bodies, in the same order, with the same reads', async () => {
    const file = planFile({ targets: [1, 2, 3].map((k) => overallFileTarget(k, { name: `DY乘方${k}`, pairs: undefined, product: PRODUCTS[k - 1], aweme: U1 })) });
    const viaFile = await go(['--scene', 'overall', '--agreement', file, '--execute', '--pause-after-create'], freshOverallBatch());
    const compact = await go([...overallCompactFlags(), '--execute', '--pause-after-create'], freshOverallBatch());
    assert.equal(viaFile.code, 0, viaFile.err);
    assert.equal(compact.code, 0, compact.err);
    assert.deepEqual(viaFile.state.bodies, compact.state.bodies);
    assert.deepEqual(viaFile.state.opBodies, compact.state.opBodies);
    assert.deepEqual(viaFile.seen, compact.seen);
    assert.deepEqual(createsOf(viaFile).map((s) => s.body), createsOf(compact).map((s) => s.body), 'the JSON text on the wire');
    assert.deepEqual(viaFile.json().targets.map((t) => [t.source, t.status]), [['agreement', 'CREATED_AND_PAUSED'], ['agreement', 'CREATED_AND_PAUSED'], ['agreement', 'CREATED_AND_PAUSED']]);
    // and with the pairs spelled as pairs
    const pairs = planFile({ targets: [1, 2, 3].map((k) => overallFileTarget(k, { name: `DY乘方${k}` })) });
    const viaPairs = await go(['--scene', 'overall', '--agreement', pairs, '--execute', '--pause-after-create'], freshOverallBatch());
    assert.equal(viaPairs.code, 0, viaPairs.err);
    assert.deepEqual(viaPairs.state.bodies, compact.state.bodies);
});

test('a plan file with targets of different kinds (one pair, several pairs under two 抖音号, product with aweme, a note, --aigc omitted) is run like three runs of the single command, in file order', async () => {
    const file = planFile({ targets: [
        overallFileTarget(1, { note: 'the first' }),
        overallFileTarget(2, { pairs: [`${PRODUCTS[1]}:${U1}`, `${PRODUCTS[1]}:${U2}`, `${PRODUCTS[2]}:${U1}`], budget: '350.5' }),
        overallFileTarget(4, { pairs: undefined, product: PRODUCTS[3], aweme: U2, aigc: undefined, name: 'DY乘方文件3' }),
    ] });
    const pre = await go(['--scene', 'overall', '--agreement', file], freshOverallBatch());
    assert.equal(pre.code, 0, pre.err);
    assert.deepEqual(pre.json().targets.map((t) => [t.source, t.index, t.status, t.note, t.pairs.length]), [['agreement', 1, 'WOULD_CREATE', 'the first', 1], ['agreement', 2, 'WOULD_CREATE', null, 3], ['agreement', 3, 'WOULD_CREATE', null, 1]]);
    const r = await go(['--scene', 'overall', '--agreement', file, '--execute', '--wait-between', '0'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.state.bodies.map((b) => [b.orderName, b.deliveryCmds[0].promotionObjectCmd.productIDs, b.deliveryCmds[0].deliveryStrategyCmd.budget, b.deliveryCmds[0].createMultiProductsCreative.map((c) => c.awemeUID)]), [
        ['DY乘方文件1', [PRODUCTS[0]], '30000000', [U1]],
        ['DY乘方文件2', [PRODUCTS[1], PRODUCTS[2]], '35050000', [U1, U2, U1]],
        ['DY乘方文件3', [PRODUCTS[3]], '30000000', [U2]],
    ]);
    assert.equal(r.json().targets[0].note, 'the first');
    assert.equal(r.json().batchSummary.complete, true);
    // the second target was run as the single command runs the same plan
    const alone = await goSingle(['--name', 'DY乘方文件2', '--pair', `${PRODUCTS[1]}:${U1}`, '--pair', `${PRODUCTS[1]}:${U2}`, '--pair', `${PRODUCTS[2]}:${U1}`, '--budget', '350.5', '--roi', '2.5', '--qcpx', 'off', '--aigc', 'off',
        '--start', dayFromNow(10), '--end', dayFromNow(11), '--execute'], (() => { const s = freshOverallBatch(); s.createCalls = 1; return s; })());
    assert.equal(alone.code, 0, alone.err);
    assert.deepEqual(alone.state.bodies[0], r.state.bodies[1]);
});

test('both forms in one run: the plan file\'s targets first, then the expanded ones; the numbers, the sources and the names are as planned', async () => {
    const file = planFile({ targets: [overallFileTarget(1), overallFileTarget(2)] });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS.slice(2, 5).join(',') }), '--agreement', file, '--execute'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.targets.map((t) => [t.n, t.source, t.index, t.name, t.status]), [
        [1, 'agreement', 1, 'DY乘方文件1', 'CREATED'], [2, 'agreement', 2, 'DY乘方文件2', 'CREATED'], [3, 'products-each', 1, 'DY乘方1', 'CREATED'], [4, 'products-each', 2, 'DY乘方2', 'CREATED'], [5, 'products-each', 3, 'DY乘方3', 'CREATED'],
    ]);
    assert.deepEqual(res.batch.sources, { agreement: 2, productsEach: 3 });
    assert.equal(createsOf(r).length, 5);
    assert.deepEqual(r.waits, [2500, 2500, 2500, 2500]);
});

test('ids of 19 digits (above 2^53) travel as text, digit for digit: from the plan file into the create body and onto the wire', async () => {
    assert.ok(Number(PRODUCTS[0]) > Number.MAX_SAFE_INTEGER, 'the fixture\'s ids are ones a JSON number would round');
    const r = await go(['--scene', 'overall', '--agreement', planFile({ targets: [overallFileTarget(1)] }), '--execute'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.state.bodies[0].deliveryCmds[0].promotionObjectCmd.productIDs, [PRODUCTS[0]]);
    assert.ok(createsOf(r)[0].body.includes(`"${PRODUCTS[0]}"`), 'the wire text carries the product id as text');
    assert.ok(createsOf(r)[0].body.includes(`"${U1}"`), 'and the 抖音号 id');
    assert.equal(r.json().targets[0].products[0], PRODUCTS[0]);
    assert.equal(r.json().targets[0].pairs[0].awemeUid, U1);
});

test('the flags of the other scene are refused with the flag named, before anything is made: --bid nobid (there is no 放量 商品乘方 plan), and a plan file of 全域 targets; and the 全域 batch refuses --aigc on and a plan file of pairs', async () => {
    const nobid = await go(overallCompactFlags({ '--bid': 'nobid', '--roi': null }), freshOverallBatch());
    assert.equal(nobid.code, 2, nobid.err);
    assert.match(nobid.err, /target 1 \("DY乘方1"\): .*--bid must be custom \(控成本投放; got "nobid"\): there is no 放量 商品乘方 plan/);
    assert.equal(nobid.factory.made, 0);
    assert.deepEqual(nobid.factory.sent, []);
    const uniFile = planFile({ targets: [{ name: 'DY全域', aweme: U1, products: [PRODUCTS[0]], bid: 'custom', budget: '300', roi: '2.5', qcpx: 'off' }] });
    const wrongFile = await go(['--scene', 'overall', '--agreement', uniFile], freshOverallBatch());
    assert.equal(wrongFile.code, 2);
    assert.match(wrongFile.err, /the plan file target 1 has unknown key\(s\): products \(allowed: name, pairs, product, aweme/);
    assert.match(wrongFile.err, /^hint: .*"products" is the key of a 全域 · 推商品 target/m);
    assert.equal(wrongFile.factory.made, 0);
    // the other way: the 全域 batch (the default scene) with the 乘方 spelling
    const uniAigc = await go(['--products-each', PRODUCTS[0], '--name-template', 'x{n}', '--aweme', U1, '--budget', '300', '--roi', '2.5', '--qcpx', 'off', '--aigc', 'on'], freshOverallBatch());
    assert.equal(uniAigc.code, 2);
    assert.match(uniAigc.err, /--aigc must be auto or off \(got "on"\)/);
    const uniPairs = await go(['--agreement', planFile({ targets: [overallFileTarget(1)] })], freshOverallBatch());
    assert.equal(uniPairs.code, 2);
    assert.match(uniPairs.err, /the plan file target 1 has unknown key\(s\): pairs/);
    assert.equal(uniPairs.factory.made, 0);
    const pair = await go([...overallCompactFlags(), '--pair', `${PRODUCTS[0]}:${U1}`], freshOverallBatch());
    assert.equal(pair.code, 2);
    assert.match(pair.err, /unknown option --pair/);
});

test('the same pair in two targets and the same name are usage errors through the dispatcher: exit 2, no transport made, nothing asked', async () => {
    const dup = planFile({ targets: [overallFileTarget(1), overallFileTarget(2, { pairs: [`${PRODUCTS[0]}:${U1}`] })] });
    const same = planFile({ targets: [overallFileTarget(1, { name: '同名' }), overallFileTarget(2, { name: '同名' })] });
    for (const [why, argv, pattern] of [
        ['the same pair', ['--scene', 'overall', '--agreement', dup, '--execute'], new RegExp(`pair ${PRODUCTS[0]}:${U1} is in target 1 and in target 2`)],
        ['the same name', ['--scene', 'overall', '--agreement', same], /targets 1 and 2 have the same plan name \("同名"\)/],
        ['no --aweme', overallCompactFlags({ '--aweme': null }), /--aweme is required with --products-each/],
        ['--roi missing', overallCompactFlags({ '--roi': null }), /target 1 .*--roi is required/],
        ['too many', overallCompactFlags({ '--products-each': PRODUCTS.slice(0, 21).join(',') }), /the batch has 21 targets; at most 20/],
        ['http', [...overallCompactFlags(), '--transport', 'http'], /--transport http is not available for this write command/],
        ['a bad --wait-between', [...overallCompactFlags(), '--wait-between', 'soon'], /--wait-between is a number of seconds from 0 to 60/],
        ['a bad --aavid', [...overallCompactFlags(), '--aavid', 'abc'], /--aavid must be digits/],
        ['an --out that exists', [...overallCompactFlags(), '--out', planFile('x')], /already exists/],
    ]) {
        const r = await go(argv, freshOverallBatch());
        assert.equal(r.code, 2, `${why}: ${r.err}`);
        assert.match(r.err, pattern, why);
        assert.equal(r.factory.made, 0, `${why}: no transport before the check`);
        assert.deepEqual(r.factory.sent, [], why);
        assert.equal(r.out, '', why);
    }
});

test('--scene=overall (spelled with =) is --scene overall: the same preview, byte for byte', async () => {
    const spaced = await go(overallCompactFlags(), freshOverallBatch());
    const equals = await go(overallCompactFlags().flatMap((x, i, all) => (x === '--scene' ? [`--scene=${all[i + 1]}`] : all[i - 1] === '--scene' ? [] : [x])), freshOverallBatch());
    assert.equal(equals.code, 0, equals.err);
    assert.equal(equals.out, spaced.out);
    assert.equal(equals.err, spaced.err);
    assert.deepEqual(equals.seen, spaced.seen);
});

// ---- the account and the identity ----------------------------------------------------------------------------------------------------------------------------------------------------------

/** Every account a request names: the aavid of its query and of its body (a request that names none is not listed). */
const accountsNamed = (r) => r.factory.sent.flatMap((s) => [s.query.aavid, s.body === null || s.body === undefined ? undefined : JSON.parse(s.body).aavid].filter((a) => a !== undefined));

test('--aavid reaches every request of every target (the batch\'s own transport and the targets\'), and the account the caller names is the one the batch acts as', async () => {
    const r = await go([...overallCompactFlags(), '--execute', '--aavid', AAVID], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.ok(r.factory.sent.filter((s) => s.method === 'GET').every((s) => s.query.aavid === AAVID || s.path === P.userInfo || s.path === P.whitelist));
    const other = await go([...overallCompactFlags(), '--execute', '--aavid', '5550001'], freshOverallBatch());
    assert.equal(other.code, 0, other.err);
    assert.ok(other.factory.sent.filter((s) => s.method === 'GET' && s.query.aavid !== undefined).every((s) => s.query.aavid === '5550001'), 'the account the caller named, nothing else');
});

test('the advertiser account is resolved ONCE, by the batch\'s own transport, and every target acts as it: a 千川 tab that moves to another account while the batch runs does not move the batch', async () => {
    // transports: 1 the batch's own, 2-4 the previews, 5-7 the runs of the three targets (no quota read changes that count)
    for (const first of [2, 3, 5, 6, 7]) {
        const r = await go([...overallCompactFlags(), '--execute', '--wait-between', '0'], freshOverallBatch(), { onTransport: tabMovesTo(OTHER_AAVID, first) });
        assert.equal(r.code, 0, `the tab moves from transport ${first}: ${r.err}`);
        assert.deepEqual(createsOf(r).map((s) => s.query.aavid), [AAVID, AAVID, AAVID], `every create is the first account's (the tab moves from transport ${first})`);
        assert.ok(r.state.bodies.every((b) => !JSON.stringify(b).includes(OTHER_AAVID)), `no create body names the other account (transport ${first})`);
        assert.ok(r.factory.sent.every((s) => !JSON.stringify(s).includes(OTHER_AAVID)), `no request of the run names the other account (transport ${first})`);
        assert.ok(new Set(accountsNamed(r)).size === 1 && accountsNamed(r)[0] === AAVID, `every request that names an account names the first one (transport ${first})`);
    }
    const paused = await go([...overallCompactFlags(), '--execute', '--wait-between', '0', '--pause-after-create'], freshOverallBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 6) });
    assert.equal(paused.code, 0, paused.err);
    assert.ok(paused.factory.sent.every((s) => !JSON.stringify(s).includes(OTHER_AAVID)));
    assert.equal(pausesOf(paused).length, 3);
    const named = await go([...overallCompactFlags(), '--execute', '--wait-between', '0', '--aavid', AAVID], freshOverallBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 2) });
    assert.equal(named.code, 0, named.err);
    assert.deepEqual(createsOf(named).map((s) => s.query.aavid), [AAVID, AAVID, AAVID]);
});

test('several 千川 tabs on different accounts and no --aavid: the batch\'s own transport refuses before anything is asked or sent; --aavid says which account and the run goes on', async () => {
    const severalTabs = (t) => { t.tabInfo = { candidates: 2, accounts: 2 }; };
    const refused = await go([...overallCompactFlags(), '--execute'], freshOverallBatch(), { onTransport: severalTabs });
    assert.equal(refused.code, 2, refused.err);
    assert.match(refused.err, /2 千川 tabs are open on 2 different advertiser accounts/);
    assert.deepEqual(refused.factory.sent, [], 'not one request: no target touched');
    assert.equal(refused.out, '');
    const named = await go([...overallCompactFlags(), '--execute', '--wait-between', '0', '--aavid', AAVID], freshOverallBatch(), { onTransport: severalTabs });
    assert.equal(named.code, 0, named.err);
    assert.equal(createsOf(named).length, 3);
    const notDigits = await go([...overallCompactFlags(), '--execute'], freshOverallBatch(), { onTransport: tabMovesTo('abc', 1) });
    assert.equal(notDigits.code, 2, notDigits.err);
    assert.match(notDigits.err, /^\[USAGE\] the advertiser account of the open 千川 tab \(the aavid of its URL\) is not made of digits; nothing was sent/m);
    assert.deepEqual(notDigits.factory.sent, [], 'not even a read of the first target');
});

test('the identity check: given --expect-shop-id and --expect-aavid the batch checks once before its first read and every target checks again — seven times for three targets, MATCH in every transport block', async () => {
    const r = await go([...overallCompactFlags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.ledger.filter((l) => l.purpose === 'identity-precheck').length, 7);
    assert.equal(r.factory.sent[0].path, P.userInfo, 'the first request of the run is the identity check');
    const transports = r.json().transport;
    assert.equal(transports.length, 7, 'the batch\'s transport and three previews and three runs');
    assert.ok(transports.every((t) => t.identity.verdict === 'MATCH'));
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('another login than the one expected at the START: exit 79, ONE request (the identity check), nothing else — no target touched', async () => {
    const r = await go([...overallCompactFlags(), '--execute', '--expect-shop-id', '9100000000000099', '--expect-aavid', AAVID], freshOverallBatch());
    assert.equal(r.code, 79, r.err);
    assert.equal(r.factory.sent.length, 1);
    assert.equal(r.factory.sent[0].path, P.userInfo);
    assert.equal(r.out, '');
    assert.match(r.err, /\[IDENTITY_MISMATCH\]/);
});

test('without an identity check a run says once, at its first create, that it goes out as whichever login the transport carries', async () => {
    const r = await go([...overallCompactFlags(), '--execute'], freshOverallBatch());
    assert.equal(r.err.split('\n').filter((l) => /no identity check was requested/.test(l)).length, 1);
});

// ---- what is said ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('stderr: a line of a target says which ([n/total]) after its note: or [TAG]; a note every target repeats is said once; the batch\'s own lines carry no marker', async () => {
    const r = await go([...overallCompactFlags(), '--execute', '--pause-after-create'], freshOverallBatch());
    const lines = r.err.split('\n').filter(Boolean);
    assert.equal(lines.filter((l) => /evidence grade B/.test(l)).length, 1, 'said once for the batch');
    assert.equal(lines.filter((l) => /Publishing a 商品乘方 plan can DELETE/.test(l)).length, 1);
    assert.equal(lines.filter((l) => /^note: (\[\d\/3\] )?not known: /.test(l)).length, 1);
    assert.ok(lines.some((l) => /^note: \[1\/3\] evidence grade B/.test(l)));
    assert.ok(lines.some((l) => /^note: \[2\/3\] --pause-after-create: counted from the create's answer/.test(l)), 'a line that belongs to one target is not suppressed');
    assert.ok(lines.some((l) => /^note: \[3\/3\] --pause-after-create: counted from the create's answer/.test(l)));
    assert.ok(lines.some((l) => /^note: \[1\/3\] "DY乘方1": preview WOULD_CREATE$/.test(l)));
    assert.ok(lines.some((l) => new RegExp(`^note: \\[1/3\\] "DY乘方1": CREATED_AND_PAUSED \\(plan ${planIdOf(1)}, paused\\)$`).test(l)));
    assert.ok(lines.some((l) => /^note: quota: not read for --scene overall/.test(l)), 'the batch\'s own line has no marker');
    assert.ok(lines.some((l) => /^note: batch done: /.test(l)));
    // every note the batch says once is said once for three targets (the marker of the target that said it first aside): the 12 patterns, each seen at most once — the option's own announcement twice,
    // for the preview and for the run, which are two texts — and the ones this platform's flags make true (10 of the 12) are all there
    const unmarked = lines.map((l) => l.replace(/^(note:|hint:|\[[A-Z_]+\])\s*\[\d+\/\d+\]\s*/, '$1 '));
    const counts = batch.SAID_ONCE_OVERALL.map((pattern) => [String(pattern), unmarked.filter((l) => pattern.test(l)).length]);
    for (const [pattern, count] of counts) assert.ok(count <= (/--pause-after-create is on/.test(pattern) ? 2 : 1), `${pattern} was said ${count} times`);
    assert.equal(counts.filter(([, count]) => count > 0).length, 10, counts.map(([p, c]) => `${p}=${c}`).join(' '));
    assert.ok(counts.find(([pattern]) => /NotDeletedParentGray/.test(pattern))[1] === 1 && counts.find(([pattern]) => /isAutoPullAwemeDefaultOn/.test(pattern))[1] === 1, 'the account\'s caveats are said once');
});

test('the notes the batch says once are the ones the single command really says: each pattern of SAID_ONCE_OVERALL matches a line a real run of the single command prints — and a line about one plan is never in the list', async () => {
    const r = await goSingle([...singleOverallFlags(1), '--execute', '--pause-after-create'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    const lines = r.err.split('\n');
    const patterns = batch.SAID_ONCE_OVERALL;
    // the two notes about an identity expectation need an env the site cannot answer; the Vue table's caveat needs another account — the rest must match a line of this run
    const need = patterns.filter((pattern) => !/an identity expectation was given|none of the seven tests/.test(String(pattern)));
    for (const pattern of need) assert.ok(lines.some((l) => pattern.test(l)), `${pattern} matches no line of a real run: ${lines.filter((l) => l.startsWith('note:')).map((l) => l.slice(0, 60)).join(' | ')}`);
    assert.ok(!lines.filter((l) => /counted from the create's answer/.test(l)).some((l) => patterns.some((pattern) => pattern.test(l))), 'the timings of two plans can read the same');
    assert.ok(!lines.filter((l) => /^note: the start \(/.test(l) || /so the plan starts at once/.test(l)).some((l) => patterns.some((pattern) => pattern.test(l))), 'a note about one plan\'s schedule is its own');
    // the Vue table's caveat is the account\'s: the same account says it the same way at every plan
    const vue = await goSingle([...singleOverallFlags(1), '--execute'], freshOverallBatch({ whitelist: { pmc_overall_list_v2: false }, abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 } } }));
    assert.equal(vue.code, 0, vue.err);
    assert.ok(vue.err.split('\n').some((l) => patterns.some((pattern) => pattern.test(l) && /none of the seven tests/.test(l))), 'the Vue-table caveat is one of the notes said once');
});

test('a target without a future start delivers from the moment its plan exists: said before anything is sent, in the result, and not said when --pause-after-create is given', async () => {
    const now = overallCompactFlags({ '--start': null, '--end': null });
    const r = await go(now, freshOverallBatch());
    assert.match(r.err, /^note: target\(s\) 1, 2, 3 have no future start: the plan delivers from the moment it exists, and without --pause-after-create nothing in this batch pauses it$/m);
    assert.deepEqual(r.json().batch.deliversAtOnce, [1, 2, 3]);
    assert.match(r.json().batch.warning, /target\(s\) 1, 2, 3 have no future start/);
    const paused = await go([...now, '--pause-after-create'], freshOverallBatch());
    assert.doesNotMatch(paused.err, /have no future start/);
    assert.deepEqual(paused.json().batch.deliversAtOnce, [1, 2, 3], 'the fact is still in the result');
    assert.equal(Object.hasOwn(paused.json().batch, 'warning'), false);
    const future = await go(overallCompactFlags(), freshOverallBatch());
    assert.doesNotMatch(future.err, /have no future start/);
    assert.deepEqual(future.json().batch.deliversAtOnce, []);
    const mixed = await go(overallCompactFlags({ '--start': dayFromNow(-1), '--end': dayFromNow(5) }), freshOverallBatch());
    assert.deepEqual(mixed.json().batch.deliversAtOnce, [1, 2, 3], 'a start in the past is a plan that delivers at once');
});

test('the result goes to --out when asked (and an existing file is never overwritten); the file holds the same JSON', async () => {
    const dir = scratch();
    const out = path.join(dir, 'batch.json');
    const r = await go([...overallCompactFlags(), '--execute', '--wait-between', '0', '--out', out], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(written.command, 'plan-create-batch');
    assert.equal(written.platformWrites, 3);
    assert.equal(written.targets.length, 3);
    assert.equal(written.batch.scene, 'overall');
    const again = await go([...overallCompactFlags(), '--execute', '--out', out], freshOverallBatch());
    assert.equal(again.code, 2);
    assert.match(again.err, /already exists/);
    assert.deepEqual(again.factory.sent, [], 'refused before anything was asked');
});

test('the platform\'s name check sees each name once per phase: three in the preview, three in the run — in the order of the targets', async () => {
    const r = await go([...overallCompactFlags(), '--execute'], freshOverallBatch());
    const names = r.factory.sent.filter((s) => s.path === P.nameExists).map((s) => JSON.parse(s.body).name);
    assert.deepEqual(names, [...OVERALL_NAMES, ...OVERALL_NAMES]);
});

// ---- more of what a run is made of ------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a run makes 2N + 1 transports — the batch\'s own, one per target for the preview and one per target for the create — and closes every one (the runner checks the counts)', async () => {
    const r = await go([...overallCompactFlags(), '--execute'], freshOverallBatch());
    assert.equal(r.factory.made, 7);
    assert.equal(r.factory.closed, 7);
    const pre = await go(overallCompactFlags(), freshOverallBatch());
    assert.equal(pre.factory.made, 4);
});

test('ONE transport is open at a time: the batch\'s own is closed before the first target\'s is made, and each target\'s before the next one\'s', async () => {
    for (const extra of [[], ['--execute'], ['--execute', '--pause-after-create']]) {
        const openWhenMade = [];
        const r = await go([...overallCompactFlags(), ...extra], freshOverallBatch(), { onTransport: (t, n, factory) => { openWhenMade.push(n - factory.closed); } });
        assert.equal(r.code, 0, r.err);
        assert.ok(openWhenMade.length >= 4);
        assert.ok(openWhenMade.every((open) => open === 1), `${extra.join(' ') || 'preview'}: open when each transport was made (itself included): ${openWhenMade.join(' ')}`);
    }
});

test('--execute=false is a preview like no flag: nothing is written, whatever the other flags say', async () => {
    const r = await go([...overallCompactFlags(), '--execute=false', '--pause-after-create'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().executed, false);
    assert.deepEqual(writeRequests(r), []);
});

test('a refused run keeps, in each block, the single command\'s PREVIEW of the target — the same result a preview of the batch gives, no anomaly in it', async () => {
    const pre = await go(overallCompactFlags(), freshOverallBatch({ takenNames: new Set(['DY乘方3']) }));
    const refused = await go([...overallCompactFlags(), '--execute'], freshOverallBatch({ takenNames: new Set(['DY乘方3']) }));
    assert.equal(refused.code, 1);
    for (const k of [0, 1, 2]) {
        assert.deepEqual(refused.json().targets[k].result, pre.json().targets[k].result, `target ${k + 1}`);
        assert.equal(refused.json().targets[k].result.anomalies, undefined);
    }
    assert.equal(refused.json().anomalies, undefined);
});

test('the dates the plans carry are the caller\'s: every create has the start and end the flags gave, as the page stores a date (start 00:00:00, end 23:59:59 Beijing)', async () => {
    const r = await go([...overallCompactFlags({ '--start': '2030-03-05', '--end': '2030-03-06' }), '--execute', '--wait-between', '0'], freshOverallBatch());
    assert.equal(r.code, 0, r.err);
    const starts = r.state.bodies.map((b) => b.deliveryCmds[0].deliveryStrategyCmd.startTime);
    const ends = r.state.bodies.map((b) => b.deliveryCmds[0].deliveryStrategyCmd.endTime);
    const start = String(Date.UTC(2030, 2, 5, -8) / 1000); // 2030-03-05 00:00:00 Beijing
    const end = String(Date.UTC(2030, 2, 6, -8) / 1000 + 86399); // 2030-03-06 23:59:59 Beijing
    assert.deepEqual(starts, [start, start, start]);
    assert.deepEqual(ends, [end, end, end]);
});

test('the notes the 全域 batch says once are still the 全域 command\'s: SAID_ONCE is unchanged, and SAID_ONCE_OVERALL is its own list (no pattern of the one says the other\'s note)', () => {
    assert.equal(batch.SAID_ONCE.length, 6);
    assert.ok(Object.isFrozen(batch.SAID_ONCE) && Object.isFrozen(batch.SAID_ONCE_OVERALL));
    assert.ok(batch.SAID_ONCE_OVERALL.length >= 9);
    const effect = 'note: Publishing a 商品乘方 plan can DELETE mutually exclusive 全域 plans of the same product and 抖音号 and ends 小店随心推 orders: irreversible';
    assert.ok(batch.SAID_ONCE_OVERALL.some((pattern) => pattern.test(effect)));
    assert.ok(!batch.SAID_ONCE.some((pattern) => pattern.test(effect)));
    const uniEffect = 'note: Publishing a 全域 plan pauses the standard plans the platform treats as mutually exclusive';
    assert.ok(batch.SAID_ONCE.some((pattern) => pattern.test(uniEffect)));
    assert.ok(!batch.SAID_ONCE_OVERALL.some((pattern) => pattern.test(uniEffect)));
});
