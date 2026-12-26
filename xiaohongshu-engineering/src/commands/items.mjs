// `items`: the 商品管理 list (search_item_v2). Read only.

import { CARD_TYPE, CARD_TYPE_LABEL, ITEM_APP, ITEM_FIELDS, ITEM_PATHS, pickFields, searchItemsBody, withNotesFilter } from '../ark/items.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, tab: { type: 'string' }, keyword: { type: 'string' }, channel: { type: 'boolean' }, 'with-notes': { type: 'boolean' }, raw: { type: 'boolean' } };

export const help = `xhs items — the 商品管理 list (read only, one request per page)

  --tab <t>            ${Object.keys(CARD_TYPE).map((k) => `${k} (${CARD_TYPE_LABEL[k]})`).join(' | ')}; default all
  --keyword <text>     search words, as the list page's search box
  --channel            list 渠道商品 (is_channel) instead of the default self-listed items
  --with-notes         only the items that have published notes (the list's 商品笔记 column, product_note_num > 0): the 全域推广 of goods needs a note for
                       every product it promotes. Applied to the rows read (the list has no filter for it): add --all to cover the whole list
${PAGING_HELP}  --raw                every field of each row, as the platform sends it — rows carry the seller's id and a share token, so the result is marked sensitive (--out is written 0600)
${PAGE_HELP}
Prices are in 分 as the platform sends them. Use "item --item-id" to read given items and their SKUs. Each row carries product_note_num / product_note_ids / order_note_num
(published notes of the item, and of its orders).
`;

export async function run(opts, ctx) {
    const { pageSize, maxPages } = pagingOptions(opts);
    const tab = opts.tab ?? 'all';
    const channel = Boolean(opts.channel);
    searchItemsBody({ tab, channel }); // validate before touching the browser
    ctx.note(`reading up to ${maxPages} page(s) of the 商品 list (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: 'items', pageSize, maxPages, rowKey: (row) => row?.item_id,
            readPage: async (pageNo) => {
                const body = searchItemsBody({ tab, channel, keyword: opts.keyword, pageNo, pageSize });
                const data = (await readPlatform(t, req(site, ITEM_PATHS.list, { body }), { timeoutMs, app: ITEM_APP })).data;
                return { list: listField(data, 'items', 'items'), total: data.total };
            },
        });
        noteIncomplete(ctx, 'items', r);
        if (opts.raw && r.rows.length) rawWarning(ctx, 'the seller\'s id and a share token on each row');
        const notes = opts['with-notes'] ? withNotesFilter(r.rows) : null;
        const shown = notes ? notes.matched : r.rows;
        if (notes && !r.complete) ctx.note('--with-notes is applied to the rows read, and the read is not complete: add --all to cover the whole list');
        return {
            sensitive: Boolean(opts.raw) && r.rows.length > 0,
            result: {
                site: site.id, tab, channel, keyword: opts.keyword ?? null, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
                ...(notes ? { withNotes: { rule: 'product_note_num > 0 (the list row\'s published-note count)', rowsRead: r.rows.length, matched: notes.matched.length, withoutNotes: notes.withoutNotes, unknown: notes.unknown, complete: r.complete } } : {}),
                items: opts.raw ? shown : shown.map((row) => pickFields(row, ITEM_FIELDS)),
            },
        };
    });
}
