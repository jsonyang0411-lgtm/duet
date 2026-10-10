import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import * as listings from '../src/commands/qianchuan/create-listings-overall.mjs';
import {
    CREATE, DETAIL, EXISTING_UNI, LIST, P, PLAN_ID, SIX_LISTINGS, SUMMARY, closedAll, createsOf, fresh, flags, item, makeGo, writesOf,
} from './qianchuan-create-overall-helpers.mjs';

// THE CLOSING PASS. The snapshot a verdict rests on must not be a composite in time. The patient read of the listings after a create (create-listings-overall.mjs readListingsPatiently) re-reads only the
// listings that are not settled, for up to 87.5 s; a listing that was complete in the first round was never read again, so the platform's own effects on other plans that landed after it — a plan deleted
// or paused by the create, a plan moved to another table, the new plan filed in a 全域 view — were not in the snapshot, and a run could end VERIFIED_SUCCESS (exit 0, no alarm) after one of them (found by
// the independent review of f586adc; the base read the five other listings AFTER the plan showed, and caught it). Now, when the rounds were more than one, one closing pass follows AT ONCE (no wait,
// reads only): every listing whose last read is from an earlier round than the final one is read again, in LISTINGS order, and the snapshot, the placement and the comparison are made of the last read of
// each. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-overall-product');
const REAL = ['--execute'];
const LABELS = listings.LISTINGS.map((l) => l.label);
const PRODUCT = LABELS[0];
const UNI_PRODUCT = LABELS[2];
const UNI_SHOP = LABELS[4];
/** Every listing but the 乘方 商品自选 one: what the closing pass reads after a lag of that listing alone. */
const OTHERS = LABELS.slice(1);
/** The requests of reading those five: the 乘方 全店托管 view (its total, its page) and the four 全域 views (a page each). */
const OTHERS_REQUESTS = SIX_LISTINGS.slice(2);

/** A total that is one short of the rows (never below zero) for the first `reads` reads made while a plan of the run exists: the platform's total lagging behind its rows after a create. */
const lagFor = (reads) => {
    let n = 0;
    return (rows, state) => (Object.keys(state.plans).length > 0 && (n += 1) <= reads ? Math.max(0, rows - 1) : rows);
};
/** The platform's effect on another plan lands at the n-th read, after the create, of the 乘方 table's 商品自选 listing (the first round's read is the first). */
const atOverallRead = (n, effect) => {
    let created = false;
    let reads = 0;
    return (req, st) => {
        if (req.url.pathname === P.create) created = true;
        if (created && req.url.pathname === P.list && req.body?.Params !== undefined && req.body.Params.AdFilter.UniPromShopFilter.UniPromShopView !== 2) {
            reads += 1;
            if (reads === n) effect(st);
        }
        return undefined;
    };
};
/** … at the n-th read, after the create, of the 全域 table's 商品自选 · 控成本 listing. */
const atUniRead = (n, effect) => {
    let created = false;
    let reads = 0;
    return (req, st) => {
        if (req.url.pathname === P.create) created = true;
        if (created && req.url.pathname === P.list && req.body?.Params === undefined && req.body?.uniPromShopView !== 2 && req.body?.smartBidType === 0) {
            reads += 1;
            if (reads === n) effect(st);
        }
        return undefined;
    };
};
/** … at the n-th read, after the create, of the 全域 table's 全店托管 · 控成本 listing. */
const atUniShopRead = (n, effect) => {
    let created = false;
    let reads = 0;
    return (req, st) => {
        if (req.url.pathname === P.create) created = true;
        if (created && req.url.pathname === P.list && req.body?.Params === undefined && req.body?.uniPromShopView === 2 && req.body?.smartBidType === 0) {
            reads += 1;
            if (reads === n) effect(st);
        }
        return undefined;
    };
};
const alarms = (r) => r.err.split('[OTHER_PLANS_CHANGED]').length - 1;
const dropUni = (st) => { st.uniListed = st.uniListed.filter((x) => x.id !== EXISTING_UNI); };

// ---- the three scenarios of the review: an effect on another plan that lands after the first round ------------------------------------------------------------------------------------------------

