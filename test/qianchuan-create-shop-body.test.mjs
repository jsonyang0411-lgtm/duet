import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EXTERNAL_ACTION_PURE_PAY_ROI } from '../src/commands/qianchuan/create-body.mjs';
import {
    ADLAB_SCENE_OVERALL_MARKETING, CreateInputError, ECP_ACCOUNT_TYPE_FXG, OVERALL_ROI_COST_ITEM, SHOP_BUDGET_DEFAULTS, SHOP_COST_ITEMS, SHOP_NAME_LABEL, buildShopBody, checkShopBudget,
    checkShopRoi, existingPlanEvidence, fragmentBlockProducts, fragmentShopBase, fragmentShopName, onTipPath, platformEffects, shopBudgetRangeProblem, shopEvidence, shopExpectations, shopGateReasons,
    shopOrderName, shopRoiProblems, showAigcForShop,
} from '../src/commands/qianchuan/create-shop-body.mjs';
import { AWEME, AWEME2, EXISTING_ID, PLAN_ID } from './qianchuan-create-shop-helpers.mjs';

// The body of the whole-shop (全店托管) create request and the page's rules for it (create-shop-body.mjs). Pure: no network. The expected values are written out here from the page's code
// (each transformer's output, cited in the source), and the merge is transcribed a second time in this file, so a change in create-body.mjs's fragments or merge cannot pass unseen.
// Every id, name and number is made up.

const NAME = '2026/9/30_乘方全店托管_13:05:09';
const UNITS = '40050000';

// The page's lodash merge (module 90310 = createAssigner(baseMerge)), transcribed independently of create-body.mjs: a plain object merges key by key, an array by index, undefined never overwrites.
function pageMerge(target, source) {
    for (const key of Object.keys(source)) {
        const value = source[key];
        if (value === undefined) { if (!(key in target)) target[key] = undefined; continue; }
        if (Array.isArray(value)) {
            if (!Array.isArray(target[key])) target[key] = [];
            value.forEach((element, i) => {
                if (element !== null && typeof element === 'object') {
                    if (target[key][i] === undefined || typeof target[key][i] !== 'object') target[key][i] = Array.isArray(element) ? [] : {};
                    pageMerge(target[key][i], element);
                } else target[key][i] = element;
            });
        } else if (value !== null && typeof value === 'object') {
            if (target[key] === undefined || target[key] === null || typeof target[key] !== 'object') target[key] = {};
            pageMerge(target[key], value);
        } else target[key] = value;
    }
    return target;
}

/** The outputs of the transformers the whole-shop form runs, in the order it runs them (form-level ones first, then the fields in layout order): transcribed from the bundle, see the source's header. */
const pageOutputs = ({ uid, name, units, roi, aigc }) => [
    { orderChannel: 1, marGoal: 1, campaignType: 1, deliveryCmds: [{ deliveryStrategyCmd: { QCPXMode: 2, scheduleType: 1 } }], autoManageCmd: { adlabMode: 1, enableAutoManage: true, isUniPromShop: true, adlabScene: 1 } },
    { orderName: name },
    { extra: { boundUserID: [uid] }, deliveryCmds: [{ promotionObjectCmd: { iesCoreUserId: uid }, createCreativeInfo: { creativeSetting: { iesCoreUserId: uid } } }] },
    { deliveryCmds: [{ promotionObjectCmd: { blockProductList: [] } }] },
    ...(aigc === null ? [] : [{ autoManageCmd: { enableAigcCreative: aigc } }]),
    { deliveryCmds: [{ deliveryStrategyCmd: { overallROICostItems: [3, 4] } }] },
    { deliveryCmds: [{ deliveryStrategyCmd: { deepExternalAction: 576 } }] },
    { deliveryCmds: [{ deliveryStrategyCmd: { smartBidType: 0 } }] },
    { deliveryCmds: [{ deliveryStrategyCmd: { budget: units, budgetMode: 0 } }] },
    { deliveryCmds: [{ deliveryStrategyCmd: { ecpRoi2Goal: Number(roi) } }] },
];

const WIRE = '{"orderChannel":1,"marGoal":1,"campaignType":1,"deliveryCmds":[{"deliveryStrategyCmd":{"QCPXMode":2,"scheduleType":1,"overallROICostItems":[3,4],"deepExternalAction":576,'
    + `"smartBidType":0,"budget":"${UNITS}","budgetMode":0,"ecpRoi2Goal":2.5},"promotionObjectCmd":{"iesCoreUserId":"${AWEME}","blockProductList":[]},`
    + `"createCreativeInfo":{"creativeSetting":{"iesCoreUserId":"${AWEME}"}}}],"autoManageCmd":{"adlabMode":1,"enableAutoManage":true,"isUniPromShop":true,"adlabScene":1,"enableAigcCreative":true},`
    + `"orderName":"${NAME}","extra":{"boundUserID":["${AWEME}"]}}`;

test('the fixture tells its fields apart: the two 抖音号, the plans and the constants each have their own value', () => {
    const values = [AWEME, AWEME2, PLAN_ID, EXISTING_ID, NAME, UNITS];
    assert.equal(new Set(values).size, values.length);
    assert.deepEqual([...SHOP_COST_ITEMS], [OVERALL_ROI_COST_ITEM.baseAdFee, OVERALL_ROI_COST_ITEM.noCommission]);
    assert.notEqual(ADLAB_SCENE_OVERALL_MARKETING, 0, 'the 乘方 generation is told from the 全域 one (adlabScene 0) by this value');
});

