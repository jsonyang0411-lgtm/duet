import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    findPlansByName, planFacts, productDetailRequest, readAccountFacts, readAwemeRow, readCreatedPlan, readDangerWords, readNameExists, readNobidAigc, readProducts,
    readSuggestedBudget, readSuggestedEstimate,
} from '../src/commands/qianchuan/create-reads.mjs';
import {
    AAVID, AWEME, AWEME2, GFVERSION, NAME, NICK, P, P1, P2, P3, PLAN_ID, awemeRow, detailFromBody, fresh, pageFactory, platform, product, raw,
} from './qianchuan-create-helpers.mjs';

// The reads a plan-create command makes: each request equals what the page sends (a capture where there is one, the page's code where there is not — said in the
// test), each answer is checked against the shape it has been seen to have, and a changed answer is SCHEMA_MISMATCH, never an empty result. Every value is made up.

const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };
const setup = (state = fresh(), handler = platform(state)) => {
    const factory = pageFactory(handler);
    return { state, factory, t: factory.make(SITES.qianchuan) };
};
const mismatch = (promise, pattern) => assert.rejects(promise, (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), String(pattern));
const platformError = (promise, code, pattern) => assert.rejects(promise, (err) => err instanceof DyError && err.code === code && pattern.test(err.message));
const sentOf = (factory) => factory.sent;

test('readAccountFacts: two GETs (user/info, get-whitelist) with only the account in the query — the requests of the captured create page', async () => {
    const { t, factory } = setup();
    const facts = await readAccountFacts(t, ACCOUNT);
    assert.deepEqual(facts, { advertiserRole: null, isDouyinRetail: null, aigcFeature: true, hitProductNobidAllowList: false, uniMaterialUnlimited: false, defaultOpenMaterialType: false, inFrozenStarWhiteList: false, dualCommissionCreationDeliveryLogic: false });
    assert.deepEqual(sentOf(factory).map((s) => [s.method, s.path, s.query, s.body]), [
        ['GET', P.userInfo, { aavid: AAVID }, null],
        ['GET', P.whitelist, { aavid: AAVID }, null],
    ]);
    assert.deepEqual(sentOf(factory)[0].headers, [], 'a read carries no app header');
});

test('readAccountFacts: the AIGC feature is on only for version 1 of the page\'s A/B parameter; the two whitelist flags are read as booleans, absent is false', async () => {
    const cases = [
        [{ 'qianchuan-product-roi2-aigc-default-open': { version: 1 } }, true],
        [{ 'qianchuan-product-roi2-aigc-default-open': { version: 0 } }, false],
        [{ 'qianchuan-product-roi2-aigc-default-open': { version: 2 } }, false],
        [{ 'qianchuan-product-roi2-aigc-default-open': { version: '1' } }, false],
        [{ 'qianchuan-product-roi2-aigc-default-open': {} }, false],
        [{ 'qianchuan-product-roi2-aigc-default-open': 1 }, false],
        [{ 'qianchuan-product-roi2-aigc-default-open': null }, false],
        [{ 'qianchuan-live-roi2-aigc-default-open': { version: 1 } }, false],
        [{}, false],
    ];
    for (const [params, expected] of cases) {
        const { t } = setup(fresh({ abParams: params }));
        assert.equal((await readAccountFacts(t, ACCOUNT)).aigcFeature, expected, JSON.stringify(params));
    }
    // a key named like an Object.prototype member is not the feature
    const proto = JSON.parse('{"__proto__":{"version":1},"constructor":{"version":1}}');
    assert.equal((await readAccountFacts(setup(fresh({ abParams: JSON.stringify(proto) })).t, ACCOUNT)).aigcFeature, false);
    const flags = await readAccountFacts(setup(fresh({ whitelist: { hitProductNobidAllowList: true, uni_material_unlimited: true } })).t, ACCOUNT);
    assert.deepEqual([flags.hitProductNobidAllowList, flags.uniMaterialUnlimited], [true, true]);
    const one = await readAccountFacts(setup(fresh({ whitelist: { hitProductNobidAllowList: true } })).t, ACCOUNT);
    assert.deepEqual([one.hitProductNobidAllowList, one.uniMaterialUnlimited], [true, false]);
    const other = await readAccountFacts(setup(fresh({ whitelist: { uni_material_unlimited: true } })).t, ACCOUNT);
    assert.deepEqual([other.hitProductNobidAllowList, other.uniMaterialUnlimited], [false, true]);
    // the two flags the 推直播间 page reads
    const live = await readAccountFacts(setup(fresh({ whitelist: { default_open_material_type: true } })).t, ACCOUNT);
    assert.deepEqual([live.defaultOpenMaterialType, live.inFrozenStarWhiteList, live.uniMaterialUnlimited], [true, false, false]);
    const star = await readAccountFacts(setup(fresh({ whitelist: { inFrozenStarWhiteList: true } })).t, ACCOUNT);
    assert.deepEqual([star.defaultOpenMaterialType, star.inFrozenStarWhiteList], [false, true]);
    // the flag the page's ROI-goal check reads (index~103 @58800): on, the page holds the goal below a server-given cap this run does not read
    const dual = await readAccountFacts(setup(fresh({ whitelist: { dualCommissionCreationDeliveryLogic: true } })).t, ACCOUNT);
    assert.deepEqual([dual.dualCommissionCreationDeliveryLogic, dual.hitProductNobidAllowList, dual.inFrozenStarWhiteList], [true, false, false]);
    assert.equal((await readAccountFacts(setup(fresh({ whitelist: { dualCommissionCreationDeliveryLogic: false } })).t, ACCOUNT)).dualCommissionCreationDeliveryLogic, false);
});