test('a 全域 plan the platform DELETES after the first round — the new plan is not listed in the 乘方 table for two reads — is found by the closing pass: ACCEPTED_UNVERIFIED, the plan named as missing, ONE alarm, the closing read recorded and not waited for', async () => {
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 2 }), { override: atOverallRead(2, dropUni) });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const o = r.json().readBack.otherPlans;
    assert.deepEqual([o.compared, o.complete, o.missing.map((m) => m.id), o.changed, o.unconfirmed], [true, true, [EXISTING_UNI], [], []]);
    assert.equal(alarms(r), 1, 'ONE [OTHER_PLANS_CHANGED] line');
    assert.match(item(r).detail, new RegExp(`otherPlans: requested .*, read 1 plan listed just before the send is not listed now: ${EXISTING_UNI}`));
    const lr = r.json().readBack.listingReads;
    assert.deepEqual([lr.reads, lr.waitsMs, lr.settled], [3, [2500, 4000], true], 'reads means the patient rounds');
    assert.deepEqual(lr.closing, { listings: OTHERS, incomplete: [], planListed: true }, 'the listings the last round did not read, in LISTINGS order');
    assert.deepEqual(r.waits, [2500, 4000], 'the closing pass is read at once: no wait for it');
    assert.deepEqual(r.seen.slice(r.seen.lastIndexOf(CREATE) + 1), [DETAIL, ...SIX_LISTINGS, SUMMARY, LIST, SUMMARY, LIST, ...OTHERS_REQUESTS], 'the rounds, then the closing read, in LISTINGS order');
    assert.equal(createsOf(r).length, 1);
    assert.equal(writesOf(r).length, 1, 'reads only');
    closedAll(r);
});

test('a 全域 plan the platform PAUSES after the first round is found by the closing pass as changed (its switch), the same way', async () => {
    const pauseUni = (st) => { st.uniListed = st.uniListed.map((x) => (x.id === EXISTING_UNI ? { ...x, adOptType: 1 } : x)); };
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 2 }), { override: atOverallRead(2, pauseUni) });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const o = r.json().readBack.otherPlans;
    assert.deepEqual(o.changed.map((c) => [c.id, c.fields]), [[EXISTING_UNI, ['switch']]]);
    assert.deepEqual([o.complete, o.missing], [true, []]);
    assert.equal(alarms(r), 1);
});

test('THE CASE OF THE REAL RUN — the 乘方 total lags for three reads, rows right, with --pause-after-create — and the same deletion lands at the second read: the create row is ACCEPTED_UNVERIFIED, the pause row VERIFIED_SUCCESS, the plan named as missing, one alarm (it ended VERIFIED_SUCCESS, exit 0, before the closing pass)', async () => {
    const r = await go([...flags(), ...REAL, '--pause-after-create'], fresh({ summaryTotal: lagFor(3) }), { override: atOverallRead(2, dropUni) });
    assert.equal(r.code, 1);
    assert.equal(item(r, 0).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r, 1).outcome, 'VERIFIED_SUCCESS', 'the pause went out and is read back');
    const lr = r.json().readBack.listingReads;
    assert.deepEqual([lr.reads, lr.waitsMs], [4, [2500, 4000, 6000]]);
    assert.deepEqual(lr.closing, { listings: OTHERS, incomplete: [], planListed: true });
    assert.deepEqual(r.json().readBack.otherPlans.missing.map((m) => m.id), [EXISTING_UNI]);
    assert.equal(alarms(r), 1);
    assert.equal(writesOf(r).length, 2, 'the create and the pause: nothing else was written');
    assert.equal(createsOf(r).length, 1);
});

