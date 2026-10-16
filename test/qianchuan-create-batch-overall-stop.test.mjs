import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import { AAVID, OTHER_SHOP, SHOP, noSecrets, planFile } from './qianchuan-create-batch-helpers.mjs';
import { EXISTING_OVERALL, PATHS2 } from './qianchuan-create-overall-helpers.mjs';
import {
    P, PRODUCTS, STRANGER, U1, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags, pausesOf, planIdOf, raw, withStranger, writeRequests,
} from './qianchuan-create-batch-overall-helpers.mjs';

// How a batch of 商品乘方 plans STOPS (qianchuan-create-batch-stop.test.mjs is the same for the 全域 batch): at the first target whose create (or pause) is not a verified success, the targets after it
// are NOT_ATTEMPTED — nothing is sent for them, not a read, not a write — the exit code is not 0, the result names what exists and the commands to clean up and to go on, and nothing is cleaned up.
// A wall (76), a lost login (77) and another login than expected (79) stop it at once. What is the 乘方 command's own: a create read back as ACCEPTED_UNVERIFIED (the lists lag, a plan of the account
// went away), a plan the answer named that is not the one this run made, a pair another plan holds. Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const hooksNow = () => interruptRegistry().hooks.length;
const RUN = ['--execute'];
const PAUSE = ['--execute', '--pause-after-create'];
const FAST = ['--wait-between', '0'];
const HOLDER = '1000000000000000401';

/** How many times the platform was asked about target `k`'s product / name (the preview asks once, the run once more). */
const productReads = (r, k) => r.factory.sent.filter((s) => s.path === P.productDetail && JSON.parse(s.body).productIds.includes(PRODUCTS[k - 1])).length;
const nameReads = (r, name) => r.factory.sent.filter((s) => s.path === P.nameExists && JSON.parse(s.body).name === name).length;
const lookups = (r, k) => r.factory.sent.filter((s) => s.path === P.listProducts && s.query.keyword === PRODUCTS[k - 1]).length;
/** What the platform was asked after its `n`-th create. */
const afterCreate = (r, n) => {
    const at = r.factory.sent.map((s, i) => [s, i]).filter(([s]) => s.method === 'POST' && s.path === P.create)[n - 1][1];
    return r.factory.sent.slice(at + 1);
};
const statuses = (r) => r.json().targets.map((t) => t.status);
/** The picker marks product `id` as held by an existing 控成本 plan (under the 抖音号 of the pair). */
const held = (id) => ({ picker: { [id]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: HOLDER } } } });

