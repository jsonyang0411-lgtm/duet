// `activity-carry`: the page's 「一键延期」 — carry the seller's existing 双十一 registrations into the 返场 window at the 双十一 price (src/ark/activity-write.mjs).
//
// Write, buyer-visible: the registrations are cloned into the return window (the page's words: 促销时间为11月12日0点至14日24时，价格同双十一，支持商家自主撤销), so buyers see those prices
// for the extra days. The page offers it only for the two sub-activities written into its hook (the 2024 单品直降 and 跨店满减) and only when POST is_enrolled says isEnrolled false.
// Preview unless --execute: the exact request, nothing read, nothing sent. With --execute is_enrolled is read first (the page's own check, with the page's body): true → NO_CHANGE_NEEDED;
// unreadable → not sent (FAILED, with the platform's words); false → ONE POST carry, never retried, then is_enrolled is read again and must say true. The carried registrations
// themselves are not read back (the return window's sub-activity is named by no read), so a carry is at best ACCEPTED_UNVERIFIED.
//
// Real read 2026-10-13: is_enrolled answered HTTP 500 «pls set activity or subActivity id» to the page's body (both ids, a current sub-activity id, an activity id, camelCase): today the
// precondition cannot be read and this command sends nothing. NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { requireOption } from '../args.mjs';
import { usageError } from '../errors.mjs';
import {
    ACTIVITY_WRITE_APP, ACTIVITY_WRITE_PATHS, CARRY_ORIGINS, carryBody, carryObserved, carryRequested, checkCarryOrigin, isEnrolledBody, judgeCarry, readIsEnrolled, refusalOf,
} from '../ark/activity-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { withActivityReader } from './activity-registered.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requirePageTransport } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'activity.item.carry';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'sub-activity-id': { type: 'string' }, 'read-current': { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs activity-carry — carry existing 双十一 registrations into the 返场 window (一键延期; preview unless --execute)

  --sub-activity-id <id>   the 双十一 sub-activity to carry from (required) — only the two the page's hook names:
${Object.entries(CARRY_ORIGINS).map(([id, name]) => `                             ${id}  ${name}`).join('\n')}
  --read-current           preview only: read is_enrolled (read only) and show what --execute would do; nothing is sent
  --execute                read is_enrolled, send ONE carry request, read is_enrolled again
${WRITE_PAGE_HELP}
BUYER-VISIBLE: the existing registrations are cloned into the return window at the 双十一 price. The page offers 一键延期 only while is_enrolled says isEnrolled false; true is
NO_CHANGE_NEEDED. An is_enrolled the platform cannot answer (HTTP 500 "pls set activity or subActivity id" on 2026-10-13, for the page's own body) is not sent past: FAILED, nothing
sent. Withdrawing a carried registration is "xhs activity-withdraw" on the return window's sub-activity. The carried registrations are not read back: at best ACCEPTED_UNVERIFIED.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const origin = checkCarryOrigin(requireOption(opts, 'sub-activity-id'));
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads is_enrolled first anyway');
    const site = getSite(opts.site ?? DEFAULT_SITE);

    const target = {
        kind: 'carry', id: origin, request: req(site, ACTIVITY_WRITE_PATHS.carry, { body: carryBody(origin) }), requested: carryRequested(),
        unverifiable: [{ field: 'carriedRegistrations', reason: 'the registrations the carry creates are in the return window\'s sub-activity, which no read names: only is_enrolled can be read back' }],
    };
    const readState = async (read) => {
        const { data } = await read(ACTIVITY_WRITE_PATHS.isEnrolled, { body: isEnrolledBody(origin) });
        const isEnrolled = readIsEnrolled(data);
        return { isEnrolled, judged: judgeCarry({ isEnrolled }) };
    };

    const header = { object: 'carry', subActivityId: origin, offeredFor: CARRY_ORIGINS[origin], does: 'carry the registrations into the 返场 window (一键延期)' };
    let previewNote = 'nothing was read or sent; with --execute is_enrolled is read first and the carry is sent only when it says false (the page\'s own check) — --read-current shows that now';
    if (!opts.execute && opts['read-current']) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --read-current: reading is_enrolled (read only); nothing is sent');
        try {
            const g = await withActivityReader(opts, ctx, (read) => readState(read), { pageOnly: true });
            header.current = { isEnrolled: g.isEnrolled };
            header.executeWould = g.judged.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: g.judged.why } : { outcome: 'SEND' };
            previewNote = 'is_enrolled was read (read only); nothing was sent';
        } catch (err) {
            if (err?.code !== 'PLATFORM_ERROR' && err?.code !== 'SCHEMA_MISMATCH') throw err;
            // the page's own check could not be answered: say so in the preview — --execute would stop at the same place and send nothing
            header.current = { isEnrolled: null, unreadable: err.message };
            header.executeWould = { outcome: 'FAILED', why: `not sent: the current state could not be read (${err.message})` };
            previewNote = 'is_enrolled could not be read (read only); nothing was sent — --execute would stop here too';
        }
    }

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: ACTIVITY_WRITE_APP, targets: [target], header, previewNote,
        announce: 'is_enrolled read, ONE POST campaign/item/carry, is_enrolled read again',
        undo: () => `xhs activity-withdraw --sub-activity-id <the 返场 sub-activity> --target-id <each carried registration> --item-id <its item> --execute   (the carried registrations are withdrawn one by one, in the return window)`,
        recheck: () => 'is_enrolled for this sub-activity (the page\'s own check) and the 活动报名管理 page (the carried registrations) — read before sending anything again: a second carry could clone twice',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async () => readState(read),
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: () => null,
            refusal: (tg, answer) => refusalOf(answer.data),
            readAfter: async () => {
                const state = await readState(read);
                return { id: origin, observed: carryObserved(state.isEnrolled), info: { isEnrolled: state.isEnrolled } };
            },
            report: (tg, before, after) => ({ isEnrolled: { before: before.isEnrolled, after: after.info.isEnrolled } }),
        }),
    });
}
