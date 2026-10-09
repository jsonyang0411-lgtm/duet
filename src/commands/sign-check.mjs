// `sign-check`: does the platform accept this request without the page's signature?
//
// Sends the same request twice from the same page: once with the page's own (SDK-rewritten) XMLHttpRequest,
// once with the untouched XMLHttpRequest of a same-origin about:blank iframe — same cookies, no a_bogus.
// Then compares the two answers by business code and by structure (keys and list lengths, never values).
//
// Because it sends twice, it takes only what can be read twice: a GET, and a POST with --read-only (the caller states that it changes nothing: the
// 千川 list endpoints are read with a POST). PUT, PATCH and DELETE are never a read and are refused even with --read-only.
// A wall (76) or a login that is gone (77) as the answer to the SIGNED request ends the run: the unsigned request is not sent to a platform that has just
// walled the first, and the verdict is INCONCLUSIVE. A wall as the answer to the unsigned request is 76 too; login words there are the answer to an
// unsigned request, not a lost session (the signed one was answered a moment earlier).
// The verdict is about this endpoint on this occasion, not about the site as a whole.

import { EXIT, usageError } from '../errors.mjs';
import { readEnvelope, shapeOf } from '../envelope.mjs';
import { EXPECT_OPTIONS, PRECHECK_HELP, optsActingAs, planIdentityCheck, runIdentityCheck } from '../identity-guard.mjs';
import { requestLedger } from '../ledger.mjs';
import { redirectedTo, riskSignal } from '../risk.mjs';
import { isLoginUrl, pathOnly } from '../sites.mjs';
import { PageTransport } from '../transport.mjs';
import { apiResult } from './api.mjs';
import { REQUEST_HELP, REQUEST_OPTIONS, previewOf, readRequestOptions, transportOptions } from './request-options.mjs';

export const options = { ...REQUEST_OPTIONS, 'read-only': { type: 'boolean' }, ...EXPECT_OPTIONS };

export const help = `dy sign-check — does the platform answer the same without the page's signature?

${REQUEST_HELP}  --read-only          required for a POST: states that the request changes nothing (it is sent twice).
                       PUT, PATCH and DELETE are refused: they are not reads
${PRECHECK_HELP}
Verdicts: UNSIGNED_ACCEPTED, UNSIGNED_DIFFERS, NOT_SIGNED_BY_PAGE (the page does not sign this path),
INCONCLUSIVE. Each is about this one endpoint, now.
A wall (76) or a login that is gone (77) met by the signed request ends the run before the unsigned one is sent;
a wall met by the unsigned request is 76, the comparison stays.
`;

function summarize(r, siteId, requestUrl = '') {
    const answered = Boolean(r?.sent) && !r.networkError && !r.timedOut && !r.aborted;
    if (!answered) {
        return { answered: false, reason: r?.error || (r?.timedOut ? 'timed out' : r?.networkError ? 'network error' : 'no answer'), signing: r?.signing ?? null };
    }
    const env = readEnvelope(r.text, { httpStatus: r.status, siteId });
    // A wall and a login problem, judged as `api` judges them (kinds only: a header's name or value, a URL's query, are not quoted here).
    const wall = riskSignal({ status: r.status, headerNames: r.headerNames, redirectTo: redirectedTo(r, requestUrl), env });
    const loginPage = typeof r.responseURL === 'string' && r.responseURL !== '' && pathOnly(r.responseURL) !== pathOnly(requestUrl) && isLoginUrl(r.responseURL);
    return {
        answered: true,
        httpStatus: r.status,
        bytes: typeof r.text === 'string' ? r.text.length : 0,
        code: env.code,
        codeField: env.codeField,
        message: env.message,
        login: Boolean(env.login || loginPage),
        risk: wall ? wall.kind : null,
        shape: env.parsed ? shapeOf(env.json) : `text(${typeof r.text === 'string' ? r.text.length : 0})`,
        signing: r.signing,
        iframeXhrNative: r.iframeXhrNative ?? null,
    };
}

/** Compare the signed and unsigned answers. Pure; exported for tests. `requestUrl` is the request's own URL (a followed redirect is read against it). */
export function judgeSignCheck(signedRaw, unsignedRaw, siteId, requestUrl = '') {
    const signed = summarize(signedRaw, siteId, requestUrl);
    const unsigned = summarize(unsignedRaw, siteId, requestUrl);
    let verdict;
    let reason;
    if (signed.answered && (signed.risk || signed.login)) {
        // The signed request itself was turned away: its answer says nothing about the signature, and two identical walls (or two identical "not
        // logged in" answers) have the same status, code and shape without the platform having accepted anything.
        verdict = 'INCONCLUSIVE';
        reason = signed.risk ? `the signed request itself met a wall (${signed.risk}), so there is nothing to compare` : 'the signed request itself met a login problem, so there is nothing to compare';
    } else if (!signed.answered || !unsigned.answered) {
        verdict = 'INCONCLUSIVE';
        reason = 'one of the two requests got no answer';
    } else if (!signed.signing?.observed) {
        verdict = 'INCONCLUSIVE';
        reason = 'the signed request was not seen on the wire, so whether the page signed it is unknown';
    } else if (!unsigned.signing?.observed) {
        verdict = 'INCONCLUSIVE';
        reason = 'the unsigned request was not seen on the wire, so whether it really went out unsigned is unknown';
    } else if (unsigned.signing.aBogus) {
        verdict = 'INCONCLUSIVE';
        reason = 'the iframe request carried a_bogus too, so there was no unsigned request to compare';
    } else if (!signed.signing.aBogus) {
        verdict = 'NOT_SIGNED_BY_PAGE';
        reason = 'the page SDK did not add a_bogus to this path, so the signature does not apply to it';
    } else if (signed.httpStatus === unsigned.httpStatus && signed.code === unsigned.code
        && JSON.stringify(signed.shape) === JSON.stringify(unsigned.shape)) {
        verdict = 'UNSIGNED_ACCEPTED';
        reason = 'without a_bogus the platform gave the same kind of answer: same HTTP status, same business code, same structure';
    } else {
        verdict = 'UNSIGNED_DIFFERS';
        const parts = [];
        if (signed.httpStatus !== unsigned.httpStatus) parts.push(`HTTP ${signed.httpStatus} vs ${unsigned.httpStatus}`);
        if (signed.code !== unsigned.code) parts.push(`code ${signed.code} vs ${unsigned.code}`);
        if (JSON.stringify(signed.shape) !== JSON.stringify(unsigned.shape)) parts.push('different structure');
        reason = `without a_bogus the answer differed (${parts.join('; ')})`
            + (unsigned.message ? `; the unsigned answer said: ${unsigned.message}` : '');
    }
    return { verdict, reason, signed, unsigned };
}

