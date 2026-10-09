#!/usr/bin/env node
// tools/overview-mutants.mjs — hand-written mutants of `dy overview products` (src/commands/overview/*.mjs and the one change it needed in the three single commands: they can
// read on a transport they are given), and the runner that applies them one at a time to scratch copies.
//
//   nice -n 15 node tools/overview-mutants.mjs                    run every mutant (3 at a time)
//   nice -n 15 node tools/overview-mutants.mjs --only P01,J03     some of them
//   node tools/overview-mutants.mjs --jobs 2 --timeout 150000 --scratch <dir>
//   node tools/overview-mutants.mjs --list                        the table, nothing is run
//   node tools/overview-mutants.mjs --check                       only look that every `find` occurs exactly once in the file it is for (seconds; nothing is run)
//   node tools/overview-mutants.mjs --show --only P09             also print the end of the test output of each mutant
//
// A mutant is a change of ONE exact piece of one source file (`find` must occur exactly once, else the mutant is BAD and nothing is run). It is applied to a scratch copy of
// this working tree (src, bin, test, package.json) in a directory under the scratch folder (--scratch, default a new folder under the temporary directory), never in the working
// tree, and the test files below are run on it with the hermetic loader: a failing run (or a timeout) means the mutant was KILLED. A mutant that SURVIVES must carry `explained`
// (why no test can see the change); a survivor without one is reported as UNEXPLAINED and the run ends with exit 1. Every child gets DY_CDP_ENDPOINT on a closed port, a missing
// session file and a scratch HOME, so nothing it runs can reach the debugging port of Chrome or a session. Run it under `nice -n 15`.
//
// This tool has nothing to do with tools/paging-mutants.mjs (the concurrent paging) beyond the way it works; each can be dropped without the other.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TESTS = [
    'test/overview-products.test.mjs', 'test/overview-products-join.test.mjs',
    'test/compass-product-list-all.test.mjs', 'test/compass-product-list-concurrency.test.mjs',
    'test/fxg-products-tab.test.mjs', 'test/fxg-products-concurrency.test.mjs', 'test/qianchuan-plan-product-candidates.test.mjs',
];

const MAIN = 'src/commands/overview/products.mjs';
const ERRORS = 'src/errors.mjs';
const JOIN = 'src/commands/overview/products-join.mjs';
const SOURCES = 'src/commands/overview/products-sources.mjs';
const COMPASS = 'src/commands/compass/product-list.mjs';
const TAB = 'src/commands/fxg/products-tab.mjs';
const PICKER = 'src/commands/qianchuan/plan-product-candidates.mjs';
const M = (id, file, what, find, replace, explained) => ({ id, file, what, find, replace, explained });

