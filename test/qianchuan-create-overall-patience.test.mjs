import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import * as listings from '../src/commands/qianchuan/create-listings-overall.mjs';
import { readPlacement } from '../src/commands/qianchuan/create-readback-overall.mjs';
import { READ_BACK_WAITS_MS } from '../src/commands/qianchuan/read-back.mjs';
import { SITES } from '../src/sites.mjs';
import {
    AAVID, CREATE, DETAIL, EXISTING_OVERALL, EXISTING_OVERALL_2, EXISTING_UNI, GFVERSION, LIST, OP, OP_PATH, P, PLAN_ID, SIX_LISTINGS, SUMMARY, closedAll, createsOf, fresh, flags, item, makeGo, overallDetail,
    pageFactory, platform, writesOf,
} from './qianchuan-create-overall-helpers.mjs';

// THE LISTINGS AFTER A CREATE ARE READ PATIENTLY — the totals too. The first real run of plan-create-overall-product (2026-10-10) was judged ACCEPTED_UNVERIFIED although everything was right: the 商品乘方
// table, read once right after the create, returned the rows with the new plan and a TOTAL that did not count it yet (rows N+1, total N), so the listing was "not read to its end" (rows and total disagree)
// and the comparison with the plans listed before the send could not say that nothing was missing. The platform's total lagged behind its rows for longer than the shared waits (an independent read 16 s
// later still disagreed; one 60 s after the create agreed). The listings after the create are therefore read again — only the ones that are not read to their end, reads only, the create is never
// repeated — after the waits of LISTING_LAG_WAITS_MS (the shared 2.5, 4 and 6 s and four of this read-back's own: 10, 15, 20 and 30 s), until every one is complete or the waits are used up; the comparison
// is made on that last read — after a closing read of every listing the last round did not read (test/qianchuan-create-overall-closing.test.mjs) — and a listing that is still incomplete then is ACCEPTED_UNVERIFIED
// with the reads said (how many, how long, which listing, how many rows of which total). Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const REAL = ['--execute'];
const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };
const DAY = '2026-10-10';
const PRODUCT = listings.LISTINGS[0].label;
const UNI_PRODUCT = listings.LISTINGS[2].label;
const ALL_LABELS = listings.LISTINGS.map((l) => l.label);
/** The waits of this read-back, in ms: the shared three and four of its own. */
const LONG_WAITS = [2500, 4000, 6000, 10000, 15000, 20000, 30000];

/** A total that is one short of the rows for the first `reads` reads made while a plan of the run exists (the platform's total lagging behind its rows after a create). */
const lagFor = (reads) => {
    let n = 0;
    return (rows, state) => (Object.keys(state.plans).length > 0 && (n += 1) <= reads ? rows - 1 : rows);
};
const setup = (state) => {
    const factory = pageFactory(platform(state));
    return { state, factory, t: factory.make(SITES.qianchuan) };
};
const made = (state) => { state.plans[PLAN_ID] = overallDetail(PLAN_ID); return state; };
const ok = (data) => ({ status_code: 0, message: 'success', data });
const sentOf = (factory) => factory.sent.map((s) => `${s.method} ${s.path}`);
const waitsOf = () => { const waits = []; return { waits, pause: async (ms) => { waits.push(ms); } }; };

// ---- the read of the six listings, patiently ------------------------------------------------------------------------------------------------------------------------------------------------

