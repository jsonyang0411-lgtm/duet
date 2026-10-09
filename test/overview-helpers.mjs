// The stand-in platform for the tests of `dy overview products`: three sites (抖店, 罗盘, 千川), each answering the requests its single command sends, with made-up ids, names and
// figures. Not a test file (no ".test." in the name): node --test test/*.test.mjs does not run it.
//
// The platform keeps a log of what happened in the order it happened ('start' when a request reaches a site, 'answer' when the site answers it), so a test can say what had
// been answered before something was started. A request can be HELD until the test lets it go (`hold`), which is how the tests see what runs at the same time. The product
// ids are 19 digits and consecutive (pid(n)): as numbers they would collide, as text they do not — which is what the join has to get right.

import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { DyError, EXIT } from '../src/errors.mjs';
import * as products from '../src/commands/overview/products.mjs';
import { answer as compassAnswer, configAnswer, LIST as COMPASS_LIST, RANGE as COMPASS_RANGE, row as compassRow } from './compass-product-list-fixtures.mjs';
import { sessionAt } from './http-helpers.mjs';
import { flush } from './paging-helpers.mjs';

export const COMMANDS = { overview: { products } };
export const SHOP = '9100000000000001';
export const OTHER_SHOP = '9100000000000002';
export const USER = '9200000000000001';
export const AAVID = '9300000000000001';
export const AWEME = '9400000000000001';
export const GFV = '9.9.9.1';
export const SHOP_NAME = '测试店铺甲乙丙';
/** 2026-09-29 10:00 Beijing time, as the 罗盘 tests have it: yesterday is 2026-09-28. */
export const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');

/** A product id: 19 digits, one apart from the next (a number cannot tell two of them from each other). */
export const pid = (n) => String(3000000000000000000n + BigInt(n));
/** The product numbers from..to, inclusive. */
export const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export const PATHS = {
    fxgList: '/product/tproduct/list',
    compassList: COMPASS_LIST,
    compassRange: COMPASS_RANGE,
    userInfo: '/ad/api/v1/account/user/info',
    whitelist: '/ad/api/v1/account/user/get-whitelist',
    aweme: '/ad/api/creation/v1/aweme/get-aweme-list-v2',
    pickerList: '/ad/api/creation/v1/product/list-products',
};
export const IDENTITY_PATH = { fxg: '/shopuser/cb/price/shopInfo', compass: '/ecomauth/loginv1/get_account_info', qianchuan: PATHS.userInfo };

export const fxgRow = (n, over = {}) => ({
    product_id: pid(n), name: `测试甲${n}`, status: 0, check_status: 3, price_lower: 100 + n, price_higher: 200 + n, discount_price: 100 + n, market_price: 300 + n,
    stock_num: 5, sell_num: 2, sell_num_30d: 1, category_name: '测试类目', create_time: '2030-01-01 00:00:00', update_time: '2030-01-02 00:00:00', ...over,
});

const awemeRow = (userId = AWEME) => ({
    userId, hasShopPermission: true,
    awemeUserInfo: { id: userId, name: '测试昵称', uniqueId: 'ceshi_unique', showId: 'ceshi_show', shortId: 'ceshi_short' },
    authTypes: [2], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 1, startTime: '0', endTime: '1900000000',
    isAwemeC: false, isCancellationProgress: false,
    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
    productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true },
    productUniPromInfo: { isAllowMall: false },
});

/** One row of the picker's productListInfos, each field with a value of its own; `info` changes the product. */
export const pickerRow = (n, info = {}) => ({
    productInfo: {
        id: pid(n), productId: pid(n), name: `测试丙${n}`, priceLower: 1000 + n * 7, sellNum: 50 + n, purchasableStockNum: 900 + n, auditTime: String(1780000000 + n * 3600),
        categoryDetail: { firstCname: '一级测试', secondCname: '二级测试', thirdCname: `三级测试${n}`, fourthCname: '' },
        ecpProductTagText: [{ label: `测试标签${n}`, desc: '' }],
        isInUniPromShop: false, isCreateRoi2Limit: false, hasRelatedStarTask: false, shopName: SHOP_NAME,
        ...info,
    },
});

const ok = (data) => ({ status_code: 0, message: 'success', data });
const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const slice = (list, from, size) => list.slice(from, from + size);

