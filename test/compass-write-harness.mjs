import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import * as followProduct from '../src/commands/compass/follow-product.mjs';
import * as unfollowProduct from '../src/commands/compass/unfollow-product.mjs';
import * as trackCompetitor from '../src/commands/compass/track-competitor.mjs';
import * as competitorFeature from '../src/commands/compass/competitor-feature.mjs';
import * as competitors from '../src/commands/compass/competitors.mjs';
import * as productList from '../src/commands/compass/product-list.mjs';
import * as productThresholds from '../src/commands/compass/product-thresholds.mjs';
import * as productThresholdsSet from '../src/commands/compass/product-thresholds-set.mjs';
import * as indexConfig from '../src/commands/compass/index-config.mjs';
import * as indexConfigSet from '../src/commands/compass/index-config-set.mjs';
import * as homepageModules from '../src/commands/compass/homepage-modules.mjs';
import * as homepageModulesSet from '../src/commands/compass/homepage-modules-set.mjs';
import { SITES } from '../src/sites.mjs';
import { PageTransport } from '../src/transport.mjs';
import { RANGE, pickerConfig } from './compass-picker-fixtures.mjs';

// The stand-in platform of the 罗盘 write tests (compass-follow, compass-competitor, compass-write): a fake transport that counts what it is asked,
// what it is asked to close and what the platform saw, and the stand-ins for the platform's follow / competitor / switch endpoints. Not a test
// file (no ".test." in the name), so node --test test/*.test.mjs does not run it. Every id, name and number here is made up, and the
// answers use only the shapes the page's code or a capture shows.


// The commands under test are not registered in src/cli.mjs by this module's owner (the main agent registers them), so they run through the
// `commands` test hook of main(); the transport is a stand-in that speaks the result shapes transport.mjs builds.

export const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');
export const COMMANDS = {
    compass: {
        'follow-product': followProduct, 'unfollow-product': unfollowProduct, 'track-competitor': trackCompetitor, 'competitor-feature': competitorFeature,
        'product-list': productList, competitors, 'product-thresholds': productThresholds, 'product-thresholds-set': productThresholdsSet,
        'index-config': indexConfig, 'index-config-set': indexConfigSet, 'homepage-modules': homepageModules, 'homepage-modules-set': homepageModulesSet,
    },
};
export const SHOP = '9100000000000001';
export const USER = '9200000000000001';
export const OTHER_SHOP = '9100000000000002';
export const P1 = '3000000000000000001';
export const P2 = '3000000000000000002';
export const P3 = '3000000000000000003';
export const S1 = '5000000001';
export const S2 = '5000000002';

export const ADD_PATH = '/compass_api/shop/product_card/common/add_focus_product';
export const DELETE_PATH = '/compass_api/shop/product_card/common/delete_focus_product';
export const LIST_PATH = '/compass_api/shop/product/product/product_list';
export const SET_PATH = '/compass_api/shop/common/competition/set_competition_item_status';
export const SHOPS_PATH = '/compass_api/shop/mall/competitor_management/competitor_list_v2';
export const PRODUCTS_PATH = '/compass_api/shop/product_card/competitive_product_analysis/competitive_product_list';
export const PERMISSION_PATH = '/compass_api/shop/common/competition/permission_detail';
export const IDENTITY_PATH = '/ecomauth/loginv1/get_account_info';
export const FEATURE_PATH = '/compass_api/shop/mall/competitor_management/shop_status';
export const MODIFY_PATH = '/compass_api/shop/mall/competitor_management/modify_shop_status';
export const THRESHOLD_GET_PATH = '/compass_api/shop/product_card/common/get_abnormal_threshold';
export const THRESHOLD_SET_PATH = '/compass_api/shop/product_card/common/set_abnormal_threshold';
export const INDEX_GET_PATH = '/compass_api/config_center/shop/index_config';
export const INDEX_SET_PATH = '/compass_api/config_center/shop/modify_index';
export const MODULE_GET_PATH = '/compass_api/shop/common/homepage/module_list';
export const MODULE_SET_PATH = '/compass_api/shop/common/homepage/modify_module_list';

