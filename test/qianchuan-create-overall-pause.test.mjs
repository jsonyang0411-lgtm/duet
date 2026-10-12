import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import * as switchCmd from '../src/commands/qianchuan/plan-switch.mjs';
import { EXTRA_PAUSE_KINDS, PAUSE_OPTION, interruptLine } from '../src/commands/qianchuan/pause-after-create.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { makeHold } from './qianchuan-pause-helpers.mjs';
import {
    AAVID, CREATE, DETAIL, EXISTING_OVERALL, GFVERSION, LIST, OP, OP_PATH, ORDER_ID, P, PLAN_ID, READ_BACK, SHOP, SUMMARY, closedAll, createsOf, fresh, flags, item, makeGo, overallDetail, pausesOf, writesOf,
} from './qianchuan-create-overall-helpers.mjs';

// `--pause-after-create` on `qianchuan plan-create-overall-product`: a 乘方 plan is ON the moment the platform makes it (the form has no paused option), so the command sends the pause of the plan its
// answer names — at once, once, BEFORE any read-back — and reads the plan back afterwards. The machinery is pause-after-create.mjs's (its matrix runs on the 全域 create: qianchuan-pause-after-create*.test.mjs);
// what is tested here is what is the 乘方 plan's: the kind (EXTRA_PAUSE_KINDS.overall: where the plan is looked for, what has been run), the request (plan-switch's for ONE plan), the order against the
// 乘方 read-back, and the matrix against the 乘方 fake. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const goSwitch = makeGo(switchCmd, 'plan-switch');
const PLAN_NAME = '测试商品乘方A';
const PAUSE_FLAG = `--${PAUSE_OPTION}`;
const REAL = ['--execute', PAUSE_FLAG];
const LOOKUP = EXTRA_PAUSE_KINDS.overall.lookup;
const hooksNow = () => interruptRegistry().hooks.length;
const tags = (text) => [...text.matchAll(/\[(PLAN_IS_ON|PLAN_MAY_BE_ON|PAUSE_NOT_CLEAN|PAUSED_OTHER_PLAN)\]/g)].map((m) => m[1]);
const switchCommand = (id) => `qianchuan plan-switch --id ${id} --to off`;

test('a preview with the option shows BOTH requests (the create, then the pause for the id the create will return), says the option is on, and sends nothing', async () => {
    const r = await go([...flags(), PAUSE_FLAG], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(writesOf(r), []);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((i) => [i.targetKind, i.targetId, i.outcome, i.desiredValue]), [['adId', 'new-1', 'PREVIEW', PLAN_NAME], ['adId', 'new-1:pause', 'PREVIEW', 'off']]);
    const pac = res.pauseAfterCreate;
    assert.deepEqual([pac.enabled, pac.status, pac.kind, pac.label], [true, 'PREVIEW', 'overall', '商品乘方 · 商品自选']);
    assert.deepEqual(pac.pause.request, {
        method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { objects: [{ objectID: '<the adId the create answers with>', type: 1 }], optType: 2 },
    });
    assert.match(pac.evidence, /it was sent for a 乘方 plan TWICE, each time as the pause after a real run of plan-create-overall-product/);
    assert.match(pac.evidence, /the command plan-switch itself ran for real on a 乘方 plan on 2026-10-11/);
    assert.doesNotMatch(pac.evidence, /has never been run on a 乘方 plan|neither has plan-create-overall-product/);
    assert.match(res.note, /add --execute to write TWO requests: the create \(request\), then/);
    assert.match(r.err, /--pause-after-create is on: a run with --execute would send TWO writes/);
    assert.equal(res.request.path, P.create);
    closedAll(r);
});

test('the flag takes no value; --pause-after-create=false is the option off (a preview of a run without it)', async () => {
    const off = await go([...flags(), `${PAUSE_FLAG}=false`], fresh());
    assert.equal(off.code, 0, off.err);
    assert.equal(off.json().items.length, 1);
    assert.equal(Object.hasOwn(off.json(), 'pauseAfterCreate'), false);
    const bad = await go([...flags(), `${PAUSE_FLAG}=maybe`], fresh());
    assert.equal(bad.code, 2);
    assert.equal(bad.factory.made, 0);
});

