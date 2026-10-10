import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import { readAccountFacts } from '../src/commands/qianchuan/create-reads.mjs';
import { readPairRow } from '../src/commands/qianchuan/create-reads-overall.mjs';
import { consultOverallPicker, judgeOverallPick, reconsultOverallPicker } from '../src/commands/qianchuan/create-picker-overall.mjs';
import {
    AAVID, GFVERSION, P, PA, PB, U1, U2, fresh, pageFactory, pairRow, pickerRow, platform,
} from './qianchuan-create-overall-helpers.mjs';

// The pre-check that keeps this command from publishing over another plan (create-picker-overall.mjs). Publishing a 商品乘方 plan "deletes the mutually exclusive 全域 plans (如有)" — the page's own
// dialog says so — and the multi form's 抖音号 row does NOT refuse a pair a 全域 plan holds (the live read of 2026-10-09, R3), so the tool reads the picker the 全域 create reads (list-products, one
// GET per pair, the product's id as the keyword) and REFUSES a pair that ANY plan holds: a 控成本 全域 plan (the page's own alternative is plan-upgrade-overall), a 放量 全域 plan, a 乘方 plan; a
// product the shop's 全店托管 plan holds; a row whose answer cannot show whether a plan holds it; whatever the picker grays out. Every id, name and number here is made up.

const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };

/** The first round, as the command makes it: the account's start-up answers, the pairs' rows of the multi form's list, then the picker. */
async function consult(state, pairs) {
    const factory = pageFactory(platform(state));
    const t = factory.make(SITES.qianchuan);
    const keep = {};
    await readAccountFacts(t, ACCOUNT, keep);
    const rows = [];
    for (const [productId, awemeUid] of pairs) rows.push(await readPairRow(t, ACCOUNT, { productId, awemeUid }));
    factory.sent.length = 0;
    const first = await consultOverallPicker(t, ACCOUNT, { pairs: pairs.map(([productId, awemeUid]) => ({ productId, awemeUid })), rows, info: keep.info, white: keep.white });
    return { factory, t, first, state };
}
const held = (over) => ({ info: { isCreateRoi2Limit: true, ...over } });

test('a free pair: ONE list-products GET (the product\'s id as the keyword, the 抖音号 of the pair), nothing blocked, the second round asks the same again and finds nothing', async () => {
    const { factory, t, first } = await consult(fresh(), [[PA, U1]]);
    assert.deepEqual(first.blocked, []);
    assert.deepEqual(factory.sent.map((s) => [s.method, s.path, s.query.keyword]), [['GET', P.listProducts, PA]]);
    assert.equal(factory.sent[0].query.awemeId, U1, 'the lookup is the drawer\'s for THIS pair\'s 抖音号');
    assert.equal(first.report.asked, true);
    assert.equal(first.report.listProducts, 1);
    assert.equal(first.report.undeliveredOnly, false, '「只看未投放商品」 is off: a product that a plan holds must be listed');
    assert.deepEqual(first.report.products.map((p) => [p.productId, p.awemeUid, p.available]), [[PA, U1, true]]);
    assert.equal(first.report.beforeSend, null);
    factory.sent.length = 0;
    assert.equal(await reconsultOverallPicker(t, ACCOUNT, first), null);
    assert.deepEqual(factory.sent.map((s) => s.path), [P.listProducts], 'the second round: the same single request');
    assert.deepEqual(first.report.beforeSend.products.map((p) => [p.productId, p.awemeUid, p.available]), [[PA, U1, true]]);
});

