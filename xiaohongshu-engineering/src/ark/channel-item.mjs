// 渠道商品 (channel items): create one from a main item, read one, change its title / 导购短标题 / 售价, delete it — the 商品发布助手 of the frontend itemark (XYS: page transport only).
// Pure: the page's own form logic for the one case this tool builds (a plain physical single-warehouse item), a strict reading of the answers, and the judgement of a read-back.
//
// What the page does (page code itemark 8091.*.js, spec in the evidence directory specs-round22/channel-item.md; checked against the page's REAL request bodies, below):
//   * the create page /app-item/good/channel/create?originItemId=<main item> asks POST product/publish_render {data: JSON text {publishType: 2, sourceType: 1, isChannelCreate: true,
//     itemId}} — the answer is a JSON text too — fills its whole form from the MAIN item's detail and submits ONE body to POST product/batch_create_item
//     {itemData: [the form], options: {asyncExec, withChild, retrieveResult: true}, publishMode: 1}; the answer is {taskId}, polled with GET product/query_task_status?taskId= (800 ms)
//     until status 3 FINISHED, and the new item's id is task.result.extraJson.itemIds[0] (extraJson is a JSON text; failData in it is the platform's "no");
//   * "customised or synced" is the array channelItemCustomFields: an unchanged form sends [], a changed 商品标题 adds TITLE, a changed 导购短标题 SHORT_TITLE, a changed 售价 / 市场价 /
//     包税 of any SKU the group PRICE, ORIGIN_PRICE, INCLUDE_TAX; a field that is not in it keeps following the main item on the platform;
//   * the form re-sends the main item's values for everything else (images, descriptions, properties, specs, stock). 库存模式 stays what the main item has (共享库存 = 1): the
//     stock cells are disabled and the body carries stock = stockChange = the main SKU's stock.
//
// How this is held to the page: `capture --url …/channel/create?originItemId=… --click 提交商品 --with-values` records the body the page builds — the click is made under the network
// guard (src/capture-click.mjs), so the request is blocked in the browser and never sent; this builder run on the same item's render gives that body key for key (test/channel-item.test.mjs
// runs it on invented render answers shaped like the three real ones, VALIDATION F63). Anything the three real pairs do not cover — a brand, a video, a size table, qualifications, a
// scheduled sale, several warehouses, a 现货+预售 item, a SKU image of its own … — is NOT guessed: the item is refused (`unsupported`), nothing is sent.
//
// The edit of an existing channel item (batch_update_item, buildEditBody below) was held to ONE real page body and then run on the real platform (VALIDATION F64, F66).
// Not built: 恢复同步 (a client-side action that reaches the platform only through the next batch_update_item), 渠道品信息同步 (sync_channel_info: it syncs SPECS), changing images /
// stock / 库存模式.

import { createHash } from 'node:crypto';
import { XhsError, usageError } from '../errors.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmptyText = (v) => typeof v === 'string' && v !== '';
const wholeNumber = (v) => typeof v === 'number' && Number.isInteger(v);
const ID24 = /^[A-Za-z0-9]{24}$/;
export const isId = (v) => typeof v === 'string' && ID24.test(v);

export const CHANNEL_APP = 'itemark';

/** The endpoints, as the page names them (all /api/edith/product/…). */
export const CHANNEL_PATHS = Object.freeze({
    render: '/api/edith/product/publish_render',
    create: '/api/edith/product/batch_create_item',
    update: '/api/edith/product/batch_update_item',
    task: '/api/edith/product/query_task_status',
    remove: '/api/edith/product/batch_delete_sku',
    list: '/api/edith/product/search_item_v2',
    skus: '/api/edith/product/get_skus_by_item_ids',
    config: '/api/edith/product/get_common_config',
});

/** The registered writes (src/write-guard.mjs). A delete is the existing item.sku.delete (the page's list sends the same request for a channel item). */
export const CHANNEL_WRITES = Object.freeze({ create: 'item.channel.create', update: 'item.channel.edit' });

/** The tokens of channelItemCustomFields the three adjustable fields add (page code `Et`, @860961). */
export const CUSTOM_TOKENS = Object.freeze({ title: ['TITLE'], shortTitle: ['SHORT_TITLE'], price: ['PRICE', 'ORIGIN_PRICE', 'INCLUDE_TAX'] });
const TOKEN_SET = new Set([...CUSTOM_TOKENS.title, ...CUSTOM_TOKENS.shortTitle, ...CUSTOM_TOKENS.price]);

/**
 * Why an item's own tokens cannot be sent back by this tool. The server learns of a "恢复同步" only through a token that disappears from the array of batch_update_item (spec §7.3), and the
 * page keeps 17 groups of tokens (images, video, descriptions, ERP code, delivery time, …) of which this tool carries three: a form sent back without a token it does not know hands that field
 * back to the main item. A group is read by its first token (spec §4.6), so a group that is not whole is not carried either. [] when every token is one of the three whole groups.
 */
export function customTokenProblems(tokens) {
    const list = Array.isArray(tokens) ? tokens : [];
    const out = [];
    const foreign = [...new Set(list.filter((t) => !TOKEN_SET.has(t)))];
    if (foreign.length) out.push(`the item has customised fields this tool does not carry (${foreign.join(', ')}): sending its form back without their tokens would hand those fields back to the main item (恢复同步)`);
    for (const [name, group] of Object.entries(CUSTOM_TOKENS)) {
        const have = group.filter((t) => list.includes(t));
        if (have.length > 0 && have.length < group.length) out.push(`the ${name} tokens are not a whole group (${have.join(', ')} without ${group.filter((t) => !have.includes(t)).join(', ')}): the page reads a group by its first token only`);
    }
    return out;
}

/** 库存模式 (page code @855322): 1 共享库存 (the stock cells are disabled and follow the main item), 3 独立库存. */
export const STOCK_TYPE = Object.freeze({ SHARE: 1, ONLY: 3 });
/** 开售时间 choices: the body carries `available` per SKU. */
export const SHELF = Object.freeze({ on: true, off: false });
/** A task's status in query_task_status (page code @915421). */
export const TASK_STATUS = Object.freeze({ 1: 'INIT', 2: 'RUNNING', 3: 'FINISHED', 4: 'TIMEOUT', 5: 'EXCEPTION' });

// ════════ the render answer ════════

/**
 * The answer of publish_render: data is a JSON TEXT (the page JSON.parses it). An empty product.productDetail is the page's "uninitialised form". A non-empty `errors[]` (the page acts
 * on 50236 shipping template, 30207 properties, 30209 size table) is not parsed here: unsupportedShapes refuses an item whose render carries any.
 */
export function parseRender(data, what = 'publish_render') {
    let d = data;
    if (typeof d === 'string') {
        try { d = JSON.parse(d); } catch { throw changed(`${what}: data is not JSON text`); }
    }
    if (!isObject(d)) throw changed(`${what}: data is not an object`);
    const detail = d.product?.productDetail;
    if (!isObject(detail) || Object.keys(detail).length === 0) throw changed(`${what}: product.productDetail is empty (the page leaves the form uninitialised then)`);
    if (!isObject(detail.item)) throw changed(`${what}: product.productDetail.item is missing`);
    if (!Array.isArray(detail.skuList) || detail.skuList.length === 0) throw changed(`${what}: product.productDetail.skuList is missing or empty`);
    return d;
}

/** The body of the render request, JSON text inside a body object, key order as the page builds it. */
export function renderBody({ itemId, create = false }) {
    if (!isId(itemId)) throw usageError('an item id is 24 letters or digits');
    return { data: JSON.stringify({ publishType: 2, sourceType: 1, ...(create ? { isChannelCreate: true } : {}), itemId }) };
}

// ════════ the page's gates, and the cases this tool does not build ════════

/**
 * Why the page would not let the seller create a channel item from this main item (page code `checkSeller`, `checkChannelCreatePermission`; spec §6), and — apart — which shapes of
 * main item this builder does not cover. Both are lists of texts; an empty `blocked` and an empty `unsupported` mean the form can be built.
 *   blocked      the page itself refuses (its dialogs' words)
 *   unsupported  the page would build the form, this tool does not: no real page body was checked for that shape, so nothing is guessed
 */
export function checkMainItem(render, mainItemId) {
    return { blocked: pageGates(render, mainItemId), unsupported: unsupportedShapes(render) };
}

/** The shop-level refusals the page makes in every channel mode, create and edit alike (checkSeller and the 2.0 gray; spec §6). */
function shopGates(render) {
    const blocked = [];
    const seller = isObject(render.seller) ? render.seller : {};
    const gray = isObject(seller.gray) ? seller.gray : {};
    if (seller.sellerFreeze) blocked.push('您的店铺被冻结，解冻后可发布、编辑商品');
    if (seller.forbidPublish) blocked.push('因存在店铺违规，暂时无法发布商品');
    if ([200, 300, 400, 500].includes(seller.enterProcessStatus)) blocked.push(`店铺入驻状态 ${seller.enterProcessStatus} 禁止操作商品`);
    if (seller.sellerStatus !== undefined && seller.sellerStatus !== 100) blocked.push('您的店铺在关店流程中，不能创建、编辑商品');
    if (gray.enableChannelItemSync !== true) blocked.push('店铺因未命中渠道商品2.0灰度无法创建渠道商品');
    return blocked;
}

