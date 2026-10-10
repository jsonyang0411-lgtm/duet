import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import {
    AAVID, AWEME, AWEME2, BLOCKS, BROTHER_AD, FIRST, GFVERSION, OTHER_PLAN, OVERALL_READS, P, P1, PLAN, SECTIONAL, SUGGEST, UPDATE, awemeRow, bodyText, entryText, fresh, item, makeGo, noSecrets, overallPlan, pair,
    sectionalOf, updatesOf,
} from './qianchuan-edit-overall-helpers.mjs';

// The write `qianchuan plan-edit-qcpx` on a 乘方 plan, end to end against the fake 千川 platform behind the real page transport: the reads in the page's order, the body that is sent byte for byte, the
// read-back of every field, every block, every way the platform can answer. The 乘方 branch is built offline from the saved page code and has NEVER been run for real. Every id, name and number here is made up.

const NAME = 'plan-edit-qcpx';
const go = makeGo(planEditQcpx, NAME);

/** The request layer's signature on a POST (create-signing.mjs): Content-Type, the three qc-* headers over exactly the body and path that were sent. */
function assertSigned(sent, { csrf = null } = {}) {
    assert.deepEqual(sent.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', ...(csrf ? ['X-CSRFToken'] : [])]);
    const h = Object.fromEntries(sent.headers);
    assert.equal(h['Content-Type'], 'application/json');
    const text = [h['qc-key'], [sent.body, sent.method, sent.path, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'));
    if (csrf) assert.equal(h['X-CSRFToken'], csrf);
}

test('a preview of --to off on a 乘方 plan reads what the multi edit page reads, in its order, and writes nothing: the plan (first GET, then the sectional POST), the account, the pre-check, the gates, the 抖音号 lookup, the excluded materials, the name, the ROI suggestion', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN, '--to', 'off'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, OVERALL_READS);
    assert.deepEqual(updatesOf(r), []);
    const res = r.json();
    assert.deepEqual([res.command, res.overall, res.platformWrites], [NAME, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['on', 'off', 'PREVIEW']);
    assert.deepEqual(res.bodyDiff.changed, ['orderInfo.adUpdateInfo.QCPXMode']);
    assert.deepEqual(res.roundTripDrift, []);
    assert.equal(res.request.path, P.update);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.equal(res.request.body.orderInfo.adUpdateInfo.QCPXMode, 1);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.match(res.evidence.basis, /page code, two independent readers, byte-identical sketches; no native request captured; never sent to the platform/);
    assert.match(res.notes.join('\n'), /for real on 2026-10-11/);
    assert.equal(res.state.scene, 'overall');
    assert.deepEqual(res.state.pairs.map((p) => [p.productId, p.awemeUid]), [[P1, undefined]], 'a write result prints no 抖音号 id (the redaction rule; plan-edit-detail prints it)');
    assert.deepEqual([res.state.aweme.bound, res.state.aweme.distinct], [1, 1]);
    assert.deepEqual(res.form, { aigcSwitchShown: true, startDateEditable: true, uniCreationAccount: true });
    assert.deepEqual(res.reads.awemeLookup, { asked: 1, returned: 1 });
    assert.equal(res.reads.roiCap.available, true);
    assert.equal(res.reads.roiCap.roi2UpperBound, 12);
    // the page's reads, literally
    const aweme = r.factory.sent.find((s) => s.path === P.awemeList);
    assert.deepEqual(Object.entries(aweme.query), [['awemeUids', AWEME], ['page', '1'], ['pageSize', '1'], ['marGoal', '1'], ['entry', '1'], ['action', '20'], ['needCanApply', '0'], ['aavid', AAVID], ['gfversion', GFVERSION]]);
    const blocks = r.factory.sent.find((s) => s.path === P.blocks);
    assert.deepEqual(Object.entries(blocks.query), [['adid', PLAN], ['isFilterGray', 'true'], ['aavid', AAVID], ['gfversion', GFVERSION]]);
    const input = { marGoal: 1, authorId: '0', adId: PLAN, deepExternalAction: 576, adlabScene: 1, overallROICostItems: [3, 4], productID2AwemeUIDList: { [P1]: [AWEME] }, whiteListMap: { overallMarketingSuggestRoiGraph: false } };
    assert.deepEqual(state.suggestBodies, [{ getSuggestedRoiGoalInputs: [input] }, { getSuggestedRoiGoalInputs: [input] }], 'two POSTs; the graph flag off asks the baseline again');
    assert.deepEqual(state.preChecks, [{ adId: PLAN, optType: 3 }]);
    assert.doesNotMatch(r.out + r.err, new RegExp(AWEME2));
    noSecrets(r);
});

test('THE REQUEST FIDELITY: --to off for real is ONE POST ad/update whose body is, byte for byte, the unchanged form with QCPXMode 1; aavid and gfversion in the query only, signed as the request layer signs a POST; then a read-back of every field', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...OVERALL_READS, SECTIONAL, BLOCKS, UPDATE, SECTIONAL], 'the plan and its excluded materials are read once more right before the send (the last reads), and the plan again after it');
    const [w] = updatesOf(r);
    assert.equal(updatesOf(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(w.body, bodyText({ qcpx: 1 }));
    assert.equal(JSON.parse(w.body).aavid, undefined, 'the account is in the query only');
    assertSigned(w);
    assertSigned(r.factory.sent.find((s) => s.path === P.sectional));
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.sentAsDescribed, true);
    assert.equal(res.anomalies, undefined);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'off');
    assert.match(item(r).detail, /Checked unchanged: everyOtherAdDetailField/);
    assert.deepEqual(res.readBack.intended, ['adDetailInfo.qcpxMode']);
    assert.deepEqual(res.readBack.unexpected, []);
    assert.deepEqual(res.readBack.selfChanging, [{ path: 'adDetailInfo.modifyTime', why: 'the platform stamps the time of every change' }]);
    assert.deepEqual(res.restore, [{ targetId: PLAN, to: 'on', from: 'off' }]);
    assert.equal(state.plans[PLAN].qcpxMode, 1);
    assert.equal(state.plans[OTHER_PLAN].qcpxMode, 2, 'the plan that was not a target is untouched');
    assert.match(r.err, /确定放弃智能优惠券专属的平台补贴吗/, 'the page\'s confirmation is said before the send');
    assert.match(r.err, /evidence grade B/);
    noSecrets(r);
    // and back
    const back = await go(['--id', PLAN, '--to', 'on', '--execute'], state);
    assert.equal(back.code, 0, back.err);
    assert.equal(updatesOf(back)[0].body, bodyText({ qcpx: 2 }));
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
});

