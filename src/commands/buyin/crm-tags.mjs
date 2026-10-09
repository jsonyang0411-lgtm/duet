// `buyin crm-tags`: the shop's tags in the 达人库 — BY-12 (read only; the ids that `coop-crm-tag-rename` and `coop-crm-tag-delete` take).
//
// The request is the one the 标签管理 drawer of 我的达人库 (/dashboard/daren-manager/list, page "daren-manager") makes, captured 2026-09-28: GET /alliance_crm_api/pc/tag/query?page=1&page_size=200 (the
// tag limit is 200, so one page holds every tag; the page also has an optional name filter, which is not offered here). 百应 signs it in the page; the HTTP form was not verified.
//
// Answer contract: the empty answer was captured ({ st: 0, code: 0, msg: "", data: { has_more: false, total: 0 } }, no `tags` key at all); a non-empty answer's rows are known only from the page's code,
// which reads `data.tags` and, of each row, `id` and `name`. So: data.has_more must be true or false, data.total a count, `tags` (when present) a list of objects with an id (a text of digits, or a
// number that is exact) and a name (text), no id twice, no more rows than the total; `tags` missing is the empty list, and only with a total of 0. Anything else is SCHEMA_MISMATCH. The tags' names are
// the labels the shop's staff typed; they are shown as they are (a tag name is at most 10 characters). No creator is shown here: which creators carry a tag is not in this answer.

import { readTagList } from './coop-crm-common.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const options = { ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin crm-tags — the shop's tags in the 达人库 (read only)

  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The tag list of the 标签管理 drawer, in the platform's order: tags [{ id, name }], total (the platform's count), hasMore. The ids are what coop-crm-tag-rename and coop-crm-tag-delete take. One page of
200 (the tag limit) is read, like the page; hasMore true means the list is not complete. An empty result means "the platform answered no tags" (its total says 0). Not shown: which creators carry a tag
(not in this answer). The HTTP form was not verified (百应 refuses most requests without the page signature).
`;

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readTagList(t, '达人库标签');
        return { result: { site: site.id, command: 'crm-tags', total: list.total, hasMore: list.hasMore, complete: list.complete, count: list.rows.length, tags: list.rows.map((r) => ({ id: r.id, name: r.name })) } };
    } finally {
        t.close();
    }
}
