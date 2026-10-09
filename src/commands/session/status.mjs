// `session status`: what the session file holds — counts, ages, expiry — without a single value. Local only.

import path from 'node:path';
import { defaultSessionPath, describeEntry, readSessionFileIfPresent } from '../../session.mjs';

export const options = { 'session-file': { type: 'string' }, out: { type: 'string' } };

export const help = `dy session status — what the session file holds (local only, no values)

  --session-file <f>   the file (default: DY_SESSION_FILE, else ~/.douyin-engineering/session.json)
  --out <file>         write the JSON result to a file

Reads the file and nothing else: no browser, no platform request. A file that other users can open, a symbolic link
or a file that is not valid is refused. Per site: cookie counts (live, expired, session), when the session was taken,
how old it is, when its first timed cookie ends, and which context keys it holds. An old session is not a verdict:
only a platform answer says whether a login still works.
`;

export async function run(opts, ctx) {
    const file = opts['session-file'] ? path.resolve(opts['session-file']) : defaultSessionPath(ctx.env);
    const session = readSessionFileIfPresent(file);
    if (!session.exists) {
        return {
            result: {
                command: 'session status', file, exists: false,
                note: 'no session file; export one with: node bin/dy.mjs session export',
            },
        };
    }
    const now = (ctx.now ?? Date.now)();
    return {
        result: {
            command: 'session status', file, exists: true, mode: session.mode.toString(8).padStart(4, '0'),
            sites: Object.fromEntries(Object.entries(session.sites).map(([id, e]) => [id, {
                ...describeEntry(e, now),
                // What the file holds about the account is a claim. Who the platform says the session is: not asked here.
                identity: { verdict: 'NOT_CHECKED', claimed: e.context?.aavid ? ['advertiserId'] : [] },
            }])),
            note: 'A saved aavid is a claim, not an identity. To ask each site who it says the session is: node bin/dy.mjs session identity',
            ...(session.warnings.length ? { warnings: session.warnings } : {}),
        },
    };
}
