// `session-export`: write the current login state to a JSON file so `--transport http --session-file` can run
// later with Chrome closed. Reads the RUNNING browser over the debug port (Network.getCookies + localStorage);
// it does not decrypt anything on disk. The file holds the cookie and access token — credential material — so it
// is written only to an explicit --out path, with a warning, and must be kept out of any repository.

import { cdpEndpoint } from '../cdp.mjs';
import { usageError } from '../errors.mjs';
import { normalizeSession, sessionFileContent } from '../session.mjs';
import { writeOwnerOnly } from '../secure-file.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PageTransport } from '../transport.mjs';

export const options = { site: { type: 'string' }, 'no-open': { type: 'boolean' }, file: { type: 'string' } };

export const help = `xhs session-export — write the current login state to a file for offline HTTP use

  --site <id>    ark (default)
  --no-open      do not open a background tab if the site has none open
  --file <path>  where to write the session JSON (required)

Reads the running Chrome over the debug port; nothing on disk is decrypted. The file contains the login cookie
and access token: keep it out of any repository or shared location. Use it with:
  node bin/xhs.mjs <read command> --transport http --session-file <file>
`;

export async function run(opts, ctx) {
    if (!opts.file) throw usageError('--file <path> is required (the session is written only to a file you name)');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const pt = new PageTransport({ site, endpoint: cdpEndpoint(ctx.env), openIfMissing: !opts['no-open'], note: ctx.note });
    try {
        const session = normalizeSession(await pt.exportSession());
        const { mode } = writeOwnerOnly(opts.file, `${JSON.stringify(sessionFileContent(session), null, 2)}\n`);
        ctx.note(`[SESSION] wrote ${opts.file} (mode ${mode.toString(8)}): it holds the login cookie and access token — keep it out of any repository`);
        return {
            result: {
                site: site.id, wrote: opts.file, mode: mode.toString(8),
                session: { hasCookie: true, hasAccessToken: Boolean(session.accessToken), hasA1: Boolean(session.a1), hasB1: Boolean(session.b1), platform: session.platform },
                note: 'run a read command with --transport http --session-file ' + opts.file + ' (Chrome can then be closed)',
            },
        };
    } finally {
        pt.close();
    }
}
