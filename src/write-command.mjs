// The seam between a write command and write-plan.mjs: the option every write command shares, the transport a write goes over,
// target-id parsing, the written agreement as a file, the identity advice, bounded reads, and how a run becomes a command result
// and an exit code. The mechanics (preview, compare-and-set, the one send, attribution, read-back, outcomes, restore) live in
// write-plan.mjs.
//
// A write command is: options (TRANSPORT_OPTIONS + WRITE_OPTIONS), usage checks BEFORE makeWriteTransport, then
//   const t = await makeWriteTransport(site, opts, ctx);       // page unless --transport http is allowed; --expect-* checked here; `opts` and `ctx` exactly as run() got them
//   identityAdvice(opts, ctx, t);                              // one line when no identity check ran and matched
//   const plans = …read each target's current state (mapLimit keeps the reads few at a time), build the plans…
//   const run = await runWritePlan({ execute: opts.execute, plans, send, verify, attempts: () => writeAttempts(t), describeRequest, … });
//   return finishWrite({ site, command: '…', execute: opts.execute, run, ctx });
// `send` returns `sendWrite(t, site, request)` itself (the request built from the plans it is given), `verify` reads through `t` (a read-back
// that asks the platform nothing is not used), and the plans say what they mean (see the header of write-plan.mjs). The transport comes from
// makeWriteTransport, which puts it under the record of the run: a write made around sendWrite is never "nothing was sent". Whether it is a transport for
// --execute is what the DISPATCHER recorded of the command line against this `ctx` (write-transports.mjs), not what `opts` says by then: a command that gives
// `execute` a default of its own, rebuilds `opts` or copies `ctx` does not change it (a copied ctx is refused).
// A command that wants no counter names its transport instead: `transport: t`.
// See test/write-reference.test.mjs for a complete example against a fake platform.

import fs from 'node:fs';
import path from 'node:path';
import { DyError, EXIT, usageError } from './errors.mjs';
import { hasExpectationInput } from './identity-guard.mjs';
import { VERDICT } from './identity.mjs';
import { chooseTransport, makeTransport } from './transports.mjs';
import { jsonSafe, recordDirectRequests, stopOf, writeExit } from './write-plan.mjs';
import { invocationOf } from './write-transports.mjs';

/** The refusal for a result file that already exists (see checkOut). `gone` says what was not done. */
function existingOut(out, gone) {
    return usageError(`--out ${out} already exists: it may be the result of an earlier run — for a write, the only place the way back of that write lives — and is never overwritten; ${gone}`,
        'Give a new file name, or remove the old file once you no longer need it.');
}

/**
 * `api --execute` has the same rule as a write command: its result goes to a file that does not exist yet (a usage error before anything is sent). A preview, which
 * sends nothing, may replace its own earlier output.
 */
export function refuseExistingOut(out) {
    if (typeof out !== 'string' || out === '') return;
    let exists = true;
    try {
        fs.statSync(out);
    } catch {
        exists = false; // nothing there (or nothing that can be looked at: writing it will say why)
    }
    if (exists) throw existingOut(out, 'nothing was sent');
}

/**
 * Where the result of this run will be written (`--out`) must be writable BEFORE anything is made, read or sent: the result of a real
 * write is the one thing that says what happened, and a path that cannot be written would lose it after the platform has been
 * changed. A usage error (exit 2) when the directory does not exist or cannot be written to, or the path is a directory. And a file
 * that EXISTS is refused too (the result of an earlier run: for a write, where its way back was saved; a preview would destroy it just
 * the same), and so is the very file the written agreement is read from (`agreement`): the result would replace the approval.
 */
