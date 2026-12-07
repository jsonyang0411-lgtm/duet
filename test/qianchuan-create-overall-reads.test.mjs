import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    ALLIANCE_ROI_GUARD_AB_VARIABLE, OVERALL_PATHS, installmentMode, multiAwemeRow, overallFlagsOf, pairsSuggestionInput, readDeliveryType, readPairRow, readPairsRoiSuggestion, readShippingInsuranceSwitch, roiCapProblem, roiWarning,
    routeProblems, shippingInsuranceMode,
} from '../src/commands/qianchuan/create-reads-overall.mjs';
import {
    AAVID, GFVERSION, OVERALL_WHITELIST, P, PA, PB, U1, U2, fresh, pageFactory, pairRow, platform,
} from './qianchuan-create-overall-helpers.mjs';

// The reads the multi-抖音号 creation form makes before it builds the request (create-reads-overall.mjs), each against the shape the page's code reads or a live read showed (the live read of
// 2026-10-09, overall-flags-live.md R1-R7, is cited where a shape comes from it): the request equals the page's, the answer is checked, a changed answer is SCHEMA_MISMATCH and never a
// default, and the account's flags are read as booleans. Every id, name and number here is made up.

const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };
const setup = (state = fresh(), handler = platform(state)) => {
    const factory = pageFactory(handler);
    return { state, factory, t: factory.make(SITES.qianchuan) };
};
/** overallFlagsOf takes the two start-up answers it reads: the whitelist and user/info's data (the A/B variable the page's redirect also tests lives in the latter). */
const flagsOf = (white, info = {}) => overallFlagsOf(white, info);
const mismatch = (promise, pattern) => assert.rejects(promise, (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), String(pattern));

// ---- the flags -------------------------------------------------------------------------------------------------------------------------------------------------------

test('overallFlagsOf reads the whitelist flags the multi form decides by as booleans — an absent flag is false — and derives the suggestion graph the way the page does', () => {
    const flags = flagsOf({ ...OVERALL_WHITELIST, somethingElse: 7, anotherThing: 'text' });
    assert.equal(flags.inMultiAwemeWhiteList, true);
    assert.equal(flags.inAutoAwemeMaterial, true);
    assert.equal(flags.uni_material_unlimited, false);
    assert.equal(flags.inSmartShippingInsuranceWhiteList, false);
    assert.equal(Object.hasOwn(flags, 'somethingElse'), false, 'a flag the form does not decide by is not carried');
    assert.ok(Object.isFrozen(flags));
    const nothing = flagsOf({});
    for (const [name, value] of Object.entries(nothing)) if (name !== 'table') assert.equal(value, false, `${name} absent is false`);
    // HitOverallMarketingSuggestRoiGraph || hitCommissionFreeUpgrade (CRE index~103.c9aeb40a.js @37331, module 85988)
    assert.equal(flagsOf({ hitCommissionFreeUpgrade: true }).graph, true);
    assert.equal(flagsOf({ HitOverallMarketingSuggestRoiGraph: true }).graph, true);
    assert.equal(flagsOf({ HitOverallMarketingSuggestRoiGraph: false, hitCommissionFreeUpgrade: false }).graph, false);
    assert.equal(flagsOf({}).graph, false);
    // null is absent
    assert.equal(flagsOf({ inMultiAwemeWhiteList: null }).inMultiAwemeWhiteList, false);
});

test('overallFlagsOf: the table the account works in — React when ANY of the six flags the page\'s redirect tests is true, else Vue — decides how the 新建 button opens the form', () => {
    assert.equal(flagsOf({}).table, 'vue');
    assert.equal(flagsOf(OVERALL_WHITELIST).table, 'react', 'this account: pmc_overall_list_v2');
    for (const name of ['pmc_overall_list_v2', 'isHitPreventAccountStop', 'isHitOverallProductView', 'Hit24PurPayROI', 'create_ad_migrate_product', 'create_ad_migrate_live']) {
        assert.equal(flagsOf({ [name]: true }).table, 'react', name);
        assert.equal(flagsOf({ [name]: false }).table, 'vue', name);
    }
    assert.equal(flagsOf({ pmc_overall_list_v2: false, isHitPreventAccountStop: true }).table, 'react');
    assert.throws(() => flagsOf({ isHitOverallProductView: 'yes' }), /"isHitOverallProductView" is a string, not a boolean/);
});