test('a refusal in the MIDDLE: the second create is refused by the platform — the batch stops there, the third target is NOT_ATTEMPTED and not one request of any kind is made for it after the stop', async () => {
    const before = hooksNow();
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch({ createModes: ['ok', 'refuse', 'ok'] }));
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 2, 'two creates were sent: the first, and the second that was refused — never a third, never a retry');
    assert.deepEqual(pausesOf(r), []);
    // nothing was asked about target 3 after the stop: its product and its name were read once (the preview) and never again; and after the refused create only the single command's own look for the plan by name
    assert.equal(productReads(r, 3), 1);
    assert.equal(nameReads(r, 'DY乘方3'), 1);
    assert.equal(lookups(r, 3), 1);
    assert.equal(productReads(r, 2), 2);
    assert.ok(afterCreate(r, 2).every((s) => [P.list, PATHS2.listSummary].includes(s.path)), `after the refused create the platform was asked: ${afterCreate(r, 2).map((s) => s.path).join(', ')}`);
    assert.equal(r.state.createCalls, 2);
    assert.deepEqual(r.waits, [2500], 'one pause (before target 2); none before target 3, which was never reached, none for a lookup after a refusal');
    assert.deepEqual([res.overall, res.platformWrites, res.executed], ['PARTIAL', 2, true]);
    assert.deepEqual(res.batchSummary, { total: 3, created: 1, paused: 0, notAttempted: 1, blocked: 0, errors: 0, stoppedAt: 2, refusedUpFront: false, complete: false });
    assert.deepEqual(res.items.map((i) => [i.targetId, i.outcome, i.notSent ?? null]), [['target-1', 'VERIFIED_SUCCESS', null], ['target-2', 'FAILED', null], ['target-3', 'FAILED', true]]);
    assert.match(res.items[2].detail, /^NOT_ATTEMPTED: the batch stopped at target 2 \("DY乘方2"\), which is not a verified success; nothing was sent for it$/);
    assert.equal(res.targets[2].platformWrites, 0);
    assert.deepEqual(res.exists.map((e) => [e.n, e.adId, e.planState]), [[1, planIdOf(1), 'on']], 'what exists: the first plan; the refused one was not made, by the platform\'s word');
    assert.deepEqual(res.goOn.notAttempted, [{ n: 3, name: 'DY乘方3' }]);
    assert.deepEqual(res.goOn.agreement.targets.map((t) => [t.name, t.product, t.aweme]), [['DY乘方3', PRODUCTS[2], U1]], 'the plan file entries are 乘方 targets: a product with a 抖音号');
    assert.deepEqual([res.goOn.stoppedTarget.n, res.goOn.stoppedTarget.planExists], [2, false]);
    assert.match(res.goOn.how, /^save goOn.agreement as a plan file and run this command again with --scene overall --agreement <that file>/);
    assert.deepEqual(res.wayBack.delete, [`qianchuan plan-delete --id ${planIdOf(1)} --from 'DY乘方1'`]);
    assert.equal(r.err.split('\n').filter((l) => l.startsWith('[BATCH_STOPPED]')).length, 1);
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3 \("DY乘方2"\): the platform refused this write and said why: .*日预算不满足要求/m);
    assert.match(r.err, /The platform made no plan for it\. Created and read back: 1\. Not attempted, nothing sent for them \(1\): 3 "DY乘方3"\./);
    assert.match(r.err, /No write was repeated \(a read may have been asked again: see batch\.readRetries\) and nothing was cleaned up/);
    assert.equal(hooksNow(), before, 'the hook is taken away');
    noSecrets(r);
});