function checkOut(out, agreement) {
    if (out === undefined) return;
    if (typeof out !== 'string' || out === '') throw usageError('--out needs a file path');
    const gone = 'nothing was made, read or sent';
    if (typeof agreement === 'string' && agreement !== '' && path.resolve(agreement) === path.resolve(out)) {
        throw usageError(`--out is the same file as --agreement (${out}): the result would replace the written agreement; ${gone}`, 'Give the result another file name.');
    }
    let stat = null;
    try {
        stat = fs.statSync(out);
    } catch (err) {
        if (err?.code === 'ENOTDIR') throw usageError(`--out ${out}: its directory is not a directory; ${gone}`);
        if (err?.code !== 'ENOENT') throw usageError(`--out ${out} cannot be used (${err?.code ?? 'error'}); ${gone}`);
    }
    if (stat !== null) {
        if (stat.isDirectory()) throw usageError(`--out ${out} is a directory, not a file; ${gone}`);
        try {
            fs.accessSync(out, fs.constants.W_OK);
        } catch {
            throw usageError(`--out ${out} is not writable; ${gone}`);
        }
        throw existingOut(out, gone);
    }
    const dir = path.dirname(path.resolve(out));
    let dirStat;
    try {
        dirStat = fs.statSync(dir);
    } catch {
        throw usageError(`--out ${out}: its directory does not exist; ${gone}`);
    }
    try {
        fs.accessSync(dir, fs.constants.W_OK);
    } catch {
        throw usageError(`--out ${out}: its directory is not writable; ${gone}`);
    }
}

/**
 * The transport for a WRITE command. Unlike a named read command, a write never follows DY_TRANSPORT (that variable is for the read
 * commands only: a shell that exports it must not turn a write into an HTTP write). It goes over the page transport unless the
 * operator gives --transport on the command line — and --transport http is a usage error (exit 2, before any request) unless the
 * command passes `allowHttp: true`, which a command does only once its HTTP form has been verified against the platform: HTTP writes
 * have never been verified in this project. The identity precheck (--expect-*) runs inside, as for every transport. `--out` is
 * checked first of all (see checkOut).
 *
 * Whether the transport is one for `--execute` is not read from `opts` — a plain object the module may have defaulted (`opts.execute ??= true`), copied or
 * rebuilt — but from the dispatcher's record of the command line, kept against the `ctx` the dispatcher made (write-transports.mjs declareInvocation, called by
 * main()). A ctx that carries no such record (a hand-made one, a copy of the real one) is refused before anything is made or read: there is no command line to
 * ask, and a write transport made for a guess would be the very thing the record replaces.
 */
export async function makeWriteTransport(site, opts, ctx, { allowHttp = false } = {}) {
    const invocation = invocationOf(ctx);
    if (invocation === undefined) {
        throw new DyError('WRITE_PLAN_INVALID', 'makeWriteTransport was not given the ctx the dispatcher made for this invocation (a hand-made ctx, or a copy of it), so there is no record of whether the operator gave --execute',
            { exitCode: EXIT.USAGE, hint: 'Refused before anything was made, read or sent. A write command passes the `ctx` its run() received, as it is.' });
    }
    checkOut(opts.out, opts.agreement);
    const kind = chooseTransport(opts, ctx, { read: false });
    if (kind === 'http' && !allowHttp) {
        throw usageError('--transport http is not available for this write command',
            'HTTP writes have not been verified against the platform yet; run it without --transport (the page transport).');
    }
    // The transport is put under the record of the run (write-plan.mjs recordDirectRequests): a state-changing request made through it inside send()
    // that is not sendWrite's is on that record too, so a failure after it can never read as "nothing was sent". It is also what makes it a WRITE transport:
    // sendWrite sends through no other, and only through one made for an invocation that was given --execute (`execute` here is the dispatcher's record of the
    // command line, not the option a module holds and not what it later decides), and the run holds its re-reads and its read-back to having asked the platform
    // through it (`independent`).
    return recordDirectRequests(await makeTransport(site, opts, ctx, { read: false }), { execute: invocation.execute, independent: true });
}

/** `--execute` is the only thing that makes a write command write. Without it the run is a preview. */
export const WRITE_OPTIONS = { execute: { type: 'boolean' } };

export const WRITE_HELP = `  --execute            write it. Without this flag nothing is written: the run only shows, per target, what it reads now and what it
                       would become (reads are made, the write request is not). A write is sent once and never retried; afterwards
                       the targets are read back, and each gets its own outcome. Who the session is can be checked first with
                       --expect-shop-id (see --help below); the tool adds no other gate.
`;

/** The option for a written agreement (a command that takes one lists it in its options and help). */
export const AGREEMENT_OPTIONS = { agreement: { type: 'string' } };
export const AGREEMENT_HELP = `  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "…", "to": …, "from": …, "note": "…" } ] }.
                       Only the objects listed are touched; "to" is the requested value, "from" (optional) the current value that
                       was approved: a target that no longer reads it is not written (STATE_CONFLICT). Use it instead of the
                       per-target flags.
`;

