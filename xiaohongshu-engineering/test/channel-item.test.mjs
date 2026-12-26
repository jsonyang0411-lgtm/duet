// 渠道商品 (src/ark/channel-item.mjs, src/commands/channel-item.mjs) against a simulated platform whose publish_render answers have the shapes read live on 2026-10-16 / 19 and whose
// values are invented. Asserted: the form the builder makes is the page's — written out by hand below, key for key and in the page's key order (the same builder reproduces the
// three real page bodies captured under the network guard; VALIDATION F63) — the tokens of channelItemCustomFields for each adjustable field, the page's own rules for the title, the
// short title and the price (in its words), what the registry's check lets through and refuses, the cases the tool refuses instead of guessing, the task and what it names, the
// read-back (what matched, what did not, what cannot be verified), and that a create is never sent twice, without --execute, or over HTTP.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CHANNEL_WRITES, buildCreateBody, buildEditBody, channelCreateProblem, channelEditProblem, checkChannelItem, checkPrice, checkShortTitle, checkTitle, customTokenProblems, editGates, formDiff, formDigest, formFacts,
    STOCK_TYPE, fieldOffers, itemTaskVerdict, observedItem, pageGates, parsePriceSpecs, parseRender, priceLimits, readItemRender, readItemTask, renderBody, requestedItem, shelfOf, shortTitleRule, taskIdOf, titleRule,
    unsupportedShapes, weightedLength, yuanToFen, fenToYuan, followItemTask,
} from '../src/ark/channel-item.mjs';
import { assertWriteRequest, writeEntry, WRITES } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/channel-item.mjs';
import { shellQuote } from '../src/commands/named.mjs';
import { XhsError } from '../src/errors.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, usage } from './support/http-harness.mjs';
import { MAIN, MAIN2, NEW_ID, PATHS, SELLER, SHORT, SKU1, SKU2, TITLE, id24, mainItem, platform, renderOf } from './support/channel-item-platform.mjs';

const clone = (o) => JSON.parse(JSON.stringify(o));
const NEW_TITLE = '新的商品标题纯棉短袖圆领宽松百搭基础款';          // 19 Chinese characters: 38 weighted
const NEW_SHORT = '新的短标题纯棉宽松百搭';                              // 11 Chinese characters: 22 weighted
const renderOfMain = (cfg = {}, itemId = MAIN) => parseRender(renderOf(platform(cfg).st, itemId));
const stateOf = (cfg = {}) => platform(cfg).st;

// ════════ the page's rules for the three adjustable fields ════════

test('weighted length: every character outside Latin-1 counts 2, the rest 1 (the page\'s pH)', () => {
    assert.equal(weightedLength('abc'), 3);
    assert.equal(weightedLength('中文'), 4);
    assert.equal(weightedLength('café'), 4, 'é is Latin-1');
    assert.equal(weightedLength('a中b'), 4);
    assert.equal(weightedLength(''), 0);
});

test('the title: the render\'s rule (16 to 60 weighted characters) and its pattern, in the page\'s words; line breaks are dropped like the page does', () => {
    const rule = titleRule(renderOfMain());
    assert.deepEqual([rule.min, rule.max], [16, 60]);
    assert.equal(checkTitle(TITLE, rule), TITLE);
    assert.equal(checkTitle(`  ${TITLE}\n`, rule), TITLE);
    assert.throws(() => checkTitle('', rule), (e) => usage(e) && /请输入商品标题，16-60个字符（8-30个字）/.test(e.message));
    assert.throws(() => checkTitle('太短了的标题', rule), (e) => usage(e) && /至少填写8个字或16个字符来描述您的商品.*counts 12/.test(e.message));
    assert.throws(() => checkTitle('长'.repeat(31), rule), (e) => usage(e) && /最多填写30个字或60个字符来描述您的商品.*counts 62/.test(e.message));
    assert.equal(checkTitle('长'.repeat(30), rule).length, 30, '60 weighted is the maximum, not over it');
    assert.throws(() => checkTitle(`${TITLE}<`, rule), (e) => usage(e) && /商品标题不能包含特殊表情/.test(e.message));
    // a render without a rule falls back to the page's own default
    const bare = clone(renderOfMain());
    delete bare.product.productTitle;
    assert.deepEqual([titleRule(bare).min, titleRule(bare).max], [16, 60]);
});

test('the short title: the render\'s limits (12 to 24 here), never empty, the page\'s pattern; a limit the render does not give is not checked', () => {
    const rule = shortTitleRule(renderOfMain());
    assert.deepEqual([rule.min, rule.max], [12, 24]);
    assert.equal(checkShortTitle(SHORT, rule), SHORT);
    assert.throws(() => checkShortTitle('  ', rule), (e) => usage(e) && /needs a text/.test(e.message));
    assert.throws(() => checkShortTitle('短标题啊', rule), (e) => usage(e) && /最少输入6个字（12个字符）.*counts 8/.test(e.message));
    assert.throws(() => checkShortTitle('长'.repeat(13), rule), (e) => usage(e) && /最多输入12个字（24个字符）.*counts 26/.test(e.message));
    assert.throws(() => checkShortTitle(`${SHORT}>`, rule), (e) => usage(e) && /仅支持汉字/.test(e.message));
    const bare = clone(renderOfMain());
    delete bare.product.productTitle.itemShortTitle;
    const none = shortTitleRule(bare);
    assert.deepEqual([none.min, none.max], [null, null]);
    assert.equal(checkShortTitle('短', none), '短');
});

test('the price: 元 with at most two decimals into 分 without floats, within the render\'s limits, in the page\'s words', () => {
    assert.deepEqual(['19.9', '19.90', '0.1', '100', '0.05'].map(yuanToFen), [1990, 1990, 10, 10000, 5]);
    for (const bad of ['', 'abc', '-5', '1e3', '19.999', '1,5', '.5', ' ', '12345678901']) assert.equal(yuanToFen(bad), null, bad);
    assert.equal(fenToYuan(1990), '19.90');
    assert.equal(fenToYuan(5), '0.05');
    assert.equal(fenToYuan(10000000), '100000.00');
    const limits = priceLimits(renderOfMain());
    assert.deepEqual(limits, { min: 10, max: 10000000 });
    assert.equal(checkPrice('0.10', limits), 10, 'the minimum is allowed');
    assert.throws(() => checkPrice('0.09', limits), (e) => usage(e) && /售价不能小于￥0\.1元/.test(e.message), 'the page prints the 元 number as a number');
    assert.throws(() => checkPrice('100000.01', limits), (e) => usage(e) && /售价不能大于￥10万元/.test(e.message), '100000 元 is 10 万元');
    assert.throws(() => checkPrice('1000000.01', priceLimits({})), (e) => usage(e) && /售价不能大于￥100万元/.test(e.message), 'the fallback limit of ¥1,000,000 is 100 万元');
    assert.throws(() => checkPrice('abc', limits), usage);
    assert.deepEqual(priceLimits({}), { min: 100, max: 1e8 }, 'the page\'s fallback when the answer has no limits');
});

test('--sku-price: <main SKU id>:<元>, none twice, ids of 24 characters; without the render\'s limits only the form (and above 0) is held', () => {
    const limits = priceLimits(renderOfMain());
    assert.deepEqual(parsePriceSpecs([`${SKU1}:19.9`, `${SKU2}:25`], limits), [{ skuId: SKU1, fen: 1990 }, { skuId: SKU2, fen: 2500 }]);
    assert.deepEqual(parsePriceSpecs(undefined, limits), []);
    for (const bad of [[`${SKU1}`], [`${SKU1}:1:2`], ['short:19.9'], [`${SKU1}:19.9`, `${SKU1}:20`], [`${SKU1}:abc`], [`${SKU1}:0.05`]]) assert.throws(() => parsePriceSpecs(bad, limits), usage, JSON.stringify(bad));
    assert.deepEqual(parsePriceSpecs([`${SKU1}:0.05`], null), [{ skuId: SKU1, fen: 5 }], 'syntax only: the limits come with the render');
    assert.throws(() => parsePriceSpecs([`${SKU1}:0`], null), usage);
});

// ════════ the form the page builds ════════

const mainPropertyAttributes = () => [
    { attributeId: 'P-material', attributeName: '材质', attributeValueType: 1, attributeValue: '棉', attributeValueId: 'V-cotton' },
    { attributeId: 'P-style', attributeName: '风格', attributeValueType: 2, attributeValueList: [{ attributeValue: '休闲', attributeValueId: 'V-casual' }, { attributeValue: '自定义风格' }] },
];
const expectedSku = (n, o) => ({
    origSkuId: o.skuId, rowNumber: n, ipq: 1,
    price: { price: o.price, includeTax: false, priceInfo: o.edited ? { preTax: o.price } : { preTax: 0, postTax: o.price, taxRate: 0, tax: 0 } },
    erpCode: `ERP-${n}`, barcode: `BC-${n}`, barcodeAutoGenerated: true, scskuCode: id24('c', n), logisticsPlanId: id24('l', 1),
    specImage: { extension: 'jpg', height: 800, link: `https://img.invalid/spec-${n}.jpg`, materialId: `mat-spec-${n}`, path: `path/spec-${n}.jpg`, size: 40, sourceLink: `https://img.invalid/src-spec-${n}.jpg`, width: 800 },
    deliveryTime: { type: 4, time: '48' },
    variants: [
        { attributeId: id24('v', 1), attributeName: '颜色', attributeType: 1, attributeValue: o.color, attributeValueId: o.colorId },
        { attributeId: id24('v', 2), attributeName: '尺码', attributeType: 1, attributeValue: o.size, ...(o.sizeId ? { attributeValueId: o.sizeId } : {}) },
    ],
    available: o.available ?? true, stockChange: 100, stock: 100,
});
const img = (n) => ({ extension: 'jpg', height: 800, link: `https://img.invalid/${n}.jpg`, materialId: `mat-${n}`, path: `path/${n}.jpg`, size: 40, sourceLink: `https://img.invalid/src-${n}.jpg`, width: 800 });
/** The page's body for the simulator's main item, written out by hand (key order is the page's). */
const expectedCreate = ({ name = TITLE, short = SHORT, tokens = [], prices = {}, available = true } = {}) => ({
    itemData: [{
        sourceId: MAIN, isChannel: true, categoryId: id24('c', 2),
        isGeneralSettings: { deliveryTime: true, whcode: true, imageBindSpu: true, imagesDesc: true, imagesDescV2: false, logisticsPlanId: true },
        name, itemShortTitle: short, nutritionFacts: null, attributes: mainPropertyAttributes(), articleNo: 'ART-001', shippingTemplateId: id24('t', 1), logisticsPlanId: id24('l', 1),
        stockType: 1, qualifications: [], usePlayback: 0, deliveryMode: 0, freeReturn: 1, sizeTableType: 1, recommendSizeTableType: 1, modelTryOnSizeTableType: 1,
        variantIds: [id24('v', 1), id24('v', 2)], mainSpecEnable: 2,
        skuData: [
            expectedSku(1, { skuId: SKU1, price: prices[SKU1] ?? 2990, edited: SKU1 in prices, color: '红', colorId: 'SV-red', size: 'M', sizeId: 'SV-m', available }),
            expectedSku(2, { skuId: SKU2, price: prices[SKU2] ?? 3990, edited: SKU2 in prices, color: '蓝', colorId: 'SV-blue', size: 'L', available }),
        ],
        source: 2, enableMultiWarehouse: false, channelItemCustomFields: tokens, images: [img('i1'), img('i2'), img('i3')], imageDescriptions: [img('d1'), img('d2')],
    }],
    options: { asyncExec: true, withChild: true, retrieveResult: true }, publishMode: 1,
});

test('buildCreateBody: an unchanged form is the page\'s body, key for key and in the page\'s key order, with no customised field', () => {
    const { body, customFields, changes } = buildCreateBody(renderOfMain(), MAIN, {});
    assert.equal(JSON.stringify(body), JSON.stringify(expectedCreate()));
    assert.deepEqual([customFields, changes], [[], {}]);
});

test('buildCreateBody: each adjustment adds the tokens of its field, and only a value that differs from the main item\'s counts as a change', () => {
    const render = renderOfMain();
    const only = (adjust) => buildCreateBody(render, MAIN, adjust);
    assert.deepEqual(only({ title: NEW_TITLE }).customFields, ['TITLE']);
    assert.deepEqual(only({ shortTitle: NEW_SHORT }).customFields, ['SHORT_TITLE']);
    assert.deepEqual(only({ prices: [{ skuId: SKU1, fen: 1990 }] }).customFields, ['PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']);
    assert.deepEqual(only({ title: NEW_TITLE, shortTitle: NEW_SHORT, prices: [{ skuId: SKU2, fen: 100 }] }).customFields, ['TITLE', 'SHORT_TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']);
    // the same value as the main item's is no change: no token, the field keeps following the main item
    const same = only({ title: TITLE, shortTitle: SHORT, prices: [{ skuId: SKU1, fen: 2990 }] });
    assert.deepEqual([same.customFields, same.changes], [[], {}]);
    assert.equal(JSON.stringify(same.body), JSON.stringify(expectedCreate()));
    // the body of all three, by hand
    const all = only({ title: NEW_TITLE, shortTitle: NEW_SHORT, prices: [{ skuId: SKU1, fen: 1990 }] });
    assert.equal(JSON.stringify(all.body), JSON.stringify(expectedCreate({ name: NEW_TITLE, short: NEW_SHORT, tokens: ['TITLE', 'SHORT_TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX'], prices: { [SKU1]: 1990 } })));
    assert.deepEqual(all.changes, { title: NEW_TITLE, shortTitle: NEW_SHORT, prices: { [SKU1]: { from: 2990, to: 1990 } } });
});

test('buildCreateBody: an edited price is the page\'s domestic branch {preTax: price}; the others keep what the platform gave; the shelf choice is every SKU\'s available', () => {
    const a = buildCreateBody(renderOfMain(), MAIN, { prices: [{ skuId: SKU2, fen: 4500 }] }).body.itemData[0].skuData;
    assert.deepEqual(a.map((s) => s.price), [{ price: 2990, includeTax: false, priceInfo: { preTax: 0, postTax: 2990, taxRate: 0, tax: 0 } }, { price: 4500, includeTax: false, priceInfo: { preTax: 4500 } }]);
    const off = buildCreateBody(renderOfMain(), MAIN, { shelf: 'off' });
    assert.deepEqual([off.available, off.body.itemData[0].skuData.map((s) => s.available)], [false, [false, false]]);
    assert.equal(JSON.stringify(off.body), JSON.stringify(expectedCreate({ available: false })));
    const on = buildCreateBody(renderOfMain({ mains: [mainItem({ available: false })] }), MAIN, { shelf: 'on' });
    assert.equal(on.available, true);
    // the default is what the main item's SKUs have — when they agree; when they do not, the operator says which way (--shelf)
    const allOff = clone(renderOfMain());
    for (const s of allOff.product.productDetail.skuList) s.available = false;
    assert.equal(buildCreateBody(allOff, MAIN, {}).available, false);
    const mixed = clone(renderOfMain());
    mixed.product.productDetail.skuList[0].available = false;
    assert.throws(() => buildCreateBody(mixed, MAIN, {}), (e) => usage(e) && /not all on shelf \(1 of 2\).*--shelf on.*--shelf off/.test(e.message));
    assert.equal(buildCreateBody(mixed, MAIN, { shelf: 'on' }).available, true, 'said, so built');
    assert.throws(() => buildCreateBody(renderOfMain(), MAIN, { shelf: 'maybe' }), usage);
    assert.throws(() => buildCreateBody(renderOfMain(), MAIN, { prices: [{ skuId: id24('x', 1), fen: 100 }] }), (e) => usage(e) && /which is not a SKU of the main item/.test(e.message));
});

test('property attributes: a value id is sent only when the category\'s dictionary has it for that property; a custom value goes without one; an input type nobody has seen is refused', () => {
    const body = buildCreateBody(renderOfMain(), MAIN, {}).body.itemData[0];
    assert.deepEqual(clone(body.attributes), mainPropertyAttributes());   // as the platform receives it: an undefined value is not sent
    const odd = clone(renderOfMain());
    odd.product.productDetail.item.properties[0].inputType = 5;
    assert.throws(() => buildCreateBody(odd, MAIN, {}), (e) => usage(e) && /input type 5/.test(e.message));
    const dict = clone(renderOfMain());
    dict.category.categoryPropertyInfo.descProperties = [];
    const attrs = clone(buildCreateBody(dict, MAIN, {}).body.itemData[0].attributes);
    assert.equal('attributeValueId' in attrs[0], false, 'a value the dictionary does not carry goes without an id');
});

test('the edit form: the channel item\'s own render re-sent whole, each SKU its own (itemId, skuId, origSkuId), stockChange 0, the tokens it already has kept and the changed field\'s added', () => {
    const channel = [{ itemId: id24('n', 1), origItemId: MAIN, name: TITLE, shortTitle: SHORT, customFields: ['SHORT_TITLE'], checkStatus: 1, deleted: false, skus: [{ skuId: id24('k', 1), origSkuId: SKU1, price: 2990 }, { skuId: id24('k', 2), origSkuId: SKU2, price: 3990 }] }];
    const render = renderOfMain({ channels: channel }, id24('n', 1));
    const itemId = id24('n', 1);
    const unchanged = buildEditBody(render, itemId, {});
    assert.deepEqual([unchanged.customFields, unchanged.changes], [['SHORT_TITLE'], {}]);
    const d = unchanged.body.itemData[0];
    assert.deepEqual(unchanged.body.itemOptions, { asyncExec: true, withChild: true, retrieveResult: true });
    assert.deepEqual([d.itemId, d.sourceId, d.isChannel, d.name, d.itemShortTitle], [itemId, MAIN, true, TITLE, SHORT]);
    assert.deepEqual(d.skuData.map((s) => [s.skuId, s.origSkuId, s.itemId, s.stockChange, s.stock]), [[id24('k', 1), SKU1, itemId, 0, 100], [id24('k', 2), SKU2, itemId, 0, 100]]);
    assert.equal(d.recommendBrandId, '-1');
    const titled = buildEditBody(render, itemId, { title: NEW_TITLE });
    assert.deepEqual([titled.customFields, titled.changes], [['SHORT_TITLE', 'TITLE'], { title: NEW_TITLE }]);
    const priced = buildEditBody(render, itemId, { prices: [{ skuId: id24('k', 2), fen: 1000 }] });
    assert.deepEqual(priced.changes, { prices: { [id24('k', 2)]: { from: 3990, to: 1000 } } });
    assert.deepEqual(priced.body.itemData[0].skuData.map((s) => s.price.price), [2990, 1000]);
    assert.deepEqual(priced.body.itemData[0].skuData[1].price.priceInfo, { preTax: 1000 });
    assert.deepEqual(priced.customFields, ['SHORT_TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']);
    assert.deepEqual(buildEditBody(render, itemId, { title: TITLE, shortTitle: SHORT }).changes, {}, 'the value it already has is no change');
    assert.throws(() => buildEditBody(render, itemId, { prices: [{ skuId: SKU1, fen: 100 }] }), (e) => usage(e) && /not a SKU of this channel item/.test(e.message));
});

// ════════ the page's gates and the cases that are refused instead of guessed ════════

