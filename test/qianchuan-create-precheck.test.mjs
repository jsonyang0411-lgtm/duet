import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { AUTH_ACTIONS, GRAY_OUT_TEXTS, PAGE_TEXTS, PLAN_TEXTS, SHOP_PLAN_NOTICE } from '../src/commands/qianchuan/product-picker.mjs';
import { PRECHECK_EVIDENCE } from '../src/commands/qianchuan/product-precheck.mjs';
import {
    AAVID, AWEME, CREATE, GFVERSION, NAME, NOBID_WHITELIST, P, P1, P2, P3, PICK, PICKS, ROI_READ, SHOP, awemeRow, closedAll, flags, fresh, item, makeGo, makeGoRecordingStderr, nobidFlags, pageFactory,
    pickerRow, platform, product, raw, runCommand, writesOf,
} from './qianchuan-create-helpers.mjs';

// The product picker's check in `qianchuan plan-create-uni-product` (QC-06-a): before the verdict (a preview makes the reads too) and again immediately before the send, the command reads the picker for each
// product of the plan, as the page's 「添加商品」 drawer does, and decides by the picker's own rules (product-picker.mjs, product-precheck.mjs): a product it marks unavailable BLOCKS the plan with the page's
// own words, a product it marks as held by the shop's 全店托管 plan is NOT blocked (the page lets the operator pick it) but is said, a product it does not list or an answer of another shape STOPS the run.
// The fake platform answers list-products in the shape the page's code reads (no capture holds that request's rows); every id, name and number here is made up.

const go = makeGo(cmd, 'plan-create-uni-product');
const goRec = makeGoRecordingStderr(cmd, 'plan-create-uni-product');
const P4 = '1000000000000000014';
const P6 = '1000000000000000016';
const C = '1000000000000000301';
const N = '1000000000000000302';
const O = '1000000000000000303';
const nobidFresh = (over = {}) => fresh({ whitelist: NOBID_WHITELIST, ...over });
const asked = (r, path) => r.factory.sent.filter((s) => s.path === path);
const picksOf = (r) => asked(r, P.listProducts);
/** The state in which product `id` has the picker row `row` (see pickerRow). */
const pick = (id, row) => ({ picker: { [id]: row } });
/** The two bid types the same verdict must come out for: the picker's request carries none and the page's rule does not look at one. */
const BIDS = [['控成本', flags, fresh], ['放量', nobidFlags, nobidFresh]];

// ---------------------------------------------------------------------------------------------------------------------
// The requests

test('a lookup is the drawer\'s own request: GET list-products, the product id as the keyword, 「只看未投放商品」 off, the drawer\'s constants, the account appended — one per product, in the plan\'s order, after get-product-detail', async () => {
    const r = await go(flags(), fresh());
    assert.equal(r.code, 0, r.err);
    const lookups = picksOf(r);
    assert.deepEqual(lookups.map((s) => s.query.keyword), [P1, P2], 'one per product, in the order of the plan');
    for (const s of lookups) {
        assert.equal(s.method, 'GET');
        assert.equal(s.body, null, 'a GET without a body');
        // every key, its value and the drawer's key order (the 「全部」 tab's fetch params, then module 88089's), aavid and gfversion appended last
        assert.deepEqual([...new URL(s.url).searchParams.entries()], [
            ['keyword', s.query.keyword], ['sortField', 'audit_time'], ['sortType', 'desc'], ['page', '1'], ['pageSize', '30'],
            ['awemeId', AWEME], ['tab', '1'], ['isAwemeSingleVideoAuth', '0'], ['createRoi2LimitProduct', 'false'], ['filterNotDeliveryProduct', 'false'],
            ['needRoi2ShopAuthInitStatus', 'false'], ['needCosRatio', 'false'], ['needUniPromShopInfo', 'true'], ['isNeedImageAggregateProduct', 'true'],
            ['useProductListInfo', 'true'], ['needUnadvertisedDays', 'false'], ['campaignTypeView', '1'], ['campaignScene', '0'], ['needRoi2LimitStatus', 'false'],
            ['needCreateRoi2LimitStatus', 'true'], ['adlabMode', '1'], ['needShopLimitStatus', 'true'], ['needRelatedStarTask', 'false'], ['needDrivenUsers', 'false'],
            ['needCanDeliveryVerticalImage', 'true'], ['aavid', AAVID], ['gfversion', GFVERSION],
        ]);
    }
    assert.ok(!/paginationType|sceneSource/.test(lookups[0].url), 'the keys the page leaves undefined are not sent');
    const order = r.seen;
    assert.ok(order.indexOf(`POST ${P.productDetail}`) < order.indexOf(PICK) && order.lastIndexOf(PICK) < order.indexOf(`POST ${P.nameExists}`), 'after get-product-detail, before the name checks');
    assert.equal(r.json().reads.picker.undeliveredOnly, false);
    closedAll(r);
});

