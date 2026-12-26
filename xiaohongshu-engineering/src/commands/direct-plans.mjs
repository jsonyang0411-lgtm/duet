// `direct-plans`: 买手 → 商品合作 → 定向计划, read only — the plan groups, one group with its items, a task of the create / item writes, and the buyer search the create page's
// 添加买手 box uses (src/ark/direct-plan.mjs; frontend ark-distribution). Nothing is created, changed, stopped, deleted, invited or notified: the guarded reads only.
//
// The buyers of a group are THIRD-PARTY individuals (nickname, avatar, fans): they are counted, held to the filters in memory and compared by a digest, and shown only with --raw
// (the result is then marked sensitive). The group's own id, its name, its items and their commissions are the seller's own and are shown.
// Read live 2026-10-16 on the six running plans of the account (HTTP): query_group_list, query_group, query_plan_list, get_task (null for an unknown id), distributors/list,
// distributor/search — the commission of an item row is `rate` in basis points and `percent_rate` as the one-decimal percent text (6/6 rows agree).

import { XhsError, usageError } from '../errors.mjs';
import { filterEntry, settle as settleFilter, unverifiedRow } from '../filter-report.mjs';
import { readPlatform } from '../platform.mjs';
import {
    BUYER_SEARCH_REFUSAL, DIRECT_APP, DIRECT_PATHS, GROUP_PAGE_SIZE, GROUP_STATUS_LABELS, STATUS_DELETED, STATUS_OPTIONS, buyerSearchBody, groupListQuery, isId, readBuyerRows, readGroupList, readTask,
    windowText,
} from '../ark/direct-plan.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';
import { readAllPlans, readHeader, readTaskData } from './direct-plan-reads.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, name: { type: 'string' }, status: { type: 'string' }, 'buyer-nick': { type: 'string' }, 'item-id': { type: 'string', once: true },
    'group-id': { type: 'string', once: true }, 'task-id': { type: 'string' }, 'find-buyer': { type: 'string' },
};

export const help = `xhs direct-plans — 买手 → 商品合作 → 定向计划 (read only)

  (no view option)       the plan groups, as the 商品合作 → 定向计划 list: --name <text> (a part of the name), --status ${Object.keys(STATUS_OPTIONS).join(' | ')}, --buyer-nick <text>, --item-id <id>
  --group-id <id>        one group: its header and every item with the commission (the page's 编辑 / 查看计划)
  --task-id <id>         the task a create / item write answered (status 2 done, 3 part done, 4 failed, 5 timed out; 0 / 1 still running)
  --find-buyer <text>    the 添加买手 box's search: a buyer's nickname or 小红书ID (lines for several) — how many buyers it finds; --raw shows them, with the user id a create needs
  --raw                  the buyers (nickname, avatar, fans, user id) and the invite code, and the rows as the platform sends them — THIRD-PARTY individuals — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(${GROUP_PAGE_SIZE}, as the page: it offers no other)`)}${PAGE_HELP}
