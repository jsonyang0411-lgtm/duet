// `dy overview products`: the whole picture of the shop's products in one run — the 抖店 catalogue, the 罗盘 figures and (for one 抖音号) the 千川 picker's availability, joined
// on the product id. Read only. A pure tool: it selects nothing, ranks nothing, recommends nothing and drops no row.
//
// WHAT IT DOES. Three listings are read AT THE SAME TIME — each site has its own tab, its own transport and its own limits, so they do not wait for each other — and
// joined in memory (products-join.mjs, a full outer join on the product id as text):
//   fxg        `fxg products-tab --tab all`, page size 100                                   the catalogue
//   compass    `compass product-list --all --window <w>`                                      the figures of the window
//   qianchuan  `qianchuan plan-product-candidates --include-delivered`, page size 50, --aweme  which product can be put in a plan, and which plans hold it
// Each is read by the single command's own `run` on a transport this command prepared (products-sources.mjs): the requests, the paging, the checks and the projection are
// theirs, and a source's rows are exactly the rows that command prints. WHICH PLAN HOLDS A PRODUCT is the picker's word (existingPlans, inShopPlan, available,
// unavailableBecause, grayOut), not a plan list's: measured on 2026-10-09 the picker names more existing 全域 plans holding products than `qianchuan uni-campaigns` lists.
//
// THE ORDER OF A RUN. (1) Every option is checked, and --out is checked, before anything is opened. (2) PREPARE, one transport per site, at the same time: the transport is made
// (with --expect-*, its identity is asked ONCE per site, here — one read-only GET per site, not one per source), the page transport finds or opens the site's tab, and for
// 千川 the advertiser account is looked up. A site that cannot be prepared (no tab, a login page, another login than expected, no account) is named and NOTHING is read from
// any site: the run does not start with two sources and let the third fail after they are done. (3) READ, the three sources at the same time. (4) Join, write.
//
// THE 罗盘 WINDOW. `compass product-list` reads the page's date configuration (GET data_range_v2) before its list and takes the window the page's picker takes: the 7 / 1 / 30 days ending the last day the
// platform has data for — yesterday, except in the early hours, when the platform has not got yesterday's data yet and the window ends the day before. That read is the 罗盘 source's first request on its own
// transport, one for the run, counted in the source's requests; its failure is a failure of the 罗盘 source like any other (a wall or a login that is gone stops the whole run, below). The source's note
// (WINDOW_NOT_YESTERDAY) reaches the terminal as the single command writes it, and the header's window says it too (latestDate, endsYesterday).
//
// FAILURES. A source that fails is marked failed in the header (its error said) and the other sources' rows are still returned; the exit code is 1. A wall (76) or a login that
// is gone (77) on any site is another matter: it stops the WHOLE run. No site starts another request (a request already in flight cannot be taken back and is waited for; over HTTP
// the requests that wait for their turn in a transport's pacing queue are not sent either: every transport is halted), nothing is retried, and the run ends with that error — a wall
// before a login that is gone, whichever site and page met them — and has no result, not even the rows of a source that had finished (the terminal is told what became of each
// source). A source that crashes (a bug, not a platform answer) ends the run as INTERNAL; if a wall or a login was met meanwhile the run ends with that instead and the crash is told
// on stderr with its stack. A source that is incomplete (its single command says complete: false) is reported with its reasons and the run exits 0, as the single commands do.
//
// THE OUTPUT. The rows are the shop's business figures: they go to a file with --out (mode 0600, outside every git working tree, never written over unless --force) or, when
// you want to see them, to the terminal with --print. Otherwise only the header is printed: the counts, each source's status, the join's counts — never a row.
//
// SEEN LIVE (2026-10-09, docs/VALIDATION.md section 41; read only, the page transport, from a clean export of the branch head, the identity expectation from a baseline file, MATCH on the three sites):
// the three sources at once with --aweme, and the two sources without it; every source's total, count and pages equal the single command's, and every block equal to the single command's row for the
// same product. NOT SEEN: --transport http (the three sources over HTTP), the stop at a wall or a login that is gone (offline only: nothing that can, or should, be made to happen on demand), and
// several pages at a time on the 抖店 list and on the picker (not measured: their default is one after another).