test('readPlacement: a 乘方 listing that returns the rows with the new plan and a total that does not count it yet is NOT complete — it is read again after the wait, alone, and the complete read is the answer', async () => {
    const { waits, pause } = waitsOf();
    const { t, factory } = setup(made(fresh({ summaryTotal: lagFor(1) })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual(waits, [2500], 'the shared first wait, through the pause that was given');
    assert.deepEqual([placement.inOverall, placement.overallComplete, placement.overallReads, placement.overallTotal], [true, true, 2, 3]);
    assert.equal(placement.snapshot.complete, true, 'the snapshot the comparison uses is the complete read');
    assert.equal(placement.snapshot.listings[0].total, 3);
    assert.deepEqual(sentOf(factory), [...SIX_LISTINGS, SUMMARY, LIST, ...SIX_LISTINGS.slice(2)], 'the six listings once, the 乘方 listing alone (its total, then its page), then the closing read of the five the last round did not read');
    assert.deepEqual(placement.listingReads, {
        reads: 2, waitsMs: [2500], waitedSeconds: 2.5, settled: true,
        rounds: [
            { read: 1, listings: ALL_LABELS, incomplete: [{ listing: PRODUCT, rows: 3, total: 2 }], planListed: true },
            { read: 2, listings: [PRODUCT], incomplete: [], planListed: true },
        ],
        closing: { listings: ALL_LABELS.slice(1), incomplete: [], planListed: true },
        stillIncomplete: [],
    });
});

test('readPlacement: a total that never catches up is read again after every wait of the schedule (2.5, 4, 6, 10, 15, 20, 30 s) and then the read stays incomplete — said with the reads, never guessed complete', async () => {
    const { waits, pause } = waitsOf();
    const { t, factory } = setup(made(fresh({ summaryTotal: lagFor(99) })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual(waits, LONG_WAITS);
    assert.deepEqual([placement.inOverall, placement.overallComplete, placement.overallReads], [true, false, 8], 'the plan is among the rows, the listing is not complete');
    assert.equal(placement.snapshot.complete, false);
    assert.equal(sentOf(factory).length, SIX_LISTINGS.length + 7 * 2 + 6, 'seven more reads of the 乘方 listing alone, then the closing read of the other five, nothing else');
    const record = placement.listingReads;
    assert.deepEqual([record.reads, record.waitsMs, record.waitedSeconds, record.settled], [8, LONG_WAITS, 87.5, false]);
    assert.deepEqual(record.closing, { listings: ALL_LABELS.slice(1), incomplete: [], planListed: true });
    assert.deepEqual(record.stillIncomplete, [{ listing: PRODUCT, rows: 3, total: 2 }]);
    assert.equal(record.rounds.length, 8);
    record.rounds.forEach((round, i) => {
        assert.equal(round.read, i + 1);
        assert.deepEqual(round.listings, i === 0 ? ALL_LABELS : [PRODUCT], `read ${i + 1}: which listings were read`);
        assert.deepEqual(round.incomplete, [{ listing: PRODUCT, rows: 3, total: 2 }], `read ${i + 1}: which was incomplete`);
    });
});

test('readPlacement: the patience is for EVERY listing — a 全域 listing whose total lags is read again too, alone, and the other five are read once more, in the closing read', async () => {
    const { waits, pause } = waitsOf();
    const { t, factory } = setup(made(fresh({ uniTotal: lagFor(2) })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual(waits, [2500, 4000]);
    assert.equal(placement.uniComplete, true);
    assert.deepEqual(placement.inUni, []);
    assert.deepEqual(sentOf(factory), [...SIX_LISTINGS, LIST, LIST, SUMMARY, LIST, SUMMARY, LIST, LIST, LIST, LIST], 'that 全域 view is asked twice more (its total is in its own answer); the other five are read once more in the closing read');
    assert.deepEqual(placement.listingReads.rounds.map((r) => [r.read, r.listings, r.incomplete]), [
        [1, ALL_LABELS, [{ listing: UNI_PRODUCT, rows: 1, total: 0 }]],
        [2, [UNI_PRODUCT], [{ listing: UNI_PRODUCT, rows: 1, total: 0 }]],
        [3, [UNI_PRODUCT], []],
    ]);
    assert.deepEqual(placement.listingReads.closing, { listings: ALL_LABELS.filter((label) => label !== UNI_PRODUCT), incomplete: [], planListed: true }, 'the listings the last round did not read, in LISTINGS order');
    assert.equal(placement.overallReads, 2, 'the 乘方 listing was read in the first round (complete) and in the closing read');
    assert.equal(placement.snapshot.complete, true);
});

test('readPlacement: listings that are complete at the first read are read once, as before — one round, no wait, nothing to say', async () => {
    const { waits, pause } = waitsOf();
    const { t, factory } = setup(made(fresh()));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual(waits, []);
    assert.deepEqual(sentOf(factory), SIX_LISTINGS);
    assert.deepEqual(placement.listingReads, {
        reads: 1, waitsMs: [], waitedSeconds: 0, settled: true, rounds: [{ read: 1, listings: ALL_LABELS, incomplete: [], planListed: true }], closing: null, stillIncomplete: [],
    });
});

// A plan that the 乘方 table does not list yet is waited for with the SAME full schedule as a listing that is not complete (2.5, 4, 6, 10, 15, 20 and 30 s: 8 reads, 87.5 s). It was waited for with the shared three waits
// only (four reads, 12.5 s) while every listing was complete, until the third real create (2026-10-12, docs/VALIDATION.md section 58: the first real batch of 乘方 plans, target 1): the create was accepted, the 乘方
// 商品自选 listing was read four times over 12.5 s, complete each time (72 rows of 72), without the new plan in any read, so the row ended ACCEPTED_UNVERIFIED and the batch stopped at target 1; an independent
// read about half a minute after the create still did not list the plan, one about a minute after it did (73 rows against a total of 72 — the lag of the total, as in sections 49 and 51). The ROW can come later than 12.5 s.

test('readPlacement: a plan the 乘方 table does not list is waited for with the WHOLE schedule — 2.5, 4, 6, 10, 15, 20 and 30 s, 8 reads — when every listing is complete: the waits used up, the plan not listed, the read stays unsettled', async () => {
    const { waits, pause } = waitsOf();
    const { t, factory } = setup(made(fresh({ overallLag: 99 })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual(waits, LONG_WAITS);
    assert.deepEqual([placement.inOverall, placement.overallComplete, placement.overallReads], [false, true, 8]);
    assert.equal(sentOf(factory).length, SIX_LISTINGS.length + 7 * 2 + 6, 'seven more reads of the 乘方 listing alone, then the closing read of the other five, nothing else');
    const record = placement.listingReads;
    assert.deepEqual([record.reads, record.waitsMs, record.waitedSeconds, record.settled, record.stillIncomplete], [8, LONG_WAITS, 87.5, false, []]);
    assert.deepEqual(record.closing, { listings: ALL_LABELS.slice(1), incomplete: [], planListed: false });
    assert.deepEqual(record.rounds.map((r) => [r.listings.length, r.incomplete.length, r.planListed]), [[6, 0, false], ...Array.from({ length: 7 }, () => [1, 0, false])]);
});

test('readPlacement: a plan the 乘方 table lists only from its SIXTH read on, every listing complete all along (the real create of 2026-10-12: the row came between 30 and 60 s) — five waits, then settled, then the closing read of the other five listings', async () => {
    const { waits, pause } = waitsOf();
    const { t, factory } = setup(made(fresh({ overallLag: 5 })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual(waits, LONG_WAITS.slice(0, 5));
    assert.deepEqual([placement.inOverall, placement.overallComplete, placement.overallReads, placement.snapshot.complete], [true, true, 6, true]);
    assert.deepEqual(sentOf(factory), [...SIX_LISTINGS, ...Array.from({ length: 5 }, () => [SUMMARY, LIST]).flat(), ...SIX_LISTINGS.slice(2)], 'the six listings, the 乘方 listing alone five more times, the closing read of the other five');
    assert.deepEqual(placement.listingReads, {
        reads: 6, waitsMs: LONG_WAITS.slice(0, 5), waitedSeconds: 37.5, settled: true,
        rounds: [
            { read: 1, listings: ALL_LABELS, incomplete: [], planListed: false },
            ...[2, 3, 4, 5].map((read) => ({ read, listings: [PRODUCT], incomplete: [], planListed: false })),
            { read: 6, listings: [PRODUCT], incomplete: [], planListed: true },
        ],
        closing: { listings: ALL_LABELS.slice(1), incomplete: [], planListed: true },
        stillIncomplete: [],
    });
});

test('readPlacement: a plan the 乘方 table lists from its FOURTH read on is waited for too (it was the last read of the old rule: three waits) — and one it lists at the fifth read ends the waiting there', async () => {
    for (const [lag, reads] of [[3, 4], [4, 5]]) {
        const { waits, pause } = waitsOf();
        const { t } = setup(made(fresh({ overallLag: lag })));
        const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
        assert.deepEqual(waits, LONG_WAITS.slice(0, reads - 1), `listed at read ${reads}`);
        assert.deepEqual([placement.inOverall, placement.listingReads.reads, placement.listingReads.settled], [true, reads, true], `listed at read ${reads}`);
    }
});

test('readPlacement: a plan that is not listed yet AND a total that lags are both waited for — past the fourth read, until the listing is complete and lists the plan', async () => {
    // (the first read lacks the plan; the total is one short for the first five reads: nothing is settled before the sixth)
    const { waits, pause } = waitsOf();
    const { t } = setup(made(fresh({ overallLag: 1, summaryTotal: lagFor(5) })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual(waits, [2500, 4000, 6000, 10000, 15000]);
    assert.deepEqual([placement.inOverall, placement.overallComplete, placement.listingReads.settled, placement.listingReads.reads], [true, true, true, 6]);
});

test('readPlacement: the schedule can be given (waits) — the command\'s own is LISTING_LAG_WAITS_MS, the shared three and four more — and the record says what was waited', async () => {
    assert.deepEqual([...listings.LISTING_LAG_WAITS_MS], LONG_WAITS);
    assert.deepEqual([...listings.LISTING_LAG_WAITS_MS.slice(0, READ_BACK_WAITS_MS.length)], [...READ_BACK_WAITS_MS], 'the first three are the shared waits');
    const { waits, pause } = waitsOf();
    const { t } = setup(made(fresh({ summaryTotal: lagFor(99) })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause, waits: [100, 200] });
    assert.deepEqual(waits, [100, 200]);
    assert.deepEqual([placement.listingReads.reads, placement.listingReads.waitsMs, placement.listingReads.waitedSeconds], [3, [100, 200], 0.3]);
});

test('readPlacement looks at ALL FOUR 全域 listings for the plan and for completeness, each by its own label — a plan listed in the 全店托管 views or the 放量 views is found there, and a listing of the 全店托管 views that is not complete makes the 全域 views incomplete (the first two alone are not the answer)', async () => {
    const places = [
        [2, 'uni:product:custom', (st, row) => st.uniListed.push(row)],
        [3, 'uni:product:nobid', (st, row) => st.uniListed.push({ ...row, smartBidType: 7 })],
        [4, 'uni:shop:custom', (st, row) => st.uniListedShop.push(row)],
        [5, 'uni:shop:nobid', (st, row) => st.uniListedShop.push({ ...row, smartBidType: 7 })],
    ];
    for (const [at, key, put] of places) {
        const state = made(fresh({ placement: 'none' }));
        put(state, { id: PLAN_ID, name: '测试商品乘方A' });
        const { t } = setup(state);
        const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause: async () => {} });
        assert.equal(listings.LISTINGS[at].key, key);
        assert.deepEqual([placement.inOverall, placement.inUni, placement.uniComplete, placement.uniTotals.length], [false, [listings.LISTINGS[at].label], true, 4], key);
    }
    // a listing of the 全店托管 views that stops short: the 全域 views are not read to their end, and the patience re-reads that listing alone
    const { waits, pause } = waitsOf();
    const state = made(fresh({ placement: 'none' }));
    const short = ok({ adInfos: [], adGoodsMap: {}, adStatsMap: {}, pagination: { page: 1, pageSize: 100, totalNum: '5' }, moduleErrors: {}, sessionId: 's' });
    state.listAnswer = (kind, body) => (kind === 'uni' && body.uniPromShopView === 2 && body.smartBidType === 7 ? short : undefined);
    const { t } = setup(state);
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause });
    assert.deepEqual([placement.uniComplete, placement.inUni], [false, []]);
    assert.deepEqual(placement.listingReads.stillIncomplete, [{ listing: listings.LISTINGS[5].label, rows: 0, total: 5 }]);
    assert.deepEqual(waits, LONG_WAITS, 'it is waited for like any listing that is not complete');
});

// ---- the words ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('incompleteWords says a listing that returned MORE rows than its total as that — "3 rows read, more than its total of 2" — and the others as before; lagWords names the platform\'s lag for it', () => {
    const listing = (key, rows, total, over = {}) => ({ key, label: listings.LISTINGS.find((l) => l.key === key).label, total, rows, complete: false, plans: [], ...over });
    const snap = (...ls) => ({ complete: false, planCount: 0, listings: ls });
    const over = snap(listing('overall:product', 3, 2));
    assert.equal(listings.incompleteWords(over, 'just before the send'), `the plan listings were not all read to their end just before the send: ${PRODUCT} (3 rows read, more than its total of 2)`);
    const short = snap(listing('overall:product', 2, 5), listing('uni:shop:nobid', 0, null));
    assert.match(listings.incompleteWords(short, 'after the create'), /\(2 of 5 rows\), .*\(0 rows read, no total given\)$/);
    assert.match(listings.lagWords(over), /^a total smaller than the rows read is the platform's lag after a recent write: this tool does not take such a list for complete — run again in a minute$/);
    assert.equal(listings.lagWords(short), null, 'rows fewer than the total are not that lag');
    assert.equal(listings.lagWords({ complete: true, planCount: 0, listings: [] }), null);
});

test('stillOpenWords: after how many reads and how long, which listings were still not read to their end and how many rows of which total — and the lag sentence when a total was smaller than its rows', () => {
    // the rounds of a run that waited to the end: the first round read all six, the seven after it only the open listing, the closing read the other five
    const rounds = [{ listings: ALL_LABELS }, ...Array.from({ length: 7 }, () => ({ listings: [PRODUCT] }))];
    const record = (stillIncomplete, over = {}) => ({
        reads: 8, waitsMs: LONG_WAITS, waitedSeconds: 87.5, settled: false, rounds, closing: { listings: ALL_LABELS.slice(1) }, stillIncomplete, ...over,
    });
    const counts = `(${PRODUCT} 8 times, the other 5 listings twice)`;
    assert.equal(
        listings.stillOpenWords(record([{ listing: PRODUCT, rows: 3, total: 2 }])),
        `after the create the plan listings were read ${counts} over 87.5 seconds of waiting, and ${PRODUCT} (3 rows read, more than its total of 2) was still not read to its end — a total smaller than the rows read is the platform's lag after a create (this tool does not take such a list for complete)`,
    );
    assert.equal(
        listings.stillOpenWords(record([{ listing: PRODUCT, rows: 1, total: 5 }, { listing: UNI_PRODUCT, rows: 0, total: null }])),
        `after the create the plan listings were read ${counts} over 87.5 seconds of waiting, and ${PRODUCT} (1 of 5 rows) and ${UNI_PRODUCT} (0 rows read, no total given) were still not read to their end`,
    );
    assert.equal(listings.stillOpenWords(record([])), null, 'nothing is open: nothing to say');
    assert.equal(listings.stillOpenWords(undefined), null);
    assert.equal(listings.stillOpenWords(null), null);
});

// ---- the command ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('THE FIRST REAL RUN: a 乘方 total that lags for one read is waited out — VERIFIED_SUCCESS, the two reads recorded, the wait through the run\'s own sleep, ONE create and no other write', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(1) }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.equal(createsOf(r).length, 1, 'the create is never repeated while the lists are read again');
    assert.equal(writesOf(r).length, 1, 'no write but the create');
    const after = r.seen.slice(r.seen.lastIndexOf(CREATE) + 1);
    assert.deepEqual(after, [DETAIL, ...SIX_LISTINGS, SUMMARY, LIST, ...SIX_LISTINGS.slice(2)], 'the detail, the six listings, the 乘方 listing again, then the closing read of the other five');
    const readBack = r.json().readBack;
    assert.deepEqual(readBack.listingReads, {
        reads: 2, waitsMs: [2500], waitedSeconds: 2.5, settled: true,
        rounds: [
            { read: 1, listings: ALL_LABELS, incomplete: [{ listing: PRODUCT, rows: 3, total: 2 }], planListed: true },
            { read: 2, listings: [PRODUCT], incomplete: [], planListed: true },
        ],
        closing: { listings: ALL_LABELS.slice(1), incomplete: [], planListed: true },
        stillIncomplete: [],
    });
    assert.deepEqual([readBack.placement.overallComplete, readBack.placement.overallReads], [true, 2]);
    assert.deepEqual(readBack.otherPlans, {
        compared: true, complete: true, missing: [], unconfirmed: [], changed: [], added: [], before: { planCount: 3, complete: true }, after: { planCount: 4, complete: true },
    });
    assert.deepEqual(readBack.advice, []);
    assert.doesNotMatch(r.err, /its read-back is going on/, 'the long wait is not announced: the shared waits sufficed');
    closedAll(r);
});

test('the same with --pause-after-create: the pause is the only other write, sent before the read-back, and the listings are waited for after it — both rows VERIFIED_SUCCESS', async () => {
    const r = await go([...flags(), ...REAL, '--pause-after-create'], fresh({ summaryTotal: lagFor(1) }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, 0).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, 1).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(writesOf(r).map((w) => w.path), [P.create, OP_PATH], 'the create, then the pause: no other write');
    assert.equal(r.seen.filter((x) => x === OP).length, 1, 'one pause');
    assert.deepEqual(r.waits, [2500]);
    assert.equal(r.json().readBack.listingReads.reads, 2);
});

test('a 全域 listing that lags is waited out at the command level too — VERIFIED_SUCCESS, the 全域 view read again alone', async () => {
    const r = await go([...flags(), ...REAL], fresh({ uniTotal: lagFor(1) }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().readBack.listingReads.rounds.map((x) => x.listings.length), [6, 1]);
    assert.equal(writesOf(r).length, 1);
});

test('a total that never catches up: ACCEPTED_UNVERIFIED, exit 1, never a success even though every plan listed before the send is among the rows — the reads, the seconds and the listing are said (detail, advice, result); the long wait is announced ONCE, before it; one create', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99) }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.waits, LONG_WAITS, 'every wait went through the run\'s sleep');
    assert.equal(createsOf(r).length, 1);
    assert.equal(writesOf(r).length, 1);
    const readBack = r.json().readBack;
    assert.deepEqual([readBack.listingReads.reads, readBack.listingReads.waitedSeconds, readBack.listingReads.settled], [8, 87.5, false]);
    assert.deepEqual(readBack.listingReads.stillIncomplete, [{ listing: PRODUCT, rows: 3, total: 2 }]);
    assert.deepEqual(readBack.listingReads.rounds.map((x) => x.listings.length), [6, 1, 1, 1, 1, 1, 1, 1]);
    assert.deepEqual(
        [readBack.otherPlans.compared, readBack.otherPlans.complete, readBack.otherPlans.missing, readBack.otherPlans.unconfirmed, readBack.otherPlans.changed],
        [true, false, [], [], []],
        'nothing is claimed missing from rows that are not the whole list — and nothing is claimed present either: the comparison is incomplete',
    );
    assert.deepEqual([readBack.placement.inOverall, readBack.placement.overallComplete, readBack.placement.overallReads], [true, false, 8]);
    const said = `after the create the plan listings were read (${PRODUCT} 8 times, the other 5 listings twice) over 87.5 seconds of waiting, and ${PRODUCT} (3 rows read, more than its total of 2) was still not read to its end`;
    assert.ok(item(r).detail.includes(`otherPlans: requested every plan listed just before the send is still listed, unchanged, in its table, read the listings were not all read to their end, so a plan that went missing could not be seen; ${said}`), item(r).detail);
    assert.ok(readBack.advice.some((a) => a.includes(`(before the send or after the create), so a plan that went missing could not be seen; ${said}`) && /the platform's lag after a create/.test(a)
        && /: read qianchuan uni-campaigns --scene all again in a minute and compare it with the baseline you took$/.test(a)), readBack.advice.join(' | '));
    const note = /note: the create was answered \(the answer names plan 1000000000000000099\) and its read-back is going on: after 4 reads \(12\.5 seconds of waiting\) the plan listings are still not all read to their end — the platform's totals lag behind its rows after a create\. Reading on — reads only, the create is not sent again: at most 4 more reads and 75 seconds more of waiting, 87\.5 seconds in all; so far /;
    assert.match(r.err, note);
    assert.equal(r.err.split('its read-back is going on').length - 1, 1, 'said once');
    // before the wait it announces — the fourth — and not before the shared ones: the stderr at the requests of the fourth read has not got it, the one at the fifth has
    const at = r.stderrAt.findIndex(([what]) => what === CREATE);
    const readAt = (n) => r.stderrAt[at + 1 + 1 + SIX_LISTINGS.length + (n - 2) * 2][1]; // (the detail, the six listings, then two requests per later read)
    assert.doesNotMatch(readAt(4), /its read-back is going on/);
    assert.match(readAt(5), /its read-back is going on/);
    closedAll(r);
});

test('THE THIRD REAL CREATE (2026-10-12, section 58): every listing complete, the new plan in none of the first five reads of the 乘方 table — it is waited for (2.5, 4, 6, 10 and 15 s), then listed: VERIFIED_SUCCESS, the reads recorded, ONE create and no other write; the long wait is announced once and says what it waits for', async () => {
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 5 }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, LONG_WAITS.slice(0, 5));
    assert.equal(createsOf(r).length, 1, 'the create is never repeated while the table is read again');
    assert.equal(writesOf(r).length, 1, 'no write but the create');
    const readBack = r.json().readBack;
    assert.deepEqual(
        [readBack.listingReads.reads, readBack.listingReads.waitsMs, readBack.listingReads.waitedSeconds, readBack.listingReads.settled, readBack.listingReads.stillIncomplete],
        [6, LONG_WAITS.slice(0, 5), 37.5, true, []],
    );
    assert.deepEqual(readBack.listingReads.rounds.map((x) => [x.listings.length, x.planListed]), [[6, false], [1, false], [1, false], [1, false], [1, false], [1, true]]);
    assert.deepEqual(readBack.listingReads.closing, { listings: ALL_LABELS.slice(1), incomplete: [], planListed: true });
    assert.deepEqual([readBack.placement.inOverall, readBack.placement.overallComplete, readBack.placement.overallReads], [true, true, 6]);
    assert.deepEqual(readBack.otherPlans, {
        compared: true, complete: true, missing: [], unconfirmed: [], changed: [], added: [], before: { planCount: 3, complete: true }, after: { planCount: 4, complete: true },
    });
    assert.deepEqual(readBack.advice, []);
    const after = r.seen.slice(r.seen.lastIndexOf(CREATE) + 1);
    assert.deepEqual(after, [DETAIL, ...SIX_LISTINGS, ...Array.from({ length: 5 }, () => [SUMMARY, LIST]).flat(), ...SIX_LISTINGS.slice(2)], 'the detail, the six listings, the 乘方 listing five more times, the closing read of the other five');
    assert.equal(r.err.split('its read-back is going on').length - 1, 1, 'the long wait is announced once');
    assert.match(r.err, new RegExp(`its read-back is going on: after 4 reads \\(12\\.5 seconds of waiting\\) the 商品乘方 table still does not list plan ${PLAN_ID}, although every plan listing was read to its end`));
    closedAll(r);
});

