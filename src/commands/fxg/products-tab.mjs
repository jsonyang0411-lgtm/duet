// `fxg products-tab`: the products of one of the 商品管理 page's other tabs — 全部, 已下架, 封禁中 — with the same list request `fxg products` sends for 售卖中. Read only. MODULE-MAP FX-02.
//
// EVIDENCE. The endpoint, the base of the query and the row shape are the captured on-sale request (2026-09-28; grade A for the 售卖中 tab: `fxg products`, sampled live on the page and over
// HTTP): GET /product/tproduct/list with page (from 0), pageSize, draft_status 0, tab, business_type 4, is_online 1, not_for_sale_search_type 1, from_mng 1, check_status 3, status 0,
// order_field audit_time, sort desc; rows carry product_id, name, status, check_status, prices, stock, sales, times. What THIS command changes is the tab part, read from the page's own code
// (grade B; the local script store, ffa-goods, 2026-09-29):
//   - async/75102.7c02e520.js, the list's filter builder `ec`: `{ ...form, tab: Lu[tab] }`, then business_type 4, is_online 1, not_for_sale_search_type 1, and from_mng 1 for 全部 / 售卖中 /
//     已售罄 / 已下架 / 封禁中; per tab — 售卖中: check_status 3, status 0; 已下架: is_online "", is_offline 1; 封禁中: is_online "", is_forbidden 1; 回收站: … (`fxg product-recycle-bin`);
//     仓库中: status 1; 已售罄: check_status 3, status 0 and either has_stock 0 or a sold-out sub-filter, depending on two shop settings this tool cannot see (so 已售罄 is not offered);
//   - main.72e835e5.js module 45036, the tab table: 全部 "0" → tab "all", 已下架 "2" → "offline", 封禁中 "3" → "forbidden" (and 售卖中 "1" → "onSale", 已售罄 "7" → "sellOut", 仓库中 "5" →
//     "offline", 审核驳回 "8" → "releaseRecord_fail"; 草稿箱 and the 审核记录 tabs are other lists, not read here).
// The empty form fields and flags the captured request also carried (comment_percent, group_id, sku_type, supply_status, need_auto_rectify_info, need_pay_no_stock_skus) and the request class's
// appid / __token / _bid / _lid are left out, as `fxg products` leaves them out (it is answered without them).
//
// Answer contract: the on-sale list's — { st, code, msg, data: [row…], total, page, size }; every row carries product_id and whole-number status and check_status (the captured rows all do).
// A row that reads exactly as the page's 售卖中 filter (status 0 with check_status 3) is SCHEMA_MISMATCH on the 已下架 and 封禁中 tabs: the tab filter may not have been honoured, and on-sale
// products must not be shown as off the shelf. A page past the end may answer code 500 「商品查询失败」 (seen for the on-sale tab): a platform error, reported as it is, never an empty list.
//
// Read live (2026-10-08, docs/VALIDATION.md section 31; page transport, identity MATCH): the three tabs, each to its end with no product twice and its total the count request's (`fxg product-counts`),
// item by item; 封禁中 was empty (its count is 0) and was read complete. Not verified: the HTTP form of these tabs (the on-sale request was answered over HTTP).
//
// Page size (measured live 2026-10-09, read only, with this command; docs/VALIDATION.md section 36, and section 41 for the tab: 全部): pageSize 100 answers 100 rows; this command allows at most 100 (its own
// ceiling) and more was not asked. For 已下架 and 封禁中 no page size above the default is recorded. --concurrency (page requests in flight at once) is offered up to 4 and was NOT measured on this endpoint.

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, haltOn, listOptions, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { productPage, productRow } from './products.mjs';
import { CHECK_STATUS_NAMES, STATUS_NAMES, nameOrNull } from './product-shelf-common.mjs';
import { mismatch } from './product-shelf-form.mjs';

/**
 * What each tab adds to the captured base, in the order the page's builder writes it: `tab`, then the base, then the tab's own fields (an `is_online` the tab sets keeps its place and takes
 * the tab's value). `onSaleRows` says whether a row that reads as 售卖中 contradicts the tab.
 */
export const TABS = Object.freeze({
    all: { label: '全部', tab: 'all', isOnline: '1', extra: {}, onSaleRows: true },
    offline: { label: '已下架', tab: 'offline', isOnline: '', extra: { is_offline: '1' }, onSaleRows: false },
    forbidden: { label: '封禁中', tab: 'forbidden', isOnline: '', extra: { is_forbidden: '1' }, onSaleRows: false },
});

/** The most requests in flight with --concurrency: not measured on this endpoint, so a small number. */
export const MAX_CONCURRENCY = 4;