test('the body follows the plan and the account: a long-term plan sends no times; no AIGC switch on the account sends no AIGC key; no auto-pull flag sends no auto-pull keys; the plan\'s AIGC, pairs and 抖音号 are sent as the plan has them', async () => {
    const long = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ plans: { [PLAN]: overallPlan({ scheduleType: 1, startTime: String(1789500000), endTime: '1924991999' }) } }));
    assert.equal(updatesOf(long)[0].body, bodyText({ qcpx: 1, schedule: [1] }));
    assert.equal(item(long).outcome, 'VERIFIED_SUCCESS');
    const noAigc = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ abParams: {} }));
    assert.equal(updatesOf(noAigc)[0].body, bodyText({ qcpx: 1, aigc: null }));
    assert.equal(noAigc.json().form.aigcSwitchShown, false);
    const noAuto = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ whitelist: { inAutoAwemeMaterial: false } }));
    assert.equal(updatesOf(noAuto)[0].body, bodyText({ qcpx: 1, autoPull: false }));
    const many = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ plans: { [PLAN]: overallPlan({ aigc: true, pairs: [pair(P1, AWEME), pair(P1, AWEME2)] }) } }));
    assert.equal(updatesOf(many)[0].body, bodyText({ qcpx: 1, aigc: true, entries: [entryText(P1, AWEME), entryText(P1, AWEME2)], uids: [AWEME, AWEME2] }));
    assert.equal(many.json().reads.awemeLookup.asked, 2);
    assert.deepEqual(many.seen.filter((s) => s === `GET ${P.awemeList}`).length, 1, 'one lookup for both 抖音号 (chunks of 100)');
});

test('--from guards the write: a plan that no longer reads the approved state is not written (one more read of the plan, before the pre-send ones); already at the requested state needs no write and only the plan is read', async () => {
    const ok = await go(['--id', PLAN, '--to', 'off', '--from', 'on', '--execute'], fresh());
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(ok.seen, [...OVERALL_READS, SECTIONAL, SECTIONAL, BLOCKS, UPDATE, SECTIONAL]);
    const drift = await go(['--id', PLAN, '--to', 'off', '--from', 'off', '--execute'], fresh());
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.deepEqual(updatesOf(drift), []);
    const already = await go(['--id', PLAN, '--to', 'on', '--execute'], fresh());
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.seen, [FIRST, SECTIONAL]);
    assert.deepEqual(updatesOf(already), []);
});