test('FIDELITY: the body equals, literally and key by key, what the form merges from its transformers: the wire text, the second transcription of the merge, and the fragment order', () => {
    const { body, fragments } = buildShopBody({ userId: AWEME, budgetUnits: UNITS, roi: 2.5, name: NAME, aigc: true });
    assert.equal(JSON.stringify(body), WIRE, 'the wire text, key order included');
    const second = pageOutputs({ uid: AWEME, name: NAME, units: UNITS, roi: 2.5, aigc: true }).reduce((acc, out) => pageMerge(acc, out), {});
    assert.equal(JSON.stringify(second), WIRE, 'the transcription in this file agrees with the wire text');
    assert.deepEqual(fragments.map((f) => f.transformer), [
        'overall-shop-creation-form', 'OrderNameAutoGenTransformerForOverallShop', 'AwemeInfoTransformer', 'BlockProductCreateOrder', 'EnableAigcCreativeCreateOrderForUniPromShop',
        'CreateOrderForOverallShop (overallROICostItems)', 'CreateOrderForUniPromShop (deepExternalAction)', 'SmartBidTypeCreateOrderForOverallShop', 'CreateOrder (budget)', 'Roi2GoalCreateOrderForUniPromShop',
    ], 'the page runs the two form-level transformers and then the fields in layout order');
    assert.equal(fragments.length, 10);
    assert.deepEqual(JSON.parse(JSON.stringify(body)), JSON.parse(WIRE));
});

test('the body has no aavid, no UTMParams, no orderSourceTag, no campaignScene, no products of its own, no schedule times and no coupon field: none is a field of this form', () => {
    const { body } = buildShopBody({ userId: AWEME, budgetUnits: UNITS, roi: 2.5, name: NAME, aigc: true });
    const text = JSON.stringify(body);
    for (const key of ['aavid', 'UTMParams', 'orderSourceTag', 'campaignScene', 'productIDs', 'createMultiProductsCreative', 'startTime', 'endTime', 'enableSmartSelectMaterial', 'smartShippingInsuranceMode', 'smartInstallmentMode']) {
        assert.doesNotMatch(text, new RegExp(`"${key}"`), key);
    }
    assert.equal(body.deliveryCmds.length, 1);
    assert.equal(body.autoManageCmd.adlabScene, 1);
    assert.equal(body.autoManageCmd.isUniPromShop, true);
});

test('the AIGC field is part of the body only when the page shows it: null sends nothing for it, false is sent as false', () => {
    const none = buildShopBody({ userId: AWEME, budgetUnits: UNITS, roi: 2.5, name: NAME, aigc: null }).body;
    assert.deepEqual(none.autoManageCmd, { adlabMode: 1, enableAutoManage: true, isUniPromShop: true, adlabScene: 1 });
    assert.equal(JSON.stringify(none), JSON.stringify(pageOutputs({ uid: AWEME, name: NAME, units: UNITS, roi: 2.5, aigc: null }).reduce((acc, out) => pageMerge(acc, out), {})));
    assert.equal(buildShopBody({ userId: AWEME, budgetUnits: UNITS, roi: 2.5, name: NAME, aigc: false }).body.autoManageCmd.enableAigcCreative, false);
});

test('the ROI goal is a NUMBER and the budget is text: 0.01, 2.6 and 10000 as the page sends them (Number(goal); String(yuan × 100000))', () => {
    for (const roi of [0.01, 2.6, 10000, 3]) {
        const { body } = buildShopBody({ userId: AWEME, budgetUnits: UNITS, roi, name: NAME, aigc: true });
        const s = body.deliveryCmds[0].deliveryStrategyCmd;
        assert.equal(typeof s.ecpRoi2Goal, 'number');
        assert.equal(s.ecpRoi2Goal, roi);
        assert.equal(typeof s.budget, 'string');
    }
});

test('buildShopBody refuses input the page could not have produced: no 抖音号, a budget that is not digits of units, a goal that is not a positive number, no name, an aigc that is not true / false / null', () => {
    const ok = { userId: AWEME, budgetUnits: UNITS, roi: 2.5, name: NAME, aigc: true };
    for (const bad of [{ userId: '' }, { userId: undefined }, { userId: 7 }, { budgetUnits: '' }, { budgetUnits: '0' }, { budgetUnits: '012' }, { budgetUnits: '1.5' }, { budgetUnits: 400 }, { budgetUnits: '-1' },
        { roi: 0 }, { roi: -1 }, { roi: NaN }, { roi: Infinity }, { roi: '2.5' }, { name: '' }, { name: 5 }, { aigc: undefined }, { aigc: 'true' }, { aigc: 1 }]) {
        assert.throws(() => buildShopBody({ ...ok, ...bad }), TypeError, JSON.stringify(bad));
    }
});

test('the two whole-shop fragments and the empty exclusion list are what the page\'s transformers return', () => {
    assert.deepEqual(fragmentShopBase().data, {
        orderChannel: 1, marGoal: 1, campaignType: 1, deliveryCmds: [{ deliveryStrategyCmd: { QCPXMode: 2, scheduleType: 1 } }],
        autoManageCmd: { adlabMode: 1, enableAutoManage: true, isUniPromShop: true, adlabScene: 1 },
    });
    assert.deepEqual(fragmentShopName(NAME).data, { orderName: NAME });
    assert.deepEqual(fragmentBlockProducts().data, { deliveryCmds: [{ promotionObjectCmd: { blockProductList: [] } }] });
    const ids = ['1000000000000000301'];
    const fragment = fragmentBlockProducts(ids);
    ids.push('x');
    assert.deepEqual(fragment.data.deliveryCmds[0].promotionObjectCmd.blockProductList, ['1000000000000000301'], 'a copy: the caller\'s list cannot change the fragment afterwards');
});

