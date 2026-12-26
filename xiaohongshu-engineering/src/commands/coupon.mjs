// `coupon`: coupon templates by id — the terms of each, optionally the items it covers and its effect data. Read only:
// every request is a GET the 券管理 page sends (docs/VALIDATION.md §二十二).
//
//   the template   GET coupon/templates/v2?template_ids=…   (the page's "查看" request; the row IS the detail)
//   --items        GET coupon/templates/{id}/item_infos     (the items it covers; prices in 分)
//   --data         GET mkt/query_marketing_activity_info | _total_data | _analysis_data  (activity_biz_type=COUPON)
//
// An id the platform does not know comes back as an empty list (the list), an empty item list, or ALL-ZERO effect data — never
// as an error — so the list is asked first, an id it does not return is reported as not found, and effect data is only read for a
// template whose activity info the platform confirms.
//
// POST coupon/templates/v2 is NOT a way to read a template: it is the coupon create call.

import { XhsError, usageError } from '../errors.mjs';
import { COUPONS_APP, MARKETING_PATHS, assertId, dateRange } from '../ark/marketing.mjs';
import {
    TOOL_PATHS, UNITS, activityDataQuery, activityInfoOrNull, activityInfoRow, cardRows, checkCouponRows, couponDetailRow, couponFilters, couponItemInfosPath, couponItemRows,
    couponListQuery, innerData, trendRows,
} from '../ark/promotion-tools.mjs';
import { addDays, todayInShanghai } from '../dates.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, listOption, numberField, rawWarning, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, 'template-id': { type: 'list' }, items: { type: 'boolean' }, data: { type: 'boolean' }, start: { type: 'string' }, end: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs coupon — coupon templates by id (read only)

  --template-id <id>  the template(s), repeatable or comma-separated, at most 10 (required)
  --items             also the items each template covers (item_infos; prices in 分)
  --data              also each template's effect data: activity info, cumulative cards, and the cards and trend over
                      --start/--end (YYYY-MM-DD, both; default: the last 30 days, as the page asks)
  --raw               every field — creator and operator names and ids included
${PAGE_HELP}
An id the platform does not know is listed in "notFound"; if none is found the command fails (NOT_FOUND). The platform answers an
unknown id with empty or all-zero data, so nothing is read for an id the list did not return. --items and --data take at most
5 templates. Card values are strings as sent; each card's "unit" says what it counts.
`;

export async function run(opts, ctx) {
    const ids = [...new Set(listOption(opts['template-id']).map((id) => assertId(id, 'template-id')))];
    if (ids.length === 0) throw usageError('--template-id is required');
    if (ids.length > 10) throw usageError('at most 10 --template-id per run');
    if ((opts.items || opts.data) && ids.length > 5) throw usageError('--items and --data take at most 5 templates');
    if ((opts.start !== undefined || opts.end !== undefined) && !opts.data) throw usageError('--start/--end apply to --data');
    if ((opts.start === undefined) !== (opts.end === undefined)) throw usageError('give --start and --end together');
    const explicitRange = opts.start === undefined ? null : dateRange(opts.start, opts.end);
    const filters = couponFilters({ templateId: ids });
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: COUPONS_APP });
        const data = (await read(MARKETING_PATHS.couponTemplates, { query: couponListQuery(filters, { page: 1, pageSize: Math.max(10, ids.length) }) })).data;
        const templates = listField(data, 'templates', 'coupons');
        if (numberField(data, 'total_count', 'coupons') !== templates.length) {
            throw new XhsError('SCHEMA_MISMATCH', 'the coupon list reports a different total than the rows it returned for these ids; a page was not read', { hint: 'Nothing was returned.' });
        }
        checkCouponRows(templates, filters);
        const byId = new Map(templates.map((row) => [row.basic_info.template_id, row]));
        const notFound = ids.filter((id) => !byId.has(id));
        if (byId.size === 0) {
            throw new XhsError('NOT_FOUND', `the platform returned no coupon template for ${ids.join(', ')}; nothing was returned`, { hint: 'Check the ids against "xhs coupons". An unknown id is answered ok with an empty list, not with an error.' });
        }
        const range = explicitRange ?? dateRange(addDays(todayInShanghai(), -30), todayInShanghai());
        const out = [];
        for (const id of ids.filter((x) => byId.has(x))) {
            const row = byId.get(id);
            const item = { template_id: id, detail: opts.raw ? row : couponDetailRow(row) };
            if (opts.items) item.items = couponItemRows((await read(couponItemInfosPath(id))).data);
            if (opts.data) {
                const info = activityInfoOrNull((await read(TOOL_PATHS.activityInfo, { query: activityDataQuery({ id }) })).data, 'the coupon activity info');
                if (info === null) {
                    item.data = { available: false, reason: 'the platform has no activity info for this template, so its effect data is not read (an unknown id would come back as all zeros)' };
                } else {
                    if (info.activity_id !== id) throw new XhsError('SCHEMA_MISMATCH', 'the activity info answered for a different id than the one asked for; nothing was returned');
                    const total = innerData((await read(TOOL_PATHS.activityTotalData, { query: activityDataQuery({ id }) })).data, 'the cumulative data');
                    const analysis = innerData((await read(TOOL_PATHS.activityAnalysisData, { query: activityDataQuery({ id, range }) })).data, 'the analysis data');
                    if (analysis.date_range !== range) throw new XhsError('SCHEMA_MISMATCH', `the analysis data answered for ${analysis.date_range}, not the range asked for (${range}); nothing was returned`);
                    item.data = {
                        available: true,
                        info: activityInfoRow(info),
                        cumulative: { cards: cardRows(total, 'the cumulative data') },
                        analysis: { date_range: analysis.date_range, cards: cardRows(analysis, 'the analysis data'), trends: trendRows(analysis, 'the analysis data') },
                    };
                }
            }
            out.push(item);
        }
        if (opts.raw) rawWarning(ctx, 'creator and operator names and ids');
        return { result: { site: site.id, found: out.length, notFound, units: UNITS.coupon, templates: out }, sensitive: Boolean(opts.raw) };
    });
}
