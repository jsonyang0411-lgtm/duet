// Shared rules for reading a paged listing. Same rules as the Taobao-side tool layer
// (campaign-engineering opencli-alimama/clis/alimama/lib/paging.js), rewritten for page-number paging,
// which most Douyin-family listings use (page / page_size, or page + size).
//
//   1. A listing that reports no total is not "0 rows": Number(null) and Number('') are both 0.
//   2. A platform that ignores the page parameter answers page one again; a page that opens with the same
//      first row as an earlier page is refused rather than read twice.
//   3. A short page does not end the read while the answer's own total says more rows exist.
//   4. Pages may be read a few at a time (`concurrency`), and the read is the same read: the pages go through rules
//      1 to 3 and 5 in PAGE order, one by one, exactly as when they are read one after another (see readConcurrently).
//   5. OPT-IN (`confirmEnd`, off by default): a FULL page is not the proven end of a read. By default the rows reaching the answer's own total end the read, on a full page too — about sixty tests pin that
//      (a total that is a whole number of pages "ends without an extra request"), and for a list whose total is right it is the cheapest read. With `confirmEnd` a SHORT or an empty page ends the read once the
//      rows reach the total, a full page does not: one more page is asked. The plan tables of 千川 read that way: the platform's total lags behind its rows after a recent write (the 乘方 table: 73 rows
//      against a total of 72, and 201 against 200), and a total that is exactly a multiple of the page size ended the read on a full page with the rows behind it never asked for — the last row cut off, and
//      a comparison of two reads then called that plan deleted (the colleague's finding of 2026-10-16, docs/VALIDATION.md section 64). An empty page confirms the total; rows on it show the total was late
//      (readList: more rows than the total is not a complete read, but the last row is in it). The extra page counts against `maxPages` like any other: a read that needs it and has none left is not complete.

import { DyError, urgencyOf } from './errors.mjs';

/** The most page requests one read may have in flight: the reader refuses more (a command allows fewer; see its --concurrency). */
export const MAX_CONCURRENCY = 8;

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

export function lastPage({ list, pageSize, readSoFar, total, confirmEnd = false }) {
    if (!Array.isArray(list) || list.length === 0) return true;
    // (rule 5, with `confirmEnd`: the rows reaching the total end the read only on a page that is not full; a page size that is not a number of at least 1 has no full page, so such a listing ends as it did)
    if (total !== null) return readSoFar >= total && !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);
    return list.length < pageSize;
}

/**
 * Whether a page was part of a read, from the read's result: pages firstPage … firstPage + pages - 1. With concurrent reading a page can be
 * asked for and still not be one the read needed (it came after the answer that ended it); a caller that keeps a note of its own for each
 * page it reads keeps only the notes of the pages that were taken.
 */
export function pageWasTaken(page, { firstPage = 1, pages }) {
    return Number.isInteger(page) && page >= firstPage && page < firstPage + pages;
}

/**
 * The in-order part of a read: the rows so far, the latest total, the first rows seen. `take(pageNumber, answer)` puts one page through rules 1 to 3
 * and says whether the read ends with it. Both ways of reading — one page after another and a few at a time — feed their pages through it in page
 * order, so the rules exist once.
 */
