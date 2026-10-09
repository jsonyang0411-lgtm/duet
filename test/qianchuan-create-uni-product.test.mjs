import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import * as cmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { createdIds, expectationsOf, parseCreateAnswer, readPlanAgreement, requestOf } from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { checkBudget } from '../src/commands/qianchuan/create-body.mjs';
import {
    AAVID, AWEME, AWEME2, CREATE, DETAIL, GFVERSION, LIST, NAME, NICK, NOBID_READS, NOBID_WHITELIST, ORDER_ID, OTHER_AAVID, OTHER_SHOP, P, P1, P2, P3, PICKS, PLAN_ID,
    CUSTOM_READS, GATE_READS, READS, ROI_READ, SAFE_ID, SAFE_ORDER_ID, SHOP, awemeRow, closedAll, flags, fresh, item, makeGo, makeGoRecordingStderr, noSecrets, nobidFlags, product, writesOf,
} from './qianchuan-create-helpers.mjs';

// The write `qianchuan plan-create-uni-product` (QC-06-a): the whole matrix of test/write-reference.test.mjs against a fake 千川 platform behind the REAL page
// transport, and the request FIDELITY check — the request the command sends equals, literally, the one derived from the create page's own code (create-body.mjs
// cites each transformer). The platform's answers use only shapes that code reads or a capture shows. Every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-uni-product');
const goRec = makeGoRecordingStderr(cmd, 'plan-create-uni-product');
const writes = writesOf;

// What the page's form engine merges for the default fixture (one 控成本 plan, two products, the 长期投放 schedule, 智能优惠券 off, AIGC on): the wire text, key order included.
const EXPECTED_BODY = {
    aavid: AAVID, marGoal: 1, campaignScene: 0, campaignType: 1, orderChannel: 1,
    extra: { boundUserID: [AWEME] },
    autoManageCmd: { enableAutoManage: true, autoManageStrategyCmd: 0, enableFollowMaterial: false, enableAutoPause: false, adlabMode: 1, enableSmartSelectMaterial: true, enableAigcCreative: true, enableStarCreative: false },
    deliveryCmds: [{
        createCreativeInfo: { creativeSetting: { iesCoreUserId: AWEME }, enableSelfSelectMaterial: false },
        deliveryExtra: {},
        deliveryStrategyCmd: { budgetMode: 0, deepExternalAction: 576, smartBidType: 0, overallROICostItems: [], budget: '30050000', ecpRoi2Goal: 2.5, scheduleType: 1, QCPXMode: 1 },
        promotionObjectCmd: { iesCoreUserId: AWEME, productIDs: [P1, P2], productChannels: { [P1]: 3 }, productTagList: { [P1]: [101, 102] } },
        createMultiProductsCreative: [P1, P2].map((productId) => ({
            productId, isUserEdit: false,
            createCreativeInfo: { creativeType: 2, creativeSetting: { iesCoreUserId: AWEME, creativeSource: NICK, hideInAweme: true }, proceduralCreative: { blockVideoMaterial: [], blockImageMaterials: [] } },
        })),
    }],
    UTMParams: { Campaign: '', Medium: '', Source: '', Term: '', Content: '', Id: '' },
    orderName: NAME,
};

test('the fixture tells its fields apart: every id, name and code the tests feed the command has its own value', () => {
    const values = [AAVID, SHOP, AWEME, AWEME2, P1, P2, P3, PLAN_ID, ORDER_ID, NAME, NICK, OTHER_AAVID, OTHER_SHOP];
    assert.equal(new Set(values).size, values.length);
    assert.notEqual(awemeRow().awemeUserInfo.name, awemeRow().awemeUserInfo.uniqueId);
});

test('a preview READS (account facts, the 抖音号, the products, the two name checks) and writes nothing: no create POST, platformWrites 0, exit 0, the whole request in the result', async () => {
    const r = await go(flags(), fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, CUSTOM_READS);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.command, 'plan-create-uni-product');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['adId', 'new-1', '(not created yet)', NAME, 'PREVIEW']);
    assert.match(res.note, /nothing was written; add --execute/);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, P.create);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.equal(res.request.body.deliveryCmds[0].deliveryStrategyCmd.ecpRoi2Goal, 2.5);
    assert.equal(res.request.headers, undefined, 'never headers');
    assert.deepEqual({ ...res.bodyPreview, aavid: AAVID }, EXPECTED_BODY, 'bodyPreview is the body with only the account hidden');
    assert.equal(res.bodyPreview.aavid, '<aavid>');
    assert.deepEqual(res.evidence.grade, 'B');
    assert.equal(res.created, null);
    assert.equal(res.wayBack, null);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.match(r.err, /evidence grade B/);
    noSecrets(r);
    closedAll(r);
});

test('a real create, with the identity check first: identity, the reads, ONE create POST, the read-back by the adId in the answer — VERIFIED_SUCCESS, the way back, no restore', async () => {
    const r = await go([...flags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`, ...CUSTOM_READS, ...GATE_READS, ROI_READ, ...PICKS, CREATE, DETAIL]);
    assert.equal(writes(r).length, 1);
    assert.equal(r.factory.ledger.filter((l) => l.purpose === 'write').length, 1, 'the ledger counts exactly one write');
    assert.equal(r.factory.ledger[0].purpose, 'identity-precheck');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, NAME);
    assert.match(item(r).detail, /acknowledged this target with no reported error, and a re-read shows the requested value/);
    assert.deepEqual(res.created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.deepEqual(res.restore, [], 'a create is not undone by writing the other way');
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.deepEqual(res.wayBack, { pause: `qianchuan plan-switch --id ${PLAN_ID} --to off`, delete: `qianchuan plan-delete --id ${PLAN_ID} (a delete: it cannot be undone)` });
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.match(res.note, /request: what was sent/);
    assert.equal(r.state.plans[PLAN_ID].adDetailInfo.id, PLAN_ID, 'the fake platform holds the plan the command asked to have created');
    noSecrets(r);
    closedAll(r);
});

test('FIDELITY: the create request is exactly what the page\'s transformers merge — method, path, query, the JSON text (key order included), Content-Type, and a valid qc-auth over that text', async () => {
    const r = await go([...flags(), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [s] = writes(r);
    assert.equal(s.method, 'POST');
    assert.equal(s.path, P.create);
    assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(s.body, JSON.stringify(EXPECTED_BODY), 'the literal wire text of the page\'s merged body');
    const headers = Object.fromEntries(s.headers);
    assert.deepEqual(s.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.equal(headers['Content-Type'], 'application/json');
    assert.match(headers['qc-date'], /^\d{13}$/);
    assert.match(headers['qc-key'], /^[0-9a-z]{8}$/);
    const signed = [headers['qc-key'], [s.body, 'POST', P.create, headers['qc-date']].join('M#N'), headers['qc-key']].join('X&Y').toUpperCase();
    assert.equal(headers['qc-auth'], crypto.createHash('md5').update(signed).digest('hex'), 'the signature covers the bytes that were sent');
    // the account is the same everywhere the request names one
    assert.equal(s.query.aavid, JSON.parse(s.body).aavid);
    // the reads carried no signature header; the two POST reads did
    const readsSent = r.factory.sent.filter((x) => x.path !== P.create);
    assert.deepEqual(readsSent.filter((x) => x.headers.length > 0).map((x) => x.path), [P.productDetail, P.nameExists, P.roiSuggestion, P.roiSuggestion]);
    closedAll(r);
});

test('another login than the expected shop: exit 79 and NOTHING else is sent — not a read, not the write', async () => {
    const r = await go([...flags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh({ shop: OTHER_SHOP }));
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`]);
    assert.deepEqual(r.state.bodies, []);
    closedAll(r);
});

test('without --expect-* a real write says so once on stderr and still goes out (the tool adds no gate)', async () => {
    const r = await go([...flags(), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
    assert.equal(writes(r).length, 1);
    closedAll(r);
});

test('--aavid overrides the tab\'s account everywhere the request names one (query and body), and the write is asked as that account', async () => {
    const r = await go([...flags(), '--aavid', OTHER_AAVID, '--execute'], fresh({ aavid: OTHER_AAVID }));
    assert.equal(r.code, 0, r.err);
    const [s] = writes(r);
    assert.equal(s.query.aavid, OTHER_AAVID);
    assert.equal(JSON.parse(s.body).aavid, OTHER_AAVID);
    for (const read of r.factory.sent) assert.equal(read.query.aavid, OTHER_AAVID, read.path);
    closedAll(r);
});

// ---------------------------------------------------------------------------------------------------------------------
// what the page's own rules block: nothing is sent, the words are the page's

const BLOCKED = [
    ['the name is already taken', { takenNames: new Set([NAME]) }, /计划名称重复，请修改/],
    ['the name has a dangerous word', { dangerWords: ['违禁词', '另一个'] }, /计划名称含敏感词“违禁词”等2个/],
    ['a product the platform does not know', { products: { [P1]: product(P1) } }, /商品详情里没有这些商品：<digits>/],
    ['a product that cannot be delivered', { products: { [P1]: product(P1), [P2]: product(P2, { desc: { 3: 'x', 8: 'y' } }) } }, /当前存在1个商品暂不支持投放：<digits>（3\/8）/],
    ['the 抖音号 is not among the account\'s', { awemes: [awemeRow({ userId: AWEME2, awemeUserInfo: { id: AWEME2, name: 'n', uniqueId: 'u', showId: 's', shortId: 'h' } })] }, /抖音号不在本账户绑定的抖音号里/],
    ['the 抖音号 has no shop permission', { awemes: [awemeRow({ hasShopPermission: false })] }, /抖音号校验失败：该抖音号暂无商品短视频带货权限，该权限不等同于橱窗带货权限/],
    ['the 抖音号 has applied and waits', { awemes: [awemeRow({ productUniPromApplyInfo: { applyType: 0, canApply: true, canControl: false, hasApplied: true, hasAuthorized: false } })] }, /抖音号校验失败：暂无该抖音号商品全域投放权限/],
    ['the 抖音号 is controlled by another account', { awemes: [awemeRow({ productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: true, hasApplied: false, hasAuthorized: false } })] }, /已授权给其他账户/],
];

test('what the page\'s own rules block: FAILED with the page\'s words and NOTHING sent in a run; a preview shows the same words, no request, exit 0', async () => {
    for (const [why, over, words] of BLOCKED) {
        const pre = await go(flags(), fresh(over));
        assert.equal(pre.code, 0, `${why}: ${pre.err}`);
        assert.equal(item(pre).blocked, true, why);
        assert.equal(item(pre).outcome, 'PREVIEW', why);
        assert.match(item(pre).detail, words, why);
        assert.equal(pre.json().request, undefined, `${why}: nothing would be sent, so there is no request to show`);
        assert.equal(pre.json().blocked.length > 0, true);
        assert.doesNotMatch(pre.json().blocked.join(' '), /<digits>/, `${why}: the unmasked reason is in "blocked" (the write base masks the item detail)`);
        const run = await go([...flags(), '--execute'], fresh(over));
        assert.equal(run.code, 1, why);
        assert.equal(item(run).outcome, 'FAILED', why);
        assert.equal(item(run).notSent, true, why);
        assert.match(item(run).detail, words, why);
        assert.deepEqual(writes(run), [], why);
        assert.equal(run.json().platformWrites, 0, why);
        assert.equal(run.json().created, null, why);
        closedAll(pre);
        closedAll(run);
    }
});

test('the unmasked reasons name the products (the item detail shows digit runs as <digits>): a missing product and an undeliverable one', async () => {
    const missing = await go(flags(), fresh({ products: { [P1]: product(P1) } }));
    assert.deepEqual(missing.json().blocked, [`商品详情里没有这些商品：${P2}`]);
    const stuck = await go(flags(), fresh({ products: { [P1]: product(P1), [P2]: product(P2, { desc: { 3: 'x', 8: 'y' } }) } }));
    assert.deepEqual(stuck.json().blocked, [`当前存在1个商品暂不支持投放：${P2}（3/8）`]);
});

test('several page rules broken at once are all named; the plan is one target and is blocked once', async () => {
    const r = await go([...flags(), '--execute'], fresh({ takenNames: new Set([NAME]), dangerWords: ['违禁词'], awemes: [awemeRow({ hasShopPermission: false })] }));
    assert.equal(r.code, 1);
    for (const words of [/计划名称重复/, /敏感词/, /抖音号校验失败/]) assert.match(item(r).detail, words);
    assert.equal(r.json().items.length, 1);
    assert.deepEqual(writes(r), []);
});

test('an aweme list that is not read to its end does not say "not among them": the reason names the listing', async () => {
    const many = Array.from({ length: 205 }, (_, i) => awemeRow({ userId: `92000000000003${String(i).padStart(3, '0')}` }));
    const r = await go(flags(), fresh({ awemes: many }));
    assert.match(item(r).detail, /没有在读到的前几页绑定抖音号里找到（列表没有读完）/);
    assert.equal(r.json().reads.awemeListComplete, false);
});

// ---------------------------------------------------------------------------------------------------------------------
// what the platform answers to the create

const runWith = (write, extra = [], over = {}) => go([...flags(), '--execute', ...extra], fresh({ write, ...over }));

test('the platform refuses: FAILED with its own words, ONE write, and the name lookup that finds nothing leaves it FAILED (the read-back neither confirms nor contradicts)', async () => {
    const r = await runWith('refuse');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 日预算不满足要求/);
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(writes(r).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().reads.lookup.found, 0);
    assert.equal(r.json().created, null);
    assert.equal(r.json().wayBack, null);
    assert.equal(r.seen.at(-1), LIST, 'the read-back looked for the plan by name');
    closedAll(r);
});

