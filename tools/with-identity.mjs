#!/usr/bin/env node
// tools/with-identity.mjs — W0-2 of docs/EVIDENCE-CAMPAIGN.md section 7 (step 5 of section 5, 0.0): runs `dy` with the identity the session must have put in the CHILD's environment, from a baseline file.
//
//   node tools/with-identity.mjs --baseline <file> --site <qianchuan|fxg|compass|buyin> -- <arguments of dy>
//
// `dy` checks who the session is before a command when it finds DY_EXPECT_SHOP_ID (and DY_EXPECT_AAVID, for 千川) in its environment (src/identity.mjs), but it has no option that reads a baseline file
// (the --identity-from of tools/acceptance-qc-run2.mjs is that script's own), and a value typed on the command line is in `ps`, in the shell history and in the terminal. This wrapper reads the file (the same
// format as readIdentityFile of that script: JSON outside the repository, mode 0600, a numeric shopId and aavid), checks it, and starts bin/dy.mjs as a child with the two values in ITS environment and nowhere
// else: not in its argument vector, not in a file, not in what this tool prints. Everything the child writes passes a scrubber that replaces each literal occurrence of either value by <redacted> (also one
// that is cut between two reads) — defence in depth: dy prints masked ids itself. The exit code is the child's; an interrupt signal sent to this tool is passed on to the child. It writes nothing and reads
// no file but the baseline. It was built and tested with made-up values and a stub in place of dy (test/with-identity.test.mjs; docs/VALIDATION.md section 26; a mistake of those tests did start the real dy,
// read-only, three times: point 7 there). Since 2026-10-08 it has been run on a real baseline file with the real dy: around the idle windows (`dy session identity` before and after; the baseline values did not
// appear in what it printed: section 27) and around the reads of sections 31 and 34, identity MATCH each time.
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DY_ENTRY = path.join(REPO_ROOT, 'bin/dy.mjs');
export const SITES = Object.freeze(['qianchuan', 'fxg', 'compass', 'buyin']);
/** The names src/identity.mjs reads (EXPECT_ENV). */
export const EXPECT_VARS = Object.freeze({ shopId: 'DY_EXPECT_SHOP_ID', aavid: 'DY_EXPECT_AAVID', userId: 'DY_EXPECT_USER_ID' });
export const REDACTION = '<redacted>';
/** The exit codes of this tool itself; every other code is the child's. dy uses 0, 1, 2, 76, 77, 79 and 130: these three never collide with it. */
export const EXIT = Object.freeze({ USAGE: 64, REFUSED: 65, START: 70 });
export const MAX_BASELINE_BYTES = 8192;
const INTERRUPTS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']);
const USAGE = 'usage: node tools/with-identity.mjs --baseline <file> --site <qianchuan|fxg|compass|buyin> -- <arguments of dy>';

// ---- the command line

/**
 * @param {string[]} argv
 * @returns {{ help: true } | { error: string } | { baseline: string, site: string, dyArgs: string[] }}
 * An error is one of a few fixed sentences: nothing that was typed is repeated (it could be a value).
 */
export function parseArguments(argv) {
    const dash = argv.indexOf('--');
    const own = dash < 0 ? argv : argv.slice(0, dash);
    if (own.some((arg) => arg === '-h' || arg === '--help')) return { help: true };
    const opts = {};
    for (let i = 0; i < own.length; i += 1) {
        const m = /^--(baseline|site)(?:=([\s\S]*))?$/.exec(String(own[i]));
        if (m === null) return { error: String(own[i]).startsWith('-') ? 'unknown option' : 'unexpected argument before --' };
        if (Object.hasOwn(opts, m[1])) return { error: `--${m[1]} given twice` };
        let value = m[2];
        if (value === undefined) {
            i += 1;
            value = own[i];
            if (value === undefined) return { error: `--${m[1]} needs a value` };
        }
        opts[m[1]] = value;
    }
    if (dash < 0) return { error: 'the arguments for dy come after --' };
    if (opts.baseline === undefined || opts.baseline === '') return { error: 'no --baseline <file> was given' };
    if (opts.site === undefined || opts.site === '') return { error: 'no --site was given' };
    if (!SITES.includes(opts.site)) return { error: `--site is one of ${SITES.join(', ')}` };
    const dyArgs = argv.slice(dash + 1);
    if (dyArgs.length === 0) return { error: 'there are no arguments for dy after --' };
    return { baseline: opts.baseline, site: opts.site, dyArgs };
}

