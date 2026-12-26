// `fan-group-write` and `fan-group-items` (购物粉丝团) against a simulated platform: the bodies are the page's (snake_case on the wire, built camelCase as the page builds them and converted by
// the page's own converter), the page's rules are reproduced, every gate refuses before anything is sent, and the outcomes are the shared ones. Every id, name and amount is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ABILITY, BENEFIT_TYPE, FANS_PATHS, RULE_TYPE, STATUS, abilityBody, abilityFromOptions, benefitAbilityProblem, benefitBody, benefitConfigItemIds, benefitCreateProblem, benefitEndBody,
    benefitInvalidProblem, couponExposure, couponFromOptions, discountBody, discountFromOptions, duplicateBenefitProblems, duplicateRuleProblems, earlybirdBody, earlybirdFromOptions,
    earlybirdInvalidProblem, earlybirdUpsertProblem, endBody, itemDiff, joiningOverlapProblems, judgeAbility, judgeBenefitEnd, judgeEdit, judgeEnd, judgeItem, judgeRename, judgeTask,
    parseDiscount, parseTier, readBenefitPage, readBenefitRow, readItemPicker, readRuleGet, readRulePage, readRuleRow, readTaskList, readTierList, renameBody, renameFromOptions, renamedTiers,
    taskBody, taskFromOptions, taskSetProblem, tierProblems, tierRenameProblem,
} from '../src/ark/fan-group-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/fan-group-write.mjs';
import * as items from '../src/commands/fan-group-items.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { mismatch, usage } from './support/http-harness.mjs';
import {
    NOW_TS, SECRETS, benefitRow, discountRow, earlybirdRow, runUsers, seq, usersHarness, usersPlatform,
} from './support/users-write-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true && e.exitCode === 2;
const FROM = '2026-10-09 10:00:00';
const TO = '2026-10-16 10:00:00';
const FROM_TS = Date.parse('2026-10-09T10:00:00+08:00') / 1000;
const TO_TS = Date.parse('2026-10-16T10:00:00+08:00') / 1000;
const E = (o, cfg) => runUsers(cmd, { ...o, execute: true }, cfg);
const P = (o, cfg) => runUsers(cmd, o, cfg);
const post = (path, b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(b), headers: [] });

const earlyOpts = (over = {}) => ({ action: 'earlybird-create', name: 'xhs-test 早鸟', from: FROM, to: TO, 'item-id': ['item-a1', 'item-a2'], ...over });
const discountOpts = (over = {}) => ({ action: 'discount-create', name: 'xhs-test 折扣', from: FROM, to: '2026-10-30 10:00:00', tier: ['6-10:9.8', '11-15:9.5'], ...over });
const couponOpts = (over = {}) => ({ action: 'coupon-create', type: 'joining', name: 'xhs-test 入团券', from: '2026-10-09 00:00:00', days: '30', discount: '5', stock: '100', 'use-days': '7', ...over });

// ════════ the page's bodies, key by key (the wire is snake_case) ════════

test('早鸟购 body: the page\'s form through its converter — from_level = to_level as text, benefit_config the JSON text of the item ids, benefit_rule_id only on an edit', () => {
    const b = earlybirdBody({ name: 'xhs-test 早鸟', startTs: FROM_TS, endTs: TO_TS, level: 1, itemIds: ['item-a1', 'item-a2'] });
    assert.equal(JSON.stringify(b), `{"benefit_name":"xhs-test 早鸟","role_type":"SELLER","claim_start_ts_second":${FROM_TS},"claim_end_ts_second":${TO_TS},"from_level":"1","to_level":"1",`
        + '"rule_type":"EARLY_BIRD_ACTIVITY","benefit_config":"[\\"item-a1\\",\\"item-a2\\"]"}');
    const edit = earlybirdBody({ name: 'n', startTs: FROM_TS, endTs: TO_TS, level: 3, itemIds: ['item-a1'], ruleId: 'eb-1' });
    assert.deepEqual([edit.from_level, edit.to_level, edit.benefit_rule_id, Object.keys(edit).at(-1)], ['3', '3', 'eb-1', 'benefit_rule_id']);
});

test('专属折扣 body: steps sorted by the start level with benefit = 折 × 10, the cap in 分 (amount) or 件 (quantity), item_ids only for a scope of items, benefit_rule_id only on an edit', () => {
    const tiers = [{ fromLevel: 11, toLevel: 15, discount: 9.5 }, { fromLevel: 6, toLevel: 10, discount: 9.8 }];
    const all = discountBody({ name: '折扣', startTs: FROM_TS, endTs: TO_TS, scope: 'all', itemIds: [], tiers, protection: null });
    assert.equal(JSON.stringify(all), `{"benefit_name":"折扣","role_type":"SELLER","claim_start_ts_second":${FROM_TS},"claim_end_ts_second":${TO_TS},"rule_type":"EXCLUSIVE_DISCOUNT",`
        + '"exclusive_discount_benefit_config":{"target_config":{"target_scope":"SELLER"},"steps":[{"min_level":6,"max_level":10,"benefit":98},{"min_level":11,"max_level":15,"benefit":95}]}}');
    const items2 = discountBody({ name: '折扣', startTs: FROM_TS, endTs: TO_TS, scope: 'items', itemIds: ['item-a1'], tiers: [tiers[1]], protection: { type: 'amount', limit: 50 }, ruleId: 'dc-1' });
    assert.deepEqual(items2.exclusive_discount_benefit_config, {
        target_config: { target_scope: 'ITEM', item_ids: ['item-a1'] }, purchase_limit: { user_max_discount: { limit_type: 1, limit_value: 5000 } }, steps: [{ min_level: 6, max_level: 10, benefit: 98 }],
    });
    assert.equal(items2.benefit_rule_id, 'dc-1');
    const qty = discountBody({ name: '折扣', startTs: FROM_TS, endTs: TO_TS, scope: 'all', itemIds: [], tiers: [tiers[1]], protection: { type: 'quantity', limit: 3 } });
    assert.deepEqual(qty.exclusive_discount_benefit_config.purchase_limit, { user_max_discount: { limit_type: 0, limit_value: 3 } });
    assert.equal(discountBody({ name: 'n', startTs: 1, endTs: 2, scope: 'all', itemIds: [], tiers: [{ fromLevel: 1, toLevel: 1, discount: 8.6 }], protection: null }).exclusive_discount_benefit_config.steps[0].benefit, 86);
});

test('the other bodies: end {benefit_rule_id, create_source, rule_type}, a coupon per kind (the page\'s invisible fields are absent), 到期设置, 改名 with every level, 任务', () => {
    assert.equal(JSON.stringify(endBody({ ruleId: 'eb-1', ruleType: RULE_TYPE.earlybird })), '{"benefit_rule_id":"eb-1","create_source":"ARK","rule_type":"EARLY_BIRD_ACTIVITY"}');
    const base = { name: '券', startTs: 100000000, endTs: 100000000 + 30 * 86400, threshold: 0, discount: 5, stock: 100, use: { kind: 'days', days: 7 }, autoRenew: false, autoNotify: true };
    const joining = benefitBody({ ...base, type: BENEFIT_TYPE.joining });
    assert.equal(JSON.stringify(joining), '{"benefit_name":"券","claim_start_ts_second":100000000,"claim_end_ts_second":102592000,"benefit_rule_type":"JOINING_COUPON","total_stock":100,"max_receive_times":1,'
        + '"discount_type":0,"threshold_amount_fen":0,"discount_amount_fen":500,"use_time_type":2,"valid_seconds_after_claim":604800,"auto_renew":false,"auto_notify":true,"create_source":"ARK"}');
    const upgrade = benefitBody({ ...base, type: BENEFIT_TYPE.upgrade, level: 3, threshold: 100, discount: 10, stock: 'unlimited', use: { kind: 'claim' } });
    assert.deepEqual([upgrade.to_level, upgrade.target_levels, 'from_level' in upgrade, upgrade.total_stock, upgrade.threshold_amount_fen, upgrade.use_time_type, upgrade.use_start_ts_second, upgrade.use_end_ts_second],
        [3, 3, false, -1, 10000, 1, 100000000, 102592000]);
    const exclusive = benefitBody({ ...base, type: BENEFIT_TYPE.exclusive, levelFrom: 2, levelTo: 4 });
    assert.deepEqual([exclusive.from_level, exclusive.to_level, 'target_levels' in exclusive], [2, 4, false]);
    assert.equal(JSON.stringify(benefitEndBody({ ruleId: 'bf-1' })), '{"benefit_rule_id":"bf-1"}');
    assert.equal(JSON.stringify(abilityBody({ ruleId: 'bf-1', ability: 'auto-renew' })), '{"benefit_rule_id":"bf-1","ability_type":"AUTO_RENEW"}');
    assert.equal(abilityBody({ ruleId: 'bf-1', ability: 'expiry-notice' }).ability_type, 'AUTO_NOTIFY');
    assert.equal(JSON.stringify(renameBody({ tiers: [{ tier: 1, name: '一级' }], groupName: '粉丝团' })), '{"tier_list":[{"tier":1,"name":"一级"}],"shopping_fans_group_name":"粉丝团"}');
    assert.equal(JSON.stringify(taskBody({ taskId: 8 })), '{"task_id":8}');
});

// ════════ the options and the page's rules ════════

