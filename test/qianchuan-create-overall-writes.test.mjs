import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import { createInterruptLine, planMayBeOnLine } from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import { makeHold } from './qianchuan-pause-helpers.mjs';
import {
    CREATE, DETAIL, LIST, ORDER_ID, P, PA, PB, PLAN_ID, SAFE_ID, SAFE_ORDER_ID, SUMMARY, U1, U2, closedAll, fresh, flags, item, makeGo, pairFlags, createsOf, writesOf,
} from './qianchuan-create-overall-helpers.mjs';

// What the platform answers to the create of a 乘方 plan and what the read-back makes of it (plan-create-overall-product.mjs; the verdicts are the write base's): every way the create can end, the plan
// found by NAME where the answer names none (in the 乘方 table, and — in case the platform made a 全域 plan of this body — in the 全域 view), the read-back that holds the platform to the scene, the
// multi marker, the cost items and every pair, and to WHERE the plan is listed (patiently: the lists lag). One create request per run, never a second. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const REAL = ['--execute'];
const PLAN_NAME = '测试商品乘方A';
const BY_NAME = [SUMMARY, LIST];
const TAIL = [DETAIL, SUMMARY, LIST, SUMMARY, LIST, LIST, LIST, LIST, LIST];
const runWith = (write, extra = [], state = {}, argv = flags()) => go([...argv, ...REAL, ...extra], fresh({ write, ...state }));
const lookupOf = (r) => r.json().reads.lookup;

test('the platform refuses: FAILED with its own words, ONE write, and the lookup that finds nothing (in the 乘方 table, then in the 全域 view) leaves it FAILED', async () => {
    const r = await runWith('refuse');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 日预算不满足要求/);
    assert.equal(createsOf(r).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.deepEqual(lookupOf(r), { by: 'name', found: 0, where: null });
    assert.equal(r.json().created, null);
    assert.equal(r.json().wayBack, null);
    assert.deepEqual(r.seen.slice(-3), [SUMMARY, LIST, LIST], 'the 乘方 table, then the 全域 view');
    assert.deepEqual(r.waits, [], 'a create the platform refused applied nothing: the lookup does not wait for a plan that is not coming');
    closedAll(r);
});

test('the platform refuses but a plan of that name exists: the refusal and the object disagree — INDETERMINATE, and the plan is named', async () => {
    const r = await runWith('refuse-applied');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the platform REFUSED this write \(.*40001.*\), but a later read shows the requested value/);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: null });
    assert.deepEqual(lookupOf(r), { by: 'name', found: 1, where: 'overall' });
    assert.equal(createsOf(r).length, 1);
});

test('the answer is lost after the platform created the plan: INDETERMINATE, then the plan is found BY NAME and read — OBSERVED_DESIRED_STATE, never a success, never sent again', async () => {
    const r = await runWith('lost');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(createsOf(r).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: null });
    assert.deepEqual(lookupOf(r), { by: 'name', found: 1, where: 'overall' });
    assert.deepEqual(r.seen.slice(-(1 + BY_NAME.length + TAIL.length)), [CREATE, ...BY_NAME, ...TAIL]);
    assert.deepEqual(r.json().restore, []);
    closedAll(r);
});

test('the answer is lost and TWO plans carry the name: the lookup is ambiguous, so the run does not pick one — INDETERMINATE, both counted, no created id reported, no detail read', async () => {
    const state = { overallListed: [{ id: '1000000000000000701', name: '原有乘方计划甲' }, { id: '1000000000000000201', name: PLAN_NAME }] };
    const r = await runWith('lost', [], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.deepEqual(lookupOf(r), { by: 'name', found: 2, where: 'overall' });
    assert.equal(r.json().created, null, 'no adId is claimed when two plans fit');
    assert.deepEqual(r.seen.slice(-3), [CREATE, ...BY_NAME]);
    assert.equal(createsOf(r).length, 1);
});

test('the answer is lost and nothing was created: INDETERMINATE stays (no plan of that name in either table, looked for patiently: the lists lag), exit 1, one write', async () => {
    const r = await runWith('lost-nothing');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the write was sent but there is no usable answer/);
    assert.equal(lookupOf(r).found, 0);
    assert.equal(createsOf(r).length, 1);
    assert.deepEqual(r.waits, [2500, 4000, 6000], 'a plan that exists but is not listed yet would otherwise read as "no plan": the lookup asks again after the platform\'s usual lag — reads only');
    assert.equal(r.seen.slice(r.seen.lastIndexOf(CREATE)).filter((x) => x === SUMMARY).length, 4, 'four lookups of the 乘方 table (the first and three more)');
    assert.equal(createsOf(r).length, 1, 'the create is never repeated while the lists are read again');
});

