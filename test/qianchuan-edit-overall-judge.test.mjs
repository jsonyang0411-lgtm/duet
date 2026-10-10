import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overallFacts } from '../src/commands/qianchuan/edit-overall-detail.mjs';
import {
    OVERALL_SELF_CHANGING, buildOverallUpdateBody, detailPairPath, flattenOverallPaths, judgeOverallDetailChange, overallBodyDifference, overallFormModel, overallReadBackSummary,
    overallRoundTripDrift, overallSelfChangingWhy, overallSettingsFingerprint, pairPath, withAigc, withPairsAdded, withProductsRemoved, withQcpx,
} from '../src/commands/qianchuan/edit-overall-body.mjs';
import { onlyNewKeys } from '../src/commands/qianchuan/edit-form-body.mjs';
import { OVERALL_PLATFORM_DERIVED, overallDerivedDeclaration, overallDerivedWhy } from '../src/commands/qianchuan/edit-overall-body.mjs';
import {
    AWEME, AWEME2, P1, P2, PLAN, bj, overallPlan, pair, sectionalOf,
} from './qianchuan-edit-overall-helpers.mjs';

// The comparisons the 乘方 edit flow makes: whether the UNCHANGED form would itself change what the plan holds (the round trip), where two bodies differ (pairs matched by product AND 抖音号),
// and the read-back of the sectional detail (every field, the intended ones and the ones that change by themselves set aside). Every id, name and number here is made up.

const ROWS = { [AWEME]: { authTypes: [1] }, [AWEME2]: { authTypes: [2] } };
const FLAGS = { inAutoAwemeMaterial: true, materialsFlag: true, inSmartShippingInsuranceWhiteList: false, inSmartInstallmentWhiteList: false };
const factsOf = (over = {}) => overallFacts(sectionalOf(PLAN, overallPlan(over)), PLAN, 'w');
const modelOf = (facts, { rows = ROWS, flags = FLAGS, aigcFeature = true, authTypeChanged = false } = {}) => overallFormModel(facts, { rows, flags, aigcFeature, authTypeChanged });
const drift = (over = {}, opts = {}) => {
    const facts = factsOf(over);
    return overallRoundTripDrift(facts, buildOverallUpdateBody(modelOf(facts, opts)).body);
};

test('the round trip: a plan the form would send back as it is has no drift', () => {
    assert.deepEqual(drift(), []);
    assert.deepEqual(drift({ scheduleType: 1, startTime: String(bj('2026-10-10')), endTime: '1924991999' }), [], 'a long-term plan\'s start and end are not read');
    assert.deepEqual(drift({ pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME)], aigc: true }), []);
    assert.deepEqual(drift({ costItems: [3, 4, 2] }).length, 1, 'cost items in another order than the page sends them (sorted) are a drift');
    assert.deepEqual(drift({ costItems: [2, 3, 4] }), []);
});

