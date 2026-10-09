// Shared by the 千川 whole-shop (全店托管) create tests (not a test file: no ".test." in the name). A fake 千川 platform behind the REAL page transport (see qianchuan-write-helpers.mjs):
// it answers only in shapes the plan page's own code reads or a capture shows — user/info (the identity fields the precheck reads, accountInfo.ecpAccountType: captured), get-whitelist
// (flags), get-option (two booleans: captured), get-config-v2 (the captured shape for an account that has a shop plan; createInfo for one that has none is the page's code only), the two
// suggestion reads (roi2-goal/batch-get-suggestion and get-suggested-budget-v2: the page's code only), get-account-risk-defense (captured), the promotion flag (IsAdvHitGrandPromotion: captured,
// data { IsHit520, IsHit618 }; ThemeStage is the page's code only), ad/create (status_code, data.adId / data.orderId) and ad-detail-plus (the captured detail fields). Every id, name and number
// here is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import {
    AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, USER, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';

export { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, USER, lostConnection, pageFactory, raw, runCommand, seenOf };

/** The 抖音号 the platform names for the shop (createInfo.userInfo.userId). */
export const AWEME = '9200000000000011';
export const AWEME2 = '9200000000000012';
export const PLAN_ID = '1000000000000000099';
export const ORDER_ID = '1000000000000000098';
/** The shop's existing plan, for the accounts that already have one (a plan id: its own value). */
export const EXISTING_ID = '1000000000000000077';
export const EXISTING_NAME = '测试既有全店计划';
/** Ids below 2^53, the only ones a JSON NUMBER carries exactly. */
export const SAFE_ID = '1000000000000099';
export const SAFE_ORDER_ID = '1000000000000098';
/** Two products the platform picked for the shop plan (the read-back's goodsInfos). */
export const PRODUCT_A = '1000000000000000201';
export const PRODUCT_B = '1000000000000000202';

export const P = Object.freeze({
    userInfo: '/ad/api/v1/account/user/info',
    whitelist: '/ad/api/v1/account/user/get-whitelist',
    option: '/ad/api/creation/v1/shop-prom/get-option',
    config: '/ad/api/creation/v1/shop-prom/get-config-v2',
    riskDefense: '/ad/api/creation/v1/aweme/get-account-risk-defense',
    suggestion: '/ad/api/creation/v1/roi2-goal/batch-get-suggestion',
    budgetSuggestion: '/ad/api/creation/v1/uni_prom/get-suggested-budget-v2',
    promotion: '/ad/api/promotion/agw/IsAdvHitGrandPromotion',
    detail: '/ad/api/creation/v1/ad/ad-detail-plus',
    create: '/ad/api/creation/v1/ad/create',
});

/** What a preview reads for an account the page offers the form to, in the order the command reads it. */
export const OFFERED_READS = [
    `GET ${P.userInfo}`, `GET ${P.whitelist}`, `GET ${P.option}`, `GET ${P.config}`, `GET ${P.riskDefense}`, `POST ${P.budgetSuggestion}`, `POST ${P.suggestion}`,
];
/** What a preview reads for an account the page does NOT offer the form to: the gates' reads only. */
export const GATE_READS = [`GET ${P.userInfo}`, `GET ${P.whitelist}`, `GET ${P.option}`, `GET ${P.config}`];
/** What the write base reads immediately before the send (the pre-send check): the config, the risk decision and the two suggestions again (user/info, get-whitelist and get-option are NOT read again). */
export const PRESEND_READS = [`GET ${P.config}`, `GET ${P.riskDefense}`, `POST ${P.budgetSuggestion}`, `POST ${P.suggestion}`];
/** The promotion flag: read only for a shop that deleted its plan (the page's tip for that state has a rule about the promotion period), right after get-config-v2. */
export const PROMOTION_READ = `GET ${P.promotion}`;
/** The same three sequences for a shop that deleted its plan: the promotion flag follows the config read, at the preview and again before the send. */
export const OFFERED_READS_DELETED = [...OFFERED_READS.slice(0, 4), PROMOTION_READ, ...OFFERED_READS.slice(4)];
export const GATE_READS_DELETED = [...GATE_READS, PROMOTION_READ];
export const PRESEND_READS_DELETED = [PRESEND_READS[0], PROMOTION_READ, ...PRESEND_READS.slice(1)];
export const CREATE = `POST ${P.create}`;
export const DETAIL = `GET ${P.detail}`;

