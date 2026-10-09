import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    FLAGS, SHOP_CONFIG_PARAMS, SHOP_PATHS, UNITS_PER_YUAN, budgetSuggestionInput, incentiveYuan, readShopBudgetSuggestion, readShopConfig, readShopFacts, readShopOption, readShopPlan, readShopPromotion,
    readShopRisk,
} from '../src/commands/qianchuan/create-shop-reads.mjs';
import {
    AAVID, AWEME, EXISTING_ID, EXISTING_NAME, GFVERSION, ORDER_ID, P, PLAN_ID, PRODUCT_A, PRODUCT_B, SAFE_ID, detailFromShopBody, fresh, pageFactory, platform, raw,
} from './qianchuan-create-shop-helpers.mjs';
import { buildShopBody } from '../src/commands/qianchuan/create-shop-body.mjs';

// The reads `plan-create-shop` makes (create-shop-reads.mjs). The requests equal what the plan page sends — the captured page for the ones that have a capture (get-option, get-config-v2, user/info,
// get-whitelist, ad-detail-plus: said in each test), the page's code for the two that have none (get-suggested-budget-v2 and the answers of the suggestion reads) — each answer is checked
// against the shape it has been seen to have, and a changed answer is SCHEMA_MISMATCH, never "no data". Every value is made up.

const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };
const setup = (state = fresh(), handler = platform(state)) => {
    const factory = pageFactory(handler);
    return { state, factory, t: factory.make(SITES.qianchuan) };
};
const ok = (data) => ({ status_code: 0, message: 'success', data });
const mismatch = (promise, pattern) => assert.rejects(promise, (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), String(pattern));
/** A handler answering every path with `data`, except where `perPath` gives another answer. */
const answering = (data, perPath = {}) => async (req) => (Object.hasOwn(perPath, req.url.pathname) ? perPath[req.url.pathname] : ok(data));

test('the fixture tells its fields apart: the 抖音号, the two plan ids and the two products each have their own value', () => {
    assert.equal(new Set([AWEME, AAVID, PLAN_ID, EXISTING_ID, ORDER_ID, PRODUCT_A, PRODUCT_B, SAFE_ID, EXISTING_NAME]).size, 9);
});

test('readShopFacts: two GETs (user/info, get-whitelist) with only the account in the query — the start-up requests of the captured page; ecpAccountType and the flags this form reads', async () => {
    const { t, factory } = setup(fresh({ accountType: 1, whitelist: { inUniShopMultiUid: true, Hit24PurPayROI: true, hitCommissionFreeUpgrade: true } }));
    const facts = await readShopFacts(t, ACCOUNT);
    assert.deepEqual(facts, {
        ecpAccountType: 1, graph: true,
        flags: {
            inUniShopMultiUid: true, inSmartShippingInsuranceWhiteList: false, inSmartInstallmentWhiteList: false, HitOverallMarketingSuggestRoiGraph: false, hitCommissionFreeUpgrade: true,
            Hit24PurPayROI: true, inOverallMarketingWhiteList: false,
        },
    });
    assert.deepEqual(Object.keys(facts.flags), [...FLAGS]);
    assert.deepEqual(factory.sent.map((s) => [s.method, s.path, s.query, s.body]), [
        ['GET', P.userInfo, { aavid: AAVID }, null],
        ['GET', P.whitelist, { aavid: AAVID }, null],
    ]);
    assert.deepEqual(factory.sent[0].headers, [], 'a read carries no app header');
});

test('readShopFacts: the suggestion graph is on for either of its two flags (create app module 85988), off for neither; a flag that is absent is false', async () => {
    const graphOf = async (whitelist) => (await readShopFacts(setup(fresh({ whitelist })).t, ACCOUNT)).graph;
    assert.equal(await graphOf({ HitOverallMarketingSuggestRoiGraph: true }), true);
    assert.equal(await graphOf({ hitCommissionFreeUpgrade: true }), true);
    assert.equal(await graphOf({ HitOverallMarketingSuggestRoiGraph: true, hitCommissionFreeUpgrade: true }), true);
    assert.equal(await graphOf({ HitOverallMarketingSuggestRoiGraph: false, hitCommissionFreeUpgrade: false }), false);
    assert.equal(await graphOf({}), false);
    // one flag, read on its own: each of the seven is told from the others
    for (const name of FLAGS) {
        const facts = await readShopFacts(setup(fresh({ whitelist: { [name]: true } })).t, ACCOUNT);
        assert.deepEqual(Object.entries(facts.flags).filter(([, v]) => v).map(([k]) => k), [name], name);
    }
    // a key named like an Object.prototype member is not a flag
    const proto = JSON.parse('{"__proto__":{"inUniShopMultiUid":true},"constructor":{"inUniShopMultiUid":true}}');
    assert.equal((await readShopFacts(setup(fresh({ whitelist: proto })).t, ACCOUNT)).flags.inUniShopMultiUid, false);
});

