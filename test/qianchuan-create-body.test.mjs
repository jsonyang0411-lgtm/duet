import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BUDGET_LIMITS, CreateInputError, EMOJI, MAX_PRODUCTS, awemeIneligibleReason, beijingToUnix, budgetRangeProblem, buildUniProductBody, checkBudget, checkName, checkRoi,
    checkSchedule, defaultAigc, fragmentAigc, fragmentEstimate, fragmentMultiMaterials, fragmentOrderName, fragmentProducts, hideAccount, lodashMerge, mergeFragments, nameWeight, parseAmount,
} from '../src/commands/qianchuan/create-body.mjs';

// The pure half of the 千川 plan-create: the body the page's form engine merges from its transformers (create-body.mjs), and the checks the page makes.
// The reference below is a SECOND, separately written transcription of the page's transformer callbacks (index~107 @34819 the form-level
// uni-product-create-order, index~94 @41096 the product field, …) with its own immutable merge; the builder is compared with it over a matrix of
// decisions. Every id, name and number is made up.

const AAVID = '9300000000000001';
const USER = '9200000000000011';
const NICK = '测试昵称甲';
const P1 = '1000000000000000011';
const P2 = '1000000000000000012';
const P3 = '1000000000000000013';

// -- an independent merge (returns a new value; lodash `merge` rules for plain data: arrays by index, undefined never overwrites, null replaces) --
function refMerge(a, b) {
    if (b === undefined) return a;
    const isArr = Array.isArray(b);
    const isObj = b !== null && typeof b === 'object';
    if (!isObj) return b;
    if (isArr) {
        const base = Array.isArray(a) ? a.slice() : [];
        b.forEach((x, i) => { base[i] = i in base ? refMerge(base[i], x) : refMerge(undefined, x); });
        return base;
    }
    const base = a !== null && typeof a === 'object' && !Array.isArray(a) ? { ...a } : {};
    for (const k of Object.keys(b)) base[k] = k in base ? refMerge(base[k], b[k]) : (b[k] === undefined ? undefined : refMerge(undefined, b[k]));
    return base;
}
const refMergeAll = (list) => list.reduce((acc, x) => refMerge(acc, x), {});
const strip = (o) => JSON.parse(JSON.stringify(o)); // what goes on the wire: undefined keys vanish

/** The page's transformers, in the order it runs them, written out again for these decisions. */
function reference(d) {
    const uid = d.userId;
    const parts = [];
    // form level: uni-product-create-order (cA drops top-level undefined) and GetUTMTransformer
    const top = {
        aavid: d.aavid, marGoal: 1, campaignScene: 0, campaignType: 1, orderChannel: 1,
        extra: { boundUserID: uid ? [uid] : undefined },
        autoManageCmd: { enableAutoManage: true, autoManageStrategyCmd: 0, enableFollowMaterial: false, enableAutoPause: false, adlabMode: 1 },
        deliveryCmds: [{ createCreativeInfo: { creativeSetting: { iesCoreUserId: uid } }, deliveryExtra: { brotherAdID: undefined }, deliveryStrategyCmd: { budgetMode: 0 }, promotionObjectCmd: { iesCoreUserId: uid } }],
    };
    parts.push(Object.fromEntries(Object.entries(top).filter(([, v]) => v !== undefined)));
    parts.push({ UTMParams: { Campaign: '', Medium: '', Source: '', Term: '', Content: '', Id: '' } });
    // fields, in layout order
    parts.push({ extra: { boundUserID: uid ? [uid] : undefined }, deliveryCmds: [{ promotionObjectCmd: { iesCoreUserId: uid }, createCreativeInfo: { creativeSetting: { iesCoreUserId: uid } } }] });
    parts.push({
        deliveryCmds: [{
            promotionObjectCmd: {
                productIDs: d.products.map((e) => e.id),
                productChannels: d.products.reduce((acc, t) => { const o = t?.channel ? t.channel : undefined; return o ? (acc[t.id] = o, acc) : acc; }, {}),
                productTagList: d.products.reduce((acc, t) => (acc[t.id] = t.tags, acc), {}),
            },
        }],
    });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { deepExternalAction: 576 } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { smartBidType: d.bid === 'nobid' ? 7 : 0 } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { overallROICostItems: [] } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { budget: d.budgetUnits, budgetMode: 0 } }] });
    // 放量: the estimate field is visible and sends the 权益预估; the ROI goal sits in a container that is display none for 放量, so it sends nothing. 控成本: the other way round.
    if (d.bid === 'nobid') {
        const e = d.estimate;
        parts.push({ deliveryCmds: [{ deliveryExtra: { roi2IsShowEstimate: e?.isShowEstimate, roi2MinEstimateConvert: e.minEstimateConvert, roi2EstimateConvert: e.estimateConvert, estimateRoi2Goal: e.estimateRoi, minEstimateRoi2Goal: e.minEstimateRoi } }] });
    } else {
        parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { ecpRoi2Goal: Number(d.roi) } }] });
    }
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { scheduleType: d.schedule.scheduleType, startTime: d.schedule.startDate ? String(d.schedule.startDate) : undefined, endTime: d.schedule.endDate ? String(d.schedule.endDate) : undefined } }] });
    parts.push({ deliveryCmds: [{ deliveryStrategyCmd: { QCPXMode: d.qcpx } }] });
    parts.push({ autoManageCmd: { enableSmartSelectMaterial: true }, deliveryCmds: [{ createCreativeInfo: { enableSelfSelectMaterial: false } }] });
    // createMultiProductsCreative (the page's two maps, for a product without self-selected creative)
    const first = d.products.map((e) => ({ createCreativeInfo: { blockVideoMaterial: [], blockImageMaterials: [], creativeSetting: { hideInAweme: true } }, productId: e.id, isUserEdit: false, deleteProductMaterials: true }));
    const second = first.map((e) => {
        const { videoMaterial, imageMaterial, titleMaterial, creativeSetting: r, blockVideoMaterial: o, blockImageMaterials: n } = { ...e.createCreativeInfo };
        const extra = d.deleteProductMaterials ? { deleteProductMaterials: e.deleteProductMaterials } : {};
        return { productId: e.productId, isUserEdit: e.isUserEdit, ...extra, createCreativeInfo: { creativeType: 2, creativeSetting: { iesCoreUserId: uid, creativeSource: d.nickName, hideInAweme: r.hideInAweme }, proceduralCreative: { videoMaterial, imageMaterial, titleMaterial, blockVideoMaterial: o, blockImageMaterials: n } } };
    });
    parts.push({ deliveryCmds: [{ createMultiProductsCreative: second }] });
    if (d.aigc !== null) parts.push({ autoManageCmd: { enableAigcCreative: d.aigc } });
    parts.push({ autoManageCmd: { enableStarCreative: false } });
    const t = String(d.name ?? '').trim();
    if (t) parts.push({ orderName: t });
    return strip(refMergeAll(parts));
}

