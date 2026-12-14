import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as awemeAuthApply from '../src/commands/qianchuan/aweme-auth-apply.mjs';
import {
    MAR_GOAL_LIVE, OUTWARD_ACTION_WARNING, PATHS, STATE_APPLY_EXPIRED, STATE_AUTHORIZED,
    STATE_EXPIRED, STATE_NOT_APPLIED, STATE_PENDING,
    applyAuthBody, awemeApplyRow, requestOf, uniPromAuthRow,
} from '../src/commands/qianchuan/aweme-auth-apply.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, OTHER_AAVID, OTHER_SHOP, SHOP, USER, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';
import { stripComments } from './scan-helpers.mjs';

// 全部测试数据均为编造数字与编造文本，绝不包含任何真实账号、达人、店铺或凭证。
const UID_ELIGIBLE = '6600000000000001';
const UID_AUTHORIZED = '6600000000000002';
const UID_PENDING = '6600000000000003';
const UID_OFFICIAL = '6600000000000004';
const UID_MISSING = '6600000000000099';
const INVITE_EXPIRED = '810000001';
const INVITE_ACTIVE = '810000002';
const INVITE_PENDING = '810000003';
const INVITE_NEW = '810000099';
const CSRF_TOKEN = 'fake_csrf_token_for_unit_test_only';

const USER_INFO_PATH = '/ad/api/v1/account/user/info';
const IDENTITY = `GET ${USER_INFO_PATH}`;
const AWEME_GET = `GET ${PATHS.awemeList}`;
const AUTH_GET = `GET ${PATHS.authList}`;
const APPLY_POST = `POST ${PATHS.apply}`;
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];

function makeAwemeRow(over = {}) {
    const uid = over.userId ?? UID_ELIGIBLE;
    return {
        hasShopPermission: false,
        startTime: '1790000000',
        endTime: '1799000000',
        isCancellationProgress: false,
        userId: uid,
        authorPureBlockHitGray: false,
        awemeUserInfo: {
            id: uid,
            shortId: '99000001',
            name: '测试合作达人',
            uniqueId: 'demo_creator_a',
            showId: 'demo_creator_a',
        },
        authTypes: [3],
        highestAuthType: 4,
        anchorLimitInfo: { isAnchorLivePermissionLimit: false },
        uniPromApplyInfo: {
            canApply: true,
            canControl: false,
            hasApplied: false,
            hasAuthorized: false,
            applyType: 2,
        },
        productUniPromApplyInfo: {
            canApply: false,
            canControl: false,
            hasApplied: false,
            hasAuthorized: false,
            applyType: 0,
        },
        productUniPromInfo: { isAllowMall: false },
        authStatus: 2,
        ...over,
    };
}

function makeAuthRecord(over = {}) {
    return {
        inviteId: over.inviteId ?? INVITE_EXPIRED,
        startTime: '1790000000',
        endTime: '1790100000',
        canTerminate: false,
        canReapply: true,
        authorisedAwemeInfo: {
            id: over.awemeUid ?? UID_ELIGIBLE,
            shortId: '99000001',
            name: '测试合作达人',
            uniqueId: 'demo_creator_a',
            showId: 'demo_creator_a',
            authTypes: [3],
        },
        authorisedAdvInfo: { id: AAVID, name: '测试投放账户' },
        authoriserAdvInfo: { id: OTHER_AAVID, name: '测试达人官方账户' },
        authStatus: 2,
        authType: 3,
        authSource: 2,
        shopInfo: { shopId: '0' },
        marGoal: MAR_GOAL_LIVE,
        endReasonType: 2,
        authEndSceneType: 2,
        ...over,
    };
}

function freshState(over = {}) {
    return {
        shop: SHOP,
        awemePages: [[makeAwemeRow()]],
        authPages: [[]],
        awemeTotal: null,
        authTotal: null,
        write: 'ok',
        writeData: { officialAdvIdWithMask: '93****01', authMode: 2 },
        lagReads: 0,
        readBackAuthReads: 0,
        afterWrite: 'pending', // 'pending' | 'authorized' | 'hasApplied' | 'unknownStatus' | 'unchanged'
        brokenAweme: null,
        brokenAuth: null,
        ...over,
    };
}

