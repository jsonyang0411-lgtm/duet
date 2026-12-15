import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import * as cmd from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import { expectationsOf, readLivePlanAgreement, requestOf } from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import {
    AUTH_TYPE_COOPERATOR_LIVE_ROOM, LIVE_MATERIAL_TYPES, buildUniLiveBody, defaultAigcLive, liveAwemeIneligibleReason, liveMaterialTypes, liveOrderName,
} from '../src/commands/qianchuan/create-body-live.mjs';
import {
    AAVID, AWEME, AWEME2, CREATE, DETAIL, GFVERSION, NAME, NICK, ORDER_ID, OTHER_SHOP, P, PLAN_ID, SAFE_ID, SHOP, awemeLiveRow, closedAll, fresh, item, makeGo, makeGoRecordingStderr, noSecrets, writesOf,
} from './qianchuan-create-helpers.mjs';

import { makeGoPause, OP_PATH } from './qianchuan-pause-helpers.mjs';

// The write `qianchuan plan-create-uni-live` (QC-06-b) and the pure half of it (create-body-live.mjs): the body the /uni-creation/live page's form engine merges from its
// transformers, checked against a SECOND transcription of those transformers, the page's own rules for the chosen 抖音号, and the whole matrix of test/write-reference.test.mjs
// against a fake 千川 platform behind the REAL page transport. Every id, name and number is made up.

const go = makeGo(cmd, 'plan-create-uni-live');
const goRec = makeGoRecordingStderr(cmd, 'plan-create-uni-live');
const writes = writesOf;
// Since the 推直播间 command reads what the page reads once it has the 抖音号 (create-reads-live.mjs), a run also asks get-suggested-budget and roi2-goal/batch-get-suggestion, in that order,
// after the 抖音号 list: the list of reads a preview makes (and a run makes before the send) grew by these two.
const LIVE_READS = [`GET ${P.userInfo}`, `GET ${P.whitelist}`, `GET ${P.riskDefense}`, `GET ${P.awemeList}`, `GET ${P.suggestedBudget}`, `POST ${P.roiSuggestion}`];
const liveFlags = (over = {}) => {
    const merged = { '--aweme': AWEME, '--budget': '300.5', '--roi': '2.5', '--qcpx': 'off', ...over };
    return Object.entries(merged).flatMap(([k, v]) => (v === null ? [] : [k, v]));
};
const goPause = makeGoPause(cmd, 'plan-create-uni-live');
const nobidFlags = (over = {}) => liveFlags({ '--mode': 'nobid', '--roi': null, '--daily-hours': '6', ...over });
const nobidState = (over = {}) => fresh({ whitelist: { hitLiveNobidAllowList: true }, ...over });
const NOBID_READS = [`GET ${P.userInfo}`, `GET ${P.whitelist}`, `GET ${P.riskDefense}`, `GET ${P.awemeList}`, `GET ${P.suggestedBudget}`, `GET ${P.suggestedEstimate}`];
const strip = (o) => JSON.parse(JSON.stringify(o));

// -- the reference: the page's transformers written out again, with an independent immutable merge --------------------------------------------------------------------
function refMerge(a, b) {
    if (b === undefined) return a;
    if (b === null || typeof b !== 'object') return b;
    if (Array.isArray(b)) {
        const base = Array.isArray(a) ? a.slice() : [];
        b.forEach((x, i) => { base[i] = i in base ? refMerge(base[i], x) : refMerge(undefined, x); });
        return base;
    }
    const base = a !== null && typeof a === 'object' && !Array.isArray(a) ? { ...a } : {};
    for (const k of Object.keys(b)) base[k] = k in base ? refMerge(base[k], b[k]) : (b[k] === undefined ? undefined : refMerge(undefined, b[k]));
    return base;
}
function reference(d) {
    const parts = [];
    // live-r2-create-order (returned as it is: no aavid, no cA)
    parts.push({
        marGoal: 2, campaignScene: 0, campaignType: 1, autoManageCmd: { adlabMode: 1, enableAutoManage: true },
        deliveryCmds: [{ createCreativeInfo: { creativeType: 2, creativeSetting: { iesCoreUserId: d.userId, creativeSource: d.nickName, enableComment: true } }, deliveryStrategyCmd: { deepExternalAction: 326 } }],
        orderChannel: 1,
        orderSourceTag: { Platform: 1, Category: 0, Content: '/uni-creation/live', Name: '', CreateTemplate: 0, Extension: { SelfCreateAdTrace: JSON.stringify({ aavid: d.aavid }), isFromRoi2: undefined } },
    });
    parts.push({ orderName: d.name });
    parts.push({ UTMParams: { Campaign: '', Medium: '', Source: '', Term: '', Content: '', Id: '' } });
    parts.push({ extra: { boundUserID: [d.userId] }, deliveryCmds: [{ promotionObjectCmd: { iesCoreUserId: d.userId }, createCreativeInfo: { creativeSetting: { iesCoreUserId: d.userId } } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { deepExternalAction: 326 } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { smartBidType: 0 } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { overallROICostItems: [] } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { budget: d.budgetUnits, budgetMode: 0 } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { ecpRoi2Goal: Number(d.roi) } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { deepExternalAction: 576 } }] }); // ROI type, 控成本
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { scheduleType: d.schedule.scheduleType, startTime: d.schedule.startDate ? String(d.schedule.startDate) : undefined, endTime: d.schedule.endDate ? String(d.schedule.endDate) : undefined } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { QCPXMode: d.qcpx } }] });
    parts.push({ autoManageCmd: { enableSmartSelectMaterial: d.materialTypes.includes(2) }, deliveryCmds: [{ createCreativeInfo: { enableSelfSelectMaterial: d.materialTypes.includes(3) } }] });
    parts.push({ deliveryCmds: [{ createCreativeInfo: { proceduralCreative: { videoMaterial: [], imageMaterial: [], titleMaterial: [], roomMaterial: { anchor: { ID: d.userId } } } } }] });
    parts.push({ deliveryCmds: [{ createCreativeInfo: { creativeSetting: { hideInAweme: true } } }] });
    parts.push({ autoManageCmd: { enableAigcCreative: d.aigc } });
    return strip(parts.reduce((acc, x) => refMerge(acc, x), {}));
}
const decisions = (over = {}) => ({
    aavid: AAVID, userId: AWEME, nickName: NICK, name: '2026-10-01_直播全域投放_09:00:00', budgetUnits: '30050000', roi: 2.5, qcpx: 2, aigc: true, materialTypes: [1],
    schedule: { scheduleType: 1, startDate: null, endDate: null }, ...over,
});
const build = (d) => buildUniLiveBody({ aavid: d.aavid, aweme: { userId: d.userId, nickName: d.nickName }, name: d.name, budgetUnits: d.budgetUnits, roi: d.roi, schedule: d.schedule, qcpx: d.qcpx, aigc: d.aigc, materialTypes: d.materialTypes });

test('the builder equals the reference transcription of the live page\'s transformers over a matrix of decisions', () => {
    const matrix = [
        decisions(), decisions({ aigc: false }), decisions({ qcpx: 1 }), decisions({ materialTypes: [1, 2] }), decisions({ materialTypes: [1, 2, 3] }), decisions({ nickName: '' }),
        decisions({ budgetUnits: '30000000', roi: 0.01 }), decisions({ budgetUnits: '99999999999000', roi: 10000 }),
        decisions({ schedule: { scheduleType: 2, startDate: 1790816400, endDate: 1791420000 } }),
    ];
    for (const d of matrix) assert.deepEqual(strip(build(d).body), reference(d), JSON.stringify(d).slice(0, 100));
});

