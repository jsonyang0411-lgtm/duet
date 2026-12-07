import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    ALLIANCE_COST_CHOICES, ALLIANCE_COST_ITEMS, COST_ITEMS, ENTER_FROM_INSIDE, FORM_PATH, MAX_AWEME_PER_PRODUCT, MAX_PRODUCTS, NEW_FORM_PATH, aigcDecision, allianceCostDecision, buildOverallProductBody, entryTagOf, fragmentBase, groupPairs, materialsFlag,
} from '../src/commands/qianchuan/create-body-overall.mjs';
import { buildUniProductBody, hideAccount, lodashMerge } from '../src/commands/qianchuan/create-body.mjs';

// The body of the 商品乘方 create request of this account's creation form, the MULTI-抖音号 page /uni-creation/overall-product-multi (create-body-overall.mjs): what the page's form engine
// merges from the outputs of its transformers (the second reader's trace of the saved page code, overall-inv-create-verify.md F.2.4 and F.2.7, with the offsets in the builder's comments).
// The texts below are LITERAL: each one is what an independent sketch — which merges the outputs of the page's transformers in the page's order with the project's own lodashMerge, and
// imports nothing of the builder — produced for the same inputs; the first is the second reader's own sketch (ver/sketch.mjs) character for character. Every id, name and number here is
// made up (the aavid, the products and the 抖音号 are the sketch's fakes).

const AAVID = '1000000000000001';
const U1 = '7000000000000000001';
const U2 = '7000000000000000002';
const P1 = '3700000000000000001';
const P2 = '3700000000000000002';

// one product under one 抖音号, long-running, 智能优惠券 on, ROI 2.5, daily budget 300 yuan, AIGC true (the page's value after an official or self-run 抖音号 is picked), no optional key
const ONE_PAIR_AIGC_TRUE = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableAigcCreative":true,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["3700000000000000001"],"productTagList":{},"iesCoreUserId":"1"},"createMultiProductsCreative":[{"productId":"3700000000000000001","awemeUID":"7000000000000000001","isUserEdit":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000001","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","budgetMode":0,"scheduleType":1,"QCPXMode":2}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"1000000000000001\",\"enter_from_inside\":\"promotion_overall_header_create\"}"}},"orderName":"N","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["7000000000000000001"]}}`;
const ONE_PAIR_THIS_ACCOUNT = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableAigcCreative":false,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["3700000000000000001"],"productTagList":{"3700000000000000001":[101,102]},"iesCoreUserId":"1","autoAwemeMaterial":false,"blockAwemeUidList":[]},"createMultiProductsCreative":[{"productId":"3700000000000000001","awemeUID":"7000000000000000001","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000001","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","budgetMode":0,"scheduleType":2,"startTime":"1792000000","endTime":"1792172799","QCPXMode":1}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"1000000000000001\",\"enter_from_inside\":\"promotion_overall_header_create\"}"}},"orderName":"DY测试乘方","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["7000000000000000001"]}}`;
const TWO_PAIRS = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableAigcCreative":true,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["3700000000000000001","3700000000000000002"],"productTagList":{"3700000000000000001":[101]},"iesCoreUserId":"1","autoAwemeMaterial":false,"blockAwemeUidList":[]},"createMultiProductsCreative":[{"productId":"3700000000000000001","awemeUID":"7000000000000000001","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000001","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"3700000000000000002","awemeUID":"7000000000000000002","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000002","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":3.25,"budget":"40050000","budgetMode":0,"scheduleType":1,"QCPXMode":2}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"1000000000000001\",\"enter_from_inside\":\"promotion_overall_header_create\"}"}},"orderName":"N2","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["7000000000000000001","7000000000000000002"]}}`;
const THREE_PAIRS_SHARED = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableAigcCreative":true,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["3700000000000000001","3700000000000000002"],"productTagList":{},"iesCoreUserId":"1"},"createMultiProductsCreative":[{"productId":"3700000000000000001","awemeUID":"7000000000000000001","isUserEdit":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000001","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"3700000000000000001","awemeUID":"7000000000000000002","isUserEdit":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000002","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"3700000000000000002","awemeUID":"7000000000000000001","isUserEdit":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000001","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","budgetMode":0,"scheduleType":1,"QCPXMode":2}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"1000000000000001\",\"enter_from_inside\":\"promotion_overall_header_create\"}"}},"orderName":"N3","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["7000000000000000001","7000000000000000002"]}}`;
const CHANNEL_NO_AIGC = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["3700000000000000001"],"productTagList":{},"iesCoreUserId":"1"},"createMultiProductsCreative":[{"productId":"3700000000000000001","awemeUID":"7000000000000000001","channelInfo":{"channelType":1,"channelId":5},"isUserEdit":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000001","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","budgetMode":0,"scheduleType":1,"QCPXMode":2}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"1000000000000001\",\"enter_from_inside\":\"promotion_overall_header_create\"}"}},"orderName":"N","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["7000000000000000001"]}}`;
const SHIPPING_INSTALLMENT = String.raw`{"marGoal":1,"campaignScene":0,"campaignType":1,"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"adlabScene":1,"noAwemeUID":false,"isMultiAwemeUID":true,"enableAigcCreative":false,"enableStarCreative":false},"deliveryCmds":[{"createCreativeInfo":{"creativeType":2,"creativeSetting":{"enableComment":true,"hideInAweme":true,"iesCoreUserId":"1"}},"promotionObjectCmd":{"productIDs":["3700000000000000001"],"productTagList":{},"iesCoreUserId":"1"},"createMultiProductsCreative":[{"productId":"3700000000000000001","awemeUID":"7000000000000000001","isUserEdit":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"7000000000000000001","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"deliveryStrategyCmd":{"deepExternalAction":576,"smartBidType":0,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","budgetMode":0,"scheduleType":1,"QCPXMode":2,"smartShippingInsuranceMode":2,"smartInstallmentMode":1}}],"orderChannel":1,"orderSourceTag":{"Platform":1,"Category":0,"Content":"/uni-creation/overall-product-multi","Name":"","CreateTemplate":0,"Extension":{"SelfCreateAdTrace":"{\"aavid\":\"1000000000000001\",\"enter_from_inside\":\"promotion_overall_header_create\"}"}},"orderName":"N","UTMParams":{"Campaign":"","Medium":"","Source":"","Term":"","Content":"","Id":""},"extra":{"boundUserID":["7000000000000000001"]}}`;

