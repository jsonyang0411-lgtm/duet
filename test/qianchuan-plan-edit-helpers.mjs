// Shared by the 千川 plan-EDIT write-command tests (plan-edit-schedule, plan-edit-hours, plan-edit-aigc; not a test file: no ".test." in the name).
// A fake 千川 platform behind the REAL page transport (see qianchuan-write-helpers.mjs): it answers only in shapes the plan table's own code reads
// (status_code, data.results[{ status, objId, error: { errorMessage } }] for the schedule dialog, data.results[0].status / .error for the daily-hours
// editor, results[0].flag / .error for the AIGC card) or the captured detail answer shows (ad-detail-plus). Every id, name and number here is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import {
    AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, seenOf,
} from './qianchuan-write-helpers.mjs';
import { A, B, C, DETAIL_PATH, ON, OFF, DELETED, detailOf, plan, assertSignedPost } from './qianchuan-plan-helpers.mjs';

export { A, B, C, AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, DETAIL_PATH, ON, OFF, DELETED, lostConnection, pageFactory, raw, seenOf, assertSignedPost };

export const SCHEDULE_PATH = '/ad/api/pmc/v1/batch_update_schedule_type';
export const HOURS_PATH = '/ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds';
export const AIGC_PATH = '/ad/api/creation/uni-prom/batch-update-aigc-creative-status';
export const WRITE_PATHS = [SCHEDULE_PATH, HOURS_PATH, AIGC_PATH];
// Every write path any 千川 plan command sends: none of them may be reached by a plan-edit command other than its own.
export const OTHER_WRITE_PATHS = ['/ad/api/pmc/v1/batch_update_operation', '/ad/api/data/v1/creation/batch_update_budget', '/ad/api/pmc/v1/ad/name/update',
    '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi', '/ad/api/creation/v1/ad/update', '/ad/api/creation/v1/ad/preCheckOperation'];

/** The pinned clock of every run: 2026-10-01 12:00:00 Beijing time (04:00:00 UTC). */
export const NOW = Date.UTC(2026, 9, 1, 4, 0, 0);
export const TODAY = '2026-10-01';

/** Unix seconds of a Beijing-time wall clock: bj('2026-10-20', '23:59:59'). */
export const bj = (date, time = '00:00:00') => {
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm, ss] = time.split(':').map(Number);
    return Date.UTC(y, m - 1, d, hh - 8, mm, ss) / 1000;
};

/** One plan of the fake platform: a 全域 推商品 控成本 plan running from 2026-09-20 to 2026-10-20 (a date schedule), no fixed duration, every permission flag on. */
export const editPlan = (over = {}) => ({
    ...plan({ smartBidType: 0, marGoal: 1, ecpRoi2Goal: 2.5, deepExternalAction: 576 }),
    scheduleType: 2, startTime: String(bj('2026-09-20')), endTime: String(bj('2026-10-20', '23:59:59')), deliverySeconds: '0', authorPureBlockHitGray: false,
    enableAigc: false, editEditable: true, editMessage: '', hoursEditable: true, hoursMessage: '', aigcEditable: true, aigcMessage: '', copyable: false, bidEditable: false,
    ...over,
});

/** The far end a plan that is long-term reads (the captured 放量 plan showed a date in the 2030s next to scheduleType 1). */
export const FAR_END = '1924991999';

/** The captured shape of ad-detail-plus plus the fields the edit commands read (adDetailInfo.id is the plan asked for). */
export function editDetailOf(id, p) {
    const d = detailOf(id, p);
    const info = d.data.adDetailInfo;
    Object.assign(info, {
        scheduleType: p.scheduleType, startTime: p.startTime, endTime: p.endTime, deliverySeconds: p.deliverySeconds, authorPureBlockHitGray: p.authorPureBlockHitGray,
        // adlabScene 0: a 全域 plan's detail carries it (seen live, docs/VALIDATION.md section 36); the writes the page offers only in the 全域 table place a plan by it
        autoManageCmd: { enableAutoManage: true, enableAigcCreative: p.enableAigc, adlabScene: 0 },
    });
    if (p.dailyDeliverySeconds !== undefined) info.dailyDeliverySeconds = p.dailyDeliverySeconds;
    // `dailyHidden`: the detail never carries dailyDeliverySeconds (the captured detail did not), although the plan has hours and its deliverySeconds is there;
    // `hoursHidden`: it carries neither field.
    if (p.dailyHidden) delete info.dailyDeliverySeconds;
    if (p.hoursHidden) { delete info.dailyDeliverySeconds; delete info.deliverySeconds; }
    Object.assign(info.operation, {
        editOperation: { editable: p.editEditable, code: 0, msg: p.editMessage },
        dailyDeliverySecondsOperation: { editable: p.hoursEditable, msg: p.hoursMessage },
        aigcCreativeEditOperation: { editable: p.aigcEditable, msg: p.aigcMessage },
        copyOperation: { copyable: p.copyable, msg: '计划不支持复制' },
        bidEditOperation: { editable: p.bidEditable, msg: '计划不支持修改出价' },
    });
    if (p.aigcFlagHidden) delete info.operation.aigcCreativeEditOperation; // the platform's AIGC permission flag is absent (every captured detail had it)
    return d;
}