test('早鸟购 options: the name (≤ 20), the time (end after start, start not before now, no day before today), the level, 1 – 20 items; an edit changes the goods only', () => {
    const w = (o) => earlybirdFromOptions({ name: 'xhs-test 早鸟', from: FROM, to: TO, itemIds: ['item-a1'], ...o }, { nowTs: NOW_TS });
    assert.deepEqual([w({}).level, w({ level: '3' }).level, w({}).startTs, w({}).itemIds], [1, 3, FROM_TS, ['item-a1']]);
    assert.deepEqual(w({ itemIds: ['item-a1,item-a2', 'item-a1'] }).itemIds, ['item-a1', 'item-a2'], 'distinct, comma lists');
    for (const bad of [{ name: undefined }, { name: ' ' }, { name: 'x'.repeat(21) }, { from: undefined }, { from: '2026-10-09' }, { to: FROM }, { to: '2026-10-09 09:00:00' },
        { from: '2026-10-08 14:00:00', to: TO }, { from: '2026-10-07 10:00:00', to: TO }, { level: '0' }, { level: 'x' }, { itemIds: [] }, { itemIds: ['a b'] },
        { itemIds: Array.from({ length: 21 }, (_, i) => `item-${i}`) }, { ruleId: 'eb-1' }]) assert.throws(() => w(bad), usage, JSON.stringify(bad));
    assert.equal(w({ from: 'now' }).startTs, NOW_TS, '"now" is the second the run starts');
    const edit = earlybirdFromOptions({ ruleId: 'eb-1', itemIds: ['item-a1'] }, { nowTs: NOW_TS, edit: true });
    assert.deepEqual([edit.ruleId, edit.itemIds], ['eb-1', ['item-a1']]);
    for (const k of ['name', 'from', 'to', 'level']) assert.throws(() => earlybirdFromOptions({ ruleId: 'eb-1', itemIds: ['i'], [k]: 'x' }, { nowTs: NOW_TS, edit: true }), (e) => usage(e) && /disabled on the page's edit form/.test(e.message), k);
    assert.throws(() => earlybirdFromOptions({ itemIds: ['i'] }, { nowTs: NOW_TS, edit: true }), usage);
});

test('专属折扣 options: a discount is above 8.5 and at most 9.9 with one decimal, levels LV1 – LV20 from ≤ to, tiers do not overlap and are at most five, the cap is a whole number ≥ 1, a scope of items needs items', () => {
    assert.equal(parseDiscount('9.8'), 9.8);
    assert.equal(parseDiscount('8.6'), 8.6);
    assert.equal(parseDiscount('9'), 9);
    for (const bad of ['8.5', '8', '10', '9.95', '9.91', 'x', '', '9.', '.9', '-9']) assert.throws(() => parseDiscount(bad), usage, bad);
    assert.deepEqual(parseTier('6-10:9.8'), { fromLevel: 6, toLevel: 10, discount: 9.8 });
    for (const bad of ['6-10', '10-6:9.8', '0-5:9.8', '1-21:9.8', 'a-b:9.8', '6-10:8.5']) assert.throws(() => parseTier(bad), usage, bad);
    assert.deepEqual(tierProblems([{ fromLevel: 1, toLevel: 5 }, { fromLevel: 6, toLevel: 10 }]), []);
    assert.deepEqual(tierProblems([{ fromLevel: 1, toLevel: 5 }, { fromLevel: 5, toLevel: 10 }]), ['两个阶梯的等级范围不可重叠']);
    assert.ok(tierProblems(Array.from({ length: 6 }, (_, i) => ({ fromLevel: i * 3 + 1, toLevel: i * 3 + 2 }))).some((p) => /at most 5/.test(p)));
    assert.deepEqual(tierProblems([]), ['请至少保留一个等级配置']);
    const d = (o) => discountFromOptions({ name: 'xhs-test 折扣', from: FROM, to: '2026-10-30 10:00:00', tier: ['6-10:9.8'], ...o }, { nowTs: NOW_TS });
    assert.deepEqual([d({}).scope, d({}).protection, d({ capYuan: '50' }).protection, d({ capPieces: '3' }).protection], ['all', undefined, { type: 'amount', limit: 50 }, { type: 'quantity', limit: 3 }]);
    assert.deepEqual(d({ scope: 'items', itemIds: ['item-a1'] }).itemIds, ['item-a1']);
    for (const bad of [{ name: undefined }, { name: 'x'.repeat(31) }, { tier: [] }, { tier: ['6-10:9.8', '8-12:9.5'] }, { scope: 'items' }, { itemIds: ['item-a1'] }, { scope: 'some' }, { capYuan: '0' },
        { capYuan: '1.5' }, { capYuan: '5', capPieces: '2' }, { to: FROM }, { from: '2026-10-07 10:00:00' }, { ruleId: 'dc-1' },
        { scope: 'items', itemIds: Array.from({ length: 21 }, (_, i) => `item-${i}`) }]) assert.throws(() => d(bad), usage, JSON.stringify(bad));
    const e = (o) => discountFromOptions({ ruleId: 'dc-1', ...o }, { nowTs: NOW_TS, edit: true });
    assert.deepEqual([e({ tier: ['1-3:9.9'] }).tiers.length, e({ noCap: true }).protection, e({ name: 'n' }).name, e({}).name, e({ capYuan: '9' }).protection], [1, null, 'n', undefined, { type: 'amount', limit: 9 }]);
    for (const bad of [{ scope: 'all' }, { noCap: true, capYuan: '5' }, { ruleId: undefined }]) assert.throws(() => e(bad), usage, JSON.stringify(bad));
});

test('粉丝团券 options: the page\'s rules (name ≤ 50, claim window not before today and ≤ 2 years, 满减 5 – 999 with the value ≤ the threshold, 无门槛 ≤ 9999, use ≤ 730 days), the stock asked for, 自动续期 only for 30 days+ and off unless asked', () => {
    const c = (o) => couponFromOptions({ type: 'joining', name: 'xhs-test 入团券', from: '2026-10-09 00:00:00', days: '30', discount: '5', stock: '100', useDays: '7', ...o }, { nowTs: NOW_TS });
    const base = c({});
    assert.deepEqual([base.type, base.threshold, base.discount, base.stock, base.use, base.autoRenew, base.autoNotify, base.endTs - base.startTs], ['JOINING_COUPON', 0, 5, 100, { kind: 'days', days: 7 }, false, true, 30 * 86400]);
    assert.deepEqual([c({ stock: 'unlimited' }).stock, c({ useDays: undefined, useSameAsClaim: true }).use, c({ noNotify: true }).autoNotify, c({ autoRenew: true }).autoRenew], ['unlimited', { kind: 'claim' }, false, true]);
    assert.equal(c({ threshold: '100', discount: '10' }).threshold, 100);
    assert.equal(c({ days: undefined, to: '2026-11-08 00:00:00' }).endTs - base.startTs, 30 * 86400);
    assert.equal(c({ from: 'now' }).startTs, NOW_TS);
    for (const bad of [
        { type: 'other' }, { type: undefined }, { name: undefined }, { name: 'x'.repeat(51) }, { from: undefined }, { from: '2026-10-07 00:00:00' }, { days: undefined }, { days: '10', to: '2026-11-08 00:00:00' },
        { days: '0' }, { days: '732' }, { discount: undefined }, { discount: '0' }, { discount: '4', threshold: '100' }, { discount: '1000', threshold: '2000' }, { discount: '10000' }, { discount: '200', threshold: '100' },
        { discount: '1.5' }, { threshold: '-1' }, { stock: undefined }, { stock: '0' }, { stock: '1.5' }, { useDays: undefined }, { useDays: '731' }, { useDays: '0' }, { useSameAsClaim: true },
        { type: 'upgrade' }, { type: 'upgrade', level: '0' }, { type: 'upgrade', level: '3', levelFrom: '1' }, { type: 'exclusive' }, { type: 'exclusive', levelFrom: '3', levelTo: '2' },
        { type: 'exclusive', levelFrom: '1', levelTo: '2', level: '1' }, { level: '2' }, { autoRenew: true, days: '29' },
    ]) assert.throws(() => c(bad), usage, JSON.stringify(bad));
    assert.doesNotThrow(() => c({ days: '731' }), 'two years from 2026-10-09 are 731 days (2028 is a leap year): the page\'s limit is two calendar years');
    assert.equal(c({ type: 'upgrade', level: '3' }).level, 3);
    assert.deepEqual([c({ type: 'exclusive', levelFrom: '2', levelTo: '4' }).levelFrom, c({ type: 'exclusive', levelFrom: '2', levelTo: '4' }).levelTo], [2, 4]);
    assert.equal(c({ autoRenew: true, days: '30' }).autoRenew, true);
    assert.deepEqual(couponExposure({ stock: 100, discount: 5 }), { unlimited: false, faceValueYuan: '5', maxYuan: '500.00', words: '最大曝光 = 100 张 × 5 元 = 500.00 元（商家承担）' });
    assert.equal(couponExposure({ stock: 'unlimited', discount: 5 }).unlimited, true);
    assert.equal(couponExposure({ stock: 999999999, discount: 9999 }).maxYuan, '9998999990001.00', 'a product past 2^53 is exact');
});

test('改名 and 任务 options: the page\'s lengths (团名 2 – 5, 等级名 2 – 4), at least one change, a tier named once; the task is a number and on / off', () => {
    const r = renameFromOptions({ groupName: '新团名', tierName: ['2:二级名', '3:三级名'] });
    assert.deepEqual([r.groupName, [...r.tierNames]], ['新团名', [[2, '二级名'], [3, '三级名']]]);
    for (const bad of [{}, { groupName: '一' }, { groupName: '六个字的团名称' }, { tierName: ['2:一'] }, { tierName: ['2:五个字的名字'] }, { tierName: ['x:二级名'] }, { tierName: ['2:二级名', '2:另一个'] }, { tierName: ['二级名'] }]) {
        assert.throws(() => renameFromOptions(bad), usage, JSON.stringify(bad));
    }
    assert.deepEqual(taskFromOptions({ taskId: '8', state: 'on' }), { taskId: 8, on: true });
    assert.deepEqual(taskFromOptions({ taskId: '8', state: 'off' }), { taskId: 8, on: false });
    for (const bad of [{ state: 'on' }, { taskId: 'x', state: 'on' }, { taskId: '0', state: 'on' }, { taskId: '8' }, { taskId: '8', state: 'maybe' }]) assert.throws(() => taskFromOptions(bad), usage, JSON.stringify(bad));
    assert.deepEqual(abilityFromOptions({ ruleId: 'bf-1', ability: 'auto-renew', state: 'on' }), { ruleId: 'bf-1', ability: 'auto-renew', on: true });
    for (const bad of [{ ability: 'auto-renew', state: 'on' }, { ruleId: 'bf-1', ability: 'other', state: 'on' }, { ruleId: 'bf-1', ability: 'auto-renew' }]) assert.throws(() => abilityFromOptions(bad), usage, JSON.stringify(bad));
});

// ════════ the registry ════════

test('the registry: seven fan-group writes, the money ones MONEY, the fan-visible ones BUYER_VISIBLE, the switches undo themselves, an end cannot be undone, a rename has no free undo', () => {
    const want = {
        'fans.earlybird.upsert': ['/api/edith/earlybird/upsert', RISK.MONEY, 'fans.earlybird.invalid'], 'fans.earlybird.invalid': ['/api/edith/earlybird/invalid', RISK.BUYER_VISIBLE, null],
        'fans.benefit.create': ['/api/edith/v1/fans_group/benefit/create', RISK.MONEY, 'fans.benefit.invalid'], 'fans.benefit.invalid': ['/api/edith/v1/fans_group/benefit/invalid', RISK.BUYER_VISIBLE, null],
        'fans.benefit.ability': ['/api/edith/fans_group/benefit/ability/*', RISK.MONEY, 'self'], 'fans.tier.rename': ['/api/edith/shopping_fans_group/tier/update', RISK.BUYER_VISIBLE, null],
        'fans.task.set': ['/api/edith/shopping_fans_group/task/user/*', RISK.BUYER_VISIBLE, 'self'],
    };
    for (const [id, [path, risk, undo]] of Object.entries(want)) {
        const e = writeEntry(id);
        assert.deepEqual([e.method, e.path, e.risk, e.undo, e.read, e.live], ['POST', path, risk, undo, 'fan-group-items', null], id);
    }
    assert.deepEqual(cmd.WRITE_IDS, Object.keys(want));
});

test('the registry holds the upsert to the page\'s two forms and refuses what the page never sends: a continue flag, another key, a level out of the form, a discount outside 8.6 – 9.9, overlapping tiers, > 20 goods', () => {
    const early = earlybirdBody({ name: 'n', startTs: FROM_TS, endTs: TO_TS, level: 1, itemIds: ['item-a1'] });
    const disc = discountBody({ name: 'n', startTs: FROM_TS, endTs: TO_TS, scope: 'items', itemIds: ['item-a1'], tiers: [{ fromLevel: 1, toLevel: 3, discount: 9.5 }], protection: { type: 'amount', limit: 10 } });
    for (const b of [early, disc, { ...early, benefit_rule_id: 'eb-1' }]) assert.equal(assertWriteRequest(post('/api/edith/earlybird/upsert', b), 'fans.earlybird.upsert').id, 'fans.earlybird.upsert');
    const upsert = (b) => post('/api/edith/earlybird/upsert', b);
    const steps = (s) => ({ ...disc, exclusive_discount_benefit_config: { ...disc.exclusive_discount_benefit_config, steps: s } });
    for (const [b, why] of [
        [{ ...early, ignore_warning: true }, 'a continue flag'], [{ ...early, extra: 1 }, 'another key'], [{ ...early, role_type: 'BUYER' }, 'another role'], [{ ...early, rule_type: 'OTHER' }, 'another rule type'],
        [{ ...early, benefit_name: 'x'.repeat(21) }, 'a long 早鸟购 name'], [{ ...early, claim_end_ts_second: FROM_TS }, 'an end not after the start'], [{ ...early, claim_start_ts_second: 'x' }, 'a text time'],
        [{ ...early, from_level: '1', to_level: '2' }, 'two levels'], [{ ...early, from_level: 1, to_level: 1 }, 'a numeric level'], [{ ...early, benefit_config: '[]' }, 'no goods'],
        [{ ...early, benefit_config: JSON.stringify(Array.from({ length: 21 }, (_, i) => `i${i}`)) }, '21 goods'], [{ ...early, benefit_config: '["a","a"]' }, 'a repeated item'], [{ ...early, benefit_config: 'x' }, 'text'],
        [{ ...early, exclusive_discount_benefit_config: disc.exclusive_discount_benefit_config }, 'the discount config on an early bird'], [{ ...disc, from_level: '1' }, 'levels on a discount'],
        [{ ...disc, benefit_name: 'x'.repeat(31) }, 'a long 专属折扣 name'], [steps([{ min_level: 1, max_level: 3, benefit: 85 }]), '8.5 折'], [steps([{ min_level: 1, max_level: 3, benefit: 100 }]), '10 折'],
        [steps([{ min_level: 1, max_level: 3, benefit: 95 }, { min_level: 3, max_level: 5, benefit: 95 }]), 'overlap'], [steps([{ min_level: 1, max_level: 21, benefit: 95 }]), 'LV21'],
        [steps([{ min_level: 4, max_level: 3, benefit: 95 }]), 'a start above the end'], [steps([]), 'no steps'], [steps(Array.from({ length: 6 }, (_, i) => ({ min_level: i * 3 + 1, max_level: i * 3 + 2, benefit: 95 }))), 'six tiers'],
        [{ ...disc, exclusive_discount_benefit_config: { ...disc.exclusive_discount_benefit_config, purchase_limit: { user_max_discount: { limit_type: 1, limit_value: 99 } } } }, 'a cap below 1 元'],
        [{ ...disc, exclusive_discount_benefit_config: { ...disc.exclusive_discount_benefit_config, purchase_limit: { user_max_discount: { limit_type: 2, limit_value: 5 } } } }, 'an unknown cap type'],
        [{ ...disc, exclusive_discount_benefit_config: { ...disc.exclusive_discount_benefit_config, target_config: { target_scope: 'SELLER', item_ids: ['a'] } } }, 'items on a shop-wide discount'],
        [{ ...disc, exclusive_discount_benefit_config: { ...disc.exclusive_discount_benefit_config, target_config: { target_scope: 'ITEM' } } }, 'no items on a scope of items'],
        [{ ...disc, exclusive_discount_benefit_config: { ...disc.exclusive_discount_benefit_config, target_config: { target_scope: 'X' } } }, 'an unknown scope'],
        [{ ...disc, exclusive_discount_benefit_config: { ...disc.exclusive_discount_benefit_config, force: true } }, 'a key inside the config'],
        [[1], 'an array body'],
    ]) assert.throws(() => assertWriteRequest(upsert(b), 'fans.earlybird.upsert'), refused, why);
    assert.match(earlybirdUpsertProblem({ ...early, rule_type: 'X' }), /rule_type must be/);
});

test('the registry holds the other six writes to their bodies: the end, the coupon (per kind), 到期设置 (the path says open / close), 改名, 任务 (the path says create / delete)', () => {
    for (const [body, ok] of [[endBody({ ruleId: 'eb-1', ruleType: RULE_TYPE.earlybird }), true], [{ benefit_rule_id: 'eb-1', create_source: 'WEB', rule_type: RULE_TYPE.earlybird }, false],
        [{ benefit_rule_id: 'eb-1', create_source: 'ARK', rule_type: 'X' }, false], [{ benefit_rule_id: 'eb-1', create_source: 'ARK', rule_type: RULE_TYPE.discount, force: true }, false], [{ benefit_rule_id: '', create_source: 'ARK', rule_type: RULE_TYPE.discount }, false]]) {
        if (ok) assert.equal(assertWriteRequest(post('/api/edith/earlybird/invalid', body), 'fans.earlybird.invalid').id, 'fans.earlybird.invalid');
        else assert.throws(() => assertWriteRequest(post('/api/edith/earlybird/invalid', body), 'fans.earlybird.invalid'), refused, JSON.stringify(body));
    }
    const base = { name: '券', startTs: FROM_TS, endTs: FROM_TS + 30 * 86400, threshold: 0, discount: 5, stock: 100, use: { kind: 'days', days: 7 }, autoRenew: false, autoNotify: true };
    const create = (o) => benefitBody({ ...base, type: BENEFIT_TYPE.joining, ...o });
    for (const b of [create({}), create({ type: BENEFIT_TYPE.upgrade, level: 2 }), create({ type: BENEFIT_TYPE.exclusive, levelFrom: 1, levelTo: 3, use: { kind: 'claim' } }),
        create({ threshold: 100, discount: 10, stock: 'unlimited' }), create({ autoRenew: true })]) {
        assert.equal(benefitCreateProblem(b), null, JSON.stringify(b));
        assert.equal(assertWriteRequest(post('/api/edith/v1/fans_group/benefit/create', b), 'fans.benefit.create').id, 'fans.benefit.create');
    }
    const mut = (f, o = {}) => { const b = create(o); f(b); return b; };
    const refusedBodies = [
        [mut((x) => { x.fund_source = 1; }), 'the buyer-side form\'s fund source'], [mut((x) => { x.allowed_new_item_ids = ['a']; }), 'items'], [mut((x) => { x.confirm_overlap = true; }), 'a continue flag'],
        [mut((x) => { x.create_source = 'PGY'; }), 'another source'], [mut((x) => { x.max_receive_times = 2; }), 'two per fan'], [mut((x) => { x.discount_type = 1; }), 'a discount-type coupon'],
        [mut((x) => { x.total_stock = 0; }), 'zero stock'], [mut((x) => { x.total_stock = -2; }), 'a stock of -2'], [mut((x) => { x.benefit_name = 'x'.repeat(51); }), 'a long name'],
        [mut((x) => { x.benefit_rule_type = 'EARLY_BIRD_ACTIVITY'; }), 'another kind'], [mut((x) => { x.from_level = 1; }), 'a level on an 入团券'], [mut((x) => { x.discount_amount_fen = 550; }), 'fractional yuan'],
        [mut((x) => { x.threshold_amount_fen = 400; x.discount_amount_fen = 500; }), 'a discount above the threshold'],
        [mut((x) => { x.threshold_amount_fen = 10000; x.discount_amount_fen = 400; }), '满减 below 5 元'],
        [mut((x) => { x.threshold_amount_fen = 200000; x.discount_amount_fen = 100000; }), '满减 above 999 元'], [mut((x) => { x.threshold_amount_fen = 0; x.discount_amount_fen = 1000000; }), '无门槛 above 9999 元'],
        [mut((x) => { x.valid_seconds_after_claim = 86400 * 731; }), 'use days above 730'], [mut((x) => { x.valid_seconds_after_claim = 100; }), 'use time not whole days'],
        [mut((x) => { x.auto_renew = true; x.claim_end_ts_second = x.claim_start_ts_second + 29 * 86400; }), 'renewal in 29 days'],
        [mut((x) => { x.claim_end_ts_second = x.claim_start_ts_second + 3 * 365 * 86400; }), 'a window above two years'], [mut((x) => { x.use_time_type = 3; }), 'an unknown use time'],
        [mut((x) => { x.use_time_type = 1; delete x.valid_seconds_after_claim; x.use_start_ts_second = x.claim_start_ts_second; x.use_end_ts_second = x.claim_end_ts_second + 1; }), 'a use window beyond the claim window'],
        [mut((x) => { x.auto_notify = 'yes'; }), 'a text switch'], [mut((x) => { x.claim_start_ts_second = 5; }), 'a time that is not Unix seconds'],
    ];
    for (const [b, why] of refusedBodies) assert.throws(() => assertWriteRequest(post('/api/edith/v1/fans_group/benefit/create', b), 'fans.benefit.create'), refused, why);
});

test('the remaining registry checks: coupon end, 到期设置 (open / close in the path), 改名 (every level with a 2 – 4 character name), 任务 (create / delete in the path)', () => {
    assert.equal(assertWriteRequest(post('/api/edith/v1/fans_group/benefit/invalid', benefitEndBody({ ruleId: 'bf-1' })), 'fans.benefit.invalid').id, 'fans.benefit.invalid');
    for (const b of [{}, { benefit_rule_id: 'bf-1', force: true }, { benefit_rule_id: 'a b' }]) assert.throws(() => assertWriteRequest(post('/api/edith/v1/fans_group/benefit/invalid', b), 'fans.benefit.invalid'), refused, JSON.stringify(b));
    for (const seg of ['open', 'close']) assert.equal(assertWriteRequest(post(`/api/edith/fans_group/benefit/ability/${seg}`, abilityBody({ ruleId: 'bf-1', ability: 'auto-renew' })), 'fans.benefit.ability').id, 'fans.benefit.ability');
    for (const [path, b, why] of [
        ['/api/edith/fans_group/benefit/ability/toggle', abilityBody({ ruleId: 'bf-1', ability: 'auto-renew' }), 'another segment'],
        ['/api/edith/fans_group/benefit/ability/open', { benefit_rule_id: 'bf-1', ability_type: 'AUTO_PAY' }, 'another ability'],
        ['/api/edith/fans_group/benefit/ability/open', { benefit_rule_id: 'bf-1', ability_type: 'AUTO_RENEW', x: 1 }, 'a stray key'],
    ]) assert.throws(() => assertWriteRequest(post(path, b), 'fans.benefit.ability'), refused, why);
    const tiers = [{ tier: 1, name: '一级名' }, { tier: 2, name: '二级名' }];
    assert.equal(assertWriteRequest(post('/api/edith/shopping_fans_group/tier/update', renameBody({ tiers, groupName: '粉丝团名' })), 'fans.tier.rename').id, 'fans.tier.rename');
    for (const [b, why] of [
        [renameBody({ tiers, groupName: '一' }), 'a one-character group name'], [renameBody({ tiers: [{ tier: 1, name: '一' }], groupName: '粉丝团名' }), 'a one-character level name'],
        [renameBody({ tiers: [{ tier: 1, name: '五个字的名字' }], groupName: '粉丝团名' }), 'a five-character level name'], [renameBody({ tiers: [], groupName: '粉丝团名' }), 'no levels'],
        [renameBody({ tiers: [tiers[0], tiers[0]], groupName: '粉丝团名' }), 'a level twice'], [{ ...renameBody({ tiers, groupName: '粉丝团名' }), force: true }, 'a stray key'],
    ]) assert.throws(() => assertWriteRequest(post('/api/edith/shopping_fans_group/tier/update', b), 'fans.tier.rename'), refused, why);
    for (const seg of ['create', 'delete']) assert.equal(assertWriteRequest(post(`/api/edith/shopping_fans_group/task/user/${seg}`, taskBody({ taskId: 8 })), 'fans.task.set').id, 'fans.task.set');
    for (const [path, b, why] of [
        ['/api/edith/shopping_fans_group/task/user/toggle', taskBody({ taskId: 8 }), 'another segment'], ['/api/edith/shopping_fans_group/task/user/create', { task_id: '8' }, 'a text id'],
        ['/api/edith/shopping_fans_group/task/user/create', { task_id: 0 }, 'task 0'], ['/api/edith/shopping_fans_group/task/user/create', { task_id: 8, force: true }, 'a stray key'],
    ]) assert.throws(() => assertWriteRequest(post(path, b), 'fans.task.set'), refused, why);
    assert.match(taskSetProblem({ task_id: 8 }, {}, '/x/other'), /must end in/);
    assert.match(benefitAbilityProblem({}, {}, '/x'), /must end in/);
    assert.equal(benefitInvalidProblem({ benefit_rule_id: 'bf-1' }), null);
    assert.equal(earlybirdInvalidProblem({ benefit_rule_id: 'x', create_source: 'ARK', rule_type: RULE_TYPE.discount }), null);
    assert.equal(tierRenameProblem(renameBody({ tiers, groupName: '粉丝团名' })), null);
});

test('the read guard: every list the commands read is a registered POST; every write path stays out of the reads; switch_type is a read only in the page\'s query form', () => {
    for (const p of [FANS_PATHS.tierList, FANS_PATHS.taskList, FANS_PATHS.earlybirdQuery, FANS_PATHS.earlybirdGet, FANS_PATHS.earlybirdProducts, FANS_PATHS.productQuery, FANS_PATHS.exclusiveProducts,
        FANS_PATHS.benefitList, FANS_PATHS.display, FANS_PATHS.benefitDisplay]) assert.equal(isReadRequest('POST', p, '{}'), true, p);
    for (const p of [FANS_PATHS.earlybirdUpsert, FANS_PATHS.earlybirdInvalid, FANS_PATHS.benefitCreate, FANS_PATHS.benefitInvalid, FANS_PATHS.abilityOpen, FANS_PATHS.abilityClose, FANS_PATHS.tierUpdate,
        FANS_PATHS.taskCreate, FANS_PATHS.taskDelete, '/api/edith/group/create', '/api/edith/breakcircle/submit/tiers', '/api/edith/tiers/update', '/api/edith/close/break/circle/activity']) {
        assert.equal(isReadRequest('POST', p, '{}'), false, p);
    }
    assert.equal(isReadRequest('POST', FANS_PATHS.switchType, '{"group_type":3,"source":5,"is_query":true}'), true);
    assert.equal(isReadRequest('POST', FANS_PATHS.switchType, '{"group_type":3,"source":5,"is_query":false}'), false);
});

// ════════ what the page reads, strictly ════════

test('the lists: the platform leaves a list OUT when the total is 0 (seen live); that is an empty list only for a total of 0; rows are read by the page\'s names after its response transform', () => {
    assert.deepEqual(readRulePage({ current_page: 1, page_size: 20, total_count: 0, result: { success: true } }, RULE_TYPE.earlybird), { total: 0, rows: [] });
    assert.throws(() => readRulePage({ total_count: 3, result: { success: true } }, RULE_TYPE.earlybird), mismatch, 'a missing list with a total above 0');
    assert.throws(() => readRulePage({ benefit_rule_item_list: [] }, RULE_TYPE.earlybird), mismatch, 'no total');
    assert.throws(() => readRulePage({ total_count: 0, result: { success: false, message: '服务繁忙' } }, RULE_TYPE.earlybird), (e) => e.code === 'PLATFORM_ERROR' && /服务繁忙/.test(e.message));
    const page = readRulePage({ total_count: 1, benefit_rule_item_list: [earlybirdRow()], result: { success: true } }, RULE_TYPE.earlybird);
    assert.deepEqual(page.rows[0], { id: 'eb-0001', ruleType: RULE_TYPE.earlybird, name: 'xhs-test 早鸟旧', startTs: NOW_TS + 86400, endTs: NOW_TS + 86400 * 8, status: 'PENDING', fromLevel: '1', toLevel: '1', itemIds: ['item-a1'] });
    const d = readRuleRow(discountRow({ exclusive_discount_benefit_config: { target_config: { target_scope: 'ITEM', item_ids: ['i1'], item_size: 1 }, purchase_limit: { user_max_discount: { limit_type: 1, limit_value: 5000 } }, steps: [{ min_level: 1, max_level: 3, benefit: 95 }] } }), RULE_TYPE.discount);
    assert.deepEqual([d.scope, d.itemIds, d.itemSize, d.tiers, d.protection], ['items', ['i1'], 1, [{ fromLevel: 1, toLevel: 3, benefit: 95 }], { type: 'amount', value: 5000 }]);
    assert.equal(readRuleRow(discountRow(), RULE_TYPE.discount).protection, null, 'no cap: null, not absent');
    for (const bad of [null, {}, { rule_id: 'a b' }]) assert.throws(() => readRuleRow(bad, RULE_TYPE.earlybird), mismatch, JSON.stringify(bad));
    assert.throws(() => readRuleRow({ rule_id: 'x', exclusive_discount_benefit_config: { steps: [{ min_level: 1 }] } }, RULE_TYPE.discount), mismatch);
    assert.equal(readRuleGet({ benefit_rule_item: earlybirdRow(), result: { success: true } }, RULE_TYPE.earlybird).id, 'eb-0001');
    assert.throws(() => readRuleGet({ result: { success: true } }, RULE_TYPE.earlybird), mismatch);
    assert.throws(() => readRuleGet({ result: { success: false, message: '查询规则不存在' } }, RULE_TYPE.earlybird), (e) => e.code === 'PLATFORM_ERROR' && /查询规则不存在/.test(e.message), 'the platform\'s own "no" is its words');
});

test('the 早鸟购 goods as the page reads them: objects with itemId, {goodsIds}, strings, or benefitIdList as the fallback; the picker rows by canShow, stock and msg', () => {
    assert.deepEqual(benefitConfigItemIds('["a","b"]'), ['a', 'b']);
    assert.deepEqual(benefitConfigItemIds('[{"itemId":"a"},{"itemId":"b"}]'), ['a', 'b']);
    assert.deepEqual(benefitConfigItemIds('{"goodsIds":["a",7]}'), ['a', '7']);
    assert.deepEqual(benefitConfigItemIds('', 'a, b'), ['a', 'b']);
    assert.deepEqual(benefitConfigItemIds('not json', 'c'), ['c']);
    const picker = readItemPicker({ total_count: 3, early_bird_info_item_list: [{ item_id: 'a', can_show: true, total_stock: 5 }, { item_id: 'b', can_show: false, total_stock: 0, msg: '商品已售罄，无法选择' }, { item_id: 'c', total_stock: 0 }] }, 'earlybird');
    assert.deepEqual(picker.rows.map((r) => [r.itemId, r.canShow, r.stock, r.msg]), [['a', true, 5, ''], ['b', false, 0, '商品已售罄，无法选择'], ['c', true, 0, '']]);
    assert.deepEqual(readItemPicker({ total_count: 0 }, 'discount'), { total: 0, rows: [] });
    assert.throws(() => readItemPicker({ total_count: 2 }, 'discount'), mismatch);
    const scan = (found, complete = true) => ({ found: new Map(found.map((r) => [r.itemId, r])), complete, total: 250, read: 250 });
    assert.deepEqual(judgeItem({ itemId: 'a', scan: scan([picker.rows[0]]), kind: 'earlybird' }), { ok: true });
    assert.match(judgeItem({ itemId: 'b', scan: scan([picker.rows[1]]), kind: 'earlybird' }).problem, /商品已售罄，无法选择/);
    assert.match(judgeItem({ itemId: 'c', scan: scan([picker.rows[2]]), kind: 'earlybird' }).problem, /库存不足/);
    assert.deepEqual(judgeItem({ itemId: 'c', scan: scan([picker.rows[2]]), kind: 'discount' }), { ok: true }, 'the 专属折扣 picker has no stock rule');
    assert.match(judgeItem({ itemId: 'z', scan: scan([]), kind: 'earlybird' }).problem, /not in the list the page's own picker offers \(250 items read\)/);
    assert.match(judgeItem({ itemId: 'z', scan: { found: new Map(), complete: false, total: 3000, read: 2000 }, kind: 'earlybird' }).problem, /part of the page's picker list/);
});

test('levels, tasks and coupons: the answer after the response transform; a coupon row by the page\'s columns; a missing renames-left is null, never 3 or 0', () => {
    const t = readTierList({ tier_list: [{ tier: 1, name: '一级', min_intimate: 0 }, { tier: 2, name: '二级', min_intimate: 5001 }], shopping_fans_group_name: '团', remain_update_num: 3 });
    assert.deepEqual([t.groupName, t.remainUpdateNum, t.tiers], ['团', 3, [{ tier: 1, name: '一级', minIntimate: 0 }, { tier: 2, name: '二级', minIntimate: 5001 }]]);
    assert.equal(readTierList({ tier_list: [], shopping_fans_group_name: '团' }).remainUpdateNum, null);
    for (const bad of [null, {}, { tier_list: [{ name: 'x' }], shopping_fans_group_name: '团' }, { tier_list: [], remain_update_num: 1 }, { tier_list: [], shopping_fans_group_name: '团', remain_update_num: 'x' }]) assert.throws(() => readTierList(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readTaskList({ task_list: [{ task_id: 1, task_name: '任务', status: 1, is_required: true }] }), [{ taskId: 1, name: '任务', status: 1, isRequired: true, isOnce: false }]);
    assert.equal(readTaskList({ task_list: [{ task_id: 10, status: 0 }] })[0].isOnce, true);
    for (const bad of [{}, { task_list: [{ status: 1 }] }, { task_list: [{ task_id: 1, status: 2 }] }]) assert.throws(() => readTaskList(bad), mismatch, JSON.stringify(bad));
    const page = readBenefitPage({ total_count: 1, benefit_list: [benefitRow()] });
    assert.deepEqual(page.rows[0], {
        id: 'bf-0001', type: 'JOINING_COUPON', name: 'xhs-test 入团券旧', status: 'VALID', claimStartTsSecond: NOW_TS - 86400, claimEndTsSecond: NOW_TS + 86400 * 29, thresholdAmountFen: 0, discountAmountFen: 500,
        useTimeType: 2, validSecondsAfterClaim: 604800, totalStock: 100, claimedAmount: 3, autoRenew: false, autoNotify: true, supportAutoRenew: true, supportAutoNotify: true,
    });
    assert.deepEqual(readBenefitPage({ total_count: 0 }), { total: 0, rows: [] });
    assert.throws(() => readBenefitPage({ total_count: 2 }), mismatch);
    assert.throws(() => readBenefitPage({ total_count: 1, benefit_list: [{ benefit_rule_name: 'x' }] }), mismatch);
});

test('what the page lets happen: end a waiting or running activity (an ended one is done), edit a 待开始 one, end a 生效中 coupon, switch what the row says can be switched, at most six regular tasks, a required task stays on, the renames left', () => {
    assert.deepEqual([judgeEnd({ status: 'PENDING' }), judgeEnd({ status: 'VALID' }), judgeEnd({ status: 'INVALID' })], [{}, {}, { atDesired: true }]);
    assert.match(judgeEnd({}).conflict, /not given/);
    assert.deepEqual(judgeEdit({ status: 'PENDING' }), {});
    assert.match(judgeEdit({ status: 'VALID' }).conflict, /only a 待开始 activity is edited here/);
    assert.deepEqual([judgeBenefitEnd({ status: 'VALID' }), judgeBenefitEnd({ status: 'INVALID' })], [{}, { atDesired: true }]);
    assert.match(judgeBenefitEnd({ status: 'PENDING' }).conflict, /生效中 coupon only/);
    const row = { status: 'VALID', autoRenew: false, supportAutoRenew: true, autoNotify: true, supportAutoNotify: false };
    assert.deepEqual(judgeAbility(row, { ability: 'auto-renew', on: true }), {});
    assert.deepEqual(judgeAbility(row, { ability: 'auto-renew', on: false }), { atDesired: true });
    assert.match(judgeAbility(row, { ability: 'expiry-notice', on: false }).conflict, /该券不支持开启到期提醒/);
    assert.match(judgeAbility({ ...row, status: 'INVALID', supportAutoRenew: false }, { ability: 'auto-renew', on: true }).conflict, /已结束的券不支持开启/);
    assert.throws(() => judgeAbility({ status: 'VALID' }, { ability: 'auto-renew', on: true }), mismatch, 'no switch state');
    assert.throws(() => judgeAbility({ autoRenew: false }, { ability: 'auto-renew', on: true }), mismatch, 'no status');
    const tasks = [{ taskId: 1, status: 1, isRequired: true, isOnce: false }, ...[2, 3, 4, 5, 6, 7].map((id) => ({ taskId: id, status: 1, isRequired: false, isOnce: false })), { taskId: 8, status: 0, isRequired: false, isOnce: false },
        { taskId: 10, status: 0, isRequired: false, isOnce: true }];
    assert.match(judgeTask(tasks, { taskId: 1, on: false }).conflict, /暂不支持关闭/);
    assert.equal(judgeTask(tasks, { taskId: 1, on: true }).atDesired, true);
    assert.match(judgeTask(tasks, { taskId: 8, on: true }).conflict, /最多可开启 6 个常规任务 \(7 are on\)/, 'the required one counts as regular too');
    assert.deepEqual(judgeTask(tasks, { taskId: 10, on: true }).conflict, undefined, 'task 10 is not counted');
    assert.deepEqual(judgeTask(tasks.slice(0, 4).concat(tasks[7]), { taskId: 8, on: true }).conflict, undefined);
    assert.match(judgeTask(tasks, { taskId: 99, on: true }).conflict, /not in the platform's task list/);
    const list = readTierList({ tier_list: [{ tier: 1, name: '一级' }, { tier: 2, name: '二级' }], shopping_fans_group_name: '团', remain_update_num: 1 });
    assert.deepEqual(judgeRename({ list, change: renameFromOptions({ groupName: '新团名' }) }), []);
    assert.match(judgeRename({ list: { ...list, remainUpdateNum: 0 }, change: renameFromOptions({ groupName: '新团名' }) })[0], /不可修改/);
    assert.match(judgeRename({ list: { ...list, remainUpdateNum: null }, change: renameFromOptions({ groupName: '新团名' }) })[0], /did not say/);
    assert.match(judgeRename({ list, change: renameFromOptions({ tierName: ['9:九级名'] }) })[0], /tier 9 is not one of/);
    assert.deepEqual(renamedTiers(list, renameFromOptions({ tierName: ['2:新二级'] })), [{ tier: 1, name: '一级' }, { tier: 2, name: '新二级' }]);
    assert.deepEqual(itemDiff(['a', 'b'], ['b', 'c']), { added: ['c'], removed: ['a'] });
    assert.equal(duplicateRuleProblems([{ id: 'x', status: 'PENDING', startTs: 10, endTs: 20 }], { startTs: 15, endTs: 30 }).length, 1);
    assert.deepEqual(duplicateRuleProblems([{ id: 'x', status: 'INVALID', startTs: 10, endTs: 20 }, { id: 'y', status: 'VALID', startTs: 40, endTs: 50 }], { startTs: 15, endTs: 30 }), []);
    assert.equal(duplicateBenefitProblems([{ id: 'x', name: 'A', type: 'JOINING_COUPON', status: 'VALID' }], { name: 'A', type: 'JOINING_COUPON' }).length, 1);
    assert.deepEqual(duplicateBenefitProblems([{ id: 'x', name: 'A', type: 'UPGRADE_COUPON', status: 'VALID' }], { name: 'A', type: 'JOINING_COUPON' }), []);
    assert.equal(joiningOverlapProblems([{ id: 'x', type: 'JOINING_COUPON', status: 'PENDING', claimStartTsSecond: 10, claimEndTsSecond: 20 }], { startTs: 20, endTs: 30 }).length, 1, 'a shared second overlaps');
    assert.deepEqual(joiningOverlapProblems([{ id: 'x', type: 'UPGRADE_COUPON', status: 'PENDING', claimStartTsSecond: 10, claimEndTsSecond: 20 }], { startTs: 15, endTs: 30 }), []);
    assert.equal(Object.keys(ABILITY).length, 2);
    assert.equal(STATUS.VALID, 'VALID');
});

// ════════ the commands ════════

test('early bird create: preview is the exact body with nothing read; execute reads the display check, the levels, the activities and walks the picker, sends ONE POST, reads the list again → VERIFIED_SUCCESS with the undo', async () => {
    const pre = await P(earlyOpts());
    assert.deepEqual([pre.h.seen.length, pre.st.writes.length, pre.out.exitCode, pre.r.summary.overall, pre.r.write.id, pre.r.write.risk], [0, 0, 0, 'PREVIEW_ONLY', 'fans.earlybird.upsert', 'money']);
    assert.equal(pre.it.request.url, 'https://ark.xiaohongshu.com/api/edith/earlybird/upsert');
    assert.deepEqual(pre.it.request.body, { benefit_name: 'xhs-test 早鸟', role_type: 'SELLER', claim_start_ts_second: FROM_TS, claim_end_ts_second: TO_TS, from_level: '1', to_level: '1',
        rule_type: 'EARLY_BIRD_ACTIVITY', benefit_config: '["item-a1","item-a2"]' });
    const { r, h, st, out, it } = await E(earlyOpts());
    assert.deepEqual(seq(h), ['POST display', 'POST shopping_fans_group/tier/list', 'POST earlybird/query', 'POST earlybird/product/list', 'POST earlybird/upsert', 'POST earlybird/query']);
    assert.deepEqual(h.seen[0].body, { create_source: 'ARK', type: 'EARLY_BIRD_ACTIVITY' });
    assert.deepEqual(h.seen[3].body, { current_page: 1, page_size: 100 }, 'the picker is walked: the search box matches names, not ids');
    assert.equal(h.seen[4].rawBody, JSON.stringify(it.request.body));
    assert.ok(h.seen[4].headers['x-s'] && h.seen[4].headers['x-t'], 'signed');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, it.readBack.mismatched, it.readBack.unverified, r.stopped], ['VERIFIED_SUCCESS', 0, 1, 'rule-1-sim', [], [], null]);
    assert.deepEqual(it.readBack.matched, ['name', 'startTs', 'endTs', 'fromLevel', 'toLevel', 'itemIds', 'open']);
    assert.equal(it.undo, 'xhs fan-group-write --action activity-end --kind earlybird --rule-id rule-1-sim --execute');
    assert.match(h.notes[0], /^\[WRITE\] the early-bird display check/);
});

test('early bird create: every gate refuses before anything is sent — not offered, a level the group does not have, an overlapping activity, an item the picker does not list, one that cannot be shown, one with no stock', async () => {
    const cases = [
        ['not offered', {}, { fan: { canDisplay: false, displayMessage: '功能建设中' } }, /offers no 早鸟购 to this shop: 功能建设中/],
        ['level', { level: '9' }, {}, /level 9 is not one of the group's levels \(1, 2, 3, 4, 5, 6\)/],
        ['overlap', {}, { fan: { early: [earlybirdRow({ claim_start_ts_second: FROM_TS + 86400, claim_end_ts_second: TO_TS })] } }, /当前您已配置了会员专属品活动，不可以重复配置本活动哦/],
        ['unknown item', { 'item-id': ['item-zzz'] }, {}, /item item-zzz is not in the list the page's own picker offers/],
        ['sold out', { 'item-id': ['item-sold'] }, {}, /商品已售罄，无法选择/],
        ['no stock', { 'item-id': ['item-a3'] }, {}, /库存不足/],
    ];
    for (const [why, over, cfg, re] of cases) {
        const { it, st, out } = await E(earlyOpts(over), cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, re, why);
    }
    const ended = await E(earlyOpts(), { fan: { early: [earlybirdRow({ rule_status: 'INVALID', claim_start_ts_second: FROM_TS, claim_end_ts_second: TO_TS })] } });
    assert.equal(ended.it.outcome, 'VERIFIED_SUCCESS', 'an ended activity does not block');
});

test('early bird create: the picker is walked page by page until every item is found (a list of 250 items is three requests)', async () => {
    const picker = Array.from({ length: 250 }, (_, i) => ({ item_id: `item-${i}`, name: `商品${i}`, can_show: true, total_stock: 5 }));
    const { h, it } = await E(earlyOpts({ 'item-id': ['item-5', 'item-120'] }), { fan: { picker } });
    assert.equal(seq(h).filter((x) => x === 'POST earlybird/product/list').length, 2, 'found on the second page: the walk stops');
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    const far = await E(earlyOpts({ 'item-id': ['item-249'] }), { fan: { picker } });
    assert.equal(seq(far.h).filter((x) => x === 'POST earlybird/product/list').length, 3);
    const gone = await E(earlyOpts({ 'item-id': ['item-250'] }), { fan: { picker } });
    assert.equal(gone.it.outcome, 'STATE_CONFLICT');
    assert.match(gone.it.detail, /250 items read/);
});

test('early bird create: the platform says no → FAILED with its words and the object read back; a "no" row that nevertheless changed the state → OBSERVED_DESIRED_STATE; a lost answer → INDETERMINATE, the POST not repeated; nothing shows → ACCEPTED_UNVERIFIED after the waits', async () => {
    const no = await E(earlyOpts(), { say: { code: -1, success: false, msg: '商品已参与其他活动', data: null } });
    assert.deepEqual([no.it.outcome, no.st.writes.length, no.out.exitCode, 'undo' in no.it], ['FAILED', 1, 1, false]);
    assert.match(no.it.detail, /商品已参与其他活动/);
    const row = await E(earlyOpts(), { failRow: '商品不可添加' });
    assert.equal(row.it.outcome, 'FAILED', 'the platform said no inside an ok answer and nothing was created');
    assert.match(row.it.detail, /accepted the request but refused the object: 商品不可添加/);
    assert.equal(row.st.writes.length, 1);
    // the platform names a failure yet the activity exists: the read-back decides
    const p = usersPlatform();
    const h = usersHarness((r) => {
        const out = p.handler(r);
        if (r.method === 'POST' && r.pathname.endsWith('/earlybird/upsert')) return { code: 0, success: true, msg: '成功', data: { result: { success: false, code: 9, message: '部分商品失败' } } };
        return out;
    });
    const o = await cmd.run({ ...earlyOpts(), execute: true }, h.ctx);
    assert.equal(o.result.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(o.result.items[0].detail, /failure rows do not mean nothing changed/);
    const lost = await E(earlyOpts(), { lose: true });
    assert.deepEqual([lost.it.outcome, lost.st.writes.length], ['INDETERMINATE', 1]);
    assert.match(lost.it.recheck, /a second send makes a second activity/);
    const ghost = await E(earlyOpts(), { ignoreWrite: true });
    assert.deepEqual([ghost.it.outcome, ghost.st.writes.length, ghost.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000, 2000]]);
});

test('early bird edit: the goods of a 待开始 activity — the rest is sent back as the platform has it; the same goods → NO_CHANGE_NEEDED; a running one, a missing one → nothing sent', async () => {
    const cfg = { fan: { early: [earlybirdRow()] } };
    const pre = await P({ action: 'earlybird-edit', 'rule-id': 'eb-0001', 'item-id': ['item-a2'] });
    assert.deepEqual([pre.h.seen.length, pre.it.request.body.benefit_rule_id, pre.it.request.body.benefit_config, pre.it.request.body.benefit_name], [0, 'eb-0001', '["item-a2"]', '<read at --execute: as the platform has it now>']);
    const done = await E({ action: 'earlybird-edit', 'rule-id': 'eb-0001', 'item-id': ['item-a2'] }, cfg);
    assert.deepEqual(seq(done.h), ['POST display', 'POST earlybird/get', 'POST earlybird/product/list', 'POST earlybird/upsert', 'POST earlybird/get']);
    assert.deepEqual(done.h.seen[3].body, {
        benefit_name: 'xhs-test 早鸟旧', role_type: 'SELLER', claim_start_ts_second: NOW_TS + 86400, claim_end_ts_second: NOW_TS + 86400 * 8, from_level: '1', to_level: '1',
        rule_type: 'EARLY_BIRD_ACTIVITY', benefit_config: '["item-a2"]', benefit_rule_id: 'eb-0001',
    });
    assert.deepEqual([done.it.outcome, done.it.state.items], ['VERIFIED_SUCCESS', { added: ['item-a2'], removed: ['item-a1'] }]);
    assert.equal(done.it.undo, 'xhs fan-group-write --action earlybird-edit --rule-id eb-0001 --item-id item-a1 --execute   (only while it has not started)');
    const same = await E({ action: 'earlybird-edit', 'rule-id': 'eb-0001', 'item-id': ['item-a1'] }, cfg);
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const running = await E({ action: 'earlybird-edit', 'rule-id': 'eb-0001', 'item-id': ['item-a2'] }, { fan: { early: [earlybirdRow({ rule_status: 'VALID' })] } });
    assert.deepEqual([running.it.outcome, running.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(running.it.detail, /only a 待开始 activity is edited here/);
    const missing = await E({ action: 'earlybird-edit', 'rule-id': 'eb-nope', 'item-id': ['item-a2'] }, cfg);
    assert.deepEqual([missing.it.outcome, missing.it.notSent, missing.st.writes.length], ['FAILED', true, 0]);
    assert.match(missing.it.detail, /查询规则不存在/);
    const bad = await E({ action: 'earlybird-edit', 'rule-id': 'eb-0001', 'item-id': ['item-sold'] }, cfg);
    assert.deepEqual([bad.it.outcome, bad.st.writes.length], ['STATE_CONFLICT', 0]);
});

test('discount create: shop-wide and on items — the body, the reads (the 专属折扣 display check, the list, the picker walked), the read-back of tiers, cap and items', async () => {
    const all = await E(discountOpts({ 'cap-yuan': '50' }));
    assert.deepEqual(seq(all.h), ['POST display', 'POST earlybird/query', 'POST earlybird/upsert', 'POST earlybird/query']);
    assert.deepEqual(all.h.seen[0].body, { create_source: 'ARK', type: 'EXCLUSIVE_DISCOUNT' });
    assert.deepEqual(all.h.seen[1].body, { current_page: 1, page_size: 20, rule_type: 'EXCLUSIVE_DISCOUNT', role_type: 'SELLER' });
    assert.deepEqual(all.h.seen[2].body.exclusive_discount_benefit_config, {
        target_config: { target_scope: 'SELLER' }, purchase_limit: { user_max_discount: { limit_type: 1, limit_value: 5000 } },
        steps: [{ min_level: 6, max_level: 10, benefit: 98 }, { min_level: 11, max_level: 15, benefit: 95 }],
    });
    assert.deepEqual([all.it.outcome, all.it.readBack.matched, all.st.writes.length], ['VERIFIED_SUCCESS', ['name', 'startTs', 'endTs', 'scope', 'tiers', 'protection', 'open'], 1]);
    assert.equal(all.it.undo, 'xhs fan-group-write --action activity-end --kind discount --rule-id rule-1-sim --execute');
    const some = await E(discountOpts({ scope: 'items', 'item-id': ['item-a1', 'item-a2'] }));
    assert.deepEqual(seq(some.h), ['POST display', 'POST earlybird/query', 'POST product/query', 'POST earlybird/upsert', 'POST earlybird/query', 'POST exclusive/product/list']);
    assert.deepEqual(some.h.seen[2].body, { current_page: 1, page_size: 100, source: 'EXCLUSIVE_DISCOUNT' });
    assert.deepEqual(some.h.seen[5].body, { current_page: 1, page_size: 500, benefit_rule_id: 'rule-1-sim' });
    assert.ok(some.it.readBack.matched.includes('itemIds'));
    assert.equal(some.it.outcome, 'VERIFIED_SUCCESS');
});

test('discount create: not offered, a twin waiting or running, an item the picker does not offer or cannot show → STATE_CONFLICT, nothing sent; a cap the platform does not keep → ACCEPTED_UNVERIFIED with both values', async () => {
    const off = await E(discountOpts(), { fan: { canDisplay: false } });
    assert.deepEqual([off.it.outcome, off.st.writes.length], ['STATE_CONFLICT', 0]);
    const twin = await E(discountOpts(), { fan: { discount: [discountRow({ rule_name: 'xhs-test 折扣', rule_status: 'VALID' })] } });
    assert.match(twin.it.detail, /already exists and is 进行中/);
    const missing = await E(discountOpts({ scope: 'items', 'item-id': ['item-zzz'] }));
    assert.match(missing.it.detail, /not in the list the page's own picker offers/);
    const sold = await E(discountOpts({ scope: 'items', 'item-id': ['item-sold'] }));
    assert.match(sold.it.detail, /商品已售罄，无法选择/);
    assert.equal(sold.st.writes.length, 0);
    const p = usersPlatform();
    const h = usersHarness((r) => {
        const out = p.handler(r);
        if (r.method === 'POST' && r.pathname.endsWith('/earlybird/upsert')) p.st.fan.discount[0].exclusive_discount_benefit_config.purchase_limit = { user_max_discount: { limit_type: 1, limit_value: 100 } };
        return out;
    });
    const o = await cmd.run({ ...discountOpts({ 'cap-yuan': '50' }), execute: true }, h.ctx);
    assert.equal(o.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(o.result.items[0].readBack.mismatched, [{ field: 'protection', requested: { type: 'amount', value: 5000 }, observed: { type: 'amount', value: 100 } }]);
});

test('discount edit: only what is named changes, the rest of the form is the platform\'s row; an identical form → NO_CHANGE_NEEDED; a running or a missing one → nothing sent; the scope cannot be changed', async () => {
    const cfg = { fan: { discount: [discountRow()] } };
    const done = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', tier: ['6-10:9.5'], 'cap-pieces': '3' }, cfg);
    assert.deepEqual(seq(done.h), ['POST display', 'POST earlybird/get', 'POST earlybird/upsert', 'POST earlybird/get']);
    assert.deepEqual(done.h.seen[2].body, {
        benefit_name: 'xhs-test 折扣旧', role_type: 'SELLER', claim_start_ts_second: NOW_TS + 86400, claim_end_ts_second: NOW_TS + 86400 * 31, rule_type: 'EXCLUSIVE_DISCOUNT', benefit_rule_id: 'dc-0001',
        exclusive_discount_benefit_config: { target_config: { target_scope: 'SELLER' }, purchase_limit: { user_max_discount: { limit_type: 0, limit_value: 3 } }, steps: [{ min_level: 6, max_level: 10, benefit: 95 }] },
    });
    assert.deepEqual([done.it.outcome, done.it.readBack.mismatched], ['VERIFIED_SUCCESS', []]);
    assert.equal(done.it.state.before.name, 'xhs-test 折扣旧');
    const same = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', tier: ['6-10:9.8'] }, cfg);
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const running = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', name: 'x' }, { fan: { discount: [discountRow({ rule_status: 'VALID' })] } });
    assert.deepEqual([running.it.outcome, running.st.writes.length], ['STATE_CONFLICT', 0]);
    const flat = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', 'item-id': ['item-a1'] }, cfg);
    assert.match(flat.it.detail, /a shop-wide discount has no items/);
    const none = await E({ action: 'discount-edit', 'rule-id': 'dc-nope', name: 'x' }, cfg);
    assert.deepEqual([none.it.outcome, none.it.notSent], ['FAILED', true]);
    const bad = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', from: '2026-10-30 10:00:00', to: '2026-10-09 10:00:00' }, cfg);
    assert.match(bad.it.detail, /活动结束时间必须晚于开始时间/);
    await assert.rejects(() => E({ action: 'discount-edit', 'rule-id': 'dc-0001' }), usage, 'nothing to change');
    // an edit that adds an item: the item set is read from the activity and the new item is looked up in the picker
    const scoped = discountRow({ exclusive_discount_benefit_config: { target_config: { target_scope: 'ITEM', item_size: 1 }, steps: [{ min_level: 6, max_level: 10, benefit: 98 }] } });
    const add = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', 'item-id': ['item-a1', 'item-a2'] }, { fan: { discount: [scoped], itemsOfDiscount: { 'dc-0001': ['item-a1'] } } });
    assert.ok(seq(add.h).includes('POST exclusive/product/list') && seq(add.h).includes('POST product/query'));
    assert.deepEqual(add.h.seen.find((x) => x.pathname.endsWith('/earlybird/upsert')).body.exclusive_discount_benefit_config.target_config, { target_scope: 'ITEM', item_ids: ['item-a1', 'item-a2'] });
    assert.equal(add.it.outcome, 'VERIFIED_SUCCESS');
});

test('end an activity: of either kind, read first and read again; an ended one → NO_CHANGE_NEEDED; an unknown id is the platform\'s own "no" (FAILED, nothing sent); the platform ignoring it → ACCEPTED_UNVERIFIED', async () => {
    for (const [kind, key, row] of [['earlybird', 'early', earlybirdRow()], ['discount', 'discount', discountRow()]]) {
        const id = row.rule_id;
        const pre = await P({ action: 'activity-end', kind, 'rule-id': id });
        assert.deepEqual([pre.h.seen.length, pre.it.request.body, pre.r.write.undo], [0, { benefit_rule_id: id, create_source: 'ARK', rule_type: kind === 'earlybird' ? 'EARLY_BIRD_ACTIVITY' : 'EXCLUSIVE_DISCOUNT' }, null]);
        const done = await E({ action: 'activity-end', kind, 'rule-id': id }, { fan: { [key]: [row] } });
        assert.deepEqual(seq(done.h), ['POST earlybird/get', 'POST earlybird/invalid', 'POST earlybird/get']);
        assert.deepEqual([done.it.outcome, done.it.readBack.matched, done.st.writes.length, done.it.state.status, 'undo' in done.it], ['VERIFIED_SUCCESS', ['status'], 1, { before: 'PENDING', after: 'INVALID' }, false]);
        const gone = await E({ action: 'activity-end', kind, 'rule-id': id }, { fan: { [key]: [{ ...row, rule_status: 'INVALID' }] } });
        assert.deepEqual([gone.it.outcome, gone.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
        const ghost = await E({ action: 'activity-end', kind, 'rule-id': id }, { fan: { [key]: [row] }, ignoreWrite: true });
        assert.deepEqual([ghost.it.outcome, ghost.it.readBack.mismatched], ['ACCEPTED_UNVERIFIED', [{ field: 'status', requested: 'INVALID', observed: 'PENDING' }]]);
        const unknown = await E({ action: 'activity-end', kind, 'rule-id': 'nope-0001' }, { fan: { [key]: [row] } });
        assert.deepEqual([unknown.it.outcome, unknown.it.notSent, unknown.st.writes.length], ['FAILED', true, 0]);
        assert.match(unknown.it.detail, /查询规则不存在/);
    }
    await assert.rejects(() => E({ action: 'activity-end', 'rule-id': 'x1' }), usage, 'the kind is asked for');
});

test('coupon create: an 入团券 on an opened group, an 升级券, a 专享券 — the group state and levels are read, the list is read before and after, the row is found by name and kind and every term the list shows is compared', async () => {
    const a = await E(couponOpts({ from: 'now' }));
    assert.deepEqual(seq(a.h), ['POST v1/fans_group/benefit/display', 'POST shopping_fans_group/switch_type', 'POST v1/fans_group/benefit/list', 'POST v1/fans_group/benefit/create', 'POST v1/fans_group/benefit/list']);
    assert.deepEqual(a.h.seen[1].body, { group_type: 3, source: 5, is_query: true }, 'switch_type goes in its query form only');
    // every term the list shows matches; the two it has no column for (each fan's limit, the kind of discount) are said, so the coupon is never VERIFIED until a real row shows them
    assert.deepEqual([a.it.outcome, a.st.writes.length, a.it.readBack.mismatched, a.it.readBack.unverified], ['ACCEPTED_UNVERIFIED', 1, [], []]);
    assert.deepEqual(a.it.readBack.cannotVerify.map((f) => f.field), ['maxReceiveTimes', 'discountType']);
    assert.match(a.it.detail, /sent but not verifiable: maxReceiveTimes, discountType/);
    assert.ok(a.it.readBack.matched.includes('totalStock') && a.it.readBack.matched.includes('discountAmountFen'));
    assert.equal(a.it.undo, 'xhs fan-group-write --action coupon-end --rule-id bf-new-1 --execute');
    assert.equal(a.r.exposure.maxYuan, '500.00');
    assert.deepEqual(a.r.fixedByPage.length, 3);
    const u = await E(couponOpts({ type: 'upgrade', level: '3', threshold: '100', discount: '10', 'use-days': undefined, 'use-same-as-claim': true }));
    const sentUpgrade = u.h.seen.find((s) => s.pathname.endsWith('/benefit/create')).body;
    assert.deepEqual([sentUpgrade.to_level, sentUpgrade.target_levels, 'from_level' in sentUpgrade, u.it.outcome], [3, 3, false, 'ACCEPTED_UNVERIFIED']);
    assert.deepEqual(seq(u.h), ['POST v1/fans_group/benefit/display', 'POST shopping_fans_group/switch_type', 'POST shopping_fans_group/tier/list', 'POST v1/fans_group/benefit/list',
        'POST v1/fans_group/benefit/create', 'POST v1/fans_group/benefit/list'], 'the levels are read for a coupon that names one');
    const x = await E(couponOpts({ type: 'exclusive', 'level-from': '2', 'level-to': '4', stock: 'unlimited' }));
    assert.deepEqual([x.h.seen.find((s) => s.pathname.endsWith('/benefit/create')).body.from_level, x.r.exposure.unlimited, x.it.outcome], [2, true, 'ACCEPTED_UNVERIFIED']);
    assert.ok(x.r.warnings.some((w) => /unlimited stock/.test(w)));
});

test('coupon create: the first 入团券 opens the group — refused without --open-group, allowed with it; any other kind on an unopened group is refused; a group the platform does not offer is refused', async () => {
    const closed = { fan: { opened: false } };
    const without = await E(couponOpts(), closed);
    assert.deepEqual([without.it.outcome, without.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(without.it.detail, /OPEN the shopping fan group.*--open-group/);
    const withFlag = await E(couponOpts({ 'open-group': true }), closed);
    assert.deepEqual([withFlag.it.outcome, withFlag.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.ok(withFlag.r.warnings.some((w) => /opens the shopping fan group/.test(w)));
    const upgrade = await E(couponOpts({ type: 'upgrade', level: '2', 'use-days': undefined, 'use-same-as-claim': true }), closed);
    assert.match(upgrade.it.detail, /create an 入团券 first/);
    const hidden = await E(couponOpts({ 'open-group': true }), { fan: { canDisplay: false } });
    assert.match(hidden.it.detail, /offers no 购物粉丝团 to this shop/);
    assert.equal(hidden.st.writes.length, 0);
});

test('coupon create: a twin of the same name, an overlapping 入团券, a level the group does not have → STATE_CONFLICT; a switch the platform does not keep → ACCEPTED_UNVERIFIED with both values; not shown yet → waits', async () => {
    const twin = await E(couponOpts(), { fan: { benefits: [benefitRow({ benefit_rule_name: 'xhs-test 入团券', benefit_rule_status: 'VALID', claim_start_ts_second: 1, claim_end_ts_second: 2 })] } });
    assert.match(twin.it.detail, /入团券 of this name already exists and is 进行中/);
    const overlap = await E(couponOpts(), { fan: { benefits: [benefitRow({ claim_start_ts_second: NOW_TS, claim_end_ts_second: NOW_TS + 86400 * 60 })] } });
    assert.match(overlap.it.detail, /同一领取时间只能创建一张入团券/);
    const level = await E(couponOpts({ type: 'upgrade', level: '9', 'use-days': undefined, 'use-same-as-claim': true }));
    assert.match(level.it.detail, /level 9 is not one of the group's levels/);
    const renew = await E(couponOpts({ 'auto-renew': true }), { keepRenew: false });
    assert.equal(renew.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(renew.it.readBack.mismatched, [{ field: 'autoRenew', requested: true, observed: false }]);
    const none = await E(couponOpts(), { ignoreWrite: true });
    assert.deepEqual([none.it.outcome, none.h.sleeps], ['ACCEPTED_UNVERIFIED', [2000, 2000, 2000]]);
    const waiting = await E(couponOpts({ from: '2026-10-12 00:00:00' }));
    assert.equal(waiting.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(waiting.it.readBack.mismatched, [], 'nothing differs: what is missing is a column, not a value');
    assert.equal(waiting.it.undo, undefined, 'a 待领取 coupon has no 结束 button yet: no undo is promised');
    assert.match(waiting.it.readBack.info.endable, /生效中/);
});

test('coupon end and 到期设置: read first and again; a 待领取 coupon has no end button; an ended one is done; a switch the row does not offer is refused; already at the state → NO_CHANGE_NEEDED; the platform ignoring it → ACCEPTED_UNVERIFIED', async () => {
    const cfg = { fan: { benefits: [benefitRow()] } };
    const end = await E({ action: 'coupon-end', 'rule-id': 'bf-0001' }, cfg);
    assert.deepEqual(seq(end.h), ['POST v1/fans_group/benefit/list', 'POST v1/fans_group/benefit/invalid', 'POST v1/fans_group/benefit/list']);
    assert.deepEqual([end.h.seen[1].body, end.it.outcome, end.it.state.status], [{ benefit_rule_id: 'bf-0001' }, 'VERIFIED_SUCCESS', { before: 'VALID', after: 'INVALID' }]);
    assert.match((await E({ action: 'coupon-end', 'rule-id': 'bf-0001' }, { fan: { benefits: [benefitRow({ benefit_rule_status: 'PENDING' })] } })).it.detail, /生效中 coupon only/);
    assert.equal((await E({ action: 'coupon-end', 'rule-id': 'bf-0001' }, { fan: { benefits: [benefitRow({ benefit_rule_status: 'INVALID' })] } })).it.outcome, 'NO_CHANGE_NEEDED');
    assert.match((await E({ action: 'coupon-end', 'rule-id': 'bf-9' }, cfg)).it.detail, /not in the platform's coupon list/);
    assert.equal((await E({ action: 'coupon-end', 'rule-id': 'bf-0001' }, { ...cfg, ignoreWrite: true })).it.outcome, 'ACCEPTED_UNVERIFIED');
    const on = await E({ action: 'coupon-ability', 'rule-id': 'bf-0001', ability: 'auto-renew', state: 'on' }, cfg);
    assert.deepEqual([on.h.seen[1].pathname, on.h.seen[1].body, on.it.outcome, on.it.state.autoRenew, on.it.undo],
        ['/api/edith/fans_group/benefit/ability/open', { benefit_rule_id: 'bf-0001', ability_type: 'AUTO_RENEW' }, 'VERIFIED_SUCCESS', { before: false, after: true },
            'xhs fan-group-write --action coupon-ability --rule-id bf-0001 --ability auto-renew --state off --execute']);
    const off = await E({ action: 'coupon-ability', 'rule-id': 'bf-0001', ability: 'expiry-notice', state: 'off' }, cfg);
    assert.deepEqual([off.h.seen[1].pathname, off.h.seen[1].body.ability_type, off.it.outcome], ['/api/edith/fans_group/benefit/ability/close', 'AUTO_NOTIFY', 'VERIFIED_SUCCESS']);
    const same = await E({ action: 'coupon-ability', 'rule-id': 'bf-0001', ability: 'expiry-notice', state: 'on' }, cfg);
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const unsupported = await E({ action: 'coupon-ability', 'rule-id': 'bf-0001', ability: 'auto-renew', state: 'on' }, { fan: { benefits: [benefitRow({ support_auto_renew: false })] } });
    assert.deepEqual([unsupported.it.outcome, unsupported.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.equal((await E({ action: 'coupon-ability', 'rule-id': 'bf-0001', ability: 'auto-renew', state: 'on' }, { ...cfg, ignoreWrite: true })).it.outcome, 'ACCEPTED_UNVERIFIED');
    const failed = await E({ action: 'coupon-ability', 'rule-id': 'bf-0001', ability: 'auto-renew', state: 'on' }, { ...cfg, failRow: '券已结束' });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /券已结束/);
});

test('rename: every level is sent (the unnamed as they are), the group must be offered and opened, the renames left are checked, the same names are NO_CHANGE_NEEDED, the read-back shows the names and the renames left', async () => {
    const done = await E({ action: 'rename', 'group-name': '新团名', 'tier-name': ['2:新二级'] });
    assert.deepEqual(seq(done.h), ['POST v1/fans_group/benefit/display', 'POST shopping_fans_group/switch_type', 'POST shopping_fans_group/tier/list', 'POST shopping_fans_group/tier/update', 'POST shopping_fans_group/tier/list']);
    assert.deepEqual(done.h.seen[3].body, {
        tier_list: [{ tier: 1, name: '等级1名' }, { tier: 2, name: '新二级' }, { tier: 3, name: '等级3名' }, { tier: 4, name: '等级4名' }, { tier: 5, name: '等级5名' }, { tier: 6, name: '等级6名' }],
        shopping_fans_group_name: '新团名',
    });
    assert.deepEqual([done.it.outcome, done.it.readBack.matched, done.it.readBack.info.remainUpdateNum, 'undo' in done.it], ['VERIFIED_SUCCESS', ['groupName', 'tiers'], { before: 3, after: 2 }, false]);
    const pre = await P({ action: 'rename', 'group-name': '新团名' });
    assert.equal(pre.h.seen.length, 0);
    assert.equal(pre.it.request.body.shopping_fans_group_name, '新团名');
    const same = await E({ action: 'rename', 'group-name': '模拟粉丝团', 'tier-name': ['1:等级1名'] });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const spent = await E({ action: 'rename', 'group-name': '新团名' }, { fan: { remain: 0 } });
    assert.match(spent.it.detail, /不可修改，已达 30 天内最大修改次数/);
    const unknown = await E({ action: 'rename', 'tier-name': ['9:九级名'] });
    assert.match(unknown.it.detail, /tier 9 is not one of/);
    const closed = await E({ action: 'rename', 'group-name': '新团名' }, { fan: { opened: false } });
    assert.match(closed.it.detail, /not offered or not opened/);
    assert.deepEqual([spent.st.writes.length, unknown.st.writes.length, closed.st.writes.length], [0, 0, 0]);
    const ghost = await E({ action: 'rename', 'group-name': '新团名' }, { ignoreWrite: true });
    assert.equal(ghost.it.outcome, 'ACCEPTED_UNVERIFIED');
});

test('intimacy task: create turns it on, delete turns it off; a required task stays on; a seventh regular task is refused; already at the state → NO_CHANGE_NEEDED; the read-back is the task list', async () => {
    const on = await E({ action: 'task', 'task-id': '8', state: 'on' });
    assert.deepEqual([on.h.seen[3].pathname, on.h.seen[3].body, on.it.outcome, on.it.state.status, on.it.undo],
        ['/api/edith/shopping_fans_group/task/user/create', { task_id: 8 }, 'VERIFIED_SUCCESS', { before: 0, after: 1 }, 'xhs fan-group-write --action task --task-id 8 --state off --execute']);
    const off = await E({ action: 'task', 'task-id': '1', state: 'off' }, { fan: { tasks: [{ task_id: 1, task_name: 't', status: 1, is_required: false }] } });
    assert.deepEqual([off.h.seen[3].pathname, off.it.outcome], ['/api/edith/shopping_fans_group/task/user/delete', 'VERIFIED_SUCCESS']);
    const required = await E({ action: 'task', 'task-id': '1', state: 'off' });
    assert.deepEqual([required.it.outcome, required.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(required.it.detail, /暂不支持关闭/);
    const full = Array.from({ length: 7 }, (_, i) => ({ task_id: i + 1, task_name: `t${i}`, status: i < 6 ? 1 : 0, is_required: false }));
    const seventh = await E({ action: 'task', 'task-id': '7', state: 'on' }, { fan: { tasks: full } });
    assert.match(seventh.it.detail, /最多可开启 6 个常规任务/);
    const same = await E({ action: 'task', 'task-id': '8', state: 'off' });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    assert.match((await E({ action: 'task', 'task-id': '99', state: 'on' })).it.detail, /not in the platform's task list/);
    assert.equal((await E({ action: 'task', 'task-id': '8', state: 'on' }, { ignoreWrite: true })).it.outcome, 'ACCEPTED_UNVERIFIED');
    const no = await E({ action: 'task', 'task-id': '8', state: 'on' }, { failRow: '任务不可开启' });
    assert.equal(no.it.outcome, 'FAILED');
});

// ════════ edges the first mutation run found unguarded ════════

test('the limits at their edges (options): a cap of 1 元 / 1 件 is kept and 0 is not; 730 use days, a face value equal to its threshold, 999 元 with a threshold and 9999 元 without are allowed', () => {
    const base = { name: 'n', startTs: FROM_TS, endTs: TO_TS, scope: 'all', itemIds: [], tiers: [{ fromLevel: 1, toLevel: 3, discount: 9.5 }] };
    const limitOf = (protection) => discountBody({ ...base, protection }).exclusive_discount_benefit_config;
    assert.deepEqual(limitOf({ type: 'amount', limit: 1 }).purchase_limit, { user_max_discount: { limit_type: 1, limit_value: 100 } });
    assert.deepEqual(limitOf({ type: 'quantity', limit: 1 }).purchase_limit, { user_max_discount: { limit_type: 0, limit_value: 1 } });
    assert.equal('purchase_limit' in limitOf({ type: 'amount', limit: 0 }), false);
    assert.equal('purchase_limit' in limitOf(null), false);
    const c = (o) => couponFromOptions({ type: 'joining', name: 'n', from: '2026-10-09 00:00:00', days: '30', discount: '5', stock: '100', useDays: '7', ...o }, { nowTs: NOW_TS });
    assert.equal(c({ useDays: '730' }).use.days, 730);
    assert.equal(c({ threshold: '100', discount: '100' }).discount, 100, '满 100 减 100: the value equals the threshold');
    assert.equal(c({ threshold: '1000', discount: '999' }).discount, 999);
    assert.equal(c({ threshold: '5', discount: '5' }).discount, 5);
    assert.equal(c({ discount: '9999' }).discount, 9999, '无门槛 up to 9999 元');
    assert.equal(c({ discount: '1' }).discount, 1, '无门槛 from 1 元');
    assert.throws(() => c({ discount: '10000' }), usage);
    assert.throws(() => c({ threshold: '2000', discount: '1000' }), usage);
});

test('the registry at its edges: 20 goods (早鸟购) and 500 goods (专属折扣), 8.6 折, a name of exactly 20 / 30 characters, a 1 元 无门槛 coupon pass; one more, a time in ms, a bad rule id, levels 0 / 1000, a 专享券 with its start above its end, a fractional threshold do not', () => {
    const ids = (n) => Array.from({ length: n }, (_, i) => `item-${i}`);
    const early = (o = {}) => earlybirdBody({ name: 'n', startTs: FROM_TS, endTs: TO_TS, level: 1, itemIds: ['item-a1'], ...o });
    const disc = (o = {}) => discountBody({ name: 'n', startTs: FROM_TS, endTs: TO_TS, scope: 'items', itemIds: ['item-a1'], tiers: [{ fromLevel: 1, toLevel: 3, discount: 9.5 }], protection: null, ...o });
    assert.equal(earlybirdUpsertProblem(early({ itemIds: ids(20) })), null);
    assert.match(earlybirdUpsertProblem(early({ itemIds: ids(21) })), /1 to 20 distinct item ids/);
    assert.equal(earlybirdUpsertProblem(early({ name: 'x'.repeat(20) })), null);
    assert.equal(earlybirdUpsertProblem(discountBody({ ...{ name: 'x'.repeat(30), startTs: FROM_TS, endTs: TO_TS, scope: 'all', itemIds: [], tiers: [{ fromLevel: 1, toLevel: 3, discount: 9.5 }], protection: null } })), null);
    assert.equal(earlybirdUpsertProblem(disc({ itemIds: ids(500) })), null);
    assert.match(earlybirdUpsertProblem(disc({ itemIds: ids(501) })), /1 to 500 distinct item ids/);
    assert.equal(earlybirdUpsertProblem(disc({ tiers: [{ fromLevel: 1, toLevel: 3, discount: 8.6 }] })), null, '8.6 折 is the lowest the page allows');
    assert.equal(earlybirdUpsertProblem(disc({ tiers: [{ fromLevel: 1, toLevel: 20, discount: 9.9 }] })), null, 'LV1 – LV20, 9.9 折');
    assert.match(earlybirdUpsertProblem(disc({ tiers: [{ fromLevel: 0, toLevel: 3, discount: 9.5 }] })), /LV1 – LV20/);
    assert.match(earlybirdUpsertProblem(early({ endTs: 1e11 })), /Unix seconds/, 'a time in milliseconds is not seconds');
    for (const bad of [5, 'a b', '', null]) assert.match(earlybirdUpsertProblem({ ...early(), benefit_rule_id: bad }), /benefit_rule_id/, JSON.stringify(bad));
    const base = { name: '券', startTs: FROM_TS, endTs: FROM_TS + 30 * 86400, threshold: 0, discount: 5, stock: 100, use: { kind: 'days', days: 7 }, autoRenew: false, autoNotify: true };
    const coupon = (o, f = (x) => x) => f(benefitBody({ ...base, type: BENEFIT_TYPE.joining, ...o }));
    assert.equal(benefitCreateProblem(coupon({ discount: 1 })), null, '1 元 无门槛');
    assert.equal(benefitCreateProblem(coupon({ discount: 9999 })), null, '9999 元 无门槛');
    assert.equal(benefitCreateProblem(coupon({ threshold: 100, discount: 100 })), null, 'the value equals the threshold');
    assert.equal(benefitCreateProblem(coupon({ threshold: 1000, discount: 999 })), null);
    assert.equal(benefitCreateProblem(coupon({ type: BENEFIT_TYPE.exclusive, levelFrom: 2, levelTo: 2 })), null, 'a single level');
    assert.equal(benefitCreateProblem(coupon({ use: { kind: 'days', days: 730 } })), null);
    assert.match(benefitCreateProblem(coupon({ use: { kind: 'days', days: 731 } })), /valid_seconds_after_claim/);
    assert.match(benefitCreateProblem(coupon({ threshold: 20, discount: 10 }, (x) => ({ ...x, threshold_amount_fen: 2050 }))), /whole 元/, 'a fractional threshold');
    assert.match(benefitCreateProblem(coupon({}, (x) => ({ ...x, discount_amount_fen: 50 }))), /whole 元/, 'less than 1 元');
    assert.match(benefitCreateProblem(coupon({ type: BENEFIT_TYPE.upgrade, level: 1 }, (x) => ({ ...x, to_level: 0, target_levels: 0 }))), /to_level/);
    assert.match(benefitCreateProblem(coupon({ type: BENEFIT_TYPE.upgrade, level: 1 }, (x) => ({ ...x, to_level: 1000, target_levels: 1000 }))), /to_level/);
    assert.match(benefitCreateProblem(coupon({ type: BENEFIT_TYPE.exclusive, levelFrom: 1, levelTo: 2 }, (x) => ({ ...x, from_level: 3 }))), /from_level and to_level/);
    assert.match(benefitCreateProblem(coupon({ type: BENEFIT_TYPE.exclusive, levelFrom: 1, levelTo: 2 }, (x) => { const { from_level: _f, ...rest } = x; return rest; })), /from_level and to_level/);
    assert.match(benefitCreateProblem(coupon({ type: BENEFIT_TYPE.exclusive, levelFrom: 1, levelTo: 2 }, (x) => ({ ...x, from_level: 0 }))), /from_level and to_level/);
    assert.match(benefitCreateProblem(coupon({ type: BENEFIT_TYPE.exclusive, levelFrom: 1, levelTo: 2 }, (x) => ({ ...x, to_level: 1000 }))), /from_level and to_level/);
});

test('the strict readers at their edges: a step without one of its three numbers, an answer without its total, a numeric rule id of 1, a missing activity in earlybird/get, the label of the picker in its failure — each is named, never skipped', () => {
    const row = (steps) => ({ rule_id: 'dc-1', exclusive_discount_benefit_config: { target_config: { target_scope: 'SELLER' }, steps } });
    assert.equal(readRuleRow(row([{ min_level: 1, max_level: 3, benefit: 95 }]), RULE_TYPE.discount).tiers.length, 1);
    for (const bad of [{ max_level: 3, benefit: 95 }, { min_level: 1, benefit: 95 }, { min_level: 1, max_level: 3 }, null, 'x']) {
        assert.throws(() => readRuleRow(row([bad]), RULE_TYPE.discount), mismatch, JSON.stringify(bad));
    }
    for (const kind of ['earlybird', 'discount']) {
        assert.throws(() => readItemPicker({ early_bird_info_item_list: [], product_info_item_list: [] }, kind), (e) => mismatch(e) && /has no totalCount/.test(e.message), kind);
    }
    const failing = { result: { success: false, message: '无权限' } };
    assert.throws(() => readItemPicker(failing, 'earlybird'), (e) => /earlybird\/product\/list/.test(e.message) && /无权限/.test(e.message));
    assert.throws(() => readItemPicker(failing, 'discount'), (e) => /product\/query/.test(e.message) && !/earlybird/.test(e.message));
    assert.equal(readBenefitRow({ benefit_rule_id: 1 }).id, '1');
    assert.throws(() => readBenefitRow({ benefit_rule_id: 0 }), mismatch);
    assert.throws(() => readBenefitRow({ benefit_rule_id: 'a b' }), mismatch);
    assert.throws(() => readRuleGet({ result: { success: true } }, RULE_TYPE.earlybird), (e) => mismatch(e) && /has no benefitRuleItem/.test(e.message));
});

test('the preview says what it will send: the early bird\'s window, how a coupon is used, what a switch does; --no-notify reaches the body; an option of another action is refused even as a list', async () => {
    const pre = await P(earlyOpts());
    assert.deepEqual(pre.r.window, { from: FROM, to: TO, zone: 'Asia/Shanghai' });
    const days = await P(couponOpts());
    assert.equal(days.r.use, '领取后 7 天');
    assert.equal((await P(couponOpts({ 'use-days': undefined, 'use-same-as-claim': true }))).r.use, '和领取时间一致');
    assert.equal(days.it.request.body.auto_notify, true);
    assert.equal((await P(couponOpts({ 'no-notify': true }))).it.request.body.auto_notify, false);
    const abil = (o) => P({ action: 'coupon-ability', 'rule-id': 'bf-0001', ...o });
    assert.match((await abil({ ability: 'auto-renew', state: 'on' })).r.reaches, /identical to this one whenever it nears its end/);
    assert.match((await abil({ ability: 'auto-renew', state: 'off' })).r.reaches, /stops creating a new identical coupon/);
    assert.match((await abil({ ability: 'expiry-notice', state: 'on' })).r.reaches, /站内信 reminds the seller 48 hours/);
    assert.match((await abil({ ability: 'expiry-notice', state: 'off' })).r.reaches, /no 站内信 reminder/);
    for (const o of [{ action: 'task', 'task-id': '8', state: 'on', 'item-id': ['item-a1'] }, { action: 'coupon-end', 'rule-id': 'bf-1', tier: ['6-10:9.8'] },
        { action: 'activity-end', kind: 'earlybird', 'rule-id': 'eb-1', 'tier-name': ['1:一级名'] }]) {
        await assert.rejects(() => P(o), (e) => usage(e) && /does not take/.test(e.message), JSON.stringify(o));
    }
});

test('a task on a group that is not opened or not offered is refused before the task list is read', async () => {
    const a = await E({ action: 'task', 'task-id': '8', state: 'on' }, { fan: { opened: false } });
    assert.deepEqual([a.it.outcome, a.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(a.it.detail, /not offered or not opened/);
    assert.equal(seq(a.h).includes('POST shopping_fans_group/task/list'), false);
    const b = await E({ action: 'task', 'task-id': '8', state: 'on' }, { fan: { canDisplay: false } });
    assert.deepEqual([b.it.outcome, b.st.writes.length], ['STATE_CONFLICT', 0]);
});

test('the reads are the page\'s requests, byte for byte: earlybird/get asks a discount with role_type and an early bird without; the lists ask 20 a page', async () => {
    const find = (h, suffix) => JSON.stringify(h.seen.find((x) => x.pathname.endsWith(suffix)).body);
    const e = await E({ action: 'earlybird-edit', 'rule-id': 'eb-0001', 'item-id': ['item-a2'] }, { fan: { early: [earlybirdRow()] } });
    assert.equal(find(e.h, '/earlybird/get'), '{"benefit_rule_id":"eb-0001","rule_type":"EARLY_BIRD_ACTIVITY"}');
    const d = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', name: 'xhs-test 新名' }, { fan: { discount: [discountRow()] } });
    assert.equal(find(d.h, '/earlybird/get'), '{"benefit_rule_id":"dc-0001","rule_type":"EXCLUSIVE_DISCOUNT","role_type":"SELLER"}');
    const c = await E(couponOpts({ from: 'now' }));
    assert.equal(find(c.h, '/benefit/list'), '{"current_page":1,"page_size":20}');
    const q = await E(earlyOpts());
    assert.equal(find(q.h, '/earlybird/query'), '{"current_page":1,"page_size":20,"rule_type":"EARLY_BIRD_ACTIVITY","role_type":"SELLER"}');
});

test('lists that cannot be read whole are refused, never judged from part: an activity list, a coupon list, a discount\'s item set; the page caps (50 pages of 20)', async () => {
    const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
    const ended = { rule_status: 'INVALID' };
    for (const [o, cfg, re] of [
        [earlyOpts(), { fan: { early: [earlybirdRow(ended)], earlyTotal: 40 } }, /早鸟购 list was not read whole/],
        [discountOpts(), { fan: { discount: [discountRow(ended)], discountTotal: 40 } }, /专属折扣 list was not read whole/],
        [couponOpts({ from: 'now' }), { fan: { benefits: [benefitRow({ benefit_rule_status: 'INVALID' })], benefitTotal: 40 } }, /coupon list was not read whole/],
        [earlyOpts(), { fan: { early: many(1001, (i) => earlybirdRow({ rule_id: `eb-${i}`, rule_status: 'INVALID' })) } }, /早鸟购 list was not read whole/],
        [discountOpts(), { fan: { discount: many(1001, (i) => discountRow({ rule_id: `dc-${i}`, rule_status: 'INVALID' })) } }, /专属折扣 list was not read whole/],
        [couponOpts({ from: 'now' }), { fan: { benefits: many(1001, (i) => benefitRow({ benefit_rule_id: `bf-${i}`, benefit_rule_status: 'INVALID' })) } }, /coupon list was not read whole/],
    ]) {
        const a = await E(o, cfg);
        assert.deepEqual([a.it.outcome, a.it.notSent, a.st.writes.length], ['FAILED', true, 0], String(re));
        assert.match(a.it.detail, re);
    }
    // 1000 rows are 50 full pages: read whole, so the write goes (the list read back after it holds 1001 rows, more than the cap: that read is what cannot be whole)
    const whole = await E(earlyOpts(), { fan: { early: many(1000, (i) => earlybirdRow({ rule_id: `eb-${i}`, rule_status: 'INVALID' })) } });
    assert.deepEqual([whole.st.writes.length, whole.it.notSent, whole.it.outcome], [1, undefined, 'ACCEPTED_UNVERIFIED']);
    // the item set of a discount: the platform's total must be what came back
    const scoped = discountRow({ exclusive_discount_benefit_config: { target_config: { target_scope: 'ITEM', item_size: 1 }, steps: [{ min_level: 6, max_level: 10, benefit: 98 }] } });
    const bad = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', name: 'xhs-test 新名' }, { fan: { discount: [scoped], itemsOfDiscount: { 'dc-0001': ['item-a1'] }, exclusiveTotal: 5 } });
    assert.deepEqual([bad.it.outcome, bad.it.notSent, bad.st.writes.length], ['FAILED', true, 0]);
    assert.match(bad.it.detail, /reports 5 items for the activity but returned 1/);
    const good = await E({ action: 'discount-edit', 'rule-id': 'dc-0001', name: 'xhs-test 新名' }, { fan: { discount: [scoped], itemsOfDiscount: { 'dc-0001': ['item-a1'] } } });
    assert.equal(good.it.outcome, 'VERIFIED_SUCCESS');
});

test('the picker walk: 30 pages of 100 are read at most (an item on page 30 is found, one on page 31 is "not read" — not "not offered"), the 101st row is on page 2, a total that lies ends on the empty page', async () => {
    const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
    const picker = (n) => many(n, (i) => ({ item_id: `item-${i}`, name: `商品${i}`, can_show: true, total_stock: 5 }));
    const countPages = (h) => seq(h).filter((x) => x === 'POST earlybird/product/list').length;
    const p30 = await E(earlyOpts({ 'item-id': ['item-2950'] }), { fan: { picker: picker(3001) } });
    assert.deepEqual([p30.it.outcome, countPages(p30.h)], ['VERIFIED_SUCCESS', 30]);
    const p31 = await E(earlyOpts({ 'item-id': ['item-3000'] }), { fan: { picker: picker(3001) } });
    assert.equal(p31.it.outcome, 'STATE_CONFLICT');
    assert.match(p31.it.detail, /part of the page's picker list that was read \(3000 of 3001 items\)/);
    assert.equal(countPages(p31.h), 30);
    const p100 = await E(earlyOpts({ 'item-id': ['item-zzz'] }), { fan: { picker: picker(100) } });
    assert.equal(p100.it.outcome, 'STATE_CONFLICT');
    assert.equal(countPages(p100.h), 1, 'a list of exactly one page is read once: the walk stops when it has read the total');
    const p101 = await E(earlyOpts({ 'item-id': ['item-100'] }), { fan: { picker: picker(101) } });
    assert.deepEqual([p101.it.outcome, countPages(p101.h)], ['VERIFIED_SUCCESS', 2]);
    const lie = await E(earlyOpts({ 'item-id': ['item-zzz'] }), { fan: { picker: picker(3), pickerTotal: 500 } });
    assert.equal(lie.it.outcome, 'STATE_CONFLICT');
    assert.match(lie.it.detail, /not in the list the page's own picker offers/);
    assert.deepEqual([countPages(lie.h), lie.st.writes.length], [2, 0]);
    // the same walk for a 专属折扣 (product/query with its source)
    const d = await E(discountOpts({ scope: 'items', 'item-id': ['item-100'] }), { fan: { picker: picker(101) } });
    assert.equal(d.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(seq(d.h).filter((x) => x === 'POST product/query').length, 2);
});

test('fan-group-items rows, whole: an early bird with its levels, a discount on items with a cap in 元 and one in 件, a 专享券 with a use window, no stock limit, claimed count and levels; a blank --view is refused', async () => {
    const scope = (limit) => ({ target_config: { target_scope: 'ITEM', item_ids: ['item-a1'], item_size: 1 }, ...(limit ? { purchase_limit: { user_max_discount: limit } } : {}), steps: [{ min_level: 1, max_level: 3, benefit: 95 }] });
    const cfg = {
        fan: {
            early: [earlybirdRow({ from_level: '2', to_level: '2' })],
            discount: [discountRow({ rule_id: 'dc-0002', exclusive_discount_benefit_config: scope({ limit_type: 1, limit_value: 5000 }) }),
                discountRow({ rule_id: 'dc-0003', exclusive_discount_benefit_config: scope({ limit_type: 0, limit_value: 3 }) })],
            benefits: [benefitRow({
                benefit_rule_id: 'bf-0002', benefit_rule_type: 'EXCLUSIVE_COUPON', benefit_rule_status: 'PENDING', use_time_type: 1, use_start_ts_second: NOW_TS, use_end_ts_second: NOW_TS + 86400 * 10,
                valid_seconds_after_claim: 0, total_stock: -1, claimed_amount: 7, from_level: '2', to_level: '4', threshold_amount_fen: 10000, discount_amount_fen: 1000,
            }), benefitRow({
                benefit_rule_id: 'bf-0003', use_time_type: 2, valid_seconds_after_claim: undefined, use_start_ts_second: NOW_TS, use_end_ts_second: NOW_TS + 86400 * 10,
            })],
        },
    };
    const { r } = await runUsers(items, { view: 'all' }, cfg);
    assert.deepEqual(r.earlybird.rows[0], { id: 'eb-0001', name: 'xhs-test 早鸟旧', status: 'PENDING', statusText: '待开始', from: '2026-10-09 14:35:50', to: '2026-10-16 14:35:50', fromLevel: '2', toLevel: '2', itemIds: ['item-a1'] });
    const [amount, quantity] = r.discount.rows;
    assert.deepEqual([amount.scope, amount.itemIds, amount.itemSize, amount.cap, quantity.cap], ['items', ['item-a1'], 1, { yuanPerFan: 50 }, { piecesPerFan: 3 }]);
    assert.deepEqual(r.coupons.rows[0], {
        id: 'bf-0002', kind: '专享券', type: 'EXCLUSIVE_COUPON', name: 'xhs-test 入团券旧', status: 'PENDING', statusText: '待开始', claimFrom: '2026-10-07 14:35:50', claimTo: '2026-11-06 14:35:50',
        thresholdYuan: '100.00', discountYuan: '10.00', use: { from: '2026-10-08 14:35:50', to: '2026-10-18 14:35:50' }, totalStock: 'unlimited', claimed: 7, fromLevel: '2', toLevel: '4',
        autoRenew: false, supportAutoRenew: true, autoNotify: true, supportAutoNotify: true,
    });
    const third = r.coupons.rows[1];
    assert.deepEqual([third.id, 'use' in third, 'useDaysAfterClaim' in third], ['bf-0003', false, false], 'a use window is read only for use time type 1, a number of days only for type 2');
    await assert.rejects(() => runUsers(items, { view: '' }), usage);
});

test('a row that says its own rule type must be of the type asked: a list that did not keep to the filter is a changed answer, not a mixed list; a row that says nothing is taken as asked', () => {
    const early = { rule_id: 'x1', rule_name: 'n', rule_type: 'EARLY_BIRD_ACTIVITY' };
    assert.equal(readRuleRow(early, RULE_TYPE.earlybird).id, 'x1');
    assert.throws(() => readRuleRow(early, RULE_TYPE.discount), (e) => mismatch(e) && /not EXCLUSIVE_DISCOUNT/.test(e.message));
    assert.throws(() => readRulePage({ total_count: 1, benefit_rule_item_list: [{ rule_id: 'x2', rule_type: 'EXCLUSIVE_DISCOUNT' }] }, RULE_TYPE.earlybird), mismatch);
    assert.equal(readRuleRow({ rule_id: 'x2', rule_name: 'n' }, RULE_TYPE.discount).id, 'x2');
});

test('usage: an action is required and only its own options are accepted; a write never goes over direct HTTP (flag or environment) and nothing is read or announced; nothing but the page\'s own bodies is ever sent', async () => {
    for (const bad of [{ action: undefined }, { action: 'delete' }, { action: 'task', 'task-id': '8', state: 'on', name: 'x' }, { action: 'earlybird-create', ...{ name: 'n' }, tier: ['1-2:9.5'] },
        { action: 'coupon-end', 'rule-id': 'bf-1', stock: '5' }, { action: 'activity-end', kind: 'earlybird', 'rule-id': 'a b' }]) {
        const p = usersPlatform();
        const h = usersHarness(p.handler);
        await assert.rejects(() => cmd.run({ ...bad, execute: true }, h.ctx), usage, JSON.stringify(bad));
        assert.equal(h.seen.length, 0);
    }
    for (const [o, env] of [[{ transport: 'http' }, {}], [{}, { XHS_TRANSPORT: 'http' }], [{ 'http-acceptance': true }, {}]]) {
        const p = usersPlatform();
        const h = usersHarness(p.handler);
        h.ctx.env = env;
        await assert.rejects(() => cmd.run({ ...earlyOpts(), execute: true, ...o }, h.ctx), usage, JSON.stringify([o, env]));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
    // every write a run sent was one the page sends: the registry accepted it (a run that sent something it should not would have thrown WRITE_GUARD)
    const all = await E(couponOpts());
    assert.equal(all.h.seen.filter((s) => s.method === 'POST' && /\/create$/.test(s.pathname)).length, 1);
});

test('fan-group-items: the levels, tasks, activities and coupons as the page lists them — ids and states only, no item names or images, no seller identity; a view is asked for by name', async () => {
    const cfg = {
        fan: { early: [earlybirdRow()], discount: [discountRow()], benefits: [benefitRow()] },
    };
    const { r, h } = await runUsers(items, {}, cfg);
    assert.deepEqual(Object.keys(r).filter((k) => ['state', 'tiers', 'tasks', 'earlybird', 'discount', 'coupons'].includes(k)), ['state', 'tiers', 'tasks', 'earlybird', 'discount', 'coupons']);
    assert.deepEqual(r.state, { canDisplay: true, opened: true });
    assert.deepEqual([r.tiers.groupName, r.tiers.remainUpdateNum, r.tiers.levels.length], ['模拟粉丝团', 3, 6]);
    assert.deepEqual([r.tasks.total, r.tasks.on, r.tasks.rows[0]], [4, 1, { taskId: 1, name: '必选任务', on: true, required: true }]);
    assert.deepEqual([r.earlybird.rows[0].id, r.earlybird.rows[0].statusText, r.earlybird.rows[0].itemIds, r.earlybird.rows[0].from], ['eb-0001', '待开始', ['item-a1'], '2026-10-09 14:35:50']);
    assert.deepEqual([r.discount.rows[0].tiers, r.discount.rows[0].scope, r.discount.rows[0].cap], [[{ levels: 'LV6-LV10', discount: 9.8 }], 'all', null]);
    assert.deepEqual([r.coupons.rows[0].kind, r.coupons.rows[0].discountYuan, r.coupons.rows[0].totalStock, r.coupons.rows[0].useDaysAfterClaim, r.coupons.rows[0].supportAutoRenew], ['入团券', '5.00', 100, 7, true]);
    assert.ok(seq(h).includes('POST shopping_fans_group/switch_type'));
    const text = JSON.stringify(r);
    assert.deepEqual(SECRETS.filter((s) => text.includes(s)), []);
    assert.equal(/商品[甲乙丙丁]|example\.invalid/.test(text), false, 'no item names or image links');
    const one = await runUsers(items, { view: 'tasks' }, cfg);
    assert.deepEqual(Object.keys(one.r).filter((k) => ['tiers', 'earlybird', 'coupons'].includes(k)), []);
    assert.deepEqual(seq(one.h), ['POST shopping_fans_group/task/list']);
    await assert.rejects(() => runUsers(items, { view: 'nope' }), usage);
    const empty = await runUsers(items, { view: 'earlybird' });
    assert.deepEqual(empty.r.earlybird, { total: 0, rows: [] }, 'the platform leaves the list out when the total is 0');
});

test('through the CLI: the preview needs no browser; a missing option, an unknown action, --transport http exit 2 without touching it; both commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86400000));
        const argv = ['fan-group-write', '--action', 'earlybird-create', '--name', 'xhs-test 早鸟', '--from', `${day(1)} 10:00:00`, '--to', `${day(8)} 10:00:00`, '--item-id', 'item-a1'];
        const pre = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).summary.overall, 'PREVIEW_ONLY');
        for (const bad of [argv.slice(0, 4), [...argv.slice(0, 2), 'delete', ...argv.slice(3)], [...argv, '--transport', 'http', '--execute'], [...argv, '--force'], ['fan-group-write']]) {
            assert.equal((await cli(bad, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, bad.join(' '));
        }
        assert.equal(chrome.count(), 0);
        const help = (await cli(['--help'], {})).stdout;
        assert.match(help, /\n  fan-group-write /);
        assert.match(help, /\n  fan-group-items /);
        assert.match((await cli(['fan-group-write', '--help'], {})).stdout, /Not built: creating the/);
    } finally { await chrome.close(); }
});
