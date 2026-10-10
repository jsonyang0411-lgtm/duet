import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import * as planDowngrade from '../src/commands/qianchuan/plan-downgrade-uni.mjs';
import * as C from './qianchuan-plan-convert-helpers.mjs';

// The write `qianchuan plan-downgrade-uni`: a 商品乘方 plan goes back to the 全域 table, IN PLACE — the plan detail's "切换为全域投放" (Vue: PMC index~25 module 455493 `et`; React, the page THIS account's 乘方 plans are
// shown in: qc-pmc 601.72eee48d6d.js `ax` @50560): ONE request to update_uni_promotion_roi with { ID, value, AdlabScene: 0, DeepExternalAction: 576, OverallROICostItems: [] }, the value the 净成交 ROI goal the
// operator TYPES (the page empties the goal on open: --roi is required, there is no default). The fake platform (qianchuan-plan-convert-helpers.mjs) answers only in shapes the page's code reads. Every id and number is made up.

const {
    A, B, AAVID, GFVERSION, OTHER_SHOP, SHOP, DETAIL_PATH, ROI_PATH, ADDETAIL_PATH, AWEME_1, AWEME_2, convertPlan, overallPlan, convertFresh, conversionWrites, assertSignedPost, item, noSecrets,
} = C;
const go = C.makeGo(planDowngrade, 'plan-downgrade-uni');
const DETAIL = `GET ${DETAIL_PATH}`;
const ADDETAIL = `GET ${ADDETAIL_PATH}`;
const WRITE = `POST ${ROI_PATH}`;
const fresh = (write = 'ok', plans = { [A]: overallPlan() }, extra = {}) => convertFresh(write, plans, extra);
const body = (value = 2.6, id = A) => `{"UpdateRoi2Infos":[{"ID":"${id}","value":${value},"AdlabScene":0,"DeepExternalAction":576,"OverallROICostItems":[]}]}`;
const writeBody = (r) => {
    const w = conversionWrites(r);
    assert.equal(w.length, 1, 'one conversion request');
    return w[0].body;
};
const notes = (r) => (r.json().notes ?? []).join(' | ');

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// a preview

