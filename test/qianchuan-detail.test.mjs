import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as campaignDetail from '../src/commands/qianchuan/campaign-detail.mjs';
import * as diagnosis from '../src/commands/qianchuan/diagnosis.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 千川 plan detail and diagnosis. The platform is a stand-in; every id, name and number here is made up.

const COMMANDS = { qianchuan: { 'campaign-detail': campaignDetail, diagnosis } };

function fakeTransport(handler, pageContext = { aavid: '777', gfversion: '1.0.0.1' }) {
    const sent = [];
    let closed = 0;
    let made = 0;
    return {
        sent,
        get closed() { return closed; },
        get made() { return made; }, // how many transports the command asked for: a usage error must come before the first
        make: () => {
            made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return pageContext; },
                close() { closed += 1; },
            };
        },
    };
}

async function run(argv, fake, extra = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make,
        commands: COMMANDS, ...extra,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;

// ------------------------------------------------------------------------------------------------ campaign-detail

const PLAN = '1000000000000000001';
const DETAIL_PATH = '/ad/api/creation/v1/ad/ad-detail-plus';

const adInfo = (over = {}) => ({
    id: PLAN, orderId: '2000000000000000001', startTime: '1790000000', endTime: '2100000000', deliverySeconds: '0', budget: '9900000',
    createTime: '1789000000', modifyTime: '1789500000', name: '测试计划A', marGoal: 1, promWay: 1, scheduleType: 1,
    externalAction: 96, externalActionName: '商品购买', deepExternalAction: 576, deepExternalActionName: '净成交ROI',
    budgetMode: 0, pricingType: 9, smartBidType: 7, flowControlMode: 0, adDeliveryType: 0, adDeliveryName: '投放中', adOptType: 0,
    creativeType: 0, labAdType: 1, deepBidType: 1, adCostProtectStatus: 1, qcpxMode: 2, deliveryRange: 3, smartInventoryType: 2,
    budgetModeView: 0, creativeCombineType: 0, externalActionShowName: '商品购买', roi2EffectiveDelivery: 1,
    campaignInfo: { id: '0', name: '', marGoal: 0, campaignStatusType: 0, budgetMode: 0, campaignType: 1, campaignScene: 0, campaignTypeView: 1 },
    autoManageCmd: { enableAutoManage: true, enableFollowMaterial: false, enableAutoPause: false, primaryAid: '0', adlabMode: 1, adlabScene: 0 },
    createMultiProductsCreative: [{ productId: '3000000000000000001' }, { productId: '3000000000000000002' }],
    operation: {
        ecpRoiGoalEdit: false,
        editOperation: { editable: true, code: 0, msg: '' },
        bidEditOperation: { editable: false, msg: '出价不可修改' },
        budgetEditOperation: { editable: true, msg: '' },
        optStatusOperation: { editable: true, hasUniPromInvalidMaterial: false, msg: '' },
        copyOperation: { copyable: false, msg: '不可复制' },
        qcpxOperation: { allowQcpx: true, msg: '' },
        mysteryOperation: { note: 'no boolean here' },
    },
    adDeliveryHints: [], adLimits: [], overallRoiCostItems: [], ...over,
});
const goodsInfos = () => [
    { id: '3000000000000000001', name: '测试商品A', promotionId: '0', price: '19900', stockNum: '5' },
    { id: '3000000000000000002', name: '测试商品B', promotionId: '77', price: '29900', stockNum: '0' },
];
const formatInfo = () => ({
    adBaseInfo: { title: '计划目标', keyList: ['marGoal'], items: [{ key: 'marGoal', label: '营销目标', value: 1, displayValue: '推商品', displaySuffix: '', displayPrefix: '', hide: false }], hide: false },
    delivery: {
        title: '投放设置', keyList: ['_awemeInfo', 'budget'], hide: false, anchor: 'DeliverySettings',
        items: [
            { key: '_awemeInfo', label: '当前选择的抖音号', displayType: 'vnode', hide: false },
            { key: 'budget', label: '日预算', value: '9900000', displayValue: '每日99元', displayPrefix: '每日', displaySuffix: '元', hide: false, editableForMobile: 2 },
        ],
    },
});
const detailAnswer = ({ info = adInfo(), data = {} } = {}) => ({
    data: { adDetailInfo: info, goodsInfos: goodsInfos(), roomInfos: [], boundUser: [], formatAdDetailInfo: formatInfo(), configVersion: 3, ...data },
    status_code: 0, message: 'success',
});

test('qianchuan campaign-detail: the page\'s GET (adid, aavid, gfversion) and the projection of the detail', async () => {
    const fake = fakeTransport(() => detailAnswer());
    const r = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), DETAIL_PATH);
    assert.deepEqual(q(req), { adid: PLAN, aavid: '777', gfversion: '1.0.0.1' }, 'the page\'s three query keys, nothing the SDK adds');
    const res = r.json();
    assert.equal(res.command, 'campaign-detail');
    assert.equal(res.id, PLAN);
    // the list-row columns
    assert.equal(res.plan.id, PLAN);
    assert.equal(res.plan.name, '测试计划A');
    assert.equal(res.plan.marGoal, 1);
    assert.equal(res.plan.smartBidType, 7);
    assert.equal(res.plan.budget, '9900000');
    assert.equal(res.plan.budgetYuan, 99, '1/100000 yuan');
    assert.equal(res.plan.budgetMode, 0);
    assert.equal(res.plan.externalAction, '商品购买');
    assert.equal(res.plan.startTime, '2026-09-21 22:13:20');
    assert.equal(res.plan.endTime, '2036-07-18 21:20:00');
    assert.equal(res.plan.createTime, '2026-09-10 08:26:40');
    assert.equal(res.plan.modifyTime, '2026-09-16 03:20:00');
    assert.equal(res.plan.roi2Goal, null, 'a 放量 plan has no ROI goal in the detail: null, not 0');
    assert.deepEqual(res.plan.products, [
        { id: '3000000000000000001', name: '测试商品A', promotionId: '0' },
        { id: '3000000000000000002', name: '测试商品B', promotionId: '77' },
    ]);
    assert.deepEqual(res.plan.status, {
        switch: 'on', adOptType: 0, switchEditable: true, switchLockedBecause: null,
        delivery: '投放中', deliveryType: 0, deliveryTypeName: 'DeliveryOk', frozenReasonType: null, diagnosis: '有效投放中',
    });
    // what only the detail has
    const d = res.detail;
    assert.equal(d.orderId, '2000000000000000001');
    assert.deepEqual([d.marGoalName, d.promWay, d.promWayName], ['VideoPromGoods', 1, 'Simple']);
    assert.deepEqual([d.smartBidTypeName, d.budgetModeName, d.pricingType, d.pricingTypeName], ['NO_BID', 'PERDAY', 9, 'OCPM']);
    assert.deepEqual([d.scheduleType, d.scheduleTypeName, d.deliverySeconds], [1, 'FROMTIME', 0]);
    assert.deepEqual([d.flowControlMode, d.flowControlModeName, d.qcpxMode, d.qcpxModeName], [0, 'ASAP', 2, 'ACTIVATED']);
    assert.deepEqual([d.deliveryRange, d.deliveryRangeName, d.adCostProtectStatus, d.adCostProtectStatusName], [3, 'UNIVERSAL_DELIVERY', 1, 'Protecting']);
    assert.deepEqual([d.labAdType, d.labAdTypeName, d.deepBidType, d.creativeType, d.creativeCombineType], [1, 'ParentLabAd', 1, 0, 0]);
    assert.equal(d.budgetModeView, 0, 'budgetModeView is the platform\'s code, kept');
    assert.deepEqual([d.deepExternalAction, d.deepExternalActionName, d.externalActionShowName], [576, '净成交ROI', '商品购买']);
    assert.equal(d.productCreatives, 2);
    assert.deepEqual(d.campaign, adInfo().campaignInfo);
    assert.equal(d.autoManage.enableAutoManage, true);
    assert.deepEqual([d.hints, d.limits, d.overallRoiCostItems], [[], [], []], 'the platform\'s (empty) lists are kept as lists, not dropped');
    // what the platform allows, with its reasons
    assert.deepEqual(res.operations.budgetEditOperation, { allowed: true, reason: null });
    assert.deepEqual(res.operations.bidEditOperation, { allowed: false, reason: '出价不可修改' });
    assert.deepEqual(res.operations.copyOperation, { allowed: false, reason: '不可复制' });
    assert.deepEqual(res.operations.qcpxOperation, { allowed: true, reason: null });
    assert.deepEqual(res.operations.ecpRoiGoalEdit, { allowed: false, reason: null });
    assert.deepEqual(res.operations.mysteryOperation, { allowed: null, reason: null }, 'no boolean flag: unknown, not false');
    // the page's own words
    assert.deepEqual(res.display, [
        { section: 'adBaseInfo', key: 'marGoal', label: '营销目标', value: 1, text: '推商品', hidden: false },
        { section: 'delivery', key: 'budget', label: '日预算', value: '9900000', text: '每日99元', hidden: false },
    ]);
    assert.equal(fake.closed, 1);
});

