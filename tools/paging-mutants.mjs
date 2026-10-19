#!/usr/bin/env node
// tools/paging-mutants.mjs — hand-written mutants of the concurrent paging (src/paging.mjs, src/read.mjs, the order of urgency in src/errors.mjs, the halt of
// src/http-transport.mjs and the four commands that read pages a few at a time) and of the hand-over of the pages to onPage, which is how --format ndjson writes them (the O
// mutants), the window `compass product-list` takes from the page's date configuration (the W mutants: src/commands/compass/product-list.mjs and date-windows.mjs), and the runner that
// applies them one at a time to scratch copies.
//
//   nice -n 15 node tools/paging-mutants.mjs                    run every mutant (3 at a time)
//   nice -n 15 node tools/paging-mutants.mjs --only P01,C03     some of them
//   node tools/paging-mutants.mjs --jobs 2 --timeout 150000 --scratch <dir>
//   node tools/paging-mutants.mjs --list                        the table, nothing is run
//   node tools/paging-mutants.mjs --check                       only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//   node tools/paging-mutants.mjs --show --only Q09             also print the end of the test output of each mutant
//
// A mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and nothing is run). It is applied to a scratch copy of
// this working tree (src, bin, test, package.json) in a directory under the scratch folder (--scratch, default a new folder under the temporary directory), never in the working
// tree, and the test files below are run on it with the hermetic loader: a failing run (or a timeout) means the mutant was KILLED. A mutant that SURVIVES must carry `explained`
// (why no test can see the change); a survivor without one is reported as UNEXPLAINED and the run ends with exit 1. Every child gets DY_CDP_ENDPOINT on a closed port, a missing
// session file and a scratch HOME, so nothing it runs can reach the debugging port of Chrome or a session. Run it under `nice -n 15`.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TESTS = [
    'test/paging-concurrency.test.mjs', 'test/paging.test.mjs', 'test/contracts.test.mjs', 'test/paging-http-halt.test.mjs',
    'test/compass-product-list-concurrency.test.mjs', 'test/compass-product-list-all.test.mjs', 'test/compass-product-list-window.test.mjs', 'test/compass-date-windows.test.mjs',
    'test/qianchuan-plan-product-candidates.test.mjs', 'test/fxg-products-concurrency.test.mjs', 'test/fxg-products-tab.test.mjs', 'test/read-commands.test.mjs',
    'test/qianchuan-uni-campaigns-page-size.test.mjs', 'test/concurrency-option-guard.test.mjs',
    'test/paging-on-page.test.mjs', 'test/list-output-concurrency.test.mjs', 'test/list-output-reader.test.mjs', 'test/list-output-cli.test.mjs',
    // the plan tables read with confirmEnd (paging.mjs rule 5): the listings, the list command, and a batch that meets a late total at a page boundary
    'test/qianchuan-create-overall-listings.test.mjs', 'test/qianchuan-create-batch-overall-settle.test.mjs',
];

const PAGING = 'src/paging.mjs';
const ERRORS = 'src/errors.mjs';
const HTTP = 'src/http-transport.mjs';
const READ = 'src/read.mjs';
const COMPASS = 'src/commands/compass/product-list.mjs';
const DATE = 'src/commands/compass/date-windows.mjs';
const PICKER = 'src/commands/qianchuan/plan-product-candidates.mjs';
const PRODUCTS = 'src/commands/fxg/products.mjs';
const TAB = 'src/commands/fxg/products-tab.mjs';
const UNI = 'src/commands/qianchuan/uni-campaigns.mjs';
const OVERALL = 'src/commands/qianchuan/overall-campaigns.mjs';
const LISTINGS = 'src/commands/qianchuan/create-listings-overall.mjs';
const M = (id, file, what, find, replace, explained) => ({ id, file, what, find, replace, explained });

