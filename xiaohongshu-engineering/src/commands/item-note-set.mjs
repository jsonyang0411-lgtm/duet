// `item-note-set`: change the notes the 商品详情页 shows for ONE item, the way the 商品管理 list's note drawers do (src/ark/item-notes.mjs).
//
// Write, buyer-visible: the notes are on the product page. Two modules, which the shop is offered by the platform's config NOTE_MATERIAL (the page's own gate, reproduced and refused
// before sending otherwise):
//
//   --kind featured   设置精选笔记: the item's TABLE of linked notes. The drawer saves the table WHOLE (batch_save_featured_note replaces it; there is no add or delete of one note), so
//                     --add / --remove / --replace first read the table the item has now, work out the whole table that results, and send that; the old table is in the undo hint.
//                     --clear is the drawer's unbind form (batch_delete_featured_note). At most 500 notes.
//   --kind explainer  设置讲解笔记: the switch 展示讲解笔记 (--enable / --disable) and the one note chosen as the explainer (--note-id, only while the switch is on).
//
// Preview unless --execute: the exact request where it is known without reading (--replace, --clear, the explainer forms); for --add / --remove the table is the item's current one
// plus or minus the notes — `--read-current` reads it (read only) so the preview shows the whole table that would be sent. With --execute: the config, the item's row, the module's
// current state (and the 笔记素材库 of the types a note is added from) are read first; the page's own refusals and a note the 素材库 does not offer → STATE_CONFLICT; already so →
// NO_CHANGE_NEEDED; nothing sent for either. Then ONE request, never retried, then the module is read again. The featured table is read back as a SET: its order is the platform's
// (the drawer: 具体排序以C端预览为准) and is reported as not verifiable, so a save is at best ACCEPTED_UNVERIFIED; a note missing from the read-back is reported as a note the platform may
// have judged invalid (the drawer: 笔记或笔记关系失效后，系统将定期删除), never as success.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). The shapes of the note answers have not been seen live either (src/ark/item-notes.mjs).