/** The inputs the sketch's cases were made from; `over` changes some. */
const input = (over = {}) => ({
    aavid: AAVID, pairs: [{ productId: P1, awemeUid: U1 }], products: [{ id: P1, tags: undefined }], budgetUnits: '30000000', roi: 2.5, schedule: { scheduleType: 1 }, qcpx: 2, name: 'N',
    aigc: true, autoAweme: false, deleteProductMaterials: false, shippingInsuranceMode: null, installmentMode: null, entryTag: ENTER_FROM_INSIDE, ...over,
});
const textOf = (over) => JSON.stringify(buildOverallProductBody(input(over)).body);
/** The key names of a JSON text's object at `path`, in order. */
const keysAt = (text, ...path) => Object.keys(path.reduce((o, k) => o[k], JSON.parse(text)));

test('ONE PAIR: the body is the text the page\'s transformers merge (the second reader\'s sketch, character for character), key order and types included', () => {
    assert.equal(textOf(), ONE_PAIR_AIGC_TRUE);
    const body = JSON.parse(textOf());
    // text where the page has text (ids, the budget in 1/100000 yuan), a number where it has a number (the ROI goal, the codes)
    assert.equal(body.deliveryCmds[0].deliveryStrategyCmd.budget, '30000000');
    assert.equal(body.deliveryCmds[0].deliveryStrategyCmd.ecpRoi2Goal, 2.5);
    assert.equal(typeof body.deliveryCmds[0].promotionObjectCmd.productIDs[0], 'string');
    assert.equal(typeof body.extra.boundUserID[0], 'string');
});

test('ON THIS ACCOUNT\'S FLAGS (the shape of the planned acceptance run): AIGC false, the auto-pull field explicit, deleteProductMaterials, the tags, a dated schedule, 智能优惠券 off', () => {
    const text = textOf({
        products: [{ id: P1, tags: [101, 102] }], schedule: { scheduleType: 2, startDate: 1792000000, endDate: 1792172799 }, qcpx: 1, name: 'DY测试乘方', aigc: false, autoAweme: true, deleteProductMaterials: true,
    });
    assert.equal(text, ONE_PAIR_THIS_ACCOUNT);
});

test('TWO PAIRS: one entry per (product, 抖音号), in the order of the products; boundUserID is the union of the 抖音号', () => {
    const text = textOf({
        pairs: [{ productId: P1, awemeUid: U1 }, { productId: P2, awemeUid: U2 }], products: [{ id: P1, tags: [101] }, { id: P2, tags: undefined }], budgetUnits: '40050000', roi: 3.25,
        name: 'N2', autoAweme: true, deleteProductMaterials: true,
    });
    assert.equal(text, TWO_PAIRS);
});

test('SHARED PRODUCTS AND 抖音号: the entries are grouped by product (the order the products came in, the 抖音号 of a product in the order they came in); a 抖音号 on two products is bound once', () => {
    const text = textOf({
        pairs: [{ productId: P1, awemeUid: U1 }, { productId: P2, awemeUid: U1 }, { productId: P1, awemeUid: U2 }], products: [{ id: P1 }, { id: P2 }], name: 'N3',
    });
    assert.equal(text, THREE_PAIRS_SHARED);
    const body = JSON.parse(text);
    assert.deepEqual(body.deliveryCmds[0].createMultiProductsCreative.map((e) => `${e.productId.slice(-1)}/${e.awemeUID.slice(-1)}`), ['1/1', '1/2', '2/1']);
    assert.deepEqual(body.extra.boundUserID, [U1, U2]);
    assert.deepEqual(body.deliveryCmds[0].promotionObjectCmd.productIDs, [P1, P2]);
});

