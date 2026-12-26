// `micro-remittance`: the 小额打款 page (/app-order/microRemittance, served by the after-sale frontend fulfillmentaftersaleark) — whether the shop has the service on and what the page says
// about it (read only). Nothing is switched and nothing is paid: switching the service, a payment and the page's pay flow are not built (src/ark/micro-remittance.mjs).
//
//   default           the switch (micro_remittance/switch) and the page's state for it, the open page's texts and the FAQ in the page's own words (the amount limits)
//   --gray            also the one gray lookup the frontend makes on mount (after-sales/gray/config/get_by_scene_keys, scene after_sale_ark_detail) — not used by this page

import { FRONTEND_GRAY_KEY, FAQ, OPEN_PAGE, PAGE_VOCABULARY, REMITTANCE_APP, REMITTANCE_PATHS, REMITTANCE_UNITS, pageState, readSwitch } from '../ark/micro-remittance.mjs';
import { GATE_PATH, gateBody, gatesOf } from '../ark/aftersale-lookup.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, gray: { type: 'boolean' }, raw: { type: 'boolean' } };

export const help = `xhs micro-remittance — the 小额打款 page: is the service on, and what the page says (read only)

  --gray               also the frontend's gray lookup (scene ${FRONTEND_GRAY_KEY}): a feature gate of the after-sale detail page, not of this page
  --raw                the platform's answers as they are — marks the result sensitive
${PAGE_HELP}
The result carries the page's own words: the open page's texts and the FAQ (where the money comes from, who receives it, the limits per order and per day, in 元). The pay page's records are
not read: they carry buyers' orders and amounts. Nothing is switched, paid or submitted.
`;

export async function run(opts, ctx) {
    const raw = Boolean(opts.raw);
    if (raw) rawWarning(ctx, 'the platform\'s answers as sent');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const send = (path, spec) => readPlatform(t, req(site, path, spec), { timeoutMs, app: REMITTANCE_APP });
        const rawAnswers = {};
        const keep = (key, data) => { if (raw) rawAnswers[key] = data; return data; };
        const sw = readSwitch(keep('microRemittanceSwitch', (await send(REMITTANCE_PATHS.switch, { method: 'GET' })).data));
        const result = {
            site: site.id,
            service: { enabled: sw.enabled, ...(sw.otherFields ? { otherFields: sw.otherFields } : {}) },
            page: pageState(sw.enabled),
            openPage: OPEN_PAGE,
            faq: FAQ,
            vocabulary: PAGE_VOCABULARY,
        };
        if (opts.gray) {
            const answer = (await send(GATE_PATH, { method: 'POST', body: gateBody([FRONTEND_GRAY_KEY]) })).data;
            const g = gatesOf(keep('afterSaleGray', answer), [FRONTEND_GRAY_KEY], 'the frontend gray lookup');
            result.gray = { asked: g.asked, switches: g.switches, enabled: g.enabled, others: g.others, missing: g.missing, note: 'the after-sale frontend\'s own mount lookup; no page of micro remittance uses it' };
        }
        result.units = REMITTANCE_UNITS;
        if (raw) result.raw = rawAnswers;
        return { sensitive: raw, result };
    });
}
