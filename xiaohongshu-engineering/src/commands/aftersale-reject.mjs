// `aftersale-reject`: REFUSE ONE after-sales order, the way the 售后详情页's 「拒绝」 dialog does (src/ark/aftersale-reject.mjs): 拒绝申请 for an order waiting for the audit, 拒绝收货 for one
// waiting for the receipt.
//
// A refusal is told to the buyer at once with the words typed here, and the buyer may then ask the platform to step in; the page has no way to take it back. Preview unless --execute: the
// exact request (the audit form carries the order's own update time, which is read at --execute), nothing read, nothing sent. With --execute the order is looked up in the list and its detail
// read, and NOTHING is sent unless
//   * the platform offers the dialog's button (the detail's `actions[]` carries a *_REJECT code with blocked false — the SERVER decides) and the order is in the stage --kind names;
//   * the reason is one the platform lists for THIS order (GET after-sales/reject-reasons/<id>/v2) and does not need proof photos (uploading them is another write);
//   * the words are 10 to 100 characters (the dialog's own rule).
// Then ONE request, never retried; the platform's answer asking for a second confirmation (reject_dialog) is FAILED with its words — this tool never presses 「继续提交」; then the detail is
// read again and must show the order refused (9, 9001 or 14) — for the audit form with the reason and the words the audit_infos carries.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): no order of the account is in progress, and the platform's own reasons for the two finished
// orders read all need proof photos.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP, afterSaleDetailPath, afterSaleFilters, afterSaleListPath, assertAfterSaleRows, assertReturnsId } from '../ark/aftersales.mjs';
import { agreementProblems, readOrderState, refusalOf } from '../ark/aftersale-action-state.mjs';
import { rejectReasonsOf, rejectReasonsPath, rejectReasonsQuery } from '../ark/aftersale-negotiation.mjs';
import {
    REJECT_KINDS, REJECT_KIND_NAMES, REJECT_UNITS, checkDescription, checkKind, checkReason, describeReject, dialogOf, judgeReason, judgeReject, movedUnasked, observedAfter, rejectBody,
    rejectPath, requestedAfter, unverifiableOf,
} from '../ark/aftersale-reject.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per form of the dialog. */
export const WRITE_IDS = Object.freeze(REJECT_KIND_NAMES.map((k) => REJECT_KINDS[k].write));

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, kind: { type: 'string' }, reason: { type: 'string' }, description: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-reject — refuse ONE after-sales order (preview unless --execute)

  --id <returns_id>     the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --kind <k>            which refusal (required) — the page picks it from the order's status, so say which you expect; a wrong one is refused after the order is read:
${REJECT_KIND_NAMES.map((n) => `                          ${n.padEnd(8)} ${REJECT_KINDS[n].label} — ${REJECT_KINDS[n].orders}`).join('\n')}
  --reason <id>         the platform's reject reason id for THIS order (required; "xhs aftersale-negotiation --id <returns_id> --view reasons" lists them with their names)
  --description <text>  the 拒绝说明 the buyer will see (required; 10 to 100 characters)
  --execute             read the order and its reasons, send ONE request, read the order back
