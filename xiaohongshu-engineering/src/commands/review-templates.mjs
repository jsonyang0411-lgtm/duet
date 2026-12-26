// `review-templates`: 商品 / 评价管理 / 回复模板 — the seller's saved reply texts (the 快捷回复模版 of the 批量回复 dialog; frontend ark-app-item, src/ark/review-templates.mjs). Read only:
// the list, with the page's limits. Nothing is added, changed or deleted here (`review-template` does that).

import { TEMPLATE_APP, TEMPLATE_MAX_CHARS, TEMPLATE_MAX_COUNT, TEMPLATE_PATHS, readTemplates } from '../ark/review-templates.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS };

export const help = `xhs review-templates — the saved reply templates of 评价管理 (read only)

  Lists every template: its id and text (the seller's own). Other fields of a row (the live answer has the account id) are not printed; their names are. The page offers at most ${TEMPLATE_MAX_COUNT} (no add button from the ${TEMPLATE_MAX_COUNT}th) and takes ${TEMPLATE_MAX_CHARS} characters a text.
${PAGE_HELP}
Adding, changing and deleting are \`xhs review-template\`. A template is nothing a buyer sees; replying to a review is not done here.
`;

export async function run(opts, ctx) {
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const { templates, count, otherFields } = readTemplates((await readPlatform(t, req(site, TEMPLATE_PATHS.list), { timeoutMs, app: TEMPLATE_APP })).data);
        return {
            result: {
                site: site.id, count, templates,
                ...(otherFields.length ? { droppedFields: otherFields, droppedNote: 'the rows carry these fields too (names only): account identifiers are not printed' } : {}),
                limits: { maxCount: TEMPLATE_MAX_COUNT, maxChars: TEMPLATE_MAX_CHARS, source: 'the page (the add button is hidden from 20 templates; the text box takes 300 characters): whether the platform enforces the same is not established' },
            },
        };
    });
}
