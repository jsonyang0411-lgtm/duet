// `promotions`: the 促销 list of the 营销工具 page (mkt/activity_search) — 单品特价, 满减, 买赠, 直播间秒杀, 分期免息, 定金预售 and
// the other activity types — with its status tabs. Read only.
//
// The checked account has no promotion in any status, so this list has only ever answered an EMPTY result: no row was seen, the
// row fields are returned as sent, and no filter can be checked against a row — result.filtersChecked lists every filter asked
// as UNVERIFIED with the reason (an ignored filter looks exactly like an empty answer), it is not left empty.
// An empty answer carries `total` and no list at all — the page reads `activities || []` — so a missing list is
// an empty result only next to a total of 0.

import { usageError } from '../errors.mjs';
import { PROMOTION_APP } from '../ark/marketing.mjs';
import { PROMOTION_STATUSES, TOOL_PATHS, activityTypeRows, listOrEmptyAtZero, promotionsQuery, statusCountRows, unverifiedFilters } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, status: { type: 'string' }, type: { type: 'string' }, item: { type: 'string' }, activity: { type: 'string' },
    from: { type: 'string' }, to: { type: 'string' }, counts: { type: 'boolean' }, types: { type: 'boolean' },
};

export const help = `xhs promotions — the 促销 list (mkt/activity_search), read only

  --status <s>     ${Object.keys(PROMOTION_STATUSES).join(' | ')}
  --type <code>    an activity type of "xhs promotions --types" (itemSpecialOffer, spendAndSave, …)
  --item <text>    item id or name (itemKey)
  --activity <text> activity id or name (activityKey)
  --from <d> --to <d>   activity time window, YYYY-MM-DD (both): the start and end of those Beijing days, in ms
  --counts         also the status tab counts (mkt/query_activity_status_count?activity_type=PROMOTION)
  --types          also the activity types (mkt/activity_type_list)
${PAGING_HELP}${PAGE_HELP}
Only an empty result has been seen (the checked account has no promotion): rows are returned as sent and the filters are not
checked against rows — an ignored filter would look exactly like an empty answer. result.filtersChecked lists every filter
asked as unverified, with the reason; it is [] only when none was asked.
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    const base = { status: opts.status, type: opts.type, item: opts.item, activity: opts.activity, from: opts.from, to: opts.to };
    promotionsQuery({ pageIdx: 1, pageSize, ...base });   // usage errors before anything is sent
    const askedFilters = [
        ...['status', 'type', 'item', 'activity'].filter((k) => opts[k] !== undefined).map((k) => ({ filter: k, asked: opts[k] })),
        ...(opts.from !== undefined ? [{ filter: 'activity window', asked: { from: opts.from, to: opts.to } }] : []),
    ];
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: PROMOTION_APP });
        let activityTypes = null;
        if (opts.type !== undefined || opts.types) {
            activityTypes = activityTypeRows((await read(TOOL_PATHS.activityTypes)).data);
            if (opts.type !== undefined && !activityTypes.some((x) => x.code === opts.type)) {
                throw usageError(`--type "${opts.type}" is not one of the activity types`, `Types: ${activityTypes.map((x) => x.code).join(', ')}.`);
            }
        }
        const r = await readPages({
            name: 'promotions', pageSize, maxPages,
            readPage: async (pageIdx) => {
                const data = (await read(TOOL_PATHS.activitySearch, { query: promotionsQuery({ pageIdx, pageSize, ...base }) })).data;
                return { list: listOrEmptyAtZero(data, 'activities', 'promotions'), total: data?.total };
            },
        });
        noteIncomplete(ctx, 'promotions', r);
        const result = {
            site: site.id,
            filters: { status: opts.status ?? null, type: opts.type ?? null, item: opts.item ?? null, activity: opts.activity ?? null, from: opts.from ?? null, to: opts.to ?? null },
            filtersChecked: unverifiedFilters(askedFilters, r.rows.length),
            total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
            promotions: r.rows,
        };
        if (opts.counts) result.statusCounts = statusCountRows((await read(TOOL_PATHS.statusCount, { query: { activity_type: 'PROMOTION' } })).data, 'the promotion status counts');
        if (opts.types) result.activityTypes = activityTypes;
        return { result };
    });
}