${WRITE_PAGE_HELP}
The platform decides which button an order has ("xhs aftersale --id" lists the action buttons): the request is sent only when the detail's actions carry a refuse button with blocked false
(a finished or cancelled order has none: STATE_CONFLICT, nothing sent). The buyer is told at once and may ask the platform to step in; this tool cannot take a refusal back (undo: null).
Not done, and said so when it matters: a reason that needs proof photos (the upload is another write; every reason of the account's two finished orders read does), the recommended-solution
and negotiate-drawer flows (*_REJECT_RECOMMEND, *_REJECT_GUIDANCE), 未发货仅退款's 「拒绝」 (the platform has no refuse request for it: the only way to refuse is to ship the order). The
page's warning check (reject-warning-check, which takes the typed words) is not called and reject_instruction is not sent; when the platform answers with a second confirmation
(reject_dialog) the row is FAILED with its words — the "continue" flag (ignore_warning) is never raised. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's
outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const kind = checkKind(opts.kind);
    const reasonId = checkReason(opts.reason);
    const description = checkDescription(opts.description);
    const spec = REJECT_KINDS[kind];
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = {
        kind: 'aftersale-reject', id, request: req(site, rejectPath(kind, id), { body: rejectBody(kind, id, { reason: reasonId, description }) }), requested: {}, unverifiable: unverifiableOf(kind),
    };

    const out = await runWriteCommand(opts, ctx, {
        site, write: spec.write, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-reject', returnsId: id, kind, button: spec.label, appliesTo: spec.orders, declared: spec.declared, reasonId, descriptionLength: [...description].length,
            reaches: 'the buyer, at once, with the words typed here; the page has no way to take a refusal back', units: REJECT_UNITS,
        },
        announce: `the after-sales list, the order's detail and its reject reasons read, ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')} `
            + '(the buyer is told at once; no undo), the detail read again',
        previewNote: `nothing was read or sent; --execute reads the order and its reasons and sends only when the platform offers 「拒绝」 enabled for it, the order is in the stage of --kind ${kind}, `
            + 'and the reason needs no proof photos; the buyer is told at once and the refusal cannot be taken back',
        undo: () => null,
        recheck: () => `xhs aftersale --id ${id}   (the order's status and action buttons as the platform has them now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ t, read }) => {
            const readDetail = async () => {
                const d = await read(afterSaleDetailPath(id));
                return { data: d.data, state: readOrderState(d.data, id) };
            };
            return {
                readBefore: async (tg) => {
                    const found = await read(afterSaleListPath(afterSaleFilters({ keyword: id }), { page: 1, pageSize: 20 }));
                    const row = assertAfterSaleRows(listField(found.data, 'after_sales', 'the after-sales list')).find((r) => r.returns_id === id);
                    if (!row) return { state: null, judged: { conflict: `the after-sales list has no order ${id} ("xhs aftersales" lists them); nothing else was asked` } };
                    const { data, state } = await readDetail();
                    const differing = agreementProblems(row, data.after_sale);
                    if (differing.length) {
                        return { state, judged: { conflict: `the list row and the detail disagree on ${differing.join(', ')}: the order changed between the two reads — read again` } };
                    }
                    const judged = judgeReject({ state, kind, reasonId, description });
                    if (judged.conflict !== undefined || judged.atDesired === true) return { state, judged };
                    const reasons = rejectReasonsOf((await read(rejectReasonsPath(id), { query: rejectReasonsQuery(id, state.status) })).data).reasons;
                    const picked = judgeReason({ reasons, reasonId });
                    if (picked.conflict !== undefined) return { state, judged: { conflict: picked.conflict } };
                    judged.reason = picked.reason;
                    tg.request = req(site, rejectPath(kind, id), { body: rejectBody(kind, id, { reason: reasonId, description, updateAt: state.updateAt }) });
                    tg.requested = requestedAfter({ kind, reasonId, description }, id);
                    return { state, judged };
                },
                atDesired: (tg, before) => before.judged.atDesired === true,
                conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
                refusal: (tg, answer) => refusalOf(answer.data),
                // the platform's second confirmation (reject_dialog), if it asked for one: shown on the row, never answered (the "continue" flag is not a thing this tool can raise)
                failure: (tg, answer) => {
                    const dialog = dialogOf(answer.env.json);
                    if (dialog === null) return null;
                    return {
                        platformDialog: dialog,
                        detail: `[the platform's second confirmation — reject_dialog${dialog.title ? `: ${dialog.title}` : ''}${dialog.content ? ` — ${dialog.content}` : ''}; this tool does not press 继续提交]`,
                    };
                },
                readAfter: async (tg, answer, before) => {
                    const { state } = await readDetail();
                    return { id, observed: observedAfter(state, { kind, description }), state, info: describeReject({ before: before.state, after: state, judged: before.judged, reason: before.judged.reason }) };
                },
                sideEffects: (tg, before, after) => movedUnasked(before.state, after.state),
                report: (tg, before, after) => ({ status: { before: before.state.status, after: after.state.status }, refused: after.info.refused, reason: after.info.reason }),
            };
        },
    });
    return out;
}
