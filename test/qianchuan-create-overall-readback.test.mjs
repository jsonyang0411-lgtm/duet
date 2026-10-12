import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    expectationsOfOverall, findPlanByName, otherPlansAlarm, overallPlanFacts, readBackAdvice, readOverallPlan, readPlacement,
} from '../src/commands/qianchuan/create-readback-overall.mjs';
import { checkBudget } from '../src/commands/qianchuan/create-body.mjs';
import { LISTINGS } from '../src/commands/qianchuan/create-listings-overall.mjs';
import {
    AAVID, EXISTING_OVERALL, GFVERSION, LIST, P, PA, PB, PLAN_ID, SUMMARY, U1, U2, fresh, overallDetail, pageFactory, platform,
} from './qianchuan-create-overall-helpers.mjs';

// The read-back of a 乘方 create (create-readback-overall.mjs): what the platform holds for the plan the multi form made — the detail in the 乘方 shape (V32: the scene in autoManageCmd.adlabScene, the
// multi marker, the cost items, a creative per pair with its 抖音号), and WHERE the plan is listed: in the 商品乘方 table (the listing `uni-campaigns --scene overall` reads) and in none of the four
// 全域 views. Every deviation is its own unmet field with words that say what to read next. Every id, name and number here is made up.

const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };
const setup = (state = fresh()) => {
    const factory = pageFactory(platform(state));
    return { state, factory, t: factory.make(SITES.qianchuan) };
};
const ok = (data) => ({ status_code: 0, message: 'success', data });
const mismatch = (fn, pattern) => assert.throws(fn, (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), String(pattern));
const facts = (detail = overallDetail(PLAN_ID)) => overallPlanFacts(ok(detail), PLAN_ID, 'plan');
const DAY = '2026-10-10';
const LISTING_KEYS = LISTINGS.map((l) => l.key);