/** Is there an --expect-* option among the arguments for dy? The values come only from the baseline file: a mix would be ambiguous. */
export function expectInArguments(args) {
    return args.some((arg) => typeof arg === 'string' && arg.startsWith('--expect-'));
}

/** The names of the DY_EXPECT_* variables that `env` already has (also when empty): the values come only from the baseline file. */
export function presetVariables(env) {
    return Object.values(EXPECT_VARS).filter((name) => Object.hasOwn(env, name) && env[name] !== undefined);
}

/**
 * The commands of dy that never ask the platform who the session is: the identity precheck (src/identity-guard.mjs) is part of the commands that send a request of their own — every named command, `api --execute`,
 * `sign-check --execute`, `session identity` — and these five send none. A run of one of them under this tool is no check, and the one a window of the evidence campaign is made with is `capture`. The value is null
 * for a command of its own, or the list of the subcommands of a group. A test keeps this list in step with the help texts of the commands.
 */
export const WITHOUT_IDENTITY_CHECK = Object.freeze({ capture: null, doctor: null, sites: null, session: Object.freeze(['export', 'status']) });

/** The name (the tool's own word for it) of the dy command in `dyArgs` when it is one of those that never ask who the session is; else null. Nothing that was typed is passed on: the result is a key of the list above. */
export function commandWithoutCheck(dyArgs) {
    const [first, second] = dyArgs;
    if (typeof first !== 'string' || !Object.hasOwn(WITHOUT_IDENTITY_CHECK, first)) return null;
    const subcommands = WITHOUT_IDENTITY_CHECK[first];
    if (subcommands === null) return first;
    const sub = subcommands.find((name) => name === second);
    return sub === undefined ? null : `${first} ${sub}`;
}

/** The environment of the child: `base` plus the shop for every site and the aavid for 千川 only. `base` is not changed. */
export function childEnvironment({ site, baseline, base }) {
    const env = { ...base, [EXPECT_VARS.shopId]: baseline.shopId };
    if (site === 'qianchuan') env[EXPECT_VARS.aavid] = baseline.aavid;
    return env;
}

// ---- the baseline file

function refuse(reason) { return { ok: false, reason }; }
const codeOf = (error) => (/^E[A-Z0-9]+$/.test(String(error?.code)) ? error.code : 'error');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Why this path may not be read: inside the repository of the tool, or inside a git working tree. null: neither. */
function locate(absolute, repoRoot) {
    let dir;
    try { dir = fs.realpathSync(path.dirname(absolute)); } catch { return null; }
    // (the repository is found by what the file system says — the device and the inode of a directory — and not by comparing spellings: a file system that does not tell cases apart, macOS by default, has many spellings of one path)
    let repo = null;
    try { const st = fs.statSync(repoRoot, { bigint: true }); repo = { dev: st.dev, ino: st.ino }; } catch { /* no such directory: nothing is inside it */ }
    for (let at = dir; repo !== null;) {
        try { const st = fs.statSync(at, { bigint: true }); if (st.dev === repo.dev && st.ino === repo.ino) return 'lies inside the repository of this tool'; } catch { /* not readable: not this one */ }
        const up = path.dirname(at);
        if (up === at) break;
        at = up;
    }
    for (let at = dir; ;) {
        if (fs.existsSync(path.join(at, '.git'))) return 'lies inside a git working tree';
        const up = path.dirname(at);
        if (up === at) return null;
        at = up;
    }
}

const NOT_USABLE = 'is not a usable identifier (a string of digits within the accepted length)';

