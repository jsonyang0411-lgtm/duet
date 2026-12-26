// `activity-withdraw`: withdraw ONE registration (撤销报名) of a sub-activity, the way the 已报名商品 page's row link does (src/ark/activity-write.mjs).
//
// Write, buyer-visible: the registration stops being a commitment and the promotion stops applying to it. A registration already 活动中 (3) is not removed at once: the request files a
// withdrawal the platform reviews (撤销审核中, 7; the answer comes as a 站内信). Re-registering while the entry window is open is the registration command's — not this one — so there is
// no undo here. Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the sub-activity and the registered row are read first and the page's own rules
// decide (src/ark/activity-write.mjs judgeWithdraw): a status the page gives no 撤销报名 for, an ended sub-activity, a pending withdrawal → STATE_CONFLICT / NO_CHANGE_NEEDED, nothing
// sent. Then ONE DELETE, never retried, then the row is read again: 撤销报名 (6), 撤销审核中 (7) — or gone from the list.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account has no registered row at all, so the row shape is the page code's.

import { requireOption } from '../args.mjs';
import { usageError } from '../errors.mjs';
import {
    ACTIVITY_WRITE_APP, ACTIVITY_WRITE_PATHS, ACTIVITY_WRITE_UNITS, STATUS_NAMES, checkItemId, checkSubActivityId, checkTargetId, judgeWithdraw, refusalOf, withdrawObserved, withdrawRequested,
} from '../ark/activity-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { beijingSeconds, keyedBy, notFoundText, readRegistered, readSubActivityState, withActivityReader } from './activity-registered.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requirePageTransport } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'activity.registration.withdraw';

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'sub-activity-id': { type: 'string' }, 'target-id': { type: 'string' }, 'item-id': { type: 'string' }, 'read-current': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs activity-withdraw — withdraw one registration of a sub-activity (撤销报名; preview unless --execute)

  --sub-activity-id <id>   the sub-activity (子活动) the registration is in (required; "xhs activity --activity-id …" lists them)
  --target-id <id>         the registration's target id: the SKU id (SKU-level enrolment) or the item id (item-level) — the 已报名商品 row's id (required)
  --item-id <id>           the item the registration belongs to (required: the request names it, and the registered row must say the same)
  --read-current           preview only: read the sub-activity and the registered row (read only) and show what --execute would do; nothing is sent
  --execute                read the sub-activity and the row, send ONE DELETE, read the row again
${WRITE_PAGE_HELP}
BUYER-VISIBLE and the promotion stops applying. The page's rules are applied before anything is sent: the registration must be 待审核 (2), 活动中 (3), 报名失败 (5) or 审核中 (8) (and
12 / 13 / 15 / 17 for a 混资活动, type 31), the sub-activity must not have ended, no withdrawal may be pending, and a 星光直播间赞助奖品 (type 29) cannot be withdrawn once 活动中. A
活动中 registration is only put under review (撤销审核中); the result comes as a 站内信. NO UNDO here: registering again (while the entry window is open) is another command. Only
single SKU / item withdrawals — the batch (a long task, by ids or a spreadsheet) is not built. The registered list is searched with the page's keyword; the row is believed only by
its own target_id. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const subId = checkSubActivityId(requireOption(opts, 'sub-activity-id'));
    const targetId = checkTargetId(requireOption(opts, 'target-id'));
    const itemId = checkItemId(requireOption(opts, 'item-id'));
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the registration first anyway');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const nowMs = (ctx.now ? ctx.now() : new Date()).getTime();

    const request = req(site, ACTIVITY_WRITE_PATHS.withdraw(subId, targetId), { method: 'DELETE', query: { item_id: itemId } });
    const target = { kind: 'registration', id: targetId, request, requested: withdrawRequested(), unverifiable: [] };

    // ── the reads before a send; the same function serves --execute and --read-current ──
    const gather = async (read) => {
        const sub = await readSubActivityState(read, subId);
        const found = await readRegistered(read, { sub, targetId });
        if (found.unsupported) {
            return { sub, found, row: null, judged: { conflict: `the sub-activity's registrations are keyed by ${keyedBy(sub)}: this command withdraws SKU-level (sku_id) and item-level (item_id) registrations` } };
        }
        if (found.row === null) return { sub, found, row: null, judged: { conflict: notFoundText(found, targetId) } };
        return { sub, found, row: found.row, judged: judgeWithdraw({ sub, row: found.row, itemId, nowMs }) };
    };
    const shown = (g) => ({
        subActivity: { type: g.sub.activityType, endsAt: beijingSeconds(g.sub.endTime), lockStock: g.sub.lockStock },
        registration: g.row === null ? null : { status: g.row.status, statusName: STATUS_NAMES[g.row.status], pendingCancel: g.row.pendingCancel, itemId: g.row.itemId },
    });

    const header = { object: 'registration', subActivityId: subId, targetId, itemId, does: 'withdraw the registration (撤销报名)', units: ACTIVITY_WRITE_UNITS };
    let previewNote = 'nothing was read or sent; with --execute the sub-activity and the registered row are read first and the request is sent only when the page would offer 撤销报名 — --read-current shows that now. A withdrawal cannot be undone here.';
    if (!opts.execute && opts['read-current']) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --read-current: reading the sub-activity and the registered row (read only); nothing is sent');
        const g = await withActivityReader(opts, ctx, (read) => gather(read), { pageOnly: true });
        header.current = shown(g);
        const j = g.judged;
        header.executeWould = j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict } : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: j.why } : { outcome: 'SEND', approved: j.approved };
        previewNote = 'the sub-activity and the registered row were read (read only); nothing was sent — this is what --execute would do if they are still as they were read';
    }

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: ACTIVITY_WRITE_APP, targets: [target], header, previewNote,
        announce: 'the sub-activity and its registered row read, ONE DELETE sub_activity/<id>/target/<id>, the registered row read again',
        undo: () => null,       // registering again is the registration command's, while the entry window is open
        recheck: () => `xhs activity-signup --sub-activity-id ${subId} --view registered   (the registered rows: this one should be 6 撤销报名 or 7 撤销审核中) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async () => gather(read),
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => refusalOf(answer.data),
            readAfter: async (tg, answer, before) => {
                const found = await readRegistered(read, { sub: before.sub, targetId });
                // a row not in the list counts as gone only when the whole list was read: a capped read says nothing
                const observed = found.row !== null ? withdrawObserved(found.row) : found.complete ? withdrawObserved(null) : {};
                return {
                    id: targetId, observed,
                    info: { status: found.row === null ? null : { status: found.row.status, name: STATUS_NAMES[found.row.status], pendingCancel: found.row.pendingCancel }, rowInList: found.row !== null, listComplete: found.complete, rowsRead: found.rows.length },
                };
            },
            report: (tg, before, after) => ({
                registration: { status: { before: before.row.status, after: after.info.status === null ? null : after.info.status.status }, note: before.judged.approved ? '活动中: the request files a withdrawal for review (撤销审核中)' : null },
            }),
        }),
    });
}
