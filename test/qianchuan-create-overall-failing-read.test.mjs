import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import * as listings from '../src/commands/qianchuan/create-listings-overall.mjs';
import { lostConnection } from './qianchuan-write-helpers.mjs';
import {
    EXISTING_OVERALL, EXISTING_UNI, P, PATHS2, PLAN_ID, closedAll, createsOf, fresh, flags, item, makeGo, overallDetail, pausesOf, writesOf,
} from './qianchuan-create-overall-helpers.mjs';

// A READ THAT FAILS AFTER THE CREATE KEEPS WHAT THE RUN HAD FOUND. The listings after a create are read in rounds (up to 8, 87.5 s) and a closing pass (create-listings-overall.mjs readListingsPatiently); the
// rounds lived in local variables, so a read that failed in round 2..8 or in the closing pass (a platform error, a wall, the login gone, a lost connection) threw everything away: the create row stayed
// ACCEPTED_UNVERIFIED with the exit code of the failure and the ids (the write base catches the error), but `readBack` was null, `advice` empty, and a plan that an earlier round had already found gone
// raised no alarm — the operator was told "verification read failed" although the run held evidence (found by the independent review of f586adc). Now the error still passes on, unchanged (the verdict, the
// exit code 1 / 76 / 77, the ids, the pause row, the one create), and the result keeps what was read: the plan's detail, the rounds made and where the read stopped (the round or the closing pass, the
// listing, the error's CODE only), the comparison on the last read of each listing — `complete` false: the check was not finished; a plan gone from a snapshot that was complete is named and raises the
// alarm, one absent only from reads that were not complete is unconfirmed — and the advice. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const REAL = ['--execute'];
const LABELS = listings.LISTINGS.map((l) => l.label);
const PRODUCT = LABELS[0];
const UNI_PRODUCT = LABELS[2];

const rawAnswer = (req, status) => ({ __raw: { sent: true, status, responseURL: req.url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] } });
/** The ways a read fails: the code the error carries, the exit code of the run, the stop the write base records (null: none). */
const KINDS = [
    { name: 'a platform error', code: 'PLATFORM_ERROR', exit: 1, stop: null, make: () => ({ status_code: 40001, message: '服务繁忙' }) },
    { name: 'a wall (HTTP 429)', code: 'RISK_CONTROL', exit: 76, stop: 'wall', make: (req) => rawAnswer(req, 429) },
    { name: 'the login words', code: 'SESSION_EXPIRED', exit: 77, stop: 'login', make: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) },
    { name: 'a lost connection', code: 'CDP_CLOSED', exit: 1, stop: null, make: () => { throw lostConnection(); } },
];
const platformError = KINDS[0];

/** A total that is one short of the rows for every read made while a plan of the run exists: the 乘方 listing is never complete (the read goes on to its last round). */
const lagFor = (reads) => {
    let n = 0;
    return (rows, state) => (Object.keys(state.plans).length > 0 && (n += 1) <= reads ? Math.max(0, rows - 1) : rows);
};
const isOverallSummary = (req) => req.url.pathname === PATHS2.listSummary && req.body?.AdFilter?.AdlabScene === 1 && req.body.AdFilter.UniPromShopFilter?.UniPromShopView !== 2;
const isUniProduct = (req) => req.url.pathname === P.list && req.body?.Params === undefined && req.body?.uniPromShopView !== 2 && req.body?.smartBidType === 0;
/** Answers the n-th request, after the create, that `matches` with `make(req)`: a read that fails. Every other request goes to the fake. */
const failAt = (matches, n, make) => {
    let created = false;
    let reads = 0;
    return (req) => {
        if (req.url.pathname === P.create) created = true;
        if (created && matches(req)) {
            reads += 1;
            if (reads === n) return make(req);
        }
        return undefined;
    };
};
/** The platform's effect on another plan lands at the n-th read, after the create, that `matches`. */
const effectAt = (matches, n, effect) => {
    let created = false;
    let reads = 0;
    return (req, st) => {
        if (req.url.pathname === P.create) created = true;
        if (created && matches(req)) {
            reads += 1;
            if (reads === n) effect(st);
        }
        return undefined;
    };
};
const together = (...overrides) => async (req, st) => {
    for (const override of overrides) {
        const answer = await override(req, st);
        if (answer !== undefined) return answer;
    }
    return undefined;
};
const dropUni = (st) => { st.uniListed = st.uniListed.filter((x) => x.id !== EXISTING_UNI); };
const alarms = (r) => r.err.split('[OTHER_PLANS_CHANGED]').length - 1;
const adviceOf = (r) => r.json().readBack.advice.join(' | ');

