import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import {
    SECTIONAL_PATH, overallFacts, projectOverallFacts, readPlanForEdit, sceneOfFirstRead, sectionalBody, sectionalRequest,
} from '../src/commands/qianchuan/edit-overall-detail.mjs';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    AAVID, AWEME, AWEME2, BROTHER_AD, FIRST, GFVERSION, NICK, ORDER, OTHER_PLAN, P, P1, P2, PLAN, SECTIONAL, adDetailOf, bj, fresh, makeGo, noSecrets, overallPlan, pair, pageFactory, platform, raw,
    sectionalOf, seenOf, updatesOf,
} from './qianchuan-edit-overall-helpers.mjs';

// The 乘方 branch of the edit form, step 1: the edit page's own detail read (POST adDetailSectional) and its facts, how a 乘方 plan is recognised BEFORE that read (the scene of the first
// GET adDetail, which every whole-form command makes today), and `qianchuan plan-edit-detail` on a 乘方 plan. Every id, name and number here is made up; the fake answers in the shape of the
// live read of 2026-10-10 (keys and kinds only).

const NAME = 'plan-edit-detail';
const go = makeGo(planEditDetail, NAME);
const account = { aavid: AAVID, gfversion: GFVERSION };

test('the detail request of the multi edit page: POST adDetailSectional, the body in the page\'s key order (aavid, deliveryScene 2, adId, need4Sectional false, getAdModules [255], needRelatedStarTask "1", needCanDeliveryVerticalImage "1"), signed as the request layer signs a POST', () => {
    assert.equal(SECTIONAL_PATH, '/ad/api/creation/v1/ad/adDetailSectional');
    assert.equal(JSON.stringify(sectionalBody(account, PLAN)), `{"aavid":"${AAVID}","deliveryScene":2,"adId":"${PLAN}","need4Sectional":false,"getAdModules":[255],"needRelatedStarTask":"1","needCanDeliveryVerticalImage":"1"}`);
    const req = sectionalRequest(account, PLAN, { now: 1789500000000, key: 'abcdefgh' });
    assert.equal(req.method, 'POST');
    const url = new URL(req.url);
    assert.equal(url.pathname, SECTIONAL_PATH);
    assert.deepEqual(Object.fromEntries(url.searchParams), { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(req.body, JSON.stringify(sectionalBody(account, PLAN)));
    const h = Object.fromEntries(req.headers);
    assert.equal(h['Content-Type'], 'application/json');
    const text = [h['qc-key'], [req.body, 'POST', SECTIONAL_PATH, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'));
    assert.throws(() => sectionalBody(account, ''), TypeError);
});

test('overallFacts reads the sectional answer of a 乘方 plan into the facts the edit flow works with: the settings, the pairs (one creative entry per product and 抖音号), the products, the 抖音号, the flags of the multi form', () => {
    const f = overallFacts(sectionalOf(PLAN, overallPlan({ pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME)] })), PLAN, 'w');
    assert.equal(f.kind, 'overall');
    assert.deepEqual([f.id, f.orderId, f.name, f.marGoal, f.smartBidType, f.adlabScene], [PLAN, ORDER, '测试乘方计划A', 1, 0, 1]);
    assert.deepEqual([f.isMultiAwemeUid, f.noAwemeUid, f.autoAwemeMaterial, f.blockAwemeUidList, f.brotherAdId, f.uniPromShopId, f.isUniPromShop], [true, false, false, null, null, null, false]);
    assert.deepEqual([f.deepExternalAction, f.budget, f.ecpRoi2Goal, f.scheduleType, f.qcpxMode, f.enableAigcCreative, f.enableStarCreative], [576, '30000000', 2.5, 2, 2, false, false]);
    assert.deepEqual(f.overallRoiCostItems, [3, 4]);
    assert.equal(f.startTime, String(bj('2026-10-10')));
    assert.equal(f.endTime, String(bj('2026-10-30', '23:59:59')));
    assert.deepEqual(f.pairs, [{ productId: P1, awemeUid: AWEME }, { productId: P1, awemeUid: AWEME2 }, { productId: P2, awemeUid: AWEME }]);
    assert.deepEqual(f.creatives[0], {
        productId: P1, awemeUid: AWEME, awemeSource: 0, hideInAweme: true, iesCoreUserId: AWEME, creativeSource: NICK, creativeType: 2, channelInfo: { channelType: '0', channelId: '0' },
        videoMaterial: [], imageMaterial: [], titleMaterial: [], proceduralOther: [],
    });
    assert.deepEqual(f.goods.map((g) => [g.id, g.tags, g.hasRelatedStarTask]), [[P1, [101, 102], false], [P2, [103], false]]);
    assert.deepEqual(f.boundUserIds, [AWEME, AWEME2]);
    assert.deepEqual([f.adOptType, f.adDeliveryType, f.adDeliveryName, f.modifyTime], [1, 5, '已暂停', '1789500000']);
    assert.deepEqual(f.editable, { allowed: true, reason: null });
    assert.equal(Object.keys(f.operations).length, 16);
    // a long-term plan carries no start or end the form reads; the brother and the shop plan id are read as the page tests them (truthy)
    const longTerm = overallFacts(sectionalOf(PLAN, overallPlan({ scheduleType: 1, startTime: 'x', endTime: '0', brother: BROTHER_AD, uniPromShopId: '9500000000000001' })), PLAN, 'w');
    assert.deepEqual([longTerm.scheduleType, longTerm.startTime, longTerm.endTime, longTerm.brotherAdId, longTerm.uniPromShopId], [1, null, '0', BROTHER_AD, '9500000000000001']);
    const withBlock = overallFacts(sectionalOf(PLAN, overallPlan({ blockAwemeUidList: [AWEME2], shippingMode: 2, installmentMode: 0 })), PLAN, 'w');
    assert.deepEqual([withBlock.blockAwemeUidList, withBlock.smartShippingInsuranceMode, withBlock.smartInstallmentMode], [[AWEME2], 2, 0]);
});

test('overallFacts: an answer of another shape is SCHEMA_MISMATCH, never a default — each key the form or the read-back needs, checked by its kind', () => {
    const cases = [
        ['no adDetailInfo', (d) => { delete d.adDetailInfo; }, /carries no plan detail/],
        ['an empty adDetailInfo', (d) => { d.adDetailInfo = {}; }, /carries no plan detail/],
        ['another plan', (d) => { d.adDetailInfo.id = '1000000000000000009'; }, /not the plan asked for/],
        ['orderId a number', (d) => { d.adDetailInfo.orderId = 5.5; }, /orderId/],
        ['name a number', (d) => { d.adDetailInfo.name = 5; }, /name is a number, not text/],
        ['budget with a fraction', (d) => { d.adDetailInfo.budget = 300.5; }, /budget/],
        ['no autoManageCmd', (d) => { delete d.adDetailInfo.autoManageCmd; }, /autoManageCmd/],
        ['no noAwemeUid', (d) => { delete d.adDetailInfo.autoManageCmd.noAwemeUid; }, /noAwemeUid/],
        ['isMultiAwemeUid text', (d) => { d.adDetailInfo.isMultiAwemeUid = 'yes'; }, /isMultiAwemeUid is a string, not true\/false/],
        ['no autoAwemeMaterial', (d) => { delete d.adDetailInfo.autoAwemeMaterial; }, /autoAwemeMaterial is missing/],
        ['aigc flag a number', (d) => { d.adDetailInfo.autoManageCmd.enableAigcCreative = 1; }, /enableAigcCreative/],
        ['cost items an object', (d) => { d.adDetailInfo.overallRoiCostItems = {}; }, /overallRoiCostItems/],
        ['creatives an object', (d) => { d.adDetailInfo.createMultiProductsCreative = {}; }, /createMultiProductsCreative is an object, not a list/],
        ['an entry without a 抖音号', (d) => { delete d.adDetailInfo.createMultiProductsCreative[0].awemeUid; }, /createMultiProductsCreative\[0\]\.awemeUid is missing/],
        ['an entry whose 抖音号 is a number', (d) => { d.adDetailInfo.createMultiProductsCreative[0].awemeUid = 9200000000000011; }, /awemeUid is a number that cannot be read exactly/],
        ['an entry without awemeSource', (d) => { delete d.adDetailInfo.createMultiProductsCreative[0].awemeSource; }, /awemeSource is missing/],
        ['an entry whose awemeSource is text', (d) => { d.adDetailInfo.createMultiProductsCreative[0].awemeSource = '0'; }, /awemeSource is a string, not an integer/],
        ['an entry without createCreativeInfo', (d) => { delete d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo; }, /createCreativeInfo/],
        ['an entry whose hideInAweme is text', (d) => { d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting.hideInAweme = 'true'; }, /hideInAweme/],
        ['an entry whose materials are an object', (d) => { d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative = { videoMaterial: {} }; }, /videoMaterial/],
        ['an entry whose channelInfo is text', (d) => { d.adDetailInfo.createMultiProductsCreative[0].channelInfo = 'x'; }, /channelInfo is a string, not an object/],
        ['no goodsInfos', (d) => { delete d.goodsInfos; }, /goodsInfos is missing, not a list/],
        ['a goods row without id', (d) => { delete d.goodsInfos[0].id; }, /goodsInfos\[0\]\.id/],
        ['tags an object', (d) => { d.goodsInfos[0].ecpProductTagList = {}; }, /ecpProductTagList/],
        ['hasRelatedStarTask text', (d) => { d.goodsInfos[0].hasRelatedStarTask = 'no'; }, /hasRelatedStarTask/],
        ['boundUser an object', (d) => { d.boundUser = {}; }, /boundUser is an object, not a list/],
        ['a bound user without id', (d) => { delete d.boundUser[0].id; }, /boundUser\[0\]\.id/],
        ['roi2BrotherAdInfo text', (d) => { d.adDetailInfo.roi2BrotherAdInfo = 'x'; }, /roi2BrotherAdInfo is a string, not an object/],
        ['a brother adId that is an object', (d) => { d.adDetailInfo.roi2BrotherAdInfo = { adId: {} }; }, /roi2BrotherAdInfo\.adId is an object, not an id/],
        ['blockAwemeUidList text', (d) => { d.adDetailInfo.blockAwemeUidList = 'x'; }, /blockAwemeUidList is a string, not a list/],
        ['shipping mode text', (d) => { d.adDetailInfo.smartShippingInsuranceMode = 'x'; }, /smartShippingInsuranceMode/],
        ['no operation', (d) => { delete d.adDetailInfo.operation; }, /operation/],
        ['modifyTime a time no date can show', (d) => { d.adDetailInfo.modifyTime = '99999999999999'; }, /modifyTime/],
        ['a dated plan without a start', (d) => { delete d.adDetailInfo.startTime; }, /startTime/],
    ];
    for (const [label, mutate, words] of cases) {
        const json = sectionalOf(PLAN, overallPlan());
        mutate(json.data);
        assert.throws(() => overallFacts(json, PLAN, 'w'), (e) => e instanceof DyError && e.code === 'SCHEMA_MISMATCH' && words.test(e.message), label);
    }
    // the settings that decide nothing are not required: a plan without an ROI goal reads null (the support reasons judge it), a long-term plan needs no start
    const noRoi = sectionalOf(PLAN, overallPlan({ ecpRoi2Goal: undefined }));
    assert.equal(overallFacts(noRoi, PLAN, 'w').ecpRoi2Goal, null);
});

test('the scene of the FIRST read decides: sceneOfFirstRead reads autoManageCmd.adlabScene / adlabScene as the page\'s kind test does; what cannot be read is not a scene (null) and never a guess', () => {
    const info = (over) => ({ data: { adDetailInfo: { autoManageCmd: { adlabScene: 1 }, ...over } } });
    assert.equal(sceneOfFirstRead(info({})), 'overall');
    assert.equal(sceneOfFirstRead({ data: { adDetailInfo: { autoManageCmd: { adlabScene: 0 } } } }), 'uni');
    assert.equal(sceneOfFirstRead({ data: { adDetailInfo: { autoManageCmd: {} } } }), 'uni', 'a detail that says nothing of the scene is read as the page reads a missing scene: 0 (formFacts says 0 too)');
    assert.equal(sceneOfFirstRead({ data: { adDetailInfo: {} } }), null, 'no autoManageCmd: not the shape; formFacts judges it');
    assert.equal(sceneOfFirstRead({ data: { adDetailInfo: { adlabScene: 1, autoManageCmd: { adlabScene: 0 } } } }), 'overall', 'the first non-zero of the two places');
    assert.equal(sceneOfFirstRead({ data: { adDetailInfo: { autoManageCmd: { adlabScene: '1' } } } }), null, 'text is not a scene');
    assert.equal(sceneOfFirstRead({ data: { adDetailInfo: { autoManageCmd: { adlabScene: 2 } } } }), null, 'a number that is neither 0 nor 1 places the plan nowhere');
    assert.equal(sceneOfFirstRead({ data: {} }), null);
    assert.equal(sceneOfFirstRead(null), null);
});

test('readPlanForEdit: a 全域 plan costs the ONE GET it always did; a 乘方 plan costs that GET and the sectional POST — two requests, in that order, the second only because the first said 乘方', async () => {
    const run = async (state, fn) => {
        const factory = pageFactory(platform(state));
        const t = factory.make(SITES.qianchuan);
        try { return { out: await fn(t), seen: seenOf(factory) }; } finally { t.close(); }
    };
    const uni = await run(fresh(), (t) => readPlanForEdit(t, account, OTHER_PLAN));
    assert.equal(uni.out.kind, 'uni');
    assert.equal(uni.out.facts.adlabScene, 0);
    assert.deepEqual(uni.seen, [FIRST]);
    const over = await run(fresh(), (t) => readPlanForEdit(t, account, PLAN));
    assert.equal(over.out.kind, 'overall');
    assert.equal(over.out.facts.kind, 'overall');
    assert.deepEqual(over.seen, [FIRST, SECTIONAL]);
    // a first answer whose scene cannot be read is formFacts' business: its SCHEMA_MISMATCH, as ever, and no second request
    const odd = fresh();
    odd.detailBroken = (id) => { const j = adDetailOf(id, odd.plans[OTHER_PLAN], odd.catalog); j.data.adDetailInfo.autoManageCmd.adlabScene = '1'; return j; };
    await assert.rejects(run(odd, (t) => readPlanForEdit(t, account, OTHER_PLAN)), /adlabScene is a string, not an integer/);
});

test('plan-edit-detail on a 乘方 plan: the first GET, the sectional POST, and the projection — scene, plan, products, the pairs (product + 抖音号 per entry), cost items, the flags of the multi form, the operations, whether the whole-form commands can rebuild it', async () => {
    const state = fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME), pair(P2, AWEME)], aigc: true }) } });
    const r = await go(['--id', PLAN], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [FIRST, SECTIONAL]);
    assert.equal(state.adDetailQueries[0], `?deliveryScene=2&adId=${PLAN}&checkUniPromAuthDowngrade=1&needCanDeliveryVerticalImage=1&aavid=${AAVID}&gfversion=${GFVERSION}`, 'the first read is the 全域 one, byte for byte');
    assert.deepEqual(state.sectionalBodies, [{ aavid: AAVID, deliveryScene: 2, adId: PLAN, need4Sectional: false, getAdModules: [255], needRelatedStarTask: '1', needCanDeliveryVerticalImage: '1' }]);
    const [first, second] = r.factory.sent;
    assert.equal(first.body, null);
    assert.equal(second.method, 'POST');
    assert.equal(second.body, JSON.stringify(state.sectionalBodies[0]));
    const h = Object.fromEntries(second.headers);
    assert.deepEqual(Object.keys(h), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    const res = r.json();
    assert.deepEqual([res.command, res.id, res.scene], [NAME, PLAN, 'overall']);
    assert.deepEqual([res.plan.id, res.plan.adlabScene, res.plan.budget, res.plan.budgetYuan, res.plan.ecpRoi2Goal, res.plan.qcpxMode, res.plan.aigc, res.plan.starCreative], [PLAN, 1, '30000000', 300, 2.5, 2, 'on', 'off']);
    assert.equal(res.plan.schedule.startTime, '2026-10-10 00:00:00');
    assert.deepEqual(res.costItems, [3, 4]);
    assert.deepEqual(res.products.map((p) => [p.id, p.tags, p.hasRelatedStarTask]), [[P1, 2, false], [P2, 1, false]]);
    assert.deepEqual(res.pairs, [
        { productId: P1, awemeUid: AWEME, awemeSource: 0, hideInAweme: true, materials: { videos: 0, images: 0, titles: 0 }, channel: { keys: ['channelType', 'channelId'] } },
        { productId: P2, awemeUid: AWEME, awemeSource: 0, hideInAweme: true, materials: { videos: 0, images: 0, titles: 0 }, channel: { keys: ['channelType', 'channelId'] } },
    ]);
    assert.deepEqual(res.aweme, { bound: 1, distinct: 1, multi: true, noAweme: false, autoPull: false, brother: null });
    assert.equal(Object.keys(res.operations).length, 16);
    assert.equal(res.editable.allowed, true);
    assert.equal(res.editForm.rebuildable, true, JSON.stringify(res.editForm.reasons));
    assert.deepEqual(res.editForm.reasons, []);
    assert.deepEqual(updatesOf(r), []);
    noSecrets(r);
});

