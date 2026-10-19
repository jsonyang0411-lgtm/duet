import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as batch from '../src/commands/qianchuan/plan-create-batch.mjs';
import { EXISTING_OVERALL, EXISTING_OVERALL_2 } from './qianchuan-create-overall-helpers.mjs';
import { P, PRODUCTS, createsOf, freshOverallBatch, makeGoBatchOverall, overallCompactFlags } from './qianchuan-create-batch-overall-helpers.mjs';

// THE LAG OF A TOTAL IS NOT WAITED FOR when the rows are the rows that were expected: the platform's list-summary total of the 商品乘方 table lags behind its rows after a create (seen on every real create:
// 73 rows against a total of 72), and the patient read used to wait for it — up to 87.5 s per target. A batch of 商品乘方 plans knows what the rows must be: the rows each listing held before the send (the
// target's own baseline, or the rows the target before it ended with) and one more in the 商品乘方 table for each plan made. A listing that holds exactly those rows, with a total that merely lags, is the whole
// list; one with FEWER rows is not (a total that lags can end a read at a page boundary one row short, and a plan that is gone is gone), one with MORE rows is the whole list only when its total agrees.
// Every id, name and number here is made up.

const go = makeGoBatchOverall(batch);
const RUN = ['--execute'];
const FAST = ['--wait-between', '0'];
const statuses = (r) => r.json().targets.map((t) => t.status);
/** A total one short of the rows for every read of the 乘方 table made while a plan of the run exists, for good. */
const lagForGood = (rows, s) => (Object.keys(s.plans).length > 0 ? rows - 1 : rows);
/** … for the first `reads` such reads. */
const lagFor = (reads) => { let n = 0; return (rows, s) => (Object.keys(s.plans).length > 0 && (n += 1) <= reads ? rows - 1 : rows); };
const LONG_WAITS = [2500, 4000, 6000, 10000, 15000, 20000, 30000];
const SOMEONE = { id: '1000000000000009901', name: '别人新建的乘方计划' };
/** n plans of somebody else for the 乘方 table (distinct ids). */
const filler = (n) => Array.from({ length: n }, (_, i) => ({ id: String(1000000000000005000n + BigInt(i)), name: `填充计划${i}` }));

test('a total that never catches up: the rows are the rows before the send plus the new plan, so the read is the whole list at once — every target verified with no wait, and the result says which listing was taken for complete by the count', async () => {
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST], freshOverallBatch({ summaryTotal: lagForGood }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'CREATED', 'CREATED']);
    assert.deepEqual(r.waits, [], 'nothing was waited for');
    for (const t of r.json().targets) {
        const reads = t.result.readBack.listingReads;
        assert.deepEqual([reads.reads, reads.settled, reads.stillIncomplete], [1, true, []], `target ${t.n}`);
        assert.equal(reads.settledByCount.length, 1);
        assert.match(reads.settledByCount[0].listing, /商品自选/);
        assert.ok(reads.settledByCount[0].rows > reads.settledByCount[0].total, 'more rows than the total: the lag');
        assert.equal(t.result.readBack.otherPlans.complete, true);
        assert.deepEqual([t.result.readBack.otherPlans.missing, t.result.readBack.otherPlans.changed], [[], []]);
    }
    assert.equal(createsOf(r).length, 3);
});

test('the target after a create whose lag was not waited out takes its own baseline the same way: the rows the table ended the target before with are the rows it must hold — the batch does not stop at "run again in a minute"', async () => {
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST], freshOverallBatch({ summaryTotal: lagForGood }));
    assert.equal(r.code, 0, r.err);
    const before = (k) => r.json().targets[k - 1].result.reads.planListings.beforeSend.listings[0];
    assert.equal(Object.hasOwn(before(1), 'settledByCount'), false, 'the first baseline was read before any create: nothing lags');
    assert.equal(before(2).settledByCount, true);
    assert.equal(before(3).settledByCount, true);
    assert.ok(before(2).rows > before(2).total);
    assert.ok(before(3).rows > before(3).total);
    assert.equal(before(3).rows - before(2).rows, 1, 'target 2\'s plan is in the rows target 3 found');
    assert.doesNotMatch(r.err, /run again in a minute/);
});

test('a baseline that is NOT what the target before ended with is not taken for complete: somebody lists one more plan between two targets, the lagging baseline of the next one refuses its send, and nothing is sent for it', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood });
    let first = true;
    // the wait between the two targets is when somebody else lists a plan in the 乘方 table
    const r = await go([...overallCompactFlags(), ...RUN], state, { onSleep: (ms, s) => { if (first) { first = false; s.overallListed.push(SOMEONE); } } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1, 'only target 1 was ever sent');
    assert.match(r.json().targets[1].why, /the plan listings were not all read to their end just before the send/);
    assert.match(r.json().targets[1].why, /4 rows read, more than its total of 3/, 'the listing that held a row nobody expected');
});