function buildPlatform(state) {
    let applied = false;
    return ({ method, url, body }) => {
        const p = url.pathname;
        if (p === USER_INFO_PATH) {
            return identityAnswer({ shop: state.shop, aavid: url.searchParams.get('aavid'), user: USER });
        }
        if (p === PATHS.awemeList) {
            if (state.brokenAweme) return state.brokenAweme;
            const page = Number(url.searchParams.get('page') ?? '1');
            const pageSize = url.searchParams.get('pageSize') ?? '100';
            const rows = (state.awemePages[page - 1] ?? []).map((r) => {
                if (applied && state.afterWrite === 'hasApplied' && r.userId === UID_ELIGIBLE) {
                    return { ...r, uniPromApplyInfo: { ...r.uniPromApplyInfo, hasApplied: true } };
                }
                return r;
            });
            const total = state.awemeTotal ?? state.awemePages.reduce((sum, list) => sum + list.length, 0);
            return {
                status_code: 0,
                message: 'success',
                data: {
                    bindAwemeUserInfos: rows,
                    pagination: {
                        page: String(page),
                        pageSize: String(pageSize),
                        totalPage: String(Math.max(1, state.awemePages.length)),
                        totalNum: String(total),
                    },
                },
            };
        }
        if (p === PATHS.authList) {
            if (state.brokenAuth) return state.brokenAuth;
            const page = Number(url.searchParams.get('page') ?? '1');
            const pageSize = Number(url.searchParams.get('pageSize') ?? '10');
            if (applied) state.readBackAuthReads += 1;
            const ready = applied && state.readBackAuthReads > state.lagReads;
            const basePages = state.authPages.map((pg) => [...pg]);
            if (ready) {
                if (state.afterWrite === 'pending') {
                    basePages[0] = [makeAuthRecord({ inviteId: INVITE_NEW, awemeUid: UID_ELIGIBLE, authStatus: 3, startTime: '0', endTime: undefined, canTerminate: false, endReasonType: 0, authEndSceneType: 0 }), ...(basePages[0] ?? [])];
                } else if (state.afterWrite === 'authorized') {
                    basePages[0] = [makeAuthRecord({ inviteId: INVITE_NEW, awemeUid: UID_ELIGIBLE, authStatus: 1, startTime: '1796600000', endTime: undefined, canTerminate: true, endReasonType: 0, authEndSceneType: 0 }), ...(basePages[0] ?? [])];
                } else if (state.afterWrite === 'unknownStatus') {
                    basePages[0] = [makeAuthRecord({ inviteId: INVITE_NEW, awemeUid: UID_ELIGIBLE, authStatus: 9, startTime: '0', endTime: undefined }), ...(basePages[0] ?? [])];
                }
            }
            const rows = basePages[page - 1] ?? [];
            // incompleteReads：写后前 N 次授权列表读回里，总数已经 +1 而新行还没出现（列表读不完整）。
            const bumped = applied && !ready && state.readBackAuthReads <= (state.incompleteReads ?? 0) ? 1 : 0;
            const total = state.authTotal ?? basePages.reduce((sum, list) => sum + list.length, 0) + bumped;
            return {
                status_code: 0,
                message: 'success',
                data: {
                    authorizationInfos: rows,
                    pagination: {
                        page,
                        pageSize,
                        totalPage: Math.max(1, basePages.length),
                        totalNum: String(total),
                    },
                },
            };
        }
        if (p === PATHS.apply && method === 'POST') {
            if (state.write === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.write === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            if (state.write === 'refuse') return { status_code: 40001, message: `当前达人暂不支持发起申请 ${SHOP}` };
            if (state.write === 'ignored') return { status_code: 0, message: 'success', data: state.writeData };
            applied = true;
            if (state.write === 'lost') throw lostConnection();
            if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (state.write === 'nullData') return { status_code: 0, message: 'success', data: null };
            if (state.write === 'noData') return { status_code: 0, message: 'success' };
            return { status_code: 0, message: 'success', data: state.writeData, _seenBody: body };
        }
        throw new Error(`unexpected request: ${method} ${url.href}`);
    };
}

async function go(argv, state = freshState(), { expectMade, csrf = CSRF_TOKEN } = {}) {
    const factory = pageFactory(buildPlatform(state), { csrf });
    const res = await runCommand(argv, awemeAuthApply, 'aweme-auth-apply', factory);
    if (expectMade !== undefined) assert.equal(factory.made, expectMade, 'transport count');
    assert.equal(factory.closed, factory.made, 'every created transport is closed');
    return { ...res, factory, seen: seenOf(factory) };
}

function writesOf(r) {
    return r.factory.sent.filter((s) => s.method === 'POST' && s.path === PATHS.apply);
}

function noSecrets(r) {
    const combined = `${r.out}\n${r.err}`;
    for (const secret of [AAVID, OTHER_AAVID, SHOP, OTHER_SHOP, USER, CSRF_TOKEN]) {
        assert.equal(combined.includes(secret), false, `secret leaked to terminal: ${secret}`);
    }
}

test('导出签名、help 首行、对外站内信警示、不含 list-output 选项与 identity-guard 静态守卫全部达标', () => {
    assert.equal(typeof awemeAuthApply.run, 'function');
    assert.equal(typeof awemeAuthApply.options, 'object');
    assert.equal(typeof awemeAuthApply.help, 'string');
    const first = awemeAuthApply.help.split('\n')[0];
    assert.match(first, /^dy qianchuan aweme-auth-apply — .+ \(WRITE: a preview unless --execute\)$/);
    assert.doesNotMatch(first, /\(read only\)/);
    assert.equal(Object.hasOwn(awemeAuthApply.options, 'fields'), false);
    assert.equal(Object.hasOwn(awemeAuthApply.options, 'format'), false);
    assert.equal(Object.hasOwn(awemeAuthApply.options, 'execute'), true);
    assert.match(awemeAuthApply.help, /向达人发送站内信发起授权申请/);
    assert.match(awemeAuthApply.help, /24 小时/);
    assert.match(awemeAuthApply.help, /restorable: false/);
    assert.match(awemeAuthApply.help, /http is refused for this command/);

    // 静态守卫与 test/identity-guard.test.mjs 保持一致
    const srcPath = path.resolve(import.meta.dirname, '../src/commands/qianchuan/aweme-auth-apply.mjs');
    const code = stripComments(fs.readFileSync(srcPath, 'utf8'));
    assert.doesNotMatch(code, /\b(PageTransport|HttpTransport)\b|http-transport\.mjs|\.\.\/transport\.mjs/);
    assert.doesNotMatch(code, /ctx\.makeTransport\b/);
    assert.doesNotMatch(code, /guard\s*:\s*false/);
});

test('applyAuthBody 与 requestOf 严格校验请求体与营销目标枚举', () => {
    assert.equal(JSON.stringify(applyAuthBody(UID_ELIGIBLE, MAR_GOAL_LIVE)), `{"awemeUId":"${UID_ELIGIBLE}","shopId":"","marGoal":2}`);
    assert.throws(() => applyAuthBody('01234', MAR_GOAL_LIVE), /canonical digit string/);
    assert.throws(() => applyAuthBody(UID_ELIGIBLE, 1), /only marGoal 2/);

    assert.deepEqual(requestOf({ aweme: UID_ELIGIBLE }), { awemeUid: UID_ELIGIBLE, goal: 'live', marGoal: 2, label: '直播全域投放', maxAuthPages: 20 });
    assert.deepEqual(requestOf({ aweme: UID_ELIGIBLE, goal: 'live' }), { awemeUid: UID_ELIGIBLE, goal: 'live', marGoal: 2, label: '直播全域投放', maxAuthPages: 20 });
    assert.equal(requestOf({ aweme: UID_ELIGIBLE, 'max-pages': '30' }).maxAuthPages, 30);
    assert.throws(() => requestOf({ aweme: UID_ELIGIBLE, goal: 'product' }), /暂不支持.*shopId/);
    assert.throws(() => requestOf({ aweme: UID_ELIGIBLE, goal: 'other' }), /--goal must be live/);
});

test('参数错误在建 transport 前立即退出 2（0 次建传输层、0 次请求）', async () => {
    const cases = [
        [[], /--aweme <uid> is required/],
        [['--aweme', ''], /--aweme <uid> is required/],
        [['--aweme', 'abc'], /not an id/],
        [['--aweme', '0123456'], /no leading zeros/],
        [['--aweme', `${UID_ELIGIBLE},${UID_AUTHORIZED}`], /at most 1/],
        [['--aweme', UID_ELIGIBLE, '--goal', 'product'], /暂不支持.*shopId/],
        [['--aweme', UID_ELIGIBLE, '--goal', '1'], /暂不支持.*shopId/],
        [['--aweme', UID_ELIGIBLE, '--goal', '2'], /--goal must be live/],
        [['--aweme', UID_ELIGIBLE, '--goal', ''], /--goal must be live/],
        [['--aweme', UID_ELIGIBLE, '--aavid', 'not-digits'], /--aavid must be digits/],
        [['--aweme', UID_ELIGIBLE, '--transport', 'http'], /--transport http is not available for this write command/],
        [['--aweme', UID_ELIGIBLE, '--max-pages', '0'], /--max-pages must be a whole number from 1 to 99/],
        [['--aweme', UID_ELIGIBLE, '--max-pages', '100'], /--max-pages must be a whole number from 1 to 99/],
        [['--aweme', UID_ELIGIBLE, '--max-pages', 'abc'], /--max-pages must be a whole number from 1 to 99/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshState(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('MIN_ARGS 通过参数校验并在店铺身份不匹配时退出 79（仅发 1 条 identity-precheck）', async () => {
    for (const argv of [
        ['--aweme', UID_ELIGIBLE, '--goal', 'live', '--expect-shop-id', OTHER_SHOP],
        ['--aweme', UID_ELIGIBLE, '--expect-shop-id', OTHER_SHOP],
        ['--aweme', UID_ELIGIBLE, '--goal', 'live', '--execute', '--expect-shop-id', OTHER_SHOP],
    ]) {
        const r = await go(argv, freshState());
        assert.equal(r.code, 79, argv.join(' '));
        assert.deepEqual(r.seen, [IDENTITY], argv.join(' '));
        assert.equal(writesOf(r).length, 0);
        noSecrets(r);
    }
});

test('默认预览只读不写（0 写入）、展示精确请求体与对外站内信强警示及证据等级', async () => {
    const r = await go(['--aweme', UID_ELIGIBLE, '--goal', 'live'], freshState());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [AWEME_GET, AUTH_GET]);
    assert.equal(writesOf(r).length, 0);

    // 校验两路写前只读查询参数与抓包一致
    const awemeReq = r.factory.sent.find((s) => s.path === PATHS.awemeList);
    assert.deepEqual(awemeReq.query, {
        entry: '1', action: '27', marGoal: '2', page: '1', pageSize: '100', authTypes: '1,2,3,5', aavid: AAVID, gfversion: '1.0.0.1',
    });
    const authReq = r.factory.sent.find((s) => s.path === PATHS.authList);
    assert.deepEqual(authReq.query, {
        receiverAdvId: AAVID, excludeAuthorizerAdvIds: AAVID, needHighestAuthType: '1', needCanReapply: '1',
        page: '1', pageSize: '10', needAuthTag: '1', needShopInfo: '1', aavid: AAVID, gfversion: '1.0.0.1',
    });

    const j = r.json();
    assert.deepEqual([j.executed, j.overall, j.platformWrites, j.outwardAction, j.restorable], [false, 'PREVIEW_ONLY', 0, true, false]);
    assert.equal(j.goal, 'live');
    assert.equal(j.marGoal, 2);
    // runWritePlan 自动将打印的 request.body 中 shopId 字段脱敏为 '<digits>'，实际发送体由下方 REQUEST FIDELITY 断言核验
    assert.deepEqual(j.request.body, { awemeUId: UID_ELIGIBLE, shopId: '<digits>', marGoal: 2 });
    assert.equal(j.request.path, PATHS.apply);
    assert.match(j.items[0].detail, /对外操作警示.*站内信/);
    assert.ok(j.warnings.includes(OUTWARD_ACTION_WARNING));
    assert.ok(j.platformEffects.some((e) => e.includes('向达人发送站内信发起直播全域投放授权申请')));
    assert.match(r.err, /向达人发送站内信发起授权申请/);
    assert.equal(j.evidence.grade, 'A');
    assert.equal(j.evidence.seenOnTheWire, true);
    assert.equal(j.evidence.responseGrade, 'B');
    assert.equal(j.evidence.responseSeenOnTheWire, false);
    assert.equal(j.evidence.readBackPendingGrade, 'B');
    assert.equal(j.evidence.readBackPendingSeenOnTheWire, false);
    noSecrets(r);
});

test('存在历史失效记录（authStatus 2/4）与 canApply=false 时仍可预览并给出非阻断提醒', async () => {
    for (const [authStatus, expectedCurrent] of [[2, STATE_EXPIRED], [4, STATE_APPLY_EXPIRED]]) {
        const state = freshState({
            awemePages: [[makeAwemeRow({ uniPromApplyInfo: { canApply: false, canControl: false, hasApplied: false, hasAuthorized: false, applyType: 0 } })]],
            authPages: [[makeAuthRecord({ inviteId: INVITE_EXPIRED, authStatus })]],
        });
        const r = await go(['--aweme', UID_ELIGIBLE], state);
        assert.equal(r.code, 0, r.err);
        const j = r.json();
        assert.equal(j.overall, 'PREVIEW_ONLY');
        assert.equal(j.items[0].outcome, 'PREVIEW');
        assert.equal(j.items[0].currentValue, expectedCurrent);
        assert.equal(j.items[0].blocked, false);
        assert.ok(j.warnings.some((w) => w.includes('canApply=false')));
        assert.equal(writesOf(r).length, 0);
        noSecrets(r);
    }
});

test('已授权生效或已有待确认申请时直接返回 NO_CHANGE_NEEDED（preview 与 --execute 均 0 写入）', async () => {
    const cases = [
        ['authList authStatus=1', freshState({ authPages: [[makeAuthRecord({ inviteId: INVITE_ACTIVE, authStatus: 1, canTerminate: true })]] }), STATE_AUTHORIZED],
        ['picker hasAuthorized=true', freshState({ awemePages: [[makeAwemeRow({ uniPromApplyInfo: { canApply: false, canControl: false, hasApplied: false, hasAuthorized: true, applyType: 0 } })]] }), STATE_AUTHORIZED],
        ['authList authStatus=3', freshState({ authPages: [[makeAuthRecord({ inviteId: INVITE_PENDING, authStatus: 3 })]] }), STATE_PENDING],
        ['picker hasApplied=true', freshState({ awemePages: [[makeAwemeRow({ uniPromApplyInfo: { canApply: false, canControl: false, hasApplied: true, hasAuthorized: false, applyType: 0 } })]] }), STATE_PENDING],
    ];
    for (const [label, state, expectedCurrent] of cases) {
        for (const extra of [[], EXEC]) {
            const r = await go(['--aweme', UID_ELIGIBLE, ...extra], state);
            assert.equal(r.code, 0, `${label}: ${r.err}`);
            assert.equal(writesOf(r).length, 0, `${label}: 0 writes`);
            const j = r.json();
            assert.equal(j.items[0].outcome, 'NO_CHANGE_NEEDED', label);
            assert.equal(j.items[0].currentValue, expectedCurrent, label);
            noSecrets(r);
        }
    }
});

test('REQUEST FIDELITY 与 --execute：单发签名 POST 并读回待确认（authStatus 3）→ VERIFIED_SUCCESS', async () => {
    // 1) 无 csrftoken 时，严格符合 assertSignedPost（Content-Type + qc-date/qc-key/qc-auth）
    const rNoCsrf = await go(['--aweme', UID_ELIGIBLE, '--goal', 'live', ...EXEC], freshState(), { csrf: null });
    assert.equal(rNoCsrf.code, 0, rNoCsrf.err);
    assert.deepEqual(rNoCsrf.seen, [IDENTITY, AWEME_GET, AUTH_GET, APPLY_POST, AUTH_GET]);
    const writesNoCsrf = writesOf(rNoCsrf);
    assert.equal(writesNoCsrf.length, 1);
    assert.equal(writesNoCsrf[0].body, `{"awemeUId":"${UID_ELIGIBLE}","shopId":"","marGoal":2}`);
    assertSignedPost(writesNoCsrf[0]);
    noSecrets(rNoCsrf);

    // 2) 有 csrftoken 时，额外携带 X-CSRFToken（与 rec-auth-apply.json blockedRaw 一致），且绝不泄露到输出
    const r = await go(['--aweme', UID_ELIGIBLE, '--goal', 'live', ...EXEC], freshState(), { csrf: CSRF_TOKEN });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [IDENTITY, AWEME_GET, AUTH_GET, APPLY_POST, AUTH_GET]);
    const writes = writesOf(r);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].body, `{"awemeUId":"${UID_ELIGIBLE}","shopId":"","marGoal":2}`);
    assert.deepEqual(writes[0].headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
    assertSignedPost({ ...writes[0], headers: writes[0].headers.filter(([k]) => k !== 'X-CSRFToken') });
    const headerMap = Object.fromEntries(writes[0].headers);
    assert.equal(headerMap['X-CSRFToken'], CSRF_TOKEN);
    assert.equal(writes[0].query.aavid, AAVID);
    assert.equal(writes[0].query.gfversion, '1.0.0.1');

    const j = r.json();
    assert.deepEqual([j.executed, j.overall, j.platformWrites], [true, 'VERIFIED', 1]);
    assert.deepEqual(j.restore, []);
    assert.deepEqual([j.items[0].outcome, j.items[0].currentValue, j.items[0].observedValue], ['VERIFIED_SUCCESS', STATE_NOT_APPLIED, STATE_PENDING]);
    assert.equal(j.readBack.verifiedVia, 'get_list_uni_prom_auth');
    assert.equal(j.readBack.record.inviteId, INVITE_NEW);
    assert.equal(j.readBack.record.authStatus, 3);
    assert.equal(j.readBack.record.authStatusName, '待确认');
    assert.deepEqual(j.applyResponse, { authMode: 2, officialAdvIdWithMask: '93****01', confirmChannels: ['抖音APP站内信', '官方巨量千川账户'] });
    assert.match(j.next, /已向达人发送站内信授权申请/);
    assert.deepEqual(r.waits, []);
    noSecrets(r);
});

test('--execute 写后读回：立即自动授权生效（authStatus 1）、延迟 2 次读回、以及 hasApplied 兜底读回均成立', async () => {
    // 1) 立即授权生效（authStatus 1）
    const rAuto = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ afterWrite: 'authorized', writeData: { authMode: 1 } }));
    assert.equal(rAuto.code, 0, rAuto.err);
    assert.equal(rAuto.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(rAuto.json().items[0].observedValue, STATE_AUTHORIZED);
    assert.deepEqual(rAuto.json().applyResponse.confirmChannels, ['抖音APP站内信']);
    assert.equal(writesOf(rAuto).length, 1);

    // 2) 写后列表延迟 2 次后才出现 authStatus 3（仅读回，写只发 1 次）
    const rLag = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ lagReads: 2 }));
    assert.equal(rLag.code, 0, rLag.err);
    assert.equal(rLag.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(rLag.json().readBack.reads, 3);
    assert.deepEqual(rLag.waits, [2500, 4000]);
    assert.equal(writesOf(rLag).length, 1);

    // 3) 授权列表暂无新行，但 get-aweme-list-v2 返回 hasApplied: true
    const rFallback = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ afterWrite: 'hasApplied' }));
    assert.equal(rFallback.code, 0, rFallback.err);
    assert.equal(rFallback.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(rFallback.json().readBack.verifiedVia, 'get-aweme-list-v2.uniPromApplyInfo.hasApplied');
    assert.equal(writesOf(rFallback).length, 1);
});