test('qianchuan campaign-detail: what is missing is null (unknown), codes with no front-end name keep their number and get name null', async () => {
    const info = adInfo({ marGoal: 77, smartBidType: 555, scheduleType: 9, budgetMode: 5, pricingType: 99, roi2EffectiveDelivery: undefined, deliverySeconds: undefined, ecpRoi2Goal: 2.5 });
    delete info.operation;
    delete info.campaignInfo;
    delete info.autoManageCmd;
    delete info.createMultiProductsCreative;
    delete info.adDeliveryHints;
    const answer = detailAnswer({ info });
    delete answer.data.goodsInfos;
    delete answer.data.formatAdDetailInfo;
    const r = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.plan.products, null, 'no goodsInfos is unknown, not "no products"');
    assert.equal(res.plan.roi2Goal, 2.5);
    assert.equal(res.plan.status.diagnosis, null);
    assert.equal(res.operations, null);
    assert.equal(res.display, null);
    assert.equal(res.detail.campaign, null);
    assert.equal(res.detail.autoManage, null);
    assert.equal(res.detail.productCreatives, null);
    assert.equal(res.detail.hints, null);
    assert.equal(res.detail.deliverySeconds, null);
    assert.equal(res.plan.marGoal, 77);
    assert.equal(res.detail.marGoalName, null);
    assert.equal(res.plan.smartBidType, 555);
    assert.equal(res.detail.smartBidTypeName, null);
    assert.equal(res.detail.scheduleType, 9);
    assert.equal(res.detail.scheduleTypeName, null);
    assert.equal(res.detail.budgetModeName, null);
    assert.equal(res.detail.pricingTypeName, null);
});

