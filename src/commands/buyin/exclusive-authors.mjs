// `buyin exclusive-authors`: the creators (达人) bound to the shop's 专属计划 — the creator list of the exclusive-plan page (/dashboard/activity/exclusive-plan, the creator tab; function BY-03;
// read only; the creator ids that `coop-exclusive-author-status` and `coop-exclusive-author-delete` take).
//
// The request is the one the creator tab's search form makes (grade B: read from the page's own code; it was NEVER captured on the wire — no capture opened the creator tab): GET
// /api/exclusive/getExclusivePlanAuthorList with the table's params (page, pageSize 20, pages counted from 1) and then the form's non-empty fields in the form's order — user_id (the typed
// 达人UID), app_id (the 达人渠道 select: "0" 全部, its initial value, or 1128 抖音) and status (the 推广状态 select: "" 全部, which is dropped, or 1 可推广 / 2 不可推广). coop-exclusive-common.mjs
// has the code and the citations. 百应 signs its requests in the page; the HTTP form was not verified.
//
// Answer contract (from the page's code, unseen): { st, code, msg, data: [row…], total } — the table reads `data` as the list of rows (its row key is user_id) and `total` beside it; a row's
// columns are user_name, app_id, user_id and status. So: data must be a list of objects each carrying a user_id (a text of digits, or an exact number: a number above 2^53 is refused), app_id
// and status (whole numbers; a text of digits is accepted as the page converts it); total a count that covers the rows; user_name, when present, a text; no creator of one channel twice on
// a page; and — because the table pages by its total — every page exactly the rows its place in the total calls for. Anything else is SCHEMA_MISMATCH (an answer without its list is not "no creator").
//
// Meanings, and how they were established: status 1 is what the page's own status map calls 可推广 (promotable) and 2 不可推广 (not promotable); app_id 1128 is the page's 抖音 option. Nothing else about
// a row is established. The creator's name is a person's display name: it is shown only with --names (and in --raw); the default rows identify the creator by its user_id, the way the page's
// row key does.

import { usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { LIST_OPTIONS, listOptions, readJson, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from './coop-common.mjs';
import { APP_FILTERS, DOUYIN, PAGE_SIZE, STATUS_FILTERS, authorListPage, authorListRequest } from './coop-exclusive-common.mjs';

export const options = {
    limit: LIST_OPTIONS.limit, 'max-pages': LIST_OPTIONS['max-pages'], raw: LIST_OPTIONS.raw, ...LIST_OUTPUT_OPTIONS, names: { type: 'boolean' }, 'user-id': { type: 'string' }, 'app-id': { type: 'string' }, status: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin exclusive-authors — the creators bound to the shop's 专属计划 (read only)

  --user-id <uid>      only this creator (the page's 达人UID search)
  --app-id <c>         the 达人渠道: ${APP_FILTERS.join(' | ')} (0 全部, the default; ${DOUYIN} 抖音)
  --status <s>         the 推广状态: ${Object.keys(STATUS_FILTERS).join(' | ')} (default: both)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50; ${PAGE_SIZE} rows a request: what the page sends)
  --names              also show each creator's name (a person's display name: hidden by default)
  --raw                return the rows exactly as the platform sends them (they include the name)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The creator list of the exclusive-plan page, in the platform's order: rows { userId, appId, appName, status (1 or 2), state (promotable | not-promotable) } (+ userName with --names) — userId is what
coop-exclusive-author-status / -delete take (with --app-id only when one uid appears in more than one channel). promotable is what the page calls 可推广 (the creator can see and promote the
shop's exclusive-plan products), not-promotable 不可推广. An empty result means "the platform answered no rows" for the filters given — not that the shop has no exclusive plan. Not verified:
EVERYTHING about the answer — the request was never captured and no row has ever been seen (the page's own reading is used); whether the platform honours the filters; paging past the first
page; the HTTP form (百应 refuses most requests without the page signature).
`;

/** A row as the default projection shows it. */
export function project(a, { names = false } = {}) {
    return { userId: a.userId, appId: a.appId, appName: a.appId === DOUYIN ? '抖音' : null, status: a.status, state: a.word, ...(names ? { userName: a.userName } : {}) };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    // --- usage checks: everything is decided before any transport exists ---
    const paging = listOptions(opts, { defaultPageSize: PAGE_SIZE, maxPageSize: PAGE_SIZE });
    if (opts.raw && opts.names) throw usageError('--raw already shows the names: do not combine it with --names');
    const userId = opts['user-id'] === undefined ? null : parseIdList(opts['user-id'], { name: 'user-id', max: 1 })[0];
    let appId = '0';
    if (opts['app-id'] !== undefined) {
        if (typeof opts['app-id'] !== 'string' || !APP_FILTERS.includes(opts['app-id'])) throw usageError(`--app-id must be one of ${APP_FILTERS.join(', ')} (got "${String(opts['app-id']).slice(0, 40)}")`);
        appId = opts['app-id'];
    }
    let status = null;
    if (opts.status !== undefined) {
        if (typeof opts.status !== 'string' || !Object.hasOwn(STATUS_FILTERS, opts.status)) throw usageError(`--status must be one of ${Object.keys(STATUS_FILTERS).join(', ')} (got "${String(opts.status).slice(0, 40)}")`);
        status = STATUS_FILTERS[opts.status];
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        let seen = 0;
        const list = await readList({
            name: '百应专属计划达人', ...paging, firstPage: 1,
            readPage: async (page) => {
                const what = `专属计划达人 page ${page}`;
                const answer = authorListPage(await readJson(t, site, authorListRequest({ page, userId, appId, status }), { what }), what, { page, seen });
                seen += answer.rows.length;
                return { list: answer.rows, total: answer.total };
            },
            rowKey: (a) => `${a.userId}/${a.appId}`,
            project: (a) => (opts.raw ? a.raw : project(a, { names: opts.names })),
        });
        return {
            result: {
                site: site.id, command: 'exclusive-authors',
                filters: { app_id: appId, ...(userId === null ? {} : { user_id: userId }), ...(status === null ? {} : { status }) }, ...list,
            },
        };
    } finally {
        t.close();
    }
}
