// `fxg stock-hot-alarms`: the 热卖预警 settings — the global hot-sell alarm (switch and alarm value) and the products that have their own alarm value (库存管理 › 库存预警设置 › 热卖预警).
// MODULE-MAP FX-04 (库存预警). Read only; it is what `fxg stock-hot-alarm-global`, `fxg stock-hot-alarm-set` and `fxg stock-hot-alarm-delete` read before and after their writes.
//
// EVIDENCE GRADE B (the page's own code; no capture holds an answer of this endpoint — evidence request R15 in the handoff). The request is the page's `eJ` (ffa-order,
// async/stock-manage-entry.95a48ad1.js raw offset 29461): GET /order/alarm/getorderalarmsetting with no query but the ffa-order common one (appid=1, _bid=ffa_order, aid=4272). What the page reads of
// the answer, and so what this command checks (stock-hot-alarm-common.mjs carries the citations): { code, msg, data: { order_setting: { hot_sell_alarm, hot_sell_alarm_count, … },
// host_sell_alarm_product_setting: [{ id, product_id, product_name, product_image, alarm_count, operate_type, product_status_desp }] } } — `hot_sell_alarm` is read as `1===Number(…)`, the list is
// not paged. Units: the alarm value is a count of ITEMS SOLD in the shop's day (「当日店铺任意商品累计售卖数超过预警值」), not a stock count. Not seen: any answer of this endpoint, the vocabulary of
// operate_type beyond 1 (the page reads 1 as active and offers 3 to delete), the types of the numbers (the page calls Number() on the switch and on operate_type: text of digits is accepted for
// the numbers it does that to, and read as the number it spells).

import { parseIdList } from '../../write-command.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { readHotSetting } from './stock-hot-alarm-common.mjs';

export const options = {
    'product-id': { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-hot-alarms — the 热卖预警 settings: the global hot-sell alarm and the products that have their own alarm value (read only)

  --product-id <a,b,…> only these products (digits), at most 50; a product without an alarm row is listed under notFound
  --raw                keep the platform's order_setting and product rows as they were sent instead of the projected fields
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET /order/alarm/getorderalarmsetting (what the 库存管理 page's 库存预警设置 reads; not paged). global: enabled (the page's 1===Number(hot_sell_alarm)), switchValue (the number the
platform sent) and count (the ONE alarm value for the whole shop, null when the platform sends none). rows: per product with its own alarm value — productId, alertId (the row's id: what an edit or
a delete names), alarmCount, operateType and active (operate_type 1), productName, statusText (the platform's words for the product's state). The alarm value is a count of items SOLD in the shop's
day (「当日店铺任意商品累计售卖数超过预警值开始预警」), not a stock count. A shop without any product row has an empty list: a real empty result, never a failed read.
Evidence grade B: the request and the answer's fields come from the page's code; no capture holds an answer of this endpoint (the answer is checked strictly and a changed shape is SCHEMA_MISMATCH).
The HTTP form is unverified.
`;

/** What the command shows for a product row. */
export function hotRow(p) {
    return { productId: p.productId, alertId: p.alertId, alarmCount: p.alarmCount, operateType: p.operateType, active: p.active, productName: p.productName, statusText: p.statusText };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const wanted = opts['product-id'] === undefined ? null : parseIdList(opts['product-id'], { name: 'product-id', max: 50 }); // usage errors before any transport exists
    const t = await makeTransport(site, opts, ctx);
    try {
        const setting = await readHotSetting(t, site, { what: '热卖预警设置' });
        const shown = wanted === null ? setting.products : setting.products.filter((p) => wanted.includes(p.productId));
        const notFound = wanted === null ? [] : wanted.filter((id) => !setting.products.some((p) => p.productId === id));
        return {
            result: {
                site: site.id, command: 'stock-hot-alarms',
                global: opts.raw ? setting.orderSetting : { enabled: setting.enabled, switchValue: setting.switchValue, count: setting.count },
                filter: { productIds: wanted },
                total: setting.products.length, returned: shown.length, complete: true, pages: 1,
                ...(wanted !== null ? { notFound } : {}),
                rows: opts.raw ? shown.map((p) => p.row) : shown.map(hotRow),
            },
        };
    } finally {
        t.close();
    }
}