test('channelInfo is in the entry only when the 抖音号 row carries one (as the row has it, after awemeUID), and the AIGC key is left out when the account has no AIGC switch (aigc null)', () => {
    const text = textOf({ pairs: [{ productId: P1, awemeUid: U1, channelInfo: { channelType: 1, channelId: 5 } }], aigc: null });
    assert.equal(text, CHANNEL_NO_AIGC);
    const entry = JSON.parse(text).deliveryCmds[0].createMultiProductsCreative[0];
    assert.deepEqual(Object.keys(entry), ['productId', 'awemeUID', 'channelInfo', 'isUserEdit', 'createCreativeInfo']);
    assert.equal(Object.hasOwn(JSON.parse(text).autoManageCmd, 'enableAigcCreative'), false);
    // no channel on the row: no key (not null, not {})
    assert.equal(Object.hasOwn(JSON.parse(textOf()).deliveryCmds[0].createMultiProductsCreative[0], 'channelInfo'), false);
    assert.equal(Object.hasOwn(JSON.parse(textOf({ pairs: [{ productId: P1, awemeUid: U1, channelInfo: undefined }] })).deliveryCmds[0].createMultiProductsCreative[0], 'channelInfo'), false, 'an undefined channel is dropped by JSON.stringify');
    // a row whose productInfo.channel is an explicit null: the page's entry builder takes `row?.productInfo?.channel` as it is (CRE index~98.ff8538f0.js @27290, handed to the entry builder `W` @26066), so the entry says "channelInfo":null
    // and JSON.stringify keeps a null — the request carries the key, after awemeUID and before isUserEdit, with the value null
    const nullText = textOf({ pairs: [{ productId: P1, awemeUid: U1, channelInfo: null }], aigc: null });
    assert.equal(nullText, CHANNEL_NO_AIGC.replace('"channelInfo":{"channelType":1,"channelId":5}', '"channelInfo":null'), 'the text the page sends for a null channel');
    assert.deepEqual(Object.keys(JSON.parse(nullText).deliveryCmds[0].createMultiProductsCreative[0]), ['productId', 'awemeUID', 'channelInfo', 'isUserEdit', 'createCreativeInfo']);
    assert.equal(JSON.parse(nullText).deliveryCmds[0].createMultiProductsCreative[0].channelInfo, null);
});

test('smartShippingInsuranceMode and smartInstallmentMode are the last keys of deliveryStrategyCmd, in that order, and only when the run gives them', () => {
    assert.equal(textOf({ aigc: false, shippingInsuranceMode: 2, installmentMode: 1 }), SHIPPING_INSTALLMENT);
    const only = (over) => keysAt(textOf(over), 'deliveryCmds', 0, 'deliveryStrategyCmd');
    const plain = ['deepExternalAction', 'smartBidType', 'overallROICostItems', 'ecpRoi2Goal', 'budget', 'budgetMode', 'scheduleType', 'QCPXMode'];
    assert.deepEqual(only({}), plain);
    assert.deepEqual(only({ shippingInsuranceMode: 1 }), [...plain, 'smartShippingInsuranceMode']);
    assert.deepEqual(only({ installmentMode: 2 }), [...plain, 'smartInstallmentMode']);
    assert.deepEqual(only({ shippingInsuranceMode: 2, installmentMode: 2 }), [...plain, 'smartShippingInsuranceMode', 'smartInstallmentMode']);
    // a mode of 0 (Undefined) is a value the page would send for the shipping insurance; the builder does not decide: it sends what it is given
    assert.equal(JSON.parse(textOf({ shippingInsuranceMode: 0 })).deliveryCmds[0].deliveryStrategyCmd.smartShippingInsuranceMode, 0);
});

test('EVERY CONDITIONAL KEY is present exactly when its input says so, and sits where the page puts it', () => {
    const base = JSON.parse(textOf());
    const has = (text, ...path) => { try { return path.reduce((o, k) => o[k], JSON.parse(text)) !== undefined; } catch { return false; } };
    // auto-pull: autoAwemeMaterial then blockAwemeUidList, after iesCoreUserId in promotionObjectCmd
    const pull = textOf({ autoAweme: true });
    assert.deepEqual(keysAt(pull, 'deliveryCmds', 0, 'promotionObjectCmd'), ['productIDs', 'productTagList', 'iesCoreUserId', 'autoAwemeMaterial', 'blockAwemeUidList']);
    assert.deepEqual(JSON.parse(pull).deliveryCmds[0].promotionObjectCmd.autoAwemeMaterial, false);
    assert.deepEqual(JSON.parse(pull).deliveryCmds[0].promotionObjectCmd.blockAwemeUidList, []);
    assert.deepEqual(keysAt(textOf(), 'deliveryCmds', 0, 'promotionObjectCmd'), ['productIDs', 'productTagList', 'iesCoreUserId']);
    // the material flag: deleteProductMaterials false, between isUserEdit and createCreativeInfo of every entry
    const del = textOf({ deleteProductMaterials: true, pairs: [{ productId: P1, awemeUid: U1 }, { productId: P1, awemeUid: U2 }] });
    for (const entry of JSON.parse(del).deliveryCmds[0].createMultiProductsCreative) {
        assert.deepEqual(Object.keys(entry), ['productId', 'awemeUID', 'isUserEdit', 'deleteProductMaterials', 'createCreativeInfo']);
        assert.equal(entry.deleteProductMaterials, false);
    }
    assert.equal(has(textOf(), 'deliveryCmds', 0, 'createMultiProductsCreative', 0, 'deleteProductMaterials'), false);
    // AIGC: true, false or not there; between isMultiAwemeUID and enableStarCreative
    assert.deepEqual(keysAt(textOf({ aigc: true }), 'autoManageCmd'), ['adlabMode', 'enableAutoManage', 'adlabScene', 'noAwemeUID', 'isMultiAwemeUID', 'enableAigcCreative', 'enableStarCreative']);
    assert.deepEqual(keysAt(textOf({ aigc: null }), 'autoManageCmd'), ['adlabMode', 'enableAutoManage', 'adlabScene', 'noAwemeUID', 'isMultiAwemeUID', 'enableStarCreative']);
    assert.equal(JSON.parse(textOf({ aigc: false })).autoManageCmd.enableAigcCreative, false);
    // the rest of the body does not move when one of them does
    const strip = (body) => { const copy = structuredClone(body); delete copy.autoManageCmd.enableAigcCreative; delete copy.deliveryCmds[0].promotionObjectCmd.autoAwemeMaterial; delete copy.deliveryCmds[0].promotionObjectCmd.blockAwemeUidList; return copy; };
    assert.deepEqual(strip(JSON.parse(pull)), strip(base));
    assert.deepEqual(strip(JSON.parse(textOf({ aigc: null }))), strip(base));
});

