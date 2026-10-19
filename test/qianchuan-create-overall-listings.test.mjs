import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    FINGERPRINT_FIELDS, LISTINGS, comparePlans, duplicateWords, duplicatesIn, fingerprintOf, incompleteWords, lagOnlyOf, listingsReport, plansHolding, readListing, readPlanListings, rowsOfSnapshot, snapshotOf,
} from '../src/commands/qianchuan/create-listings-overall.mjs';
import {
    AAVID, EXISTING_OVERALL, EXISTING_OVERALL_2, EXISTING_UNI, GFVERSION, LIST, P, PA, PB, SUMMARY, fresh, pageFactory, platform,
} from './qianchuan-create-overall-helpers.mjs';

// The plan listings around a 乘方 create (create-listings-overall.mjs). Publishing a 乘方 plan "deletes the mutually exclusive 全域 plans (如有)" and a start pauses the plans that exclude it (the page's
// dialogs; what the platform does was never read), and a create cannot be undone — so the run reads ALL SIX plan listings of the account (the 商品乘方 table's two views and the 全域 table's four)
// as the last read before the send and again after the create, and compares them plan by plan on the fingerprint fields the acceptance runs use (name, marGoal, smartBidType, budget, budgetMode, ROI goal,
// startTime, endTime, the products, the switch): a plan listed before and not after, or listed in another table, or changed, is a finding. Every id, name and number here is made up.

const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };
const DAY = '2026-10-10';
const setup = (state = fresh()) => {
    const factory = pageFactory(platform(state));
    return { state, factory, t: factory.make(SITES.qianchuan) };
};
const ok = (data) => ({ status_code: 0, message: 'success', data });
const mismatch = (promise, pattern) => assert.rejects(promise, (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), String(pattern));

/** A raw row of a plan table as the platform sends it (the fields the fingerprint reads), `goods` the plan's products as planPage attaches them. */
const ad = (over = {}) => ({
    id: '1000000000000000701', name: '原有乘方计划甲', marGoal: 1, smartBidType: 0, adlabScene: 1, adOptType: 0, budget: '30000000', budgetMode: 0, ecpRoi2Goal: 2.5, startTime: '1789500000', endTime: '1901000000',
    goods: [{ id: PA, name: 'x' }], ...over,
});

// ---- the six listings --------------------------------------------------------------------------------------------------------------------------------------------------

test('the six listings, in the order they are read: the 商品乘方 table\'s two views, then the 全域 table\'s four — each with the request `uni-campaigns` sends for it', () => {
    assert.deepEqual(LISTINGS.map((l) => [l.key, l.label]), [
        ['overall:product', '乘方 推商品 › 商品自选 › 控成本投放'],
        ['overall:shop', '乘方 推商品 › 全店托管 › 控成本投放'],
        ['uni:product:custom', '推商品 › 商品自选 › 控成本投放'],
        ['uni:product:nobid', '推商品 › 商品自选 › 放量投放'],
        ['uni:shop:custom', '推商品 › 全店托管 › 控成本投放'],
        ['uni:shop:nobid', '推商品 › 全店托管 › 放量投放'],
    ]);
    assert.ok(Object.isFrozen(LISTINGS));
    assert.deepEqual(LISTINGS.map((l) => l.scene), ['overall', 'overall', 'uni', 'uni', 'uni', 'uni']);
});