/**
 * Which of the adjustable fields the page offers this shop (page code, spec §5): 导购短标题 is rendered only when the shop's gray `enableItemShortTitle` is on and the shop is not a supply
 * seller; a supply seller's price cell is disabled with "频道商品暂不支持改价。". A reason text for a field the page withholds, null for one it offers — the tool builds only what the page offers.
 */
export function fieldOffers(render) {
    const seller = isObject(render.seller) ? render.seller : {};
    const gray = isObject(seller.gray) ? seller.gray : {};
    const supply = seller.supplySeller === true;
    return {
        shortTitle: gray.enableItemShortTitle === true && !supply ? null : '导购短标题: the page does not offer it to this shop (the gray enableItemShortTitle is not on, or the shop is a supply seller), so it is not sent',
        price: supply ? '频道商品暂不支持改价。(the page withholds the price from a supply seller)' : null,
    };
}

/**
 * The SKUs among `skuIds` (channel SKU ids) whose price cell the page disables: a lock named price on the SKU (SKU `lockFields` incl. "price"; the page fills its lock maps in edit mode only,
 * so a create is not held to them).
 */
export function priceLocked(read, skuIds) {
    return read.skus.filter((s) => skuIds.includes(s.skuId) && s.lockFields.some((f) => /price/i.test(String(f)))).map((s) => s.skuId);
}

/** The page's own refusals of a CREATE (see checkMainItem): the shop's, the create-only limits and templates, and the main item's. */
export function pageGates(render, mainItemId) {
    const blocked = shopGates(render);
    const seller = isObject(render.seller) ? render.seller : {};
    const info = isObject(render.fulfillmentInfo) ? render.fulfillmentInfo : {};
    const { item } = render.product.productDetail;

    if (seller.reachTotalCreateCountLimit) blocked.push('您的店铺商品总量已达上限，无法创建商品');
    if (seller.reachDailyCreateCountLimit) blocked.push('您的店铺单日创建商品数量已达上限，无法创建商品');
    if (info.logisticsPlanStatus === 0) blocked.push('店铺因无物流模板禁止发布商品');
    if (info.shippingTemplateStatus === 0) blocked.push('店铺因无运费模板禁止发布商品');
    if (item.itemId !== undefined && item.itemId !== mainItemId) blocked.push('the render answers another item than the one asked for');
    if (item.itemFreeze) blocked.push('商品被禁售，不允许编辑，请先解除禁售状态');
    if (item.unionType === 1) blocked.push('组合品不支持创建渠道商品');
    if (item.isChannel) blocked.push('主商品为渠道商品，无法创建渠道商品');
    if (item.reachChannelItemCountLimit) blocked.push('主商品的渠道商品数量已达上限，请复用或删除已有的渠道商品');
    if (Array.isArray(item.auditStatusList) && item.auditStatusList.length > 0) {
        blocked.push(item.auditStatusList.includes(1) ? '主商品审核中无法创建渠道商品' : '无法创建渠道商品，主商品信息需优化，请先前往主商品编辑页面处理并等审核通过后再继续来操作');
    }
    return blocked;
}

/** The page's refusals when it loads an existing channel item to EDIT it (checkSeller and checkEditPermission: a frozen item is not editable; spec §7.1). */
export function editGates(render) {
    const blocked = shopGates(render);
    if (render.product.productDetail.item.itemFreeze) blocked.push('商品被禁售，不允许编辑，请先解除禁售状态');
    return blocked;
}

/** The shapes of item no real page body has been checked for (see checkMainItem): the item is refused, never guessed. Applies to a main item (create) and a channel item (edit) alike. */
export function unsupportedShapes(render) {
    const unsupported = [];
    const seller = isObject(render.seller) ? render.seller : {};
    const gray = isObject(seller.gray) ? seller.gray : {};
    const info = isObject(render.fulfillmentInfo) ? render.fulfillmentInfo : {};
    const { item, skuList } = render.product.productDetail;
    const no = (why) => unsupported.push(why);
    // a render without a field a gate or the copy reads is not held to that gate or copied: the page's JavaScript reads an absent field as undefined ("no problem", "no id") and this tool does not
    // guess what that would do — the item is not built
    for (const k of RENDER_REQUIRED_ITEM_KEYS) if (item[k] === undefined) no(`the render carries no ${k}: the page's gate on it, or the form's copy of it, cannot be applied`);
    if (!Array.isArray(item.properties)) no('the render carries no properties list (item.properties): the item\'s attributes would be left out of the form');
    const dictionary = render.category?.categoryPropertyInfo;
    if (!isObject(dictionary) || !Array.isArray(dictionary.descProperties) || !Array.isArray(dictionary.saleProperties) || !isObject(dictionary.propertyGroupMap)) {
        no('the render carries no property dictionary (category.categoryPropertyInfo: descProperties, saleProperties, propertyGroupMap): property and spec values would be sent without their ids');
    }
    if (seller.individual !== true) no('the shop is not an individual seller (the page forces different image-binding rules for the others)');
    if (gray.disableSkuImagesAndDesc !== true) no('the shop is not in the gray where SKU images and descriptions are not sent (the page then sends them once per SKU)');
    if (info.supportCrossBorderMiniPackage) no('the shop supports cross-border mini packages (tax fields)');
    if (isObject(render.sizeTable) && render.sizeTable.enableStandardSizeTable !== false) no('the category uses the standard size table (the page then sends standardSizeTableInfo and re-uploads an image)');
    if (isObject(render.sizeTable) && isObject(render.sizeTable.sizeTableConfig) && Object.keys(render.sizeTable.sizeTableConfig).length > 0) no('the category has a size table configuration');
    if (item.deliveryMode !== 0) no('the item is not shipped by logistics (deliveryMode is not 0)');
    if (item.enableMultiWarehouse) no('the item uses several warehouses');
    if (item.stepPresaleDeliveryMode) no('the item is a 现货+预售 / step-presale item');
    if (item.stockType !== STOCK_TYPE.SHARE) no('the item is not on 共享库存 (stockType 1)');
    if (item.brandInfo !== undefined && item.brandInfo !== null) no('the item has a brand (the page sends it as a string brandId; no real body was checked)');
    // fields the real renders carry but only ever empty (a value would be a shape no real body covers); any field the renders never carried is refused further down
    for (const key of ['instructionImages', 'o2oShowShopAddress']) if (!isEmptyValue(item[key])) no(`the item carries ${key} (no real body was checked for it)`);
    if (item.expectedPurchaseTime) no('the item has a scheduled sale time (定时开售)');
    if (item.isAutoOffShelf || item.autoOffShelfTime) no('the item has an automatic off-shelf time');
    if (item.priceConfidential) no('the item has 价格保密');
    if (item.allowancePlan) no('the item is in an allowance plan');
    if (item.needSyncCategory) no('the item needs a category sync');
    if (item.groupChatChannelItem) no('the item is a group-chat channel item');
    if (item.shippingGrossWeight) no('the item has a shipping gross weight (no real body was checked for it)');
    if (isObject(item.specialDeliveryRule) && Object.values(item.specialDeliveryRule).some(Boolean)) no('the item has a special delivery rule (weekend or holiday delay)');
    if (Array.isArray(item.longImages) && item.longImages.length > 0 || Array.isArray(item.standardImages) && item.standardImages.length > 0) no('the item uses the standard / long image fields (the page then sends standardImages and longImages)');
    if (Array.isArray(item.lockInfoList) && item.lockInfoList.length > 0) no('the item has locks (活动 / 定金预售)');
    if (item.description) no('the item has a description text (no real body was checked for it)');
    const gs = isObject(item.isGeneralSettings) ? item.isGeneralSettings : {};
    if (gs.imageBindSpu !== true || gs.imagesDesc !== true || gs.logisticsPlanId !== true) no('the item binds images, descriptions or the logistics plan per variant (isGeneralSettings)');
    if (item.mainSpecEnable === 1 && !(nonEmptyText(item.mainSpecId) && Array.isArray(item.variantIds) && item.variantIds.includes(item.mainSpecId))) no('the main spec is set but not among the variants');
    const rules = render.category?.categoryPropertyInfo?.conditionalRequiredRules;
    if (Array.isArray(rules) && rules.length > 0) no('the category has conditional property rules (the page hides some properties by them)');
    if (skuList.length > 0 && skuList.some((s) => s.ipq !== 1)) no('a SKU is a multi-pack (ipq above 1)');
    if (skuList.some((s) => !Array.isArray(s.baseStockInfos) || s.baseStockInfos.length !== 1)) no('a SKU has stock in several warehouses (or none)');
    if (skuList.some((s) => s.isPresale || s.isGift || s.isUnion)) no('a SKU is a presale, gift or union SKU');
    if (skuList.some((s) => !nonEmptyText(s.logisticsPlanId))) no('a SKU carries no logisticsPlanId');
    if (new Set(skuList.map((s) => s.logisticsPlanId)).size !== 1) no('the SKUs use different logistics plans');
    if (skuList.some((s) => s.deliveryTime?.type !== 4 || !nonEmptyText(s.deliveryTime?.time))) no('a SKU\'s delivery time is not the relative "n hours" form (type 4)');
    if (skuList.some((s) => isObject(s.basePriceInfo) && s.basePriceInfo.includeTax)) no('a SKU is priced with tax included');
    if (skuList.some((s) => s.basePriceInfo?.originalPrice !== undefined && s.basePriceInfo?.originalPrice !== null && s.basePriceInfo?.originalPrice !== 0)) no('a SKU has a market price (市场价): no real body with one was checked');
    // brand: the real renders carry brandId 0 (no brand) and the form sends no brand; an item with one would silently lose it
    if (!isEmptyValue(item.brandId) && item.brandId !== '0') no(`the item has a brand (brandId ${JSON.stringify(item.brandId)}): the form this tool builds sends none, so the channel item would lose it`);
    if (isObject(render.brand) && render.brand.needBrand === true) no('the category needs a brand');
    if (item.enableAIOptimizeImage === true) no('the item has AI image optimisation switched on (no real body was checked for it)');
    if (skuList.some((s) => s.basePriceInfo?.taxType !== undefined && s.basePriceInfo.taxType !== 0)) no('a SKU is not priced domestically (taxType is not 0)');
    if (skuList.some((s) => !isEmptyValue(s.couponExpireTime))) no('a SKU has a coupon expiry time (couponExpireTime)');
    // anything the real renders never carried is not guessed: a field with a value that is not among the keys seen in them means a shape no real page body covers
    for (const k of unknownKeys(item, KNOWN_ITEM_KEYS)) no(`the item carries ${k} (a field no real page body was checked for)`);
    for (const k of new Set(skuList.flatMap((s) => unknownKeys(s, KNOWN_SKU_KEYS)))) no(`a SKU carries ${k} (a field no real page body was checked for)`);
    for (const k of new Set(skuList.flatMap((s) => unknownKeys(s.basePriceInfo, KNOWN_PRICE_KEYS)))) no(`a SKU's price carries ${k} (a field no real page body was checked for)`);
    for (const k of new Set(skuList.flatMap((s) => unknownKeys(s.basePriceInfo?.priceInfo, KNOWN_PRICE_INFO_KEYS)))) no(`a SKU's price info carries ${k} (a field no real page body was checked for)`);
    for (const k of new Set(skuList.flatMap((s) => (Array.isArray(s.baseStockInfos) ? s.baseStockInfos : []).flatMap((x) => unknownKeys(x, KNOWN_STOCK_KEYS))))) no(`a SKU's stock carries ${k} (a field no real page body was checked for)`);
    for (const k of new Set(skuList.flatMap((s) => (Array.isArray(s.skuVariantInfos) ? s.skuVariantInfos : []).flatMap((x) => unknownKeys(x, KNOWN_VARIANT_KEYS))))) no(`a SKU's variant carries ${k} (a field no real page body was checked for)`);
    for (const k of new Set((Array.isArray(item.properties) ? item.properties : []).flatMap((p) => unknownKeys(p, KNOWN_PROPERTY_KEYS)))) no(`a property carries ${k} (a field no real page body was checked for)`);
    // values the form would invent: an unknown on-shelf flag becomes "off", an unknown stock becomes 0 — buyer-visible either way, so the item is not built
    if (Array.isArray(render.errors) && render.errors.length > 0) no(`the render carries errors (${render.errors.map((e) => (isObject(e) ? e.code ?? e.errorCode ?? '?' : String(e))).join(', ')}): the page acts on them and this tool does not`);
    if (skuList.some((s) => typeof s.available !== 'boolean')) no('a SKU has no on-shelf flag (available): the form would send "off"');
    if (skuList.some((s) => !Array.isArray(s.baseStockInfos) || !wholeNumber(s.baseStockInfos[0]?.stock))) no('a SKU has no stock number: the form would send 0');
    return unsupported;
}