test('readShopFacts: ecpAccountType is REQUIRED (an integer in every capture: 1 is Fxg, 0 is Unknown); a changed shape is SCHEMA_MISMATCH', async () => {
    for (const type of [0, 1, 2, 4]) assert.equal((await readShopFacts(setup(fresh({ accountType: type })).t, ACCOUNT)).ecpAccountType, type);
    const info = (accountInfo) => answering({}, { [P.userInfo]: ok({ accountInfo }) });
    await mismatch(readShopFacts(setup(fresh(), info({})).t, ACCOUNT), /"accountInfo.ecpAccountType" is missing, not an integer/);
    await mismatch(readShopFacts(setup(fresh(), info({ ecpAccountType: '1' })).t, ACCOUNT), /"accountInfo.ecpAccountType" is a string/);
    await mismatch(readShopFacts(setup(fresh(), info({ ecpAccountType: 1.5 })).t, ACCOUNT), /not an integer/);
    await mismatch(readShopFacts(setup(fresh(), info({ ecpAccountType: null })).t, ACCOUNT), /is null/);
    await mismatch(readShopFacts(setup(fresh(), info(undefined)).t, ACCOUNT), /"accountInfo" is missing, not an object/);
    await mismatch(readShopFacts(setup(fresh(), info([])).t, ACCOUNT), /"accountInfo" is a list/);
    await mismatch(readShopFacts(setup(fresh(), async () => ({ status_code: 0, message: 'success' })).t, ACCOUNT), /"data" is missing, not an object/);
    for (const name of FLAGS) {
        await mismatch(readShopFacts(setup(fresh({ whitelist: { [name]: 'yes' } })).t, ACCOUNT), new RegExp(`"${name}" is a string, not a boolean`));
        await mismatch(readShopFacts(setup(fresh({ whitelist: { [name]: 1 } })).t, ACCOUNT), new RegExp(`"${name}" is a number`));
    }
    await mismatch(readShopFacts(setup(fresh(), async (req) => (req.url.pathname === P.whitelist ? ok([]) : platform(fresh())(req))).t, ACCOUNT), /"data" is a list, not an object/);
});

test('readShopOption: GET get-option with the account and the page version — the captured request; two booleans, both required (captured: 4 answers)', async () => {
    const { t, factory } = setup(fresh({ option: { supportUniPromShop: true, supportNoAweme: false } }));
    assert.deepEqual(await readShopOption(t, ACCOUNT), { supportUniPromShop: true, supportNoAweme: false });
    assert.deepEqual(factory.sent.map((s) => [s.method, s.path, s.query, s.body]), [['GET', P.option, { aavid: AAVID, gfversion: GFVERSION }, null]]);
    assert.deepEqual((await readShopOption(setup(fresh({ option: { supportUniPromShop: false, supportNoAweme: true } })).t, ACCOUNT)), { supportUniPromShop: false, supportNoAweme: true });
    for (const [option, pattern] of [
        [{ supportNoAweme: false }, /"supportUniPromShop" is missing, not a boolean/], [{ supportUniPromShop: true }, /"supportNoAweme" is missing/],
        [{ supportUniPromShop: 'true', supportNoAweme: false }, /"supportUniPromShop" is a string/], [{ supportUniPromShop: 1, supportNoAweme: false }, /is a number/],
        [{ supportUniPromShop: null, supportNoAweme: false }, /is null/], [{}, /is missing/],
    ]) {
        await mismatch(readShopOption(setup(fresh({ option })).t, ACCOUNT), pattern);
    }
    await mismatch(readShopOption(setup(fresh(), async () => ok(null)).t, ACCOUNT), /"data" is null, not an object/);
});

test('readShopConfig: GET get-config-v2 with the plan page\'s own 15 flags in its own order, then the account and the version — the request of the captured uni-prom page', async () => {
    assert.deepEqual(Object.keys(SHOP_CONFIG_PARAMS), [
        'checkHasAd', 'needCreateInfo', 'checkIsNobidKeyAdvertiser', 'needCreateInfoWhenCannotCreate', 'checkHasAvailableAd', 'needPcCreateInfoHint', 'needAvailableAdInfo',
        'needHitPriorityGuidedGroup', 'needGuideInfo', 'needPriorityConfig', 'checkHasUndeletedAd', 'needAvailableAdTopPotentialProducts', 'needAvailableBrotherAd',
        'checkShowGuideForTopPotentialProducts', 'needIncentiveInfo',
    ]);
    const { t, factory } = setup();
    await readShopConfig(t, ACCOUNT);
    const sent = factory.sent[0];
    assert.deepEqual([sent.method, sent.path, sent.body], ['GET', P.config, null]);
    assert.deepEqual(Object.keys(sent.query), [...Object.keys(SHOP_CONFIG_PARAMS), 'aavid', 'gfversion']);
    assert.deepEqual(Object.values(sent.query).slice(0, 15), Array(15).fill('true'));
    assert.equal(sent.query.aavid, AAVID);
    assert.equal(sent.query.gfversion, GFVERSION);
    assert.equal(SHOP_PATHS.config, '/ad/api/creation/v1/shop-prom/get-config-v2');
    assert.deepEqual(sent.headers, []);
});