test('多页抖音号列表与多页授权记录分页拉取正常工作', async () => {
    const page1Awemes = Array.from({ length: 100 }, (_, i) => makeAwemeRow({ userId: String(6700000000000001n + BigInt(i)) }));
    const state = freshState({
        awemePages: [
            page1Awemes,
            [makeAwemeRow({ userId: UID_ELIGIBLE })],
        ],
        authPages: [
            Array.from({ length: 10 }, (_, i) => makeAuthRecord({ inviteId: String(820000001 + i), awemeUid: UID_AUTHORIZED, authStatus: 2 })),
            [makeAuthRecord({ inviteId: INVITE_EXPIRED, awemeUid: UID_ELIGIBLE, authStatus: 2 })],
        ],
    });
    const r = await go(['--aweme', UID_ELIGIBLE], state);
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.precheckReads.awemePicker.pages, 2);
    assert.equal(j.precheckReads.awemePicker.found, true);
    assert.equal(j.precheckReads.authList.pages, 2);
    assert.equal(j.precheckReads.authList.returned, 11);
    assert.equal(j.precheckReads.authList.complete, true);
    assert.equal(j.items[0].currentValue, STATE_EXPIRED);
    assert.equal(writesOf(r).length, 0);
});

test('写前硬阻断：未绑定抖音号、列表不完整、未知状态码、官方抖音号、注销中、无直播权限、官方控制权均拦截（0 写入）', async () => {
    const cases = [
        ['未在可选列表中', ['--aweme', UID_MISSING, '--execute'], freshState(), /不在当前账户的直播全域授权可选列表中/],
        ['授权列表不完整（总数矛盾）', ['--aweme', UID_ELIGIBLE, '--execute'], freshState({ authPages: [[makeAuthRecord({ awemeUid: UID_AUTHORIZED, authStatus: 2 })]], authTotal: 5 }), /非官方全域授权列表未读完/],
        ['存在未知 authStatus', ['--aweme', UID_ELIGIBLE, '--execute'], freshState({ authPages: [[makeAuthRecord({ authStatus: 9 })]] }), /未识别的授权状态码 authStatus=9/],
        ['官方抖音号', ['--aweme', UID_OFFICIAL, '--execute'], freshState({ awemePages: [[makeAwemeRow({ userId: UID_OFFICIAL, authTypes: [1] })]] }), /官方抖音号/],
        ['注销流程中', ['--aweme', UID_ELIGIBLE, '--execute'], freshState({ awemePages: [[makeAwemeRow({ isCancellationProgress: true })]] }), /注销流程中/],
        ['直播带货权限限制', ['--aweme', UID_ELIGIBLE, '--execute'], freshState({ awemePages: [[makeAwemeRow({ anchorLimitInfo: { isAnchorLivePermissionLimit: true } })]] }), /直播带货权限限制/],
        ['当前账户为官方千川账户 canControl', ['--aweme', UID_ELIGIBLE, '--execute'], freshState({ awemePages: [[makeAwemeRow({ uniPromApplyInfo: { canApply: false, canControl: true, hasApplied: false, hasAuthorized: false, applyType: 0 } })]] }), /canControl: true/],
    ];
    for (const [label, argv, state, pattern] of cases) {
        const r = await go(argv, state);
        assert.equal(r.code, 1, label);
        assert.equal(writesOf(r).length, 0, `${label}: 0 writes`);
        const j = r.json();
        assert.equal(j.items[0].outcome, 'FAILED', label);
        assert.equal(j.items[0].notSent, true, label);
        assert.match(j.items[0].detail, pattern, label);
        noSecrets(r);
    }
});

