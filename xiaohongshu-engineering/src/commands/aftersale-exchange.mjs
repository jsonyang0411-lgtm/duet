// `aftersale-exchange`: the logistics steps of ONE after-sales order, the way the 售后详情页's buttons do them (src/ark/aftersale-exchange.mjs): 确认收货 (--kind receive),
// 确认收货并发货 (receive-and-ship), 发货 (ship) and 修改物流信息 (express-edit) of an exchange, and 代买家填写运单 (fill-express) of a return or an exchange.
//
// Write, reaches the buyer: the receipt of an exchange cannot be taken back and a shipment is on the buyer's order the moment it is written (the page has no way to revoke a
// shipment — only its waybill can be corrected, with --kind express-edit). Preview unless --execute: the exact request (the waybill number by its last four characters, --raw for all of
// it), nothing read, nothing sent. With --execute the order is looked up in the list and its detail read, and NOTHING is sent unless
//   * the platform offers the button (the detail's `actions[]` carries a code of the kind with blocked false — the SERVER decides) and the order's type and status are the ones the
//     page's table draws it for (a receipt button on anything but an exchange is refused: the same request is 「已收到货同意退款」 there, which refunds);
//   * for the waybill kinds, the carrier is one the platform lists (the order's package list; for fill-express the account's return-carrier list or 「其他快递」), and the order does
//     not already record this very waybill (then NO_CHANGE_NEEDED);
//   * no freight-reimbursement window is open (the page diverts a receipt into another flow then: STATE_CONFLICT).
// Then ONE request, never retried (a lost answer is INDETERMINATE: the order is read, not re-sent), then the detail is read again: the status and the waybill must be what the page
// says the write leads to. The platform's 「发货确认」 prompt (code 402 / 12) is the page's 继续发货 dialog: the row is FAILED with its words and the continue flags
// (confirmDelivery, ignoreWarning) are never sent.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's after-sales orders were all finished or cancelled when this was written,
// and a finished order carries no action buttons — the buttons' own shape (blocked, the confirm texts) and the exchange's fields have not been seen.