test('the header of the read-back says what was seen of a tool-made 乘方 plan\'s detail: twice (2026-10-10, one pair each time, docs/VALIDATION.md sections 49 and 51), never with two or more pairs — and what the patient read met on the real platform', () => {
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/create-readback-overall.mjs', import.meta.url), 'utf8');
    const head = src.split('\n').slice(0, 36).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(head, /SEEN TWICE: the detail of a plan this create made \(2026-10-10, one pair each time, docs\/VALIDATION\.md sections 49 and 51: the read-back matched in every field\); SEEN with TWO pairs, in one run \(2026-10-12, docs\/VALIDATION\.md section 60: the read-back matched in every field\); NEVER SEEN: the detail of a plan with more than two pairs\./);
    assert.match(head, /and, for one pair, of the two plans this create made\./);
    assert.match(head, /both real creates \(2026-10-10, docs\/VALIDATION\.md sections 49 and 51\) had their 乘方 listing returned with the new plan and a total that did not count it yet \(rows N\+1, total N\)/);
    assert.match(head, /The patient read ran for real once \(the second real create, section 51\): the total caught up in the seventh read \(7 reads, 57\.5 s of waiting\), the closing pass read the other five listings, the comparison was complete and the verdict VERIFIED_SUCCESS\. NOT SEEN for real: the waits used up \(a listing still not complete after 87\.5 s: ACCEPTED_UNVERIFIED\), a listing read that fails after a real create, a closing pass that finds a change, a plan listed in two tables of one snapshot\./);
    assert.match(head, /The third real create \(2026-10-12, section 58\) lagged the other way: the plan itself was not listed in the four reads of the shared waits \(12\.5 s\) although every listing was complete, and was listed by a read about a minute after the create; a plan that the 乘方 table does not list yet is therefore waited for with the same waits as a listing that is not complete/);
    assert.doesNotMatch(head, /none was ever made|NOT SEEN: the detail of a tool-made|SEEN ONCE|the first real create \(2026-10-10\)/);
    // the comment of readPlacement says the same of the lag
    const flat = src.replace(/\n\s*\*\s?/g, ' ');
    assert.match(flat, /as the 商品乘方 table's did on both real creates, rows N\+1 against a total N/);
    assert.doesNotMatch(flat, /on the first real create, rows N\+1/);
});

// ---- the detail in the 乘方 shape ---------------------------------------------------------------------------------------------------------------------------------

test('overallPlanFacts: the plan\'s facts in the 乘方 shape — the scene by the page\'s own kind test, the multi marker, the cost items, the pairs the creatives name, the switch', () => {
    const f = facts();
    assert.deepEqual(
        {
            adlabScene: f.adlabScene, scene: f.scene, multiAweme: f.multiAweme, noAweme: f.noAweme, autoAwemeMaterial: f.autoAwemeMaterial, costItems: f.costItems, pairs: f.pairs, pairsNamed: f.pairsNamed,
            switch: f.switch, deleted: f.deleted, productIds: f.productIds, awemeUserIds: f.awemeUserIds, name: f.name, budget: f.budget, smartBidType: f.smartBidType, qcpxMode: f.qcpxMode,
        },
        {
            adlabScene: 1, scene: 'overall', multiAweme: true, noAweme: false, autoAwemeMaterial: false, costItems: [3, 4], pairs: [`${PA}:${U1}`], pairsNamed: true,
            switch: 'on', deleted: false, productIds: [PA], awemeUserIds: [U1], name: '测试商品乘方A', budget: '30050000', smartBidType: 0, qcpxMode: 1,
        },
    );
    // the facts of the 全域 create's read-back are all there too (the fields the write base compares)
    for (const key of ['marGoal', 'budgetMode', 'ecpRoi2Goal', 'deepExternalAction', 'scheduleType', 'startTime', 'endTime', 'enableAigcCreative', 'enableStarCreative']) assert.ok(Object.hasOwn(f, key), key);
    assert.equal(f.switch, 'on');
    assert.equal(facts(overallDetail(PLAN_ID, { over: { adOptType: 1 } })).switch, 'off');
    assert.equal(facts(overallDetail(PLAN_ID, { over: { adDeliveryType: 4 } })).deleted, true);
    // the cost items are a set: the platform may list them in any order
    assert.deepEqual(facts(overallDetail(PLAN_ID, { over: { overallRoiCostItems: [4, 3] } })).costItems, [3, 4]);
});

test('overallPlanFacts: several pairs are listed sorted and once; a 抖音号 on two products is two pairs; the marker may be in autoManageCmd instead', () => {
    const f = facts(overallDetail(PLAN_ID, { pairs: [[PB, U2], [PA, U1], [PA, U2]] }));
    assert.deepEqual(f.pairs, [`${PA}:${U1}`, `${PA}:${U2}`, `${PB}:${U2}`].sort());
    assert.deepEqual(f.productIds, [PA, PB].sort());
    const inner = facts(overallDetail(PLAN_ID, { over: { isMultiAwemeUid: undefined } }));
    assert.equal(inner.multiAweme, true, 'autoManageCmd.isMultiAwemeUid');
    const none = facts(overallDetail(PLAN_ID, { over: { isMultiAwemeUid: undefined }, auto: { isMultiAwemeUid: undefined } }));
    assert.equal(none.multiAweme, null, 'a detail that does not carry the marker has read nothing about it');
});

test('overallPlanFacts: a detail that places the plan elsewhere or leaves a field out says so — scene 0, no scene, creatives without their 抖音号, no creatives, no cost items', () => {
    const uni = facts(overallDetail(PLAN_ID, { auto: { adlabScene: 0 }, over: { overallRoiCostItems: [] } }));
    assert.deepEqual([uni.adlabScene, uni.scene, uni.costItems], [0, 'uni', []]);
    const noScene = facts(overallDetail(PLAN_ID, { auto: { adlabScene: undefined } }));
    assert.deepEqual([noScene.adlabScene, noScene.scene], [null, null]);
    const unnamed = overallDetail(PLAN_ID);
    delete unnamed.adDetailInfo.createMultiProductsCreative[0].awemeUid;
    const u = facts(unnamed);
    assert.deepEqual([u.pairs, u.pairsNamed], [[], false], 'a creative that names no 抖音号 shows no pair');
    const noCreatives = overallDetail(PLAN_ID);
    delete noCreatives.adDetailInfo.createMultiProductsCreative;
    const n = facts(noCreatives);
    assert.deepEqual([n.pairs, n.pairsNamed], [null, false], 'no list at all: nothing was read');
    const emptyCreatives = overallDetail(PLAN_ID);
    emptyCreatives.adDetailInfo.createMultiProductsCreative = [];
    const e = facts(emptyCreatives);
    assert.deepEqual([e.pairs, e.pairsNamed], [null, false], 'an empty list names nothing, as no list does');
    const noItems = overallDetail(PLAN_ID);
    delete noItems.adDetailInfo.overallRoiCostItems;
    assert.equal(facts(noItems).costItems, null);
});

test('overallPlanFacts: a value of another type is a changed answer, SCHEMA_MISMATCH naming it — never a null', () => {
    const bad = (mutate, pattern) => { const d = overallDetail(PLAN_ID); mutate(d); mismatch(() => facts(d), pattern); };
    bad((d) => { d.adDetailInfo.isMultiAwemeUid = 'yes'; }, /"isMultiAwemeUid" is a string, not true\/false/);
    bad((d) => { d.adDetailInfo.autoManageCmd.noAwemeUid = 0; }, /"noAwemeUid" is a number, not true\/false/);
    bad((d) => { d.adDetailInfo.autoAwemeMaterial = []; }, /"autoAwemeMaterial" is a list, not true\/false/);
    bad((d) => { d.adDetailInfo.overallRoiCostItems = 'x'; }, /"overallRoiCostItems" is a string, not a list/);
    bad((d) => { d.adDetailInfo.overallRoiCostItems = [3, '4']; }, /"overallRoiCostItems\[1\]" is a string/);
    bad((d) => { d.adDetailInfo.createMultiProductsCreative = ['x']; }, /createMultiProductsCreative\[0\] is a string, not an object/);
    bad((d) => { d.adDetailInfo.createMultiProductsCreative[0].awemeUid = {}; }, /createMultiProductsCreative\[0\].awemeUid is an object/);
    bad((d) => { d.adDetailInfo.autoManageCmd.adlabScene = '1'; }, /adlabScene/);
    bad((d) => { d.adDetailInfo.adOptType = 'on'; }, /"adOptType" is a string, not an integer/);
    // an id that lost its digits is not an id
    bad((d) => { d.adDetailInfo.createMultiProductsCreative[0].productId = 1.2e18; }, /createMultiProductsCreative\[0\].productId is a number that cannot be read exactly/);
});

test('readOverallPlan: ONE GET ad-detail-plus by the plan\'s id (the request campaign-detail sends), read as above', async () => {
    const state = fresh();
    state.plans[PLAN_ID] = overallDetail(PLAN_ID);
    const { t, factory } = setup(state);
    const f = await readOverallPlan(t, ACCOUNT, PLAN_ID);
    assert.equal(f.scene, 'overall');
    assert.deepEqual(factory.sent.map((s) => [s.method, s.path, s.query]), [['GET', P.detail, { adid: PLAN_ID, aavid: AAVID, gfversion: GFVERSION }]]);
    await assert.rejects(readOverallPlan(setup(fresh()).t, ACCOUNT, PLAN_ID), (err) => err.code === 'SCHEMA_MISMATCH' && /no plan detail/.test(err.message));
});

// ---- where the plan is listed ---------------------------------------------------------------------------------------------------------------------------------------

const made = (state, over = {}) => { state.plans[PLAN_ID] = overallDetail(PLAN_ID, over); return state; };

test('readPlacement: the 乘方 table (its total, then its page), its 全店托管 view and the four 全域 views — the plan is in the first and in none of the others — and the snapshot of all six that the comparison with the send\'s uses', async () => {
    const { t, factory } = setup(made(fresh()));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY });
    assert.deepEqual(factory.sent.map((s) => `${s.method} ${s.path}`), [SUMMARY, LIST, SUMMARY, LIST, LIST, LIST, LIST, LIST]);
    assert.deepEqual(
        { inOverall: placement.inOverall, overallComplete: placement.overallComplete, overallReads: placement.overallReads, inUni: placement.inUni, uniComplete: placement.uniComplete },
        { inOverall: true, overallComplete: true, overallReads: 1, inUni: [], uniComplete: true },
    );
    // the 乘方 request is the nested one with scene 1 (the 商品自选 view, then the 全店托管 view), the 全域 views the flat ones with scene 0
    const bodies = factory.sent.filter((s) => s.path === P.list || s.path.endsWith('list-summary')).map((s) => JSON.parse(s.body));
    assert.equal(bodies[0].AdFilter.AdlabScene, 1);
    assert.equal(bodies[1].Params.AdFilter.AdlabScene, 1);
    assert.deepEqual([bodies[0].AdFilter.UniPromShopFilter.UniPromShopView, bodies[1].Params.AdFilter.UniPromShopFilter.UniPromShopView], [1, 1]);
    assert.deepEqual([bodies[2].AdFilter.UniPromShopFilter.UniPromShopView, bodies[3].Params.AdFilter.UniPromShopFilter.UniPromShopView], [2, 2], 'the 乘方 全店托管 view is the sixth listing');
    assert.deepEqual(bodies.slice(4).map((b) => [b.adlabScene, b.uniPromShopView, b.smartBidType]), [[0, 1, 0], [0, 1, 7], [0, 2, 0], [0, 2, 7]]);
    assert.equal(bodies[1].Params.PageParams.PageSize, 100);
    assert.equal(bodies[4].page_size, 100);
    assert.ok(bodies[1].Params.AdFilter.DataTimeRange.StartTime.startsWith(DAY));
    assert.ok(placement.overallTotal >= 3, 'the plans that existed before are listed too');
    // the snapshot: the six listings as fingerprints, every one read to its end; the new plan is among the 乘方 table\'s plans
    assert.equal(placement.snapshot.complete, true);
    assert.deepEqual(placement.snapshot.listings.map((l) => [l.key, l.complete]), LISTING_KEYS.map((k) => [k, true]));
    assert.ok(placement.snapshot.listings[0].plans.some((p) => p.id === PLAN_ID));
    assert.equal(placement.snapshot.planCount, 4);
});