test('the live body has the page\'s shape: NO aavid in the body (the request layer puts it in the query), an orderChannel and an orderSourceTag, the ROI type\'s 净成交ROI over the base\'s 整体支付ROI, no product keys', () => {
    const { body } = build(decisions());
    const wire = strip(body);
    assert.equal(Object.hasOwn(wire, 'aavid'), false);
    assert.deepEqual(Object.keys(wire), ['marGoal', 'campaignScene', 'campaignType', 'autoManageCmd', 'deliveryCmds', 'orderChannel', 'orderSourceTag', 'orderName', 'UTMParams', 'extra']);
    assert.equal(wire.marGoal, 2);
    assert.equal(wire.orderChannel, 1);
    assert.deepEqual(wire.orderSourceTag, { Platform: 1, Category: 0, Content: '/uni-creation/live', Name: '', CreateTemplate: 0, Extension: { SelfCreateAdTrace: `{"aavid":"${AAVID}"}` } });
    assert.equal(wire.deliveryCmds.length, 1);
    const cmdBody = wire.deliveryCmds[0];
    assert.equal(cmdBody.deliveryStrategyCmd.deepExternalAction, 576, 'the ROI type field is merged after the base (326) and the deep-conversion field, and it wins');
    assert.deepEqual(Object.keys(cmdBody.deliveryStrategyCmd), ['deepExternalAction', 'smartBidType', 'overallROICostItems', 'budget', 'budgetMode', 'ecpRoi2Goal', 'scheduleType', 'QCPXMode']);
    assert.equal(Object.hasOwn(cmdBody.deliveryStrategyCmd, 'dailyDeliverySeconds'), false, '每日投放时长 is a 放量 field (display none for 控成本)');
    assert.deepEqual(cmdBody.promotionObjectCmd, { iesCoreUserId: AWEME });
    assert.deepEqual(cmdBody.createCreativeInfo.creativeSetting, { iesCoreUserId: AWEME, creativeSource: NICK, enableComment: true, hideInAweme: true });
    assert.equal(cmdBody.createCreativeInfo.creativeType, 2);
    assert.equal(cmdBody.createCreativeInfo.enableSelfSelectMaterial, false);
    assert.deepEqual(cmdBody.createCreativeInfo.proceduralCreative, { videoMaterial: [], imageMaterial: [], titleMaterial: [], roomMaterial: { anchor: { ID: AWEME } } });
    assert.equal(wire.autoManageCmd.enableSmartSelectMaterial, false);
    assert.equal(wire.autoManageCmd.enableAigcCreative, true);
    assert.equal(Object.hasOwn(wire.autoManageCmd, 'enableStarCreative'), false, 'the star block is not in this page\'s layout for an ordinary account');
});

test('the fragments come in the order the page runs its transformers: the three form-level ones, then the fields in layout order', () => {
    assert.deepEqual(build(decisions()).fragments.map((f) => f.transformer), [
        'live-r2-create-order', 'OrderNameAutoGenTransformerForNormal', 'GetUTMTransformer', 'AwemeInfoTransformer', 'CreateOrderForUniPromLive (deepExternalAction)', 'SmartBidTypeTransformer',
        'CreateOrderForUniPromLive (overallROICostItems)', 'CreateOrder (budget)', 'CreateOrder (roi2 goal)', 'CreateOrderForUniPromLive (ROI type)', 'CreateOrder (schedule)', 'QcpxCreateOrder',
        'MaterialTypeCreateOrderForUniPromLive', 'CreateOrderForUniPromLive (MaterialInfo)', 'HideInAwemeCreateOrder', 'EnableAigcCreativeCreateOrderForUniPromLive',
    ]);
    assert.throws(() => buildUniLiveBody({ ...decisions(), aweme: { userId: AWEME, nickName: NICK }, bid: 'nobid' }), /has no ROI goal/);
    assert.throws(() => buildUniLiveBody({ aavid: AAVID, aweme: { userId: AWEME, nickName: NICK }, name: 'n', budgetUnits: '1', roi: null, schedule: { scheduleType: 1 }, qcpx: 2, aigc: true, materialTypes: [1] }), /needs its ROI goal/);
});

test('liveOrderName is the page\'s "<YYYY-MM-DD>_直播全域投放_<HH:mm:ss>" on Beijing time — across midnight, a month end and the year end', () => {
    assert.equal(liveOrderName(Date.UTC(2026, 9, 1, 1, 0, 0)), '2026-10-01_直播全域投放_09:00:00');
    assert.equal(liveOrderName(Date.UTC(2026, 9, 1, 16, 0, 0)), '2026-10-02_直播全域投放_00:00:00', '16:00 UTC is midnight in Beijing');
    assert.equal(liveOrderName(Date.UTC(2026, 9, 1, 15, 59, 59)), '2026-10-01_直播全域投放_23:59:59');
    assert.equal(liveOrderName(Date.UTC(2026, 11, 31, 16, 30, 5)), '2027-01-01_直播全域投放_00:30:05');
    assert.equal(liveOrderName(Date.UTC(2026, 1, 28, 16, 0, 0)), '2026-03-01_直播全域投放_00:00:00');
    assert.equal(liveOrderName(0), '1970-01-01_直播全域投放_08:00:00');
    for (const bad of [-1, 1.5, NaN, '1', undefined]) assert.throws(() => liveOrderName(bad), /whole number of milliseconds/);
});

test('liveAwemeIneligibleReason follows the page\'s rule for 推直播间 (module 47489) branch by branch, with the page\'s words', () => {
    const row = (over = {}) => ({ userId: AWEME, anchorLimitInfo: { isAnchorLivePermissionLimit: false }, uniPromApplyInfo: { applyType: 0, canControl: false, hasApplied: false }, uniPromLimitInfo: { isRoi2GroupCreated: false, isOverallMarketingAdCreated: false }, ...over });
    assert.equal(liveAwemeIneligibleReason(row()), null);
    assert.match(liveAwemeIneligibleReason(null), /暂无可投抖音号，不可进行直播全域投放/);
    assert.match(liveAwemeIneligibleReason(row({ userId: '' })), /暂无可投抖音号/);
    assert.match(liveAwemeIneligibleReason(row({ anchorLimitInfo: { isAnchorLivePermissionLimit: true } })), /暂无直播带货权限，该权限不等同于橱窗带货权限/);
    for (const applyType of [1, 2]) for (const hasApplied of [true, false]) {
        assert.match(liveAwemeIneligibleReason(row({ uniPromApplyInfo: { applyType, canControl: false, hasApplied } })), /暂无该抖音号直播全域投放权限，不可进行直播全域投放/);
    }
    assert.match(liveAwemeIneligibleReason(row({ uniPromApplyInfo: { applyType: 0, canControl: true, hasApplied: false } })), /已授权给其他账户/);
    assert.match(liveAwemeIneligibleReason(row({ uniPromLimitInfo: { isOverallMarketingAdCreated: true, isRoi2GroupCreated: false } })), /已经投放了直播乘方计划/);
    assert.match(liveAwemeIneligibleReason(row({ uniPromLimitInfo: { isOverallMarketingAdCreated: false, isRoi2GroupCreated: true } })), /已存在直播全域投放/);
    // the order of the page's checks: an apply block beats a limit; both limits at once say the 乘方 plan first
    assert.match(liveAwemeIneligibleReason(row({ uniPromApplyInfo: { applyType: 1 }, uniPromLimitInfo: { isRoi2GroupCreated: true } })), /暂无该抖音号直播全域投放权限/);
    assert.match(liveAwemeIneligibleReason(row({ uniPromLimitInfo: { isOverallMarketingAdCreated: true, isRoi2GroupCreated: true } })), /乘方/);
    assert.equal(liveAwemeIneligibleReason(row({ uniPromApplyInfo: undefined, uniPromLimitInfo: undefined, anchorLimitInfo: undefined })), null);
    const modes = (tc, noBid) => row({ uniPromLimitInfo: { isRoi2GroupCreated: tc || noBid, isOverallMarketingAdCreated: false, tc: { isLimitEffective: tc }, noBid: { isLimitEffective: noBid } } });
    assert.equal(liveAwemeIneligibleReason(modes(true, false), 'nobid'), null, 'an existing CUSTOM does not block NO_BID');
    assert.equal(liveAwemeIneligibleReason(modes(false, true), 'custom'), null, 'an existing NO_BID does not block CUSTOM');
    assert.match(liveAwemeIneligibleReason(modes(true, false), 'custom'), /已存在直播全域投放/);
    assert.match(liveAwemeIneligibleReason(modes(false, true), 'nobid'), /已存在直播全域放量投放/);
    assert.equal(liveAwemeIneligibleReason(modes(false, false), 'nobid'), null);
});