/** A baseline field as a string of digits of 6 to `max` digits: { text } or { problem } — a fixed sentence that names no value, no length and no part of one. */
function identifier(value, max) {
    if (value === undefined || value === null) return { problem: 'is missing' };
    let text;
    if (typeof value === 'number') {
        // (a JSON number above 2^53 has been rounded by the time it is parsed: it is not the id that was written)
        if (!Number.isSafeInteger(value)) return { problem: 'is a number that cannot be read exactly (write it as a string of digits)' };
        if (value < 0) return { problem: NOT_USABLE };
        text = String(value);
    } else if (typeof value === 'string') {
        text = value;
    } else {
        return { problem: NOT_USABLE };
    }
    if (!/^\d+$/.test(text) || text.length < 6 || text.length > max || /^0+$/.test(text)) return { problem: NOT_USABLE };
    return { text };
}

/**
 * The identity a session must have, from a private file (0600, outside the repository): `shopId` (6 to 20 digits) and `aavid` (6 to 25 digits). Other keys are ignored.
 * @returns {{ ok: true, shopId: string, aavid: string } | { ok: false, reason: string }} the reason names the file or the field at fault in a fixed sentence — no value, no length, no part of a value
 */
export function readBaseline(file, { repoRoot = REPO_ROOT } = {}) {
    if (typeof file !== 'string' || file === '') return refuse('no baseline file was given');
    const absolute = path.resolve(file);
    let link;
    try { link = fs.lstatSync(absolute); } catch (error) { return refuse(`the baseline file could not be read (${codeOf(error)})`); }
    if (link.isSymbolicLink()) return refuse('the baseline file is a symbolic link (not followed)');
    if (!link.isFile()) return refuse('the baseline file is not a regular file');
    const where = locate(absolute, repoRoot);
    if (where !== null) return refuse(`the baseline file ${where}`);
    if ((link.mode & 0o077) !== 0) return refuse('the baseline file must not be accessible by group or others (chmod 600)');
    if (link.size === 0) return refuse('the baseline file is empty');
    if (link.size > MAX_BASELINE_BYTES) return refuse('the baseline file is larger than a baseline file can be');
    let fd;
    // (no following of a link, and no waiting for a writer if the file was swapped for a fifo after the check above)
    try { fd = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)); } catch (error) { return refuse(`the baseline file could not be read (${codeOf(error)})`); }
    let text;
    try {
        const opened = fs.fstatSync(fd);
        if (!opened.isFile() || opened.ino !== link.ino || opened.dev !== link.dev) return refuse('the baseline file changed while it was being opened');
        // (the mode was looked at before the file was opened, on the path: it is looked at again on the file that was opened)
        if ((opened.mode & 0o077) !== 0) return refuse('the baseline file must not be accessible by group or others (chmod 600)');
        if (opened.size > MAX_BASELINE_BYTES) return refuse('the baseline file is larger than a baseline file can be');
        const buffer = Buffer.allocUnsafe(opened.size);
        let filled = 0;
        while (filled < opened.size) {
            const n = fs.readSync(fd, buffer, filled, opened.size - filled, filled);
            if (n === 0) break;
            filled += n;
        }
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, filled)); } catch { return refuse('the baseline file is not JSON'); }
    } catch (error) {
        return refuse(`the baseline file could not be read (${codeOf(error)})`);
    } finally {
        try { fs.closeSync(fd); } catch { /* nothing to do */ }
    }
    let parsed;
    // (the message of the parser quotes the text it stopped at, and this file holds the values: it is not passed on)
    try { parsed = JSON.parse(text); } catch { return refuse('the baseline file is not JSON'); }
    if (!isObject(parsed)) return refuse('the baseline file is not a JSON object');
    const shop = identifier(parsed.shopId, 20);
    if (shop.problem !== undefined) return refuse(`the baseline file: field shopId ${shop.problem}`);
    const aavid = identifier(parsed.aavid, 25);
    if (aavid.problem !== undefined) return refuse(`the baseline file: field aavid ${aavid.problem}`);
    return { ok: true, shopId: shop.text, aavid: aavid.text };
}

// ---- the scrubber

