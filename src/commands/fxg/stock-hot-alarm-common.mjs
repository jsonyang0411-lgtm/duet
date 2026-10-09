// Pieces the 热卖预警 (hot-sell alarm) commands share (`stock-hot-alarms`, `stock-hot-alarm-global`, `stock-hot-alarm-set`, `stock-hot-alarm-delete`). A helper, not a command: no options / help /
// run, so it is never registered. MODULE-MAP FX-04 (库存预警: 热卖预警).
//
// What a hot-sell alarm is. The 库存管理 page's 「库存预警设置」 has a block 「热卖预警」 (ffa-order, async/stock-manage-entry.95a48ad1.js, 2026-09-30; every offset below is a raw character offset into that file):
//   - the block's own words (the tab `tS` at raw offset 58367): 「当日店铺任意商品累计售卖数超过预警值开始预警」 — an alarm when a product's SALES of the day pass a threshold (not a stock threshold), with the hint
//     「发货能力无法覆盖售卖量时，请及时转为预售」. It has a switch (the GLOBAL hot-sell alarm, with one alarm value for the whole shop: 「【全局热卖预警】…热卖预警值」) and a list of products with their OWN alarm
//     value (「【商品热卖预警】可针对任意商品自定义热卖预警值」, buttons 「添加预警商品」, per row 「编辑」 and 「删除」); the add button only works while the global switch is on (`onClick:f?…:function(){}`, raw
//     offset 59856), a row's 「编辑」 link is not gated (raw offset 53896) and neither is 「删除」. The 「设置提醒方式」 of the block (SMS / push / in-app channels) is not covered by any of these commands;
//   - the READ (`eJ` at raw offset 29461): `GET /order/alarm/getorderalarmsetting` (no query but the common one) — the page reads `data.order_setting.hot_sell_alarm` as `1===Number(…)` (the switch),
//     `data.order_setting.hot_sell_alarm_count` (the global alarm value; the page shows 「配置」 when it is falsy) and `data.host_sell_alarm_product_setting` (sic, "host") — a list; per row
//     `{ id, product_id, product_name, product_image, alarm_count, operate_type, product_status_desp }` (mapping at raw offset 30045-30990: `alertId:e.id`, `productId:e.product_id`, `alertCount:e.alarm_count`,
//     `alertStatus:1===Number(e.operate_type)`, `productStatus:e.product_status_desp`); the rows are not paged (`pagination:!1`);
//   - the WRITES: add (the modal `tm`, raw offset 44673; its call at 47811) and edit (the row's 「编辑」, call at 52091) are the same request, `POST /order/alarm/hotsellproductsetting` with
//     `{product_id, alarm_count}` (add) or `{product_id, id, alarm_count}` (edit, `id` = the row's `id`), sent as `{dataType:"formData"}` — the page's own form encoder; delete (the row's 「删除」 behind
//     the confirmation 「是否确认删除」, call at 51689 with the argument at 54282) is `POST /order/alarm/operateproductsetting` with `{id, operate_type:"3"}`, also formData. The global switch and value
//     (the modal `tf`, validation at raw offset 49869, call at 50374) are `POST /order/alarm/editshopsetting` with `{setting_type:"hot_sell_alarm", operate:1|2, alarm_count:<number>}` — a JSON body (no dataType):
//     turning the switch on / off re-sends the current value, changing the value is sent with the switch as it is (on);
//   - the page's own rules: the alarm value must be truthy and at most 1e6 for the global one (「最大预警值不能超过一百万」) and for a product's edit; the add modal's number box is `precision:0, min:1e3` (raw offset 49307):
//     a whole number of at least 1000 for a NEW product, with NO maximum (the 1e6 this tool also holds a new row to is its own, see HOT_MAX); the add modal's picker only offers on-sale products
//     (`status:0, check_status:3`, raw offset 45303: 「只可选择在售中的商品」).
// The request class adds appid, _bid (`ffa_order`) and aid (`4272`) to the query — and, for a POST, into the body (the captured POST /stock/manage/spot_top_banner shows those in its query and JSON body).
// Nothing here has been captured on the wire (evidence request R15 in the handoff).

