// `aftersales`: the 售后工作台 list of /app-order/aftersale/list — one after-sales order per row (退货退款, 换货, 仅退款), with its state, reason, amounts,
// times and return carrier. Read only: nothing is audited, agreed, rejected, negotiated, shipped, exported or set, and the buyer's information is not
// decrypted (that endpoint is never called). Buyer and shop identifiers, contact data, the buyer's description and photos and waybill numbers are not in
// the default output; --raw returns the answer whole, marked sensitive. See src/ark/aftersales.mjs for what the platform does that a caller must know.
//
//   GET after-sales/returns/v3?page&number&…   (fulfillmentaftersaleark: its own signing profile)

import { AFTERSALE_APP, AFTERSALE_PAGE_MAX, AFTERSALE_TABS, AFTERSALE_UNITS, DEFAULT_SORT, KEYWORDS_MAX, RETURN_STATUS, RETURN_TYPE, SORTS, afterSaleFilters, afterSaleListPath, afterSaleRow, assertAfterSaleRows, checkAfterSaleRows, tabCounts } from '../ark/aftersales.mjs';
import { SERVICE_PATHS, statusAgreement, statusList } from '../ark/aftersale-service.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' },
    tab: { type: 'string' }, status: { type: 'list' }, 'return-type': { type: 'list' }, keyword: { type: 'list' }, created: { type: 'string' }, sort: { type: 'string' }, statuses: { type: 'boolean' },
};

export const help = `xhs aftersales — the 售后工作台 list: one after-sales order per row (read only, one request per page)

  --tab <t>            a tab of the page that is a plain status / type combination:
${Object.entries(AFTERSALE_TABS).map(([k, t]) => `                         ${k.padEnd(24)} ${t.label}`).join('\n')}
                       (not built: 催处理 and 待商家举证 — gray-gated —, 快递拦截, 极速退款; 平台介入中 is --status 14)
  --status <n,…>       status: ${Object.entries(RETURN_STATUS).map(([k, v]) => `${k} ${v.replace(/（.*/, '')}`).join(' · ')}
  --return-type <n,…>  ${Object.entries(RETURN_TYPE).map(([k, v]) => `${k} ${v}`).join(' · ')}
  --keyword <text>     up to ${KEYWORDS_MAX} searches, comma or line separated (or repeat the option), OR-ed: a return id (售后单号), a package id (订单号), a
                       product name, an express number, a user id … — ids are exact and case-sensitive, names are a substring
  --created <a..b>     application time, YYYY-MM-DD..YYYY-MM-DD (Beijing days, both ends inclusive; the platform ignores a range with one end)
  --sort <s>           ${Object.keys(SORTS).join(' | ')}   (default ${DEFAULT_SORT}: the nearest deadline first; orders with no deadline come last)
${PAGING_HELP}  --statuses           also the platform's own status dictionary (POST available_returns_status/list: the words it uses for each status code, and which codes this tool's
                       table lacks or the platform lacks)
  --raw                the answer whole — INCLUDING the buyer's user id, nickname, phone, address, the buyer's description and photos, waybill numbers
${PAGE_HELP}
--tab cannot be combined with --status or --return-type (it sets them). result.filtersChecked says, per filter, how many rows it was checked on and what
could not be (a keyword that matched on a field the rows do not show, the "pending" tab's 18-hour window). result.tabCounts are the page's own tab
counts for the whole account; with --tab alone, result.tabCount says whether that tab's count equals the total read.
Amounts are 元. Buyer and shop identifiers, contact data, waybill numbers, the buyer's text and photos are not returned unless --raw; the buyer's information is
never decrypted. Nothing is audited, agreed, rejected, negotiated, exported or set.
`;

export async function run(opts, ctx) {
    const f = afterSaleFilters(opts);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 20, maxSize: AFTERSALE_PAGE_MAX });
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        let counts = null;
        const r = await readPages({
            name: 'after-sales', pageSize, maxPages, rowKey: (row) => row?.returns_id,
            readPage: async (page) => {
                const data = (await readPlatform(t, req(site, afterSaleListPath(f, { page, pageSize })), { timeoutMs, app: AFTERSALE_APP })).data;
                const rows = assertAfterSaleRows(listField(data, 'after_sales', 'the after-sales list'));
                if (counts === null) counts = tabCounts(data);
                return { list: rows, total: data.total_count };
            },
        });
        noteIncomplete(ctx, 'after-sales', r);
        const filtersChecked = checkAfterSaleRows(r.rows, f);
        // A tab and the list read with that tab's filters are the same thing: the page's count for it must equal the total (nothing narrower was asked).
        let tabCount = null;
        const problems = [...r.problems];
        if (f.tab !== null && f.keywords.length === 0 && f.created === null) {
            const count = counts[AFTERSALE_TABS[f.tab].count];
            if (count === undefined) problems.push(`the answer has no ${AFTERSALE_TABS[f.tab].count}, the page's count for the ${f.tab} tab`);
            else {
                tabCount = { key: AFTERSALE_TABS[f.tab].count, count, total: r.total, agrees: count === r.total };
                if (!tabCount.agrees) problems.push(`the ${f.tab} tab's count is ${count} but the list of that tab reports ${r.total}: after-sales change while they are read (read again), or the tab is not what this command sends`);
            }
        }
        if (problems.length > r.problems.length) ctx.note(`[INCOMPLETE] after-sales: ${problems.slice(r.problems.length).join('; ')}`);
        const result = {
            site: site.id,
            filters: {
                tab: f.tab, status: f.statusIn, returnType: f.returnTypeIn, keywords: f.keywords.length ? f.keywords : null,
                created: f.created ? `${f.created.start}..${f.created.end}` : null, sort: f.sort,
            },
            filtersChecked,
            total: r.total, read: r.read, pages: r.pages, complete: r.complete && problems.length === r.problems.length, stop: r.stop, problems,
            tabCounts: counts, tabCount, units: AFTERSALE_UNITS,
            afterSales: opts.raw ? r.rows : r.rows.map(afterSaleRow),
        };
        if (opts.statuses) {
            const statusTable = statusList((await readPlatform(t, req(site, SERVICE_PATHS.statuses, { method: 'POST', body: {} }), { timeoutMs, app: AFTERSALE_APP })).data);
            result.statusTable = { statuses: statusTable, ...statusAgreement(statusTable) };
        }
        if (opts.raw) rawWarning(ctx, 'the buyer\'s user id, nickname, phone, address, description and photos, waybill numbers and the shop\'s seller ids');
        return { result, sensitive: Boolean(opts.raw) };
    });
}