test('shopOrderName: the page\'s "<Y/M/D>_乘方全店托管_<HH:mm:ss>" from the Beijing clock — the date without zero padding, the time with two digits, across day, month, year and leap-day boundaries', () => {
    assert.equal(SHOP_NAME_LABEL, '乘方全店托管');
    const cases = [
        [Date.UTC(2026, 8, 30, 5, 5, 9), '2026/9/30_乘方全店托管_13:05:09'],
        [Date.UTC(2026, 0, 4, 16, 0, 5), '2026/1/5_乘方全店托管_00:00:05'],
        [Date.UTC(2025, 11, 31, 16, 30, 0), '2026/1/1_乘方全店托管_00:30:00'],
        [Date.UTC(2028, 1, 29, 3, 59, 59), '2028/2/29_乘方全店托管_11:59:59'],
        [Date.UTC(2026, 9, 9, 15, 59, 59), '2026/10/9_乘方全店托管_23:59:59'],
        [Date.UTC(2026, 9, 9, 16, 0, 0), '2026/10/10_乘方全店托管_00:00:00'],
        [0, '1970/1/1_乘方全店托管_08:00:00'],
    ];
    for (const [now, expected] of cases) assert.equal(shopOrderName(now), expected, String(now));
    for (const bad of [-1, 1.5, NaN, Infinity, '1', null, undefined, 2 ** 60]) assert.throws(() => shopOrderName(bad), TypeError, String(bad));
});

test('showAigcForShop: the page\'s rule for the AIGC field — a 抖音号 exists, and it is not a 合作达人 (3), a 合作达人单视频 (4) or an official account that is not the "authorised and creates aweme" kind', () => {
    const table = [
        [{ userId: AWEME }, true, 'no authTypes at all (createInfo.userInfo has none in the page\'s code)'],
        [{ userId: AWEME, authTypes: [] }, true, 'empty authTypes'],
        [{ userId: AWEME, authTypes: [1], highestAuthType: 5 }, true, 'official, and the create-aweme kind'],
        [{ userId: AWEME, authTypes: [1], highestAuthType: 3 }, false, 'official but not the create-aweme kind'],
        [{ userId: AWEME, authTypes: [1] }, false, 'official with no highestAuthType'],
        [{ userId: AWEME, authTypes: [2] }, true, 'self-operated'],
        [{ userId: AWEME, authTypes: [3] }, false, '合作达人'],
        [{ userId: AWEME, authTypes: [4] }, false, '合作达人单视频'],
        [{ userId: AWEME, authTypes: [5] }, true, '合作达人-直播 does not hide the switch on the shop form'],
        [{ userId: AWEME, authTypes: [2, 3] }, false, 'one hiding type among others'],
        [{ userId: AWEME, authTypes: [1, 2], highestAuthType: 5 }, true, 'official creator and self'],
        [{ userId: AWEME, authTypes: '3' }, true, 'authTypes that is not a list is read as none'],
        [{ authTypes: [2] }, false, 'no user id'],
        [{ userId: '' }, false, 'an empty user id'],
        [{ userId: 9200000000000011 }, false, 'a user id that is not text'],
        [{}, false, 'nothing'],
        [null, false, 'null'], [undefined, false, 'undefined'], ['x', false, 'text'], [[], false, 'a list'], [5, false, 'a number'],
    ];
    for (const [info, expected, why] of table) assert.equal(showAigcForShop(info), expected, why);
    const proto = JSON.parse('{"__proto__":{"authTypes":[3]},"userId":"9200000000000011"}');
    assert.equal(showAigcForShop(proto), true, 'a prototype key is not an own field');
});

test('checkShopBudget: a plain decimal of at most two decimals and more than 0 — the RANGE is the platform\'s; the units are yuan × 100000 as text, exact on integers', () => {
    const ok = [['400', '40000000'], ['400.5', '40050000'], ['0.01', '1000'], ['  12  ', '1200000'], [300, '30000000'], [7.5, '750000'], ['999999999.99', '99999999999000'], ['1', '100000'], ['0.10', '10000']];
    for (const [input, units] of ok) assert.equal(checkShopBudget(input).units, units, String(input));
    assert.equal(checkShopBudget('400.50').yuan, '400.50');
    assert.equal(checkShopBudget(' 12 ').yuan, '12');
    for (const bad of ['0', '0.00', '-1', '1e3', '1,000', '', ' ', 'abc', '1.005', '007', '+5', '5.', '.5', null, undefined, NaN, Infinity, 1e21, {}, [], true]) {
        assert.throws(() => checkShopBudget(bad), CreateInputError, String(bad));
    }
});

test('checkShopRoi: 0.01 ~ 10000, at most two decimals, as the page\'s own range says; the platform\'s cap is a separate check', () => {
    for (const [input, value] of [['0.01', 0.01], ['2.5', 2.5], [' 3 ', 3], ['10000', 10000], ['10000.00', 10000], [2.6, 2.6]]) assert.equal(checkShopRoi(input), value, String(input));
    for (const bad of ['0', '0.00', '0.009', '10000.01', '10001', '-2', '2.555', '1e3', '', 'abc', null, undefined, NaN, 1e21]) assert.throws(() => checkShopRoi(bad), CreateInputError, String(bad));
});

