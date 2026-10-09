// Shared by the tests of the two conversion writes (plan-upgrade-overall, plan-downgrade-uni; not a test file: no ".test." in the name). A fake 千川 platform behind the REAL page transport
// (qianchuan-write-helpers.mjs) that extends the plan platform of qianchuan-plan-helpers.mjs with what a conversion needs: a plan with a scene, a schedule, a twin, limits and 抖音号, the read the
// 升级乘方 dialog makes (GET get_overall_marketing_upgrade_ad), the edit form's detail read (GET adDetail), and the conversion itself (POST update_uni_promotion_roi with an AdlabScene key).
// It answers only in the shapes the page's code reads or the live reads of 2026-10-09 showed (the upgrade-info answer: a map keyed by the plan id with { adId, marGoal, isUniPromShop,
// overallRoiCostItems, smartBidType, isUniPromShopMultiAweme }, an EMPTY map for a plan that is a 乘方 plan already). Every id, name and number here is made up.
import assert from 'node:assert/strict';
import * as P from './qianchuan-plan-helpers.mjs';
import { lostConnection, raw } from './qianchuan-write-helpers.mjs';

export * from './qianchuan-plan-helpers.mjs';
export const UPGRADE_INFO_PATH = '/ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad';
export const ADDETAIL_PATH = '/ad/api/creation/v1/ad/adDetail';
export const FUTURE_START = '1795000000';
export const FUTURE_END = '1798000000';
/** The aweme accounts of the fake plans (made up; the real ones are account identifiers and never appear in the repository). */
export const AWEME_1 = '9400000000000001';
export const AWEME_2 = '9400000000000002';

/**
 * One plan of the fake platform: a 控成本 推商品 plan of the 全域 table (scene 0), paused, with a future start, an ROI goal, no cost items, and the platform's answer to the upgrade-info read
 * (`upgradeItems`: the list the GET carries for it). `scene` is the number in autoManageCmd.adlabScene (undefined: the detail says none).
 */
export const convertPlan = (over = {}) => P.plan({
    ...P.OFF, smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, overallRoiCostItems: [], scene: 0, scheduleType: 2, startTime: FUTURE_START, endTime: FUTURE_END,
    upgradeItems: [3, 4], editEditable: true, editMessage: '', ...over,
});
/** The same plan as a 乘方 plan: scene 1, the cost items the platform keeps for it, an EMPTY upgrade-info map (as a live 乘方 plan's read answered). */
export const overallPlan = (over = {}) => convertPlan({ scene: 1, overallRoiCostItems: [3, 4], upgradeItems: undefined, deepExternalAction: 576, awemeUids: [AWEME_1], ...over });

/** ad-detail-plus for a conversion plan: the base fixture plus the fields the conversion commands read (only the ones the plan object sets). */
export function convertDetailOf(id, p) {
    const d = P.detailOf(id, p);
    const info = d.data.adDetailInfo;
    if (p.scene !== undefined) info.autoManageCmd = { enableAutoManage: true, adlabScene: p.scene, ...(p.autoMulti === undefined ? {} : { isMultiAwemeUid: p.autoMulti }) };
    if (p.scheduleType !== undefined) info.scheduleType = p.scheduleType;
    if (p.startTime !== undefined) info.startTime = p.startTime;
    if (p.endTime !== undefined) info.endTime = p.endTime;
    if (p.editEditable !== undefined) info.operation.editOperation = { editable: p.editEditable, code: 0, msg: p.editMessage ?? '' };
    if (p.brother !== undefined) info.roi2BrotherAdInfo = p.brother;
    if (p.limits !== undefined) info.adLimits = p.limits;
    if (p.awemeUids !== undefined && p.detailHasAweme !== false) {
        info.createMultiProductsCreative = p.awemeUids.map((uid, i) => ({ productId: `5000000000000000${i + 1}`, awemeUid: uid, createCreativeInfo: { creativeType: 1 } }));
    } else if (p.awemeUids !== undefined) {
        info.createMultiProductsCreative = p.awemeUids.map((uid, i) => ({ productId: `5000000000000000${i + 1}`, createCreativeInfo: { creativeType: 1 } }));
    }
    if (p.multi !== undefined) info.isMultiAwemeUid = p.multi;
    if (p.shopId !== undefined) info.uniPromShopId = p.shopId;
    return d;
}

/** The creation read of the edit form (GET adDetail) for a plan: only the part the conversion commands read — the creatives with their aweme accounts. */
export function adDetailOf(id, p) {
    return {
        status_code: 0, message: 'success',
        data: {
            adDetailInfo: {
                id, isMultiAwemeUid: p.multi ?? false,
                createMultiProductsCreative: (p.adDetailAwemeUids ?? p.awemeUids ?? []).map((uid, i) => ({
                    productId: `5000000000000000${i + 1}`, ...(uid === undefined ? {} : { awemeUid: uid }), createCreativeInfo: { creativeType: 1 }, channelInfo: { channelType: '1', channelId: '0' }, awemeSource: 1,
                })),
            },
        },
    };
}