test('readAccountFacts: no abInfo, or no parameters, is the page\'s "{}" (feature off); a changed shape is SCHEMA_MISMATCH', async () => {
    assert.equal((await readAccountFacts(setup(fresh({ abParams: undefined })).t, ACCOUNT)).aigcFeature, false);
    const handlerWith = (abInfo) => async (req) => (req.url.pathname === P.userInfo ? { status_code: 0, message: 'success', data: { abInfo } } : { status_code: 0, message: 'success', data: {} });
    assert.equal((await readAccountFacts(setup(fresh(), handlerWith({ rspType: 1 })).t, ACCOUNT)).aigcFeature, false);
    assert.equal((await readAccountFacts(setup(fresh(), handlerWith({ parameters: null })).t, ACCOUNT)).aigcFeature, false);
    await mismatch(readAccountFacts(setup(fresh(), handlerWith('text')).t, ACCOUNT), /"abInfo" is a string, not an object/);
    await mismatch(readAccountFacts(setup(fresh(), handlerWith(['x'])).t, ACCOUNT), /"abInfo" is a list/);
    await mismatch(readAccountFacts(setup(fresh(), handlerWith({ parameters: { a: 1 } })).t, ACCOUNT), /not a JSON text/);
    await mismatch(readAccountFacts(setup(fresh(), handlerWith({ parameters: '{not json' })).t, ACCOUNT), /not valid JSON/);
    await mismatch(readAccountFacts(setup(fresh(), handlerWith({ parameters: '[1]' })).t, ACCOUNT), /not a JSON object/);
    await mismatch(readAccountFacts(setup(fresh(), handlerWith({ parameters: '"x"' })).t, ACCOUNT), /not a JSON object/);
    await mismatch(readAccountFacts(setup(fresh({ whitelist: { hitProductNobidAllowList: 'yes' } })).t, ACCOUNT), /"hitProductNobidAllowList" is a string, not a boolean/);
    await mismatch(readAccountFacts(setup(fresh({ whitelist: { uni_material_unlimited: 1 } })).t, ACCOUNT), /"uni_material_unlimited" is a number/);
    await mismatch(readAccountFacts(setup(fresh({ whitelist: { default_open_material_type: 'y' } })).t, ACCOUNT), /"default_open_material_type" is a string/);
    await mismatch(readAccountFacts(setup(fresh({ whitelist: { inFrozenStarWhiteList: [] } })).t, ACCOUNT), /"inFrozenStarWhiteList" is a list/);
    await mismatch(readAccountFacts(setup(fresh({ whitelist: { dualCommissionCreationDeliveryLogic: 'on' } })).t, ACCOUNT), /"dualCommissionCreationDeliveryLogic" is a string, not a boolean/);
    const noData = async (req) => (req.url.pathname === P.whitelist ? { status_code: 0, message: 'success' } : { status_code: 0, message: 'success', data: {} });
    await mismatch(readAccountFacts(setup(fresh(), noData).t, ACCOUNT), /"data" is missing, not an object/);
});

test('readAccountFacts: the platform\'s own refusal and a login answer pass through with their code and words', async () => {
    const refuse = async () => ({ status_code: 50001, message: '系统繁忙' });
    await platformError(readAccountFacts(setup(fresh(), refuse).t, ACCOUNT), 'PLATFORM_ERROR', /50001.*系统繁忙/);
    const login = async () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' });
    await assert.rejects(readAccountFacts(setup(fresh(), login).t, ACCOUNT), (err) => err instanceof DyError && err.exitCode === 77);
    const wall = async () => raw({ sent: true, status: 429, responseURL: 'https://qianchuan.jinritemai.com/x', contentType: 'application/json', text: '{}', headerNames: [] });
    await assert.rejects(readAccountFacts(setup(fresh(), wall).t, ACCOUNT), (err) => err instanceof DyError && err.exitCode === 76);
});

// ---------------------------------------------------------------------------------------------------------------------

test('readAwemeRow: the picker\'s request (the captured one of qianchuan aweme-accounts), the chosen account\'s row as sent, complete false once found', async () => {
    const { t, factory } = setup();
    const r = await readAwemeRow(t, ACCOUNT, AWEME);
    assert.equal(r.row.userId, AWEME);
    assert.equal(r.complete, false);
    assert.deepEqual(sentOf(factory).map((s) => [s.method, s.path, s.query]), [['GET', P.awemeList, {
        page: '1', pageSize: '10', marGoal: '1', entry: '1', action: '1', needCanApply: '0', aavid: AAVID, gfversion: GFVERSION,
    }]]);
});

test('readAwemeRow: pages are followed (10 rows a page) until the row is found; a list read to its end without it answers row null, complete true', async () => {
    const many = Array.from({ length: 23 }, (_, i) => awemeRow({ userId: `92000000000001${String(i).padStart(2, '0')}`, awemeUserInfo: { id: '1', name: 'n', uniqueId: 'u', showId: 's', shortId: 'h' } }));
    many[17] = awemeRow({ userId: AWEME2 });
    const one = setup(fresh({ awemes: many }));
    const found = await readAwemeRow(one.t, ACCOUNT, AWEME2);
    assert.equal(found.row.userId, AWEME2);
    assert.deepEqual(sentOf(one.factory).map((s) => s.query.page), ['1', '2']);
    const none = setup(fresh({ awemes: many }));
    const missing = await readAwemeRow(none.t, ACCOUNT, AWEME);
    assert.deepEqual([missing.row, missing.complete], [null, true]);
    assert.deepEqual(sentOf(none.factory).map((s) => s.query.page), ['1', '2', '3'], 'the third page has 3 rows: a short page is the end');
    const empty = setup(fresh({ awemes: [] }));
    assert.deepEqual(await readAwemeRow(empty.t, ACCOUNT, AWEME), { row: null, complete: true });
});