test('readPlacement: a plan the 乘方 table does not list YET is read again after the platform\'s lag — reads only, 2.5, 4, 6, 10, 15, 20 and 30 seconds at most — and a plan that shows up ends the waiting', async () => {
    const waits = [];
    const state = made(fresh({ overallLag: 2 }));
    const { t, factory } = setup(state);
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause: async (ms) => { waits.push(ms); } });
    assert.equal(placement.inOverall, true);
    assert.equal(placement.overallReads, 3);
    assert.deepEqual(waits, [2500, 4000]);
    assert.equal(factory.sent.filter((s) => s.path.endsWith('list-summary')).length, 5, 'the summary is read with every round of the 商品自选 view (three), once more for the 全店托管 view, and once more for the 全店托管 view in the closing read');
    assert.equal(placement.snapshot.listings[1].key, 'overall:shop');
    // never shown: the whole schedule is waited (the row can come late, section 58), then the last read is the answer, complete, and says "not listed"
    const longWaits = [];
    const lagging = setup(made(fresh({ overallLag: 99 })));
    const shown = await readPlacement(lagging.t, ACCOUNT, PLAN_ID, { day: DAY, pause: async (ms) => { longWaits.push(ms); } });
    assert.deepEqual([shown.inOverall, shown.overallComplete, shown.overallReads], [false, true, 8]);
    assert.deepEqual(longWaits, [2500, 4000, 6000, 10000, 15000, 20000, 30000]);
});

test('readPlacement: a plan listed in a 全域 view instead is found there, by the view\'s name (the platform placed it in the other table)', async () => {
    const { t } = setup(made(fresh({ placement: 'uni', sceneOfCreated: 0 })));
    const placement = await readPlacement(t, ACCOUNT, PLAN_ID, { day: DAY, pause: async () => {} });
    assert.equal(placement.inOverall, false);
    assert.deepEqual(placement.inUni, ['推商品 › 商品自选 › 控成本投放']);
    assert.equal(placement.uniComplete, true);
    const none = await readPlacement(setup(made(fresh({ placement: 'none' }))).t, ACCOUNT, PLAN_ID, { day: DAY, pause: async () => {} });
    assert.deepEqual([none.inOverall, none.inUni], [false, []]);
});