/**
 * A stream filter that replaces each literal occurrence of any of `values` by `replacement`, also when the occurrence is cut between two writes. It works on bytes. `write(chunk)` returns what can be
 * let out now; `end()` returns the rest. A maximal run of bytes that belongs to an occurrence — occurrences that overlap or touch are one run — becomes ONE replacement. What is held back between
 * writes is the part that could still turn out to be (the start of) an occurrence: a tail that is a proper prefix of a value, and an occurrence that reaches the end of the data (another may follow or overlap it);
 * a line that ends in neither goes out at once.
 * @param {string[]} values
 * @param {string} [replacement]
 */
export function createScrubber(values, replacement = REDACTION) {
    const needles = [...new Set(values.filter((v) => typeof v === 'string' && v.length > 0))].map((v) => Buffer.from(v, 'utf8'));
    const marker = Buffer.from(replacement, 'utf8');
    let carry = Buffer.alloc(0);
    /** The runs [start, end) of `buffer` that belong to an occurrence of a value, sorted; occurrences that overlap or touch are one run. */
    const runsOf = (buffer) => {
        const found = [];
        for (const needle of needles) for (let at = buffer.indexOf(needle); at !== -1; at = buffer.indexOf(needle, at + 1)) found.push([at, at + needle.length]);
        found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
        const runs = [];
        for (const [start, end] of found) {
            const last = runs.at(-1);
            if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end); else runs.push([start, end]);
        }
        return runs;
    };
    const redact = (buffer, upTo, runs) => {
        const parts = [];
        let at = 0;
        for (const [start, end] of runs) {
            if (end > upTo) break;
            parts.push(buffer.subarray(at, start), marker);
            at = end;
        }
        parts.push(buffer.subarray(at, upTo));
        return Buffer.concat(parts);
    };
    return {
        write(chunk) {
            const data = Buffer.concat([carry, typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk]);
            const runs = runsOf(data);
            let hold = data.length;
            // the tail that is the start of a value
            for (const needle of needles) {
                for (let length = Math.min(needle.length - 1, data.length); length >= 1; length -= 1) {
                    if (data.subarray(data.length - length).equals(needle.subarray(0, length))) { hold = Math.min(hold, data.length - length); break; }
                }
            }
            // a run that reaches the held part, or touches it, is held whole: what comes next may join it
            for (const [start, end] of runs) if (start < hold && end >= hold) hold = start;
            const out = redact(data, hold, runs);
            carry = Buffer.from(data.subarray(hold));
            return out;
        },
        end() {
            const data = carry;
            carry = Buffer.alloc(0);
            return redact(data, data.length, runsOf(data));
        },
    };
}

// ---- running dy

/** The exit code of a child that ended by a signal: 130 for the four interrupt signals, 128 plus the number for another. */
const signalExit = (signal) => {
    if (INTERRUPTS.includes(signal)) return 130;
    const number = os.constants.signals[signal];
    return typeof number === 'number' ? 128 + number : 1;
};

/**
 * Everything `source` gives goes through `scrubber` to `dest`; resolves when `source` has ended and the last of it was written.
 * A reader that is slow is waited for (the child is paused until `dest` drains). A reader that is GONE (`| head` has exited, the terminal was closed: `dest` is destroyed and will never drain) is not: what the
 * child writes from then on is dropped, as `dy` itself drops it (bin/dy.mjs ignores the dead stream and runs on), but it is still READ — a child nobody reads fills its pipe and waits for ever to write, and so would this tool.
 */
function pump(source, scrubber, dest) {
    return new Promise((resolve) => {
        let ended = false;
        // (a stream that was ended and is written to anyway is destroyed by Node, so `destroyed` is the one thing to look at)
        const gone = () => dest.destroyed === true;
        const put = (piece) => {
            if (piece.length === 0 || gone()) return;
            let ok = true;
            try { ok = dest.write(piece) !== false; } catch { /* a stream that is closed */ }
            if (ok || typeof dest.once !== 'function') return;
            source.pause();
            // (a reader that dies while it is waited for gives 'close', not 'drain')
            const resume = () => { for (const event of ['drain', 'close']) dest.off?.(event, resume); source.resume(); };
            for (const event of ['drain', 'close']) dest.once(event, resume);
        };
        const end = () => { if (ended) return; ended = true; put(scrubber.end()); resolve(); };
        source.on('data', (chunk) => put(scrubber.write(chunk)));
        source.on('end', end);
        source.on('close', end);
        source.on('error', end);
    });
}

