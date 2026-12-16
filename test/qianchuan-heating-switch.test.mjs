import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as heatingSwitch from '../src/commands/qianchuan/heating-switch.mjs';
import { OFF, ON, OPT_ENABLE, OPT_PAUSE, heatingSwitchBody } from '../src/commands/qianchuan/heating-switch.mjs';
import { HEATING_PATHS } from '../src/commands/qianchuan/heating-common.mjs';
import { assertSignedPost } from './qianchuan-plan-helpers.mjs';
import {
    AAVID, AD_CUSTOM, AD_DELETED, AD_MISSING, AD_OTHER_SCENE, AD_PAUSED, IDENTITY_PATH, OTHER_SHOP, SHOP,
    assertNoSecrets, fakeHeatingPlan, freshHeating, get, itemOf, makeHeatingGo, post, writesOf,
} from './qianchuan-heating-helpers.mjs';

const go = makeHeatingGo(heatingSwitch, 'heating-switch');
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];

test('help header and body builder match repository contract and wire captures', () => {
    assert.match(heatingSwitch.help.split('\n')[0], /^dy qianchuan heating-switch — .+ \(WRITE: a preview unless --execute\)$/);
    assert.equal(Object.hasOwn(heatingSwitch.options, 'fields'), false);
    assert.equal(Object.hasOwn(heatingSwitch.options, 'format'), false);
    assert.equal(
        JSON.stringify(heatingSwitchBody(AD_CUSTOM, OFF, AAVID)),
        `{"objects":[{"objectID":"${AD_CUSTOM}","type":1}],"optType":${OPT_PAUSE},"aavid":"${AAVID}"}`,
    );
    assert.equal(
        JSON.stringify(heatingSwitchBody(AD_PAUSED, ON, AAVID)),
        `{"objects":[{"objectID":"${AD_PAUSED}","type":1}],"optType":${OPT_ENABLE},"aavid":"${AAVID}"}`,
    );
    assert.throws(() => heatingSwitchBody('abc', OFF, AAVID), /adId/);
    assert.throws(() => heatingSwitchBody(AD_CUSTOM, 'stop', AAVID), /to must be/);
});

test('usage errors fail with exit 2 before transport is made', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', AD_CUSTOM], /--to is required/],
        [['--id', AD_CUSTOM, '--to', 'pause'], /--to is required/],
        [['--id', `${AD_CUSTOM},${AD_PAUSED}`, '--to', 'off'], /at most 1|one/i],
        [['--id', AD_CUSTOM, '--to', 'off', '--aavid', 'bad'], /--aavid must be digits/],
        [['--id', AD_CUSTOM, '--to', 'off', '--transport', 'http'], /--transport http is not available/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshHeating(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('preview reads only, sends zero writes, and masks aavid in printed request', async () => {
    const state = freshHeating();
    const r = await go(['--id', AD_CUSTOM, '--to', 'off'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [post(HEATING_PATHS.list)]);
    assert.equal(writesOf(r).length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.equal(itemOf(r).outcome, 'PREVIEW');
    assert.deepEqual(res.request, {
        method: 'POST',
        path: HEATING_PATHS.operation,
        query: { aavid: '<digits>', gfversion: '1.0.0.1' },
        body: { objects: [{ objectID: AD_CUSTOM, type: 1 }], optType: 2, aavid: '<digits>' },
    });
    assertNoSecrets(r);
});

test('execute pauses (optType 2) and reopens (optType 1) with patient read-back → VERIFIED_SUCCESS', async () => {
    const state = freshHeating({ writeMode: 'delay2' });
    const rOff = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], state);
    assert.equal(rOff.code, 0, rOff.err);
    assert.deepEqual(rOff.seen, [
        get(IDENTITY_PATH), post(HEATING_PATHS.list), post(HEATING_PATHS.operation), post(HEATING_PATHS.list), post(HEATING_PATHS.list),
    ]);
    const [writeOff] = writesOf(rOff);
    assert.equal(writeOff.body, `{"objects":[{"objectID":"${AD_CUSTOM}","type":1}],"optType":2,"aavid":"${AAVID}"}`);
    assertSignedPost(writeOff);
    assert.equal(itemOf(rOff).outcome, 'VERIFIED_SUCCESS');
    assert.equal(rOff.json().readBack.reads, 2);
    assert.equal(rOff.json().restore[0].to, 'on');
    assertNoSecrets(rOff);

    const state2 = freshHeating();
    const rOn = await go(['--id', AD_PAUSED, '--to', 'on', ...EXEC], state2);
    assert.equal(rOn.code, 0, rOn.err);
    const [writeOn] = writesOf(rOn);
    assert.equal(writeOn.body, `{"objects":[{"objectID":"${AD_PAUSED}","type":1}],"optType":1,"aavid":"${AAVID}"}`);
    assert.equal(itemOf(rOn).outcome, 'VERIFIED_SUCCESS');
    assert.equal(itemOf(rOn).observedValue, 'on');
});

test('already in desired state returns NO_CHANGE_NEEDED and sends nothing', async () => {
    const r = await go(['--id', AD_PAUSED, '--to', 'off', ...EXEC], freshHeating());
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 0);
    assert.equal(itemOf(r).outcome, 'NO_CHANGE_NEEDED');
});

test('blocks missing, deleted, non-heating and locked plans without writing', async () => {
    const base = freshHeating();
    base.plans.push(
        fakeHeatingPlan(AD_DELETED, { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' }),
        fakeHeatingPlan(AD_OTHER_SCENE, { externalAction: 169, campaignInfo: { id: '1900000000000000199', campaignScene: 0, name: '非加热' } }),
    );
    const locked = freshHeating();
    locked.plans[0].operation.optStatusOperation = { editable: false, msg: '计划审核中暂不可操作' };

    for (const [label, id, to, st, pattern] of [
        ['not found', AD_MISSING, 'off', base, /not found/],
        ['deleted', AD_DELETED, 'on', base, /deleted/],
        ['non-heating', AD_OTHER_SCENE, 'off', base, /not a 品牌竞价 · 直播加热/],
        ['locked', AD_CUSTOM, 'off', locked, /disables switching/],
    ]) {
        const r = await go(['--id', id, '--to', to, ...EXEC], st);
        assert.equal(r.code, 1, label);
        assert.equal(writesOf(r).length, 0, label);
        assert.equal(itemOf(r).outcome, 'FAILED', label);
        assert.match(itemOf(r).detail, pattern, label);
    }
});

test('handles platform refusal, flag:false, ignored write, lost connection, side effect, wall(76), login(77), identity(79)', async () => {
    const rRefuse = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], freshHeating({ writeMode: 'refuse' }));
    assert.equal(rRefuse.code, 1);
    assert.equal(writesOf(rRefuse).length, 1);
    assert.equal(itemOf(rRefuse).outcome, 'FAILED');
    assert.equal(rRefuse.waits.length, 0, 'no patient waits after refusal');

    const rFlag = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], freshHeating({ writeMode: 'flagFalse' }));
    assert.equal(rFlag.code, 1);
    assert.equal(itemOf(rFlag).outcome, 'FAILED');
    assert.match(itemOf(rFlag).detail, /计划状态不允许操作/);
    assert.equal(rFlag.waits.length, 0, 'no patient waits after flag:false refusal');

    const rIgnore = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], freshHeating({ writeMode: 'ignore' }));
    assert.equal(rIgnore.code, 1);
    assert.equal(itemOf(rIgnore).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(rIgnore.waits.length, 3);

    const rLost = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], freshHeating({ writeMode: 'lost' }));
    assert.equal(rLost.code, 1);
    assert.equal(itemOf(rLost).outcome, 'INDETERMINATE');

    const rSide = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], freshHeating({ writeMode: 'sideEffect' }));
    assert.equal(rSide.code, 1);
    assert.equal(itemOf(rSide).outcome, 'CHANGED_WITH_SIDE_EFFECT');

    const rWall = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], freshHeating({ writeMode: 'wall' }));
    assert.equal(rWall.code, 76);

    const rLogin = await go(['--id', AD_CUSTOM, '--to', 'off', ...EXEC], freshHeating({ writeMode: 'login' }));
    assert.equal(rLogin.code, 77);

    const rId = await go(['--id', AD_CUSTOM, '--to', 'off', '--execute', '--expect-shop-id', OTHER_SHOP], freshHeating());
    assert.equal(rId.code, 79);
    assert.equal(writesOf(rId).length, 0);
});