export const MUTANTS = [
    // ---- the 罗盘 window the header reports (the single command reads the page's date configuration first; test/overview-products.test.mjs)
    M('W01', MAIN, 'the header\'s window leaves out the last day with data and whether the window ends yesterday', "...(dates ? { begin: dates.begin, end: dates.end, latestDate: dates.latestDate, endsYesterday: dates.endsYesterday } : {}),", "...(dates ? { begin: dates.begin, end: dates.end } : {}),"),
    M('W02', MAIN, 'the header says the window ends yesterday whatever the 罗盘 command said', "latestDate: dates.latestDate, endsYesterday: dates.endsYesterday }", "latestDate: dates.latestDate, endsYesterday: true }"),
    M('W03', MAIN, 'the help does not count the date configuration among the 罗盘 requests', "compass 1 for the page's date configuration, then ⌈total / ${COMPASS_PAGE_SIZE}⌉, at least one;", "compass ⌈total / ${COMPASS_PAGE_SIZE}⌉, at least one;"),
    M('W04', COMPASS, 'compass product-list reads its date configuration on a transport of its own when it is given one', "        const window = await readWindow(t, site, filters.window.name);\n        const yesterday", "        const window = await readWindow(transport === null ? t : await makeTransport(site, opts, ctx), site, filters.window.name);\n        const yesterday"),
    // ---- the join
    M('J01', JOIN, 'a number past 2^53 is taken for an id', "if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;", "if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? String(value) : null;"),
    M('J02', JOIN, 'the join is on the number of the id, not its text', '            const key = keys[i];\n            let entry = byId.get(key);', '            const key = String(Number(keys[i]));\n            let entry = byId.get(key);'),
    M('J03', JOIN, 'ids are ordered as text ("9" after "10")', '    if (x.length !== y.length) return x.length - y.length;\n', ''),
    M('J04', JOIN, 'a product a source does not have is 0 in its place', 'row[s] = Object.hasOwn(entry, s) ? entry[s] : null;', 'row[s] = Object.hasOwn(entry, s) ? entry[s] : 0;'),
    M('J05', JOIN, 'a source that was not read gets a null key in every row', 'for (const s of sources) row[s] = Object.hasOwn(entry, s)', 'for (const s of SOURCE_ORDER) row[s] = Object.hasOwn(entry, s)'),
    M('J06', JOIN, '"in" lists every joined source, not the ones that carry the product', "const row = { productId: id, in: sources.filter((s) => Object.hasOwn(entry, s)) };", 'const row = { productId: id, in: [...sources] };'),
    M('J07', JOIN, 'an id twice in one source: the last row wins', '                repeated.add(key);\n                return; // the first row of that id stays', '                repeated.add(key);'),
    M('J08', JOIN, 'inAll counts the products in two sources or more', 'if (carried.length === sources.length) inAll += 1;', 'if (carried.length >= 2) inAll += 1;'),
    M('J09', JOIN, 'onlyIn counts the products in two sources as well', 'if (carried.length === 1) onlyIn[carried[0]] += 1;', 'if (carried.length <= 2) onlyIn[carried[0]] += 1;'),
    M('J10', JOIN, 'a pair counts only the products in exactly those two', 'for (let i = 0; i < carried.length; i += 1) for (let j = i + 1; j < carried.length; j += 1) pairs[pairName(carried[i], carried[j])] += 1;', 'if (carried.length === 2) pairs[pairName(carried[0], carried[1])] += 1;'),
    M('J11', JOIN, 'an id twice in one source is not reported', 'if (repeated.size > 0) duplicateIds[s] = [...repeated].sort(compareIds);', ''),
    M('J12', JOIN, 'the rows are not sorted: the order of first appearance', 'const ids = [...byId.keys()].sort(compareIds);', 'const ids = [...byId.keys()];'),
    M('J13', JOIN, 'a row without a joinable id is joined under null', '        if (key === null) {', '        if (false) {'),
    M('J14', JOIN, 'bySources lists only the combinations that occur', "const bySources = Object.fromEntries(combinations(sources).map((c) => [c.join('+'), 0]));", 'const bySources = {};'),
    // ---- the sources
    M('S01', SOURCES, 'the 抖店 list is read 50 a page', 'export const FXG_PAGE_SIZE = 100;', 'export const FXG_PAGE_SIZE = 50;'),
    M('S02', SOURCES, 'the picker is read 30 a page', 'export const QIANCHUAN_PAGE_SIZE = 50;', 'export const QIANCHUAN_PAGE_SIZE = 30;'),
    M('S03', SOURCES, 'the picker is asked with the filter that leaves out the delivered products', "aweme: plan.aweme, 'include-delivered': true,", 'aweme: plan.aweme,'),
    M('S04', SOURCES, 'the 罗盘 window is not passed on', "args: (plan) => ({ all: true, window: plan.window, concurrency:", 'args: (plan) => ({ all: true, concurrency:'),
    M('S05', SOURCES, 'the 罗盘 list is read for its first page only', "args: (plan) => ({ all: true, window:", 'args: (plan) => ({ window:'),
    M('S06', SOURCES, 'the 抖店 list is read for the 已下架 tab', "args: (plan) => ({ tab: 'all',", "args: (plan) => ({ tab: 'offline',"),
    M('S07', SOURCES, 'the 抖店 concurrency is not passed on', "'max-pages': String(FXG_MAX_PAGES), concurrency: String(plan.concurrency.fxg) }),", "'max-pages': String(FXG_MAX_PAGES) }),"),
    M('S08', SOURCES, 'the picker concurrency is not passed on', 'concurrency: String(plan.concurrency.qianchuan), ...(plan.aavid', '...(plan.aavid'),
    M('S09', SOURCES, 'the 罗盘 concurrency is not passed on', "window: plan.window, concurrency: String(plan.concurrency.compass) }),", 'window: plan.window }),'),
    M('S10', SOURCES, 'the 抖店 concurrency may be 5', "max: FXG_MAX_CONCURRENCY, fallback: 1 }", 'max: 5, fallback: 1 }'),
    M('S11', SOURCES, 'the 罗盘 concurrency defaults to 1', 'fallback: COMPASS_ALL_CONCURRENCY, onHttp: 1 }', 'fallback: 1, onHttp: 1 }'),
    M('S17', SOURCES, 'the 罗盘 concurrency defaults to 4 over HTTP too, where it was not measured', 'fallback: COMPASS_ALL_CONCURRENCY, onHttp: 1 }', 'fallback: COMPASS_ALL_CONCURRENCY, onHttp: COMPASS_ALL_CONCURRENCY }'),
    M('S18', SOURCES, 'the 罗盘 ceiling is told in the single command\'s words, which name filters this command does not have', "    if (reason.reason !== 'ceiling') return reason;", '    return reason;'),
    M('S20', SOURCES, 'the 千川 lane is not given the account named with --aavid', "concurrency: String(plan.concurrency.qianchuan), ...(plan.aavid === undefined ? {} : { aavid: plan.aavid }),", 'concurrency: String(plan.concurrency.qianchuan),'),
    M('S19', SOURCES, 'every 罗盘 reason is rewritten, not the ceiling alone', "    if (reason.reason !== 'ceiling') return reason;", "    if (reason.reason === 'ceiling' || reason.reason !== 'ceiling') return { ...reason, message: 'x' };"),
    M('S12', SOURCES, 'the picker concurrency defaults to 2', "max: QIANCHUAN_MAX_CONCURRENCY, fallback: 1 }", 'max: QIANCHUAN_MAX_CONCURRENCY, fallback: 2 }'),
    M('S13', SOURCES, 'a list that stopped at its page cap is called a short read', 'if (result.pages >= maxPages) {', 'if (result.pages > maxPages) {'),
    M('S14', SOURCES, 'the 抖店 page cap is 101', 'export const FXG_MAX_PAGES = 100;', 'export const FXG_MAX_PAGES = 101;'),
    M('S15', SOURCES, 'the picker\'s account facts and caveats are not kept', "detail: (result) => pick(result, ['aweme', 'summary', 'caveats']),", 'detail: () => ({}),'),
    M('S16', SOURCES, 'a repeated id is not a reason', 'if (Array.isArray(result.duplicateIds) && result.duplicateIds.length > 0) {', 'if (false) {'),
    // ---- the order of a run: prepare, read
    M('P01', MAIN, 'the three sources are read one after another', 'const results = await Promise.all(prepared.map((p) => readOne(p, plan, ctx, control)));', 'const results = [];\n        for (const p of prepared) results.push(await readOne(p, plan, ctx, control));'),
    M('P02', MAIN, 'the sites are prepared one after another', 'const settled = await Promise.allSettled(lanes.map((lane) => prepare(lane, opts, ctx)));', 'const settled = [];\n    for (const lane of lanes) settled.push(...await Promise.allSettled([prepare(lane, opts, ctx)]));'),
    M('P03', MAIN, 'a site that could not be prepared does not stop the run', '    if (failures.length > 0) {\n        for (const r of settled)', '    if (false) {\n        for (const r of settled)'),
    M('P04', MAIN, 'the tab is not looked up before the reads', '        await t.connect?.();\n', ''),
    M('P05', MAIN, 'the 千川 account is not looked up before the reads', "        if (lane.id === 'qianchuan') await qianchuanContext(t, opts);", ''),
    M('P06', MAIN, 'every site is given every expectation typed', 'for (const [field, flag] of Object.entries(EXPECT_FLAG)) if (!checks.includes(field)) delete mine[flag];', 'void checks;'),
    M('P07', MAIN, 'the transports of the sites that were prepared are left open when another fails', '        for (const r of settled) if (r.status === \'fulfilled\') r.value.t.close?.();\n', ''),
    M('P08', MAIN, 'the transports are not closed at the end of the run', '        for (const p of prepared) p.t.close?.();', '        void prepared;'),
    M('P09', MAIN, 'a request is let through after the run was stopped', '        if (control.stopped !== null) throw stoppedError(control.stopped);\n', ''),
    M('P10', MAIN, 'a wall is seen only when its source has finished waiting for its other requests', '        const error = await stopSignal(t, lane.site, req, answered);\n        if (error !== null) control.meet(lane.id, error);', '        const error = null;\n        if (error !== null) control.meet(lane.id, error);'),
    M('P11', MAIN, 'the requests of a source are not counted', '        calls.n += 1;\n', ''),
    M('P12', MAIN, 'any error of a request stops the whole run', 'const isStop = (error) => error instanceof DyError && (error.exitCode === EXIT.RISK || error.exitCode === EXIT.AUTH);', 'const isStop = (error) => error instanceof DyError;'),
    M('P13', MAIN, 'a wall the guard saw does not end the run when its source did not end with it (a source that swallowed the answer)', '...control.seen.map((x) => x.error)];', '...[]];'),
    M('P35', MAIN, 'answers after the run was stopped are not looked at: a wall that answers after a login that is gone is lost', '        const error = await stopSignal(t, lane.site, req, answered);\n        if (error !== null) control.meet(lane.id, error);', '        const error = control.stopped === null ? await stopSignal(t, lane.site, req, answered) : null;\n        if (error !== null) control.meet(lane.id, error);'),
    M('P45', MAIN, 'a wall or a login that request() itself throws is not seen by the guard', '            if (isStop(error) && !error.runStopped) control.meet(lane.id, error);\n            throw error;', '            throw error;'),
    M('P46', MAIN, 'the transports are not told to send no more when the run is stopped', '            for (const t of transports) t.halt?.(`the run was stopped when ${stopWording(control.stopped)}`);\n', ''),
    M('P47', MAIN, 'the last wall or login to be met is the one that stopped the run (and halts the transports again)', '            if (control.stopped !== null) return;\n            control.stopped = { source, error };', '            control.stopped = { source, error };'),
    M('P48', MAIN, 'a request the transport did not send is counted as a request of the source', '        if (answered?.sent === false) calls.n -= 1;\n', ''),
    M('P49', MAIN, 'the note blames the site that met the first stop, not the one whose error the run ends with', 'const source = results.find((r) => !r.ok && r.error === error)?.lane.id ?? control.seen.find((x) => x.error === error)?.source ?? control.stopped?.source;', 'const source = control.stopped?.source ?? results.find((r) => !r.ok && r.error === error)?.lane.id;'),
    M('P50', MAIN, 'a crash of a source is thrown before a wall that another source met is looked at', '        const stop = stopErrorOf(control, results);\n        if (stop !== null) {\n            noteStop(stop, control, results, plan, ctx);\n            throw stop;\n        }\n        const bug = results.find((r) => r.bug !== undefined);\n        if (bug) throw bug.bug;\n', '        const bug = results.find((r) => r.bug !== undefined);\n        if (bug) throw bug.bug;\n        const stop = stopErrorOf(control, results);\n        if (stop !== null) {\n            noteStop(stop, control, results, plan, ctx);\n            throw stop;\n        }\n'),
    M('P51', MAIN, 'the stack of a source that crashed while a wall stopped the run is not told', '            ctx.note(`[INTERNAL] ${r.bug?.stack || r.bug}`);\n', ''),
    M('P52', MAIN, 'a wall or login a source ended with that no request answered does not stop the other sources', '        if (isStop(error) && !error.runStopped) control.meet(lane.id, error);\n        return { lane, ok: false, error, requests: calls.n, ms };', '        return { lane, ok: false, error, requests: calls.n, ms };'),
    M('P53', MAIN, 'the default number of requests in flight does not depend on how they travel', "positiveInt(opts, c.option, kind === 'http' ? (c.onHttp ?? c.fallback) : c.fallback)", 'positiveInt(opts, c.option, c.fallback)'),
    M('P54', MAIN, 'a crashed source is not named in what the terminal is told when the run stopped', "            ctx.note(`  ${r.lane.id.padEnd(9)} crashed — INTERNAL, ${r.requests} requests`);\n", ''),
    M('P55', MAIN, 'the reads of a failed source are not counted in requests.reads', 'reads: results.reduce((n, r) => n + r.requests, 0)', 'reads: results.reduce((n, r) => n + (r.ok ? r.requests : 0), 0)'),
    M('P56', MAIN, 'one site that cannot be prepared is wrapped in the sentence that names several', '    if (failures.length === 1) return failures[0].error;\n', ''),
    M('P57', MAIN, 'the exit code is 1 only when every requested source failed', "const exitCode = requested.some((id) => sources[id].status === 'failed') ? EXIT.FAILURE : EXIT.OK;", "const exitCode = requested.every((id) => sources[id].status === 'failed') ? EXIT.FAILURE : EXIT.OK;"),
    M('P58', MAIN, 'the run is complete when no source failed, whether or not the rest are complete', 'complete: requested.every((id) => sources[id].complete === true),', "complete: requested.every((id) => sources[id].status !== 'failed'),"),
    M('P14', MAIN, 'a login that is gone beats a wall in what the run ends with', '    return candidates.find((e) => e.exitCode === EXIT.RISK) ?? candidates.find((e) => e.exitCode === EXIT.AUTH) ?? null;', '    return candidates.find((e) => e.exitCode === EXIT.AUTH) ?? candidates.find((e) => e.exitCode === EXIT.RISK) ?? null;'),
    M('P15', MAIN, 'an incomplete source makes the exit code 1', "const exitCode = requested.some((id) => sources[id].status === 'failed') ? EXIT.FAILURE : EXIT.OK;", "const exitCode = requested.some((id) => sources[id].complete !== true) ? EXIT.FAILURE : EXIT.OK;"),
    M('P16', MAIN, 'the run is complete when one source is', 'complete: requested.every((id) => sources[id].complete === true),', 'complete: requested.some((id) => sources[id].complete === true),'),
    M('P17', MAIN, '--print prints no rows', '                ? { ...header, rows: joined.rows }', '                ? { ...header, rowsShown: false }'),
    M('P18', MAIN, 'the rows are printed without --print', ": { ...header, rowsShown: false, note: 'the rows are not shown:", ": { ...header, rows: joined.rows, note: 'the rows are not shown:"),
    M('P19', MAIN, '--out and --print are allowed together', "if (opts.print === true && opts.out !== undefined) throw usageError(", 'if (false) throw usageError('),
    M('P20', MAIN, '--out is not checked before the reads', "const destination = opts.out === undefined ? null : checkDestination(opts.out, { force: opts.force === true, option: '--out' });", 'const destination = opts.out === undefined ? null : { path: path.resolve(opts.out) };'),
    M('P21', MAIN, '--window is not checked', "if (!Object.hasOwn(WINDOWS, window)) throw usageError(", 'if (false) throw usageError('),
    M('P22', MAIN, '--aavid without --aweme is accepted', "for (const o of ['aavid', 'qianchuan-concurrency']) {", "for (const o of ['qianchuan-concurrency']) {"),
    M('P23', MAIN, 'an expectation no site of the run can check is accepted', 'if (opts[flag] !== undefined && !sites.some(', 'if (false && !sites.some('),
    M('P24', MAIN, 'the HTTP form of the single commands is not asked about', 'for (const lane of lanes) chooseTransport(opts, { ...ctx, command: lane.name }, { read: true });', 'void lanes;'),
    M('P25', MAIN, 'the time of a source is the clock itself, not the time it took', '        return { lane, ok: true, result, requests: calls.n, ms: clockOf(ctx) - started };', '        return { lane, ok: true, result, requests: calls.n, ms: clockOf(ctx) };'),
    M('P26', MAIN, 'the transports are listed in the order they were made', 'ctx.transports?.sort((a, b) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size));', 'void order;'),
    M('P27', MAIN, 'the least urgent error of several sites is the one the run exits with', 'urgencyOf(f.error) < urgencyOf(best.error) ? f : best', 'urgencyOf(f.error) > urgencyOf(best.error) ? f : best'),
    M('P28', MAIN, 'sites that failed in the same words are each named with their words', 'groups.set(f.error.message, [...(groups.get(f.error.message) ?? []), f.lane.site.id]);', 'groups.set(`${f.lane.site.id}: ${f.error.message}`, [f.lane.site.id]);'),
    M('P29', MAIN, 'the 千川 source is read without --aweme', "SOURCE_ORDER.filter((id) => id !== 'qianchuan' || asked)", 'SOURCE_ORDER.filter(() => true)'),
    M('P30', MAIN, 'a source that was not read counts as requested', 'const NOT_READ = Object.freeze({ requested: false,', 'const NOT_READ = Object.freeze({ requested: true,'),
    M('P31', MAIN, 'a failed source gets a null key in every row', 'if (described.keyed !== null) read[id] = described.keyed;', 'read[id] = described.keyed ?? { rows: [], keys: [] };'),
    M('P32', MAIN, 'an expectation that is not digits is refused once per site, not once', 'expectedFrom(opts); // a flag that is not digits is one usage error here, not one per site', 'void expectedFrom;'),
    M('P33', MAIN, 'the terminal is not told what became of each source when the run stopped', "        ctx.note(`  ${r.lane.id.padEnd(9)} ${said}, ${s.requests} requests`);", ''),
    M('P34', MAIN, 'a source that failed is said as stopped', "r.error.runStopped === true ? 'stopped' : 'failed'", "'stopped'"),
    M('P36', MAIN, 'the header gives the window without the dates the 罗盘 command answered with', 'const dates = compass?.ok ? compass.result.window : undefined;', 'const dates = undefined;'),
    M('P37', MAIN, 'the identity requests of the run are not counted', "identity: prepared.filter((p) => p.t.identityCheck !== undefined).length", 'identity: 0'),
    M('P38', MAIN, 'the reads of the run are not counted', 'reads: results.reduce((n, r) => n + r.requests, 0)', 'reads: 0'),
    M('P39', MAIN, 'the header says every site was not checked', 'p.t.identityCheck?.verdict ?? VERDICT.NOT_CHECKED', 'VERDICT.NOT_CHECKED'),
    M('P40', MAIN, 'a source\'s own wall or login error is not looked at: the run ends with what the guard saw first', '...results.filter((r) => !r.ok && r.error && !r.error.runStopped).map((r) => r.error), ', ''),
    M('P41', MAIN, 'a wall does not end the run: the result is made and printed', '            throw stop;', "            ctx.note('stopped');"),
    M('P42', ERRORS, 'another login than expected is more urgent than a wall in what the run ends with', 'const URGENCY = [EXIT.RISK, EXIT.IDENTITY, EXIT.AUTH];', 'const URGENCY = [EXIT.IDENTITY, EXIT.RISK, EXIT.AUTH];'),
    M('P43', MAIN, 'a bug while a site is prepared is told as a site that could not be prepared', '        const bug = failures.find((f) => !(f.error instanceof DyError));\n        if (bug) throw bug.error;\n', ''),
    M('P44', ERRORS, 'a login that is gone is more urgent than another login than expected', 'const URGENCY = [EXIT.RISK, EXIT.IDENTITY, EXIT.AUTH];', 'const URGENCY = [EXIT.RISK, EXIT.AUTH, EXIT.IDENTITY];'),
    // ---- reading on a transport that was given
    M('I01', TAB, 'fxg products-tab closes the transport it was given', '        if (transport === null) t.close();', '        t.close();'),
    M('I02', COMPASS, 'compass product-list closes the transport it was given', '        if (transport === null) t.close();', '        t.close();'),
    M('I03', PICKER, 'qianchuan plan-product-candidates closes the transport it was given', '        if (transport === null) t.close();', '        t.close();'),
    M('I04', TAB, 'fxg products-tab makes a transport of its own when one is given', 'const t = transport ?? await makeTransport(site, opts, ctx);', 'const t = await makeTransport(site, opts, ctx);'),
    M('I05', COMPASS, 'compass product-list makes a transport of its own when one is given', 'const t = transport ?? await makeTransport(site, opts, ctx);', 'const t = await makeTransport(site, opts, ctx);'),
    M('I06', PICKER, 'qianchuan plan-product-candidates makes a transport of its own when one is given', 'const t = transport ?? await makeTransport(site, opts, ctx);', 'const t = await makeTransport(site, opts, ctx);'),
    M('I07', TAB, 'fxg products-tab leaves its transport open when it made it itself', '        if (transport === null) t.close();', '        if (transport !== null) t.close();'),
    // ---- the words of the help that carry measured facts
    M('H01', MAIN, 'the help says the 罗盘 times of 8 in flight are 6.4 s', '8 in flight 6.4 s', '8 in flight 6.5 s'),
    M('H02', MAIN, 'the help does not say the plan list cannot tell which product is held', 'so that list cannot tell which product is held', 'so that list can tell which product is held'),
    M('H03', MAIN, 'the help does not say the 抖店 concurrency was not measured', '(default ${FXG.fallback}: one after another). NOT measured on this endpoint', '(default ${FXG.fallback}: one after another). Measured on this endpoint'),
    M('H04', MAIN, 'the help says the counts of the join are over all three sources', 'are over the sources actually joined, which join.sources lists', 'are over all three sources'),
    M('H05', MAIN, 'the help says null in an incomplete source means the product is not in the source', 'null says "not among the rows that were read"', 'null says "not in this source"'),
    M('H06', MAIN, 'the help says the 罗盘 default is 4 over HTTP too', '(default ${COMPASS.fallback} on the page transport, ${COMPASS.onHttp} over --transport http)', '(default ${COMPASS.fallback})'),
    M('H07', MAIN, 'the help says a wall and a login are equal in what the run ends with', 'a wall rather than a login that is gone, whichever site and page met each', 'a wall or a login that is gone, whichever came first'),
    M('H08', MAIN, 'the help says the error of a list is the lowest page\'s', 'the error is the most urgent of the pages that failed\n                             (a wall, then a login that is gone, then the rest) and, of equal urgency, the lowest page\'s', 'the error is the lowest page\'s'),
];

function parse(argv) {
    const o = { only: null, jobs: 3, timeout: 240000, check: false, list: false, show: false, scratch: null };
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
    const scratch = opts.scratch ? path.resolve(opts.scratch) : fs.mkdtempSync(path.join(os.tmpdir(), 'dy-overview-mutants-'));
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
