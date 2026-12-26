// `product-draft`: create, change the title of, or delete ONE draft of the 发布商品 form — only a draft whose name starts with xhs-test (src/ark/product-drafts.mjs).
//
// Write, internal: a draft is the seller's own snapshot of the publish form — it is not an item, has no SKU of its own, no buyer sees it and no money is involved. This command exists
// for the standing authorization of own test objects: it makes a draft that carries ONLY a leaf category and a title (the form of the page's 保存草稿 with nothing else filled — see the
// top of src/ark/product-drafts.mjs for every key), and it touches only drafts named xhs-test… (checked on the list before anything is sent). It never publishes a draft
// (batch_create_item), never edits a real draft, never deletes in batch.
//
// Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the shop's freeze (a frozen shop can neither edit nor delete a draft: STATE_CONFLICT) and the
// draft box are read first (create of a name that is already a live draft → NO_CHANGE_NEEDED; a
// change or delete of an id that is not there, not named xhs-test…, deleted already or a 组合品 → STATE_CONFLICT / NO_CHANGE_NEEDED; nothing sent for any of them), then ONE request,
// never retried, then the box is read again and must show it: a new draft of the id the platform gave, with the name; the id with the new name and a later update time; the id gone or
// kept with status -1. A failure row in an ok answer is read back all the same (src/write-plan.mjs). The list shows no category and no form content: those are listed as not verifiable,
// so a create or a change ends ACCEPTED_UNVERIFIED at best — open the draft in the page once to see it.

