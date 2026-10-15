import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    MATERIAL, PLATFORM_DERIVED, SELF_CHANGING, UPDATE_PATH, asSent, bodyDifference, budgetTextOf, budgetYuanOf, buildUpdateBody, changedPaths, compactTop, currency, dayjsUnix, derivedDeclaration,
    derivedWhy, flattenPaths, formModel, fragmentsOf, judgeDetailChange, keyChange, materialTypesOf, multiProductsCreativeOf, onlyNewKeys, roundTripDrift, selfChangingWhy, settingsFingerprint,
    supportReasons, tsOf, under,
} from '../src/commands/qianchuan/edit-form-body.mjs';
import { ADDETAIL_PATH, adDetailQuery, formFacts, formGaps, projectFacts } from '../src/commands/qianchuan/edit-form-detail.mjs';
import { AWEME, CHANNEL, NICK, ORDER, P1, P2, PLAN, adDetailOf, awemeInfo, bj, catalog, creative, formPlan } from './qianchuan-edit-form-helpers.mjs';

// The body of the whole-plan update, built as the uni-creation 推商品 edit form builds it (edit-form-body.mjs): the literal unchanged round trip for the fixture plan,
// the order of the page's transformers, lodash-merge semantics, the currency.js port, the form's own normalizations (roundTripDrift), what is supported, and the
// key-path differences the preview and the read-back are judged by. Every id, name and number here is made up.

const NO_BLOCKS = { videos: [], atlases: [], grayVideos: [], grayImages: [] };
const reads = (over = {}) => ({ aweme: awemeInfo(), blocks: NO_BLOCKS, aigcFeature: true, authTypeChanged: null, uniMaterialUnlimited: false, pureroiFullCutSwitch: false, ...over });
const factsOf = (over = {}, mutate = null) => {
    const json = adDetailOf(PLAN, formPlan(over));
    if (mutate) mutate(json.data);
    return formFacts(json, PLAN, 'x');
};
const bodyOf = (facts, r = reads()) => buildUpdateBody(formModel(facts, r)).body;

/** The unchanged round trip of the fixture plan, literally: key order, types, and the keys JSON leaves out (undefined). */
const ROUND_TRIP = JSON.stringify({
    adId: PLAN, orderId: ORDER,
    orderInfo: {
        creativeSetting: { iesCoreUserId: AWEME },
        productChannelMap: {},
        productTagsMap: { [P1]: [101, 102] },
        adUpdateInfo: {
            deepExternalAction: 576, overallROICostItems: [], budget: '30000000', ecpRoi2Goal: 2.5, scheduleType: 2, startTime: String(bj('2026-10-10')), endTime: String(bj('2026-10-30', '23:59:59')),
            QCPXMode: 2, uniPromDeleteAllMaterials: true, enableAigcCreative: true, enableStarCreative: false,
        },
        createMultiProductsCreative: [{
            productId: P1, isUserEdit: false,
            createCreativeInfo: { creativeType: 2, creativeSetting: { iesCoreUserId: AWEME, creativeSource: NICK, hideInAweme: true }, proceduralCreative: { blockVideoMaterial: [], blockImageMaterials: [] } },
        }],
    },
    boundUserID: AWEME, adName: '测试计划A',
});

test('the adDetail request is the edit page\'s initialFn: deliveryScene 2, adId, checkUniPromAuthDowngrade 1, needCanDeliveryVerticalImage 1, in that order; nothing else', () => {
    assert.equal(ADDETAIL_PATH, '/ad/api/creation/v1/ad/adDetail');
    assert.deepEqual(Object.entries(adDetailQuery(PLAN)), [['deliveryScene', '2'], ['adId', PLAN], ['checkUniPromAuthDowngrade', '1'], ['needCanDeliveryVerticalImage', '1']]);
    assert.equal(UPDATE_PATH, '/ad/api/creation/v1/ad/update');
});

test('THE UNCHANGED ROUND TRIP: the body the form sends when nothing is changed equals, literally, the page\'s transformers merged in layout order', () => {
    const facts = factsOf();
    const body = bodyOf(facts);
    assert.equal(JSON.stringify(asSent(body)), ROUND_TRIP);
    assert.deepEqual(roundTripDrift(facts, body), [], 'the unchanged form changes nothing the plan holds');
    // the page's order: the form-level transformer first, then the fields depth-first (the estimate field is display "none" for 控成本, the excluded materials return nothing)
    assert.deepEqual(fragmentsOf(formModel(facts, reads())).map((f) => f.transformer), [
        'uni-product-update-order', 'AwemeInfoTransformer (update)', 'UpdateOrder (product)', 'DeepExternalActionUpdateOrderForUniPromProduct', 'SmartBidTypeUpdateForUniPromProduct',
        'UpdateOrderForUniPromProduct (overallROICostItems)', 'UpdateOrder (budget)', 'EstimateUpdateForUniPromProduct', 'UpdateOrder (roi2 goal)', 'UpdateOrder (schedule)', 'QcpxUpdateOrder',
        'MaterialTypeUpdateForUniPromProduct', 'UpdateForUniPromProduct (excluded materials)', 'UpdateForUniPromProduct (MultiMaterialInfo)', 'EnableAigcCreativeUpdateOrderForUniPromProduct',
        'UpdateOrder (star creative)', 'OrderNameUpdateOrder',
    ]);
    const skipped = fragmentsOf(formModel(facts, reads())).filter((f) => f.data === undefined).map((f) => f.transformer);
    assert.deepEqual(skipped, ['EstimateUpdateForUniPromProduct', 'UpdateForUniPromProduct (excluded materials)']);
    // the account aavid is in no part of the body (the request layer puts it in the query)
    assert.equal(JSON.stringify(asSent(body)).includes('aavid'), false);
});

test('long-term plans send no start or end (the schedule transformer\'s undefined values stay out of the JSON); a whitelist uni_material_unlimited adds deleteProductMaterials; JX off drops the AIGC key', () => {
    const facts = factsOf({ scheduleType: 1, startTime: '1789000000', endTime: '1924991999' });
    const u = asSent(bodyOf(facts)).orderInfo.adUpdateInfo;
    assert.equal(u.scheduleType, 1);
    assert.equal(Object.hasOwn(u, 'startTime'), false);
    assert.equal(Object.hasOwn(u, 'endTime'), false);
    assert.deepEqual(roundTripDrift(facts, bodyOf(facts)), [], 'a long-term plan\'s times are not part of its form');
    const unlimited = asSent(bodyOf(factsOf(), reads({ uniMaterialUnlimited: true }))).orderInfo.createMultiProductsCreative[0];
    assert.deepEqual(Object.keys(unlimited), ['productId', 'isUserEdit', 'deleteProductMaterials', 'createCreativeInfo']);
    assert.equal(unlimited.deleteProductMaterials, true);
    const noJx = asSent(bodyOf(factsOf(), reads({ aigcFeature: false })));
    assert.equal(Object.hasOwn(noJx.orderInfo.adUpdateInfo, 'enableAigcCreative'), false, 'its field is display "none": the transformer does not run');
});