/** What every failing read keeps, whatever the failure and wherever it happened: the verdict, the exit code, the ids, the way back, the one create. */
function assertKept(r, kind, { pause }) {
    const j = r.json();
    assert.equal(r.code, kind.exit, r.err);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'the create row is what the write base made of the failed read');
    assert.match(item(r).detail, kind.stop === null ? /verification read failed: \[/ : /verification read stopped \(\[/);
    assert.equal(j.created.adId, PLAN_ID);
    assert.deepEqual(Object.keys(j.wayBack), ['pause', 'delete']);
    assert.equal(createsOf(r).length, 1, 'never sent again');
    assert.equal(j.platformWrites, pause ? 2 : 1);
    assert.equal(writesOf(r).length, pause ? 2 : 1);
    assert.equal(pausesOf(r).length, pause ? 1 : 0);
    if (pause) assert.equal(item(r, 1).outcome, 'VERIFIED_SUCCESS', 'the pause went out before the read and is read back');
    if (kind.stop !== null) assert.deepEqual([j.stop.kind, j.stop.writeSent], [kind.stop, true]);
    else assert.equal(j.stop ?? null, null);
    closedAll(r);
}

// ---- the grid: every way a read fails x the second read and the last x with and without the pause -------------------------------------------------------------------------------------------------------

for (const kind of KINDS) {
    test(`${kind.name} in the 2nd read and in the 8th (the last): the verdict, the exit code ${kind.exit}, the ids and the way back are kept — and so is what the run had read: the plan's detail, the rounds, where it stopped (${kind.code}), the comparison, the advice`, async () => {
        for (const [round, rounds] of [[2, 1], [8, 7]]) {
            for (const pause of [false, true]) {
                const what = `${kind.name}, read ${round}${pause ? ', with --pause-after-create' : ''}`;
                const r = await go([...flags(), ...REAL, ...(pause ? ['--pause-after-create'] : [])], fresh({ summaryTotal: lagFor(99) }), { override: failAt(isOverallSummary, round, kind.make) });
                assertKept(r, kind, { pause });
                const rb = r.json().readBack;
                assert.notEqual(rb, null, `${what}: the result holds the read-back`);
                assert.deepEqual([rb.scene, rb.adlabScene, rb.switch], ['overall', 1, pause ? 'off' : 'on'], `${what}: the plan's detail was read before the listings`);
                const lr = rb.listingReads;
                assert.deepEqual(lr.failed, { round, closing: false, listing: PRODUCT, code: kind.code }, `${what}: where the read stopped — and the code alone`);
                assert.equal(lr.reads, rounds, `${what}: the rounds that were complete`);
                assert.equal(lr.rounds.length, rounds);
                assert.deepEqual(lr.waitsMs, listings.LISTING_LAG_WAITS_MS.slice(0, rounds), `${what}: the waits that were waited`);
                assert.deepEqual(r.waits, listings.LISTING_LAG_WAITS_MS.slice(0, rounds));
                assert.equal(lr.settled, false);
                assert.equal(lr.closing, null);
                assert.deepEqual(lr.notRead, [], 'every listing was read at least once');
                assert.deepEqual(lr.stillIncomplete.map((x) => x.listing), [PRODUCT], 'the lagging listing is still not read to its end');
                const o = rb.otherPlans;
                assert.deepEqual([o.compared, o.complete, o.missing, o.changed], [true, false, [], []], `${what}: compared on the last read of each listing, and flagged unfinished`);
                assert.deepEqual(o.added, [], `${what}: the plan this run made is not "added"`);
                assert.equal(alarms(r), 0, 'nothing was found gone: no alarm');
                assert.ok(rb.advice.length > 0, `${what}: the advice is not empty`);
                const advice = adviceOf(r);
                assert.match(advice, new RegExp(`the read of the plan listings after the create stopped in read ${round}, at ${PRODUCT.replace(/[›]/g, '.')} \\(${kind.code}\\)`));
                assert.ok(advice.includes(`qianchuan campaign-detail --id ${PLAN_ID}`), 'the plan itself');
                assert.ok(advice.includes('qianchuan uni-campaigns --scene all'), 'the plan tables');
                assert.ok(advice.includes('compare them with the baseline you took'), 'the baseline');
                assert.ok(advice.includes('do NOT create again'));
            }
        }
    });
}

// ---- what an earlier round had found is not lost ---------------------------------------------------------------------------------------------------------------------------------------------------------

test('round 1 read every listing to its end and a plan listed before the send is gone from them; the 乘方 table does not list the new plan for two reads, and round 3 fails: the plan is named as MISSING, ONE alarm is said, the check is flagged unfinished, the advice names the plan', async () => {
    for (const kind of [platformError, KINDS[1]]) {
        const r = await go([...flags(), ...REAL], fresh({ overallLag: 2 }), { override: together(effectAt(isOverallSummary, 1, dropUni), failAt(isOverallSummary, 3, kind.make)) });
        assertKept(r, kind, { pause: false });
        const rb = r.json().readBack;
        assert.deepEqual([rb.otherPlans.compared, rb.otherPlans.complete], [true, false], 'unfinished: the final reads failed');
        assert.deepEqual(rb.otherPlans.missing.map((m) => m.id), [EXISTING_UNI], 'a plan absent from a snapshot whose reads were all complete is gone, as far as the run read');
        assert.deepEqual(rb.otherPlans.unconfirmed, []);
        assert.equal(alarms(r), 1, `${kind.name}: ONE [OTHER_PLANS_CHANGED] line, said before the error passes on`);
        assert.ok(r.err.indexOf('[OTHER_PLANS_CHANGED]') >= 0 && r.err.includes(EXISTING_UNI));
        assert.deepEqual(rb.listingReads.failed, { round: 3, closing: false, listing: PRODUCT, code: kind.code });
        assert.equal(rb.listingReads.reads, 2);
        const advice = adviceOf(r);
        assert.ok(advice.includes(`qianchuan campaign-detail --id ${EXISTING_UNI}`), 'the plan that went missing is to be read');
        assert.match(advice, /listed just before the send and is not listed now/);
    }
});

test('a plan absent only from reads that were NOT complete is unconfirmed, never missing, and no alarm is said: the same scene with the 乘方 total lagging in every read', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99) }), { override: together(effectAt(isOverallSummary, 1, dropUni), failAt(isOverallSummary, 3, platformError.make)) });
    assertKept(r, platformError, { pause: false });
    const o = r.json().readBack.otherPlans;
    assert.deepEqual([o.compared, o.complete, o.missing, o.changed], [true, false, [], []]);
    assert.deepEqual(o.unconfirmed.map((m) => m.id), [EXISTING_UNI]);
    assert.equal(alarms(r), 0, 'nothing is claimed gone from rows that are not the whole list');
    assert.match(adviceOf(r), new RegExp(`plan ${EXISTING_UNI} is not among the rows that were read`));
});