test('the round trip names every place the unchanged form would change what the plan holds — the field, never its value', () => {
    const cases = [
        ['a name the form trims', { name: ' 测试乘方计划A ' }, /name \(the form sends it trimmed/],
        ['a start the form cannot send back', { startTime: '0' }, /startTime \(dayjs\.unix round trip\)/],
        ['star creative on', { star: true }, /autoManageCmd\.enableStarCreative/],
        ['cost items unsorted', { costItems: [4, 3] }, /overallRoiCostItems/],
        ['a 抖音号 bound that the pairs do not name', { boundUsers: [AWEME, AWEME2] }, /boundUser \(the form sends the 抖音号 of the pairs\)/],
        ['a stored nickname', { pairs: [pair(P1, AWEME, { creativeSource: '旧昵称' })] }, /createMultiProductsCreative\[pair=\d+:\d+\].*creativeSource/],
    ];
    for (const [label, over, words] of cases) assert.match(drift(over).join(' | '), words, label);
    // AIGC the form switches off on load: a cooperator 抖音号 with the auto-pull field shown, and the pre-check's authorization change
    const rows3 = { ...ROWS, [AWEME2]: { authTypes: [3] } };
    assert.match(drift({ aigc: true, pairs: [pair(P1, AWEME2)] }, { rows: rows3 }).join(' | '), /autoManageCmd\.enableAigcCreative \(the form switches AIGC off on load/);
    assert.match(drift({ aigc: true }, { authTypeChanged: true }).join(' | '), /autoManageCmd\.enableAigcCreative \(the form switches AIGC off on load/);
    assert.deepEqual(drift({ aigc: false }, { authTypeChanged: true }), [], 'a plan with AIGC off is not touched by it');
    assert.deepEqual(drift({ aigc: true }, { aigcFeature: false }), [], 'no switch on the account: the key is not sent, nothing changes');
    // the channel of an entry is the lookup row\'s before the plan\'s own: a row that names another channel is a drift
    assert.match(drift({}, { rows: { ...ROWS, [AWEME]: { authTypes: [1], channel: { channelType: '1', channelId: '9' } } } }).join(' | '), /channelInfo/);
    assert.deepEqual(drift({}, { rows: { ...ROWS, [AWEME]: { authTypes: [1], channel: { channelType: '0', channelId: '0' } } } }), [], 'the same channel is no drift');
    // an entry of the plan the form would drop (its product is not listed), the key never printed with a value
    const facts = factsOf({ products: [P2], pairs: [pair(P1, AWEME), pair(P2, AWEME)] });
    const lost = overallRoundTripDrift(facts, buildOverallUpdateBody(modelOf(facts)).body).join(' | ');
    assert.match(lost, /createMultiProductsCreative\[pair=\d+:\d+\].*the form would drop this pair/);
    // the auto-pull and the insurance modes
    const auto = factsOf();
    const body = buildOverallUpdateBody(modelOf(auto)).body;
    assert.match(overallRoundTripDrift({ ...auto, autoAwemeMaterial: true }, body).join(' | '), /autoAwemeMaterial/);
    assert.match(overallRoundTripDrift({ ...auto, blockAwemeUidList: [AWEME2] }, body).join(' | '), /blockAwemeUidList/);
    const shipped = buildOverallUpdateBody(modelOf(auto, { flags: { ...FLAGS, inSmartShippingInsuranceWhiteList: true } })).body;
    assert.match(overallRoundTripDrift(auto, shipped).join(' | '), /smartShippingInsuranceMode/);
    assert.deepEqual(overallRoundTripDrift({ ...auto, smartShippingInsuranceMode: 2 }, buildOverallUpdateBody(modelOf({ ...auto, smartShippingInsuranceMode: 2 }, { flags: { ...FLAGS, inSmartShippingInsuranceWhiteList: true } })).body), []);
    for (const entry of drift({ name: ' QQQ ', pairs: [pair(P1, AWEME, { creativeSource: 'QQQ' })] })) assert.doesNotMatch(entry, /QQQ/, 'never the value');
});

test('flattenOverallPaths matches the creative entries by product AND 抖音号 (a product can hold several), goods and bound users by id; every leaf is a path', () => {
    const facts = factsOf({ pairs: [pair(P1, AWEME), pair(P1, AWEME2)] });
    const body = buildOverallUpdateBody(modelOf(facts)).body;
    const paths = [...flattenOverallPaths(JSON.parse(JSON.stringify(body))).keys()];
    assert.ok(paths.includes(`${pairPath(P1, AWEME)}.createCreativeInfo.creativeSetting.hideInAweme`));
    assert.ok(paths.includes(`${pairPath(P1, AWEME2)}.isUserEdit`));
    assert.equal(pairPath(P1, AWEME), `orderInfo.createMultiProductsCreative[pair=${P1}:${AWEME}]`);
    assert.equal(detailPairPath(P1, AWEME), `adDetailInfo.createMultiProductsCreative[pair=${P1}:${AWEME}]`);
    const detail = flattenOverallPaths(sectionalOf(PLAN, overallPlan({ pairs: [pair(P1, AWEME), pair(P1, AWEME2)] })).data);
    assert.ok(detail.has(`${detailPairPath(P1, AWEME2)}.awemeSource`));
    assert.ok(detail.has(`goodsInfos[id=${P1}].id`));
    assert.ok(detail.has(`boundUser[id=${AWEME}].id`));
    // a list that has no distinct keys falls back to indexes
    const dup = flattenOverallPaths({ goodsInfos: [{ id: 'a' }, { id: 'a' }] });
    assert.ok(dup.has('goodsInfos[0].id') && dup.has('goodsInfos[1].id'));
});

test('overallBodyDifference: the unchanged body against the changed one — the intended key paths only, each required prefix reached; a stray difference or an intended change that does not reach the body is a problem', () => {
    const facts = factsOf({ pairs: [pair(P1, AWEME)] });
    const base = modelOf(facts);
    const unchanged = buildOverallUpdateBody(base).body;
    const qcpx = overallBodyDifference(unchanged, buildOverallUpdateBody(withQcpx(base, 1)).body, { intended: ['orderInfo.adUpdateInfo.QCPXMode'] });
    assert.deepEqual(qcpx.paths, ['orderInfo.adUpdateInfo.QCPXMode']);
    assert.deepEqual(qcpx.shown, ['orderInfo.adUpdateInfo.QCPXMode']);
    assert.deepEqual(qcpx.problems, []);
    // a second change that nobody asked for
    const both = overallBodyDifference(unchanged, buildOverallUpdateBody(withAigc(withQcpx(base, 1), true)).body, { intended: ['orderInfo.adUpdateInfo.QCPXMode'] });
    assert.match(both.problems.join(' '), /the body also differs from the unchanged form at orderInfo\.adUpdateInfo\.enableAigcCreative/);
    // an intended change that is not there
    const same = overallBodyDifference(unchanged, unchanged, { intended: ['orderInfo.adUpdateInfo.QCPXMode'] });
    assert.match(same.problems.join(' '), /the intended change does not reach orderInfo\.adUpdateInfo\.QCPXMode/);
    // a pair added: the new entry is found by its pair path, the tag map and the bound users follow
    const added = buildOverallUpdateBody(withPairsAdded(base, [{ productId: P2, awemeUid: AWEME2, tags: [103], row: { authTypes: [2] } }])).body;
    const diff = overallBodyDifference(unchanged, added, { intended: [pairPath(P2, AWEME2), `orderInfo.productTagsMap.${P2}`, 'boundUserID'], required: [pairPath(P2, AWEME2)] });
    assert.deepEqual(diff.problems, []);
    assert.ok(diff.paths.some((p) => p.startsWith(pairPath(P2, AWEME2))));
    assert.ok(diff.paths.includes('boundUserID[1]'));
    assert.deepEqual(diff.shown, [pairPath(P2, AWEME2), `orderInfo.productTagsMap.${P2}`, 'boundUserID']);
    // a pair removed from the middle does not shift the others: only its own paths differ
    const three = modelOf(factsOf({ pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME)] }));
    const threeBody = buildOverallUpdateBody(three).body;
    const less = buildOverallUpdateBody(withProductsRemoved(three, [P2])).body;
    const removed = overallBodyDifference(threeBody, less, { intended: [pairPath(P2, AWEME), `orderInfo.productTagsMap.${P2}`], required: [pairPath(P2, AWEME)] });
    assert.deepEqual(removed.problems, []);
    assert.ok(removed.paths.every((p) => p.includes(P2)), removed.paths.join(', '));
});

test('the read-back judges every field of the sectional answer: the intended ones, those that change by themselves (with the reason), the keys the platform derives, and the rest is unexpected', () => {
    const before = sectionalOf(PLAN, overallPlan()).data;
    const same = judgeOverallDetailChange(before, structuredClone(before), []);
    assert.deepEqual(same, { intended: [], selfChanging: [], derived: [], unexpected: [], newKeys: [] });
    // the platform stamps the time of a change; the delivery state follows; the account's facts of the 乘方 detail that nobody sets
    const after = structuredClone(before);
    Object.assign(after.adDetailInfo, { modifyTime: '1789500999', adDeliveryType: 2, adDeliveryName: '审核中', shopOfficialUserId: '9400000000000002' });
    after.adDetailInfo.awemeUidCntMap[AWEME] = { autoCnt: '0', manualCnt: '5' };
    const judged = judgeOverallDetailChange(before, after, []);
    assert.deepEqual(judged.unexpected, []);
    assert.deepEqual(judged.selfChanging.sort(), [
        'adDetailInfo.adDeliveryName', 'adDetailInfo.adDeliveryType', `adDetailInfo.awemeUidCntMap.${AWEME}.manualCnt`, 'adDetailInfo.modifyTime', 'adDetailInfo.shopOfficialUserId',
    ].sort());
    assert.match(overallSelfChangingWhy('adDetailInfo.shopOfficialUserId'), /the shop's official 抖音号/);
    assert.match(overallSelfChangingWhy(`adDetailInfo.awemeUidCntMap.${AWEME}.manualCnt`), /counts the platform derives/);
    assert.match(overallSelfChangingWhy('adDetailInfo.modifyTime'), /stamps/, 'the base list is consulted too');
    assert.equal(overallSelfChangingWhy('adDetailInfo.budget'), null);
    assert.ok(OVERALL_SELF_CHANGING.every((s) => s.pattern instanceof RegExp && typeof s.why === 'string' && s.why.length > 20));
    // a setting that moved is unexpected; the intended prefix sets a path aside
    const moved = structuredClone(before);
    moved.adDetailInfo.budget = '45600000';
    moved.adDetailInfo.qcpxMode = 1;
    const j = judgeOverallDetailChange(before, moved, ['adDetailInfo.qcpxMode']);
    assert.deepEqual(j.intended, ['adDetailInfo.qcpxMode']);
    assert.deepEqual(j.unexpected, ['adDetailInfo.budget']);
    // the two keys the platform adds after a plan's first whole-plan update are derived, as keys that appeared and in their shape
    const derived = structuredClone(before);
    derived.adDetailInfo.audienceCoverageCount = '1234567';
    derived.adDetailInfo.creativeSetting.creativeKeywords = [];
    const d = judgeOverallDetailChange(before, derived, []);
    assert.deepEqual(d.derived.sort(), ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords']);
    assert.deepEqual(d.unexpected, []);
    const odd = structuredClone(before);
    odd.adDetailInfo.audienceCoverageCount = 'many';
    const o = judgeOverallDetailChange(before, odd, []);
    assert.deepEqual(o.unexpected, ['adDetailInfo.audienceCoverageCount']);
    assert.equal(onlyNewKeys(o), true, 'a key that appeared and nothing else: the flow reads again before it judges');
    assert.equal(onlyNewKeys(j), false);
});

test('a pair added or removed is judged by the pair: its entry, its product\'s goods row, the 抖音号\'s profile — intended — and nothing else moves', () => {
    const before = sectionalOf(PLAN, overallPlan({ pairs: [pair(P1, AWEME), pair(P1, AWEME2)] })).data;
    const afterPlan = overallPlan({ pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME)] });
    const after = sectionalOf(PLAN, afterPlan).data;
    const judged = judgeOverallDetailChange(before, after, [`goodsInfos[id=${P2}]`, detailPairPath(P2, AWEME), 'adDetailInfo.productIdAndYuntuBrandId']);
    assert.deepEqual(judged.unexpected, []);
    assert.ok(judged.intended.every((p) => p.includes(P2)), judged.intended.join(', '));
    assert.ok(judged.selfChanging.includes(`adDetailInfo.awemeUidCntMap.${AWEME}.manualCnt`));
    // an entry that went missing without being asked is unexpected, matched by its pair (no shifting of the others)
    const lost = sectionalOf(PLAN, overallPlan({ pairs: [pair(P1, AWEME)] })).data;
    const j = judgeOverallDetailChange(before, lost, []);
    assert.ok(j.unexpected.some((p) => p.startsWith(detailPairPath(P1, AWEME2))), j.unexpected.join(', '));
    assert.ok(!j.unexpected.some((p) => p.startsWith(detailPairPath(P1, AWEME)) && !p.startsWith(detailPairPath(P1, AWEME2))));
});

test('the fingerprint of the settings is a digest of every field but the intended ones and those that change by themselves: equal settings, equal text; a moved setting, another', () => {
    const data = sectionalOf(PLAN, overallPlan()).data;
    const fp = overallSettingsFingerprint(data);
    assert.match(fp, /^\d+:[0-9a-f]{16}$/);
    const stamped = structuredClone(data);
    stamped.adDetailInfo.modifyTime = '1';
    stamped.adDetailInfo.shopOfficialUserId = '9400000000000099';
    assert.equal(overallSettingsFingerprint(stamped), fp, 'the self-changing fields are left out');
    const moved = structuredClone(data);
    moved.adDetailInfo.budget = '1';
    assert.notEqual(overallSettingsFingerprint(moved), fp);
    assert.equal(overallSettingsFingerprint(moved, ['adDetailInfo.budget']), overallSettingsFingerprint(data, ['adDetailInfo.budget']), 'an excluded prefix is left out');
    const keyed = structuredClone(data);
    keyed.adDetailInfo.audienceCoverageCount = '5';
    assert.equal(overallSettingsFingerprint(keyed, [], ['adDetailInfo.audienceCoverageCount']), fp, 'an exact path is left out');
});

test('the read-back summary names the intended prefixes the change reached, the self-changing paths with their reasons (the 乘方 list included), the derived keys, the transient ones and the unexpected paths — paths only', () => {
    const before = sectionalOf(PLAN, overallPlan()).data;
    const after = structuredClone(before);
    after.adDetailInfo.qcpxMode = 1;
    after.adDetailInfo.modifyTime = '1789500999';
    after.adDetailInfo.shopOfficialUserId = '9400000000000002';
    const judged = judgeOverallDetailChange(before, after, ['adDetailInfo.qcpxMode']);
    const s = overallReadBackSummary(judged, ['adDetailInfo.qcpxMode'], [], [{ judged, afterSeconds: 0.5 }]);
    assert.deepEqual(s.intended, ['adDetailInfo.qcpxMode']);
    assert.deepEqual(s.selfChanging.map((x) => x.path).sort(), ['adDetailInfo.modifyTime', 'adDetailInfo.shopOfficialUserId']);
    assert.ok(s.selfChanging.every((x) => typeof x.why === 'string' && x.why.length > 10), 'every self-changing path carries its reason, the 乘方 ones too');
    assert.deepEqual([s.unexpected, s.unexpectedCount, s.reads, s.readsAfterSeconds], [[], 0, 1, [0.5]]);
});

test('the key the platform adds at a 乘方 plan\'s first form save (adDetailInfo.goodsPaymentQcpxMode, seen as the number 1 on 2026-10-11) is derived only as a key that appeared and only as 1', () => {
    assert.deepEqual(OVERALL_PLATFORM_DERIVED.map((d) => d.path), ['adDetailInfo.goodsPaymentQcpxMode']);
    const before = sectionalOf(PLAN, overallPlan()).data;
    assert.equal(before.adDetailInfo.goodsPaymentQcpxMode, undefined, 'the fixture is a plan before its first form save');
    // the first save as it was seen: the three keys appear together
    const first = structuredClone(before);
    first.adDetailInfo.goodsPaymentQcpxMode = 1;
    first.adDetailInfo.audienceCoverageCount = '1234567';
    first.adDetailInfo.creativeSetting.creativeKeywords = [];
    const d = judgeOverallDetailChange(before, first, []);
    assert.deepEqual(d.derived.sort(), ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords', 'adDetailInfo.goodsPaymentQcpxMode']);
    assert.deepEqual(d.unexpected, []);
    const summary = overallReadBackSummary(d, [], [], [{ judged: d }]);
    assert.match(summary.derived.find((x) => x.path === 'adDetailInfo.goodsPaymentQcpxMode').why, /first save through the edit form/);
    // another value that appears is not what was seen: unexpected (a key that appeared, so the flow reads again before it judges)
    const two = structuredClone(before);
    two.adDetailInfo.goodsPaymentQcpxMode = 2;
    const o = judgeOverallDetailChange(before, two, []);
    assert.deepEqual(o.unexpected, ['adDetailInfo.goodsPaymentQcpxMode']);
    assert.equal(onlyNewKeys(o), true);
    // once the key is there, a change of it is a change like any other
    const later = structuredClone(first);
    later.adDetailInfo.goodsPaymentQcpxMode = 2;
    const c = judgeOverallDetailChange(first, later, []);
    assert.deepEqual(c.unexpected, ['adDetailInfo.goodsPaymentQcpxMode']);
    assert.deepEqual(c.derived, []);
    assert.equal(overallDerivedDeclaration('adDetailInfo.goodsPaymentQcpxMode', '1') !== null, true);
    assert.equal(overallDerivedDeclaration('adDetailInfo.goodsPaymentQcpxMode', '"1"'), null);
    assert.equal(overallDerivedWhy('adDetailInfo.budget'), null);
});