test('a plan that no read of the 乘方 table ever lists, every listing complete: the waits are used up — ACCEPTED_UNVERIFIED after 8 reads and 87.5 seconds (the record says so), exit 1, ONE create and no other write, the advice to read the table again', async () => {
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 99 }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.waits, LONG_WAITS, 'every wait of the schedule went through the run\'s sleep');
    assert.equal(createsOf(r).length, 1, 'the create POST is counted once');
    assert.equal(writesOf(r).length, 1);
    const readBack = r.json().readBack;
    assert.deepEqual(
        [readBack.listingReads.reads, readBack.listingReads.waitsMs, readBack.listingReads.waitedSeconds, readBack.listingReads.settled, readBack.listingReads.stillIncomplete],
        [8, LONG_WAITS, 87.5, false, []],
    );
    assert.deepEqual(readBack.listingReads.rounds.map((x) => [x.listings.length, x.planListed]), [[6, false], ...Array.from({ length: 7 }, () => [1, false])]);
    assert.deepEqual(readBack.listingReads.closing, { listings: ALL_LABELS.slice(1), incomplete: [], planListed: false });
    assert.deepEqual([readBack.placement.inOverall, readBack.placement.overallComplete, readBack.placement.overallReads], [false, true, 8]);
    assert.match(item(r).detail, /placement: requested .*, read not listed in the 商品乘方 table \(the listing was read to its end\); in none of the four 全域 views/);
    assert.match(readBack.advice.join(' '), new RegExp(`does not list plan ${PLAN_ID}.*uni-campaigns --scene overall --view product again`));
    assert.deepEqual(
        [readBack.otherPlans.compared, readBack.otherPlans.complete, readBack.otherPlans.missing, readBack.otherPlans.changed],
        [true, true, [], []],
        'the other plans were compared on complete reads: none is gone',
    );
    assert.equal(r.err.split('its read-back is going on').length - 1, 1, 'the long wait is announced once');
    closedAll(r);
});