test('defaultAigcLive: true, except a 合作达人 (3), a 合作达人-直播 (5) and a 官方 account that is not the create-aweme kind', () => {
    const d = (over) => defaultAigcLive({ authTypes: [1], highestAuthType: 5, ...over });
    assert.equal(d({}), true);
    assert.equal(d({ authTypes: [2] }), true);
    assert.equal(d({ authTypes: [3] }), false);
    assert.equal(d({ authTypes: [5] }), false);
    assert.equal(d({ authTypes: [4] }), true, 'the single-video cooperator is only excluded on the 推商品 page');
    assert.equal(d({ authTypes: [1], highestAuthType: 2 }), false);
    assert.equal(d({ authTypes: [2], highestAuthType: 2 }), true);
    assert.equal(d({ bid: 'nobid' }), false, 'the live page forces AIGC off for NO_BID');
    assert.equal(d({ authTypes: undefined }), true);
    assert.deepEqual(LIVE_MATERIAL_TYPES, { liveRoom: 1, smartSelect: 2, selfSelect: 3 });
});

// ---------------------------------------------------------------------------------------------------------------------
// NO_BID: current live-page transformers, estimate, per-mode uniqueness and the same write/read-back safety base

test('NO_BID preview builds the live page request: smartBidType 7, text daily seconds, estimate, DEA 326, no ROI, AIGC false; preview writes nothing', async () => {
    const r = await go(nobidFlags(), nobidState());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, NOBID_READS);
    assert.equal(r.json().executed, false);
    assert.equal(r.json().overall, 'PREVIEW');
    assert.equal(r.json().summary.overall, 'PREVIEW');
    assert.equal(item(r).outcome, 'PREVIEW');
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().plan.bid, 'nobid');
    assert.equal(r.json().plan.smartBidTypeName, 'NO_BID');
    assert.equal(r.json().plan.budgetYuan, '300.5');
    assert.equal(r.json().plan.dailyHours, '6');
    assert.equal(r.json().plan.dailyDeliverySeconds, 21600);
    const body = r.json().bodyPreview;
    const strategy = body.deliveryCmds[0].deliveryStrategyCmd;
    assert.equal(strategy.smartBidType, 7);
    assert.equal(strategy.dailyDeliverySeconds, '21600');
    assert.equal(strategy.deepExternalAction, 326);
    assert.equal(Object.hasOwn(strategy, 'ecpRoi2Goal'), false);
    assert.equal(Object.hasOwn(strategy, 'externalAction'), false, '169 belongs to the suggestion query, not the live create body');
    assert.deepEqual(body.deliveryCmds[0].deliveryExtra, {
        roi2IsShowEstimate: true, roi2MinEstimateConvert: '8', roi2EstimateConvert: '14', estimateRoi2Goal: 2.4, minEstimateRoi2Goal: 1.8,
    });
    assert.equal(body.autoManageCmd.enableAigcCreative, false);
    assert.equal(r.json().reads.roiSuggestion.asked, false);
    assert.equal(r.factory.sent.filter((s) => s.path === P.roiSuggestion).length, 0);
    assert.equal(r.factory.sent.filter((s) => s.path === P.suggestedBudget)[0].query.smartBidType, '7');
    assert.match(r.json().warnings.join('\n'), /real NO_BID detail|real detail that omits/);
    closedAll(r);
});