test('shopBudgetRangeProblem: the page\'s range — `budgetMin || 300` ~ `budgetMax || 999999999.99`, the platform\'s numbers counting only when it suggested a budget at all', () => {
    const DEFAULT_MESSAGE = '预算不少于300元，不超过999,999,999.99元，请正确输入';
    assert.deepEqual({ ...SHOP_BUDGET_DEFAULTS }, { min: 300, max: 999999999.99 });
    for (const [amount, expected] of [['300', null], ['300.00', null], ['299.99', DEFAULT_MESSAGE], ['1', DEFAULT_MESSAGE], ['0.01', DEFAULT_MESSAGE], ['999999999.99', null], ['1000000000', DEFAULT_MESSAGE], ['400.5', null]]) {
        assert.equal(shopBudgetRangeProblem(amount, null), expected, `no suggestion, ${amount}`);
        assert.equal(shopBudgetRangeProblem(amount, undefined), expected, `undefined suggestion, ${amount}`);
    }
    const suggested = { budget: 800, budgetMin: 500, budgetMax: 2000 };
    assert.equal(shopBudgetRangeProblem('499.99', suggested), '预算不少于500元，不超过2,000元，请正确输入');
    assert.equal(shopBudgetRangeProblem('500', suggested), null);
    assert.equal(shopBudgetRangeProblem('2000', suggested), null);
    assert.equal(shopBudgetRangeProblem('2000.01', suggested), '预算不少于500元，不超过2,000元，请正确输入');
    assert.equal(shopBudgetRangeProblem('300', suggested), '预算不少于500元，不超过2,000元，请正确输入', 'the platform\'s minimum replaces the default one');
    // a platform minimum BELOW the default counts too (the page's validator takes `budgetMin || 300`)
    const low = { budget: 800, budgetMin: 100, budgetMax: null };
    assert.equal(shopBudgetRangeProblem('100', low), null);
    assert.equal(shopBudgetRangeProblem('99.99', low), '预算不少于100元，不超过999,999,999.99元，请正确输入');
    // a missing or zero bound falls back to the default one, per bound
    assert.equal(shopBudgetRangeProblem('300', { budget: 800, budgetMin: 0, budgetMax: 0 }), null);
    assert.equal(shopBudgetRangeProblem('299', { budget: 800, budgetMin: null, budgetMax: 900 }), '预算不少于300元，不超过900元，请正确输入');
    // bounds that are not whole numbers: 300.1 is 30010 cents, and 1.15 must not become 114 cents
    assert.equal(shopBudgetRangeProblem('300.09', { budget: 800, budgetMin: 300.1, budgetMax: null }), '预算不少于300.1元，不超过999,999,999.99元，请正确输入');
    assert.equal(shopBudgetRangeProblem('1.15', { budget: 800, budgetMin: 1.15, budgetMax: null }), null);
    // no suggested budget in the answer: the platform's bounds do not count (the page sets its suggestBudget only with a suggestion)
    assert.equal(shopBudgetRangeProblem('250', { budget: null, budgetMin: 100, budgetMax: 200 }), DEFAULT_MESSAGE);
    assert.equal(shopBudgetRangeProblem('250', { budget: undefined, budgetMin: 100, budgetMax: 200 }), DEFAULT_MESSAGE);
});

test('shopRoiProblems: the account\'s cap is an ERROR with the page\'s words, a goal above the platform\'s suggestion is a WARNING; nothing is concluded without a suggestion', () => {
    const CAP = (cap) => `当前设置过高，为保障基本的跑量能力，最大不超过${cap}`;
    assert.deepEqual(shopRoiProblems(2.5, null), { errors: [], warnings: [] });
    assert.deepEqual(shopRoiProblems(2.5, undefined), { errors: [], warnings: [] });
    const s = { ecpRoi2Goal: 3.5, roi2UpperBound: 8 };
    assert.deepEqual(shopRoiProblems(8, s), { errors: [], warnings: [shopRoiProblems(8, s).warnings[0]] }, 'a goal equal to the cap is allowed (and above the suggestion, so it warns)');
    assert.deepEqual(shopRoiProblems(8.01, s).errors, [CAP(8)]);
    assert.deepEqual(shopRoiProblems(3.5, s), { errors: [], warnings: [] }, 'a goal equal to the suggestion does not warn');
    assert.equal(shopRoiProblems(3.51, s).warnings.length, 1);
    assert.match(shopRoiProblems(3.51, s).warnings[0], /^当前设置偏高/);
    assert.deepEqual(shopRoiProblems(2, s), { errors: [], warnings: [] });
    // the cap as the platform names it: a number, or text of a decimal
    assert.deepEqual(shopRoiProblems(9, { ecpRoi2Goal: null, roi2UpperBound: '8.5' }).errors, [CAP('8.5')]);
    assert.deepEqual(shopRoiProblems(8.5, { ecpRoi2Goal: null, roi2UpperBound: '8.5' }).errors, []);
    // no cap, a zero cap, a cap that is not a number: no error (the page tests `roi2UpperBound` for truth)
    for (const cap of [null, 0, undefined, 'abc', NaN, -1]) assert.deepEqual(shopRoiProblems(9999, { ecpRoi2Goal: null, roi2UpperBound: cap }).errors, [], String(cap));
    // no suggested goal, or a zero one: no warning
    for (const goal of [null, 0, undefined]) assert.deepEqual(shopRoiProblems(9999, { ecpRoi2Goal: goal, roi2UpperBound: null }), { errors: [], warnings: [] }, String(goal));
    // both at once
    const both = shopRoiProblems(9, s);
    assert.equal(both.errors.length, 1);
    assert.equal(both.warnings.length, 1);
    // 10000 with no cap is inside the range that checkShopRoi enforces; nothing here objects
    assert.deepEqual(shopRoiProblems(10000, { ecpRoi2Goal: null, roi2UpperBound: null }), { errors: [], warnings: [] });
});

const gateInput = (over = {}) => ({
    facts: { ecpAccountType: 1, flags: { inUniShopMultiUid: false, inSmartShippingInsuranceWhiteList: false, inSmartInstallmentWhiteList: false }, ...(over.facts ?? {}) },
    option: { supportUniPromShop: true, ...(over.option ?? {}) },
    config: { hasAd: false, hasUndeletedAd: false, createInfo: { canCreate: true, userId: AWEME }, pcCreateInfoHint: null, existingAdlabScene: null, ...(over.config ?? {}) },
    // readShopPromotion's answer: read only for a shop that deleted its plan, and then always passed
    promotion: { available: true, reason: null, hit520: false, hit618: false, themeStage: null, active: false, ...(over.promotion ?? {}) },
});

