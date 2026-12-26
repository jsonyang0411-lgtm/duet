// `review-note-ops`: 置顶 / 精选 of 晒单笔记 — the 评价管理 page's 「晒单笔记」 tab (src/ark/review-ops.mjs). NOT the 商品素材 → 精选笔记 table of `item-note-set` (batch_save_featured_note): that is
// another endpoint and another feature.
//
//   --op topping   POST review/topping/operator   {main_item_id, note_id, operator_type}   置顶 (1) / 取消置顶 (--cancel, 0)
//   --op selected  POST review/selected/operator  {main_item_id, note_id, operator_type}   精选 (1) / 取消精选 (--cancel, 0)
//   --op selected --batch <noteId:itemId,…>  POST review/selected/operator {operator_type: 1, note_id_list: […]}   批量精选 (the page has no batch of 取消 or of 置顶)
//
// Write, buyer-visible: a selected or topped note is ranked higher on the product page. A toggle: the same endpoint with the opposite operator_type puts it back (the undo hint says
// how). THE PAGE HAS THIS FEATURE OFFLINE for a shop whose config NOTE_MATERIAL is "true" (the buttons are filtered out of its rows): the config is read first and "true" → STATE_CONFLICT,
// nothing sent. Then each note is read (GET show_note_detail): its button of the operation must be there and enabled, and its `status` says whether it IS topped / selected now (the
// page sends `status ? 0 : 1`); already so → NO_CHANGE_NEEDED. Then ONE POST, never retried, then each note is read again: the button's status must be the requested one.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). The account's config is NOTE_MATERIAL "true" and it has no 晒单笔记 (read 2026-10-14:
// list empty): the notes' answers (show_note with its buttons) have never been seen.

import { usageError } from '../errors.mjs';
import {
    BATCH_MAX, NOTE_BATCH_WRITE, NOTE_OFFLINE, NOTE_OPS, OPS_APP, OPS_PATHS, batchSelectBody, checkItemId, checkNoteId, checkOp, judgeSelectBatch, judgeToggle, observedToggle, otherToggle,
    parseNoteRefs, platformPrompt, toggleBody,
} from '../ark/review-ops.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, requirePageTransport } from './named.mjs';
import { readNote, readNoteSwitch, withReviewReader } from './review-ops-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): the single-note toggles and the batch selection. */
export const WRITE_IDS = Object.freeze([NOTE_OPS.topping.write, NOTE_OPS.selected.write, NOTE_BATCH_WRITE]);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, op: { type: 'string' }, 'item-id': { type: 'string' }, 'note-id': { type: 'string' }, cancel: { type: 'boolean' }, batch: { type: 'list' },
    check: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs review-note-ops — 置顶 / 精选 a 晒单笔记 of the 评价管理 page (preview unless --execute)

  --op <o>             topping (置顶) | selected (精选) (required)
  --item-id <id>       the note's MAIN item (the 晒单笔记 row's sku_info.main_item_id) (single note)
  --note-id <id>       the note (single note)
  --cancel             take the 置顶 / 精选 off (operator_type 0) instead of putting it on
  --batch <n:i,…>      批量精选: --op selected only; each note as <noteId>:<mainItemId>, comma-separated or repeated; at most ${BATCH_MAX} (this tool's own limit)
  --check              a preview that READS (read only): the config and the note(s); shows what --execute would do. Nothing is sent
  --execute            read, send ONE request, read the note(s) back
${WRITE_PAGE_HELP}
The ids are on the page's 晒单笔记 tab (a note's id, and the main item id of its row); the list can also be read with \`xhs probe --path edith:/review/v2/seller/show_note_manager --method POST
--body '{"source":0,"page":1,"page_size":20}' --app ark-app-item --execute\` (its rows are buyers' notes: read them, do not keep them).
BUYER-VISIBLE: a selected or topped note ranks higher on the product page. The page itself has this feature OFFLINE when the shop's config NOTE_MATERIAL is "true" (原笔记精选、申诉功能已下线;
the selected notes are then set in 商品 → 商品素材 → 精选笔记 with \`xhs item-note-set\`): then nothing is sent. The platform sends each note's buttons; one that is missing or disabled → nothing
is sent. Each toggle is its own undo (the opposite operator_type). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before
sending, 77 login.
`;