test('a plan that MOVES from one 全域 view to another between the rounds is found as changed (its table), never as gone and never twice', async () => {
    const move = (st) => { const row = st.uniListed.find((x) => x.id === EXISTING_UNI); st.uniListed = st.uniListed.filter((x) => x.id !== EXISTING_UNI); st.uniListedShop = [...st.uniListedShop, row]; };
    const r = await go([...flags(), ...REAL, '--pause-after-create'], fresh({ uniTotal: lagFor(3) }), { override: atUniRead(2, move) });
    assert.equal(r.code, 1);
    assert.equal(item(r, 0).outcome, 'ACCEPTED_UNVERIFIED');
    const o = r.json().readBack.otherPlans;
    assert.deepEqual(o.changed.map((c) => [c.id, c.fields, c.listing, c.now]), [[EXISTING_UNI, ['listing'], UNI_PRODUCT, UNI_SHOP]]);
    assert.deepEqual([o.missing, o.unconfirmed, o.complete], [[], [], true]);
    assert.equal(alarms(r), 1);
    assert.equal(r.json().readBack.otherPlans.after.planCount, 4, 'a plan is counted once, in the table it is in now');
    assert.equal(r.json().readBack.listingReads.closing.listings.includes(UNI_SHOP), true, 'the view it moved to had been read in the first round only');
});

test('a listing whose last read was in the round BEFORE the final one is read again too — "older than the final round" is the rule, not "older than the first"', async () => {
    // the 全域 view settles at the third round (its total lags two reads), the 乘方 listing at the fourth (its total lags three): the deletion lands at the fourth 乘方 read, after the 全域 view's last read
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(3), uniTotal: lagFor(2) }), { override: atOverallRead(4, dropUni) });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const lr = r.json().readBack.listingReads;
    assert.deepEqual([lr.reads, lr.rounds.map((x) => x.listings.length)], [4, [6, 2, 2, 1]]);
    assert.deepEqual(lr.closing.listings, OTHERS, 'the 全域 view read in the third round is read again');
    assert.deepEqual(r.json().readBack.otherPlans.missing.map((m) => m.id), [EXISTING_UNI]);
    assert.equal(alarms(r), 1);
});

// ---- what the closing pass itself can show ----------------------------------------------------------------------------------------------------------------------------------------------------

test('a listing that comes back INCOMPLETE in the closing pass leaves the snapshot incomplete — ACCEPTED_UNVERIFIED, no further waiting, the listing named in the closing entry and in what is still open', async () => {
    let n = 0;
    const uniTotal = (rows, st) => (Object.keys(st.plans).length > 0 && (n += 1) === 2 ? rows - 1 : rows); // the first read of that view is complete, the closing read is not
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(1), uniTotal }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const lr = r.json().readBack.listingReads;
    assert.deepEqual([lr.reads, lr.waitsMs, lr.settled], [2, [2500], false]);
    assert.deepEqual(lr.closing.incomplete, [{ listing: UNI_PRODUCT, rows: 1, total: 0 }]);
    assert.deepEqual(lr.stillIncomplete, [{ listing: UNI_PRODUCT, rows: 1, total: 0 }]);
    assert.deepEqual(r.waits, [2500], 'the closing pass is not waited for, nor repeated');
    const o = r.json().readBack.otherPlans;
    assert.deepEqual([o.complete, o.missing], [false, []], 'no plan is claimed gone from rows that are not the whole list');
    assert.equal(createsOf(r).length, 1);
});

test('a closing pass that shows the NEW plan in a 全域 view — the platform filed it there too — is the placement unmet: ACCEPTED_UNVERIFIED, the view named, the advice says where to look', async () => {
    const file = (st) => { st.uniListed = [...st.uniListed, { id: PLAN_ID, name: '测试商品乘方A' }]; };
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 1 }), { override: atOverallRead(2, file) });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const placement = r.json().readBack.placement;
    assert.deepEqual([placement.inOverall, placement.inUni, placement.uniComplete], [true, [UNI_PRODUCT], true]);
    assert.match(item(r).detail, /placement: requested .*, read listed in the 商品乘方 table; listed in 推商品 › 商品自选 › 控成本投放/);
    assert.match(r.json().readBack.advice.join(' | '), new RegExp(`推商品 › 商品自选 › 控成本投放 lists plan ${PLAN_ID}: the platform put the plan in the 全域 table`));
});

