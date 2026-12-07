import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatingBid from '../src/commands/qianchuan/heating-bid.mjs';
import { heatingBidBody } from '../src/commands/qianchuan/heating-bid.mjs';
import { HEATING_PATHS } from '../src/commands/qianchuan/heating-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, AD_CUSTOM, AD_DELETED, AD_MISSING, AD_NOBID, AD_OTHER_SCENE, IDENTITY_PATH, OTHER_SHOP, SHOP,
    assertNoSecrets, fakeHeatingPlan, freshHeating, get, itemOf, makeHeatingGo, post, writesOf,
} from './qianchuan-heating-helpers.mjs';

const go = makeHeatingGo(heatingBid, 'heating-bid');
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];

test('help states 2x/day platform rule and body builder matches 190-heating-bid-2.68.json verbatim', () => {
    assert.match(heatingBid.help.split('\n')[0], /^dy qianchuan heating-bid — .+ \(WRITE: a preview unless --execute\)$/);
    assert.match(heatingBid.help, /一天最多修改 2 次/);
    assert.equal(Object.hasOwn(heatingBid.options, 'fields'), false);
    assert.equal(Object.hasOwn(heatingBid.options, 'format'), false);
    assert.equal(
        JSON.stringify(heatingBidBody(AD_CUSTOM, 268000, AAVID)),
        `{"updateBidInfos":[{"id":"${AD_CUSTOM}","value":268000}],"bidLevelMap":{},"aavid":"${AAVID}"}`,
    );
    assert.throws(() => heatingBidBody(AD_CUSTOM, 5000, AAVID), /0\.1 to 10000/);
    assert.throws(() => heatingBidBody('bad', 268000, AAVID), /adId/);
});