test('NO_BID fake execute sends once and independently reads back NO_BID, budget and daily seconds as VERIFIED_SUCCESS; DEA 576 is preserved when that is the page default', async () => {
    const state = nobidState({ whitelist: { hitLiveNobidAllowList: true, uni_net_roi_nobid_adv: true } });
    const r = await go([...nobidFlags(), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(writes(r).length, 1);
    const body = JSON.parse(writes(r)[0].body);
    assert.equal(body.deliveryCmds[0].deliveryStrategyCmd.deepExternalAction, 576);
    const checks = expectationsOf(requestOf({ aweme: AWEME, mode: 'nobid', budget: '300.5', 'daily-hours': '6', qcpx: 'off' }), { aigc: false, deepExternalAction: 576 });
    const wanted = Object.fromEntries(checks.map((c) => [c.field, c.desired]));
    assert.equal(wanted.smartBidType, 7);
    assert.equal(wanted.smartBidTypeName, 'NO_BID');
    assert.equal(wanted.budget, '30050000');
    assert.equal(wanted.dailyDeliverySeconds, 21600);
    assert.equal(wanted.ecpRoi2Goal, undefined);
    assert.equal(wanted.deepExternalAction, 576);
    closedAll(r);
});

test('NO_BID --pause-after-create works in the fake platform: create then one pause, both rows verified, no ROI suggestion', async () => {
    const r = await goPause([...nobidFlags(), '--execute', '--pause-after-create'], nobidState());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(r.json().platformWrites, 2);
    assert.equal(r.state.opBodies.length, 1);
    assert.equal(r.state.opBodies[0].optType, 2);
    assert.equal(r.state.plans[PLAN_ID].adDetailInfo.adOptType, 1);
    assert.equal(r.factory.sent.filter((s) => s.path === P.roiSuggestion).length, 0);
    assert.equal(r.factory.sent.filter((s) => s.path === OP_PATH).length, 1);
});

test('same aweme uniqueness is per delivery mode: CUSTOM and NO_BID coexist, a second plan of either same mode is blocked', async () => {
    const limits = (tc, noBid) => ({ isRoi2GroupCreated: tc || noBid, isOverallMarketingAdCreated: false, tc: { isLimitEffective: tc }, noBid: { isLimitEffective: noBid } });
    const stateWith = (tc, noBid) => nobidState({ awemesLive: [awemeLiveRow({ uniPromLimitInfo: limits(tc, noBid) })] });
    const cross = await go(nobidFlags(), stateWith(true, false));
    assert.equal(item(cross).blocked, false, cross.err);
    assert.equal(cross.json().bodyPreview.deliveryCmds[0].deliveryStrategyCmd.smartBidType, 7);
    const customAgainstNobid = await go(liveFlags(), stateWith(false, true));
    assert.equal(item(customAgainstNobid).blocked, false, customAgainstNobid.err);
    for (const [argv, state, words] of [
        [nobidFlags(), stateWith(false, true), /已存在直播全域放量投放/],
        [liveFlags(), stateWith(true, false), /已存在直播全域投放/],
    ]) {
        const r = await go([...argv, '--execute'], state);
        assert.equal(r.code, 1);
        assert.equal(item(r).notSent, true);
        assert.match(item(r).detail, words);
        assert.deepEqual(writes(r), []);
    }
});

// ---------------------------------------------------------------------------------------------------------------------

test('a preview READS (account facts, the 抖音号 list of 推直播间, the suggested budget and the ROI suggestion) and writes nothing: no create POST, platformWrites 0, exit 0, the request in the result with the account hidden everywhere', async () => {
    const r = await go(liveFlags(), fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, LIVE_READS);
    assert.equal(r.factory.sent.find((s) => s.path === P.awemeList).query.marGoal, '2');
    assert.deepEqual(writes(r), []);
    const res = r.json();
    assert.equal(res.command, 'plan-create-uni-live');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.match(item(r).desiredValue, /^\d{4}-\d{2}-\d{2}_直播全域投放_\d{2}:\d{2}:\d{2}$/);
    assert.equal(item(r).desiredValue, res.plan.name);
    assert.equal(item(r).outcome, 'PREVIEW');
    assert.equal(res.request.path, P.create);
    assert.equal(res.request.body.deliveryCmds[0].deliveryStrategyCmd.ecpRoi2Goal, 2.5);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(Object.hasOwn(res.bodyPreview, 'aavid'), false);
    assert.equal(res.bodyPreview.orderSourceTag.Extension.SelfCreateAdTrace, '{"aavid":"<aavid>"}', 'the account inside the trace text is hidden too');
    assert.doesNotMatch(r.out, new RegExp(AAVID));
    assert.match(r.err, /evidence grade B/);
    noSecrets(r);
    closedAll(r);
});

test('a real create, with the identity check first: identity, the reads, ONE create POST, the read-back by the adId in the answer — VERIFIED_SUCCESS, the way back, no restore', async () => {
    const r = await go([...liveFlags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`, ...LIVE_READS, `GET ${P.riskDefense}`, CREATE, DETAIL]);
    assert.equal(writes(r).length, 1);
    assert.equal(r.factory.ledger.filter((l) => l.purpose === 'write').length, 1);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(res.created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.deepEqual(res.restore, [], 'a create is not undone by writing the other way');
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.deepEqual(res.wayBack, { pause: `qianchuan plan-switch --id ${PLAN_ID} --to off`, delete: null, note: 'plan-delete supports product plans only; pause this live plan or manage it in the page' });
    assert.equal(res.transport.identity.verdict, 'MATCH');
    noSecrets(r);
    closedAll(r);
});

test('FIDELITY: the create request is exactly what the page\'s transformers merge — the wire text with the run\'s own name, query aavid + gfversion, no aavid in the body, a valid qc-auth over that text', async () => {
    const r = await go([...liveFlags(), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [s] = writes(r);
    const sent = JSON.parse(s.body);
    assert.match(sent.orderName, /^\d{4}-\d{2}-\d{2}_直播全域投放_\d{2}:\d{2}:\d{2}$/);
    // the name is the run's clock, on Beijing time: within a minute of now
    const [date, , time] = sent.orderName.split('_');
    const at = Date.parse(`${date}T${time}+08:00`);
    assert.ok(Math.abs(at - Date.now()) < 60_000, sent.orderName);
    const expected = reference(decisions({ name: sent.orderName, qcpx: 1, nickName: NICK }));
    assert.equal(s.body, JSON.stringify(expected), 'the literal wire text of the page\'s merged body');
    assert.equal(s.method, 'POST');
    assert.equal(s.path, P.create);
    assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION });
    const headers = Object.fromEntries(s.headers);
    assert.deepEqual(s.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    const signed = [headers['qc-key'], [s.body, 'POST', P.create, headers['qc-date']].join('M#N'), headers['qc-key']].join('X&Y').toUpperCase();
    assert.equal(headers['qc-auth'], crypto.createHash('md5').update(signed).digest('hex'));
    closedAll(r);
});

test('another login than the expected shop: exit 79 and NOTHING else is sent', async () => {
    const r = await go([...liveFlags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh({ shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`]);
    assert.deepEqual(r.state.bodies, []);
    closedAll(r);
});

const BLOCKED = [
    ['the 抖音号 is not among the account\'s', { awemesLive: [awemeLiveRow({ userId: AWEME2, awemeUserInfo: { id: AWEME2, name: 'n', uniqueId: 'u', showId: 's', shortId: 'h' } })] }, /抖音号不在本账户绑定的抖音号里/],
    ['no live permission', { awemesLive: [awemeLiveRow({ anchorLimitInfo: { isAnchorLivePermissionLimit: true, anchorLimit: { anchorLimitStatus: 2, reason: '', anchorScoreStatus: 1, anchorScoreType: 1 } } })] }, /暂无直播带货权限，该权限不等同于橱窗带货权限/],
    ['an apply is pending', { awemesLive: [awemeLiveRow({ uniPromApplyInfo: { applyType: 1, canApply: true, canControl: false, hasApplied: true, hasAuthorized: false } })] }, /暂无该抖音号直播全域投放权限，不可进行直播全域投放/],
    ['controlled by another account', { awemesLive: [awemeLiveRow({ uniPromApplyInfo: { applyType: 0, canApply: false, canControl: true, hasApplied: false, hasAuthorized: false } })] }, /已授权给其他账户/],
    ['it already has a 直播全域投放 plan', { awemesLive: [awemeLiveRow({ uniPromLimitInfo: { isRoi2GroupCreated: true, isOverallMarketingAdCreated: false, tc: { isLimitEffective: false }, noBid: { isLimitEffective: false } } })] }, /该抖音号已存在直播全域投放/],
    ['it already has a 直播乘方 plan', { awemesLive: [awemeLiveRow({ uniPromLimitInfo: { isRoi2GroupCreated: false, isOverallMarketingAdCreated: true, tc: { isLimitEffective: false }, noBid: { isLimitEffective: false } } })] }, /已经投放了直播乘方计划/],
    ['the account has the star-material block', { whitelist: { inFrozenStarWhiteList: true } }, /千川星选素材.*没有建模/],
];

test('what the page\'s own rules block: FAILED with the page\'s words and NOTHING sent in a run; a preview shows the same words, no request, exit 0', async () => {
    for (const [why, over, words] of BLOCKED) {
        const pre = await go(liveFlags(), fresh(over));
        assert.equal(pre.code, 0, `${why}: ${pre.err}`);
        assert.equal(item(pre).blocked, true, why);
        assert.match(item(pre).detail, words, why);
        assert.equal(pre.json().request, undefined, why);
        const run = await go([...liveFlags(), '--execute'], fresh(over));
        assert.equal(run.code, 1, why);
        assert.equal(item(run).outcome, 'FAILED', why);
        assert.equal(item(run).notSent, true, why);
        assert.match(item(run).detail, words, why);
        assert.deepEqual(writes(run), [], why);
        assert.equal(run.json().platformWrites, 0, why);
        closedAll(pre);
        closedAll(run);
    }
});

const runWith = (write, extra = [], over = {}) => go([...liveFlags(), '--execute', ...extra], fresh({ write, ...over }));

test('the platform refuses: FAILED with its own words, ONE write; there is no lookup by name for a live plan (its list request has not been captured), so nothing is read after', async () => {
    const r = await runWith('refuse');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /status_code 40001 — 日预算不满足要求/);
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(writes(r).length, 1);
    assert.equal(r.seen.at(-1), CREATE, 'nothing was read after the refusal');
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost, empty, or names no adId: INDETERMINATE stays — nothing can be looked up for a live plan, the detail says so, exit 1, one write, never sent again', async () => {
    for (const mode of ['lost', 'lost-nothing', 'empty', 'noid', 'noid-lost']) {
        const r = await runWith(mode);
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'INDETERMINATE', mode);
        assert.match(item(r).detail, /re-read did not return this target/, mode);
        assert.equal(writes(r).length, 1, mode);
        assert.equal(r.seen.at(-1), CREATE, mode);
        assert.equal(r.json().created, null, mode);
        closedAll(r);
    }
});

