import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import { AAVID, AWEME, CHANNEL, GFVERSION, P1, PLAN, adDetailOf, formPlan, fresh, makeGo, noSecrets, pageFactory, raw, runAt } from './qianchuan-edit-form-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// The read `qianchuan plan-edit-detail`: the edit page's own adDetail request, its answer checked against the real answer's structure, the projection the edit commands
// need with every operation flag. Every id, name and number here is made up.

const NAME = 'plan-edit-detail';
const go = makeGo(planEditDetail, NAME);

test('the request is the edit page\'s: GET adDetail with deliveryScene 2, adId, checkUniPromAuthDowngrade 1, needCanDeliveryVerticalImage 1, then aavid and gfversion — and nothing else is asked', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/creation/v1/ad/adDetail']);
    assert.equal(state.adDetailQueries[0], `?deliveryScene=2&adId=${PLAN}&checkUniPromAuthDowngrade=1&needCanDeliveryVerticalImage=1&aavid=${AAVID}&gfversion=${GFVERSION}`);
    assert.equal(r.factory.sent[0].body, null);
    const res = r.json();
    assert.equal(res.command, NAME);
    assert.deepEqual([res.plan.id, res.plan.budget, res.plan.budgetYuan, res.plan.ecpRoi2Goal, res.plan.qcpxMode, res.plan.aigc, res.plan.starCreative], [PLAN, '30000000', 300, 2.5, 2, 'on', 'off']);
    assert.equal(res.plan.schedule.startTime, '2026-10-10 00:00:00');
    assert.deepEqual(res.products.map((p) => [p.id, p.tags, p.channel]), [[P1, 2, null]]);
    assert.deepEqual(res.creatives, [{ productId: P1, isUserEdit: false, creativeType: 2, hideInAweme: true, materials: { videos: 0, images: 0, titles: 0 } }]);
    assert.deepEqual(res.aweme, { bound: 1 }, 'the 抖音号\'s id is not printed');
    assert.doesNotMatch(r.out, new RegExp(AWEME));
    assert.deepEqual(res.operations.editOperation, { allowed: true, reason: null });
    assert.deepEqual(res.operations.qcpxOperation, { allowed: true, reason: null });
    assert.equal(Object.keys(res.operations).length, 16, 'every operation flag of the answer');
    assert.deepEqual(res.editForm.reasons, []);
    assert.equal(res.editForm.rebuildable, true);
    noSecrets(r);
});

test('editForm says which plans the whole-form commands do not rebuild, judged from the detail alone; a false permission flag carries the platform\'s words, other ids masked', async () => {
    const r = await go(['--id', PLAN], fresh({ plans: { [PLAN]: formPlan({ smartBidType: 7, ecpRoi2Goal: undefined, editable: false, editMsg: `计划审核中 ${AAVID}` }) } }));
    assert.equal(r.code, 0, r.err);
    const f = r.json().editForm;
    assert.equal(f.rebuildable, false);
    assert.match(f.reasons.join(' | '), /not 控成本 \(smartBidType 7\)/);
    assert.match(f.reasons.join(' | '), /cannot be edited \(operation\.editOperation\.editable false: 计划审核中 <digits>\)/);
    assert.equal(r.json().plan.ecpRoi2Goal, null, 'a 放量 plan has no ROI goal: not an error for the read');
    noSecrets(r);
});

test('an answer of another shape is SCHEMA_MISMATCH (exit 1, nothing concluded); a business error is the platform\'s words; a wall is exit 76; --raw keeps the whole answer', async () => {
    const broken = (mutate) => {
        const s = fresh();
        s.detailBroken = (id) => { const j = adDetailOf(id, formPlan()); mutate(j.data); return j; };
        return s;
    };
    for (const [label, mutate] of [
        ['no goodsInfos', (d) => { delete d.goodsInfos; }], ['budget a number with a fraction', (d) => { d.adDetailInfo.budget = 300.5; }],
        ['another plan', (d) => { d.adDetailInfo.id = '1000000000000000009'; }], ['creatives an object', (d) => { d.adDetailInfo.createMultiProductsCreative = {}; }],
    ]) {
        const r = await go(['--id', PLAN], broken(mutate));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
    }
    const unknown = await go(['--id', '1000000000000000077'], fresh());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /计划不存在/);
    const s = fresh();
    s.detailBroken = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    assert.equal((await go(['--id', PLAN], s)).code, 76);
    const rawRun = await go(['--id', PLAN, '--raw'], fresh());
    assert.equal(rawRun.json().raw.data.adDetailInfo.id, PLAN);
});