test('shopGateReasons: an account the page offers the single-抖音号 form to has no reason; each rule of the page that says "not this account" has its own', () => {
    assert.deepEqual(shopGateReasons(gateInput()), []);
    assert.equal(ECP_ACCOUNT_TYPE_FXG, 1);
    const cases = [
        [{ facts: { ecpAccountType: 2 } }, /账户类型不是小店.*读到 2/],
        [{ facts: { ecpAccountType: 0 } }, /账户类型不是小店.*读到 0/],
        [{ option: { supportUniPromShop: false } }, /supportUniPromShop 不是 true/],
        [{ config: { hasAd: true, hasUndeletedAd: true, existingAdlabScene: 0 } }, /get-config-v2：hasUndeletedAd 为 true）.*全域代.*升级为乘方全店托管.*跳到该计划的详情/],
        [{ config: { hasAd: true, hasUndeletedAd: true, existingAdlabScene: 1 } }, /已经是乘方全店托管，adlabScene 1/],
        [{ config: { hasAd: true, hasUndeletedAd: true, existingAdlabScene: null } }, /已经有全店托管计划/],
        // a plan the shop HAS is told by any of the three fields, alone: the platform's own words for "a plan exists" are not assumed to come together
        [{ config: { hasAd: true, hasUndeletedAd: false, hasAvailableAd: true } }, /get-config-v2：hasAvailableAd 为 true）/],
        [{ config: { hasAd: true, hasUndeletedAd: false, availableAdId: '1000000000000000077' } }, /get-config-v2：availableAdId 点名了一个计划）/],
        [{ config: { hasAd: false, hasUndeletedAd: true } }, /hasUndeletedAd 为 true；hasAd 却不是 true，应答自相矛盾/],
        // a shop that deleted its plan (hasAd true, nothing left) whose answer carries no createInfo: neither the card nor the tip is shown
        [{ config: { hasAd: true, hasUndeletedAd: false, createInfo: null } }, /没有返回 createInfo（hasAd 为 true，店铺删除过计划）.*两个入口都不显示/],
        // the tip's own hints 2 and 3 ask for another plan than the form makes
        [{ config: { hasAd: true, hasUndeletedAd: false, pcCreateInfoHint: '2' } }, /pcCreateInfoHint 是 2.*无号计划/],
        [{ config: { hasAd: true, hasUndeletedAd: false, pcCreateInfoHint: '3' } }, /pcCreateInfoHint 是 3.*可投商城.*不代为选择/],
        [{ config: { createInfo: null } }, /没有返回 createInfo/],
        [{ config: { createInfo: { canCreate: false, userId: AWEME }, pcCreateInfoHint: '2' } }, /canCreate 不是 true（pcCreateInfoHint 2）/],
        [{ config: { createInfo: { canCreate: null, userId: AWEME } } }, /canCreate 不是 true/],
        [{ config: { createInfo: { canCreate: true, userId: null } } }, /没有 userId（无号计划）/],
        [{ facts: { flags: { inUniShopMultiUid: true } } }, /inUniShopMultiUid.*BatchCreateAutoAwemeOrders/],
        [{ facts: { flags: { inSmartShippingInsuranceWhiteList: true } } }, /智能运费险/],
        [{ facts: { flags: { inSmartInstallmentWhiteList: true } } }, /智能分期免息/],
    ];
    for (const [over, pattern] of cases) {
        const input = gateInput({ ...over, facts: { ...over.facts, flags: { ...gateInput().facts.flags, ...(over.facts?.flags ?? {}) } } });
        const reasons = shopGateReasons(input);
        assert.equal(reasons.length, 1, `${JSON.stringify(over)} → ${reasons.join(' | ')}`);
        assert.match(reasons[0], pattern);
    }
});

test('showAigcForShop: a list is never userInfo, even one that carries a userId property; buildShopBody lists the AIGC fragment only when the field is sent', () => {
    assert.equal(showAigcForShop(Object.assign([], { userId: AWEME })), false);
    assert.equal(showAigcForShop([AWEME]), false);
    assert.equal(showAigcForShop({ userId: AWEME }), true);
    const args = { userId: AWEME, budgetUnits: '40050000', roi: 2.5, name: '2026/9/30_乘方全店托管_13:05:09' };
    const labels = (aigc) => buildShopBody({ ...args, aigc }).fragments.map((f) => f.transformer);
    assert.equal(labels(null).includes('EnableAigcCreativeCreateOrderForUniPromShop'), false, 'a hidden field contributes nothing, not even an empty fragment');
    assert.equal(labels(true).filter((l) => l === 'EnableAigcCreativeCreateOrderForUniPromShop').length, 1);
    assert.equal(labels(false).filter((l) => l === 'EnableAigcCreativeCreateOrderForUniPromShop').length, 1);
    assert.equal(labels(true).length, labels(null).length + 1);
});