test('readPlacement: a listing that is not read to its end proves nothing — complete is false, so "not there" is not claimed', async () => {
    const state = made(fresh({ placement: 'none' }));
    state.listAnswer = (kind) => (kind === 'uni' ? ok({ adInfos: [], adGoodsMap: {}, adStatsMap: {}, pagination: { page: 1, pageSize: 100, totalNum: '5' }, moduleErrors: {}, sessionId: 's' }) : undefined);
    const placement = await readPlacement(setup(state).t, ACCOUNT, PLAN_ID, { day: DAY, pause: async () => {} });
    assert.equal(placement.uniComplete, false);
    assert.deepEqual(placement.inUni, []);
});

test('readPlacement: an answer of another shape is SCHEMA_MISMATCH (a 乘方 row of another scene, a list that is not a list) — a listing is never guessed', async () => {
    const wrong = made(fresh());
    wrong.listAnswer = (kind) => (kind === 'overall' ? ok({ adInfos: [{ id: '1', name: 'x', adlabScene: 0 }], adGoodsMap: {}, adStatsMap: {}, pagination: { page: 1, pageSize: 100 }, moduleErrors: {}, sessionId: 's' }) : undefined);
    await assert.rejects(readPlacement(setup(wrong).t, ACCOUNT, PLAN_ID, { day: DAY, pause: async () => {} }), (err) => err.code === 'SCHEMA_MISMATCH' && /adlabScene 0, not 1/.test(err.message));
    const notList = made(fresh());
    notList.listAnswer = (kind) => (kind === 'uni' ? ok({ adInfos: {}, adGoodsMap: {}, pagination: { totalNum: '0' } }) : undefined);
    await assert.rejects(readPlacement(setup(notList).t, ACCOUNT, PLAN_ID, { day: DAY, pause: async () => {} }), (err) => err.code === 'SCHEMA_MISMATCH' && /"adInfos" is an object, not a list/.test(err.message));
});

// ---- the lookup by name (the create's answer named no plan) ---------------------------------------------------------------------------------------------------------

test('findPlanByName: the 乘方 table first, by the exact name; a plan that is in a 全域 view instead is found there (and said to be); none and several are told apart', async () => {
    const pause = async () => {};
    const inOverall = await findPlanByName(setup(made(fresh())).t, ACCOUNT, '测试商品乘方A', { day: DAY, pause });
    assert.deepEqual([inOverall.ids, inOverall.where], [[PLAN_ID], 'overall']);
    const inUni = await findPlanByName(setup(made(fresh({ placement: 'uni' }))).t, ACCOUNT, '测试商品乘方A', { day: DAY, pause });
    assert.deepEqual([inUni.ids, inUni.where], [[PLAN_ID], 'uni']);
    const none = await findPlanByName(setup(fresh()).t, ACCOUNT, '没有这个名字', { day: DAY, pause });
    assert.deepEqual([none.ids, none.where], [[], null]);
    const state = made(fresh());
    state.overallListed.push({ id: '1000000000000000999', name: '测试商品乘方A' });
    const two = await findPlanByName(setup(state).t, ACCOUNT, '测试商品乘方A', { day: DAY, pause });
    assert.deepEqual(two.ids.sort(), ['1000000000000000999', PLAN_ID].sort());
    assert.equal(two.where, 'overall');
    // a plan whose name only CONTAINS the name asked for is another plan
    const longer = made(fresh());
    longer.overallListed.push({ id: '1000000000000000998', name: '测试商品乘方A2' });
    assert.deepEqual((await findPlanByName(setup(longer).t, ACCOUNT, '测试商品乘方A', { day: DAY, pause })).ids, [PLAN_ID]);
    // the name of a plan that existed before the run is found too (the caller decides what a name that was taken before means)
    assert.deepEqual((await findPlanByName(setup(fresh()).t, ACCOUNT, '原有乘方计划甲', { day: DAY, pause })).ids, [EXISTING_OVERALL]);
});

test('findPlanByName is PATIENT like the placement read: a plan the lagging 乘方 table does not list yet is looked for again after 2.5, 4 and 6 seconds (reads only), one that shows up ends the waiting, a refused create is not waited for', async () => {
    const waits = [];
    const pause = async (ms) => { waits.push(ms); };
    // listed at the third read: two waits
    const lag = setup(made(fresh({ overallLag: 2 })));
    const found = await findPlanByName(lag.t, ACCOUNT, '测试商品乘方A', { day: DAY, pause });
    assert.deepEqual([found.ids, found.where], [[PLAN_ID], 'overall']);
    assert.deepEqual(waits, [2500, 4000]);
    // never listed: the three waits are used up, the answer is "none"
    waits.length = 0;
    const never = await findPlanByName(setup(fresh()).t, ACCOUNT, '没有这个名字', { day: DAY, pause });
    assert.deepEqual([never.ids, never.where], [[], null]);
    assert.deepEqual(waits, [2500, 4000, 6000]);
    // a create the platform REFUSED: nothing was applied, so nothing is waited for
    waits.length = 0;
    const refused = await findPlanByName(setup(fresh()).t, ACCOUNT, '没有这个名字', { day: DAY, pause, refused: () => true });
    assert.deepEqual(refused.ids, []);
    assert.deepEqual(waits, []);
    // several plans of that name end the waiting at once: the lookup is ambiguous, more reads would not change that
    waits.length = 0;
    const state = made(fresh());
    state.overallListed.push({ id: '1000000000000000999', name: '测试商品乘方A' });
    const two = await findPlanByName(setup(state).t, ACCOUNT, '测试商品乘方A', { day: DAY, pause });
    assert.equal(two.ids.length, 2);
    assert.deepEqual(waits, []);
});

