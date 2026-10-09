import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAccountFacts } from '../src/commands/qianchuan/create-reads.mjs';
import { readEditAccountFacts } from '../src/commands/qianchuan/edit-form-reads.mjs';
import { PAGE_TEXTS, PLAN_TEXTS, SHOP_PLAN_NOTICE, pickerFactsOf, pickerRow as heldRow, projectRow, readPickerFacts } from '../src/commands/qianchuan/product-picker.mjs';
import {
    LOOKUP_PAGE_SIZE, NO_TAKEOVER_WORDS, PRECHECK_EVIDENCE, TAKEOVER_NOT_READ_WORDS, blockedText, consultPicker, judgePicks, openPrecheck, picksReport, plansText, precheckHelp, readPicks,
    reconsultPicker, takeoverWords,
} from '../src/commands/qianchuan/product-precheck.mjs';
import { SITES } from '../src/sites.mjs';
import * as create from './qianchuan-create-helpers.mjs';
import * as edit from './qianchuan-edit-form-helpers.mjs';

// The module the two commands share (src/commands/qianchuan/product-precheck.mjs): the picker's rules turned into a verdict for the products of a plan, on their own — the pure functions, the lookups
// against a fake platform, and the optional capture of the two start-up answers that spares the check a second pair of requests. The commands' behaviour is in qianchuan-create-precheck.test.mjs and
// qianchuan-edit-products-precheck.test.mjs. Every id, name and number here is made up.

const { P1, P2, P3 } = create;
const AWEME = create.AWEME;
const C = '1000000000000000301';
const N = '1000000000000000302';
const O = '1000000000000000303';
const OFFICIAL = { official: true };

/** The picker's projection of a row, as the module judges it: the platform's row (the fake's), checked and held as the page holds it, then projected. */
const rowOf = (id, spec = {}) => ({ id, row: projectRow(heldRow(create.pickerRow(id, spec), 'row'), OFFICIAL, 'row') });

const startUp = () => ({ info: { accountInfo: { ecpAccountType: 1 } }, white: {} });

test('plansText names the plans that hold a product by kind, in the order 控成本, 放量, 乘方, and says nothing for none', () => {
    assert.equal(plansText({ custom: C, nobid: N, overall: O }), `控成本 ${C}, 放量 ${N}, 乘方 ${O}`);
    assert.equal(plansText({ custom: null, nobid: N, overall: null }), `放量 ${N}`);
    assert.equal(plansText({ custom: C, nobid: null, overall: O }), `控成本 ${C}, 乘方 ${O}`);
    assert.equal(plansText({ custom: null, nobid: null, overall: null }), '');
    assert.equal(plansText({}), '', 'a missing key is none');
});

test('blockedText: the page\'s sentence with the picker\'s reasons and the plans by kind; where the page writes none, what the picker flagged — said to be no page words', () => {
    const plan = rowOf(P2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createRoi2LimitAdIdByNobid: N } });
    assert.equal(blockedText(plan), `商品选择器不可选 ${P2}：${PLAN_TEXTS.customAndNobid}（existing-plan；已有计划 控成本 ${C}, 放量 ${N}）`);
    const flagOnly = rowOf(P2, { info: { isRoi2Limit: true, isCreateRoi2Limit: true } });
    assert.equal(blockedText(flagOnly), `商品选择器不可选 ${P2}：选择器把这一行置灰，页面没有在行下写原因（existing-plan / roi2-limit）`);
    const gray = rowOf(P2, { row: { grayOutCheckResults: [{ type: 10, desc: '平台的原话' }] } });
    assert.equal(blockedText(gray), `商品选择器不可选 ${P2}：平台的原话（gray-out）`);
});

test('blockedText for a product held only by a 乘方 plan (the sweep of VALIDATION section 36): the page has no plan sentence for it, so the platform\'s gray-out words are what it shows — and the plan is named by kind', () => {
    const grayOut = { row: { grayOutCheckResults: [{ type: 24, desc: '平台的原话乙' }] } };
    // no 控成本 / 放量 plan id: the page's plan sentence has nothing to say (module 39349 `U` reads the 乘方 id only beside a 控成本 one); the row is unavailable by the gray-out alone
    const alone = rowOf(P2, { info: { createOverallMarketingLimitAdId: O }, ...grayOut });
    assert.deepEqual([alone.row.available, alone.row.unavailableBecause, alone.row.reason.kind], [false, ['gray-out'], 'gray-out']);
    assert.equal(blockedText(alone), `商品选择器不可选 ${P2}：平台的原话乙（gray-out；已有计划 乘方 ${O}）`);
    // with the flag as well, the reasons say so
    const flagged = rowOf(P2, { info: { isCreateRoi2Limit: true, createOverallMarketingLimitAdId: O }, ...grayOut });
    assert.equal(blockedText(flagged), `商品选择器不可选 ${P2}：平台的原话乙（gray-out / existing-plan；已有计划 乘方 ${O}）`);
    // beside a 控成本 plan the page writes its own 乘方 sentence, and both plans are named
    const both = rowOf(P2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createOverallMarketingLimitAdId: O } });
    assert.equal(blockedText(both), `商品选择器不可选 ${P2}：${PLAN_TEXTS.overall}（existing-plan；已有计划 控成本 ${C}, 乘方 ${O}）`);
});

