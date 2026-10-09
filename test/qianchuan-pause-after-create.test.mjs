import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as productCmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import * as liveCmd from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import * as shopCmd from '../src/commands/qianchuan/plan-create-shop.mjs';
import * as switchCmd from '../src/commands/qianchuan/plan-switch.mjs';
import { PAUSE_OPTION, PAUSE_OPTIONS } from '../src/commands/qianchuan/pause-after-create.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import {
    OP, OP_PATH, clockOf, makeGoPause, product, writeRequests,
} from './qianchuan-pause-helpers.mjs';

// `--pause-after-create` on `qianchuan plan-create-uni-product` (and the shared behaviour of the other two commands): a plan is ON from the moment it exists, so the create command sends the pause of the plan its
// answer names, at once, once, BEFORE any read-back, and reads the plan back afterwards. The whole matrix runs against the fake 千川 platform of the create tests plus the plan table's operation endpoint (the request
// `qianchuan plan-switch` sends), behind the REAL page transport and the real dispatch. Every id, name and number here is made up.

const { AAVID, AWEME, CUSTOM_READS, GATE_READS, NAME, PICKS, PLAN_ID, ROI_READ, SHOP, CREATE, DETAIL, P } = product;
const go = makeGoPause(productCmd, 'plan-create-uni-product');
const goSwitch = makeGoPause(switchCmd, 'plan-switch');
const flags = (extra = []) => [...product.flags(), ...extra];
const PAUSE_FLAG = `--${PAUSE_OPTION}`;
const WITH = [PAUSE_FLAG];
const REAL = ['--execute', PAUSE_FLAG];
const hooksNow = () => interruptRegistry().hooks.length;
const tags = (text) => [...text.matchAll(/\[(PLAN_IS_ON|PLAN_MAY_BE_ON|PAUSE_NOT_CLEAN)\]/g)].map((m) => m[1]);
const created = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === P.create);
const pauses = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === OP_PATH);
const switchCommand = (id) => `qianchuan plan-switch --id ${id} --to off`;
const leakFree = (before) => assert.equal(hooksNow(), before, 'no interrupt hook of this run is left registered');

// ---- the option and its words ----------------------------------------------------------------------------------------------------------------------------------------------

test('the option is a flag of all three create commands, each help documents it, and the help says what it sends, what it cannot promise and how it fails', () => {
    assert.deepEqual(Object.keys(PAUSE_OPTIONS), [PAUSE_OPTION]);
    assert.deepEqual(PAUSE_OPTIONS[PAUSE_OPTION], { type: 'boolean' });
    for (const [label, cmd] of [['plan-create-uni-product', productCmd], ['plan-create-uni-live', liveCmd], ['plan-create-shop', shopCmd]]) {
        assert.deepEqual(cmd.options[PAUSE_OPTION], { type: 'boolean' }, `${label} takes the flag`);
        const text = cmd.help.replace(/\s+/g, ' ');
        for (const must of [
            `--${PAUSE_OPTION}`, 'a SECOND write', 'exactly the request qianchuan plan-switch --id <adId> --to off sends', 'BEFORE any read-back of the create', 'optType: 2', '/ad/api/pmc/v1/batch_update_operation',
            'platformWrites 2', 'pauseAfterCreate.timings', 'VERIFIED only when both writes are verified', 'exits non-zero (1; 76 / 77 at a wall or a lost login)', 'read again after 2.5, 4 and 6 seconds', 'the pause is never sent again', 'What it cannot promise', 'delivery in that time is not excluded',
            '[PLAN_IS_ON] / [PLAN_MAY_BE_ON]', '[PAUSE_NOT_CLEAN]', 'THE PLAN MAY BE ON', 'THE PLAN IS ON', 'the create\'s answer names no plan id', 'refused or its answer is lost', 'still shows the switch on',
            'nothing is retried', 'A pause is never sent for a plan the create\'s answer did not name', 'The pause is a pause, not a delete',
            // what the run does that the help must not leave out
            'a note on stderr says so at the first read that still shows it on',
            'to the pause being handed to the transport (the request leaves a little later: the page transport prepares it first), to its answer (the bound to rely on)',
            'read pauseAfterCreate.planState (off / on / unknown / no-plan)',
            'the pause is sent WITHOUT first reading the plan and without honouring the platform\'s lock on its switch', 'a lock shows up as a refused pause',
            'for 推直播间 and 全店托管 plans it rests on the page\'s code and offline tests only',
            // what the one real run of 2026-10-09 saw (docs/VALIDATION.md section 35), and what it did not cover
            'A create followed at once by this pause ran for real twice, on 2026-10-09 (docs/VALIDATION.md sections 35 and 37): 控成本 推商品 plans with a start in the future, both writes VERIFIED_SUCCESS each time, the switch read back off',
            'for a plan that starts at once, a 放量 plan and the other two kinds it has not',
            'the create is not read back (exit 76 / 77, THE PLAN MAY BE ON)',
            'A create the platform REFUSES is taken at its word', 'pauseAfterCreate.status NOT_NEEDED', 'plan-create-uni-live makes no such read', 'would not be noticed there',
        ]) assert.ok(text.includes(must), `${label}: the help says ${must}`);
        assert.ok(!text.includes('has never run for real'), `${label}: the help no longer says the create-then-pause chain never ran (it ran once, section 35)`);
    }
});