export const MUTANTS = [
    // ---- the pool
    M('P01', PAGING, 'the pool allows one request more than n in flight', 'while (running.size < concurrency && mayStart())', 'while (running.size <= concurrency && mayStart())'),
    M('P02', PAGING, 'the pool allows one request fewer than n', 'while (running.size < concurrency && mayStart())', 'while (running.size < concurrency - 1 && mayStart())'),
    M('P03', PAGING, 'concurrency 2 is read one after another', 'if (concurrency > 1 && maxPages > 1) return readConcurrently', 'if (concurrency > 2 && maxPages > 1) return readConcurrently'),
    M('P04', PAGING, 'the read-ahead window is dropped', '        && next <= Math.max(horizon(), cursor) && next < cursor + 2 * concurrency;', '        && next <= Math.max(horizon(), cursor);'),
    M('P05', PAGING, 'the read-ahead window is n, not 2 x n', 'next < cursor + 2 * concurrency;', 'next < cursor + concurrency;'),
    M('P06', PAGING, 'the read-ahead window is one page wider (<=)', 'next < cursor + 2 * concurrency;', 'next <= cursor + 2 * concurrency;'),
    // ---- which pages are asked for
    M('Q01', PAGING, 'the first page is not read alone: the pool is started with it', "const first = await readPage(firstPage);", "const firstRead = readPage(firstPage);\n    for (let p = firstPage + 1; p < firstPage + concurrency && p <= lastAllowed; p += 1) readPage(p).catch(() => {});\n    const first = await firstRead;"),
    M('Q02', PAGING, 'a first page that ends the read is not an end: the read goes on', "if (firstDone) return { rows: book.rows, total: book.total, complete: true, pages: 1 };", "void firstDone;"),
    M('Q03', PAGING, 'the second page is skipped', 'let next = firstPage + 1; // the next page to start', 'let next = firstPage + 2; // the next page to start'),
    M('Q04', PAGING, 'the horizon ignores the total: pages are asked for up to the cap', 'Math.min(lastAllowed, firstPage + Math.ceil(book.total / pageSize) - 1)', 'lastAllowed'),
    M('Q05', PAGING, 'the horizon is one page short', 'firstPage + Math.ceil(book.total / pageSize) - 1)', 'firstPage + Math.ceil(book.total / pageSize) - 2)'),
    M('Q06', PAGING, 'the horizon is one page long', 'firstPage + Math.ceil(book.total / pageSize) - 1)', 'firstPage + Math.ceil(book.total / pageSize))'),
    M('Q07', PAGING, 'pages beyond the horizon are asked for without waiting for the pages before them', '        && next <= Math.max(horizon(), cursor) && next < cursor + 2 * concurrency;', '        && next < cursor + 2 * concurrency;'),
    M('Q08', PAGING, 'the cap is one page more', 'const lastAllowed = firstPage + maxPages - 1;', 'const lastAllowed = firstPage + maxPages;'),
    M('Q09', PAGING, 'requests keep starting after a failure', 'const mayStart = () => !halted && endedAt === null', 'const mayStart = () => endedAt === null'),
    M('Q10', PAGING, 'requests keep starting after the read has ended', 'const mayStart = () => !halted && endedAt === null && refused === null', 'const mayStart = () => !halted && refused === null'),
    M('Q11', PAGING, 'requests keep starting after the book refused a page', '!halted && endedAt === null && refused === null && next <= lastAllowed', '!halted && endedAt === null && next <= lastAllowed'),
    // ---- the rules of a complete read
    M('R01', PAGING, 'the pages are put in the book in the order they arrive', 'while (endedAt === null && refused === null && arrived.has(cursor)) {\n            const answer = arrived.get(cursor);', 'while (endedAt === null && refused === null && arrived.size > 0) {\n            cursor = arrived.keys().next().value;\n            const answer = arrived.get(cursor);'),
    M('R02', PAGING, 'the page that ends the read is not an end', 'if (done) endedAt = page;', 'void done;'),
    M('R03', PAGING, 'the book\'s refusal of a page is swallowed', 'refused = { page, error };', 'void error;'),
    M('R04', PAGING, 'pages is counted from 0', 'complete: true, pages: endedAt - firstPage + 1 }', 'complete: true, pages: endedAt - firstPage }'),
    M('R05', PAGING, 'a read that reaches the cap says complete', 'if (cursor > lastAllowed) return { rows: book.rows, total: book.total, complete: false, pages: maxPages };', 'if (cursor > lastAllowed) return { rows: book.rows, total: book.total, complete: true, pages: maxPages };'),
    M('R06', PAGING, 'a page of the book keeps the first reported total, not the latest', 'if (reported !== null) total = reported;', 'if (reported !== null && total === null) total = reported;'),
    M('R07', PAGING, 'a page that opens with an earlier first row is not refused', 'if (key !== null && seen.has(key)) {', 'if (false) {'),
    M('R08', PAGING, 'rows are put in the book newest page first', 'rows.push(...list);', 'rows.unshift(...list);'),
    // ---- failures
    M('F01', PAGING, 'the error is the first failure in time, not the lowest page\'s', '(error) => { failed.set(page, error); halted = true; tellHalt(); },', '(error) => { if (failed.size === 0) failed.set(page, error); halted = true; tellHalt(); },'),
    M('F02', PAGING, 'the requests in flight are not waited for after a failure', '        if (running.size === 0) break;', '        if (running.size === 0 || halted) break;'),
    M('F03', PAGING, 'a failure of a page the read did not need is hidden', '    if (failures.length > 0) {\n        failures.sort(', '    if (failures.length > 0 && endedAt === null) {\n        failures.sort('),
    M('F04', PAGING, 'a plain failure above the book\'s refusal of a lower page beats it', '    if (refused !== null) failures.push(refused);', '    if (refused !== null) failures.push({ ...refused, page: Infinity });'),
    M('F05', PAGING, 'every page is requested twice (a retry)', '(async () => readPage(page))()', '(async () => { await readPage(page).catch(() => {}); return readPage(page); })()'),
    M('F06', PAGING, 'of equal urgency the error is the highest page\'s that failed', 'failures.sort((a, b) => urgencyOf(a.error) - urgencyOf(b.error) || a.page - b.page);', 'failures.sort((a, b) => urgencyOf(a.error) - urgencyOf(b.error) || b.page - a.page);'),
    M('F07', PAGING, 'a request that throws before it returns a promise is not caught', '(async () => readPage(page))()', 'Promise.resolve(readPage(page))'),
    M('F08', PAGING, 'the caller is never told that the read failed', 'try { Promise.resolve(onHalt?.()).catch(() => {}); } catch { /* a courtesy: it changes nothing about the read */ }', 'void onHalt;'),
    M('F09', PAGING, 'the caller is told again on every failure and refusal after the first', 'if (haltTold) return;', 'void haltTold;'),
    M('F10', PAGING, 'the caller is not told when the book (or onPage) refuses a page', 'if (refused !== null) tellHalt();', 'void refused;'),
    M('F11', PAGING, 'a hook that throws breaks the read', 'try { Promise.resolve(onHalt?.()).catch(() => {}); } catch { /* a courtesy: it changes nothing about the read */ }', 'onHalt?.();'),
    M('F12', PAGING, 'a hook that returns a refused promise leaves it unhandled', 'Promise.resolve(onHalt?.()).catch(() => {})', 'Promise.resolve(onHalt?.())'),
    M('F13', PAGING, 'readNumberedPages does not hand the hook to the concurrent reader', 'return readConcurrently({ book, pageSize, maxPages, readPage, firstPage, concurrency, onHalt, onPage });', 'return readConcurrently({ book, pageSize, maxPages, readPage, firstPage, concurrency, onPage });'),
    M('F15', PAGING, 'urgency is ignored: the lowest page\'s error is the run\'s, a wall on a higher page is hidden behind it', 'failures.sort((a, b) => urgencyOf(a.error) - urgencyOf(b.error) || a.page - b.page);', 'failures.sort((a, b) => a.page - b.page);'),
    M('F16', PAGING, 'the book\'s refusal is not a failure at its page: the failures of other pages decide', '    if (refused !== null) failures.push(refused);', '    if (refused !== null && failed.size === 0) failures.push(refused);'),
    // ---- onPage: what --format ndjson needs from the reader (the pages in page order, one at a time, awaited; a refused write ends the read)
    M('O01', PAGING, 'a page read one after another is not handed to onPage', 'if (onPage) await onPage({ pageNumber, list: answer.list }); // an accepted page, in page order', 'void onPage;'),
    M('O02', PAGING, 'a page read one after another is handed on before the book has checked it: a refused page is handed on', 'const done = book.take(pageNumber, answer); // throws when the book refuses the page: a refused page is never handed on\n        if (onPage) await onPage({ pageNumber, list: answer.list }); // an accepted page, in page order', 'if (onPage) await onPage({ pageNumber, list: answer.list });\n        const done = book.take(pageNumber, answer);'),
    M('O03', PAGING, 'a page read one after another is handed on and not waited for', 'if (onPage) await onPage({ pageNumber, list: answer.list }); // an accepted page, in page order', 'if (onPage) void onPage({ pageNumber, list: answer.list });'),
    M('O04', PAGING, 'the page that ends a read one page after another is not handed on', 'if (onPage) await onPage({ pageNumber, list: answer.list }); // an accepted page, in page order', 'if (onPage && !done) await onPage({ pageNumber, list: answer.list });'),
    M('O05', PAGING, 'the first page of a concurrent read is not handed on', 'if (onPage) await onPage({ pageNumber: firstPage, list: first.list });', 'void onPage;'),
    M('O06', PAGING, 'the first page of a concurrent read is handed on and not waited for: the pool starts under it', 'if (onPage) await onPage({ pageNumber: firstPage, list: first.list });', 'if (onPage) void onPage({ pageNumber: firstPage, list: first.list });'),
    M('O07', PAGING, 'the first page of a concurrent read is handed on before the book has checked it', 'const firstDone = book.take(firstPage, first);\n    if (onPage) await onPage({ pageNumber: firstPage, list: first.list });', 'if (onPage) await onPage({ pageNumber: firstPage, list: first.list });\n    const firstDone = book.take(firstPage, first);'),
    M('O08', PAGING, 'the pages of a concurrent read are not handed to onPage', 'if (onPage) await onPage({ pageNumber: page, list: answer.list });', 'void onPage;'),
    M('O09', PAGING, 'the pages of a concurrent read are handed on and not waited for: calls overlap and a slow reader holds nothing back', 'if (onPage) await onPage({ pageNumber: page, list: answer.list });', 'if (onPage) void onPage({ pageNumber: page, list: answer.list });'),
    M('O10', PAGING, 'a page of a concurrent read is handed on before the book has checked it: a refused page is handed on', 'const done = book.take(page, answer); // throws when the book refuses the page: it is not handed on\n                if (onPage) await onPage({ pageNumber: page, list: answer.list });', 'if (onPage) await onPage({ pageNumber: page, list: answer.list });\n                const done = book.take(page, answer);'),
    M('O11', PAGING, 'the page that ends a concurrent read is not handed on', 'if (onPage) await onPage({ pageNumber: page, list: answer.list });\n                if (done) endedAt = page;', 'if (onPage && !done) await onPage({ pageNumber: page, list: answer.list });\n                if (done) endedAt = page;'),
    M('O12', PAGING, 'a write that is refused (onPage throws) does not end a concurrent read', 'if (onPage) await onPage({ pageNumber: page, list: answer.list });', 'if (onPage) await Promise.resolve(onPage({ pageNumber: page, list: answer.list })).catch(() => {});'),
    M('O13', PAGING, 'a write of the first page that is refused does not end the read', 'if (onPage) await onPage({ pageNumber: firstPage, list: first.list });', 'if (onPage) await Promise.resolve(onPage({ pageNumber: firstPage, list: first.list })).catch(() => {});'),
    M('O14', PAGING, 'the loop does not wait for the pages to be handed on: the pool is refilled under a slow reader and the hand-overs can overlap', '        await take();', '        take();'),
    M('O15', PAGING, 'a failed request tells the caller late (20 ms), not in the turn of the failure', '(error) => { failed.set(page, error); halted = true; tellHalt(); },', '(error) => { failed.set(page, error); halted = true; setTimeout(tellHalt, 20); },'),
    M('O16', READ, 'readList does not hand the stream the pages of the read', '...(stream ? { onPage: ({ pageNumber, list }) => stream.page(pageNumber, list) } : {}),', ''),
    M('O17', READ, 'readList does not wait for the stream to write a page: no pace is set by the reader of stdout', '...(stream ? { onPage: ({ pageNumber, list }) => stream.page(pageNumber, list) } : {}),', '...(stream ? { onPage: ({ pageNumber, list }) => { stream.page(pageNumber, list); } } : {}),'),
    M('O18', READ, 'listOptions does not carry the stream into the paging object', 'if (opts[LIST_OUTPUT]) sized[LIST_OUTPUT] = opts[LIST_OUTPUT];', ''),
    M('O19', COMPASS, 'pagingOf does not carry the stream', '...(opts[LIST_OUTPUT] ? { [LIST_OUTPUT]: opts[LIST_OUTPUT] } : {}),', ''),
    M('O20', COMPASS, 'readPages does not hand the stream to readList', 'onHalt: haltOn(t), [LIST_OUTPUT]: paging[LIST_OUTPUT],', 'onHalt: haltOn(t),'),
    M('O21', PICKER, 'the summary is made without what was held of the rows (project does not collect it)', 'held.push(h);', 'void h;'),
    M('O22', PICKER, 'the summary counts available rows from nothing (project does not collect what it shows)', 'projected.push(shown);', 'void shown;'),
    // ---- what is more urgent (src/errors.mjs urgencyOf)
    M('E01', ERRORS, 'a login that is gone is more urgent than a wall', 'const URGENCY = [EXIT.RISK, EXIT.IDENTITY, EXIT.AUTH];', 'const URGENCY = [EXIT.AUTH, EXIT.IDENTITY, EXIT.RISK];'),
    M('E02', ERRORS, 'a login that is gone is more urgent than another login than expected', 'const URGENCY = [EXIT.RISK, EXIT.IDENTITY, EXIT.AUTH];', 'const URGENCY = [EXIT.RISK, EXIT.AUTH, EXIT.IDENTITY];'),
    M('E03', ERRORS, 'another login than expected is more urgent than a wall', 'const URGENCY = [EXIT.RISK, EXIT.IDENTITY, EXIT.AUTH];', 'const URGENCY = [EXIT.IDENTITY, EXIT.RISK, EXIT.AUTH];'),
    M('E04', ERRORS, 'nothing is more urgent than anything else', '    return at < 0 ? URGENCY.length : at;', '    return URGENCY.length;'),
    M('E05', ERRORS, 'an error that is none of the three is the most urgent', '    return at < 0 ? URGENCY.length : at;', '    return at < 0 ? -1 : at;'),
    // ---- the HTTP transport: halt
    M('T01', HTTP, 'halt does nothing', '        this.stopped ??= String(reason);', '        void reason;'),
    M('T02', HTTP, 'halt keeps the last reason, not the first', '        this.stopped ??= String(reason);', '        this.stopped = String(reason);'),
    M('T03', HTTP, 'a request that waited for its turn is sent although the transport was halted meanwhile', "        // The turn came — at once, for a halted transport: its turns do not wait — but the transport was halted while this request waited for it (the read it belongs to has failed), or\n        // before it was made: it is not sent.\n        if (this.stopped !== null) return this.#haltedAnswer();\n", ''),
    M('T04', HTTP, 'a halted transport still waits out the turns in its queue one by one', 'wait > 0 && this.stopped === null;', 'wait > 0;'),
    M('T05', HTTP, 'a request the halted transport did not send is counted', '    #haltedAnswer() {\n', '    #haltedAnswer() {\n        this.requests += 1;\n'),
    M('T06', HTTP, 'a request the halted transport did not send says it was sent', 'return { result: { sent: false, error: `the transport was halted', 'return { result: { sent: true, error: `the transport was halted'),
    // ---- the options
    M('V01', PAGING, 'concurrency 0 is accepted', 'concurrency < 1 ||', 'concurrency < 0 ||'),
    M('V02', PAGING, 'concurrency above the reader\'s limit is accepted', 'concurrency > MAX_CONCURRENCY) {', 'concurrency > MAX_CONCURRENCY + 1) {'),
    M('V03', PAGING, 'the reader\'s limit is 9', 'export const MAX_CONCURRENCY = 8;', 'export const MAX_CONCURRENCY = 9;'),
    M('V04', READ, 'readList does not pass concurrency on', 'firstPage, concurrency, onHalt, confirmEnd, readPage: (n) => readPage(n, pageSize),', 'firstPage, onHalt, confirmEnd, readPage: (n) => readPage(n, pageSize),'),
    M('V10', READ, 'readList does not pass the hook on', 'firstPage, concurrency, onHalt, confirmEnd, readPage: (n) => readPage(n, pageSize),', 'firstPage, concurrency, confirmEnd, readPage: (n) => readPage(n, pageSize),'),
    M('V11', READ, 'haltOn tells the transport nothing', "export const haltOn = (t) => () => t.halt?.('a page of this read failed');", 'export const haltOn = () => () => {};'),
    M('V05', READ, 'listOptions gives every command a concurrency', 'const sized = concurrency ? { ...paging, concurrency: concurrencyOption(opts, concurrency) } : paging;', 'const sized = { ...paging, concurrency: concurrencyOption(opts, concurrency ?? { max: 8 }) };'),
    M('V06', READ, 'the command\'s maximum is not enforced', "if (n > max) throw usageError(`--concurrency must be at most ${max}`);", ''),
    M('V07', READ, 'the fallback is ignored', "const n = positiveInt(opts, 'concurrency', fallback);", "const n = positiveInt(opts, 'concurrency', 1);"),
    M('V09', READ, 'every list command is offered --concurrency (the shared list options include it)', "export const LIST_OPTIONS = {\n    'page-size': { type: 'string' },", "export const LIST_OPTIONS = {\n    concurrency: { type: 'string' },\n    'page-size': { type: 'string' },"),
    M('V08', READ, 'a maximum above the reader\'s limit is accepted', 'max > MAX_CONCURRENCY) throw new TypeError', 'max > MAX_CONCURRENCY + 5) throw new TypeError'),
    // ---- compass product-list
    M('C01', COMPASS, 'the default for --all is 3', 'export const ALL_CONCURRENCY = 4;', 'export const ALL_CONCURRENCY = 3;'),
    M('C02', COMPASS, 'the default of 4 applies without --all', "fallback: all && transportKind === 'page' ? ALL_CONCURRENCY : 1 })", "fallback: transportKind === 'page' ? ALL_CONCURRENCY : 1 })"),
    M('C03', COMPASS, '--max-pages 0 does not get the default of --all', "fallback: all && transportKind === 'page' ? ALL_CONCURRENCY : 1 })", "fallback: opts.all === true && transportKind === 'page' ? ALL_CONCURRENCY : 1 })"),
    M('C11', COMPASS, 'the default of 4 applies over HTTP too, where it was not measured', "fallback: all && transportKind === 'page' ? ALL_CONCURRENCY : 1 })", 'fallback: all ? ALL_CONCURRENCY : 1 })'),
    M('C12', COMPASS, 'the run does not look at how the requests travel when it chooses the default', 'pagingOf(opts, transport?.kind ?? chooseTransport(opts, ctx))', 'pagingOf(opts)'),
    M('C13', COMPASS, 'the reader is not given the hook that halts the transport', 'concurrency: paging.concurrency, onHalt: haltOn(t),', 'concurrency: paging.concurrency,'),
    M('C14', COMPASS, 'the help says there is no pause between requests (true of the page transport only)', "Over --transport http the transport's own pause between requests (DY_HTTP_MIN_INTERVAL_MS) spaces the requests out; the page transport adds no pause.", 'No pause between requests.'),
    M('C15', COMPASS, 'the help says 4 is the default over HTTP too', '(default ${ALL_CONCURRENCY} with --all or --max-pages 0 on the page transport, otherwise 1', '(default ${ALL_CONCURRENCY} with --all or --max-pages 0, otherwise 1'),
    M('C16', COMPASS, 'the help says the error is the lowest page\'s whatever failed', 'the error is the most urgent of the pages that failed', 'the error is the one of the lowest page that failed'),
    M('C04', COMPASS, 'the pages asked for after the read ended are judged (facts are not filtered)', '.filter((f) => pageWasTaken(f.page, { firstPage: 1, pages: list.pages }))', ''),
    M('C05', COMPASS, 'the facts are kept in arrival order', '.sort((a, b) => a.page - b.page);', ';'),
    M('C06', COMPASS, 'sortedBy comes from the last page that arrived', 'if (page === 1) firstJson = json;', 'firstJson = json;'),
    M('C07', COMPASS, '--list-categories accepts --concurrency', "'max-pages', 'concurrency', 'all', 'raw', 'fields', 'format', 'window',", "'max-pages', 'all', 'raw', 'fields', 'format', 'window',"),
    M('C08', COMPASS, 'the reader is not given the concurrency', 'firstPage: 1, concurrency: paging.concurrency,', 'firstPage: 1,'),
    M('C09', COMPASS, 'the limit of --concurrency is 4', 'concurrencyOption(opts, { max: MAX_CONCURRENCY, fallback', 'concurrencyOption(opts, { max: 4, fallback'),
    M('C10', COMPASS, 'the timing sentence of the help is wrong', 'with 4 in\n  flight 9.4 s', 'with 4 in\n  flight 9.5 s'),
    // ---- the window of compass product-list: the date configuration is read first, once, and the window is the page's picker's (src/commands/compass/date-windows.mjs quickWindowOf)
    M('W01', COMPASS, 'the configuration is not read: the window is the days ending yesterday by the clock again', "        const window = await readWindow(t, site, filters.window.name);\n        const yesterday = beijingDate(-1, nowOf(ctx));\n        noteWindow(window, yesterday, ctx);", "        const yesterday = beijingDate(-1, nowOf(ctx));\n        const window = { kind: filters.window.name, dateType: filters.window.dateType, name: filters.window.label, begin: beijingDate(-filters.window.days, nowOf(ctx)), end: yesterday, latestDate: yesterday, from: 'clock' };\n        noteWindow(window, yesterday, ctx);"),
    M('W02', COMPASS, 'a configuration that cannot be read falls back to the days ending yesterday', "const window = await readWindow(t, site, filters.window.name);", "const window = await readWindow(t, site, filters.window.name).catch(() => ({ kind: filters.window.name, dateType: filters.window.dateType, name: filters.window.label, begin: beijingDate(-filters.window.days, nowOf(ctx)), end: beijingDate(-1, nowOf(ctx)), latestDate: null, from: 'fallback' }));"),
    M('W03', COMPASS, 'the configuration is read after the category tree and the thresholds, not first', "        const window = await readWindow(t, site, filters.window.name);\n        const yesterday = beijingDate(-1, nowOf(ctx));\n        noteWindow(window, yesterday, ctx);\n        let category = null;\n        if (filters.categoryPath) {\n            const found = await readCategoryTree(t, site);\n            category = resolveCategoryPath(found.json, filters.categoryPath, found.what);\n        }\n        const thresholds = filters.onlyDropGmv || filters.onlyDropFlow ? await readThresholds(t) : null;", "        let category = null;\n        if (filters.categoryPath) {\n            const found = await readCategoryTree(t, site);\n            category = resolveCategoryPath(found.json, filters.categoryPath, found.what);\n        }\n        const thresholds = filters.onlyDropGmv || filters.onlyDropFlow ? await readThresholds(t) : null;\n        const window = await readWindow(t, site, filters.window.name);\n        const yesterday = beijingDate(-1, nowOf(ctx));\n        noteWindow(window, yesterday, ctx);"),
    M('W04', COMPASS, 'the configuration is read again for every page', "            const request = buildRequest({ site, path: PATH, query: productListQuery({ window, filters, category, thresholds, page, pageSize }) });", "            const request = buildRequest({ site, path: PATH, query: productListQuery({ window: await readWindow(t, site, filters.window.name), filters, category, thresholds, page, pageSize }) });"),
    M('W05', COMPASS, 'the note is written for a window that ends yesterday and not for one that does not', "    if (window.end === yesterday) return;", "    if (window.end !== yesterday) return;"),
    M('W06', COMPASS, 'a window that ends after yesterday is said to wait for data, and one that ends before it is not', "    const why = window.end < yesterday ? ", "    const why = window.end > yesterday ? "),
    M('W07', COMPASS, 'the result says the window ends yesterday whatever it is', "endsYesterday: window.end === yesterday,", "endsYesterday: true,"),
    M('W08', COMPASS, 'the result\'s window block leaves the last day with data out', "window: { begin: window.begin, end: window.end, latestDate: window.latestDate, endsYesterday:", "window: { begin: window.begin, end: window.end, endsYesterday:"),
    M('W09', COMPASS, 'a configuration with no last day with data and no range of its own is not refused', "    if (picked === null) {\n        throw mismatch(what, ", "    if (false) {\n        throw mismatch(what, "),
    M('W10', COMPASS, 'the picker is another page\'s', "export const PICKER = 'shop_product_list';", "export const PICKER = 'shop_product_card_list';"),
    M('W11', COMPASS, 'the page path is left out of the configuration request', "configRequest(site, { biz: PICKER, path: PAGE_PATH })", "configRequest(site, { biz: PICKER, path: null })"),
    M('W12', COMPASS, 'the page path is another page\'s', "export const PAGE_PATH = '/shop/commodity/product-list';", "export const PAGE_PATH = '/shop/commodity/traffic-analysis';"),
    M('W13', DATE, 'the 7 and 30 days start one day too early', "return { begin: beijingDate(-(days - 1), Date.parse(`${latestDate}T12:00:00+08:00`)),", "return { begin: beijingDate(-days, Date.parse(`${latestDate}T12:00:00+08:00`)),"),
    M('W14', DATE, 'the type\'s own range is never used', "if (isObject(entry) && entry.min_date && entry.max_date) {", "if (false) {"),
    M('W15', DATE, 'the type\'s own range is used when only one of its bounds is set', "if (isObject(entry) && entry.min_date && entry.max_date) {", "if (isObject(entry) && (entry.min_date || entry.max_date)) {"),
    M('W16', DATE, 'the range of 近7天 is looked up for every type', "const entry = json.data.data_range_map[String(code)];", "const entry = json.data.data_range_map['21'];"),
    M('W17', DATE, 'a range that ends before it starts is taken', "if (begin > end) throw mismatch(w, ", "if (false) throw mismatch(w, "),
    M('W18', DATE, 'a configuration with no max_date and no range gives a window in 1970', "    if (latestDate === null) return null;", "    if (latestDate === null) return { begin: '1970-01-01', end: '1970-01-01', latestDate, from: 'none' };"),
    M('W19', DATE, 'the last day with data of a window from the type\'s own range is that range\'s end', "return { begin, end, latestDate, from: `data_range_map ${code}` };", "return { begin, end, latestDate: end, from: `data_range_map ${code}` };"),
    M('W20', DATE, 'the configuration request leaves the Agw-Js-Conv header out', "return buildRequest({ site, path: endpoint.path, query: pickerQuery(picker), headers: picker.headers ?? endpoint.headers });", "return buildRequest({ site, path: endpoint.path, query: pickerQuery(picker), headers: picker.headers ?? [] });"),
    M('W21', DATE, 'the configuration request has its path before its data_type', "data_range_v2: Object.freeze({ path: PATH, headers: CONV_HEADERS, query: Object.freeze([queryKey('data_type', 'biz'), queryKey('path', 'path', true)]) }),", "data_range_v2: Object.freeze({ path: PATH, headers: CONV_HEADERS, query: Object.freeze([queryKey('path', 'path', true), queryKey('data_type', 'biz')]) }),"),
    M('W22', COMPASS, 'a window kind that is not in the table is accepted', "    if (!Object.hasOwn(WINDOWS, kind)) throw new TypeError(", "    if (false) throw new TypeError("),
    M('W23', COMPASS, 'every window is looked up under the date type of 近7天', "const picked = quickWindowOf(config, Number(w.dateType), w.days, what);", "const picked = quickWindowOf(config, 21, w.days, what);"),
    M('W24', COMPASS, 'the read of the configuration is not told from the list in the errors', "const DATE_CONFIG = `${LABEL} date configuration (data_range_v2)`;", "const DATE_CONFIG = `${LABEL} page 1`;"),
    M('W25', COMPASS, '--list-categories reads the date configuration as well', "        const { tree } = await readCategoryTree(t, site);\n        return { result: { site: site.id, command: 'product-list', categories: tree } };", "        await readWindow(t, site, '7d');\n        const { tree } = await readCategoryTree(t, site);\n        return { result: { site: site.id, command: 'product-list', categories: tree } };"),
    M('W26', COMPASS, 'the help still says the command reads no config', "The command reads the picker's date configuration first", "This command reads no config; the picker's date configuration is"),
    // ---- qianchuan plan-product-candidates
    M('K01', PICKER, '50 is not a page size', 'const PAGE_SIZES = Object.freeze([10, 20, 30, 50]);', 'const PAGE_SIZES = Object.freeze([10, 20, 30]);'),
    M('K02', PICKER, '100 is a page size', 'const PAGE_SIZES = Object.freeze([10, 20, 30, 50]);', 'const PAGE_SIZES = Object.freeze([10, 20, 30, 50, 100]);'),
    M('K03', PICKER, '--concurrency may be 8', 'const MAX_CONCURRENCY = 4;', 'const MAX_CONCURRENCY = 8;'),
    M('K04', PICKER, 'the hint "not all filtered" counts pages the read did not use', 'const notFiltered = saidOver.some((page) => pageWasTaken(page, { firstPage: 1, pages: list.pages }));', 'const notFiltered = saidOver.length > 0;'),
    M('K05', PICKER, '--concurrency is not read', 'maxPageSize: Infinity, concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });', 'maxPageSize: Infinity });'),
    M('K06', PICKER, 'the default is 2', 'concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });', 'concurrency: { max: MAX_CONCURRENCY, fallback: 2 } });'),
    M('K07', PICKER, 'the reader is not given the hook that halts the transport', "firstPage: 1, onHalt: haltOn(t),", 'firstPage: 1,'),
    // ---- fxg
    M('X01', PRODUCTS, 'fxg products does not read --concurrency', 'maxPageSize: 100, concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });', 'maxPageSize: 100 });'),
    M('X02', PRODUCTS, 'fxg products may be read 8 at a time', 'const MAX_CONCURRENCY = 4;', 'const MAX_CONCURRENCY = 8;'),
    M('X03', PRODUCTS, 'fxg products defaults to 2 in flight', 'concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });', 'concurrency: { max: MAX_CONCURRENCY, fallback: 2 } });'),
    M('X04', TAB, 'fxg products-tab does not read --concurrency', 'maxPageSize: 100, concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });', 'maxPageSize: 100 });'),
    M('X05', TAB, 'fxg products-tab may be read 8 at a time', 'const MAX_CONCURRENCY = 4;', 'const MAX_CONCURRENCY = 8;'),
    M('X06', TAB, 'fxg products-tab defaults to 2 in flight', 'concurrency: { max: MAX_CONCURRENCY, fallback: 1 } });', 'concurrency: { max: MAX_CONCURRENCY, fallback: 2 } });'),
    M('X07', PRODUCTS, 'the page size ceiling of fxg products is 101', 'maxPageSize: 100, concurrency', 'maxPageSize: 101, concurrency'),
    M('X08', PRODUCTS, 'fxg products does not give the reader the hook that halts the transport', 'firstPage: 0, onHalt: haltOn(t),', 'firstPage: 0,'),
    M('X09', TAB, 'fxg products-tab does not give the reader the hook that halts the transport', 'firstPage: 0, onHalt: haltOn(t),', 'firstPage: 0,'),
    // ---- the help texts that carry measured facts
    M('H01', COMPASS, 'the help says 20 is a size the platform answers', 'The platform refuses a bigger page: 20, 50, 100 and 200 were each', 'The platform refuses a bigger page: 50, 100 and 200 were each'),
    M('H02', PICKER, 'the help does not say the concurrency was not measured', 'NOT measured on this endpoint: the one request in flight is what', 'Measured on this endpoint: the one request in flight is what'),
    M('H04', PRODUCTS, 'the help of fxg products says 100 is the page\'s biggest', "--page-size: at most 100 (this command's own ceiling).", "--page-size: at most 100, the page's biggest;"),
    M('H05', TAB, 'the help of fxg products-tab says 100 is the page\'s biggest', "--page-size: at most 100 (this command's own ceiling).", "--page-size: at most 100, the page's biggest;"),
    M('U01', UNI, 'the page size ceiling of uni-campaigns is 101', 'const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });', 'const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 101 });'),
    M('U02', UNI, 'the page size ceiling of uni-campaigns is 50', 'const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });', 'const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 50 });'),
    M('U03', UNI, 'uni-campaigns is offered --concurrency', "    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS,\n    goal:", "    ...LIST_OPTIONS, concurrency: { type: 'string' }, ...ACCOUNT_OPTIONS,\n    goal:"),
    M('H03', UNI, 'the help of uni-campaigns does not say 50 and 100 answered', 'list-required answered page_size 50 and 100 when they were tried live (2026-10-09, VALIDATION section 36)', 'list-required answered page_size 20 when it was tried live (2026-10-09, VALIDATION section 36)'),
    // ---- rule 5, `confirmEnd`: with it, a FULL page whose rows reach the total is not the end of a read (the colleague's finding of 2026-10-16: a total that lags exactly at a multiple of the page size hid the last row)
    M('Z01', PAGING, 'confirmEnd does nothing: the rows reaching the total end the read on a full page', 'if (total !== null) return readSoFar >= total && !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);', 'if (total !== null) return readSoFar >= total;'),
    M('Z02', PAGING, 'only rows EXACTLY at the total ask for one more page: rows over the total on a full page end the read', 'if (total !== null) return readSoFar >= total && !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);', 'if (total !== null) return readSoFar > total || (readSoFar === total && !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize));'),
    M('Z03', PAGING, 'a short page ends the read whatever the total says (rule 3 gone)', 'if (total !== null) return readSoFar >= total && !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);', 'if (total !== null) return !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);'),
    M('Z04', PAGING, 'a page size that is not a number of at least 1 has a full page (null counts as 0: the read never ends but on an empty page)', 'return readSoFar >= total && !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);', 'return readSoFar >= total && !(confirmEnd && list.length >= pageSize);'),
    M('Z05', PAGING, 'an empty page does not end the read', 'if (!Array.isArray(list) || list.length === 0) return true;', 'if (!Array.isArray(list)) return true;'),
    M('Z06', PAGING, 'confirmEnd is always on: every list asks for the page behind a full page (the default changed)', 'return readSoFar >= total && !(confirmEnd && Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);', 'return readSoFar >= total && !(Number.isFinite(pageSize) && pageSize >= 1 && list.length >= pageSize);'),
    M('Z07', PAGING, 'the book does not hand confirmEnd to the end rule', 'const done = lastPage({ list, pageSize, readSoFar: rows.length, total, confirmEnd });', 'const done = lastPage({ list, pageSize, readSoFar: rows.length, total });'),
    M('Z08', READ, 'readList does not hand confirmEnd to the pager', 'name, pageSize, maxPages, firstPage, concurrency, onHalt, confirmEnd, readPage: (n) => readPage(n, pageSize),', 'name, pageSize, maxPages, firstPage, concurrency, onHalt, readPage: (n) => readPage(n, pageSize),'),
    M('Z09', OVERALL, 'the 乘方 table is read without confirmEnd', '        confirmEnd: true,\n        readPage: async (page, pageSize) => {\n            const what = `${label} page ${page}`;', '        readPage: async (page, pageSize) => {\n            const what = `${label} page ${page}`;'),
    M('Z10', UNI, 'the 全域 views of uni-campaigns are read without confirmEnd', '...paging, firstPage: 1, confirmEnd: true,\n', '...paging, firstPage: 1,\n'),
    M('Z11', LISTINGS, 'the 全域 views of the six listings are read without confirmEnd', '        name: listing.label, ...paging, firstPage: 1, confirmEnd: true,', '        name: listing.label, ...paging, firstPage: 1,'),
    M('Z12', PAGING, 'the page that only confirms an end is refused when it repeats an earlier page (a platform that clamps the page number turns a list of whole pages into an error)', 'if (confirming) { answer.list = []; confirming = false; return true; }', 'if (false) { answer.list = []; confirming = false; return true; }'),
    M('Z13', PAGING, 'every repeated page ends the read quietly, not only the confirming one (rule 2 gone)', 'confirming = confirmEnd && !done && total !== null && rows.length >= total;', 'confirming = true;'),
    M('Z14', PAGING, 'the rows of a confirming page that repeats an earlier page are handed on', 'if (confirming) { answer.list = []; confirming = false; return true; }', 'if (confirming) { confirming = false; return true; }'),
    M('Z15', PAGING, 'a page the read has taken after the confirming one is still taken for a confirming page (the flag is never cleared by a page that brings new rows)', 'confirming = confirmEnd && !done && total !== null && rows.length >= total;', 'confirming = confirming || (confirmEnd && !done && total !== null && rows.length >= total);'),
];

