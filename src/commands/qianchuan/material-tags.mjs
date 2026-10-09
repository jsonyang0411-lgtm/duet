// `qianchuan material-tags`: the account's 素材标签 library — the tags materials can be marked with (QC-10).
//
// Same request the 素材库 pages send for their tag filters (captured 2026-09-28, four times): GET /ad/api/tool/v1/tag-library/get-material-tags
// with page=1, pageSize=100, orderBy=2 and the account; the page's signature parameter and app headers are not sent. orderBy=2 is what the
// pages send for a descending sort (index~19.38bc54e1.js: `orderBy:"desc"===…?2:1`, on the 标签管理 page and on the 素材库 list), but THIS request
// carries no sort field (the 素材库 list request adds `field:createTime` next to it; the tag request does not), so what the rows are ordered
// by is the platform's own and is not claimed here — in particular not "newest first". The
// 标签管理 page reads the same endpoint with pageSize 20 and, in its search box, a tagName it adds (front-end code, not captured: this command
// does not send it).
//
// Answer contract (seen, four identical answers — all of them EMPTY): { data: { tags: [], total: "0" }, status_code, message }. The account's
// tag library was empty then, so no row had been seen: rows are returned exactly as the platform sends them. Since 2026-10-01 a tag row has been read on the real account (the second acceptance batch's library
// held one test tag; the tag delete found it by its `tagName` and sent the `tagId` of that row, and the platform acted on it; the other fields of a row were not recorded). What the front-end code reads from a row
// is `tagId` (the manager page's table id and the value of a delete request's tagIDs) and `tagName` (the value and label of the filter
// dropdown on the 素材库 pages, index~19.38bc54e1.js @11104 and @18268); the type of `tagId` was not recorded. The 标签管理 page disables its
// 「添加」 button when the total reaches 500 (index~19 @18471) — what the page enforces, not proof of what the platform holds. An empty result
// means "this account, this page size, answered no tags".
//
// Units and enumerations: none. Not recorded: the type of `tagId` and the other fields of a real row. The HTTP form has not been sampled.

import { LIST_HELP, LIST_OPTIONS, listOptions, objectField, readJson, readList, rowsField, totalField } from '../../read.mjs';
import { LIST_OUTPUT } from '../../list-output.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';

export const PATH = '/ad/api/tool/v1/tag-library/get-material-tags';
/** The page reads 100 at a time (the captured request); a larger page has not been seen answered. */
export const MAX_PAGE_SIZE = 100;
/** The size at which the 标签管理 page disables its 「添加」 button (front-end code; not a claim about the platform's own limit). */
export const LIBRARY_LIMIT = 500;

export const options = { ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan material-tags — the account's 素材标签 library (read only)

${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

${MAX_PAGE_SIZE} a page by default, orderBy=2 as the page sends it (the 标签管理 page maps orderBy 2 to descending) and no sort field, so the order of the rows is
the platform's own and is not claimed. total is the platform's count. The 标签管理 page disables 「添加」 once the total reaches ${LIBRARY_LIMIT}
(addDisabledAt in the result; that is what the page enforces, not a claim about the platform's own limit).
An empty library was captured (2026-09-28); on 2026-10-01 a library holding one test tag was read on the real account (the tag delete found it by tagName and sent the row's tagId, and the platform acted on it).
Rows are the platform's own; the type of tagId and the other fields were not recorded (the page reads tagId and tagName from them). The HTTP form has not been sampled.
`;

/** One answer's tags and total, checked against the contract above. */
export function tagPage(json, what) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'tags', what);
    list.forEach((r, i) => {
        if (r === null || typeof r !== 'object' || Array.isArray(r)) throw mismatch(what, `tags row ${i} is not an object`);
        if (Object.keys(r).length === 0) throw mismatch(what, `tags row ${i} is an empty object (an empty shape is not a tag, and not "no tags")`);
    });
    return { list, total: totalField(data, 'total', what) };
}

/**
 * Every tag of the library through readList (numbered pages, the platform's total), at most `maxPages` pages of `pageSize`. Rows as sent.
 * @returns {Promise<{total: number|null, returned: number, complete: boolean, pages: number, rows: object[]}>}
 */
export async function readTagRows(t, account, { pageSize = MAX_PAGE_SIZE, maxPages = 10, limit = null, [LIST_OUTPUT]: output = null } = {}) {
    const site = SITES.qianchuan;
    return readList({
        name: '千川素材标签', pageSize, limit, maxPages, firstPage: 1, [LIST_OUTPUT]: output,
        readPage: async (page, size) => {
            const what = `素材标签 page ${page}`;
            const request = buildRequest({ site, path: PATH, query: { page: String(page), pageSize: String(size), orderBy: '2', ...accountQuery(account) } });
            const answer = tagPage(await readJson(t, site, request, { what }), what);
            return { list: answer.list, total: answer.total };
        },
    });
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const paging = listOptions(opts, { defaultPageSize: MAX_PAGE_SIZE, maxPageSize: MAX_PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const list = await readTagRows(t, account, paging);
        return { result: { site: site.id, command: 'material-tags', addDisabledAt: LIBRARY_LIMIT, ...list } };
    } finally {
        t.close();
    }
}