// ---- the closing pass and the first round ---------------------------------------------------------------------------------------------------------------------------------------------------------------

test('the closing pass fails (the 全域 view is read again at once, and that read breaks): the record says it stopped in the closing pass at that listing, the rounds are all there, and the exit code is the failure\'s', async () => {
    for (const kind of KINDS) {
        const r = await go([...flags(), ...REAL, '--pause-after-create'], fresh({ overallLag: 2 }), { override: failAt(isUniProduct, 2, kind.make) });
        assertKept(r, kind, { pause: true });
        const rb = r.json().readBack;
        assert.deepEqual(rb.listingReads.failed, { round: null, closing: true, listing: UNI_PRODUCT, code: kind.code });
        assert.equal(rb.listingReads.reads, 3, 'the three rounds that were complete');
        assert.equal(rb.listingReads.closing, null, 'the closing pass was not finished');
        assert.equal(rb.listingReads.settled, false, 'a read that stopped is not a settled one, although its rounds had settled');
        assert.deepEqual(rb.listingReads.waitsMs, [2500, 4000], 'the pass is read at once: no wait before it');
        assert.deepEqual(r.waits, [2500, 4000]);
        assert.deepEqual([rb.otherPlans.compared, rb.otherPlans.complete], [true, false]);
        assert.match(adviceOf(r), new RegExp(`stopped in the closing pass, at ${UNI_PRODUCT.replace(/[›]/g, '.')} \\(${kind.code}\\), after 3 complete rounds`));
        assert.equal(rb.placement.inOverall, true, 'the plan was listed in the 乘方 table in the last round');
    }
});

