// `api`: send one request and return the platform's answer as it is.
//
// No endpoint allowlist, no retries. Without --execute it only prints the request (no browser, no network, no
// session file). By default the request is made from inside a site page (--transport page); --transport http
// sends it from this process with the cookies of a saved session instead. A request that was handed to the
// network without an answer coming back is reported as possibly sent.

import { DyError, EXIT, usageError } from '../errors.mjs';
import { readEnvelope } from '../envelope.mjs';
import { accountsBeyondCheck, optsActingAs, planIdentityCheck } from '../identity-guard.mjs';
import { refuseExistingOut } from '../write-command.mjs';
import { describeIncomplete, tokenStopKind } from '../read.mjs';
import { redirectedTo, riskSignal } from '../risk.mjs';
import { isLoginUrl, pathOnly } from '../sites.mjs';
import { REQUEST_HELP, REQUEST_OPTIONS, makeTransport, previewOf, readRequestOptions } from './request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS, chooseTransport } from '../transports.mjs';

export const options = { ...REQUEST_OPTIONS, ...TRANSPORT_OPTIONS };

export const help = `dy api — send one request and return the platform's answer

${REQUEST_HELP}${TRANSPORT_HELP}
With --transport page (default) the request is made with the page's own XMLHttpRequest, so the site's security SDK
signs it the way it signs the page's own requests; "signing" in the result lists which parameters the page added
(names only). With --transport http it is sent from this process, unsigned, with the session's cookies.
Exit codes: 0 answered (read envelope.ok yourself: HTTP 200 is not business success), 1 not sent or no
answer, 2 usage, 76 a verification or rate-limit wall (stop, do not retry), 77 login page or the platform said the
session is gone, 79 the session is not the login given with --expect-* (nothing but the identity request was sent).
`;

const answerLost = (a) => Boolean(a.networkError || a.timedOut || a.aborted);
const lostWhy = (a) => (a.timedOut ? 'timed out' : a.aborted ? 'was aborted' : 'failed at the network level');
const tokenBlock = (h) => ({ httpStatus: h.status, tokenIssued: h.tokenIssued });

/**
 * A request that stopped at the anti-forgery token step was NOT sent. The result says so (sent:false, stage), leaves the
 * request's own httpStatus null, and puts the token request's outcome in `handshake`: its status is not the request's.
 */
function tokenStepStopped(site, request, r) {
    const h = r.handshake;
    const stop = tokenStopKind(h, new URL('/getSecsdkCsrfToken', request.url).href);
    if (stop.kind === 'not-sent') {
        throw new DyError('NOT_SENT', `the anti-forgery token request could not be sent (${stop.error}); the request itself was not sent either`);
    }
    const lost = stop.kind === 'no-answer';
    const detail = h.networkFailure?.errorText ? `; ${h.networkFailure.errorText}` : '';
    const notSent = 'the request itself was not sent';
    let exitCode = EXIT.FAILURE;
    let warning;
    if (stop.kind === 'wall') {
        exitCode = EXIT.RISK;
        warning = `[RISK_CONTROL] ${stop.wall.kind} — ${stop.wall.evidence} (at the anti-forgery token step; ${notSent}). Stop sending requests to this platform and do not retry.`;
    } else if (stop.kind === 'login') {
        exitCode = EXIT.AUTH;
        warning = `[SESSION_EXPIRED] the anti-forgery token request came from a login page (${stop.at}); ${notSent}`;
    } else if (lost) {
        warning = `[NOT_SENT] ${notSent}: the anti-forgery token step got no answer (${lostWhy(h)}${detail})`;
    } else if (stop.kind === 'redirect') {
        warning = `[NOT_SENT] ${notSent}: the anti-forgery token step was redirected to ${stop.location ?? '(no usable location)'}; redirects are not followed`;
    } else {
        warning = `[NOT_SENT] ${notSent}: the anti-forgery token step ended with HTTP ${stop.status}`;
    }
    return {
        exitCode,
        warning,
        result: {
            executed: true, site: site.id, method: request.method, url: request.url,
            sent: false, stage: r.stage, httpStatus: null,
            handshake: {
                sent: true,
                // What stopped it: no-answer | wall | login | redirect | status. `answered` only says a reply came back;
                // a redirect or a wall is a reply that is not a usable token.
                stop: stop.kind,
                httpStatus: h.status ?? null,
                answered: !lost,
                ...(h.redirect ? { redirect: { status: h.redirect.status, location: h.redirect.location } } : {}),
                ...(lost ? { reason: lostWhy(h) } : {}),
            },
            signing: r.signing,
        },
    };
}

/**
 * The platform answered (its status and headers are known) but the body could not be read. The request reached the
 * platform, so what it did is not known: this is the outcome-unknown case, not "not sent", and not a business answer.
 */
function incompleteAnswer(site, request, r, wall) {
    return {
        exitCode: wall ? EXIT.RISK : EXIT.FAILURE,
        warning: wall
            ? `[RISK_CONTROL] ${wall.kind} — ${wall.evidence}. Stop sending requests to this platform and do not retry.`
            : `[OUTCOME_UNKNOWN] the request reached the platform (HTTP ${r.status}) but the answer could not be read completely (${describeIncomplete(r.incomplete)}); `
                + 'what it did is not known. Read the object back before sending again.',
        result: {
            executed: true, sent: true, answered: false,
            site: site.id, method: request.method, url: request.url,
            httpStatus: r.status, finalUrl: r.responseURL ? pathOnly(r.responseURL) : null, contentType: r.contentType ?? null,
            incomplete: r.incomplete, signing: r.signing,
            envelope: { risk: wall ? wall.kind : null },
            ...(r.handshake ? { handshake: tokenBlock(r.handshake) } : {}),
        },
    };
}

