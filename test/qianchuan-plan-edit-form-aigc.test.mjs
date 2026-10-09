import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import { aigcSwitchLock, targetsOf } from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import {
    AAVID, BLOCKS, DETAIL, FORM_READS, GFVERSION, P, P2, PLAN, UPDATE, awemeInfo, formPlan, fresh, item, makeGo, noSecrets, pageFactory, runAt, updatesOf,
} from './qianchuan-edit-form-helpers.mjs';

// The write `qianchuan plan-edit-form-aigc`: AIGC动态创意 off (or on) through the edit form's whole-plan request. The shared run is tested in
// qianchuan-plan-edit-products.test.mjs; here what is the AIGC field's: the one key path that differs, the switch's visibility and locks, the platform's flag,
// the form switching it off by itself. Every id, name and number here is made up.

const NAME = 'plan-edit-form-aigc';
const go = makeGo(planEditFormAigc, NAME);

test('targetsOf: on or off, from the flags or an agreement; anything else is a usage error', () => {
    assert.deepEqual(targetsOf({ id: PLAN, to: 'off', from: 'on' }), { id: PLAN, change: { to: 'off' }, from: 'on' });
    for (const [opts, words] of [[{ id: PLAN }, /--to is required/], [{ to: 'off' }, /--id is required/], [{ id: PLAN, to: 'OFF' }, /must be "on" or "off"/],
        [{ id: PLAN, to: 'off', from: 'maybe' }, /--from must be/], [{ id: PLAN, to: '__proto__' }, /must be "on" or "off"/]]) assert.throws(() => targetsOf(opts), words);
});

test('aigcSwitchLock: the form locks its AIGC switch for a cooperator, a 政媒号 and an alliance talent that is neither 官方 nor 自运营 — the page\'s words', () => {
    assert.equal(aigcSwitchLock(awemeInfo()), null);
    assert.equal(aigcSwitchLock(awemeInfo({ authTypes: [1], highestAuthType: 5 })), null, 'a 官方 account that creates aweme');
    assert.equal(aigcSwitchLock(awemeInfo({ authTypes: [3] })), '合作达人抖音号不支持启用AIGC动态创意');
    assert.equal(aigcSwitchLock(awemeInfo({ authTypes: [2, 4] })), '合作达人抖音号不支持启用AIGC动态创意');
    assert.equal(aigcSwitchLock(awemeInfo({ authTypes: [1], highestAuthType: 2 })), '政媒号暂不支持启用AIGC动态创意');
    assert.equal(aigcSwitchLock(awemeInfo({ authTypes: [5], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })), '联盟达人抖音号不支持启用AIGC动态创意');
    assert.equal(aigcSwitchLock(awemeInfo({ authTypes: [2], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })), null, '自运营 and alliance: allowed');
});

test('turn AIGC off for real: the body differs from the unchanged form ONLY at enableAigcCreative; read back as off; the restore turns it on again through the same form', async () => {
    const state = fresh();
    const preview = await go(['--id', PLAN, '--to', 'off'], state);
    assert.equal(preview.code, 0, preview.err);
    assert.deepEqual(preview.json().bodyDiff.changed, ['orderInfo.adUpdateInfo.enableAigcCreative']);
    assert.deepEqual([item(preview).currentValue, item(preview).desiredValue], ['on', 'off']);
    assert.deepEqual(preview.seen, FORM_READS);
    const r = await go(['--id', PLAN, '--to', 'off', '--from', 'on', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...FORM_READS, DETAIL, DETAIL, BLOCKS, UPDATE, DETAIL]);
    const body = JSON.parse(updatesOf(r)[0].body);
    assert.equal(body.orderInfo.adUpdateInfo.enableAigcCreative, false);
    assert.deepEqual(updatesOf(r)[0].query, { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[PLAN].aigc, false);
    assert.deepEqual(r.json().readBack.intended, ['adDetailInfo.autoManageCmd.enableAigcCreative']);
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: 'on', from: 'off' }]);
    // everything else the form sends is what the plan holds: the same body as the unchanged form but for the one key
    const unchanged = JSON.parse(JSON.stringify(preview.json().request.body));
    assert.equal(unchanged.orderInfo.adUpdateInfo.enableAigcCreative, false, 'the preview shows the request with the change');
    const back = await go(['--id', PLAN, '--to', 'on', '--from', 'off', '--execute'], state);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[PLAN].aigc, true);
    assert.match(r.json().platformEffects.join('\n'), /stops the platform from generating AIGC creatives/);
    noSecrets(r);
});

test('already off needs no write and reads only the plan; the form\'s AIGC switch hidden, locked, or the platform\'s flag false: FAILED with nothing sent', async () => {
    const already = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ plans: { [PLAN]: formPlan({ aigc: false }) } }));
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.seen, [DETAIL]);
    const hidden = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ abParams: {} }));
    assert.equal(item(hidden).outcome, 'FAILED');
    assert.match(item(hidden).detail, /shows no AIGC switch on this account .*qianchuan-product-roi2-aigc-default-open is not version 1/);
    assert.deepEqual(updatesOf(hidden), []);
    const v2 = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 2 } } }));
    assert.match(item(v2).detail, /shows no AIGC switch on this account/, 'only version 1 shows the switch');
    const cooperator = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ aweme: awemeInfo({ authTypes: [3] }) }));
    assert.match(item(cooperator).detail, /合作达人抖音号不支持启用AIGC动态创意/);
    assert.deepEqual(updatesOf(cooperator), []);
    const flag = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ plans: { [PLAN]: formPlan({ aigcEditable: false }) } }));
    assert.match(item(flag).detail, /operation\.aigcCreativeEditOperation\.editable false: 暂不支持AIGC.*out of caution/);
    assert.match(item(flag).detail, /the edit form does not read that flag \(the plan drawer's info-bar switch does, for 全店托管 plans\), this tool treats false as a lock out of caution/);
    assert.doesNotMatch(item(flag).detail, /the page never reads that flag/, 'the drawer reads the flag (AdDetailTabs~5 @5865): the old sentence was false');
    assert.deepEqual(updatesOf(flag), []);
});