test('the product field: channel only for a row that has one, tags only when the list is not empty, the creatives one per product in the product field\'s order', () => {
    const facts = factsOf({ products: [P2, P1], creatives: { [P1]: creative(P1), [P2]: creative(P2) }, goodsChannel: { [P2]: 5 } }, (d) => { d.goodsInfos[1].ecpProductTagList = []; });
    const b = asSent(bodyOf(facts));
    assert.deepEqual(b.orderInfo.productChannelMap, { [P2]: 5 });
    assert.deepEqual(b.orderInfo.productTagsMap, { [P2]: [103] }, 'an empty tag list is not sent');
    assert.deepEqual(b.orderInfo.createMultiProductsCreative.map((c) => c.productId), [P2, P1], 'goodsInfos order, not the creatives\' order');
    const zero = asSent(bodyOf(factsOf({ goodsChannel: { [P1]: 0 } })));
    assert.deepEqual(zero.orderInfo.productChannelMap, {}, 'a channel 0 is falsy for the edit initializer: no channelInfo, nothing in the map');
});

test('currency.js as module 9744 computes it: the budget\'s yuan round trip gives the plan\'s own text back for whole and fractional yuan, and 0 is no value', () => {
    for (const units of ['30000000', '30012345', '100', '1', '99999999999000', '12345678912345']) assert.equal(budgetTextOf(budgetYuanOf(units)), units, units);
    assert.equal(budgetYuanOf('30000000'), 300);
    assert.equal(budgetYuanOf('0'), undefined, '`|| undefined`: a zero budget is no value');
    assert.equal(budgetTextOf(undefined), '0', 'currency(undefined) is 0');
    assert.equal(currency('1,234.5', 2).value, 1234.5, 'non-digits are dropped, as currency.js does');
    assert.equal(currency(0.1, 5).multiply(3).value, 0.3);
    assert.equal(currency(0.000015, 5).intValue, 2, 'Math.round of the toFixed(4) text, as module 9744 rounds (1.5 → 2)');
    assert.equal(currency(0.000025, 5).divide(1).intValue, 3, 'divide parses its divisor without rounding');
    assert.equal(dayjsUnix(1790000000), 1790000000);
    assert.equal(dayjsUnix(1790000000.7), 1790000000, 'dayjs.unix(x).unix() floors the milliseconds');
    assert.ok(Number.isNaN(dayjsUnix(9e15)), 'a time a Date cannot hold is NaN');
});

test('the page\'s helpers: cA drops undefined top-level keys only; TS reads awemeUserInfo; the material types count videos and images, not a title alone', () => {
    assert.deepEqual(compactTop({ a: undefined, b: { c: undefined }, d: '' }), { b: { c: undefined }, d: '' });
    assert.deepEqual(tsOf({ awemeUserInfo: { id: '7', name: 'x' } }), { userId: '7', nickName: 'x' });
    assert.deepEqual(tsOf(null), { userId: '', nickName: '' });
    assert.deepEqual(materialTypesOf([{ videoMaterial: [], imageMaterial: [], titleMaterial: [{ title: 't' }] }]), [MATERIAL.SmartSelect]);
    assert.deepEqual(materialTypesOf([{ videoMaterial: [{}], imageMaterial: [] }]), [MATERIAL.SmartSelect, MATERIAL.SelfSelect]);
    assert.deepEqual(materialTypesOf([{ imageMaterial: [{}] }]), [MATERIAL.SmartSelect, MATERIAL.SelfSelect]);
});

test('the creatives builder copies the 智能优选 stub branch of module 9741, and the self-selected branch only for the command that asks for it (plan-edit-materials): otherwise it is refused, and excluded videos always are, never guessed', () => {
    const model = formModel(factsOf(), reads());
    assert.throws(() => multiProductsCreativeOf({ ...model, materialTypes: [2, 3] }), /the self-selected branch is carried only by a command that asks for it \(reads\.selfSelect\): plan-edit-materials/);
    assert.throws(() => multiProductsCreativeOf({ ...model, blocks: { videos: [{ productId: P1 }], atlases: [] } }), /excluded videos need module 89841 `vk`/);
    const atlas = multiProductsCreativeOf({ ...model, blocks: { videos: [], atlases: [{ productId: P1, awemeItemId: '77', imageMode: 4, other: 'x' }] } });
    assert.deepEqual(atlas[0].createCreativeInfo.proceduralCreative.blockImageMaterials, [{ awemeItemId: '77', imageMode: 4 }], 'an excluded image set keeps the two keys the page keeps');
});