test('readPlanListings: one read of each listing — the 乘方 views with list-summary then list-required, the 全域 views with list-required — the plans as fingerprints, every listing complete', async () => {
    const { t, factory, state } = setup();
    const snapshot = await readPlanListings(t, ACCOUNT, { day: DAY });
    assert.deepEqual(factory.sent.map((s) => `${s.method} ${s.path}`), [SUMMARY, LIST, SUMMARY, LIST, LIST, LIST, LIST, LIST]);
    const bodies = factory.sent.map((s) => JSON.parse(s.body));
    assert.equal(bodies[0].AdFilter.AdlabScene, 1);
    assert.equal(bodies[0].AdFilter.UniPromShopFilter.UniPromShopView, 1);
    assert.equal(bodies[1].Params.AdFilter.UniPromShopFilter.UniPromShopView, 1);
    assert.equal(bodies[2].AdFilter.UniPromShopFilter.UniPromShopView, 2);
    assert.equal(bodies[3].Params.AdFilter.UniPromShopFilter.UniPromShopView, 2);
    assert.deepEqual(bodies.slice(4).map((b) => [b.adlabScene, b.uniPromShopView, b.smartBidType]), [[0, 1, 0], [0, 1, 7], [0, 2, 0], [0, 2, 7]]);
    assert.ok(bodies[1].Params.AdFilter.DataTimeRange.StartTime.startsWith(DAY));
    assert.equal(snapshot.complete, true);
    assert.deepEqual(snapshot.listings.map((l) => [l.key, l.complete, l.total, l.plans.length]), [
        ['overall:product', true, 2, 2], ['overall:shop', true, 0, 0], ['uni:product:custom', true, 1, 1], ['uni:product:nobid', true, 0, 0], ['uni:shop:custom', true, 0, 0], ['uni:shop:nobid', true, 0, 0],
    ]);
    assert.deepEqual(snapshot.listings[0].plans.map((p) => p.id), [EXISTING_OVERALL, EXISTING_OVERALL_2]);
    assert.deepEqual(snapshot.listings[2].plans.map((p) => p.id), [EXISTING_UNI]);
    assert.equal(snapshot.planCount, 3);
    assert.equal(state.listCounts.summary, 2);
});

test('readPlanListings: the rows of the 全店托管 views are read too, a plan is counted once, the products come from the answer\'s adGoodsMap', async () => {
    const state = fresh();
    state.overallListedShop = [{ id: '1000000000000000711', name: '乘方全店', goods: [{ id: PA }, { id: PB }] }];
    state.uniListedShop = [{ id: '1000000000000000811', name: '全域全店' }];
    state.overallListed[0] = { ...state.overallListed[0], goods: [{ id: PB }, { id: PA }] };
    const snapshot = await readPlanListings(setup(state).t, ACCOUNT, { day: DAY });
    assert.deepEqual(snapshot.listings.map((l) => l.plans.length), [2, 1, 1, 0, 1, 0]);
    assert.equal(snapshot.planCount, 5);
    assert.deepEqual(snapshot.listings[0].plans[0].products, [PA, PB].sort(), 'the products are a sorted set of ids');
    assert.deepEqual(snapshot.listings[1].plans[0].products, [PA, PB]);
    assert.equal(snapshot.listings[3].plans.length, 0);
    assert.equal(snapshot.listings[2].plans[0].products, null, 'a plan the goods map does not mention has no products read');
});

test('readPlanListings: a listing that is not read to its end is not complete — and so is the snapshot, which proves nothing about a plan that is missing', async () => {
    const state = fresh();
    state.listAnswer = (kind) => (kind === 'uni' ? ok({ adInfos: [], adGoodsMap: {}, adStatsMap: {}, pagination: { page: 1, pageSize: 100, totalNum: '5' }, moduleErrors: {}, sessionId: 's' }) : undefined);
    const snapshot = await readPlanListings(setup(state).t, ACCOUNT, { day: DAY });
    assert.equal(snapshot.complete, false);
    assert.deepEqual(snapshot.listings.map((l) => l.complete), [true, true, false, false, false, false], 'the four 全域 views were read to rows 0 of a total of 5');
});

test('lagOnlyOf: a listing that is not complete is only the platform\'s lag when it holds MORE rows than its total, no row twice, and its read ended by itself on a short page — anything else is not a lag', () => {
    const rowsOf = (n) => Array.from({ length: n }, () => ({}));
    const lag = { complete: false, rows: rowsOf(73), pages: 1, totalExceeded: { reported: 72, returned: 73 } };
    assert.equal(lagOnlyOf(lag), true);
    assert.equal(lagOnlyOf({ ...lag, complete: true }), false, 'a complete read has nothing wrong with it: it is not "only a lag"');
    assert.equal(lagOnlyOf({ ...lag, totalExceeded: undefined }), false, 'rows FEWER than the total: the list stopped short of what the platform counts');
    assert.equal(lagOnlyOf({ ...lag, duplicateIds: ['1000000000000000701'] }), false, 'a row listed twice: the listing moved while it was read');
    const full = { ...lag, rows: rowsOf(100), totalExceeded: { reported: 99, returned: 100 } };
    assert.equal(lagOnlyOf(full), false, 'the read ended on a full page: the cap of the pages, or a page boundary that hides the rows behind it');
    assert.equal(lagOnlyOf({ ...full, rows: rowsOf(150), pages: 2, totalExceeded: { reported: 149, returned: 150 } }), true, 'a short last page: the read ended by itself');
});