test('写后未观察到待确认记录绝不伪造成功：ACCEPTED_UNVERIFIED、空 data、拒绝、断连、未知读回状态、76/77 退出码', async () => {
    // 1) 平台返回成功但读回始终未出现待确认记录 → ACCEPTED_UNVERIFIED（退出 1，不重试写）
    const rUnverified = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ write: 'ignored', afterWrite: 'unchanged' }));
    assert.equal(rUnverified.code, 1);
    assert.equal(writesOf(rUnverified).length, 1);
    assert.deepEqual(rUnverified.waits, [2500, 4000, 6000]);
    assert.equal(rUnverified.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(rUnverified.json().next, /切勿盲目重复执行/);

    // 2) 写响应 data 为 null 但读回出现待确认 → OBSERVED_DESIRED_STATE（绝非 VERIFIED_SUCCESS）
    const rNullDataObserved = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ write: 'nullData', afterWrite: 'pending' }));
    assert.equal(rNullDataObserved.code, 1);
    assert.equal(rNullDataObserved.json().items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(writesOf(rNullDataObserved).length, 1);

    // 3) 写响应缺少 data 且读回无变化 → INDETERMINATE
    const rNoDataUnchanged = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ write: 'noData', afterWrite: 'unchanged' }));
    assert.equal(rNoDataUnchanged.code, 1);
    assert.equal(rNoDataUnchanged.json().items[0].outcome, 'INDETERMINATE');

    // 4) 平台业务拒绝 → FAILED，0 等待，写只发 1 次，不输出「已发送站内信」误导提示，且拒绝文本中敏感数字被脱敏
    const rRefuse = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ write: 'refuse' }));
    assert.equal(rRefuse.code, 1);
    assert.equal(rRefuse.json().items[0].outcome, 'FAILED');
    assert.equal(rRefuse.json().next, undefined);
    assert.deepEqual(rRefuse.waits, []);
    assert.equal(writesOf(rRefuse).length, 1);
    noSecrets(rRefuse);

    // 5) 发包后连接中断但读回已出现待确认 → OBSERVED_DESIRED_STATE，绝不重试写
    const rLost = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ write: 'lost', afterWrite: 'pending' }));
    assert.equal(rLost.code, 1);
    assert.equal(rLost.json().items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(writesOf(rLost).length, 1);

    // 6) 读回出现新 inviteId 但 authStatus 为未知枚举 → ACCEPTED_UNVERIFIED（不伪造成功）
    const rUnknownBack = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ afterWrite: 'unknownStatus' }));
    assert.equal(rUnknownBack.code, 1);
    assert.equal(rUnknownBack.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(rUnknownBack.json().items[0].observedValue, /authStatus 9/);
    assert.deepEqual(rUnknownBack.waits, []);

    // 7) 命中风控墙 → 退出 76
    const rWall = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ write: 'wall' }));
    assert.equal(rWall.code, 76);

    // 8) 登录失效 → 退出 77
    const rLogin = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ write: 'login' }));
    assert.equal(rLogin.code, 77);
});

