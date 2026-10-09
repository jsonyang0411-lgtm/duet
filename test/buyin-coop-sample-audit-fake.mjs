// A fake of the sample page's order list and its audit, for test/buyin-coop-sample-audit.test.mjs. Not a test file.
//
// The list answers the shape the wave-2 read documents ({ data: { orders: [ row… ], total } }) with rows shaped as the page's code reads them (evidence grade B: no row was ever captured):
// order_info { order_id, order_type, biz_type, jsls_expected_receipt_time, status_info { status } }, free_reason at the row's top — plus the creator and receiver parts a real row may carry (made-up
// text here) so that a test can prove they are never read into a result. `honour` says whether the order_id filter is applied. Every id and value is made up.

import { answered, creatorId, makePlatform, orderId, writeAnswer } from './buyin-coop-harness.mjs';

export const LIST_PATH = '/apply_sample_pc_api/order/list';
export const AUDIT_PATH = '/apply_sample_pc_api/order/audit';
export const NICK = '测试昵称甲';
export const PHONE = '13800000000';
export const ADDRESS = '测试省测试市测试路1号';

/** An order: pending audit, a free-sample application (type 3), biz_type 1, booked delivery a week ahead, made by a promotion that needs audit (free_reason 7). */
export const order = (n, over = {}, infoOver = {}) => ({
    order_info: { order_id: orderId(n), order_type: 3, biz_type: 1, status_info: { status: 1 }, jsls_expected_receipt_time: 1790000000 + 7 * 86400, create_time: 1789000000 + n, ...infoOver },
    user_info: { user_id: creatorId(n), nick_name: NICK, phone: PHONE },
    receiver_info: { name: NICK, phone: PHONE, address: ADDRESS },
    product_info: { product_name: `测试商品${n}`, sku_price: 1000 + n },
    free_reason: 7,
    ...over,
});

export function orderFake({ orders, write = 'ok', honour = true, override = null } = {}) {
    return makePlatform({ orders: structuredClone(orders), write, honour, override }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === LIST_PATH) {
            const q = Object.fromEntries(url.searchParams);
            p.reads.push(q);
            const rows = p.honour && q.order_id ? p.orders.filter((o) => o.order_info.order_id === q.order_id) : p.orders;
            return answered(payload, { st: 0, code: 0, msg: 'success', log_id: 'log-made-up', data: { orders: structuredClone(rows.slice(0, 10)), total: rows.length, tips: '', cnt: '' } });
        }
        if (payload.method === 'POST' && url.pathname === AUDIT_PATH) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (!really) return {};
                for (const id of sent.order_ids.split(',')) {
                    const o = p.orders.find((x) => x.order_info.order_id === id);
                    if (!o || o.order_info.status_info.status !== 1 || o.free_reason === 1) continue;
                    o.order_info.status_info.status = sent.is_pass ? 2 : 6;
                }
                return {};
            });
        }
        return undefined;
    });
}