test('a closing pass in which the 乘方 table no longer lists the plan is unmet as usual — the closing entry says it, the placement says it', async () => {
    const unlist = (st) => { st.placement = 'none'; };
    const r = await go([...flags(), ...REAL], fresh({ uniTotal: lagFor(2) }), { override: atUniRead(2, unlist) });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const lr = r.json().readBack.listingReads;
    assert.deepEqual([lr.reads, lr.closing.planListed], [3, false]);
    assert.equal(lr.closing.listings.includes(PRODUCT), true, 'the 乘方 listing had settled in the first round: it is read again');
    assert.deepEqual([r.json().readBack.placement.inOverall, r.json().readBack.placement.overallComplete], [false, true]);
    assert.match(r.json().readBack.advice.join(' | '), new RegExp(`does not list plan ${PLAN_ID} \\(the listing was read to its end`));
});

test('NO closing pass after a single round: a run without lag reads the six listings once, its request sequence is the base\'s, and the record says there was no closing read', async () => {
    const r = await go([...flags(), ...REAL], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.seen.slice(r.seen.lastIndexOf(CREATE) + 1), [DETAIL, ...SIX_LISTINGS]);
    const lr = r.json().readBack.listingReads;
    assert.deepEqual([lr.reads, lr.closing, lr.settled], [1, null, true]);
    assert.deepEqual(r.waits, []);
});

test('what a run costs: each listing is read at most 8 times — a lag of the 乘方 listing alone is 28 requests (the six listings, seven re-reads of that one, the closing read of the other five), and the count is in the help', async () => {
    const r = await go([...flags(), ...REAL], fresh({ summaryTotal: lagFor(99) }));
    const afterCreate = r.seen.slice(r.seen.lastIndexOf(CREATE) + 1);
    assert.equal(afterCreate.length, 1 + 8 + 7 * 2 + 6, 'the detail, then 8 + 14 + 6 requests of listings');
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of ['the closing read', 'at most 8 times', 'at most 64 requests', '28 when only the 乘方 listing lags', 'readBack.listingReads.closing']) assert.ok(text.includes(must), `the help says ${must}`);
    assert.ok(!text.includes('a listing that was complete is not read again'), 'the old rule is gone from the help');
});

test('the most a run with a lag costs: 64 requests when every listing holds rows and its total is SMALLER than them (the lag that was seen), 112 when every total is LARGER than its rows (a list that stopped short: each read asks for the next page, which comes back empty) — and the help says both', async () => {
    // every listing holds at least one plan, so that each read of a short one costs its second page
    const rows = () => ({
        overallListedShop: [{ id: '1000000000000000711', name: '原有乘方全店甲' }],
        uniListed: [{ id: EXISTING_UNI, name: '原有全域计划甲', smartBidType: 0 }, { id: '1000000000000000802', name: '原有全域放量甲', smartBidType: 7 }],
        uniListedShop: [{ id: '1000000000000000803', name: '原有全店甲', smartBidType: 0 }, { id: '1000000000000000804', name: '原有全店放量甲', smartBidType: 7 }],
    });
    for (const [what, total, requests] of [
        ['smaller than the rows', (n) => n - 1, 64],
        ['larger than the rows', (n) => n + 2, 112],
    ]) {
        const r = await go([...flags(), ...REAL], fresh({ ...rows(), listingTotal: (key, n, st) => (Object.keys(st.plans).length > 0 ? total(n) : undefined) }));
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', what);
        assert.equal(r.json().readBack.listingReads.rounds.length, 8, `${what}: eight rounds`);
        const afterCreate = r.seen.slice(r.seen.lastIndexOf(CREATE) + 1);
        assert.equal(afterCreate.length - 1, requests, `a total ${what}: ${requests} requests of listings after the detail`);
    }
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of [
        'at most 64 requests for six listings of 100 rows or fewer whose totals are smaller than their rows', 'a listing whose total is LARGER than its rows (a list that stopped short) costs one request more per read',
        'its next page, which comes back empty', 'at most 112 requests when all six are like that',
    ]) assert.ok(text.includes(must), `the help says: ${must}`);
});

