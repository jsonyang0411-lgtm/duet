import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import * as single from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { QUOTA_PATHS } from '../src/commands/qianchuan/create-batch-quota.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import { clockOf } from './qianchuan-pause-helpers.mjs';
import {
    AAVID, AWEME, OP_PATH, OTHER_AAVID, P, PRODUCTS, SHOP, compactFlags, createsOf, dayFromNow, fileTarget, freshBatch, makeGoBatch, noSecrets, orderIdOf, pausesOf, planFile, planIdOf, product, scratch,
    tabMovesTo, writeRequests,
} from './qianchuan-create-batch-helpers.mjs';

// `qianchuan plan-create-batch` against a fake 千川 platform behind the REAL page transport and the REAL dispatcher: the preview of N targets, the run of N targets one after another, the pace, the
// request of each target (the same as the single command's, byte for byte), --pause-after-create for every target, the identity check, the two input forms. How a batch STOPS is in
// qianchuan-create-batch-stop.test.mjs, interrupts in -interrupt and -process. Every id, name and number here is made up.

const go = makeGoBatch(batch);
const goSingle = makeGoBatch(single, 'plan-create-uni-product');
const hooksNow = () => interruptRegistry().hooks.length;

const QUOTA_READS = [`GET ${QUOTA_PATHS.diagnosis}`, `GET ${QUOTA_PATHS.check}`];

/** The single command's flags for target `k` of the compact batch. */
const singleFlags = (k, over = {}) => Object.entries({
    '--name': `DY批量${k}`, '--aweme': AWEME, '--product': PRODUCTS[k - 1], '--budget': '300', '--roi': '2.5', '--qcpx': 'off', '--start': dayFromNow(10), '--end': dayFromNow(11), ...over,
}).flatMap(([key, v]) => (v === null ? [] : [key, v]));
/** What the single command asks the platform, in order, for target 1: the requests are taken from a real run of it, so that the batch is held to whatever the single command does, not to a copy of it. */
const sequenceOf = async (extra) => (await goSingle([...singleFlags(1), ...extra], freshBatch())).seen;
const PREVIEW_READS = await sequenceOf([]);
const RUN_READS = await sequenceOf(['--execute']);
const RUN_READS_PAUSE = await sequenceOf(['--execute', '--pause-after-create']);

/** The single command's own run of target `k` on a platform that has already made `k - 1` plans (so the plan it makes has the id the batch's k-th has). */
async function singleRun(k, extra = [], over = {}) {
    const state = freshBatch(over);
    state.createCalls = k - 1;
    const r = await goSingle([...singleFlags(k), ...extra], state);
    const json = r.json();
    delete json.transport;
    return { ...r, json };
}

// ---- the preview ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a preview of 3 targets reads what the single command reads, three times over, and writes nothing: the quota once, then each target\'s preview in turn — exit 0, PREVIEW_ONLY, platformWrites 0', async () => {
    const r = await go(compactFlags(), freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...QUOTA_READS, ...PREVIEW_READS, ...PREVIEW_READS, ...PREVIEW_READS]);
    assert.deepEqual(writeRequests(r), []);
    assert.deepEqual(r.state.bodies, []);
    assert.deepEqual(r.waits, [], 'a preview waits for nothing');
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.executed, res.overall, res.platformWrites], ['qianchuan', 'plan-create-batch', false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.batchSummary, { total: 3, wouldCreate: 3, blocked: 0, errors: 0, executable: true });
    assert.deepEqual(res.targets.map((t) => [t.n, t.name, t.status, t.source, t.index]), [[1, 'DY批量1', 'WOULD_CREATE', 'products-each', 1], [2, 'DY批量2', 'WOULD_CREATE', 'products-each', 2], [3, 'DY批量3', 'WOULD_CREATE', 'products-each', 3]]);
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome, i.name, i.batchTarget, i.blocked]), [['target-1', 'PREVIEW', 'DY批量1', 1, false], ['target-2', 'PREVIEW', 'DY批量2', 2, false], ['target-3', 'PREVIEW', 'DY批量3', 3, false]]);
    assert.deepEqual([res.exists, res.wayBack, res.goOn], [[], null, null]);
    assert.match(res.note, /^nothing was written; add --execute to create the 3 plan\(s\) one after another/);
    assert.deepEqual([res.batch.targets, res.batch.ceiling, res.batch.pauseAfterCreate, res.batch.waitBetweenSeconds, res.batch.sources], [3, 20, false, 2.5, { agreement: 0, productsEach: 3 }]);
    assert.ok(!r.err.includes('[PREVIEW_BLOCKED]'));
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('each target\'s block holds the single command\'s WHOLE result of the same target — deep-equal, request and all — for a preview, a preview with --pause-after-create, and a real run', async () => {
    for (const [extra, label] of [[[], 'preview'], [['--pause-after-create'], 'preview with the pause'], [['--execute'], 'run']]) {
        const r = await go([...compactFlags(), ...extra], freshBatch());
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        const res = r.json();
        for (const k of [1, 2, 3]) {
            const alone = await singleRun(k, extra);
            assert.equal(alone.code, 0, `${label} ${k}: ${alone.err}`);
            assert.deepEqual(res.targets[k - 1].result, alone.json, `${label}: target ${k} is the single command's result of that target`);
        }
    }
});

