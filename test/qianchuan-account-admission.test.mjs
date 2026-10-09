import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as accountAdmission from '../src/commands/qianchuan/account-admission.mjs';
import { awemeNotices, ecpAccountType, riskDecision, shopLimit, uniPromConfig } from '../src/commands/qianchuan/account-admission.mjs';
import {
    CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan account-admission` (QC-14): five of the platform's own pre-checks side by side. Every answer has the CAPTURED structure with made-up values; each field of a fixture
// has its own value. What a limited shop or a rejecting risk decision looks like was never captured: those answers are built from what the create page's code reads (marked).

const COMMANDS = { qianchuan: { 'account-admission': accountAdmission } };
const P = {
    type: '/ad/api/v1/account/getEcpAccountType',
    shop: '/ad/api/v1/account/shop/get-shop-limit-status',
    risk: '/ad/api/creation/v1/aweme/get-account-risk-defense',
    uni: '/ad/api/v1/account/uni_prom/get_uni_prom_config',
    notice: '/ad/api/v1/account/agw/get-aweme-auth-notice',
};
const ok = (data) => ({ status_code: 0, message: 'success', data });
const ANSWERS = {
    [P.type]: () => ok({ IsInternalAdv: true, EcpAccountType: 3, ShopBusinessType: 4, ShopBusinessSubType: 6, BaseResp: { StatusCode: 0, StatusMessage: 'ok' } }),
    [P.shop]: () => ok({ score: 88, shopLimitStatus: 3, reason: '今日创建已达上限' }),
    [P.risk]: () => ok({ decision: { reject: false, extra: 'x', baseResp: { statusMessage: '', statusCode: 0 } } }),
    [P.uni]: () => ok({
        hitUniPromAllowList: true, authListVisible: false, uniPromVisible: true, createAuthEnable: false, needNewFuncPopup: true, dataReportVisible: false, needActivityFuncPopup: true,
        hitProductUniPromAllowList: false, hitLiveNobidAllowList: true, hitProductNobidAllowList: false, productNobidAllowBidType: 9, posterUrl: 'https://img.example.invalid/p.png',
    }),
    [P.notice]: () => ok({ notices: [{ count: '4', noticeType: 5, inviteDeadLine: null }, { count: '11', noticeType: 8, inviteDeadLine: '1790000000' }] }),
};
const handler = (over = {}) => (req) => {
    const answer = { ...ANSWERS, ...over }[pathOf(req)];
    return answer ? answer(req) : { status_code: 999, message: `unexpected ${pathOf(req)}` };
};
const run = (argv, fake) => runWith(['qianchuan', 'account-admission', ...argv], fake, COMMANDS);

test('five sections, each one request with the page\'s own query — in the captured shapes: the type read carries the account alone, the uni-prom read objectType 4 and objectId = the account', async () => {
    const fake = fakeTransport(handler());
    const r = await run(['--only', 'type,shop-limit,risk,uni-prom,aweme-notice'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => [q.method, pathOf(q)]), [['GET', P.type], ['GET', P.shop], ['GET', P.risk], ['GET', P.uni], ['GET', P.notice]]);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams], [['aavid', CONTEXT.aavid]]);
    assert.deepEqual([...new URL(fake.sent[1].url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.deepEqual([...new URL(fake.sent[2].url).searchParams], [['event', 'order_create'], ['advInfo', ''], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.deepEqual([...new URL(fake.sent[3].url).searchParams], [
        ['objectType', '4'], ['objectId', CONTEXT.aavid], ['needAwemeUserInfo', 'false'], ['needAdvUserInfo', 'false'], ['needActivityInfo', 'true'], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion],
    ]);
    assert.deepEqual([...new URL(fake.sent[4].url).searchParams], [['onlyNeedSystemAuthCancelTotal', 'true'], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    for (const sent of fake.sent) assert.equal(sent.body, null);
    assertClosed(fake);
});

test('each section is projected from its own fields; the shop-limit status has the create app\'s name, the score and the poster link are not printed', async () => {
    const r = await run(['--only', 'type,shop-limit,risk,uni-prom,aweme-notice'], fakeTransport(handler()));
    const res = r.json();
    assert.deepEqual(res.sections, ['type', 'shop-limit', 'risk', 'uni-prom', 'aweme-notice']);
    assert.deepEqual(res.type, { isInternalAdv: true, ecpAccountType: 3, shopBusinessType: 4, shopBusinessSubType: 6 });
    assert.deepEqual(res['shop-limit'], { status: { code: 3, name: 'ShopReachUpperLimitToday', label: null }, reason: '今日创建已达上限' });
    assert.deepEqual(res.risk, { event: 'order_create', reject: false, message: null });
    assert.deepEqual(res['uni-prom'], {
        hitUniPromAllowList: true, authListVisible: false, uniPromVisible: true, createAuthEnable: false, needNewFuncPopup: true, dataReportVisible: false, needActivityFuncPopup: true,
        hitProductUniPromAllowList: false, hitLiveNobidAllowList: true, hitProductNobidAllowList: false, productNobidAllowBidType: 9,
    });
    assert.deepEqual(res['aweme-notice'], { notices: [{ noticeType: 5, count: 4, inviteDeadline: null }, { noticeType: 8, count: 11, inviteDeadline: '1790000000' }], total: 15 });
    assert.doesNotMatch(r.out, /img\.example|"score"|88/, 'the poster link and the shop score are business data, not projected');
    assert.match(res.evidence.grade, /^A/);
});

test('the risk section is OPT-IN: a run without --only makes four requests and never the order-creation risk read (whether it leaves a trace on the platform is unknown); --only risk (alone or in a list) asks for it', async () => {
    const fake = fakeTransport(handler());
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().sections, ['type', 'shop-limit', 'uni-prom', 'aweme-notice']);
    assert.deepEqual(fake.sent.map((q) => pathOf(q)), [P.type, P.shop, P.uni, P.notice]);
    assert.equal(fake.sent.some((q) => pathOf(q) === P.risk), false, 'no request to get-account-risk-defense');
    assert.equal(r.json().risk, undefined);
    assertClosed(fake);
    // a plain --raw run is the same four
    const plainRaw = fakeTransport(handler());
    assert.deepEqual(Object.keys((await run(['--raw'], plainRaw)).json().raw), ['type', 'shop-limit', 'uni-prom', 'aweme-notice']);
    // asked for by name, it is made — alone, or in a list, in the command's own order
    const only = fakeTransport(handler());
    const r2 = await run(['--only', 'risk'], only);
    assert.deepEqual([r2.code, r2.json().sections, only.sent.map((q) => pathOf(q))], [0, ['risk'], [P.risk]]);
    assert.deepEqual(r2.json().risk, { event: 'order_create', reject: false, message: null });
    const all = fakeTransport(handler());
    assert.deepEqual((await run(['--only', 'risk,type'], all)).json().sections, ['type', 'risk']);
    // the help says so
    assert.match(accountAdmission.help, /--only <s,s>[^\n]*default: all except risk[^\n]*opt-in[^\n]*--only risk/);
    assert.match(accountAdmission.help, /risk read is opt-in/);
    // an unknown section still names the full list, risk included
    const bad = fakeTransport(handler());
    const r3 = await run(['--only', 'nope'], bad);
    assert.equal(r3.code, 2);
    assert.match(r3.err, /the sections are: type, shop-limit, risk, uni-prom, aweme-notice/);
    assert.equal(bad.sent.length, 0);
});

test('--only runs the sections asked for, in the command\'s own order; an unknown or empty name (prototype keys included) is a usage error before any transport', async () => {
    const fake = fakeTransport(handler());
    const r = await run(['--only', 'risk,type'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().sections, ['type', 'risk']);
    assert.deepEqual(fake.sent.map((q) => pathOf(q)), [P.type, P.risk]);
    for (const only of ['nope', '', 'constructor', '__proto__', 'type,toString', 'Type']) {
        const f = fakeTransport(handler());
        assertRefusedEarly(await run(['--only', only], f), f, only);
    }
});

test('a limited shop, a rejecting risk decision and a non-empty notice list are reported as the platform answers them (the shapes the create page\'s code reads); nothing decides for the caller', async () => {
    const r = await run(['--only', 'type,shop-limit,risk,uni-prom,aweme-notice'], fakeTransport(handler({
        [P.shop]: () => ok({ score: 12, shopLimitStatus: 2, reason: '店铺体验分低于60分' }),
        [P.risk]: () => ok({ decision: { reject: true, rejectShowMsg: '当前账号暂不可下单', extra: 'x' } }),
    })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json()['shop-limit'], { status: { code: 2, name: 'ShopForbid', label: null }, reason: '店铺体验分低于60分' });
    assert.deepEqual(r.json().risk, { event: 'order_create', reject: true, message: '当前账号暂不可下单' });
    // a status code outside the create app's enum keeps its number and has no name
    const odd = await run(['--only', 'shop-limit'], fakeTransport(handler({ [P.shop]: () => ok({ score: 1, shopLimitStatus: 42 }) })));
    assert.deepEqual(odd.json()['shop-limit'], { status: { code: 42, name: null, label: null }, reason: null });
});

test('the unit checks of the five readers: a field every captured answer had is required; the two that were only ever null / absent stay optional', () => {
    assert.throws(() => ecpAccountType(ok({ IsInternalAdv: true, EcpAccountType: 3, ShopBusinessType: 4 }), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => ecpAccountType(ok({ IsInternalAdv: 'no', EcpAccountType: 3, ShopBusinessType: 4, ShopBusinessSubType: 6, BaseResp: { StatusCode: 0 } }), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => ecpAccountType(ok({ IsInternalAdv: true, EcpAccountType: 3, ShopBusinessType: 4, ShopBusinessSubType: 6 }), 'x'), /BaseResp/);
    assert.throws(() => ecpAccountType(ok({ IsInternalAdv: true, EcpAccountType: 3, ShopBusinessType: 4, ShopBusinessSubType: 6, BaseResp: { StatusCode: 7, StatusMessage: '拒绝' } }), 'x'), /PLATFORM_ERROR.*BaseResp.StatusCode 7 — 拒绝/);
    assert.throws(() => shopLimit(ok({ score: 1 }), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => shopLimit(ok({ shopLimitStatus: '1' }), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => shopLimit(ok({ shopLimitStatus: 1, reason: 5 }), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => riskDecision(ok({}), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => riskDecision(ok({ decision: { reject: 'no' } }), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => riskDecision(ok({ decision: { reject: false, rejectShowMsg: 5 } }), 'x'), /SCHEMA_MISMATCH/);
    const uni = ANSWERS[P.uni]();
    for (const field of Object.keys(uni.data).filter((k) => k !== 'posterUrl')) {
        const cut = { ...uni.data };
        delete cut[field];
        assert.throws(() => uniPromConfig(ok(cut), 'x'), /SCHEMA_MISMATCH/, field);
    }
    assert.throws(() => uniPromConfig(ok({ ...uni.data, uniPromVisible: 'yes' }), 'x'), /SCHEMA_MISMATCH/);
    assert.throws(() => uniPromConfig(ok({ ...uni.data, productNobidAllowBidType: '9' }), 'x'), /SCHEMA_MISMATCH/);
    assert.doesNotThrow(() => uniPromConfig(ok({ ...uni.data, posterUrl: undefined }), 'x'), 'the poster link is not read');
    assert.deepEqual(awemeNotices(ok({ notices: [] }), 'x'), [], 'an empty list is a list');
    for (const bad of [{}, { notices: null }, { notices: {} }, { notices: [null] }, { notices: [{ count: '1' }] }, { notices: [{ noticeType: 5 }] }, { notices: [{ count: 1, noticeType: 5 }] }, { notices: [{ count: 'x', noticeType: 5 }] },
        { notices: [{ count: '1', noticeType: '5' }] }, { notices: [{ count: '1', noticeType: 5, inviteDeadLine: {} }] }]) {
        assert.throws(() => awemeNotices(ok(bad), 'x'), /SCHEMA_MISMATCH/, JSON.stringify(bad));
    }
});

test('a section whose answer is unreadable ends the run with SCHEMA_MISMATCH — the sections before it were read, the sections after it are not asked', async () => {
    const fake = fakeTransport(handler({ [P.shop]: () => ok({}) }));
    const r = await run([], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*shopLimitStatus/);
    assert.deepEqual(fake.sent.map((q) => pathOf(q)), [P.type, P.shop]);
    assert.equal(r.out, '');
    assertClosed(fake);
});

test('--raw keeps each section\'s whole platform answer (score and poster link included) and still checks it', async () => {
    const r = await run(['--raw', '--only', 'type,shop-limit,risk,uni-prom,aweme-notice'], fakeTransport(handler()));
    assert.equal(r.code, 0, r.err);
    const { raw: kept } = r.json();
    assert.deepEqual(Object.keys(kept), ['type', 'shop-limit', 'risk', 'uni-prom', 'aweme-notice']);
    assert.equal(kept['shop-limit'].data.score, 88);
    assert.equal(kept['uni-prom'].data.posterUrl, 'https://img.example.invalid/p.png');
    assert.equal(r.json().type, undefined);
    assert.equal((await run(['--raw', '--only', 'risk'], fakeTransport(handler({ [P.risk]: () => ok({}) })))).code, 1);
});

test('a platform error, a login answer and a wall stop the run at once: the words pass through; nothing after them is asked', async () => {
    const refused = fakeTransport(handler({ [P.type]: () => ({ status_code: 40003, message: '无权限' }) }));
    const r1 = await run([], refused);
    assert.match(r1.err, /PLATFORM_ERROR.*40003.*无权限/);
    assert.equal(refused.sent.length, 1);
    assertClosed(refused);
    const login = fakeTransport(handler({ [P.shop]: () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }) }));
    assert.equal((await run([], login)).code, 77);
    assert.equal(login.sent.length, 2);
    const wall = fakeTransport(handler({ [P.risk]: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal((await run(['--only', 'type,shop-limit,risk,uni-prom,aweme-notice'], wall)).code, 76);
    assert.equal(wall.sent.length, 3, 'a wall stops: the two sections after it are not asked');
    assertClosed(wall);
});

test('usage errors come before any transport: a bad --aavid, an unknown option', async () => {
    for (const argv of [['--aavid', 'x1'], ['--bogus'], ['--raw', 'x']]) {
        const fake = fakeTransport(handler());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same requests go through fetch; an empty 200 is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const okFetch = fakeFetch(({ url }) => (ANSWERS[url.pathname] ?? (() => ({ status_code: 999 })))());
    const r = await httpRun(['qianchuan', 'account-admission', '--only', 'type,shop-limit,risk,uni-prom,aweme-notice', '--transport', 'http', '--session-file', file], { fetch: okFetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(okFetch.calls.length, 5);
    assert.deepEqual(okFetch.calls.map((c) => new URL(c.url).pathname), [P.type, P.shop, P.risk, P.uni, P.notice]);
    const plain = fakeFetch(({ url }) => (ANSWERS[url.pathname] ?? (() => ({ status_code: 999 })))());
    const r0 = await httpRun(['qianchuan', 'account-admission', '--transport', 'http', '--session-file', file], { fetch: plain, extra: { commands: COMMANDS } });
    assert.equal(r0.code, 0, r0.err);
    assert.deepEqual(plain.calls.map((c) => new URL(c.url).pathname), [P.type, P.shop, P.uni, P.notice], 'without --only the risk read is not made');
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'account-admission', '--only', 'type', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1, 'never retried');
});
