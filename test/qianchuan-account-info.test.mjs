import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as accountInfo from '../src/commands/qianchuan/account-info.mjs';
import { accountInfo as project } from '../src/commands/qianchuan/account-info.mjs';
import {
    CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith,
} from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan account-info` (QC-01): the projection of the page's start-up read. The answer shape is CAPTURED (162 requests; structure only): the answers below have that
// structure with made-up values, and every field of a fixture has ITS OWN value so a projection that reads the wrong field cannot pass.

const COMMANDS = { qianchuan: { 'account-info': accountInfo } };
const PATH = '/ad/api/v1/account/user/info';
const ADV = CONTEXT.aavid; // the account the request carries: the platform echoes it
const SHOP = '9100000000000041';
const USER = '9200000000000042';
const SHOP_NAME = '测试店铺名字';
const ADV_NAME = '测试账户名字';

const perms = (over = {}) => ({ perm_view: true, perm_create: false, perm_edit: true, perm_finance: false, perm_bp: true, ...over });
const answer = (over = {}) => ({
    status_code: 0, message: 'success',
    data: {
        abInfo: { rspType: 1, versionName: 'exp-x', parameters: '{"k":{"version":1}}', envFlag: 2, nsParameters: {}, objectParameters: {} },
        shopInfo: { shopName: SHOP_NAME, shopStatus: 3, shopType: 5, shopId: SHOP, shopImg: 'https://img.example.invalid/s.png', shopToutiaoId: '8800000000000001', shopBindAwemeUids: ['11', '12', '13'], shopSubjectCode: '770001' },
        userInfo: {
            userId: USER, agId: 77, loginType: 6, loginFrom: 'web', dataRole: 512, pageRole: 515, roleNormal: 4, roleOrigin: ['8'], originRole: ['9', '3'], brandUserType: 2, showModal: false, isAwemeOwner: true,
        },
        oauthUserInfo: {},
        accountInfo: {
            advId: ADV, advName: ADV_NAME, advertiserRole: 102, qcVersion: 'v9.9', isInternalAdv: false, ecpAccountType: 7, verifyStatus: 8, qualificationsStatus: 9, isCrossBorder: true, isInstantRetail: false, isDouyinRetail: true,
        },
        permissionInfo: perms(),
        newVersion: true,
        ...over,
    },
});
const run = (argv, fake) => runWith(['qianchuan', 'account-info', ...argv], fake, COMMANDS);

test('the request is the page\'s start-up read: GET user/info with the account and the page\'s gfversion, nothing else', async () => {
    const fake = fakeTransport(() => answer());
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].method, 'GET');
    assert.equal(pathOf(fake.sent[0]), PATH);
    assert.deepEqual([...new URL(fake.sent[0].url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
    assert.equal(fake.sent[0].body, null);
    assertClosed(fake);
});

test('the projection reads every field from its own place; the account, the shop and the user are masked, and no name, image or A/B parameter is printed', async () => {
    const r = await run([], fakeTransport(() => answer()));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.account, {
        id: '***001', advertiserRole: { code: 102, name: 'xuKe', label: null }, isInternalAdv: false, ecpAccountType: 7, verifyStatus: 8, qualificationsStatus: 9,
        isCrossBorder: true, isInstantRetail: false, isDouyinRetail: true, qcVersion: 'v9.9',
    });
    assert.deepEqual(res.shop, { id: '***041', status: 3, type: 5, boundAwemeCount: 3 });
    assert.deepEqual(res.user, {
        id: '***042', pageRole: { code: 515, name: 'Basic', label: '优化师' }, dataRole: { code: 512, name: 'Operator', label: '可操作' }, observerOnly: false, roleNormal: 4, roleOrigin: ['8'],
        originRole: ['9', '3'], loginType: 6, brandUserType: 2, isAwemeOwner: true,
    });
    assert.equal(res.newVersion, true);
    assert.equal(res.askedAccountReturned, true);
    assert.doesNotMatch(r.out, new RegExp(`${SHOP_NAME}|${ADV_NAME}|${SHOP}|${USER}|${ADV}|img\\.example|abInfo|exp-x|"agId"`), 'names, images, A/B parameters and full ids stay out');
    assert.match(res.note, /ids are masked/);
    assert.match(res.evidence.grade, /^A/);
});

test('the roles carry the page\'s own words; 仅观察 is observerOnly; a code outside the tables keeps its number and has no name; advertiserRole 104 is neiGuang', async () => {
    const roles = [[511, 513, 104, true, 'Observer', 'Admin', 'neiGuang', '仅观察', '千川管理员'], [512, 514, 100, false, 'Operator', 'Manager', 'zhiKe', '可操作', '管理员'], [0, 0, 102, false, 'Unknown', 'Unknown', 'xuKe', null, null], [999, 998, 997, false, null, null, null, null, null]];
    for (const [dataRole, pageRole, advertiserRole, observer, dn, pn, an, dl, pl] of roles) {
        const body = answer();
        body.data.userInfo = { ...body.data.userInfo, dataRole, pageRole };
        body.data.accountInfo = { ...body.data.accountInfo, advertiserRole };
        const res = (await run([], fakeTransport(() => body))).json();
        assert.deepEqual([res.user.dataRole, res.user.pageRole, res.user.observerOnly, res.account.advertiserRole.name], [{ code: dataRole, name: dn, label: dl }, { code: pageRole, name: pn, label: pl }, observer, an], String(dataRole));
    }
});

test('the permission bits are passed through by name with their counts; a bit that is not true/false, or no bit at all, is SCHEMA_MISMATCH', async () => {
    const r = await run([], fakeTransport(() => answer()));
    assert.deepEqual(r.json().permissions, {
        granted: 3, denied: 2,
        bits: [{ name: 'perm_view', granted: true }, { name: 'perm_create', granted: false }, { name: 'perm_edit', granted: true }, { name: 'perm_finance', granted: false }, { name: 'perm_bp', granted: true }],
    });
    for (const [label, permissionInfo] of [['a bit is text', perms({ perm_x: 'yes' })], ['a bit is a number', perms({ perm_x: 1 })], ['a bit is null', perms({ perm_x: null })], ['no bit', {}]]) {
        const fake = fakeTransport(() => answer({ permissionInfo }));
        const r2 = await run([], fake);
        assert.equal(r2.code, 1, label);
        assert.match(r2.err, /SCHEMA_MISMATCH/, label);
        assertClosed(fake, label);
    }
    // a bit named like a prototype key is an own key of the answer and stays a plain entry of the list
    const proto = fakeTransport(() => `{"status_code":0,"message":"ok","data":${JSON.stringify(answer().data).replace('"permissionInfo":{', '"permissionInfo":{"__proto__":true,"constructor":false,')}}`);
    const r3 = await run([], proto);
    assert.equal(r3.code, 0, r3.err);
    assert.deepEqual(r3.json().permissions.bits.slice(0, 2), [{ name: '__proto__', granted: true }, { name: 'constructor', granted: false }]);
});

test('askedAccountReturned is false when the platform answers about another account than the request carried (an echo check, not identity evidence)', async () => {
    const body = answer();
    body.data.accountInfo.advId = '5550009';
    const r = await run([], fakeTransport(() => body));
    assert.equal(r.json().askedAccountReturned, false);
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never a null: each block, each id, each role, each flag the projection reads; and a JSON null answer', async () => {
    const without = (block, field) => { const b = answer(); delete b.data[block][field]; return b; };
    const set = (block, field, value) => { const b = answer(); b.data[block][field] = value; return b; };
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data is a list': { status_code: 0, message: 'ok', data: [] },
        'shopInfo missing': answer({ shopInfo: undefined }),
        'userInfo is a list': answer({ userInfo: [] }),
        'accountInfo is null': answer({ accountInfo: null }),
        'permissionInfo missing': answer({ permissionInfo: undefined }),
        'advId missing': without('accountInfo', 'advId'),
        'advId is a number': set('accountInfo', 'advId', 5550001),
        'advId is not digits': set('accountInfo', 'advId', 'abc'),
        'shopId missing': without('shopInfo', 'shopId'),
        'userId is text': set('userInfo', 'userId', 'u1'),
        'pageRole is text': set('userInfo', 'pageRole', 'admin'),
        'dataRole missing': without('userInfo', 'dataRole'),
        'advertiserRole missing': without('accountInfo', 'advertiserRole'),
        'qcVersion is a number': set('accountInfo', 'qcVersion', 5),
        'isInternalAdv is text': set('accountInfo', 'isInternalAdv', 'no'),
        'ecpAccountType is a float': set('accountInfo', 'ecpAccountType', 1.5),
        'verifyStatus missing': without('accountInfo', 'verifyStatus'),
        'shopStatus missing': without('shopInfo', 'shopStatus'),
        'roleOrigin is text': set('userInfo', 'roleOrigin', '8'),
        'originRole has a number': set('userInfo', 'originRole', [9]),
        'shopBindAwemeUids is an object': set('shopInfo', 'shopBindAwemeUids', {}),
        'isAwemeOwner is text': set('userInfo', 'isAwemeOwner', 'yes'),
        'newVersion missing': answer({ newVersion: undefined }),
        'newVersion is text': answer({ newVersion: 'true' }),
        'the answer is JSON null': 'null',
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH|PLATFORM_ERROR/, label);
        assert.equal(r.out, '', `${label}: nothing was printed`);
        assert.equal(fake.sent.length, 1, label);
        assertClosed(fake, label);
    }
    // the one field the captures show as sometimes absent may be absent: shopBindAwemeUids (157 of 160)
    const noAwemes = answer();
    delete noAwemes.data.shopInfo.shopBindAwemeUids;
    const r = await run([], fakeTransport(() => noAwemes));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().shop.boundAwemeCount, null);
    assert.equal(project(answer(), 'x', { asked: ADV }).shop.boundAwemeCount, 3);
});

test('--raw returns the platform\'s whole data object (names included) and still checks the answer', async () => {
    const r = await run(['--raw'], fakeTransport(() => answer()));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().raw, answer().data);
    assert.equal(r.json().account, undefined);
    const bad = await run(['--raw'], fakeTransport(() => answer({ accountInfo: null })));
    assert.equal(bad.code, 1);
});

test('a platform error passes through with its code and words; a login answer is 77; a wall is 76; usage errors come before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r1 = await run([], refused);
    assert.equal(r1.code, 1);
    assert.match(r1.err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    for (const argv of [['--aavid', 'x1'], ['--bogus'], ['--raw', 'yes']]) {
        const fake = fakeTransport(() => answer());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same request goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer());
    const r = await httpRun(['qianchuan', 'account-info', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.equal(new URL(ok.calls[0].url).pathname, PATH);
    assert.deepEqual(Object.fromEntries(new URL(ok.calls[0].url).searchParams), { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion });
    assert.equal(r.json().user.pageRole.code, 515);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'account-info', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1, 'never retried');
});