Without --raw a group shows how many buyers it has, never who. A commission is shown in percent (the platform's percent_rate) with its basis points. The list filters are held to the rows where
a row can say it (the status exactly; the name, the item and the buyer's nickname only partly: the platform matches more than the rows show) and the result says what was and was not checked.
Exit codes: 0 read, 1 not complete / no answer, 2 usage, 77 login.
`;

const rowView = (g) => ({
    groupId: g.groupId, name: g.name, status: g.status, statusLabel: g.statusLabel, start: windowText(g.startTime), end: windowText(g.endTime), longTerm: g.longTerm,
    buyers: g.buyerCount, items: g.itemCount, itemsShown: g.itemsShown, ...(g.lockStatus !== null ? { lockStatus: g.lockStatus } : {}), createdByAgent: g.byAgent, hasInviteCode: g.inviteCode !== null,
});

const planView = (p) => ({
    planId: p.planId, itemId: p.itemId, itemName: p.itemName, ratePercent: p.percentRate ?? String(p.rateBp / 100), rateBasisPoints: p.rateBp, status: p.status, statusLabel: GROUP_STATUS_LABELS[p.status] ?? null,
    ...(p.lockStatus !== null ? { lockStatus: p.lockStatus } : {}), coupons: p.couponCount, hasSellingPoint: p.hasSellingPoint, hasContract: p.hasContract, buyable: p.buyable,
    ...(p.itemInfoMissing ? { productGone: true } : {}),
});

/** What the list's filters came to, held to the rows where a row can say it. */
export function groupFiltersChecked(rows, f) {
    const out = [];
    const wrong = (what, detail) => new XhsError('SCHEMA_MISMATCH', `the plan group list returned a row that does not satisfy ${what}; the platform did not apply that filter`, { hint: `${detail}. Nothing was returned.` });
    if (f.status !== undefined) {
        const e = filterEntry('status', String(f.status), `the row's status is ${f.status} (${GROUP_STATUS_LABELS[f.status]})`);
        for (const r of rows) {
            if (r.status !== f.status) throw wrong(`--status ${f.statusName}`, `status of the row is ${r.status}`);
            e.rows_checked += 1;
        }
        out.push(settleFilter(e, rows.length));
    }
    if (f.name !== undefined) {
        const needle = f.name.toLowerCase();
        const e = filterEntry('name', f.name, 'the row\'s name contains the text (the platform may match more than that)', 'partial');
        for (const r of rows) {
            if (r.name.toLowerCase().includes(needle)) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'the row\'s name does not contain the text (the platform matched something else)');
        }
        out.push(settleFilter(e, rows.length));
    }
    if (f.itemId !== undefined) {
        const e = filterEntry('item-id', f.itemId, 'the row lists the item among the items it shows (a row shows only some of its items)', 'partial');
        for (const r of rows) {
            if (r.itemsShown === null) unverifiedRow(e, 'field_missing', 'the row carries no item list');
            else if (r.itemsShown.some((i) => i.itemId === f.itemId)) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'the row shows only some of its items, and the item is not among them');
        }
        out.push(settleFilter(e, rows.length));
    }
    if (f.nick !== undefined) {
        const needle = f.nick.toLowerCase();
        const e = filterEntry('buyer-nick', f.nick, 'one of the row\'s buyers has a nickname that contains the text (the platform may also match the 小红书ID)', 'partial');
        for (const r of rows) {
            if (r.buyerNicks === null) unverifiedRow(e, 'field_missing', 'the row carries no buyer list');
            else if (r.buyerNicks.some((n) => n.toLowerCase().includes(needle))) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'no buyer\'s nickname of the row contains the text (the platform may have matched the 小红书ID)');
        }
        out.push(settleFilter(e, rows.length));
    }
    return out;
}