test('the flag takes no value, and --pause-after-create=false is the option off (a preview of a run without it)', async () => {
    const off = await go([...flags(), `--${PAUSE_OPTION}=false`], product.fresh(), { now: clockOf() });
    assert.equal(off.code, 0, off.err);
    assert.equal(off.json().items.length, 1, 'one row: nothing about a pause');
    assert.equal(Object.hasOwn(off.json(), 'pauseAfterCreate'), false);
    const bad = await go([...flags(), `--${PAUSE_OPTION}=maybe`], product.fresh());
    assert.equal(bad.code, 2, bad.err);
    assert.equal(bad.factory.made, 0, 'nothing was made');
});

// ---- the preview -----------------------------------------------------------------------------------------------------------------------------------------------------------

test('a preview with the option shows BOTH requests (the create, then the pause for the id the create will return), says the option is on, and sends nothing', async () => {
    const before = hooksNow();
    const r = await go([...flags(), ...WITH], product.fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, CUSTOM_READS, 'a preview reads what it always reads');
    assert.deepEqual(writeRequests(r), [], 'no write request');
    assert.equal(r.state.counts.create, 0);
    assert.equal(r.state.counts.pause, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((i) => [i.targetKind, i.targetId, i.outcome, i.desiredValue]), [['adId', 'new-1', 'PREVIEW', NAME], ['adId', 'new-1:pause', 'PREVIEW', 'off']]);
    assert.match(res.items[1].detail, /would pause the plan the create returns, at once after the create's answer and before any read-back/);
    // the create's request is the one a run without the option shows
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, P.create);
    // and the pause's request: plan-switch's, for the id the create will return
    const pac = res.pauseAfterCreate;
    assert.equal(pac.enabled, true);
    assert.equal(pac.status, 'PREVIEW');
    assert.equal(pac.kind, 'product');
    assert.deepEqual(pac.pause.request, {
        method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: product.GFVERSION },
        body: { objects: [{ objectID: '<the adId the create answers with>', type: 1 }], optType: 2 },
    });
    assert.equal(pac.pause.sent, false);
    assert.equal(pac.ok, false);
    assert.match(pac.pauseRequest, /qianchuan plan-switch --id <adId> --to off/);
    assert.match(pac.limits, /delivery in that time is not excluded/);
    assert.ok(pac.platformEffects.length >= 1 && /关闭后/.test(pac.platformEffects[0]), 'the page\'s warning of a pause is in the preview');
    assert.match(res.note, /add --execute to write TWO requests: the create \(request\), then/);
    assert.match(res.note, /pauseAfterCreate\.pause\.request/);
    assert.match(r.err, /--pause-after-create is on: a run with --execute would send TWO writes/);
    assert.doesNotMatch(r.err, /\[PLAN_/);
    assert.doesNotMatch(r.out, new RegExp(`${AAVID}|${SHOP}`), 'no account in the preview');
    leakFree(before);
});