test('the body has the form\'s keys and none of the 全域 form\'s: no aavid key, no autoManageStrategyCmd, enableFollowMaterial, enableAutoPause, deliveryExtra, productChannels, smart-select keys or status key', () => {
    const body = JSON.parse(textOf({ autoAweme: true, deleteProductMaterials: true, shippingInsuranceMode: 2, installmentMode: 2 }));
    assert.deepEqual(Object.keys(body), ['marGoal', 'campaignScene', 'campaignType', 'autoManageCmd', 'deliveryCmds', 'orderChannel', 'orderSourceTag', 'orderName', 'UTMParams', 'extra']);
    assert.deepEqual(Object.keys(body.deliveryCmds[0]), ['createCreativeInfo', 'promotionObjectCmd', 'createMultiProductsCreative', 'deliveryStrategyCmd']);
    assert.equal(body.deliveryCmds.length, 1);
    const text = JSON.stringify(body);
    for (const absent of ['"aavid":', 'autoManageStrategyCmd', 'enableFollowMaterial', 'enableAutoPause', 'deliveryExtra', 'productChannels', 'enableSmartSelectMaterial', 'enableSelfSelectMaterial', 'optStatus', 'adOptType', 'status']) {
        assert.ok(!text.includes(absent), `no ${absent}`);
    }
    // the same inputs through the 全域 builder do carry them (the two forms are not the same body)
    const uni = JSON.stringify(buildUniProductBody({ aavid: AAVID, aweme: { userId: U1, nickName: 'x' }, products: [{ id: P1 }], bid: 'custom', budgetUnits: '30000000', roi: 2.5, schedule: { scheduleType: 1 }, qcpx: 2, aigc: true, name: 'N' }).body);
    assert.ok(uni.includes('autoManageStrategyCmd') && uni.includes('"aavid":') && uni.includes('productChannels'));
});

test('THE ENTRY: the trace is the URL the page\'s 新建 button opens — the Vue 乘方 table\'s tags the visit (enter_from_inside), the React table\'s (the one an account with pmc_overall_list_v2 works in) opens it with aavid alone', () => {
    // the Vue table: the sketch's text, tag included
    assert.equal(textOf({ entryTag: ENTER_FROM_INSIDE }), ONE_PAIR_AIGC_TRUE);
    // the React table: the same body, the trace {"aavid":…} and nothing else changed
    const react = textOf({ entryTag: null });
    assert.equal(react, ONE_PAIR_AIGC_TRUE.replace(String.raw`,\"enter_from_inside\":\"promotion_overall_header_create\"`, ''));
    const trace = JSON.parse(JSON.parse(react).orderSourceTag.Extension.SelfCreateAdTrace);
    assert.deepEqual(trace, { aavid: AAVID });
    assert.equal(JSON.parse(react).orderSourceTag.Extension.SelfCreateAdTrace, `{"aavid":"${AAVID}"}`);
    // the entry is a decision of the caller: no default
    for (const bad of [undefined, '', 5, {}]) assert.throws(() => buildOverallProductBody(input({ entryTag: bad })), /buildOverallProductBody: entryTag must be null or text/);
    // the fragment holds the same rule on its own (it is exported: a caller that builds a fragment by hand gets no default either)
    for (const bad of [undefined, '', 5, {}]) assert.throws(() => fragmentBase({ aavid: AAVID, entryTag: bad }), /fragmentBase: entryTag must be null or text/);
    assert.equal(fragmentBase({ aavid: AAVID, entryTag: null }).data.orderSourceTag.Extension.SelfCreateAdTrace, `{"aavid":"${AAVID}"}`);
    assert.equal(entryTagOf('vue'), ENTER_FROM_INSIDE);
    assert.equal(entryTagOf('react'), null);
    assert.throws(() => entryTagOf('other'), TypeError);
});