test('a pair a 全域 · 控成本 plan holds is REFUSED, naming the plan and the page\'s own alternative — plan-upgrade-overall, which upgrades that plan in place', async () => {
    const { first } = await consult(fresh({ picker: { [PA]: held({ createRoi2LimitAdId: '1000000000000000555' }) } }), [[PA, U1]]);
    assert.equal(first.blocked.length, 1);
    const [reason] = first.blocked;
    assert.match(reason, new RegExp(PA));
    assert.match(reason, /控成本 1000000000000000555/);
    assert.match(reason, /plan-upgrade-overall --id 1000000000000000555/);
    assert.match(reason, /受互斥影响的放量投放-全域投放计划、控成本投放-全域投放计划将被删除/);
    assert.match(reason, /不可恢复/);
    assert.match(reason, /当前商品在该抖音号下已存在全域推商品-控成本投放计划/, 'the sentence the page writes under the row');
});

test('a pair a 放量 全域 plan holds is refused (no in-place upgrade: the page creates another plan for it), a pair a 乘方 plan holds is refused (change that plan instead), and one held by several is refused once with all of them', async () => {
    const nobid = (await consult(fresh({ picker: { [PA]: held({ createRoi2LimitAdIdByNobid: '1000000000000000556' }) } }), [[PA, U1]])).first.blocked;
    assert.equal(nobid.length, 1);
    assert.match(nobid[0], /放量 1000000000000000556/);
    assert.doesNotMatch(nobid[0], /plan-upgrade-overall/, 'a 放量 plan is not upgraded in place by this tool');
    assert.match(nobid[0], /放量计划没有原地升级的办法（页面的升级会另建一条乘方计划，这个工具不做）/);
    const overall = (await consult(fresh({ picker: { [PA]: held({ createOverallMarketingLimitAdId: '1000000000000000557' }) } }), [[PA, U1]])).first.blocked;
    assert.equal(overall.length, 1);
    assert.match(overall[0], /乘方 1000000000000000557/);
    assert.match(overall[0], /plan-budget|plan-roi|plan-rename/, 'the commands that change a 乘方 plan');
    assert.doesNotMatch(overall[0], /plan-upgrade-overall/);
    const both = (await consult(fresh({ picker: { [PA]: held({ createRoi2LimitAdId: '1000000000000000555', createOverallMarketingLimitAdId: '1000000000000000557' }) } }), [[PA, U1]])).first.blocked;
    assert.equal(both.length, 1);
    assert.match(both[0], /控成本 1000000000000000555/);
    assert.match(both[0], /乘方 1000000000000000557/);
    // a pair a 乘方 plan holds is not upgraded to 乘方 again: the page's own text under such a row (module 39349) calls the holder a 乘方 plan, so the advice is the one for a 乘方 plan only
    assert.doesNotMatch(both[0], /plan-upgrade-overall/, 'no upgrade is advised for a pair that a 乘方 plan holds');
    assert.match(both[0], /这个组合已经有乘方计划，要改它用 qianchuan plan-budget/);
});

test('the advice never contradicts itself: plan-upgrade-overall is named for a 控成本 全域 plan only when no 乘方 plan holds the pair too (the row carries both ids whenever a 乘方 plan holds it, module 39349)', () => {
    const row = (existingPlans) => ({
        available: false, unavailableBecause: ['existing-plan'], reason: null, inShopPlan: false, existingPlans: { custom: null, nobid: null, overall: null, ...existingPlans }, flags: { isCreateRoi2Limit: true, isRoi2Limit: false },
    });
    const text = (existingPlans) => judgeOverallPick({ id: PA, awemeUid: U1, row: row(existingPlans) });
    // the same id in both fields (the 乘方 plan listed as both), and two different ids: a 乘方 plan holds the pair either way
    for (const overall of ['1000000000000000555', '1000000000000000557']) {
        const reason = text({ custom: '1000000000000000555', overall });
        assert.doesNotMatch(reason, /plan-upgrade-overall/, `custom 555, overall ${overall}`);
        assert.match(reason, /这个组合已经有乘方计划/);
        assert.match(reason, new RegExp(`乘方 ${overall}`));
    }
    // a 控成本 plan alone, and a 控成本 plan beside a 放量 one: the upgrade is the page's own way
    assert.match(text({ custom: '1000000000000000555' }), /plan-upgrade-overall --id 1000000000000000555/);
    assert.match(text({ custom: '1000000000000000555', nobid: '1000000000000000556' }), /plan-upgrade-overall --id 1000000000000000555/);
    assert.doesNotMatch(text({ overall: '1000000000000000557' }), /plan-upgrade-overall/);
});