test('a plan the 乘方 table lists at the FIRST read changes nothing: one round, no wait, no closing read, no announcement — VERIFIED_SUCCESS, one create', async () => {
    const r = await go([...flags(), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, []);
    assert.deepEqual(r.seen.slice(r.seen.lastIndexOf(CREATE) + 1), [DETAIL, ...SIX_LISTINGS]);
    assert.deepEqual(r.json().readBack.listingReads, {
        reads: 1, waitsMs: [], waitedSeconds: 0, settled: true, rounds: [{ read: 1, listings: ALL_LABELS, incomplete: [], planListed: true }], closing: null, stillIncomplete: [],
    });
    assert.equal(createsOf(r).length, 1);
    assert.doesNotMatch(r.err, /its read-back is going on/);
    closedAll(r);
});

test('NEVER conclude "nothing missing" from an incomplete listing: a plan that went away is claimed gone only on a COMPLETE read — the first read (incomplete) names nobody, the read that completes names the plan, one alarm, not a success', async () => {
    const afterCreate = (st) => { st.overallListed = st.overallListed.filter((row) => row.id !== EXISTING_OVERALL); };
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(1), afterCreate }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.waits, [2500]);
    const o = r.json().readBack.otherPlans;
    assert.deepEqual([o.compared, o.complete, o.missing.map((m) => m.id), o.unconfirmed, o.changed], [true, true, [EXISTING_OVERALL], [], []]);
    assert.equal(r.err.split('[OTHER_PLANS_CHANGED]').length - 1, 1, 'one alarm, said once the comparison was made on the complete read');
    assert.match(item(r).detail, new RegExp(`otherPlans: requested .*, read 1 plan listed just before the send is not listed now: ${EXISTING_OVERALL}`));
    assert.equal(createsOf(r).length, 1);
    assert.equal(writesOf(r).length, 1);
    // the same plan, but the total never catches up: it is "unconfirmed" (not among the rows read), never "missing", and no alarm is raised for what was not seen
    const never = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99), afterCreate }));
    assert.equal(item(never).outcome, 'ACCEPTED_UNVERIFIED');
    const n = never.json().readBack.otherPlans;
    assert.deepEqual([n.complete, n.missing, n.unconfirmed.map((m) => m.id)], [false, [], [EXISTING_OVERALL]]);
    assert.doesNotMatch(never.err, /OTHER_PLANS_CHANGED/);
    assert.deepEqual(never.waits, LONG_WAITS);
});

