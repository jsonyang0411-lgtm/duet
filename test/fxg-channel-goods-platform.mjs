// A fake 抖店 for the 渠道品 (channel goods) tests. Not a test file (no ".test." in the name): node --test test/*.test.mjs does not run it. Every id, name, URL, number and text here is made up.
//
// The platform is a stand-in that lives BEHIND the real PageTransport: a fake DevTools connection answers Runtime.evaluate, so the transport's own bookkeeping (request counting, the
// ledger, outcomeUnknown, the result shapes) is the real one. The fake answers ONLY in the shapes the page's code reads (docs: the header of src/commands/fxg/channel-goods-common.mjs):
// the shop flags, the drawer's list, the config, the price check, the create, the 渠道商品管理 list, the detail read, the binding reads and the bind, the status and the delete. It keeps
// state, so a read after a write sees the write (or, with `listLag`, does not see it yet); a `state.<x>` mode makes one request answer something else.

import { DyError } from '../src/errors.mjs';
import { main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';

export const SHOP = '9100000000000001';
export const OTHER_SHOP = '9100000000000002';
const SITE = SITES.fxg;

export const MAIN = '3000000000000000101';
export const MAIN2 = '3000000000000000102';
export const SKU_A = '3100000000000000201';
export const SKU_B = '3100000000000000202';
export const SKU_C = '3100000000000000203'; // status 1: not in the page's preselection
export const SKU_D = '3100000000000000204'; // of MAIN2
/** The channel product ids the fake hands out, in order (16 digits: a number the page can send with Number()). */
export const CHANNEL_IDS = ['7200000000000001', '7200000000000002', '7200000000000003', '7200000000000004'];
export const UIDS = ['5100000000000001', '5100000000000002', '5100000000000003', '5100000000000004', '5100000000000005'];
export const LINK = 'https://haohuo.example.com/views/product/item2?id=3000000000000000101&channel_id=7200000000000001&channel_type=4&origin_type=123';

export const payloadOf = (expression) => {
    const at = expression.lastIndexOf(')({"method"');
    if (at < 0) throw new Error('not a pageRequest expression');
    return JSON.parse(expression.slice(at + 2, -1));
};

export function answered(url, body, { status = 200, text } = {}) {
    return { sent: true, status, responseURL: url, contentType: 'application/json', text: text ?? JSON.stringify(body), headerNames: ['content-type'], iframeXhrNative: null };
}
export const ok = (url, data, extra = {}) => answered(url.href, { code: 0, msg: 'success', data, ...extra });
export const LOGIN_ANSWER = { code: 10008, msg: '登录信息已失效，请重新登录~' };
export const refusedBeforeStart = { sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest', iframeXhrNative: null };
export function loseConnection() {
    throw new DyError('CDP_CLOSED', 'the DevTools connection closed before Runtime.evaluate answered');
}
const identityAnswer = (url, shop) => answered(url.href, { code: 0, msg: '', data: { shopId: shop } });

/** A fake platform over the real PageTransport: `handle` answers one request with a pageRequest-shaped result (or throws to lose the connection). */
export function makePlatform(handle) {
    const requests = [];
    const platform = {
        requests, made: 0, closed: 0,
        transport() {
            platform.made += 1;
            const t = new PageTransport({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: () => {}, note() {} });
            t.conn = {
                on: () => () => {},
                close() {},
                async send(method, params) {
                    if (method !== 'Runtime.evaluate') return {};
                    const payload = payloadOf(params.expression);
                    const record = { method: payload.method, url: payload.url, headers: payload.headers, body: payload.body };
                    requests.push(record);
                    const value = await handle({ ...record, url: new URL(payload.url), payload });
                    return { result: { value } };
                },
            };
            const close = t.close.bind(t);
            t.close = () => { platform.closed += 1; close(); };
            return t;
        },
    };
    return platform;
}

/** Run the CLI over a platform, a command that is not registered through io.commands, a clock and a sleep that waits for nothing (and is counted in `sleeps`). */
export async function runCli(argv, platform, commands, { env = {}, now = () => 1790000000000, sleeps = [] } = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        // (a stand-in for stdout that behaves like a Writable: a --format ndjson run waits for the write callback)
        stdout: { write: (s, callback) => { out.push(s); if (callback) setImmediate(callback, null); return true; } }, stderr: { write: (s) => err.push(s) },
        env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env }, makeTransport: () => platform.transport(), commands, now, sleep: async (ms) => { sleeps.push(ms); },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), sleeps };
}