test('the form\'s constants: the page it copies, the entry tag, the cost items, the page\'s limits', () => {
    assert.equal(FORM_PATH, '/uni-creation/overall-product-multi');
    assert.equal(ENTER_FROM_INSIDE, 'promotion_overall_header_create');
    assert.deepEqual([...COST_ITEMS], [3, 4]);
    assert.ok(Object.isFrozen(COST_ITEMS));
    assert.equal(MAX_PRODUCTS, 30);
    assert.equal(MAX_AWEME_PER_PRODUCT, 30);
    const body = JSON.parse(textOf());
    assert.equal(body.orderSourceTag.Content, FORM_PATH);
    assert.deepEqual(JSON.parse(body.orderSourceTag.Extension.SelfCreateAdTrace), { aavid: AAVID, enter_from_inside: ENTER_FROM_INSIDE });
    assert.deepEqual(Object.keys(JSON.parse(body.orderSourceTag.Extension.SelfCreateAdTrace)), ['aavid', 'enter_from_inside'], 'the URL the 新建 button opens, as the page\'s query reader keeps its keys');
    assert.deepEqual(Object.keys(body.orderSourceTag), ['Platform', 'Category', 'Content', 'Name', 'CreateTemplate', 'Extension']);
    // the cost items come sorted and as given when the caller names others
    assert.deepEqual(JSON.parse(textOf({ costItems: [4, 3] })).deliveryCmds[0].deliveryStrategyCmd.overallROICostItems, [3, 4]);
});

test('the account is hidden in a shown copy of the body the way the 全域 body\'s is: the aavid inside the trace text becomes <aavid>, nothing else changes', () => {
    const shown = hideAccount(buildOverallProductBody(input()).body, AAVID);
    assert.equal(JSON.parse(shown.orderSourceTag.Extension.SelfCreateAdTrace).aavid, '<aavid>');
    assert.ok(!JSON.stringify(shown).includes(AAVID));
    assert.equal(shown.deliveryCmds[0].promotionObjectCmd.productIDs[0], P1);
    assert.equal(shown.extra.boundUserID[0], U1, 'the 抖音号 is the operator\'s own id, shown');
});

test('the fragments are the page\'s transformers in the page\'s order, each named and with the module that defines it; merging them is the whole body', () => {
    const { body, fragments } = buildOverallProductBody(input({ autoAweme: true }));
    assert.deepEqual(fragments.map((f) => [f.transformer, f.module]), [
        ['multi-overall-product-create-order', 16482], ['OrderNameAutoGenTransformerForNormal', 39754], ['GetUTMTransformer', 92067], ['CreateOrderMultiForOverallProduct (product)', 82355],
        ['CreateOrderMultiForOverallProduct (MultiAwemeMaterialInfo)', 14866], ['MultiAwemeInfoCreateOrder', 74033], ['AwemeAutoPullTransformer', 18937],
        ['EnableAigcCreativeCreateOrderForOverallProduct', 93653], ['MultiAwemeEnableStarCreativeCreateOrderForOverallProduct', 79772], ['CreateOrderForUniPromLive (deepExternalAction)', 727],
        ['SmartBidTypeCreateOrderForOverallProduct', 71826], ['CreateOrderForOverallProduct (overallROICostItems)', 60370], ['CreateOrder (roi2 goal)', 1834], ['CreateOrder (budget)', 36520],
        ['CreateOrder (schedule)', 1071], ['QcpxCreateOrder', 86302], ['OrderNameCreateOrder', 99359],
    ]);
    // the two fields only some accounts have are fragments too, after the QCPX switch and before the name
    const more = buildOverallProductBody(input({ shippingInsuranceMode: 2, installmentMode: 2 })).fragments.map((f) => [f.transformer, f.module]);
    assert.deepEqual(more.slice(-3), [['SmartShippingInsuranceCreateOrder', 64187], ['SmartInstallmentCreateOrder', 89388], ['OrderNameCreateOrder', 99359]]);
    assert.ok(!more.some(([name]) => name === 'AwemeAutoPullTransformer'), 'the auto-pull transformer runs only on an account that has the field');
    for (const f of fragments) assert.ok(Number.isInteger(f.module) && f.module > 0, `${f.transformer} cites its module`);
    const merged = {};
    for (const f of fragments) lodashMerge(merged, f.data);
    assert.equal(JSON.stringify(merged), JSON.stringify(body));
});

test('materialsFlag is the page\'s tH over the whitelist: uni_material_unlimited, or the pair relaxation unless both unlimit flags are on — and absent flags are false', () => {
    const cases = [
        // [uni_material_unlimited, overall_product_multi_material_pair_relaxation, overall_product_multi_unlimit_material] -> tH
        [false, false, false, false], [true, false, false, true], [false, true, false, true], [true, true, false, true],
        [false, false, true, false], [true, false, true, true], [false, true, true, true], [true, true, true, true],
    ];
    for (const [unlimited, relaxation, unlimit, want] of cases) {
        const flags = { uni_material_unlimited: unlimited, overall_product_multi_material_pair_relaxation: relaxation, overall_product_multi_unlimit_material: unlimit };
        assert.equal(materialsFlag(flags), want, JSON.stringify(flags));
    }
    // CRE index~100.62f0d5e2.js @28977-30489: o = unlimit && unlimited; l = relaxation && !o; tH = unlimited || l  — so (relaxation, unlimit) without uni_material_unlimited is TRUE
    assert.equal(materialsFlag({ uni_material_unlimited: false, overall_product_multi_material_pair_relaxation: true, overall_product_multi_unlimit_material: true }), true, 'this account\'s flags');
    assert.equal(materialsFlag({}), false);
});