const decisions = (over = {}) => ({
    aavid: AAVID, userId: USER, nickName: NICK, budgetUnits: '30050000', roi: 2.5, qcpx: 2, aigc: true, deleteProductMaterials: false, name: '测试计划A',
    schedule: { scheduleType: 1, startDate: null, endDate: null },
    products: [{ id: P1, channel: 3, tags: [101, 102] }, { id: P2, channel: null, tags: undefined }],
    ...over,
});
const build = (d) => buildUniProductBody({
    aavid: d.aavid, aweme: { userId: d.userId, nickName: d.nickName }, products: d.products, bid: d.bid ?? 'custom', budgetUnits: d.budgetUnits, roi: d.roi, estimate: d.estimate,
    schedule: d.schedule, qcpx: d.qcpx, aigc: d.aigc, deleteProductMaterials: d.deleteProductMaterials, name: d.name,
});
/** A 放量 decision: no ROI goal, and the 权益预估 the page fetched (made-up numbers). */
const ESTIMATE = { isShowEstimate: true, minEstimateConvert: '12', estimateConvert: '16', estimateRoi: 2.6, minEstimateRoi: 2.1, ignoredByThePage: 'x' };
const nobid = (over = {}) => decisions({ bid: 'nobid', roi: null, estimate: ESTIMATE, budgetUnits: '50000000', ...over });

test('the fixture tells its fields apart: no two of the ids, names and codes the tests feed the builder share a value', () => {
    const values = [AAVID, USER, NICK, P1, P2, P3, '测试计划A', '30050000', '2.5', '576'];
    assert.equal(new Set(values).size, values.length);
});

test('the builder equals the reference transcription of the page\'s transformers over a matrix of decisions (the body is compared as it goes on the wire)', () => {
    const matrix = [
        decisions(),
        decisions({ aigc: false }),
        decisions({ aigc: null }),
        decisions({ qcpx: 1 }),
        decisions({ deleteProductMaterials: true }),
        decisions({ budgetUnits: '30000000', roi: 0.01 }),
        decisions({ budgetUnits: '99999999999000', roi: 10000 }),
        decisions({ schedule: { scheduleType: 2, startDate: 1790816400, endDate: 1791420000 } }),
        decisions({ products: [{ id: P3, channel: 4, tags: [] }] }),
        decisions({ products: [{ id: P1, channel: 3, tags: [1] }, { id: P2, channel: 4, tags: [2, 3] }, { id: P3, channel: null, tags: undefined }] }),
        decisions({ name: '  带空格的名字  ' }),
        decisions({ nickName: '' }),
        nobid(),
        nobid({ aigc: false, qcpx: 1 }),
        nobid({ estimate: { isShowEstimate: false, minEstimateConvert: '', estimateConvert: '', estimateRoi: 0, minEstimateRoi: 0 } }),
        nobid({ estimate: { isShowEstimate: true, minEstimateConvert: null, estimateConvert: undefined, estimateRoi: 3, minEstimateRoi: null } }),
        nobid({ estimate: { isShowEstimate: true } }),
        nobid({ schedule: { scheduleType: 2, startDate: 1790816400, endDate: 1791420000 }, deleteProductMaterials: true, products: [{ id: P3, channel: 4, tags: [] }] }),
    ];
    for (const d of matrix) assert.deepEqual(strip(build(d).body), reference(d), JSON.stringify(d).slice(0, 120));
});