test('overallFlagsOf: the SEVENTH test of the page\'s redirect is the A/B variable qianchuan-chengfang-education-survey on version 1, read from user/info\'s abInfo.parameters (the text $getVarSync is filled from, PMC index~162.7d74bb51.js @44449): an account whose six flags are all false works in the React table when it is on', () => {
    const info = (parameters) => ({ abInfo: { rspType: 1, parameters: typeof parameters === 'string' ? parameters : JSON.stringify(parameters) } });
    const NAME = 'qianchuan-chengfang-education-survey';
    assert.equal(overallFlagsOf({}, info({ [NAME]: { version: 1 } })).table, 'react', 'version 1: the page goes to the React table');
    assert.equal(overallFlagsOf({}, info({ [NAME]: { version: 1 } })).educationSurvey, true);
    for (const other of [{ version: 0 }, { version: 2 }, { version: '1' }, { value: 1 }, {}, null, 'on', 1]) {
        const f = overallFlagsOf({}, info({ [NAME]: other }));
        assert.equal(f.table, 'vue', `${JSON.stringify(other)}: only version 1 sends the page to the React table`);
        assert.equal(f.educationSurvey, false);
    }
    assert.equal(overallFlagsOf({}, info({})).table, 'vue', 'the variable is not among the parameters');
    assert.equal(overallFlagsOf({}, info({ other: { version: 1 } })).table, 'vue', 'another variable on version 1 is not it');
    assert.equal(overallFlagsOf({}, {}).table, 'vue', 'an answer without abInfo holds no variable');
    assert.equal(overallFlagsOf({}, { abInfo: null }).table, 'vue');
    assert.equal(overallFlagsOf({}, { abInfo: { rspType: 1 } }).table, 'vue', 'no parameters text');
    assert.equal(overallFlagsOf({}, info({ [NAME]: { version: 1 }, other: { version: 1 } })).educationSurvey, true);
    // the variable and the flags are alternatives of ONE test: either sends the page to the React table
    assert.equal(overallFlagsOf({ pmc_overall_list_v2: true }, info({ [NAME]: { version: 0 } })).table, 'react');
    assert.equal(overallFlagsOf({ pmc_overall_list_v2: false }, info({ [NAME]: { version: 1 } })).table, 'react');
    // an answer of another shape is a changed answer, never "not on"
    assert.throws(() => overallFlagsOf({}, { abInfo: 'x' }), (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && /"abInfo" is a string, not an object/.test(err.message));
    assert.throws(() => overallFlagsOf({}, { abInfo: { parameters: 7 } }), (err) => err.code === 'SCHEMA_MISMATCH' && /"abInfo.parameters" is a number, not a JSON text/.test(err.message));
    assert.throws(() => overallFlagsOf({}, info('{not json')), (err) => err.code === 'SCHEMA_MISMATCH' && /"abInfo.parameters" is not valid JSON/.test(err.message));
    assert.throws(() => overallFlagsOf({}, info('[1]')), (err) => err.code === 'SCHEMA_MISMATCH' && /"abInfo.parameters" is not a JSON object/.test(err.message));
    // the answers are required: a caller that has not read user/info cannot ask for the table (no silent "vue")
    assert.throws(() => overallFlagsOf({}), (err) => err instanceof TypeError && /user\/info/.test(err.message));
});

test('overallFlagsOf: a flag that is neither true nor false (a number, text, a list) is a changed answer, SCHEMA_MISMATCH naming the flag', () => {
    for (const bad of [1, 'true', [], {}]) {
        assert.throws(() => flagsOf({ inAutoAwemeMaterial: bad }), (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && /"inAutoAwemeMaterial" is/.test(err.message) && /not a boolean/.test(err.message));
    }
    assert.throws(() => flagsOf({ hitCommissionFreeUpgrade: 'yes' }), /"hitCommissionFreeUpgrade"/);
});

test('overallFlagsOf: reads /create-ad/overall-product flags (inGoodsPaymentQcpx, inStarOrAllianceWhiteList) and qianchuan-alliance-roi-guard A/B versions 1/2', () => {
    const info = (parameters) => ({ abInfo: { rspType: 1, parameters: JSON.stringify(parameters) } });
    assert.equal(ALLIANCE_ROI_GUARD_AB_VARIABLE, 'qianchuan-alliance-roi-guard');
    const f0 = overallFlagsOf({ inStarOrAllianceWhiteList: true, inGoodsPaymentQcpx: false }, info({ [ALLIANCE_ROI_GUARD_AB_VARIABLE]: { version: 0 } }));
    assert.deepEqual([f0.inStarOrAllianceWhiteList, f0.inGoodsPaymentQcpx, f0.allianceRoiGuardV1, f0.allianceRoiGuardV2, f0.allianceDefaultEnabled], [true, false, false, false, false]);
    const f1 = overallFlagsOf({}, info({ [ALLIANCE_ROI_GUARD_AB_VARIABLE]: { version: 1 } }));
    assert.deepEqual([f1.allianceRoiGuardV1, f1.allianceRoiGuardV2, f1.allianceDefaultEnabled], [true, false, true]);
    const f2 = overallFlagsOf({}, info({ [ALLIANCE_ROI_GUARD_AB_VARIABLE]: { version: 2 } }));
    assert.deepEqual([f2.allianceRoiGuardV1, f2.allianceRoiGuardV2, f2.allianceDefaultEnabled], [false, true, true]);
    assert.throws(() => flagsOf({ inGoodsPaymentQcpx: 'yes' }), /"inGoodsPaymentQcpx" is a string, not a boolean/);
    assert.throws(() => flagsOf({ inStarOrAllianceWhiteList: 1 }), /"inStarOrAllianceWhiteList" is a number, not a boolean/);
});

test('routeProblems: the account\'s whitelist must send the 新建 button to a modelled form (/uni-creation/overall-product-multi or /create-ad/overall-product) — and says why not otherwise', () => {
    assert.deepEqual(routeProblems(flagsOf(OVERALL_WHITELIST)), [], 'the legacy multi-抖音号 account');
    const only = (white) => routeProblems(flagsOf({ ...OVERALL_WHITELIST, ...white }));
    // create_ad_migrate_product alone is now modelled (/create-ad/overall-product, Evidence Grade B)
    assert.deepEqual(only({ create_ad_migrate_product: true }), [], 'migrated /create-ad/overall-product without unverified switches passes route check');
    const single = only({ inMultiAwemeWhiteList: false });
    assert.equal(single.length, 1);
    assert.match(single[0], /inMultiAwemeWhiteList is not true/);
    assert.match(single[0], /SINGLE-抖音号 form/);
    assert.match(single[0], /does not build/);
    const hit24 = only({ Hit24PurPayROI: true });
    assert.equal(hit24.length, 1);
    assert.match(hit24[0], /Hit24PurPayROI/);
    assert.match(hit24[0], /deepExternalAction 606/);
    const goodsQcpx = only({ inGoodsPaymentQcpx: true });
    assert.equal(goodsQcpx.length, 1);
    assert.match(goodsQcpx[0], /inGoodsPaymentQcpx/);
    assert.match(goodsQcpx[0], /goodsPaymentQcpxMode/);
    // neither migration flag: the router guard sends the visit to the legacy creation app
    const legacy = only({ uni_live_migration: false, inFrozenStarWhiteList: false });
    assert.equal(legacy.length, 1);
    assert.match(legacy[0], /\/creation\/uni-prom-live/);
    assert.deepEqual(only({ uni_live_migration: false, inFrozenStarWhiteList: true }), [], 'either flag lets the guard through');
    const star = only({ inStarWhiteList: true });
    assert.equal(star.length, 1);
    assert.match(star[0], /\[1, 3, 4\]/);
    assert.match(star[0], /千川星选/);
    const cofunded = only({ isHitCofundedAdWhiteList: true });
    assert.equal(cofunded.length, 1);
    assert.match(cofunded[0], /onlyCofundedAd/);
    // several at once are all named
    assert.equal(only({ inMultiAwemeWhiteList: false, inStarWhiteList: true, isHitCofundedAdWhiteList: true, Hit24PurPayROI: true, inGoodsPaymentQcpx: true }).length, 5);
});

// ---- the 抖音号 list of the multi form (action 11, with the productId) -----------------------------------------------------------------------------------------------

test('readPairRow: ONE GET get-aweme-list-v2 with the multi form\'s query — marGoal 1, entry 1, action 11, the productId and the 抖音号, page 1 of size 1 (the live read of R3) — and only the account added', async () => {
    const { t, factory } = setup();
    const pair = await readPairRow(t, ACCOUNT, { productId: PA, awemeUid: U1 });
    assert.equal(factory.sent.length, 1);
    const [s] = factory.sent;
    assert.deepEqual([s.method, s.path, s.body], ['GET', P.awemeList, null]);
    assert.deepEqual(s.query, { page: '1', pageSize: '1', marGoal: '1', entry: '1', action: '11', needCanApply: '0', awemeUids: U1, productId: PA, aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(Object.keys(s.query), ['page', 'pageSize', 'marGoal', 'entry', 'action', 'needCanApply', 'awemeUids', 'productId', 'aavid', 'gfversion'], 'the order of the live read');
    assert.deepEqual(s.headers, [], 'a read carries no app header');
    assert.equal(pair.found, true);
    assert.equal(pair.userId, U1);
    assert.equal(pair.productId, PA);
});

test('readPairRow: the row is projected for the decisions — official or self-run, the page\'s own mark that the pair cannot be picked, the product\'s channel — and the raw row is kept for the rules that read it', async () => {
    const plain = await readPairRow(setup().t, ACCOUNT, { productId: PA, awemeUid: U1 });
    assert.deepEqual(
        { official: plain.official, self: plain.self, officialOrSelf: plain.officialOrSelf, disabled: plain.disabled, disableReasons: plain.disableReasons, channel: plain.channel, ineligible: plain.ineligible },
        { official: true, self: false, officialOrSelf: true, disabled: false, disableReasons: [], channel: undefined, ineligible: null },
        'a free pair: the live row had neither isProductUniPromDisabled nor productDisableReasons',
    );
    assert.equal(plain.row.userId, U1);
    assert.ok(plain.row.productUniPromApplyInfo, 'the raw row is kept');
    const own = (over) => readPairRow(setup(fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, over) } })).t, ACCOUNT, { productId: PA, awemeUid: U1 });
    assert.deepEqual(
        { self: (await own({ authTypes: [2] })).self, official: (await own({ authTypes: [2] })).official, any: (await own({ authTypes: [2] })).officialOrSelf, none: (await own({ authTypes: [3] })).officialOrSelf },
        { self: true, official: false, any: true, none: false },
    );
    // a pair a 乘方 plan holds: the live row read isProductUniPromDisabled true and productDisableReasons [10]; a pair a 全域 plan holds: productDisableReasons []
    const held = await own({ isProductUniPromDisabled: true, productDisableReasons: [10] });
    assert.deepEqual([held.disabled, held.disableReasons], [true, [10]]);
    const uniHeld = await own({ productDisableReasons: [] });
    assert.deepEqual([uniHeld.disabled, uniHeld.disableReasons], [false, []]);
    // the channel of the pair's product, exactly as the row carries it (its shape was never read: it is passed on)
    const channel = await own({ productInfo: { id: PA, price: '1990', channel: { channelType: 1, channelId: 5 } } });
    assert.deepEqual(channel.channel, { channelType: 1, channelId: 5 });
    assert.equal((await own({ productInfo: { id: PA, channel: null } })).channel, null, 'an explicit null channel is passed on as the null the page would send (JSON.stringify keeps a null)');
    assert.equal((await own({ productInfo: { id: PA } })).channel, undefined, 'a row with no channel key has none');
    assert.equal((await own({ productInfo: undefined })).channel, undefined);
    assert.equal((await own({ productInfo: null })).channel, undefined, 'no productInfo, no channel');
    // a row the 全域 rule of the 抖音号 refuses is named with the page\'s words
    const noPermission = await own({ hasShopPermission: false });
    assert.match(noPermission.ineligible, /商品短视频带货权限/);
    const applied = await own({ productUniPromApplyInfo: { applyType: 0, canApply: true, canControl: false, hasApplied: true, hasAuthorized: true } });
    assert.match(applied.ineligible, /暂无该抖音号商品全域投放权限/);
});

