// `waybill`: the 电子面单 application page of /app-order/waybill/apply — whether the shop has subscribed to the e-waybill service and created a template, the
// carriers it applied to, and the carriers the platform offers. Read only: applying, authorising, templates and printing are not built. See src/ark/waybill.mjs.
//
//   POST v1/electronic_bill/switchgray | account/info, GET v1/electronic_bill/query_applied_partner_list | delivery_company   (fulfillmentlogisticsark)

import { WAYBILL_APP, WAYBILL_PATHS, WAYBILL_UNITS, accountInfo, appliedPartners, appliedPath, billHeaders, billSwitch, deliveryCompanies } from '../ark/waybill.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, raw: { type: 'boolean' } };

export const help = `xhs waybill — the 电子面单 application page: the shop's e-waybill state, applied carriers, available carriers (read only)

  --raw                the applied carriers as the platform sends them (their shape is not established; they may carry the shop's carrier accounts and sender address)
${PAGE_HELP}
result.gray are the shop's e-waybill switches (newEbill decides the bill-type: xhs header the page adds to these requests; without it the platform answered
the carrier list EMPTY). result.account.needSubscribe / needTemplate: true means the shop still has to subscribe to the e-waybill service / create a template. result.applied counts the
carriers the shop applied to; result.companies is the platform's carrier dictionary. Nothing is applied, authorised, created or printed.
`;

export async function run(opts, ctx) {
    if (opts.raw) rawWarning(ctx, "the shop's applied carriers (their accounts and sender address)");
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: WAYBILL_APP });
        const gray = billSwitch((await read(WAYBILL_PATHS.gray, { method: 'POST', body: {} })).data);
        const headers = billHeaders(gray);      // the page's rule: `bill-type: xhs` for a shop on the new e-waybill — without it the carrier list came back empty
        const account = accountInfo((await read(WAYBILL_PATHS.account, { method: 'POST', headers })).data);       // the page sends no body at all
        const applied = appliedPartners((await read(appliedPath(), { headers })).data);
        const companies = deliveryCompanies((await read(WAYBILL_PATHS.companies, { headers })).data);
        return {
            sensitive: Boolean(opts.raw),
            result: {
                site: site.id, gray, account,
                applied: { total: applied.total, ...(opts.raw ? { rows: applied.rows } : {}) },
                companies: { total: companies.length, rows: companies },
                units: WAYBILL_UNITS,
            },
        };
    });
}
