// `--fields` and `--format`: what the rows of a list command look like on their way out. Carried out ONCE, for every command whose result holds `rows`; the commands only
// register the two options (LIST_OPTIONS / LIST_OUTPUT_OPTIONS) and word them in their help (LIST_HELP / LIST_OUTPUT_HELP).
//
//   --fields a,b.c,metrics.pay_amt.value   each row is cut down to these dot paths, in this order (a column set); a path a row does not have is null
//   --format ndjson                        one JSON line per row, written as soon as its page is read, then ONE last line {"_summary": …}
//
// THE ORDER OF THE KEYS is the order of --fields, except for a name that is a whole number (`0`, `12`): a JSON object — in JavaScript and in what this tool writes — puts such keys
// first, in ascending order, whatever place they were given. The `fields` list of the result (and of the summary) is an array and keeps the order given.
//
// WHERE THE ROWS ARE. A result holds its rows in `rows` — the result's own, or a listing nested in it (`reasons`, `accounts`, `book`) or the elements of `listings` (a command
// that reads several listings). findListings() finds them by that shape alone. A command that reads its rows through readList (read.mjs) or the has_more reader
// (buyin/authors-common.mjs readHasMorePages) is also handed the stream that writes them (see below); every other command — a single request whose rows are only in its result, the
// plan lists — and every command run without --format ndjson has its rows written from the finished result: the same lines, only later.
//
// STREAMING. With --format ndjson the CLI (cli.mjs) makes one NdjsonOutput and hangs it on the parsed options (opts[LIST_OUTPUT]). listOptions() (read.mjs) hands it on in the
// paging object every list command spreads into its reader, and the reader asks it for a ListingStream: paging.mjs calls the stream once for each page the pager accepts (after its
// checks — a page it refuses, and a page a concurrent read dropped because it came after the end, write nothing), in PAGE order and one page at a time, also when the pager reads a
// few pages at a time (paging.mjs readConcurrently awaits each call before it hands over the next page); the stream releases the pages in page order itself as well (a pager that
// delivered them out of order would still have its lines written in order), takes at most --limit rows, applies the command's own projection and --fields, and writes the lines. The result the command returns afterwards still holds those very rows (the stream returns
// them to the reader): the CLI recognises the array it streamed, leaves it out of the summary line and writes nothing twice. Rows the command shapes AFTER the reader returns
// cannot be streamed truthfully: such a command gives the reader its projection instead (plan-product-candidates does), or — if it does not — the CLI says so
// ([NDJSON_ROWS_NOT_IN_RESULT]: what was written is not what the result holds) and writes the result's rows as well, so nothing is lost and nothing is hidden.
//
// THE READER OF STDOUT SETS THE PACE. The stream's page() settles when the lines of the page have LEFT the process (the callback of the write to stdout), and the pager waits for it (it
// awaits `onPage`) before it asks for the next page: a reader that is slow slows the read instead of letting the lines pile up in memory, and a reader that has gone (`| head`) is
// found out by the first write it refuses — the read stops at that page (OUTPUT_CLOSED), not one page later. A pager that reads a few pages at a time starts no new request while
// the lines of a page are on their way either; the requests it had already started are waited for, and a write that is refused ends the read like a page it refused (nothing new
// is asked for, the ones in flight are waited for, nothing more is written). A file is written at once.
//
// A RUN THAT STOPS ON AN ERROR still ends with a summary line (`complete: false`, how many rows were written, the error's code, message and exit code) — except a usage error,
// which comes before anything was read and leaves stdout and the --out file alone, and a run that stopped before one line was written into --out: the file that was there stays as it was
// (the JSON output's --out is not touched by a failed run either; an error summary alone would only have replaced a good file). The error itself, its hint and the notes go to
// stderr as always, and so does the exit code; when rows had been written, one more note says so (stoppedNote: a hint that says "Nothing was returned" is about a JSON result).
//
// A SIGNAL (Ctrl-C, kill) is the same: cli.mjs takes an interrupt hook for as long as the output is open, and bin/dy.mjs runs it before it exits. interrupted() closes the lines with a
// summary (`INTERRUPTED`, exit code 130), writes nothing after it (a page that is still on its way ends the read instead) and waits until what was written has left the process —
// a pipe whose reader is slow still holds the end of the last page, and exiting would cut a line in the middle. The hook is kept until the final lines have left too.

