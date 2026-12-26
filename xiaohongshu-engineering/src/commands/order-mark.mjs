// `order-mark`: set the colour and / or the note of ONE package's seller mark (备注 / 插旗), the way the 订单管理 list's 备注 modal does (src/ark/order-mark.mjs).
//
// Write, internal: the mark is the seller's own (nobody else sees it, no money is involved). But a package's note is often written by an ERP integration, and this overwrites what it left — the old
// colour and note are in the undo hint. Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the package detail is read first (a package that is not there, a
// package never marked with no --priority → STATE_CONFLICT; the mark it already is → NO_CHANGE_NEEDED; nothing sent for either), then ONE batch_mark with that package alone, never retried, then the
// detail is read again and must show the colour and the note asked for. A failure row in the answer's `res` is read back all the same (src/write-plan.mjs). The note's text is never printed in the
// result — its length is — except in the undo hint, which has to carry it.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { randomUUID } from 'node:crypto';
import { usageError } from '../errors.mjs';
import { ORDER_APP, ORDER_PATHS } from '../ark/orders.mjs';
import {
    MARK_COLOURS, MARK_NAMES, NOTE_MAX_CHARS, ORDER_MARK_HEADERS, ORDER_MARK_PATH, checkNote, checkPackageId, checkPriority, failureOfRes, judgeMark, observedAfter, readMark, requestedAfter, targetMark, wireMarkBody,
} from '../ark/order-mark.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'order.mark.set';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'package-id': { type: 'string' }, priority: { type: 'string' }, note: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs order-mark — set the colour and / or the note of one package's seller mark (preview unless --execute)

  --package-id <id>   the package ("xhs orders" shows packageId) (required)
  --priority <c>      the colour: ${Object.entries(MARK_COLOURS).map(([k, v]) => `${k} ${v}`).join(' · ')} (or ${Object.keys(MARK_NAMES).join(' | ')}); required for a package that has no mark yet
  --note <text>       the note, at most ${NOTE_MAX_CHARS} characters; without it the package keeps the note it has
  --execute           read the package, send ONE batch_mark, read the package back
${WRITE_PAGE_HELP}
At least one of --priority and --note. The mark is the seller's own (buyers do not see it), but a note is often written by an ERP integration: this overwrites it, and the undo hint carries the old
colour and note. A mark cannot be taken away from the page (it needs a colour); a package never marked has no undo. The note's text is not printed in the result, only its length.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const packageId = checkPackageId(String(opts['package-id'] ?? '').trim());
    if (opts.priority === undefined && opts.note === undefined) throw usageError('give --priority and / or --note');
    const priority = opts.priority === undefined ? undefined : checkPriority(opts.priority);
    const note = opts.note === undefined ? undefined : checkNote(opts.note);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const uid = randomUUID();
    // the preview can only show what is given; a field left to the package's own value is null until --execute has read it (null is not a colour and not a text: the write guard refuses it)
    const wire = (p, n) => ({ package_ids: [packageId], uid, package_id: packageId, keep_origin_mark_info: false, seller_mark_note: n ?? null, seller_mark_priority: p ?? null });
    const request = (p, n) => req(site, ORDER_MARK_PATH, { body: p !== undefined && n !== undefined ? wireMarkBody({ packageId, priority: p, note: n, uid }) : wire(p, n), headers: ORDER_MARK_HEADERS.map(([k, v]) => [k, v]) });
    const target = { kind: 'order-mark', id: packageId, request: request(priority, note), requested: {}, unverifiable: [] };
    const q = (s) => JSON.stringify(s);
    const undo = (tg, after, before) => (before?.current
        ? `xhs order-mark --package-id ${packageId} --priority ${before.current.priority} --note ${q(before.current.note)} --execute`
        : null);       // a mark cannot be removed from the page

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: ORDER_APP, targets: [target],
        header: { object: 'order-mark', packageId, ...(priority !== undefined ? { priority, colour: MARK_COLOURS[priority] } : {}), ...(note !== undefined ? { noteLength: [...note].length } : {}) },
        announce: 'one package detail read, one batch_mark, one package detail read',
        undo,
        recheck: () => `xhs order --package-id ${packageId}   (the package as the platform has it now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readDetail = async () => {
                const data = (await read(ORDER_PATHS.detail, { body: { package_id: packageId } })).data ?? {};
                const pkg = data.fulfillment_package ?? null;
                return pkg === null ? null : readMark(pkg, packageId);
            };
            return {
                readBefore: async (tg) => {
                    const data = (await read(ORDER_PATHS.detail, { body: { package_id: packageId } })).data ?? {};
                    const pkg = data.fulfillment_package ?? null;
                    if (pkg === null) return { current: null, judged: { conflict: `package ${packageId} is not found ("xhs orders" lists the packages)` } };
                    const current = readMark(pkg, packageId);
                    let want;
                    try { want = targetMark({ current, priority, note }); } catch (e) { return { current, judged: { conflict: e.message } }; }
                    const judged = judgeMark({ current, target: want });
                    if (!judged.atDesired) {
                        tg.request = request(want.priority, want.note);
                        tg.requested = requestedAfter(want);
                    }
                    return { current, want, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => failureOfRes(answer.data, packageId),
                readAfter: async () => {
                    const mark = await readDetail();
                    return { id: packageId, observed: observedAfter(mark), mark, info: { updatedAt: mark?.updatedAt ?? null, note: 'the colour and the note are read back from the package detail; the operator is not printed' } };
                },
                report: (tg, before, after) => ({ mark: { before: before.current ? { priority: before.current.priority, colour: before.current.colour, noteLength: before.current.noteLength } : null, after: after.mark ? { priority: after.mark.priority, colour: after.mark.colour, noteLength: after.mark.noteLength } : null } }),
            };
        },
    });
}
