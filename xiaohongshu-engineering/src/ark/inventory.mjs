// 库存设置与记录 (itemark, the stock pages of /app-item/stock): the low-inventory alarm setting, the stock rollback (回补) strategy and
// the per-SKU stock change log. Request builders, answer parsers and row checks. Pure — no browser, no network.
//
// READ ONLY. Not built here, and not in the read guard's registry: POST low_inventory_alarm (it SETS the alarm), inventory/set_rollback_strategy
// (sets the strategy), product/export_stock_log (creates an export task), and the adjust / clear calls of the stock pages.
//
// What each call is for — from the page code (the public itemark chunks; docs/REVERSE-ENGINEERING.md 第十一轮) and guarded reads on the real platform:
//   inventory/gray_config          GET   the platform's gray switches; the page reads LOW_INVENTORY_ALARM_READ_GRAY from it to choose which service
//                                        answers the alarm setting. Captured on app-item/stock/common.
//   low_inventory_alarm            GET   the 低库存提醒设置 (the modal of the stock pages): {low_inventory_alarm: {low_inventory_alarm_enable,
//                                        low_inventory_alarm_threshold}}. Captured on app-item/stock/common. With the READ gray off, the page reads
//                                        the legacy LOW_STOCK_MARK service instead (not captured, not built).
//   inventory/get_rollback_strategy_gray   POST (no body)  {in_gray}: whether the account sees the 库存回补设置 tab. Captured.
//   inventory/query_rollback_strategy      POST (no body)  {rollback_strategy: {rollback_quantity_before_ship}} — the one setting of that tab. Captured
//                                        on app-item/stock/backflow.
//   query_inventory_log            POST  the 库存变更记录 drawer of one SKU in one warehouse: {warehouse_code, sku_id, channel_type}. Known from the page
//                                        code only (the row action that opens it was not clicked), then read on the real platform.
//
// What the platform does that a caller must not be fooled by (each read with the guarded probe):
//   * query_inventory_log answers an unknown warehouse — and an EMPTY one — with `ok` and an EMPTY log, the same as "no changes": so the command
//     only asks for a warehouse the SKU has a stock record in;
//   * an unknown SKU id is answered `ok` at the top and `data.result = {success: false, code: 1001, message: "参数错误"}` inside, with no
//     inventory_logs at all — an inner failure the outer envelope does not show; an unknown channel_type is an HTTP 500 (an enum name error);
//   * the log comes back whole, newest first, with no paging (the page pages it itself); the page says "仅保留近6个月变更记录，最多查询1000条";
//   * the wire uses snake_case keys (the page's request layer converts its camelCase), unlike product/stock/search_sku.

import { XhsError, usageError } from '../errors.mjs';

export const INVENTORY_APP = 'itemark';

export const INVENTORY_PATHS = Object.freeze({
    grayConfig: 'edith:/inventory/gray_config',
    lowAlarm: 'edith:/low_inventory_alarm',
    rollbackGray: 'edith:/inventory/get_rollback_strategy_gray',
    rollbackStrategy: 'edith:/inventory/query_rollback_strategy',
    log: 'edith:/query_inventory_log',
});

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// ── gray switches ──

/** The page's flag that says which service answers the alarm setting. */
export const ALARM_READ_GRAY = 'LOW_INVENTORY_ALARM_READ_GRAY';

/** inventory/gray_config → the flag table (keys sorted: the platform sends them in no fixed order). Every flag is a boolean; a missing table is a changed answer. */
export function grayFlags(data) {
    const m = data?.config_gray_map;
    if (!isObject(m)) throw changed('inventory/gray_config answer has no config_gray_map object; a missing flag table is not "no switch is on"');
    for (const [k, v] of Object.entries(m)) {
        if (typeof v !== 'boolean') throw changed(`inventory/gray_config flag ${k} is not a boolean (got ${v === null ? 'null' : typeof v})`);
    }
    return Object.fromEntries(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));    // the platform sends them in no fixed order
}