test('readPlanListings with `expected`: a listing that holds exactly the rows it is expected to hold and whose total merely lags (more rows than the total) is taken for complete and says so — one with other rows, or whose total says MORE than its rows, is not', async () => {
    const baseline = await readPlanListings(setup().t, ACCOUNT, { day: DAY });
    const expected = rowsOfSnapshot(baseline);
    assert.deepEqual([...expected.values()], [2, 0, 1, 0, 0, 0]);
    const lagging = () => { const s = fresh(); s.summaryTotal = (rows) => rows - 1; return setup(s).t; };
    const plain = await readPlanListings(lagging(), ACCOUNT, { day: DAY });
    assert.deepEqual([plain.complete, plain.listings[0].complete], [false, false], 'without an expectation a total that lags is a listing that was not read to its end');
    const settled = await readPlanListings(lagging(), ACCOUNT, { day: DAY, expected });
    const [product, shop] = settled.listings;
    assert.deepEqual([settled.complete, product.complete, product.settledByCount, product.rows, product.total], [true, true, true, 2, 1]);
    assert.equal(Object.hasOwn(shop, 'settledByCount'), false, 'a listing that was complete by its total says nothing');
    for (const rows of [1, 3]) {
        const other = await readPlanListings(lagging(), ACCOUNT, { day: DAY, expected: new Map([...expected, ['overall:product', rows]]) });
        assert.deepEqual([other.listings[0].complete, other.complete], [false, false], `${rows} rows expected, 2 read: not the whole list`);
        assert.equal(Object.hasOwn(other.listings[0], 'settledByCount'), false);
    }
    const more = fresh();
    more.summaryTotal = (rows) => rows + 1;
    const stopped = await readPlanListings(setup(more).t, ACCOUNT, { day: DAY, expected });
    assert.deepEqual([stopped.listings[0].complete, stopped.listings[0].rows, stopped.listings[0].total], [false, 2, 3], 'a total that says MORE than the rows is not a lag, whatever the rows expected');
    assert.equal(Object.hasOwn(stopped.listings[0], 'settledByCount'), false);
});

test('readListing, a plan table whose total lags exactly at a multiple of the page size (201 rows, the total says 200): the page behind the second full page is read, the last row is in the listing, and the read is not complete (more rows than the total) — for the 乘方 table and for a 全域 view', async () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({ id: String(1000000000000005000n + BigInt(i)), name: `填充计划${i}` }));
    // the 乘方 table: the row total comes from list-summary
    const overall = fresh({ overallListed: rows, summaryTotal: () => 200 });
    const o = await readListing(setup(overall).t, ACCOUNT, LISTINGS[0], DAY);
    assert.deepEqual([o.rows.length, o.total, o.complete, o.lagOnly, o.endedShort], [201, 200, false, true, true]);
    assert.equal(o.rows.at(-1).id, rows[200].id, 'the oldest plan, the last row, is in the listing');
    assert.equal(overall.listCounts.overall, 3, 'three pages of the list');
    // a 全域 view: the total comes with every page
    const uni = fresh({ uniListed: rows, listingTotal: (key) => (key === 'uni:product:custom' ? 200 : undefined) });
    const u = await readListing(setup(uni).t, ACCOUNT, LISTINGS[2], DAY);
    assert.deepEqual([u.rows.length, u.total, u.complete, u.lagOnly, u.endedShort], [201, 200, false, true, true]);
    assert.equal(u.rows.at(-1).id, rows[200].id);
    assert.equal(uni.listCounts.uni, 3);
});

test('readListing, a plan table of exactly two full pages with a RIGHT total: the third page is asked and is empty — the read is complete, three requests of the list instead of two', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ id: String(1000000000000005000n + BigInt(i)), name: `填充计划${i}` }));
    const overall = fresh({ overallListed: rows });
    const o = await readListing(setup(overall).t, ACCOUNT, LISTINGS[0], DAY);
    assert.deepEqual([o.rows.length, o.total, o.complete], [200, 200, true]);
    assert.equal(overall.listCounts.overall, 3);
});