test('a 放量 body: smartBidType 7, no ROI goal, the 权益预估 in deliveryExtra (the five fields the page\'s transformer names, nothing else of the answer), everything else as for 控成本', () => {
    const { body, fragments } = build(nobid());
    const cmd = strip(body).deliveryCmds[0];
    assert.equal(cmd.deliveryStrategyCmd.smartBidType, 7);
    assert.equal(Object.hasOwn(cmd.deliveryStrategyCmd, 'ecpRoi2Goal'), false);
    assert.equal(cmd.deliveryStrategyCmd.deepExternalAction, 576, 'the deep-conversion field sits outside the container that 放量 hides: it still sends 净成交ROI');
    assert.deepEqual(cmd.deliveryExtra, { roi2IsShowEstimate: true, roi2MinEstimateConvert: '12', roi2EstimateConvert: '16', estimateRoi2Goal: 2.6, minEstimateRoi2Goal: 2.1 });
    assert.deepEqual(Object.keys(cmd.deliveryStrategyCmd), ['budgetMode', 'deepExternalAction', 'smartBidType', 'overallROICostItems', 'budget', 'scheduleType', 'QCPXMode']);
    assert.deepEqual(cmd.deliveryStrategyCmd.overallROICostItems, []);
    assert.deepEqual(fragments.map((f) => f.transformer), [
        'uni-product-create-order', 'GetUTMTransformer', 'AwemeInfoTransformer', 'CreateOrder (product)', 'CreateOrderForUniPromProduct (deepExternalAction)', 'SmartBidTypeTransformer',
        'CreateOrderForUniPromProduct (overallROICostItems)', 'CreateOrder (budget)', 'EstimateCreateOrderForUniPromProduct', 'CreateOrder (schedule)', 'QcpxCreateOrder',
        'MaterialTypeCreateOrderForUniPromProduct', 'CreateOrderForUniPromProduct (MultiMaterialInfo)', 'EnableAigcCreativeCreateOrderForUniPromProduct', 'CreateOrder (star creative)', 'OrderNameCreateOrder',
    ]);
    assert.ok(fragments.every((f) => Number.isInteger(f.module)));
    // the same account, aweme and products as a 控成本 plan: only the bid part differs
    const custom = strip(build(decisions({ budgetUnits: '50000000' })).body);
    const other = strip(build(nobid()).body);
    delete custom.deliveryCmds[0].deliveryStrategyCmd.ecpRoi2Goal;
    delete custom.deliveryCmds[0].deliveryStrategyCmd.smartBidType;
    delete other.deliveryCmds[0].deliveryStrategyCmd.smartBidType;
    other.deliveryCmds[0].deliveryExtra = {};
    assert.deepEqual(other, custom);
});

test('fragmentEstimate: the five fields under the names the page\'s transformer sends; a null stays null, an absent one is absent, an unknown field of the answer is not sent', () => {
    const f = fragmentEstimate(ESTIMATE);
    assert.equal(f.transformer, 'EstimateCreateOrderForUniPromProduct');
    assert.deepEqual(strip(f.data), { deliveryCmds: [{ deliveryExtra: { roi2IsShowEstimate: true, roi2MinEstimateConvert: '12', roi2EstimateConvert: '16', estimateRoi2Goal: 2.6, minEstimateRoi2Goal: 2.1 } }] });
    assert.deepEqual(strip(fragmentEstimate({ isShowEstimate: true, minEstimateConvert: null }).data).deliveryCmds[0].deliveryExtra, { roi2IsShowEstimate: true, roi2MinEstimateConvert: null });
    assert.deepEqual(strip(fragmentEstimate({ isShowEstimate: false }).data).deliveryCmds[0].deliveryExtra, { roi2IsShowEstimate: false });
    assert.deepEqual(strip(mergeFragments([fragmentEstimate({ isShowEstimate: true, estimateRoi: 0, minEstimateRoi: 0, estimateConvert: '', minEstimateConvert: '' })])).deliveryCmds[0].deliveryExtra, {
        roi2IsShowEstimate: true, roi2MinEstimateConvert: '', roi2EstimateConvert: '', estimateRoi2Goal: 0, minEstimateRoi2Goal: 0,
    }, 'zero and empty text are values, not absences');
});

test('the merged body has the page\'s shape: ONE deliveryCmds element (an array merged by index), an empty deliveryExtra, the account first, no key the page does not send', () => {
    const { body } = build(decisions());
    assert.equal(Object.keys(body)[0], 'aavid');
    assert.equal(body.deliveryCmds.length, 1, 'every field\'s deliveryCmds:[{…}] lands in the same element');
    const cmd = body.deliveryCmds[0];
    assert.deepEqual(strip(cmd.deliveryExtra), {}, 'a create carries an EMPTY deliveryExtra: brotherAdID is a transfer\'s');
    assert.deepEqual(Object.keys(cmd).sort(), ['createCreativeInfo', 'createMultiProductsCreative', 'deliveryExtra', 'deliveryStrategyCmd', 'promotionObjectCmd']);
    // what goes on the wire: a long-running plan has no startTime / endTime (their undefined keys vanish from the JSON)
    assert.deepEqual(Object.keys(strip(cmd.deliveryStrategyCmd)).sort(), ['QCPXMode', 'budget', 'budgetMode', 'deepExternalAction', 'ecpRoi2Goal', 'overallROICostItems', 'scheduleType', 'smartBidType']);
    assert.deepEqual(Object.keys(strip(body)).sort(), ['UTMParams', 'aavid', 'autoManageCmd', 'campaignScene', 'campaignType', 'deliveryCmds', 'extra', 'marGoal', 'orderChannel', 'orderName']);
    assert.deepEqual(strip(body.extra), { boundUserID: [USER] });
    assert.equal(body.marGoal, 1);
    assert.equal(body.campaignType, 1);
    assert.equal(body.orderChannel, 1);
    assert.equal(cmd.deliveryStrategyCmd.deepExternalAction, 576, '净成交ROI');
    assert.equal(cmd.deliveryStrategyCmd.budget, '30050000', 'a string of 1/100000 yuan');
    assert.equal(cmd.deliveryStrategyCmd.ecpRoi2Goal, 2.5, 'a number');
    assert.equal(cmd.createCreativeInfo.enableSelfSelectMaterial, false);
    assert.equal(body.autoManageCmd.enableSmartSelectMaterial, true);
    assert.equal(body.autoManageCmd.enableStarCreative, false);
});