function makeBook({ name, pageSize, confirmEnd = false }) {
    const rows = [];
    const seen = new Map();
    let total = null;
    let confirming = false; // `confirmEnd`: the last page was a FULL one that brought the rows to the total, so the page that comes next only confirms the end
    return {
        rows,
        get total() { return total; },
        take(pageNumber, answer) {
            const { list, total: count } = answer;
            if (!Array.isArray(list)) {
                // The page reader checks the answer's shape; a non-list here is a changed answer, not an empty page.
                throw new DyError('SCHEMA_MISMATCH', `${name} page ${pageNumber} has no row list`,
                    { hint: 'Nothing was returned: an answer without its list is not an empty listing.' });
            }
            const key = pageKey(list);
            if (key !== null && seen.has(key)) {
                // (rule 2 refuses a page that repeats an earlier one — except the page that only CONFIRMS an end: a platform that answers a page beyond its last with a page it has already given has no more rows to give,
                // so the read ends with the rows it has; the repeated rows are not kept and not handed on — the page's list is emptied — and it is no error. Anywhere else a repeated page is still refused.)
                if (confirming) { answer.list = []; confirming = false; return true; }
                throw new DyError('SCHEMA_MISMATCH',
                    `${name} page ${pageNumber} opens with the same first row as page ${seen.get(key)}; the page parameter is not being honoured`,
                    { hint: 'Reading on would repeat rows. Nothing was returned.' });
            }
            if (key !== null) seen.set(key, pageNumber);
            rows.push(...list);
            const reported = reportedTotal(count);
            if (reported !== null) total = reported;
            const done = lastPage({ list, pageSize, readSoFar: rows.length, total, confirmEnd });
            confirming = confirmEnd && !done && total !== null && rows.length >= total; // not done although the total is reached: only the full-page rule keeps the read going
            return done;
        },
    };
}

/**
 * Every row of a page-number listing. `readPage(pageNumber)` sends one request and answers { list, total }.
 * Pages are numbered from `firstPage` (1 by default; some Douyin listings count from 0).
 *
 * `onPage({ pageNumber, list })` (optional) is called once for each page the pager accepts — after the checks above, so a page it refuses is never handed on — with the page's
 * rows as the reader returned them, an empty page included. It is how `--format ndjson` writes the rows of a page as soon as the page is in (list-output.mjs). It is called in
 * page order, one page after another, ALSO when pages are read a few at a time (see readConcurrently): the call for a page is made only after the call for the page before it has
 * settled, and a page that came after the one that ended the read — one that is dropped — is never handed on. What it returns is awaited before the next page is asked for (the
 * stream of `--format ndjson` settles when the lines have left the process, so a slow reader of stdout holds the read back), and what it throws — or rejects with — ends the read.
 *
 * `concurrency` (1 by default: one request after another, exactly the reading this module always did) is the most page requests in flight
 * at once, 1 to MAX_CONCURRENCY. With more than 1 the first page is read alone — its total says how many pages there are — and the others
 * follow a few at a time; see readConcurrently for what stays the same (the result) and what does not (how many requests may be sent).
 *
 * `confirmEnd` (false by default) is rule 5 above: a full page whose rows reach the total is not the end, one more page is asked.
 *
 * `onHalt` (none by default) is called once, synchronously, as soon as a read that has pages in flight a few at a time has failed — a request failed, or the book refused a page, or
 * `onPage` refused one — and before the requests still in flight are waited for. The reader cannot take back a request it started; a transport that queues the requests it was given
 * (the HTTP transport paces them) can be told here to send no more of them (HttpTransport.halt). Only the concurrent reading calls it: the first page is read alone, and one request
 * after another has nothing queued behind a request. What it throws, or the promise it returns is refused with, is ignored: it is a courtesy and changes nothing about the read.
 *
 * @returns {{ rows: any[], total: number|null, complete: boolean, pages: number }}
 *   complete is false when the page cap ended the read.
 */
export async function readNumberedPages({ name, pageSize, maxPages, readPage, firstPage = 1, concurrency = 1, onHalt = null, onPage = null, confirmEnd = false }) {
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) {
        throw new TypeError(`concurrency must be a whole number from 1 to ${MAX_CONCURRENCY} (got ${String(concurrency)})`);
    }
    const book = makeBook({ name, pageSize, confirmEnd });
    if (concurrency > 1 && maxPages > 1) return readConcurrently({ book, pageSize, maxPages, readPage, firstPage, concurrency, onHalt, onPage });
    for (let n = 0; n < maxPages; n += 1) {
        const pageNumber = firstPage + n;
        const answer = await readPage(pageNumber);
        const done = book.take(pageNumber, answer); // throws when the book refuses the page: a refused page is never handed on
        if (onPage) await onPage({ pageNumber, list: answer.list }); // an accepted page, in page order
        if (done) return { rows: book.rows, total: book.total, complete: true, pages: n + 1 };
    }
    return { rows: book.rows, total: book.total, complete: false, pages: maxPages };
}