test('before the send nothing is waited for and nothing is guessed: a baseline listing whose total is smaller than its rows STOPS the send (nothing written), says so with the rows and the total, and names the platform\'s lag', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: (rows, st) => (Object.keys(st.plans).length === 0 ? rows - 1 : rows) }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, new RegExp(`the plan listings were not all read to their end just before the send: ${PRODUCT} \\(2 rows read, more than its total of 1\\); whether the create deletes or changes another plan could not be seen afterwards, so nothing was sent`));
    assert.match(item(r).detail, /a total smaller than the rows read is the platform's lag after a recent write: this tool does not take such a list for complete — run again in a minute/);
    assert.deepEqual(writesOf(r), []);
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(r.waits, [], 'the baseline is read once: a send that is held back is not made later by waiting at the last read');
    assert.equal(r.json().reads.planListings.beforeSend.complete, false);
    closedAll(r);
});

test('the help says the listings after the create are read again while one is not read to its end, the schedule, and where the reads are recorded', () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of [
        'readBack.listingReads', '2.5, 4, 6, 10, 15, 20 and 30 seconds', 'not read to its end', 'its total', 'a total smaller than the rows read', 'only the listings that are not complete',
    ]) assert.ok(text.includes(must), `the help says ${must}`);
});

test('the help says a plan the 乘方 table does not list is waited for with the SAME schedule as a listing that is not complete — and the real create of 2026-10-12 (section 58) that showed the row itself can be late — not "as before"', () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of [
        'a plan that the 乘方 table does not list is waited for with the same schedule as a listing that is not complete', 'and the row itself can be late too', 'docs/VALIDATION.md section 58',
        'and says what is being waited for: the plan that is not listed yet, a total that lags, or both', 'until every listing is complete and the 乘方 table lists the plan',
        "and the 乘方 table's 商品自选 listing while it does not list the plan", '28 when only the 乘方 listing lags or does not list the plan (the six listings, seven more reads of that one',
    ]) assert.ok(text.includes(must), `the help says ${must}`);
    for (const gone of ['is waited for as before', 'for as before (2.5, 4 and 6 seconds)']) assert.ok(!text.includes(gone), `the help no longer says ${gone}`);
});

