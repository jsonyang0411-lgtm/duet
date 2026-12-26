// `aftersale-agree`: AGREE to ONE after-sales order, the way the 售后详情页's 「同意退款」 / 「已收到货同意退款」 / 「同意直接退款」 / 「同意退货」 / 「同意换货」 buttons do (src/ark/aftersale-agree.mjs).
//
// Three of the four forms MOVE MONEY: the refund goes from the seller's account to the buyer, the buyer is told at once, and the page has no way to cancel it. The fourth gives the buyer
// the seller's return address. Preview unless --execute: the exact request (the audit forms carry the order's own update time, which is read at --execute), nothing read, nothing sent.
// With --execute the order is looked up in the list and its detail read, and NOTHING is sent unless
//   * the platform offers the button (the detail's `actions[]` carries a code of the form with blocked false — the SERVER decides, the page only draws it);
//   * the page's own rule sends this order through the form asked for (status, type, the status before a platform intervention; a cross-border order and a freight-reimbursement
//     window are the page's other flows: STATE_CONFLICT);
//   * what the page would promise can be read (the refund amount, the order's update time): a field that is missing or in the wrong unit is SCHEMA_MISMATCH, not a guess.
// Then ONE request, never retried (a lost answer is INDETERMINATE: the order is read, not re-sent), then the detail is read again and must show the order completed (4), refunded, and the
// refund fee equal to the amount the page promised — or, for the return, the order waiting for the buyer's shipment (2). Anything else is ACCEPTED_UNVERIFIED with what was seen.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's after-sales orders were all finished or cancelled when this was written, and a
// finished order carries no action buttons — the buttons' own shape (blocked, the confirm texts) has not been seen.