import fs from 'node:fs';
import { DyError, EXIT, usageError } from './errors.mjs';
import { outProblem } from './out-file.mjs';

/** The key the stream hangs on the parsed options, and that listOptions() passes on to readList. A symbol: no result, no JSON, no key listing ever shows it. */
export const LIST_OUTPUT = Symbol.for('dy.list-output');

/** The two options, for a command that picks its list options one by one instead of spreading LIST_OPTIONS (which holds them). */
export const LIST_OUTPUT_OPTIONS = Object.freeze({ fields: Object.freeze({ type: 'string' }), format: Object.freeze({ type: 'string' }) });

export const LIST_OUTPUT_HELP = `  --fields <a,b.c>     keep only these fields of every row, as dot paths into the row (id,metrics.pay_amt.value); a number
                       picks one element of a list (tags.0), any other name is read from every element of it (items.name);
                       a path a row lacks is null. The result says which fields were asked
  --format <f>         json (default) | ndjson: one JSON line per row, written as soon as its page is read, in page order (no
                       page is asked for while the lines of a page are on their way — a command that reads pages side by side
                       waits for the ones already in flight: a slow reader slows the read, one that has gone ends it), then one
                       last line {"_summary": …} with everything else the result holds (total, returned, complete, window,
                       transport …); an error or Ctrl-C ends the lines with a summary that says so. With --out the lines go to
                       the file (mode 0600, made when the first line is written: a run that fails before that leaves an earlier
                       file as it was)
`;

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The answer of a write that is done as soon as it is made (a file, nothing to write). */
const SETTLED = Promise.resolve(true);

// ---- the options -------------------------------------------------------------------------------------------------------------

/**
 * The names of --fields: [{ name, segments }] in the order given, a name given twice once. A name is dot-separated parts (`metrics.pay_amt.value`); a part is never empty.
 * Whitespace around a name is not part of it. Usage errors (exit 2) for what cannot be a path.
 */
export function parseFields(text) {
    if (typeof text !== 'string' || text.trim() === '') {
        throw usageError('--fields needs at least one field name, as a dot path: --fields id,metrics.pay_amt.value');
    }
    const seen = new Set();
    const fields = [];
    for (const piece of text.split(',')) {
        const name = piece.trim();
        if (name === '') throw usageError(`--fields has an empty name (${JSON.stringify(text.slice(0, 80))}): names are separated by single commas`);
        if (/[\u0000-\u001f\u007f]/.test(name)) throw usageError('--fields names must not hold control characters');
        const segments = name.split('.');
        if (segments.some((part) => part === '')) {
            throw usageError(`--fields ${JSON.stringify(name.slice(0, 80))}: a path is names joined by single dots (no dot at either end, none twice)`);
        }
        if (seen.has(name)) continue;
        seen.add(name);
        fields.push({ name, segments });
    }
    return fields;
}

const FORMATS = Object.freeze(['json', 'ndjson']);

/** --format: json (the default) or ndjson. */
export function parseFormat(value) {
    if (value === undefined) return 'json';
    if (!FORMATS.includes(value)) throw usageError(`--format must be json or ndjson (got ${JSON.stringify(String(value).slice(0, 40))})`);
    return value;
}

/**
 * What the parsed options ask for: null when neither option is given (nothing changes), else { format, fields } (fields null when not asked). Usage errors before anything is opened.
 * `namesListings`: the command reads several listings and, with --format ndjson, puts the name of the listing a row belongs to under `listing` on every line — so a field of that name
 * cannot be asked for (it would be refused on the first row, after the first request: it is refused here instead).
 */
export function listOutputOf(opts, { namesListings = false } = {}) {
    const format = parseFormat(opts.format);
    const fields = opts.fields === undefined ? null : parseFields(opts.fields);
    if (format === 'ndjson' && namesListings && fields?.some((f) => f.name === 'listing')) {
        throw usageError('--fields listing: with --format ndjson this command puts the name of the listing a row belongs to under "listing" on every line, so a field of that name cannot be asked for',
            'Leave "listing" out of --fields (every line carries it already), or use --format json.');
    }
    return format === 'json' && fields === null ? null : { format, fields };
}