test('readShopConfig: a shop with a plan (the captured shape: hasAd, hasAvailableAd, availableAdId, availableAdInfo, no createInfo) and a shop that can create (createInfo, the page\'s code) — both read, each field as the page reads it', async () => {
    const has = await readShopConfig(setup(fresh({ hasAd: true, existingScene: 0 })).t, ACCOUNT);
    assert.deepEqual(has, {
        hasAd: true, hasAvailableAd: true, hasUndeletedAd: true, availableAdId: EXISTING_ID, availableAdName: EXISTING_NAME, existingAdlabScene: 0, hasAvailableAdInfo: true, availableAdInfoId: EXISTING_ID,
        createInfo: null, pcCreateInfoHint: null, incentive: null,
    });
    const overall = await readShopConfig(setup(fresh({ hasAd: true, existingScene: 1 })).t, ACCOUNT);
    assert.equal(overall.existingAdlabScene, 1);
    const none = await readShopConfig(setup(fresh({ createInfo: { canCreate: true, userInfo: { userId: AWEME, authTypes: [2] }, isAllowMall: true } })).t, ACCOUNT);
    assert.deepEqual(none, {
        hasAd: false, hasAvailableAd: false, hasUndeletedAd: false, availableAdId: null, availableAdName: null, existingAdlabScene: null, hasAvailableAdInfo: false, availableAdInfoId: null,
        pcCreateInfoHint: null, incentive: null,
        createInfo: { canCreate: true, userId: AWEME, userInfo: { userId: AWEME, authTypes: [2] }, isAllowMall: true },
    });
    const cannot = await readShopConfig(setup(fresh({ createInfo: { canCreate: false, userInfo: { userId: AWEME } }, pcCreateInfoHint: '3' })).t, ACCOUNT);
    assert.deepEqual([cannot.createInfo.canCreate, cannot.createInfo.isAllowMall, cannot.pcCreateInfoHint], [false, null, '3']);
    // a shop that deleted its plan: hasAd stays true, nothing is undeleted
    const deleted = await readShopConfig(setup(fresh({ deletedPlan: true })).t, ACCOUNT);
    assert.deepEqual([deleted.hasAd, deleted.hasUndeletedAd, deleted.hasAvailableAd, deleted.pcCreateInfoHint, deleted.createInfo.userId], [true, false, false, '1', AWEME]);
    // no createInfo, no userInfo, no userId: each is null, never a value
    assert.equal((await readShopConfig(setup(fresh({ createInfo: undefined })).t, ACCOUNT)).createInfo, null);
    assert.equal((await readShopConfig(setup(fresh({ createInfo: null })).t, ACCOUNT)).createInfo, null);
    assert.equal((await readShopConfig(setup(fresh({ createInfo: { canCreate: true } })).t, ACCOUNT)).createInfo.userId, null);
    assert.equal((await readShopConfig(setup(fresh({ createInfo: { canCreate: true, userInfo: null } })).t, ACCOUNT)).createInfo.userId, null);
    assert.equal((await readShopConfig(setup(fresh({ createInfo: { canCreate: true, userInfo: { userId: '' } } })).t, ACCOUNT)).createInfo.userId, null);
    assert.equal((await readShopConfig(setup(fresh({ createInfo: {} })).t, ACCOUNT)).createInfo.canCreate, null, 'canCreate that is absent is not true');
    // an id the platform sends as a JSON number that holds exactly is read as text where it only names an object to look at (availableAdId) ...
    assert.equal((await readShopConfig(setup(fresh({ configAnswer: ok({ hasAvailableAd: true, availableAdId: Number(SAFE_ID) }) })).t, ACCOUNT)).availableAdId, SAFE_ID);
    assert.equal((await readShopConfig(setup(fresh({ configAnswer: ok({ hasAvailableAd: true, availableAdInfo: { id: Number(SAFE_ID) } }) })).t, ACCOUNT)).availableAdInfoId, SAFE_ID);
    // ... but NOT for the 抖音号 that goes into the create request: the page would send the number as a number, this command sends ids as text and does not guess (and the AIGC rule reads
    // the id by its own test, which a number failed): a run that reads one stops before anything is sent
    for (const userId of [Number(SAFE_ID), 12345, 1, 9200000000000011]) {
        await mismatch(readShopConfig(setup(fresh({ createInfo: { canCreate: true, userInfo: { userId } } })).t, ACCOUNT), /"createInfo\.userInfo\.userId" is a number, not text of digits: the page would send it as a number/);
    }
    assert.equal((await readShopConfig(setup(fresh({ createInfo: { canCreate: true, userInfo: { userId: SAFE_ID } } })).t, ACCOUNT)).createInfo.userId, SAFE_ID, 'the same digits as text are the id');
});

