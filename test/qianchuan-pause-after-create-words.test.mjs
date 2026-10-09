import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productCmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import * as liveCmd from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import * as shopCmd from '../src/commands/qianchuan/plan-create-shop.mjs';
import { PAUSE_KINDS, PAUSE_OPTION, makePauseAfterCreate } from '../src/commands/qianchuan/pause-after-create.mjs';
import { createdIds } from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { interruptRegistry } from '../src/interrupt.mjs';
import { OUTCOME } from '../src/outcome.mjs';
import { SITES } from '../src/sites.mjs';
import {
    OP_PATH, PAUSED, clockOf, makeGoPause, product, shop,
} from './qianchuan-pause-helpers.mjs';
import { raw } from './qianchuan-write-helpers.mjs';

// What `--pause-after-create` SAYS, and in whose words: the platform's own words in a refusal (or in any answer that is not a success) reach stderr and the result, and they follow the rule of the
// write base — an account or shop id that the platform repeats is masked, the plan's own id stays — and one line of a terminal, whatever characters the platform put in them; a refusal is worded as
// a refusal, not as "no answer"; a create the platform refused but whose plan a read then found is not "no plan was made"; what the help promises is what the run does. Every id, name and number
// here is made up.

const { AAVID, SHOP, PLAN_ID, NAME, P } = product;
const go = makeGoPause(productCmd, 'plan-create-uni-product');
const goLive = makeGoPause(liveCmd, 'plan-create-uni-live');
const goShop = makeGoPause(shopCmd, 'plan-create-shop', shop);
const argv = [...product.flags(), '--execute', `--${PAUSE_OPTION}`];
const liveArgv = ['--aweme', product.AWEME, '--budget', '300.5', '--roi', '2.5', '--qcpx', 'off', '--execute', `--${PAUSE_OPTION}`];
const shopArgv = [...shop.flags(), '--execute', `--${PAUSE_OPTION}`];
const hooksNow = () => interruptRegistry().hooks.length;
const tags = (text) => [...text.matchAll(/\[(PLAN_IS_ON|PLAN_MAY_BE_ON|PAUSE_NOT_CLEAN)\]/g)].map((m) => m[1]);
const pauses = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === OP_PATH);
const digitRuns = (text) => text.match(/\d{6,}/g) ?? [];

// the answers a test makes the fake platform give in place of its own
const isCreate = (req) => req.method === 'POST' && req.url.pathname === P.create;
const isPause = (req) => req.method === 'POST' && req.url.pathname === OP_PATH;
const storePlan = (state, req) => { state.plans[PLAN_ID] = product.detailFromBody(PLAN_ID, req.body); };
/** The pause is refused with these words. */
const pauseRefusedWith = (message) => (req) => (isPause(req) ? { status_code: 40001, message } : undefined);
/** The create is refused with these words, and the platform made the plan all the same. */
const createRefusedButMade = (message) => (req, state) => { if (!isCreate(req)) return undefined; storePlan(state, req); return { status_code: 40001, message }; };
/** The create is answered by a server error (HTTP 502) that carries a business code and these words. */
const createServerError = (message, made = false) => (req, state) => {
    if (!isCreate(req)) return undefined;
    if (made) storePlan(state, req);
    return raw({ sent: true, status: 502, responseURL: req.url.href, contentType: 'application/json', text: JSON.stringify({ status_code: 50001, message }), headerNames: ['content-type'] });
};
/** The pause is applied by the platform, and its answer is a server error (HTTP 502) that carries a business code and these words. */
const pauseServerErrorApplied = (message) => (req, state) => {
    if (!isPause(req)) return undefined;
    Object.assign(state.plans[PLAN_ID].adDetailInfo, PAUSED);
    return raw({ sent: true, status: 502, responseURL: req.url.href, contentType: 'application/json', text: JSON.stringify({ status_code: 50001, message }), headerNames: ['content-type'] });
};

/** Nothing of the account or the shop is left in what a run printed. */
const noAccount = (text, label) => assert.doesNotMatch(text, new RegExp(`${AAVID}|${SHOP}`), label);

// ---- the platform's words are masked by the write base's rule ------------------------------------------------------------------------------------------------------------------

