// `coupons`: the coupon templates (coupon/templates/v2), with the filters of the 券管理 page. Read only.
//
// promotionark (launcher 2.2.0): its business requests carry X-s (md5), X-t and Authorization and no X-S-Common, and
// this tool sends exactly that (docs/REVERSE-ENGINEERING.md §十). Amounts are in 分 as the platform sends them.
//
// Without a filter this is the 优惠券中心 page's request (page, page_size). With one it is the 券管理 page's, and then
// every returned row is checked against the filters: the platform silently drops a filter it does not understand (an unknown
// display_status answers like no filter at all), so a row that cannot satisfy a filter is an error, not a smaller list.
// result.filtersChecked says, per filter asked, what could and could not be checked and why (an empty answer checks nothing;
// a row without the field, a relative use window, a long-term coupon are not checked on that filter).

import { COUPONS_APP, MARKETING_PATHS, couponRow } from '../ark/marketing.mjs';
import {
    TOOL_PATHS, UNITS, assertCouponRows, channelCatalogRows, checkCouponRows, couponFilters, couponListQuery, findTool, hasCouponFilters, innerData, statusCountRows, toolCatalog,
} from '../ark/promotion-tools.mjs';
import { usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' },
    tool: { type: 'string' }, channel: { type: 'list' }, status: { type: 'string' }, name: { type: 'string' }, 'template-id': { type: 'list' },
    'claim-from': { type: 'string' }, 'claim-to': { type: 'string' }, 'use-from': { type: 'string' }, 'use-to': { type: 'string' },
    counts: { type: 'boolean' }, catalog: { type: 'boolean' },
};

export const help = `xhs coupons — the coupon templates (read only, one request per page)

  --tool <key>          a coupon tool of "xhs promotion-tools" (base_coupon, shop_new_customer_coupon, repurchase_coupon,
                        shop_live_coupon, crowd_coupon, talent_distribution_coupon, shop_car_coupon, fans_coupon): its promotion channels
  --channel <n>         promotion_channel, repeatable or comma-separated (not with --tool)
  --status <n>          display_status: 1 待领取, 2 领取中, 3 已结束, 4 已结束 (any other value is refused: the platform would ignore it)
  --name <text>         part of the coupon / activity name
  --template-id <id>    repeatable or comma-separated
  --claim-from <d> --claim-to <d>   领取时间 window, YYYY-MM-DD (both)
  --use-from <d> --use-to <d>       用券时间 window (both)
  --counts              also the status tab counts (mkt/query_activity_status_count?activity_type=COUPON)
  --catalog             also the promotion channel catalog (coupon/promotion_channels)
${PAGING_HELP}  --raw                every field of each template — creator and operator names and ids included
${PAGE_HELP}
Amounts are in 分 as the platform sends them. Rows are checked against --status, --channel, --template-id and --name; the
time windows only for "not entirely outside the asked window". result.filtersChecked has one entry per filter asked: its rule,
how many rows it was applied to, a verdict (verified | partial | unverified) and, for what could not be checked, the reasons —
no_rows (an empty answer cannot tell an ignored filter from a real empty result), field_missing, relative_use_window,
long_time_valid, no_window. Without a filter the request is the 优惠券中心 page's and filtersChecked is [].
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 20, maxSize: 100 });
    if (opts.tool !== undefined && (opts.channel ?? []).length > 0) throw usageError('give --tool or --channel, not both (a tool is its channels)');
    const filters = couponFilters({
        channel: opts.channel, status: opts.status, name: opts.name, templateId: opts['template-id'],
        claimFrom: opts['claim-from'], claimTo: opts['claim-to'], useFrom: opts['use-from'], useTo: opts['use-to'],
    });
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: COUPONS_APP });
        let tool = null;
        if (opts.tool !== undefined) {
            tool = findTool(toolCatalog(innerData((await read(TOOL_PATHS.toolList)).data, 'the tool list')), opts.tool);
            if (tool.family !== 'coupon-center' || tool.channels.length === 0) {
                throw usageError(`--tool ${opts.tool} is not a coupon tool with promotion channels`, tool.command ? `Its list is read by: xhs ${tool.command}.` : 'This tool has no list command yet (xhs promotion-tools says why).');
            }
            filters.channels = tool.channels;
        }
        const r = await readPages({
            name: 'coupons', pageSize, maxPages, rowKey: (row) => row?.basic_info?.template_id,
            readPage: async (pageNo) => {
                const data = (await read(MARKETING_PATHS.couponTemplates, { query: couponListQuery(filters, { page: pageNo, pageSize }) })).data;
                return { list: assertCouponRows(listField(data, 'templates', 'coupons'), 'the coupon list'), total: data.total_count };
            },
        });
        noteIncomplete(ctx, 'coupons', r);
        const filtersChecked = hasCouponFilters(filters) ? checkCouponRows(r.rows, filters) : [];
        const result = {
            site: site.id,
            ...(tool ? { tool: { tool_key: tool.tool_key, tool_name: tool.tool_name, channels: tool.channels } } : {}),
            filters: {
                channels: filters.channels, status: filters.status, name: filters.name || null, templateIds: filters.templateIds,
                claim: filters.claim ? { from: filters.claim.from, to: filters.claim.to } : null, use: filters.use ? { from: filters.use.from, to: filters.use.to } : null,
            },
            filtersChecked,
            total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
            units: UNITS.coupon,
            coupons: opts.raw ? r.rows : r.rows.map(couponRow),
        };
        if (opts.counts) result.statusCounts = statusCountRows((await read(TOOL_PATHS.statusCount, { query: { activity_type: 'COUPON' } })).data);
        if (opts.catalog) result.channelCatalog = channelCatalogRows((await read(TOOL_PATHS.couponChannels)).data);
        if (opts.raw) rawWarning(ctx, 'creator and operator names and ids');
        return { result, sensitive: Boolean(opts.raw) };
    });
}
