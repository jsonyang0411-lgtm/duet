#!/usr/bin/env node
// Run a write command WITH --execute against the real platform, but through a transport that lets only READS through.
//
//   node tools/dry-execute.mjs <command> [the command's options, without --execute]
//
// This is how a write command that has not been agreed for a real run is still run end to end on the real account: its reads are real (the list row, the detail, the carrier list, the
// reasons …), its page rules and its decision to send are real, and the send itself is refused here — the tool reports the request it would have sent and nothing reaches the
// platform. It needs no written agreement because no change can be made: the wrapper asks the read guard (src/read-guard.mjs `assertReadRequest`) for every request and anything that is
// not a read — whatever the command believes it is doing — is refused before the transport is touched. The wrapper only ever ADDS a restriction to the transport the command would use.
//
// The row of the command then says INDETERMINATE for the refused send (the plan cannot tell a refused send from a lost answer) — read that as "it would have sent, and this was the
// request". A command that decides NOT to send (STATE_CONFLICT, NO_CHANGE_NEEDED, a failed gate) shows its real verdict.
//
// Not for write commands that carry their own wrapper around `t.request`: the wrapper is a Proxy, and a command that replaces `t.request` on the transport it is given would be
// calling itself (the first version of aftersale-reject did; it uses the plan's `failure` hook now).
//
// --transport http (or XHS_TRANSPORT=http) is honoured: the reads then go out from this process exactly as the command would send them (the session from the debug port, a
// --session-file or XHS_COOKIE), and a refused write is reported with what the HTTP transport WOULD have put on the wire — the method, path and body, the NAMES of the headers (the
// signing ones among them) and how the request is signed; never a header's value. That is the preflight of a write's acceptance run over HTTP (--http-acceptance): the gate of the
// command is the real one, the body is the real one, and nothing is sent.

import fs from 'node:fs';
import { parseArgs } from '../src/args.mjs';
import { assertReadRequest } from '../src/read-guard.mjs';
import { PageTransport } from '../src/transport.mjs';
import { HttpTransport, buildHttpHeaders } from '../src/http.mjs';
import { getProfile, profileForPath } from '../src/sign.mjs';
import { DEFAULT_SITE, getSite } from '../src/sites.mjs';
import { loadHttpSession, requestedTransport } from '../src/commands/named.mjs';
import { transportOptions } from '../src/commands/request-options.mjs';

/**
 * Is this command one that takes its transport from the context (`withPage` / `runWriteCommand`), so the wrapper is what it sends through? A command that builds a transport itself
 * (api, capture, session-export) would bypass the wrapper — and `api` can send any write — so it is refused by its source, not by a list of names that could fall behind.
 * @returns {string|null} why not, or null when it is fine
 */