test('an answer with only an orderId is a success by the page\'s rule but names no plan to read: ACCEPTED_UNVERIFIED, the orderId reported', async () => {
    const r = await runWith('orderonly');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.json().created, { adId: null, orderId: ORDER_ID });
    assert.equal(r.json().wayBack, null, 'no adId, so no command to print for the plan');
});

test('the platform accepts and stored something else: ACCEPTED_UNVERIFIED with the fields that differ; the plan is not yet visible to the read-back: ACCEPTED_UNVERIFIED, never VERIFIED', async () => {
    const r = await runWith('ignored-budget');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /budget: requested 30050000, read 1/);
    const lag = await runWith('ok', [], { detailLag: true });
    assert.equal(item(lag).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(lag).detail, /verification read failed: .*no plan detail/);
    assert.equal(lag.code, 1);
});

test('a wall: INDETERMINATE, no read-back, exit 76; the login gone: exit 77; the page could not start the request: FAILED notSent, nothing written', async () => {
    const wall = await runWith('wall');
    assert.equal(wall.code, 76);
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), CREATE);
    const login = await runWith('login');
    assert.equal(login.code, 77);
    const notSent = await runWith('notsent');
    assert.equal(item(notSent).outcome, 'FAILED');
    assert.equal(item(notSent).notSent, true);
    assert.equal(notSent.json().platformWrites, 0);
    for (const r of [wall, login, notSent]) closedAll(r);
});

test('the decisions reach the body: --qcpx on/off, --start/--end in Unix seconds, --aigc off, the material types by the whitelist flag, a 合作达人 account defaults AIGC to false', async () => {
    const on = await go([...liveFlags({ '--qcpx': 'on' }), '--execute'], fresh());
    assert.equal(JSON.parse(writes(on)[0].body).deliveryCmds[0].deliveryStrategyCmd.QCPXMode, 2);
    assert.equal(item(on).outcome, 'VERIFIED_SUCCESS');
    const timed = await go([...liveFlags({ '--start': '2026-10-01 09:00', '--end': '2026-10-08 23:59' }), '--execute'], fresh());
    const strategy = JSON.parse(writes(timed)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.deepEqual([strategy.scheduleType, strategy.startTime, strategy.endTime], [2, String(Date.UTC(2026, 9, 1, 1, 0) / 1000), String(Date.UTC(2026, 9, 8, 15, 59) / 1000)]);
    assert.equal(item(timed).outcome, 'VERIFIED_SUCCESS');
    const off = await go([...liveFlags(), '--aigc', 'off', '--execute'], fresh());
    assert.equal(JSON.parse(writes(off)[0].body).autoManageCmd.enableAigcCreative, false);
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS');
    const smart = await go([...liveFlags(), '--execute'], fresh({ whitelist: { default_open_material_type: true } }));
    assert.equal(JSON.parse(writes(smart)[0].body).autoManageCmd.enableSmartSelectMaterial, true);
    assert.equal(smart.json().reads.accountFacts.defaultOpenMaterialType, true);
    const coop = await go([...liveFlags(), '--execute'], fresh({ awemesLive: [awemeLiveRow({ authTypes: [5] })] }));
    assert.equal(JSON.parse(writes(coop)[0].body).autoManageCmd.enableAigcCreative, false);
    // AIGC is sent whatever the account's feature flag says: this page has no such flag
    const noFlag = await go([...liveFlags(), '--execute'], fresh({ abParams: {} }));
    assert.equal(JSON.parse(writes(noFlag)[0].body).autoManageCmd.enableAigcCreative, true);
});

test('the read-back holds the platform to every decision, field by field', () => {
    const req = requestOf({ aweme: AWEME, budget: '300.5', roi: '2.5', qcpx: 'off' });
    const good = { marGoal: 2, budget: '30050000', budgetMode: 0, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, scheduleType: 1, qcpxMode: 1, awemeUserIds: [AWEME], enableAigcCreative: true };
    const checks = expectationsOf(req, { aigc: true });
    assert.deepEqual(checks.map((c) => c.field), ['marGoal', 'budget', 'budgetMode', 'smartBidType', 'ecpRoi2Goal', 'deepExternalAction', 'scheduleType', 'qcpxMode', 'aweme', 'enableAigcCreative']);
    assert.deepEqual(checks.filter((c) => !c.matches(good)).map((c) => c.field), []);
    for (const [over, field] of [[{ marGoal: 1 }, 'marGoal'], [{ budget: '30050001' }, 'budget'], [{ smartBidType: 7 }, 'smartBidType'], [{ ecpRoi2Goal: 3 }, 'ecpRoi2Goal'], [{ deepExternalAction: 326 }, 'deepExternalAction'],
        [{ qcpxMode: 2 }, 'qcpxMode'], [{ awemeUserIds: [AWEME2] }, 'aweme'], [{ enableAigcCreative: false }, 'enableAigcCreative'], [{ scheduleType: 2 }, 'scheduleType']]) {
        assert.deepEqual(checks.filter((c) => !c.matches({ ...good, ...over })).map((c) => c.field), [field], field);
    }
    for (const c of checks.filter((x) => x.field !== 'aweme')) assert.equal(c.matches({ ...good, [c.field]: null }), false, c.field);
});

// ---------------------------------------------------------------------------------------------------------------------

const USAGE = [
    ['no aweme', liveFlags({ '--aweme': null }), /missing: --aweme/],
    ['no budget', liveFlags({ '--budget': null }), /missing: --budget/],
    ['no roi', liveFlags({ '--roi': null }), /missing: --roi/],
    ['NO_BID without daily hours', nobidFlags({ '--daily-hours': null }), /missing: --daily-hours/],
    ['NO_BID with an ROI', nobidFlags({ '--roi': '2.5' }), /--roi is not accepted with --mode nobid/],
    ['NO_BID with an explicitly empty ROI', nobidFlags({ '--roi': '' }), /--roi is not accepted with --mode nobid/],
    ['CUSTOM with daily hours', liveFlags({ '--daily-hours': '6' }), /--daily-hours is only accepted with --mode nobid/],
    ['an invalid mode', liveFlags({ '--mode': 'other' }), /--mode must be custom/],
    ['NO_BID hours below the range', nobidFlags({ '--daily-hours': '0' }), /between 0.5 and 24 hours/],
    ['NO_BID hours above the range', nobidFlags({ '--daily-hours': '24.5' }), /between 0.5 and 24 hours/],
    ['NO_BID hours off the step', nobidFlags({ '--daily-hours': '6.25' }), /multiple of 0.5 hours/],
    ['no qcpx', liveFlags({ '--qcpx': null }), /missing: --qcpx/],
    ['an aweme that is not an id', liveFlags({ '--aweme': 'abc' }), /--aweme: "abc" is not an id/],
    ['two awemes', liveFlags({ '--aweme': `${AWEME},${AWEME2}` }), /at most 1/],
    ['a budget below the minimum', liveFlags({ '--budget': '299.99' }), /budget must be between 300/],
    ['a budget in exponent form', liveFlags({ '--budget': '1e3' }), /plain decimal number/],
    ['a roi above the range', liveFlags({ '--roi': '10001' }), /ROI goal must be between/],
    ['a qcpx that is neither', liveFlags({ '--qcpx': 'maybe' }), /--qcpx must be on or off/],
    ['an aigc that is neither', liveFlags({ '--aigc': 'on' }), /--aigc must be auto or off/],
    ['a start without an end', liveFlags({ '--start': '2026-10-01' }), /both a start and an end/],
    ['an end before the start', liveFlags({ '--start': '2026-10-02', '--end': '2026-10-01' }), /after the start/],
    ['an account that is not digits', [...liveFlags(), '--aavid', 'abc'], /--aavid must be digits/],
    ['a plan flag the page has no field for (a name)', [...liveFlags(), '--name', 'x'], /./],
    ['a product', [...liveFlags(), '--product', '1'], /./],
    ['a bid type', [...liveFlags(), '--bid', 'nobid'], /./],
];

test('usage errors come before a transport exists: exit 2, nothing made, nothing sent (the page has no name, product or bid field for 推直播间, so those flags are unknown)', async () => {
    for (const [why, argv, words] of USAGE) {
        const r = await go(argv, fresh());
        assert.equal(r.code, 2, why);
        assert.match(r.err, words, why);
        assert.equal(r.factory.made, 0, `${why}: no transport was made`);
        assert.deepEqual(r.seen, [], why);
    }
    const http = await go([...liveFlags(), '--transport', 'http', '--execute'], fresh());
    assert.equal(http.code, 2);
    assert.match(http.err, /--transport http is not available for this write command/);
    assert.equal(http.factory.made, 0);
});

const fileOf = (content) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-create-live-')), 'plan.json');
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};
const target = (over = {}) => ({ aweme: AWEME, budget: '300.5', roi: '2.5', qcpx: 'off', ...over });