test('the fragments come in the order the page runs its transformers: the two form-level ones, then the fields in layout order; a 控成本 plan has the ROI field', () => {
    const { fragments } = build(decisions());
    assert.deepEqual(fragments.map((f) => f.transformer), [
        'uni-product-create-order', 'GetUTMTransformer', 'AwemeInfoTransformer', 'CreateOrder (product)', 'CreateOrderForUniPromProduct (deepExternalAction)', 'SmartBidTypeTransformer',
        'CreateOrderForUniPromProduct (overallROICostItems)', 'CreateOrder (budget)', 'CreateOrder (roi2 goal)', 'CreateOrder (schedule)', 'QcpxCreateOrder',
        'MaterialTypeCreateOrderForUniPromProduct', 'CreateOrderForUniPromProduct (MultiMaterialInfo)', 'EnableAigcCreativeCreateOrderForUniPromProduct', 'CreateOrder (star creative)', 'OrderNameCreateOrder',
    ]);
    assert.ok(fragments.every((f) => Number.isInteger(f.module)), 'each fragment names the module that defines the page transformer');
});

test('the AIGC value is sent only when the account\'s feature flag is on: null adds nothing, a boolean lands in autoManageCmd', () => {
    assert.deepEqual(fragmentAigc(null).data, {});
    assert.deepEqual(fragmentAigc(true).data, { autoManageCmd: { enableAigcCreative: true } });
    assert.deepEqual(fragmentAigc(false).data, { autoManageCmd: { enableAigcCreative: false } });
    assert.equal(Object.hasOwn(strip(build(decisions({ aigc: null })).body.autoManageCmd), 'enableAigcCreative'), false);
    assert.equal(strip(build(decisions({ aigc: false })).body.autoManageCmd).enableAigcCreative, false);
});

test('deleteProductMaterials is sent per product only for the whitelist flag uni_material_unlimited; the block lists are empty; the source is the aweme\'s nickname', () => {
    const plain = fragmentMultiMaterials({ userId: USER, nickName: NICK, productIds: [P1, P2] }).data.deliveryCmds[0].createMultiProductsCreative;
    assert.equal(plain.length, 2);
    for (const c of plain) {
        assert.equal(Object.hasOwn(c, 'deleteProductMaterials'), false);
        assert.equal(c.isUserEdit, false);
        assert.deepEqual(strip(c.createCreativeInfo), { creativeType: 2, creativeSetting: { iesCoreUserId: USER, creativeSource: NICK, hideInAweme: true }, proceduralCreative: { blockVideoMaterial: [], blockImageMaterials: [] } });
    }
    assert.deepEqual(plain.map((c) => c.productId), [P1, P2]);
    const flagged = fragmentMultiMaterials({ userId: USER, nickName: NICK, productIds: [P1], deleteProductMaterials: true }).data.deliveryCmds[0].createMultiProductsCreative;
    assert.equal(flagged[0].deleteProductMaterials, true);
});

test('products: a channel is sent only when it is truthy (0 and null are not), the tag list per id, ids in the order given', () => {
    const rows = [{ id: P1, channel: 3, tags: [7] }, { id: P2, channel: 0, tags: undefined }, { id: P3, channel: null, tags: [] }];
    const cmd = strip(fragmentProducts(rows).data.deliveryCmds[0].promotionObjectCmd);
    assert.deepEqual(cmd.productIDs, [P1, P2, P3]);
    assert.deepEqual(cmd.productChannels, { [P1]: 3 });
    assert.deepEqual(cmd.productTagList, { [P1]: [7], [P3]: [] });
    assert.deepEqual(strip(fragmentProducts([]).data.deliveryCmds[0].promotionObjectCmd), { productIDs: [], productChannels: {}, productTagList: {} });
});

test('the name fragment trims, and a blank name adds nothing (the page\'s transformer returns undefined)', () => {
    assert.deepEqual(fragmentOrderName('  甲乙  ').data, { orderName: '甲乙' });
    assert.equal(fragmentOrderName('   ').data, undefined);
    assert.equal(fragmentOrderName(undefined).data, undefined);
    assert.equal(Object.hasOwn(strip(build(decisions({ name: '   ' })).body), 'orderName'), false);
});

test('buildUniProductBody refuses what the page cannot produce: a 控成本 plan without ROI, a 放量 plan with one, another bid type', () => {
    const base = { aavid: AAVID, aweme: { userId: USER, nickName: NICK }, products: [{ id: P1 }], budgetUnits: '30000000', schedule: { scheduleType: 1 }, qcpx: 2, aigc: null, name: 'x' };
    assert.throws(() => buildUniProductBody({ ...base, bid: 'custom', roi: null }), /needs its ROI goal/);
    assert.throws(() => buildUniProductBody({ ...base, bid: 'nobid', roi: 2 }), /has no ROI goal/);
    for (const bid of ['constructor', '__proto__', 'toString', 'other', undefined]) assert.throws(() => buildUniProductBody({ ...base, bid, roi: 2 }), /bid must be custom or nobid/);
    // 放量 needs the 权益预估 its visible estimate field sends
    for (const estimate of [undefined, null]) assert.throws(() => buildUniProductBody({ ...base, bid: 'nobid', roi: null, estimate }), /needs its 权益预估/);
    // 放量 builds without the ROI field
    const built = buildUniProductBody({ ...base, bid: 'nobid', roi: null, estimate: ESTIMATE });
    assert.equal(strip(built.body).deliveryCmds[0].deliveryStrategyCmd.smartBidType, 7);
    assert.equal(Object.hasOwn(strip(built.body).deliveryCmds[0].deliveryStrategyCmd, 'ecpRoi2Goal'), false);
    // a 控成本 plan does not send a 权益预估 even when one is passed (the field is display none for it)
    const custom = buildUniProductBody({ ...base, bid: 'custom', roi: 2, estimate: ESTIMATE });
    assert.deepEqual(strip(custom.body).deliveryCmds[0].deliveryExtra, {});
});

// ---------------------------------------------------------------------------------------------------------------------
// lodash merge, as the engine uses it