/**
 * What GET get_overall_marketing_upgrade_ad answers for a plan: a map keyed by the plan id with the entry the live read showed, or an EMPTY map (a 乘方 plan; a plan the whitelist excludes).
 * `state.upgradeInfoMode`: 'empty' (empty map), 'noentry' (an entry for another plan only), 'noitems' (the entry without overallRoiCostItems), 'emptyitems', 'error', 'wall',
 * 'garbled' (the map is a list), 'badadid', 'badflag', 'texts' (items that are text), 'shop' (isUniPromShop true), 'multi' (isUniPromShopMultiAweme true), 'nobid' (smartBidType 7), 'live' (marGoal 2).
 */
function upgradeInfoAnswer(state, id) {
    const p = state.plans[id];
    const mode = state.upgradeInfoMode;
    if (mode === 'error') return { status_code: 40005, message: '升级信息服务繁忙' };
    if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    if (mode === 'garbled') return { status_code: 0, message: 'success', data: { overallMarketingUpgradeAdMap: [] } };
    if (mode === 'nodata') return { status_code: 0, message: 'success' };
    const entry = {
        adId: id, marGoal: 1, isUniPromShop: false, overallRoiCostItems: p.upgradeItems ?? [], smartBidType: p.smartBidType, isUniPromShopMultiAweme: false,
    };
    if (mode === 'noitems') delete entry.overallRoiCostItems;
    if (mode === 'emptyitems') entry.overallRoiCostItems = [];
    if (mode === 'texts') entry.overallRoiCostItems = ['3', '4'];
    if (mode === 'badadid') entry.adId = '1000000000000000099';
    if (mode === 'badflag') entry.isUniPromShop = 'no';
    if (mode === 'shop') entry.isUniPromShop = true;
    if (mode === 'multi') entry.isUniPromShopMultiAweme = true;
    if (mode === 'nobid') entry.smartBidType = 7;
    if (mode === 'live') entry.marGoal = 2;
    const empty = mode === 'empty' || p.upgradeItems === undefined;
    const map = empty ? {} : mode === 'noentry' ? { '1000000000000000099': entry } : { [id]: entry };
    return { status_code: 0, message: 'success', data: { overallMarketingUpgradeAdMap: map } };
}

/** What a conversion write does to the fake plan (the platform's work): the scene, the goal, the goal type and the cost items; `mode` can make it do more or less. */
function applyConversion(state, element, mode) {
    const p = state.plans[element.ID];
    state.shadow ??= {};
    state.shadow[element.ID] = { ...p };
    p.scene = element.AdlabScene;
    p.ecpRoi2Goal = element.value;
    p.deepExternalAction = element.DeepExternalAction;
    if (mode !== 'noitems') p.overallRoiCostItems = element.OverallROICostItems;
    p.modifyTime = '1789500999';
    if (mode === 'starts') Object.assign(p, P.ON);
    if (mode === 'otheritems') p.overallRoiCostItems = [1, 2];
    if (mode === 'renames') p.name = '被改了名的计划';
    if (mode === 'goalmoves') p.ecpRoi2Goal = element.value + 1;
    if (mode === 'budgetmoves') p.budget = '1234500';
    if (mode === 'schedulemoves') p.endTime = '1799000000';
    if (mode === 'sceneodd') p.scene = 7;
    if (mode === 'deletes') Object.assign(p, P.DELETED);
    if (mode === 'redelivers') Object.assign(p, { adDeliveryType: 12, adDeliveryName: '审核中' });
    state.lagLeft ??= {};
    if (state.lag) state.lagLeft[element.ID] = state.lag;
}

const resultsFor = (id, rows) => ({ status_code: 0, message: 'success', data: { results: rows.map((r) => ({ flag: r.flag, object: { objectId: r.id ?? id }, ...(r.error ? { error: { errorMessage: r.error } } : {}) })), isAsync: false, taskId: '0' } });