function runChild({ command, args, env, stdout, stderr, values, signals, spawn }) {
    return new Promise((resolve) => {
        const say = (stream, text) => { try { stream.write(text); } catch { /* a stream that is closed */ } };
        let child;
        // (a child of its own process group: a signal sent to the whole group of this tool reaches this tool only, and is passed on once — not once by the kernel and once by this tool)
        try { child = spawn(command, args, { env, stdio: ['inherit', 'pipe', 'pipe'], detached: true }); } catch (error) {
            say(stderr, `with-identity: dy could not be started (${codeOf(error)})\n`);
            resolve(EXIT.START);
            return;
        }
        const handlers = INTERRUPTS.map((name) => [name, () => { try { child.kill(name); } catch { /* the child is gone */ } }]);
        for (const [name, handler] of handlers) signals.on(name, handler);
        let finished = false;
        const finish = (code) => {
            if (finished) return;
            finished = true;
            for (const [name, handler] of handlers) signals.off(name, handler);
            resolve(code);
        };
        const drains = [pump(child.stdout, createScrubber(values), stdout), pump(child.stderr, createScrubber(values), stderr)];
        child.once('error', (error) => { say(stderr, `with-identity: dy could not be started (${codeOf(error)})\n`); finish(EXIT.START); });
        child.once('close', (code, signal) => { Promise.all(drains).then(() => finish(typeof code === 'number' ? code : signalExit(signal))); });
    });
}

export const HELP = `${USAGE}

W0-2 of docs/EVIDENCE-CAMPAIGN.md section 7. Runs bin/dy.mjs with the arguments after -- as a child whose environment holds the identity the session must have, read from a baseline file. dy then checks who the
session is before the command it was given sends its own request: a named command, api --execute or sign-check --execute asks the platform first (one more read-only GET than the same command without this tool:
a read that is meant to cost one request is run without it), and session identity is that question itself, set against the baseline (no GET more). Example:
  node tools/with-identity.mjs --baseline <baseline file> --site qianchuan -- session identity --site qianchuan --no-open
dy capture, doctor, sites, session export and session status never ask who the session is: this tool starts them all the same, says so in one line on stderr, and the baseline is not applied to them.

The baseline file: JSON, outside the repository, mode 0600, with "shopId" (6 to 20 digits) and "aavid" (6 to 25 digits), as strings of digits (or numbers that are exact); other keys are ignored. Both fields are required, whatever the site
(the same format as the --identity-from file of tools/acceptance-qc-run2.mjs), although only 千川 uses the aavid. Its values go to the environment of the child and nowhere else: DY_EXPECT_SHOP_ID for every site, DY_EXPECT_AAVID only with --site qianchuan. They are not in the
arguments of the child (ps shows those), not in a file, not in anything this tool prints. Everything the child writes on stdout and stderr passes a scrubber that replaces each literal occurrence of either value by <redacted>,
also one that is cut between two reads. That is defence in depth — dy prints masked ids itself — and it finds the literal text only, not the value spelled another way, and it takes no account of word boundaries: a shop id
of six digits is also cut out of a longer number, and a value that dy prints as a bare JSON number leaves JSON that no longer parses. The two streams are copied apart, each in its own order, not in the order of the two
together. The environment of a process can be read by the same user (ps with its environment option): the values are not hidden from that user.

Refused (exit 65), with a sentence that names the file or the field and never a value, a length or a part of one:
  DY_EXPECT_SHOP_ID, DY_EXPECT_AAVID or DY_EXPECT_USER_ID already set in the environment of this tool; an --expect-* option among the arguments for dy (the values come only from the baseline file, a mix would be
  ambiguous); a baseline file that is a symbolic link or not a regular file, lies inside the repository of this tool or inside any git working tree, can be accessed by group or others (chmod 600), is over 8 KiB, is not
  JSON or not an object, or has no usable shopId or aavid.
Usage errors (exit 64): a missing or repeated option, an unknown --site, no --, no arguments for dy after it.

exit codes: the child's own. This tool's own: 64 usage, 65 refused, 70 dy could not be started — numbers dy does not use (dy: 0, 1, 2, 76, 77, 79, 130). A child that ended by an interrupt signal is 130, by another signal
128 plus its number.
Signals: SIGINT, SIGTERM, SIGHUP and SIGQUIT sent to this tool are passed on to the child, each once (the child has a process group of its own, so a signal sent to the whole group of this tool is not delivered to it twice);
this tool waits for the child and exits with its code. A tool that is killed by SIGKILL cannot pass anything on: its child, which has a group of its own, keeps running; Ctrl-Z stops this tool only.

This tool writes no file. It was tested with made-up values and a stub in place of dy (a mistake of those tests did start the real dy, read-only, three times: docs/VALIDATION.md section 26, point 7). It has been
run on a real baseline file with the real dy since 2026-10-08: around two \`dy session identity\` runs (the baseline values did not appear in the output: section 27) and around the reads of sections 31 and 34,
identity MATCH each time.
`;