test('a preview reads the plan (one GET: nothing else is needed for a plan whose creatives name their accounts), writes nothing, and shows the exact request', async () => {
    const r = await go(['--id', A, '--roi', '2.6'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [DETAIL]);
    assert.deepEqual(conversionWrites(r), []);
    const res = r.json();
    assert.equal(res.command, 'plan-downgrade-uni');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['overall', 'uni', 'PREVIEW']);
    assert.match(item(r).detail, /a run sends ONE update_uni_promotion_roi request that switches this plan back to the 全域 table \(AdlabScene 0, 净成交 ROI goal 2\.6, no cost items\); it leaves the switch as it is/);
    assert.deepEqual(res.request, { method: 'POST', path: ROI_PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: JSON.parse(body()) });
    assert.deepEqual(res.requested, [{ id: A, scene: 'uni', adlabScene: 0, roi: '2.6', value: 2.6, deepExternalAction: 576, overallRoiCostItems: [] }]);
    assert.deepEqual(res.awemeCheck, { read: 'ad-detail-plus', decidable: true, count: 1, elements: 1 });
    assert.equal(res.evidence.grade, 'B');
    assert.match(res.evidence.basis, /切换为全域投放 \(qc-pmc 601\.72eee48d6d\.js `ax` @50560; Vue: uni-pmc index~25 module 455493 `et`\).*there is no native UI request capture of it \(grade B: the page code is the provenance of the body\), and the platform accepted and applied it once on 2026-10-10 \(docs\/VALIDATION\.md section 44: a tool-upgraded 乘方 test plan, VERIFIED_SUCCESS; the plan read as 全域 again and its switch stayed off\); not seen: what the platform does to 千川星选素材 and to other plans, a plan that is ON, a plan with several 抖音号, a 全店托管 plan/s);
    assert.doesNotMatch(res.evidence.basis, /no answer of this write has been captured|has not executed it against the platform/, 'the answer was seen on 2026-10-10 and the tool has executed it');
    assert.equal(res.evidence.seenOnTheWire, false, 'seenOnTheWire means a native-UI request capture, which does not exist; it does not say whether the tool ran it');
    assert.match(res.wayBack, /qianchuan plan-upgrade-overall --id 1000000000000000001 --from uni/);
    assert.match(res.wayBack, /the items come from the platform's upgrade info/);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.state.map((s) => [s.id, s.scene, s.adlabScene, s.switch, s.smartBidType, s.kind, s.deleted, s.roi, s.costItems]), [[A, 'overall', 1, 'off', 0, 'product', false, '2.5', [3, 4]]]);
    noSecrets(r);
});

test('the platformEffects are the page\'s own words about the way back, and say what this tool cannot read; the account\'s aweme ids are never printed', async () => {
    const r = await go(['--id', A, '--roi', '2.6'], fresh('ok', { [A]: overallPlan({ awemeUids: [AWEME_1] }) }));
    const text = r.json().platformEffects.join(' | ');
    assert.match(text, /切换回全域后乘方数据积累将同步继承，投放方式、调控任务保持不变，切换后计划开启状态不变/);
    assert.match(text, /切换为全域投放后千川星选素材将删除/);
    assert.match(text, /智能运费险 \/ 智能分期免息 are switched off with it when they are on/);
    assert.match(text, /the page asks the operator for a reason first/);
    assert.ok(!r.out.includes(AWEME_1) && !r.err.includes(AWEME_1));
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// a run

test('switch a plan back for real, with the identity check first: identity, plan, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, the switch is what it was, nothing else moved', async () => {
    for (const start of [C.OFF, C.ON]) {
        const state = fresh('ok', { [A]: overallPlan(start) });
        const r = await go(['--id', A, '--roi', '2.6', '--from', 'overall', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', DETAIL, DETAIL, WRITE, DETAIL]);
        assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
        const res = r.json();
        assert.equal(res.overall, 'VERIFIED');
        assert.equal(res.platformWrites, 1);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
        assert.equal(item(r).observedValue, 'uni');
        assert.match(item(r).detail, /Checked unchanged: name, budget, budgetMode, budgetModeView, smartBidType, adOptType, scheduleType, startSeconds, endSeconds/);
        assert.equal(state.plans[A].scene, 0);
        assert.deepEqual(state.plans[A].overallRoiCostItems, []);
        assert.equal(state.plans[A].ecpRoi2Goal, 2.6);
        assert.equal(state.plans[A].adOptType, start.adOptType, 'the switch is what it was');
        assert.deepEqual(res.readBack, { scene: 'uni', adlabScene: 0, roi: '2.6', overallRoiCostItems: [], switchBefore: start === C.OFF ? 'off' : 'on', switchAfter: start === C.OFF ? 'off' : 'on' });
        assert.deepEqual(res.restore, []);
        assert.doesNotMatch(notes(r), /reads ON after the switch back/, 'a plan that was on and is on is not a surprise');
        assert.equal(res.anomalies, undefined, 'nothing the run could not account for');
        assert.equal(res.sentAsDescribed, true, 'the request that left is the one that was previewed');
        assert.equal(res.transport.identity.verdict, 'MATCH');
        noSecrets(r);
    }
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the reverse dialog\'s request — ID, value, AdlabScene 0, DeepExternalAction 576, OverallROICostItems [] in that order', async () => {
    const r = await go(['--id', A, '--roi', '2.6', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = conversionWrites(r);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, ROI_PATH);
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, body());
    const sent = JSON.parse(w.body);
    assert.deepEqual(Object.keys(sent), ['UpdateRoi2Infos']);
    assert.deepEqual(Object.keys(sent.UpdateRoi2Infos[0]), ['ID', 'value', 'AdlabScene', 'DeepExternalAction', 'OverallROICostItems']);
    assert.equal(typeof sent.UpdateRoi2Infos[0].ID, 'string');
    assert.equal(typeof sent.UpdateRoi2Infos[0].value, 'number');
    assert.equal(sent.aavid, undefined);
    for (const [roi, value] of [['3', 3], ['0.01', 0.01], ['9999.99', 9999.99], ['12.3', 12.3]]) {
        const one = await go(['--id', A, '--roi', roi, '--execute'], fresh());
        assert.equal(writeBody(one), body(value), roi);
    }
});

test('--roi is REQUIRED (the page empties the goal on open and makes the operator type one): no default — a usage error before anything is made; the goal is the 净成交 ROI goal, whatever the plan\'s old goal was', async () => {
    const r = await go(['--id', A, '--execute'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 2);
    assert.match(r.err, /--roi is required: the page empties the goal when it opens the reverse dialog and makes the operator type a 净成交 ROI goal; there is no default/);
    assert.deepEqual(r.factory.sent, []);
    const typed = await go(['--id', A, '--roi', '4', '--execute'], fresh('ok', { [A]: overallPlan({ ecpRoi2Goal: 2.5 }) }));
    assert.equal(writeBody(typed), body(4), 'the typed goal, not the plan\'s own');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// what is already what is asked, and what the page refuses

test('a plan that is a 全域 plan already is NO_CHANGE_NEEDED (nothing sent, nothing else read); a deleted 乘方 plan is FAILED', async () => {
    const r = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: convertPlan() }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(r.seen, [DETAIL]);
    assert.deepEqual(conversionWrites(r), []);
    assert.equal(r.json().request, undefined);
    assert.equal(r.json().awemeCheck.read, 'not read');
    const deleted = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan(C.DELETED) }));
    assert.equal(deleted.code, 1);
    assert.match(item(deleted).detail, /reads as deleted/);
    const deletedUni = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: convertPlan(C.DELETED) }));
    assert.equal(deletedUni.code, 1, 'a deleted plan is FAILED even when it reads as the requested scene');
    assert.equal(item(deletedUni).outcome, 'FAILED');
    assert.match(item(deletedUni).detail, /reads as deleted/);
});

const blockedBy = async (plan, pattern, { extra = {}, argv = [] } = {}) => {
    const state = fresh('ok', { [A]: plan }, extra);
    const r = await go(['--id', A, '--roi', '2.6', ...argv, '--execute'], state);
    assert.equal(r.code, 1, `${pattern}: ${r.err}`);
    assert.equal(item(r).outcome, 'FAILED', String(pattern));
    assert.equal(item(r).blocked, true);
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, pattern);
    assert.deepEqual(conversionWrites(r), [], 'nothing was sent');
    assert.equal(r.json().platformWrites, 0);
    noSecrets(r);
    return r;
};

test('BLOCK: a plan whose detail places it nowhere, with a scene that is neither 0 nor 1, with one it cannot read, a 推直播间 plan', async () => {
    await blockedBy(overallPlan({ scene: undefined }), /cannot be placed in the 乘方 table \(its detail carries no adlabScene\)/);
    await blockedBy(overallPlan({ scene: 7 }), /cannot be placed in the 乘方 table \(its detail says adlabScene 7, which is neither 0 \(全域\) nor 1 \(商品乘方\)\)/);
    await blockedBy(overallPlan({ marGoal: 2 }), /is a 推直播间 plan \(marGoal 2\): the reverse dialog was read for 推商品 plans/);
    const state = fresh();
    state.readBroken = (id) => { const d = C.convertDetailOf(id, state.plans[id]); d.data.adDetailInfo.autoManageCmd.adlabScene = 'secret-31'; return d; };
    const r = await go(['--id', A, '--roi', '2.6', '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /the plan's scene cannot be read \("autoManageCmd\.adlabScene" is text, not a whole number\)/);
    assert.ok(!r.out.includes('secret-31') && !r.err.includes('secret-31'));
});

test('BLOCK: the platform\'s edit lock (its words masked), an AnchorForbid limit — the two things the reverse button is disabled by', async () => {
    const edit = await blockedBy(overallPlan({ editEditable: false, editMessage: '计划审核中 9300000000000001' }), /locks editing this plan \(operation\.editOperation\.editable false: 计划审核中 <digits>\).*disables the 切换为全域投放 button/s);
    assert.ok(!edit.err.includes('9300000000000001'));
    await blockedBy(overallPlan({ limits: [{ adLimitType: 1, reason: '抖音号被限制' }] }), /carries an AnchorForbid limit \(adLimits: 抖音号被限制\).*disables the 切换为全域投放 button/s);
    // a detail that does not STATE the edit lock is read as the page reads it (`as` = !(…editOperation?.editable) in the React header, `er` in the Vue one): the button is disabled, so the plan is blocked
    const unstated = await blockedBy(overallPlan({ editEditable: undefined }), /does not state operation\.editOperation\.editable.*disables the 切换为全域投放 button unless it reads true/s);
    assert.equal(unstated.json().state[0].editable, null, 'unknown is shown as unknown, not as false');
    for (const [what, mutate] of [['an editOperation without a boolean', (info) => { info.operation.editOperation = { code: 0, msg: '' }; }], ['a null editOperation', (info) => { info.operation.editOperation = null; }], ['no operation at all', (info) => { delete info.operation; }]]) {
        const state = fresh();
        state.readBroken = (id) => { const d = C.convertDetailOf(id, state.plans[id]); mutate(d.data.adDetailInfo); return d; };
        const r = await go(['--id', A, '--roi', '2.6', '--execute'], state);
        assert.equal(r.code, 1, `${what}: ${r.err}`);
        assert.equal(item(r).outcome, 'FAILED', what);
        assert.match(item(r).detail, /does not state operation\.editOperation\.editable/, what);
        assert.deepEqual(conversionWrites(r), [], what);
    }
    const stated = await go(['--id', A, '--roi', '2.6', '--execute'], fresh());
    assert.equal(stated.code, 0, stated.err);
    assert.equal(stated.json().state[0].editable, true);
    // the platform\'s lock on the ROI goal is NOT one of the reverse button\'s conditions (the page checks only the edit lock and the accounts): it is not a block here
    const roiLocked = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan({ roiEditable: false, roiLockMessage: '目标锁定' }) }));
    assert.equal(roiLocked.code, 0, roiLocked.err);
});

