// `buyin peer-favorites`: the 同行参考 page's 我的收藏 tab — the peer shops the shop has bookmarked (收藏), biggest 30-day settled amount first (function BY-08). What
// `buyin peer-favorite-set` adds to and removes from, and what it reads back.
//
// The request, the answer, the rows and the evidence: see peer-favorites-common.mjs (grade B — the tab was never captured; its rows are read with the checks and the
// projection of the captured 同行店铺 tab, `buyin peer-shops`, because the page reads and draws both tabs with the same code). As the page does, a run without
// --main-cate asks the tab's category lookup first (scene Collect; one extra request) and lists the shop's own category when the lookup names one; --main-cate all asks
// every category (main_cate "").
//
// Rows: peer-shops.mjs peerRow (secShopId, shopId — 0 on peers —, name, mainCate, isFlagShip, sale30d / saleSettle30d bands, authorNum, promotionNum, collectStatus) plus
// `favorited` (collect_status 1: the page writes the action it sent, Add 1, into the row after a success; 0 is "not"). The read ends when an answer says has_more false;
// --max-pages defaults to 50 (1000 rows: the page's own limit of favourites).
//
// HTTP: its sibling, the 同行店铺 list, refused an unsigned request over HTTP (2026-09-29, one observation: HTTP_UNSUPPORTED for `buyin peer-shops`); this endpoint was
// not tried: an empty 200 is reported as SCHEMA_MISMATCH, never as no favourites.

import { LIST_OPTIONS } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { pagingHelp, pagingOptions } from './authors-common.mjs';
import { peerRow } from './peer-shops.mjs';
import { COLLECT_STATUS, FAVORITES_LIMIT, PAGE_SIZE, collectCategory, readFavorites } from './peer-favorites-common.mjs';
import { nameOf } from './data-common.mjs';

/** The default request budget: enough pages for the page's limit of favourites. */
export const DEFAULT_MAX_PAGES = FAVORITES_LIMIT / PAGE_SIZE;

export const options = { ...LIST_OPTIONS, 'main-cate': { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin peer-favorites — 同行参考 › 我的收藏: the peer shops the shop has bookmarked, biggest 30-day settled amount first (read only)

  --main-cate <id>     the page's main-category id, or "all" for every category (default: the shop's own category as the tab's own category
                       lookup names it — one extra request; when it names none, every category)
${pagingHelp({ pageSize: PAGE_SIZE, maxPages: DEFAULT_MAX_PAGES })}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows: the 同行店铺 columns (see "buyin peer-shops --help": secShopId, the platform's opaque token for the shop; name; mainCate; isFlagShip; sale30d and
saleSettle30d bands in yuan; authorNum; promotionNum; collectStatus) plus favorited (collect_status 1, which is what the page writes after a 收藏店铺). The
read ends when the platform says has_more false; --max-pages defaults to ${DEFAULT_MAX_PAGES} (the page's limit is ${FAVORITES_LIMIT} favourites). secShopId is what
"buyin peer-favorite-set" takes; whether the platform gives a shop the same token in every answer is not established.
EVIDENCE: grade B — the tab was never captured; its request is the page's own code, and its rows are read as the page reads them, with the same function and
card as the captured 同行店铺 tab (whose shape and checks are used). An empty result means "this category has no favourite shop". Not verified: every real
answer of this tab, paging past the first page, other sort orders, and the HTTP form (its sibling list was refused without the page's signature).
`;

/** A favourite as projected: peer-shops' row plus whether its collect_status says it is a favourite. */
export function favoriteRow(r) {
    return { ...peerRow(r), favorited: nameOf(COLLECT_STATUS, r.collect_status) === null ? null : r.collect_status === 1 };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    // --- usage checks: everything is decided before any transport exists ---
    const main = opts['main-cate'];
    if (main !== undefined && main !== 'all' && !/^\d+$/.test(main)) throw usageError(`--main-cate must be a category id (digits) or "all" (got "${String(main).slice(0, 40)}")`);
    const paging = pagingOptions(opts, { pageSize: PAGE_SIZE, maxPages: DEFAULT_MAX_PAGES });
    const t = await makeTransport(site, opts, ctx);
    try {
        let mainCate;
        if (main === undefined) {
            const own = await collectCategory(t);
            mainCate = own === null ? { value: '', source: 'none (the lookup names no own category: all categories)' } : { value: own, source: 'shop category (the tab\'s lookup, scene Collect)' };
        } else {
            mainCate = { value: main === 'all' ? '' : main, source: 'option' };
        }
        const list = await readFavorites(t, { mainCate: mainCate.value, ...paging, project: opts.raw ? null : favoriteRow });
        return {
            result: {
                site: site.id, command: 'peer-favorites', tab: '我的收藏', mainCate, sort: { field: 'sale_settle', type: 1, order: 'descending' },
                evidence: 'B (page code; rows read with the captured 同行店铺 shape)', ...list,
            },
        };
    } finally {
        t.close();
    }
}