import { positiveInt } from '../../args.mjs';
import { DyError, EXIT, urgencyOf, usageError } from '../../errors.mjs';
import { EXPECT_FLAG, IDENTITY_SOURCES, VERDICT, expectedFrom } from '../../identity.mjs';
import { checkDestination, writePrivateFile } from '../../private-file.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS, chooseTransport, transportKind } from '../../transports.mjs';
import { readJson } from '../../read.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from '../qianchuan/common.mjs';
import { awemeOption } from '../qianchuan/plan-product-candidates.mjs';
import { SOURCE_ORDER, joinProducts, keysOf } from './products-join.mjs';
import {
    COMPASS_MAX_PAGES, COMPASS_PAGE_SIZE, DEFAULT_WINDOW, FXG_MAX_PAGES, FXG_PAGE_SIZE, QIANCHUAN_MAX_PAGES, QIANCHUAN_PAGE_SIZE, SOURCES, WINDOWS, WINDOW_KINDS,
} from './products-sources.mjs';

export const options = {
    window: { type: 'string' }, aweme: { type: 'string' },
    'fxg-concurrency': { type: 'string' }, 'compass-concurrency': { type: 'string' }, 'qianchuan-concurrency': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' },
    out: { type: 'string' }, force: { type: 'boolean' }, print: { type: 'boolean' },
};

const FXG = SOURCES.fxg.concurrency;
const COMPASS = SOURCES.compass.concurrency;
const QIANCHUAN = SOURCES.qianchuan.concurrency;

