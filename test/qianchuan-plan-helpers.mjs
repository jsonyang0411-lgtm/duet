// Shared by the 千川 plan-lifecycle write-command tests (plan-switch, plan-budget, plan-delete, plan-rename; not a test file: no ".test."
// in the name). A fake 千川 platform behind the REAL page transport (see qianchuan-write-helpers.mjs): it answers only in shapes the
// plan table's own code reads (status_code, data.results[{ flag, object: { objectId }, error: { errorMessage } }], data.isAsync) or
// the captured detail answer shows (ad-detail-plus). Every id, name and number here is made up.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
    AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';

export { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, lostConnection, pageFactory, raw, runCommand, seenOf };

export const A = '1000000000000000001';
export const B = '1000000000000000002';
export const C = '1000000000000000003';
export const DETAIL_PATH = '/ad/api/creation/v1/ad/ad-detail-plus';
export const OP_PATH = '/ad/api/pmc/v1/batch_update_operation';
export const PRECHECK_PATH = '/ad/api/creation/v1/ad/preCheckOperation';
export const BUDGET_PATH = '/ad/api/data/v1/creation/batch_update_budget';
export const NAME_PATH = '/ad/api/pmc/v1/ad/name/update';
export const ROI_PATH = '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi';
export const WRITE_PATHS = [OP_PATH, BUDGET_PATH, NAME_PATH, ROI_PATH];
export const WHITELIST_PATH = '/ad/api/v1/account/user/get-whitelist';
export const USER_INFO_PATH = '/ad/api/v1/account/user/info';
/**
 * The flags the fake platform's whitelist holds unless a test gives its own (`state.whitelist`): none of the ones that choose the 乘方 table (pmc_overall_list_v2 is absent), so a 乘方 plan is
 * written with the bodies the commands always built. `state.whitelistMode` 'error' / 'wall' / 'empty' / 'garbled' breaks the answer; `state.whitelistReads` counts the reads.
 */
export const DEFAULT_WHITELIST = Object.freeze({ hitProductNobidAllowList: true, inOverallMarketingWhiteList: true, hitCommissionFreeUpgrade: true });