test('lodashMerge follows lodash merge for plain data: arrays merge by index, a longer source appends, undefined never overwrites, null and scalars replace', () => {
    assert.deepEqual(lodashMerge({ a: [{ x: 1 }] }, { a: [{ y: 2 }] }), { a: [{ x: 1, y: 2 }] });
    assert.deepEqual(lodashMerge({ a: [1, 2, 3] }, { a: [9] }), { a: [9, 2, 3] });
    assert.deepEqual(lodashMerge({ a: [{ x: 1 }] }, { a: [{ y: 2 }, { z: 3 }] }), { a: [{ x: 1, y: 2 }, { z: 3 }] });
    assert.deepEqual(lodashMerge({ a: 1, b: { c: 2 } }, { a: undefined, b: { c: undefined, d: 3 } }), { a: 1, b: { c: 2, d: 3 } });
    assert.deepEqual(lodashMerge({ a: 1 }, { a: null }), { a: null });
    assert.deepEqual(lodashMerge({ a: { b: 1 } }, { a: 5 }), { a: 5 });
    assert.deepEqual(lodashMerge({ a: 5 }, { a: { b: 1 } }), { a: { b: 1 } });
    assert.deepEqual(lodashMerge({ a: [1] }, { a: { b: 1 } }), { a: { b: 1 } }, 'an object over an array replaces the array');
    // a key that is absent from the target is created even when the source value is undefined (it vanishes from the JSON)
    const created = lodashMerge({}, { k: undefined });
    assert.equal('k' in created, true);
    assert.equal(JSON.stringify(created), '{}');
    // the same source merged twice changes nothing; the source is never mutated
    const src = { a: [{ x: 1 }], b: { c: 1 } };
    const once = lodashMerge({}, src);
    assert.deepEqual(lodashMerge(structuredClone(once), src), once);
    assert.deepEqual(src, { a: [{ x: 1 }], b: { c: 1 } });
    assert.notEqual(once.a, src.a, 'arrays are copied, not shared');
});

test('lodashMerge never merges __proto__, constructor or prototype (a body built from platform text cannot poison Object.prototype)', () => {
    const src = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"prototype":{"polluted":3},"ok":1}');
    const out = lodashMerge({}, src);
    assert.equal(({}).polluted, undefined);
    assert.deepEqual(Object.keys(out), ['ok']);
    assert.deepEqual(mergeFragments([{ data: src }]), { ok: 1 });
    assert.deepEqual(mergeFragments([{ data: undefined }, { data: { a: 1 } }, { data: undefined }]), { a: 1 });
});

// ---------------------------------------------------------------------------------------------------------------------
// The page's checks

const refuses = (fn, pattern) => assert.throws(fn, (err) => err instanceof CreateInputError && pattern.test(err.message), String(pattern));

test('parseAmount: plain decimals only — a sign, an exponent, a leading zero, three decimals, text and nothing are refused; a blank around a number is trimmed', () => {
    assert.deepEqual(parseAmount('300', 'x'), { text: '300', cents: 30000n });
    assert.deepEqual(parseAmount('0.01', 'x'), { text: '0.01', cents: 1n });
    assert.deepEqual(parseAmount(' 12 ', 'x'), { text: '12', cents: 1200n });
    assert.deepEqual(parseAmount(300.5, 'x'), { text: '300.5', cents: 30050n });
    assert.deepEqual(parseAmount('0', 'x'), { text: '0', cents: 0n });
    for (const bad of ['-5', '+5', '1e3', '1E3', '0x10', '01', '00.5', '1.234', '1.', '.5', 'abc', '', '  ', '1,000', '1 000', '１２']) refuses(() => parseAmount(bad, 'x'), /x/);
    for (const bad of [Infinity, NaN, undefined, null, 1e21]) refuses(() => parseAmount(bad, 'x'), /x/);
});

test('checkBudget: 控成本 300 ~ 999999999.99 yuan, converted as the page does (yuan × 100000, done on integers); boundary values, decimals, huge and negative', () => {
    assert.deepEqual(checkBudget('300', 'custom'), { yuan: '300', units: '30000000' });
    assert.deepEqual(checkBudget('300.5', 'custom'), { yuan: '300.5', units: '30050000' });
    assert.deepEqual(checkBudget('300.05', 'custom'), { yuan: '300.05', units: '30005000' });
    assert.deepEqual(checkBudget('999999999.99', 'custom'), { yuan: '999999999.99', units: '99999999999000' });
    assert.deepEqual(checkBudget(' 400 ', 'custom'), { yuan: '400', units: '40000000' });
    for (const bad of ['299.99', '0', '0.01', '1000000000', '999999999.991', '-300', '1e3', '300.123']) refuses(() => checkBudget(bad, 'custom'), /budget/);
    // 放量: the range is the platform's to name (budgetRangeProblem), so only the number format and "more than 0" are checked here
    assert.deepEqual(checkBudget('30', 'nobid'), { yuan: '30', units: '3000000' });
    assert.deepEqual(checkBudget('0.01', 'nobid'), { yuan: '0.01', units: '1000' });
    assert.deepEqual(checkBudget('1000000000000', 'nobid'), { yuan: '1000000000000', units: '100000000000000000' }, 'no upper bound of its own');
    refuses(() => checkBudget('0', 'nobid'), /more than 0/);
    refuses(() => checkBudget('0.00', 'nobid'), /more than 0/);
    refuses(() => checkBudget('30.123', 'nobid'), /at most two decimals/);
    refuses(() => checkBudget('-30', 'nobid'), /plain decimal number/);
    // the conversion is exact for every 2-decimal amount (a float multiply is not)
    for (const cents of [30001, 30007, 123457, 999999, 1234567, 99999999999]) {
        const yuan = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
        if (cents < 30000) continue;
        assert.equal(checkBudget(yuan, 'custom').units, String(BigInt(cents) * 1000n), yuan);
    }
    for (const bid of ['constructor', '__proto__', 'toString', 'other', undefined]) refuses(() => checkBudget('300', bid), /no budget rule/);
    assert.deepEqual(Object.keys(BUDGET_LIMITS).sort(), ['custom', 'nobid']);
});