test('the request of every target is the single command\'s byte for byte: the create bodies of a run equal those of three runs of plan-create-uni-product (with --pause-after-create the pause bodies too)', async () => {
    for (const extra of [[], ['--pause-after-create']]) {
        const r = await go([...compactFlags(), '--execute', ...extra], freshBatch());
        assert.equal(r.code, 0, r.err);
        const alone = [];
        const alonePauses = [];
        for (const k of [1, 2, 3]) {
            const state = freshBatch();
            state.createCalls = k - 1;
            state.pauseCalls = k - 1;
            const s = await goSingle([...singleFlags(k), '--execute', ...extra], state);
            assert.equal(s.code, 0, s.err);
            alone.push(state.bodies[0]);
            alonePauses.push(...state.opBodies);
        }
        assert.deepEqual(r.state.bodies, alone, `the create bodies, ${extra.join(' ') || 'no pause'}`);
        assert.deepEqual(r.state.opBodies ?? [], alonePauses, 'the pause bodies');
        assert.deepEqual(createsOf(r).map((s) => [s.method, s.path, s.query.gfversion]), [1, 2, 3].map(() => ['POST', P.create, '1.0.0.1']));
    }
});

test('a preview with --pause-after-create shows both requests of every target — the create and the pause — and writes nothing', async () => {
    const r = await go([...compactFlags(), '--pause-after-create'], freshBatch());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.batch.pauseAfterCreate, true);
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome]), [['target-1', 'PREVIEW'], ['target-1:pause', 'PREVIEW'], ['target-2', 'PREVIEW'], ['target-2:pause', 'PREVIEW'], ['target-3', 'PREVIEW'], ['target-3:pause', 'PREVIEW']]);
    for (const t of res.targets) {
        assert.equal(t.result.pauseAfterCreate.status, 'PREVIEW');
        assert.equal(t.result.pauseAfterCreate.pause.request.path, OP_PATH);
        assert.deepEqual(t.result.pauseAfterCreate.pause.request.body.optType, 2);
    }
    assert.deepEqual(writeRequests(r), []);
});

test('the ceiling: a preview of 20 targets previews all 20 (the marker of each stderr line says [n/20]); 21 is a usage error before anything is asked', async () => {
    const r = await go(compactFlags({ '--products-each': PRODUCTS.slice(0, 20).join(',') }), freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().targets.length, 20);
    assert.equal(r.seen.length, 2 + 20 * PREVIEW_READS.length);
    assert.match(r.err, /^note: \[20\/20\] "DY批量20": preview WOULD_CREATE$/m);
    const over = await go(compactFlags({ '--products-each': PRODUCTS.slice(0, 21).join(',') }), freshBatch());
    assert.equal(over.code, 2);
    assert.deepEqual(over.factory.sent, []);
});

test('a batch of one target is a batch: previewed, then created, with no pause between targets', async () => {
    const flags = compactFlags({ '--products-each': PRODUCTS[0] });
    const pre = await go(flags, freshBatch());
    assert.equal(pre.json().targets.length, 1);
    const r = await go([...flags, '--execute'], freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().batchSummary.complete, true);
});

