// 商品管理 → 渠道商品 → 创建渠道品: the main-item picker (the drawer "请选择要创建渠道品的主商品"). Pure: the request body, the strict reading of its rows and the view of a row.
//
// From the itemark bundle (component SelectMainItemDrawer, chunks 2604 and 9515) and a live probe of 2026-10-19 (the answer matched the drawer on the operator's screen row for row:
// the same ids in the same order, the same prices, stock and sales):
//   POST /api/edith/product/search_item_v2  — the same list endpoint as 商品管理, asked as the drawer asks it: card_type 14, is_channel false, whole_keywords (the search box: 商品名称 /
//   商品ID / 商品货号), search_item_detail_option {} (no inventory-risk or lock options), newest first (create_time desc), 20 a page in the page (100 a page is accepted).
// The drawer's columns and where each comes from in a row:
//   商品信息 = item_name + item_id;  已建渠道品数量 = channelInfo.itemCount (the page reads a missing channelInfo as 0 — a display default; the reconciliation of VALIDATION F65 held it
//   against the channel list for every row);  主商品售价 = min_price .. max_price (分);  库存 = total_stock;  近30天销量 = sale_qty_info.sale_qty30 (with acc_sale_qty, the history total,
//   and sale_qty_update_time, which the page prints as "最新数据更新时间").
// "去创建" opens the create page for the item with its own gates (frozen shop, a combo item, the channel limit, audit in progress …): the picker lists items, it does not judge them —
// `channel-items --main-item <id>` reproduces the create page's gates for one of them.

import { XhsError } from '../errors.mjs';
import { filterEntry, settle, unverifiedFilters } from '../filter-report.mjs';
import { fenToYuan, isId } from './channel-item.mjs';
import { hasKeyword, keywordFilter, orderFilter } from './channel-list.mjs';
import { AUDIT_LABEL } from './item-write.mjs';

/** The picker's card_type of search_item_v2 (the list tabs are 1–10: src/ark/items.mjs CARD_TYPE). */
export const PICKER_CARD_TYPE = 14;

/** What the drawer shows beside the sales column (the page's own words, written into its header tooltip). */
export const SALES30_DEFINITION = '统计口径为近30天支付成功的订单总数，不包含定金预售的定金支付订单以及其渠道商品订单，有1天延迟；用户侧口径为近30天支付成功的有效订单总数，包含定金预售的定金支付订单和其渠道商品订单总数之和';

/** The picker's request, snake-cased on the wire like every itemark call (the page writes pageNo / searchFilter … and its request layer converts them). */
export function pickerBody({ keyword, pageNo = 1, pageSize = 20 } = {}) {
    const filter = { card_type: PICKER_CARD_TYPE, is_channel: false };
    if (hasKeyword(keyword)) filter.whole_keywords = String(keyword);
    return { page_no: pageNo, page_size: pageSize, search_order: { sort_field: 'create_time', order: 'desc' }, search_filter: filter, search_item_detail_option: {} };
}

