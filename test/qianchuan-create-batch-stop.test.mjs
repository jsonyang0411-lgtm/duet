import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import {
    AAVID, AWEME, OTHER_SHOP, P, PRODUCTS, SHOP, compactFlags, createsOf, freshBatch, makeGoBatch, noSecrets, pausesOf, planFile, planIdOf, raw, writeRequests,
} from './qianchuan-create-batch-helpers.mjs';

// How a batch STOPS: at the first target whose create (or pause) is not a verified success, the targets after it are NOT_ATTEMPTED — nothing is sent for them, not a read, not a write — the exit
// code is not 0, the result names what exists and the commands to clean up and to go on, and nothing is cleaned up. A wall (76), a lost login (77) and another login than expected (79) stop it
// at once. Every id, name and number here is made up.

const go = makeGoBatch(batch);
const hooksNow = () => interruptRegistry().hooks.length;
const RUN = ['--execute'];
const PAUSE = ['--execute', '--pause-after-create'];

/** How many times the platform was asked about target `k`'s product / name (the preview asks once, the run once more). */
const productReads = (r, k) => r.factory.sent.filter((s) => s.path === P.productDetail && JSON.parse(s.body).productIds.includes(PRODUCTS[k - 1])).length;
const nameReads = (r, name) => r.factory.sent.filter((s) => s.path === P.nameExists && JSON.parse(s.body).name === name).length;
/** What the platform was asked after its `n`-th create. */
const afterCreate = (r, n) => {
    const at = r.factory.sent.map((s, i) => [s, i]).filter(([s]) => s.method === 'POST' && s.path === P.create)[n - 1][1];
    return r.factory.sent.slice(at + 1);
};
const statuses = (r) => r.json().targets.map((t) => t.status);

test('a refusal in the MIDDLE: the second create is refused by the platform — the batch stops there, the third target is NOT_ATTEMPTED and not one request of any kind is made for it after the stop', async () => {
    const before = hooksNow();
    const r = await go([...compactFlags(), ...RUN], freshBatch({ createModes: ['ok', 'refuse', 'ok'] }));
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 2, 'two creates were sent: the first, and the second that was refused — never a third, never a retry');
    assert.deepEqual(pausesOf(r), []);
    // nothing was asked about target 3 after the stop: its product and its name were read once (the preview) and never again; and after the refused create only the single command's own look for it
    assert.equal(productReads(r, 3), 1);
    assert.equal(nameReads(r, 'DY批量3'), 1);
    assert.equal(productReads(r, 2), 2);
    assert.ok(afterCreate(r, 2).every((s) => [P.list, P.detail].includes(s.path)), `after the refused create the platform was asked: ${afterCreate(r, 2).map((s) => s.path).join(', ')}`);
    assert.equal(r.state.createCalls, 2);
    assert.deepEqual(r.waits, [2500], 'one pause (before target 2); none before target 3, which was never reached');
    assert.deepEqual([res.overall, res.platformWrites, res.executed], ['PARTIAL', 2, true]);
    assert.deepEqual(res.batchSummary, { total: 3, created: 1, paused: 0, notAttempted: 1, blocked: 0, errors: 0, stoppedAt: 2, refusedUpFront: false, complete: false });
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome, i.notSent ?? null]), [['target-1', 'VERIFIED_SUCCESS', null], ['target-2', 'FAILED', null], ['target-3', 'FAILED', true]]);
    assert.match(res.items[2].detail, /^NOT_ATTEMPTED: the batch stopped at target 2 \("DY批量2"\), which is not a verified success; nothing was sent for it$/);
    assert.equal(res.targets[2].platformWrites, 0);
    assert.deepEqual(res.exists.map((e) => [e.n, e.adId, e.planState]), [[1, planIdOf(1), 'on']], 'what exists: the first plan; the refused one was not made, by the platform\'s word');
    assert.deepEqual(res.goOn.notAttempted, [{ n: 3, name: 'DY批量3' }]);
    assert.deepEqual(res.goOn.agreement.targets.map((t) => [t.name, t.products]), [['DY批量3', [PRODUCTS[2]]]]);
    assert.deepEqual([res.goOn.stoppedTarget.n, res.goOn.stoppedTarget.planExists], [2, false]);
    assert.deepEqual(res.wayBack.delete, [`qianchuan plan-delete --id ${planIdOf(1)} --from 'DY批量1'`]);
    assert.equal(r.err.split('\n').filter((l) => l.startsWith('[BATCH_STOPPED]')).length, 1);
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3 \("DY批量2"\): the platform refused this write and said why: .*日预算不满足要求/m);
    assert.match(r.err, /The platform made no plan for it\. Created and read back: 1\. Not attempted, nothing sent for them \(1\): 3 "DY批量3"\./);
    assert.match(r.err, /Nothing was retried or cleaned up/);
    assert.equal(hooksNow(), before, 'the hook is taken away');
    noSecrets(r);
});

