// `buyin crm-followers`: the shop's followers (跟进人) that a creator of the 达人库 can be assigned to — BY-12 (read only; the ids that `coop-crm-author-follower` takes).
//
// The request is the one the 批量变更跟进人 dialog of 我的达人库 (/dashboard/daren-manager/list, page "daren-manager") makes: GET /alliance_crm_api/pc/follower/list?page&page_size=50 (pages counted
// from 1, 50 to a page; the page's search box adds a `name` filter, which is not offered here). It is grade B: read from the page's own code, NEVER captured on the wire — the capture of the
// 达人库 page did not open the dialog. 百应 signs its requests in the page; the HTTP form was not verified.
// CITE 8867_06981e1ad9.js @200849 CrmApi.MGetFollower({page:L.current,name:e,page_size:50}));(null==t?void 0:t.data)&&(O(e=>{var n;return M(e.concat((null===(n=t.data)||void 0===n?void 0:n.followers)||[]),"id")}),L.current=(null===(n=t.data)||void 0===n?void 0:n.page)+1,k(!!t.data.has_more)),S(!1)}}),function(e){return n.apply(this,
// CITE 8867_06981e1ad9.js @202795 title:"\u8DDF\u8FDB\u4EBA (\u5171".concat(null!==(y=null==E?void 0:E.length)&&void 0!==y?y:0,"\u4EBA)"),dataIndex:"name"},{title:"\u5C97\u4F4D\u540D\u79F0",dataIndex:"job_title"}],F=D.map(e=>e.id);ret
//
// Answer contract (from the page's code, unseen): { st, code, msg, data: { followers: [{ id, name, job_title }], page, has_more } } — the page reads data.followers, data.page (its next request is
// page + 1) and data.has_more. So: data.followers must be a list of objects with an id (a text of digits, or an exact number) and a name (a text) and, when present, a job_title text; no id
// twice; data.page the page that was asked for; data.has_more true or false. Anything else is SCHEMA_MISMATCH. The answer has no total, so `total` is null and `complete` is true only when
// the last answer said has_more false. The followers' NAMES are staff members' names: they are only shown with --names (and in --raw); the default rows are { id, jobTitle }.

import { LIST_OPTIONS, readJson } from '../../read.mjs';
import { LIST_OUTPUT, LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { readHasMorePages } from './authors-common.mjs';
import { FOLLOWER_MAX_PAGES, FOLLOWER_PAGE_SIZE, followerListRequest, followerPage } from './coop-crm-author-common.mjs';

export const options = { limit: LIST_OPTIONS.limit, 'max-pages': LIST_OPTIONS['max-pages'], raw: { type: 'boolean' }, ...LIST_OUTPUT_OPTIONS, names: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin crm-followers — the shop's followers for the 达人库 (read only)

  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default ${FOLLOWER_MAX_PAGES}; ${FOLLOWER_PAGE_SIZE} rows a request: what the page sends)
  --names              also show each follower's name (a staff member's name: hidden by default)
  --raw                keep every field the platform returned instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The follower list of the 批量变更跟进人 dialog, in the platform's order: rows { id, jobTitle } (+ name with --names) — the ids are what coop-crm-author-follower takes. The answer has no total, so
total is null and complete is true only when the platform said there is no more (has_more false). An empty result means "the platform answered no followers". Not verified: the answer's real
shape (it was never captured; the page's own reading is used), other pages of it, the name filter and the HTTP form (百应 refuses most requests without the page signature).
`;

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const maxPages = positiveInt(opts, 'max-pages', FOLLOWER_MAX_PAGES);
    if (opts.raw && opts.names) throw usageError('--raw already shows the names: do not combine it with --names');
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readHasMorePages({
            name: '达人库跟进人', pageSize: FOLLOWER_PAGE_SIZE, limit, maxPages: limit ? Math.min(maxPages, Math.ceil(limit / FOLLOWER_PAGE_SIZE)) : maxPages, firstPage: 1,
            [LIST_OUTPUT]: opts[LIST_OUTPUT],
            readPage: async (page) => {
                const what = `达人库跟进人 page ${page}`;
                const answer = followerPage(await readJson(t, site, followerListRequest(page), { what }), what, { page });
                return { list: answer.rows, hasMore: answer.hasMore, total: null };
            },
            rowKey: (r) => r.id,
            project: (r) => (opts.raw ? r.raw : { id: r.id, jobTitle: r.jobTitle, ...(opts.names ? { name: r.name } : {}) }),
        });
        return { result: { site: site.id, command: 'crm-followers', ...list } };
    } finally {
        t.close();
    }
}