const changed = (what) => new XhsError('SCHEMA_MISMATCH', `${what}; nothing is judged on it`, { hint: 'Nothing was sent. The platform answered the main-item picker in a form this tool has not seen.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => Number.isInteger(v) && v >= 0;

/**
 * The picker rows in the fields the drawer shows: [{ itemId, name, channelItemCount, minPrice, maxPrice, stock, stockType, sales30, salesTotal, salesAsOf, combo, frozen, deleted,
 * checkStatus, createTime }]. Every row must be a main item (is_channel false: a row that says otherwise means the platform did not apply the filter) and carry what the columns and the
 * flags need — a missing number is an error, not a 0. Only `channelInfo` may be absent (the 934 rows read on 2026-10-19 all carried the rest): the platform leaves it out for an item with
 * no channel items (an absent one reads as 0; a present one holds the count). The same count spelled channel_info is not read: a key spelled differently means the answer changed, and
 * reading it as "no channel items" would show a main item as free of them.
 */
export function readPickerRows(rows) {
    if (!Array.isArray(rows)) throw changed('the main-item picker list is not a list');
    return rows.map((r, i) => {
        const label = `picker row ${i + 1}`;
        if (!isObject(r) || typeof r.item_id !== 'string' || !isId(r.item_id)) throw changed(`${label} has no item_id of 24 letters or digits`);
        const who = `${label} (item ${r.item_id})`;
        if (r.is_channel !== false) throw changed(`${who} is not a main item (is_channel is not false): the picker's filter was not applied`);
        if (typeof r.item_name !== 'string') throw changed(`${who} has no item_name`);
        if (typeof r.article_no !== 'string') throw changed(`${who} has no article_no (a text, empty when the item has none)`);
        for (const k of ['deleted', 'item_freeze']) if (typeof r[k] !== 'boolean') throw changed(`${who}: ${k} is not a boolean`);
        for (const k of ['min_price', 'max_price', 'total_stock', 'check_status', 'union_type', 'stock_type']) if (!count(r[k])) throw changed(`${who}: ${k} is not a whole number of at least 0`);
        if (r.min_price > r.max_price) throw changed(`${who}: min_price is above max_price`);
        const q = r.sale_qty_info;
        if (!isObject(q) || !count(q.sale_qty30) || !count(q.acc_sale_qty) || !count(q.sale_qty_update_time)) throw changed(`${who}: sale_qty_info lacks sale_qty30, acc_sale_qty or sale_qty_update_time as whole numbers`);
        let channelItemCount = 0;
        if (r.channel_info !== undefined) throw changed(`${who} carries channel_info, a spelling of the channel count this tool does not read (the drawer's key is channelInfo)`);
        if (r.channelInfo !== undefined) {
            if (!isObject(r.channelInfo) || !count(r.channelInfo.itemCount)) throw changed(`${who}: channelInfo is not {itemCount: a whole number}`);
            channelItemCount = r.channelInfo.itemCount;
        }
        if (!count(r.create_time)) throw changed(`${who}: create_time is not a whole number`);
        return {
            itemId: r.item_id, name: r.item_name, channelItemCount, minPrice: r.min_price, maxPrice: r.max_price, stock: r.total_stock,
            stockType: r.stock_type, sales30: q.sale_qty30, salesTotal: q.acc_sale_qty, salesAsOf: q.sale_qty_update_time,
            combo: r.union_type === 1, frozen: r.item_freeze, deleted: r.deleted, checkStatus: r.check_status, createTime: r.create_time,
        };
    });
}

/**
 * One row as the command shows it: the drawer's columns, prices in 分 with the 元 beside, what to read before "去创建", and the state flags only when they are not the ordinary state — the
 * drawer lists the platform's candidates as it sends them and does not judge them: a frozen, deleted or not-yet-approved main item is shown as such, and the create page's own gates say
 * what it would do (`channel-items --main-item`).
 */
export const pickerView = (r) => ({
    itemId: r.itemId, itemName: r.name, channelItemCount: r.channelItemCount,
    price: { minFen: r.minPrice, maxFen: r.maxPrice, minYuan: fenToYuan(r.minPrice), maxYuan: fenToYuan(r.maxPrice) },
    stock: r.stock, stockType: r.stockType, sales30: r.sales30, salesTotal: r.salesTotal, salesAsOf: r.salesAsOf,
    ...(r.combo === true ? { combo: true } : {}), ...(r.frozen ? { frozen: true } : {}), ...(r.deleted ? { deleted: true } : {}),
    ...(r.checkStatus === 1 ? {} : { checkStatus: r.checkStatus, ...(AUDIT_LABEL[r.checkStatus] ? { auditStatus: AUDIT_LABEL[r.checkStatus] } : {}) }), createTime: r.createTime,
    next: `xhs channel-items --main-item ${r.itemId}   (the create page's gates for it, and whether this tool builds it)`,
});

/**
 * What the picker's filters were checked against (result.filtersChecked, the project's report): is_channel false is held to every row (readPickerRows refuses a row that is a channel item);
 * card_type 14 is the drawer's own set, no row field says which card it belongs to, so it is reported as asked and unchecked; the keyword is held to the rows that show it (keywordFilter);
 * the newest-first order is held to the rows as they came (orderFilter). `rows` are the platform's rows.
 */
export function pickerFilters(rows, keyword) {
    const channel = filterEntry('is_channel', false, 'every row says is_channel false (a main item)');
    channel.rows_checked = rows.length;
    const out = [settle(channel, rows.length), ...unverifiedFilters([{ filter: 'card_type', asked: PICKER_CARD_TYPE }], rows.length, 'card_type 14 is the drawer\'s own set of main-item candidates: no field of a row says which card it belongs to')];
    if (hasKeyword(keyword)) out.push(keywordFilter(rows, keyword));
    out.push(orderFilter(rows));
    return out;
}
