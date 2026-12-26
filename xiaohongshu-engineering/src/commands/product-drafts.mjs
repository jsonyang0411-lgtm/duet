// `product-drafts`: 商品 / 商品管理 / 草稿箱 — the drafts of the 发布商品 form the seller has saved (frontend itemark, src/ark/product-drafts.mjs). Read only: the list with the
// page's filters (keyword, created and updated windows, category) and sort. Nothing is created, saved or deleted here (`product-draft` does that, for drafts it made itself).
//
// A draft's name is the seller's own product text: the default output gives each draft's id, state, type and times, and the name only of a draft whose name starts with xhs-test
// (the ones `product-draft` makes). --raw returns the platform's rows (names and image links) and is flagged sensitive.

import {
    DRAFT_APP, DRAFT_PAGE_SIZES, DRAFT_PATHS, DRAFT_SORT_FIELDS, DRAFT_UNITS, TEST_PREFIX, checkDraftRows, draftFilters, listBody, publicRow, readDraftList,
} from '../ark/product-drafts.mjs';
import { XhsError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' },
    keyword: { type: 'string' }, 'created-from': { type: 'string' }, 'created-to': { type: 'string' }, 'updated-from': { type: 'string' }, 'updated-to': { type: 'string' },
    category: { type: 'list' }, sort: { type: 'string' },
};

export const help = `xhs product-drafts — the 商品管理 → 草稿箱 list (read only, one request per page)

  --keyword <text>          商品名称 (the draft's name)
  --created-from <day>      创建时间 from this day, YYYY-MM-DD (Beijing; either end may be left out)
  --created-to <day>        创建时间 to the end of this day
  --updated-from <day>      修改时间 from this day         --updated-to <day>   修改时间 to the end of this day
  --category <depth:id>     商品类目: the selected category's level in the tree (1 = top level … 5) and its id; repeatable or comma-separated
  --sort <field:order>      ${Object.keys(DRAFT_SORT_FIELDS).map((k) => `${k}:asc | ${k}:desc`).join(' | ')} (the two sortable columns)
${PAGING_HELP}                            page sizes are the page's: ${DRAFT_PAGE_SIZES.join(', ')} (default 20)
  --raw                     the platform's rows as sent (draft names and image links — sensitive)
${PAGE_HELP}
By default a draft is its id, status, type (single | union) and times; its name is printed only when it starts with "${TEST_PREFIX}" (a draft of \`product-draft\`).
Times are ms since the epoch with the Beijing wall-clock text next to them. The list shows no category: --category is sent as the page sends it and cannot be checked on the rows.
result.filtersChecked says, per filter, how many rows it was checked on and what could not be checked (an empty box checks nothing).
Creating, saving and deleting a draft is \`xhs product-draft\` (only for drafts named "${TEST_PREFIX}…").
`;

/**
 * Read the draft list page by page under the filters. `read(body)` sends one list request and answers { data }. Returns { total, rows, pages, complete, stop, problems, answer }.
 * Shared with `product-draft`, which reads the list before and after a write.
 */
export async function readDraftPages({ read, f, pageSize, maxPages, name = 'drafts' }) {
    const answer = { listOmitted: false, otherFields: new Set(), draftIds: null };
    const r = await readPages({
        name, pageSize, maxPages, rowKey: (row) => String(row.id),
        readPage: async (pageNo) => {
            const x = readDraftList((await read(listBody(f, { pageNo, pageSize }))).data);
            if (x.rows.length > pageSize) {
                throw new XhsError('SCHEMA_MISMATCH', `page ${pageNo} of the draft list has ${x.rows.length} rows; ${pageSize} were asked for`, { hint: 'The platform did not honour pageSize. Nothing was returned.' });
            }
            if (x.listOmitted) answer.listOmitted = true;
            x.otherFields.forEach((k) => answer.otherFields.add(k));
            if (x.draftIds !== null) answer.draftIds = [...(answer.draftIds ?? []), ...x.draftIds];
            return { list: x.rows, total: x.total };
        },
    });
    return { ...r, answer: { ...answer, otherFields: [...answer.otherFields].sort() } };
}

export async function run(opts, ctx) {
    const f = draftFilters({ ...opts, category: listOption(opts.category) });
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 20, maxSize: Math.max(...DRAFT_PAGE_SIZES) });
    listBody(f, { pageSize });       // validate the filters and the page size before the browser is touched
    ctx.note(`reading up to ${maxPages} page(s) of the 草稿箱 list (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readDraftPages({
            f, pageSize, maxPages, name: 'product drafts',
            read: (body) => readPlatform(t, req(site, DRAFT_PATHS.list, { body }), { timeoutMs, app: DRAFT_APP }),
        });
        noteIncomplete(ctx, 'product-drafts', r);
        const filtersChecked = checkDraftRows(r.rows, f);
        const ids = new Set(r.rows.map((x) => String(x.id)));
        const idList = r.answer.draftIds === null ? null : {
            count: r.answer.draftIds.length,
            sameAsRows: r.rows.length === 0 ? null : r.answer.draftIds.length === ids.size && r.answer.draftIds.every((x) => ids.has(String(x))),
            note: 'the answer\'s draftIds: a field the page does not read; what it lists (this page, or every match) is not established',
        };
        const result = {
            site: site.id,
            filters: {
                keyword: f.keyword, createdFrom: f.createdFrom, createdTo: f.createdTo, updatedFrom: f.updatedFrom, updatedTo: f.updatedTo,
                categories: f.categories.map((c) => `${c.depth}:${c.id}`), sort: f.sort ? `${f.sort.field}:${f.sort.order}` : null, pageSize,
            },
            filtersChecked,
            total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
            answer: { listOmitted: r.answer.listOmitted, otherFields: r.answer.otherFields, draftIds: idList },
            units: DRAFT_UNITS,
            testDrafts: r.rows.filter((x) => typeof x.name === 'string' && x.name.startsWith(TEST_PREFIX)).length,
            drafts: opts.raw ? r.rows.map((x) => x._raw) : r.rows.map(publicRow),
        };
        if (r.rows.length === 0) {
            result.notes = ['no draft is listed: the row structure is the page code\'s (id, name, image, productUnionType, status, createTime, updateTime) and has not been seen on this account'];
        }
        if (opts.raw) rawWarning(ctx, 'the names and image links of the seller\'s drafts');
        return { result, sensitive: Boolean(opts.raw) };
    });
}