/**
 * The answer of each site to the requests the three single commands send. `spec`:
 *   fxg, compass, qianchuan   the product numbers each site lists, in the order it lists them (default: none)
 *   pickerInfo(n)             changes of the picker's product n (an existing plan, a gray-out …)
 *   shop, user, aavid         what the identity endpoints answer (default SHOP, USER, AAVID)
 *   total                     { fxg, compass, qianchuan }: the total a site reports instead of the number of its products
 *   config                    the answer to the 罗盘 date configuration the list reads first (default: configAnswer(), whose last day with data is the day before NOW)
 */
export function answerFor(site, req, spec) {
    const path = new URL(req.url).pathname;
    const query = q(req);
    const shop = spec.shop?.[site] ?? spec.shop?.default ?? SHOP;
    if (site === 'fxg') {
        if (path === IDENTITY_PATH.fxg) return { code: 0, msg: '', data: { shopId: shop, isCbConsignSelfOperating: false } };
        if (path === PATHS.fxgList) {
            const list = spec.fxg ?? [];
            const size = Number(query.pageSize);
            const rows = slice(list, Number(query.page) * size, size).map((n) => (spec.fxgRow ? spec.fxgRow(n) : fxgRow(n)));
            return { st: 0, code: 0, msg: 'success', data: rows, total: spec.total?.fxg ?? list.length, page: Number(query.page), size };
        }
    }
    if (site === 'compass') {
        if (path === IDENTITY_PATH.compass) return { st: 0, msg: '', code: 0, data: { account_id: shop, uid: spec.user ?? USER, account_name: 'x' } };
        if (path === PATHS.compassRange) return spec.config ?? configAnswer();
        if (path === PATHS.compassList) {
            const list = spec.compass ?? [];
            const page = Number(query.page_no);
            const size = Number(query.page_size);
            return compassAnswer(slice(list, (page - 1) * size, size).map((n) => compassRow(n, pid(n))), spec.total?.compass ?? list.length, page, size);
        }
    }
    if (site === 'qianchuan') {
        const list = spec.qianchuan ?? [];
        if (path === PATHS.userInfo) {
            return ok({
                accountInfo: { advId: query.aavid, ecpAccountType: 1 }, shopInfo: { shopId: shop }, userInfo: { userId: spec.user ?? USER },
            });
        }
        if (path === PATHS.whitelist) return ok({ inStarWhiteList: false, inStarOrAllianceWhiteList: false, dualCommissionCreationDeliveryLogic: false });
        if (path === PATHS.aweme) {
            const awemes = spec.awemes ?? [awemeRow()];
            const page = Number(query.page);
            const size = Number(query.pageSize);
            return ok({
                bindAwemeUserInfos: slice(awemes, (page - 1) * size, size),
                pagination: { page: query.page, pageSize: query.pageSize, totalPage: '1', totalNum: String(awemes.length) },
            });
        }
        if (path === PATHS.pickerList) {
            const page = Number(query.page);
            const size = Number(query.pageSize);
            const total = spec.total?.qianchuan ?? list.length;
            return ok({
                productListInfos: slice(list, (page - 1) * size, size).map((n) => pickerRow(n, spec.pickerInfo?.(n) ?? {})),
                pagination: { page: String(page), pageSize: String(size), totalPage: String(Math.ceil(total / size)), totalNum: String(total), cursor: '', hasMore: page * size < total },
                productTagDescs: [], extra: {},
            });
        }
    }
    throw new Error(`unexpected request ${req.method} ${site} ${path}`);
}

/** The pages of the single commands a request asks for, for the log. */
const pageOf = (site, req) => {
    const query = q(req);
    return site === 'fxg' ? query.page : site === 'compass' ? query.page_no : query.page;
};

/**
 * The platform: `make(site, opts)` is the makeTransport stand-in for the CLI (one fake page transport per site made), `events` the log, `sent` the requests.
 * spec.hold: true | (info) => boolean holds the requests it names until `release(entry)`; `pending()` lists them. spec.respond(info, req) can answer a request itself:
 * return { status, body } (body: an object, or text) instead of the platform's answer. spec.connect[site] = (t) => … can throw from the transport's connect().
 */