test('aigcDecision: what the page can send for the AIGC key, by the account\'s switch (the A/B parameter) and the chosen 抖音号, and what each --aigc value does', () => {
    const d = (requested, feature, officialOrSelf) => aigcDecision({ requested, feature, officialOrSelf });
    // the account has the switch (the A/B parameter on version 1) and an official or self-run 抖音号 is chosen: the page sets true, the operator may switch it off
    assert.deepEqual([d('auto', true, true).value, d('on', true, true).value, d('off', true, true).value, d('omit', true, true).value], [true, true, false, null]);
    // the switch, but no official or self-run 抖音号: the page sets false and locks the switch ("未选择官方或自运营抖音号，AIGC能力无法开启")
    assert.deepEqual([d('auto', true, false).value, d('off', true, false).value, d('omit', true, false).value], [false, false, null]);
    assert.match(d('on', true, false).blocked, /未选择官方或自运营抖音号，AIGC能力无法开启/);
    assert.equal(d('on', true, false).value, null);
    // no switch on the page (the A/B parameter is not version 1): the page sends no key at all
    assert.deepEqual([d('auto', false, true).value, d('off', false, true).value, d('omit', false, true).value], [null, null, null]);
    assert.match(d('on', false, true).blocked, /no AIGC switch/);
    assert.match(d('off', false, true).caveat, /could not be sent/);
    assert.equal(d('auto', false, true).caveat, null);
    // omit while the page would send the key says that this is a body the page does not build
    assert.match(d('omit', true, true).caveat, /the page always sends the key on this account/);
    assert.equal(d('omit', false, true).caveat, null);
    // the rest of the matrix has no block or caveat
    for (const [requested, feature, official] of [['auto', true, true], ['on', true, true], ['off', true, true], ['auto', true, false], ['off', true, false]]) {
        assert.equal(d(requested, feature, official).blocked, null);
        assert.equal(d(requested, feature, official).caveat, null);
    }
    assert.throws(() => d('maybe', true, true), TypeError);
});

test('groupPairs: products in the order they first appear, the 抖音号 of a product in the order they appear, channel info kept with its pair', () => {
    const groups = groupPairs([
        { productId: P2, awemeUid: U1 }, { productId: P1, awemeUid: U2, channelInfo: { channelType: 1 } }, { productId: P2, awemeUid: U2 }, { productId: P1, awemeUid: U1 },
    ]);
    assert.deepEqual(groups.map((g) => [g.productId, g.awemes.map((a) => a.uid)]), [[P2, [U1, U2]], [P1, [U2, U1]]]);
    assert.deepEqual(groups[1].awemes[0].channelInfo, { channelType: 1 });
    assert.equal(groups[0].awemes[0].channelInfo, undefined);
    // a row whose productInfo.channel is an explicit null keeps it (the page sends the null); a row with no such key has none
    assert.equal(groupPairs([{ productId: P1, awemeUid: U1, channelInfo: null }])[0].awemes[0].channelInfo, null);
    assert.equal(groupPairs([{ productId: P1, awemeUid: U1 }])[0].awemes[0].channelInfo, undefined);
    assert.deepEqual(groupPairs([]), []);
});

test('the builder refuses what is not a body: no pair, the same pair twice, a pair of the wrong type, more than the page\'s 30 products or 30 抖音号, a value of the wrong type — and builds nothing', () => {
    const bad = (over, pattern) => assert.throws(() => buildOverallProductBody(input(over)), pattern);
    bad({ pairs: [] }, /at least one \(product, 抖音号\) pair/);
    bad({ pairs: [{ productId: P1, awemeUid: U1 }, { productId: P1, awemeUid: U1 }] }, /the same pair twice/);
    bad({ pairs: [{ productId: 7, awemeUid: U1 }] }, /ids are text/);
    bad({ pairs: [{ productId: P1, awemeUid: '' }] }, /ids are text/);
    bad({ pairs: Array.from({ length: 31 }, (_, i) => ({ productId: `37000000000000001${String(i).padStart(2, '0')}`, awemeUid: U1 })) }, /at most 30 products/);
    bad({ pairs: Array.from({ length: 31 }, (_, i) => ({ productId: P1, awemeUid: `70000000000000001${String(i).padStart(2, '0')}` })) }, /at most 30 抖音号/);
    bad({ aigc: 'yes' }, /aigc must be true, false or null/);
    bad({ autoAweme: 'yes' }, /autoAweme must be true or false/);
    bad({ deleteProductMaterials: 1 }, /deleteProductMaterials must be true or false/);
    bad({ budgetUnits: 30000000 }, /budgetUnits is the amount in 1\/100000 yuan as text/);
    for (const units of ['0', '', '0300', '-5', '3.5', '3e7', ' 300']) bad({ budgetUnits: units }, /budgetUnits is the amount in 1\/100000 yuan as text/);
    bad({ qcpx: 3 }, /qcpx must be 1 or 2/);
    bad({ roi: null }, /the ROI goal/);
    bad({ shippingInsuranceMode: '2' }, /shippingInsuranceMode must be a whole number or null/);
    bad({ installmentMode: 1.5 }, /installmentMode must be a whole number or null/);
    bad({ aavid: '' }, /aavid is required/);
    bad({ name: '   ' }, /name is required/);
    bad({ products: [] }, /products has no row for product 3700000000000000001/);
    bad({ products: 'x' }, /products is a list of \{ id, tags \} rows/);
    bad({ products: undefined }, /products is a list of \{ id, tags \} rows/);
    bad({ costItems: [] }, /costItems is a list of whole numbers/);
    bad({ costItems: [3, 1.5] }, /costItems is a list of whole numbers/);
    bad({ costItems: 'x' }, /costItems is a list of whole numbers/);
});

