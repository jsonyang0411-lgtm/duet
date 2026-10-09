import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as productCmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import * as liveCmd from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import * as shopCmd from '../src/commands/qianchuan/plan-create-shop.mjs';
import * as switchCmd from '../src/commands/qianchuan/plan-switch.mjs';
import {
    PAUSE_KINDS, PAUSE_OPTION, PAUSE_OPTIONS, makePauseAfterCreate, pauseRequested,
} from '../src/commands/qianchuan/pause-after-create.mjs';
import { createdIds } from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import { SITES } from '../src/sites.mjs';
import { OUTCOME } from '../src/outcome.mjs';
import {
    OP, OP_PATH, clockOf, makeGoPause, product, shop,
} from './qianchuan-pause-helpers.mjs';
import { pageFactory } from './qianchuan-write-helpers.mjs';

// `--pause-after-create` on the other two create commands (the 推直播间 plan and the 全店托管 plan), the plan kinds the option is offered for and the one it is refused for, and the controller
// that all three share, looked at without a command around it. Every id, name and number here is made up.

const PAUSE_FLAG = `--${PAUSE_OPTION}`;
const REAL = ['--execute', PAUSE_FLAG];
const goLive = makeGoPause(liveCmd, 'plan-create-uni-live');
const goShop = makeGoPause(shopCmd, 'plan-create-shop', shop);
const goSwitch = makeGoPause(switchCmd, 'plan-switch');
const liveFlags = ['--aweme', product.AWEME, '--budget', '300.5', '--roi', '2.5', '--qcpx', 'off'];
const switchCommand = (id) => `qianchuan plan-switch --id ${id} --to off`;
const hooksNow = () => interruptRegistry().hooks.length;
const tags = (text) => [...text.matchAll(/\[(PLAN_IS_ON|PLAN_MAY_BE_ON)\]/g)].map((m) => m[1]);
const ops = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === OP_PATH);
const PLAN = product.PLAN_ID;

// ---- the kinds ---------------------------------------------------------------------------------------------------------------------------------------------------------------

