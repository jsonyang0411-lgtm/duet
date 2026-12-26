// `share-gift`: the 晒单有礼 activities (review/v2/activity_list) as the share/list page lists them. Read only.
//
// The page (frontend `ark-app-promotion`) passes the seller id it holds in the request; this command reads it from
// seller/info/v2 as the page's own state does, uses it as that one parameter and keeps nothing else of that answer (it carries
// contact details). The id is never printed. The checked account has no activity: only the EMPTY answer
// ({total: 0, activity_list: []}) has been seen, so rows are returned as sent. The page counts from 0.

import { XhsError } from '../errors.mjs';
import { TOOL_APPS, TOOL_PATHS, shareQuery } from '../ark/promotion-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS };

export const help = `xhs share-gift — the 晒单有礼 activities (review/v2/activity_list), read only

${PAGING_HELP}${PAGE_HELP}
Only an empty result has been seen (the checked account has none): rows are returned as sent. The seller id the request needs is
read from seller/info/v2 and never printed.
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: TOOL_APPS.share });
        const seller = (await read(TOOL_PATHS.sellerInfo)).data;
        const sellerId = seller?.seller_id;
        if (typeof sellerId !== 'string' || sellerId === '') {
            throw new XhsError('SCHEMA_MISMATCH', 'seller/info/v2 answered without a seller_id, which the share list needs; nothing was returned', { hint: 'The response shape may have changed.' });
        }
        const r = await readPages({
            name: 'share activities', pageSize, maxPages,
            readPage: async (page) => {
                const data = (await read(TOOL_PATHS.shareActivities, { query: shareQuery({ sellerId, page, pageSize }) })).data;
                return { list: listField(data, 'activity_list', 'share activities'), total: data.total };
            },
        });
        noteIncomplete(ctx, 'share activities', r);
        return { result: { site: site.id, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, activities: r.rows } };
    });
}