test('PROPERTY (seeded, 160 random runs): whatever the lags of the totals and wherever the platform deletes another plan among the reads of the 乘方 listing - before the closing pass - the run is never a success, names the plan, and the create is sent once', async () => {
    let seed = 20261010;
    const next = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    let detectable = 0;
    for (let i = 0; i < 160; i += 1) {
        const overallLag = next(5);
        const overallTotalLag = next(10) === 9 ? 99 : next(9);
        const uniTotalLag = next(4) === 0 ? next(6) : 0;
        const effectAt = 1 + next(9);
        const pause = next(2) === 0;
        let fired = false;
        const what = JSON.stringify({ overallLag, overallTotalLag, uniTotalLag, effectAt, pause });
        const r = await go([...flags(), ...REAL, ...(pause ? ['--pause-after-create'] : [])], fresh({ overallLag, summaryTotal: lagFor(overallTotalLag), uniTotal: lagFor(uniTotalLag) }), {
            override: atOverallRead(effectAt, (st) => { dropUni(st); fired = true; }),
        });
        assert.equal(createsOf(r).length, 1, `${what}: the create is sent once`);
        const lr = r.json().readBack.listingReads;
        const roundsOfOverall = lr.rounds.filter((x) => x.listings.includes(PRODUCT)).length;
        // an effect that lands in the closing pass itself cannot be seen by reads made before it; any other lands before the closing pass starts
        if (!fired || effectAt > roundsOfOverall) continue;
        detectable += 1;
        const o = r.json().readBack.otherPlans;
        assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS', what);
        assert.notEqual(r.code, 0, what);
        assert.ok([...o.missing, ...o.unconfirmed].some((m) => m.id === EXISTING_UNI), `${what}: the plan is named`);
    }
    assert.ok(detectable >= 80, `the seed gives plenty of effects to find (${detectable})`);
});

test('SV4: a move that lands BETWEEN two reads of the closing pass - the 全域 plan is read in its view, then moved to the 全店托管 view, which is read next - lists the plan in two tables of the final snapshot: it is a finding (changed in `listing`, both tables named, one alarm), never a VERIFIED_SUCCESS', async () => {
    const move = (st) => {
        st.uniListed = st.uniListed.filter((x) => x.id !== EXISTING_UNI);
        st.uniListedShop = [...st.uniListedShop, { id: EXISTING_UNI, name: '原有全域计划甲', smartBidType: 0 }];
    };
    const r = await go([...flags(), ...REAL], fresh({ overallLag: 2 }), { override: atUniShopRead(2, move) });
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    const o = r.json().readBack.otherPlans;
    assert.deepEqual(o.changed, [{ id: EXISTING_UNI, listing: LABELS[2], fields: ['listing'], now: `${LABELS[2]} and ${LABELS[4]}`, listedIn: [LABELS[2], LABELS[4]] }]);
    assert.deepEqual([o.missing, o.unconfirmed, o.complete], [[], [], true]);
    assert.equal(alarms(r), 1);
    assert.match(r.err, new RegExp(`${EXISTING_UNI}: listing \\(listed in two tables at once: ${LABELS[2]} and ${LABELS[4]}\\)`));
    assert.ok(r.json().readBack.advice.some((a) => a.includes(`plan ${EXISTING_UNI} changed after the send (listing (listed in two tables at once: ${LABELS[2]} and ${LABELS[4]}))`)), r.json().readBack.advice.join(' | '));
    assert.equal(createsOf(r).length, 1);
});

test('SV4: a plan listed in two tables just before the send (a move between two reads of the baseline) makes the baseline no basis for the comparison: the send is stopped with the reason, nothing is written - as an incomplete baseline does', async () => {
    const r = await go([...flags(), ...REAL], fresh({ uniListedShop: [{ id: EXISTING_UNI, name: '原有全域计划甲', smartBidType: 0 }] }));
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.ok(item(r).detail.includes(`the plan listings just before the send hold a plan in two tables at once: plan <digits> (${LABELS[2]} and ${LABELS[4]}); a move between two reads does that, and the listings are then no basis for the comparison after the create, so nothing was sent - run again in a minute`), item(r).detail);
    assert.deepEqual(writesOf(r), []);
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(r.waits, [], 'the baseline is read once: nothing is waited for');
    closedAll(r);
});

test('SV4: the help says a plan listed in two tables at once is a finding of its own - before the send it stops the send, after the create it is changed in `listing`', () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of ['A plan listed in two tables at once in one snapshot (a move between two reads) is a finding of its own', 'before the send it stops the send', 'after the create it is changed in `listing` with both tables named']) assert.ok(text.includes(must), `the help says: ${must}`);
});