test('readShopConfig: what the answer says about a plan the shop HAS is kept apart from what it does not say — hasUndeletedAd is true / false / null (null: the answer carries none), availableAdInfo is seen and its id is read', async () => {
    const config = (over) => setup(fresh({ configAnswer: ok({ ...over }) }));
    const read = async (over) => readShopConfig(config(over).t, ACCOUNT);
    assert.equal((await read({})).hasUndeletedAd, null, 'absent is NOT false');
    assert.equal((await read({ hasUndeletedAd: null })).hasUndeletedAd, null);
    assert.equal((await read({ hasUndeletedAd: false })).hasUndeletedAd, false);
    assert.equal((await read({ hasUndeletedAd: true })).hasUndeletedAd, true);
    assert.equal((await read({ hasAd: true })).hasAd, true, 'hasAd keeps the page\'s `!!`: absent is false');
    assert.equal((await read({})).hasAd, false);
    // availableAdInfo: absent, present without an id, present naming a plan
    assert.deepEqual([(await read({})).hasAvailableAdInfo, (await read({})).availableAdInfoId], [false, null]);
    assert.deepEqual([(await read({ availableAdInfo: null })).hasAvailableAdInfo, (await read({ availableAdInfo: null })).availableAdInfoId], [false, null]);
    const bare = await read({ availableAdInfo: {} });
    assert.deepEqual([bare.hasAvailableAdInfo, bare.availableAdInfoId, bare.availableAdName, bare.existingAdlabScene], [true, null, null, null]);
    const named = await read({ availableAdInfo: { id: EXISTING_ID, name: EXISTING_NAME } });
    assert.deepEqual([named.hasAvailableAdInfo, named.availableAdInfoId, named.availableAdId], [true, EXISTING_ID, null], 'availableAdId and availableAdInfo.id are two fields: each read on its own');
    await mismatch(read({ availableAdInfo: { id: {} } }), /"availableAdInfo\.id" is an object, not an id/);
    await mismatch(read({ availableAdInfo: { id: 'abc' } }), /"availableAdInfo\.id" is a string, not an id/);
    await mismatch(read({ availableAdInfo: { id: 1000000000000000099 } }), /"availableAdInfo\.id" is a number that cannot be read exactly/);
    await mismatch(read({ hasUndeletedAd: 'false' }), /"hasUndeletedAd" is a string, not a boolean/);
});

test('readShopConfig: the incentive the page labels its button with — the platform\'s amount is in 1/100000 yuan and the page divides it by 100000 (Cn3): amountYuan is what the label says, rawAmount what was sent; a changed type is SCHEMA_MISMATCH', async () => {
    const read = async (incentiveInfo) => (await readShopConfig(setup(fresh({ incentiveInfo })).t, ACCOUNT)).incentive;
    assert.equal(UNITS_PER_YUAN, 100000);
    assert.equal(await read(undefined), null);
    assert.equal(await read(null), null);
    assert.deepEqual(await read({ incentiveAmount: 5000000, estimateExposure: 1200 }), { amountYuan: 50, rawAmount: 5000000, exposure: 1200 }, '5000000 units are 50 yuan: the page writes 「50元推商品红包」');
    assert.deepEqual(await read({ incentiveAmount: '5050000', estimateExposure: '1200' }), { amountYuan: 50.5, rawAmount: 5050000, exposure: 1200 }, 'plain decimal text counts, as the page\'s Number() reads it');
    assert.deepEqual(await read({}), { amountYuan: null, rawAmount: null, exposure: null });
    assert.deepEqual(await read({ incentiveAmount: 0, estimateExposure: 0 }), { amountYuan: 0, rawAmount: 0, exposure: 0 }, 'a real 0 stays 0');
    assert.deepEqual(await read({ incentiveAmount: 700 }), { amountYuan: 0.007, rawAmount: 700, exposure: null });
    // the page rounds the raw value to a whole unit first (currency, precision 5): 0.4 is 0 (no label), 0.5 is one unit
    assert.equal((await read({ incentiveAmount: 0.4 })).amountYuan, 0);
    assert.equal((await read({ incentiveAmount: 0.5 })).amountYuan, 0.00001);
    assert.equal((await read({ incentiveAmount: 123 })).amountYuan, 0.00123);
    // the exposure is a precision-0 currency in the page: a whole number
    assert.equal((await read({ estimateExposure: 1200.6 })).exposure, 1201);
    assert.equal((await read({ estimateExposure: '1200.4' })).exposure, 1200);
    const config = (over) => setup(fresh({ configAnswer: ok({ hasAvailableAd: false, ...over }) }));
    await mismatch(readShopConfig(config({ incentiveInfo: [] }).t, ACCOUNT), /"incentiveInfo" is a list, not an object/);
    await mismatch(readShopConfig(config({ incentiveInfo: 'x' }).t, ACCOUNT), /"incentiveInfo" is a string, not an object/);
    await mismatch(readShopConfig(config({ incentiveInfo: { incentiveAmount: 'lots' } }).t, ACCOUNT), /"incentiveInfo.incentiveAmount" is a string \(not a plain decimal\)/);
    await mismatch(readShopConfig(config({ incentiveInfo: { incentiveAmount: -1 } }).t, ACCOUNT), /negative/);
    await mismatch(readShopConfig(config({ incentiveInfo: { estimateExposure: {} } }).t, ACCOUNT), /"incentiveInfo.estimateExposure" is an object/);
});