test('judgePicks: unavailable blocks, an available product in the 全店托管 plan is a takeover, a sentence that does not gray the row and a missing isCreateRoi2Limit are hints — an unavailable product that is also in the shop plan is blocked, not a takeover', () => {
    const plain = rowOf(P1);
    const blocked = rowOf(P2, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } });
    const held = rowOf(P3, { info: { isInUniPromShop: true } });
    const sentence = rowOf('1000000000000000014', { info: { roi2ShopAuthStatus: 0 } });
    const unseen = rowOf('1000000000000000015', { info: { isCreateRoi2Limit: undefined } });
    const both = rowOf('1000000000000000016', { info: { isInUniPromShop: true, isCreateRoi2Limit: true, createRoi2LimitAdId: C } });
    const idOnly = rowOf('1000000000000000017', { info: { isCreateRoi2Limit: false, createRoi2LimitAdId: C, createRoi2LimitAdIdByNobid: N } });
    const judged = judgePicks([plain, blocked, held, sentence, unseen, both, idOnly]);
    assert.deepEqual(judged.blocked, [blockedText(blocked), blockedText(both)]);
    assert.deepEqual(judged.takeover, [P3]);
    assert.equal(judged.hints.length, 3);
    assert.match(judged.hints[0], /页面在行下写了「.*」（shop-authorization），但没有把这一行置灰，可以选/);
    assert.match(judged.hints[1], /选品器的行里没有 isCreateRoi2Limit.*看不到这个商品已有的计划/);
    assert.equal(judged.hints[2], `商品 1000000000000000017：行里写着已有计划（控成本 ${C}, 放量 ${N}），但 isCreateRoi2Limit 不是 true；页面只在这个标志为 true 时才把行置灰、写计划的话，所以页面让选，这里也没有挡`);
    assert.deepEqual(judgePicks([]), { blocked: [], takeover: [], hints: [] });
    assert.deepEqual(judgePicks([plain]), { blocked: [], takeover: [], hints: [] }, 'a plain product has nothing to say');
});

test('picksReport keeps what the picker said about a product and nothing of the product: no name, price, stock, category, tags, shop or channel figures', () => {
    const r = rowOf(P2, { info: { name: '测试金丝雀商品名', shopName: '测试金丝雀店铺', priceLower: 987654, isCreateRoi2Limit: true, createRoi2LimitAdId: C } });
    const [shown] = picksReport([r]);
    assert.deepEqual(Object.keys(shown).sort(), ['available', 'existingPlans', 'flags', 'grayOut', 'id', 'inShopPlan', 'reason', 'shopAuthorization', 'unavailableBecause']);
    assert.ok(!JSON.stringify(shown).includes('金丝雀') && !JSON.stringify(shown).includes('987654'));
    assert.equal(shown.existingPlans.custom, C);
});

test('takeoverWords: the page\'s notice, the products named, singular and plural; the other two sentences are about a run that read the picker and one that could not', () => {
    const one = takeoverWords([P1]);
    assert.ok(one.includes(`The picker marks ${P1} as held by the shop's 全店托管 plan (isInUniPromShop)`));
    assert.ok(one.includes(`「${SHOP_PLAN_NOTICE}」`));
    assert.match(one, /this plan takes it over — the 全店托管 plan stops delivering it; running with --execute is that confirmation, and the 全店托管 plan is NOT read back here\.$/);
    const two = takeoverWords([P1, P2]);
    assert.ok(two.includes(`The picker marks ${P1}, ${P2} as held`));
    assert.match(two, /takes them over — the 全店托管 plan stops delivering them/);
    assert.ok(NO_TAKEOVER_WORDS.includes('marks none of the products as held') && NO_TAKEOVER_WORDS.includes('排除商品') && NO_TAKEOVER_WORDS.includes(SHOP_PLAN_NOTICE));
    assert.ok(TAKEOVER_NOT_READ_WORDS.includes('was not read for this run') && TAKEOVER_NOT_READ_WORDS.includes(SHOP_PLAN_NOTICE));
});