test('NOTHING is cleaned up: after a stop the batch sends no pause, no delete, no second create — the writes of the run are the creates it made, and the plan that exists still exists', async () => {
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch({ createModes: ['ok', 'ok', 'refuse'] }));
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
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch({ createModes: ['refuse'] }));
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
        // the plan the platform made differently from what was asked is called something else: plan-create-overall-product cannot tell it from somebody else's plan, prints no way back for it, and so the batch
        // does not call it this target's plan either (the test below)
        'a plan the platform made differently from what was asked': ['ignored', { exists: 'unknown', exit: 1 }],
        'a verification wall': ['wall', { exists: 'unknown', exit: 76 }],
        'a lost login': ['login', { exists: 'unknown', exit: 77 }],
    };
    for (const [why, [mode, want]] of Object.entries(modes)) {
        for (const extra of [RUN, PAUSE]) {
            const before = hooksNow();
            const r = await go([...overallCompactFlags(), ...extra], freshOverallBatch({ createModes: ['ok', mode] }));
            const label = `${why}${extra === PAUSE ? ' (with the pause)' : ''}`;
            assert.equal(r.code, want.exit, `${label}: ${r.err}`);
            assert.deepEqual(statuses(r), [extra === PAUSE ? 'CREATED_AND_PAUSED' : 'CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED'], label);
            assert.equal(r.json().targets[1].planExists, want.exists, label);
            assert.equal(createsOf(r).length, 2, `${label}: no third create, no retry of the second`);
            assert.equal(productReads(r, 3), 1, `${label}: nothing was asked about the third target`);
            assert.equal(nameReads(r, 'DY乘方3'), 1, label);
            assert.equal(lookups(r, 3), 1, label);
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

test('a plan the create\'s answer named that is somebody else\'s (the single command reads it back under another name and prints no way back): the batch stops, does NOT call it this target\'s plan, prints no pause or delete for it, and says the plan this run made may exist', async () => {
    for (const extra of [RUN, PAUSE]) {
        const state = withStranger({ createModes: ['ok', 'stranger'] });
        const r = await go([...overallCompactFlags(), ...extra], state);
        const label = extra === PAUSE ? 'with the pause' : 'no pause';
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.deepEqual(statuses(r), [extra === PAUSE ? 'CREATED_AND_PAUSED' : 'CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED'], label);
        const block = r.json().targets[1];
        assert.deepEqual([block.adId, block.planExists, block.answerNamedAnotherPlan], [null, 'unknown', STRANGER], label);
        assert.equal(createsOf(r).length, 2, label);
        const res = r.json();
        assert.deepEqual(res.exists.map((e) => [e.n, e.adId]), [[1, planIdOf(1)], [2, null]], label);
        assert.match(res.exists[1].find, / — the plan that carries the exact name "DY乘方2"\. It MAY BE ON and spending/, label);
        assert.ok(!JSON.stringify([res.wayBack.pause, res.wayBack.delete, res.wayBack.deleteAgreements]).includes(STRANGER), `${label}: no pause or delete for the other plan`);
        assert.deepEqual(res.wayBack.switchOn ?? [], extra === PAUSE ? [`qianchuan plan-switch --id ${STRANGER} --to on`] : [], `${label}: the one command for it is the switch-on of a plan the pause went to (BR-1)`);
        assert.ok(!JSON.stringify(res.items).includes(`"adId":"${STRANGER}"`), label);
        assert.match(r.err, /ITS PLAN MAY EXIST AND BE ON — find it by its exact name before creating anything again, and pause it once found/, label);
        assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3/m, label);
        assert.equal(res.goOn.stoppedTarget.planExists, 'unknown', label);
        if (extra === PAUSE) assert.match(r.err, new RegExp(`^\\[PAUSED_OTHER_PLAN\\] \\[2/3\\] --pause-after-create: the create's answer named plan ${STRANGER}`, 'm'), 'the single command\'s own loud line, marked with the target');
        assert.equal(Object.hasOwn(state.plans[STRANGER].adDetailInfo, 'adOptType'), true);
    }
});

test('a stop with exit 76 or 77 is the batch\'s exit code and its `stop`, at once: the later targets are NOT_ATTEMPTED and nothing is sent for them — a wall met by a create, by a pause and by a read', async () => {
    const wallCreate = await go([...overallCompactFlags(), ...PAUSE], freshOverallBatch({ createModes: ['ok', 'wall'] }));
    assert.equal(wallCreate.code, 76);
    assert.deepEqual([wallCreate.json().stop.kind, wallCreate.json().stop.requestSent, wallCreate.json().stop.writeSent], ['wall', true, true]);
    assert.match(wallCreate.err, /^\[RISK_CONTROL\] .*Stop sending requests to this platform and do not retry/m);
    assert.deepEqual(pausesOf(wallCreate).length, 1, 'the pause of the first plan only: the wall at the second create ended the run');
    const wallPause = await go([...overallCompactFlags(), ...PAUSE], freshOverallBatch({ pauseModes: ['ok', 'wall'] }));
    assert.equal(wallPause.code, 76);
    assert.equal(createsOf(wallPause).length, 2);
    assert.deepEqual(statuses(wallPause), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(wallPause.json().exists.find((e) => e.n === 2).adId, planIdOf(2), 'the plan was made; whether it is paused is not known');
    assert.equal(wallPause.json().exists.find((e) => e.n === 2).planState, 'unknown');
    assert.deepEqual(wallPause.json().wayBack.pause, [`qianchuan plan-switch --id ${planIdOf(2)} --to off`]);
    const login = await go([...overallCompactFlags(), ...RUN], freshOverallBatch({ createModes: ['ok', 'login'] }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    // a wall met by a READ of the second target in the run (before anything of it was sent)
    let reads = 0;
    const wallRead = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url, body }) => {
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
    const r = await go([...overallCompactFlags(), ...PAUSE, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], freshOverallBatch(), { override: (req, state) => { if (state.createCalls >= 1) state.shop = OTHER_SHOP; return undefined; } });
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
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url, body }) => {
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

test('a platform word that carries an account or shop number is masked wherever the batch shows it — the block\'s reasons, the rows of a refused run, the stderr line of each target, [BATCH_REFUSED] — in a read error and in a refusal of the create', async () => {
    const canary = (text) => text.includes(SHOP) || text.includes(AAVID);
    let n = 0;
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url, body }) => {
        // (from the second read on, for good: a one-off answer like this is asked again by the batch's read retries and no longer ends the run)
        if (method === 'POST' && url.pathname === P.nameExists && body.name === 'DY乘方2') { n += 1; if (n >= 2) return { status_code: 50001, message: `服务异常 ${AAVID} ${SHOP}` }; }
        return undefined;
    } });
    assert.equal(r.code, 1);
    assert.match(r.json().targets[1].why, /服务异常 <digits> <digits>/);
    assert.ok(!canary(r.out + r.err));
    const refused = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url }) => (method === 'POST' && url.pathname === P.create ? { status_code: 40001, message: `账户${AAVID}余额不足` } : undefined) });
    assert.equal(refused.code, 1);
    assert.ok(!canary(refused.out + refused.err));
    assert.match(refused.err, /账户<digits>余额不足/);
    // a block's reasons in a preview, and a run refused up front
    const over = { shopLimitStatus: { shopLimitStatus: 2, reason: `店铺${SHOP}体验分低于60分 账户${AAVID}` } };
    const pre = await go(overallCompactFlags(), freshOverallBatch(over));
    assert.equal(pre.code, 0, pre.err);
    assert.ok(pre.json().targets.every((t) => t.status === 'BLOCKED' && t.blocked.length === 1 && /店铺<digits>体验分低于60分 账户<digits>/.test(t.blocked[0]) && !canary(t.blocked[0])));
    assert.ok(!canary(pre.err));
    const refusedUp = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(over));
    assert.equal(refusedUp.code, 1, refusedUp.err);
    assert.deepEqual(writeRequests(refusedUp), []);
    assert.ok(!canary(refusedUp.err));
    assert.match(refusedUp.err, /^\[BATCH_REFUSED\] nothing was sent: 3 target\(s\) cannot be created as they stand — target 1 \("DY乘方1"\): .*店铺<digits>体验分低于60分 账户<digits>/m);
    assert.ok(refusedUp.json().items.every((i) => /^blocked: .*店铺<digits>体验分低于60分 账户<digits>.*; nothing was sent for it$/.test(i.detail) && !canary(i.detail)));
});