/** An id as this project writes it: digits, no leading zero, not zero — so that "7" and "007" cannot be two different targets. */
const ID = /^[1-9]\d{0,31}$/;

/** A comma-separated list of ids, as strings (never numbers), canonical digits, unique, at most `max`. */
export function parseIdList(text, { name = 'ids', max = 50 } = {}) {
    const ids = String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) throw usageError(`--${name} needs at least one id`);
    for (const id of ids) {
        if (!/^\d{1,32}$/.test(id)) throw usageError(`--${name}: "${id.slice(0, 40)}" is not an id (digits only)`);
        if (!ID.test(id)) throw usageError(`--${name}: "${id}" is not an id (no leading zeros, and not zero)`);
    }
    if (new Set(ids).size !== ids.length) throw usageError(`--${name} names the same id twice`);
    if (ids.length > max) throw usageError(`--${name} names ${ids.length} ids; this write takes at most ${max} at a time`);
    return ids;
}

const AGREEMENT_KEYS = new Set(['id', 'to', 'from', 'note']);

/** Keys an error names: the first three, each cut to 40 characters, and how many more there were — a file's content must not become an error's size. */
function namedKeys(keys) {
    const cut = (k) => (k.length > 40 ? `${k.slice(0, 40)}…` : k);
    return `${keys.slice(0, 3).map(cut).join(', ')}${keys.length > 3 ? ` (and ${keys.length - 3} more)` : ''}`;
}
const scalar = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

const JSON_STRING = /"(?:[^"\\]|\\.)*"/y;

/**
 * Where, in valid JSON text, an object names the same key twice: the target it sits in (`{ target: index }`, or `{ target: null }`
 * for the top level or anywhere deeper), or null when no object does. JSON.parse keeps the LAST of a repeated key silently — a
 * repeated "from" would switch the approved-value guard off. A scanner, not a parser: the text has already been parsed, so it only
 * has to walk strings, objects and arrays; anything nested deeper than an agreement can be throws.
 */
export function findRepeatedKey(text) {
    let i = 0;
    const space = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i += 1; };
    const string = () => {
        JSON_STRING.lastIndex = i;
        const m = JSON_STRING.exec(text);
        if (m === null) throw new Error('not a string');
        i = JSON_STRING.lastIndex;
        return JSON.parse(m[0]);
    };
    // path: the keys and indexes leading here; the target index is where an agreement keeps its targets ([n] or ["targets", n]).
    const value = (path) => {
        if (path.length > 8) throw new Error('nested too deeply');
        space();
        const c = text[i];
        if (c === '"') { string(); return null; }
        if (c === '{') {
            i += 1;
            space();
            if (text[i] === '}') { i += 1; return null; }
            const keys = new Set();
            for (;;) {
                space();
                const key = string();
                space();
                i += 1; // ':'
                if (keys.has(key)) {
                    const at = path[0] === 'targets' ? path[1] : path[0];
                    return { target: Number.isInteger(at) ? at : null };
                }
                keys.add(key);
                const found = value([...path, key]);
                if (found) return found;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // '}'
                return null;
            }
        }
        if (c === '[') {
            i += 1;
            space();
            if (text[i] === ']') { i += 1; return null; }
            for (let n = 0; ; n += 1) {
                const found = value([...path, n]);
                if (found) return found;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // ']'
                return null;
            }
        }
        while (i < text.length && !',]} \t\n\r'.includes(text[i])) i += 1; // a number, true, false or null
        return null;
    };
    return value([]);
}

/** A number the agreement can carry exactly: finite, and — for a whole number — within 2^53 (above it JSON.parse has already rounded it). */
const exactNumber = (v) => Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v));

/**
 * The written agreement of a write, read from a file: which objects, changed to what, from what. Strict on purpose: an
 * unknown key is refused (a typo in "from" must not silently drop the guard it stands for), so is a key written twice (JSON would
 * keep only the last one), ids are canonical digit strings and unique, `to` is required, `from` is the approved current value
 * (compare-and-set) and is optional, and a number must be finite and exact (write a large number as a string). The file's content
 * is never echoed in an error.
 * @returns {{id: string, to: string|number|boolean, from: string|number|boolean|null, note: string|null}[]}
 */
