// `aftersale-auto`: the AUTOMATIC actions of ONE after-sales order, the way the 售后详情页 does them (src/ark/aftersale-auto.mjs): 物流签收自动退 (--kind sign-receive), 直接退款
// (refund-direct), 省心拦截退 (refund-after-back), 拦拒自动退 (back-refund) and 开启自动拒绝 (reject).
//
// Four of the five MOVE MONEY, now or later, from the seller's account to the buyer, and no page takes any of them back; 开启自动拒绝 tells the buyer, later, that the application is
// refused. Preview unless --execute: the exact request, nothing read, nothing sent (the buyer's account id of the direct refund is read at --execute and never shown). With --execute
// the order is looked up in the list and its detail read, and NOTHING is sent unless
//   * the platform offers the button (the detail's `actions[]` carries a code of the kind with blocked false — the SERVER decides) for the order's type and status as the page's
//     table has it (for reject: a *_REJECT button, and the reason carries the operation AGREE_AUTO_REJECT, enabled, and needs no proof photos);
//   * the page's own other flows are not in the way (the freight-reimbursement window; for refund-after-back the gray switch that merges the refuse form into the request);
//   * what the page would promise can be read (the direct refund's amount, the order's update time): a missing or wrong-unit field is SCHEMA_MISMATCH, not a guess.
// Then ONE request, never retried (a lost answer is INDETERMINATE: the order is read, not re-sent), then the order is read again. The read-back is held to what the page says (a
// refund: completed, refunded, the refund fee equal to the amount; sign-receive: the list row's sign_auto_receive_type 1 / 2; reject: the list row's agree_auto_reject_audit) — and
// the two subscriptions that have no field to read are said to be unverifiable and end ACCEPTED_UNVERIFIED with the order's buttons before and after.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's after-sales orders were all finished or cancelled when this was written,
// and a finished order carries no action buttons — the buttons' own shape has not been seen. The gray switch after_sale_ark_negotiate IS on for the account, so refund-after-back
// is STATE_CONFLICT there.

import { requireOption } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { AFTERSALE_APP, assertReturnsId } from '../ark/aftersales.mjs';
import { observedRefundCents } from '../ark/aftersale-agree.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import { GATE_PATH, gateBody, gatesOf } from '../ark/aftersale-lookup.mjs';
import { rejectReasonsOf, rejectReasonsPath, rejectReasonsQuery } from '../ark/aftersale-negotiation.mjs';
import {
    AUTO_KINDS, AUTO_KIND_NAMES, AUTO_UNITS, NEGOTIATE_GRAY_KEY, autoBody, autoPath, checkDescription, checkKind, checkReason, describeAuto, judgeAuto, judgeAutoReject, judgeAutoRejectReason,
    observedAfter, requestedReject, sideEffectsOf, unverifiableOf,
} from '../ark/aftersale-auto.mjs';
import { promptOf, shownRequest, statusPair } from '../ark/aftersale-logistics-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readOrder, readOrderAgain } from './aftersale-write-common.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per kind. */
export const WRITE_IDS = Object.freeze(AUTO_KIND_NAMES.map((k) => AUTO_KINDS[k].write));

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, kind: { type: 'string' }, reason: { type: 'string' }, description: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-auto — set an AUTOMATIC action on ONE after-sales order: refund on sign / direct refund / refund after the parcel is back / auto-refuse (preview unless --execute)

  --id <returns_id>     the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --kind <k>            which action (required) — the platform offers the buttons, so say which you expect; a wrong one is refused after the order is read:
${AUTO_KIND_NAMES.map((n) => `                          ${n.padEnd(18)} ${AUTO_KINDS[n].label}${AUTO_KINDS[n].money ? '  [MONEY: refunds the buyer, now or later; no page switches it off]' : ''}\n${' '.repeat(45)}${AUTO_KINDS[n].orders}`).join('\n')}
  --reason <id>         --kind reject: the platform's reject reason id for THIS order, one that lists the operation AGREE_AUTO_REJECT ("xhs aftersale-negotiation --id <returns_id> --view reasons")
  --description <text>  --kind reject: the 拒绝说明 the buyer will see, 10 to 100 characters
  --execute             read the order, send ONE request, read the order back