test('a plan named in the row is enough even where the picker does not gray the row out (isCreateRoi2Limit false): the 全域 create lets that through, this command does not', async () => {
    const { first } = await consult(fresh({ picker: { [PA]: { info: { isCreateRoi2Limit: false, createRoi2LimitAdId: '1000000000000000555' } } } }), [[PA, U1]]);
    assert.equal(first.blocked.length, 1);
    assert.match(first.blocked[0], /控成本 1000000000000000555/);
});

test('a product the shop\'s 全店托管 plan holds is refused: what a 乘方 publish does to that plan was never read', async () => {
    const { first } = await consult(fresh({ picker: { [PA]: { info: { isInUniPromShop: true } } } }), [[PA, U1]]);
    assert.equal(first.blocked.length, 1);
    assert.match(first.blocked[0], /全店托管/);
    assert.match(first.blocked[0], /isInUniPromShop/);
    assert.match(first.blocked[0], new RegExp(PA));
});

test('a row that cannot show whether a plan holds the pair (no isCreateRoi2Limit in the answer) is refused: the page reads it as "not limited", and publishing may delete a plan', async () => {
    const { first } = await consult(fresh({ picker: { [PA]: { info: { isCreateRoi2Limit: undefined } } } }), [[PA, U1]]);
    assert.equal(first.blocked.length, 1);
    assert.match(first.blocked[0], /isCreateRoi2Limit/);
    assert.match(first.blocked[0], /needCreateRoi2LimitStatus/);
});

test('whatever else the picker marks unavailable is refused with the page\'s words (the sentence under the row, or the flags when the page writes none)', async () => {
    const gray = await consult(fresh({ picker: { [PA]: { row: { grayOutCheckResults: [{ type: 8, desc: '' }] } } } }), [[PA, U1]]);
    assert.equal(gray.first.blocked.length, 1);
    assert.match(gray.first.blocked[0], /商品选择器不可选/);
    assert.match(gray.first.blocked[0], new RegExp(PA));
    const auth = await consult(fresh({ picker: { [PA]: { info: { roi2ShopAuthStatus: 2 } } } }), [[PA, U1]]);
    assert.equal(auth.first.blocked.length, 1);
    assert.match(auth.first.blocked[0], /商品选择器不可选/);
});

test('several pairs: one lookup per pair, each with its 抖音号, one reason per refused pair — the others are not blocked by it', async () => {
    const state = fresh({ picker: { [PB]: held({ createRoi2LimitAdId: '1000000000000000555' }) } });
    const { factory, first } = await consult(state, [[PA, U1], [PB, U2], [PA, U2]]);
    assert.equal(factory.sent.length, 3, 'one GET per pair');
    assert.deepEqual(factory.sent.map((s) => [s.query.keyword, s.query.awemeId]), [[PA, U1], [PB, U2], [PA, U2]]);
    assert.equal(first.blocked.length, 1);
    assert.match(first.blocked[0], new RegExp(PB));
    assert.deepEqual(first.report.products.map((p) => [p.productId, p.awemeUid, p.available]), [[PA, U1, true], [PB, U2, false], [PA, U2, true]]);
});

