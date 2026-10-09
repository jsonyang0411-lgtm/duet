import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    OVERALL_DEEP_EXTERNAL_ACTION, UPGRADE_INFO_PATH, awemeSpreadOf, convertStateFrom, downgradeBody, editLockReasons, parseConvertAnswer, sceneText, upgradeBody, upgradeInfoFrom,
} from '../src/commands/qianchuan/plan-convert-common.mjs';
import { ROI_PATH } from '../src/commands/qianchuan/plan-common.mjs';
import * as C from './qianchuan-plan-convert-helpers.mjs';

// The pieces the two conversion writes share: the two bodies (literal text, key order pinned), the read the 升级乘方 dialog makes before it writes, the plan state with the fields the page's
// preconditions read, the page's rule for "more than one 抖音号", and the reading of the answer. Every id, name and number here is made up.

const { A, B } = C;
const text = (v) => JSON.stringify(v);

test('the endpoint and the goal type are the page\'s: update_uni_promotion_roi (the ROI endpoint), the read get_overall_marketing_upgrade_ad, DeepExternalAction 576 (NetOrderPay)', () => {
    assert.equal(ROI_PATH, '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi');
    assert.equal(UPGRADE_INFO_PATH, '/ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad');
    assert.equal(C.UPGRADE_INFO_PATH, UPGRADE_INFO_PATH);
    assert.equal(OVERALL_DEEP_EXTERNAL_ACTION, 576);
});

test('the fake platform\'s adDetail path is the edit form\'s', async () => {
    const { ADDETAIL_PATH, adDetailQuery } = await import('../src/commands/qianchuan/edit-form-detail.mjs');
    assert.equal(C.ADDETAIL_PATH, ADDETAIL_PATH);
    assert.deepEqual(adDetailQuery(A), { deliveryScene: '2', adId: A, checkUniPromAuthDowngrade: '1', needCanDeliveryVerticalImage: '1' });
});

test('upgradeBody is the 升级乘方 dialog\'s request: ID (text), value (number), AdlabScene 1, DeepExternalAction 576, OverallROICostItems (ascending) — in that order, nothing else', () => {
    assert.equal(text(upgradeBody({ id: A, value: 2.6, items: [3, 4] })), `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"AdlabScene":1,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`);
    assert.equal(text(upgradeBody({ id: A, value: 3, items: [4, 2, 3] })), `{"UpdateRoi2Infos":[{"ID":"${A}","value":3,"AdlabScene":1,"DeepExternalAction":576,"OverallROICostItems":[2,3,4]}]}`, 'ascending, numerically');
    assert.equal(text(upgradeBody({ id: A, value: 10, items: [10, 9, 2] })).includes('"OverallROICostItems":[2,9,10]'), true, 'numerically, not as text (the page\'s sort() is by text, which only differs above 9)');
    const given = [4, 3];
    upgradeBody({ id: A, value: 2.6, items: given });
    assert.deepEqual(given, [4, 3], 'the list that was given is not reordered');
    const body = upgradeBody({ id: B, value: 0.01, items: [3] });
    assert.deepEqual(Object.keys(body), ['UpdateRoi2Infos']);
    assert.deepEqual(Object.keys(body.UpdateRoi2Infos[0]), ['ID', 'value', 'AdlabScene', 'DeepExternalAction', 'OverallROICostItems']);
    assert.equal(typeof body.UpdateRoi2Infos[0].value, 'number');
    for (const bad of [{ id: 7, value: 2.6, items: [3] }, { id: A, value: '2.6', items: [3] }, { id: A, value: Number.NaN, items: [3] }, { id: A, value: 2.6, items: [] }, { id: A, value: 2.6, items: [1.5] },
        { id: A, value: 2.6, items: ['3'] }, { id: A, value: 2.6, items: null }, { id: A, value: 2.6 }, { id: '', value: 2.6, items: [3] }]) {
        assert.throws(() => upgradeBody(bad), TypeError, JSON.stringify(bad));
    }
});

