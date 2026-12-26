// `home-notices`: 首页 (/app-system/home) — the 重要消息 the shell asks for (GET open/message/v2/important-msgs; src/ark/home-extras.mjs). Read only. The list does not mark a message read:
// the same message stayed status 0 over every read of 2026-10-13, and reading is a different endpoint (open/message/msg/read, msgs/read), which is never sent.

import { positiveInt } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { MESSAGE_LEVEL, PAGE_WINDOW_DAYS, EXTRAS_APP, PATHS, messageQuery, readImportantMessages } from '../ark/home-extras.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

export const MAX_LIMIT = 50;
export const MAX_DAYS = 90;
export const options = { ...PAGE_OPTIONS, limit: { type: 'string' }, days: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs home-notices — 首页的重要消息 (read only)

  --limit <n>            how many of the newest important messages to ask for (default 1, the page's own request; at most ${MAX_LIMIT}, 20 was measured). The platform
                         applies page_size, answers total_count as the rows of the page and ignores page_no, so "complete" is: fewer rows came back than were asked for
  --days <n>             only messages newer than n days (1 - ${MAX_DAYS}). Sent as the platform compares it (create_time_gt in MILLISECONDS) and held to every row. Without it the
                         page's own request is sent: ${PAGE_WINDOW_DAYS} days in SECONDS, which the platform compares as milliseconds, so it excludes nothing — the newest important message
                         comes back whatever its age (the result says how many rows are older than ${PAGE_WINDOW_DAYS} days)
  --raw                  the messages as the platform sends them (body and popup content included) — marks the result sensitive
${PAGE_HELP}
The level asked is ${MESSAGE_LEVEL} (重要), as the page does. A message is unread when its status is 0 (the page's rule). The body and the popup content are withheld; a message's links
are shown with any account id parameter masked. Nothing is read, marked read or dismissed.
`;

export async function run(opts, ctx) {
    const limit = positiveInt(opts, 'limit', 1);
    if (limit > MAX_LIMIT) throw usageError(`--limit must be at most ${MAX_LIMIT}`);
    const days = positiveInt(opts, 'days', null);
    if (days !== null && days > MAX_DAYS) throw usageError(`--days must be at most ${MAX_DAYS}`);
    const raw = Boolean(opts.raw);
    const now = ctx.now ? ctx.now() : new Date();
    const nowMs = now.getTime();
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const query = messageQuery({ nowMs, limit, days });
        const out = await readPlatform(t, req(site, PATHS.importantMessages, { method: 'GET', query }), { timeoutMs, app: EXTRAS_APP });
        const r = readImportantMessages(out.data, { query, nowMs, days });
        if (r.problems.length) for (const p of r.problems) ctx.note(`[CHECK] ${p}`);
        // the default run is the page's own request — the newest message — and does not claim to be a listing; a --limit that came back full may have more behind it
        if (!r.complete && opts.limit !== undefined) ctx.note(`[INCOMPLETE] ${r.messages.length} message(s) came back for --limit ${limit}: there may be more (the platform ignores page_no; ask for a larger --limit)`);
        if (raw && r.messages.length) rawWarning(ctx, 'the messages\' bodies and popup content, as the platform sent them');
        return {
            result: {
                site: site.id,
                asOf: new Date(nowMs + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19),
                asked: { informationLevel: Number(MESSAGE_LEVEL), limit, ...(days !== null ? { days } : { pageForm: true }) },
                read: r.messages.length,
                unread: r.unread,
                complete: r.complete,
                scope: limit === 1 && days === null ? 'the newest important message (the page\'s own request)' : `the newest ${limit} important message(s)${days !== null ? ` newer than ${days} day(s)` : ''}`,
                messages: r.messages.map(({ createdMs, ...m }) => ({ ...m, createdTs: Math.floor(createdMs / 1000) })),
                reported: r.reported,
                totalCountIsRowsOnPage: r.totalCountIsRowsOnPage,
                window: r.window,
                checks: r.checks,
                problems: r.problems,
                withheld: r.withheld,
                units: { times: 'Beijing time; createdTs is seconds since the epoch (UTC)', status: '0 unread, 1 read (the page\'s rule)', level: 'information_level, 100 is 重要' },
                notes: [
                    'the list read does not mark a message read: the same message was status 0 over every read of 2026-10-13',
                    'the platform ignores page_no and answers total_count as the rows of the page: complete means fewer rows than --limit came back',
                    ...(days === null ? ['the page sends create_time_gt in seconds; the platform compares milliseconds, so the page\'s seven days exclude nothing'] : []),
                ],
                ...(raw ? { raw: out.data } : {}),
            },
            sensitive: raw && r.messages.length > 0,
        };
    });
}
