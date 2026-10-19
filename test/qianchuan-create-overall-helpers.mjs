// Shared by the tests of `qianchuan plan-create-overall-product` (not a test file: no ".test." in the name). The fake 千川 platform of the 全域 create tests (qianchuan-create-helpers.mjs) with the
// endpoints and answers of the MULTI-抖音号 creation form on top: the 抖音号 list as the multi form asks it (action 11 with the productId), check-product-delivery-type, the plan tables (the 商品乘方
// table's list-summary / list-required with the nested body, the 全域 table's four views with the flat body), a 商品乘方 plan's ad-detail-plus, and — through qianchuan-pause-helpers.mjs — the plan
// table's batch_update_operation (the pause). Every answer is in a shape the page's code reads or a read of 2026-10-09 / 10-10 showed (the shapes are cited in the code that reads them); every id,
// name and number here is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as base from './qianchuan-create-helpers.mjs';
import { OP_PATH, PAUSED, withPause } from './qianchuan-pause-helpers.mjs';
import { pageFactory, seenOf } from './qianchuan-write-helpers.mjs';

export * from './qianchuan-create-helpers.mjs';
export { OP_PATH, PAUSED };

/** The ids of the made-up world: the 抖音号 and the products of qianchuan-create-helpers.mjs, an extra product, an extra 抖音号, and the plans that exist before the run. */
export const U1 = base.AWEME;
export const U2 = base.AWEME2;
export const U3 = '9200000000000013';
export const PA = base.P1;
export const PB = base.P2;
export const PC = '1000000000000000014';
export const EXISTING_OVERALL = '1000000000000000701';
export const EXISTING_OVERALL_2 = '1000000000000000702';
export const EXISTING_UNI = '1000000000000000801';

export const PATHS2 = Object.freeze({
    deliveryType: '/ad/api/creation/v1/product/check-product-delivery-type',
    shippingSwitch: '/ad/api/creation/agw/GetSmartShippingInsuranceSwitch',
    listSummary: '/ad/api/pmc/v1/uni-promotion/ad/list-summary',
});
export const { P } = base;

/** The whitelist of the account this command was written for: the multi form is its creation form (the flags of overall-flags-live.md that decide the path and the keys). */
export const OVERALL_WHITELIST = Object.freeze({
    inMultiAwemeWhiteList: true, uni_live_migration: true, hitCommissionFreeUpgrade: true, hitLiveNobidAllowList: true, inAutoAwemeMaterial: true, isAutoPullAwemeDefaultOn: true,
    overall_product_multi_material_pair_relaxation: true, overall_product_multi_unlimit_material: true, NotDeletedParentGray: true, inOverallMarketingWhiteList: true,
    hitProductNobidAllowList: true, pmc_overall_list_v2: true, inStarWhiteList: false, Hit24PurPayROI: false, inSmartShippingInsuranceWhiteList: false, inSmartInstallmentWhiteList: false,
    isHitCofundedAdWhiteList: false, inFrozenStarWhiteList: false, uni_material_unlimited: false,
});

/** One row of get-aweme-list-v2 as the multi form asks it (action 11, with the productId): the keys of the live read of 2026-10-09 (R3) — and none of multiAwemeUniPromAuthStatus. */
export const pairRow = (uid, productId, over = {}) => ({
    userId: uid, hasShopPermission: true,
    awemeUserInfo: { id: over.userId ?? uid, name: base.NICK, uniqueId: 'ceshi_unique_a', showId: 'ceshi_show_a', shortId: 'ceshi_short_a' },
    authTypes: [1], highestAuthType: 5, authStatus: 2, startTime: '1780000000', endTime: '1900000000', isAwemeC: false, isCancellationProgress: false,
    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
    productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true },
    productUniPromInfo: { isAllowMall: true },
    productInfo: { id: productId, price: '1990' },
    ...over,
});