import { requireOption } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { AFTERSALE_APP, afterSaleDetailPath, afterSaleFilters, afterSaleListPath, assertAfterSaleRows, assertReturnsId } from '../ark/aftersales.mjs';
import { agreementProblems, readOrderState, refusalOf } from '../ark/aftersale-action-state.mjs';
import {
    ADDRESS_PATH, AGREE_KINDS, AGREE_KIND_NAMES, AGREE_UNITS, addressQuery, addressSummary, addressesOf, agreeBody, agreePath, checkKind, chooseAddress, describeAgree, judgeAgree,
    messageOf, movedUnasked, observedAfter,
} from '../ark/aftersale-agree.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, rawWarning, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per request form. */
export const WRITE_IDS = Object.freeze(AGREE_KIND_NAMES.map((k) => AGREE_KINDS[k].write));

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, id: { type: 'string' }, kind: { type: 'string' }, 'address-id': { type: 'string' }, message: { type: 'string' }, raw: { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs aftersale-agree — agree to ONE after-sales order: refund it, or accept its return / exchange (preview unless --execute)

  --id <returns_id>   the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --kind <k>          which request (required) — the page picks it from the order's status and type, so say which you expect; a wrong one is refused after the order is read:
${AGREE_KIND_NAMES.map((n) => `                        ${n.padEnd(16)} ${AGREE_KINDS[n].label}${AGREE_KINDS[n].money ? '  [MONEY: refunds the buyer, cannot be undone]' : ''}\n${' '.repeat(41)}${AGREE_KINDS[n].orders}`).join('\n')}
  --address-id <n>    --kind return: the seller's return-address record to give the buyer (the platform's id of it; default: the first record, as the page selects it;
                      another one only when the first record's warehouse code is CPartner — the page locks the select otherwise)
  --message <text>    --kind return: the 留言给买家, at most 60 characters (default: the chosen address's own text, as the page prefills it)
  --raw               --kind return: show the address parts in the result's request (the seller's own contact data; result marked sensitive)
  --execute           read the order, send ONE request, read the order back
${WRITE_PAGE_HELP}
The platform decides which button an order has ("xhs aftersale --id" lists the action buttons): the request is sent only when the detail's actions carry a button of the form with blocked
false — a finished or cancelled order has none (STATE_CONFLICT, nothing sent). The three refund forms take NO amount: the platform refunds what it computed, which the page states as
「退款金额 ¥X 元」 (expected_refund_amount || applied_amount; an exchange: exchange_transfer_return_price; all 元) — the read-back holds the refund fee to that number and the result says
whether it matched. A refund is never undone by this tool: undo is null.
Not built (STATE_CONFLICT): the cross-border (crab) order's agreement (audit_with_dialog), an order whose freight-reimbursement window is open (promiss/express/*), 直接退款
(return/direct_refund), the batch and one-click forms. The page's "continue / bypass" flags are never sent.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const withheld = '(withheld: the seller\'s own return address; --raw shows it)';
const ADDRESS_KEYS = ['receiver_name', 'receiver_phone', 'street', 'province', 'city', 'district', 'town', 'address'];

/** The result with the address parts of the request left out (the seller's own contact data): what the page sent is in the platform's hands, the result needs only to say it was there. */
function withholdAddress(out) {
    const items = out.result.items.map((it) => {
        if (!it.request?.body || typeof it.request.body !== 'object') return it;
        const body = { ...it.request.body };
        for (const k of ADDRESS_KEYS) if (typeof body[k] === 'string') body[k] = withheld;
        return { ...it, request: { ...it.request, body } };
    });
    return { ...out, result: { ...out.result, items } };
}

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    const kind = checkKind(opts.kind);
    const spec = AGREE_KINDS[kind];
    if (kind !== 'return' && (opts['address-id'] !== undefined || opts.message !== undefined || opts.raw)) {
        throw usageError('--address-id, --message and --raw belong to --kind return (the seller\'s return address); the refund forms have none');
    }
    let addressId;
    if (opts['address-id'] !== undefined) {
        if (!/^[1-9]\d{0,15}$/.test(String(opts['address-id']).trim())) throw usageError('--address-id takes the platform\'s whole-number id of a return-address record');
        addressId = Number(String(opts['address-id']).trim());
    }
    if (opts.message !== undefined && String(opts.message).length > 60) throw usageError('--message takes at most 60 characters (the page\'s box)');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'aftersale-agree', id, request: req(site, agreePath(kind, id), { body: agreeBody(kind, id) }), requested: {}, unverifiable: [] };

    const out = await runWriteCommand(opts, ctx, {
        site, write: spec.write, app: AFTERSALE_APP, targets: [target],
        header: {
            object: 'aftersale-agree', returnsId: id, kind, button: spec.label, appliesTo: spec.orders, declared: spec.declared,
            moves: spec.money ? 'MONEY: a refund from the seller\'s account to the buyer; the buyer is told at once; the page has no way to cancel it' : 'nothing: the buyer is given the seller\'s return address and told at once',
            units: AGREE_UNITS,
        },
        announce: `${spec.money ? 'MONEY — a refund that cannot be undone: ' : ''}the after-sales list and the order's detail read${kind === 'return' ? ', the return-address list read' : ''}, ONE ${target.request.method} `
            + `${new URL(target.request.url).pathname.replace('/api/edith/', '')}, the detail read again`,
        previewNote: `nothing was read or sent; --execute reads the order and sends only when the platform offers 「${spec.label}」 enabled for it and the page's own rule sends this order through --kind ${kind}`
            + `${spec.money ? '; this refunds the buyer from the seller\'s account and cannot be undone' : ''}`,
        undo: () => null,
        recheck: () => `xhs aftersale --id ${id}   (the order's status, refund fields and action buttons as the platform has them now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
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
                    const judged = judgeAgree({ state, kind });
                    if (judged.conflict !== undefined || judged.atDesired === true) return { state, judged };
                    let address = null;
                    let message = '';
                    if (kind === 'return') {
                        const answer = await read(ADDRESS_PATH, { query: addressQuery(id) });
                        const rows = addressesOf(answer.data);
                        const chosen = chooseAddress(rows, addressId);
                        if (chosen.conflict !== undefined) return { state, judged: { conflict: chosen.conflict } };
                        address = chosen.record;
                        message = messageOf(opts.message, address);
                        judged.record = address;       // compared with the order afterwards; never printed (the summary below is what the row carries)
                        judged.address = { ...addressSummary(address), locked: chosen.locked, listed: rows.length, messageLength: [...message].length };
                    }
                    // what is about to go, in the log, with the platform's own words about it: the request is sent next, with no pause (the operator's --execute is the decision)
                    ctx.note(`[CONFIRM] ${id}: ${spec.label}${judged.amount ? ` — refunds ${judged.amount.value.toFixed(2)} 元 (${judged.amount.source.split(' ')[0]})` : ''}${judged.confirm?.message ? ` — the platform's confirm text: ${judged.confirm.message}` : ''}${judged.confirm?.agreementRequired ? ' — the platform asks the page to show an agreement (an acknowledgement in the page only: no request carries it)' : ''}`);
                    tg.request = req(site, agreePath(kind, id), { body: agreeBody(kind, id, { updateAt: state.updateAt, address, message }) });
                    tg.requested = judged.requested;
                    return { state, judged };
                },
                atDesired: (tg, before) => before.judged.atDesired === true,
                conflict: (tg, before) => (before.judged.conflict === undefined ? null : before.judged.conflict),
                refusal: (tg, answer) => refusalOf(answer.data),
                readAfter: async (tg, answer, before) => {
                    const { state } = await readDetail();
                    return { id, observed: observedAfter(state, before.judged), state, info: describeAgree({ before: before.state, after: state, judged: before.judged, kind }) };
                },
                sideEffects: (tg, before, after) => movedUnasked(before.state, after.state, kind),
                report: (tg, before, after) => ({
                    status: { before: before.state.status, after: after.state.status },
                    ...(spec.money ? { refund: { shown: before.judged.amount.value, refundFee: after.info.refund.refundFee, units: '元' } } : {}),
                    ...(before.judged.address ? { address: before.judged.address } : {}),
                    ...(before.judged.warnings?.length ? { pageWarnings: before.judged.warnings } : {}),
                }),
            };
        },
    });
    if (kind === 'return' && opts.raw) {
        rawWarning(ctx, 'the seller\'s own return address (contact name, phone, street, province, city, district, town, address) in the request the result shows');
        return { ...out, sensitive: true };
    }
    return kind === 'return' ? withholdAddress(out) : out;
}