export const help = `dy overview products — every product of the shop across 抖店, 罗盘 and 千川 in one table, joined on the product id (read only)

Reads three listings at the same time (each site has its own tab and its own limits, so they do not wait for each other) and joins them in memory on the product id. It
selects nothing: no filter, no ranking, no recommendation, and no product is dropped.
  fxg        the catalogue: \`fxg products-tab --tab all\`, ${FXG_PAGE_SIZE} rows a page
  compass    the figures: \`compass product-list --all\` for --window, ${COMPASS_PAGE_SIZE} rows a page
  qianchuan  the picker: \`qianchuan plan-product-candidates --include-delivered\` for --aweme, ${QIANCHUAN_PAGE_SIZE} rows a page — read only with --aweme; without it the rows have no
             qianchuan key and the header says the source was not read
Each source is read by that single command's own code, so a source's rows are exactly the rows that command prints. The join is a full outer join on the product id as TEXT
(an id has 19 digits, more than a number holds): one row per product id seen in ANY source — { productId, in, fxg, compass, qianchuan } — where "in" lists the sources that
carry it and a block is the single command's row for that product, unchanged. A product a source does not have is null in that source's place (never 0); a source that was not
read, or failed, has no key in the rows at all (absent says nothing; null says "not in this source"). The rows are in product id order, not in any source's order.
The counts of the join (inAll, pairs, onlyIn, bySources) are over the sources actually joined, which join.sources lists: with 罗盘 failed, inAll means in 抖店 and in 千川. In a source that
is incomplete null says "not among the rows that were read": only the header (status, incomplete) says the source is not whole, the rows carry no marker. A product id that one source
carries on two rows keeps that source's first row; the id is listed in join.duplicateIds and the source is incomplete (no product is dropped; the later row of the id is). Nothing checks
that the three logins are one shop unless --expect-shop-id is given: logins of three shops would show up only as a join with next to nothing in all three.
Which 千川 plan holds a product is the PICKER's word — existingPlans, inShopPlan, available, unavailableBecause, grayOut — and not a plan list's: on 2026-10-09 the picker
named more existing 全域 plans holding products than \`qianchuan uni-campaigns\` lists, so that list cannot tell which product is held.
Example — the rows go to a private file outside the repository, the terminal gets the counts:
  node bin/dy.mjs overview products --aweme <the 抖音号's userId> --expect-shop-id <the shop's id> --out ~/overview.json

  --window <w>               the 罗盘 window: ${WINDOW_KINDS.join(' | ')} (default ${DEFAULT_WINDOW}), as \`compass product-list\`: the 7 / 1 / 30 days ending the last day the platform has data for — usually yesterday, in the
                             early hours the day before — as the page's date picker takes it from its date configuration, which the 罗盘 source reads first (one request); when the window does not end yesterday one
                             note says so on stderr
  --aweme <id>               the 抖音号 (its user id: the "userId" of \`qianchuan aweme-accounts\`) the picker is asked about; reads the 千川 source. Used in the requests
                             only: neither the result nor a message of this command repeats it
  --aavid <id>               the 千川 advertiser account (default: the aavid in the open 千川 tab's URL; with --transport http, the one saved in the session). Only with --aweme
  --fxg-concurrency <n>      page requests in flight at once on the 抖店 list, 1 to ${FXG.max} (default ${FXG.fallback}: one after another). NOT measured on this endpoint
  --compass-concurrency <n>  page requests in flight at once on the 罗盘 list, 1 to ${COMPASS.max} (default ${COMPASS.fallback} on the page transport, ${COMPASS.onHttp} over --transport http). Measured 2026-10-09 (page transport,
                             the whole list, each time complete): 4 in flight 9.4 s, 8 in flight 6.4 s, against about 39 s one after another (2026-10-08); over HTTP it was not
                             measured, so there the default is one after another
  --qianchuan-concurrency <n>  page requests in flight at once on the picker, 1 to ${QIANCHUAN.max} (default ${QIANCHUAN.fallback}: one after another). NOT measured on this endpoint
                             Within a list the single commands' rule holds for all three: page 1 is read alone (its answer gives the total), the pages are put together in page
                             order, whatever order they answer in, and a request that fails stops new requests from starting (over HTTP the ones still waiting for their turn in the
                             transport's pause between requests are not sent either), the ones in flight are waited for, and the error is the most urgent of the pages that failed
                             (a wall, then a login that is gone, then the rest) and, of equal urgency, the lowest page's. The lists of different sites are in flight together whatever
                             these say.
  --no-open                  do not open a background tab when a site has none open
${TRANSPORT_HELP}  --out <file>               write the whole result — the header and the rows — to this file: mode 0600, outside every git working tree and this tool's directory, never
                             written over unless --force. The terminal then gets the counts as lines on stderr, and no JSON and no row
  --force                    replace --out when it already exists as a regular file
  --print                    put the rows in the printed result too (the shop's business figures: they are on the terminal then). Not with --out

Output. Without --out and --print only the header is printed — never a row. The header: complete (every source that was read is complete), window (kind, label, dateType and, when 罗盘 was read, the
dates its list was asked for: begin, end, and window.latestDate and window.endsYesterday — the platform's last day with data and whether the window ends yesterday), sources (per source: command,
status ok | incomplete | failed, total, returned, pages, complete, incomplete reasons, requests, ms, concurrency, error, detail; "requested": false for a source that
was not read), join (products, inAll, pairs, onlyIn, bySources, and duplicateIds when a source carried an id twice), identity (per site), requests and ms. A source's own
detail is what its single command says that the rows need to be read right (the 罗盘 thresholds, the 千川 account facts, summary and caveats).

Requests of one run: fxg ⌈total / ${FXG_PAGE_SIZE}⌉, at least one (pages from 0); compass 1 for the page's date configuration, then ⌈total / ${COMPASS_PAGE_SIZE}⌉, at least one; qianchuan 2 start-up reads (user/info, get-whitelist), the
抖音号 list (10 a page, until the 抖音号 is found: one page when it is among the first 10) and ⌈total / ${QIANCHUAN_PAGE_SIZE}⌉ pages; and, with --expect-shop-id, one identity GET per site before any
list is read. At most ${FXG_MAX_PAGES} pages are read of the 抖店 list, ${QIANCHUAN_MAX_PAGES} of the picker and ${COMPASS_MAX_PAGES} of the 罗盘 list; a longer list is reported incomplete (reason
page-cap for the 抖店 list and the picker, ceiling for the 罗盘 list), never cut silently.
Times measured on the platform (read only, page transport; docs/VALIDATION.md section 41, 2026-10-09): the 罗盘 list as above (4 in flight: 8.0 s inside this command). The 抖店 list answered its page
size ${FXG_PAGE_SIZE} on the 全部 tab, the tab this command reads (with \`fxg products-tab --tab all\`: sections 36 and 41), and was read in 9.9 s, one page after another; the picker answered its
${QIANCHUAN_PAGE_SIZE} and was read in 16.8 s, one page after another. The three read at the same time took as long as the slowest part (the picker) and 0.56 s of preparing; without --aweme (two
sources) the whole run took 7.9 s. Each source's ms is in the result.

Order of a run. The options and --out are checked first (nothing is opened). Then each site is prepared at the same time — its transport, its tab, with --expect-* its identity
(once per site: --expect-shop-id on all three sites, --expect-user-id on 罗盘 and 千川, --expect-aavid on 千川), for 千川 the advertiser account — and a site that cannot be
prepared (no tab, a login page, another login than expected: exit 79, no account) is named before ANY list is read, on any site. Then the three are read. A source that fails is
marked failed and the other sources' rows are still returned (exit 1). A verification or rate-limit wall (76) or a login that is gone (77) on any site stops the whole run: no
site starts another request (over HTTP not even the ones that wait for their turn in a transport's pause between requests), the ones in flight are waited for, nothing is retried, and
the run ends with that error — a wall rather than a login that is gone, whichever site and page met each — and NO result, not even the rows of a source that had finished (stderr says
what became of each source). A source that crashes (an internal error, not the platform's) ends the run as INTERNAL with its stack on stderr, unless a wall or a login that is gone was met:
the run ends with that and the stack is told all the same. A source that is incomplete is reported with its reasons and the run exits 0, as the single commands do. Exit codes: 0 ok (also
with an incomplete source), 1 a source failed or a site could not be prepared, 2 usage, 76 wall, 77 login, 79 another login than expected.
--transport http: allowed where the three single commands allow it (none is in the list of commands with no HTTP form); the pages after the first of the 罗盘 list, the 抖店 tab
list and the picker were not run over HTTP, and several pages at a time over HTTP was not measured: each site's transport spaces its requests by its own pause (DY_HTTP_MIN_INTERVAL_MS)
and the 罗盘 list is read one page after another unless --compass-concurrency says more. This command was run on the platform over the page transport only (section 41); over HTTP it has not been run.
`;

