// Shared by the 千川 plan-create tests (not a test file: no ".test." in the name). A fake 千川 platform behind the REAL page transport (see
// qianchuan-write-helpers.mjs): it answers only in shapes the create page's own code reads or a capture shows — user/info (data.abInfo.parameters
// as a JSON text, the identity fields the precheck reads), get-whitelist (flags), get-aweme-list-v2 (the captured row shape), get-product-detail
// (data.productInfos / productChannelInfos / desc, as the page's code reads them), isOrderNameExist (data.isExisted), check-text (data.dangerWords),
// list-products (the product picker's rows, in the shape the page's code reads — product-picker.mjs; one row per product the fake knows, available unless a test marks it),
// ad/create (status_code, data.adId / data.orderId) and ad-detail-plus (the captured detail fields); for a 放量 plan also get-suggested-budget and get-suggested-estimate
// (data as the page's code reads it: no capture holds those two answers) and enable-nobid-aigc (data a boolean, the captured shape); for a 推直播间 plan get-suggested-budget with
// marGoal 2 and roi2-goal/batch-get-suggestion with marGoal 2 inputs (create-reads-live.mjs: data as the page's code reads it, two outputs for the two inputs; no capture holds either).
// Every id, name and number here is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import {
    AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, USER, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';

export { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, USER, lostConnection, pageFactory, raw, runCommand, seenOf };

export const AWEME = '9200000000000011';
export const AWEME2 = '9200000000000012';
export const P1 = '1000000000000000011';
export const P2 = '1000000000000000012';
export const P3 = '1000000000000000013';
export const PLAN_ID = '1000000000000000099';
export const ORDER_ID = '1000000000000000098';
/** Ids below 2^53, the only ones a JSON NUMBER carries exactly. */
export const SAFE_ID = '1000000000000099';
export const SAFE_ORDER_ID = '1000000000000098';
export const NAME = '测试商品全域A';
export const NICK = '测试昵称甲';

export const P = Object.freeze({
    userInfo: '/ad/api/v1/account/user/info',
    whitelist: '/ad/api/v1/account/user/get-whitelist',
    shopLimitStatus: '/ad/api/v1/account/shop/get-shop-limit-status',
    riskDefense: '/ad/api/creation/v1/aweme/get-account-risk-defense',
    awemeList: '/ad/api/creation/v1/aweme/get-aweme-list-v2',
    productDetail: '/ad/api/creation/v1/product/get-product-detail',
    listProducts: '/ad/api/creation/v1/product/list-products',
    nameExists: '/ad/api/creation/agw/ad/name/isOrderNameExist',
    checkText: '/ad/api/creation/v1/material/check-text',
    detail: '/ad/api/creation/v1/ad/ad-detail-plus',
    suggestedBudget: '/ad/api/creation/v1/uni_prom/get-suggested-budget',
    suggestedEstimate: '/ad/api/creation/v1/uni_prom/get-suggested-estimate',
    nobidAigc: '/ad/api/creation/material/enable-nobid-aigc',
    roiSuggestion: '/ad/api/creation/v1/roi2-goal/batch-get-suggestion',
    create: '/ad/api/creation/v1/ad/create',
    list: '/ad/api/pmc/v1/uni-promotion/ad/list-required',
});
/** Everything the command may READ, in the order a run reads it (the identity precheck's own user/info comes first when --expect-* is given). */
export const GATE_READS = [`GET ${P.shopLimitStatus}`, `GET ${P.riskDefense}`];
/** One lookup of the product picker (list-products, the product's id as the keyword): a run makes one per product, after get-product-detail and again just before the send. */
export const PICK = `GET ${P.listProducts}`;
/** The lookups for the default fixture's two products. */
export const PICKS = [PICK, PICK];
export const READS = [
    `GET ${P.userInfo}`, `GET ${P.whitelist}`, ...GATE_READS, `GET ${P.awemeList}`, `POST ${P.productDetail}`, ...PICKS, `POST ${P.nameExists}`, `GET ${P.checkText}`,
];
/** What a 放量 run reads on top of READS, in the order it reads them: the suggested budget, the 权益预估, and (AIGC on for the account and the 抖音号) the AIGC switch. */
export const NOBID_EXTRA_READS = [`GET ${P.suggestedBudget}`, `GET ${P.suggestedEstimate}`, `GET ${P.nobidAigc}`];
export const NOBID_READS = [...READS, ...NOBID_EXTRA_READS];
/** A 控成本 run reads the account's ROI cap (roi2-goal/batch-get-suggestion) once it has the 抖音号 and the products: the last of its reads, and again just before the send after the gates. */
export const CUSTOM_READS = [...READS, `POST ${P.roiSuggestion}`];
export const ROI_READ = `POST ${P.roiSuggestion}`;
export const CREATE = `POST ${P.create}`;
export const DETAIL = `GET ${P.detail}`;
export const LIST = `POST ${P.list}`;

