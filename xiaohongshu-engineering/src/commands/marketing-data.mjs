// `marketing-data`: the 营销数据 pages (promotion-tools/analysis-index) — the overview cards and trends, one marketing
// tool's data, the per-activity table and the per-SKU effect of a tool. promotionark, read only.
//
// Like the page, it first reads the config (date presets, tool tabs, activity types) with a range ending today, then
// asks for data over the range the platform names as its default (or --start/--end, or --preset). Every answer nests
// a second success/code (src/envelope.mjs reads it); the payload is its inner data.

import { XhsError, usageError } from '../errors.mjs';
import { MKT_PATHS, PROMOTION_APP, dateRange, marketingActivitiesBody, mktPayload, overviewQuery, skuEffectQuery, toolDataQuery } from '../ark/marketing.mjs';
import { addDays, todayInShanghai } from '../dates.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

const VIEWS = ['overview', 'config', 'tool', 'activities', 'sku-effect'];

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS,
    view: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, preset: { type: 'string' },
    tool: { type: 'string' }, keyword: { type: 'string' }, 'activity-type': { type: 'string' },
};

export const help = `xhs marketing-data — 营销数据 (read only)

  --view <v>            ${VIEWS.join(' | ')} (default overview)
                          overview    cards, trends and payment contribution
                          config      date presets, tool tabs, activity types, available date bounds
                          tool        one tool's cards and trends (needs --tool)
                          activities  per-activity table (--activity-type, --keyword; paged)
                          sku-effect  per-SKU effect of a tool (needs --tool; --keyword; paged)
  --start <d> --end <d> a custom range, YYYY-MM-DD (both); else --preset, else the platform's default range
  --preset <key>        one of the config's presets (e.g. LAST_7_DAYS)
  --tool <key>          a tool key from the config's tool tabs
  --keyword <text>      filter by name
  --activity-type <t>   an activity_type from the config
${PAGING_HELP}${PAGE_HELP}
Rows and cards are returned as the platform sends them.
`;

const RANGE_SHAPE = /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}$/;

/** The date range to ask for: custom, else a config preset, else the config's default. Exported for tests. */
export function chooseRange(opts, config) {
    if (opts.start !== undefined || opts.end !== undefined) {
        if (opts.start === undefined || opts.end === undefined) throw usageError('give --start and --end together');
        return dateRange(opts.start, opts.end);
    }
    if (opts.preset !== undefined) {
        const presets = Array.isArray(config.date_range_options) ? config.date_range_options : [];
        const hit = presets.find((o) => o?.range_key === opts.preset && o.enabled !== false);
        if (!hit || !RANGE_SHAPE.test(String(hit.date_range))) {
            throw usageError(`--preset "${opts.preset}" is not an enabled preset`, `Presets: ${presets.filter((o) => o?.enabled !== false).map((o) => o.range_key).join(', ') || '(none)'}.`);
        }
        return hit.date_range;
    }
    if (typeof config.default_date_range !== 'string' || !RANGE_SHAPE.test(config.default_date_range)) {
        throw new XhsError('SCHEMA_MISMATCH', 'the config has no default_date_range in YYYY-MM-DD|YYYY-MM-DD form; pass --start and --end',
            { hint: 'The response shape may have changed.' });
    }
    return config.default_date_range;
}

export async function run(opts, ctx) {
    const view = opts.view ?? 'overview';
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(', ')} (got "${view}")`);
    if ((view === 'tool' || view === 'sku-effect') && !opts.tool) throw usageError(`--view ${view} needs --tool <key>`);
    if (opts.start !== undefined || opts.end !== undefined) chooseRange(opts, {}); // date errors before anything is sent
    const paged = view === 'activities' || view === 'sku-effect';
    const { pageSize, maxPages } = paged ? pagingOptions(opts, { defaultSize: 10, maxSize: 50 }) : { pageSize: 10, maxPages: 1 };

    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: PROMOTION_APP });
        const today = todayInShanghai();
        const config = mktPayload((await read(MKT_PATHS.config, { query: { date_range: dateRange(addDays(today, -29), today) } })).data, 'the marketing config');
        if (view === 'config') return { result: { site: site.id, view, config } };
        const range = chooseRange(opts, config);
        const result = { site: site.id, view, dateRange: range, available: config.available ?? null };

        if (view === 'overview') {
            result.overview = mktPayload((await read(MKT_PATHS.overview, { query: overviewQuery({ range }) })).data, 'the overview');
            return { result };
        }
        if (view === 'tool' || view === 'sku-effect') {
            const tabs = Array.isArray(config.tool_tabs) ? config.tool_tabs : [];
            if (!tabs.some((tab) => tab?.tool_key === opts.tool)) {
                throw usageError(`--tool "${opts.tool}" is not one of the config's tool tabs`, `Tools: ${tabs.map((tab) => tab?.tool_key).filter(Boolean).join(', ') || '(none)'}.`);
            }
            result.tool = opts.tool;
        }
        if (view === 'tool') {
            result.data = mktPayload((await read(MKT_PATHS.toolData, { query: toolDataQuery({ range, toolKey: opts.tool }) })).data, 'the tool data');
            return { result };
        }
        if (view === 'activities' && opts['activity-type'] !== undefined) {
            const types = Array.isArray(config.activity_type_options) ? config.activity_type_options : [];
            if (!types.some((o) => String(o?.activity_type) === String(opts['activity-type']))) {
                throw usageError(`--activity-type "${opts['activity-type']}" is not one of the config's activity types`, `Types: ${types.map((o) => o?.activity_type).join(', ') || '(none)'}.`);
            }
        }
        const keyword = opts.keyword ?? '';
        const r = await readPages({
            name: view, pageSize, maxPages,
            rowKey: view === 'activities' ? (row) => row?.activity_id : (row) => `${row?.item_id}|${row?.sku_id}`,
            readPage: async (pageIdx) => {
                const payload = mktPayload((view === 'activities'
                    ? await read(MKT_PATHS.activityDetail, { body: marketingActivitiesBody({ range, activityType: opts['activity-type'] ?? '', keyword, pageIdx, pageSize }) })
                    : await read(MKT_PATHS.skuEffect, { query: skuEffectQuery({ range, toolKey: opts.tool, keyword, pageIdx, pageSize }) })).data, view);
                return { list: listField(payload, 'rows', view), total: payload.total };
            },
        });
        noteIncomplete(ctx, view, r);
        result.total = r.total; result.read = r.read; result.pages = r.pages; result.complete = r.complete; result.stop = r.stop; result.problems = r.problems;
        result.rows = r.rows;
        return { result };
    });
}