// ---- reading a path ---------------------------------------------------------------------------------------------------------

const POSITION = /^-?\d+$/;

/**
 * The value at `segments` of `value`; null where there is nothing. An object is read by the part's own property (never an inherited one: `constructor` and `__proto__` are not
 * fields). A list is read by a position (`tags.0`: that element; a part of digits is a position, so `tags.01` and `tags.-1` are positions a list does not have: null) or, for any
 * other part, element by element (`items.name`: the list of every element's `name`, null where an element has none). Whatever sits at the end of the path is returned as it is —
 * a text stays a text, an id stays an id.
 */
export function readPath(value, segments, at = 0) {
    if (at === segments.length) return value === undefined ? null : value;
    const part = segments[at];
    if (Array.isArray(value)) {
        if (POSITION.test(part)) return Object.hasOwn(value, part) ? readPath(value[part], segments, at + 1) : null;
        return value.map((element) => readPath(element, segments, at));
    }
    if (value !== null && typeof value === 'object') return Object.hasOwn(value, part) ? readPath(value[part], segments, at + 1) : null;
    return null;
}

/**
 * Cuts rows down to the fields asked for — `{ [name]: value-at-the-path }`, the names as typed, every row with every key — and remembers which top-level names no row had.
 * One shaper serves every listing of a run, so "no row has it" means no returned row of any listing.
 */
export class FieldShaper {
    constructor(fields) {
        this.fields = fields;
        this.tops = [...new Set(fields.map((f) => f.segments[0]))];
        this.seen = new Set();
        this.rows = 0;
        this.firstKeys = null;
    }

    shape(row) {
        this.rows += 1;
        if (this.firstKeys === null) this.firstKeys = isPlain(row) ? Object.keys(row) : [];
        if (this.seen.size < this.tops.length && row !== null && typeof row === 'object') {
            for (const top of this.tops) if (!this.seen.has(top) && Object.hasOwn(row, top)) this.seen.add(top);
        }
        // fromEntries defines each key as an own property: a field called `__proto__` stays a field
        return Object.fromEntries(this.fields.map((f) => [f.name, readPath(row, f.segments)]));
    }

    /** The first parts of the paths that no row shaped so far has as its own field, none when no row was shaped (then nothing can be said). */
    unknownTops() {
        return this.rows === 0 ? [] : this.tops.filter((top) => !this.seen.has(top));
    }

    /** The stderr note for a name no row has (a typo reads as a column of nulls), or null. */
    note() {
        const unknown = this.unknownTops();
        if (unknown.length === 0) return null;
        const names = this.firstKeys.slice(0, 30);
        const more = this.firstKeys.length - names.length;
        return `note: --fields: no returned row has a field called ${unknown.map((n) => JSON.stringify(n)).join(', ')} (a path starts at the row's own fields and names are matched exactly), `
            + `so that column is null in every row; the first row has: ${names.length ? names.join(', ') : '(no fields)'}${more > 0 ? `, … (${more} more)` : ''}`;
    }
}

// ---- finding the rows of a result ---------------------------------------------------------------------------------------------

/**
 * The listings of a command result: [{ holder, at }] — the objects that carry a `rows` list. `at` is where the holder sits in the result: [] (the result itself, always first),
 * [key] (a listing nested under a key: `reasons`, `accounts`, `book`) or [key, i] (the i-th element of a list of listings: `listings`).
 */
export function findListings(result) {
    const found = [];
    if (!isPlain(result)) return found;
    const add = (holder, at) => { if (isPlain(holder) && Array.isArray(holder.rows)) found.push({ holder, at }); };
    add(result, []);
    for (const [key, value] of Object.entries(result)) {
        if (key === 'rows') continue;
        if (Array.isArray(value)) value.forEach((item, i) => add(item, [key, i]));
        else add(value, [key]);
    }
    return found;
}

