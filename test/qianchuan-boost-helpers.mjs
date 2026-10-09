// Shared by the 千川 一键起量 tests (boost-start, boost-stop, boost-tasks; not a test file: no ".test." in the name). A fake 千川 platform behind the REAL page transport (see
// qianchuan-write-helpers.mjs): it answers only in shapes the plan table's own code reads (status_code, data.results[{ flag, object: { objectId }, error: { errorMessage } }], the detail's
// assistTaskInfoMap entries, data.isExisted, data.dangerWords, data.InterfereInfos / data.Pagination.TotalPage) or a capture shows (ad-detail-plus, list-required rows with
// assistTaskAggInfo). Nothing of it was ever seen for a plan that HAS a task: it is the page's reading, not a recording. Every id, name and number here is made up.
import assert from 'node:assert/strict';
import { A, B, DELETED, DETAIL_PATH, OFF, ON, OP_PATH, assertSignedPost, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

export {
    A, B, AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, DELETED, DETAIL_PATH, OFF, ON, OP_PATH, assertSignedPost, lostConnection, pageFactory, plan, raw, runCommand, seenOf,
};

export const CREATE_PATH = '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task';
export const LIST_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const EXISTS_PATH = '/ad/api/creation/v1/ad/isOrderNameExist';
export const TEXT_PATH = '/ad/api/creation/v1/material/check-text';
export const LATEST_PATH = '/ad/api/data/agw/uni/prom/get-ad-lab-interfere-list';
export const WRITE_PATHS = [CREATE_PATH, OP_PATH];
export const C = '1000000000000000003';
export const LIVE = '1000000000000000004';
export const TASK = '2000000000000000101';
export const TASK_2 = '2000000000000000102';

/** "YYYY-MM-DD HH:mm:ss" in Beijing time for Unix seconds. */
export const bj = (seconds) => new Date(seconds * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');

const allowed = { visible: true, editable: true, reason: '' };

/** A task entry as the detail's assistTaskInfoMap may hold it (the page's reading: id, name, budget in 1/100000 yuan, Unix seconds, showStatus, the operations). Each field has its own value. */
export const taskEntry = (over = {}) => ({
    id: TASK, name: '测试起量任务', budget: '23450000', startTime: '1790000000', endTime: '1790005400', showStatus: 2,
    operation: { statistics: { ...allowed }, pause: { ...allowed }, finish: { visible: true, editable: true, reason: '' } }, ...over,
});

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
 */
export function freshBoost(write = 'ok', over = {}) {
    return {
        plans: {
            [A]: plan({ name: '测试计划A', smartBidType: 0, budget: '50000000', view: 1 }),
            [B]: plan({ name: '测试计划B', smartBidType: 7, budget: '30000000', view: 2 }),
            [C]: plan({ name: '测试计划C', smartBidType: 0, budget: '8000000', view: 1 }),
            [LIVE]: plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: '50000000', view: 1 }),
        },
        tasks: {}, gate: {}, history: {}, taken: new Set(), flagged: [], write, finish: 'gone', detail: 'map', latest: 'ok', nextTask: 103,
        bodies: [], reads: [], texts: [], names: [], latests: [], rowReads: [], ...over,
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
            if (state.write !== 'ignored') {
                const now = Math.floor(Date.now() / 1000);
                const id = String(2000000000000000000n + BigInt(state.nextTask++));
                state.tasks[body.PrimaryAID] = taskEntry({ id, name: body.Name, budget: String(body.Budget), startTime: String(now), endTime: String(now + body.Duration) });
                state.history[body.PrimaryAID] = [historyEntry({ StartTime: bj(now), EndTime: bj(now + body.Duration), Budget: body.Budget }), ...(state.history[body.PrimaryAID] ?? [])];
                if (state.tamper) state.tasks[body.PrimaryAID] = state.tamper(state.tasks[body.PrimaryAID]);
                if (state.historyTamper) state.history[body.PrimaryAID][0] = state.historyTamper(state.history[body.PrimaryAID][0]);
            }
            if (state.write === 'lost') throw lostConnection();
            if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (state.write === 'failedreason') return okBody({ failedReason: { 7: { reason: '素材不可用' } } });
            if (state.createData) return okBody(state.createData(body));
            return okBody({});
        }
        if (p === OP_PATH) {
            const early = preface(body);
            if (early) return early;
            const ids = body.objects.map((o) => o.objectID);
            const pid = planOfTask(ids[0]);
            const finishFlag = pid === null ? null : state.tasks[pid]?.operation?.finish;
            if (state.enforceGate !== false && finishFlag && (finishFlag.editable === false || finishFlag.visible === false)) return { status_code: 40013, message: '当前任务不支持结束调控' };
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
    return async function go(argv, state, { env = {}, context, expectMade = 1 } = {}) {
        const factory = pageFactory(boostPlatform(state), context === undefined ? {} : { context });
        const w = watch(factory);
        const r = await runCommand(argv, w.wrap(module), name, factory, { env });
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