/**
 * The same read with up to `concurrency` page requests in flight.
 *
 * THE RULE. The result is the one the one-after-another read gives for the same answers, because the answers are used the same way: the pages
 * go through the book (rules 1 to 3) strictly in page order, whatever order they arrive in, and the read ends where the one-after-another read
 * would have ended it — a page that ends the read, a page the book refuses, or the cap of `maxPages` pages. Pages that arrived after that
 * point are not used. So a concurrent read can only be complete where the one-after-another read is, and a duplicate id, a short or an empty page,
 * an overfull page, a total that changes, the page cap — everything the callers judge from the rows, the total and `pages` — comes out the same.
 *
 * WHICH REQUESTS. Page `firstPage` is read alone. Then pages are started in page order, never more than `concurrency` unfinished at a time,
 * and only while the total reported by the pages taken so far says the read still needs them (pages up to ceil(total / pageSize)); a
 * listing that reports no total is read one page at a time, as before. A page the book would still ask for beyond that — pages that came
 * short, so the rows have not reached the total — is asked for only when every page before it has been taken. READ-AHEAD: a page is
 * started only while it lies less than 2 x `concurrency` pages beyond the page the book is waiting for, so one slow page cannot let the read run
 * far ahead of it. When the read ends early (an empty page, an overfull one, a changed total, a refused page) the pages already asked for
 * beyond that point are a waste of at most 2 x `concurrency` - 1 requests, and their rows are dropped.
 *
 * FAILURES. A request that fails (the error readPage throws: a wall, a login answer, a platform error, a changed answer) is not
 * retried. From that moment no new request is started, `onHalt` is called (a request of this read that waits in its transport's own queue need not be sent either), the ones
 * in flight are waited for (they cannot be called back), and the pages that did arrive in order are still put through the book. The error thrown is the MOST URGENT of the
 * failures — a page the book refused counts as failed — in the order the whole project ends a run in: a wall (76), then another login than expected (79), then a login that is
 * gone (77), then the rest (urgencyOf); a wall on page 6 is not hidden behind a plain failure on page 4, because whoever meets a wall must stop asking the platform and has to be told.
 * Of equal urgency it is the LOWEST page's, which is the error the one-after-another read would have met first. A failure of a page that turns out not to be needed (it came after
 * the page that ended the read) is still a failure of this run: its rows were never going to be used, but the platform's answer was not a good one and the run says so
 * instead of hiding it.
 *
 * `onPage`. Each page the book takes is handed to it in page order and ONE AT A TIME: the pages that arrived wait for the call before to settle, and while a call is pending nothing
 * new is started (a slow reader of stdout holds the pool back; the requests already in flight are waited for and their answers kept, so the read-ahead window above is what bounds
 * the memory). What `onPage` throws, or rejects with — a refused write: the reader of stdout has gone, the file cannot be written, a signal ended the output — is the failure of that
 * page, exactly as a page the book refused: nothing new is started, `onHalt` is called, the requests in flight are waited for, and nothing more is handed on.
 */