/** A fresh platform. `write` chooses what the create endpoint does (see `platform`); every other field is what the reads answer. */
export function fresh(over = {}) {
    return {
        write: 'ok',
        accountType: 1, // accountInfo.ecpAccountType: 1 is Fxg, the only kind the plan page loads the shop config for
        whitelist: { inOverallMarketingWhiteList: true },
        option: { supportUniPromShop: true, supportNoAweme: false },
        hasAd: false, existingScene: 0, deletedPlan: false, deletedHint: '1', // the shop already has a plan (of this generation: adlabScene 0 全域, 1 乘方), or had one it deleted (and the tip's hint then)
        createInfo: { canCreate: true, userInfo: { userId: AWEME }, isAllowMall: true }, // what the platform holds when the shop has no plan
        pcCreateInfoHint: undefined, incentiveInfo: undefined, // incentiveInfo: { incentiveAmount, estimateExposure }, what the page's button label shows (the page's code only)
        riskDecision: { decision: { reject: false } },
        // the promotion flag (the captured shape: two booleans; a theme adds ThemeStage, the page's code only). promotionAnswer, when set, is the platform's whole JSON answer; promotionRefuse is a business error.
        promotion: { IsHit520: false, IsHit618: false }, promotionAnswer: undefined, promotionRefuse: false,
        // the two suggestion answers (the data the page's code reads; made-up numbers). *Answer, when set, is the platform's whole JSON answer instead; *Refuse is a business error.
        roiOutput: { ecpRoi2Goal: 3.5, roi2UpperBound: 8, whiteListMap: { dualCommissionCreationDeliveryLogic: false } },
        budgetData: { budget: 520.4, budgetMin: 300, budgetMax: 5000000, budgetDanger: 9000 },
        roiAnswer: undefined, roiRefuse: false, budgetAnswer: undefined, budgetRefuse: false,
        configAnswer: undefined,
        plans: {}, // by id: the detail the platform holds
        detailLag: false, // ad-detail-plus does not know a plan yet
        bodies: [], headers: [], queries: [], suggestionBodies: [], budgetBodies: [],
        shop: SHOP, aavid: AAVID, user: USER,
        ...over,
    };
}

const ok = (data) => ({ status_code: 0, message: 'success', data });

/** The plan the platform stores for a create body, in the fields ad-detail-plus carries (the captured ones; the 乘方 generation's adlabScene, ROI goal and cost items as the form names them). */
export function detailFromShopBody(id, body) {
    const cmd = body.deliveryCmds[0];
    const s = cmd.deliveryStrategyCmd;
    return {
        adDetailInfo: {
            id, orderId: ORDER_ID, name: body.orderName, budget: s.budget, budgetMode: s.budgetMode, budgetModeView: s.budgetMode, smartBidType: s.smartBidType, ecpRoi2Goal: s.ecpRoi2Goal,
            deepExternalAction: s.deepExternalAction, scheduleType: s.scheduleType, qcpxMode: s.QCPXMode, marGoal: body.marGoal,
            overallRoiCostItems: [...(s.overallROICostItems ?? [])],
            adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中', modifyTime: '1789500001',
            autoManageCmd: {
                enableAutoManage: body.autoManageCmd.enableAutoManage, enableFollowMaterial: false, enableAutoPause: false, enableAigcCreative: body.autoManageCmd.enableAigcCreative ?? false,
                enableStarCreative: false, adlabMode: body.autoManageCmd.adlabMode, adlabScene: body.autoManageCmd.adlabScene,
            },
            operation: { optStatusOperation: { editable: true, msg: '' }, budgetEditOperation: { editable: true, msg: '' } },
        },
        goodsInfos: [{ id: PRODUCT_A }, { id: PRODUCT_B }],
        boundUser: body.extra.boundUserID.map((uid) => ({ userId: uid, awemeUserInfo: { id: uid } })),
    };
}

