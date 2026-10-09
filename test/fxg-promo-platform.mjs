// Stand-ins for the 抖店 marketing endpoints the w4-fx write commands use, behind a real PageTransport (see fxg-write-helpers.mjs): stateful fake platforms that answer only in the
// shapes the page's code reads — the 满减 list and its 「设为失效」, the 单品直降 / 限时限量购 list and its 「作废」, the coupon list (by templateIds) and its 「作废」. Not a test file (no ".test."
// in the name). Every id, name and number here is made up.

import { main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { LOGIN_ANSWER, SHOP, answered, identityAnswer, loseConnection, makePlatform, refusedBeforeStart } from './fxg-write-helpers.mjs';

export const IDENTITY = 'GET /shopuser/cb/price/shopInfo';

/**
 * runCli of fxg-write-helpers.mjs with the dispatcher's `sleep` hook: every wait a command asks for is recorded in `waits` and none is really waited (the read-back of the 作废 commands waits
 * once before its second read).
 */
export async function runPromo(argv, platform, commands, { env = {}, now = () => 1790000000000 } = {}) {
    const out = [];
    const err = [];
    const waits = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
        env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env }, makeTransport: () => platform.transport(), commands, now, sleep: async (ms) => { waits.push(ms); },
    });
    return { code, out: out.join(''), err: err.join(''), waits, json: () => JSON.parse(out.join('')) };
}

/**
 * How a write answers, by `state.write`: ok (applies it, answers success), ok-with-data, ignored (answers success, applies nothing), refuse (business error, applies nothing), lost (applies
 * it, loses the connection), lost-unapplied (loses the connection, applies nothing), empty (applies it, answers 200 with no body), wall (429), login, server-error (applies it, HTTP 500),
 * not-started (the page could not start the request), token-login / token-wall (the anti-forgery token step stops it). `apply()` returns false when the write names nothing it can change.
 */
