// Helpers shared by the 百应 part-B commands (找达人 / 榜单 / 同行 / 机构 / 达人库 / 样品): a listing's paging defaults,
// the page's (status, low, high) range triple, small projection functions and the reader for `has_more` listings.
// This file is a helper module, not a command: it has no `run` and is not registered in SITE_COMMANDS.
//
// Range triple (百应 front-end util, captured bundle 2026-09-28, peer-reference / daren-square pages): 销售额 / 结算额 /
// GPM style numbers come as { status, low, high }. status enum in the page code: NORMAL 0, UNAUTHORIZED 1 (the creator
// has not authorised showing it; the page prints 「达人未授权」), NODATA 2 (the page prints "-"). With NORMAL the page's
// money formatter prints "0-500" for low = high = 0, "¥<low>+" (open ended) for high = 0 and low > 0, else "¥<low>-<high>";
// the formatter divides by 1e4 / 1e8 for 万 / 亿 and puts ¥ in front, so a money band is in yuan. GPM bands use another
// formatter of the same file; their unit is not established. Values are passed on as sent, never turned into a number
// the platform did not send.

import { DyError } from '../../errors.mjs';
import { LIST_OUTPUT, LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { listOptions } from '../../read.mjs';

export const BAND_STATUS = Object.freeze({ 0: 'NORMAL', 1: 'UNAUTHORIZED', 2: 'NODATA' });

/** A changed answer: the shape this command was built on is not the shape that came back (SCHEMA_MISMATCH, exit 1). */
export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/**
 * Paging options with this module's own defaults. Lists that are big public boards (a ranking, all peer shops, all
 * institutions) default to a few pages so that a bare command stays a handful of requests; --max-pages raises it.
 * --page-size is capped at the size the page itself sends: larger sizes were not tried against the platform.
 */
export function pagingOptions(opts, { pageSize, maxPageSize = pageSize, maxPages }) {
    return listOptions({ ...opts, 'max-pages': opts['max-pages'] ?? String(maxPages) }, { defaultPageSize: pageSize, maxPageSize });
}

/** The paging option lines of a list command's help, with this module's own defaults (LIST_HELP says 50 pages). */
export const pagingHelp = ({ pageSize, maxPages }) => `  --page-size <n>      rows per request (default ${pageSize}, at most ${pageSize}: what the page sends)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default ${maxPages})
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}`;

/**
 * A guard for "the page parameter is not being honoured": call it with each page's rows; a page that opens with the same
 * row (by `keyOf`, a key that is the same in every answer) as an earlier page throws SCHEMA_MISMATCH. The rows' opaque
 * tokens are not usable as `keyOf`: 百应 gave the same creator a different uid in different answers (seen in captured
 * answers), and sec_shop_id looks like the same kind of token (not checked), so a repeated page would not look repeated
 * by them.
 */
export function repeatGuard(name, keyOf) {
    const firstKeys = new Map();
    return (pageNumber, list) => {
        if (list.length === 0) return;
        const k = String(keyOf(list[0]));
        if (firstKeys.has(k)) {
            throw new DyError('SCHEMA_MISMATCH',
                `${name} page ${pageNumber} opens with the same first row as page ${firstKeys.get(k)}; the page parameter is not being honoured`,
                { hint: 'Reading on would repeat rows. Nothing was returned.' });
        }
        firstKeys.set(k, pageNumber);
    };
}

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/**
 * The key fields of every row have the kind the captures show: 'string' (a non-empty text: the platform's opaque tokens and its
 * 19-digit ids — strings, because a JSON number that long would have lost digits in JSON.parse) or 'int' (a whole number: the
 * rank of a board row). A list, an object, or a number where a text was seen is a changed shape, not a value to pass on: it
 * would be printed as it is, and String() of it would make every row a duplicate. The message names the kind, never the value.
 */
export function keyKinds(list, what, kinds) {
    list.forEach((row, i) => {
        for (const [field, kind] of Object.entries(kinds)) {
            const v = row[field];
            const ok = kind === 'string' ? typeof v === 'string' && v !== '' : Number.isSafeInteger(v) && v >= 0;
            if (!ok) throw mismatch(what, `row ${i} has "${field}" as ${kindOf(v)}, not ${kind === 'string' ? 'a text' : 'a whole number'}`);
        }
    });
}

/**
 * A total the answer contradicts. The page-numbered reads below (board, plaza, 达人库, sample orders) stop at the platform's total
 * and then call the read complete; a page that holds more rows than the total it reports would end the read at once and
 * still say "complete". Nothing is concluded from such an answer. (Feeds whose total is only reported, never used to stop or to
 * decide completeness, do not call this.)
 */
export function totalCoversRows(what, list, total) {
    if (total !== null && list.length > total) throw mismatch(what, `the answer holds ${list.length} rows but reports a total of ${total}`);
}

// Projection helpers: a missing value is null, a real 0 / false / "" stays as it is.
export const str = (v) => (typeof v === 'string' ? v : null);
export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const bool = (v) => (typeof v === 'boolean' ? v : null);
export const arr = (v) => (Array.isArray(v) ? v : null);

/**
 * The page's { status, low, high } triple read from `obj` under the given key names, as
 * { status, statusName, low, high }; null when the object carries none of the three (a missing value stays missing).
 */
export function band(obj, statusKey, lowKey, highKey) {
    if (!obj || typeof obj !== 'object') return null;
    const status = num(obj[statusKey]);
    const low = num(obj[lowKey]);
    const high = num(obj[highKey]);
    if (status === null && low === null && high === null) return null;
    return { status, statusName: status === null ? null : (BAND_STATUS[status] ?? null), low, high };
}

/**
 * Read a page-numbered listing whose answers carry `has_more`. `readPage(pageNumber, pageSize)` sends one request and
 * answers { list, hasMore, total } (total: the platform's own count or null). The read ends when an answer says
 * has_more false; a page shorter than pageSize does not end it (a captured peer-shop page held fewer rows than the
 * page size while has_more was true). The result has the keys the numbered listings have: total, returned, complete, pages, rows
 * (+ duplicateIds). complete is true only when the last answer said has_more false, no id came twice and nothing was cut
 * by --limit; the platform's total is reported as it is and never decides completeness. `rowKey` must be the same in every
 * answer for the same row (see repeatGuard).
 */
export async function readHasMorePages({ name, pageSize, limit, maxPages, firstPage = 1, readPage, rowKey, project = null, listing = null, [LIST_OUTPUT]: output = null }) {
    // `--format ndjson` (list-output.mjs, as in readList): each page's rows are written as soon as the page has passed the guard below
    const stream = output ? output.begin({ name, listing, firstPage, limit, project }) : null;
    const rows = [];
    const ids = new Set();
    const duplicates = [];
    const guard = repeatGuard(name, rowKey);
    let total = null;
    let hasMore = null;
    let stopped = null;
    let pages = 0;
    for (let n = 0; n < maxPages; n += 1) {
        const pageNumber = firstPage + n;
        const answer = await readPage(pageNumber, pageSize);
        pages += 1;
        guard(pageNumber, answer.list);
        for (const row of answer.list) {
            const k = String(rowKey(row));
            if (ids.has(k)) duplicates.push(k);
            ids.add(k);
            rows.push(row);
        }
        await stream?.page(pageNumber, answer.list);
        total = answer.total;
        hasMore = answer.hasMore;
        if (!hasMore) break;
        if (answer.list.length === 0) {
            // has_more true with no rows: the answer contradicts itself. Keep what was read, say why the read stopped.
            stopped = `page ${pageNumber} was empty although the platform said there is more`;
            break;
        }
        if (limit && rows.length >= limit) break;
    }
    const kept = limit ? rows.slice(0, limit) : rows;
    return {
        total, returned: kept.length,
        complete: hasMore === false && duplicates.length === 0 && kept.length === rows.length,
        pages,
        ...(duplicates.length ? { duplicateIds: duplicates } : {}),
        ...(stopped ? { stopped } : {}),
        rows: stream ? stream.finish(kept.length) : project ? kept.map(project) : kept,
    };
}

/**
 * The result keys of a single-request feed (one batch, no way to ask for the next). complete is true only when the platform
 * itself said has_more false (`hasMore` null = it said nothing) and nothing was cut by --limit or repeated.
 */
export function batchResult({ rows, total, hasMore, limit, raw, project, rowId }) {
    const kept = limit ? rows.slice(0, limit) : rows;
    const seen = new Set();
    const duplicates = [];
    for (const r of rows) {
        const k = String(rowId(r));
        if (seen.has(k)) duplicates.push(k);
        seen.add(k);
    }
    return {
        total, hasMore, returned: kept.length, complete: hasMore === false && kept.length === rows.length && duplicates.length === 0, pages: 1,
        ...(duplicates.length ? { duplicateIds: duplicates } : {}),
        rows: raw ? kept : kept.map(project),
    };
}