test('the account type and the flags the drawer is built from are the start-up answers the run has already read: user/info and get-whitelist are asked ONCE, and their flags reach the lookups', async () => {
    const plain = await go(flags(), fresh());
    assert.equal(asked(plain, P.userInfo).length, 1);
    assert.equal(asked(plain, P.whitelist).length, 1);
    // the 抖音号 and the whitelist decide the lookups as they decide the drawer: single-video authorization (authTypes has 4), 星选 (inStarWhiteList), 佣金率 (a 联盟达人 with either flag)
    const state = fresh({
        whitelist: { hitProductNobidAllowList: false, uni_material_unlimited: false, inStarWhiteList: true, inStarOrAllianceWhiteList: true, dualCommissionCreationDeliveryLogic: false },
        awemes: [awemeRow({ authTypes: [3, 4], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })],
    });
    const r = await go(flags(), state);
    assert.equal(r.code, 0, r.err);
    for (const s of picksOf(r)) {
        assert.equal(s.query.isAwemeSingleVideoAuth, '1', 'authTypes has 4');
        assert.equal(s.query.needRelatedStarTask, 'true', 'inStarWhiteList');
        assert.equal(s.query.needCosRatio, 'true', 'a 联盟达人 and inStarOrAllianceWhiteList');
        assert.equal(s.query.createRoi2LimitProduct, 'false', 'a product with a plan is listed with its reason, whatever the account');
    }
    assert.equal(asked(r, P.userInfo).length, 1);
    assert.equal(asked(r, P.whitelist).length, 1);
    // a supermarket supplier has no 「只看未投放商品」 box (it sends false); the lookups send false all the same
    const supplier = await go(flags(), fresh({ whitelist: { hitProductNobidAllowList: false, uni_material_unlimited: false, supermarket_supplier_adv: true } }));
    assert.deepEqual([...new Set(picksOf(supplier).map((s) => s.query.createRoi2LimitProduct))], ['false']);
});

test('THE REQUEST COUNT: one lookup per product before the verdict (a preview stops there), the same again just before the send — N and 2N; none for a product get-product-detail does not know, none when the 抖音号 is not found', async () => {
    const state = (over = {}) => fresh({ products: { ...fresh().products, [P4]: product(P4) }, ...over });
    for (const n of [1, 2, 3]) {
        const ids = [P1, P2, P4].slice(0, n);
        const argv = flags({ '--product': ids.join(',') });
        const preview = await go(argv, state());
        assert.equal(preview.code, 0, preview.err);
        assert.deepEqual(picksOf(preview).map((s) => s.query.keyword), ids, `${n} product(s): a preview asks once each`);
        const run = await go([...argv, '--execute'], state());
        assert.equal(run.code, 0, run.err);
        assert.deepEqual(picksOf(run).map((s) => s.query.keyword), [...ids, ...ids], `${n} product(s): 2N for a run that sends`);
        assert.equal(run.json().reads.picker.listProducts, n, 'the result says how many lookups the first round made');
        assert.equal(run.json().reads.picker.beforeSend.listProducts, n, 'and the second');
        assert.equal(preview.json().reads.picker.beforeSend, null, 'a preview has no second round');
    }
    // a run that is blocked before the send makes the first round only
    const blocked = await go([...flags(), '--execute'], fresh({ takenNames: new Set([NAME]) }));
    assert.equal(picksOf(blocked).length, 2);
    // a product get-product-detail does not know is not asked (it is blocked anyway, and the picker would not list it): only P1 is
    const unknown = await go(flags({ '--product': `${P1},${P6}` }), fresh());
    assert.deepEqual(picksOf(unknown).map((s) => s.query.keyword), [P1]);
    assert.deepEqual(unknown.json().blocked, [`商品详情里没有这些商品：${P6}`], 'the verdict is the usual one');
    const none = await go(flags({ '--product': P6 }), fresh());
    assert.equal(picksOf(none).length, 0);
    assert.deepEqual(none.json().reads.picker, { asked: false, why: 'get-product-detail found none of the products' });
    // no 抖音号 row, no drawer to build the lookups from
    const noAweme = await go(flags(), fresh({ awemes: [] }));
    assert.equal(picksOf(noAweme).length, 0);
    assert.equal(noAweme.json().reads.picker.asked, false);
    assert.match(noAweme.json().reads.picker.why, /the 抖音号 was not found/);
    assert.match(noAweme.json().blocked[0], /抖音号不在本账户绑定的抖音号里/);
    assert.match(noAweme.json().platformEffects[1], /The picker was not read for this run, so which products are held is not known/);
});

// ---------------------------------------------------------------------------------------------------------------------
// What the picker marks unavailable: BLOCKED with the page's words, nothing sent

