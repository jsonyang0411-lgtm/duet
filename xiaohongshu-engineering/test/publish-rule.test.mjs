// `publish-rule` — a category's publish rule (get_product_publish_rule) — against a simulated platform: the page's body, the strict reading of the rule, the platform's refusal of an
// unknown category as a per-category result (the others are still read), the item → category resolution through the 商品管理 list, and the XYS hint over HTTP. Made-up values only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RULE_PATH, RULE_UNITS, UNKNOWN_CATEGORY_REFUSAL, categoryList, checkCategoryId, readPublishRule, ruleBody } from '../src/ark/publish-rule.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/publish-rule.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/product-supplement-shapes.json', import.meta.url), 'utf8'));
const RULE = '/api/edith/product/get_product_publish_rule';
const LIST = '/api/edith/product/search_item_v2';

/**
 * cfg.rules: categoryId → answer (default: the fixture's rule); cfg.items: itemId → category_id (an item absent from it is not in the list); cfg.stray: the list answers
 * an item that was not asked for; cfg.noCategory: item ids whose row has no category_id.
 */
function platform(cfg = {}) {
    const st = { rules: [], lists: [] };
    const handler = (r) => {
        if (r.pathname === RULE) {
            st.rules.push(r.body);
            const a = (cfg.rules ?? {})[r.body.categoryId];
            return a ?? FX.rule;
        }
        if (r.pathname === LIST) {
            st.lists.push(r.body);
            const ids = r.body.search_filter.item_ids ?? [];
            const items = ids.filter((id) => Object.hasOwn(cfg.items ?? {}, id)).map((id) => ({ item_id: id, ...((cfg.noCategory ?? []).includes(id) ? {} : { category_id: cfg.items[id] }) }));
            if (cfg.stray) items.push({ item_id: 'item-stray', category_id: 'cat-x' });
            return ok({ total: items.length, items });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
async function run(opts = {}, cfg = {}, ctxOpts = {}) {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st, ctxOpts };
}
const failing = async (opts, cfg, check) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...opts }, h.ctx), check);
    return { h, st: p.st };
};

// ════════ the reader ════════

