// `aftersale-freight-claim`: answer the buyer's claim for the freight of the return shipment — agree (and refund), change the amount, or refuse — the way the 售后详情页's 「退款退运费」
// dialog does when the order has a freight-reimbursement window (src/ark/aftersale-freight-claim.mjs).
//
// MONEY: agreeing refunds the order AND pays the buyer's return freight out of the seller's account, the buyer is told at once, and the page has no way to cancel it (undo: null).
// Preview unless --execute: the exact request (the amount is read at --execute), nothing read, nothing sent. With --execute the order is looked up in the list and its detail
// read, and NOTHING is sent unless
//   * the order's freight-reimbursement window is open (new_reimbursement_window and promise_ship_fee: the page opens this dialog instead of the plain refund — the flow
//     aftersale-agree refuses) and the platform offers a refund button of the dialog with blocked false (the SERVER decides);
//   * the reimbursement order's detail (POST promiss/express/detail) gives the freight and the order refund, and they add up to the dialog's total;
//   * the kind can be completed here: agree can; modify and reject need a proof photo on the page and so are refused with 「需要上传凭证，本命令不支持」 (nothing sent), and the
//     exchange dialogs (waybill and goods) are not built.
// Then ONE request, never retried (a lost answer is INDETERMINATE: the order is read, not re-sent), then the detail and the reimbursement card are read again: the order completed (4),
// refunded, the refund the dialog promised, and the card's amount equal to the freight in 分 — anything else is ACCEPTED_UNVERIFIED with what was seen.
// An agreement already done (the order completed and refunded, the order's refund and the card's amount equal to what the dialog computes) is NO_CHANGE_NEEDED, nothing sent.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's one reimbursed return is finished, so no order has the window open and
// no button; the reimbursement detail's shape was read on that finished return only.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP, assertReturnsId } from '../ark/aftersales.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import {
    ARBITRATION_PATHS, REIMBURSEMENT_REFUSAL, noReimbursementOrder, reimbursementDetailBody, reimbursementDetailOf, reimbursementOf, reimbursementQuery,
} from '../ark/aftersale-arbitration.mjs';
import { dialogFailure, fenText } from '../ark/aftersale-forms-write.mjs';
import {
    FREIGHT_KINDS, FREIGHT_KIND_NAMES, FREIGHT_UNITS, freightBody, freightGate, freightOptions, judgeFreight, maybeDone, movedUnasked, observedAfter,
} from '../ark/aftersale-freight-claim.mjs';
import { observedRefundCents } from '../ark/aftersale-agree.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { lookupOrder, readDetail } from './aftersale-forms.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per answer of the dialog. */
export const WRITE_IDS = Object.freeze(FREIGHT_KIND_NAMES.map((k) => FREIGHT_KINDS[k].write));

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, kind: { type: 'string' }, amount: { type: 'string' }, reason: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-freight-claim — answer the buyer's claim for the return freight of ONE after-sales order (MONEY; preview unless --execute)

  --id <returns_id>   the return id (售后单号; "xhs aftersale-arbitration --id <id> --view reimbursement,reimbursement-detail" shows the claim) (required)
  --kind <k>          the answer (required):
${FREIGHT_KIND_NAMES.map((n) => `                        ${n.padEnd(7)} ${FREIGHT_KINDS[n].label}${FREIGHT_KINDS[n].proofRequired ? '  (the page requires a proof photo: refused here, nothing sent)' : '  [MONEY: refunds the buyer and pays the freight, cannot be undone]'}`).join('\n')}
  --amount <元>       --kind modify: the freight you propose instead, at most two decimals, at most 1000 (the request carries 分)
  --reason <words>    --kind modify (at most 100 characters) / reject (at most 200): the words shown to the buyer
  --execute           read the order and the reimbursement, send ONE request, read both back