/**
 * @param {string[]} argv the arguments after the script name
 * @param {{ stdout?: {write: Function}, stderr?: {write: Function}, env?: object, signals?: {on: Function, off: Function}, spawn?: Function, node?: string, dyEntry?: string, repoRoot?: string }} [deps]
 *        stand-ins (tests); the command line passes none
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, deps = {}) {
    const out = deps.stdout ?? process.stdout;
    const err = deps.stderr ?? process.stderr;
    const env = deps.env ?? process.env;
    const say = (stream, text) => { try { stream.write(text); } catch { /* a stream that is closed */ } };
    // (a reader that went away - `| head`, a supervisor that closed its end - makes the next write fail with EPIPE; an error nobody listens to would end this tool with exit 1 and leave the child running, unwatched)
    if (deps.stdout === undefined) process.stdout.on('error', () => {});
    if (deps.stderr === undefined) process.stderr.on('error', () => {});
    const parsed = parseArguments(argv);
    if (parsed.help) { say(out, HELP); return 0; }
    if (parsed.error !== undefined) { say(err, `with-identity: ${parsed.error}\n${USAGE}\n`); return EXIT.USAGE; }
    const refused = (reason) => { say(err, `with-identity: refused: ${reason}\n`); return EXIT.REFUSED; };
    if (expectInArguments(parsed.dyArgs)) return refused('the dy arguments contain an --expect-* option (the expected identity comes only from the baseline file)');
    const preset = presetVariables(env);
    if (preset.length > 0) return refused(`the environment already sets ${preset.join(', ')} (the expected identity comes only from the baseline file; unset it)`);
    const baseline = readBaseline(parsed.baseline, { repoRoot: deps.repoRoot });
    if (!baseline.ok) return refused(baseline.reason);
    const unchecked = commandWithoutCheck(parsed.dyArgs);
    if (unchecked !== null) say(err, `with-identity: note: dy ${unchecked} does not check who the session is, so the baseline is not applied to it\n`);
    return runChild({
        command: deps.node ?? process.execPath, args: [deps.dyEntry ?? DY_ENTRY, ...parsed.dyArgs], env: childEnvironment({ site: parsed.site, baseline, base: env }),
        stdout: out, stderr: err, values: [baseline.shopId, baseline.aavid], signals: deps.signals ?? process, spawn: deps.spawn ?? nodeSpawn,
    });
}

// (the real path of the script that was started: a link to it still counts as the script being started)
const entry = (() => { try { return fs.realpathSync(process.argv[1]); } catch { return ''; } })();
if (entry !== '' && import.meta.url === pathToFileURL(entry).href) process.exitCode = await main(process.argv.slice(2));
