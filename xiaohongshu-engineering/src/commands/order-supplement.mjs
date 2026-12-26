// `order-supplement`: 补发 — add one or more NEW waybills to ONE already shipped order, with no after-sale, the way the 订单管理 row's 「补发」 drawer does (src/ark/order-ship-more.mjs).
//
// Write, buyer-contact: 「确认补发后，平台会自动通知消费者」 (the page's words) — the buyer is told, and no page takes a supplement back. Preview unless --execute: the exact request (the seller's
// id as "***", the waybill numbers by their last four characters), nothing read, nothing sent. --check is a preview that reads (read only): the order and the carrier list, every gate
// applied, and whether --execute would send.
//
// With --execute the order is read first (order/detail with the drawer's own body) and the drawer's rules are applied: the platform's own `support_supplement` is true (the button is
// the server's), each waybill names SKUs of the order with a whole quantity from 1 up to what was bought, the carrier is one the platform lists for the order, at most 10 waybills.
// Then ONE request, never retried, then the order is read again: it must list one more supplement package per waybill (and each waybill among them when the rows state their
// numbers). The seller id of the body is the order's own `seller_id`: it goes into the request and nowhere else.
//
// The page's "continue" flag (confirmDelivery) is never sent: when the platform answers 402 (the number or carrier "may be wrong") the row is FAILED with the platform's words and code
// and nothing is retried: whether to go on is decided in the page, not by this tool.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); a real run is agreed order by order (buyer-contact, not revocable). The account has no
// supplement package yet: the row shape of `supplement_packages` is not known (only the count and, when stated, the carrier and number are used).

import { usageError } from '../errors.mjs';
import { ORDER_APP } from '../ark/orders.mjs';
import {
    MORE_PATHS, SUPPLEMENT_PROMPTS, WRAPPER_HEADERS, carriersBody, checkPackageId, describeStatus, expressNoTail, failureOfData, judgeSupplement, observedSupplement, parseSupplementWaybills,
    plainDetailBody, readCarriers, readOrder, requestedSupplement, shellWord, supplementBody, supplementUndoHint, unknownCarrier,
} from '../ark/order-ship-more.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requirePageTransport } from './named.mjs';
import { finishRows, withMoreReader } from './order-ship-more-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['order.supplement.add']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'package-id': { type: 'string' }, waybill: { type: 'list' }, check: { type: 'boolean' }, raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs order-supplement — add new waybills to one shipped order without an after-sale: 补发 (preview unless --execute)

  --package-id <id>             the order ("xhs orders --tab shipped" shows packageId) (required)
  --waybill <carrier>/<number>:<sku>x<n>,<sku>x<n>   one waybill and the SKUs it carries with their quantities in pieces (件); repeat for each waybill (1 to 10). A SKU without x<n> is one
                                piece. The carrier is the platform's code for the order, e.g. zto ("xhs logistics-abnormal --companies" prints the list); the number has no spaces (required)
  --check                       a preview that reads (read only): apply every gate to the order as it is now and show whether --execute would send, and exactly what
  --raw                         show the waybill numbers and the seller id in full in the request (masked otherwise); the result is then marked sensitive
  --execute                     read the order and the carrier list, send ONE supplement/package/add, read the order back
