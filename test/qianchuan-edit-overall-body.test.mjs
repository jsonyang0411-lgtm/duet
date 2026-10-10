import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overallFacts } from '../src/commands/qianchuan/edit-overall-detail.mjs';
import {
    buildOverallUpdateBody, overallFormModel, withAigc, withPairChanges, withPairsAdded, withPairsRemoved, withProductsRemoved, withQcpx, withSchedule,
} from '../src/commands/qianchuan/edit-overall-body.mjs';
import {
    AWEME, AWEME2, P1, P2, P3, PLAN, bj, bodyText, entryText as entry, overallPlan, pair, sectionalOf,
} from './qianchuan-edit-overall-helpers.mjs';

// The body of the 乘方 update request (POST /ad/api/creation/v1/ad/update), built the way the multi edit page builds it, compared BYTE FOR BYTE with texts that were made independently of the builder:
//  - the JSON texts that reader A's and reader B's runnable sketches of the saved page code gave on these very inputs (made-up ids; both sketches give the identical text where both apply: they were run
//    once, outside the repository, on a detail built like the fake platform's, and the texts are pasted here), and
//  - texts assembled by hand from the page's key order (`bodyText` below: no code of the builder is used).
// Where the readers differ — after a product change reader B re-derives AIGC, reader A keeps the plan's value — the builder keeps the plan's value (the decision of the build: the page's re-derivation is
// said in a note; edit-overall-body.mjs withPairsAdded). Every id, name and number here is made up.

const S0 = bj('2026-10-10');
const E0 = bj('2026-10-30', '23:59:59');
const ROWS = { [AWEME]: { authTypes: [1] }, [AWEME2]: { authTypes: [2] } };
const FLAGS = { inAutoAwemeMaterial: true, materialsFlag: true, inSmartShippingInsuranceWhiteList: false, inSmartInstallmentWhiteList: false };
const model = (planOver = {}, { rows = ROWS, flags = FLAGS, aigcFeature = true, authTypeChanged = false } = {}) => overallFormModel(
    overallFacts(sectionalOf(PLAN, overallPlan(planOver)), PLAN, 'w'), { rows, flags, aigcFeature, authTypeChanged },
);
const text = (m) => JSON.stringify(buildOverallUpdateBody(m).body);

// ---- the texts of the two sketches (identical in A and B), for a plan that is long-term, official 抖音号, AIGC off, QCPX on, A/B version 1, inAutoAwemeMaterial, the materials flag
const LONG = { scheduleType: 1, startTime: String(S0), endTime: '1924991999' };
const SKETCH_S1_UNCHANGED_LONG_TERM = '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":false,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":1,"QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}';
const SKETCH_S2_SCHEDULE_TO_DATED = '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":false,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":2,"startTime":"1791734400","endTime":"1793462399","QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}';
const SKETCH_S3_QCPX_OFF = '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":false,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":1,"QCPXMode":1},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}';
const SKETCH_S4_AIGC_ON = '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":true,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":1,"QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}';

test('THE BODY, byte for byte against the two readers\' sketches: an unchanged form, a dated schedule, QCPX off and AIGC on of a long-term plan give the texts both sketches gave', () => {
    assert.equal(text(model(LONG)), SKETCH_S1_UNCHANGED_LONG_TERM);
    assert.equal(text(withSchedule(model(LONG), { scheduleType: 2, startDate: bj('2026-10-12'), endDate: bj('2026-10-31', '23:59:59') })), SKETCH_S2_SCHEDULE_TO_DATED);
    assert.equal(text(withQcpx(model(LONG), 1)), SKETCH_S3_QCPX_OFF);
    assert.equal(text(withAigc(model(LONG), true)), SKETCH_S4_AIGC_ON);
    // and the hand-built texts say the same
    assert.equal(SKETCH_S1_UNCHANGED_LONG_TERM, bodyText({ schedule: [1] }));
    assert.equal(SKETCH_S2_SCHEDULE_TO_DATED, bodyText({ schedule: [2, '1791734400', '1793462399'] }));
    assert.equal(SKETCH_S3_QCPX_OFF, bodyText({ schedule: [1], qcpx: 1 }));
    assert.equal(SKETCH_S4_AIGC_ON, bodyText({ schedule: [1], aigc: true }));
});