import { requireOption } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { AFTERSALE_APP, assertReturnsId } from '../ark/aftersales.mjs';
import { refusalOf } from '../ark/aftersale-action-state.mjs';
import { companiesOf } from '../ark/aftersale-negotiation.mjs';
import { checkCompanyCode, checkExpressNo } from '../ark/express-write.mjs';
import { companyList } from '../ark/logistics-abnormal.mjs';
import {
    EXCHANGE_KINDS, EXCHANGE_KIND_NAMES, EXCHANGE_UNITS, checkKind, describeExchange, exchangeBody, exchangePath, judgeExchange, observedAfter, requestedAfter, sideEffectsOf,
} from '../ark/aftersale-exchange.mjs';
import { PATHS, companiesBody, expressNoTail, pickCarrier, promptOf, shellWord, shownRequest, statusPair } from '../ark/aftersale-logistics-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, rawWarning, req } from './named.mjs';
import { readOrder, readOrderAgain } from './aftersale-write-common.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per kind. */
export const WRITE_IDS = Object.freeze(EXCHANGE_KIND_NAMES.map((k) => EXCHANGE_KINDS[k].write));

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, kind: { type: 'string' }, 'express-company-code': { type: 'string' }, 'express-no': { type: 'string' }, raw: { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-exchange — the logistics steps of ONE after-sales order: receive / ship an exchange, or fill in the buyer's waybill (preview unless --execute)

  --id <returns_id>          the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --kind <k>                 which step (required) — the platform offers the buttons, so say which you expect; a wrong one is refused after the order is read:
${EXCHANGE_KIND_NAMES.map((n) => `                               ${n.padEnd(17)} ${EXCHANGE_KINDS[n].label} — ${EXCHANGE_KINDS[n].orders}`).join('\n')}
  --express-company-code <c> the carrier's code as the platform lists it (every kind but receive): for receive-and-ship, ship and express-edit the order's list
                             ("xhs logistics-abnormal --companies" prints the carriers), for fill-express the return-carrier list ("xhs aftersale-negotiation --view companies") or "other" (其他快递)
  --express-no <no>          the waybill number, no spaces (every kind but receive)
  --raw                      show the waybill number in full in the request (its last four characters otherwise); the result is then marked sensitive
  --execute                  read the order, send ONE request, read the order back
${WRITE_PAGE_HELP}
The platform decides which button an order has ("xhs aftersale --id" lists the action buttons): the request is sent only when the detail's actions carry a button of the kind with
blocked false, for the order's type and status as the page's table has it — a finished or cancelled order has none (STATE_CONFLICT, nothing sent). 确认收货 of an exchange cannot be
taken back, and it is the same request as 「已收到货同意退款」 of a return-and-refund order (which refunds): it is sent for an exchange only. A shipment is recorded at once and no page
revokes it (only the waybill is corrected: --kind express-edit). The page's continue flags (confirmDelivery, ignoreWarning) are never sent: when the platform answers 402 / 12 (the
page's 发货确认 dialog) the row is FAILED with its words. fill-express writes the BUYER's shipment on their behalf: the page says to confirm with the buyer first.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const kind = checkKind(opts.kind);
    const spec = EXCHANGE_KINDS[kind];
    let want = null;
    if (spec.waybill) {
        const code = checkCompanyCode(opts['express-company-code']);
        const expressNo = checkExpressNo(opts['express-no']);
        want = { carrier: { code, name: null }, expressNo };
    } else if (opts['express-company-code'] !== undefined || opts['express-no'] !== undefined || opts.raw) {
        throw usageError('--express-company-code, --express-no and --raw belong to the waybill kinds (receive-and-ship, ship, express-edit, fill-express); --kind receive sends no waybill');
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const raw = opts.raw === true;
    if (raw) rawWarning(ctx, 'the waybill number in full in the request the result shows');
    const target = {
        kind: 'aftersale-exchange', id,
        request: req(site, exchangePath(kind, id), { method: spec.method, body: exchangeBody(kind, id, { carrier: want?.carrier ?? null, expressNo: want?.expressNo ?? null }) }),
        requested: {}, unverifiable: [],
    };
    // a shipment is not taken back, only its waybill is corrected (express-edit); the old waybill is put back by the same command — its number is shown by its last four characters
    // unless --raw (the hint is then runnable as it stands)
    const undo = (tg, after, before) => {
        if (!spec.waybill || !before?.state || kind === 'fill-express') return null;
        const old = before.state.exchange;
        const oldCode = old.companyCode ?? old.company;
        if (kind === 'express-edit' && old.expressNo !== null && oldCode !== null) {
            const number = raw ? shellWord(old.expressNo) : `<the old waybill number, ending ${expressNoTail(old.expressNo).slice(3)}>`;
            return `xhs aftersale-exchange --id ${id} --kind express-edit --express-company-code ${shellWord(oldCode)} --express-no ${number} --execute   (puts the old waybill back)`;
        }
        return `xhs aftersale-exchange --id ${id} --kind express-edit --express-company-code <carrier> --express-no <the correct number> --execute   (a shipment cannot be taken back; only its waybill is corrected)`;
    };

    const out = await runWriteCommand(opts, ctx, {
        site, write: spec.write, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-exchange', returnsId: id, kind, button: spec.label, appliesTo: spec.orders, declared: spec.declared, moves: spec.moves,
            ...(want ? { expressCompanyCode: want.carrier.code, expressNoTail: expressNoTail(want.expressNo) } : {}), units: EXCHANGE_UNITS,
        },
        announce: `the after-sales list and the order's detail read${spec.waybill ? ', the carrier list read' : ''}, ONE ${target.request.method} ${new URL(target.request.url).pathname.replace('/api/edith/', '')}, the detail read again`,
        previewNote: `nothing was read or sent; --execute reads the order and sends only when the platform offers 「${spec.label}」 enabled for it and the page's own table has it for this order's type and status`
            + `${spec.waybill ? '; the waybill number shows by its last four characters (--raw shows it)' : ''}`,
        undo,
        recheck: () => `xhs aftersale --id ${id}   (the order's status, waybill and action buttons as the platform has them now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const got = await readOrder(read, id);
                if (got.conflict !== undefined) return { state: got.state, judged: { conflict: got.conflict } };
                const { state } = got;
                const judged = judgeExchange({ state, kind, want });
                if (judged.conflict !== undefined || judged.atDesired === true) return { state, judged };
                let carrier = null;
                if (spec.waybill) {
                    const list = spec.carriers === 'package'
                        ? companyList((await read(PATHS.packageCompanies, { body: companiesBody(state.packageId) })).data)
                        : companiesOf((await read(PATHS.returnCompanies)).data);
                    const picked = pickCarrier(list, want.carrier.code, { allowOther: spec.carriers === 'returns' });
                    if (picked.conflict !== undefined) return { state, judged: { conflict: picked.conflict } };
                    carrier = picked.carrier;
                    judged.want = { carrier, expressNo: want.expressNo };
                }
                tg.request = req(site, exchangePath(kind, id), { method: spec.method, body: exchangeBody(kind, id, { carrier, expressNo: want?.expressNo ?? null, exchangePackageId: judged.exchangePackageId }) });
                tg.requested = requestedAfter({ kind, returnsId: id, before: state });
                // what is about to go, in the log, with the platform's own words about it: the request is sent next, with no pause (the operator's --execute is the decision)
                ctx.note(`[CONFIRM] ${id}: ${spec.label}${carrier ? ` — carrier ${carrier.code}, waybill ${expressNoTail(want.expressNo)}` : ''}`
                    + `${judged.confirm?.message ? ` — the platform's confirm text: ${judged.confirm.message}` : ''}`
                    + `${judged.confirm?.agreementRequired ? ' — the platform asks the page to show an agreement (an acknowledgement in the page only: no request carries it)' : ''}`
                    + `${judged.warnings.length ? ` — ${judged.warnings.join('; ')}` : ''}`);
                return { state, judged };
            },
            atDesired: (tg, before) => before.judged.atDesired === true,
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => refusalOf(answer.data),
            // the platform's prompt (402 / 12 / a second confirmation), if it asked for one: shown on the row, never answered
            failure: (tg, answer) => promptOf(answer.env),
            readAfter: async (tg, answer, before) => {
                const state = await readOrderAgain(read, id);
                const want2 = before.judged.want ?? null;
                return { id, observed: observedAfter(state, { kind, want: want2 }), state, info: describeExchange({ before: before.state, after: state, judged: before.judged, kind, want: want2 }) };
            },
            sideEffects: (tg, before, after) => sideEffectsOf(before.state, after.state),
            report: (tg, before, after) => ({ status: statusPair(before.state, after.state) }),
        }),
    });
    out.result.items = out.result.items.map((it) => (it.request ? { ...it, request: shownRequest(it.request, { raw }) } : it));
    if (raw) out.sensitive = true;
    return out;
}
