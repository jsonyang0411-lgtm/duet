import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as awemeAccounts from '../src/commands/qianchuan/aweme-accounts.mjs';
import * as quota from '../src/commands/qianchuan/quota.mjs';
import * as guideProducts from '../src/commands/qianchuan/guide-products.mjs';
import { whole } from '../src/commands/qianchuan/quota.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// 千川 part B, the 投放辅助 commands (QC-14): aweme-accounts, quota and guide-products. Every value here is made up; the answers have the structure
// the 2026-09-28 captures showed, the ids, names and numbers do not come from any account.
//
// The fixtures are built so that a projection reading the wrong field cannot pass: where the platform sends several fields of one kind
// (flags, codes, ids, numbers), each holds a value of its own — or, for the flags of a row, a column of its own across a set of rows
// (see flagRows) — and assertTellsApart says so about the fixture itself.

const COMMANDS = { qianchuan: { 'aweme-accounts': awemeAccounts, quota, 'guide-products': guideProducts } };

/** A transport that answers from a handler and records what was asked. `close` calls are counted. */
function fakeTransport(handler, pageContext = { aavid: '5550001', gfversion: '9.9.9.1' }) {
    const sent = [];
    const state = { closed: 0, made: 0 };
    return {
        sent, state,
        make: () => {
            state.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return pageContext; },
                close() { state.closed += 1; },
            };
        },
    };
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const path = (req) => new URL(req.url).pathname;
const clone = (x) => JSON.parse(JSON.stringify(x));

const getPath = (obj, p) => p.split('.').reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
/** Set the value at a dotted path; `undefined` drops the key. Returns the object. */
function setPath(obj, p, value) {
    const keys = p.split('.');
    const last = keys.pop();
    const holder = keys.reduce((o, k) => o[k], obj);
    if (value === undefined) delete holder[last];
    else holder[last] = value;
    return obj;
}

/** Run a command against an answer that is not the seen shape: SCHEMA_MISMATCH, exit 1, nothing printed, the message names the field. */
async function expectMismatch(argv, answer, says, label) {
    const fake = fakeTransport(typeof answer === 'function' ? answer : () => answer);
    const r = await run(argv, fake);
    assert.equal(r.code, 1, `${label}: ${r.err || r.out}`);
    assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
    assert.ok(r.err.includes(says), `${label}: the message says «${says}», got: ${r.err.split('\n')[0]}`);
    assert.match(r.err, /Nothing was concluded from this answer/, `${label}: the hint says nothing was concluded`);
    assert.equal(r.out, '', `${label}: nothing is printed as a result`);
    assert.equal(fake.state.closed, 1, `${label}: the transport is closed on failure too`);
    return fake;
}

/** How a value that is not the expected kind is shown in a message: [the value, how the message names it]. A string is quoted, and cut after 40 characters. */
const SAID = [
    [undefined, 'missing'], [null, 'null'], [[], 'a list'], [{}, 'an object'], [true, 'a boolean (true)'], [5, 'a number (5)'],
    ['a'.repeat(40), `"${'a'.repeat(40)}"`], ['a'.repeat(41), `"${'a'.repeat(40)}…"`],
];

