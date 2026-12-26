// `channel-items`: 商品管理 → 渠道商品, read only — the list of channel items, the 创建渠道品 main-item picker, one channel item read from its own publish_render, and a main item's channel
// view (what a create from it would be held to). Nothing is created, changed, deleted or synced: the guarded reads only (src/ark/channel-item.mjs; frontend itemark, XYS).
//
//   * the list is the 商品管理 list with is_channel true (any transport: the items command reads the same endpoint over HTTP);
//   * --pick is the drawer "请选择要创建渠道品的主商品" (src/ark/channel-picker.mjs): the same endpoint asked as the drawer asks it, any transport;
//   * --item-id and --main-item read publish_render, which the platform answers only with the page's own signature (HTTP 406 without it), so those two take the page transport only.
//
// The prices of the render are 分 (the same unit as the list); the 元 beside them is the same number written the page's way. A title is the seller's own product text and is shown to the
// operator, as the items command does; it is not copied into the repository (tests use invented ones).

import { usageError } from '../errors.mjs';
import {
    CHANNEL_APP, checkChannelItem, fenToYuan, isId, pageGates, priceLimits, shortTitleRule, titleRule, unsupportedShapes,
} from '../ark/channel-item.mjs';
import { CARD_TYPE, CARD_TYPE_LABEL, ITEM_APP, ITEM_FIELDS, ITEM_PATHS, pickFields, searchItemsBody } from '../ark/items.mjs';
import { readChannelRows } from '../ark/channel-copy.mjs';
import { SALES30_DEFINITION, pickerBody, pickerFilters, pickerView, readPickerRows } from '../ark/channel-picker.mjs';
import { listFilters } from '../ark/channel-list.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listField, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';
import { AUDIT_LABEL as AUDIT, childrenOf, deleteLimitProblem, listRows, readChannelList, readListRow, readRenderOf, requireRenderTransport } from './channel-item-reads.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, raw: { type: 'boolean' }, tab: { type: 'string' }, keyword: { type: 'string' }, pick: { type: 'boolean' }, 'item-id': { type: 'string', once: true }, 'main-item': { type: 'string', once: true } };

export const help = `xhs channel-items — 商品管理 → 渠道商品 (read only)

  (no view option)      the channel items, as the list's 渠道商品 view: --tab ${Object.keys(CARD_TYPE).join(' | ')} (default all), --keyword <text>; each row names its main item (orig_item_id)
  --pick                the 创建渠道品 main-item picker (the drawer "请选择要创建渠道品的主商品"): the account's main items (not channel items), newest first, with the drawer's columns — 已建渠道品数量,
                        主商品售价, 库存, 近30天销量 — and --keyword (its search box: 商品名称 / 商品ID / 商品货号; each row is checked for the text, the rest are listed as unchecked). It lists items:
                        "xhs channel-items --main-item <id>" says what the create page would do with one, "xhs channel-item --action create --main-item <id>" is its 去创建
  --item-id <id>        one channel item read from its own publish_render: title, 导购短标题, which fields are customised (channelItemCustomFields: a field not in it follows the main item),
                        the main item, every SKU (售价, 开售, stock), the audit state, and whether this tool can edit it
  --main-item <id>      a main item's channel view: its channel items, whether the create page would let a new one be made (the page's own gates, in its words), whether this tool builds that
                        item (the shapes no real page body was checked for are refused, not guessed), the rules of the three adjustable fields and the SKU price table
  --raw                 (list, --pick) every field of each row, as the platform sends it — rows carry the seller's id and a share token, so the result is marked sensitive (--out is written 0600)
${PAGING_HELP}${PAGE_HELP}
Prices are in 分 as the platform sends them, with the 元 beside them. --item-id and --main-item read publish_render, which the platform answers only with the page's signature: the page
transport only (HTTP 406 otherwise); the plain list and --pick also read over HTTP. A create or an edit is "xhs channel-item".
A list that is not read completely says so — "complete": false and a stderr [INCOMPLETE] line — and still exits 0: read the result's problems before relying on it. --tab and --keyword are
reported in "filtersChecked": the platform ignores a filter it does not understand, so each says how many rows it could be checked on (the tab by the page's own label, the keyword by the
text the row shows, the order by create_time) and the rows it could not be checked on are listed, not dropped.
Exit codes: 0 read (also a list that is not complete), 1 no answer, 2 usage, 77 login.
`;

const TOKEN_OF = Object.freeze({ title: 'TITLE', shortTitle: 'SHORT_TITLE', price: 'PRICE' });