const REASONS = [
    // [what, the platform's row for P2, the page's words (null: the page writes none), the picker's reasons, the plans named by kind]
    ['gray-out, the page\'s words for a known type (23, mutual exclusion)', { row: { grayOutCheckResults: [{ type: 23, desc: '平台另说' }] } }, GRAY_OUT_TEXTS[23], ['gray-out'], ''],
    ['gray-out, the page\'s words for another type (8, the shop experience score)', { row: { grayOutCheckResults: [{ type: 8 }] } }, GRAY_OUT_TEXTS[8], ['gray-out'], ''],
    ['gray-out, a type the page has no words for: the platform\'s own desc', { row: { grayOutCheckResults: [{ type: 10, desc: '平台的原话甲' }] } }, '平台的原话甲', ['gray-out'], ''],
    ['an existing 控成本 plan under this 抖音号', { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } }, PLAN_TEXTS.custom, ['existing-plan'], `控成本 ${C}`],
    ['an existing 放量 plan under this 抖音号', { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N } }, PLAN_TEXTS.nobid, ['existing-plan'], `放量 ${N}`],
    ['a 控成本 and a 放量 plan', { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createRoi2LimitAdIdByNobid: N } }, PLAN_TEXTS.customAndNobid, ['existing-plan'], `控成本 ${C}, 放量 ${N}`],
    ['a 控成本 plan and a 商品乘方 plan', { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createOverallMarketingLimitAdId: O } }, PLAN_TEXTS.overall, ['existing-plan'], `控成本 ${C}, 乘方 ${O}`],
    ['a 放量 plan and a 商品乘方 plan', { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N, createOverallMarketingLimitAdId: O } }, PLAN_TEXTS.overallAndNobid, ['existing-plan'], `放量 ${N}, 乘方 ${O}`],
    ['the limit flag with no plan id: the row is disabled and the page writes nothing', { info: { isCreateRoi2Limit: true } }, null, ['existing-plan'], ''],
    ['isRoi2Limit: the row is disabled and the page writes nothing', { info: { isRoi2Limit: true } }, null, ['roi2-limit'], ''],
    ['a 渠道品 the platform says is unavailable (putStatus "1")', { row: { channel: { putStatus: '1', channel: { channelId: '8800000000000000001', channelType: 3 } } } }, null, ['channel-unavailable'], ''],
    ['the shop\'s 全域 authorization is missing, an 官方 抖音号 without an init status (「点此解除」)', { info: { roi2ShopAuthStatus: -1 } }, AUTH_ACTIONS.Dismiss.text, ['shop-authorization'], ''],
    ['the shop\'s 全域 authorization is missing, an unofficial authorization (「点此申请」)', { info: { roi2ShopAuthStatus: -1, roi2ShopAuthInitStatus: 3 } }, AUTH_ACTIONS.Apply.text, ['shop-authorization'], ''],
    ['the authorization expired and was initialised officially (「点此解除」)', { info: { roi2ShopAuthStatus: 2, roi2ShopAuthInitStatus: 1 } }, AUTH_ACTIONS.Dismiss.text, ['shop-authorization'], ''],
    ['the application waits (status 3)', { info: { roi2ShopAuthStatus: 3 } }, AUTH_ACTIONS.Applying.text, ['shop-authorization'], ''],
    ['the authorization is not initialised yet', { info: { roi2ShopAuthStatus: 4, roi2ShopAuthInitStatus: 2 } }, AUTH_ACTIONS.UnInitialized.text, ['shop-authorization'], ''],
    ['everything at once: the page\'s sentence is the existing plan\'s, every term is named', {
        info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, isRoi2Limit: true, roi2ShopAuthStatus: 2 },
        row: { grayOutCheckResults: [{ type: 8 }], channel: { putStatus: '1' } },
    }, PLAN_TEXTS.custom, ['gray-out', 'existing-plan', 'roi2-limit', 'channel-unavailable', 'shop-authorization'], `控成本 ${C}`],
];

test('each reason the picker gives for an unavailable product blocks the plan with the page\'s own words — in a preview (exit 0, no request to show) and in a run (FAILED, nothing sent), for a 控成本 and a 放量 plan alike', async () => {
    for (const [bidName, argv, make] of BIDS) {
        for (const [why, row, words, because, plans] of REASONS) {
            const label = `${bidName}: ${why}`;
            const tail = `${because.join(' / ')}${plans ? `；已有计划 ${plans}` : ''}`;
            const expected = words === null
                ? `商品选择器不可选 ${P2}：选择器把这一行置灰，页面没有在行下写原因（${tail}）`
                : `商品选择器不可选 ${P2}：${words}（${tail}）`;
            const pre = await go(argv(), make(pick(P2, row)));
            assert.equal(pre.code, 0, `${label}: ${pre.err}`);
            assert.deepEqual(pre.json().blocked, [expected], label);
            assert.equal(item(pre).blocked, true, label);
            assert.equal(item(pre).outcome, 'PREVIEW', label);
            assert.equal(pre.json().request, undefined, `${label}: nothing would be sent, so there is no request to show`);
            assert.equal(pre.json().overall, 'PREVIEW_ONLY', label);
            const run = await go([...argv(), '--execute'], make(pick(P2, row)));
            assert.equal(run.code, 1, label);
            assert.equal(item(run).outcome, 'FAILED', label);
            assert.equal(item(run).notSent, true, label);
            assert.deepEqual(run.json().blocked, [expected], label);
            assert.deepEqual(writesOf(run), [], label);
            assert.deepEqual(run.state.bodies, [], label);
            assert.equal(run.json().platformWrites, 0, label);
            assert.equal(run.json().created, null, label);
            assert.equal(picksOf(run).length, 2, `${label}: blocked in the first round, so there is no second round`);
            // what the result shows of the picker
            const shown = run.json().reads.picker.products.find((x) => x.id === P2);
            assert.equal(shown.available, false, label);
            assert.deepEqual(shown.unavailableBecause, because, label);
            assert.equal(run.json().reads.picker.products.find((x) => x.id === P1).available, true, `${label}: the other product is fine and is not named`);
            closedAll(pre);
            closedAll(run);
        }
    }
});