/** A fresh platform: the 全域 one, with the 乘方 account's whitelist and the multi form's state. */
export function fresh(over = {}) {
    const { tamper, whitelist, ...rest } = over;
    const state = base.fresh({ whitelist: { ...OVERALL_WHITELIST, ...(whitelist ?? {}) }, ...rest });
    // by `${productId}:${uid}` -> the row of the multi form's 抖音号 list (null: the list does not offer the pair; a function: the whole answer); every pair has a row unless said
    state.pairRows ??= {};
    state.pairAnswer ??= undefined;
    state.deliveryTypes ??= {};
    state.deliveryTypeAnswer ??= undefined;
    state.shippingSwitch ??= { EnableOpen: true };
    state.shippingSwitchAnswer ??= undefined;
    // the plan tables: the 商品乘方 table's rows that exist before the run, the 全域 views'; the plans a create makes are listed by `placement`
    state.overallListed ??= [{ id: EXISTING_OVERALL, name: '原有乘方计划甲' }, { id: EXISTING_OVERALL_2, name: '原有乘方计划乙' }];
    state.uniListed ??= [{ id: EXISTING_UNI, name: '原有全域计划甲' }];
    state.overallListedShop ??= [];
    state.uniListedShop ??= [];
    state.afterCreate ??= undefined; // (state) => void: the platform's side effects of a create it accepted (a plan that disappears, a switch that changes …)
    state.placement ??= 'overall'; // where a plan the platform made is listed: 'overall' | 'uni' | 'none'
    state.sceneOfCreated ??= 1; // the adlabScene a plan the platform made reads
    state.overallLag ??= 0; // the number of reads of the 乘方 table (its 商品自选 view, after the create) that do not show the plan yet
    state.lagReads = 0;
    state.listAnswer ??= undefined; // (kind: 'overall' | 'uni', body) => a whole answer
    // The platform's TOTAL lagging behind its rows (seen on both real creates, 2026-10-10, docs/VALIDATION.md sections 49 and 51: the 乘方 table returned the rows with the new plan and a total that did not count it yet, for a while):
    state.summaryTotal ??= undefined; // (rows, state) => the totalNum list-summary reports for the 乘方 table's 商品自选 view, `rows` being the number of rows its list then returns (undefined: rows)
    state.uniTotal ??= undefined; // (rows, state) => the totalNum the 全域 商品自选 · 控成本 view reports in its own answer (undefined: rows)
    // The total of ANY of the six listings (the hooks above are for two of them): (key, rows, state, page) => the total it reports, key being 'overall:product' | 'overall:shop' | 'uni:<product|shop>:<custom|nobid>',
    // page the page asked for (1 for a 乘方 view's list-summary); undefined: what the hooks above, or the rows, give. A listing whose total is more than its rows is asked for a second page: count reads by page 1.
    state.listingTotal ??= undefined;
    state.listCounts = { overall: 0, summary: 0, uni: 0 };
    state.userTamper = tamper;
    state.tamper = (detail) => {
        if (state.currentBody) overallize(detail, state.currentBody, state);
        state.userTamper?.(detail);
    };
    return state;
}

/** The detail the platform holds for a 乘方 plan, from the base's detail of the create body: the 乘方 shape (V32): the scene, the multi marker, the cost items, the creatives with their 抖音号. */
function overallize(detail, body, state) {
    const info = detail.adDetailInfo;
    const cmd = body.deliveryCmds[0];
    info.autoManageCmd = {
        ...info.autoManageCmd, adlabScene: state.sceneOfCreated, isMultiAwemeUid: body.autoManageCmd.isMultiAwemeUID === true, noAwemeUid: body.autoManageCmd.noAwemeUID === true, adlabMode: 1,
    };
    info.isMultiAwemeUid = body.autoManageCmd.isMultiAwemeUID === true;
    info.autoAwemeMaterial = cmd.promotionObjectCmd.autoAwemeMaterial ?? false;
    info.overallRoiCostItems = cmd.deliveryStrategyCmd.overallROICostItems ?? [];
    info.createMultiProductsCreative = (cmd.createMultiProductsCreative ?? []).map((e) => ({
        productId: e.productId, awemeUid: e.awemeUID, createCreativeInfo: { creativeType: 2 }, ...(e.channelInfo === undefined ? {} : { channelInfo: e.channelInfo }), awemeSource: 1,
    }));
    info.operation = {
        optStatusOperation: { editable: true, msg: '' }, budgetEditOperation: { editable: true, msg: '' }, roi2GoalOperation: { editable: true, msg: '' }, editOperation: { editable: true, msg: '' },
    };
    const uids = [...new Set(body.extra.boundUserID)];
    detail.boundUser = uids.map((uid) => ({ userId: uid, id: uid, awemeUserInfo: { id: uid } }));
}

const ok = (data) => ({ status_code: 0, message: 'success', data });

/**
 * The rows a table lists: the plans that exist before the run, and — where `placement` says — the plans the platform made. A listed plan is `{ id, name }` and may carry any other field of the
 * platform's row (adOptType, budget, ecpRoi2Goal, startTime, endTime …) and `goods` (the plan's products: they go into the answer's adGoodsMap, not into the row, as the platform answers them).
 * `state.overallListedShop` / `state.uniListedShop` are the rows of the 全店托管 views (empty by default).
 */