const cmd = (op, itemId, noteId, cancel) => `xhs review-note-ops --op ${op} --item-id ${itemId} --note-id ${noteId}${cancel ? ' --cancel' : ''} --execute`;

export async function run(opts, ctx) {
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const op = checkOp(opts.op);
    const spec = NOTE_OPS[op];
    const cancel = opts.cancel === true;
    const batch = opts.batch !== undefined;
    let itemId;
    let noteId;
    let refs;
    if (batch) {
        if (op !== 'selected') throw usageError('--batch is the 批量精选 form: --op selected only (the page has no batch of 置顶)');
        if (cancel) throw usageError('--batch only selects: the page has no batch of 取消精选 (use --cancel with --item-id and --note-id, one note at a time)');
        if (opts['item-id'] !== undefined || opts['note-id'] !== undefined) throw usageError('--batch names its notes as <noteId>:<mainItemId>: do not give --item-id or --note-id with it');
        refs = parseNoteRefs(listOption(opts.batch));
    } else {
        itemId = checkItemId(String(opts['item-id'] ?? '').trim());
        noteId = checkNoteId(String(opts['note-id'] ?? '').trim());
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const write = batch ? NOTE_BATCH_WRITE : spec.write;

    // single note: the body is known without reading (operator_type is what the page would send once it sees the button's status); batch: the note ids of the ones that are ready
    const requestFor = (ids) => (batch
        ? req(site, OPS_PATHS.selected, { body: batchSelectBody({ noteIds: ids }) })
        : req(site, spec.path, { body: toggleBody({ mainItemId: itemId, noteId, operatorType: cancel ? 0 : 1 }) }));
    const allNoteIds = batch ? refs.map((r) => r.noteId) : [noteId];
    const target = { kind: batch ? 'note-batch-select' : `note-${op}`, id: allNoteIds.join(','), request: requestFor(allNoteIds), requested: {}, unverifiable: [] };
    const header = {
        object: batch ? 'review-note-batch' : 'review-note', op, label: cancel ? spec.cancelLabel : spec.label,
        ...(batch ? { count: refs.length, notes: refs, limit: { perRun: BATCH_MAX, source: 'this tool (self-imposed); the page has none and the platform\'s is not known' } } : { itemId, noteId }),
    };

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const sw = await readNoteSwitch(read);
        if (!sw.offered) return { sw, judged: { conflict: NOTE_OFFLINE } };
        if (!batch) {
            const detail = await readNote(read, { itemId, noteId });
            const j = judgeToggle({ detail, op, cancel });
            return { sw, detail, judged: j, other: otherToggle({ detail, op }) };
        }
        const notes = [];
        for (const ref of refs) notes.push({ ref, detail: await readNote(read, { itemId: ref.itemId, noteId: ref.noteId }) });
        return { sw, notes, judged: judgeSelectBatch({ notes }) };
    };
    const settleTarget = (tg, g) => {
        const j = g.judged;
        if (j.conflict || j.atDesired) return;
        if (batch) {
            tg.request = requestFor(j.ready.map((r) => r.noteId));
            tg.requested = Object.fromEntries(j.ready.map((r) => [`active:${r.noteId}`, true]));
        } else {
            tg.requested = { active: !cancel };
        }
    };
    const verdictOf = (g) => (g.judged.conflict ? { outcome: 'STATE_CONFLICT', why: g.judged.conflict }
        : g.judged.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: batch ? 'every note is already selected' : `the note already ${cancel ? 'has no' : 'has'} ${spec.label}` }
            : { outcome: 'SEND', write, ...(batch ? { notes: g.judged.ready.length, skipped: g.judged.rows.length - g.judged.ready.length } : { operatorType: g.judged.operatorType }) });

    let previewNote = batch
        ? 'nothing was read or sent. With --execute the config NOTE_MATERIAL and every note are read first (the page has this feature offline for "true"; a note whose 精选 button is missing or disabled stops the run; a note '
            + 'already selected is left out), then ONE selected/operator is sent and every note is read back. --check shows what --execute would do.'
        : 'nothing was read or sent. With --execute the config NOTE_MATERIAL and the note are read first (the page has this feature offline for "true"; the platform must send the button, enabled, in the '
            + `state that ${cancel ? 'can be taken off' : 'can be put on'}), then ONE ${op === 'topping' ? 'topping' : 'selected'}/operator is sent and the note is read back. --check shows what --execute would do.`;
    const checked = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the config and the note(s) (read only); nothing is sent');
        const g = await withReviewReader(opts, ctx, gather);
        settleTarget(target, g);
        checked.check = {
            noteMaterial: g.sw.noteMaterial, pageOffers: g.sw.offered,
            ...(g.detail ? { note: { buttons: g.detail.buttons === null ? null : g.detail.buttons.map((b) => ({ type: b.type, text: b.text, status: b.status, disabled: b.disabled })) } } : {}),
            ...(g.notes ? { notes: g.judged.rows.map((r) => ({ noteId: r.noteId, itemId: r.itemId, verdict: r.state, ...(r.why ? { why: r.why } : {}) })) } : {}),
            executeWould: verdictOf(g),
        };
        previewNote = 'the config and the note(s) were read (read only); nothing was sent — this is the request --execute would send if they are still as they were read';
    }

    const out = await runWriteCommand(opts, ctx, {
        site, write, app: OPS_APP, targets: [target], header: { ...header, ...checked }, previewNote,
        announce: batch
            ? `the config and ${refs.length} note(s) read, ONE selected/operator for the notes that are ready, then every note read again`
            : `the config and the note read, ONE ${op === 'topping' ? 'topping' : 'selected'}/operator, the note read again`,
        undo: (tg, after, before) => {
            if (batch) {
                const ready = before?.judged?.ready ?? refs;
                return ready.map((r) => cmd('selected', r.itemId, r.noteId, true)).join(' ; ');
            }
            return cmd(op, itemId, noteId, !cancel);
        },
        recheck: () => (batch
            ? `xhs review-note-ops --op selected --batch ${refs.map((r) => `${r.noteId}:${r.itemId}`).join(',')} --check   (each note's 精选 button now) — read before sending anything again`
            : `xhs review-note-ops --op ${op} --item-id ${itemId} --note-id ${noteId}${cancel ? ' --cancel' : ''} --check   (the note's ${spec.label} button now) — read before sending anything again`),
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            // what the answer says beside its words (a second-confirmation dialog) is shown, never answered
            failure: (tg, answer) => {
                const prompt = platformPrompt(answer.env.json);
                return prompt ? { platformPrompt: prompt, detail: `[the platform's own text beside its answer: ${Object.values(prompt).join(' / ')}; this tool does not continue past it]` } : null;
            },
            readAfter: async (tg, answer, before) => {
                if (!batch) {
                    const detail = await readNote(read, { itemId, noteId });
                    const o = observedToggle({ detail, op });
                    return { id: noteId, observed: o, info: { button: { before: before.judged.active, after: o.active }, other: otherToggle({ detail, op }), otherBefore: before.other } };
                }
                const observed = {};
                const rows = [];
                for (const r of before.judged.ready) {
                    const detail = await readNote(read, { itemId: r.itemId, noteId: r.noteId });
                    const o = observedToggle({ detail, op: 'selected' });
                    observed[`active:${r.noteId}`] = o.active;
                    rows.push({ noteId: r.noteId, selected: o.active ?? null });
                }
                return { id: allNoteIds.join(','), observed, info: { notes: rows } };
            },
            sideEffects: (tg, before, after) => {
                if (batch || !before.other || !after.info?.other) return [];
                return before.other.active !== after.info.other.active ? [`the ${NOTE_OPS[before.other.op].label} button of the note moved (${before.other.active} → ${after.info.other.active}) unasked`] : [];
            },
            report: (tg, before) => (batch
                ? { notes: { named: refs.length, sent: before.judged.ready.length, leftOut: refs.length - before.judged.ready.length } }
                : { button: { op, before: before.judged.active, requested: !cancel } }),
        }),
    });
    // a way back is offered only where something may have changed: not for a row where nothing was sent or the platform said no
    for (const it of out.result.items) if (['STATE_CONFLICT', 'NO_CHANGE_NEEDED', 'FAILED'].includes(it.outcome)) delete it.undo;
    return out;
}