test('行结构异常触发 SCHEMA_MISMATCH（0 写入，退出 1）', async () => {
    assert.throws(() => awemeApplyRow({ userId: 123 }), /SCHEMA_MISMATCH|not an id/);
    assert.throws(() => uniPromAuthRow({ inviteId: '1', authorisedAwemeInfo: { id: UID_ELIGIBLE }, authStatus: '3', marGoal: 2 }), /not a whole number/);

    const rBadAweme = await go(['--aweme', UID_ELIGIBLE, '--execute'], freshState({
        brokenAweme: { status_code: 0, message: 'success', data: { bindAwemeUserInfos: 'bad', pagination: { totalNum: '1' } } },
    }));
    assert.equal(rBadAweme.code, 1);
    assert.match(rBadAweme.err, /SCHEMA_MISMATCH/);
    assert.equal(writesOf(rBadAweme).length, 0);

    const rBadAuth = await go(['--aweme', UID_ELIGIBLE, '--execute'], freshState({
        brokenAuth: { status_code: 0, message: 'success', data: { authorizationInfos: null, pagination: { totalNum: '2' } } },
    }));
    assert.equal(rBadAuth.code, 1);
    assert.match(rBadAuth.err, /SCHEMA_MISMATCH/);
    assert.equal(writesOf(rBadAuth).length, 0);
});

