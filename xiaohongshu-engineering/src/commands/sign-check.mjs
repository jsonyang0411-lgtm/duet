// `sign-check`: does the platform answer this request the same without the signing headers?
//
// Sends the same request twice from the same page with the page's own XMLHttpRequest: once with the headers the app
// that owns the path adds (X-s, X-t, X-S-Common when that app sends one — promotionark does not — Authorization,
// trace ids), once with none of them. Then compares the two answers by HTTP status, business code / success, and
// structure (keys and list lengths, never values).
//
// The comparison only means something when the signed request really succeeded. Two failures that look alike — both
// a login failure, both a risk-control stop, both the same business error — say nothing about signing, so they are
// checked first and never read as "the unsigned request was accepted". After a login failure or a risk-control stop
// on the signed request the unsigned one is not sent at all: the platform's state has to be fixed by a person first.
// (Nor is it sent when the signed request got no answer: the verdict would be INCONCLUSIVE whatever it drew.)
//
// It sends twice, so it must only ever send READS. The read guard (src/read-guard.mjs) is applied first, to the preview and
// to the execution alike: a GET, or a POST registered as a read query, passes; PUT / PATCH / DELETE, an unregistered POST and
// every known create / edit / end call (POST coupon/templates/v2 …) are refused with READ_GUARD (exit 2) before a transport
// is built. --read-only is the caller's word, not evidence: for a non-GET request it is still required, but it cannot let a
// request past the guard. The verdict is about this endpoint on this occasion, not about the site as a whole.

import { EXIT, usageError } from '../errors.mjs';
import { shapeOf } from '../envelope.mjs';
import { interpretAnswer } from '../platform.mjs';
import { assertReadRequest } from '../read-guard.mjs';
import { PageTransport } from '../transport.mjs';
import { REQUEST_HELP, REQUEST_OPTIONS, previewOf, readRequestOptions, transportOptions } from './request-options.mjs';

export const options = { ...REQUEST_OPTIONS, 'read-only': { type: 'boolean' } };

export const help = `xhs sign-check — does the platform answer the same without the signing headers?

${REQUEST_HELP}  --read-only          required for a non-GET request: states that the request changes nothing
                       (it is sent twice). It does NOT get a request past the read guard: only a GET or a POST
                       registered as a read query in src/read-guard.mjs is ever sent, whatever this flag says

Anything else (PUT / PATCH / DELETE, an unregistered POST, a create / edit / end call such as POST coupon/templates/v2)
is refused before a transport is built: exit 2, "nothing was sent" — also without --execute.

Verdicts: UNSIGNED_ACCEPTED, UNSIGNED_DIFFERS, INCONCLUSIVE. Each is about this one endpoint, now.
UNSIGNED_ACCEPTED needs BOTH answers to be ok; a login failure, a risk-control stop or a business error on the signed
request is INCONCLUSIVE, whatever the unsigned request got. After a login failure (exit 77), a risk-control stop
(exit 1) or no answer at all on the signed request the unsigned one is not sent.
`;

/** One raw answer as sign-check reads it. The platform's own words for login and risk control (src/platform.mjs). */
function summarize(r, request) {
    const raw = r ?? { sent: false, error: 'no result' };
    const a = interpretAnswer(request ?? { url: '' }, raw);
    if (a.kind === 'not-sent' || a.kind === 'no-answer') {
        return { answered: false, kind: a.kind, reason: a.reason, wire: raw.wire ?? null };
    }
    const env = a.env;
    return {
        answered: true,
        kind: a.kind,               // 'answered' | 'login' | 'risk-control'
        httpStatus: raw.status,
        verifyType: raw.verify?.type ?? null,
        bytes: typeof raw.text === 'string' ? raw.text.length : 0,
        code: env.code,
        success: env.success,
        message: env.message,
        ok: env.ok,
        login: a.kind === 'login',
        riskControl: a.kind === 'risk-control',
        shape: env.parsed ? shapeOf(env.json) : `text(${typeof raw.text === 'string' ? raw.text.length : 0})`,
        wire: raw.wire,
    };
}

/** True when any signing header (X-s, X-t, X-S-Common, Authorization) went out with the request. */
function carriedSigning(wire) {
    return Array.isArray(wire.signingHeaders) ? wire.signingHeaders.length > 0 : Boolean(wire.signed || wire.authorization);
}

const words = (s) => (s.message ? `: ${s.message}` : '');
const http = (s) => `HTTP ${s.httpStatus}${s.verifyType ? `, verifytype ${s.verifyType}` : ''}`;

/**
 * Compare the signed and unsigned answers. Pure; exported for tests. `request` (optional) lets a redirect to a login
 * or captcha page be recognised. `stop` is set when a person has to act before anything else is sent.
 * @returns {{ verdict, reason, stop: 'login'|'risk-control'|null, signed, unsigned }}
 */
