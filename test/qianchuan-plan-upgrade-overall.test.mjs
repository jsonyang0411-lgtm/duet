import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runInterruptHooks, interruptRegistry } from '../src/interrupt.mjs';
import * as planUpgrade from '../src/commands/qianchuan/plan-upgrade-overall.mjs';
import * as C from './qianchuan-plan-convert-helpers.mjs';

// The write `qianchuan plan-upgrade-overall`: a 全域 · 控成本 plan becomes a 商品乘方 plan IN PLACE — the page's 升级乘方 dialog (PMC index~25.4f1d3a60.js `ek` @76281): ONE request to
// update_uni_promotion_roi with { ID, value, AdlabScene: 1, DeepExternalAction: 576, OverallROICostItems }, the items from the read the dialog makes first (get_overall_marketing_upgrade_ad),
// never from the detail. The fake platform (qianchuan-plan-convert-helpers.mjs) answers only in the shapes the page's code reads or the live reads of 2026-10-09 showed. Every id and number is made up.

const {
    A, B, AAVID, GFVERSION, OTHER_SHOP, SHOP, DETAIL_PATH, ROI_PATH, UPGRADE_INFO_PATH, WHITELIST_PATH, convertPlan, overallPlan, convertFresh, conversionWrites, assertSignedPost, item, noSecrets,
} = C;
const go = C.makeGo(planUpgrade, 'plan-upgrade-overall');
const DETAIL = `GET ${DETAIL_PATH}`;
const WHITELIST = `GET ${WHITELIST_PATH}`;
const INFO = `GET ${UPGRADE_INFO_PATH}`;
const WRITE = `POST ${ROI_PATH}`;
const WL = { ...C.DEFAULT_WHITELIST, hitLiveNobidAllowList: true, pmc_overall_list_v2: true };
const fresh = (write = 'ok', plans = { [A]: convertPlan() }, extra = {}) => convertFresh(write, plans, { whitelist: WL, ...extra });
const body = (value = 2.5, items = [3, 4], id = A) => `{"UpdateRoi2Infos":[{"ID":"${id}","value":${value},"AdlabScene":1,"DeepExternalAction":576,"OverallROICostItems":${JSON.stringify(items)}}]}`;
const writeBody = (r) => {
    const w = conversionWrites(r);
    assert.equal(w.length, 1, 'one conversion request');
    return w[0].body;
};
const notes = (r) => (r.json().notes ?? []).join(' | ');

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// a preview