test('pageGates: the page\'s refusals, in its words', () => {
    const gates = (patch = {}, itemPatch = {}) => {
        const r = clone(renderOfMain());
        Object.assign(r.seller, patch.seller ?? {});
        Object.assign(r.seller.gray, patch.gray ?? {});
        Object.assign(r.fulfillmentInfo, patch.fulfillmentInfo ?? {});
        Object.assign(r.product.productDetail.item, itemPatch);
        return pageGates(r, MAIN);
    };
    assert.deepEqual(gates(), []);
    assert.match(gates({ seller: { sellerFreeze: true } })[0], /您的店铺被冻结/);
    assert.match(gates({ seller: { forbidPublish: true } })[0], /因存在店铺违规/);
    assert.match(gates({ seller: { enterProcessStatus: 200 } })[0], /店铺入驻状态 200/);
    assert.match(gates({ seller: { sellerStatus: 300 } })[0], /关店流程/);
    assert.match(gates({ seller: { reachTotalCreateCountLimit: true } })[0], /商品总量已达上限/);
    assert.match(gates({ seller: { reachDailyCreateCountLimit: true } })[0], /单日创建商品数量已达上限/);
    assert.match(gates({ gray: { enableChannelItemSync: false } })[0], /渠道商品2\.0灰度/);
    assert.match(gates({ fulfillmentInfo: { logisticsPlanStatus: 0 } })[0], /无物流模板/);
    assert.match(gates({ fulfillmentInfo: { shippingTemplateStatus: 0 } })[0], /无运费模板/);
    assert.match(gates({}, { itemFreeze: true })[0], /商品被禁售/);
    assert.match(gates({}, { unionType: 1 })[0], /组合品不支持创建渠道商品/);
    assert.match(gates({}, { isChannel: true })[0], /主商品为渠道商品/);
    assert.match(gates({}, { reachChannelItemCountLimit: true })[0], /主商品的渠道商品数量已达上限/);
    assert.match(gates({}, { auditStatusList: [1] })[0], /主商品审核中无法创建渠道商品/);
    assert.match(gates({}, { auditStatusList: [2] })[0], /主商品信息需优化/);
    assert.match(gates({}, { itemId: MAIN2 })[0], /another item than the one asked for/);
});

test('unsupportedShapes: nothing is guessed — a shape no real page body covers (and any field the checked renders never carried) is refused with the reason', () => {
    const shapes = (patch = (r) => r) => {
        const r = clone(renderOfMain());
        patch(r);
        return unsupportedShapes(r);
    };
    const item = (extra) => (r) => Object.assign(r.product.productDetail.item, extra);
    const sku = (extra) => (r) => Object.assign(r.product.productDetail.skuList[0], extra);
    assert.deepEqual(shapes(), [], 'the shape the three real bodies cover');
    for (const [name, patch, re] of [
        ['a brand id', item({ brandId: 12345 }), /has a brand .*would lose it/],
        ['a category that needs a brand', (r) => { r.brand.needBrand = true; }, /category needs a brand/],
        ['a video', item({ videos: [{ link: 'x' }] }), /carries videos/],
        ['a field never seen', item({ somethingNew: 'x' }), /carries somethingNew/],
        ['a SKU field never seen', sku({ membershipTag: 'x' }), /SKU carries membershipTag/],
        ['a member price', (r) => { r.product.productDetail.skuList[0].basePriceInfo.membershipPrice = 500; }, /price carries membershipPrice/],
        ['a market price', (r) => { r.product.productDetail.skuList[0].basePriceInfo.originalPrice = 5000; }, /market price/],
        ['a cross-border tax type', (r) => { r.product.productDetail.skuList[0].basePriceInfo.taxType = 1; }, /not priced domestically/],
        ['a price info field never seen', (r) => { r.product.productDetail.skuList[0].basePriceInfo.priceInfo.vat = 3; }, /price info carries vat/],
        ['a stock field never seen', (r) => { r.product.productDetail.skuList[0].baseStockInfos[0].zone = 'x'; }, /stock carries zone/],
        ['a variant field never seen', (r) => { r.product.productDetail.skuList[0].skuVariantInfos[0].unit = 'cm'; }, /variant carries unit/],
        ['a property unit', (r) => { r.product.productDetail.item.properties[0].unit = { unitName: 'g' }; }, /property carries unit/],
        ['AI image optimisation', item({ enableAIOptimizeImage: true }), /AI image optimisation/],
        ['a coupon expiry', sku({ couponExpireTime: 1790000000 }), /coupon expiry/],
        ['several warehouses', item({ enableMultiWarehouse: true }), /several warehouses/],
        ['independent stock', item({ stockType: 3 }), /not on 共享库存/],
        ['a presale step', item({ stepPresaleDeliveryMode: true }), /step-presale/],
        ['a scheduled sale', item({ expectedPurchaseTime: 1790000000 }), /scheduled sale/],
        ['a multi-pack SKU', sku({ ipq: 3 }), /multi-pack/],
        ['a lock', item({ lockInfoList: [{ lockField: 'PRICE' }] }), /has locks/],
        ['a description text', item({ description: '文字' }), /description text/],
        ['a size table in the category', (r) => { r.sizeTable.enableStandardSizeTable = true; }, /standard size table/],
        ['a shop that is not an individual seller', (r) => { r.seller.individual = false; }, /not an individual seller/],
        ['conditional property rules', (r) => { r.category.categoryPropertyInfo.conditionalRequiredRules = [{ x: 1 }]; }, /conditional property rules/],
        ['a SKU with stock in two warehouses', (r) => { r.product.productDetail.skuList[0].baseStockInfos.push({ stock: 1 }); }, /several warehouses \(or none\)/],
    ]) {
        const out = shapes(patch);
        assert.ok(out.some((m) => re.test(m)), `${name}: ${JSON.stringify(out)}`);
    }
    assert.deepEqual(shapes(item({ brandId: 0, description: '', videos: [], qualifications: null })), [], 'empty values are the platform\'s way of writing nothing');
});

// ════════ the registry's check of the bodies ════════

const send = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });
const goodCreate = () => clone(buildCreateBody(renderOfMain(), MAIN, { title: NEW_TITLE, prices: [{ skuId: SKU1, fen: 1990 }] }).body);
const channelState = () => [{ itemId: id24('n', 1), origItemId: MAIN, name: TITLE, shortTitle: SHORT, customFields: [], checkStatus: 1, deleted: false, skus: [{ skuId: id24('k', 1), origSkuId: SKU1, price: 2990, color: '红', size: 'M' }, { skuId: id24('k', 2), origSkuId: SKU2, price: 3990, color: '蓝', size: 'L' }] }];
const goodEdit = () => clone(buildEditBody(renderOfMain({ channels: channelState() }, id24('n', 1)), id24('n', 1), { title: NEW_TITLE }).body);

test('the registry lets the built bodies through and holds both writes to the page\'s form: one item, the keys the page sends, the asynchronous options, the tokens of the three fields', () => {
    assert.equal(channelCreateProblem(goodCreate()), null);
    assert.equal(channelEditProblem(goodEdit()), null);
    assert.equal(assertWriteRequest(send('/api/edith/product/batch_create_item', goodCreate()), CHANNEL_WRITES.create).id, 'item.channel.create');
    assert.equal(assertWriteRequest(send('/api/edith/product/batch_update_item', goodEdit()), CHANNEL_WRITES.update).id, 'item.channel.edit');
    const refusedCreate = (mutate, re, label) => {
        const b = goodCreate();
        mutate(b);
        assert.match(channelCreateProblem(b) ?? '', re, label);
        assert.throws(() => assertWriteRequest(send('/api/edith/product/batch_create_item', b), CHANNEL_WRITES.create), (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true, label);
    };
    const d = (b) => b.itemData[0];
    refusedCreate((b) => { b.extra = 1; }, /carries extra/, 'an extra top key');
    refusedCreate((b) => { delete b.publishMode; }, /lacks publishMode/, 'no publishMode');
    refusedCreate((b) => { b.publishMode = 2; }, /publishMode must be 1/, 'another publishMode');
    refusedCreate((b) => { b.options.asyncExec = false; }, /asynchronous form/, 'the synchronous form');
    refusedCreate((b) => { b.options.force = true; }, /carries force/, 'an extra option');
    refusedCreate((b) => { b.itemData.push(clone(b.itemData[0])); }, /exactly one item/, 'two items');
    refusedCreate((b) => { b.itemData = []; }, /exactly one item/, 'no item');
    refusedCreate((b) => { d(b).brandId = 7; }, /carries brandId/, 'a key the form for this case does not have');
    refusedCreate((b) => { delete d(b).sourceId; }, /lacks sourceId/, 'no source item');
    refusedCreate((b) => { d(b).sourceId = 'short'; }, /sourceId must be the main item/, 'a bad source id');
    refusedCreate((b) => { d(b).isChannel = false; }, /isChannel must be true/, 'not a channel item');
    refusedCreate((b) => { d(b).stockType = 3; }, /stockType must be 1/, 'independent stock');
    refusedCreate((b) => { d(b).source = 1; }, /source must be 2/, 'another source');
    refusedCreate((b) => { d(b).qualifications = [{ a: 1 }]; }, /qualifications must be \[\]/, 'a qualification');
    refusedCreate((b) => { d(b).nutritionFacts = {}; }, /nutritionFacts must be null/, 'nutrition facts');
    refusedCreate((b) => { d(b).name = '  '; }, /name must be a text/, 'an empty name');
    refusedCreate((b) => { d(b).name = '换\n行'; }, /name must not contain a line break/, 'a line break in the name');
    refusedCreate((b) => { d(b).itemShortTitle = 5; }, /itemShortTitle must be a text/, 'a numeric short title');
    refusedCreate((b) => { d(b).channelItemCustomFields = ['TITLE', 'TITLE']; }, /lists a token twice/, 'a token twice');
    refusedCreate((b) => { d(b).channelItemCustomFields = ['BRAND']; }, /carries BRAND/, 'a token the tool does not set');
    refusedCreate((b) => { d(b).channelItemCustomFields = ['PRICE']; }, /price tokens go together/, 'a lone price token');
    refusedCreate((b) => { d(b).channelItemCustomFields = 'TITLE'; }, /must be a list/, 'tokens not a list');
    refusedCreate((b) => { d(b).skuData = []; }, /must list the SKUs/, 'no SKUs');
    refusedCreate((b) => { d(b).skuData[0].skuId = id24('k', 1); }, /carries skuId/, 'a SKU id of its own');
    refusedCreate((b) => { d(b).skuData[0].itemId = MAIN; }, /carries itemId/, 'an item id on a SKU');
    refusedCreate((b) => { d(b).skuData[0].origSkuId = 'short'; }, /origSkuId must be the main SKU/, 'a bad main SKU id');
    refusedCreate((b) => { d(b).skuData[1].origSkuId = d(b).skuData[0].origSkuId; }, /listed twice/, 'a main SKU twice');
    refusedCreate((b) => { d(b).skuData[0].price.price = 0; }, /whole number of 分 above 0/, 'a zero price');
    refusedCreate((b) => { d(b).skuData[0].price.price = 19.9; }, /whole number of 分/, 'a price with a fraction');
    refusedCreate((b) => { d(b).skuData[0].price.price = '1990'; }, /whole number of 分/, 'a text price');
    refusedCreate((b) => { d(b).skuData[0].price.includeTax = true; }, /includeTax must be false/, 'a tax-included price');
    refusedCreate((b) => { d(b).skuData[0].available = 'yes'; }, /available must be true or false/, 'a text flag');
    refusedCreate((b) => { d(b).skuData[0].stockChange = 5; }, /stock and stockChange must be the same/, 'a stock change');
    refusedCreate((b) => { d(b).skuData[0].price = 1990; }, /price must be an object/, 'a price that is no object');
    const refusedEdit = (mutate, re, label) => {
        const b = goodEdit();
        mutate(b);
        assert.match(channelEditProblem(b) ?? '', re, label);
        assert.throws(() => assertWriteRequest(send('/api/edith/product/batch_update_item', b), CHANNEL_WRITES.update), (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true, label);
    };
    refusedEdit((b) => { b.options = b.itemOptions; delete b.itemOptions; }, /carries options|lacks itemOptions/, 'the create\'s key');
    refusedEdit((b) => { b.itemOptions.asyncExec = false; }, /asynchronous form/, 'the synchronous form');
    refusedEdit((b) => { b.itemData.push(clone(b.itemData[0])); }, /exactly one item/, 'two items');
    refusedEdit((b) => { delete d(b).itemId; }, /lacks itemId/, 'no item id');
    refusedEdit((b) => { d(b).itemId = 'short'; }, /itemId must be the channel item/, 'a bad item id');
    refusedEdit((b) => { d(b).skuData[0].itemId = MAIN; }, /itemId must be the item's own id/, 'another item\'s SKU');
    refusedEdit((b) => { delete d(b).skuData[0].skuId; }, /skuId must be the channel SKU/, 'no SKU id');
    refusedEdit((b) => { d(b).skuData[0].deleted = true; }, /says deleted/, 'a deleted SKU');
    refusedEdit((b) => { d(b).skuData[0].stockChange = 3; }, /stockChange must be 0/, 'a stock change');
    refusedEdit((b) => { d(b).skuData[0].price.price = -1; }, /whole number of 分 above 0/, 'a negative price');
    refusedEdit((b) => { d(b).skuData[1].skuId = d(b).skuData[0].skuId; }, /listed twice/, 'a SKU twice');
    refusedEdit((b) => { d(b).stockType = 3; }, /stockType must be 1/, 'independent stock');
    refusedEdit((b) => { d(b).channelItemCustomFields = ['PRICE', 'ORIGIN_PRICE']; }, /price tokens go together/, 'a partial price group');
    // the entries themselves
    for (const id of ['item.channel.create', 'item.channel.edit']) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.read, e.live, e.http], ['buyer-visible', 'channel-items', { date: '2026-10-19', section: '三十五' }, undefined], `${id}: one real run each on 2026-10-19 (W42, VALIDATION F64); no HTTP record (an XYS app)`);
        assert.equal(isReadRequest('POST', e.path), false, `${id} is not a read`);
        assert.ok(e.note.length > 200 && e.evidence.length > 200);
    }
    assert.equal(writeEntry('item.channel.create').undo, 'item.sku.delete');
    assert.equal(writeEntry('item.channel.edit').undo, 'self');
    assert.ok(WRITES.some((w) => w.id === 'item.sku.delete'), 'the delete is the existing registered write');
});

// ════════ the render and the task ════════

test('parseRender: data is a JSON text; an empty productDetail is the page\'s uninitialised form and is refused; a SKU list is required', () => {
    const r = renderOf(stateOf(), MAIN);
    assert.equal(parseRender(JSON.stringify(r)).product.productDetail.item.itemId, MAIN);
    assert.equal(parseRender(r).product.productDetail.item.itemId, MAIN);
    for (const [data, re] of [['not json', /not JSON text/], [JSON.stringify([]), /not an object/], [JSON.stringify({ product: { productDetail: {} } }), /productDetail is empty/],
        [JSON.stringify({ product: { productDetail: { item: {} } } }), /skuList is missing or empty/], [JSON.stringify({ product: { productDetail: { skuList: [{}] } } }), /item is missing/]]) {
        assert.throws(() => parseRender(data), (e) => mismatch(e) && re.test(e.message), String(data).slice(0, 30));
    }
    assert.deepEqual(JSON.parse(renderBody({ itemId: MAIN, create: true }).data), { publishType: 2, sourceType: 1, isChannelCreate: true, itemId: MAIN });
    assert.deepEqual(JSON.parse(renderBody({ itemId: MAIN }).data), { publishType: 2, sourceType: 1, itemId: MAIN });
    assert.equal(Object.keys(renderBody({ itemId: MAIN, create: true }).data ? JSON.parse(renderBody({ itemId: MAIN, create: true }).data) : {}).join(), 'publishType,sourceType,isChannelCreate,itemId', 'the page\'s key order');
    assert.throws(() => renderBody({ itemId: 'short' }), usage);
});

test('readItemRender: the item facts a command shows — prices in 分, the origin item, the tokens (sorted), the shelf flags; a changed answer is refused', () => {
    const channel = renderOfMain({ channels: channelState().map((c) => ({ ...c, customFields: ['SHORT_TITLE', 'TITLE'] })) }, id24('n', 1));
    const read = readItemRender(channel);
    assert.deepEqual([read.itemId, read.origItemId, read.isChannel, read.title, read.shortTitle, read.customFields], [id24('n', 1), MAIN, true, TITLE, SHORT, ['SHORT_TITLE', 'TITLE']]);
    assert.deepEqual(read.skus.map((s) => [s.skuId, s.origSkuId, s.price, s.available, s.stock]), [[id24('k', 1), SKU1, 2990, true, 100], [id24('k', 2), SKU2, 3990, true, 100]]);
    const main = readItemRender(renderOfMain());
    assert.deepEqual([main.origItemId, main.isChannel, main.customFields], [null, false, null]);
    const broken = (patch) => { const r = clone(renderOfMain()); patch(r); return r; };
    assert.throws(() => readItemRender(broken((r) => { r.product.productDetail.item.itemId = 'x'; })), mismatch);
    assert.throws(() => readItemRender(broken((r) => { delete r.product.productDetail.item.itemName; })), mismatch);
    assert.throws(() => readItemRender(broken((r) => { r.product.productDetail.skuList[0].basePriceInfo.price = 19.9; })), (e) => mismatch(e) && /whole-number price in 分/.test(e.message));
    assert.throws(() => readItemRender(broken((r) => { r.product.productDetail.skuList[0].origSkuId = 'x'; })), mismatch);
});

test('checkChannelItem: an existing item must be a 2.0 channel item the page lets be edited; locks, other stock modes and audit records are not built', () => {
    const read = (patch) => {
        const r = clone(renderOfMain({ channels: channelState() }, id24('n', 1)));
        patch(r);
        return checkChannelItem(readItemRender(r), id24('n', 1));
    };
    assert.deepEqual(read(() => {}), { blocked: [], unsupported: [] });
    assert.match(read((r) => { r.product.productDetail.item.isChannel = false; }).blocked[0], /not a channel item/);
    assert.match(read((r) => { delete r.product.productDetail.item.channelItemCustomFields; }).blocked[0], /GoodEdit/);
    assert.match(read((r) => { r.product.productDetail.item.groupChatChannelItem = true; }).blocked[0], /群聊渠道商品/);
    assert.match(read((r) => { r.product.productDetail.item.needSyncCategory = true; }).blocked[0], /主商品类目已变更/);
    assert.match(read((r) => { r.product.productDetail.item.lockInfoList = [{ lockField: 'PRICE' }]; }).unsupported[0], /locks/);
    assert.match(read((r) => { r.product.productDetail.item.stockType = 3; }).unsupported[0], /not on 共享库存/);
    assert.match(read((r) => { r.product.productDetail.item.auditStatusList = [2]; }).unsupported[0], /audit \/ punishment/);
    assert.match(checkChannelItem(readItemRender(renderOfMain({ channels: channelState() }, id24('n', 1))), MAIN2).blocked[0], /another item than the one asked for/);
});