test('a plain error thrown by the single command\'s run (a defect, not a platform word) ends the batch like any other: [INTERNAL] on stderr, the block says so, the rest are NOT_ATTEMPTED, exit 1', async () => {
    let n = 0;
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.nameExists && body.name === 'DY乘方2') { n += 1; if (n === 2) throw new TypeError('boom'); }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /^\[INTERNAL\] TypeError: boom/m);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(r.json().targets[1].planExists, false);
});

test('an error AFTER a write request had been handed to the platform (the target\'s run fails while closing its transport) is told as such: the plan MAY exist, INDETERMINATE, look for it by name in the 乘方 table before creating again', async () => {
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { onTransport: (t, n) => {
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
    assert.match(r.json().exists[1].find, / — the plan that carries the exact name "DY乘方2"\. It MAY BE ON and spending/);
    assert.match(r.err, /ITS PLAN MAY EXIST AND BE ON — find it by its exact name before creating anything again, and pause it once found/);
});

// ---- what is the 乘方 create's own: the lists lag, a plan of the account goes away ------------------------------------------------------------------------------------------------------------

test('a create read back as ACCEPTED_UNVERIFIED stops the batch: the 乘方 table\'s total stays MORE than its rows (a list that stops short — not the lag, which the batch no longer waits for), the single command\'s patient read uses up its waits, so the target is not a verified success although its plan exists — target 2 is never sent', async () => {
    // after the create the table's total says one row more than the list holds, for good: the rows are not the rows that were expected, and nothing can settle the read
    const state = freshOverallBatch({ summaryTotal: (rows, s) => (Object.keys(s.plans).length > 0 ? rows + 1 : rows) });
    const r = await go([...overallCompactFlags(), ...RUN], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['NOT_VERIFIED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    const block = r.json().targets[0];
    assert.deepEqual([block.adId, block.planExists, block.createVerified, block.planState], [planIdOf(1), true, false, 'on']);
    assert.equal(r.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.waits, [2500, 4000, 6000, 10000, 15000, 20000, 30000], 'the waits are the single command\'s patient read: the batch waited for nothing of its own');
    assert.equal(createsOf(r).length, 1, 'the create is never repeated while the lists are read again, and the second target is never sent');
    assert.equal(productReads(r, 2), 1, 'target 2 was only previewed');
    assert.deepEqual(r.json().exists.map((e) => [e.n, e.adId, e.planState, e.createVerified]), [[1, planIdOf(1), 'on', false]]);
    assert.deepEqual(r.json().wayBack.pause, [`qianchuan plan-switch --id ${planIdOf(1)} --to off`], 'the plan exists and nothing paused it');
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 1 of 3 \("DY乘方1"\): .*ITS PLAN EXISTS \(1000000000000000201\)/m);
    assert.notEqual(r.json().overall, 'VERIFIED');
});

test('a create that makes the platform delete or change ANOTHER plan of the account is not a verified success (the single command compares the six listings before and after): the batch stops at that target and nothing is attempted after it', async () => {
    // the platform removes an existing 乘方 plan when the create is applied
    const state = freshOverallBatch({ afterCreate: (s) => { s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL); } });
    const r = await go([...overallCompactFlags(), ...RUN], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['NOT_VERIFIED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.match(r.err, /^\[OTHER_PLANS_CHANGED\] \[1\/3\]/m, 'the single command\'s own loud line, marked with the target');
    assert.equal(r.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(createsOf(r).length, 1);
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 1 of 3/m);
    assert.equal(r.json().targets[0].adId, planIdOf(1));
});

test('a read-back that cannot see the plan yet (its detail is not there) is the same: ACCEPTED_UNVERIFIED stops the batch — never a success, never a later target', async () => {
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url }, state) => (method === 'GET' && url.pathname === P.detail && url.searchParams.get('adid') === planIdOf(2) && state.plans[planIdOf(2)] ? { status_code: 0, message: 'success', data: {} } : undefined) });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(r.json().items[1].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.json().items[1].detail, /verification read failed: .*no plan detail/);
    assert.equal(r.json().targets[1].adId, planIdOf(2));
    assert.equal(createsOf(r).length, 2);
    assert.equal(productReads(r, 3), 1);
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
        'a plan whose switch cannot be read': ['noswitch', { state: 'unknown', exit: 1, created: false }],
        'a wall': ['wall', { state: 'unknown', exit: 76, created: false }],
        'a lost login': ['login', { state: 'unknown', exit: 77, created: false }],
    };
    for (const [why, [mode, want]] of Object.entries(modes)) {
        // (a wall or a lost login met by the pause ends the single command's run there: the create is not read back, so its row is not a verified success — the plan exists all the same)
        const created = want.created ?? true;
        const before = hooksNow();
        const r = await go([...overallCompactFlags(), ...PAUSE], freshOverallBatch({ pauseModes: ['ok', mode] }));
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

test('a pause that is ACCEPTED_UNVERIFIED (the platform acknowledged it, the plan still reads ON after the single command\'s reads) stops the batch at that target: exit 1, its plan is ON, the way back pauses it, target 3 is never sent', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE], freshOverallBatch({ pauseModes: ['ok', 'ignored'] }));
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED_AND_PAUSED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(r.json().items.find((i) => i.targetId === 'target-2:pause').outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.waits, [2500, 2500, 4000, 6000], 'the pause between targets, then the single command\'s three more reads of the plan (2.5 s, 4 s, 6 s)');
    const block = r.json().targets[1];
    assert.deepEqual([block.planState, block.pauseVerified, block.createVerified], ['on', false, true]);
    assert.deepEqual(r.json().wayBack.pause, [`qianchuan plan-switch --id ${planIdOf(2)} --to off`]);
    assert.equal(createsOf(r).length, 2);
    assert.match(r.err, /^\[PLAN_IS_ON\] \[2\/3\] --pause-after-create: plan 1000000000000000202 was created and the platform acknowledged the pause, but the 4 reads made after it/m);
});