// ---- what the read-back holds the platform to ------------------------------------------------------------------------------------------------------------------------

const request = (over = {}) => ({
    name: '测试商品乘方A', pairs: [{ productId: PA, awemeUid: U1 }], budget: checkBudget('300.5', 'custom'), roi: 2.5, schedule: { scheduleType: 1 }, qcpx: 'off', aigc: 'auto', ...over,
});
const sentOf = (over = {}) => ({ aigc: false, autoAweme: true, costItems: [3, 4], ...over });
const placed = (over = {}) => ({
    inOverall: true, overallComplete: true, overallTotal: 3, overallReads: 1, inUni: [], uniComplete: true, uniTotals: [1, 0, 0, 0], ...over,
});
/** What comparePlans says when no plan listed just before the send is gone or changed. */
const NOTHING_GONE = { compared: true, complete: true, missing: [], unconfirmed: [], changed: [], added: [], before: { planCount: 3, complete: true }, after: { planCount: 4, complete: true } };
const row = (over = {}, detail) => ({ ...facts(detail), placement: placed(), otherPlans: NOTHING_GONE, ...over });
/** The fields of the expectations that the row does not meet. */
const unmet = (r, req = request(), sent = sentOf()) => expectationsOfOverall(req, sent).filter((e) => !e.matches(r)).map((e) => e.field);

test('expectationsOfOverall: a plan as it was asked for meets every expectation — and each deviation fails exactly its own field', () => {
    assert.deepEqual(unmet(row()), []);
    const entry = (field) => expectationsOfOverall(request(), sentOf()).find((e) => e.field === field);
    assert.deepEqual(expectationsOfOverall(request(), sentOf()).map((e) => e.field), [
        'marGoal', 'adlabScene', 'budget', 'budgetMode', 'smartBidType', 'ecpRoi2Goal', 'deepExternalAction', 'scheduleType', 'qcpxMode', 'overallRoiCostItems', 'isMultiAwemeUid', 'noAwemeUid',
        'autoAwemeMaterial', 'products', 'aweme', 'pairs', 'enableAigcCreative', 'deleted', 'placement', 'otherPlans',
    ]);
    const cases = {
        adlabScene: row({ adlabScene: 0, scene: 'uni' }),
        budget: row({ budget: '30000000' }),
        budgetMode: row({ budgetMode: 1 }),
        smartBidType: row({ smartBidType: 7 }),
        ecpRoi2Goal: row({ ecpRoi2Goal: 2.6 }),
        deepExternalAction: row({ deepExternalAction: 326 }),
        scheduleType: row({ scheduleType: 2 }),
        qcpxMode: row({ qcpxMode: 2 }),
        overallRoiCostItems: row({ costItems: [2, 3, 4] }),
        isMultiAwemeUid: row({ multiAweme: false }),
        noAwemeUid: row({ noAweme: true }),
        autoAwemeMaterial: row({ autoAwemeMaterial: true }),
        products: row({ productIds: [PB] }),
        aweme: row({ awemeUserIds: [U2] }),
        pairs: row({ pairs: [`${PA}:${U2}`] }),
        enableAigcCreative: row({ enableAigcCreative: true }),
        deleted: row({ deleted: true }),
        placement: row({ placement: placed({ inOverall: false }) }),
        otherPlans: row({ otherPlans: { ...NOTHING_GONE, missing: [{ id: '1000000000000000701', listing: 'x' }] } }),
    };
    for (const [field, r] of Object.entries(cases)) assert.deepEqual(unmet(r), [field], `only ${field} differs`);
    assert.ok(entry('marGoal').matches(row({ marGoal: 1 })));
    assert.ok(!entry('marGoal').matches(row({ marGoal: 2 })));
    // a field the detail did not carry has read nothing and matches nothing
    for (const [field, r] of Object.entries({
        isMultiAwemeUid: row({ multiAweme: null }), overallRoiCostItems: row({ costItems: null }), products: row({ productIds: null }), aweme: row({ awemeUserIds: null }), pairs: row({ pairs: null }),
        adlabScene: row({ adlabScene: null, scene: null }),
    })) assert.ok(unmet(r).includes(field), `${field}: not carried is not a match`);
});

