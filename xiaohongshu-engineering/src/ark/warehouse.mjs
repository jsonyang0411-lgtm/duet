// 仓库管理 / 仓库优先级 (the warehouse pages of /app-order/warehouse/*): request shapes for the two list reads. Pure — no browser, no network.
//
// These pages sit under the app-order route but are their own frontend, `fulfillmentlogisticsark` (launcher 4.1.5-2, app version 3.1.7): same md5
// signing as the 订单 frontend, a different X-S-Common (its own app id and version), so it has its own signing profile (src/sign.mjs), captured
// 2026-09-29 and reproduced 9/9 for X-S-Common and 23/23 for X-s on both pages.
//
//   仓库管理   GET /api/edith/logistics/warehouse/seller_warehouse/list?page_size=10&page_no=1
//   仓库优先级 GET /api/edith/logistics/warehouse/warehouse_priority/list?page_size=10&page_no=1
//
// Both answer with an inner envelope, { success, msg, data: { success, code, data: [rows], count }, code }, like product/query_warehouse. The account
// they were read on has no warehouse of its own: both lists are empty (count 0) for every page size and page number tried, so the ROW structure has
// never been seen — rows are returned as sent, and are treated as sensitive (a warehouse may carry an address and a contact).
// Only the lists are read; adding, editing, deleting and re-ordering warehouses are not built.

export const WAREHOUSE_APP = 'fulfillmentlogisticsark';

export const WAREHOUSE_KINDS = Object.freeze({
    manage: Object.freeze({ path: 'edith:/logistics/warehouse/seller_warehouse/list', label: '仓库管理' }),
    priority: Object.freeze({ path: 'edith:/logistics/warehouse/warehouse_priority/list', label: '仓库优先级' }),
});

/** The largest page this tool asks for. The page asks for 10; the empty lists accepted any size, so a larger one is a guess kept modest. */
export const WAREHOUSE_PAGE_MAX = 100;

/** The query the page sends, in its key order. */
export const warehouseQuery = ({ page, pageSize }) => ({ page_size: pageSize, page_no: page });
