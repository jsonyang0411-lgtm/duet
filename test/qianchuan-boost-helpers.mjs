// Shared by the 千川 一键起量 tests (boost-start, boost-stop, boost-tasks; not a test file: no ".test." in the name). A fake 千川 platform behind the REAL page transport (see
// qianchuan-write-helpers.mjs): it answers only in shapes the plan table's own code reads (status_code, data.results[{ flag, object: { objectId }, error: { errorMessage } }], the detail's
// assistTaskInfoMap entries, data.isExisted, data.dangerWords, data.InterfereInfos / data.Pagination.TotalPage) or a capture shows (ad-detail-plus, list-required rows with
// assistTaskAggInfo). Nothing of it was ever seen for a plan that HAS a task: it is the page's reading, not a recording. Every id, name and number here is made up.
// A 推直播间 create (MarGoal 2) is answered as the page code served 2026-11-25 reads a live task: the task entry carries the body's ExternalAction as `externalAction` (the modal's edit mode
// reads it, uni-pmc index~160 @13603) and the 起量任务 entry a RaiseTarget (2 for 492 — the live data view's own filter, index~161 @24426 —, 1 for 169) and a ChildAdID (index~31 @20191).
// A 推直播间 plan's ROW (boost-start reads it through heat-common.mjs readHeatRow, as the plan table builds it): get-whitelist (the account's flags, a flat map), the live view's list-required
// search (mar_goal 2, the plan id as search_keyword; qianchuan-live-helpers rows) and list-optional, whose row carries `liveRows[id]` — its assistTaskInfoMap["1"] ONLY when the request asks
// for module 29 (AssistTaskROI2Raise), which the page asks in a 控成本 view only (uni-pmc index~163 @41610) — so a 放量 plan's row has no entry "1".
import assert from 'node:assert/strict';
import { liveAd, liveAnswer, roomEntry } from './qianchuan-live-helpers.mjs';
import { A, B, DELETED, DETAIL_PATH, OFF, ON, OP_PATH, assertSignedPost, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

export {
    A, B, AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, DELETED, DETAIL_PATH, OFF, ON, OP_PATH, assertSignedPost, lostConnection, pageFactory, plan, raw, runCommand, seenOf,
};

export const CREATE_PATH = '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task';
export const UPDATE_BUDGET_PATH = '/ad/api/pmc/v1/batch_update_budget';
export const UPDATE_SCHEDULE_PATH = '/ad/api/pmc/v1/batch_update_schedule_type';
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const EXISTS_PATH = '/ad/api/creation/v1/ad/isOrderNameExist';
export const TEXT_PATH = '/ad/api/creation/v1/material/check-text';
export const LATEST_PATH = '/ad/api/data/agw/uni/prom/get-ad-lab-interfere-list';
export const WRITE_PATHS = [CREATE_PATH, OP_PATH, UPDATE_BUDGET_PATH, UPDATE_SCHEDULE_PATH];
export const C = '1000000000000000003';
export const LIVE = '1000000000000000004';
/** A 放量 推直播间 plan (smartBidType 7): its row is listed without module 29, so it carries no assistTaskInfoMap["1"]. */
export const LIVE_NOBID = '1000000000000000006';
export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
export const OPTIONAL_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';
export const SUMMARY_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-summary';
export const TASK = '2000000000000000101';
export const TASK_2 = '2000000000000000102';
/** The ChildAdID the fake gives a live task's 起量任务 entry (made up, like every id here). */
export const CHILD = '3100000000000000201';
/** The paths of the requests this tool must NEVER send (一键控量's create and the older 一键调速 panel's stop: set_roi2_budget_slow, set-roi2-raise, set_roi2_raise). */
export const OTHER_TOOL_PATHS = /roi2_budget_slow|roi2[-_]raise/;

/** "YYYY-MM-DD HH:mm:ss" in Beijing time for Unix seconds. */
export const bj = (seconds) => new Date(seconds * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');

const allowed = { visible: true, editable: true, reason: '' };

/** A task entry as the detail's assistTaskInfoMap may hold it (the page's reading: id, name, budget in 1/100000 yuan, Unix seconds, showStatus, the operations). Each field has its own value. */
export const taskEntry = (over = {}) => ({
    id: TASK, name: '测试起量任务', budget: '23450000', startTime: '1790000000', endTime: '1790005400', showStatus: 2,
    operation: { statistics: { ...allowed }, pause: { ...allowed }, finish: { visible: true, editable: true, reason: '' } }, ...over,
});

/** The account's flags (get-whitelist) unless a test gives its own: none that adds or drops a list-optional module beyond the plain ones (hitAssisTaskRisk absent: module 28 is asked). */
export const LIVE_FLAGS = Object.freeze({ inOverallMarketingWhiteList: false, isHitLiveCofundedAdWhiteList: false, live_r2_assist_task_material_heat_quota: false });
/** A live row's assistTaskInfoMap["1"] as the 一键调速 cell reads it: showStatus 1 and create offered (each field its own value). */
export const raiseEntry = (over = {}) => ({ showStatus: 1, reason: '', operation: { create: { ...allowed }, statistics: { visible: true, editable: true, reason: '' } }, ...over });
/** The list-optional extras of a live plan's row: the 一键调速 entry, its own budget (1/100000 yuan, digits) and the older panel's state (1: Can, not Raising / Slowing). */
export const liveRow = (over = {}) => ({ assistTaskInfoMap: { 1: raiseEntry() }, budget: '50000000', interfereToolInfo: { interfereToolStatusForShow: 1 }, ...over });

/** A 起量任务 list entry as the data panel reads it (StartTime / EndTime as "YYYY-MM-DD HH:mm:ss", Budget in 1/100000 yuan, RaiseTarget). */
export const historyEntry = (over = {}) => ({ StartTime: '2026-09-20 09:10:11', EndTime: '2026-09-20 10:40:11', Budget: 34560000, RaiseTarget: 0, ...over });

/**
 * The state of the fake. Plans are those of qianchuan-plan-helpers; here the 控成本 plan A (smartBidType 0, budget 500 yuan, view 1 商品自选) and the 放量 plan B (smartBidType 7, view 2 全店托管);
 * `tasks[planId]` is the entry of assistTaskInfoMap scene 1, `gate[planId]` the row's assistTaskAggInfo.create, `history[planId]` the 起量任务 list (newest first).
 *   write: 'ok' applies | 'stranger' (finish) applies but names another object in its answer | 'lost' applies then the connection drops | 'empty' applies, answers an empty 200 | 'wall' 429 | 'refuse' business refusal, applies nothing | 'login' the platform's
 *          login words | 'ignored' answers ok and applies nothing | 'failedreason' applies, answers ok with data.failedReason | 'partial' (finish) answers flag false for the object
 *   enforceGate: false makes the fake ignore the create flag (gate[planId]) and the task's operation.finish flags; by default the platform refuses a create / finish they forbid
 *   finish: what a finished task looks like afterwards: 'gone' (the entry is removed) | 'flag' (the entry stays, operation.finish.visible false) | 'stay' (unchanged) | 'bare' (the entry stays without operation)
 *   detail: 'map' (the detail carries assistTaskInfoMap) | 'nomap' (it never does) ;  latest: 'ok' | 'error' (business error) | 'garbled' (InterfereInfos is not a list) | 'empty'
 *   createData: (body) => the `data` of an 'ok' create's answer (the create is applied as usual; only what it answers differs — the real answer was never seen)
 *   liveEcho: false makes a live create's task entry carry no externalAction and its 起量任务 entry no RaiseTarget / ChildAdID (what the page reads there was never seen either)
 *   liveRows[id]: the list-optional extras of a live plan's row (`undefined` values are left out; assistTaskInfoMap["1"] only when module 29 is asked); flags: get-whitelist's map;
 *   liveHidden: ids the live search does not find; optionalBroken(body): replaces list-optional's answer when it returns one
 *   liveRaise[planId]: the rows of a live plan's 一键调速 list (raiseRow; the shape captured 2026-12-02), newest first; a finish of one of them sets adDeliveryType 51 「已终止」 and takes
 *   its finish away, as the captured row of an ended task reads (`liveFinish: 'stay'` leaves it running, 'gone' removes the row); `liveRaiseBroken(body)` replaces the answer;
 *   a finish, a create and an inline edit of a row make the list answer the rows as they were for `lagReads` reads (a list that lags behind the write)
 *   asyncAnswer: true makes an inline edit (budget / schedule) answer isAsync true; stepTamper(row, path): what else such an edit changes on the row
 */
/** A row of a live plan's 一键调速 list: the fields the captured answer carries that this tool reads. Running by default (adDeliveryType 0 is a stand-in: no running row was captured). */
export const raiseRow = (over = {}) => ({
    id: TASK, name: '测试起量任务', budget: '30000000', startTime: '1795000000', endTime: '1795014400', createTime: '1794999900', modifyTime: '1795000000', dailyDeliverySeconds: '14400',
    marGoal: 2, smartBidType: 7, externalAction: 169, externalActionName: '直播间支付', adOptType: 0, adDeliveryType: 0, adDeliveryName: '调控中',
    operation: { editOperation: { editable: true, code: 0, msg: '' }, budgetEditOperation: { editable: true, msg: '' } },
    assistTaskInfoMap: { 1: { operation: { statistics: { visible: true, editable: true }, finish: { visible: true, editable: true }, delete: { visible: true, editable: true } } } }, ...over,
});
export const endedRaiseRow = (over = {}) => raiseRow({
    adOptType: 1, adDeliveryType: 51, adDeliveryName: '已终止',
    operation: { editOperation: { editable: false, code: 0, msg: '已删除或调控结束的任务无法编辑' }, budgetEditOperation: { editable: true, msg: '' } },
    assistTaskInfoMap: { 1: { operation: { statistics: { visible: true, editable: true }, delete: { visible: true, editable: true } } } }, ...over,
});

/** Fabricated adStatsMap[taskId] entry with all 14 live_roi2_onekeyspeed camelCase metrics (made-up numbers). */
export const raiseStats = (over = {}) => ({
    metrics: {
        showCntForRoi2Assist: { value: 1200, controlType: 1, valueStr: '1,200' },
        clickCntForRoi2Assist: { value: 120, controlType: 1, valueStr: '120' },
        ctrForRoi2Assist: { value: 0.1, controlType: 1, valueStr: '10.00%' },
        convertRateForRoi2Assist: { value: 0.05, controlType: 1, valueStr: '5.00%' },
        statCostForRoi2Assist: { value: 123.45, controlType: 1, valueStr: '123.45' },
        totalPayOrderCountForRoi2Assist: { value: 6, controlType: 1, valueStr: '6' },
        totalPayOrderGmvIncludeCouponForRoi2Assist: { value: 600, controlType: 1, valueStr: '600.00' },
        totalPrepayAndPayOrderRoi2Assist: { value: 4.86, controlType: 1, valueStr: '4.86' },
        totalCostPerPayOrderForRoi2Assist: { value: 20.58, controlType: 1, valueStr: '20.58' },
        totalPayOrderGmvForRoi2Assist: { value: 580, controlType: 1, valueStr: '580.00' },
        totalPayOrderCouponAmountForRoi2Assist: { value: 20, controlType: 1, valueStr: '20.00' },
        totalOrderSettleAmountForRoi21HAssist: { value: 540, controlType: 1, valueStr: '540.00' },
        totalPrepayAndPaySettleRoi21HAssist: { value: 4.37, controlType: 1, valueStr: '4.37' },
        totalRefundOrderGmvForRoi21HRateAssist: { value: 0.1, controlType: 1, valueStr: '10.00%' },
        ...over,
    },
});

export function freshBoost(write = 'ok', over = {}) {
    return {
        plans: {
            [A]: plan({ name: '测试计划A', smartBidType: 0, budget: '50000000', view: 1 }),
            [B]: plan({ name: '测试计划B', smartBidType: 7, budget: '30000000', view: 2 }),
            [C]: plan({ name: '测试计划C', smartBidType: 0, budget: '8000000', view: 1 }),
            [LIVE]: plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: '50000000', view: 1 }),
            [LIVE_NOBID]: plan({ name: '测试直播计划N', marGoal: 2, smartBidType: 7, budget: '50000000', view: 1 }),
        },
        liveRows: { [LIVE]: liveRow(), [LIVE_NOBID]: liveRow() }, flags: { ...LIVE_FLAGS },
        tasks: {}, gate: {}, history: {}, liveRaise: {}, liveRaiseStats: {}, raiseLists: [], taken: new Set(), flagged: [], write, finish: 'gone', detail: 'map', latest: 'ok', nextTask: 103,
        lagReads: 0, sinceWrite: null,
        bodies: [], reads: [], texts: [], names: [], latests: [], rowReads: [], liveSearches: [], optionalBodies: [], whitelistReads: 0, ...over,
    };
}