test('readPairRow: a pair the list does not offer is found: false (the list answered, nothing for this 抖音号 — a row of another 抖音号 is not it)', async () => {
    const none = await readPairRow(setup(fresh({ pairRows: { [`${PA}:${U1}`]: null } })).t, ACCOUNT, { productId: PA, awemeUid: U1 });
    assert.equal(none.found, false);
    assert.equal(none.row, null);
    const other = await readPairRow(setup(fresh({ pairAnswer: () => ({ status_code: 0, message: 'success', data: { bindAwemeUserInfos: [pairRow(U2, PA)], pagination: { page: '1', pageSize: '1', totalPage: '1', totalNum: '1' } } }) })).t, ACCOUNT, { productId: PA, awemeUid: U1 });
    assert.equal(other.found, false);
});

test('readPairRow: an answer of another shape is SCHEMA_MISMATCH naming the field — a list that is not a list, a row without its id or its 抖音号, a flag that is not true/false — never "not offered"', async () => {
    const answer = (data) => () => ({ status_code: 0, message: 'success', data });
    const page = (rows) => ({ bindAwemeUserInfos: rows, pagination: { page: '1', pageSize: '1', totalPage: '1', totalNum: String(rows.length) } });
    const read = (pairAnswer) => readPairRow(setup(fresh({ pairAnswer })).t, ACCOUNT, { productId: PA, awemeUid: U1 });
    await mismatch(read(answer({ pagination: {} })), /"bindAwemeUserInfos" is missing, not a list/);
    await mismatch(read(answer({ bindAwemeUserInfos: {}, pagination: {} })), /"bindAwemeUserInfos" is an object, not a list/);
    await mismatch(read(answer({ bindAwemeUserInfos: [] })), /"pagination" is missing, not an object/);
    await mismatch(read(answer({ bindAwemeUserInfos: [], pagination: { totalNum: 'x' } })), /"totalNum"/);
    await mismatch(read(answer(page([{ hasShopPermission: true }]))), /row 0 of "bindAwemeUserInfos" has no userId/);
    await mismatch(read(answer(page([pairRow(U1, PA), pairRow(U1, PA)]))), /twice/);
    const bad = (over, pattern) => mismatch(read(answer(page([pairRow(U1, PA, over)]))), pattern);
    await bad({ awemeUserInfo: { id: U2 } }, /"awemeUserInfo.id" is not the row's userId/);
    await bad({ awemeUserInfo: undefined }, /"awemeUserInfo" is missing, not an object/);
    await bad({ hasShopPermission: 'yes' }, /"hasShopPermission" is a string, not true\/false/);
    await bad({ authTypes: 1 }, /"authTypes" is a number, not a list/);
    await bad({ authTypes: ['1'] }, /"authTypes\[0\]" is a string/);
    await bad({ productUniPromApplyInfo: undefined }, /"productUniPromApplyInfo" is missing, not an object/);
    await bad({ productUniPromApplyInfo: { applyType: 0, canApply: 'no', canControl: false, hasApplied: false } }, /"canApply" is a string, not true\/false/);
    await bad({ productUniPromApplyInfo: { applyType: '0', canApply: false, canControl: false, hasApplied: false } }, /"applyType" is a string, not an integer/);
    await bad({ allianceInfo: undefined }, /"allianceInfo" is missing, not an object/);
    await bad({ allianceInfo: { isAllianceTalent: 1 } }, /"isAllianceTalent" is a number, not true\/false/);
    await bad({ isProductUniPromDisabled: 'true' }, /"isProductUniPromDisabled" is a string, not true\/false/);
    await bad({ productDisableReasons: 10 }, /"productDisableReasons" is a number, not a list/);
    await bad({ productDisableReasons: ['10'] }, /"productDisableReasons\[0\]" is a string/);
    await bad({ productInfo: 'x' }, /"productInfo" is a string, not an object/);
    // what the row may leave out: the keys the live read did not show (multiAwemeUniPromAuthStatus, highestAuthType, startTime …)
    const lean = pairRow(U1, PA);
    for (const key of ['multiAwemeUniPromAuthStatus', 'highestAuthType', 'authStatus', 'startTime', 'endTime', 'isAwemeC', 'productUniPromInfo']) delete lean[key];
    assert.equal((await read(answer(page([lean])))).found, true);
});

test('multiAwemeRow is the contract alone (no request): the projection of a good row and the same errors — an id as a JSON number has lost digits and is not an id', () => {
    const projected = multiAwemeRow(pairRow(U1, PA), 'a row', { awemeUid: U1 });
    assert.equal(projected.userId, U1);
    assert.equal(typeof projected.awemeName, 'string');
    assert.ok(projected.awemeName.length > 0, 'awemeName carries awemeUserInfo.name');
    assert.equal(multiAwemeRow({ ...pairRow(U1, PA), awemeUserInfo: { id: U1 } }, 'a row', { awemeUid: U1 }).awemeName, '', 'missing awemeUserInfo.name becomes empty string');
    assert.throws(() => multiAwemeRow({ ...pairRow(U1, PA), awemeUserInfo: { id: U1, name: 123 } }, 'a row', { awemeUid: U1 }), (err) => err.code === 'SCHEMA_MISMATCH' && /"awemeUserInfo\.name" is a number, not a string/.test(err.message));
    assert.throws(() => multiAwemeRow(pairRow(U1, PA, { authTypes: null }), 'a row', { awemeUid: U1 }), (err) => err.code === 'SCHEMA_MISMATCH');
    assert.throws(() => multiAwemeRow({ ...pairRow(U1, PA), userId: 7, awemeUserInfo: { id: '7' } }, 'a row', { awemeUid: '7' }), (err) => err.code === 'SCHEMA_MISMATCH' && /"userId" is a number, not a string of digits/.test(err.message));
    assert.throws(() => multiAwemeRow(pairRow(U2, PA), 'a row', { awemeUid: U1 }), (err) => err.code === 'SCHEMA_MISMATCH' && /is not the 抖音号 asked for/.test(err.message));
});

// ---- check-product-delivery-type ------------------------------------------------------------------------------------------------------------------------------------

test('readDeliveryType: ONE GET per product — productIds and checkAll=true, as the live read of R7 — and an empty list is a product with nothing flagged', async () => {
    const { t, factory } = setup();
    const result = await readDeliveryType(t, ACCOUNT, PA);
    assert.equal(factory.sent.length, 1);
    const [s] = factory.sent;
    assert.deepEqual([s.method, s.path, s.body], ['GET', OVERALL_PATHS.deliveryType, null]);
    assert.deepEqual(s.query, { productIds: PA, checkAll: 'true', aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(result, { productId: PA, flagged: [], desc: [] });
});

test('readDeliveryType: what the platform lists for the product is passed on (a code, text, an object), and an answer of another shape is SCHEMA_MISMATCH', async () => {
    const answer = (data) => ({ deliveryTypeAnswer: () => ({ status_code: 0, message: 'success', data }) });
    const read = (data, product = PA) => readDeliveryType(setup(fresh(answer(data))).t, ACCOUNT, product);
    const flagged = await read({ results: { [PA]: ['CreateRoi2Limit', { code: 3 }, 7] }, desc: { [PA]: ['说明'] }, extra: {} });
    assert.deepEqual(flagged.flagged, ['CreateRoi2Limit', { code: 3 }, 7]);
    assert.deepEqual(flagged.desc, ['说明']);
    assert.deepEqual((await read({ results: { [PA]: [] } })).desc, [], 'desc may be left out');
    await mismatch(read({}), /"results" is missing, not an object/);
    await mismatch(read({ results: [] }), /"results" is a list, not an object/);
    await mismatch(read({ results: {} }), /does not mention product/);
    await mismatch(read({ results: { [PA]: 'x' } }), /results\[\S+\] is a string, not a list/);
    await mismatch(read({ results: { [PA]: [] }, desc: [] }), /"desc" is a list, not an object/);
    await mismatch(read({ results: { [PA]: [] }, desc: { [PA]: 'x' } }), /desc\[\S+\] is a string, not a list/);
    // the answer of another product's id is not this product's
    await mismatch(read({ results: { [PB]: [] } }), /does not mention product/);
});

// ---- the ROI suggestion of the multi form ----------------------------------------------------------------------------------------------------------------------------

test('pairsSuggestionInput is the multi form\'s input: authorId "0", adId 0, scene 1, the cost items, the 抖音号 per product, the graph flag — the key order of the live read', () => {
    const input = pairsSuggestionInput({ pairs: [{ productId: PA, awemeUid: U1 }, { productId: PB, awemeUid: U2 }, { productId: PA, awemeUid: U2 }], graph: true });
    assert.equal(JSON.stringify(input), JSON.stringify({
        marGoal: 1, authorId: '0', adId: 0, deepExternalAction: 576, adlabScene: 1, overallROICostItems: [3, 4], productID2AwemeUIDList: { [PA]: [U1, U2], [PB]: [U2] }, whiteListMap: { overallMarketingSuggestRoiGraph: true },
    }));
    assert.equal(pairsSuggestionInput({ pairs: [{ productId: PA, awemeUid: U1 }], graph: false }).whiteListMap.overallMarketingSuggestRoiGraph, false);
    assert.equal(Object.hasOwn(input, 'filledRoi2Goal'), false, 'the baseline input carries no goal: the typed goal is added by the graph flow only');
    assert.deepEqual(pairsSuggestionInput({ pairs: [{ productId: PA, awemeUid: U1 }], graph: false, costItems: [4, 3] }).overallROICostItems, [3, 4]);
});

test('readPairsRoiSuggestion with the graph flag: TWO POSTs — the baseline, then the inputs built from its answer and the typed goal — and the cap is the SECOND answer\'s roi2UpperBound', async () => {
    const state = fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, overallRoiHistoryData: { historySetRoi: 2.4 }, whiteListMap: {} } });
    const answers = [
        { ecpRoi2Goal: 2.2, roi2UpperBound: 99, overallRoiHistoryData: { historySetRoi: 2.4 }, whiteListMap: {} },
        { ecpRoi2Goal: 2.3, roi2UpperBound: 7.5, whiteListMap: {} },
    ];
    let n = 0;
    const { t, factory } = setup(state, async (req) => {
        if (req.url.pathname === P.roiSuggestion) { state.suggestionBodies.push(req.body); const out = answers[n]; n += 1; return { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [out] } }; }
        return platform(state)(req);
    });
    const suggestion = await readPairsRoiSuggestion(t, ACCOUNT, { pairs: [{ productId: PA, awemeUid: U1 }], roi: 2.1, graph: true });
    assert.equal(factory.sent.length, 2);
    assert.deepEqual(factory.sent.map((s) => [s.method, s.path, s.query]), [['POST', P.roiSuggestion, { aavid: AAVID, gfversion: GFVERSION }], ['POST', P.roiSuggestion, { aavid: AAVID, gfversion: GFVERSION }]]);
    const base = pairsSuggestionInput({ pairs: [{ productId: PA, awemeUid: U1 }], graph: true });
    assert.deepEqual(state.suggestionBodies[0], { getSuggestedRoiGoalInputs: [base] }, 'the baseline: the input alone');
    // the typed goal is not above the baseline's suggested goal: the first input carries the history baseline (the page's scenario function), the second only the goal
    assert.deepEqual(state.suggestionBodies[1], {
        getSuggestedRoiGoalInputs: [{ ...base, filledRoi2Goal: 2.1, baseLineRoi2Goal: 2.4, baseLineRoi2GoalType: 3 }, { ...base, filledRoi2Goal: 2.1 }],
    });
    assert.equal(suggestion.available, true);
    assert.equal(suggestion.roi2UpperBound, 7.5, 'the second answer\'s cap, not the baseline\'s');
    assert.equal(suggestion.ecpRoi2Goal, 2.3);
    assert.deepEqual(suggestion.baseline, { ecpRoi2Goal: 2.2, historySetRoi: 2.4 });
    // a typed goal above the suggested one: both inputs carry only the goal
    n = 0; state.suggestionBodies.length = 0;
    await readPairsRoiSuggestion(setup(state, async (req) => {
        if (req.url.pathname === P.roiSuggestion) { state.suggestionBodies.push(req.body); const out = answers[n]; n += 1; return { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [out] } }; }
        return platform(state)(req);
    }).t, ACCOUNT, { pairs: [{ productId: PA, awemeUid: U1 }], roi: 3, graph: true });
    assert.deepEqual(state.suggestionBodies[1].getSuggestedRoiGoalInputs, [{ ...base, filledRoi2Goal: 3 }, { ...base, filledRoi2Goal: 3 }]);
});