test('qianchuan campaign-detail: a plan without a name has name null (the row keeps its shape); a code sent as TEXT never reaches Object.prototype', async () => {
    const noName = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => detailAnswer({ info: adInfo({ name: undefined }) })));
    assert.equal(noName.code, 0, noName.err);
    assert.equal('name' in noName.json().plan, true, 'the key is there');
    assert.equal(noName.json().plan.name, null, 'and it is null, not missing');
    assert.deepEqual(Object.keys(noName.json().plan), Object.keys((await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => detailAnswer()))).json().plan), 'same keys with and without a name');

    // enum codes the platform sent as text that happen to be names every object inherits: no name, the code kept as sent
    const text = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => detailAnswer({
        info: adInfo({ marGoal: 'constructor', scheduleType: '__proto__', smartBidType: 'toString', budgetMode: 'valueOf', pricingType: 'hasOwnProperty', qcpxMode: 'isPrototypeOf', adOptType: 'constructor', adDeliveryType: 'toString', roi2EffectiveDelivery: 'constructor' }),
    })));
    assert.equal(text.code, 0, text.err);
    const res = text.json();
    for (const key of ['marGoalName', 'scheduleTypeName', 'smartBidTypeName', 'budgetModeName', 'pricingTypeName', 'qcpxModeName']) {
        assert.equal(key in res.detail, true, `${key} is present`);
        assert.equal(res.detail[key], null, `${key}: a text code has no name`);
    }
    assert.equal(res.plan.marGoal, 'constructor', 'the code is kept exactly as the platform sent it');
    assert.equal(res.detail.scheduleType, '__proto__');
    assert.equal(res.plan.status.switch, 'unknown', 'a text switch code is unknown, not a function that JSON would drop');
    assert.equal(res.plan.status.deliveryTypeName, null);
    assert.equal(res.plan.status.diagnosis, 'roi2EffectiveDelivery constructor', 'an unknown diagnosis code stays visible as its code');
    // a list is not a code either, and a numeric code that the table has still gets its name
    const list = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => detailAnswer({ info: adInfo({ marGoal: [1] }) })));
    assert.equal(list.json().detail.marGoalName, null, 'the list [1] is not the code 1');
    const numeric = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => detailAnswer({ info: adInfo({ marGoal: 2, adOptType: 1, adDeliveryType: 2, roi2EffectiveDelivery: 2 }) })));
    assert.deepEqual([numeric.json().detail.marGoalName, numeric.json().plan.status.switch, numeric.json().plan.status.deliveryTypeName, numeric.json().plan.status.diagnosis], ['LivePromGoods', 'off', 'Audit', '未有效投放']);
});

