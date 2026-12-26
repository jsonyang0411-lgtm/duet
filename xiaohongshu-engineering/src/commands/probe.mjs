// `probe`: explore the platform with ONE request that no named command owns — and only ever READ.
//
// This is the guarded way to look at a candidate endpoint or a request a page was seen to make. The request must be a GET or a
// POST registered as a read query (src/read-guard.mjs); anything else — PUT, PATCH, DELETE, an unregistered POST, and above
// all a create / edit / end call such as POST coupon/templates/v2 — is refused with READ_GUARD (exit 2) BEFORE a transport is
// built, so no browser tab is touched and no connection is made. There is no flag that switches the guard off; a new read POST
// is registered in src/read-guard.mjs, with the page capture it copies, in the same change.
//
// `api` is the general tool and does not have this protection (see its help). The answer is reported as `api` reports it —
// an error answer is not thrown, it is what a probe is often after. Either transport works: the page (default) or this process
// over HTTP (--transport http, with a session file or the running browser's session).

import { assertReadRequest } from '../read-guard.mjs';
import { probeRead } from '../platform.mjs';
import { REQUEST_HELP, REQUEST_OPTIONS, previewOf, readRequestOptions } from './request-options.mjs';
import { withPage } from './named.mjs';

export const options = { ...REQUEST_OPTIONS, transport: { type: 'string' }, 'session-file': { type: 'string' } };

export const help = `xhs probe — send one READ request and return the platform's answer (guarded)

${REQUEST_HELP}  --transport <t>      page (default: sent from a 千帆 tab) | http (sent by this process)
  --session-file <f>   http only: a session JSON (xhs session-export) instead of reading the running browser

Only a GET, or a POST registered as a read query in src/read-guard.mjs, is sent. Anything else — PUT / PATCH / DELETE, an
unregistered POST, a create / edit / end call — is refused before a transport is built: exit 2, "nothing was sent", no tab
touched. There is no switch for it. (\`api\` does not have this guard: it sends whatever it is told.)
The answer is reported as \`api\` reports it; envelope.ok says whether the platform meant success.
Exit codes: 0 answered, 1 not sent / no answer / risk control, 2 usage or refused by the read guard, 77 login page or HTTP 401.
`;

export async function run(opts, ctx) {
    const { site, request, app, appGuessed, timeoutMs, credentials } = readRequestOptions(opts);
    // First, before the preview and before any transport: what is not a read is not previewed as something that would go.
    assertReadRequest(request);
    if (appGuessed) ctx.note(`no signing profile is known for ${new URL(request.url).pathname}; signing as ${app} (use --app to choose)`);
    if (!opts.execute) {
        return {
            result: {
                executed: false, site: site.id, request: previewOf(request), app, guarded: true,
                note: `nothing was sent; add --execute to send it (a read: GET or a registered read query) from a ${site.label} page or over --transport http`,
            },
        };
    }
    return withPage(opts, ctx, async ({ t, transport }) => {
        const out = await probeRead(t, site, request, { timeoutMs, credentials, app, sign: true });
        if (out.warning) ctx.note(out.warning);
        return { result: { ...out.result, transport }, exitCode: out.exitCode };
    });
}