test('expectationsOfOverall: a pair is missing when a creative names no 抖音号 or another one; a plan with MORE pairs than asked is not the plan that was asked for', () => {
    const two = request({ pairs: [{ productId: PA, awemeUid: U1 }, { productId: PB, awemeUid: U2 }] });
    const both = row({}, overallDetail(PLAN_ID, { pairs: [[PA, U1], [PB, U2]] }));
    assert.deepEqual(unmet(both, two), []);
    assert.deepEqual(unmet(row({}, overallDetail(PLAN_ID, { pairs: [[PA, U1]] })), two).sort(), ['aweme', 'pairs', 'products']);
    assert.deepEqual(unmet(row({ pairs: [`${PA}:${U1}`, `${PB}:${U2}`] }), request()), ['pairs']);
    const unnamed = overallDetail(PLAN_ID);
    delete unnamed.adDetailInfo.createMultiProductsCreative[0].awemeUid;
    assert.deepEqual(unmet(row({}, unnamed)), ['pairs']);
    // a creative that names no 抖音号 beside one that names the pair asked for: the pair is there, the plan is not as clear as asked for — still unmet, and the observed words say why
    const beside = overallDetail(PLAN_ID, { pairs: [[PA, U1], [PA, U1]] });
    delete beside.adDetailInfo.createMultiProductsCreative[1].awemeUid;
    const besideRow = row({}, beside);
    assert.deepEqual(besideRow.pairs, [`${PA}:${U1}`]);
    assert.deepEqual(unmet(besideRow), ['pairs']);
    assert.match(expectationsOfOverall(request(), sentOf()).find((e) => e.field === 'pairs').observed(besideRow), /a creative names no 抖音号/);
    // the 抖音号 the detail lists are a set: repeated, in any order, they are the ones asked for
    assert.deepEqual(unmet(row({ awemeUserIds: [U2, U1, U2] }, overallDetail(PLAN_ID, { pairs: [[PA, U1], [PB, U2]] })), two), []);
});

test('expectationsOfOverall: a dated schedule is held to BOTH times (Unix seconds as text), a long-running one to the type alone', () => {
    const dated = request({ schedule: { scheduleType: 2, startDate: 1792000000, endDate: 1792172799 } });
    const good = row({ scheduleType: 2, startTime: '1792000000', endTime: '1792172799' });
    assert.deepEqual(unmet(good, dated), []);
    assert.deepEqual(unmet(row({ scheduleType: 2, startTime: '1792000001', endTime: '1792172799' }), dated), ['startTime']);
    assert.deepEqual(unmet(row({ scheduleType: 2, startTime: '1792000000', endTime: '1792172800' }), dated), ['endTime']);
    assert.deepEqual(unmet(row({ scheduleType: 2, startTime: null, endTime: null }), dated).sort(), ['endTime', 'startTime']);
    assert.ok(expectationsOfOverall(request(), sentOf()).every((e) => e.field !== 'startTime'));
});

test('expectationsOfOverall: AIGC is held to what was sent; where nothing could be sent and --aigc off was asked, the platform must not hold it on; the auto-pull switch only where the body said it', () => {
    assert.deepEqual(unmet(row({ enableAigcCreative: true }), request(), sentOf({ aigc: true })), []);
    assert.deepEqual(unmet(row({ enableAigcCreative: false }), request(), sentOf({ aigc: true })), ['enableAigcCreative']);
    assert.deepEqual(unmet(row({ enableAigcCreative: null }), request(), sentOf({ aigc: false })), ['enableAigcCreative']);
    // nothing sent (the account has no switch): off must not read on; auto and omit ask nothing
    const none = sentOf({ aigc: null });
    assert.deepEqual(unmet(row({ enableAigcCreative: true }), request({ aigc: 'off' }), none), ['enableAigcCreative']);
    assert.deepEqual(unmet(row({ enableAigcCreative: null }), request({ aigc: 'off' }), none), []);
    assert.deepEqual(unmet(row({ enableAigcCreative: false }), request({ aigc: 'off' }), none), []);
    assert.deepEqual(unmet(row({ enableAigcCreative: true }), request({ aigc: 'auto' }), none), []);
    assert.deepEqual(unmet(row({ enableAigcCreative: true }), request({ aigc: 'omit' }), none), []);
    // the platform switching 自动拉取抖音号 on although the body said false
    assert.deepEqual(unmet(row({ autoAwemeMaterial: true }), request(), sentOf({ autoAweme: true })), ['autoAwemeMaterial']);
    assert.ok(expectationsOfOverall(request(), sentOf({ autoAweme: false })).every((e) => e.field !== 'autoAwemeMaterial'));
});

test('expectationsOfOverall: the placement is held to "listed in the 乘方 table, in none of the four 全域 views", and says what it read', () => {
    const e = expectationsOfOverall(request(), sentOf()).find((x) => x.field === 'placement');
    assert.match(e.desired, /商品乘方 table/);
    assert.match(e.desired, /none of the four 全域 views/);
    assert.equal(e.matches(row()), true);
    for (const placement of [placed({ inOverall: false }), placed({ inUni: ['推商品 › 商品自选 › 控成本投放'] }), placed({ uniComplete: false }), undefined]) assert.equal(e.matches(row({ placement })), false);
    assert.match(e.observed(row({ placement: placed({ inOverall: false }) })), /not listed/);
    assert.match(e.observed(row({ placement: placed({ inOverall: false, overallComplete: false }) })), /not read to its end/);
    assert.match(e.observed(row({ placement: placed({ inUni: ['推商品 › 商品自选 › 控成本投放'] }) })), /推商品 › 商品自选 › 控成本投放/);
    assert.match(e.observed(row({ placement: placed({ uniComplete: false }) })), /全域 views.*not read to their end/);
    assert.match(e.observed(row()), /listed in the 商品乘方 table; in none of the four 全域 views/);
    assert.equal(e.observed(row({ placement: undefined })), 'not read');
});

