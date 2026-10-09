// The three sources of `dy overview products`: which single command each one is, with which options it is run, and how its answer is described in the header.
//
// A source is READ BY THE SINGLE COMMAND ITSELF — its `run`, on a transport this command prepared (their third argument) — so the requests, the paging, the checks of the
// answers and the projection of the rows are the single command's own, not copies of them, and a source's rows are exactly the rows the single command prints. What this
// module adds is only the options the overview runs them with (the measured page sizes, a page cap that keeps the whole list in reach) and the words of the header.

import { SITES } from '../../sites.mjs';
import { MAX_CONCURRENCY as READER_MAX_CONCURRENCY } from '../../paging.mjs';
import * as compassProductList from '../compass/product-list.mjs';
import { ALL_CONCURRENCY as COMPASS_ALL_CONCURRENCY, CEILING_PAGES as COMPASS_CEILING_PAGES, WINDOWS } from '../compass/product-list.mjs';
import * as fxgProductsTab from '../fxg/products-tab.mjs';
import { MAX_CONCURRENCY as FXG_MAX_CONCURRENCY } from '../fxg/products-tab.mjs';
import * as planProductCandidates from '../qianchuan/plan-product-candidates.mjs';
import { MAX_CONCURRENCY as QIANCHUAN_MAX_CONCURRENCY } from '../qianchuan/plan-product-candidates.mjs';

/** The page size of the 抖店 list: 100 answered 100 rows (2026-10-09, read only); more was not asked. */
export const FXG_PAGE_SIZE = 100;
/** The page size of the 千川 picker: 50 answered 50 rows (2026-10-09, read only); 100 and 200 were refused. */
export const QIANCHUAN_PAGE_SIZE = 50;
/** The 罗盘 list answers 10 rows a page and no more (20, 50, 100 and 200 are refused, 2026-10-09). */
export const COMPASS_PAGE_SIZE = 10;
/**
 * The most pages of the 抖店 list and of the picker one run reads: 10,000 and 5,000 products. A list that is longer is reported as incomplete (page-cap), not cut silently.
 * The 罗盘 list is read up to its single command's own ceiling.
 */
export const FXG_MAX_PAGES = 100;
export const QIANCHUAN_MAX_PAGES = 100;
export const COMPASS_MAX_PAGES = COMPASS_CEILING_PAGES;

export const DEFAULT_WINDOW = '7d';
/** The windows the 罗盘 list is read for: the single command's own table. */
export const WINDOW_KINDS = Object.freeze(Object.keys(WINDOWS));
export { WINDOWS };

/**
 * Why a listing read by readList is not complete, from its result ({ total, returned, complete, pages, duplicateIds?, totalExceeded? }) and the page cap it was read with.
 * Each reason { reason, …, message }; none when it is complete. The single commands for the 抖店 list and the picker say `complete: false` and these two lists;
 * the 罗盘 command gives its own reasons.
 */
export function listReasons(result, { maxPages }) {
    const out = [];
    const add = (r, message) => out.push({ ...r, message });
    if (Array.isArray(result.duplicateIds) && result.duplicateIds.length > 0) {
        const ids = [...new Set(result.duplicateIds)];
        add({ reason: 'duplicate-ids', ids }, `${ids.length} product id(s) came back on more than one row: the listing moved while it was read, and rows may be missing`);
    }
    if (result.totalExceeded) {
        add({ reason: 'total-exceeded', ...result.totalExceeded }, `more rows (${result.totalExceeded.returned}) than the platform's total (${result.totalExceeded.reported})`);
    }
    if (result.complete !== true && Number.isSafeInteger(result.total) && result.returned < result.total) {
        if (result.pages >= maxPages) {
            add({ reason: 'page-cap', pages: result.pages, cap: maxPages }, `the read stopped at its cap of ${maxPages} pages with ${result.returned} of ${result.total} rows`);
        } else {
            add({ reason: 'short-read', pages: result.pages, returned: result.returned, total: result.total }, `the pages ended with ${result.returned} of ${result.total} rows`);
        }
    }
    if (result.complete !== true && out.length === 0) {
        add({ reason: 'unexplained', returned: result.returned, total: result.total ?? null }, `${result.returned} rows of a total of ${result.total ?? 'unknown'}`);
    }
    return out;
}