test('a preview reads the plan, the whitelist and the upgrade info (three GETs), writes nothing, and shows the exact request with the items and where they came from', async () => {
    const r = await go(['--id', A], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [DETAIL, WHITELIST, INFO]);
    assert.deepEqual(conversionWrites(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.command, 'plan-upgrade-overall');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['uni', 'overall', 'PREVIEW']);
    assert.match(item(r).detail, /a run sends ONE update_uni_promotion_roi request that upgrades this plan in place \(AdlabScene 1, goal 2\.5, cost items 3,4 from the platform's get_overall_marketing_upgrade_ad\); it does not start the plan/);
    assert.deepEqual(res.request, { method: 'POST', path: ROI_PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: JSON.parse(body()) });
    assert.deepEqual(res.requested, [{ id: A, scene: 'overall', adlabScene: 1, roi: '2.5', value: 2.5, goalFrom: 'the plan\'s own goal', deepExternalAction: 576, overallRoiCostItems: [3, 4] }]);
    assert.deepEqual(res.upgradeInfo, {
        asked: true, request: `GET ${UPGRADE_INFO_PATH}?MarGoal=1&AdID=${A}`, found: true, mapEntries: 1, items: [3, 4], marGoal: 1, smartBidType: 0, isUniPromShop: false, isUniPromShopMultiAweme: false,
    });
    assert.deepEqual(res.account, { inOverallMarketingWhiteList: true, hitCommissionFreeUpgrade: true, pmc_overall_list_v2: true });
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false, 'seenOnTheWire means a native-UI request capture, which does not exist; it does not say whether the tool sent the request (it did, on 2026-10-10: the basis says so)');
    assert.match(res.evidence.basis, /升级乘方 dialog \(uni-pmc index~25\.4f1d3a60\.js `ek` @76281,.*there is no native UI request capture of it \(grade B: the page code is the provenance of the body\), and the platform accepted and applied it on 2026-10-10 — three runs on tool-made 全域 · 控成本 test plans, each VERIFIED_SUCCESS \(docs\/VALIDATION\.md section 44\): the answer was not asynchronous \(taskId "0", one result\), the platform did not start the plan, and the plan moved from the four 全域 views into the 乘方 table; not seen: the effects on other plans and on 小店随心推 orders, an upgrade of a plan that is ON, of a 放量, 全店托管 or 推直播间 plan/s);
    assert.doesNotMatch(res.evidence.basis, /no answer of this write has been captured|has not executed it against the platform/, 'the answer was seen on 2026-10-10 and the tool has executed it');
    assert.equal(res.startsPausedPlan, false);
    assert.match(res.wayBack, /qianchuan plan-downgrade-uni --id 1000000000000000001 --roi <净成交ROI目标> --from overall/);
    assert.deepEqual(res.restore, []);
    assert.match(notes(r), /does NOT start a plan/);
    assert.match(notes(r), /a paused plan stays paused/);
    assert.deepEqual(res.state.map((s) => [s.id, s.scene, s.adlabScene, s.switch, s.smartBidType, s.kind, s.deleted, s.roi, s.costItems]), [[A, 'uni', 0, 'off', 0, 'product', false, '2.5', []]]);
    noSecrets(r);
});

test('the info read is the dialog\'s: MarGoal then AdID then the account, as the captured request has it; the whitelist read carries the account alone', async () => {
    const state = fresh();
    const r = await go(['--id', A], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.infoQueries, [{ MarGoal: '1', AdID: A, aavid: AAVID, gfversion: GFVERSION }]);
    assert.deepEqual(Object.keys(state.infoQueries[0]), ['MarGoal', 'AdID', 'aavid', 'gfversion']);
    assert.deepEqual(state.whitelistQueries, [{ aavid: AAVID }]);
});

test('the platformEffects say what the page\'s second confirm says — the long variant for an account with hitLiveNobidAllowList — and what this tool cannot read; the short variant without it', async () => {
    const long = await go(['--id', A], fresh());
    const text = long.json().platformEffects.join(' | ');
    assert.match(text, /为保证投放的唯一性，温馨提示您/);
    assert.match(text, /乘方投放时，受到互斥影响的放量投放-全域投放计划、标准投放计划将会暂停（如有）。同时小店随心推订单将被终止，终止后不可恢复。/);
    assert.match(text, /cannot read which plans the platform pauses .*nor the 小店随心推 orders it ends/);
    assert.match(text, /历史数据与模型积累完整同步迁移/);
    assert.match(text, /the plan is then listed by qianchuan uni-campaigns --scene overall and no longer by the four 全域 views \(observed on 2026-10-10, docs\/VALIDATION\.md section 44: it appeared in the 乘方 table and was gone from the 全域 views; the switch back put it back\)/);
    assert.doesNotMatch(text, /an inference, not observed/, 'the listing change was seen on 2026-10-10');
    const short = await go(['--id', A], fresh('ok', { [A]: convertPlan() }, { whitelist: { ...C.DEFAULT_WHITELIST } }));
    const shortText = short.json().platformEffects.join(' | ');
    assert.match(shortText, /乘方投放时，受到互斥影响标准投放计划将会暂停（如有）。同时小店随心推订单将被终止，终止后不可恢复。/);
    assert.doesNotMatch(shortText, /放量投放-全域投放计划/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// a run

test('upgrade a plan for real, with the identity check first: identity, plan, whitelist, upgrade info, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, the plan stays paused, nothing else moved', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--from', 'uni', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', DETAIL, WHITELIST, INFO, DETAIL, WRITE, DETAIL]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'request', 'request', 'write', 'request']);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'overall');
    assert.match(item(r).detail, /Checked unchanged: name, budget, budgetMode, budgetModeView, smartBidType, adOptType, scheduleType, startSeconds, endSeconds/);
    assert.match(item(r).detail, /Expected change also observed: modifyTime: 1789500000 -> 1789500999/);
    assert.equal(state.plans[A].scene, 1);
    assert.deepEqual(state.plans[A].overallRoiCostItems, [3, 4]);
    assert.equal(state.plans[A].adOptType, 1, 'the plan is still paused');
    assert.deepEqual(res.readBack, { scene: 'overall', adlabScene: 1, roi: '2.5', overallRoiCostItems: [3, 4], itemsAsSent: true, switchBefore: 'off', switchAfter: 'off' });
    assert.deepEqual(res.restore, []);
    assert.equal(res.anomalies, undefined, 'nothing the run could not account for');
    assert.equal(res.sentAsDescribed, true, 'the request that left is the one that was previewed');
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(res.answer.results, 1);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the dialog\'s request — method, path, signed headers, query, the one element with ID, value, AdlabScene, DeepExternalAction, OverallROICostItems in that order', async () => {
    const r = await go(['--id', A, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = conversionWrites(r);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, ROI_PATH);
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, body());
    const sent = JSON.parse(w.body);
    assert.deepEqual(Object.keys(sent), ['UpdateRoi2Infos']);
    assert.equal(sent.UpdateRoi2Infos.length, 1);
    assert.deepEqual(Object.keys(sent.UpdateRoi2Infos[0]), ['ID', 'value', 'AdlabScene', 'DeepExternalAction', 'OverallROICostItems']);
    assert.equal(typeof sent.UpdateRoi2Infos[0].ID, 'string');
    assert.equal(typeof sent.UpdateRoi2Infos[0].value, 'number');
    assert.equal(sent.aavid, undefined, 'the account is in the query only');
    assert.equal(sent.OptType, undefined, 'the single-plan dialog sends no OptType (the batch form does)');
    assert.equal(sent.ForceAsync, undefined);
    const named = await go(['--id', A, '--execute', '--aavid', C.OTHER_AAVID], fresh());
    assert.deepEqual(conversionWrites(named)[0].query, { aavid: C.OTHER_AAVID, gfversion: GFVERSION });
});

test('THE ITEMS come from the platform\'s upgrade info — never from the detail, never a default: the detail\'s own list is ignored, an order is made ascending, the entry\'s [2, 3, 4] goes as it is', async () => {
    for (const [detailItems, infoItems, sent] of [[[], [4, 3], [3, 4]], [[1, 2], [3, 4], [3, 4]], [[], [2, 3, 4], [2, 3, 4]], [[3, 4], [4], [4]], [[], [1], [1]]]) {
        const r = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ overallRoiCostItems: detailItems, upgradeItems: infoItems }) }));
        assert.equal(r.code, 0, `${JSON.stringify(detailItems)} ${JSON.stringify(infoItems)}: ${r.err}`);
        assert.equal(writeBody(r), body(2.5, sent), JSON.stringify([detailItems, infoItems]));
    }
});

test('--roi is the goal the plan should have after the upgrade (a number, as typed); without it the plan\'s own goal is kept — read from the detail as a number or as a plain decimal text', async () => {
    for (const [roi, value] of [['3.25', 3.25], ['3', 3], ['0.01', 0.01], ['9999.99', 9999.99], ['12.3', 12.3]]) {
        const state = fresh();
        const r = await go(['--id', A, '--roi', roi, '--execute'], state);
        assert.equal(r.code, 0, `${roi}: ${r.err}`);
        assert.equal(writeBody(r), body(value), roi);
        assert.equal(state.plans[A].ecpRoi2Goal, value);
        assert.equal(r.json().requested[0].goalFrom, '--roi');
        assert.equal(r.json().readBack.roi, String(value));
    }
    const own = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ ecpRoi2Goal: '3.60' }) }));
    assert.equal(own.code, 0, own.err);
    assert.equal(writeBody(own), body(3.6));
    const many = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ ecpRoi2Goal: 2.555 }) }));
    assert.equal(writeBody(many), body(2.555), 'the page sends the plan\'s own goal as it is; it checks nothing of its decimals');
});

test('a goal the plan carries with more digits than a JSON number holds cannot be kept as it is: BLOCKED unless --roi names one', async () => {
    const r = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ ecpRoi2Goal: '12345678901234567890.5' }) }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the plan's ROI goal \(<digits>\.5\) cannot be written exactly as a JSON number; name the goal with --roi/, 'the base masks a run of six or more digits in the words of a block');
    assert.deepEqual(conversionWrites(r), []);
    const given = await go(['--id', A, '--roi', '2.8', '--execute'], fresh('ok', { [A]: convertPlan({ ecpRoi2Goal: '12345678901234567890.5' }) }));
    assert.equal(given.code, 0, given.err);
});

