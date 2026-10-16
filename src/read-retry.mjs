// Reads that are asked again when the platform stumbles. Not a command: it exports no `run`.
//
// WHY. A bulk run of creates reads a lot around every write — the plan's detail, the plan listings, the name check, the pause's read-back — and the platform's answers to READS fail now and then without anything
// being wrong with the request: an HTTP 5xx with an empty body (HTTP 515 was seen for the read-back of a pause, 2026-10-16), an empty answer, a business error that is a server-side exception (the name check
// answered status_code -1 "Cannot read properties of undefined (reading 'status')"; the 抖音号 lookups answered 1604 and 2001 for a few minutes on 2026-10-15). Without a retry, one such answer ended a whole batch
// (a pause read-back that failed is ACCEPTED_UNVERIFIED, a failed preview refuses the batch) although the same read a few seconds later would have passed.
//
// WHAT IT IS. A SCOPE. `withReadRetries(policy, fn)` runs `fn`, and every `readJson` (src/read.mjs) made inside it — in any module, at any depth of awaiting — is repeated up to `policy.retries` times when it
// fails with a TRANSIENT error (isTransientReadError), after a growing wait (2.5 s, 5 s, …), before the error is allowed to pass. Outside a scope nothing changes: `readJson` is what it always was. Nothing in the
// scope can touch a WRITE: a write goes through sendWrite / the write base, which never calls readJson and is sent once and never repeated; a read that is repeated is a GET-like question, asked again.
//
// WHAT IS TRANSIENT. The platform's own stumbles, never an answer that says what is wrong with us: no answer at all (a timeout, a lost connection), an answer whose body could not be read, an HTTP status of 500
// or more, an empty body, and the business codes that were SEEN to be the platform's own hiccups (TRANSIENT_PLATFORM_CODES: -1, a server-side exception; 1604 and 2001, the 抖音号 lookups) — every other business
// error of the platform is an answer (a refusal the flow carries on from, a rule, a rate limit worded in a way the wall check does not know) and is NOT asked again: a refusal that is part of the flow would
// otherwise cost 7.5 s for every target of a batch, and a limit would be asked three times in a row.
// NEVER repeated: a wall (76), another login than expected (79), a lost login (77), a redirect, a request that could not be sent, an answer in a shape that was not expected (SCHEMA_MISMATCH with a body), a
// business error worded as a limit or a risk, and anything that is not a DyError. A read that is still failing after the last retry passes its LAST error on, unchanged: the verdict of whoever called it is
// what it would have been without the scope.
//
// WHAT IT SAYS. Every retry is told to `policy.onRetry` ({ what, retry, of, waitMs, code, httpStatus }) before the wait — the batch says it on stderr — and counted in `policy.stats`
// ({ retried, byCode, gaveUp }), which the result carries. Nothing is hidden: a run that needed a retry says so.

import { AsyncLocalStorage } from 'node:async_hooks';
import { sleep } from './cdp.mjs';
import { DyError, EXIT } from './errors.mjs';

/** The waits before the 1st, 2nd … retry, in ms, and the most retries a policy may ask for. */
export const READ_RETRY_WAITS_MS = Object.freeze([2500, 5000, 7500, 10000, 12500]);
export const READ_RETRIES_MAX = READ_RETRY_WAITS_MS.length;

const scope = new AsyncLocalStorage();

/**
 * A policy: `retries` (0 to READ_RETRIES_MAX; 0 makes no scope at all), `pause` (the wait: ctx.sleep where a test gives one, else a real one), `onRetry` (told before each wait). The stats are the policy's own.
 * @param {{ retries: number, pause?: function, onRetry?: function }} p
 */
export function readRetryPolicy({ retries, pause = sleep, onRetry = null }) {
    if (!Number.isInteger(retries) || retries < 0 || retries > READ_RETRIES_MAX) throw new RangeError(`read retries are a whole number from 0 to ${READ_RETRIES_MAX} (got ${String(retries)})`);
    return { retries, waitsMs: READ_RETRY_WAITS_MS.slice(0, retries), pause, onRetry, stats: { retried: 0, byCode: {}, gaveUp: 0 } };
}

/** Runs `fn` with `policy` as the scope of every readJson made inside it. A policy with no retries (or none) is no scope: `fn` runs as it would have. */
export function withReadRetries(policy, fn) {
    return policy === null || policy === undefined || policy.retries === 0 ? fn() : scope.run(policy, fn);
}

/** The policy of the scope the caller is in, or null. */
export const currentReadRetries = () => scope.getStore() ?? null;

/**
 * The business codes of the platform that were seen to be its own hiccups, answered to reads that passed a few seconds or minutes later: -1 (the name check, 2026-10-16: a JavaScript exception of the server,
 * "Cannot read properties of undefined (reading 'status')"), 1604 and 2001 (the 抖音号 lookups, 2026-10-15: docs/VALIDATION.md section 62). Compared as text: the platform sends them as numbers.
 */
export const TRANSIENT_PLATFORM_CODES = Object.freeze(['-1', '1604', '2001']);
/** Words that make a business error (the platform's own message, `platformMessage`) an answer about LIMITS or RISK, whatever its code: never asked again (the wall check, src/risk.mjs, knows some of them; these are the ones it does not have to). */
const LIMIT_WORDS = /频繁|频率|限流|风险|风控|验证|too many|rate.?limit|captcha|risk/i;

/** Whether the error of a READ is the platform's own stumble, which a repeat can cure (see the header). */
export function isTransientReadError(err) {
    if (!(err instanceof DyError)) return false;
    if (err.exitCode === EXIT.RISK || err.exitCode === EXIT.AUTH || err.exitCode === EXIT.IDENTITY || err.exitCode === EXIT.USAGE) return false;
    switch (err.code) {
        case 'NO_ANSWER':
        case 'ANSWER_INCOMPLETE':
            return true;
        case 'PLATFORM_ERROR':
            return TRANSIENT_PLATFORM_CODES.includes(String(err.platformCode)) && !LIMIT_WORDS.test(String(err.platformMessage ?? ''));
        case 'HTTP_STATUS':
            return Number.isInteger(err.httpStatus) && err.httpStatus >= 500;
        case 'SCHEMA_MISMATCH':
            return err.emptyBody === true;
        default:
            return false;
    }
}

/**
 * `attempt()` — one read — repeated while it fails with a transient error, up to policy.retries times, each after policy.waitsMs[n] (told to policy.onRetry first). The last error passes on unchanged.
 * @param {function} attempt async () => the read's value
 * @param {object} policy readRetryPolicy's
 * @param {string} [what] the read's own words, for onRetry
 */
export async function retryRead(attempt, policy, what = '') {
    for (let n = 0; ; n += 1) {
        try {
            return await attempt();
        } catch (err) {
            if (!isTransientReadError(err)) throw err;
            if (n >= policy.retries) {
                policy.stats.gaveUp += 1;
                throw err;
            }
            const waitMs = policy.waitsMs[n];
            policy.stats.retried += 1;
            policy.stats.byCode[err.code] = (policy.stats.byCode[err.code] ?? 0) + 1;
            try { policy.onRetry?.({ what, retry: n + 1, of: policy.retries, waitMs, code: err.code, httpStatus: err.httpStatus ?? null }); } catch { /* a note that fails does not stop the read */ }
            await policy.pause(waitMs);
        }
    }
}