/** One row of get-aweme-list-v2 (marGoal 1), every field the wave-1 contract reads, each with its own value. */
export const awemeRow = (over = {}) => ({
    userId: AWEME, hasShopPermission: true,
    // the page reads awemeUserInfo.id: it follows the row's userId unless a test says otherwise
    awemeUserInfo: { id: over.userId ?? AWEME, name: NICK, uniqueId: 'ceshi_unique_a', showId: 'ceshi_show_a', shortId: 'ceshi_short_a' },
    authTypes: [1], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 1, startTime: '1780000000', endTime: '1900000000',
    isAwemeC: false, isCancellationProgress: false,
    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
    productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true },
    productUniPromInfo: { isAllowMall: true },
    ...over,
});

/** One row of get-aweme-list-v2 (marGoal 2): the wave-1 contract's live shape (anchor limit, 直播全域 apply block, the 全域 limits), each field with its own value. */
export const awemeLiveRow = (over = {}) => ({
    userId: AWEME, isExcellentLiveRoom: false,
    awemeUserInfo: { id: over.userId ?? AWEME, name: NICK, uniqueId: 'ceshi_unique_a', showId: 'ceshi_show_a', shortId: 'ceshi_short_a' },
    authTypes: [1], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 3, startTime: '1780000001', endTime: '1900000001',
    isAwemeC: false, isCancellationProgress: false,
    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
    anchorLimitInfo: { isAnchorLivePermissionLimit: false, anchorLimit: { anchorLimitStatus: 1, reason: '', anchorScoreStatus: 2, anchorScoreType: 3 } },
    uniPromLimitInfo: { isRoi2GroupCreated: false, isOverallMarketingAdCreated: false, tc: { isLimitEffective: false }, noBid: { isLimitEffective: false } },
    uniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true },
    ...over,
});

/** One product as the page's code reads get-product-detail: the product, its channel info, and the reasons it cannot be delivered. */
export const product = (id, over = {}) => ({ info: { id, name: `测试商品${id.slice(-2)}`, ecpProductTagList: [101, 102] }, channel: { channel: 3 }, desc: undefined, ...over });

/**
 * One row of list-products as the picker's page code reads it (product-picker.mjs pickerRow): { productInfo, channel?, grayOutCheckResults? }, available by default; `info` changes
 * the product (isCreateRoi2Limit, createRoi2LimitAdId, isInUniPromShop, roi2ShopAuthStatus …), `row` the row (grayOutCheckResults, channel). Every value is made up.
 */
export const pickerRow = (id, { info = {}, row = {} } = {}) => ({
    productInfo: {
        id, productId: id, name: `测试商品${id.slice(-2)}`, priceLower: 1990, sellNum: 12, purchasableStockNum: 50, auditTime: '1780000000',
        categoryDetail: { firstCname: '类一', secondCname: '类二', thirdCname: '类三', fourthCname: '' }, ecpProductTagText: [{ label: '测试标签', desc: '' }],
        isInUniPromShop: false, isCreateRoi2Limit: false, hasRelatedStarTask: false, shopName: '测试店铺',
        ...info,
    },
    ...row,
});