test('usage errors fail with exit 2 before transport is made', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', AD_CUSTOM], /--to is required/],
        [['--id', AD_CUSTOM, '--to', '0.05'], /below 0\.1/],
        [['--id', AD_CUSTOM, '--to', '10001'], /above 10000/],
        [['--id', AD_CUSTOM, '--to', '2.681'], /decimal/i],
        [['--id', AD_CUSTOM, '--to', '2.68', '--aavid', 'abc'], /--aavid must be digits/],
        [['--id', AD_CUSTOM, '--to', '2.68', '--transport', 'http'], /--transport http is not available/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeating(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('preview prints exact yuan×100000 request, emits 2x/day rule warning, and sends zero writes', async () => {
    const r = await go(['--id', AD_CUSTOM, '--to', '2.68'], freshHeating());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [post(HEATING_PATHS.list)]);
    assert.equal(writesOf(r).length, 0);
    assert.match(r.err, /一天最多修改 2 次/);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.requested.value, 268000);
    assert.match(res.platformRule, /一天最多修改 2 次/);
    assert.deepEqual(res.request, {
        method: 'POST',
        path: HEATING_PATHS.bid,
        query: { aavid: '<digits>', gfversion: '1.0.0.1' },
        body: { updateBidInfos: [{ id: AD_CUSTOM, value: 268000 }], bidLevelMap: {}, aavid: '<digits>' },
    });
    assertNoSecrets(r);
});

test('execute updates bid with exact 190 capture body and patient read-back → VERIFIED_SUCCESS + restore', async () => {
    const state = freshHeating({ writeMode: 'delay2' });
    const r = await go(['--id', AD_CUSTOM, '--to', '2.68', '--from', '1.34', ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        get(IDENTITY_PATH), post(HEATING_PATHS.list), post(HEATING_PATHS.list), post(HEATING_PATHS.bid), post(HEATING_PATHS.list), post(HEATING_PATHS.list),
    ]);
    const [write] = writesOf(r);
    assert.equal(write.body, `{"updateBidInfos":[{"id":"${AD_CUSTOM}","value":268000}],"bidLevelMap":{},"aavid":"${AAVID}"}`);
    assertSignedPost(write);
    assert.equal(itemOf(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(itemOf(r).observedValue, '2.68');
    assert.deepEqual(r.json().restore, [{ targetId: AD_CUSTOM, to: '1.34', from: '2.68' }]);
    assertNoSecrets(r);
});

test('--from mismatch stops with STATE_CONFLICT and sends zero writes', async () => {
    const r = await go(['--id', AD_CUSTOM, '--to', '2.68', '--from', '2.00', ...EXEC], freshHeating());
    assert.equal(r.code, 1);
    assert.equal(writesOf(r).length, 0);
    assert.equal(itemOf(r).outcome, 'STATE_CONFLICT');
});

test('already at target bid returns NO_CHANGE_NEEDED', async () => {
    const r = await go(['--id', AD_CUSTOM, '--to', '1.34', ...EXEC], freshHeating());
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 0);
    assert.equal(itemOf(r).outcome, 'NO_CHANGE_NEEDED');
});

test('blocks nobid plan, bid > budget, locked bidEditOperation, deleted, missing and non-heating plans', async () => {
    const base = freshHeating();
    base.plans.push(
        fakeHeatingPlan(AD_DELETED, { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' }),
        fakeHeatingPlan(AD_OTHER_SCENE, { externalAction: 169, campaignInfo: { id: '1900000000000000199', campaignScene: 0, name: '非加热' } }),
    );
    const locked = freshHeating();
    locked.plans[0].operation.bidEditOperation = { editable: false, msg: '今日修改出价已满2次' };

    for (const [label, id, to, st, pattern] of [
        ['nobid', AD_NOBID, '2.68', base, /放量投放无法设置出价/],
        ['bid > budget', AD_CUSTOM, '600', base, /出价不能高于日预算/],
        ['locked', AD_CUSTOM, '2.68', locked, /今日修改出价已满2次/],
        ['deleted', AD_DELETED, '2.68', base, /deleted/],
        ['missing', AD_MISSING, '2.68', base, /not found/],
        ['non-heating', AD_OTHER_SCENE, '2.68', base, /not a 品牌竞价 · 直播加热/],
    ]) {
        const r = await go(['--id', id, '--to', to, ...EXEC], st);
        assert.equal(r.code, 1, label);
        assert.equal(writesOf(r).length, 0, label);
        assert.equal(itemOf(r).outcome, 'FAILED', label);
        assert.match(itemOf(r).detail, pattern, label);
    }
});

test('handles flag:false refusal, platform error, ignored, lost, side-effect, wall(76), login(77), identity(79)', async () => {
    const rFlag = await go(['--id', AD_CUSTOM, '--to', '2.68', ...EXEC], freshHeating({ writeMode: 'flagFalse' }));
    assert.equal(rFlag.code, 1);
    assert.equal(itemOf(rFlag).outcome, 'FAILED');
    assert.match(itemOf(rFlag).detail, /今日修改出价次数已达上限/);
    assert.equal(rFlag.waits.length, 0);

    const rRefuse = await go(['--id', AD_CUSTOM, '--to', '2.68', ...EXEC], freshHeating({ writeMode: 'refuse' }));
    assert.equal(rRefuse.code, 1);
    assert.equal(itemOf(rRefuse).outcome, 'FAILED');

    const rIgnore = await go(['--id', AD_CUSTOM, '--to', '2.68', ...EXEC], freshHeating({ writeMode: 'ignore' }));
    assert.equal(rIgnore.code, 1);
    assert.equal(itemOf(rIgnore).outcome, 'ACCEPTED_UNVERIFIED');

    const rLost = await go(['--id', AD_CUSTOM, '--to', '2.68', ...EXEC], freshHeating({ writeMode: 'lost' }));
    assert.equal(rLost.code, 1);
    assert.equal(itemOf(rLost).outcome, 'INDETERMINATE');

    const rSide = await go(['--id', AD_CUSTOM, '--to', '2.68', ...EXEC], freshHeating({ writeMode: 'sideEffect' }));
    assert.equal(rSide.code, 1);
    assert.equal(itemOf(rSide).outcome, 'CHANGED_WITH_SIDE_EFFECT');

    const rWall = await go(['--id', AD_CUSTOM, '--to', '2.68', ...EXEC], freshHeating({ writeMode: 'wall' }));
    assert.equal(rWall.code, 76);

    const rLogin = await go(['--id', AD_CUSTOM, '--to', '2.68', ...EXEC], freshHeating({ writeMode: 'login' }));
    assert.equal(rLogin.code, 77);

    const rId = await go(['--id', AD_CUSTOM, '--to', '2.68', '--execute', '--expect-shop-id', OTHER_SHOP], freshHeating());
    assert.equal(rId.code, 79);
    assert.equal(writesOf(rId).length, 0);
});
