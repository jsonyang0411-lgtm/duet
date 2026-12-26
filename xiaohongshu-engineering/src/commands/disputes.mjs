// `disputes`: the 投诉纠纷 pages — 我被投诉 (/app-merchant/cs/appeal/list) and 售后纠纷 (/app-merchant/cs/arbitration/list): the tickets users raise against the shop, and the
// after-sale disputes a refused refund becomes. Read only: answering a ticket, creating one and every upload are not built. The account has no ticket in any tab, so the row
// shape has never been seen: the rows are counted and their key names reported; --raw returns them, marked sensitive. See src/ark/disputes.mjs for what is and is not known.
//
//   GET cs/ticket/list/seller, GET ticket_center/tab_texts, GET cs/ticket/issues   (app-merchant-ticket: its own signing profile)

import {
    DISPUTE_APP, DISPUTE_PAGE_MAX, DISPUTE_PATHS, DISPUTE_TYPES, DISPUTE_UNITS, SCOPES, SCOPE_LABEL,
    assertIssue, countQuery, disputeFilters, disputeFiltersChecked, disputeList, disputeQuery, issueList, issuesQuery, rowKeys, tabTexts, textsQuery, ticketTotal,
} from '../ark/disputes.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, type: { type: 'string' }, scope: { type: 'string' }, 'order-id': { type: 'string' }, 'ticket-no': { type: 'string' },
    'aftersale-no': { type: 'string' }, status: { type: 'string' }, issue: { type: 'string' }, counts: { type: 'boolean' }, issues: { type: 'boolean' }, texts: { type: 'boolean' },
};

export const help = `xhs disputes — the 投诉纠纷 pages: tickets against the shop (read only)

  --type <t>           ${Object.entries(DISPUTE_TYPES).map(([k, v]) => `${k} (${v.label})`).join(' | ')}   (required)
  --scope <s>          ${Object.entries(SCOPES).map(([k, v]) => `${k} (${SCOPE_LABEL[v]})`).join(' | ')}   (default wait): the page's three tabs
  --order-id <id>      the order (订单号)         --ticket-no <no>   the ticket (工单号)
  --aftersale-no <no>  the after-sale number (售后单号; 售后纠纷 only)
  --status <s>         the progress state, as the page offers it (我被投诉: ${Object.keys(DISPUTE_TYPES.appeal.statuses).join(', ')};
                       售后纠纷: ${Object.keys(DISPUTE_TYPES.arbitration.statuses).join(', ')})
  --issue <code>       投诉原因 (ticketIssueNo, from the platform's issue list; 我被投诉 only)
${PAGING_HELP.replace('(default 20)', '(default 10)')}  --counts             also the number of tickets in each of the three tabs (no filters)
  --issues             also the platform's issue list (投诉原因; 我被投诉 only)
  --texts              also the rules text the page shows on each tab
  --raw                the rows as the platform sends them — they may carry the buyer, their words and photos; the row shape has never been seen
${PAGE_HELP}
result.total is the platform's count for the tab and filters; result.rowKeys names the fields of the rows read (values are not shown). The account has NO ticket in any tab,
so no filter can be checked against a row: result.filtersChecked lists each as unverified, and the platform answers an ignored parameter and a filter that matched nothing
alike. The 申请时间 filter is not built (the picker's value format is unknown). Nothing is answered, created or uploaded.
`;

export async function run(opts, ctx) {
    const f = disputeFilters(opts);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: DISPUTE_PAGE_MAX });
    if (opts.raw) rawWarning(ctx, "the tickets (the buyer, their words and photos)");
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, query) => readPlatform(t, req(site, path, { query }), { timeoutMs, app: DISPUTE_APP });
        let issues = null;
        if (f.issue || opts.issues) {
            issues = issueList((await read(DISPUTE_PATHS.issues, issuesQuery(f.type))).data);
            if (f.issue) assertIssue(f.issue, issues);        // an unknown code would be answered "ok, none"
        }
        const r = await readPages({
            name: `${f.type.label} tickets`, pageSize, maxPages,
            readPage: async (page) => {
                const data = (await read(DISPUTE_PATHS.list, disputeQuery(f, { page, pageSize }))).data;
                const { rows, total } = disputeList(data);
                return { list: rows, total };
            },
        });
        noteIncomplete(ctx, `${f.type.label} tickets`, r);
        const keys = rowKeys(r.rows);
        const result = {
            site: site.id, type: { name: f.typeName, label: f.type.label, page: f.type.page }, scope: { name: f.scopeName, label: SCOPE_LABEL[f.scope] },
            filters: { orderId: f.orderId || null, ticketNo: f.ticketNo || null, aftersaleNo: f.aftersaleNo || null, status: f.status || null, issue: f.issue || null },
            filtersChecked: disputeFiltersChecked(f, r.rows.length),
            total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, rowKeys: keys, units: DISPUTE_UNITS,
        };
        if (opts.raw) result.tickets = r.rows;
        else if (r.rows.length) result.note = `${r.rows.length} ticket(s) were read but are not shown: their shape has never been seen and they may carry the buyer's data; --raw returns them (sensitive)`;
        if (opts.counts) {
            result.counts = {};
            for (const [name, scope] of Object.entries(SCOPES)) {
                result.counts[name] = ticketTotal((await read(DISPUTE_PATHS.list, countQuery(f.type, scope))).data, `the ${SCOPE_LABEL[scope]} count of ${f.type.label}`);
            }
        }
        if (opts.texts) result.texts = tabTexts((await read(DISPUTE_PATHS.texts, textsQuery(f.type))).data);
        if (opts.issues) result.issues = issues;
        return { result, sensitive: Boolean(opts.raw) };
    });
}