test('the answer is lost and the 乘方 table lists the plan only at the third read: the lookup by name waits (2.5 s, 4 s) and finds it — OBSERVED_DESIRED_STATE, one create, the read-back at once', async () => {
    const r = await runWith('lost', [], { overallLag: 2 });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual(lookupOf(r), { by: 'name', found: 1, where: 'overall' });
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: null });
    assert.deepEqual(r.waits, [2500, 4000]);
    assert.equal(createsOf(r).length, 1);
});

test('an empty 200 is not an answer: INDETERMINATE, then the name lookup — OBSERVED_DESIRED_STATE when the plan is there', async () => {
    const r = await runWith('empty');
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(r.code, 1);
    assert.equal(createsOf(r).length, 1);
});

test('the platform accepts and stored something else (another name and budget): ACCEPTED_UNVERIFIED — the name is the primary check; a budget alone is listed by name', async () => {
    const r = await runWith('ignored');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows 别的名字, not the requested 测试商品乘方A/);
    const only = await runWith('ignored-budget');
    assert.equal(item(only).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(only).detail, /1 other field\(s\) this request also set read differently — budget: requested 30050000, read 1/);
    assert.equal(createsOf(only).length, 1);
});

test('the read-back cannot see the plan yet (the detail is not there): the create stays ACCEPTED_UNVERIFIED and says the verification read failed — never VERIFIED', async () => {
    const r = await runWith('ok', [], { detailLag: true });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*no plan detail/);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: ORDER_ID }, 'the ids the answer named are still reported');
});

test('an answer that names neither an adId nor an orderId is an anomaly: the plan is found by name; one that names only an orderId is a success by the page\'s rule and the plan is read by name', async () => {
    const noid = await runWith('noid');
    assert.equal(noid.code, 1);
    assert.equal(item(noid).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(noid.json().anomalies.join(' '), /carries neither an adId nor an orderId/);
    assert.equal(noid.json().created.adId, PLAN_ID);
    assert.equal(item(await runWith('noid-lost')).outcome, 'INDETERMINATE');
    const order = await runWith('orderonly');
    assert.equal(order.code, 0, order.err);
    assert.equal(item(order).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(order.json().created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.equal(lookupOf(order).found, 1);
});

test('an adId sent as a JSON number is read as text; one above 2^53 has lost digits: named but unusable — an anomaly, the plan is found by name', async () => {
    const num = await runWith('number');
    assert.equal(num.code, 0, num.err);
    assert.deepEqual(num.json().created, { adId: SAFE_ID, orderId: SAFE_ORDER_ID });
    assert.equal(item(num).outcome, 'VERIFIED_SUCCESS');
    const big = await runWith('bignum');
    assert.equal(big.code, 1);
    assert.match(big.json().anomalies.join(' '), /number too large to be read exactly/);
    assert.equal(big.json().created.adId, PLAN_ID, 'the real id, from the lookup — not the rounded one');
});

test('a wall in the create\'s answer: INDETERMINATE, no read-back, exit 76; the login gone: exit 77; the page could not even start the request: FAILED, notSent, nothing counted as written', async () => {
    const wall = await runWith('wall');
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), CREATE, 'nothing was read after the wall');
    const login = await runWith('login');
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.writeSent, true);
    assert.equal(login.seen.at(-1), CREATE);
    const notSent = await runWith('notsent');
    assert.equal(notSent.code, 1);
    assert.equal(item(notSent).outcome, 'FAILED');
    assert.equal(item(notSent).notSent, true);
    assert.equal(notSent.json().platformWrites, 0);
    assert.equal(notSent.seen.at(-1), CREATE, 'no lookup: nothing was sent');
});

test('NEVER RETRIED: whatever the platform answers, the create request is sent at most once', async () => {
    for (const mode of ['ok', 'number', 'orderonly', 'noid', 'noid-lost', 'refuse', 'refuse-applied', 'lost', 'lost-nothing', 'empty', 'wall', 'login', 'ignored', 'ignored-budget', 'bignum', 'notsent']) {
        const r = await runWith(mode);
        assert.ok(createsOf(r).length <= 1, `${mode}: ${createsOf(r).length} create POSTs`);
        assert.equal(r.state.bodies.length, 1, `${mode}: the platform's handler was handed ${r.state.bodies.length} create bodies`);
        closedAll(r);
    }
});