test('a blocked create with the option: the preview and the run say there is nothing to pause, and nothing is sent', async () => {
    const taken = () => fresh({ takenNames: new Set([PLAN_NAME]) });
    const preview = await go([...flags(), PAUSE_FLAG], taken());
    assert.equal(preview.json().items.length, 1);
    assert.equal(preview.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.doesNotMatch(preview.err, /--pause-after-create is on/);
    const run = await go([...flags(), ...REAL], taken());
    assert.equal(run.code, 1);
    assert.equal(run.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.deepEqual(writesOf(run), []);
    assert.doesNotMatch(run.err, /\[PLAN_/);
});

test('a run: the create is sent once, then AT ONCE the pause of the plan its answer names, then both reads — nothing is read between the two writes, and the plan is read as off', async () => {
    const before = hooksNow();
    const r = await go([...flags(), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    const tail = r.seen.slice(r.seen.indexOf(CREATE));
    assert.deepEqual(tail, [CREATE, OP, DETAIL, ...READ_BACK], 'the pause follows the create directly; the pause\'s read, then the create\'s read-back');
    assert.equal(createsOf(r).length, 1);
    assert.equal(pausesOf(r).length, 1);
    assert.deepEqual(r.state.opBodies, [{ objects: [{ objectID: PLAN_ID, type: 1 }], optType: 2 }]);
    assert.equal(r.state.plans[PLAN_ID].adDetailInfo.adOptType, 1);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 2);
    assert.deepEqual(res.items.map((i) => [i.targetKind, i.targetId, i.outcome]), [['adId', 'new-1', 'VERIFIED_SUCCESS'], ['adId', PLAN_ID, 'VERIFIED_SUCCESS']]);
    assert.equal(res.items[1].observedValue, 'off');
    assert.deepEqual(res.created, { adId: PLAN_ID, orderId: ORDER_ID });
    const pac = res.pauseAfterCreate;
    assert.deepEqual([pac.status, pac.planState, pac.ok, pac.planId, pac.createAnswerNamedPlanId], ['PAUSED', 'off', true, PLAN_ID, true]);
    assert.deepEqual(pac.pause.readBack, { switch: 'off', adOptType: 1, reads: 1 });
    assert.deepEqual(pac.pause.request, { method: 'POST', path: OP_PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { objects: [{ objectID: PLAN_ID, type: 1 }], optType: 2 } });
    assert.deepEqual(pac.warnings, []);
    assert.doesNotMatch(r.err, /\[PLAN_/);
    // the create's read-back sees the plan paused, and the pause is no deviation from what the create asked
    assert.equal(res.readBack.switch, 'off');
    assert.deepEqual(res.readBack.advice, []);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.wayBack, { pause: switchCommand(PLAN_ID), delete: `qianchuan plan-delete --id ${PLAN_ID} --from ${JSON.stringify(PLAN_NAME)} (a delete: it cannot be undone)` });
    closedAll(r);
    assert.equal(hooksNow(), before, 'no interrupt hook of this run is left registered');
});

test('the pause request is EXACTLY plan-switch\'s for the same plan: the same path, query, JSON text and headers (names, in order)', async () => {
    const run = await go([...flags(), ...REAL], fresh());
    assert.equal(run.code, 0, run.err);
    const [mine] = pausesOf(run);
    const state = fresh();
    state.plans[PLAN_ID] = structuredClone(run.state.plans[PLAN_ID]);
    Object.assign(state.plans[PLAN_ID].adDetailInfo, { adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中' });
    const sw = await goSwitch(['--id', PLAN_ID, '--to', 'off', '--execute'], state);
    assert.equal(sw.code, 0, sw.err);
    const [theirs] = pausesOf(sw);
    assert.equal(mine.method, theirs.method);
    assert.equal(mine.path, theirs.path);
    assert.deepEqual(mine.query, theirs.query);
    assert.equal(mine.body, theirs.body, 'the very JSON text');
    assert.deepEqual(mine.headers.map(([k]) => k), theirs.headers.map(([k]) => k));
    assert.deepEqual(JSON.parse(mine.body), { objects: [{ objectID: PLAN_ID, type: 1 }], optType: 2 });
    assert.equal(mine.query.aavid, AAVID);
});

test('the create is not changed by the option: its request is byte for byte the one a run without the option sends', async () => {
    const plain = await go([...flags(), '--execute'], fresh());
    const paused = await go([...flags(), ...REAL], fresh());
    const [a] = createsOf(plain);
    const [b] = createsOf(paused);
    assert.equal(a.body, b.body);
    assert.deepEqual(a.query, b.query);
    assert.deepEqual(a.headers.map(([k]) => k), b.headers.map(([k]) => k));
});

test('with the identity check, BOTH writes carry the account that was checked, and another login sends nothing at all', async () => {
    const ok = await go([...flags(), ...REAL, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().transport.identity.verdict, 'MATCH');
    for (const w of [...createsOf(ok), ...pausesOf(ok)]) assert.equal(w.query.aavid, AAVID, w.path);
    assert.equal(ok.factory.ledger.filter((l) => l.purpose === 'write').length, 2);
    const other = await go([...flags(), ...REAL, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh({ shop: '9100000000000002' }));
    assert.equal(other.code, 79);
    assert.deepEqual(writesOf(other), []);
});

test('the platform REFUSES the create, or it never left: no plan was made — no pause row, no pause request, nothing loud', async () => {
    const refused = await go([...flags(), ...REAL], fresh({ write: 'refuse' }));
    assert.equal(refused.code, 1);
    assert.equal(refused.json().items.length, 1);
    assert.equal(pausesOf(refused).length, 0);
    assert.equal(refused.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.match(refused.json().pauseAfterCreate.reason, /the platform refused the create/);
    assert.doesNotMatch(refused.err, /\[PLAN_/);
    const unsent = await go([...flags(), ...REAL], fresh({ write: 'notsent' }));
    assert.equal(unsent.json().platformWrites, 0);
    assert.equal(unsent.json().pauseAfterCreate.status, 'NOT_NEEDED');
    assert.equal(pausesOf(unsent).length, 0);
});

// ---- the create's answer names no plan id: the pause cannot be sent ----------------------------------------------------------------------------------------------------------

const noId = [
    ['an answer with neither an adId nor an orderId', 'noid', /the answer names neither an adId nor an orderId/, true],
    ['an answer with only an orderId', 'orderonly', /the answer names an orderId but no adId/, true],
    ['an adId that is a number above 2^53', 'bignum', /too large to be read exactly/, true],
    ['an answer that is lost', 'lost', /the create gave no answer/, true],
    ['an answer that is lost and a plan that was never made', 'lost-nothing', /the create gave no answer/, false],
    ['an empty 200', 'empty', /the create gave no answer/, true],
];
for (const [label, write, why, made] of noId) {
    test(`NO ID — ${label}: the pause is NOT sent, THE PLAN MAY BE ON is said with the 乘方 lookup and the plan-switch command, exit 1, nothing is retried`, async () => {
        const before = hooksNow();
        const r = await go([...flags(), ...REAL], fresh({ write }));
        assert.equal(r.code, 1, r.err);
        assert.equal(pausesOf(r).length, 0, 'no pause is sent for a plan the answer did not name');
        assert.equal(createsOf(r).length, 1);
        const res = r.json();
        assert.equal(res.platformWrites, 1);
        assert.equal(res.items[1].outcome, 'FAILED');
        assert.equal(res.items[1].notSent, true);
        assert.notEqual(res.overall, 'VERIFIED');
        const pac = res.pauseAfterCreate;
        assert.equal(pac.status, 'PAUSE_NOT_SENT');
        assert.match(pac.pause.reason, why);
        assert.equal(pac.warnings.length, made ? 2 : 1);
        assert.deepEqual(tags(r.err), made ? ['PLAN_MAY_BE_ON', 'PLAN_MAY_BE_ON'] : ['PLAN_MAY_BE_ON']);
        // said BEFORE the create's own read-back (the lookup by name in the 乘方 table) goes out
        const lookupAt = r.stderrAt.slice(r.stderrAt.findIndex(([what]) => what === CREATE)).find(([what]) => what === SUMMARY);
        assert.ok(lookupAt[1].includes(pac.warnings[0]), 'the loud line was on stderr already when the lookup went out');
        assert.match(pac.warnings[0], /THE PLAN MAY BE ON/);
        assert.ok(pac.warnings[0].includes(`"${PLAN_NAME}"`), 'the name to look for');
        assert.ok(pac.warnings[0].includes('qianchuan uni-campaigns --scene overall --view product'), 'where a 乘方 plan is looked for');
        assert.ok(pac.warnings[0].includes(switchCommand('<its id>')));
        assert.match(pac.warnings[0], /do NOT create again before looking/);
        if (made) {
            assert.match(pac.warnings[1], new RegExp(`the lookup by name found plan ${PLAN_ID}, which carries the name this run sent; it was NOT paused`));
            assert.deepEqual(pac.ifOn, { read: `qianchuan campaign-detail --id ${PLAN_ID}`, pause: switchCommand(PLAN_ID) });
            assert.equal(r.state.plans[PLAN_ID].adDetailInfo.adOptType, 0, 'the plan is still on: this run did not pause it');
        }
        assert.equal(hooksNow(), before);
    });
}

// ---- the create's answer names a plan that is not the one made --------------------------------------------------------------------------------------------------------------------

/** A platform that makes the plan and answers with the id of an EXISTING 乘方 plan (the shape of a create's answer was never seen: the pause is sent before anything can tell the two apart). */
const stranger = () => {
    const state = fresh({ write: 'stranger' });
    state.strangerId = EXISTING_OVERALL;
    state.plans[EXISTING_OVERALL] = overallDetail(EXISTING_OVERALL, { over: { name: '原有乘方计划甲' } });
    return state;
};

test('A PAUSE THAT WENT TO ANOTHER PLAN: the answer names an existing 乘方 plan, the pause hits it, the read after the pause shows its name is not the one this run sent — PAUSED_OTHER_PLAN, said loudly with the way to turn it on again and to find the plan that was made', async () => {
    const before = hooksNow();
    const r = await go([...flags(), ...REAL], stranger());
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(r.state.opBodies, [{ objects: [{ objectID: EXISTING_OVERALL, type: 1 }], optType: 2 }], 'the pause is sent for the id the answer named — nothing can tell before the read');
    assert.equal(pausesOf(r).length, 1);
    assert.equal(createsOf(r).length, 1);
    const res = r.json();
    assert.equal(item(r, 1).outcome, 'VERIFIED_SUCCESS', 'the pause itself worked — on the wrong plan');
    assert.notEqual(item(r, 0).outcome, 'VERIFIED_SUCCESS');
    const pac = res.pauseAfterCreate;
    assert.deepEqual([pac.status, pac.planState, pac.ok, pac.planId], ['PAUSED_OTHER_PLAN', 'unknown', false, EXISTING_OVERALL]);
    assert.deepEqual(tags(r.err).filter((tag) => tag === 'PAUSED_OTHER_PLAN'), ['PAUSED_OTHER_PLAN']);
    assert.equal(pac.warnings.length, 1);
    const [line] = pac.warnings;
    assert.ok(r.err.includes(line), 'the same words on stderr and in the result');
    assert.match(line, new RegExp(`^\\[PAUSED_OTHER_PLAN\\] --pause-after-create: the create's answer named plan ${EXISTING_OVERALL}, the pause went to it`));
    assert.match(line, /is called "原有乘方计划甲" — not "测试商品乘方A", the name this run sent/);
    assert.match(line, /it is an EXISTING plan, not the one this run made/);
    assert.ok(line.includes(`qianchuan plan-switch --id ${EXISTING_OVERALL} --to on`), 'the way to turn the paused plan on again');
    assert.match(line, /THE NEW PLAN MAY BE ON/);
    assert.ok(line.includes('qianchuan uni-campaigns --scene overall --view product'), 'where the plan that was made is looked for');
    assert.ok(line.includes('"测试商品乘方A"'));
    assert.match(line, /do NOT create again before looking/);
    assert.deepEqual(pac.pausedOtherPlan, { planId: EXISTING_OVERALL, name: '原有乘方计划甲', restore: `qianchuan plan-switch --id ${EXISTING_OVERALL} --to on` });
    assert.equal(Object.hasOwn(pac, 'ifOn'), false, 'the pause commands of the OTHER plan are not offered as the way back of this run');
    // said before the create\'s own read-back goes out (the read of the plan\'s detail after the pause)
    const reads = r.stderrAt.filter(([what]) => what === DETAIL);
    assert.ok(reads.at(-1)[1].includes('[PAUSED_OTHER_PLAN]'));
    // the way back of the result does not point at the wrong plan
    assert.equal(res.wayBack, null, 'the id the answer named is not the plan this run made');
    assert.match(res.readBack.advice.join(' '), new RegExp(`the plan the answer named \\(${EXISTING_OVERALL}\\) is called "原有乘方计划甲", not "测试商品乘方A"`));
    // the switch of the other plan changed after the send: the comparison of the listings sees it too
    assert.deepEqual(res.readBack.otherPlans.changed.map((c) => [c.id, c.fields]), [[EXISTING_OVERALL, ['switch']]]);
    assert.equal(hooksNow(), before, 'no interrupt hook is left registered');
    closedAll(r);
});

test('A PAUSE THAT WENT TO THE PLAN THAT WAS MADE says nothing of the kind: the name read after the pause is the name this run sent', async () => {
    const r = await go([...flags(), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.err, /PAUSED_OTHER_PLAN/);
    assert.equal(Object.hasOwn(r.json().pauseAfterCreate, 'pausedOtherPlan'), false);
    assert.equal(r.json().pauseAfterCreate.status, 'PAUSED');
});

test('the name of the paused plan is compared only when the detail carries one: no name read, nothing said (the create\'s own read-back then speaks)', async () => {
    const r = await go([...flags(), ...REAL], fresh({ tamper: (detail) => { delete detail.adDetailInfo.name; } }));
    assert.doesNotMatch(r.err, /PAUSED_OTHER_PLAN/);
});

// ---- the pause fails ------------------------------------------------------------------------------------------------------------------------------------------------------------

const pauseModes = [
    { mode: 'ok', tag: null, plan: 'off', row: 'VERIFIED_SUCCESS', top: 'PAUSED', overall: 'VERIFIED', code: 0 },
    { mode: 'refuse', tag: 'PLAN_IS_ON', plan: 'on', row: 'FAILED', top: 'PAUSE_NOT_CONFIRMED', overall: 'PARTIAL', code: 1, words: /REFUSED the pause, \d+ ms after the create's answer \(status_code 40001 — 操作失败\)/ },
    { mode: 'flag', tag: 'PLAN_IS_ON', plan: 'on', row: 'FAILED', top: 'PAUSE_NOT_CONFIRMED', overall: 'PARTIAL', code: 1, words: /REFUSED the pause/ },
    { mode: 'ignored', tag: 'PLAN_IS_ON', plan: 'on', row: 'ACCEPTED_UNVERIFIED', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 1, words: /still show the switch ON/, reads: 5, waits: [2500, 4000, 6000] },
    { mode: 'notsent', tag: 'PLAN_IS_ON', plan: 'on', row: 'FAILED', top: 'PAUSE_NOT_CONFIRMED', overall: 'PARTIAL', code: 1, words: /the pause request was NOT sent/, notSent: true, reads: 1 },
    { mode: 'lost', tag: 'PAUSE_NOT_CLEAN', plan: 'off', row: 'OBSERVED_DESIRED_STATE', top: 'PAUSED_OBSERVED', overall: 'UNCERTAIN', code: 1, words: /this write is NOT verified/ },
    { mode: 'wall', tag: 'PLAN_MAY_BE_ON', plan: 'unknown', row: 'INDETERMINATE', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 76, words: /verification \/ rate-limit wall/ },
    { mode: 'login', tag: 'PLAN_MAY_BE_ON', plan: 'unknown', row: 'INDETERMINATE', top: 'PAUSE_NOT_CONFIRMED', overall: 'UNCERTAIN', code: 77, words: /lost login/ },
];
for (const m of pauseModes) {
    test(`THE PAUSE — ${m.mode}: the create's row is VERIFIED, the pause row is ${m.row}, the plan is ${m.plan}, exit ${m.code}${m.tag ? `, [${m.tag}] on stderr and in the result` : ''}; the pause is sent once`, async () => {
        const before = hooksNow();
        const r = await go([...flags(), ...REAL], fresh({ pause: m.mode }));
        assert.equal(r.code, m.code, r.err);
        assert.equal(createsOf(r).length, 1);
        assert.equal(pausesOf(r).length, 1, 'the pause is sent exactly once: nothing is retried');
        const res = r.json();
        assert.equal(res.overall, m.overall);
        assert.equal(res.items[1].targetId, PLAN_ID);
        assert.equal(res.items[1].outcome, m.row);
        const pac = res.pauseAfterCreate;
        assert.deepEqual([pac.status, pac.planState, pac.ok, pac.planId], [m.top, m.plan, m.mode === 'ok', PLAN_ID]);
        if (m.tag === null) {
            assert.deepEqual(tags(r.err), []);
            assert.deepEqual(pac.warnings, []);
        } else {
            assert.deepEqual(tags(r.err), [m.tag], r.err);
            assert.equal(pac.warnings.length, 1);
            assert.ok(r.err.includes(pac.warnings[0]), 'the same words on stderr and in the result');
            assert.ok(pac.warnings[0].includes(switchCommand(PLAN_ID)));
            assert.match(pac.warnings[0], /Nothing was retried/);
            if (m.words) assert.match(pac.warnings[0], m.words);
        }
        if (m.code !== 76 && m.code !== 77) {
            const reads = r.stderrAt.filter(([what]) => what === DETAIL);
            assert.equal(reads.length, m.reads ?? 2, 'the pause\'s read (when its answer could be read) and the create\'s read');
            assert.equal(res.items[0].outcome, 'VERIFIED_SUCCESS', 'the create is read back all the same');
            if (m.tag !== null) assert.ok(reads.at(-1)[1].includes(`[${m.tag}]`), 'the loud line was already out when the create\'s read-back went');
        }
        if (m.waits) assert.deepEqual(r.waits, m.waits);
        else if (m.mode !== 'ignored') assert.deepEqual(r.waits, [], 'only a read that still shows the switch ON is waited for');
        assert.equal(hooksNow(), before);
    });
}

test('a plan the platform made as a 全域 plan (it reads adlabScene 0) is still paused — the pause follows the create\'s answer, whatever the read-back finds — and the verdict is not a success', async () => {
    const r = await go([...flags(), ...REAL], fresh({ sceneOfCreated: 0, placement: 'uni' }));
    assert.equal(pausesOf(r).length, 1, 'the id came from the answer');
    assert.equal(r.json().items[1].outcome, 'VERIFIED_SUCCESS', 'the pause itself');
    assert.equal(r.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.notEqual(r.json().overall, 'VERIFIED');
    assert.equal(r.code, 1);
    assert.match(r.json().readBack.advice.join(' '), /adlabScene 0, not 1/);
});

// ---- the interrupt windows ----------------------------------------------------------------------------------------------------------------------------------------------------

async function said() {
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    return lines;
}
const mine = (lines) => lines.filter((l) => l.startsWith(`[INTERRUPTED] --${PAUSE_OPTION}:`));

test('an interrupt while the CREATE is in flight says the plan may exist and be ON — and where a 乘方 plan is looked for (the 乘方 table), not in the 全域 views', async () => {
    const before = hooksNow();
    const state = fresh();
    const hold = makeHold(state, 'create');
    const run = go([...flags(), ...REAL], state);
    assert.equal(await hold.arrivedWithin(), true);
    const lines = await said();
    assert.equal(mine(lines).length, 1);
    assert.equal(mine(lines)[0], interruptLine({ phase: 'create-in-flight', lookup: LOOKUP }));
    assert.match(mine(lines)[0], /qianchuan uni-campaigns --scene overall --view product/);
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(hooksNow(), before, 'the window is closed at the end');
});

test('an interrupt while the PAUSE is in flight gives the plan\'s own commands', async () => {
    const before = hooksNow();
    const state = fresh();
    const hold = makeHold(state, 'pause');
    const run = go([...flags(), ...REAL], state);
    assert.equal(await hold.arrivedWithin(), true);
    const lines = await said();
    assert.deepEqual(mine(lines), [interruptLine({ phase: 'pause-in-flight', adId: PLAN_ID, lookup: LOOKUP })]);
    hold.release();
    await run;
    assert.equal(hooksNow(), before);
});

test('the listing reads of the read-back come after the pause and never between the two writes; the lists are not read after the create before the pause is sent', async () => {
    const r = await go([...flags(), ...REAL], fresh());
    const afterCreate = r.seen.slice(r.seen.indexOf(CREATE) + 1);
    assert.equal(afterCreate[0], OP);
    assert.ok(afterCreate.indexOf(SUMMARY) > 1 && afterCreate.indexOf(LIST) > 1);
    assert.equal(r.seen.slice(r.seen.indexOf(CREATE), r.seen.indexOf(OP)).filter((x) => x === DETAIL || x === SUMMARY).length, 0, 'between the create and the pause nothing is read (the six listings before the create are the send\'s own baseline)');
    assert.equal(writesOf(r).length, 2);
});
