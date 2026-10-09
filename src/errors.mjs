// Typed errors and exit codes.
//
// The exit codes follow the Taobao-side tool layer (campaign-engineering) so that one scheduler can read both:
// 0 success, 1 failure, 2 usage error or a local refusal before anything was sent, 77 login problem, 130 interrupted.
// 76 is this project's own: the platform answered with a captcha / verification / rate-limit wall. Stop; never retry.
// 79 is this project's own too: `session identity`, or the identity precheck of a command given --expect-* (identity-guard.mjs),
// found the login is not the account / shop that was expected. 77 stays what CLAUDE.md says it is — a login that is gone,
// on explicit evidence — and 78 is the Taobao side's CONFIG.

export const EXIT = Object.freeze({ OK: 0, FAILURE: 1, USAGE: 2, RISK: 76, AUTH: 77, IDENTITY: 79, INTERRUPTED: 130 });

// What a run ends with when several things went wrong at once: the most urgent of them — a wall (76), then another login than expected (79), then a login that is gone (77), then anything else
// (the order CLAUDE.md gives for the exit code: 76 > 79 > 77 > 1). A wall comes first because whoever meets one must stop asking that platform; nothing else may hide it.
const URGENCY = [EXIT.RISK, EXIT.IDENTITY, EXIT.AUTH];

/** How urgent an error is, the lowest number first: 0 a wall, 1 another login than expected, 2 a login that is gone, 3 anything else (errors of any kind, also ones with no exit code). */
export function urgencyOf(error) {
    const at = URGENCY.indexOf(error?.exitCode);
    return at < 0 ? URGENCY.length : at;
}

export class DyError extends Error {
    /**
     * @param {string} code    stable machine-readable code, printed as `[CODE]`
     * @param {string} message what happened, in plain words
     * @param {object} [opts]  exitCode, hint, and any extra fields worth keeping on the error
     */
    constructor(code, message, { exitCode = EXIT.FAILURE, hint = '', ...extra } = {}) {
        super(`[${code}] ${message}`);
        this.name = 'DyError';
        this.code = code;
        this.exitCode = exitCode;
        this.hint = hint;
        Object.assign(this, extra);
    }
}

export function usageError(message, hint = '') {
    return new DyError('USAGE', message, { exitCode: EXIT.USAGE, hint });
}

/** A login problem: the site tab is on its login page, or the platform said in words that the session is gone. */
export function authRequired(code, message, hint = '') {
    return new DyError(code, message, { exitCode: EXIT.AUTH, hint });
}

/**
 * The platform put a verification or rate-limit wall in front of a request. Whoever gets this stops sending
 * requests to that platform: no retry, no next page, no next command.
 */
export function riskStop(message, hint = '') {
    return new DyError('RISK_CONTROL', message, {
        exitCode: EXIT.RISK,
        hint: hint || 'Stop sending requests to this platform and do not retry. Clear the verification in the browser or wait, then decide.',
    });
}