const taskData = (task, response) => ({ ...(response ? { response } : {}), task });
test('readItemTask: the page\'s statuses, the ids and the failures inside extraJson (a JSON text), a task that is not the one asked for, and an answer whose inner verdict says no', () => {
    const t = (task, opts) => readItemTask(taskData(task), opts);
    assert.deepEqual([t({ id: 'T1', status: 2 }).statusName, t({ id: 'T1', status: 2 }).final], ['RUNNING', false]);
    const done = t({ id: 'T1', status: 3, result: { extraJson: JSON.stringify({ itemIds: [id24('n', 1), 'bad id'], failData: [] }) } });
    assert.deepEqual([done.final, done.exception, done.itemIds, done.failData], [true, false, [id24('n', 1)], []]);
    const failed = t({ id: 'T1', status: 3, result: { code: 301, msg: '商品标题重复', extraJson: JSON.stringify({ failData: [{ name: 'other', message: '类目不合规', secret: 'x' }] }) } });
    assert.deepEqual([failed.code, failed.message, failed.failData], [301, '商品标题重复', [{ name: 'other', message: '类目不合规' }]]);
    assert.deepEqual([t({ status: 4 }).exception, t({ status: 5 }).exception], [true, true]);
    assert.deepEqual(t({ id: 'T1', status: 3, result: { extraJson: 'not json' } }).problems, ['result.extraJson is not JSON (the page swallows that and calls the task a success)']);
    assert.deepEqual(t({ id: 'T1', status: 3, result: { extraJson: '[]' } }).problems, ['result.extraJson is not an object']);
    assert.throws(() => t({ id: 'T2', status: 3 }, { taskId: 'T1' }), (e) => mismatch(e) && /about task T2/.test(e.message));
    assert.equal(t({ id: 't1', status: 3 }, { taskId: 'T1' }).final, true, 'the id is compared without case');
    assert.throws(() => t({ id: 'T1', status: '3' }), mismatch);
    assert.throws(() => readItemTask({}), mismatch);
    assert.throws(() => readItemTask(null), mismatch);
    assert.throws(() => readItemTask(taskData({ id: 'T1', status: 3 }, { success: false, code: 500, msg: '任务不存在' })), (e) => e.code === 'PLATFORM_ERROR' && /任务不存在/.test(e.message));
    assert.deepEqual([taskIdOf({ taskId: 'T-1_a' }), taskIdOf({ taskId: 77 }), taskIdOf({ taskId: '' }), taskIdOf({}), taskIdOf(null), taskIdOf({ taskId: 'a b' })], ['T-1_a', '77', null, null, null, null]);
});

test('followItemTask / itemTaskVerdict: wait one interval before each read, stop at a final status; the verdict names a refusal, a note, or the new id', async () => {
    const answers = [taskData({ id: 'T1', status: 2 }), taskData({ id: 'T1', status: 2 }), taskData({ id: 'T1', status: 3, result: { extraJson: JSON.stringify({ itemIds: [id24('n', 1)] }) } })];
    const sleeps = [];
    const f = await followItemTask({ readStatus: async () => answers.shift(), taskId: 'T1', sleep: async (ms) => { sleeps.push(ms); } });
    assert.deepEqual([f.settled, f.polls, sleeps], [true, 3, [800, 800, 800]]);
    assert.deepEqual(itemTaskVerdict(f), { refused: null, notes: [], itemId: id24('n', 1), itemIds: [id24('n', 1)] });
    const never = await followItemTask({ readStatus: async () => taskData({ id: 'T1', status: 2 }), taskId: 'T1', sleep: async () => {}, maxPolls: 4 });
    assert.deepEqual([never.settled, never.polls], [false, 4]);
    assert.match(itemTaskVerdict(never).notes[0], /still RUNNING after 4 reads: it is not sent again/);
    const verdict = (task, create = true) => itemTaskVerdict({ task: readItemTask(taskData({ id: 'T1', ...task })), settled: true, polls: 1 }, { create });
    const exception = verdict({ status: 5, result: { msg: '内部错误\n请重试' } });
    assert.equal(exception.refused, null, 'an exception is not the platform\'s no: nothing is known about what was made');
    assert.match(exception.notes[0], /finished EXCEPTION: 内部错误; 请重试 — whether the item was made is not known; it is not sent again/);
    const timeout = verdict({ status: 4 });
    assert.deepEqual([timeout.refused, /finished TIMEOUT/.test(timeout.notes[0])], [null, true]);
    assert.match(itemTaskVerdict({ task: readItemTask(taskData({ id: 'T1', status: 4 })), settled: true, polls: 1 }, { create: false }).notes[0], /whether the item was changed is not known/);
    assert.equal(verdict({ status: 5, result: { extraJson: JSON.stringify({ itemIds: [id24('n', 1)] }) } }).itemId, id24('n', 1), 'an id the task names is kept');
    assert.match(verdict({ status: 3, result: { code: 7, msg: '提示' } }).notes[0], /result carries code 7 \(提示\), a code this tool has not seen/);
    assert.deepEqual(verdict({ status: 3, result: { code: 0 } }, false).notes, []);
    assert.deepEqual(verdict({ status: 3, result: { code: 200 } }, false).notes, []);
    assert.match(verdict({ status: 3, result: { code: 301, msg: '标题重复' } }).refused, /the platform refused: 标题重复/);
    assert.match(verdict({ status: 3, result: { extraJson: JSON.stringify({ failData: [{ name: 'other', message: '类目不合规' }] }) } }).refused, /类目不合规/);
    assert.match(verdict({ status: 3, result: { extraJson: JSON.stringify({ failData: [{ name: 'title', message: '太短' }] }) } }).refused, /title: 太短/);
    assert.match(verdict({ status: 3, result: { code: 302 } }).notes[0], /未备案/);
    assert.match(verdict({ status: 3, result: { extraJson: JSON.stringify({}) } }).notes[0], /names no item id/);
    const two = verdict({ status: 3, result: { extraJson: JSON.stringify({ itemIds: [id24('n', 1), id24('n', 2)] }) } });
    assert.match(two.notes[0], new RegExp(`names 2 item ids \\(${id24('n', 1)}, ${id24('n', 2)}\\): the first is read back, as the page does — the others are not looked at, and each is a channel item that was made`));
    assert.deepEqual([two.itemId, two.itemIds], [id24('n', 1), [id24('n', 1), id24('n', 2)]], 'every id the task named is kept');
    // a refusal does not say the item was not made: the id the task itself named is kept in every branch, and the read-back decides
    const named = { extraJson: JSON.stringify({ itemIds: [id24('n', 1)], failData: [{ name: 'other', message: '类目不合规' }] }) };
    assert.deepEqual([verdict({ status: 3, result: { code: 301, msg: '标题重复', extraJson: JSON.stringify({ itemIds: [id24('n', 1)] }) } }).itemId, verdict({ status: 3, result: named }).itemId], [id24('n', 1), id24('n', 1)]);
    assert.match(verdict({ status: 3, result: named }).refused, /类目不合规/);
    assert.deepEqual(verdict({ status: 3, result: { code: 301, msg: '标题重复' } }).itemIds, [], 'no id named, none kept');
    assert.match(verdict({ status: 3, result: { code: 301, msg: 'x', extraJson: JSON.stringify({ itemIds: [id24('n', 1), id24('n', 2)] }) } }).notes.join(' '), /names 2 item ids/, 'the several ids are told in a refusal too');
    assert.deepEqual(verdict({ status: 3 }, false).notes, [], 'an edit names no id and needs none');
    assert.match(itemTaskVerdict(null).notes[0], /not followed/);
});

// ════════ requested and observed, the form facts ════════

test('requestedItem / observedItem speak the same terms: SKUs by the main SKU\'s id, prices in 分, tokens sorted, one shelf value; the form is a digest', () => {
    const state = stateOf({ channels: channelState().map((c) => ({ ...c, customFields: ['TITLE', 'SHORT_TITLE'] })) });
    const read = readItemRender(parseRender(renderOf(state, id24('n', 1))));
    const seen = observedItem(read);
    assert.deepEqual([seen.origItemId, seen.isChannel, seen.title, seen.shortTitle, seen.customFields, seen.skuKeys, seen[`price:${SKU1}`], seen.available, seen.imageCount, seen.stockType],
        [MAIN, true, TITLE, SHORT, ['SHORT_TITLE', 'TITLE'], [SKU1, SKU2], 2990, true, 3, 1]);
    assert.match(seen.form, /^[0-9a-f]{40}$/);
    const asked = requestedItem({ origItemId: MAIN, title: TITLE, shortTitle: null, customFields: ['TITLE', 'SHORT_TITLE'], prices: { [SKU1]: 2990 }, skuKeys: [SKU2, SKU1], available: true, imageCount: 3, form: seen.form });
    assert.deepEqual(Object.keys(asked), ['origItemId', 'isChannel', 'title', 'shortTitle', 'customFields', 'skuKeys', `price:${SKU1}`, 'available', 'imageCount', 'form']);
    assert.deepEqual(asked.customFields, ['SHORT_TITLE', 'TITLE']);
    assert.deepEqual(asked.skuKeys, [SKU1, SKU2]);
    assert.deepEqual([shelfOf([true, true]), shelfOf([false, false]), shelfOf([true, false]), shelfOf([true, null])], [true, false, 'mixed', undefined]);
    const noShelf = clone(read);
    noShelf.skus[0].available = null;
    assert.equal('available' in observedItem(noShelf), false, 'a flag the render does not carry is not read back');
});

test('formFacts / formDiff: the copied parts of a form, by name — a changed image, property, variant, SKU code or delivery time is told, the same form is the same digest', () => {
    const base = formFacts(renderOfMain());
    assert.deepEqual(Object.keys(base), ['category', 'fulfilment', 'images', 'descriptions', 'properties', 'variants', 'skus']);
    assert.deepEqual(formDiff(base, formFacts(renderOfMain())), []);
    assert.equal(formDigest(base), formDigest(formFacts(renderOfMain())));
    const changed = (patch) => { const r = clone(renderOfMain()); patch(r); return formDiff(base, formFacts(r)); };
    assert.deepEqual(changed((r) => { r.product.productDetail.item.images.pop(); }), ['images']);
    assert.deepEqual(changed((r) => { r.product.productDetail.item.imageDescriptions[0].materialId = 'other'; }), ['descriptions']);
    assert.deepEqual(changed((r) => { r.product.productDetail.item.properties[0].propertyValueList[0].value = '麻'; }), ['properties']);
    assert.deepEqual(changed((r) => { r.product.productDetail.item.variantIds = []; }), ['variants']);
    assert.deepEqual(changed((r) => { r.product.productDetail.skuList[1].barcode = 'BC-X'; }), ['skus']);
    assert.deepEqual(changed((r) => { r.product.productDetail.skuList[0].deliveryTime.time = '24'; }), ['skus']);
    assert.deepEqual(changed((r) => { r.product.productDetail.item.articleNo = 'ART-2'; }), ['fulfilment']);
    assert.notEqual(formDigest(base), formDigest(formFacts((() => { const r = clone(renderOfMain()); r.product.productDetail.item.images.pop(); return r; })())));
    // the platform lists a new channel item's properties (and their values) in an order of its own: the same ids and values in another order are the same form, a changed value is not
    const reorder = clone(renderOfMain());
    reorder.product.productDetail.item.properties.reverse();
    for (const prop of reorder.product.productDetail.item.properties) prop.propertyValueList.reverse();
    assert.deepEqual(formDiff(base, formFacts(reorder)), [], 'a reordered property list is not a difference');
    assert.equal(formDigest(base), formDigest(formFacts(reorder)));
    assert.deepEqual(base.properties.length, formFacts(reorder).properties.length);
    reorder.product.productDetail.item.properties[0].propertyValueList[0].value = '另一个值';
    assert.deepEqual(formDiff(base, formFacts(reorder)), ['properties'], 'a reordered list with a changed value still differs');
    // a channel item's SKUs are keyed by the main SKU, so a copy compares equal to its main item
    const state = stateOf({ channels: channelState() });
    assert.deepEqual(formDiff(base, formFacts(parseRender(renderOf(state, id24('n', 1))))), []);
});

// ════════ the command, against the simulated platform ════════

