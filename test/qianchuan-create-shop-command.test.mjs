import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, SITE_COMMANDS } from '../src/cli.mjs';
import * as cmd from '../src/commands/qianchuan/plan-create-shop.mjs';
import { caveatsOf, requestOf } from '../src/commands/qianchuan/plan-create-shop.mjs';
import { shopExpectations } from '../src/commands/qianchuan/create-shop-body.mjs';
import { SHOP_CONFIG_PARAMS } from '../src/commands/qianchuan/create-shop-reads.mjs';
import {
    AAVID, AWEME, AWEME2, CREATE, DETAIL, EXISTING_ID, EXISTING_NAME, GATE_READS, GATE_READS_DELETED, GFVERSION, OFFERED_READS, OFFERED_READS_DELETED, ORDER_ID, OTHER_AAVID, OTHER_SHOP, P, PLAN_ID,
    PRESEND_READS, PRESEND_READS_DELETED, PROMOTION_READ, SAFE_ID, SHOP, closedAll, fresh, flags, item, makeGo, makeGoRecordingStderr, noSecrets, pageFactory, platform, raw, runCommand, seenOf, writesOf,
} from './qianchuan-create-shop-helpers.mjs';

// The write `qianchuan plan-create-shop` (QC-02, whole-shop hosting): the whole matrix of test/write-reference.test.mjs against a fake 千川 platform behind the REAL page transport, and the
// request FIDELITY check — the request the command sends equals, literally, the one derived from the plan page's own 全店托管 form (create-shop-body.mjs cites each transformer). The
// platform's answers use only shapes that code reads or a capture shows. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-shop');
const goRec = makeGoRecordingStderr(cmd, 'plan-create-shop');
const NAME_PATTERN = /^\d{4}\/\d{1,2}\/\d{1,2}_乘方全店托管_\d{2}:\d{2}:\d{2}$/;

/** The body the whole-shop form merges, spelled out in the page's order: the default fixture is 400.5 yuan a day, a goal of 2.5, AIGC on. */
const expectedBody = ({ name, uid = AWEME, units = '40050000', roi = 2.5, aigc = true }) => ({
    orderChannel: 1, marGoal: 1, campaignType: 1,
    deliveryCmds: [{
        deliveryStrategyCmd: { QCPXMode: 2, scheduleType: 1, overallROICostItems: [3, 4], deepExternalAction: 576, smartBidType: 0, budget: units, budgetMode: 0, ecpRoi2Goal: roi },
        promotionObjectCmd: { iesCoreUserId: uid, blockProductList: [] },
        createCreativeInfo: { creativeSetting: { iesCoreUserId: uid } },
    }],
    autoManageCmd: { adlabMode: 1, enableAutoManage: true, isUniPromShop: true, adlabScene: 1, ...(aigc === null ? {} : { enableAigcCreative: aigc }) },
    orderName: name,
    extra: { boundUserID: [uid] },
});

/** The name a run made, from what it sent: the page's format, on the Beijing clock of this moment. */
function nameOf(body) {
    const name = body.orderName;
    assert.match(name, NAME_PATTERN);
    const [date, label, time] = name.split('_');
    assert.equal(label, '乘方全店托管');
    const [y, mo, d] = date.split('/').map(Number);
    const [h, mi, s] = time.split(':').map(Number);
    const at = Date.UTC(y, mo - 1, d, h - 8, mi, s);
    assert.ok(Math.abs(at - Date.now()) < 60_000, `the name carries the run's own Beijing time (${name})`);
    return name;
}

const joined = (r) => r.json().caveats.join('\n');

test('the fixture tells its fields apart: every id, name and code the tests feed the command has its own value', () => {
    const values = [AAVID, SHOP, AWEME, AWEME2, PLAN_ID, ORDER_ID, EXISTING_ID, OTHER_AAVID, OTHER_SHOP, SAFE_ID];
    assert.equal(new Set(values).size, values.length);
    const state = fresh();
    assert.notEqual(state.roiOutput.ecpRoi2Goal, state.roiOutput.roi2UpperBound);
    assert.notEqual(state.budgetData.budgetMin, state.budgetData.budgetMax);
    assert.notEqual(EXISTING_NAME, '');
});