test('PAUSE_KINDS: the plan kinds qianchuan plan-switch pauses — 推商品, 推直播间, 全店托管 — and what is known of each: really run for 推商品 only, the page\'s code and the offline tests for the other two', () => {
    assert.deepEqual(Object.keys(PAUSE_KINDS), ['product', 'live', 'shop']);
    assert.ok(Object.isFrozen(PAUSE_KINDS));
    assert.deepEqual(Object.values(PAUSE_KINDS).map((k) => k.marGoal), [1, 2, 1], 'a shop plan is a marGoal 1 row of the plan table');
    assert.match(PAUSE_KINDS.product.evidence, /was really run on 控成本 and 放量 推商品 plans/);
    for (const kind of ['live', 'shop']) assert.match(PAUSE_KINDS[kind].evidence, /has never been run on/, `${kind}: honest about what has not been run`);
    // the read after the pause is plan-switch's, and needs fields of the plan's detail that no real detail of these kinds has been seen to carry: said, with what follows when they are not there
    for (const kind of ['live', 'shop']) assert.match(PAUSE_KINDS[kind].evidence, /needs adOptType and marGoal in the plan's detail.*if it does not.*the run ends \[PLAN_MAY_BE_ON\] \(exit 1\) although the pause may have worked/, `${kind}: the read-back's need is said`);
    assert.doesNotMatch(PAUSE_KINDS.product.evidence, /needs adOptType/, 'a 推商品 plan\'s detail is known to carry them');
    assert.match(PAUSE_KINDS.live.lookup, /uni-live-campaigns/);
    assert.match(PAUSE_KINDS.shop.lookup, /uni-campaigns --view shop/);
    assert.match(PAUSE_KINDS.product.lookup, /uni-campaigns --view product/);
});

test('plan-switch really pauses what each of the three commands creates (the claim PAUSE_KINDS makes): the plan the create made is paused by plan-switch --to off and read back off', async () => {
    const cases = [
        ['product', () => makeGoPause(productCmd, 'plan-create-uni-product'), product.flags(), () => product.fresh()],
        ['live', () => goLive, liveFlags, () => product.fresh()],
        ['shop', () => goShop, shop.flags(), () => shop.fresh()],
    ];
    for (const [kind, goCreate, argv, fresh] of cases) {
        const state = fresh();
        const made = await goCreate()([...argv, '--execute'], state);
        assert.equal(made.code, 0, `${kind}: ${made.err}`);
        assert.equal(state.plans[PLAN].adDetailInfo.adOptType, 0, `${kind}: a new plan is on`);
        const paused = await goSwitch(['--id', PLAN, '--to', 'off', '--execute'], state);
        assert.equal(paused.code, 0, `${kind}: ${paused.err}`);
        assert.equal(paused.json().items[0].outcome, 'VERIFIED_SUCCESS', kind);
        assert.equal(state.plans[PLAN].adDetailInfo.adOptType, 1, `${kind}: read back off`);
    }
});

test('pauseRequested: off unless the flag is on; a plan kind plan-switch has no pause for is a usage error naming the kinds that have one; a value that is not true or false is refused', () => {
    assert.equal(pauseRequested({}, 'product'), false);
    assert.equal(pauseRequested({ [PAUSE_OPTION]: false }, 'product'), false);
    assert.equal(pauseRequested({ [PAUSE_OPTION]: undefined }, 'live'), false);
    for (const kind of Object.keys(PAUSE_KINDS)) assert.equal(pauseRequested({ [PAUSE_OPTION]: true }, kind), true, kind);
    for (const kind of ['brand', 'standard', 'constructor', '__proto__', 'toString', undefined, null, 7]) {
        assert.throws(() => pauseRequested({ [PAUSE_OPTION]: true }, kind), (err) => err.exitCode === 2 && /is not offered for this kind of plan/.test(err.message) && /product, live, shop/.test(err.message) && /Nothing was made or sent/.test(err.hint), String(kind));
    }
    // an unsupported kind is only refused when the option is on: a run without it is not asked
    assert.equal(pauseRequested({}, 'brand'), false);
    for (const bad of ['true', 1, 'yes', {}]) assert.throws(() => pauseRequested({ [PAUSE_OPTION]: bad }, 'product'), (err) => err.exitCode === 2 && /is a flag/.test(err.message), String(bad));
});

test('a plan kind that cannot be paused refuses the option BEFORE anything is made or sent: exit 2, no transport, nothing on stdout', async () => {
    const stub = {
        options: { ...PAUSE_OPTIONS, execute: { type: 'boolean' } },
        help: 'dy qianchuan plan-create-stub — a made-up create command for a kind plan-switch has no pause for',
        async run(opts) {
            pauseRequested(opts, 'brand-exposure');
            throw new Error('not reached: the option is refused before a transport exists');
        },
    };
    const factory = pageFactory(async () => { throw new Error('nothing may be asked'); });
    const out = [];
    const err = [];
    const code = await main(['qianchuan', 'plan-create-stub', '--execute', PAUSE_FLAG], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: factory.make, commands: { qianchuan: { 'plan-create-stub': stub } },
    });
    assert.equal(code, 2, err.join(''));
    assert.equal(factory.made, 0, 'no transport was made');
    assert.deepEqual(factory.sent, []);
    assert.equal(out.join(''), '');
    assert.match(err.join(''), /--pause-after-create is not offered for this kind of plan \(brand-exposure\)/);
});

test('every registered create command asks pauseRequested for ITS kind (and a usage error leaves nothing made): the three commands\' sources name product, live and shop', async () => {
    const fs = await import('node:fs');
    const dir = new URL('../src/commands/qianchuan/', import.meta.url);
    for (const [file, kind] of [['plan-create-uni-product.mjs', 'product'], ['plan-create-uni-live.mjs', 'live'], ['plan-create-shop.mjs', 'shop']]) {
        const code = fs.readFileSync(new URL(file, dir), 'utf8');
        assert.ok(code.includes(`pauseRequested(opts, '${kind}')`), `${file} asks for kind ${kind}`);
        assert.ok(code.includes(`kind: '${kind}'`), `${file} builds its controller for kind ${kind}`);
    }
});

// ---- the 推直播间 plan -------------------------------------------------------------------------------------------------------------------------------------------------

test('LIVE: a preview shows both requests; a run sends the create, then the pause, then both reads; both rows are verified; the pause is plan-switch\'s request', async () => {
    const preview = await goLive([...liveFlags, PAUSE_FLAG], product.fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().items.length, 2);
    assert.equal(preview.json().pauseAfterCreate.kind, 'live');
    assert.equal(preview.json().pauseAfterCreate.pause.request.path, OP_PATH);
    assert.deepEqual(ops(preview), []);
    const before = hooksNow();
    const r = await goLive([...liveFlags, ...REAL], product.fresh(), { now: clockOf() });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen.slice(-4), [product.CREATE, OP, product.DETAIL, product.DETAIL]);
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(r.json().platformWrites, 2);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.deepEqual(r.state.opBodies, [{ objects: [{ objectID: PLAN, type: 1 }], optType: 2 }]);
    assert.match(r.json().pauseAfterCreate.evidence, /has never been run on a live plan/);
    assert.deepEqual(r.json().wayBack, { pause: switchCommand(PLAN), delete: null, note: 'plan-delete supports product plans only; pause this live plan or manage it in the page' });
    assert.equal(hooksNow(), before);
});

test('LIVE: an answer without an id — no pause, THE PLAN MAY BE ON, and the advice is the live plan list (a live plan cannot be looked up by name)', async () => {
    const before = hooksNow();
    const r = await goLive([...liveFlags, ...REAL], product.fresh({ write: 'noid' }));
    assert.equal(hooksNow(), before, 'the window the plan being on keeps open is closed at the end of the run');
    assert.equal(r.code, 1);
    assert.equal(ops(r).length, 0);
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON']);
    const w = r.json().pauseAfterCreate.warnings[0];
    assert.match(w, /qianchuan uni-live-campaigns/);
    assert.match(w, /a live plan cannot be looked up by name here/);
    assert.ok(w.includes(switchCommand('<its id>')));
    assert.equal(r.json().pauseAfterCreate.foundByName, undefined, 'the live command has no lookup by name');
    assert.equal(r.json().items.length, 2);
});

test('LIVE: a refused pause — THE PLAN IS ON with the exact command, exit 1, the pause sent once', async () => {
    const before = hooksNow();
    const r = await goLive([...liveFlags, ...REAL], product.fresh({ pause: 'refuse' }));
    assert.equal(hooksNow(), before, 'the window the plan being on keeps open is closed at the end of the run');
    assert.equal(r.code, 1);
    assert.equal(ops(r).length, 1);
    assert.deepEqual(tags(r.err), ['PLAN_IS_ON']);
    assert.ok(r.json().pauseAfterCreate.warnings[0].includes(switchCommand(PLAN)));
    assert.equal(r.json().overall, 'PARTIAL');
});

// ---- the 全店托管 plan ------------------------------------------------------------------------------------------------------------------------------------------------

test('SHOP: a preview shows both requests; a run sends the create, then the pause, then the reads (the pause\'s, the create\'s plan read, the shop\'s config); both rows are verified', async () => {
    const preview = await goShop([...shop.flags(), PAUSE_FLAG], shop.fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().items.length, 2);
    assert.equal(preview.json().pauseAfterCreate.kind, 'shop');
    assert.deepEqual(ops(preview), []);
    const before = hooksNow();
    const r = await goShop([...shop.flags(), ...REAL], shop.fresh(), { now: clockOf() });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen.slice(-5), [shop.CREATE, OP, shop.DETAIL, shop.DETAIL, `GET ${shop.P.config}`]);
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(r.json().platformWrites, 2);
    assert.match(r.json().pauseAfterCreate.evidence, /has never been run on one/);
    assert.ok(r.json().pauseAfterCreate.platformEffects.some((e) => /全店托管/.test(e)), 'the page\'s warning for pausing a shop plan is in the result');
    assert.deepEqual(r.json().wayBack.pause, switchCommand(PLAN));
    assert.equal(hooksNow(), before);
});

test('SHOP: an answer without an id — no pause, THE PLAN MAY BE ON, the shop plan list is where to look, and the shop\'s config (not the plan list) found the plan', async () => {
    const before = hooksNow();
    const r = await goShop([...shop.flags(), ...REAL], shop.fresh({ write: 'noid' }));
    assert.equal(hooksNow(), before, 'the window the plan being on keeps open is closed at the end of the run');
    assert.equal(r.code, 1);
    assert.equal(ops(r).length, 0);
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON', 'PLAN_MAY_BE_ON'], 'the answer named no plan; the shop\'s config then found it');
    assert.match(r.json().pauseAfterCreate.warnings[0], /qianchuan uni-campaigns --view shop/);
    assert.equal(r.json().reads.lookup.by, 'config');
    assert.equal(r.json().pauseAfterCreate.foundByName.planId, PLAN);
    assert.equal(r.state.plans[PLAN].adDetailInfo.adOptType, 0, 'found, reported — and not paused by this run');
});

test('SHOP: a refused pause and a wall at the pause — THE PLAN IS ON / MAY BE ON, exit 1 / 76', async () => {
    const before = hooksNow();
    const refused = await goShop([...shop.flags(), ...REAL], shop.fresh({ pause: 'refuse' }));
    assert.equal(hooksNow(), before, 'the window the plan being on keeps open is closed at the end of the run');
    assert.equal(refused.code, 1);
    assert.deepEqual(tags(refused.err), ['PLAN_IS_ON']);
    assert.equal(ops(refused).length, 1);
    const wall = await goShop([...shop.flags(), ...REAL], shop.fresh({ pause: 'wall' }));
    assert.equal(wall.code, 76);
    assert.deepEqual(tags(wall.err), ['PLAN_MAY_BE_ON']);
    assert.equal(wall.seen.at(-1), OP, 'no read after a wall');
});

test('a shop that the page would not offer the form to, and a live account without the 抖音号: blocked as ever — nothing is sent, no pause row', async () => {
    const shopBlocked = await goShop([...shop.flags(), ...REAL], shop.fresh({ accountType: 2 }));
    assert.equal(shopBlocked.code, 1);
    assert.equal(shopBlocked.json().items.length, 1);
    assert.equal(shopBlocked.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.equal(ops(shopBlocked).length, 0);
    assert.doesNotMatch(shopBlocked.err, /--pause-after-create is on/, 'nothing is sent, so nothing is announced');
    const liveBlocked = await goLive([...liveFlags, ...REAL], product.fresh({ awemesLive: [] }));
    assert.equal(liveBlocked.code, 1);
    assert.equal(liveBlocked.json().items.length, 1);
    assert.equal(liveBlocked.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.equal(ops(liveBlocked).length, 0);
    assert.doesNotMatch(liveBlocked.err, /--pause-after-create is on/);
});

// ---- the controller on its own -----------------------------------------------------------------------------------------------------------------------------------------

const refusedSend = () => Promise.reject(Object.assign(new Error('refused'), { kind: 'refused', sent: true }));
const failedRun = (over = {}) => ({
    executed: true, platformWrites: 1, anomalies: [], restore: [], stop: null,
    items: [{ targetKind: 'adId', targetId: 'new-1', outcome: OUTCOME.FAILED, detail: 'the platform refused', currentValue: '(not created yet)', desiredValue: 'n', unlocated: false, blocked: false }],
    summary: { overall: 'FAILED', counts: {}, wroteToPlatform: true }, ...over,
});
const controller = (over = {}) => {
    const notes = [];
    const c = makePauseAfterCreate({
        t: { requests: 5 }, site: SITES.qianchuan, account: { aavid: '1', gfversion: 'g' }, ctx: { note: (m) => notes.push(m) }, execute: true, kind: 'product', created: { adId: null, orderId: null },
        idsOf: createdIds, planKey: 'new-1', name: 'n', ...over,
    });
    return { c, notes };
};

test('the controller needs a plan kind it knows', () => {
    assert.throws(() => makePauseAfterCreate({ t: {}, site: SITES.qianchuan, account: {}, ctx: {}, execute: true, kind: 'brand', created: {}, idsOf: createdIds, planKey: 'k', name: 'n' }), TypeError);
});

test('guardSend hands back the very answer sendWrite gave and throws the very error, whatever it does in between', async () => {
    const before = hooksNow();
    const { c } = controller();
    const answer = { data: { adId: PLAN }, envelope: {}, status: 200 };
    assert.equal(await c.guardSend(async () => answer)(), answer, 'the same object');
    assert.equal(hooksNow(), before + 1, 'the window is open while the plan may be on');
    c.close();
    assert.equal(hooksNow(), before, 'and close() takes it away');
    const boom = Object.assign(new Error('x'), { kind: 'unknown', sent: true });
    await assert.rejects(c.guardSend(async () => { throw boom; })(), (err) => err === boom, 'the same error');
    c.close();
    assert.equal(hooksNow(), before);
});

test('the read-back of the create must have asked the platform: rows handed back by a read that made no request are not used, and the run says so', async () => {
    const { c } = controller();
    await assert.rejects(c.guardSend(refusedSend)(), (err) => err.kind === 'refused');
    // the create's read-back returns a row and asks nobody (the transport's count did not move)
    const rows = await c.verifyAfterPause(async () => new Map([['new-1', { name: 'n' }]]))([]);
    assert.equal(rows.size, 0, 'the row was not read from the platform: not used');
    const { run } = await c.finish(failedRun());
    assert.ok(run.anomalies.some((a) => /handed rows back without asking the platform anything/.test(a)), JSON.stringify(run.anomalies));
    // a read that did ask (the count moved) is used
    const t = { requests: 5 };
    const { c: c2 } = controller({ t });
    await assert.rejects(c2.guardSend(refusedSend)(), (err) => err.kind === 'refused');
    const used = await c2.verifyAfterPause(async () => { t.requests += 1; return new Map([['new-1', { name: 'n' }]]); })([]);
    assert.equal(used.size, 1);
    c.close();
    c2.close();
});

test('a defect in the report itself does not lose the result: the create\'s run comes back with one more row that is not a success, a loud line, and a status that says the report failed', async () => {
    const created = { get adId() { throw new Error('a defect in the report'); }, orderId: null };
    const { c, notes } = controller({ created });
    await assert.rejects(c.guardSend(refusedSend)(), (err) => err.kind === 'refused');
    const indeterminate = failedRun({ items: [{ ...failedRun().items[0], outcome: OUTCOME.INDETERMINATE }], summary: { overall: 'UNCERTAIN', counts: {}, wroteToPlatform: true } });
    const { run, extra } = await c.finish(indeterminate);
    assert.equal(run.items.length, 2);
    assert.equal(run.items[1].outcome, OUTCOME.INDETERMINATE);
    assert.notEqual(run.summary.overall, 'VERIFIED');
    assert.equal(run.platformWrites, 1);
    assert.equal(extra.pauseAfterCreate.status, 'REPORT_FAILED');
    assert.equal(extra.pauseAfterCreate.ok, false);
    assert.deepEqual(tags(notes.join('\n')), ['PLAN_MAY_BE_ON']);
    assert.match(notes.join('\n'), /the report of --pause-after-create failed \(a defect in the report\)/);
    c.close();
});

test('the safety net: a create whose answer named a plan but whose run never reached the pause step is reported — THE PLAN IS ON with the exact command, a pause row that was not sent — and never passes as a success', async () => {
    const { c, notes } = controller({ created: { adId: PLAN, orderId: null } });
    await c.guardSend(async () => ({ data: { adId: PLAN } }))();
    const accepted = failedRun({ items: [{ ...failedRun().items[0], outcome: OUTCOME.ACCEPTED_UNVERIFIED }], summary: { overall: 'UNCERTAIN', counts: {}, wroteToPlatform: true } });
    const { run, extra } = await c.finish(accepted);
    assert.equal(run.items.length, 2);
    assert.equal(run.items[1].outcome, OUTCOME.FAILED);
    assert.equal(run.items[1].notSent, true);
    assert.equal(run.items[1].targetId, PLAN);
    assert.match(run.items[1].detail, /the pause step was not reached/);
    assert.notEqual(run.summary.overall, 'VERIFIED');
    assert.equal(run.platformWrites, 1);
    assert.deepEqual([extra.pauseAfterCreate.status, extra.pauseAfterCreate.planState, extra.pauseAfterCreate.reason, extra.pauseAfterCreate.ok], ['PAUSE_NOT_SENT', 'on', 'not-reached', false]);
    assert.deepEqual(extra.pauseAfterCreate.ifOn, { read: `qianchuan campaign-detail --id ${PLAN}`, pause: switchCommand(PLAN) });
    assert.deepEqual(tags(notes.join('\n')), ['PLAN_IS_ON']);
    assert.ok(notes.join('\n').includes(switchCommand(PLAN)));
    c.close();
});

test('what is said on stderr cannot cost a result: a note that throws (the terminal is gone) does not stop the report, the loud line is still in the result', async () => {
    const warned = [];
    const { c } = controller({ ctx: { note: (m) => { warned.push(m); throw new Error('EPIPE'); } } });
    assert.doesNotThrow(() => c.announce());
    await assert.rejects(c.guardSend(refusedSend)(), (err) => err.kind === 'refused');
    const indeterminate = failedRun({ items: [{ ...failedRun().items[0], outcome: OUTCOME.INDETERMINATE }], summary: { overall: 'UNCERTAIN', counts: {}, wroteToPlatform: true } });
    const { run, extra } = await c.finish(indeterminate);
    assert.equal(run.items.length, 2, 'the report was made');
    assert.equal(extra.pauseAfterCreate.status, 'PAUSE_NOT_SENT');
    assert.equal(extra.pauseAfterCreate.warnings.length, 1, 'and the loud line is in the result although stderr threw');
    assert.ok(warned.length >= 2, 'stderr was tried');
    c.close();
});

test('announce: a real run says it sends TWO writes and that the plan is ON between them; a preview says a run with --execute would', () => {
    const real = controller();
    real.c.announce();
    assert.match(real.notes[0], /^note: --pause-after-create is on: this run sends TWO writes/);
    assert.match(real.notes[0], /delivery in that time is not excluded/);
    const preview = controller({ execute: undefined });
    preview.c.announce();
    assert.match(preview.notes[0], /^note: --pause-after-create is on: a run with --execute would send TWO writes/);
    assert.doesNotMatch(preview.notes[0], /delivery in that time/);
});

test('a defect in the pause step does not cost the create its read-back and is not silent: the step says so loudly, the create\'s rows come back', async () => {
    let reads = 0;
    // the answer\'s adId can be read twice by guardSend and is a defect the third time (the pause step)
    const idsOf = () => ({ get adId() { reads += 1; if (reads === 3) throw new Error('a defect in the step'); return PLAN; }, orderId: null, named: true, imprecise: false });
    const { c, notes } = controller({ idsOf });
    await c.guardSend(async () => ({ data: {} }))();
    const rows = await c.verifyAfterPause(async () => new Map([['new-1', { name: 'n' }]]))([]);
    assert.ok(rows instanceof Map, 'the create is read back all the same');
    assert.deepEqual(tags(notes.join('\n')), ['PLAN_MAY_BE_ON']);
    assert.match(notes.join('\n'), /the pause step failed unexpectedly \(a defect in the step\)/);
    assert.ok(notes.join('\n').includes(switchCommand(PLAN)), 'and the command that pauses the plan');
    c.close();
});

test('a pause step that ends in an error without a result (the write base refused the call): the pause row is INDETERMINATE — the request may have left — and THE PLAN MAY BE ON is said', async () => {
    const { c, notes } = controller({ execute: 'not-a-flag' });
    await c.guardSend(async () => ({ data: { adId: PLAN } }))();
    const rows = await c.verifyAfterPause(async () => new Map())([]);
    assert.equal(rows.size, 0);
    assert.deepEqual(tags(notes.join('\n')), ['PLAN_MAY_BE_ON']);
    assert.match(notes.join('\n'), /the pause step ended with an error before it had a result \(.*execute must be true, false or undefined/);
    const accepted = failedRun({ items: [{ ...failedRun().items[0], outcome: OUTCOME.ACCEPTED_UNVERIFIED }], summary: { overall: 'UNCERTAIN', counts: {}, wroteToPlatform: true } });
    const { run, extra } = await c.finish(accepted);
    assert.equal(run.items[1].outcome, OUTCOME.INDETERMINATE);
    assert.equal(run.items[1].targetId, PLAN);
    assert.match(run.items[1].detail, /the request may or may not have left/);
    assert.deepEqual([extra.pauseAfterCreate.status, extra.pauseAfterCreate.reason, extra.pauseAfterCreate.planState], ['PAUSE_NOT_SENT', 'error', 'unknown']);
    assert.equal(tags(notes.join('\n')).length, 1, 'said once');
    c.close();
});

test('a transport that keeps no request count cannot be held to the rule that the create\'s read-back asked the platform: its rows are used', async () => {
    const { c } = controller({ t: {} });
    await assert.rejects(c.guardSend(refusedSend)(), (err) => err.kind === 'refused');
    const rows = await c.verifyAfterPause(async () => new Map([['new-1', { name: 'n' }]]))([]);
    assert.equal(rows.size, 1);
    c.close();
});

test('the pause\'s answer that nobody can read is in the result as responseUnreadable, next to the rows', async () => {
    const r = await goShop([...shop.flags(), ...REAL], shop.fresh({ pause: 'bignum' }));
    assert.equal(r.json().items[1].outcome, 'INDETERMINATE');
    assert.equal(typeof r.json().responseUnreadable, 'string');
    assert.match(r.json().responseUnreadable, /too large to be read exactly/);
});