// ---------------------------------------------------------------------------------------------------------------------
// The options

const clockOf = (ctx) => (typeof ctx?.now === 'function' ? ctx.now() : Date.now());

/**
 * Everything the options say, checked before anything is opened or asked: { window, aweme, aavid, concurrency, lanes, print, destination, force }. `lanes` are the sources this
 * run reads, in SOURCE_ORDER. A usage error (exit 2) sends nothing, opens nothing and writes nothing.
 */
function planOf(opts, ctx) {
    const window = opts.window === undefined ? DEFAULT_WINDOW : opts.window;
    if (!Object.hasOwn(WINDOWS, window)) throw usageError(`--window must be one of ${WINDOW_KINDS.join(' | ')} (got ${JSON.stringify(String(window)).slice(0, 40)})`);
    checkAccountOption(opts);
    const asked = opts.aweme !== undefined;
    const aweme = asked ? awemeOption(opts) : undefined;
    if (!asked) {
        // an option that goes with the 千川 source, given where that source is not read, would be silently unused: refused
        for (const o of ['aavid', 'qianchuan-concurrency']) {
            if (opts[o] !== undefined) throw usageError(`--${o} goes with the 千川 source, which is read only with --aweme`);
        }
    }
    // how the requests travel decides how many are in flight by default: the 罗盘 list's 4 was measured on the page transport only (the transport itself is chosen and checked below)
    const kind = transportKind(opts, ctx.env ?? {}, { read: true });
    const concurrency = {};
    for (const id of SOURCE_ORDER) {
        const c = SOURCES[id].concurrency;
        const n = positiveInt(opts, c.option, kind === 'http' ? (c.onHttp ?? c.fallback) : c.fallback);
        if (n > c.max) throw usageError(`--${c.option} must be at most ${c.max}`);
        concurrency[id] = n;
    }
    const lanes = SOURCE_ORDER.filter((id) => id !== 'qianchuan' || asked).map((id) => SOURCES[id]);
    // An expectation typed for this run must be one a site this run reads can check (the check itself is made per site, in prepare()): else it would go unchecked.
    expectedFrom(opts); // a flag that is not digits is one usage error here, not one per site (the environment's values are judged per site, where they apply)
    const sites = lanes.map((l) => l.site.id);
    for (const [field, flag] of Object.entries(EXPECT_FLAG)) {
        if (opts[flag] !== undefined && !sites.some((id) => IDENTITY_SOURCES[id].fields.includes(field))) {
            throw usageError(`--${flag} cannot be checked on the sites this run reads (${sites.join(', ')})`,
                field === 'advertiserId' ? 'The advertiser account is checked on 千川, which is read only with --aweme.' : '');
        }
    }
    // HTTP: each single command decides whether it has an HTTP form (the table of commands with none); this command keeps no table of its own.
    for (const lane of lanes) chooseTransport(opts, { ...ctx, command: lane.name }, { read: true });
    if (opts.print === true && opts.out !== undefined) throw usageError('give --out or --print, not both: with --out the rows go to the file and only the counts are said');
    if (opts.force === true && opts.out === undefined) throw usageError('--force applies to --out');
    // the destination before anything is read: a usage error costs nothing, and a result that cannot be saved is not found out after a minute of reading
    const destination = opts.out === undefined ? null : checkDestination(opts.out, { force: opts.force === true, option: '--out' });
    return { window, aweme, aavid: opts.aavid, concurrency, lanes, print: opts.print === true, destination, force: opts.force === true };
}