/** What get-config-v2 answers now: the captured shape for a shop that has a plan, the page's createInfo shape for one that has none. After a create, the shop has the created plan. */
function configData(state) {
    const created = Object.entries(state.plans)[0];
    // a plan that reads as deleted (adDeliveryType 4, what plan-delete makes it) leaves the shop as one that deleted its plan
    const createdDeleted = created !== undefined && created[1].adDetailInfo.adDeliveryType === 4;
    // a shop that deleted its plan: hasAd is still true, none is undeleted, the page's hint says so (pcCreateInfoHint 1) and createInfo is there
    if ((state.deletedPlan && !created) || createdDeleted) {
        return {
            hasAvailableAd: false, hasAd: true, hasUndeletedAd: false, ...(state.createInfo === undefined ? {} : { createInfo: state.createInfo }),
            ...(state.deletedHint === null ? {} : { pcCreateInfoHint: state.deletedHint }), guideInfo: {}, autoFetchInfo: {}, priorityConfig: {},
        };
    }
    if (state.hasAd || created) {
        const [id, detail] = created ?? [EXISTING_ID, null];
        const name = detail === null ? EXISTING_NAME : detail.adDetailInfo.name;
        const scene = detail === null ? state.existingScene : detail.adDetailInfo.autoManageCmd.adlabScene;
        return {
            hasAvailableAd: true, availableAdId: id, hasUndeletedAd: true, hasAd: true, availableAdvId: state.aavid, showGuideForTopPotentialProducts: false, canEnableAutoFetch: false,
            availableAdInfo: { id, name, marGoal: 1, autoManageCmd: { enableAutoManage: true, adlabMode: 1, adlabScene: scene } },
            guideInfo: {}, autoFetchInfo: {}, priorityConfig: {},
        };
    }
    return {
        hasAvailableAd: false, hasAd: false, hasUndeletedAd: false,
        ...(state.createInfo === undefined ? {} : { createInfo: state.createInfo }),
        ...(state.pcCreateInfoHint === undefined ? {} : { pcCreateInfoHint: state.pcCreateInfoHint }),
        ...(state.incentiveInfo === undefined ? {} : { incentiveInfo: state.incentiveInfo }),
        guideInfo: {}, autoFetchInfo: {}, priorityConfig: {},
    };
}

/**
 * The fake platform (a `pageFactory` handler). `state.write`, for POST ad/create:
 *   'ok' creates the plan, answers { adId, orderId }         'number' the same, the adId a JSON number         'orderonly' answers only an orderId
 *   'noid' creates it, answers an empty data                 'noid-lost' answers an empty data and creates nothing        'orderonly-lost' names only an orderId and creates nothing
 *   'refuse' answers a business refusal, creates nothing     'refuse-applied' refuses, but the plan exists       'lost' creates it, then the connection drops
 *   'lost-nothing' the connection drops, nothing created     'empty' creates it, answers an empty 200            'wall' answers 429
 *   'login' answers the platform's login words               'ignored' answers ok with an id but stores a different plan (name and budget changed)
 *   'bignum' creates it, names the adId with a number above 2^53   'notsent' the page could not even start the request
 * `state.tamper(detail)`, when set, edits the plan the platform STORES (the detail ad-detail-plus answers) after it was built from the request: the way to make the platform hold
 * something other than what was asked in ONE field without any other field moving. `state.onRead(req)`, when set, runs before every read is answered (a hook for races).
 */