test('写后授权列表读不完整（总数先于行）：先读弹窗兜底；都没有答案时继续只读等待，写只发 1 次', async () => {
    const readsOf = (r, path) => r.factory.sent.filter((x) => x.path === path).length;
    // ① 列表一直不完整，但弹窗已是 hasApplied → VERIFIED_SUCCESS（不等待）
    const rPicker = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ afterWrite: 'hasApplied', lagReads: 99, incompleteReads: 99 }));
    assert.equal(rPicker.code, 0, rPicker.err);
    assert.equal(rPicker.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(rPicker.json().readBack.verifiedVia, 'get-aweme-list-v2.uniPromApplyInfo.hasApplied');
    assert.equal(rPicker.json().readBack.authList.complete, false);
    assert.deepEqual(rPicker.waits, []);
    assert.equal(writesOf(rPicker).length, 1);

    // ② 前两次读回列表不完整，第三次出现 authStatus 3 → 等 2.5、4 秒，VERIFIED_SUCCESS
    const rLag = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ lagReads: 2, incompleteReads: 2 }));
    assert.equal(rLag.code, 0, rLag.err);
    assert.equal(rLag.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(rLag.waits, [2500, 4000]);
    assert.equal(rLag.json().readBack.reads, 3);
    assert.equal(writesOf(rLag).length, 1);

    // ③ 一直不完整、弹窗也没说 → 等满三次，ACCEPTED_UNVERIFIED，每次读回都问过弹窗，写不重发
    const rNever = await go(['--aweme', UID_ELIGIBLE, ...EXEC], freshState({ afterWrite: 'unchanged', lagReads: 99, incompleteReads: 99 }));
    assert.equal(rNever.code, 1);
    assert.equal(rNever.json().items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(rNever.waits, [2500, 4000, 6000]);
    assert.equal(rNever.json().readBack.reads, 4);
    assert.equal(rNever.json().readBack.authList.complete, false);
    assert.equal(readsOf(rNever, PATHS.awemeList), 5, '写前 1 次 + 每次读回 1 次');
    assert.equal(writesOf(rNever).length, 1);
    assert.match(rNever.json().next, /切勿盲目重复执行/);
});