export function platform(spec = {}) {
    const events = [];
    const sent = [];
    const waiting = [];
    const made = [];
    const halts = []; // { site, reason }: the transports that were told to send no more (HttpTransport.halt; the page transport has none — this stand-in keeps the call)
    const inFlight = { total: 0, sites: new Map(), mostTotal: 0, mostSites: 0, most: {} };
    let seq = 0;
    const closed = { count: 0 };

    const holds = (info) => (typeof spec.hold === 'function' ? spec.hold(info) : spec.hold === true && info.purpose !== 'identity-precheck');

    const enter = (site) => {
        inFlight.total += 1;
        inFlight.sites.set(site, (inFlight.sites.get(site) ?? 0) + 1);
        inFlight.mostTotal = Math.max(inFlight.mostTotal, inFlight.total);
        inFlight.mostSites = Math.max(inFlight.mostSites, inFlight.sites.size);
        inFlight.most[site] = Math.max(inFlight.most[site] ?? 0, inFlight.sites.get(site));
    };
    const leave = (site) => {
        inFlight.total -= 1;
        const left = inFlight.sites.get(site) - 1;
        if (left === 0) inFlight.sites.delete(site);
        else inFlight.sites.set(site, left);
    };

    const transportFor = (siteDef, opts) => {
        const site = siteDef.id;
        const t = {
            kind: 'page', site: siteDef, requests: 0, opts,
            async connect() {
                events.push({ n: (seq += 1), what: 'connect', site });
                if (spec.connect?.[site]) await spec.connect[site](t);
                return t;
            },
            async request(req, o = {}) {
                const purpose = o.purpose ?? 'request';
                const path = new URL(req.url).pathname;
                const info = { n: (seq += 1), site, path, purpose, page: pageOf(site, req), method: req.method, query: q(req) };
                sent.push(info);
                events.push({ ...info, what: 'start' });
                t.requests += 1;
                enter(site);
                try {
                    if (holds(info)) await new Promise((resolve) => waiting.push({ ...info, req, resolve }));
                    const custom = spec.respond?.(info, req);
                    const status = custom?.status ?? 200;
                    const body = custom?.body !== undefined ? custom.body : answerFor(site, req, spec);
                    const text = typeof body === 'string' ? body : JSON.stringify(body);
                    events.push({ n: (seq += 1), what: 'answer', site, path, purpose, page: info.page, status });
                    return { sent: true, status, text, responseURL: req.url, signing: {}, headerNames: [] };
                } finally {
                    leave(site);
                }
            },
            async evaluate() { return spec.context?.[site] ?? { aavid: AAVID, gfversion: GFV }; },
            halt(reason) { halts.push({ site, reason }); },
            describe() { return { kind: 'page', pageSignature: true, platformRequests: t.requests, identity: t.identityCheck ?? { verdict: 'NOT_CHECKED' } }; },
            close() { closed.count += 1; events.push({ n: (seq += 1), what: 'close', site }); },
        };
        made.push(t);
        return t;
    };

    return {
        events, sent, made, inFlight, closed, halts,
        make: (siteDef, opts) => transportFor(siteDef, opts),
        pending: () => waiting.map((w) => ({ site: w.site, path: w.path, purpose: w.purpose, page: w.page, n: w.n })),
        release(entry) {
            const at = waiting.findIndex((w) => w.n === entry.n);
            if (at < 0) throw new Error(`request ${entry.n} is not waiting`);
            const [w] = waiting.splice(at, 1);
            w.resolve();
        },
        /** Requests of one site, in the order they reached it. */
        of: (site) => sent.filter((s) => s.site === site),
        /** Business requests (not the identity precheck) of one site. */
        business: (site) => sent.filter((s) => s.site === site && s.purpose !== 'identity-precheck'),
        identity: (site) => sent.filter((s) => s.site === site && s.purpose === 'identity-precheck'),
    };
}

/**
 * Start the CLI over a platform; the promise answers { code, out, err, json() } when the command has ended. `extra` goes to main's io (now, commands, env …).
 * Every transport that was made must have been closed again by then.
 */
export function start(argv, p, { env = {}, extra = {} } = {}) {
    const out = [];
    const err = [];
    return main(['overview', 'products', ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env },
        makeTransport: p?.make, commands: COMMANDS, now: NOW, ...extra,
    }).then((code) => {
        if (p) assert.equal(p.closed.count, p.made.length, `every transport that was made is closed again (${argv.join(' ')})`);
        return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
    });
}

/** One of the single commands (`fxg products-tab …`, `compass product-list …`) run over a platform of its own made from the same spec: { code, out, err, json(), p }. */
export async function single(argv, spec = {}) {
    const p = platform(spec);
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' }, makeTransport: p.make, now: NOW,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), p };
}

