// `coupon-end`: END one coupon template, the way the 券管理 list's 结束 button does (src/ark/coupon-write.mjs).
//
// Write, buyer-visible and not undoable: an ended template can no longer be claimed, there is no 恢复 (the page has no pause or resume for coupons), and a new coupon is a new template.
// Whether the coupons buyers have already claimed are taken back is not stated by the page (the page says nothing; the fans-coupon dialog says claimed ones are unaffected when a template
// is terminated by overlap — INFERRED the same here). Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the template is read first (the list for
// template_ids=<id>): an id the platform does not return → STATE_CONFLICT; already 已结束 → NO_CHANGE_NEEDED; a status or channel the page offers no 结束 for → STATE_CONFLICT with the
// page's words (nothing sent for any of them); then ONE DELETE, never retried, then the template is read again and must show 已结束 (display_status 3 / 4) with a finish time.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's only template was an ended one of another product's channel.

import { requireOption } from '../args.mjs';
import { assertId } from '../ark/marketing.mjs';
import { COUPON_APP, couponEndPath, isEnded, judgeEnd, statusWord } from '../ark/coupon-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readTemplateById } from './coupon-write-reads.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['coupon.template.end']);

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'template-id': { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs coupon-end — end one coupon template (preview unless --execute)

  --template-id <id>  the template ("xhs coupons" lists them) (required)
  --execute           read the template, send ONE request, read the template back
${WRITE_PAGE_HELP}
Ending cannot be undone: the template can no longer be claimed, and there is no way to bring it back (a new coupon is a new template with a new id). The page does not say whether
coupons buyers already claimed are taken back; assume they are not. The page offers 结束 only for a template that is 待领取 or 领取中 and not of channel 40 / 2 / 49 (managed by
other products), 62 / 78 (blocked with a hint) or 44 (a warning); this does the same, and an already ended template is NO_CHANGE_NEEDED. Nothing is sent for those.
The read-back must show display_status 3 or 4 (已结束) and a finish time. A template with 自动续期 on is shown in the row's state: the page does not say whether ending it stops the renewal.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertId(requireOption(opts, 'template-id'), 'template-id');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'coupon-end', id, request: req(site, couponEndPath(id), { method: 'DELETE' }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_IDS[0], app: COUPON_APP, targets: [target],
        header: {
            object: 'coupon-template', action: 'end', templateId: id,
            effect: 'buyers can no longer claim this template; ending cannot be undone; whether coupons already claimed are taken back is not stated by the page (not assumed)',
        },
        announce: 'the template read, ONE DELETE coupon/templates/<id>, the template read again',
        previewNote: 'nothing was read or sent; --execute reads the template and sends only when the page would offer 结束 for it',
        undo: () => null,
        recheck: () => `xhs coupon --template-id ${id}   (the template as the platform has it now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const parsed = await readTemplateById(read, id);
                if (!parsed) return { parsed: null, judged: { conflict: `no template has the id ${id} ("xhs coupons" lists them): the platform answers an unknown id with an empty list` } };
                // what a read-back must show once it is ended (the finish time only when the list carries one); nothing is sent unless the verdict below is "go"
                tg.requested = { status_ended: true, ...(parsed.terms.finish_ts_second === undefined ? {} : { finish_ts_set: true }) };
                return { parsed, judged: judgeEnd(parsed.terms) };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict,
            readAfter: async () => {
                const after = await readTemplateById(read, id);
                if (!after) return { id, observed: {}, parsed: null };
                const fin = after.terms.finish_ts_second;
                return { id, observed: { status_ended: isEnded(after.terms.status), ...(fin === undefined ? {} : { finish_ts_set: fin > 0 }) }, parsed: after };
            },
            report: (tg, before, after) => ({
                status: { before: statusWord(before.parsed.terms.status), after: after.parsed ? statusWord(after.parsed.terms.status) : null },
                ...(before.parsed.terms.auto_renewal === true ? { autoRenewalWasOn: 'the template had 自动续期 on; the page does not say whether ending it stops the renewal' } : {}),
            }),
        }),
    });
}