test('the very first listing read after the create fails: the plan\'s detail and the failure are kept, nothing was compared (no listing was read after the create) and the advice says so', async () => {
    const r = await go([...flags(), ...REAL], fresh(), { override: failAt(isOverallSummary, 1, platformError.make) });
    assertKept(r, platformError, { pause: false });
    const rb = r.json().readBack;
    assert.deepEqual([rb.scene, rb.adlabScene, rb.switch], ['overall', 1, 'on']);
    assert.deepEqual(rb.listingReads.failed, { round: 1, closing: false, listing: PRODUCT, code: 'PLATFORM_ERROR' });
    assert.deepEqual([rb.listingReads.reads, rb.listingReads.rounds, rb.listingReads.notRead], [0, [], LABELS]);
    assert.equal(rb.otherPlans.compared, false);
    assert.equal(rb.placement.inOverall, false);
    assert.equal(rb.placement.overallComplete, false, 'the 乘方 listing was not read: whether it lists the plan is not known');
    assert.equal(rb.placement.uniComplete, false);
    const advice = adviceOf(r);
    assert.match(advice, /stopped in read 1, at .*\(PLATFORM_ERROR\), before any round was complete; 6 listings were not read at all/);
    assert.match(advice, /no plan listing was read after the create/);
    assert.doesNotMatch(advice, /no plan listing was read just before the send/, 'the baseline was read');
});

test('a read of the first round fails after some listings were read: the plans of the listings that were not read are unconfirmed, the others are compared, and nothing is claimed gone', async () => {
    const r = await go([...flags(), ...REAL], fresh(), { override: failAt(isUniProduct, 1, platformError.make) });
    assertKept(r, platformError, { pause: false });
    const rb = r.json().readBack;
    assert.deepEqual(rb.listingReads.notRead, LABELS.slice(2));
    assert.deepEqual([rb.otherPlans.compared, rb.otherPlans.complete, rb.otherPlans.missing, rb.otherPlans.changed], [true, false, [], []]);
    assert.ok(rb.otherPlans.unconfirmed.some((m) => m.id === EXISTING_UNI), 'a plan of an unread listing may be there: unconfirmed');
    assert.equal(alarms(r), 0);
    assert.equal(rb.placement.inOverall, true, 'the 乘方 listing was read: it lists the new plan');
    assert.equal(rb.placement.uniComplete, false);
});

test('an answer of another shape in an EARLY read stops the run at once, not after the waits: the plan fingerprints are built when a listing is read', async () => {
    // a 全域 plan whose goods hold an entry that is not a product — read in round 1 while the 乘方 total lags for every read (87.5 s of waiting would follow)
    const malformed = (st) => { st.uniListed = st.uniListed.map((x) => ({ ...x, goods: [null] })); };
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99) }), { override: effectAt(isOverallSummary, 1, malformed) });
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: \[SCHEMA_MISMATCH\].*goods\[0\] is null, not an object/);
    assert.deepEqual(r.waits, [], 'it stopped in the first round: no wait');
    const rb = r.json().readBack;
    assert.deepEqual(rb.listingReads.failed, { round: 1, closing: false, listing: UNI_PRODUCT, code: 'SCHEMA_MISMATCH' });
    assert.equal(createsOf(r).length, 1);
});

test('the record of a read that did not fail is what it was: no `failed`, no `notRead`', async () => {
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 1 }));
    const lr = r.json().readBack.listingReads;
    assert.ok(!('failed' in lr) && !('notRead' in lr));
    assert.equal(lr.settled, true);
});