/** Which fields of a channel item follow the main item and which are the seller's own: the page's reading of channelItemCustomFields (a field is customised when its first token is in it). */
export function followingOf(customFields) {
    if (customFields === null) return null;
    const own = (field) => customFields.includes(TOKEN_OF[field]);
    return { title: own('title') ? 'customised' : 'follows the main item', shortTitle: own('shortTitle') ? 'customised' : 'follows the main item', price: own('price') ? 'customised' : 'follows the main item' };
}

const skuView = (s) => ({
    skuId: s.skuId, ...(s.origSkuId ? { mainSkuId: s.origSkuId } : {}), price: s.price, priceYuan: fenToYuan(s.price), originalPrice: s.originalPrice, available: s.available, buyable: s.buyable, stock: s.stock, mainStock: s.mainStock,
    ...(s.lockFields.length ? { lockFields: s.lockFields } : {}),
});

/** A main item has no customised fields (the list is a channel item's), so they are shown for a channel item only. */
const itemView = (read, { custom = true } = {}) => ({
    itemId: read.itemId, mainItemId: read.origItemId, isChannel: read.isChannel, title: read.title, shortTitle: read.shortTitle,
    ...(custom ? { customFields: read.customFields, following: followingOf(read.customFields) } : {}),
    stockType: read.stockType, imageCount: read.imageCount, descriptionImageCount: read.descriptionImageCount, skus: read.skus.map(skuView),
});

const rowFacts = (row) => (row === null ? { listed: false } : {
    listed: true, ...pickFields(row, ['check_status', 'item_audit_status', 'buyable', 'item_freeze', 'deleted', 'sku_count', 'on_shelf_sku_count', 'min_price', 'max_price', 'create_time', 'update_time']),
    ...(AUDIT[row.check_status] ? { auditStatus: AUDIT[row.check_status] } : {}),
});