/** No two of `paths` may hold the same value in every row: otherwise a projection reading the wrong one of them would go unnoticed. */
function assertTellsApart(rows, paths, what) {
    for (let i = 0; i < paths.length; i += 1) {
        for (let j = i + 1; j < paths.length; j += 1) {
            assert.ok(rows.some((row) => getPath(row, paths[i]) !== getPath(row, paths[j])), `${what}: ${paths[i]} and ${paths[j]} hold the same value in every fixture row`);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// qianchuan aweme-accounts

const AWEME_PATH = '/ad/api/creation/v1/aweme/get-aweme-list-v2';

/**
 * A marGoal 1 (推商品) row: the fields the 2026-09-28 capture showed. The capture has userId, awemeUserInfo.id and the three
 * 抖音号 fields equal; here each is different, so that a projection reading the wrong one shows.
 */
const productRow = (userId, over = {}) => ({
    hasShopPermission: true, startTime: '0', endTime: '4102416000', isAwemeC: false, isCancellationProgress: false, userId,
    authorHitPureOrderPayGray: true, authorPureBlockHitGray: false,
    awemeUserInfo: {
        id: `${userId}0`, shortId: '10000001', name: '测试抖音号A', uniqueId: '20000001', showId: '30000001',
        smallAvatar: { imageMode: 0, uri: 'test/avatar-a', urlList: ['https://example.invalid/a.png'] },
    },
    authTypes: [1], highestAuthType: 5,
    productUniPromApplyInfo: { canApply: false, canControl: false, hasApplied: false, advBindShopId: '900000001', hasAuthorized: true, applyType: 1, terminateType: 2 },
    productUniPromInfo: { isAllowMall: false },
    authStatus: 2, allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false }, multiAwemeUniPromAuthStatus: 7,
    ...over,
});

/** A marGoal 2 (推直播间) row. */
const liveRow = (userId, over = {}) => ({
    startTime: '1700000000', endTime: '4102416000', isExcellentLiveRoom: false, isAwemeC: false, isCancellationProgress: false, userId,
    authorHitPureOrderPayGray: true, authorPureBlockHitGray: false,
    awemeUserInfo: { id: `${userId}0`, shortId: '10000002', name: '测试抖音号B', uniqueId: '20000002', showId: '30000002', smallAvatar: { imageMode: 0, uri: 'x', urlList: [] } },
    authTypes: [2], highestAuthType: 4,
    anchorLimitInfo: { isAnchorLivePermissionLimit: true, anchorLimit: { anchorLimitStatus: 2, reason: 'test reason', anchorScoreStatus: 2, anchorScoreType: 3 } },
    uniPromLimitInfo: { isRoi2GroupCreated: false, isOverallMarketingAdCreated: true, tc: { isLimitEffective: false }, noBid: { isLimitEffective: true } },
    uniPromApplyInfo: { canApply: false, canControl: true, hasApplied: false, hasAuthorized: true, applyType: 2 },
    uniPromPredictInfo: { gmvDefault: '0' }, authStatus: 2, allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false },
    multiAwemeUniPromAuthStatus: 3, awemeActivityList: [], awemeAggActivityList: [],
    ...over,
});

/** The answer: rows, and the pagination block whose four fields are strings of digits. */
const awemeAnswer = (rows, { total = rows.length, page = 1, pageSize = 10 } = {}) => ({
    data: {
        bindAwemeUserInfos: rows,
        pagination: { page: String(page), pageSize: String(pageSize), totalPage: String(Math.ceil(total / pageSize)), totalNum: String(total) },
    },
    status_code: 0, message: 'success',
});

test('aweme-accounts: the request is the one the 推商品 picker sends, and the row is projected with named codes', async () => {
    const fake = fakeTransport(() => awemeAnswer([productRow('10000000000001'), productRow('10000000000002', { authTypes: [3, 99], authStatus: 3, highestAuthType: 6 })]));
    const r = await run(['qianchuan', 'aweme-accounts'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(path(req), AWEME_PATH);
    assert.deepEqual(q(req), {
        page: '1', pageSize: '10', marGoal: '1', entry: '1', action: '1', needCanApply: '0', aavid: '5550001', gfversion: '9.9.9.1',
    });
    const res = r.json();
    assert.equal(res.goal, 'product');
    assert.equal(res.marGoal, 1);
    assert.equal(res.total, 2);
    assert.equal(res.returned, 2);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.deepEqual(res.rows[0], {
        userId: '10000000000001', name: '测试抖音号A', uniqueId: '20000001', showId: '30000001', shortId: '10000001',
        authTypes: [1], authTypeNames: ['Official'], highestAuthType: 5, highestAuthTypeName: 'AccountAuthorizationAndCreateAweme',
        authStatus: 2, authStatusName: 'Authorized', multiAwemeUniPromAuthStatus: 7,
        // endTime 4102416000 is 2099-12-31T16:00:00Z, midnight at the start of 2100 in Beijing.
        authStartTime: null, authEndTime: '2100-01-01 00:00:00',
        isAwemeC: false, isCancellationProgress: false, isAllianceTalent: false, allowAllianceTalentAutoAuth: false,
        apply: {
            canApply: false, canControl: false, hasApplied: false, hasAuthorized: true,
            applyType: 1, applyTypeName: 'AnchorHold', terminateType: 2, terminateTypeName: 'AuthorizePage', bindShopId: '900000001',
        },
        hasShopPermission: true, allowMall: false,
    });
    // A code with no known name keeps its code and gets a null name; a real 0 stays 0 (see the code rows below).
    assert.deepEqual(res.rows[1].authTypes, [3, 99]);
    assert.deepEqual(res.rows[1].authTypeNames, ['AwemeCooperator', null]);
    assert.equal(res.rows[1].authStatusName, 'Denied');
    assert.equal(res.rows[1].highestAuthTypeName, 'Commodity');
    assert.equal(fake.state.closed, 1, 'the transport is closed');
    assert.doesNotMatch(r.out, /example\.invalid/, 'the avatar links are left to --raw');
});

test('aweme-accounts: --goal live asks marGoal 2 and projects the live row shape', async () => {
    const fake = fakeTransport(() => awemeAnswer([liveRow('10000000000003')]));
    const r = await run(['qianchuan', 'aweme-accounts', '--goal', 'live'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(fake.sent[0]).marGoal, '2');
    const res = r.json();
    assert.equal(res.goal, 'live');
    assert.equal(res.marGoal, 2);
    assert.deepEqual(res.rows[0], {
        userId: '10000000000003', name: '测试抖音号B', uniqueId: '20000002', showId: '30000002', shortId: '10000002',
        authTypes: [2], authTypeNames: ['Self'], highestAuthType: 4, highestAuthTypeName: 'AccountAuthorization',
        authStatus: 2, authStatusName: 'Authorized', multiAwemeUniPromAuthStatus: 3,
        // startTime 1700000000 is 2023-11-14T22:13:20Z, 06:13:20 the next morning in Beijing.
        authStartTime: '2023-11-15 06:13:20', authEndTime: '2100-01-01 00:00:00',
        isAwemeC: false, isCancellationProgress: false, isAllianceTalent: true, allowAllianceTalentAutoAuth: false,
        apply: {
            canApply: false, canControl: true, hasApplied: false, hasAuthorized: true,
            applyType: 2, applyTypeName: 'AnchorIdle', terminateType: null, terminateTypeName: null, bindShopId: null,
        },
        isExcellentLiveRoom: false,
        anchorLimit: { limited: true, status: 2, statusName: 'AnchorForbid', reason: 'test reason', scoreStatus: 2, scoreType: 3 },
        uniPromLimit: { roi2GroupCreated: false, overallMarketingAdCreated: true, tcLimitEffective: false, noBidLimitEffective: true },
    });
    assert.equal(res.rows[0].multiAwemeUniPromAuthStatus, 3, 'the code is shown; it has no name');
    assert.equal('hasShopPermission' in res.rows[0], false, 'the product-only fields are not invented for a live row');
    assert.equal('allowMall' in res.rows[0], false);
    // The empty reason of the captured rows is null, not "".
    const empty = await run(['qianchuan', 'aweme-accounts', '--goal', 'live'], fakeTransport(() => awemeAnswer([liveRow('10000000000004', { anchorLimitInfo: { isAnchorLivePermissionLimit: false, anchorLimit: { anchorLimitStatus: 1, reason: '', anchorScoreStatus: 1, anchorScoreType: 1 } } })])));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows[0].anchorLimit, { limited: false, status: 1, statusName: 'Normal', reason: null, scoreStatus: 1, scoreType: 1 });
});

/** Where each flag of a row comes from: [path in the platform's row, path in the projected row]. */
const PRODUCT_FLAGS = [
    ['isAwemeC', 'isAwemeC'], ['isCancellationProgress', 'isCancellationProgress'], ['hasShopPermission', 'hasShopPermission'],
    ['allianceInfo.isAllianceTalent', 'isAllianceTalent'], ['allianceInfo.allowAllianceTalentAutoAuth', 'allowAllianceTalentAutoAuth'],
    ['productUniPromApplyInfo.canApply', 'apply.canApply'], ['productUniPromApplyInfo.canControl', 'apply.canControl'],
    ['productUniPromApplyInfo.hasApplied', 'apply.hasApplied'], ['productUniPromApplyInfo.hasAuthorized', 'apply.hasAuthorized'],
    ['productUniPromInfo.isAllowMall', 'allowMall'],
];
const LIVE_FLAGS = [
    ['isAwemeC', 'isAwemeC'], ['isCancellationProgress', 'isCancellationProgress'], ['isExcellentLiveRoom', 'isExcellentLiveRoom'],
    ['allianceInfo.isAllianceTalent', 'isAllianceTalent'], ['allianceInfo.allowAllianceTalentAutoAuth', 'allowAllianceTalentAutoAuth'],
    ['uniPromApplyInfo.canApply', 'apply.canApply'], ['uniPromApplyInfo.canControl', 'apply.canControl'],
    ['uniPromApplyInfo.hasApplied', 'apply.hasApplied'], ['uniPromApplyInfo.hasAuthorized', 'apply.hasAuthorized'],
    ['anchorLimitInfo.isAnchorLivePermissionLimit', 'anchorLimit.limited'],
    ['uniPromLimitInfo.isRoi2GroupCreated', 'uniPromLimit.roi2GroupCreated'], ['uniPromLimitInfo.isOverallMarketingAdCreated', 'uniPromLimit.overallMarketingAdCreated'],
    ['uniPromLimitInfo.tc.isLimitEffective', 'uniPromLimit.tcLimitEffective'], ['uniPromLimitInfo.noBid.isLimitEffective', 'uniPromLimit.noBidLimitEffective'],
];

/**
 * Truth-table rows for a set of flags: one row with every flag true, one with every flag false, then one row per bit of the
 * flags' numbers 1..n. Two flags never share a column and none is constant, so a projection that reads one flag where it
 * should read another, or a constant, gives a different answer on at least one row.
 */
function flagRows(flags, make) {
    const bits = Math.ceil(Math.log2(flags.length + 1));
    const patterns = [flags.map(() => true), flags.map(() => false)];
    for (let k = 0; k < bits; k += 1) patterns.push(flags.map((_, i) => (((i + 1) >> k) & 1) === 1));
    return patterns.map((pattern, r) => {
        const row = make(`10000000001${String(r).padStart(3, '0')}`);
        flags.forEach(([from], i) => setPath(row, from, pattern[i]));
        return row;
    });
}

test('aweme-accounts: every flag is read from its own field, for both goals (truth-table rows: no two flags share a column)', async () => {
    for (const [goal, flags, make] of [['product', PRODUCT_FLAGS, productRow], ['live', LIVE_FLAGS, liveRow]]) {
        const rows = flagRows(flags, make);
        assertTellsApart(rows, flags.map(([from]) => from), `${goal} flags`);
        const r = await run(['qianchuan', 'aweme-accounts', '--goal', goal], fakeTransport(() => awemeAnswer(rows)));
        assert.equal(r.code, 0, r.err);
        const out = r.json().rows;
        assert.equal(out.length, rows.length);
        rows.forEach((row, i) => {
            for (const [from, to] of flags) {
                assert.equal(getPath(out[i], to), getPath(row, from), `${goal} row ${i}: ${to} is read from ${from}`);
            }
        });
    }
});

/** The enumerations' names, written out here from the front end's enums (see the header of the command). */
const NAMES = {
    authType: { 1: 'Official', 2: 'Self', 3: 'AwemeCooperator', 4: 'AwemeCooperatorSingleVideo', 5: 'AwemeCooperatorLiveRoom', 100: 'BindTypeExpired', 101: 'BindTypeUnauthorized' },
    highest: ['Unknown', 'VideoItem', 'VideoUser', 'LiveUser', 'AccountAuthorization', 'AccountAuthorizationAndCreateAweme', 'Commodity'],
    authStatus: { 1: 'UnAuthorized', 2: 'Authorized', 3: 'Denied' },
    applyType: ['Forbid', 'AnchorHold', 'AnchorIdle'],
    terminate: { 1: 'CreateOrderPage', 2: 'AuthorizePage' },
    anchorStatus: ['Unknown', 'Normal', 'AnchorForbid', 'AnchorReachUpperLimitToday'],
};
const AUTH_TYPE_CODES = [1, 2, 3, 4, 5, 100, 101];

/** Seven rows of a goal, each with other codes: every member of each enumeration appears, and the codes of one row differ from each other. */
function codeRows(goal) {
    const make = goal === 'product' ? productRow : liveRow;
    return [0, 1, 2, 3, 4, 5, 6].map((r) => {
        const row = make(`10000000002${String(r).padStart(3, '0')}`);
        const codes = {
            highestAuthType: r, authStatus: 1 + (r % 3), multiAwemeUniPromAuthStatus: 10 + ((r * 5) % 7),
            [goal === 'product' ? 'productUniPromApplyInfo.applyType' : 'uniPromApplyInfo.applyType']: (r + 1) % 3,
        };
        if (goal === 'product') codes['productUniPromApplyInfo.terminateType'] = 1 + ((r + 1) % 2);
        else {
            codes['anchorLimitInfo.anchorLimit.anchorLimitStatus'] = (r + 2) % 4;
            codes['anchorLimitInfo.anchorLimit.anchorScoreStatus'] = 20 + r;
            codes['anchorLimitInfo.anchorLimit.anchorScoreType'] = 30 + ((r * 3) % 7);
        }
        for (const [p, v] of Object.entries(codes)) setPath(row, p, v);
        row.authTypes = r === 0 ? AUTH_TYPE_CODES : [AUTH_TYPE_CODES[r - 1]];
        return row;
    });
}

test('aweme-accounts: every code is read from its own field and named by its own table, for every member of each enumeration', async () => {
    for (const goal of ['product', 'live']) {
        const rows = codeRows(goal);
        const apply = goal === 'product' ? 'productUniPromApplyInfo' : 'uniPromApplyInfo';
        const fields = [
            ['highestAuthType', 'highestAuthType'], ['authStatus', 'authStatus'], ['multiAwemeUniPromAuthStatus', 'multiAwemeUniPromAuthStatus'],
            [`${apply}.applyType`, 'apply.applyType'],
            ...(goal === 'product'
                ? [['productUniPromApplyInfo.terminateType', 'apply.terminateType']]
                : [['anchorLimitInfo.anchorLimit.anchorLimitStatus', 'anchorLimit.status'], ['anchorLimitInfo.anchorLimit.anchorScoreStatus', 'anchorLimit.scoreStatus'],
                    ['anchorLimitInfo.anchorLimit.anchorScoreType', 'anchorLimit.scoreType']]),
        ];
        assertTellsApart(rows, fields.map(([from]) => from), `${goal} codes`);
        const r = await run(['qianchuan', 'aweme-accounts', '--goal', goal], fakeTransport(() => awemeAnswer(rows)));
        assert.equal(r.code, 0, r.err);
        const out = r.json().rows;
        rows.forEach((row, i) => {
            for (const [from, to] of fields) assert.equal(getPath(out[i], to), getPath(row, from), `${goal} row ${i}: ${to} is read from ${from}`);
            assert.deepEqual(out[i].authTypes, row.authTypes, `${goal} row ${i}`);
            assert.deepEqual(out[i].authTypeNames, row.authTypes.map((c) => NAMES.authType[c]), `${goal} row ${i}: authTypeNames`);
            assert.equal(out[i].highestAuthTypeName, NAMES.highest[i], `${goal} row ${i}: highestAuthTypeName`);
            assert.equal(out[i].authStatusName, NAMES.authStatus[1 + (i % 3)], `${goal} row ${i}: authStatusName`);
            assert.equal(out[i].apply.applyTypeName, NAMES.applyType[(i + 1) % 3], `${goal} row ${i}: applyTypeName`);
            if (goal === 'product') assert.equal(out[i].apply.terminateTypeName, NAMES.terminate[1 + ((i + 1) % 2)], `${goal} row ${i}: terminateTypeName`);
            else assert.equal(out[i].anchorLimit.statusName, NAMES.anchorStatus[(i + 2) % 4], `${goal} row ${i}: anchorLimit.statusName`);
        });
    }
});

test('aweme-accounts: a code with no known name keeps its code and gets a null name', async () => {
    const product = productRow('10000000000041', { authTypes: [99], highestAuthType: 99, authStatus: 9 });
    setPath(product, 'productUniPromApplyInfo.applyType', 9);
    setPath(product, 'productUniPromApplyInfo.terminateType', 9);
    const p = await run(['qianchuan', 'aweme-accounts'], fakeTransport(() => awemeAnswer([product])));
    assert.equal(p.code, 0, p.err);
    const [pr] = p.json().rows;
    assert.deepEqual([pr.authTypes, pr.authTypeNames], [[99], [null]]);
    assert.deepEqual([pr.highestAuthType, pr.highestAuthTypeName, pr.authStatus, pr.authStatusName], [99, null, 9, null]);
    assert.deepEqual([pr.apply.applyType, pr.apply.applyTypeName, pr.apply.terminateType, pr.apply.terminateTypeName], [9, null, 9, null]);
    const live = liveRow('10000000000042');
    setPath(live, 'anchorLimitInfo.anchorLimit.anchorLimitStatus', 9);
    const l = await run(['qianchuan', 'aweme-accounts', '--goal', 'live'], fakeTransport(() => awemeAnswer([live])));
    assert.equal(l.code, 0, l.err);
    assert.deepEqual([l.json().rows[0].anchorLimit.status, l.json().rows[0].anchorLimit.statusName], [9, null]);
});

test('aweme-accounts: the times are Unix seconds as digits or as a number; 0 is "no time"; each is read from its own field', async () => {
    const rows = [
        productRow('10000000000051', { startTime: 1700000000, endTime: '4102416000' }),
        productRow('10000000000052', { startTime: '0', endTime: 0 }),
        productRow('10000000000053', { startTime: '4102416000', endTime: '1700000000' }),
    ];
    const r = await run(['qianchuan', 'aweme-accounts'], fakeTransport(() => awemeAnswer(rows)));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => [x.authStartTime, x.authEndTime]), [
        ['2023-11-15 06:13:20', '2100-01-01 00:00:00'],
        [null, null],
        ['2100-01-01 00:00:00', '2023-11-15 06:13:20'],
    ]);
});

test('aweme-accounts: the apply block\'s terminateType and advBindShopId may be absent (null); the rest of the row may not', async () => {
    for (const drop of [undefined, null]) {
        const product = productRow('10000000000061');
        setPath(product, 'productUniPromApplyInfo.terminateType', drop);
        setPath(product, 'productUniPromApplyInfo.advBindShopId', drop);
        const r = await run(['qianchuan', 'aweme-accounts'], fakeTransport(() => awemeAnswer([product])));
        assert.equal(r.code, 0, r.err);
        const { apply } = r.json().rows[0];
        assert.deepEqual([apply.terminateType, apply.terminateTypeName, apply.bindShopId], [null, null, null]);
        assert.equal(apply.applyType, 1, 'the rest of the block is read as before');
    }
});

/** A drifted row: [label, goal, how to break a row, what the message says]. */
const AT = (goal) => `抖音号 ${goal} page 1 row 0`;
const DRIFT = [
    ['awemeUserInfo dropped', 'product', (r) => setPath(r, 'awemeUserInfo', undefined), `${AT('product')}: "awemeUserInfo" is missing, not an object`],
    ['awemeUserInfo null', 'product', (r) => setPath(r, 'awemeUserInfo', null), `${AT('product')}: "awemeUserInfo" is null, not an object`],
    ['awemeUserInfo a list', 'product', (r) => setPath(r, 'awemeUserInfo', []), `${AT('product')}: "awemeUserInfo" is a list, not an object`],
    ['name dropped', 'product', (r) => setPath(r, 'awemeUserInfo.name', undefined), `${AT('product')} awemeUserInfo: "name" is missing, not text`],
    ['name a number', 'product', (r) => setPath(r, 'awemeUserInfo.name', 5), `${AT('product')} awemeUserInfo: "name" is a number (5), not text`],
    ['uniqueId dropped', 'product', (r) => setPath(r, 'awemeUserInfo.uniqueId', undefined), `${AT('product')} awemeUserInfo: "uniqueId" is missing, not text`],
    ['showId null', 'product', (r) => setPath(r, 'awemeUserInfo.showId', null), `${AT('product')} awemeUserInfo: "showId" is null, not text`],
    ['shortId a number', 'product', (r) => setPath(r, 'awemeUserInfo.shortId', 7), `${AT('product')} awemeUserInfo: "shortId" is a number (7), not text`],
    ['authTypes dropped', 'product', (r) => setPath(r, 'authTypes', undefined), `${AT('product')}: "authTypes" is missing, not a list`],
    ['authTypes a string', 'product', (r) => setPath(r, 'authTypes', '1'), `${AT('product')}: "authTypes" is "1", not a list`],
    ['authTypes holds a string', 'product', (r) => setPath(r, 'authTypes', ['2']), `${AT('product')}: "authTypes[0]" is "2", not an integer`],
    ['authTypes holds a fraction', 'product', (r) => setPath(r, 'authTypes', [1, 1.5]), `${AT('product')}: "authTypes[1]" is a number (1.5), not an integer`],
    ['highestAuthType dropped', 'product', (r) => setPath(r, 'highestAuthType', undefined), `${AT('product')}: "highestAuthType" is missing, not an integer`],
    ['highestAuthType text', 'product', (r) => setPath(r, 'highestAuthType', '5'), `${AT('product')}: "highestAuthType" is "5", not an integer`],
    ['authStatus text', 'product', (r) => setPath(r, 'authStatus', '2'), `${AT('product')}: "authStatus" is "2", not an integer`],
    ['authStatus null', 'product', (r) => setPath(r, 'authStatus', null), `${AT('product')}: "authStatus" is null, not an integer`],
    ['multiAwemeUniPromAuthStatus dropped', 'product', (r) => setPath(r, 'multiAwemeUniPromAuthStatus', undefined), `${AT('product')}: "multiAwemeUniPromAuthStatus" is missing, not an integer`],
    ['startTime dropped', 'product', (r) => setPath(r, 'startTime', undefined), `${AT('product')}: "startTime" is missing, not Unix seconds`],
    ['startTime text', 'product', (r) => setPath(r, 'startTime', 'abc'), `${AT('product')}: "startTime" is "abc", not Unix seconds`],
    ['endTime null', 'product', (r) => setPath(r, 'endTime', null), `${AT('product')}: "endTime" is null, not Unix seconds`],
    ['endTime negative', 'product', (r) => setPath(r, 'endTime', -5), `${AT('product')}: "endTime" is a number (-5), not Unix seconds`],
    ['endTime a fraction', 'product', (r) => setPath(r, 'endTime', 1.5), `${AT('product')}: "endTime" is a number (1.5), not Unix seconds`],
    ['endTime no date can hold', 'product', (r) => setPath(r, 'endTime', '99999999999999'), `${AT('product')}: "endTime" is "99999999999999", not Unix seconds within the range of a date`],
    ['isAwemeC text', 'product', (r) => setPath(r, 'isAwemeC', 'false'), `${AT('product')}: "isAwemeC" is "false", not true/false`],
    ['isCancellationProgress dropped', 'product', (r) => setPath(r, 'isCancellationProgress', undefined), `${AT('product')}: "isCancellationProgress" is missing, not true/false`],
    ['allianceInfo dropped', 'product', (r) => setPath(r, 'allianceInfo', undefined), `${AT('product')}: "allianceInfo" is missing, not an object`],
    ['isAllianceTalent text', 'product', (r) => setPath(r, 'allianceInfo.isAllianceTalent', 'yes'), `${AT('product')} allianceInfo: "isAllianceTalent" is "yes", not true/false`],
    ['allowAllianceTalentAutoAuth dropped', 'product', (r) => setPath(r, 'allianceInfo.allowAllianceTalentAutoAuth', undefined), `${AT('product')} allianceInfo: "allowAllianceTalentAutoAuth" is missing, not true/false`],
    ['productUniPromApplyInfo dropped', 'product', (r) => setPath(r, 'productUniPromApplyInfo', undefined), `${AT('product')}: "productUniPromApplyInfo" is missing, not an object`],
    ['productUniPromApplyInfo a list', 'product', (r) => setPath(r, 'productUniPromApplyInfo', []), `${AT('product')}: "productUniPromApplyInfo" is a list, not an object`],
    ['canApply dropped', 'product', (r) => setPath(r, 'productUniPromApplyInfo.canApply', undefined), `${AT('product')} productUniPromApplyInfo: "canApply" is missing, not true/false`],
    ['hasAuthorized text', 'product', (r) => setPath(r, 'productUniPromApplyInfo.hasAuthorized', 'true'), `${AT('product')} productUniPromApplyInfo: "hasAuthorized" is "true", not true/false`],
    ['applyType text', 'product', (r) => setPath(r, 'productUniPromApplyInfo.applyType', '0'), `${AT('product')} productUniPromApplyInfo: "applyType" is "0", not an integer`],
    ['terminateType text (optional, but typed when there)', 'product', (r) => setPath(r, 'productUniPromApplyInfo.terminateType', '1'), `${AT('product')} productUniPromApplyInfo: "terminateType" is "1", not an integer`],
    ['advBindShopId a number (optional, but typed when there)', 'product', (r) => setPath(r, 'productUniPromApplyInfo.advBindShopId', 900000001), `${AT('product')} productUniPromApplyInfo: "advBindShopId" is a number (900000001), not a string of digits`],
    ['hasShopPermission dropped', 'product', (r) => setPath(r, 'hasShopPermission', undefined), `${AT('product')}: "hasShopPermission" is missing, not true/false`],
    ['productUniPromInfo dropped', 'product', (r) => setPath(r, 'productUniPromInfo', undefined), `${AT('product')}: "productUniPromInfo" is missing, not an object`],
    ['isAllowMall a number', 'product', (r) => setPath(r, 'productUniPromInfo.isAllowMall', 1), `${AT('product')} productUniPromInfo: "isAllowMall" is a number (1), not true/false`],
    ['userId an object', 'product', (r) => setPath(r, 'userId', {}), `${AT('product')}: "userId" is an object, not a string of digits`],
    ['userId a JSON number', 'product', (r) => setPath(r, 'userId', 123), `${AT('product')}: "userId" is a number (123), not a string of digits`],
    ['userId not digits', 'product', (r) => setPath(r, 'userId', 'abc'), `${AT('product')}: "userId" is "abc", not a string of digits`],
    ['isExcellentLiveRoom dropped', 'live', (r) => setPath(r, 'isExcellentLiveRoom', undefined), `${AT('live')}: "isExcellentLiveRoom" is missing, not true/false`],
    ['anchorLimitInfo dropped', 'live', (r) => setPath(r, 'anchorLimitInfo', undefined), `${AT('live')}: "anchorLimitInfo" is missing, not an object`],
    ['anchorLimit dropped', 'live', (r) => setPath(r, 'anchorLimitInfo.anchorLimit', undefined), `${AT('live')} anchorLimitInfo: "anchorLimit" is missing, not an object`],
    ['isAnchorLivePermissionLimit text', 'live', (r) => setPath(r, 'anchorLimitInfo.isAnchorLivePermissionLimit', 'no'), `${AT('live')} anchorLimitInfo: "isAnchorLivePermissionLimit" is "no", not true/false`],
    ['anchorLimitStatus dropped', 'live', (r) => setPath(r, 'anchorLimitInfo.anchorLimit.anchorLimitStatus', undefined), `${AT('live')} anchorLimitInfo anchorLimit: "anchorLimitStatus" is missing, not an integer`],
    ['reason dropped', 'live', (r) => setPath(r, 'anchorLimitInfo.anchorLimit.reason', undefined), `${AT('live')} anchorLimitInfo anchorLimit: "reason" is missing, not text`],
    ['reason a number', 'live', (r) => setPath(r, 'anchorLimitInfo.anchorLimit.reason', 5), `${AT('live')} anchorLimitInfo anchorLimit: "reason" is a number (5), not text`],
    ['anchorScoreStatus text', 'live', (r) => setPath(r, 'anchorLimitInfo.anchorLimit.anchorScoreStatus', '1'), `${AT('live')} anchorLimitInfo anchorLimit: "anchorScoreStatus" is "1", not an integer`],
    ['anchorScoreType dropped', 'live', (r) => setPath(r, 'anchorLimitInfo.anchorLimit.anchorScoreType', undefined), `${AT('live')} anchorLimitInfo anchorLimit: "anchorScoreType" is missing, not an integer`],
    ['uniPromLimitInfo dropped', 'live', (r) => setPath(r, 'uniPromLimitInfo', undefined), `${AT('live')}: "uniPromLimitInfo" is missing, not an object`],
    ['isRoi2GroupCreated dropped', 'live', (r) => setPath(r, 'uniPromLimitInfo.isRoi2GroupCreated', undefined), `${AT('live')} uniPromLimitInfo: "isRoi2GroupCreated" is missing, not true/false`],
    ['isOverallMarketingAdCreated text', 'live', (r) => setPath(r, 'uniPromLimitInfo.isOverallMarketingAdCreated', 'yes'), `${AT('live')} uniPromLimitInfo: "isOverallMarketingAdCreated" is "yes", not true/false`],
    ['tc dropped', 'live', (r) => setPath(r, 'uniPromLimitInfo.tc', undefined), `${AT('live')} uniPromLimitInfo: "tc" is missing, not an object`],
    ['tc.isLimitEffective text', 'live', (r) => setPath(r, 'uniPromLimitInfo.tc.isLimitEffective', 'yes'), `${AT('live')} uniPromLimitInfo tc: "isLimitEffective" is "yes", not true/false`],
    ['noBid.isLimitEffective dropped', 'live', (r) => setPath(r, 'uniPromLimitInfo.noBid.isLimitEffective', undefined), `${AT('live')} uniPromLimitInfo noBid: "isLimitEffective" is missing, not true/false`],
    ['uniPromApplyInfo dropped', 'live', (r) => setPath(r, 'uniPromApplyInfo', undefined), `${AT('live')}: "uniPromApplyInfo" is missing, not an object`],
    ['uniPromApplyInfo.applyType dropped', 'live', (r) => setPath(r, 'uniPromApplyInfo.applyType', undefined), `${AT('live')} uniPromApplyInfo: "applyType" is missing, not an integer`],
    ['uniPromApplyInfo.canControl null', 'live', (r) => setPath(r, 'uniPromApplyInfo.canControl', null), `${AT('live')} uniPromApplyInfo: "canControl" is null, not true/false`],
];

test('aweme-accounts: a field the captures always showed, missing or of another type, is SCHEMA_MISMATCH naming the row and the field — never a row of nulls', async () => {
    for (const [label, goal, mutate, says] of DRIFT) {
        const row = (goal === 'product' ? productRow : liveRow)('10000000000071');
        mutate(row);
        const fake = await expectMismatch(['qianchuan', 'aweme-accounts', '--goal', goal], awemeAnswer([row]), says, label);
        assert.equal(fake.sent.length, 1, label);
    }
});

test('aweme-accounts: a message shows what it got — missing, null, a list, an object, a boolean, a number, or the text (cut after 40 characters)', async () => {
    for (const [value, shown] of SAID.filter(([v]) => v !== 5)) { // 5 is a fine integer
        const row = productRow('10000000000074');
        setPath(row, 'authStatus', value);
        await expectMismatch(['qianchuan', 'aweme-accounts'], awemeAnswer([row]), `${AT('product')}: "authStatus" is ${shown}, not an integer`, `authStatus ${shown}`);
    }
    // For a text field it is the non-text kinds that are shown.
    for (const [value, shown] of SAID.filter(([v]) => typeof v !== 'string')) {
        const row = productRow('10000000000073');
        setPath(row, 'awemeUserInfo.name', value);
        await expectMismatch(['qianchuan', 'aweme-accounts'], awemeAnswer([row]), `${AT('product')} awemeUserInfo: "name" is ${shown}, not text`, `name ${shown}`);
    }
});

test('aweme-accounts: the same check applies with --raw, and a bad row stops the read at its page', async () => {
    const rawLabels = ['awemeUserInfo dropped', 'authStatus text', 'endTime no date can hold', 'userId a JSON number', 'anchorLimit dropped', 'reason dropped', 'tc.isLimitEffective text'];
    const picked = DRIFT.filter(([label]) => rawLabels.includes(label));
    assert.equal(picked.length, rawLabels.length, 'every label is one of the DRIFT rows');
    for (const [label, goal, mutate, says] of picked) {
        const row = (goal === 'product' ? productRow : liveRow)('10000000000072');
        mutate(row);
        await expectMismatch(['qianchuan', 'aweme-accounts', '--goal', goal, '--raw'], awemeAnswer([row]), says, `${label} (--raw)`);
    }
    // Page 1 fine, page 2 has a bad second row: the message names page 2 and row 1.
    const bad = productRow('10000000000075');
    setPath(bad, 'authStatus', '2');
    const fake = await expectMismatch(['qianchuan', 'aweme-accounts', '--page-size', '2'], (req) => {
        const page = Number(q(req).page);
        return awemeAnswer(page === 1 ? [productRow('10000000000073'), productRow('10000000000074')] : [productRow('10000000000076'), bad], { total: 6, page, pageSize: 2 });
    }, '抖音号 product page 2 row 1: "authStatus" is "2", not an integer', 'page 2 row 1');
    assert.equal(fake.sent.length, 2, 'page 3 is not asked for');
    // A bad row on page 1 ends the read there.
    const first = productRow('10000000000077');
    setPath(first, 'authStatus', null);
    const early = await expectMismatch(['qianchuan', 'aweme-accounts', '--page-size', '2'], () => awemeAnswer([first, productRow('10000000000078')], { total: 6, pageSize: 2 }),
        '抖音号 product page 1 row 0: "authStatus" is null, not an integer', 'page 1 row 0');
    assert.equal(early.sent.length, 1, 'page 2 is not asked for');
});

test('aweme-accounts: a legit empty answer is an empty, complete listing', async () => {
    const r = await run(['qianchuan', 'aweme-accounts'], fakeTransport(() => awemeAnswer([], { total: 0 })));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.rows, []);
    assert.equal(res.total, 0);
    assert.equal(res.returned, 0);
    assert.equal(res.complete, true);
});

