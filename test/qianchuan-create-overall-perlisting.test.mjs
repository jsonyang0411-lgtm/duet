import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import * as listings from '../src/commands/qianchuan/create-listings-overall.mjs';
import {
    PLAN_ID, closedAll, createsOf, fresh, flags, item, makeGo, writesOf,
} from './qianchuan-create-overall-helpers.mjs';

// EVERY ONE OF THE SIX LISTINGS IS WAITED FOR, JUDGED AND RECORDED — not only the two the fake platform could lag before. The independent review of f586adc (S4) found that its mutants N26, N29, N31, N33,
// N34 and N35 survived: the fake could lag only the 乘方 商品自选 view and the 全域 商品自选 · 控成本 view, so nothing showed that the other four listings are read again while they are not complete, that
// they are named when they stay incomplete, that an incomplete 全域 全店托管 view leaves the 全域 views "not read to their end", that a plan the platform files in the third or fourth 全域 view is
// noticed, or that the LAST of several incomplete reads is the one the snapshot is made of. The fake now has a hook for the total of any listing (state.listingTotal). Every id and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const REAL = ['--execute'];
const LABELS = listings.LISTINGS.map((l) => l.label);
const KEYS = listings.LISTINGS.map((l) => l.key);
/** The rows each listing holds after the create in the default fake: the 乘方 商品自选 view (the two plans of the account and the new one), the 全域 控成本 view (one plan), the rest none. */
const ROWS = { 'overall:product': 3, 'overall:shop': 0, 'uni:product:custom': 1, 'uni:product:nobid': 0, 'uni:shop:custom': 0, 'uni:shop:nobid': 0 };

/** The listing `target` reports a total TWO MORE than its rows (a list that stopped short) for its first `reads` reads made while a plan of the run exists; every other listing is right. */
const shortFor = (target, reads) => {
    let n = 0;
    return (key, rows, state, page) => {
        if (key !== target || Object.keys(state.plans).length === 0) return undefined;
        if (page === 1) n += 1; // (a 全域 view whose total is more than its rows is asked for a second page: it is one read)
        return n <= reads ? rows + 2 : undefined;
    };
};
const ALL = LABELS;
const except = (label) => LABELS.filter((l) => l !== label);

test('each of the six listings is read again while it is not complete, alone, and the run then ends VERIFIED_SUCCESS: the rounds, the waits and the closing read of the other five are recorded', async () => {
    for (const [i, key] of KEYS.entries()) {
        const label = LABELS[i];
        const r = await go([...flags(), ...REAL], fresh({ listingTotal: shortFor(key, 2) }));
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', label);
        const lr = r.json().readBack.listingReads;
        assert.deepEqual(lr.rounds.map((x) => x.listings), [ALL, [label], [label]], `${label}: read again alone, twice`);
        assert.deepEqual(lr.rounds.map((x) => x.incomplete), [
            [{ listing: label, rows: ROWS[key], total: ROWS[key] + 2 }], [{ listing: label, rows: ROWS[key], total: ROWS[key] + 2 }], [],
        ], `${label}: the rounds name the listing that was open`);
        assert.deepEqual(lr.waitsMs, [2500, 4000]);
        assert.deepEqual(lr.closing.listings, except(label), `${label}: the closing read is of the other five`);
        assert.deepEqual([lr.settled, lr.stillIncomplete], [true, []]);
        const p = r.json().readBack.placement;
        assert.deepEqual([p.overallComplete, p.uniComplete], [true, true]);
        assert.equal(createsOf(r).length, 1);
        assert.equal(writesOf(r).length, 1);
        closedAll(r);
    }
});

