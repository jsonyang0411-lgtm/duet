// `aftersale-negotiation`: what the seller is OFFERED when it answers a return — the platform's reject reasons and guidance of one return, the recommendation, the negotiation scenes
// and reasons, and the express-company dictionary of the waybill dialogs. Read only: nothing is refused, agreed, negotiated, shipped or set; the warning check of a typed
// rejection (reject-warning-check) is not asked. See src/ark/aftersale-negotiation.mjs for the requests and what the platform does that a caller must know.
//
//   reasons            GET  after-sales/reject-reasons/<id>/v2?returns_id&reject_reason_type
//   guidance           POST after-sales/return_seller_reject_guidance/list {after_sale_id, after_sale_type}
//   recommend          POST after-sales/seller/reject/recommend/solution {after_sale_id}
//   scenes             GET  after-sales/query_negotiate_scene_template?returns_id
//   negotiate-reasons  POST after-sales/ark_return_reasons {returns_id, package_id, return_types, cargo_status?}
//   companies          GET  after-sales/returns/companies/v1            (account level)
//   gates              POST after-sales/gray/config/get_by_scene_keys {scene_keys: [after_sale_ark_negotiate]}   (account level)

import {
    CARGO_STATUS, DEFAULT_VIEWS, GUIDANCE_REFUSAL, NEGOTIATION_PATHS, NEGOTIATION_UNITS, NO_GUIDANCE_TYPE, VIEWS, companiesOf, guidanceBody, guidanceOf, isPerReturn, negotiateOptions, negotiateReasonsBody,
    negotiateReasonsFilters, negotiateReasonsOf, noGuidance, reasonsVsGuidance, recommendBody, recommendOf, rejectReasonTypeOf, rejectReasonsOf, rejectReasonsPath, rejectReasonsQuery, scenesOf, scenesQuery, viewsOf,
} from '../ark/aftersale-negotiation.mjs';
import { AFTERSALE_APP, RETURN_STATUS, RETURN_TYPE } from '../ark/aftersales.mjs';
import { GATE_KEYS, GATE_MEANING, GATE_PATH, RETURN_IDS_MAX, gateBody, gatesOf, lookupPath, pickReturns, returnIdsOf } from '../ark/aftersale-lookup.mjs';
import { usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, id: { type: 'list' }, all: { type: 'boolean' }, view: { type: 'list' }, 'negotiate-type': { type: 'string' }, 'cargo-status': { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs aftersale-negotiation — what the platform offers the seller to answer a return: reject reasons and guidance, recommendation, negotiation scenes and reasons (read only)

  --id <R…,R…>        the returns to read (售后单号, up to ${RETURN_IDS_MAX}; "xhs aftersales" lists them); one list request finds them all — an unknown id is NOT_FOUND and nothing else is asked
  --all               every return of the account instead (read 100 per request, then each view once per return)
  --view <v,…>        ${VIEWS.join(' | ')} | all   (default ${DEFAULT_VIEWS.join(',')})
                        reasons            the reject reasons of the return (reject_reason_type 1, or 2 for a return awaiting receipt) with their guidance, photo need and linked operations
                        guidance           the platform's reject guidance: warning text, suggestion, instruction, and the negotiation scenes it recommends
                        recommend          the reject recommendation (a solution the platform proposes before a rejection; none for a finished return)
                        scenes             the negotiation scenes the platform allows (none for a finished return: the platform leaves the list out)
                        negotiate-reasons  the reasons the negotiate drawer offers for a return type (--negotiate-type, default the return's own) and goods state (--cargo-status);
                                           the asked type is held to every row (filtersChecked), the goods state is sent but cannot be checked (the page filters by it itself)
                        companies          the express-company dictionary of the waybill dialogs (account level; no --id)
                        gates              the page's gray switch after_sale_ark_negotiate (account level; no --id)
  --negotiate-type <n>  1 ${RETURN_TYPE[1]} · 2 ${RETURN_TYPE[2]} · 3 ${RETURN_TYPE[3]} · 4 ${RETURN_TYPE[4]} · 5 ${RETURN_TYPE[5]}   (negotiate-reasons only)
  --cargo-status <n>  ${Object.entries(CARGO_STATUS).map(([k, v]) => `${k} ${v}`).join(' · ')}   (negotiate-reasons only; not sent when not given)
  --raw               the answers whole — marked sensitive
${PAGE_HELP}
The answers are the same for a finished return as for an open one: they are what the seller WOULD be offered. None of them names the return it was asked about (ownerChecked is
false); the list lookup before them says the id exists. Nothing is refused, agreed, negotiated, shipped or set.
`;

export async function run(opts, ctx) {
    const views = viewsOf(opts);
    const perReturn = views.filter(isPerReturn);
    const { returnType, cargoStatus } = negotiateOptions(opts);
    if ((returnType !== null || cargoStatus !== null) && !views.includes('negotiate-reasons')) throw usageError('--negotiate-type and --cargo-status belong to --view negotiate-reasons');
    let ids = null;
    if (perReturn.length) ids = returnIdsOf(opts);
    else if (opts.id !== undefined || opts.all) throw usageError(`--id and --all are for the per-return views (${VIEWS.filter(isPerReturn).join(', ')}); ${views.join(', ')} take no return`);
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
        if (perReturn.length) result.returns = [];
        for (const row of rows) {
            const id = row.returns_id;
            const entry = {
                returnsId: id, status: row.status, statusName: RETURN_STATUS[row.status] ?? null, returnType: row.return_type, returnTypeName: RETURN_TYPE[row.return_type] ?? null,
            };
            const rawRet = {};
            if (views.includes('reasons')) {
                const data = (await read(rejectReasonsPath(id), { query: rejectReasonsQuery(id, row.status) })).data;
                entry.rejectReasonType = rejectReasonTypeOf(row.status);
                entry.reasons = rejectReasonsOf(data).reasons;
                rawRet.reasons = data;
            }
            if (views.includes('guidance')) {
                // a return of type 5 is answered "success false" with no data: a refusal only for that type (src/ark/aftersale-negotiation.mjs); for any other type it is an error
                const a = await read(NEGOTIATION_PATHS.guidance, { method: 'POST', body: guidanceBody(row), refusals: row.return_type === NO_GUIDANCE_TYPE ? [GUIDANCE_REFUSAL] : undefined });
                if (a.refusal) {
                    entry.guidance = null;
                    entry.guidanceNone = noGuidance(a.data, row);
                } else {
                    entry.guidance = guidanceOf(a.data);
                    if (entry.reasons) entry.reasonsVsGuidance = reasonsVsGuidance(entry.reasons, entry.guidance);
                }
                rawRet.guidance = a.data ?? null;
            }
            if (views.includes('recommend')) {
                const data = (await read(NEGOTIATION_PATHS.recommend, { method: 'POST', body: recommendBody(row) })).data;
                entry.recommend = recommendOf(data);
                rawRet.recommend = data ?? null;
            }
            if (views.includes('scenes')) {
                const data = (await read(NEGOTIATION_PATHS.scenes, { query: scenesQuery(id) })).data;
                entry.scenes = scenesOf(data);
                rawRet.scenes = data;
            }
            if (views.includes('negotiate-reasons')) {
                const body = negotiateReasonsBody(row, { returnType, cargoStatus });
                const data = (await read(NEGOTIATION_PATHS.negotiateReasons, { method: 'POST', body })).data;
                const reasons = negotiateReasonsOf(data);
                entry.negotiateReasons = { returnTypes: body.return_types, cargoStatus: body.cargo_status ?? null, reasons, filtersChecked: negotiateReasonsFilters(reasons, { returnType: body.return_types[0], cargoStatus: body.cargo_status ?? null }) };
                rawRet.negotiateReasons = data;
            }
            result.returns.push(entry);
            if (raw) rawOut[id] = rawRet;
        }

        // ── account level ──
        if (views.includes('companies')) {
            const data = (await read(NEGOTIATION_PATHS.companies)).data;
            const list = companiesOf(data);
            result.companies = { count: list.length, rows: list };
            if (raw) rawOut.companies = data;
        }
        if (views.includes('gates')) {
            const keys = GATE_KEYS.negotiation;
            const data = (await read(GATE_PATH, { method: 'POST', body: gateBody(keys) })).data;
            result.gates = { ...gatesOf(data, keys), meaning: Object.fromEntries(keys.map((k) => [k, GATE_MEANING[k]])) };
            if (result.gates.missing.length) problems.push(`the gray answer does not name ${result.gates.missing.join(', ')}: reported as null, not as off`);
            if (raw) rawOut.gates = data;
        }

        if (problems.length) ctx.note(`[INCOMPLETE] aftersale-negotiation: ${problems.join('; ')}`);
        if (raw) {
            rawWarning(ctx, 'the platform\'s answers whole (unseen rows may carry the return\'s amounts and the seller\'s comments)');
            result.raw = rawOut;
        }
        result.ownerChecked = Object.fromEntries(perReturn.map((v) => [v, false]));
        result.complete = problems.length === 0;
        result.problems = problems;
        result.units = NEGOTIATION_UNITS;
        return { result, sensitive: raw };
    });
}