// ---- the read after the LAST create of a batch of plans, and the rows a batch expects ---------------------------------------------------------------------------------------------------------

test('readListingsPatiently with `planIds` (the one read a batch makes after its last create): it waits until EVERY plan is listed in the 乘方 table — one listed plan is not enough, and the second is not forgotten', async () => {
    const NEVER = '1000000000000009999';
    const { waits, pause } = waitsOf();
    const out = await listings.readListingsPatiently(setup(fresh()).t, ACCOUNT, { day: DAY, pause, waits: [10, 20], planIds: [EXISTING_OVERALL, NEVER] });
    assert.deepEqual(waits, [10, 20], 'the plan that is never listed is waited for with the whole schedule although the other one is listed at once');
    assert.equal(out.record.settled, false);
    assert.deepEqual(out.record.rounds.map((r) => r.planListed), [false, false, false]);
    assert.equal(out.record.closing.planListed, false);
    const both = waitsOf();
    const all = await listings.readListingsPatiently(setup(fresh()).t, ACCOUNT, { day: DAY, pause: both.pause, waits: [10, 20], planIds: [EXISTING_OVERALL, EXISTING_OVERALL_2] });
    assert.deepEqual([all.record.settled, all.record.reads, both.waits], [true, 1, []], 'every plan listed at the first read: nothing is waited for');
    const none = await listings.readListingsPatiently(setup(fresh()).t, ACCOUNT, { day: DAY, pause: waitsOf().pause, waits: [10, 20] });
    assert.deepEqual([none.record.settled, none.record.rounds[0].planListed], [true, null], 'no plan to look for: the rounds say null, not true');
});