test('the unchanged form of a dated plan and of a long-term plan: startTime and endTime are in the body of the first and ABSENT from the second (that is how 长期 is said), the key positions the same', () => {
    assert.equal(text(model()), bodyText());
    assert.equal(text(model(LONG)), bodyText({ schedule: [1] }));
    const dated = JSON.parse(text(model()));
    assert.deepEqual(Object.keys(dated.orderInfo.adUpdateInfo), ['adlabScene', 'isMultiAwemeUID', 'autoAwemeMaterial', 'blockAwemeUidList', 'enableAigcCreative', 'enableStarCreative', 'deepExternalAction',
        'overallROICostItems', 'ecpRoi2Goal', 'budget', 'scheduleType', 'startTime', 'endTime', 'QCPXMode']);
    assert.deepEqual(Object.keys(dated), ['adId', 'orderId', 'orderInfo', 'boundUserID', 'adName']);
    assert.deepEqual(Object.keys(dated.orderInfo), ['adUpdateInfo', 'productTagsMap', 'createMultiProductsCreative', 'creativeSetting']);
    assert.deepEqual(Object.keys(dated.orderInfo.createMultiProductsCreative[0]), ['productId', 'awemeUID', 'channelInfo', 'isUserEdit', 'deleteProductMaterials', 'createCreativeInfo']);
    assert.deepEqual(Object.keys(dated.orderInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting), ['iesCoreUserId', 'creativeSource', 'hideInAweme']);
    assert.deepEqual(Object.keys(dated.orderInfo.creativeSetting), ['hideInAweme', 'iesCoreUserId']);
    const long = JSON.parse(text(model(LONG)));
    assert.equal('startTime' in long.orderInfo.adUpdateInfo, false);
    assert.equal('endTime' in long.orderInfo.adUpdateInfo, false);
    assert.deepEqual(Object.keys(long.orderInfo.adUpdateInfo).slice(-2), ['scheduleType', 'QCPXMode']);
});

test('the four schedule edits change only scheduleType, startTime and endTime: the end date, long-term, back to dated, the start date', () => {
    const END = bj('2026-11-05', '23:59:59');
    assert.equal(text(withSchedule(model(), { scheduleType: 2, startDate: S0, endDate: END })), bodyText({ schedule: [2, S0, END] }));
    assert.equal(text(withSchedule(model(), { scheduleType: 1, startDate: null, endDate: null })), bodyText({ schedule: [1] }));
    assert.equal(text(withSchedule(model(LONG), { scheduleType: 2, startDate: bj('2026-10-12'), endDate: E0 })), bodyText({ schedule: [2, bj('2026-10-12'), E0] }));
    assert.equal(text(withSchedule(model(), { scheduleType: 2, startDate: bj('2026-10-12'), endDate: E0 })), bodyText({ schedule: [2, bj('2026-10-12'), E0] }));
});

test('QCPX on and off, AIGC on and off: one key each (QCPXMode 2 / 1; enableAigcCreative true / false)', () => {
    assert.equal(text(withQcpx(model(), 1)), bodyText({ qcpx: 1 }));
    assert.equal(text(withQcpx(model({ qcpxMode: 1 }), 2)), bodyText({ qcpx: 2 }));
    assert.equal(text(withAigc(model(), true)), bodyText({ aigc: true }));
    assert.equal(text(withAigc(model({ aigc: true }), false)), bodyText({ aigc: false }));
});