export function transportProblem(name, root = new URL('..', import.meta.url).pathname) {
    let text;
    try { text = fs.readFileSync(`${root}src/commands/${name}.mjs`, 'utf8'); } catch { return `src/commands/${name}.mjs does not exist`; }
    if (/new\s+(PageTransport|HttpTransport)\s*\(/.test(text)) return `${name} builds its own transport, so the read-only wrapper would not be what it sends through`;
    if (!/\b(runWriteCommand|withPage)\b/.test(text) && !/\bwith[A-Z]\w*Reader\b/.test(text)) return `${name} does not take its transport from the context (no withPage / runWriteCommand): not sure the wrapper is used`;
    return null;
}

const pathOf = (request) => { try { return new URL(request.url).pathname; } catch { return String(request.url); } };

/**
 * What a direct HTTP send of this request would put on the wire, without sending it: the method, the path with its query, the body, the NAMES of the headers (sorted) and how the
 * request is signed (`signedWith`). Never a header's value (the cookie and the signature are credentials). Pure.
 */
export function describeHttpRequest(request, session, { app } = {}) {
    const url = new URL(request.url);
    const profile = getProfile(app ?? profileForPath(url.pathname).appId);
    const { headers, signedWith } = buildHttpHeaders(request, session, { profile, asWrite: true });      // a refused request is described as the WRITE it would have been
    return { method: request.method, path: `${url.pathname}${url.search}`, body: request.body ?? null, headerNames: Object.keys(headers).sort(), signedWith };
}

/**
 * Wrap a transport so that only reads go through. `onRead` / `onRefused` are told every request by method and path; `onRefused` also gets what `describe(request, options)`
 * says the refused request would have been (or null).
 */
export function readOnlyTransport(real, { onRead = () => {}, onRefused = () => {}, describe = null } = {}) {
    return new Proxy(real, {
        get(target, prop) {
            if (prop === 'request') {
                return async (request, opts) => {
                    const where = `${request.method} ${pathOf(request)}`;
                    try {
                        assertReadRequest(request);
                    } catch {
                        let would = null;
                        try { would = describe ? describe(request, opts) : null; } catch { would = null; }
                        onRefused(where, would);
                        throw new Error(`[DRY-EXECUTE] refused a non-read: ${where}`);
                    }
                    onRead(where);
                    return target.request(request, opts);
                };
            }
            const v = Reflect.get(target, prop, target);
            return typeof v === 'function' ? v.bind(target) : v;
        },
    });
}

/**
 * Run `mod.run` with --execute through read-only transports.
 * @param {object} p
 * @param {object} p.mod             the command module ({ options, run })
 * @param {string[]} p.argv          the command's arguments (without --execute)
 * @param {object} [p.env]
 * @param {Function} [p.note]        (text) → stderr line
 * @param {Function} [p.makeTransport] ({ site, opts, ctx }) → the real transport (default: the transport the command asked for — the page transport, or with --transport http /
 *                                    XHS_TRANSPORT=http the HTTP transport on the session the command would load)
 * @param {object} [p.session]       a normalized session for the HTTP transport (tests; otherwise loaded as the command loads it)
 * @param {Function} [p.httpSend]    replaces only the network send of the HTTP transport (tests)
 * @returns {Promise<{ result, exitCode, reads: string[], refused: string[], wouldSend: object[], error: object|null }>}
 */
export async function dryExecute({ mod, argv, env = process.env, note = (m) => process.stderr.write(`${m}\n`), makeTransport, session = null, httpSend = undefined }) {
    const { opts } = parseArgs([...argv, ...(mod.options?.execute ? ['--execute'] : [])], { help: { type: 'boolean' }, ...mod.options });
    const reads = [];
    const refused = [];
    const wouldSend = [];
    const ctx = { env, note, transportFactory: null };
    const http = !makeTransport && requestedTransport(opts, ctx) === 'http';
    let httpSession = null;
    if (http) {
        httpSession = session ?? (await loadHttpSession(opts, ctx, getSite(opts.site ?? DEFAULT_SITE))).session;
        note('[DRY-EXECUTE] --transport http: the reads are sent from this process; a write is described (method, path, body, header names, signing) and refused');
    }
    ctx.transportFactory = ({ site }) => {
        const real = makeTransport ? makeTransport({ site, opts, ctx })
            : http ? new HttpTransport({ session: httpSession, note, send: httpSend })
                : new PageTransport({ site, ...transportOptions(opts, ctx) });
        return readOnlyTransport(real, {
            onRead: (w) => reads.push(w),
            onRefused: (w, would) => { refused.push(w); if (would) wouldSend.push({ where: w, ...would }); },
            describe: http ? (request, o) => describeHttpRequest(request, httpSession, o) : null,
        });
    };
    let out = null;
    let error = null;
    try {
        out = await mod.run(opts, ctx);
    } catch (err) {
        error = err;
    }
    return { result: out?.result ?? null, exitCode: out?.exitCode ?? null, reads, refused, wouldSend, error };
}

async function main(argv) {
    const [name, ...rest] = argv;
    if (!name || !/^[a-z][a-z0-9-]*$/.test(name)) {
        process.stderr.write('usage: node tools/dry-execute.mjs <command> [options of the command, without --execute]\n');
        return 2;
    }
    const why = transportProblem(name);
    if (why) {
        process.stderr.write(`[DRY-EXECUTE] refused: ${why}\n`);
        return 2;
    }
    const mod = await import(`../src/commands/${name}.mjs`);
    if (typeof mod.run !== 'function') {
        process.stderr.write(`src/commands/${name}.mjs is not a command\n`);
        return 2;
    }
    let r;
    try {
        r = await dryExecute({ mod, argv: rest });
    } catch (err) {
        process.stderr.write(`${err.message}\n${err.hint ? `hint: ${err.hint}\n` : ''}`);
        return err.exitCode ?? 2;
    }
    if (r.result) process.stdout.write(`${JSON.stringify(r.result, null, 1)}\n`);
    if (r.error) process.stderr.write(`[run threw] ${r.error.code ?? ''} ${r.error.message}\n`);
    process.stderr.write(`[DRY-EXECUTE] reads sent: ${r.reads.length}; writes refused: ${r.refused.length}${r.refused.length ? ` (${r.refused.join(', ')})` : ''}\n`);
    for (const w of r.wouldSend) process.stderr.write(`[DRY-EXECUTE] would have sent over HTTP: ${JSON.stringify(w)}\n`);
    return r.error ? 3 : 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
    main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