export function platform(state) {
    return async ({ method, url, body, headers }) => {
        const p = url.pathname;
        state.queries.push({ method, path: p, query: Object.fromEntries(url.searchParams) });
        state.onRead?.({ method, path: p, body });
        if (method === 'GET' && p === P.userInfo) {
            return ok({ shopInfo: { shopId: state.shop }, accountInfo: { advId: state.aavid, ecpAccountType: state.accountType }, userInfo: { userId: state.user } });
        }
        if (method === 'GET' && p === P.whitelist) return ok(state.whitelist);
        if (method === 'GET' && p === P.option) return ok(state.option);
        if (method === 'GET' && p === P.config) return state.configAnswer ?? ok(configData(state));
        if (method === 'GET' && p === P.riskDefense) return ok(state.riskDecision);
        if (method === 'GET' && p === P.promotion) {
            if (state.promotionRefuse) return { status_code: 40004, message: '大促标志暂不可用' };
            return state.promotionAnswer ?? ok(state.promotion);
        }
        if (method === 'POST' && p === P.suggestion) {
            state.suggestionBodies.push(body);
            if (state.roiRefuse) return { status_code: 40002, message: '建议服务暂不可用' };
            return state.roiAnswer ?? ok({ getSuggestedRoiGoalOutputs: [state.roiOutput] });
        }
        if (method === 'POST' && p === P.budgetSuggestion) {
            state.budgetBodies.push(body);
            if (state.budgetRefuse) return { status_code: 40003, message: '建议预算暂不可用' };
            return state.budgetAnswer ?? ok(state.budgetData);
        }
        if (method === 'GET' && p === P.detail) {
            const id = url.searchParams.get('adid');
            if (state.detailLag || !state.plans[id]) return ok({});
            return ok(state.plans[id]);
        }
        if (method === 'POST' && p === P.create) {
            state.bodies.push(body);
            state.headers.push(headers);
            const built = (id) => { const d = detailFromShopBody(id, body); if (state.tamper) state.tamper(d); return d; };
            const store = () => { state.plans[PLAN_ID] = built(PLAN_ID); };
            const storeIgnored = () => { const d = built(PLAN_ID); d.adDetailInfo.name = '别的名字'; d.adDetailInfo.budget = '1'; state.plans[PLAN_ID] = d; };
            const answerRaw = (text) => raw({ sent: true, status: 200, responseURL: url.href, contentType: 'application/json', text, headerNames: ['content-type'] });
            switch (state.write) {
                case 'ok': store(); return ok({ adId: PLAN_ID, orderId: ORDER_ID });
                case 'number': state.plans[SAFE_ID] = built(SAFE_ID); return ok({ adId: Number(SAFE_ID), orderId: Number(SAFE_ORDER_ID) });
                case 'orderonly': store(); return ok({ orderId: ORDER_ID });
                case 'orderonly-lost': return ok({ orderId: ORDER_ID });
                case 'noid': store(); return ok({});
                case 'noid-lost': return ok({});
                case 'refuse': return { status_code: 40001, message: '日预算不满足要求' };
                case 'refuse-applied': store(); return { status_code: 40001, message: '日预算不满足要求' };
                case 'lost': store(); throw lostConnection();
                case 'lost-nothing': throw lostConnection();
                case 'empty': store(); return raw({ sent: true, status: 200, responseURL: url.href, contentType: 'application/json', text: '', headerNames: ['content-type'] });
                case 'wall': return raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
                case 'login': return { status_code: 40101, message: '登录信息已失效，请重新登录' };
                case 'ignored': storeIgnored(); return ok({ adId: PLAN_ID, orderId: ORDER_ID });
                case 'bignum': store(); return answerRaw(`{"status_code":0,"message":"success","data":{"adId":${PLAN_ID}99,"orderId":${ORDER_ID}}}`);
                case 'notsent': return raw({ sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest' });
                default: throw new Error(`unknown write mode ${state.write}`);
            }
        }
        return { status_code: 999001, message: `unexpected ${method} ${p}` };
    };
}

/** `main(['qianchuan', name, …])` against a fresh fake platform; returns the run with the factory (made / closed counts, what was sent) and the state. */
export function makeGo(module, name) {
    return async (argv, state, { env = {} } = {}) => {
        const factory = pageFactory(platform(state));
        const r = await runCommand(argv, module, name, factory, { env });
        // EVERY run — a result, a refusal, a mismatch, a platform error, a login, a wall, a usage error — has closed every transport it made (a usage error made none)
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        return Object.assign(r, { factory, state, seen: seenOf(factory) });
    };
}

/** Like makeGo, but also records what stderr held at the moment the create POST reached the platform (`atWrite`): what a person reading a run live has been told BEFORE the write goes out. */
export function makeGoRecordingStderr(module, name) {
    return async (argv, state, { env = {} } = {}) => {
        const out = [];
        const err = [];
        const atWrite = [];
        const inner = platform(state);
        const factory = pageFactory(async (req) => {
            if (req.method === 'POST' && req.url.pathname === P.create) atWrite.push(err.join(''));
            return inner(req);
        });
        const code = await main(['qianchuan', name, ...argv], {
            stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, makeTransport: factory.make, commands: { qianchuan: { [name]: module } },
        });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), factory, state, seen: seenOf(factory), atWrite };
    };
}

/** The flags of a valid plan (both required ones), to be overridden per test; a null value leaves the flag out. */
export const flags = (over = {}) => {
    const merged = { '--budget': '400.5', '--roi': '2.5', ...over };
    return Object.entries(merged).flatMap(([k, v]) => (v === null ? [] : [k, v]));
};

/** The one item of a run. */
export const item = (r) => r.json().items[0];
/** The writes a run made (the create POST). */
export const writesOf = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === P.create);
/** No secret of the fake session in what the command printed. */
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|FAKE-TOKEN|FAKE-SESSION`));
/** Every run closed every transport it made. */
export const closedAll = (r) => assert.equal(r.factory.closed, r.factory.made, `made ${r.factory.made}, closed ${r.factory.closed}`);