/** A copy of `result` in which every holder found is replaced by change(holder, index); nothing of the original is changed. */
function rebuild(result, found, change) {
    let root = result;
    const copied = new Set();
    found.forEach(({ holder, at }, index) => {
        const next = change(holder, index);
        if (at.length === 0) {
            root = next;
            return;
        }
        if (root === result) root = { ...result };
        if (at.length === 1) {
            root[at[0]] = next;
            return;
        }
        const [key, i] = at;
        if (!copied.has(key)) {
            root[key] = result[key].slice();
            copied.add(key);
        }
        root[key][i] = next;
    });
    return root;
}

/** The result with `fields: [names]` after its `command` (first when it has none). A result that already has a `fields` of its own is not touched. */
function withFieldsKey(result, names) {
    if (!isPlain(result) || Object.hasOwn(result, 'fields')) return result;
    const entries = Object.entries(result);
    entries.splice(entries.findIndex(([key]) => key === 'command') + 1, 0, ['fields', names]);
    return Object.fromEntries(entries);
}

/**
 * --fields without --format ndjson: the same result with every row cut down to the fields (and `fields` saying which). A result with no rows is returned as it is, with a note.
 * `note(text)` writes a line to stderr.
 */
export function shapeResult(result, fields, note) {
    const found = findListings(result);
    if (found.length === 0) {
        note('note: --fields: this result holds no rows, so there is nothing to cut down; it is printed as it is');
        return result;
    }
    const shaper = new FieldShaper(fields);
    const shaped = rebuild(result, found, (holder) => ({ ...holder, rows: holder.rows.map((row) => shaper.shape(row)) }));
    const said = shaper.note();
    if (said) note(said);
    return withFieldsKey(shaped, fields.map((f) => f.name));
}

// ---- NDJSON --------------------------------------------------------------------------------------------------------------------

