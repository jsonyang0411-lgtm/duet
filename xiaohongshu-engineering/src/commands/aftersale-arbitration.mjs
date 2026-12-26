// `aftersale-arbitration`: the dispute and freight-compensation panels of a return's detail page — the arbitration records (纠纷记录), the buyer's proof photos, the freight
// reimbursement (运费报销) and its dialog's read, the carriage insurance (运费险), the express-interception log and the supply-proof config. Read only: no proof or message is
// submitted, no reimbursement agreed / modified / rejected, no interception created, the buyer's information is never decrypted. See src/ark/aftersale-arbitration.mjs for the
// requests and what the platform does that a caller must know.
//
//   records              GET  after-sale/arbitrate/<id>/list?returns_id
//   photos               GET  after-sales/returns/<id>/proof-photos/v1?returns_id
//   config               GET  after-sale/arbitrate/supply_proof/config?ticket_no&after_sale_id&supply_proof_type=1   (only with a ticket)
//   reimbursement        GET  after-sales/reimbursement?returns_id&user_id
//   reimbursement-detail POST promiss/express/detail {include_operation_logs, include_proof_photos, returns_id}
//   insurance            GET  fulfillment-data/carraige_insurance?package_id&need_seller_carriage_insurance_enabled   (once per package)
//   intercept-log        GET  after-sales/logistic-status-logs?returns_id&return_log
//   gates                POST after-sales/gray/config/get_by_scene_keys {scene_keys: [after_sale_arbitrate_module, after_sale_ark_negotiate]}   (account level)