test('the form would switch AIGC off BY ITSELF (the pre-check says the 抖音号\'s authorization type changed): even --to off is refused, because the unchanged form is not the plan', async () => {
    const r = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } }));
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /would itself change what the plan holds — autoManageCmd\.enableAigcCreative/);
    assert.deepEqual(updatesOf(r), []);
    assert.equal(r.json().reads.preCheck.authTypeChanged, true);
    // the same pre-check on a plan whose AIGC is off changes nothing: turning it on is a plain write
    const on = await go(['--id', PLAN, '--to', 'on', '--execute'], fresh({ plans: { [PLAN]: formPlan({ aigc: false }) }, preCheck: { availableType: 1, authTypeChange: { hasChanged: true } } }));
    assert.equal(item(on).outcome, 'VERIFIED_SUCCESS');
    // a pre-check whose authTypeChange is of another shape is not read as "no change"
    const garbled = await go(['--id', PLAN, '--to', 'off', '--execute'], fresh({ preCheck: { availableType: 1, authTypeChange: { hasChanged: 'yes' } } }));
    assert.notEqual(garbled.code, 0);
    assert.match(garbled.err, /SCHEMA_MISMATCH.*authTypeChange\.hasChanged/);
    assert.deepEqual(updatesOf(garbled), []);
});

test('usage errors before anything is opened; the agreement; help', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: PLAN, to: 'off', from: 'on' }] }));
    for (const argv of [[], ['--id', PLAN], ['--id', PLAN, '--to', 'no'], ['--id', PLAN, '--to', 'off', '--transport', 'http'], ['--agreement', file, '--to', 'off']]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.factory.sent, []);
    }
    const agreed = await go(['--agreement', file, '--execute'], fresh());
    assert.equal(item(agreed).outcome, 'VERIFIED_SUCCESS');
    const h = await runAt(['--help'], planEditFormAigc, NAME, pageFactory(() => ({})));
    const flat = h.out.replace(/\s+/g, ' ');
    assert.match(h.out.split('\n')[0], /^dy qianchuan plan-edit-form-aigc — turn the AIGC dynamic creative of ONE 推商品 控成本 plan off or on through its edit form \(WRITE: a preview unless --execute\)$/);
    assert.match(flat, /only at orderInfo\.adUpdateInfo\.enableAigcCreative/);
    assert.match(flat, /qianchuan-product-roi2-aigc-default-open is version 1/);
    assert.match(flat, /plan-edit-aigc, the banner card's request, only turns it on/);
    assert.match(flat, /operation\.aigcCreativeEditOperation\.editable false blocks it out of caution \(the edit form does not read that flag; the plan drawer's info-bar switch does, for 全店托管 plans\)/);
    assert.doesNotMatch(flat, /the page never reads that flag/);
    assert.match(flat, /turns AIGC on by itself every time an operator opens the form of a plan whose AIGC is off \(until the operator gives it up in the page's confirmation\)/);
    assert.ok(updatesOf(agreed)[0].path === P.update);
});

test('the page\'s own AIGC default (it switches AIGC on every time the form of a plan with AIGC off opens, until the operator gives it up): never applied; said in the notes of another command\'s request, and in this command\'s own effects when it turns AIGC off', async () => {
    const products = makeGo(planEditProducts, 'plan-edit-products');
    const off = (over = {}) => fresh({ plans: { [PLAN]: formPlan({ aigc: false }) }, ...over });
    const notes = async (state) => (await products(['--id', PLAN, '--add', P2], state)).json().notes.join('\n');
    assert.match(await notes(off()), /turns AIGC动态创意 ON by itself every time an operator opens the edit form of a plan whose AIGC is off .*已打开AIGC动态创意开关，保存计划后启用.*近30天本计划不再开启 ticked; the page's global popup queue \(module 58722 `Cn`, remote configuration\) also gates it: this request keeps the plan's AIGC as it is/);
    // not said: the switch is not shown on the account, it is locked for the 抖音号, the plan has AIGC on, or the command is the one that sets AIGC
    assert.doesNotMatch(await notes(off({ abParams: {} })), /AIGC switch turns/);
    assert.doesNotMatch(await notes(off({ aweme: awemeInfo({ authTypes: [3] }) })), /AIGC switch turns/);
    assert.doesNotMatch(await notes(fresh()), /AIGC switch turns/);
    assert.doesNotMatch((await go(['--id', PLAN, '--to', 'on'], off())).json().notes.join('\n'), /AIGC switch turns/);
    // switching AIGC off here is not sticky for the page: said among this command\'s effects, where the default would apply
    const turnOff = await go(['--id', PLAN, '--to', 'off'], fresh());
    assert.match(turnOff.json().platformEffects.join('\n'), /the page's AIGC switch turns AIGC动态创意 ON by itself every time .*; so a plan switched off here shows as ON again whenever an operator opens its edit form in the page, and is saved so unless they switch it back/);
    const turnOn = await go(['--id', PLAN, '--to', 'on'], off());
    assert.doesNotMatch(turnOn.json().platformEffects.join('\n'), /AIGC switch turns/);
});