const okRow = (id) => ({ status: 2, objId: id, error: null });

/**
 * The fake platform. `state.plans` holds the plans (by id); `state.write` decides what a WRITE endpoint does (all three endpoints):
 *   'ok' applies it and answers the endpoint's own success shape     'noresults' / 'emptyresults' apply it, answer success with no results / an empty list
 *   'partial' fails the FIRST plan by name (schedule endpoint), applies the rest   'unnamed' applies it, answers a failure row that names no plan
 *   'refuse' answers a business refusal, applies nothing              'lost' applies it, then the connection to the page drops
 *   'empty' applies it, answers an empty 200                          'wall' answers 429
 *   'ignored' answers ok but does not apply it                        'login' answers the platform's login words
 *   'stranger' applies it but lists another id (every endpoint)       'sideeffect' applies it and also changes another field of the plan
 *   'bignum' applies it, names the plan with a number above 2^53 (schedule)
 *   'notlist' / 'nullrow' / 'badstatus' / 'status2error' / 'extrarows' answer results that is not a list / holds a null / carries a status that is neither 2 nor 3 without
 *   words / says status 2 with an error / lists more rows than plans were sent      'async' applies nothing yet, answers { isAsync: true, taskId }, no results
 *   'asynctext' answers an isAsync that is not a boolean              'failed' answers a per-plan failure with the platform's words and applies nothing
 *   'named' (hours / AIGC) applies it and answers a success row that also names the plan it is about (objId / ID), as the schedule endpoint's rows do
 * `state.readBroken(id)` replaces the detail answer. `state.bodies` collects every write body (with its path), `state.reads` every detail read.
 */
