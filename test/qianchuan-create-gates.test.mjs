import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as product from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import * as live from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import { readSubmitGates, submitGateRefusal } from '../src/commands/qianchuan/create-reads.mjs';
import { SITES } from '../src/sites.mjs';
import { AAVID, AWEME, P, flags, fresh, makeGo, pageFactory, platform, runCommand, writesOf } from './qianchuan-create-helpers.mjs';

const go = makeGo(product, 'plan-create-uni-product');
const goLive = makeGo(live, 'plan-create-uni-live');
const liveFlags = ['--aweme', AWEME, '--budget', '300.5', '--roi', '2.5', '--qcpx', 'off'];

test('create checks the captured shop limit and risk queries in preview and again before its only write', async () => {
    const r = await go([...flags(), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 1);
    const gates = r.factory.sent.filter((s) => [P.shopLimitStatus, P.riskDefense].includes(s.path));
    assert.deepEqual(gates.map((s) => s.path), [P.shopLimitStatus, P.riskDefense, P.shopLimitStatus, P.riskDefense]);
    for (const s of gates) {
        assert.equal(s.method, 'GET');
        assert.equal(s.query.aavid, AAVID);
        if (s.path === P.riskDefense) assert.deepEqual([s.query.event, s.query.advInfo], ['order_create', '']);
    }
});

test('ShopForbid blocks product creation with the platform reason; retail and internal account follow the page exceptions', async () => {
    for (const execute of [false, true]) {
        const r = await go([...flags(), ...(execute ? ['--execute'] : [])], fresh({ shopLimitStatus: { shopLimitStatus: 2, reason: '测试店铺限制' } }));
        assert.deepEqual(writesOf(r), []);
        assert.ok(r.json().blocked.includes('测试店铺限制'));
        assert.equal(r.code, execute ? 1 : 0);
    }
    const retail = await go([...flags(), '--execute'], fresh({ accountInfo: { isDouyinRetail: true }, shopLimitStatus: { shopLimitStatus: 2 } }));
    assert.equal(retail.code, 0, retail.err);
    const internal = await go([...flags(), '--execute'], fresh({ accountInfo: { advertiserRole: 104 } }));
    assert.equal(internal.code, 0, internal.err);
    assert.ok(!internal.seen.includes(`GET ${P.shopLimitStatus}`));
});

test('risk rejection stops either create command at 76, with or without display text, without any write or later read', async () => {
    for (const [run, argv] of [[go, flags()], [goLive, liveFlags]]) {
        for (const message of [undefined, '测试风控拒绝']) {
            const r = await run([...argv, '--execute'], fresh({ riskDecision: { decision: { reject: true, rejectShowMsg: message } } }));
            assert.equal(r.code, 76, r.err);
            assert.deepEqual(writesOf(r), []);
            assert.equal(r.seen.at(-1), `GET ${P.riskDefense}`);
        }
    }
});

test('live creation asks risk but never the product shop limit', async () => {
    const r = await goLive([...liveFlags, '--execute'], fresh({ shopLimitStatus: { shopLimitStatus: 2 } }));
    assert.equal(r.code, 0, r.err);
    assert.ok(!r.seen.includes(`GET ${P.shopLimitStatus}`));
    assert.equal(r.seen.filter((s) => s === `GET ${P.riskDefense}`).length, 2);
});

test('a gate changing between preview reads and send stops creation without retry', async () => {
    const state = fresh();
    let calls = 0;
    const defaultHandler = platform(state);
    const factory = pageFactory(async (req) => {
        if (req.url.pathname === P.riskDefense && ++calls === 2) return { status_code: 0, data: { decision: { reject: true } } };
        return defaultHandler(req);
    });
    const r = await runCommand([...flags(), '--execute'], product, 'plan-create-uni-product', factory);
    assert.equal(r.code, 76, r.err);
    assert.equal(factory.sent.filter((r) => r.path === P.create).length, 0);
    assert.equal(calls, 2);
});

test('malformed gate answers fail closed and the helper rejects an unknown page', async () => {
    for (const [field, value] of [['shopLimitStatus', {}], ['riskDecision', { decision: { reject: 'false' } }]]) {
        const r = await go([...flags(), '--execute'], fresh({ [field]: value }));
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /SCHEMA_MISMATCH/);
        assert.deepEqual(writesOf(r), []);
    }
    const t = pageFactory(platform(fresh())).make(SITES.qianchuan);
    await assert.rejects(readSubmitGates(t, { aavid: AAVID }, { page: 'typo', facts: {} }), /page must/);
    assert.equal(submitGateRefusal({ shopLimit: { asked: true, shopLimitStatus: 3 } }, {}), null, 'only the page-evidenced ShopForbid state is treated as this restriction');
});