test('readPairsRoiSuggestion without the graph flag: TWO POSTs of the BASELINE input, the goal typed in the field is never put into an input — the page sends getSuggestedRoiGoalInputs: U ? M : N, and N is the baseline list (CRE index~103.c9aeb40a.js @6836)', async () => {
    const state = fresh();
    const { t, factory } = setup(state);
    const pairs = [{ productId: PA, awemeUid: U1 }];
    const suggestion = await readPairsRoiSuggestion(t, ACCOUNT, { pairs, roi: 2.5, graph: false });
    const base = pairsSuggestionInput({ pairs, graph: false });
    assert.equal(factory.sent.length, 2, 'the page asks the baseline, and asks it again as the main read');
    assert.deepEqual(state.suggestionBodies, [{ getSuggestedRoiGoalInputs: [base] }, { getSuggestedRoiGoalInputs: [base] }], 'both are the baseline: no filledRoi2Goal, no baseline-goal keys');
    assert.equal(state.suggestionBodies.some((b) => JSON.stringify(b).includes('filledRoi2Goal')), false);
    assert.equal(suggestion.available, true);
    assert.equal(suggestion.roi2UpperBound, 7.5);
    // the cap is the SECOND answer's here too
    const answers = [{ ecpRoi2Goal: 2.2, roi2UpperBound: 99, whiteListMap: {} }, { ecpRoi2Goal: 2.3, roi2UpperBound: 6, whiteListMap: {} }];
    let n = 0;
    const second = await readPairsRoiSuggestion(setup(state, async (req) => {
        if (req.url.pathname === P.roiSuggestion) { const out = answers[n]; n += 1; return { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [out] } }; }
        return platform(state)(req);
    }).t, ACCOUNT, { pairs, roi: 2.5, graph: false });
    assert.deepEqual([second.roi2UpperBound, second.ecpRoi2Goal], [6, 2.3]);
    assert.deepEqual(second.baseline, { ecpRoi2Goal: 2.2, historySetRoi: null });
    // a baseline the platform refuses ends the read there (the page's main read is not made)
    const refused = setup(fresh({ roiRefuse: true }));
    const none = await readPairsRoiSuggestion(refused.t, ACCOUNT, { pairs, roi: 2.5, graph: false });
    assert.equal(none.available, false);
    assert.equal(refused.factory.sent.length, 1);
});