export async function run(opts, ctx) {
    const itemId = opts['item-id'];
    const mainItem = opts['main-item'];
    if (itemId !== undefined && mainItem !== undefined) throw usageError('--item-id and --main-item are two views: give one');
    if (itemId !== undefined && !isId(String(itemId))) throw usageError('--item-id is the channel item\'s id of 24 letters or digits');
    if (mainItem !== undefined && !isId(String(mainItem))) throw usageError('--main-item is the main item\'s id of 24 letters or digits');
    if ((itemId !== undefined || mainItem !== undefined) && (opts.tab !== undefined || opts.keyword !== undefined || opts.raw)) throw usageError('--tab, --keyword and --raw belong to the list view');
    if (opts.pick && (itemId !== undefined || mainItem !== undefined)) throw usageError('--pick is a view of its own: give it without --item-id or --main-item');
    if (opts.pick && opts.tab !== undefined) throw usageError('--tab belongs to the channel item list: the main-item picker has no tabs');

    if (itemId !== undefined) {
        requireRenderTransport(opts, ctx, 'channel-items --item-id');
        ctx.note('reading one channel item\'s publish_render, its list row and the main item\'s eligibility (read only)');
        return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
            const read = (path, spec = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: CHANNEL_APP });
            const { render, read: cur } = await readRenderOf(read, itemId);
            const gate = checkChannelItem(cur, itemId);
            const row = await readListRow(read, itemId, true);
            return {
                result: {
                    site: site.id, view: 'item', ...itemView(cur), list: rowFacts(row),
                    edit: { blocked: gate.blocked, unsupported: [...gate.unsupported, ...unsupportedShapes(render)], titleRule: ruleView(titleRule(render)), shortTitleRule: ruleView(shortTitleRule(render)), price: limitsView(priceLimits(render)) },
                    units: 'prices are 分 as the platform sends them (priceYuan is the same number in 元); a title counts every non-Latin-1 character as 2',
                },
            };
        });
    }

    if (mainItem !== undefined) {
        requireRenderTransport(opts, ctx, 'channel-items --main-item');
        ctx.note('reading the main item\'s channel-create publish_render and the channel item list (read only)');
        return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
            const read = (path, spec = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: CHANNEL_APP });
            const { render, read: main } = await readRenderOf(read, mainItem, { create: true });
            const blocked = pageGates(render, mainItem);
            const unsupported = unsupportedShapes(render);
            const limit = await deleteLimitProblem(read, main.skus.length);
            if (limit) unsupported.push(limit);
            const list = await readChannelList(read);
            const children = childrenOf(list, mainItem);
            return {
                result: {
                    site: site.id, view: 'main-item', mainItemId: mainItem,
                    main: itemView(main, { custom: false }),
                    channelItems: children.map((c) => c.itemId), channelItemsDeleted: list.rows.filter((c) => c.orig === mainItem && c.deleted).length,
                    create: { pageAllows: blocked.length === 0, blocked, toolBuilds: blocked.length === 0 && unsupported.length === 0, unsupported },
                    rules: { title: ruleView(titleRule(render)), shortTitle: ruleView(shortTitleRule(render)), price: limitsView(priceLimits(render)) },
                    units: 'prices are 分 as the platform sends them (priceYuan is the same number in 元); a title counts every non-Latin-1 character as 2',
                },
            };
        });
    }

    if (opts.pick) {
        const { pageSize, maxPages } = pagingOptions(opts);
        pickerBody({ keyword: opts.keyword, pageSize });   // the body is built before the browser is touched
        ctx.note(`reading up to ${maxPages} page(s) of the 创建渠道品 main-item picker (read only)`);
        return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
            const r = await readPages({
                name: 'main-item picker', pageSize, maxPages, rowKey: (row) => row?.item_id,
                readPage: async (pageNo) => {
                    const data = (await readPlatform(t, req(site, ITEM_PATHS.list, { body: pickerBody({ keyword: opts.keyword, pageNo, pageSize }) }), { timeoutMs, app: ITEM_APP })).data;
                    return { list: listField(data, 'items', 'the main-item picker list'), total: data.total };
                },
            });
            const rows = readPickerRows(r.rows);   // every row is a main item with the drawer's columns, or the answer changed
            noteIncomplete(ctx, 'main-item picker', r);
            if (opts.raw && r.rows.length) rawWarning(ctx, 'the seller\'s id and a share token on each row');
            return {
                sensitive: Boolean(opts.raw) && r.rows.length > 0,
                result: {
                    site: site.id, view: 'pick', keyword: opts.keyword ?? null, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
                    filtersChecked: pickerFilters(r.rows, opts.keyword),
                    items: opts.raw ? r.rows : rows.map(pickerView),
                    semantics: {
                        channelItemCount: 'channelInfo.itemCount of the row; a row without channelInfo has no channel items (the page reads it as 0)',
                        sales30: `近30天销量 = sale_qty_info.sale_qty30 (salesTotal = acc_sale_qty, salesAsOf = sale_qty_update_time). The page's own definition: ${SALES30_DEFINITION}`,
                    },
                    units: 'prices are 分 as the platform sends them (…Yuan is the same number in 元); stock is the item\'s total_stock; times are milliseconds since the epoch',
                },
            };
        });
    }

    // the list
    const { pageSize, maxPages } = pagingOptions(opts);
    const tab = opts.tab ?? 'all';
    searchItemsBody({ tab, channel: true });   // validate before touching the browser
    ctx.note(`reading up to ${maxPages} page(s) of the 渠道商品 list (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const r = await readPages({
            name: 'channel items', pageSize, maxPages, rowKey: (row) => row?.item_id,
            readPage: async (pageNo) => {
                const data = (await readPlatform(t, req(site, ITEM_PATHS.list, { body: searchItemsBody({ tab, channel: true, keyword: opts.keyword, pageNo, pageSize }) }), { timeoutMs, app: ITEM_APP })).data;
                return { list: listRows(data, 'the channel item list'), total: data.total };
            },
        });
        const channelRows = readChannelRows(r.rows);   // every row says it is a channel item, or the filter was not applied
        noteIncomplete(ctx, 'channel items', r);
        if (opts.raw && r.rows.length) rawWarning(ctx, 'the seller\'s id and a share token on each row');
        return {
            sensitive: Boolean(opts.raw) && r.rows.length > 0,
            result: {
                site: site.id, view: 'list', tab, keyword: opts.keyword ?? null, total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
                filtersChecked: listFilters(r.rows, { tab, keyword: opts.keyword }),
                items: opts.raw ? r.rows : r.rows.map((row, i) => ({ ...pickFields(row, ITEM_FIELDS), mainItemId: channelRows[i].orig, ...(AUDIT[row.check_status] ? { auditStatus: AUDIT[row.check_status] } : {}) })),
                units: 'prices are 分 as the platform sends them',
                ...(CARD_TYPE_LABEL[tab] ? { tabLabel: CARD_TYPE_LABEL[tab] } : {}),
            },
        };
    });
}

const ruleView = (r) => ({ min: r.min, max: r.max, weighted: true, ...(r.message ? { message: r.message } : {}) });
const limitsView = (l) => ({ minFen: l.min, maxFen: l.max, minYuan: fenToYuan(l.min), maxYuan: fenToYuan(l.max) });