test('the builder does not change what it is given, and the same inputs give the same text', () => {
    const given = input({ pairs: [{ productId: P1, awemeUid: U1, channelInfo: { channelType: 1 } }, { productId: P2, awemeUid: U2 }], products: [{ id: P1, tags: [1] }, { id: P2 }], costItems: [4, 3] });
    const before = structuredClone(given);
    const once = JSON.stringify(buildOverallProductBody(given).body);
    assert.deepEqual(given, before);
    assert.equal(JSON.stringify(buildOverallProductBody(given).body), once);
    // a channel object on the pair is copied into the body, not shared with it
    const { body } = buildOverallProductBody(given);
    body.deliveryCmds[0].createMultiProductsCreative[0].channelInfo.channelType = 99;
    assert.equal(given.pairs[0].channelInfo.channelType, 1);
});

test('the header of the body builder grades its evidence as it stands: B, page code with no native capture, and the platform accepted this tool\'s body twice (2026-10-10, docs/VALIDATION.md sections 49 and 51) — not that none was ever sent', () => {
    const head = fs.readFileSync(new URL('../src/commands/qianchuan/create-body-overall.mjs', import.meta.url), 'utf8').split('\n').slice(0, 40).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(head, /GRADE OF THE EVIDENCE: B — page code; no native request of the page was captured\. This tool sent a 乘方 create TWICE \(2026-10-10, docs\/VALIDATION\.md sections 49 and 51: one pair, 控成本, a start ten days ahead, --aigc off, both times\) and the platform accepted the body both times; what it accepts beyond those runs is not known from this file\./);
    assert.doesNotMatch(head, /none has been sent by this tool|never seen on the wire: no 乘方 create request has been captured|create ONCE|beyond that run is not known/);
});

// ---- 新版创建页 /create-ad/overall-product ----------------------------------------------------------------------------------------------------------------------------

test('/create-ad/overall-product: buildOverallProductBody follows async__747 layout merge order, populates creativeSource, supports overallROICostItems [2,3,4], and never includes goods-direct-pay fields', () => {
    assert.equal(NEW_FORM_PATH, '/create-ad/overall-product');
    assert.deepEqual([...ALLIANCE_COST_ITEMS], [2, 3, 4]);
    assert.deepEqual([...ALLIANCE_COST_CHOICES], ['auto', 'on', 'off']);
    const { body, fragments } = buildOverallProductBody(input({
        formPath: NEW_FORM_PATH, entryTag: null, products: [{ id: P1, tags: [101, 102] }], qcpx: 2, aigc: false, autoAweme: true, deleteProductMaterials: true,
        costItems: [2, 3, 4], creativeSources: { [`${P1}:${U1}`]: '虚构合作达人甲' },
    }));
    const wire = JSON.parse(JSON.stringify(body));
    // 精确校验顶层、orderSourceTag、UTMParams、deliveryCmds[0]、deliveryStrategyCmd 的键序（按 JSON 序列化后的线上报文）
    assert.deepEqual(Object.keys(wire), ['marGoal', 'campaignScene', 'campaignType', 'autoManageCmd', 'deliveryCmds', 'orderChannel', 'orderSourceTag', 'UTMParams', 'extra', 'orderName']);
    assert.deepEqual(Object.keys(wire.orderSourceTag), ['Platform', 'Category', 'Name', 'Content', 'Extension', 'CreateTemplate']);
    assert.equal(wire.orderSourceTag.Content, NEW_FORM_PATH);
    assert.equal(wire.orderSourceTag.Extension.SelfCreateAdTrace, `{"aavid":"${AAVID}"}`);
    assert.deepEqual(Object.keys(wire.UTMParams), ['Source', 'Medium', 'Campaign', 'Term', 'Content', 'Id']);
    assert.deepEqual(Object.keys(wire.deliveryCmds[0]), ['createCreativeInfo', 'deliveryStrategyCmd', 'promotionObjectCmd', 'createMultiProductsCreative']);
    assert.deepEqual(Object.keys(wire.deliveryCmds[0].deliveryStrategyCmd), ['smartBidType', 'overallROICostItems', 'ecpRoi2Goal', 'deepExternalAction', 'budget', 'budgetMode', 'scheduleType', 'QCPXMode']);
    assert.deepEqual(wire.deliveryCmds[0].deliveryStrategyCmd.overallROICostItems, [2, 3, 4]);
    assert.equal(wire.deliveryCmds[0].createMultiProductsCreative[0].createCreativeInfo.creativeSetting.creativeSource, '虚构合作达人甲');
    assert.equal(wire.deliveryCmds[0].promotionObjectCmd.autoAwemeMaterial, false);
    assert.deepEqual(wire.deliveryCmds[0].promotionObjectCmd.blockAwemeUidList, []);
    assert.equal(wire.autoManageCmd.enableAigcCreative, false);
    assert.equal(wire.autoManageCmd.enableStarCreative, false);
    assert.equal(wire.orderName, 'N');
    // 绝不出现货款直投 / 货款 QCPX 字段
    const text = JSON.stringify(body);
    for (const forbidden of ['goodsPaymentQcpxMode', 'goodsPaymentQcpxRatio', 'goodsDirectPay', 'directPay', '"aavid":']) {
        assert.ok(!text.includes(forbidden), `must not include ${forbidden}`);
    }
    // fragment 列表按 async__747 顺序合并结果与 body 一致
    assert.deepEqual(fragments.map((f) => [f.transformer, f.module]), [
        ['PCOverallProductDefaultCreateOrderTransformer', 92358],
        ['PCUTMCreateOrderTransformer', 69686],
        ['PCMultiAwemeEnableStarCreativeCreateOrderForOverallProductTransformer', 6318],
        ['PCAwemeAutoPullCreateOrderForOverallProductTransformer', 9550],
        ['PCProductInfoCreateOrderForOverallProductTransformer', 84768],
        ['PCMultiAwemeMaterialInfoCreateOrderForOverallProductTransformer', 47428],
        ['PCMultiAwemeInfoCreateOrderForOverallProductTransformer', 98031],
        ['EnableAigcCreativeCreateOrderForOverallProduct', 25445],
        ['PCOverallRoiCostItemsCreateOrderForOverallProductTransformer', 2481],
        ['PCRoiGoalCreateOrderForOverallProductTransformer', 54037],
        ['PCDeepExternalActionCreateOrderTransformer', 12093],
        ['CreateOrder (budget)', 23837],
        ['PCScheduleDateCreateOrderForOverallProductTransformer', 24877],
        ['PCQcpxCreateOrderTransformer', 50840],
        ['PCOrderNameCreateOrderTransformer', 92358],
    ]);
    const merged = {};
    for (const f of fragments) lodashMerge(merged, f.data);
    assert.equal(JSON.stringify(merged), text);
    // 非法 formPath 报错
    assert.throws(() => buildOverallProductBody(input({ formPath: '/unknown' })), /formPath must be/);
});