${WRITE_PAGE_HELP}
Agreeing refunds the order and pays the freight the platform computed (the dialog's 「补偿买家退货运费」), out of the seller's account; the buyer is told at once and this tool cannot
take it back (undo: null). The request is sent only when the order's freight-reimbursement window is open and the platform offers the dialog's refund button with blocked false;
otherwise STATE_CONFLICT, nothing sent (every order of the account is finished: none has the window). The amounts are 分 on the wire (the dialog's 元 text times 100), 元 in the
result; the read-back compares whole 分. The page's continue flag (ignore_warning) and the exchange forms' waybill are never sent.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const inputs = freightOptions(opts);
    const spec = FREIGHT_KINDS[inputs.kind];
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = {
        kind: 'aftersale-freight-claim', id, request: req(site, spec.path, { body: freightBody(inputs.kind, id, { amountFen: inputs.amountFen, reason: inputs.reason }) }), requested: {}, unverifiable: [],
    };

    return runWriteCommand(opts, ctx, {
        site, write: spec.write, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-freight-claim', returnsId: id, kind: inputs.kind, answer: spec.label,
            moves: spec.proofRequired
                ? 'MONEY (the freight the seller would be asked to bear is changed or refused): refused here — the page requires a proof photo, which is another write'
                : 'MONEY: refunds the order and pays the buyer\'s return freight out of the seller\'s account; the buyer is told at once; the page has no way to cancel it',
            units: FREIGHT_UNITS,
        },
        announce: `MONEY — ${spec.proofRequired ? 'refused for want of a proof photo: ' : 'a refund and the return freight, cannot be undone: '}the after-sales list, the order's detail, the reimbursement order's detail and card read, `
            + `ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')}, both read again`,
        previewNote: `nothing was read or sent; --execute reads the order and sends only when the freight-reimbursement window is open and the platform offers the dialog's refund button enabled${spec.proofRequired ? `; --kind ${inputs.kind} is refused there (the page requires a proof photo)` : '; this refunds the buyer and pays the freight from the seller\'s account and cannot be undone'}`,
        undo: () => null,
        recheck: () => `xhs aftersale-arbitration --id ${id} --view reimbursement,reimbursement-detail   (the claim and its amounts as the platform has them now) and xhs aftersale --id ${id} — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readCard = async (row) => reimbursementOf((await read(ARBITRATION_PATHS.reimbursement, { query: reimbursementQuery(row) })).data);
            return {
                readBefore: async (tg) => {
                    const order = await lookupOrder(read, id);
                    if (order.conflict) return { state: order.state ?? null, judged: { conflict: order.conflict } };
                    const { state, row } = order;
                    // the cheap, decisive part first: window, buttons — a finished order has neither, and nothing else is asked; except an agreement that may be done already (a completed,
                    // refunded order): the card is read once more before the "no" is the answer, so that a finished claim reads as "nothing to do" and not as a refusal
                    const gate = freightGate({ kind: inputs.kind, state });
                    if (gate.conflict && !maybeDone(inputs.kind, state)) return { state, judged: { conflict: gate.conflict } };
                    const detailAnswer = await read(ARBITRATION_PATHS.reimbursementDetail, { method: 'POST', body: reimbursementDetailBody(row) }, { refusals: [REIMBURSEMENT_REFUSAL] });
                    let detail = null;
                    if (detailAnswer.refusal) noReimbursementOrder(detailAnswer.data);
                    else detail = reimbursementDetailOf(detailAnswer.data);
                    const existing = await readCard(row);
                    const judged = judgeFreight({ kind: inputs.kind, state, detail, existing, inputs });
                    if (judged.conflict !== undefined || judged.atDesired === true) return { state, row, existing, judged };
                    tg.request = req(site, spec.path, { body: judged.body });
                    tg.requested = judged.requested;
                    ctx.note(`[CONFIRM] ${id}: ${spec.label} — refunds the order ${fenText(judged.orderFen)} 元 and pays the return freight ${fenText(judged.approveFen)} 元 (approve_amount ${judged.approveFen} 分)`
                        + `${judged.confirm?.message ? ` — the platform's confirm text: ${judged.confirm.message}` : ''}`);
                    return { state, row, existing, judged };
                },
                atDesired: (tg, before) => before.judged.atDesired === true,
                conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
                refusal: (tg, answer) => refusalOf(answer.data),
                failure: (tg, answer) => dialogFailure(answer),
                readAfter: async (tg, answer, before) => {
                    const { state } = await readDetail(read, id);
                    const reimbursement = await readCard(before.row);
                    const orderRefundCents = observedRefundCents(state);
                    return {
                        id, observed: observedAfter({ state, reimbursement, orderRefundCents }), state,
                        info: {
                            status: { before: before.state.status, after: state.status }, refunded: { before: before.state.refunded, after: state.refunded },
                            refundFee: { fen: orderRefundCents ?? null, source: 'refund_fee of the detail (else extra_info.refund_info)' },
                            reimbursement: reimbursement.present ? { status: reimbursement.reimbursement.status, statusText: reimbursement.reimbursement.statusText, amountFen: reimbursement.reimbursement.amount?.fen ?? null } : null,
                            promised: before.judged.info,
                        },
                    };
                },
                sideEffects: (tg, before, after) => movedUnasked(before.state, after.state),
                report: (tg, before, after) => ({ kind: inputs.kind, status: after.info.status, refunded: after.info.refunded, refundFee: after.info.refundFee, reimbursement: after.info.reimbursement, promised: after.info.promised }),
            };
        },
    });
}