test('budgetRangeProblem: the page\'s range check for 放量 — the platform\'s min and max count only when its answer carried a budget; a zero or missing one falls back to 30 / 999999999.99', () => {
    const named = { budget: 800, budgetMin: 500, budgetMax: 5000 };
    assert.equal(budgetRangeProblem('500', named), null);
    assert.equal(budgetRangeProblem('5000', named), null);
    assert.equal(budgetRangeProblem('499.99', named), '预算不少于500元，不超过5,000元，请正确输入');
    assert.equal(budgetRangeProblem('5000.01', named), '预算不少于500元，不超过5,000元，请正确输入');
    assert.equal(budgetRangeProblem('20', null), '预算不少于30元，不超过999,999,999.99元，请正确输入');
    assert.equal(budgetRangeProblem('30', null), null);
    assert.equal(budgetRangeProblem('999999999.99', undefined), null);
    assert.equal(budgetRangeProblem('1000000000', null), '预算不少于30元，不超过999,999,999.99元，请正确输入');
    assert.equal(budgetRangeProblem('100', { budget: null, budgetMin: 500, budgetMax: 600 }), null, 'no suggested budget: the platform\'s range is not used');
    assert.equal(budgetRangeProblem('700', { budget: 800, budgetMin: 500, budgetMax: null }), null, 'a missing max is the default one');
    assert.equal(budgetRangeProblem('20', { budget: 800, budgetMin: null, budgetMax: 5000 }), '预算不少于30元，不超过5,000元，请正确输入', 'a missing min is the default one');
    assert.equal(budgetRangeProblem('9', { budget: 0, budgetMin: 8.5, budgetMax: 5000 }), null, 'a budget of 0 is still a budget; the platform\'s lower min applies');
    assert.equal(budgetRangeProblem('8.49', { budget: 800, budgetMin: 8.5, budgetMax: 5000 }), '预算不少于8.5元，不超过5,000元，请正确输入');
    refuses(() => budgetRangeProblem('abc', null), /budget/);
});

test('checkRoi: 0.01 ~ 10000, at most two decimals; the number the page sends is Number(text)', () => {
    assert.equal(checkRoi('2.5'), 2.5);
    assert.equal(checkRoi('2.50'), 2.5);
    assert.equal(checkRoi(' 12 '), 12);
    assert.equal(checkRoi('0.01'), 0.01);
    assert.equal(checkRoi('10000'), 10000);
    assert.equal(checkRoi(3), 3);
    for (const bad of ['0', '0.009', '10000.01', '10001', '-1', '1e3', '1.234', '', 'x', '0.00']) refuses(() => checkRoi(bad), /ROI goal/);
});

test('nameWeight: the CJK ideographs (U+4E00 ~ U+9FFF) and the eight full-width marks ！，。；：（）？ count 2, the rest 1 — the page\'s rule (module 99359 `nI`)', () => {
    assert.equal(nameWeight('abc'), 3);
    assert.equal(nameWeight('计划'), 4);
    assert.equal(nameWeight('计划,ok'), 7);
    assert.equal(nameWeight('！，。；：（）？'), 16);
    assert.equal(nameWeight(''), 0);
    assert.equal(nameWeight(undefined), 0);
});

test('checkName: not blank, at most 100 by that weight (50 Chinese characters), no emoji; the trimmed name comes back', () => {
    assert.equal(checkName('  测试计划  '), '测试计划');
    assert.equal(checkName('测'.repeat(50)), '测'.repeat(50));
    assert.equal(checkName('a'.repeat(100)), 'a'.repeat(100));
    refuses(() => checkName('测'.repeat(51)), /too long/);
    refuses(() => checkName('a'.repeat(101)), /too long/);
    assert.equal(checkName(`${'测'.repeat(49)}ab`).length, 51, '49 Chinese characters and two ASCII weigh exactly 100');
    refuses(() => checkName(`${'测'.repeat(49)}abc`), /too long/);
});

test('checkName: blank refused; emoji refused (presentation, variation selector, modifier, flag, keycap); text symbols without a selector are not emoji', () => {
    for (const blank of ['', '   ', undefined, null, '\t']) refuses(() => checkName(blank), /name is required/);
    for (const emoji of ['计划😀', '👍🏽', '🇨🇳', '1️⃣', '❤️', '⭐️']) refuses(() => checkName(emoji), /emoji/);
    for (const fine of ['计划™', '©2026', '①②', 'a+b', '#1', '100%']) assert.equal(checkName(fine), fine);
    assert.equal(EMOJI.test('plain'), false);
});

