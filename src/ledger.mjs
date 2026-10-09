// An optional record of every platform request this tool sends, for counting and audit.
//
// DY_REQUEST_LOG=<file> appends one JSON line per request: time, command, transport, site, method, path, HTTP
// status, whether an answer came back (and `purpose`: "csrf-handshake" for the anti-forgery token request, which is a
// platform request but never the request itself; "identity-precheck" for the identity request that runs before a command's
// own request when the caller gave --expect-*; "unsigned-request" for the second request of `sign-check`). The path is written without its query string (a query can carry
// an account id), and no header, body or answer is written at all.
//
// The line is written when the platform's answer ARRIVES (its status is known), before the body is read, so a request
// that reached the platform is on record even if the run is interrupted while the body is still coming. If the body then
// cannot be read, one more line follows with `event: "body-incomplete"`: it is a note about the request above it, not a
// request — count the lines that have no `event`.

import fs from 'node:fs';
import { pathOnly } from './sites.mjs';

/** A function that records one request, or null when DY_REQUEST_LOG is not set. */
export function requestLedger(env = process.env, { command = null } = {}) {
    const file = env.DY_REQUEST_LOG;
    if (!file) return null;
    return ({ transport, site, method, url, status = null, answered, purpose = 'request', event = null, reason = null }) => {
        const line = `${JSON.stringify({
            ts: new Date().toISOString(), command, transport, site, method, path: pathOnly(url), status, answered, purpose,
            ...(event ? { event } : {}), ...(reason ? { reason } : {}),
        })}\n`;
        try {
            fs.appendFileSync(file, line, { mode: 0o600 });
        } catch {
            // Counting must never be the reason a request fails.
        }
    };
}