test('the help says that a listing read that fails after the create keeps what was read: the error passes on, readBack holds the detail, the rounds, where it stopped (the code alone), the comparison and the advice', () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of [
        'A listing read that FAILS after the create', 'the error passes on as it is', 'readBack.listingReads.failed', 'the error\'s code and nothing else', 'notRead', 'readBack.otherPlans', 'with complete false',
        'a plan gone from a snapshot whose reads were all complete is still named', 'unconfirmed', 'not to create again', 'fingerprinted when it is read',
    ]) assert.ok(text.includes(must), `the help says: ${must}`);
});

test('the answer names an EXISTING plan (the stranger) and a read fails after the create: the advice for the stopped read does not send the operator to read the stranger plan - it says to find the plan this run made by its exact name', async () => {
    // the 乘方 total is one short in every read made while the plan this run made exists (the stranger's detail is the one stored before the run)
    const state = fresh({ write: 'stranger', summaryTotal: (rows, st) => (Object.keys(st.plans).length > 1 ? Math.max(0, rows - 1) : rows) });
    state.strangerId = EXISTING_OVERALL;
    state.plans[EXISTING_OVERALL] = overallDetail(EXISTING_OVERALL, { over: { name: '原有乘方计划甲' } });
    const r = await go([...flags(), ...REAL, '--pause-after-create'], state, { override: failAt(isOverallSummary, 2, platformError.make) });
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.json().created.adId, EXISTING_OVERALL, 'the id the answer named');
    assert.equal(createsOf(r).length, 1);
    assert.equal(r.json().wayBack, null, 'the id the answer named is not the plan this run made');
    assert.deepEqual(r.json().readBack.listingReads.failed, { round: 2, closing: false, listing: PRODUCT, code: 'PLATFORM_ERROR' });
    const stopped = r.json().readBack.advice.find((a) => a.startsWith('the read of the plan listings after the create stopped in read 2'));
    assert.ok(stopped !== undefined, adviceOf(r));
    assert.ok(stopped.includes('find the plan this run made by its exact name "测试商品乘方A" in qianchuan uni-campaigns --scene overall --view product, then qianchuan uni-campaigns --scene all'), stopped);
    assert.ok(stopped.includes('compare them with the baseline you took'), stopped);
    assert.ok(stopped.endsWith('do NOT create again'), stopped);
    assert.ok(!stopped.includes(`campaign-detail --id ${EXISTING_OVERALL}`), 'not to the stranger plan');
});

// ---- SV1, SV2 (the safety verification of caba128): what the words of a STOPPED read count and claim ------------------------------------------------------------------------------------------------

test('SV1: a read that fails in the MIDDLE of a round counts the reads that round had already made - the 乘方 listing was read twice, and the words and overallReads say so', async () => {
    // round 1 reads all six; the 乘方 total and the 全域 商品自选 total each lag for 3 reads, so round 2 re-reads those two - the 乘方 one first, then the 全域 one, whose read fails
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(3), uniTotal: lagFor(3) }), { override: failAt(isUniProduct, 2, platformError.make) });
    assertKept(r, platformError, { pause: false });
    const rb = r.json().readBack;
    const lr = rb.listingReads;
    assert.deepEqual([lr.reads, lr.rounds.length], [1, 1], 'the rounds that were complete are still one');
    assert.deepEqual(lr.failed, { round: 2, closing: false, listing: UNI_PRODUCT, code: 'PLATFORM_ERROR' });
    assert.deepEqual(lr.partialListings, [PRODUCT], 'the listing that was read in the round that failed, before the failure');
    assert.equal(rb.placement.overallReads, 2, 'the 乘方 listing was read in round 1 and in round 2');
    const words = rb.advice.map((a) => a.match(/the plan listings were read \([^)]*\)/)?.[0]).find((x) => x !== undefined);
    assert.equal(words, `the plan listings were read (${PRODUCT} twice, the other 5 listings once)`, adviceOf(r));
    // nothing changes for a read that fails in the first listing of a round: no listing was read in it
    const first = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(3) }), { override: failAt(isOverallSummary, 2, platformError.make) });
    assert.deepEqual(first.json().readBack.listingReads.partialListings, [], 'the failing read was the first of its round');
    assert.equal(first.json().readBack.placement.overallReads, 1);
    // the closing pass that fails after some of its listings were read
    const closing = await go([...flags(), ...REAL], fresh({ overallLag: 2 }), { override: failAt(isUniProduct, 2, platformError.make) });
    const cl = closing.json().readBack.listingReads;
    assert.deepEqual(cl.failed, { round: null, closing: true, listing: UNI_PRODUCT, code: 'PLATFORM_ERROR' });
    assert.deepEqual(cl.partialListings, [LABELS[1]], 'the closing pass read the 乘方 全店托管 view before the 全域 view failed');
});