test('readPlanListings: an answer of another shape is SCHEMA_MISMATCH — a 乘方 row of another scene, a list that is not a list, goods that are not a list of products — never an empty listing', async () => {
    const wrong = fresh();
    wrong.listAnswer = (kind) => (kind === 'overall' ? ok({ adInfos: [{ id: '1', name: 'x', adlabScene: 0 }], adGoodsMap: {}, adStatsMap: {}, pagination: { page: 1, pageSize: 100 }, moduleErrors: {}, sessionId: 's' }) : undefined);
    await mismatch(readPlanListings(setup(wrong).t, ACCOUNT, { day: DAY }), /adlabScene 0, not 1/);
    const notList = fresh();
    notList.listAnswer = (kind) => (kind === 'uni' ? ok({ adInfos: {}, adGoodsMap: {}, pagination: { totalNum: '0' } }) : undefined);
    await mismatch(readPlanListings(setup(notList).t, ACCOUNT, { day: DAY }), /"adInfos" is an object, not a list/);
    const goods = fresh();
    goods.overallListed[0] = { ...goods.overallListed[0], goods: [{ name: 'no id' }] };
    await mismatch(readPlanListings(setup(goods).t, ACCOUNT, { day: DAY }), /goods\[0\] names no product/);
});

test('readListing: one listing by its definition; the two 乘方 views and the four 全域 ones answer rows as sent, with the products attached', async () => {
    const { t } = setup();
    const overall = await readListing(t, ACCOUNT, LISTINGS[0], DAY);
    assert.deepEqual([overall.key, overall.total, overall.complete, overall.rows.map((r) => String(r.id))], ['overall:product', 2, true, [EXISTING_OVERALL, EXISTING_OVERALL_2]]);
    const uni = await readListing(t, ACCOUNT, LISTINGS[2], DAY);
    assert.deepEqual([uni.key, uni.total, uni.complete, uni.rows.map((r) => String(r.id))], ['uni:product:custom', 1, true, [EXISTING_UNI]]);
});

// ---- the fingerprint ----------------------------------------------------------------------------------------------------------------------------------------------------

test('fingerprintOf: the fields the acceptance runs compare — and only those: name, marGoal, smartBidType, budget, budgetMode, the ROI goal, startTime, endTime, the switch, the products (a sorted set of ids)', () => {
    assert.deepEqual(FINGERPRINT_FIELDS, ['name', 'marGoal', 'smartBidType', 'budget', 'budgetMode', 'roiGoal', 'startTime', 'endTime', 'switch', 'products']);
    assert.deepEqual(fingerprintOf(ad({ goods: [{ id: PB }, { id: PA }, { id: PA }] })), {
        id: EXISTING_OVERALL, name: '原有乘方计划甲', marGoal: 1, smartBidType: 0, budget: '30000000', budgetMode: 0, roiGoal: 2.5, startTime: '1789500000', endTime: '1901000000', switch: 0, products: [PA, PB],
    });
    // what changes by itself (the figures, the platform's modify time, the delivery state, the diagnosis) is not in it
    const noisy = ad({ modifyTime: '1', adDeliveryType: 45, adDeliveryName: '投放中', stats: { stat_cost_for_roi2: { value: 5 } }, status: { diagnosis: 'x' } });
    assert.deepEqual(fingerprintOf(noisy), fingerprintOf(ad()));
    // ids and numbers as the platform sends them: a number id is text, a missing field is null
    const bare = fingerprintOf({ id: 7, goods: null });
    assert.equal(bare.id, '7');
    for (const field of FINGERPRINT_FIELDS) assert.equal(bare[field], null, field);
    assert.equal(fingerprintOf(ad({ goods: [{ id: 3700000000000001 }] })).products[0], '3700000000000001');
    assert.deepEqual(fingerprintOf(ad({ goods: [] })).products, []);
    assert.throws(() => fingerprintOf({ id: '1', goods: 'x' }), (err) => err.code === 'SCHEMA_MISMATCH' && /goods is a string, not a list/.test(err.message));
    assert.throws(() => fingerprintOf({ id: '1', goods: [null] }), (err) => err.code === 'SCHEMA_MISMATCH' && /goods\[0\] is null, not an object/.test(err.message));
    assert.throws(() => fingerprintOf({ id: '1', goods: [{ id: 1.5e18 }] }), (err) => err.code === 'SCHEMA_MISMATCH' && /goods\[0\]\.id is a number that cannot be read exactly/.test(err.message));
    assert.throws(() => fingerprintOf({ id: '1', goods: [{ id: {} }] }), (err) => err.code === 'SCHEMA_MISMATCH' && /goods\[0\]\.id is an object/.test(err.message));
});