/** A fresh platform. `write` chooses what the create endpoint does (see the table below); every other field is what the reads answer. */
export function fresh(over = {}) {
    return {
        write: 'ok',
        // (user/info answers ecpAccountType 1 — a 抖店 account, the one whose 「全部」 tab the product picker's lookups model — unless accountInfo says another: `ecpAccountType: undefined` drops it)
        accountInfo: {}, shopLimitStatus: { shopLimitStatus: 1 }, riskDecision: { decision: { reject: false } },
        abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 } },
        whitelist: { hitProductNobidAllowList: false, uni_material_unlimited: false, hitLiveNobidAllowList: false },
        // the 放量 answers (the data the page's code reads; made-up numbers). *Answer, when set, is the platform's whole JSON answer instead.
        suggested: { budget: 500, budgetMin: 30, budgetMax: 999999999.99, budgetDanger: 5000, isNobidCompensateInvalid: false, suggestedBudgetList: [], estimateTransCostList: [], uuid: 'ceshi-uuid-1' },
        estimate: {
            isShowEstimate: true, isZero: false, transDay: '7', transBaseMoney: '', minEstimateConvert: '12', maxEstimateConvert: '20', estimateConvert: '16', minEstimateRoi: 2.1, maxEstimateRoi: 3.2,
            estimateRoi: 2.6, uuid: 'ceshi-uuid-2',
        },
        nobidAigc: true,
        suggestedAnswer: undefined, estimateAnswer: undefined, nobidAigcAnswer: undefined,
        // the ROI suggestion the page asks for the 抖音号 and the products (the data the page's code reads; made-up numbers): the platform's suggested goal and the account's cap. *Answer, when set, is the whole JSON answer.
        roiOutput: { ecpRoi2Goal: 2.2, roi2UpperBound: 7.5, whiteListMap: { dualCommissionCreationDeliveryLogic: false } }, roiAnswer: undefined, roiRefuse: false, suggestionBodies: [],
        // the 推直播间 page's two reads (made-up numbers that neither block nor warn the default live flags: budget 300.5, roi 2.5): get-suggested-budget for marGoal 2, and the two outputs
        // (整体支付ROI 326, 净成交ROI 576) of roi2-goal/batch-get-suggestion for marGoal 2 inputs. *Answer, when set, is the platform's whole JSON answer; liveRoiRefuse answers a business refusal.
        liveBudget: { budget: 300, budgetMin: 300, budgetMax: 999999999.99, budgetDanger: 0, isNobidCompensateInvalid: false, suggestedBudgetList: [], estimateTransCostList: [], uuid: 'ceshi-uuid-3' },
        liveBudgetAnswer: undefined,
        liveEstimate: {
            isShowEstimate: true, minEstimateConvert: '8', estimateConvert: '14', estimateRoi: 2.4, minEstimateRoi: 1.8,
        },
        liveEstimateAnswer: undefined,
        liveRoiOutputs: [
            { ecpRoi2Goal: 2.4, roi2UpperBound: 9.6, orderPayRate: '0.9', roi2GoalEstimationList: [] },
            { ecpRoi2Goal: 3.1, roi2UpperBound: 12.5, orderPayRate: '0.8', roi2GoalEstimationList: [] },
        ],
        liveRoiAnswer: undefined, liveRoiRefuse: false,
        // more fields of user/info's userInfo (enterFrom / loginFrom: the 推直播间 page's orderChannel rule)
        userInfo: {},
        awemes: [awemeRow()],
        awemesLive: [awemeLiveRow()],
        // the product picker (list-products): by product id, `{ info, row }` changes the row (see pickerRow), null = the picker lists nothing for that id; *Answer, when set, is the platform's
        // whole JSON answer (a function of the keyword and the URL, or the answer itself); `pickerRows(keyword)`, when set, gives the rows (a listing of several products)
        picker: {}, pickerAnswer: undefined, pickerRows: undefined,
        products: { [P1]: product(P1), [P2]: product(P2, { channel: undefined, info: { id: P2, name: '测试商品12' } }), [P3]: product(P3, { desc: { 3: '暂不支持' } }) },
        takenNames: new Set(),
        dangerWords: [],
        plans: {}, // by id: the detail the platform holds
        listed: [], // extra rows of the plan list (name lookup)
        bodies: [], headers: [], queries: [],
        shop: SHOP, aavid: AAVID, user: USER,
        detailLag: false, // ad-detail-plus does not know a plan yet
        ...over,
    };
}