// ---- the read-back holds the platform to the scene, the pairs and the placement ---------------------------------------------------------------------------------------------

test('SCENE: a detail that still reads adlabScene 0 (and a plan listed in the 全域 view) is its own verdict — ACCEPTED_UNVERIFIED with the field and the placement named, and the advice that says what to read next', async () => {
    const r = await runWith('ok', [], { sceneOfCreated: 0, placement: 'uni' });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /adlabScene: requested 1, read 0/);
    assert.match(item(r).detail, /placement: requested listed in the 商品乘方 table, in none of the four 全域 views, read not listed in the 商品乘方 table \(the listing was read to its end\); listed in 推商品 › 商品自选 › 控成本投放/);
    const advice = r.json().readBack.advice.join(' | ');
    assert.match(advice, /reads adlabScene 0, not 1: the platform may have made a 全域 plan from this body/);
    assert.match(advice, new RegExp(`qianchuan campaign-detail --id ${PLAN_ID}`));
    assert.match(advice, /qianchuan uni-campaigns --scene all/);
    assert.match(advice, /neither converts nor deletes it/);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.ok(r.json().wayBack, 'the way back is there: the plan exists');
    assert.match(r.json().notes.join(' '), /adlabScene 0, not 1/, 'the advice is in the notes too');
    assert.equal(createsOf(r).length, 1);
});

test('PAIRS: a pair missing from the creatives (the platform stored one of two) is its own verdict, naming the pair that is missing', async () => {
    const tamper = (d) => {
        d.adDetailInfo.createMultiProductsCreative = d.adDetailInfo.createMultiProductsCreative.filter((c) => c.productId !== PB);
        d.goodsInfos = d.goodsInfos.filter((g) => g.id !== PB);
        d.boundUser = d.boundUser.filter((b) => b.userId !== U2);
    };
    const r = await go([...pairFlags([`${PA}:${U1}`, `${PB}:${U2}`]), ...REAL], fresh({ tamper }));
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, new RegExp(`pairs: requested ${PA}:${U1},${PB}:${U2}, read ${PA}:${U1}`));
    assert.match(r.json().readBack.advice.join(' '), new RegExp(`missing ${PB}:${U2}`));
    assert.equal(r.code, 1);
    // the same pairs under another 抖音号 than asked
    const swapped = (d) => { d.adDetailInfo.createMultiProductsCreative[0].awemeUid = U2; };
    const s = await go([...flags(), ...REAL], fresh({ tamper: swapped }));
    assert.equal(item(s).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(s).detail, new RegExp(`pairs: requested ${PA}:${U1}, read ${PA}:${U2}`));
});

test('PLACEMENT, patiently: a 乘方 table that does not list the plan yet is read again after 2.5 s and 4 s (reads only) — then VERIFIED, one create; never listed: the whole schedule is waited (87.5 s), then ACCEPTED_UNVERIFIED with the advice to read the table again', async () => {
    const lag = await runWith('ok', [], { overallLag: 2 });
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500, 4000]);
    assert.equal(lag.json().readBack.placement.overallReads, 3);
    assert.equal(createsOf(lag).length, 1, 'the write is never repeated while the lists lag');
    assert.equal(lag.seen.filter((s) => s === DETAIL).length, 1, 'the detail by id is read once');
    const never = await runWith('ok', [], { placement: 'none' });
    assert.equal(never.code, 1);
    assert.deepEqual(never.waits, [2500, 4000, 6000, 10000, 15000, 20000, 30000], 'the row can come late (section 58): a plan the table does not list is waited for with the whole schedule, 8 reads');
    assert.equal(never.json().readBack.listingReads.reads, 8);
    assert.equal(item(never).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(never).detail, /placement: requested .*, read not listed in the 商品乘方 table \(the listing was read to its end\); in none of the four 全域 views/);
    assert.match(never.json().readBack.advice.join(' '), /does not list plan 1000000000000000099.*uni-campaigns --scene overall --view product again/);
    assert.equal(createsOf(never).length, 1);
    // a refused write is not waited for
    const refused = await runWith('refuse');
    assert.deepEqual(refused.waits, []);
});