test('beijingToUnix: Beijing time (UTC+8) as Unix seconds; a date that does not exist, a wrong shape, an hour of 24 are refused', () => {
    assert.equal(beijingToUnix('2026-10-01 09:00', 'x'), Date.UTC(2026, 9, 1, 1, 0) / 1000);
    assert.equal(beijingToUnix('2026-10-01', 'x'), Date.UTC(2026, 8, 30, 16, 0) / 1000, 'a date alone is midnight Beijing time');
    // the page's date picker stores an END day as endOf("day"): 23:59:59 of that day — a date alone, and only a date alone, takes it
    assert.equal(beijingToUnix('2026-10-01', 'x', { endOfDay: true }), Date.UTC(2026, 9, 1, 15, 59, 59) / 1000, 'a date alone as an end is the last second of the day');
    assert.equal(beijingToUnix('2026-10-01', 'x', { endOfDay: false }), beijingToUnix('2026-10-01', 'x'));
    assert.equal(beijingToUnix('2026-10-01 09:00', 'x', { endOfDay: true }), Date.UTC(2026, 9, 1, 1, 0) / 1000, 'a time is used as given, as a start or as an end');
    assert.equal(beijingToUnix('2026-10-01 00:00', 'x', { endOfDay: true }), Date.UTC(2026, 8, 30, 16, 0) / 1000, 'midnight given as a time stays midnight');
    assert.equal(beijingToUnix('2026-12-31', 'x', { endOfDay: true }), Date.UTC(2026, 11, 31, 15, 59, 59) / 1000, 'the year end');
    assert.equal(beijingToUnix('2024-02-29', 'x', { endOfDay: true }) - beijingToUnix('2024-02-29', 'x'), 86399, 'always the same day: 23:59:59 after its midnight');
    assert.throws(() => beijingToUnix('2026-02-30', 'end', { endOfDay: true }), (err) => err instanceof CreateInputError && /end/.test(err.message), 'a date that does not exist is refused as an end too');
    assert.equal(beijingToUnix('2026-12-31 23:59', 'x'), Date.UTC(2026, 11, 31, 15, 59) / 1000);
    assert.equal(beijingToUnix('2024-02-29', 'x'), Date.UTC(2024, 1, 28, 16, 0) / 1000, 'a leap day');
    for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-10-01 24:00', '2026-10-01 09:60', '2026/10/01', '2026-10-1', 'tomorrow', '', undefined, '2026-10-01T09:00']) {
        assert.throws(() => beijingToUnix(bad, 'start'), (err) => err instanceof CreateInputError && /start/.test(err.message), String(bad));
    }
});

test('checkSchedule: neither is a long-running plan from now; both is a start/end in Unix seconds; one alone, an end not after the start, an end past 2038-01-01 are refused', () => {
    assert.deepEqual(checkSchedule({}), { scheduleType: 1, startDate: null, endDate: null });
    assert.deepEqual(checkSchedule({ start: '', end: undefined }), { scheduleType: 1, startDate: null, endDate: null });
    const both = checkSchedule({ start: '2026-10-01 09:00', end: '2026-10-08 23:59' });
    assert.deepEqual(both, { scheduleType: 2, startDate: Date.UTC(2026, 9, 1, 1, 0) / 1000, endDate: Date.UTC(2026, 9, 8, 15, 59) / 1000 });
    refuses(() => checkSchedule({ start: '2026-10-01' }), /both a start and an end/);
    refuses(() => checkSchedule({ end: '2026-10-01' }), /both a start and an end/);
    refuses(() => checkSchedule({ start: '2026-10-01 09:00', end: '2026-10-01 09:00' }), /after the start/);
    refuses(() => checkSchedule({ start: '2026-10-02', end: '2026-10-01' }), /after the start/);
    assert.equal(checkSchedule({ start: '2037-12-01', end: '2038-01-01' }).scheduleType, 2, 'the latest selectable date itself is allowed');
    // the page's own limit is on the DAY (index~60 `B` compares the chosen day with maxSelectDate): any time of 2038-01-01 is inside it, the next day is not
    assert.equal(checkSchedule({ start: '2037-12-01', end: '2038-01-01 00:01' }).endDate, Date.UTC(2037, 11, 31, 16, 1) / 1000);
    assert.equal(checkSchedule({ start: '2037-12-01', end: '2038-01-01' }).endDate, Date.UTC(2038, 0, 1, 15, 59, 59) / 1000, 'the whole of the last selectable day');
    refuses(() => checkSchedule({ start: '2037-12-01', end: '2038-01-02' }), /2038-01-01/);
    refuses(() => checkSchedule({ start: '2037-12-01', end: '2038-01-02 00:00' }), /2038-01-01/);
});

test('checkSchedule: a date alone is the whole day as the page\'s date picker stores it — a start at 00:00:00, an END AT 23:59:59 (an end sent as its midnight would stop the plan a day early)', () => {
    const one = checkSchedule({ start: '2026-10-01', end: '2026-10-07' });
    assert.equal(one.startDate, Date.UTC(2026, 8, 30, 16, 0, 0) / 1000, 'the start: the first second of 2026-10-01 in Beijing');
    assert.equal(one.endDate, Date.UTC(2026, 9, 7, 15, 59, 59) / 1000, 'the end: the last second of 2026-10-07 in Beijing, not its midnight');
    assert.notEqual(one.endDate, Date.UTC(2026, 9, 6, 16, 0, 0) / 1000);
    // one calendar day is a real plan for the picker (an end day may be the start day), and is now one for this check too
    const day = checkSchedule({ start: '2026-10-07', end: '2026-10-07' });
    assert.equal(day.endDate - day.startDate, 86399);
    // the days before it are still not after the start
    refuses(() => checkSchedule({ start: '2026-10-07', end: '2026-10-06' }), /after the start/);
    // a time is used as given at either end
    const timed = checkSchedule({ start: '2026-10-01 09:00', end: '2026-10-07 18:30' });
    assert.deepEqual([timed.startDate, timed.endDate], [Date.UTC(2026, 9, 1, 1, 0) / 1000, Date.UTC(2026, 9, 7, 10, 30) / 1000]);
    // a date-only end after a start that is a time later the same day is refused (23:59:59 is not after 23:59:59+)
    refuses(() => checkSchedule({ start: '2026-10-07 23:59', end: '2026-10-07 23:59' }), /after the start/);
    assert.equal(checkSchedule({ start: '2026-10-07 23:59', end: '2026-10-07' }).endDate, Date.UTC(2026, 9, 7, 15, 59, 59) / 1000, '23:59:59 is one second after 23:59:00');
});