test('each of the six listings that STAYS incomplete is named by the record, the round, the detail and the advice, ends the run ACCEPTED_UNVERIFIED after 8 reads of it, and leaves the check unfinished — the 全域 views "not read to their end" when it is one of them', async () => {
    for (const [i, key] of KEYS.entries()) {
        const label = LABELS[i];
        const r = await go([...flags(), ...REAL], fresh({ listingTotal: shortFor(key, 99) }));
        assert.equal(r.code, 1, label);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', label);
        const rb = r.json().readBack;
        const open = [{ listing: label, rows: ROWS[key], total: ROWS[key] + 2 }];
        assert.deepEqual(rb.listingReads.stillIncomplete, open, `${label}: still open at the end`);
        assert.equal(rb.listingReads.rounds.length, 8, `${label}: read 8 times`);
        assert.deepEqual(rb.listingReads.rounds[0].incomplete, open);
        assert.deepEqual(rb.listingReads.rounds[7].incomplete, open);
        assert.deepEqual(rb.listingReads.rounds[7].listings, [label]);
        assert.deepEqual(rb.listingReads.closing.incomplete, [], 'the other five are complete');
        assert.deepEqual(r.waits, [2500, 4000, 6000, 10000, 15000, 20000, 30000]);
        assert.deepEqual([rb.otherPlans.compared, rb.otherPlans.complete, rb.otherPlans.after.complete], [true, false, false], `${label}: the snapshot is not complete`);
        const isUni = key.startsWith('uni:');
        assert.deepEqual([rb.placement.overallComplete, rb.placement.uniComplete], [key !== 'overall:product', !isUni], `${label}: which part of the placement was not read to its end`);
        const said = `${label} (${ROWS[key]} of ${ROWS[key] + 2} rows)`;
        assert.ok(item(r).detail.includes(said), `${label}: the detail names it: ${item(r).detail}`);
        assert.ok(rb.advice.some((a) => a.includes(said)), `${label}: the advice names it`);
        assert.equal(createsOf(r).length, 1);
    }
});

test('a plan the platform files in ANY of the four 全域 views is noticed: inUni names that view, the placement is unmet, the verdict is not VERIFIED, and the advice says the platform put the plan in the 全域 table', async () => {
    const PUT = [
        (st) => { st.uniListed = [...st.uniListed, { id: PLAN_ID, name: '测试商品乘方A', smartBidType: 0 }]; },
        (st) => { st.uniListed = [...st.uniListed, { id: PLAN_ID, name: '测试商品乘方A', smartBidType: 7 }]; },
        (st) => { st.uniListedShop = [{ id: PLAN_ID, name: '测试商品乘方A', smartBidType: 0 }]; },
        (st) => { st.uniListedShop = [{ id: PLAN_ID, name: '测试商品乘方A', smartBidType: 7 }]; },
    ];
    for (const [i, put] of PUT.entries()) {
        const label = LABELS[2 + i];
        const r = await go([...flags(), ...REAL], fresh({ afterCreate: put, placement: 'none' }));
        assert.equal(r.code, 1, label);
        assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS', label);
        const p = r.json().readBack.placement;
        assert.deepEqual([p.inOverall, p.inUni], [false, [label]], `${label}: only that view lists the plan`);
        assert.ok(r.json().readBack.advice.some((a) => a.startsWith(`${label} lists plan ${PLAN_ID}: the platform put the plan in the 全域 table`)), `${label}: the advice names the view`);
        assert.match(item(r).detail, /placement: requested listed in the 商品乘方 table, in none of the four 全域 views/);
        assert.equal(createsOf(r).length, 1);
    }
});

test('the snapshot is made of the LAST read of a listing even when every read of it was incomplete: the first reads do not list the new plan, the last does — the placement says so', async () => {
    // the 乘方 total is one short in every read (never complete); the new plan is not listed in its first two reads
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 2, listingTotal: (key, rows, st) => (key === 'overall:product' && Object.keys(st.plans).length > 0 ? Math.max(0, rows - 1) : undefined) }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const rb = r.json().readBack;
    assert.deepEqual(rb.listingReads.rounds.slice(0, 4).map((x) => x.planListed), [false, false, true, true], 'the first two reads lack the plan, the later ones list it');
    assert.equal(rb.listingReads.rounds.length, 8);
    assert.deepEqual([rb.placement.inOverall, rb.placement.overallComplete], [true, false], 'the last read lists the plan; it is still not complete');
    assert.equal(rb.listingReads.rounds.at(-1).planListed, true);
});
