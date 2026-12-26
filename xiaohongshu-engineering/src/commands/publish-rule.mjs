// `publish-rule`: the platform's publish rule of a category — the 售卖价 range (分) and the most sale-property dimensions — as the 商品管理 price editor and the 发布商品
// form read it (POST product/get_product_publish_rule {categoryId}). Read only. A category comes from --category, or from an item (--item-id: its list row's category_id).

import { XhsError, usageError } from '../errors.mjs';
import { ITEM_APP, ITEM_PATHS, checkItemIds, searchItemsBody } from '../ark/items.mjs';
import { RULE_APP, RULE_PATH, RULE_UNITS, UNKNOWN_CATEGORY_REFUSAL, categoryList, checkCategoryId, readPublishRule, ruleBody } from '../ark/publish-rule.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, listOption, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, category: { type: 'list' }, 'item-id': { type: 'list' } };

export const help = `xhs publish-rule — the platform's publish rule of a category: the 售卖价 range (分) and the most 规格 dimensions (read only, one request per category)

  --category <id,…>    category ids (the leaf of a category path; "xhs item-skus" rows carry categoryId and a categories path), up to 20
  --item-id <id,…>     items whose category is read from the 商品管理 list (one request for them all), up to 20
${PAGE_HELP}
Prices are 分 (integers): the page shows them /100. A category the platform does not know answers a refusal (「该类目不存在或不是二级类目」); it is reported for that category and
the others are still read. The rule is what the price editor refuses a price outside of; it is not a statement about any SKU of the shop.
HTTP: this read is accepted without the page's signature (--transport http answered the same rule as the page, checked 2026-10-13); an endpoint that enforces the XYS
signature answers an unsigned request with code -1 and no words, which is reported for that category with a hint.
`;

export async function run(opts, ctx) {
    const categories = categoryList(opts.category);
    const itemIds = listOption(opts['item-id']);
    if (categories.length === 0 && itemIds.length === 0) throw usageError('give --category <id,…> or --item-id <id,…>');
    if (categories.length + itemIds.length > 20) throw usageError('at most 20 categories and items per run');
    for (const id of itemIds) if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw usageError(`--item-id "${id.slice(0, 40)}" is not an item id`);
    ctx.note(`reading the publish rule of ${categories.length} categor${categories.length === 1 ? 'y' : 'ies'}${itemIds.length ? ` and of the categories of ${itemIds.length} item(s)` : ''} (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs, transport }) => {
        const read = (path, spec = {}, extra = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: RULE_APP, ...extra });
        const byCategory = new Map(categories.map((c) => [c, { categoryId: c, via: ['category'], items: [] }]));
        const itemCategories = [];
        let notFound = [];
        if (itemIds.length) {
            const body = searchItemsBody({ tab: 'all', itemIds, pageSize: itemIds.length });
            const data = (await readPlatform(t, req(site, ITEM_PATHS.list, { body }), { timeoutMs, app: ITEM_APP })).data;
            const rows = listField(data, 'items', 'items');
            const { stray, missing } = checkItemIds(itemIds, rows);
            if (stray.length) {
                throw new XhsError('SCHEMA_MISMATCH', `the list answered ${stray.length} item(s) that were not asked for; the item_ids filter was not applied`,
                    { hint: 'Nothing was returned. The platform may have renamed the filter: capture the 商品管理 page and compare.' });
            }
            notFound = missing;
            for (const row of rows) {
                const categoryId = row.category_id;
                if (typeof categoryId !== 'string' || categoryId === '') throw new XhsError('SCHEMA_MISMATCH', `item ${row.item_id} has no category_id in the list row; its category is not guessed`);
                const id = checkCategoryId(categoryId);
                itemCategories.push({ itemId: String(row.item_id), categoryId: id });
                if (!byCategory.has(id)) byCategory.set(id, { categoryId: id, via: [], items: [] });
                const entry = byCategory.get(id);
                if (!entry.via.includes('item')) entry.via.push('item');
                entry.items.push(String(row.item_id));
            }
        }
        const rules = [];
        const problems = [];
        for (const entry of byCategory.values()) {
            const out = { categoryId: entry.categoryId, via: entry.via, ...(entry.items.length ? { items: entry.items } : {}) };
            try {
                const answer = await read(RULE_PATH, { body: ruleBody(entry.categoryId) }, { refusals: [UNKNOWN_CATEGORY_REFUSAL] });
                if (answer.refusal !== undefined) {
                    out.status = 'unknown-category';
                    out.refusal = answer.refusal;
                } else {
                    out.status = 'rule';
                    Object.assign(out, readPublishRule(answer.data, entry.categoryId));
                }
            } catch (err) {
                if (!(err instanceof XhsError) || !['PLATFORM_ERROR', 'SCHEMA_MISMATCH'].includes(err.code)) throw err;
                const unsigned = transport === 'http' && err.code === 'PLATFORM_ERROR' && /answered code -1/.test(err.message);
                out.status = 'error';
                out.error = { code: err.code, message: err.message, ...(unsigned ? { hint: 'code -1 with no message is the platform refusing an UNSIGNED request to an endpoint that enforces the XYS signature: read this with the page transport.' } : {}) };
                problems.push(`${entry.categoryId}: ${err.message}`);
            }
            rules.push(out);
        }
        return {
            result: {
                site: site.id, categories: rules.length, rules, ...(itemIds.length ? { itemCategories, itemsNotFound: notFound } : {}),
                units: RULE_UNITS, problems, complete: problems.length === 0,
            },
        };
    });
}