// ---- the comparison -----------------------------------------------------------------------------------------------------------------------------------------------------

const listing = (key, plans, over = {}) => ({ key, label: LISTINGS.find((l) => l.key === key).label, total: plans.length, rows: plans.length, complete: true, plans: plans.map((p) => fingerprintOf(ad(p))), ...over });
const snap = (listings) => snapshotOf(LISTINGS.map((l) => listings.find((x) => x.key === l.key) ?? listing(l.key, [])));
const A = { id: '1000000000000000701', name: '甲' };
const B = { id: '1000000000000000702', name: '乙', goods: [{ id: PB }] };
const U = { id: '1000000000000000801', name: '丙', adlabScene: 0 };
const NEW = '1000000000000000099';
const before = () => snap([listing('overall:product', [A, B]), listing('uni:product:custom', [U])]);

test('comparePlans: the same plans in the same listings are nothing — no plan missing, none changed, none moved; the new plan is not "added" and a second new plan is', () => {
    const same = comparePlans(before(), before(), { exceptId: NEW });
    assert.deepEqual([same.compared, same.complete, same.missing, same.changed, same.added], [true, true, [], [], []]);
    assert.deepEqual([same.before.planCount, same.after.planCount], [3, 3]);
    const withNew = snap([listing('overall:product', [A, B, { id: NEW, name: '新' }]), listing('uni:product:custom', [U])]);
    const grown = comparePlans(before(), withNew, { exceptId: NEW });
    assert.deepEqual([grown.missing, grown.changed, grown.added], [[], [], []]);
    assert.equal(grown.after.planCount, 4);
    const two = snap([listing('overall:product', [A, B, { id: NEW, name: '新' }, { id: '1000000000000000098', name: '另一条' }]), listing('uni:product:custom', [U])]);
    assert.deepEqual(comparePlans(before(), two, { exceptId: NEW }).added, ['1000000000000000098'], 'a plan nobody asked for is reported (it is not a deviation of the verdict)');
});

test('comparePlans: a plan listed before and not listed after is MISSING, with the listing it was in — in any of the six listings', () => {
    const gone = snap([listing('overall:product', [A]), listing('uni:product:custom', [])]);
    const found = comparePlans(before(), gone, { exceptId: NEW });
    assert.deepEqual(found.missing, [{ id: B.id, listing: LISTINGS[0].label }, { id: U.id, listing: LISTINGS[2].label }]);
    assert.deepEqual(found.changed, []);
    // every listing counts: a plan of the 乘方 全店托管 view and of a 放量 view
    const wide = snap([listing('overall:shop', [{ id: '11', name: 'a' }]), listing('uni:shop:nobid', [{ id: '12', name: 'b' }])]);
    const none = snap([]);
    assert.deepEqual(comparePlans(wide, none, {}).missing.map((m) => [m.id, m.listing]), [['11', LISTINGS[1].label], ['12', LISTINGS[5].label]]);
});