/** What the page's gates and the copy of the form read from the item: every real render (eight, 2026-10-16 / 19) carried all of them. An absent one reads as "no problem" in the page's JavaScript. */
const RENDER_REQUIRED_ITEM_KEYS = Object.freeze(['auditStatusList', 'lockInfoList', 'itemFreeze', 'needSyncCategory', 'groupChatChannelItem', 'freeReturn', 'shippingTemplateId']);

/** Empty as the platform writes "nothing": absent, null, "", 0, false, [] and {}. */
const isEmptyValue = (v) => v === undefined || v === null || v === '' || v === 0 || v === false || (Array.isArray(v) && v.length === 0) || (isObject(v) && Object.keys(v).length === 0);
const unknownKeys = (obj, known) => (isObject(obj) ? Object.keys(obj).filter((k) => !known.has(k) && !isEmptyValue(obj[k])) : []);

// The keys of the render answers the three real create bodies and the real edit body were built from (eight real renders of the account, 2026-10-16/19: six main items, two channel items;
// the same union for both). A field outside them that carries a value is a shape no real page body covers.
const KNOWN_ITEM_KEYS = new Set([
    'allowancePlan', 'articleNo', 'auditStatusList', 'autoOffShelfTime', 'brandId', 'categoryId', 'categoryPath', 'channelItemCustomFields', 'deliveryMode', 'description', 'enableAIOptimizeImage',
    'enableMultiWarehouse', 'expectedPurchaseTime', 'freeReturn', 'groupChatChannelItem', 'imageDescriptions', 'images', 'instructionImages', 'isAutoOffShelf', 'isChannel', 'isGeneralSettings',
    'itemFreeze', 'itemId', 'itemName', 'itemShortTitle', 'lockInfoList', 'longImages', 'mainSpecEnable', 'mainSpecId', 'needSyncCategory', 'o2oShowShopAddress', 'origItemId', 'priceConfidential',
    'properties', 'reachChannelItemCountLimit', 'saleQty', 'sellerId', 'shippingGrossWeight', 'shippingTemplateId', 'specialDeliveryRule', 'standardImages', 'standardSizeTableInfo',
    'stepPresaleDeliveryMode', 'stockType', 'unionType', 'usePlayback', 'variantIds', 'variantSequence',
]);
const KNOWN_SKU_KEYS = new Set([
    'available', 'barcode', 'barcodeAutoGenerated', 'basePriceInfo', 'baseStockInfos', 'buyable', 'couponExpireTime', 'deliveryTime', 'erpCode', 'ipq', 'isChannel', 'isGift', 'isPresale', 'isUnion',
    'itemId', 'lockFields', 'logisticsInfo', 'logisticsPlanId', 'origSkuId', 'rowNumber', 'scskuCode', 'skuId', 'skuName', 'skuVariantInfos', 'specImage', 'stockType', 'whcode',
]);
const KNOWN_PRICE_KEYS = new Set(['includeTax', 'price', 'priceInfo', 'taxType', 'originalPrice']);
const KNOWN_PRICE_INFO_KEYS = new Set(['postTax', 'preTax', 'taxAmount', 'taxRate']);
const KNOWN_STOCK_KEYS = new Set(['init', 'mainStock', 'physicalStock', 'reservedStock', 'stock', 'whcode', 'whcodeCN']);
const KNOWN_VARIANT_KEYS = new Set(['index', 'variantId', 'variantName', 'variantType', 'variantValue']);
const KNOWN_PROPERTY_KEYS = new Set(['inputType', 'propertyId', 'propertyName', 'propertyValueList']);

// ════════ the page's checks of the three adjustable fields ════════

/** The page's weighted length (`pH`, page code @1481437): every character outside Latin-1 counts 2, the rest 1. */
export const weightedLength = (text) => String(text).replace(/[^\u0000-ÿ]/g, '**').length;

/** A pattern the platform sends as text; the page builds `new RegExp(pattern, 'gi')`. A pattern that does not compile is a changed answer. */
function regexOf(pattern, what) {
    if (!nonEmptyText(pattern)) return null;
    try { return new RegExp(pattern, 'gi'); } catch { throw changed(`${what}: the platform's pattern does not compile`); }
}