export async function run(opts, ctx) {
    const { site, request, timeoutMs, credentials } = readRequestOptions(opts);
    // Sent twice, so only what can be read twice: a GET; a POST when the caller states (--read-only) that it changes nothing. PUT, PATCH and DELETE are
    // never reads: --read-only is the caller's assertion and does not make them one. Refused in a preview too (a dry run of the real command line).
    if (request.method !== 'GET' && request.method !== 'POST') {
        throw usageError(`sign-check sends the same request twice, so it does not take ${request.method}: only a GET, or a POST with --read-only (PUT, PATCH and DELETE are not reads)`);
    }
    if (request.method !== 'GET' && !opts['read-only']) {
        throw usageError('sign-check sends the same request twice; for a POST add --read-only to state that it changes nothing');
    }
    // Validated for a preview too: a flag this site cannot check is a usage error either way.
    const plan = planIdentityCheck(site, opts, ctx);
    if (!opts.execute) {
        return {
            result: {
                executed: false, site: site.id, sends: 2, request: previewOf(request),
                ...(plan ? { identityPrecheck: { fields: Object.keys(plan.expected), note: 'with --execute one read-only identity request is sent first; the request itself is sent only if it matches (values are not echoed)' } } : {}),
                note: `nothing was sent; add --execute to send it twice (signed, then unsigned) from a ${site.label} page`,
            },
        };
    }
    // `ctx.makeTransport` is the tests' stand-in for the page (as in makeTransport, transports.mjs). Like the transport of every command it is on the record of the run
    // (ctx.transports: the `transport` block of the result, the count of requests in the note of a failure) and its requests are in DY_REQUEST_LOG — the unsigned one
    // under its own label, `unsigned-request` — so that the requests this command sent can be counted and audited.
    const t = typeof ctx.makeTransport === 'function'
        ? ctx.makeTransport(site, opts)
        : new PageTransport({ site, ...transportOptions(opts, ctx), ledger: requestLedger(ctx.env, { command: ctx.command }) });
    ctx.transports?.push(t);
    try {
        if (plan) await runIdentityCheck(t, site, plan, optsActingAs(site, opts, request, ctx.env), ctx);
        const signed = await t.request(request, { timeoutMs, credentials });
        // What `api` would say about this answer: a wall (76) or a login that is gone (77) ends the run here, before a second request goes to a platform
        // that has just turned the first away. (Anything else — a lost answer, an ordinary refusal — is an answer to compare.)
        const signedStop = stopOfAnswer(site, request, signed);
        const shared = {
            executed: true, site: site.id, method: request.method, url: request.url,
            pageSdk: t.state?.sdk ?? null,
            ...(t.identityCheck ? { identityPrecheck: t.identityCheck } : {}),
        };
        if (signedStop !== null) {
            ctx.note(signedStop.warning);
            const why = signedStop.exitCode === EXIT.RISK ? 'a wall' : 'a login problem';
            return {
                exitCode: signedStop.exitCode,
                result: {
                    ...shared,
                    verdict: 'INCONCLUSIVE',
                    reason: `the signed request itself met ${why}; the unsigned request was not sent (no second request goes to a platform that has just turned the first away)`,
                    signed: summarize(signed, site.id, request.url),
                    unsigned: { answered: false, sent: false, reason: `not sent: the signed request met ${why}` },
                },
            };
        }
        const unsigned = await t.request(request, { timeoutMs, credentials, unsigned: true });
        const judged = judgeSignCheck(signed, unsigned, site.id, request.url);
        // A wall as the answer to the unsigned request is a wall (76), whatever the comparison says. Login words there are not mapped to 77: the same
        // session answered the signed request a moment ago, and an unsigned request being turned away is what this command is here to find out.
        const unsignedStop = stopOfAnswer(site, request, unsigned);
        if (unsignedStop !== null && unsignedStop.exitCode === EXIT.RISK) {
            ctx.note(unsignedStop.warning);
            return { exitCode: EXIT.RISK, result: { ...shared, ...judged } };
        }
        return { result: { ...shared, ...judged } };
    } finally {
        t.close();
    }
}

/** A wall (76) or a login that is gone (77) in one answer, judged exactly as `api` judges it: { exitCode, warning }, or null when it is neither. */
function stopOfAnswer(site, request, r) {
    let judged;
    try {
        judged = apiResult(site, request, r);
    } catch {
        return null; // not sent: there is no answer to judge
    }
    return judged.exitCode === EXIT.RISK || judged.exitCode === EXIT.AUTH ? { exitCode: judged.exitCode, warning: judged.warning } : null;
}