/**
 * The fake platform. `state` is P.fresh's (plans by id, `write`, `bodies`, `reads` …) plus: `state.whitelist` (the flag map; the default of P has inOverallMarketingWhiteList and
 * hitCommissionFreeUpgrade true), `state.upgradeInfoMode` (see upgradeInfoAnswer), `state.adDetailMode` ('error' / 'noaweme' / 'garbledlist'), `state.lag` (how many detail reads after a conversion still show the plan
 * as it was). The conversion write (an UpdateRoi2Infos element with an AdlabScene key) is applied by `state.write`:
 *   'ok' applies and answers results[0].flag true         'ignored' answers ok and applies nothing           'noresults' applies, answers data {}            'emptyresults' applies, results []
 *   'tworesults' applies, two rows                        'flagfalse' refuses by name (flag false), applies nothing   'unnamed' flag false naming no plan, applies   'refuse' a business refusal, nothing applied
 *   'lost' applies, then the connection drops             'empty' applies, answers an empty 200              'wall' 429                                       'login' the login words
 *   'starts' applies and turns the plan ON                'noitems' applies the scene but leaves the items empty    'otheritems' applies the scene with other items than the ones sent    'renames' / 'goalmoves' / 'budgetmoves' / 'schedulemoves' apply and move one more field
 *   'sceneodd' applies and leaves a scene that is neither 0 nor 1       'async' answers { isAsync, taskId } and applies nothing    'stranger' lists another plan's id
 *   'deletes' applies and leaves the plan reading as deleted (adDeliveryType 4)       'redelivers' applies and moves the delivery state to another one than deleted (12, 审核中)
 * Every other path is the plan platform's (qianchuan-plan-helpers.mjs platform).
 */
export function convertPlatform(state) {
    const base = P.platform(state);
    return (req) => {
        const { url, body } = req;
        const p = url.pathname;
        if (p === UPGRADE_INFO_PATH) {
            state.infoQueries = [...(state.infoQueries ?? []), Object.fromEntries(url.searchParams)];
            const id = url.searchParams.get('AdID');
            return Object.hasOwn(state.plans, id) ? upgradeInfoAnswer(state, id) : { status_code: 40004, message: '计划不存在' };
        }
        if (p === ADDETAIL_PATH) {
            state.adDetailReads = (state.adDetailReads ?? 0) + 1;
            state.adDetailQueries = [...(state.adDetailQueries ?? []), Object.fromEntries(url.searchParams)];
            const id = url.searchParams.get('adId');
            if (state.adDetailMode === 'error') return { status_code: 40006, message: '编辑详情服务繁忙' };
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const d = adDetailOf(id, state.plans[id]);
            if (state.adDetailMode === 'noaweme') for (const c of d.data.adDetailInfo.createMultiProductsCreative) delete c.awemeUid;
            if (state.adDetailMode === 'garbledlist') d.data.adDetailInfo.createMultiProductsCreative = { 0: { awemeUid: AWEME_1 } };
            return d;
        }
        if (p === P.ROI_PATH && Array.isArray(body?.UpdateRoi2Infos) && body.UpdateRoi2Infos.some((e) => Object.hasOwn(e, 'AdlabScene'))) {
            state.bodies.push(body);
            const mode = state.write;
            const [element] = body.UpdateRoi2Infos;
            const id = element.ID;
            if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (mode === 'refuse') return { status_code: 40001, message: `升级失败 ${state.shop ?? P.SHOP}` };
            if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            if (mode === 'async') return { status_code: 0, message: 'success', data: { isAsync: true, taskId: '7300000000000000001' } };
            if (mode !== 'ignored' && mode !== 'flagfalse') applyConversion(state, element, mode);
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'noresults') return { status_code: 0, message: 'success', data: {} };
            if (mode === 'emptyresults') return { status_code: 0, message: 'success', data: { results: [] } };
            if (mode === 'tworesults') return resultsFor(id, [{ flag: true }, { flag: true, id: '1000000000000000077' }]);
            if (mode === 'flagfalse') return resultsFor(id, [{ flag: false, error: '计划状态不允许升级' }]);
            if (mode === 'unnamed') return { status_code: 0, message: 'success', data: { results: [{ flag: false, error: { errorMessage: '系统繁忙' } }] } };
            if (mode === 'stranger') return resultsFor(id, [{ flag: true, id: '1000000000000000099' }]);
            return resultsFor(id, [{ flag: true }]);
        }
        return base(req);
    };
}

/** A fresh state for the conversion tests: plans by id, the base fixture's bookkeeping, the detail read replaced by the conversion detail (with the lag a test asks for). */
export function convertFresh(write = 'ok', plans = { [P.A]: convertPlan() }, extra = {}) {
    const state = P.fresh(write, plans, extra);
    state.readBroken = (id) => {
        if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
        if ((state.lagLeft?.[id] ?? 0) > 0) {
            state.lagLeft[id] -= 1;
            return convertDetailOf(id, state.shadow[id]);
        }
        return convertDetailOf(id, state.plans[id]);
    };
    return state;
}

/** A runner for one conversion command: every run asserts its cleanup (as many transports closed as made), like P.makeGo, over the conversion platform. */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, tabs } = {}) {
        const factory = P.pageFactory(convertPlatform(state), { ...(context === undefined ? {} : { context }), ...(tabs === undefined ? {} : { tabs }) });
        const r = await P.runCommand(argv, module, name, factory, { env });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: P.seenOf(factory), state };
    };
}

/** The writes of a run that are conversion requests (a POST to update_uni_promotion_roi), parsed. */
export const conversionWrites = (r) => r.factory.sent.filter((s) => s.method === 'POST' && s.path === P.ROI_PATH);