export const options = { tab: { type: 'string' }, ...LIST_OPTIONS, concurrency: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg products-tab — the products of the 商品管理 page's other tabs: 全部, 已下架 or 封禁中 (read only)

  --tab <t>            ${Object.entries(TABS).map(([k, v]) => `${k} (${v.label})`).join(', ')} — required (售卖中 is \`fxg products\`, 回收站 \`fxg product-recycle-bin\`)
${LIST_HELP}  --concurrency <n>    page requests in flight at once, 1 to ${MAX_CONCURRENCY} (default 1: one page after another). NOT measured on this endpoint: more than one request in flight is
                       offered and untried. With more than one, page 0 is read alone (it gives the total), then at most <n> of the other pages are in flight; the pages are put
                       together in page order, whatever order they answer in, and complete, the duplicate ids and the total mean what they mean one page after another. A read
                       that ends early may have asked up to 2 x <n> - 1 pages more, and those are dropped. A request that fails (a wall, a login answer, a platform error, a changed
                       answer) stops new requests from starting (over --transport http the requests still waiting for their turn in the transport's pause between requests are not sent
                       either); the ones in flight are waited for, nothing is retried, and the error is the most urgent of the pages that failed — a wall, then a login that is gone, then
                       the rest, and of equal urgency the lowest page's
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

--page-size: at most 100 (this command's own ceiling). 100 answered 100 rows when tried live on the 全部 tab (2026-10-09, with this command; docs/VALIDATION.md sections 36 and 41); for 已下架 and
封禁中 no page size above the default is recorded. More than 100 was not asked: whether the platform would answer it is not known.

The same list request as \`fxg products\` (GET /product/tproduct/list, pages from 0, the captured on-sale request's base), with the tab's own filter from the
page's code: 全部 — tab all; 已下架 — tab offline, is_online "", is_offline 1; 封禁中 — tab forbidden, is_online "", is_forbidden 1. Rows as \`fxg products\` shows
them, plus statusName and checkStatusName (the page's names: status 0 在线, 1 下线, 2 删除; check_status 3 审核通过, 5 封禁, 7 可直接上架, …). Prices and amounts are the
platform's own values, unconverted.
On the 已下架 and 封禁中 tabs a row that reads as the page's 售卖中 (status 0 with check_status 3) is SCHEMA_MISMATCH: the tab filter may not have been honoured.
A page past the end may answer a platform error (seen on the on-sale tab), reported as it is — never read as an empty list.
Evidence: the endpoint and the rows are the captured on-sale request (grade A for that tab); the three tabs' filters are grade B (the page's code). 已售罄 is not
offered: its filter depends on two shop settings this tool cannot see. Seen live (2026-10-08, docs/VALIDATION.md section 31): all three tabs read to their end, no product twice, each total the count
request's; 封禁中 was empty and read complete. Not verified: the HTTP form of these tabs.
`;

/** The list request of one page of a tab. */
export function tabRequest(site, tabName, { page, pageSize }) {
    const tab = TABS[tabName];
    return buildRequest({
        site, path: '/product/tproduct/list',
        query: {
            page: String(page), pageSize: String(pageSize), draft_status: '0', tab: tab.tab, business_type: '4', is_online: tab.isOnline, not_for_sale_search_type: '1', from_mng: '1',
            ...tab.extra, order_field: 'audit_time', sort: 'desc',
        },
    });
}

/** One answer of a tab: the on-sale list's contract, whole-number status and check_status on every row, and no row that reads as 售卖中 where the tab excludes it. */
export function tabPage(json, tabName, what) {
    const page = productPage(json, what);
    page.list.forEach((row, i) => {
        const at = `${what} row ${i}`;
        if (!Number.isSafeInteger(row.status)) throw mismatch(at, '"status" is missing or not a whole number (every captured row of this list has it)');
        if (!Number.isSafeInteger(row.check_status)) throw mismatch(at, '"check_status" is missing or not a whole number (every captured row of this list has it)');
        if (!TABS[tabName].onSaleRows && row.status === 0 && row.check_status === 3) {
            throw mismatch(at, `reads as 售卖中 (status 0, check_status 3) in the ${TABS[tabName].label} tab; the tab filter may not have been honoured`);
        }
    });
    return page;
}

/** A row as `fxg products` shows it, with the page's names for its two states. */
export function tabRow(row) {
    return { ...productRow(row), statusName: nameOrNull(STATUS_NAMES, row.status), checkStatusName: nameOrNull(CHECK_STATUS_NAMES, row.check_status) };
}

/**
 * `transport` (the third argument; the CLI passes none): a transport the caller made for this site and checked itself — `dy overview products` reads this list on the 抖店
 * transport it prepared with the other two sites. The command then reads on it and leaves it open (the caller closes it); without one it makes and closes its own, as always.
 */
export async function run(opts, ctx, { transport = null } = {}) {
    const site = SITES.fxg;
    if (opts.tab === undefined) throw usageError(`--tab is required: ${Object.keys(TABS).join(', ')}`);
    if (!Object.hasOwn(TABS, opts.tab)) throw usageError(`--tab must be one of: ${Object.keys(TABS).join(', ')} (got ${JSON.stringify(String(opts.tab)).slice(0, 40)}); 售卖中 is \`fxg products\`, 回收站 \`fxg product-recycle-bin\``);
    const tabName = opts.tab;
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100, concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });
    const t = transport ?? await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: `抖店商品（${TABS[tabName].label}）`, ...paging, firstPage: 0, onHalt: haltOn(t),
            readPage: async (page, pageSize) => {
                const what = `${TABS[tabName].label}商品 page ${page}`;
                return tabPage(await readJson(t, site, tabRequest(site, tabName, { page, pageSize }), { what }), tabName, what);
            },
            rowKey: (p) => p.product_id,
            project: opts.raw ? null : tabRow,
        });
        return { result: { site: site.id, command: 'products-tab', tab: tabName, tabLabel: TABS[tabName].label, ...list } };
    } finally {
        if (transport === null) t.close();
    }
}