test('the plans that hold a product are kept apart by kind, as the picker keeps them (existingPlans custom / nobid / overall) — whatever the bid type of the plan being made', async () => {
    const row = { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, createRoi2LimitAdIdByNobid: N, createOverallMarketingLimitAdId: O } };
    for (const [bidName, argv, make] of BIDS) {
        const r = await go(argv(), make(pick(P2, row)));
        const shown = r.json().reads.picker.products.find((x) => x.id === P2);
        assert.deepEqual(shown.existingPlans, { custom: C, nobid: N, overall: O }, bidName);
        assert.equal(shown.reason.text, PLAN_TEXTS.overallAndNobid, `${bidName}: the page's last override wins`);
        assert.match(r.json().blocked[0], new RegExp(`已有计划 控成本 ${C}, 放量 ${N}, 乘方 ${O}`), bidName);
        assert.equal(r.json().plan.bid, bidName === '控成本' ? 'custom' : 'nobid');
    }
    // a plan id without the flag neither disables the row nor shows a sentence (the page tests the flag): not blocked
    const ids = await go(flags(), fresh(pick(P2, { info: { isCreateRoi2Limit: false, createRoi2LimitAdId: C } })));
    assert.deepEqual(ids.json().blocked, []);
    assert.equal(item(ids).blocked, false);
    assert.deepEqual(ids.json().caveats, [`product picker: 商品 ${P2}：行里写着已有计划（控成本 ${C}），但 isCreateRoi2Limit 不是 true；页面只在这个标志为 true 时才把行置灰、写计划的话，所以页面让选，这里也没有挡`], 'said, not blocked');
});

test('several products: the unavailable ones are named, each with its own words, in the order of the plan; the others are not', async () => {
    const both = await go(flags(), fresh({ picker: { [P1]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdIdByNobid: N } }, [P2]: { row: { grayOutCheckResults: [{ type: 7 }] } } } }));
    assert.deepEqual(both.json().blocked, [
        `商品选择器不可选 ${P1}：${PLAN_TEXTS.nobid}（existing-plan；已有计划 放量 ${N}）`,
        `商品选择器不可选 ${P2}：${GRAY_OUT_TEXTS[7]}（gray-out）`,
    ]);
    // next to the other page rules, in the page's order: the products' own rules, then the name
    const mixed = await go(flags(), fresh({ takenNames: new Set([NAME]), products: { ...fresh().products, [P2]: product(P2, { desc: { 3: 'x' } }) }, picker: { [P1]: { info: { isRoi2Limit: true } } } }));
    assert.deepEqual(mixed.json().blocked.map((b) => b.slice(0, 8)), ['当前存在1个商品', '商品选择器不可选', '计划名称重复，请']);
    assert.equal(item(mixed).blocked, true);
    // the item's detail is the write base's: digit runs masked; the unmasked reasons are in "blocked"
    assert.match(item(both).detail, /商品选择器不可选 <digits>：/);
    assert.doesNotMatch(both.json().blocked.join(' '), /<digits>/);
});

// ---------------------------------------------------------------------------------------------------------------------
// A product the shop's 全店托管 plan holds: NOT blocked, said

test('a product the picker marks as held by the shop\'s 全店托管 plan is not blocked (the page lets the operator pick it): the page\'s sentence is in platformEffects, on stderr BEFORE the create goes out, and the plan is created', async () => {
    const state = () => fresh({ picker: { [P2]: { info: { isInUniPromShop: true } } } });
    const pre = await go(flags(), state());
    assert.equal(pre.code, 0, pre.err);
    assert.deepEqual(pre.json().blocked, []);
    assert.equal(item(pre).blocked, false);
    assert.notEqual(pre.json().request, undefined, 'a request is shown');
    const words = new RegExp(`The picker marks ${P2} as held by the shop's 全店托管 plan \\(isInUniPromShop\\): the page writes 「${SHOP_PLAN_NOTICE}」 under such a selectable product, so this plan takes it over.*stops delivering it.*running with --execute is that confirmation.*全店托管 plan is NOT read back`, 's');
    assert.match(pre.json().platformEffects[1], words);
    assert.doesNotMatch(pre.err, /全店托管/, 'a preview sends nothing, so it says nothing before a send');
    const run = await goRec([...flags(), '--execute'], state());
    assert.equal(run.code, 0, run.err);
    assert.equal(item(run).outcome, 'VERIFIED_SUCCESS');
    assert.equal(run.json().overall, 'VERIFIED');
    assert.equal(run.json().platformEffects[1], pre.json().platformEffects[1]);
    assert.equal(run.atWrite.length, 1);
    assert.match(run.atWrite[0], new RegExp(`note: The picker marks ${P2} as held by the shop's 全店托管 plan`), 'on stderr when the create POST reaches the platform');
    assert.equal((run.err.match(/stops delivering it/g) ?? []).length, 1, 'once');
    assert.deepEqual(run.json().reads.picker.products.map((x) => [x.id, x.available, x.inShopPlan, x.reason?.kind ?? null]), [[P1, true, false, null], [P2, true, true, 'shop-plan']]);
    // two products held: both named, the plural
    const two = await go(flags(), fresh({ picker: { [P1]: { info: { isInUniPromShop: true } }, [P2]: { info: { isInUniPromShop: true } } } }));
    assert.match(two.json().platformEffects[1], new RegExp(`The picker marks ${P1}, ${P2} as held.*takes them over.*stops delivering them`, 's'));
    // a blocked run says nothing before a send
    const blocked = await goRec([...flags(), '--execute'], fresh({ takenNames: new Set([NAME]), picker: { [P2]: { info: { isInUniPromShop: true } } } }));
    assert.deepEqual(blocked.atWrite, []);
    assert.doesNotMatch(blocked.err, /stops delivering it/);
    assert.match(blocked.json().platformEffects[1], /so this plan takes it over/, 'the result still carries it');
    // held and unavailable: the page writes the unavailable reason, not the notice — blocked, and not a takeover
    const both = await go(flags(), fresh(pick(P2, { info: { isInUniPromShop: true, isCreateRoi2Limit: true, createRoi2LimitAdId: C } })));
    assert.equal(both.json().blocked.length, 1);
    assert.match(both.json().platformEffects[1], /The picker marks none of the products as held/);
    // for 放量 too
    const nobid = await goRec([...nobidFlags(), '--execute'], nobidFresh(pick(P1, { info: { isInUniPromShop: true } })));
    assert.equal(nobid.code, 0, nobid.err);
    assert.match(nobid.atWrite[0], new RegExp(`The picker marks ${P1} as held`));
});

