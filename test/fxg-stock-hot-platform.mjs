// A stand-in for the 抖店 热卖预警 endpoints, behind a real PageTransport (see fxg-write-helpers.mjs): a stateful fake platform that answers only in the shapes the page's code
// reads — GET /order/alarm/getorderalarmsetting ({ data: { order_setting, host_sell_alarm_product_setting } }), and the three writes (POST /order/alarm/hotsellproductsetting and
// /order/alarm/operateproductsetting as form bodies, POST /order/alarm/editshopsetting as JSON) whose answers the page reads only for their business code. Not a test file (no ".test."
// in the name). Every id, name and number here is made up.

import { SITES } from '../src/sites.mjs';
import { LOGIN_ANSWER, SHOP, answered, identityAnswer, loseConnection, refusedBeforeStart, makePlatform } from './fxg-write-helpers.mjs';

export const P1 = '2000000000000000201';
export const P2 = '2000000000000000202';
export const P3 = '2000000000000000203';
export const A1 = '5100000000000001';
export const A2 = '5100000000000002';
export const NEW_ALERT = '5100000000000009';

/** The hot-sell rows the fake starts with: two products, alarm values, ids, names and status texts that all differ; ids as text and as a number. */
export const initialRows = () => [
    { id: A1, product_id: P1, product_name: '测试商品甲', product_image: 'https://example.invalid/a.png', alarm_count: 1500, operate_type: 1, product_status_desp: '售卖中' },
    { id: 5100000000000002, product_id: 3000000000000003, product_name: '测试商品乙', product_image: 'https://example.invalid/b.png', alarm_count: '2500', operate_type: '2', product_status_desp: '已下架' },
];

/** A fresh fake state; `write` is what the next write does (see the switch below), `offValue` what the platform answers for a switch that is off. */
export const freshHot = (write = 'ok', extra = {}) => ({
    global: { on: true, count: 20000 }, offValue: 2, rows: initialRows(), write, writes: [], reads: 0, nextId: 9, ...extra,
});

/** The page-shaped answer of the settings read for a state. */
export function settingAnswer(state) {
    return {
        code: 0, msg: 'success',
        data: {
            order_setting: {
                hot_sell_alarm: state.global.on ? 1 : state.offValue, hot_sell_alarm_count: state.global.count,
                sell_out_alarm: 2, sell_out_alarm_count: 100, sell_out_alarm_sku: 2, sell_out_alarm_sku_count: 200,
            },
            host_sell_alarm_product_setting: state.rows,
        },
    };
}

/**
 * The fake platform. `state.write` picks what a write does: ok (applies it, answers success), ok-with-data, ignored (answers success, applies nothing), refuse (business error, applies nothing),
 * lost (applies it, loses the connection), lost-unapplied (loses the connection, applies nothing), empty (applies it, answers 200 with no body), wall (429), login, server-error (applies it, HTTP 500),
 * not-started (the page could not start the request), token-login / token-wall (the anti-forgery token step stops it).
 * `state.readAnswer(n)` may replace the answer of the n-th read; `state.onRead(n)` runs at every read and `state.beforeWrite(fields)` at every write, before it is applied (a test moves the state there).
 */
export function hotPlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        const path = url.pathname;
        if (path === '/order/alarm/getorderalarmsetting') {
            state.reads += 1;
            state.onRead?.(state.reads);
            return answered(url.href, state.readAnswer ? state.readAnswer(state.reads) : settingAnswer(state));
        }
        if (!['/order/alarm/hotsellproductsetting', '/order/alarm/operateproductsetting', '/order/alarm/editshopsetting'].includes(path)) return answered(url.href, { code: 999, msg: `unexpected ${path}` });
        const isJson = path === '/order/alarm/editshopsetting';
        const fields = isJson ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
        state.writes.push({ url: url.href, path, query: [...url.searchParams], headers, text: body, fields });
        state.beforeWrite?.(fields);
        const apply = () => {
            if (path === '/order/alarm/editshopsetting') {
                if (fields.setting_type !== 'hot_sell_alarm') return false;
                state.global = { on: fields.operate === 1, count: fields.alarm_count };
                return true;
            }
            if (path === '/order/alarm/operateproductsetting') {
                const at = state.rows.findIndex((r) => String(r.id) === fields.id);
                if (at < 0 || fields.operate_type !== '3') return false;
                state.rows.splice(at, 1);
                return true;
            }
            const count = Number(fields.alarm_count);
            if (fields.id !== undefined) {
                const row = state.rows.find((r) => String(r.id) === fields.id && String(r.product_id) === fields.product_id);
                if (!row) return false;
                row.alarm_count = count;
                return true;
            }
            if (state.rows.some((r) => String(r.product_id) === fields.product_id)) return false;
            state.rows.push({ id: `51000000000000${String(state.nextId).padStart(2, '0')}`, product_id: fields.product_id, product_name: '测试新增商品', alarm_count: count, operate_type: 1, product_status_desp: '售卖中' });
            state.nextId += 1;
            return true;
        };
        switch (state.write) {
            case 'ok': return apply() ? answered(url.href, { code: 0, msg: 'success' }) : answered(url.href, { code: 40002, msg: '设置失败' });
            case 'ok-with-data': return apply() ? answered(url.href, { code: 0, msg: 'success', data: {} }) : answered(url.href, { code: 40002, msg: '设置失败' });
            case 'ignored': return answered(url.href, { code: 0, msg: 'success' });
            case 'refuse': return answered(url.href, { code: 40001, msg: `预警设置失败 ${state.shop ?? SHOP}` });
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
    });
}