test('P2-7: --from re-reads the switch right before sending: a match writes once, a mismatch is STATE_CONFLICT with zero writes, a bad value is a usage error', async () => {
    const bad = await go(['--id', AD_CUSTOM, '--to', 'off', '--from', 'paused'], freshHeating(), { expectMade: 0 });
    assert.equal(bad.code, 2);
    assert.match(bad.err, /--from must be on or off/);
    assert.deepEqual(bad.seen, []);

    const conflict = await go(['--id', AD_CUSTOM, '--to', 'off', '--from', 'off', ...EXEC], freshHeating());
    assert.equal(conflict.code, 1);
    assert.equal(writesOf(conflict).length, 0);
    assert.equal(itemOf(conflict).outcome, 'STATE_CONFLICT');

    const okRun = await go(['--id', AD_CUSTOM, '--to', 'off', '--from', 'on', ...EXEC], freshHeating());
    assert.equal(okRun.code, 0, okRun.err);
    assert.equal(writesOf(okRun).length, 1);
    assert.equal(itemOf(okRun).outcome, 'VERIFIED_SUCCESS');
});

test('P2-7: a 系统暂停 plan (adOptType 4) is BLOCKED in both directions and says why', async () => {
    for (const to of ['on', 'off']) {
        const st = freshHeating();
        st.plans[0].adOptType = 4;
        st.plans[0].adDeliveryType = 52;
        const r = await go(['--id', AD_CUSTOM, '--to', to, ...EXEC], st);
        assert.equal(r.code, 1, to);
        assert.equal(writesOf(r).length, 0, to);
        assert.match(itemOf(r).detail, /adOptType 4 is 系统暂停/, to);
    }
});

test('P2-7: --from is checked again by a read right before sending: a plan switched off between the preview read and the send is STATE_CONFLICT with zero writes', async () => {
    const st = freshHeating();
    // 第一次读（写前）读到开着；第二次读（发送前的重读）之前，平台上它被别人暂停了
    st.delayReadsLeft = 1;
    st.pendingMutations.push(() => {
        const p = st.plans.find((x) => x.id === AD_CUSTOM);
        p.adOptType = 1; p.adDeliveryType = 5; p.adDeliveryName = '已暂停';
    });
    const r = await go(['--id', AD_CUSTOM, '--to', 'off', '--from', 'on', ...EXEC], st);
    assert.equal(r.code, 1);
    assert.equal(writesOf(r).length, 0);
    assert.equal(itemOf(r).outcome, 'STATE_CONFLICT');
    assert.equal(r.seen.filter((s) => s === post(HEATING_PATHS.list)).length, 2, 'read once to plan, once more right before sending');
});