function writeAnswer(state, url, apply) {
    switch (state.write) {
        case 'ok': return apply() ? answered(url.href, { code: 0, msg: 'success' }) : answered(url.href, { code: 40002, msg: '操作失败' });
        case 'ok-with-data': return apply() ? answered(url.href, { code: 0, msg: 'success', data: {} }) : answered(url.href, { code: 40002, msg: '操作失败' });
        case 'ignored': return answered(url.href, { code: 0, msg: 'success' });
        case 'refuse': return answered(url.href, { code: 40001, msg: `活动状态不允许操作 ${state.shop ?? SHOP}` });
        case 'lost': apply(); return loseConnection();
        case 'lost-unapplied': return loseConnection();
        case 'empty': apply(); return answered(url.href, null, { text: '' });
        case 'wall': return answered(url.href, {}, { status: 429 });
        case 'login': return answered(url.href, LOGIN_ANSWER);
        case 'server-error': apply(); return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
        case 'not-started': return refusedBeforeStart;
        case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
        case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITES.fxg.origin}/getSecsdkCsrfToken` } };
        default: return answered(url.href, { code: 999, msg: `unknown mode ${state.write}` });
    }
}

/** The common part of every fake: identity, reads counted (with `onRead(n)` and `readAnswer(n)` hooks), writes recorded (with `beforeWrite(body)`), anything else refused loudly. */
function promoPlatform(state, { readPath, writePath, readAnswer, apply }) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === readPath) {
            state.reads += 1;
            state.onRead?.(state.reads, url);
            return answered(url.href, state.readAnswer ? state.readAnswer(state.reads, url) : readAnswer(url));
        }
        if (typeof writePath === 'function' ? writePath(url.pathname) : url.pathname === writePath) {
            const parsed = body ? JSON.parse(body) : null;
            state.writes.push({ url: url.href, path: url.pathname, query: [...url.searchParams], headers, text: body, body: parsed });
            state.beforeWrite?.(parsed, url);
            return writeAnswer(state, url, () => apply(parsed, url));
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}

/** Rows of a paged list for the page asked: `pageKey` / `sizeKey` name the query parameters, pages count from 1. */
function pageOf(rows, url, pageKey, sizeKey) {
    const page = Number(url.searchParams.get(pageKey));
    const size = Number(url.searchParams.get(sizeKey));
    return rows.slice((page - 1) * size, page * size);
}

// ---------------------------------------------------------------------------------------------------------------------
// 满减

export const M1 = '7100000000000000001';
export const M2 = '7100000000000000002';
export const M3 = '7100000000000000003';
export const M_NUM = '7100000000000004'; // a row whose activity_id the fake sends as a JSON number

export const moneyoffRows = () => [
    { activity_id: M1, merchant_activity_id: '7200000000000000001', activity_name: '测试满减甲', activity_type: 2, discount_type: 1, discounts: [{ condition_value: '2', discount: '95' }], start_time: 1893456000, end_time: 1893542400, activity_status: 2, has_failed_operation: false },
    { activity_id: M2, merchant_activity_id: '7200000000000000002', activity_name: '测试满减乙', activity_type: 1, discount_type: 3, discounts: [{ condition_value: 10000, discount: 500 }], start_time: 1893542400, end_time: 1893628800, activity_status: 1 },
    { activity_id: M3, activity_name: '测试满减丙', activity_type: 2, discount_type: 1, activity_status: 3 },
    { activity_id: 7100000000000004, activity_name: '测试满减丁', activity_type: 2, discount_type: 1, activity_status: 2 },
];

export const freshMoneyoff = (write = 'ok', extra = {}) => ({ rows: moneyoffRows(), write, writes: [], reads: 0, after: 4, ...extra });

export const moneyoffListAnswer = (state, url) => {
    const rows = pageOf(state.rows, url, 'page', 'pageSize');
    return { code: 0, msg: 'success', st: 0, data: { total: state.rows.length, page: Number(url.searchParams.get('page')), size: Number(url.searchParams.get('pageSize')), ...(rows.length ? { data: rows } : {}) } };
};

export function moneyoffPlatform(state) {
    return promoPlatform(state, {
        readPath: '/marketing/activity/v1/query_full_discount_activity',
        writePath: '/marketing/activity/v2/disable_product_activity',
        readAnswer: (url) => moneyoffListAnswer(state, url),
        apply: (body) => {
            const row = state.rows.find((r) => String(r.activity_id) === String(body?.activity_id));
            if (!row || ![1, 2].includes(row.activity_status)) return false;
            row.activity_status = state.after;
            return true;
        },
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// 单品直降 / 限时限量购

export const L1 = '7300000000000000001';
export const L2 = '7300000000000000002';
export const L3 = '7300000000000000003';
export const C_OLD = '7400000000000000009'; // a legacy activity: no merchant_activity_id, only a campaign id

export const limitsalesRows = () => [
    { merchant_activity_id: L1, campaign_id: '7400000000000000001', title: '测试直降甲', campaign_status: 2, shop_stype: 2, business_code: 'OrdinaryTimeBuy', begin_time: '2030-01-01 00:00:00', end_time: '2030-02-01 00:00:00', products: [{ product_id: '3000000000000000001', product_name: '测试商品甲', cover: 'https://img.example.invalid/a.png' }], product_total: 1 },
    { merchant_activity_id: L2, campaign_id: '7400000000000000002', title: '测试直降乙', campaign_status: 1, shop_stype: 3, business_code: 'LimitTime' },
    { merchant_activity_id: L3, campaign_id: '7400000000000000003', title: '测试直降丙', campaign_status: 4, shop_stype: 1, business_code: '' },
    { merchant_activity_id: '', campaign_id: C_OLD, title: '测试旧版秒杀', campaign_status: 2, shop_stype: 1, business_code: '' },
];

export const freshLimitsales = (write = 'ok', extra = {}) => ({ rows: limitsalesRows(), write, writes: [], reads: 0, after: 3, ...extra });

export const limitsalesListAnswer = (state, url) => ({
    code: 0, msg: 'success', data: { flash_list: pageOf(state.rows, url, 'page', 'pageSize'), is_newcome: false }, total: state.rows.length,
});

export function limitsalesPlatform(state) {
    return promoPlatform(state, {
        readPath: '/marketing/promotion/v1/listFlashWithTimeLimit',
        writePath: '/marketing/promotion/v1/setFlashStatus',
        readAnswer: (url) => limitsalesListAnswer(state, url),
        apply: (body) => {
            const row = state.rows.find((r) => r.merchant_activity_id !== '' && String(r.merchant_activity_id) === String(body?.activity_id));
            if (!row || body.status !== 2 || ![1, 2].includes(row.campaign_status)) return false;
            row.campaign_status = state.after;
            return true;
        },
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// 优惠券

export const K1 = '7500000000000000001';
export const K2 = '7500000000000000002';
export const K3 = '7500000000000000003';
export const K4 = '7500000000000000004';

export const couponRows = () => [
    { coupon_meta_id: K1, coupon_name: '测试券甲', status: 3, support_type: 1, favoured_type: 43, threshold: 10000, credit: 1000, coupon_source: 1, start_apply_time: 1893456000, end_apply_time: 1893542400, period_type: 1, start_time: 1893456000, expire_time: 1893542400, applied_amount: 3, total_amount: 100, used_amount: 1, max_apply_times: 1 },
    { coupon_meta_id: K2, coupon_name: '测试券乙', status: 13, support_type: 5, favoured_type: 22, credit: 500 },
    { coupon_meta_id: K3, coupon_name: '测试券丙', status: 4, support_type: 1, favoured_type: 41, discount: 90 },
    { coupon_meta_id: K4, coupon_name: '测试券丁', status: 3, support_type: 1, favoured_type: 43, apply_record: [{ activity_info: { name: '测试平台活动', activity_id: '7600000000000000001', activity_apply_url: 'https://example.invalid/a' } }] },
];

export const freshCoupons = (write = 'ok', extra = {}) => ({ rows: couponRows(), write, writes: [], reads: 0, after: 2, ...extra });

/** The coupon list answer: with templateIds, only those coupons (the page's 优惠券ID search). */
export const couponListAnswer = (state, url) => {
    const ids = url.searchParams.get('templateIds');
    const rows = ids === null ? state.rows : state.rows.filter((r) => ids.split(',').includes(String(r.coupon_meta_id)));
    return { code: 0, msg: 'success', data: pageOf(rows, url, 'page', 'size'), total: rows.length, exceed: false, max_amount_limit: 0 };
};

export function couponPlatform(state) {
    return promoPlatform(state, {
        readPath: '/marketing/coupons/v1/list',
        writePath: (p) => p.startsWith('/marketing/coupons/v1/shopcoupons/'),
        readAnswer: (url) => couponListAnswer(state, url),
        apply: (body, url) => {
            const id = url.pathname.slice('/marketing/coupons/v1/shopcoupons/'.length);
            const row = state.rows.find((r) => String(r.coupon_meta_id) === id);
            if (!row || body?.action !== 1 || ![1, 3, 13].includes(row.status)) return false;
            row.status = state.after;
            return true;
        },
    });
}
