// A fake platform for the custom stock alarm rule commands' tests (stock-alarms, stock-alarm-set, stock-alarm-delete). Not a test file (no ".test." in the name):
// node --test test/*.test.mjs does not run it. It sits BEHIND the real PageTransport (fxg-write-helpers.mjs) and answers only in the shapes the page's code reads
// (stock-alarm-common.mjs's header): the rules list { data: [rows], total }, the business code of POST batch_edit / batch_del, and the product preview
// (GET /product/tproduct/previewDetail { data: { spec_prices } }, the read the page's SKU picker makes) that says which SKUs a product has. Every id, name and number is made up.

import { LOGIN_ANSWER, OTHER_SHOP, SHOP, answered, identityAnswer, loseConnection, makePlatform, refusedBeforeStart } from './fxg-write-helpers.mjs';
import { SITES } from '../src/sites.mjs';

export { OTHER_SHOP, SHOP };
export const P1 = '2000000000000000201';
export const P2 = '2000000000000000202';
export const P3 = '2000000000000000203';
export const S11 = '1734000000000011';
export const S12 = '1734000000000012';
export const S21 = '1734000000000021';
export const S31 = '1734000000000031';
export const A1 = '8000000000000101'; // P1's product-level rule
export const A2 = 8000000000000102; // S11's SKU-level rule, sent by the platform as a JSON number
export const A3 = '8000000000000103'; // P2's product-level rule
export const OTHER_PRODUCT = '2000000000000000999'; // where the 'other-product' mode files a rule it creates

/** The rules the platform holds at the start: a product rule with both types, a SKU rule, a product rule with one type. */
export function initialRules() {
    return new Map([
        [A1, { alarm_id: A1, product_id: P1, product_name: '测试商品甲', product_status: 0, sku_id: null, sku_desc: null, settings: [{ alarm_type: 1, alarm_threshold: '100' }, { alarm_type: 3, alarm_threshold: '5.5' }] }],
        [String(A2), { alarm_id: A2, product_id: P1, product_name: '测试商品甲', product_status: 0, sku_id: S11, sku_desc: '红色/M', settings: [{ alarm_type: 1, alarm_threshold: '20' }] }],
        [A3, { alarm_id: A3, product_id: P2, product_name: '测试商品乙', product_status: 1, sku_id: null, sku_desc: null, settings: [{ alarm_type: 1, alarm_threshold: '7' }] }],
    ]);
}

/** The SKUs each product lists in its preview (what the page's SKU picker offers): S11 and S12 under P1, S21 under P2, S31 under P3. */
export function initialSkus() {
    return new Map([[P1, [S11, S12]], [P2, [S21]], [P3, [S31]]]);
}

export const rowOf = (r) => ({
    custom_alarm_id: r.alarm_id, product_info: { pic: 'https://example.invalid/p.png', product_id: r.product_id, product_name: r.product_name, product_status: r.product_status },
    ...(r.sku_id === null ? {} : { sku_info: { sku_id: r.sku_id, sku_desc: r.sku_desc } }),
    alarm_setting: r.settings.map((s) => ({ ...s })),
});

export const freshAlarms = (write = 'ok', extra = {}) => ({
    rules: initialRules(), skus: initialSkus(), write, writes: [], lists: 0, listUrls: [], previews: 0, previewUrls: [], nextId: 8000000000000200, ...extra,
});

/**
 * The platform. `state.write` picks what a write does; `state.listAnswer(rows, url)` may change what the list says; `state.wallFrom = n` makes the n-th list request (and every later one) a 429.
 * What a batch_edit does to a rule that exists is NOT known from the page's code (its own words only say that a type configured again is overwritten), so the fake has all the
 * readings: 'ok' MERGES by alarm type, 'replace-all' REPLACES the rule's whole list with the request's list (what the page's edit dialog, which submits the whole list and has a
 * delete button per entry, would imply), 'drops-type-3' merges and then loses the shortage-rate type whatever the request said (a platform that misreads it), 'other-product' files a
 * rule it creates under another product than the one named. `state.cascade = true` makes a batch_del of a product-level rule also remove the SKU-level rules under that product (the page's own
 * confirmation text does not say whether the platform does). The product preview answers from `state.skus` (product id -> SKU ids; a product it does not know has no SKUs);
 * `state.previewAnswer(url)` may change what it says and `state.previewWall = true` makes it a 429.
 */