test('NOTHING is cleaned up: after a stop the batch sends no pause, no delete, no second create — the writes of the run are the creates it made, and the plan that exists still exists', async () => {
    const r = await go([...compactFlags(), ...RUN], freshBatch({ createModes: ['ok', 'ok', 'refuse'] }));
    assert.equal(r.code, 1);
    assert.equal(writeRequests(r).length, 3);
    assert.deepEqual(writeRequests(r).map((s) => s.path), [P.create, P.create, P.create]);
    assert.ok(Object.keys(r.state.plans).length === 2, 'the two plans are still there');
    assert.equal(r.state.opBodies?.length ?? 0, 0, 'no operation (pause or delete) was sent');
    assert.equal(r.json().exists.length, 2);
    assert.equal(r.json().goOn.notAttempted.length, 0, 'the stopped target was the last: nothing was left to attempt');
    assert.equal(r.json().goOn.stoppedTarget.n, 3);
});

test('a refusal at the FIRST target: nothing exists, the other targets are NOT_ATTEMPTED, nothing to clean up, no pause between targets that were not created', async () => {
    const r = await go([...compactFlags(), ...RUN], freshBatch({ createModes: ['refuse'] }));
    assert.equal(r.code, 1);
    assert.deepEqual(statuses(r), ['NOT_VERIFIED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.waits, []);
    const res = r.json();
    assert.deepEqual([res.exists, res.wayBack], [[], null]);
    assert.deepEqual(res.goOn.notAttempted.map((t) => t.n), [2, 3]);
    assert.equal(res.platformWrites, 1);
    assert.equal(productReads(r, 2), 1);
    assert.equal(productReads(r, 3), 1);
});

test('EVERY way a create can end that is not a verified success stops the batch at that target: nothing after it is attempted, the exit code is not 0, and what exists is told as the evidence allows', async () => {
    const modes = {
        'a refusal by the platform': ['refuse', { exists: false, exit: 1 }],
        'a refusal, but the plan was made': ['refuse-applied', { exists: true, exit: 1 }],
        'an answer that names no plan, the plan made': ['noid', { exists: true, exit: 1 }],
        'an answer that names no plan, none made': ['noid-lost', { exists: 'unknown', exit: 1 }],
        'a lost answer, the plan made': ['lost', { exists: true, exit: 1 }],
        'a lost request, nothing made': ['lost-nothing', { exists: 'unknown', exit: 1 }],
        'an empty answer, the plan made': ['empty', { exists: true, exit: 1 }],
        'a plan the platform made differently from what was asked': ['ignored', { exists: true, exit: 1 }],
        'a verification wall': ['wall', { exists: 'unknown', exit: 76 }],
        'a lost login': ['login', { exists: 'unknown', exit: 77 }],
    };
    for (const [why, [mode, want]] of Object.entries(modes)) {
        for (const extra of [RUN, PAUSE]) {
            const before = hooksNow();
            const r = await go([...compactFlags(), ...extra], freshBatch({ createModes: ['ok', mode] }));
            const label = `${why}${extra === PAUSE ? ' (with the pause)' : ''}`;
            assert.equal(r.code, want.exit, `${label}: ${r.err}`);
            assert.deepEqual(statuses(r), [extra === PAUSE ? 'CREATED_AND_PAUSED' : 'CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED'], label);
            assert.equal(r.json().targets[1].planExists, want.exists, label);
            assert.equal(createsOf(r).length, 2, `${label}: no third create, no retry of the second`);
            assert.equal(productReads(r, 3), 1, `${label}: nothing was asked about the third target`);
            assert.equal(nameReads(r, 'DY批量3'), 1, label);
            assert.equal(r.state.createCalls, 2, label);
            assert.equal(r.json().batchSummary.stoppedAt, 2, label);
            assert.equal(r.json().batchSummary.notAttempted, 1, label);
            assert.equal(r.json().batchSummary.complete, false, label);
            assert.notEqual(r.json().overall, 'VERIFIED', label);
            assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3/m, label);
            assert.equal(hooksNow(), before, `${label}: no hook is left behind`);
            // the plan of the stopped target is in `exists` exactly when it exists or may exist
            const inExists = r.json().exists.some((e) => e.n === 2);
            assert.equal(inExists, want.exists !== false, `${label}: exists`);
            noSecrets(r);
        }
    }
});

test('a stop with exit 76 or 77 is the batch\'s exit code and its `stop`, at once: the later targets are NOT_ATTEMPTED and nothing is sent for them — a wall met by a create, by a pause and by a read', async () => {
    const wallCreate = await go([...compactFlags(), ...PAUSE], freshBatch({ createModes: ['ok', 'wall'] }));
    assert.equal(wallCreate.code, 76);
    assert.deepEqual([wallCreate.json().stop.kind, wallCreate.json().stop.requestSent, wallCreate.json().stop.writeSent], ['wall', true, true]);
    assert.match(wallCreate.err, /^\[RISK_CONTROL\] .*Stop sending requests to this platform and do not retry/m);
    assert.deepEqual(pausesOf(wallCreate).length, 1, 'the pause of the first plan only: the wall at the second create ended the run');
    const wallPause = await go([...compactFlags(), ...PAUSE], freshBatch({ pauseModes: ['ok', 'wall'] }));
    assert.equal(wallPause.code, 76);
    assert.equal(createsOf(wallPause).length, 2);
    assert.deepEqual(statuses(wallPause), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(wallPause.json().exists.find((e) => e.n === 2).adId, planIdOf(2), 'the plan was made; whether it is paused is not known');
    assert.equal(wallPause.json().exists.find((e) => e.n === 2).planState, 'unknown');
    assert.deepEqual(wallPause.json().wayBack.pause, [`qianchuan plan-switch --id ${planIdOf(2)} --to off`]);
    const login = await go([...compactFlags(), ...RUN], freshBatch({ createModes: ['ok', 'login'] }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    // a wall met by a READ of the second target in the run (before anything of it was sent)
    let reads = 0;
    const wallRead = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) {
            reads += 1;
            if (reads === 2) return raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
        }
        return undefined;
    } });
    assert.equal(wallRead.code, 76, wallRead.err);
    const block = wallRead.json().targets[1];
    assert.deepEqual([block.status, block.planExists, block.exitCode, block.platformWrites], ['NOT_VERIFIED', false, 76, 0]);
    assert.deepEqual([wallRead.json().stop.kind, wallRead.json().stop.requestSent, wallRead.json().stop.writeSent], ['wall', false, true]);
    assert.equal(createsOf(wallRead).length, 1, 'the second target\'s create was never sent');
    assert.equal(productReads(wallRead, 3), 1);
    assert.doesNotMatch(wallRead.err, /\[RISK_CONTROL\] \[RISK_CONTROL\]/, 'the tag is said once');
});