/** The options a site's transport is made with: an expectation typed for this run that the site cannot check is left out of its precheck (another site checks it). */
function optionsFor(site, opts) {
    const checks = IDENTITY_SOURCES[site.id].fields;
    const mine = { ...opts };
    for (const [field, flag] of Object.entries(EXPECT_FLAG)) if (!checks.includes(field)) delete mine[flag];
    return mine;
}

// ---------------------------------------------------------------------------------------------------------------------
// Phase 1: prepare every site

/**
 * One error for the sites that could not be prepared: the error itself when it is one site's, else one that names every site (sites that failed in the same words are named
 * together) and carries the most urgent code and exit code. Nothing was read.
 */
function preparationError(failures) {
    if (failures.length === 1) return failures[0].error;
    const urgent = failures.reduce((best, f) => (urgencyOf(f.error) < urgencyOf(best.error) ? f : best));
    const groups = new Map();
    for (const f of failures) groups.set(f.error.message, [...(groups.get(f.error.message) ?? []), f.lane.site.id]);
    const parts = [...groups].map(([message, sites]) => `${sites.join(', ')}: ${message}`);
    return new DyError(urgent.error.code, `${failures.length} sites could not be prepared and nothing was read — ${parts.join(' | ')}`, { exitCode: urgent.error.exitCode, hint: urgent.error.hint });
}

/** One site: its transport (made, and checked when an expectation applies), its tab, and for 千川 the account the run acts as. Resolves { lane, t }; closes what it made when it throws. */
async function prepare(lane, opts, ctx) {
    const t = await makeTransport(lane.site, optionsFor(lane.site, opts), ctx);
    try {
        await t.connect?.();
        // the account to act as: a usage error when there is none, said now and not after the other lists are read
        if (lane.id === 'qianchuan') await qianchuanContext(t, opts);
    } catch (error) {
        t.close?.();
        throw error;
    }
    return { lane, t };
}

/**
 * Every site prepared at the same time. All of them or none: when one cannot be prepared the others are closed and the run stops with an error that names it (or them), before
 * any list is read — and, with an expectation, after the identity of every site has been asked, so that no site is read when another is not the login expected.
 */
async function prepareAll(lanes, opts, ctx) {
    const settled = await Promise.allSettled(lanes.map((lane) => prepare(lane, opts, ctx)));
    const failures = settled.flatMap((r, i) => (r.status === 'rejected' ? [{ lane: lanes[i], error: r.reason }] : []));
    if (failures.length > 0) {
        for (const r of settled) if (r.status === 'fulfilled') r.value.t.close?.();
        const bug = failures.find((f) => !(f.error instanceof DyError));
        if (bug) throw bug.error;
        throw preparationError(failures);
    }
    const prepared = settled.map((r) => r.value);
    // the transports in the order of the sources, whatever order they were made in: the `transport` block of the result lists them in this order
    const order = new Map(prepared.map((p, i) => [p.t, i]));
    ctx.transports?.sort((a, b) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size));
    return prepared;
}

// ---------------------------------------------------------------------------------------------------------------------
// Phase 2: read

/** Whether an error is the platform's wall or its word that the login is gone: the two things that stop the WHOLE run. */
const isStop = (error) => error instanceof DyError && (error.exitCode === EXIT.RISK || error.exitCode === EXIT.AUTH);

/** What a stop was, in words: the site that met it and what it met. */
const stopWording = (by) => `${by.source} answered with ${by.error.exitCode === EXIT.RISK ? 'a verification or rate-limit wall' : 'a login that is gone'}`;

/** What a source gets when another source's wall or login answer stopped the run before it asked for its next request. */
function stoppedError(by) {
    return Object.assign(new DyError('RUN_STOPPED', `not finished: the run was stopped when ${stopWording(by)}; this source asked for no more requests`), { runStopped: true });
}

/**
 * What the sources of one run share: the wall or login that stopped it. `meet(source, error)` is told of every wall and every login that is gone, from whatever source and however
 * it came (an answer, an error a request threw, the error a source ended with). `seen` keeps all of them, in the order they were met; `stopped` is the first, the one that stopped
 * the run — and that moment every transport is told to send no more (`halt`: the HTTP transport has requests waiting for their turn in its pacing queue, which the guard below
 * cannot refuse because they are past it; the page transport has no queue and no `halt`).
 */