test('授权记录超过默认 20 页：默认拦截并指向 --max-pages；给够页数后读完，不再因列表未读完被拦', async () => {
    const pages = Array.from({ length: 21 }, (_, pg) => Array.from({ length: 10 }, (_, i) => makeAuthRecord({ inviteId: String(830000001 + pg * 10 + i), awemeUid: UID_AUTHORIZED, authStatus: 2 })));
    const rDefault = await go(['--aweme', UID_ELIGIBLE, '--execute'], freshState({ authPages: pages }));
    assert.equal(rDefault.json().items[0].outcome, 'FAILED');
    assert.match(rDefault.json().items[0].detail, /非官方全域授权列表未读完（已读 200\/210 条，20 页）/);
    assert.match(rDefault.json().items[0].detail, /give a larger --max-pages than 20/);
    assert.equal(writesOf(rDefault).length, 0);

    const rMore = await go(['--aweme', UID_ELIGIBLE, '--max-pages', '30'], freshState({ authPages: pages }));
    assert.equal(rMore.code, 0, rMore.err);
    assert.deepEqual([rMore.json().precheckReads.authList.pages, rMore.json().precheckReads.authList.returned, rMore.json().precheckReads.authList.complete], [21, 210, true]);
    assert.equal(rMore.json().items[0].outcome, 'PREVIEW');
    assert.doesNotMatch(rMore.json().items[0].detail ?? '', /未读完/);
    assert.equal(writesOf(rMore).length, 0);

    // 总数矛盾造成的不完整（不是页数用完）不提 --max-pages
    const rShort = await go(['--aweme', UID_ELIGIBLE], freshState({ authPages: [[makeAuthRecord({ awemeUid: UID_AUTHORIZED, authStatus: 2 })]], authTotal: 5 }));
    assert.match(rShort.json().items[0].detail, /非官方全域授权列表未读完/);
    assert.doesNotMatch(rShort.json().items[0].detail, /--max-pages/);
});