test('allianceCostDecision: resolves overallROICostItems [2, 3, 4] vs [3, 4] across legacy and /create-ad/overall-product forms', () => {
    // 老页：auto/off -> [3, 4]，on -> 阻断
    assert.deepEqual(allianceCostDecision({ requested: 'auto', formPath: FORM_PATH, inStarOrAllianceWhiteList: true, allianceDefaultEnabled: true, anyAllianceTalent: true }).costItems, [3, 4]);
    assert.equal(allianceCostDecision({ requested: 'off', formPath: FORM_PATH }).blocked, null);
    assert.match(allianceCostDecision({ requested: 'on', formPath: FORM_PATH, inStarOrAllianceWhiteList: true }).blocked, /only supported on \/create-ad\/overall-product/);
    // 新页 auto：三条件全满足 -> [2, 3, 4]，任一不满足 -> [3, 4]
    const autoOn = allianceCostDecision({ requested: 'auto', formPath: NEW_FORM_PATH, inStarOrAllianceWhiteList: true, allianceDefaultEnabled: true, anyAllianceTalent: true });
    assert.deepEqual([autoOn.enabled, autoOn.costItems, autoOn.blocked], [true, [2, 3, 4], null]);
    for (const missing of [{ inStarOrAllianceWhiteList: false }, { allianceDefaultEnabled: false }, { anyAllianceTalent: false }]) {
        const res = allianceCostDecision({ requested: 'auto', formPath: NEW_FORM_PATH, inStarOrAllianceWhiteList: true, allianceDefaultEnabled: true, anyAllianceTalent: true, ...missing });
        assert.deepEqual([res.enabled, res.costItems, res.blocked], [false, [3, 4], null], JSON.stringify(missing));
    }
    // 新页 off：始终 [3, 4]
    const off = allianceCostDecision({ requested: 'off', formPath: NEW_FORM_PATH, inStarOrAllianceWhiteList: true, allianceDefaultEnabled: true, anyAllianceTalent: true });
    assert.deepEqual([off.enabled, off.costItems, off.blocked], [false, [3, 4], null]);
    // 新页 on：有白名单 -> [2, 3, 4]，无白名单 -> 阻断
    const onOk = allianceCostDecision({ requested: 'on', formPath: NEW_FORM_PATH, inStarOrAllianceWhiteList: true, allianceDefaultEnabled: false, anyAllianceTalent: false });
    assert.deepEqual([onOk.enabled, onOk.costItems, onOk.blocked], [true, [2, 3, 4], null]);
    const onBlocked = allianceCostDecision({ requested: 'on', formPath: NEW_FORM_PATH, inStarOrAllianceWhiteList: false });
    assert.match(onBlocked.blocked, /inStarOrAllianceWhiteList/);
    assert.throws(() => allianceCostDecision({ requested: 'maybe', formPath: NEW_FORM_PATH }), TypeError);
});
