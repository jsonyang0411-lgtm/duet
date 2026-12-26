// The reads the three 优惠券 write commands (coupon-end, coupon-edit, coupon-create) share. Every one is a GET through `read` (the write run's guarded read): the template list
// the 券管理 page's 查看 sends, the channel catalog, the page's own validators' reads and — for a create on specified items — the 商品管理 list. Nothing here sends a change.

import { XhsError } from '../errors.mjs';
import { MARKETING_PATHS } from '../ark/marketing.mjs';
import { assertCouponRows, checkCouponRows, couponFilters, couponItemInfosPath, couponItemRows, couponListQuery } from '../ark/promotion-tools.mjs';
import { ITEM_APP, ITEM_PATHS, checkItemIds, searchItemsBody } from '../ark/items.mjs';
import {
    AUTO_FLOOR_CHANNELS, COUPON_READ_PATHS, CHANNEL, SCOPE, autoFloorQuery, newcomerTemplateQuery, readAutoFloor, readChannelCatalog, readNewcomerMinDiscount, readNewcomerOverlap, readTemplateRow,
} from '../ark/coupon-write.mjs';
import { listField, numberField, readPages } from './named.mjs';

/** The template with this id as GET coupon/templates/v2?template_ids=<id> shows it (the page's 查看 and its edit form's source), or null when the platform answers an empty list. */
export async function readTemplateById(read, id) {
    const filters = couponFilters({ templateId: [id] });
    const data = (await read(MARKETING_PATHS.couponTemplates, { query: couponListQuery(filters, { page: 1, pageSize: 10 }) })).data;
    const rows = listField(data, 'templates', 'coupons');
    if (numberField(data, 'total_count', 'coupons') !== rows.length) {
        throw new XhsError('SCHEMA_MISMATCH', 'the coupon list reports a different total than the rows it returned for this id; nothing was sent', { hint: 'Nothing was sent.' });
    }
    checkCouponRows(rows, filters);     // a row that is not the id asked for means the platform ignored the filter
    const found = rows.map((r) => readTemplateRow(r)).find((p) => p.id === id);
    return found === undefined ? null : found;
}

/** Templates whose activity name contains `name` (the list's 活动名称 filter), up to five pages of 100: { rows: [parsed], complete }. */
export async function readTemplatesNamed(read, name) {
    const filters = couponFilters({ name });
    const r = await readPages({
        name: 'coupons', pageSize: 100, maxPages: 5, rowKey: (row) => row?.basic_info?.template_id,
        readPage: async (page) => {
            const data = (await read(MARKETING_PATHS.couponTemplates, { query: couponListQuery(filters, { page, pageSize: 100 }) })).data;
            return { list: assertCouponRows(listField(data, 'templates', 'coupons'), 'the coupon list'), total: data.total_count };
        },
    });
    checkCouponRows(r.rows, filters);
    return { rows: r.rows.map((row) => readTemplateRow(row)), complete: r.complete };
}

/** coupon/promotion_channels → Map(channel → { name, enabled, types }). */
export async function readCatalog(read) {
    return readChannelCatalog((await read(COUPON_READ_PATHS.channels)).data);
}

/**
 * What the page's validators read before they judge a coupon of this channel and scope (the claim window decides the questions; `templateId` is "" on a create):
 *   店铺新客券 (48): GET coupon/newcomer/min_discount → the minimum 立减面额 (分), and GET coupon/newcomer/template → whether a 店铺新客券 already covers the window;
 *   全网自动推广券 / 定向人群优惠券 (1001 / 100) of a store-wide scope: two GET coupon/auto/min_discount_fans_exclusive (threshold 0 and 1) → the shop's fans coupon the new one may not beat.
 * Returns { newcomerMinFen?, newcomerOverlaps?, auto? } — only what the channel needs. None of these answers has been seen live: a shape other than the page's is SCHEMA_MISMATCH.
 */
export async function readValidatorFloors(read, { channel, scope, startTs, endTs, templateId = '' }) {
    const out = {};
    if (channel === CHANNEL.NEW_CUSTOMER) {
        out.newcomerMinFen = readNewcomerMinDiscount((await read(COUPON_READ_PATHS.newcomerMinDiscount)).data);
        out.newcomerOverlaps = readNewcomerOverlap((await read(COUPON_READ_PATHS.newcomerTemplate, { query: newcomerTemplateQuery({ startTs, endTs, templateId }) })).data).overlaps;
    } else if (AUTO_FLOOR_CHANNELS.includes(channel) && scope === SCOPE.STORE) {
        const zero = (await read(COUPON_READ_PATHS.autoFloor, { query: autoFloorQuery({ startTs, endTs, thresholdFen: 0 }) })).data;
        const one = (await read(COUPON_READ_PATHS.autoFloor, { query: autoFloorQuery({ startTs, endTs, thresholdFen: 1 }) })).data;
        out.auto = readAutoFloor(zero, one);
    }
    return out;
}

/** The items the seller has among `ids` (商品管理 list filtered by item_ids, the way the `item` command reads them): { missing: [ids that are not the seller's] }. */
export async function readSellerItems(read, ids) {
    const body = searchItemsBody({ tab: 'all', itemIds: ids, pageSize: ids.length });
    const data = (await read(ITEM_PATHS.list, { body }, { app: ITEM_APP })).data;
    const rows = listField(data, 'items', 'items');
    const { stray, missing } = checkItemIds(ids, rows);
    if (stray.length) throw new XhsError('SCHEMA_MISMATCH', `the item list answered ${stray.length} item(s) that were not asked for; the item_ids filter was not applied`, { hint: 'Nothing was sent.' });
    return { missing };
}

/** The item ids a template covers (GET coupon/templates/<id>/item_infos), sorted. */
export async function readCoveredItemIds(read, id) {
    const rows = couponItemRows((await read(couponItemInfosPath(id))).data);
    return rows.map((r) => String(r.item_id)).sort();
}