import { EXIT, usageError } from '../errors.mjs';
import {
    CONTENT_UNVERIFIABLE, DRAFT_PATHS, DRAFT_APP, TEST_PREFIX, TITLE_MAX_UNITS, checkCategoryId, checkDraftId, checkTitle, createBody, createdDraftId, deleteBody, draftFilters,
    findDraft, formatBeijing, judgeDraft, observedAfter, requestedAfter, saveBody,
} from '../ark/product-drafts.mjs';
import { SHOP_PATHS, failureText, readSellerFreeze } from '../ark/item-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readDraftPages } from './product-drafts.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['product.draft.create', 'product.draft.save', 'product.draft.delete']);
const WRITE_OF = Object.freeze({ create: WRITE_IDS[0], update: WRITE_IDS[1], delete: WRITE_IDS[2] });

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string' }, title: { type: 'string' }, category: { type: 'string' }, id: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs product-draft — create, retitle or delete ONE 草稿箱 draft named "${TEST_PREFIX}…" (preview unless --execute)

  --action <a>      create | update | delete (required)
  --title <title>   the draft's name: starts with "${TEST_PREFIX}", one line, at most ${TITLE_MAX_UNITS} units (a Chinese character counts 2) (create, update)
  --category <id>   the LEAF category id of the draft ("xhs items" shows an item's category_id) (create, update)
  --id <id>         the draft (update, delete) — "xhs product-drafts" lists the ids; its name must start with "${TEST_PREFIX}"
  --execute         read the draft box, send ONE request, read the box back
${WRITE_PAGE_HELP}
What it makes is the form the page saves with only a category and a title filled: one default SKU, no price, no stock, no images. "update" saves that form again under the new title
(and the --category given), so it overwrites whatever a draft of that name held — only drafts named "${TEST_PREFIX}…" are accepted, by name, on the list, before anything is sent.
What the page adds once a category is chosen — the seller's first logistics plan, the delivery-time rule's default time, a shipping template, after-sale defaults, the size-table keys — comes
from render data this tool does not read, so it is not in the form; whether the platform takes a draft without it is only known by sending one (src/ark/product-drafts.mjs lists every key).
A frozen shop can neither edit nor delete a draft and cannot open the form: nothing is sent then. A draft is nothing a buyer sees and costs nothing; a deleted draft's content is gone (the page
asks for a confirmation). Publishing a draft is not done here.
The list shows id, name, type, status and times — not the category or the form: those are reported as not verifiable, so a create or an update ends ACCEPTED_UNVERIFIED at best (exit 1).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const quote = (s) => JSON.stringify(s);
/** The conditions that end a run whatever else is going on (src/write-plan.mjs): a login, risk control, a request that may or may not have gone out. They are never swallowed. */
const stops = (err) => err?.exitCode === EXIT.AUTH || ['RISK_CONTROL', 'OUTCOME_UNKNOWN', 'CDP_UNREACHABLE', 'CDP_CLOSED'].includes(err?.code);
const BOX = Object.freeze({ pageSize: 50, maxPages: 10 });       // 500 drafts, the page's largest page size

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be create, update or delete');
    const id = opts.id === undefined ? undefined : checkDraftId(String(opts.id).trim());
    let title;
    let categoryId;
    if (action === 'create') {
        if (id !== undefined) throw usageError('create takes --title and --category (and no --id)');
        title = checkTitle(opts.title);
        categoryId = checkCategoryId(String(opts.category ?? '').trim());
    } else if (action === 'update') {
        if (id === undefined) throw usageError('update takes --id, --title and --category');
        title = checkTitle(opts.title);
        categoryId = checkCategoryId(String(opts.category ?? '').trim());
    } else {
        if (id === undefined) throw usageError('delete takes --id (and no --title or --category)');
        if (opts.title !== undefined || opts.category !== undefined) throw usageError('delete takes --id (and no --title or --category)');
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);

    // The request as the page sends it. update / delete send the id as the list returned it (a text or a whole number): the preview can only show it as given, and the id is settled from
    // the list once it is read (the write guard checks the body that is actually sent).
    const requestFor = (rowId) => {
        if (action === 'create') return req(site, DRAFT_PATHS.create, { body: createBody({ categoryId, title }) });
        if (action === 'update') return req(site, DRAFT_PATHS.save, { body: saveBody({ categoryId, title, draftId: rowId }) });
        return req(site, DRAFT_PATHS.delete, { body: deleteBody({ draftId: rowId }) });
    };
    const target = {
        kind: 'product-draft', id: action === 'create' ? null : String(id), request: requestFor(id), requested: {},
        unverifiable: action === 'delete' ? [] : CONTENT_UNVERIFIABLE.map((u) => ({ ...u })),
    };
    const undo = (tg, after, before) => {
        if (action === 'create') return after?.id !== undefined && after?.id !== null ? `xhs product-draft --action delete --id ${after.id} --execute` : null;
        if (action === 'update') {
            return before?.row?.name ? `xhs product-draft --action update --id ${before.row.id} --title ${quote(before.row.name)} --category ${categoryId} --execute   (saves the title-only form again)` : null;
        }
        // the content of a deleted draft is gone; a create makes a new, title-only one with a new id (the category is not on the list: it has to be given again)
        return before?.row?.name ? `xhs product-draft --action create --title ${quote(before.row.name)} --category <the leaf category> --execute   (a new draft with a new id)` : null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_OF[action], app: DRAFT_APP, targets: [target],
        header: { object: 'product-draft', action, ...(title !== undefined ? { title } : {}), ...(categoryId !== undefined ? { categoryId } : {}), ...(id !== undefined ? { id: String(id) } : {}) },
        announce: `the shop freeze and the draft box read, one ${action === 'update' ? 'save' : action}, the draft box read again`,
        undo,
        recheck: () => `xhs product-drafts${action === 'create' ? ` --keyword ${quote(title)}` : ` --keyword ${TEST_PREFIX}`}   (the drafts as the platform has them now) — read before sending anything again: a second create makes a second draft`,
        settle: { attempts: 4, delayMs: 1500 },
        hooks: ({ read }) => {
            let broken = null;          // the read-back that failed once is not asked again (the settle loop would repeat it)
            const readBox = (f) => readDraftPages({ read: (body) => read(DRAFT_PATHS.list, { body }), f, ...BOX, name: 'product drafts' });
            // newest first, so that the read is the same on every page (the list is a search index: without a sort, rows that tie come back in no stable order)
            const keywordFilters = (keyword) => draftFilters({ keyword, sort: 'create_time:desc' });
            const boxFilters = () => draftFilters({ sort: 'create_time:desc' });
            return {
                readBefore: async (tg) => {
                    // the page refuses every draft action while the shop is frozen
                    const sellerFreeze = readSellerFreeze((await read(SHOP_PATHS.freeze, { body: {} })).data);
                    if (action === 'create') {
                        // the same name, found by the keyword search: the one lookup a create needs
                        const r = await readBox(keywordFilters(title));
                        const judged = judgeDraft('create', { rows: r.rows, title, sellerFreeze });
                        if (judged.row) tg.id = String(judged.row.id);
                        tg.requested = requestedAfter('create', { title });
                        return { rows: r.rows, via: 'keyword', beforeIds: new Set(r.rows.map((x) => String(x.id))), row: judged.row ?? null, judged };
                    }
                    // update / delete: the draft by id — among the xhs-test drafts first (keyword), else in the whole box; its name decides whether it may be touched
                    let via = 'keyword';
                    let r = await readBox(keywordFilters(TEST_PREFIX));
                    if (!findDraft(r.rows, id)) {
                        via = 'box';
                        r = await readBox(boxFilters());
                    }
                    const judged = judgeDraft(action, { rows: r.rows, title, id, complete: via === 'box' && r.complete, sellerFreeze });
                    const row = findDraft(r.rows, id);
                    if (row) {
                        tg.id = String(row.id);
                        tg.request = requestFor(row.id);          // the id exactly as the list returned it
                    }
                    tg.requested = requestedAfter(action, { title });
                    return { rows: r.rows, via, row, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => failureText(answer.data),
                readAfter: async (tg, answer, before) => {
                    const created = action === 'create' ? createdDraftId(answer.data) : null;
                    // a read-back that cannot be read or understood must not lose the id of what was just made: the row then says what could not be read, with the id (and the undo)
                    if (broken) return broken;
                    try {
                        if (action === 'create') {
                            const r = await readBox(keywordFilters(title));
                            const seen = observedAfter('create', { rows: r.rows, id: created, beforeIds: before.beforeIds, title });
                            return created === null ? seen : { ...seen, info: { ...(seen.info ?? {}), productDraftId: created } };
                        }
                        const r = await readBox(before.via === 'keyword' ? keywordFilters(TEST_PREFIX) : boxFilters());
                        return observedAfter(action, { rows: r.rows, id: before.row.id, title, before: before.row });
                    } catch (err) {
                        if (stops(err)) throw err;
                        broken = { id: created, observed: {}, info: { readBackFailed: err.message, ...(created !== null ? { productDraftId: created } : {}) } };
                        return broken;
                    }
                },
                report: (tg, before, after) => {
                    if (action === 'create') return { sameNameDrafts: { before: before.rows.filter((x) => x.name === title && x.deleted !== true).length, afterFound: Boolean(after.observed.present) } };
                    if (action === 'update') return { updatedAt: { before: formatBeijing(before.row?.updateTime), after: after.info?.updatedAt } };
                    return { status: { before: before.row?.status, after: after.info?.how } };
                },
            };
        },
    });
}