export async function run(opts, ctx) {
    const modes = ['group-id', 'task-id', 'find-buyer'].filter((m) => opts[m] !== undefined);
    if (modes.length > 1) throw usageError(`give one of --group-id, --task-id, --find-buyer (got ${modes.map((m) => `--${m}`).join(', ')})`);
    const listOptions = ['name', 'status', 'buyer-nick', 'item-id'].filter((m) => opts[m] !== undefined);
    if (modes.length === 1 && listOptions.length) throw usageError(`--${listOptions[0]} is a filter of the list; it would not be sent with --${modes[0]}`);
    const raw = Boolean(opts.raw);

    if (modes[0] === 'find-buyer') {
        const text = String(opts['find-buyer']).trim();
        if (text === '') throw usageError('请输入关键词进行搜索: --find-buyer needs a nickname or a 小红书ID');
        return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
            const out = await readPlatform(t, req(site, DIRECT_PATHS.buyerSearch, { body: buyerSearchBody(text) }), { timeoutMs, app: DIRECT_APP, refusals: [BUYER_SEARCH_REFUSAL] });
            const rows = out.refusal ? [] : readBuyerRows(out.data, '买手搜索');
            if (raw && rows.length) rawWarning(ctx, 'the buyers the search found — third-party individuals');
            const note = out.refusal ? 'the platform answered that it found no such buyer (code 50070001): wrong name, or the user has no 买手带货权限'
                : !raw && rows.length ? 'the buyers are third-party individuals: --raw shows them, with the user id a create needs' : undefined;
            return {
                result: {
                    site: site.id, view: 'find-buyer', matches: rows.length, ...(out.refusal ? { refusal: out.refusal } : {}), ...(note ? { note } : {}),
                    ...(raw ? { buyers: out.refusal ? [] : out.data } : { fields: [...new Set(rows.flatMap((r) => r.fields))].sort() }),
                },
                sensitive: raw && rows.length > 0,
            };
        });
    }

    if (modes[0] === 'task-id') {
        const taskId = String(opts['task-id']).trim();
        if (taskId === '') throw usageError('--task-id needs the task id a create or an item write answered');
        return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
            const read = (path, spec) => readPlatform(t, req(site, path, spec), { timeoutMs, app: DIRECT_APP });
            const task = readTask(await readTaskData(read, taskId));
            return { result: { site: site.id, view: 'task', taskId, ...(task.found ? { task } : { task: null, note: 'the platform answered no task for this id (data null)' }) } };
        });
    }

    if (modes[0] === 'group-id') {
        const groupId = String(opts['group-id']).trim();
        if (!isId(groupId)) throw usageError('--group-id is the plan group\'s id of 24 letters or digits');
        return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
            const read = (path, spec) => readPlatform(t, req(site, path, spec), { timeoutMs, app: DIRECT_APP });
            const header = await readHeader(read, groupId);
            if (!header.found) return { result: { site: site.id, view: 'group', groupId, group: null, note: 'the platform has no plan group of this id (a deleted group is not read either)' } };
            const plans = await readAllPlans(read, groupId);
            if (raw) rawWarning(ctx, 'the group\'s buyers (third-party individuals) and its invite code');
            return {
                result: {
                    site: site.id, view: 'group', group: rowView(header.group), itemCount: plans.filter((p) => p.status !== STATUS_DELETED).length,
                    items: plans.map(planView), problems: plans.flatMap((p) => p.problems),
                    ...(header.group.otherFields.length ? { otherFields: header.group.otherFields } : {}),
                    ...(raw ? { raw: { group: header.raw, buyerIds: header.group.buyerIds, inviteCode: header.group.inviteCode } } : { withheld: ['the buyers (ids, nicknames, avatars)', 'the invite code'] }),
                },
                sensitive: raw,
            };
        });
    }

    // the list
    let status;
    if (opts.status !== undefined) {
        if (!Object.hasOwn(STATUS_OPTIONS, opts.status)) throw usageError(`--status must be one of ${Object.keys(STATUS_OPTIONS).join(', ')}`);
        status = STATUS_OPTIONS[opts.status];
    }
    const text = (name) => {
        if (opts[name] === undefined) return undefined;
        const v = String(opts[name]).trim();
        if (v === '') throw usageError(`--${name} needs a text`);
        return v;
    };
    const filters = { name: text('name'), nick: text('buyer-nick'), itemId: text('item-id'), status };
    if (filters.itemId !== undefined && !isId(filters.itemId)) throw usageError('--item-id is an item id of 24 letters or digits');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: GROUP_PAGE_SIZE, maxSize: GROUP_PAGE_SIZE });
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const rawRows = [];
        const other = new Set();
        const r = await readPages({
            name: '定向计划列表', pageSize, maxPages, rowKey: (row) => row.groupId,
            readPage: async (page) => {
                const data = (await readPlatform(t, req(site, DIRECT_PATHS.groupList, { query: groupListQuery({ ...filters, page, limit: pageSize }) }), { timeoutMs, app: DIRECT_APP })).data;
                const l = readGroupList(data);
                rawRows.push(...l.rawRows);
                for (const f of l.otherFields) other.add(f);
                return { list: l.rows, total: l.total };
            },
        });
        noteIncomplete(ctx, '定向计划', r);
        const checked = groupFiltersChecked(r.rows, { ...filters, statusName: opts.status });
        if (raw && r.rows.length) rawWarning(ctx, 'the plan groups as the platform sends them — they carry the buyers (third-party individuals) and the invite codes');
        return {
            result: {
                site: site.id, view: 'list', total: r.total, read: r.read, complete: r.complete, problems: r.problems,
                filters: Object.fromEntries(Object.entries({ name: filters.name, status: opts.status, 'buyer-nick': filters.nick, 'item-id': filters.itemId }).filter(([, v]) => v !== undefined)),
                filtersChecked: checked, groups: raw ? rawRows : r.rows.map(rowView),
                ...(other.size ? { otherFields: [...other].sort() } : {}),
                ...(raw ? {} : { withheld: ['the buyers (ids, nicknames, avatars)', 'the invite codes'] }),
            },
            sensitive: raw && r.rows.length > 0,
        };
    });
}