// -------------------------------------------------------------------------------------------------------------------------
// The data

const specDetail = () => [
    { id: 1, name: '颜色', spec_values: [{ id: 11, name: '红色', img_url: 'https://img.example.com/red.png' }, { id: 12, name: '蓝色' }] },
    { id: 2, name: '尺码', spec_values: [{ id: 21, name: 'M', img_url: null }] },
];
export const skuOf = (id, extra = {}) => ({
    sku_id: id, code: `CODE-${id.slice(-3)}`, status: 0, name: id === SKU_B ? '蓝色/M' : '红色/M', cargo_id: `cargo-${id.slice(-3)}`, spec_detail_ids: [11, 21],
    sku_main: { price: id === SKU_B ? 2999 : 1999, stock: 50, total_stock: 50, remain_assignable_stock: id === SKU_B ? 8 : 40 }, sku_channel: { price: 0, stock_num: 0 }, ...extra,
});
export const configData = (main = MAIN, over = {}) => ({
    main_product_info: {
        product: {
            product_id: main, name: '测试主品标题', name_subject: '测试主品标题', img: 'https://img.example.com/main.png', category_id: 20000, product_type: 0,
            img_url_list: ['https://img.example.com/1.png', 'https://img.example.com/2.png'], detail_brief_img_list: ['https://img.example.com/d1.png', 'https://img.example.com/d2.png'],
            freight_id: 8800000001, spec_detail: specDetail(), support_spec_img: true, is_multi_time_stock: false,
        },
        sku: main === MAIN ? [skuOf(SKU_A), skuOf(SKU_B), skuOf(SKU_C, { status: 1 })] : [skuOf(SKU_D)],
    },
    can_create_kol_channel: true, cannot_kol_reason: '', title_rule: { max_length: 60, min_length: 0, name_prefix_max_length: 12 }, platform_prefix: '', platform_chan_prod_limit: '300', ...over,
});
const mainRowOf = (id, p) => ({
    product_id: id, name: '测试主品标题', status: 0, check_status: 3, channel_product_num: p.channelProductNum, discount_price: 1999, sell_num: 0, stock_num: 50,
    operations: p.ops,
});

/** The operations a channel product's row offers in each state (the page's keys; statuses are the platform's words). */
export const opsOf = (status) => {
    const enable = (key) => ({ key, name: key, status: 'enable', reason: '' });
    const disable = (key, reason = '') => ({ key, name: key, status: 'disable', reason });
    const hidden = (key) => ({ key, name: key, status: 'hidden', reason: '' });
    if (status === 2) return [enable('copy_url'), hidden('online'), enable('offline'), disable('delete', '如不再需要渠道品，请下架后删除'), enable('edit'), enable('preview')];
    if (status === 0) return [enable('copy_url'), enable('online'), hidden('offline'), enable('delete'), enable('edit'), enable('preview')];
    return [enable('copy_url'), hidden('online'), disable('offline', '审核中的渠道品暂不能下架'), disable('delete', '审核中的渠道品暂不能删除'), enable('edit'), enable('preview')];
};