test('shopGateReasons: a shop that DELETED its plan is offered the form through the page\'s tip (hasAd true, nothing left, createInfo present, the tip\'s hint 1); the tip\'s hints bind only there', () => {
    const deleted = (over = {}) => gateInput({ config: { hasAd: true, hasUndeletedAd: false, hasAvailableAd: false, availableAdId: null, pcCreateInfoHint: '1', ...over } });
    // the state the page shows the tip that invites the form in: hint 1 (the deleted-plan wording); any other hint or none is the tip 「全店计划暂不支持投放」 (the allow-list test below)
    assert.deepEqual(shopGateReasons(deleted()), []);
    // the same answer for a shop that has no plan at all (hasAd false) is offered whatever the hint says: the hint is the TIP's text and the card is shown instead
    for (const hint of ['1', '2', '3', null]) assert.deepEqual(shopGateReasons(gateInput({ config: { hasAd: false, pcCreateInfoHint: hint } })), [], `no plan, hint ${hint}`);
    // explicit falses are not evidence of a plan; a named plan or a true flag each is
    assert.deepEqual(shopGateReasons(deleted({ hasAvailableAd: false, availableAdId: null, hasUndeletedAd: false })), []);
    for (const over of [{ hasUndeletedAd: true }, { hasAvailableAd: true }, { availableAdId: '1000000000000000077' }]) {
        const reasons = shopGateReasons(deleted(over));
        assert.equal(reasons.length, 1, JSON.stringify(over));
        assert.match(reasons[0], /已经有全店托管计划/);
    }
    // the helper that lists the evidence: exactly the fields that say so, in a fixed order, and nothing for what is absent
    assert.deepEqual(existingPlanEvidence({}), []);
    assert.deepEqual(existingPlanEvidence({ hasUndeletedAd: false, hasAvailableAd: false, availableAdId: null }), []);
    assert.deepEqual(existingPlanEvidence({ hasUndeletedAd: true, hasAvailableAd: true, availableAdId: '7' }), ['hasUndeletedAd 为 true', 'hasAvailableAd 为 true', 'availableAdId 点名了一个计划']);
    assert.deepEqual(existingPlanEvidence({ hasUndeletedAd: 'true', hasAvailableAd: 1 }), [], 'only a real true counts (the reads refuse any other type before they get here)');
    // the plan availableAdInfo names is a plan the shop HAS, even when every flag says none (the page's own test for "a plan to show" is availableAdInfo.id)
    assert.deepEqual(existingPlanEvidence({ hasUndeletedAd: false, hasAvailableAd: false, availableAdId: null, availableAdInfoId: '1000000000000000077' }), ['availableAdInfo.id 点名了一个计划']);
    assert.deepEqual(existingPlanEvidence({ hasUndeletedAd: true, hasAvailableAd: true, availableAdId: '7', availableAdInfoId: '8' }),
        ['hasUndeletedAd 为 true', 'hasAvailableAd 为 true', 'availableAdId 点名了一个计划', 'availableAdInfo.id 点名了一个计划']);
    assert.deepEqual(existingPlanEvidence({ hasAvailableAdInfo: true, availableAdInfoId: null }), [], 'an availableAdInfo that names no plan is no evidence of one (the tip\'s allow-list blocks it on its own)');
});

test('onTipPath: the state in which the page\'s way in is the TIP for a shop that deleted its plan — hasAd true, createInfo there, nothing names a plan (the only state that asks for the promotion flag)', () => {
    const base = { hasAd: true, hasUndeletedAd: false, hasAvailableAd: false, availableAdId: null, availableAdInfoId: null, createInfo: { canCreate: true, userId: AWEME } };
    assert.equal(onTipPath(base), true);
    assert.equal(onTipPath({ ...base, hasUndeletedAd: null }), true, 'an answer that says nothing about undeleted plans is still the tip\'s state (the allow-list blocks it, it is not another route)');
    for (const [over, why] of [
        [{ hasAd: false }, 'no plan at all: the card, not the tip'], [{ createInfo: null }, 'no createInfo: neither entry'], [{ createInfo: undefined }, 'no createInfo'],
        [{ hasUndeletedAd: true }, 'a plan'], [{ hasAvailableAd: true }, 'a plan'], [{ availableAdId: '7' }, 'a plan'], [{ availableAdInfoId: '7' }, 'a plan named by availableAdInfo'],
    ]) assert.equal(onTipPath({ ...base, ...over }), false, why);
    // it is exactly where shopGateReasons asks the tip's questions: a state that is not the tip's never throws for want of the promotion flag
    for (const config of [{ ...base, hasAd: false }, { ...base, createInfo: null }, { ...base, hasUndeletedAd: true }]) {
        assert.doesNotThrow(() => shopGateReasons({ ...gateInput({ config }), promotion: null }));
    }
    assert.throws(() => shopGateReasons({ ...gateInput({ config: base }), promotion: null }), TypeError);
});