test('BLOCK: more than one 抖音号 — the page\'s rule on the creatives of the plan detail (the set of the awemeUids of createMultiProductsCreative); the accounts are never printed', async () => {
    const r = await blockedBy(overallPlan({ awemeUids: [AWEME_1, AWEME_2, AWEME_1] }), /carries 2 抖音号 in its creatives \(read from ad-detail-plus\): 计划中有多个抖音号在投，无法切换到全域投放 — the page disables the button/);
    assert.deepEqual(r.json().awemeCheck, { read: 'ad-detail-plus', decidable: true, count: 2, elements: 3 });
    assert.ok(!r.out.includes(AWEME_1) && !r.out.includes(AWEME_2) && !r.err.includes(AWEME_1) && !r.err.includes(AWEME_2));
    assert.deepEqual(r.seen, [DETAIL], 'the plan detail was enough: no second read');
    // one account in many creatives is one account
    const one = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan({ awemeUids: [AWEME_1, AWEME_1, AWEME_1] }) }));
    assert.equal(one.code, 0, one.err);
});

test('BLOCK: a 乘方 全店托管 plan that carries several 抖音号 — the page shows no reverse button for it (uniPromShopId set and isMultiAwemeUid true); one without the multi flag is only a shop plan', async () => {
    const shopMulti = await blockedBy(overallPlan({ shopId: '9500000000000001', multi: true }), /乘方 全店托管 plan with several 抖音号 \(uniPromShopId set and isMultiAwemeUid true\): the page shows no 切换为全域投放 button for it/);
    assert.equal(shopMulti.json().awemeCheck.read, 'not read', 'the page hides the button without looking at the accounts, and so does this tool');
    assert.deepEqual(shopMulti.seen, [DETAIL]);
    const shopOnly = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan({ shopId: '9500000000000001', multi: false }) }));
    assert.equal(shopOnly.code, 0, shopOnly.err);
    const multiOnly = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan({ multi: true }) }));
    assert.equal(multiOnly.code, 0, 'the platform\'s multi flag alone is not the page\'s rule for a plan that is not a shop plan');
});