test('incentiveYuan: what the page writes before 「元」 — the raw units rounded to a whole one, then divided by 100000 (exact decimals, not float noise)', () => {
    for (const [units, yuan] of [[5000000, 50], [5050000, 50.5], [1, 0.00001], [99999, 0.99999], [100000, 1], [12345678901, 123456.78901], [0, 0], [0.4, 0], [0.5, 0.00001], [1e12, 10000000], [250, 0.0025]]) {
        assert.equal(incentiveYuan(units), yuan, String(units));
    }
    // the printed figure is the plain decimal, never an exponent or a long tail
    for (const units of [1, 7, 123, 99999, 5000000, 12345678901]) assert.match(String(incentiveYuan(units)), /^\d+(\.\d{1,5})?$/, String(units));
});

test('readShopConfig: hasAd is read the way the page reads it (`!!`): absent is false; a changed type anywhere is SCHEMA_MISMATCH, an id that lost its digits included', async () => {
    const config = (over) => setup(fresh({ configAnswer: ok({ hasAvailableAd: false, ...over }) }));
    assert.equal((await readShopConfig(config({}).t, ACCOUNT)).hasAd, false);
    assert.equal((await readShopConfig(config({ hasAd: null }).t, ACCOUNT)).hasAd, false);
    assert.equal((await readShopConfig(config({ hasAd: true }).t, ACCOUNT)).hasAd, true);
    const cases = [
        [{ hasAd: 'yes' }, /"hasAd" is a string, not a boolean/], [{ hasAd: 1 }, /"hasAd" is a number/], [{ hasAvailableAd: 'x' }, /"hasAvailableAd" is a string/], [{ hasUndeletedAd: [] }, /"hasUndeletedAd" is a list/],
        [{ createInfo: 'x' }, /"createInfo" is a string, not an object/], [{ createInfo: [] }, /"createInfo" is a list/],
        [{ createInfo: { canCreate: 'true' } }, /"createInfo.canCreate" is a string, not a boolean/], [{ createInfo: { canCreate: 1 } }, /"createInfo.canCreate" is a number/],
        [{ createInfo: { userInfo: 'x' } }, /"createInfo.userInfo" is a string, not an object/], [{ createInfo: { userInfo: [] } }, /"createInfo.userInfo" is a list/],
        [{ createInfo: { userInfo: { userId: {} } } }, /"createInfo.userInfo.userId" is an object, not an id/], [{ createInfo: { userInfo: { userId: 'abc' } } }, /"createInfo.userInfo.userId" is a string, not an id/],
        [{ createInfo: { userInfo: { userId: 9200000000000011 } } }, /"createInfo.userInfo.userId" is a number, not text of digits/], [{ createInfo: { userInfo: { userId: 0 } } }, /"createInfo.userInfo.userId" is a number, not text of digits/],
        [{ createInfo: { userInfo: { userId: true } } }, /"createInfo.userInfo.userId" is a boolean, not an id/],
        [{ createInfo: { isAllowMall: 'yes' } }, /"createInfo.isAllowMall" is a string, not a boolean/],
        [{ pcCreateInfoHint: 1 }, /"pcCreateInfoHint" is a number, not text/], [{ pcCreateInfoHint: {} }, /"pcCreateInfoHint" is an object/],
        [{ availableAdInfo: 'x' }, /"availableAdInfo" is a string, not an object/], [{ availableAdInfo: [] }, /"availableAdInfo" is a list/],
        [{ availableAdInfo: { autoManageCmd: 'x' } }, /"availableAdInfo.autoManageCmd" is a string/], [{ availableAdInfo: { autoManageCmd: { adlabScene: '1' } } }, /"availableAdInfo.autoManageCmd.adlabScene" is a string, not an integer/],
        [{ availableAdInfo: { autoManageCmd: { adlabScene: 1.5 } } }, /not an integer/], [{ availableAdInfo: { name: 5 } }, /"availableAdInfo.name" is a number, not text/],
        [{ availableAdId: {} }, /"availableAdId" is an object, not an id/], [{ availableAdId: 'abc' }, /"availableAdId" is a string, not an id/], [{ availableAdId: 1000000000000000099 }, /cannot be read exactly/],
    ];
    for (const [over, pattern] of cases) await mismatch(readShopConfig(config(over).t, ACCOUNT), pattern);
    await mismatch(readShopConfig(setup(fresh({ configAnswer: { status_code: 0, message: 'success' } })).t, ACCOUNT), /"data" is missing, not an object/);
    await mismatch(readShopConfig(setup(fresh({ configAnswer: ok([]) })).t, ACCOUNT), /"data" is a list/);
    // what the page does not read is not checked: an unknown key, a guideInfo of any shape
    const extra = await readShopConfig(config({ guideInfo: 'x', somethingNew: [1, 2], priorityConfig: 3 }).t, ACCOUNT);
    assert.equal(extra.hasAd, false);
});

test('the platform\'s refusal, a login and a wall pass through the shop reads unchanged: its code and words, exit 77, exit 76', async () => {
    for (const read of [readShopFacts, readShopOption, readShopConfig]) {
        await assert.rejects(read(setup(fresh(), async () => ({ status_code: 50001, message: '系统繁忙' })).t, ACCOUNT), (e) => e instanceof DyError && e.code === 'PLATFORM_ERROR' && /50001.*系统繁忙/.test(e.message));
        await assert.rejects(read(setup(fresh(), async () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })).t, ACCOUNT), (e) => e instanceof DyError && e.exitCode === 77);
        await assert.rejects(read(setup(fresh(), async () => raw({ sent: true, status: 429, responseURL: 'https://x', contentType: 'application/json', text: '{}', headerNames: [] })).t, ACCOUNT), (e) => e instanceof DyError && e.exitCode === 76);
    }
});