const ok = (data) => ({ status_code: 0, message: 'success', data });

/** The plan the platform stores for a create body, in the fields ad-detail-plus carries (the captured ones; ROI goal and times as the page's transformers name them). */
export function detailFromBody(id, body) {
    const cmd = body.deliveryCmds[0];
    const s = cmd.deliveryStrategyCmd;
    return {
        adDetailInfo: {
            id, orderId: ORDER_ID, name: body.orderName, budget: s.budget, budgetMode: s.budgetMode, budgetModeView: s.budgetMode,
            smartBidType: s.smartBidType, smartBidTypeName: s.smartBidType === 7 ? 'NO_BID' : 'CUSTOM', dailyDeliverySeconds: s.dailyDeliverySeconds, ecpRoi2Goal: s.ecpRoi2Goal,
            deepExternalAction: s.deepExternalAction, scheduleType: s.scheduleType, startTime: s.startTime ?? '1789500000', endTime: s.endTime ?? '1901000000', qcpxMode: s.QCPXMode, marGoal: body.marGoal,
            adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中', modifyTime: '1789500001',
            autoManageCmd: { enableAutoManage: true, enableFollowMaterial: false, enableAutoPause: false, enableAigcCreative: body.autoManageCmd.enableAigcCreative ?? false, enableStarCreative: false, adlabMode: 1 },
            ...(cmd.createMultiProductsCreative ? { createMultiProductsCreative: cmd.createMultiProductsCreative.map((c) => ({ productId: c.productId, createCreativeInfo: { creativeType: 2 } })) } : {}),
            operation: { optStatusOperation: { editable: true, msg: '' }, budgetEditOperation: { editable: true, msg: '' } },
        },
        goodsInfos: (cmd.promotionObjectCmd.productIDs ?? []).map((pid) => ({ id: pid })),
        boundUser: body.extra.boundUserID.map((uid) => ({ userId: uid, awemeUserInfo: { id: uid } })),
    };
}

/**
 * The fake platform (a `pageFactory` handler). `state.write`, for POST ad/create:
 *   'ok' creates the plan, answers { adId, orderId }         'number' the same, the adId a JSON number         'orderonly' answers only an orderId
 *   'noid' creates it, answers an empty data                 'noid-lost' answers an empty data and creates nothing
 *   'refuse' answers a business refusal, creates nothing     'refuse-applied' refuses, but the plan exists       'lost' creates it, then the connection drops
 *   'lost-nothing' the connection drops, nothing created     'empty' creates it, answers an empty 200            'wall' answers 429
 *   'login' answers the platform's login words               'ignored' answers ok with an id but stores a different plan (name and budget changed)
 *   'ignored-budget' answers ok but stores the plan with another budget
 *   'bignum' creates it, names the adId with a number above 2^53   'notsent' the page could not even start the request
 *   'bigorder' creates it, names an adId below 2^53 and an orderId ABOVE 2^53, both as JSON numbers (only the orderId lost its digits)
 *   'bigorderonly' creates it, names only an orderId above 2^53 (a JSON number)
 * `state.tamper(detail)`, when set, edits the plan the platform STORES (the detail object ad-detail-plus answers) after it was built from the request: the way to make the platform
 * hold something other than what was asked in ONE field (a start time, a name, a list it does not carry …) without any other field moving.
 */