/** One flag of the table. The page reads a missing flag as off; this tool does not guess which service the answer came from. */
export function grayFlag(flags, name) {
    if (typeof flags[name] !== 'boolean') throw changed(`inventory/gray_config has no boolean flag ${name}; the page reads a missing flag as off, this tool will not choose the service by a guess`);
    return flags[name];
}

// ── the low-inventory alarm ──

/**
 * low_inventory_alarm → { enabled, threshold }. The setting is the page's "自定义预警": while it is on, a notification goes out when the stock of
 * any on-sale item's spec is at or below the threshold (page wording: 「当销售中任一商品库存小于等于 N 时，推送消息通知」; the modal saves a threshold of 0
 * when the switch is off, and the stock page greys out its 低库存 filter while it is off: 「开启低库存提醒设置后可筛选」). A missing field is a changed
 * answer — the page would read a missing switch as off.
 */
export function alarmSetting(data) {
    const a = data?.low_inventory_alarm;
    if (!isObject(a)) throw changed('low_inventory_alarm answer has no low_inventory_alarm object; a missing setting is not "the alarm is off"');
    if (typeof a.low_inventory_alarm_enable !== 'boolean') throw changed('low_inventory_alarm has no boolean low_inventory_alarm_enable; a missing switch is not "off"');
    const t = a.low_inventory_alarm_threshold;
    if (!finite(t) || t < 0) throw changed('low_inventory_alarm has no numeric low_inventory_alarm_threshold (0 or more); a missing threshold is not 0');
    return { enabled: a.low_inventory_alarm_enable, threshold: t };
}

export const ALARM_MEANING = '自定义预警 (the alarm the page lets a seller set): while enabled, a message is pushed when the stock of any on-sale item\'s spec is at or below the threshold (件). '
    + 'While disabled the page saves threshold 0 and greys out the stock list\'s 低库存 filter. The page also describes a 平台智能预警 whose threshold the platform computes; nothing of it is read here.';

// ── the rollback (回补) strategy ──

/** inventory/get_rollback_strategy_gray → whether the account sees the 库存回补设置 tab. */
export function rollbackGray(data) {
    if (typeof data?.in_gray !== 'boolean') throw changed('inventory/get_rollback_strategy_gray answer has no boolean in_gray; a missing switch is not "not in the gray"');
    return data.in_gray;
}

/** inventory/query_rollback_strategy → { rollbackQuantityBeforeShip }. The page reads a missing value as false ("不回补库存"); a missing value here is a changed answer. */
export function rollbackStrategy(data) {
    const s = data?.rollback_strategy;
    if (!isObject(s)) throw changed('inventory/query_rollback_strategy answer has no rollback_strategy object; a missing strategy is not "do not roll back"');
    if (typeof s.rollback_quantity_before_ship !== 'boolean') throw changed('inventory/query_rollback_strategy has no boolean rollback_quantity_before_ship; a missing value is not "do not roll back"');
    return { rollbackQuantityBeforeShip: s.rollback_quantity_before_ship };
}

export const ROLLBACK_MEANING = '库存回补: when an order is closed, the stock the order held is given back. 等待买家付款 → 订单关闭 always rolls back (页面: 默认回补库存); '
    + 'rollbackQuantityBeforeShip is the choice for 等待发货 → 订单关闭 (true 回补库存 / false 不回补库存). It applies to every item of the shop, '
    + 'not to a 保税入仓 logistics mode, and never rolls back stock the warehouse has already shipped out.';

// ── the stock change log ──

/** The page's own limit: "仅保留近6个月变更记录，最多查询1000条，最多导出 10000 条". */
export const LOG_LIMIT = 1000;
/** The channel_type each stock tab sends: the common and channel tabs "DEFAULT", the activity tab "ACTIVITY" (any other name is an HTTP 500 enum error). */
export const LOG_CHANNELS = Object.freeze({ common: 'DEFAULT', channel: 'DEFAULT', activity: 'ACTIVITY' });