test('a blocked create with the option: the preview and the run say there is nothing to pause, and nothing is sent', async () => {
    const taken = () => product.fresh({ takenNames: new Set([NAME]) });
    const preview = await go([...flags(), ...WITH], taken());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().items.length, 1, 'only the create row: it would not be sent');
    assert.equal(preview.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.match(preview.json().pauseAfterCreate.reason, /nothing would be sent for the create/);
    assert.doesNotMatch(preview.err, /--pause-after-create is on/, 'the note about two writes is not said for a run that sends nothing');
    const run = await go([...flags(), ...REAL], taken());
    assert.equal(run.code, 1);
    assert.equal(run.json().items.length, 1);
    assert.equal(run.json().items[0].outcome, 'FAILED');
    assert.equal(run.json().items[0].notSent, true);
    assert.equal(run.json().platformWrites, 0);
    assert.equal(run.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.deepEqual(writeRequests(run), []);
    assert.doesNotMatch(run.err, /\[PLAN_/, 'a plan that was never made is not "on"');
});

// ---- the run ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('a run: the create is sent once, then AT ONCE the pause of the plan its answer names, then both reads — nothing is read between the two writes', async () => {
    const before = hooksNow();
    const clock = clockOf();
    const r = await go([...flags(), ...REAL], product.fresh(), { now: clock });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...CUSTOM_READS, ...GATE_READS, ROI_READ, ...PICKS, CREATE, OP, DETAIL, DETAIL], 'the order of every request: the pause follows the create directly, both reads come after the pause');
    assert.equal(r.seen.indexOf(OP), r.seen.indexOf(CREATE) + 1, 'nothing between the create and the pause');
    assert.equal(r.seen.slice(0, r.seen.indexOf(OP)).filter((x) => x === DETAIL).length, 0, 'no read of the plan before the pause');
    assert.equal(created(r).length, 1, 'the create is sent once');
    assert.equal(pauses(r).length, 1, 'the pause is sent once');
    assert.equal(r.state.counts.pause, 1);
    assert.deepEqual(r.state.opBodies, [{ objects: [{ objectID: PLAN_ID, type: 1 }], optType: 2 }], 'the page\'s row request for ONE plan: the pause');
    assert.equal(r.state.plans[PLAN_ID].adDetailInfo.adOptType, 1, 'the plan reads as off afterwards');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 2);
    assert.equal(res.executed, true);
    assert.deepEqual(res.items.map((i) => [i.targetKind, i.targetId, i.outcome]), [['adId', 'new-1', 'VERIFIED_SUCCESS'], ['adId', PLAN_ID, 'VERIFIED_SUCCESS']]);
    assert.equal(res.items[0].observedValue, NAME);
    assert.equal(res.items[1].observedValue, 'off');
    assert.equal(res.items[1].desiredValue, 'off');
    assert.match(res.items[1].detail, /acknowledged this target with no reported error, and a re-read shows the requested value/);
    assert.deepEqual(res.restore, [], 'a create is not undone by writing the other way, and the pause offers no restore: starting a plan is a start');
    assert.equal(Object.hasOwn(res, 'anomalies'), false, 'nothing the answers could not account for');
    assert.equal(res.sentAsDescribed, true);
    assert.equal(Object.hasOwn(res, 'stop'), false);
    assert.deepEqual(res.created, { adId: PLAN_ID, orderId: product.ORDER_ID });
    assert.deepEqual(res.wayBack, { pause: switchCommand(PLAN_ID), delete: `qianchuan plan-delete --id ${PLAN_ID} (a delete: it cannot be undone)` });
    const pac = res.pauseAfterCreate;
    assert.deepEqual([pac.status, pac.planState, pac.ok, pac.planId, pac.createAnswerNamedPlanId], ['PAUSED', 'off', true, PLAN_ID, true]);
    assert.equal(pac.create.outcome, 'VERIFIED_SUCCESS');
    assert.equal(pac.pause.sent, true);
    assert.equal(pac.pause.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(pac.pause.readBack, { switch: 'off', adOptType: 1, reads: 1 });
    assert.deepEqual(pac.pause.request, { method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: product.GFVERSION }, body: { objects: [{ objectID: PLAN_ID, type: 1 }], optType: 2 } });
    assert.equal(Object.hasOwn(pac, 'ifOn'), false, 'nothing to do by hand');
    assert.deepEqual(pac.warnings, []);
    assert.doesNotMatch(r.err, /\[PLAN_/);
    assert.match(res.note, /request: what was sent/);
    assert.equal(res.request.path, P.create, '`request` is the create (the first write); the pause\'s is in pauseAfterCreate.pause.request');
    leakFree(before);
});

