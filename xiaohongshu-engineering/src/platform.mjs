// One request, one reading of its answer. Shared by `api` and every named command.
//
//   interpretAnswer  — pure: what a page answer means (not sent / sent without an answer / risk control /
//                      login / answered), without deciding business success.
//   callPlatform     — send once and interpret; throws on the stop conditions (not sent, no answer, risk
//                      control, login) so a caller never mistakes them for a business answer.
//   writePlatform    — for writes: the request must be the registered request of a registered write (src/write-guard.mjs), then callPlatform.
//   readPlatform     — for reads: also throws when the platform answered but did not say ok, and refuses to send
//                      anything that is not a GET or a registered read POST (src/read-guard.mjs).
//   probeRead        — for exploring: the same refusal, but the platform's answer is reported whatever it says (an
//                      error answer is what a probe is often after). This is the one guarded way to send a request
//                      that no named command owns: `xhs probe`, and any script, go through it. `api` does not.
//   answerReport     — the report `api` and `probe` return for one answer (status, envelope, body, wire, exit code).

import { EXIT, XhsError, authRequired, riskControl } from './errors.mjs';
import { readEnvelope } from './envelope.mjs';
import { assertReadRequest } from './read-guard.mjs';
import { assertWriteRequest } from './write-guard.mjs';
import { isCaptchaUrl, isLoginUrl, pathOnly } from './sites.mjs';

/** @returns {{ kind: 'not-sent'|'no-answer'|'risk-control'|'login'|'answered', … }} */
export function interpretAnswer(request, r) {
    if (!r.sent) return { kind: 'not-sent', reason: r.error ?? 'the page did not send it' };
    if (r.networkError || r.timedOut || r.aborted) {
        const f = r.networkFailure;
        const detail = f ? ` (${[f.errorText, f.corsError && `CORS ${f.corsError}`, f.blockedReason && `blocked ${f.blockedReason}`].filter(Boolean).join('; ')})` : '';
        const reason = (r.timedOut ? 'timed out' : r.aborted ? 'was aborted' : 'failed at the network level') + detail;
        return { kind: 'no-answer', reason, networkFailure: f ?? null };
    }
    const env = readEnvelope(r.text, { httpStatus: r.status, verifyType: r.verify?.type ?? null });
    const redirected = typeof r.responseURL === 'string' && r.responseURL !== '' && pathOnly(r.responseURL) !== pathOnly(request.url);
    if (env.riskControl || (redirected && isCaptchaUrl(r.responseURL))) {
        return { kind: 'risk-control', env, httpStatus: r.status, verifyType: r.verify?.type ?? null };
    }
    if (env.login || (redirected && isLoginUrl(r.responseURL))) {
        return { kind: 'login', env, httpStatus: r.status, redirectedTo: redirected ? pathOnly(r.responseURL) : null };
    }
    return { kind: 'answered', env, httpStatus: r.status, finalUrl: r.responseURL ? pathOnly(r.responseURL) : null };
}

function stopError(request, a) {
    const where = `${request.method} ${pathOnly(request.url)}`;
    if (a.kind === 'not-sent') {
        return new XhsError('NOT_SENT', `the page could not send ${where} (${a.reason}); nothing reached the platform`, { requestNotSent: true });
    }
    if (a.kind === 'no-answer') {
        return new XhsError('OUTCOME_UNKNOWN', `${where} was handed to the network and ${a.reason} without an answer; `
            + 'it may have reached the platform', { outcomeUnknown: true, hint: 'Read the object back before sending again.' });
    }
    if (a.kind === 'risk-control') {
        return riskControl(`${where} was stopped by the platform's anti-spam check (HTTP ${a.httpStatus}${a.verifyType ? `, verifytype ${a.verifyType}` : ''})`,
            { responseReceived: true });
    }
    const err = authRequired('SESSION_EXPIRED', a.redirectedTo
        ? `${where} was answered by a login page (${a.redirectedTo})`
        : `${where}: ${a.httpStatus === 401 ? 'HTTP 401 (the ark code shows this as 店铺登录状态已过期)' : `the platform said: ${a.env.message}`}`,
    'Log in to 千帆 again in Chrome-Debug, then re-run.');
    err.responseReceived = true;
    return err;
}

/**
 * Send once from the transport and interpret. Returns { env, data, httpStatus, wire } for an answered
 * request, whatever its business verdict; throws for everything else.
 */
export async function callPlatform(transport, request, opts = {}) {
    let r;
    try {
        r = await transport.request(request, opts);
    } catch (err) {
        if (err?.outcomeUnknown) {
            err.hint = err.hint || 'The request may have reached the platform. Read the object back before sending again.';
        }
        throw err;
    }
    const a = interpretAnswer(request, r);
    if (a.kind !== 'answered') throw stopError(request, a);
    return { env: a.env, data: a.env.json?.data, httpStatus: a.httpStatus, wire: r.wire, signedWith: r.signedWith };
}

/**
 * A write: only the registered request of a registered write (src/write-guard.mjs) is sent. The check comes first — before the transport is touched — and what
 * happens after it is callPlatform's: one send, the answer interpreted, the stop conditions thrown. `write` is the registry id the command is doing.
 */
export async function writePlatform(transport, request, { write, ...opts } = {}) {
    assertWriteRequest(request, write);
    return callPlatform(transport, request, { ...opts, asWrite: true });      // asWrite: a direct send of an XYS app's write also carries the page's Authorization header (src/http.mjs buildHttpHeaders)
}