test('a plan file is the plan: the same request as the flags (but for the run\'s clock in the name), the note is kept; it is checked strictly before anything is opened', async () => {
    const viaFile = await go(['--agreement', fileOf({ targets: [target({ note: '直播测试', budget: 300.5, roi: 2.5 })] }), '--execute'], fresh());
    assert.equal(viaFile.code, 0, viaFile.err);
    assert.equal(viaFile.json().plan.note, '直播测试');
    const viaFlags = await go([...liveFlags(), '--execute'], fresh());
    const strip2 = (s) => s.replace(/"orderName":"[^"]*"/, '"orderName":"-"');
    assert.equal(strip2(writes(viaFile)[0].body), strip2(writes(viaFlags)[0].body));
    const bad = [
        ['two targets', { targets: [target(), target()] }, /exactly one target/],
        ['an unknown key (a name)', { targets: [target({ name: 'x' })] }, /unknown key\(s\): name/],
        ['a numeric aweme', { targets: [target({ aweme: 9200000000000011 })] }, /"aweme" must be text/],
        ['a boolean budget', { targets: [target({ budget: true })] }, /"budget" must be a number or text/],
    ];
    for (const [why, content, words] of bad) {
        const r = await go(['--agreement', fileOf(content)], fresh());
        assert.equal(r.code, 2, why);
        assert.match(r.err, words, why);
        assert.equal(r.factory.made, 0, why);
    }
    const twice = await go(['--agreement', fileOf(`{"targets":[{"aweme":"${AWEME}","aweme":"${AWEME2}","budget":"300","roi":"2","qcpx":"off"}]}`)], fresh());
    assert.match(twice.err, /names the key "aweme" twice/);
    const clash = await go(['--agreement', fileOf({ targets: [target()] }), '--budget', '400'], fresh());
    assert.match(clash.err, /not both \(also given: --budget\)/);
    assert.equal(readLivePlanAgreement(fileOf({ targets: [target()] })).aweme, AWEME);
});

test('the page\'s own warning about what publishing does to the 抖音号\'s other live delivery: in the result (platformEffects), once on stderr for a run that sends, never for a blocked one, and in the help', async () => {
    const pre = await go(liveFlags(), fresh());
    const effects = pre.json().platformEffects;
    assert.equal(effects.length, 2);
    assert.match(effects[0], /确认后该抖音号的其他直播投放状态将会发生变更，部分可手动恢复/);
    assert.match(effects[0], /标准投放直播计划/);
    assert.match(effects[0], /小店随心推直播标准 & 全域订单/);
    assert.match(effects[0], /an ended 小店随心推 order cannot be resumed/);
    assert.match(effects[0], /running this command with --execute is that confirmation/);
    assert.deepEqual(effects, cmd.platformEffects());
    assert.doesNotMatch(pre.err, /小店随心推/);
    const run = await go([...liveFlags(), '--execute'], fresh());
    assert.equal((run.err.match(/Publishing a 推直播间 全域 plan changes/g) ?? []).length, 1, 'stated once');
    assert.deepEqual(run.json().platformEffects, effects);
    const blocked = await go([...liveFlags(), '--execute'], fresh({ awemesLive: [awemeLiveRow({ uniPromLimitInfo: { isRoi2GroupCreated: true, isOverallMarketingAdCreated: false, tc: { isLimitEffective: false }, noBid: { isLimitEffective: false } } })] }));
    assert.equal(blocked.code, 1);
    assert.doesNotMatch(blocked.err, /小店随心推/, 'a blocked run sends nothing');
    assert.match(cmd.help, /小店随心推 live orders are ended \(they cannot be resumed\)/);
    assert.match(cmd.help, /platformEffects/);
});

test('every kind of run closes every transport it made, and a read that breaks stops the run before any write', async () => {
    const runs = [
        await go(liveFlags(), fresh()), await go([...liveFlags(), '--execute'], fresh()), await go([...liveFlags(), '--execute'], fresh({ write: 'wall' })), await go([...liveFlags(), '--execute'], fresh({ write: 'lost' })),
        await go([...liveFlags(), '--execute'], fresh({ abParams: '{bad' })), await go([...liveFlags(), '--execute'], fresh({ awemesLive: [{ userId: AWEME }] })),
    ];
    assert.deepEqual(writes(runs[4]), []);
    assert.equal(runs[4].code, 1);
    assert.equal(runs[5].code, 1, 'the chosen row is checked in full');
    assert.deepEqual(writes(runs[5]), []);
    for (const r of runs) closedAll(r);
    assert.equal(NAME.length > 0, true);
});

test('the help says what the command is: the first line, every option, the evidence grade, the availability, the way back — and --help sends nothing', async () => {
    assert.match(cmd.help.split('\n')[0], /^dy qianchuan plan-create-uni-live — .+ \(WRITE: a preview unless --execute\)$/);
    for (const option of Object.keys(cmd.options)) assert.match(cmd.help, new RegExp(`--${option}\\b`), `--${option} is documented`);
    for (const words of [/evidence grade|Evidence: grade B/i, /not really executed|not really executed/, /never retried/, /plan-switch/, /plan-delete/, /cannot be undone/, /--transport http is refused/]) assert.match(cmd.help, words);
    const out = [];
    const code = await main(['qianchuan', 'plan-create-uni-live', '--help'], { stdout: { write: (x) => out.push(x) }, stderr: { write() {} }, env: {}, commands: { qianchuan: { 'plan-create-uni-live': cmd } }, makeTransport: () => { throw new Error('--help must not make a transport'); } });
    assert.equal(code, 0);
    assert.equal(out.join(''), cmd.help);
});

// ---------------------------------------------------------------------------------------------------------------------
// what the independent reviews of this command found (each test fails on the code as it was reviewed)

test('liveMaterialTypes: the live room, plus 智能优选 on an account with default_open_material_type — but a 合作达人-直播 抖音号 (authTypes contains 5) is the live room ALONE, whatever the whitelist says', () => {
    assert.equal(AUTH_TYPE_COOPERATOR_LIVE_ROOM, 5);
    const types = (authTypes, defaultOpenMaterialType) => liveMaterialTypes({ authTypes, defaultOpenMaterialType });
    assert.deepEqual(types([1], false), [1]);
    assert.deepEqual(types([1], true), [1, 2]);
    assert.deepEqual(types([2], true), [1, 2]);
    assert.deepEqual(types(undefined, true), [1, 2]);
    assert.deepEqual(types([], true), [1, 2]);
    assert.deepEqual(types([5], true), [1], 'the page\'s reaction to the 抖音号 runs after the create default and sets [LiveRoom]');
    assert.deepEqual(types([5], false), [1]);
    assert.deepEqual(types([1, 5], true), [1], 'authTypes CONTAINS 5, as the page tests it');
    assert.deepEqual(types([5, 3], true), [1]);
    assert.deepEqual(types([3], true), [1, 2], 'a 合作达人 (3) is not the live-room kind');
    assert.deepEqual(types([4], true), [1, 2]);
});