/** A SKU id as the platform writes it (24 hex characters in every list read); the shape is only checked loosely. */
export function assertSkuId(v, name = '--sku') {
    const s = String(v ?? '').trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(s)) throw usageError(`${name} takes a SKU id (letters, digits, - and _; 6 to 64 characters), as "xhs stock" lists it`);
    return s;
}

/** The body of one log query, in the wire's snake_case, in the key order the page's object has. */
export function logBody({ warehouseCode, skuId, channelType }) {
    assertSkuId(skuId, 'the SKU id');
    if (typeof warehouseCode !== 'string' || warehouseCode === '') {
        throw usageError('a warehouse code is required: the platform answers an empty or unknown warehouse with an empty log, which looks exactly like "no changes"');
    }
    if (!Object.values(LOG_CHANNELS).includes(channelType)) throw usageError(`channel_type is ${Object.values(LOG_CHANNELS).join(' or ')} (the platform fails any other name)`);
    return { warehouse_code: warehouseCode, sku_id: skuId, channel_type: channelType };
}

const LOG_FIELDS = ['create_time', 'op_type', 'quantity', 'quantity_after_change', 'warehouse_code', 'warehouse_name', 'details', 'sku_id'];
const LOG_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/**
 * query_inventory_log's `data` → { records, logSkuId }: the records newest first as sent, and the one SKU id they carry (null when there are none).
 * The answer has an INNER verdict, data.result = {success, code, biz_code, message}, that the outer envelope does not show (an unknown SKU is `ok`
 * outside and success:false inside); no inventory_logs is a changed answer, not an empty log. Every record must be the asked warehouse's, all of ONE
 * SKU, with numbers where numbers belong. That SKU must be the asked one — except with `allowOwner` (the channel tab): the log the platform keeps
 * for a channel SKU with shared stock is the log of the SKU that holds the stock (verified on the real platform: every channel SKU's records carry
 * a common-tab SKU's id, with the same barcode, ERP code and stock), so the caller checks that relation itself rather than this function guessing it.
 */
export function logRecords(data, { skuId, warehouseCode, allowOwner = false }, name = 'query_inventory_log') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    const r = data.result;
    if (!isObject(r) || typeof r.success !== 'boolean') throw changed(`${name} answer has no data.result verdict (success); the outer ok is not enough for this call`);
    if (r.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `${name} answered ok but its inner result says failure (code ${r.code ?? '-'}, biz_code ${r.biz_code ?? '-'}): ${r.message || '(no message)'}`,
            { platformStated: true, responseReceived: true });
    }
    const logs = data.inventory_logs;
    if (logs === undefined || logs === null) throw changed(`${name} answer has no "inventory_logs" field; a missing list is not an empty log`);
    if (!Array.isArray(logs)) throw changed(`${name} "inventory_logs" is not a list (got ${typeof logs})`);
    let logSkuId = null;
    logs.forEach((x, i) => {
        const at = `${name}: record ${i + 1}`;
        if (!isObject(x)) throw changed(`${at} is not an object`);
        if (typeof x.sku_id !== 'string' || x.sku_id === '') throw changed(`${at} has no sku_id`);
        if (logSkuId === null) logSkuId = x.sku_id;
        else if (x.sku_id !== logSkuId) throw changed(`${at} belongs to another SKU than record 1; the answer to one SKU must be one SKU's log`);
        if (!allowOwner && x.sku_id !== skuId) throw changed(`${at} belongs to another SKU; the platform did not answer the SKU that was asked`);
        if (x.warehouse_code !== warehouseCode) throw changed(`${at} belongs to another warehouse (asked ${warehouseCode}); the platform did not answer the warehouse that was asked`);
        if (!finite(x.quantity) || !finite(x.quantity_after_change)) throw changed(`${at} has no numeric quantity and quantity_after_change; a missing number is not 0`);
        if (typeof x.create_time !== 'string' || !LOG_TIME.test(x.create_time)) throw changed(`${at} has no create_time in the form YYYY-MM-DD HH:mm:ss`);
        if (typeof x.op_type !== 'string' || x.op_type === '') throw changed(`${at} has no op_type`);
        if (!Array.isArray(x.details) || x.details.some((d) => typeof d !== 'string')) throw changed(`${at} has no details list of texts; a missing list is not an empty one`);
    });
    return { records: logs, logSkuId };
}

