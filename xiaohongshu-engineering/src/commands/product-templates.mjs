// `product-templates`: 商品 / 发布商品 / 商品模板 — the templates a seller keeps of the publish form, per leaf category and type (frontend itemark, src/ark/product-templates.mjs). Read only:
// the list of one category. Nothing is created, renamed or deleted here (`product-template` does that); a template's content is never printed, only its id, type and name.

import { TEMPLATE_APP, TEMPLATE_NAME_MAX, TEMPLATE_PATHS, TEMPLATE_TYPES, checkCategory, listBody, readProductTemplates } from '../ark/product-templates.mjs';
import { usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, category: { type: 'string' }, type: { type: 'list' } };

export const help = `xhs product-templates — the product templates of one leaf category (read only)

  --category <id>      the LEAF category id (required; "xhs item --item-id <id> --raw" shows an item's category_id)
  --type <n,n>         template types (default 1): ${Object.entries(TEMPLATE_TYPES).map(([k, v]) => `${k} ${v}`).join(' · ')}; "all" for every type
${PAGE_HELP}
A template is a piece of the publish form (attributes and brand, specs, a size table) the seller keeps to fill into later forms; nobody else sees it. Only the id, type and name are
printed — the content of a template is the seller's own and its field names are listed. A name has at most ${TEMPLATE_NAME_MAX} characters. Adding, renaming and deleting are \`xhs product-template\`.
`;

export async function run(opts, ctx) {
    const categoryId = checkCategory(String(opts.category ?? '').trim());
    const raw = listOption(opts.type);
    const types = raw.length === 0 ? [1] : raw.includes('all') ? [1, 2, 3, 4, 5, 6, 7] : raw.map(Number);
    if (types.some((t) => !Number.isInteger(t))) throw usageError('--type is a number from 1 to 7, a list of them, or "all"');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const body = listBody(categoryId, types);
        const { templates, count, otherFields } = readProductTemplates((await readPlatform(t, req(site, TEMPLATE_PATHS.list, { body }), { timeoutMs, app: TEMPLATE_APP })).data);
        return {
            result: {
                site: site.id, categoryId, types: body.templateTypeList, count,
                templates: templates.map((x) => ({ ...x, typeName: TEMPLATE_TYPES[x.type] })),
                ...(otherFields.length ? { contentFields: otherFields, contentNote: 'the field NAMES a template carries besides id and name; the content itself is the seller\'s own and is not printed' } : {}),
            },
        };
    });
}
