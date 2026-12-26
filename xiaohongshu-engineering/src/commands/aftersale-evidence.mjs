// `aftersale-evidence`: write to the PLATFORM about an after-sales order it stepped into (平台介入中) — a 留言 or a 补充举证 — the way the 售后详情页's two drawers do
// (src/ark/aftersale-evidence.mjs).
//
// What is written here goes into the platform's arbitration ticket, and the platform rules on it — which can go against the seller and move money; the page has no way to take a
// message or a proof back (undo: null). Preview unless --execute: the exact request (the ticket and the form are read at --execute), nothing read, nothing sent. With --execute the
// order is looked up in the list and its detail read, and NOTHING is sent unless
//   * the platform offers the button of the kind (the detail's `actions[]` carries a *_PLATFORM_INVOLVED_LEAVE_MESSAGE / *_PLATFORM_INVOLVED_REPLENISH with blocked false — the
//     SERVER decides) and the order is under intervention (status 14) with a platform ticket;
//   * the form the page would show can be completed: the gray form needs only the words, the other one a reason and a way to contact the buyer from the platform's own
//     supply_proof/config lists;
//   * the dispute's record can be read (it is what the result is held to).
// Then ONE request, never retried, then the dispute's record and the detail are read again. The words cannot be read back (the record shows the seller's messages as a count and
// the proof as a flag), so the best outcome is ACCEPTED_UNVERIFIED with the fields that were read back matching. Photos and files are another write: both lists are [].
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): no after-sales order of the account is under intervention, so no button, no ticket and
// no dispute record has been seen.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP, assertReturnsId } from '../ark/aftersales.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import { ARBITRATION_PATHS, configQuery, recordsOf, recordsPath, recordsQuery } from '../ark/aftersale-arbitration.mjs';
import { dialogFailure } from '../ark/aftersale-forms-write.mjs';
import {
    EVIDENCE_KINDS, EVIDENCE_KIND_NAMES, EVIDENCE_UNITS, SUPPLY_PROOF_PATH, evidenceGate, evidenceOptions, judgeEvidence, movedUnasked, observedAfter, previewBody, proofConfigOf,
} from '../ark/aftersale-evidence.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { lookupOrder, readDetail } from './aftersale-forms.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per form of the one request. */
export const WRITE_IDS = Object.freeze(EVIDENCE_KIND_NAMES.map((k) => EVIDENCE_KINDS[k].write));

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, kind: { type: 'string' }, text: { type: 'string' }, 'reject-reason': { type: 'string' }, 'concat-user-type': { type: 'string' },
    execute: { type: 'boolean' },
};

export const help = `xhs aftersale-evidence — write to the platform about an after-sales order it stepped into: a message (留言) or a supplementary proof (补充举证) (preview unless --execute)

  --id <returns_id>         the return id (售后单号; "xhs aftersales --status 14" lists the ones under platform intervention) (required)
  --kind <k>                which (required):
${EVIDENCE_KIND_NAMES.map((n) => `                              ${n.padEnd(9)} ${EVIDENCE_KINDS[n].button}`).join('\n')}
  --text <words>            what you write to the platform (required; at most 200 characters)
  --reject-reason <name>    --kind evidence, the non-gray form only (route_to_dispute false): a reason from the platform's supply_proof/config list
  --concat-user-type <name> --kind evidence, the non-gray form only: how the buyer is contacted, from the platform's supply_proof/config list
  --execute                 read the order, the dispute and the form's config, send ONE request, read the dispute back
${WRITE_PAGE_HELP}
What you write goes into the platform's arbitration and cannot be taken back (undo: null); the platform rules on it, and a ruling can go against the seller and move money. The
request is sent only when the detail's actions carry the button of the kind with blocked false, the order is under intervention (14) and has its ticket — otherwise STATE_CONFLICT,
nothing sent (every order of the account is finished or cancelled: none has these). Photos and files are another write and are not sent (both lists are []). The words cannot be
read back, so the best outcome is ACCEPTED_UNVERIFIED.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const inputs = evidenceOptions(opts);
    const spec = EVIDENCE_KINDS[inputs.kind];
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'aftersale-evidence', id, request: req(site, SUPPLY_PROOF_PATH, { body: previewBody({ kind: inputs.kind, text: inputs.text, returnsId: id }) }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: spec.write, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-evidence', returnsId: id, kind: inputs.kind, button: spec.button, supplyProofType: spec.type,
            reaches: 'the platform\'s arbitration ticket, in the seller\'s words; the platform rules on it (a ruling can go against the seller and move money); the page has no way to take it back',
            units: EVIDENCE_UNITS,
        },
        announce: `the after-sales list, the order's detail, the dispute's record${spec.type === 1 ? ' and the proof form\'s config' : ''} read, ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')} `
            + '(into the platform\'s arbitration; no undo), the record read again',
        previewNote: `nothing was read or sent; --execute reads the order and sends only when the platform offers 「${spec.label}」 enabled for it, the order is under intervention (14) with its ticket, `
            + 'and the form can be completed; what you write goes into the arbitration and cannot be taken back',
        undo: () => null,
        recheck: () => `xhs aftersale-arbitration --id ${id} --view records,photos   (the dispute's record as the platform has it now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readRecord = async () => recordsOf((await read(recordsPath(id), { query: recordsQuery(id) })).data).current;
            return {
                readBefore: async (tg) => {
                    const order = await lookupOrder(read, id);
                    if (order.conflict) return { state: order.state ?? null, judged: { conflict: order.conflict } };
                    const state = order.state;
                    // the cheap, decisive checks first: no button / not under intervention / no ticket → nothing else is asked
                    const gate = evidenceGate({ kind: inputs.kind, state });
                    if (gate.conflict) return { state, judged: { conflict: gate.conflict } };
                    const current = await readRecord();
                    let config = null;
                    if (spec.type === 1 && state.routeToDispute !== true) {
                        config = proofConfigOf((await read(ARBITRATION_PATHS.config, { query: configQuery(state.ticketNo, id) })).data);
                    }
                    const judged = judgeEvidence({ kind: inputs.kind, state, inputs, config, current });
                    if (judged.conflict) return { state, judged: { conflict: judged.conflict } };
                    tg.request = req(site, SUPPLY_PROOF_PATH, { body: judged.wire });
                    tg.requested = judged.requested;
                    tg.unverifiable = judged.unverifiable;
                    ctx.note(`[CONFIRM] ${id}: ${spec.label} to the platform (ticket ${state.ticketNo}) — ${judged.info.form} — what is written goes into the arbitration and cannot be taken back`);
                    return { state, current, judged };
                },
                atDesired: () => false,
                conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
                refusal: (tg, answer) => refusalOf(answer.data),
                failure: (tg, answer) => dialogFailure(answer),
                readAfter: async (tg, answer, before) => {
                    const { state } = await readDetail(read, id);
                    const current = await readRecord();
                    return { id, observed: observedAfter({ state, current }), state, notes: before.judged.notes ?? [], info: { record: current ? { ticketNo: current.ticketNo, messages: current.merchantMessages, proof: current.merchantSupplyProof } : null, form: before.judged.info } };
                },
                sideEffects: (tg, before, after) => movedUnasked(before.state, after.state),
                report: (tg, before, after) => ({ kind: inputs.kind, status: { before: before.state.status, after: after.state.status }, record: after.info.record, recordBefore: before.current ? { messages: before.current.merchantMessages, proof: before.current.merchantSupplyProof } : null }),
            };
        },
    });
}