const pick = (object, names) => Object.fromEntries(names.filter((n) => object[n] !== undefined).map((n) => [n, object[n]]));

/**
 * A reason of the 罗盘 command as this command says it. The command's `ceiling` message tells the reader to narrow the list with filters (--category, --tab …) — options this command does not
 * have — so here it points to the command that has them; every other reason is the command's own, unchanged.
 */
function compassReason(reason) {
    if (reason.reason !== 'ceiling') return reason;
    return {
        ...reason,
        message: `stopped at the ceiling of ${reason.ceiling} pages a run reads; this command has no filter to narrow the list: read it with \`compass product-list\` and its --category, --keyword, --sale-type, --content-type or --tab`,
    };
}

/**
 * The sources, in the order of the rows' keys. Each:
 *   id, name, site, module  the source, the single command ("fxg products-tab": the name its HTTP form is looked up by), its site and its module (its `run`)
 *   command(plan)           the single command as the header names it: the command and the options this run gives it (never the 抖音号: an account's id stays off the output)
 *   args(plan)              the options object the single command is run with (what the CLI's parser would hand it)
 *   concurrency             { option, max, fallback, onHttp? }: the overview's own option for the requests in flight, its limits and its default (`onHttp`: the default over HTTP when it is not the same —
 *                           the 罗盘 list's 4 was measured on the page transport only)
 *   reasons(result)         why the read is not complete (the single command's own list, or listReasons)
 *   detail(result)          what the header keeps of the single command's answer besides the counts
 * `plan` is { window, aweme, aavid, concurrency: { fxg, compass, qianchuan } }.
 */
export const SOURCES = Object.freeze({
    fxg: {
        id: 'fxg', name: 'fxg products-tab', site: SITES.fxg, module: fxgProductsTab,
        command: () => `fxg products-tab --tab all --page-size ${FXG_PAGE_SIZE}`,
        args: (plan) => ({ tab: 'all', 'page-size': String(FXG_PAGE_SIZE), 'max-pages': String(FXG_MAX_PAGES), concurrency: String(plan.concurrency.fxg) }),
        concurrency: { option: 'fxg-concurrency', max: FXG_MAX_CONCURRENCY, fallback: 1 },
        reasons: (result) => listReasons(result, { maxPages: FXG_MAX_PAGES }),
        detail: (result) => pick(result, ['tab', 'tabLabel']),
    },
    compass: {
        id: 'compass', name: 'compass product-list', site: SITES.compass, module: compassProductList,
        command: (plan) => `compass product-list --all --window ${plan.window}`,
        args: (plan) => ({ all: true, window: plan.window, concurrency: String(plan.concurrency.compass) }),
        concurrency: { option: 'compass-concurrency', max: READER_MAX_CONCURRENCY, fallback: COMPASS_ALL_CONCURRENCY, onHttp: 1 },
        reasons: (result) => (Array.isArray(result.incomplete) ? result.incomplete.map(compassReason) : []),
        detail: (result) => pick(result, ['thresholds']),
    },
    qianchuan: {
        id: 'qianchuan', name: 'qianchuan plan-product-candidates', site: SITES.qianchuan, module: planProductCandidates,
        command: () => `qianchuan plan-product-candidates --include-delivered --page-size ${QIANCHUAN_PAGE_SIZE} --aweme <given>`,
        args: (plan) => ({
            aweme: plan.aweme, 'include-delivered': true, 'page-size': String(QIANCHUAN_PAGE_SIZE), 'max-pages': String(QIANCHUAN_MAX_PAGES),
            concurrency: String(plan.concurrency.qianchuan), ...(plan.aavid === undefined ? {} : { aavid: plan.aavid }),
        }),
        concurrency: { option: 'qianchuan-concurrency', max: QIANCHUAN_MAX_CONCURRENCY, fallback: 1 },
        reasons: (result) => listReasons(result, { maxPages: QIANCHUAN_MAX_PAGES }),
        detail: (result) => pick(result, ['aweme', 'summary', 'caveats']),
    },
});