const okBody = (data = {}) => ({ status_code: 0, message: 'success', data });

export function boostPlatform(state) {
    const preface = (body) => {
        state.bodies.push(body);
        if (state.write === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (state.write === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        if (state.write === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        return null;
    };
    const planOfTask = (taskId) => Object.keys(state.tasks).find((pid) => state.tasks[pid]?.id === taskId) ?? null;
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            state.reads.push(id);
            const hooked = state.readBroken?.(id);
            if (hooked !== undefined && hooked !== null) return hooked;
            if (state.detailBreak !== undefined && state.reads.length >= state.detailBreak) return { status_code: 40004, message: '计划读取失败' };
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const out = detailOf(id, state.plans[id]);
            const task = state.tasks[id];
            if (state.detail === 'map' && task) out.data.adDetailInfo.assistTaskInfoMap = { 1: task };
            if (state.detail === 'state' && !task) out.data.adDetailInfo.assistTaskInfoMap = { 1: { showStatus: 1, operation: { create: { ...allowed } } } };
            if (state.mapOverride !== undefined) out.data.adDetailInfo.assistTaskInfoMap = state.mapOverride;
            return out;
        }
        if (p === WHITELIST_PATH) { state.whitelistReads += 1; return okBody(state.flags); }
        if (p === LIST_PATH && body.Params?.AdFilter?.AssistTaskFilter?.AssistTaskScene === 1) {
            // a live plan's 一键调速 list (boost-common.mjs readLiveRaiseTasks): the captured request, answered in the captured shape
            state.raiseLists.push(body);
            if (state.sinceWrite !== null) state.sinceWrite += 1;
            if (state.liveRaiseBroken) { const out = state.liveRaiseBroken(body, state.raiseLists.length); if (out !== undefined) return out; }
            const pid = body.Params.AdFilter.AssistTaskFilter.PrimaryAID;
            const lagging = state.sinceWrite !== null && state.sinceWrite <= state.lagReads && state.liveRaiseBefore;
            const rows = (lagging ? state.liveRaiseBefore : state.liveRaise[pid]) ?? [];
            const page = body.Params.PageParams?.Page ?? 1;
            const pageSize = body.Params.PageParams?.PageSize ?? 10;
            const first = (page - 1) * pageSize;
            const slice = rows.slice(first, first + pageSize);
            const statsForPlan = state.liveRaiseStats?.[pid] ?? {};
            const adStatsMap = Object.fromEntries(slice.filter((r) => Object.hasOwn(statsForPlan, r.id)).map((r) => [r.id, statsForPlan[r.id]]));
            const adDimensionsMap = Object.fromEntries(slice.map((r) => [r.id, { dimensions: { assistAid: { value: r.id, valueStr: r.id } } }]));
            return okBody({
                adInfos: structuredClone(slice),
                adStatsMap: structuredClone(adStatsMap),
                adDimensionsMap,
                moduleErrors: {},
                sessionId: '',
                pagination: { page, pageSize, totalPage: Math.ceil(rows.length / pageSize), totalNum: String(rows.length) },
            });
        }
        if (p === SUMMARY_PATH) {
            // the 乘方推直播间 table's total (live-overall-common.mjs readOverallLiveTotal): the plans the test marks as 乘方 (`overallLive`)
            state.summaries = [...(state.summaries ?? []), body];
            return okBody({ totalNum: String((state.overallLive ?? []).length), totalMetrics: { metrics: {} } });
        }
        if (p === LIST_PATH && body.Params?.AdFilter?.AdlabScene === 1 && body.Params?.AdFilter?.MarGoal === 2) {
            // the 乘方推直播间 table's rows (heat-common.mjs readOverallHeatRow), in the captured shape: no totalNum, a sessionId for list-optional
            state.overallLists = [...(state.overallLists ?? []), body];
            const ids = state.overallLive ?? [];
            state.lastSearch = ids[0] ?? null;
            const rows = ids.map((id) => liveAd(id, { adlabScene: 1, smartBidType: 0, budget: typeof state.plans[id]?.budget === 'string' ? state.plans[id].budget : '50000000' }));
            const answer = liveAnswer(rows, { pageSize: body.Params.PageParams.PageSize });
            answer.data.pagination = { page: body.Params.PageParams.Page, pageSize: body.Params.PageParams.PageSize };
            answer.data.sessionId = 'session-overall';
            return answer;
        }
        if (p === LIST_PATH && body.mar_goal === 2) {
            // the live view's own search by plan id (readHeatRow): the plan's row when its kind and bid type are the view's
            state.liveSearches.push(body);
            state.lastSearch = body.search_keyword;
            const rows = Object.entries(state.plans)
                .filter(([id, pl]) => id === body.search_keyword && pl.marGoal === 2 && pl.smartBidType === body.smartBidType && !state.liveHidden?.includes(id))
                // (list-required's own row is only searched: the row read is list-optional's, whose budget is liveRows[id].budget; a detail without a budget still lists a valid row)
                .map(([id, pl]) => liveAd(id, { smartBidType: pl.smartBidType, budget: typeof pl.budget === 'string' ? pl.budget : '50000000', adOptType: pl.adOptType, adDeliveryType: pl.adDeliveryType }));
            return liveAnswer(rows, { pageSize: body.page_size });
        }
        if (p === OPTIONAL_PATH) {
            state.optionalBodies.push(body);
            if (state.optionalBroken) { const out = state.optionalBroken(body); if (out !== undefined) return out; }
            const rid = state.lastSearch;
            const extra = state.liveRows?.[rid];
            const rows = [];
            if (extra !== undefined) {
                const { aggregateCid, ...base } = liveAd(rid, { smartBidType: state.plans[rid].smartBidType });
                void aggregateCid;
                // a key the test sets to undefined is left out of the row altogether (liveAd's own value of it included)
                const row = { ...base };
                for (const [k, v] of Object.entries(extra)) { if (v === undefined) delete row[k]; else row[k] = v; }
                // the 一键调速 entry comes with module 29 (AssistTaskROI2Raise) only
                if (row.assistTaskInfoMap && !body.ListAdsModules.includes(29)) {
                    const { 1: raise, ...rest } = row.assistTaskInfoMap;
                    void raise;
                    row.assistTaskInfoMap = rest;
                }
                rows.push(row);
            }
            return okBody({ adInfos: rows, adRoomInfoMap: Object.fromEntries(rows.map((r) => [r.id, roomEntry(1)])), moduleErrors: {} });
        }
        if (p === LIST_PATH) {
            state.rowReads.push(body);
            const rows = Object.entries(state.plans)
                .filter(([, pl]) => pl.view === body.uniPromShopView && pl.smartBidType === body.smartBidType && pl.marGoal === body.mar_goal)
                .map(([id, pl]) => ({ id, name: pl.name, marGoal: pl.marGoal, smartBidType: pl.smartBidType, adOptType: pl.adOptType, assistTaskAggInfo: { create: state.gate[id] ?? { ...allowed }, assistTaskAggShowStatusMap: {} } }));
            const first = (body.page - 1) * body.page_size;
            if (state.listBroken) return state.listBroken(body);
            return okBody({ adInfos: rows.slice(first, first + body.page_size), adGoodsMap: {}, moduleErrors: {}, sessionId: 'session-x', pagination: { page: body.page, pageSize: body.page_size, totalNum: String(rows.length) } });
        }
        if (p === EXISTS_PATH) {
            state.names.push(body);
            if (state.existsBroken) return state.existsBroken(body);
            return okBody({ isExisted: state.taken.has(body.name) });
        }
        if (p === TEXT_PATH) {
            state.texts.push(url.searchParams.get('text'));
            if (state.textBroken) return state.textBroken();
            return okBody({ dangerWords: state.flagged });
        }
        if (p === LATEST_PATH) {
            state.latests.push(body);
            if (state.latest === 'error') return { status_code: 40002, message: '数据服务繁忙' };
            if (state.latest === 'garbled') return okBody({ Pagination: { TotalPage: 1 }, InterfereInfos: {} });
            const list = state.latest === 'empty' ? [] : (state.history[body.AdID] ?? []);
            const size = body.PageParams.PageSize;
            const first = (body.PageParams.Page - 1) * size;
            const slice = list.slice(first, first + size);
            const day = body.StartTimeRange ? body.StartTimeRange.StartTime.slice(0, 10) : null;
            const inDay = day === null ? slice : slice.filter((e) => e.StartTime.slice(0, 10) === day);
            if (state.latestBroken) return state.latestBroken(body);
            return okBody({ InterfereInfos: inDay, Pagination: { Page: body.PageParams.Page, PageSize: size, TotalPage: Math.ceil(list.length / size), TotalNum: list.length } });
        }
        if (p === CREATE_PATH) {
            const early = preface(body);
            if (early) return early;
            // the platform enforces its own create flag (a plain `enforceGate: false` makes the fake ignore it, to show nothing is blocked on this side)
            const flag = state.gate[body.PrimaryAID];
            if (state.enforceGate !== false && flag && (flag.editable === false || flag.visible === false)) return { status_code: 40012, message: flag.reason || '无法再创建' };
            let createdId = null;
            if (state.write !== 'ignored') {
                const now = Math.floor(Date.now() / 1000);
                const id = String(2000000000000000000n + BigInt(state.nextTask++));
                createdId = id;
                const live = body.MarGoal === 2 && state.liveEcho !== false;
                state.tasks[body.PrimaryAID] = taskEntry({
                    id, name: body.Name, budget: String(body.Budget), startTime: String(now), endTime: String(now + body.Duration), ...(live ? { externalAction: body.ExternalAction } : {}),
                });
                const entry = historyEntry({ StartTime: bj(now), EndTime: bj(now + body.Duration), Budget: body.Budget, ...(live ? { RaiseTarget: body.ExternalAction === 492 ? 2 : 1, ChildAdID: CHILD } : {}) });
                if (body.MarGoal === 2 && state.liveEcho === false) delete entry.RaiseTarget;
                state.history[body.PrimaryAID] = [entry, ...(state.history[body.PrimaryAID] ?? [])];
                if (body.MarGoal === 2 && !state.liveRaiseSkip) {
                    state.liveRaiseBefore = structuredClone(state.liveRaise[body.PrimaryAID] ?? []);
                    state.sinceWrite = 0;
                    const row = raiseRow({
                        id, name: body.Name, budget: String(body.Budget), startTime: String(now), endTime: String(now + body.Duration),
                        ...(live ? { externalAction: body.ExternalAction } : { externalAction: undefined }),
                    });
                    if (!live) delete row.externalAction;
                    state.liveRaise[body.PrimaryAID] = [state.liveTamper ? state.liveTamper(row) : row, ...(state.liveRaise[body.PrimaryAID] ?? [])];
                }
                if (state.tamper) state.tasks[body.PrimaryAID] = state.tamper(state.tasks[body.PrimaryAID]);
                if (state.historyTamper) state.history[body.PrimaryAID][0] = state.historyTamper(state.history[body.PrimaryAID][0]);
            }
            if (state.write === 'lost') throw lostConnection();
            if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (state.write === 'failedreason') return okBody({ failedReason: { 7: { reason: '素材不可用' } } });
            if (state.createData) return okBody(state.createData(body, createdId));
            return okBody(body.MarGoal === 2 && createdId !== null && !state.liveCreateNoId ? { id: createdId } : {});
        }
        if (p === UPDATE_BUDGET_PATH || p === UPDATE_SCHEDULE_PATH) {
            const stepMode = (p === UPDATE_SCHEDULE_PATH && state.scheduleWrite !== undefined) ? state.scheduleWrite : state.write;
            state.bodies.push(body);
            if (stepMode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (stepMode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
            if (stepMode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            const ad = body.AdsData?.[0];
            const id = ad?.AdId;
            const pid = Object.keys(state.liveRaise).find((k) => state.liveRaise[k].some((row) => row.id === id)) ?? null;
            if (pid !== null && stepMode !== 'ignored' && stepMode !== 'resultfail') {
                state.liveRaiseBefore = structuredClone(state.liveRaise[pid]);
                state.sinceWrite = 0;
                const row = state.liveRaise[pid].find((x) => x.id === id);
                if (p === UPDATE_BUDGET_PATH) row.budget = String(ad.AdBudget);
                else row.endTime = String(ad.Schedule.EndTime);
                // `stepTamper(row, path)`: what else the platform changes with the edit (a side effect the read-back must see)
                state.stepTamper?.(row, p);
            }
            if (stepMode === 'lost') throw lostConnection();
            if (stepMode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            const res = stepMode === 'resultfail'
                ? { objId: id, status: 3, error: { errorMessage: '预算不可修改' } }
                : { objId: stepMode === 'stranger' ? '2000000000000000999' : id, status: 2, extra: {} };
            return okBody({ isAsync: state.asyncAnswer === true, taskId: '0', results: [res] });
        }
        if (p === OP_PATH) {
            const early = preface(body);
            if (early) return early;
            const ids = body.objects.map((o) => o.objectID);
            const pid = planOfTask(ids[0]);
            const finishFlag = pid === null ? null : state.tasks[pid]?.operation?.finish;
            if (state.enforceGate !== false && finishFlag && (finishFlag.editable === false || finishFlag.visible === false)) return { status_code: 40013, message: '当前任务不支持结束调控' };
            const raised = Object.values(state.liveRaise).flat().find((row) => row.id === ids[0]) ?? null;
            if (state.write !== 'ignored' && state.write !== 'partial' && raised !== null) {
                // the list may lag behind the finish as it may behind a create (`lagReads`): the rows as they were are answered that many reads
                const rpid = Object.keys(state.liveRaise).find((k) => state.liveRaise[k].some((row) => row.id === ids[0]));
                state.liveRaiseBefore = structuredClone(state.liveRaise[rpid]);
                state.sinceWrite = 0;
            }
            if (state.write !== 'ignored' && state.write !== 'partial' && raised !== null && state.liveFinish !== 'stay') {
                if (state.liveFinish === 'gone') for (const k of Object.keys(state.liveRaise)) state.liveRaise[k] = state.liveRaise[k].filter((row) => row.id !== ids[0]);
                else { raised.adDeliveryType = 51; raised.adDeliveryName = '已终止'; if (raised.assistTaskInfoMap?.[1]?.operation) delete raised.assistTaskInfoMap[1].operation.finish; }
            }
            if (state.write !== 'ignored' && state.write !== 'partial' && pid !== null) {
                if (state.finish === 'gone') delete state.tasks[pid];
                else if (state.finish === 'flag') state.tasks[pid].operation.finish.visible = false;
                else if (state.finish === 'bare') state.tasks[pid] = { id: state.tasks[pid].id };
            }
            if (state.write === 'lost') throw lostConnection();
            if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            return okBody({
                results: ids.map((id) => (state.write === 'partial' ? { flag: false, object: { objectId: id }, error: { errorMessage: '任务状态不允许操作' } } : { flag: true, object: { objectId: state.write === 'stranger' ? '2000000000000000999' : id } })),
                isAsync: false, taskId: '0',
            });
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

/**
 * A runner for one boost command: every run asserts its cleanup — the COMMAND closed every transport it made (the dispatcher closes stragglers after the command returned, which would hide a missing
 * `t.close()`; see qianchuan-watch-helpers.mjs) — and that a usage error made none.
 */
export function makeBoostGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, now } = {}) {
        const factory = pageFactory(boostPlatform(state), context === undefined ? {} : { context });
        const w = watch(factory);
        const r = await runCommand(argv, w.wrap(module), name, factory, { env, now });
        assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
export const writesOf = (r) => r.factory.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
/** The requests of one kind, in the order they were made (the fake's `sent` log keeps method, path, query, headers and the body text). */
export const sentTo = (r, path) => r.factory.sent.filter((s) => s.path === path);