test('expectationsOfOverall: the other plans are held to "every plan listed just before the send is still listed, unchanged, in its table" — a plan gone, a plan changed, listings not read to their end and no snapshot each fail it, with words that name the plans', () => {
    const e = expectationsOfOverall(request(), sentOf()).find((x) => x.field === 'otherPlans');
    assert.match(e.desired, /every plan listed just before the send is still listed, unchanged/);
    const gone = { id: '1000000000000000701', listing: '乘方 推商品 › 商品自选 › 控成本投放' };
    const changed = { id: '1000000000000000801', listing: '推商品 › 商品自选 › 控成本投放', fields: ['switch', 'budget'], now: '推商品 › 商品自选 › 控成本投放' };
    assert.equal(e.matches(row()), true);
    assert.equal(e.matches(row({ otherPlans: { ...NOTHING_GONE, added: ['1000000000000000098'] } })), true, 'a plan someone else made is no deviation of this plan');
    for (const otherPlans of [
        { ...NOTHING_GONE, missing: [gone] }, { ...NOTHING_GONE, changed: [changed] }, { ...NOTHING_GONE, complete: false }, { ...NOTHING_GONE, compared: false }, undefined, null,
    ]) assert.equal(e.matches(row({ otherPlans })), false, JSON.stringify(otherPlans));
    assert.match(e.observed(row()), /all 3 plans listed just before the send are listed now, unchanged/);
    assert.match(e.observed(row({ otherPlans: { ...NOTHING_GONE, missing: [gone, { ...gone, id: '1000000000000000702' }] } })), /2 plans listed just before the send are not listed now: 1000000000000000701, 1000000000000000702/);
    assert.match(e.observed(row({ otherPlans: { ...NOTHING_GONE, changed: [changed] } })), /1 plan changed: 1000000000000000801 \(switch, budget\)/);
    assert.match(e.observed(row({ otherPlans: { ...NOTHING_GONE, complete: false } })), /not all read to their end, so a plan that went missing could not be seen/);
    // a plan absent from rows that stopped short is not "not listed now": it is named as not among the rows read
    const unconfirmed = e.observed(row({ otherPlans: { ...NOTHING_GONE, complete: false, unconfirmed: [gone] } }));
    assert.match(unconfirmed, /could not be seen \(1 plan listed just before the send is not among the rows read: 1000000000000000701\)/);
    assert.doesNotMatch(unconfirmed, /not listed now/);
    assert.match(e.observed(row({ otherPlans: undefined })), /not compared \(no plan listing was read just before the send\)/);
    // a long list of plans is cut, with the count
    const many = Array.from({ length: 14 }, (_, i) => ({ id: String(1000000000000000700n + BigInt(i)), listing: 'x' }));
    const words = e.observed(row({ otherPlans: { ...NOTHING_GONE, missing: many } }));
    assert.match(words, /14 plans listed just before the send are not listed now: 1000000000000000700, .*1000000000000000709 and 4 more/);
    assert.ok(!words.includes('1000000000000000713'));
    // a plan the platform read as deleted (adDeliveryType 4) is its own field
    const d = expectationsOfOverall(request(), sentOf()).find((x) => x.field === 'deleted');
    assert.deepEqual([d.desired, d.matches(row()), d.matches(row({ deleted: true })), d.matches(row({ deleted: null }))], [false, true, false, true]);
    assert.equal(d.observed(row({ deleted: true })), true);
});

