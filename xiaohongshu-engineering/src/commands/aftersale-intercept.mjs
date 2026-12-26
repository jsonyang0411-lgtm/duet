// `aftersale-intercept`: ask the carrier to INTERCEPT the parcel of ONE shipped refund-only after-sales order, the way the 售后详情页's 「快递拦截」 button does (src/ark/aftersale-intercept.mjs).
//
// The page's flow is two requests: POST logistic_intercept/validate (the dialog: the platform's text, its buttons) and — only from the dialog's confirm button INTERCEPT / CONFIRM —
// POST logistic_intercept/create. This tool sends the SECOND only: the first one's server semantics were never seen and it is not a registered read (see the module's header), so it is
// not asked. What holds the create back instead:
//   * the platform offers the button (the detail's `actions[]` carries REFUND_ONLY_LOGISTIC_INTERCEPT, or _COMPLETED, with blocked false — the SERVER decides) for the order's type and
//     status as the page's table has it; the old detail page's own conditions for the button hold (the parcel is recorded in transit, the list row does not hide the tool);
//   * the order has no interception order yet (a second one is not made: NO_CHANGE_NEEDED);
//   * the seller said --intercept (without it --execute reads the order and says what it would send, and sends nothing: STATE_CONFLICT).
// Then ONE request, never retried (a lost answer is INDETERMINATE: the order is read, not re-sent), then the detail and the interception log (GET logistic-status-logs) are read: the
// order must show an interception order, or the log must have entries. The platform's prompts (402 / 12, a second confirmation) are shown and never answered.
//
// The interception is real — the platform asks the carrier to stop or return the parcel — and the page says the carrier's fee is settled offline with the carrier. Nothing here can
// undo it (undo: null). NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account has no shipped refund-only order in progress (its 19
// after-sales orders are finished or cancelled and carry no buttons), so the interception's fields are the page code's.

import { requireOption } from '../args.mjs';
import { AFTERSALE_APP, assertReturnsId } from '../ark/aftersales.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import {
    ARBITRATION_PATHS, INTERCEPT_REFUSAL, INTERCEPT_UNITS, INTERCEPT_WRITE, PATHS, describeIntercept, interceptBody, interceptLogOf, interceptLogQuery, judgeIntercept, noInterceptLog,
    observedAfter, requestedAfter, sideEffectsOf,
} from '../ark/aftersale-intercept.mjs';
import { promptOf, statusPair } from '../ark/aftersale-logistics-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readOrder, readOrderAgain } from './aftersale-write-common.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze([INTERCEPT_WRITE]);

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, intercept: { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-intercept — intercept the parcel of ONE shipped refund-only after-sales order (preview unless --execute; the interception needs --intercept as well)

  --id <returns_id>   the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --intercept         say that you want the interception sent: without it --execute reads the order, says whether the platform offers the interception, and sends NOTHING
  --execute           read the order, and — with --intercept, when the platform offers the button — send ONE interception request, then read the order and the interception log back
${WRITE_PAGE_HELP}
The platform decides which button an order has ("xhs aftersale --id" lists the action buttons): the interception is sent only when the detail's actions carry 「快递拦截」
(REFUND_ONLY_LOGISTIC_INTERCEPT, or _COMPLETED) with blocked false, the parcel is recorded in transit (refund_only_delivery_status 1) and the order has no interception order yet.
The page's own first step — the validation that answers the confirm dialog — is NOT asked: its server semantics were never seen and it is not a registered read. The platform really asks the
carrier to stop or return the parcel; the page says the fee is settled offline with the carrier; this tool cannot undo it (undo: null). The read-back is the detail's interception
order or the interception log (GET logistic-status-logs). The page's continue flags are never sent; the platform's prompts are shown and never answered.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too — without --intercept the row is STATE_CONFLICT), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const intercept = opts.intercept === true;
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'aftersale-intercept', id, request: req(site, PATHS.interceptCreate, { body: interceptBody(id) }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: INTERCEPT_WRITE, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-intercept', returnsId: id, intercept, button: '快递拦截', appliesTo: '已发货仅退款，待商家审核（或已完成的极速退款），物流在途',
            declared: '页面：先 validate 取弹框，确认键是 INTERCEPT / CONFIRM 才 create；需要线下与快递商进行费用结算（本命令只发 create，不问 validate）',
            moves: 'the platform asks the carrier to stop or return the parcel (a fee may be due, settled offline with the carrier); the page has no way to take it back', units: INTERCEPT_UNITS,
        },
        announce: `MONEY (a fee may be due) — not undone by this tool: the after-sales list and the order's detail read${intercept ? ', ONE POST logistic_intercept/create if the platform offers it, '
            + 'the order and the interception log read again' : ' (no --intercept: nothing will be sent)'}`,
        previewNote: 'nothing was read or sent; --execute reads the order and says whether the platform offers 「快递拦截」; --intercept as well sends the interception (the page\'s validation dialog is not asked); '
            + 'the platform really asks the carrier to stop the parcel and this cannot be taken back',
        undo: () => null,       // the page has no way to withdraw an interception
        recheck: () => `xhs aftersale-arbitration --id ${id} --view intercept-log   (the interception log) and xhs aftersale --id ${id} — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const got = await readOrder(read, id);
                if (got.conflict !== undefined) return { state: got.state, judged: { conflict: got.conflict } };
                const { state } = got;
                const judged = judgeIntercept({ state });
                if (judged.conflict !== undefined || judged.atDesired === true) return { state, judged };
                if (!intercept) {
                    const said = judged.confirm?.message ? ` The platform's confirm text of the button: ${judged.confirm.message}` : '';
                    return {
                        state,
                        judged: {
                            ...judged,
                            conflict: `the platform offers 「快递拦截」 (${judged.action.code}, enabled) for this order and the parcel is recorded in transit. --intercept was not given, so nothing was sent: `
                                + `run again with --intercept to send the interception — the platform will ask the carrier to stop the parcel, which no page takes back.${said}`,
                        },
                    };
                }
                tg.requested = requestedAfter(id);
                ctx.note(`[CONFIRM] ${id}: 快递拦截 — the platform offers ${judged.action.code}${judged.confirm?.message ? `; the platform's confirm text: ${judged.confirm.message}` : ''}`);
                return { state, judged };
            },
            atDesired: (tg, before) => before.judged.atDesired === true,
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => refusalOf(answer.data),
            failure: (tg, answer) => promptOf(answer.env),
            readAfter: async (tg, answer, before) => {
                const state = await readOrderAgain(read, id);
                // the interception log names its package; read it as the arbitration view does ("no log" only in the form seen, for this return's package)
                let log = null;
                let logError = null;
                if (state.packageId !== null) {
                    try {
                        const a = await read(ARBITRATION_PATHS.interceptLog, { query: interceptLogQuery(id) }, { refusals: [INTERCEPT_REFUSAL] });
                        log = a.refusal ? noInterceptLog(a.data, state.packageId) : interceptLogOf(a.data, state.packageId);
                    } catch (err) {
                        // a stop (login, risk control) is the run's; a log that cannot be read is the read-back's one source less, said on the row
                        if (err?.code !== 'SCHEMA_MISMATCH' && err?.code !== 'PLATFORM_ERROR') throw err;
                        logError = err.message;
                    }
                }
                const info = describeIntercept({ before: before.state, after: state, judged: before.judged, log });
                return { id, observed: observedAfter(state, log), state, info: logError === null ? info : { ...info, logError } };
            },
            sideEffects: (tg, before, after) => sideEffectsOf(before.state, after.state),
            report: (tg, before, after) => ({ status: statusPair(before.state, after.state) }),
        }),
    });
}