test('a 合作达人-直播 抖音号 is sent with the live room alone — enableSmartSelectMaterial false and no self selection — even on an account whose whitelist adds 智能优选; any other 抖音号 keeps it', async () => {
    const white = { whitelist: { default_open_material_type: true } };
    const plain = await go([...liveFlags(), '--execute'], fresh({ ...white, awemesLive: [awemeLiveRow({ authTypes: [1] })] }));
    assert.equal(JSON.parse(writes(plain)[0].body).autoManageCmd.enableSmartSelectMaterial, true);
    for (const authTypes of [[5], [1, 5], [5, 1], [3, 5]]) {
        const pre = await go(liveFlags(), fresh({ ...white, awemesLive: [awemeLiveRow({ authTypes })] }));
        assert.equal(pre.json().bodyPreview.autoManageCmd.enableSmartSelectMaterial, false, `preview ${JSON.stringify(authTypes)}`);
        const r = await go([...liveFlags(), '--execute'], fresh({ ...white, awemesLive: [awemeLiveRow({ authTypes })] }));
        assert.equal(r.code, 0, `${JSON.stringify(authTypes)}: ${r.err}`);
        const [w] = writes(r);
        const body = JSON.parse(w.body);
        assert.equal(body.autoManageCmd.enableSmartSelectMaterial, false, JSON.stringify(authTypes));
        assert.equal(body.deliveryCmds[0].createCreativeInfo.enableSelfSelectMaterial, false, JSON.stringify(authTypes));
        assert.equal(body.autoManageCmd.enableAigcCreative, false, 'the page\'s other rule for this 抖音号');
        // the whole request is what the page merges for the live room alone
        const name = body.orderName;
        assert.equal(w.body, JSON.stringify(reference(decisions({ name, qcpx: 1, aigc: false, materialTypes: [1] }))), JSON.stringify(authTypes));
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
        assert.equal(r.json().reads.accountFacts.defaultOpenMaterialType, true, 'the account still has the flag: it is the 抖音号 that overrides it');
    }
    // without the whitelist flag the live room was the only choice anyway
    const noFlag = await go([...liveFlags(), '--execute'], fresh({ awemesLive: [awemeLiveRow({ authTypes: [5] })] }));
    assert.equal(JSON.parse(writes(noFlag)[0].body).autoManageCmd.enableSmartSelectMaterial, false);
});

// -- both times of a STARTEND plan, and the name, are held to the platform's ---------------------------------------------------------------------------------------

const DATES = ['--start', '2026-10-01', '--end', '2026-10-07'];
const START = String(Date.UTC(2026, 8, 30, 16, 0, 0) / 1000);
const END = String(Date.UTC(2026, 9, 7, 15, 59, 59) / 1000);

test('the read-back of a STARTEND live plan holds the platform to BOTH times: a different start or end is listed by its own field name; a time the detail does not carry matches nothing', () => {
    const req = requestOf({ aweme: AWEME, budget: '300.5', roi: '2.5', qcpx: 'off', start: '2026-10-01', end: '2026-10-07' });
    assert.deepEqual([req.schedule.startDate, req.schedule.endDate], [Number(START), Number(END)]);
    const good = { marGoal: 2, budget: '30050000', budgetMode: 0, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, scheduleType: 2, qcpxMode: 1, awemeUserIds: [AWEME], enableAigcCreative: true, startTime: START, endTime: END };
    const checks = expectationsOf(req, { aigc: true });
    assert.deepEqual(checks.map((c) => c.field).slice(-2), ['startTime', 'endTime']);
    assert.deepEqual(checks.filter((c) => !c.matches(good)).map((c) => c.field), []);
    const differing = [
        [{ startTime: String(Number(START) + 1) }, 'startTime'], [{ startTime: String(Number(START) - 86400) }, 'startTime'], [{ startTime: null }, 'startTime'], [{ startTime: END }, 'startTime'],
        [{ endTime: String(Number(END) - 1) }, 'endTime'], [{ endTime: String(Number(END) + 1) }, 'endTime'], [{ endTime: null }, 'endTime'], [{ endTime: START }, 'endTime'],
    ];
    for (const [over, field] of differing) assert.deepEqual(checks.filter((c) => !c.matches({ ...good, ...over })).map((c) => c.field), [field], JSON.stringify(over));
    assert.deepEqual([checks.find((c) => c.field === 'startTime').desired, checks.find((c) => c.field === 'endTime').desired], [START, END]);
    assert.equal(checks.find((c) => c.field === 'startTime').observed({ ...good, startTime: '5' }), '5');
    // a long-running plan asks for no times at all
    assert.equal(expectationsOf(requestOf({ aweme: AWEME, budget: '300', roi: '2', qcpx: 'off' }), { aigc: true }).some((c) => c.field === 'startTime' || c.field === 'endTime'), false);
    // a list the detail did not carry has read nothing about the 抖音号: it matches nothing
    const aweme = checks.find((c) => c.field === 'aweme');
    assert.deepEqual([[AWEME], [], null, [AWEME, AWEME2]].map((ids) => aweme.matches({ ...good, awemeUserIds: ids })), [true, false, false, false]);
    assert.equal(aweme.observed({ ...good, awemeUserIds: null }), null);
});

test('a platform that stores another start or another end than asked is caught by the read-back: ACCEPTED_UNVERIFIED naming exactly that field, one write — and the same run, untouched, is VERIFIED with the end of the day', async () => {
    const good = await go([...liveFlags(), ...DATES, '--execute'], fresh());
    assert.equal(good.code, 0, good.err);
    assert.equal(item(good).outcome, 'VERIFIED_SUCCESS');
    const sent = JSON.parse(writes(good)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.deepEqual([sent.scheduleType, sent.startTime, sent.endTime], [2, START, END], 'a date alone as an end is 23:59:59 of the day, as the page\'s date picker stores it');
    const wrongStart = await go([...liveFlags(), ...DATES, '--execute'], fresh({ tamper: (d) => { d.adDetailInfo.startTime = String(Number(START) + 86400); } }));
    assert.equal(wrongStart.code, 1);
    assert.equal(item(wrongStart).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(wrongStart).detail, new RegExp(`startTime: requested ${START}, read ${Number(START) + 86400}`));
    assert.doesNotMatch(item(wrongStart).detail, /endTime:/);
    const wrongEnd = await go([...liveFlags(), ...DATES, '--execute'], fresh({ tamper: (d) => { d.adDetailInfo.endTime = String(Number(END) - 86399); } }));
    assert.equal(item(wrongEnd).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(wrongEnd).detail, new RegExp(`endTime: requested ${END}, read ${Number(END) - 86399}`));
    assert.doesNotMatch(item(wrongEnd).detail, /startTime:/);
    for (const r of [wrongStart, wrongEnd]) assert.equal(writes(r).length, 1);
});

test('a live plan the platform stores under another NAME than the one asked, every other field as asked: the name is the primary check — ACCEPTED_UNVERIFIED with the stored name; the same run untouched is VERIFIED', async () => {
    const ok = await runWith('ok');
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(ok).observedValue, ok.json().plan.name);
    const r = await runWith('ok', [], { tamper: (d) => { d.adDetailInfo.name = '别的名字'; } });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows 别的名字, not the requested \d{4}-\d{2}-\d{2}_直播全域投放_\d{2}:\d{2}:\d{2}/);
    assert.equal(item(r).observedValue, '别的名字');
    assert.equal(writes(r).length, 1);
});