/** The title rule of the render (`product.productTitle.titleRuleConfig`): minimum / maximum weighted length (the page falls back to 16 / 60), the forbidden-character pattern and its message. */
export function titleRule(render) {
    const c = render.product?.productTitle?.titleRuleConfig;
    const cfg = isObject(c) ? c : {};
    return {
        min: wholeNumber(cfg.minLengthLimit) && cfg.minLengthLimit > 0 ? cfg.minLengthLimit : 16,
        max: wholeNumber(cfg.maxLengthLimit) && cfg.maxLengthLimit > 0 ? cfg.maxLengthLimit : 60,
        regex: regexOf(cfg.pattern, '商品标题的规则'),
        message: nonEmptyText(cfg.validateErrorMessage) ? cfg.validateErrorMessage : '商品标题不能包含特殊表情',
    };
}

/** The 导购短标题 rule (`product.productTitle.itemShortTitle`): there is no local default, a limit that is not given is not checked. */
export function shortTitleRule(render) {
    const c = render.product?.productTitle?.itemShortTitle;
    const cfg = isObject(c) ? c : {};
    return {
        min: wholeNumber(cfg.minLengthLimit) && cfg.minLengthLimit > 0 ? cfg.minLengthLimit : null,
        max: wholeNumber(cfg.maxLengthLimit) && cfg.maxLengthLimit > 0 ? cfg.maxLengthLimit : null,
        regex: regexOf(cfg.shortTitleValidRegex, '导购短标题的规则'),
        message: nonEmptyText(cfg.validateErrorMessage) ? cfg.validateErrorMessage : '仅支持汉字、字母、数字和部分特殊字符',
    };
}

/**
 * 商品标题 as the page checks it (the platform prepends the brand, so the typed text carries none): the pattern, then the weighted length — the page's own messages. Returns the text
 * the page would send (line breaks removed) or throws a usage error with the page's words. The duplicate-title check is skipped for channel items by the page.
 */
export function checkTitle(text, rule) {
    const t = String(text ?? '').replace(/[\r\n]/g, '').trim();
    if (t === '') throw usageError(`请输入商品标题，${rule.min}-${rule.max}个字符（${rule.min / 2}-${rule.max / 2}个字）`);
    if (rule.regex && (rule.regex.lastIndex = 0, rule.regex.test(t))) throw usageError(rule.message);
    const n = weightedLength(t);
    if (n < rule.min) throw usageError(`至少填写${rule.min / 2}个字或${rule.min}个字符来描述您的商品 (the title counts ${n}; every non-Latin-1 character counts 2)`);
    if (n > rule.max) throw usageError(`最多填写${rule.max / 2}个字或${rule.max}个字符来描述您的商品 (the title counts ${n}; every non-Latin-1 character counts 2)`);
    return t;
}

/** 导购短标题 as the page checks it (empty is allowed by the page; this tool takes it as "not given" and never sends an empty one). */
export function checkShortTitle(text, rule) {
    const t = String(text ?? '').trim();
    if (t === '') throw usageError('--short-title needs a text (the page lets the box stay empty; this tool does not clear a short title)');
    const n = weightedLength(t);
    if (rule.min !== null && n < rule.min) throw usageError(`最少输入${rule.min / 2}个字（${rule.min}个字符）(the short title counts ${n})`);
    if (rule.max !== null && n > rule.max) throw usageError(`最多输入${rule.max / 2}个字（${rule.max}个字符）(the short title counts ${n})`);
    if (rule.regex && (rule.regex.lastIndex = 0, rule.regex.test(t))) throw usageError(rule.message);
    return t;
}

/** The limits of a SKU price in 分 (`render.price`; the page falls back to ¥1 … ¥1,000,000 when the answer has none). */
export function priceLimits(render) {
    const p = isObject(render.price) ? render.price : {};
    return { min: wholeNumber(p.minPriceLimit) ? p.minPriceLimit : 100, max: wholeNumber(p.maxPriceLimit) ? p.maxPriceLimit : 1e8 };
}

/** 元 text with at most two decimals → 分 as a whole number (no float arithmetic); null when it is not such a text. */
export function yuanToFen(text) {
    const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
    if (!m) return null;
    return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}
export const fenToYuan = (fen) => `${Math.trunc(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;

/**
 * 售价 as the page checks it (page code @1202229): at least the render's minimum, at most its maximum (the page's own words). No relation to the main item's price exists in the page.
 * Returns 分.
 */
export function checkPrice(text, limits) {
    const fen = yuanToFen(text);
    if (fen === null) throw usageError(`售价 "${text}": 元 with at most two decimals, for example 19.9`);
    if (fen < limits.min) throw usageError(`售价不能小于￥${limits.min / 100}元`);
    if (fen > limits.max) throw usageError(`售价不能大于￥${limits.max / 1e6}万元`);
    return fen;
}

/** The `--sku-price <skuId>:<元>` options → { skuId, fen }[], none twice; with the render's `limits` each price is held to them, without only its form is. */
export function parsePriceSpecs(values, limits = null) {
    const entries = (values ?? []).map((v) => String(v).trim()).filter(Boolean);
    const seen = new Set();
    return entries.map((entry) => {
        const [skuId, price, ...more] = entry.split(':');
        if (more.length || price === undefined) throw usageError(`--sku-price "${entry}": write <the main item's SKU id>:<售价 in 元>`);
        if (!isId(skuId)) throw usageError(`--sku-price "${entry}": a SKU id is 24 letters or digits`);
        if (seen.has(skuId)) throw usageError(`--sku-price lists ${skuId} twice`);
        seen.add(skuId);
        if (limits === null) {
            const fen = yuanToFen(price);
            if (fen === null || fen <= 0) throw usageError(`售价 "${price}": 元 with at most two decimals, above 0, for example 19.9`);
            return { skuId, fen };
        }
        return { skuId, fen: checkPrice(price, limits) };
    });
}

// ════════ the body ════════

/** The property's input type in the render (0 single, 2 multi) → the form's attributeValueType (1 single, 2 multi) — checked on 36 real properties; any other input type is not built. */
const ATTRIBUTE_VALUE_TYPE = Object.freeze({ 0: 1, 2: 2 });

/**
 * The item's properties as attributes. A value's id is sent only when the category's dictionary (descProperties) has that id for that property; a custom value goes without one — checked
 * on 48 real values of three items (40 in the dictionary, 8 custom multi-select values not).
 */
function attributesOf(item, render) {
    const out = [];
    const dictionary = new Map((render.category?.categoryPropertyInfo?.descProperties ?? []).map((d) => [d.propertyId, new Set((d.values ?? []).map((x) => x.valueId))]));
    const known = (propertyId, valueId) => dictionary.get(propertyId)?.has(valueId) === true;
    for (const p of item.properties ?? []) {
        const type = ATTRIBUTE_VALUE_TYPE[p.inputType];
        if (type === undefined) throw usageError(`property ${p.propertyId} has the input type ${p.inputType}, which this tool does not build`);
        const a = { attributeId: p.propertyId, attributeName: p.propertyName, attributeValueType: type, attributeUnit: p.unit?.unitName };
        const values = Array.isArray(p.propertyValueList) ? p.propertyValueList : [];
        if (type === 2) {
            a.attributeValueList = values.map((v) => ({ attributeValue: v.value, attributeValueId: known(p.propertyId, v.valueId) ? v.valueId : undefined }));
            if (a.attributeValueList.length > 0) out.push(a);
        } else if (values[0]?.value) {
            a.attributeValue = values[0].value;
            a.attributeValueId = known(p.propertyId, values[0].valueId) ? values[0].valueId : undefined;
            out.push(a);
        }
    }
    return out;
}

/** A variant value's id: the category's dictionary (sale properties, then the group leaves) when the SKU's value text is in it, else none — a custom value is sent without an id, as the page does. */
function variantValueId(render, variantId, text) {
    const info = render.category?.categoryPropertyInfo ?? {};
    const prop = (info.saleProperties ?? []).find((p) => p.propertyId === variantId);
    const direct = (prop?.values ?? []).find((v) => v.name === text);
    if (direct) return direct.valueId;
    for (const g of Object.values(info.propertyGroupMap ?? {})) {
        for (const v of g.values ?? []) {
            const leaf = (v.leafValues ?? []).find((x) => x.name === text);
            if (leaf) return leaf.valueId;
        }
    }
    return undefined;
}

/**
 * The page's body of an UNCHANGED channel-create form, plus the adjustments asked for.
 * @param {object} render   the parsed publish_render answer of the MAIN item (isChannelCreate)
 * @param {string} mainItemId
 * @param {{ title?: string, shortTitle?: string, prices?: { skuId: string, fen: number }[], shelf?: 'on'|'off' }} [adjust]
 * @returns {{ body: object, customFields: string[], changes: object }}
 */
