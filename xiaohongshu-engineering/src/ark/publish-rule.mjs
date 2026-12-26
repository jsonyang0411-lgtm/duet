// 商品 · 类目发布规则 (the platform's publish rule of one category): request builder and strict reader. Pure — no browser, no network.
//
//   POST product/get_product_publish_rule {categoryId}   (camelCase, transform:false)
//     → data {priceRule: {minPrice, maxPrice}, propertyRule: {maxSalePropertySize}}        (answers code 200 / success true / msg "ok"; no inner verdict)
//   an id the platform does not know: HTTP 200, code 500, success false, 「该类目不存在或不是二级类目，请检查后重试」, data null — a legitimate "no", not a failure of the read
//
// Who asks it (page code): the 商品管理 list's price editor (itemark chunk 832, module 48723 `es`) reads it once per category of the SKUs it opens and uses priceRule.minPrice /
// maxPrice (分; the page shows them /100, VQ) to refuse a 售卖价 outside [min, max] — with its own fallbacks of 0.1 元 and 10万元 when the read fails; and the legacy 发布商品 form
// (ark-app-item main chunk, getProductPublishRule) uses the same pair plus propertyRule.maxSalePropertySize as the most sale-property (规格) dimensions the category allows
// (its fallback is 2). Nothing is changed by the read.
//
// UNITS. minPrice / maxPrice are 分 (integers). Two independent sources: the page divides them by 100 (module VQ) and compares with a price in 元, and the values read from the
// platform (10 and 10000000) equal the page's own fallback constants 0.1 元 and 100000 元 expressed in 分 (seen 2026-10-13); the SKU prices of the same account (`item-skus`,
// 分) sit inside the range. maxSalePropertySize is a count of spec dimensions.

import { XhsError, usageError } from '../errors.mjs';

export const RULE_APP = 'itemark';
export const RULE_PATH = 'edith:/product/get_product_publish_rule';

export const ruleBody = (categoryId) => ({ categoryId });

/** The platform's refusal of an unknown category, as seen: HTTP 200 + code 500 + success false + these words. readPlatform's `refusals` takes exactly this combination. */
export const UNKNOWN_CATEGORY_REFUSAL = Object.freeze({ message: '该类目不存在或不是二级类目，请检查后重试', code: 500, httpStatus: 200 });

const CATEGORY_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function checkCategoryId(text) {
    const s = String(text).trim();
    if (!CATEGORY_ID.test(s)) throw usageError(`"${s.slice(0, 40)}" is not a category id (letters, digits, - and _; at most 64)`);
    return s;
}

/** `--category a,b` / repeated → distinct ids, 1 to 20. */
export function categoryList(value) {
    const ids = [...new Set([].concat(value ?? []).flatMap((v) => String(v).split(/[,，]/)).map((v) => v.trim()).filter(Boolean))];
    return ids.map(checkCategoryId);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page (or the 发布商品 form) and compare. Nothing was returned.' });

/**
 * get_product_publish_rule's `data` → the rule: { priceRule: {minPrice, maxPrice, minYuan, maxYuan}, propertyRule: {maxSalePropertySize} }. Both blocks and each of their
 * numbers must be there as integers (≥ 0): the page tolerates a missing block with its own default, which is a display fallback and not what the platform enforces, so a
 * missing one is a changed answer here. The relation min ≤ max is not asserted: no rule of the platform says it was seen to fail.
 */
export function readPublishRule(data, categoryId) {
    if (!isObject(data)) throw changed(`get_product_publish_rule (${categoryId}): the answer's data is not an object`);
    const price = data.priceRule;
    const prop = data.propertyRule;
    if (!isObject(price)) throw changed(`get_product_publish_rule (${categoryId}): the answer has no priceRule object`);
    if (!isObject(prop)) throw changed(`get_product_publish_rule (${categoryId}): the answer has no propertyRule object`);
    for (const k of ['minPrice', 'maxPrice']) {
        if (!Number.isSafeInteger(price[k]) || price[k] < 0) throw changed(`get_product_publish_rule (${categoryId}): priceRule.${k} is not a non-negative integer`);
    }
    if (!Number.isSafeInteger(prop.maxSalePropertySize) || prop.maxSalePropertySize < 0) {
        throw changed(`get_product_publish_rule (${categoryId}): propertyRule.maxSalePropertySize is not a non-negative integer`);
    }
    return {
        categoryId,
        priceRule: { minPrice: price.minPrice, maxPrice: price.maxPrice, minYuan: price.minPrice / 100, maxYuan: price.maxPrice / 100 },
        propertyRule: { maxSalePropertySize: prop.maxSalePropertySize },
    };
}

export const RULE_UNITS = Object.freeze({
    priceRule: '分 (integers, as the platform sends them): minPrice / maxPrice bound the 售卖价 the page lets a seller set for a SKU of the category; minYuan / maxYuan are the same /100. The page shows them /100 (VQ) and its own fallbacks (0.1 元, 10万元) equal 10 and 10000000 here.',
    propertyRule: 'maxSalePropertySize: the most sale-property (规格) dimensions a SKU of the category may have (the 发布商品 form\'s maxVariantCount; its fallback is 2).',
});
