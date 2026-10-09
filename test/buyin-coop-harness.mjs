// Harness for the tests of the 百应 cooperation-loop write commands (test/buyin-coop-*.test.mjs). Not a test file.
//
// The transport is the REAL PageTransport (counting, `outcomeUnknown`, the request result shapes of pageRequest) with a stand-in for the debugging
// connection, driven through the makeTransport hook of main(): every run counts the transports it made and closed, so a test can assert that no
// path leaks one (and that a usage error made none). The platform behind it is a fake that answers ONLY the shapes the page's code or a capture
// shows, and every id, name and number in it is made up.

import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';

export const SITE = SITES.buyin;
export const SHOP = '9100000000000001';
export const USER = '9200000000000001';

/** A made-up 19-digit id from a base and a number: distinct bases keep the kinds of id apart in a fixture. */
export const idOf = (base, n) => String(BigInt(base) * 1000000000000000000n + BigInt(n));
export const planId = (n) => idOf(4, n);
export const productId = (n) => idOf(1, n);
export const promotionId = (n) => idOf(2, n);
export const orderId = (n) => idOf(5, n);
export const creatorId = (n) => idOf(6, n);

export const envelope = (data, extra = {}) => ({ st: 0, code: 0, msg: '', data, extra: { log_id: 'log-made-up', now: 1790000000 }, ...extra });

/** What pageRequest resolves with for an answered request. */
export const answered = (payload, body, { status = 200, text } = {}) => ({
    sent: true, status, responseURL: payload.url, contentType: 'application/json', text: text ?? JSON.stringify(body), headerNames: ['content-type'], iframeXhrNative: null,
});

/**
 * How a WRITE answers, by `state.write`:
 *   'ok'      applies it and answers as the page reads it          'ignored'  answers ok but applies nothing (apply(false))
 *   'refuse'  a business refusal, nothing applied                   'lost'     applies it, then the connection to the page fails
 *   'empty'   applies it, answers an empty 200                      'wall'     answers HTTP 429
 *   'login'   a business answer saying the login is gone            'st'       code 0 but st 2001 (the page's own success test fails)
 *   'unsent'  the page refuses to start the request (sent:false)    'strange'  ok plus a failure-looking part no command has a reading for
 * `apply(really)` changes the fake's state (really === false: 'ignored') and returns the answer's `data`.
 */
export function writeAnswer(state, payload, apply, { top = {} } = {}) {
    if (state.write === 'unsent') return { sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest', iframeXhrNative: null };
    if (state.write === 'wall') return answered(payload, {}, { status: 429 });
    if (state.write === 'refuse') return answered(payload, { st: 2001, code: 2001, msg: `操作失败 ${state.shop}`, data: {} });
    if (state.write === 'login') return answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} });
    const data = apply(state.write !== 'ignored');
    if (state.write === 'lost') throw Object.assign(new Error('the DevTools connection closed before Runtime.evaluate answered'), { code: 'CDP_CLOSED' });
    if (state.write === 'empty') return answered(payload, null, { text: '' });
    if (state.write === 'st') return answered(payload, { st: 2001, code: 0, msg: '', data, ...top });
    if (state.write === 'strange') return answered(payload, envelope({ ...data, error_list: [{ note: 'x' }] }, top));
    return answered(payload, envelope(data, top));
}

/**
 * A fake platform: `state` (the command's model), `handle(payload)` answers requests. `routes(payload, url, state)` answers everything
 * except the identity check; a route may return undefined to say "not mine". Every request is logged as "METHOD /path".
 */
export function makePlatform(state, routes) {
    const platform = Object.assign(state, { log: [], writes: [], reads: [] });
    platform.shop ??= SHOP;
    platform.write ??= 'ok';
    platform.handle = (payload) => {
        const url = new URL(payload.url);
        platform.log.push(`${payload.method} ${url.pathname}`);
        if (url.pathname === '/index/getUser') return answered(payload, envelope({ shop_id: platform.shop, login_user_id: USER }));
        const body = payload.body === null || payload.body === undefined ? null : payload.body;
        const answer = routes(payload, url, platform, body);
        if (answer !== undefined) return answer;
        return answered(payload, { st: 999, code: 999, msg: `unexpected ${payload.method} ${url.pathname}`, data: null });
    };
    return platform;
}

/** The debugging connection stand-in: only Runtime.evaluate of pageRequest matters, and its payload is read back out of the expression. */
function fakeConn(platform) {
    return {
        on: () => () => {},
        close() {},
        async send(method, params) {
            if (method !== 'Runtime.evaluate') return {};
            const at = params.expression.lastIndexOf('({"method":"');
            const payload = JSON.parse(params.expression.slice(at + 1, -1));
            return { result: { value: platform.handle(payload) } };
        },
    };
}

/** A makeTransport hook that hands out the real PageTransport over the fake connection and counts how many were made and closed (`made` lists the transports themselves). */
export function transportHook(platform) {
    const count = { made: 0, closed: 0, ledger: [], transports: [] };
    const make = (site) => {
        count.made += 1;
        const t = new PageTransport({ site, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => count.ledger.push(l), note() {} });
        t.conn = fakeConn(platform);
        const close = t.close.bind(t);
        t.close = () => { count.closed += 1; close(); };
        count.transports.push(t);
        return t;
    };
    return { count, make };
}

/**
 * Run `dy buyin <name> …argv` through main() with the module under test; returns what the terminal saw and how many transports were made / closed, and how many the COMMAND itself
 * left open (`leaked`). main() closes, in its own `finally`, every page transport a command forgot to close — through the same counting wrapper — so `closed` alone always equals `made`
 * and could never fail; `leaked` is read at the moment the command's own run() ends (returns or throws), before that cleanup.
 */