test('the platform refuses but a plan of that name exists: the refusal and the object disagree — INDETERMINATE, and the plan is named', async () => {
    const r = await runWith('refuse-applied');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the platform REFUSED this write \(.*40001.*\), but a later read shows the requested value/);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: null }, 'the plan the lookup found');
    assert.equal(r.json().reads.lookup.found, 1);
    assert.equal(writes(r).length, 1);
});

test('the answer is lost after the platform created the plan: INDETERMINATE, then the plan is found BY NAME and read — OBSERVED_DESIRED_STATE, never a success, never sent again', async () => {
    const r = await runWith('lost');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(r).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: null });
    assert.deepEqual(r.json().reads.lookup, { by: 'name', found: 1 });
    assert.deepEqual(r.seen.slice(-3), [CREATE, LIST, DETAIL]);
    assert.deepEqual(r.json().restore, [], 'no restore for a create, whatever its outcome');
    closedAll(r);
});

test('the answer is lost and TWO plans carry the name: the lookup is ambiguous, so the run does not pick one — INDETERMINATE, both counted, no created id reported', async () => {
    const r = await runWith('lost', [], { listed: [{ id: '1000000000000000201', name: NAME }] });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.deepEqual(r.json().reads.lookup, { by: 'name', found: 2 });
    assert.equal(r.json().created, null, 'no adId is claimed when two plans fit');
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(r.seen.at(-1), LIST, 'the detail of neither plan was read');
    assert.equal(writes(r).length, 1);
});

test('the answer is lost and nothing was created: INDETERMINATE stays (the lookup found no plan of that name), exit 1, one write', async () => {
    const r = await runWith('lost-nothing');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.match(item(r).detail, /the write was sent but there is no usable answer/);
    assert.match(item(r).detail, /re-read did not return this target/);
    assert.equal(r.json().reads.lookup.found, 0);
    assert.equal(writes(r).length, 1);
});

test('an empty 200 is not an answer: INDETERMINATE, then the name lookup — OBSERVED_DESIRED_STATE when the plan is there', async () => {
    const r = await runWith('empty');
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(r.code, 1);
    assert.equal(writes(r).length, 1);
});

test('the platform accepts and stored something else: ACCEPTED_UNVERIFIED — the name that does not match is the primary check, the fields that do not match are listed by name', async () => {
    const r = await runWith('ignored');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /the platform reported no error for this target, but a later read shows 别的名字, not the requested 测试商品全域A/);
    const only = await runWith('ignored-budget');
    assert.equal(item(only).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(only).detail, /a re-read shows the requested value, but 1 other field\(s\) this request also set read differently — budget: requested 30050000, read 1/);
    assert.equal(only.code, 1);
    assert.equal(writes(only).length, 1);
});

test('the read-back cannot see the plan yet (the detail is not there): the create stays ACCEPTED_UNVERIFIED and says the verification read failed — never VERIFIED', async () => {
    const r = await runWith('ok', [], { detailLag: true });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*no plan detail/);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: ORDER_ID }, 'the ids the answer named are still reported');
});

test('an answer that names neither an adId nor an orderId is an anomaly (the page counts it as a failed create): INDETERMINATE, the plan is found by name', async () => {
    const r = await runWith('noid');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.json().anomalies.join(' '), /carries neither an adId nor an orderId/);
    assert.equal(r.json().reads.lookup.found, 1);
    assert.equal(r.json().created.adId, PLAN_ID);
    const none = await runWith('noid-lost');
    assert.equal(item(none).outcome, 'INDETERMINATE');
    assert.equal(none.json().created, null);
});

test('an answer with only an orderId is a success by the page\'s rule; the plan is read by name (no adId), and matching fields make it VERIFIED', async () => {
    const r = await runWith('orderonly');
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: ORDER_ID }, 'the adId came from the lookup');
    assert.equal(r.json().reads.lookup.found, 1);
});

test('an adId sent as a JSON number is read as text; one above 2^53 has lost digits: it is named but unusable — INDETERMINATE anomaly, the plan is found by name', async () => {
    const num = await runWith('number');
    assert.equal(num.code, 0, num.err);
    assert.deepEqual(num.json().created, { adId: SAFE_ID, orderId: SAFE_ORDER_ID }, 'numbers below 2^53 are exact: read as text');
    assert.equal(item(num).outcome, 'VERIFIED_SUCCESS');
    const big = await runWith('bignum');
    assert.equal(big.code, 1);
    assert.match(big.json().anomalies.join(' '), /number too large to be read exactly/);
    assert.equal(item(big).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(big.json().created.adId, PLAN_ID, 'the real id, from the lookup — not the rounded one');
});

test('a wall in the create\'s answer: INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const r = await runWith('wall');
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(r.seen.at(-1), CREATE, 'nothing was read after the wall');
    closedAll(r);
});

test('the platform says the login is gone in its answer: exit 77, the write was sent, no read-back', async () => {
    const r = await runWith('login');
    assert.equal(r.code, 77);
    assert.equal(r.json().stop.kind, 'login');
    assert.equal(r.json().stop.requestSent, true);
    assert.equal(r.seen.at(-1), CREATE);
});

test('the page could not even start the request (sent:false): FAILED with notSent, nothing counted as written, no lookup', async () => {
    const r = await runWith('notsent');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.seen.at(-1), CREATE);
    closedAll(r);
});

// ---------------------------------------------------------------------------------------------------------------------
// the decisions reach the body, and the read-back holds the platform to them

test('--qcpx on and off reach QCPXMode 2 and 1, and the read-back compares the platform\'s qcpxMode', async () => {
    const on = await go([...flags({ '--qcpx': 'on' }), '--execute'], fresh());
    assert.equal(JSON.parse(writes(on)[0].body).deliveryCmds[0].deliveryStrategyCmd.QCPXMode, 2);
    assert.equal(item(on).outcome, 'VERIFIED_SUCCESS');
    const off = await go([...flags(), '--execute'], fresh());
    assert.equal(JSON.parse(writes(off)[0].body).deliveryCmds[0].deliveryStrategyCmd.QCPXMode, 1);
    // a platform that stored the other mode is caught by the read-back
    const state = fresh({ write: 'ok' });
    const stored = state.plans;
    const r = await go([...flags({ '--qcpx': 'on' }), '--execute'], Object.assign(state, {}));
    assert.equal(stored[PLAN_ID].adDetailInfo.qcpxMode, 2);
});

test('--start and --end make a STARTEND schedule in Unix seconds (as text), the read-back compares both times', async () => {
    const r = await go([...flags({ '--start': '2026-10-01 09:00', '--end': '2026-10-08 23:59' }), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const cmdBody = JSON.parse(writes(r)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.equal(cmdBody.scheduleType, 2);
    assert.equal(cmdBody.startTime, String(Date.UTC(2026, 9, 1, 1, 0) / 1000));
    assert.equal(cmdBody.endTime, String(Date.UTC(2026, 9, 8, 15, 59) / 1000));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().plan.schedule.scheduleType, 2);
    const fields = expectationsOf(requestOf({ name: 'n', aweme: AWEME, product: P1, budget: '300', roi: '2', qcpx: 'off', start: '2026-10-01', end: '2026-10-02' }), { aigc: null }).map((e) => e.field);
    assert.deepEqual(fields, ['marGoal', 'budget', 'budgetMode', 'smartBidType', 'ecpRoi2Goal', 'deepExternalAction', 'scheduleType', 'qcpxMode', 'products', 'aweme', 'startTime', 'endTime']);
});

test('the AIGC value: sent only when the account\'s feature flag is on; auto is the page\'s value for this 抖音号, off switches it off; a 合作达人 account defaults to false', async () => {
    const auto = await go([...flags(), '--execute'], fresh());
    assert.equal(JSON.parse(writes(auto)[0].body).autoManageCmd.enableAigcCreative, true);
    const off = await go([...flags(), '--aigc', 'off', '--execute'], fresh());
    assert.equal(JSON.parse(writes(off)[0].body).autoManageCmd.enableAigcCreative, false);
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS', 'the platform stored false and the read-back compares it');
    const noFlag = await go([...flags(), '--execute'], fresh({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 0 } } }));
    assert.equal(Object.hasOwn(JSON.parse(writes(noFlag)[0].body).autoManageCmd, 'enableAigcCreative'), false);
    assert.equal(noFlag.json().plan.aigc.sent, null);
    assert.equal(item(noFlag).outcome, 'VERIFIED_SUCCESS');
    const coop = await go([...flags(), '--execute'], fresh({ awemes: [awemeRow({ authTypes: [3] })] }));
    assert.equal(JSON.parse(writes(coop)[0].body).autoManageCmd.enableAigcCreative, false);
    const explicitOffNoFlag = await go([...flags(), '--aigc', 'off', '--execute'], fresh({ abParams: {} }));
    assert.equal(explicitOffNoFlag.json().plan.aigc.sent, null, 'no switch on this account: nothing is sent, --aigc off included');
});