test('THE SECOND READ: when the plan detail\'s creatives name no account (the captured 全域 shape), the edit form\'s detail (GET adDetail) is read and the same rule applied to it — one account passes, two block, none named is unknown and blocks', async () => {
    const noAweme = (over = {}) => overallPlan({ detailHasAweme: false, awemeUids: [AWEME_1, AWEME_1], adDetailAwemeUids: [AWEME_1, AWEME_1], ...over });
    const ok = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: noAweme() }));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.seen, [DETAIL, ADDETAIL, WRITE, DETAIL]);
    assert.deepEqual(ok.json().awemeCheck, { read: 'adDetail', decidable: true, count: 1, elements: 2 });
    const preview = await go(['--id', A, '--roi', '2.6'], fresh('ok', { [A]: noAweme() }));
    assert.deepEqual(preview.seen, [DETAIL, ADDETAIL]);
    // the edit page\'s own request: deliveryScene 2 (Deliverying), adId, checkUniPromAuthDowngrade, needCanDeliveryVerticalImage — in that order — then the account
    assert.deepEqual(preview.state.adDetailQueries, [{ deliveryScene: '2', adId: A, checkUniPromAuthDowngrade: '1', needCanDeliveryVerticalImage: '1', aavid: AAVID, gfversion: GFVERSION }]);
    assert.deepEqual(Object.keys(preview.state.adDetailQueries[0]), ['deliveryScene', 'adId', 'checkUniPromAuthDowngrade', 'needCanDeliveryVerticalImage', 'aavid', 'gfversion']);
    const two = await blockedBy(noAweme({ adDetailAwemeUids: [AWEME_1, AWEME_2] }), /carries 2 抖音号 in its creatives \(read from the edit form's detail, adDetail\)/);
    assert.deepEqual(two.seen, [DETAIL, ADDETAIL]);
    assert.deepEqual(two.json().awemeCheck, { read: 'adDetail', decidable: true, count: 2, elements: 2 });
    const unknown = await blockedBy(noAweme(), /cannot tell how many 抖音号 the plan carries: neither the plan detail \(ad-detail-plus\) nor the edit form's detail \(adDetail\) names the account of every creative/, { extra: { adDetailMode: 'noaweme' } });
    assert.deepEqual(unknown.json().awemeCheck, { read: 'adDetail', decidable: false, count: 0, elements: 2 });
    // a plan with no creatives at all is the same: the rule cannot be applied
    await blockedBy(overallPlan({ detailHasAweme: false, awemeUids: [], adDetailAwemeUids: [] }), /cannot tell how many 抖音号 the plan carries/);
    // a plan that is blocked for another reason is not read a second time
    const other = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: noAweme({ editEditable: false }) }));
    assert.deepEqual(other.seen, [DETAIL]);
});

