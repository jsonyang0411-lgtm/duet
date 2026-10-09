// A fake 千川 platform for the asynchronous plan commands (async-plan-pause, async-plan-delete; not a test file: no ".test." in the name), behind the REAL page transport (see
// qianchuan-write-helpers.mjs). It answers only in shapes the plan table's own code reads — { status_code, data: { taskId, isAsync } } for the two async endpoints — or the captured
// detail answer shows (ad-detail-plus). The endpoint answers ONE task for the batch and applies its work to the plans (at once, or not yet). Every id, name and number is made up.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
    AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';
import { withSdk } from './qianchuan-report-sdk.mjs';

export { AAVID, GFVERSION, OTHER_SHOP, SHOP, lostConnection, pageFactory, raw, runCommand, seenOf };

export const DETAIL_PATH = '/ad/api/creation/v1/ad/ad-detail-plus';
export const OPT_PATH = '/ad/ecom/marketing/api/v1/promotion/batch_update_ad_opt_status';
export const DEL_PATH = '/ad/ecom/marketing/api/v1/promotion/batch_delete_ad';
export const SYNC_OP_PATH = '/ad/api/pmc/v1/batch_update_operation';
export const WRITE_PATHS = [OPT_PATH, DEL_PATH, SYNC_OP_PATH];
export const TASK_ID = '7300000000000000051';
export const ID = (n) => String(1000000000000000000n + BigInt(n));