export function buildCreateBody(render, mainItemId, adjust = {}) {
    const { item, skuList } = render.product.productDetail;
    const customFields = [];
    const changes = {};
    const name = String(item.itemName ?? '').replace(/[\r\n]/g, '') || '';
    let useName = name;
    if (adjust.title !== undefined) {
        useName = adjust.title;
        if (useName.trim() !== name.trim()) { customFields.push(...CUSTOM_TOKENS.title); changes.title = useName; }
    }
    let useShort = nonEmptyText(item.itemShortTitle) ? item.itemShortTitle.trim() : undefined;
    if (adjust.shortTitle !== undefined) {
        if (adjust.shortTitle !== (useShort ?? '')) { customFields.push(...CUSTOM_TOKENS.shortTitle); changes.shortTitle = adjust.shortTitle; }
        useShort = adjust.shortTitle;
    }
    const priceBySku = new Map((adjust.prices ?? []).map((p) => [p.skuId, p.fen]));
    for (const id of priceBySku.keys()) if (!skuList.some((s) => s.skuId === id)) throw usageError(`--sku-price names ${id}, which is not a SKU of the main item`);
    const priced = skuList.filter((s) => priceBySku.has(s.skuId) && priceBySku.get(s.skuId) !== s.basePriceInfo.price);
    if (priced.length > 0) { customFields.push(...CUSTOM_TOKENS.price); changes.prices = Object.fromEntries(priced.map((s) => [s.skuId, { from: s.basePriceInfo.price, to: priceBySku.get(s.skuId) }])); }
    let available;
    if (adjust.shelf === undefined) {
        const on = skuList.filter((s) => s.available === true).length;
        if (on !== 0 && on !== skuList.length) throw usageError(`the main item's SKUs are not all on shelf (${on} of ${skuList.length}): say whether the channel item opens for sale (--shelf on) or not (--shelf off)`);
        available = on === skuList.length;
    } else available = SHELF[adjust.shelf];
    if (available === undefined) throw usageError('--shelf is on or off');

    const leaf = item.categoryPath.at(-1);
    const skuData = skuList.map((s, i) => {
        const fen = priceBySku.has(s.skuId) ? priceBySku.get(s.skuId) : s.basePriceInfo.price;
        const edited = fen !== s.basePriceInfo.price;
        const pi = isObject(s.basePriceInfo.priceInfo) ? s.basePriceInfo.priceInfo : {};
        const stock = s.baseStockInfos[0].stock ?? 0;
        return {
            origSkuId: s.skuId,
            rowNumber: s.rowNumber ?? i + 1,
            ipq: s.ipq,
            // an edited price: the page's domestic branch sets priceInfo to {preTax: price}; an unedited one keeps what the platform gave (cents both ways)
            price: { price: fen, includeTax: false, priceInfo: edited ? { preTax: fen } : { preTax: pi.preTax, postTax: pi.postTax, taxRate: pi.taxRate, tax: pi.taxAmount } },
            erpCode: s.erpCode,
            barcode: s.barcode,
            barcodeAutoGenerated: s.barcodeAutoGenerated,
            scskuCode: s.scskuCode,
            logisticsPlanId: s.logisticsPlanId,
            specImage: s.specImage,
            deliveryTime: { type: s.deliveryTime.type, time: s.deliveryTime.time },
            variants: s.skuVariantInfos.map((v) => ({
                attributeId: v.variantId, attributeName: v.variantName, attributeType: v.variantType, attributeValue: v.variantValue, attributeValueId: variantValueId(render, v.variantId, v.variantValue),
            })),
            available,
            stockChange: stock,
            stock,
        };
    });

    const data = {
        sourceId: mainItemId,
        isChannel: true,
        categoryId: leaf.categoryId,
        isGeneralSettings: { deliveryTime: true, whcode: true, imageBindSpu: item.isGeneralSettings.imageBindSpu, imagesDesc: item.isGeneralSettings.imagesDesc, imagesDescV2: false, logisticsPlanId: item.isGeneralSettings.logisticsPlanId },
        name: useName,
        itemShortTitle: useShort,
        nutritionFacts: null,
        attributes: attributesOf(item, render),
        articleNo: item.articleNo,
        shippingTemplateId: item.shippingTemplateId,
        logisticsPlanId: skuList[0].logisticsPlanId,
        stockType: item.stockType || STOCK_TYPE.SHARE,
        qualifications: [],
        usePlayback: item.usePlayback || 0,
        deliveryMode: item.deliveryMode,
        freeReturn: item.freeReturn,
        // the old size-table store with nothing set: 1 UN_SET each (the category has no standard size table: checkMainItem)
        sizeTableType: 1,
        recommendSizeTableType: 1,
        modelTryOnSizeTableType: 1,
        variantIds: [...item.variantIds],
        mainSpecEnable: item.mainSpecEnable === 1 ? 1 : 2,
        ...(item.mainSpecEnable === 1 ? { mainSpecId: item.mainSpecId } : {}),
        skuData,
        source: 2,
        enableMultiWarehouse: Boolean(item.enableMultiWarehouse),
        channelItemCustomFields: customFields,
        images: item.images,
        imageDescriptions: item.imageDescriptions,
    };
    return { body: { itemData: [data], options: { asyncExec: true, withChild: true, retrieveResult: true }, publishMode: 1 }, customFields, changes, available };
}

// ════════ the edit form of an existing channel item (batch_update_item) ════════

/**
 * The page's body of an UNCHANGED channel-edit form, plus the adjustments asked for. The edit page loads the CHANNEL item's own render, re-sends the whole form (every SKU is the
 * render's SKU spread first, then the form's values over it), and sends the tokens of channelItemCustomFields the item already has — the page maps a server token to its page key
 * by the FIRST token of the key's group and expands the whole group again — plus those of the fields it changed. The page adds a client-made `uid` to each skuVariantInfos entry
 * (six random characters): it is not sent here (the platform has not been seen to read it).
 * @param {object} render    the parsed publish_render answer of the CHANNEL item (publishType 2, no isChannelCreate)
 * @param {string} itemId    the channel item's id
 * @param {{ title?: string, shortTitle?: string, prices?: { skuId: string, fen: number }[] }} [adjust]  prices are keyed by the CHANNEL item's SKU id
 */