export async function run(name, module, argv, platform, { env = {}, noHook = false, now = undefined } = {}) {
    // The debugging endpoint is ALWAYS a closed port here: a run that reached for a browser would fail loudly and never touch a real one.
    const runEnv = { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env };
    const out = [];
    const err = [];
    const hook = transportHook(platform);
    let leaked = 0;
    const watched = {
        ...module,
        async run(opts, ctx) {
            try {
                return await module.run(opts, ctx);
            } finally {
                leaked += hook.count.transports.filter((t) => t.conn !== null).length;
            }
        },
    };
    const code = await main(['buyin', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: runEnv, commands: { buyin: { [name]: watched } },
        ...(noHook ? {} : { makeTransport: hook.make }), ...(now === undefined ? {} : { now }),
    });
    const text = out.join('');
    return {
        code, out: text, err: err.join(''), made: hook.count.made, closed: hook.count.closed, leaked, ledger: hook.count.ledger,
        json: () => JSON.parse(text), platform,
    };
}

export const item = (r, id) => r.json().items.find((it) => it.targetId === id);
export const postCount = (platform) => platform.writes.length;

/**
 * What the --help of EVERY write command of this loop must say about its own status (the four levels are stated as they are, and a reader is not led to believe the request is
 * confirmed or that http is an option): the request is evidence grade B; `--transport http` is refused as a usage error; real execution is not authorized; the command has never been run
 * against the real platform. And it does not advertise the http transport or its session options, which a write does not have.
 */
export function assertWriteHelp(help, name) {
    assert.match(help, /evidence grade B/, `${name}: the help says the request is evidence grade B`);
    assert.match(help, /--transport http is refused as a usage error/, `${name}: the help says --transport http is refused as a usage error`);
    assert.match(help, /real execution is NOT\s+authorized/, `${name}: the help says real execution is not authorized`);
    assert.match(help, /never been run against the real\s+platform/, `${name}: the help says the command has never been run against the real platform`);
    assert.doesNotMatch(help, /--session-file|--session-from/, `${name}: the help advertises a session option a write does not have`);
    assert.doesNotMatch(help, /http — sent by this process/, `${name}: the help advertises the http transport a write refuses`);
    assert.match(help, /--expect-shop-id/, `${name}: the identity precheck flags stay in the help`);
}

/**
 * The whole matrix of "nothing leaks": every run closed as many transports as it made, AND the command itself had closed them all by the time its own run() ended (a transport left to
 * main()'s cleanup is a leak of the command, which a count of closes cannot see: see run()).
 */
export const balanced = (r) => r.made === r.closed && r.leaked === 0;

// ---------------------------------------------------------------------------------------------------------------------
// The 推广管理 main table (captured shape) with made-up values, the read-back source of the sample-rule writes.

/** An apply_sample_conf with the 19 keys every captured row carried; the numbers are all different, so a reader that swaps two of them is caught. */
export const sampleConf = (over = {}) => ({
    apply_style: 2, buy_style: 2, buy_volume_limit: 11, buy_volume_sug: 12, sale_30_day: 7, fans_num: 3, level: 4, default_sus_audit: 1, high_potential_kol: 0,
    operate_free_type: 5, can_apply_style: true, can_buy_style: true, must_buy_sample: false, is_cross_border: false, is_virtual_product: false, is_free_tex: false,
    match_sample: true, is_supermarket_pop: false, default_free_sample: true, ...over,
});

/** A row of the main table with the keys of the captured answer (each with its own value) and the given conf. */
export function deliveredRow(n, conf = sampleConf(), over = {}) {
    return {
        promotion_id: promotionId(n), product_id: productId(n), title: `测试商品${n}`, cover: `https://example.invalid/cover-${n}.jpg`,
        first_cate_v2: { id: 20000 + n, name: '测试类目' }, price: 8800 + n, origin_price: 9900 + n, is_haitao: false, status: 2, return_ratio: -10000,
        cos_ratio: 21 + n, strategy_id: idOf(3, n), cos_ratio_low: 8, cos_ratio_up: 47, cos_ratio_sug: '19', similar_prd_count: '4', apply_sample_conf: conf,
        seven_day_gmv: 5100 + n, seven_day_order_num: 31 + n, seven_day_kol_num: 41 + n,
        cos_info: { cos_ratio: 21 + n, exist_ladder_cos: false, exist_fixed_cos: true, cos_ratio_types: [1], all_cos_ratio_type: 1 },
        strategy_info: { kol_type: [1], all_strategy_id: idOf(3, n), strategy_kol_num: 1, kol_infos: [] },
        over_limit: false, is_channel_main_product: false, open_status: 2,
        all_cos_ratio_data: [{ cos_range: [8, 47], cos_ratio_type: 1, cos_ratio_range_normal: [8, 47], cos_ratio_range_ad: [] }],
        ...over,
    };
}

/** The answer of the main table for a product search: the rows whose product id was asked (all rows when `filter` is false), as the page's list answers. */
export function deliveredAnswer(payload, rows, { filter = true } = {}) {
    const url = new URL(payload.url);
    const asked = (url.searchParams.get('product_info') ?? '').split(',').filter(Boolean);
    const size = Number(url.searchParams.get('pageSize'));
    const hit = filter && asked.length > 0 ? rows.filter((r) => asked.includes(r.product_id)) : rows;
    return answered(payload, { st: 0, code: 0, msg: '', data: hit.slice(0, size).map((r) => structuredClone(r)), total: hit.length, current: 1, page_size: size, extra: { log_id: 'log-made-up', now: 1790000000 } });
}