const run = async (opts, cfg, ctxPatch) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    if (ctxPatch) Object.assign(h.ctx, ctxPatch);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
};
const create = (opts = {}) => ({ action: 'create', 'main-item': MAIN, ...opts });
const update = (opts = {}) => ({ action: 'update', 'item-id': id24('n', 1), ...opts });
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.split('/').pop()}`);
const SECRETS = [SELLER, 'INVITE', 'xsec'];
const clean = (r) => { const text = JSON.stringify(r); for (const s of SECRETS) assert.equal(text.includes(s), false, `${s} must not be printed`); };
const writesOf = (st) => st.writes.filter((w) => w.path !== PATHS.del);

test('preview: the registered write and the build\'s inputs, the form shown as null (it is built from a render), nothing read or sent, a create said to be buyer-visible and not idempotent', async () => {
    const { r, h, it } = await run(create({ title: NEW_TITLE, 'short-title': NEW_SHORT, 'sku-price': [`${SKU1}:19.9`], shelf: 'off' }), {});
    assert.equal(h.seen.length, 0);
    assert.deepEqual([r.executed, r.summary.overall, r.object, r.action, r.write.id, r.write.risk, r.write.validatedLive, r.write.undo], [false, 'PREVIEW_ONLY', 'channel-item', 'create', 'item.channel.create', 'buyer-visible', true, 'item.sku.delete']);
    assert.deepEqual(r.adjust, { title: NEW_TITLE, shortTitle: NEW_SHORT, skuPrices: [{ mainSkuId: SKU1, yuan: '19.90' }], shelf: 'off' });
    assert.match(r.reach, /NOT idempotent/);
    assert.equal(it.request.body.itemData, null);
    assert.equal(it.request.method, 'POST');
    assert.match(it.request.url, /\/api\/edith\/product\/batch_create_item$/);
    assert.match(r.note, /--read-current reads \(read only\)/);
    const u = await run(update({ title: NEW_TITLE }), {});
    assert.deepEqual([u.h.seen.length, u.r.action, u.r.write.id, u.r.write.undo], [0, 'update', 'item.channel.edit', 'self']);
    assert.match(u.it.request.url, /batch_update_item$/);
});

test('--read-current (create): reads the render and the channel list, sends nothing, says what --execute would send, the rules and the gates', async () => {
    const a = await run(create({ title: NEW_TITLE, 'sku-price': [`${SKU1}:19.9`], 'read-current': true }), {});
    assert.deepEqual(seq(a.h), ['POST publish_render', 'POST check_freeze', 'POST get_common_config', 'POST search_item_v2'], 'the shop\'s synchronous delete limit is read too: a channel item that could not be deleted again is not made');
    assert.equal(a.st.writes.length, 0);
    const c = a.r.current;
    assert.deepEqual([c.blocked, c.unsupported, c.channelItemsOfThisMainItem], [[], [], 0]);
    assert.deepEqual(c.rules, { title: { min: 16, max: 60, weighted: true }, shortTitle: { min: 12, max: 24, weighted: true }, price: { minYuan: '0.10', maxYuan: '100000.00' } });
    assert.deepEqual([c.wouldSend.title, c.wouldSend.customFields, c.wouldSend.available, c.wouldSend.skuCount], [NEW_TITLE, ['TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX'], true, 2]);
    assert.deepEqual(c.skus.map((s) => [s.skuId, s.price, s.newPrice]), [[SKU1, '29.90', '19.90'], [SKU2, '39.90', undefined]]);
    assert.match(a.r.note, /the render was read \(read only\); nothing was sent/);
    assert.match(a.h.notes.join('\n'), /\[READ\] --read-current/);
    // a value the render's rules refuse is told, not thrown; a gate the page has is listed; a shape not built is listed
    const bad = await run(create({ title: '太短了的标题', 'read-current': true }), {});
    assert.match(bad.r.current.adjustmentProblem, /至少填写8个字/);
    assert.equal('wouldSend' in bad.r.current, false);
    const gated = await run(create({ 'read-current': true }), { mains: [mainItem({ reachLimit: true })] });
    assert.match(gated.r.current.blocked[0], /主商品的渠道商品数量已达上限/);
    const brand = await run(create({ 'read-current': true }), { mains: [mainItem({ item: { brandId: 9 } })] });
    assert.match(brand.r.current.unsupported[0], /has a brand/);
    const unknownSku = await run(create({ 'sku-price': [`${id24('x', 1)}:5`], 'read-current': true }), {});
    assert.match(unknownSku.r.current.adjustmentProblem, /not a SKU of the main item/);
    for (const x of [a, bad, gated, brand]) clean(x.r);
});

test('execute (create): the render, the channel list, ONE batch_create_item with the page\'s body, the task followed (800 ms), the list and the new item\'s render read — the row is accepted, not verified, and says why', async () => {
    const { r, h, st, out, it } = await run(create({ title: NEW_TITLE, 'short-title': NEW_SHORT, 'sku-price': [`${SKU1}:19.9`], execute: true }), {});
    assert.deepEqual(seq(h), ['POST publish_render', 'POST check_freeze', 'POST get_common_config', 'POST search_item_v2', 'POST batch_create_item', 'GET query_task_status', 'GET query_task_status', 'POST search_item_v2', 'POST publish_render']);
    assert.deepEqual(h.sleeps, [800, 800]);
    assert.deepEqual(JSON.parse(h.seen[0].body.data), { publishType: 2, sourceType: 1, isChannelCreate: true, itemId: MAIN });
    assert.deepEqual(h.seen[3].body.search_filter, { card_type: 1, is_channel: true });
    assert.equal(h.seen[4].rawBody, JSON.stringify(expectedCreate({ name: NEW_TITLE, short: NEW_SHORT, tokens: ['TITLE', 'SHORT_TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX'], prices: { [SKU1]: 1990 } })));
    assert.equal(writesOf(st).length, 1, 'ONE write');
    assert.equal(h.seen[5].query.taskId, 'T1');
    const newId = NEW_ID;
    assert.equal(JSON.parse(h.seen[8].body.data).itemId, newId);
    assert.deepEqual([it.outcome, out.exitCode, it.targetId], ['ACCEPTED_UNVERIFIED', 1, newId]);
    assert.deepEqual(it.readBack.mismatched, []);
    assert.deepEqual(it.readBack.unverified, []);
    assert.deepEqual(it.readBack.matched, ['origItemId', 'isChannel', 'title', 'shortTitle', 'customFields', 'skuKeys', `price:${SKU1}`, `price:${SKU2}`, 'available', 'imageCount', 'descriptionImageCount', 'stockType']);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['form constants', 'copied form']);
    assert.match(it.detail, /sent but not verifiable: form constants, copied form/);
    assert.deepEqual(it.readBack.info.copied, { sameAsMain: true });
    assert.deepEqual([it.readBack.info.taskId, it.readBack.info.task, it.readBack.info.checkStatus], ['T1', { status: 'FINISHED', reads: 2 }, 2]);
    assert.match(it.undo, /channel-item --action delete --item-id w0+1 --execute.*IRREVERSIBLE/);
    assert.match(it.recheck, /channel-items --main-item m0+1.*a second create makes a second item/);
    assert.deepEqual(it.state.skus.map((s) => [s.skuId, s.price, s.newPrice]), [[SKU1, '29.90', '19.90'], [SKU2, '39.90', undefined]]);
    assert.equal(st.channels.length, 1);
    assert.deepEqual([st.channels[0].name, st.channels[0].shortTitle, st.channels[0].skus.map((s) => s.price)], [NEW_TITLE, NEW_SHORT, [1990, 3990]]);
    clean(r);
});

test('execute (create): --shelf off sends every SKU unavailable and the read-back agrees; an unchanged copy has no customised field', async () => {
    const a = await run(create({ shelf: 'off', execute: true }), {});
    assert.equal(writesOf(a.st)[0].rawBody, JSON.stringify(expectedCreate({ available: false })));
    assert.ok(a.it.readBack.matched.includes('available'));
    assert.deepEqual(a.st.channels[0].customFields, []);
    assert.deepEqual(a.st.channels[0].skus.map((s) => s.available), [false, false]);
});

test('execute (create): every request is made as itemark, the application of the page', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run(create({ execute: true }), h.ctx);
    assert.equal(apps.length, 9);
    assert.deepEqual([...new Set(apps)], ['itemark']);
});

test('execute (create): the main item already has a channel item → a warning, and the new one is told from the old by the list difference', async () => {
    const { it, st } = await run(create({ execute: true }), { channels: channelState(), noItemIds: true });
    assert.match(it.state.warnings[0], /already has 1 channel item\(s\): this makes another one/);
    assert.equal(it.targetId, NEW_ID, 'the new item is the one that was not there before');
    assert.equal(st.channels.length, 2);
    assert.ok(it.readBack.notes.some((n) => /the new item was found as the one new channel item of the main item/.test(n)));
    assert.equal(it.readBack.notes.some((n) => /no new channel item of this main item is listed/.test(n)), false, 'one was found: nothing to say about none');
});

test('execute (create): a task that stays running is not waited for forever and not sent again — the item found by the list is read back, the row says the task was still running', async () => {
    const { it, st, h } = await run(create({ execute: true }), { taskPolls: 100000 });
    assert.equal(h.seen.filter((s) => s.pathname === PATHS.task).length, 150, 'the page\'s limit of reads, not more');
    assert.equal(writesOf(st).length, 1);
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(it.readBack.notes.join(' '), /still RUNNING after 150 reads: it is not sent again/);
    assert.match(it.readBack.notes.join(' '), /found as the one new channel item/);
    assert.equal(it.targetId, NEW_ID);
});

test('execute (create): the platform\'s no (failData, a code-301 toast) with nothing made is FAILED with its words, nothing else printed; a timeout or an exception is not a no — accepted, not verified, with the way to look', async () => {
    const failed = await run(create({ execute: true }), { ignoreWrite: true, failData: [{ name: 'other', message: '类目设置不合规 [309]', title: 'SECRET-TITLE', amount: 12345 }] });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: the task finished with failures — 类目设置不合规 \[309\]/);
    assert.equal(JSON.stringify(failed.r).includes('SECRET-TITLE'), false);
    const refused = await run(create({ execute: true }), { ignoreWrite: true, taskResult: { code: 301, msg: '商品标题重复' } });
    assert.match(refused.it.detail, /the platform refused: 商品标题重复/);
    for (const x of [failed, refused]) {
        assert.deepEqual([x.it.outcome, x.out.exitCode, writesOf(x.st).length], ['FAILED', 1, 1]);
        assert.equal('undo' in x.it, false, 'nothing was made, nothing to undo');
        clean(x.r);
    }
    // a timeout / an exception says the task did not complete, not that nothing was made: never FAILED, and never a reason to send again
    const timeout = await run(create({ execute: true }), { ignoreWrite: true, taskStatus: 4 });
    const exception = await run(create({ execute: true }), { ignoreWrite: true, taskStatus: 5, taskResult: { msg: '内部错误' } });
    assert.match(timeout.it.readBack.notes.join(' '), /finished TIMEOUT — whether the item was made is not known; it is not sent again, read it back later/);
    assert.match(exception.it.readBack.notes.join(' '), /finished EXCEPTION: 内部错误 — whether the item was made is not known/);
    for (const x of [timeout, exception]) {
        assert.deepEqual([x.it.outcome, x.out.exitCode, writesOf(x.st).length], ['ACCEPTED_UNVERIFIED', 1, 1]);
        assert.match(x.it.recheck, /channel-items --main-item/);
        clean(x.r);
    }
});

test('execute (create): a refusal or a timeout while the item EXISTS is not a failure: the row keeps the way back (undo) and the re-check, with the platform\'s words as a note', async () => {
    const refused = await run(create({ execute: true }), { failData: [{ name: 'other', message: '类目设置不合规 [309]' }], noItemIds: true });
    const timeout = await run(create({ execute: true }), { taskStatus: 4 });
    const toast = await run(create({ execute: true }), { taskResult: { code: 301, msg: '商品标题重复' } });
    for (const x of [refused, timeout, toast]) {
        assert.deepEqual([x.it.outcome, x.out.exitCode, x.it.targetId, writesOf(x.st).length], ['ACCEPTED_UNVERIFIED', 1, NEW_ID, 1]);
        assert.match(x.it.undo, /channel-item --action delete --item-id w0+1 --execute/);
        assert.match(x.it.recheck, /channel-items --main-item/);
        assert.deepEqual(x.it.readBack.mismatched, []);
    }
    assert.match(refused.it.readBack.notes.join(' '), /reported a refusal \(the task finished with failures — 类目设置不合规 \[309\]\), yet the item exists: it is read back below and is not called a failure/);
    assert.match(toast.it.readBack.notes.join(' '), /reported a refusal \(the platform refused: 商品标题重复\), yet the item exists/);
    assert.match(timeout.it.readBack.notes.join(' '), /finished TIMEOUT/);
    // the item is in the list but its render is not readable yet: still an item, still the way back
    const unreadable = await run(create({ execute: true }), { failData: [{ name: 'other', message: '提示' }], noItemIds: true, lagRenders: 100 });
    assert.deepEqual([unreadable.it.outcome, unreadable.it.targetId], ['ACCEPTED_UNVERIFIED', NEW_ID]);
    assert.match(unreadable.it.undo, /--item-id w0+1/);
});

test('execute (create): a platform that answers ok and makes nothing → accepted, not verified, with the re-check read — never sent again, never called a success', async () => {
    const { it, st, out } = await run(create({ execute: true }), { ignoreWrite: true, noItemIds: true });
    assert.deepEqual([it.outcome, out.exitCode, writesOf(st).length], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(it.detail, /not found in the read-back: .*title/);
    assert.match(it.recheck, /channel-items --main-item/);
    assert.equal(it.targetId ?? null, null);
    assert.equal(st.channels.length, 0);
});

test('execute (create): an answer with no task id is not guessed — the one new channel item of the main item is read back; none found is left unverified', async () => {
    const found = await run(create({ execute: true }), { noTaskId: true });
    assert.equal(found.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(found.h.seen.filter((s) => s.pathname === PATHS.task), []);
    assert.match(found.it.readBack.notes.join(' '), /not followed.*found as the one new channel item/);
    assert.equal(found.it.targetId, NEW_ID);
    const none = await run(create({ execute: true }), { noTaskId: true, ignoreWrite: true });
    assert.match(none.it.detail, /not found in the read-back/);
    assert.equal(none.it.recheck !== undefined, true);
});

test('execute (create): two items made by one request → the task names one, the note says the others cannot be told apart; the first is read back', async () => {
    const { it, st } = await run(create({ execute: true }), { duplicateOnCreate: true });
    assert.equal(st.channels.length, 2);
    assert.match(it.readBack.notes.join(' '), /names 2 item ids \(.*\): the first is read back, as the page does — the others are not looked at/);
    assert.ok(st.channels.every((c) => it.readBack.notes.join(' ').includes(c.itemId)), 'every id the task named is in the row');
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual([...it.readBack.info.itemIds].sort(), st.channels.map((c) => c.itemId).sort(), 'the ids the task named are kept on the row, all of them');
});

test('execute (create): the list and the new item\'s render lag behind the write → only reads are repeated (never the write) and the read-back then agrees', async () => {
    const { it, h, st } = await run(create({ execute: true }), { lagRenders: 1 });
    assert.equal(writesOf(st).length, 1);
    assert.equal(h.seen.filter((s) => s.pathname === PATHS.create).length, 1);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified, it.readBack.reads], [[], [], 2], 'the first render of the new item was not there; the second read found it');
    assert.equal(it.targetId, NEW_ID);
    assert.deepEqual(h.sleeps.slice(-1), [2000], 'the wait of the settle');
    // never there: the row says so, and is still not a failure of the run
    const never = await run(create({ execute: true }), { lagRenders: 100 });
    assert.equal(never.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(never.it.readBack.notes.join(' '), /the new item's render could not be read yet.*productDetail is empty/);
    assert.equal(never.it.targetId, NEW_ID);
    assert.match(never.it.undo, /channel-item --action delete --item-id w0+1/);
    assert.equal(writesOf(never.st).length, 1);
});

test('execute (create): a read-back that differs from what was sent is told by field — a platform that stores another price or drops the tokens', async () => {
    // a copy that was stored differently: the new item's render says no tokens and the old price
    const p = platform({});
    const handler = (r) => {
        const out = p.handler(r);
        if (r.pathname === PATHS.render && p.st.channels.length && JSON.parse(r.body.data).itemId === p.st.channels[0].itemId) {
            const data = JSON.parse(out.data);
            data.product.productDetail.item.channelItemCustomFields = [];
            data.product.productDetail.skuList[0].basePriceInfo.price = 2990;
            return { ...out, data: JSON.stringify(data) };
        }
        return out;
    };
    const h2 = harness(handler);
    const out2 = await cmd.run(create({ title: NEW_TITLE, 'sku-price': [`${SKU1}:19.9`], execute: true }), h2.ctx);
    const row = out2.result.items[0];
    assert.equal(row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(row.readBack.mismatched.map((m) => m.field).sort(), ['customFields', `price:${SKU1}`].sort());
    assert.match(row.detail, /read back differently: customFields, price:/);
    assert.equal(row.readBack.reads, 4, 'the lagging read-back was read three more times, only reads');
    assert.equal(p.st.writes.length, 1);
});

test('execute (create): refused before sending (STATE_CONFLICT), nothing written — the page\'s gates, a shape this tool does not build, a title the render\'s rule refuses, an unknown SKU', async () => {
    const conflict = async (opts, cfg, re) => {
        const x = await run(create({ execute: true, ...opts }), cfg);
        assert.deepEqual([x.it.outcome, x.out.exitCode, x.st.writes.length], ['STATE_CONFLICT', 1, 0]);
        assert.match(x.it.detail, re);
        assert.equal(x.h.seen.some((s) => s.pathname === PATHS.create), false);
        clean(x.r);
    };
    await conflict({}, { mains: [mainItem({ reachLimit: true })] }, /the page would refuse: 主商品的渠道商品数量已达上限/);
    await conflict({}, { seller: { sellerFreeze: true } }, /您的店铺被冻结/);
    await conflict({}, { mains: [mainItem({ item: { auditStatusList: [1] } })] }, /主商品审核中无法创建渠道商品/);
    await conflict({}, { mains: [mainItem({ item: { brandId: 9 } })] }, /this tool does not build that item.*has a brand/);
    await conflict({}, { mains: [mainItem({ item: { videos: [{ link: 'x' }] } })] }, /carries videos/);
    await conflict({ title: '太短了的标题' }, {}, /至少填写8个字或16个字符/);
    await conflict({ 'short-title': '短标题啊' }, {}, /最少输入6个字/);
    await conflict({ 'sku-price': [`${SKU1}:0.01`] }, {}, /售价不能小于￥0\.1元/);
    await conflict({ 'sku-price': [`${id24('x', 1)}:5`] }, {}, /not a SKU of the main item/);
});

test('execute (update): the channel item\'s render, ONE batch_update_item with the whole form, the task followed, the render read again — the changed fields read back, the rest of the form unchanged', async () => {
    const { r, h, st, out, it } = await run(update({ title: NEW_TITLE, 'sku-price': [`${SKU2}:25`], execute: true }), { channels: channelState() });
    assert.deepEqual(seq(h), ['POST publish_render', 'POST search_item_v2', 'POST batch_update_item', 'GET query_task_status', 'GET query_task_status', 'POST publish_render', 'POST search_item_v2']);
    assert.deepEqual(h.seen[1].body.search_filter, { card_type: 1, is_channel: true, item_ids: [id24('n', 1)] }, 'where the audit is now is read before the send: an edit during an audit is not sent');
    assert.deepEqual(h.seen[6].body.search_filter, { card_type: 1, is_channel: true, item_ids: [id24('n', 1)] }, 'and again after it, from the item\'s own list row');
    assert.deepEqual(JSON.parse(h.seen[0].body.data), { publishType: 2, sourceType: 1, itemId: id24('n', 1) });
    const d = h.seen[2].body.itemData[0];
    assert.deepEqual([d.itemId, d.name, d.channelItemCustomFields, d.skuData.map((s) => s.price.price)], [id24('n', 1), NEW_TITLE, ['TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX'], [2990, 2500]]);
    assert.equal(writesOf(st).length, 1);
    assert.deepEqual([it.outcome, out.exitCode], ['ACCEPTED_UNVERIFIED', 1]);
    assert.deepEqual(it.readBack.mismatched, []);
    assert.ok(it.readBack.matched.includes('form'), 'the rest of the form read back unchanged');
    assert.ok(it.readBack.matched.includes(`price:${SKU1}`), 'a price that was not asked to change is held to its value');
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['form constants', 'resent stock']);
    assert.deepEqual(it.state.changes, { title: NEW_TITLE, prices: { [id24('k', 2)]: { from: 3990, to: 2500 } } });
    assert.match(it.undo, new RegExp(`channel-item --action update --item-id ${id24('n', 1)} --title '.*' --sku-price ${id24('k', 2)}:39\\.90 --execute`));
    assert.match(it.recheck, /channel-items --item-id n0+1/);
    assert.deepEqual([st.channels[0].name, st.channels[0].skus.map((s) => s.price), st.channels[0].customFields], [NEW_TITLE, [2990, 2500], ['TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']]);
    clean(r);
});

test('execute (update): a change of text starts a re-audit and the row says so, with the audit state read from the list; a change of price does not', async () => {
    const text = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState() });
    assert.deepEqual([text.it.readBack.info.auditStatus, text.it.readBack.info.checkStatus], ['审核中', 2], 'the platform audits a changed title again: the list row says 审核中');
    assert.ok(text.it.readBack.notes.some((n) => /audited again .*about a minute and a half on 2026-10-19.*审核中.*a change of price is not/.test(n)), 'the row says a text change is audited again');
    const short = await run(update({ 'short-title': 'xhs-test 短标题验证', execute: true }), { channels: channelState() });
    assert.ok(short.it.readBack.notes.some((n) => /audited again/.test(n)), 'a short-title change is a text change too');
    assert.equal(short.it.readBack.info.auditStatus, '审核中');
    const price = await run(update({ 'sku-price': [`${SKU1}:30`], execute: true }), { channels: channelState() });
    assert.deepEqual([price.it.readBack.info.auditStatus, price.it.readBack.info.checkStatus], ['通过', 1], 'a price change leaves the audit as it was');
    assert.equal((price.it.readBack.notes ?? []).some((n) => /audited again/.test(n)), false, 'no re-audit note for a price change');
    const quiet = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), noReaudit: true });
    assert.equal(quiet.it.readBack.info.auditStatus, '通过', 'the state is what the platform says, not what the note expects');
    assert.ok(quiet.it.readBack.notes.some((n) => /audited again/.test(n)), 'the note follows the kind of change');
});

test('execute (update): an audit state that cannot be read (the platform\'s words, or a list row of another item) is a note, not a failed edit and not an invented state', async () => {
    for (const kind of ['platform', 'changed']) {
        const p = platform({ channels: channelState() });
        const h = harness((r) => {
            const out = p.handler(r);
            if (r.pathname === PATHS.list && p.st.writes.length) return kind === 'platform' ? { code: 500, success: false, msg: '服务异常', data: null } : { code: 0, success: true, msg: '成功', data: { total: 1, items: [{ item_id: 'other' }] } };
            return out;
        });
        const out = await cmd.run(update({ title: NEW_TITLE, execute: true }), h.ctx);
        const it = out.result.items[0];
        assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED', kind);
        assert.ok(it.readBack.notes.some((n) => /the audit state could not be read/.test(n)), kind);
        assert.equal('auditStatus' in it.readBack.info, false, `${kind}: no state is invented`);
        assert.deepEqual(it.readBack.mismatched, [], 'the read-back of the item itself is unaffected');
    }
});

test('execute (update): a list that does not carry the item, or a row without a whole-number check_status, gives no audit state; a login stop on that read still ends the run', async () => {
    const afterWrite = (answer) => {
        const p = platform({ channels: channelState() });
        return harness((r) => (r.pathname === PATHS.list && p.st.writes.length ? answer(p.handler(r)) : p.handler(r)));
    };
    for (const [why, answer] of [
        ['the list answers no rows', () => ({ code: 0, success: true, msg: '成功', data: { total: 0 } })],
        ['the row has no check_status', (out) => { const row = { ...out.data.items[0] }; delete row.check_status; return { ...out, data: { ...out.data, items: [row] } }; }],
        ['check_status is text', (out) => ({ ...out, data: { ...out.data, items: [{ ...out.data.items[0], check_status: '1' }] } })],
    ]) {
        const out = await cmd.run(update({ title: NEW_TITLE, execute: true }), afterWrite(answer).ctx);
        const it = out.result.items[0];
        assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED', why);
        assert.equal('auditStatus' in it.readBack.info || 'checkStatus' in it.readBack.info, false, `${why}: no state is invented`);
        assert.equal(it.readBack.notes.some((n) => /could not be read/.test(n)), false, `${why}: not an error, so no "could not be read" note`);
    }
    // the audit read is auxiliary, but a login stop is never a note
    const login = await cmd.run(update({ title: NEW_TITLE, execute: true }), afterWrite(() => ({ code: -1, success: false, msg: '请先登录', data: null })).ctx);
    assert.deepEqual([login.exitCode, login.result.stopped?.code, login.result.items[0].outcome], [77, 'SESSION_EXPIRED', 'ACCEPTED_UNVERIFIED'], 'the run stops on the login, the edit that was sent stays reported as sent');
    // the audit read is auxiliary: the read-back of the item that was already done is kept on the row (not thrown away with the failed read), and the stop is told
    const row = login.result.items[0];
    assert.ok(row.readBack.matched.includes('title') && row.readBack.matched.includes('form'), 'the main read-back stands');
    assert.deepEqual(row.readBack.mismatched, []);
    assert.ok(row.readBack.notes.some((n) => /the audit state could not be read .*请先登录.*the run stops here/.test(n)));
    assert.match(row.undo, /channel-item --action update/, 'the way back is kept');
    assert.equal('auditStatus' in row.readBack.info, false);
});

test('execute (update): a SKU is named by the channel item\'s own id or by the main SKU\'s; an unknown one is a conflict; asking for the value it has is NO_CHANGE_NEEDED with nothing sent', async () => {
    const byOwn = await run(update({ 'sku-price': [`${id24('k', 1)}:10`], execute: true }), { channels: channelState() });
    assert.equal(byOwn.st.channels[0].skus[0].price, 1000);
    const byMain = await run(update({ 'sku-price': [`${SKU1}:10`], execute: true }), { channels: channelState() });
    assert.equal(byMain.st.channels[0].skus[0].price, 1000);
    const unknown = await run(update({ 'sku-price': [`${id24('x', 1)}:10`], execute: true }), { channels: channelState() });
    assert.deepEqual([unknown.it.outcome, unknown.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(unknown.it.detail, /neither a SKU of this channel item nor the main SKU of one/);
    const same = await run(update({ title: TITLE, 'short-title': SHORT, 'sku-price': [`${SKU1}:29.90`], execute: true }), { channels: channelState() });
    assert.deepEqual([same.it.outcome, same.out.exitCode, same.st.writes.length], ['NO_CHANGE_NEEDED', 0, 0]);
    assert.deepEqual(seq(same.h), ['POST publish_render']);
});

test('execute (update): a platform that keeps the old price, drops the tokens or does nothing → accepted, not verified, each field told, the re-check and the way back offered', async () => {
    const keep = await run(update({ 'sku-price': [`${SKU1}:10`], execute: true }), { channels: channelState(), keepOldPrice: true });
    assert.equal(keep.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(keep.it.readBack.mismatched.some((m) => m.field === `price:${SKU1}` && m.requested === 1000 && m.observed === 2990));
    assert.match(keep.it.detail, /read back differently:.*price:/);
    assert.ok(keep.it.recheck && keep.it.undo);
    const drop = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), dropTokens: true });
    assert.ok(drop.it.readBack.mismatched.some((m) => m.field === 'customFields'));
    const nothing = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), ignoreWrite: true, taskStatus: 3 });
    assert.ok(nothing.it.readBack.mismatched.some((m) => m.field === 'title'));
    assert.equal(nothing.it.readBack.reads, 4, 'only reads were repeated while the read-back lagged');
    assert.equal(writesOf(nothing.st).length, 1);
});

test('execute (update): a part of the rest of the form that reads back differently is named in the read-back, not only hashed', async () => {
    const p = platform({ channels: channelState() });
    let written = false;
    const h = harness((r) => {
        const out = p.handler(r);
        if (r.pathname === PATHS.update) written = true;
        if (written && r.pathname === PATHS.render) {
            const data = JSON.parse(out.data);
            data.product.productDetail.item.images.pop();
            return { ...out, data: JSON.stringify(data) };
        }
        return out;
    });
    const out = await cmd.run(update({ title: NEW_TITLE, execute: true }), h.ctx);
    const row = out.result.items[0];
    assert.equal(row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(row.readBack.mismatched.map((m) => m.field).sort(), ['form', 'imageCount']);
    assert.deepEqual(row.readBack.info.formDiffers, ['images']);
});

test('execute (update): the task\'s no is FAILED with its words; an item the page would not let be edited, or this tool does not build, is refused before sending', async () => {
    const failed = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), ignoreWrite: true, failData: [{ name: 'other', message: '标题含违禁词' }] });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /标题含违禁词/);
    const refuse = async (item, re) => {
        const ch = channelState();
        Object.assign(ch[0], { item });
        const x = await run(update({ title: NEW_TITLE, execute: true }), { channels: ch });
        assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0]);
        assert.match(x.it.detail, re);
    };
    await refuse({ groupChatChannelItem: true }, /群聊渠道商品/);
    await refuse({ needSyncCategory: true }, /主商品类目已变更/);
    await refuse({ lockInfoList: [{ lockField: 'PRICE' }] }, /has locks/);
    await refuse({ stockType: 3 }, /not on 共享库存/);
    const mainAsChannel = await run(update({ 'item-id': MAIN, title: NEW_TITLE, execute: true }), {});
    assert.match(mainAsChannel.it.detail, /not a channel item/);
    assert.equal(mainAsChannel.st.writes.length, 0);
    const bad = await run(update({ title: '太短了的标题', execute: true }), { channels: channelState() });
    assert.match(bad.it.detail, /至少填写8个字/);
    assert.equal(bad.st.writes.length, 0);
});

test('--read-current (update): the item\'s current values, the rules and what --execute would send; nothing sent', async () => {
    const a = await run(update({ title: NEW_TITLE, 'read-current': true }), { channels: channelState() });
    assert.deepEqual(seq(a.h), ['POST publish_render', 'POST search_item_v2'], 'the render, and the list row for where the audit is');
    assert.deepEqual([a.r.current.blocked, a.r.current.unsupported, a.r.current.current.title, a.r.current.wouldSend.changes, a.r.current.wouldSend.nothingToChange], [[], [], TITLE, { title: NEW_TITLE }, false]);
    assert.deepEqual(a.r.current.audit, { checkStatus: 1, auditStatus: '通过', buyable: true });
    const same = await run(update({ title: TITLE, 'read-current': true }), { channels: channelState() });
    assert.equal(same.r.current.wouldSend.nothingToChange, true);
    assert.equal(a.st.writes.length, 0);
});

test('--read-current (update): an item in audit is listed as blocked with the audit state shown and nothing offered to send; a list that does not carry the item shows no audit state and blocks nothing', async () => {
    const ch = channelState();
    ch[0].checkStatus = 2;
    const a = await run(update({ title: NEW_TITLE, 'read-current': true }), { channels: ch });
    assert.deepEqual(a.r.current.audit, { checkStatus: 2, auditStatus: '审核中', buyable: false });
    assert.ok(a.r.current.blocked.some((b) => /the item is being audited .*an edit during an audit was not tried/.test(b)));
    assert.equal('wouldSend' in a.r.current, false, 'nothing is offered while the item is in audit');
    assert.equal(a.st.writes.length, 0);
    const p = platform({ channels: channelState() });
    const h = harness((r) => (r.pathname === PATHS.list ? { code: 0, success: true, msg: '成功', data: { total: 0 } } : p.handler(r)));
    const out = await cmd.run(update({ title: NEW_TITLE, 'read-current': true }), h.ctx);
    assert.equal(out.result.current.audit, null, 'no row, no state: not invented');
    assert.deepEqual(out.result.current.blocked, []);
    assert.equal(out.result.current.wouldSend.nothingToChange, false);
});

test('execute (update): an item that is being audited (the list row says 审核中) is not edited — a text change or a price change both stop before anything is sent; asking for what it already has is still NO_CHANGE_NEEDED', async () => {
    const ch = channelState();
    ch[0].checkStatus = 2;
    for (const opts of [{ title: NEW_TITLE }, { 'sku-price': [`${SKU1}:30`] }]) {
        const x = await run(update({ ...opts, execute: true }), { channels: ch });
        assert.deepEqual([x.it.outcome, x.out.exitCode, x.st.writes.length], ['STATE_CONFLICT', 1, 0], JSON.stringify(opts));
        assert.match(x.it.detail, /nothing was sent: the item is being audited .*an edit during an audit was not tried.*通过/, JSON.stringify(opts));
        assert.deepEqual(seq(x.h), ['POST publish_render', 'POST search_item_v2'], 'the audit state is read before the send, and nothing after it');
    }
    const same = await run(update({ title: TITLE, execute: true }), { channels: ch });
    assert.deepEqual([same.it.outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    assert.deepEqual(seq(same.h), ['POST publish_render'], 'nothing to send, so the audit state is not read');
});

test('execute (update): a change of text on an item that is on shelf carries the re-audit warning on the row; a price change, or an item that is not on shelf, carries none', async () => {
    const text = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState() });
    assert.ok(text.it.state.warnings.some((w) => /the item is on shelf: a change of text starts a re-audit .*whether it stays buyable meanwhile was not observed/.test(w)));
    assert.equal(text.it.outcome, 'ACCEPTED_UNVERIFIED', 'a warning does not stop the edit');
    const price = await run(update({ 'sku-price': [`${SKU1}:30`], execute: true }), { channels: channelState() });
    assert.equal('warnings' in price.it.state, false, 'a price change starts no audit');
    // the same item with its list row saying it is not on shelf (no SKU on shelf, not buyable)
    const p = platform({ channels: channelState() });
    const h = harness((r) => {
        const out = p.handler(r);
        if (r.pathname === PATHS.list && !p.st.writes.length) return { ...out, data: { ...out.data, items: out.data.items.map((row) => ({ ...row, on_shelf_sku_count: 0, buyable: false })) } };
        return out;
    });
    const off = await cmd.run(update({ title: NEW_TITLE, execute: true }), h.ctx);
    assert.equal('warnings' in off.result.items[0].state, false, 'an item that is not on shelf has nothing to be taken off by an audit');
    assert.equal(p.st.writes.length, 1);
});

test('delete is item-delete --channel: the same registered write (item.sku.delete), the 渠道商品 view of the list before and after, and no restore', async () => {
    const { r, h, st, out } = await run({ action: 'delete', 'item-id': id24('n', 1), execute: true }, { channels: channelState() });
    assert.equal(r.write.id, 'item.sku.delete');
    assert.equal(r.channel, true);
    assert.deepEqual(h.seen.filter((s) => s.pathname === PATHS.list).map((s) => s.body.search_filter.is_channel), [true, true]);
    assert.equal(st.writes.length, 1);
    assert.equal(st.writes[0].rawBody, `{"itemIds":["${id24('n', 1)}"],"skuIds":[],"options":{"asyncExec":false}}`);
    assert.deepEqual([r.items[0].outcome, out.exitCode], ['VERIFIED_SUCCESS', 0]);
    assert.equal(st.channels[0].deleted, true);
    const pre = await run({ action: 'delete', 'item-id': id24('n', 1) }, { channels: channelState() });
    assert.deepEqual([pre.h.seen.length, pre.r.executed], [0, false]);
});

test('usage is checked before anything is read or sent: the action and the options that belong to it', async () => {
    const bad = [
        {}, { action: 'drop' }, { action: 'create' }, { action: 'create', 'main-item': 'short' }, { action: 'create', 'main-item': MAIN, 'item-id': id24('n', 1) },
        { action: 'create', 'main-item': MAIN, title: ' ' }, { action: 'create', 'main-item': MAIN, shelf: 'maybe' }, { action: 'create', 'main-item': MAIN, 'sku-price': ['x'] },
        { action: 'create', 'main-item': MAIN, 'sku-price': [`${SKU1}:0`] }, { action: 'create', 'main-item': MAIN, 'sku-id': [SKU1] },
        { action: 'update' }, { action: 'update', 'item-id': 'short' }, { action: 'update', 'item-id': id24('n', 1) }, { action: 'update', 'item-id': id24('n', 1), 'main-item': MAIN, title: NEW_TITLE },
        { action: 'update', 'item-id': id24('n', 1), title: NEW_TITLE, shelf: 'off' }, { action: 'update', 'item-id': id24('n', 1), 'short-title': '' },
        { action: 'delete' }, { action: 'delete', 'item-id': 'short' }, { action: 'delete', 'item-id': id24('n', 1), title: NEW_TITLE }, { action: 'delete', 'item-id': id24('n', 1), 'sku-id': [SKU1] },
        { action: 'delete', 'item-id': id24('n', 1), 'main-item': MAIN }, { action: 'create', 'main-item': MAIN, 'read-current': true, execute: true },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, ...(opts.action === undefined ? {} : {}) }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('the page transport only: --transport http (or XHS_TRANSPORT=http) is refused before anything is announced, read or sent — for --execute and for --read-current; the acceptance flag needs HTTP', async () => {
    for (const opts of [create({ execute: true, transport: 'http' }), create({ 'read-current': true, transport: 'http' }), update({ title: NEW_TITLE, execute: true, transport: 'http' }),
        create({ execute: true, transport: 'http', 'http-acceptance': true })]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(opts, h.ctx), (e) => usage(e) && /publish_render.*(406|signature)/.test(e.message), JSON.stringify(opts));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    h.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run(create({ execute: true }), h.ctx), usage);
    assert.equal(h.seen.length, 0);
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run(create({ execute: true, 'http-acceptance': true }), h2.ctx), usage, 'the acceptance flag asks for HTTP; on the page transport it is refused');
    assert.equal(h2.seen.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed and documented', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['channel-item'], ['channel-item', '--action', 'create'], ['channel-item', '--action', 'create', '--main-item', 'short'], ['channel-item', '--action', 'update', '--item-id', id24('n', 1)],
            ['channel-item', '--action', 'create', '--main-item', MAIN, '--read-current', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['channel-item', '--action', 'create', '--main-item', MAIN, '--title', NEW_TITLE, '--sku-price', `${SKU1}:19.9`], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.deepEqual([parsed.executed, parsed.write.id, parsed.adjust.skuPrices], [false, 'item.channel.create', [{ mainSkuId: SKU1, yuan: '19.90' }]]);
        assert.equal(chrome.count(), 0);
        const http = await cli(['channel-item', '--action', 'create', '--main-item', MAIN, '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  channel-item /);
        assert.match((await cli(['channel-item', '--help'], {})).stdout, /xhs channel-item .*create one from a main item/);
    } finally { await chrome.close(); }
});

// ════════ edges the first mutation run found untested ════════

const patched = (patch, cfg = {}, itemId = MAIN) => { const r = clone(renderOfMain(cfg, itemId)); patch(r); return r; };
const bodyOf = (patch, adjust = {}) => clone(buildCreateBody(patched(patch), MAIN, adjust).body.itemData[0]);

test('pageGates: every shop state the page stops on (200 / 300 / 400 / 500) stops it; 100 and the states next to them do not', () => {
    for (const status of [200, 300, 400, 500]) assert.match(pageGates(patched((r) => { r.seller.enterProcessStatus = status; }), MAIN)[0], new RegExp(`店铺入驻状态 ${status}`));
    for (const status of [100, 201, 301, 401, 501]) assert.deepEqual(pageGates(patched((r) => { r.seller.enterProcessStatus = status; }), MAIN), [], String(status));
});

test('unsupportedShapes, the edges: one long or standard image, a size-table configuration of one key, a brandInfo, an instruction image, an o2o address, each binding flag, a main spec that is not a variant, a one-SKU multi-pack, a delivery time of another kind', () => {
    const shapes = (patch) => unsupportedShapes(patched(patch));
    const has = (patch, re) => assert.ok(shapes(patch).some((m) => re.test(m)), String(re));
    const item = (r) => r.product.productDetail.item;
    const skus = (r) => r.product.productDetail.skuList;
    has((r) => { item(r).longImages = [img('x')]; }, /standard \/ long image fields/);
    has((r) => { item(r).standardImages = [img('x')]; }, /standard \/ long image fields/);
    has((r) => { r.sizeTable.sizeTableConfig = { one: 1 }; }, /size table configuration/);
    has((r) => { item(r).brandInfo = { id: 1 }; }, /has a brand/);
    has((r) => { item(r).instructionImages = [img('x')]; }, /carries instructionImages/);
    has((r) => { item(r).o2oShowShopAddress = true; }, /carries o2oShowShopAddress/);
    for (const flag of ['imageBindSpu', 'imagesDesc', 'logisticsPlanId']) has((r) => { item(r).isGeneralSettings[flag] = false; }, /binds images, descriptions or the logistics plan/);
    has((r) => { Object.assign(item(r), { mainSpecEnable: 1, mainSpecId: id24('x', 1) }); }, /main spec is set but not among the variants/);
    has((r) => { Object.assign(item(r), { mainSpecEnable: 1, mainSpecId: '' }); }, /main spec is set but not among the variants/);
    has((r) => { Object.assign(item(r), { mainSpecEnable: 1, mainSpecId: id24('v', 1), variantIds: 'x' }); }, /main spec is set but not among the variants/);
    assert.deepEqual(shapes((r) => Object.assign(item(r), { mainSpecEnable: 1, mainSpecId: id24('v', 1) })), [], 'a main spec among the variants is fine');
    has((r) => { r.product.productDetail.skuList = [skus(r)[0]]; skus(r)[0].ipq = 3; }, /multi-pack/);
    has((r) => { skus(r)[0].deliveryTime.type = 1; }, /delivery time is not the relative/);
    has((r) => { delete skus(r)[0].deliveryTime.time; }, /delivery time is not the relative/);
    assert.deepEqual(shapes((r) => { item(r).instructionImages = []; item(r).o2oShowShopAddress = false; }), [], 'the empty values the renders carry are fine');
});

test('the rules read from the render: a zero or non-number limit falls back (title) or is not checked (short title), a limit of 1 is a limit, a pattern that does not compile is a changed answer', () => {
    const title = (patch) => titleRule(patched((r) => { patch(r.product.productTitle.titleRuleConfig); }));
    assert.deepEqual([title((c) => { c.minLengthLimit = 0; }).min, title((c) => { c.maxLengthLimit = 0; }).max], [16, 60]);
    assert.deepEqual([title((c) => { c.minLengthLimit = '5'; }).min, title((c) => { c.maxLengthLimit = '5'; }).max], [16, 60]);
    assert.deepEqual([title((c) => { c.minLengthLimit = 1; }).min, title((c) => { c.maxLengthLimit = 1; }).max], [1, 1]);
    const short = (patch) => shortTitleRule(patched((r) => { patch(r.product.productTitle.itemShortTitle); }));
    assert.deepEqual([short((c) => { c.minLengthLimit = 0; }).min, short((c) => { c.maxLengthLimit = 0; }).max], [null, null]);
    assert.deepEqual([short((c) => { c.minLengthLimit = '5'; }).min, short((c) => { c.maxLengthLimit = '5'; }).max], [null, null]);
    assert.deepEqual([short((c) => { c.minLengthLimit = 1; }).min, short((c) => { c.maxLengthLimit = 1; }).max], [1, 1]);
    assert.throws(() => title((c) => { c.pattern = '(['; }), (e) => mismatch(e) && /pattern does not compile/.test(e.message));
    assert.throws(() => short((c) => { c.shortTitleValidRegex = '(['; }), mismatch);
    assert.equal(title((c) => { c.pattern = ''; }).regex, null, 'no pattern, nothing to match');
});

test('the title, short title and price edges: exactly the minimum and the maximum are allowed, one over or under is not; a forbidden character at the very start is found; a bad price names its form', () => {
    const t = titleRule(renderOfMain());
    assert.equal(checkTitle('短'.repeat(8), t), '短'.repeat(8), 'exactly 16 weighted');
    assert.throws(() => checkTitle('短'.repeat(7), t), usage);
    assert.throws(() => checkTitle(`<${TITLE}`, t), (e) => usage(e) && /商品标题不能包含特殊表情/.test(e.message), 'a forbidden character at the start (the pattern keeps no state)');
    assert.throws(() => checkTitle(undefined, t), (e) => usage(e) && /请输入商品标题/.test(e.message));
    const s = shortTitleRule(renderOfMain());
    assert.equal(checkShortTitle('短'.repeat(6), s).length, 6, 'exactly 12 weighted');
    assert.equal(checkShortTitle('短'.repeat(12), s).length, 12, 'exactly 24 weighted');
    assert.throws(() => checkShortTitle('短'.repeat(5), s), usage);
    assert.throws(() => checkShortTitle('短'.repeat(13), s), usage);
    assert.throws(() => checkShortTitle(`<${SHORT}`, s), (e) => usage(e) && /仅支持汉字/.test(e.message));
    assert.throws(() => checkShortTitle(undefined, s), (e) => usage(e) && /needs a text/.test(e.message));
    const limits = priceLimits(renderOfMain());
    assert.equal(checkPrice('100000', limits), 10000000, 'exactly the maximum');
    assert.throws(() => checkPrice('100000.01', limits), usage);
    assert.throws(() => checkPrice('abc', limits), (e) => usage(e) && /元 with at most two decimals/.test(e.message));
    assert.throws(() => checkPrice('', limits), (e) => usage(e) && /元 with at most two decimals/.test(e.message));
    assert.throws(() => checkPrice(undefined, limits), (e) => usage(e) && /元 with at most two decimals/.test(e.message));
    assert.equal(yuanToFen(undefined), null);
});

test('property attributes and variant ids: a multi-select property with no values is left out; a variant value found only among the group leaves gets that id; one found nowhere gets none', () => {
    const d = bodyOf((r) => {
        r.product.productDetail.item.properties[1].propertyValueList = [];
        r.category.categoryPropertyInfo.propertyGroupMap = { g1: { values: [{ leafValues: [{ name: '绿', valueId: 'GV-green' }] }] } };
        r.product.productDetail.skuList[0].skuVariantInfos[0].variantValue = '绿';
        r.product.productDetail.skuList[1].skuVariantInfos[0].variantValue = '紫';
    });
    assert.deepEqual(d.attributes.map((a) => a.attributeId), ['P-material'], 'the empty multi-select property is not sent');
    assert.equal(d.skuData[0].variants[0].attributeValueId, 'GV-green');
    assert.equal('attributeValueId' in d.skuData[1].variants[0], false);
    const single = bodyOf((r) => { r.product.productDetail.item.properties[0].propertyValueList = [{ value: '' }]; });
    assert.deepEqual(single.attributes.map((a) => a.attributeId), ['P-style'], 'a single-select property without a value is not sent');
});

test('stock numbers and row numbers: a SKU without a stock number sends 0; a SKU without a row number is numbered from 1 in its place (create, edit and the read)', () => {
    const strip = (r) => { for (const s of r.product.productDetail.skuList) { delete s.rowNumber; delete s.baseStockInfos[0].stock; } };
    const d = bodyOf(strip);
    assert.deepEqual(d.skuData.map((s) => [s.rowNumber, s.stock, s.stockChange]), [[1, 0, 0], [2, 0, 0]]);
    assert.deepEqual(readItemRender(patched(strip)).skus.map((s) => [s.rowNumber, s.stock]), [[1, null], [2, null]]);
    const edit = clone(buildEditBody(patched(strip, { channels: channelState() }, id24('n', 1)), id24('n', 1), {}).body.itemData[0]);
    assert.deepEqual(edit.skuData.map((s) => [s.rowNumber, s.stock, s.stockChange]), [[1, 0, 0], [2, 0, 0]]);
});

test('the main spec: an item with one sends mainSpecEnable 1 and its id, one without sends 2 and none (create and edit)', () => {
    const withSpec = (r) => { Object.assign(r.product.productDetail.item, { mainSpecEnable: 1, mainSpecId: id24('v', 1) }); };
    const a = bodyOf(withSpec);
    assert.deepEqual([a.mainSpecEnable, a.mainSpecId], [1, id24('v', 1)]);
    const b = bodyOf(() => {});
    assert.deepEqual([b.mainSpecEnable, 'mainSpecId' in b], [2, false]);
    const edit = (patch) => clone(buildEditBody(patched(patch, { channels: channelState() }, id24('n', 1)), id24('n', 1), {}).body.itemData[0]);
    const c = edit(() => {});   // the simulator's channel item has a main spec
    assert.deepEqual([c.mainSpecEnable, c.mainSpecId], [1, id24('v', 1)]);
    const d = edit((r) => { r.product.productDetail.item.mainSpecEnable = 0; });
    assert.deepEqual([d.mainSpecEnable, 'mainSpecId' in d], [2, false]);
});

test('the edit form, the page\'s constants by hand: the category is the leaf, the settings and size-table types are the page\'s, the order of the keys is the page\'s', () => {
    const d = clone(buildEditBody(renderOfMain({ channels: channelState() }, id24('n', 1)), id24('n', 1), {}).body.itemData[0]);
    assert.deepEqual(Object.keys(d), [
        'itemId', 'sourceId', 'isChannel', 'categoryId', 'isGeneralSettings', 'recommendBrandId', 'name', 'itemShortTitle', 'nutritionFacts', 'attributes', 'articleNo', 'shippingTemplateId', 'shippingGrossWeight',
        'logisticsPlanId', 'stockType', 'qualifications', 'usePlayback', 'deliveryMode', 'freeReturn', 'sizeTableType', 'recommendSizeTableType', 'modelTryOnSizeTableType', 'variantIds', 'mainSpecEnable',
        'mainSpecId', 'skuData', 'source', 'enableMultiWarehouse', 'channelItemCustomFields', 'images', 'imageDescriptions',
    ]);
    assert.equal(d.categoryId, id24('c', 2), 'the leaf of the category path');
    assert.deepEqual(d.isGeneralSettings, { deliveryTime: true, whcode: true, imageBindSpu: true, imagesDesc: true, imagesDescV2: false, logisticsPlanId: true });
    assert.deepEqual([d.sizeTableType, d.recommendSizeTableType, d.modelTryOnSizeTableType, d.source, d.enableMultiWarehouse, d.recommendBrandId, d.nutritionFacts, d.qualifications], [1, 1, 1, 2, false, '-1', null, []]);
    assert.deepEqual([d.shippingGrossWeight, d.stockType, d.usePlayback, d.deliveryMode, d.freeReturn], [0, 1, 0, 0, 1]);
});

test('the form facts: the fulfilment ids read in the page\'s order, from the first SKU', () => {
    assert.deepEqual(formFacts(renderOfMain()).fulfilment, ['ART-001', id24('t', 1), id24('l', 1), 1, 0, 0]);
    const one = patched((r) => { r.product.productDetail.skuList = [r.product.productDetail.skuList[0]]; });
    assert.deepEqual(formFacts(one).fulfilment, ['ART-001', id24('t', 1), id24('l', 1), 1, 0, 0]);
});

test('readItemRender, the edges: a SKU without a proper id, stock in two warehouses, the channel limit, the buyable flag', () => {
    assert.throws(() => readItemRender(patched((r) => { r.product.productDetail.skuList[0].skuId = 'x'; })), (e) => mismatch(e) && /SKU 0 has no id/.test(e.message));
    const two = readItemRender(patched((r) => { r.product.productDetail.skuList[0].baseStockInfos.push({ stock: 5, mainStock: 5 }); }));
    assert.deepEqual([two.skus[0].stock, two.skus[0].mainStock, two.skus[1].stock], [null, null, 100]);
    assert.equal(readItemRender(patched((r) => { r.product.productDetail.item.reachChannelItemCountLimit = true; })).reachChannelItemCountLimit, true);
    assert.equal(readItemRender(renderOfMain()).reachChannelItemCountLimit, false);
    const r = readItemRender(patched((x) => { x.product.productDetail.skuList[0].buyable = false; x.product.productDetail.skuList[1].available = false; }));
    assert.deepEqual(r.skus.map((s) => [s.buyable, s.available]), [[false, true], [true, false]]);
});

test('the task, the edges: its id and its refusals are read exactly — a code 301 needs its words, a word needs its code; a task id is a positive number or a safe text', () => {
    assert.deepEqual([readItemTask(taskData({ id: 'T1', status: 3 })).id, readItemTask(taskData({ status: 3 })).id], ['T1', null]);
    assert.deepEqual([taskIdOf({ taskId: 0 }), taskIdOf({ taskId: -3 }), taskIdOf({ taskId: 1 }), taskIdOf({ taskId: 1.5 })], [null, null, '1', null]);
    const verdict = (task) => itemTaskVerdict({ task: readItemTask(taskData({ id: 'T1', status: 3, ...task })), settled: true, polls: 1 });
    assert.equal(verdict({ result: { code: 301 } }).refused, null, 'a code without words is not a refusal');
    assert.deepEqual(verdict({ result: { code: 301 } }).notes.filter((n) => /result carries code/.test(n)), [], 'and says nothing more about the code: 301 is one the page knows');
    assert.equal(verdict({ result: { code: 5, msg: '提示' } }).refused, null, 'words with another code are not a refusal');
    assert.match(verdict({ result: { code: 301, msg: '提示' } }).refused, /the platform refused: 提示/);
    assert.deepEqual(verdict({}).itemId, null);
    try { readItemTask(taskData({ id: 'T1', status: 3 }, { success: false, code: 500, msg: '任务不存在' })); assert.fail('should throw'); } catch (e) { assert.equal(e.responseReceived, true); assert.equal(e.platformStated, true); }
});

test('itemTaskVerdict: the ids a task names are kept in every branch — a timeout, a refusal with its code, a refusal with failData and a clean finish; a create that made several says so, an edit does not', () => {
    const ids = [id24('n', 1), id24('n', 2)];
    const named = (task, create = true) => itemTaskVerdict({ task: readItemTask(taskData({ id: 'T1', ...task })), settled: true, polls: 1 }, { create });
    const extra = (itemIds, failData = []) => ({ extraJson: JSON.stringify({ itemIds, failData }) });
    const SEVERAL = new RegExp(`the task names 2 item ids \\(${ids[0]}, ${ids[1]}\\): the first is read back, as the page does — the others are not looked at, and each is a channel item that was made: delete the ones that are not wanted`);
    const branches = {
        'a timeout': { status: 4, result: extra(ids) },
        'a refusal with its code': { status: 3, result: { code: 301, msg: '商品标题重复', ...extra(ids) } },
        'a refusal with failData': { status: 3, result: extra(ids, [{ name: 'other', message: '标题含违禁词' }]) },
        'a clean finish': { status: 3, result: extra(ids) },
    };
    for (const [why, task] of Object.entries(branches)) {
        const v = named(task);
        assert.deepEqual([v.itemId, v.itemIds], [ids[0], ids], `${why}: the first is the one read back, all are kept`);
        assert.equal(v.notes.filter((n) => SEVERAL.test(n)).length, 1, `${why}: the several-items note is there once`);
        const edit = named(task, false);
        assert.deepEqual([edit.itemId, edit.itemIds], [ids[0], ids], `${why}: an edit keeps them too`);
        assert.equal(edit.notes.some((n) => SEVERAL.test(n)), false, `${why}: but an edit makes no new item to delete`);
        // one id is the ordinary case: no note about several
        const one = named({ ...task, result: { ...task.result, ...extra([ids[0]], branches[why].result.extraJson ? JSON.parse(branches[why].result.extraJson).failData : []) } });
        assert.deepEqual([one.itemId, one.itemIds], [ids[0], [ids[0]]], why);
        assert.equal(one.notes.some((n) => /the task names \d+ item ids/.test(n)), false, `${why}: one id, one item`);
    }
    // none named: no id, and nothing invented
    for (const task of [{ status: 4 }, { status: 3, result: { code: 301, msg: '提示' } }]) assert.deepEqual([named(task).itemId, named(task).itemIds], [null, []]);
});

test('the registry\'s check, the edges: a body without a short title is fine, a category id must be there, a title is bounded, a stock of 0 is a stock; an edit refuses a SKU that is no object, a flag that is no flag, a bad stock', () => {
    const create = (patch) => { const b = goodCreate(); patch(b.itemData[0]); return channelCreateProblem(b); };
    assert.equal(create((d) => { delete d.itemShortTitle; }), null, 'a main item without a short title');
    assert.match(create((d) => { d.categoryId = ''; }) ?? '', /categoryId must be the category/);
    assert.match(create((d) => { d.categoryId = 0; }) ?? '', /categoryId must be the category/);
    assert.equal(create((d) => { d.categoryId = 12; }), null, 'a numeric category id');
    assert.equal(create((d) => { d.name = '字'.repeat(200); }), null, '200 characters is the bound, not over it');
    assert.match(create((d) => { d.name = '字'.repeat(201); }) ?? '', /longer than any title/);
    assert.match(create((d) => { d.itemShortTitle = '字'.repeat(201); }) ?? '', /longer than any title/);
    assert.equal(create((d) => { for (const s of d.skuData) { s.stock = 0; s.stockChange = 0; } }), null, 'a stock of 0 is a stock');
    assert.match(create((d) => { d.skuData[0].stock = -1; d.skuData[0].stockChange = -1; }) ?? '', /same whole number, 0 or more/);
    const edit = (patch) => { const b = goodEdit(); patch(b.itemData[0]); return channelEditProblem(b); };
    assert.match(edit((d) => { d.skuData[0] = null; }) ?? '', /skuData\[0\] must be an object/);
    assert.match(edit((d) => { d.skuData[0].available = 'yes'; }) ?? '', /available must be true or false/);
    for (const stock of [-1, 1.5, '3']) assert.match(edit((d) => { d.skuData[0].stock = stock; }) ?? '', /stock must be a whole number, 0 or more/, String(stock));
    assert.equal(edit((d) => { d.skuData[0].stock = 0; }), null, 'a stock of 0 is a stock');
    assert.match(edit((d) => { delete d.skuData[0].price; }) ?? '', /price must be an object/);
});

// ════════ edges the command-layer mutation run found untested ════════

/** A command run on a simulated platform whose handler is wrapped: `wrap(request, platform)` returns an answer to use instead, or undefined to let the simulator answer. */
const runWrapped = async (opts, cfg, wrap) => {
    const p = platform(cfg);
    const h = harness((r) => wrap(r, p) ?? p.handler(r));
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
};

test('execute (create): the bodies the preview shows carry the page\'s options and publishMode; a --read-current that is refused or blocked says no more than that', async () => {
    const a = await run(create({ title: NEW_TITLE }), {});
    assert.deepEqual(a.it.request.body.options, { asyncExec: true, withChild: true, retrieveResult: true });
    assert.equal(a.it.request.body.publishMode, 1);
    const u = await run(update({ title: NEW_TITLE }), {});
    assert.deepEqual(u.it.request.body.itemOptions, { asyncExec: true, withChild: true, retrieveResult: true });
    assert.deepEqual(u.r.change, { title: NEW_TITLE });
    assert.deepEqual((await run(update({ 'short-title': NEW_SHORT }), {})).r.change, { shortTitle: NEW_SHORT });
    assert.deepEqual((await run(update({ 'sku-price': [`${SKU1}:19.9`] }), {})).r.change, { skuPrices: [{ skuId: SKU1, yuan: '19.90' }] });
    const gated = await run(create({ 'read-current': true }), { mains: [mainItem({ reachLimit: true })] });
    assert.equal('wouldSend' in gated.r.current, false, 'a main item the page refuses is not built');
    const brand = await run(create({ 'read-current': true }), { mains: [mainItem({ item: { brandId: 9 } })] });
    assert.equal('wouldSend' in brand.r.current, false, 'a shape this tool does not build is not built');
    const channelGated = await run(update({ title: NEW_TITLE, 'read-current': true }), { channels: [{ ...channelState()[0], item: { groupChatChannelItem: true } }] });
    assert.deepEqual([channelGated.r.current.blocked.length, 'wouldSend' in channelGated.r.current], [1, false]);
    const channelUnsupported = await run(update({ title: NEW_TITLE, 'read-current': true }), { channels: [{ ...channelState()[0], item: { lockInfoList: [{ lockField: 'PRICE' }] } }] });
    assert.deepEqual([channelUnsupported.r.current.unsupported.length > 0, 'wouldSend' in channelUnsupported.r.current], [true, false]);
    const unknownSku = await run(update({ 'sku-price': [`${id24('x', 1)}:5`], 'read-current': true }), { channels: channelState() });
    assert.match(unknownSku.r.current.adjustmentProblem, /neither a SKU of this channel item nor the main SKU of one/);
    assert.equal('wouldSend' in unknownSku.r.current, false);
});

test('an unknown action is named as such; the create\'s channel list is read a hundred rows at a time', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ action: 'drop', 'main-item': MAIN, 'item-id': id24('n', 1) }, h.ctx), (e) => usage(e) && /--action must be create, update or delete/.test(e.message));
    const { h: seen } = await run(create({ execute: true }), {});
    assert.equal(seen.seen.find((s) => s.pathname === PATHS.list).body.page_size, 100);
});

test('a title the render\'s own rule cannot be read for is a changed answer, not a conflict: the run stops before sending with the reason', async () => {
    const bad = platform();
    const h = harness((r) => {
        const out = bad.handler(r);
        if (r.pathname === PATHS.render) {
            const data = JSON.parse(out.data);
            data.product.productTitle.titleRuleConfig.pattern = '([';
            return { ...out, data: JSON.stringify(data) };
        }
        return out;
    });
    const out = await cmd.run(create({ title: NEW_TITLE, execute: true }), h.ctx);
    assert.equal(out.result.items[0].outcome, 'FAILED');
    assert.equal(out.result.items[0].notSent, true);
    assert.match(out.result.items[0].detail, /pattern does not compile/);
    assert.equal(bad.st.writes.length, 0);
});

test('the task\'s status cannot be read: the platform\'s own words or a changed answer are a missing piece of evidence (the item found by the list is the evidence); a lost connection ends the read-back', async () => {
    const words = await runWrapped(create({ execute: true }), { noItemIds: false }, (r) => (r.pathname === PATHS.task ? { code: 500, success: false, msg: '任务服务繁忙' } : undefined));
    assert.equal(words.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(words.it.readBack.notes.join(' '), /the task's status could not be read \(.*任务服务繁忙.*\): the item below is the evidence/);
    assert.match(words.it.readBack.notes.join(' '), /found as the one new channel item/);
    assert.equal(words.it.targetId, NEW_ID);
    const changed = await runWrapped(create({ execute: true }), {}, (r) => (r.pathname === PATHS.task ? { code: 0, success: true, msg: '成功', data: { task: 'not an object' } } : undefined));
    assert.match(changed.it.readBack.notes.join(' '), /the task's status could not be read/);
    const lost = await runWrapped(create({ execute: true }), {}, (r) => { if (r.pathname === PATHS.task) throw new Error('connection reset'); return undefined; });
    assert.equal(lost.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(lost.it.detail, /the read-back failed \(.*connection reset/);
    assert.equal(writesOf(lost.st).length, 1, 'a lost read is never answered with a second write');
});

test('the new item\'s render cannot be read for another reason than not being there yet (a lost connection) → the read-back failed, said so; the list difference with the task\'s id and without it', async () => {
    const lost = await runWrapped(create({ execute: true }), {}, (r, p) => {
        if (r.pathname === PATHS.render && p.st.channels.length && JSON.parse(r.body.data).itemId === p.st.channels[0].itemId) throw new Error('connection reset');
        return undefined;
    });
    assert.equal(lost.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(lost.it.detail, /the read-back failed \(.*connection reset/);
    // the write was sent: the id the task named, the task id and the way back stay on the row although the read-back failed
    assert.equal(lost.it.targetId, NEW_ID, 'the item the task named is not lost with the read');
    assert.match(lost.it.undo, new RegExp(`channel-item --action delete --item-id ${NEW_ID} --execute`));
    assert.deepEqual([lost.it.readBack.info.taskId, typeof lost.it.readBack.info.taskId], ['T1', 'string']);
    // two new items of the main item, the task names none: they cannot be told apart
    const two = await run(create({ execute: true }), { duplicateOnCreate: true, noItemIds: true });
    assert.equal(two.it.targetId ?? null, null);
    assert.match(two.it.readBack.notes.join(' '), /2 new channel items of this main item appeared \(.*\) and the task named none: the new one cannot be told from the others — each is a channel item that was made: delete the ones that are not wanted/);
    assert.ok(two.st.channels.every((c) => two.it.readBack.notes.join(' ').includes(c.itemId)), 'every id is told');
    assert.equal(two.it.readBack.notes.some((n) => /no new channel item of this main item is listed/.test(n)), false, 'two were found: that is not "none"');
    // the task names an item the list does not show yet: said, not hidden
    const lag = await run(create({ execute: true }), { listLag: 100000 });
    assert.match(lag.it.readBack.notes.join(' '), /not \(yet\) among the main item's new channel items in the list \(the list lags about a minute behind a write: an empty or short answer soon after a send does not prove the item was not made/);
    assert.equal(lag.it.targetId, NEW_ID);
});

test('the channel list is read whole or not at all: a list without the total, or one that says more rows than it gave, stops the run before anything is sent', async () => {
    const noTotal = await runWrapped(create({ execute: true }), {}, (r) => (r.pathname === PATHS.list && r.body.search_filter.is_channel ? { code: 0, success: true, msg: '成功', data: {} } : undefined));
    assert.deepEqual([noTotal.it.outcome, noTotal.it.notSent], ['FAILED', true]);
    assert.match(noTotal.it.detail, /not sent: the current state could not be read/);
    const short = await runWrapped(create({ execute: true }), { channels: channelState() }, (r, p) => {
        if (r.pathname === PATHS.list && r.body.search_filter.is_channel && !r.body.search_filter.item_ids) {
            const out = p.handler(r);
            return { ...out, data: { ...out.data, total: 5 } };
        }
        return undefined;
    });
    assert.deepEqual([short.it.outcome, short.st.writes.length], ['FAILED', 0]);
    assert.match(short.it.detail, /could not be read completely/);
});

test('execute (update): the lagging read-back waits the settle\'s two seconds between reads', async () => {
    const { h } = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), ignoreWrite: true });
    assert.deepEqual(h.sleeps.filter((ms) => ms === 2000), [2000, 2000, 2000]);
});

// ════════ edges the second mutation run found untested ════════

test('a render of one SKU is a render (parse, create form, edit form); the first SKU\'s logistics plan is the item\'s', () => {
    const oneSku = (r) => { r.product.productDetail.skuList = [r.product.productDetail.skuList[0]]; };
    assert.equal(parseRender(patched(oneSku)).product.productDetail.skuList.length, 1);
    const create = bodyOf(oneSku);
    assert.deepEqual([create.skuData.length, create.logisticsPlanId], [1, id24('l', 1)]);
    const edit = clone(buildEditBody(patched(oneSku, { channels: channelState() }, id24('n', 1)), id24('n', 1), {}).body.itemData[0]);
    assert.deepEqual([edit.skuData.length, edit.logisticsPlanId], [1, id24('l', 1)]);
    assert.equal(formFacts(patched(oneSku)).skus.length, 1);
});

test('unsupportedShapes, each flag on its own: an automatic off-shelf switch or time, a presale / gift / union SKU, a market price of one 分', () => {
    const shapes = (patch) => unsupportedShapes(patched(patch));
    const has = (patch, re) => assert.ok(shapes(patch).some((m) => re.test(m)), String(re));
    has((r) => { r.product.productDetail.item.isAutoOffShelf = true; }, /automatic off-shelf/);
    has((r) => { r.product.productDetail.item.autoOffShelfTime = 1790000000; }, /automatic off-shelf/);
    for (const flag of ['isPresale', 'isGift', 'isUnion']) has((r) => { r.product.productDetail.skuList[1][flag] = true; }, /presale, gift or union SKU/);
    has((r) => { r.product.productDetail.skuList[0].basePriceInfo.originalPrice = 1; }, /market price/);
    assert.equal(shapes((r) => { r.product.productDetail.skuList[0].basePriceInfo.originalPrice = 0; }).some((m) => /market price/.test(m)), false);
});

test('the form\'s fallbacks and single values: a multi-select property with ONE value is sent; stock mode and playback come from the item, with the page\'s defaults when it has none', () => {
    const one = bodyOf((r) => { r.product.productDetail.item.properties[1].propertyValueList = [{ value: '休闲', valueId: 'V-casual' }]; });
    assert.deepEqual(one.attributes[1].attributeValueList, [{ attributeValue: '休闲', attributeValueId: 'V-casual' }]);
    const bare = bodyOf((r) => { delete r.product.productDetail.item.stockType; delete r.product.productDetail.item.usePlayback; });
    assert.deepEqual([bare.stockType, bare.usePlayback], [1, 0]);
    const playing = bodyOf((r) => { r.product.productDetail.item.usePlayback = 1; });
    assert.equal(playing.usePlayback, 1);
    const edit = (patch) => clone(buildEditBody(patched(patch, { channels: channelState() }, id24('n', 1)), id24('n', 1), {}).body.itemData[0]);
    assert.deepEqual([edit((r) => { delete r.product.productDetail.item.stockType; delete r.product.productDetail.item.usePlayback; }).stockType, edit((r) => { delete r.product.productDetail.item.usePlayback; }).usePlayback], [1, 0]);
    assert.equal(edit((r) => { r.product.productDetail.item.usePlayback = 1; }).usePlayback, 1);
});

test('the edit keeps the tokens a channel item already has once each: a changed field whose token is already there does not add it again', () => {
    const tokens = (customFields, adjust) => buildEditBody(renderOfMain({ channels: [{ ...channelState()[0], customFields }] }, id24('n', 1)), id24('n', 1), adjust).customFields;
    assert.deepEqual(tokens(['TITLE'], { title: NEW_TITLE }), ['TITLE']);
    assert.deepEqual(tokens(['SHORT_TITLE'], { shortTitle: NEW_SHORT }), ['SHORT_TITLE']);
    assert.deepEqual(tokens(['PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX'], { prices: [{ skuId: id24('k', 1), fen: 100 }] }), ['PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']);
    assert.deepEqual(tokens(['TITLE', 'SHORT_TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX'], { title: NEW_TITLE, shortTitle: NEW_SHORT, prices: [{ skuId: id24('k', 1), fen: 100 }] }), ['TITLE', 'SHORT_TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']);
});

test('the read: the category of a form is the leaf of its path; a market price is read as it is and zero as none; the task statuses have the page\'s names; a verdict is a create\'s unless told otherwise', () => {
    assert.equal(formFacts(renderOfMain()).category, id24('c', 2));
    assert.deepEqual(readItemRender(patched((r) => { r.product.productDetail.skuList[0].basePriceInfo.originalPrice = 5000; })).skus.map((s) => s.originalPrice), [5000, null]);
    assert.deepEqual(readItemRender(patched((r) => { r.product.productDetail.skuList[0].basePriceInfo.originalPrice = 0; })).skus.map((s) => s.originalPrice), [null, null]);
    assert.deepEqual([1, 2, 3, 4, 5].map((status) => readItemTask(taskData({ id: 'T1', status })).statusName), ['INIT', 'RUNNING', 'FINISHED', 'TIMEOUT', 'EXCEPTION']);
    const finished = { task: readItemTask(taskData({ id: 'T1', status: 3 })), settled: true, polls: 1 };
    assert.match(itemTaskVerdict(finished).notes[0], /names no item id/, 'the default is a create');
    assert.deepEqual(itemTaskVerdict(finished, { create: false }).notes, []);
});

test('the registry\'s check refuses what is not an object, an item list that is empty or no list, and lets a price of one 分 through (the render\'s own limit is the command\'s to hold)', () => {
    for (const body of [null, [], 'x', 5]) {
        assert.match(channelCreateProblem(body) ?? '', /the body must be an object/, JSON.stringify(body));
        assert.match(channelEditProblem(body) ?? '', /the body must be an object/, JSON.stringify(body));
    }
    const create = goodCreate();
    create.itemData[0] = 5;
    assert.match(channelCreateProblem(create) ?? '', /itemData\[0\] must be an object/);
    const edit = goodEdit();
    edit.itemData[0].skuData = [];
    assert.match(channelEditProblem(edit) ?? '', /skuData must list the SKUs/);
    edit.itemData[0].skuData = 'x';
    assert.match(channelEditProblem(edit) ?? '', /skuData must list the SKUs/);
    const cheap = goodCreate();
    cheap.itemData[0].skuData[0].price.price = 1;
    assert.equal(channelCreateProblem(cheap), null);
    const cheapEdit = goodEdit();
    cheapEdit.itemData[0].skuData[0].price.price = 1;
    assert.equal(channelEditProblem(cheapEdit), null);
});

// ════════ what the independent review found ════════

test('tokens this tool does not carry: an edit would hand those fields back to the main item (the server learns of a 恢复同步 only from a token that disappears), so such an item is not edited; a group is read by its first token, so a group that is not whole is not carried either', () => {
    assert.deepEqual(customTokenProblems([]), []);
    assert.deepEqual(customTokenProblems(['TITLE', 'SHORT_TITLE', 'PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX']), []);
    assert.deepEqual(customTokenProblems(null), []);
    assert.match(customTokenProblems(['MAIN_IMAGE', 'TRANSPARENT_IMAGE', 'ERP_CODE', 'TITLE'])[0], /customised fields this tool does not carry \(MAIN_IMAGE, TRANSPARENT_IMAGE, ERP_CODE\).*恢复同步/);
    assert.match(customTokenProblems(['PRICE'])[0], /price tokens are not a whole group \(PRICE without ORIGIN_PRICE, INCLUDE_TAX\)/);
    assert.match(customTokenProblems(['ORIGIN_PRICE', 'INCLUDE_TAX'])[0], /price tokens are not a whole group/);
    const ch = (customFields) => ({ channels: [{ ...channelState()[0], customFields }] });
    // the pure builder refuses (it must not be possible to build the body that drops them)
    assert.throws(() => buildEditBody(renderOfMain(ch(['MAIN_IMAGE', 'TITLE']), id24('n', 1)), id24('n', 1), { title: NEW_TITLE }), (e) => usage(e) && /does not carry \(MAIN_IMAGE\)/.test(e.message));
    assert.throws(() => buildEditBody(renderOfMain(ch(['PRICE']), id24('n', 1)), id24('n', 1), { title: NEW_TITLE }), (e) => usage(e) && /not a whole group/.test(e.message));
    // and the item is named as one this tool does not edit
    const read = readItemRender(renderOfMain(ch(['MAIN_IMAGE', 'TITLE']), id24('n', 1)));
    assert.match(checkChannelItem(read, id24('n', 1)).unsupported.join(' '), /does not carry \(MAIN_IMAGE\)/);
    assert.deepEqual(checkChannelItem(readItemRender(renderOfMain(ch(['TITLE']), id24('n', 1))), id24('n', 1)).unsupported, []);
});

test('execute (update): a channel item with customised fields this tool does not carry is refused before sending (STATE_CONFLICT) and nothing is sent; --read-current says so', async () => {
    const channels = [{ ...channelState()[0], customFields: ['MAIN_IMAGE', 'TRANSPARENT_IMAGE', 'TITLE'] }];
    const x = await run(update({ title: NEW_TITLE, execute: true }), { channels });
    assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(x.it.detail, /this tool does not build that item.*customised fields this tool does not carry \(MAIN_IMAGE, TRANSPARENT_IMAGE\)/);
    const rc = await run(update({ title: NEW_TITLE, 'read-current': true }), { channels });
    assert.match(rc.r.current.unsupported.join(' '), /customised fields this tool does not carry/);
    assert.equal('wouldSend' in rc.r.current, false);
});

test('the edit page\'s own gates: the shop\'s refusals and a frozen channel item stop an edit before anything is sent (checkSeller, checkEditPermission); the create-only limits do not', async () => {
    const edit = async (cfg, item = {}) => run(update({ title: NEW_TITLE, execute: true }), { channels: [{ ...channelState()[0], item }], ...cfg });
    const frozenShop = await edit({ seller: { sellerFreeze: true } });
    assert.deepEqual([frozenShop.it.outcome, frozenShop.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(frozenShop.it.detail, /the page would refuse: 您的店铺被冻结/);
    const violation = await edit({ seller: { forbidPublish: true } });
    assert.match(violation.it.detail, /因存在店铺违规/);
    const closing = await edit({ seller: { sellerStatus: 300 } });
    assert.match(closing.it.detail, /关店流程/);
    const gray = await edit({ seller: { gray: { enableChannelItemSync: false, disableSkuImagesAndDesc: true } } });
    assert.match(gray.it.detail, /渠道商品2\.0灰度/);
    const itemFrozen = await edit({}, { itemFreeze: true });
    assert.match(itemFrozen.it.detail, /商品被禁售，不允许编辑/);
    assert.equal(itemFrozen.st.writes.length, 0);
    // the limits on CREATING do not stop an edit
    const limits = await edit({ seller: { reachTotalCreateCountLimit: true, reachDailyCreateCountLimit: true } });
    assert.deepEqual([limits.it.outcome === 'STATE_CONFLICT', limits.st.writes.length], [false, 1]);
    assert.deepEqual(editGates(renderOfMain({ channels: channelState() }, id24('n', 1))), []);
    const rc = await run(update({ title: NEW_TITLE, 'read-current': true }), { channels: channelState(), seller: { sellerFreeze: true } });
    assert.match(rc.r.current.blocked[0], /您的店铺被冻结/);
    assert.equal('wouldSend' in rc.r.current, false);
});

test('unsupportedShapes: values the form would invent are not sent — an unknown on-shelf flag, an unknown stock number, a render that carries errors', () => {
    const shapes = (patch) => unsupportedShapes(patched(patch));
    const has = (patch, re) => assert.ok(shapes(patch).some((m) => re.test(m)), String(re));
    has((r) => { delete r.product.productDetail.skuList[0].available; }, /no on-shelf flag/);
    has((r) => { r.product.productDetail.skuList[1].available = 'yes'; }, /no on-shelf flag/);
    has((r) => { delete r.product.productDetail.skuList[0].baseStockInfos[0].stock; }, /no stock number/);
    has((r) => { r.product.productDetail.skuList[0].baseStockInfos[0].stock = 1.5; }, /no stock number/);
    has((r) => { r.errors = [{ code: 50236 }, { errorCode: 30207 }, 'x']; }, /render carries errors \(50236, 30207, x\)/);
    has((r) => { r.errors = [{}]; }, /render carries errors \(\?\)/);
    assert.deepEqual(shapes((r) => { r.errors = []; }), []);
});

test('unsupportedShapes: a render without a field a gate or the copy reads is not built — an absent gate field reads as "no problem" in the page and is not guessed here; the dictionaries the ids come from must be there', () => {
    const shapes = (patch) => unsupportedShapes(patched(patch));
    assert.deepEqual(shapes(() => {}), [], 'the invented render carries every one of them');
    for (const k of ['auditStatusList', 'lockInfoList', 'itemFreeze', 'needSyncCategory', 'groupChatChannelItem', 'freeReturn', 'shippingTemplateId']) {
        const found = shapes((r) => { delete r.product.productDetail.item[k]; });
        assert.ok(found.some((m) => new RegExp(`the render carries no ${k}: the page's gate on it, or the form's copy of it, cannot be applied`).test(m)), k);
    }
    // a value of the wrong kind is not "absent": the gates already read it as a value (null / false / [] are the platform's "nothing")
    assert.deepEqual(shapes((r) => { r.product.productDetail.item.itemFreeze = false; r.product.productDetail.item.lockInfoList = []; }), []);
    const has = (patch, re) => assert.ok(shapes(patch).some((m) => re.test(m)), String(re));
    has((r) => { delete r.product.productDetail.item.properties; }, /no properties list \(item\.properties\)/);
    has((r) => { r.product.productDetail.item.properties = null; }, /no properties list/);
    for (const k of ['descProperties', 'saleProperties', 'propertyGroupMap']) has((r) => { delete r.category.categoryPropertyInfo[k]; }, /no property dictionary .*descProperties, saleProperties, propertyGroupMap.*without their ids/);
    has((r) => { delete r.category; }, /no property dictionary/);
    has((r) => { r.category.categoryPropertyInfo.propertyGroupMap = []; }, /no property dictionary/);
    has((r) => { delete r.product.productDetail.skuList[1].logisticsPlanId; }, /a SKU carries no logisticsPlanId/);
    has((r) => { r.product.productDetail.skuList[0].logisticsPlanId = ''; }, /a SKU carries no logisticsPlanId/);
});

test('fieldOffers: 导购短标题 is offered only to a shop whose gray enableItemShortTitle is on and that is not a supply seller; the price is withheld from a supply seller — each in the page\'s terms', () => {
    const offers = (patch) => fieldOffers(patched(patch));
    assert.deepEqual(offers(() => {}), { shortTitle: null, price: null }, 'the invented shop is offered both');
    // the gray off, missing or not exactly true: the page does not render the input
    for (const gray of [{ enableItemShortTitle: false }, {}, { enableItemShortTitle: 1 }, { enableItemShortTitle: 'true' }]) {
        const o = offers((r) => { r.seller.gray = { ...r.seller.gray, ...gray }; if (!('enableItemShortTitle' in gray)) delete r.seller.gray.enableItemShortTitle; });
        assert.match(o.shortTitle, /^导购短标题: the page does not offer it to this shop \(the gray enableItemShortTitle is not on, or the shop is a supply seller\), so it is not sent$/, JSON.stringify(gray));
        assert.equal(o.price, null, 'the gray has nothing to do with the price');
    }
    // a supply seller: no short title, and the price cell is disabled with the page's words
    const supply = offers((r) => { r.seller.supplySeller = true; });
    assert.match(supply.shortTitle, /^导购短标题: the page does not offer it/);
    assert.equal(supply.price, '频道商品暂不支持改价。(the page withholds the price from a supply seller)');
    for (const v of [false, undefined, null, 'true', 1]) assert.deepEqual(offers((r) => { r.seller.supplySeller = v; }), { shortTitle: null, price: null }, `supplySeller ${JSON.stringify(v)} is not a supply seller`);
    // a render that says nothing about the seller offers the price and withholds the short title (no gray is not a gray that is on)
    const bare = fieldOffers({ product: { productDetail: {} } });
    assert.deepEqual([bare.shortTitle === null, bare.price], [false, null]);
});

test('the fields the page does not offer this shop are not sent: --short-title without the gray, or --sku-price for a supply seller, is a conflict before anything is sent — in a create, an edit and --read-current', async () => {
    const noGray = { seller: { gray: { disableSkuImagesAndDesc: true, enableChannelItemSync: true, enableItemShortTitle: false } } };
    const supply = { seller: { supplySeller: true } };
    const c1 = await run(create({ 'short-title': NEW_SHORT, execute: true }), noGray);
    assert.deepEqual([c1.it.outcome, c1.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(c1.it.detail, /导购短标题: the page does not offer it to this shop/);
    const c2 = await run(create({ 'sku-price': [`${SKU1}:19.9`], execute: true }), supply);
    assert.deepEqual([c2.it.outcome, c2.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(c2.it.detail, /频道商品暂不支持改价。/);
    // what the shop is offered still goes: a title for a shop without the short title, a short title for a shop that is offered it
    const ok1 = await run(create({ title: NEW_TITLE, execute: true }), noGray);
    assert.equal(ok1.st.writes.length, 1);
    const ok2 = await run(create({ title: NEW_TITLE, 'short-title': NEW_SHORT, execute: true }), {});
    assert.equal(ok2.st.writes.length, 1);
    const e1 = await run(update({ 'short-title': NEW_SHORT, execute: true }), { channels: channelState(), ...noGray });
    assert.deepEqual([e1.it.outcome, e1.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(e1.it.detail, /导购短标题: the page does not offer it to this shop/);
    const e2 = await run(update({ 'sku-price': [`${SKU1}:30`], execute: true }), { channels: channelState(), ...supply });
    assert.deepEqual([e2.it.outcome, e2.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(e2.it.detail, /频道商品暂不支持改价。/);
    const rc = await run(update({ 'short-title': NEW_SHORT, 'read-current': true }), { channels: channelState(), ...noGray });
    assert.match(rc.r.current.adjustmentProblem, /导购短标题: the page does not offer it to this shop/);
    assert.equal('wouldSend' in rc.r.current, false);
});

test('execute (update): a refusal on an edit that DID take effect is not a failure — the row keeps the undo and the re-check; a refusal on an edit that changed nothing is FAILED with the platform\'s words', async () => {
    const applied = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), failData: [{ name: 'other', message: '标题含违禁词' }] });
    assert.deepEqual([applied.it.outcome, applied.out.exitCode, writesOf(applied.st).length], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(applied.it.readBack.notes.join(' '), /reported a refusal \(the task finished with failures — 标题含违禁词\), yet the item reads back changed: it is not called a failure/);
    assert.match(applied.it.undo, /channel-item --action update --item-id n0+1 --title '.*'/);
    assert.match(applied.it.recheck, /channel-items --item-id n0+1/);
    const toast = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), taskResult: { code: 301, msg: '商品标题重复' } });
    assert.equal(toast.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(toast.it.undo);
    const unchanged = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), ignoreWrite: true, failData: [{ name: 'other', message: '标题含违禁词' }] });
    assert.equal(unchanged.it.outcome, 'FAILED');
    assert.match(unchanged.it.detail, /refused the object: the task finished with failures — 标题含违禁词/);
    assert.equal('undo' in unchanged.it, false, 'nothing changed, nothing to put back');
    const timeout = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), taskStatus: 4 });
    assert.equal(timeout.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(timeout.it.readBack.notes.join(' '), /finished TIMEOUT — whether the item was changed is not known; it is not sent again/);
    assert.ok(timeout.it.undo, 'the edit did land: the way back is offered');
});

test('execute (update): the item cannot be read after the write — the platform\'s own words or a changed answer: accepted, not verified, with the refusal it reported kept as a note and the re-check offered; a lost connection ends the read-back', async () => {
    let written = false;
    const words = await runWrapped(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), failData: [{ name: 'other', message: '标题含违禁词' }] }, (r) => {
        if (r.pathname === PATHS.update) written = true;
        return written && r.pathname === PATHS.render ? { code: 500, success: false, msg: '服务繁忙' } : undefined;
    });
    assert.equal(words.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(words.it.readBack.notes.join(' '), /the item's render could not be read \(.*服务繁忙.*\): whether the edit was applied is not known/);
    assert.match(words.it.readBack.notes.join(' '), /reported a refusal \(the task finished with failures — 标题含违禁词\); with the item unreadable it is not known whether anything changed/);
    assert.equal(words.it.targetId, id24('n', 1));
    assert.ok(words.it.recheck);
    assert.equal(writesOf(words.st).length, 1);
    written = false;
    const lost = await runWrapped(update({ title: NEW_TITLE, execute: true }), { channels: channelState() }, (r) => {
        if (r.pathname === PATHS.update) written = true;
        if (written && r.pathname === PATHS.render) throw new Error('connection reset');
        return undefined;
    });
    assert.equal(lost.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(lost.it.detail, /the read-back failed \(.*connection reset/);
});

test('the hints: a title or name is quoted for a shell ($, backticks and quotes stay text); a short title that was added cannot be cleared by this tool and the hint says so; two --sku-price entries for one SKU are refused', async () => {
    assert.equal(shellQuote('a b'), "'a b'");
    assert.equal(shellQuote("it's $HOME `x`"), "'it'\\''s $HOME `x`'");
    assert.equal(shellQuote('中文'), "'中文'");
    // the old title with shell syntax in it comes back quoted
    const risky = [{ ...channelState()[0], name: "标题 $(rm -rf x) `y` it's 一二三四五六七八" }];
    const t = await run(update({ title: NEW_TITLE, execute: true }), { channels: risky });
    assert.match(t.it.undo, /--title '标题 \$\(rm -rf x\) `y` it'\\''s 一二三四五六七八'/);
    // a short title added where there was none
    const noShort = [{ ...channelState()[0], shortTitle: undefined }];
    const added = await run(update({ 'short-title': NEW_SHORT, execute: true }), { channels: noShort });
    assert.equal(added.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(added.it.undo, /^nothing this tool can put back\. The item had no short title before and this tool cannot clear one: that is done on the page\.$/);
    // with a price as well, the price comes back and the short title is told
    const both = await run(update({ 'short-title': NEW_SHORT, 'sku-price': [`${SKU1}:10`], execute: true }), { channels: noShort });
    assert.match(both.it.undo, new RegExp(`--sku-price ${id24('k', 1)}:29\\.90 --execute.*cannot clear one`));
    assert.doesNotMatch(both.it.undo, /--short-title/);
    // the channel SKU's id and its main SKU's id are one SKU
    const twice = await run(update({ 'sku-price': [`${id24('k', 1)}:10`, `${SKU1}:20`], execute: true }), { channels: channelState() });
    assert.deepEqual([twice.it.outcome, twice.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(twice.it.detail, /names the SKU k0+1 twice \(k0+1 and s0+1: the channel SKU's id and its main SKU's id are the same SKU\)/);
});

test('execute (create): a main item whose SKUs are not all on shelf needs --shelf; with it the item is built', async () => {
    const mixed = mainItem({ item: {}, skus: [{ skuId: SKU1, price: 2990, color: '红', size: 'M', available: false }, { skuId: SKU2, price: 3990, color: '蓝', size: 'L' }] });
    const without = await run(create({ execute: true }), { mains: [mixed] });
    assert.deepEqual([without.it.outcome, without.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(without.it.detail, /not all on shelf \(1 of 2\).*--shelf on.*--shelf off/);
    const rc = await run(create({ 'read-current': true }), { mains: [mixed] });
    assert.match(rc.r.current.adjustmentProblem, /not all on shelf/);
    const said = await run(create({ shelf: 'off', execute: true }), { mains: [mixed] });
    assert.equal(writesOf(said.st).length, 1);
    assert.deepEqual(said.st.channels[0].skus.map((s) => s.available), [false, false]);
});

test('the stock modes are the page\'s: 1 共享库存 (follows the main item), 3 独立库存', () => {
    assert.deepEqual({ ...STOCK_TYPE }, { SHARE: 1, ONLY: 3 });
});

// ════════ edges of the final mutation pass ════════

test('--read-current asks for the render the way the command will: the create view for a main item, the plain one for a channel item; a bad title or a bad id is told as itself', async () => {
    const a = await run(create({ 'read-current': true }), {});
    assert.deepEqual(JSON.parse(a.h.seen[0].body.data), { publishType: 2, sourceType: 1, isChannelCreate: true, itemId: MAIN });
    const u = await run(update({ title: NEW_TITLE, 'read-current': true }), { channels: channelState() });
    assert.deepEqual(JSON.parse(u.h.seen[0].body.data), { publishType: 2, sourceType: 1, itemId: id24('n', 1) });
    const bad = await run(update({ title: '太短了的标题', 'read-current': true }), { channels: channelState() });
    assert.match(bad.r.current.adjustmentProblem, /至少填写8个字/);
    assert.equal('wouldSend' in bad.r.current, false);
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ action: 'update', 'item-id': 'short', title: NEW_TITLE }, h.ctx), (e) => usage(e) && /--item-id is the channel item's id of 24 letters or digits/.test(e.message));
    await assert.rejects(() => cmd.run({ action: 'delete', 'item-id': 'short' }, h.ctx), (e) => usage(e) && /--item-id is the channel item's id of 24 letters or digits/.test(e.message));
    assert.equal(h.seen.length, 0);
});

test('the undo of an edit puts back exactly what the edit changed: an old short title is restored when the short title was changed, and a short title the item never had is not mentioned when only the title was', async () => {
    const changedShort = await run(update({ 'short-title': NEW_SHORT, execute: true }), { channels: channelState() });
    assert.match(changedShort.it.undo, new RegExp(`--short-title '${SHORT}'`));
    assert.doesNotMatch(changedShort.it.undo, /--title/);
    const noShort = [{ ...channelState()[0], shortTitle: undefined }];
    const onlyTitle = await run(update({ title: NEW_TITLE, execute: true }), { channels: noShort });
    assert.match(onlyTitle.it.undo, /--title '/);
    assert.doesNotMatch(onlyTitle.it.undo, /cannot clear one/, 'no short title was added, so there is nothing to say about clearing one');
    assert.doesNotMatch(onlyTitle.it.undo, /--short-title/);
});

test('a platform "no" (or a timeout code) on a create or an edit is FAILED with its words — and the row still says how to look before anything is sent again', async () => {
    const no = { code: -1, success: false, msg: 'rpc i/o timeout', data: null };
    const created = await run(create({ execute: true }), { answers: { create: no } });
    assert.equal(created.it.outcome, 'FAILED');
    assert.match(created.it.detail, /the platform said no: rpc i\/o timeout/);
    assert.match(created.it.recheck, /channel-items --main-item m0+1.*a second create makes a second item/);
    assert.equal(writesOf(created.st).length, 1);
    const edited = await run(update({ title: NEW_TITLE, execute: true }), { channels: channelState(), answers: { update: no } });
    assert.equal(edited.it.outcome, 'FAILED');
    assert.match(edited.it.recheck, /channel-items --item-id n0+1/);
});

test('execute (create): a task that refuses AND names an item — the read-back of that item decides: listed or readable means it exists (not FAILED, the way back kept); "no such item" lets the refusal stand; an unreadable render says it is not known', async () => {
    // (1) the platform says no in the task, but the item was made and the list lags: it exists, whatever the words said
    const exists = await run(create({ execute: true }), { taskResult: { code: 301, msg: '标题重复' }, listLag: 100000 });
    assert.equal(exists.it.targetId, NEW_ID, 'the id the task named is kept');
    assert.notEqual(exists.it.outcome, 'FAILED', 'an object that exists is never FAILED: FAILED withholds the undo and the re-check');
    assert.match(exists.it.undo, new RegExp(`channel-item --action delete --item-id ${NEW_ID} --execute`));
    assert.match(exists.it.readBack.notes.join(' '), /the platform reported a refusal \(the platform refused: 标题重复\), yet the item exists/);
    const failData = await run(create({ execute: true }), { failData: [{ name: 'other', message: '类目不合规' }], listLag: 100000 });
    assert.deepEqual([failData.it.targetId, failData.it.outcome === 'FAILED'], [NEW_ID, false], 'a failData that names an item that exists is the same');

    // (2) the task names an item the platform has never heard of (its render answers 商品不存在) and the list does not have it: the refusal stands
    const GHOST = id24('g', 9);
    const named = (render) => (r, p) => {
        if (r.pathname === PATHS.task) {
            const out = p.handler(r);
            if (out.data?.task?.result) out.data.task.result.extraJson = JSON.stringify({ itemIds: [GHOST] });
            return out;
        }
        if (r.pathname === PATHS.render && JSON.parse(r.body.data).itemId === GHOST) return render;
        return undefined;
    };
    const gone = await runWrapped(create({ execute: true }), { ignoreWrite: true, taskResult: { code: 301, msg: '标题重复' } }, named({ code: 60101, success: false, msg: '商品不存在', data: null }));
    assert.equal(gone.it.outcome, 'FAILED');
    assert.equal(gone.it.targetId ?? null, null, 'nothing was made');
    assert.equal('undo' in gone.it, false, 'nothing to take back');
    assert.match(gone.it.readBack.notes.join(' '), new RegExp(`the task named ${GHOST}, but the platform has no such item`));
    assert.ok(gone.it.recheck, 'even a FAILED row names the way to look before anything is sent again');

    // (3) the render cannot be read for another reason (a transient error): not known — said so, not called a failure, the way back offered
    const unknown = await runWrapped(create({ execute: true }), { ignoreWrite: true, taskResult: { code: 301, msg: '标题重复' } }, named({ code: 70101, success: false, msg: '查询规格信息异常，请稍后重试', data: null }));
    assert.equal(unknown.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(unknown.it.targetId, GHOST);
    assert.match(unknown.it.undo, new RegExp(`channel-item --action delete --item-id ${GHOST}`));
    const note = unknown.it.readBack.notes.join(' ');
    assert.match(note, /whether the item the task named exists is not known/);
    assert.doesNotMatch(note, /yet the item exists/, 'existence is not claimed without evidence');
});

test('execute (update): a lost connection on the audit read (an auxiliary read) ends the run AFTER the row is made — the read-back, the way back and the note are kept; on the main reads the id and the undo are kept', async () => {
    const lostOn = (which) => {
        const p = platform({ channels: channelState() });
        const drop = () => new XhsError('OUTCOME_UNKNOWN', 'no answer came: the connection was lost');   // what the transport makes of a dropped connection (a stop condition)
        const h = harness((r) => {
            if (which === 'audit' && r.pathname === PATHS.list && p.st.writes.length) throw drop();
            if (which === 'render' && r.pathname === PATHS.render && p.st.writes.length) throw drop();
            return p.handler(r);
        });
        return { p, h };
    };
    const audit = lostOn('audit');
    const outA = await cmd.run(update({ title: NEW_TITLE, execute: true }), audit.h.ctx);
    const rowA = outA.result.items[0];
    assert.ok(rowA.readBack.matched.includes('title') && rowA.readBack.matched.includes('form'), 'the main read-back stands: only the auxiliary audit read was lost');
    assert.deepEqual(rowA.readBack.mismatched, []);
    assert.ok(rowA.readBack.notes.some((n) => /the audit state could not be read .*the run stops here/.test(n)));
    assert.match(rowA.undo, /channel-item --action update --item-id/);
    assert.notEqual(outA.exitCode, 0, 'a lost connection is a stop condition: the run ends after the row');
    assert.equal(outA.result.stopped?.code, 'OUTCOME_UNKNOWN');
    assert.equal(audit.p.st.writes.length, 1, 'the edit was sent once');

    const render = lostOn('render');
    const outR = await cmd.run(update({ title: NEW_TITLE, execute: true }), render.h.ctx);
    const rowR = outR.result.items[0];
    assert.match(rowR.undo, /channel-item --action update --item-id/, 'the way back needs only what was read before the edit');
    assert.match(rowR.detail, /sent and accepted, but the read-back failed/);
    assert.equal(rowR.readBack.info.taskId, 'T1', 'the task id stays');
    assert.equal(outR.result.stopped?.code, 'OUTCOME_UNKNOWN');
    assert.equal(render.p.st.writes.length, 1, 'the edit was sent once');
});

test('execute (update): an audit read that fails for another reason than the platform\'s words or a stop condition is that row\'s own failure — reported, with what was known, the error thrown on and never taken for a read-back', async () => {
    const p = platform({ channels: channelState() });
    const h = harness((r) => {
        if (r.pathname === PATHS.list && p.st.writes.length) throw new Error('boom');
        return p.handler(r);
    });
    const out = await cmd.run(update({ title: NEW_TITLE, execute: true }), h.ctx);
    const it = out.result.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(it.detail, /sent and accepted, but the read-back failed \(boom\)/);
    assert.match(it.undo, /channel-item --action update --item-id/, 'the way back needs only what was read before the edit');
    assert.equal(it.readBack.info.taskId, 'T1', 'the task id stays');
    assert.equal(out.result.stopped?.code, undefined, 'not a stop condition: the run is not ended');
    assert.equal(p.st.writes.length, 1);
});

test('execute (update): the re-audit warning for a text change is given when the list row says the item is on shelf — buyable, or at least one SKU on shelf — and not when it says neither or says it in a form that is no answer', async () => {
    const warned = async (over) => {
        const p = platform({ channels: channelState() });
        const h = harness((r) => {
            const out = p.handler(r);
            if (r.pathname === PATHS.list && !p.st.writes.length) return { ...out, data: { ...out.data, items: out.data.items.map((row) => ({ ...row, ...over })) } };
            return out;
        });
        const out = await cmd.run(update({ title: NEW_TITLE, execute: true }), h.ctx);
        assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED', JSON.stringify(over));
        return 'warnings' in out.result.items[0].state;
    };
    assert.equal(await warned({ buyable: true, on_shelf_sku_count: 0 }), true, 'buyable alone');
    assert.equal(await warned({ buyable: false, on_shelf_sku_count: 1 }), true, 'one SKU on shelf alone');
    assert.equal(await warned({ buyable: false, on_shelf_sku_count: 2 }), true, 'several SKUs on shelf');
    assert.equal(await warned({ buyable: true, on_shelf_sku_count: 2 }), true, 'both');
    assert.equal(await warned({ buyable: false, on_shelf_sku_count: 0 }), false, 'neither');
    assert.equal(await warned({ buyable: false, on_shelf_sku_count: '1' }), false, 'a count that is not a whole number says nothing');
    assert.equal(await warned({ buyable: 'true', on_shelf_sku_count: 0 }), false, 'a flag that is not a boolean says nothing');
});

test('execute (update): a SKU whose lockFields name a price lock is not repriced (the page disables that price cell) — by either SKU id; a title edit, the other SKU\'s price and a lock on another field are not held back', async () => {
    const locked = (fields) => { const ch = channelState(); ch[0].skus[0].extra = { lockFields: fields }; return ch; };
    for (const spec of [`${SKU1}:30`, `${id24('k', 1)}:30`]) {
        const x = await run(update({ 'sku-price': [spec], execute: true }), { channels: locked(['PRICE']) });
        assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0], spec);
        assert.match(x.it.detail, new RegExp(`^nothing was sent: .*the price of ${id24('k', 1)} is locked \\(the SKU's lockFields name a price lock\\): the page disables that price cell, so it is not changed`), spec);
    }
    for (const fields of [['itemPriceLock'], ['price'], ['STOCK', 'SKU_PRICE']]) {
        const x = await run(update({ 'sku-price': [`${SKU1}:30`], execute: true }), { channels: locked(fields) });
        assert.deepEqual([x.it.outcome, x.st.writes.length], ['STATE_CONFLICT', 0], JSON.stringify(fields));
    }
    for (const fields of [['STOCK'], ['OFF_SHELF'], []]) {
        const x = await run(update({ 'sku-price': [`${SKU1}:30`], execute: true }), { channels: locked(fields) });
        assert.equal(x.st.writes.length, 1, `${JSON.stringify(fields)} is not a price lock`);
    }
    assert.equal((await run(update({ 'sku-price': [`${SKU2}:30`], execute: true }), { channels: locked(['PRICE']) })).st.writes.length, 1, 'the other SKU is not locked');
    assert.equal((await run(update({ title: NEW_TITLE, execute: true }), { channels: locked(['PRICE']) })).st.writes.length, 1, 'a title is not a price');
    const rc = await run(update({ 'sku-price': [`${SKU1}:30`], 'read-current': true }), { channels: locked(['PRICE']) });
    assert.match(rc.r.current.adjustmentProblem, /is locked \(the SKU's lockFields name a price lock\)/);
    assert.equal('wouldSend' in rc.r.current, false);
});