export function buildEditBody(render, itemId, adjust = {}) {
    const { item, skuList } = render.product.productDetail;
    const existing = Array.isArray(item.channelItemCustomFields) ? item.channelItemCustomFields : [];
    const tokenProblems = customTokenProblems(existing);
    if (tokenProblems.length) throw usageError(tokenProblems.join('; '));
    const keys = Object.entries({ itemName: CUSTOM_TOKENS.title, itemShortTitle: CUSTOM_TOKENS.shortTitle, priceInfo: CUSTOM_TOKENS.price }).filter(([, tokens]) => existing.includes(tokens[0])).map(([k]) => k);
    const changes = {};
    const name = String(item.itemName ?? '').replace(/[\r\n]/g, '') || '';
    let useName = name;
    if (adjust.title !== undefined && adjust.title !== name) { useName = adjust.title; changes.title = adjust.title; if (!keys.includes('itemName')) keys.push('itemName'); }
    let useShort = nonEmptyText(item.itemShortTitle) ? item.itemShortTitle.trim() : undefined;
    if (adjust.shortTitle !== undefined && adjust.shortTitle !== (useShort ?? '')) { useShort = adjust.shortTitle; changes.shortTitle = adjust.shortTitle; if (!keys.includes('itemShortTitle')) keys.push('itemShortTitle'); }
    const priceBySku = new Map((adjust.prices ?? []).map((p) => [p.skuId, p.fen]));
    for (const id of priceBySku.keys()) if (!skuList.some((s) => s.skuId === id)) throw usageError(`--sku-price names ${id}, which is not a SKU of this channel item`);
    const priced = skuList.filter((s) => priceBySku.has(s.skuId) && priceBySku.get(s.skuId) !== s.basePriceInfo.price);
    if (priced.length > 0) { changes.prices = Object.fromEntries(priced.map((s) => [s.skuId, { from: s.basePriceInfo.price, to: priceBySku.get(s.skuId) }])); if (!keys.includes('priceInfo')) keys.push('priceInfo'); }
    const tokenOf = { itemName: CUSTOM_TOKENS.title, itemShortTitle: CUSTOM_TOKENS.shortTitle, priceInfo: CUSTOM_TOKENS.price };
    const customFields = keys.flatMap((k) => tokenOf[k]);

    const leaf = item.categoryPath.at(-1);
    const skuData = skuList.map((s, i) => {
        const fen = priceBySku.has(s.skuId) ? priceBySku.get(s.skuId) : s.basePriceInfo.price;
        const edited = fen !== s.basePriceInfo.price;
        const pi = isObject(s.basePriceInfo.priceInfo) ? s.basePriceInfo.priceInfo : {};
        const stock = s.baseStockInfos[0].stock ?? 0;
        return {
            ...s,
            itemId,
            skuId: s.skuId,
            origSkuId: s.origSkuId,
            rowNumber: s.rowNumber ?? i + 1,
            ipq: s.ipq,
            price: {
                price: fen, originPrice: undefined, includeTax: false, priceInfo: edited ? { preTax: fen } : { preTax: pi.preTax, postTax: pi.postTax, taxRate: pi.taxRate, tax: pi.taxAmount },
                taxType: s.basePriceInfo.taxType, membershipPrice: s.basePriceInfo.membershipPrice,
            },
            erpCode: s.erpCode,
            barcode: s.barcode,
            barcodeAutoGenerated: s.barcodeAutoGenerated,
            scskuCode: s.scskuCode,
            logisticsPlanId: s.logisticsPlanId,
            specImage: s.specImage,
            deliveryTime: { type: s.deliveryTime.type, time: s.deliveryTime.time },
            variants: s.skuVariantInfos.map((v) => ({
                attributeId: v.variantId, attributeName: v.variantName, attributeType: v.variantType, attributeValue: v.variantValue, attributeValueId: variantValueId(render, v.variantId, v.variantValue),
            })),
            available: Boolean(s.available),
            lockFields: s.lockFields,
            stockChange: 0,
            stock,
        };
    });
    const data = {
        itemId,
        sourceId: item.origItemId,
        isChannel: true,
        categoryId: leaf.categoryId,
        isGeneralSettings: { deliveryTime: true, whcode: true, imageBindSpu: item.isGeneralSettings.imageBindSpu, imagesDesc: item.isGeneralSettings.imagesDesc, imagesDescV2: false, logisticsPlanId: item.isGeneralSettings.logisticsPlanId },
        recommendBrandId: '-1',
        name: useName,
        itemShortTitle: useShort,
        nutritionFacts: null,
        attributes: attributesOf(item, render),
        articleNo: item.articleNo,
        shippingTemplateId: item.shippingTemplateId,
        shippingGrossWeight: item.shippingGrossWeight,
        logisticsPlanId: skuList[0].logisticsPlanId,
        stockType: item.stockType || STOCK_TYPE.SHARE,
        qualifications: [],
        usePlayback: item.usePlayback || 0,
        deliveryMode: item.deliveryMode,
        freeReturn: item.freeReturn,
        sizeTableType: 1,
        recommendSizeTableType: 1,
        modelTryOnSizeTableType: 1,
        variantIds: [...item.variantIds],
        mainSpecEnable: item.mainSpecEnable === 1 ? 1 : 2,
        ...(item.mainSpecEnable === 1 ? { mainSpecId: item.mainSpecId } : {}),
        skuData,
        source: 2,
        enableMultiWarehouse: Boolean(item.enableMultiWarehouse),
        channelItemCustomFields: customFields,
        images: item.images,
        imageDescriptions: item.imageDescriptions,
    };
    return { body: { itemData: [data], itemOptions: { asyncExec: true, withChild: true, retrieveResult: true } }, customFields, changes };
}

// ════════ reading a render: the facts a command shows and the read-back compares ════════

const tokenSet = (list) => [...new Set(Array.isArray(list) ? list : [])].sort();

const byText = (a, b) => { const x = JSON.stringify(a); const y = JSON.stringify(b); return x < y ? -1 : x > y ? 1 : 0; };

/**
 * The parts of an item's form that a channel create copies from the main item and a channel edit sends back as it read them: what the read-back compares as a whole (edit) or reports
 * (create: the platform may store a copy differently). Part by part so a difference names where it is. Identifiers only — no titles, no links, no prices.
 */
export function formFacts(render) {
    const { item, skuList } = render.product.productDetail;
    const imageKey = (i) => (isObject(i) ? (i.materialId ?? i.path ?? i.link ?? null) : null);
    const list = (v) => (Array.isArray(v) ? v : []);
    return {
        category: list(item.categoryPath).length ? list(item.categoryPath).at(-1)?.categoryId ?? null : null,
        fulfilment: [item.articleNo ?? null, item.shippingTemplateId ?? null, skuList[0]?.logisticsPlanId ?? null, item.freeReturn ?? null, item.usePlayback ?? null, item.deliveryMode ?? null],
        images: list(item.images).map(imageKey),
        descriptions: list(item.imageDescriptions).map(imageKey),
        // the platform lists a new channel item's properties (and a property's values) in an order of its own — seen on the first create of 2026-10-19 with every id and value the main item's —, so
        // they are compared as sets: sorted by their text, never by position
        properties: list(item.properties).map((p) => [p.propertyId ?? null, list(p.propertyValueList).map((v) => [v.valueId ?? null, v.value ?? null]).sort(byText)]).sort(byText),
        variants: [...list(item.variantIds)],
        skus: skuList.map((s) => [s.origSkuId ?? s.skuId, s.barcode ?? null, s.erpCode ?? null, s.scskuCode ?? null, s.deliveryTime?.type ?? null, s.deliveryTime?.time ?? null, imageKey(s.specImage), list(s.skuVariantInfos).map((v) => [v.variantId ?? null, v.variantValue ?? null])]),
    };
}
/** One text for the whole form (sha1 of the parts; a digest, not a secret). */
export const formDigest = (facts) => createHash('sha1').update(JSON.stringify(facts)).digest('hex');
/** The names of the parts in which two forms differ. */
export const formDiff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

/** The item facts of ANY item's render (a main item's or a channel item's): ids, title, short title, tokens, mode and the SKU rows with prices in 分. */
export function readItemRender(render, what = '商品') {
    const { item, skuList } = render.product.productDetail;
    if (!isId(item.itemId)) throw changed(`${what}: the item has no id`);
    if (typeof item.itemName !== 'string') throw changed(`${what}: the item has no name`);
    const skus = skuList.map((s, i) => {
        if (!isId(s.skuId)) throw changed(`${what}: SKU ${i} has no id`);
        const info = s.basePriceInfo;
        if (!isObject(info) || !wholeNumber(info.price)) throw changed(`${what}: SKU ${s.skuId} has no whole-number price in 分`);
        if (s.origSkuId !== undefined && !isId(s.origSkuId)) throw changed(`${what}: SKU ${s.skuId} has a bad origSkuId`);
        const stocks = Array.isArray(s.baseStockInfos) ? s.baseStockInfos : [];
        return {
            skuId: s.skuId, origSkuId: s.origSkuId ?? null, rowNumber: s.rowNumber ?? i + 1, price: info.price,
            originalPrice: wholeNumber(info.originalPrice) && info.originalPrice !== 0 ? info.originalPrice : null,
            available: typeof s.available === 'boolean' ? s.available : null, buyable: typeof s.buyable === 'boolean' ? s.buyable : null,
            stock: stocks.length === 1 && wholeNumber(stocks[0].stock) ? stocks[0].stock : null, mainStock: stocks.length === 1 && wholeNumber(stocks[0].mainStock) ? stocks[0].mainStock : null,
            lockFields: Array.isArray(s.lockFields) ? s.lockFields : [], isPresale: Boolean(s.isPresale),
        };
    });
    return {
        itemId: item.itemId, origItemId: isId(item.origItemId) ? item.origItemId : null, isChannel: item.isChannel === true,
        title: item.itemName, shortTitle: nonEmptyText(item.itemShortTitle) ? item.itemShortTitle : null,
        customFields: Array.isArray(item.channelItemCustomFields) ? tokenSet(item.channelItemCustomFields) : null,
        stockType: wholeNumber(item.stockType) ? item.stockType : null, auditStatusList: Array.isArray(item.auditStatusList) ? item.auditStatusList : [],
        needSyncCategory: Boolean(item.needSyncCategory), groupChat: Boolean(item.groupChatChannelItem), locked: Array.isArray(item.lockInfoList) && item.lockInfoList.length > 0,
        reachChannelItemCountLimit: item.reachChannelItemCountLimit === true, imageCount: Array.isArray(item.images) ? item.images.length : null, descriptionImageCount: Array.isArray(item.imageDescriptions) ? item.imageDescriptions.length : null,
        form: formFacts(render),
        skus,
    };
}

/** What an existing channel item must be for the edit: a channel item of the 2.0 kind (the page sends the others to GoodEdit), not locked, not group-chat, not waiting for a category sync. */
export function checkChannelItem(read, channelItemId) {
    const blocked = [];
    const unsupported = [];
    if (read.itemId !== channelItemId) blocked.push('the render answers another item than the one asked for');
    if (!read.isChannel) blocked.push('this is not a channel item (isChannel is false): it is edited with the ordinary 商品管理 edit');
    if (read.customFields === null) blocked.push('this channel item has no channelItemCustomFields: the page sends it to the old edit form (GoodEdit), which this tool does not build');
    if (read.groupChat) blocked.push('群聊渠道商品不支持渠道品2.0的同步编辑');
    if (read.needSyncCategory) blocked.push('主商品类目已变更，请先同步类目方可继续修改');
    if (read.locked) unsupported.push('the channel item has locks (活动 / 定金预售): a price change is refused by the page then');
    unsupported.push(...customTokenProblems(read.customFields));
    if (read.stockType !== STOCK_TYPE.SHARE) unsupported.push('the channel item is not on 共享库存');
    if (read.auditStatusList.length > 0) unsupported.push('the channel item has audit / punishment records');
    return { blocked, unsupported };
}