test('the whitelist flag uni_material_unlimited adds deleteProductMaterials to each product\'s creative; the products\' channels and tags come from the platform\'s detail', async () => {
    const r = await go([...flags(), '--execute'], fresh({ whitelist: { uni_material_unlimited: true } }));
    const body = JSON.parse(writes(r)[0].body);
    assert.deepEqual(body.deliveryCmds[0].createMultiProductsCreative.map((c) => c.deleteProductMaterials), [true, true]);
    assert.deepEqual(body.deliveryCmds[0].promotionObjectCmd.productChannels, { [P1]: 3 });
    assert.deepEqual(body.deliveryCmds[0].promotionObjectCmd.productTagList, { [P1]: [101, 102] });
    assert.equal(r.json().reads.accountFacts.uniMaterialUnlimited, true);
});

test('the read-back holds the platform to every decision: a different product set, aweme or bid type is listed by field name', () => {
    const req = requestOf({ name: NAME, aweme: AWEME, product: `${P2},${P1}`, budget: '300.5', roi: '2.5', qcpx: 'off' });
    const good = { marGoal: 1, budget: '30050000', budgetMode: 0, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, scheduleType: 1, qcpxMode: 1, productIds: [P1, P2], awemeUserIds: [AWEME], enableAigcCreative: true, startTime: null, endTime: null };
    const checks = expectationsOf(req, { aigc: true });
    assert.deepEqual(checks.filter((c) => !c.matches(good)).map((c) => c.field), []);
    const differing = [
        [{ marGoal: 2 }, 'marGoal'], [{ budget: '30050001' }, 'budget'], [{ budgetMode: 1 }, 'budgetMode'], [{ smartBidType: 7 }, 'smartBidType'], [{ ecpRoi2Goal: 2.6 }, 'ecpRoi2Goal'],
        [{ ecpRoi2Goal: null }, 'ecpRoi2Goal'], [{ deepExternalAction: 326 }, 'deepExternalAction'], [{ scheduleType: 2 }, 'scheduleType'], [{ qcpxMode: 2 }, 'qcpxMode'],
        [{ productIds: [P1] }, 'products'], [{ productIds: [P1, P2, P3] }, 'products'], [{ awemeUserIds: [] }, 'aweme'], [{ awemeUserIds: [AWEME, AWEME2] }, 'aweme'],
        [{ awemeUserIds: [AWEME2] }, 'aweme'], [{ enableAigcCreative: false }, 'enableAigcCreative'], [{ enableAigcCreative: null }, 'enableAigcCreative'],
    ];
    for (const [over, field] of differing) assert.deepEqual(checks.filter((c) => !c.matches({ ...good, ...over })).map((c) => c.field), [field], JSON.stringify(over));
    // a value the detail does not carry (null) is never equal to a requested one
    for (const c of checks.filter((x) => !['products', 'aweme'].includes(x.field))) assert.equal(c.matches({ ...good, [c.field]: null }), false, c.field);
    assert.equal(checks.find((c) => c.field === 'products').matches({ ...good, productIds: [] }), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// the answer of the create, read the way the page reads it

test('createdIds: a positive adId or orderId (number or text) is what the page calls success; zero, empty, negative, text that is not digits are not; above 2^53 is named but unusable', () => {
    assert.deepEqual(createdIds({ adId: '1000000000000000099', orderId: '5' }), { adId: '1000000000000000099', orderId: '5', named: true, imprecise: false, orderIdImprecise: false });
    assert.deepEqual(createdIds({ adId: 12345 }), { adId: '12345', orderId: null, named: true, imprecise: false, orderIdImprecise: false });
    assert.deepEqual(createdIds({ orderId: 7 }), { adId: null, orderId: '7', named: true, imprecise: false, orderIdImprecise: false });
    for (const none of [undefined, null, {}, { adId: 0 }, { adId: '0' }, { adId: '' }, { adId: -1 }, { adId: 'abc' }, { adId: '01' }, { adId: NaN }, { adId: true }, { adId: [] }]) {
        assert.equal(createdIds(none).named, false, JSON.stringify(none));
    }
    const big = createdIds({ adId: 1e21 });
    assert.deepEqual([big.named, big.imprecise, big.adId, big.orderIdImprecise], [true, true, null, false]);
});

test('createdIds: only the adId is ever used, so only an adId that lost its digits is imprecise — an orderId that did is left out (null, orderIdImprecise) and costs nothing', () => {
    assert.deepEqual(createdIds({ adId: 1000000000000099, orderId: 1e30 }), { adId: '1000000000000099', orderId: null, named: true, imprecise: false, orderIdImprecise: true });
    assert.deepEqual(createdIds({ adId: '1000000000000000099', orderId: 1e30 }), { adId: '1000000000000000099', orderId: null, named: true, imprecise: false, orderIdImprecise: true });
    assert.deepEqual(createdIds({ orderId: 1e30 }), { adId: null, orderId: null, named: true, imprecise: false, orderIdImprecise: true }, 'named by the page\'s rule (a positive orderId), unreadable, and no adId is wanted from it');
    assert.deepEqual(createdIds({ adId: 1e21, orderId: 1e30 }), { adId: null, orderId: null, named: true, imprecise: true, orderIdImprecise: true }, 'the adId that lost its digits is the one that matters');
    assert.deepEqual(createdIds({ adId: 1e21, orderId: '5' }), { adId: null, orderId: '5', named: true, imprecise: true, orderIdImprecise: false });
});

test('parseCreateAnswer acknowledges the one target only when an id is named; anything unaccounted for is an anomaly (INDETERMINATE downstream)', () => {
    const created = {};
    const options = { expectedIds: ['new-1'], contract: {} };
    const ok = parseCreateAnswer({ adId: '77', orderId: '78' }, options, created);
    assert.deepEqual([...ok.acknowledgedIds], ['new-1']);
    assert.deepEqual(ok.anomalies, []);
    assert.deepEqual(created, { adId: '77', orderId: '78' });
    assert.equal(ok.hasUnattributedError, false);
    const none = parseCreateAnswer({}, options, {});
    assert.deepEqual([...none.acknowledgedIds], []);
    assert.equal(none.anomalies.length, 1);
    assert.equal(none.trustworthy, false);
    assert.equal(parseCreateAnswer(undefined, options, {}).anomalies.length, 1);
    assert.equal(parseCreateAnswer({ adId: 1e30 }, options, {}).anomalies.length, 1);
    assert.match(parseCreateAnswer({ adId: 1e30 }, options, {}).anomalies[0], /names the adId as a number too large to be read exactly/);
});

test('parseCreateAnswer: an exact adId with an orderId that lost its digits is a GOOD answer — no anomaly, trusted, the target acknowledged, the orderId reported as unreadable; only the adId losing digits is an anomaly', () => {
    const options = { expectedIds: ['new-1'], contract: {} };
    const created = {};
    const good = parseCreateAnswer({ adId: 1000000000000099, orderId: 1e30 }, options, created);
    assert.deepEqual(good.anomalies, []);
    assert.equal(good.trustworthy, true);
    assert.deepEqual([...good.acknowledgedIds], ['new-1']);
    assert.deepEqual(created, { adId: '1000000000000099', orderId: null, orderIdUnreadable: true });
    const onlyOrder = {};
    const lone = parseCreateAnswer({ orderId: 1e30 }, options, onlyOrder);
    assert.deepEqual([lone.anomalies, lone.trustworthy, [...lone.acknowledgedIds]], [[], true, ['new-1']]);
    assert.deepEqual(onlyOrder, { adId: null, orderId: null, orderIdUnreadable: true });
    const lostAdId = parseCreateAnswer({ adId: 1e30, orderId: '5' }, options, {});
    assert.equal(lostAdId.anomalies.length, 1);
    assert.equal(lostAdId.trustworthy, false);
    // an answer with nothing unreadable carries no such flag
    const plain = {};
    parseCreateAnswer({ adId: '77', orderId: '78' }, options, plain);
    assert.equal(Object.hasOwn(plain, 'orderIdUnreadable'), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// usage errors come before anything is opened or sent

const USAGE = [
    ['no name', flags({ '--name': null }), /missing: --name/],
    ['no aweme', flags({ '--aweme': null }), /missing: --aweme/],
    ['no product', flags({ '--product': null }), /missing: --product/],
    ['no budget', flags({ '--budget': null }), /missing: --budget/],
    ['no qcpx', flags({ '--qcpx': null }), /missing: --qcpx/],
    ['no roi', flags({ '--roi': null }), /--roi is required/],
    ['a blank name', flags({ '--name': '   ' }), /missing: --name|name is required/],
    ['an emoji in the name', flags({ '--name': '计划😀' }), /emoji/],
    ['a name that is too long', flags({ '--name': '测'.repeat(51) }), /too long/],
    ['an aweme that is not an id', flags({ '--aweme': 'abc' }), /--aweme: "abc" is not an id/],
    ['two awemes', flags({ '--aweme': `${AWEME},${AWEME2}` }), /at most 1/],
    ['a product that is not an id', flags({ '--product': `${P1},x` }), /--product: "x" is not an id/],
    ['the same product twice', flags({ '--product': `${P1},${P1}` }), /names the same id twice/],
    ['31 products', flags({ '--product': Array.from({ length: 31 }, (_, i) => String(1000000000000000100n + BigInt(i))).join(',') }), /at most 30/],
    ['a budget below the minimum', flags({ '--budget': '299.99' }), /budget must be between 300/],
    ['a budget with three decimals', flags({ '--budget': '300.123' }), /at most two decimals/],
    ['a budget in exponent form', flags({ '--budget': '1e3' }), /plain decimal number/],
    ['a negative budget', flags({ '--budget': '-300' }), /plain decimal number/],
    ['a roi of zero', flags({ '--roi': '0' }), /ROI goal must be between/],
    ['a roi above the range', flags({ '--roi': '10000.01' }), /ROI goal must be between/],
    ['a bid type that is neither', flags({ '--bid': 'other' }), /--bid must be custom \(控成本投放\) or nobid \(放量投放/],
    ['a roi goal with 放量', nobidFlags({ '--roi': '2.5' }), /--roi is not accepted for 放量投放/],
    ['a budget of zero with 放量', nobidFlags({ '--budget': '0' }), /budget must be more than 0/],
    ['a budget with three decimals with 放量', nobidFlags({ '--budget': '30.123' }), /at most two decimals/],
    ['a bid type that is an Object.prototype name', flags({ '--bid': 'constructor' }), /--bid must be custom/],
    ['another bid type', flags({ '--bid': '__proto__' }), /--bid must be custom/],
    ['a qcpx that is neither', flags({ '--qcpx': 'maybe' }), /--qcpx must be on or off/],
    ['an aigc that is neither', flags({ '--aigc': 'on' }), /--aigc must be auto or off/],
    ['a start without an end', flags({ '--start': '2026-10-01' }), /both a start and an end/],
    ['an end before the start', flags({ '--start': '2026-10-02', '--end': '2026-10-01' }), /after the start/],
    ['a date that does not exist', flags({ '--start': '2026-02-30', '--end': '2026-03-05' }), /not a real date/],
    ['an account that is not digits', [...flags(), '--aavid', 'abc'], /--aavid must be digits/],
];

test('usage errors come before a transport exists: exit 2, nothing made, nothing sent', async () => {
    for (const [why, argv, words] of USAGE) {
        const r = await go(argv, fresh());
        assert.equal(r.code, 2, why);
        assert.match(r.err, words, why);
        assert.equal(r.factory.made, 0, `${why}: no transport was made`);
        assert.deepEqual(r.seen, [], why);
        assert.deepEqual(r.state.bodies, [], why);
    }
});

test('--transport http is refused before any request: HTTP writes have never been verified', async () => {
    const r = await go([...flags(), '--transport', 'http', '--execute'], fresh());
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(r.factory.made, 0);
    assert.deepEqual(r.seen, []);
});

// ---------------------------------------------------------------------------------------------------------------------
// the plan file

const fileOf = (content) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-create-')), 'plan.json');
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};
const target = (over = {}) => ({ name: NAME, aweme: AWEME, products: [P1, P2], budget: '300.5', roi: '2.5', qcpx: 'off', ...over });

test('a plan file is the plan: the same request as the flags, the note is kept, numbers may be numbers', async () => {
    const viaFile = await go(['--agreement', fileOf({ targets: [target({ note: '第一次测试', budget: 300.5, roi: 2.5 })] }), '--execute'], fresh());
    assert.equal(viaFile.code, 0, viaFile.err);
    const viaFlags = await go([...flags(), '--execute'], fresh());
    assert.equal(writes(viaFile)[0].body, writes(viaFlags)[0].body, 'the request bodies are the same text');
    assert.equal(viaFile.json().plan.note, '第一次测试');
    assert.equal(viaFile.json().plan.name, NAME);
    // a bare array is accepted too
    const bare = await go(['--agreement', fileOf([target()])], fresh());
    assert.equal(bare.code, 0, bare.err);
    closedAll(viaFile);
});

test('a plan file is checked strictly, before anything is opened: not exactly one target, unknown keys, a key twice, ids that are not text, numbers that are not numbers, or flags beside it', async () => {
    const bad = [
        ['two targets', { targets: [target(), target({ name: '另一个' })] }, /exactly one target/],
        ['no targets', { targets: [] }, /exactly one target/],
        ['an unknown key', { targets: [target({ speed: 'fast' })] }, /unknown key\(s\): speed/],
        ['an unknown top-level key', { targets: [target()], mode: 'x' }, /unknown top-level key/],
        ['a product as a number', { targets: [target({ products: [1000000000000000011] })] }, /list of ids as text/],
        ['products that are not a list', { targets: [target({ products: P1 })] }, /list of ids as text/],
        ['an aweme as a number', { targets: [target({ aweme: 9200000000000011 })] }, /"aweme" must be text/],
        ['a budget that is not a number', { targets: [target({ budget: true })] }, /"budget" must be a number or text/],
        ['a note that is not text', { targets: [target({ note: 5 })] }, /"note" must be text/],
        ['a target that is not an object', { targets: ['x'] }, /not an object/],
    ];
    for (const [why, content, words] of bad) {
        const r = await go(['--agreement', fileOf(content)], fresh());
        assert.equal(r.code, 2, why);
        assert.match(r.err, words, why);
        assert.equal(r.factory.made, 0, why);
    }
    const twice = await go(['--agreement', fileOf(`{"targets":[{"name":"a","name":"b","aweme":"${AWEME}","products":["${P1}"],"budget":"300","roi":"2","qcpx":"off"}]}`)], fresh());
    assert.equal(twice.code, 2);
    assert.match(twice.err, /names the key "name" twice/);
    for (const [why, file, words] of [['not JSON', fileOf('{nope'), /not valid JSON/], ['a missing file', '/nonexistent/plan.json', /cannot read --agreement/]]) {
        const r = await go(['--agreement', file], fresh());
        assert.equal(r.code, 2, why);
        assert.match(r.err, words, why);
        assert.equal(r.factory.made, 0, why);
    }
    const clash = await go(['--agreement', fileOf({ targets: [target()] }), '--name', 'x'], fresh());
    assert.equal(clash.code, 2);
    assert.match(clash.err, /give --agreement or the plan flags, not both \(also given: --name\)/);
    const missing = await go(['--agreement', fileOf({ targets: [target({ qcpx: undefined })] })], fresh());
    assert.equal(missing.code, 2);
    assert.match(missing.err, /missing: --qcpx/);
});

test('readPlanAgreement returns the target as written; the plan file is never echoed in an error', () => {
    const t = readPlanAgreement(fileOf({ targets: [target({ note: 'x' })] }));
    assert.equal(t.name, NAME);
    assert.deepEqual(t.products, [P1, P2]);
    assert.throws(() => readPlanAgreement(fileOf('{"targets":[{"secret":"SHOULD-NOT-BE-ECHOED"}]}')), (err) => err.exitCode === 2 && !/SHOULD-NOT-BE-ECHOED/.test(err.message));
});


// ---------------------------------------------------------------------------------------------------------------------
// 放量 (--bid nobid): no ROI goal; the 权益预估 the page fetches goes into the request; the account must be allow-listed

/** The 放量 body the page merges for nobidFlags() on an allow-listed account with the default fake answers: the wire text, key order included. */
const EXPECTED_NOBID_BODY = {
    aavid: AAVID, marGoal: 1, campaignScene: 0, campaignType: 1, orderChannel: 1,
    extra: { boundUserID: [AWEME] },
    autoManageCmd: { enableAutoManage: true, autoManageStrategyCmd: 0, enableFollowMaterial: false, enableAutoPause: false, adlabMode: 1, enableSmartSelectMaterial: true, enableAigcCreative: true, enableStarCreative: false },
    deliveryCmds: [{
        createCreativeInfo: { creativeSetting: { iesCoreUserId: AWEME }, enableSelfSelectMaterial: false },
        deliveryExtra: { roi2IsShowEstimate: true, roi2MinEstimateConvert: '12', roi2EstimateConvert: '16', estimateRoi2Goal: 2.6, minEstimateRoi2Goal: 2.1 },
        deliveryStrategyCmd: { budgetMode: 0, deepExternalAction: 576, smartBidType: 7, overallROICostItems: [], budget: '50000000', scheduleType: 1, QCPXMode: 1 },
        promotionObjectCmd: EXPECTED_BODY.deliveryCmds[0].promotionObjectCmd,
        createMultiProductsCreative: EXPECTED_BODY.deliveryCmds[0].createMultiProductsCreative,
    }],
    UTMParams: EXPECTED_BODY.UTMParams,
    orderName: NAME,
};
const nobidFresh = (over = {}) => fresh({ whitelist: NOBID_WHITELIST, ...over });
const queryOf = (r, pathName) => r.state.queries.filter((q) => q.path === pathName).map((q) => q.query);

test('放量 preview: after the usual reads it asks the suggested budget, the 权益预估 and the AIGC switch; the request has no ROI goal and carries the 权益预估; nothing is written', async () => {
    const r = await go(nobidFlags(), nobidFresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, NOBID_READS);
    assert.deepEqual(writes(r), []);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.equal(item(r).outcome, 'PREVIEW');
    assert.equal(item(r).blocked, false);
    assert.deepEqual({ ...res.bodyPreview, aavid: AAVID }, EXPECTED_NOBID_BODY, 'the body with only the account hidden');
    assert.equal(res.plan.bid, 'nobid');
    assert.equal(res.plan.roi, null);
    assert.deepEqual(res.reads.nobid.suggestedBudget, { budget: 500, budgetMin: 30, budgetMax: 999999999.99, budgetDanger: 5000 });
    assert.deepEqual(res.reads.nobid.estimate, { isShowEstimate: true, minEstimateConvert: '12', estimateConvert: '16', estimateRoi: 2.6, minEstimateRoi: 2.1 });
    assert.equal(res.reads.nobid.aigcAllowed, true);
    assert.equal(res.reads.accountFacts.hitProductNobidAllowList, true);
    assert.match(res.evidence.basis, /get-suggested-budget and get-suggested-estimate/);
    assert.equal(Object.hasOwn(res.request.body.deliveryCmds[0].deliveryStrategyCmd, 'ecpRoi2Goal'), false);
    noSecrets(r);
    closedAll(r);
});

test('放量 real create: ONE create POST whose wire text is the page\'s merged body (no ROI goal, smartBidType 7, the 权益预估 in deliveryExtra), signed over those bytes, read back — VERIFIED_SUCCESS', async () => {
    const r = await go([...nobidFlags(), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], nobidFresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`, ...NOBID_READS, ...GATE_READS, ...PICKS, CREATE, DETAIL]);
    assert.equal(writes(r).length, 1);
    const [s] = writes(r);
    assert.equal(s.body, JSON.stringify(EXPECTED_NOBID_BODY), 'the literal wire text');
    assert.equal(s.query.aavid, JSON.parse(s.body).aavid);
    const headers = Object.fromEntries(s.headers);
    const signed = [headers['qc-key'], [s.body, 'POST', P.create, headers['qc-date']].join('M#N'), headers['qc-key']].join('X&Y').toUpperCase();
    assert.equal(headers['qc-auth'], crypto.createHash('md5').update(signed).digest('hex'));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(r.state.plans[PLAN_ID].adDetailInfo.smartBidType, 7);
    assert.deepEqual(r.json().created, { adId: PLAN_ID, orderId: ORDER_ID });
    assert.deepEqual(r.json().wayBack, { pause: `qianchuan plan-switch --id ${PLAN_ID} --to off`, delete: `qianchuan plan-delete --id ${PLAN_ID} (a delete: it cannot be undone)` });
    closedAll(r);
});

test('the three 放量 reads are the page\'s own requests: the parameters, the account in the query, and no adId (a create)', async () => {
    const r = await go(nobidFlags({ '--budget': '512.5' }), nobidFresh());
    const account = { aavid: AAVID, gfversion: GFVERSION };
    assert.deepEqual(queryOf(r, P.suggestedBudget), [{
        awemeId: AWEME, smartBidType: '7', marGoal: '1', externalAction: '96', productIds: `${P1},${P2}`, deepExternalAction: '576', supportMall: '1', ...account,
    }]);
    assert.deepEqual(queryOf(r, P.suggestedEstimate), [{
        awemeId: AWEME, marGoal: '1', smartBidType: '7', budget: '512.5', productIds: `${P1},${P2}`, supportMall: '1', deepExternalAction: '576', lastProductIds: '', ...account,
    }]);
    assert.deepEqual(queryOf(r, P.nobidAigc), [account]);
    for (const path of [P.suggestedBudget, P.suggestedEstimate, P.nobidAigc]) assert.equal(r.factory.sent.find((x) => x.path === path).body, null, 'GETs carry no body');
    // supportMall follows the 抖音号 row's isAllowMall
    const noMall = await go(nobidFlags(), nobidFresh({ awemes: [awemeRow({ productUniPromInfo: { isAllowMall: false } })] }));
    assert.equal(queryOf(noMall, P.suggestedBudget)[0].supportMall, '0');
    assert.equal(queryOf(noMall, P.suggestedEstimate)[0].supportMall, '0');
});

test('an account the platform has not allow-listed for 放量 has no 放量 option on the page: blocked with that reason, no 放量 read, nothing sent even with --execute', async () => {
    const pre = await go(nobidFlags(), fresh());
    assert.equal(pre.code, 0, pre.err);
    assert.deepEqual(pre.seen, READS, 'no suggested budget, no 权益预估: the plan cannot be made, so the reads are not needed');
    assert.equal(item(pre).blocked, true);
    assert.match(pre.json().blocked[0], /该账户未开通放量投放（get-whitelist 的 hitProductNobidAllowList 不是 true）/);
    assert.equal(pre.json().request, undefined);
    const run = await go([...nobidFlags(), '--execute'], fresh());
    assert.equal(run.code, 1);
    assert.equal(item(run).outcome, 'FAILED');
    assert.equal(item(run).notSent, true);
    assert.deepEqual(writes(run), []);
    assert.equal(run.json().platformWrites, 0);
    // an allow-listed account can still choose 控成本, and no 放量 read is made for it
    const custom = await go(flags(), nobidFresh());
    assert.deepEqual(custom.seen, CUSTOM_READS);
    assert.equal(item(custom).blocked, false);
    closedAll(pre);
    closedAll(run);
});

const RANGE = [
    ['below the range the platform named', { budget: 800, budgetMin: 500, budgetMax: 5000 }, '300', '预算不少于500元，不超过5,000元，请正确输入'],
    ['above the range the platform named', { budget: 800, budgetMin: 500, budgetMax: 5000 }, '5000.01', '预算不少于500元，不超过5,000元，请正确输入'],
    ['the platform\'s minimum is inclusive', { budget: 800, budgetMin: 500, budgetMax: 5000 }, '500', null],
    ['the platform\'s maximum is inclusive', { budget: 800, budgetMin: 500, budgetMax: 5000 }, '5000', null],
    ['a range given as text of numbers', { budget: '800', budgetMin: '500', budgetMax: '5000' }, '499.99', '预算不少于500元，不超过5,000元，请正确输入'],
    ['the page\'s own default minimum when the platform names none', { budget: 800, budgetMin: 0, budgetMax: 0 }, '29.99', '预算不少于30元，不超过999,999,999.99元，请正确输入'],
    ['the default range is open at the top', { budget: 800, budgetMin: 0, budgetMax: 0 }, '999999999.99', null],
    ['the default range ends at 999999999.99', { budget: 800 }, '1000000000', '预算不少于30元，不超过999,999,999.99元，请正确输入'],
    ['no suggested budget in the answer: the platform\'s min / max do not count (the page fills them only with a budget)', { budgetMin: 500, budgetMax: 600 }, '100', null],
    ['no suggested budget in the answer: the defaults do', { budgetMin: 500, budgetMax: 600 }, '20', '预算不少于30元，不超过999,999,999.99元，请正确输入'],
    ['a platform minimum below 30 replaces the default one', { budget: 800, budgetMin: 10, budgetMax: 5000 }, '10', null],
];

test('the 放量 budget is held to the range the page holds: the platform\'s min and max when its answer carries a budget, else 30 ~ 999999999.99 — a target that breaks it is blocked and the 权益预估 is not asked', async () => {
    for (const [why, suggested, budget, message] of RANGE) {
        const r = await go([...nobidFlags({ '--budget': budget }), '--execute'], nobidFresh({ suggested }));
        if (message === null) {
            assert.equal(r.code, 0, `${why}: ${r.err}`);
            assert.deepEqual(r.seen, [...NOBID_READS, ...GATE_READS, ...PICKS, CREATE, DETAIL], why);
            assert.equal(writes(r).length, 1, why);
        } else {
            assert.equal(r.code, 1, why);
            assert.deepEqual(r.json().blocked, [`日预算校验失败：${message}`], why);
            assert.deepEqual(r.seen, [...READS, `GET ${P.suggestedBudget}`], `${why}: the 权益预估 is not asked for a budget the page refuses`);
            assert.deepEqual(writes(r), [], why);
            assert.equal(item(r).notSent, true, why);
        }
        closedAll(r);
    }
});

test('the AIGC value of a 放量 plan: what the page sets for the 抖音号 unless enable-nobid-aigc says no; --aigc off, an account without the switch and a 抖音号 that defaults to off need no such answer', async () => {
    const yes = await go([...nobidFlags(), '--execute'], nobidFresh());
    assert.equal(JSON.parse(writes(yes)[0].body).autoManageCmd.enableAigcCreative, true);
    assert.deepEqual(yes.seen.slice(-7, -1), [`GET ${P.nobidAigc}`, ...GATE_READS, ...PICKS, CREATE], 'the switch is asked after the estimate, before the gate recheck, the picker\'s second look and the send');
    const no = await go([...nobidFlags(), '--execute'], nobidFresh({ nobidAigc: false }));
    assert.equal(JSON.parse(writes(no)[0].body).autoManageCmd.enableAigcCreative, false);
    assert.equal(no.json().plan.aigc.sent, false);
    assert.equal(no.json().reads.nobid.aigcAllowed, false);
    assert.equal(item(no).outcome, 'VERIFIED_SUCCESS', 'the platform stored false and the read-back compares it');
    const off = await go([...nobidFlags(), '--aigc', 'off', '--execute'], nobidFresh());
    assert.equal(JSON.parse(writes(off)[0].body).autoManageCmd.enableAigcCreative, false);
    assert.deepEqual(off.seen, [...READS, `GET ${P.suggestedBudget}`, `GET ${P.suggestedEstimate}`, ...GATE_READS, ...PICKS, CREATE, DETAIL], 'nothing to ask: off stays off');
    assert.equal(off.json().reads.nobid.aigcAllowed, null);
    const noFlag = await go([...nobidFlags(), '--execute'], nobidFresh({ abParams: {} }));
    assert.equal(Object.hasOwn(JSON.parse(writes(noFlag)[0].body).autoManageCmd, 'enableAigcCreative'), false);
    assert.equal(noFlag.seen.includes(`GET ${P.nobidAigc}`), false, 'no switch on this account: no question');
    const coop = await go([...nobidFlags(), '--execute'], nobidFresh({ awemes: [awemeRow({ authTypes: [3] })], nobidAigc: true }));
    assert.equal(JSON.parse(writes(coop)[0].body).autoManageCmd.enableAigcCreative, false);
    assert.equal(coop.seen.includes(`GET ${P.nobidAigc}`), false, 'a 合作达人 account is off whatever the platform would say');
});

test('the 权益预估 is sent as the platform answered it: a null stays null (the page\'s merge copies it), an absent field stays absent, values are not reformatted', async () => {
    const r = await go([...nobidFlags(), '--execute'], nobidFresh({ estimate: { isShowEstimate: false, minEstimateConvert: null, estimateRoi: 0, minEstimateRoi: 1.5, uuid: 'x', transDay: '7' } }));
    assert.equal(r.code, 0, r.err);
    const extra = JSON.parse(writes(r)[0].body).deliveryCmds[0].deliveryExtra;
    assert.deepEqual(extra, { roi2IsShowEstimate: false, roi2MinEstimateConvert: null, estimateRoi2Goal: 0, minEstimateRoi2Goal: 1.5 });
    assert.match(writes(r)[0].body, /"deliveryExtra":\{"roi2IsShowEstimate":false,"roi2MinEstimateConvert":null,"estimateRoi2Goal":0,"minEstimateRoi2Goal":1.5\}/);
    closedAll(r);
});

const NOBID_SHAPES = [
    ['a suggested budget answer whose data is not an object', { suggestedAnswer: { status_code: 0, message: 'success', data: 'x' } }, /get-suggested-budget.*"data"/],
    ['a suggested budget that is words', { suggested: { budget: '五百' } }, /get-suggested-budget.*"budget" is a string \(not a plain decimal\)/],
    ['a budgetMin that is an object', { suggested: { budget: 500, budgetMin: {} } }, /get-suggested-budget.*"budgetMin" is an object/],
    ['a budgetMax that is a boolean', { suggested: { budget: 500, budgetMax: true } }, /get-suggested-budget.*"budgetMax" is a boolean/],
    ['an estimate answer whose data is a list', { estimateAnswer: { status_code: 0, message: 'success', data: [] } }, /get-suggested-estimate.*"data"/],
    ['an estimate without isShowEstimate', { estimate: { estimateConvert: '16' } }, /get-suggested-estimate.*"isShowEstimate" is missing/],
    ['an isShowEstimate that is text', { estimate: { isShowEstimate: 'true' } }, /get-suggested-estimate.*"isShowEstimate" is a string/],
    ['an estimateRoi that is an object', { estimate: { isShowEstimate: true, estimateRoi: { v: 1 } } }, /get-suggested-estimate.*"estimateRoi" is an object/],
    ['an estimateConvert that is a list', { estimate: { isShowEstimate: true, estimateConvert: ['1'] } }, /get-suggested-estimate.*"estimateConvert" is a list/],
    ['an enable-nobid-aigc whose data is text', { nobidAigcAnswer: { status_code: 0, message: 'success', data: 'yes' } }, /enable-nobid-aigc.*"data" is a string, not a boolean/],
    ['an enable-nobid-aigc without data', { nobidAigcAnswer: { status_code: 0, message: 'success' } }, /enable-nobid-aigc.*"data" is missing/],
];

test('a 放量 answer of a shape the page\'s code does not read stops the run before any write and says which read: SCHEMA_MISMATCH, not a guess', async () => {
    for (const [why, over, words] of NOBID_SHAPES) {
        const r = await go([...nobidFlags(), '--execute'], nobidFresh(over));
        assert.equal(r.code, 1, why);
        assert.match(r.err, /SCHEMA_MISMATCH/, why);
        assert.match(r.err, words, why);
        assert.deepEqual(writes(r), [], why);
        assert.deepEqual(r.state.bodies, [], why);
        closedAll(r);
    }
});

test('the platform refusing a 放量 read in its own words is reported as its words, and nothing is written', async () => {
    for (const over of [
        { suggestedAnswer: { status_code: 40002, message: '商品暂不支持放量' } },
        { estimateAnswer: { status_code: 40003, message: '预估服务繁忙' } },
        { nobidAigcAnswer: { status_code: 40004, message: '暂不可用' } },
    ]) {
        const r = await go([...nobidFlags(), '--execute'], nobidFresh(over));
        assert.equal(r.code, 1);
        assert.match(r.err, /PLATFORM_ERROR/);
        assert.match(r.err, /商品暂不支持放量|预估服务繁忙|暂不可用/);
        assert.deepEqual(writes(r), []);
        closedAll(r);
    }
});

test('the plan file carries 放量 too: the same request as the flags; a roi with nobid is refused before anything is opened', async () => {
    const good = fileOf({ targets: [target({ bid: 'nobid', roi: undefined, budget: '500' })] });
    const a = await go(['--agreement', good], nobidFresh());
    const b = await go(nobidFlags(), nobidFresh());
    assert.equal(a.code, 0, a.err);
    assert.deepEqual(a.json().bodyPreview, b.json().bodyPreview);
    const bad = await go(['--agreement', fileOf({ targets: [target({ bid: 'nobid', budget: '500' })] })], nobidFresh());
    assert.equal(bad.code, 2);
    assert.match(bad.err, /--roi is not accepted for 放量投放/);
    assert.equal(bad.factory.made, 0);
});

test('the read-back of a 放量 plan does not look for an ROI goal, and still holds the platform to everything else it was asked', () => {
    const req = requestOf({ name: NAME, aweme: AWEME, product: `${P1},${P2}`, bid: 'nobid', budget: '500', qcpx: 'off' });
    assert.equal(req.roi, null);
    const checks = expectationsOf(req, { aigc: true });
    assert.equal(checks.some((c) => c.field === 'ecpRoi2Goal'), false);
    const good = { marGoal: 1, budget: '50000000', budgetMode: 0, smartBidType: 7, ecpRoi2Goal: null, deepExternalAction: 576, scheduleType: 1, qcpxMode: 1, productIds: [P1, P2], awemeUserIds: [AWEME], enableAigcCreative: true, startTime: null, endTime: null };
    assert.deepEqual(checks.filter((c) => !c.matches(good)).map((c) => c.field), []);
    assert.deepEqual(checks.filter((c) => !c.matches({ ...good, smartBidType: 0 })).map((c) => c.field), ['smartBidType'], 'a 控成本 plan is not what was asked');
    assert.deepEqual(checks.filter((c) => !c.matches({ ...good, ecpRoi2Goal: 2.5 })).map((c) => c.field), [], 'an ROI goal on the platform side is not this run\'s business');
    // and a 控成本 request still checks it
    assert.equal(expectationsOf(requestOf({ name: NAME, aweme: AWEME, product: P1, budget: '300', roi: '2.5', qcpx: 'off' }), { aigc: null }).some((c) => c.field === 'ecpRoi2Goal'), true);
});

test('the answer of a 放量 create that is lost is looked up by name among the 放量 plans, like a 控成本 one — never sent twice', async () => {
    const r = await go([...nobidFlags(), '--execute'], nobidFresh({ write: 'lost' }));
    assert.equal(writes(r).length, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual(r.seen.slice(-3), [CREATE, LIST, DETAIL]);
    const listBody = JSON.parse(r.factory.sent.find((x) => x.path === P.list).body);
    assert.equal(listBody.smartBidType, 7, 'the lookup asks the 放量 list (a 控成本 plan of that name would not be this run\'s plan)');
    assert.equal(listBody.mar_goal, 1);
    const custom = await go([...flags(), '--execute'], fresh({ write: 'lost' }));
    assert.equal(JSON.parse(custom.factory.sent.find((x) => x.path === P.list).body).smartBidType, 0);
    closedAll(r);
});

// ---------------------------------------------------------------------------------------------------------------------
// what publishing does to OTHER objects: the page's own dialog, in the result, once on stderr for a real run, in the help

test('the page\'s own warnings about what publishing does to other plans and orders: in the result (platformEffects), once on stderr for a run that sends, never for a blocked one, and in the help', async () => {
    const pre = await go(flags(), fresh());
    const effects = pre.json().platformEffects;
    assert.equal(effects.length, 3);
    assert.match(effects[0], /受到互斥影响的标准投放计划将会暂停/);
    assert.match(effects[0], /小店随心推订单将被终止，终止后不可恢复/);
    assert.match(effects[0], /running this command with --execute is that confirmation/);
    assert.match(effects[1], /该商品已创建「全店托管」计划。当前计划成功创建后，全店托管计划将停止投放该商品/);
    assert.match(effects[1], /The picker marks none of the products as held by the shop's 全店托管 plan/, 'the picker was read and marks none');
    assert.match(effects[2], /暂不支持重复添加/);
    assert.match(effects[2], /this tool reads that mark for every product of the plan before it decides and again just before the send/);
    assert.doesNotMatch(effects.join(' '), /does not read that (flag|mark)/, 'the old sentence is gone');
    assert.deepEqual(effects, cmd.platformEffects({ picker: { takeover: [] } }));
    assert.notDeepEqual(effects, cmd.platformEffects(), 'a run that did not read the picker says so in the second sentence');
    assert.match(cmd.platformEffects()[1], /The picker was not read for this run, so which products are held is not known/);
    assert.doesNotMatch(pre.err, /小店随心推/, 'a preview sends nothing, so there is nothing to confirm');
    const run = await go([...flags(), '--execute'], fresh());
    assert.equal((run.err.match(/小店随心推订单将被终止/g) ?? []).length, 1, 'stated once');
    assert.deepEqual(run.json().platformEffects, effects);
    const blocked = await go([...flags(), '--execute'], fresh({ takenNames: new Set([NAME]) }));
    assert.doesNotMatch(blocked.err, /小店随心推/, 'a blocked run sends nothing');
    assert.deepEqual(blocked.json().platformEffects, effects, 'the result still carries them');
    const nobidRun = await go([...nobidFlags(), '--execute'], nobidFresh());
    assert.equal((nobidRun.err.match(/小店随心推订单将被终止/g) ?? []).length, 1);
    for (const words of [/小店随心推订单将被终止，终止后不可恢复/, /受到互斥影响的标准投放计划将会暂停/, /platformEffects/, /marks a product that already has a 全域 plan of the same kind/]) assert.match(cmd.help, words);
});

// ---------------------------------------------------------------------------------------------------------------------
// cleanup: every run closes what it opened

test('every kind of run closes every transport it made: a result, a read that fails, a platform error in a read, a login in a read, a wall in a read', async () => {
    const results = [
        await go(flags(), fresh()),
        await go([...flags(), '--execute'], fresh()),
        await go([...flags(), '--execute'], fresh({ write: 'wall' })),
        await go([...flags(), '--execute'], fresh({ write: 'lost' })),
    ];
    const badRead = await go(flags(), fresh({ abParams: '{not json' }));
    assert.equal(badRead.code, 1);
    assert.match(badRead.err, /SCHEMA_MISMATCH/);
    assert.deepEqual(badRead.state.bodies, []);
    results.push(badRead);
    const walled = await go(flags(), fresh({ whitelist: 'not an object' }));
    assert.equal(walled.code, 1);
    results.push(walled);
    for (const r of results) {
        assert.ok(r.factory.made >= 1);
        closedAll(r);
    }
    assert.equal(checkBudget('300', 'custom').units, '30000000');
});

test('a read that breaks stops the run before any write and says which read: nothing is sent for a plan whose facts could not be read', async () => {
    for (const [over, words] of [
        [{ abParams: '{bad' }, /user\/info.*not valid JSON/],
        [{ whitelist: { hitProductNobidAllowList: 'x' } }, /get-whitelist.*hitProductNobidAllowList/],
        [{ products: 'x' }, /./],
    ]) {
        const r = await go([...flags(), '--execute'], fresh(over));
        assert.notEqual(r.code, 0);
        assert.deepEqual(writes(r), []);
        if (over.products === undefined) assert.match(r.err, words);
        closedAll(r);
    }
});

test('the help says what the command is: the first line, every option, the evidence grade, the availability, the way back — and --help sends nothing', async () => {
    assert.match(cmd.help.split('\n')[0], /^dy qianchuan plan-create-uni-product — .+ \(WRITE: a preview unless --execute\)$/);
    for (const option of Object.keys(cmd.options)) assert.match(cmd.help, new RegExp(`--${option}\\b`), `--${option} is documented`);
    for (const words of [/evidence grade|Evidence: grade B/i, /one authorized 控成本 creation independently verified/, /never retried/, /plan-switch/, /plan-delete/, /cannot be undone/, /--transport http is refused/]) assert.match(cmd.help, words);
    const out = [];
    const code = await main(['qianchuan', 'plan-create-uni-product', '--help'], { stdout: { write: (x) => out.push(x) }, stderr: { write() {} }, env: {}, commands: { qianchuan: { 'plan-create-uni-product': cmd } }, makeTransport: () => { throw new Error('--help must not make a transport'); } });
    assert.equal(code, 0);
    assert.equal(out.join(''), cmd.help);
});

test('the help and the file header say what the real runs were: 放量 was created twice for real (VALIDATION sections 33 and 37, 2026-10-08 and 2026-10-09) and is no longer called unverified; what was not run for real is named', () => {
    const flat = cmd.help.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /放量 remains unverified/);
    assert.match(flat, /one authorized 控成本 creation independently verified on 2026-09-30 and cleaned up, and later ones on test plans the tool made itself \(2026-10-01, 2026-10-08, 2026-10-09; docs\/VALIDATION\.md sections 21, 23, 33, 35 and 37\)/);
    assert.match(flat, /放量: two authorized creations on an account the platform allow-lists for 放量 — 2026-10-08 \(section 33\): VERIFIED_SUCCESS, then paused, its budget changed and deleted, all VERIFIED_SUCCESS; 2026-10-09 \(section 37\): a start the same day, left ON for three hours \(read as 投放中, cost 0 in 142 reads\), then paused and deleted, both VERIFIED_SUCCESS/);
    assert.match(flat, /A 放量 plan has no ROI goal \(plan-roi refuses it\), and plan-edit-schedule, plan-edit-aigc and the edit-form commands \(plan-edit-form-aigc, plan-edit-qcpx, plan-edit-start, plan-edit-products\) refuse it too/);
    assert.match(flat, /Not run for real: a create with neither --start nor --end, a 放量 create with --pause-after-create, 全店托管 and 推直播间 creations \(other commands\)/);
    assert.match(flat, /neither = a long-running plan from now: it starts delivering as soon as the platform makes it, and a create like that has not been run for real/);
    assert.match(flat, /the two real 放量 creations, 2026-10-08 and 2026-10-09, ran through them; their step records are kept outside the repository/);
    const header = fs.readFileSync(new URL('../src/commands/qianchuan/plan-create-uni-product.mjs', import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/\s?/, '')).join(' ').replace(/\s+/g, ' ');
    assert.doesNotMatch(header, /放量 creation remains unverified/);
    assert.match(header, /CURRENT VERIFICATION \(2026-10-09\)/);
    assert.match(header, /放量: TWO creations, on an account the platform allow-lists for 放量: 2026-10-08 \(section 33; daily budget, no ROI goal, a start in the future, 智能优惠券 off, AIGC off\): VERIFIED_SUCCESS, then paused, its budget changed and deleted — all VERIFIED_SUCCESS; and 2026-10-09 \(section 37; daily budget 30, a start the same day\): VERIFIED_SUCCESS, left ON for three hours \(read as 投放中, cost 0 in 142 reads\), then paused and deleted — both VERIFIED_SUCCESS/);
    assert.match(header, /on 2026-10-09 two with --pause-after-create \(sections 35 and 37: both writes VERIFIED_SUCCESS each time; the second after the product picker check\)/);
    assert.match(header, /docs\/VALIDATION\.md sections 21, 23, 33, 35 and 37\)/);
    assert.match(header, /NOT run for real: a plan with neither --start nor --end \(it starts delivering at once\), --pause-after-create on a 放量 plan/);
});

// ---------------------------------------------------------------------------------------------------------------------
// what the independent reviews of this command found (each test fails on the code as it was reviewed)

test('an exact adId with an orderId sent as a JSON number above 2^53: a good answer stays a good one — VERIFIED_SUCCESS, exit 0, no anomaly; the orderId is left out and the result says so', async () => {
    const r = await runWith('bigorder');
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().anomalies ?? [], []);
    assert.deepEqual(r.json().created, { adId: SAFE_ID, orderId: null, orderIdUnreadable: true });
    assert.deepEqual(r.json().wayBack, { pause: `qianchuan plan-switch --id ${SAFE_ID} --to off`, delete: `qianchuan plan-delete --id ${SAFE_ID} (a delete: it cannot be undone)` });
    assert.equal(r.json().reads.lookup, undefined, 'the adId was exact: no lookup by name');
    assert.equal(writes(r).length, 1);
    assert.doesNotMatch(r.err, /named an orderId but no plan id/);
});

test('an answer that names only an orderId that lost its digits is acknowledged by the page\'s rule (a positive orderId): the plan is found by name; where the name finds no ONE plan, the run says there is no way back to print', async () => {
    const found = await runWith('bigorderonly');
    assert.equal(found.code, 0, found.err);
    assert.equal(item(found).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(found.json().created, { adId: PLAN_ID, orderId: null, orderIdUnreadable: true }, 'the adId came from the lookup');
    assert.deepEqual(found.json().reads.lookup, { by: 'name', found: 1 });
    assert.doesNotMatch(found.err, /named an orderId but no plan id/);
    const twins = await runWith('bigorderonly', [], { listed: [{ id: '1000000000000000201', name: NAME }] });
    assert.equal(twins.code, 1);
    assert.equal(item(twins).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(twins.json().created, { adId: null, orderId: null, orderIdUnreadable: true }, 'nothing is claimed about which plan it is');
    assert.equal(twins.json().wayBack, null);
    assert.match(twins.err, /note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 推商品 plan table by its name/);
    // a readable orderId that finds no ONE plan says the same
    const readable = await runWith('orderonly', [], { listed: [{ id: '1000000000000000201', name: NAME }] });
    assert.match(readable.err, /named an orderId but no plan id/);
    assert.deepEqual(readable.json().created, { adId: null, orderId: ORDER_ID });
    assert.equal(writes(twins).length, 1, 'never sent again');
});

// -- both times of a STARTEND plan are held to the platform's --------------------------------------------------------------------------------------------------------------

const DATES = ['--start', '2026-10-01', '--end', '2026-10-07'];
const START = String(Date.UTC(2026, 8, 30, 16, 0, 0) / 1000);
const END = String(Date.UTC(2026, 9, 7, 15, 59, 59) / 1000);

test('the read-back of a STARTEND plan holds the platform to BOTH times: a different start or a different end is listed by its own field name; a time the detail does not carry matches nothing', () => {
    const req = requestOf({ name: NAME, aweme: AWEME, product: `${P1},${P2}`, budget: '300.5', roi: '2.5', qcpx: 'off', start: '2026-10-01', end: '2026-10-07' });
    assert.deepEqual([req.schedule.startDate, req.schedule.endDate], [Number(START), Number(END)]);
    const good = { marGoal: 1, budget: '30050000', budgetMode: 0, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, scheduleType: 2, qcpxMode: 1, productIds: [P1, P2], awemeUserIds: [AWEME], enableAigcCreative: true, startTime: START, endTime: END };
    const checks = expectationsOf(req, { aigc: true });
    assert.deepEqual(checks.map((c) => c.field).slice(-3), ['startTime', 'endTime', 'enableAigcCreative']);
    assert.deepEqual(checks.filter((c) => !c.matches(good)).map((c) => c.field), []);
    const differing = [
        [{ startTime: String(Number(START) + 1) }, 'startTime'], [{ startTime: String(Number(START) - 86400) }, 'startTime'], [{ startTime: null }, 'startTime'], [{ startTime: END }, 'startTime'],
        [{ endTime: String(Number(END) - 1) }, 'endTime'], [{ endTime: String(Number(END) + 1) }, 'endTime'], [{ endTime: null }, 'endTime'], [{ endTime: START }, 'endTime'],
    ];
    for (const [over, field] of differing) assert.deepEqual(checks.filter((c) => !c.matches({ ...good, ...over })).map((c) => c.field), [field], JSON.stringify(over));
    assert.deepEqual(checks.filter((c) => !c.matches({ ...good, startTime: null, endTime: null })).map((c) => c.field), ['startTime', 'endTime']);
    assert.deepEqual([checks.find((c) => c.field === 'startTime').desired, checks.find((c) => c.field === 'endTime').desired], [START, END]);
    assert.equal(checks.find((c) => c.field === 'endTime').observed({ ...good, endTime: '5' }), '5');
    // a long-running plan asks for no times at all
    assert.equal(expectationsOf(requestOf({ name: NAME, aweme: AWEME, product: P1, budget: '300', roi: '2', qcpx: 'off' }), { aigc: null }).some((c) => c.field === 'startTime' || c.field === 'endTime'), false);
});

test('a platform that stores another start or another end than asked is caught by the read-back: ACCEPTED_UNVERIFIED naming exactly that field, one write — and the same run, untouched, is VERIFIED', async () => {
    const good = await go([...flags(), ...DATES, '--execute'], fresh());
    assert.equal(good.code, 0, good.err);
    assert.equal(item(good).outcome, 'VERIFIED_SUCCESS');
    const sentTimes = JSON.parse(writes(good)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.deepEqual([sentTimes.scheduleType, sentTimes.startTime, sentTimes.endTime], [2, START, END]);
    const wrongStart = await go([...flags(), ...DATES, '--execute'], fresh({ tamper: (d) => { d.adDetailInfo.startTime = String(Number(START) + 86400); } }));
    assert.equal(wrongStart.code, 1);
    assert.equal(item(wrongStart).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(wrongStart).detail, new RegExp(`startTime: requested ${START}, read ${Number(START) + 86400}`));
    assert.doesNotMatch(item(wrongStart).detail, /endTime:/);
    const wrongEnd = await go([...flags(), ...DATES, '--execute'], fresh({ tamper: (d) => { d.adDetailInfo.endTime = String(Number(END) - 86399); } }));
    assert.equal(item(wrongEnd).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(wrongEnd).detail, new RegExp(`endTime: requested ${END}, read ${Number(END) - 86399}`));
    assert.doesNotMatch(item(wrongEnd).detail, /startTime:/);
    const noTimes = await go([...flags(), ...DATES, '--execute'], fresh({ tamper: (d) => { delete d.adDetailInfo.startTime; delete d.adDetailInfo.endTime; } }));
    assert.equal(item(noTimes).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noTimes).detail, /startTime: requested .*, read null; endTime: requested .*, read null/);
    for (const r of [wrongStart, wrongEnd, noTimes]) assert.equal(writes(r).length, 1);
});

test('--end as a date alone is the END OF THAT DAY, as the page\'s date picker stores it: 23:59:59 Beijing time, not its midnight — in the request, the result and the read-back', async () => {
    const r = await go([...flags(), ...DATES, '--execute'], fresh());
    const strategy = JSON.parse(writes(r)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.equal(strategy.startTime, START, 'the start: 2026-10-01 00:00:00');
    assert.equal(strategy.endTime, END, 'the end: 2026-10-07 23:59:59');
    assert.notEqual(strategy.endTime, String(Date.UTC(2026, 9, 6, 16, 0, 0) / 1000), 'not 2026-10-07 00:00:00, which would stop the plan a day early');
    assert.deepEqual([r.json().plan.schedule.startDate, r.json().plan.schedule.endDate], [Number(START), Number(END)]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    // one calendar day is a plan (the end day may be the start day)
    const day = await go([...flags({ '--start': '2026-10-07', '--end': '2026-10-07' }), '--execute'], fresh());
    assert.equal(day.code, 0, day.err);
    const one = JSON.parse(writes(day)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.equal(Number(one.endTime) - Number(one.startTime), 86399);
    // a time given by the caller is sent as given
    const timed = await go([...flags({ '--start': '2026-10-01 09:00', '--end': '2026-10-07 18:30' }), '--execute'], fresh());
    const t2 = JSON.parse(writes(timed)[0].body).deliveryCmds[0].deliveryStrategyCmd;
    assert.deepEqual([t2.startTime, t2.endTime], [String(Date.UTC(2026, 9, 1, 1, 0) / 1000), String(Date.UTC(2026, 9, 7, 10, 30) / 1000)]);
});

// -- a detail that does not carry what the read-back compares ---------------------------------------------------------------------------------------------------------

test('a detail without the products or the 抖音号 is not a match: ACCEPTED_UNVERIFIED and "read null" for that field (nothing was read, which is not a plan with none) — never VERIFIED', async () => {
    const noGoods = await runWith('ok', [], { tamper: (d) => { delete d.goodsInfos; } });
    assert.equal(noGoods.code, 1);
    assert.equal(item(noGoods).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noGoods).detail, /products: requested .*, read null/);
    assert.doesNotMatch(item(noGoods).detail, /<empty>/);
    const noBound = await runWith('ok', [], { tamper: (d) => { delete d.boundUser; } });
    assert.equal(item(noBound).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noBound).detail, /aweme: requested .*, read null/);
    // an EMPTY list is a plan with none: it does not match either, and says so
    const emptyBound = await runWith('ok', [], { tamper: (d) => { d.boundUser = []; } });
    assert.equal(item(emptyBound).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(emptyBound).detail, /aweme: requested .*, read (?!null)/);
    for (const r of [noGoods, noBound, emptyBound]) assert.equal(writes(r).length, 1);
});

test('a detail whose values are not what a plan holds is a changed answer, said as such: a budget that is an object, a list of 抖音号 that is not a list, an id that lost its digits — ACCEPTED_UNVERIFIED with the verification read failed, never a "[object Object]" compared', async () => {
    for (const [why, tamper, words] of [
        ['a budget that is an object', (d) => { d.adDetailInfo.budget = { v: 1 }; }, /verification read failed: .*"budget" is an object, not a number or text of digits/],
        ['boundUser that is an object', (d) => { d.boundUser = { userId: AWEME }; }, /verification read failed: .*"boundUser" is an object, not a list/],
        ['a product id that lost its digits', (d) => { d.goodsInfos = [{ id: 1000000000000000011 }]; }, /verification read failed: .*goodsInfos\[0\]\.id is a number that cannot be read exactly/],
    ]) {
        const r = await runWith('ok', [], { tamper });
        assert.equal(r.code, 1, why);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', why);
        assert.match(item(r).detail, words, why);
        assert.equal(writes(r).length, 1, why);
    }
});

// -- the account in the result --------------------------------------------------------------------------------------------------------------------------------------

test('a short or odd --aavid cannot cost the result of a write that was sent: the create goes out once, the result is printed, and the account is hidden as a whole value only', async () => {
    for (const aavid of ['7', '0', '1', '576']) {
        const r = await go([...flags(), '--execute', '--aavid', aavid], fresh({ aavid }));
        assert.equal(r.code, 0, `${aavid}: ${r.err}`);
        assert.equal(writes(r).length, 1, aavid);
        const res = r.json();
        assert.equal(res.bodyPreview.aavid, '<aavid>', aavid);
        assert.equal(res.bodyPreview.deliveryCmds[0].deliveryStrategyCmd.budget, '30050000', `${aavid}: numbers that contain the digits are untouched`);
        assert.equal(res.bodyPreview.deliveryCmds[0].deliveryStrategyCmd.deepExternalAction, 576, aavid);
        assert.deepEqual(res.bodyPreview.deliveryCmds[0].promotionObjectCmd.productIDs, [P1, P2], `${aavid}: ids that contain the digits are untouched`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', aavid);
        closedAll(r);
    }
    const pre = await go([...flags(), '--aavid', '7'], fresh({ aavid: '7' }));
    assert.equal(pre.code, 0, pre.err);
    assert.equal(pre.json().bodyPreview.aavid, '<aavid>');
});

// -- --aigc off where the account has no AIGC switch --------------------------------------------------------------------------------------------------------------------

test('the read-back of --aigc off on an account without the AIGC switch: nothing was sent for it, so the platform must not hold it on (absent or false pass, true does not); --aigc auto asks nothing', () => {
    const req = (aigc) => requestOf({ name: NAME, aweme: AWEME, product: P1, budget: '300', roi: '2', qcpx: 'off', aigc });
    const off = expectationsOf(req('off'), { aigc: null }).find((c) => c.field === 'enableAigcCreative');
    assert.ok(off, 'a check exists although nothing was sent');
    assert.equal(off.desired, false);
    assert.deepEqual([true, false, null].map((v) => off.matches({ enableAigcCreative: v })), [false, true, true]);
    assert.equal(off.observed({ enableAigcCreative: true }), true);
    assert.equal(expectationsOf(req('auto'), { aigc: null }).some((c) => c.field === 'enableAigcCreative'), false, 'auto on such an account: the page sends nothing and there is nothing to hold it to');
    // what was sent is still held exactly (true / false)
    const sentOn = expectationsOf(req('auto'), { aigc: true }).find((c) => c.field === 'enableAigcCreative');
    assert.deepEqual([true, false, null].map((v) => sentOn.matches({ enableAigcCreative: v })), [true, false, false]);
    const sentOff = expectationsOf(req('off'), { aigc: false }).find((c) => c.field === 'enableAigcCreative');
    assert.deepEqual([true, false, null].map((v) => sentOff.matches({ enableAigcCreative: v })), [false, true, false]);
});

test('--aigc off on an account without the AIGC switch says so before the send (stderr) and in the result (caveats) and is checked by the read-back; a platform that holds AIGC on is caught', async () => {
    const r = await goRec([...flags(), '--aigc', 'off', '--execute'], fresh({ abParams: {} }));
    assert.equal(r.code, 0, r.err);
    assert.equal(Object.hasOwn(JSON.parse(writes(r)[0].body).autoManageCmd, 'enableAigcCreative'), false);
    assert.deepEqual(r.json().plan.aigc, { requested: 'off', sent: null });
    assert.equal(r.json().caveats.length, 1);
    assert.match(r.json().caveats[0], /--aigc off could not be sent: this account has no AIGC switch on the page/);
    assert.match(r.json().caveats[0], /the read-back checks that the platform does not hold it on/);
    assert.match(r.atWrite[0], /note: --aigc off could not be sent/, 'said before the create is sent');
    assert.equal((r.err.match(/--aigc off could not be sent/g) ?? []).length, 1, 'once');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', 'the platform held it off (false), which the read-back asked for');
    const on = await go([...flags(), '--aigc', 'off', '--execute'], fresh({ abParams: {}, tamper: (d) => { d.adDetailInfo.autoManageCmd.enableAigcCreative = true; } }));
    assert.equal(on.code, 1);
    assert.equal(item(on).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(on).detail, /enableAigcCreative: requested false, read true/);
    const absent = await go([...flags(), '--aigc', 'off', '--execute'], fresh({ abParams: {}, tamper: (d) => { delete d.adDetailInfo.autoManageCmd.enableAigcCreative; } }));
    assert.equal(item(absent).outcome, 'VERIFIED_SUCCESS', 'a detail that does not carry it does not hold it on');
    // --aigc auto on such an account, and --aigc off on an account that HAS the switch, have nothing to say
    const auto = await goRec([...flags(), '--execute'], fresh({ abParams: {} }));
    assert.deepEqual(auto.json().caveats, []);
    assert.doesNotMatch(auto.err, /could not be sent/);
    const withSwitch = await goRec([...flags(), '--aigc', 'off', '--execute'], fresh());
    assert.deepEqual(withSwitch.json().caveats, []);
    // a preview says it in the result and not on stderr (nothing is sent)
    const pre = await go([...flags(), '--aigc', 'off'], fresh({ abParams: {} }));
    assert.equal(pre.json().caveats.length, 1);
    assert.doesNotMatch(pre.err, /could not be sent/);
});

// -- the ROI cap of accounts with the dual-commission whitelist -------------------------------------------------------------------------------------------------------------

test('THE ACCOUNT\'S ROI CAP (wave-3 review F3): the page asks roi2-goal/batch-get-suggestion for the 抖音号 and the products, and where the answer flags dualCommissionCreationDeliveryLogic a goal above roi2UpperBound is an error — the target is blocked with the page\'s words before anything is sent, and the cap is asked again just before the send', async () => {
    const dual = (roi2UpperBound) => ({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound, whiteListMap: { dualCommissionCreationDeliveryLogic: true } } });
    // the read the page makes: the 抖音号, marGoal 1, the deep goal 净成交ROI, the product ids as a list
    const ok = await go(flags(), fresh(dual(3)));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.state.suggestionBodies, [{ getSuggestedRoiGoalInputs: [{ authorId: AWEME, marGoal: 1, deepExternalAction: 576, productIds: [P1, P2] }] }]);
    assert.deepEqual(ok.json().blocked, []);
    assert.deepEqual(ok.json().caveats, [], 'a goal under the cap: nothing to say');
    assert.deepEqual(ok.json().reads.roiCap, { available: true, roi2UpperBound: 3, dualCommissionCreationDeliveryLogic: true });
    // a goal above it (the fixture's goal is 2.5): blocked, in a preview and in a run, the page's words, no create
    for (const extra of [[], ['--execute']]) {
        const r = await go([...flags(), ...extra], fresh(dual(2)));
        assert.equal(r.code, extra.length ? 1 : 0, r.err);
        assert.equal(item(r).blocked, true);
        assert.match(item(r).detail, /ROI目标校验失败：当前设置过高，为保障基本的跑量能力，最大不超过2/);
        assert.deepEqual(r.state.bodies, []);
        assert.deepEqual(writes(r), []);
        if (extra.length) { assert.equal(item(r).outcome, 'FAILED'); assert.equal(item(r).notSent, true); assert.equal(r.json().platformWrites, 0); }
        closedAll(r);
    }
    // the cap itself is fine (the page compares with `>`)
    assert.deepEqual((await go(flags({ '--roi': '2.5' }), fresh(dual(2.5)))).json().blocked, []);
    // a cap the answer does not flag is not applied; nor is one the answer does not name (the caveat says so)
    const unflagged = await go(flags(), fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 1, whiteListMap: { dualCommissionCreationDeliveryLogic: false } } }));
    assert.deepEqual(unflagged.json().blocked, []);
    assert.deepEqual(unflagged.json().caveats, []);
    const unnamed = await go(flags(), fresh(dual(undefined)));
    assert.deepEqual(unnamed.json().blocked, []);
    assert.equal(unnamed.json().caveats.length, 1);
    assert.match(unnamed.json().caveats[0], /flags dualCommissionCreationDeliveryLogic but names no roi2UpperBound: the page applies no ROI cap then, and neither does this run/);
    // the platform refuses the read: the page carries on without it, and so does the run — and it says the cap was not checked, on stderr before the send too
    const refused = await goRec([...flags(), '--execute'], fresh({ roiRefuse: true }));
    assert.equal(refused.code, 0, refused.err);
    assert.match(refused.json().caveats[0], /gave no suggestion \(.*建议服务暂不可用.*\): the account's ROI cap was NOT checked/);
    assert.match(refused.atWrite[0], /the account's ROI cap was NOT checked/);
    assert.deepEqual(refused.json().reads.roiCap.available, false);
    // a 放量 plan has no ROI goal and asks nothing
    const nobid = await go(nobidFlags(), nobidFresh());
    assert.equal(nobid.state.suggestionBodies.length, 0);
    assert.equal(nobid.json().reads.roiCap, null);
    // a plan that cannot be prepared (a product the platform does not know) does not ask either, and the caveat says why when the account carries the flag
    const missing = await go(flags({ '--product': '1000000000000000777' }), fresh({ whitelist: { hitProductNobidAllowList: false, uni_material_unlimited: false, hitLiveNobidAllowList: false, dualCommissionCreationDeliveryLogic: true } }));
    assert.equal(missing.state.suggestionBodies.length, 0);
    assert.equal(missing.json().reads.roiCap, null);
    assert.match(missing.json().caveats[0], /could not be prepared, so the cap was not read/);
});

test('the cap is asked AGAIN just before the send, after the gates: a cap that dropped in between — or a read that changed shape — stops the run with nothing sent', async () => {
    let asked = 0;
    const state = fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: { dualCommissionCreationDeliveryLogic: true } } });
    state.onSuggestion = () => { asked += 1; if (asked === 2) state.roiOutput = { ...state.roiOutput, roi2UpperBound: 2 }; };
    const r = await go([...flags(), '--execute'], state);
    assert.equal(asked, 2, 'once when the plan was prepared, once before the send');
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /ROI目标校验失败：当前设置过高，为保障基本的跑量能力，最大不超过2/);
    assert.deepEqual(r.state.bodies, [], 'nothing was sent');
    assert.deepEqual(r.seen.slice(-2), [...GATE_READS.slice(-1), ROI_READ], 'the gates, then the cap');
    closedAll(r);
    // a changed shape at the pre-send read stops the run too (SCHEMA_MISMATCH, exit 1), nothing sent
    let n = 0;
    const odd = fresh();
    odd.onSuggestion = () => { n += 1; if (n === 2) odd.roiAnswer = { status_code: 0, message: 'success', data: { getSuggestedRoiGoalOutputs: 'x' } }; };
    const broke = await go([...flags(), '--execute'], odd);
    assert.equal(broke.code, 1, broke.err);
    assert.deepEqual(broke.state.bodies, []);
    assert.equal(writes(broke).length, 0);
    closedAll(broke);
});

// -- what stderr says BEFORE the create goes out -------------------------------------------------------------------------------------------------------------------------

test('what a person reading a run live needs comes BEFORE the create is sent: the evidence grade and the page\'s dialog about other plans and orders are on stderr when the create POST reaches the platform — not after the effects happened', async () => {
    const r = await goRec([...flags(), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.atWrite.length, 1);
    assert.match(r.atWrite[0], /note: evidence grade B for this request/);
    assert.match(r.atWrite[0], /受到互斥影响的标准投放计划将会暂停/);
    assert.match(r.atWrite[0], /小店随心推订单将被终止，终止后不可恢复/);
    assert.equal((r.err.match(/小店随心推订单将被终止/g) ?? []).length, 1, 'stated once');
    // 放量 too
    const nobid = await goRec([...nobidFlags(), '--execute'], nobidFresh());
    assert.match(nobid.atWrite[0], /受到互斥影响的标准投放计划将会暂停/);
    // a preview and a blocked run send nothing, so there is no dialog to state; the evidence grade is still said
    const pre = await goRec(flags(), fresh());
    assert.deepEqual(pre.atWrite, []);
    assert.match(pre.err, /evidence grade B/);
    assert.doesNotMatch(pre.err, /小店随心推/);
    const blocked = await goRec([...flags(), '--execute'], fresh({ takenNames: new Set([NAME]) }));
    assert.deepEqual(blocked.atWrite, []);
    assert.doesNotMatch(blocked.err, /小店随心推/);
});

test('the help distinguishes the real preview sample from still unverified answers and describes strict types versus lenient absent fields', () => {
    const evidence = cmd.help.split('Evidence:')[1];
    for (const name of ['get-product-detail', 'isOrderNameExist', 'check-text', 'get-suggested-budget', 'get-suggested-estimate']) assert.match(evidence, new RegExp(name), name);
    assert.match(evidence, /A wrong TYPE\s+in any of them stops the run \(SCHEMA_MISMATCH\)/);
    assert.match(evidence, /an ABSENT dangerWords, desc or productChannelInfos is read as the page reads it/);
    assert.doesNotMatch(cmd.help, /a shape that differs stops the run/, 'that claim was too strong for the three answers that read an absent key leniently');
    assert.match(cmd.help, /an END IS 23:59:59 of that day/);
    assert.match(cmd.help, /The latest end day is 2038-01-01/);
    assert.match(cmd.help, /dualCommissionCreationDeliveryLogic/);
    assert.match(cmd.help, /roi2-goal\/batch-get-suggestion/);
    assert.match(cmd.help, /--aigc off then says so on stderr and in the result's caveats/);
    assert.match(cmd.help, /caveats/);
});
