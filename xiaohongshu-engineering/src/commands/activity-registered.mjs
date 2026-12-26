// The reads the registration write commands (activity-withdraw, activity-edit, activity-carry, price-guarantee) make before a send and after it — shared so that every one of them
// reads a registration the same way, and kept out of the command files (a file that takes --execute never calls the page transport itself: test/paging-totals.test.mjs).
//
// `withActivityReader(opts, ctx, fn)` runs `fn(read, …)` on a connected transport; `read(path, spec)` is readPlatform (the read guard first), signed as activityark. `pageOnly` holds
// the run to the page transport — the write commands' `--read-current` preview uses it: a command that can write is never sent over direct HTTP, not even to look.

import { XhsError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { reportedTotal } from '../paging.mjs';
import { listOrEmptyAtZero } from '../ark/promotion-tools.mjs';
import {
    ACTIVITY_WRITE_APP, ACTIVITY_WRITE_PATHS, findTarget, keywordTypeOf, readSubActivity, signupBody,
} from '../ark/activity-write.mjs';
import { req, withPage } from './named.mjs';

export async function withActivityReader(opts, ctx, fn, { pageOnly = false } = {}) {
    return withPage(opts, ctx, ({ site, t, timeoutMs }) => {
        const read = (path, spec = {}, readOpts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: ACTIVITY_WRITE_APP, ...readOpts });
        return fn(read, { site, t, timeoutMs });
    }, { writes: pageOnly });
}

/** GET campaign/sub_activity/<id>, read for the registration rules (src/ark/activity-write.mjs readSubActivity). An unknown id is the platform's own error. */
export async function readSubActivityState(read, subActivityId) {
    const { data } = await read(ACTIVITY_WRITE_PATHS.subActivity(subActivityId));
    return readSubActivity(data, subActivityId);
}

/** Pages of the registered list read for ONE target: the page's own search (the keyword is the target id), at most this many rows of it. */
export const REGISTERED_PAGE_SIZE = 50;
export const REGISTERED_MAX_PAGES = 10;

/**
 * The registered row of `targetId` in sub-activity `sub`: { row, rows, total, complete }. The page's search keyword is sent, but the platform's use of it was never seen (the account has
 * no registered row), so every page is read until the row is found, the list is exhausted, or the cap — and a row is only believed by its own target_id. `unsupported` is a
 * sub-activity whose registrations are neither SKU- nor item-level (a seller, a note): this tool does not act on those.
 */
export async function readRegistered(read, { sub, targetId, pageSize = REGISTERED_PAGE_SIZE, maxPages = REGISTERED_MAX_PAGES }) {
    const keywordType = keywordTypeOf(sub);
    if (keywordType === null) return { unsupported: true, row: null, rows: [], total: null, complete: false };
    const rows = [];
    let total = null;
    let complete = false;
    for (let page = 1; page <= maxPages; page += 1) {
        const { data } = await read(ACTIVITY_WRITE_PATHS.signupTargets, { body: signupBody({ subActivityId: sub.id, page, perPage: pageSize, keyword: targetId, keywordType }) });
        const list = listOrEmptyAtZero(data, 'targets', 'the registered list');
        total = reportedTotal(data?.total);
        if (total === null) throw new XhsError('SCHEMA_MISMATCH', 'the registered list reports no usable total; a missing total is a changed answer, not an unbounded list',
            { hint: 'The response shape may have changed — capture the 已报名商品 page and compare. Nothing was sent.' });
        rows.push(...list);
        if (list.some((r) => (r?.target_id ?? r?.targetId) === targetId)) break;
        // the list is read to its end by its own total (a platform that caps the page size answers short pages: those are not the end), or until it answers an empty page
        if (list.length === 0 || rows.length >= total) { complete = true; break; }
    }
    return { unsupported: false, row: findTarget(rows, targetId), rows, total, complete };
}

/** Why a registered row is not there: the list was read in full (no such registration) or only up to the cap. */
export function notFoundText(found, targetId) {
    return found.complete
        ? `no registered row has target_id ${targetId} (the sub-activity's registered list was read: ${found.rows.length} row(s))`
        : `target ${targetId} was not found in the first ${found.rows.length} of ${found.total} registered rows (the page's search keyword was not confirmed to filter): read the list with "xhs activity-signup --view registered" and check the id`;
}

/** What the sub-activity's registrations are keyed by, in words (for the refusal of a sub-activity that is neither SKU- nor item-level). */
export const keyedBy = (sub) => sub.form?.primary ?? (sub.form ? 'no primary key in its form_config' : 'no form_config');

/** Beijing time of an epoch-seconds time, as the page shows it. */
export const beijingSeconds = (s) => new Date(s * 1000 + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19);
