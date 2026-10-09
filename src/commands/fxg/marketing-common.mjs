// Shared pieces of the 抖店 营销 (marketing) read commands, `dy fxg marketing-*`: the query constants the marketing pages
// send, paging defaults, one answer-shape helper and the reader of listings that were only ever seen empty. This file is a
// helper, not a command.
//
// The marketing pages (/ffa/marketing/home, /ffa/marketing/tools/moneyoff, /ffa/marketing/coupon/home,
// /ffa/marketing/tools/limitsales; captured 2026-09-28) call /marketing/... endpoints with the query
// `_bid=ecom_market_shop&appid=1` (and `from_platform=pc` on most). The page SDK adds a_bogus / verifyFp / fp, and the page's
// request code adds the timestamp parameters `_` and `s`; none of those is sent here. The page also sends a request header
// X-Price-Warning-UUID (added by page code); it is not sent here, and whether an HTTP run needs it is not known.
// Five of the six endpoints answer { code, msg, st, data } (product_activity_list also has a top-level `total`);
// query_promotion_data answers { code, msg, data } — no `st`. Code 0 = success. Money and counts a shop-level answer carries are
// the operator's own; nothing in this repository holds a real value of them.

import { DyError } from '../../errors.mjs';
import { listOptions, objectField, totalField } from '../../read.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';

export const MARKET_BID = 'ecom_market_shop';
export const MARKET_APPID = '1';
export const FROM_PLATFORM = 'pc';

/** SCHEMA_MISMATCH in the words read.mjs uses, for the checks its helpers do not cover. */
export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/** A URL or path field the platform sends as "" when there is none, as null; anything else as it came. */
export const linkOrNull = (v) => (v === '' || v === undefined ? null : v);

export const listOrNull = (v, fn = (x) => x) => (Array.isArray(v) ? v.map(fn) : null);

/**
 * Paging for a marketing list: the page's own page size is the default and the maximum (nothing larger was ever sent, and a
 * platform that clamps a bigger size while counting pages in the requested size would skip rows). Without --limit or
 * --max-pages a run stops after 5 requests; an explicit --limit lifts that to what it needs (at most 50 requests).
 */
export const MARKET_DEFAULT_PAGES = 5;

export function marketPaging(opts, { pageSize }) {
    const maxPages = opts['max-pages'] ?? (opts.limit !== undefined ? '50' : String(MARKET_DEFAULT_PAGES));
    return listOptions({ ...opts, 'max-pages': maxPages }, { defaultPageSize: pageSize, maxPageSize: pageSize });
}

export const marketPagingHelp = (pageSize) => `  --page-size <n>      rows per request (default and maximum ${pageSize}: the page's own size; larger sizes were never tried)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default ${MARKET_DEFAULT_PAGES}; with --limit as many as it needs, at most 50)
  --raw                accepted; the rows are always the platform's own (no non-empty row has been seen, so nothing is projected)
${LIST_OUTPUT_HELP}`;

/**
 * The answer of a listing that has only ever been seen empty and then carries nothing but counts: { code, msg, st,
 * data: { total[, page, size] } } — no list field at all. `total` must be a count; `page` and `size`, when present, numbers.
 * A non-empty list in `data` beside `total: 0` contradicts the answer and is SCHEMA_MISMATCH. What a non-empty answer's rows
 * look like has not been seen, so with total > 0 no rows are read: `rows` is null (not []), the platform's own `data` is
 * still reachable with --raw.
 */
export function countedAnswer(json, what) {
    const data = objectField(json, 'data', what);
    const total = totalField(data, 'total', what);
    for (const f of ['page', 'size']) {
        if (data[f] !== undefined && !Number.isFinite(data[f])) throw mismatch(what, `"${f}" is not a number`);
    }
    const lists = Object.entries(data).filter(([, v]) => Array.isArray(v));
    if (total === 0 && lists.some(([, v]) => v.length > 0)) {
        throw mismatch(what, `"total" is 0 but "${lists.find(([, v]) => v.length > 0)[0]}" carries rows`);
    }
    return { total, data };
}

/**
 * The result fields of a counted answer: total 0 is an empty, complete listing for this request, with `emptyNote` saying what
 * that does not prove (only this empty answer was ever seen, so what the request selects is not established — a result read
 * on its own must not turn into "the shop has none"); a positive total is known but not listed.
 */
export function countedResult(total, emptyNote) {
    return total === 0
        ? { total, returned: 0, complete: true, rows: [], note: emptyNote }
        : {
            total, returned: null, complete: false, rows: null,
            note: `the platform reports ${total} row${total === 1 ? '' : 's'}, but this command has only ever seen an empty answer, so it does not know the row list's shape and lists nothing (rows is null, not []); --raw returns the platform's answer as it is`,
        };
}