test('another login than the one expected, met between two targets: exit 79, the target\'s run sent nothing, the rest are NOT_ATTEMPTED — and what the first target made is told', async () => {
    const r = await go([...compactFlags(), ...PAUSE, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], freshBatch(), { override: (req, state) => { if (state.createCalls >= 1) state.shop = OTHER_SHOP; return undefined; } });
    assert.equal(r.code, 79, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    const block = r.json().targets[1];
    assert.deepEqual([block.exitCode, block.planExists, block.platformWrites], [79, false, 0]);
    assert.match(block.why, /\[IDENTITY_MISMATCH\].*the request itself was not sent/);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.json().exists.map((e) => e.n), [1]);
    assert.equal(r.json().stop, undefined, '79 is not a wall or a lost login: no `stop`, the code is the batch\'s');
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3/m);
    noSecrets(r);
});

test('an error that is not a stop (a changed shape, a platform error in a read) ends the batch at that target before anything of it was sent: NOT_VERIFIED, no plan, the rest NOT_ATTEMPTED, exit 1', async () => {
    let n = 0;
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[1])) { n += 1; if (n === 2) return { status_code: 0, message: 'success', data: { productInfos: 'broken' } }; }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    const block = r.json().targets[1];
    assert.deepEqual([block.planExists, block.platformWrites, block.exitCode, block.result], [false, 0, 1, null]);
    assert.match(block.why, /^\[SCHEMA_MISMATCH\] 商品详情 get-product-detail: "productInfos" is a string, not an object/);
    assert.equal(block.error.code, 'SCHEMA_MISMATCH');
    assert.equal(block.error.mayHaveLeft, false);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.json().items.map((i) => [i.targetId, i.outcome, i.notSent ?? null]), [['target-1', 'VERIFIED_SUCCESS', null], ['target-2', 'FAILED', true], ['target-3', 'FAILED', true]]);
});