export function readAgreement(file, { max = 200 } = {}) {
    let text;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 1_000_000) throw usageError(`--agreement ${file}: not a regular file of at most 1 MB`);
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err?.exitCode === 2) throw err;
        throw usageError(`cannot read --agreement ${file} (${err?.code ?? 'error'})`);
    }
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        throw usageError(`--agreement ${file} is not valid JSON`);
    }
    let repeated;
    try {
        repeated = findRepeatedKey(text);
    } catch {
        throw usageError(`--agreement ${file} is nested more deeply than an agreement can be, so it cannot be checked for repeated keys`);
    }
    if (repeated) {
        throw usageError(`--agreement ${file} names the same key twice in ${repeated.target === null ? 'the top level' : `target ${repeated.target}`} (JSON keeps only the last one; a repeated "from" would switch the approved-value guard off)`);
    }
    const targets = Array.isArray(data) ? data : data?.targets;
    if (!Array.isArray(targets) || targets.length === 0) throw usageError('the agreement lists no targets ({ "targets": [ … ] } or a JSON array)');
    if (targets.length > max) throw usageError(`the agreement lists ${targets.length} targets; this write takes at most ${max} at a time`);
    if (!Array.isArray(data)) {
        const extra = Object.keys(data).filter((k) => k !== 'targets' && k !== 'note');
        if (extra.length) throw usageError(`the agreement has unknown top-level key(s): ${namedKeys(extra)}`);
    }
    const seen = new Set();
    return targets.map((t, i) => {
        if (!t || typeof t !== 'object' || Array.isArray(t)) throw usageError(`agreement target ${i} is not an object`);
        const unknown = Object.keys(t).filter((k) => !AGREEMENT_KEYS.has(k));
        if (unknown.length) throw usageError(`agreement target ${i} has unknown key(s): ${namedKeys(unknown)} (allowed: id, to, from, note)`);
        const id = typeof t.id === 'number' ? (Number.isSafeInteger(t.id) ? String(t.id) : null) : t.id;
        if (typeof id !== 'string' || !ID.test(id)) throw usageError(`agreement target ${i}: "id" must be an id (digits without leading zeros, as a string)`);
        if (seen.has(id)) throw usageError(`agreement names id ${id} twice`);
        seen.add(id);
        if (!scalar(t.to)) throw usageError(`agreement target ${id}: "to" (the requested value) is required and must be a string, number or boolean`);
        if (t.from !== undefined && t.from !== null && !scalar(t.from)) throw usageError(`agreement target ${id}: "from" must be a string, number or boolean`);
        for (const field of ['to', 'from']) {
            const v = t[field];
            if (typeof v === 'number' && !exactNumber(v)) {
                throw usageError(`agreement target ${id}: "${field}" is ${Number.isFinite(v) ? 'a number too large to be read exactly' : 'not a finite number'} (write large numbers as strings)`);
            }
        }
        if (t.note !== undefined && typeof t.note !== 'string') throw usageError(`agreement target ${id}: "note" must be text`);
        return { id, to: t.to, from: t.from ?? null, note: t.note ?? null };
    });
}

/**
 * A real write is about to run: say so unless the platform was asked who the session is and the answer matched what the caller
 * expected — judged from what the transport recorded (`t.identityCheck`), not from whether an expectation was merely given (an
 * expectation this site cannot check, taken from the environment, is left out and checks nothing). A MATCH that carries the check's
 * own `caveat` (it only compared an echo) is not that. Not a gate — the tool adds none — only the one line that keeps "the session
 * file says it is that shop" from being mistaken for "the platform said so".
 */
export function identityAdvice(opts, ctx, t) {
    if (!opts.execute) return false;
    const check = t?.identityCheck;
    if (check?.verdict === VERDICT.MATCH && !check.caveat) return false;
    if (check?.verdict === VERDICT.MATCH) {
        // 千川 with --expect-aavid alone: the platform echoes the aavid the request carried, so that MATCH shows nothing about who the session is.
        ctx.note?.('note: the identity check for this write only compared the advertiser account the request itself carries (the platform echoes it), so it did not show who the '
            + 'session is; add --expect-shop-id for an independent check. The write goes out as whichever login this transport carries. See docs/IDENTITY-PLAN.md.');
    } else if (hasExpectationInput(opts, ctx.env ?? {})) {
        ctx.note?.('note: an identity expectation was given, but no identity check of it ran for this write (this site could not check it): it goes out as whichever '
            + 'login this transport carries, and the saved aavid is only a claim. See docs/IDENTITY-PLAN.md.');
    } else {
        ctx.note?.('note: no identity check was requested for this write (--expect-shop-id, and for 千川 also --expect-aavid): it goes out as whichever login this '
            + 'transport carries, and the saved aavid is only a claim. See docs/IDENTITY-PLAN.md.');
    }
    return true;
}