test('over HTTP (never sampled) the same GET goes through fetch, the same projection comes out; an empty 200 is SCHEMA_MISMATCH with exactly ONE request', async () => {
    const commands = { qianchuan: { [NAME]: planEditDetail } };
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const ok = fakeFetch(({ url }) => adDetailOf(url.searchParams.get('adId'), formPlan()));
    const r = await httpRun(['qianchuan', NAME, '--id', PLAN, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.equal(ok.calls[0].method, 'GET');
    const url = new URL(ok.calls[0].url);
    assert.equal(url.pathname, '/ad/api/creation/v1/ad/adDetail');
    assert.equal(url.search, `?deliveryScene=2&adId=${PLAN}&checkUniPromAuthDowngrade=1&needCanDeliveryVerticalImage=1&aavid=${AAVID}&gfversion=${GFVERSION}`);
    assert.deepEqual([r.json().plan.id, r.json().plan.budgetYuan, r.json().editForm.rebuildable], [PLAN, 300, true]);
    noSecrets(r);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', NAME, '--id', PLAN, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1, 'never retried');
});

test('usage: --id is required and must be digits; nothing is opened before', async () => {
    for (const argv of [[], ['--id', 'x'], ['--id', '0012']]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
    }
    const h = await runAt(['--help'], planEditDetail, NAME, pageFactory(() => ({})));
    assert.match(h.out.split('\n')[0], /^dy qianchuan plan-edit-detail — one plan as its edit form reads it/);
    assert.match(h.out.replace(/\s+/g, ' '), /deliveryScene=2 \(editing\), adId, checkUniPromAuthDowngrade=1 and needCanDeliveryVerticalImage=1/);
    assert.match(h.out.replace(/\s+/g, ' '), /a 全店托管 plan \(adDetailInfo\.uniPromShopId set: "请求失败，管理全店托管请前往投放管理页面"\) and a name, a day budget or an ROI goal its own validators reject/);
});

test('editForm also says what the edit page itself would refuse: a 全店托管 plan (uniPromShopId), a name, a day budget or an ROI goal its validators reject — without printing the values', async () => {
    const shop = fresh({ plans: { [PLAN]: formPlan({ extraInfo: { uniPromShopId: '7000000000000000001' } }) } });
    const r = await go(['--id', PLAN], shop);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().editForm.rebuildable, false);
    assert.match(r.json().editForm.reasons.join(' | '), /全店托管 plan \(adDetailInfo\.uniPromShopId is set\).*请求失败，管理全店托管请前往投放管理页面/);
    assert.doesNotMatch(r.out, /7000000000000000001/);
    const bad = await go(['--id', PLAN], fresh({ plans: { [PLAN]: formPlan({ name: '', budget: '29900000', ecpRoi2Goal: 0.005 }) } }));
    const reasons = bad.json().editForm.reasons.join(' | ');
    assert.match(reasons, /plan's name.*请输入计划名称/);
    assert.match(reasons, /day budget.*预算不少于300元，不超过999,999,999.99元，请正确输入/);
    assert.match(reasons, /ROI goal.*支持范围：0.01 ~ 10,000，最多两位小数/);
    assert.doesNotMatch(reasons, /29900000|299|0\.005/, 'the reasons name the page\'s words, not the plan\'s values');
    assert.equal(bad.json().editForm.rebuildable, false);
});

test('a product channel is shown as its keys (never its values); a long-term plan without start and end reads fine; a time no date can show is SCHEMA_MISMATCH, not a crash', async () => {
    const r = await go(['--id', PLAN], fresh({ plans: { [PLAN]: formPlan({ goodsChannel: { [P1]: CHANNEL }, scheduleType: 1, startTime: '', endTime: '' }) } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().products[0].channel, { keys: ['channelId', 'channelType'] });
    assert.doesNotMatch(r.out, new RegExp(CHANNEL.channelId));
    assert.deepEqual([r.json().plan.schedule.scheduleType, r.json().plan.schedule.startTime, r.json().plan.schedule.endTime], [1, null, null]);
    assert.equal(r.json().editForm.rebuildable, true);
    for (const over of [{ modifyTime: '99999999999999' }, { endTime: '99999999999999' }]) {
        const bad = await go(['--id', PLAN], fresh({ plans: { [PLAN]: formPlan(over) } }));
        assert.equal(bad.code, 1, JSON.stringify(over));
        assert.match(bad.err, /SCHEMA_MISMATCH.*no date can show/, JSON.stringify(over));
        assert.doesNotMatch(bad.err, /INTERNAL|Invalid time value/, JSON.stringify(over));
    }
});