function rowsOf(state, kind, { shop = false } = {}) {
    if (shop) return (kind === 'overall' ? state.overallListedShop : state.uniListedShop).map((r) => rowOf(r, kind, state));
    const before = kind === 'overall' ? state.overallListed : state.uniListed;
    // (a plan with a stored detail that was listed before the run is not a plan "made" by it: it is listed once)
    const made = Object.entries(state.plans)
        .filter(([id, d]) => !before.some((r) => r.id === id) && (state.placement === 'none' ? false : (state.placement === 'overall') === (kind === 'overall')))
        .map(([id, d]) => ({ id, name: d.adDetailInfo.name }));
    // (the real platform lists the NEWEST plan first, so a plan the run made pushes the oldest one towards the end of the table; `madeFirst` says so, for the tests of a table that spans pages)
    return (state.madeFirst === true ? [...made, ...before] : [...before, ...made]).map((r) => rowOf(r, kind, state));
}
const rowOf = (r, kind, state) => ({
    id: r.id, name: r.name, marGoal: 1, smartBidType: 0, adlabScene: kind === 'overall' ? 1 : 0, adOptType: state?.plans[r.id]?.adDetailInfo.adOptType ?? 0, adDeliveryType: 45, adDeliveryName: '投放中', budget: '30000000',
    budgetMode: 0, ecpRoi2Goal: 2.5, startTime: '1789500000', endTime: '1901000000', ...r,
});
/** { adInfos, adGoodsMap } of a page of rows: the `goods` of a row move into the map, keyed by the plan's id. */
const pageOf = (rows) => ({
    adInfos: rows.map(({ goods, ...row }) => row),
    adGoodsMap: Object.fromEntries(rows.filter((r) => r.goods !== undefined).map((r) => [r.id, r.goods])),
});