test('the second read that is an error stops the run before any write, with the platform\'s words; one about another plan is SCHEMA_MISMATCH', async () => {
    const error = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan({ detailHasAweme: false, awemeUids: [AWEME_1] }) }, { adDetailMode: 'error' }));
    assert.equal(error.code, 1);
    assert.match(error.err, /编辑详情服务繁忙/);
    assert.deepEqual(conversionWrites(error), []);
    const garbled = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan({ detailHasAweme: false, awemeUids: [AWEME_1] }) }, { adDetailMode: 'garbledlist' }));
    assert.equal(garbled.code, 1);
    assert.match(garbled.err, /SCHEMA_MISMATCH.*"createMultiProductsCreative" is an object, not a list/);
    assert.deepEqual(conversionWrites(garbled), []);
    const state = fresh('ok', { [A]: overallPlan({ detailHasAweme: false, awemeUids: [AWEME_1] }) });
    const base = C.convertPlatform(state);
    const factory = C.pageFactory((req) => (req.url.pathname === ADDETAIL_PATH ? { status_code: 0, message: 'success', data: { adDetailInfo: { id: B, createMultiProductsCreative: [] } } } : base(req)));
    const other = await C.runCommand(['--id', A, '--roi', '2.6', '--execute'], planDowngrade, 'plan-downgrade-uni', factory);
    assert.equal(other.code, 1);
    assert.match(other.err, /adDetailInfo\.id is "1000000000000000002", not the plan asked for/);
    assert.deepEqual(conversionWrites({ factory }), []);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the approved current scene

test('--from overall: a plan that is a 全域 plan by the time of the re-read is STATE_CONFLICT and nothing is sent', async () => {
    const state = fresh();
    let reads = 0;
    state.readBroken = (id) => { reads += 1; return C.convertDetailOf(id, reads >= 2 ? { ...state.plans[id], scene: 0, overallRoiCostItems: [] } : state.plans[id]); };
    const late = await go(['--id', A, '--roi', '2.6', '--from', 'overall', '--execute'], state);
    assert.equal(late.code, 1);
    assert.equal(item(late).outcome, 'STATE_CONFLICT');
    assert.match(item(late).detail, /state changed after approval \(approved overall, now uni\)/);
    assert.deepEqual(conversionWrites(late), []);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the verdicts: the answer AND the read-back

test('the platform refuses: FAILED with its words (masked), the read-back confirms the plan is still a 乘方 plan; results[0].flag false by name: FAILED, the plan unchanged', async () => {
    const state = fresh('refuse');
    const r = await go(['--id', A, '--roi', '2.6', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 升级失败 <digits>/);
    assert.equal(state.plans[A].scene, 1);
    assert.deepEqual(r.waits, []);
    const flag = fresh('flagfalse');
    const f = await go(['--id', A, '--roi', '2.6', '--execute'], flag);
    assert.equal(item(f).outcome, 'FAILED');
    assert.match(item(f).detail, /^计划状态不允许升级/);
    assert.equal(flag.plans[A].scene, 1);
    assert.deepEqual(f.waits, [2500, 4000, 6000], 'a named flag false is an answer, not a refusal of the request: the detail may lag, so it is read again');
});

test('a plan that reads DELETED after the write (adDeliveryType 4) is not VERIFIED, whatever else reads as asked: ACCEPTED_UNVERIFIED (exit 1) naming the field; a delivery state that moves to another state than deleted is expected', async () => {
    const r = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('deletes'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /1 other field\(s\) this request also set read differently — adDeliveryType: requested a plan that is not deleted, read deleted \(4\)/);
    assert.equal(r.json().readBack.adlabScene, 0);
    assert.equal(conversionWrites(r).length, 1);
    const moved = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('redelivers'));
    assert.equal(moved.code, 0, moved.err);
    assert.equal(item(moved).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(moved).detail, /Expected change also observed: .*adDeliveryType: 5 -> 12/);
});

test('SUCCESS NEEDS results[0].flag === true: no results list, an empty list, two rows, a row about another plan — the plan IS a 全域 plan afterwards, but the verdict is an observation, never VERIFIED_SUCCESS', async () => {
    for (const mode of ['noresults', 'emptyresults', 'tworesults', 'stranger']) {
        const state = fresh(mode);
        const r = await go(['--id', A, '--roi', '2.6', '--execute'], state);
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.notEqual(r.json().overall, 'VERIFIED');
        assert.equal(state.plans[A].scene, 0, `${mode}: the fake applied it`);
    }
});

test('the answer says flag true but the plan still reads as a 乘方 plan after the patient read-back: ACCEPTED_UNVERIFIED, the waits were 2.5 s, 4 s and 6 s, the write was never repeated; a lagging detail is waited for', async () => {
    const r = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.waits, [2500, 4000, 6000]);
    assert.equal(conversionWrites(r).length, 1);
    assert.equal(r.json().readBack.reads, 4);
    assert.equal(r.json().readBack.scene, 'overall');
    const lag = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('ok', { [A]: overallPlan() }, { lag: 1 }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500]);
    assert.equal(lag.json().readBack.reads, 2);
});

