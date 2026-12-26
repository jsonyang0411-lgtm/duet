// `order-express-set`: change the carrier and the waybill number of ONE shipped delivery package of an order, the way the 订单管理 row's 「修改运单」 modal does (src/ark/express-write.mjs).
//
// Write, buyer-contact: the waybill is on the buyer's order page the moment it is written, and a number changed after the parcel was taken or signed can be judged a false shipment (the page
// says so). Preview unless --execute: the exact request (the waybill numbers by their last four characters, --raw for all of them), nothing read, nothing sent. With --execute the order
// detail is read first — the page's own gates are applied to it (status 部分发货 / 已发货待签收, the platform's forbid_modify_express, not QIC, not a virtual document, no 无物流发货
// package), and the carrier must be one the platform lists for this order (the page's select) — then ONE update_multi_express with every shipped delivery package of the order in it (the
// ones not named as they are, as the page's form sends them), never retried, then the order is read again: the delivery package must show the carrier and number asked for, and the others
// must not have moved. `confirm_delivery` is false and stays false: when the platform answers 402 / 403 (the number or carrier "may be wrong", the page's 继续发货 dialog) the row is
// STATE_CONFLICT with the platform's words and nothing is applied — the tool never presses 继续发货 for you.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`); a real run is agreed order by order (buyer-visible).

import { randomUUID } from 'node:crypto';
import { ORDER_APP, ORDER_PATHS } from '../ark/orders.mjs';
import { companyList } from '../ark/logistics-abnormal.mjs';
import {
    COMPANIES_PATH, EXPRESS_UPDATE_PATH, checkCompanyCode, checkDeliveryPackageId, checkExpressNo, checkPackageId, companiesBody, expressNoTail, failureOfResult, judgeExpressUpdate,
    maskExpressRequest, observedExpress, othersMoved, promptToConflict, readDeliveries, readExpressHeader, requestedExpress, shellWord, summaryOf, unknownCompany, wireExpressUpdateBody,
} from '../ark/express-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'order.express.update';

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'package-id': { type: 'string' }, 'delivery-package-id': { type: 'string' }, 'express-company-code': { type: 'string' }, 'express-no': { type: 'string' },
    raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs order-express-set — change the carrier and waybill number of one shipped order's delivery package (preview unless --execute)

  --package-id <id>             the order ("xhs orders" shows packageId) (required)
  --express-company-code <c>    the carrier's code as the platform lists it for the order, e.g. zto ("xhs logistics-abnormal --companies" prints the list) (required)
  --express-no <no>             the waybill number, no spaces (required)
  --delivery-package-id <id>    which delivery package, when the order was shipped in parts ("xhs order" shows delivery_packages); not needed when there is one
  --raw                         show the waybill numbers in full in the request (masked to their last four characters otherwise); the result is then marked sensitive
  --execute                     read the order and the carriers, send ONE update_multi_express, read the order back
