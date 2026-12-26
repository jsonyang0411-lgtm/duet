import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { accountResult, USER_FIELDS } from '../src/commands/account.mjs';
import { apiResult } from '../src/commands/api.mjs';
import { groupCaptured, signatureDrift } from '../src/commands/capture.mjs';
import { judgeSignCheck } from '../src/commands/sign-check.mjs';
import { bodyFromOptions } from '../src/commands/trial-create.mjs';
import { pagePrefill, suggestBodies } from '../src/commands/trial-suggest.mjs';
import { getSite } from '../src/sites.mjs';
import { describeWire } from '../src/transport.mjs';

function io() {
    const out = { stdout: '', stderr: '' };
    return { out, io: { stdout: { write: (s) => { out.stdout += s; } }, stderr: { write: (s) => { out.stderr += s; } }, env: {} } };
}

const ark = getSite('ark');
const request = { method: 'GET', url: 'https://ark.xiaohongshu.com/api/edith/ad/advertiser/balance' };
const wire = { observed: true, signed: true, authorization: true, headerNames: [] };

test('trial-create without --execute prints the body and touches no browser', async () => {
    const { out, io: i } = io();
    const code = await main(['trial-create', '--spu-id', 's1,s2', '--roi', '3.5', '--budget', '300', '--start', '2026-10-01'], i);
    assert.equal(code, 0);
    const r = JSON.parse(out.stdout);
    assert.equal(r.executed, false);
    assert.equal(r.items[0].outcome, 'PREVIEW');
    assert.equal(r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/ad/r2/ad/create');
    assert.deepEqual(r.items[0].request.body.ecomBizSpuIds, ['s1', 's2']);
    assert.equal(r.items[0].request.body.constraintValue, 350);
    assert.equal(r.items[0].request.headers['uploader-bizname'], 'ark-ad', 'the page sends the uploader headers with a create');
});

test('usage errors exit 2 before anything is sent', async () => {
    for (const argv of [['nope'], ['trial-create', '--roi', '3.5'], ['api'], ['api', '--path', 'ad:/x', '--bogus'], ['sign-check', '--path', 'ad:/x', '--body', '{}', '--execute']]) {
        const { io: i } = io();
        assert.equal(await main(argv, i), 2, argv.join(' '));
    }
});

test('api without --execute previews', async () => {
    const { out, io: i } = io();
    assert.equal(await main(['api', '--path', 'ad:/r2/suggest', '--body', '{"spuIds":[]}'], i), 0);
    const r = JSON.parse(out.stdout);
    assert.equal(r.executed, false);
    assert.equal(r.request.method, 'POST');
    assert.equal(r.signed, true);
});

test('apiResult: answered, login, risk control, no answer, not sent', () => {
    const okAnswer = apiResult(ark, request, { sent: true, status: 200, responseURL: request.url, text: '{"code":0,"success":true,"msg":"成功","data":{}}', wire });
    assert.equal(okAnswer.exitCode, 0);
    assert.equal(okAnswer.result.envelope.ok, true);
    assert.equal(apiResult(ark, request, { sent: true, status: 401, responseURL: request.url, text: '', wire }).exitCode, 77);
    const risk = apiResult(ark, request, { sent: true, status: 461, responseURL: request.url, text: '{}', verify: { type: '124' }, wire });
    assert.equal(risk.exitCode, 1);
    assert.match(risk.warning, /RISK_CONTROL/);
    const lost = apiResult(ark, request, { sent: true, timedOut: true, wire });
    assert.equal(lost.exitCode, 1);
    assert.match(lost.warning, /OUTCOME_UNKNOWN/);
    assert.throws(() => apiResult(ark, request, { sent: false, error: 'x' }), /NOT_SENT/);
    const redirected = apiResult(ark, request, { sent: true, status: 200, responseURL: 'https://ark.xiaohongshu.com/login?redirectPath=x', text: '<html>', wire });
    assert.equal(redirected.exitCode, 77);
});

test('sign-check verdicts', () => {
    const ans = (text, w) => ({ sent: true, status: 200, text, wire: w });
    const body = '{"code":0,"success":true,"data":{"a":1}}';
    const unsignedWire = { observed: true, signed: false, authorization: false };
    assert.equal(judgeSignCheck(ans(body, wire), ans(body, unsignedWire)).verdict, 'UNSIGNED_ACCEPTED');
    assert.equal(judgeSignCheck(ans(body, wire), ans('{"code":-1,"success":false,"msg":"签名错误"}', unsignedWire)).verdict, 'UNSIGNED_DIFFERS');
    assert.equal(judgeSignCheck(ans(body, wire), ans('{"code":0,"success":true,"data":{}}', unsignedWire)).verdict, 'UNSIGNED_DIFFERS', 'an emptier answer differs');
    assert.equal(judgeSignCheck(ans(body, { ...wire, signed: false }), ans(body, unsignedWire)).verdict, 'INCONCLUSIVE');
    assert.equal(judgeSignCheck(ans(body, wire), ans(body, wire)).verdict, 'INCONCLUSIVE');
    assert.equal(judgeSignCheck(ans(body, wire), { sent: true, timedOut: true }).verdict, 'INCONCLUSIVE');
});

test('account output never carries the tokens or contact fields of user/info', () => {
    const r = accountResult({
        user: { userId: 'u', sellerId: 's', vSellerId: 'v', encryptionLoginAT: 'SECRET', imUserToken: 'SECRET', loginAccount: 'SECRET', nickName: 'SECRET', permissions: ['a', 'b'] },
        coupons: { total: 1, leftTotalAmount: 2, couponTotalDenomination: 3, data: [{}] },
    });
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.equal(r.user.permissionsCount, 2);
    assert.equal(r.newCustomerCoupons.listed, 1);
    for (const k of ['encryptionLoginAT', 'imUserToken', 'imUserId', 'loginAccount', 'nickName', 'avatar']) assert.equal(USER_FIELDS.includes(k), false, k);
});

test('account: the balance fields the page divides by 100 are shown in 元 as the page shows them; the flags and the other fields are left alone', () => {
    const balance = {
        cashBalance: 12345, availableBalance: 12345, totalBalance: 12345, creditBalance: 0, freezeBalance: 5, returnBalance: '250', compensateReturnBalance: 0,
        todaySpend: 199, dayToSpendingTotal: 1000000, dayToSpendingOfAdWind: 1, accountDayBudget: 30000, originAccountDayBudget: 0, scheduledBudget: 50,
        limitDayBudget: 1, scheduledLimitBudget: -1, budgetState: 1, balanceState: 1, spendingPercent: '0%', lastMonthAverageFee: 700, smartSwitch: 0,
    };
    const r = accountResult({ balance });
    assert.deepEqual(r.balance, balance, 'the platform\'s answer is given as it is');
    assert.deepEqual(r.balanceYuan, {
        cashBalance: '123.45', availableBalance: '123.45', totalBalance: '123.45', creditBalance: '0.00', freezeBalance: '0.05', returnBalance: '2.50', compensateReturnBalance: '0.00',
        todaySpend: '1.99', dayToSpendingTotal: '10000.00', dayToSpendingOfAdWind: '0.01', accountDayBudget: '300.00', originAccountDayBudget: '0.00', scheduledBudget: '0.50',
    });
    for (const k of ['limitDayBudget', 'scheduledLimitBudget', 'budgetState', 'balanceState', 'spendingPercent', 'lastMonthAverageFee', 'smartSwitch']) assert.equal(k in r.balanceYuan, false, k);
    assert.match(r.units.balance, /12345 is 123\.45 元/);
    assert.match(r.units.source, /module 77623/);
    // what is not a number is no figure (null), not 0 and not "NaN"; a balance that was not read is null
    assert.deepEqual(accountResult({ balance: { cashBalance: null, totalBalance: '', availableBalance: 'x', todaySpend: undefined } }).balanceYuan, { cashBalance: null, totalBalance: null, availableBalance: null, todaySpend: null });
    assert.equal(accountResult({}).balanceYuan, null);
    assert.equal(accountResult({ balance: [] }).balanceYuan, null);
});

test('trial-suggest bodies match the captured ones and the prefill repeats the page', () => {
    const b = suggestBodies({ promote: 'goods', spuIds: [], user: { vSellerId: 'v', sellerId: 's' } });
    assert.deepEqual(b.r2, { liveUserId: '', spuIds: [], marketingTarget: 3, optimizeTarget: 83 });
    assert.deepEqual(b.roi, { vSellerId: 'v', constraintType: 83, optimizeTarget: 83, marketingTarget: 3, sellerId: 's', scenario: 3 });
    assert.deepEqual(pagePrefill({ suggestBidLow: 2, suggestBidUp: 4, suggestBudgetLow: 150 }), { roi: 2.7, dailyBudgetYuan: 150 });
    assert.equal(pagePrefill({ suggestBidLow: 0, suggestBidUp: 0 }).roi, null);
});

test('trial-create options: --extra must be an object; integers are integers', () => {
    assert.throws(() => bodyFromOptions({ 'spu-id': ['s'], roi: '2', budget: '1', extra: '[1]' }), /JSON object/);
    assert.throws(() => bodyFromOptions({ 'spu-id': ['s'], roi: '2', budget: '1', 'qcpx-flag': 'x' }), /integer/);
    const b = bodyFromOptions({ 'spu-id': ['s'], roi: '2', budget: '1', extra: '{"promotionTargetMode":1}' }, { today: '2026-09-28' });
    assert.equal(b.promotionTargetMode, 1);
});

test('capture groups by endpoint, keeps names only, and re-signs X-s', () => {
    const reqs = [
        { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/ad/r2/suggest', type: 'XHR', status: 200, postData: '{"liveUserId":"","spuIds":[],"marketingTarget":3,"optimizeTarget":83}', headers: { 'X-t': '1790580560505', 'X-s': 'sisKZBAiOiwvsB9LOYdJZ6qJOg1COlkUsg9WOYsK1B93' } },
        { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/ad/r2/suggest', type: 'XHR', status: 200, postData: '{"x":1}', headers: { 'X-t': '1', 'X-s': 'wrong' } },
        { method: 'GET', url: 'https://ark.xiaohongshu.com/api/edith/ad/user/info?a=1', type: 'XHR', status: 200, headers: {} },
    ];
    const g = groupCaptured(reqs);
    assert.equal(g.length, 2);
    assert.deepEqual(g[0].bodyKeys, ['liveUserId', 'marketingTarget', 'optimizeTarget', 'spuIds', 'x']);
    assert.deepEqual(g[1].queryKeys, ['a']);
    const d = signatureDrift(reqs);
    assert.equal(d.checked, 2);
    assert.equal(d.reproduced, 1);
    assert.deepEqual(d.mismatched, ['POST ark.xiaohongshu.com/api/edith/ad/r2/suggest']);
    assert.equal(d.drift, true);
});

test('describeWire reports header names and whether the request went out signed', () => {
    const url = 'https://ark.xiaohongshu.com/api/edith/ad/x';
    const w = describeWire([{ requestId: '1', url, method: 'GET', headerNames: ['X-s', 'X-t', 'X-S-Common', 'Authorization', ':path'] }], url, 'GET');
    assert.equal(w.signed, true);
    assert.equal(w.authorization, true);
    assert.equal(w.headerNames.includes(':path'), false);
    assert.equal(describeWire([], url, 'GET').observed, false);
});

// ── write-back verification of trial-create: the counterexamples of the 2026-09-28 review ──

import { OUTCOME } from '../src/outcome.mjs';
import { runWritePlan } from '../src/write-plan.mjs';
import { createTarget, readBackFromDetail } from '../src/commands/trial-create.mjs';
import { buildR2CreateBody } from '../src/ad/r2.mjs';

const FULL_DETAIL = {
    marketingTarget: 3, optimizeTarget: 83, ecomBizSpuId: 's1', limitDayBudget: 1, campaignDayBudget: 30000, constraintValue: 350,
    startTime: '2026-09-28', expireTime: '2919-01-01', photoFillInfo: [], excludeNoteIds: ['n1'], qcpxFlag: 1, enableManualSelectNote: 0, aigcMaterialList: [],
};

async function createOutcome(bodyOptions, detail) {
    const body = buildR2CreateBody({ spuIds: ['s1'], roi: '3.5', budget: '300', excludeNoteIds: ['n1'], ...bodyOptions }, { today: '2026-09-28' });
    const target = createTarget(body, { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/ad/r2/ad/create' });
    const plan = await runWritePlan({
        targets: [target], execute: true,
        send: async () => ({ env: { ok: true, code: 0, success: true, message: '成功' }, data: { campaignId: 123 } }),
        readAfter: async (t, answer) => readBackFromDetail(t, answer.data, detail),
    });
    return plan.items[0];
}

test('create: every sent field read back at its value, nothing unverifiable → VERIFIED_SUCCESS', async () => {
    const row = await createOutcome({}, FULL_DETAIL);
    assert.equal(row.outcome, OUTCOME.VERIFIED_SUCCESS, row.detail);
    assert.equal(row.targetId, '123');
});

test('create: an exclusion that did not take effect is not a success', async () => {
    const row = await createOutcome({}, { ...FULL_DETAIL, excludeNoteIds: [] });
    assert.equal(row.outcome, OUTCOME.ACCEPTED_UNVERIFIED);
    assert.deepEqual(row.readBack.mismatched.map((m) => m.field), ['excludeNoteIds']);
});

test('create: long-term read back as a finite end date is not a success', async () => {
    const row = await createOutcome({}, { ...FULL_DETAIL, expireTime: '2026-12-31' });
    assert.equal(row.outcome, OUTCOME.ACCEPTED_UNVERIFIED);
    assert.deepEqual(row.readBack.mismatched.map((m) => m.field).sort(), ['expireTime', 'timeType']);
});

test('create: a read-back without the exclusion list or the end date leaves them unverified', async () => {
    const { excludeNoteIds, expireTime, ...partial } = FULL_DETAIL;
    const row = await createOutcome({}, partial);
    assert.equal(row.outcome, OUTCOME.ACCEPTED_UNVERIFIED);
    assert.deepEqual(row.readBack.unverified.sort(), ['excludeNoteIds', 'expireTime', 'timeType']);
});

test('create: r2MaterialSetting and unknown --extra fields are sent but cannot be verified, so never a success', async () => {
    const withSetting = await createOutcome({ materialSetting: [{ ecomBizSpuId: 's1', noteSetting: [] }] }, FULL_DETAIL);
    assert.equal(withSetting.outcome, OUTCOME.ACCEPTED_UNVERIFIED);
    assert.deepEqual(withSetting.readBack.cannotVerify.map((c) => c.field), ['r2MaterialSetting']);
    const withExtra = await createOutcome({ extra: { brandNewField: 7 } }, { ...FULL_DETAIL, brandNewField: 7 });
    assert.equal(withExtra.outcome, OUTCOME.ACCEPTED_UNVERIFIED, 'a same-named detail field is not a known mapping');
    assert.match(withExtra.detail, /sent but not verifiable: brandNewField/);
});

test('create: the preview already lists what cannot be verified', async () => {
    const body = buildR2CreateBody({ spuIds: ['s1', 's2'], roi: '3.5', budget: '300', materialSetting: [] }, { today: '2026-09-28' });
    const plan = await runWritePlan({ targets: [createTarget(body, {})], execute: false, send: null, readAfter: null });
    assert.deepEqual(plan.items[0].cannotVerify.map((c) => c.field).sort(), ['ecomBizSpuIds', 'r2MaterialSetting']);
});

test('trial-create --execute without r2MaterialSetting is refused before anything is sent', async () => {
    const { out, io: i } = io();
    assert.equal(await main(['trial-create', '--spu-id', 's1', '--roi', '3.5', '--budget', '300', '--execute'], i), 2);
    assert.match(out.stderr, /always sends r2MaterialSetting/);
});

// ── signature drift detection ──

import { xsCommon as makeXsc, encodeXsCommon, SIGN_PROFILES } from '../src/sign.mjs';

const XS_REQ = { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/ad/r2/suggest', type: 'XHR', postData: '{"liveUserId":"","spuIds":[],"marketingTarget":3,"optimizeTarget":83}' };
const XS_HEADERS = { 'X-t': '1790580560505', 'X-s': 'sisKZBAiOiwvsB9LOYdJZ6qJOg1COlkUsg9WOYsK1B93' };
const adsCommon = makeXsc({ platform: 'Mac OS', a1: 'a', b1: 'b', signCount: 1 });

test('drift: none when X-s and the 乘风 X-S-Common are both reproduced', () => {
    const d = signatureDrift([{ ...XS_REQ, headers: { ...XS_HEADERS, 'X-S-Common': adsCommon } }]);
    assert.equal(d.drift, false);
    assert.equal(d.xsCommon.checked, 1);
    assert.equal(d.xsCommon.reproduced, 1);
});

test('drift: a changed app version or key set in the 乘风 X-S-Common is drift, not just a listing', () => {
    // the live version is whatever the profile says (it moves with each release of the app): the fixtures are built from it, and the "new release" is an invented one
    const live = SIGN_PROFILES['ads-cf'].appVersion;
    const header = (over) => encodeXsCommon(JSON.stringify({ s0: 3, s1: '', x0: '1', x1: '4.1.4', x2: 'Mac OS', x3: 'ads-cf', x4: live, x5: 'a', x6: '', x7: '', x8: 'b', x9: 1, x10: 1, x11: 'lite', ...over }));
    const bumped = header({ x4: '99.88.77' });
    const d = signatureDrift([{ ...XS_REQ, headers: { ...XS_HEADERS, 'X-S-Common': bumped } }]);
    assert.equal(d.drift, true);
    assert.ok(d.reasons.some((r) => new RegExp(`app version is 99\\.88\\.77, the profile has ${live.replaceAll('.', '\\.')}`).test(r)));
    const extraKey = header({ x12: 'new' });
    assert.equal(signatureDrift([{ ...XS_REQ, headers: { ...XS_HEADERS, 'X-S-Common': extraKey } }]).drift, true);
});

test('drift: an X-s the tool does not reproduce is drift', () => {
    const d = signatureDrift([{ ...XS_REQ, headers: { 'X-t': '1', 'X-s': 'wrong' } }]);
    assert.equal(d.drift, true);
    assert.match(d.reasons[0], /reproduced 0 of 1/);
});

test('drift: promotionark — the SDK report on another host is listed, a business request that gains an X-S-Common is drift', () => {
    const sdk = encodeXsCommon(JSON.stringify({ s0: 0, s1: '', x0: '1', x1: '2.2.0', x2: 'Mac OS', x3: 'promotionark', x4: '1.3.81', x5: 'a', x6: 1, x7: 'z', x8: 'b', x9: 1, x10: 1 }));
    const xs = { 'X-t': '1790645509309', 'X-s': 'Z6sG1iZJ16TiOBcGs25Ls2MCOiwUO6qJZYMisiaB1BT3' };
    const biz = { method: 'GET', url: 'https://ark.xiaohongshu.com/api/edith/pricing/low/pricing/count', type: 'XHR', postData: null };
    // native shape: the business request has X-s/X-t only; the fingerprint report on www carries the promotionark X-S-Common
    const quiet = signatureDrift([
        { ...biz, headers: xs },
        { method: 'POST', url: 'https://www.xiaohongshu.com/fe_api/burdock/v2/shield/profile', type: 'XHR', postData: '{}', headers: { 'X-S-Common': sdk } },
    ]);
    assert.equal(quiet.drift, false, JSON.stringify(quiet.reasons));
    assert.equal(quiet.checked, 1);
    assert.equal(quiet.reproduced, 1);
    assert.equal(quiet.xsCommon.checked, 0);
    assert.equal(quiet.xsCommon.otherApps[0].appId, 'promotionark');
    // the platform starts putting an X-S-Common on the business request: the profile sends none → drift
    const loud = signatureDrift([{ ...biz, headers: { ...xs, 'X-S-Common': sdk } }]);
    assert.equal(loud.drift, true);
    assert.ok(loud.reasons.some((r) => /promotionark business request now carries an X-S-Common/.test(r)));
});

test('drift: other apps\' X-S-Common is listed, not judged', () => {
    const shell = encodeXsCommon(JSON.stringify({ s0: 0, s1: '', x0: '1', x1: '2.2.0', x2: 'Mac OS', x3: 'ark-app-root', x4: '3.0.79', x5: 'a', x6: 1, x7: 'z', x8: 'b', x9: 1, x10: 1 }));
    const d = signatureDrift([{ ...XS_REQ, headers: { ...XS_HEADERS, 'X-S-Common': shell } }]);
    assert.equal(d.drift, false);
    assert.equal(d.xsCommon.checked, 0);
    assert.equal(d.xsCommon.otherApps[0].appId, 'ark-app-root');
});

test('drift: XYS signatures are checked for structure, x3 counted as not checked', async () => {
    const { xysInputs: inputsOf, xysSignature: xysOf, SIGN_PROFILES: P, xsCommon: common } = await import('../src/sign.mjs');
    const url = 'https://ark.xiaohongshu.com/api/edith/product/seller_item_count';
    const postData = '{}';
    const good = xysOf({ profile: P.itemark, inputs: inputsOf({ url, body: postData, bodyType: 'json' }), x3: 'vm', platform: 'Mac OS' });
    const xsc = common({ profile: P.itemark, platform: 'Mac OS', a1: 'a', b1: 'b', dsllt: '1' });
    const ok = signatureDrift([{ method: 'POST', url, postData, headers: { 'X-s': good, 'X-t': '1', 'X-S-Common': xsc } }]);
    assert.equal(ok.drift, false);
    assert.deepEqual(ok.xys, { checked: 1, structureOk: 1, x3NotChecked: 1 });
    assert.equal(ok.checked, 0, 'an XYS X-s is not re-signed as md5');
    const other = xysOf({ profile: P.itemark, inputs: inputsOf({ url, body: '{"x":1}', bodyType: 'json' }), x3: 'vm', platform: 'Mac OS' });
    const bad = signatureDrift([{ method: 'POST', url, postData, headers: { 'X-s': other, 'X-t': '1' } }]);
    assert.equal(bad.drift, true);
    assert.ok(bad.reasons.some((r) => /x5 is not md5/.test(r)));
});

// ── missing-field guard (listField): a missing list is a schema error, not an empty result ──

import { listField } from '../src/commands/named.mjs';

test('listField: present-empty is a real empty result; absent field is SCHEMA_MISMATCH', () => {
    assert.deepEqual(listField({ activities: [], total: 0 }, 'activities', 'activities'), []);
    assert.throws(() => listField({ total: 0 }, 'activities', 'activities'), /no "activities" field/);
    assert.throws(() => listField(null, 'activities', 'activities'), /without a data object/);
    assert.throws(() => listField({ activities: 'x' }, 'activities', 'activities'), /not a list/);
});

test('XYS signing may move to another open tab of the site that has the security SDK: never a login, captcha or other-site tab, never the one in use', async () => {
    const { otherSiteTabs, canSignXys } = await import('../src/sites.mjs');
    const { MNSV2_MISSING, pageMnsv2 } = await import('../src/transport.mjs');
    const site = getSite('ark');
    const pages = [
        { id: 'a', url: 'https://ark.xiaohongshu.com/app-seller/product-demand-insight' },
        { id: 'b', url: 'https://example.com/' },
        { id: 'c', url: 'https://ark.xiaohongshu.com/app-system/home' },
        { id: 'd', url: 'https://ark.xiaohongshu.com/login' },
        { id: 'e', url: 'not a url' },
        { id: 'f', url: 'https://ark.xiaohongshu.com/app-system/home?x=1' },
    ];
    assert.deepEqual(otherSiteTabs(pages, site, 'a').map((p) => p.id), ['c', 'f']);
    assert.deepEqual(otherSiteTabs(pages, site, 'c').map((p) => p.id), ['a', 'f']);
    const state = (href, mnsv2) => ({ href, sdk: { mnsv2 } });
    assert.equal(canSignXys(state('https://ark.xiaohongshu.com/app-system/home', true), site), true);
    for (const s of [state('https://ark.xiaohongshu.com/app-system/home', false), state('https://example.com/', true), state('https://ark.xiaohongshu.com/login', true), { href: 'x', sdk: { mnsv2: true } }, null]) {
        assert.equal(canSignXys(s, site), false, JSON.stringify(s));
    }
    // the in-page probe's own words are the ones the transport recognises (the probe is sent as source text and cannot import the constant)
    const saved = globalThis.window;
    globalThis.window = {};
    try { assert.deepEqual(pageMnsv2({}), { error: MNSV2_MISSING }); } finally { globalThis.window = saved; }
});
