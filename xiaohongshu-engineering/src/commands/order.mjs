// `order`: one package's detail (fulfillment/order/detail). Read only; buyer data is never output unless --raw.

import { usageError } from '../errors.mjs';
import { ORDER_APP, ORDER_PATHS, ORDER_UNITS, orderDetail } from '../ark/orders.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, 'package-id': { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs order — one package's detail (read only, 1 request)

  --package-id <id>    the package id (packageId in "orders") (required)
  --raw                the answer as the platform sends it — INCLUDING the buyer's personal data
${PAGE_HELP}Amounts are 元 (a line whose SKU is priced 12900 分 on the item list shows 129 here).
`;

export async function run(opts, ctx) {
    if (!opts['package-id']) throw usageError('--package-id is required');
    if (opts.raw) rawWarning(ctx, "the buyer's name, phone and address");
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const data = (await readPlatform(t, req(site, ORDER_PATHS.detail, { body: { package_id: String(opts['package-id']) } }), { timeoutMs, app: ORDER_APP })).data ?? {};
        const p = data.fulfillment_package ?? null;
        return { sensitive: Boolean(opts.raw), result: { site: site.id, units: ORDER_UNITS, order: p === null ? null : opts.raw ? p : orderDetail(p) } };
    });
}