test('a platform error whose words carry an account number: the number is masked in the block, the line and the result — the canary does not appear anywhere', async () => {
    let n = 0;
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.nameExists && body.name === 'DY批量2') { n += 1; if (n === 2) return { status_code: 50001, message: `服务异常 ${AAVID} ${SHOP}` }; }
        return undefined;
    } });
    assert.equal(r.code, 1);
    assert.match(r.json().targets[1].why, /服务异常 <digits> <digits>/);
    assert.ok(!(r.out + r.err).includes(AAVID) && !(r.out + r.err).includes(SHOP));
    // and the platform's refusal of a create, whose words the single command masks, stays masked in the batch's line
    const refused = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url }) => (method === 'POST' && url.pathname === P.create ? { status_code: 40001, message: `账户${AAVID}余额不足` } : undefined) });
    assert.equal(refused.code, 1);
    assert.ok(!(refused.out + refused.err).includes(AAVID));
    assert.match(refused.err, /账户<digits>余额不足/);
});

test('a platform word that carries an account or shop number is masked wherever the BATCH shows it — the block\'s reasons, the rows of a refused run, the stderr line of each target, [BATCH_REFUSED] — and at a target\'s own turn too (review F4)', async () => {
    const over = { shopLimitStatus: { shopLimitStatus: 2, reason: `店铺${SHOP}体验分低于60分 账户${AAVID}` } };
    const canary = (text) => text.includes(SHOP) || text.includes(AAVID);
    // a preview: every target is blocked by the shop limit; the batch's own fields hold the words masked
    const pre = await go(compactFlags(), freshBatch(over));
    assert.equal(pre.code, 0, pre.err);
    assert.ok(pre.json().targets.every((t) => t.status === 'BLOCKED' && t.blocked.length === 1 && /店铺<digits>体验分低于60分 账户<digits>/.test(t.blocked[0]) && !canary(t.blocked[0])));
    assert.ok(!canary(pre.err), 'stderr of a preview');
    assert.match(pre.err, /^note: \[1\/3\] "DY批量1": preview BLOCKED — .*店铺<digits>体验分低于60分 账户<digits>/m);
    // a run that is refused up front: the rows, the loud line and the lines of the targets
    const refused = await go([...compactFlags(), ...RUN], freshBatch(over));
    assert.equal(refused.code, 1, refused.err);
    assert.deepEqual(writeRequests(refused), []);
    assert.ok(!canary(refused.err), 'stderr of a refused run');
    assert.match(refused.err, /^\[BATCH_REFUSED\] nothing was sent: 3 target\(s\) cannot be created as they stand — target 1 \("DY批量1"\): .*店铺<digits>体验分低于60分 账户<digits>/m);
    const res = refused.json();
    assert.ok(res.items.every((i) => /^blocked: .*店铺<digits>体验分低于60分 账户<digits>.*; nothing was sent for it$/.test(i.detail) && !canary(i.detail)));
    assert.ok(res.targets.every((t) => t.blocked.every((w) => !canary(w))));
    // at a target's own turn (the shop limit appears after the previews and the first target): the words of the single command's row, in the block's reason and on stderr
    let reads = 0;
    const late = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url }) => {
        if (method === 'GET' && url.pathname === P.shopLimitStatus) { reads += 1; if (reads === 7) return { status_code: 0, message: 'success', data: over.shopLimitStatus }; }
        return undefined;
    } });
    assert.equal(late.code, 1, late.err);
    assert.deepEqual(statuses(late), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.match(late.json().targets[1].why, /店铺<digits>体验分低于60分 账户<digits>/);
    assert.ok(!canary(late.err) && !canary(late.json().targets[1].why) && !canary(late.json().items[1].detail));
    assert.ok(!canary(late.json().goOn.stoppedTarget.advice));
});