/** The failure a caller should see when several reads failed: a wall (76) over a login problem (77) over anything else; the earlier one breaks a tie. */
function mostUrgent(failures) {
    const rank = (err) => (stopOf(err) === 'wall' ? 0 : stopOf(err) === 'login' ? 1 : 2);
    return failures.reduce((best, err) => (rank(err) < rank(best) ? err : best));
}

/** The most reads a write command has in flight at once, whatever it asks for. */
const MAX_PARALLEL = 8;

/**
 * `fn` over every item, at most `limit` (default 4, never more than 8) running at a time, results in the items' order. After the first failure nothing
 * new is started, and the reads already running finish. When several failed, the one that reaches the caller is the most urgent: a
 * wall (76) is never hidden behind an ordinary failure that came a moment earlier ("stop sending requests to this platform" must
 * survive), then a login problem (77), then any other; the earlier one breaks a tie. A write command reads each target's current
 * state this way instead of all of them at once (up to 200 targets are up to 200 requests: a page transport has no pacing, and a
 * burst is what walls are for).
 */
export async function mapLimit(items, fn, { limit = 4 } = {}) {
    if (!Array.isArray(items)) throw new TypeError('mapLimit: items must be an array');
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('mapLimit: limit must be a whole number of 1 or more, at most 8');
    if (limit > MAX_PARALLEL) throw new RangeError(`mapLimit: limit is at most ${MAX_PARALLEL} (more requests than that at once is a burst, and a burst is what a platform's risk control answers with a wall)`);
    const results = new Array(items.length);
    let next = 0;
    const failures = [];
    const worker = async () => {
        while (failures.length === 0) {
            const i = next;
            next += 1;
            if (i >= items.length) return;
            try {
                results[i] = await fn(items[i], i);
            } catch (err) {
                failures.push(err);
                return;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    if (failures.length > 0) throw mostUrgent(failures);
    return results;
}

/**
 * The names finishWrite sets from the run itself: a command's own fields (`extra`) can add to the result and can never replace these.
 * (`transport` is added by the dispatcher afterwards; `moduleFields` is where a clash is kept.)
 */
const RESERVED_RESULT_FIELDS = new Set(['site', 'command', 'executed', 'overall', 'platformWrites', 'summary', 'items', 'restore', 'anomalies', 'stop', 'notes', 'request', 'sentAsDescribed', 'responseUnreadable', 'note', 'moduleFields']);

/**
 * A run of runWritePlan as a command result and an exit code (76 / 77 at a wall or a login problem, 0 for a preview, a verified
 * write or nothing to change, 1 for anything else). `extra` is merged into the result (the command's own fields: what it read,
 * …) — after the run's own, which it can never replace: a field of the same name is kept apart under `moduleFields` and said on
 * stderr (the one exception is `note`: a command's own note stands in place of the base's where the run sent nothing — a preview, a refused or an
 * unchanged run, which it can hide nothing about; where a request may have left, the base's note stays). The run's `notes` (the platform's words
 * the flow could not tie to a target, a restore that is empty on purpose), its `request` (what the command described before
 * sending — masked, no headers or cookies) are part of the result as well as of
 * stderr. `executed` is what the run did: the `execute` passed here is only checked against it. Everything in `extra` is made
 * printable first (a BigInt is its digits, a cycle is marked): the run has written and the result must not be lost. The returned
 * `printIfOutFails` is true for a run that executed — the dispatcher then prints the result when `--out` cannot be written.
 */
export function finishWrite(args) {
    const { site, command, execute, run, ctx, extra = {} } = args;
    const { exitCode, warning } = writeExit(run);
    if (warning) ctx.note?.(warning);
    for (const n of run.notes ?? []) ctx.note?.(`note: ${n}`);
    const executed = run.executed === true;
    const anomalies = [...(run.anomalies ?? [])];
    // What the run could not account for goes on stderr too, not only into the result: a run whose read-back shows the requested value is VERIFIED and exits 0 even when the
    // request that left differed from the one that was previewed, or the page may have sent the write twice — and nobody reads the JSON of a run that exited 0. Five lines
    // and a count: the result holds them all.
    for (const a of anomalies.slice(0, 5)) ctx.note?.(`note: ${a}`);
    if (anomalies.length > 5) ctx.note?.(`note: (and ${anomalies.length - 5} more anomalies: they are all in the result)`);
    // A command that hands over its `execute` — even `execute: undefined`, which is what an option that was not given is — is held to it: a run that executed
    // although the option says no is said, not skipped. (Only a call that names no `execute` at all has nothing to compare.)
    if (Object.hasOwn(args, 'execute') && Boolean(execute) !== executed) {
        const said = `finishWrite was told execute=${Boolean(execute)} but the run ${executed ? 'was executed' : 'was a preview'}; what the run did is what this result says`;
        anomalies.push(said);
        ctx.note?.(`note: ${said}`);
    }
    // And the command line is held to it too: the dispatcher recorded what the operator asked for (write-transports.mjs). A run that executed in an invocation that was started
    // WITHOUT --execute was made to by the command itself (a default it gave `execute`, a value it computed) — whatever it handed to finishWrite, which can agree with its own run.
    // The transport of such an invocation writes nothing (it is one for a preview); `platformWrites` says what left all the same.
    if (executed && invocationOf(ctx)?.execute === false) {
        const said = 'the run was executed although this command was started without --execute: the command decided to execute by itself; a transport made for this invocation writes nothing in a preview (platformWrites says what left)';
        anomalies.push(said);
        ctx.note?.(`note: ${said}`);
    }
    // `request` is what the command described. The base compares it with the request sendWrite was handed (it never prints that one: a description
    // leaves out, on purpose, what it will not print); "what was sent" is said only where nothing in the request contradicts it.
    const requestNote = !executed ? (run.request ? ' request: what a run with --execute would send.' : '')
        : !run.request ? ''
            : run.sentAsDescribed === true ? ' request: what was sent.'
                : run.sentAsDescribed === false ? ' request: what the command described before sending; it differs from what was handed to the transport (see anomalies).'
                    : run.platformWrites > 0 ? ' request: what the command described before sending (the request that left is not on record).' : ' request: what was prepared; it was NOT sent.';
    const result = {
        site: site.id, command, executed, overall: run.summary.overall, platformWrites: run.platformWrites,
        summary: run.summary, items: run.items, restore: run.restore,
        ...(anomalies.length ? { anomalies } : {}),
        // `requestSent`: the request that met the stop was the write itself. `writeSent`: a write request of this run may have left, whichever request met the stop
        // (a wall met by the read-back leaves requestSent false: the write was sent and acknowledged earlier).
        ...(run.stop ? { stop: { ...run.stop, writeSent: run.platformWrites > 0 } } : {}),
        ...(run.notes?.length ? { notes: run.notes } : {}),
        ...(run.request ? { request: run.request } : {}),
        // what the run says about the request that left (false: it differs from what the command described; the anomalies say where) and about an answer nobody read
        ...(typeof run.sentAsDescribed === 'boolean' ? { sentAsDescribed: run.sentAsDescribed } : {}),
        ...(typeof run.responseUnreadable === 'string' ? { responseUnreadable: run.responseUnreadable } : {}),
        note: (executed
            ? 'each target has its own outcome; read the detail of anything that is not VERIFIED_SUCCESS or NO_CHANGE_NEEDED. restore lists what each written target read before, to write back the other way.'
            : 'nothing was written; add --execute to write. The preview read each target as it is now.') + requestNote,
    };
    const own = jsonSafe(extra);
    const clashed = {};
    if (own !== null && typeof own === 'object' && !Array.isArray(own)) {
        for (const [key, value] of Object.entries(own)) {
            // the command's own note stands in place of the base's where the run sent nothing (a preview, a refused or an unchanged run: it can hide nothing); where a request may have left, the base's note stays
            if (key === 'note' && typeof value === 'string' && run.platformWrites === 0) result.note = value;
            else if (RESERVED_RESULT_FIELDS.has(key)) clashed[key] = value;
            else result[key] = value;
        }
    }
    if (Object.keys(clashed).length > 0) {
        result.moduleFields = clashed;
        ctx.note?.(`note: the command's own field(s) ${Object.keys(clashed).join(', ')} clash with fields this result sets from the run; they are kept apart under moduleFields`);
    }
    return { exitCode, result, printIfOutFails: executed };
}