/**
 * A read: the platform must answer ok, or this throws PLATFORM_ERROR with its own words. A read sends GET, or a POST
 * that is a registered read query (src/read-guard.mjs); anything else is refused before it is sent.
 *
 * `opts.verdictInData` is for an endpoint whose answer was SEEN to carry no outer code or success flag, only data.success — or data.response.success (the stock-out banner,
 * {data: {response: {success, code}, total}}, 2026-10-13): that true is then the verdict (an answer with neither flag stays "an answer with no code or success flag" for every
 * other caller).
 *
 * `opts.refusals` lists the exact answers the caller has SEEN the platform give as a legitimate "no" to this very read — each `{ message, code, httpStatus }`: after-sales
 * tracking of a return with no return shipment is HTTP 200, code 0, success false, "无需获取轨迹". An answer that matches one on ALL of them (the HTTP status, the business
 * code, success false and the words) is returned with `refusal` set to the platform's words instead of thrown. The same words on another HTTP status (a 500 that carries them)
 * or another code are a failure like any other; a login or risk-control stop is never one. Anything else that is not ok is an error.
 */
export async function readPlatform(transport, request, opts = {}) {
    assertReadRequest(request);
    const { refusals = [], verdictInData = false, ...sendOpts } = opts;
    const out = await callPlatform(transport, request, sendOpts);
    const seen = out.env.ok === false && out.env.success === false ? refusals.find((f) => f.message === out.env.message && f.code === out.env.code && f.httpStatus === out.httpStatus) : undefined;
    if (seen) return { ...out, refusal: seen.message };       // only the combination that was seen: this HTTP status, this code, success false, these words
    // A gateway that answers with no outer code or success flag at all — {data: {success, …}} — has its verdict in data.success (seen 2026-10-13: the pricing service's
    // lowest/discount/get and redline/price/query). Only a caller that has seen that for ITS endpoint says so; true is the verdict, and anything else stays an error below.
    if (verdictInData && out.env.ok === null && out.data !== null && typeof out.data === 'object' && !Array.isArray(out.data)
        && (out.data.success === true || (out.data.response !== null && typeof out.data.response === 'object' && out.data.response.success === true))) return out;
    if (out.env.ok !== true) {
        const why = out.env.ok === null ? 'an answer with no code or success flag' : `code ${out.env.code ?? '-'}: ${out.env.message || '(no message)'}`;
        throw new XhsError('PLATFORM_ERROR', `${request.method} ${pathOnly(request.url)} answered ${why}`,
            { platformStated: out.env.ok === false, responseReceived: true, httpStatus: out.httpStatus });
    }
    return out;
}

/**
 * The report for one raw answer, as `api` and `probe` return it: what was sent, what came back, whether it was a stop
 * condition. Throws NOT_SENT when the request never left. `exitCode` is 0 for an answer (business success is
 * envelope.ok, not this), 77 login, 1 no answer or risk control.
 */
export function answerReport(site, request, r) {
    const a = interpretAnswer(request, r);
    const base = { executed: true, site: site.id, method: request.method, url: request.url, wire: r.wire ?? null, signedWith: r.signedWith ?? null };
    if (a.kind === 'not-sent') {
        throw new XhsError('NOT_SENT', `the page could not send the request (${a.reason}); nothing reached the platform`);
    }
    if (a.kind === 'no-answer') {
        return {
            exitCode: EXIT.FAILURE,
            warning: `[OUTCOME_UNKNOWN] the request was handed to the network and ${a.reason} without an answer; `
                + 'it may have reached the platform. Read the object back before sending again.',
            result: { ...base, sent: true, answered: false, reason: a.reason, networkFailure: a.networkFailure },
        };
    }
    const env = a.env;
    const result = {
        ...base,
        httpStatus: r.status,
        finalUrl: a.finalUrl ?? null,
        contentType: r.contentType ?? null,
        envelope: { code: env.code, success: env.success, message: env.message, ok: env.ok, innerOk: env.innerOk, login: a.kind === 'login', riskControl: a.kind === 'risk-control' },
        response: env.parsed ? env.json : r.text,
    };
    if (a.kind === 'risk-control') {
        return {
            exitCode: EXIT.FAILURE,
            warning: `[RISK_CONTROL] the platform's anti-spam check stopped this request (HTTP ${r.status}${a.verifyType ? `, verifytype ${a.verifyType}` : ''}); `
                + 'clear it by hand in Chrome-Debug before sending anything else',
            result,
        };
    }
    if (a.kind === 'login') {
        return {
            exitCode: EXIT.AUTH,
            warning: `[SESSION_EXPIRED] ${a.redirectedTo ? `the answer came from a login page (${a.redirectedTo})` : r.status === 401 ? 'HTTP 401' : `the platform said: ${env.message}`}`,
            result,
        };
    }
    return { exitCode: EXIT.OK, warning: null, result };
}

/**
 * Explore with a request that no named command owns — and still only READ. The request must be a GET or a registered read
 * POST (src/read-guard.mjs) or this throws READ_GUARD before the transport is touched. What comes back is reported as it is,
 * an error answer included (unlike readPlatform, which throws on one): a probe wants to see what the platform says.
 * `--read-only`-style flags do not exist here: there is nothing to switch off.
 */
export async function probeRead(transport, site, request, opts = {}) {
    assertReadRequest(request);
    let r;
    try {
        r = await transport.request(request, opts);
    } catch (err) {
        if (err?.outcomeUnknown) err.hint = err.hint || 'The request may have reached the platform. Read the object back before sending again.';
        throw err;
    }
    return answerReport(site, request, r);
}