import { usageError } from '../errors.mjs';
import {
    EXPLAINER_PAGE_SIZE, FEATURED_MAX, NOTES_APP, NOTE_PATHS, NOTE_TYPES, checkItemId, checkNoteId, checkNoteType, clearBody, explainerBody, explainerGate, featuredGate, judgeExplainer,
    judgeFeatured, materialNeeded, parseEntries, replaceCommand, saveBody,
} from '../ark/item-notes.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { readConfig, readExplainer, readFeatured, readItem, readMaterial, withNoteReader } from './item-notes.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, requirePageTransport } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): featured save / clear, explainer switch and note. */
export const WRITE_IDS = Object.freeze(['item.note.featured.save', 'item.note.featured.clear', 'item.note.explainer.set']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'item-id': { type: 'string' }, kind: { type: 'string' },
    add: { type: 'list' }, remove: { type: 'list' }, replace: { type: 'list' }, clear: { type: 'boolean' }, 'note-type': { type: 'string' },
    enable: { type: 'boolean' }, disable: { type: 'boolean' }, 'note-id': { type: 'string' }, 'max-pages': { type: 'string' },
    'read-current': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs item-note-set — change the notes of one item's 商品详情页 (preview unless --execute)

  --item-id <id>        the item (required; "xhs items" lists them, "xhs item-notes" shows its notes)
  --kind <k>            featured (设置精选笔记) | explainer (设置讲解笔记) — the one the page offers this shop (config NOTE_MATERIAL "true" = featured)

featured — the table of linked notes is saved WHOLE; --add / --remove read the table the item has and send the whole result (give exactly one):
  --add <n[:t],…>       link these notes (appended after the table); t is the 笔记素材库 tab they are found under: 1 商品笔记, 2 晒单笔记, 3 普通笔记 (or --note-type)
  --remove <n,…>        take these notes out (the table must keep at least one: use --clear to unbind all)
  --replace <n:t,…>     the table is exactly these notes, in this order
  --clear               unbind every featured note (the drawer's 确定解绑精选笔记)
  --note-type <t>       the type of every --add / --replace note given without :t
explainer — a switch and one note (give exactly one):
  --enable              展示讲解笔记 on (the platform then picks a note itself, by heat and recency)
  --disable             展示讲解笔记 off
  --note-id <id>        make this note the explainer (the switch must be on; the note one of the item's public approved notes) — --max-pages <n> pages to look in (default 20)

  --read-current        preview only: read the item's current state first (read only) so the preview shows the whole table and what --execute would do
  --execute             read, send ONE request, read back
${WRITE_PAGE_HELP}
BUYER-VISIBLE: the notes show on the product page. A featured save REPLACES the table — the old table is in the undo hint; a note added must be one the item's 笔记素材库 offers under that
type; at most ${FEATURED_MAX} notes. The platform deletes notes and links that became invalid on its own schedule. The table's order is not something the read-back can confirm, so a
save ends ACCEPTED_UNVERIFIED at best; --clear and the explainer forms can be VERIFIED.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const FEATURED_FLAGS = ['add', 'remove', 'replace', 'clear', 'note-type'];
const EXPLAINER_FLAGS = ['enable', 'disable', 'note-id', 'max-pages'];
const given = (opts, k) => opts[k] !== undefined && opts[k] !== false;

/** The options → what is wanted. Every usage mistake is found here, before anything is read or sent. */
function readWant(opts) {
    const itemId = checkItemId(String(opts['item-id'] ?? '').trim());
    const kind = String(opts.kind ?? '');
    if (kind !== 'featured' && kind !== 'explainer') throw usageError('--kind must be featured (设置精选笔记) or explainer (设置讲解笔记)');
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the item first anyway');
    const other = (kind === 'featured' ? EXPLAINER_FLAGS : FEATURED_FLAGS).filter((k) => given(opts, k));
    if (other.length) throw usageError(`--${other.join(', --')} belong to --kind ${kind === 'featured' ? 'explainer' : 'featured'}, not to --kind ${kind}`);
    if (kind === 'featured') {
        const actions = ['add', 'remove', 'replace', 'clear'].filter((k) => given(opts, k));
        if (actions.length !== 1) throw usageError('--kind featured takes exactly one of --add, --remove, --replace, --clear');
        const action = actions[0];
        if (given(opts, 'note-type') && action !== 'add' && action !== 'replace') throw usageError('--note-type goes with --add or --replace');
        const defaultType = given(opts, 'note-type') ? checkNoteType(opts['note-type']) : null;
        if (action === 'clear') return { itemId, kind, action, entries: [], write: WRITE_IDS[1] };
        const flag = `--${action}`;
        const entries = parseEntries(listOption(opts[action]), { flag, typed: action !== 'remove', defaultType });
        if (entries.length > FEATURED_MAX) throw usageError(`${flag} has ${entries.length} notes; the page refuses more than ${FEATURED_MAX} on an item`);
        return { itemId, kind, action, entries, write: WRITE_IDS[0] };
    }
    const actions = ['enable', 'disable', 'note-id'].filter((k) => given(opts, k));
    if (actions.length !== 1) throw usageError('--kind explainer takes exactly one of --enable, --disable, --note-id');
    if (given(opts, 'max-pages') && actions[0] !== 'note-id') throw usageError('--max-pages goes with --note-id');
    let maxPages = 20;
    if (opts['max-pages'] !== undefined) {
        if (!/^[1-9]\d*$/.test(String(opts['max-pages']))) throw usageError(`--max-pages must be a positive integer (got "${opts['max-pages']}")`);
        maxPages = Number(opts['max-pages']);
    }
    if (actions[0] === 'note-id') return { itemId, kind, action: 'set', noteId: checkNoteId(String(opts['note-id']).trim(), '--note-id'), maxPages, write: WRITE_IDS[2] };
    return { itemId, kind, action: actions[0], write: WRITE_IDS[2] };
}

const sorted = (list) => [...list].sort();

export async function run(opts, ctx) {
    const want = readWant(opts);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const { itemId } = want;
    const featured = want.kind === 'featured';

    // ── what is known without reading: the request of the explainer forms, --replace and --clear; for --add / --remove the table is read at --execute ──
    const explainerWire = () => (want.action === 'enable' ? { enable: true, noteIds: [] } : want.action === 'disable' ? { enable: false, noteIds: [] } : { enable: true, noteIds: [want.noteId] });
    const previewRequest = () => {
        if (!featured) return req(site, NOTE_PATHS.explainerSet, { body: explainerBody({ itemId, ...explainerWire() }) });
        if (want.action === 'clear') return req(site, NOTE_PATHS.clear, { body: clearBody(itemId) });
        if (want.action === 'replace') return req(site, NOTE_PATHS.save, { body: saveBody({ itemId, notes: want.entries }) });
        const marker = want.action === 'add'
            ? `(the item's current table, read when --execute runs — or now with --read-current)`
            : `(the item's current table without ${want.entries.map((e) => e.noteId).join(', ')}, read when --execute runs — or now with --read-current)`;
        return req(site, NOTE_PATHS.save, { body: { item_id: itemId, notes: [marker, ...(want.action === 'add' ? want.entries.map((e) => ({ note_id: e.noteId, note_type: e.noteType })) : [])] } });
    };
    const target = {
        kind: featured ? 'featured-notes' : 'explainer-note', id: itemId, request: previewRequest(), requested: {},
        unverifiable: featured && want.action !== 'clear'
            ? [{ field: 'order', reason: 'the drawer says the order is the C side\'s call (具体排序以C端预览为准): the table is read back as a set' }]
            : [],
    };

    // ── the reads before a change; the same function serves --execute and --read-current ──
    const gather = async (read) => {
        const config = await readConfig(read);
        const item = await readItem(read, itemId);
        if (featured) {
            const gate = featuredGate({ config, item });
            if (gate) return { config, item, current: null, material: {}, judged: { conflict: gate } };
            const current = await readFeatured(read, itemId);
            const material = {};
            for (const type of materialNeeded({ want, current, config })) material[type] = await readMaterial(read, itemId, type);
            return { config, item, current, material, judged: judgeFeatured({ want, config, current, material }) };
        }
        const gate = explainerGate({ config, item });
        if (gate) return { config, item, state: null, judged: { conflict: gate } };
        const state = await readExplainer(read, itemId, { pageSize: EXPLAINER_PAGE_SIZE, maxPages: want.action === 'set' ? want.maxPages : 1, find: want.noteId ?? null });
        return { config, item, state, judged: judgeExplainer({ want, state }) };
    };

    /** Settle the target from what was read: the request that goes out and the fields a read-back must show. */
    const settleTarget = (tg, g) => {
        const j = g.judged;
        if (j.conflict || j.atDesired) return;
        if (featured) {
            tg.request = want.action === 'clear' ? req(site, NOTE_PATHS.clear, { body: clearBody(itemId) }) : req(site, NOTE_PATHS.save, { body: saveBody({ itemId, notes: j.table }) });
            tg.requested = { noteIds: sorted(j.table.map((n) => n.noteId)) };
        } else {
            tg.request = req(site, NOTE_PATHS.explainerSet, { body: explainerBody({ itemId, ...j.send }) });
            tg.requested = want.action === 'set' ? { enable: true, relatedNoteId: want.noteId } : { enable: j.send.enable };
        }
    };

    const wording = {
        add: `link ${want.entries?.length ?? 0} note(s)`, remove: `take out ${want.entries?.length ?? 0} note(s)`, replace: `make the table these ${want.entries?.length ?? 0} note(s)`, clear: 'unbind every note',
        enable: 'switch 展示讲解笔记 on', disable: 'switch 展示讲解笔记 off', set: 'make a note the explainer',
    };
    const header = { object: featured ? 'featured-notes' : 'explainer-note', itemId, kind: want.kind, action: want.action, does: wording[want.action], ...(want.noteId ? { noteId: want.noteId } : {}), ...(want.entries?.length ? { notes: want.entries.map((e) => (e.noteType === null ? e.noteId : { noteId: e.noteId, noteType: e.noteType, typeName: NOTE_TYPES[e.noteType] })) } : {}) };

    // ── --read-current: a preview that reads (read only) so the whole table is shown; nothing is sent ──
    let previewNote = featured && (want.action === 'add' || want.action === 'remove')
        ? 'nothing was read or sent; with --execute the item\'s current table is read and the WHOLE table (current ± the notes) is sent — --read-current shows it now'
        : 'nothing was sent';
    if (!opts.execute && opts['read-current']) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --read-current: reading the note config, the item row and its current notes (read only); nothing is sent');
        const g = await withNoteReader(opts, ctx, (read) => gather(read), { pageOnly: true });
        settleTarget(target, g);
        const j = g.judged;
        header.current = featured
            ? { pageOffers: g.config.page, listed: g.item.found, ...(g.current ? { tableSize: g.current.count, invalidCount: g.current.invalidCount } : {}) }
            : { pageOffers: g.config.page, listed: g.item.found, ...(g.state ? { enable: g.state.enable, relatedNoteId: g.state.relatedNoteId } : {}) };
        header.executeWould = j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict } : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED' } : { outcome: 'SEND', ...(featured ? { tableSize: j.table.length, added: j.added, removed: j.removed } : { send: j.send }) };
        if (j.notes?.length) header.executeWould.notes = j.notes;
        previewNote = 'the item was read (read only); nothing was sent — this is the request --execute would send if the item is still as it was read';
    }

    const undo = (tg, after, before) => {
        if (featured) return before?.current ? replaceCommand(itemId, before.current.notes) : null;
        if (!before?.state) return want.action === 'enable' ? `xhs item-note-set --item-id ${itemId} --kind explainer --disable --execute` : null;
        const was = before.state;
        if (want.action === 'enable') return `xhs item-note-set --item-id ${itemId} --kind explainer --disable --execute`;
        if (want.action === 'disable') {
            return `xhs item-note-set --item-id ${itemId} --kind explainer --enable --execute${was.relatedNoteId ? `   then   xhs item-note-set --item-id ${itemId} --kind explainer --note-id ${was.relatedNoteId} --execute   (the platform picks a note itself when the switch is turned on)` : ''}`;
        }
        return was.relatedNoteId ? `xhs item-note-set --item-id ${itemId} --kind explainer --note-id ${was.relatedNoteId} --execute` : null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: want.write, app: NOTES_APP, targets: [target], header, undo, previewNote,
        announce: featured
            ? `the note config, the item row, the item's 精选笔记 table${want.action === 'add' || want.action === 'replace' ? ' and the 笔记素材库 of the types a note is added from' : ''} read, ONE ${want.action === 'clear' ? 'batch_delete_featured_note' : 'batch_save_featured_note'}, the table read again`
            : 'the note config, the item row and its 讲解笔记 read, ONE relate_note_to_item, 讲解笔记 read again',
        recheck: () => `xhs item-notes --item-id ${itemId} --kind ${want.kind}   (the notes as the platform has them now) — read before sending anything again${featured ? ': a second save replaces the table again' : ''}`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            if (featured) {
                return {
                    readBefore: async (tg) => {
                        const g = await gather(read);
                        settleTarget(tg, g);
                        return g;
                    },
                    atDesired: (tg, before) => Boolean(before.judged.atDesired),
                    conflict: (tg, before) => before.judged.conflict ?? null,
                    readAfter: async (tg, answer, before) => {
                        const after = await readFeatured(read, itemId);
                        const ids = sorted(after.notes.map((n) => n.noteId));
                        const sent = before.judged.table.map((n) => n.noteId);
                        const was = new Map(before.current.notes.map((n) => [n.noteId, n]));
                        const notes = [];
                        for (const id of sent.filter((x) => !ids.includes(x))) {
                            if (was.get(id)?.invalid) notes.push(`note ${id} was already marked invalid (bindLinkState 2) before the write: the platform removes such links on its own schedule — not necessarily a failed write`);
                            else if (was.has(id)) notes.push(`note ${id} was in the table and was sent back, but is not in the read-back: the platform may have judged it invalid since (not known)`);
                            else notes.push(`note ${id} was sent but is not in the read-back: not taken, or judged invalid by the platform since (not known)`);
                        }
                        for (const id of ids.filter((x) => !sent.includes(x))) notes.push(`note ${id} is in the table now but was not sent (changed by someone else, or added by the platform)`);
                        return {
                            id: itemId, observed: { noteIds: ids }, table: after, notes,
                            info: { tableSize: after.count, invalidCount: after.invalidCount, orderAsSent: sent.length === after.notes.length && after.notes.every((n, i) => n.noteId === sent[i]), note: 'the order is read and reported, not judged: the drawer says the C side decides it' },
                        };
                    },
                    report: (tg, before, after) => ({ table: { before: before.current.count, after: after.table.count, added: before.judged.added, removed: before.judged.removed } }),
                };
            }
            return {
                readBefore: async (tg) => {
                    const g = await gather(read);
                    settleTarget(tg, g);
                    return g;
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async () => {
                    const state = await readExplainer(read, itemId, { pageSize: EXPLAINER_PAGE_SIZE, maxPages: 1 });
                    return {
                        id: itemId, state,
                        observed: { enable: state.enable ?? undefined, ...(want.action === 'set' ? { relatedNoteId: state.relatedNoteId ?? undefined } : {}) },
                        info: { enable: state.enable, relatedNoteId: state.relatedNoteId, ...(want.action === 'enable' ? { note: 'the platform picks the explainer note itself when the switch is turned on (by heat and recency); it is reported, not asked for' } : {}) },
                    };
                },
                report: (tg, before, after) => ({ explainer: { enable: { before: before.state.enable, after: after.state.enable }, relatedNoteId: { before: before.state.relatedNoteId, after: after.state.relatedNoteId } } }),
            };
        },
    });
}