import {
    ARBITRATION_PATHS, ARBITRATION_UNITS, DEFAULT_VIEWS, INTERCEPT_REFUSAL, REIMBURSEMENT_REFUSAL, VIEWS, configQuery, disputeOfRow, insuranceOf, insuranceQuery, interceptLogOf,
    interceptLogQuery, isAccountLevel, noInterceptLog, noReimbursementOrder, photosOf, photosPath, photosQuery, recordsOf, recordsPath, recordsQuery, reimbursementAgreement,
    reimbursementDetailBody, reimbursementDetailOf, reimbursementOf, reimbursementQuery, supplyConfigOf, ticketOf, viewsOf,
} from '../ark/aftersale-arbitration.mjs';
import { AFTERSALE_APP, RETURN_STATUS, RETURN_TYPE } from '../ark/aftersales.mjs';
import { GATE_KEYS, GATE_MEANING, GATE_PATH, RETURN_IDS_MAX, gateBody, gatesOf, lookupPath, pickReturns, returnIdsOf } from '../ark/aftersale-lookup.mjs';
import { usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, id: { type: 'list' }, all: { type: 'boolean' }, view: { type: 'list' }, ticket: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs aftersale-arbitration — a return's dispute and freight-compensation panels: arbitration records, proof photos, reimbursement, insurance, interception log (read only)

  --id <R…,R…>        the returns to read (售后单号, up to ${RETURN_IDS_MAX}; "xhs aftersales" lists them); one list request finds them all — an unknown id is NOT_FOUND and nothing else is asked
  --all               every return of the account instead
  --view <v,…>        ${VIEWS.join(' | ')} | all   (default ${DEFAULT_VIEWS.join(',')})
                        records               the arbitration (platform involvement) records of the return: ticket, state; the buyer's words, photos and messages as counts
                        photos                the buyer's application photos: a count (the links are the buyer's), compared with the list row's own count
                        config                the supply-proof form of a platform-involved return; asked only with a ticket (--ticket, or the current record's)
                        reimbursement         the freight reimbursement (运费报销): none, or the amount (分 and 元), state and time
                        reimbursement-detail  the reimbursement dialog's detail: "报销单不存在" is read as no order (only in the exact form seen)
                        insurance             the carriage insurance (运费险) of the return's package, once per package
                        intercept-log         the express-interception log; "no log" only in the exact form seen, and only for THIS return's package
                        gates                 the page's gray switches after_sale_arbitrate_module and after_sale_ark_negotiate (account level; no --id)
  --ticket <no>       the ticket number for --view config (one return only)
  --raw               the answers whole — INCLUDING the buyer's photo links, words and messages — marked sensitive
${PAGE_HELP}
Only the interception log names the return's package; the other answers carry no id (ownerChecked false, see result.units). Amounts are 分 with 元 beside them. The buyer's id is
sent to the reimbursement read as the page sends it and is never returned. Nothing is submitted, agreed, modified, rejected or intercepted.
`;

export async function run(opts, ctx) {
    let views = viewsOf(opts);
    const ticket = ticketOf(opts);
    if (views.includes('config') && !ticket && !views.includes('records')) views = VIEWS.filter((v) => views.includes(v) || v === 'records');
    const perReturn = views.filter((v) => !isAccountLevel(v));
    let ids = null;
    if (perReturn.length) ids = returnIdsOf(opts);
    else if (opts.id !== undefined || opts.all) throw usageError(`--id and --all are for the per-return views; ${views.join(', ')} take no return`);
    if (ticket && (ids === null || ids.length !== 1)) throw usageError('--ticket is the ticket of ONE return: give exactly one --id with it');
    if (ticket && !views.includes('config')) throw usageError('--ticket belongs to --view config');
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, { query, method, body, refusals } = {}) => readPlatform(t, req(site, path, { query, method, body }), { timeoutMs, app: AFTERSALE_APP, ...(refusals ? { refusals } : {}) });
        const problems = [];
        const rawOut = {};
        const result = { site: site.id, views };

        // ── which returns: one list lookup ──
        let rows = [];
        if (perReturn.length) {
            if (ids === null) {
                const r = await readPages({
                    name: 'after-sales', pageSize: 100, maxPages: 50, rowKey: (row) => row?.returns_id,
                    readPage: async (page) => {
                        const data = (await read(lookupPath(null, { page }))).data;
                        return { list: pickReturns(data, null), total: data.total_count };
                    },
                });
                rows = r.rows;
                if (!r.complete) problems.push(`the return list: read ${r.read} of ${r.total} (${r.stop})${r.problems.length ? `: ${r.problems.join('; ')}` : ''}`);
            } else {
                rows = pickReturns((await read(lookupPath(ids))).data, ids);
            }
        }

        // ── per return, per view ──
        const insuranceByPackage = new Map();
        result.returns = [];
        for (const row of rows) {
            const id = row.returns_id;
            const entry = {
                returnsId: id, status: row.status, statusName: RETURN_STATUS[row.status] ?? null, returnType: row.return_type, returnTypeName: RETURN_TYPE[row.return_type] ?? null,
                ...disputeOfRow(row),
            };
            const rawRet = {};
            if (views.includes('records')) {
                const data = (await read(recordsPath(id), { query: recordsQuery(id) })).data;
                entry.records = recordsOf(data);
                rawRet.records = data ?? null;
                if (entry.disputeStatus !== 0 && entry.records.records === 0) {
                    (entry.notes ??= []).push(`the return says dispute_status ${entry.disputeStatus} but the platform lists no arbitration record (the relation was never seen: no return of the account is disputed)`);
                }
            }
            if (views.includes('photos')) {
                const data = (await read(photosPath(id), { query: photosQuery(id) })).data;
                const p = photosOf(data);
                const listCount = entry.listRowProofPhotos;
                entry.photos = { ...p, listRowProofPhotos: listCount, agreesWithListRow: listCount === null ? null : listCount === p.count };
                if (listCount !== null && listCount !== p.count) problems.push(`${id}: the photo read has ${p.count} photos, the list row's proof_photos ${listCount}`);
                rawRet.photos = data;
            }
            if (views.includes('config')) {
                const ticketNo = ticket ?? entry.records?.current?.ticketNo ?? null;
                if (ticketNo === null) {
                    entry.config = { asked: false, reason: 'the return has no current arbitration record and no --ticket: the supply-proof form is asked for a ticket (the page never asks without one); nothing was sent' };
                } else {
                    const data = (await read(ARBITRATION_PATHS.config, { query: configQuery(ticketNo, id) })).data;
                    entry.config = { asked: true, ...supplyConfigOf(data) };
                    rawRet.config = data;
                }
            }
            if (views.includes('reimbursement')) {
                const data = (await read(ARBITRATION_PATHS.reimbursement, { query: reimbursementQuery(row) })).data;
                entry.reimbursement = reimbursementOf(data);
                rawRet.reimbursement = data ?? null;
            }
            if (views.includes('reimbursement-detail')) {
                const a = await read(ARBITRATION_PATHS.reimbursementDetail, { method: 'POST', body: reimbursementDetailBody(row), refusals: [REIMBURSEMENT_REFUSAL] });
                entry.reimbursementDetail = a.refusal ? noReimbursementOrder(a.data) : reimbursementDetailOf(a.data);
                rawRet.reimbursementDetail = a.data;
            }
            if (entry.reimbursement?.present && entry.reimbursementDetail?.exists) {
                entry.reimbursementAgreement = reimbursementAgreement(entry.reimbursement.reimbursement, entry.reimbursementDetail, row);
                const off = Object.entries(entry.reimbursementAgreement).filter(([, v]) => v === false).map(([k]) => k);
                if (off.length) problems.push(`${id}: the two reimbursement reads disagree (${off.join(', ')})`);
            }
            if (views.includes('insurance')) {
                if (!insuranceByPackage.has(row.package_id)) {
                    const data = (await read(ARBITRATION_PATHS.insurance, { query: insuranceQuery(row) })).data;
                    insuranceByPackage.set(row.package_id, { parsed: insuranceOf(data), data });
                }
                entry.insurance = insuranceByPackage.get(row.package_id).parsed;
                rawRet.insurance = insuranceByPackage.get(row.package_id).data;
            }
            if (views.includes('intercept-log')) {
                const a = await read(ARBITRATION_PATHS.interceptLog, { query: interceptLogQuery(id), refusals: [INTERCEPT_REFUSAL] });
                entry.interceptLog = a.refusal ? noInterceptLog(a.data, row.package_id) : interceptLogOf(a.data, row.package_id);
                rawRet.interceptLog = a.data;
            }
            result.returns.push(entry);
            if (raw) rawOut[id] = rawRet;
        }
        if (!perReturn.length) delete result.returns;
        result.ownerChecked = Object.fromEntries(perReturn.map((v) => [v, v === 'intercept-log']));

        // ── account level ──
        if (views.includes('gates')) {
            const keys = GATE_KEYS.arbitration;
            const data = (await read(GATE_PATH, { method: 'POST', body: gateBody(keys) })).data;
            result.gates = { ...gatesOf(data, keys), meaning: Object.fromEntries(keys.map((k) => [k, GATE_MEANING[k]])) };
            if (result.gates.missing.length) problems.push(`the gray answer does not name ${result.gates.missing.join(', ')}: reported as null, not as off`);
            if (raw) rawOut.gates = data;
        }

        if (problems.length) ctx.note(`[INCOMPLETE] aftersale-arbitration: ${problems.join('; ')}`);
        if (raw) {
            rawWarning(ctx, 'the buyer\'s photo links, words and messages');
            result.raw = rawOut;
        }
        result.complete = problems.length === 0;
        result.problems = problems;
        result.units = ARBITRATION_UNITS;
        return { result, sensitive: raw };
    });
}