test('add a product (sketch A\'s text, AIGC kept as the plan has it: reader B would re-derive it to on), add a second 抖音号 under a product, remove a product: the three places the pair list reaches — the entries, the tag map, boundUserID — and nothing else', () => {
    const A_ADD_PRODUCT = '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":true,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":2,"startTime":"1791561600","endTime":"1793375999","QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102],"3600000000000000012":[103]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"3600000000000000012","awemeUID":"9200000000000011","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}';
    const added = withPairsAdded(model({ aigc: true }), [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1] } }]);
    assert.equal(text(added), A_ADD_PRODUCT);
    assert.equal(text(added), bodyText({ aigc: true, tags: `{"${P1}":[101,102],"${P2}":[103]}`, entries: [entry(P1, AWEME), entry(P2, AWEME, { channel: null })] }));
    const A_ADD_AWEME = '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":true,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":2,"startTime":"1791561600","endTime":"1793375999","QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"3600000000000000011","awemeUID":"9200000000000012","isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000012","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011","9200000000000012"],"adName":"测试乘方计划A"}';
    const second = withPairsAdded(model({ aigc: true }), [{ productId: P1, awemeUid: AWEME2, row: { authTypes: [2] } }]);
    assert.equal(text(second), A_ADD_AWEME);
    assert.equal(text(second), bodyText({ aigc: true, entries: [entry(P1, AWEME), entry(P1, AWEME2, { channel: null })], uids: [AWEME, AWEME2] }));
    const two = { pairs: [pair(P1, AWEME), pair(P2, AWEME)], aigc: true };
    const removed = withProductsRemoved(model(two), [P2]);
    assert.equal(text(removed), bodyText({ aigc: true }));
    assert.equal(text(removed), '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":true,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":2,"startTime":"1791561600","endTime":"1793375999","QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}', 'sketch A and B agree on this one');
    // the other way: removing the only product leaves nothing to build
    assert.throws(() => text(withProductsRemoved(model(), [P1])), /no product/);
});

test('the order of the entries: grouped by product in the order products first appear, the 抖音号 of a product in the order they come; boundUserID and the tag map follow the product LIST (sketch A and B agree)', () => {
    const SKETCH_S17 = '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableAigcCreative":false,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":2,"startTime":"1791561600","endTime":"1793375999","QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102],"3600000000000000012":[103]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"3600000000000000011","awemeUID":"9200000000000012","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000012","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}},{"productId":"3600000000000000012","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011","9200000000000012"],"adName":"测试乘方计划A"}';
    assert.equal(text(model({ pairs: [pair(P1, AWEME), pair(P2, AWEME), pair(P1, AWEME2)] })), SKETCH_S17);
    assert.equal(SKETCH_S17, bodyText({
        tags: `{"${P1}":[101,102],"${P2}":[103]}`, entries: [entry(P1, AWEME), entry(P1, AWEME2), entry(P2, AWEME)], uids: [AWEME, AWEME2],
    }));
    // a product without tags has no entry in the tag map; an empty map is {}
    assert.equal(JSON.parse(text(model({ pairs: [pair(P1, AWEME)] }, {}))).orderInfo.productTagsMap[P2], undefined);
    const noTags = model({ pairs: [pair('3600000000000000015', AWEME)] });
    assert.equal(JSON.stringify(JSON.parse(text(noTags)).orderInfo.productTagsMap), '{}');
    // the hide flag of a pair is its own, and the plan-level one is true when any pair's is
    const hidden = text(model({ pairs: [pair(P1, AWEME, { hideInAweme: false }), pair(P2, AWEME)] }));
    assert.equal(JSON.parse(hidden).orderInfo.creativeSetting.hideInAweme, true);
    assert.equal(JSON.parse(hidden).orderInfo.createMultiProductsCreative[0].createCreativeInfo.creativeSetting.hideInAweme, false);
    assert.equal(JSON.parse(text(model({ pairs: [pair(P1, AWEME, { hideInAweme: false })] }))).orderInfo.creativeSetting.hideInAweme, false);
});

