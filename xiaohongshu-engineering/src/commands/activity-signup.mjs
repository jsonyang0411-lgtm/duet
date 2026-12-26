// `activity-signup`: the enrolment views of one sub-activity (子活动) — the items that can be enrolled, the ones that cannot, and
// the ones already enrolled — and optionally an item's SKUs. Read only: nothing is enrolled, edited or cancelled.
//
//   registrable / unregistrable   POST campaign/sub_activity/{id}/pool-item   (scene_type 1 / 2) — the itemV2 page
//   registered                    POST campaign/search-signup-target          — the activity-registeredV2 page
//   --skus                        GET  campaign/product_sku?item_id&sub_activity_id — one request per item, as the page does
//
// The platform answers search-signup-target for an UNKNOWN sub-activity with an ok, empty result — the same as "nothing enrolled" —
// so the sub-activity is read first (GET campaign/sub_activity/{id}, as the page does) and its id must be the one asked for.
// Empty lists come back as { total: 0 } with no list field: a missing list is empty only next to a total of 0.
// Money here is in 元 (pool-item price is text such as "129~159", product_sku price a number) — unlike 分 on coupons and the
// product list; result.units says so. The checked account has nothing enrolled: the registered view has only ever been empty.

import { XhsError, usageError } from '../errors.mjs';
import { requireOption } from '../args.mjs';
import { ACTIVITIES_APP, assertId, subActivityPath } from '../ark/marketing.mjs';
import { SIGNUP_SCENES, TOOL_PATHS, UNITS, enrolSkuRow, listOrEmptyAtZero, poolItemBody, poolItemPath, poolItemRow, productSkuQuery, signupTargetBody } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { objectData } from './activity.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, numberField, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, 'sub-activity-id': { type: 'string' }, view: { type: 'string' }, skus: { type: 'boolean' }, raw: { type: 'boolean' } };

const VIEWS = ['registrable', 'unregistrable', 'registered'];
const MAX_SKU_ITEMS = 50;

export const help = `xhs activity-signup — the enrolment views of one sub-activity (read only)

  --sub-activity-id <id>  the sub-activity (required); ids come from "xhs activity --activity-id …"
  --view <v>              ${VIEWS.join(' | ')} (default registrable)
                            registrable / unregistrable   the items that can / cannot be enrolled (pool-item)
                            registered                    the items already enrolled (search-signup-target)
  --skus                  registrable/unregistrable: also each item's SKUs (one request per item, at most ${MAX_SKU_ITEMS} items)
  --raw                   every field, as the platform sends it
${PAGING_HELP}${PAGE_HELP}
The sub-activity is read first and its id must match (the platform answers an unknown one with an empty enrolled list). Money is in 元,
not 分: item price is text like "129~159", SKU price and original_price are numbers. Nothing is enrolled, edited or cancelled.
An item's SKUs come in the platform's order, which is not stable: two consecutive reads (on the same transport too) can swap two
SKUs. Compare SKUs by sku_id, not by position.
`;

export async function run(opts, ctx) {
    const subId = assertId(requireOption(opts, 'sub-activity-id'), 'sub-activity-id');
    const view = opts.view ?? 'registrable';
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(', ')} (got "${view}")`);
    if (opts.skus && view === 'registered') throw usageError('--skus applies to the registrable and unregistrable views');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 20, maxSize: 50 });
    if (opts.skus && pageSize * maxPages > MAX_SKU_ITEMS) throw usageError(`--skus reads one SKU list per item: at most ${MAX_SKU_ITEMS} items (lower --page-size or --pages)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: ACTIVITIES_APP });
        const sub = objectData(await read(subActivityPath(subId)), 'the sub-activity', subId);
        const isRegistered = view === 'registered';
        const r = await readPages({
            name: `${view} items`, pageSize, maxPages,
            rowKey: (row) => (isRegistered ? row?.targetId : row?.item_id),
            readPage: async (page) => {
                const data = (await (isRegistered
                    ? read(TOOL_PATHS.searchSignupTarget, { body: signupTargetBody({ subActivityId: subId, page, perPage: pageSize }) })
                    : read(poolItemPath(subId), { body: poolItemBody({ scene: view, page, perPage: pageSize }) }))).data;
                return { list: listOrEmptyAtZero(data, isRegistered ? 'targets' : 'items', `${view} items`), total: data?.total };
            },
        });
        noteIncomplete(ctx, `${view} items`, r);
        const rows = isRegistered ? r.rows : r.rows.map((row) => ({ ...(opts.raw ? row : poolItemRow(row)) }));
        if (opts.skus) {
            for (const row of rows) {
                const data = (await read(TOOL_PATHS.productSku, { query: productSkuQuery({ itemId: row.item_id, subActivityId: subId }) })).data;
                if (!Array.isArray(data?.skus)) throw new XhsError('SCHEMA_MISMATCH', `the SKU answer for item ${row.item_id} has no skus list; nothing was returned`, { hint: 'The response shape may have changed.' });
                if (numberField(data, 'total', `the SKU list of item ${row.item_id}`) !== data.skus.length) throw new XhsError('SCHEMA_MISMATCH', `the SKU list of item ${row.item_id} reports a different total than the SKUs it returned`);
                for (const s of data.skus) if (s?.item_id !== undefined && s.item_id !== row.item_id) throw new XhsError('SCHEMA_MISMATCH', `a SKU of another item came back for item ${row.item_id}; nothing was returned`);
                row.skus = opts.raw ? data.skus : data.skus.map(enrolSkuRow);
            }
        }
        if (opts.raw) rawWarning(ctx, 'the platform\'s whole answer (item images and target info included)');
        return {
            result: {
                site: site.id, subActivity: { id: sub.id, activity_id: sub.activity_id ?? null, name: sub.name ?? null },
                view, scene: isRegistered ? null : SIGNUP_SCENES[view],
                total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
                units: UNITS.signup,
                [isRegistered ? 'targets' : 'items']: rows,
            },
        };
    });
}
