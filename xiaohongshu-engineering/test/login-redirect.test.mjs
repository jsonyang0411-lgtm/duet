// A tab with no access token is given a few seconds to reach the login page before the transport judges where it is (src/transport.mjs awaitLoginRedirect).
// Found on a fresh Chrome profile (2026-10-15): the tab was still on the site's own page when it was accepted, redirected to customer.xiaohongshu.com/login, and the first
// request then failed as a CORS error — OUTCOME_UNKNOWN, exit 1, instead of NOT_LOGGED_IN, exit 77. Here: the helper with a fake clock and fake page states, and a
// source-level check that connect() (both tab paths) and openFresh() go through it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOGIN_REDIRECT_GRACE_MS, awaitLoginRedirect } from '../src/transport.mjs';

const HOME = 'https://ark.xiaohongshu.com/app-system/home';
const LOGIN = 'https://customer.xiaohongshu.com/login?redirectPath=%2F';
const CAPTCHA = 'https://ark.xiaohongshu.com/website-login/captcha?verifyType=102';
const state = (href, accessToken) => ({ href, ready: 'complete', session: { accessToken, a1: true } });

/** A clock that only moves when the helper sleeps, and a page that is on `hrefs[i]` at its i-th read. */
function harness(hrefs, { accessToken = false, throwAt = [] } = {}) {
    let t = 0;
    let reads = 0;
    const sleeps = [];
    return {
        opts: {
            needsLogin: true,
            now: () => t,
            sleepFn: async (ms) => { sleeps.push(ms); t += ms; },
            readState: async () => {
                const i = reads;
                reads += 1;
                if (throwAt.includes(i)) throw new Error('Execution context was destroyed');
                return state(hrefs[Math.min(i, hrefs.length - 1)], accessToken);
            },
        },
        sleeps,
        reads: () => reads,
        elapsed: () => t,
    };
}

test('a logged-in tab, a site that needs no login and a tab that is already on the login page are returned at once — nothing is read, nothing is slept', async () => {
    for (const [name, s, extra] of [
        ['logged in', state(HOME, true), {}],
        ['no login needed', state(HOME, false), { needsLogin: false }],
        ['already on the login page', state(LOGIN, false), {}],
        ['already on a captcha page', state(CAPTCHA, false), {}],
        ['token unknown (no session block)', { href: HOME, ready: 'complete' }, {}],
    ]) {
        const h = harness([HOME]);
        const out = await awaitLoginRedirect(s, { ...h.opts, ...extra });
        assert.equal(out, s, name);
        assert.deepEqual([h.reads(), h.sleeps.length], [0, 0], name);
    }
});

test('a tab with no token that is redirected to the login page a little later is returned on the login page', async () => {
    const h = harness([HOME, HOME, LOGIN]);
    const out = await awaitLoginRedirect(state(HOME, false), h.opts);
    assert.equal(out.href, LOGIN);
    assert.deepEqual([h.reads(), h.sleeps], [3, [400, 400, 400]], 'polled until the login page, then stopped');
});

test('a tab that goes to a captcha page is returned there too (the risk stop is the caller\'s)', async () => {
    const h = harness([HOME, CAPTCHA]);
    assert.equal((await awaitLoginRedirect(state(HOME, false), h.opts)).href, CAPTCHA);
});

test('a tab with no token that never leaves the site is returned after the grace period, still on the site — the caller then decides as it did before', async () => {
    const h = harness([HOME]);
    const out = await awaitLoginRedirect(state(HOME, false), h.opts);
    assert.equal(out.href, HOME);
    assert.equal(h.elapsed() >= LOGIN_REDIRECT_GRACE_MS, true, 'waited the whole period');
    assert.equal(h.elapsed() < LOGIN_REDIRECT_GRACE_MS + 400, true, 'and not much longer');
    assert.equal(LOGIN_REDIRECT_GRACE_MS, 8000);
});

test('a read that fails while the page is navigating is tried again; the last good state is kept when every read fails', async () => {
    const mid = harness([HOME, HOME, HOME, LOGIN], { throwAt: [0, 1] });
    assert.equal((await awaitLoginRedirect(state(HOME, false), mid.opts)).href, LOGIN);
    const bad = harness([HOME], { throwAt: Array.from({ length: 100 }, (_, i) => i) });
    const kept = await awaitLoginRedirect(state(HOME, false), bad.opts);
    assert.equal(kept.href, HOME);
    assert.equal(bad.elapsed() >= LOGIN_REDIRECT_GRACE_MS, true);
});

test('the transport uses it everywhere a tab is accepted: an existing tab, a tab it opens, and the tab of openFresh', () => {
    const src = fs.readFileSync(new URL('../src/transport.mjs', import.meta.url), 'utf8');
    const uses = src.match(/awaitLoginRedirect\(await /g) ?? [];
    assert.equal(uses.length, 3, 'three call sites');
    assert.match(src, /this\.#accept\(await awaitLoginRedirect\(await this\.pageState\(\), this\.#loginWait\(\)\)\)/, 'an existing tab');
    assert.match(src, /this\.#accept\(await awaitLoginRedirect\(await this\.#waitLoaded\(\), this\.#loginWait\(\)\)\)/, 'a tab this run opens');
    assert.match(src, /const state = await awaitLoginRedirect\(await this\.#waitLoaded\(\), this\.#loginWait\(\)\);/, 'openFresh');
});
