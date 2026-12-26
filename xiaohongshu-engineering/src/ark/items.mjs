// 商品 (itemark): list and detail. Pure: request bodies and output fields.
//
// From the 商品管理 page (/app-item/list/shelf, captured 2026-09-28) and the itemark bundle:
//   POST /api/edith/product/search_item_v2  {page_no, page_size, search_order, search_filter, search_item_detail_option}
//        → data {total, items[], item_ids[]}; answers code 200 + success true.
//   POST /api/edith/product/get_skus_by_item_ids {itemIds: [...]}  (camelCase: this call is not snake-cased)
//        → data {skusMap: {itemId: [sku]}}
// search_filter silently ignores keys it does not know (item_id, itemIds … all return the full list), so a
// read by id must check that every row returned is one that was asked for.

import { usageError } from '../errors.mjs';

export const ITEM_PATHS = Object.freeze({ list: 'edith:/product/search_item_v2', skus: 'edith:/product/get_skus_by_item_ids', count: 'edith:/product/seller_item_count' });
export const ITEM_APP = 'itemark';
/**
 * How many item ids one get_skus_by_item_ids call may carry: the platform answers code 500 "单次调用不能超过10个ID数量限制" to 11 or more (2026-10-13; ten were accepted). A read of more
 * items makes more calls, ten ids at a time.
 */
export const SKU_READ_CHUNK = 10;

/** card_type of search_filter: the list tabs (itemark index bundle, enum next to "skuUnShelf"). */
export const CARD_TYPE = Object.freeze({ all: 1, shelf: 2, unshelf: 3, freeze: 4, auditing: 5, 'audit-reject': 6, 'audit-resolve': 7, 'sku-unshelf': 9, 'limit-rectify': 10 });
export const CARD_TYPE_LABEL = Object.freeze({ all: '全部', shelf: '在售', unshelf: '仓库中', freeze: '已冻结', auditing: '审核中', 'audit-reject': '审核驳回', 'audit-resolve': '审核通过', 'sku-unshelf': 'SKU 下架', 'limit-rectify': '整改' });

export function searchItemsBody({ tab = 'all', itemIds = [], keyword, pageNo = 1, pageSize = 20, channel = false }) {
    const cardType = CARD_TYPE[tab];
    if (cardType === undefined) throw usageError(`--tab must be one of ${Object.keys(CARD_TYPE).join(', ')}`);
    // is_channel false is the 商品管理 page's default list; channel items (渠道商品) are a separate view.
    // seller_item_count counts both: non-channel + channel = its total (reconciled 2026-09-28, VALIDATION §十七).
    const filter = { card_type: cardType, is_channel: Boolean(channel) };
    if (itemIds.length) filter.item_ids = itemIds.map(String);
    if (keyword) filter.whole_keywords = String(keyword);
    return {
        page_no: pageNo,
        page_size: pageSize,
        search_order: { sort_field: 'create_time', order: 'desc' },
        search_filter: filter,
        search_item_detail_option: { with_inventory_risk_info: true, with_item_lock_info: true },
    };
}

/** Item fields worth a caller's attention; --raw returns the platform's row as is. Prices are in 分 as sent. */
export const ITEM_FIELDS = Object.freeze([
    'item_id', 'item_name', 'article_no', 'category_id', 'min_price', 'max_price', 'total_stock', 'stock_type',
    'sku_count', 'on_shelf_sku_count', 'off_shelf_sku_count', 'on_sale_sku_count', 'sold_out_sku_count', 'first_sku_id',
    'buyable', 'item_audit_status', 'check_status', 'item_freeze', 'deleted', 'is_channel', 'delivery_mode',
    'sale_qty_info', 'create_time', 'update_time', 'on_shelf_time', 'auto_off_shelf_time',
    // read back by item-logistics (the item's 运费模板 and its 物流重量 in grams; templates are named by id, never by name)
    'shipping_template_id', 'shipping_gross_weight',
    // the list's 商品笔记 column (N 篇, 已发布): the published notes tied to the item — a 全域推广 of goods needs a note for every product (items --with-notes)
    'product_note_num', 'product_note_ids', 'order_note_num',
    // a channel item's row names its main item (orig_item_id) and says whether it follows the main item's sync (xhs channel-items)
    'orig_item_id', 'auto_sync_channel_item', 'group_chat_channel_item',
    // the item's main pictures as the list sends them ({link, path, material_id, width, height, size, extension}; seen live 2026-10-28, F75): the company webot fetches
    // them into its product catalogue so a creator can be shown the style
    'images',
]);

/**
 * The rows with at least one published note (product_note_num > 0), and how the rest were judged. A row without a numeric product_note_num is not "no notes": it is counted as
 * unknown and kept out of both sides.
 */
export function withNotesFilter(rows) {
    const out = { matched: [], withoutNotes: 0, unknown: 0 };
    for (const row of rows) {
        const n = row?.product_note_num;
        if (typeof n !== 'number' || !Number.isFinite(n)) out.unknown += 1;
        else if (n > 0) out.matched.push(row);
        else out.withoutNotes += 1;
    }
    return out;
}

export const SKU_FIELDS = Object.freeze([
    'skuId', 'itemId', 'skuName', 'variantName', 'variants', 'barcode', 'erpCode', 'scskuCode', 'buyable', 'available',
    'freeze', 'deleted', 'isPresale', 'stockType', 'weight', 'deliveryTime', 'createTime', 'updateTime',
]);

export function pickFields(row, fields) {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
}

export function skuRow(sku) {
    const out = pickFields(sku, SKU_FIELDS);
    const p = sku?.basePriceInfo;
    if (p) out.price = { price: p.price, originalPrice: p.originalPrice, includeTax: p.includeTax, ...(p.membershipPrice !== undefined ? { membershipPrice: p.membershipPrice } : {}) };
    return out;
}

/** Rows of a by-id read must be exactly the ids asked for (the filter is ignored silently when misspelled). */
export function checkItemIds(asked, rows) {
    const want = new Set(asked.map(String));
    const got = rows.map((r) => String(r.item_id));
    const stray = got.filter((id) => !want.has(id));
    return { stray, missing: [...want].filter((id) => !got.includes(id)) };
}