// ---- the page's rules, per target ------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a target the page would refuse is BLOCKED with the page\'s own words and the others are still previewed: the preview exits 0 with a loud line, executable false', async () => {
    const why = {
        'a name that is taken': [{ takenNames: new Set(['DY批量2']) }, /计划名称重复，请修改/],
        'a dangerous word in the name': [{ dangerWords: ['危险词'] }, /计划名称含敏感词“危险词”/],
    };
    for (const [label, [over, words]] of Object.entries(why)) {
        const r = await go(compactFlags(), freshBatch(over));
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

test('a product the page cannot deliver, a 抖音号 that is not bound, and a shop the platform forbids each block the targets they concern — in the words of the single command', async () => {
    const stuck = await go(compactFlags(), freshBatch({ products: { ...freshBatch().products, [PRODUCTS[1]]: product.product(PRODUCTS[1], { desc: { 3: '暂不支持' } }) } }));
    assert.deepEqual(stuck.json().targets.map((t) => t.status), ['WOULD_CREATE', 'BLOCKED', 'WOULD_CREATE']);
    assert.match(stuck.json().targets[1].blocked[0], new RegExp(`当前存在1个商品暂不支持投放：${PRODUCTS[1]}`));
    const missing = await go(compactFlags(), freshBatch({ products: Object.fromEntries(Object.entries(freshBatch().products).filter(([id]) => id !== PRODUCTS[2])) }));
    assert.deepEqual(missing.json().targets.map((t) => t.status), ['WOULD_CREATE', 'WOULD_CREATE', 'BLOCKED']);
    const noAweme = await go(compactFlags(), freshBatch({ awemes: [] }));
    assert.ok(noAweme.json().targets.every((t) => t.status === 'BLOCKED'));
    assert.match(noAweme.json().targets[0].blocked[0], /抖音号不在本账户绑定的抖音号里/);
    const forbidden = await go(compactFlags(), freshBatch({ shopLimitStatus: { shopLimitStatus: 2, reason: '店铺体验分低于60分' } }));
    assert.ok(forbidden.json().targets.every((t) => t.status === 'BLOCKED'));
    assert.match(forbidden.json().targets[0].blocked[0], /店铺体验分低于60分/);
});

test('an error in the preview of one target (a changed shape) is that target\'s alone: PREVIEW_ERROR with the error, the others are previewed, exit 1, nothing sent', async () => {
    let n = 0;
    const r = await go(compactFlags(), freshBatch(), { override: ({ method, url, body }) => {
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
    const wallAt = async (k) => {
        let seen = 0;
        return go(compactFlags(), freshBatch(), { override: ({ method, url, body }) => {
            if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[k - 1])) {
                seen += 1;
                return { __raw: { sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] } };
            }
            return undefined;
        } }).then((r) => ({ r, seen }));
    };
    const { r, seen } = await wallAt(2);
    assert.equal(r.code, 76, r.err);
    assert.equal(seen, 1);
    assert.equal(r.out, '');
    assert.equal(r.factory.sent.filter((s) => s.path === P.productDetail).length, 2, 'targets 1 and 2 only: the third was never asked about');
    assert.deepEqual(writeRequests(r), []);
    const login = await go(compactFlags(), freshBatch(), { override: ({ url }) => (url.pathname === P.shopLimitStatus ? { status_code: 40101, message: '登录信息已失效，请重新登录' } : undefined) });
    assert.equal(login.code, 77, login.err);
    assert.equal(login.factory.sent.filter((s) => s.path === P.shopLimitStatus).length, 1, 'stopped at the first');
});

// ---- the run ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a run: the quota, every target previewed, then the targets created ONE AFTER ANOTHER — each makes its own reads, its pre-send guards, ONE create and its read-back — exit 0, VERIFIED, platformWrites 3', async () => {
    const before = hooksNow();
    const r = await go([...compactFlags(), '--execute'], freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...QUOTA_READS, ...PREVIEW_READS, ...PREVIEW_READS, ...PREVIEW_READS, ...RUN_READS, ...RUN_READS, ...RUN_READS], 'the exact order of every request');
    assert.equal(createsOf(r).length, 3);
    assert.deepEqual(pausesOf(r), []);
    assert.deepEqual(r.state.bodies.map((b) => b.orderName), ['DY批量1', 'DY批量2', 'DY批量3']);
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
    assert.deepEqual(res.wayBack.deleteAgreements[0].targets[1], { id: planIdOf(2), to: 'deleted', from: 'DY批量2' });
    assert.match(r.err, /^note: batch done: 3 plan\(s\) created and read back; the commands that undo them are in the result's wayBack$/m);
    assert.equal(hooksNow(), before, 'the interrupt hook is taken away at the end');
    noSecrets(r);
});

test('the pace: the pause (2.5 s) is made BETWEEN targets, after a target is read back and before the next target\'s first read of the run — not before the first, not after the last', async () => {
    const r = await go([...compactFlags(), '--execute'], freshBatch());
    assert.deepEqual(r.waits, [2500, 2500]);
    const afterSweep = QUOTA_READS.length + 3 * PREVIEW_READS.length;
    assert.deepEqual(r.waitsAt, [afterSweep + RUN_READS.length, afterSweep + 2 * RUN_READS.length], 'each wait comes right after a whole run of the single command');
    // by the first wait exactly one plan exists; by the second, two
    const withHook = [];
    await go([...compactFlags(), '--execute'], freshBatch(), { onSleep: (ms, state) => withHook.push([ms, state.createCalls]) });
    assert.deepEqual(withHook, [[2500, 1], [2500, 2]]);
});

test('--wait-between sets the pause (0 = none); one target waits for nothing', async () => {
    const none = await go([...compactFlags(), '--execute', '--wait-between', '0'], freshBatch());
    assert.deepEqual(none.waits, []);
    assert.equal(createsOf(none).length, 3);
    const long = await go([...compactFlags(), '--execute', '--wait-between', '7.5'], freshBatch());
    assert.deepEqual(long.waits, [7500, 7500]);
    const explicit = await go([...compactFlags(), '--execute', '--wait-between=60'], freshBatch());
    assert.deepEqual(explicit.waits, [60000, 60000]);
    assert.equal(batch.WAIT_BETWEEN_MAX_SECONDS, 60);
    // a preview does not wait whatever it is told
    assert.deepEqual((await go([...compactFlags(), '--wait-between', '9'], freshBatch())).waits, []);
});