test('TIMINGS: five readings of the injected clock — the create sent, its answer, the pause sent, its answer, the read that shows the plan off — and the milliseconds are counted from the create\'s ANSWER', async () => {
    const clock = clockOf([5_000, 5_020, 5_027, 5_300, 5_345]);
    const r = await go([...flags(), ...REAL], product.fresh(), { now: clock });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(clock.calls, [5_000, 5_020, 5_027, 5_300, 5_345], 'the clock is read exactly five times in a good run: no stray reading');
    const pac = r.json().pauseAfterCreate;
    assert.deepEqual(pac.timings, {
        clock: pac.timings.clock,
        createRequestToAnswerMs: 20, createAnswerToPauseSentMs: 7, createAnswerToPauseAnsweredMs: 280, createAnswerToReadBackShowsOffMs: 325, createRequestToReadBackShowsOffMs: 345,
    });
    assert.match(pac.timings.clock, /this tool/);
    assert.match(pac.timings.clock, /not read/);
    assert.equal(pac.create.requestToAnswerMs, 20);
    assert.equal(pac.pause.sentAfterCreateAnswerMs, 7);
    assert.equal(pac.pause.answeredAfterCreateAnswerMs, 280);
    assert.equal(pac.pause.readBackShowsOffAfterCreateAnswerMs, 325);
    assert.match(r.err, /counted from the create's answer: the pause was handed to the transport at \+7 ms, answered at \+280 ms, a read showed the plan OFF at \+325 ms/);
    assert.match(r.err, /delivery in that time is not excluded/);
    // without an injected clock the machine's clock is used: the numbers are whole and not negative
    const real = await go([...flags(), ...REAL], product.fresh());
    for (const v of Object.values(real.json().pauseAfterCreate.timings).slice(1)) assert.ok(Number.isInteger(v) && v >= 0, String(v));
});

test('LAG: a pause the platform shows only after a few seconds — the read-back is repeated after 2.5 and 4 s (reads only), the third read shows the plan off, the pause was sent once, and the time to the read that shows off is the third read\'s', async () => {
    const clock = clockOf([5_000, 5_010, 5_013, 5_100, 11_700]);
    const r = await go([...flags(), ...REAL], product.fresh({ pause: 'lag' }), { now: clock });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, [2500, 4000]);
    assert.equal(pauses(r).length, 1, 'the write is never repeated');
    assert.equal(r.state.counts.detail, 4, 'three reads of the pause, one of the create');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.items[1].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(res.pauseAfterCreate.pause.readBack, { switch: 'off', adOptType: 1, reads: 3 });
    assert.equal(res.pauseAfterCreate.timings.createAnswerToReadBackShowsOffMs, 6_690, 'counted to the read that SHOWED it off');
    assert.deepEqual(clock.calls, [5_000, 5_010, 5_013, 5_100, 11_700], 'one stamp for the read that showed it off, none for the reads that did not');
    assert.deepEqual(res.pauseAfterCreate.warnings, []);
    assert.doesNotMatch(r.err, /\[PLAN_/);
});

test('a pause that is never read as off has no "shows off" time, and the pause\'s time is not claimed for a request that was never sent', async () => {
    const clock = clockOf();
    const r = await go([...flags(), ...REAL], product.fresh({ pause: 'ignored' }), { now: clock });
    const t = r.json().pauseAfterCreate.timings;
    assert.equal(t.createAnswerToReadBackShowsOffMs, null);
    assert.equal(t.createRequestToReadBackShowsOffMs, null);
    assert.equal(t.createAnswerToPauseSentMs, 3);
    assert.equal(t.createAnswerToPauseAnsweredMs, 240);
    assert.deepEqual(clock.calls.length, 4, 'four readings: no "shows off" stamp');
    assert.deepEqual(r.waits, [2500, 4000, 6000]);
    assert.doesNotMatch(r.err, /a read showed the plan OFF/);
});

test('the pause request is EXACTLY plan-switch\'s: the same path, query, JSON text and headers (names, in order) as `qianchuan plan-switch --id <id> --to off --execute` sends for the same plan', async () => {
    const run = await go([...flags(), ...REAL], product.fresh());
    assert.equal(run.code, 0, run.err);
    const [mine] = pauses(run);
    // plan-switch against a platform that holds the plan the create made
    const state = product.fresh();
    state.plans[PLAN_ID] = structuredClone(run.state.plans[PLAN_ID]);
    Object.assign(state.plans[PLAN_ID].adDetailInfo, { adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中' });
    const sw = await goSwitch(['--id', PLAN_ID, '--to', 'off', '--execute'], state);
    assert.equal(sw.code, 0, sw.err);
    const [theirs] = pauses(sw);
    assert.equal(mine.method, theirs.method);
    assert.equal(mine.path, theirs.path);
    assert.deepEqual(mine.query, theirs.query);
    assert.equal(mine.body, theirs.body, 'the very JSON text');
    assert.deepEqual(mine.headers.map(([k]) => k), theirs.headers.map(([k]) => k), 'the same headers in the same order');
    assert.deepEqual(mine.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.equal(Object.fromEntries(mine.headers)['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(mine.body), { objects: [{ objectID: PLAN_ID, type: 1 }], optType: 2 });
    assert.equal(mine.query.aavid, AAVID);
});

test('the create is not changed by the option: its request is byte for byte the one a run without the option sends', async () => {
    const plain = await go([...flags(), '--execute'], product.fresh());
    const withPause = await go([...flags(), ...REAL], product.fresh());
    const [a] = created(plain);
    const [b] = created(withPause);
    assert.equal(a.body, b.body);
    assert.deepEqual(a.query, b.query);
    assert.deepEqual(a.headers.map(([k]) => k), b.headers.map(([k]) => k));
    assert.equal(plain.json().items[0].outcome, withPause.json().items[0].outcome);
});

test('a 放量 plan, a plan file and a start in the future go through the same way: the option is the command\'s, not the plan\'s', async () => {
    const nobid = await go([...product.nobidFlags(), ...REAL], product.fresh({ whitelist: product.NOBID_WHITELIST }));
    assert.equal(nobid.code, 0, nobid.err);
    assert.deepEqual(nobid.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(nobid.seen.at(-3), OP);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-pause-')), 'plan.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ name: NAME, aweme: AWEME, products: [product.P1], bid: 'custom', budget: '300.5', roi: 2.5, start: '2026-10-01', end: '2026-10-07', qcpx: 'off' }] }));
    const agreed = await go(['--agreement', file, ...REAL], product.fresh());
    assert.equal(agreed.code, 0, agreed.err);
    assert.equal(agreed.json().overall, 'VERIFIED');
    assert.equal(agreed.json().platformWrites, 2);
    assert.equal(pauses(agreed).length, 1);
    const future = await go([...flags(['--start', '2026-10-01', '--end', '2026-10-07']), ...REAL], product.fresh());
    assert.equal(future.code, 0, future.err);
    assert.equal(future.json().pauseAfterCreate.status, 'PAUSED');
});

test('with the identity check, BOTH writes carry the account that was checked (the pause\'s query names it), and another login sends nothing at all', async () => {
    const ok = await go([...flags(), ...REAL, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], product.fresh());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().transport.identity.verdict, 'MATCH');
    assert.equal(ok.json().overall, 'VERIFIED');
    for (const w of writeRequests(ok)) assert.equal(w.query.aavid, AAVID, w.path);
    assert.equal(writeRequests(ok).length, 2);
    assert.equal(ok.factory.ledger.filter((l) => l.purpose === 'write').length, 2, 'the ledger counts the two writes');
    const other = await go([...flags(), ...REAL, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], product.fresh({ shop: product.OTHER_SHOP }));
    assert.equal(other.code, 79);
    assert.deepEqual(writeRequests(other), []);
    assert.deepEqual(other.seen, [`GET ${P.userInfo}`]);
});

// ---- nothing to pause ------------------------------------------------------------------------------------------------------------------------------------------------

test('the platform REFUSES the create: no plan was made, so there is no pause row, no pause request and nothing loud — only the create\'s own failure', async () => {
    const r = await go([...flags(), ...REAL], product.fresh({ write: 'refuse' }));
    assert.equal(r.code, 1);
    assert.equal(r.json().items.length, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().platformWrites, 1);
    assert.equal(pauses(r).length, 0);
    assert.equal(r.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.equal(r.json().pauseAfterCreate.planState, 'no-plan');
    assert.match(r.json().pauseAfterCreate.reason, /the platform refused the create/);
    assert.doesNotMatch(r.err, /\[PLAN_/, 'a refused create left no plan "on"');
    assert.deepEqual(r.json().pauseAfterCreate.warnings, []);
});

test('the create never left (a request the page could not even start): no pause, nothing loud, exit 1', async () => {
    const r = await go([...flags(), ...REAL], product.fresh({ write: 'notsent' }));
    assert.equal(r.code, 1);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().items.length, 1);
    assert.equal(r.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.match(r.json().pauseAfterCreate.reason, /was not sent/);
    assert.equal(pauses(r).length, 0);
    assert.doesNotMatch(r.err, /\[PLAN_/);
});

// ---- the create's answer names no plan id: the pause cannot be sent --------------------------------------------------------------------------------------------------------

// [what the answer was like, the fake's write mode, what the first line says, whether the platform made the plan (the run's own lookup by name then finds it)]
const noId = [
    ['an answer with neither an adId nor an orderId', 'noid', /the answer names neither an adId nor an orderId/, true],
    ['an answer with only an orderId', 'orderonly', /the answer names an orderId but no adId/, true],
    ['an adId that is a number above 2^53 (its digits are lost)', 'bignum', /too large to be read exactly/, true],
    ['an answer that is lost (the connection drops after the request was handed over)', 'lost', /the create gave no answer/, true],
    ['an answer that is lost and a plan that was never made', 'lost-nothing', /the create gave no answer/, false],
    ['an answer with no id and a plan that was never made', 'noid-lost', /the answer names neither an adId nor an orderId/, false],
    ['an empty 200', 'empty', /the create gave no answer/, true],
];
for (const [label, write, why, made] of noId) {
    test(`NO ID — ${label}: the pause is NOT sent, THE PLAN MAY BE ON is said on stderr and in the result with the lookup and the plan-switch command, exit 1, nothing is retried`, async () => {
        const before = hooksNow();
        const r = await go([...flags(), ...REAL], product.fresh({ write }));
        assert.equal(r.code, 1, r.err);
        assert.equal(pauses(r).length, 0, 'no pause is sent for a plan the answer did not name');
        assert.equal(created(r).length, 1, 'and the create is not sent again');
        const res = r.json();
        assert.equal(res.platformWrites, 1);
        assert.equal(res.items.length, 2);
        assert.equal(res.items[1].outcome, 'FAILED');
        assert.equal(res.items[1].notSent, true);
        assert.equal(res.items[1].targetId, 'new-1:pause');
        assert.match(res.items[1].detail, /THE PLAN MAY BE ON/);
        assert.notEqual(res.overall, 'VERIFIED');
        const pac = res.pauseAfterCreate;
        assert.equal(pac.status, 'PAUSE_NOT_SENT');
        assert.equal(pac.ok, false);
        assert.equal(pac.createAnswerNamedPlanId, false);
        assert.equal(pac.pause.sent, false);
        assert.match(pac.pause.reason, why);
        // the first line is said before the create is read back; when the run's own lookup by name then FINDS the plan, a second line says which plan it is
        assert.equal(pac.warnings.length, made ? 2 : 1);
        assert.deepEqual(tags(r.err), made ? ['PLAN_MAY_BE_ON', 'PLAN_MAY_BE_ON'] : ['PLAN_MAY_BE_ON'], r.err);
        for (const w of pac.warnings) assert.ok(r.err.includes(w), 'the same words on stderr and in the result');
        // and the first line is out BEFORE the create's own read-back — the lookup by name — goes to the platform: said first, not after the read
        const lookupAt = r.stderrAt.find(([what]) => what === `POST ${P.list}`);
        assert.ok(lookupAt, 'the lookup by name was made');
        assert.ok(lookupAt[1].includes(pac.warnings[0]), 'the loud line was on stderr already when the lookup went out');
        if (made) {
            assert.match(pac.warnings[1], new RegExp(`the lookup by name found plan ${PLAN_ID}, which carries the name this run sent; it was NOT paused`));
            assert.ok(pac.warnings[1].includes(switchCommand(PLAN_ID)) && pac.warnings[1].includes(`qianchuan campaign-detail --id ${PLAN_ID}`));
            assert.ok(r.err.indexOf(pac.warnings[0]) < r.err.indexOf(pac.warnings[1]));
        }
        assert.match(pac.warnings[0], /THE PLAN MAY BE ON/);
        assert.match(pac.warnings[0], why);
        assert.ok(pac.warnings[0].includes(`"${NAME}"`), 'the name to look for');
        assert.ok(pac.warnings[0].includes('qianchuan uni-campaigns --view product'), 'where to look');
        assert.ok(pac.warnings[0].includes(switchCommand('<its id>')), 'the command that pauses it');
        assert.match(pac.warnings[0], /do NOT create again before looking/);
        leakFree(before);
    });
}

test('NO ID — a plan the lookup finds by its name AFTER the create is reported with its commands, and still no pause is sent for it', async () => {
    const r = await go([...flags(), ...REAL], product.fresh({ write: 'noid' }));
    const pac = r.json().pauseAfterCreate;
    assert.deepEqual(r.json().reads.lookup, { by: 'name', found: 1 });
    assert.equal(pac.foundByName.planId, PLAN_ID);
    assert.match(pac.foundByName.note, /found by its name AFTER the create; the answer did not name it, so no pause was sent for it/);
    assert.deepEqual(pac.ifOn, { read: `qianchuan campaign-detail --id ${PLAN_ID}`, pause: switchCommand(PLAN_ID) });
    assert.equal(pac.planId, PLAN_ID);
    assert.equal(pauses(r).length, 0);
    assert.equal(r.state.plans[PLAN_ID].adDetailInfo.adOptType, 0, 'the plan is still on: this run did not pause it');
    // a plan the lookup does not find: the advice is to look
    const none = await go([...flags(), ...REAL], product.fresh({ write: 'noid-lost' }));
    assert.equal(none.json().pauseAfterCreate.foundByName, undefined);
    assert.match(none.json().pauseAfterCreate.ifOn.find, /Find it by the name this run sent/);
    assert.equal(none.json().pauseAfterCreate.planId, null);
});

// ---- the pause fails ---------------------------------------------------------------------------------------------------------------------------------------------------

// pause mode -> what the run must say. `tag`: the loud line (null: none); `plan`: planState; `status`: the pause row's outcome; `top`: pauseAfterCreate.status; `overall`; `code`.
const pauseModes = [
    { mode: 'ok', tag: null, plan: 'off', row: 'VERIFIED_SUCCESS', top: 'PAUSED', overall: 'VERIFIED', code: 0 },
    { mode: 'noresults', tag: null, plan: 'off', row: 'VERIFIED_SUCCESS', top: 'PAUSED', overall: 'VERIFIED', code: 0 },
    { mode: 'refuse', tag: 'PLAN_IS_ON', plan: 'on', row: 'FAILED', top: 'PAUSE_NOT_CONFIRMED', overall: 'PARTIAL', code: 1, words: /REFUSED the pause, \d+ ms after the create's answer \(status_code 40001 — 操作失败\)/ },
    { mode: 'flag', tag: 'PLAN_IS_ON', plan: 'on', row: 'FAILED', top: 'PAUSE_NOT_CONFIRMED', overall: 'PARTIAL', code: 1, words: /REFUSED the pause, \d+ ms after the create's answer \(计划状态不允许操作/ },
    { mode: 'ignored', tag: 'PLAN_IS_ON', plan: 'on', row: 'ACCEPTED_UNVERIFIED', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 1, words: /the 4 reads made after it \(over several seconds\) still show the switch ON/, reads: 5, waits: [2500, 4000, 6000] },
    { mode: 'async', tag: 'PLAN_IS_ON', plan: 'on', row: 'ACCEPTED_UNVERIFIED', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 1, words: /still show the switch ON/, reads: 5, waits: [2500, 4000, 6000] },
    { mode: 'notsent', tag: 'PLAN_IS_ON', plan: 'on', row: 'FAILED', top: 'PAUSE_NOT_CONFIRMED', overall: 'PARTIAL', code: 1, words: /the pause request was NOT sent \(could not create the request/, notSent: true, reads: 1 }, // a request that never left is not read back
    { mode: 'lost-nothing', tag: 'PLAN_IS_ON', plan: 'on', row: 'INDETERMINATE', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 1, words: /its outcome is not known/, reads: 5, waits: [2500, 4000, 6000] },
    { mode: 'bignum', tag: 'PLAN_MAY_BE_ON', plan: 'unknown', row: 'INDETERMINATE', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 1, words: /its outcome is not known/, reads: 1 }, // an answer nobody can read is not read back
    { mode: 'lost', tag: 'PAUSE_NOT_CLEAN', plan: 'off', row: 'OBSERVED_DESIRED_STATE', top: 'PAUSED_OBSERVED', overall: 'UNCERTAIN', code: 1, words: /OFF, so it is off as far as that read can tell — but this write is NOT verified/ },
    { mode: 'empty', tag: 'PAUSE_NOT_CLEAN', plan: 'off', row: 'OBSERVED_DESIRED_STATE', top: 'PAUSED_OBSERVED', overall: 'UNCERTAIN', code: 1 },
    { mode: 'stranger', tag: 'PAUSE_NOT_CLEAN', plan: 'off', row: 'OBSERVED_DESIRED_STATE', top: 'PAUSED_OBSERVED', overall: 'UNCERTAIN', code: 1 },
    { mode: 'wall', tag: 'PLAN_MAY_BE_ON', plan: 'unknown', row: 'INDETERMINATE', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 76, words: /verification \/ rate-limit wall/ },
    { mode: 'login', tag: 'PLAN_MAY_BE_ON', plan: 'unknown', row: 'INDETERMINATE', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 77, words: /lost login/ },
];
for (const m of pauseModes) {
    test(`THE PAUSE — ${m.mode}: the create's row is VERIFIED, the pause row is ${m.row}, the plan is ${m.plan}, exit ${m.code}${m.tag ? `, [${m.tag}] on stderr and in the result` : ''}; the pause is sent once and never again`, async () => {
        const before = hooksNow();
        const r = await go([...flags(), ...REAL], product.fresh({ pause: m.mode }));
        assert.equal(r.code, m.code, r.err);
        assert.equal(created(r).length, 1);
        assert.equal(pauses(r).length, 1, 'the pause is sent exactly once: nothing is retried');
        assert.equal(r.state.counts.pause, 1);
        assert.deepEqual(r.waits, m.waits ?? [], 'only a read that still shows the switch ON is waited for (2.5, 4 and 6 s); a refusal and a stop are not');
        const res = r.json();
        assert.equal(res.platformWrites, m.notSent ? 1 : 2, 'a pause that never left is not a write');
        assert.equal(res.overall, m.overall);
        assert.equal(res.items.length, 2);
        assert.equal(res.items[1].targetId, PLAN_ID);
        assert.equal(res.items[1].outcome, m.row);
        if (m.notSent) {
            assert.equal(res.items[1].notSent, true);
            assert.equal(res.pauseAfterCreate.timings.createAnswerToPauseSentMs, null, 'a request that never left has no time');
            assert.equal(res.pauseAfterCreate.pause.sent, false);
        }
        const pac = res.pauseAfterCreate;
        assert.deepEqual([pac.status, pac.planState, pac.ok, pac.planId], [m.top, m.plan, m.mode === 'ok' || m.mode === 'noresults', PLAN_ID]);
        if (!m.notSent) assert.equal(pac.pause.sent, true);
        assert.equal(pac.create.outcome, res.items[0].outcome);
        if (m.tag === null) {
            assert.deepEqual(tags(r.err), []);
            assert.deepEqual(pac.warnings, []);
        } else {
            assert.deepEqual(tags(r.err), [m.tag], r.err);
            assert.equal(pac.warnings.length, 1);
            assert.ok(r.err.includes(pac.warnings[0]), 'the same words on stderr and in the result');
            if (m.tag === 'PAUSE_NOT_CLEAN') {
                // the plan reads off: not said to be on, but not a success either, and the way to look again is given
                assert.doesNotMatch(pac.warnings[0], /THE PLAN (IS|MAY BE) ON/);
                assert.ok(pac.warnings[0].includes(`qianchuan campaign-detail --id ${PLAN_ID}`));
                assert.ok(pac.warnings[0].includes(switchCommand(PLAN_ID)), 'and the exact command, should it read on after all');
                assert.equal(Object.hasOwn(pac, 'ifOn'), false);
            } else {
                assert.match(pac.warnings[0], m.tag === 'PLAN_IS_ON' ? /THE PLAN IS ON/ : /THE PLAN MAY BE ON/);
                assert.ok(pac.warnings[0].includes(switchCommand(PLAN_ID)), 'the exact command');
                assert.ok(pac.warnings[0].includes(`qianchuan campaign-detail --id ${PLAN_ID}`) || ['refuse', 'flag', 'notsent'].includes(m.mode), 'and how to look');
                assert.match(pac.warnings[0], /do NOT run the create again/);
                assert.deepEqual(pac.ifOn, { read: `qianchuan campaign-detail --id ${PLAN_ID}`, pause: switchCommand(PLAN_ID) });
            }
            assert.match(pac.warnings[0], /Nothing was retried/);
            if (m.words) assert.match(pac.warnings[0], m.words);
        }
        // the loud line is said BEFORE the create's read-back: what stderr held when the second read of the plan (the create's) reached the platform
        const reads = r.stderrAt.filter(([what]) => what === DETAIL);
        if (m.code !== 76 && m.code !== 77) {
            assert.equal(reads.length, m.reads ?? 2, 'the pause\'s read (when its answer could be read) and the create\'s read');
            if (m.tag !== null) assert.ok(reads.at(-1)[1].includes(`[${m.tag}]`), 'the loud line was already out when the create\'s read-back went');
            assert.equal(res.items[0].outcome, 'VERIFIED_SUCCESS', 'the create is read back all the same');
        }
        leakFree(before);
    });
}

test('a pause that meets a wall or a lost login stops the run: the create is NOT read back, nothing more is asked of the platform, and the exit code is the stop\'s', async () => {
    for (const [mode, code, kind] of [['wall', 76, 'wall'], ['login', 77, 'login']]) {
        const r = await go([...flags(), ...REAL], product.fresh({ pause: mode }));
        assert.equal(r.code, code);
        assert.equal(r.seen.at(-1), OP, 'the pause is the last request: no read after a stop');
        assert.equal(r.state.counts.detail, 0, 'no read of the plan at all');
        const res = r.json();
        assert.equal(res.stop.kind, kind);
        assert.equal(res.stop.requestSent, true);
        assert.equal(res.stop.writeSent, true);
        assert.match(res.pauseAfterCreate.createReadBack, /not made: the pause met a wall or a login problem/);
        assert.equal(res.items[0].outcome, 'ACCEPTED_UNVERIFIED');
        assert.match(res.items[0].detail, /re-read did not return this target/);
        assert.match(r.err, kind === 'wall' ? /\[RISK_CONTROL\]|Stop sending requests to this platform/ : /\[SESSION_EXPIRED\]/);
    }
});

test('a wall met by the CREATE: no pause is sent (the transport is halted), the plan MAY BE ON, said loudly with the stop in the result, exit 76', async () => {
    const before = hooksNow();
    const r = await go([...flags(), ...REAL], product.fresh({ write: 'wall' }));
    assert.equal(r.code, 76);
    assert.equal(pauses(r).length, 0);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().items.length, 2);
    assert.equal(r.json().items[1].outcome, 'FAILED');
    assert.equal(r.json().items[1].notSent, true);
    assert.equal(r.json().pauseAfterCreate.status, 'PAUSE_NOT_SENT');
    assert.equal(r.json().pauseAfterCreate.reason, 'stopped');
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON']);
    assert.match(r.json().pauseAfterCreate.warnings[0], /the create met a verification \/ rate-limit wall/);
    assert.match(r.json().pauseAfterCreate.warnings[0], /THE PLAN MAY BE ON/);
    assert.equal(r.state.counts.detail, 0);
    leakFree(before);
});

test('the read after the pause cannot be read (the detail has no switch): the pause is acknowledged but not confirmed — THE PLAN MAY BE ON, exit 1; the create is still read back', async () => {
    const r = await go([...flags(), ...REAL], product.fresh({ pause: 'noswitch' }));
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.equal(res.items[1].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(res.items[1].detail, /verification read failed/);
    assert.equal(res.pauseAfterCreate.planState, 'unknown');
    assert.equal(res.pauseAfterCreate.pause.readBack, null);
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON']);
    assert.equal(res.items[0].outcome, 'VERIFIED_SUCCESS', 'the create is read back');
});

test('both verified or not a success: a create the platform stored differently, with a pause that worked, is UNCERTAIN (exit 1), and `ok` is false', async () => {
    const r = await go([...flags(), ...REAL], product.fresh({ write: 'ignored-budget' }));
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.json().items[1].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.equal(r.json().pauseAfterCreate.ok, false);
    assert.equal(r.json().pauseAfterCreate.planState, 'off');
    assert.equal(r.json().pauseAfterCreate.status, 'PAUSED');
    assert.doesNotMatch(r.err, /\[PLAN_/);
});

test('what the pause\'s answer could not account for is in the result\'s anomalies (and on stderr), next to the create\'s', async () => {
    const r = await go([...flags(), ...REAL], product.fresh({ pause: 'stranger' }));
    assert.ok(r.json().anomalies.some((a) => /was not a target of this write/.test(a)), JSON.stringify(r.json().anomalies));
    assert.match(r.err, /note: the answer list names id <digits>, which was not a target of this write/);
});

test('the pause\'s own words are on its row, and a refused pause leaves NO restore entry (starting a plan is a start, not an undo)', async () => {
    const ok = await go([...flags(), ...REAL], product.fresh());
    assert.deepEqual(ok.json().restore, []);
    assert.equal(ok.json().items[1].restore ?? null, null);
    const refused = await go([...flags(), ...REAL], product.fresh({ pause: 'refuse' }));
    assert.deepEqual(refused.json().restore, []);
    assert.match(refused.json().items[1].detail, /40001/);
});

test('the stderr lines come in the order of the run: what the option does (before the create), the loud line (before the create\'s read-back), the exit word last', async () => {
    const r = await go([...flags(), ...REAL], product.fresh({ pause: 'refuse' }));
    const at = (needle) => r.err.indexOf(needle);
    assert.ok(at('--pause-after-create is on: this run sends TWO writes') >= 0);
    assert.ok(at('--pause-after-create is on') < at('[PLAN_IS_ON]'));
    assert.ok(at('[PLAN_IS_ON]') < at('[WRITE_PARTIAL]'));
    const beforeCreate = r.stderrAt.find(([what]) => what === CREATE)[1];
    assert.ok(beforeCreate.includes('--pause-after-create is on: this run sends TWO writes'), 'said before the create went out');
    assert.ok(!beforeCreate.includes('[PLAN_'), 'and nothing loud yet');
    const beforePause = r.stderrAt.find(([what]) => what === OP)[1];
    assert.ok(!beforePause.includes('[PLAN_'), 'nothing loud before the pause');
});

test('the result holds nothing of the session, and the account is masked in both requests', async () => {
    const r = await go([...flags(), ...REAL, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], product.fresh({ pause: 'refuse' }));
    assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|FAKE-TOKEN|FAKE-SESSION`));
});
