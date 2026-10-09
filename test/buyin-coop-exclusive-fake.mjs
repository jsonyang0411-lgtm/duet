// A fake of the exclusive-plan creator list and its two writes, for test/buyin-coop-exclusive.test.mjs. Not a test file.
//
// The list answers the shape the table component reads (evidence grade B; the list was never captured): { st, code, msg, data: [ { user_name, app_id, user_id, status } ], total }, twenty rows
// to a page. `honour` says whether the user_id filter of the search is applied (a platform that ignores it answers the whole list); `filters` whether the channel (app_id) and the status filters
// are applied too. The writes are forms, as the page's axios helper sends them.
// Every id is made up.

import { answered, creatorId, envelope, makePlatform, writeAnswer } from './buyin-coop-harness.mjs';

export const AUTHOR_PATH = '/api/exclusive/getExclusivePlanAuthorList';
export const STATUS_PATH = '/api/exclusive/updateExclusivePlanAuthorStatus';
export const DEL_PATH = '/api/exclusive/delExclusivePlanAuthor';

/** A creator row: 1128 is the 抖音 channel; status 1 可推广, 2 不可推广. */
export const author = (n, over = {}) => ({ user_name: `测试达人${n}`, app_id: 1128, user_id: creatorId(n), status: 1, ...over });

export function authorFake({ authors, write = 'ok', honour = true, filters = false, override = null } = {}) {
    return makePlatform({ authors: structuredClone(authors), write, honour, filters, override }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === AUTHOR_PATH) {
            const q = Object.fromEntries(url.searchParams);
            p.reads.push(q);
            let rows = p.honour && q.user_id ? p.authors.filter((a) => a.user_id === q.user_id) : p.authors;
            // `filters`: the platform also applies the channel and status selects of the search form (what a real one does is not known: the tests that use it say so)
            if (p.filters && q.app_id !== undefined && q.app_id !== '0') rows = rows.filter((a) => String(a.app_id) === q.app_id);
            if (p.filters && q.status !== undefined) rows = rows.filter((a) => String(a.status) === q.status);
            const page = Number(q.page);
            const size = Number(q.pageSize);
            return answered(payload, { st: 0, code: 0, msg: 'success', data: structuredClone(rows.slice((page - 1) * size, page * size)), total: rows.length, extra: { log_id: 'log-made-up', now: 1790000000 } });
        }
        if (payload.method === 'POST' && (url.pathname === STATUS_PATH || url.pathname === DEL_PATH)) {
            const sent = Object.fromEntries(new URLSearchParams(body));
            p.writes.push({ path: url.pathname, body: sent, raw: body, headers: payload.headers });
            const at = p.authors.findIndex((a) => a.user_id === sent.user_id && String(a.app_id) === sent.app_id);
            if (url.pathname === DEL_PATH && at >= 0 && p.authors[at].status !== 2) return answered(payload, { st: 2003, code: 2003, msg: '可推广的达人不能删除', data: null });
            return writeAnswer(p, payload, (really) => {
                if (at < 0 || !really) return {};
                if (url.pathname === STATUS_PATH) p.authors[at].status = Number(sent.status);
                else p.authors.splice(at, 1);
                return {};
            });
        }
        return undefined;
    });
}

export { envelope };
