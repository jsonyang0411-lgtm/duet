// Shared by the tests of report-download-fetch, report-file-parse and report-export (not a test file: no ".test." in the name): a fake 千川 platform that also answers the
// link polls, a fake FILE HOST behind ctx.fetch (the injected fetch of the dispatcher), a runner that gives a command both, and temporary directories. Nothing is contacted:
// the platform sits behind the REAL page transport with a stubbed connection (qianchuan-write-helpers.mjs), the file host is a function. Every id, name, link and byte here
// is made up. The canary below is put into every fake link: a test that sees it in an output has found a leak.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { ID, LIST_PATH, NOW, NOW_S, TAG, UPDATE_PATH, fresh, platform, task } from './qianchuan-report-platform.mjs';
import { AAVID, GFVERSION, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';
import { withSdk } from './qianchuan-report-sdk.mjs';

export { AAVID, GFVERSION, ID, LIST_PATH, NOW, NOW_S, TAG, UPDATE_PATH, fresh, pageFactory, platform, raw, seenOf, task, withSdk };

/** In every fake link's path and query: a token that must never reach a result, a message, a log or the command line of anything. */
export const CANARY = 'CANARY-SIGNATURE-7f3a9c';
/** The fake file host of the default list's families, and the link a task carries. */
export const FILE_HOST = 'files.byteimg.com';
export const linkOf = (n, host = FILE_HOST) => `https://${host}/obj/report-${n}/export.xlsx?x-expires=1790000000&x-signature=${CANARY}-${n}`;

export const URL_GET = '/ad/api/data/v1/common/get_download_url';
export const URL_POST = '/ad/marketing/data/api/v1/report/get_download_url';

/**
 * The fake platform of the fetch tests: the task list of qianchuan-report-platform.mjs, plus the link polls (both forms). `state.poll` decides what a poll answers:
 * undefined → built from the task (status 2 → SUCCESS with its row's link), or a function (query/body) → the answer.
 */
export function fetchPlatform(state) {
    const base = platform(state);
    return (req) => {
        const p = req.url.pathname;
        if (p === LIST_PATH) {
            // a hook for the tests that watch a task being generated: called before each list answer with the number of list requests so far
            state.listCount = (state.listCount ?? 0) + 1;
            state.onList?.(state, state.listCount);
            // a raw transport result for the list (a wall, a login redirect …): state.listRaw
            if (state.listRaw) return state.listRaw;
        }
        if (p === URL_GET || p === URL_POST) {
            state.polls ??= [];
            const asked = p === URL_GET ? req.url.searchParams.get('download_id') : req.body.downloadId;
            state.polls.push({ path: p, asked });
            if (typeof state.poll === 'function') return state.poll({ path: p, asked });
            const row = state.tasks.find((r) => r.downloadId === asked);
            if (!row) return { status_code: 40004, message: '任务不存在' };
            return { status_code: 0, message: 'success', data: { downloadStatus: row.downloadStatus === 2 ? 2 : 1, downloadMode: 0, downloadUrl: row.downloadStatus === 2 ? row.downloadUrl : '' } };
        }
        // a different mode for the delete (download/update) than for the export (statQuery): state.updateWrite
        if (p === UPDATE_PATH && state.updateWrite) {
            const kept = state.write;
            state.write = state.updateWrite;
            try {
                return base(req);
            } finally {
                state.write = kept;
            }
        }
        return base(req);
    };
}

/**
 * The fake file host: a `fetch` for ctx.fetch. `handler(url, init, n)` answers the n-th request with a Response (or a function result: a thrown error is a lost
 * connection). `calls` collects what was asked: { url, init }. A bare Buffer/string is a 200 answer.
 */
export function fileHost(handler) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url: String(url), init });
        const out = await handler(new URL(url), init ?? {}, calls.length);
        if (out instanceof Response) return out;
        return new Response(out, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    };
    return { fetch: fetchImpl, calls };
}

/** A temporary directory the hermetic loader removes at exit (its name starts with dy-). */
export const tmpdir = (label = 'fetch') => fs.mkdtempSync(path.join(os.tmpdir(), `dy-${label}-`));

/**
 * `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the unregistered command: the platform behind the page transport, the file host as the
 * dispatcher's `fetch`, the clock of the tests (`now`: a time in ms, or a function that is asked each time), no real waiting (the pauses are recorded in `waits`).
 */
export async function runWithWorld(argv, module, name, { state = fresh('ok'), host = fileHost(() => Buffer.alloc(0)), env = {}, now = NOW, context, csrf, sdk } = {}) {
    const factory = pageFactory(fetchPlatform(state), { ...(context === undefined ? {} : { context }), ...(csrf === undefined ? {} : { csrf }) });
    if (sdk !== undefined) withSdk(factory, sdk);
    const out = [];
    const err = [];
    const waits = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); },
        makeTransport: factory.make, commands: { qianchuan: { [name]: module } }, now: typeof now === 'function' ? now : () => now, fetch: host.fetch,
    });
    const r = { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), waits, factory, state, host, seen: seenOf(factory) };
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ').slice(0, 80)})`);
    return r;
}

/** Nothing of a link — its path, its query, the canary — is anywhere in what a run printed or logged. */
export function assertNoLink(...texts) {
    for (const text of texts) {
        assert.doesNotMatch(text, new RegExp(CANARY), 'the canary of the link is in an output');
        assert.doesNotMatch(text, /x-signature|x-expires|\/obj\/report-/, 'a part of the link is in an output');
    }
}