test('a listing taken for complete by the count in the first round and read again, complete by its total, in the closing pass is no longer in the record as settled by the count — the record says what the LAST read of each listing was', async () => {
    const baseline = await listings.readPlanListings(setup(fresh()).t, ACCOUNT, { day: DAY });
    const expected = listings.expectedRowsOf(baseline, 1);
    // the 乘方 total lags for its first read only (3 rows, a total of 2: the rows expected, taken for complete at once); a 全域 listing holds a plan of somebody else (MORE rows than expected) and its total lags for its first read
    // only, so it is not taken for complete by the count and is read again in round 2
    const stranger = { id: '1000000000000009901', name: '别人新建的全域计划' };
    const state = made(fresh({ summaryTotal: lagFor(1), uniTotal: lagFor(1), uniListed: [{ id: EXISTING_UNI, name: '原有全域计划甲' }, stranger] }));
    const { waits, pause } = waitsOf();
    const out = await listings.readListingsPatiently(setup(state).t, ACCOUNT, { day: DAY, pause, planId: PLAN_ID, expected });
    assert.deepEqual(waits, [2500]);
    assert.deepEqual([out.record.reads, out.record.settled], [2, true]);
    assert.deepEqual(out.record.rounds[0].incomplete, [{ listing: UNI_PRODUCT, rows: 2, total: 1 }], 'the 乘方 listing is taken for complete by the count in round 1, the 全域 listing is not');
    assert.ok(out.record.closing.listings.includes(PRODUCT), 'the 乘方 listing was read in round 1: it is read again in the closing pass');
    assert.equal(Object.hasOwn(out.record, 'settledByCount'), false, 'its last read was complete by its total');
    assert.equal(out.snapshot.listings[0].total, 3);
});