test('the conditional keys follow the account: no inAutoAwemeMaterial → no autoAwemeMaterial and blockAwemeUidList; the A/B parameter not version 1 → no enableAigcCreative; the materials flag off → no deleteProductMaterials (sketches A and B agree)', () => {
    assert.equal(text(model({}, { flags: { ...FLAGS, inAutoAwemeMaterial: false } })), bodyText({ autoPull: false }));
    assert.equal(text(model({}, { aigcFeature: false })), bodyText({ aigc: null }));
    assert.equal(text(model({}, { flags: { ...FLAGS, materialsFlag: false } })), bodyText({ entries: [entry(P1, AWEME, { materials: false })] }));
    assert.equal(text(model({}, { flags: { ...FLAGS, inAutoAwemeMaterial: false } })), '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"enableAigcCreative":false,"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":2,"startTime":"1791561600","endTime":"1793375999","QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}');
    assert.equal(text(model({}, { aigcFeature: false })), '{"adId":"1000000000000000001","orderId":"1100000000000000001","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true,"autoAwemeMaterial":false,"blockAwemeUidList":[],"enableStarCreative":false,"deepExternalAction":576,"overallROICostItems":[3,4],"ecpRoi2Goal":2.5,"budget":"30000000","scheduleType":2,"startTime":"1791561600","endTime":"1793375999","QCPXMode":2},"productTagsMap":{"3600000000000000011":[101,102]},"createMultiProductsCreative":[{"productId":"3600000000000000011","awemeUID":"9200000000000011","channelInfo":{"channelType":"0","channelId":"0"},"isUserEdit":false,"deleteProductMaterials":false,"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"9200000000000011","creativeSource":"","hideInAweme":true},"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}}}],"creativeSetting":{"hideInAweme":true,"iesCoreUserId":"1"}},"boundUserID":["9200000000000011"],"adName":"测试乘方计划A"}');
    // the shipping-insurance and installment keys (whitelists): after QCPXMode, in that order; the insurance mode is 1 when the detail has none or 0, the installment key is omitted for 0
    const withKeys = (planOver) => text(model(planOver, { flags: { ...FLAGS, inSmartShippingInsuranceWhiteList: true, inSmartInstallmentWhiteList: true } }));
    assert.equal(withKeys({ shippingMode: 2, installmentMode: 2 }), bodyText({ shipping: 2, installment: 2 }));
    assert.equal(withKeys({ shippingMode: 0 }), bodyText({ shipping: 1 }));
    assert.equal(withKeys({}), bodyText({ shipping: 1 }));
    assert.equal(withKeys({ shippingMode: 1, installmentMode: 0 }), bodyText({ shipping: 1 }));
    assert.equal(text(model({ shippingMode: 2, installmentMode: 2 })), bodyText(), 'without the whitelists the detail\'s modes are not sent');
});

test('the values come from the plan as the page round-trips them: the name trimmed (an empty one is not sent), the budget through currency.js, the ROI through Number, the cost items sorted, the tag lists as they are', () => {
    assert.equal(JSON.parse(text(model({ name: '  测试乘方计划A  ' }))).adName, '测试乘方计划A');
    assert.equal('adName' in JSON.parse(text(model({ name: '   ' }))), false);
    assert.equal(JSON.parse(text(model({ budget: '123450000' }))).orderInfo.adUpdateInfo.budget, '123450000');
    assert.equal(JSON.parse(text(model({ budget: '30012345' }))).orderInfo.adUpdateInfo.budget, '30012345');
    assert.equal(JSON.parse(text(model({ ecpRoi2Goal: 3.75 }))).orderInfo.adUpdateInfo.ecpRoi2Goal, 3.75);
    assert.deepEqual(JSON.parse(text(model({ costItems: [4, 3] }))).orderInfo.adUpdateInfo.overallROICostItems, [3, 4]);
    assert.deepEqual(JSON.parse(text(model({ costItems: [3, 4, 2] }))).orderInfo.adUpdateInfo.overallROICostItems, [2, 3, 4]);
    const fragments = buildOverallUpdateBody(model()).fragments;
    assert.deepEqual(fragments.map((f) => f.transformer), [
        'overall-product-roi2-update-order', 'UpdateOrderMultiForOverallProduct (product)', 'MultiAwemeMaterialInfoUpdateOrderMultiForOverallProduct', 'MultiAwemeInfoUpdateOrder', 'AwemeAutoPullTransformer',
        'EnableAigcCreativeUpdateOrderForOverallProduct', 'MultiAwemeEnableStarCreativeUpdateForOverallProduct', 'DeepExternalActionUpdateOrder', 'UpdateOrderForOverallProduct (overallROICostItems)',
        'UpdateOrder (roi2 goal)', 'UpdateOrder (budget)', 'UpdateOrder (schedule)', 'QcpxUpdateOrder', 'OrderNameUpdateOrder',
    ]);
    assert.ok(fragments.every((f) => typeof f.at === 'string' && /index~\d+ @\d+/.test(f.at)), 'every fragment names the page code it is copied from');
});