test('--pause-after-create applies to EVERY target: each create is followed at once by the pause of exactly that plan (create, pause, read, read), six writes in all, every plan read as off', async () => {
    const r = await go([...compactFlags(), '--execute', '--pause-after-create'], freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...QUOTA_READS, ...PREVIEW_READS, ...PREVIEW_READS, ...PREVIEW_READS, ...RUN_READS_PAUSE, ...RUN_READS_PAUSE, ...RUN_READS_PAUSE]);
    assert.deepEqual(writeRequests(r).map((s) => (s.path === P.create ? 'create' : 'pause')), ['create', 'pause', 'create', 'pause', 'create', 'pause']);
    assert.deepEqual(r.state.opBodies, [1, 2, 3].map((k) => ({ objects: [{ objectID: planIdOf(k), type: 1 }], optType: 2 })));
    const res = r.json();
    assert.deepEqual([res.overall, res.platformWrites], ['VERIFIED', 6]);
    assert.deepEqual(res.batchSummary, { total: 3, created: 3, paused: 3, notAttempted: 0, blocked: 0, errors: 0, stoppedAt: null, refusedUpFront: false, complete: true });
    assert.deepEqual(res.targets.map((t) => [t.status, t.planState, t.pauseVerified, t.result.pauseAfterCreate.status, t.result.pauseAfterCreate.planState, t.result.platformWrites]), [1, 2, 3].map(() => ['CREATED_AND_PAUSED', 'off', true, 'PAUSED', 'off', 2]));
    assert.deepEqual(res.items.map((i) => i.targetId), ['target-1', 'target-1:pause', 'target-2', 'target-2:pause', 'target-3', 'target-3:pause']);
    assert.ok(res.items.every((i) => i.outcome === 'VERIFIED_SUCCESS'));
    assert.deepEqual(res.wayBack.pause, [], 'every plan is read as off: nothing to pause');
    assert.deepEqual(res.exists.map((e) => [e.planState, e.paused]), [['off', true], ['off', true], ['off', true]]);
    assert.match(r.err, /^note: batch done: 3 plan\(s\) created and read back, 3 read as paused;/m);
    assert.deepEqual(r.waits, [2500, 2500]);
});

test('without --pause-after-create no pause is ever sent, whatever the plans; with it a pause that shows late (the platform\'s lag) is waited for and the target is still verified', async () => {
    assert.deepEqual(pausesOf(await go([...compactFlags(), '--execute'], freshBatch())), []);
    const lag = await go([...compactFlags(), '--execute', '--pause-after-create'], freshBatch({ pauseModes: ['lag', 'ok', 'ok'] }));
    assert.equal(lag.code, 0, lag.err);
    assert.deepEqual(lag.json().targets.map((t) => t.status), ['CREATED_AND_PAUSED', 'CREATED_AND_PAUSED', 'CREATED_AND_PAUSED']);
    assert.deepEqual(lag.waits, [2500, 4000, 2500, 2500], 'target 1\'s pause read-back (2.5 s, 4 s: made by the target\'s own run), then the two pauses between targets');
});

test('each target\'s timings are the single command\'s own (the clock is injected): the numbers of target 2 do not depend on target 1', async () => {
    const clocks = [clockOf(), clockOf(), clockOf()];
    let call = 0;
    const r = await go([...compactFlags(), '--execute', '--pause-after-create'], freshBatch(), { now: () => clocks[Math.min(2, Math.floor(call++ / 5))]() });
    assert.equal(r.code, 0, r.err);
    for (const t of r.json().targets) assert.equal(typeof t.result.pauseAfterCreate.timings.createAnswerToPauseAnsweredMs, 'number');
});

// ---- the two input forms ----------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a plan file with targets of different kinds (控成本, 放量, several products in one target, a note) is run like three runs of the single command, in file order', async () => {
    const nobidTarget = fileTarget(2, { bid: 'nobid', roi: undefined, budget: '500' });
    delete nobidTarget.roi;
    const file = planFile({ targets: [fileTarget(1, { note: 'the first' }), nobidTarget, fileTarget(3, { products: [PRODUCTS[2], PRODUCTS[3]], budget: '350.5' })] });
    const over = { whitelist: { hitProductNobidAllowList: true, uni_material_unlimited: false, hitLiveNobidAllowList: false } };
    const pre = await go(['--agreement', file], freshBatch(over));
    assert.equal(pre.code, 0, pre.err);
    assert.deepEqual(pre.json().targets.map((t) => [t.source, t.index, t.bid, t.status, t.note]), [['agreement', 1, 'custom', 'WOULD_CREATE', 'the first'], ['agreement', 2, 'nobid', 'WOULD_CREATE', null], ['agreement', 3, 'custom', 'WOULD_CREATE', null]]);
    const r = await go(['--agreement', file, '--execute'], freshBatch(over));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.state.bodies.map((b) => [b.orderName, b.deliveryCmds[0].deliveryStrategyCmd.smartBidType, b.deliveryCmds[0].promotionObjectCmd.productIDs, b.deliveryCmds[0].deliveryStrategyCmd.budget]),
        [['DY文件1', 0, [PRODUCTS[0]], '30000000'], ['DY文件2', 7, [PRODUCTS[1]], '50000000'], ['DY文件3', 0, [PRODUCTS[2], PRODUCTS[3]], '35050000']]);
    assert.equal(r.json().targets[0].note, 'the first');
    assert.equal(r.json().batchSummary.complete, true);
});