test('readShopBudgetSuggestion: one signed POST of the form\'s input (`m` of the budget module) — the 抖音号, 控成本, externalAction 96, no deep goal; the answer clamped to 300 ~ 999999999.99 and rounded to whole yuan', async () => {
    const seen = [];
    const { t, factory } = setup(fresh({ budgetData: { budget: 520.4, budgetMin: 400, budgetMax: 6000 } }), async (req) => { seen.push(req); return platform(fresh({ budgetData: { budget: 520.4, budgetMin: 400, budgetMax: 6000 } }))(req); });
    const got = await readShopBudgetSuggestion(t, ACCOUNT, { userId: AWEME });
    assert.deepEqual(got, { available: true, reason: null, budget: 520, budgetMin: 400, budgetMax: 6000 });
    assert.equal(factory.sent.length, 1);
    assert.deepEqual([factory.sent[0].method, factory.sent[0].path, factory.sent[0].query], ['POST', P.budgetSuggestion, { aavid: AAVID, gfversion: GFVERSION }]);
    assert.equal(JSON.stringify(seen[0].body), JSON.stringify({ awemeId: AWEME, smartBidType: 0, externalAction: 96, marGoal: 1, blockProductList: [], isUniPromShop: true, deepExternalAction: null }));
    assert.equal(JSON.stringify(budgetSuggestionInput({ userId: AWEME })), JSON.stringify(seen[0].body));
    assert.equal(budgetSuggestionInput({ userId: null }).awemeId, '0', 'the page sends "0" when there is no 抖音号');
    assert.equal(budgetSuggestionInput({ userId: undefined }).awemeId, '0');
    const header = (name) => factory.sent[0].headers.find(([k]) => k === name);
    assert.ok(header('qc-auth') && header('qc-date') && header('qc-key'), 'signed like the page signs a POST');
});

test('readShopBudgetSuggestion: the page\'s normalisation — clamp to [300, 999999999.99], then round to whole yuan; a number is a suggestion, anything absent is not', async () => {
    const budgetOf = async (data) => readShopBudgetSuggestion(setup(fresh({ budgetData: data })).t, ACCOUNT, { userId: AWEME });
    for (const [raw, expected] of [[520.4, 520], [520.5, 521], [520.6, 521], [100, 300], [0, 300], [299.4, 300], [300, 300], [7e9, 1000000000], ['800', 800], ['520.5', 521]]) {
        const got = await budgetOf({ budget: raw });
        assert.equal(got.available, true, String(raw));
        assert.equal(got.budget, expected, String(raw));
    }
    const none = await budgetOf({ budgetMin: 100 });
    assert.deepEqual(none, { available: false, reason: 'the answer carries no budget', budget: null, budgetMin: 100, budgetMax: null });
    assert.equal((await budgetOf({ budget: null })).available, false);
    assert.deepEqual((await budgetOf({ budget: 600, budgetMin: 0, budgetMax: 0 })), { available: true, reason: null, budget: 600, budgetMin: 0, budgetMax: 0 }, 'a real 0 stays 0 here; the range rule reads it as "not set"');
    assert.deepEqual((await budgetOf({ budget: 600, budgetMin: '450', budgetMax: '9000.5' })), { available: true, reason: null, budget: 600, budgetMin: 450, budgetMax: 9000.5 });
    for (const [data, pattern] of [
        [{ budget: 'lots' }, /"budget" is a string \(not a plain decimal\)/], [{ budget: {} }, /"budget" is an object/], [{ budget: -5 }, /negative/], [{ budget: 500, budgetMin: 'x' }, /"budgetMin" is a string/],
        [{ budget: 500, budgetMax: [] }, /"budgetMax" is a list/], [{ budget: true }, /"budget" is a boolean/],
    ]) await mismatch(budgetOf(data), pattern);
    await mismatch(readShopBudgetSuggestion(setup(fresh({ budgetAnswer: { status_code: 0, message: 'success' } })).t, ACCOUNT, { userId: AWEME }), /"data" is missing, not an object/);
});

test('readShopBudgetSuggestion: the platform\'s refusal of the read is "not available" with its words (the page goes on without it); a login, a wall and a changed shape stop the run', async () => {
    const refused = await readShopBudgetSuggestion(setup(fresh({ budgetRefuse: true })).t, ACCOUNT, { userId: AWEME });
    assert.equal(refused.available, false);
    assert.match(refused.reason, /40003.*建议预算暂不可用/);
    assert.deepEqual([refused.budget, refused.budgetMin, refused.budgetMax], [null, null, null]);
    await assert.rejects(readShopBudgetSuggestion(setup(fresh(), async () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })).t, ACCOUNT, { userId: AWEME }), (e) => e instanceof DyError && e.exitCode === 77);
    await assert.rejects(readShopBudgetSuggestion(setup(fresh(), async () => raw({ sent: true, status: 429, responseURL: 'https://x', contentType: 'application/json', text: '{}', headerNames: [] })).t, ACCOUNT, { userId: AWEME }), (e) => e instanceof DyError && e.exitCode === 76);
    await assert.rejects(readShopBudgetSuggestion(setup(fresh(), async () => raw({ sent: false, error: 'no tab' })).t, ACCOUNT, { userId: AWEME }), (e) => e instanceof DyError && e.code === 'NOT_SENT');
});