test('THE MULTI MARKER, THE COST ITEMS and the rest of the body are held to what was sent: a plan filed as a single-抖音号 plan, with other cost items, another budget, another ROI goal or another 智能优惠券 mode is ACCEPTED_UNVERIFIED naming the field', async () => {
    const cases = {
        isMultiAwemeUid: [(d) => { d.adDetailInfo.isMultiAwemeUid = false; d.adDetailInfo.autoManageCmd.isMultiAwemeUid = false; }, /isMultiAwemeUid: requested true, read false/],
        overallRoiCostItems: [(d) => { d.adDetailInfo.overallRoiCostItems = [1, 3, 4]; }, /overallRoiCostItems: requested 3,4, read 1,3,4/],
        ecpRoi2Goal: [(d) => { d.adDetailInfo.ecpRoi2Goal = 2.6; }, /ecpRoi2Goal: requested 2.5, read 2.6/],
        qcpxMode: [(d) => { d.adDetailInfo.qcpxMode = 2; }, /qcpxMode: requested 1, read 2/],
        smartBidType: [(d) => { d.adDetailInfo.smartBidType = 7; }, /smartBidType: requested 0, read 7/],
        noAwemeUid: [(d) => { d.adDetailInfo.autoManageCmd.noAwemeUid = true; }, /noAwemeUid: requested false, read true/],
    };
    for (const [field, [tamper, words]] of Object.entries(cases)) {
        const r = await runWith('ok', [], { tamper });
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', field);
        assert.match(item(r).detail, words, field);
        assert.equal(r.code, 1, field);
    }
});

test('the AIGC value the platform holds is checked against what was sent; and a detail that does not carry a field at all has read nothing — "read null", never VERIFIED', async () => {
    const aigc = await runWith('ok', [], { tamper: (d) => { d.adDetailInfo.autoManageCmd.enableAigcCreative = false; } });
    assert.equal(item(aigc).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(aigc).detail, /enableAigcCreative: requested true, read false/);
    const noMarker = await runWith('ok', [], { tamper: (d) => { delete d.adDetailInfo.isMultiAwemeUid; delete d.adDetailInfo.autoManageCmd.isMultiAwemeUid; } });
    assert.equal(item(noMarker).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noMarker).detail, /isMultiAwemeUid: requested true, read null/);
    assert.match(noMarker.json().readBack.advice.join(' '), /does not carry the multi-抖音号 marker/);
    const noCreatives = await runWith('ok', [], { tamper: (d) => { delete d.adDetailInfo.createMultiProductsCreative; } });
    assert.equal(item(noCreatives).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noCreatives).detail, /pairs: requested .*, read null/);
});

test('a plan found by NAME because the answer named none is read like any other: a platform that put it in the 全域 view is told apart (where: uni) and its scene is the verdict', async () => {
    const r = await runWith('noid', [], { sceneOfCreated: 0, placement: 'uni' });
    assert.deepEqual(lookupOf(r), { by: 'name', found: 1, where: 'uni' });
    assert.equal(r.json().created.adId, PLAN_ID);
    assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r).detail, /adlabScene: requested 1, read 0/);
    assert.equal(r.code, 1);
    assert.ok(r.seen.includes(DETAIL));
});

test('a result of a run that sent the create is complete even if the read-back breaks: a wall in the read-back is exit 76 with the write on record', async () => {
    let seenCreate = false;
    const r = await go([...flags(), ...REAL], fresh(), {
        override: (req) => {
            if (req.url.pathname === P.create) seenCreate = true;
            return seenCreate && req.url.pathname === P.detail ? { __raw: { sent: true, status: 429, responseURL: req.url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] } } : undefined;
        },
    });
    assert.equal(r.code, 76, r.err);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(createsOf(r).length, 1);
    assert.equal(r.json().stop.writeSent, true);
    assert.deepEqual(writesOf(r).length, 1);
});

// ---- a create that left and names no plan, WITHOUT --pause-after-create: the plan may exist and is ON — said loudly, before the lookup, with where to find it ------------------------------------------------------

const hooksNow = () => interruptRegistry().hooks.length;
const MAY_BE_ON = /\[PLAN_MAY_BE_ON\] the create request was sent and nothing names the plan it may have made/;
const loudLines = (text) => text.split('\n').filter((l) => l.startsWith('[PLAN_MAY_BE_ON]'));
const ours = (lines) => lines.filter((l) => l.startsWith('[INTERRUPTED] plan-create-overall-product:'));

