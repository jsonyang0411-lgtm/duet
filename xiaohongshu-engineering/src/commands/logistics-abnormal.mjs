// `logistics-abnormal`: the 物流异常 page of /app-order/abnormal/order/logistics — the abnormal-logistics records of shipped packages (揽收预警, 揽收超时,
// 物流停滞, 派签超时 …) with the platform's own counts by type, and (--config) its type / time-limit table and (--companies) its logistics-company list.
// Read only: 标记为已处理 (POST logistics/abnormal/mark) and the export are not built. The waybill number and the shop's seller id are not in the default
// output; --raw returns the answer whole, marked sensitive. See src/ark/logistics-abnormal.mjs for what the platform does that a caller must know.
//
//   POST logistics/abnormal/count | query | delaytime/query, POST package/logistics/companies   (fulfillmentlogisticsark: its own signing profile)

import {
    ABNORMAL_PAGE_MAX, ABNORMAL_STATUS, ABNORMAL_TYPES, ABNORMAL_UNITS, LOGISTICS_ABNORMAL_PATHS, LOGISTICS_APP, PROCESSED, STATUS_GROUPS,
    abnormalCountBody, abnormalCounts, abnormalListOf, abnormalQueryBody, abnormalRow, assertCompanies, checkAbnormalRows, companyList, countsCheck, delayTable, logisticsAbnormalFilters,
} from '../ark/logistics-abnormal.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, config: { type: 'boolean' }, companies: { type: 'boolean' },
    status: { type: 'string' }, processed: { type: 'string' }, type: { type: 'list' }, company: { type: 'list' }, 'order-id': { type: 'string' }, 'express-no': { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' },
};

export const help = `xhs logistics-abnormal — the 物流异常 page: abnormal-logistics records, the platform's counts by type (read only)

  --status <s>         ${Object.keys(STATUS_GROUPS).join(' | ')}   (default in-progress = 进行中; finished = 已结束 and 取消, as the page sends it)
  --processed <p>      ${Object.keys(PROCESSED).join(' | ')}   (default unprocessed = 待处理)
  --type <n,…>         ${Object.entries(ABNORMAL_TYPES).map(([k, v]) => `${k} ${v}`).join(' · ')}
  --company <code,…>   logistics company codes (case-sensitive; only codes the platform lists are asked for — "--companies" lists them)
  --order-id <id>      the order (订单号)         --express-no <no>   the waybill number
  --start / --end      YYYY-MM-DD, whole Beijing days of the SHIPMENT time (default: the page's 90 days back from now)
${PAGING_HELP}  --config              also the type / time-limit table (the thresholds, in minutes, the platform judges each type by)
  --companies           also the platform's logistics-company list
  --raw                 the records whole — INCLUDING the waybill number and the shop's seller id
${PAGE_HELP}
result.counts are the platform's own counts by type for the same status, processed state and window; result.countsCheck says whether the list read agrees
with them (only when nothing narrower than a type was asked). result.filtersChecked says, per filter, how many records it was checked on. The shipment
window's bounds are exclusive on the platform. The default (in progress, unprocessed) is the page's own view. Nothing is marked, processed or exported.
The waybill number and the seller id are not returned unless --raw. Status: ${Object.entries(ABNORMAL_STATUS).map(([k, v]) => `${k} ${v}`).join(' · ')}.
`;

export async function run(opts, ctx) {
    const f = logisticsAbnormalFilters(opts);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: ABNORMAL_PAGE_MAX });
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, { method: 'POST', ...extra }), { timeoutMs, app: LOGISTICS_APP });
        let companies = null;
        if (f.companies.length || opts.companies) {
            companies = companyList((await read(LOGISTICS_ABNORMAL_PATHS.companies)).data);
            if (f.companies.length) assertCompanies(f.companies, companies);      // an unknown code would be answered "ok, none"
        }
        const counts = abnormalCounts((await read(LOGISTICS_ABNORMAL_PATHS.count, { body: abnormalCountBody(f) })).data);
        const r = await readPages({
            name: 'abnormal logistics', pageSize, maxPages, rowKey: (row) => row?.id,
            readPage: async (page) => {
                const data = (await read(LOGISTICS_ABNORMAL_PATHS.query, { body: abnormalQueryBody(f, { page, pageSize }) })).data;
                return { list: abnormalListOf(data), total: data.count };
            },
        });
        noteIncomplete(ctx, 'abnormal logistics', r);
        const filtersChecked = checkAbnormalRows(r.rows, f);
        const check = countsCheck(counts, f, r.total);
        const problems = [...r.problems];
        if (check.comparable && !check.agrees) {
            problems.push(`the platform's counts say ${check.expected} for this status, processed state and window but the list reports ${r.total}: records change while they are read (read again)`);
            ctx.note(`[INCOMPLETE] abnormal logistics: ${problems[problems.length - 1]}`);
        }
        const result = {
            site: site.id,
            filters: {
                status: f.status, processed: f.processed, types: f.types.length ? f.types : null, companies: f.companies.length ? f.companies : null,
                orderId: f.orderId || null, expressNo: f.expressNo ? '(given)' : null, window: f.window.days ?? { fromNowMinusDays: 90 },
            },
            filtersChecked, counts, countsCheck: check,
            total: r.total, read: r.read, pages: r.pages, complete: r.complete && problems.length === r.problems.length, stop: r.stop, problems, units: ABNORMAL_UNITS,
            abnormalLogistics: opts.raw ? r.rows : r.rows.map(abnormalRow),
        };
        if (opts.config) result.typeTable = delayTable((await read(LOGISTICS_ABNORMAL_PATHS.delay, { body: {} })).data);
        if (opts.companies) result.companies = companies;
        if (opts.raw) rawWarning(ctx, 'each record\'s waybill number and the shop\'s seller id');
        return { result, sensitive: Boolean(opts.raw) };
    });
}