test('SV2: a stopped read says what it knows - it does not claim the lag was waited out, nor that listings were not read to their end when every one was read complete, and it does not say "could not be seen" next to a plan it names as missing', async () => {
    for (const deleted of [false, true]) {
        // all six listings are complete in round 1, the 乘方 table does not list the new plan yet; the second read of the 乘方 listing fails (the plan of the 全域 table is deleted at the first, if `deleted`)
        const r = await go([...flags(), ...REAL], fresh({ overallLag: 3 }), { override: together(...(deleted ? [effectAt(isOverallSummary, 1, dropUni)] : []), failAt(isOverallSummary, 2, platformError.make)) });
        assertKept(r, platformError, { pause: false });
        const rb = r.json().readBack;
        assert.deepEqual(rb.listingReads.stillIncomplete, [], 'every listing was complete at its last read');
        const advice = adviceOf(r);
        const what = `plan deleted: ${deleted}`;
        assert.ok(!advice.includes('after waiting out the platform\'s lag'), `${what}: the lag was not waited out - ${advice}`);
        assert.ok(advice.includes(`the 商品乘方 table does not list plan ${PLAN_ID} (its last read, before the read stopped, was complete; the lag was not waited out)`), `${what}: ${advice}`);
        assert.ok(!advice.includes('were not all read to their end'), `${what}: every listing was read to its end - ${advice}`);
        assert.ok(!advice.includes('could not be seen'), what);
        assert.ok(advice.includes('the check of the other plans was not finished (the read stopped), so what the platform did to them after the reads made before it is not known'), `${what}: ${advice}`);
        assert.equal(rb.otherPlans.missing.length, deleted ? 1 : 0);
        if (deleted) {
            assert.ok(advice.includes(`plan ${EXISTING_UNI} was listed just before the send and is not listed now`), 'the missing plan is named');
            assert.ok(advice.includes('(the plans named above are as those reads showed them)'), advice);
        } else {
            assert.ok(!advice.includes('named above'), 'nothing is named above');
        }
    }
});

test('SV2: a stopped read that left a listing really open (or never read) still says that listings were not read to their end', async () => {
    const lag = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99) }), { override: failAt(isOverallSummary, 3, platformError.make) });
    assert.ok(adviceOf(lag).includes('the plan listings were not all read to their end'), 'the 乘方 listing was still open');
    const first = await go([...flags(), ...REAL], fresh(), { override: failAt(isOverallSummary, 1, platformError.make) });
    assert.ok(adviceOf(first).includes('no plan listing was read after the create'), 'nothing was read: that is said');
    // some listings were read complete and the rest never read: "not all read" is true of the rest
    const partial = await go([...flags(), ...REAL], fresh(), { override: failAt(isUniProduct, 1, platformError.make) });
    assert.deepEqual(partial.json().readBack.listingReads.stillIncomplete, [], 'the listings that were read are complete');
    assert.ok(adviceOf(partial).includes('the plan listings were not all read to their end'), adviceOf(partial));
    assert.ok(!adviceOf(partial).includes('the check of the other plans was not finished'), 'the listings that were never read are not "a check that was not finished"');
});

test('the help of the command says what a stopped read keeps: the complete rounds (reads, rounds) and the part of the round that failed (partialListings)', () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of ['partialListings: the listings read in the round, or the closing read, that failed, before it failed', 'reads and rounds count the complete rounds only']) assert.ok(text.includes(must), `the help says: ${must}`);
});