${WRITE_PAGE_HELP}
The platform decides which button an order has ("xhs aftersale --id" lists the action buttons): the request is sent only when the detail's actions carry a button of the kind with
blocked false, for the order's type and status as the page's table has it — a finished or cancelled order has none (STATE_CONFLICT, nothing sent). The four money kinds are never
undone by this tool (undo: null). refund-direct refunds the buyer at once without the goods being received; its body carries the buyer's account id, read off the detail and
never shown. refund-after-back is STATE_CONFLICT while the gray switch ${NEGOTIATE_GRAY_KEY} is on (the page then merges the refuse form into it: not built). reject needs a
reason that lists AGREE_AUTO_REJECT and no photos (the upload is another write). The page's continue flags (ignoreWarning, confirmDelivery …) are never sent.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const kind = checkKind(opts.kind);
    const spec = AUTO_KINDS[kind];
    let reasonId = null;
    let description = null;
    if (kind === 'reject') {
        reasonId = checkReason(opts.reason);
        description = checkDescription(opts.description);
    } else if (opts.reason !== undefined || opts.description !== undefined) {
        throw usageError('--reason and --description belong to --kind reject (the refusal\'s reason and words); the other kinds have none');
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = {
        kind: 'aftersale-auto', id, request: req(site, autoPath(kind, id), { body: autoBody(kind, id, { reason: reasonId, description }) }), requested: {}, unverifiable: unverifiableOf(kind),
    };

    const out = await runWriteCommand(opts, ctx, {
        site, write: spec.write, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-auto', returnsId: id, kind, button: spec.label, appliesTo: spec.orders, declared: spec.declared, moves: spec.moves,
            ...(kind === 'reject' ? { reasonId, descriptionLength: [...description].length } : {}), units: AUTO_UNITS,
        },
        announce: `${spec.money ? 'MONEY — nothing here is undone by this tool: ' : ''}the after-sales list and the order's detail read${spec.gray ? ', the gray switch read' : ''}${kind === 'reject' ? ', its reject reasons read' : ''}, `
            + `ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')}, the order read again`,
        previewNote: `nothing was read or sent; --execute reads the order and sends only when the platform offers 「${spec.label}」 enabled for it and the page's own table has it for this order's type and status`
            + `${spec.money ? '; this refunds the buyer from the seller\'s account, now or later, and no page switches it off' : '; this tells the buyer later and no page switches it off'}`,
        undo: () => null,       // the page has no way to switch any of the five off
        recheck: () => `xhs aftersale --id ${id}   (the order's status, refund fields and action buttons as the platform has them now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const got = await readOrder(read, id);
                if (got.conflict !== undefined) return { state: got.state, judged: { conflict: got.conflict } };
                const { state } = got;
                let judged;
                if (kind === 'reject') {
                    judged = judgeAutoReject({ state });
                    if (judged.conflict !== undefined || judged.atDesired === true) return { state, judged };
                    const reasons = rejectReasonsOf((await read(rejectReasonsPath(id), { query: rejectReasonsQuery(id, state.status) })).data).reasons;
                    const picked = judgeAutoRejectReason({ reasons, reasonId });
                    if (picked.conflict !== undefined) return { state, judged: { conflict: picked.conflict } };
                    judged.reason = picked.reason;
                    tg.request = req(site, autoPath(kind, id), { body: autoBody(kind, id, { reason: reasonId, description, updateAt: state.updateAt }) });
                    tg.requested = requestedReject(state);
                } else {
                    judged = judgeAuto({ state, kind });
                    if (judged.needGray === true) {
                        const keys = [NEGOTIATE_GRAY_KEY];
                        const gates = gatesOf((await read(GATE_PATH, { body: gateBody(keys) })).data, keys);
                        judged = judgeAuto({ state, kind, gray: gates.switches[NEGOTIATE_GRAY_KEY] });
                    }
                    if (judged.conflict !== undefined || judged.atDesired === true) return { state, judged };
                    tg.request = req(site, autoPath(kind, id), { body: autoBody(kind, id, { userId: state.userId }) });
                    tg.requested = judged.requested;
                }
                // what is about to go, in the log, with the platform's own words about it: the request is sent next, with no pause (the operator's --execute is the decision)
                ctx.note(`[CONFIRM] ${id}: ${spec.label}${judged.amount ? ` — refunds ${judged.amount.value.toFixed(2)} 元 (${judged.amount.source.split(' ')[0]})` : ''}`
                    + `${judged.confirm?.message ? ` — the platform's confirm text: ${judged.confirm.message}` : ''}`
                    + `${judged.confirm?.agreementRequired ? ' — the platform asks the page to show an agreement (an acknowledgement in the page only: no request carries it)' : ''}`
                    + `${judged.warnings?.length ? ` — ${judged.warnings.join('; ')}` : ''}`);
                return { state, judged };
            },
            atDesired: (tg, before) => before.judged.atDesired === true,
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => refusalOf(answer.data),
            // the platform's prompt (a second confirmation, 402 / 12), if it asked for one: shown on the row, never answered
            failure: (tg, answer) => promptOf(answer.env),
            readAfter: async (tg, answer, before) => {
                const state = await readOrderAgain(read, id, { withRow: kind === 'sign-receive' || kind === 'reject' });
                return { id, observed: observedAfter(state, { kind }), state, info: describeAuto({ before: before.state, after: state, judged: before.judged, kind }) };
            },
            sideEffects: (tg, before, after) => sideEffectsOf(before.state, after.state, kind),
            report: (tg, before, after) => ({
                status: statusPair(before.state, after.state),
                ...(kind === 'refund-direct' ? { refund: { shown: before.judged.amount.value, refundFeeCents: observedRefundCents(after.state) ?? null, units: '元 (shown) / 分 (refundFeeCents)' } } : {}),
                ...(before.judged.warnings?.length ? { pageWarnings: before.judged.warnings } : {}),
            }),
        }),
    });
    // the buyer's account id of the direct refund's body is never in a result
    out.result.items = out.result.items.map((it) => (it.request ? { ...it, request: shownRequest(it.request) } : it));
    return out;
}