/** The fake platform (a `pageFactory` handler): the 全域 one, plus the multi form's endpoints. */
export function platform(state) {
    const inner = base.platform(state);
    return async (req) => {
        const { method, url, body } = req;
        const p = url.pathname;
        if (method === 'GET' && p === P.awemeList && url.searchParams.get('action') === '11') {
            state.pairReads ??= [];
            state.pairReads.push(Object.fromEntries(url.searchParams));
            if (state.pairAnswer !== undefined) return typeof state.pairAnswer === 'function' ? state.pairAnswer(url) : state.pairAnswer;
            const uid = url.searchParams.get('awemeUids');
            const pid = url.searchParams.get('productId');
            const key = `${pid}:${uid}`;
            const row = Object.hasOwn(state.pairRows, key) ? state.pairRows[key] : pairRow(uid, pid);
            const rows = row === null ? [] : [row];
            return ok({ bindAwemeUserInfos: rows, pagination: { page: '1', pageSize: '1', totalPage: String(rows.length), totalNum: String(rows.length) } });
        }
        if (method === 'GET' && p === PATHS2.deliveryType) {
            if (state.deliveryTypeAnswer !== undefined) return typeof state.deliveryTypeAnswer === 'function' ? state.deliveryTypeAnswer(url) : state.deliveryTypeAnswer;
            const ids = String(url.searchParams.get('productIds')).split(',');
            return ok({ results: Object.fromEntries(ids.map((id) => [id, state.deliveryTypes[id] ?? []])), extra: {}, desc: Object.fromEntries(ids.map((id) => [id, []])) });
        }
        if (method === 'GET' && p === PATHS2.shippingSwitch) return state.shippingSwitchAnswer ?? ok(state.shippingSwitch);
        if (method === 'POST' && p === PATHS2.listSummary) {
            state.listCounts.summary += 1;
            const filter = body?.AdFilter ?? {};
            const kind = filter.AdlabScene === 1 ? 'overall' : 'uni';
            const rows = filter.UniPromShopFilter?.UniPromShopView === 2 ? rowsOf(state, kind, { shop: true }) : rowsOf(state, kind);
            const lagged = kind === 'overall' && state.lagReads < state.overallLag ? rows.filter((r) => !Object.hasOwn(state.plans, r.id)) : rows;
            let reported = kind === 'overall' && filter.UniPromShopFilter?.UniPromShopView !== 2 && state.summaryTotal !== undefined ? (state.summaryTotal(lagged.length, state) ?? lagged.length) : lagged.length;
            if (kind === 'overall' && state.listingTotal !== undefined) reported = state.listingTotal(filter.UniPromShopFilter?.UniPromShopView === 2 ? 'overall:shop' : 'overall:product', lagged.length, state, 1) ?? reported;
            return ok({ totalNum: String(reported), totalMetrics: {} });
        }
        if (method === 'POST' && p === P.list) {
            const nested = body?.Params !== undefined;
            const kind = nested ? 'overall' : 'uni';
            if (state.listAnswer !== undefined) {
                const answer = state.listAnswer(kind, body);
                if (answer !== undefined) return answer;
            }
            if (kind === 'overall') {
                state.listCounts.overall += 1;
                const view = body.Params.AdFilter.UniPromShopFilter.UniPromShopView;
                // (the lag is the platform's, after a create: it counts the reads of the 商品自选 view made while a plan the run made exists)
                if (view !== 2 && Object.keys(state.plans).length > 0) state.lagReads += 1;
                const all = view === 2 ? rowsOf(state, 'overall', { shop: true }) : rowsOf(state, 'overall');
                const rows = view !== 2 && state.lagReads <= state.overallLag ? all.filter((r) => !Object.hasOwn(state.plans, r.id)) : all;
                const { Page: page, PageSize: size } = body.Params.PageParams;
                return ok({ ...pageOf(rows.slice((page - 1) * size, page * size)), adStatsMap: {}, moduleErrors: {}, sessionId: 's2', pagination: { page, pageSize: size } });
            }
            state.listCounts.uni += 1;
            // the 全域 table's four views: 商品自选 · 控成本 holds the plans, the other three are empty unless the test lists rows in them (a 放量 row has smartBidType 7)
            const rows = (body.uniPromShopView === 2 ? rowsOf(state, 'uni', { shop: true }) : rowsOf(state, 'uni')).filter((r) => r.smartBidType === body.smartBidType);
            const size = body.page_size;
            let reported = body.uniPromShopView !== 2 && body.smartBidType === 0 && state.uniTotal !== undefined ? (state.uniTotal(rows.length, state) ?? rows.length) : rows.length;
            if (state.listingTotal !== undefined) reported = state.listingTotal(`uni:${body.uniPromShopView === 2 ? 'shop' : 'product'}:${body.smartBidType === 0 ? 'custom' : 'nobid'}`, rows.length, state, body.page) ?? reported;
            return ok({ ...pageOf(rows.slice((body.page - 1) * size, body.page * size)), adStatsMap: {}, pagination: { page: body.page, pageSize: size, totalNum: String(reported) }, moduleErrors: {}, sessionId: 's1' });
        }
        if (method === 'POST' && p === P.create) {
            state.currentBody = body;
            const stored = Object.keys(state.plans).length;
            // 'stranger': the platform makes the plan and answers with the id of ANOTHER plan, one that existed before the run (state.strangerId; its detail is in state.plans)
            const stranger = state.write === 'stranger';
            if (stranger) state.write = 'ok';
            try {
                const answer = await inner(req);
                return stranger ? ok({ adId: state.strangerId, orderId: base.ORDER_ID }) : answer;
            } finally {
                if (stranger) state.write = 'stranger';
                // (the platform's side effects of a create it APPLIED — whether or not the answer got back)
                if (Object.keys(state.plans).length > stored) state.afterCreate?.(state);
            }
        }
        return inner(req);
    };
}

/**
 * `main(['qianchuan', name, …])` through the real dispatch against `platform(state)` with the plan table's operation endpoint (the pause) on top, behind the REAL page transport. Returns the run
 * with the factory (what was sent, made / closed), the state and `stderrAt` (what stderr held when each request reached the platform). `override(req, state)` answers a request in place of the
 * fake when it returns something; `now` is the clock given to ctx.now; the waits a command asks for are recorded in `waits`, never waited for.
 */
export function makeGo(module, name) {
    return async (argv, state, { env = {}, now, override } = {}) => {
        const out = [];
        const err = [];
        const waits = [];
        const stderrAt = [];
        const handler = withPause(platform(state), state);
        const factory = pageFactory(async (req) => {
            stderrAt.push([`${req.method} ${req.url.pathname}`, err.join('')]);
            const answer = override === undefined ? undefined : await override(req, state);
            return answer !== undefined ? answer : handler(req);
        });
        const code = await main(['qianchuan', name, ...argv], {
            stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); },
            ...(now === undefined ? {} : { now }), makeTransport: factory.make, commands: { qianchuan: { [name]: module } },
        });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), waits, factory, state, seen: seenOf(factory), stderrAt };
    };
}