/** Shape a transport answer into the command result. Exported for tests. */
export function apiResult(site, request, r) {
    if (r.stage === 'csrf-handshake' && r.handshake) return tokenStepStopped(site, request, r);
    if (!r.sent) {
        throw new DyError('NOT_SENT', `the request could not be sent (${r.error}); nothing reached the platform`);
    }
    if (answerLost(r)) {
        const f = r.networkFailure;
        const detail = f ? ` (${[f.errorText, f.corsError && `CORS ${f.corsError}`, f.blockedReason && `blocked ${f.blockedReason}`].filter(Boolean).join('; ')})` : '';
        const reason = lostWhy(r) + detail;
        return {
            exitCode: EXIT.FAILURE,
            warning: `[OUTCOME_UNKNOWN] the request was handed to the network and ${reason} without an answer; `
                + 'it may have reached the platform. Read the object back before sending again.',
            result: {
                executed: true, sent: true, answered: false, reason, networkFailure: f ?? null,
                site: site.id, method: request.method, url: request.url, signing: r.signing,
                ...(r.handshake ? { handshake: tokenBlock(r.handshake) } : {}),
            },
        };
    }
    const env = r.incomplete ? null : readEnvelope(r.text, { httpStatus: r.status, siteId: site.id });
    const wall = riskSignal({ status: r.status, headerNames: r.headerNames, redirectTo: redirectedTo(r, request.url), env });
    if (r.incomplete) return incompleteAnswer(site, request, r, wall);
    // A login wall only when the request was redirected: the answer's URL is not the request's, and it is a login page.
    const redirectedToLogin = typeof r.responseURL === 'string' && r.responseURL !== ''
        && pathOnly(r.responseURL) !== pathOnly(request.url) && isLoginUrl(r.responseURL);
    const login = env.login || redirectedToLogin;
    const loginWhy = redirectedToLogin ? `the answer came from a login page (${pathOnly(r.responseURL)})` : `the platform said: ${env.message}`;
    return {
        exitCode: wall ? EXIT.RISK : login ? EXIT.AUTH : EXIT.OK,
        warning: wall ? `[RISK_CONTROL] ${wall.kind} — ${wall.evidence}. Stop sending requests to this platform and do not retry.`
            : login ? `[SESSION_EXPIRED] ${loginWhy}` : null,
        result: {
            executed: true,
            site: site.id,
            method: request.method,
            url: request.url,
            httpStatus: r.status,
            finalUrl: r.responseURL ? pathOnly(r.responseURL) : null,
            ...(r.redirect ? { redirect: { status: r.redirect.status, location: r.redirect.location } } : {}),
            ...(r.handshake ? { handshake: tokenBlock(r.handshake) } : {}),
            contentType: r.contentType ?? null,
            signing: r.signing,
            envelope: { code: env.code, codeField: env.codeField, message: env.message, ok: env.ok, login, risk: wall ? wall.kind : null },
            response: env.parsed ? env.json : r.text,
        },
    };
}

export async function run(opts, ctx) {
    const { site, request, timeoutMs, credentials } = readRequestOptions(opts);
    // Validated for a preview too, so a dry run of a command line is a dry run of the real one.
    const kind = chooseTransport(opts, ctx, { read: false });
    if (!opts.execute) {
        // Validated for a preview too (a flag this site cannot check is a usage error); with --execute the same
        // validation and the check itself run in makeTransport.
        const plan = planIdentityCheck(site, opts, ctx);
        return {
            result: {
                executed: false, site: site.id, request: previewOf(request),
                transport: kind,
                ...(plan ? { identityPrecheck: { fields: Object.keys(plan.expected), note: 'with --execute one read-only identity request is sent first; the request itself is sent only if it matches (values are not echoed)' } } : {}),
                note: `nothing was sent; add --execute to send it${kind === 'http' ? ' from this process with the session cookies' : ` from a ${site.label} page`}`,
            },
        };
    }
    // The result of a request that may have been sent goes to a file that does not exist yet (as for a write command): refused before anything is sent.
    refuseExistingOut(opts.out);
    // 千川: an identity check must ask about the account the request ACTS AS, and `api` sends whatever it is given — so
    // that is the aavid in the request itself, not the one the tab or the session holds (which is only the fallback).
    const guardOpts = optsActingAs(site, opts, request, ctx.env);
    const t = await makeTransport(site, guardOpts, ctx, { read: false });
    try {
        // The identity check vouches for ONE account: a request that also names another one is not what was checked, and is not sent.
        const beyond = accountsBeyondCheck(t, site, request);
        if (beyond !== null) {
            throw usageError(`the identity check does not cover this request: ${beyond}; nothing but the identity request was sent`,
                'Name the account in one place only, or drop --expect-*.');
        }
        let r;
        try {
            r = await t.request(request, { timeoutMs, credentials });
        } catch (err) {
            if (err?.outcomeUnknown) {
                ctx.note('[OUTCOME_UNKNOWN] the connection to the page failed after the request was handed over; '
                    + 'it may have reached the platform. Read the object back before sending again.');
            }
            throw err;
        }
        const out = apiResult(site, request, r);
        if (out.warning) ctx.note(out.warning);
        // A request may have been sent: if --out cannot be written, the result is printed instead of lost.
        return { ...out, printIfOutFails: true };
    } finally {
        t.close();
    }
}