export function judgeSignCheck(signedRaw, unsignedRaw, request = null) {
    const signed = summarize(signedRaw, request);
    const unsigned = summarize(unsignedRaw, request);
    const inconclusive = (reason, stop = null) => ({ verdict: 'INCONCLUSIVE', reason, stop, signed, unsigned });

    // 1. The signed request: an answer at all, then the two platform states that need a person.
    if (!signed.answered) return inconclusive(`the signed request got no answer (${signed.reason})`);
    if (signed.riskControl) {
        return inconclusive(`the signed request was stopped by the platform's anti-spam check (${http(signed)}); nothing more is sent until it is cleared by hand in Chrome-Debug`, 'risk-control');
    }
    if (signed.login) {
        return inconclusive(`the signed request was answered as a login failure (${http(signed)}${words(signed)}): the session is not valid, so the answers say nothing about signing`, 'login');
    }
    // 2. The unsigned request: an answer at all, and not a risk-control stop.
    if (!unsigned.answered) return inconclusive(`the unsigned request got no answer (${unsigned.reason})`);
    if (unsigned.riskControl) {
        return inconclusive(`the unsigned request was stopped by the platform's anti-spam check (${http(unsigned)}); nothing more is sent until it is cleared by hand in Chrome-Debug`, 'risk-control');
    }
    // 3. What actually went on the wire, relative to the app's profile.
    if (!signed.wire?.observed || !unsigned.wire?.observed) {
        return inconclusive('a request was not seen on the wire, so which headers it carried is unknown');
    }
    if (Array.isArray(signed.wire.expectedSigningHeaders) && signed.wire.expectedSigningHeaders.length === 0) {
        return inconclusive('this app\'s profile sends no signing headers, so there is no signed request to compare with');
    }
    if (!signed.wire.signed) {
        const want = signed.wire.expectedSigningHeaders?.length ? signed.wire.expectedSigningHeaders : ['x-s', 'x-t', 'x-s-common'];
        return inconclusive(`the signed request went out without every header its app signs with (${want.join(' / ')})`);
    }
    if (carriedSigning(unsigned.wire)) {
        return inconclusive('the unsigned request carried signing headers anyway, so there was nothing unsigned to compare');
    }
    // 4. The signed request must have succeeded: two identical failures are not "accepted".
    if (signed.ok !== true) {
        return inconclusive(`the signed request was not answered ok (${http(signed)}, code ${signed.code ?? '-'}${words(signed)}); an unsigned request drawing the same answer would not show whether signing is needed`);
    }
    // 5. Now the comparison means something.
    if (signed.httpStatus === unsigned.httpStatus && signed.code === unsigned.code && signed.success === unsigned.success
        && unsigned.ok === true && JSON.stringify(signed.shape) === JSON.stringify(unsigned.shape)) {
        return { verdict: 'UNSIGNED_ACCEPTED', stop: null, signed, unsigned,
            reason: 'without the signing headers the platform gave the same kind of answer: same HTTP status, code, success flag and structure, both ok' };
    }
    const parts = [];
    if (signed.httpStatus !== unsigned.httpStatus) parts.push(`HTTP ${signed.httpStatus} vs ${unsigned.httpStatus}`);
    if (signed.code !== unsigned.code) parts.push(`code ${signed.code} vs ${unsigned.code}`);
    if (signed.success !== unsigned.success) parts.push(`success ${signed.success} vs ${unsigned.success}`);
    if (JSON.stringify(signed.shape) !== JSON.stringify(unsigned.shape)) parts.push('different structure');
    if (parts.length === 0) parts.push('the unsigned answer was not ok');
    return { verdict: 'UNSIGNED_DIFFERS', stop: null, signed, unsigned,
        reason: `without the signing headers the answer differed (${parts.join('; ')})${unsigned.message ? `; the unsigned answer said: ${unsigned.message}` : ''}` };
}

export async function run(opts, ctx) {
    const { site, request, app, appGuessed, timeoutMs, credentials } = readRequestOptions(opts);
    // The guard comes first and does not look at --read-only: a known create endpoint is refused even when the caller says
    // it changes nothing (the caller's word is not evidence), and it is refused before anything is built or sent.
    assertReadRequest(request);
    if (appGuessed) ctx.note(`no signing profile is known for ${new URL(request.url).pathname}; signing as ${app} (use --app to choose)`);
    if (request.method !== 'GET' && !opts['read-only']) {
        throw usageError('sign-check sends the same request twice; for a non-GET request add --read-only to state that it changes nothing (a registered read query only: see src/read-guard.mjs)');
    }
    if (!opts.execute) {
        return {
            result: {
                executed: false, site: site.id, sends: 2, request: previewOf(request),
                note: `nothing was sent; add --execute to send it twice (signed, then unsigned) from a ${site.label} page`,
            },
        };
    }
    // ctx.transportFactory is a test seam (as in named.mjs withPage): an injected transport instead of a Chrome tab.
    const t = ctx.transportFactory ? ctx.transportFactory({ site, transport: 'page' }) : new PageTransport({ site, ...transportOptions(opts, ctx) });
    try {
        const signed = await t.request(request, { timeoutMs, credentials, app, sign: true });
        // A stop condition on the signed request ends the check: no second request into a platform that says stop. Nor is
        // one sent when the signed request got no answer at all — the verdict is INCONCLUSIVE whatever it would get.
        const first = summarize(signed, request);
        const stopped = first.riskControl ? 'risk-control' : first.login ? 'login' : null;
        const skipWhy = stopped ? `the signed request was ${stopped === 'login' ? 'answered as a login failure' : 'stopped by risk control'}`
            : !first.answered ? 'the signed request got no answer' : null;
        const unsigned = skipWhy
            ? { sent: false, skipped: true, error: `not sent: ${skipWhy}` }
            : await t.request(request, { timeoutMs, credentials, sign: false });
        const judged = judgeSignCheck(signed, unsigned, request);
        if (judged.stop === 'risk-control') ctx.note(`[RISK_CONTROL] ${judged.reason}`);
        if (judged.stop === 'login') ctx.note(`[SESSION_EXPIRED] ${judged.reason}. Log in to 千帆 again in Chrome-Debug, then re-run.`);
        return {
            result: {
                executed: true, site: site.id, method: request.method, url: request.url,
                pageSdk: t.state?.sdk ?? null,
                ...judged,
            },
            exitCode: judged.stop === 'login' ? EXIT.AUTH : judged.stop === 'risk-control' ? EXIT.FAILURE : EXIT.OK,
        };
    } finally {
        t.close?.();
    }
}