test('readPairsRoiSuggestion: the platform refusing the read in its words is "no cap" (the page swallows it), a changed answer is SCHEMA_MISMATCH, and the baseline refused ends the read there', async () => {
    const refused = await readPairsRoiSuggestion(setup(fresh({ roiRefuse: true })).t, ACCOUNT, { pairs: [{ productId: PA, awemeUid: U1 }], roi: 2.5, graph: true });
    assert.equal(refused.available, false);
    assert.match(refused.reason, /建议服务暂不可用/);
    const { factory, t } = setup(fresh({ roiRefuse: true }));
    await readPairsRoiSuggestion(t, ACCOUNT, { pairs: [{ productId: PA, awemeUid: U1 }], roi: 2.5, graph: true });
    assert.equal(factory.sent.length, 1, 'the baseline was refused: the second POST is not sent');
    await mismatch(readPairsRoiSuggestion(setup(fresh({ roiAnswer: { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [{ roi2UpperBound: 'high' }] } } })).t, ACCOUNT, { pairs: [{ productId: PA, awemeUid: U1 }], roi: 2.5, graph: false }), /roi2UpperBound/);
});

test('roiCapProblem: unconditional on this form — a goal above the second answer\'s roi2UpperBound is the page\'s error; no cap, no suggestion, or a goal at the cap is none; roiWarning is the page\'s softer 偏高 above the suggestion', () => {
    const s = (over) => ({ available: true, roi2UpperBound: 7.5, ecpRoi2Goal: 2.2, ...over });
    assert.equal(roiCapProblem(7.6, s()), '当前设置过高，为保障基本跑量，最大不超过7.5');
    assert.equal(roiCapProblem(7.5, s()), null);
    assert.equal(roiCapProblem(2.5, s()), null);
    assert.equal(roiCapProblem(9, s({ roi2UpperBound: null })), null, 'the page falls back to 0.01 ~ 10000');
    assert.equal(roiCapProblem(9, s({ roi2UpperBound: 0 })), null);
    assert.equal(roiCapProblem(9, { available: false, reason: 'refused' }), null);
    assert.equal(roiCapProblem(9, null), null);
    // the 全域 form needs dualCommissionCreationDeliveryLogic for this error; this form does not
    assert.equal(roiCapProblem(8, s({ dualCommissionCreationDeliveryLogic: false })), '当前设置过高，为保障基本跑量，最大不超过7.5');
    assert.match(roiWarning(3, s()), /当前设置偏高/);
    assert.equal(roiWarning(2.2, s()), null);
    assert.equal(roiWarning(2, s()), null);
    assert.equal(roiWarning(3, s({ ecpRoi2Goal: null })), null);
    assert.equal(roiWarning(3, { available: false }), null);
});