test('readAwemeRow: stopping at the page limit is not "not there": complete false', async () => {
    const many = Array.from({ length: 40 }, (_, i) => awemeRow({ userId: `92000000000002${String(i).padStart(2, '0')}` }));
    const { t, factory } = setup(fresh({ awemes: many }));
    const r = await readAwemeRow(t, ACCOUNT, AWEME, { maxPages: 2, pageSize: 10 });
    assert.deepEqual([r.row, r.complete], [null, false]);
    assert.equal(sentOf(factory).length, 2);
});

test('readAwemeRow: only the CHOSEN row is checked in full — another account\'s odd row is not this run\'s business; a broken chosen row is SCHEMA_MISMATCH naming the field', async () => {
    const odd = { userId: '9200000000000099', unexpected: true };
    const ok = setup(fresh({ awemes: [odd, awemeRow()] }));
    assert.equal((await readAwemeRow(ok.t, ACCOUNT, AWEME)).row.userId, AWEME);
    const broken = awemeRow();
    delete broken.hasShopPermission;
    await mismatch(readAwemeRow(setup(fresh({ awemes: [broken] })).t, ACCOUNT, AWEME), /hasShopPermission/);
    const wrong = awemeRow({ authTypes: 'official' });
    await mismatch(readAwemeRow(setup(fresh({ awemes: [wrong] })).t, ACCOUNT, AWEME), /authTypes/);
    // a row without a userId, a listing that is not a list, a total that is not a count
    await mismatch(readAwemeRow(setup(fresh({ awemes: [{ noId: 1 }] })).t, ACCOUNT, AWEME), /has no userId/);
    const noList = async () => ({ status_code: 0, message: 'success', data: { pagination: { totalNum: '1' } } });
    await mismatch(readAwemeRow(setup(fresh(), noList).t, ACCOUNT, AWEME), /"bindAwemeUserInfos" is missing, not a list/);
    const badTotal = async () => ({ status_code: 0, message: 'success', data: { bindAwemeUserInfos: [], pagination: { totalNum: 'many' } } });
    await mismatch(readAwemeRow(setup(fresh(), badTotal).t, ACCOUNT, AWEME), /not a row count/);
});