test('a plain error thrown by the single command\'s run (a defect, not a platform word) ends the batch like any other: [INTERNAL] on stderr, the block says so, the rest are NOT_ATTEMPTED, exit 1', async () => {
    let n = 0;
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.nameExists && body.name === 'DY批量2') { n += 1; if (n === 2) throw new TypeError('boom'); }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /^\[INTERNAL\] TypeError: boom/m);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(r.json().targets[1].planExists, false);
});

test('an error AFTER a write request had been handed to the platform (the target\'s run fails while closing its transport) is told as such: the plan MAY exist, INDETERMINATE, look for it by name before creating again', async () => {
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { onTransport: (t, n) => {
        if (n === 6) { // the batch's transport, three previews, the first run, then the second run
            const close = t.close;
            t.close = () => { close(); throw new Error('the transport would not close'); };
        }
    } });
    assert.equal(r.code, 1, r.err);
    const block = r.json().targets[1];
    assert.deepEqual([block.status, block.planExists, block.platformWrites, block.error.mayHaveLeft], ['NOT_VERIFIED', 'unknown', 1, true]);
    assert.equal(createsOf(r).length, 2);
    assert.deepEqual(r.json().items.map((i) => [i.targetId, i.outcome]), [['target-1', 'VERIFIED_SUCCESS'], ['target-2', 'INDETERMINATE'], ['target-3', 'FAILED']]);
    assert.match(r.json().items[1].detail, /after a write request had been handed to the platform .* look for it by its name before creating anything again/);
    assert.deepEqual(r.json().exists.map((e) => [e.n, e.exists]), [[1, true], [2, 'unknown']]);
    assert.match(r.json().exists[1].find, /qianchuan uni-campaigns --view product/);
    assert.match(r.err, /ITS PLAN MAY EXIST — find it by its exact name before creating anything again/);
});