${WRITE_PAGE_HELP}
The platform tells the buyer at once and NO page takes a supplement back: say what you mean. Only an order for which the platform itself says 补发 (support_supplement true) is
supplemented; each SKU must be one of the order's and its quantity at most what was bought (件); the body is the page's, in camelCase as the page sends it (transform:false), with the
orders wrapper's \`bill-type: xhs\`. The page's continue flag (confirmDelivery) is never sent: when the platform asks to confirm (402) the row is FAILED with its words and code and
nothing is applied. The seller id comes from the order and is never shown. Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused
before sending, 77 login.
`;

export async function run(opts, ctx) {
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const packageId = checkPackageId(String(opts['package-id'] ?? '').trim());
    const waybills = parseSupplementWaybills(opts.waybill);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const write = WRITE_IDS[0];
    const wrapperHeaders = () => WRAPPER_HEADERS.map(([k, v]) => [k, v]);
    // the seller id is the order's: null in a preview (null is not a text: the write guard refuses it)
    const request = (sellerId) => req(site, MORE_PATHS.supplement, { body: supplementBody({ packageId, sellerId, waybills }), headers: wrapperHeaders() });
    const target = { kind: 'order-supplement', id: packageId, request: request(null), requested: {}, unverifiable: [] };
    const header = {
        object: 'order-supplement', packageId,
        waybills: waybills.map((w) => ({ expressCompanyCode: w.companyCode, expressNoTail: expressNoTail(w.expressNo), skus: w.skus })),
        units: { quantity: '件 (pieces; the page\'s 补发数量, a whole number from 1 up to the SKU\'s purchased quantity)' },
    };
    if (opts.raw) ctx.note('[RAW] the request shows the waybill numbers and the seller id in full: keep this output out of any repository or shared log.');

    // ── the reads before a send; the same function serves --execute and --check ──
    let sellerSeen = null;
    const gather = async (read) => {
        const pkg = (await read(MORE_PATHS.detail, { body: plainDetailBody(packageId) })).data?.fulfillment_package ?? null;
        if (pkg === null) return { judged: { conflict: `package ${packageId} is not found ("xhs orders" lists the packages)` } };
        const order = readOrder(pkg, packageId);
        sellerSeen = order.sellerId;
        const judged = judgeSupplement({ order, waybills });
        if (!judged.ready) return { order, judged };
        // the drawer's carrier select offers the platform's list for this order and nothing else
        const companies = readCarriers((await read(MORE_PATHS.companies, { body: carriersBody({ sendFrom: order.sendFrom ?? '', packageIds: [packageId], planInfoId: order.planInfoId }) })).data);
        for (const w of waybills) {
            const unknown = unknownCarrier(companies, w.companyCode);
            if (unknown) return { order, companies, judged: { ...judged, ready: false, conflict: unknown } };
        }
        return { order, companies, judged };
    };
    const settleTarget = (tg, g) => {
        if (!g.judged.ready) return;
        tg.request = request(g.judged.sellerId);
        tg.requested = requestedSupplement({ before: g.judged.before, waybills });
    };
    const describeOrder = (g) => (g.order
        ? {
            status: describeStatus(g.order), supportSupplement: g.order.supportSupplement, skus: (g.order.skus ?? []).map((s) => ({ skuId: s.skuId, quantity: s.quantity })),
            supplementPackages: g.order.supplementCount, sellerIdStated: g.order.sellerId !== null,
        }
        : null);

    let previewNote = 'nothing was read or sent. With --execute the order is read first and the drawer\'s rules applied (the platform\'s support_supplement, the SKUs and quantities, the carrier); the seller id '
        + 'comes from the order. --check shows what --execute would do. The waybill numbers are masked to their last four characters and the seller id is "***" (--raw shows them).';
    const checkedHeader = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the order and the carrier list (read only); nothing is sent');
        const g = await withMoreReader(opts, ctx, gather);
        settleTarget(target, g);
        const j = g.judged;
        checkedHeader.check = {
            ...(describeOrder(g) ? { order: describeOrder(g) } : {}),
            executeWould: j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict }
                : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: 'every waybill already shows as a supplement package of this order' }
                    : { outcome: 'SEND', write, waybills: waybills.length, skus: waybills.reduce((n, w) => n + w.skus.length, 0) },
        };
        previewNote = 'the order was read (read only); nothing was sent — this is the request --execute would send if the order is still as it was read';
    }

    const out = await runWriteCommand(opts, ctx, {
        site, write, app: ORDER_APP, targets: [target], header: { ...header, ...checkedHeader }, previewNote,
        undo: () => supplementUndoHint(),
        announce: 'one order detail read, one carrier list read, ONE supplement/package/add, one order detail read',
        recheck: () => `xhs order --package-id ${shellWord(packageId)}   (the order as the platform has it now: its supplement packages) — read before sending anything again; this command reads first `
            + 'and sends nothing when every waybill already shows as a supplement package (NO_CHANGE_NEEDED)',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureOfData(answer.data),
            readAfter: async () => {
                const pkg = (await read(MORE_PATHS.detail, { body: plainDetailBody(packageId) })).data?.fulfillment_package ?? null;
                if (pkg === null) return { id: packageId, observed: {}, notes: ['the order was not found in the read-back'] };
                const order = readOrder(pkg, packageId);
                const observed = observedSupplement({ order, waybills });
                const rowsState = (order.supplements ?? []).some((r) => r.expressNo !== null);
                return {
                    id: packageId, observed, info: { orderStatus: order.status, orderStatusDesc: order.statusDesc, supplementPackages: order.supplementCount },
                    ...(order.supplementCount !== null && !rowsState && order.supplementCount > 0
                        ? { notes: ['the supplement packages of the order state no carrier or waybill number in the detail: which of them is this request\'s cannot be read back, only their count'] } : {}),
                };
            },
            report: (tg, before, after) => ({ supplement: { waybills: waybills.length, packages: { before: before.judged.before, after: after.info?.supplementPackages ?? null } } }),
        }),
    });
    return finishRows(out, { raw: opts.raw === true, numbers: waybills.map((w) => w.expressNo), secrets: [sellerSeen], codes: SUPPLEMENT_PROMPTS });
}