// -- a detail that does not carry the 抖音号, an orderId that lost its digits --------------------------------------------------------------------------------------------

test('a detail without the 抖音号 list is not a match: ACCEPTED_UNVERIFIED and "read null" (nothing was read, which is not a plan with none) — never VERIFIED', async () => {
    const noBound = await runWith('ok', [], { tamper: (d) => { delete d.boundUser; } });
    assert.equal(noBound.code, 1);
    assert.equal(item(noBound).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noBound).detail, /aweme: requested .*, read null/);
    const bad = await runWith('ok', [], { tamper: (d) => { d.boundUser = { userId: AWEME }; } });
    assert.equal(item(bad).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(bad).detail, /verification read failed: .*"boundUser" is an object, not a list/);
});

test('the 抖音号 row as the page reads it (boundUser[0].id, no userId): the created live plan is VERIFIED_SUCCESS; userId wins when a row carries both; a row with neither is still an unreadable detail (audit P1-D3)', async () => {
    const pageShape = await runWith('ok', [], { tamper: (d) => { d.boundUser = d.boundUser.map((b) => ({ id: b.userId, name: '测试号' })); } });
    assert.equal(pageShape.code, 0);
    assert.equal(item(pageShape).outcome, 'VERIFIED_SUCCESS');
    assert.equal(writes(pageShape).length, 1);
    // userId first: a row whose `id` is another number is read by its userId, as the 推商品 rows always were
    const both = await runWith('ok', [], { tamper: (d) => { d.boundUser = d.boundUser.map((b) => ({ userId: b.userId, id: AWEME2 })); } });
    assert.equal(item(both).outcome, 'VERIFIED_SUCCESS');
    // only `id`, and it is another 抖音号: read, and not a match
    const other = await runWith('ok', [], { tamper: (d) => { d.boundUser = [{ id: AWEME2 }]; } });
    assert.equal(item(other).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(other).detail, /aweme: requested /);
    const neither = await runWith('ok', [], { tamper: (d) => { d.boundUser = [{ name: '测试号' }]; } });
    assert.equal(item(neither).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(neither).detail, /verification read failed: .*boundUser\[0\]\.userId is missing, not an id/);
});

test('an exact adId with an orderId above 2^53 is a good answer for a live plan too: VERIFIED_SUCCESS; an answer with only such an orderId names no plan to read — ACCEPTED_UNVERIFIED and the run says there is no way back to print', async () => {
    const r = await runWith('bigorder');
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().created, { adId: SAFE_ID, orderId: null, orderIdUnreadable: true });
    assert.deepEqual(r.json().wayBack, { pause: `qianchuan plan-switch --id ${SAFE_ID} --to off`, delete: null, note: 'plan-delete supports product plans only; pause this live plan or manage it in the page' });
    assert.doesNotMatch(r.err, /named an orderId but no plan id/);
    const only = await runWith('bigorderonly');
    assert.equal(only.code, 1);
    assert.equal(item(only).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(only.json().created, { adId: null, orderId: null, orderIdUnreadable: true });
    assert.equal(only.json().wayBack, null);
    assert.match(only.err, /note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 推直播间 plan table before pausing or deleting it/);
    const readable = await runWith('orderonly');
    assert.match(readable.err, /named an orderId but no plan id/);
});

// -- --end, the account in the result, the words of the help --------------------------------------------------------------------------------------------------------

test('--end as a date alone is the END OF THAT DAY (23:59:59 Beijing time), a start is its first second, a time is sent as given; the end day may be the start day', async () => {
    const one = await go([...liveFlags({ '--start': '2026-10-07', '--end': '2026-10-07' }), '--execute'], fresh());
    assert.equal(one.code, 0, one.err);
    const s1 = JSON.parse(writes(one)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.deepEqual([s1.startTime, s1.endTime], [String(Date.UTC(2026, 9, 6, 16, 0, 0) / 1000), String(Date.UTC(2026, 9, 7, 15, 59, 59) / 1000)]);
    const timed = await go([...liveFlags({ '--start': '2026-10-01 09:00', '--end': '2026-10-07 18:30' }), '--execute'], fresh());
    const s2 = JSON.parse(writes(timed)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.deepEqual([s2.startTime, s2.endTime], [String(Date.UTC(2026, 9, 1, 1, 0) / 1000), String(Date.UTC(2026, 9, 7, 10, 30) / 1000)]);
});

test('a short or odd --aavid cannot cost the result of a write that was sent: the create goes out once, the result is printed, and the account is hidden as a whole value (also inside the trace text) only', async () => {
    for (const aavid of ['7', '0', '1', '576']) {
        const r = await go([...liveFlags(), '--execute', '--aavid', aavid], fresh({ aavid }));
        assert.equal(r.code, 0, `${aavid}: ${r.err}`);
        assert.equal(writes(r).length, 1, aavid);
        const res = r.json();
        assert.equal(res.bodyPreview.orderSourceTag.Extension.SelfCreateAdTrace, '{"aavid":"<aavid>"}', aavid);
        assert.equal(res.bodyPreview.deliveryCmds[0].deliveryStrategyCmd.budget, '30050000', `${aavid}: numbers that contain the digits are untouched`);
        assert.equal(res.bodyPreview.deliveryCmds[0].deliveryStrategyCmd.deepExternalAction, 576, aavid);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', aavid);
        closedAll(r);
    }
});

test('what a person reading a run live needs comes BEFORE the create is sent: the evidence grade and the page\'s dialog about the 抖音号\'s other live delivery are on stderr when the create POST reaches the platform', async () => {
    const r = await goRec([...liveFlags(), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.atWrite.length, 1);
    assert.match(r.atWrite[0], /note: evidence grade B for this request/);
    assert.match(r.atWrite[0], /确认后该抖音号的其他直播投放状态将会发生变更，部分可手动恢复/);
    assert.match(r.atWrite[0], /an ended 小店随心推 order cannot be resumed/);
    assert.equal((r.err.match(/Publishing a 推直播间 全域 plan changes/g) ?? []).length, 1, 'stated once');
    const pre = await goRec(liveFlags(), fresh());
    assert.deepEqual(pre.atWrite, []);
    assert.doesNotMatch(pre.err, /小店随心推/);
    const blocked = await goRec([...liveFlags(), '--execute'], fresh({ awemesLive: [awemeLiveRow({ uniPromLimitInfo: { isRoi2GroupCreated: true, isOverallMarketingAdCreated: false, tc: { isLimitEffective: false }, noBid: { isLimitEffective: false } } })] }));
    assert.deepEqual(blocked.atWrite, []);
});

test('the help names the goal the command sets — 净成交ROI目标 (ROI type 576), as the page titles it — and not 整体支付ROI目标 (326); the end-day rule, and the material rule of a 合作达人-直播 抖音号', () => {
    const roiLine = cmd.help.split('\n').filter((l) => /^  --roi /.test(l) || /^ {23}a different goal/.test(l)).join(' ');
    assert.match(roiLine, /--roi <n>\s+净成交ROI目标/);
    assert.match(roiLine, /the ROI type sent is 净成交ROI \(576\)/);
    assert.match(roiLine, /this is not the 整体支付ROI目标,\s+a different goal that this command does not offer/);
    assert.doesNotMatch(cmd.help, /--roi <n>\s+整体支付ROI目标/);
    assert.match(cmd.help, /an END IS 23:59:59 of that day/);
    assert.match(cmd.help, /The latest end day is 2038-01-01/);
    assert.match(cmd.help, /except for a 合作达人-直播 抖音号, where the page allows the live\s+room alone/);
});