// ---- the pause ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('EVERY way a pause can end that is not a verified pause stops the batch at that target — its plan exists; what is known of its state is told, and the exact command to pause it is in the way back', async () => {
    const modes = {
        'refused': ['refuse', { state: 'on', exit: 1 }],
        'refused by name inside a good answer': ['flag', { state: 'on', exit: 1 }],
        'the answer lost, a read shows it off': ['lost', { state: 'off', exit: 1 }],
        'the request lost, nothing applied': ['lost-nothing', { state: 'on', exit: 1 }],
        'accepted but not applied': ['ignored', { state: 'on', exit: 1 }],
        'an empty answer, applied': ['empty', { state: 'off', exit: 1 }],
        'another plan named': ['stranger', { state: 'off', exit: 1 }],
        'a plan id too large to read': ['bignum', { state: 'unknown', exit: 1 }],
        'an asynchronous task': ['async', { state: 'on', exit: 1 }],
        'a request that never left': ['notsent', { state: 'on', exit: 1 }],
        'a plan whose switch cannot be read': ['noswitch', { state: 'unknown', exit: 1 }],
        'a wall': ['wall', { state: 'unknown', exit: 76, created: false }],
        'a lost login': ['login', { state: 'unknown', exit: 77, created: false }],
    };
    for (const [why, [mode, want]] of Object.entries(modes)) {
        // (a wall or a lost login met by the pause ends the single command's run there: the create is not read back, so its row is not a verified success — the plan exists all the same)
        const created = want.created ?? true;
        const before = hooksNow();
        const r = await go([...compactFlags(), ...PAUSE], freshBatch({ pauseModes: ['ok', mode] }));
        assert.equal(r.code, want.exit, `${why}: ${r.err}`);
        assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED'], why);
        const block = r.json().targets[1];
        assert.deepEqual([block.adId, block.planExists, block.planState, block.createVerified, block.pauseVerified], [planIdOf(2), true, want.state, created, false], why);
        assert.equal(createsOf(r).length, 2, why);
        assert.equal(pausesOf(r).length, 2, `${why}: the pause was sent once, not again`);
        assert.equal(productReads(r, 3), 1, why);
        assert.equal(r.json().batchSummary.created, created ? 2 : 1, `${why}: the create ${created ? 'was' : 'was not'} read back`);
        assert.equal(r.json().batchSummary.paused, 1, why);
        // the way back: a plan that is not read as off is to be paused
        assert.equal(r.json().wayBack.pause.includes(`qianchuan plan-switch --id ${planIdOf(2)} --to off`), want.state !== 'off', why);
        assert.equal(r.json().wayBack.pause.includes(`qianchuan plan-switch --id ${planIdOf(1)} --to off`), false, why);
        assert.equal(hooksNow(), before, why);
        noSecrets(r);
    }
});

test('a pause that is refused is loud — the single command\'s own [PLAN_IS_ON] with the exact command, marked with the target — and the batch\'s line says the plan exists', async () => {
    const r = await go([...compactFlags(), ...PAUSE], freshBatch({ pauseModes: ['ok', 'refuse'] }));
    assert.match(r.err, new RegExp(`^\\[PLAN_IS_ON\\] \\[2/3\\] --pause-after-create: plan ${planIdOf(2)} was created and the platform REFUSED the pause`, 'm'));
    assert.match(r.err, new RegExp(`THE PLAN IS ON\\. Pause it by hand: qianchuan plan-switch --id ${planIdOf(2)} --to off`));
    assert.match(r.err, new RegExp(`^\\[BATCH_STOPPED\\] Stopped at target 2 of 3 \\("DY批量2"\\): .*ITS PLAN EXISTS \\(${planIdOf(2)}\\)\\. Created and read back: 2 \\(1 read as paused\\)\\.`, 'm'));
    const res = r.json();
    assert.deepEqual(res.exists.map((e) => [e.n, e.planState, e.paused]), [[1, 'off', true], [2, 'on', false]]);
    assert.deepEqual(res.targets[1].result.pauseAfterCreate.warnings.length > 0, true);
    assert.equal(res.targets[1].result.pauseAfterCreate.planState, 'on');
});

// ---- before anything is sent ------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a run is REFUSED up front when the preview of any target says it would be refused: nothing is sent, every target is told, the rows are FAILED/notSent, exit 1 — a batch is not started when it is known to fail', async () => {
    const r = await go([...compactFlags(), ...PAUSE], freshBatch({ takenNames: new Set(['DY批量3']) }));
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(writeRequests(r), []);
    const res = r.json();
    assert.deepEqual([res.executed, res.platformWrites, res.overall], [true, 0, 'FAILED']);
    assert.deepEqual(statuses(r), ['NOT_ATTEMPTED', 'NOT_ATTEMPTED', 'BLOCKED']);
    assert.match(res.targets[0].why, /the batch was refused before anything was sent \(a target would be refused\)/);
    assert.deepEqual(res.targets[2].blocked, ['计划名称重复，请修改']);
    assert.ok(res.items.every((i) => i.outcome === 'FAILED' && i.notSent === true), 'a run that sent nothing has no PREVIEW row');
    assert.deepEqual(res.items.map((i) => i.blocked), [false, false, true]);
    assert.equal(res.batchSummary.refusedUpFront, true);
    assert.deepEqual([res.exists, res.wayBack, res.goOn], [[], null, null]);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: 1 target\(s\) cannot be created as they stand — target 3 \("DY批量3"\): 计划名称重复，请修改\./m);
    assert.deepEqual(r.waits, []);
    assert.equal(r.state.createCalls, 0);
    assert.match(res.note, /^NOTHING WAS SENT: the batch was refused before its first create/);
    // the targets that were previewed keep the single command's preview in their block, for the reader
    assert.equal(res.targets[0].result.items[0].outcome, 'PREVIEW');
});

