// `aftersale-delay`: extend the handling time limit of ONE after-sales order, the way the 售后详情页's 「延长处理时间」 / 「延期」 button does (src/ark/aftersale-delay-write.mjs).
//
// Write, buyer-visible: it only pushes the platform's deadline later — no money moves, nobody's plan changes, nothing is decided for the buyer or the seller — but the buyer sees the new
// time, and the page has no way to shorten it again. Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the order is looked up in the list and its
// detail read (the page does not decide whether the button is there, the SERVER does: the detail's `actions[]` must carry this kind's code with blocked false — not there, or blocked →
// STATE_CONFLICT, nothing sent), then ONE request, never retried, then the detail is read again: the deadline must be what the page says it becomes (handle: the audit deadline = audit
// start + 7 days; receive: the auto-receive deadline + 7 days). Any other value is ACCEPTED_UNVERIFIED with what was seen: the amounts have not been seen live.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's after-sales orders were all finished or cancelled when this was written,
// and a finished order carries no action buttons.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP, afterSaleDetailPath, afterSaleFilters, afterSaleListPath, assertAfterSaleRows, assertReturnsId } from '../ark/aftersales.mjs';
import {
    DELAY_KINDS, checkKind, delayBody, delayPath, describeDelay, judgeDelay, movedUnasked, observedAfter, readDelayState, refusalOf, requestedAfter,
} from '../ark/aftersale-delay-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per form of the button. */
export const WRITE_IDS = Object.freeze(Object.values(DELAY_KINDS).map((k) => k.write));

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, kind: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-delay — extend one after-sales order's handling time limit (preview unless --execute)

  --id <returns_id>   the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --kind <k>          which form of the button (required):
                        handle   ${DELAY_KINDS.handle.label} — ${DELAY_KINDS.handle.orders}   (POST after-sales/delay/handle)
                        receive  ${DELAY_KINDS.receive.label} — ${DELAY_KINDS.receive.orders}   (POST after-sales/returns/<id>/reception/delay)
  --execute           read the order, send ONE request, read the order back
${WRITE_PAGE_HELP}
The platform decides which button an order has ("xhs aftersale --id" lists its action buttons): the request is sent only when the detail's actions carry this kind's code with
blocked false — otherwise STATE_CONFLICT and nothing is sent (a finished or cancelled order has no buttons). It only pushes the deadline later: no money moves and no plan changes,
but the buyer sees it and the page cannot shorten it again (the receive form can be used once). The read-back checks the deadline against the amount the page states
(handle: 延长至七天 → the audit deadline = audit start + 7 days; receive: 支持延长7天 → +7 days); another value is ACCEPTED_UNVERIFIED with what was seen.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const kind = checkKind(opts.kind);
    const spec = DELAY_KINDS[kind];
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'aftersale-delay', id, request: req(site, delayPath(kind, id), { body: delayBody(kind, id) }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: spec.write, app: AFTERSALE_APP, targets: [target],
        header: { object: 'aftersale-delay', returnsId: id, kind, button: spec.label, appliesTo: spec.orders, declared: spec.declared },
        announce: `the after-sales list and the order's detail read, ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')}, the detail read again`,
        previewNote: `nothing was read or sent; --execute reads the order and sends only when the platform offers 「${spec.label}」 enabled for it`,
        undo: () => null,       // the page has no way to shorten the limit
        recheck: () => `xhs aftersale --id ${id}   (the order's action buttons and deadlines as the platform has them now) — read before sending anything again: the platform allows one extension`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readDetail = async () => readDelayState((await read(afterSaleDetailPath(id))).data, id);
            return {
                readBefore: async (tg) => {
                    const found = await read(afterSaleListPath(afterSaleFilters({ keyword: id }), { page: 1, pageSize: 20 }));
                    const row = assertAfterSaleRows(listField(found.data, 'after_sales', 'the after-sales list')).find((r) => r.returns_id === id);
                    if (!row) return { state: null, judged: { conflict: `the after-sales list has no order ${id} ("xhs aftersales" lists them); nothing else was asked` } };
                    const state = await readDetail();
                    if (row.status !== state.status || row.return_type !== state.returnType) {
                        return { state, judged: { conflict: `the list row and the detail disagree on the order's state (list: status ${row.status}, type ${row.return_type}; detail: status ${state.status}, type ${state.returnType}): the order changed between the two reads — read again` } };
                    }
                    const judged = judgeDelay({ state, kind });
                    if (judged.expected && !judged.atDesired) tg.requested = requestedAfter(judged, id);
                    return { state, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
                refusal: (tg, answer) => refusalOf(answer.data),
                readAfter: async (tg, answer, before) => {
                    const state = await readDetail();
                    return { id, observed: observedAfter(state, before.judged), state, info: describeDelay({ before: before.state, after: state, judged: before.judged, kind }) };
                },
                sideEffects: (tg, before, after) => movedUnasked(before.state, after.state),
                report: (tg, before, after) => ({ deadline: after.info.deadline, status: { before: before.state.status, after: after.state.status } }),
            };
        },
    });
}
