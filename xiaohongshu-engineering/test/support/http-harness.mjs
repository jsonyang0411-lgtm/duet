// A command run against a simulated platform: an HttpTransport whose network send is a function `handler(entry)` returning the JSON answer. `seen` records every request the command sent
// (method, pathname, search, rawBody, headers); `notes` the command's stderr notes. Used by the command tests of the later rounds (finance and users have their own copies).

import { HttpTransport } from '../../src/http.mjs';
import { normalizeSession } from '../../src/session.mjs';
import assert from 'node:assert/strict';

export const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
export const NOW = new Date('2026-10-08T06:35:50Z');          // Beijing 2026-10-08 14:35:50

export function harness(handler, { now = NOW } = {}) {
    const seen = [];
    const notes = [];
    const sleeps = [];
    const ctx = {
        env: {}, now: () => now, note: (m) => notes.push(m), sleep: async (ms) => { sleeps.push(ms); },
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
                seen.push(entry);
                return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
            },
        }),
    };
    return { ctx, seen, notes, sleeps };
}

/** `cmd.run(opts)` against `platform(cfg)`: { out, h, r } with r the result. */
export async function runWith(cmd, platform, opts, cfg) {
    const h = harness(platform(cfg));
    const out = await cmd.run(opts, h.ctx);
    return { out, h, r: out.result };
}
/** The run must throw an error satisfying `check`; the harness is returned so the test can see what was sent before it did. */
export async function failsWith(cmd, platform, opts, cfg, check) {
    const h = harness(platform(cfg));
    await assert.rejects(() => cmd.run(opts, h.ctx), check);
    return h;
}
export const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
export const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
export const ok = (data) => ({ code: 0, success: true, msg: '成功', data });