test('the rule: both blocks and every number must be there as integers; the 元 values are the 分 /100', () => {
    const r = readPublishRule(FX.rule.data, 'cat-L2');
    assert.deepEqual(r, {
        categoryId: 'cat-L2',
        priceRule: { minPrice: 10, maxPrice: 10000000, minYuan: 0.1, maxYuan: 100000 },
        propertyRule: { maxSalePropertySize: 2 },
    });
    const d = FX.rule.data;
    assert.equal(readPublishRule({ priceRule: { minPrice: 0, maxPrice: 0 }, propertyRule: { maxSalePropertySize: 0 } }, 'c').priceRule.maxYuan, 0, 'real zeros are zeros');
    for (const bad of [
        null, [], {}, { priceRule: d.priceRule }, { propertyRule: d.propertyRule }, { priceRule: [], propertyRule: d.propertyRule },
        { priceRule: { minPrice: 10 }, propertyRule: d.propertyRule }, { priceRule: { maxPrice: 10 }, propertyRule: d.propertyRule },
        { priceRule: { minPrice: '10', maxPrice: 100 }, propertyRule: d.propertyRule }, { priceRule: { minPrice: 1.5, maxPrice: 100 }, propertyRule: d.propertyRule },
        { priceRule: { minPrice: -1, maxPrice: 100 }, propertyRule: d.propertyRule }, { priceRule: d.priceRule, propertyRule: {} },
        { priceRule: d.priceRule, propertyRule: { maxSalePropertySize: '2' } }, { priceRule: d.priceRule, propertyRule: { maxSalePropertySize: -1 } },
    ]) {
        assert.throws(() => readPublishRule(bad, 'c'), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(ruleBody('cat-L2'), { categoryId: 'cat-L2' });
    assert.equal(RULE_UNITS.priceRule.includes('分'), true);
});

test('category ids: letters, digits, - and _; a list is deduplicated; anything else is a usage error', () => {
    assert.equal(checkCategoryId(' cat-L2 '), 'cat-L2');
    assert.deepEqual(categoryList(['a,b', 'b', ' c ']), ['a', 'b', 'c']);
    assert.deepEqual(categoryList(undefined), []);
    for (const bad of ['', 'a b', 'a/b', 'x'.repeat(65), '../x', 'a;b']) assert.throws(() => checkCategoryId(bad), usage, bad);
    assert.throws(() => categoryList(['ok', 'not ok']), usage);
});

test('the refusal of an unknown category is the exact combination seen, and the path is a registered read', () => {
    assert.deepEqual(UNKNOWN_CATEGORY_REFUSAL, { message: '该类目不存在或不是二级类目，请检查后重试', code: 500, httpStatus: 200 });
    assert.equal(FX.ruleRefusal.msg, UNKNOWN_CATEGORY_REFUSAL.message);
    assert.equal(isReadRequest('POST', RULE_PATH.replace('edith:', '/api/edith')), true);
    assert.equal(isReadRequest('POST', '/api/edith/product/update_product_template'), false);
});

// ════════ the command ════════

test('--category: one request per category in the page\'s body; the rule is printed with its units', async () => {
    const { r, st, h } = await run({ category: ['cat-L2,cat-L9'] });
    assert.deepEqual(st.rules, [{ categoryId: 'cat-L2' }, { categoryId: 'cat-L9' }]);
    assert.equal(h.seen.length, 2);
    assert.equal(h.seen[0].rawBody, '{"categoryId":"cat-L2"}');
    assert.equal(h.seen[0].method, 'POST');
    assert.equal(r.categories, 2);
    assert.equal(r.complete, true);
    assert.deepEqual(r.problems, []);
    assert.equal(r.rules[0].status, 'rule');
    assert.deepEqual(r.rules[0].via, ['category']);
    assert.equal(r.rules[0].priceRule.minPrice, 10);
    assert.equal(r.rules[0].priceRule.maxYuan, 100000);
    assert.equal(r.rules[0].propertyRule.maxSalePropertySize, 2);
    assert.equal(r.units, RULE_UNITS);
    assert.equal(Object.hasOwn(r, 'itemCategories'), false);
});

test('an unknown category is its own result (the platform\'s words) and the others are still read', async () => {
    const { r, st } = await run({ category: ['cat-bad,cat-L2'] }, { rules: { 'cat-bad': FX.ruleRefusal } });
    assert.equal(st.rules.length, 2);
    assert.equal(r.rules[0].status, 'unknown-category');
    assert.equal(r.rules[0].refusal, UNKNOWN_CATEGORY_REFUSAL.message);
    assert.equal(Object.hasOwn(r.rules[0], 'priceRule'), false);
    assert.equal(r.rules[1].status, 'rule');
    assert.equal(r.complete, true, 'a legitimate "no" is not a problem of the read');
});

test('a business error that is not the seen refusal is an error of that category: another code, other words, or a changed shape', async () => {
    const other = { code: 500, success: false, msg: '系统繁忙', data: null };
    const sameWordsOtherCode = { code: 501, success: false, msg: UNKNOWN_CATEGORY_REFUSAL.message, data: null };
    const { r } = await run({ category: ['c1,c2,c3'] }, { rules: { c1: other, c2: sameWordsOtherCode, c3: ok({ priceRule: { minPrice: 1, maxPrice: 2 } }) } });
    assert.equal(r.rules[0].status, 'error');
    assert.match(r.rules[0].error.message, /系统繁忙/);
    assert.equal(r.rules[1].status, 'error', 'the same words under another code are not the combination that was seen');
    assert.equal(r.rules[2].status, 'error');
    assert.equal(r.rules[2].error.code, 'SCHEMA_MISMATCH');
    assert.equal(r.complete, false);
    assert.equal(r.problems.length, 3);
});

test('--item-id: one list read for the items, then one rule per DISTINCT category; items named under their category', async () => {
    const { r, st } = await run({ category: ['cat-L2'], 'item-id': ['item-1,item-2,item-3'] }, { items: { 'item-1': 'cat-A', 'item-2': 'cat-A', 'item-3': 'cat-L2' } });
    assert.equal(st.lists.length, 1);
    assert.deepEqual(st.lists[0].search_filter.item_ids, ['item-1', 'item-2', 'item-3']);
    assert.equal(st.lists[0].page_size, 3);
    assert.equal(st.lists[0].search_filter.card_type, 1);
    assert.deepEqual(st.rules.map((b) => b.categoryId).sort(), ['cat-A', 'cat-L2']);
    assert.deepEqual(r.itemCategories, [{ itemId: 'item-1', categoryId: 'cat-A' }, { itemId: 'item-2', categoryId: 'cat-A' }, { itemId: 'item-3', categoryId: 'cat-L2' }]);
    const a = r.rules.find((x) => x.categoryId === 'cat-A');
    assert.deepEqual(a.items, ['item-1', 'item-2']);
    assert.deepEqual(a.via, ['item']);
    const l2 = r.rules.find((x) => x.categoryId === 'cat-L2');
    assert.deepEqual(l2.via, ['category', 'item'], 'asked both ways: one read, both reasons');
    assert.deepEqual(r.itemsNotFound, []);
});

test('an item the list does not carry is named; a stray row (the filter was ignored) or an item without a category is a changed answer', async () => {
    const { r } = await run({ 'item-id': ['item-1,item-nope'] }, { items: { 'item-1': 'cat-A' } });
    assert.deepEqual(r.itemsNotFound, ['item-nope']);
    assert.equal(r.rules.length, 1);
    await failing({ 'item-id': ['item-1'] }, { items: { 'item-1': 'cat-A' }, stray: true }, mismatch);
    await failing({ 'item-id': ['item-1'] }, { items: { 'item-1': 'cat-A' }, noCategory: ['item-1'] }, mismatch);
});

test('usage: something to read, at most 20, ids that are ids', async () => {
    await failing({}, {}, usage);
    await failing({ category: ['a b'] }, {}, usage);
    await failing({ 'item-id': ['x y'] }, {}, usage);
    await failing({ category: [Array.from({ length: 21 }, (_, i) => `c${i}`).join(',')] }, {}, usage);
    const twenty = await run({ category: [Array.from({ length: 20 }, (_, i) => `c${i}`).join(',')] });
    assert.equal(twenty.r.categories, 20, 'twenty is the most, and it is allowed');
    await failing({ category: [Array.from({ length: 15 }, (_, i) => `c${i}`).join(',')], 'item-id': [Array.from({ length: 6 }, (_, i) => `i${i}`).join(',')] }, {}, usage);
});

test('a login problem is not a per-category result: the run stops', async () => {
    await failing({ category: ['cat-L2'] }, { rules: { 'cat-L2': { code: -1, success: false, msg: '登录状态已过期' } } }, (e) => e.exitCode === 77);
});

test('over HTTP a code -1 with no words is explained for that category', async () => {
    const p = platform({ rules: { 'cat-L2': { code: -1, success: false, msg: '' } } });
    const h = harness(p.handler);
    const out = await cmd.run({ category: ['cat-L2'], transport: 'http' }, h.ctx);
    assert.equal(out.result.rules[0].status, 'error');
    assert.match(out.result.rules[0].error.hint, /UNSIGNED/);
    const q = platform({ rules: { 'cat-L2': { code: -1, success: false, msg: '' } } });
    const h2 = harness(q.handler);
    const page = await cmd.run({ category: ['cat-L2'] }, h2.ctx);
    assert.equal(page.result.rules[0].error.hint, undefined);
});

test('the command is a reader: no write path, no direct send', () => {
    for (const f of ['../src/commands/publish-rule.mjs', '../src/ark/publish-rule.mjs']) {
        const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
        assert.equal(/callPlatform|writePlatform|probeRead|\.request\(/.test(src), false, f);
    }
});