test('a plan that moves between the form\'s read and the send is not written (the whole-form request would undo the change): the plan\'s modifyTime or a setting, and an excluded material added meanwhile', async () => {
    const moved = fresh();
    moved.onSectional = (id, n) => { if (n === 2) { moved.plans[PLAN].budget = '45600000'; moved.plans[PLAN].modifyTime = '1789500500'; } };
    const m = await go(['--id', PLAN, '--to', 'off', '--execute'], moved);
    assert.equal(item(m).outcome, 'STATE_CONFLICT');
    assert.match(item(m).detail, /the plan changed after it was read/);
    assert.deepEqual(updatesOf(m), []);
    const locked = fresh();
    locked.onSectional = (id, n) => { if (n === 2) Object.assign(locked.plans[PLAN], { editable: false, editMsg: '计划审核中' }); };
    const l = await go(['--id', PLAN, '--to', 'off', '--execute'], locked);
    assert.equal(item(l).outcome, 'STATE_CONFLICT');
    assert.match(item(l).detail, /now says this plan cannot be edited|the plan changed after it was read/);
    const blocksLater = fresh();
    let reads = 0;
    blocksLater.blocksBroken = () => { reads += 1; return reads === 2 ? { status_code: 0, message: 'success', data: { blockVideoMaterial: [{ videoId: 'v' }] } } : undefined; };
    const b = await go(['--id', PLAN, '--to', 'off', '--execute'], blocksLater);
    assert.equal(item(b).outcome, 'STATE_CONFLICT');
    assert.match(item(b).detail, /the plan has excluded materials now/);
    assert.deepEqual(updatesOf(b), []);
});

const REFUSALS = [
    // [label, state factory, words the detail carries, the requests that were made (the last one of them), exit code]
    ['a brother plan (roi2BrotherAdInfo.adId)', () => fresh({ plans: { [PLAN]: overallPlan({ brother: BROTHER_AD }) } }), /roi2BrotherAdInfo\.adId <digits>.*DELETE the brother/, [FIRST, SECTIONAL], 1],
    ['auto-pull open', () => fresh({ plans: { [PLAN]: overallPlan({ autoAweme: true }) } }), /自动拉取抖音号 open/, [FIRST, SECTIONAL], 1],
    ['a 放量 plan', () => fresh({ plans: { [PLAN]: overallPlan({ smartBidType: 7 }) } }), /not 控成本 \(smartBidType 7\)/, [FIRST, SECTIONAL], 1],
    ['a self-selected material', () => fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME, { proceduralCreative: { videoMaterial: [{ videoId: 'v' }] } })] }) } }), /self-selected materials or titles/, [FIRST, SECTIONAL], 1],
    ['the single-抖音号 form', () => fresh({ plans: { [PLAN]: overallPlan({ multi: false }) } }), /not on the multi-抖音号 form/, [FIRST, SECTIONAL], 1],
    ['a locked plan', () => fresh({ plans: { [PLAN]: overallPlan({ editable: false, editMsg: '计划审核中' }) } }), /cannot be edited \(operation\.editOperation\.editable false: 计划审核中\)/, [FIRST, SECTIONAL], 1],
    ['an empty name', () => fresh({ plans: { [PLAN]: overallPlan({ name: '' }) } }), /name fails the edit form's own validator/, [FIRST, SECTIONAL], 1],
    ['a 抖音号 the lookup does not return', () => fresh({ awemes: { [AWEME]: null } }), /does not return 1 of the plan's 抖音号.*silently drops that pair/, null, 1],
    ['excluded materials', () => fresh({ blocks: { blockVideoMaterial: [{ videoId: 'v' }], blockImageMaterials: [], grayBlockVideoMaterial: [], grayBlockImageMaterial: [] } }), /excluded materials \(blockVideoMaterial: 1 video\(s\)/, null, 1],
    ['a pre-check that does not pass', () => fresh({ preCheck: { availableType: 2, optUnavailableReason: '不可编辑' } }), /pre-check of an update does not pass \(availableType 2: 不可编辑\)/, null, 1],
    ['a forbidden shop', () => fresh({ shopLimit: { shopLimitStatus: 2, reason: '' } }), /店铺体验分低于60分，无法发布\/编辑计划/, null, 1],
    ['a danger word in the name', () => fresh({ dangerWords: ['最好'] }), /请修改“最好”，否则无法进行下一步/, null, 1],
    ['a goal above the cap', () => fresh({ suggest: { ecpRoi2Goal: 2.8, roi2UpperBound: 2 } }), /ROI目标校验失败：当前设置过高，为保障基本跑量，最大不超过2/, null, 1],
    ['AIGC that the form switches off on load (a cooperator 抖音号, auto-pull field shown)', () => fresh({ plans: { [PLAN]: overallPlan({ aigc: true, pairs: [pair(P1, AWEME3Cooperator())] }) }, awemes: { [AWEME3Cooperator()]: awemeRow(AWEME3Cooperator(), { authTypes: [3] }) } }),
        /the edit form would itself change what the plan holds.*autoManageCmd\.enableAigcCreative \(the form switches AIGC off on load/, null, 1],
    ['AIGC that the pre-check says must go', () => fresh({ plans: { [PLAN]: overallPlan({ aigc: true }) }, preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } }), /autoManageCmd\.enableAigcCreative/, null, 1],
    ['a stored nickname the form would not send', () => fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME, { creativeSource: '旧昵称' })] }) } }), /creativeSource/, null, 1],
    ['allowQcpx false', () => fresh({ plans: { [PLAN]: overallPlan({ qcpxAllowed: false }) } }), /operation\.qcpxOperation\.allowQcpx false: 暂不支持智能优惠券/, null, 1],
    ['a risk rejection', () => fresh({ risk: { decision: { reject: true, rejectShowMsg: '账户存在风险' } } }), null, null, 76],
];
function AWEME3Cooperator() { return '9200000000000013'; }