test('the pick of a pair is judged on its own: judgeOverallPick returns the reason or null', () => {
    const row = (over = {}) => ({
        available: true, unavailableBecause: [], reason: null, inShopPlan: false, existingPlans: { custom: null, nobid: null, overall: null }, flags: { isCreateRoi2Limit: false, isRoi2Limit: false }, ...over,
    });
    assert.equal(judgeOverallPick({ id: PA, awemeUid: U1, row: row() }), null);
    assert.match(judgeOverallPick({ id: PA, awemeUid: U1, row: row({ existingPlans: { custom: '1', nobid: null, overall: null } }) }), /plan-upgrade-overall --id 1\b/);
    assert.match(judgeOverallPick({ id: PA, awemeUid: U1, row: row({ inShopPlan: true }) }), /全店托管/);
    assert.match(judgeOverallPick({ id: PA, awemeUid: U1, row: row({ flags: { isCreateRoi2Limit: null, isRoi2Limit: null } }) }), /isCreateRoi2Limit/);
    assert.match(judgeOverallPick({ id: PA, awemeUid: U1, row: row({ available: false, unavailableBecause: ['gray-out'], reason: { kind: 'gray-out', text: '该商品不可用' } }) }), /该商品不可用/);
    // the reason names the pair
    assert.match(judgeOverallPick({ id: PA, awemeUid: U1, row: row({ inShopPlan: true }) }), new RegExp(U1));
});

test('the SECOND round, immediately before the send: a plan that appeared in between stops the send with the reason, a pair still free passes — and a read that breaks is thrown (the write base then sends nothing)', async () => {
    const { first, t, state } = await consult(fresh(), [[PA, U1], [PB, U2]]);
    state.picker[PB] = held({ createOverallMarketingLimitAdId: '1000000000000000557' });
    const reason = await reconsultOverallPicker(t, ACCOUNT, first);
    assert.match(reason, /read again immediately before the send/);
    assert.match(reason, /乘方 1000000000000000557/);
    assert.match(reason, /nothing was sent/);
    assert.deepEqual(first.report.beforeSend.products.map((p) => [p.productId, p.available]), [[PA, true], [PB, false]]);
    // a product the picker stops listing: the read throws, nothing is sent
    state.picker[PA] = null;
    await assert.rejects(reconsultOverallPicker(t, ACCOUNT, first), (err) => err instanceof DyError && err.code === 'PRODUCT_NOT_FOUND');
});

test('a product the picker does not list stops the run (PRODUCT_NOT_FOUND), and an account or 抖音号 whose drawer is another request (NOT_MODELLED) does too — nothing is let through as unknown', async () => {
    await assert.rejects(consult(fresh({ picker: { [PA]: null } }), [[PA, U1]]), (err) => err instanceof DyError && err.code === 'PRODUCT_NOT_FOUND');
    await assert.rejects(consult(fresh({ accountInfo: { ecpAccountType: 2 } }), [[PA, U1]]), (err) => err instanceof DyError && err.code === 'NOT_MODELLED' && /not a 抖店 account/.test(err.message));
    await assert.rejects(consult(fresh({ pairRows: { [`${PA}:${U1}`]: pairRow(U1, PA, { authTypes: [], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } }) } }), [[PA, U1]]), (err) => err instanceof DyError && err.code === 'NOT_MODELLED' && /联盟达人/.test(err.message));
});

test('a pair whose row the multi list did not offer has no drawer to build the lookup from: it is not looked up (the command blocks it for that reason)', async () => {
    const { factory, first } = await consult(fresh({ pairRows: { [`${PA}:${U1}`]: null } }), [[PA, U1], [PB, U2]]);
    assert.deepEqual(factory.sent.map((s) => s.query.keyword), [PB]);
    assert.deepEqual(first.report.products.map((p) => p.productId), [PB]);
    assert.deepEqual(first.blocked, []);
});

test('pickerRow of the fixture lists the made-up row the way the picker\'s page code reads it (the fake is not a second opinion)', () => {
    const row = pickerRow(PA, { info: { isCreateRoi2Limit: true } });
    assert.equal(row.productInfo.id, PA);
    assert.equal(row.productInfo.isCreateRoi2Limit, true);
});