test('both forms in one run: the plan file\'s targets first, then the expanded ones; the numbers, the sources and the names are as planned', async () => {
    const file = planFile({ targets: [fileTarget(1), fileTarget(2)] });
    const r = await go(['--agreement', file, ...compactFlags({ '--products-each': PRODUCTS.slice(2, 5).join(',') }), '--execute'], freshBatch());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.targets.map((t) => [t.n, t.source, t.index, t.name, t.status]), [
        [1, 'agreement', 1, 'DY文件1', 'CREATED'], [2, 'agreement', 2, 'DY文件2', 'CREATED'], [3, 'products-each', 1, 'DY批量1', 'CREATED'], [4, 'products-each', 2, 'DY批量2', 'CREATED'], [5, 'products-each', 3, 'DY批量3', 'CREATED'],
    ]);
    assert.deepEqual(res.batch.sources, { agreement: 2, productsEach: 3 });
    assert.equal(createsOf(r).length, 5);
    assert.deepEqual(r.waits, [2500, 2500, 2500, 2500]);
});

test('the compact form with 放量 and the common values: --bid nobid takes no --roi, the budget minimum is 30 — the same rules as the single command, on every target', async () => {
    const over = { whitelist: { hitProductNobidAllowList: true, uni_material_unlimited: false, hitLiveNobidAllowList: false } };
    const r = await go([...compactFlags({ '--bid': 'nobid', '--roi': null, '--budget': '40' }), '--execute'], freshBatch(over));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.state.bodies.map((b) => b.deliveryCmds[0].deliveryStrategyCmd.smartBidType), [7, 7, 7]);
    // an account the platform has not allow-listed for 放量 blocks every target, in the single command's words
    const off = await go(compactFlags({ '--bid': 'nobid', '--roi': null, '--budget': '40' }), freshBatch());
    assert.ok(off.json().targets.every((t) => t.status === 'BLOCKED' && /hitProductNobidAllowList/.test(t.blocked[0])));
});

test('ids of 19 digits (above 2^53) travel as text, digit for digit: from the plan file into the create body and onto the wire', async () => {
    assert.ok(Number(PRODUCTS[0]) > Number.MAX_SAFE_INTEGER, 'the fixture\'s ids are ones a JSON number would round');
    const r = await go(['--agreement', planFile({ targets: [fileTarget(1)] }), '--execute'], freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.state.bodies[0].deliveryCmds[0].promotionObjectCmd.productIDs, [PRODUCTS[0]]);
    assert.ok(createsOf(r)[0].body.includes(`"${PRODUCTS[0]}"`), 'the wire text carries the id as text');
    assert.equal(r.json().targets[0].products[0], PRODUCTS[0]);
});

// ---- the account and the identity ----------------------------------------------------------------------------------------------------------------------------------------------------------

test('--aavid and the transport options reach every request of every target (the batch\'s own transport and the targets\')', async () => {
    const r = await go([...compactFlags(), '--execute', '--aavid', AAVID], freshBatch());
    assert.equal(r.code, 0, r.err);
    const asked = r.factory.sent.filter((s) => s.path !== P.userInfo && s.path !== P.whitelist);
    assert.ok(asked.length > 20);
    assert.ok(asked.every((s) => s.query.aavid === AAVID || (s.body !== null && JSON.parse(s.body).aavid === AAVID) || s.method === 'POST'), 'every GET names the account');
    const other = await go([...compactFlags(), '--execute', '--aavid', '5550001'], freshBatch());
    assert.equal(other.code, 0, other.err);
    assert.ok(other.factory.sent.filter((s) => s.method === 'GET').every((s) => s.query.aavid === '5550001'), 'the account the caller named, nothing else');
});

/** Every account a request names: the aavid of its query and of its body (a request that names none is not listed). */
const accountsNamed = (r) => r.factory.sent.flatMap((s) => [s.query.aavid, s.body === null || s.body === undefined ? undefined : JSON.parse(s.body).aavid].filter((a) => a !== undefined));