test('shopGateReasons: the tip\'s entry is an ALLOW-LIST — a shop that "deleted its plan" is offered only when the answer says everything the tip is built on; each missing or contradictory field blocks and is named', () => {
    const tip = (over = {}, promotion = {}) => gateInput({
        config: { hasAd: true, hasUndeletedAd: false, hasAvailableAd: false, availableAdId: null, hasAvailableAdInfo: false, availableAdInfoId: null, pcCreateInfoHint: '1', ...over }, promotion,
    });
    assert.deepEqual(shopGateReasons(tip()), []);
    const cases = [
        [{ hasUndeletedAd: null }, /hasAd 为 true，hasUndeletedAd 缺失.*要应答明说 hasUndeletedAd 为 false/, 'the answer says nothing about undeleted plans (null: the field is absent)'],
        [{ hasUndeletedAd: undefined }, /hasUndeletedAd 缺失/, 'the field is not there'],
        [{ hasAvailableAdInfo: true }, /带着 availableAdInfo（没有点名计划的 id）.*自相矛盾/, 'availableAdInfo describes a plan without naming it'],
        [{ pcCreateInfoHint: null }, /pcCreateInfoHint 缺失.*「全店计划暂不支持投放」.*只有 hint 1/, 'no hint: the tip says "not supported"'],
        [{ pcCreateInfoHint: '4' }, /pcCreateInfoHint 是 4.*「全店计划暂不支持投放」/, 'a hint this command knows nothing about'],
        [{ pcCreateInfoHint: '0' }, /pcCreateInfoHint 是 0/, 'another unknown hint'],
        [{ pcCreateInfoHint: '2' }, /pcCreateInfoHint 是 2.*无号计划/, 'hint 2 asks for a 无号 plan'],
        [{ pcCreateInfoHint: '3' }, /pcCreateInfoHint 是 3.*可投商城/, 'hint 3 asks for a choice of 抖音号'],
    ];
    for (const [over, pattern, why] of cases) {
        const reasons = shopGateReasons(tip(over));
        assert.equal(reasons.length, 1, `${why}: ${reasons.join(' | ')}`);
        assert.match(reasons[0], pattern, why);
    }
    // a plan that availableAdInfo NAMES is a plan the shop has, on either route: one plan per shop, nothing created — whatever the flags say
    for (const hasAd of [true, false]) {
        const reasons = shopGateReasons(gateInput({ config: { hasAd, hasUndeletedAd: false, hasAvailableAd: false, availableAdId: null, hasAvailableAdInfo: true, availableAdInfoId: EXISTING_ID, pcCreateInfoHint: '1' } }));
        assert.equal(reasons.length, 1, `hasAd ${hasAd}: ${reasons.join(' | ')}`);
        assert.match(reasons[0], hasAd ? /这个店铺已经有全店托管计划（get-config-v2：availableAdInfo\.id 点名了一个计划）/ : /这个店铺已经有全店托管计划（get-config-v2：availableAdInfo\.id 点名了一个计划；hasAd 却不是 true，应答自相矛盾）/);
    }
    // the card's route (no plan at all) does not ask the tip's questions: its flags may be silent and the hint is the tip's text, not the card's
    assert.deepEqual(shopGateReasons(gateInput({ config: { hasAd: false, hasUndeletedAd: null, pcCreateInfoHint: null } })), []);
    assert.deepEqual(shopGateReasons(gateInput({ config: { hasAd: false, hasUndeletedAd: null, hasAvailableAdInfo: true, pcCreateInfoHint: '9' } })), []);
    // every one that applies is reported
    const many = shopGateReasons(tip({ hasUndeletedAd: null, hasAvailableAdInfo: true, pcCreateInfoHint: '9' }, { active: true, hit520: true }));
    assert.equal(many.length, 4, many.join(' | '));
    assert.match(many[0], /hasUndeletedAd/);
    assert.match(many[1], /availableAdInfo/);
    assert.match(many[2], /pcCreateInfoHint 是 9/);
    assert.match(many[3], /大促期间/);
});

test('shopGateReasons: in a PROMOTION PERIOD the page shows the tip only to a shop that cannot create — a deleted shop that can has no entry, the reason names the flags that are on; the card\'s route is not affected', () => {
    const tip = (canCreate, promotion) => gateInput({
        config: { hasAd: true, hasUndeletedAd: false, hasAvailableAd: false, availableAdId: null, pcCreateInfoHint: '1', createInfo: { canCreate, userId: AWEME } }, promotion,
    });
    for (const [flags, named] of [
        [{ hit520: true }, 'IsHit520'], [{ hit618: true }, 'IsHit618'], [{ themeStage: 2 }, 'ThemeStage'], [{ themeStage: '' }, 'ThemeStage'], [{ themeStage: 0 }, 'ThemeStage'],
        [{ hit520: true, hit618: true, themeStage: 1 }, 'IsHit520、IsHit618、ThemeStage'],
    ]) {
        const reasons = shopGateReasons(tip(true, { active: true, ...flags }));
        assert.equal(reasons.length, 1, `${named}: ${reasons.join(' | ')}`);
        assert.match(reasons[0], new RegExp(`大促期间（${named}）：页面在大促期间只对 createInfo\\.canCreate 为 false 的店铺显示「删除过计划」的提示条.*canCreate === false.*没有这个入口`));
    }
    // a caller that says "active" without naming a flag still gets a reason that says what it is about
    assert.match(shopGateReasons(tip(true, { active: true }))[0], /^大促期间（大促标志为真）：/);
    // canCreate false: the page DOES show the tip then (its "cannot create" panel), so the promotion reason would be false; canCreate's own reason is the one
    const cannot = shopGateReasons(tip(false, { active: true, hit520: true }));
    assert.equal(cannot.length, 1);
    assert.match(cannot[0], /canCreate 不是 true/);
    // canCreate absent: the page shows no tip either (`canCreate === false` is false), and canCreate is not true: both said
    const unknown = shopGateReasons(tip(null, { active: true, hit618: true }));
    assert.equal(unknown.length, 2);
    assert.match(unknown.join('\n'), /大促期间（IsHit618）/);
    // no promotion period: nothing
    assert.deepEqual(shopGateReasons(tip(true, { active: false })), []);
    assert.deepEqual(shopGateReasons(tip(true, { active: false, hit520: false, hit618: false, themeStage: null })), []);
    // the card's route (a shop with no plan) is not about the promotion period, and its reads do not include the flag
    assert.deepEqual(shopGateReasons({ ...gateInput(), promotion: null }), []);
    assert.deepEqual(shopGateReasons(gateInput({ promotion: { active: true, hit618: true } })), []);
    // a shop that deleted its plan judged WITHOUT the flag is a programming error, never a pass
    assert.throws(() => shopGateReasons({ ...tip(true, {}), promotion: null }), (err) => err instanceof TypeError && /promotion flag/.test(err.message));
    assert.throws(() => shopGateReasons({ ...tip(true, {}), promotion: undefined }), TypeError);
    assert.throws(() => shopGateReasons({ ...tip(true, {}), promotion: 'no' }), TypeError);
});

test('shopGateReasons: every rule that applies is reported, in the page\'s order — not only the first', () => {
    const input = gateInput({
        facts: { ecpAccountType: 3, flags: { inUniShopMultiUid: true, inSmartShippingInsuranceWhiteList: true, inSmartInstallmentWhiteList: true } },
        option: { supportUniPromShop: false },
        config: { createInfo: { canCreate: false, userId: null }, pcCreateInfoHint: '1' },
    });
    const reasons = shopGateReasons(input);
    assert.equal(reasons.length, 7);
    assert.match(reasons[0], /账户类型/);
    assert.match(reasons[1], /supportUniPromShop/);
    assert.match(reasons[2], /canCreate/);
    assert.match(reasons[3], /userId/);
    assert.match(reasons[4], /inUniShopMultiUid/);
    assert.match(reasons[5], /智能运费险/);
    assert.match(reasons[6], /智能分期免息/);
});