test('the cost items stay after the write (the scene changed, the cost scope did not): ACCEPTED_UNVERIFIED; the goal that moved: the same', async () => {
    const items = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('noitems'));
    assert.equal(items.code, 1);
    assert.equal(item(items).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(items).detail, /1 other field\(s\) this request also set read differently — overallRoiCostItems: requested none, read 3,4/);
    const moved = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('goalmoves'));
    assert.equal(item(moved).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(moved).detail, /ecpRoi2Goal: requested 2\.6, read 3\.6/);
});

test('the switch moved by the write (a paused plan turned ON): CHANGED_WITH_SIDE_EFFECT, exit 1, a note names the pause command; the name, the budget, the schedule: CHANGED_WITH_SIDE_EFFECT naming the field', async () => {
    const state = fresh('starts');
    const r = await go(['--id', A, '--roi', '2.6', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /adOptType: 1 -> 0/);
    assert.equal(conversionWrites(r).length, 1);
    assert.match(notes(r), /plan 1000000000000000001 reads ON after the switch back although it was OFF: pause it at once: qianchuan plan-switch --id 1000000000000000001 --to off --from on \(this command sends no second write on its own\)/);
    for (const [mode, field] of [['renames', /name: .* -> 被改了名的计划/], ['budgetmoves', /budget: 9900000 -> 1234500/], ['schedulemoves', /endSeconds: 1798000000 -> 1799000000/]]) {
        const one = await go(['--id', A, '--roi', '2.6', '--execute'], fresh(mode));
        assert.equal(item(one).outcome, 'CHANGED_WITH_SIDE_EFFECT', mode);
        assert.match(item(one).detail, field, mode);
    }
});

test('a scene that reads neither 0 nor 1 afterwards: ACCEPTED_UNVERIFIED; a lost answer, an empty 200, an answer naming no plan: an observation; an asynchronous answer: INDETERMINATE; a wall: 76; the login words: 77', async () => {
    const odd = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('sceneodd'));
    assert.equal(item(odd).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(odd).detail, /\(no scene: adlabScene 7 is neither 0 nor 1\)/);
    for (const mode of ['lost', 'empty', 'unnamed']) {
        const r = await go(['--id', A, '--roi', '2.6', '--execute'], fresh(mode));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(conversionWrites(r).length, 1, `${mode}: no retry`);
    }
    const async = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('async'));
    assert.equal(item(async).outcome, 'INDETERMINATE');
    assert.deepEqual(async.json().answer, { isAsync: true, taskId: '7300000000000000001', results: null });
    const wall = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(wall.json().stop.requestSent, true);
    const login = await go(['--id', A, '--roi', '2.6', '--execute'], fresh('login'));
    assert.equal(login.code, 77);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// identity, transport, usage, agreement

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once, and still goes out', async () => {
    const r = await go(['--id', A, '--roi', '2.6', '--execute', '--expect-shop-id', SHOP], fresh('ok', { [A]: overallPlan() }, { shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    const plain = await go(['--id', A, '--roi', '2.6', '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('--transport http is refused before anything is made; DY_TRANSPORT=http never turns this write into an HTTP write', async () => {
    const r = await go(['--id', A, '--roi', '2.6', '--execute', '--transport', 'http'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.deepEqual(r.factory.sent, []);
    const env = await go(['--id', A, '--roi', '2.6', '--execute'], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.code, 0, env.err);
    assert.equal(env.factory.transports[0].kind, 'page');
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const cases = [
        [['--roi', '2.6'], /--id is required/], [['--id', '', '--roi', '2.6'], /--id is required/], [['--id', 'abc', '--roi', '2.6'], /is not an id/], [['--id', `${A},${B}`, '--roi', '2.6'], /at most 1/],
        [['--id', A, '--roi', '2.6', '--from', 'uni'], /--from must be overall/], [['--id', A, '--roi', '2.6', '--from', ''], /--from must be overall/],
        [['--id', A, '--roi', '0'], /at least 0\.01/], [['--id', A, '--roi', '10000'], /below 10000/], [['--id', A, '--roi', '2.555'], /3 decimals; at most 2/], [['--id', A, '--roi', '-1'], /plain digits/],
        [['--id', A, '--roi', ''], /plain digits/], [['--id', A, '--roi', '2.6', '--aavid', 'abc'], /--aavid/], [['--id', A, '--roi', '2.6', '--agreement', '/nonexistent/agreement.json'], /give --agreement or --id/],
    ];
    for (const [argv, pattern] of cases) {
        const state = fresh();
        const r = await go([...argv, '--execute'], state, { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], argv.join(' '));
    }
});

const withAgreement = async (content, argv = [], state = fresh(), expectMade = 1) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-downgrade-agreement-'));
    const file = path.join(dir, 'agreement.json');
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return go(['--agreement', file, ...argv], state, { expectMade });
};

test('--agreement: one target with "to": "uni" and the approved "from": "overall" — the same run as the flags, --roi is still required; every other shape is a usage error', async () => {
    const ok = await withAgreement({ targets: [{ id: A, to: 'uni', from: 'overall', note: 'a test plan' }] }, ['--roi', '3', '--execute']);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(writeBody(ok), body(3));
    const noRoi = await withAgreement({ targets: [{ id: A, to: 'uni' }] }, ['--execute'], fresh(), 0);
    assert.equal(noRoi.code, 2);
    assert.match(noRoi.err, /--roi is required/);
    for (const [content, pattern] of [
        [{ targets: [{ id: A, to: 'overall' }] }, /"to" must be "uni"/], [{ targets: [{ id: A, to: 'uni', from: 'uni' }] }, /"from" must be "overall"/],
        [{ targets: [{ id: A, to: 'uni' }, { id: B, to: 'uni' }] }, /at most 1/], ['{ not json', /not valid JSON/],
    ]) {
        const r = await withAgreement(content, ['--roi', '3', '--execute'], fresh(), 0);
        assert.equal(r.code, 2, JSON.stringify(content));
        assert.match(r.err, pattern, JSON.stringify(content));
        assert.deepEqual(r.factory.sent, []);
    }
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the write base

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
    const r = await C.runCommand(['--id', A, '--roi', '2.6', '--execute'], planDowngrade, 'plan-downgrade-uni', factory);
    assert.equal(r.code, 0, r.err);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[INTERRUPTED\] a write request of this run was in flight \(endpoint: update_uni_promotion_roi\) and may or may not have been applied by the platform; it covers 1 target\(s\): 1000000000000000001\. This tool made no retry\./);
    assert.equal(interruptRegistry().hooks.length, before);
});

test('a run sends one write at most, whatever the answer; a preview never', async () => {
    for (const mode of ['ok', 'refuse', 'lost', 'empty', 'unnamed', 'noresults', 'ignored', 'async', 'flagfalse']) {
        const r = await go(['--id', A, '--roi', '2.6', '--execute'], fresh(mode));
        assert.equal(r.factory.sent.filter((s) => s.method === 'POST').length, 1, mode);
    }
    const preview = await go(['--id', A, '--roi', '2.6'], fresh());
    assert.equal(preview.factory.sent.filter((s) => s.method === 'POST').length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the help

test('--help says what the command is: the platform function, the request, why --roi is required, the blocks and the rule for several 抖音号, what the page says about the way back, the verdict, the availability', () => {
    const h = planDowngrade.help.replace(/\s+/g, ' ');
    assert.match(h, /^dy qianchuan plan-downgrade-uni — switch ONE 商品乘方 plan back to the 全域 table, in place \(WRITE: a preview unless --execute\)/);
    assert.match(h, /--roi <n> {0,1}the 净成交 ROI goal the plan should have after the switch back \(REQUIRED/);
    assert.match(h, /--from overall/);
    assert.match(h, /POST \/ad\/api\/pmc\/v1\/uni-promotion\/ad\/update_uni_promotion_roi \{ UpdateRoi2Infos: \[\{ ID, value, AdlabScene: 0, DeepExternalAction: 576, OverallROICostItems: \[\] \}\] \}/);
    assert.match(h, /the page empties the goal when it opens the dialog and makes the operator type one/);
    assert.match(h, /计划中有多个抖音号在投，无法切换到全域投放/);
    assert.match(h, /createMultiProductsCreative/);
    assert.match(h, /edit form's detail \(GET adDetail\)/);
    assert.match(h, /千川星选素材将删除/);
    assert.match(h, /调控任务保持不变/);
    assert.match(h, /on\/off switch is left as it is/);
    assert.match(h, /results\[0\]\.flag === true/);
    assert.match(h, /a write the platform refused with an error status is not waited for; an answer that names the plan with flag false is read back with the same patience/);
    assert.doesNotMatch(h, /and a write the platform refused is not waited for/);
    assert.match(h, /operation\.editOperation\.editable false or not stated \(the page disables the button unless it reads true\)/);
    assert.match(h, /plan-upgrade-overall/);
    assert.doesNotMatch(h, /Never executed against the real platform|no answer captured/, 'it was executed for real on 2026-10-10 (docs/VALIDATION.md section 44)');
    assert.match(h, /Really executed once on 2026-10-10 \(docs\/VALIDATION\.md section 44; an authorized run on a 乘方 test plan that plan-upgrade-overall had made from a tool-made, paused, future-dated 全域 · 控成本 test plan, on an account whose 乘方 table is the React page\): --roi 2\.5 --from overall ended VERIFIED_SUCCESS — the read-back showed adlabScene 0, empty overallRoiCostItems, the goal as sent, and name, budget, bid type, schedule and the on\/off switch \(off\) unchanged; the plan was in the four 全域 views again and could be upgraded again/);
    // the open point answered: a 乘方 plan's ad-detail-plus creatives name their account, the first read decides, the second read is the fallback
    assert.match(h, /The multi-抖音号 rule was decided by the FIRST read \(ad-detail-plus: one creative, one account\), so the edit form's detail was not read/);
    assert.match(h, /a 乘方 plan's creatives name their account in it \(seen on 2026-10-10, docs\/VALIDATION\.md section 44: the first read decided, one creative, one account\), the one captured 全域 plan's do not; when the creatives do not all name their account, the edit form's detail \(GET adDetail\)/);
    assert.doesNotMatch(h, /may name no account on a creative \(the only one captured, a 全域 plan's, does not\)/, 'the old open point is answered');
    assert.match(h, /Not run for real or not seen: the switch back of a plan that is ON, of a plan with several 抖音号 \(blocked by this command\), of a 全店托管 plan; what the platform does to 千川星选素材, 智能运费险 and 智能分期免息 \(the page says they are deleted \/ switched off\) and to other plans; more than one account/);
    assert.match(h, /That approval covered that run only: a new real run needs a new written agreement/);
    assert.match(h, /--transport <t> page \(the only one a write has\)/);
});

test('the detail page the button is on is chosen by the same seven tests as the list (the A/B variable and the six flags), not by pmc_overall_list_v2 alone — in the help and in the header', () => {
    const h = planDowngrade.help.replace(/\s+/g, ' ');
    assert.doesNotMatch(h, /whose whitelist flag pmc_overall_list_v2 is true, the Vue one otherwise/);
    assert.ok(h.includes('the React detail page when any of the seven tests of the page\'s redirect is true (the A/B variable qianchuan-chengfang-education-survey on version 1, or one of pmc_overall_list_v2, isHitPreventAccountStop, isHitOverallProductView, Hit24PurPayROI, create_ad_migrate_product, create_ad_migrate_live), the Vue one otherwise'), h);
    const head = fs.readFileSync(new URL('../src/commands/qianchuan/plan-downgrade-uni.mjs', import.meta.url), 'utf8').split('\n').slice(0, 30).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.ok(head.includes('are shown in the React detail page (pmc_overall_list_v2 is true on this account, and it is one of the seven tests that redirect /uni-prom/detail of a 乘方 plan'), 'the header');
    assert.doesNotMatch(head, /the flag pmc_overall_list_v2 true redirects/);
});