test('a twin that is not a 乘方 plan does not stop the upgrade — a 控成本 plan\'s brother is its 放量 plan (scene 0), and the page greys the button only for scene 1', async () => {
    for (const brother of [{ adId: B, adlabScene: 0 }, {}, { adId: B }, null]) {
        const r = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ brother }) }));
        assert.equal(r.code, 0, `${JSON.stringify(brother)}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    }
});

test('the goal of a plan that has none (or 0) cannot be kept: the plan is BLOCKED unless --roi names one; --roi works for it', async () => {
    for (const goal of [null, undefined, 0, '0', '0.00']) {
        const r = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ ecpRoi2Goal: goal }) }));
        assert.equal(r.code, 1, `${goal}`);
        assert.equal(item(r).outcome, 'FAILED');
        assert.match(item(r).detail, goal === null || goal === undefined ? /carries no ecpRoi2Goal/ : /ROI goal of 0/);
        assert.match(item(r).detail, /请填写ROI目标/);
        assert.deepEqual(conversionWrites(r), []);
        const given = await go(['--id', A, '--roi', '2.8', '--execute'], fresh('ok', { [A]: convertPlan({ ecpRoi2Goal: goal }) }));
        assert.equal(given.code, 0, `${goal}: ${given.err}`);
        assert.equal(writeBody(given), body(2.8));
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// what the page refuses, this tool refuses: blocks

const blockedBy = async (plan, pattern, { whitelist = WL, extra = {}, argv = [] } = {}) => {
    const state = fresh('ok', { [A]: plan }, { whitelist, ...extra });
    const r = await go(['--id', A, ...argv, '--execute'], state);
    assert.equal(r.code, 1, `${pattern}: ${r.err}`);
    assert.equal(item(r).outcome, 'FAILED', String(pattern));
    assert.equal(item(r).blocked, true);
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, pattern);
    assert.deepEqual(conversionWrites(r), [], 'nothing was sent');
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
    return r;
};

test('BLOCK: the account\'s whitelist lacks inOverallMarketingWhiteList (false, or absent) — the page shows no 升级乘方 entry; the platform\'s upgrade info is not even asked', async () => {
    for (const whitelist of [{ ...WL, inOverallMarketingWhiteList: false }, (() => { const w = { ...WL }; delete w.inOverallMarketingWhiteList; return w; })()]) {
        const r = await blockedBy(convertPlan(), /whitelist lacks inOverallMarketingWhiteList .*the page shows no 升级乘方 entry and no upgrade dialog/s, { whitelist });
        assert.deepEqual(r.seen, [DETAIL, WHITELIST], 'no upgrade-info read for a plan the page would not offer the dialog for');
        assert.deepEqual(r.json().upgradeInfo, { asked: false, why: 'the plan is blocked before this read' });
    }
});

test('BLOCK: a deleted plan, a 放量 plan (the page CREATES a new plan for it), a 推直播间 plan, a plan with no scene, with a scene that is neither 0 nor 1, with one it cannot read', async () => {
    await blockedBy(convertPlan(C.DELETED), /reads as deleted \(adDeliveryType 4\)/);
    await blockedBy(convertPlan({ smartBidType: 7 }), /not a 控成本 plan \(smartBidType 7\): the page upgrades a 放量 plan by CREATING a new 乘方 plan \(create_overall_order_for_nobid\), which this command does not do/);
    await blockedBy(convertPlan({ marGoal: 2 }), /is a 推直播间 plan \(marGoal 2\): the upgrade dialog was read for 推商品 plans/);
    await blockedBy(convertPlan({ scene: undefined }), /cannot be placed in the 全域 table \(its detail carries no adlabScene\)/);
    await blockedBy(convertPlan({ scene: 7 }), /cannot be placed in the 全域 table \(its detail says adlabScene 7, which is neither 0 \(全域\) nor 1 \(商品乘方\)\)/);
    const state = fresh();
    state.readBroken = (id) => { const d = C.convertDetailOf(id, state.plans[id]); d.data.adDetailInfo.autoManageCmd.adlabScene = 'secret-31'; return d; };
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /the plan's scene cannot be read \("autoManageCmd\.adlabScene" is text, not a whole number\)/);
    assert.ok(!r.out.includes('secret-31') && !r.err.includes('secret-31'));
});

test('BLOCK: a 乘方 twin (roi2BrotherAdInfo.adlabScene 1), the platform\'s edit lock (with its words, masked), an AnchorForbid limit, the platform\'s lock on the ROI goal', async () => {
    await blockedBy(convertPlan({ brother: { adId: B, adlabScene: 1 } }), /already has a 乘方 twin \(roi2BrotherAdInfo\.adlabScene 1: the page shows 该计划已升级为乘方\)/);
    const edit = await blockedBy(convertPlan({ editEditable: false, editMessage: '计划审核中 9300000000000001' }), /locks editing this plan \(operation\.editOperation\.editable false: 计划审核中 <digits>\).*disables the 升级乘方 button/s);
    assert.ok(!edit.err.includes('9300000000000001'));
    await blockedBy(convertPlan({ editEditable: false, editMessage: '' }), /locks editing this plan \(operation\.editOperation\.editable false, no reason given\)/);
    await blockedBy(convertPlan({ limits: [{ adLimitType: 1, reason: '抖音号被限制' }] }), /carries an AnchorForbid limit \(adLimits: 抖音号被限制\).*disables the 升级乘方 button/s);
    await blockedBy(convertPlan({ roiEditable: false, roiLockMessage: '目标锁定' }), /locks the ROI goal edit of this plan \(operation\.roi2GoalOperation\.editable false: 目标锁定\)/);
});

test('a detail that does NOT STATE the lock flags is read as the page reads it — `!get(…editable)`, so the 升级乘方 button is disabled: the plan is BLOCKED (no operation.editOperation, none of roi2GoalOperation, no operation at all, an object without a boolean, a null); the state block still shows null (unknown), not false', async () => {
    const without = (mutate) => {
        const state = fresh('ok', { [A]: convertPlan() });
        state.readBroken = (id) => { const d = C.convertDetailOf(id, state.plans[id]); mutate(d.data.adDetailInfo); return d; };
        return state;
    };
    const cases = [
        ['no editOperation', (info) => { delete info.operation.editOperation; }, /does not state operation\.editOperation\.editable.*disables the 升级乘方 button unless it reads true/s],
        ['an editOperation without a boolean', (info) => { info.operation.editOperation = { code: 0, msg: '' }; }, /does not state operation\.editOperation\.editable/],
        ['a null editOperation', (info) => { info.operation.editOperation = null; }, /does not state operation\.editOperation\.editable/],
        ['no roi2GoalOperation', (info) => { delete info.operation.roi2GoalOperation; }, /does not state operation\.roi2GoalOperation\.editable.*greys the 升级乘方 button unless it reads true/s],
        ['a roi2GoalOperation without a boolean', (info) => { info.operation.roi2GoalOperation = { msg: '' }; }, /does not state operation\.roi2GoalOperation\.editable/],
        ['no operation at all', (info) => { delete info.operation; }, /does not state operation\.editOperation\.editable/],
    ];
    for (const [what, mutate, pattern] of cases) {
        const state = without(mutate);
        const r = await go(['--id', A, '--execute'], state);
        assert.equal(r.code, 1, `${what}: ${r.err}`);
        assert.equal(item(r).outcome, 'FAILED', what);
        assert.equal(item(r).blocked, true, what);
        assert.match(item(r).detail, pattern, what);
        assert.deepEqual(conversionWrites(r), [], `${what}: nothing was sent`);
        assert.equal(r.json().platformWrites, 0, what);
        assert.deepEqual(r.seen, [DETAIL, WHITELIST], `${what}: a plan the page would not offer the dialog for is not asked about its upgrade info`);
        assert.notEqual(r.json().state[0].editable, false, `${what}: unknown is shown as unknown`);
    }
    const both = await go(['--id', A, '--execute'], without((info) => { delete info.operation; }));
    assert.deepEqual([both.json().state[0].editable, both.json().state[0].roiEditable], [null, null]);
    assert.match(item(both).detail, /editOperation\.editable.*roi2GoalOperation\.editable/s, 'both unstated locks are named');
    // the platform\'s words in a lock that is stated without a boolean are masked like every other
    const said = without((info) => { info.operation.editOperation = { msg: '计划审核中 9300000000000001' }; });
    const masked = await go(['--id', A, '--execute'], said);
    assert.match(item(masked).detail, /does not state operation\.editOperation\.editable.*计划审核中 <digits>/s);
    assert.ok(!masked.err.includes('9300000000000001') && !masked.out.includes('9300000000000001'));
    // both stated true: upgraded
    const stated = await go(['--id', A, '--execute'], fresh());
    assert.equal(stated.code, 0, stated.err);
    assert.deepEqual([stated.json().state[0].editable, stated.json().state[0].roiEditable], [true, true]);
    assert.equal(writeBody(stated), body());
});

test('THE WHITELIST FLAGS the result speaks of are read BEFORE the write: one that is neither true nor false stops the run with SCHEMA_MISMATCH after the plan and the whitelist were read — nothing written, nothing else asked, a preview too (the verdict is never lost to a flag read after the write)', async () => {
    for (const name of ['inOverallMarketingWhiteList', 'hitCommissionFreeUpgrade', 'hitLiveNobidAllowList', 'pmc_overall_list_v2']) {
        for (const execute of [false, true]) {
            const state = fresh('ok', { [A]: convertPlan() }, { whitelist: { ...WL, [name]: 1 } });
            const r = await go(['--id', A, ...(execute ? ['--execute'] : [])], state);
            assert.equal(r.code, 1, `${name} ${execute}: ${r.err}`);
            assert.match(r.err, new RegExp(`SCHEMA_MISMATCH.*"${name}" is a number, not a boolean`, 's'), `${name} ${execute}`);
            assert.deepEqual(r.seen, [DETAIL, WHITELIST], `${name} ${execute}: nothing was asked after the whitelist`);
            assert.deepEqual(r.factory.sent.filter((s) => s.method === 'POST'), [], `${name} ${execute}: no write left`);
            assert.equal(state.plans[A].scene, 0, `${name}: the plan is as it was`);
            assert.equal(r.out, '', `${name} ${execute}: no result was printed`);
        }
    }
    // a flag the run does not speak of is nobody\'s business: hitProductNobidAllowList is read for a plan of another kind only
    const unrelated = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan() }, { whitelist: { ...WL, hitProductNobidAllowList: 7, productNobidAllowBidType: 7 } }));
    assert.equal(unrelated.code, 0, unrelated.err);
    const live = await go(['--id', A], fresh('ok', { [A]: convertPlan({ marGoal: 2 }) }, { whitelist: { ...WL, hitProductNobidAllowList: 7 } }));
    assert.equal(live.code, 1);
    assert.match(live.err, /SCHEMA_MISMATCH.*"hitProductNobidAllowList" is a number, not a boolean/s, 'for a plan that is not a 推商品 plan the confirm text reads it');
});

test('BLOCK: a 全店托管 plan by the page\'s own test — the DETAIL names a shop (uniPromShopId; the dialog\'s `et` = kco): the shop flows of the upgrade were not read, whatever the upgrade info says', async () => {
    for (const infoMode of [undefined, 'shop']) {
        const r = await blockedBy(convertPlan({ shopId: '9500000000000001' }), /detail carries a uniPromShopId: a 全店托管 plan by the page's own test \(uni-pmc index~144\.5409ecb1\.js `M` @15586; the dialog's `et`, index~25\.4f1d3a60\.js @71912\).*sends nothing for it/s,
            { extra: infoMode === undefined ? {} : { upgradeInfoMode: infoMode } });
        assert.deepEqual(r.seen, [DETAIL, WHITELIST], `${infoMode}: blocked before the upgrade info is asked`);
    }
    // a multi flag alone is not a shop plan, and a plan that names no shop passes
    const multi = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ multi: true }) }));
    assert.equal(multi.code, 0, multi.err);
    const ok = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ shopId: '' }) }));
    assert.equal(ok.code, 0, ok.err);
});

test('BLOCK: cost items the platform names that the page\'s enumeration does not know (1 StarMaterial, 2 AllianceCostRatio, 3 BaseAdFee, 4 NoCommission) — nothing is sent that cannot be named; the items the platform gave are in the reason; every item of the enumeration passes', async () => {
    for (const items of [[0], [5], [-1, 9], [3, 5], [4, 3, 99]]) {
        const sorted = [...items].sort((a, b) => a - b);
        const r = await blockedBy(convertPlan({ upgradeItems: items }), /items \(.*\) are not all in the page's enumeration of cost items \(1 StarMaterial, 2 AllianceCostRatio, 3 BaseAdFee, 4 NoCommission; uni-pmc index~142 @48386\).*sends nothing it cannot name/s);
        assert.match(item(r).detail, new RegExp(`items \\(${sorted.join(',')}\\)`), JSON.stringify(items));
        assert.deepEqual(r.json().upgradeInfo.items, sorted, 'the answer is reported as it was (ascending, as the info reader makes it)');
    }
    for (const items of [[1], [2], [3], [4], [3, 4], [1, 3, 4], [1, 2, 3, 4]]) {
        const r = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ upgradeItems: items }) }));
        assert.equal(r.code, 0, `${items}: ${r.err}`);
        assert.equal(writeBody(r), body(2.5, items), JSON.stringify(items));
    }
});

test('a plan that reads DELETED after the write (adDeliveryType 4) is not VERIFIED, whatever else reads as asked: ACCEPTED_UNVERIFIED (exit 1) naming the field — the delivery state may move, being deleted is not a move the upgrade means', async () => {
    const state = fresh('deletes');
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /1 other field\(s\) this request also set read differently — adDeliveryType: requested a plan that is not deleted, read deleted \(4\)/);
    assert.equal(r.json().readBack.adlabScene, 1);
    assert.equal(conversionWrites(r).length, 1, 'one write: nothing is undone by this command');
    const moved = await go(['--id', A, '--execute'], fresh('redelivers'));
    assert.equal(moved.code, 0, moved.err);
    assert.equal(item(moved).outcome, 'VERIFIED_SUCCESS', 'a delivery state that moves to another state than deleted is expected');
    assert.match(item(moved).detail, /Expected change also observed: .*adDeliveryType: 5 -> 12/);
});

test('BLOCK: the platform\'s upgrade info says no — an EMPTY map (as a 乘方 plan\'s read answered), only another plan\'s entry, an entry without items or with an empty list, a shop plan, a multi-抖音号 shop plan, a 放量 plan, a 推直播间 plan', async () => {
    const cases = [
        ['empty', /answered an EMPTY map for this plan \(the same answer a 乘方 plan gets\): nothing to upgrade, and nothing is sent/],
        ['noentry', /answered 1 entry, none of them this plan's: nothing to upgrade/],
        ['noitems', /entry for this plan carries no overallRoiCostItems: the dialog stops there \(系统异常，请刷新重试\)/],
        ['emptyitems', /entry for this plan carries no overallRoiCostItems: the dialog stops there/],
        ['shop', /says the plan is a 全店托管 plan \(isUniPromShop true\)/],
        ['multi', /says isUniPromShopMultiAweme true/],
        ['nobid', /says smartBidType 7 \(not 控成本\)/],
        ['live', /says marGoal 2 \(not 推商品\)/],
    ];
    for (const [mode, pattern] of cases) {
        const r = await blockedBy(convertPlan(), pattern, { extra: { upgradeInfoMode: mode } });
        assert.deepEqual(r.seen, [DETAIL, WHITELIST, INFO], mode);
        assert.equal(r.json().upgradeInfo.asked, true);
    }
    // a plan with no upgrade items at all (the entry is absent from the map)
    await blockedBy(convertPlan({ upgradeItems: undefined }), /answered an EMPTY map/);
});

test('an upgrade-info answer that is an error, a wall, not an object map, an entry of another shape or about another plan stops the run: nothing is written, the platform\'s words are kept', async () => {
    for (const [mode, code, pattern] of [['error', 1, /升级信息服务繁忙/], ['wall', 76, /RISK_CONTROL|wall|429/i], ['garbled', 1, /overallMarketingUpgradeAdMap.*not an object/], ['nodata', 1, /"data" is missing/], ['badadid', 1, /about another plan/],
        ['badflag', 1, /isUniPromShop" is a string, not true\/false/], ['texts', 1, /not a whole number/]]) {
        const state = fresh('ok', { [A]: convertPlan() }, { upgradeInfoMode: mode });
        const r = await go(['--id', A, '--execute'], state);
        assert.equal(r.code, code, `${mode}: ${r.err}`);
        assert.deepEqual(conversionWrites(r), [], mode);
        assert.match(r.err + r.out, pattern, mode);
    }
});

test('a 乘方 plan is already what is asked: NO_CHANGE_NEEDED (nothing sent, the info is not asked), also with --roi — which is then not compared (a note says use plan-roi); a deleted 乘方 plan is FAILED', async () => {
    const plans = () => ({ [A]: overallPlan() });
    const r = await go(['--id', A, '--execute'], fresh('ok', plans()));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(r.seen, [DETAIL, WHITELIST]);
    assert.deepEqual(conversionWrites(r), []);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().request, undefined);
    assert.deepEqual(r.json().upgradeInfo, { asked: false, why: 'the plan is a 乘方 plan already' });
    const withRoi = await go(['--id', A, '--roi', '3', '--execute'], fresh('ok', plans()));
    assert.equal(withRoi.code, 0, withRoi.err);
    assert.equal(item(withRoi).outcome, 'NO_CHANGE_NEEDED');
    assert.match(notes(withRoi), /plan 1000000000000000001 is a 乘方 plan already and reads the ROI goal 2\.5, not the 3 asked with --roi: this command changes the scene only — use qianchuan plan-roi to change the goal/);
    const same = await go(['--id', A, '--roi', '2.50', '--execute'], fresh('ok', plans()));
    assert.doesNotMatch(notes(same), /not the 2\.5 asked/);
    const deleted = await go(['--id', A, '--execute'], fresh('ok', { [A]: overallPlan(C.DELETED) }));
    assert.equal(deleted.code, 1);
    assert.equal(item(deleted).outcome, 'FAILED');
    assert.match(item(deleted).detail, /reads as deleted/);
});

test('the goal of a 乘方 plan is nobody\'s business when nothing is to be written: a goal that is missing, 0 or not a plain number does not stop NO_CHANGE_NEEDED (without --roi); with --roi it is only compared when it reads as a number', async () => {
    for (const [what, over] of [['missing', { ecpRoi2Goal: null }], ['zero', { ecpRoi2Goal: '0' }], ['text', { ecpRoi2Goal: 'abc' }], ['a list', { ecpRoi2Goal: [1] }]]) {
        const r = await go(['--id', A, '--execute'], fresh('ok', { [A]: overallPlan(over) }));
        assert.equal(r.code, 0, `${what}: ${r.err}`);
        assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED', what);
        assert.deepEqual(conversionWrites(r), [], what);
        assert.doesNotMatch(notes(r), /asked with --roi/, what);
    }
    // a 乘方 plan without a goal and --roi: nothing to compare, and still nothing sent
    const missing = await go(['--id', A, '--roi', '3', '--execute'], fresh('ok', { [A]: overallPlan({ ecpRoi2Goal: null }) }));
    assert.equal(missing.code, 0, missing.err);
    assert.equal(item(missing).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(conversionWrites(missing), []);
    // ... and a goal that is not a plain decimal is nobody's business either when --roi is given: it is not compared (the note is made only for a goal that reads), the run is not stopped
    for (const odd of ['abc', [1], 'x1', '1e3', true]) {
        const r = await go(['--id', A, '--roi', '3', '--execute'], fresh('ok', { [A]: overallPlan({ ecpRoi2Goal: odd }) }));
        assert.equal(r.code, 0, `${JSON.stringify(odd)}: ${r.err}`);
        assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED', JSON.stringify(odd));
        assert.deepEqual(conversionWrites(r), [], JSON.stringify(odd));
        assert.doesNotMatch(notes(r), /asked with --roi/, JSON.stringify(odd));
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the approved current scene (compare-and-set)

test('--from uni: a plan that is a 乘方 plan by the time of the re-read is STATE_CONFLICT and nothing is sent; a plan approved as it is, is written', async () => {
    const state = fresh();
    let reads = 0;
    state.readBroken = (id) => { reads += 1; return C.convertDetailOf(id, reads >= 2 ? { ...state.plans[id], scene: 1, overallRoiCostItems: [3, 4] } : state.plans[id]); };
    const late = await go(['--id', A, '--from', 'uni', '--execute'], state);
    assert.equal(late.code, 1);
    assert.equal(item(late).outcome, 'STATE_CONFLICT');
    assert.match(item(late).detail, /state changed after approval \(approved uni, now overall\)/);
    assert.deepEqual(conversionWrites(late), []);
    const preview = await go(['--id', A, '--from', 'uni'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'PREVIEW');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the verdicts: the answer AND the read-back

test('the platform refuses (a business refusal): FAILED with its words (an account id it repeats is masked), the read-back confirms the plan is still a 全域 plan, ONE write', async () => {
    const state = fresh('refuse');
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 升级失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(conversionWrites(r).length, 1);
    assert.equal(state.plans[A].scene, 0);
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('results[0].flag false (by name): FAILED with the platform\'s words, the plan is still a 全域 plan — exit 1; the read-back is patient all the same (only an error status is a refusal the read-back does not wait for), and the help says so', async () => {
    const state = fresh('flagfalse');
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /^计划状态不允许升级/);
    assert.equal(state.plans[A].scene, 0);
    assert.equal(conversionWrites(r).length, 1);
    assert.deepEqual(r.waits, [2500, 4000, 6000], 'a named flag false is an answer, not a refusal of the request: the detail may lag, so it is read again');
    const h = planUpgrade.help.replace(/\s+/g, ' ');
    assert.match(h, /a write the platform refused with an error status is not waited for; an answer that names the plan with flag false is read back with the same patience/);
    assert.doesNotMatch(h, /and a write the platform refused is not waited for/);
});

test('SUCCESS NEEDS results[0].flag === true: no results list, an empty list, two rows, a row about another plan — the plan IS a 乘方 plan afterwards, but the verdict is an observation (OBSERVED_DESIRED_STATE, exit 1), never VERIFIED_SUCCESS', async () => {
    for (const mode of ['noresults', 'emptyresults', 'tworesults', 'stranger']) {
        const state = fresh(mode);
        const r = await go(['--id', A, '--execute'], state);
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.notEqual(r.json().overall, 'VERIFIED');
        assert.equal(state.plans[A].scene, 1, `${mode}: the fake applied it`);
        assert.match((r.json().anomalies ?? []).join('; '), mode === 'tworesults' ? /lists 2 results for a one-plan request/ : mode === 'stranger' ? /not a target of this write/ : /no results list: the page reads success only from results\[0\]\.flag === true/, mode);
    }
});

test('the answer says flag true but the plan still reads as a 全域 plan after the patient read-back: ACCEPTED_UNVERIFIED (exit 1), the waits were 2.5 s, 4 s and 6 s, the write was never repeated', async () => {
    const state = fresh('ignored');
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.deepEqual(r.waits, [2500, 4000, 6000]);
    assert.equal(conversionWrites(r).length, 1);
    assert.equal(r.seen.filter((s) => s === DETAIL).length, 5, 'the plan, then the read-back four times');
    assert.equal(r.json().readBack.reads, 4);
    assert.equal(r.json().readBack.scene, 'uni');
    assert.deepEqual(r.json().restore, []);
});

test('a lagging detail: the read-back shows the old scene twice, then the new one — VERIFIED_SUCCESS after two waits, three reads, ONE write', async () => {
    const state = fresh('ok', { [A]: convertPlan() }, { lag: 2 });
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500, 4000]);
    assert.equal(r.json().readBack.reads, 3);
    assert.equal(conversionWrites(r).length, 1);
});

test('a refused write is not waited for: the read-back is one read', async () => {
    const r = await go(['--id', A, '--execute'], fresh('refuse', { [A]: convertPlan() }, { lag: 2 }));
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().readBack?.reads, undefined);
});

test('THE PLAN TURNED ON by the upgrade (it was paused): CHANGED_WITH_SIDE_EFFECT, exit 1, and a note names the command that pauses it — no second write is sent on its own', async () => {
    const state = fresh('starts');
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /ALSO changed 1 field\(s\) that were not part of it — adOptType: 1 -> 0/);
    assert.equal(state.plans[A].adOptType, 0);
    assert.equal(conversionWrites(r).length, 1, 'one write: the command does not pause it by itself');
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.seen.filter((s) => s.startsWith('POST')).length, 1);
    assert.equal(r.json().readBack.switchBefore, 'off');
    assert.equal(r.json().readBack.switchAfter, 'on');
    assert.match(notes(r), /plan 1000000000000000001 reads ON after the upgrade although it was OFF: this command sends no start, so the platform did it; pause it at once: qianchuan plan-switch --id 1000000000000000001 --to off --from on \(this command sends no second write on its own\)/);
    assert.match(r.err, /pause it at once/);
});

test('the goal type is the dialog\'s 576 whatever the plan had: the move of the plan\'s own deepExternalAction is an EXPECTED change (listed, not a side effect); other items than the ones sent are reported, not failed', async () => {
    const r = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan({ deepExternalAction: 326 }) }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r).detail, /Expected change also observed: deepExternalAction: 326 -> 576/);
    assert.equal(JSON.parse(writeBody(r)).UpdateRoi2Infos[0].DeepExternalAction, 576);
    const other = await go(['--id', A, '--execute'], fresh('otheritems'));
    assert.equal(other.code, 0, other.err);
    assert.equal(item(other).outcome, 'VERIFIED_SUCCESS', 'the page treats a plan with scene 1 and non-empty items as a 乘方 plan');
    assert.deepEqual(other.json().readBack.overallRoiCostItems, [1, 2]);
    assert.equal(other.json().readBack.itemsAsSent, false);
    const same = await go(['--id', A, '--execute'], fresh());
    assert.equal(same.json().readBack.itemsAsSent, true);
});

test('the items stay empty after the write (the scene changed, the cost scope did not): ACCEPTED_UNVERIFIED — the write may have applied only in part; the goal that moved: the same', async () => {
    const empty = await go(['--id', A, '--execute'], fresh('noitems'));
    assert.equal(empty.code, 1);
    assert.equal(item(empty).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(empty).detail, /1 other field\(s\) this request also set read differently — overallRoiCostItems: requested at least one item \(3,4\), read none/);
    const moved = await go(['--id', A, '--execute'], fresh('goalmoves'));
    assert.equal(item(moved).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(moved).detail, /ecpRoi2Goal: requested 2\.5, read 3\.5/);
    assert.equal(moved.code, 1);
});

test('a scene that reads neither 0 nor 1 afterwards is not the requested scene: ACCEPTED_UNVERIFIED, and the read-back text says why', async () => {
    const r = await go(['--id', A, '--execute'], fresh('sceneodd'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /\(no scene: adlabScene 7 is neither 0 nor 1\)/);
});

test('the name, the budget, the schedule moved by the write: CHANGED_WITH_SIDE_EFFECT naming the field — and the delivery state and modifyTime are expected', async () => {
    for (const [mode, field] of [['renames', /name: .* -> 被改了名的计划/], ['budgetmoves', /budget: 9900000 -> 1234500/], ['schedulemoves', /endSeconds: 1798000000 -> 1799000000/]]) {
        const r = await go(['--id', A, '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', mode);
        assert.match(item(r).detail, field, mode);
    }
});

test('a lost answer, an empty 200, an answer that names no plan: INDETERMINATE until the read-back shows the scene — then an observation only', async () => {
    for (const mode of ['lost', 'empty', 'unnamed']) {
        const state = fresh(mode);
        const r = await go(['--id', A, '--execute'], state);
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(conversionWrites(r).length, 1, `${mode}: no retry`);
        assert.equal(r.json().platformWrites, 1);
    }
});

test('an asynchronous answer acknowledges nobody: the read-back still shows a 全域 plan — INDETERMINATE, a note about the task, nothing retried', async () => {
    const state = fresh('async');
    const r = await go(['--id', A, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.deepEqual(r.json().answer, { isAsync: true, taskId: '7300000000000000001', results: null });
    assert.equal(conversionWrites(r).length, 1);
});

test('a wall in the write\'s answer: exit 76, the write was sent; the login words: exit 77; the page could not start the request: FAILED notSent, platformWrites 0', async () => {
    const wall = await go(['--id', A, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), WRITE);
    const login = await go(['--id', A, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    const state = fresh();
    const factory = C.pageFactory((req) => (req.url.pathname === ROI_PATH ? C.raw({ sent: false, error: 'could not create the request' }) : C.convertPlatform(state)(req)));
    const r = await C.runCommand(['--id', A, '--execute'], planUpgrade, 'plan-upgrade-overall', factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// identity, transport, usage

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once, and still goes out', async () => {
    const state = fresh('ok', { [A]: convertPlan() }, { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].scene, 0);
    const plain = await go(['--id', A, '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('--transport http is refused before anything is made (a usage error); DY_TRANSPORT=http never turns this write into an HTTP write', async () => {
    const r = await go(['--id', A, '--execute', '--transport', 'http'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.deepEqual(r.factory.sent, []);
    const env = await go(['--id', A, '--execute'], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.code, 0, env.err);
    assert.equal(env.factory.made, 1);
    assert.equal(env.factory.transports[0].kind, 'page');
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const cases = [
        [[], /--id is required/], [['--id', ''], /--id is required/], [['--id', 'abc'], /is not an id/], [['--id', `${A},${B}`], /at most 1/], [['--id', '007'], /no leading zeros/],
        [['--id', A, '--from', 'overall'], /--from must be uni/], [['--id', A, '--from', ''], /--from must be uni/],
        [['--id', A, '--roi', '0'], /at least 0\.01/], [['--id', A, '--roi', '10000'], /below 10000/], [['--id', A, '--roi', '2.555'], /3 decimals; at most 2/], [['--id', A, '--roi', '-1'], /plain digits/],
        [['--id', A, '--roi', '1e3'], /plain digits/], [['--id', A, '--roi', 'abc'], /plain digits/],
        [['--id', A, '--aavid', 'abc'], /--aavid/], [['--id', A, '--agreement', '/nonexistent/agreement.json'], /give --agreement or --id/],
    ];
    for (const [argv, pattern] of cases) {
        const state = fresh();
        const r = await go([...argv, '--execute'], state, { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], argv.join(' '));
        assert.equal(state.whitelistReads ?? 0, 0);
    }
});

test('a tab that holds no account is a usage error after the transport is made — closed, nothing sent; --aavid supplies one', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--execute'], state, { context: null });
    assert.equal(r.code, 2);
    assert.deepEqual(r.factory.sent, []);
    const named = await go(['--id', A, '--execute', '--aavid', AAVID], fresh(), { context: null });
    assert.equal(named.code, 0, named.err);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the agreement

const withAgreement = async (content, argv = [], state = fresh(), expectMade = 1) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-upgrade-agreement-'));
    const file = path.join(dir, 'agreement.json');
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return go(['--agreement', file, ...argv], state, { expectMade });
};

test('--agreement: one target with "to": "overall" and the approved "from": "uni" — the same run as the flags, and --roi still applies; every other shape is a usage error', async () => {
    const ok = await withAgreement({ targets: [{ id: A, to: 'overall', from: 'uni', note: 'a test plan' }] }, ['--roi', '3', '--execute']);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(writeBody(ok), body(3));
    const bare = await withAgreement({ targets: [{ id: A, to: 'overall' }] }, ['--execute']);
    assert.equal(bare.code, 0, bare.err);
    for (const [content, pattern] of [
        [{ targets: [{ id: A, to: 'uni' }] }, /"to" must be "overall"/], [{ targets: [{ id: A, to: 'overall', from: 'overall' }] }, /"from" must be "uni"/],
        [{ targets: [{ id: A, to: 'overall' }, { id: B, to: 'overall' }] }, /at most 1/], [{ targets: [] }, /lists no targets/], ['{ not json', /not valid JSON/],
    ]) {
        const r = await withAgreement(content, ['--execute'], fresh(), 0);
        assert.equal(r.code, 2, JSON.stringify(content));
        assert.match(r.err, pattern, JSON.stringify(content));
        assert.deepEqual(r.factory.sent, []);
    }
    const both = await go(['--id', A, '--agreement', '/x.json', '--execute'], fresh(), { expectMade: 0 });
    assert.equal(both.code, 2);
    assert.match(both.err, /give --agreement or --id\/--from, not both/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the write base: one write, no retry, an interrupt says what was in flight

test('an interrupt while the request is in flight says ONE line: the endpoint and the plan; no hook is left behind', async () => {
    const before = interruptRegistry().hooks.length;
    const state = fresh();
    let lines = null;
    const base = C.convertPlatform(state);
    const factory = C.pageFactory(async (req) => {
        if (req.url.pathname === ROI_PATH && req.method === 'POST' && lines === null) {
            lines = [];
            await runInterruptHooks(300, (text) => { lines.push(text); });
        }
        return base(req);
    });
    const r = await C.runCommand(['--id', A, '--execute'], planUpgrade, 'plan-upgrade-overall', factory);
    assert.equal(r.code, 0, r.err);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[INTERRUPTED\] a write request of this run was in flight \(endpoint: update_uni_promotion_roi\) and may or may not have been applied by the platform; it covers 1 target\(s\): 1000000000000000001\. This tool made no retry\./);
    assert.equal(interruptRegistry().hooks.length, before, 'the hook of the write is taken away when it is over');
});

test('a run sends one write at most, whatever the answer; a preview never', async () => {
    for (const mode of ['ok', 'refuse', 'lost', 'empty', 'unnamed', 'noresults', 'ignored', 'async', 'flagfalse']) {
        const r = await go(['--id', A, '--execute'], fresh(mode));
        assert.ok(conversionWrites(r).length <= 1, mode);
        assert.equal(r.factory.sent.filter((s) => s.method === 'POST').length, 1, mode);
    }
    const preview = await go(['--id', A], fresh());
    assert.equal(preview.factory.sent.filter((s) => s.method === 'POST').length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the account\'s flags and the notes

test('without hitCommissionFreeUpgrade the page would have prefilled the platform\'s suggested goal: a note says this command keeps the plan\'s own goal unless --roi is given', async () => {
    const without = await go(['--id', A], fresh('ok', { [A]: convertPlan() }, { whitelist: { ...WL, hitCommissionFreeUpgrade: false } }));
    assert.match(notes(without), /hitCommissionFreeUpgrade is not true on this account: the page would prefill the platform's suggested 综合营销ROI goal; this command keeps the plan's own goal unless --roi is given/);
    assert.equal(without.json().account.hitCommissionFreeUpgrade, false);
    const given = await go(['--id', A, '--roi', '3'], fresh('ok', { [A]: convertPlan() }, { whitelist: { ...WL, hitCommissionFreeUpgrade: false } }));
    assert.doesNotMatch(notes(given), /hitCommissionFreeUpgrade is not true/);
    const withFlag = await go(['--id', A], fresh());
    assert.doesNotMatch(notes(withFlag), /hitCommissionFreeUpgrade is not true/);
});

test('the "does not start" note is said whenever a request is described (a preview, a run) and never for a run that sends nothing; the plan being ON changes nothing about the request', async () => {
    const preview = await go(['--id', A], fresh());
    assert.match(notes(preview), /does NOT start a plan/);
    const blocked = await go(['--id', A], fresh('ok', { [A]: convertPlan({ smartBidType: 7 }) }));
    assert.doesNotMatch(notes(blocked), /does NOT start a plan/);
    const noop = await go(['--id', A], fresh('ok', { [A]: overallPlan() }));
    assert.doesNotMatch(notes(noop), /does NOT start a plan/);
    const on = await go(['--id', A, '--execute'], fresh('ok', { [A]: convertPlan(C.ON) }));
    assert.equal(on.code, 0, on.err);
    assert.equal(writeBody(on), body());
    assert.equal(on.state.plans[A].adOptType, 0, 'an ON plan stays ON');
    assert.equal(on.json().readBack.switchAfter, 'on');
    assert.doesNotMatch(notes(on), /reads ON after the upgrade although it was OFF/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the help

test('--help says what the command is: the platform function, the request, the items\' source, the blocks, that it does not start a plan, the verdict, the effects, the way back, the availability', () => {
    const h = planUpgrade.help.replace(/\s+/g, ' ');
    assert.match(h, /^dy qianchuan plan-upgrade-overall — upgrade ONE 全域 · 控成本 plan to a 商品乘方 plan, in place \(WRITE: a preview unless --execute\)/);
    assert.match(h, /--roi <n>/);
    assert.match(h, /--from uni/);
    assert.match(h, /POST \/ad\/api\/pmc\/v1\/uni-promotion\/ad\/update_uni_promotion_roi \{ UpdateRoi2Infos: \[\{ ID, value, AdlabScene: 1, DeepExternalAction: 576, OverallROICostItems \}\] \}/);
    assert.match(h, /OverallROICostItems is the list of GET \/ad\/api\/pmc\/v1\/ad\/get_overall_marketing_upgrade_ad for the plan — never the detail's, never a default/);
    assert.match(h, /does NOT start a plan/);
    assert.match(h, /a 放量 plan is upgraded by the page by CREATING a new plan, which this command does not do/);
    assert.match(h, /inOverallMarketingWhiteList/);
    assert.match(h, /operation\.editOperation\.editable false or not stated \(the page greys the button unless it reads true\)/);
    assert.match(h, /operation\.roi2GoalOperation\.editable false or not stated/);
    assert.match(h, /uniPromShopId/);
    assert.match(h, /not all in the page's enumeration of cost items \(1 to 4\)/);
    assert.match(h, /results\[0\]\.flag === true/);
    assert.match(h, /The preview and the run are separate runs: the goal \(without --roi\) and the cost items are read again when the run is made — give --roi to pin the goal; the body that left is printed in the run's own result/);
    assert.match(h, /CHANGED_WITH_SIDE_EFFECT/);
    assert.match(h, /plan-downgrade-uni/);
    assert.match(h, /小店随心推/);
    assert.match(h, /Availability: registered and previewable; execution path implemented and verified OFFLINE/);
    assert.doesNotMatch(h, /Never executed against the real platform|no answer captured/, 'it was executed for real on 2026-10-10 (docs/VALIDATION.md section 44)');
    // what the one real run covered, exactly, and what it did not
    assert.match(h, /Really executed on 2026-10-10 \(docs\/VALIDATION\.md section 44; an authorized run on two 全域 · 控成本 test plans this tool had made itself, paused, with a future start, on an account whose 乘方 table is the React page\): the upgrade ended VERIFIED_SUCCESS three times — a first plan with its own goal, a second plan with --roi 2\.5, and the first plan again after plan-downgrade-uni had switched it back/);
    assert.match(h, /Seen: the answer to the first upgrade was synchronous \(isAsync false, taskId "0", one result row\); the platform did not start either paused plan; the upgraded plan was listed in the 乘方 table and no longer in the four 全域 views \(after the switch back, the other way round\); the platform's upgrade info gave the cost items \[3, 4\]/);
    assert.match(h, /Not run for real or not seen: the effects on other plans \(the mutually exclusive 全域 \/ 标准 plans the page says are paused\) and on 小店随心推 orders \(the two test products had none, and this tool cannot read the orders\); an upgrade of a plan that is ON; of a 放量, 全店托管 or 推直播间 plan; more than one account/);
    assert.match(h, /That approval covered that run only: a new real run needs a new written agreement/);
    assert.match(h, /Request-source evidence: the request is grade B \(the page's 升级乘方 dialog builds exactly this request, uni-pmc index~25\.4f1d3a60\.js `ek` @76281; there is no native-UI request capture of it\); seenOnTheWire refers to a native-UI request capture, not to this command's real execution/);
    assert.match(h, /on 2026-10-10 the platform did not start either of the two paused plans it upgraded: docs\/VALIDATION\.md section 44/);
    assert.doesNotMatch(h, /--transport http\b.*is available/);
    assert.match(h, /--transport <t> page \(the only one a write has\)/);
});