test('F1 — a REFUSED pause whose words repeat the advertiser and the shop: stderr and the result hold them masked (the plan\'s own id stays), in the same words as the pause row', async () => {
    const before = hooksNow();
    const words = `advertiser ${AAVID} of shop ${SHOP} may not operate plan ${PLAN_ID}`;
    const r = await go(argv, product.fresh(), { now: clockOf(), override: pauseRefusedWith(words) });
    assert.equal(r.code, 1, r.err);
    assert.equal(pauses(r).length, 1);
    noAccount(r.out, 'the result');
    noAccount(r.err, 'stderr');
    const pac = r.json().pauseAfterCreate;
    assert.deepEqual(tags(r.err), ['PLAN_IS_ON']);
    assert.equal(pac.warnings.length, 1);
    const masked = `advertiser <digits> of shop <digits> may not operate plan ${PLAN_ID}`;
    assert.ok(pac.warnings[0].includes(masked), pac.warnings[0]);
    assert.ok(r.err.includes(pac.warnings[0]), 'the same words on stderr and in the result');
    assert.ok(r.json().items[1].detail.includes(masked), `the pause row says it the same way: ${r.json().items[1].detail}`);
    for (const d of digitRuns(pac.warnings[0])) assert.equal(d, PLAN_ID, 'the only long number in the loud line is the plan\'s own id');
    assert.equal(hooksNow(), before);
});

test('F1 — a pause that WAS applied but whose answer is a server error with a business code and the account in its words: [PAUSE_NOT_CLEAN] holds the words masked', async () => {
    const r = await go(argv, product.fresh(), { now: clockOf(), override: pauseServerErrorApplied(`advertiser ${AAVID} backend error, shop ${SHOP}`) });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(tags(r.err), ['PAUSE_NOT_CLEAN']);
    noAccount(r.out, 'the result');
    noAccount(r.err, 'stderr');
    const w = r.json().pauseAfterCreate.warnings[0];
    assert.ok(w.includes('advertiser <digits> backend error, shop <digits>'), w);
    assert.equal(r.json().pauseAfterCreate.status, 'PAUSED_OBSERVED');
});

test('F1 — a create the platform REFUSED although it made the plan, with the advertiser in its words: the loud lines and the pause row hold them masked', async () => {
    const r = await go(argv, product.fresh(), { now: clockOf(), override: createRefusedButMade(`advertiser ${AAVID} budget not accepted`) });
    assert.equal(r.code, 1, r.err);
    assert.equal(pauses(r).length, 0, 'no pause is sent for a plan the create\'s answer did not name');
    noAccount(r.out, 'the result');
    noAccount(r.err, 'stderr');
    const pac = r.json().pauseAfterCreate;
    assert.ok(pac.warnings[0].includes('advertiser <digits> budget not accepted'), pac.warnings[0]);
    assert.ok(pac.pause.reason.includes('advertiser <digits> budget not accepted'), pac.pause.reason);
    assert.ok(r.json().items[1].detail.includes('advertiser <digits> budget not accepted'), r.json().items[1].detail);
});

