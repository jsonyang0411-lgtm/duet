// `api`: send one request from a site page and return the platform's answer as it is.
//
// No endpoint allowlist, no retries. Without --execute it only prints the request (no browser, no network).
// A request that was handed to the network without an answer coming back is reported as possibly sent.
//
// `api` is the GENERAL tool: it sends whatever it is told, POST/PUT/DELETE included, and is NOT behind the read guard
// (src/read-guard.mjs). It is not a safe way to explore. Exploring — a page's requests, a candidate endpoint — goes
// through `xhs probe` (src/commands/probe.mjs), which refuses anything that is not a read before it touches a transport.

import { answerReport } from '../platform.mjs';
import { PageTransport } from '../transport.mjs';
import { REQUEST_HELP, REQUEST_OPTIONS, previewOf, readRequestOptions, transportOptions } from './request-options.mjs';

export const options = { ...REQUEST_OPTIONS, 'no-sign': { type: 'boolean' } };

export const help = `xhs api — send one request from a 千帆 page and return the platform's answer

${REQUEST_HELP}  --no-sign            send without X-s / X-t / X-S-Common / Authorization (for probing only)

The request is made with the page's own XMLHttpRequest, with the signing headers of the app that owns the path
(--app, or chosen from the path; src/sign.mjs). "wire" in the result lists the header names that went out.
Exit codes: 0 answered (read envelope.ok yourself: HTTP 200 is not business success), 1 not sent, no answer,
or risk control, 2 usage, 77 login page or HTTP 401.

NOT a read-only tool: api sends what it is told — a POST, PUT or DELETE that creates, edits or ends something is
sent like any other — and it is not behind the read guard. To explore without any chance of writing, use
"xhs probe" (a GET or a registered read query, on either transport; anything else is refused before it is sent).
`;

/** Shape a page answer into the command result (src/platform.mjs answerReport). Kept under its old name for callers and tests. */
export const apiResult = answerReport;

export async function run(opts, ctx) {
    const { site, request, app, appGuessed, timeoutMs, credentials } = readRequestOptions(opts);
    if (appGuessed) ctx.note(`no signing profile is known for ${new URL(request.url).pathname}; signing as ${app} (use --app to choose)`);
    if (!opts.execute) {
        return {
            result: {
                executed: false, site: site.id, request: previewOf(request), signed: !opts['no-sign'], app,
                note: `nothing was sent; add --execute to send it from a ${site.label} page`,
            },
        };
    }
    const t = new PageTransport({ site, ...transportOptions(opts, ctx) });
    try {
        let r;
        try {
            r = await t.request(request, { timeoutMs, credentials, app, sign: !opts['no-sign'] });
        } catch (err) {
            if (err?.outcomeUnknown) {
                ctx.note('[OUTCOME_UNKNOWN] the connection to the page failed after the request was handed over; '
                    + 'it may have reached the platform. Read the object back before sending again.');
            }
            throw err;
        }
        const out = apiResult(site, request, r);
        if (out.warning) ctx.note(out.warning);
        return out;
    } finally {
        t.close();
    }
}