test('a preview READS what the plan page reads (account type, get-option, get-config-v2, the risk decision, the two suggestions) and writes nothing: no create POST, platformWrites 0, exit 0, the whole request in the result', async () => {
    const r = await go(flags(), fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, OFFERED_READS);
    assert.deepEqual(writesOf(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.command, 'plan-create-shop');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    const it = item(r);
    assert.deepEqual([it.targetKind, it.targetId, it.currentValue, it.outcome, it.blocked], ['adId', 'new-1', '(not created yet)', 'PREVIEW', false]);
    assert.match(it.desiredValue, NAME_PATTERN);
    assert.equal(it.desiredValue, res.plan.name);
    assert.match(it.detail, /would create the shop's 全店托管 plan/);
    assert.deepEqual(res.restore, []);
    // what would be sent: the request (masked by the write base) and the body (only the account would be hidden)
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, P.create);
    assert.deepEqual(Object.keys(res.request.query), ['aavid', 'gfversion']);
    assert.equal(res.request.query.aavid, '<digits>', 'the account is not printed');
    assert.equal(res.request.body.deliveryCmds[0].deliveryStrategyCmd.budget, '<digits>', 'the write base hides a digit run of six or more inside text');
    assert.equal(JSON.stringify(res.bodyPreview), JSON.stringify(expectedBody({ name: it.desiredValue })));
    assert.deepEqual(res.blocked, []);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.deepEqual(res.checks, { budgetRange: "checked against the platform's range", roiCap: 'checked against roi2UpperBound' });
    assert.equal(res.created, null);
    assert.equal(res.wayBack, null);
    assert.ok(res.platformEffects.length >= 3);
    assert.deepEqual(res.plan.costItems, [3, 4]);
    assert.equal(res.plan.adlabScene, 1);
    assert.deepEqual(res.plan.budget, { mode: 'explicit', yuan: '400.5', units: '40050000' });
    assert.deepEqual(res.plan.roi, { mode: 'explicit', value: 2.5 });
    assert.deepEqual(res.plan.aigc, { sent: true });
    assert.deepEqual(res.caveats, []);
    assert.match(r.err, /evidence grade B/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.doesNotMatch(r.err, /shows no publish confirmation/, 'the effects note is for a run that sends');
    closedAll(r);
    noSecrets(r);
});

test('the reads carry the page\'s requests: the suggestion asks with the typed goal, the budget suggestion with the shop\'s 抖音号 — the bodies, the query and the signature headers', async () => {
    const r = await go(flags(), fresh());
    const posts = r.factory.sent.filter((s) => s.method === 'POST');
    assert.deepEqual(posts.map((s) => s.path), [P.budgetSuggestion, P.suggestion]);
    assert.deepEqual(JSON.parse(posts[0].body), { awemeId: AWEME, smartBidType: 0, externalAction: 96, marGoal: 1, blockProductList: [], isUniPromShop: true, deepExternalAction: null });
    assert.deepEqual(JSON.parse(posts[1].body), {
        getSuggestedRoiGoalInputs: [{
            marGoal: 1, authorId: AWEME, isUniPromShop: true, blockProductList: [], overallROICostItems: [3, 4], deepExternalAction: 576, adlabScene: 1,
            whiteListMap: { overallMarketingSuggestRoiGraph: false }, filledRoi2Goal: 2.5,
        }],
    });
    for (const post of posts) {
        assert.deepEqual(post.query, { aavid: AAVID, gfversion: GFVERSION });
        assert.deepEqual(post.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    }
    // every GET carries the account in the query, and the two plan-page GETs the page's own parameters
    for (const get of r.factory.sent.filter((s) => s.method === 'GET')) assert.equal(get.query.aavid, AAVID, get.path);
    const config = r.factory.sent.find((s) => s.path === P.config);
    assert.deepEqual(Object.keys(config.query).filter((k) => k !== 'aavid' && k !== 'gfversion'), Object.keys(SHOP_CONFIG_PARAMS), 'the page\'s 15 flags, in its order');
    assert.ok(Object.entries(config.query).filter(([k]) => k !== 'aavid' && k !== 'gfversion').every(([, v]) => v === 'true'));
    assert.equal(config.query.aavid, AAVID);
    // the suggestion-graph flag reaches the suggestion input (and only there)
    const graph = await go(flags(), fresh({ whitelist: { hitCommissionFreeUpgrade: true } }));
    assert.equal(JSON.parse(graph.factory.sent.filter((s) => s.path === P.suggestion)[0].body).getSuggestedRoiGoalInputs[0].whiteListMap.overallMarketingSuggestRoiGraph, true);
    assert.match(joined(graph), /suggestion-graph flag/);
});

// The accounts and shops the page would not offer the form to: each is BLOCKED (nothing sent, the reason in the result), in a preview and in a run.
const existingWithCreateInfo = {
    status_code: 0, message: 'success',
    data: {
        hasAvailableAd: true, availableAdId: EXISTING_ID, hasUndeletedAd: true, hasAd: true,
        availableAdInfo: { id: EXISTING_ID, name: EXISTING_NAME, marGoal: 1, autoManageCmd: { enableAutoManage: true, adlabMode: 1, adlabScene: 1 } },
        createInfo: { canCreate: true, userInfo: { userId: AWEME } },
    },
};
// [title, what the fake platform is like, the reason the page's rule gives, the reads the run makes (the tip's path reads the promotion flag too: `DELETED`)]
const DELETED = GATE_READS_DELETED;
const configAnswer = (data) => ({ status_code: 0, message: 'success', data });
const CAN_CREATE = { canCreate: true, userInfo: { userId: AWEME } };
const BLOCKED_CASES = [
    ['the shop has a plan of the 全域 generation (adlabScene 0)', { hasAd: true, existingScene: 0 }, /这个店铺已经有全店托管计划.*全域代的全店托管，adlabScene 0.*升级为乘方全店托管/],
    ['the shop has a plan of the 乘方 generation', { hasAd: true, existingScene: 1 }, /现有计划已经是乘方全店托管，adlabScene 1/],
    ['the shop has a plan whose generation the answer does not say', { hasAd: true, existingScene: undefined }, /get-config-v2：hasUndeletedAd 为 true、hasAvailableAd 为 true、availableAdId 点名了一个计划、availableAdInfo\.id 点名了一个计划）：一个店铺只有一个全店托管计划/],
    ['the shop has a plan and get-config-v2 carries a createInfo too (one plan per shop: the page gives such a shop the upgrade card or a tip, this command makes no second plan)', { configAnswer: existingWithCreateInfo }, /这个店铺已经有全店托管计划/],
    ['the shop deleted its plan but get-config-v2 carries no createInfo: neither the card nor the tip is shown', { deletedPlan: true, createInfo: undefined }, /没有返回 createInfo（hasAd 为 true，店铺删除过计划）.*两个入口都不显示/],
    ['the shop deleted its plan and the tip\'s hint is 2 (a 无号 plan is what the page asks for)', { deletedPlan: true, deletedHint: '2' }, /pcCreateInfoHint 是 2.*无号计划/, DELETED],
    ['the shop deleted its plan and the tip\'s hint is 3 (the page asks for a choice of 「可投商城」抖音号)', { deletedPlan: true, deletedHint: '3' }, /pcCreateInfoHint 是 3.*可投商城.*不代为选择/, DELETED],
    // the tip's entry is an ALLOW-LIST: what the answer leaves out or contradicts blocks, each naming its field (review finding: a write must not go out on missing evidence)
    ['the shop deleted its plan and the answer carries NO hint: the page\'s tip then says 「全店计划暂不支持投放」', { deletedPlan: true, deletedHint: null }, /pcCreateInfoHint 缺失.*「全店计划暂不支持投放」.*只有 hint 1/, DELETED],
    ['the shop deleted its plan and the hint is an empty text (read as none)', { deletedPlan: true, deletedHint: '' }, /pcCreateInfoHint 缺失/, DELETED],
    ['the shop deleted its plan and the hint is a code this command does not know (4)', { deletedPlan: true, deletedHint: '4' }, /pcCreateInfoHint 是 4.*「全店计划暂不支持投放」/, DELETED],
    ['hasAd is true, createInfo is there, and the answer says NOTHING else (no hasUndeletedAd, no hint): a shop with a plan cannot be told from one without', { configAnswer: configAnswer({ hasAd: true, createInfo: CAN_CREATE }) }, /hasUndeletedAd 缺失.*要应答明说 hasUndeletedAd 为 false/, DELETED],
    ['the shop deleted its plan but get-config-v2 describes an availableAdInfo without naming a plan', { configAnswer: configAnswer({ hasAd: true, hasUndeletedAd: false, hasAvailableAd: false, availableAdInfo: {}, pcCreateInfoHint: '1', createInfo: CAN_CREATE }) }, /带着 availableAdInfo（没有点名计划的 id）/, DELETED],
    ['the answer\'s availableAdInfo NAMES a plan although every flag says none (hasAd true): a plan the shop has', { configAnswer: configAnswer({ hasAd: true, hasUndeletedAd: false, hasAvailableAd: false, availableAdInfo: { id: EXISTING_ID, name: EXISTING_NAME }, pcCreateInfoHint: '1', createInfo: CAN_CREATE }) }, /这个店铺已经有全店托管计划（get-config-v2：availableAdInfo\.id 点名了一个计划）：一个店铺只有一个全店托管计划/],
    ['the answer\'s availableAdInfo NAMES a plan although every flag says none (no hasAd either)', { configAnswer: configAnswer({ hasUndeletedAd: false, hasAvailableAd: false, availableAdInfo: { id: EXISTING_ID, name: EXISTING_NAME }, createInfo: CAN_CREATE }) }, /availableAdInfo\.id 点名了一个计划；hasAd 却不是 true，应答自相矛盾/],
    // a PROMOTION PERIOD: the page shows the tip to a shop that can create not at all
    ['the shop deleted its plan and it is a 520 promotion period (IsHit520): the page has no tip for a shop that can create', { deletedPlan: true, promotion: { IsHit520: true, IsHit618: false } }, /大促期间（IsHit520）：页面在大促期间只对 createInfo\.canCreate 为 false 的店铺显示「删除过计划」的提示条/, DELETED],
    ['the shop deleted its plan and it is a 618 promotion period (IsHit618)', { deletedPlan: true, promotion: { IsHit520: false, IsHit618: true } }, /大促期间（IsHit618）/, DELETED],
    ['the shop deleted its plan and a promotion theme is on (ThemeStage)', { deletedPlan: true, promotion: { IsHit520: false, IsHit618: false, ThemeStage: 2 } }, /大促期间（ThemeStage）/, DELETED],
    ['get-config-v2 carries no createInfo', { createInfo: undefined }, /get-config-v2 没有返回 createInfo/],
    ['createInfo.canCreate is false, with the page\'s hint', { createInfo: { canCreate: false, userInfo: { userId: AWEME } }, pcCreateInfoHint: '2' }, /createInfo\.canCreate 不是 true（pcCreateInfoHint 2）/],
    ['createInfo.canCreate is absent', { createInfo: { userInfo: { userId: AWEME } } }, /createInfo\.canCreate 不是 true：页面显示的是「暂不支持创建」面板/],
    ['createInfo names no 抖音号 (a 无号 plan)', { createInfo: { canCreate: true, userInfo: {} } }, /createInfo\.userInfo 没有 userId（无号计划）/],
    ['the account is not a 小店 account', { accountType: 2 }, /账户类型不是小店.*读到 2/],
    ['the page shows no 全店托管 tab', { option: { supportUniPromShop: false, supportNoAweme: false } }, /supportUniPromShop 不是 true/],
    ['the account has the multi-抖音号 form', { whitelist: { inUniShopMultiUid: true } }, /inUniShopMultiUid.*BatchCreateAutoAwemeOrders/],
    ['the account has the 智能运费险 field', { whitelist: { inSmartShippingInsuranceWhiteList: true } }, /inSmartShippingInsuranceWhiteList.*智能运费险/],
    ['the account has the 智能分期免息 field', { whitelist: { inSmartInstallmentWhiteList: true } }, /inSmartInstallmentWhiteList.*智能分期免息/],
];

for (const [title, over, reason, reads = GATE_READS] of BLOCKED_CASES) {
    test(`BLOCKED (${title}): a preview shows the page's reason and asks nothing beyond the gates' reads; a run sends nothing — FAILED, notSent, exit 1, platformWrites 0`, async () => {
        const preview = await go(flags(), fresh(over));
        assert.equal(preview.code, 0, preview.err);
        assert.deepEqual(preview.seen, reads, 'only the reads that decide whether the page offers the form (the promotion flag too, for a shop that deleted its plan)');
        const pv = preview.json();
        assert.equal(item(preview).blocked, true);
        assert.match(item(preview).detail, /^blocked: /);
        assert.match(item(preview).detail, reason);
        assert.match(item(preview).detail, /nothing would be sent/);
        assert.match(pv.blocked.join('\n'), reason);
        assert.equal(pv.request, undefined, 'a blocked target has no request to show');
        // a blocked target shows NONE of what is for a request that will be sent: no body that could be taken for it, no evidence grade of a request that does not exist
        assert.equal(pv.bodyPreview, null, 'no bodyPreview for a request that can never be sent');
        assert.equal(pv.evidence, null, 'no evidence grade for a request that can never be sent');
        assert.doesNotMatch(preview.err, /evidence grade/);
        assert.deepEqual(pv.checks, { budgetRange: 'not checked (the page would not offer the form)', roiCap: 'not checked (the page would not offer the form)' });
        assert.match(joined(preview), /would not offer the form/);
        assert.deepEqual(writesOf(preview), []);
        closedAll(preview);

        const run = await go([...flags(), '--execute'], fresh(over));
        assert.equal(run.code, 1, run.err);
        assert.deepEqual(run.seen, reads, 'no risk decision, no suggestion, no pre-send read, no write');
        assert.deepEqual(writesOf(run), []);
        assert.deepEqual(run.state.bodies, []);
        assert.equal(item(run).outcome, 'FAILED');
        assert.equal(item(run).notSent, true);
        assert.match(item(run).detail, reason);
        assert.match(item(run).detail, /nothing was sent$/, 'a run that sent nothing says it was not sent, not that it would not be');
        assert.doesNotMatch(item(run).detail, /would be sent/);
        assert.equal(run.json().bodyPreview, null);
        assert.equal(run.json().evidence, null);
        assert.doesNotMatch(run.err, /evidence grade|shows no publish confirmation/, 'nothing is confirmed on stderr for a write that is not made');
        assert.equal(run.json().platformWrites, 0);
        assert.deepEqual(run.json().restore, []);
        assert.equal(run.json().wayBack, null);
        assert.equal(run.json().created, null);
        closedAll(run);
        noSecrets(run);
    });
}

test('a shop that DELETED its plan is offered the same form through the page\'s tip: the preview reads the promotion flag like the page, says where it stands; a run creates the plan ONCE and reads it back', async () => {
    const preview = await go(flags(), fresh({ deletedPlan: true }));
    assert.equal(preview.code, 0, preview.err);
    assert.deepEqual(preview.seen, OFFERED_READS_DELETED, 'the promotion flag is read right after get-config-v2, for this state only');
    const pv = preview.json();
    assert.deepEqual(pv.blocked, []);
    assert.equal(item(preview).blocked, false);
    assert.equal(item(preview).outcome, 'PREVIEW');
    assert.deepEqual(pv.reads.config, {
        hasAd: true, hasAvailableAd: false, hasUndeletedAd: false, availableAdId: null, existingAdlabScene: null, hasAvailableAdInfo: false, availableAdInfoId: null,
        createInfo: { canCreate: true, hasUserId: true, isAllowMall: true }, pcCreateInfoHint: '1', incentive: null,
    });
    assert.deepEqual(pv.reads.promotion, { available: true, reason: null, hit520: false, hit618: false, themeStage: null, active: false });
    assert.equal(pv.caveats.length, 1, joined(preview));
    assert.match(pv.caveats[0], /deleted its plan.*hasAd true, hasUndeletedAd false, no plan left.*pcCreateInfoHint 1.*QC_PC_OVERALL_SHOP_MAIN_TIP.*has not been seen on the wire/);
    assert.match(joined(preview), /only outside a promotion period.*showGuideForTopPotentialProducts/);
    closedAll(preview);
    // a shop that never had a plan is offered the card: the promotion flag is not asked and the result says so
    const card = await go(flags(), fresh());
    assert.deepEqual(card.seen, OFFERED_READS, 'no promotion read for a shop that has no plan: the page\'s tip is not its way in');
    assert.equal(card.json().reads.promotion, null);
    // the hint the tip shows must be the platform's 1: none, an empty one and an unknown one are the tip 「全店计划暂不支持投放」 (BLOCKED cases above); 2 and 3 ask for another plan
    // a run: the request is the same body as for a shop that never had a plan, sent once, found again through the config that now names the new plan
    const state = fresh({ deletedPlan: true });
    const run = await go([...flags(), '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(run.code, 0, run.err);
    assert.deepEqual(run.seen, [`GET ${P.userInfo}`, ...OFFERED_READS_DELETED, ...PRESEND_READS_DELETED, CREATE, DETAIL, `GET ${P.config}`]);
    assert.equal(writesOf(run).length, 1);
    const [s] = writesOf(run);
    assert.equal(s.body, JSON.stringify(expectedBody({ name: nameOf(JSON.parse(s.body)) })));
    assert.equal(item(run).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(run.json().reads.afterConfig, { hasAd: true, namesThisPlan: true, existingAdlabScene: 1 });
    assert.match(run.err, /deleted its plan/, 'the caveat is said on stderr before the create leaves');
    closedAll(run);
    noSecrets(run);
});

test('THE PROMOTION PERIOD at the preview and again just before the send: a run of a shop that deleted its plan re-reads the flag, and a period that starts in between — or a state that turns into the tip\'s — stops it (STATE_CONFLICT), nothing sent', async () => {
    const hooked = (hook) => {
        const state = fresh({ deletedPlan: true });
        const n = { config: 0, promotion: 0 };
        state.onRead = ({ path: p }) => { if (p === P.config) n.config += 1; if (p === P.promotion) n.promotion += 1; hook(state, n); };
        return state;
    };
    // a promotion period starts between the preview reads and the send
    for (const [title, promotion, named] of [['520', { IsHit520: true, IsHit618: false }, 'IsHit520'], ['618', { IsHit520: false, IsHit618: true }, 'IsHit618'], ['a theme', { IsHit520: false, IsHit618: false, ThemeStage: 1 }, 'ThemeStage']]) {
        const state = hooked((st, n) => { if (n.promotion === 2) st.promotion = promotion; });
        const r = await go([...flags(), '--execute'], state);
        assert.equal(r.code, 1, `${title}: ${r.err}`);
        assert.deepEqual(state.bodies, [], `${title}: nothing was sent`);
        assert.equal(item(r).outcome, 'STATE_CONFLICT', title);
        assert.match(item(r).detail, new RegExp(`大促期间（${named}）`), title);
        assert.equal(r.json().platformWrites, 0, title);
        assert.deepEqual(r.seen.slice(-PRESEND_READS_DELETED.length), PRESEND_READS_DELETED, `${title}: the pre-send reads were the last thing done, the promotion flag among them`);
        assert.equal(r.seen.filter((x) => x === PROMOTION_READ).length, 2, `${title}: read at the preview and again before the send`);
        closedAll(r);
    }
    // the shop had NO plan at the preview (the card's route: no promotion read) and is in the tip's state at the send, in a promotion period: judged with the flag, which is read then
    const turned = fresh({ whitelist: { inOverallMarketingWhiteList: true }, promotion: { IsHit520: false, IsHit618: true } });
    let configReads = 0;
    turned.onRead = ({ path: p }) => { if (p === P.config) { configReads += 1; if (configReads === 2) turned.deletedPlan = true; } };
    const r = await go([...flags(), '--execute'], turned);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(turned.bodies, []);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /大促期间（IsHit618）/);
    assert.equal(r.seen.filter((x) => x === PROMOTION_READ).length, 1, 'asked once, just before the send: that is where the state became the tip\'s');
    assert.deepEqual(r.seen.slice(-PRESEND_READS_DELETED.length), PRESEND_READS_DELETED);
    // the allow-list holds at the send too: the answer that stops saying hasUndeletedAd false, or the hint that changes, stops the run
    for (const [title, change, pattern] of [
        ['the hint changed to 2', (st) => { st.deletedHint = '2'; }, /pcCreateInfoHint 是 2/],
        ['the hint went', (st) => { st.deletedHint = null; }, /pcCreateInfoHint 缺失/],
        ['hasUndeletedAd is no longer said', (st) => { st.configAnswer = configAnswer({ hasAd: true, pcCreateInfoHint: '1', createInfo: CAN_CREATE }); }, /hasUndeletedAd 缺失/],
        ['availableAdInfo names a plan now', (st) => { st.configAnswer = configAnswer({ hasAd: true, hasUndeletedAd: false, availableAdInfo: { id: EXISTING_ID }, pcCreateInfoHint: '1', createInfo: CAN_CREATE }); }, /availableAdInfo\.id 点名了一个计划/],
    ]) {
        const state = hooked((st, n) => { if (n.config === 2) change(st); });
        const res = await go([...flags(), '--execute'], state);
        assert.equal(res.code, 1, `${title}: ${res.err}`);
        assert.deepEqual(state.bodies, [], `${title}: nothing was sent`);
        assert.equal(item(res).outcome, 'STATE_CONFLICT', title);
        assert.match(item(res).detail, pattern, title);
        closedAll(res);
    }
});

test('when the platform refuses the promotion flag the page goes on without it, and so does the run — and the result says the promotion check was NOT made; a changed shape stops the run before anything is sent', async () => {
    const r = await go([...flags(), '--execute'], fresh({ deletedPlan: true, promotionRefuse: true }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().reads.promotion.available, false);
    assert.match(r.json().reads.promotion.reason, /40004.*大促标志暂不可用/);
    assert.match(joined(r), /promotion-period flag \(GET \/ad\/api\/promotion\/agw\/IsAdvHitGrandPromotion\) gave no answer .*NOT checked/);
    assert.match(r.err, /promotion-period flag .* NOT checked/, 'said on stderr before the create leaves');
    closedAll(r);
    // the card's route never asks, so a refusing flag is of no consequence there (and says nothing)
    const card = await go([...flags(), '--execute'], fresh({ promotionRefuse: true }));
    assert.equal(card.code, 0, card.err);
    assert.doesNotMatch(joined(card), /promotion-period/);
    for (const over of [{ promotion: { IsHit520: 'yes' } }, { promotion: { ThemeStage: true } }, { promotionAnswer: { status_code: 0, message: 'success' } }, { promotionAnswer: { status_code: 0, message: 'success', data: [] } }]) {
        const bad = await go([...flags(), '--execute'], fresh({ deletedPlan: true, ...over }));
        assert.equal(bad.code, 1, JSON.stringify(over));
        assert.match(bad.err, /SCHEMA_MISMATCH.*promotion\/agw\/IsAdvHitGrandPromotion/, JSON.stringify(over));
        assert.deepEqual(bad.state.bodies, [], JSON.stringify(over));
        closedAll(bad);
    }
    // a wall or a login in the flag's read stops the run like any read
    const inner = platform(fresh({ deletedPlan: true }));
    const walled = await runCommand([...flags(), '--execute'], cmd, 'plan-create-shop', pageFactory(async (req) => (req.url.pathname === P.promotion
        ? raw({ sent: true, status: 429, responseURL: req.url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] }) : inner(req))));
    assert.equal(walled.code, 76, walled.err);
});

test('the page\'s incentive label (「N元推商品红包」 on its button): the platform\'s amount is in 1/100000 yuan and the page divides it — the caveat and the result carry the YUAN the page writes, the raw amount beside it; a caveat says the command neither requests nor checks it — none where there is none or it rounds to 0', async () => {
    const incentiveInfo = { incentiveAmount: 5000000, estimateExposure: 1200 };
    const r = await go(flags(), fresh({ incentiveInfo }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().reads.config.incentive, { amountYuan: 50, rawAmount: 5000000, exposure: 1200 });
    assert.equal(r.json().caveats.length, 1);
    assert.match(r.json().caveats[0], /「50元推商品红包」.*incentiveAmount 5000000, which is in 1\/100000 yuan: the page divides it by 100000.*neither requests nor checks it/);
    assert.doesNotMatch(r.json().caveats[0], /5000000元/, 'the raw number is never written before 元: that would be 100000 times the amount the page shows');
    const run = await goRec([...flags(), '--execute'], fresh({ incentiveInfo }));
    assert.equal(run.code, 0, run.err);
    assert.match(run.atWrite[0], /note: The page labels this button with 「50元推商品红包」/, 'said before the create is sent, in yuan');
    assert.doesNotMatch(run.atWrite[0], /5000000元/);
    assert.equal(JSON.stringify(JSON.parse(writesOf(run)[0].body)).includes('incentive'), false, 'the request says nothing about it');
    // other amounts, as the page writes them: decimals, tiny ones, text
    for (const [raw, yuan] of [[5050000, '50.5'], [123, '0.00123'], ['6600000', '66'], [100000, '1'], [99999, '0.99999']]) {
        const c = (await go(flags(), fresh({ incentiveInfo: { incentiveAmount: raw, estimateExposure: 5 } }))).json().caveats;
        assert.equal(c.length, 1, String(raw));
        assert.ok(c[0].includes(`「${yuan}元推商品红包」`), `${raw} is ${yuan} yuan: ${c[0]}`);
    }
    // no label where there is no amount, a zero one, or one the page rounds to zero (0.4 of a 1/100000 yuan is 0: the page shows no label)
    for (const none of [undefined, { incentiveAmount: 0, estimateExposure: 5 }, { estimateExposure: 5 }, { incentiveAmount: 0.4, estimateExposure: 5 }]) {
        assert.deepEqual((await go(flags(), fresh({ incentiveInfo: none }))).json().caveats, [], JSON.stringify(none));
    }
    // a shop that is not offered the form has no button to label
    assert.deepEqual((await go(flags(), fresh({ accountType: 2, incentiveInfo: { incentiveAmount: 6600000 } }))).json().caveats.filter((c) => /推商品红包/.test(c)), []);
});

test('several rules at once: an account that is not a 小店 account and has the multi form reports both, in the page\'s order — each once', async () => {
    const r = await go(flags(), fresh({ accountType: 3, whitelist: { inUniShopMultiUid: true } }));
    const { blocked } = r.json();
    assert.equal(blocked.length, 2);
    assert.match(blocked[0], /账户类型/);
    assert.match(blocked[1], /inUniShopMultiUid/);
    const all = await go(flags(), fresh({ accountType: 3, option: { supportUniPromShop: false, supportNoAweme: false }, hasAd: true, existingScene: 0, whitelist: { inUniShopMultiUid: true, inSmartShippingInsuranceWhiteList: true, inSmartInstallmentWhiteList: true } }));
    assert.equal(all.json().blocked.length, 6);
});

test('a real write: identity first, the page\'s reads, the pre-send re-reads, ONE create, the read-back — VERIFIED_SUCCESS, with the request FIDELITY of the whole body and its headers', async () => {
    const r = await go([...flags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`, ...OFFERED_READS, ...PRESEND_READS, CREATE, DETAIL, `GET ${P.config}`]);
    assert.equal(writesOf(r).length, 1);
    assert.equal(r.state.bodies.length, 1);
    const [s] = writesOf(r);
    const name = nameOf(JSON.parse(s.body));
    assert.equal(s.body, JSON.stringify(expectedBody({ name })), 'the literal wire text of the page\'s merged body, key order included');
    assert.equal(s.method, 'POST');
    assert.equal(s.path, P.create);
    assert.equal(new URL(s.url).origin, 'https://qianchuan.jinritemai.com');
    assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(JSON.stringify(JSON.parse(s.body)).includes(AAVID), false, 'the account is in the query only: the page\'s form puts none in the body');
    const h = Object.fromEntries(s.headers);
    assert.deepEqual(s.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.equal(h['Content-Type'], 'application/json');
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    const signed = [h['qc-key'], [s.body, 'POST', P.create, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(signed).digest('hex'), 'qc-auth recomputed with the page\'s formula over the text that was sent');
    const res = r.json();
    assert.equal(res.executed, true);
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, name);
    assert.deepEqual(res.created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.deepEqual(res.restore, [], 'a create is not undone by writing the other way');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, r.seen.length);
    assert.deepEqual(res.reads.afterConfig, { hasAd: true, namesThisPlan: true, existingAdlabScene: 1 });
    assert.equal(res.reads.lookup, undefined, 'the answer named the plan: no lookup');
    assert.match(res.note, /request: what was sent/);
    assert.deepEqual(res.platformEffects.length, 4);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.equal(r.factory.ledger.filter((l) => l.purpose === 'write').length, 1, 'the ledger counts the one write');
    closedAll(r);
    noSecrets(r);
});

test('the request ledger tells the identity check and the write from the reads', async () => {
    const r = await go([...flags(), '--execute', '--expect-shop-id', SHOP], fresh());
    assert.equal(r.code, 0, r.err);
    const lines = r.factory.ledger.filter((l) => !l.event);
    assert.equal(lines.length, r.seen.length);
    assert.equal(lines[0].purpose, 'identity-precheck');
    assert.equal(lines.filter((l) => l.purpose === 'write').length, r.json().platformWrites);
    assert.equal(lines.filter((l) => l.purpose === 'write')[0].method, 'POST');
    assert.ok(lines.filter((l) => l.purpose !== 'identity-precheck' && l.purpose !== 'write').every((l) => l.purpose === 'request'));
});

test('the way back: the pause and the delete commands it prints are registered commands whose options take exactly these flags, and its note says how far they have been run', async () => {
    const r = await go([...flags(), '--execute'], fresh());
    const { wayBack } = r.json();
    assert.equal(wayBack.pause, `qianchuan plan-switch --id ${PLAN_ID} --to off`);
    assert.equal(wayBack.delete, `qianchuan plan-delete --id ${PLAN_ID}`);
    assert.match(wayBack.note, /DELETES the plan and cannot be undone/);
    assert.match(wayBack.note, /none of the three commands has been run on a 全店托管 plan/);
    // a pause is no clean undo: the way back from it is a START, with its own pre-check and effects on other plans — the note must not call it a reversal
    assert.match(wayBack.note, /A pause is no clean undo either: the plan can be started again with plan-switch --to on, which is a START with its own pre-check and its effects on other plans/);
    assert.doesNotMatch(wayBack.note, /can be reversed|reversible|undone by a pause/);
    for (const [line, options] of [[wayBack.pause, ['id', 'to']], [wayBack.delete, ['id']]]) {
        const [, name, ...rest] = line.split(' ');
        assert.ok(SITE_COMMANDS.qianchuan[name], `${name} is a registered command`);
        for (const flag of options) assert.ok(Object.hasOwn(SITE_COMMANDS.qianchuan[name].options, flag), `${name} takes --${flag}`);
        assert.deepEqual(rest.filter((x) => x.startsWith('--')), options.map((o) => `--${o}`));
    }
});

test('what a person reading stderr live has been told BEFORE the create leaves: the evidence grade, what publishing does to other objects, and — where it applies — a warning the page lets through', async () => {
    const r = await goRec([...flags(), '--execute'], fresh({ roiOutput: { ecpRoi2Goal: 2, roi2UpperBound: 8 } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.atWrite.length, 1);
    assert.match(r.atWrite[0], /no identity check was requested for this write/);
    assert.match(r.atWrite[0], /evidence grade B for this request/);
    assert.match(r.atWrite[0], /The form's own submit .*shows no publish confirmation/);
    assert.match(r.atWrite[0], /ROI: 当前设置偏高/, 'a warning the page lets through is said before the send, not after');
    assert.equal((r.err.match(/shows no publish confirmation/g) ?? []).length, 1, 'stated once');
    // a blocked run sends nothing, so it confirms nothing
    const blocked = await goRec([...flags(), '--execute'], fresh({ hasAd: true }));
    assert.doesNotMatch(blocked.err, /shows no publish confirmation/);
    assert.deepEqual(blocked.json().platformEffects, cmd.platformEffects());
    assert.deepEqual(r.json().platformEffects, cmd.platformEffects());
    assert.equal(blocked.atWrite.length, 0);
});

test('without --expect-* a real write says so once and still goes out (the tool adds no gate); with a wrong shop or account it exits 79 and NOTHING but the identity request is sent', async () => {
    const plain = await go([...flags(), '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.equal((plain.err.match(/no identity check was requested for this write/g) ?? []).length, 1);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
    assert.equal(writesOf(plain).length, 1);
    for (const wrong of [['--expect-shop-id', OTHER_SHOP, '--expect-aavid', AAVID], ['--expect-shop-id', SHOP, '--expect-aavid', OTHER_AAVID]]) {
        const state = fresh();
        const r = await go([...flags(), '--execute', ...wrong], state);
        assert.equal(r.code, 79, r.err);
        assert.deepEqual(r.seen, [`GET ${P.userInfo}`]);
        assert.deepEqual(state.bodies, []);
        closedAll(r);
    }
    // a preview asks nothing about identity unless asked
    const pre = await go([...flags(), '--expect-shop-id', SHOP], fresh());
    assert.equal(pre.code, 0, pre.err);
    assert.equal(pre.json().transport.identity.verdict, 'MATCH');
});

test('--aavid overrides the tab\'s account everywhere the request names one (the query of every request), and the write is asked as that account', async () => {
    const r = await go([...flags(), '--aavid', OTHER_AAVID, '--execute'], fresh({ aavid: OTHER_AAVID }));
    assert.equal(r.code, 0, r.err);
    const [s] = writesOf(r);
    assert.equal(s.query.aavid, OTHER_AAVID);
    assert.equal(s.body.includes(OTHER_AAVID), false);
    for (const read of r.factory.sent) assert.equal(read.query.aavid, OTHER_AAVID, read.path);
    closedAll(r);
    // with the identity check asked for the other account, and the tab's account different from it, nothing is sent
    const mismatch = await go([...flags(), '--aavid', OTHER_AAVID, '--execute', '--expect-aavid', AAVID], fresh({ aavid: OTHER_AAVID }));
    assert.equal(mismatch.code, 79, mismatch.err);
    assert.deepEqual(mismatch.state.bodies, []);
});

/**
 * Runs `fn` with the wall clock moved to a fixed Beijing afternoon (it keeps running from there). The plan name carries the date without zero padding, so a one-digit --aavid such as
 * 1 or 7 is also a WHOLE number in the date of some days (the 1st, the 7th, January, July): hidden like the account, the name would no longer equal the expected body. That is a
 * coincidence of a made-up short id (real ones have 16 digits), not something this test is about — it must not make the suite depend on the day it runs (it failed on 2026-10-01).
 */
async function atFixedDate(fn) {
    const realNow = Date.now;
    const offset = Date.parse('2026-09-30T15:00:00+08:00') - realNow();
    Date.now = () => realNow() + offset;
    try { return await fn(); } finally { Date.now = realNow; }
}

test('a short or odd --aavid cannot cost the result of a write that was sent: the create goes out once, the result is printed, and the body keeps every number that contains the digits', async () => {
    await atFixedDate(async () => {
        for (const aavid of ['7', '0', '1', '576']) {
            const r = await go([...flags(), '--execute', '--aavid', aavid], fresh({ aavid }));
            assert.equal(r.code, 0, `${aavid}: ${r.err}`);
            assert.equal(writesOf(r).length, 1, aavid);
            const res = r.json();
            assert.match(res.plan.name, /^2026\/9\/30_/, 'the clock of this test is pinned');
            assert.equal(JSON.stringify(res.bodyPreview), JSON.stringify(expectedBody({ name: res.plan.name })), `${aavid}: the body as sent`);
            assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', aavid);
            closedAll(r);
        }
    });
});

test('DY_TRANSPORT never turns the write into an HTTP write, and --transport http is a usage error before any transport exists', async () => {
    const viaEnv = await go([...flags(), '--execute'], fresh(), { env: { DY_TRANSPORT: 'http', DY_SESSION_FILE: '/nonexistent/dy-session.json' } });
    assert.equal(viaEnv.code, 0, viaEnv.err);
    assert.equal(viaEnv.factory.made, 1, 'the write went over the page transport');
    assert.equal(writesOf(viaEnv).length, 1);
    const http = await go([...flags(), '--execute', '--transport', 'http'], fresh());
    assert.equal(http.code, 2);
    assert.match(http.err, /--transport http is not available for this write command/);
    assert.equal(http.factory.made, 0);
    assert.deepEqual(http.seen, []);
    const preview = await go([...flags(), '--transport', 'http'], fresh());
    assert.equal(preview.code, 2, 'a preview is refused the same way: the command has no HTTP form');
});

// ---------------------------------------------------------------------------------------------------------------------
// The two numbers

test('the day budget is held to the range the platform names for the account: budgetMin ~ budgetMax of get-suggested-budget-v2, the page\'s wording — a blocked target, nothing sent', async () => {
    const state = () => fresh({ budgetData: { budget: 800, budgetMin: 400, budgetMax: 6000 } });
    for (const [amount, ok] of [['399.99', false], ['400', true], ['6000', true], ['6000.01', false], ['300', false], ['1', false], ['5999.99', true]]) {
        const r = await go(flags({ '--budget': amount }), state());
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r).blocked, !ok, amount);
        if (!ok) assert.match(item(r).detail, /日预算校验失败：预算不少于400元，不超过6,000元，请正确输入/, amount);
        const run = await go([...flags({ '--budget': amount }), '--execute'], state());
        assert.equal(run.state.bodies.length, ok ? 1 : 0, amount);
        assert.equal(run.code, ok ? 0 : 1, amount);
        if (!ok) assert.deepEqual(run.seen, OFFERED_READS, 'the page reads its suggestions before it decides, so does this; then nothing is sent');
        closedAll(run);
    }
    // a platform minimum below the default counts too
    const low = await go(flags({ '--budget': '150' }), fresh({ budgetData: { budget: 800, budgetMin: 100, budgetMax: 6000 } }));
    assert.equal(item(low).blocked, false);
    // a minimum of 0 or none is the default's, as the page's `budgetMin || 300`
    const zero = await go(flags({ '--budget': '299' }), fresh({ budgetData: { budget: 800, budgetMin: 0, budgetMax: 6000 } }));
    assert.equal(item(zero).blocked, true);
});

test('without a usable budget suggestion the page\'s default range (300 ~ 999999999.99) holds and the result says so: a refused read, an answer with no budget', async () => {
    for (const over of [{ budgetRefuse: true }, { budgetData: { budgetMin: 900, budgetMax: 950 } }, { budgetAnswer: { status_code: 0, message: 'success', data: { budget: null } } }]) {
        const under = await go(flags({ '--budget': '299.99' }), fresh(over));
        assert.equal(item(under).blocked, true, JSON.stringify(over));
        assert.match(item(under).detail, /预算不少于300元，不超过999,999,999.99元/);
        const okay = await go(flags({ '--budget': '300' }), fresh(over));
        assert.equal(item(okay).blocked, false, JSON.stringify(over));
        assert.match(joined(okay), /get-suggested-budget-v2 gave no suggestion/);
        assert.equal(okay.json().checks.budgetRange, "checked against the page's default range (no suggestion)");
        assert.equal(okay.json().reads.budgetSuggestion.available, false);
    }
});

test('THE ACCOUNT\'S ROI CAP: a goal above roi2UpperBound is an error with the page\'s words and blocks the target — before anything is sent; a goal equal to the cap passes', async () => {
    const state = (cap) => fresh({ roiOutput: { ecpRoi2Goal: 3.5, roi2UpperBound: cap, whiteListMap: {} } });
    const over = await go(flags({ '--roi': '8.01' }), state(8));
    assert.equal(over.code, 0, over.err);
    assert.equal(item(over).blocked, true);
    assert.match(item(over).detail, /ROI目标校验失败：当前设置过高，为保障基本的跑量能力，最大不超过8/);
    assert.deepEqual(over.seen, OFFERED_READS);
    const run = await go([...flags({ '--roi': '8.01' }), '--execute'], state(8));
    assert.equal(run.code, 1);
    assert.equal(item(run).outcome, 'FAILED');
    assert.equal(item(run).notSent, true);
    assert.deepEqual(run.state.bodies, []);
    assert.equal(run.json().platformWrites, 0);
    const at = await go([...flags({ '--roi': '8' }), '--execute'], state(8));
    assert.equal(at.code, 0, at.err);
    assert.equal(item(at).outcome, 'VERIFIED_SUCCESS');
    assert.equal(at.state.bodies[0].deliveryCmds[0].deliveryStrategyCmd.ecpRoi2Goal, 8);
    // the platform names no cap: nothing to hold the goal to but the fixed range, and the result says so
    const none = await go(flags({ '--roi': '9999' }), fresh({ roiOutput: { ecpRoi2Goal: 3.5 } }));
    assert.equal(item(none).blocked, false);
    assert.equal(none.json().checks.roiCap, 'not checked (the platform named no cap)');
    assert.match(joined(none), /carried no roi2UpperBound/);
    // the cap may come as text, as the page coerces it
    assert.equal(item(await go(flags({ '--roi': '8.6' }), state('8.5'))).blocked, true);
    assert.equal(item(await go(flags({ '--roi': '8.5' }), state('8.5'))).blocked, false);
    // a cap of 0 is no cap (the page's `roi2UpperBound || 10000`)
    assert.equal(item(await go(flags({ '--roi': '50' }), state(0))).blocked, false);
});

test('a goal above the platform\'s SUGGESTED goal is only a warning (the page lets it through): the target is not blocked and the result carries the warning', async () => {
    const r = await go([...flags({ '--roi': '4' }), '--execute'], fresh({ roiOutput: { ecpRoi2Goal: 3.5, roi2UpperBound: 8 } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(joined(r), /ROI: 当前设置偏高/);
    const below = await go(flags({ '--roi': '3.5' }), fresh({ roiOutput: { ecpRoi2Goal: 3.5, roi2UpperBound: 8 } }));
    assert.doesNotMatch(joined(below), /当前设置偏高/);
});

test('when the platform refuses the suggestion read or names no outputs, the page goes on without it and so does the run — and the result says the cap was NOT checked', async () => {
    for (const over of [{ roiRefuse: true }, { roiAnswer: { status_code: 0, message: 'success', data: {} } }, { roiAnswer: { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [] } } }]) {
        const r = await go([...flags({ '--roi': '9000' }), '--execute'], fresh(over));
        assert.equal(r.code, 0, `${JSON.stringify(over)} ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
        assert.match(joined(r), /the account's ROI cap was NOT checked/);
        assert.equal(r.json().checks.roiCap, 'not checked (the platform named no cap)');
        assert.equal(r.json().reads.roiSuggestion.available, false);
    }
});

test('a changed SHAPE of a suggestion answer stops the run before anything is sent: SCHEMA_MISMATCH, exit 1, no create', async () => {
    for (const over of [
        { roiAnswer: { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: 'x' } } },
        { roiOutput: { ecpRoi2Goal: 'high' } },
        { roiOutput: { roi2UpperBound: {} } },
        { budgetAnswer: { status_code: 0, message: 'success', data: { budget: 'lots' } } },
    ]) {
        const r = await go([...flags(), '--execute'], fresh(over));
        assert.equal(r.code, 1, JSON.stringify(over));
        assert.match(r.err, /SCHEMA_MISMATCH/);
        assert.deepEqual(r.state.bodies, []);
        closedAll(r);
    }
});

test('--budget suggested and --roi suggested: the platform\'s own suggestion (the page\'s pre-filled values) is sent — whole yuan for the budget, the first output\'s goal — and the result says which', async () => {
    const r = await go([...flags({ '--budget': 'suggested', '--roi': 'suggested' }), '--execute'], fresh({ budgetData: { budget: 520.4, budgetMin: 300, budgetMax: 5000000 }, roiOutput: { ecpRoi2Goal: 3.5, roi2UpperBound: 8 } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const s = r.state.bodies[0].deliveryCmds[0].deliveryStrategyCmd;
    assert.equal(s.budget, '52000000');
    assert.equal(s.ecpRoi2Goal, 3.5);
    assert.deepEqual(r.json().plan.budget, { mode: 'suggested', yuan: '520', units: '52000000' });
    assert.deepEqual(r.json().plan.roi, { mode: 'suggested', value: 3.5 });
    assert.match(joined(r), /The ROI goal is the platform's suggestion/);
    // the first suggestion request carries no goal (there is none yet); the pre-send re-check carries the resolved one
    const inputs = r.state.suggestionBodies.map((b) => b.getSuggestedRoiGoalInputs[0]);
    assert.equal('filledRoi2Goal' in inputs[0], false);
    assert.equal(inputs[1].filledRoi2Goal, 3.5);
    // a suggestion the page's range or cap refuses is refused
    const capped = await go(flags({ '--roi': 'suggested' }), fresh({ roiOutput: { ecpRoi2Goal: 9, roi2UpperBound: 8 } }));
    assert.equal(item(capped).blocked, true);
    assert.match(item(capped).detail, /最大不超过8/);
    const tiny = await go(flags({ '--budget': 'suggested' }), fresh({ budgetData: { budget: 100, budgetMin: 400, budgetMax: 5000 } }));
    assert.equal(item(tiny).blocked, true, 'the suggestion is clamped to 300, which is below the platform\'s own minimum of 400');
    assert.match(item(tiny).detail, /预算不少于400元/);
});

test('--roi suggested / --budget suggested without a usable suggestion are BLOCKED, never a guessed number', async () => {
    for (const [argv, over, pattern] of [
        [flags({ '--roi': 'suggested' }), { roiRefuse: true }, /--roi suggested needs the platform's suggested goal/],
        [flags({ '--roi': 'suggested' }), { roiOutput: { roi2UpperBound: 8 } }, /--roi suggested needs the platform's suggested goal.*no ecpRoi2Goal above 0/],
        [flags({ '--roi': 'suggested' }), { roiOutput: { ecpRoi2Goal: 0, roi2UpperBound: 8 } }, /no ecpRoi2Goal above 0/],
        [flags({ '--roi': 'suggested' }), { roiAnswer: { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: [] } } }, /--roi suggested needs the platform's suggested goal/],
        [flags({ '--roi': 'suggested' }), { roiOutput: { ecpRoi2Goal: 3.456, roi2UpperBound: 8 } }, /suggested ROI goal \(3.456\) is not a goal the page accepts/],
        [flags({ '--budget': 'suggested' }), { budgetRefuse: true }, /--budget suggested needs the platform's suggested budget/],
        [flags({ '--budget': 'suggested' }), { budgetData: { budgetMin: 100 } }, /--budget suggested needs the platform's suggested budget.*no budget/],
    ]) {
        const r = await go([...argv, '--execute'], fresh(over));
        assert.equal(r.code, 1, JSON.stringify(over));
        assert.equal(item(r).outcome, 'FAILED');
        assert.equal(item(r).notSent, true);
        assert.match(item(r).detail, pattern);
        assert.deepEqual(r.state.bodies, []);
        assert.equal(r.json().bodyPreview, null, 'no request could be built');
        closedAll(r);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// Immediately before the send

test('an account with the suggestion-graph flag (the captured account has it): the ROI suggestion is asked the way the page asks it — the baseline first, then the list of two — at the preview AND again just before the send', async () => {
    const whitelist = { inOverallMarketingWhiteList: true, hitCommissionFreeUpgrade: true };
    const preview = await go(flags({ '--roi': '2.5' }), fresh({ whitelist }));
    assert.equal(preview.code, 0, preview.err);
    const inputsOf = (r) => r.state.suggestionBodies.map((b) => b.getSuggestedRoiGoalInputs);
    assert.equal(inputsOf(preview).length, 2, 'the baseline and the goal');
    const [baseline, main] = inputsOf(preview);
    assert.equal(baseline.length, 1);
    assert.equal('filledRoi2Goal' in baseline[0], false, 'the baseline carries no goal');
    assert.equal(baseline[0].whiteListMap.overallMarketingSuggestRoiGraph, true);
    assert.equal(main.length, 2, 'the page\'s list of two');
    assert.ok(main.every((i) => i.filledRoi2Goal === 2.5 && i.whiteListMap.overallMarketingSuggestRoiGraph === true));
    // the fixture's suggested goal is 3.5: 2.5 is below it, so the first input carries the history baseline (the platform named none: 0)
    assert.deepEqual([main[0].baseLineRoi2Goal, main[0].baseLineRoi2GoalType, 'baseLineRoi2Goal' in main[1]], [0, 3, false]);
    assert.match(joined(preview), /suggestion-graph flag.*the baseline first, then the list of two inputs/);
    // the run asks it all again before the send, in the same way
    const run = await go([...flags({ '--roi': '2.5' }), '--execute'], fresh({ whitelist }));
    assert.equal(run.code, 0, run.err);
    const all = inputsOf(run);
    assert.equal(all.length, 4, 'the preview reads and the pre-send reads: baseline + goal, twice');
    assert.deepEqual(all[2], all[0]);
    assert.deepEqual(all[3], all[1]);
    assert.deepEqual(run.seen.filter((s) => s === `POST ${P.suggestion}`).length, 4);
    assert.equal(item(run).outcome, 'VERIFIED_SUCCESS');
    // --roi suggested: the baseline's own answer is the goal the page fills in — asked once, no second request
    const sug = await go(flags({ '--roi': 'suggested' }), fresh({ whitelist }));
    assert.equal(sug.code, 0, sug.err);
    assert.equal(inputsOf(sug).length, 1);
    assert.equal(sug.json().plan.roi.value, 3.5);
    // the cap comes from the request that carries the goal: the baseline's cap (6) and the main answer's (2) differ, and the goal 2.5 is above the second
    const s2 = fresh({ whitelist });
    let n = 0;
    s2.onRead = ({ path }) => { if (path === P.suggestion) { n += 1; s2.roiOutput = { ecpRoi2Goal: 3.5, roi2UpperBound: n % 2 === 1 ? 6 : 2, whiteListMap: { dualCommissionCreationDeliveryLogic: false } }; } };
    const capped = await go(flags({ '--roi': '2.5' }), s2);
    assert.equal(capped.json().blocked.length, 1, JSON.stringify(capped.json().blocked));
    assert.match(capped.json().blocked[0], /最大不超过2$/);
});

test('the pre-send check reads again: a shop that got a plan in between, createInfo gone or turned off, another 抖音号, a cap or a range that moved — STATE_CONFLICT and NOTHING is sent', async () => {
    const cases = [
        ['the shop has a plan now', (state, n) => { if (n.config === 2) state.hasAd = true; }, /这个店铺已经有全店托管计划/],
        ['createInfo is gone', (state, n) => { if (n.config === 2) state.createInfo = undefined; }, /get-config-v2 没有返回 createInfo/],
        ['canCreate turned false', (state, n) => { if (n.config === 2) state.createInfo = { canCreate: false, userInfo: { userId: AWEME } }; }, /createInfo\.canCreate 不是 true/],
        ['another 抖音号', (state, n) => { if (n.config === 2) state.createInfo = { canCreate: true, userInfo: { userId: AWEME2 } }; }, /the 抖音号 the platform names in createInfo changed/],
        ['the multi form appeared', (state, n) => { if (n.config === 2) state.whitelist = { ...state.whitelist }; }, null],
        ['the cap dropped', (state, n) => { if (n.suggestion === 2) state.roiOutput = { ecpRoi2Goal: 3.5, roi2UpperBound: 2 }; }, /ROI目标校验失败：当前设置过高.*最大不超过2/],
        ['the budget range moved', (state, n) => { if (n.budget === 2) state.budgetData = { budget: 800, budgetMin: 500, budgetMax: 6000 }; }, /日预算校验失败：预算不少于500元/],
    ];
    for (const [title, hook, reason] of cases) {
        const state = fresh();
        const n = { config: 0, suggestion: 0, budget: 0 };
        state.onRead = ({ path: p }) => {
            if (p === P.config) n.config += 1;
            if (p === P.suggestion) n.suggestion += 1;
            if (p === P.budgetSuggestion) n.budget += 1;
            hook(state, n);
        };
        const r = await go([...flags(), '--execute'], state);
        if (reason === null) {
            // a hook that changes nothing the page reads: the run goes through (the control for the cases above)
            assert.equal(r.code, 0, `${title}: ${r.err}`);
            assert.equal(state.bodies.length, 1, title);
            continue;
        }
        assert.equal(r.code, 1, `${title}: ${r.err}`);
        assert.deepEqual(state.bodies, [], `${title}: nothing was sent`);
        assert.equal(item(r).outcome, 'STATE_CONFLICT', title);
        assert.match(item(r).detail, reason, title);
        assert.equal(r.json().platformWrites, 0, title);
        assert.deepEqual(r.seen.filter((s) => s === CREATE), [], title);
        assert.deepEqual(r.seen.slice(-PRESEND_READS.length), PRESEND_READS, `${title}: the pre-send reads were the last thing done`);
        closedAll(r);
    }
});

test('a rejection by the order_create risk decision is a STOP (76): at the pre-send read the run ends with nothing sent and says so; at the first read (a preview too) no suggestion is asked', async () => {
    const state = fresh();
    let risks = 0;
    state.onRead = ({ path: p }) => { if (p === P.riskDefense) { risks += 1; if (risks === 2) state.riskDecision = { decision: { reject: true, rejectShowMsg: '测试用的风控拒绝' } }; } };
    const r = await go([...flags(), '--execute'], state);
    assert.equal(r.code, 76, r.err);
    assert.deepEqual(state.bodies, []);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false);
    assert.equal(r.json().platformWrites, 0);
    closedAll(r);
    const first = await go(flags(), fresh({ riskDecision: { decision: { reject: true } } }));
    assert.equal(first.code, 76, first.err);
    assert.deepEqual(first.seen, [...GATE_READS, `GET ${P.riskDefense}`]);
    closedAll(first);
});

test('a login or a wall in a READ stops the run before any write: 77 / 76, nothing created, every transport closed', async () => {
    const login = await go([...flags(), '--execute'], fresh({ configAnswer: { status_code: 40101, message: '登录信息已失效，请重新登录' } }));
    assert.equal(login.code, 77, login.err);
    assert.deepEqual(writesOf(login), []);
    assert.deepEqual(login.seen, GATE_READS);
    closedAll(login);
    const state = fresh();
    const inner = platform(state);
    const factory = pageFactory(async (req) => (req.url.pathname === P.option
        ? raw({ sent: true, status: 429, responseURL: req.url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] })
        : inner(req)));
    const walled = await runCommand([...flags(), '--execute'], cmd, 'plan-create-shop', factory);
    assert.equal(walled.code, 76, walled.err);
    assert.deepEqual(state.bodies, []);
    assert.deepEqual(seenOf(factory), [`GET ${P.userInfo}`, `GET ${P.whitelist}`, `GET ${P.option}`]);
    assert.equal(factory.closed, factory.made);
});

test('a read that breaks stops the run before any write and says which read: SCHEMA_MISMATCH, nothing sent', async () => {
    for (const [over, words] of [
        [{ accountType: 'one' }, /user\/info.*ecpAccountType/],
        [{ whitelist: { inUniShopMultiUid: 'yes' } }, /get-whitelist.*inUniShopMultiUid/],
        [{ option: { supportUniPromShop: 'yes', supportNoAweme: false } }, /get-option.*supportUniPromShop/],
        [{ configAnswer: { status_code: 0, message: 'success', data: { hasAd: 'x' } } }, /get-config-v2.*hasAd/],
        [{ createInfo: { canCreate: 'yes', userInfo: { userId: AWEME } } }, /createInfo\.canCreate/],
        [{ createInfo: { canCreate: true, userInfo: { userId: 12.5 } } }, /createInfo\.userInfo\.userId/],
        [{ riskDecision: { decision: { reject: 'no' } } }, /get-account-risk-defense.*reject/],
    ]) {
        const r = await go([...flags(), '--execute'], fresh(over));
        assert.equal(r.code, 1, JSON.stringify(over));
        assert.match(r.err, /SCHEMA_MISMATCH/, JSON.stringify(over));
        assert.match(r.err, words, JSON.stringify(over));
        assert.deepEqual(r.state.bodies, [], JSON.stringify(over));
        closedAll(r);
    }
    const platformError = await go(flags(), fresh({ configAnswer: { status_code: 50001, message: '系统繁忙' } }));
    assert.equal(platformError.code, 1);
    assert.match(platformError.err, /PLATFORM_ERROR.*50001.*系统繁忙/);
    closedAll(platformError);
});

// ---------------------------------------------------------------------------------------------------------------------
// What the platform answers to the write

const ANSWERS = [
    ['ok: the plan exists and reads back as asked', 'ok', 0, 'VERIFIED_SUCCESS'],
    ['the adId comes as a JSON number that holds exactly', 'number', 0, 'VERIFIED_SUCCESS'],
    ['the answer names only an orderId: the shop config names the plan', 'orderonly', 0, 'VERIFIED_SUCCESS'],
    ['an empty data (the plan exists): found through the shop config, never a success from the answer alone', 'noid', 1, 'OBSERVED_DESIRED_STATE'],
    ['the answer is lost after the platform applied the write', 'lost', 1, 'OBSERVED_DESIRED_STATE'],
    ['an empty 200 (the plan exists)', 'empty', 1, 'OBSERVED_DESIRED_STATE'],
    ['the adId is a number above 2^53 (its digits are lost)', 'bignum', 1, 'OBSERVED_DESIRED_STATE'],
    ['an empty data and nothing was created', 'noid-lost', 1, 'INDETERMINATE'],
    ['the connection drops and nothing was created', 'lost-nothing', 1, 'INDETERMINATE'],
    ['the platform accepts and stores something else (name and budget differ)', 'ignored', 1, 'ACCEPTED_UNVERIFIED'],
    ['the platform refuses AND the plan exists (the object contradicts the refusal)', 'refuse-applied', 1, 'INDETERMINATE'],
];
for (const [title, write, exit, outcome] of ANSWERS) {
    test(`the platform's answer — ${title}: ${outcome}, exit ${exit}, ONE create, never retried`, async () => {
        const r = await go([...flags(), '--execute'], fresh({ write }));
        assert.equal(r.code, exit, r.err);
        assert.equal(item(r).outcome, outcome);
        assert.equal(writesOf(r).length, 1, 'never retried');
        assert.equal(r.json().platformWrites, 1);
        assert.deepEqual(r.json().restore, [], 'a create is not undone by writing the other way');
        closedAll(r);
        noSecrets(r);
    });
}

test('a lost answer that DID create the plan: the run finds it through the shop config (by the name it sent), reads it back and prints the way back for the id it found', async () => {
    const r = await go([...flags(), '--execute'], fresh({ write: 'lost' }));
    assert.equal(r.json().created.adId, PLAN_ID);
    assert.deepEqual(r.json().reads.lookup, { by: 'config', hasAd: true, nameMatches: true });
    assert.equal(r.json().wayBack.pause, `qianchuan plan-switch --id ${PLAN_ID} --to off`);
    assert.deepEqual(r.seen.slice(-4), [CREATE, `GET ${P.config}`, DETAIL, `GET ${P.config}`]);
    // a lost answer and no plan: nothing to print a way back for
    const none = await go([...flags(), '--execute'], fresh({ write: 'lost-nothing' }));
    assert.equal(none.json().created, null);
    assert.equal(none.json().wayBack, null);
    assert.deepEqual(none.json().reads.lookup, { by: 'config', hasAd: false, nameMatches: false });
    assert.deepEqual(none.seen.slice(-2), [CREATE, `GET ${P.config}`], 'one lookup, nothing else');
    // the shop has a plan that is NOT the one this run named (another name): it is not this run's plan
    const state = fresh({ write: 'lost-nothing' });
    state.onRead = ({ method, path: p }) => { if (method === 'POST' && p === P.create) state.hasAd = true; };
    const stranger = await go([...flags(), '--execute'], state);
    assert.equal(stranger.json().created, null);
    assert.equal(item(stranger).outcome, 'INDETERMINATE');
    assert.deepEqual(stranger.json().reads.lookup, { by: 'config', hasAd: true, nameMatches: false });
});

test('an answer that names only an orderId is looked up the same way: the plan is found by name and the orderId is reported; the way back is for the plan found', async () => {
    const r = await go([...flags(), '--execute'], fresh({ write: 'orderonly' }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.deepEqual(r.json().reads.lookup, { by: 'config', hasAd: true, nameMatches: true });
    assert.equal(r.json().wayBack.delete, `qianchuan plan-delete --id ${PLAN_ID}`);
});

test('a lost answer and a config that contradicts itself (hasAd false, yet it names a plan of this name): the plan is NOT taken as found — INDETERMINATE, nothing read back, no way back printed', async () => {
    const state = fresh({ write: 'noid' });
    state.onRead = ({ path, body }) => {
        // once the create has been handled the platform's config names the plan — but says the shop has none
        if (path === P.create) {
            state.configAnswer = { status_code: 0, message: 'success', data: { hasAd: false, hasAvailableAd: true, availableAdId: PLAN_ID, availableAdInfo: { id: PLAN_ID, name: body.orderName, marGoal: 1, autoManageCmd: { adlabScene: 1 } } } };
        }
    };
    const r = await go([...flags(), '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(r.seen.filter((s) => s === DETAIL).length, 0, 'the plan was not read back: it was not found');
    assert.equal(r.json().wayBack, null);
    assert.equal(r.json().created, null);
    assert.deepEqual(r.json().reads.lookup, { by: 'config', hasAd: false, nameMatches: false });
    assert.equal(writesOf(r).length, 1);
});

test('an answer that names only an orderId and a plan the run cannot find: ACCEPTED_UNVERIFIED (the platform said yes, nothing could be read), the orderId is reported, and stderr says there is no way back to print — look in the 全店托管 list', async () => {
    const r = await go([...flags(), '--execute'], fresh({ write: 'orderonly-lost' }));
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.deepEqual(r.json().created, { adId: null, orderId: ORDER_ID });
    assert.equal(r.json().wayBack, null);
    assert.match(r.err, /note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 全店托管 list before pausing or deleting it\./);
    assert.equal((r.err.match(/named an orderId but no plan id/g) ?? []).length, 1, 'said once');
    assert.equal(writesOf(r).length, 1, 'never re-sent');
    // a plan that is found by name has a way back and no such note
    const found = await go([...flags(), '--execute'], fresh({ write: 'orderonly' }));
    assert.doesNotMatch(found.err, /named an orderId but no plan id/);
});

test('the platform refuses: FAILED with its own words, exit 1, ONE create, and the read-back finds no plan (the shop still has none)', async () => {
    const r = await go([...flags(), '--execute'], fresh({ write: 'refuse' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /40001 — 日预算不满足要求/);
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(writesOf(r).length, 1);
    assert.equal(r.json().created, null);
    assert.equal(r.json().wayBack, null);
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.seen.at(-1), `GET ${P.config}`, 'the read-back looked at the shop config');
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76, and the run says the write was sent; a login gone in it: exit 77', async () => {
    const wall = await go([...flags(), '--execute'], fresh({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), CREATE, 'nothing was read after the wall');
    assert.equal(wall.json().platformWrites, 1);
    closedAll(wall);
    const login = await go([...flags(), '--execute'], fresh({ write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    assert.equal(login.json().stop.requestSent, true);
    assert.equal(login.seen.at(-1), CREATE);
    closedAll(login);
});

test('a request the page could not even start: FAILED, notSent, platformWrites 0, exit 1 — the run does not claim it was sent, and no lookup is made', async () => {
    const r = await go([...flags(), '--execute'], fresh({ write: 'notsent' }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.match(r.json().note, /request: what was prepared; it was NOT sent/);
    assert.equal(r.seen.at(-1), CREATE);
});

test('the read-back compares EVERY field the create sets: change one on the stored plan and the target is not VERIFIED — ACCEPTED_UNVERIFIED, naming the field', async () => {
    const tampers = {
        marGoal: (d) => { d.adDetailInfo.marGoal = 2; },
        budget: (d) => { d.adDetailInfo.budget = '1'; },
        budgetMode: (d) => { d.adDetailInfo.budgetMode = 1; },
        smartBidType: (d) => { d.adDetailInfo.smartBidType = 7; },
        ecpRoi2Goal: (d) => { d.adDetailInfo.ecpRoi2Goal = 9.9; },
        deepExternalAction: (d) => { d.adDetailInfo.deepExternalAction = 326; },
        scheduleType: (d) => { d.adDetailInfo.scheduleType = 2; },
        qcpxMode: (d) => { d.adDetailInfo.qcpxMode = 1; },
        adlabScene: (d) => { d.adDetailInfo.autoManageCmd.adlabScene = 0; },
        adlabMode: (d) => { d.adDetailInfo.autoManageCmd.adlabMode = 2; },
        enableAutoManage: (d) => { d.adDetailInfo.autoManageCmd.enableAutoManage = false; },
        overallRoiCostItems: (d) => { d.adDetailInfo.overallRoiCostItems = [3]; },
        aweme: (d) => { d.boundUser = [{ userId: AWEME2, awemeUserInfo: { id: AWEME2 } }]; },
        enableAigcCreative: (d) => { d.adDetailInfo.autoManageCmd.enableAigcCreative = false; },
    };
    const fields = shopExpectations({ userId: AWEME, budgetUnits: '1', roi: 1, aigc: true }).map((e) => e.field);
    assert.deepEqual(Object.keys(tampers), fields, 'one tamper per compared field');
    for (const [field, tamper] of Object.entries(tampers)) {
        const r = await go([...flags(), '--execute'], fresh({ tamper }));
        assert.equal(r.code, 1, field);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', field);
        assert.match(item(r).detail, new RegExp(`${field}: requested`), field);
        assert.equal(writesOf(r).length, 1, field);
        // only the tampered field is named
        const named = fields.filter((f) => new RegExp(`(^|[ ;,])${f}: requested`).test(item(r).detail));
        assert.deepEqual(named, [field], field);
    }
    // the name is the main value: a plan stored under another name reads "a later read shows …"
    const renamed = await go([...flags(), '--execute'], fresh({ tamper: (d) => { d.adDetailInfo.name = '别的名字'; } }));
    assert.equal(item(renamed).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(renamed).detail, /a later read shows 别的名字/);
    // the same run, untouched, is VERIFIED
    assert.equal(item(await go([...flags(), '--execute'], fresh())).outcome, 'VERIFIED_SUCCESS');
});

test('a read-back the platform cannot answer yet (the detail is not there): the write stays ACCEPTED_UNVERIFIED with the reason, exit 1 — never verified, never retried', async () => {
    const r = await go([...flags(), '--execute'], fresh({ detailLag: true }));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*no plan detail/);
    assert.equal(writesOf(r).length, 1);
    assert.equal(r.json().created.adId, PLAN_ID, 'the id the answer named is kept for the operator');
    assert.equal(r.json().wayBack.pause, `qianchuan plan-switch --id ${PLAN_ID} --to off`);
});

test('a detail whose values are not what a plan holds is a changed answer, said as such: a cost-item list with text, a budget that is an object — ACCEPTED_UNVERIFIED with the verification read failed', async () => {
    for (const tamper of [(d) => { d.adDetailInfo.overallRoiCostItems = ['a']; }, (d) => { d.adDetailInfo.budget = { x: 1 }; }]) {
        const r = await go([...flags(), '--execute'], fresh({ tamper }));
        assert.equal(r.code, 1);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
        assert.match(item(r).detail, /verification read failed/);
        assert.doesNotMatch(item(r).detail, /\[object Object\]/);
        assert.equal(writesOf(r).length, 1);
    }
});

test('the AIGC field: sent as on when the page shows it for the 抖音号, nothing when it hides it (a 合作达人), and the read-back does not ask the platform for a value that was never set', async () => {
    const hidden = fresh({ createInfo: { canCreate: true, userInfo: { userId: AWEME, authTypes: [3] } } });
    const r = await go([...flags(), '--execute'], hidden);
    assert.equal(r.code, 0, r.err);
    const sentBody = hidden.bodies[0];
    assert.equal(Object.hasOwn(sentBody.autoManageCmd, 'enableAigcCreative'), false);
    assert.equal(JSON.stringify(sentBody), JSON.stringify(expectedBody({ name: sentBody.orderName, aigc: null })));
    assert.deepEqual(r.json().plan.aigc, { sent: null });
    assert.match(joined(r), /hides the AIGC 动态创意 switch/);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const shown = fresh({ createInfo: { canCreate: true, userInfo: { userId: AWEME, authTypes: [2] } } });
    const s = await go([...flags(), '--execute'], shown);
    assert.equal(shown.bodies[0].autoManageCmd.enableAigcCreative, true);
    assert.deepEqual(s.json().plan.aigc, { sent: true });
});

test('a 抖音号 id the platform sends as a JSON NUMBER is not guessed at: the run stops before anything is sent (SCHEMA_MISMATCH) — no create with a number turned into text, no AIGC switch silently left out; the same digits as text are the id', async () => {
    for (const userId of [920000000000011, 12345]) {
        for (const extra of [[], ['--execute']]) {
            const state = fresh({ createInfo: { canCreate: true, userInfo: { userId } } });
            const r = await go([...flags(), ...extra], state);
            assert.equal(r.code, 1, `${userId} ${extra}: ${r.err}`);
            assert.match(r.err, /SCHEMA_MISMATCH.*"createInfo\.userInfo\.userId" is a number, not text of digits/);
            assert.deepEqual(state.bodies, [], 'nothing was sent');
            assert.deepEqual(r.seen, GATE_READS, 'stopped at the config read');
            closedAll(r);
        }
    }
    // the same id as text: the body carries it as text and the AIGC switch is sent on, as the page sends it for a 抖音号 of this kind
    const state = fresh({ createInfo: { canCreate: true, userInfo: { userId: '920000000000011' } } });
    const ok = await go([...flags(), '--execute'], state);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(state.bodies[0].extra.boundUserID, ['920000000000011']);
    assert.equal(state.bodies[0].autoManageCmd.enableAigcCreative, true);
});

test('afterConfig is information and tells the truth: once the plan exists the shop\'s config names THIS plan (namesThisPlan true), another plan or none (false) — the verdict does not depend on it', async () => {
    const same = await go([...flags(), '--execute'], fresh());
    assert.deepEqual(same.json().reads.afterConfig, { hasAd: true, namesThisPlan: true, existingAdlabScene: 1 });
    // the config names ANOTHER plan once the read-back has been done (the detail is read first, the config after it)
    const state = fresh();
    state.onRead = ({ path: p }) => { if (p === P.detail) state.configAnswer = existingWithCreateInfo; };
    const other = await go([...flags(), '--execute'], state);
    assert.equal(other.code, 0, other.err);
    assert.equal(item(other).outcome, 'VERIFIED_SUCCESS', 'the plan that was read back is the one that was asked for: the config is information only');
    assert.deepEqual(other.json().reads.afterConfig, { hasAd: true, namesThisPlan: false, existingAdlabScene: 1 });
    // the config has not caught up: no plan at all
    const lag = fresh();
    lag.onRead = ({ path: p }) => { if (p === P.detail) lag.configAnswer = configAnswer({ hasAd: false, hasAvailableAd: false, hasUndeletedAd: false, createInfo: CAN_CREATE }); };
    const late = await go([...flags(), '--execute'], lag);
    assert.equal(item(late).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(late.json().reads.afterConfig, { hasAd: false, namesThisPlan: false, existingAdlabScene: null });
});

test('the 抖音号 in the request is the one createInfo names, wherever the fixture puts it; the account appears only in the query', async () => {
    const state = fresh({ createInfo: { canCreate: true, userInfo: { userId: AWEME2 } } });
    const r = await go([...flags(), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const body = state.bodies[0];
    assert.equal(JSON.stringify(body), JSON.stringify(expectedBody({ name: body.orderName, uid: AWEME2 })));
    assert.equal(JSON.stringify(body).includes(AWEME), false);
    assert.equal(JSON.stringify(body).includes(AAVID), false);
    assert.equal(writesOf(r)[0].query.aavid, AAVID);
    assert.equal(JSON.parse(r.factory.sent.find((s) => s.path === P.budgetSuggestion).body).awemeId, AWEME2, 'the budget suggestion asks for the same 抖音号');
});