test('plan-edit-detail says why the form of a 乘方 plan is not rebuilt, judged from the detail alone: a brother plan, auto-pull, a product the plan does not pair, a locked plan — with the field and the page-code place', async () => {
    const r = await go(['--id', PLAN], fresh({ plans: { [PLAN]: overallPlan({ brother: BROTHER_AD, autoAweme: true, editable: false, editMsg: `计划审核中 ${AAVID}` }) } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [FIRST, SECTIONAL]);
    const f = r.json().editForm;
    assert.equal(f.rebuildable, false);
    const text = f.reasons.join(' | ');
    assert.match(text, new RegExp(`roi2BrotherAdInfo\\.adId ${BROTHER_AD}`));
    assert.match(text, /自动拉取抖音号 open/);
    assert.match(text, /cannot be edited \(operation\.editOperation\.editable false: 计划审核中 <digits>\)/);
    assert.equal(r.json().aweme.brother, BROTHER_AD);
    noSecrets(r);
});

test('plan-edit-detail on a 全域 plan is what it was: the one GET, the projection without the 乘方 blocks', async () => {
    const r = await go(['--id', OTHER_PLAN], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [FIRST]);
    const res = r.json();
    assert.equal(res.scene, undefined);
    assert.equal(res.pairs, undefined);
    assert.deepEqual(res.aweme, { bound: 1 });
});

test('projectOverallFacts prints no product name unless asked and never a 抖音号 name, and the platform\'s reasons of a false permission flag with other ids masked', () => {
    const facts = overallFacts(sectionalOf(PLAN, overallPlan({ editable: false, editMsg: `计划审核中 ${AAVID}` })), PLAN, 'w');
    const withNames = projectOverallFacts(facts);
    assert.equal(typeof withNames.products[0].name, 'string');
    const without = projectOverallFacts(facts, { names: false });
    assert.equal('name' in without.products[0], false);
    assert.equal(without.editable.allowed, false);
    assert.doesNotMatch(JSON.stringify(without), new RegExp(AAVID));
    assert.doesNotMatch(JSON.stringify(withNames), /测试昵称/);
});
