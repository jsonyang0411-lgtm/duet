// A fake 千川 platform for the inefficient-plan commands (async-inefficient-plans, async-plan-delete-inefficient; not a test file: no ".test." in the name), behind the REAL page transport
// (see qianchuan-write-helpers.mjs). It builds on the async plan platform (the plan model, the detail read the read-back uses, the identity answer) and adds the two requests of the
// 一键删除低效计划 dialog, answering only in shapes the page's code reads or a capture shows: the list is the list-required family { data: { adInfos, adStatsMap { <id>: { metrics { <camelCase>:
// { value, controlType, valueStr } } } }, pagination { page, pageSize, totalPage, totalNum } } } (an empty list without totalNum, as captured), the delete answers { status_code, data: { TaskId } }.
// Every id, name and number is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import {
    AAVID, DELETED, DETAIL_PATH, ID, SHOP, lostConnection, pageFactory, plan, plans, platform as asyncPlatform, raw, seenOf,
} from './qianchuan-async-platform.mjs';

export { AAVID, DETAIL_PATH, ID, SHOP, lostConnection, plan, plans, raw, seenOf };
export {
    OTHER_SHOP, assertSignedPost, idsOf, item, noSecrets,
} from './qianchuan-async-platform.mjs';
import { withSdk } from './qianchuan-report-sdk.mjs';

export const CAND_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
export const DELETE_PATH = '/ad/api/pmc/agw/BatchDeleteInefficientPlan';
export const WRITE_PATHS = [DELETE_PATH];
export const TASK_ID = '7300000000000000077';
/** The clock of the tests: 2026-09-30 12:00 Beijing time (the dialog's window is the 30 days ending today: 2026-08-31 … 2026-09-30). */
export const NOW = Date.parse('2026-09-30T12:00:00+08:00');

const cell = (value) => ({ value, controlType: 0, valueStr: `${value}.00` });

/** One row of the platform's list for a plan of the model (each field its own value; `over` replaces or adds fields). */
export const candidateRowOf = (id, p, over = {}) => ({
    id, name: p.name, marGoal: 1, adOptType: p.adOptType, adDeliveryType: p.adDeliveryType, ...over,
});

/** The stats entry of a plan: cost, roi and the overall roi, each with its own number. */
export const statsOf = (n) => ({ metrics: { statCostForRoi2: cell(n), totalPrepayAndPaySettleRoi21H: cell(n + 100), totalPrepayAndPaySettleOverallRoi21H: cell(n + 200) } });

/** The list answer of the platform for these row objects (stats by id), a total and a page. */
export const listAnswer = (rows, stats, { total = rows.length, empty = false } = {}) => ({
    status_code: 0, message: 'success',
    data: {
        adInfos: rows, adStatsMap: stats, adGoodsMap: {}, moduleErrors: {}, sessionId: 'session-made-up',
        pagination: empty ? { page: 1, pageSize: 100 } : { page: 1, pageSize: 100, totalPage: Math.max(1, Math.ceil(total / 100)), totalNum: String(total) },
    },
});

/**
 * The platform. `state.plans` is the plan model of the async platform. `state.candidates` lists the ids the 低效计划 list shows (default: none); `state.candidateTotal` overrides the count it claims;
 * `state.candidateRows` replaces the row objects; `state.candidateBroken` replaces the whole answer; `state.onCandidateRead(n)` runs after the n-th list read. `state.write` decides what the delete
 * does: 'ok' applies it and answers a task id    'deferred' answers a task id and does nothing yet    'partial' skips the FIRST plan    'notask' applies and answers no TaskId
 * 'zerotask' applies and answers TaskId "0"    'badtask' a TaskId that is not digits    'refuse' a business refusal    'lost' applies, then the connection drops    'empty' applies, answers an empty 200
 * 'wall' 429    'login' the login words    'bigtask' applies and answers the TaskId as a JSON NUMBER beyond 2^53 (its digits are lost in any JSON reader). `state.answerExtra` (an object) is merged into
 * the `data` of an answer that names a task (error fields, a per-plan list …). `state.bodies` collects every delete body; `state.candidateBodies` every list body.
 */
export function platform(state) {
    const base = asyncPlatform(state);
    state.candidateBodies ??= [];
    state.candidateQueries ??= [];
    let candidateReads = 0;
    return (req) => {
        const p = req.url.pathname;
        if (p === CAND_PATH) {
            candidateReads += 1;
            state.candidateBodies.push(req.body);
            state.candidateQueries.push(Object.fromEntries(req.url.searchParams));
            const out = state.candidateBroken ? state.candidateBroken(candidateReads)
                : (() => {
                    const ids = (state.candidates ?? []).slice(0, 100);
                    const rows = state.candidateRows ?? ids.map((id) => candidateRowOf(id, state.plans[id]));
                    const stats = Object.fromEntries(ids.map((id, i) => [id, statsOf(i + 1)]));
                    return listAnswer(rows, stats, { total: state.candidateTotal ?? (state.candidates ?? []).length, empty: rows.length === 0 && state.candidateTotal === undefined });
                })();
            state.onCandidateRead?.(candidateReads);
            return out;
        }
        if (p === DELETE_PATH) {
            state.bodies.push({ path: p, query: Object.fromEntries(req.url.searchParams), body: req.body });
            const mode = state.write;
            if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (mode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
            if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            const ids = req.body?.TargetAidList ?? [];
            if (!['deferred'].includes(mode)) {
                for (const [i, id] of ids.entries()) {
                    if (mode === 'partial' && i === 0) continue;
                    Object.assign(state.plans[id], DELETED, { modifyTime: '1789500999' });
                }
            }
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'notask') return { status_code: 0, message: 'success', data: {} };
            if (mode === 'zerotask') return { status_code: 0, message: 'success', data: { TaskId: '0' } };
            if (mode === 'badtask') return { status_code: 0, message: 'success', data: { TaskId: 'abc' } };
            if (mode === 'bigtask') return raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: `{"status_code":0,"message":"success","data":{"TaskId":${TASK_ID}}}` });
            return { status_code: 0, message: 'success', data: { TaskId: TASK_ID, ...(state.answerExtra ?? {}) } };
        }
        return base(req);
    };
}

/** A fresh state: `count` plans in the model, the first `offered` of them on the platform's list. */
export const fresh = (write = 'ok', { count = 12, offered = count, model = plans(count), ...extra } = {}) => ({
    plans: model, write, bodies: [], syncBodies: [], reads: [], candidates: Object.keys(model).slice(0, offered), ...extra,
});

/** `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the unregistered command, and the clock of the tests. */
export async function runCommand(argv, module, name, factory, { env = {}, now = NOW } = {}) {
    const out = [];
    const err = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (x) => out.push(x) }, stderr: { write: (x) => err.push(x) }, env,
        makeTransport: factory.make, commands: { qianchuan: { [name]: module } }, now: () => now,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

/** A runner for one command module: every run asserts its cleanup (as many transports closed as made; a usage error made none). */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, csrf, sdk, expectMade = 1 } = {}) {
        const factory = pageFactory(platform(state), { ...(context === undefined ? {} : { context }), ...(csrf === undefined ? {} : { csrf }) });
        if (sdk !== undefined) withSdk(factory, sdk);
        const r = await runCommand(argv, module, name, factory, { env });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const writesOf = (r) => r.factory.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const candidateReadsOf = (r) => r.factory.sent.filter((s) => s.path === CAND_PATH);
export const detailReadsOf = (r) => r.factory.sent.filter((s) => s.path === DETAIL_PATH);