test('a baseline with FEWER rows than the target before ended with is not taken for complete either: somebody\'s plan is gone between two targets, the lagging baseline of the next one refuses its send, and nothing is sent for it', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood });
    let first = true;
    // the wait between the two targets is when somebody else's plan leaves the 乘方 table
    const r = await go([...overallCompactFlags(), ...RUN], state, { onSleep: (ms, s) => { if (first) { first = false; s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL); } } });
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['CREATED', 'NOT_VERIFIED', 'NOT_ATTEMPTED']);
    assert.equal(createsOf(r).length, 1, 'only target 1 was ever sent');
    assert.match(r.json().targets[1].why, /the plan listings were not all read to their end just before the send/);
});

test('a plan the create made the platform delete is named AT ONCE, as it always was: one row gone, one made — fewer rows than expected, the total agrees and the last page is short, so the read is the whole list; no wait, the comparison names the plan and the batch stops at that target', async () => {
    const state = freshOverallBatch({ afterCreate: (s) => { s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL); } });
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(statuses(r), ['NOT_VERIFIED', 'NOT_ATTEMPTED', 'NOT_ATTEMPTED']);
    assert.deepEqual(r.waits, [], 'a complete read that ended on a short page is the whole list: nothing is waited for before the plan is named');
    assert.match(r.err, /^\[OTHER_PLANS_CHANGED\] \[1\/3\]/m);
    assert.equal(r.json().targets[0].result.readBack.otherPlans.missing.map((m) => m.id)[0], EXISTING_OVERALL);
});

test('fewer rows than expected on a table of exactly one full page: the next page is asked and is empty, so the read is the whole list — the deleted plan is named at once (before the third-page rule a read that stopped on a full page was waited for)', async () => {
    // 100 rows before the create (a full page), 101 after it, and the platform deletes an old plan: 100 rows, a total of 100, one full page and an empty second one
    const state = freshOverallBatch({ overallListed: filler(98).concat([{ id: EXISTING_OVERALL, name: '原有乘方计划甲' }, { id: EXISTING_OVERALL_2, name: '原有乘方计划乙' }]), afterCreate: (s) => { s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL); } });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().targets[0].result.readBack.otherPlans.missing.map((m) => m.id)[0], EXISTING_OVERALL);
});

test('fewer rows than expected AND a total that lags (not complete): a plan the platform deleted cannot be told from a read that is not done, so the total is waited for as it always was — the whole schedule, and then the plan is told as unconfirmed', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood, afterCreate: (s) => { s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL); } });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(r.waits, LONG_WAITS);
    const other = r.json().targets[0].result.readBack.otherPlans;
    assert.deepEqual([other.missing, other.unconfirmed.map((m) => m.id)], [[], [EXISTING_OVERALL]], 'the listing never became complete, so the plan is unconfirmed — not claimed gone from rows that are not the whole list');
});

test('rows MORE than expected (somebody else\'s plan is listed too) keep the old rule: complete only when the total agrees — a lagging total is still waited out, and the other plan is `added`, never a deviation', async () => {
    const state = freshOverallBatch({ summaryTotal: lagFor(2), afterCreate: (s) => { s.overallListed.push(SOMEONE); } });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, [2500, 4000], 'the total was waited for, as before');
    const reads = r.json().targets[0].result.readBack;
    assert.deepEqual(reads.otherPlans.added, [SOMEONE.id]);
    assert.equal(Object.hasOwn(reads.listingReads, 'settledByCount'), false, 'no listing was taken for complete by the count');
});

// ---- the page boundary and the other guards of "a total that merely lags" ------------------------------------------------------------------------------------------------------------------------------

test('a read that fills a page EXACTLY is confirmed by the next page: 99 rows before the create, 100 after (one full page), a total that lags for good (99) — the empty second page shows the end, the rows are the rows expected, and the count settles it at once', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood, overallListed: filler(97).concat([{ id: EXISTING_OVERALL, name: '原有乘方计划甲' }, { id: EXISTING_OVERALL_2, name: '原有乘方计划乙' }]) });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().targets[0].result.readBack.listingReads.settledByCount.length, 1);
});

test('one row fewer (98 rows before, 99 after: a short last page) and the same lag: the count settles it at once', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood, overallListed: filler(96).concat([{ id: EXISTING_OVERALL, name: '原有乘方计划甲' }, { id: EXISTING_OVERALL_2, name: '原有乘方计划乙' }]) });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, []);
});

test('a row listed TWICE is not the whole list: the platform deletes one plan and lists another twice (as many rows as expected, a lagging total) — not taken for complete by the count, the whole schedule of waits', async () => {
    const state = freshOverallBatch({
        summaryTotal: lagForGood,
        afterCreate: (s) => { s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL_2).concat([{ id: EXISTING_OVERALL, name: '原有乘方计划甲' }]); },
    });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(r.json().targets[0].status, 'NOT_VERIFIED');
    assert.deepEqual(r.waits, LONG_WAITS);
});