// ---- the two switches only some accounts have ------------------------------------------------------------------------------------------------------------------------

test('readShippingInsuranceSwitch: GET GetSmartShippingInsuranceSwitch with MarGoal 1 — data.EnableOpen is a boolean — and the mode the page sets from it (ACTIVATED 2 or DISABLED 1)', async () => {
    const { t, factory } = setup();
    assert.deepEqual(await readShippingInsuranceSwitch(t, ACCOUNT), { enableOpen: true });
    assert.deepEqual(factory.sent.map((s) => [s.method, s.path, s.query]), [['GET', OVERALL_PATHS.shippingSwitch, { MarGoal: '1', aavid: AAVID, gfversion: GFVERSION }]]);
    assert.equal((await readShippingInsuranceSwitch(setup(fresh({ shippingSwitch: { EnableOpen: false } })).t, ACCOUNT)).enableOpen, false);
    assert.equal(shippingInsuranceMode(true), 2);
    assert.equal(shippingInsuranceMode(false), 1);
    await mismatch(readShippingInsuranceSwitch(setup(fresh({ shippingSwitch: {} })).t, ACCOUNT), /"EnableOpen" is missing, not true\/false/);
    await mismatch(readShippingInsuranceSwitch(setup(fresh({ shippingSwitch: { EnableOpen: 'yes' } })).t, ACCOUNT), /"EnableOpen" is a string, not true\/false/);
});

test('installmentMode: the default of the 智能分期免息 field — ACTIVATED 2 on the default-on whitelist, DISABLED 1 otherwise (CRE index~95 @25328)', () => {
    assert.equal(installmentMode(flagsOf({ smart_installment_default_on_white_list: true })), 2);
    assert.equal(installmentMode(flagsOf({})), 1);
});