test('a pause that is refused is loud — the single command\'s own [PLAN_IS_ON] with the exact command, marked with the target — and the batch\'s line says the plan exists', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE], freshOverallBatch({ pauseModes: ['ok', 'refuse'] }));
    assert.match(r.err, new RegExp(`^\\[PLAN_IS_ON\\] \\[2/3\\] --pause-after-create: plan ${planIdOf(2)} was created and the platform REFUSED the pause`, 'm'));
    assert.match(r.err, new RegExp(`THE PLAN IS ON\\. Pause it by hand: qianchuan plan-switch --id ${planIdOf(2)} --to off`));
    assert.match(r.err, new RegExp(`^\\[BATCH_STOPPED\\] Stopped at target 2 of 3 \\("DY乘方2"\\): .*ITS PLAN EXISTS \\(${planIdOf(2)}\\)\\. Created and read back: 2 \\(1 read as paused\\)\\.`, 'm'));
    const res = r.json();
    assert.deepEqual(res.exists.map((e) => [e.n, e.planState, e.paused]), [[1, 'off', true], [2, 'on', false]]);
    assert.deepEqual(res.targets[1].result.pauseAfterCreate.warnings.length > 0, true);
    assert.equal(res.targets[1].result.pauseAfterCreate.planState, 'on');
});