test('qianchuan campaign-detail: deliverySeconds is a whole number of seconds or SCHEMA_MISMATCH — never a null for text, never a rounded number', async () => {
    const seconds = async (v) => run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => detailAnswer({ info: adInfo({ deliverySeconds: v }) })));
    for (const [sent, expected] of [['0', 0], ['3600', 3600], [3600, 3600], [0, 0], [null, null], [undefined, null]]) {
        const r = await seconds(sent);
        assert.equal(r.code, 0, `${JSON.stringify(sent)}: ${r.err}`);
        assert.equal(r.json().detail.deliverySeconds, expected, JSON.stringify(sent));
    }
    for (const bad of ['3.5', 'abc', '', '-1', ' 5', '99999999999999999999', 1.5, -5, 1e21, true, {}, []]) {
        const r = await seconds(bad);
        assert.equal(r.code, 1, JSON.stringify(bad));
        assert.match(r.err, /SCHEMA_MISMATCH.*"deliverySeconds" is .*, not a whole number of seconds/, JSON.stringify(bad));
        assert.equal(r.out, '', `${JSON.stringify(bad)}: nothing is printed as a result`);
    }
    const raw = await run(['qianchuan', 'campaign-detail', '--id', PLAN, '--raw'], fakeTransport(() => detailAnswer({ info: adInfo({ deliverySeconds: 'abc' }) })));
    assert.equal(raw.code, 1, '--raw checks it too');
});

test('qianchuan campaign-detail: an operation flag is a boolean, an object or null — any other type is SCHEMA_MISMATCH, not a silent "unknown"', async () => {
    const withOp = (op) => fakeTransport(() => detailAnswer({ info: adInfo({ operation: op }) }));
    for (const [name, v] of [['a number', 5], ['a string', 'yes'], ['a list', []], ['a nested list', [true]]]) {
        const r = await run(['qianchuan', 'campaign-detail', '--id', PLAN], withOp({ editOperation: v }));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH.*operation\.editOperation is .*, not a true\/false or an object/, name);
        assert.equal(r.out, '', name);
    }
    const nul = await run(['qianchuan', 'campaign-detail', '--id', PLAN], withOp({ editOperation: null, ecpRoiGoalEdit: true, odd: { note: 'no boolean flag' } }));
    assert.equal(nul.code, 0, nul.err);
    assert.deepEqual(nul.json().operations, {
        editOperation: { allowed: null, reason: null }, ecpRoiGoalEdit: { allowed: true, reason: null }, odd: { allowed: null, reason: null },
    }, 'null and an object with no boolean flag are unknown; a boolean is what it says');
});

test('qianchuan campaign-detail: an answer without this plan\'s detail is an error quoting the platform, never an empty plan', async () => {
    const cases = [
        ['adDetailInfo missing', { data: { goodsInfos: [] }, status_code: 0, message: 'success' }, /adDetailInfo is missing/],
        ['adDetailInfo null', detailAnswer({ info: null }), /adDetailInfo is null/],
        ['adDetailInfo empty', detailAnswer({ info: {} }), /adDetailInfo is empty/],
        ['adDetailInfo a list', detailAnswer({ info: [] }), /adDetailInfo is a list/],
        ['another plan', detailAnswer({ info: adInfo({ id: '1000000000000000002' }) }), /adDetailInfo\.id is "1000000000000000002", not the plan asked for \(1000000000000000001\)/],
        ['id lost its precision as a number', detailAnswer({ info: adInfo({ id: 1000000000000000000 }) }), /not the plan asked for/],
    ];
    for (const [name, answer, message] of cases) {
        const r = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => answer));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.match(r.err, message, name);
        assert.match(r.err, /the platform said status_code 0 — success|not the plan asked for/, `${name}: the platform's own words are quoted`);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
    const platform = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => ({ status_code: 1001, message: '计划不存在', data: {} })));
    assert.equal(platform.code, 1);
    assert.match(platform.err, /PLATFORM_ERROR.*status_code 1001 — 计划不存在/);
    const login = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => ({ status_code: 401, message: '请先登录' })));
    assert.equal(login.code, 77);
});

test('qianchuan campaign-detail: an answer that is not the seen shape is SCHEMA_MISMATCH (exit 1)', async () => {
    const withData = (mutate) => { const a = detailAnswer(); mutate(a.data); return a; };
    const cases = [
        ['data missing', { status_code: 0, message: 'success' }, /"data" is missing/],
        ['data is a list', { data: [], status_code: 0, message: 'success' }, /"data" is a list/],
        ['goodsInfos is an object', withData((d) => { d.goodsInfos = {}; }), /"goodsInfos" is an object, not a list/],
        ['a goods entry without id', withData((d) => { d.goodsInfos = [{ name: 'x' }]; }), /row 0 of "goodsInfos" has no id/],
        ['createMultiProductsCreative is an object', withData((d) => { d.adDetailInfo.createMultiProductsCreative = {}; }), /"createMultiProductsCreative" is an object, not a list/],
        ['adDeliveryHints is a string', withData((d) => { d.adDetailInfo.adDeliveryHints = 'x'; }), /"adDeliveryHints" is a string, not a list/],
        ['campaignInfo is a string', withData((d) => { d.adDetailInfo.campaignInfo = 'x'; }), /"campaignInfo" is not an object/],
        ['autoManageCmd is a list', withData((d) => { d.adDetailInfo.autoManageCmd = []; }), /"autoManageCmd" is not an object/],
        ['operation is a string', withData((d) => { d.adDetailInfo.operation = 'x'; }), /"operation" is not an object/],
        ['formatAdDetailInfo is a list', withData((d) => { d.formatAdDetailInfo = []; }), /"formatAdDetailInfo" is not an object/],
        ['a display section without items', withData((d) => { d.formatAdDetailInfo.delivery.items = 'x'; }), /formatAdDetailInfo\.delivery has no items list/],
        ['a display item without a key', withData((d) => { d.formatAdDetailInfo.adBaseInfo.items = [{ label: 'x' }]; }), /an item without a key/],
    ];
    for (const [name, answer, message] of cases) {
        const r = await run(['qianchuan', 'campaign-detail', '--id', PLAN], fakeTransport(() => answer));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', name);
    }
});