test('SV4 duplicatesIn / comparePlans: a plan id listed in TWO tables of one snapshot (a move that landed between two reads of one pass) is never right - the plan is CHANGED in `listing` with both tables named, never "unchanged"', () => {
    const uniProduct = LISTINGS[2].label;
    const uniShop = LISTINGS[4].label;
    const doubled = snap([listing('overall:product', [A, B]), listing('uni:product:custom', [U]), listing('uni:shop:custom', [U])]);
    assert.deepEqual(duplicatesIn(doubled), [{ id: U.id, listings: [uniProduct, uniShop] }]);
    assert.deepEqual(duplicatesIn(before()), []);
    assert.deepEqual([duplicatesIn(null), duplicatesIn(undefined)], [[], []]);
    // the words of a reason: every plan up to ten, then "and N more"
    const many = Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), listings: ['x', 'y'] }));
    assert.equal(duplicateWords(many.slice(0, 2)), 'plan 1 (x and y); plan 2 (x and y)');
    assert.equal(duplicateWords(many.slice(0, 10)).split('; ').length, 10);
    assert.ok(duplicateWords(many).endsWith('plan 10 (x and y); and 2 more'), duplicateWords(many));
    const found = comparePlans(before(), doubled, { exceptId: NEW });
    assert.deepEqual(found.changed, [{ id: U.id, listing: uniProduct, fields: ['listing'], now: `${uniProduct} and ${uniShop}`, listedIn: [uniProduct, uniShop] }]);
    assert.deepEqual([found.missing, found.unconfirmed, found.complete], [[], [], true]);
    // a plan that moved to a second table and is no longer in the first: the usual finding, not a double listing
    const moved = comparePlans(before(), snap([listing('overall:product', [A, B]), listing('uni:shop:custom', [U])]), { exceptId: NEW });
    assert.deepEqual(moved.changed.map((c) => [c.id, c.fields, c.now, c.listedIn]), [[U.id, ['listing'], uniShop, undefined]]);
    // the fields that differ are named too, next to `listing`
    const alsoBudget = snap([listing('overall:product', [A, B]), listing('uni:product:custom', [{ ...U, budget: '1' }]), listing('uni:shop:custom', [U])]);
    assert.deepEqual(comparePlans(before(), alsoBudget, { exceptId: NEW }).changed[0].fields, ['budget', 'listing']);
    // a plan that was not listed before and is listed in two tables is only "added" (the new plan is judged by the placement of the read-back)
    const addedTwice = snap([listing('overall:product', [A, B, { id: NEW, name: '新' }]), listing('uni:product:custom', [U, { id: NEW, name: '新' }])]);
    assert.deepEqual(comparePlans(before(), addedTwice, { exceptId: NEW }).changed, []);
});

test('comparePlans: a plan that is still listed but CHANGED is named with the fields — the switch, the budget, the ROI goal, the name, the days, the products, the budget mode, the bid type', () => {
    const changes = {
        switch: { adOptType: 1 }, budget: { budget: '1' }, roiGoal: { ecpRoi2Goal: 2.6 }, name: { name: '改过的名字' }, startTime: { startTime: '1789500001' }, endTime: { endTime: '1901000001' },
        products: { goods: [{ id: PA }] }, budgetMode: { budgetMode: 1 }, smartBidType: { smartBidType: 7 }, marGoal: { marGoal: 2 },
    };
    for (const [field, over] of Object.entries(changes)) {
        const after = snap([listing('overall:product', [{ ...A }, { ...B, ...over }]), listing('uni:product:custom', [U])]);
        const result = comparePlans(before(), after, { exceptId: NEW });
        assert.deepEqual(result.changed, [{ id: B.id, listing: LISTINGS[0].label, fields: [field], now: LISTINGS[0].label }], field);
        assert.deepEqual(result.missing, [], field);
    }
    // several at once, in the order of the fingerprint
    const both = snap([listing('overall:product', [{ ...A }, { ...B, adOptType: 1, budget: '9' }]), listing('uni:product:custom', [U])]);
    assert.deepEqual(comparePlans(before(), both, {}).changed[0].fields, ['budget', 'switch']);
    // the products are a set: the same ones in another order are no change
    const reordered = snap([listing('overall:product', [{ ...A }, { ...B, goods: [{ id: PB }, { id: PB }] }]), listing('uni:product:custom', [U])]);
    assert.deepEqual(comparePlans(before(), reordered, {}).changed, []);
});

