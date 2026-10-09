// `session export`: take the logins of the site tabs in Chrome-Debug into a session file for --transport http.
//
// Sends no request to any platform, opens no tab, navigates nothing. For each site it asks the debugged Chrome for the
// cookies a browser would send to that site (Network.getCookies with the site's own URLs) and reads the tab's
// User-Agent and, for 千川, the account and front-end version the page carries. The file is written 0600 in a 0700
// directory; sites already in it and not exported now are kept. The output lists counts and expiry, never a value.

import path from 'node:path';
import { cdpEndpoint } from '../../cdp.mjs';
import { DyError, EXIT } from '../../errors.mjs';
import { defaultSessionPath, describeEntry, readSessionFileIfPresent, writeSessionFile } from '../../session.mjs';
import { readChromeSession } from '../../session-chrome.mjs';
import { getSite } from '../../sites.mjs';

export const DEFAULT_EXPORT_SITES = Object.freeze(['qianchuan', 'compass', 'fxg', 'buyin']);

export const options = { site: { type: 'string' }, 'session-file': { type: 'string' }, out: { type: 'string' } };

export const help = `dy session export — take the logins of the site tabs in Chrome-Debug into a session file

  --site <ids>         comma-separated site ids (default: ${DEFAULT_EXPORT_SITES.join(',')})
  --session-file <f>   where to write (default: DY_SESSION_FILE, else ~/.douyin-engineering/session.json)
  --out <file>         also write this summary (no values) to a file

Reads only the cookies a browser would send to each site itself, over the debugging port; the browser's other cookies
and its Cookie database are never touched. Sends no platform request, opens no tab, navigates nothing. The file is
0600 in a 0700 directory. Sites already in the file and not exported now are kept; entries that could not be
read (malformed cookies, unknown sites) are reported and are not written back.
A site with no tab, or whose tab is on a login page, is reported and left out (exit 77 when every failure is a login
problem, 1 otherwise); the sites that worked are still written.
`;

export async function run(opts, ctx) {
    const ids = opts.site ? opts.site.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_EXPORT_SITES;
    const sites = ids.map((id) => getSite(id));
    const file = opts['session-file'] ? path.resolve(opts['session-file']) : defaultSessionPath(ctx.env);
    // A file that cannot be trusted or parsed stops the export before the browser is asked for anything.
    const existing = readSessionFileIfPresent(file);
    // What reading dropped (malformed entries, unknown sites) is not written back: say so before it is gone.
    for (const w of existing.warnings) ctx.note(`session file: ${w}; it is not kept when the file is rewritten`);
    const merged = { ...existing.sites };
    const now = ctx.now ?? Date.now;
    const done = [];
    const failed = [];
    const read = ctx.readChromeSession ?? readChromeSession;
    for (const site of sites) {
        try {
            const { entry, tab } = await read(site, { endpoint: cdpEndpoint(ctx.env), now });
            merged[site.id] = entry;
            done.push({ site: site.id, tab, ...describeEntry(entry, now()) });
        } catch (err) {
            // No browser at all ends the run; a site that is missing or logged out is reported, and the rest go on.
            if (!(err instanceof DyError) || !['NO_SITE_TAB', 'NOT_LOGGED_IN'].includes(err.code)) throw err;
            failed.push({ site: site.id, code: err.code, error: err.message, exitCode: err.exitCode });
        }
    }
    if (done.length) writeSessionFile(file, { sites: merged });
    const exitCode = failed.length === 0 ? EXIT.OK
        : (done.length === 0 && failed.every((f) => f.exitCode === EXIT.AUTH) ? EXIT.AUTH : EXIT.FAILURE);
    for (const f of failed) ctx.note(f.error);
    return {
        exitCode,
        result: {
            command: 'session export', file, written: done.length > 0, sites: done, failed,
            ...(existing.warnings.length ? { droppedFromExistingFile: existing.warnings } : {}),
        },
    };
}