test('qianchuan campaign-detail: usage errors happen before any request and before a transport is made; --raw returns the platform\'s answer as it is', async () => {
    for (const argv of [
        ['qianchuan', 'campaign-detail'],
        ['qianchuan', 'campaign-detail', '--id', ''],
        ['qianchuan', 'campaign-detail', '--id', 'abc'],
        ['qianchuan', 'campaign-detail', '--id', '12 34'],
        ['qianchuan', 'campaign-detail', '--id', PLAN, '--aavid', 'x'],
        ['qianchuan', 'campaign-detail', '--id', PLAN, '--transport', 'pigeon'],
        ['qianchuan', 'campaign-detail', '--id', PLAN, '--page-size', '5'],
    ]) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing sent`);
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport was made — no tab opened, no session read`);
    }
    const none = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
    const r0 = await run(['qianchuan', 'campaign-detail', '--id', PLAN], none);
    assert.equal(r0.code, 2);
    assert.match(r0.err, /no advertiser account/);
    assert.equal(none.sent.length, 0);
    const help = await run(['qianchuan', 'campaign-detail', '--help']);
    assert.match(help.out, /^dy qianchuan campaign-detail — .*\(read only\)/);
    assert.match(help.out, /--transport <t>/);
    assert.match(help.out, /never an empty plan/);

    const answer = detailAnswer();
    answer.data.somethingElse = { kept: 1 };
    const raw = await run(['qianchuan', 'campaign-detail', '--id', PLAN, '--raw'], fakeTransport(() => answer));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().raw, answer);
    assert.equal(raw.json().plan, undefined);
    const bad = await run(['qianchuan', 'campaign-detail', '--id', PLAN, '--raw'], fakeTransport(() => detailAnswer({ info: {} })));
    assert.equal(bad.code, 1, '--raw does not switch the check off');
});