test('readShopPromotion: one GET with only the account in its query (the captured request); the captured answer is two booleans — a flag absent is false, ThemeStage (the page\'s code) counts when it is anything but null', async () => {
    const { t, factory } = setup(fresh());
    assert.deepEqual(await readShopPromotion(t, ACCOUNT), { available: true, reason: null, hit520: false, hit618: false, themeStage: null, active: false });
    assert.deepEqual(factory.sent.map((s) => [s.method, s.path, s.query, s.body]), [['GET', P.promotion, { aavid: AAVID, gfversion: GFVERSION }, null]]);
    assert.equal(SHOP_PATHS.promotion, '/ad/api/promotion/agw/IsAdvHitGrandPromotion');
    assert.deepEqual(factory.sent[0].headers, [], 'a read carries no app header');
    const read = (promotion) => readShopPromotion(setup(fresh({ promotion })).t, ACCOUNT);
    const shape = (r) => [r.hit520, r.hit618, r.themeStage, r.active];
    assert.deepEqual(shape(await read({ IsHit520: true, IsHit618: false })), [true, false, null, true]);
    assert.deepEqual(shape(await read({ IsHit520: false, IsHit618: true })), [false, true, null, true]);
    assert.deepEqual(shape(await read({ IsHit520: false, IsHit618: false, ThemeStage: 2 })), [false, false, 2, true]);
    assert.deepEqual(shape(await read({ ThemeStage: '3' })), [false, false, '3', true]);
    assert.deepEqual(shape(await read({ ThemeStage: 0 })), [false, false, 0, true], 'the page tests `ThemeStage != null`: a 0 is a stage');
    assert.deepEqual(shape(await read({ ThemeStage: '' })), [false, false, '', true], 'and so is an empty text');
    assert.deepEqual(shape(await read({ ThemeStage: null })), [false, false, null, false]);
    assert.deepEqual(shape(await read({})), [false, false, null, false], 'flags that are absent are false, as the page\'s `!!`');
    assert.deepEqual(shape(await read({ IsHit520: null, IsHit618: null })), [false, false, null, false]);
    assert.deepEqual(shape(await read({ IsHit520: true, IsHit618: true, ThemeStage: 1 })), [true, true, 1, true]);
    // a key named like an Object.prototype member is not a flag
    assert.equal((await read(JSON.parse('{"__proto__":{"IsHit520":true},"constructor":{"IsHit618":true}}'))).active, false);
});

test('readShopPromotion: a changed TYPE is SCHEMA_MISMATCH (never "no promotion"); the platform\'s refusal is "not available" with its words; a login, a wall and a request that was not sent stop the run', async () => {
    const read = (promotion) => readShopPromotion(setup(fresh({ promotion })).t, ACCOUNT);
    await mismatch(read({ IsHit520: 'yes' }), /"IsHit520" is a string, not a boolean/);
    await mismatch(read({ IsHit618: 1 }), /"IsHit618" is a number, not a boolean/);
    await mismatch(read({ IsHit520: [] }), /"IsHit520" is a list/);
    await mismatch(read({ ThemeStage: true }), /"ThemeStage" is a boolean, not a number or text/);
    await mismatch(read({ ThemeStage: {} }), /"ThemeStage" is an object, not a number or text/);
    await mismatch(read({ ThemeStage: [1] }), /"ThemeStage" is a list, not a number or text/);
    const answer = (promotionAnswer) => readShopPromotion(setup(fresh({ promotionAnswer })).t, ACCOUNT);
    await mismatch(answer({ status_code: 0, message: 'success' }), /"data" is missing, not an object/);
    await mismatch(answer(ok([])), /"data" is a list, not an object/);
    await mismatch(answer(ok(null)), /"data" is null, not an object/);
    // the platform's own refusal: the page goes on without the flag, so does the command — and it says so
    const refused = await readShopPromotion(setup(fresh({ promotionRefuse: true })).t, ACCOUNT);
    assert.equal(refused.available, false);
    assert.match(refused.reason, /40004.*大促标志暂不可用/);
    assert.deepEqual([refused.hit520, refused.hit618, refused.themeStage, refused.active], [false, false, null, false]);
    await assert.rejects(readShopPromotion(setup(fresh(), async () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })).t, ACCOUNT), (e) => e instanceof DyError && e.exitCode === 77);
    await assert.rejects(readShopPromotion(setup(fresh(), async () => raw({ sent: true, status: 429, responseURL: 'https://x', contentType: 'application/json', text: '{}', headerNames: [] })).t, ACCOUNT), (e) => e instanceof DyError && e.exitCode === 76);
    await assert.rejects(readShopPromotion(setup(fresh(), async () => raw({ sent: false, error: 'no tab' })).t, ACCOUNT), (e) => e instanceof DyError && e.code === 'NOT_SENT');
});