test('downgradeBody is the reverse dialog\'s request: AdlabScene 0, DeepExternalAction 576, OverallROICostItems EMPTY — the goal is the typed 净成交 ROI target', () => {
    assert.equal(text(downgradeBody({ id: A, value: 2.6 })), `{"UpdateRoi2Infos":[{"ID":"${A}","value":2.6,"AdlabScene":0,"DeepExternalAction":576,"OverallROICostItems":[]}]}`);
    assert.deepEqual(Object.keys(downgradeBody({ id: A, value: 3 }).UpdateRoi2Infos[0]), ['ID', 'value', 'AdlabScene', 'DeepExternalAction', 'OverallROICostItems']);
    for (const bad of [{ id: 7, value: 2.6 }, { id: A, value: '2.6' }, { id: A, value: Number.POSITIVE_INFINITY }, { id: A }, { id: '', value: 1 }]) assert.throws(() => downgradeBody(bad), TypeError, JSON.stringify(bad));
});

test('sceneText: the scene as the write base compares it — uni, overall, or a sentence naming why the plan is placed nowhere', () => {
    assert.equal(sceneText({ scene: 'uni' }), 'uni');
    assert.equal(sceneText({ scene: 'overall' }), 'overall');
    assert.equal(sceneText({ scene: null, adlabScene: null }), '(no scene: the detail carries no adlabScene)');
    assert.equal(sceneText({ scene: null, adlabScene: 7 }), '(no scene: adlabScene 7 is neither 0 nor 1)');
    assert.equal(sceneText({ scene: null, adlabScene: null, sceneProblem: '"autoManageCmd.adlabScene" is text, not a whole number' }), '(no scene: "autoManageCmd.adlabScene" is text, not a whole number)');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the read of the upgrade dialog

const info = (map, extra = {}) => ({ status_code: 0, message: 'success', data: { overallMarketingUpgradeAdMap: map, ...extra } });
const entry = (over = {}) => ({ adId: A, marGoal: 1, isUniPromShop: false, overallRoiCostItems: [4, 3], smartBidType: 0, isUniPromShopMultiAweme: false, ...over });

test('upgradeInfoFrom: the entry of the plan, its cost items (ascending copy) and the flags the page\'s dialog reads', () => {
    const got = upgradeInfoFrom(info({ [A]: entry() }), A, 'w');
    assert.deepEqual(got, { found: true, mapEntries: 1, otherEntries: 0, items: [3, 4], marGoal: 1, smartBidType: 0, isUniPromShop: false, isUniPromShopMultiAweme: false });
    // the live answers: an entry for a 控成本 plan and for a 放量 plan, an EMPTY map for a 乘方 plan
    assert.equal(upgradeInfoFrom(info({ [A]: entry({ smartBidType: 7 }) }), A, 'w').smartBidType, 7);
    assert.deepEqual(upgradeInfoFrom(info({}), A, 'w'), { found: false, mapEntries: 0, otherEntries: 0, items: null, marGoal: null, smartBidType: null, isUniPromShop: null, isUniPromShopMultiAweme: null });
    // an entry for another plan is not this plan's
    const other = upgradeInfoFrom(info({ [B]: entry({ adId: B }) }), A, 'w');
    assert.deepEqual([other.found, other.mapEntries, other.otherEntries, other.items], [false, 1, 1, null]);
    // the entry without the list, with an empty list: found, no items
    assert.equal(upgradeInfoFrom(info({ [A]: entry({ overallRoiCostItems: undefined }) }), A, 'w').items, null);
    assert.deepEqual(upgradeInfoFrom(info({ [A]: entry({ overallRoiCostItems: [] }) }), A, 'w').items, []);
    assert.equal(upgradeInfoFrom(info({ [A]: entry({ overallRoiCostItems: null }) }), A, 'w').items, null);
    // fields the entry may leave out read as unknown, not as false
    const bare = upgradeInfoFrom(info({ [A]: { overallRoiCostItems: [3] } }), A, 'w');
    assert.deepEqual([bare.marGoal, bare.smartBidType, bare.isUniPromShop, bare.isUniPromShopMultiAweme, bare.items], [null, null, null, null, [3]]);
});

test('upgradeInfoFrom: an answer of another shape is SCHEMA_MISMATCH — a map that is not an object, an entry that is not, items that are not whole numbers, a flag that is not true/false, an entry about another plan', () => {
    const bad = [
        info([]), info(null), info('x'), { status_code: 0, data: {} }, { status_code: 0 }, info({ [A]: 'x' }), info({ [A]: [] }), info({ [A]: entry({ overallRoiCostItems: '3,4' }) }), info({ [A]: entry({ overallRoiCostItems: [3, '4'] }) }),
        info({ [A]: entry({ overallRoiCostItems: [3, 1.5] }) }), info({ [A]: entry({ isUniPromShop: 'no' }) }), info({ [A]: entry({ isUniPromShopMultiAweme: 1 }) }), info({ [A]: entry({ marGoal: '1' }) }),
        info({ [A]: entry({ smartBidType: 'x' }) }), info({ [A]: entry({ adId: B }) }),
    ];
    for (const json of bad) assert.throws(() => upgradeInfoFrom(json, A, '升级乘方信息'), (e) => e.code === 'SCHEMA_MISMATCH' && /升级乘方信息/.test(e.message), JSON.stringify(json));
    // a plan id that is a key of Object.prototype is only a key
    assert.deepEqual(upgradeInfoFrom(info(JSON.parse('{"__proto__": {"adId": "1"}}')), A, 'w').found, false);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the plan state

const detail = (over = {}, id = A) => C.convertDetailOf(id, C.convertPlan(over));
const stateOf = (over = {}) => convertStateFrom(detail(over), A, '计划状态');

test('convertStateFrom: the plan state of plan-state.mjs plus the schedule, the twin, the limit, the shop and the aweme facts the page\'s preconditions read', () => {
    const s = stateOf({ brother: { adId: B, adlabScene: 1 }, limits: [{ adLimitType: 1, reason: '抖音号被限制 9400000000000001' }, { adLimitType: 2, reason: 'x' }], shopId: '9500000000000001', multi: true, awemeUids: [C.AWEME_1, C.AWEME_2, C.AWEME_1] });
    assert.deepEqual([s.id, s.scene, s.adlabScene, s.smartBidType, s.marGoal, s.switch, s.deleted], [A, 'uni', 0, 0, 1, 'off', false, ]);
    assert.deepEqual([s.scheduleType, s.startSeconds, s.endSeconds], [2, C.FUTURE_START, C.FUTURE_END]);
    assert.deepEqual(s.brother, { adlabScene: 1, adId: B });
    assert.equal(s.anchorForbid, '抖音号被限制 <digits>', 'the platform\'s reason, with a run of six or more digits masked');
    assert.deepEqual([s.shopPlan, s.multiFlag], [true, true]);
    assert.deepEqual(s.awemeSpread, { decidable: true, count: 2, elements: 3 });
    assert.equal(s.flags.edit.allowed, true);
    assert.equal(s.roiEditable, true);
});

test('convertStateFrom: what the detail does not carry reads as nothing — no twin, no limit, not a shop plan, not multi — and a schedule it lacks is null, not an error', () => {
    const d = detail({ scene: undefined });
    delete d.data.adDetailInfo.scheduleType;
    delete d.data.adDetailInfo.startTime;
    const s = convertStateFrom(d, A, 'x');
    assert.deepEqual([s.scene, s.scheduleType, s.startSeconds], [null, null, null]);
    assert.equal(s.brother, null);
    assert.equal(s.anchorForbid, null);
    assert.deepEqual([s.shopPlan, s.multiFlag], [false, false]);
    assert.equal(s.flags.edit.allowed, true);
    const bare = convertStateFrom(C.detailOf(A, C.plan({ smartBidType: 0 })), A, 'x');
    assert.deepEqual([bare.flags.edit.allowed, bare.brother, bare.awemeSpread], [null, null, { decidable: false, count: 0, elements: 0 }]);
});

test('convertStateFrom: a limit list that holds only other limits is no AnchorForbid; the page\'s test is on adLimitType 1', () => {
    assert.equal(stateOf({ limits: [{ adLimitType: 2, reason: 'x' }, null, 'text', { reason: 'no type' }] }).anchorForbid, null);
    assert.equal(stateOf({ limits: [{ adLimitType: 1 }] }).anchorForbid, '');
    assert.equal(stateOf({ limits: [] }).anchorForbid, null);
});

test('convertStateFrom: a twin object that is not an object is SCHEMA_MISMATCH (whether the plan has a 乘方 twin is a question the write must not guess)', () => {
    for (const brother of ['x', 7, [], true]) {
        assert.throws(() => stateOf({ brother }), (e) => e.code === 'SCHEMA_MISMATCH' && /roi2BrotherAdInfo/.test(e.message), JSON.stringify(brother));
    }
    assert.equal(stateOf({ brother: null }).brother, null);
    assert.deepEqual(stateOf({ brother: {} }).brother, { adlabScene: null, adId: null });
    assert.deepEqual(stateOf({ brother: { adlabScene: 'x', adId: 12 } }).brother, { adlabScene: null, adId: null }, 'a scene that is not a whole number reads as nothing; so does an id that is not text of digits');
});

test('editLockReasons: the edit lock reads false (with the platform\'s words, masked), is NOT STATED (absent, null or an object without a true/false: the page disables the button unless the flag reads true), or an AnchorForbid limit — none for a plan that states editable true and carries no limit', () => {
    const reasons = (over) => editLockReasons(stateOf(over), '升级乘方', 'the place');
    assert.deepEqual(reasons({}), []);
    assert.deepEqual(reasons({ limits: [{ adLimitType: 2, reason: 'x' }] }), [], 'another limit is no AnchorForbid');
    const locked = reasons({ editEditable: false, editMessage: '计划审核中 9300000000000001' });
    assert.equal(locked.length, 1);
    assert.match(locked[0], /^the platform locks editing this plan \(operation\.editOperation\.editable false: 计划审核中 <digits>\): the page disables the 升级乘方 button for such a plan \(the place\)/);
    assert.match(reasons({ editEditable: false, editMessage: '' })[0], /editable false, no reason given\)/);
    const unstated = reasons({ editEditable: undefined });
    assert.equal(unstated.length, 1);
    assert.match(unstated[0], /^the plan's detail does not state operation\.editOperation\.editable \(it is absent or carries no true\/false\): the page disables the 升级乘方 button unless it reads true \(the place\), so this tool sends no request the page never builds$/);
    const noBoolean = (operation) => { const d = detail({}); d.data.adDetailInfo.operation.editOperation = operation; return editLockReasons(convertStateFrom(d, A, 'x'), '升级乘方', 'the place'); };
    for (const operation of [null, {}, { code: 0 }, { editable: 'yes' }]) {
        assert.match(noBoolean(operation).join(), /does not state operation\.editOperation\.editable/, JSON.stringify(operation));
    }
    assert.match(noBoolean({ msg: '审核 9300000000000001' }).join(), /carries no true\/false; the platform says: 审核 <digits>\)/, 'the platform\'s words in a lock that states no boolean, masked');
    assert.deepEqual(noBoolean({ editable: true }), []);
    const both = reasons({ editEditable: undefined, limits: [{ adLimitType: 1, reason: '抖音号被限制' }] });
    assert.equal(both.length, 2, 'the two locks are told apart');
    assert.match(both[1], /carries an AnchorForbid limit \(adLimits: 抖音号被限制\)/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the page's rule for "more than one 抖音号"

test('awemeSpreadOf is the page\'s rule (`createMultiProductsCreative` grouped by product, the set of the awemeUids, more than one is multi) — decidable only when every creative names its account', () => {
    const el = (uid, product = 'p1') => ({ productId: product, awemeUid: uid, createCreativeInfo: {} });
    assert.deepEqual(awemeSpreadOf([el('u1'), el('u1', 'p2')]), { decidable: true, count: 1, elements: 2 });
    assert.deepEqual(awemeSpreadOf([el('u1'), el('u2', 'p2')]), { decidable: true, count: 2, elements: 2 });
    assert.deepEqual(awemeSpreadOf([el('u1'), el('u1')]), { decidable: true, count: 1, elements: 2 });
    assert.deepEqual(awemeSpreadOf([el(94000000001), el('94000000001')]), { decidable: true, count: 1, elements: 2 }, 'a number and its text are one account');
    for (const list of [null, undefined, [], 'x', {}]) assert.deepEqual(awemeSpreadOf(list), { decidable: false, count: 0, elements: Array.isArray(list) ? list.length : 0 }, JSON.stringify(list));
    // a creative that names no account, an empty one, one that is not text or a whole number: the spread cannot be told
    for (const odd of [{ productId: 'p', createCreativeInfo: {} }, el(''), el(null), el(true), el(1.5), el({}), null, 'text']) {
        assert.equal(awemeSpreadOf([el('u1'), odd]).decidable, false, JSON.stringify(odd));
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the answer

const options = { expectedIds: [A], idKind: 'adId', endpointName: 'update_uni_promotion_roi' };
const ok = (over = {}) => ({ results: [{ flag: true, object: { objectId: A } }], isAsync: false, taskId: '0', ...over });

test('parseConvertAnswer: success is results[0].flag true — the page reads nothing else; a missing, empty or longer list, a flag that is not true, or a row about another plan is not a success', () => {
    const clean = parseConvertAnswer(ok(), options);
    assert.deepEqual(clean.anomalies, []);
    assert.notEqual(clean.trustworthy, false);
    // a success row without an id is the one plan's (a one-target request)
    assert.deepEqual(parseConvertAnswer({ results: [{ flag: true }] }, options).anomalies, []);
    for (const [data, words] of [
        [undefined, /no results list: the page reads success only from results\[0\]\.flag === true/], [{}, /no results list/], [{ results: [] }, /no results list/], [{ results: null }, /no results list/],
        [{ results: [{ flag: true }, { flag: true }] }, /lists 2 results for a one-plan request; the page reads results\[0\] only/], [{ results: {} }, /not a list/],
        [{ results: [{ flag: 'yes', object: { objectId: A } }] }, /neither true nor false/], [{ results: [null] }, /not an object/],
        [{ results: [{ flag: true, object: { objectId: A }, error: { errorMessage: 'x' } }] }, /flag true and also carries an error/],
        [{ results: [{ flag: true, object: { objectId: '1000000000000000099' } }] }, /not a target of this write/], [{ results: [{ flag: true }], isAsync: 'yes' }, /isAsync is present but is not true or false/],
    ]) {
        const parsed = parseConvertAnswer(data, options);
        assert.equal(parsed.trustworthy, false, JSON.stringify(data));
        assert.match(parsed.anomalies.join('; '), words, JSON.stringify(data));
    }
    // a refusal by name keeps the platform's words and is a failure, not an anomaly
    const refused = parseConvertAnswer({ results: [{ flag: false, object: { objectId: A }, error: { errorMessage: '计划状态不允许升级' } }] }, options);
    assert.deepEqual(refused.anomalies.filter((a) => /no results list/.test(a)), []);
});