const LINE_BREAKS = /[\u0085\u2028\u2029]/g;
const escapeBreak = (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

/**
 * One value as one line of JSON (no newline at the end). JSON itself escapes a newline inside a text; U+0085, U+2028 and U+2029 it leaves as they are, and readers that split
 * lines on them (Python's splitlines, a JavaScript source) would cut a row in two — they are written as escapes. A value JSON cannot carry (a BigInt, a cycle) goes through `safe`.
 */
export function jsonLine(value, safe = (v) => v) {
    let text;
    try { text = JSON.stringify(value); } catch { text = JSON.stringify(safe(value)); }
    return (text === undefined ? 'null' : text).replace(LINE_BREAKS, escapeBreak);
}

/**
 * Opens the --out file of an ndjson run for writing, empty, with mode 0600: the lines are the account's data. A file that is already there keeps its mode when it is opened for
 * writing, so the mode is made private before the first line is written (as out-file.mjs writePrivate does for what `capture` saves, and cli.mjs writeResultFile for the JSON
 * output's --out since 2026-10-10: before that the JSON form was created with the default mode).
 */
function openPrivate(file) {
    const fd = fs.openSync(file, 'w', 0o600);
    try { fs.fchmodSync(fd, 0o600); } catch { /* a file system that has no modes: nothing to make private */ }
    return fd;
}

/**
 * The lines of ONE listing of a run, fed by the pager. page(n, rows) takes the rows of page n as the reader returned them; pages are released in page order from `firstPage`, so a
 * reader that delivers them out of order still gets its rows written in order. Up to `limit` rows are kept (what the command's --limit returns); each is projected with the
 * command's own `project` (the way Array.map would call it: row, index in the listing) and written. `kept` is the array of projected rows readList hands back.
 */
export class ListingStream {
    constructor({ out, name, listing, firstPage, limit, project }) {
        this.out = out;
        this.name = name;
        this.listing = listing;
        this.limit = limit;
        this.project = project;
        this.next = firstPage;
        this.pending = new Map();
        this.kept = [];
    }

    /**
     * Takes the rows of page `pageNumber` and writes every page that is next in line. The answer is a promise that settles when the lines have LEFT the process (the callback of the
     * write), and it rejects when they cannot: the pager waits for it (paging.mjs `onPage`) before it asks for the next page, so a slow reader slows the read, and a reader that has gone
     * ends it at the first page it refuses — not a page later. A signal that has ended the output (interrupted()) ends the read at the next page that comes in.
     */
    async page(pageNumber, list) {
        this.pending.set(pageNumber, list);
        this.live();
        while (this.pending.has(this.next)) {
            const rows = this.pending.get(this.next);
            this.pending.delete(this.next);
            this.next += 1;
            await this.release(rows);
            this.live();
        }
    }

    /** Throws once a signal has ended the output (interrupted()): nothing more is written, and the read must not go on asking for pages either. */
    live() {
        if (this.out.frozen) throw this.out.interruptedError();
    }

    async release(rows) {
        const room = this.limit ? this.limit - this.kept.length : Infinity;
        if (room <= 0 || rows.length === 0) return;
        const take = rows.length > room ? rows.slice(0, room) : rows;
        const lines = [];
        for (const row of take) {
            const shown = this.project ? this.project(row, this.kept.length) : row;
            this.kept.push(shown);
            lines.push(this.out.lineOf(shown, this.listing));
        }
        // handed over at once and counted at once — a summary written while these lines are still on their way has them before it — and counted out again if the pipe refuses them
        const left = this.out.write(lines.join(''));
        this.out.rowsWritten += lines.length;
        if (!(await left)) {
            this.out.rowsWritten -= lines.length;
            throw this.out.closedError();
        }
    }

    /** The rows kept, once the read is over: `expected` is how many rows the read returns, and a page that never arrived would make the two differ. */
    finish(expected) {
        if (this.pending.size > 0 || this.kept.length !== expected) {
            throw new Error(`internal: ${this.name}: the stream wrote ${this.kept.length} rows and has ${this.pending.size} pages waiting, the read returned ${expected} rows`);
        }
        return this.kept;
    }
}

/**
 * The output of a --format ndjson run: where the lines go (stdout, or the --out file, created 0600 when the first line is written and truncated then, as `>` would), the rows
 * written so far, the summary. `io` is the CLI's { stdout, stderr }; `safe` turns a value JSON cannot carry into one it can (write-plan.mjs jsonSafe).
 */
export class NdjsonOutput {
    constructor({ io, outFile = null, fields = null, safe }) {
        this.io = io;
        this.outFile = outFile;
        this.fields = fields;
        this.shaper = fields ? new FieldShaper(fields) : null;
        this.safe = safe;
        this.fd = null;
        this.failure = null;
        this.closedBy = null;
        this.rowsWritten = 0;
        this.listings = [];
        this.started = false;
        this.ended = false;
        this.opened = false; // the --out file has been created / truncated by a line of this run
        this.frozen = false; // a signal ended the output: the interrupt summary is its last line
        this.tail = null; // the answer of the last write to stdout: when it settles, everything written before it has left too
        this.summaryWritten = false; // the summary line of a run that stopped has been written
    }

    /** One row as one line (with its newline): cut down to --fields, and tagged with the listing it belongs to when the run reads several. */
    lineOf(row, listing) {
        let line = this.shaper ? this.shaper.shape(row) : row;
        if (listing !== null && listing !== undefined) {
            if (!isPlain(line) || Object.hasOwn(line, 'listing')) {
                throw new DyError('NDJSON_LISTING_KEY', `a row of the listing ${JSON.stringify(listing)} cannot carry the listing name: it is not an object or has a field called "listing" of its own`,
                    { hint: 'Use --format json for this command, or leave the field "listing" out of --fields.' });
            }
            line = { listing, ...line };
        }
        return `${jsonLine(line, this.safe)}\n`;
    }

    /**
     * Writes text where the lines go. A file that cannot be written, or a stdout whose reader is known to have gone, stops the run with an error: reading on would be for nobody. The
     * answer is a promise of whether the text has LEFT the process: a file is written at once; for stdout it settles when stdout's callback fires — true, or false when it reports an error
     * (a pipe whose reader went away says EPIPE a moment after the write, and `closedBy` keeps the first reason). It never rejects: whoever waits for it decides what a refusal means.
     */
    write(text) {
        if (text === '' || this.frozen) return SETTLED; // (frozen: the interrupt summary is the last line; what arrives while the process waits to exit is not written after it)
        this.started = true;
        if (this.outFile) {
            if (this.failure) throw this.failure;
            try {
                this.fd ??= openPrivate(this.outFile);
                this.opened = true;
                fs.writeFileSync(this.fd, text);
            } catch (error) {
                this.failure = new DyError('OUT_WRITE_FAILED', `could not write --out ${this.outFile} (${error?.code ?? 'error'}); the read stopped after ${this.rowsWritten} rows`);
                throw this.failure;
            }
            return SETTLED;
        }
        if (this.closedBy) throw this.closedError();
        let settle;
        const left = new Promise((resolve) => { settle = resolve; });
        this.io.stdout.write(text, (error) => {
            if (error) this.closedBy ??= error.code ?? 'error';
            settle(!error);
        });
        this.tail = left;
        return left;
    }

    /** The error of a stdout whose reader has gone (the lines it refused are not counted as written). */
    closedError() {
        return new DyError('OUTPUT_CLOSED', `stdout was closed by its reader (${this.closedBy}); the read stopped after ${this.rowsWritten} rows`);
    }

    /** A listing starts: readList asks for the stream that will write its rows. A second listing in a run needs a name for each, or its rows could not be told apart. */
    begin({ name, listing, firstPage, limit, project }) {
        if (this.listings.length > 0 && (listing === null || listing === undefined || this.listings.some((l) => l.listing === null))) {
            throw new DyError('NDJSON_LISTINGS', `${name}: this run reads more than one listing and does not name them, so their rows could not be told apart in one stream`,
                { hint: 'Use --format json for this command.' });
        }
        const stream = new ListingStream({ out: this, name, listing: listing ?? null, firstPage, limit, project });
        this.listings.push(stream);
        return stream;
    }

    close() {
        if (this.fd === null) return;
        try { fs.closeSync(this.fd); } catch { /* the lines were written; closing cannot unwrite them */ }
        this.fd = null;
    }

    /**
     * The command finished: the rows it did not stream are written now (in the order the result holds them), then the summary — the result without its rows, `fields` after
     * `command`, and what `decorate` adds (the transport). Returns where the lines went, 'stdout' or 'file'.
     */
    finish(out, decorate, note) {
        if (this.frozen) return this.outFile ? 'file' : 'stdout'; // a signal has ended the output already, with its own summary
        const result = out.result;
        const found = findListings(result);
        const streamedOf = new Map(this.listings.map((l) => [l.kept, l]));
        const matched = new Set();
        // a listing is named as it was when it was streamed (or not named: then its lines carry no name either); one written now is named by its place when it is an element of a list
        const tagOf = (holder, at) => {
            const stream = streamedOf.get(holder.rows);
            return stream ? stream.listing : at.length === 2 ? `${at[0]}[${at[1]}]` : null;
        };
        for (const { holder, at } of found) {
            const stream = streamedOf.get(holder.rows);
            if (stream) {
                matched.add(stream);
                continue;
            }
            const lines = holder.rows.map((row) => this.lineOf(row, tagOf(holder, at)));
            this.write(lines.join(''));
            this.rowsWritten += lines.length;
        }
        // rows that were streamed but are not in the result any more: the command shaped them after readList. Said, never hidden.
        const lost = this.listings.filter((l) => !matched.has(l));
        if (found.length === 0) note('note: --format ndjson: this result holds no rows, so only the summary line is written');
        const said = this.shaper?.note();
        if (said) note(said);
        let summary = isPlain(result)
            ? rebuild(result, found, (holder, index) => {
                const { rows, ...rest } = holder;
                const tag = tagOf(holder, found[index].at);
                return tag ? { listing: tag, ...rest } : rest;
            })
            : { result };
        if (this.fields) summary = withFieldsKey(summary, this.fields.map((f) => f.name));
        summary = decorate(summary);
        if (lost.length) {
            note(`[NDJSON_ROWS_NOT_IN_RESULT] ${lost.map((l) => l.name).join('; ')}: the rows written are not the rows the command's result holds; use --format json for this command`);
            summary = { ...summary, streamedRowsNotInResult: lost.map((l) => l.listing ?? l.name) };
        }
        this.write(`${jsonLine({ _summary: summary }, this.safe)}\n`);
        this.ended = true;
        this.close();
        if (this.outFile) note(`wrote ${this.outFile}`);
        return this.outFile ? 'file' : 'stdout';
    }

    /**
     * The command stopped on an error: the summary says so. A usage error (exit 2) comes before anything was read and writes nothing, so the --out file it would have created
     * or truncated is left alone — and so is the --out file of any run that stopped before one line was written into it. Best effort: a summary that cannot be written does not
     * hide the error.
     */
    fail(err, decorate, command) {
        if (this.ended) return;
        this.ended = true;
        try {
            if (err?.exitCode === 2 && !this.started) return;
            if (this.outFile && !this.opened) return; // nothing of this run is in the file: an earlier file at that path stays (the JSON output's --out is not touched by a run that fails either)
            const [site, ...rest] = String(command ?? '').split(' ');
            const error = err instanceof DyError
                ? { code: err.code, message: err.message.replace(/^\[[A-Z0-9_]+\] /, ''), exitCode: err.exitCode, ...(err.hint ? { hint: err.hint } : {}) }
                : { code: 'INTERNAL', message: String(err?.message ?? err).split('\n')[0], exitCode: 1 };
            let summary = { site, command: rest.join(' '), ...(this.fields ? { fields: this.fields.map((f) => f.name) } : {}), complete: false, returned: this.rowsWritten, error };
            summary = decorate(summary);
            this.write(`${jsonLine({ _summary: summary }, this.safe)}\n`);
            this.summaryWritten = true;
        } catch { /* the error that stopped the run is the one to report */ } finally {
            this.close();
        }
    }

    /**
     * What stderr adds after an error when lines were already written (null when none were): the hint of the error may say "Nothing was returned", which is true of a JSON result and
     * not of these lines. Ask after fail(): whether the last line is a summary depends on whether it could be written. An error of the output itself (a reader that has gone, a file that
     * cannot be written) says how many rows were written in its own words, and has no hint to correct: no note.
     */
    stoppedNote(err) {
        const n = this.rowsWritten;
        if (n === 0 || err?.code === 'OUTPUT_CLOSED' || err?.code === 'OUT_WRITE_FAILED') return null;
        const closing = this.summaryWritten ? 'the last line is a summary with complete: false and the error' : 'no summary line could be written after them';
        return `note: --format ndjson: ${n} ${n === 1 ? 'row was' : 'rows were'} already returned (written to ${this.outFile ?? 'stdout'}) before this error — rows of the listing, not all of it; ${closing}`;
    }

    /** The error that stops a read once a signal has ended the output (and the one in the summary the signal writes). */
    interruptedError() {
        return new DyError('INTERRUPTED', 'the run was stopped by a signal; the lines before this one are the rows read so far', { exitCode: EXIT.INTERRUPTED });
    }

    /**
     * A signal is going to end the process (bin/dy.mjs runs the interrupt hooks, then exits): the lines are closed with a summary that says so, nothing is written after it, and
     * the process waits until what was written has left it — a pipe whose reader is slow still holds the end of the last page, and exiting would cut it in the middle of a line.
     * (The hooks have a clock of their own, interrupt.mjs HOOK_MS: a reader that does not read at all does not keep the process.)
     */
    async interrupted(decorate, command) {
        this.fail(this.interruptedError(), decorate, command);
        this.frozen = true;
        await this.flushed();
    }

    /**
     * Resolves when everything written to stdout so far has left the process: the callback of the last write (a Writable calls them in the order of the writes; a write that reported
     * an error has settled too, so a reader that has gone is not waited for). A file is written at once, and nothing is waiting. `main` waits for it before it lets the interrupt hook
     * go, and the hook waits for it before the process exits.
     */
    flushed() {
        return this.tail === null ? Promise.resolve() : this.tail.then(() => undefined);
    }
}

/**
 * Prepares the output of a --format ndjson run. Usage errors (exit 2) before anything is read: an --out that cannot be written. Nothing is created yet — the file appears
 * with its first line.
 */
export function openNdjson({ io, outFile, fields, safe }) {
    if (outFile !== undefined) {
        const problem = outProblem(outFile);
        if (problem) throw usageError(`--out ${outFile}: ${problem}`, 'Nothing was asked of the platform; fix the path and run again.');
    }
    return new NdjsonOutput({ io, outFile: outFile ?? null, fields, safe });
}