// ---- before anything is sent ------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a run is REFUSED up front when the preview of any target says it would be refused: nothing is sent, every target is told, the rows are FAILED/notSent, exit 1 — a batch is not started when it is known to fail', async () => {
    const r = await go([...overallCompactFlags(), ...PAUSE], freshOverallBatch({ takenNames: new Set(['DY乘方3']) }));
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
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: 1 target\(s\) cannot be created as they stand — target 3 \("DY乘方3"\): 计划名称重复，请修改\./m);
    assert.deepEqual(r.waits, []);
    assert.equal(r.state.createCalls, 0);
    assert.match(res.note, /^NOTHING WAS SENT: the batch was refused before its first create/);
    assert.equal(res.targets[0].result.items[0].outcome, 'PREVIEW');
});

test('a pair another plan holds blocks ITS target in the preview, with the picker\'s words; a run is then refused up front and sends NOTHING for ANY target — no create for the targets that were fine either, no pause, and the picker is asked once per target', async () => {
    const pre = await go(overallCompactFlags(), freshOverallBatch(held(PRODUCTS[1])));
    assert.equal(pre.code, 0, pre.err);
    const res = pre.json();
    assert.deepEqual(statuses(pre), ['WOULD_CREATE', 'BLOCKED', 'WOULD_CREATE']);
    assert.match(res.targets[1].blocked[0], new RegExp(PRODUCTS[1]));
    assert.match(res.targets[1].blocked[0], /控成本 <digits>/, 'the plan\'s id is masked like the single command\'s own rows');
    assert.match(res.targets[1].blocked[0], /plan-upgrade-overall --id <digits>/, 'the page\'s own alternative is named');
    assert.ok(!res.targets[1].blocked[0].includes(HOLDER));
    assert.equal(res.batchSummary.executable, false);
    assert.match(pre.err, /^\[PREVIEW_BLOCKED\] a run with --execute would send NOTHING: 1 target\(s\) would be refused/m);
    assert.deepEqual([1, 2, 3].map((k) => lookups(pre, k)), [1, 1, 1], 'one lookup of the picker per target in the sweep');
    const run = await go([...overallCompactFlags(), ...PAUSE], freshOverallBatch(held(PRODUCTS[1])));
    assert.equal(run.code, 1, run.err);
    assert.deepEqual(statuses(run), ['NOT_ATTEMPTED', 'BLOCKED', 'NOT_ATTEMPTED']);
    assert.deepEqual(writeRequests(run), [], 'not one write for any target');
    assert.equal(run.json().platformWrites, 0);
    assert.equal(run.state.createCalls, 0);
    assert.equal(run.state.pauseCalls, 0);
    assert.match(run.err, /^\[BATCH_REFUSED\] nothing was sent: 1 target\(s\) cannot be created as they stand — target 2 \("DY乘方2"\): /m);
    assert.deepEqual([1, 2, 3].map((k) => lookups(run, k)), [1, 1, 1], 'the sweep only: no target ran, so no second round');
    // the full words, with the plan that holds the pair, are the single command's own result in the block
    assert.match(run.json().targets[1].result.blocked[0], new RegExp(`控成本 ${HOLDER}`));
    assert.ok(run.json().targets.every((t) => !t.adId), 'no target has a plan');
    assert.deepEqual(run.json().targets.map((t) => t.platformWrites ?? 0), [0, 0, 0]);
});