test('aweme-accounts: an answer that is not the seen shape is SCHEMA_MISMATCH (exit 1), never an empty list', async () => {
    const answers = {
        'data missing': { status_code: 0, message: 'success' },
        'data is a list': { status_code: 0, message: 'success', data: [] },
        'list missing': { status_code: 0, message: 'success', data: { pagination: { page: '1', pageSize: '10', totalPage: '0', totalNum: '0' } } },
        'list is null': { status_code: 0, message: 'success', data: { bindAwemeUserInfos: null, pagination: { totalNum: '0' } } },
        'list is an object': { status_code: 0, message: 'success', data: { bindAwemeUserInfos: {}, pagination: { totalNum: '0' } } },
        'row without userId': awemeAnswer([{ awemeUserInfo: { name: 'x' } }]),
        'row with an empty userId': awemeAnswer([productRow('')]),
        'row that is not an object': awemeAnswer(['10000000000001']),
        'pagination missing': { status_code: 0, message: 'success', data: { bindAwemeUserInfos: [] } },
        'totalNum missing': { status_code: 0, message: 'success', data: { bindAwemeUserInfos: [], pagination: { page: '1' } } },
        'totalNum malformed': { status_code: 0, message: 'success', data: { bindAwemeUserInfos: [], pagination: { totalNum: 'many' } } },
        'totalNum negative': { status_code: 0, message: 'success', data: { bindAwemeUserInfos: [], pagination: { totalNum: '-1' } } },
    };
    for (const [name, answer] of Object.entries(answers)) {
        const fake = fakeTransport(() => answer);
        const r = await run(['qianchuan', 'aweme-accounts'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
        assert.equal(fake.sent.length, 1, name);
        assert.equal(fake.state.closed, 1, `${name}: the transport is closed on failure too`);
    }
});

test('aweme-accounts: a platform business error passes through with its code and words; a login answer is 77', async () => {
    const business = await run(['qianchuan', 'aweme-accounts'], fakeTransport(() => ({ status_code: 3001, message: '会话缓存信息已失效', data: {} })));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 3001 — 会话缓存信息已失效/);
    const login = await run(['qianchuan', 'aweme-accounts'], fakeTransport(() => ({ status_code: 40001, message: '登录失效，请重新登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    assert.match(login.err, /登录失效，请重新登录/);
});

test('aweme-accounts: several pages, a short last page, and the platform total decides when to stop', async () => {
    const ids = ['10000000000011', '10000000000012', '10000000000013', '10000000000014', '10000000000015'];
    const fake = fakeTransport((req) => {
        const { page, pageSize } = q(req);
        const from = (Number(page) - 1) * Number(pageSize);
        return awemeAnswer(ids.slice(from, from + Number(pageSize)).map((id) => productRow(id)), { total: 5, page: Number(page), pageSize: Number(pageSize) });
    });
    const r = await run(['qianchuan', 'aweme-accounts', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => [q(x).page, q(x).pageSize]), [['1', '2'], ['2', '2'], ['3', '2']]);
    const res = r.json();
    assert.deepEqual(res.rows.map((x) => x.userId), ids);
    assert.equal(res.total, 5);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 3);
    assert.equal(res.transport, undefined, 'a fake transport has no describe()');
});

test('aweme-accounts: --limit stops early and says the read is not complete; --max-pages does too', async () => {
    const fake = fakeTransport((req) => {
        const page = Number(q(req).page);
        return awemeAnswer([productRow(`1000000000002${page}`), productRow(`1000000000003${page}`)], { total: 40, page, pageSize: 2 });
    });
    const limited = await run(['qianchuan', 'aweme-accounts', '--page-size', '2', '--limit', '3'], fake);
    assert.equal(limited.code, 0, limited.err);
    assert.equal(fake.sent.length, 2, 'ceil(3 / 2) requests');
    assert.equal(limited.json().returned, 3);
    assert.equal(limited.json().complete, false);
    assert.equal(limited.json().total, 40);

    const capped = fakeTransport((req) => {
        const page = Number(q(req).page);
        return awemeAnswer([productRow(`1000000000004${page}`), productRow(`1000000000005${page}`)], { total: 40, page, pageSize: 2 });
    });
    const c = await run(['qianchuan', 'aweme-accounts', '--page-size', '2', '--max-pages', '2'], capped);
    assert.equal(c.code, 0, c.err);
    assert.equal(capped.sent.length, 2);
    assert.equal(c.json().returned, 4);
    assert.equal(c.json().complete, false);
    assert.equal(c.json().pages, 2);
});

test('aweme-accounts: a page that opens with the same first row as an earlier page is refused (the page parameter is not honoured)', async () => {
    const fake = fakeTransport(() => awemeAnswer([productRow('10000000000061'), productRow('10000000000062')], { total: 6, pageSize: 2 }));
    const r = await run(['qianchuan', 'aweme-accounts', '--page-size', '2'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*page 2 opens with the same first row as page 1/);
    assert.equal(fake.sent.length, 2);
});

test('aweme-accounts: an account repeated inside a later page is reported, and the read is not complete', async () => {
    const fake = fakeTransport((req) => {
        const page = Number(q(req).page);
        return awemeAnswer(page === 1 ? [productRow('10000000000071'), productRow('10000000000072')] : [productRow('10000000000073'), productRow('10000000000072')], { total: 4, page, pageSize: 2 });
    });
    const r = await run(['qianchuan', 'aweme-accounts', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().duplicateIds, ['10000000000072']);
    assert.equal(r.json().complete, false);
});

test('aweme-accounts: usage errors are raised before any request is sent', async () => {
    const cases = [
        [['--goal', 'both'], /--goal must be product or live/],
        [['--goal', 'constructor'], /--goal must be product or live/],
        [['--page-size', '0'], /--page-size must be a positive integer/],
        [['--page-size', '51'], /--page-size must be at most 50/],
        [['--limit', 'abc'], /--limit must be a positive integer/],
        [['--max-pages', '-1'], /--max-pages/],
        [['--aavid', 'abc'], /--aavid must be digits/],
        [['--nonsense'], /unknown option --nonsense/],
    ];
    for (const [flags, message] of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['qianchuan', 'aweme-accounts', ...flags], fake);
        assert.equal(r.code, 2, flags.join(' '));
        assert.match(r.err, message, flags.join(' '));
        assert.equal(fake.sent.length, 0, `${flags.join(' ')}: nothing was sent`);
        assert.equal(fake.state.made, 0, `${flags.join(' ')}: not even the transport was made`);
    }
    const noTab = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
    const r = await run(['qianchuan', 'aweme-accounts'], noTab);
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.equal(noTab.sent.length, 0);
});

test('aweme-accounts: --aavid overrides the tab; --raw returns the rows exactly as the platform sent them', async () => {
    const row = productRow('10000000000081', { someFieldNobodyHasSeen: { nested: [1, 2] } });
    const fake = fakeTransport(() => awemeAnswer([row]));
    const r = await run(['qianchuan', 'aweme-accounts', '--aavid', '777', '--raw'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(fake.sent[0]).aavid, '777');
    assert.deepEqual(r.json().rows, [row]);
});

test('aweme-accounts: a tab without gfversion sends the account only', async () => {
    const fake = fakeTransport(() => awemeAnswer([]), { aavid: '5550001', gfversion: null });
    const r = await run(['qianchuan', 'aweme-accounts'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal('gfversion' in q(fake.sent[0]), false);
    assert.equal(q(fake.sent[0]).aavid, '5550001');
});

test('aweme-accounts over HTTP: the same request through fetch with the session\'s account; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const fetch = fakeFetch(() => awemeAnswer([productRow('10000000000091')]));
    const ok = await httpRun(['qianchuan', 'aweme-accounts', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const [call] = fetch.calls;
    assert.equal(call.method, 'GET');
    assert.equal(call.body, undefined);
    const u = new URL(call.url);
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${AWEME_PATH}`);
    assert.deepEqual(Object.fromEntries(u.searchParams), {
        page: '1', pageSize: '10', marGoal: '1', entry: '1', action: '1', needCanApply: '0', aavid: '5550001', gfversion: '9.9.9.1',
    });
    assert.equal(ok.json().transport.kind, 'http');
    assert.equal(ok.json().transport.platformRequests, 1);
    assert.equal(ok.json().rows[0].userId, '10000000000091');

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await httpRun(['qianchuan', 'aweme-accounts', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(bad.err, /--transport page/);
    assert.equal(bad.out, '', 'no result is printed');
    assert.equal(empty.calls.length, 1, 'no retry');
});

test('aweme-accounts over HTTP: no account in the session and none given is a usage error before anything is sent', async () => {
    const file = sessionAt(['qianchuan']);
    const fetch = fakeFetch(() => { throw new Error('must not send'); });
    const r = await httpRun(['qianchuan', 'aweme-accounts', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account: the session holds none/);
    assert.equal(fetch.calls.length, 0);
});

test('a bad --aavid is refused before the transport is made: the usage error, not a missing session file or an unreachable Chrome', async () => {
    for (const name of ['aweme-accounts', 'quota', 'guide-products']) {
        for (const how of [['--session-file', '/nonexistent/dy-session.json'], ['--session-from', 'chrome']]) {
            const none = fakeFetch(() => { throw new Error('must not send'); });
            const r = await httpRun(['qianchuan', name, '--transport', 'http', ...how, '--aavid', 'abc'], { fetch: none, extra: { commands: COMMANDS } });
            assert.equal(r.code, 2, `${name} ${how[0]}`);
            assert.match(r.err, /--aavid must be digits/, `${name} ${how[0]}`);
            assert.doesNotMatch(r.err, /NO_SESSION_FILE|CDP_UNREACHABLE/, `${name} ${how[0]}: nothing about the environment was tried first`);
            assert.equal(none.calls.length, 0, `${name} ${how[0]}`);
        }
    }
});

// ---------------------------------------------------------------------------------------------------------------
// qianchuan quota

const DIAGNOSIS_PATH = '/ad/marketing/data/api/v1/diagnosis/adv_quota_data';
const CHECK_PATH = '/ad/api/tool/v1/quota/check-adv-quota-data';
const DIAG = '配额诊断 adv_quota_data';
const CHECK = '配额使用 check-adv-quota-data';

/** A level table as the platform sends it: numbers as strings of digits, level a JSON number, the last upper bound "-1". */
const levelTable = () => [
    { level: 1, lowerCost: '0', upperCost: '30000000', quotaCount: '20', bufferQuotaCount: '25' },
    { level: 2, lowerCost: '30000000', upperCost: '300000000', quotaCount: '50', bufferQuotaCount: '60' },
    { level: 3, lowerCost: '300000000', upperCost: '-1', quotaCount: '100', bufferQuotaCount: '120' },
];
const searchLevels = () => [
    { level: 1, lowerCost: '0', upperCost: '50000000', quotaCount: '10', bufferQuotaCount: '12' },
    { level: 2, lowerCost: '50000000', upperCost: '-1', quotaCount: '30', bufferQuotaCount: '36' },
];
const quotaBlock = (over = {}) => ({
    advLevel: '2', mostCost: '150000000', deliveryAdCount: '5', isNewAdv: false, maxQuotaCount: '50',
    adLabDeliveryCount: '2', normalDeliveryCount: '3', quotaLevelList: levelTable(), ...over,
});
const inefficient = () => ({ inefficientAdCount: '7', inefficientAdTodayCost: '8000', advTodayCost: '10000000' });
const diagnosisAnswer = ({ feed = {}, search = {}, data } = {}) => ({
    status_code: 0, message: 'success',
    data: data ?? {
        feedQuotaData: { ...quotaBlock(), inefficientAdData: inefficient(), ...feed },
        // The search block of the capture has no inefficientAdData; every figure here differs from the feed block's.
        searchQuotaData: quotaBlock({
            advLevel: '1', mostCost: '70000000', deliveryAdCount: '9', isNewAdv: true, maxQuotaCount: '20',
            adLabDeliveryCount: '4', normalDeliveryCount: '5', quotaLevelList: searchLevels(), ...search,
        }),
    },
});
const checkAnswer = (data = { totalQuota: '50', usedQuota: '5' }) => ({ status_code: 0, message: 'success', data });
const quotaHandler = (diag = diagnosisAnswer(), check = checkAnswer()) => (req) => (path(req) === DIAGNOSIS_PATH ? diag : check);

test('quota: the two reads are sent in the page\'s order with the page\'s query, and the figures are projected as numbers', async () => {
    const fake = fakeTransport(quotaHandler());
    const r = await run(['qianchuan', 'quota'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => [x.method, path(x)]), [['GET', DIAGNOSIS_PATH], ['GET', CHECK_PATH]], 'no HEAD: that is the page SDK\'s token step');
    assert.deepEqual(q(fake.sent[0]), { aavid: '5550001', gfversion: '9.9.9.1' });
    assert.deepEqual(q(fake.sent[1]), { CampaignType: '1', aavid: '5550001', gfversion: '9.9.9.1' });
    assert.equal(fake.sent[0].body, null);
    const res = r.json();
    assert.deepEqual(res.usage, { campaignType: 1, campaignTypeName: 'FEED', totalQuota: 50, usedQuota: 5 });
    assert.deepEqual(res.feed, {
        advLevel: 2, mostCost: 150000000, deliveryAdCount: 5, normalDeliveryCount: 3, adLabDeliveryCount: 2, maxQuotaCount: 50, isNewAdv: false,
        levels: [
            { level: 1, lowerCost: 0, upperCost: 30000000, quotaCount: 20, bufferQuotaCount: 25 },
            { level: 2, lowerCost: 30000000, upperCost: 300000000, quotaCount: 50, bufferQuotaCount: 60 },
            { level: 3, lowerCost: 300000000, upperCost: -1, quotaCount: 100, bufferQuotaCount: 120 },
        ],
        inefficientAdData: { inefficientAdCount: 7, inefficientAdTodayCost: 8000, advTodayCost: 10000000 },
    });
    assert.deepEqual(res.search, {
        advLevel: 1, mostCost: 70000000, deliveryAdCount: 9, normalDeliveryCount: 5, adLabDeliveryCount: 4, maxQuotaCount: 20, isNewAdv: true,
        levels: [
            { level: 1, lowerCost: 0, upperCost: 50000000, quotaCount: 10, bufferQuotaCount: 12 },
            { level: 2, lowerCost: 50000000, upperCost: -1, quotaCount: 30, bufferQuotaCount: 36 },
        ],
        inefficientAdData: null,
    }, 'the search block has no inefficientAdData, and none is made up');
    assert.equal(fake.state.closed, 1);
    assert.equal(res.feed.levels[2].upperCost, -1, 'the platform\'s own -1 is kept, not turned into "unbounded"');
});

test('quota: a present zero is 0 and a false flag stays false; nothing is converted to yuan; a figure past 2^53 stays its digits', async () => {
    const diag = diagnosisAnswer({ feed: { mostCost: '0', deliveryAdCount: '0', normalDeliveryCount: '0', adLabDeliveryCount: '0', maxQuotaCount: '9007199254740993' } });
    const r = await run(['qianchuan', 'quota'], fakeTransport(quotaHandler(diag, checkAnswer({ totalQuota: '0', usedQuota: '0' }))));
    assert.equal(r.code, 0, r.err);
    const { feed, usage } = r.json();
    assert.deepEqual([feed.mostCost, feed.deliveryAdCount, feed.normalDeliveryCount, feed.adLabDeliveryCount], [0, 0, 0, 0]);
    assert.equal(feed.maxQuotaCount, '9007199254740993', 'past 2^53 the digits are kept, not rounded');
    assert.equal(feed.isNewAdv, false);
    assert.deepEqual([usage.totalQuota, usage.usedQuota], [0, 0], 'a real 0 / 0 is an answer');
    assert.doesNotMatch(r.out, /yuan/i);
});

test('quota: whole() reads non-negative numbers and strings of digits, leaves a huge digit string alone, takes -1 only when told to, and turns the rest into null', () => {
    assert.equal(whole('12'), 12);
    assert.equal(whole(12), 12);
    assert.equal(whole('0'), 0);
    assert.equal(whole('9007199254740993'), '9007199254740993', 'past 2^53 the digits are kept, not rounded');
    assert.equal(whole('-1'), null, 'a negative number is not a figure');
    assert.equal(whole(-1), null);
    assert.equal(whole('-1', { minusOne: true }), -1, 'the platform\'s own -1 when the caller expects it');
    assert.equal(whole(-1, { minusOne: true }), -1);
    assert.equal(whole('-2', { minusOne: true }), null, 'and no other negative number');
    assert.equal(whole(-2, { minusOne: true }), null);
    assert.equal(whole(2 ** 60), null, 'a JSON number that is not a safe integer has already lost digits');
    for (const bad of [undefined, null, '', 'n/a', '1.5', 1.5, NaN, {}, [], true, '12abc', ' 12', '+3']) assert.equal(whole(bad), null, String(bad));
});

test('quota: a diagnosis that is not the seen shape is SCHEMA_MISMATCH after ONE request (the second read is not sent)', async () => {
    const answers = {
        'data missing': { status_code: 0, message: 'success' },
        'data is a list': { status_code: 0, message: 'success', data: [] },
        'feed block missing': diagnosisAnswer({ data: { searchQuotaData: quotaBlock() } }),
        'search block missing': diagnosisAnswer({ data: { feedQuotaData: { ...quotaBlock(), inefficientAdData: inefficient() } } }),
        'search block is a list': diagnosisAnswer({ data: { feedQuotaData: { ...quotaBlock(), inefficientAdData: inefficient() }, searchQuotaData: [] } }),
        'level list missing': diagnosisAnswer({ feed: { quotaLevelList: undefined } }),
        'level list null': diagnosisAnswer({ feed: { quotaLevelList: null } }),
        'level list is an object': diagnosisAnswer({ feed: { quotaLevelList: {} } }),
        'level row without level': diagnosisAnswer({ feed: { quotaLevelList: [{ lowerCost: '0', upperCost: '1', quotaCount: '1', bufferQuotaCount: '1' }] } }),
        'level row that is not an object': diagnosisAnswer({ feed: { quotaLevelList: [3] } }),
        'inefficientAdData is a list': diagnosisAnswer({ feed: { inefficientAdData: [] } }),
        'search inefficientAdData is a list': diagnosisAnswer({ search: { inefficientAdData: [] } }),
        'search level list missing': diagnosisAnswer({ search: { quotaLevelList: undefined } }),
    };
    for (const [name, answer] of Object.entries(answers)) {
        const fake = fakeTransport(quotaHandler(answer));
        const r = await run(['qianchuan', 'quota'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
        assert.equal(fake.sent.length, 1, `${name}: the check read was not sent`);
        assert.equal(fake.state.closed, 1, name);
    }
});

/** What each way of breaking a figure says: [label, the broken value, how the message shows it]. */
const BROKEN_FIGURE = [['missing', undefined, 'missing'], ['null', null, 'null'], ['text', 'abc', '"abc"'], ['an object', {}, 'an object'], ['a list', [], 'a list'], ['a boolean', true, 'a boolean (true)'],
    ['a fraction', 1.5, 'a number (1.5)'], ['negative', '-3', '"-3"']];

test('quota: every figure of both blocks that the capture always showed is required, in the block it belongs to — never a null', async () => {
    const figures = ['advLevel', 'mostCost', 'deliveryAdCount', 'normalDeliveryCount', 'adLabDeliveryCount', 'maxQuotaCount'];
    for (const which of ['feed', 'search']) {
        const block = `${DIAG} ${which}QuotaData`;
        for (const field of figures) {
            for (const [how, value, shown] of BROKEN_FIGURE) {
                const fake = await expectMismatch(['qianchuan', 'quota'], quotaHandler(diagnosisAnswer({ [which]: { [field]: value } })),
                    `${block}: "${field}" is ${shown}, not a whole number`, `${which}.${field} ${how}`);
                assert.equal(fake.sent.length, 1, `${which}.${field} ${how}: the check read is not sent`);
            }
        }
        for (const [how, value, shown] of [['missing', undefined, 'missing'], ['null', null, 'null'], ['text', 'false', '"false"'], ['a number', 0, 'a number (0)']]) {
            await expectMismatch(['qianchuan', 'quota'], quotaHandler(diagnosisAnswer({ [which]: { isNewAdv: value } })),
                `${block}: "isNewAdv" is ${shown}, not true/false`, `${which}.isNewAdv ${how}`);
        }
    }
});

test('quota: a message shows what it got, and a long text is cut after 40 characters', async () => {
    for (const [value, shown] of SAID.filter(([v]) => v !== 5)) { // 5 is a fine figure
        await expectMismatch(['qianchuan', 'quota'], quotaHandler(diagnosisAnswer({ feed: { advLevel: value } })), `${DIAG} feedQuotaData: "advLevel" is ${shown}, not a whole number`, `advLevel ${shown}`);
    }
});

test('quota: every figure of every level row is required and named by block and row; upperCost alone may be the platform\'s -1', async () => {
    const own = { level: 'a whole number', lowerCost: 'a whole number', upperCost: 'a whole number (or the platform\'s -1)', quotaCount: 'a whole number', bufferQuotaCount: 'a whole number' };
    for (const which of ['feed', 'search']) {
        for (const [field, expected] of Object.entries(own)) {
            for (const [how, value, shown] of BROKEN_FIGURE) {
                if (field === 'level' && how === 'missing') continue; // no level is the id check: "row 1 of quotaLevelList has no level"
                if (field === 'level' && how === 'null') continue;
                const levels = which === 'feed' ? levelTable() : searchLevels();
                if (value === undefined) delete levels[1][field]; else levels[1][field] = value;
                await expectMismatch(['qianchuan', 'quota'], quotaHandler(diagnosisAnswer({ [which]: { quotaLevelList: levels } })),
                    `${DIAG} ${which}QuotaData quotaLevelList[1]: "${field}" is ${shown}, not ${expected}`, `${which} level 1 ${field} ${how}`);
            }
        }
    }
    // -1 is the platform's own upperCost; -2 and -1 anywhere else are not.
    const minus = (over) => { const levels = levelTable(); Object.assign(levels[1], over); return diagnosisAnswer({ feed: { quotaLevelList: levels } }); };
    for (const good of ['-1', -1]) {
        const r = await run(['qianchuan', 'quota'], fakeTransport(quotaHandler(minus({ upperCost: good }))));
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().feed.levels[1].upperCost, -1);
    }
    await expectMismatch(['qianchuan', 'quota'], quotaHandler(minus({ upperCost: '-2' })), '"upperCost" is "-2", not a whole number (or the platform\'s -1)', 'upperCost -2');
    for (const field of ['lowerCost', 'quotaCount', 'bufferQuotaCount', 'level']) {
        await expectMismatch(['qianchuan', 'quota'], quotaHandler(minus({ [field]: '-1' })), `"${field}" is "-1", not a whole number`, `${field} -1`);
    }
});

test('quota: the feed block must carry inefficientAdData, the search block may lack it, and wherever it is it must be complete', async () => {
    const at = (which) => `${DIAG} ${which}QuotaData`;
    for (const [how, value, shown] of [['missing', undefined, 'missing'], ['null', null, 'null'], ['a list', [], 'a list'], ['a string', 'x', 'a string']]) {
        await expectMismatch(['qianchuan', 'quota'], quotaHandler(diagnosisAnswer({ feed: { inefficientAdData: value } })),
            `${at('feed')}: "inefficientAdData" is ${shown}, not an object`, `feed inefficientAdData ${how}`);
    }
    // The search block: absent or null is null; an object is read like the feed's.
    for (const value of [undefined, null]) {
        const r = await run(['qianchuan', 'quota'], fakeTransport(quotaHandler(diagnosisAnswer({ search: { inefficientAdData: value } }))));
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().search.inefficientAdData, null);
    }
    const present = await run(['qianchuan', 'quota'], fakeTransport(quotaHandler(diagnosisAnswer({ search: { inefficientAdData: { inefficientAdCount: '1', inefficientAdTodayCost: '2', advTodayCost: '3' } } }))));
    assert.equal(present.code, 0, present.err);
    assert.deepEqual(present.json().search.inefficientAdData, { inefficientAdCount: 1, inefficientAdTodayCost: 2, advTodayCost: 3 });
    for (const which of ['feed', 'search']) {
        for (const field of ['inefficientAdCount', 'inefficientAdTodayCost', 'advTodayCost']) {
            for (const [how, value, shown] of BROKEN_FIGURE) {
                const data = { ...inefficient(), [field]: value };
                if (value === undefined) delete data[field];
                await expectMismatch(['qianchuan', 'quota'], quotaHandler(diagnosisAnswer({ [which]: { inefficientAdData: data } })),
                    `${at(which)} inefficientAdData: "${field}" is ${shown}, not a whole number`, `${which} ${field} ${how}`);
            }
        }
    }
});

test('quota: a quota check without its two numbers is SCHEMA_MISMATCH; it is never "no quota"; a negative or non-numeric one is refused', async () => {
    const answers = {
        'data missing': [{ status_code: 0, message: 'success' }, '"data" is missing, not an object'],
        'data is null': [{ status_code: 0, message: 'success', data: null }, '"data" is null, not an object'],
        'totalQuota missing': [checkAnswer({ usedQuota: '5' }), `${CHECK}: "totalQuota" is missing, not a whole number`],
        'usedQuota missing': [checkAnswer({ totalQuota: '50' }), `${CHECK}: "usedQuota" is missing, not a whole number`],
        'usedQuota malformed': [checkAnswer({ totalQuota: '50', usedQuota: 'n/a' }), `${CHECK}: "usedQuota" is "n/a", not a whole number`],
        'totalQuota is an object': [checkAnswer({ totalQuota: {}, usedQuota: '5' }), `${CHECK}: "totalQuota" is an object, not a whole number`],
        'usedQuota negative': [checkAnswer({ totalQuota: '50', usedQuota: '-1' }), `${CHECK}: "usedQuota" is "-1", not a whole number`],
        'totalQuota negative': [checkAnswer({ totalQuota: -1, usedQuota: '5' }), `${CHECK}: "totalQuota" is a number (-1), not a whole number`],
        'empty data': [checkAnswer({}), `${CHECK}: "totalQuota" is missing, not a whole number`],
    };
    for (const [name, [answer, says]] of Object.entries(answers)) {
        const fake = await expectMismatch(['qianchuan', 'quota'], quotaHandler(diagnosisAnswer(), answer), says, name);
        assert.equal(fake.sent.length, 2, name);
    }
    const zero = await run(['qianchuan', 'quota'], fakeTransport(quotaHandler(diagnosisAnswer(), checkAnswer({ totalQuota: '0', usedQuota: '0' }))));
    assert.equal(zero.code, 0, zero.err);
    assert.deepEqual(zero.json().usage, { campaignType: 1, campaignTypeName: 'FEED', totalQuota: 0, usedQuota: 0 }, 'a real 0 / 0 is an answer');
});

test('quota: a used count above the total has not been seen and is passed on as sent, not judged', async () => {
    const r = await run(['qianchuan', 'quota'], fakeTransport(quotaHandler(diagnosisAnswer(), checkAnswer({ totalQuota: '50', usedQuota: '999' }))));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().usage, { campaignType: 1, campaignTypeName: 'FEED', totalQuota: 50, usedQuota: 999 });
});

test('quota: a platform business error on either read passes through with its code and words; a login answer is 77', async () => {
    const first = fakeTransport(() => ({ status_code: 3001, message: '会话缓存信息已失效', data: {} }));
    const a = await run(['qianchuan', 'quota'], first);
    assert.equal(a.code, 1);
    assert.match(a.err, /\[PLATFORM_ERROR\].*配额诊断.*status_code 3001 — 会话缓存信息已失效/);
    assert.equal(first.sent.length, 1);
    const second = fakeTransport((req) => (path(req) === DIAGNOSIS_PATH ? diagnosisAnswer() : { status_code: 5, message: '无权限', data: {} }));
    const b = await run(['qianchuan', 'quota'], second);
    assert.equal(b.code, 1);
    assert.match(b.err, /\[PLATFORM_ERROR\].*配额使用.*status_code 5 — 无权限/);
    assert.equal(second.sent.length, 2);
    const login = await run(['qianchuan', 'quota'], fakeTransport(() => ({ status_code: 40001, message: '登录失效，请重新登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('quota: --raw returns both platform answers untouched (after checking them); the options the page never used are refused before any request', async () => {
    const diag = diagnosisAnswer();
    diag.data.somethingNew = { nested: [1] };
    const fake = fakeTransport(quotaHandler(diag, checkAnswer({ totalQuota: '50', usedQuota: '5', extra: 'x' })));
    const r = await run(['qianchuan', 'quota', '--raw', '--aavid', '888'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().answers.diagnosis, diag);
    assert.deepEqual(r.json().answers.check, checkAnswer({ totalQuota: '50', usedQuota: '5', extra: 'x' }));
    assert.equal(q(fake.sent[0]).aavid, '888');
    assert.equal(q(fake.sent[1]).aavid, '888');
    // --raw does not skip the check.
    await expectMismatch(['qianchuan', 'quota', '--raw'], quotaHandler(diagnosisAnswer({ feed: { advLevel: undefined } })), `${DIAG} feedQuotaData: "advLevel" is missing, not a whole number`, '--raw drift');
    for (const flags of [['--campaign-type', '2'], ['--page-size', '5'], ['--limit', '1'], ['--aavid', 'abc'], ['--bogus']]) {
        const none = fakeTransport(() => { throw new Error('must not send'); });
        const bad = await run(['qianchuan', 'quota', ...flags], none);
        assert.equal(bad.code, 2, flags.join(' '));
        assert.equal(none.sent.length, 0, flags.join(' '));
        assert.equal(none.state.made, 0, `${flags.join(' ')}: not even the transport was made`);
    }
    const noTab = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
    const missing = await run(['qianchuan', 'quota'], noTab);
    assert.equal(missing.code, 2);
    assert.match(missing.err, /no advertiser account/);
    assert.equal(noTab.sent.length, 0);
});

test('quota over HTTP: the same two GETs through fetch, no HEAD; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const fetch = fakeFetch(({ url }) => (url.pathname === DIAGNOSIS_PATH ? diagnosisAnswer() : checkAnswer()));
    const ok = await httpRun(['qianchuan', 'quota', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => [c.method, new URL(c.url).pathname]), [['GET', DIAGNOSIS_PATH], ['GET', CHECK_PATH]]);
    assert.deepEqual(Object.fromEntries(new URL(fetch.calls[0].url).searchParams), { aavid: '5550001', gfversion: '9.9.9.1' });
    assert.deepEqual(Object.fromEntries(new URL(fetch.calls[1].url).searchParams), { CampaignType: '1', aavid: '5550001', gfversion: '9.9.9.1' });
    assert.equal(ok.json().transport.kind, 'http');
    assert.equal(ok.json().transport.platformRequests, 2);
    assert.equal(ok.json().usage.totalQuota, 50);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await httpRun(['qianchuan', 'quota', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*配额诊断.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(bad.out, '');
    assert.equal(empty.calls.length, 1, 'no retry, and the second read is not tried');

    const noAccount = sessionAt(['qianchuan']);
    const none = fakeFetch(() => { throw new Error('must not send'); });
    const r = await httpRun(['qianchuan', 'quota', '--transport', 'http', '--session-file', noAccount], { fetch: none, extra: { commands: COMMANDS } });
    assert.equal(r.code, 2);
    assert.equal(none.calls.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// qianchuan guide-products

const GUIDE_PATH = '/ad/api/creation/agw/GetAutoAwemeGuideRecommendProducts';
const GUIDE = '推荐商品 GetAutoAwemeGuideRecommendProducts';

/** A recommended product as the 2026-09-28 capture showed it (PascalCase keys), all values made up; the values of one kind differ from each other. */
const guideRow = (id, over = {}) => ({
    AutoAwemeCount: '3', Budget: '30000000', InAllianceWhiteList: false, InStarWhiteList: true, ProductID: id,
    ProductImage: { Uri: 'test/img', UrlList: ['https://example.invalid/p.png'] }, ProductName: '测试商品A',
    SuggestedRoiGoal: {
        AgentContext: { FinalSuggestGoal: 2.5, OverallCost30d: 100.5, AllianceUserType: 2 },
        AllianceUserType: 2, BaseEcpRoi2Goal: 2.4, CategoryNameForCompetition: '测试类目', CompetitionValue: 1.5, DynamicSuggestRoiFinalType: 4,
        EcpRoi2Goal: 2.5, FallBackLevel: '10', IsProductRoi2New: false, IsShowCalculator: false, IsShowOverallROIHistoryData: false, IsShowTip: false,
        ItemInfos: [], OrderPayRate: '50', OverallMarketingUserType: 3, OverallROIHistoryData: { HistorySetROI: 3, IsPassRateCap: false, OverallROI: 2.1, PassRate: 0.5 },
        Roi2High: 10000, Roi2LowerBound: 1.2, Roi2UpperBound: 15, RoiEstimation: { EcpRoi2Goal: '2.50' }, SuggestedRoiGoalCoefficient: 5, Tags: [1, 3], WhiteListMap: {},
    },
    ...over,
});
const guideAnswer = (rows) => ({ data: { Products: rows }, message: 'ok', status_code: 0 });

test('guide-products: one GET with the account only (no paging keys), rows projected, the platform\'s suggestion shown and never applied', async () => {
    const fake = fakeTransport(() => guideAnswer([guideRow('1000000000000000001'), guideRow('1000000000000000002', { InStarWhiteList: false, Budget: '0' })]));
    const r = await run(['qianchuan', 'guide-products'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(fake.sent[0].body, null);
    assert.equal(path(fake.sent[0]), GUIDE_PATH);
    assert.deepEqual(q(fake.sent[0]), { aavid: '5550001', gfversion: '9.9.9.1' });
    const res = r.json();
    assert.equal(res.total, null, 'the platform reports no total');
    assert.equal(res.complete, null, 'and does not say whether its list is capped');
    assert.equal(res.returned, 2);
    assert.equal(res.pages, 1);
    assert.equal('duplicateIds' in res, false);
    assert.deepEqual(res.rows[0], {
        productId: '1000000000000000001', name: '测试商品A', budget: 30000000, autoAwemeCount: 3, inAllianceWhiteList: false, inStarWhiteList: true,
        suggestedRoiGoal: {
            ecpRoi2Goal: 2.5, baseEcpRoi2Goal: 2.4, roi2LowerBound: 1.2, roi2UpperBound: 15, roi2High: 10000, coefficient: 5,
            dynamicSuggestRoiFinalType: 4, allianceUserType: 2, overallMarketingUserType: 3, tags: [1, 3], fallBackLevel: '10', categoryName: '测试类目',
        },
    });
    assert.equal(res.rows[1].budget, 0, 'a real zero stays 0');
    assert.equal(res.rows[1].inStarWhiteList, false);
    assert.doesNotMatch(r.out, /AgentContext|OverallCost30d|example\.invalid/, 'the platform\'s 30-day inputs and the image links are left to --raw');
    assert.equal(fake.state.closed, 1);
});

test('guide-products: a count past 2^53 stays its digits; an empty name or level reads as null; categoryName may be absent (7 of the 10 captured rows had it)', async () => {
    const big = guideRow('1000000000000000003', { Budget: '9007199254740993', AutoAwemeCount: '18014398509481984' });
    const bare = guideRow('1000000000000000004', { ProductName: '' });
    delete bare.SuggestedRoiGoal.CategoryNameForCompetition;
    delete bare.SuggestedRoiGoal.CompetitionValue;
    bare.SuggestedRoiGoal.FallBackLevel = '';
    const nulled = guideRow('1000000000000000005');
    nulled.SuggestedRoiGoal.CategoryNameForCompetition = null;
    const r = await run(['qianchuan', 'guide-products'], fakeTransport(() => guideAnswer([big, bare, nulled])));
    assert.equal(r.code, 0, r.err);
    const [a, b, c] = r.json().rows;
    assert.equal(a.budget, '9007199254740993', 'past 2^53 the digits are kept, not rounded');
    assert.equal(a.autoAwemeCount, '18014398509481984');
    assert.equal(b.name, null);
    assert.equal(b.suggestedRoiGoal.categoryName, null);
    assert.equal(b.suggestedRoiGoal.fallBackLevel, null);
    assert.equal(c.suggestedRoiGoal.categoryName, null);
    assert.equal(b.budget, 30000000);
});

/** A drifted product: [label, how to break the row, what the message says]. */
const GROW = `${GUIDE} row 0`;
const GSRG = `${GUIDE} row 0 SuggestedRoiGoal`;
const GUIDE_DRIFT = [
    ['ProductName dropped', (r) => setPath(r, 'ProductName', undefined), `${GROW}: "ProductName" is missing, not text`],
    ['ProductName a number', (r) => setPath(r, 'ProductName', 5), `${GROW}: "ProductName" is a number (5), not text`],
    ['Budget dropped', (r) => setPath(r, 'Budget', undefined), `${GROW}: "Budget" is missing, not a whole number`],
    ['Budget text', (r) => setPath(r, 'Budget', 'abc'), `${GROW}: "Budget" is "abc", not a whole number`],
    ['Budget negative', (r) => setPath(r, 'Budget', '-5'), `${GROW}: "Budget" is "-5", not a whole number`],
    ['Budget a fraction', (r) => setPath(r, 'Budget', 12.5), `${GROW}: "Budget" is a number (12.5), not a whole number`],
    ['Budget null', (r) => setPath(r, 'Budget', null), `${GROW}: "Budget" is null, not a whole number`],
    ['AutoAwemeCount an object', (r) => setPath(r, 'AutoAwemeCount', {}), `${GROW}: "AutoAwemeCount" is an object, not a whole number`],
    ['InAllianceWhiteList text', (r) => setPath(r, 'InAllianceWhiteList', 'false'), `${GROW}: "InAllianceWhiteList" is "false", not true/false`],
    ['InStarWhiteList dropped', (r) => setPath(r, 'InStarWhiteList', undefined), `${GROW}: "InStarWhiteList" is missing, not true/false`],
    ['SuggestedRoiGoal dropped', (r) => setPath(r, 'SuggestedRoiGoal', undefined), `${GROW}: "SuggestedRoiGoal" is missing, not an object`],
    ['SuggestedRoiGoal null', (r) => setPath(r, 'SuggestedRoiGoal', null), `${GROW}: "SuggestedRoiGoal" is null, not an object`],
    ['SuggestedRoiGoal a list', (r) => setPath(r, 'SuggestedRoiGoal', []), `${GROW}: "SuggestedRoiGoal" is a list, not an object`],
    ['EcpRoi2Goal sent as text', (r) => setPath(r, 'SuggestedRoiGoal.EcpRoi2Goal', '2.5'), `${GSRG}: "EcpRoi2Goal" is "2.5", not a number`],
    ['BaseEcpRoi2Goal dropped', (r) => setPath(r, 'SuggestedRoiGoal.BaseEcpRoi2Goal', undefined), `${GSRG}: "BaseEcpRoi2Goal" is missing, not a number`],
    ['Roi2LowerBound null', (r) => setPath(r, 'SuggestedRoiGoal.Roi2LowerBound', null), `${GSRG}: "Roi2LowerBound" is null, not a number`],
    ['Roi2UpperBound text', (r) => setPath(r, 'SuggestedRoiGoal.Roi2UpperBound', '15'), `${GSRG}: "Roi2UpperBound" is "15", not a number`],
    ['Roi2High dropped', (r) => setPath(r, 'SuggestedRoiGoal.Roi2High', undefined), `${GSRG}: "Roi2High" is missing, not a number`],
    ['SuggestedRoiGoalCoefficient dropped', (r) => setPath(r, 'SuggestedRoiGoal.SuggestedRoiGoalCoefficient', undefined), `${GSRG}: "SuggestedRoiGoalCoefficient" is missing, not a number`],
    ['DynamicSuggestRoiFinalType a fraction', (r) => setPath(r, 'SuggestedRoiGoal.DynamicSuggestRoiFinalType', 1.5), `${GSRG}: "DynamicSuggestRoiFinalType" is a number (1.5), not an integer`],
    ['AllianceUserType text', (r) => setPath(r, 'SuggestedRoiGoal.AllianceUserType', '2'), `${GSRG}: "AllianceUserType" is "2", not an integer`],
    ['OverallMarketingUserType dropped', (r) => setPath(r, 'SuggestedRoiGoal.OverallMarketingUserType', undefined), `${GSRG}: "OverallMarketingUserType" is missing, not an integer`],
    ['Tags dropped', (r) => setPath(r, 'SuggestedRoiGoal.Tags', undefined), `${GSRG}: "Tags" is missing, not a list`],
    ['Tags text', (r) => setPath(r, 'SuggestedRoiGoal.Tags', 'x'), `${GSRG}: "Tags" is "x", not a list`],
    ['Tags holds a fraction', (r) => setPath(r, 'SuggestedRoiGoal.Tags', [1, 1.5]), `${GSRG}: "Tags[1]" is a number (1.5), not an integer`],
    ['Tags holds text', (r) => setPath(r, 'SuggestedRoiGoal.Tags', ['1']), `${GSRG}: "Tags[0]" is "1", not an integer`],
    ['FallBackLevel dropped', (r) => setPath(r, 'SuggestedRoiGoal.FallBackLevel', undefined), `${GSRG}: "FallBackLevel" is missing, not text`],
    ['FallBackLevel a number', (r) => setPath(r, 'SuggestedRoiGoal.FallBackLevel', 10), `${GSRG}: "FallBackLevel" is a number (10), not text`],
    ['CategoryNameForCompetition a number (optional, but typed when there)', (r) => setPath(r, 'SuggestedRoiGoal.CategoryNameForCompetition', 5), `${GSRG}: "CategoryNameForCompetition" is a number (5), not text`],
    ['ProductID an object', (r) => setPath(r, 'ProductID', {}), `${GROW}: "ProductID" is an object, not a string of digits`],
    ['ProductID a JSON number', (r) => setPath(r, 'ProductID', 123), `${GROW}: "ProductID" is a number (123), not a string of digits`],
    ['ProductID not digits', (r) => setPath(r, 'ProductID', 'abc'), `${GROW}: "ProductID" is "abc", not a string of digits`],
];

test('guide-products: a field the capture always showed, missing or of another type, is SCHEMA_MISMATCH naming the row and the field — never a row of nulls', async () => {
    for (const [label, mutate, says] of GUIDE_DRIFT) {
        const row = guideRow('1000000000000000006');
        mutate(row);
        const fake = await expectMismatch(['qianchuan', 'guide-products'], guideAnswer([row]), says, label);
        assert.equal(fake.sent.length, 1, label);
    }
    // The second row is the one named, and --raw checks the same.
    const bad = guideRow('1000000000000000008');
    setPath(bad, 'Budget', 'lots');
    await expectMismatch(['qianchuan', 'guide-products'], guideAnswer([guideRow('1000000000000000007'), bad]), `${GUIDE} row 1: "Budget" is "lots", not a whole number`, 'row 1');
    await expectMismatch(['qianchuan', 'guide-products', '--raw'], guideAnswer([bad]), `${GROW}: "Budget" is "lots", not a whole number`, '--raw');
    // A row that is only an id is not a product with everything else unknown.
    await expectMismatch(['qianchuan', 'guide-products'], guideAnswer([{ ProductID: '1000000000000000009' }]), `${GROW}: "SuggestedRoiGoal" is missing, not an object`, 'id only');
});

test('guide-products: a message shows what it got, and a long text is cut after 40 characters', async () => {
    for (const [value, shown] of SAID.filter(([v]) => v !== 5)) { // 5 is a fine count
        const row = guideRow('1000000000000000012');
        setPath(row, 'Budget', value);
        await expectMismatch(['qianchuan', 'guide-products'], guideAnswer([row]), `${GROW}: "Budget" is ${shown}, not a whole number`, `Budget ${shown}`);
    }
    for (const [value, shown] of SAID.filter(([v]) => typeof v !== 'string')) {
        const row = guideRow('1000000000000000013');
        setPath(row, 'ProductName', value);
        await expectMismatch(['qianchuan', 'guide-products'], guideAnswer([row]), `${GROW}: "ProductName" is ${shown}, not text`, `ProductName ${shown}`);
    }
});

test('guide-products: a ProductID that appears twice in the answer is reported and the read is not complete', async () => {
    const same = '1000000000000000010';
    const r = await run(['qianchuan', 'guide-products'], fakeTransport(() => guideAnswer([guideRow(same), guideRow('1000000000000000011'), guideRow(same)])));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.duplicateIds, [same]);
    assert.equal(res.complete, false);
    assert.equal(res.returned, 3);
    const raw = await run(['qianchuan', 'guide-products', '--raw'], fakeTransport(() => guideAnswer([guideRow(same), guideRow(same)])));
    assert.deepEqual(raw.json().duplicateIds, [same], 'with --raw too');
    const distinct = await run(['qianchuan', 'guide-products'], fakeTransport(() => guideAnswer([guideRow(same), guideRow('1000000000000000011')])));
    assert.equal('duplicateIds' in distinct.json(), false);
    assert.equal(distinct.json().complete, null);
});

test('guide-products: a legit empty answer is an empty result', async () => {
    const r = await run(['qianchuan', 'guide-products'], fakeTransport(() => guideAnswer([])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, []);
    assert.equal(r.json().returned, 0);
});

test('guide-products: an answer that is not the seen shape is SCHEMA_MISMATCH (exit 1), never an empty list', async () => {
    const answers = {
        'data missing': { message: 'ok', status_code: 0 },
        'data is a list': { data: [], message: 'ok', status_code: 0 },
        'Products missing': { data: {}, message: 'ok', status_code: 0 },
        'Products null': { data: { Products: null }, message: 'ok', status_code: 0 },
        'Products is an object': { data: { Products: {} }, message: 'ok', status_code: 0 },
        'lower-case products': { data: { products: [guideRow('1000000000000000005')] }, message: 'ok', status_code: 0 },
        'row without ProductID': guideAnswer([{ ProductName: 'x' }]),
        'row with an empty ProductID': guideAnswer([guideRow('')]),
        'row that is not an object': guideAnswer(['1000000000000000005']),
    };
    for (const [name, answer] of Object.entries(answers)) {
        const fake = fakeTransport(() => answer);
        const r = await run(['qianchuan', 'guide-products'], fake);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(fake.sent.length, 1, name);
        assert.equal(fake.state.closed, 1, name);
    }
});

test('guide-products: a business error passes through with its code and words; a login answer is 77', async () => {
    const a = await run(['qianchuan', 'guide-products'], fakeTransport(() => ({ status_code: 3001, message: '会话缓存信息已失效', data: {} })));
    assert.equal(a.code, 1);
    assert.match(a.err, /\[PLATFORM_ERROR\].*status_code 3001 — 会话缓存信息已失效/);
    const login = await run(['qianchuan', 'guide-products'], fakeTransport(() => ({ status_code: 40001, message: '请先登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('guide-products: --limit keeps the first rows and marks the result incomplete; --raw returns the rows untouched', async () => {
    const rows = [guideRow('1000000000000000006'), guideRow('1000000000000000007'), guideRow('1000000000000000008')];
    const limited = await run(['qianchuan', 'guide-products', '--limit', '2'], fakeTransport(() => guideAnswer(rows)));
    assert.equal(limited.code, 0, limited.err);
    assert.deepEqual(limited.json().rows.map((x) => x.productId), ['1000000000000000006', '1000000000000000007']);
    assert.equal(limited.json().returned, 2);
    assert.equal(limited.json().complete, false, 'a --limit that cut rows is not a complete read');
    const roomy = await run(['qianchuan', 'guide-products', '--limit', '5'], fakeTransport(() => guideAnswer(rows)));
    assert.equal(roomy.json().returned, 3);
    assert.equal(roomy.json().complete, null, 'still unknown: the platform did not say');
    const raw = await run(['qianchuan', 'guide-products', '--raw'], fakeTransport(() => guideAnswer(rows)));
    assert.deepEqual(raw.json().rows, rows);
    const rawLimited = await run(['qianchuan', 'guide-products', '--raw', '--limit', '1'], fakeTransport(() => guideAnswer(rows)));
    assert.deepEqual(rawLimited.json().rows, [rows[0]]);
    assert.equal(rawLimited.json().complete, false);
});

test('guide-products: usage errors are raised before any request; the paging options the endpoint does not take are refused', async () => {
    const cases = [
        [['--limit', '0'], /--limit must be a positive integer/],
        [['--limit', 'abc'], /--limit must be a positive integer/],
        [['--page-size', '5'], /unknown option --page-size/],
        [['--max-pages', '2'], /unknown option --max-pages/],
        [['--aavid', 'abc'], /--aavid must be digits/],
        [['--bogus'], /unknown option --bogus/],
    ];
    for (const [flags, message] of cases) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['qianchuan', 'guide-products', ...flags], fake);
        assert.equal(r.code, 2, flags.join(' '));
        assert.match(r.err, message, flags.join(' '));
        assert.equal(fake.sent.length, 0, flags.join(' '));
        assert.equal(fake.state.made, 0, `${flags.join(' ')}: not even the transport was made`);
    }
    const noTab = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
    const r = await run(['qianchuan', 'guide-products'], noTab);
    assert.equal(r.code, 2);
    assert.equal(noTab.sent.length, 0);
});

test('guide-products over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const fetch = fakeFetch(() => guideAnswer([guideRow('1000000000000000009')]));
    const ok = await httpRun(['qianchuan', 'guide-products', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const u = new URL(fetch.calls[0].url);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(u.origin + u.pathname, `https://qianchuan.jinritemai.com${GUIDE_PATH}`);
    assert.deepEqual(Object.fromEntries(u.searchParams), { aavid: '5550001', gfversion: '9.9.9.1' });
    assert.equal(ok.json().transport.kind, 'http');
    assert.equal(ok.json().rows[0].productId, '1000000000000000009');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const bad = await httpRun(['qianchuan', 'guide-products', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(bad.out, '');
    assert.equal(empty.calls.length, 1, 'no retry');
});

// ---------------------------------------------------------------------------------------------------------------
// All three: the help text

test('help: each command explains itself, states what was not verified, says how a changed answer is reported, and names the transport options; --help sends nothing', async () => {
    for (const name of ['aweme-accounts', 'quota', 'guide-products']) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(['qianchuan', name, '--help'], fake);
        assert.equal(r.code, 0, name);
        assert.match(r.out, new RegExp(`^dy qianchuan ${name} — .*\\(read only\\)`), name);
        assert.match(r.out, /--transport <t>/, name);
        assert.match(r.out, /--aavid <id>/, name);
        assert.match(r.out, /unverified|not verified/i, `${name}: says what is not verified`);
        assert.match(r.out, /SCHEMA_MISMATCH naming/, `${name}: says a changed answer is reported, not read as null`);
        assert.match(r.out, /also with --raw/, `${name}: says --raw does not skip the check`);
        assert.equal(fake.sent.length, 0, name);
    }
    const quotaHelp = (await run(['qianchuan', 'quota', '--help'], fakeTransport(() => ({})))).out;
    assert.match(quotaHelp, /usedQuota and both blocks' deliveryAdCount were all 0, which does not show which/, 'quota: the weak half of the usage pairing is named');
});