test('openPrecheck builds the lookups from the start-up answers and the 抖音号 row without a request; what the drawer would do differently is NOT_MODELLED, what it cannot read is SCHEMA_MISMATCH, a missing input is a programming error', () => {
    const row = create.awemeRow();
    const check = openPrecheck({ awemeId: AWEME, awemeRow: row, ...startUp() });
    assert.equal(check.awemeId, AWEME);
    assert.equal(check.setup.tab, 1);
    assert.equal(check.setup.official, true, 'authTypes has 1');
    assert.equal(check.setup.singleVideoAuth, false);
    const daren = () => openPrecheck({ awemeId: AWEME, awemeRow: row, info: { accountInfo: { ecpAccountType: 2 } }, white: {} });
    assert.throws(daren, (e) => e.code === 'NOT_MODELLED' && e.exitCode === 1 && /BuyinEcDaren.*no write was sent/.test(e.message));
    assert.throws(() => openPrecheck({ awemeId: AWEME, awemeRow: create.awemeRow({ authTypes: [4], allianceInfo: { isAllianceTalent: true } }), ...startUp() }), (e) => e.code === 'NOT_MODELLED');
    assert.throws(() => openPrecheck({ awemeId: AWEME, awemeRow: row, info: { accountInfo: {} }, white: {} }), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => openPrecheck({ awemeId: AWEME, awemeRow: row, info: {}, white: {} }), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => openPrecheck({ awemeId: AWEME, awemeRow: row, info: startUp().info, white: { inStarWhiteList: 'yes' } }), (e) => e.code === 'SCHEMA_MISMATCH');
    for (const missing of [{ awemeId: undefined }, { awemeId: '' }, { awemeId: 5 }, { awemeRow: null }, { info: undefined }, { white: null }, { info: [] }]) {
        assert.throws(() => openPrecheck({ awemeId: AWEME, awemeRow: row, ...startUp(), ...missing }), TypeError, JSON.stringify(missing));
    }
});

test('readPicks asks for the ids one after the other, in order, with the lookup page size — and an empty list asks nothing', async () => {
    const state = create.fresh();
    let inFlight = 0;
    let most = 0;
    const order = [];
    const inner = create.platform(state);
    const factory = create.pageFactory(async (req) => {
        if (req.url.pathname === create.P.listProducts) {
            inFlight += 1;
            most = Math.max(most, inFlight);
            order.push(req.url.searchParams.get('keyword'));
            await new Promise((resolve) => setTimeout(resolve, 5));
            inFlight -= 1;
        }
        return inner(req);
    });
    const t = factory.make(SITES.qianchuan);
    const account = { aavid: create.AAVID, gfversion: create.GFVERSION };
    const check = openPrecheck({ awemeId: AWEME, awemeRow: create.awemeRow(), ...startUp() });
    const picks = await readPicks(t, account, check, [P2, P1]);
    assert.deepEqual(picks.map((p) => p.id), [P2, P1]);
    assert.deepEqual(order, [P2, P1]);
    assert.equal(most, 1, 'never two lookups at once');
    assert.equal(LOOKUP_PAGE_SIZE, 30);
    assert.ok(factory.sent.every((s) => s.query.pageSize === String(LOOKUP_PAGE_SIZE)));
    assert.deepEqual(await readPicks(t, account, check, []), []);
    assert.equal(factory.sent.length, 2);
    t.close();
});

