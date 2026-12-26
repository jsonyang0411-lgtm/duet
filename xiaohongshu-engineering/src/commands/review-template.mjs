// `review-template`: add, change or delete one reply template of 评价管理 (src/ark/review-templates.mjs).
//
// Write, internal: a template is the seller's own saved text — no buyer sees it, no money is involved, and it is taken back completely (delete it, or write the old text again).
// Preview unless --execute. With --execute the list is read first (add at the page's limit of 20 → STATE_CONFLICT; the same text already saved, an update to the text it
// already has, or a delete of an id that is gone → nothing sent, NO_CHANGE_NEEDED; an update of an id that is not there → STATE_CONFLICT), then ONE request, never retried, then the
// list is read again and must show it: a new template with that text and one more in the list; the id with the new text and the same count; the id gone and one less in the list.

import { usageError } from '../errors.mjs';
import {
    TEMPLATE_APP, TEMPLATE_MAX_CHARS, TEMPLATE_MAX_COUNT, TEMPLATE_PATHS, addBody, checkContent, deleteQuery, judgeTemplate, observedAfter, readTemplates, requestedAfter, updateBody,
} from '../ark/review-templates.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['review.template.add', 'review.template.update', 'review.template.delete']);
const WRITE_OF = Object.freeze({ add: WRITE_IDS[0], update: WRITE_IDS[1], delete: WRITE_IDS[2] });

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string' }, id: { type: 'string' }, content: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs review-template — add, change or delete a reply template of 评价管理 (preview unless --execute)

  --action <a>      add | update | delete (required)
  --content <text>  the template text, at most ${TEMPLATE_MAX_CHARS} characters (add, update)
  --id <id>         the template (update, delete) — "xhs review-templates" lists the ids
  --execute         read the list, send ONE request, read the list back
${WRITE_PAGE_HELP}
The page offers at most ${TEMPLATE_MAX_COUNT} templates; so does this. A template is nothing a buyer sees and costs nothing; "update" puts the old text back, "add" after a "delete" makes a template with a new id.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const quote = (s) => JSON.stringify(s);

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be add, update or delete');
    const content = opts.content === undefined ? undefined : checkContent(opts.content);
    const id = opts.id === undefined ? undefined : String(opts.id).trim();
    if (action === 'add' && (content === undefined || id !== undefined)) throw usageError('add takes --content (and no --id)');
    if (action === 'update' && (content === undefined || !id)) throw usageError('update takes --id and --content');
    if (action === 'delete' && (!id || content !== undefined)) throw usageError('delete takes --id (and no --content)');
    const site = getSite(opts.site ?? DEFAULT_SITE);

    // The request as the page sends it. update / delete send the id as the list returned it (text or number): the preview can only show it as given, and the id is settled from the list
    // once it is read (the write guard checks the body that is actually sent).
    const requestFor = (rowId) => {
        if (action === 'add') return req(site, TEMPLATE_PATHS.add, { body: addBody(content) });
        if (action === 'update') return req(site, TEMPLATE_PATHS.update, { body: updateBody({ content, id: rowId }) });
        return req(site, TEMPLATE_PATHS.delete, { method: 'DELETE', query: deleteQuery(rowId) });
    };
    const target = { kind: 'reply-template', id: action === 'add' ? null : id, request: requestFor(id), requested: {}, unverifiable: [] };
    const undo = (tg, after, before) => {
        if (action === 'add') return after?.id !== undefined && after?.id !== null ? `xhs review-template --action delete --id ${after.id} --execute` : null;
        if (!before?.row) return null;
        return action === 'update'
            ? `xhs review-template --action update --id ${before.row.id} --content ${quote(before.row.content)} --execute`
            : `xhs review-template --action add --content ${quote(before.row.content)} --execute   (the template comes back with a new id)`;
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_OF[action], app: TEMPLATE_APP, targets: [target], header: { object: 'reply-template', action, ...(id ? { id } : {}), ...(content !== undefined ? { contentLength: [...content].length } : {}) },
        announce: `one template list read, one ${action}, one template list read`,
        undo,
        recheck: () => 'xhs review-templates   (the list as the platform has it now) — read before sending anything again: a second add makes a second template',
        hooks: ({ read }) => {
            const readList = async () => readTemplates((await read(TEMPLATE_PATHS.list)).data).templates;
            return {
                readBefore: async (tg) => {
                    const templates = await readList();
                    const j = judgeTemplate(action, { templates, content, id });
                    if (j.row && action !== 'add') {
                        tg.request = requestFor(j.row.id);          // the id exactly as the list returned it
                        tg.id = String(j.row.id);
                    }
                    tg.requested = requestedAfter(action, { before: templates, content });
                    return { templates, row: j.row ?? null, judged: j };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg, answer, before) => {
                    const after = await readList();
                    return observedAfter(action, { before: before.templates, after, content, id: tg.id ?? id });
                },
                report: (tg, before, after) => ({ templates: { before: before.templates.length, after: after.observed.count ?? null } }),
            };
        },
    });
}
