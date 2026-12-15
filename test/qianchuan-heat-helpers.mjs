// Shared by the 千川 素材追投 tests (heat-start; not a test file: no ".test." in the name). A fake 千川 platform behind the REAL page transport (qianchuan-write-helpers.mjs): it answers only in
// the shapes the plan table's own code reads (uni-pmc as served 2026-11-25) or a capture shows — ad-detail-plus (captured), get-whitelist (captured: a flat map of flags), the live list's
// list-required rows (live-common.mjs contract) and list-optional rows (adInfos with assistTaskInfoMap["2"] { showStatus, reason, operation.create { visible, editable, reason } } and aggregateCid,
// adRoomInfoMap), the material list-optional (data.materialInfoMap[<id>].canMaterialHeat { enable, reason }), get-assist-task-total-budget (data.currentBudget / budgetUpperLimit),
// get-suggested-bid (data.suggestBid), check-common-quota (data.checkResult { maxQuota, currentQuota }), PrecheckRetargetFans (data.InvalidAwemeInfos [{ ID, Name }]), the two name checks
// (data.isExisted, data.dangerWords) and the create (status_code; data.failedReason). NONE of these answers was ever seen for a 素材追投 task: it is the page's reading, not a recording.
//
// THE TASK LIST of the read-back is the plan detail's 调控 tab list as heat-tasks-common.mjs readHeatTasks reads it: its two requests (the captured column configuration, the nested
// list-required with AssistTaskFilter) are answered by the fake of qianchuan-heat-tasks-helpers.mjs (heatPlatform), over the SAME task rows (`state.tasks`, rows in that fake's shape):
// a create the fake applies adds a row there, so the read-back runs through the real reader. Every id, name and number here is made up.
import assert from 'node:assert/strict';
import * as heatStart from '../src/commands/qianchuan/heat-start.mjs';
import { DELETED, DETAIL_PATH, OFF, ON, assertSignedPost, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { liveAd, liveAnswer, roomEntry } from './qianchuan-live-helpers.mjs';
import { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import { CONFIG_PATH, freshHeat as freshTasks, heatPlatform as tasksPlatform, task as taskRow } from './qianchuan-heat-tasks-helpers.mjs';

export { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, DELETED, DETAIL_PATH, OFF, ON, assertSignedPost, plan, raw, seenOf };

export const CREATE_PATH = '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task';
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const OPTIONAL_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';
export const SUMMARY_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-summary';
export const MATERIAL_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-optional';
export const LIMIT_PATH = '/ad/api/pmc/v1/uni-promotion/ad/get-assist-task-total-budget';
export const SUGGEST_PATH = '/ad/api/creation/v1/delivery-strategy/get-suggested-bid';
export const QUOTA_PATH = '/ad/api/pmc/v1/uni-promotion/ad/check-common-quota';
export const PRECHECK_PATH = '/ad/api/promotion/agw/PrecheckRetargetFans';
export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
export const EXISTS_PATH = '/ad/api/creation/v1/ad/isOrderNameExist';
export const TEXT_PATH = '/ad/api/creation/v1/material/check-text';
export const IDENTITY_PATH = '/ad/api/v1/account/user/info';
export const ROI_SUGGEST_PATH = '/ad/api/creation/v1/roi2-goal/batch-get-suggestion';
export const SHOPS_PATH = '/ad/api/creation/v1/new-customer/get-shop-list-by-adv-id';
export { CONFIG_PATH };

export const L = '1000000000000000201'; // a 控成本 live plan
export const N = '1000000000000000202'; // a 放量 live plan
export const P = '1000000000000000203'; // a 推商品 plan
export const CID = '7300000000000000301'; // the live row's aggregateCid (19 digits: kept as text)
export const AWEME = '6600000000000000401';
export const V1 = '7400000000000000501';
export const V2 = '7400000000000000502';
export const FAN1 = '7500000000000000601';
export const FAN2 = '7500000000000000602';
export const CAT1 = '7600000000000000701';
export const GSHOP1 = '900000101'; // an authorised shop for 店铺新客 (made up)
export const GSHOP2 = '900000102';

/** The flags the account holds unless a test gives its own: the audience flag on, the quota flag off, nothing that adds an optional module beyond the plain ones. */
export const DEFAULT_FLAGS = Object.freeze({ roi2_live_add_assist_audience: true, live_r2_assist_task_material_heat_quota: false, inOverallMarketingWhiteList: false, isHitLiveCofundedAdWhiteList: false });

const allowed = { visible: true, editable: true, reason: '' };
/** The row's assistTaskInfoMap["2"] as the cell reads it: create offered. */
export const openEntry = (over = {}) => ({ showStatus: 1, reason: '', operation: { create: { ...allowed }, statistics: { visible: true, editable: true, reason: '' } }, ...over });

/**
 * The state of the fake. `plans` are the details (qianchuan-plan-helpers `plan`, marGoal 2 for L / N); `rows[id]` the list-optional row extras (assistTaskInfoMap, aggregateCid, budget …;
 * `undefined` keys are left out); `heat[mid]` a video's canMaterialHeat; `limit` the budget limit answer's data; `tasks[planId]` the task rows of the 调控 tab (qianchuan-heat-tasks-helpers
 * `task` shape); `taskList` the options of that fake's list (totalMode, listMode, lagReads: how many list reads after the create still show the rows from before it).
 *   write: 'ok' applies | 'lost' applies then the connection drops | 'empty' applies, answers an empty 200 | 'wall' 429 | 'refuse' business refusal, applies nothing |
 *          'refusereason' refuses with data.failedReason for the first video | 'login' the platform's login words | 'ignored' answers ok and applies nothing |
 *          'failedreason' applies, answers ok WITH data.failedReason | 'renamed' applies with another budget than asked (a read-back that differs)
 */
export function freshHeat(write = 'ok', over = {}) {
    return {
        plans: {
            [L]: plan({ name: '测试直播计划L', marGoal: 2, smartBidType: 0, budget: '50000000' }),
            [N]: plan({ name: '测试直播计划N', marGoal: 2, smartBidType: 7, budget: '30000000' }),
            [P]: plan({ name: '测试商品计划P', marGoal: 1, smartBidType: 0, budget: '50000000' }),
        },
        rows: {
            [L]: { assistTaskInfoMap: { 2: openEntry() }, aggregateCid: CID, budget: '50000000' },
            // N is a 放量 plan: the test gives its row an entry, and the fake still answers none (its view asks no module 30) — the way the real platform will
            [N]: { assistTaskInfoMap: { 2: openEntry() }, aggregateCid: CID, budget: '30000000' },
        },
        heat: { [V1]: { enable: true, reason: '' }, [V2]: { enable: true, reason: '' } },
        limit: { currentBudget: 20000000, budgetUpperLimit: 100000000 },
        suggestBid: 2500000,
        quota: { maxQuota: 100, currentQuota: 10 },
        invalidFans: [],
        // the ROI suggestion's second (净成交ROI) output; the platform answered 3001 with its outputs on 2026-12-04 (`roiCode`)
        roiSuggest: { ecpRoi2Goal: 5.31, roi2UpperBound: 8.32, whiteListMap: {} }, roiCode: 3001, roiBodies: [],
        guestShops: [GSHOP1],
        flags: { ...DEFAULT_FLAGS },
        taken: new Set(), flagged: [], tasks: {}, nextTask: 1, write,
        bodies: [], optionalBodies: [], materialBodies: [], precheckQueries: [], suggestBodies: [], taskList: {}, ...over,
    };
}

const okBody = (data = {}) => ({ status_code: 0, message: 'success', data });
/** ListAdsModule AssistTaskMaterialHeat (uni-pmc index~145 @21727): the list-optional module that answers a row's assistTaskInfoMap["2"]. */
export const ASSIST_TASK_MATERIAL_HEAT = 30;

export function heatPlatform(state) {
    // the 调控 tab's two requests go to the heat-tasks fake, over the same rows
    state.sub ??= freshTasks({ plans: state.plans, tasks: state.tasks, ...state.taskList });
    const tab = tasksPlatform(state.sub);
    return ({ url, body }) => {
        const p = url.pathname;
        const q = Object.fromEntries(url.searchParams);
        const hook = state.broken?.[p];
        if (hook) { const out = hook({ url, body, q }); if (out !== undefined) return out; }
        if (p === SUMMARY_PATH) return okBody({ totalNum: String(Object.values(state.plans).filter((pl) => pl.marGoal === 2 && pl.adlabScene === 1).length), totalMetrics: { metrics: {} } });
        if (p === LIST_PATH && body?.Params?.AdFilter?.AdlabScene === 1) {
            // the 乘方推直播间 table (heat-common.mjs readOverallHeatRow), in the captured shape: no totalNum, a sessionId; list-optional then answers this plan's row
            state.overallLists = [...(state.overallLists ?? []), body];
            const ids = Object.entries(state.plans).filter(([, pl]) => pl.marGoal === 2 && pl.adlabScene === 1).map(([id]) => id);
            state.lastSearch = ids[0] ?? null;
            const answer = liveAnswer(ids.map((id) => liveAd(id, { adlabScene: 1, smartBidType: 0, budget: state.plans[id].budget })), { pageSize: body.Params.PageParams.PageSize });
            answer.data.pagination = { page: body.Params.PageParams.Page, pageSize: body.Params.PageParams.PageSize };
            return answer;
        }
        if (p === CONFIG_PATH || (p === LIST_PATH && body?.UseNewChain === true)) {
            // `taskListBroken(n, state, body)`: replaces the n-th task-list answer (1 is the baseline's) when it returns one
            if (p === LIST_PATH && state.taskListBroken) { const out = state.taskListBroken(state.sub.lists.length + 1, state, body); if (out !== undefined) { state.sub.lists.push(body); return out; } }
            return tab({ url, body });
        }
        if (p === IDENTITY_PATH) return identityAnswer({ shop: state.shop ?? SHOP, aavid: q.aavid });
        if (p === WHITELIST_PATH) return okBody(state.flags);
        if (p === DETAIL_PATH) {
            const id = q.adid;
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const out = detailOf(id, state.plans[id]);
            // the scene of the plan (plan-state.mjs sceneOf reads adDetailInfo.adlabScene): a plan given one carries it
            if (state.plans[id].adlabScene !== undefined) out.data.adDetailInfo.adlabScene = state.plans[id].adlabScene;
            return out;
        }
        if (p === LIST_PATH) {
            const rows = Object.entries(state.plans).filter(([id, pl]) => id === body.search_keyword && pl.marGoal === body.mar_goal && pl.smartBidType === body.smartBidType && !state.hidden?.includes(id))
                .map(([id, pl]) => liveAd(id, { smartBidType: pl.smartBidType, budget: pl.budget, adOptType: pl.adOptType, adDeliveryType: pl.adDeliveryType }));
            const answer = liveAnswer(rows, { pageSize: body.page_size });
            if (state.noSession) delete answer.data.sessionId;
            return answer;
        }
        if (p === OPTIONAL_PATH) {
            state.optionalBodies.push(body);
            // the session is the one of the last list-required search (makeHeatGo records it): its row, with exactly the extras the test gives (liveAd's own aggregateCid is dropped)
            const rid = state.lastSearch;
            const extra = state.rows[rid];
            const rows = [];
            if (extra !== undefined && !state.optionalHidden?.includes(rid)) {
                const { aggregateCid, ...base } = liveAd(rid, { smartBidType: state.plans[rid].smartBidType });
                void aggregateCid;
                const row = { ...base, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)) };
                // assistTaskInfoMap["2"] is what the module AssistTaskMaterialHeat (30) answers: the page asks it in a 控成本 view only (uni-pmc index~163 @40613), and the fake answers it only
                // when the request asked for it — a 放量 view's row then carries no 素材追投 entry, as the real platform will answer it (other scenes' entries stay as the test gives them)
                if (!body.ListAdsModules.includes(ASSIST_TASK_MATERIAL_HEAT) && row.assistTaskInfoMap !== null && typeof row.assistTaskInfoMap === 'object' && !Array.isArray(row.assistTaskInfoMap)) {
                    const { 2: dropped, ...others } = row.assistTaskInfoMap;
                    void dropped;
                    if (Object.keys(others).length) row.assistTaskInfoMap = others; else delete row.assistTaskInfoMap;
                }
                rows.push(row);
            }
            const rooms = Object.fromEntries(rows.map((r) => [r.id, [{ ...roomEntry(1)[0], anchor: { ...roomEntry(1)[0].anchor, id: state.awemeId ?? AWEME } }]]));
            return okBody({ adInfos: rows, ...(state.noRooms ? {} : { adRoomInfoMap: rooms }), moduleErrors: {} });
        }
        if (p === MATERIAL_PATH) {
            state.materialBodies.push({ body, query: q });
            const map = {};
            for (const mid of body.LegoMidList) if (Object.hasOwn(state.heat, mid)) map[mid] = state.heat[mid] === null ? {} : { canMaterialHeat: state.heat[mid], materialHeatInfo: {} };
            return okBody({ materialInfoMap: map });
        }
        if (p === LIMIT_PATH) return okBody(state.limit);
        if (p === SUGGEST_PATH) { state.suggestBodies.push(body); return okBody({ suggestBid: state.suggestBid }); }
        if (p === QUOTA_PATH) return okBody({ checkResult: state.quota });
        if (p === ROI_SUGGEST_PATH) {
            state.roiBodies.push(body);
            return { status_code: state.roiCode, message: state.roiCode === 0 ? 'success' : '提示项场景错误', data: { getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: 0, isEmpty: true }, state.roiSuggest] } };
        }
        if (p === SHOPS_PATH) {
            const page = Number(q.page);
            const rows = state.guestShops.slice((page - 1) * 10, page * 10).map((shopId) => ({ ecpShopInfo: { shopId, shopSubjectCode: shopId, shopName: '测试店铺', shopAvatar: { urlList: [] } } }));
            return okBody({ ecpShopAuthorications: rows, pagination: { page: String(page), pageSize: '10', totalPage: String(Math.max(1, Math.ceil(state.guestShops.length / 10))), totalNum: String(state.guestShops.length) } });
        }
        if (p === PRECHECK_PATH) {
            state.precheckQueries.push(q);
            return okBody({ InvalidAwemeInfos: state.invalidFans.map((id) => ({ ID: id, Name: '测试达人' })) });
        }
        if (p === EXISTS_PATH) return okBody({ isExisted: state.taken.has(body.name) });
        if (p === TEXT_PATH) return okBody({ dangerWords: state.flagged });
        if (p === CREATE_PATH) {
            state.bodies.push(body);
            if (state.write === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.write === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
            if (state.write === 'refusereason') return { status_code: 40011, message: '部分素材无法追投', data: { failedReason: { [body.Mids?.[0] ?? 'x']: { reason: '素材已删除' } } } };
            if (state.write === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            let createdId = null;
            if (state.write !== 'ignored') {
                const now = Math.floor(Date.now() / 1000);
                createdId = String(8000000000000000000n + BigInt(state.nextTask++));
                // the row of the 调控 tab the platform would list (the heat-tasks fake's shape: budget / bid in 1/100000 yuan as digits, times Unix seconds as digits)
                const task = taskRow({
                    id: createdId, name: body.Name, adDeliveryType: 0, smartBidType: body.SmartBidType, budget: String(state.write === 'renamed' ? body.Budget + 100000 : body.Budget),
                    bid: body.Bid === undefined ? '' : String(body.Bid), ecpRoi2Goal: body.EcpRoi2Goal ?? null, externalAction: body.ExternalAction ?? null, deepExternalAction: body.DeepExternalAction ?? null,
                    deepBidType: body.SmartBidType === 0 ? 0 : null, startTime: String(now), endTime: body.Duration === undefined ? '' : String(now + body.Duration), createTime: String(now),
                });
                // what the list shows for its next `lagReads` reads: the rows from before (the heat-tasks fake's lag)
                state.sub.before = structuredClone(state.tasks[body.PrimaryAID] ?? []);
                state.sub.sinceWrite = 0;
                state.tasks[body.PrimaryAID] = [task, ...(state.tasks[body.PrimaryAID] ?? [])];
                if (state.taskTamper) state.tasks[body.PrimaryAID][0] = state.taskTamper(state.tasks[body.PrimaryAID][0]);
            }
            if (state.write === 'lost') throw lostConnection();
            if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (state.write === 'failedreason') return okBody({ failedReason: { [body.Mids?.[0] ?? 'x']: { reason: '素材不可用' } } });
            return okBody(createdId === null || state.createNoId ? {} : { id: createdId });
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

/**
 * A runner: every run asserts its cleanup — the COMMAND closed every transport it made (qianchuan-watch-helpers.mjs) — and that a usage error made none. The fake learns which plan the
 * list-required search asked for, so that list-optional answers that plan's row (the session the real platform would hold).
 */
export function makeHeatGo(module = heatStart) {
    return async function go(argv, state, { env = {}, context, expectMade = 1 } = {}) {
        const handler = heatPlatform(state);
        const factory = pageFactory((req) => { if (req.url.pathname === LIST_PATH && req.body?.UseNewChain !== true) state.lastSearch = req.body.search_keyword; return handler(req); }, context === undefined ? {} : { context });
        const w = watch(factory);
        const r = await runCommand(argv, w.wrap(module), 'heat-start', factory, { env });
        assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = (r, id = L) => r.json().items.find((it) => it.targetId === id);
export const sentTo = (r, path) => r.factory.sent.filter((s) => s.path === path);
export const writesOf = (r) => sentTo(r, CREATE_PATH);
/** The task-list reads of the 调控 tab (the nested list-required) and the plan-row searches (the flat one), told apart by the body. */
export const taskReads = (r) => sentTo(r, LIST_PATH).filter((x) => JSON.parse(x.body).UseNewChain === true);
export const rowSearches = (r) => sentTo(r, LIST_PATH).filter((x) => JSON.parse(x.body).UseNewChain !== true);
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