function makeControl(transports) {
    const control = {
        stopped: null,
        seen: [],
        meet(source, error) {
            control.seen.push({ source, error });
            if (control.stopped !== null) return;
            control.stopped = { source, error };
            for (const t of transports) t.halt?.(`the run was stopped when ${stopWording(control.stopped)}`);
        },
    };
    return control;
}

/**
 * Whether an answer is the platform's wall or its word that the login is gone — judged by readJson itself, on a stand-in transport that hands it this answer, so the rule is the
 * rule every command reads by and nothing is copied. Resolves the error (exit 76 or 77), else null.
 */
async function stopSignal(t, site, req, answered) {
    try {
        await readJson({ kind: t.kind, request: async () => answered }, site, req, { what: `${site.label} (${site.id}) answer` });
    } catch (error) {
        if (isStop(error)) return error;
    }
    return null;
}

/**
 * Every request of a source's transport goes through here. It counts the requests the source asked for (not the ones the transport did not send). It looks at EVERY answer — also
 * the ones that come after the run was stopped, from requests that were in flight: a wall that answers after a login that is gone must not be lost — and a wall or a login that is
 * gone stops the WHOLE run at once, not when the source that met it has finished waiting for its other requests in flight. An error that request() itself throws (the HTTP transport
 * with no cookie left) is looked at the same way. And once the run is stopped it lets no request through (one in flight cannot be taken back; the next is refused here and never
 * reaches the platform; the ones already waiting in the HTTP transport's queue were told to stay there: makeControl).
 */
function guard(t, lane, calls, control) {
    const request = t.request.bind(t);
    t.request = async (req, o) => {
        if (control.stopped !== null) throw stoppedError(control.stopped);
        calls.n += 1;
        let answered;
        try {
            answered = await request(req, o);
        } catch (error) {
            if (isStop(error) && !error.runStopped) control.meet(lane.id, error);
            throw error;
        }
        // a request the transport did not send (it waited in its queue when the run was stopped) never reached the platform: it is no request of the run
        if (answered?.sent === false) calls.n -= 1;
        const error = await stopSignal(t, lane.site, req, answered);
        if (error !== null) control.meet(lane.id, error);
        return answered;
    };
}