function parse(argv) {
    const o = { only: null, jobs: 3, timeout: 150000, check: false, list: false, show: false, scratch: null };
    for (let i = 0; i < argv.length; i += 1) {
        const needs = () => {
            if (argv[i + 1] === undefined) throw new Error(`${argv[i]} needs a value`);
            i += 1;
            return argv[i];
        };
        if (argv[i] === '--only') o.only = needs().split(',');
        else if (argv[i] === '--jobs') o.jobs = Number(needs());
        else if (argv[i] === '--timeout') o.timeout = Number(needs());
        else if (argv[i] === '--scratch') o.scratch = needs();
        else if (argv[i] === '--check') o.check = true;
        else if (argv[i] === '--list') o.list = true;
        else if (argv[i] === '--show') o.show = true;
        else throw new Error(`unknown argument ${argv[i]}`);
    }
    if (!Number.isInteger(o.jobs) || o.jobs < 1 || o.jobs > 16) throw new Error('--jobs must be a whole number from 1 to 16');
    if (!Number.isInteger(o.timeout) || o.timeout < 1000) throw new Error('--timeout must be a number of milliseconds, at least 1000');
    return o;
}

const count = (text, find) => (find === '' ? 0 : text.split(find).length - 1);

/** The mutants whose piece to change does not occur exactly once in its file (or changes nothing): [{ id, problem }]. */
export function checkTable(mutants = MUTANTS, tree = TREE) {
    const problems = [];
    const ids = mutants.map((m) => m.id);
    for (const id of ids.filter((id, i) => ids.indexOf(id) !== i)) problems.push({ id, problem: 'the id is used twice' });
    for (const m of mutants) {
        let text;
        try { text = fs.readFileSync(path.join(tree, m.file), 'utf8'); } catch { problems.push({ id: m.id, problem: `${m.file} cannot be read` }); continue; }
        const n = count(text, m.find);
        if (n !== 1) problems.push({ id: m.id, problem: `the piece to change occurs ${n} times in ${m.file}` });
        if (m.find === m.replace) problems.push({ id: m.id, problem: 'the change changes nothing' });
    }
    return problems;
}