async function readConcurrently({ book, pageSize, maxPages, readPage, firstPage, concurrency, onHalt, onPage }) {
    const lastAllowed = firstPage + maxPages - 1;
    // The first page alone: nothing is known about the listing until it answers.
    const first = await readPage(firstPage);
    const firstDone = book.take(firstPage, first);
    if (onPage) await onPage({ pageNumber: firstPage, list: first.list });
    if (firstDone) return { rows: book.rows, total: book.total, complete: true, pages: 1 };

    const arrived = new Map(); // page -> answer, for the pages that answered and are not yet in the book
    const failed = new Map(); // page -> the error its request ended with
    const running = new Set(); // the requests in flight (each one settles into arrived or failed, then leaves)
    let next = firstPage + 1; // the next page to start
    let cursor = firstPage + 1; // the next page for the book
    let endedAt = null; // the page whose answer ended the read
    let refused = null; // { page, error }: the page the book refused, or the page onPage refused (what it threw)
    let halted = false; // a request failed: nothing new is started
    let haltTold = false; // onHalt has been called

    // Told once. A request that fails tells it AT ONCE, in the turn of the event loop the failure came in: the loop below may be waiting for onPage to settle (a slow reader of stdout)
    // and would otherwise hear of the failure late, and a request waiting in the transport's queue could be sent in the meantime.
    const tellHalt = () => {
        if (haltTold) return;
        haltTold = true;
        try { Promise.resolve(onHalt?.()).catch(() => {}); } catch { /* a courtesy: it changes nothing about the read */ }
    };

    // The last page the total taken so far says the read needs; with no total, or no page size to divide by, nothing beyond the next page for the book.
    const horizon = () => (book.total !== null && Number.isFinite(pageSize) && pageSize >= 1
        ? Math.min(lastAllowed, firstPage + Math.ceil(book.total / pageSize) - 1)
        : cursor);
    // Beyond the horizon only the page the book is waiting for may be asked (then nothing else is in flight: every earlier page is taken); and never
    // a page 2 x concurrency or more ahead of that one.
    const mayStart = () => !halted && endedAt === null && refused === null && next <= lastAllowed
        && next <= Math.max(horizon(), cursor) && next < cursor + 2 * concurrency;

    const start = (page) => {
        const request = (async () => readPage(page))().then(
            (answer) => { arrived.set(page, answer); },
            (error) => { failed.set(page, error); halted = true; tellHalt(); },
        ).finally(() => running.delete(request));
        running.add(request);
    };

    // Put the pages that arrived in order into the book, as far as the next missing page, and hand each page the book accepted to onPage (which is awaited: the next page waits for it).
    const take = async () => {
        while (endedAt === null && refused === null && arrived.has(cursor)) {
            const answer = arrived.get(cursor);
            arrived.delete(cursor);
            const page = cursor;
            cursor += 1;
            try {
                const done = book.take(page, answer); // throws when the book refuses the page: it is not handed on
                if (onPage) await onPage({ pageNumber: page, list: answer.list });
                if (done) endedAt = page;
            } catch (error) {
                refused = { page, error }; // the book's refusal, or what onPage threw: the read ends at this page, the lowest of all that failed
            }
        }
    };

    for (;;) {
        while (running.size < concurrency && mayStart()) {
            start(next);
            next += 1;
        }
        if (running.size === 0) break;
        await Promise.race(running);
        await take();
        // The book refused a page, or onPage did (that fails the read too): nothing new is started, but a request started earlier may still wait in the transport's own queue. (A request
        // that failed has told it already, when it failed.) Told in the same turn of the event loop as the refusal, so that no timer of that queue can fire first.
        if (refused !== null) tellHalt();
    }

    // Every request has settled. The error that ends the read: the most urgent of the failures, of equal urgency the lowest page's. A page the book refused is a failure at its page — the
    // lowest of all: the book comes to a page only when every page below it has answered, so no page below it failed.
    const failures = [...failed].map(([page, error]) => ({ page, error }));
    if (refused !== null) failures.push(refused);
    if (failures.length > 0) {
        failures.sort((a, b) => urgencyOf(a.error) - urgencyOf(b.error) || a.page - b.page);
        throw failures[0].error;
    }
    if (endedAt !== null) return { rows: book.rows, total: book.total, complete: true, pages: endedAt - firstPage + 1 };
    if (cursor > lastAllowed) return { rows: book.rows, total: book.total, complete: false, pages: maxPages };
    // Not reachable: with nothing in flight and no failure, the page the book waits for can always be started.
    throw new Error(`readNumberedPages: stopped before page ${cursor} of ${firstPage}…${lastAllowed} without a reason`);
}