test('comparePlans: a plan that moved to another listing is a change of "listing" (the platform put it elsewhere), and a plan in two listings of the snapshot AFTER is a change of "listing" with both tables named (SV4)', () => {
    const moved = snap([listing('overall:product', [A]), listing('uni:product:custom', [U, B])]);
    assert.deepEqual(comparePlans(before(), moved, {}).changed, [{ id: B.id, listing: LISTINGS[0].label, fields: ['listing'], now: LISTINGS[2].label }]);
    // a plan listed in two tables of one snapshot is never right (a move between two reads of one pass does it): in the snapshot AFTER it is a change of `listing`, both tables named (SV4); in the snapshot
    // BEFORE it is read where it is first found, in the order the listings are read (the command stops the send on such a baseline: duplicatesIn)
    const twice = snap([listing('overall:product', [A, B]), listing('uni:product:custom', [U, B])]);
    assert.deepEqual(comparePlans(twice, before(), {}).changed, [], 'found first in the 乘方 table before, and there after');
    assert.deepEqual(comparePlans(before(), twice, {}).changed, [{ id: B.id, listing: LISTINGS[0].label, fields: ['listing'], now: `${LISTINGS[0].label} and ${LISTINGS[2].label}`, listedIn: [LISTINGS[0].label, LISTINGS[2].label] }]);
    const gone = snap([listing('uni:product:custom', [U, B])]);
    assert.deepEqual(comparePlans(twice, gone, {}).changed, [{ id: B.id, listing: LISTINGS[0].label, fields: ['listing'], now: LISTINGS[2].label }], 'first found in the 乘方 table before, only in the 全域 view after');
});

test('comparePlans: it proves nothing unless both snapshots were read to their end — and a plan that is absent from rows that stopped short is UNCONFIRMED, not missing — and nothing without a snapshot from before the send', () => {
    const open = snap([listing('overall:product', [A, B], { complete: false })]);
    // the snapshot AFTER stopped short: the plans it does not show may be on the part that was not read
    const a = comparePlans(before(), open, {});
    assert.deepEqual([a.compared, a.complete, a.missing], [true, false, []]);
    assert.deepEqual(a.unconfirmed, [{ id: U.id, listing: LISTINGS[2].label }]);
    // the snapshot BEFORE stopped short: what it shows is still listed or gone; but "nothing else went missing" is not proven
    const b = comparePlans(open, before(), {});
    assert.deepEqual([b.compared, b.complete, b.missing, b.unconfirmed], [true, false, [], []]);
    const gone = snap([listing('overall:product', [A])]);
    const c = comparePlans(open, gone, {});
    assert.deepEqual([c.complete, c.missing.map((m) => m.id), c.unconfirmed], [false, [B.id], []], 'a plan the baseline listed and a complete read after the create does not is missing all the same');
    for (const nothing of [null, undefined]) {
        const d = comparePlans(nothing, before(), {});
        assert.deepEqual([d.compared, d.complete, d.missing, d.unconfirmed, d.changed], [false, false, [], [], []]);
        assert.equal(d.before, null);
    }
    assert.deepEqual(comparePlans(before(), null, {}).after, null);
});

// ---- what the result says ------------------------------------------------------------------------------------------------------------------------------------------------

test('listingsReport: the totals and the counts per listing and the plan count — no names, no figures', () => {
    const report = listingsReport(before());
    assert.deepEqual(report, {
        complete: true, planCount: 3,
        listings: LISTINGS.map((l, i) => ({ listing: l.label, total: [2, 0, 1, 0, 0, 0][i], rows: [2, 0, 1, 0, 0, 0][i], complete: true })),
    });
    assert.doesNotMatch(JSON.stringify(report), /甲|乙|丙/);
    assert.equal(listingsReport(null), null);
});

test('incompleteWords: which listings were not read to their end, in words; nothing for a complete snapshot', () => {
    assert.equal(incompleteWords(before(), 'just before the send'), null);
    const open = snap([listing('overall:product', [A, B], { complete: false, total: 5 }), listing('uni:shop:nobid', [], { complete: false, total: 2 })]);
    const text = incompleteWords(open, 'just before the send');
    assert.match(text, /^the plan listings were not all read to their end just before the send: /);
    assert.match(text, /乘方 推商品 › 商品自选 › 控成本投放 \(2 of 5 rows\)/);
    assert.match(text, /推商品 › 全店托管 › 放量投放 \(0 of 2 rows\)/);
});

// ---- which plans already list the products of a create ------------------------------------------------------------------------------------------------------------------