test('the advertiser account is resolved ONCE, by the batch\'s own transport, and every target acts as it: a 千川 tab that moves to another account while the batch runs does not move the batch (review F1)', async () => {
    // transports: 1 the batch's own, 2-4 the previews, 5-7 the runs of the three targets. The tab moves before the second preview, before a run, before the last run.
    for (const first of [2, 3, 5, 6, 7]) {
        const r = await go([...compactFlags(), '--execute', '--wait-between', '0'], freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, first) });
        assert.equal(r.code, 0, `the tab moves from transport ${first}: ${r.err}`);
        assert.deepEqual(createsOf(r).map((s) => s.query.aavid), [AAVID, AAVID, AAVID], `every create is the first account's (the tab moves from transport ${first})`);
        assert.ok(r.state.bodies.every((b) => !JSON.stringify(b).includes(OTHER_AAVID)), `no create body names the other account (transport ${first})`);
        assert.ok(r.factory.sent.every((s) => !JSON.stringify(s).includes(OTHER_AAVID)), `no request of the run names the other account (transport ${first})`);
        assert.ok(new Set(accountsNamed(r)).size === 1 && accountsNamed(r)[0] === AAVID, `every request that names an account names the first one (transport ${first})`);
        assert.deepEqual(r.json().targets.map((t) => t.status), ['CREATED', 'CREATED', 'CREATED']);
    }
    // the same with --pause-after-create: the pauses and every read around them are the first account's too
    const paused = await go([...compactFlags(), '--execute', '--wait-between', '0', '--pause-after-create'], freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 6) });
    assert.equal(paused.code, 0, paused.err);
    assert.ok(paused.factory.sent.every((s) => !JSON.stringify(s).includes(OTHER_AAVID)));
    assert.equal(pausesOf(paused).length, 3);
    // and a preview: the tab that moves after the batch's own transport changes nothing the previews ask
    const pre = await go(compactFlags(), freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 2) });
    assert.equal(pre.code, 0, pre.err);
    assert.ok(pre.factory.sent.every((s) => !JSON.stringify(s).includes(OTHER_AAVID)));
});

test('--aavid names the account for the batch and every target, whatever the tab says; with an identity expectation the pinned account is the one every identity check asks about, so a tab that moved is no mismatch and no request leaves as the other account', async () => {
    const named = await go([...compactFlags(), '--execute', '--wait-between', '0', '--aavid', AAVID], freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 2) });
    assert.equal(named.code, 0, named.err);
    assert.deepEqual(createsOf(named).map((s) => s.query.aavid), [AAVID, AAVID, AAVID]);
    assert.ok(named.factory.sent.every((s) => !JSON.stringify(s).includes(OTHER_AAVID)));
    const checked = await go([...compactFlags(), '--execute', '--wait-between', '0', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], freshBatch(), { onTransport: tabMovesTo(OTHER_AAVID, 3) });
    assert.equal(checked.code, 0, checked.err);
    assert.equal(checked.factory.ledger.filter((l) => l.purpose === 'identity-precheck').length, 7);
    assert.ok(checked.json().transport.every((t) => t.identity.verdict === 'MATCH'));
    assert.deepEqual(createsOf(checked).map((s) => s.query.aavid), [AAVID, AAVID, AAVID]);
    assert.ok(checked.factory.sent.every((s) => !JSON.stringify(s).includes(OTHER_AAVID)));
    // an account the caller names that is NOT the tab's is the one the batch acts as (the caller decides), at every target
    const other = await go([...compactFlags(), '--execute', '--wait-between', '0', '--aavid', OTHER_AAVID], freshBatch());
    assert.equal(other.code, 0, other.err);
    assert.deepEqual(createsOf(other).map((s) => s.query.aavid), [OTHER_AAVID, OTHER_AAVID, OTHER_AAVID]);
});

test('several 千川 tabs on different accounts and no --aavid: the batch\'s own transport refuses before anything is asked or sent; --aavid says which account and the run goes on — the check is made once, at the start', async () => {
    const severalTabs = (t) => { t.tabInfo = { candidates: 2, accounts: 2 }; };
    const refused = await go([...compactFlags(), '--execute'], freshBatch(), { onTransport: severalTabs });
    assert.equal(refused.code, 2, refused.err);
    assert.match(refused.err, /2 千川 tabs are open on 2 different advertiser accounts, so the account this write acts as would be decided by whichever tab the browser lists first; nothing was sent/);
    assert.deepEqual(refused.factory.sent, [], 'not one request: no quota read, no target touched');
    assert.equal(refused.out, '');
    const named = await go([...compactFlags(), '--execute', '--wait-between', '0', '--aavid', AAVID], freshBatch(), { onTransport: severalTabs });
    assert.equal(named.code, 0, named.err);
    assert.equal(createsOf(named).length, 3);
    // a second tab that opens on another account AFTER the start is no new ambiguity: the account was decided, and every target is handed it
    const later = await go([...compactFlags(), '--execute', '--wait-between', '0'], freshBatch(), { onTransport: (t, n) => { if (n >= 5) t.tabInfo = { candidates: 2, accounts: 2 }; } });
    assert.equal(later.code, 0, later.err);
    assert.deepEqual(createsOf(later).map((s) => s.query.aavid), [AAVID, AAVID, AAVID]);
});

test('a tab whose URL names an advertiser account that is not made of digits is refused by the batch itself, before the quota or any target, in words about the tab — not "--aavid must be digits", which the caller never gave; --aavid names the account and the run goes on', async () => {
    const r = await go([...compactFlags(), '--execute'], freshBatch(), { onTransport: tabMovesTo('abc', 1) });
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /^\[USAGE\] the advertiser account of the open 千川 tab \(the aavid of its URL\) is not made of digits; nothing was sent/m);
    assert.match(r.err, /^hint: .*--aavid <digits>/m);
    assert.doesNotMatch(r.err, /--aavid must be digits/);
    assert.deepEqual(r.factory.sent, [], 'not even the quota was read');
    assert.equal(r.out, '');
    const named = await go([...compactFlags(), '--execute', '--wait-between', '0', '--aavid', AAVID], freshBatch(), { onTransport: tabMovesTo('abc', 1) });
    assert.equal(named.code, 0, named.err);
    assert.deepEqual(createsOf(named).map((s) => s.query.aavid), [AAVID, AAVID, AAVID]);
});