test('F1 — a create answered by a server error (HTTP 502) that carries a business code and the account: the "no answer" line holds the words masked', async () => {
    const r = await go(argv, product.fresh(), { now: clockOf(), override: createServerError(`advertiser ${AAVID} backend error`, true) });
    assert.equal(r.code, 1, r.err);
    assert.equal(pauses(r).length, 0);
    noAccount(r.out, 'the result');
    noAccount(r.err, 'stderr');
    const w = r.json().pauseAfterCreate.warnings[0];
    assert.match(w, /the create gave no answer \(HTTP 502 with status_code 50001 — advertiser <digits> backend error/);
    assert.equal(r.json().pauseAfterCreate.reason, 'no-plan-id');
});

test('F1 — a create stopped by the platform\'s words about the login, with the account in them: the line holds them masked, exit 77', async () => {
    const override = (req) => (isCreate(req) ? { status_code: 40101, message: `登录信息已失效，请重新登录 (${AAVID})` } : undefined);
    const r = await go(argv, product.fresh(), { now: clockOf(), override });
    assert.equal(r.code, 77, r.err);
    assert.equal(pauses(r).length, 0);
    noAccount(r.out, 'the result');
    noAccount(r.err, 'stderr');
    assert.ok(r.json().pauseAfterCreate.warnings[0].includes('登录信息已失效，请重新登录 (<digits>)'), r.json().pauseAfterCreate.warnings[0]);
});

// the controller on its own: the places where an error of this tool's own becomes words are masked the same way (an error's message may repeat anything it was made of)
const PLAN = PLAN_ID;
const refusedSend = () => Promise.reject(Object.assign(new Error('refused'), { kind: 'refused', sent: true }));
const failedRun = (outcome = OUTCOME.INDETERMINATE) => ({
    executed: true, platformWrites: 1, anomalies: [], restore: [], stop: null,
    items: [{ targetKind: 'adId', targetId: 'new-1', outcome, detail: 'the platform answered', currentValue: '(not created yet)', desiredValue: 'n', unlocated: false, blocked: false }],
    summary: { overall: 'UNCERTAIN', counts: {}, wroteToPlatform: true },
});
const controller = (over = {}) => {
    const notes = [];
    const c = makePauseAfterCreate({
        t: { requests: 5 }, site: SITES.qianchuan, account: { aavid: '1', gfversion: 'g' }, ctx: { note: (m) => notes.push(m) }, execute: true, kind: 'product', created: { adId: null, orderId: null },
        idsOf: createdIds, planKey: 'new-1', name: 'n', ...over,
    });
    return { c, notes };
};

test('F1 — a defect in the REPORT whose message repeats the advertiser: the loud line, the reason and the added row hold it masked', async () => {
    const created = { get adId() { throw new Error(`a defect in the report for advertiser ${AAVID}`); }, orderId: null };
    const { c, notes } = controller({ created });
    await assert.rejects(c.guardSend(refusedSend)(), (err) => err.kind === 'refused');
    const { run, extra } = await c.finish(failedRun());
    const all = [notes.join('\n'), run.items[1].detail, extra.pauseAfterCreate.reason, JSON.stringify(extra)].join('\n');
    noAccount(all, 'everything the report said');
    assert.match(notes.join('\n'), /the report of --pause-after-create failed \(a defect in the report for advertiser <digits>\)/);
    assert.match(run.items[1].detail, /advertiser <digits>/);
    c.close();
});

test('F1 — a defect in the PAUSE STEP whose message repeats the advertiser: the loud line holds it masked, and the create is still read back', async () => {
    let reads = 0;
    const idsOf = () => ({ get adId() { reads += 1; if (reads === 3) throw new Error(`a defect in the step for advertiser ${AAVID}`); return PLAN; }, orderId: null, named: true, imprecise: false });
    const { c, notes } = controller({ idsOf });
    await c.guardSend(async () => ({ data: {} }))();
    const rows = await c.verifyAfterPause(async () => new Map([['new-1', { name: 'n' }]]))([]);
    assert.ok(rows instanceof Map);
    noAccount(notes.join('\n'), 'stderr');
    assert.match(notes.join('\n'), /the pause step failed unexpectedly \(a defect in the step for advertiser <digits>\)/);
    c.close();
});

test('F1 — a pause step that ends in an error without a result, whose message repeats the advertiser: both places that say it (the loud line, the pause row) hold it masked', async () => {
    const notes = [];
    const ctx = { note: (m) => notes.push(m), get sleep() { throw new Error(`no sleep for advertiser ${AAVID} and plan ${PLAN}`); } };
    const { c } = controller({ ctx });
    await c.guardSend(async () => ({ data: { adId: PLAN } }))();
    await c.verifyAfterPause(async () => new Map())([]);
    noAccount(notes.join('\n'), 'stderr');
    assert.match(notes.join('\n'), new RegExp(`the pause step ended with an error before it had a result \\(no sleep for advertiser <digits> and plan ${PLAN}\\)`));
    const { run, extra } = await c.finish(failedRun(OUTCOME.ACCEPTED_UNVERIFIED));
    assert.equal(run.items[1].outcome, OUTCOME.INDETERMINATE);
    noAccount(`${run.items[1].detail}\n${JSON.stringify(extra)}`, 'the pause row and the result');
    assert.match(run.items[1].detail, new RegExp(`no sleep for advertiser <digits> and plan ${PLAN}`));
    c.close();
});

// ---- one line of a terminal ------------------------------------------------------------------------------------------------------------------------------------------------

test('R4 — what the platform says cannot rewrite the terminal: control, escape and bidi characters in a refusal are flattened, the loud line is ONE line and no line of its own is forged', async () => {
    const r = await go(argv, product.fresh(), { now: clockOf(), override: pauseRefusedWith('\u001b[2K\r[OK] fine\n[PLAN_PAUSED] ‮ done') });
    assert.equal(r.code, 1, r.err);
    const loud = r.err.split('\n').filter((l) => l.startsWith('[PLAN_IS_ON]'));
    assert.equal(loud.length, 1, 'one loud line');
    assert.doesNotMatch(r.err, /[\u001b\r‮]/, 'no escape, carriage return or bidi override reached stderr');
    assert.deepEqual(r.err.split('\n').filter((l) => l.includes('[PLAN_PAUSED]')).map((l) => l.slice(0, 13)), ['[PLAN_IS_ON] '], 'the platform\'s text is inside the loud line, not a line of its own');
    assert.equal(r.err.split('\n').filter((l) => l.startsWith('[OK]')).length, 0);
    assert.doesNotMatch(r.json().pauseAfterCreate.warnings.join(''), /[\u001b\r\n‮]/);
});

test('R4 — the same for the words of the CREATE: control, escape and bidi characters in a refusal, or in a server error that carries a business code, are flattened; no line of stderr is forged', async () => {
    const hostile = '\u001b[2K\r[OK] fine\n[PLAN_PAUSED] \u202e done';
    for (const [label, override] of [['a refusal that made the plan', createRefusedButMade(hostile)], ['a server error that made the plan', createServerError(hostile, true)]]) {
        const r = await go(argv, product.fresh(), { now: clockOf(), override });
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.doesNotMatch(r.err, /[\u001b\r\u202e]/, `${label}: no escape, carriage return or bidi override reached stderr`);
        assert.equal(r.err.split('\n').filter((l) => l.startsWith('[OK]')).length, 0, `${label}: no line of its own`);
        const forged = r.err.split('\n').filter((l) => l.includes('[PLAN_PAUSED]'));
        assert.ok(forged.length >= 1 && forged.every((l) => l.startsWith('[PLAN_MAY_BE_ON] --pause-after-create: ')), `${label}: the platform's text is inside a loud line, not a line of its own`);
        for (const w of r.json().pauseAfterCreate.warnings) assert.doesNotMatch(w, /[\u001b\r\n\u202e]/, label);
        assert.doesNotMatch(r.json().pauseAfterCreate.pause.reason, /[\u001b\r\n\u202e]/, label);
    }
});

// ---- a refusal is worded as a refusal; a refused create whose plan a read found is not "no plan was made" -------------------------------------------------------------------

test('F4 — a create the platform REFUSED although the plan exists (its read-back contradicts the refusal): the loud line says it refused — the platform did answer — and a read found a plan; not "no answer"', async () => {
    const before = hooksNow();
    const r = await go(argv, product.fresh(), { now: clockOf(), override: createRefusedButMade('日预算不满足要求') });
    assert.equal(r.code, 1, r.err);
    const pac = r.json().pauseAfterCreate;
    assert.equal(pac.status, 'PAUSE_NOT_SENT');
    assert.equal(pac.planState, 'unknown');
    assert.equal(pac.reason, 'refused-plan-found');
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON', 'PLAN_MAY_BE_ON']);
    assert.doesNotMatch(r.err + r.out, /the create gave no answer/, 'the platform answered');
    assert.match(pac.warnings[0], /the platform REFUSED the create \(status_code 40001 — 日预算不满足要求\), but a read made afterwards found a plan that carries the name this run sent, so no pause was sent\. THE PLAN MAY BE ON\./);
    assert.match(pac.warnings[1], new RegExp(`the lookup by name found plan ${PLAN_ID}, which carries the name this run sent; it was NOT paused \\(the create was refused, so its answer named no plan\\)`));
    assert.ok(pac.warnings[1].includes(`qianchuan plan-switch --id ${PLAN_ID} --to off`) && pac.warnings[1].includes(`qianchuan campaign-detail --id ${PLAN_ID}`));
    assert.match(pac.pause.reason, /the platform REFUSED the create/);
    assert.equal(pauses(r).length, 0);
    assert.equal(r.json().items[1].notSent, true);
    assert.equal(pac.foundByName.planId, PLAN_ID);
    assert.equal(hooksNow(), before);
});

test('F2 — a create the platform REFUSED although it made the plan, and the lookup by name FOUND the plan but could not read it: not "no plan was made" and not silent — THE PLAN MAY BE ON, with its id and the commands', async () => {
    const before = hooksNow();
    const state = product.fresh({ detailLag: true }); // the plan list knows the plan, its detail is not readable
    const r = await go(argv, state, { now: clockOf(), override: createRefusedButMade('日预算不满足要求') });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(r.json().reads.lookup, { by: 'name', found: 1 }, 'the lookup found the plan');
    assert.match(r.json().items[0].detail, /verification read failed/, 'and the read of it failed');
    assert.equal(r.json().items[0].outcome, 'FAILED');
    const pac = r.json().pauseAfterCreate;
    assert.notEqual(pac.status, 'NOT_NEEDED');
    assert.equal(pac.status, 'PAUSE_NOT_SENT');
    assert.equal(pac.planState, 'unknown');
    assert.equal(pac.planId, PLAN_ID);
    assert.deepEqual(pac.ifOn, { read: `qianchuan campaign-detail --id ${PLAN_ID}`, pause: `qianchuan plan-switch --id ${PLAN_ID} --to off` });
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON', 'PLAN_MAY_BE_ON']);
    assert.equal(pac.warnings.length, 2);
    assert.equal(r.json().items.length, 2);
    assert.equal(r.json().items[1].outcome, 'FAILED');
    assert.equal(r.json().items[1].notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(pauses(r).length, 0, 'a plan found by its name is reported, not paused');
    assert.equal(hooksNow(), before);
});

test('SHOP — a create the platform REFUSED although the shop holds the plan (its config shows it): worded as a refusal, the plan reported with its commands, and not paused', async () => {
    const before = hooksNow();
    const r = await goShop(shopArgv, shop.fresh({ write: 'refuse-applied' }), { now: clockOf() });
    assert.equal(r.code, 1, r.err);
    const pac = r.json().pauseAfterCreate;
    assert.equal(pac.reason, 'refused-plan-found');
    assert.equal(pac.planState, 'unknown');
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON', 'PLAN_MAY_BE_ON']);
    assert.doesNotMatch(r.err + r.out, /the create gave no answer/);
    assert.match(pac.warnings[0], /the platform REFUSED the create \(status_code 40001 — 日预算不满足要求\), but a read made afterwards found a plan/);
    assert.match(pac.warnings[1], new RegExp(`found plan ${shop.PLAN_ID}.*\\(the create was refused, so its answer named no plan\\)`));
    assert.equal(r.factory.sent.filter((x) => x.method === 'POST' && x.path === OP_PATH).length, 0, 'not paused');
    assert.equal(hooksNow(), before);
});

test('SHOP — a refused create whose plan the shop\'s config shows but whose detail cannot be read: not "no plan was made" and not silent', async () => {
    const r = await goShop(shopArgv, shop.fresh({ write: 'refuse-applied', detailLag: true }), { now: clockOf() });
    assert.equal(r.code, 1, r.err);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().reads.lookup.by, 'config');
    const pac = r.json().pauseAfterCreate;
    assert.equal(pac.status, 'PAUSE_NOT_SENT');
    assert.equal(pac.planId, shop.PLAN_ID);
    assert.deepEqual(tags(r.err), ['PLAN_MAY_BE_ON', 'PLAN_MAY_BE_ON']);
});

test('a create row that is FAILED although the create\'s answer NAMED a plan: the pause that ran is in the report, not dropped as "no plan was made"', async () => {
    const { c } = controller(); // created.adId stays null: only the answer names the plan
    await c.guardSend(async () => ({ data: { adId: PLAN } }))();
    await c.verifyAfterPause(async () => new Map())([]);
    const { run, extra } = await c.finish(failedRun(OUTCOME.FAILED));
    assert.equal(run.items.length, 2);
    assert.equal(run.items[1].targetId, PLAN);
    assert.notEqual(extra.pauseAfterCreate.status, 'NOT_NEEDED');
    assert.equal(extra.pauseAfterCreate.planId, PLAN);
    c.close();
});

test('a refusal whose create row is not FAILED and which no read contradicts: still worded as a refusal, never as "no answer"', async () => {
    const { c, notes } = controller();
    await assert.rejects(c.guardSend(refusedSend)(), (err) => err.kind === 'refused');
    const { run, extra } = await c.finish(failedRun(OUTCOME.INDETERMINATE));
    assert.equal(run.items[1].outcome, OUTCOME.FAILED);
    assert.equal(extra.pauseAfterCreate.reason, 'no-plan-id', 'no plan was found, so it is not the refused-plan-found case');
    assert.match(notes.join('\n'), /the create was sent but the platform refused it \(refused\), so no pause could be sent/);
    assert.doesNotMatch(notes.join('\n'), /the create gave no answer/);
    c.close();
});

test('a refused create and NO plan found: the platform\'s word stands — NOT_NEEDED, nothing loud, no pause row — said as the platform\'s word, not as a fact the run established', async () => {
    const r = await go(argv, product.fresh({ write: 'refuse' }), { now: clockOf() });
    assert.equal(r.code, 1);
    const pac = r.json().pauseAfterCreate;
    assert.equal(pac.status, 'NOT_NEEDED');
    assert.equal(pac.planState, 'no-plan');
    assert.match(pac.reason, /^the platform refused the create \(its words are in the create row\), so by its word no plan was made and there is nothing to pause$/);
    assert.deepEqual(pac.warnings, []);
    assert.equal(r.json().items.length, 1);
    assert.doesNotMatch(r.err, /\[PLAN_/);
});

test('the 推直播间 command makes no read that could find a plan after a refusal: its NOT_NEEDED says so, and so does the kind', async () => {
    assert.equal(PAUSE_KINDS.live.readsByName, false);
    assert.equal(PAUSE_KINDS.product.readsByName, true);
    assert.equal(PAUSE_KINDS.shop.readsByName, true);
    const r = await goLive(liveArgv, product.fresh({ write: 'refuse' }), { now: clockOf() });
    assert.equal(r.code, 1);
    assert.match(r.json().pauseAfterCreate.reason, /so by its word no plan was made and there is nothing to pause \(this command makes no read that could show otherwise\)$/);
    assert.deepEqual(r.json().pauseAfterCreate.warnings, []);
});

// ---- the notes the run makes while it waits, and the stop -----------------------------------------------------------------------------------------------------------------

test('N3 — a read after the pause that still shows the plan ON says so at once (a note, once), before the waits: the operator does not sit in silence for the 12 seconds the reads may take', async () => {
    const r = await go(argv, product.fresh({ pause: 'ignored' }), { now: clockOf() });
    assert.equal(r.code, 1);
    assert.deepEqual(r.waits, [2500, 4000, 6000]);
    const notes = r.err.split('\n').filter((l) => l.startsWith(`note: --${PAUSE_OPTION}: the read made right after the pause still shows plan`));
    assert.equal(notes.length, 1, 'said once, not at every read');
    assert.equal(notes[0], `note: --${PAUSE_OPTION}: the read made right after the pause still shows plan ${PLAN_ID} ON (a read can lag); it is read again up to three times, after 2.5, 4 and 6 seconds — the pause is not sent again.`);
    // said while the run waits: before the loud line that ends the run, and before the create's own read-back
    const at = r.stderrAt.filter(([what]) => what === `GET ${P.detail}`);
    assert.equal(at.length, 5);
    assert.ok(at[1][1].includes(notes[0]), 'on stderr already when the second read of the plan (the first repeat) reached the platform');
    assert.doesNotMatch(at[0][1], /still shows plan/, 'and not before the first read');
    assert.ok(r.err.indexOf(notes[0]) < r.err.indexOf('[PLAN_IS_ON]'));
});

test('N3 — nothing is said for a pause that shows OFF at the first read, for a pause the platform refused (no waiting follows), for a pause that never left, or for a plan in a state the platform imposes', async () => {
    for (const [label, mode] of [['a pause that shows off', 'ok'], ['a refused pause', 'refuse'], ['a refusal by name', 'flag'], ['a pause that never left', 'notsent']]) {
        const r = await go(argv, product.fresh({ pause: mode }), { now: clockOf() });
        assert.doesNotMatch(r.err, /still shows plan/, label);
    }
    // a plan that reads a state the platform imposes (adOptType 4, UniPromDisable) is not "ON": no note that says it is, no waiting for a change — the pause's read-back is not confirmed, which is said as such
    const imposed = (req, state) => {
        if (!isPause(req)) return undefined;
        Object.assign(state.plans[PLAN_ID].adDetailInfo, { adOptType: 4, adDeliveryName: '系统暂停' });
        return { status_code: 0, message: 'success', data: { results: [{ flag: true, object: { objectId: PLAN_ID } }], isAsync: false, taskId: '0' } };
    };
    const other = await go(argv, product.fresh(), { now: clockOf(), override: imposed });
    assert.equal(other.code, 1, other.err);
    assert.doesNotMatch(other.err, /still shows plan/, 'a state that is not ON is not called ON');
    assert.deepEqual(other.waits, [], 'and it is not waited for');
    assert.deepEqual(tags(other.err), ['PLAN_MAY_BE_ON']);
    // a pause that shows off only at the third read: the note was said once, at the first
    const lag = await go(argv, product.fresh({ pause: 'lag' }), { now: clockOf() });
    assert.equal(lag.code, 0, lag.err);
    assert.equal(lag.err.split('\n').filter((l) => /still shows plan/.test(l)).length, 1);
});

test('N4 — after a wall at the pause the advice does not tell the operator to stop sending requests and then name commands that send them: it says when (the wall cleared, or the 千川 page itself)', async () => {
    const wall = await go(argv, product.fresh({ pause: 'wall' }), { now: clockOf() });
    assert.equal(wall.code, 76);
    const w = wall.json().pauseAfterCreate.warnings[0];
    assert.match(w, /Stop sending requests to this platform now — this tool sends none after the pause\. When the wall has cleared \(or in the 千川 page itself\) read the plan with qianchuan campaign-detail --id/);
    assert.ok(w.includes(`qianchuan plan-switch --id ${PLAN_ID} --to off`));
    assert.match(w, /Nothing was retried; the plan exists, so do NOT run the create again\./);
    const login = await go(argv, product.fresh({ pause: 'login' }), { now: clockOf() });
    assert.equal(login.code, 77);
    assert.match(login.json().pauseAfterCreate.warnings[0], /Stop sending requests to this platform now — this tool sends none after the pause\. When you are logged in again \(or in the 千川 page itself\) read the plan with qianchuan campaign-detail --id/);
});

// ---- the honest words about the clock ---------------------------------------------------------------------------------------------------------------------------------

test('N2 — the clock says WHERE each mark is taken: "sent" is the hand-over to the transport (the request leaves a little later), the answer is the bound to rely on', async () => {
    const r = await go(argv, product.fresh(), { now: clockOf([5_000, 5_020, 5_027, 5_300, 5_345]) });
    assert.equal(r.code, 0, r.err);
    const pac = r.json().pauseAfterCreate;
    assert.match(pac.timings.clock, /createAnswerToPauseSentMs is taken when the pause is handed to the transport, a little before the request leaves \(the page transport prepares it first\)/);
    assert.match(pac.timings.clock, /createAnswerToPauseAnsweredMs is the bound to rely on/);
    assert.match(pac.limits, /createAnswerToPauseAnsweredMs is the bound to rely on/);
    assert.match(r.err, /counted from the create's answer: the pause was handed to the transport at \+7 ms, answered at \+280 ms, a read showed the plan OFF at \+325 ms/);
    assert.doesNotMatch(r.err, /the pause was sent at/);
});