test('LOUD: a create whose answer names no plan id says THE PLAN MAY EXIST AND BE ON before the lookup by name goes out — the exact name, the 乘方 table, the command to pause it, "do NOT create again" — for every answer that names none', async () => {
    for (const mode of ['lost', 'lost-nothing', 'noid', 'noid-lost', 'empty', 'orderonly', 'bignum']) {
        const r = await runWith(mode);
        assert.match(r.err, MAY_BE_ON, mode);
        assert.equal(loudLines(r.err).length, 1, `${mode}: said once`);
        const [line] = loudLines(r.err);
        assert.ok(line.includes(`"${PLAN_NAME}"`), `${mode}: the exact name to look for`);
        assert.ok(line.includes('qianchuan uni-campaigns --scene overall --view product'), `${mode}: where a 乘方 plan is looked for`);
        assert.ok(line.includes('qianchuan plan-switch --id <its id> --to off'), `${mode}: the command that pauses it`);
        assert.match(line, /THE PLAN MAY EXIST AND BE ON/, mode);
        assert.match(line, /do NOT create again before looking/, mode);
        assert.match(line, /Nothing was retried/, mode);
        // said BEFORE the lookup by name reads anything
        const lookupAt = r.stderrAt.slice(r.stderrAt.findIndex(([what]) => what === CREATE)).find(([what]) => what === SUMMARY);
        assert.ok(lookupAt[1].includes(line), `${mode}: on stderr already when the lookup went out`);
        assert.equal(createsOf(r).length, 1, mode);
    }
});

test('LOUD: a wall or a lost login in the create\'s answer ends the run without a lookup — the plan may exist all the same, and the line is said after the run', async () => {
    for (const [mode, code] of [['wall', 76], ['login', 77]]) {
        const r = await runWith(mode);
        assert.equal(r.code, code, mode);
        assert.match(r.err, MAY_BE_ON, mode);
        assert.equal(loudLines(r.err).length, 1, mode);
        assert.equal(r.seen.at(-1), CREATE, `${mode}: nothing was read after the answer`);
    }
});

test('LOUD: nothing of the kind where no plan can exist or one is known — the platform refused, the request never left, the answer named the plan, the plan was found by name', async () => {
    for (const mode of ['refuse', 'notsent', 'ok', 'number']) {
        const r = await runWith(mode);
        assert.doesNotMatch(r.err, /PLAN_MAY_BE_ON/, mode);
    }
    // an answer without an id whose plan the lookup FINDS: said before the lookup (it was not known yet), and the result then carries the way back
    const found = await runWith('noid');
    assert.match(found.err, MAY_BE_ON);
    assert.ok(found.json().wayBack, 'the plan was found by its name: the way back is printed');
    // with --pause-after-create the pause\'s own lines speak (pause-after-create.mjs): this one is not added to them
    const paused = await go([...flags(), '--execute', '--pause-after-create'], fresh({ write: 'lost-nothing' }));
    assert.deepEqual(loudLines(paused.err).length, 1);
    assert.match(paused.err, /--pause-after-create: the create was sent but/);
});

test('planMayBeOnLine: one line — what was sent, that the plan starts ON, the name, where to look, the pause command, no retry', () => {
    const line = planMayBeOnLine('测试商品乘方A');
    assert.ok(!line.includes('\n'));
    assert.match(line, /^\[PLAN_MAY_BE_ON\] the create request was sent and nothing names the plan it may have made \(the answer carried no plan id this run could use\)\./);
    assert.match(line, /A new plan starts ON: THE PLAN MAY EXIST AND BE ON\./);
    assert.match(line, /exact name "测试商品乘方A" in the 商品乘方 table \(qianchuan uni-campaigns --scene overall --view product — the lists lag, so look again after a minute\)/);
    assert.match(line, /pause it by hand: qianchuan plan-switch --id <its id> --to off\./);
    assert.match(line, /Nothing was retried; do NOT create again before looking\./);
});

