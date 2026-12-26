// Shared rules for reading a paged listing. Started from the Taobao-side tool layer (campaign-engineering
// opencli-alimama/clis/alimama/lib/paging.js), rewritten for page-number paging (page_no / pageNo / pageIndex).
//
//   1. A listing that reports no total is not "0 rows": Number(null) and Number('') are both 0.
//   2. A platform that ignores the page parameter answers page one again; a page that opens with the same
//      first row as an earlier page is refused rather than read twice.
//   3. A short page does not end the read while the answer's own total says more rows exist.
//
// And "complete" is claimed only when the read shows nothing that could hide rows (2026-09-28 review):
//   - with a total: exactly `total` rows were read, no page before the last was short, no page was empty
//     early, the total did not change between pages, and no row key repeated;
//   - without a total: the read ended on a short or empty page and no row key repeated.
// Anything else is reported in `problems` and `complete` is false. Rows are returned as read.

import { XhsError } from './errors.mjs';

/** The row total a listing reported, or null when it reported none that can bound a read. */
export function reportedTotal(value) {
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
    if (typeof value === 'string') {
        const text = value.trim();
        if (!/^\d+$/.test(text)) return null;
        const n = Number(text);
        return Number.isSafeInteger(n) ? n : null;
    }
    return null;
}

export function pageKey(list) {
    return Array.isArray(list) && list.length > 0 ? JSON.stringify(list[0]) : null;
}

/**
 * Every row of a page-number listing. `readPage(pageNumber)` sends one request and answers { list, total }.
 * `rowKey(row)` (optional) names a row, to catch rows that repeat across pages (a listing that shifted while
 * it was being read).
 *
 * @returns {{ rows, total, complete, pages, stop, problems: string[], duplicates: number }}
 *   stop: 'total-reached' | 'short-page' | 'empty-page' | 'page-cap'
 */
export async function readNumberedPages({ name, pageSize, maxPages, readPage, firstPage = 1, rowKey = null }) {
    const rows = [];
    const seen = new Map();
    const keys = new Set();
    const problems = [];
    let duplicates = 0;
    let total = null;
    let stop = 'page-cap';
    let pages = 0;
    let shortBefore = null;
    for (let n = 0; n < maxPages; n += 1) {
        const pageNumber = firstPage + n;
        const { list: raw, total: count } = await readPage(pageNumber);
        const list = Array.isArray(raw) ? raw : [];
        pages += 1;
        const key = pageKey(list);
        if (key !== null && seen.has(key)) {
            throw new XhsError('SCHEMA_MISMATCH',
                `${name} page ${pageNumber} opens with the same first row as page ${seen.get(key)}; the page parameter is not being honoured`,
                { hint: 'Reading on would repeat rows. Nothing was returned.' });
        }
        if (key !== null) seen.set(key, pageNumber);

        const reported = reportedTotal(count);
        if (reported !== null) {
            if (total !== null && reported !== total) problems.push(`the reported total changed from ${total} to ${reported} at page ${pageNumber}`);
            total = reported;
        }
        if (shortBefore !== null && list.length > 0) {
            problems.push(`page ${shortBefore} was short (fewer than ${pageSize} rows) but later pages had rows; rows may be missing between them`);
            shortBefore = null;
        }
        for (const row of list) {
            if (rowKey) {
                const k = rowKey(row);
                if (k !== undefined && k !== null) {
                    if (keys.has(String(k))) duplicates += 1;
                    keys.add(String(k));
                }
            }
            rows.push(row);
        }

        if (list.length === 0) {
            stop = 'empty-page';
            if (total !== null && rows.length < total) problems.push(`page ${pageNumber} was empty after ${rows.length} of the reported ${total} rows`);
            break;
        }
        if (total !== null && rows.length >= total) {
            stop = 'total-reached';
            break;
        }
        if (list.length < pageSize) {
            if (total === null) {
                stop = 'short-page';
                break;
            }
            shortBefore = pageNumber; // more rows are reported: keep reading, but remember the gap risk
        }
    }
    if (duplicates > 0) problems.push(`${duplicates} row(s) repeated across pages; the listing may have shifted while it was read`);
    if (total !== null && rows.length > total) problems.push(`read ${rows.length} rows, more than the reported ${total}`);
    if (shortBefore !== null && stop === 'page-cap') problems.push(`page ${shortBefore} was short while more rows were reported`);
    const complete = problems.length === 0 && (total !== null ? rows.length === total : stop === 'short-page' || stop === 'empty-page');
    return { rows, total, complete, pages, stop, problems, duplicates };
}