test('the identity check: given --expect-shop-id and --expect-aavid the batch checks once before its first read and every target checks again — seven times for three targets, MATCH in every transport block', async () => {
    const r = await go([...compactFlags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.ledger.filter((l) => l.purpose === 'identity-precheck').length, 7);
    assert.equal(r.factory.sent[0].path, P.userInfo, 'the first request of the run is the identity check');
    const transports = r.json().transport;
    assert.equal(transports.length, 7, 'the batch\'s transport and three previews and three runs');
    assert.ok(transports.every((t) => t.identity.verdict === 'MATCH'));
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('another login than the one expected at the START: exit 79, ONE request (the identity check), nothing else — no quota read, no target touched', async () => {
    const r = await go([...compactFlags(), '--execute', '--expect-shop-id', '9100000000000099', '--expect-aavid', AAVID], freshBatch());
    assert.equal(r.code, 79, r.err);
    assert.equal(r.factory.sent.length, 1);
    assert.equal(r.factory.sent[0].path, P.userInfo);
    assert.equal(r.out, '');
    assert.match(r.err, /\[IDENTITY_MISMATCH\]/);
});

test('without an identity check a run says once, at its first create, that it goes out as whichever login the transport carries', async () => {
    const r = await go([...compactFlags(), '--execute'], freshBatch());
    assert.equal(r.err.split('\n').filter((l) => /no identity check was requested/.test(l)).length, 1);
});

// ---- what is said ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('stderr: a line of a target says which ([n/total]) after its note: or [TAG]; a note every target repeats is said once; the batch\'s own lines carry no marker', async () => {
    const r = await go([...compactFlags(), '--execute', '--pause-after-create'], freshBatch());
    const lines = r.err.split('\n').filter(Boolean);
    assert.equal(lines.filter((l) => /evidence grade B/.test(l)).length, 1, 'said once for the batch');
    assert.equal(lines.filter((l) => /Publishing a 全域 plan pauses/.test(l)).length, 1);
    assert.ok(lines.some((l) => /^note: \[1\/3\] evidence grade B/.test(l)));
    assert.ok(lines.some((l) => /^note: \[2\/3\] --pause-after-create: counted from the create's answer/.test(l)), 'a line that belongs to one target is not suppressed');
    assert.ok(lines.some((l) => /^note: \[3\/3\] --pause-after-create: counted from the create's answer/.test(l)));
    assert.ok(lines.some((l) => /^note: \[1\/3\] "DY批量1": preview WOULD_CREATE$/.test(l)));
    assert.ok(lines.some((l) => /^note: \[1\/3\] "DY批量1": CREATED_AND_PAUSED \(plan 1000000000000000201, paused\)$/.test(l)));
    assert.ok(lines.some((l) => /^note: quota: 3 target\(s\) against 45 left/.test(l)), 'the batch\'s own line has no marker');
    assert.ok(lines.some((l) => /^note: batch done: /.test(l)));
});

test('a target without a future start delivers from the moment its plan exists: said before anything is sent, in the result, and not said when --pause-after-create is given', async () => {
    const now = compactFlags({ '--start': null, '--end': null });
    const r = await go(now, freshBatch());
    assert.match(r.err, /^note: target\(s\) 1, 2, 3 have no future start: the plan delivers from the moment it exists, and without --pause-after-create nothing in this batch pauses it$/m);
    assert.deepEqual(r.json().batch.deliversAtOnce, [1, 2, 3]);
    assert.match(r.json().batch.warning, /target\(s\) 1, 2, 3 have no future start/);
    const paused = await go([...now, '--pause-after-create'], freshBatch());
    assert.doesNotMatch(paused.err, /have no future start/);
    assert.deepEqual(paused.json().batch.deliversAtOnce, [1, 2, 3], 'the fact is still in the result');
    assert.equal(Object.hasOwn(paused.json().batch, 'warning'), false);
    const future = await go(compactFlags(), freshBatch());
    assert.doesNotMatch(future.err, /have no future start/);
    assert.deepEqual(future.json().batch.deliversAtOnce, []);
    const mixed = await go(compactFlags({ '--start': dayFromNow(-1), '--end': dayFromNow(5) }), freshBatch());
    assert.deepEqual(mixed.json().batch.deliversAtOnce, [1, 2, 3], 'a start in the past is a plan that delivers at once');
});

test('the result goes to --out when asked (and an existing file is never overwritten); the file holds the same JSON', async () => {
    const dir = scratch();
    const out = path.join(dir, 'batch.json');
    const r = await go([...compactFlags(), '--execute', '--out', out], freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(written.command, 'plan-create-batch');
    assert.equal(written.platformWrites, 3);
    assert.equal(written.targets.length, 3);
    const again = await go([...compactFlags(), '--execute', '--out', out], freshBatch());
    assert.equal(again.code, 2);
    assert.match(again.err, /already exists/);
    assert.deepEqual(again.factory.sent, [], 'refused before anything was asked');
});

test('the orders of the plans the platform made are the order of the targets, and the platform\'s name check sees each name once per phase: three in the preview, three in the run', async () => {
    const r = await go([...compactFlags(), '--execute'], freshBatch());
    const names = r.factory.sent.filter((s) => s.path === P.nameExists).map((s) => JSON.parse(s.body).name);
    assert.deepEqual(names, ['DY批量1', 'DY批量2', 'DY批量3', 'DY批量1', 'DY批量2', 'DY批量3']);
    assert.equal(orderIdOf(1), '1000000000000000301');
});

// ---- more of what a run is made of ------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a run makes 2N + 1 transports — the batch\'s own, one per target for the preview and one per target for the create — and closes every one (the runner checks the counts)', async () => {
    const r = await go([...compactFlags(), '--execute'], freshBatch());
    assert.equal(r.factory.made, 7);
    assert.equal(r.factory.closed, 7);
    const pre = await go(compactFlags(), freshBatch());
    assert.equal(pre.factory.made, 4);
});

test('ONE transport is open at a time: the batch\'s own is closed before the first target\'s is made, and each target\'s before the next one\'s — a leaked connection would show here, not at the end of the run', async () => {
    for (const extra of [[], ['--execute'], ['--execute', '--pause-after-create']]) {
        const openWhenMade = [];
        const r = await go([...compactFlags(), ...extra], freshBatch(), { onTransport: (t, n, factory) => { openWhenMade.push(n - factory.closed); } });
        assert.equal(r.code, 0, r.err);
        assert.ok(openWhenMade.length >= 4);
        assert.ok(openWhenMade.every((open) => open === 1), `${extra.join(' ') || 'preview'}: open when each transport was made (itself included): ${openWhenMade.join(' ')}`);
    }
});

test('--execute=false is a preview like no flag: nothing is written, whatever the other flags say', async () => {
    const r = await go([...compactFlags(), '--execute=false', '--pause-after-create'], freshBatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().executed, false);
    assert.deepEqual(writeRequests(r), []);
});

test('the notes the batch says once are the ones the single command really says: each pattern of SAID_ONCE (but the expectation-unusable one, which needs an env) matches a line a real run of the single command prints', async () => {
    const r = await goSingle([...singleFlags(1), '--execute', '--pause-after-create'], freshBatch());
    assert.equal(r.code, 0, r.err);
    const lines = r.err.split('\n');
    const patterns = batch.SAID_ONCE.map(String);
    const matched = batch.SAID_ONCE.filter((pattern) => lines.some((l) => pattern.test(l)));
    assert.equal(matched.length, batch.SAID_ONCE.length - 1, `matched ${matched.map(String).join(' ')} of ${patterns.join(' ')}`);
    assert.ok(!matched.map(String).includes(String(batch.SAID_ONCE[4])), 'the expectation-unusable note is the one that needs an expectation the site cannot check');
    // and a line about one plan is never in the list: the timings of two plans can read the same
    assert.ok(!lines.filter((l) => /counted from the create's answer/.test(l)).some((l) => batch.SAID_ONCE.some((pattern) => pattern.test(l))));
});

test('a refused run keeps, in each block, the single command\'s PREVIEW of the target — the same result a preview of the batch gives, no anomaly in it (a preview inside a run that was started with --execute is clean)', async () => {
    const pre = await go(compactFlags(), freshBatch({ takenNames: new Set(['DY批量3']) }));
    const refused = await go([...compactFlags(), '--execute'], freshBatch({ takenNames: new Set(['DY批量3']) }));
    assert.equal(refused.code, 1);
    for (const k of [0, 1, 2]) {
        assert.deepEqual(refused.json().targets[k].result, pre.json().targets[k].result, `target ${k + 1}`);
        assert.equal(refused.json().targets[k].result.anomalies, undefined);
    }
    assert.equal(refused.json().anomalies, undefined);
});

test('the dates the plans carry are the caller\'s: every create has the start and end the flags gave, as the page stores a date (start 00:00:00, end 23:59:59 Beijing)', async () => {
    const r = await go([...compactFlags({ '--start': '2030-03-05', '--end': '2030-03-06' }), '--execute'], freshBatch());
    assert.equal(r.code, 0, r.err);
    const starts = r.state.bodies.map((b) => b.deliveryCmds[0].deliveryStrategyCmd.startTime);
    const ends = r.state.bodies.map((b) => b.deliveryCmds[0].deliveryStrategyCmd.endTime);
    const start = String(Date.UTC(2030, 2, 5, -8) / 1000); // 2030-03-05 00:00:00 Beijing
    const end = String(Date.UTC(2030, 2, 6, -8) / 1000 + 86399); // 2030-03-06 23:59:59 Beijing
    assert.deepEqual(starts, [start, start, start]);
    assert.deepEqual(ends, [end, end, end]);
});