function runTests(dir, timeout, envdir) {
    return new Promise((resolve) => {
        const child = spawn('nice', ['-n', '15', 'node', '--import', './test/hermetic.mjs', '--test', ...TESTS], {
            cwd: dir, env: { ...process.env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(envdir, 'no-such-session.json'), HOME: path.join(envdir, 'home') }, stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); }, timeout);
        child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out }); });
    });
}

async function runOne(m, opts, { work, envdir }) {
    const dir = path.join(work, m.id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const d of ['src', 'bin', 'test']) fs.cpSync(path.join(TREE, d), path.join(dir, d), { recursive: true });
    fs.copyFileSync(path.join(TREE, 'package.json'), path.join(dir, 'package.json'));
    const file = path.join(dir, m.file);
    const text = fs.readFileSync(file, 'utf8');
    if (count(text, m.find) !== 1 || m.find === m.replace) {
        fs.rmSync(dir, { recursive: true, force: true });
        return { m, status: 'BAD', why: m.find === m.replace ? 'the change changes nothing' : `the piece to change occurs ${count(text, m.find)} times` };
    }
    fs.writeFileSync(file, text.replace(m.find, () => m.replace));
    const r = await runTests(dir, opts.timeout, envdir);
    fs.rmSync(dir, { recursive: true, force: true });
    const failed = [...r.out.matchAll(/^✖ (.+?) \(/gm)].map((x) => x[1]).filter((v, i, a) => a.indexOf(v) === i);
    const timedOut = r.signal === 'SIGKILL';
    if (opts.show) console.log(`---- ${m.id} output (last 2500 chars)\n${r.out.slice(-2500)}\n----`);
    return { m, status: r.code === 0 && !timedOut ? 'SURVIVED' : 'KILLED', killedBy: timedOut ? ['(timeout)'] : failed.slice(0, 3), exit: r.code };
}

/** The runner. Resolves the exit code: 0 when every mutant was killed (or survived with an explanation), 1 otherwise. `mutants` is for tests. */
export async function main(argv, { mutants = MUTANTS } = {}) {
    const opts = parse(argv);
    const list = mutants.filter((m) => !opts.only || opts.only.includes(m.id));
    const unknown = (opts.only ?? []).filter((id) => !mutants.some((m) => m.id === id));
    if (unknown.length) throw new Error(`no such mutant: ${unknown.join(', ')}`);
    if (opts.list) {
        for (const m of list) console.log(`${m.id}  ${m.file}  ${m.what}`);
        return 0;
    }
    const problems = checkTable(mutants);
    if (opts.check || problems.length) {
        for (const p of problems) console.log(`${p.id} BAD: ${p.problem}`);
        console.log(`${list.length} mutants, ${problems.length} bad`);
        return problems.length ? 1 : 0;
    }
    const scratch = opts.scratch ? path.resolve(opts.scratch) : fs.mkdtempSync(path.join(os.tmpdir(), 'dy-paging-mutants-'));
    const dirs = { work: path.join(scratch, 'work'), envdir: path.join(scratch, 'env') };
    fs.mkdirSync(dirs.work, { recursive: true });
    fs.mkdirSync(path.join(dirs.envdir, 'home'), { recursive: true });
    const results = [];
    let next = 0;
    try {
        await Promise.all(Array.from({ length: opts.jobs }, async () => {
            while (next < list.length) {
                const m = list[next];
                next += 1;
                const r = await runOne(m, opts, dirs);
                results.push(r);
                console.log(`${r.status.padEnd(8)} ${m.id}  ${m.what}${r.killedBy?.length ? `   [${r.killedBy.map((t) => t.slice(0, 70)).join(' | ')}]` : ''}${r.why ? `   (${r.why})` : ''}`);
            }
        }));
    } finally {
        // a folder the caller gave is theirs: only what this run made in it goes
        fs.rmSync(dirs.work, { recursive: true, force: true });
        fs.rmSync(dirs.envdir, { recursive: true, force: true });
        if (!opts.scratch) fs.rmSync(scratch, { recursive: true, force: true });
    }
    const killed = results.filter((r) => r.status === 'KILLED').length;
    const survived = results.filter((r) => r.status === 'SURVIVED');
    const bad = results.filter((r) => r.status === 'BAD');
    console.log(`\n${results.length} mutants: ${killed} killed, ${survived.length} survived, ${bad.length} bad`);
    for (const r of survived) console.log(`SURVIVOR ${r.m.id}: ${r.m.what}${r.m.explained ? `  — explained: ${r.m.explained}` : '  — UNEXPLAINED'}`);
    return survived.some((r) => !r.m.explained) || bad.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        process.exitCode = await main(process.argv.slice(2));
    } catch (err) {
        console.error(err.message);
        process.exitCode = 2;
    }
}