export const ON = { adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中' };
export const OFF = { adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停' };
export const DELETED = { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' };

/** One plan of the fake platform (budget in 1/100000 yuan, as a string of digits, as the captured detail carries it). Each plan has its own name and budget. */
export const plan = (n, over = {}) => ({
    ...ON, name: `测试计划${n}`, budget: String(9000000 + n * 100000), budgetMode: 0, budgetModeView: 0, smartBidType: 7, ecpRoi2Goal: 2.5, modifyTime: '1789500000', marGoal: 1,
    editable: true, lockMessage: '', budgetEditable: true, budgetLockMessage: '', roiEditable: true, roiLockMessage: '', hasInvalidMaterial: false, deepExternalAction: 576, overallRoiCostItems: [], ...over,
});

export const detailOf = (id, p) => ({
    status_code: 0, message: 'success',
    data: {
        adDetailInfo: {
            id, name: p.name, budget: p.budget, budgetMode: p.budgetMode, budgetModeView: p.budgetModeView, smartBidType: p.smartBidType, ecpRoi2Goal: p.ecpRoi2Goal, marGoal: p.marGoal,
            adOptType: p.adOptType, adDeliveryType: p.adDeliveryType, adDeliveryName: p.adDeliveryName, modifyTime: p.modifyTime, deepExternalAction: p.deepExternalAction, overallRoiCostItems: p.overallRoiCostItems,
            operation: {
                optStatusOperation: { editable: p.editable, hasUniPromInvalidMaterial: p.hasInvalidMaterial, msg: p.lockMessage },
                budgetEditOperation: { editable: p.budgetEditable, msg: p.budgetLockMessage },
                roi2GoalOperation: { editable: p.roiEditable, msg: p.roiLockMessage },
            },
        },
    },
});

/** `count` plans, ids ID(1) … ID(count), each with its own name and budget. */
export const plans = (count, over = () => ({})) => Object.fromEntries(Array.from({ length: count }, (_, i) => [ID(i + 1), plan(i + 1, over(i + 1))]));

/**
 * The fake platform. `state.plans` holds the plans (by id); `state.write` decides what an ASYNC endpoint does:
 *   'ok' answers a task id and has done the work        'deferred' answers a task id and has done nothing yet       'partial' answers a task id, the work skips the FIRST plan
 *   'notask' answers success with taskId "0" (work done) 'notaskidle' answers success with no task at all (nothing done)  'badtask' answers a task id that is not digits
 *   'asynctext' answers an isAsync that is not true / false   'sideeffect' does the work and also changes the ROI goal
 *   'bigtask' does the work and answers the task id as a JSON NUMBER beyond 2^53 (a reader that parses JSON numbers loses its digits)
 * `state.answerExtra` (an object) is merged into the `data` of every answer that names a task (error fields, a per-plan list … — the shapes the page never reads but a platform could send).
 *   'refuse' a business refusal   'lost' does the work, then the connection drops   'empty' does the work, answers an empty 200   'wall' 429   'login' the login words
 * `state.bodies` collects every async write body (with its path); `state.syncBodies` any use of the synchronous endpoint (a run must never make one); `state.onRead(id, n)` runs after the n-th read of a plan.
 */
export function platform(state) {
    const apply = (path, body, skipFirst) => {
        const ids = body.adsData.map((a) => a.adId);
        for (const [i, id] of ids.entries()) {
            if (skipFirst && i === 0) continue;
            if (path === OPT_PATH) Object.assign(state.plans[id], body.adsData[i].isPause ? OFF : ON, { modifyTime: '1789500999' });
            else Object.assign(state.plans[id], DELETED, { modifyTime: '1789500999' });
            if (state.write === 'sideeffect') state.plans[id].ecpRoi2Goal = 3.5;
        }
    };
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            state.reads.push(id);
            const out = Object.hasOwn(state.plans, id) ? detailOf(id, state.plans[id]) : { status_code: 40004, message: '计划不存在' };
            state.detailPatch?.(id, out); // a hook: changes the detail answer before it is given (the scene tests put adlabScene into it)
            state.onRead?.(id, state.reads.filter((x) => x === id).length); // a hook: what happens to the platform right AFTER this read (the next read sees it)
            return out;
        }
        if (p === SYNC_OP_PATH) { state.syncBodies.push(body); return { status_code: 999, message: 'the synchronous endpoint must not be used' }; }
        if (p === OPT_PATH || p === DEL_PATH) {
            state.bodies.push({ path: p, query: Object.fromEntries(url.searchParams), body });
            const mode = state.write;
            if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (mode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
            if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            if (!['deferred', 'notaskidle'].includes(mode)) apply(p, body, mode === 'partial');
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'notask') return { status_code: 0, message: 'success', data: { taskId: '0', isAsync: false } };
            if (mode === 'notaskidle') return { status_code: 0, message: 'success', data: {} };
            if (mode === 'badtask') return { status_code: 0, message: 'success', data: { taskId: 'abc', isAsync: true } };
            if (mode === 'asynctext') return { status_code: 0, message: 'success', data: { taskId: TASK_ID, isAsync: 'yes' } };
            if (mode === 'bigtask') return raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: `{"status_code":0,"message":"success","data":{"taskId":${TASK_ID},"isAsync":true}}` });
            return { status_code: 0, message: 'success', data: { taskId: TASK_ID, isAsync: true, ...(state.answerExtra ?? {}) } };
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

export const fresh = (write = 'ok', all = plans(12), extra = {}) => ({ plans: all, write, bodies: [], syncBodies: [], reads: [], ...extra });

/** A runner for one command module: every run asserts its cleanup (as many transports closed as made; a usage error made none). */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, csrf, sdk, expectMade = 1 } = {}) {
        // `csrf` is the value of the tab's csrftoken cookie (the write context probes for it); null / absent: the tab has none. `sdk`: what the tab's page SDK answers the probe (see qianchuan-report-sdk.mjs)
        const factory = pageFactory(platform(state), { ...(context === undefined ? {} : { context }), ...(csrf === undefined ? {} : { csrf }) });
        if (sdk !== undefined) withSdk(factory, sdk);
        const r = await runCommand(argv, module, name, factory, { env });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = (r, id) => r.json().items.find((it) => it.targetId === id);
export const writesOf = (r) => r.factory.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
export const idsOf = (count, from = 1) => Array.from({ length: count }, (_, i) => ID(from + i));

/** The plan table's request layer signature on a POST, recomputed from what was sent (md5 of upper-case( key X&Y "<body>M#N<METHOD>M#N<path>M#N<date>" X&Y key )). */
export function assertSignedPost(sent, { csrf = null } = {}) {
    assert.deepEqual(sent.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', ...(csrf === null ? [] : ['X-CSRFToken'])]);
    assert.equal(sent.headers[0][1], 'application/json');
    const h = Object.fromEntries(sent.headers);
    if (csrf !== null) assert.equal(h['X-CSRFToken'], csrf, 'the cookie value, copied as the page copies it');
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    const text = [h['qc-key'], [sent.body, sent.method, sent.path, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'), 'qc-auth signs the body text and the path that were sent');
}