test('readAwemeRow: the page builds every id from awemeUserInfo.id — a chosen row where it is not the userId (or not text) is SCHEMA_MISMATCH; a total smaller than the rows read is a contradiction', async () => {
    const other = awemeRow({ awemeUserInfo: { id: AWEME2, name: NICK, uniqueId: 'u', showId: 's', shortId: 'h' } });
    await mismatch(readAwemeRow(setup(fresh({ awemes: [other] })).t, ACCOUNT, AWEME), /"awemeUserInfo.id" is not the row's userId/);
    const numeric = awemeRow({ awemeUserInfo: { id: 9200000000000011, name: NICK, uniqueId: 'u', showId: 's', shortId: 'h' } });
    await mismatch(readAwemeRow(setup(fresh({ awemes: [numeric] })).t, ACCOUNT, AWEME), /"awemeUserInfo.id" is not the row's userId/);
    const noId = awemeRow({ awemeUserInfo: { name: NICK, uniqueId: 'u', showId: 's', shortId: 'h' } });
    await mismatch(readAwemeRow(setup(fresh({ awemes: [noId] })).t, ACCOUNT, AWEME), /"awemeUserInfo.id"/);
    const contradicting = async () => ({ status_code: 0, message: 'success', data: { bindAwemeUserInfos: [awemeRow({ userId: '9200000000000098' }), awemeRow({ userId: '9200000000000097' }), awemeRow({ userId: '9200000000000096' })], pagination: { page: '1', pageSize: '10', totalPage: '1', totalNum: '1' } } });
    await mismatch(readAwemeRow(setup(fresh(), contradicting).t, ACCOUNT, AWEME), /more than the answer's own total \(1\)/);
});

// ---------------------------------------------------------------------------------------------------------------------

const verifySignature = (sent) => {
    const headers = Object.fromEntries(sent.headers);
    const text = [headers['qc-key'], [sent.body, 'POST', sent.path, headers['qc-date']].join('M#N'), headers['qc-key']].join('X&Y').toUpperCase();
    return crypto.createHash('md5').update(text).digest('hex') === headers['qc-auth'];
};

test('readProducts: the request is the page\'s own (the body of `A` in the product field, index~94 — grade B, no capture): every key, the ids as text, the aweme as userId, signed as a POST', async () => {
    const { t, factory } = setup();
    await readProducts(t, ACCOUNT, [P1, P2], AWEME);
    const [s] = sentOf(factory);
    assert.equal(s.method, 'POST');
    assert.equal(s.path, P.productDetail);
    assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(JSON.parse(s.body), {
        productIds: [P1, P2], userId: AWEME, aavid: AAVID, scene: '', bizScene: 'create_update', sceneSource: 1, campaignTypeView: 1, campaignScene: 0, isAdlab: false,
        adlabMode: 1, getInfoByQueryScene: true, needProductActivity: true, needProductAggActivity: true, needCosRatio: true, needRelatedStarTask: false,
    });
    assert.equal(verifySignature(s), true, 'the signature covers exactly the body that was sent');
    assert.deepEqual(s.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.equal(productDetailRequest(ACCOUNT, [P1], AWEME).method, 'POST');
});

test('readProducts: one row per requested id, in the order asked — the channel, the tags, whether the page would let it be delivered, and what was not found', async () => {
    const state = fresh({ products: {
        [P1]: product(P1, { channel: { channel: 4 }, info: { id: P1, name: 'x', ecpProductTagList: [1, 2, 3] } }),
        [P3]: product(P3, { channel: undefined, info: { id: P3, name: 'y' }, desc: { 7: 'a', 9: 'b' } }),
    } });
    const { t } = setup(state);
    const rows = await readProducts(t, ACCOUNT, [P3, P1, P2], AWEME);
    assert.deepEqual(rows.map((r) => r.id), [P3, P1, P2]);
    assert.deepEqual(rows[0], { id: P3, found: true, channel: null, tags: undefined, deliverable: false, reasons: ['7', '9'] });
    assert.deepEqual(rows[1], { id: P1, found: true, channel: 4, tags: [1, 2, 3], deliverable: true, reasons: [] });
    assert.deepEqual(rows[2], { id: P2, found: false, channel: null, tags: undefined, deliverable: false, reasons: [] });
    // an empty desc entry is not a reason; a channel of null is no channel
    const lenient = setup(fresh({ products: { [P1]: product(P1, { desc: {}, channel: null }) } }));
    const [row] = await readProducts(lenient.t, ACCOUNT, [P1], AWEME);
    assert.deepEqual([row.deliverable, row.channel], [true, null]);
});

test('readProducts: live empty desc array is deliverable; a non-empty array still blocks the product', async () => {
    const state = fresh({ products: {
        [P1]: product(P1, { desc: [] }),
        [P2]: product(P2, { desc: ['商品不可投放'] }),
    } });
    const rows = await readProducts(setup(state).t, ACCOUNT, [P1, P2], AWEME);
    assert.deepEqual(rows.map(({ deliverable, reasons }) => ({ deliverable, reasons })), [
        { deliverable: true, reasons: [] },
        { deliverable: false, reasons: ['0'] },
    ]);
});

test('readProducts: a changed shape is SCHEMA_MISMATCH — productInfos that is not an object, a row of another product, a channel that is not an integer, tags that are not a list, a desc entry that is neither object nor array', async () => {
    const answer = (data) => async (req) => (req.url.pathname === P.productDetail ? { status_code: 0, message: 'success', data } : { status_code: 0, data: {} });
    const run = (data) => readProducts(setup(fresh(), answer(data)).t, ACCOUNT, [P1], AWEME);
    await mismatch(run({}), /"productInfos" is missing, not an object/);
    await mismatch(run({ productInfos: [] }), /"productInfos" is a list/);
    await mismatch(run({ productInfos: { [P1]: 'x' } }), /productInfos\[.*\] is a string/);
    await mismatch(run({ productInfos: { [P1]: { id: P2 } } }), /describes another product/);
    await mismatch(run({ productInfos: { [P1]: { id: P1 } }, productChannelInfos: [] }), /"productChannelInfos" is a list/);
    await mismatch(run({ productInfos: { [P1]: { id: P1 } }, productChannelInfos: { [P1]: 'x' } }), /productChannelInfos\[.*\] is a string/);
    await mismatch(run({ productInfos: { [P1]: { id: P1 } }, productChannelInfos: { [P1]: { channel: '3' } } }), /channel is a string, not an integer/);
    await mismatch(run({ productInfos: { [P1]: { id: P1 } }, productChannelInfos: { [P1]: { channel: 1.5 } } }), /not an integer/);
    await mismatch(run({ productInfos: { [P1]: { id: P1, ecpProductTagList: 'a' } } }), /ecpProductTagList is a string, not a list/);
    await mismatch(run({ productInfos: { [P1]: { id: P1 } }, desc: [] }), /"desc" is a list/);
    await mismatch(run({ productInfos: { [P1]: { id: P1 } }, desc: { [P1]: 'x' } }), /desc\[.*\] is a string/);
    // absent maps are the page's `?.`: nothing to say about channel or delivery
    const [row] = await run({ productInfos: { [P1]: { id: P1 } } });
    assert.deepEqual(row, { id: P1, found: true, channel: null, tags: undefined, deliverable: true, reasons: [] });
    // a product id named like an Object.prototype member is not found (Object.hasOwn)
    const proto = await readProducts(setup(fresh(), answer({ productInfos: {} })).t, ACCOUNT, ['1'], AWEME);
    assert.equal(proto[0].found, false);
});

test('readProducts: a platform refusal and a login answer pass through', async () => {
    await platformError(readProducts(setup(fresh(), async () => ({ status_code: 40003, message: '商品不存在' })).t, ACCOUNT, [P1], AWEME), 'PLATFORM_ERROR', /40003.*商品不存在/);
    await assert.rejects(readProducts(setup(fresh(), async () => ({ status_code: 40101, message: '请重新登录' })).t, ACCOUNT, [P1], AWEME), (err) => err.exitCode === 77);
});

// ---------------------------------------------------------------------------------------------------------------------

test('the name checks: isOrderNameExist is a signed POST with { name } only (aavid in the query — the page\'s hj layer), check-text a GET with text; both grade C (the page\'s code is their evidence)', async () => {
    const state = fresh({ takenNames: new Set(['占用的名字']), dangerWords: ['违禁词'] });
    const { t, factory } = setup(state);
    assert.equal(await readNameExists(t, ACCOUNT, NAME), false);
    assert.equal(await readNameExists(t, ACCOUNT, '占用的名字'), true);
    assert.deepEqual(await readDangerWords(t, ACCOUNT, NAME), ['违禁词']);
    const [a, b, c] = sentOf(factory);
    assert.deepEqual([a.method, a.path, a.query, JSON.parse(a.body)], ['POST', P.nameExists, { aavid: AAVID, gfversion: GFVERSION }, { name: NAME }]);
    assert.equal(verifySignature(a), true);
    assert.equal(JSON.parse(b.body).name, '占用的名字');
    assert.deepEqual([c.method, c.path, c.query, c.body], ['GET', P.checkText, { text: NAME, aavid: AAVID, gfversion: GFVERSION }, null]);
});

test('the name checks: isExisted must be a boolean; dangerWords absent is none, a non-list or a non-text word is a changed answer; data must be an object', async () => {
    const ans = (path, data) => async (req) => (req.url.pathname === path ? { status_code: 0, message: 'success', data } : { status_code: 0, data: {} });
    for (const bad of [{}, { isExisted: 'false' }, { isExisted: 0 }, { isExisted: null }]) await mismatch(readNameExists(setup(fresh(), ans(P.nameExists, bad)).t, ACCOUNT, 'x'), /"isExisted" is/);
    await mismatch(readNameExists(setup(fresh(), async () => ({ status_code: 0, message: 'success' })).t, ACCOUNT, 'x'), /"data" is missing/);
    assert.deepEqual(await readDangerWords(setup(fresh(), ans(P.checkText, {})).t, ACCOUNT, 'x'), []);
    assert.deepEqual(await readDangerWords(setup(fresh(), ans(P.checkText, { dangerWords: null })).t, ACCOUNT, 'x'), []);
    assert.deepEqual(await readDangerWords(setup(fresh(), ans(P.checkText, { dangerWords: [] })).t, ACCOUNT, 'x'), []);
    await mismatch(readDangerWords(setup(fresh(), ans(P.checkText, { dangerWords: 'a' })).t, ACCOUNT, 'x'), /"dangerWords" is a string, not a list/);
    await mismatch(readDangerWords(setup(fresh(), ans(P.checkText, { dangerWords: ['a', 1] })).t, ACCOUNT, 'x'), /not text/);
    await mismatch(readDangerWords(setup(fresh(), async () => ({ status_code: 0, message: 'success' })).t, ACCOUNT, 'x'), /"data" is missing/);
});

// ---------------------------------------------------------------------------------------------------------------------

const detail = (over = {}) => {
    const body = {
        marGoal: 1, orderName: NAME, extra: { boundUserID: [AWEME] }, autoManageCmd: { enableAigcCreative: true },
        deliveryCmds: [{ deliveryStrategyCmd: { budget: '30050000', budgetMode: 0, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, scheduleType: 1, QCPXMode: 1 }, promotionObjectCmd: { productIDs: [P2, P1] }, createMultiProductsCreative: [{ productId: P2 }, { productId: P1 }] }],
    };
    const d = detailFromBody(PLAN_ID, body);
    return { status_code: 0, message: 'success', data: { ...d, adDetailInfo: { ...d.adDetailInfo, ...over } } };
};

test('planFacts reads what a create sets from the captured detail shape: numbers as numbers, the budget as text, the products sorted, the aweme from boundUser', () => {
    const facts = planFacts(detail(), PLAN_ID, 'x');
    assert.equal(facts.id, PLAN_ID);
    assert.equal(facts.name, NAME);
    assert.equal(facts.budget, '30050000');
    assert.deepEqual([facts.budgetMode, facts.smartBidType, facts.ecpRoi2Goal, facts.deepExternalAction, facts.scheduleType, facts.qcpxMode, facts.marGoal], [0, 0, 2.5, 576, 1, 1, 1]);
    assert.deepEqual(facts.productIds, [P1, P2], 'sorted');
    assert.deepEqual(facts.awemeUserIds, [AWEME]);
    assert.equal(facts.enableAigcCreative, true);
    assert.equal(facts.enableStarCreative, false);
    assert.equal(facts.startTime, '1789500000');
});

test('planFacts: a field the detail does not carry is null (never equal to anything); a number sent as text is read as a number; a wrong type is SCHEMA_MISMATCH', () => {
    const facts = planFacts(detail({ ecpRoi2Goal: undefined, deepExternalAction: undefined, qcpxMode: null }), PLAN_ID, 'x');
    assert.deepEqual([facts.ecpRoi2Goal, facts.deepExternalAction, facts.qcpxMode], [null, null, null]);
    assert.equal(planFacts(detail({ ecpRoi2Goal: '2.5', smartBidType: '0' }), PLAN_ID, 'x').ecpRoi2Goal, 2.5);
    assert.equal(planFacts(detail({ budget: 30050000 }), PLAN_ID, 'x').budget, '30050000', 'a budget sent as a number is the same amount as text');
    assert.throws(() => planFacts(detail({ smartBidType: 'zero' }), PLAN_ID, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /"smartBidType" is a string \(not a number\)/.test(e.message));
    assert.throws(() => planFacts(detail({ budgetMode: {} }), PLAN_ID, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /"budgetMode" is an object/.test(e.message));
    assert.throws(() => planFacts(detail({ scheduleType: Infinity }), PLAN_ID, 'x'), /"scheduleType"/);
    const noAuto = planFacts(detail({ autoManageCmd: undefined }), PLAN_ID, 'x');
    assert.deepEqual([noAuto.enableAigcCreative, noAuto.enableStarCreative, noAuto.autoManage], [null, null, null]);
    // a detail that does not carry the lists has read NOTHING about the products or the 抖音号: null, which is not "a plan with none" ([]) and is equal to nothing
    const noLists = detail();
    delete noLists.data.goodsInfos;
    delete noLists.data.boundUser;
    const bare = planFacts(noLists, PLAN_ID, 'x');
    assert.deepEqual([bare.productIds, bare.awemeUserIds], [null, null]);
    const nullLists = detail();
    nullLists.data.goodsInfos = null;
    nullLists.data.boundUser = null;
    assert.deepEqual([planFacts(nullLists, PLAN_ID, 'x').productIds, planFacts(nullLists, PLAN_ID, 'x').awemeUserIds], [null, null]);
    // an EMPTY list is a plan with none, and stays []
    const empty = detail();
    empty.data.goodsInfos = [];
    empty.data.boundUser = [];
    assert.deepEqual([planFacts(empty, PLAN_ID, 'x').productIds, planFacts(empty, PLAN_ID, 'x').awemeUserIds], [[], []]);
});

test('planFacts: what the read-back compares must be what the platform sent — a list that is not a list, a row that is not an object, an id that lost its digits, a budget or a time that is an object or a list, are SCHEMA_MISMATCH (never "[object Object]", never a rounded id)', () => {
    const changed = (label, mutate, words) => {
        const j = detail();
        mutate(j.data);
        assert.throws(() => planFacts(j, PLAN_ID, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && words.test(e.message), label);
    };
    changed('boundUser an object', (d) => { d.boundUser = { userId: AWEME }; }, /"boundUser" is an object, not a list/);
    changed('boundUser a string', (d) => { d.boundUser = 'x'; }, /"boundUser" is a string, not a list/);
    changed('boundUser holding null', (d) => { d.boundUser = [null]; }, /boundUser\[0\] is null, not an object/);
    changed('boundUser holding text', (d) => { d.boundUser = ['9200000000000011']; }, /boundUser\[0\] is a string, not an object/);
    changed('boundUser row without an id', (d) => { d.boundUser = [{ name: 'x' }]; }, /boundUser\[0\]\.userId is missing, not an id/);
    changed('boundUser id as a list', (d) => { d.boundUser = [{ userId: [1] }]; }, /boundUser\[0\]\.userId is a list, not an id/);
    changed('boundUser id above 2^53', (d) => { d.boundUser = [{ userId: 9200000000000011000 }]; }, /boundUser\[0\]\.userId is a number that cannot be read exactly/);
    changed('goodsInfos not a list (planDetail\'s own check)', (d) => { d.goodsInfos = { id: 1 }; }, /"goodsInfos" is an object, not a list/);
    changed('goodsInfos id above 2^53', (d) => { d.goodsInfos = [{ id: 1000000000000000011 }]; }, /goodsInfos\[0\]\.id is a number that cannot be read exactly/);
    changed('goodsInfos id as an object', (d) => { d.goodsInfos = [{ id: { v: 1 } }]; }, /goodsInfos\[0\]\.id is an object, not an id/);
    changed('budget an object', (d) => { d.adDetailInfo.budget = { v: 1 }; }, /"budget" is an object, not a number or text of digits/);
    changed('budget a list', (d) => { d.adDetailInfo.budget = [30050000]; }, /"budget" is a list/);
    changed('budget a boolean', (d) => { d.adDetailInfo.budget = true; }, /"budget" is a boolean/);
    changed('budget a number that lost digits', (d) => { d.adDetailInfo.budget = 1e21; }, /"budget" is a number that cannot be read exactly \(above 2\^53/);
    changed('a start time that is a list', (d) => { d.adDetailInfo.startTime = [1]; }, /"startTime" is a list/);
    changed('an end time that is an object', (d) => { d.adDetailInfo.endTime = { at: 1 }; }, /"endTime" is an object/);
    changed('a time that is not finite', (d) => { d.adDetailInfo.endTime = Infinity; }, /"endTime" is a number that cannot be read exactly \(not finite\)/);
    // what stays readable: numbers below 2^53 (as text), ids as text or as safe numbers, a fraction (a different value, not a changed shape), an empty text as nothing
    const ok = detail();
    ok.data.goodsInfos = [{ id: 1000000000000011 }, { id: P1 }];
    ok.data.boundUser = [{ userId: 9000000000000011 }, { awemeUserInfo: { id: AWEME2 } }];
    ok.data.adDetailInfo.budget = 30050000;
    ok.data.adDetailInfo.startTime = 1789500000;
    ok.data.adDetailInfo.endTime = '';
    const f = planFacts(ok, PLAN_ID, 'x');
    assert.deepEqual([f.productIds, f.awemeUserIds, f.budget, f.startTime, f.endTime], [[P1, '1000000000000011'].sort(), ['9000000000000011', AWEME2], '30050000', '1789500000', null]);
    const fraction = detail();
    fraction.data.adDetailInfo.budget = 1.5;
    assert.equal(planFacts(fraction, PLAN_ID, 'x').budget, '1.5');
});

test('planFacts: not the plan asked for, an empty answer, a detail that is not one — SCHEMA_MISMATCH from the same check campaign-detail makes', () => {
    assert.throws(() => planFacts(detail(), '1000000000000000077', 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /not the plan asked for/.test(e.message));
    assert.throws(() => planFacts({ status_code: 0, data: {} }, PLAN_ID, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /no plan detail/.test(e.message));
    assert.throws(() => planFacts({ status_code: 0, data: { adDetailInfo: {} } }, PLAN_ID, 'x'), /empty/);
    assert.throws(() => planFacts({ status_code: 0 }, PLAN_ID, 'x'), /"data" is missing/);
});

test('readCreatedPlan: one GET of ad-detail-plus with adid (the request campaign-detail sends), the facts of that plan', async () => {
    const state = fresh();
    state.plans[PLAN_ID] = detail().data;
    const { t, factory } = setup(state);
    const facts = await readCreatedPlan(t, ACCOUNT, PLAN_ID);
    assert.equal(facts.name, NAME);
    assert.deepEqual(sentOf(factory).map((s) => [s.method, s.path, s.query]), [['GET', P.detail, { adid: PLAN_ID, aavid: AAVID, gfversion: GFVERSION }]]);
    // a plan the platform does not answer for yet is a changed answer, not a plan with nothing in it
    await mismatch(readCreatedPlan(setup(fresh()).t, ACCOUNT, PLAN_ID), /no plan detail/);
});

test('findPlansByName: the page\'s own list request (商品自选 × the bid type, newest first, today\'s window) and the plans whose name is exactly that; stops at a short page', async () => {
    const state = fresh({ listed: [{ id: '1000000000000000201', name: NAME }, { id: '1000000000000000202', name: `${NAME}2` }, { id: '1000000000000000203', name: NAME }] });
    const { t, factory } = setup(state);
    const found = await findPlansByName(t, ACCOUNT, NAME, 'custom', { day: '2026-09-29' });
    assert.deepEqual(found, ['1000000000000000201', '1000000000000000203']);
    assert.equal(sentOf(factory).length, 1, 'a short page ends the search');
    const [s] = sentOf(factory);
    assert.deepEqual([s.method, s.path, s.query], ['POST', P.list, { aavid: AAVID, gfversion: GFVERSION }]);
    const body = JSON.parse(s.body);
    assert.deepEqual([body.mar_goal, body.smartBidType, body.uniPromShopView, body.order_by_field, body.order_by_type, body.page, body.page_size, body.aavid], [1, 0, 1, 'create_time', 2, 1, 20, AAVID]);
    assert.deepEqual([body.start_time, body.end_time], ['2026-09-29 00:00:00', '2026-09-29 23:59:59']);
    assert.deepEqual(await findPlansByName(setup(fresh()).t, ACCOUNT, NAME, 'custom', { day: '2026-09-29' }), []);
    // full pages are followed, at most maxPages
    const many = fresh({ listed: Array.from({ length: 45 }, (_, i) => ({ id: `10000000000000003${String(i).padStart(2, '0')}`, name: 'other' })) });
    const two = setup(many);
    const handlerPaged = async (req) => {
        if (req.url.pathname !== P.list) return { status_code: 0, data: {} };
        const page = req.body.page;
        const rows = many.listed.slice((page - 1) * 20, page * 20);
        return { status_code: 0, message: 'success', data: { adInfos: rows, adGoodsMap: {}, pagination: { page, pageSize: 20, totalNum: '45' }, moduleErrors: {} } };
    };
    const paged = setup(many, handlerPaged);
    assert.deepEqual(await findPlansByName(paged.t, ACCOUNT, NAME, 'custom', { day: '2026-09-29', maxPages: 2 }), []);
    assert.equal(sentOf(paged.factory).length, 2, 'stopped at maxPages although the list goes on');
    assert.equal(sentOf(two.factory).length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// the reads of a 放量 plan: the requests are the page's own (its code, grade B); the answers of the first two have never been captured (grade C), enable-nobid-aigc has

const ASK = { awemeId: AWEME, productIds: [P1, P2], supportMall: true, deepExternalAction: 576 };

test('readNobidAigc: GET enable-nobid-aigc with only the account in the query; data must be a boolean (the captured shape)', async () => {
    const { t, factory } = setup(fresh({ nobidAigc: true }));
    assert.equal(await readNobidAigc(t, ACCOUNT), true);
    assert.equal(await readNobidAigc(setup(fresh({ nobidAigc: false })).t, ACCOUNT), false);
    assert.deepEqual(sentOf(factory).map((x) => [x.method, x.path, x.query, x.body, x.headers]), [['GET', P.nobidAigc, { aavid: AAVID, gfversion: GFVERSION }, null, []]]);
    for (const [data, words] of [['true', /"data" is a string, not a boolean/], [1, /"data" is a number/], [null, /"data" is null/], [{}, /"data" is an object/], [undefined, /"data" is missing/]]) {
        await mismatch(readNobidAigc(setup(fresh({ nobidAigcAnswer: { status_code: 0, message: 'success', data } })).t, ACCOUNT), words);
    }
    await platformError(readNobidAigc(setup(fresh({ nobidAigcAnswer: { status_code: 40004, message: '暂不可用' } })).t, ACCOUNT), 'PLATFORM_ERROR', /40004.*暂不可用/);
});

test('readSuggestedBudget: the page\'s request (awemeId, smartBidType 7, marGoal 1, externalAction 96, the ids joined, the deep conversion, supportMall 1 / 0; no adId), the four numbers read as numbers', async () => {
    const { t, factory } = setup(fresh());
    assert.deepEqual(await readSuggestedBudget(t, ACCOUNT, ASK), { budget: 500, budgetMin: 30, budgetMax: 999999999.99, budgetDanger: 5000 });
    await readSuggestedBudget(t, ACCOUNT, { ...ASK, supportMall: false, productIds: [P3] });
    const [a, b] = sentOf(factory);
    assert.deepEqual([a.method, a.path, a.body, a.headers], ['GET', P.suggestedBudget, null, []]);
    assert.deepEqual(a.query, { awemeId: AWEME, smartBidType: '7', marGoal: '1', externalAction: '96', productIds: `${P1},${P2}`, deepExternalAction: '576', supportMall: '1', aavid: AAVID, gfversion: GFVERSION });
    assert.equal(Object.hasOwn(a.query, 'adId'), false);
    assert.deepEqual([b.query.supportMall, b.query.productIds], ['0', P3]);
    // a parameter that is undefined is left out, as the page's request layer leaves it out (an empty text would be sent as `name=`)
    await readSuggestedBudget(t, ACCOUNT, { ...ASK, deepExternalAction: undefined });
    assert.equal(Object.hasOwn(sentOf(factory)[2].query, 'deepExternalAction'), false);
    await readSuggestedEstimate(t, ACCOUNT, { ...ASK, budgetYuan: '500', deepExternalAction: undefined });
    assert.equal(Object.hasOwn(sentOf(factory)[3].query, 'deepExternalAction'), false);
    assert.equal(sentOf(factory)[3].query.lastProductIds, '', 'an empty text the page sends stays');
});

test('readSuggestedBudget: numbers as numbers or plain decimal text, absent or null as null; anything else — words, a list, a boolean, a non-finite number — is a changed answer', async () => {
    const answer = (data) => setup(fresh({ suggestedAnswer: { status_code: 0, message: 'success', data } })).t;
    assert.deepEqual(await readSuggestedBudget(answer({}), ACCOUNT, ASK), { budget: null, budgetMin: null, budgetMax: null, budgetDanger: null });
    assert.deepEqual(await readSuggestedBudget(answer({ budget: '800', budgetMin: '30.5', budgetMax: null }), ACCOUNT, ASK), { budget: 800, budgetMin: 30.5, budgetMax: null, budgetDanger: null });
    assert.deepEqual(await readSuggestedBudget(answer({ budget: 0, budgetMin: 0, budgetMax: 0, budgetDanger: 0 }), ACCOUNT, ASK), { budget: 0, budgetMin: 0, budgetMax: 0, budgetDanger: 0 });
    for (const [name, bad, words] of [
        ['budget', 'abc', /"budget" is a string \(not a plain decimal\)/], ['budget', '-5', /"budget" is a string/], ['budget', '1e3', /"budget" is a string/], ['budget', '', /"budget" is a string/],
        ['budgetMin', [5], /"budgetMin" is a list/], ['budgetMax', true, /"budgetMax" is a boolean/], ['budgetDanger', {}, /"budgetDanger" is an object/],
    ]) await mismatch(readSuggestedBudget(answer({ [name]: bad }), ACCOUNT, ASK), words);
    // a number JSON can carry but a budget cannot: negative, and one too large to be a number at all (1e999 parses to Infinity)
    await mismatch(readSuggestedBudget(answer({ budget: -1 }), ACCOUNT, ASK), /"budget" is a number that is negative/);
    await mismatch(readSuggestedBudget(answer({ budgetMin: -0.5 }), ACCOUNT, ASK), /"budgetMin" is a number that is negative/);
    const huge = async (req) => (req.url.pathname === P.suggestedBudget
        ? raw({ sent: true, status: 200, responseURL: req.url.href, contentType: 'application/json', text: '{"status_code":0,"message":"success","data":{"budget":1e999}}', headerNames: ['content-type'] })
        : { status_code: 0, data: {} });
    await mismatch(readSuggestedBudget(setup(fresh(), huge).t, ACCOUNT, ASK), /"budget" is a number that is not finite/);
    for (const data of [undefined, null, 'x', ['a'], 5]) await mismatch(readSuggestedBudget(answer(data), ACCOUNT, ASK), /get-suggested-budget.*"data"/);
    await platformError(readSuggestedBudget(setup(fresh({ suggestedAnswer: { status_code: 40002, message: '商品暂不支持放量' } })).t, ACCOUNT, ASK), 'PLATFORM_ERROR', /40002.*商品暂不支持放量/);
});

test('readSuggestedEstimate: the page\'s request (awemeId, marGoal 1, smartBidType 7, the budget as given, the ids joined, supportMall, the deep conversion, lastProductIds empty; no adId) and the five values as answered', async () => {
    const { t, factory } = setup(fresh());
    assert.deepEqual(await readSuggestedEstimate(t, ACCOUNT, { ...ASK, budgetYuan: '512.5' }), { isShowEstimate: true, minEstimateConvert: '12', estimateConvert: '16', estimateRoi: 2.6, minEstimateRoi: 2.1 });
    const [a] = sentOf(factory);
    assert.deepEqual([a.method, a.path, a.body, a.headers], ['GET', P.suggestedEstimate, null, []]);
    assert.deepEqual(a.query, { awemeId: AWEME, marGoal: '1', smartBidType: '7', budget: '512.5', productIds: `${P1},${P2}`, supportMall: '1', deepExternalAction: '576', lastProductIds: '', aavid: AAVID, gfversion: GFVERSION });
    assert.equal(Object.hasOwn(a.query, 'adId'), false);
});

test('readSuggestedEstimate: isShowEstimate must be a boolean, the four other fields absent, null or a string / number / boolean (null and absent are kept apart); a list or an object there is a changed answer', async () => {
    const answer = (data) => setup(fresh({ estimateAnswer: { status_code: 0, message: 'success', data } })).t;
    const ask = { ...ASK, budgetYuan: '500' };
    const got = await readSuggestedEstimate(answer({ isShowEstimate: false, minEstimateConvert: null, estimateRoi: 0 }), ACCOUNT, ask);
    assert.deepEqual(got, { isShowEstimate: false, minEstimateConvert: null, estimateConvert: undefined, estimateRoi: 0, minEstimateRoi: undefined });
    assert.equal(Object.hasOwn(got, 'estimateConvert'), true);
    assert.equal(got.minEstimateConvert, null, 'null stays null');
    assert.equal((await readSuggestedEstimate(answer({ isShowEstimate: true, estimateConvert: true, minEstimateRoi: '2.1' }), ACCOUNT, ask)).minEstimateRoi, '2.1', 'not reformatted');
    for (const [data, words] of [
        [{}, /"isShowEstimate" is missing/], [{ isShowEstimate: 'true' }, /"isShowEstimate" is a string, not a boolean/], [{ isShowEstimate: 1 }, /"isShowEstimate" is a number/], [{ isShowEstimate: null }, /"isShowEstimate" is null/],
        [{ isShowEstimate: true, estimateConvert: ['1'] }, /"estimateConvert" is a list/], [{ isShowEstimate: true, minEstimateConvert: {} }, /"minEstimateConvert" is an object/],
        [{ isShowEstimate: true, estimateRoi: [] }, /"estimateRoi" is a list/], [{ isShowEstimate: true, minEstimateRoi: { a: 1 } }, /"minEstimateRoi" is an object/],
        [undefined, /"data"/], [null, /"data"/], ['x', /"data"/], [[], /"data"/],
    ]) await mismatch(readSuggestedEstimate(answer(data), ACCOUNT, ask), words);
    await platformError(readSuggestedEstimate(setup(fresh({ estimateAnswer: { status_code: 40003, message: '预估服务繁忙' } })).t, ACCOUNT, ask), 'PLATFORM_ERROR', /40003.*预估服务繁忙/);
    await assert.rejects(readSuggestedEstimate(setup(fresh({ estimateAnswer: { status_code: 40101, message: '登录信息已失效，请重新登录' } })).t, ACCOUNT, ask), (err) => err.exitCode === 77);
});