test('plansHolding: for each product asked about, the plans of the snapshot that list it — whatever table, whatever 抖音号 — and the products nobody lists are named with an empty list; a plan whose products were not read lists nothing', () => {
    const withGoods = snap([
        listing('overall:product', [{ ...A, goods: [{ id: PA }] }, { ...B, goods: [{ id: PB }, { id: PA }] }]),
        listing('uni:product:custom', [{ ...U, goods: [{ id: PB }] }]),
        listing('uni:shop:custom', [{ id: '1000000000000000802', name: '全店', goods: null }]),
    ]);
    const PC2 = '1000000000000000014';
    assert.deepEqual(plansHolding(withGoods, [PA, PB, PC2]), {
        [PA]: [{ id: A.id, listing: LISTINGS[0].label }, { id: B.id, listing: LISTINGS[0].label }],
        [PB]: [{ id: B.id, listing: LISTINGS[0].label }, { id: U.id, listing: LISTINGS[2].label }],
        [PC2]: [],
    });
    assert.deepEqual(plansHolding(withGoods, []), {});
    assert.deepEqual(plansHolding(snap([]), [PA]), { [PA]: [] });
    assert.deepEqual(plansHolding(null, [PA]), { [PA]: [] }, 'no snapshot, no plan found');
    // a plan in two tables is counted once
    const twice = snap([listing('overall:product', [{ ...A, goods: [{ id: PA }] }]), listing('uni:product:custom', [{ ...A, goods: [{ id: PA }] }])]);
    assert.deepEqual(plansHolding(twice, [PA]), { [PA]: [{ id: A.id, listing: LISTINGS[0].label }] });
});

// ---- where the platform's lag was seen -----------------------------------------------------------------------------------------------------------------------------------

test('the sources say where the platform\'s lag was seen: on both real creates (2026-10-10, docs/VALIDATION.md sections 49 and 51), and that the waits cover the second — not the first alone', () => {
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/create-listings-overall.mjs', import.meta.url), 'utf8');
    const flat = src.replace(/\n\/\/ ?/g, ' ').replace(/\n\s*\*\s?/g, ' ').replace(/\s+/g, ' ');
    assert.match(flat, /\(it counts a plan the rows already show; seen on both real creates of 2026-10-10, docs\/VALIDATION\.md sections 49 and 51\)/);
    assert.match(flat, /on the first real create \(2026-10-10, docs\/VALIDATION\.md section 49\) the 商品乘方 table returned the rows with the new plan and a total that did not count it yet \(73 rows against a total of 72\), and an independent read 16 s later still disagreed while one 60 s after the create agreed — the platform's total lagged for longer than 12\.5 s\. The second real create \(section 51\) lagged the same way \(73 rows against a total of 72 in the first six reads\) and the total caught up between 37\.5 s and 57\.5 s of waiting after the first read, in the seventh read \(7 reads, 57\.5 s of waiting\), which these waits cover \(87\.5 s\); a lag that outlasts them \(the waits used up\) has never been seen on the real platform\./);
    assert.doesNotMatch(flat, /seen on the first real create, 2026-10-10|on the first real create \(2026-10-10\) the/);
});

test('the sources say that the ROW can be late too (the third real create, 2026-10-12, section 58) and that a plan the 乘方 table does not list yet is waited for with the whole schedule — not "as before", not four reads', () => {
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/create-listings-overall.mjs', import.meta.url), 'utf8');
    const flat = src.replace(/\n\/\/ ?/g, ' ').replace(/\n\s*\*\s?/g, ' ').replace(/\s+/g, ' ');
    assert.match(flat, /The third real create \(2026-10-12, section 58, the first real batch of 乘方 plans, target 1\) lagged the OTHER way: the 乘方 listing was read four times over 12\.5 s, complete each time \(72 rows of 72\) and without the new plan in any read, so the create row ended ACCEPTED_UNVERIFIED and the batch stopped at target 1; an independent read about 30 s after the create still did not list the plan, one about 60 s after it did \(73 rows against a total of 72, the lag of the total again\) — the ROW can come later than 12\.5 s too, between about 30 and 60 s after the create\./);
    assert.match(flat, /These waits are therefore spent on a plan that the 商品乘方 table does not list yet exactly as on a listing that is not complete/);
    assert.match(flat, /A plan the 乘方 table does not list yet is waited for with the same waits as a listing that is not complete, whether or not every listing is complete/);
    assert.match(flat, /the ones that are not complete, and the 乘方 table's 商品自选 listing while it does not list the new plan, are read again after LISTING_LAG_WAITS_MS/);
    assert.doesNotMatch(flat, /waited for as before|READ_BACK_WAITS_MS, four reads|after the shared number of reads \(four\)|as it always did/);
});