export function freshState(over = {}) {
    return {
        shop: SHOP,
        flags: { enable_sale_channel_shop: true },
        products: new Map([
            [MAIN, { channelProductNum: 0, ops: [{ key: 'sale_channel', name: '新建渠道品', status: 'enable', reason: '' }, { key: 'edit', name: '编辑', status: 'enable', reason: '' }] }],
            [MAIN2, { channelProductNum: 0, ops: [{ key: 'sale_channel', name: '新建渠道品', status: 'enable', reason: '' }] }],
        ]),
        configs: new Map(), config: {}, // per-product answers of get_channel_config (a missing one is configData(id, config))
        verify: { verdict: 'pass', texts: [] }, add: 'ok', newStatus: 4, listLag: 0, previewMode: 'ok',
        channels: new Map(), nextChannel: 0, writes: [], reads: { list: 0, channelList: 0, config: 0, verify: 0, preview: 0 },
        authors: new Map(UIDS.map((u) => [u, { ok: true }])), authorsDetail: { isSpecial: false, scope: 0, channels: 0, isCreated: true }, // (scope 1 and 3 read 全部达人 for the page, 2 is another channel product's 全部达人; 0 is neither)
        special: new Set(), bind: 'ok', statusMode: 'ok', removeMode: 'ok', ...over,
    };
}

/** The platform's row of a channel product (the fields the page reads). */
export function channelRow(ch, state) {
    const row = {
        main_product_id: ch.main, channel_id: ch.id, channel_type: ch.type, is_kol_exclusive: ch.exclusive, channel_combined_name: '测试渠道品', name: '测试渠道品', status: ch.status, check_status: state.reviewReads && (state.reads?.preview ?? 0) < state.reviewReads ? 2 : 0,
        start_time: ch.start, end_time: ch.end, share_main_stock: ch.shareStock, price_follow_main: ch.priceFollow, stock: ch.skus.reduce((a, s) => a + (s.stock ?? 0), 0), remain_stock: ch.skus.reduce((a, s) => a + (s.stock ?? 0), 0),
        min_price: 19.99, max_price: 29.99, product_url: `${LINK}&x=1`, product_url_for_copy: ch.link, operations: state.opsOverride?.(ch) ?? opsOf(ch.status),
        must_edit_before_online: ch.mustEdit === true, channel_not_consistent: ch.notConsistent === true,
    };
    // the custom title prefix the create sent (the real list carries name_prefix on every row; here only on a channel product made with one, so the older rows stay as they were)
    if (ch.namePrefix) row.name_prefix = ch.namePrefix;
    if (state.noOperations) delete row.operations;
    return row;
}

/** A channel product that already exists (for the tests of bind, status and delete). */
export function addChannel(state, { main = MAIN, type = 4, exclusive = false, status = 2, start = '', end = '', bound = [], skus = [[SKU_A, 1999, 5]] } = {}) {
    const id = CHANNEL_IDS[state.nextChannel];
    state.nextChannel += 1;
    const ch = {
        id, main, type, exclusive, status, start, end, shareStock: false, priceFollow: false, bound: [...bound], link: LINK,
        skus: skus.map(([sku, price, stock]) => ({ sku_id: sku, price, stock })),
    };
    state.channels.set(id, ch);
    state.products.get(main).channelProductNum += 1;
    return ch;
}

const body = (r) => (r.body === null || r.body === undefined ? null : JSON.parse(r.body));

