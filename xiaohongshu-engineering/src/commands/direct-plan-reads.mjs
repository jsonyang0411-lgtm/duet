// The reads the 定向计划 commands share (direct-plan writes, direct-plans reads): each takes the command's guarded `read(path, spec)` and returns the strictly read answer.
// Nothing here sends by itself — every request goes through `read`, which is readPlatform (src/read-guard.mjs).

import { XhsError } from '../errors.mjs';
import {
    DIRECT_PATHS, GROUP_PAGE_SIZE, PLAN_PAGE_SIZE, groupBuyersQuery, groupListQuery, groupQuery, planListBody, readGroupBuyers, readGroupHeader, readGroupList, readPlanList, taskQuery,
} from '../ark/direct-plan.mjs';
import { readPlatform } from '../platform.mjs';
import { DIRECT_APP } from '../ark/direct-plan.mjs';
import { readPages, req, withPage } from './named.mjs';

/**
 * Run `fn(read)` with a guarded read signed as ark-distribution, for a write command's read-only preview (--read-current). Held to the page transport (`writes: true`): a command that
 * can write is never sent over direct HTTP, not even to look.
 */
export async function withDirectReader(opts, ctx, fn) {
    return withPage(opts, ctx, ({ site, t, timeoutMs }) => fn((path, spec = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: DIRECT_APP })), { writes: true });
}

const MAX_GROUP_PAGES = 50;
const MAX_PLAN_PAGES = 5;      // a plan group has at most 80 items; the page reads 100 a page

const notWhole = (what, r) => new XhsError('SCHEMA_MISMATCH', `${what} could not be read completely (${r.problems.join('; ') || r.stop}); nothing is judged on part of a list`, { hint: 'Nothing was returned.' });

/** query_group → { found, group }: `found: false` is the platform's null for an unknown group. The header must be the group asked for: another group's header is a changed answer, not a header. */
export async function readHeader(read, groupId) {
    const h = readGroupHeader((await read(DIRECT_PATHS.group, { query: groupQuery(groupId) })).data);
    if (h.found && h.group.groupId !== groupId) throw new XhsError('SCHEMA_MISMATCH', `the group read answered another group (${h.group.groupId}) than the one asked for (${groupId}); nothing is judged on it`, { hint: 'Nothing was sent.' });
    return h;
}

/**
 * The group's own count of its buyers against the header's list: null when they agree, else the words for a conflict. An update re-sends the header's buyers as they were read, so a header
 * that lists fewer than the group has would drop buyers silently (and a list longer than 20 is read page by page only as far as the count needs: the first page's ids must be in the header).
 */
export async function buyerListProblem(read, group) {
    if (group.buyerIds === null) return null;     // a header that lists no buyers has nothing to compare (the callers refuse such a group on their own words)
    const b = readGroupBuyers((await read(DIRECT_PATHS.groupBuyers, { query: groupBuyersQuery(group.groupId) })).data);
    if (b.total !== group.buyerIds.length) return `the group has ${b.total} buyer(s) by its own count and the header lists ${group.buyerIds.length}: sending the header's list back would change the buyers`;
    const stray = b.ids.filter((id) => !group.buyerIds.includes(id));
    return stray.length ? `${stray.length} buyer(s) the group's own list names are not in the header's list: sending the header's list back would change the buyers` : null;
}

/** Every item row of a group (query_plan_list, 100 a page), whole or an error. */
export async function readAllPlans(read, groupId) {
    const r = await readPages({
        name: '定向计划商品', pageSize: PLAN_PAGE_SIZE, maxPages: MAX_PLAN_PAGES, rowKey: (row) => row.planId,
        readPage: async (page) => {
            const l = readPlanList((await read(DIRECT_PATHS.planList, { body: planListBody({ groupId, page }) })).data);
            return { list: l.rows, total: l.total, problems: l.problems };
        },
    });
    if (!r.complete) throw notWhole('the item list of the group', r);
    // every row must belong to the group asked for: a row of another group would put its plan ids under this group's id
    const stray = r.rows.filter((p) => p.groupId !== groupId);
    if (stray.length) throw new XhsError('SCHEMA_MISMATCH', `${stray.length} row(s) of the item list answered another group than the one asked for (${groupId}); nothing is judged on them`, { hint: 'Nothing was sent.' });
    return r.rows;
}

/** The groups the list filter finds for a name (the platform matches a part of it), whole or an error; the caller holds them to the exact name. */
export async function readGroupsMatching(read, filters = {}) {
    const other = new Set();
    const r = await readPages({
        name: '定向计划列表', pageSize: GROUP_PAGE_SIZE, maxPages: filters.maxPages ?? MAX_GROUP_PAGES, rowKey: (row) => row.groupId,
        readPage: async (page) => {
            const l = readGroupList((await read(DIRECT_PATHS.groupList, { query: groupListQuery({ ...filters, page }) })).data);
            for (const f of l.otherFields) other.add(f);
            return { list: l.rows, total: l.total, rawRows: l.rawRows };
        },
    });
    return { ...r, otherFields: [...other].sort() };
}

/** The groups whose name is exactly `name`. */
export async function readGroupsNamed(read, name) {
    const r = await readGroupsMatching(read, { name });
    if (!r.complete) throw notWhole('the plan group list', r);
    return r.rows.filter((g) => g.name === name);
}

/** get_task's data as the platform sent it (null for an unknown task). */
export async function readTaskData(read, taskId) {
    return (await read(DIRECT_PATHS.task, { query: taskQuery(taskId) })).data;
}