test('a preview error in a run (a changed shape in one target\'s reads) refuses the whole run too, with the error told and nothing sent', async () => {
    let n = 0;
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[0])) { n += 1; return { status_code: 0, message: 'success', data: { productInfos: 'broken' } }; }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.equal(n, 1);
    assert.deepEqual(statuses(r), ['PREVIEW_ERROR', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.deepEqual(writeRequests(r), []);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: 1 target\(s\) cannot be created as they stand — target 1 \("DY批量1"\): \[SCHEMA_MISMATCH\]/m);
});

test('the first target of a run is created only after EVERY target has been previewed: the third target\'s preview comes before the first create', async () => {
    const r = await go([...compactFlags(), ...RUN], freshBatch());
    const firstCreate = r.factory.sent.findIndex((s) => s.path === P.create);
    const lastPreviewRead = r.factory.sent.findIndex((s, i) => i < firstCreate && s.path === P.nameExists && JSON.parse(s.body).name === 'DY批量3');
    assert.ok(lastPreviewRead > 0 && lastPreviewRead < firstCreate);
});

test('the same plan file is not run twice by accident: the names of the plans that exist are taken, so a second run of the whole batch is refused up front for every target', async () => {
    const state = freshBatch();
    const first = await go([...compactFlags(), ...RUN], state);
    assert.equal(first.code, 0);
    const second = await go([...compactFlags(), ...RUN], state);
    assert.equal(second.code, 1);
    assert.deepEqual(statuses(second), ['BLOCKED', 'BLOCKED', 'BLOCKED']);
    assert.equal(createsOf(second).length, 0);
    assert.equal(state.createCalls, 3, 'not one plan more');
});

test('the targets a stopped batch hands over (goOn.agreement) are a plan file that this command reads and runs: going on completes the batch', async () => {
    const state = freshBatch({ createModes: ['ok', 'refuse'] });
    const first = await go([...compactFlags(), ...RUN], state);
    assert.equal(first.code, 1);
    const on = first.json().goOn;
    // the refused target goes back into the file (the cause is dealt with: the platform's mode is now 'ok'), then the targets that were not attempted
    const file = planFile({ targets: [on.stoppedTarget.agreement, ...on.agreement.targets] });
    state.createModes = [];
    const second = await go(['--agreement', file, ...RUN], state);
    assert.equal(second.code, 0, second.err);
    assert.deepEqual(second.json().targets.map((t) => [t.name, t.status]), [['DY批量2', 'CREATED'], ['DY批量3', 'CREATED']]);
    assert.deepEqual(Object.keys(state.plans).length, 3, 'three plans in all');
});