import { usageError } from '../../errors.mjs';
import { objectField, readJson, rowsField, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { ORDER_QUERY } from './stock-alarm-common.mjs';
import { formPost } from './write-common.mjs';

export const HOT_READ_PATH = '/order/alarm/getorderalarmsetting';
export const HOT_SET_PATH = '/order/alarm/hotsellproductsetting';
export const HOT_OPERATE_PATH = '/order/alarm/operateproductsetting';
export const HOT_GLOBAL_PATH = '/order/alarm/editshopsetting';
/**
 * 1000000. Whose limit it is depends on the action. The page refuses more than this in exactly two places: the GLOBAL value's dialog (`h>1e6`, 「最大预警值不能超过一百万」, raw offset 49953) and a product row's EDIT
 * (`m>1e6`, 「预警值不能超过一百万」, raw offset 51877). The page's ADD box has a minimum of 1000 and NO maximum (raw offset 49307: `precision:0,min:1e3`), and its handler checks only that a product and a value
 * are there (raw offset 47545: `!o||!u`). So for a NEW row 1000000 is this tool's own ceiling: stricter than the page, and the same range an edit and the global value take, so one range holds for every
 * hot-sell value this tool writes. (Offsets into ffa-order async/stock-manage-entry.95a48ad1.js, 2026-09-30.)
 */
export const HOT_MAX = 1_000_000;
/** The add modal's number box: `precision:0, min:1e3` (and no `max`). */
export const HOT_ADD_MIN = 1000;
/** The same fact in one sentence, for the help texts and notes of the commands that write a value (see HOT_MAX). */
export const HOT_MAX_WORDS = `${HOT_MAX} is the page's ceiling for a row's edit and for the global value; the page's add box has a minimum of ${HOT_ADD_MIN} and NO maximum, so for a NEW row it is this tool's own ceiling, stricter than the page`;
/** `operate_type` of the row's 「删除」. */
export const HOT_DELETE_OPERATE = '3';

const DIGITS = /^[1-9]\d{0,31}$/;
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const absent = (v) => v === undefined || v === null;

/** A whole number from the platform where the page itself calls `Number(…)` on it: a whole number, or text of digits only (read as the number it spells); anything else is null. */
function pageNumber(v) {
    if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
    if (typeof v === 'string' && /^\d{1,15}$/.test(v)) return Number(v);
    return null;
}

function idText(v, label, what) {
    if (typeof v === 'string' && DIGITS.test(v)) return v;
    if (Number.isSafeInteger(v) && v > 0) return String(v);
    throw schemaMismatch(what, `${label} is ${kindOf(v)}${typeof v === 'number' || typeof v === 'string' ? ' (not a usable id)' : ''}, not a digit string or a whole number JavaScript reads exactly`);
}

// -------------------------------------------------------------------------------------------------------------------------
// The read

/** The settings read: GET, no filter (the page sends none). */
export function hotSettingRequest(site) {
    return buildRequest({ site, path: HOT_READ_PATH, query: ORDER_QUERY });
}

/** One product row of the answer, checked (see the header). */
export function parseHotRow(row, what, where) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) throw schemaMismatch(what, `${where} is ${kindOf(row)}, not an object`);
    const alertId = idText(row.id, `${where}: id`, what);
    const productId = idText(row.product_id, `${where}: product_id`, what);
    const alarmCount = pageNumber(row.alarm_count);
    if (alarmCount === null) throw schemaMismatch(what, `${where}: alarm_count is ${kindOf(row.alarm_count)}, not a whole number (or text of digits, as the page reads it)`);
    let operateType = null;
    if (!absent(row.operate_type)) {
        operateType = pageNumber(row.operate_type);
        if (operateType === null) throw schemaMismatch(what, `${where}: operate_type is ${kindOf(row.operate_type)}, not a whole number (or text of digits, as the page reads it)`);
    }
    for (const key of ['product_name', 'product_image', 'product_status_desp']) {
        if (!absent(row[key]) && typeof row[key] !== 'string') throw schemaMismatch(what, `${where}: ${key} is ${kindOf(row[key])}, not text`);
    }
    return {
        alertId, alertIdRaw: row.id, productId, alarmCount, operateType, active: operateType === 1, productName: row.product_name ?? null, statusText: row.product_status_desp ?? null, row,
    };
}

/**
 * The hot-sell settings of one answer, checked against the contract in the header: `{ enabled, switchValue, count, orderSetting, products }` — `enabled` is the page's `1===Number(hot_sell_alarm)`,
 * `count` the global alarm value (null when the platform sends none or nothing to show), `orderSetting` the platform's own object, `products` the per-product rows. A product twice, or an alarm id twice, is refused (the target of a write would be ambiguous).
 */