// The switch and the delivery state it leads to. Every field of a plan has ITS OWN value where the fixture can afford it (small codes
// such as adOptType / budgetMode are covered by the truth-table rows of the tests instead).
export const ON = { adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中' };
export const OFF = { adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停' };
export const DELETED = { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除' };

/** One plan of the fake platform (budget in 1/100000 yuan, as a string of digits, as the captured detail carries it). */
export const plan = (over = {}) => ({
    ...ON, name: '测试计划A', budget: '9900000', budgetMode: 0, budgetModeView: 0, smartBidType: 7, ecpRoi2Goal: 2.5, modifyTime: '1789500000', marGoal: 1,
    editable: true, lockMessage: '', budgetEditable: true, budgetLockMessage: '', roiEditable: true, roiLockMessage: '', hasInvalidMaterial: false,
    deepExternalAction: 576, overallRoiCostItems: [], ...over,
});

/** The captured shape of ad-detail-plus, for the fields the plan commands read (adDetailInfo.id is the plan asked for). */
export const detailOf = (id, p) => ({
    status_code: 0, message: 'success',
    data: {
        adDetailInfo: {
            id, name: p.name, budget: p.budget, budgetMode: p.budgetMode, budgetModeView: p.budgetModeView, smartBidType: p.smartBidType,
            ecpRoi2Goal: p.ecpRoi2Goal, marGoal: p.marGoal, adOptType: p.adOptType, adDeliveryType: p.adDeliveryType,
            adDeliveryName: p.adDeliveryName, modifyTime: p.modifyTime, deepExternalAction: p.deepExternalAction, overallRoiCostItems: p.overallRoiCostItems,
            operation: {
                optStatusOperation: { editable: p.editable, hasUniPromInvalidMaterial: p.hasInvalidMaterial, msg: p.lockMessage },
                budgetEditOperation: { editable: p.budgetEditable, msg: p.budgetLockMessage },
                roi2GoalOperation: { editable: p.roiEditable, msg: p.roiLockMessage },
            },
        },
    },
});

const okResults = (ids, objectId = (id) => id) => ({ status_code: 0, message: 'success', data: { results: ids.map((id) => ({ flag: true, object: { objectId: objectId(id) } })) } });

/**
 * The fake platform. `state.plans` holds the plans (by id); `state.write` decides what a WRITE endpoint does:
 *   'ok' applies it and answers a per-object success list        'noresults' applies it, answers success with no results at all
 *   'partial' fails the FIRST object by name, applies the rest    'unnamed' applies it, answers a failure that names no object
 *   'refuse' answers a business refusal, applies nothing          'lost' applies it, then the connection to the page drops
 *   'empty' applies it, answers an empty 200                      'wall' answers 429
 *   'ignored' answers ok but does not apply it                    'login' answers the platform's login words
 *   'stranger' applies it but lists another id                    'sideeffect' applies it and also changes another field of the plan (the ROI goal; for an ROI write the budget)
 *   'bignum' applies it, names the object with a number above 2^53
 *   'emptyresults' applies it, answers an empty results list      'numericid' applies it, names each object with a JSON number (a safe one)
 *   'notlist' / 'nullrow' / 'flagtext' / 'flagerror' apply it and answer results that is not a list / holds a null / carries a flag that
 *   is not a boolean / says flag true with an error
 *   'async' applies nothing yet, answers { isAsync: true, taskId } with no results     'asynctext' answers an isAsync that is not a boolean
 * `state.nameData` is the `data` the rename answers with (default {}).
 * `state.precheck[id]` is what the pre-check answers for a plan (default: Pass); `state.precheckMode` 'error' / 'wall' / 'garbled' breaks it.
 * `state.whitelist` is the flag map the account's get-whitelist answers (DEFAULT_WHITELIST when none is given), `state.whitelistMode` breaks that answer, `state.whitelistReads` counts the reads.
 * `state.abParams` is the account's A/B parameters in user/info's abInfo.parameters (an object, or a text for a broken one; none: user/info has no abInfo), `state.userInfoMode` 'error' / 'wall'
 * breaks that answer, `state.userInfoReads` counts the reads of user/info (the identity check's own too) and `state.userInfoQueries` keeps their queries.
 * `state.readBroken(id)` replaces the detail answer; `state.deletedDetail = 'error'` makes the detail of a deleted plan (adDeliveryType 4) a
 * business error ("the plan does not exist") instead of the plan. `state.bodies` collects every write body, `state.checks` every pre-check body.
 */
export function platform(state) {
    const apply = (id, optType) => {
        const target = state.plans[id];
        if (optType === 1) Object.assign(target, ON, { modifyTime: '1789500999' });
        else if (optType === 2) Object.assign(target, OFF, { modifyTime: '1789500999' });
        else if (optType === 3) Object.assign(target, DELETED, { modifyTime: '1789500999' });
    };
    const answerFor = (mode, ids, first) => {
        if (mode === 'noresults') return { status_code: 0, message: 'success', data: {} };
        if (mode === 'unnamed') return { status_code: 0, message: 'success', data: { results: [{ flag: false, error: { errorMessage: '系统繁忙' } }] } };
        if (mode === 'emptyresults') return { status_code: 0, message: 'success', data: { results: [] } };
        if (mode === 'numericid') return okResults(ids, (id) => Number(id));
        if (mode === 'notlist') return { status_code: 0, message: 'success', data: { results: {} } };
        if (mode === 'nullrow') return { status_code: 0, message: 'success', data: { results: [null] } };
        if (mode === 'flagtext') return { status_code: 0, message: 'success', data: { results: ids.map((id) => ({ flag: 'yes', object: { objectId: id } })) } };
        if (mode === 'flagerror') return { status_code: 0, message: 'success', data: { results: ids.map((id) => ({ flag: true, object: { objectId: id }, error: { errorMessage: '矛盾' } })) } };
        if (mode === 'async') return { status_code: 0, message: 'success', data: { isAsync: true, taskId: '7300000000000000001' } };
        if (mode === 'asynctext') return { status_code: 0, message: 'success', data: { isAsync: 'yes', results: ids.map((id) => ({ flag: true, object: { objectId: id } })) } };
        return {
            status_code: 0, message: 'success',
            data: {
                results: ids.map((id) => {
                    const objectId = mode === 'stranger' ? '1000000000000000099' : id;
                    return id === first && mode === 'partial'
                        ? { flag: false, object: { objectId }, error: { errorMessage: '计划状态不允许操作' } }
                        : { flag: true, object: { objectId } };
                }),
                isAsync: false, taskId: '0',
            },
        };
    };
    /** What every write endpoint does before its own body is read; null means "carry on". */
    const preface = (ids, bodyKey) => {
        state.bodies.push(bodyKey);
        const mode = state.write;
        if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (mode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        return null;
    };
    const after = (mode, ids, first) => {
        if (mode === 'lost') throw lostConnection();
        if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
        if (mode === 'bignum') {
            return raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: `{"status_code":0,"message":"success","data":{"results":[{"flag":true,"object":{"objectId":${'1000000000000000001'}}}]}}` });
        }
        return answerFor(mode, ids, first);
    };
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === USER_INFO_PATH) {
            state.userInfoReads = (state.userInfoReads ?? 0) + 1;
            state.userInfoQueries = [...(state.userInfoQueries ?? []), Object.fromEntries(url.searchParams)];
            if (state.userInfoMode === 'error') return { status_code: 40003, message: '服务繁忙，请稍后再试' };
            if (state.userInfoMode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.userInfoMode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            if (state.userInfoMode === 'lost') throw lostConnection();
            if (state.userInfoMode === 'nodata') return { status_code: 0, message: 'success' };
            const answer = identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
            // `state.abParams` (an object, or a text for a broken one) is the account's A/B parameters, as user/info carries them in abInfo.parameters (a JSON text); without it the answer has no abInfo
            if (state.abParams === undefined) return answer;
            return { ...answer, data: { ...answer.data, abInfo: { parameters: typeof state.abParams === 'string' ? state.abParams : JSON.stringify(state.abParams), rspType: 1 } } };
        }
        if (p === WHITELIST_PATH) {
            state.whitelistReads = (state.whitelistReads ?? 0) + 1;
            state.whitelistQueries = [...(state.whitelistQueries ?? []), Object.fromEntries(url.searchParams)];
            if (state.whitelistMode === 'error') return { status_code: 40003, message: '服务繁忙，请稍后再试' };
            if (state.whitelistMode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.whitelistMode === 'empty') return { status_code: 0, message: 'success', data: {} };
            if (state.whitelistMode === 'garbled') return { status_code: 0, message: 'success', data: { ...(state.whitelist ?? DEFAULT_WHITELIST), pmc_overall_list_v2: 'yes' } };
            return { status_code: 0, message: 'success', data: state.whitelist ?? DEFAULT_WHITELIST };
        }
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            state.reads.push(id);
            if (state.readBroken) return state.readBroken(id);
            if (Object.hasOwn(state.plans, id) && state.plans[id].adDeliveryType === 4 && state.deletedDetail === 'error') return { status_code: 40004, message: '计划不存在' };
            return Object.hasOwn(state.plans, id) ? detailOf(id, state.plans[id]) : { status_code: 40004, message: '计划不存在' };
        }
        if (p === PRECHECK_PATH) {
            state.checks.push(body);
            if (state.precheckMode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.precheckMode === 'error') return { status_code: 40002, message: '预检服务繁忙' };
            if (state.precheckMode === 'garbled') return { status_code: 0, message: 'success', data: { availableType: 'pass' } };
            if (state.precheckMode === 'nodata') return { status_code: 0, message: 'success' };
            return { status_code: 0, message: 'success', data: state.precheck?.[body.adId] ?? { availableType: 1 } };
        }
        if (p === OP_PATH) {
            const early = preface(body.objects.map((o) => o.objectID), body);
            if (early) return early;
            const mode = state.write;
            const ids = body.objects.map((o) => o.objectID);
            const failed = mode === 'partial' ? [ids[0]] : [];
            if (mode !== 'ignored' && mode !== 'async') {
                for (const id of ids) {
                    if (failed.includes(id)) continue;
                    apply(id, body.optType);
                    if (mode === 'sideeffect') state.plans[id].ecpRoi2Goal = 3.5;
                }
            }
            return after(mode, ids, ids[0]);
        }
        if (p === BUDGET_PATH) {
            const ids = body.UpdateBudgetInfos.map((e) => e.ID);
            const early = preface(ids, body);
            if (early) return early;
            const mode = state.write;
            const failed = mode === 'partial' ? [ids[0]] : [];
            if (mode !== 'ignored' && mode !== 'async') {
                for (const e of body.UpdateBudgetInfos) {
                    if (failed.includes(e.ID)) continue;
                    state.plans[e.ID].budget = String(e.Value);
                    state.plans[e.ID].modifyTime = '1789500999';
                    if (mode === 'sideeffect') state.plans[e.ID].ecpRoi2Goal = 3.5;
                }
            }
            return after(mode, ids, ids[0]);
        }
        if (p === ROI_PATH) {
            const ids = body.UpdateRoi2Infos.map((e) => e.ID);
            const early = preface(ids, body);
            if (early) return early;
            const mode = state.write;
            const failed = mode === 'partial' ? [ids[0]] : [];
            if (mode !== 'ignored' && mode !== 'async') {
                for (const e of body.UpdateRoi2Infos) {
                    if (failed.includes(e.ID)) continue;
                    state.plans[e.ID].ecpRoi2Goal = e.value;
                    state.plans[e.ID].modifyTime = '1789500999';
                    if (mode === 'sideeffect') state.plans[e.ID].budget = '1234500';
                }
            }
            return after(mode, ids, ids[0]);
        }
        if (p === NAME_PATH) {
            const early = preface([body.ad_id], body);
            if (early) return early;
            const mode = state.write;
            if (mode !== 'ignored') {
                state.plans[body.ad_id].name = body.text;
                state.plans[body.ad_id].modifyTime = '1789500999';
                if (mode === 'sideeffect') state.plans[body.ad_id].ecpRoi2Goal = 3.5;
            }
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            return { status_code: 0, message: 'success', data: state.nameData ?? {} };
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

export const fresh = (write = 'ok', plans = { [A]: plan(), [B]: plan({ name: '测试计划B', budget: '5500000' }) }, extra = {}) => (
    { plans, write, bodies: [], reads: [], checks: [], ...extra });

/** A runner for one command module: every run asserts its cleanup (as many transports closed as made; a usage error made none). */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, tabs } = {}) {
        const factory = pageFactory(platform(state), { ...(context === undefined ? {} : { context }), ...(tabs === undefined ? {} : { tabs }) });
        const r = await runCommand(argv, module, name, factory, { env });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
export const writesOf = (r) => r.factory.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

/**
 * The request layer's signature on a POST, recomputed here from the sent text by the formula of the page's own middleware (validatorFeMiddleware:
 * md5 of upper-case( key X&Y "<body>M#N<METHOD>M#N<path>M#N<date>" X&Y key )): the headers are Content-Type first, then qc-date (ms), qc-key
 * (8 characters of 0-9a-z) and qc-auth (32 hex digits) — and qc-auth is the digest of exactly the body and path that were sent.
 */
export function assertSignedPost(sent) {
    assert.deepEqual(sent.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.equal(sent.headers[0][1], 'application/json', 'the axios default for POST; no charset suffix');
    const h = Object.fromEntries(sent.headers);
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    assert.match(h['qc-auth'], /^[0-9a-f]{32}$/);
    const text = [h['qc-key'], [sent.body, sent.method, sent.path, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'), 'qc-auth signs the body text and the path (without query) that were sent');
    assert.ok(Math.abs(Date.now() - Number(h['qc-date'])) < 60000, 'qc-date is now, in milliseconds');
}
