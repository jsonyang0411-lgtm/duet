import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import { qcpxText, targetsOf } from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import { BLOCKS, DETAIL, FORM_READS, P2, PLAN, UPDATE, formPlan, fresh, item, makeGo, noSecrets, pageFactory, runAt, updatesOf } from './qianchuan-edit-form-helpers.mjs';

// The write `qianchuan plan-edit-qcpx`: 智能优惠券 on / off through the edit form's whole-plan request. The shared run is tested in
// qianchuan-plan-edit-products.test.mjs; here the QCPX field: its codes, the one key path, the platform's flag, the page's own default that this tool never applies.
// Every id, name and number here is made up.

const NAME = 'plan-edit-qcpx';
const go = makeGo(planEditQcpx, NAME);

test('qcpxText and targetsOf: ACTIVATED 2 is on, DISABLED 1 off, any other code a text no state equals', () => {
    assert.deepEqual([qcpxText(2), qcpxText(1), qcpxText(0)], ['on', 'off', '(unknown: qcpxMode 0)']);
    assert.deepEqual(targetsOf({ id: PLAN, to: 'off' }), { id: PLAN, change: { to: 'off' }, from: null });
    assert.throws(() => targetsOf({ id: PLAN, to: '1' }), /must be "on" or "off"/);
});

test('switch QCPX off for real: QCPXMode 1 is the only difference from the unchanged form; read back off; the page\'s confirmation is said before the send; the restore switches it on', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...FORM_READS, DETAIL, BLOCKS, UPDATE, DETAIL]);
    assert.deepEqual(r.json().bodyDiff.changed, ['orderInfo.adUpdateInfo.QCPXMode']);
    assert.equal(JSON.parse(updatesOf(r)[0].body).orderInfo.adUpdateInfo.QCPXMode, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[PLAN].qcpxMode, 1);
    assert.match(r.err, /确定放弃智能优惠券专属的平台补贴吗/);
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: 'on', from: 'off' }]);
    const back = await go(['--id', PLAN, '--to', 'on', '--execute'], state);
    assert.equal(JSON.parse(updatesOf(back)[0].body).orderInfo.adUpdateInfo.QCPXMode, 2);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    noSecrets(r);
});

test('a code that is neither 1 nor 2 cannot be classified (blocked even when "on" would look like a change); allowQcpx false blocks out of caution; already on needs no write', async () => {
    const odd = await go(['--id', PLAN, '--to', 'on', '--execute'], fresh({ plans: { [PLAN]: formPlan({ qcpxMode: 0 }) } }));
    assert.equal(item(odd).outcome, 'FAILED');
    assert.match(item(odd).detail, /qcpxMode is 0, neither DISABLED \(1\) nor ACTIVATED \(2\)/);
    assert.deepEqual(odd.seen, [DETAIL]);
    const flag = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ plans: { [PLAN]: formPlan({ qcpxAllowed: false }) } }));
    assert.match(item(flag).detail, /operation\.qcpxOperation\.allowQcpx false: 暂不支持智能优惠券.*out of caution/);
    assert.match(item(flag).detail, /the edit form's switch does not read that flag \(the plan drawer's info-bar switch does, for 全店托管 plans\), this tool treats false as a lock out of caution/);
    assert.doesNotMatch(item(flag).detail, /the page never reads that flag/, 'the drawer reads the flag (AdDetailTabs~5 module 303585 @31311): the old sentence was false');
    assert.deepEqual(updatesOf(flag), []);
    const already = await go(['--id', PLAN, '--to', 'on', '--execute'], fresh());
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.seen, [DETAIL]);
});