test('shopExpectations: each field the create sets is compared strictly; the AIGC value only when it was sent — every field kills its own check (truth table)', () => {
    const args = { userId: AWEME, budgetUnits: UNITS, roi: 2.5, aigc: true };
    const row = {
        marGoal: 1, budget: UNITS, budgetMode: 0, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, scheduleType: 1, qcpxMode: 2, overallRoiCostItems: [4, 3],
        awemeUserIds: [AWEME], enableAigcCreative: true, autoManage: { adlabScene: 1, adlabMode: 1, enableAutoManage: true },
    };
    const list = shopExpectations(args);
    assert.deepEqual(list.map((e) => e.field), [
        'marGoal', 'budget', 'budgetMode', 'smartBidType', 'ecpRoi2Goal', 'deepExternalAction', 'scheduleType', 'qcpxMode', 'adlabScene', 'adlabMode', 'enableAutoManage', 'overallRoiCostItems', 'aweme', 'enableAigcCreative',
    ]);
    for (const e of list) assert.equal(e.matches(row), true, `${e.field} matches the row of a correct plan`);
    const spoil = {
        marGoal: { marGoal: 2 }, budget: { budget: '1' }, budgetMode: { budgetMode: 1 }, smartBidType: { smartBidType: 7 }, ecpRoi2Goal: { ecpRoi2Goal: 2.6 }, deepExternalAction: { deepExternalAction: 326 },
        scheduleType: { scheduleType: 2 }, qcpxMode: { qcpxMode: 1 }, adlabScene: { autoManage: { ...row.autoManage, adlabScene: 0 } }, adlabMode: { autoManage: { ...row.autoManage, adlabMode: 2 } },
        enableAutoManage: { autoManage: { ...row.autoManage, enableAutoManage: false } }, overallRoiCostItems: { overallRoiCostItems: [3] }, aweme: { awemeUserIds: [AWEME2] },
        enableAigcCreative: { enableAigcCreative: false },
    };
    for (const e of list) {
        const spoiled = { ...row, ...spoil[e.field] };
        assert.equal(e.matches(spoiled), false, `${e.field} notices its own field changing`);
        for (const other of list) if (other.field !== e.field && !['adlabScene', 'adlabMode', 'enableAutoManage'].includes(other.field) && !['adlabScene', 'adlabMode', 'enableAutoManage'].includes(e.field)) assert.equal(other.matches(spoiled), true, `${other.field} is not disturbed by ${e.field}`);
    }
    // what a detail that carries less reads as: no list, no aweme, no autoManage — nothing matches (null is never equal to a value)
    const empty = { marGoal: null, budget: null, budgetMode: null, smartBidType: null, ecpRoi2Goal: null, deepExternalAction: null, scheduleType: null, qcpxMode: null, overallRoiCostItems: null, awemeUserIds: null, enableAigcCreative: null, autoManage: null };
    for (const e of list) assert.equal(e.matches(empty), false, `${e.field} does not match a detail without the field`);
    assert.equal(list.find((e) => e.field === 'aweme').observed(empty), null);
    assert.equal(list.find((e) => e.field === 'overallRoiCostItems').observed(row), '4,3');
    // an extra 抖音号, or two, is not the plan asked for
    assert.equal(list.find((e) => e.field === 'aweme').matches({ ...row, awemeUserIds: [AWEME, AWEME2] }), false);
    assert.equal(list.find((e) => e.field === 'aweme').matches({ ...row, awemeUserIds: [] }), false);
    // the AIGC check exists only when the field was sent
    assert.equal(shopExpectations({ ...args, aigc: null }).some((e) => e.field === 'enableAigcCreative'), false);
    assert.equal(shopExpectations({ ...args, aigc: false }).find((e) => e.field === 'enableAigcCreative').matches({ ...row, enableAigcCreative: false }), true);
    // the cost items are compared as a set in ascending order: the platform may hand them back in any order
    assert.equal(list.find((e) => e.field === 'overallRoiCostItems').matches({ ...row, overallRoiCostItems: [3, 4] }), true);
    assert.equal(list.find((e) => e.field === 'overallRoiCostItems').matches({ ...row, overallRoiCostItems: [3, 4, 2] }), false);
});

test('platformEffects and shopEvidence say only what the code shows: the page announces no effect on other plans, and the request is grade B, not seen on the wire', () => {
    const effects = platformEffects();
    assert.ok(effects.length >= 3);
    assert.match(effects[0], /no publish confirmation/);
    assert.match(effects.join('\n'), /该商品已创建「全店托管」计划。当前计划成功创建后，全店托管计划将停止投放该商品/);
    assert.match(effects.join('\n'), /好物直付/);
    const evidence = shopEvidence();
    assert.equal(evidence.grade, 'B');
    assert.equal(evidence.seenOnTheWire, false);
    assert.match(evidence.basis, /createInfo/);
    assert.equal(EXTERNAL_ACTION_PURE_PAY_ROI, 576);
});

test('source hygiene: no fallback that turns a changed answer into "no data" in the three files of this package (?? [], || [], ?? 0, || 0)', () => {
    for (const file of ['create-shop-body.mjs', 'create-shop-reads.mjs', 'create-shop-roi.mjs', 'plan-create-shop.mjs']) {
        const text = fs.readFileSync(new URL(`../src/commands/qianchuan/${file}`, import.meta.url), 'utf8');
        assert.doesNotMatch(text, /\?\? \[\]|\|\| \[\]|\?\? 0\b|\|\| 0\b/, file);
    }
});