test('hideAccount: the account becomes <aavid> wherever it stands as a string or a whole digit run inside one — and a short wrong account can no more make the copy unreadable than it can throw', () => {
    const body = { aavid: AAVID, n: 1234, deliveryCmds: [{ ids: [AAVID, '1', 2], nested: { text: `{"aavid":"${AAVID}"}`, other: `x${AAVID}9`, none: undefined } }], flag: true, empty: null, gone: undefined };
    const shown = hideAccount(body, AAVID);
    assert.deepEqual(shown, { aavid: '<aavid>', n: 1234, deliveryCmds: [{ ids: ['<aavid>', '1', 2], nested: { text: '{"aavid":"<aavid>"}', other: `x${AAVID}9` } }], flag: true, empty: null });
    assert.equal(Object.hasOwn(shown, 'gone'), false, 'a key whose value is undefined is left out, as JSON.stringify leaves it out');
    assert.equal(JSON.stringify(shown).includes(AAVID.slice(0, 10)), true, 'an id that merely CONTAINS the account is not the account: only the whole run is replaced');
    assert.notEqual(body.aavid, '<aavid>', 'the original is not touched');
    // the wrong accounts a person can type: digits that also occur inside numbers, or a lone 0 / 1 / 7
    for (const short of ['7', '0', '1', '576']) {
        const b = { aavid: short, deliveryCmds: [{ ids: ['1000000000000000576', short], budget: '30050000', n: 576, t: `{"aavid":"${short}"}` }] };
        const s2 = hideAccount(b, short);
        assert.deepEqual(s2, { aavid: '<aavid>', deliveryCmds: [{ ids: ['1000000000000000576', '<aavid>'], budget: '30050000', n: 576, t: '{"aavid":"<aavid>"}' }] }, short);
        assert.doesNotThrow(() => JSON.parse(JSON.stringify(s2)), short);
    }
    // no account to hide (undefined, empty, not text): the data is returned as it is, copied
    for (const none of [undefined, '', null, 7]) assert.deepEqual(hideAccount({ a: '7', b: [1, undefined] }, none), { a: '7', b: [1, null] }, String(none));
    // regular-expression characters in the account are text, not syntax
    assert.deepEqual(hideAccount({ a: 'x.y' }, 'x.y'), { a: '<aavid>' });
    assert.deepEqual(hideAccount({ a: 'xzy' }, 'x.y'), { a: 'xzy' });
});

test('awemeIneligibleReason follows the page\'s rule (module 47489) branch by branch, with the page\'s own words', () => {
    const row = (over = {}) => ({ userId: USER, hasShopPermission: true, productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, authInitialized: true }, allianceInfo: { isAllianceTalent: false }, ...over });
    assert.equal(awemeIneligibleReason(row()), null);
    assert.match(awemeIneligibleReason(null), /暂无可投抖音号/);
    assert.match(awemeIneligibleReason(row({ userId: '' })), /暂无可投抖音号/);
    assert.match(awemeIneligibleReason(row({ hasShopPermission: false })), /暂无商品短视频带货权限，该权限不等同于橱窗带货权限/);
    assert.match(awemeIneligibleReason(row({ productUniPromApplyInfo: { canApply: true, hasApplied: true } })), /暂无该抖音号商品全域投放权限，不可进行/);
    assert.equal(awemeIneligibleReason(row({ productUniPromApplyInfo: { canApply: true, hasApplied: false, applyType: 0 } })), null, 'canApply alone is not a refusal');
    assert.match(awemeIneligibleReason(row({ productUniPromApplyInfo: { applyType: 1 } })), /暂无该抖音号商品全域投放权限，不可进行/);
    assert.match(awemeIneligibleReason(row({ productUniPromApplyInfo: { applyType: 2 } })), /暂无该抖音号商品全域投放权限，不可进行/);
    assert.match(awemeIneligibleReason(row({ productUniPromApplyInfo: { applyType: 1 }, allianceInfo: { isAllianceTalent: true } })), /联盟合作抖音号/);
    assert.match(awemeIneligibleReason(row({ productUniPromApplyInfo: { canControl: true, authInitialized: false } })), /暂不支持进行该官方抖音号/);
    assert.match(awemeIneligibleReason(row({ productUniPromApplyInfo: { canControl: true, authInitialized: true } })), /已授权给其他账户/);
    assert.match(awemeIneligibleReason(row({ productUniPromApplyInfo: { canControl: true } })), /已授权给其他账户/, 'authInitialized absent is not false');
    assert.equal(awemeIneligibleReason(row({ productUniPromApplyInfo: undefined })), null, 'a row without the apply block passes the page\'s rule (BindAndAuth)');
});

test('defaultAigc: true, except a 合作达人 / 单视频合作达人, a 官方 account that is not the create-aweme kind, and an alliance talent that is neither 官方 nor 自运营', () => {
    const d = (over) => defaultAigc({ authTypes: [1], highestAuthType: 5, isAllianceTalent: false, ...over });
    assert.equal(d({}), true);
    assert.equal(d({ authTypes: [2] }), true, '自运营');
    assert.equal(d({ authTypes: [3] }), false);
    assert.equal(d({ authTypes: [4] }), false);
    assert.equal(d({ authTypes: [1, 3] }), false);
    assert.equal(d({ authTypes: [1], highestAuthType: 2 }), false, '官方 without the create-aweme authorisation (政媒号)');
    assert.equal(d({ authTypes: [2], highestAuthType: 2 }), true, 'the highest-auth rule is for 官方 only');
    assert.equal(d({ authTypes: [5], isAllianceTalent: true }), false);
    assert.equal(d({ authTypes: [1], isAllianceTalent: true }), true);
    assert.equal(d({ authTypes: [2], isAllianceTalent: true }), true);
    assert.equal(d({ authTypes: undefined }), true);
    assert.equal(MAX_PRODUCTS, 30);
});