test('every refusal sends no write — in a preview and in a run — and says why with the field and the page-code place; the reads stop where the reason is known', async () => {
    for (const [label, make, words, requests, code] of REFUSALS) {
        const p = await go(['--id', PLAN, '--to', 'off'], make());
        assert.deepEqual(updatesOf(p), [], `${label}: a preview sends no update`);
        const r = await go(['--id', PLAN, '--to', 'off', '--execute'], make());
        assert.deepEqual(updatesOf(r), [], `${label}: no update`);
        assert.equal(r.code, code, `${label}: exit ${r.code} ${r.err.slice(0, 200)}`);
        if (code === 1) {
            assert.equal(item(r).outcome, 'FAILED', label);
            assert.equal(item(r).notSent, true, label);
            assert.match(item(r).detail, words, label);
            assert.equal(item(p).blocked, true, label);
            assert.equal(p.json().request, undefined, `${label}: no request is described for a blocked plan`);
        }
        if (requests !== null) assert.deepEqual(r.seen, requests, `${label}: only the plan is read`);
        assert.ok(r.factory.sent.every((s) => s.method === 'GET' || [P.sectional, P.preCheck, P.suggestion].includes(s.path)), `${label}: nothing but reads`);
        noSecrets(r);
    }
});

test('the answer: a refusal, no data, another plan, a lost answer, an empty 200, a wall and a login — the outcome the evidence earns, ONE write, never re-sent', async () => {
    const refuse = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'refuse' }));
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /status_code 40001 — 计划状态不允许编辑 <digits>/);
    assert.match(item(refuse).detail, /A later read confirms the value did not change/);
    noSecrets(refuse);
    for (const mode of ['nodata', 'stranger', 'empty', 'lost']) {
        const r = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: mode }));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(updatesOf(r).length, 1, `${mode}: never re-sent`);
        assert.equal(r.code, 1, mode);
    }
    const stranger = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'stranger' }));
    assert.match(stranger.json().anomalies.join('; '), /names another plan's adId/);
    const nodata = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'nodata' }));
    assert.match(nodata.json().anomalies.join('; '), /carries no data .*更新失败/);
    const lost = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'lost' }));
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const wall = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    const login = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'login' }));
    assert.equal(login.code, 77);
    const ignored = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'ignored' }));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    // a wall in the sectional read stops the run with nothing sent
    const readWall = fresh();
    readWall.sectionalBroken = () => ({ __raw: { sent: true, status: 429, text: '{}', headerNames: [] } });
    const stopped = await go(['--id', PLAN, '--to', 'off', '--execute'], readWall);
    assert.equal(stopped.code, 76);
    assert.deepEqual(updatesOf(stopped), []);
});