test('what goOn.how says about the flags of a resumed compact-form batch is what the command does: the plan file with the options that are not about the targets runs; the value flags of the compact form without --products-each, or the whole compact form beside the file, are usage errors — nothing sent', async () => {
    const state = freshBatch({ createModes: ['ok', 'refuse'] });
    const first = await go([...compactFlags(), ...PAUSE], state);
    assert.equal(first.code, 1);
    const on = first.json().goOn;
    assert.match(on.how, /NOT with --products-each, --name-template or the value flags of the compact form/);
    const file = planFile({ targets: [on.stoppedTarget.agreement, ...on.agreement.targets] });
    state.createModes = [];
    const sent = state.createCalls;
    // the value flags of the compact form beside the file, without --products-each: a usage error (they would be ignored)
    const stray = await go(['--agreement', file, '--aweme', AWEME, '--budget', '300', ...PAUSE], state);
    assert.equal(stray.code, 2, stray.err);
    assert.match(stray.err, /--aweme, --budget describe the targets --products-each expands to; without --products-each they would be ignored/);
    // the whole compact form beside the file (what "and the same flags" used to tell a compact-form run to do): the products and the names of its targets are in the file too — a usage error
    const doubled = await go(['--agreement', file, ...compactFlags(), ...PAUSE], state);
    assert.equal(doubled.code, 2, doubled.err);
    assert.match(doubled.err, /have the same plan name/);
    assert.equal(state.createCalls, sent, 'neither sent a create');
    // the plan file with the options that are not about the targets (the pause, the wait between) goes on and completes the batch, each plan paused
    const resumed = await go(['--agreement', file, ...PAUSE, '--wait-between', '0'], state);
    assert.equal(resumed.code, 0, resumed.err);
    assert.deepEqual(resumed.json().targets.map((t) => [t.name, t.status]), [['DY批量2', 'CREATED_AND_PAUSED'], ['DY批量3', 'CREATED_AND_PAUSED']]);
    assert.equal(state.createCalls, sent + 2);
});

// ---- the guards are the single command's, re-checked at each target's own turn ---------------------------------------------------------------------------------------------------------------

test('what the previews found is not trusted at the target\'s turn: a name taken in the meantime blocks that target when its turn comes — the earlier targets stay created, the batch stops there, nothing is sent for it', async () => {
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { override: (req, state) => { if (state.createCalls >= 1) state.takenNames.add('DY批量3'); return undefined; } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'CREATED', 'NOT_VERIFIED']);
    const block = r.json().targets[2];
    assert.deepEqual([block.planExists, block.platformWrites, block.exitCode], [false, 0, 1]);
    assert.match(block.why, /blocked: 计划名称重复，请修改|计划名称重复/);
    assert.equal(createsOf(r).length, 2);
    assert.deepEqual(r.json().items.map((i) => [i.targetId, i.outcome]), [['target-1', 'VERIFIED_SUCCESS'], ['target-2', 'VERIFIED_SUCCESS'], ['target-3', 'FAILED']]);
    assert.deepEqual(r.json().goOn.notAttempted, [], 'the target that stopped it was the last');
    assert.equal(r.json().goOn.stoppedTarget.n, 3);
});

test('the single command\'s PRE-SEND guards run again just before each target\'s send: a shop the platform forbids at the second target\'s turn — after its reads, before its send — stops the batch with nothing sent for that target', async () => {
    let reads = 0;
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url }) => {
        if (method === 'GET' && url.pathname === P.shopLimitStatus) {
            reads += 1;
            // the previews read it three times, the first run twice (its reads, its pre-send guard): the sixth read is the second run's reads, the seventh its pre-send guard
            if (reads === 7) return { status_code: 0, message: 'success', data: { shopLimitStatus: 2, reason: '店铺体验分低于60分' } };
        }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.equal(reads, 7);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1, 'the second create was never sent');
    const block = r.json().targets[1];
    assert.deepEqual([block.planExists, block.platformWrites], [false, 0]);
    assert.match(block.why, /店铺体验分低于60分/);
    assert.equal(productReads(r, 3), 1);
});

test('the ROI cap is asked again just before each send too: a cap that appears at the second target\'s turn refuses that target, not the first', async () => {
    let asks = 0;
    const r = await go([...compactFlags(), ...RUN], freshBatch(), { override: ({ method, url }) => {
        if (method === 'POST' && url.pathname === P.roiSuggestion) {
            asks += 1;
            // previews: 3 asks; the first run: 2 (reads, pre-send); the second run: its reads (6th) and its pre-send guard (7th) — a cap of 2 against the goal 2.5
            if (asks === 7) return { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: 2.2, roi2UpperBound: 2, whiteListMap: { dualCommissionCreationDeliveryLogic: true } }] } };
        }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1);
    assert.match(r.json().targets[1].why, /ROI目标校验失败/);
});