/** The flags of a valid plan (one pair, 控成本), to be overridden per test; a null value leaves the flag out. */
export const flags = (over = {}) => {
    const merged = { '--name': '测试商品乘方A', '--product': PA, '--aweme': U1, '--budget': '300.5', '--roi': '2.5', '--qcpx': 'off', ...over };
    return Object.entries(merged).flatMap(([k, v]) => (v === null ? [] : Array.isArray(v) ? v.flatMap((x) => [k, x]) : [k, v]));
};
/** The flags of a plan of two pairs. */
export const pairFlags = (pairs, over = {}) => flags({ '--product': null, '--aweme': null, '--pair': pairs, ...over });

export const OP = `POST ${OP_PATH}`;
export const CREATE = `POST ${P.create}`;
export const DETAIL = `GET ${P.detail}`;
export const PAIR = `GET ${P.awemeList}`;
export const DELIVERY = `GET ${PATHS2.deliveryType}`;
export const PICK = `GET ${P.listProducts}`;
export const ROI = `POST ${P.roiSuggestion}`;
export const SUMMARY = `POST ${PATHS2.listSummary}`;
export const LIST = `POST ${P.list}`;
export const SHIPPING = `GET ${PATHS2.shippingSwitch}`;
/** The six plan listings read once: the 商品乘方 table's 商品自选 view and its 全店托管 view (each its total, then its page), the four 全域 views. */
export const SIX_LISTINGS = [SUMMARY, LIST, SUMMARY, LIST, LIST, LIST, LIST, LIST];
/** What the read-back reads: the plan by its id, then the six listings (the 商品乘方 table's 商品自选 view patiently, once when it shows the plan). */
export const READ_BACK = [DETAIL, ...SIX_LISTINGS];
/** The reads of a preview of one pair, in the page's order, then the pair-level guards, then the ROI suggestion (graph flag on: two POSTs), then the gates and the name checks. */
export const READS_ONE_PAIR = [
    `GET ${P.userInfo}`, `GET ${P.whitelist}`, `POST ${P.productDetail}`, PAIR, DELIVERY, PICK, ROI, ROI, ...base.GATE_READS, `POST ${P.nameExists}`, `GET ${P.checkText}`,
];
/** What a run reads again just before the send: the gates, the ROI suggestion, the picker, and — the last read — the six plan listings. */
export const PRE_SEND_ONE_PAIR = [...base.GATE_READS, ROI, ROI, PICK, ...SIX_LISTINGS];

export const item = (r, i = 0) => r.json().items[i];
export const writesOf = (r) => r.factory.sent.filter((s) => s.method === 'POST' && (s.path === P.create || s.path === OP_PATH));
export const createsOf = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === P.create);
export const pausesOf = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === OP_PATH);

/**
 * The answer of ad-detail-plus (the part after `data`) for a 乘方 plan as the platform holds it after the multi form's create: the fields the read-back compares, in the shapes of the live reads
 * (the scene in autoManageCmd.adlabScene, the multi marker, the cost items, the creatives with their 抖音号). `over` changes fields of adDetailInfo; `pairs` the (product, 抖音号) pairs.
 */
export function overallDetail(id, { pairs = [[PA, U1]], over = {}, auto = {}, bound } = {}) {
    const uids = [...new Set(pairs.map(([, uid]) => uid))];
    const pids = [...new Set(pairs.map(([pid]) => pid))];
    return {
        adDetailInfo: {
            id, orderId: base.ORDER_ID, name: '测试商品乘方A', budget: '30050000', budgetMode: 0, budgetModeView: 0, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, scheduleType: 1,
            startTime: '1789500000', endTime: '1901000000', qcpxMode: 1, marGoal: 1, adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中', modifyTime: '1789500001',
            isMultiAwemeUid: true, autoAwemeMaterial: false, overallRoiCostItems: [3, 4],
            autoManageCmd: { enableAutoManage: true, enableAigcCreative: false, enableStarCreative: false, isMultiAwemeUid: true, noAwemeUid: false, adlabMode: 1, adlabScene: 1, ...auto },
            createMultiProductsCreative: pairs.map(([productId, awemeUid]) => ({ productId, awemeUid, createCreativeInfo: { creativeType: 2 }, awemeSource: 1 })),
            operation: { optStatusOperation: { editable: true, msg: '' }, budgetEditOperation: { editable: true, msg: '' }, roi2GoalOperation: { editable: true, msg: '' }, editOperation: { editable: true, msg: '' } },
            ...over,
        },
        goodsInfos: pids.map((pid) => ({ id: pid })),
        boundUser: (bound ?? uids).map((uid) => ({ userId: uid, id: uid, awemeUserInfo: { id: uid } })),
    };
}