/**
 * A stand-in for the transport of a run. `handle(entry, n, t)` answers: a JSON value (answered with HTTP 200), or `{ __result }` (a
 * transport result of its own shape: a wall, a request that never left …), or `{ __throw }` (the transport fails after counting the
 * request). `box` counts the transports made and closed; `sent` holds everything the platform was asked; `t.requests` counts what
 * was handed to it, like the real transports do.
 */
export function stage(handle) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    const make = () => {
        box.made += 1;
        const t = {
            kind: 'page',
            requests: 0,
            async request(req, o = {}) {
                t.requests += 1;
                const entry = {
                    method: req.method, url: new URL(req.url), body: req.body, bodyType: req.bodyType,
                    headers: Object.fromEntries(req.headers), purpose: o.purpose ?? 'request',
                };
                sent.push(entry);
                const out = handle(entry, sent.length, t);
                if (out && out.__throw) throw out.__throw;
                if (out && out.__result) return out.__result;
                return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
            },
            async evaluate() { return {}; },
            close() { box.closed += 1; },
        };
        return t;
    };
    return { sent, box, make, writes: () => sent.filter((s) => s.purpose === 'write') };
}

/** Runs one command with the lifecycle checked every time: what a run opens it closes, and a usage error opens nothing. */
export async function run(argv, platform, { env = {} } = {}) {
    const out = [];
    const err = [];
    if (platform) platform.stderrNow = () => err.join(''); // what the run has written to stderr so far, for a handler that is asked a question
    const madeBefore = platform?.box.made ?? 0;
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, makeTransport: platform?.make, commands: COMMANDS, now: NOW,
    });
    if (platform) {
        const label = argv.slice(1).join(' ');
        assert.equal(platform.box.closed, platform.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(platform.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

export const ok = (data) => ({ st: 0, msg: '', data });
export const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-compass-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
export const item = (r) => r.json().items[0];
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|${USER}|${OTHER_SHOP}`));

// ---- fixtures: the shop's product list (the shape `compass product-list` reads) -----------------------------------------------

export const P_INDEXES = productList.INDEXES;
export const nested = (name, iv) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: iv } } });
export const text = (s) => ({ cell_type: 1, children: [], value: { unit: 1, value_str: s } });

/**
 * One row of the product list. Every field of the row holds its OWN value (the id, the name, the abnormal flag and the follow flag
 * are four different texts), so a reader that took one for another would read a different state.
 */
export function listRow(id, { tracked = '', abnormal = '' } = {}) {
    const cells = {};
    P_INDEXES.forEach((name, i) => Object.assign(cells, nested(name, { value: { unit: 5, value: 100 + i * 7 }, extra_value: {} })));
    return {
        cell_info: {
            ...cells,
            product_info: {
                product_id_value: text(id), product_name_value: text('测试商品A'), product_image_value: text('https://example.invalid/p.png'),
                product_tags_value: text('测试标签'), shop_id_value: text('123456789'), abnormal_status_value: text(abnormal), is_tracked_value: text(tracked),
            },
            fluctuation_analysis: { fluctuation_analysis_index_values: { cell_type: 1, children: [], index_values: { extra_value: {}, value: { unit: 1, value_str: '' } } } },
        },
        extra: {},
    };
}
export const listAnswer = (rows, total = rows.length) => ({ st: 0, msg: '', data: rows, meta: [], page_result: { page_no: 1, page_size: 10, total } });

/**
 * The platform's product list and its follow / unfollow endpoints. `state.products` maps a product id to its is_tracked_value text;
 * `state.follow` decides what add_focus_product does and `state.unfollow` what delete_focus_product does:
 *   'ok'       applies it, answers { success: true }               'refuse'    answers { success: false, msg }, changes nothing
 *   'refuse-st' answers st 40001 with words, changes nothing       'lost'      applies it, then the connection drops
 *   'empty'    applies it, answers an empty 200                    'ignored'   answers { success: true } and changes nothing
 *   'wall'     answers 429                                         'no-flag'   applies it, answers data {} (no success flag)
 *   'text-flag' applies it, answers { success: "true" }            'token-login' the anti-forgery token step ends at a login page
 * `state.hook(n)` may change `state.products` before the n-th product-list read (someone else acting meanwhile).
 * The date configuration both commands read first (GET data_range_v2, before the product list is asked) is answered with the usual one - its last day with data is yesterday of NOW - or with `state.config`
 * (an answer object, a text, or { __result } for a transport result of its own shape: a wall); `state.configReads` counts the reads.
 */
export function followPlatform(state) {
    let lists = 0;
    const write = (e, mode, applied, refusal) => {
        const id = JSON.parse(e.body).product_id;
        state.bodies.push({ path: e.url.pathname, ...JSON.parse(e.body) });
        if (mode === 'token-login') {
            return { __result: { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 200, responseURL: 'https://compass.jinritemai.com/login', headerNames: [] } } };
        }
        if (mode === 'wall') return { __result: { sent: true, status: 429, text: '{}', responseURL: e.url.href, headerNames: [], signing: {} } };
        if (mode === 'refuse') return ok({ success: false, msg: `测试拒绝 ${SHOP}` });
        if (mode === 'refuse-st') return { st: 40001, msg: refusal };
        if (mode !== 'ignored' && Object.hasOwn(state.products, id)) state.products[id] = applied;
        if (mode === 'lost') return { __throw: Object.assign(new Error('the connection to the page failed'), { outcomeUnknown: true }) };
        if (mode === 'empty') return { __result: { sent: true, status: 200, text: '', responseURL: e.url.href, headerNames: [], signing: {} } };
        if (mode === 'no-flag') return ok({});
        if (mode === 'text-flag') return ok({ success: 'true' });
        return ok({ success: true, msg: '' });
    };
    return (e) => {
        const p = e.url.pathname;
        if (p === IDENTITY_PATH) return ok({ account_id: state.shop ?? SHOP, uid: USER });
        if (p === RANGE) {
            state.configReads = (state.configReads ?? 0) + 1;
            return state.config ?? pickerConfig();
        }
        if (p === LIST_PATH) {
            lists += 1;
            state.hook?.(lists);
            const key = e.url.searchParams.get('key_word');
            const rows = Object.entries(state.products).filter(([id]) => id === key).map(([id, tracked]) => listRow(id, { tracked, abnormal: state.abnormal?.[id] ?? '' }));
            return listAnswer(rows);
        }
        if (p === ADD_PATH) return write(e, state.follow, '1', '测试：不能关注');
        if (p === DELETE_PATH) return write(e, state.unfollow ?? state.follow, '', '测试：不能取消关注');
        return { st: 999, msg: `unexpected ${p}` };
    };
}
export const freshFollow = (follow = 'ok', extra = {}) => ({ products: { [P1]: '', [P2]: '1', [P3]: '' }, follow, bodies: [], ...extra });
export const followRun = (argv, state, opts, command = 'follow-product') => {
    const platform = stage(followPlatform(state));
    return run(['compass', command, ...argv], platform, opts).then((r) => Object.assign(r, { platform }));
};
export const unfollowRun = (argv, state, opts) => followRun(argv, state, opts, 'unfollow-product');
export const seen = (platform) => platform.sent.map((s) => `${s.method} ${s.url.pathname}${s.purpose === 'request' ? '' : ` [${s.purpose}]`}`);


// ---- track-competitor ---------------------------------------------------------------------------------------------------------

export const C1 = '6000000000000000001';
export const C2 = '6000000000000000002';

/** One row of each competitor list, in the shape the page's code reads (never seen in an answer: the captured lists were empty). */
export const shopRow = (id, over = {}) => ({
    shop_info: { shop_id: id, shop_name: '测试竞店A', shop_logo: 'https://example.invalid/l.png', on_sale_product_count: 12, author_info: { UrlList: ['https://example.invalid/q.png'] } },
    is_comparable: true, not_comparable_reason: '', ...over,
});
export const competitorProductRow = (id) => ({ product_info: { id, name: '测试竞品B', image: 'https://example.invalid/i.png' }, is_comparable: false, not_comparable_reason: '测试不可比较原因' });
export const shopsAnswer = ({ tracked = [], expired = [], status = 1, limit = 5, mask = false } = {}) => ok({
    cur_shop_status: status, expired_shop: expired.map((id) => shopRow(id)), has_mask: mask, selected_shop: tracked.map((id) => shopRow(id)), total_limit: limit,
});
export const productsAnswer = ({ tracked = [], expired = [], mask = false } = {}) => ok({
    expired_product: expired.map(competitorProductRow), has_mask: mask, selected_product: tracked.map(competitorProductRow),
});
export const permissionAnswer = () => ok({
    competitor_shop_cnt: 11, competitor_product_cnt: 12, competitor_author_cnt: 13, competitor_live_cnt: 14,
    competition_shop_modify_cnt: 21, competition_shop_modify_now_cnt: 22, competition_product_modify_cnt: 23, competition_product_modify_now_cnt: 24,
    competition_author_modify_cnt: 25, competition_author_modify_now_cnt: 26, competition_live_modify_cnt: 27, competition_live_modify_now_cnt: 28,
});

/**
 * The platform's competitor lists and set_competition_item_status. `state.shops` / `state.products` hold { tracked: [ids], expired: [ids] };
 * `state.set` decides what the write does:
 *   'ok'      adds the target to the list of its kind, answers data true   'refuse-st' answers st 40001 with words, changes nothing
 *   'lost'    adds it, then the connection drops                         'empty'     adds it, answers an empty 200
 *   'ignored' answers data true and changes nothing                      'wall'      answers 429
 *   'no-data' adds it, answers no data at all                            'token-login' the anti-forgery token step ends at a login page
 */
export function trackPlatform(state) {
    return (e) => {
        const p = e.url.pathname;
        if (p === IDENTITY_PATH) return ok({ account_id: state.shop ?? SHOP, uid: USER });
        if (p === SHOPS_PATH) return shopsAnswer({ ...state.shops, status: state.status ?? 1, limit: state.limit ?? 5 });
        if (p === PRODUCTS_PATH) return productsAnswer(state.products);
        if (p === PERMISSION_PATH) return permissionAnswer();
        if (p === SET_PATH) {
            const body = JSON.parse(e.body);
            state.bodies.push(body);
            if (state.set === 'token-login') {
                return { __result: { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 200, responseURL: 'https://compass.jinritemai.com/login', headerNames: [] } } };
            }
            if (state.set === 'wall') return { __result: { sent: true, status: 429, text: '{}', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'refuse-st') return { st: 40001, msg: `测试：已达上限 ${SHOP}` };
            const list = body.competition_type === 1 ? state.shops : state.products;
            if (state.set !== 'ignored') {
                list.expired = list.expired.filter((id) => id !== body.target_id);
                list.tracked.push(body.target_id);
            }
            if (state.set === 'lost') return { __throw: Object.assign(new Error('the connection to the page failed'), { outcomeUnknown: true }) };
            if (state.set === 'empty') return { __result: { sent: true, status: 200, text: '', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'no-data') return { st: 0, msg: '' };
            return ok(true);
        }
        return { st: 999, msg: `unexpected ${p}` };
    };
}
export const freshTrack = (set = 'ok', extra = {}) => ({
    shops: { tracked: [S2], expired: [] }, products: { tracked: [C2], expired: [] }, set, bodies: [], ...extra,
});
export const trackRun = (argv, state, opts) => {
    const platform = stage(trackPlatform(state));
    return run(['compass', 'track-competitor', ...argv], platform, opts).then((r) => Object.assign(r, { platform }));
};


// ---- competitor-feature -------------------------------------------------------------------------------------------------------

/** The switch's answer: the three booleans of shop_status (made-up values; each fixture gives them different values so a swapped field shows). */
export const featureAnswer = (state) => ok({ curr_shop_opening: state.on, is_show: state.isShow, threshold_result: state.threshold });

/**
 * The platform's shop_status and modify_shop_status. `state.on` is the switch; `state.set` decides what the write does:
 *   'ok'      turns the switch on, answers data true     'refuse-st' answers st 40001 with words, changes nothing
 *   'lost'    turns it on, then the connection drops     'empty'     turns it on, answers an empty 200
 *   'ignored' answers data true and changes nothing      'wall'      answers 429
 *   'no-data' turns it on, answers no data at all        'false-data' turns it on, answers data false
 *   'token-login' the anti-forgery token step ends at a login page
 * `state.readHook(n, state)` may change the state or answer instead on the n-th read of the switch.
 */
export function featurePlatform(state) {
    return (e) => {
        const p = e.url.pathname;
        if (p === IDENTITY_PATH) return ok({ account_id: state.shop ?? SHOP, uid: USER });
        if (p === FEATURE_PATH) {
            state.reads += 1;
            const hooked = state.readHook ? state.readHook(state.reads, state) : undefined;
            return hooked !== undefined ? hooked : featureAnswer(state);
        }
        if (p === MODIFY_PATH) {
            const body = JSON.parse(e.body);
            state.bodies.push(body);
            if (state.set === 'token-login') {
                return { __result: { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 200, responseURL: 'https://compass.jinritemai.com/login', headerNames: [] } } };
            }
            if (state.set === 'wall') return { __result: { sent: true, status: 429, text: '{}', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'refuse-st') return { st: 40001, msg: `测试：暂时不能开启 ${SHOP}` };
            if (state.set !== 'ignored') state.on = body.shop_status === 1;
            if (state.set === 'lost') return { __throw: Object.assign(new Error('the connection to the page failed'), { outcomeUnknown: true }) };
            if (state.set === 'empty') return { __result: { sent: true, status: 200, text: '', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'no-data') return { st: 0, msg: '' };
            if (state.set === 'false-data') return ok(false);
            return ok(true);
        }
        return { st: 999, msg: `unexpected ${p}` };
    };
}
export const freshFeature = (set = 'ok', extra = {}) => ({ on: false, isShow: true, threshold: false, set, bodies: [], reads: 0, ...extra });
export const featureRun = (argv, state, opts) => {
    const platform = stage(featurePlatform(state));
    return run(['compass', 'competitor-feature', ...argv], platform, opts).then((r) => Object.assign(r, { platform }));
};


// ---- through the REAL page transport (a stand-in for the debugging connection: nothing is opened, no browser is reached) ---------

/** A real PageTransport whose connection answers Runtime.evaluate — the page-side request — from `answerFor(url, payload)`. */
export function realPage(answerFor, lines = []) {
    const t = new PageTransport({ site: SITES.compass, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => lines.push(l), note() {} });
    t.asked = [];
    t.closedConn = 0;
    t.conn = {
        on: () => () => {},
        close() { t.closedConn += 1; },
        async send(method, params) {
            if (method !== 'Runtime.evaluate') return {};
            const m = params.expression.match(/\)\((\{.*\})\)$/s);
            if (!m) return { result: { value: {} } };
            const payload = JSON.parse(m[1]);
            t.asked.push(payload);
            const answer = answerFor(new URL(payload.url), payload);
            return { result: { value: { sent: true, status: 200, text: JSON.stringify(answer), responseURL: payload.url, contentType: 'application/json' } } };
        },
    };
    return t;
}

export async function throughRealPage(argv, answerFor, lines) {
    const t = realPage(answerFor, lines);
    const out = [];
    const err = [];
    const code = await main(['compass', ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => t, commands: COMMANDS, now: NOW,
    });
    return { code, t, json: () => JSON.parse(out.join('')), err: err.join('') };
}


// ---- product-thresholds-set ---------------------------------------------------------------------------------------------------

/** The answer of get_abnormal_threshold for `state.pay` / `state.flow` ({ customized, oneDay, sevenDays } each). Every number and flag of a fixture is its own value. */
export const thresholdsAnswer = (state) => ok({
    abnormal_threshold_1d: state.pay.oneDay, abnormal_threshold_7d: state.pay.sevenDays, use_customize: state.pay.customized,
    abnormal_threshold_product_show_1d: state.flow.oneDay, abnormal_threshold_product_show_7d: state.flow.sevenDays, use_customize_product_show: state.flow.customized,
});

/**
 * The platform's get_abnormal_threshold and set_abnormal_threshold. `state.pay` / `state.flow` are the two settings; `state.set` decides what the write does:
 *   'ok'       applies the six fields it was sent, answers data {}      'refuse-st'  answers st 40001 with words, changes nothing
 *   'lost'     applies them, then the connection drops                  'empty'      applies them, answers an empty 200
 *   'ignored'  answers success and changes nothing                      'wall'       answers 429
 *   'no-data'  applies them, answers no data at all                     'token-login' the anti-forgery token step ends at a login page
 *   'round'    applies them with every number rounded to a whole number 'clobber'    applies them and moves the other kind's 1-day number to 99
 *   'reset-numbers' applies them but rewrites the stored numbers of the setting named by `state.resetKind` (when its flag is false) to 77 / 78
 *   'keep-flag' applies the numbers and leaves the flags as they were
 * `state.readHook(n, state)` may change the state (someone else acting) or answer instead on the n-th read.
 */
export function thresholdPlatform(state) {
    return (e) => {
        const p = e.url.pathname;
        if (p === IDENTITY_PATH) return ok({ account_id: state.shop ?? SHOP, uid: USER });
        if (p === THRESHOLD_GET_PATH) {
            state.reads += 1;
            const hooked = state.readHook ? state.readHook(state.reads, state) : undefined;
            return hooked !== undefined ? hooked : thresholdsAnswer(state);
        }
        if (p === THRESHOLD_SET_PATH) {
            const body = JSON.parse(e.body);
            state.bodies.push(body);
            if (state.set === 'token-login') {
                return { __result: { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 200, responseURL: 'https://compass.jinritemai.com/login', headerNames: [] } } };
            }
            if (state.set === 'wall') return { __result: { sent: true, status: 429, text: '{}', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'refuse-st') return { st: 40001, msg: `测试：阈值不合法 ${SHOP}` };
            if (state.set !== 'ignored') {
                const d = body.data;
                const num = state.set === 'round' ? Math.round : (x) => x;
                const flags = state.set === 'keep-flag';
                state.pay = { customized: flags ? state.pay.customized : d.use_customize, oneDay: num(d.abnormal_threshold_1d), sevenDays: num(d.abnormal_threshold_7d) };
                state.flow = { customized: flags ? state.flow.customized : d.use_customize_product_show, oneDay: num(d.abnormal_threshold_product_show_1d), sevenDays: num(d.abnormal_threshold_product_show_7d) };
                if (state.set === 'clobber') state.flow.oneDay = 99;
                if (state.set === 'reset-numbers') {
                    const k = state[state.resetKind];
                    if (!k.customized) state[state.resetKind] = { ...k, oneDay: 77, sevenDays: 78 };
                }
            }
            if (state.set === 'lost') return { __throw: Object.assign(new Error('the connection to the page failed'), { outcomeUnknown: true }) };
            if (state.set === 'empty') return { __result: { sent: true, status: 200, text: '', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'no-data') return { st: 0, msg: '' };
            return ok({});
        }
        return { st: 999, msg: `unexpected ${p}` };
    };
}
export const freshThresholds = (set = 'ok', extra = {}) => ({
    pay: { customized: false, oneDay: 11, sevenDays: 12 }, flow: { customized: true, oneDay: 21, sevenDays: 22 }, set, bodies: [], reads: 0, ...extra,
});
export const thresholdRun = (argv, state, opts) => {
    const platform = stage(thresholdPlatform(state));
    return run(['compass', 'product-thresholds-set', ...argv], platform, opts).then((r) => Object.assign(r, { platform }));
};


// ---- index-config / index-config-set ------------------------------------------------------------------------------------------

export const SCENE = 'shop_product_list_index_with_ad';
export const SCENE2 = 'live_overview_live_list';

/** One index of a scene in the answer's shape; `is_selected` is set by the caller. Made-up names; every field of an index is its own value. */
export const indexEntry = (code, name, type, unit, tips = '') => ({ index_code: code, index_name: name, index_tips: tips, index_type: type, index_unit: unit, is_selected: false });

/** The groups of the main fixture scene (two leaf groups) and its codes: a fixed indicator (pay_amt), a fixed-disable-drop one (drop_idx) and plain ones. */
export const FIXTURE_GROUPS = () => [
    { code: 'trade', name: '测试交易', hover: '', leaf: true, indexes: [indexEntry('pay_amt', '测试成交额', 1, 'price', '测试提示A'), indexEntry('pay_cnt', '测试成交件数', 0, 'number'), indexEntry('pay_rate', '测试转化率', 0, 'ratio')], groups: [] },
    { code: 'flow', name: '测试流量', hover: '测试悬浮', leaf: true, indexes: [indexEntry('show_cnt', '测试曝光数', 0, 'number'), indexEntry('click_cnt', '测试点击数', 0, 'number'), indexEntry('drop_idx', '测试固定指标', 4, ''), indexEntry('', '', 0, '')], groups: [] },
];
/** A parent group holding one leaf group (the depth-2 shape of the home page's scene), and its codes. */
export const NESTED_GROUPS = () => [
    { code: 'trade_index', name: '测试父组', hover: '', leaf: false, indexes: [], groups: [
        { code: 'all', name: '测试全部', hover: '', leaf: true, indexes: [indexEntry('gmv_a', '测试指标甲', 0, 'price'), indexEntry('gmv_b', '测试指标乙', 1, 'number')], groups: [] },
    ] },
    { code: 'all', name: '测试另一组', hover: '', leaf: true, indexes: [indexEntry('ref_c', '测试指标丙', 0, 'ratio')], groups: [] },
];

const leavesOf = (groups, out = []) => { for (const g of groups) { out.push(...g.indexes.filter((i) => i.index_code !== '')); leavesOf(g.groups, out); } return out; };

/** The platform's answer for a scene: the groups with is_selected set, the selected list in `state.selected` order, is_default. */
export function indexConfigAnswer(scene) {
    const picked = new Set(scene.selected);
    const tree = (gs) => gs.map((g) => ({
        group_code: g.code, group_hover: g.hover, group_name: g.name, index_group_list: tree(g.groups), index_list: g.indexes.map((i) => ({ ...i, is_selected: picked.has(i.index_code) })), is_leaf: g.leaf,
    }));
    const all = new Map(leavesOf(scene.groups).map((i) => [i.index_code, i]));
    return ok({ index_group_list: tree(scene.groups), is_default: scene.isDefault, selected_index_list: scene.selected.map((c) => ({ ...all.get(c), is_selected: true })) });
}

/**
 * The platform's index_config and modify_index. `state.scenes` maps a scene identity to { groups, selected (codes, display order), isDefault }; `state.set` decides what the write does:
 *   'ok'       applies the list it was sent                        'refuse-st'  answers st 40001 with words, changes nothing
 *   'lost'     applies it, then the connection drops               'empty'      applies it, answers an empty 200
 *   'ignored'  answers success and changes nothing                 'wall'       answers 429
 *   'no-data'  applies it, answers no data at all                  'token-login' the anti-forgery token step ends at a login page
 *   'reorder'  applies the same set in the order of the groups     'drop-last'  applies the list without its last code
 *   'flag'     applies it and turns is_default false
 * `state.readHook(n, state)` may change the state (someone else acting) or answer instead on the n-th read.
 */
export function indexConfigPlatform(state, paths = { get: INDEX_GET_PATH, set: INDEX_SET_PATH }) {
    return (e) => {
        const p = e.url.pathname;
        if (p === IDENTITY_PATH) return ok({ account_id: state.shop ?? SHOP, uid: USER });
        if (p === paths.get) {
            state.reads += 1;
            state.askedScenes.push(e.url.searchParams.get('scene_identity'));
            const hooked = state.readHook ? state.readHook(state.reads, state) : undefined;
            if (hooked !== undefined) return hooked;
            const scene = state.scenes[e.url.searchParams.get('scene_identity')];
            return scene ? indexConfigAnswer(scene) : ok({ index_group_list: [], is_default: true, selected_index_list: [] });
        }
        if (p === paths.set) {
            const body = JSON.parse(e.body);
            state.bodies.push(body);
            if (state.set === 'token-login') {
                return { __result: { sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 200, responseURL: 'https://compass.jinritemai.com/login', headerNames: [] } } };
            }
            if (state.set === 'wall') return { __result: { sent: true, status: 429, text: '{}', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'refuse-st') return { st: 40001, msg: `测试：最多选5个 ${SHOP}` };
            const scene = state.scenes[body.scene_identity];
            if (scene && state.set !== 'ignored') {
                let list = body.index_selected_list;
                if (state.set === 'reorder') { const order = leavesOf(scene.groups).map((i) => i.index_code); list = order.filter((c) => list.includes(c)); }
                if (state.set === 'drop-last') list = list.slice(0, -1);
                scene.selected = list;
                if (state.set === 'flag') scene.isDefault = false;
            }
            if (state.set === 'lost') return { __throw: Object.assign(new Error('the connection to the page failed'), { outcomeUnknown: true }) };
            if (state.set === 'empty') return { __result: { sent: true, status: 200, text: '', responseURL: e.url.href, headerNames: [], signing: {} } };
            if (state.set === 'no-data') return { st: 0, msg: '' };
            return ok({});
        }
        return { st: 999, msg: `unexpected ${p}` };
    };
}
export const freshIndexConfig = (set = 'ok', extra = {}) => ({
    scenes: {
        [SCENE]: { groups: FIXTURE_GROUPS(), selected: ['show_cnt', 'pay_amt', 'drop_idx', 'pay_cnt'], isDefault: true },
        [SCENE2]: { groups: NESTED_GROUPS(), selected: ['gmv_b', 'ref_c'], isDefault: true },
    },
    set, bodies: [], reads: 0, askedScenes: [], ...extra,
});
export const indexRun = (command, argv, state, opts) => {
    const platform = stage(indexConfigPlatform(state));
    return run(['compass', command, ...argv], platform, opts).then((r) => Object.assign(r, { platform }));
};


// ---- homepage-modules / homepage-modules-set ----------------------------------------------------------------------------------

export const HOME_SCENE = 'pc_homepage_card_v3';
export const HOME_SCENE4 = 'pc_homepage_card_v4';
/** The home page's modules as the one capture showed them: a group `card`; two modules fixed (type 1), one common, and one on offer that is not selected. Made-up names. */
export const HOME_GROUPS = () => [
    { code: 'card', name: '测试卡片', hover: '', leaf: true, indexes: [indexEntry('view_traffic', '测试流量模块', 1, ''), indexEntry('view_product', '测试商品模块', 1, ''), indexEntry('view_search', '测试搜索模块', 0, ''), indexEntry('view_ad', '测试广告模块', 0, '')], groups: [] },
];
export const freshHomepage = (set = 'ok', extra = {}) => ({
    scenes: {
        [HOME_SCENE]: { groups: HOME_GROUPS(), selected: ['view_traffic', 'view_product', 'view_search'], isDefault: true },
        [HOME_SCENE4]: { groups: HOME_GROUPS(), selected: ['view_product', 'view_traffic'], isDefault: true },
    },
    set, bodies: [], reads: 0, askedScenes: [], ...extra,
});
export const homepageRun = (command, argv, state, opts) => {
    const platform = stage(indexConfigPlatform(state, { get: MODULE_GET_PATH, set: MODULE_SET_PATH }));
    return run(['compass', command, ...argv], platform, opts).then((r) => Object.assign(r, { platform }));
};