test('consultPicker and reconsultPicker: the first round judges and reports, the second refuses an unavailable or newly held product and records what it saw', async () => {
    const state = create.fresh({ picker: { [P2]: { info: { isInUniPromShop: true } } } });
    const factory = create.pageFactory(create.platform(state));
    const t = factory.make(SITES.qianchuan);
    const account = { aavid: create.AAVID, gfversion: create.GFVERSION };
    const first = await consultPicker(t, account, { awemeId: AWEME, awemeRow: create.awemeRow(), ...startUp(), ids: [P1, P2] });
    assert.deepEqual([first.blocked, first.takeover, first.hints], [[], [P2], []]);
    assert.deepEqual([first.report.asked, first.report.listProducts, first.report.beforeSend], [true, 2, null]);
    assert.deepEqual(first.report.products.map((x) => [x.id, x.available, x.inShopPlan]), [[P1, true, false], [P2, true, true]]);
    // nothing changed: go on, and the report says what the second round saw
    assert.equal(await reconsultPicker(t, account, first), null);
    assert.deepEqual(first.report.beforeSend, {
        listProducts: 2, products: [{ id: P1, available: true, unavailableBecause: [], inShopPlan: false }, { id: P2, available: true, unavailableBecause: [], inShopPlan: true }],
    });
    // P1 has become unavailable
    state.picker[P1] = { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N } };
    const reason = await reconsultPicker(t, account, first);
    assert.match(reason, /^the product picker, read again immediately before the send, marks a product unavailable: 商品选择器不可选 .*放量投放计划.*; nothing was sent$/);
    assert.deepEqual(first.report.beforeSend.products[0].unavailableBecause, ['existing-plan']);
    // P2 has become unavailable too: BOTH are named, in the order of the plan's products, joined by "; " (naming the first only would hide the second)
    state.picker[P2] = { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } };
    assert.equal(
        await reconsultPicker(t, account, first),
        `the product picker, read again immediately before the send, marks a product unavailable: ${blockedText(rowOf(P1, state.picker[P1]))}; ${blockedText(rowOf(P2, state.picker[P2]))}; nothing was sent`,
    );
    assert.match(blockedText(rowOf(P1, state.picker[P1])), new RegExp(`^商品选择器不可选 ${P1}：`));
    assert.match(blockedText(rowOf(P2, state.picker[P2])), new RegExp(`^商品选择器不可选 ${P2}：`));
    assert.deepEqual(first.report.beforeSend.products.map((x) => [x.id, x.available]), [[P1, false], [P2, false]]);
    state.picker[P2] = { info: { isInUniPromShop: true } };
    // P1 is held instead, which the first round did not announce
    state.picker[P1] = { info: { isInUniPromShop: true } };
    assert.match(await reconsultPicker(t, account, first), new RegExp(`now marks ${P1} as held by the shop's 全店托管 plan.*nothing was sent — run the command again$`));
    // a product held in the first round and not in the second: the announcement covers it
    state.picker[P1] = {};
    state.picker[P2] = {};
    assert.equal(await reconsultPicker(t, account, first), null);
    t.close();
});

test('pickerFactsOf is readPickerFacts without the requests: the same facts and the same SCHEMA_MISMATCH for the same answers', async () => {
    const state = create.fresh({ whitelist: { inStarWhiteList: true, supermarket_supplier_adv: true, hitProductNobidAllowList: false } });
    const factory = create.pageFactory(create.platform(state));
    const t = factory.make(SITES.qianchuan);
    const account = { aavid: create.AAVID, gfversion: create.GFVERSION };
    const read = await readPickerFacts(t, account);
    assert.deepEqual(read.ecpAccountType, 1);
    assert.equal(read.flags.inStarWhiteList, true);
    assert.deepEqual(pickerFactsOf({ accountInfo: { ecpAccountType: 1 } }, { inStarWhiteList: true, supermarket_supplier_adv: true }), read);
    assert.deepEqual(factory.sent.map((s) => s.path), [create.P.userInfo, create.P.whitelist]);
    for (const [info, white, says] of [
        [{}, {}, /"accountInfo" is missing, not an object/],
        [{ accountInfo: {} }, {}, /"accountInfo\.ecpAccountType" is missing, not an integer/],
        [{ accountInfo: { ecpAccountType: 1.5 } }, {}, /"accountInfo\.ecpAccountType" is a number \(1\.5\), not an integer/],
        [{ accountInfo: { ecpAccountType: 1 } }, { inStarOrAllianceWhiteList: 1 }, /"inStarOrAllianceWhiteList" is a number \(1\), not true\/false/],
    ]) assert.throws(() => pickerFactsOf(info, white), says);
    t.close();
});

test('the two start-up reads hand over the answers they read when asked to, and read the same, return the same and ask the same without: create-reads readAccountFacts and edit-form-reads readEditAccountFacts', async () => {
    for (const [name, fn, helpers] of [['readAccountFacts', readAccountFacts, create], ['readEditAccountFacts', readEditAccountFacts, edit]]) {
        const make = () => helpers.pageFactory(helpers.platform(helpers.fresh()));
        const a = make();
        const b = make();
        const ta = a.make(SITES.qianchuan);
        const tb = b.make(SITES.qianchuan);
        const account = { aavid: helpers.AAVID, gfversion: helpers.GFVERSION };
        const keep = {};
        const withKeep = await fn(ta, account, keep);
        const without = await fn(tb, account);
        assert.deepEqual(withKeep, without, `${name}: the facts are the same`);
        assert.deepEqual(a.sent.map((s) => [s.method, s.url, s.headers, s.body]), b.sent.map((s) => [s.method, s.url, s.headers, s.body]), `${name}: the requests are the same`);
        assert.equal(a.sent.length, 2);
        assert.equal(keep.info.accountInfo.ecpAccountType, 1, `${name}: user/info's data`);
        assert.ok(Object.hasOwn(keep.white, name === 'readAccountFacts' ? 'hitProductNobidAllowList' : 'uni_modify_delivery_date'), `${name}: get-whitelist's data`);
        assert.deepEqual(Object.keys(keep).sort(), ['info', 'white']);
        assert.equal(Object.hasOwn(withKeep, 'info') || Object.hasOwn(withKeep, 'white'), false, `${name}: the answers are not part of the facts`);
        ta.close();
        tb.close();
    }
});

