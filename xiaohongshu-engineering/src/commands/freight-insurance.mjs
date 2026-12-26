// `freight-insurance`: 运费险 / 运费宝 (退货包运费) — whether the shop has the service, the premium the platform quotes, and the policy of given packages (read only).
//
//   --view shop       the service state (get_seller_carriage_insurance_v2), the quote (premium) and the activity data (get_activity_data)
//   --view packages   the policy of each --package (the order is read first: an unknown package is answered like one without a policy)
//   --view all        both (default; the packages only when --package is given)
//
// Switching the service on or off (freight_insurance/switch) is a write and is not built.

import { usageError } from '../errors.mjs';
import {
    INSURANCE_APP, INSURANCE_PATHS, INSURANCE_UNITS, LOOKUP_APP, ORDER_NOT_FOUND, PACKAGE_ID,
    lookupQuery, orderDetailBody, readActivityData, readLookup, readPackageKnown, readPremium, readShopInsurance,
} from '../ark/freight-insurance.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, rawWarning, req, withPage } from './named.mjs';

const VIEWS = ['shop', 'packages', 'all'];
const MAX_PACKAGES = 20;

export const options = { ...PAGE_OPTIONS, view: { type: 'string' }, package: { type: 'list' }, raw: { type: 'boolean' } };

export const help = `xhs freight-insurance — 运费险 / 运费宝 (退货包运费) (read only)

  --view <v>           shop | packages | all (default)
  --package <id,id>    packages (P… ids as "orders" lists them; at most ${MAX_PACKAGES}) whose policy to read. Each package's order is read first: the platform answers a
                       package it does not know exactly like a package without a policy, so "no policy" is only said for a package the platform knows
  --raw                the platform's answers of the insurance endpoints as they are — marks the result sensitive
${PAGE_HELP}
shop: {service} is get_seller_carriage_insurance_v2 (enabled, the balance field named finance_balance_fen, the open item count the platform names itemOpenCount), {premium} the quote,
{activityData} what get_activity_data answered (it answered ok with no data on the account). Each package's shopEnabled is the platform's flag in its own answer; it is compared with
the service's enabled. The policy rows have never been seen (the account has not enabled the service); their fields come from the page code and are 分 / milliseconds as units says.
Nothing is switched.
`;

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const packages = [...new Set(listOption(opts.package))];
    if (opts.package !== undefined && packages.length === 0) throw usageError('--package needs at least one package id');
    for (const id of packages) if (!PACKAGE_ID.test(id)) throw usageError(`--package "${id}" is not a package id (P and digits, as "orders" lists them)`);
    if (packages.length > MAX_PACKAGES) throw usageError(`--package takes at most ${MAX_PACKAGES} packages (got ${packages.length})`);
    if (view === 'packages' && packages.length === 0) throw usageError('--view packages needs --package');
    if (view === 'shop' && packages.length) throw usageError('--package is for --view packages or all');
    return { view, packages, shop: view !== 'packages', perPackage: view !== 'shop' };
}

export async function run(opts, ctx) {
    const parsed = parseOptions(opts);
    const raw = Boolean(opts.raw);
    const now = ctx.now ? ctx.now() : new Date();
    if (raw) rawWarning(ctx, 'the insurance endpoints\' answers as sent');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, spec, app, extra = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app, ...extra });
        const result = { site: site.id, view: parsed.view };
        const rawAnswers = {};
        const problems = [];

        let shopEnabled = null;
        if (parsed.shop) {
            const serviceAnswer = (await read(INSURANCE_PATHS.shop, { method: 'GET' }, INSURANCE_APP)).data;
            // the page adds a cache-buster `t` to the premium request (service method getFreightPremium)
            const premiumAnswer = (await read(INSURANCE_PATHS.premium, { method: 'GET', query: { t: now.getTime() } }, INSURANCE_APP)).data;
            const activityAnswer = (await read(INSURANCE_PATHS.activity, { method: 'GET' }, INSURANCE_APP)).data;
            if (raw) Object.assign(rawAnswers, { service: serviceAnswer, premium: premiumAnswer, activityData: activityAnswer ?? null });
            const service = readShopInsurance(serviceAnswer, now);
            shopEnabled = service.enabled;
            result.shop = { service, premium: readPremium(premiumAnswer), activityData: readActivityData(activityAnswer) };
        }

        if (parsed.perPackage && parsed.packages.length) {
            const entries = [];
            let disagree = 0;
            for (const packageId of parsed.packages) {
                const order = await read(INSURANCE_PATHS.orderDetail, { method: 'POST', body: orderDetailBody(packageId) }, INSURANCE_APP, { refusals: [ORDER_NOT_FOUND] });
                if (order.refusal) {
                    entries.push({ packageId, found: false, platformSaid: order.refusal, policy: null, meaning: 'the platform does not know this package; its insurance was not asked' });
                    continue;
                }
                const known = readPackageKnown(order.data, packageId);
                const answer = await read(INSURANCE_PATHS.lookup, { method: 'GET', query: lookupQuery(packageId) }, LOOKUP_APP);
                if (raw) rawAnswers[`lookup ${packageId}`] = answer.data;
                const lookup = readLookup(answer.data);
                if (shopEnabled !== null && lookup.shopEnabled !== shopEnabled) disagree += 1;
                entries.push({
                    packageId, ...known, shopEnabled: lookup.shopEnabled, policy: lookup.policy,
                    ...(lookup.policy === null ? { meaning: 'a package the platform knows, with no policy on record' } : {}),
                    ...(lookup.otherFields ? { otherFields: lookup.otherFields } : {}),
                });
            }
            result.packages = entries;
            if (shopEnabled !== null) {
                const asked = entries.filter((e) => e.found).length;
                result.crossChecks = [{
                    check: 'the service\'s carriage_insurance_enabled equals the seller_carriage_insurance_enabled each package answers', service: shopEnabled, packagesAsked: asked, disagree, agree: disagree === 0,
                }];
                if (disagree) problems.push(`${disagree} package answer(s) state a different seller_carriage_insurance_enabled than the service answer`);
            }
        }

        result.problems = problems;
        result.units = INSURANCE_UNITS;
        if (raw) result.raw = rawAnswers;
        return { sensitive: raw, result };
    });
}