test('AIGC as the page leaves it: at load a plan that has it on but no 官方 / 自运营 抖音号 and no auto-pull (with the auto-pull field shown) reads OFF; the pre-check\'s authorization change reads OFF; the switch is locked unless a 官方 / 自运营 抖音号 or auto-pull', () => {
    const rows3 = { ...ROWS, [AWEME2]: { authTypes: [3] } };
    // the plan's own value, an official 抖音号: nothing moves
    assert.equal(model({ aigc: true }).aigc.value, true);
    assert.equal(model({ aigc: true }).aigc.editable, true);
    // a cooperator 抖音号 (authTypes [3]) is neither 官方 nor 自运营: the field is locked, and with the auto-pull field shown the page turns the value off at load
    const cooperator = model({ aigc: true, pairs: [pair(P1, AWEME2)] }, { rows: rows3 });
    assert.equal(cooperator.aigc.editable, false);
    assert.equal(cooperator.aigc.value, false);
    assert.equal(cooperator.aigc.changedAtLoad, 'no 官方 or 自运营 抖音号 and the auto-pull closed');
    // without the auto-pull field (no inAutoAwemeMaterial) nothing sets the value: it stays, locked
    const unshown = model({ aigc: true, pairs: [pair(P1, AWEME2)] }, { rows: rows3, flags: { ...FLAGS, inAutoAwemeMaterial: false } });
    assert.equal(unshown.aigc.value, true);
    assert.equal(unshown.aigc.editable, false);
    assert.equal(unshown.aigc.changedAtLoad, null);
    // the authorization change of the pre-check
    const changed = model({ aigc: true }, { authTypeChanged: true });
    assert.equal(changed.aigc.value, false);
    assert.equal(changed.aigc.changedAtLoad, 'the pre-check says the authorization type changed');
    // a plan with AIGC off is not touched by either
    assert.equal(model({}, { authTypeChanged: true }).aigc.changedAtLoad, null);
    // no switch on the account: no key at all
    assert.equal(model({}, { aigcFeature: false }).aigc.shown, false);
});

test('AIGC after a product change: the page re-derives it (on when a 官方 / 自运营 抖音号 is chosen, else off and locked); the build keeps the plan\'s OWN value and records what the page would have set — except where the page forces it off, which the body carries', () => {
    const rows3 = { ...ROWS, [AWEME2]: { authTypes: [3] } };
    // own off, official 抖音号 added: the page would switch it ON; the body keeps off
    const keep = withPairsAdded(model(), [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1] } }]);
    assert.equal(keep.aigc.value, false);
    assert.equal(keep.aigc.pageWould, true);
    assert.equal(keep.aigc.changedByProducts, false);
    // own on stays on
    assert.equal(withPairsAdded(model({ aigc: true }), [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1] } }]).aigc.value, true);
    // the last 官方 / 自运营 抖音号 goes (the plan has a cooperator one besides): the page forces OFF and locks: the body carries false, and the change is recorded
    const both = model({ aigc: true, pairs: [pair(P1, AWEME), pair(P2, AWEME2)] }, { rows: rows3 });
    assert.equal(both.aigc.value, true);
    const forced = withProductsRemoved(both, [P1]);
    assert.equal(forced.aigc.value, false);
    assert.equal(forced.aigc.pageWould, false);
    assert.equal(forced.aigc.changedByProducts, true);
    assert.equal(forced.aigc.editable, false);
    assert.equal(JSON.parse(text(forced)).orderInfo.adUpdateInfo.enableAigcCreative, false);
    // already off: nothing changes by the products
    const offAlready = withProductsRemoved(model({ aigc: false, pairs: [pair(P1, AWEME), pair(P2, AWEME2)] }, { rows: rows3 }), [P1]);
    assert.equal(offAlready.aigc.value, false);
    assert.equal(offAlready.aigc.changedByProducts, false);
    // adding a pair with a 官方 抖音号 to a plan that had none unlocks the switch
    const unlocked = withPairsAdded(model({ pairs: [pair(P1, AWEME2)] }, { rows: rows3 }), [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1] } }]);
    assert.equal(unlocked.aigc.editable, true);
    assert.equal(unlocked.aigc.pageWould, true);
    // without the switch on the account nothing is derived
    const noSwitch = withPairsAdded(model({}, { aigcFeature: false }), [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1] } }]);
    assert.equal(noSwitch.aigc.shown, false);
    assert.equal(noSwitch.aigc.pageWould, null);
});