test('a start-up answer that fails stops the read before the next, with or without the capture (the picker\'s account type is not asked of it)', async () => {
    const state = create.fresh({ abParams: '{not json' });
    const factory = create.pageFactory(create.platform(state));
    const t = factory.make(SITES.qianchuan);
    const keep = {};
    await assert.rejects(readAccountFacts(t, { aavid: create.AAVID, gfversion: create.GFVERSION }, keep), /not valid JSON/);
    assert.deepEqual(factory.sent.map((s) => s.path), [create.P.userInfo], 'get-whitelist was not asked');
    assert.deepEqual(Object.keys(keep), ['info'], 'what was read is kept, nothing more');
    t.close();
});

const AFTER_GATES = 'immediately before the send, after the gates';

test('precheckHelp says who is checked, the request count N and 2N and where the second round stands, what blocks, what stops (a preview too), what is not blocked, and the one exception to that', () => {
    const text = precheckHelp({ products: 'every product the plan names', again: AFTER_GATES }).replace(/\s+/g, ' ').trim();
    for (const words of [
        /reads that mark for every product the plan names: ONE GET list-products per product/,
        new RegExp(`「${PAGE_TEXTS.undeliveredOnly}」 off, so that a product with a plan is listed WITH its reason`),
        /That is N requests before it decides \(a preview makes them too\) and the same N again immediately before the send, after the gates: 2N extra requests for a run that sends/,
        /BLOCKS the plan with the page's own words and the plans that hold it by kind \(控成本 \/ 放量 \/ 乘方/,
        /PRODUCT_NOT_FOUND.*SCHEMA_MISMATCH.*NOT_MODELLED.*STOP the run: nothing is let through as unknown \(a preview stops the same way, with the error and no result\)/,
        /is NOT blocked \(the page lets the operator pick it\)/,
        // the one exception: the second round finds a product held that the first did not mark (the announced takeover would not cover it)
        /The one exception is the second round: a product it finds held that the first round did not mark \(so the takeover announced before the send would not cover it\) stops the run with STATE_CONFLICT, nothing sent — run the command again\.$/,
    ]) assert.match(text, words);
    assert.ok(precheckHelp({ products: 'every product being ADDED', again: AFTER_GATES }).includes('for every product being ADDED:'));
    // where the second round stands is the caller's to say: it is a sentence of the help, not a constant
    assert.match(precheckHelp({ products: 'x', again: 'at some other place' }).replace(/\s+/g, ' '), /and the same N again at some other place: 2N extra requests/);
    for (const bad of [{ products: 'x' }, { again: AFTER_GATES }, { products: '', again: AFTER_GATES }, { products: 'x', again: '' }, { products: 'x', again: 5 }, undefined]) {
        assert.throws(() => precheckHelp(bad), TypeError, JSON.stringify(bad));
    }
});

test('PRECHECK_EVIDENCE says what the picker has shown on the wire and what it has not: unavailable products (VALIDATION section 36) yes, a product held by the 全店托管 plan and a missing shop authorization no', () => {
    assert.match(PRECHECK_EVIDENCE, /^B — the request and the answer are what the page's code builds and reads/);
    assert.match(PRECHECK_EVIDENCE, /list-products answered live on 2026-10-09 for a 抖音号's product list \(three pages\), for two searches by id/);
    assert.match(PRECHECK_EVIDENCE, /and for a sweep of a whole product list, which also returned products marked unavailable because existing plans hold them, 乘方 plans \(existingPlans\.overall\) among those plans \(docs\/VALIDATION\.md section 36\)/);
    assert.match(PRECHECK_EVIDENCE, /; a product held by the shop's 全店托管 plan \(isInUniPromShop\) and a missing shop authorization have not been seen on the wire$/);
    assert.doesNotMatch(PRECHECK_EVIDENCE, /the unavailable, held and authorization states have not been seen/, 'the unavailable state HAS been seen');
    assert.ok(!/\d{10,}/.test(PRECHECK_EVIDENCE), 'no account figure or id in a sentence every result and every help text repeats');
});