/** A record as a caller gets it: the platform's own names and values (a record carries nothing but stock facts and the order numbers in details). */
export function logRow(x) {
    const out = {};
    for (const k of LOG_FIELDS) if (x[k] !== undefined) out[k] = x[k];
    return out;
}

/**
 * What the records of ONE warehouse say about themselves, checked on the answer — not assumed. Verified on the real platform (8 common-tab SKUs, 98 records; the 11 channel SKUs' logs end at their own stock too):
 * the log is newest first; each record's `quantity` is the change from the record before it (quantity_after_change[i] − quantity_after_change[i+1]);
 * and the newest record's quantity_after_change is the SKU's stock in that warehouse on the stock list. A record that breaks the running total, an
 * order that is not newest-first, a newest quantity that is not the listed stock (stock is live: re-read), and a log that reaches the platform's
 * 1000-record limit are each said in `problems`; the answer is `complete` only when there are none.
 */
export function checkLog(records, { currentStock = null } = {}) {
    const problems = [];
    let sorted = true;
    for (let i = 1; i < records.length; i += 1) {
        if (records[i - 1].create_time < records[i].create_time) { sorted = false; break; }
    }
    if (!sorted) problems.push('the records are not newest first; the running-total and newest-stock checks assume they are, so they were not made');
    let pairs = 0;
    const broken = [];
    if (sorted) {
        for (let i = 0; i + 1 < records.length; i += 1) {
            pairs += 1;
            const change = records[i].quantity_after_change - records[i + 1].quantity_after_change;
            if (change !== records[i].quantity) broken.push({ position: i + 1, create_time: records[i].create_time, op_type: records[i].op_type, quantity: records[i].quantity, change_in_stock: change });
        }
    }
    if (broken.length) problems.push(`${broken.length} of ${pairs} consecutive records do not add up (a record's quantity is not the change in quantity_after_change since the one before): records may be missing or out of order in the answer`);
    const mayBeTruncated = records.length >= LOG_LIMIT;
    if (mayBeTruncated) problems.push(`${records.length} records is the platform's query limit (${LOG_LIMIT}); older records may exist`);
    let newest = null;
    let agrees = null;
    if (sorted && records.length > 0) {
        newest = records[0].quantity_after_change;
        if (currentStock !== null) {
            agrees = newest === currentStock;
            if (!agrees) problems.push(`the newest record leaves ${newest} in stock but the stock list says ${currentStock}: stock is live (read again), or a record is missing`);
        }
    }
    return { count: records.length, sortedNewestFirst: sorted, pairsChecked: pairs, brokenPairs: broken.slice(0, 5), brokenPairCount: broken.length, newestAfterChange: newest, currentStock, agreesWithStock: agrees, mayBeTruncated, problems };
}

export const LOG_UNITS = Object.freeze({
    quantity: '件, signed: the change one record made (创单预扣库存 and ERP同步库存 lower it, 取消订单回滚库存 and 初始化库存 raise it, ERP同步库存 either)',
    quantity_after_change: '件, the stock (变更后可售库存) in that warehouse right after the change — the newest record equals the stock list\'s baseStockInfos[].stock (checked on every SKU tried)',
    create_time: 'YYYY-MM-DD HH:mm:ss as the platform writes it (no time zone is stated; the page shows it unchanged)',
    details: 'texts such as "订单号：P…" — the order behind a 创单预扣库存 / 取消订单回滚库存 record; ERP同步库存 and 初始化库存 have none',
    retention: '仅保留近6个月变更记录，最多查询1000条 (the page\'s own words); export (最多 10000 条) creates a server-side task and is not used',
});