test('adding and removing pairs keeps the form\'s invariants: a pair already in the plan is not added twice, a product that is not in the plan cannot be removed, the added 抖音号 row is the one of the pair, an added pair\'s channel comes from its row', () => {
    assert.throws(() => withPairsAdded(model(), [{ productId: P1, awemeUid: AWEME, row: { authTypes: [1] } }]), /already in the plan/);
    assert.throws(() => withProductsRemoved(model(), [P3]), /not in the plan/);
    assert.throws(() => withPairsAdded(model(), [{ productId: P2, awemeUid: AWEME2, tags: [103] }]), /row/);
    // the row's productInfo.channel is the entry's channelInfo (before the plan's own entry value); a falsy one falls back to the plan's own
    const withChannel = text(withPairsAdded(model(), [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1], channel: { channelType: '1', channelId: '7' } } }]));
    assert.deepEqual(JSON.parse(withChannel).orderInfo.createMultiProductsCreative[1].channelInfo, { channelType: '1', channelId: '7' });
    // an added pair under a product the plan has already, with a 抖音号 the plan has under another product: its own entry, hideInAweme true
    const same = JSON.parse(text(withPairsAdded(model(), [{ productId: P1, awemeUid: AWEME2, row: { authTypes: [2] } }])));
    assert.equal(same.orderInfo.createMultiProductsCreative[1].createCreativeInfo.creativeSetting.hideInAweme, true);
    assert.equal(same.orderInfo.productTagsMap[P2], undefined);
});

test('ONE pair removed (the 抖音号 deselected in the drawer, index~98 @21916): the product keeps its other pairs, the last pair of a product cannot go alone (the form refuses to save a product without a 抖音号); changes apply together and AIGC is re-derived once, from the plan\'s own value', () => {
    const three = { pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME)] };
    const less = withPairsRemoved(model(three), [{ productId: P1, awemeUid: AWEME2 }]);
    assert.equal(text(less), bodyText({ tags: `{"${P1}":[101,102],"${P2}":[103]}`, entries: [entry(P1, AWEME), entry(P2, AWEME)], uids: [AWEME] }));
    assert.throws(() => text(withPairsRemoved(model(three), [{ productId: P2, awemeUid: AWEME }])), /product .* without a 抖音号/);
    assert.throws(() => withPairsRemoved(model(three), [{ productId: P2, awemeUid: AWEME2 }]), /not in the plan/);
    // a removal and an addition in one change: the entries in the form\'s order
    const swapped = withPairChanges(model(three), { removedPairs: [{ productId: P1, awemeUid: AWEME2 }], added: [{ productId: P3, awemeUid: AWEME2, tags: [104], row: { authTypes: [2] } }] });
    assert.equal(text(swapped), bodyText({
        tags: `{"${P1}":[101,102],"${P2}":[103],"${P3}":[104]}`, entries: [entry(P1, AWEME), entry(P2, AWEME), entry(P3, AWEME2, { channel: null })], uids: [AWEME, AWEME2],
    }));
    // the wrappers are the one change with one part
    assert.equal(text(withProductsRemoved(model(three), [P2])), text(withPairChanges(model(three), { removedProducts: [P2] })));
    assert.equal(text(withPairsAdded(model(), [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1] } }])), text(withPairChanges(model(), { added: [{ productId: P2, awemeUid: AWEME, tags: [103], row: { authTypes: [1] } }] })));
    // AIGC once: the last 官方 / 自运营 抖音号 goes and another comes that is neither — forced off, carried, recorded
    const rows3 = { ...ROWS, [AWEME2]: { authTypes: [3] } };
    const own = model({ aigc: true, pairs: [pair(P1, AWEME), pair(P2, AWEME2)] }, { rows: rows3 });
    const both = withPairChanges(own, { removedProducts: [P1], added: [{ productId: P3, awemeUid: AWEME2, tags: [104], row: { authTypes: [3] } }] });
    assert.equal(both.aigc.value, false);
    assert.equal(both.aigc.changedByProducts, true);
    // while the official one stays after a combined change, the plan\'s own value stays
    const stays = withPairChanges(own, { removedProducts: [P2], added: [{ productId: P3, awemeUid: AWEME, tags: [104], row: { authTypes: [1] } }] });
    assert.equal(stays.aigc.value, true);
    assert.equal(stays.aigc.changedByProducts, false);
});