/** Let the held requests go, one at a time, until the run ends: `choose(pending, round)` names the one (default: the oldest). Resolves the run's result. */
export async function drain(p, running, { choose = (pending) => pending[0] } = {}) {
    let result = null;
    let failure = null;
    running.then((value) => { result = value; }, (error) => { failure = error; });
    for (let round = 0; round < 200000; round += 1) {
        await flush();
        if (failure) throw failure;
        if (result !== null) return result;
        const pending = p.pending();
        if (pending.length === 0) throw new Error('the run waits and no request is held');
        p.release(choose(pending, round));
    }
    throw new Error('the run did not end');
}

/** A run with every business request held and let go one at a time (oldest first, or as `choose` says). */
export async function runHeld(argv, spec = {}, { choose, env, extra } = {}) {
    const p = platform({ ...spec, hold: spec.hold ?? true });
    const result = await drain(p, start(argv, p, { env, extra }), { choose });
    return { ...result, p };
}

/** A run with nothing held. */
export async function runOnce(argv, spec = {}, { env, extra } = {}) {
    const p = platform(spec);
    const result = await start(argv, p, { env, extra });
    return { ...result, p };
}

/** A DyError the way a transport throws it from connect(): a tab that is not there, a login page. */
export const noTab = (site) => new DyError('NO_SITE_TAB', `no ${site} tab is open in the debugged Chrome`, { hint: 'Open the site in Chrome-Debug, or drop --no-open.' });
export const loginTab = (site) => new DyError('NOT_LOGGED_IN', `the ${site} tab is on its login page`, { exitCode: EXIT.AUTH });

/** The ids of the rows of a result, in order. */
export const idsOf = (rows) => rows.map((r) => r.productId);

/**
 * The three sites over HTTP: a fetch stand-in that answers each request after a short delay and keeps what it saw — `log` (in order: 'start' when a request reaches a site, 'answer'
 * when the site has answered it), `calls` (the requests), `flying` / `most` (how many were in flight at once on each site) and `mostSites` (on how many sites at once).
 * `respond(entry, url)` can answer a request itself: return a Response (a wall: new Response('', { status: 429 })), or nothing for the platform's ordinary answer from `spec`.
 */
export function httpSites(spec, { delayMs = 6, respond = null } = {}) {
    const siteOf = (url) => (url.hostname.startsWith('fxg') ? 'fxg' : url.hostname.startsWith('compass') ? 'compass' : 'qianchuan');
    const state = { log: [], calls: [], flying: {}, most: {}, mostSites: 0 };
    const fetch = async (urlText, init) => {
        const url = new URL(urlText);
        const site = siteOf(url);
        const entry = { n: state.log.length + 1, site, path: url.pathname, page: pageOf(site, { url: urlText }), method: init.method };
        state.calls.push(entry);
        state.log.push({ ...entry, what: 'start' });
        state.flying[site] = (state.flying[site] ?? 0) + 1;
        state.most[site] = Math.max(state.most[site] ?? 0, state.flying[site]);
        state.mostSites = Math.max(state.mostSites, Object.values(state.flying).filter((n) => n > 0).length);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        state.flying[site] -= 1;
        const custom = respond?.(entry, url);
        state.log.push({ n: state.log.length + 1, what: 'answer', site, path: entry.path, page: entry.page, status: custom?.status ?? 200 });
        if (custom) return custom;
        return new Response(JSON.stringify(answerFor(site, { url: urlText, method: init.method }, spec)), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    // (state.mostSites is a number that changes: it is read through a getter, the lists and maps are shared as they are)
    return Object.defineProperty(Object.assign(fetch, { log: state.log, calls: state.calls, flying: state.flying, most: state.most }), 'mostSites', { get: () => state.mostSites });
}

/** `dy overview products` over HTTP on the three stand-in sites (a session file for the three): { code, out, err, json() } and the stand-in's `sites` (see httpSites). */
export async function runOverviewHttp(argv, spec, { env = {}, sites = httpSites(spec), extra = {}, viaEnv = false } = {}) {
    const file = sessionAt(['fxg', 'compass', 'qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFV } });
    const out = [];
    const err = [];
    // viaEnv: HTTP is asked for with DY_TRANSPORT=http and no --transport flag
    const code = await main(['overview', 'products', ...(viaEnv ? [] : ['--transport', 'http']), '--session-file', file, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
        env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_HTTP_MIN_INTERVAL_MS: '0', ...(viaEnv ? { DY_TRANSPORT: 'http' } : {}), ...env },
        fetch: sites, httpUnsupported: {}, commands: COMMANDS, now: NOW, ...extra,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), sites };
}