export function platform(state) {
    return async ({ method, url, body, headers }) => {
        const p = url.pathname;
        state.queries.push({ method, path: p, query: Object.fromEntries(url.searchParams) });
        if (method === 'GET' && p === P.userInfo) {
            return ok({
                shopInfo: { shopId: state.shop }, accountInfo: { advId: state.aavid, ecpAccountType: 1, ...state.accountInfo }, userInfo: { userId: state.user, ...state.userInfo },
                abInfo: state.abParams === undefined ? undefined : { parameters: typeof state.abParams === 'string' ? state.abParams : JSON.stringify(state.abParams), rspType: 1 },
            });
        }
        if (method === 'GET' && p === P.shopLimitStatus) return ok(state.shopLimitStatus);
        if (method === 'GET' && p === P.riskDefense) return ok(state.riskDecision);
        if (method === 'GET' && p === P.whitelist) return ok(state.whitelist);
        if (method === 'GET' && p === P.awemeList) {
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            const all = url.searchParams.get('marGoal') === '2' ? state.awemesLive : state.awemes;
            const rows = all.slice((page - 1) * size, page * size);
            return ok({ bindAwemeUserInfos: rows, pagination: { page: String(page), pageSize: String(size), totalPage: String(Math.ceil(all.length / size)), totalNum: String(all.length) } });
        }
        if (method === 'POST' && p === P.productDetail) {
            const infos = {}; const channels = {}; const desc = {};
            for (const id of body.productIds) {
                const pr = state.products[id];
                if (!pr) continue;
                infos[id] = pr.info;
                if (pr.channel) channels[id] = pr.channel;
                if (pr.desc) desc[id] = pr.desc;
            }
            return ok({ productInfos: infos, productChannelInfos: channels, desc });
        }
        if (method === 'GET' && p === P.listProducts) {
            const keyword = url.searchParams.get('keyword');
            if (state.pickerAnswer !== undefined) return typeof state.pickerAnswer === 'function' ? state.pickerAnswer(keyword, url) : state.pickerAnswer;
            const rows = state.pickerRows !== undefined
                ? state.pickerRows(keyword)
                : Object.keys(state.products).filter((id) => id === keyword && state.picker[id] !== null).map((id) => pickerRow(id, state.picker[id] ?? {}));
            return ok({
                productListInfos: rows, pagination: { page: '1', pageSize: '30', totalPage: String(rows.length === 0 ? 0 : 1), totalNum: String(rows.length), cursor: '', hasMore: false },
                productTagDescs: [], extra: {},
            });
        }
        if (method === 'POST' && p === P.nameExists) return ok({ isExisted: state.takenNames.has(body.name) });
        if (method === 'GET' && p === P.checkText) return ok({ dangerWords: state.dangerWords });
        if (method === 'GET' && p === P.suggestedBudget) {
            if (url.searchParams.get('marGoal') === '2') return state.liveBudgetAnswer ?? ok(state.liveBudget);
            return state.suggestedAnswer ?? ok(state.suggested);
        }
        if (method === 'GET' && p === P.suggestedEstimate) {
            if (url.searchParams.get('marGoal') === '2') return state.liveEstimateAnswer ?? ok(state.liveEstimate);
            return state.estimateAnswer ?? ok(state.estimate);
        }
        if (method === 'GET' && p === P.nobidAigc) return state.nobidAigcAnswer ?? ok(state.nobidAigc);
        if (method === 'POST' && p === P.roiSuggestion) {
            state.suggestionBodies.push(body);
            state.onSuggestion?.();
            if (body.getSuggestedRoiGoalInputs?.[0]?.marGoal === 2) {
                if (state.liveRoiRefuse) return { status_code: 40002, message: '建议服务暂不可用' };
                return state.liveRoiAnswer ?? ok({ getSuggestedRoiGoalOutputs: state.liveRoiOutputs });
            }
            if (state.roiRefuse) return { status_code: 40002, message: '建议服务暂不可用' };
            return state.roiAnswer ?? ok({ getSuggestedRoiGoalOutputs: [state.roiOutput] });
        }
        if (method === 'GET' && p === P.detail) {
            const id = url.searchParams.get('adid');
            if (state.detailLag || !state.plans[id]) return ok({});
            return ok(state.plans[id]);
        }
        if (method === 'POST' && p === P.list) {
            const rows = [...Object.entries(state.plans).map(([id, d]) => ({ id, name: d.adDetailInfo.name })), ...state.listed];
            return ok({ adInfos: rows, adGoodsMap: {}, pagination: { page: 1, pageSize: 20, totalNum: String(rows.length) }, moduleErrors: {}, sessionId: 's1' });
        }
        if (method === 'POST' && p === P.create) {
            state.bodies.push(body);
            state.headers.push(headers);
            const built = (id) => { const d = detailFromBody(id, body); if (state.tamper) state.tamper(d); return d; };
            const store = () => { state.plans[PLAN_ID] = built(PLAN_ID); };
            const storeBudgetOff = () => { const d = built(PLAN_ID); d.adDetailInfo.budget = '1'; state.plans[PLAN_ID] = d; };
            const storeIgnored = () => { const d = built(PLAN_ID); d.adDetailInfo.name = '别的名字'; d.adDetailInfo.budget = '1'; state.plans[PLAN_ID] = d; };
            const answerRaw = (text) => raw({ sent: true, status: 200, responseURL: url.href, contentType: 'application/json', text, headerNames: ['content-type'] });
            switch (state.write) {
                case 'ok': store(); return ok({ adId: PLAN_ID, orderId: ORDER_ID });
                case 'number': state.plans[SAFE_ID] = built(SAFE_ID); return ok({ adId: Number(SAFE_ID), orderId: Number(SAFE_ORDER_ID) });
                case 'bigorder': state.plans[SAFE_ID] = built(SAFE_ID); return answerRaw(`{"status_code":0,"message":"success","data":{"adId":${SAFE_ID},"orderId":${ORDER_ID}}}`);
                case 'bigorderonly': store(); return answerRaw(`{"status_code":0,"message":"success","data":{"orderId":${ORDER_ID}}}`);
                case 'orderonly': store(); return ok({ orderId: ORDER_ID });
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
                case 'ignored-budget': storeBudgetOff(); return ok({ adId: PLAN_ID, orderId: ORDER_ID });
                case 'bignum': store(); return raw({ sent: true, status: 200, responseURL: url.href, contentType: 'application/json', text: `{"status_code":0,"message":"success","data":{"adId":${PLAN_ID}99,"orderId":${ORDER_ID}}}`, headerNames: ['content-type'] });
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
        return Object.assign(r, { factory, state, seen: seenOf(factory) });
    };
}

/**
 * Like makeGo, but also records what stderr held at the moment the create POST reached the platform (`atWrite`, one text per create POST): what a person reading a run live has
 * been told BEFORE the write goes out. `--help`-style runs do not use it.
 */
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
        return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), factory, state, seen: seenOf(factory), atWrite };
    };
}

/** The whitelist that lets an account create 放量 plans. */
export const NOBID_WHITELIST = Object.freeze({ hitProductNobidAllowList: true, uni_material_unlimited: false, hitLiveNobidAllowList: false });
/** The flags of a valid 放量 plan (no ROI goal), to be overridden per test. */
export const nobidFlags = (over = {}) => flags({ '--bid': 'nobid', '--roi': null, '--budget': '500', ...over });

/** The flags of a valid 控成本 plan (all required ones), to be overridden per test. */
export const flags = (over = {}) => {
    const base = { '--name': NAME, '--aweme': AWEME, '--product': `${P1},${P2}`, '--budget': '300.5', '--roi': '2.5', '--qcpx': 'off' };
    const merged = { ...base, ...over };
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
