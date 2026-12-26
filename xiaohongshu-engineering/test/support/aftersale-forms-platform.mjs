// The simulated 售后 platform the tests of aftersale-negotiate, -evidence, -freight-claim, -appeal and -assistant-set share: the list row, the detail (with the keys these forms read: package_id,
// ticket_no, route_to_dispute, ship_without_logistic, negotiate_order), the action buttons, and the fictional values that stand for what must never be printed. Every value is made up;
// the SHAPES are what was read live on 2026-10-13 (the detail's after_sale / extra_info, 13-digit milliseconds, amounts in 元) plus what the page code reads of an order in progress.

export const ID = 'R9000000000000001';
export const PKG = 'P900000000000001';
export const T0 = Date.parse('2026-10-10T10:00:00+08:00');
export const BASE = '/api/edith/after-sales';
export const LIST = `${BASE}/returns/v3`;
export const detailPath = (id = ID) => `${BASE}/returns_v3/${id}`;

/** What belongs to the buyer or to the shop and must not appear in any result. */
export const PERSONAL = {
    nick_name: 'BUYER-NICK', user_id: 'USER-ID-0001', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'BUYER-ADDRESS-9', desc: 'BUYER-TEXT-XYZ',
    seller_name: 'SHOP-NAME-Q', return_express_no: 'SF0000000001',
};
export const PERSONAL_VALUES = Object.values(PERSONAL);

export const act = (code, text = '按钮', blocked = false, extra = {}) => ({ code, text, blocked, ...extra });

/** An order in progress (fictitious amounts). `over` overrides after_sale fields. */
export const order = (over = {}) => ({
    status: 1, return_type: 4, sub_status: 101, update_at: T0 + 1000, time: T0, applied_amount: 12.34, expected_refund_amount: 12.34, exchange_transfer_return_price: 0, refund_fee: 0, refunded: false,
    refund_status: 0, arbitrate_before_status: 0, reason: 10170, actions: [], ...over,
});

const common = (o, id) => ({
    returns_id: id, order_id: 'ORD0001', package_id: PKG, status: o.status, sub_status: o.sub_status, return_type: o.return_type, time: o.time, update_at: o.update_at,
    applied_amount: o.applied_amount, expected_refund_amount: o.expected_refund_amount, reason: o.reason,
});

export const rowOf = (o, id = ID) => ({
    ...common(o, id), deadline_for_sort: T0 + 36 * 3_600_000, refund_fee: o.refund_fee, refunded: o.refunded, skus: [{ sku_id: 'd0d0d0d0d0d0d0d0d0d0d001', sku_name: 'Item 1 Alpha' }], ...PERSONAL,
});

/** The detail's data: after_sale (+ the keys the forms read, when the order has them) and extra_info. */
export function detailOf(o, id = ID) {
    const { actions, ...rest } = o;
    const afterSale = {
        ...rowOf(rest, id), exchange_transfer_return_price: o.exchange_transfer_return_price, refund_status: o.refund_status, arbitrate_before_status: o.arbitrate_before_status,
        ...(actions === undefined ? {} : { actions }),
    };
    for (const k of ['biz_identity', 'new_reimbursement_window', 'promise_ship_fee', 'ticket_no', 'route_to_dispute', 'ship_without_logistic', 'negotiate_order']) if (o[k] !== undefined) afterSale[k] = o[k];
    return {
        after_sale: afterSale,
        extra_info: {
            progress_nodes: [{ sequence: 1, name: 'node', is_current_node: true, arrived: true, extends_infos: { autoAuditDeadline: '2026-10-11 22:00:00' } }],
            audit_infos: { audit_status: 15, audit_result: 200, audit_reason: 0, audit_create_at: T0, audit_deadline: T0 + 36 * 3_600_000 },
            refund_info: { refund_fee: o.refund_fee, refund_status: o.refund_status },
            confirm_recipient: 'BUYER-NAME',
        },
    };
}

/** The list's and the detail's answers, a tiny platform of one order: `state.order` is the order, `listRows` replaces the list's rows. */
export function orderAnswers(state, { listRows } = {}) {
    return {
        list: (query) => {
            const rows = listRows ?? (new URLSearchParams(query).get('keywords') === ID ? [rowOf(state.order)] : []);
            return { code: 0, success: true, msg: '成功', data: { after_sales: rows, total_count: rows.length } };
        },
        detail: () => ({ code: 0, success: true, msg: '成功', data: detailOf(state.order) }),
    };
}

/** The seller's return-address record, as GET after_sales/seller_address answers a row (camelCase, fictitious values). */
export const ADDRESS = {
    sellerAddressRecordId: 7001, deliveryDefault: 1, sellerId: 'SELLER-ID-0001', phoneAreaCode: '86', landlinePhone: '', code: 'WH-A', version: 3, aftersaleDefault: 1, phone: '13900002222',
    countryName: '中国', cityName: '虚构市', address: '虚构路 1 号', fullAddress: '虚构省虚构市虚构区虚构路 1 号', toUserDescription: '请使用顺丰寄回', contactName: '联系人甲',
    provinceName: '虚构省', townName: '', landlineAreaCode: '', landlineExtensionNumber: '', countyName: '虚构区', shipNeeded: 1,
};
export const ADDRESS_2 = { ...ADDRESS, sellerAddressRecordId: 7002, version: 5, code: 'CPartner', address: '虚构路 2 号', fullAddress: '虚构省虚构市虚构区虚构路 2 号', toUserDescription: '' };
export const ADDRESS_VALUES = ['SELLER-ID-0001', '13900002222', '联系人甲', '虚构路 1 号', '虚构省虚构市虚构区虚构路 1 号', '虚构路 2 号'];

/** The sequence of requests a harness saw, as "METHOD path-after-/api/edith/after-sales/" (other families keep their /api/edith/ tail). */
export const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(`${BASE}/`, '').replace('/api/edith/', '')}`);
export const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });
export const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
