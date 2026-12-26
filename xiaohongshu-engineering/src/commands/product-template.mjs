// `product-template`: create, rename or delete one product template of a leaf category (src/ark/product-templates.mjs).
//
// Write, internal: a template is a piece of the publish form the seller keeps — nobody else sees it, no money is involved. Preview unless --execute. With --execute the category's list (of the
// type) is read first (create of a name that exists → NO_CHANGE_NEEDED; a rename to the name it has → NO_CHANGE_NEEDED; a delete of an id that is gone → NO_CHANGE_NEEDED; a rename of an id that is
// not there → STATE_CONFLICT; nothing sent for any of them), then ONE request, never retried, then the list is read again and must show it: a new template with that name and one more; the id
// with the new name and the same count; the id gone and one less. A create makes a 基础信息 template with an EMPTY content ({basicInfo: {}}); the content of a template is never read, printed or
// written. A failure row in an ok answer is read back all the same (src/write-plan.mjs).

import { usageError } from '../errors.mjs';
import {
    TEMPLATE_APP, TEMPLATE_NAME_MAX, TEMPLATE_PATHS, TEMPLATE_TYPES, checkCategory, checkName, checkTemplateId, checkType, createBody, deleteBody, judgeProductTemplate, listBody, observedAfter,
    readProductTemplates, renameBody, requestedAfter,
} from '../ark/product-templates.mjs';
import { failureText } from '../ark/item-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['product.template.create', 'product.template.rename', 'product.template.delete']);
const WRITE_OF = Object.freeze({ create: WRITE_IDS[0], rename: WRITE_IDS[1], delete: WRITE_IDS[2] });

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string' }, category: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, type: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs product-template — create, rename or delete a product template of a leaf category (preview unless --execute)

  --action <a>      create | rename | delete (required)
  --category <id>   the LEAF category id of the template (required)
  --name <name>     the template's name, at most ${TEMPLATE_NAME_MAX} characters (create, rename)
  --id <id>         the template (rename, delete) — "xhs product-templates --category <id>" lists the ids
  --type <n>        the template's type (rename, delete; default 1): ${Object.entries(TEMPLATE_TYPES).map(([k, v]) => `${k} ${v}`).join(' · ')}
  --execute         read the list, send ONE request, read the list back
${WRITE_PAGE_HELP}
A create makes a 基础信息 template with an EMPTY content; the content of a template is never read or written here. A template is nothing a buyer sees and costs nothing; a deleted template's
content is gone (a create makes a new, empty one). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be create, rename or delete');
    const categoryId = checkCategory(String(opts.category ?? '').trim());
    const id = opts.id === undefined ? undefined : String(opts.id).trim();
    const name = opts.name === undefined ? undefined : opts.name;
    let type = 1;
    if (opts.type !== undefined) {
        if (action === 'create') throw usageError('create makes a 基础信息 template (type 1): --type is for rename and delete');
        type = checkType(opts.type);
    }
    if (action === 'create') {
        if (id !== undefined) throw usageError('create takes --category and --name (and no --id)');
        checkName(name);
    } else if (action === 'rename') {
        checkTemplateId(id);
        checkName(name);
    } else {
        checkTemplateId(id);
        if (name !== undefined) throw usageError('delete takes --category and --id (and no --name)');
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);

    // The request as the page sends it. rename / delete send the id as the list returned it (a text or a number): the preview can only show it as given, and the id is settled from the
    // list once it is read.
    const requestFor = (rowId) => {
        if (action === 'create') return req(site, TEMPLATE_PATHS.create, { body: createBody({ categoryId, name }) });
        if (action === 'rename') return req(site, TEMPLATE_PATHS.update, { body: renameBody({ categoryId, templateId: rowId, name, templateType: type }) });
        return req(site, TEMPLATE_PATHS.delete, { body: deleteBody({ categoryId, templateId: rowId }) });
    };
    const target = { kind: 'product-template', id: action === 'create' ? null : id, request: requestFor(id), requested: {}, unverifiable: [] };
    const quote = (s) => JSON.stringify(s);
    const undo = (tg, after, before) => {
        if (action === 'create') return after?.id !== undefined && after?.id !== null ? `xhs product-template --action delete --category ${categoryId} --id ${after.id} --execute` : null;
        if (action === 'rename') return before?.row ? `xhs product-template --action rename --category ${categoryId} --id ${before.row.id} --type ${type} --name ${quote(before.row.name)} --execute` : null;
        return null;     // the content of a deleted template is gone
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_OF[action], app: TEMPLATE_APP, targets: [target],
        header: { object: 'product-template', action, categoryId, ...(action !== 'create' ? { type, typeName: TEMPLATE_TYPES[type] } : {}), ...(id ? { id } : {}), ...(name !== undefined ? { nameLength: [...name].length } : {}) },
        announce: `one template list read, one ${action}, one template list read`,
        undo,
        recheck: () => `xhs product-templates --category ${categoryId} --type ${type}   (the list as the platform has it now) — read before sending anything again: a second create makes a second template`,
        hooks: ({ read }) => {
            const readList = async () => readProductTemplates((await read(TEMPLATE_PATHS.list, { body: listBody(categoryId, [type]) })).data).templates;
            return {
                readBefore: async (tg) => {
                    const templates = await readList();
                    const j = judgeProductTemplate(action, { templates, type, name, id });
                    if (j.row && action !== 'create') {
                        tg.request = requestFor(j.row.id);          // the id exactly as the list returned it
                        tg.id = String(j.row.id);
                    }
                    tg.requested = requestedAfter(action, { before: templates, name });
                    return { templates, row: j.row ?? null, judged: j };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => failureText(answer.data),
                readAfter: async (tg, answer, before) => observedAfter(action, { before: before.templates, after: await readList(), type, name, id: tg.id ?? id }),
                report: (tg, before, after) => ({ templates: { before: before.templates.length, after: after.observed.count ?? null } }),
            };
        },
    });
}