test('readShopRisk: a platform rejection of order_create is a STOP (76), with or without display text; an ordinary decision passes', async () => {
    const decision = await readShopRisk(setup(fresh()).t, ACCOUNT);
    assert.equal(decision.reject, false);
    const rejectWith = (over) => readShopRisk(setup(fresh({ riskDecision: { decision: { reject: true, ...over } } })).t, ACCOUNT);
    await assert.rejects(rejectWith({ rejectShowMsg: '当前账户存在风险' }), (e) => e instanceof DyError && e.exitCode === 76 && /当前账户存在风险/.test(e.message));
    await assert.rejects(rejectWith({}), (e) => e instanceof DyError && e.exitCode === 76 && /no display message/.test(e.message));
    await mismatch(readShopRisk(setup(fresh({ riskDecision: { decision: { reject: 'no' } } })).t, ACCOUNT), /"reject" is a string, not a boolean/);
    await mismatch(readShopRisk(setup(fresh({ riskDecision: {} })).t, ACCOUNT), /"decision" is missing, not an object/);
});

const storedPlan = (over = {}) => {
    const { body } = buildShopBody({ userId: AWEME, budgetUnits: '40050000', roi: 2.5, name: '2026/9/30_乘方全店托管_13:05:09', aigc: true });
    const detail = detailFromShopBody(PLAN_ID, body);
    over.tamper?.(detail);
    return detail;
};
const planState = (detail) => fresh({ plans: { [PLAN_ID]: detail } });

test('readShopPlan: the created plan\'s ad-detail-plus (the request `qianchuan campaign-detail` sends) — the facts every create sets, and overallRoiCostItems', async () => {
    const { t, factory } = setup(planState(storedPlan()));
    const row = await readShopPlan(t, ACCOUNT, PLAN_ID);
    assert.deepEqual([factory.sent[0].method, factory.sent[0].path, factory.sent[0].query], ['GET', P.detail, { adid: PLAN_ID, aavid: AAVID, gfversion: GFVERSION }]);
    assert.equal(row.id, PLAN_ID);
    assert.equal(row.name, '2026/9/30_乘方全店托管_13:05:09');
    assert.equal(row.budget, '40050000');
    assert.equal(row.ecpRoi2Goal, 2.5);
    assert.deepEqual([row.marGoal, row.budgetMode, row.smartBidType, row.deepExternalAction, row.scheduleType, row.qcpxMode], [1, 0, 0, 576, 1, 2]);
    assert.deepEqual(row.overallRoiCostItems, [3, 4]);
    assert.deepEqual(row.awemeUserIds, [AWEME]);
    assert.equal(row.enableAigcCreative, true);
    assert.deepEqual([row.autoManage.adlabScene, row.autoManage.adlabMode, row.autoManage.enableAutoManage], [1, 1, true]);
    assert.deepEqual(row.productIds, [PRODUCT_A, PRODUCT_B]);
});

test('readShopPlan: a detail without the list reads null (nothing read), never []; a wrong type, an item that is not an integer, another plan\'s id, an empty answer are SCHEMA_MISMATCH', async () => {
    const read = (tamper) => readShopPlan(setup(planState(storedPlan({ tamper }))).t, ACCOUNT, PLAN_ID);
    assert.equal((await read((d) => { delete d.adDetailInfo.overallRoiCostItems; })).overallRoiCostItems, null);
    assert.equal((await read((d) => { d.adDetailInfo.overallRoiCostItems = null; })).overallRoiCostItems, null);
    assert.deepEqual((await read((d) => { d.adDetailInfo.overallRoiCostItems = []; })).overallRoiCostItems, [], 'an empty list the platform sent is a list');
    await mismatch(read((d) => { d.adDetailInfo.overallRoiCostItems = 'x'; }), /overallRoiCostItems/);
    await mismatch(read((d) => { d.adDetailInfo.overallRoiCostItems = { a: 1 }; }), /overallRoiCostItems/);
    await mismatch(read((d) => { d.adDetailInfo.overallRoiCostItems = [3, '4']; }), /"overallRoiCostItems" holds something that is not an integer/);
    await mismatch(read((d) => { d.adDetailInfo.overallRoiCostItems = [3, 4.5]; }), /not an integer/);
    await mismatch(read((d) => { d.adDetailInfo.id = EXISTING_ID; }), /not the plan asked for/);
    await mismatch(readShopPlan(setup(fresh()).t, ACCOUNT, PLAN_ID), /carries no plan detail/);
    await mismatch(read((d) => { d.adDetailInfo.budget = {}; }), /"budget" is an object/);
    await mismatch(read((d) => { d.adDetailInfo.ecpRoi2Goal = 'high'; }), /"ecpRoi2Goal"/);
    await mismatch(read((d) => { d.boundUser = {}; }), /"boundUser" is an object/);
});