/** The handler: every path the commands use. `state.<x>` modes say what a request answers instead of its normal answer. */
export function channelPlatform(state) {
    return makePlatform((r) => {
        const { url } = r;
        const q = (k) => url.searchParams.get(k);
        switch (url.pathname) {
            case '/shopuser/cb/price/shopInfo': return identityAnswer(url, state.shop);
            case '/product/tproduct/isInAllowlist': {
                const names = (q('list_name') ?? '').split(',');
                state.allowAsked = names;
                return ok(url, state.flagsRaw ?? [...new Set(names)].map((n) => ({ list_name: n, is_allow: state.flags[n] ?? false })));
            }
            case '/product/tproduct/list': {
                state.reads.list += 1;
                state.onList?.(state.reads.list);
                if (state.listMode === 'login') return answered(url.href, LOGIN_ANSWER);
                if (state.listMode === 'wall') return answered(url.href, {}, { status: 429 });
                const id = q('id_name_code');
                state.lastMainQuery = [...url.searchParams];
                const p = state.products.get(id);
                if (state.listMode === 'other-row') return answered(url.href, { code: 0, msg: '', data: [mainRowOf(MAIN2, state.products.get(MAIN2))], total: 1 });
                const rows = p === undefined || state.offSale === id ? [] : [mainRowOf(id, p)];
                return answered(url.href, { code: 0, msg: '', data: rows, total: rows.length });
            }
            case '/product/tproduct/get_channel_config': {
                state.reads.config += 1;
                state.onConfig?.(state.reads.config);
                const id = q('main_product_id');
                if (state.configMode === 'error') return answered(url.href, { code: 50000, msg: '配置查询失败' });
                if (state.configMode === 'no-skus') return ok(url, { ...configData(id), main_product_info: { product: configData(id).main_product_info.product } });
                const data = state.configs.get(id) ?? configData(id, state.config);
                if (state.mirrorImages) {
                    // a platform that hands the same image out from another of its CDN hosts with every read (seen on the first real answers)
                    const mirrored = JSON.parse(JSON.stringify(data));
                    const host = (u) => (typeof u === 'string' && u !== '' ? u.replace(/^https:\/\/[^/]+/, `https://p${state.reads.config % 2 === 1 ? 3 : 9}-aio.img.example.com`) : u);
                    const product = mirrored.main_product_info.product;
                    product.img_url_list = product.img_url_list.map(host);
                    product.detail_brief_img_list = product.detail_brief_img_list.map(host);
                    for (const item of product.spec_detail ?? []) for (const value of item.spec_values ?? []) value.img_url = host(value.img_url);
                    return ok(url, mirrored);
                }
                if (!state.signImages) return ok(url, data);
                // a platform that signs the image addresses it hands out: another signature with every read
                const signed = JSON.parse(JSON.stringify(data));
                const sign = (u) => (typeof u === 'string' && u !== '' ? `${u}?x-expires=${1790000000 + state.reads.config}&x-signature=sig${state.reads.config}` : u);
                const product = signed.main_product_info.product;
                product.img_url_list = product.img_url_list.map(sign);
                product.detail_brief_img_list = product.detail_brief_img_list.map(sign);
                for (const item of product.spec_detail ?? []) for (const value of item.spec_values ?? []) value.img_url = sign(value.img_url);
                return ok(url, signed);
            }
            case '/product/tproduct/verify_channel_sku_price': {
                state.reads.verify += 1;
                state.verifyBody = body(r);
                state.verifyQuery = [...url.searchParams];
                if (state.verify.status === 'error') return answered(url.href, { code: 51001, msg: state.verify.msg ?? '价格校验异常' });
                if (state.verify.status === 'login') return answered(url.href, LOGIN_ANSWER);
                if (state.verify.noVerdict) return ok(url, {});
                if (state.verify.badVerdict) return ok(url, { verify_result: 1 });
                return ok(url, {
                    verify_result: state.verify.verdict, exist_price_lower_than_main: state.verify.lower ?? false,
                    hit_price_verify_rule_items: state.verify.texts.length ? [{ tip_text: state.verify.texts[0], price_verify_detail_items: state.verify.texts.slice(1).map((t) => ({ verify_detail_desc: t })) }] : [],
                });
            }
            case '/product/tproduct/add_channel_product': {
                const b = body(r);
                state.writes.push({ path: 'add', url: url.href, query: [...url.searchParams], headers: r.headers, text: r.body, body: b });
                state.onAdd?.(b);
                const make = () => {
                    const id = CHANNEL_IDS[state.nextChannel];
                    state.nextChannel += 1;
                    const ch = {
                        id, main: String(b.main_product_id), type: b.channel_type, exclusive: b.is_kol_exclusive, status: state.newStatus, start: b.start_time, end: b.end_time, shareStock: b.share_main_stock,
                        priceFollow: b.price_follow_main, bound: [], link: LINK, namePrefix: b.name_prefix,
                        skus: b.sku_channel.map((s) => ({ sku_id: s.sku_id, price: state.add === 'ignore-price' ? 0 : (s.price ?? 0), stock: state.add === 'ignore-stock' ? 0 : (b.share_main_stock ? 0 : (s.stock_num ?? 0) + s.incremental_stock_num) })),
                    };
                    state.channels.set(id, ch);
                    state.products.get(ch.main).channelProductNum += 1;
                    state.created = ch;
                    state.lagLeft = state.listLag;
                    return ch;
                };
                const answer = (ch, over = {}) => ok(url, {
                    channel: { channelId: Number(ch.id), channelType: ch.type }, product_id: ch.main, is_kol_exclusive: ch.exclusive, product_url: `${LINK}&x=1`, product_url_for_copy: ch.link, ...over,
                });
                switch (state.add) {
                    case 'ok': case 'ignore-price': case 'ignore-stock': return answer(make());
                    case 'string-id': return answer(make(), { channel: { channelId: state.created?.id ?? CHANNEL_IDS[state.nextChannel - 1], channelType: 4 } });
                    case 'no-channel': make(); return ok(url, { product_id: b.main_product_id });
                    case 'bad-channel-id': make(); return ok(url, { channel: { channelId: 'abc', channelType: 4 } });
                    case 'wrong-type': return answer(make(), { channel: { channelId: CHANNEL_IDS[state.nextChannel - 1], channelType: 3 } });
                    case 'wrong-product': return answer(make(), { product_id: MAIN2 });
                    case 'wrong-exclusive': return answer(make(), { is_kol_exclusive: !b.is_kol_exclusive });
                    case 'no-links': { const ch = make(); return ok(url, { channel: { channelId: Number(ch.id), channelType: ch.type }, product_id: ch.main, is_kol_exclusive: ch.exclusive }); }
                    case 'refuse': return answered(url.href, { code: 40001, msg: '渠道品创建失败：标题含违禁词' });
                    case 'lost': make(); return loseConnection();
                    case 'lost-unapplied': return loseConnection();
                    case 'empty': make(); return answered(url.href, null, { text: '' });
                    case 'wall': return answered(url.href, {}, { status: 429 });
                    case 'login': return answered(url.href, LOGIN_ANSWER);
                    case 'server-error': make(); return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
                    case 'not-started': state.writes.pop(); return refusedBeforeStart; // the page never started the request: the platform did not see it
                    case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITE.origin}/getSecsdkCsrfToken` } };
                    default: return answered(url.href, { code: 999, msg: `unknown add mode ${state.add}` });
                }
            }
            case '/product/tproduct/list_channel_product': {
                state.reads.channelList += 1;
                state.lastChannelQuery = [...url.searchParams];
                state.onChannelList?.(state.reads.channelList);
                if (state.channelListMode === 'login') return answered(url.href, LOGIN_ANSWER);
                if (state.channelListMode === 'wall') return answered(url.href, {}, { status: 429 });
                if (state.channelListMode === 'not-a-list') return answered(url.href, { code: 0, msg: '', data: {}, total: 0 });
                let rows = [...state.channels.values()];
                if (state.channelListMode !== 'ignore-filters') {
                    if (q('main_product_id') !== null) rows = rows.filter((c) => c.main === q('main_product_id'));
                    if (q('channel_id') !== null) rows = rows.filter((c) => c.id === q('channel_id'));
                    if (q('status') !== null && q('status') !== '-1') rows = rows.filter((c) => String(c.status) === q('status'));
                    // a platform that reads a request without a status as the value 0 (已下架): the page never makes one, so the commands must not either
                    if (q('status') === null && state.absentStatusMeansOffline) rows = rows.filter((c) => c.status === 0);
                    if (q('kol_id') !== null) rows = rows.filter((c) => c.bound.includes(q('kol_id')));
                }
                // the list does not show the new channel product for the first `listLag` reads that would hold it
                if (state.lagLeft > 0 && state.created !== undefined && rows.some((c) => c.id === state.created.id)) {
                    state.lagLeft -= 1;
                    rows = rows.filter((c) => c.id !== state.created.id);
                }
                const page = Number(q('page'));
                const size = Number(q('pageSize'));
                const first = (page - 1) * size;
                const shown = rows.slice(first, first + size).map((c) => channelRow(c, state));
                // a part of the first row of the answer is broken (the tests of the strict readers)
                if (shown.length > 0) {
                    if (state.listRowEdit === 'no-type') delete shown[0].channel_type;
                    if (state.listRowEdit === 'no-exclusive') for (const row of shown) delete row.is_kol_exclusive;
                    if (state.listRowEdit === 'status-text') shown[0].status = String(shown[0].status);
                    // a row that shows something else than the create asked for, one part at a time
                    if (state.listRowEdit === 'wrong-type') for (const row of shown) row.channel_type = 3;
                    if (state.listRowEdit === 'wrong-exclusive') for (const row of shown) row.is_kol_exclusive = !row.is_kol_exclusive;
                    if (state.listRowEdit === 'wrong-start') for (const row of shown) row.start_time = '2030-01-01 00:00:00';
                    if (state.listRowEdit === 'wrong-end') for (const row of shown) row.end_time = '2030-01-02 00:00:00';
                    if (state.listRowEdit === 'wrong-follow') for (const row of shown) row.price_follow_main = !row.price_follow_main;
                    if (state.listRowEdit === 'wrong-share') for (const row of shown) row.share_main_stock = !row.share_main_stock;
                    if (state.listRowEdit === 'wrong-prefix') for (const row of shown) row.name_prefix = '【别人专属】';
                    if (state.listRowEdit === 'no-prefix') for (const row of shown) delete row.name_prefix;
                    if (state.listRowEdit === 'big-id') shown[0].channel_id = 9007199254740993;
                }
                if (state.listRowEdit === 'not-a-list') return answered(url.href, { code: 0, msg: '', data: {}, total: rows.length });
                const total = state.channelListMode === 'bad-total' ? rows.length + 5 : rows.length;
                return answered(url.href, { code: 0, msg: '', data: shown, total });
            }
            case '/product/tproduct/preview_channel_product': {
                state.reads.preview += 1;
                state.lastPreviewQuery = [...url.searchParams];
                if (state.previewMode === 'error') return answered(url.href, { code: 50000, msg: '详情查询失败' });
                if (state.previewMode === 'wall') return answered(url.href, {}, { status: 429 });
                const ch = state.channels.get(q('channel_id'));
                if (ch === undefined) return answered(url.href, { code: 40004, msg: '渠道品不存在' });
                state.onPreview?.(state.reads.preview, ch);
                if (state.previewMode === 'no-skus') return ok(url, { channel_id: ch.id });
                let held = ch.skus;
                // a platform whose channel product holds other SKUs than the ones that were asked for: one more (the main product's other SKU), or one fewer
                if (state.previewMode === 'extra-sku' || state.previewMode === 'extra-sku-unavailable') held = [...held, ...[SKU_A, SKU_B].filter((id) => !held.some((s) => s.sku_id === id)).slice(0, 1).map((sku_id) => ({ sku_id, price: 0, stock: 0, unavailable: state.previewMode === 'extra-sku-unavailable' }))];
                if (state.previewMode === 'drop-sku') held = held.slice(0, -1);
                return ok(url, {
                    channel_id: ch.id, channel_type: ch.type, price_follow_main: ch.priceFollow, share_main_stock: ch.shareStock, start_time: ch.start, end_time: ch.end,
                    // what the quick-edit modals read too (fxg channel-goods-update): the state, the title parts, and what the main product can still give each SKU
                    main_product_id: ch.main, status: ch.status, check_status: 3, channel_config: ch.exclusive ? 3 : 1, is_kol_exclusive: ch.exclusive, name: '测试渠道品', name_prefix: ch.namePrefix ?? '', platform_prefix: null,
                    sku_channel: held.map((s) => ({ sku_id: s.sku_id, status: s.unavailable ? 1 : 0, name: '红色/M', sku_main: { price: 1999, remain_assignable_stock: state.remain?.[s.sku_id] ?? 40 }, sku_channel: { price: state.previewMode === 'wrong-price' ? 1 : s.price, stock_num: state.previewMode === 'wrong-stock' ? 999 : state.reviewReads && state.reads.preview <= state.reviewReads ? 0 : s.stock } })),
                });
            }
            case '/product/tproduct/partial_update_channel_product': {
                // the list's quick edits (fxg channel-goods-update): a stock change by increments, 清空库存 (incremental_stock_mode false: the stock as sent), a price, the title prefix
                const b = body(r);
                state.writes.push({ path: 'partial', url: url.href, query: [...url.searchParams], text: r.body, body: b });
                state.onPartial?.(b);
                if (state.partialMode === 'refuse') return answered(url.href, { code: 40001, msg: '渠道品库存修改失败' });
                if (state.partialMode === 'lost') return loseConnection();
                const ch = state.channels.get(String(b.channel_id));
                if (ch === undefined) return answered(url.href, { code: 40004, msg: '渠道品不存在' });
                if (state.partialMode !== 'ignore') {
                    for (const item of b.sku_channel ?? []) {
                        const s = ch.skus.find((x) => String(x.sku_id) === String(item.sku_id));
                        if (s === undefined) continue;
                        if (b.incremental_stock_mode === true && item.incremental_stock_num !== undefined) s.stock = (s.stock ?? 0) + item.incremental_stock_num;
                        if (b.incremental_stock_mode === false && item.stock_num !== undefined) s.stock = item.stock_num;
                        if (item.price !== undefined) s.price = item.price;
                    }
                    if (b.price_follow_main !== undefined) ch.priceFollow = b.price_follow_main;
                    if (b.name_prefix !== undefined) ch.namePrefix = b.name_prefix;
                    if (state.partialMode === 'sold-one') ch.skus[0].stock -= 1; // a sale right after the write
                }
                return ok(url, {});
            }
            case '/product/tproduct/authors/detail':
                state.reads.detail = (state.reads.detail ?? 0) + 1;
                state.onDetail?.(state.reads.detail);
                if (state.detailMode === 'error') return answered(url.href, { code: 50000, msg: '详情失败' });
                return ok(url, state.detailMode === 'bad' ? { isSpecial: 'yes', scope: 1 } : state.authorsDetail);
            case '/product/tproduct/authors/bind': {
                const ch = state.channels.get(r.method === 'GET' ? q('channelID') : String(body(r).channelID));
                if (r.method === 'GET') {
                    state.reads.bound = (state.reads.bound ?? 0) + 1;
                    state.onBound?.(state.reads.bound);
                    state.lastBoundQuery = [...url.searchParams];
                    if (state.boundMode === 'error') return answered(url.href, { code: 50000, msg: '查询失败' });
                    if (state.boundMode === 'absent') return ok(url, {});
                    // a list that is shorter than the total the answer reports (the last talent is left out)
                    // the same, with the total as a text of digits
                    if (state.boundMode === 'short-text') return ok(url, { authors: (ch?.bound ?? []).slice(0, -1).map((u) => ({ authorID: u, nickname: '测试达人', appID: 1128 })), total: String(ch?.bound.length ?? 0) });
                    if (state.boundMode === 'short') return ok(url, { authors: (ch?.bound ?? []).slice(0, -1).map((u) => ({ authorID: u, nickname: '测试达人', appID: 1128 })), total: ch?.bound.length ?? 0 });
                    return ok(url, { authors: (ch?.bound ?? []).map((u) => ({ authorID: state.numericAuthors ? Number(u) : u, nickname: '测试达人', appID: 1128 })), total: ch?.bound.length ?? 0 });
                }
                const b = body(r);
                state.writes.push({ path: 'bind', url: url.href, query: [...url.searchParams], headers: r.headers, text: r.body, body: b });
                const applyAll = () => {
                    if (b.isSelfAll) { ch.allCreators = true; return; }
                    ch.bound = b.authorIDs.map(String);
                };
                switch (state.bind) {
                    case 'ok': applyAll(); return ok(url, {});
                    case 'ok-ignored': return ok(url, {});
                    case 'ok-all-scope': applyAll(); state.authorsDetail = { ...state.authorsDetail, scope: 3 }; return ok(url, {});
                    case 'failed': {
                        const bad = String(state.bindFailed ?? b.addAuthorIDs?.[0]);
                        const keep = { ...b, authorIDs: b.authorIDs.filter((u) => String(u) !== bad) };
                        if ((b.delAuthorIDs ?? []).map(String).includes(bad)) keep.authorIDs.push(bad); // a removal the platform refused leaves the talent bound
                        if (!b.isSelfAll) ch.bound = keep.authorIDs.map(String);
                        return ok(url, { failed: [{ authorID: bad, nickname: '测试达人' }], reasons: ['该达人已绑定该商品的其他渠道品'], urls: ['https://example.com/create-plan'] });
                    }
                    case 'failed-nobody': return ok(url, { failed: [{ nickname: '测试达人' }], reasons: ['x'], urls: [] });
                    case 'failed-stranger': return ok(url, { failed: [{ authorID: UIDS[4] }], reasons: ['x'], urls: [] });
                    case 'refuse': return answered(url.href, { code: 40002, msg: '达人绑定失败' });
                    case 'lost': applyAll(); return loseConnection();
                    case 'wall': return answered(url.href, {}, { status: 429 });
                    case 'login': return answered(url.href, LOGIN_ANSWER);
                    default: return answered(url.href, { code: 999, msg: `unknown bind mode ${state.bind}` });
                }
            }
            case '/product/tproduct/authors/byIds': {
                state.lastByIds = [...url.searchParams];
                if (state.byIdsMode === 'error') return answered(url.href, { code: 50000, msg: '校验失败' });
                const ids = (q('IDs') ?? '').split(',');
                const failed = {};
                const legal = {};
                for (const id of ids) {
                    const a = state.authors.get(id);
                    if (a === undefined) failed[id] = '达人不存在';
                    else if (!a.ok) failed[id] = a.reason ?? '达人暂无生效中的佣金策略';
                    else legal[id] = { authorID: id, nickname: '测试达人', appID: 1128, authorType: '达人', cosType: '佣金率', cos: '10%' };
                }
                if (state.byIdsMode === 'silent') delete legal[ids[ids.length - 1]];
                if (state.byIdsMode === 'wrong-id') for (const k of Object.keys(legal)) legal[k].authorID = UIDS[4];
                return ok(url, { failed, legal });
            }
            case '/product/tproduct/authors/special': {
                state.reads.special = (state.reads.special ?? 0) + 1;
                const kw = q('keyword');
                return ok(url, { authors: state.special.has(kw) ? [{ authorID: kw, nickname: '测试达人' }] : [], total: state.special.has(kw) ? 1 : 0 });
            }
            case '/product/tproduct/update_channel_product_status': {
                const b = body(r);
                state.writes.push({ path: 'status', url: url.href, query: [...url.searchParams], headers: r.headers, text: r.body, body: b });
                const ch = state.channels.get(String(b.channel_id));
                const apply = () => { ch.status = b.status; };
                switch (state.statusMode) {
                    case 'ok': apply(); return ok(url, {});
                    case 'ignored': return ok(url, {});
                    case 'to-review': ch.status = 4; return ok(url, {});
                    case 'refuse': return answered(url.href, { code: 40003, msg: '当前状态不允许操作' });
                    case 'lost': apply(); return loseConnection();
                    case 'wall': return answered(url.href, {}, { status: 429 });
                    case 'login': return answered(url.href, LOGIN_ANSWER);
                    default: return answered(url.href, { code: 999, msg: `unknown status mode ${state.statusMode}` });
                }
            }
            case '/product/tproduct/remove_channel_product': {
                const b = body(r);
                state.writes.push({ path: 'remove', url: url.href, query: [...url.searchParams], headers: r.headers, text: r.body, body: b });
                const id = String(b.channel_id);
                const apply = () => { state.channels.delete(id); };
                switch (state.removeMode) {
                    case 'ok': apply(); return ok(url, {});
                    case 'ignored': return ok(url, {});
                    case 'refuse': return answered(url.href, { code: 40005, msg: '请先下架渠道品' });
                    case 'lost': apply(); return loseConnection();
                    case 'wall': return answered(url.href, {}, { status: 429 });
                    case 'login': return answered(url.href, LOGIN_ANSWER);
                    default: return answered(url.href, { code: 999, msg: `unknown remove mode ${state.removeMode}` });
                }
            }
            default: return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        }
    });
}

/** "METHOD /path" of every request the platform saw. */
export const pathsOf = (platform) => platform.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