test('a target left out by --skip-unpreviewable does not disturb the count: targets 2 and 3 are created without any wait although the total lags for good', async () => {
    const state = freshOverallBatch({ summaryTotal: lagForGood });
    state.takenNames.add('DY乘方1');
    const r = await go([...overallCompactFlags(), ...RUN, ...FAST, '--skip-unpreviewable'], state);
    assert.deepEqual(statuses(r), ['SKIPPED', 'CREATED', 'CREATED']);
    assert.deepEqual(r.waits, []);
    assert.equal(createsOf(r).length, 2);
});

test('the record says what the LAST read of each listing was: a 乘方 listing taken for complete by the count in round 1 and read again, NOT complete, in the closing pass is in stillIncomplete and no longer in settledByCount', async () => {
    // overall:product — the first read after the create: a total one short of the rows (taken by the count); every later read: a total one MORE than the rows (not complete, not a lag)
    // uni:product:custom — the first read after the create: a total one more than the rows (a second round is needed); then fine
    const seen = { overall: 0, uni: 0 };
    const state = freshOverallBatch({
        listingTotal: (key, rows, s, page) => {
            if (Object.keys(s.plans).length === 0) return undefined;
            if (key === 'overall:product') { seen.overall += 1; return seen.overall === 1 ? rows - 1 : rows + 1; }
            if (key === 'uni:product:custom') { if (page === 1) seen.uni += 1; return seen.uni === 1 ? rows + 1 : rows; }
            return undefined;
        },
    });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    const reads = r.json().targets[0].result.readBack.listingReads;
    const still = reads.stillIncomplete.map((x) => x.listing);
    assert.ok(still.some((label) => /商品自选/.test(label) && /乘方/.test(label)), 'the 乘方 listing\'s last read was not complete');
    assert.equal(Object.hasOwn(reads, 'settledByCount'), false, 'it is not in the record as settled by the count: its last read says otherwise');
    for (const entry of reads.settledByCount ?? []) assert.ok(!still.includes(entry.listing), `${entry.listing} is both settled by the count and still incomplete`);
});

// ---- the full last page (the colleague's finding of 2026-10-16) ------------------------------------------------------------------------------------------------------------------------------

/** A 乘方 table of 200 plans (two full pages) in which EXISTING_OVERALL is the OLDEST: the last row. */
const twoFullPages = () => filler(198).concat([{ id: EXISTING_OVERALL_2, name: '原有乘方计划乙' }, { id: EXISTING_OVERALL, name: '原有乘方计划甲' }]);

test('A FULL LAST PAGE: 200 plans listed (two full pages), the create makes 201 and the total lags at 200 — the reader asks for the THIRD page, finds the oldest plan there, and the batch is verified: no plan is reported as deleted, nothing is waited for', async () => {
    const state = freshOverallBatch({ madeFirst: true, overallListed: twoFullPages(), summaryTotal: lagForGood });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, []);
    const read = r.json().targets[0].result.readBack;
    assert.deepEqual([read.otherPlans.missing, read.otherPlans.unconfirmed, read.otherPlans.changed, read.otherPlans.complete], [[], [], [], true]);
    assert.equal(read.listingReads.settledByCount.length, 1, 'the 乘方 listing: 201 rows against a total of 200, the rows that were expected');
    assert.ok(r.factory.sent.some((s) => s.method === 'POST' && s.path === P.list && JSON.parse(s.body).Params?.PageParams?.Page === 3), 'page 3 of the 乘方 listing was asked for');
    assert.doesNotMatch(r.err, /\[OTHER_PLANS_CHANGED\]/);
});

test('the same table with a RIGHT total (200 plans, none made): the baseline asks for the third page too and finds it empty — one request more, nothing else changes', async () => {
    const state = freshOverallBatch({ madeFirst: true, overallListed: twoFullPages() });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 0, r.err);
    const baseline = r.json().targets[0].result.reads.planListings.beforeSend.listings[0];
    assert.deepEqual([baseline.rows, baseline.total, baseline.complete], [200, 200, true]);
});

test('a plan the create REALLY deleted from a table of two full pages is still named: the third page is asked, comes back without it, and the comparison says missing', async () => {
    const state = freshOverallBatch({
        madeFirst: true, overallListed: twoFullPages(),
        afterCreate: (s) => { s.overallListed = s.overallListed.filter((row) => row.id !== EXISTING_OVERALL); },
    });
    const r = await go([...overallCompactFlags({ '--products-each': PRODUCTS[0] }), ...RUN, ...FAST], state);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(r.json().targets[0].result.readBack.otherPlans.missing.map((m) => m.id), [EXISTING_OVERALL]);
    assert.match(r.err, /\[OTHER_PLANS_CHANGED\]/);
});