test('otherPlansAlarm: the loud line for a plan gone or changed — what, what it may come from, what to read — and nothing when no plan went away, nothing was compared, or a plan is only unconfirmed', () => {
    const gone = { id: '1000000000000000701', listing: 'x' };
    const changed = { id: '1000000000000000801', listing: 'y', fields: ['switch', 'budget'], now: 'y' };
    assert.equal(otherPlansAlarm(NOTHING_GONE), null);
    assert.equal(otherPlansAlarm(undefined), null);
    assert.equal(otherPlansAlarm(null), null);
    assert.equal(otherPlansAlarm({ ...NOTHING_GONE, compared: false }), null);
    assert.equal(otherPlansAlarm({ ...NOTHING_GONE, complete: false, unconfirmed: [gone] }), null, 'what was not seen is no alarm');
    const one = otherPlansAlarm({ ...NOTHING_GONE, missing: [gone] });
    assert.match(one, /^\[OTHER_PLANS_CHANGED\] after the create, 1 plan listed just before the send is no longer listed \(1000000000000000701\)\./);
    assert.match(one, /can make the platform delete or pause the plans that exclude it \(the page's dialogs\), and someone else may have changed them meanwhile/);
    assert.match(one, /this tool cannot undo it/);
    assert.match(one, /qianchuan campaign-detail --id <id>.*qianchuan uni-campaigns --scene all/);
    assert.match(one, /verdict is not VERIFIED/);
    assert.ok(!one.includes('\n'), 'one line');
    const both = otherPlansAlarm({ ...NOTHING_GONE, missing: [gone, { ...gone, id: '1000000000000000702' }], changed: [changed] });
    assert.match(both, /2 plans listed just before the send are no longer listed \(1000000000000000701, 1000000000000000702\) and 1 plan changed \(1000000000000000801: switch, budget\)/);
});

test('readBackAdvice: each deviation says what to read next — and a plan that is as asked says nothing', () => {
    const wanted = [`${PA}:${U1}`];
    assert.deepEqual(readBackAdvice(row(), PLAN_ID, wanted), []);
    const text = (r) => readBackAdvice(r, PLAN_ID, wanted).join(' | ');
    assert.match(text(row({ adlabScene: 0, scene: 'uni' })), /adlabScene 0.*qianchuan campaign-detail --id 1000000000000000099.*qianchuan uni-campaigns --scene all/);
    assert.match(text(row({ adlabScene: null, scene: null })), /carries no adlabScene/);
    assert.match(text(row({ placement: placed({ inOverall: false }) })), /uni-campaigns --scene overall --view product again/);
    assert.match(text(row({ placement: placed({ inOverall: false, overallComplete: false }) })), /not read to its end/);
    assert.match(text(row({ placement: placed({ inUni: ['推商品 › 商品自选 › 控成本投放'] }) })), /推商品 › 商品自选 › 控成本投放 lists plan/);
    assert.match(text(row({ pairs: [`${PA}:${U2}`] })), /pair.*qianchuan campaign-detail --id 1000000000000000099/);
    assert.match(text(row({ pairs: [`${PA}:${U2}`] })), new RegExp(`missing ${PA}:${U1}`));
    assert.match(text(row({ pairs: [`${PA}:${U1}`, `${PB}:${U2}`] })), new RegExp(`extra ${PB}:${U2}`));
    assert.match(text(row({ pairsNamed: false, pairs: [] })), /a creative of plan 1000000000000000099 names no product or no 抖音号/);
    assert.match(text(row({ pairs: null, pairsNamed: false })), /lists no creatives/);
    assert.doesNotMatch(text(row({ pairs: null, pairsNamed: false })), /names no product/);
    assert.match(text(row({ placement: placed({ uniComplete: false }) })), /全域 views were not all read to their end.*uni-campaigns --scene uni/);
    assert.match(text(row({ multiAweme: false })), /multi-抖音号/);
    assert.match(text(row({ multiAweme: null })), /does not carry/);
    assert.match(text(row({ autoAwemeMaterial: true })), /自动拉取抖音号/);
    // the plan the answer named is another plan than the one asked for (the create\'s answer was never seen): the advice says so, naming both names
    const other = readBackAdvice(row({ name: '原有乘方计划甲' }), PLAN_ID, wanted, '测试商品乘方A').join(' | ');
    assert.match(other, /the plan the answer named \(1000000000000000099\) is called "原有乘方计划甲", not "测试商品乘方A", the name this run sent: it is probably an existing plan, not the one this run made/);
    assert.match(other, /find the plan that was made by its exact name in the 商品乘方 table \(qianchuan uni-campaigns --scene overall --view product\)/);
    assert.deepEqual(readBackAdvice(row({ name: '测试商品乘方A' }), PLAN_ID, wanted, '测试商品乘方A'), [], 'the same name says nothing');
    assert.deepEqual(readBackAdvice(row({ name: null }), PLAN_ID, wanted, '测试商品乘方A'), [], 'a detail without a name says nothing here (the name expectation of the write base speaks)');
    assert.deepEqual(readBackAdvice(row({ name: '别的名字' }), PLAN_ID, wanted), [], 'without the name asked for nothing is compared');
    // the other plans: gone, changed, listings not read to their end, no snapshot
    const gone = { id: '1000000000000000701', listing: '乘方 推商品 › 商品自选 › 控成本投放' };
    const changed = { id: '1000000000000000801', listing: '推商品 › 商品自选 › 控成本投放', fields: ['switch'], now: '推商品 › 商品自选 › 控成本投放' };
    const goneText = text(row({ otherPlans: { ...NOTHING_GONE, missing: [gone] } }));
    assert.match(goneText, /plan 1000000000000000701 was listed just before the send and is not listed now/);
    assert.match(goneText, /publishing a 乘方 plan can make the platform delete the plans that exclude it/);
    assert.match(goneText, /qianchuan campaign-detail --id 1000000000000000701/);
    assert.match(goneText, /adDeliveryType 4/);
    assert.match(goneText, /qianchuan uni-campaigns --scene all/);
    assert.match(goneText, /this tool cannot restore a deleted plan/);
    const changedText = text(row({ otherPlans: { ...NOTHING_GONE, changed: [changed] } }));
    assert.match(changedText, /plan 1000000000000000801 changed after the send \(switch\)/);
    assert.match(changedText, /a start also makes the platform pause the plans that exclude the started one/);
    assert.match(changedText, /qianchuan campaign-detail --id 1000000000000000801/);
    assert.match(text(row({ otherPlans: { ...NOTHING_GONE, complete: false } })), /plan listings were not all read to their end.*could not be seen.*qianchuan uni-campaigns --scene all/);
    assert.match(text(row({ otherPlans: { ...NOTHING_GONE, complete: false, unconfirmed: [gone] } })), /could not be seen \(plan 1000000000000000701 is not among the rows that were read\)/);
    assert.match(text(row({ otherPlans: undefined })), /no plan listing was read just before the send, so whether another plan was deleted or changed was not checked/);
    assert.match(text(row({ otherPlans: { ...NOTHING_GONE, compared: false } })), /was not checked/);
    assert.match(text(row({ deleted: true })), /reads plan 1000000000000000099 as DELETED \(adDeliveryType 4\)/);
    // the switch alone is not a deviation (a new plan is ON), and pairs are not compared when the caller names none
    assert.equal(readBackAdvice(row({ switch: 'on' }), PLAN_ID, wanted).length, 0);
    assert.equal(readBackAdvice(row({ pairs: [`${PA}:${U2}`] }), PLAN_ID).length, 0);
});