test('a refusal that only shows in a target\'s OWN round — the single command\'s lookup just before its send — stops the batch at that target: the target before it was created, nothing of this one was sent, the rest are not attempted', async () => {
    let seen = 0;
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST], freshOverallBatch(), { override: ({ url }, state) => {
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
    assert.match(block.why, /^the product picker, read again immediately before the send, refuses a pair: 商品选择器：商品 <digits>（抖音号 <digits>）已有计划（控成本 <digits>）/, 'the words of the single command, with the numbers of the platform masked');
    assert.match(r.err, /^\[BATCH_STOPPED\] Stopped at target 2 of 3/m);
    assert.deepEqual(r.json().goOn.notAttempted.map((t) => t.n), [3]);
    assert.equal(lookups(r, 3), 1, 'nothing was asked about the third target after the stop');
});

test('a pair that the FIRST plan of the batch now holds is the single command\'s to refuse at the second target\'s turn: the same product under the same 抖音号 is a usage error up front, so the picker\'s answer after the first create is what stops a batch whose pairs differ only by their holder', async () => {
    // the platform has the picker report product 2 as held by the plan target 1 made (the id of the first plan): the second target is refused at its own turn, with nothing sent for it
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST], freshOverallBatch(), { override: ({ url }, state) => {
        if (url.pathname === P.listProducts && url.searchParams.get('keyword') === PRODUCTS[1] && state.createCalls >= 1) state.picker[PRODUCTS[1]] = { info: { isCreateRoi2Limit: true, createOverallMarketingLimitAdId: planIdOf(1) } };
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1);
    assert.match(r.json().targets[1].why, /乘方 <digits>|乘方 \d+/);
    assert.deepEqual([r.json().targets[1].planExists, r.json().targets[1].platformWrites], [false, 0]);
});

test('a preview error in a run (a changed shape in one target\'s reads) refuses the whole run too, with the error told and nothing sent', async () => {
    let n = 0;
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url, body }) => {
        if (method === 'POST' && url.pathname === P.productDetail && body.productIds.includes(PRODUCTS[0])) { n += 1; return { status_code: 0, message: 'success', data: { productInfos: 'broken' } }; }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.equal(n, 1);
    assert.deepEqual(statuses(r), ['PREVIEW_ERROR', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.deepEqual(writeRequests(r), []);
    assert.match(r.err, /^\[BATCH_REFUSED\] nothing was sent: 1 target\(s\) cannot be created as they stand — target 1 \("DY乘方1"\): \[SCHEMA_MISMATCH\]/m);
});

test('the first target of a run is created only after EVERY target has been previewed: the third target\'s preview comes before the first create', async () => {
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch());
    const firstCreate = r.factory.sent.findIndex((s) => s.path === P.create);
    const lastPreviewRead = r.factory.sent.findIndex((s, i) => i < firstCreate && s.path === P.nameExists && JSON.parse(s.body).name === 'DY乘方3');
    assert.ok(lastPreviewRead > 0 && lastPreviewRead < firstCreate);
});

test('the same plan file is not run twice by accident: the names of the plans that exist are taken, so a second run of the whole batch is refused up front for every target', async () => {
    const state = freshOverallBatch();
    const first = await go([...overallCompactFlags(), ...RUN], state);
    assert.equal(first.code, 0);
    const second = await go([...overallCompactFlags(), ...RUN], state);
    assert.equal(second.code, 1);
    assert.deepEqual(statuses(second), ['BLOCKED', 'BLOCKED', 'BLOCKED']);
    assert.equal(createsOf(second).length, 0);
    assert.equal(state.createCalls, 3, 'not one plan more');
});

test('the targets a stopped batch hands over (goOn.agreement) are a plan file that this command reads with --scene overall and runs: going on completes the batch', async () => {
    const state = freshOverallBatch({ createModes: ['ok', 'refuse'] });
    const first = await go([...overallCompactFlags(), ...RUN], state);
    assert.equal(first.code, 1);
    const on = first.json().goOn;
    // the refused target goes back into the file (the cause is dealt with: the platform's mode is now 'ok'), then the targets that were not attempted
    const file = planFile({ targets: [on.stoppedTarget.agreement, ...on.agreement.targets] });
    state.createModes = [];
    const second = await go(['--scene', 'overall', '--agreement', file, ...RUN], state);
    assert.equal(second.code, 0, second.err);
    assert.deepEqual(second.json().targets.map((t) => [t.name, t.status]), [['DY乘方2', 'CREATED'], ['DY乘方3', 'CREATED']]);
    assert.deepEqual(Object.keys(state.plans).length, 3, 'three plans in all');
});

test('what goOn.how says about the flags of a resumed batch is what the command does: the plan file with --scene overall and the options that are not about the targets runs; without --scene overall the file is a file of unknown keys; the value flags of the compact form without --products-each, or the whole compact form beside the file, are usage errors — nothing sent', async () => {
    const state = freshOverallBatch({ createModes: ['ok', 'refuse'] });
    const first = await go([...overallCompactFlags(), ...PAUSE], state);
    assert.equal(first.code, 1);
    const on = first.json().goOn;
    assert.match(on.how, /NOT with --products-each, --name-template or the value flags of the compact form/);
    assert.match(on.how, /\(a pair or a name that is in both is a usage error\)/);
    const file = planFile({ targets: [on.stoppedTarget.agreement, ...on.agreement.targets] });
    state.createModes = [];
    const sent = state.createCalls;
    // without --scene overall: a file of 乘方 targets read as 全域 targets (unknown keys), a usage error
    const noScene = await go(['--agreement', file, ...PAUSE], state);
    assert.equal(noScene.code, 2, noScene.err);
    assert.match(noScene.err, /the plan file target 1 has unknown key\(s\): product/);
    // the value flags of the compact form beside the file, without --products-each: a usage error (they would be ignored)
    const stray = await go(['--scene', 'overall', '--agreement', file, '--aweme', U1, '--budget', '300', ...PAUSE], state);
    assert.equal(stray.code, 2, stray.err);
    assert.match(stray.err, /--aweme, --budget describe the targets --products-each expands to; without --products-each they would be ignored/);
    // the whole compact form beside the file: the names of its targets are in the file too — a usage error
    const doubled = await go(['--agreement', file, ...overallCompactFlags(), ...PAUSE], state);
    assert.equal(doubled.code, 2, doubled.err);
    assert.match(doubled.err, /have the same plan name/);
    assert.equal(state.createCalls, sent, 'neither sent a create');
    // the plan file with --scene overall and the options that are not about the targets goes on and completes the batch, each plan paused
    const resumed = await go(['--scene', 'overall', '--agreement', file, ...PAUSE, '--wait-between', '0'], state);
    assert.equal(resumed.code, 0, resumed.err);
    assert.deepEqual(resumed.json().targets.map((t) => [t.name, t.status]), [['DY乘方2', 'CREATED_AND_PAUSED'], ['DY乘方3', 'CREATED_AND_PAUSED']]);
    assert.equal(state.createCalls, sent + 2);
});

// ---- the guards are the single command's, re-checked at each target's own turn ---------------------------------------------------------------------------------------------------------------

test('what the previews found is not trusted at the target\'s turn: a name taken in the meantime blocks that target when its turn comes — the earlier targets stay created, the batch stops there, nothing is sent for it', async () => {
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: (req, state) => { if (state.createCalls >= 1) state.takenNames.add('DY乘方3'); return undefined; } });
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
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url }) => {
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
    const r = await go([...overallCompactFlags(), ...RUN], freshOverallBatch(), { override: ({ method, url }) => {
        if (method === 'POST' && url.pathname === P.roiSuggestion) {
            asks += 1;
            // two asks per read here (the baseline, then the graph's): previews 6, the first run 4 (its reads, its pre-send guard), the second run's reads 11-12 and its pre-send guard 13-14 — a cap of 2 against the goal 2.5
            if (asks >= 13) return { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: 2.2, roi2UpperBound: 2, whiteListMap: { dualCommissionCreationDeliveryLogic: true } }] } };
        }
        return undefined;
    } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1);
    assert.match(r.json().targets[1].why, /ROI目标校验失败/);
});
