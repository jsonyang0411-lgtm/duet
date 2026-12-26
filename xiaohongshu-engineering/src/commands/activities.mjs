// `activities`: the 营销活动 list (campaign/activity). Read only.
//
// The platform APPLIES the activity_type filter (probed: [2] answers only type-2 rows, [99] answers none, [] answers the default
// set), so every row is held to the types that were sent and a row outside them is an error, not a smaller list. result.filtersChecked
// says how many rows were checked; an empty answer checks nothing and says so. The --registered view's rows have never been seen
// with data: its --name cannot be checked against a row and is listed as unverified.

import { usageError } from '../errors.mjs';
import { ACTIVITIES_APP, ACTIVITY_FIELDS, DEFAULT_ACTIVITY_TYPES, MARKETING_PATHS, activitiesBody, activityRow, registeredActivitiesBody } from '../ark/marketing.mjs';
import { checkFieldFilter, unverifiedFilters } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, listOption, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, 'search-type': { type: 'string' }, type: { type: 'list' }, registered: { type: 'boolean' }, name: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs activities — the 营销活动 list (read only, one request per page)

  --registered         the 活动报名管理 view (search_type 4, hidden activities shown) instead of the 可报名 list; rows come back
                       as the platform sends them (the row shape of this view has not been seen with data)
  --name <text>        with --registered: filter by activity name
  --search-type <n>    the page's search_type (default 1)
  --type <n>           activity_type filter, repeatable (default ${DEFAULT_ACTIVITY_TYPES.join(',')})
${PAGING_HELP}  --raw                every field of each activity, as the platform sends it
${PAGE_HELP}
result.filtersChecked: the activity type filter is applied by the platform, so each row is held to the types sent (a row outside
them is an error); an empty answer, or a row without activity_type, is reported as not checked, with the reason. With --registered
the --name filter is listed as unverified (that view's rows have never been seen with data).
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    if (opts.registered) {
        if (opts['search-type'] !== undefined || opts.type !== undefined) throw usageError('--registered takes --name only, not --search-type or --type');
        return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
            const r = await readPages({
                name: 'registered activities', pageSize, maxPages, rowKey: (row) => row?.id ?? row?.activity_id,
                readPage: async (pageNo) => {
                    const data = (await readPlatform(t, req(site, MARKETING_PATHS.activities, { body: registeredActivitiesBody({ pageNo, pageSize, name: opts.name ?? '' }) }), { timeoutMs, app: ACTIVITIES_APP })).data;
                    return { list: listField(data, 'activities', 'registered activities'), total: data.total };
                },
            });
            noteIncomplete(ctx, 'registered activities', r);
            return { result: { site: site.id, view: 'registered', filtersChecked: unverifiedFilters(opts.name ? [{ filter: 'name', asked: opts.name }] : [], r.rows.length), total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, activities: r.rows } };
        });
    }
    if (opts.name !== undefined) throw usageError('--name only applies with --registered');
    const types = listOption(opts.type).map((v) => { if (!/^\d+$/.test(v)) throw usageError('--type takes integer activity types'); return Number(v); });
    const searchType = opts['search-type'] !== undefined ? Number(opts['search-type']) : 1;
    const base = { searchType, activityTypes: types.length ? types : DEFAULT_ACTIVITY_TYPES };
    activitiesBody(base);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: 'activities', pageSize, maxPages, rowKey: (row) => row.id,
            readPage: async (pageNo) => {
                const data = (await readPlatform(t, req(site, MARKETING_PATHS.activities, { body: activitiesBody({ ...base, pageNo, pageSize }) }), { timeoutMs, app: ACTIVITIES_APP })).data;
                return { list: listField(data, 'activities', 'activities'), total: data.total };
            },
        });
        noteIncomplete(ctx, 'activities', r);
        const filtersChecked = [checkFieldFilter(r.rows, {
            filter: 'activity type', asked: base.activityTypes, rule: 'activity_type is one of the types sent (the page\'s default set when --type is not given)',
            field: 'activity_type', holds: (v) => base.activityTypes.includes(v), describe: `--type ${base.activityTypes.join(',')}`,
        })];
        return { result: { site: site.id, searchType, activityTypes: base.activityTypes, filtersChecked, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, activities: opts.raw ? r.rows : r.rows.map(activityRow) } };
    });
}
