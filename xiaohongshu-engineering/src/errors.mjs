// Typed errors and exit codes.
//
// The code values match the Taobao-side tool layer (campaign-engineering) and douyin-engineering: 0 success,
// 1 failure, 2 usage error or a local refusal before anything was sent, 77 login problem, 130 interrupted.
// Their use by write commands does NOT match the Taobao side: there a write whose row is FAILED, INDETERMINATE or
// STATE_CONFLICT still exits 0 and the caller reads the rows; here any row short of VERIFIED / NO_CHANGE / preview
// exits 1 (src/write-plan.mjs planExitCode). Callers of either should read the exit code AND every row's outcome.
// A risk-control answer (captcha, HTTP 461/471) is a failure (1) with its own code RISK_CONTROL: a person has to
// clear it in the browser before anything else is sent.

export const EXIT = Object.freeze({ OK: 0, FAILURE: 1, USAGE: 2, AUTH: 77, INTERRUPTED: 130 });

export class XhsError extends Error {
    /**
     * @param {string} code    stable machine-readable code, printed as `[CODE]`
     * @param {string} message what happened, in plain words
     * @param {object} [opts]  exitCode, hint, and any extra fields worth keeping on the error
     */
    constructor(code, message, { exitCode = EXIT.FAILURE, hint = '', ...extra } = {}) {
        super(`[${code}] ${message}`);
        this.name = 'XhsError';
        this.code = code;
        this.exitCode = exitCode;
        this.hint = hint;
        Object.assign(this, extra);
    }
}

export function usageError(message, hint = '') {
    return new XhsError('USAGE', message, { exitCode: EXIT.USAGE, hint });
}

/** A login problem: the site tab is on a login page, or the platform said the session is gone (HTTP 401). */
export function authRequired(code, message, hint = '') {
    return new XhsError(code, message, { exitCode: EXIT.AUTH, hint });
}

/** The platform's anti-spam layer asked for a captcha or blocked the request. Stop; a person clears it. */
export function riskControl(message, extra = {}) {
    return new XhsError('RISK_CONTROL', message, {
        exitCode: EXIT.FAILURE,
        hint: 'Open the site in Chrome-Debug and clear the verification by hand, then re-run. Nothing else is sent until then.',
        ...extra,
    });
}