test('an available product under which the page writes a sentence without graying it, and a row without isCreateRoi2Limit, are not blocked but said among the caveats (and on stderr before a send)', async () => {
    const r = await goRec([...flags(), '--execute'], fresh({ picker: { [P1]: { info: { roi2ShopAuthStatus: 0 } }, [P2]: { info: { isCreateRoi2Limit: undefined } } } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().blocked, []);
    assert.equal(r.json().caveats.length, 2);
    assert.match(r.json().caveats[0], new RegExp(`product picker: 商品 ${P1}：页面在行下写了「${AUTH_ACTIONS.Dismiss.text}」（shop-authorization），但没有把这一行置灰，可以选`), 'the fixture\'s 抖音号 is 官方: no init status, so 「点此解除」');
    assert.match(r.json().caveats[1], new RegExp(`product picker: 商品 ${P2}：选品器的行里没有 isCreateRoi2Limit.*看不到这个商品已有的计划`));
    assert.match(r.atWrite[0], /note: product picker: 商品 .*页面在行下写了/, 'before the send');
    assert.match(r.atWrite[0], /note: product picker: 商品 .*看不到这个商品已有的计划/);
    // the plain case has nothing to say
    assert.deepEqual((await go(flags(), fresh())).json().caveats, []);
});

// ---------------------------------------------------------------------------------------------------------------------
// What stops the run: nothing is let through as unknown

const emptyBody = (kw, url) => raw({ sent: true, status: 200, responseURL: url.href, contentType: 'application/json', text: '', headerNames: ['content-type'] });
const wall = (kw, url) => raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
const list = (data) => ({ status_code: 0, message: 'success', data });
const STOPS = [
    // [what, state, exit code, the words of the error]
    ['a product the picker does not list', pick(P2, null), 1, /\[PRODUCT_NOT_FOUND\].*list-products 商品 1000000000000000012: the picker does not list this product \(0 row\(s\) answered, total 0\); the page would not let it be picked/],
    ['rows of other products only', { pickerRows: () => [pickerRow(P3)] }, 1, /\[PRODUCT_NOT_FOUND\].*1 row\(s\) answered, total 1/],
    ['the product listed twice in one answer', { pickerRows: (kw) => [pickerRow(kw), pickerRow(kw)] }, 1, /\[SCHEMA_MISMATCH\].*the product is listed 2 times in one answer/],
    ['no data', { pickerAnswer: { status_code: 0, message: 'success' } }, 1, /\[SCHEMA_MISMATCH\].*"data" is missing, not an object/],
    ['no productListInfos', { pickerAnswer: list({ pagination: { totalNum: '1' } }) }, 1, /\[SCHEMA_MISMATCH\].*"productListInfos" is missing, not a list/],
    ['productListInfos null', { pickerAnswer: list({ productListInfos: null, pagination: { totalNum: '1' } }) }, 1, /\[SCHEMA_MISMATCH\].*"productListInfos" is null, not a list/],
    ['no pagination', { pickerAnswer: list({ productListInfos: [] }) }, 1, /\[SCHEMA_MISMATCH\].*"pagination" is missing, not an object/],
    ['no total', { pickerAnswer: list({ productListInfos: [], pagination: { page: '1' } }) }, 1, /\[SCHEMA_MISMATCH\].*"totalNum" is missing, not a row count/],
    ['a row without productInfo', { pickerRows: () => [{ grayOutCheckResults: [] }] }, 1, /\[SCHEMA_MISMATCH\].*"productInfo" is missing, not an object/],
    ['a row that is text', { pickerRows: () => ['x'] }, 1, /\[SCHEMA_MISMATCH\].*the row is "x", not an object/],
    ['isCreateRoi2Limit as text', pick(P1, { info: { isCreateRoi2Limit: 'true' } }), 1, /\[SCHEMA_MISMATCH\].*"isCreateRoi2Limit" is "true", not true\/false/],
    ['isInUniPromShop as a number', pick(P1, { info: { isInUniPromShop: 1 } }), 1, /\[SCHEMA_MISMATCH\].*"isInUniPromShop" is a number \(1\), not true\/false/],
    ['a plan id as a JSON number', pick(P1, { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: 1000000000000000001 } }), 1, /\[SCHEMA_MISMATCH\].*"createRoi2LimitAdId" is a number/],
    ['the authorization status as text', pick(P1, { info: { roi2ShopAuthStatus: '1' } }), 1, /\[SCHEMA_MISMATCH\].*"roi2ShopAuthStatus" is "1", not an integer/],
    ['gray-out checks as an object', pick(P1, { row: { grayOutCheckResults: {} } }), 1, /\[SCHEMA_MISMATCH\].*"grayOutCheckResults" is an object, not a list/],
    ['putStatus as a number', pick(P1, { row: { channel: { putStatus: 1 } } }), 1, /\[SCHEMA_MISMATCH\].*"putStatus" is a number \(1\), not text/],
    ['an id and a productId that name different products', pick(P1, { info: { productId: P4 } }), 1, /\[SCHEMA_MISMATCH\].*"id" and "productId" name different products/],
    ['an empty 200', { pickerAnswer: emptyBody }, 1, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/],
    ['the platform refuses in its own words', { pickerAnswer: { status_code: 40001, message: '参数错误甲' } }, 1, /\[PLATFORM_ERROR\].*list-products 商品 1000000000000000011: status_code 40001 — 参数错误甲/],
    ['a wall', { pickerAnswer: wall }, 76, /\[RISK_CONTROL\]/],
    ['the login words', { pickerAnswer: { status_code: 40101, message: '登录信息已失效，请重新登录' } }, 77, /./],
    ['an account that is not a 抖店 account (the drawer is another request)', { accountInfo: { ecpAccountType: 2 } }, 1, /\[NOT_MODELLED\].*ecpAccountType 2 BuyinEcDaren.*no write was sent/],
    ['a 抖音号 that is only a 联盟达人', { awemes: [awemeRow({ authTypes: [4], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })] }, 1, /\[NOT_MODELLED\].*联盟达人/],
    ['no account type in user/info', { accountInfo: { ecpAccountType: undefined } }, 1, /\[SCHEMA_MISMATCH\].*"accountInfo\.ecpAccountType" is missing, not an integer/],
    ['the account type as text', { accountInfo: { ecpAccountType: '1' } }, 1, /\[SCHEMA_MISMATCH\].*"accountInfo\.ecpAccountType" is "1", not an integer/],
    ['a whitelist flag the drawer reads as text', { whitelist: { hitProductNobidAllowList: false, uni_material_unlimited: false, inStarWhiteList: 'true' } }, 1, /\[SCHEMA_MISMATCH\].*"inStarWhiteList" is "true", not true\/false/],
];

test('an answer the picker\'s contract does not cover, a product it does not list, an account or 抖音号 whose drawer is another request: the run STOPS — in a preview and in a run, no result, nothing sent', async () => {
    for (const [why, over, code, words] of STOPS) {
        for (const execute of [false, true]) {
            const label = `${why}${execute ? ' (run)' : ' (preview)'}`;
            const r = await go([...flags(), ...(execute ? ['--execute'] : [])], fresh(over));
            assert.equal(r.code, code, `${label}: ${r.err}`);
            assert.match(r.err, words, label);
            assert.equal(r.out, '', `${label}: no result is printed`);
            assert.deepEqual(writesOf(r), [], label);
            assert.deepEqual(r.state.bodies, [], label);
            assert.ok(!r.err.includes(AWEME), `${label}: the 抖音号 is not repeated`);
            assert.ok(!r.seen.includes(CREATE), label);
            closedAll(r);
        }
    }
});

test('a 联盟达人 that is also 自运营 is not ONLY a 联盟达人: the 「全部」 tab, the lookups are made', async () => {
    const r = await go(flags(), fresh({ awemes: [awemeRow({ authTypes: [2], allianceInfo: { isAllianceTalent: true, allowAllianceTalentAutoAuth: false } })] }));
    assert.equal(r.code, 0, r.err);
    assert.equal(picksOf(r).length, 2);
});

test('the platform\'s reasons for a product it does not list are quoted as the page writes them under 「未找到商品(ID：…)，原因如下：」, with the page\'s requirements for a 抖店 product in the hint', async () => {
    const answer = (kw) => list({ productListInfos: [], pagination: { totalNum: '0' }, searchProductCheckResults: [{ checkResults: [{ type: 23 }, { type: 77, desc: '平台说的原因' }, { type: 99 }] }] });
    const r = await go(flags(), fresh({ pickerAnswer: answer }));
    assert.equal(r.code, 1);
    assert.ok(r.err.includes(`The platform's reasons, as the page writes them under 「${PAGE_TEXTS.searchNotFound.replace('{id}', P1)}」: ${GRAY_OUT_TEXTS[23]} | 平台说的原因 | (type 99, no words)`), r.err);
    assert.ok(r.err.includes(PAGE_TEXTS.requirementsFxg), 'the page\'s own requirements');
    // without reasons nothing is made up
    const bare = await go(flags(), fresh(pick(P1, null)));
    assert.doesNotMatch(bare.err, /The platform's reasons/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Immediately before the send

/** A picker whose answer for each product changes with the round: round 1 = the first lookups, round 2 = the ones just before the send. */
const rounds = (n, byRound) => {
    let calls = 0;
    return (keyword) => {
        calls += 1;
        const round = calls <= n ? 1 : 2;
        const row = byRound(round, keyword) ?? {};
        return [pickerRow(keyword, row)];
    };
};

test('just before the send the picker is read again, after the gates: a product that has become unavailable stops the run with the page\'s words — STATE_CONFLICT, nothing sent', async () => {
    const row = { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C } };
    const r = await go([...flags(), '--execute'], fresh({ pickerRows: rounds(2, (round, kw) => (round === 2 && kw === P2 ? row : {})) }));
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the product picker, read again immediately before the send, marks a product unavailable: 商品选择器不可选 <digits>：当前商品在该抖音号下已存在全域推商品-控成本投放计划.*nothing was sent/);
    assert.deepEqual(writesOf(r), []);
    assert.deepEqual(r.state.bodies, []);
    assert.equal(r.json().platformWrites, 0);
    assert.deepEqual(r.seen.slice(-5), [`GET ${P.shopLimitStatus}`, `GET ${P.riskDefense}`, ROI_READ, ...PICKS], 'the gates, the ROI cap, then both lookups; no create');
    assert.equal(r.json().reads.picker.beforeSend.products.find((x) => x.id === P2).available, false);
    assert.deepEqual(r.json().reads.picker.beforeSend.products.map((x) => x.id), [P1, P2]);
    closedAll(r);
});

test('just before the send a product newly held by the 全店托管 plan stops the run too (the takeover that was announced does not cover it); one held in both rounds, or no longer held, goes on', async () => {
    const held = { info: { isInUniPromShop: true } };
    const newly = await go([...flags(), '--execute'], fresh({ pickerRows: rounds(2, (round, kw) => (round === 2 && kw === P1 ? held : {})) }));
    assert.equal(newly.code, 1, newly.err);
    assert.equal(item(newly).outcome, 'STATE_CONFLICT');
    assert.match(item(newly).detail, /now marks <digits> as held by the shop's 全店托管 plan, which it did not when the plan was prepared.*nothing was sent — run the command again/);
    assert.deepEqual(writesOf(newly), []);
    const both = await go([...flags(), '--execute'], fresh({ pickerRows: rounds(2, (round, kw) => (kw === P1 ? held : {})) }));
    assert.equal(both.code, 0, both.err);
    assert.equal(item(both).outcome, 'VERIFIED_SUCCESS');
    const gone = await go([...flags(), '--execute'], fresh({ pickerRows: rounds(2, (round, kw) => (round === 1 && kw === P1 ? held : {})) }));
    assert.equal(gone.code, 0, gone.err);
    assert.equal(writesOf(gone).length, 1, 'fewer products held than announced: the announcement still covers it');
});

test('a second lookup that cannot be read stops the run with nothing sent: a product no longer listed, another shape, a wall (76), the login gone (77)', async () => {
    const secondRound = (answer) => {
        let calls = 0;
        return (kw, url) => {
            calls += 1;
            return calls <= 2 ? list({ productListInfos: [pickerRow(kw)], pagination: { totalNum: '1' } }) : (typeof answer === 'function' ? answer(kw, url) : answer);
        };
    };
    const cases = [
        ['no longer listed', list({ productListInfos: [], pagination: { totalNum: '0' } }), 1, /the pre-send check could not complete: \[PRODUCT_NOT_FOUND\]/],
        ['another shape', list({ productListInfos: {}, pagination: { totalNum: '0' } }), 1, /the pre-send check could not complete: \[SCHEMA_MISMATCH\].*"productListInfos" is an object/],
        ['a wall', wall, 76, /RISK_CONTROL/],
        ['the login words', { status_code: 40101, message: '登录信息已失效，请重新登录' }, 77, /./],
    ];
    for (const [why, answer, code, words] of cases) {
        const r = await go([...flags(), '--execute'], fresh({ pickerAnswer: secondRound(answer) }));
        assert.equal(r.code, code, `${why}: ${r.err}`);
        assert.deepEqual(writesOf(r), [], why);
        assert.deepEqual(r.state.bodies, [], why);
        if (code === 1) {
            assert.equal(item(r).outcome, 'STATE_CONFLICT', why);
            assert.match(item(r).detail, words, why);
        } else assert.match(r.err, words, why);
        closedAll(r);
    }
});

test('the second round comes AFTER the gates and the ROI cap: a gate that now rejects, or a cap that dropped, stops first and the picker is not asked again', async () => {
    const dual = fresh({ roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: { dualCommissionCreationDeliveryLogic: true } } });
    let asks = 0;
    dual.onSuggestion = () => { asks += 1; if (asks === 2) dual.roiOutput = { ...dual.roiOutput, roi2UpperBound: 2 }; };
    const r = await go([...flags(), '--execute'], dual);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /ROI目标校验失败/);
    assert.equal(picksOf(r).length, 2, 'the second round was not made');
    // a gate that rejects at the second read stops the run (76) before the picker is asked again
    const state = fresh();
    const inner = platform(state);
    let risk = 0;
    const factory = pageFactory(async (req) => {
        if (req.url.pathname === P.riskDefense && (risk += 1) === 2) return { status_code: 0, data: { decision: { reject: true } } };
        return inner(req);
    });
    const gated = await runCommand([...flags(), '--execute'], cmd, 'plan-create-uni-product', factory);
    assert.equal(gated.code, 76, gated.err);
    assert.equal(factory.sent.filter((s) => s.path === P.listProducts).length, 2, 'the first round only');
    assert.equal(factory.sent.filter((s) => s.path === CREATE).length, 0);
    const okRun = await go([...flags(), '--execute'], fresh());
    assert.deepEqual(okRun.seen.slice(-7), [`GET ${P.shopLimitStatus}`, `GET ${P.riskDefense}`, ROI_READ, PICK, PICK, CREATE, `GET ${P.detail}`]);
});

// ---------------------------------------------------------------------------------------------------------------------
// What the result shows, and what it does not

test('the result shows what the picker said about each product and nothing of the product itself: no title, price, stock, category or shop name, no account or 抖音号', async () => {
    const rows = fresh({ picker: { [P2]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: C, name: '测试金丝雀商品名', shopName: '测试金丝雀店铺', priceLower: 987654, sellNum: 7654, purchasableStockNum: 4321, categoryDetail: { firstCname: '金丝雀类目' } } } } });
    const r = await go(flags(), rows);
    const text = r.out + r.err;
    for (const canary of ['测试金丝雀商品名', '测试金丝雀店铺', '987654', '7654', '4321', '金丝雀类目']) assert.ok(!text.includes(canary), `the result does not print ${canary}`);
    // (the result echoes the plan the caller asked for, the 抖音号 among it — that is the caller\'s own input; what the picker adds to it carries no 抖音号, no account, no shop)
    const shownPicker = JSON.stringify(r.json().reads.picker);
    for (const canary of [AWEME, AAVID, SHOP]) assert.ok(!shownPicker.includes(canary), `what the picker adds does not print ${canary}`);
    assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}`), 'no account, no shop');
    const shown = r.json().reads.picker.products[1];
    assert.deepEqual(Object.keys(shown).sort(), ['available', 'existingPlans', 'flags', 'grayOut', 'id', 'inShopPlan', 'reason', 'shopAuthorization', 'unavailableBecause']);
    assert.equal(r.json().reads.picker.tab, 'All4Fxg (全部)');
    assert.match(r.json().reads.picker.evidence, /^B — .*list-products answered live on 2026-10-09/);
    assert.equal(r.json().reads.picker.evidence, PRECHECK_EVIDENCE, 'the result carries the module\'s evidence sentence');
    assert.match(r.json().reads.picker.evidence, /docs\/VALIDATION\.md section 36/);
});

test('the help says what the check reads, how many requests it makes, what it blocks and what it stops on — and no longer says the picker\'s flag is not read', () => {
    const flat = cmd.help.replace(/\s+/g, ' ');
    for (const words of [
        /reads that mark for every product the plan names \(those get-product-detail found\): ONE GET list-products per product/,
        /so nothing else is asked\)\. That is N requests before it decides \(a preview makes them too\) and the same N again immediately before the send, after the gates: 2N extra requests/,
        /2N extra requests for a run that sends, N being the number of products checked/,
        /nothing is let through as unknown \(a preview stops the same way, with the error and no result\)/,
        /The one exception is the second round: a product it finds held that the first round did not mark \(so the takeover announced before the send would not cover it\) stops the run with STATE_CONFLICT, nothing sent/,
        /BLOCKS the plan with the page's own words and the plans that hold it by kind \(控成本 \/ 放量 \/ 乘方/,
        /the bid type of the plan being made is not looked at/,
        /PRODUCT_NOT_FOUND\).*SCHEMA_MISMATCH\).*NOT_MODELLED\) STOP the run: nothing is let through as unknown/,
        new RegExp(`is NOT blocked \\(the page lets the operator pick it\\): the page's sentence 「${SHOP_PLAN_NOTICE}」 is in platformEffects and on stderr before a real write`),
        /marks a product that already has a 全域 plan of the same kind/,
        /the product picker \(list-products, one GET per product\)/,
        /The product picker check: B — /,
    ]) assert.match(flat, words);
    assert.doesNotMatch(flat, /does not read that flag|so pick products the page would let you select/);
    assert.doesNotMatch(flat, /this tool does not read that/);
    assert.ok(flat.includes(`The product picker check: ${PRECHECK_EVIDENCE.replace(/\s+/g, ' ')}.`), 'the help carries the module\'s evidence sentence, which says the unavailable state HAS been seen');
    assert.doesNotMatch(flat, /the unavailable, held and authorization states have not been seen/);
});