test('THE READ-BACK compares every field of the sectional answer: a setting nobody asked for that moved is CHANGED_WITH_SIDE_EFFECT with its path (never its value); fields that change by themselves are set aside with their reason; a pair that went is found by its pair', async () => {
    const side = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'sideeffect' }));
    assert.equal(side.code, 1, side.err);
    assert.equal(item(side).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(side.json().readBack.unexpected, ['adDetailInfo.budget']);
    assert.doesNotMatch(JSON.stringify(side.json().readBack), /45600000/, 'paths only');
    assert.equal(updatesOf(side).length, 1);
    const normalized = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'normalize' }));
    assert.equal(item(normalized).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(normalized.json().readBack.unexpected, [`adDetailInfo.createMultiProductsCreative[pair=${P1}:<抖音号#1>].createCreativeInfo.creativeSetting.hideInAweme`], 'the path names the pair by the index of its 抖音号, never by its id');
    const self = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'selfchange' }));
    assert.equal(self.code, 0, self.err);
    assert.equal(item(self).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(self.json().readBack.unexpected, []);
    assert.ok(self.json().readBack.selfChanging.map((s) => s.path).includes('adDetailInfo.adDeliveryName'));
    // the two keys the platform adds after a plan's first whole-plan update are set aside as derived
    const derived = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ write: 'derived' }));
    assert.equal(item(derived).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(derived.json().readBack.derived.map((d) => d.path), ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords']);
    // a read-back of another shape is not a success and the write is not sent again
    const broken = fresh();
    broken.sectionalBroken = (id, n) => (n === 3 ? { status_code: 0, message: 'success', data: { adDetailInfo: { id } } } : undefined);
    const b = await go(['--id', PLAN, '--to', 'off', '--execute'], broken);
    assert.notEqual(item(b).outcome, 'VERIFIED_SUCCESS');
    assert.equal(updatesOf(b).length, 1);
});

test('the page\'s own QCPX default (it switches a plan\'s QCPX on whenever a browser opens its form, unless the account is offline for it): never applied; said in the effects of the command that switches it OFF where it would apply', async () => {
    const on = { abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 1 } }, whitelist: { qcpx_default_open_offline: false } };
    const off = await go(['--id', PLAN, '--to', 'off'], fresh(on));
    assert.match(off.json().platformEffects.join('\n'), /the page's QCPX switch turns 智能优惠券 ON by itself every time .*so a plan switched off here shows as ON again/);
    const plain = await go(['--id', PLAN, '--to', 'off'], fresh());
    assert.doesNotMatch(plain.json().platformEffects.join('\n'), /QCPX switch turns/);
});

test('X-CSRFToken: the csrftoken cookie the page\'s request layer copies is sent on the sectional read and on the update, never printed', async () => {
    const token = 'ceshi-csrf-token-1';
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh(), { csrf: token });
    assert.equal(r.code, 0, r.err);
    assertSigned(updatesOf(r)[0], { csrf: token });
    assertSigned(r.factory.sent.find((s) => s.path === P.sectional), { csrf: token });
    assertSigned(r.factory.sent.find((s) => s.path === P.suggestion), { csrf: token });
    assert.doesNotMatch(r.out + r.err, new RegExp(token));
});

test('a first read that says 乘方 and a sectional read the platform refuses or answers in another shape: nothing is sent, the platform\'s words or the shape mismatch are the result', async () => {
    const refused = fresh();
    refused.sectionalBroken = () => ({ status_code: 50000, message: '服务异常' });
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*服务异常/);
    assert.deepEqual(r.seen, [FIRST, SECTIONAL]);
    assert.deepEqual(updatesOf(r), []);
    const shape = fresh();
    shape.sectionalBroken = (id) => ({ status_code: 0, message: 'success', data: { adDetailInfo: { id } } });
    const s = await go(['--id', PLAN, '--to', 'off', '--execute'], shape);
    assert.equal(s.code, 1);
    assert.match(s.err, /SCHEMA_MISMATCH/);
    assert.deepEqual(updatesOf(s), []);
    const foreign = fresh();
    foreign.sectionalBroken = (id) => ({ status_code: 0, message: 'success', data: { ...sectionalOf('1000000000000000009', overallPlan()).data } });
    const f = await go(['--id', PLAN, '--to', 'off', '--execute'], foreign);
    assert.match(f.err, /not the plan asked for/);
    assert.deepEqual(updatesOf(f), []);
});

test('a 全域 plan on the same fake takes the 全域 form, untouched: the one GET, no sectional read', async () => {
    const r = await go(['--id', OTHER_PLAN, '--to', 'off'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.seen.includes(SECTIONAL), false);
    assert.equal(r.seen.includes(`GET ${P.awemeList}`), false);
    assert.equal(r.seen[0], FIRST);
    assert.equal(r.json().request.body.orderInfo.productChannelMap !== undefined, true, 'the 全域 body');
});
