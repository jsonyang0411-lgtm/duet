// Shared helpers for the 抖店 create-product tests. Not a test file (no ".test." in the name): node --test test/*.test.mjs does not run it.
// Every id, name, number and text here is made up.
//
// The platform is a stand-in that lives BEHIND the real PageTransport: a fake DevTools connection answers Runtime.evaluate, so the transport's own
// bookkeeping (request counting, the ledger, outcomeUnknown, the result shapes) is the real one. The fake reads the request the page would have made out of
// the evaluated expression, so a test sees exactly what the command sent.
//
// THE FAKE PLATFORM ANSWERS ONLY IN THE SHAPES THE PAGE'S CODE SHOWS (create-schema.mjs holds the account of that code; no capture holds any of them):
//   POST /product/tproduct/getSchema   { context } → { code: 0, data: { model: { <id>: { label, required, value, … } }, actions, context, global } }
//   POST /product/tproduct/addWithSchema?check_status=<1|2>   → { code: 0, data: { product_id } }
// It keeps the products it created and answers a getSchema for them from what it stored, so a read-back is a real read of the fake's state.

import { DyError } from '../src/errors.mjs';
import { main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';

export const SHOP = '9100000000000001';
export const OTHER_SHOP = '9100000000000002';
const SITE = SITES.fxg;

/** The request the page transport was asked to make, from the expression it evaluated. */
export function payloadOf(expression) {
    const at = expression.lastIndexOf(')({"method"');
    if (at < 0) throw new Error('not a pageRequest expression');
    return JSON.parse(expression.slice(at + 2, -1));
}

/** pageRequest's result for an answered request. */
export function answered(url, body, { status = 200, text } = {}) {
    return {
        sent: true, status, responseURL: url, contentType: 'application/json', text: text ?? JSON.stringify(body), headerNames: ['content-type'], iframeXhrNative: null,
    };
}

export const LOGIN_ANSWER = { code: 10008, msg: '登录信息已失效，请重新登录~' };

/** The Content-Type the stand-in for shared change SC-1 gives a multipart request on its way to the fake page (a real browser writes its own, with a boundary). */
export const MULTIPART_TEST_TYPE = 'application/x-dy-test-multipart';

/**
 * A real PageTransport with a STAND-IN for the shared change SC-1 (handoff/w4-qc-assets-sc1.patch: the page transport sends a request's `multipart` parts as a FormData and says so
 * with `supportsMultipart`). A build without SC-1 cannot send a file body, so the stand-in hands the parts to the fake page as JSON text in the body — what the fake platform decodes
 * is exactly the parts the command built (fields in order, files as base64 with their own name and type). The request's own `multipart` member is dropped on the way, so the stand-in
 * behaves the same whether or not the real transport has SC-1 by the time this runs. Everything else — counting, the ledger, outcomeUnknown — is the real transport's.
 */
export class MultipartPageTransport extends PageTransport {
    get supportsMultipart() { return true; }

    request(req, opts) {
        if (req.multipart === undefined) return super.request(req, opts);
        const { multipart, ...rest } = req;
        return super.request({ ...rest, headers: [...req.headers, ['Content-Type', MULTIPART_TEST_TYPE]], body: JSON.stringify(multipart) }, opts);
    }
}

/** A page transport that says it cannot send a file body — a build without SC-1, whether or not the real transport has it by the time this runs. */
export class PlainPageTransport extends PageTransport {
    get supportsMultipart() { return false; }
}

/**
 * A fake platform. `handle({ url, method, headers, body, payload })` answers one request with a pageRequest-shaped result (or throws to lose the
 * connection). `requests` lists every request in order. `transport()` makes a real PageTransport over it, counted in `made` and `closed`;
 * with `{ multipart: true }` it is the MultipartPageTransport above (a build that has SC-1), with `{ multipart: false }` the PlainPageTransport (one that does not).
 */
export function makePlatform(handle, { multipart } = {}) {
    const requests = [];
    const ledger = [];
    const platform = {
        requests, ledger, made: 0, closed: 0,
        /** requests that are not GET (a write, or a POST read): method and path */
        get posts() { return requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${new URL(r.url).pathname}`); },
        transport() {
            platform.made += 1;
            const t = new (multipart === true ? MultipartPageTransport : multipart === false ? PlainPageTransport : PageTransport)({ site: SITE, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => ledger.push(l), note() {} });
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

/** Run the CLI over a platform; `commands` is the io.commands hook (the commands need not be registered). */
export async function runCli(argv, platform, commands, { env = {}, now = () => 1790000000000 } = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
        env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env }, makeTransport: () => platform.transport(), commands, now,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

/** The identity answer of the fake platform (the identity precheck and the shop read both ask the shop-info endpoint). */
export const identityAnswer = (url, shop = SHOP) => answered(url.href, { code: 0, msg: '', data: { shopId: shop } });

/** A pageRequest result for a request the page refused to start. */
export const refusedBeforeStart = { sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest', iframeXhrNative: null };

/** Lose the connection to the page after the request was handed over. */
export function loseConnection() {
    throw new DyError('CDP_CLOSED', 'the DevTools connection closed before Runtime.evaluate answered');
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The publish form of the fake platform

export const SALT = 'salt-x3'; // p_id: its last digit from 2 to 4 is 3, so the signature is three rounds of base64
export const SIGN_KEY = 'signKeyTest';
export const P_KEY = Buffer.from(SIGN_KEY).toString('base64').split('').reverse().join('');
export const GLOBAL = { edit_sign_info: { p_id: SALT, p_key: P_KEY } };

export const CATEGORY = '77001';
export const SOURCE = '3000000000000000001';
export const SOURCE_B = '3000000000000000002';
const NEW_ID = '3000000000000000501';

/**
 * The values of a stored product: what the fake keeps and what a getSchema of it shows. Every field has its own value, and every value has the type the page's
 * own declaration gives it (create-types.mjs): pic is a list of { url }, a price is text, a stock a number, the category's ids numbers.
 */
export const sourceValues = (over = {}) => ({
    goods_category: { first_cid: 10, second_cid: 100, third_cid: 77001, fourth_cid: 0, first_cname: '测试一级类目', second_cname: '测试二级类目', third_cname: '测试三级类目', fourth_cname: '', category_leaf_id: 77001 },
    title: '测试商品标题原文一二三四五六七八九十',
    pic: [{ url: 'tos-cn-i-test/pic-a' }, { url: 'tos-cn-i-test/pic-b' }],
    sku_detail: [
        { id: 'sku-a', sku_id: 'sku-a', price: '10.00', stock: 10, spec_detail_ids: ['1', '2'], internal: 'x' },
        { id: 'sku-b', sku_id: 'sku-b', price: '20.00', stock: 5, spec_detail_ids: ['1', '3'], internal: 'y' },
    ],
    freight_id: '7000001',
    brand_id: null,
    description: '测试描述',
    ...over,
});

/** The model of a getSchema answer for `values` (the nodes of a made-up category: their labels, flags and rules are invented). */
export function formModel(values) {
    return {
        goods_category: { label: '商品类目', required: true, disabled: true, value: values.goods_category },
        title: {
            label: '商品标题', required: true, value: values.title,
            rules: [
                { type: 'max_length', value: 60, message: '标题最长30个汉字', extra: { chinese_word: true } },
                { type: 'min_length', value: 10, message: '标题至少5个汉字', extra: { chinese_word: true } },
            ],
        },
        pic: {
            label: '商品主图', required: true, value: values.pic,
            rules: [{ type: 'array_min_length', value: 1, message: '至少一张主图' }, { type: 'max_input_num', value: 5, message: '最多五张' }],
        },
        sku_detail: {
            label: '规格明细', required: true, value: values.sku_detail,
            columns: [{ key: 'price', label: '价格' }, { key: 'stock', label: '库存' }, { key: 'internal', label: '内部', available: false }],
        },
        freight_id: { label: '运费模板', required: true, value: values.freight_id },
        brand_id: { label: '品牌', required: false, value: values.brand_id },
        description: { label: '商品描述', value: values.description },
        hidden_field: { label: '隐藏字段', available: false, value: 'hidden-value' },
        session: { value: { token: 'session-token-made-up' } },
    };
}

/** The platform's action rules of the made-up form: one depends on the title, one on the category (a refetch), one runs on load. */
export const ACTIONS = [
    { id: 'act-title', type: 'js_handler', trigger_type: 'auto', content: { dependencies: ['$model.title'], target: '$model.description', fulfill: { value: '1' } } },
    { id: 'act-refetch', type: 'refetch', trigger_type: 'auto', content: { dependencies: ['$model.goods_category'], request: { method: 'POST', url: '/product/tproduct/refetchSchema' } } },
    { id: 'act-init', type: 'js_handler', trigger_type: 'auto', content: { init: true, dependencies: ['$model.sku_detail'], target: '$model.brand_id', fulfill: { available: true } } },
];

const clone = (v) => structuredClone(v);

/**
 * The stateful fake. `state` is what a test sets up and inspects:
 *   shop           the shop the session belongs to (default SHOP); shopAnswer(url) replaces the shop-info answer
 *   sources        Map(product id → values) of the products that exist (a copy source, or a created product)
 *   categories     Set of leaf category ids the platform knows
 *   mode           what an addWithSchema does (see the switch): ok | refuse | lost | lost-unapplied | empty | ignored | no-id | zero-id | huge-id | bad-id |
 *                  wall | login | verify | server-error | not-started | token-login | token-wall | signature-wrong | title-changed | price-changed | numbers-as-text |
 *                  other-product-readback | row1-changed (the SECOND sku row's stock is changed by the platform) | description-changed (an action rule's target moves) |
 *                  brand-changed (an unrelated node moves) | dropped-node (the platform stores no freight_id)
 *   requireSignature  true: the platform refuses a request without the request_extra signature (default: it does not require it)
 *   writes         every addWithSchema request the fake saw: { query, body, headers }
 *   schemaGets     every getSchema context the fake saw
 *   reads          number of getSchema requests answered
 *   noEcho         true: a getSchema of a product does not name it at all (neither the answer's context nor a product_id node)
 *   noContextEcho  true: the answer's context does not name the product (the form's product_id node still does)
 *   noProductNode  true: the form has no product_id node (the answer's context still names the product)
 *   noGlobal       true: the schema answer carries no `global`
 *   global         replaces the answer's `global`
 *   actions        replaces the answer's actions
 *   model          (values, kind) => model — replaces the form of the fake
 */
export function createPlatform(state) {
    state.writes ??= [];
    state.edits ??= [];
    state.edited ??= [];
    state.schemaGets ??= [];
    state.sources ??= new Map();
    state.categories ??= new Set([CATEGORY]);
    state.mode ??= 'ok';
    state.reads ??= 0;
    state.created ??= [];
    const answerSchema = (url, context, values, echoProduct) => {
        const ctx = { category_id: values.goods_category ? String(values.goods_category.category_leaf_id) : null, operation_type: context.operation_type ?? 'normal', model_type: 'normal', feature: context.feature, gray_components: ['gray-a'] };
        if (echoProduct && !state.noContextEcho) ctx.product_id = context.product_id;
        const model = state.model ? state.model(values, context) : formModel(values);
        // the page's own edit-or-create switch is the form's product_id node: a form served for a product carries it
        if (echoProduct && !state.noProductNode && model.product_id === undefined) model.product_id = { label: '商品ID', value: context.product_id };
        return answered(url.href, {
            code: 0, msg: 'success',
            data: { model, actions: state.actions ?? ACTIONS, context: ctx, ...(state.noGlobal ? {} : { global: state.global ?? GLOBAL }) },
        });
    };
    return makePlatform(({ url, headers, body }) => {
        if (url.pathname === '/shopuser/cb/price/shopInfo') return state.shopAnswer ? state.shopAnswer(url) : identityAnswer(url, state.shop ?? SHOP);
        if (url.pathname === '/product/tproduct/getSchema') {
            const asked = JSON.parse(body);
            const { context } = asked;
            state.schemaGets.push(context);
            (state.schemaBodies ??= []).push(asked);
            state.reads += 1;
            if (state.schemaAnswer) return state.schemaAnswer(url, context);
            if (context.product_id !== undefined) {
                const values = state.sources.get(context.product_id);
                if (values === undefined) return answered(url.href, { code: 50001, msg: '商品不存在' });
                if (state.mode === 'other-product-readback' && state.created.length + state.edited.length > 0) return answerSchema(url, { ...context, product_id: SOURCE_B }, values, true);
                return answerSchema(url, context, values, !state.noEcho);
            }
            const copy = context.feature?.copy_product_id;
            if (context.operation_type === 'fast_publish' && copy !== undefined) {
                const values = state.sources.get(copy);
                if (values === undefined) return answered(url.href, { code: 50001, msg: `商品不存在 ${state.shop ?? SHOP}` });
                return answerSchema(url, context, values, false);
            }
            if (context.category_id !== undefined) {
                if (!state.categories.has(context.category_id)) return answered(url.href, { code: 50002, msg: '类目不存在或不是叶子类目' });
                return answerSchema(url, context, blankValues(context.category_id), false);
            }
            return answered(url.href, { code: 50003, msg: 'context names nothing' });
        }
        if (url.pathname === '/product/tproduct/addWithSchema' || url.pathname === '/product/tproduct/editWithSchema') {
            const editing = url.pathname === '/product/tproduct/editWithSchema';
            const parsed = JSON.parse(body);
            (editing ? state.edits : state.writes).push({ query: [...url.searchParams], body: parsed, rawBody: body, headers, url: url.href });
            switch (state.mode) {
                case 'wall': return answered(url.href, {}, { status: 429 });
                case 'login': return answered(url.href, LOGIN_ANSWER);
                case 'verify': return answered(url.href, { code: 400012, msg: '请完成验证', data: { need_verify: true, verify_uuid: 'verify-uuid-made-up' } });
                case 'refuse': return answered(url.href, { code: 40001, msg: `标题含违禁词 ${state.shop ?? SHOP}` });
                case 'server-error': return answered(url.href, { code: 50000, msg: 'busy' }, { status: 500 });
                case 'not-started': return refusedBeforeStart;
                case 'token-login': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 302, headerNames: ['location'], redirect: { to: 'https://fxg-sso.jinritemai.com/login', location: 'https://fxg-sso.jinritemai.com/login' }, responseURL: 'https://fxg-sso.jinritemai.com/login' } };
                case 'token-wall': return { sent: false, stage: 'csrf-handshake', error: 'token step', handshake: { sent: true, status: 429, headerNames: [], responseURL: `${SITE.origin}/getSecsdkCsrfToken` } };
                default: break;
            }
            // the platform's own checks: the signature and the mode
            const extra = parsed.request_extra;
            if (state.requireSignature === true) {
                const value = extra?.[SIGN_KEY];
                let plain = null;
                if (typeof value === 'string') {
                    const rounds = Number(value[5]);
                    plain = `${value.slice(0, 5)}${value.slice(6)}`;
                    for (let i = 0; i < rounds; i += 1) plain = Buffer.from(plain, 'base64').toString('latin1');
                }
                if (plain !== `${state.shop ?? SHOP}${SALT}` || state.mode === 'signature-wrong') return answered(url.href, { code: 40010, msg: '请求校验失败' });
            }
            if (String(parsed.check_status) !== url.searchParams.get('check_status')) return answered(url.href, { code: 40011, msg: 'check_status differs' });
            const values = editing ? { ...(state.sources.get(parsed.product_id) ?? {}) } : {};
            if (editing && !state.sources.has(parsed.product_id)) return answered(url.href, { code: 50001, msg: '商品不存在' });
            for (const [id, node] of Object.entries(parsed.schema.model)) values[id] = node.value;
            if (state.mode === 'title-changed') values.title = `${values.title}（平台改写）`;
            if (state.mode === 'row1-changed' && Array.isArray(values.sku_detail) && values.sku_detail[1]) values.sku_detail[1] = { ...values.sku_detail[1], stock: 999 };
            if (state.mode === 'description-changed') values.description = '测试描述（平台按规则重算）';
            if (state.mode === 'brand-changed') values.brand_id = { id: 'brand-x' };
            if (state.mode === 'dropped-node') delete values.freight_id;
            if (state.mode === 'price-changed' && Array.isArray(values.sku_detail) && values.sku_detail[0]) values.sku_detail[0].price = 1;
            if (state.mode === 'numbers-as-text') for (const [k, v] of Object.entries(values)) if (typeof v === 'number') values[k] = String(v);
            const id = editing ? parsed.product_id : `${NEW_ID.slice(0, -2)}${String(state.created.length + 1).padStart(2, '0')}`;
            const before = editing ? state.sources.get(id) : undefined;
            if (state.mode !== 'ignored') state.sources.set(id, values);
            if (editing) state.edited.push({ id, check_status: parsed.check_status, values });
            else state.created.push({ id, check_status: parsed.check_status, values });
            switch (state.mode) {
                case 'lost': return loseConnection();
                case 'lost-unapplied': if (editing) state.sources.set(id, before); else state.sources.delete(id); return loseConnection();
                case 'empty': return answered(url.href, null, { text: '' });
                case 'no-id': return editing ? answered(url.href, { code: 0, msg: 'success', data: {} }) : answered(url.href, { code: 0, msg: 'success', data: {} });
                case 'zero-id': return answered(url.href, { code: 0, msg: 'success', data: { product_id: '0' } });
                case 'bad-id': return answered(url.href, { code: 0, msg: 'success', data: { product_id: 'not-an-id' } });
                case 'huge-id': return answered(url.href, null, { text: `{"code":0,"msg":"success","data":{"product_id":${id}}}` });
                case 'other-id': return answered(url.href, { code: 0, msg: 'success', data: { product_id: SOURCE_B } });
                default: return answered(url.href, { code: 0, msg: 'success', data: { product_id: id } });
            }
        }
        return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
    });
}

/** The id the fake gives its Nth created product (1-based). */
export const createdId = (n) => `${NEW_ID.slice(0, -2)}${String(n).padStart(2, '0')}`;

/** A getSchema answer body for `values`: the fixture form, the platform's actions, a context and a global. */
export const schemaBody = (values = sourceValues(), over = {}) => ({
    code: 0, msg: 'success',
    data: { model: formModel(values), actions: ACTIONS, context: { category_id: CATEGORY, operation_type: 'normal', model_type: 'normal', gray_components: ['gray-a'] }, global: GLOBAL, ...over },
});

/** The values of a fresh form of a category: what the platform serves before anything is filled in. */
export function blankValues(category = CATEGORY) {
    return sourceValues({
        goods_category: { ...sourceValues().goods_category, third_cid: Number(category), category_leaf_id: Number(category) }, title: '', pic: [], sku_detail: [], freight_id: null, description: '',
    });
}