/** One source read by its single command on the prepared transport. Resolves { lane, ok, result | error | bug, requests, ms }; only a bug (not a DyError) comes back as `bug`. */
async function readOne({ lane, t }, plan, ctx, control) {
    const calls = { n: 0 };
    guard(t, lane, calls, control);
    const started = clockOf(ctx);
    try {
        const { result } = await lane.module.run(lane.args(plan), ctx, { transport: t });
        return { lane, ok: true, result, requests: calls.n, ms: clockOf(ctx) - started };
    } catch (error) {
        const ms = clockOf(ctx) - started;
        if (!(error instanceof DyError)) return { lane, ok: false, bug: error, requests: calls.n, ms };
        // a wall or a login the source ended with that no request answered (its tab was found on the login page …) stops the run too
        if (isStop(error) && !error.runStopped) control.meet(lane.id, error);
        return { lane, ok: false, error, requests: calls.n, ms };
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The result

const errorOf = (e) => ({ code: e.code, message: e.message, exitCode: e.exitCode, ...(e.hint ? { hint: e.hint } : {}) });

/** The header entry of a source that was not asked for. */
const NOT_READ = Object.freeze({ requested: false, reason: 'no --aweme was given: the 千川 picker is asked about one 抖音号, so this source is not read and the rows have no key for it' });

/**
 * The header entry of a source that was read, and the rows to join (null when the source gave none). A source whose rows cannot be joined (an id that is no text of digits) is
 * failed with SCHEMA_MISMATCH: the other sources are unaffected. A source that was only stopped (another source's wall) has status "stopped"; that is told to the terminal, since a
 * run that was stopped has no result to carry it.
 */
function describeRead(r, plan) {
    const { lane } = r;
    const base = { command: lane.command(plan), requested: true, concurrency: plan.concurrency[lane.id], requests: r.requests, ms: r.ms };
    const failed = (error, status, over = {}) => ({
        header: { ...base, status, total: over.total ?? null, returned: 0, pages: over.pages ?? 0, complete: false, incomplete: [], error: errorOf(error) },
        keyed: null,
    });
    if (!r.ok) return failed(r.error, r.error.runStopped === true ? 'stopped' : 'failed');
    const { result } = r;
    let keys;
    try {
        keys = keysOf(lane.id, result.rows);
    } catch (error) {
        return failed(error, 'failed', { total: result.total, pages: result.pages });
    }
    const incomplete = lane.reasons(result);
    const complete = result.complete === true && incomplete.length === 0;
    const detail = lane.detail(result);
    return {
        header: {
            ...base, status: complete ? 'ok' : 'incomplete', total: result.total ?? null, returned: result.returned, pages: result.pages, complete, incomplete,
            ...(Object.keys(detail).length > 0 ? { detail } : {}),
        },
        keyed: { rows: result.rows, keys },
    };
}

/**
 * The window of the run as the header gives it: the table's own words, and — when the 罗盘 command answered — the dates it asked its list for, the last day with data its date configuration named and
 * whether the window ends yesterday (its own block, `window`, unchanged).
 */
function windowOf(plan, compass) {
    const w = WINDOWS[plan.window];
    const dates = compass?.ok ? compass.result.window : undefined;
    return {
        kind: plan.window, label: w.label, dateType: w.dateType,
        ...(dates ? { begin: dates.begin, end: dates.end, latestDate: dates.latestDate, endsYesterday: dates.endsYesterday } : {}),
    };
}

/** The lines the terminal gets when the result goes to a file: the header's counts, in words. */
function summaryLines(header) {
    const joined = header.join.sources;
    const lines = [`overview products: ${header.join.products} products from ${joined.length === 0 ? 'no source' : joined.join(', ')} — ${header.complete ? 'complete' : 'NOT complete'}`];
    for (const id of SOURCE_ORDER) {
        const s = header.sources[id];
        if (s.requested === false) {
            lines.push(`  ${id.padEnd(9)} not read (no --aweme)`);
            continue;
        }
        const said = s.status === 'failed' ? `failed — ${s.error.code}` : `${s.status} — ${s.returned} of ${s.total ?? '?'} rows`;
        lines.push(`  ${id.padEnd(9)} ${said}, ${s.requests} requests, ${s.ms} ms`);
    }
    const { inAll, pairs, onlyIn } = header.join;
    const list = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ') || '—';
    lines.push(`  in all: ${inAll}; in both of two: ${list(pairs)}; only in one: ${list(onlyIn)}`);
    return lines;
}

/** The sources as the header and the join see them: { sources, read } — the header entry of every source, and the rows of those that have some (to join). */
function settle(results, plan) {
    const sources = {};
    const read = {};
    for (const id of SOURCE_ORDER) {
        const r = results.find((x) => x.lane.id === id);
        if (r === undefined) {
            sources[id] = NOT_READ;
            continue;
        }
        const described = describeRead(r, plan);
        sources[id] = described.header;
        if (described.keyed !== null) read[id] = described.keyed;
    }
    return { sources, read };
}

/**
 * The wall or the login answer that stopped the run, as the error the run ends with — a wall before a login, and a source's own error (it names the page) before the one the
 * guard saw — else null. EVERY wall and login met counts (control.seen), not only the first: a wall that came after a login that is gone is the one the run ends with.
 */
function stopErrorOf(control, results) {
    const candidates = [...results.filter((r) => !r.ok && r.error && !r.error.runStopped).map((r) => r.error), ...control.seen.map((x) => x.error)];
    return candidates.find((e) => e.exitCode === EXIT.RISK) ?? candidates.find((e) => e.exitCode === EXIT.AUTH) ?? null;
}

/**
 * What the terminal is told when the run stopped: who met the error the run ends with (not who met the first one: that may have been a login, with the wall after it), and what
 * became of each source — the rows of a source that had finished are not returned, and a source that crashed meanwhile is told, with its stack, not lost.
 */
function noteStop(error, control, results, plan, ctx) {
    const source = results.find((r) => !r.ok && r.error === error)?.lane.id ?? control.seen.find((x) => x.error === error)?.source ?? control.stopped?.source;
    ctx.note(`[OVERVIEW_STOPPED] the run stopped when ${stopWording({ source, error })}: no site started another request and nothing was retried; the run has no result`);
    for (const r of results) {
        if (r.bug !== undefined) {
            ctx.note(`[INTERNAL] ${r.bug?.stack || r.bug}`);
            ctx.note(`  ${r.lane.id.padEnd(9)} crashed — INTERNAL, ${r.requests} requests`);
            continue;
        }
        const s = describeRead(r, plan).header;
        const said = s.status === 'ok' || s.status === 'incomplete' ? `${s.status}, ${s.returned} of ${s.total ?? '?'} rows read — not returned` : `${s.status} — ${s.error.code}`;
        ctx.note(`  ${r.lane.id.padEnd(9)} ${said}, ${s.requests} requests`);
    }
}

/** What the terminal is told besides the result: each source that failed or is incomplete. */
function noteProblems({ sources, requested }, ctx) {
    for (const id of requested) {
        const s = sources[id];
        if (s.status === 'failed') ctx.note(`[SOURCE_FAILED] ${id}: ${s.error.message}`);
        else if (!s.complete) ctx.note(`[SOURCE_INCOMPLETE] ${id}: ${s.returned} of ${s.total ?? '?'} rows — ${s.incomplete.map((x) => x.message).join('; ')}`);
    }
}

/** The whole result to a private file; the terminal gets the counts as lines. Returns the command's answer (the CLI prints nothing more for a result that went to a file). */
function saveTo(plan, header, rows, exitCode, ctx) {
    const transport = (ctx.transports ?? []).filter((t) => typeof t?.describe === 'function').map((t) => t.describe());
    const file = { ...header, ...(transport.length > 0 ? { transport: transport.length === 1 ? transport[0] : transport } : {}), rows };
    let saved;
    try {
        saved = writePrivateFile(plan.destination.path, Buffer.from(`${JSON.stringify(file, null, 2)}\n`, 'utf8'), { force: plan.force });
    } catch (error) {
        for (const line of summaryLines(header)) ctx.note(line);
        ctx.note('the rows were read but could not be saved, and they are not printed (they are the shop\'s business figures): run again with an --out that can be written');
        throw error;
    }
    for (const line of summaryLines(header)) ctx.note(line);
    ctx.note(`${rows.length} row(s) written to ${saved.path} (mode 0600, ${saved.bytes} bytes)`);
    return { result: { ...header, rowsFile: { path: saved.path, bytes: saved.bytes, sha256: saved.sha256, mode: saved.mode, rows: rows.length } }, exitCode, outWritten: true };
}

export async function run(opts, ctx) {
    const plan = planOf(opts, ctx);
    const started = clockOf(ctx);
    const prepared = await prepareAll(plan.lanes, opts, ctx);
    try {
        const prepareMs = clockOf(ctx) - started;
        const control = makeControl(prepared.map((p) => p.t));
        const results = await Promise.all(prepared.map((p) => readOne(p, plan, ctx, control)));
        const readMs = clockOf(ctx) - started - prepareMs;
        // a wall or a login that is gone ends the run: no result, whatever the other sources got — and before a crash of a source is looked at: the wall is what the caller must be told
        const stop = stopErrorOf(control, results);
        if (stop !== null) {
            noteStop(stop, control, results, plan, ctx);
            throw stop;
        }
        const bug = results.find((r) => r.bug !== undefined);
        if (bug) throw bug.bug;

        const { sources, read } = settle(results, plan);
        const requested = SOURCE_ORDER.filter((id) => sources[id].requested === true);
        // a source that failed makes the exit code 1; one that is only incomplete does not (the single commands exit 0 for it as well)
        const exitCode = requested.some((id) => sources[id].status === 'failed') ? EXIT.FAILURE : EXIT.OK;
        const joined = joinProducts(read);
        const header = {
            site: 'overview', command: 'products', complete: requested.every((id) => sources[id].complete === true),
            window: windowOf(plan, results.find((r) => r.lane.id === 'compass')),
            sources, join: joined.counts,
            identity: Object.fromEntries(prepared.map((p) => [p.lane.id, p.t.identityCheck?.verdict ?? VERDICT.NOT_CHECKED])),
            requests: { reads: results.reduce((n, r) => n + r.requests, 0), identity: prepared.filter((p) => p.t.identityCheck !== undefined).length },
            ms: { prepare: prepareMs, read: readMs, total: clockOf(ctx) - started },
        };
        noteProblems({ sources, requested }, ctx);
        if (plan.destination !== null) return saveTo(plan, header, joined.rows, exitCode, ctx);
        return {
            result: plan.print
                ? { ...header, rows: joined.rows }
                : { ...header, rowsShown: false, note: 'the rows are not shown: they are the shop\'s business figures. --out <file> saves them (mode 0600), --print shows them.' },
            exitCode,
        };
    } finally {
        for (const p of prepared) p.t.close?.();
    }
}