export function parseHotSetting(json, what = '热卖预警设置') {
    const data = objectField(json, 'data', what);
    const order = objectField(data, 'order_setting', what);
    const switchValue = pageNumber(order.hot_sell_alarm);
    if (switchValue === null) throw schemaMismatch(what, `"data.order_setting.hot_sell_alarm" is ${kindOf(order.hot_sell_alarm)}, not a whole number (or text of digits, as the page reads it)`);
    let count = null;
    if (!absent(order.hot_sell_alarm_count)) {
        count = pageNumber(order.hot_sell_alarm_count);
        if (count === null) throw schemaMismatch(what, `"data.order_setting.hot_sell_alarm_count" is ${kindOf(order.hot_sell_alarm_count)}, not a whole number (or text of digits, as the page reads it)`);
    }
    const rows = rowsField(data, 'host_sell_alarm_product_setting', what);
    const products = rows.map((row, i) => parseHotRow(row, what, `row ${i} of "data.host_sell_alarm_product_setting"`));
    const seenProducts = new Set();
    const seenIds = new Set();
    for (const p of products) {
        if (seenProducts.has(p.productId)) throw schemaMismatch(what, `product ${p.productId} has more than one hot-sell alarm row`);
        seenProducts.add(p.productId);
        if (seenIds.has(p.alertId)) throw schemaMismatch(what, `alarm id ${p.alertId} appears on more than one row`);
        seenIds.add(p.alertId);
    }
    return { enabled: switchValue === 1, switchValue, count, orderSetting: order, products };
}

/** One read of the settings through `t`, checked. */
export async function readHotSetting(t, site, { what = '热卖预警设置' } = {}) {
    return parseHotSetting(await readJson(t, site, hotSettingRequest(site), { what }), what);
}

/** The row of `productId` (null: none). */
export const hotRowOf = (setting, productId) => setting.products.find((p) => p.productId === productId) ?? null;

/** What a read shows of the global alarm, as text a plan can compare: `on/1500`, `off/1500`, `on/(none)` — the switch as the page reads it and the value as sent. */
export function globalText(setting) {
    const sw = setting.switchValue === 1 ? 'on' : setting.switchValue === 2 || setting.switchValue === 0 ? 'off' : `(unrecognised: ${setting.switchValue})`;
    return sw.startsWith('(') ? sw : `${sw}/${setting.count === null ? '(none)' : setting.count}`;
}

// -------------------------------------------------------------------------------------------------------------------------
// The requests

/** The fields of the add / edit request: the page's own, then the common fields its request class adds. `alertId` is null for an add. */
export function hotSetFields({ productId, alertId, count }) {
    return { product_id: productId, ...(alertId === null ? {} : { id: alertId }), alarm_count: count, appid: 1, _bid: 'ffa_order', aid: 4272 };
}

export function hotSetRequest(site, { productId, alertId, count }) {
    return formPost({ site, path: HOT_SET_PATH, query: ORDER_QUERY, fields: hotSetFields({ productId, alertId, count }) });
}

/** The fields of the delete request: `{ id, operate_type: "3" }` and the common fields. */
export function hotDeleteFields(alertId) {
    return { id: alertId, operate_type: HOT_DELETE_OPERATE, appid: 1, _bid: 'ffa_order', aid: 4272 };
}

export function hotDeleteRequest(site, alertId) {
    return formPost({ site, path: HOT_OPERATE_PATH, query: ORDER_QUERY, fields: hotDeleteFields(alertId) });
}

/** The fields of the global request: JSON, `{ setting_type: "hot_sell_alarm", operate: 1|2, alarm_count }`, then the common fields. */
export function hotGlobalBody({ on, count }) {
    return { setting_type: 'hot_sell_alarm', operate: on ? 1 : 2, alarm_count: count, appid: 1, _bid: 'ffa_order', aid: 4272 };
}

export function hotGlobalRequest(site, { on, count }) {
    return buildRequest({ site, path: HOT_GLOBAL_PATH, method: 'POST', query: ORDER_QUERY, body: hotGlobalBody({ on, count }) });
}

// -------------------------------------------------------------------------------------------------------------------------
// Options

/** An alarm value from an option: a whole number from `min` to HOT_MAX (the page's ceiling for an edit and the global value, this tool's own for a new row; text of digits only, no sign, no exponent); a usage error otherwise. */
export function alarmValue(text, label, { min = 1 } = {}) {
    if (typeof text !== 'string' || !/^(0|[1-9]\d{0,6})$/.test(text)) {
        throw usageError(`${label} must be a whole number from ${min} to ${HOT_MAX} (got ${JSON.stringify(String(text)).slice(0, 44)})`);
    }
    const n = Number(text);
    if (n < min || n > HOT_MAX) throw usageError(`${label} must be a whole number from ${min} to ${HOT_MAX} (got ${text})`);
    return n;
}