${WRITE_PAGE_HELP}
The buyer sees the waybill at once: say what you mean. Only an order the page offers 修改运单 for is changed (部分发货 or 已发货待签收, forbid_modify_express false, not QIC, not a
virtual document); the 无物流发货 form (a delivery text) and QIC are not built. Like the page, the request carries EVERY shipped delivery package of the order, the ones you did not name
as they are; they are read back and must not move. The page's continue flag (confirm_delivery) is never sent: when the platform answers 402 / 403 the row is STATE_CONFLICT with its
words and nothing is applied. Undo = the same command with the old carrier and number (the undo hint carries them).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const packageId = checkPackageId(String(opts['package-id'] ?? '').trim());
    const companyCode = checkCompanyCode(opts['express-company-code']);
    const expressNo = checkExpressNo(opts['express-no']);
    const named = opts['delivery-package-id'] === undefined ? undefined : checkDeliveryPackageId(String(opts['delivery-package-id']).trim());
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const uid = randomUUID();
    const want = { deliveryPackageId: named, companyCode, expressNo };
    if (opts.raw) ctx.note('[RAW] the request shows the waybill numbers in full: keep this output out of any repository or shared log.');
    // the preview can only show what is given; the delivery package left to the order's own is null until --execute has read it (null is not an id: the write guard refuses it)
    const request = (entries) => req(site, EXPRESS_UPDATE_PATH, { body: wireExpressUpdateBody({ packageId, entries, uid }) });
    const target = {
        kind: 'order-express', id: packageId, deliveryPackageId: named ?? null,
        request: request([{ expressNo, expressCompanyCode: companyCode, deliveryPackageId: named ?? null }]), requested: {}, unverifiable: [],
    };
    const undo = (tg, after, before) => (before?.target
        ? `xhs order-express-set --package-id ${shellWord(packageId)} --delivery-package-id ${shellWord(before.target.id)} --express-company-code ${shellWord(before.target.companyCode)} --express-no ${shellWord(before.target.expressNo)} --execute`
        : null);

    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: ORDER_APP, targets: [target],
        header: { object: 'order-express', packageId, ...(named !== undefined ? { deliveryPackageId: named } : {}), expressCompanyCode: companyCode, expressNoTail: expressNoTail(expressNo) },
        announce: 'one order detail read, one carrier list read, one update_multi_express, one order detail read',
        previewNote: 'nothing was sent. With --execute the order is read first; every shipped delivery package of it goes in the request (the ones not named as they are, as the page\'s form sends them) and the order is read back. The waybill numbers are masked to their last four characters (--raw shows them).',
        undo,
        recheck: (tg) => `xhs order-express-set --package-id ${shellWord(packageId)}${tg.deliveryPackageId ? ` --delivery-package-id ${shellWord(tg.deliveryPackageId)}` : ''} --express-company-code ${shellWord(companyCode)} --express-no <the same number> --execute   (reads the order first and sends nothing when it already shows exactly this; setting the same waybill again is the same change)`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readPackage = async () => {
                const data = (await read(ORDER_PATHS.detail, { body: { package_id: packageId } })).data ?? {};
                return data.fulfillment_package ?? null;
            };
            return {
                readBefore: async (tg) => {
                    const pkg = await readPackage();
                    if (pkg === null) return { judged: { conflict: `package ${packageId} is not found ("xhs orders" lists the packages)` } };
                    const judged = judgeExpressUpdate({ pkg, packageId, want });
                    if (judged.atDesired) tg.deliveryPackageId = judged.row.id;
                    if (!judged.ready) return { judged, rows: judged.rows ?? [] };
                    // the carrier select offers the platform's list for this order and nothing else
                    const companies = companyList((await read(COMPANIES_PATH, { body: companiesBody({ planInfoId: judged.header.planInfoId, sendFrom: judged.header.sendFrom, packageId }) })).data);
                    const unknown = unknownCompany(companies, companyCode);
                    if (unknown) return { judged: { conflict: unknown }, rows: judged.rows };
                    tg.request = request(judged.entries);
                    tg.requested = requestedExpress(want);
                    tg.deliveryPackageId = judged.target.id;
                    return { judged, rows: judged.rows, target: judged.target };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                refusal: (tg, answer) => failureOfResult(answer.data),
                readAfter: async (tg, answer, before) => {
                    const pkg = await readPackage();
                    if (pkg === null) return { id: packageId, observed: {}, rows: [], notes: ['the order was not found in the read-back'] };
                    const header = readExpressHeader(pkg, packageId);
                    const rows = readDeliveries(pkg);
                    const row = rows.find((d) => d.id === before.target.id);
                    return {
                        id: packageId, observed: observedExpress(rows, before.target.id), rows,
                        info: { deliveryPackageId: before.target.id, orderStatus: header.status, orderStatusDesc: header.statusDesc, expressNoTail: row?.expressNo ? expressNoTail(row.expressNo) : null },
                    };
                },
                sideEffects: (tg, before, after) => othersMoved(before.rows, after.rows, before.target.id),
                report: (tg, before, after) => {
                    const now = after.rows.find((d) => d.id === before.target.id && d.shipped);
                    return {
                        express: {
                            deliveryPackageId: before.target.id,
                            before: { companyCode: before.target.companyCode, expressNo: expressNoTail(before.target.expressNo) },
                            after: now ? { companyCode: now.companyCode, expressNo: expressNoTail(now.expressNo) } : null,
                        },
                    };
                },
            };
        },
    });
    // the platform's "ask the seller first" is the caller's decision, not the tool's: STATE_CONFLICT with its words (the plan reported it as the platform's no)
    promptToConflict(out.result.items);
    out.result.summary = summaryOf(out.result.items);
    // waybill numbers are shown by their last four characters unless --raw
    if (opts.raw) out.sensitive = true;
    else out.result.items = out.result.items.map((it) => (it.request ? { ...it, request: maskExpressRequest(it.request) } : it));
    return out;
}