// ════════ the task of a create / edit ════════

/** The task of batch_create_item / batch_update_item as GET query_task_status answers it (page code @915421): status 1 INIT, 2 RUNNING, 3 FINISHED, 4 TIMEOUT, 5 EXCEPTION. */
export function readItemTask(data, { taskId } = {}) {
    const what = 'query_task_status';
    if (!isObject(data)) throw changed(`${what}: data is not an object`);
    const verdict = data.response;
    if (isObject(verdict) && verdict.success === false) {
        throw new XhsError('PLATFORM_ERROR', `${what} answered ok but its inner response says failure (code ${verdict.code ?? '-'}): ${verdict.msg || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
    const task = data.task;
    if (!isObject(task)) throw changed(`${what}: the answer has no task object`);
    if (taskId !== undefined && typeof task.id === 'string' && task.id.toLowerCase() !== String(taskId).toLowerCase()) throw changed(`${what}: the answer is about task ${task.id}, not the one asked (${taskId})`);
    if (!wholeNumber(task.status)) throw changed(`${what}: task.status is not a whole number`);
    const problems = [];
    const result = isObject(task.result) ? task.result : null;
    let extra = null;
    if (result && nonEmptyText(result.extraJson)) {
        try { extra = JSON.parse(result.extraJson); } catch { problems.push('result.extraJson is not JSON (the page swallows that and calls the task a success)'); }
        if (extra !== null && !isObject(extra)) { problems.push('result.extraJson is not an object'); extra = null; }
    }
    const itemIds = Array.isArray(extra?.itemIds) ? extra.itemIds.filter(isId) : [];
    const failData = Array.isArray(extra?.failData) ? extra.failData.filter(isObject).map((f) => ({ name: typeof f.name === 'string' ? f.name : null, message: typeof f.message === 'string' ? f.message : null })) : [];
    return {
        id: typeof task.id === 'string' ? task.id : null, status: task.status, statusName: TASK_STATUS[task.status] ?? null, final: [3, 4, 5].includes(task.status), exception: task.status === 4 || task.status === 5,
        message: result && typeof result.msg === 'string' ? result.msg : null, code: result && wholeNumber(result.code) ? result.code : null,
        itemIds, failData, extraKeys: extra ? Object.keys(extra).sort() : [], problems,
    };
}

/** The task id of a create / edit answer (`taskId`); absent is the page's "未能找到 Task Id". */
export function taskIdOf(data) {
    const v = isObject(data) ? data.taskId : undefined;
    if (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v)) return v;
    return Number.isSafeInteger(v) && v > 0 ? String(v) : null;
}

/** Follow a task with reads only: wait one interval before each read (the page: 800 ms), stop at a final status. */
export async function followItemTask({ readStatus, taskId, sleep, maxPolls = 150, intervalMs = 800 }) {
    let task = null;
    for (let polls = 1; polls <= maxPolls; polls += 1) {
        await sleep(intervalMs);
        task = readItemTask(await readStatus(taskId), { taskId });
        if (task.final) return { task, polls, settled: true };
    }
    return { task, polls: maxPolls, settled: false };
}

/**
 * What a followed task says: a refusal (a failData, code 301), notes (still running, no id, 备案), the new item's id (`extraJson.itemIds[0]`) and every id the task named (`itemIds`).
 * A refusal does not say the item was not made — whatever the task itself named is kept in every branch, and the read-back of that item decides whether it exists.
 */
export function itemTaskVerdict(followed, { create = true } = {}) {
    const t = followed?.task;
    const notes = [];
    if (!t) return { refused: null, notes: ['the task was not followed (no task id in the answer): the item list below is the only evidence'], itemId: null, itemIds: [] };
    if (!followed.settled) return { refused: null, notes: [`the task was still ${t.statusName ?? 'running'} after ${followed.polls} reads: it is not sent again — read the item later`], itemId: null, itemIds: [] };
    const named = t.itemIds;
    const several = create && named.length > 1 ? `the task names ${named.length} item ids (${named.join(', ')}): the first is read back, as the page does — the others are not looked at, and each is a channel item that was made: delete the ones that are not wanted` : null;
    if (t.exception) {
        // TIMEOUT / EXCEPTION say the task did not complete, not that nothing was made: the item list and the item's render decide, and the operator is told not to send again
        notes.push(`the task finished ${t.statusName}${t.message ? `: ${t.message.replace(/\n/g, '; ')}` : ''} — whether the item was ${create ? 'made' : 'changed'} is not known; it is not sent again, read it back later`);
        if (several) notes.push(several);
        return { refused: null, notes, itemId: named[0] ?? null, itemIds: named };
    }
    if (t.code === 301 && t.message) return { refused: `the platform refused: ${t.message}`, notes: several ? [...notes, several] : notes, itemId: named[0] ?? null, itemIds: named };
    if (t.failData.length > 0) {
        const other = t.failData.find((f) => f.name === 'other' && f.message);
        const text = other ? other.message : t.failData.map((f) => `${f.name ?? '?'}: ${f.message ?? '(no message)'}`).join('; ');
        return { refused: `the task finished with failures — ${text}`, notes: several ? [...notes, several] : notes, itemId: named[0] ?? null, itemIds: named };
    }
    if (t.code === 302) notes.push('未备案的商品无法上架，请尽快备案 (task code 302)');
    else if (t.code !== null && ![0, 200, 301].includes(t.code)) notes.push(`the task's result carries code ${t.code}${t.message ? ` (${t.message.replace(/\n/g, '; ')})` : ''}, a code this tool has not seen`);
    for (const p of t.problems) notes.push(p);
    if (create && named.length === 0) notes.push('the finished task names no item id (extraJson.itemIds is empty): the new item is looked for among the main item\'s channel items');
    if (several) notes.push(several);
    return { refused: null, notes, itemId: named[0] ?? null, itemIds: named };
}

// ════════ what was asked, what was read back ════════

/** The shelf state of SKU flags as one value: true (all on), false (all off), 'mixed'; undefined when a flag is not a boolean (the read-back then does not carry it). */
export function shelfOf(flags) {
    if (!flags.every((f) => typeof f === 'boolean')) return undefined;
    return flags.every(Boolean) ? true : flags.some(Boolean) ? 'mixed' : false;
}

/**
 * What a create or an edit asked for, in the terms of observedItem: the item's origin, title, short title, tokens, SKUs (keyed by the MAIN SKU id) with each price in 分, the shelf state, and —
 * when given — the counts of images and description images, the stock mode and the digest of the form (an edit sends the rest of the form back as it read it: it must read back the same).
 */
export function requestedItem({ origItemId, title, shortTitle, customFields, prices, skuKeys, available, imageCount, descriptionImageCount, stockType, form }) {
    return {
        ...(origItemId !== undefined ? { origItemId } : {}),
        isChannel: true,
        title,
        shortTitle: shortTitle ?? null,
        customFields: tokenSet(customFields),
        ...(skuKeys ? { skuKeys: [...skuKeys].sort() } : {}),
        ...Object.fromEntries(Object.entries(prices ?? {}).map(([k, fen]) => [`price:${k}`, fen])),
        ...(available !== undefined ? { available } : {}),
        ...(imageCount !== undefined ? { imageCount } : {}),
        ...(descriptionImageCount !== undefined ? { descriptionImageCount } : {}),
        ...(stockType !== undefined ? { stockType } : {}),
        ...(form !== undefined ? { form } : {}),
    };
}

/** The read-back of a channel item in the same terms: SKU rows are keyed by their MAIN SKU (origSkuId), which is what the user names. */
export function observedItem(read) {
    const keyOf = (s) => s.origSkuId ?? s.skuId;
    const out = {
        origItemId: read.origItemId, isChannel: read.isChannel, title: read.title, shortTitle: read.shortTitle, customFields: read.customFields ?? [], skuKeys: read.skus.map(keyOf).sort(),
        ...Object.fromEntries(read.skus.map((s) => [`price:${keyOf(s)}`, s.price])),
        imageCount: read.imageCount, descriptionImageCount: read.descriptionImageCount, stockType: read.stockType, form: formDigest(read.form),
    };
    const shelf = shelfOf(read.skus.map((s) => s.available));
    if (shelf !== undefined) out.available = shelf;
    return out;
}

// ════════ the registry's checks of the two writes ════════

const SIDE_OPTIONS = ['asyncExec', 'withChild', 'retrieveResult'];
/** The keys of the form's body the page sends for a plain physical item (the three real create bodies and the real edit body carry exactly these, in this order). */
const FORM_KEYS = [
    'sourceId', 'isChannel', 'categoryId', 'isGeneralSettings', 'name', 'itemShortTitle', 'nutritionFacts', 'attributes', 'articleNo', 'shippingTemplateId', 'shippingGrossWeight', 'logisticsPlanId',
    'stockType', 'qualifications', 'usePlayback', 'deliveryMode', 'freeReturn', 'sizeTableType', 'recommendSizeTableType', 'modelTryOnSizeTableType', 'variantIds', 'mainSpecEnable', 'mainSpecId',
    'skuData', 'source', 'enableMultiWarehouse', 'channelItemCustomFields', 'images', 'imageDescriptions',
];
const FORM_REQUIRED = ['sourceId', 'isChannel', 'categoryId', 'name', 'stockType', 'skuData', 'source', 'channelItemCustomFields', 'images', 'imageDescriptions'];
const CREATE_SKU_KEYS = ['origSkuId', 'rowNumber', 'ipq', 'price', 'erpCode', 'barcode', 'barcodeAutoGenerated', 'scskuCode', 'logisticsPlanId', 'specImage', 'deliveryTime', 'variants', 'available', 'stockChange', 'stock'];

const onlyKeys = (o, allowed, what, required = []) => {
    if (!isObject(o)) return `${what} must be an object`;
    const extra = Object.keys(o).filter((k) => !allowed.includes(k));
    if (extra.length) return `${what} carries ${extra.join(', ')}: the page's form for this case has ${allowed.join(', ')} only`;
    const missing = required.filter((k) => o[k] === undefined);
    return missing.length ? `${what} lacks ${missing.join(', ')}` : null;
};

const sideOptionsProblem = (o, name) => onlyKeys(o, SIDE_OPTIONS, name, SIDE_OPTIONS)
    ?? (SIDE_OPTIONS.every((k) => o[k] === true) ? null : `${name} must be exactly {asyncExec: true, withChild: true, retrieveResult: true}: the asynchronous form that answers a task id is the only one built`);

function tokensProblem(list) {
    if (!Array.isArray(list)) return 'channelItemCustomFields must be a list';
    const bad = list.filter((t) => !TOKEN_SET.has(t));
    if (bad.length) return `channelItemCustomFields carries ${bad.map(String).join(', ')}: this tool customises the title, the short title and the price only (${[...TOKEN_SET].join(', ')})`;
    if (new Set(list).size !== list.length) return 'channelItemCustomFields lists a token twice';
    const price = CUSTOM_TOKENS.price.filter((t) => list.includes(t));
    if (price.length !== 0 && price.length !== CUSTOM_TOKENS.price.length) return `the price tokens go together (${CUSTOM_TOKENS.price.join(', ')}), as the page sends them`;
    return null;
}

function textProblem(v, what, { optional = false } = {}) {
    if (v === undefined && optional) return null;
    if (typeof v !== 'string' || v.trim() === '') return `${what} must be a text`;
    if (/[\r\n]/.test(v)) return `${what} must not contain a line break`;
    if (v.length > 200) return `${what} is longer than any title the page lets through`;
    return null;
}

const wholePositive = (v) => Number.isSafeInteger(v) && v > 0;

function formProblem(d, { edit }) {
    const keys = edit ? [...FORM_KEYS, 'itemId', 'recommendBrandId'] : FORM_KEYS;
    return onlyKeys(d, keys, 'itemData[0]', edit ? [...FORM_REQUIRED, 'itemId'] : FORM_REQUIRED)
        ?? (d.isChannel === true ? null : 'isChannel must be true')
        ?? (isId(d.sourceId) ? null : 'sourceId must be the main item\'s id of 24 letters or digits')
        ?? (edit ? (isId(d.itemId) ? null : 'itemId must be the channel item\'s id of 24 letters or digits') : null)
        ?? ((typeof d.categoryId === 'string' && d.categoryId !== '') || wholePositive(d.categoryId) ? null : 'categoryId must be the category\'s id')
        ?? textProblem(d.name, 'name') ?? textProblem(d.itemShortTitle, 'itemShortTitle', { optional: true })
        ?? (d.stockType === STOCK_TYPE.SHARE ? null : `stockType must be ${STOCK_TYPE.SHARE} (共享库存): the stock of a channel item is the main item's`)
        ?? (d.source === 2 ? null : 'source must be 2, as the page sends it')
        ?? (Array.isArray(d.qualifications) && d.qualifications.length === 0 ? null : 'qualifications must be []: no real body with a qualification was checked')
        ?? (Array.isArray(d.images) ? null : 'images must be a list') ?? (Array.isArray(d.imageDescriptions) ? null : 'imageDescriptions must be a list')
        ?? tokensProblem(d.channelItemCustomFields);
}

function priceProblem(p, what) {
    if (!isObject(p)) return `${what}.price must be an object`;
    return (wholePositive(p.price) ? null : `${what}.price.price must be a whole number of 分 above 0`)
        ?? (p.includeTax === false ? null : `${what}.price.includeTax must be false (no tax-included price is built)`);
}

/** The body of POST batch_create_item as the page builds a channel create: one item, each SKU the main SKU's id (origSkuId) and no SKU or item id of its own, the asynchronous options. */
export function channelCreateProblem(b) {
    const top = onlyKeys(b, ['itemData', 'options', 'publishMode'], 'the body', ['itemData', 'options', 'publishMode']);
    if (top) return top;
    if (b.publishMode !== 1) return 'publishMode must be 1, as the page sends it';
    const opt = sideOptionsProblem(b.options, 'options');
    if (opt) return opt;
    if (!Array.isArray(b.itemData) || b.itemData.length !== 1) return 'itemData must hold exactly one item: one channel item per request';
    const d = b.itemData[0];
    const form = formProblem(d, { edit: false });
    if (form) return form;
    if (d.nutritionFacts !== null) return 'nutritionFacts must be null, as the page sends it';
    if (!Array.isArray(d.skuData) || d.skuData.length === 0) return 'skuData must list the SKUs';
    const seen = new Set();
    for (const [i, s] of d.skuData.entries()) {
        const what = `skuData[${i}]`;
        const p = onlyKeys(s, CREATE_SKU_KEYS, what, ['origSkuId', 'price', 'available', 'stock', 'stockChange']);
        if (p) return p;
        if (!isId(s.origSkuId)) return `${what}.origSkuId must be the main SKU's id of 24 letters or digits`;
        if (seen.has(s.origSkuId)) return `${what}: the main SKU ${s.origSkuId} is listed twice`;
        seen.add(s.origSkuId);
        const pr = priceProblem(s.price, what);
        if (pr) return pr;
        if (typeof s.available !== 'boolean') return `${what}.available must be true or false`;
        if (!Number.isSafeInteger(s.stock) || s.stock < 0 || s.stockChange !== s.stock) return `${what}: stock and stockChange must be the same whole number, 0 or more (共享库存: the main SKU's stock)`;
    }
    return null;
}

/** The body of POST batch_update_item as the page builds a channel edit: one item, the whole form, each SKU the channel item's own (skuId, and the item's itemId). */
export function channelEditProblem(b) {
    const top = onlyKeys(b, ['itemData', 'itemOptions'], 'the body', ['itemData', 'itemOptions']);
    if (top) return top;
    const opt = sideOptionsProblem(b.itemOptions, 'itemOptions');
    if (opt) return opt;
    if (!Array.isArray(b.itemData) || b.itemData.length !== 1) return 'itemData must hold exactly one item: one channel item per request';
    const d = b.itemData[0];
    const form = formProblem(d, { edit: true });
    if (form) return form;
    if (!Array.isArray(d.skuData) || d.skuData.length === 0) return 'skuData must list the SKUs';
    const seen = new Set();
    for (const [i, s] of d.skuData.entries()) {
        const what = `skuData[${i}]`;
        if (!isObject(s)) return `${what} must be an object`;
        if (!isId(s.skuId)) return `${what}.skuId must be the channel SKU's id of 24 letters or digits`;
        if (seen.has(s.skuId)) return `${what}: the SKU ${s.skuId} is listed twice`;
        seen.add(s.skuId);
        if (s.itemId !== d.itemId) return `${what}.itemId must be the item's own id`;
        if (s.deleted === true) return `${what} says deleted: an edit does not carry a deleted SKU`;
        const pr = priceProblem(s.price, what);
        if (pr) return pr;
        if (typeof s.available !== 'boolean') return `${what}.available must be true or false`;
        if (!Number.isSafeInteger(s.stock) || s.stock < 0) return `${what}.stock must be a whole number, 0 or more`;
        if (s.stockChange !== 0) return `${what}.stockChange must be 0: an edit of a channel item does not change the stock (it is the main item's)`;
    }
    return null;
}