test('qianchuan campaign-detail over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH and one request went out', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const fetch = fakeFetch(() => detailAnswer());
    const ok = await runHttp(['qianchuan', 'campaign-detail', '--id', PLAN, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.deepEqual(Object.fromEntries(new URL(fetch.calls[0].url).searchParams), { adid: PLAN, aavid: '5550001', gfversion: '9.9.9.1' });
    assert.equal(ok.json().plan.id, PLAN);
    assert.equal(ok.json().transport.kind, 'http');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const r = await runHttp(['qianchuan', 'campaign-detail', '--id', PLAN, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'one request, no retry');
    assert.equal(r.out, '');
});

// ---------------------------------------------------------------------------------------------------- diagnosis

const ACCOUNT_DIAGNOSIS_PATH = '/ad/api/data/v1/diagnosis/account';
const OPTIMIZATION_PATH = '/ad/api/data/v1/diagnosis/get-optimization-info';
const LIVE_CLEAN_PATH = '/ad/api/pmc/v1/diagnosis/getAdvLiveAdsClean';

const inspectItem = (over = {}) => ({
    code: 'open_aigc_guide', infra: 'aigc_open', inspectType: 3, title: '测试标题A', detail: '测试详情A', explain: '', inspectTags: [],
    inspectAction: { openType: 'tab', actionType: 'aigc_batch_opt_open', actionValue: 'https://example.invalid/x', btnText: '去开启' },
    var: { secondDimension: '测试二级', firstDimension: '测试一级' }, inspectExplain: {}, ...over,
});
const diagnosisAnswer = (items = [inspectItem(), inspectItem({ code: 'good_direct_pay_guide', infra: '3m', inspectAction: null, var: undefined })]) => ({ data: { inspectItems: items }, status_code: 0, message: 'success' });
const optimizationAnswer = (over = {}) => ({
    data: { getOptiLowQualityResp: { lowQualityAdCount: '4', metrics: {} }, getOptiInValidResp: { invalidAdCount: '0' }, ...over }, status_code: 0, message: 'success',
});
const liveCleanAnswer = (over = {}) => ({ data: { needClear: false, createDays: 12, noCostDays: 0, ...over }, status_code: 0, message: 'success' });
const diagnosisHandler = (req) => {
    if (pathOf(req) === ACCOUNT_DIAGNOSIS_PATH) return diagnosisAnswer();
    if (pathOf(req) === OPTIMIZATION_PATH) return optimizationAnswer();
    return liveCleanAnswer();
};

test('qianchuan diagnosis: the page\'s three GET requests and the projection of each answer', async () => {
    const fake = fakeTransport(diagnosisHandler);
    const r = await run(['qianchuan', 'diagnosis'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => `${x.method} ${pathOf(x)}`), [`GET ${ACCOUNT_DIAGNOSIS_PATH}`, `GET ${OPTIMIZATION_PATH}`, `GET ${LIVE_CLEAN_PATH}`]);
    assert.deepEqual(q(fake.sent[0]), { aavid: '777', gfversion: '1.0.0.1' });
    assert.deepEqual(q(fake.sent[1]), { lowQualityType: '0', campaignType: '1', aavid: '777', gfversion: '1.0.0.1' }, 'the page\'s two extra keys, as the page sends them');
    assert.deepEqual(q(fake.sent[2]), { aavid: '777', gfversion: '1.0.0.1' });
    for (const req of fake.sent) assert.equal(req.body, null);
    const res = r.json();
    assert.deepEqual(res.sections, ['account', 'optimization', 'live-clean']);
    assert.equal(res.account.returned, 2);
    assert.deepEqual(res.account.items[0], {
        code: 'open_aigc_guide', infra: 'aigc_open', inspectType: 3, title: '测试标题A', detail: '测试详情A', explain: '', tags: [],
        action: { openType: 'tab', actionType: 'aigc_batch_opt_open', actionValue: 'https://example.invalid/x', btnText: '去开启' },
        dimensions: { first: '测试一级', second: '测试二级' },
    });
    assert.equal(res.account.items[1].action, null, 'a missing action is null');
    assert.equal(res.account.items[1].dimensions, null);
    assert.deepEqual(res.optimization, { lowQualityAdCount: 4, lowQualityMetrics: {}, invalidAdCount: 0, request: { lowQualityType: '0', campaignType: '1' } });
    assert.deepEqual(res.liveClean, { needClear: false, createDays: 12, noCostDays: 0 });
    assert.equal(fake.closed, 1);
});

test('qianchuan diagnosis: an empty inspectItems list (never seen) is a result with no items and says so — emptyFormSeen false; a non-empty one carries no such mark', async () => {
    const r = await run(['qianchuan', 'diagnosis', '--only', 'account'], fakeTransport(() => diagnosisAnswer([])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().account, { returned: 0, items: [], emptyFormSeen: false },
        'what the platform said (no item), marked as a form the capture never showed — not a verified "nothing to inspect"');
    const full = await run(['qianchuan', 'diagnosis', '--only', 'account'], fakeTransport(() => diagnosisAnswer()));
    assert.equal('emptyFormSeen' in full.json().account, false, 'the mark belongs to the empty form only');
    const help = await run(['qianchuan', 'diagnosis', '--help']);
    assert.match(help.out, /an empty list \(never seen\) means the platform\nlisted no item, and comes back as returned 0 with emptyFormSeen false — not verified to mean "no problem"/);
    assert.equal(r.json().optimization, undefined);
    const fake = fakeTransport(diagnosisHandler);
    const some = await run(['qianchuan', 'diagnosis', '--only', 'live-clean,optimization'], fake);
    assert.deepEqual(fake.sent.map(pathOf), [OPTIMIZATION_PATH, LIVE_CLEAN_PATH]);
    assert.deepEqual(some.json().sections, ['optimization', 'live-clean']);
    const nonzero = await run(['qianchuan', 'diagnosis', '--only', 'optimization,live-clean'], fakeTransport((req) => (pathOf(req) === OPTIMIZATION_PATH
        ? optimizationAnswer({ getOptiInValidResp: { invalidAdCount: '9' } }) : liveCleanAnswer({ needClear: true, noCostDays: 30 }))));
    assert.equal(nonzero.json().optimization.invalidAdCount, 9);
    assert.deepEqual(nonzero.json().liveClean, { needClear: true, createDays: 12, noCostDays: 30 });
});

test('qianchuan diagnosis: what an item or an answer does not carry is null (unknown), never an invented empty value', async () => {
    const bare = { code: 'c1' }; // the code is the only thing an item must have
    const r = await run(['qianchuan', 'diagnosis', '--only', 'account'], fakeTransport(() => diagnosisAnswer([bare, inspectItem({ code: 'c2', inspectTags: null, inspectAction: null, var: null })])));
    assert.equal(r.code, 0, r.err);
    for (const item of r.json().account.items) {
        assert.equal(item.tags, null, `${item.code}: no inspectTags is null, not []`);
        assert.equal(item.action, null, item.code);
        assert.equal(item.dimensions, null, item.code);
    }
    assert.deepEqual(r.json().account.items[0], { code: 'c1', infra: null, inspectType: null, title: null, detail: null, explain: null, tags: null, action: null, dimensions: null });
    const tagged = await run(['qianchuan', 'diagnosis', '--only', 'account'], fakeTransport(() => diagnosisAnswer([inspectItem({ inspectTags: ['t1', 't2'] })])));
    assert.deepEqual(tagged.json().account.items[0].tags, ['t1', 't2'], 'the platform\'s own tags are kept');
    const half = await run(['qianchuan', 'diagnosis', '--only', 'account'], fakeTransport(() => diagnosisAnswer([inspectItem({ inspectAction: {}, var: { firstDimension: 'x' } })])));
    assert.deepEqual(half.json().account.items[0].action, { openType: null, actionType: null, actionValue: null, btnText: null });
    assert.deepEqual(half.json().account.items[0].dimensions, { first: 'x', second: null });
    // the optimization block: no metrics sent is null, an object sent is kept
    const noMetrics = await run(['qianchuan', 'diagnosis', '--only', 'optimization'], fakeTransport(() => optimizationAnswer({ getOptiLowQualityResp: { lowQualityAdCount: '2' } })));
    assert.equal(noMetrics.json().optimization.lowQualityMetrics, null, 'no metrics sent: null — never an invented {}');
    const metrics = await run(['qianchuan', 'diagnosis', '--only', 'optimization'], fakeTransport(() => optimizationAnswer({ getOptiLowQualityResp: { lowQualityAdCount: '2', metrics: { a: 1 } } })));
    assert.deepEqual(metrics.json().optimization.lowQualityMetrics, { a: 1 });
    assert.equal(metrics.json().optimization.lowQualityAdCount, 2);
});

test('qianchuan diagnosis: an answer that is not the seen shape is SCHEMA_MISMATCH (exit 1), never "nothing to diagnose"', async () => {
    const cases = [
        ['account', 'inspectItems missing', () => ({ data: {}, status_code: 0, message: 'success' }), /"inspectItems" is missing, not a list/],
        ['account', 'inspectItems is an object', () => ({ data: { inspectItems: {} }, status_code: 0, message: 'success' }), /"inspectItems" is an object, not a list/],
        ['account', 'an item without a code', () => diagnosisAnswer([inspectItem({ code: undefined })]), /row 0 of "inspectItems" has no code/],
        ['account', 'an item code that is a number', () => diagnosisAnswer([inspectItem({ code: 7 })]), /"code" is not a string/],
        ['account', 'inspectType is a string', () => diagnosisAnswer([inspectItem({ inspectType: '3' })]), /"inspectType" is "3", not an integer/],
        ['account', 'inspectTags is an object', () => diagnosisAnswer([inspectItem({ inspectTags: {} })]), /"inspectTags" is an object, not a list/],
        ['account', 'inspectAction is a string', () => diagnosisAnswer([inspectItem({ inspectAction: 'x' })]), /inspectItems\[0\]: "inspectAction" is "x", not an object/],
        ['account', 'inspectAction is a list', () => diagnosisAnswer([inspectItem({ inspectAction: [] })]), /inspectItems\[0\]: "inspectAction" is a list, not an object/],
        ['account', 'inspectAction is a number', () => diagnosisAnswer([inspectItem({ inspectAction: 5 })]), /"inspectAction" is a number, not an object/],
        ['account', 'var is a string', () => diagnosisAnswer([inspectItem(), inspectItem({ code: 'c2', var: 'x' })]), /inspectItems\[1\]: "var" is "x", not an object/],
        ['account', 'var is a list', () => diagnosisAnswer([inspectItem({ var: [] })]), /"var" is a list, not an object/],
        ['account', 'data missing', () => ({ status_code: 0, message: 'success' }), /"data" is missing/],
        ['optimization', 'low-quality block missing', () => ({ data: { getOptiInValidResp: { invalidAdCount: '0' } }, status_code: 0, message: 'success' }), /"getOptiLowQualityResp" is missing/],
        ['optimization', 'invalid block is a list', () => optimizationAnswer({ getOptiInValidResp: [] }), /"getOptiInValidResp" is a list/],
        ['optimization', 'count not digits', () => optimizationAnswer({ getOptiLowQualityResp: { lowQualityAdCount: 'x' } }), /"lowQualityAdCount" is "x"/],
        ['optimization', 'count missing', () => optimizationAnswer({ getOptiInValidResp: {} }), /"invalidAdCount" is missing/],
        ['optimization', 'count is above 2^53 (no double holds it exactly)', () => optimizationAnswer({ getOptiLowQualityResp: { lowQualityAdCount: '9007199254740993', metrics: {} } }), /"lowQualityAdCount" \(9007199254740993\) is not a count this tool can hold exactly/],
        ['optimization', 'low-quality count missing', () => optimizationAnswer({ getOptiLowQualityResp: { metrics: {} } }), /"lowQualityAdCount" is missing/],
        ['optimization', 'low-quality count null', () => optimizationAnswer({ getOptiLowQualityResp: { lowQualityAdCount: null, metrics: {} } }), /"lowQualityAdCount" is null/],
        ['optimization', 'metrics is a list', () => optimizationAnswer({ getOptiLowQualityResp: { lowQualityAdCount: '1', metrics: [] } }), /metrics" is not an object/],
        ['live-clean', 'needClear missing', () => ({ data: { createDays: 1 }, status_code: 0, message: 'success' }), /"needClear" is missing/],
        ['live-clean', 'needClear is a string', () => liveCleanAnswer({ needClear: 'no' }), /"needClear" is "no", not true\/false/],
        ['live-clean', 'createDays is a string', () => liveCleanAnswer({ createDays: '12' }), /"createDays" is "12", not an integer/],
    ];
    for (const [section, name, answer, message] of cases) {
        const r = await run(['qianchuan', 'diagnosis', '--only', section], fakeTransport(answer));
        assert.equal(r.code, 1, `${section}: ${name}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, `${section}: ${name}`);
        assert.match(r.err, message, `${section}: ${name}`);
        assert.equal(r.out, '', `${section}: ${name}`);
    }
});

test('qianchuan diagnosis: a platform error keeps its code and words; a login answer is 77; the run stops at the failed section', async () => {
    const fake = fakeTransport((req) => (pathOf(req) === OPTIMIZATION_PATH ? { status_code: 2001, message: '服务器开小差', data: {} } : diagnosisHandler(req)));
    const r = await run(['qianchuan', 'diagnosis'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*status_code 2001 — 服务器开小差/);
    assert.equal(r.out, '');
    assert.deepEqual(fake.sent.map(pathOf), [ACCOUNT_DIAGNOSIS_PATH, OPTIMIZATION_PATH], 'the third section is not tried');
    const login = await run(['qianchuan', 'diagnosis'], fakeTransport(() => ({ status_code: 401, message: '登录失效' })));
    assert.equal(login.code, 77);
});

test('qianchuan diagnosis: usage errors happen before any request and before a transport is made; --raw keeps the answers as sent', async () => {
    for (const argv of [['qianchuan', 'diagnosis', '--only', 'summary'], ['qianchuan', 'diagnosis', '--only', ''], ['qianchuan', 'diagnosis', '--aavid', 'x'], ['qianchuan', 'diagnosis', '--id', PLAN]]) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(fake.sent.length, 0);
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport was made`);
    }
    const help = await run(['qianchuan', 'diagnosis', '--help']);
    assert.match(help.out, /^dy qianchuan diagnosis — .*\(read only\)/);
    assert.match(help.out, /get_summary_info\) is not a diagnosis/);
    assert.match(help.out, /--transport <t>/);
    const fake = fakeTransport(diagnosisHandler);
    const raw = await run(['qianchuan', 'diagnosis', '--raw'], fake);
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().raw.account, JSON.parse(JSON.stringify(diagnosisAnswer())), 'the answer as it went over the wire');
    assert.deepEqual(Object.keys(raw.json().raw), ['account', 'optimization', 'liveClean']);
    assert.equal(raw.json().account, undefined);
});

test('qianchuan diagnosis over HTTP: the same GETs through fetch; an empty 200 is SCHEMA_MISMATCH and one request went out', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const fetch = fakeFetch(({ url }) => diagnosisHandler({ url: url.href }));
    const ok = await runHttp(['qianchuan', 'diagnosis', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [`GET ${ACCOUNT_DIAGNOSIS_PATH}`, `GET ${OPTIMIZATION_PATH}`, `GET ${LIVE_CLEAN_PATH}`]);
    assert.equal(new URL(fetch.calls[1].url).searchParams.get('lowQualityType'), '0');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const r = await runHttp(['qianchuan', 'diagnosis', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'one request, no retry');
});