export function platform(state) {
    const preface = (path, body) => {
        state.bodies.push({ path, body });
        const mode = state.write;
        if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (mode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        return null;
    };
    const after = (mode, answer, plainBody) => {
        if (mode === 'lost') throw lostConnection();
        if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
        if (mode === 'bignum') return raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: plainBody });
        return answer;
    };
    const wrap = (data) => ({ status_code: 0, message: 'success', data });
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            state.reads.push(id);
            if (state.readBroken) return state.readBroken(id);
            return Object.hasOwn(state.plans, id) ? editDetailOf(id, state.plans[id]) : { status_code: 40004, message: '计划不存在' };
        }
        if (p === SCHEDULE_PATH) {
            const early = preface(p, body);
            if (early) return early;
            const mode = state.write;
            const rows = body.adsData;
            const ids = rows.map((r) => r.adId);
            const failed = mode === 'partial' || mode === 'failed' ? (mode === 'failed' ? ids : [ids[0]]) : [];
            if (mode !== 'ignored' && mode !== 'async') {
                for (const r of rows) {
                    if (failed.includes(r.adId)) continue;
                    const target = state.plans[r.adId];
                    target.scheduleType = r.schedule.scheduleType;
                    target.endTime = r.schedule.scheduleType === 1 ? FAR_END : String(r.schedule.endTime);
                    target.modifyTime = '1789500999';
                    if (mode === 'sideeffect') target.startTime = String(bj('2026-09-25'));
                }
            }
            const row = (id) => {
                if (failed.includes(id)) return { status: 3, objId: id, error: { errorMessage: '计划状态不允许操作' } };
                return mode === 'stranger' ? okRow('1000000000000000099') : okRow(id);
            };
            let answer;
            if (mode === 'noresults') answer = wrap({});
            else if (mode === 'emptyresults') answer = wrap({ results: [], taskId: '0', isAsync: false });
            else if (mode === 'unnamed') answer = wrap({ results: [{ status: 3, error: { errorMessage: '系统繁忙' } }], taskId: '0', isAsync: false });
            else if (mode === 'notlist') answer = wrap({ results: {} });
            else if (mode === 'nullrow') answer = wrap({ results: [null] });
            else if (mode === 'badstatus') answer = wrap({ results: ids.map((id) => ({ status: 9, objId: id, error: null })) });
            else if (mode === 'status2error') answer = wrap({ results: ids.map((id) => ({ status: 2, objId: id, error: { errorMessage: '矛盾' } })) });
            else if (mode === 'async') answer = wrap({ isAsync: true, taskId: '7300000000000000001' });
            else if (mode === 'asynctext') answer = wrap({ isAsync: 'yes', results: ids.map((id) => okRow(id)) });
            else answer = wrap({ results: ids.map(row), taskId: '0', isAsync: false });
            return after(mode, answer, `{"status_code":0,"message":"success","data":{"results":[{"status":2,"objId":1000000000000000001,"error":null}]}}`);
        }
        if (p === HOURS_PATH) {
            const early = preface(p, body);
            if (early) return early;
            const mode = state.write;
            const [row] = body.adsData;
            if (mode !== 'ignored' && mode !== 'async' && mode !== 'failed') {
                state.plans[row.adId].dailyDeliverySeconds = String(row.dailyDeliverySeconds);
                state.plans[row.adId].modifyTime = '1789500999';
                if (mode === 'sideeffect') state.plans[row.adId].budget = '1234500';
            }
            let answer;
            if (mode === 'noresults') answer = wrap({});
            else if (mode === 'failed') answer = wrap({ results: [{ status: 3, error: { errorMessage: '每日投放时长超出范围' } }] });
            else if (mode === 'badstatus') answer = wrap({ results: [{ status: 9 }] });
            else if (mode === 'status2error') answer = wrap({ results: [{ status: 2, error: { errorMessage: '矛盾' } }] });
            else if (mode === 'extrarows') answer = wrap({ results: [{ status: 2, error: null }, { status: 2, error: null }] });
            else if (mode === 'notlist') answer = wrap({ results: {} });
            else if (mode === 'nullrow') answer = wrap({ results: [null] });
            else if (mode === 'async') answer = wrap({ isAsync: true, taskId: '7300000000000000001' });
            else if (mode === 'stranger') answer = wrap({ results: [{ status: 2, objId: '1000000000000000099', error: null }] });
            else if (mode === 'named') answer = wrap({ results: [{ status: 2, objId: row.adId, error: null }] });
            else answer = wrap({ results: [{ status: 2, error: null }] });
            return after(mode, answer, '{}');
        }
        if (p === AIGC_PATH) {
            const early = preface(p, body);
            if (early) return early;
            const mode = state.write;
            const [row] = body.UpdateAigcCreativeInfos;
            if (mode !== 'ignored' && mode !== 'failed') {
                state.plans[row.ID].enableAigc = row.EnableAigcCreative;
                state.plans[row.ID].modifyTime = '1789500999';
                if (mode === 'sideeffect') state.plans[row.ID].budget = '1234500';
            }
            let answer;
            if (mode === 'noresults') answer = wrap({});
            else if (mode === 'failed') answer = wrap({ results: [{ flag: false, error: { errorMessage: '该计划暂不支持AIGC动态创意' } }] });
            else if (mode === 'badstatus') answer = wrap({ results: [{ flag: 'yes' }] });
            else if (mode === 'status2error') answer = wrap({ results: [{ flag: true, error: { errorMessage: '矛盾' } }] });
            else if (mode === 'extrarows') answer = wrap({ results: [{ flag: true }, { flag: true }] });
            else if (mode === 'notlist') answer = wrap({ results: {} });
            else if (mode === 'nullrow') answer = wrap({ results: [null] });
            else if (mode === 'stranger') answer = wrap({ results: [{ flag: true, ID: '1000000000000000099' }] });
            else if (mode === 'named') answer = wrap({ results: [{ flag: true, ID: row.ID }] });
            else answer = wrap({ results: [{ flag: true }] });
            return after(mode, answer, '{}');
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

export const fresh = (write = 'ok', plans = { [A]: editPlan(), [B]: editPlan({ name: '测试计划B' }) }, extra = {}) => ({ plans, write, bodies: [], reads: [], ...extra });

/** `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the unregistered command, on the pinned clock. */
export async function runAt(argv, module, name, factory, { env = {}, now = NOW } = {}) {
    const out = [];
    const err = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, now: () => now,
        makeTransport: factory.make, commands: { qianchuan: { [name]: module } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

/** A runner for one command module: every run asserts its cleanup (as many transports closed as made; a usage error made none). */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, now = NOW } = {}) {
        const factory = pageFactory(platform(state), context === undefined ? {} : { context });
        const r = await runAt(argv, module, name, factory, { env, now });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
export const writesOf = (r) => r.factory.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const otherWritesOf = (r) => r.factory.sent.filter((s) => OTHER_WRITE_PATHS.includes(s.path));
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