test('the page\'s own QCPX default (it switches a plan\'s QCPX on every time a browser opens its form until the operator gives it up): never applied; said in the notes of another command\'s request when it would have applied', async () => {
    const products = makeGo(planEditProducts, 'plan-edit-products');
    const on = (over = {}) => fresh({ plans: { [PLAN]: formPlan({ qcpxMode: 1 }) }, abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 1 } }, ...over });
    const r = await products(['--id', PLAN, '--add', P2], on());
    assert.equal(JSON.parse(JSON.stringify(r.json().request.body)).orderInfo.adUpdateInfo.QCPXMode, 1, 'the plan\'s QCPX stays off');
    assert.match(r.json().notes.join('\n'), /turns 智能优惠券 ON by itself every time an operator opens the edit form of a plan whose QCPX is off .*until the operator gives it up in the page's confirmation with 本计划不再默认开启 ticked; the page's global popup queue \(module 58722 `Cn`, remote configuration\) also gates it: this request keeps the plan's QCPX as it is/);
    assert.doesNotMatch(r.json().notes.join('\n'), /first time/, 'not once: every time, until the operator gives it up');
    const offline = await products(['--id', PLAN, '--add', P2], on({ whitelist: { ...fresh().whitelist, qcpx_default_open_offline: true } }));
    assert.doesNotMatch(offline.json().notes.join('\n'), /QCPX switch turns/);
    const qcpx = await go(['--id', PLAN, '--to', 'on'], on());
    assert.doesNotMatch(qcpx.json().notes.join('\n'), /QCPX switch turns/, 'not said by the command that sets QCPX');
    const alreadyOn = await products(['--id', PLAN, '--add', P2], fresh({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 1 } } }));
    assert.doesNotMatch(alreadyOn.json().notes.join('\n'), /QCPX switch turns/, 'a plan whose QCPX is on has nothing to switch on');
    const versionTwo = await products(['--id', PLAN, '--add', P2], on({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 2 } } }));
    assert.doesNotMatch(versionTwo.json().notes.join('\n'), /QCPX switch turns/, 'only version 1 of the configuration');
    // switching QCPX off here is not sticky for the page: said in the command\'s own effects, where the default would apply
    const off = await go(['--id', PLAN, '--to', 'off'], fresh({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 }, qcpx_default_open: { version: 1 } } }));
    assert.match(off.json().platformEffects.join('\n'), /the page's QCPX switch turns 智能优惠券 ON by itself every time .*; so a plan switched off here shows as ON again whenever an operator opens its edit form in the page, and is saved so unless they switch it back/);
    const plainOff = await go(['--id', PLAN, '--to', 'off'], fresh());
    assert.doesNotMatch(plainOff.json().platformEffects.join('\n'), /QCPX switch turns/);
});

test('help: the switch is not locked in edit mode, the confirmation, the platform-funded coupons, the default this tool never applies', async () => {
    const r = await runAt(['--help'], planEditQcpx, NAME, pageFactory(() => ({})));
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(r.out.split('\n')[0], /^dy qianchuan plan-edit-qcpx — switch the 智能优惠券 \(QCPX\) of ONE 推商品 控成本 plan on or off through its edit form \(WRITE: a preview unless --execute\)$/);
    assert.match(flat, /not locked in edit mode/);
    assert.match(flat, /「确定放弃智能优惠券专属的平台补贴吗？」/);
    assert.match(flat, /this tool never does that/);
    assert.match(flat, /operation\.qcpxOperation\.allowQcpx false blocks the plan out of caution \(the page reads that flag only in the plan drawer's info-bar switch for 全店托管 plans, not in the edit form's switch\)/);
    assert.doesNotMatch(flat, /the page never reads that flag/);
    assert.match(flat, /turns QCPX on by itself every time an operator opens the form of a plan whose QCPX is off \(configuration qcpx_default_open version 1, until the operator gives it up in the page's confirmation\)/);
    assert.doesNotMatch(flat, /first time/);
});

test('THE READ-BACK compares every field: a setting nobody asked for that moved (here the day budget) is CHANGED_WITH_SIDE_EFFECT with its path and never its value — the QCPX field\'s own read-back prefix is adDetailInfo.qcpxMode, not the whole plan', async () => {
    const state = fresh({ write: 'sideeffect' });
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 1, r.err);
    assert.equal(state.plans[PLAN].qcpxMode, 1, 'the change that was asked for applied');
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    const rb = r.json().readBack;
    assert.deepEqual(rb.intended, ['adDetailInfo.qcpxMode']);
    assert.deepEqual(rb.unexpected, ['adDetailInfo.budget']);
    assert.equal(rb.unexpectedCount, 1);
    assert.doesNotMatch(JSON.stringify(rb), /45600000/, 'paths only');
    assert.equal(updatesOf(r).length, 1, 'never sent again');
});

test('a long-term plan (the form reads no start or end) whose answer carries none can still have its QCPX switched: the body sends no times and the read-back is clean', async () => {
    const state = fresh({ plans: { [PLAN]: formPlan({ scheduleType: 1, startTime: '', endTime: '' }) } });
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const u = JSON.parse(updatesOf(r)[0].body).orderInfo.adUpdateInfo;
    assert.deepEqual([u.scheduleType, Object.hasOwn(u, 'startTime'), Object.hasOwn(u, 'endTime'), u.QCPXMode], [1, false, false, 1]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().readBack.unexpected, []);
});