test('INTERRUPT without the option: while the create is in flight a signal says the plan may exist and be ON and where to find it; the hook is gone when the run is over', async () => {
    const before = hooksNow();
    const state = fresh();
    const hold = makeHold(state, 'create');
    const run = go([...flags(), ...REAL], state);
    assert.equal(await hold.arrivedWithin(), true);
    assert.equal(hooksNow(), before + 2, 'two hooks while the create is in flight: the write base\'s (which names the request) and this command\'s');
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    assert.deepEqual(ours(lines), [createInterruptLine({ name: PLAN_NAME, adId: null })]);
    assert.match(lines.find((l) => l.startsWith('[INTERRUPTED] plan-create-overall-product:')), /^\[INTERRUPTED\] plan-create-overall-product: the create request of this run was in flight: if the platform applied it, the plan EXISTS and is ON/);
    const mine = ours(lines)[0];
    assert.ok(mine.includes(`"${PLAN_NAME}"`));
    assert.ok(mine.includes('qianchuan uni-campaigns --scene overall --view product'));
    assert.ok(mine.includes('qianchuan plan-switch --id <its id> --to off'));
    assert.match(mine, /do NOT create again before looking/);
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(hooksNow(), before, 'the window is closed at the end');
});

test('INTERRUPT without the option: once the create\'s answer named the plan (the read-back is in flight), the signal gives the plan\'s own commands', async () => {
    const before = hooksNow();
    const state = fresh();
    const hold = makeHold(state, 'detail');
    const run = go([...flags(), ...REAL], state);
    assert.equal(await hold.arrivedWithin(), true);
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    assert.deepEqual(ours(lines), [createInterruptLine({ name: PLAN_NAME, adId: PLAN_ID })]);
    hold.release();
    const r = await run;
    assert.equal(r.code, 0, r.err);
    assert.equal(hooksNow(), before);
});

test('INTERRUPT without the option: after the platform REFUSED the create (nothing can exist) a signal during the lookup that follows says nothing about a plan — the window closed at the refusal', async () => {
    const before = hooksNow();
    let release;
    let arrive;
    const gate = new Promise((resolve) => { release = resolve; });
    const arrived = new Promise((resolve) => { arrive = resolve; });
    let afterCreate = false;
    let held = false;
    const override = async (req) => {
        if (req.url.pathname === P.create) afterCreate = true;
        else if (afterCreate && !held && req.url.pathname === P.list) { held = true; arrive(); await gate; }
        return undefined;
    };
    const run = go([...flags(), ...REAL], fresh({ write: 'refuse' }), { override });
    await Promise.race([arrived, new Promise((resolve) => setTimeout(resolve, 5000))]);
    assert.equal(held, true, 'the lookup by name is reading the 乘方 table after the refusal');
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    assert.deepEqual(ours(lines), []);
    release();
    const r = await run;
    assert.equal(r.code, 1);
    assert.equal(hooksNow(), before);
});

test('createInterruptLine: in flight (no id) and created (the id named): one line each, the second with the plan\'s own commands; no hook is registered by a run with --pause-after-create (the pause\'s own window speaks)', async () => {
    const inFlight = createInterruptLine({ name: PLAN_NAME, adId: null });
    const created = createInterruptLine({ name: PLAN_NAME, adId: PLAN_ID });
    for (const line of [inFlight, created]) assert.equal(line.indexOf('\n'), line.length - 1, 'one line, its only line break the last character');
    assert.match(created, new RegExp(`plan ${PLAN_ID} WAS CREATED and is ON`));
    assert.match(created, new RegExp(`qianchuan campaign-detail --id ${PLAN_ID}`));
    assert.match(created, new RegExp(`qianchuan plan-switch --id ${PLAN_ID} --to off`));
    assert.match(created, /do NOT create again/);
    const before = hooksNow();
    const state = fresh();
    const hold = makeHold(state, 'create');
    const run = go([...flags(), ...REAL, '--pause-after-create'], state);
    assert.equal(await hold.arrivedWithin(), true);
    assert.equal(hooksNow(), before + 2, 'the write base\'s hook and the pause window\'s: this command adds none of its own');
    const said = [];
    await runInterruptHooks(300, (text) => { said.push(text); });
    assert.equal(ours(said).length, 0);
    assert.equal(said.filter((l) => l.startsWith('[INTERRUPTED] --pause-after-create:')).length, 1);
    hold.release();
    await run;
    assert.equal(hooksNow(), before);
});

test('INTERRUPT without the option: a run that ends leaves no hook behind in any of the ways it can end', async () => {
    for (const mode of ['refuse', 'notsent', 'ok', 'lost', 'lost-nothing', 'wall', 'login', 'noid', 'empty']) {
        const before = hooksNow();
        await runWith(mode);
        assert.equal(hooksNow(), before, mode);
    }
});