test('roundTripDrift: every normalization of the unchanged form is named (the field, never the value)', () => {
    const drift = (over, mutate, r) => roundTripDrift(factsOf(over, mutate), bodyOf(factsOf(over, mutate), r));
    assert.match(drift({ name: ' 测试计划A ' }).join(), /name \(the form sends it trimmed/);
    assert.match(drift({ star: true }).join(), /enableStarCreative/);
    assert.match(drift({}, null, reads({ authTypeChanged: true })).join(), /enableAigcCreative \(the form switches AIGC off on load/);
    assert.deepEqual(drift({ aigc: false }, null, reads({ authTypeChanged: true })), [], 'AIGC off stays off: the pre-check only matters when it is on');
    assert.match(drift({ creatives: { [P1]: creative(P1, { isUserEdit: true }) } }).join(), new RegExp(`createMultiProductsCreative\\[productId=${P1}\\]: isUserEdit`));
    const hidden = creative(P1);
    hidden.createCreativeInfo.creativeSetting.hideInAweme = false;
    assert.match(drift({ creatives: { [P1]: hidden } }).join(), /creativeSetting\.hideInAweme/);
    const renamed = creative(P1);
    renamed.createCreativeInfo.creativeSetting.creativeSource = '旧昵称';
    assert.match(drift({ creatives: { [P1]: renamed } }).join(), /creativeSource \(the 抖音号's current nickname\)/);
    assert.doesNotMatch(drift({ creatives: { [P1]: renamed } }).join(), /旧昵称|测试昵称甲/, 'no value is named');
    assert.match(drift({ creatives: {} }).join(), new RegExp(`productId=${P1}\\] \\(the plan holds no creative for this product`));
    assert.match(drift({ extraCreatives: [creative(P2)] }).join(), new RegExp(`product\\(s\\) the plan does not list in goodsInfos \\(${P2}\\)`));
    assert.match(drift({}, null, reads({ aweme: awemeInfo({ userId: '9200000000000099' }) })).join(), /boundUser/);
    assert.match(drift({ planCreativeUser: '9200000000000098' }).join(), /creativeSetting\.iesCoreUserId/);
    assert.match(drift({}, (d) => { d.adDetailInfo.budget = '030000000'; }).join(), /^$/, 'leading zeros are the same digits');
});

test('supportReasons: every kind of plan whose builder branch is not copied is refused with the reason, and a plan of the supported kind passes', () => {
    assert.deepEqual(supportReasons(factsOf(), reads()), []);
    const why = (over, mutate, r = reads()) => supportReasons(factsOf(over, mutate), r).join(' | ');
    assert.match(why({ marGoal: 2 }), /not a 推商品 plan \(marGoal 2\)/);
    assert.match(why({ smartBidType: 7 }), /not 控成本 \(smartBidType 7\).*get-suggested-estimate/);
    // the refusal stays, its reason is corrected: the page offers the edit form for a 放量 商品自选 plan and the account's 放量 plan read editOperation allowed (2026-10-09); "the platform does not allow 放量 plans to be edited" was an inference
    assert.match(why({ smartBidType: 7 }), /get-suggested-estimate\) and orderInfo\.deliveryExtra, which are not built here — the page itself offers its edit form for a 放量 商品自选 plan, and on 2026-10-09 the account's 放量 plan read operation\.editOperation as allowed, so this refusal is a gap of this tool \(that form path was never built\), not a recorded rule of the platform$/);
    assert.doesNotMatch(why({ smartBidType: 7 }), /does not allow 放量|first acceptance run found/, 'the old reason was an inference');
    assert.match(fs.readFileSync(new URL('../src/commands/qianchuan/edit-form-body.mjs', import.meta.url), 'utf8'), /The refusal is this tool's gap, not a recorded rule of the platform: the page offers its edit form for a 放量 商品自选 plan, and on 2026-10-09 the account's 放量 plan read\n\/\/ operation\.editOperation as allowed/);
    assert.match(why({ smartBidType: 3 }), /not 控成本 \(smartBidType 3\)/, 'any bid type but 控成本, not only 放量');
    assert.match(why({ adlabScene: 1 }), /乘方 plan \(adlabScene 1\)/);
    assert.match(why({ adlabScene: 0, extraInfo: { adlabScene: 1 } }), /乘方 plan/, 'the plan table\'s test takes the first non-zero of the two places');
    assert.match(why({}, (d) => { d.adDetailInfo.autoManageCmd.isUniPromShop = true; }), /全店托管 plan \(autoManageCmd\.isUniPromShop true\)/);
    assert.equal(why({}, (d) => { d.adDetailInfo.autoManageCmd.isUniPromShop = false; }), '');
    assert.throws(() => factsOf({}, (d) => { d.adDetailInfo.autoManageCmd.isUniPromShop = 'yes'; }), /isUniPromShop is a string/);
    assert.match(why({ scheduleType: 4 }), /schedule type is 4/);
    assert.match(why({ costItems: [1] }), /综合营销 cost items/);
    const withVideo = creative(P1);
    withVideo.createCreativeInfo.proceduralCreative = { videoMaterial: [{ videoId: 'v' }] };
    assert.match(why({ creatives: { [P1]: withVideo } }), /self-selected materials or titles/);
    const withTitle = creative(P1);
    withTitle.createCreativeInfo.proceduralCreative = { titleMaterial: [{ title: 't' }] };
    assert.match(why({ creatives: { [P1]: withTitle } }), /a title alone would be DROPPED/);
    assert.match(why({}, null, reads({ blocks: { ...NO_BLOCKS, videos: [{}] } })), /excluded materials/);
    assert.match(why({}, null, reads({ blocks: { ...NO_BLOCKS, grayImages: [{}] } })), /excluded materials/);
    assert.match(why({ boundUsers: [AWEME, '9200000000000012'] }), /names 2 抖音号/);
    assert.match(why({ products: [], creatives: {} }), /lists no product/);
    assert.match(why({ deepExternalAction: 326 }, null, reads({ pureroiFullCutSwitch: true })), /整体支付ROI.*upgrade dialog/);
    assert.equal(why({ deepExternalAction: 326 }), '', 'without pureroi_full_cut_switch the form opens no dialog');
    assert.equal(supportReasons(factsOf({ costItems: [] }), null).length, 0, 'without the other reads only the detail\'s own kinds are judged');
    assert.match(formGaps(factsOf({ ecpRoi2Goal: undefined })).join(), /ecpRoi2Goal is missing for a 控成本 plan/);
});

test('formFacts: every key the form or the read-back needs is REQUIRED with the type the real answer carried; another plan or no plan is SCHEMA_MISMATCH', () => {
    const facts = factsOf();
    assert.deepEqual([facts.id, facts.orderId, facts.budget, facts.scheduleType, facts.qcpxMode, facts.enableAigcCreative, facts.boundUserIds], [PLAN, ORDER, '30000000', 2, 2, true, [AWEME]]);
    assert.deepEqual(facts.editable, { allowed: true, reason: null });
    assert.equal(facts.creatives[0].productId, P1);
    assert.deepEqual(facts.goods.map((g) => [g.id, g.channel, g.tags]), [[P1, null, [101, 102]]]);
    const breaks = [
        ['adDetailInfo.id is another plan', (d) => { d.adDetailInfo.id = '1000000000000000009'; }, /not the plan asked for/],
        ['no adDetailInfo', (d) => { delete d.adDetailInfo; }, /carries no plan detail/],
        ['empty adDetailInfo', (d) => { d.adDetailInfo = {}; }, /carries no plan detail/],
        ['orderId missing', (d) => { delete d.adDetailInfo.orderId; }, /orderId is missing/],
        ['name a number', (d) => { d.adDetailInfo.name = 7; }, /name is a number, not text/],
        ['marGoal text', (d) => { d.adDetailInfo.marGoal = '1'; }, /marGoal is a string, not an integer/],
        ['budget a fraction', (d) => { d.adDetailInfo.budget = '300.5'; }, /budget is "300\.5", not text of digits/],
        ['ecpRoi2Goal text', (d) => { d.adDetailInfo.ecpRoi2Goal = '2.5'; }, /ecpRoi2Goal is a string, not a number/],
        ['startTime missing', (d) => { delete d.adDetailInfo.startTime; }, /startTime is missing/],
        ['qcpxMode missing', (d) => { delete d.adDetailInfo.qcpxMode; }, /qcpxMode is missing/],
        ['autoManageCmd missing', (d) => { delete d.adDetailInfo.autoManageCmd; }, /autoManageCmd is missing, not an object/],
        ['enableAigcCreative missing', (d) => { delete d.adDetailInfo.autoManageCmd.enableAigcCreative; }, /enableAigcCreative is missing/],
        ['enableStarCreative text', (d) => { d.adDetailInfo.autoManageCmd.enableStarCreative = 'false'; }, /enableStarCreative is a string/],
        ['overallRoiCostItems an object', (d) => { d.adDetailInfo.overallRoiCostItems = {}; }, /overallRoiCostItems is an object, not a list/],
        ['createMultiProductsCreative missing', (d) => { delete d.adDetailInfo.createMultiProductsCreative; }, /createMultiProductsCreative is missing, not a list/],
        ['a creative without creativeSetting', (d) => { delete d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting; }, /creativeSetting is missing/],
        ['hideInAweme missing', (d) => { delete d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting.hideInAweme; }, /hideInAweme is missing/],
        ['isUserEdit text', (d) => { d.adDetailInfo.createMultiProductsCreative[0].isUserEdit = 'no'; }, /isUserEdit is a string/],
        ['videoMaterial an object', (d) => { d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative = { videoMaterial: {} }; }, /videoMaterial is an object, not a list/],
        ['operation missing', (d) => { delete d.adDetailInfo.operation; }, /operation is missing, not an object/],
        ['editOperation.editable text', (d) => { d.adDetailInfo.operation.editOperation.editable = 'yes'; }, /editOperation\.editable is a string/],
        ['a flag of another type', (d) => { d.adDetailInfo.operation.copyOperation = 'x'; }, /operation\.copyOperation is "x"/],
        ['goodsInfos missing', (d) => { delete d.goodsInfos; }, /goodsInfos is missing, not a list/],
        ['a goods row without id', (d) => { delete d.goodsInfos[0].id; }, /goodsInfos\[0\]\.id is missing/],
        ['a goods channel text', (d) => { d.goodsInfos[0].channel = '3'; }, /goodsInfos\[0\]\.channel is a string/],
        ['tags an object', (d) => { d.goodsInfos[0].ecpProductTagList = {}; }, /ecpProductTagList is an object, not a list/],
        ['boundUser missing', (d) => { delete d.boundUser; }, /boundUser is missing, not a list/],
        ['a boundUser id above 2^53 as a number', (d) => { d.boundUser[0].id = 9200000000000011000; }, /boundUser\[0\]\.id is a number that cannot be read exactly/],
        ['adOptType missing', (d) => { delete d.adDetailInfo.adOptType; }, /adOptType is missing/],
        ['modifyTime missing', (d) => { delete d.adDetailInfo.modifyTime; }, /modifyTime is missing/],
        ['adlabScene text', (d) => { d.adDetailInfo.autoManageCmd.adlabScene = '1'; }, /adlabScene is a string/],
        // a material list of another shape is never "no materials": the plan would look 智能优选 and the whole-form write would drop its titles / images
        ['titleMaterial an object', (d) => { d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative = { titleMaterial: { t: 1 } }; }, /titleMaterial is an object, not a list/],
        ['imageMaterial text', (d) => { d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative = { imageMaterial: 'x' }; }, /imageMaterial is a string, not a list/],
        ['proceduralCreative a list', (d) => { d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative = []; }, /proceduralCreative is a list, not an object/],
        ['uniPromShopId a boolean', (d) => { d.adDetailInfo.uniPromShopId = true; }, /uniPromShopId is a boolean, not an id/],
        ['uniPromShopId not digits', (d) => { d.adDetailInfo.uniPromShopId = 'abc'; }, /uniPromShopId is "abc", not an id/],
        ['uniPromShopId an object', (d) => { d.adDetailInfo.uniPromShopId = {}; }, /uniPromShopId is an object, not an id/],
        ['uniPromShopId negative', (d) => { d.adDetailInfo.uniPromShopId = -1; }, /uniPromShopId is a number, not an id/],
        ['a goods channel a list', (d) => { d.goodsInfos[0].channel = [3]; }, /goodsInfos\[0\]\.channel is a list, not an integer or an object/],
        ['a goods channel a fraction', (d) => { d.goodsInfos[0].channel = 1.5; }, /goodsInfos\[0\]\.channel is a number, not an integer or an object/],
        ['modifyTime no date can hold', (d) => { d.adDetailInfo.modifyTime = '99999999999999'; }, /modifyTime is .*no date can show/],
        ['startTime of a plan with dates, no date can hold', (d) => { d.adDetailInfo.startTime = '99999999999999'; }, /startTime is .*no date can show/],
    ];
    for (const [label, mutate, words] of breaks) {
        assert.throws(() => factsOf({}, mutate), (err) => err.code === 'SCHEMA_MISMATCH' && words.test(err.message), label);
    }
    // what is optional is optional: no ROI goal (a 放量 plan), no plan-level creativeSetting, no editOperation (unknown, not a lock)
    assert.equal(factsOf({ ecpRoi2Goal: undefined }).ecpRoi2Goal, null);
    assert.equal(factsOf({}, (d) => { delete d.adDetailInfo.creativeSetting; }).planCreativeUserId, null);
    assert.deepEqual(factsOf({}, (d) => { delete d.adDetailInfo.operation.editOperation; }).editable, { allowed: null, reason: null });
    assert.deepEqual(factsOf({}, (d) => { delete d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative; }).creatives[0].videoMaterial, []);
    assert.deepEqual(factsOf({ editable: false, editMsg: `计划审核中 ${'9300000000000001'}` }).editable, { allowed: false, reason: '计划审核中 <digits>' }, 'the platform\'s words, other ids masked');
});

test('key paths: arrays of creatives and goods are matched by their id (an added product does not shift the others), duplicates fall back to indexes, values never appear', () => {
    const flat = flattenPaths({ orderInfo: { createMultiProductsCreative: [{ productId: P1, a: 1 }, { productId: P2, a: 2 }], empty: {}, list: [] } });
    assert.deepEqual([...flat.keys()], [`orderInfo.createMultiProductsCreative[productId=${P1}].productId`, `orderInfo.createMultiProductsCreative[productId=${P1}].a`,
        `orderInfo.createMultiProductsCreative[productId=${P2}].productId`, `orderInfo.createMultiProductsCreative[productId=${P2}].a`, 'orderInfo.empty', 'orderInfo.list']);
    const dup = flattenPaths({ goodsInfos: [{ id: P1 }, { id: P1 }] });
    assert.deepEqual([...dup.keys()], ['goodsInfos[0].id', 'goodsInfos[1].id']);
    assert.deepEqual(changedPaths(flattenPaths({ a: 1, b: { c: 2 } }), flattenPaths({ a: 1, b: { c: 3 }, d: 4 })), ['b.c', 'd']);
    assert.equal(under('a.b[x=1].c', 'a.b[x=1]'), true);
    assert.equal(under('a.bc', 'a.b'), false);
});

test('bodyDifference: exactly the intended paths must differ — a stray difference or an intended path the change did not reach is a problem; an empty map\'s own leaf is allowed only as itself', () => {
    const facts = factsOf();
    const model = formModel(facts, reads());
    const unchanged = buildUpdateBody(model).body;
    const qcpx = buildUpdateBody({ ...model, qcpxMode: 1 }).body;
    assert.deepEqual(bodyDifference(unchanged, qcpx, { intended: ['orderInfo.adUpdateInfo.QCPXMode'] }).problems, []);
    assert.match(bodyDifference(unchanged, buildUpdateBody({ ...model, qcpxMode: 1, budget: 400 }).body, { intended: ['orderInfo.adUpdateInfo.QCPXMode'] }).problems.join(), /also differs .* at orderInfo\.adUpdateInfo\.budget/);
    assert.match(bodyDifference(unchanged, unchanged, { intended: ['orderInfo.adUpdateInfo.QCPXMode'] }).problems.join(), /does not reach orderInfo\.adUpdateInfo\.QCPXMode/);
    const added = buildUpdateBody({ ...model, products: [...model.products, { id: P2, productId: P2, channelInfo: { channel: 5 }, ecpProductTagList: [103] }] }).body;
    const want = { intended: [`orderInfo.createMultiProductsCreative[productId=${P2}]`, `orderInfo.productTagsMap.${P2}`, `orderInfo.productChannelMap.${P2}`], required: [`orderInfo.createMultiProductsCreative[productId=${P2}]`] };
    assert.match(bodyDifference(unchanged, added, want).problems.join(), /also differs .* at orderInfo\.productChannelMap$/, 'the empty map\'s "{}" leaf went: not allowed unless named');
    assert.deepEqual(bodyDifference(unchanged, added, { ...want, exact: ['orderInfo.productChannelMap', 'orderInfo.productTagsMap'] }).problems, []);
    assert.deepEqual(bodyDifference(unchanged, added, { ...want, exact: ['orderInfo.productChannelMap'] }).shown, want.intended);
});

test('the read-back judgement: intended paths, paths that change by themselves (with their reason) and the rest — unexpected — apart; the fingerprint follows only the settings', () => {
    const before = adDetailOf(PLAN, formPlan()).data;
    const plan = formPlan({ adDeliveryType: 2, adDeliveryName: '审核中', modifyTime: '1789500999', qcpxMode: 1 });
    const after = adDetailOf(PLAN, plan, { ...catalog(), [P1]: { ...catalog()[P1], name: '改名' } }).data;
    after.adDetailInfo.operation.editOperation.editable = false;
    const judged = judgeDetailChange(before, after, ['adDetailInfo.qcpxMode']);
    assert.deepEqual(judged.intended, ['adDetailInfo.qcpxMode']);
    assert.deepEqual(judged.unexpected, []);
    assert.deepEqual(judged.selfChanging, ['adDetailInfo.adDeliveryName', 'adDetailInfo.adDeliveryType', 'adDetailInfo.modifyTime', 'adDetailInfo.operation.editOperation.editable', `goodsInfos[id=${P1}].name`]);
    assert.equal(settingsFingerprint(before, ['adDetailInfo.qcpxMode']), settingsFingerprint(after, ['adDetailInfo.qcpxMode']));
    assert.notEqual(settingsFingerprint(before), settingsFingerprint(after), 'without the exclusion the change shows');
    const moved = adDetailOf(PLAN, formPlan({ budget: '45600000' })).data;
    assert.deepEqual(judgeDetailChange(before, moved, ['adDetailInfo.qcpxMode']).unexpected, ['adDetailInfo.budget']);
    assert.notEqual(settingsFingerprint(before, ['adDetailInfo.qcpxMode']), settingsFingerprint(moved, ['adDetailInfo.qcpxMode']));
    assert.match(settingsFingerprint(before), /^\d+:[0-9a-f]{16}$/, 'a digest: no value');
    // every self-changing rule has its reason, and a setting has none
    for (const s of SELF_CHANGING) assert.ok(typeof s.why === 'string' && s.why.length > 10);
    assert.equal(selfChangingWhy('adDetailInfo.budget'), null);
    assert.equal(selfChangingWhy(`goodsInfos[id=${P1}].id`), null, 'the set of products is a setting');
    assert.equal(selfChangingWhy('boundUser[id=1].id'), null);
    assert.match(selfChangingWhy('boundUser[id=1].name'), /profile/);
    assert.match(selfChangingWhy('roomInfos[0].anchor.name'), /live room/);
    assert.equal(selfChangingWhy('roomInfos[0].anchor.id'), null);
    assert.match(selfChangingWhy('adDetailInfo.hitPureOrderPayActivity'), /activity enrolment/);
    // the signed addresses of a saved self-selected video (seen live 2026-10-15), on a 全域 entry and on a 乘方 pair; the ids, the Vid, the cover's webUri and the titles are settings
    const saved = (entry) => `adDetailInfo.createMultiProductsCreative[${entry}].createCreativeInfo.proceduralCreative`;
    for (const entry of [`productId=${P1}`, `pair=${P1}:7700000000000000001`]) {
        assert.match(selfChangingWhy(`${saved(entry)}.videoMaterial[0].coverImage.webUrl`), /signed address/);
        assert.match(selfChangingWhy(`${saved(entry)}.videoMaterial[2].playResource.urlList[0]`), /signed address/);
        for (const setting of ['videoMaterial[0].coverImage.webUri', 'videoMaterial[0].videoId', 'videoMaterial[0].materialId', 'videoMaterial[0].legoMid', 'videoMaterial[0].playResource.uri', 'videoMaterial[0].coverImage.width', 'titleMaterial[0].title']) {
            assert.equal(selfChangingWhy(`${saved(entry)}.${setting}`), null, setting);
        }
    }
    assert.match(selfChangingWhy('adDetailInfo.authorPureBlockHitGray'), /gray-release/);
    assert.match(selfChangingWhy('adDetailInfo.campaignInfo.campaignStatusType'), /ad group/);
    for (const setting of ['adDetailInfo.qcpxMode', 'adDetailInfo.startTime', 'adDetailInfo.weekSchedule[0]', 'adDetailInfo.autoManageCmd.enableAigcCreative', 'adDetailInfo.campaignInfo.name',
        'adDetailInfo.productNewOpen', 'orderKeywordInfo.keywordList', 'adDetailInfo.loadAutoPairQuota']) assert.equal(selfChangingWhy(setting), null, setting);
});

test('keyChange: a key APPEARED (nothing of it there before, not even under it), an empty object or list was FILLED, and everything else — a value that changed, a key that went, a container that emptied or became something else — is other', () => {
    const k = (before, after, path) => keyChange(path, flattenPaths(before), flattenPaths(after));
    assert.equal(k({ a: 1 }, { a: 1, b: 2 }, 'b'), 'appeared');
    assert.equal(k({ a: { x: 1 } }, { a: { x: 1, y: 2 } }, 'a.y'), 'appeared', 'a member next to the ones there');
    assert.equal(k({ a: 1 }, { a: 2 }, 'a'), 'other', 'a value that changed');
    assert.equal(k({ a: 1, b: 2 }, { a: 1 }, 'b'), 'other', 'a key that went');
    assert.equal(k({ a: {} }, { a: { x: 1 } }, 'a'), 'filled', 'the empty object\'s own leaf goes with its first member');
    assert.equal(k({ a: {} }, { a: { x: 1 } }, 'a.x'), 'appeared');
    assert.equal(k({ a: [] }, { a: [1] }, 'a'), 'filled');
    assert.equal(k({ a: [] }, { a: [1] }, 'a[0]'), 'appeared');
    assert.equal(k({ a: [] }, { a: {} }, 'a'), 'other', 'an empty list that became an empty object is a change of type, not a fill');
    assert.equal(k({ a: { x: 1 } }, { a: {} }, 'a'), 'other', 'a container that emptied: its members went');
    assert.equal(k({ a: { x: 1 } }, { a: {} }, 'a.x'), 'other');
    assert.equal(k({ a: 5 }, { a: { x: 1 } }, 'a'), 'other', 'a scalar that became an object');
    assert.equal(k({ a: 1 }, { a: 1 }, 'a'), 'other', 'not a changed path at all');
    assert.equal(k({}, {}, 'zzz'), 'other');
});

test('the keys the platform derives (PLATFORM_DERIVED): declared with a reason and a shape, set aside ONLY as keys that appeared and in the shape seen — everything else about them is unexpected', () => {
    assert.deepEqual(PLATFORM_DERIVED.map((d) => d.path), ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords']);
    for (const d of PLATFORM_DERIVED) {
        assert.equal(typeof d.accepts, 'function');
        assert.match(d.why, /docs\/VALIDATION\.md section 35/);
        assert.equal(derivedWhy(d.path), d.why);
    }
    assert.equal(derivedWhy('adDetailInfo.budget'), null);
    assert.equal(derivedWhy('adDetailInfo.creativeSetting'), null);
    const A = 'adDetailInfo.audienceCoverageCount';
    const K = 'adDetailInfo.creativeSetting.creativeKeywords';
    // the count: digits only, as text or as a whole number (the record of the first live run does not say whether the text was quoted)
    for (const leaf of ['"1234567"', '"0"', '"00123"', '1234567', '0']) assert.notEqual(derivedDeclaration(A, leaf), null, leaf);
    for (const leaf of ['""', '"12 3"', '"12a"', '"-5"', '"1.5"', '-5', '1.5', '1e+21', '1e-7', '" 12"', '12 ', '"12', '12"', 'null', 'true', '[]', '{}', '"१२३"', '"1234567" ', 'undefined', '']) assert.equal(derivedDeclaration(A, leaf), null, JSON.stringify(leaf));
    assert.notEqual(derivedDeclaration(K, '[]'), null);
    for (const leaf of ['{}', '"[]"', 'null', '[1]', '"kw"', '0', 'undefined']) assert.equal(derivedDeclaration(K, leaf), null, leaf);
    assert.equal(derivedDeclaration('adDetailInfo.creativeSetting.creativeKeywords[0]', '"kw"'), null, 'a member of the list is not the list');
    assert.equal(derivedDeclaration('adDetailInfo.autoManageCmd.audienceCoverageCount', '"1"'), null, 'the same name in another place');
    assert.equal(derivedDeclaration('audienceCoverageCount', '"1"'), null);
});

test('the read-back judgement sorts the keys that appeared: derived ones set aside, the other new keys named as such (newKeys), a changed value or a key that went apart — and only when ALL unexpected paths are new keys is a read worth waiting for', () => {
    const before = adDetailOf(PLAN, formPlan()).data;
    const clone = (mutate) => { const d = structuredClone(before); mutate(d); return d; };
    const judged = (mutate, intended = []) => judgeDetailChange(before, clone(mutate), intended);
    // the first live case: the two derived keys
    const derived = judged((d) => { d.adDetailInfo.audienceCoverageCount = '1234567'; d.adDetailInfo.creativeSetting.creativeKeywords = []; });
    assert.deepEqual(derived.derived, ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords']);
    assert.deepEqual([derived.unexpected, derived.newKeys, onlyNewKeys(derived)], [[], [], false]);
    // the second: a group of four keys
    const group = judged((d) => { d.adDetailInfo.audience = { age: 0, audienceType: 0, district: 'all', locationType: 0 }; });
    assert.deepEqual(group.unexpected, ['adDetailInfo.audience.age', 'adDetailInfo.audience.audienceType', 'adDetailInfo.audience.district', 'adDetailInfo.audience.locationType']);
    assert.deepEqual(group.newKeys, group.unexpected);
    assert.deepEqual(group.derived, []);
    assert.equal(onlyNewKeys(group), true);
    // a changed value among them: not only new keys
    const hidden = judged((d) => { d.adDetailInfo.audience = { age: 0 }; d.adDetailInfo.budget = '45600000'; });
    assert.deepEqual(hidden.unexpected, ['adDetailInfo.audience.age', 'adDetailInfo.budget']);
    assert.deepEqual(hidden.newKeys, ['adDetailInfo.audience.age']);
    assert.equal(onlyNewKeys(hidden), false);
    // a key that went among them
    const lost = judged((d) => { d.adDetailInfo.audience = { age: 0 }; delete d.adDetailInfo.productNewOpen; });
    assert.deepEqual([lost.unexpected, lost.newKeys, onlyNewKeys(lost)], [['adDetailInfo.audience.age', 'adDetailInfo.productNewOpen'], ['adDetailInfo.audience.age'], false]);
    // nothing unexpected is not "only new keys"
    const none = judged(() => {});
    assert.deepEqual([none.unexpected, none.newKeys, onlyNewKeys(none)], [[], [], false]);
    assert.equal(onlyNewKeys({ unexpected: [], newKeys: [] }), false);
    assert.equal(onlyNewKeys({ unexpected: ['a'], newKeys: ['a'] }), true);
    assert.equal(onlyNewKeys({ unexpected: ['a', 'b'], newKeys: ['a'] }), false);
    // the intended and the self-changing come first: a derived key under an intended prefix is the change, not a derived key
    const intended = judged((d) => { d.adDetailInfo.audienceCoverageCount = '1'; }, ['adDetailInfo.audienceCoverageCount']);
    assert.deepEqual([intended.intended, intended.derived], [['adDetailInfo.audienceCoverageCount'], []]);
    // a derived key in another shape: a new key, not set aside
    const text = judged((d) => { d.adDetailInfo.audienceCoverageCount = 'many'; });
    assert.deepEqual([text.derived, text.unexpected, text.newKeys], [[], ['adDetailInfo.audienceCoverageCount'], ['adDetailInfo.audienceCoverageCount']]);
    // the count as a whole number: set aside the same way; as a number that is not a whole non-negative one, not
    const whole = judged((d) => { d.adDetailInfo.audienceCoverageCount = 1234567; });
    assert.deepEqual([whole.derived, whole.unexpected, whole.newKeys], [['adDetailInfo.audienceCoverageCount'], [], []]);
    const negative = judged((d) => { d.adDetailInfo.audienceCoverageCount = -1; });
    assert.deepEqual([negative.derived, negative.unexpected, negative.newKeys], [[], ['adDetailInfo.audienceCoverageCount'], ['adDetailInfo.audienceCoverageCount']]);
    // there before and changed: a value that moved
    const had = structuredClone(before);
    had.adDetailInfo.audienceCoverageCount = '100';
    const changed = structuredClone(had);
    changed.adDetailInfo.audienceCoverageCount = '200';
    const moved = judgeDetailChange(had, changed, []);
    assert.deepEqual([moved.derived, moved.unexpected, moved.newKeys], [[], ['adDetailInfo.audienceCoverageCount'], []]);
    // the fingerprint of the read-back leaves the derived keys out (as an exact path), and only those
    const after = clone((d) => { d.adDetailInfo.audienceCoverageCount = '1234567'; d.adDetailInfo.creativeSetting.creativeKeywords = []; });
    assert.notEqual(settingsFingerprint(before), settingsFingerprint(after));
    assert.equal(settingsFingerprint(before), settingsFingerprint(after, [], derived.derived));
    assert.notEqual(settingsFingerprint(before), settingsFingerprint(after, [], ['adDetailInfo.audienceCoverageCount']), 'the other derived key still counts');
});

test('全店托管: the page leaves the edit form for a plan whose adDetailInfo.uniPromShopId is set (its own test is truthiness); this tool refuses it with the page\'s words and never prints the shop', () => {
    const shop = (v) => (d) => { d.adDetailInfo.uniPromShopId = v; };
    const why = (v, r = reads()) => supportReasons(factsOf({}, shop(v)), r).join(' | ');
    for (const v of ['7000000000000000001', 7000000000000000, '0']) {
        assert.match(why(v), /全店托管 plan \(adDetailInfo\.uniPromShopId is set\)/, String(v));
        assert.match(why(v), /系统提示.*请求失败，管理全店托管请前往投放管理页面/, String(v));
        assert.doesNotMatch(why(v), /7000000000000000/, 'the shop is not printed');
    }
    for (const v of [undefined, null, '', 0]) assert.equal(why(v), '', `${String(v)} is falsy for the page: no dialog`);
    assert.match(why('7000000000000000001', null), /全店托管/, 'the detail alone is enough to know it');
    assert.equal(factsOf({}, shop('7000000000000000001')).uniPromShopId, '7000000000000000001');
    assert.equal(factsOf({}, shop(0)).uniPromShopId, null);
    assert.equal(factsOf().uniPromShopId, null, 'the one real answer has no such key');
});

test('a product channel is the object the page keeps (channelInfo.channel): read as it is, sent in productChannelMap as it is; an integer is accepted too; the result shows its keys only', () => {
    const facts = factsOf({ goodsChannel: { [P1]: CHANNEL } });
    assert.deepEqual(facts.goods[0].channel, CHANNEL);
    const b = asSent(bodyOf(facts));
    assert.deepEqual(b.orderInfo.productChannelMap, { [P1]: CHANNEL });
    assert.deepEqual(roundTripDrift(facts, bodyOf(facts)), [], 'the unchanged form sends the plan\'s own channel binding back');
    const shown = projectFacts(facts);
    assert.deepEqual(shown.products[0].channel, { keys: ['channelId', 'channelType'] }, 'the shape, never the values');
    assert.doesNotMatch(JSON.stringify(shown), new RegExp(CHANNEL.channelId));
    assert.equal(factsOf({ goodsChannel: { [P1]: 3 } }).goods[0].channel, 3);
    assert.deepEqual(asSent(bodyOf(factsOf({ goodsChannel: { [P1]: 3 } }))).orderInfo.productChannelMap, { [P1]: 3 });
    assert.equal(projectFacts(factsOf({ goodsChannel: { [P1]: 3 } })).products[0].channel, 3);
    assert.equal(projectFacts(factsOf()).products[0].channel, null);
    assert.deepEqual(asSent(bodyOf(factsOf({ goodsChannel: { [P1]: {} } }))).orderInfo.productChannelMap, { [P1]: {} }, 'an empty object is truthy for the page: it still binds a channel');
});

test('the read-back holds a product\'s channel binding against the write (the body sends it through productChannelMap); the product\'s other facts are still set aside', () => {
    const before = adDetailOf(PLAN, formPlan({ goodsChannel: { [P1]: CHANNEL } })).data;
    const moved = adDetailOf(PLAN, formPlan({ goodsChannel: { [P1]: { ...CHANNEL, channelId: '4100000000000000009' } } })).data;
    assert.deepEqual(judgeDetailChange(before, moved, ['adDetailInfo.qcpxMode']).unexpected, [`goodsInfos[id=${P1}].channel.channelId`]);
    const whole = adDetailOf(PLAN, formPlan({ goodsChannel: { [P1]: 9 } })).data;
    assert.deepEqual(judgeDetailChange(adDetailOf(PLAN, formPlan({ goodsChannel: { [P1]: 3 } })).data, whole, ['adDetailInfo.qcpxMode']).unexpected, [`goodsInfos[id=${P1}].channel`]);
    assert.equal(selfChangingWhy(`goodsInfos[id=${P1}].channel`), null);
    assert.equal(selfChangingWhy(`goodsInfos[id=${P1}].channel.channelId`), null);
    assert.equal(selfChangingWhy('goodsInfos[0].channel'), null, 'the index form too');
    assert.match(selfChangingWhy(`goodsInfos[id=${P1}].channelEndTime`), /facts of the product/, 'a key that only starts with "channel" is still a product fact');
    assert.match(selfChangingWhy(`goodsInfos[id=${P1}].price`), /facts of the product/);
    assert.match(selfChangingWhy('goodsInfos[0].price'), /facts of the product/);
    // an added product's own channel is part of the intended change
    const added = adDetailOf(PLAN, formPlan({ products: [P1, P2], creatives: { [P1]: creative(P1), [P2]: creative(P2) }, goodsChannel: { [P1]: CHANNEL, [P2]: CHANNEL } })).data;
    assert.deepEqual(judgeDetailChange(before, added, [`goodsInfos[id=${P2}]`, `adDetailInfo.createMultiProductsCreative[productId=${P2}]`]).unexpected, []);
});

test('the 净成交 upgrade dialog is the 抖音号 row\'s gray flag, not adDetail\'s: a plan whose goal is 整体支付ROI (account switch pureroi_full_cut_switch) passes only when the row says gray', () => {
    const base = { deepExternalAction: 326 };
    const why = (planGray, row) => supportReasons(factsOf(base, (d) => { d.adDetailInfo.authorPureBlockHitGray = planGray; }), reads({ pureroiFullCutSwitch: true, aweme: awemeInfo(row) })).join(' | ');
    assert.match(why(true, { authorPureBlockHitGray: false }), /整体支付ROI.*upgrade dialog/, 'adDetail says gray, the page reads the 抖音号 row');
    assert.match(why(false, { authorPureBlockHitGray: undefined }), /upgrade dialog/, 'a row without the key: the page\'s `!r.authorPureBlockHitGray` is true');
    assert.equal(why(false, { authorPureBlockHitGray: true }), '', 'the row says gray: the page opens no dialog');
    assert.equal(why(true, { authorPureBlockHitGray: true }), '');
    assert.equal(supportReasons(factsOf(base), reads({ aweme: awemeInfo({ authorPureBlockHitGray: false }) })).join(), '', 'without pureroi_full_cut_switch the form opens no dialog');
    assert.equal(supportReasons(factsOf({ deepExternalAction: 576 }), reads({ pureroiFullCutSwitch: true, aweme: awemeInfo({ authorPureBlockHitGray: false }) })).join(), '', 'only the 整体支付ROI goal opens it');
});

test('the form validators the page runs on submit are replayed on the unchanged form — name, day budget, ROI goal: the page\'s words, never the plan\'s values', () => {
    const why = (over, mutate) => supportReasons(factsOf(over, mutate), reads()).join(' | ');
    // name (module 99359: OrderNameValidator → checkLength, checkEmoji): nI counts 2 for a Chinese character or full-width mark, 1 for the rest; 0 is empty, more than 100 too long
    assert.match(why({ name: '' }), /plan's name.*请输入计划名称/);
    assert.match(why({ name: '计'.repeat(51) }), /plan's name.*计划名称长度不超过50个字，请正确输入/);
    assert.equal(why({ name: `${'计'.repeat(49)}ab` }), '', '49 Chinese characters and two letters weigh exactly 100');
    assert.equal(why({ name: '计'.repeat(50) }), '');
    assert.equal(why({ name: 'a'.repeat(100) }), '');
    assert.match(why({ name: 'a'.repeat(101) }), /计划名称长度不超过50个字/);
    assert.match(why({ name: '测试计划😀' }), /plan's name.*禁止输入emoji表情/);
    // the page's emoji-regex (module 72820) also matches nine emoji-modifier bases without the emoji selector (create-body.mjs EMOJI does not); and it is older than the
    // platform's Unicode tables: an emoji of Unicode 14 or later is refused here (conservative), the page lets it pass
    for (const bare of ['\u261d', '\u26f9', '\u270c', '\u270d', '\u{1f3cb}', '\u{1f3cc}', '\u{1f574}', '\u{1f575}', '\u{1f590}']) assert.match(why({ name: `测试${bare}` }), /禁止输入emoji表情/, bare.codePointAt(0).toString(16));
    assert.match(why({ name: '测试\u{1f979}' }), /禁止输入emoji表情/, 'newer than the page\'s regex: refused (conservative)');
    assert.equal(why({ name: '测试计划®™©' }), '', 'a text symbol without the emoji selector is not an emoji for the page\'s emoji-regex');
    assert.doesNotMatch(why({ name: '' }), /测试计划/);
    // day budget (module 50652: the number text, then the range 300 ~ 999,999,999.99 for 控成本): units of 1/100000 yuan
    assert.match(why({ budget: '30012345' }), /day budget.*仅支持最多2位小数/);
    assert.equal(why({ budget: '30012000' }), '', 'two decimals are fine');
    assert.match(why({ budget: '29900000' }), /day budget.*预算不少于300元，不超过999,999,999.99元，请正确输入/);
    assert.equal(why({ budget: '30000000' }), '');
    assert.match(why({ budget: '0' }), /day budget.*预算不少于300元/, 'a zero budget has no value for the page: the range check fails');
    assert.equal(why({ budget: '99999999999000' }), '', '999,999,999.99 yuan is the highest');
    assert.match(why({ budget: '100000000000000' }), /day budget.*不超过999,999,999.99元/);
    // ROI goal (modules 28184 / 46374): a number, shown to the form as its text. The words follow the deep goal. 净成交ROI (576, the fixture's goal, the usual one): `uO` answers
    // a text with too many decimals and a value out of 0.01 ~ 10,000 alike with the range words, and the validator of the 推商品 form adds its own words above 10000
    const RANGE = '支持范围：0.01 ~ 10,000，最多两位小数';
    const roiWords = (over) => why(over).split('): ').at(-1);
    assert.equal(roiWords({ ecpRoi2Goal: 0.005 }), RANGE);
    assert.equal(roiWords({ ecpRoi2Goal: 0 }), RANGE);
    assert.equal(roiWords({ ecpRoi2Goal: 1e-7 }), RANGE);
    assert.equal(roiWords({ ecpRoi2Goal: 10000.01 }), `为保障你的投放效果，ROI目标不得高于10000；${RANGE}`);
    assert.equal(roiWords({ ecpRoi2Goal: 10001 }), `为保障你的投放效果，ROI目标不得高于10000；${RANGE}`);
    // 整体支付ROI (326): `g` checks the range first, then the number text with its own words
    assert.equal(roiWords({ ecpRoi2Goal: 0.005, deepExternalAction: 326 }), '最多2位小数', '0.005 rounds to 0.01 in the page\'s range check: in range, then the text problem');
    assert.equal(roiWords({ ecpRoi2Goal: 0.004, deepExternalAction: 326 }), RANGE, '0.004 rounds to 0: out of range first');
    assert.equal(roiWords({ ecpRoi2Goal: 1e-7, deepExternalAction: 326 }), '最多2位小数');
    assert.equal(roiWords({ ecpRoi2Goal: 0, deepExternalAction: 326 }), RANGE);
    assert.equal(roiWords({ ecpRoi2Goal: 10000.01, deepExternalAction: 326 }), RANGE, 'no extra words above 10000 for this goal');
    assert.equal(roiWords({ ecpRoi2Goal: 10000.001, deepExternalAction: 326 }), '最多2位小数', '10000.001 rounds to 10000: in range, then the text problem');
    for (const roi of [0.01, 2.5, 10000]) for (const goal of [576, 326]) assert.equal(why({ ecpRoi2Goal: roi, deepExternalAction: goal }), '', `${roi} / ${goal}`);
    // no values in any reason
    assert.doesNotMatch(why({ budget: '30012345', ecpRoi2Goal: 0.005 }), /300\.12345|0\.005|30012345/);
    assert.doesNotMatch(why({ ecpRoi2Goal: 10001 }), /10001/, 'the words name the page\'s limit, not the plan\'s value');
    // a plan without an ROI goal (放量) has none to check; its budget bound is the lower one of 放量
    assert.doesNotMatch(why({ smartBidType: 7, ecpRoi2Goal: undefined, budget: '5000000' }), /ROI goal|day budget/, '50 yuan is above the 放量 minimum of 30');
    assert.match(why({ smartBidType: 7, ecpRoi2Goal: undefined, budget: '2000000' }), /day budget.*预算不少于30元/);
    assert.doesNotMatch(why({ smartBidType: 7, ecpRoi2Goal: 0 }), /ROI goal/, 'the ROI goal field is hidden for 放量: its validators do not run');
    // the detail command judges the same from the detail alone
    assert.match(supportReasons(factsOf({ name: '' }), null).join(), /请输入计划名称/);
});

test('a long-term plan\'s start and end are not read by the page: absent, empty or beyond any date, they are no time; for a plan with dates (and for modifyTime) a time no date can show is a changed answer', () => {
    const laxFacts = (mutate) => factsOf({ scheduleType: 1 }, mutate);
    for (const [label, mutate] of [
        ['absent', (d) => { delete d.adDetailInfo.startTime; delete d.adDetailInfo.endTime; }],
        ['null', (d) => { d.adDetailInfo.startTime = null; d.adDetailInfo.endTime = null; }],
        ['empty', (d) => { d.adDetailInfo.startTime = ''; d.adDetailInfo.endTime = ''; }],
        ['beyond any date', (d) => { d.adDetailInfo.startTime = '99999999999999'; d.adDetailInfo.endTime = '99999999999999'; }],
    ]) {
        const f = laxFacts(mutate);
        assert.deepEqual([f.startTime, f.endTime], [null, null], label);
        const shown = projectFacts(f);
        assert.deepEqual([shown.plan.schedule.startTime, shown.plan.schedule.endTime], [null, null], label);
        assert.deepEqual(roundTripDrift(f, bodyOf(f)), [], label);
        assert.equal(Object.hasOwn(asSent(bodyOf(f)).orderInfo.adUpdateInfo, 'startTime'), false, label);
    }
    assert.equal(laxFacts(() => {}).startTime, String(bj('2026-10-10')), 'a long-term plan that carries a time keeps it');
    // not a long-term plan: required, and a time a Date cannot show is refused (beijingTime would throw after the write)
    assert.throws(() => factsOf({ scheduleType: 2 }, (d) => { delete d.adDetailInfo.endTime; }), (e) => e.code === 'SCHEMA_MISMATCH' && /endTime is missing/.test(e.message));
    assert.throws(() => factsOf({ scheduleType: 4 }, (d) => { d.adDetailInfo.endTime = '99999999999999'; }), (e) => e.code === 'SCHEMA_MISMATCH' && /endTime is .*no date can show/.test(e.message));
    const edge = String(Math.floor((8.64e15 - 8 * 3600e3) / 1000));
    assert.equal(factsOf({}, (d) => { d.adDetailInfo.modifyTime = edge; }).modifyTime, edge, 'the last second a Beijing-time date can still show');
    assert.throws(() => factsOf({}, (d) => { d.adDetailInfo.modifyTime = String(Number(edge) + 1); }), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('projectFacts: the read command shows the product names; a write command\'s result is asked not to (names: false)', () => {
    const facts = factsOf();
    assert.ok(projectFacts(facts).products[0].name, 'the read command keeps the name');
    assert.equal(Object.hasOwn(projectFacts(facts, { names: false }).products[0], 'name'), false);
    assert.deepEqual(Object.keys(projectFacts(facts, { names: false }).products[0]), ['id', 'tags', 'channel']);
    assert.doesNotMatch(JSON.stringify(projectFacts(facts, { names: false })), /测试商品/);
});