test('execute (create): the task names no item and the list shows no new one yet → the row says nothing is listed (yet) and why that proves nothing; one new item found by the list, and the ordinary create, carry no such note and no list of ids', async () => {
    const lag = await run(create({ execute: true }), { noItemIds: true, listLag: 100000 });
    assert.ok(lag.it.readBack.notes.some((n) => /^no new channel item of this main item is listed \(yet\): the list lags about a minute behind a write/.test(n)));
    assert.equal(lag.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(writesOf(lag.st).length, 1);
    const plain = await run(create({ execute: true }), {});
    assert.equal('itemIds' in plain.it.readBack.info, false, 'one id named: no list of ids');
    assert.equal((plain.it.readBack.notes ?? []).some((n) => /no new channel item of this main item is listed/.test(n)), false);
});

test('execute (create): a main item with more SKUs than the platform\'s synchronous delete limit is not made — its channel item could not be deleted again by this tool; at the limit it is', async () => {
    const skus = (n) => Array.from({ length: n }, (_, i) => ({ skuId: id24('s', i + 1), price: 1000 + i, color: `色${i}`, size: 'M' }));
    const over = await run(create({ execute: true }), { mains: [mainItem({ skus: skus(16) })] });
    assert.deepEqual([over.it.outcome, over.it.notSent ?? false, writesOf(over.st).length], ['STATE_CONFLICT', false, 0]);
    assert.match(over.it.detail, /the main item has 16 SKUs, more than the platform's synchronous limit of 15 for a delete: the channel item made from it could not be deleted by this tool .*so it is not made/);
    const edge = await run(create({ execute: true }), { mains: [mainItem({ skus: skus(15) })] });
    assert.equal(writesOf(edge.st).length, 1, 'fifteen SKUs can be made and deleted');
    // the preview that reads says the same, and nothing is sent
    const view = await run(create({ 'read-current': true }), { mains: [mainItem({ skus: skus(16) })] });
    assert.match(view.r.current.unsupported.join(' '), /16 SKUs, more than the platform's synchronous limit of 15/);
    assert.equal(view.r.current.wouldSend, undefined);
    assert.equal(view.st.writes.length, 0);
});