export function alarmPlatform(state) {
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/product/tproduct/previewDetail') {
            state.previews += 1;
            state.previewUrls.push(url.href);
            if (state.previewWall) return answered(url.href, {}, { status: 429 });
            if (state.previewAnswer) return answered(url.href, state.previewAnswer(url));
            const productId = url.searchParams.get('product_id');
            const ids = state.skus.get(productId) ?? [];
            return answered(url.href, {
                code: 0, msg: 'success',
                data: { product_id: productId, spec_prices: ids.map((id, i) => ({ id, price: 1990 + i, stock_num: 5 + i, sell_properties: [{ value_name: `规格${i + 1}` }] })) },
            });
        }
        if (url.pathname === '/stock/alarm/custom_setting_list') {
            state.lists += 1;
            state.listUrls.push(url.href);
            state.onList?.(state.lists, url);
            if (state.wallFrom !== undefined && state.lists >= state.wallFrom) return answered(url.href, {}, { status: 429 });
            const productIds = url.searchParams.has('product_id_list') ? url.searchParams.get('product_id_list').split(',') : null;
            const skuIds = url.searchParams.has('sku_id_list') ? url.searchParams.get('sku_id_list').split(',') : null;
            const name = url.searchParams.get('product_name');
            const all = [...state.rules.values()].filter((r) => (productIds === null || productIds.includes(r.product_id)) && (skuIds === null || (r.sku_id !== null && skuIds.includes(r.sku_id)))
                && (name === null || r.product_name.includes(name)));
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            const rows = all.slice(page * size, (page + 1) * size).map(rowOf);
            const answer = { code: 0, msg: 'success', data: rows, total: all.length };
            return answered(url.href, state.listAnswer ? state.listAnswer(rows, url, all.length) : answer);
        }
        if (url.pathname === '/stock/alarm/custom/batch_edit' || url.pathname === '/stock/alarm/custom/batch_del') {
            const b = JSON.parse(body);
            state.writes.push({ url: url.href, path: url.pathname, query: [...url.searchParams], headers, text: body, body: b });
            const isEdit = url.pathname.endsWith('batch_edit');
            const apply = (skip = false) => {
                if (skip) return;
                if (isEdit) {
                    for (const target of b.product_sku_id_list) {
                        const skuId = target.sku_id === undefined ? null : String(target.sku_id);
                        const existing = [...state.rules.values()].find((r) => r.product_id === String(target.product_id) && r.sku_id === skuId);
                        if (existing) {
                            if (state.write === 'replace-all') existing.settings = b.alarm_setting.map((s) => ({ ...s }));
                            else {
                                for (const s of b.alarm_setting) { const i = existing.settings.findIndex((x) => x.alarm_type === s.alarm_type); if (i >= 0) existing.settings[i] = { ...s }; else existing.settings.push({ ...s }); }
                                // a platform that misreads the request: it applies the change and loses the shortage-rate type, whatever the request carried
                                if (state.write === 'drops-type-3') existing.settings = existing.settings.filter((s) => s.alarm_type !== 3);
                            }
                        } else {
                            const id = String(state.nextId);
                            state.nextId += 1;
                            state.rules.set(id, {
                                alarm_id: id, product_id: state.write === 'other-product' ? OTHER_PRODUCT : String(target.product_id), product_name: '测试商品', product_status: 0, sku_id: skuId,
                                sku_desc: skuId === null ? null : '规格', settings: b.alarm_setting.map((s) => ({ ...s })),
                            });
                        }
                    }
                } else {
                    for (const id of b.custom_alarm_ids) {
                        const gone = state.rules.get(String(id));
                        state.rules.delete(String(id));
                        // a platform that takes the SKU-level rules of a product along with its product-level rule
                        if (state.cascade && gone && gone.sku_id === null) {
                            for (const [key, r] of [...state.rules]) if (r.product_id === gone.product_id && r.sku_id !== null) state.rules.delete(key);
                        }
                    }
                }
            };
            switch (state.write) {
                case 'ok': case 'replace-all': case 'drops-type-3': case 'other-product': apply(); return answered(url.href, { code: 0, msg: 'success' });
                case 'ok-with-data': apply(); return answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'ignored': return answered(url.href, { code: 0, msg: 'success' });
                case 'refuse': return answered(url.href, { code: 40001, msg: `预警规则保存失败 ${state.shop ?? SHOP}` });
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
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}
