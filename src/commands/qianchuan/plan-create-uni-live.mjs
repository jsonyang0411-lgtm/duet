// `qianchuan plan-create-uni-live`: create a 全域推广 · 推直播间 plan (QC-06-b) — the page /uni-creation/live, its "创建" button.
//
// AVAILABILITY (the four levels, stated as they are): (1) registered-ready and previewable — yes; (2) execution path implemented and verified OFFLINE against a fake
// platform that answers only in shapes the page's code or a capture shows — yes; (3) real execution authorized — no; (4) really executed and independently read back —
// no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited in create-body-live.mjs), NOT A: no create request has been seen on the wire, and
// four things the code does not settle are ASSUMED (create-body-live.mjs header: orderChannel Local, the URL trace { aavid }, the browser clock on Beijing time, no extra
// whitelist field). A 推直播间 plan is created per 抖音号: the page refuses an account that already has one (its own rule, applied here).
//
// WHAT IT DOES: one POST /ad/api/creation/v1/ad/create per run with the body the page's form engine merges (create-body-live.mjs), signed as the page signs a POST
// (create-signing.mjs), query aavid + gfversion (the body itself carries no aavid on this page). It creates ONE plan; the platform starts it by its own rules: it spends the
// budget, a real write with real cost. The plan name is the page's own (the page has no name field): "<YYYY-MM-DD>_直播全域投放_<HH:mm:ss>" of the run's clock.
// Before it sends it reads what the page reads (create-reads.mjs): the account's A/B parameters and feature flags and the chosen 抖音号 (with the page's eligibility rule).
// A page rule the plan breaks BLOCKS the target (FAILED, nothing sent, the page's words as the reason). After the send it reads the plan by the adId the answer names
// (ad-detail-plus) and compares what the platform holds with what was asked. Unlike 推商品 there is no lookup by name: the 推直播间 plan table's own list request has not
// been captured, so a create whose answer names no adId stays INDETERMINATE and the operator looks at the plan table.
//
// THE WAY BACK: a create cannot be undone by writing the other way (restorable: false). Pause the plan with `qianchuan plan-switch --id <adId> --to off` (a pause, not a
// delete). `qianchuan plan-delete` supports product plans only; no delete command is offered for the live plan this command made.
//
// --pause-after-create (pause-after-create.mjs, which says what it does and cannot promise): the pause is sent by this command itself, at once when the create's answer names the plan, before any
// read-back — a second write, the request plan-switch --to off sends (the plan table switches a live plan like a 推商品 plan: plan-switch.mjs LIVE; never run on a live plan). Without the option
// nothing of this changes: the same requests, the same result (test/qianchuan-pause-after-create-baseline.test.mjs). A live plan cannot be looked up by name, so a create whose answer names no adId
// is reported with the live plan list to look at, not with a lookup.

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import { CreateInputError, EXTERNAL_ACTION_PURE_PAY_ROI, QCPX_MODES, SCHEDULE_TYPES, SMART_BID_TYPES, checkBudget, checkRoi, checkSchedule, hideAccount } from './create-body.mjs';
import {
    MAR_GOAL_LIVE, buildUniLiveBody, defaultAigcLive, liveAwemeIneligibleReason, liveMaterialTypes, liveOrderName,
} from './create-body-live.mjs';
import { readPlanFile } from './create-plan-file.mjs';
import { PATHS, readAccountFacts, readAwemeRow, readCreatedPlan, readSubmitGates } from './create-reads.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { PAUSE_HELP, PAUSE_OPTIONS, PAUSE_OPTION_HELP, makePauseAfterCreate, pauseRequested } from './pause-after-create.mjs';
import { createdIds, parseCreateAnswer } from './plan-create-uni-product.mjs';

/** The one target of a run: a synthetic local key (the platform gives the plan its id only after the write). */
export const PLAN_KEY = 'new-1';
const AGREEMENT_KEYS = ['aweme', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'note'];

export const options = {
    aweme: { type: 'string' }, budget: { type: 'string' }, roi: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, qcpx: { type: 'string' }, aigc: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...PAUSE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-create-uni-live — create a 全域推广 · 推直播间 plan (WRITE: a preview unless --execute)

Reads order_create risk before preparing the plan and again before the send. A platform risk rejection stops at exit 76; the product-only shop-limit check is not asked.

Drives the page /uni-creation/live (its 创建 button): ONE plan per run, POST ${PATHS.create}. A new plan starts by the platform's own rules: it spends budget. The page has
no name field: the plan is named "<YYYY-MM-DD>_直播全域投放_<HH:mm:ss>" (this run's clock, Beijing time), as the page does. Not a delete, not a pause: to stop the plan afterwards
use qianchuan plan-switch --to off (a pause). qianchuan plan-delete supports product plans only, so a live plan cannot be undone by that command.

  --aweme <id>         the 抖音号 whose live room is promoted (its user id: the "userId" of qianchuan aweme-accounts --goal live; required). One plan per 抖音号: the page refuses
                       an account that already has a 直播全域投放 (or a 直播乘方) plan, and so does this command
  --budget <yuan>      日预算 in yuan (required; 300 ~ 999999999.99 for 控成本; at most two decimals; the platform may hold a tighter range for the account)
  --roi <n>            净成交ROI目标 (required; 0.01 ~ 10000, at most two decimals; the ROI type sent is 净成交ROI (${EXTERNAL_ACTION_PURE_PAY_ROI}), as the page's default does — this is not the 整体支付ROI目标,
                       a different goal that this command does not offer)
  --start / --end      投放时间 "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" in Beijing time; both or neither (neither = a long-running plan from now). A date alone is the day as the page's
                       date picker stores it: a start is 00:00:00 and an END IS 23:59:59 of that day (--end 2026-10-07 runs through the 7th); a time is used as given (the picker has no
                       time field, so the platform decides what it does with one). The latest end day is 2038-01-01
  --qcpx on|off        智能优惠券 (required: 'on' is the page's default, 'off' is what the page asks 「确定放弃平台补贴吗？」 for; it is a coupon feature, so the caller decides)
  --aigc auto|off      AIGC 动态创意: auto = what the page sets for this 抖音号 (default), off = switched off
  --agreement <file>   the plan as a JSON file instead of the flags: { "targets": [ { "aweme", "budget", "roi", "start", "end", "qcpx", "aigc", "note" } ] } — exactly one target; the aweme as text
${PAUSE_OPTION_HELP}${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What is sent (the page's own defaults for everything not chosen above): 投放方式 控成本 (the only one offered: 放量 needs 每日投放时长 and the platform's estimate), 成本优化范围 basic,
budget mode per day, materials = the 直播间 (plus 智能优选 on an account with the whitelist flag default_open_material_type — except for a 合作达人-直播 抖音号, where the page allows the live
room alone: "合作达人-直播仅支持选择投放直播间画面"), no self-selected material, the 抖音主页 visibility default.
An account that has the 千川星选素材 block on this page (whitelist inFrozenStarWhiteList) is blocked: its fields are not modelled here. Not offered: 放量投放, 综合营销ROI, self-selected
materials, 转投 / 复制. What publishing does to other objects (the page's own dialog; the result's platformEffects repeats it): the 抖音号's standard live plans are paused (resumable) and
its 小店随心推 live orders are ended (they cannot be resumed); running with --execute is the confirmation the page asks for. Reads before the send (a preview makes them too): account
facts (user/info, get-whitelist) and the 抖音号 list. The request is printed in the result ("request",
digit runs masked by the write base) and as "bodyPreview" (only the account is hidden).
Evidence: grade B — the request is what the page's code builds (create-body-live.mjs cites it and lists four assumptions); it has not been seen on the wire. Availability: previewable,
execution path verified offline against a fake platform; not really executed. The write is sent once and never retried; --transport http is refused (writes go over the page).
A create whose answer names no adId is INDETERMINATE (look at the plan table before creating again). Restore: none — see the way back above.
${PAUSE_HELP}`;

/** The plan file: strict JSON, exactly one target, known keys only, the aweme as text, no key twice (create-plan-file.mjs). */
export function readLivePlanAgreement(file) {
    return readPlanFile(file, { keys: AGREEMENT_KEYS, text: ['aweme', 'start', 'end', 'qcpx', 'aigc', 'note'], numberOrText: ['budget', 'roi'] });
}

/**
 * The validated request of a run, from the flags or the plan file. Every problem is a usage error and nothing has been made yet.
 * @returns {{ aweme: string, budget: {yuan: string, units: string}, roi: number, schedule: object, qcpx: 'on'|'off', aigc: 'auto'|'off', note: string|null }}
 */
export function requestOf(opts) {
    let raw;
    if (opts.agreement !== undefined) {
        const clash = ['aweme', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc'].filter((k) => opts[k] !== undefined);
        if (clash.length) throw usageError(`give --agreement or the plan flags, not both (also given: ${clash.map((k) => `--${k}`).join(', ')})`);
        raw = readLivePlanAgreement(opts.agreement);
    } else {
        raw = { aweme: opts.aweme, budget: opts.budget, roi: opts.roi, start: opts.start, end: opts.end, qcpx: opts.qcpx, aigc: opts.aigc, note: null };
    }
    try {
        const missing = ['aweme', 'budget', 'roi', 'qcpx'].filter((k) => raw[k] === undefined || raw[k] === '');
        if (missing.length) throw new CreateInputError(`missing: ${missing.map((k) => `--${k}`).join(', ')}`);
        if (raw.qcpx !== 'on' && raw.qcpx !== 'off') throw new CreateInputError('--qcpx must be on or off (智能优惠券: it decides whether the platform may issue coupons for this plan; the caller has to say)');
        const aigc = raw.aigc ?? 'auto';
        if (aigc !== 'auto' && aigc !== 'off') throw new CreateInputError(`--aigc must be auto or off (got "${String(aigc).slice(0, 40)}")`);
        return {
            aweme: parseIdList(raw.aweme, { name: 'aweme', max: 1 })[0],
            budget: checkBudget(raw.budget, 'custom'),
            roi: checkRoi(raw.roi),
            schedule: checkSchedule({ start: raw.start, end: raw.end }),
            qcpx: raw.qcpx, aigc,
            note: raw.note ?? null,
        };
    } catch (err) {
        if (err instanceof CreateInputError) throw usageError(err.message);
        throw err;
    }
}

const same = (a, b) => a === b;
/** The per-field checks of the read-back: what the platform must hold for this request. A list the detail did not carry (`awemeUserIds` null: planFacts) has read nothing and matches nothing. */
export function expectationsOf(req, sent) {
    const list = [
        { field: 'marGoal', desired: MAR_GOAL_LIVE, matches: (r) => same(r.marGoal, MAR_GOAL_LIVE), observed: (r) => r.marGoal },
        { field: 'budget', desired: req.budget.units, matches: (r) => same(r.budget, req.budget.units), observed: (r) => r.budget },
        { field: 'budgetMode', desired: 0, matches: (r) => same(r.budgetMode, 0), observed: (r) => r.budgetMode },
        { field: 'smartBidType', desired: SMART_BID_TYPES.custom, matches: (r) => same(r.smartBidType, SMART_BID_TYPES.custom), observed: (r) => r.smartBidType },
        { field: 'ecpRoi2Goal', desired: req.roi, matches: (r) => same(r.ecpRoi2Goal, req.roi), observed: (r) => r.ecpRoi2Goal },
        { field: 'deepExternalAction', desired: EXTERNAL_ACTION_PURE_PAY_ROI, matches: (r) => same(r.deepExternalAction, EXTERNAL_ACTION_PURE_PAY_ROI), observed: (r) => r.deepExternalAction },
        { field: 'scheduleType', desired: req.schedule.scheduleType, matches: (r) => same(r.scheduleType, req.schedule.scheduleType), observed: (r) => r.scheduleType },
        { field: 'qcpxMode', desired: QCPX_MODES[req.qcpx], matches: (r) => same(r.qcpxMode, QCPX_MODES[req.qcpx]), observed: (r) => r.qcpxMode },
        { field: 'aweme', desired: req.aweme, matches: (r) => r.awemeUserIds !== null && r.awemeUserIds.length === 1 && same(r.awemeUserIds[0], req.aweme), observed: (r) => (r.awemeUserIds === null ? null : r.awemeUserIds.join(',')) },
        { field: 'enableAigcCreative', desired: sent.aigc, matches: (r) => same(r.enableAigcCreative, sent.aigc), observed: (r) => r.enableAigcCreative },
    ];
    if (req.schedule.scheduleType === SCHEDULE_TYPES.startEnd) {
        list.push(
            { field: 'startTime', desired: String(req.schedule.startDate), matches: (r) => same(r.startTime, String(req.schedule.startDate)), observed: (r) => r.startTime },
            { field: 'endTime', desired: String(req.schedule.endDate), matches: (r) => same(r.endTime, String(req.schedule.endDate)), observed: (r) => r.endTime },
        );
    }
    return list;
}

/**
 * What publishing a plan does to OTHER objects, in the page's own words (short quotes of its 确认发布 dialog for 推直播间, modules 76111 / 54580 in index~19.f642e56c.js), for the
 * result. The page asks the operator before 发布计划; running this command with --execute is that confirmation.
 */
export function platformEffects() {
    return [
        'Publishing a 推直播间 全域 plan changes the 抖音号\'s other live delivery. The page asks before 发布计划 (its dialog says "确认后该抖音号的其他直播投放状态将会发生变更，部分可手动恢复。使用当前全域投放后：" — "标准投放直播计划" will be paused and can be resumed, "小店随心推直播标准 & 全域订单" will be ended); running this command with --execute is that confirmation, and an ended 小店随心推 order cannot be resumed.',
        'This tool reads and changes only the plan it creates: the plans and orders the platform pauses or ends are not read back here.',
    ];
}

/** How well the request of this run is evidenced, in the ledger's grades. */
export function evidenceOf() {
    return {
        grade: 'B',
        basis: 'the body is what the page\'s own form engine merges from its transformers (create-body-live.mjs cites each); no create request has been captured on the wire; four things the code does not settle are assumed (orderChannel Local, the URL trace { aavid }, the browser clock on Beijing time, no extra whitelist field)',
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const req = requestOf(opts);
    const pauses = pauseRequested(opts, 'live');
    const t = await makeWriteTransport(site, opts, ctx);
    let pause = null; // --pause-after-create: made once the answer's ids have somewhere to go (below); closed in `finally`
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const facts = await readAccountFacts(t, account);
        const gates = await readSubmitGates(t, account, { page: 'live', facts });
        const { row: awemeRow, complete: awemeListComplete } = await readAwemeRow(t, account, req.aweme, { goal: 'live' });

        // The page's own rules; a rule the plan breaks blocks the target.
        const blocked = [];
        if (awemeRow === null) blocked.push(awemeListComplete ? '抖音号不在本账户绑定的抖音号里（get-aweme-list-v2 推直播间）' : '抖音号没有在读到的前几页绑定抖音号里找到（列表没有读完）');
        else {
            const why = liveAwemeIneligibleReason(awemeRow);
            if (why) blocked.push(`抖音号校验失败：${why}`);
        }
        if (facts.inFrozenStarWhiteList) blocked.push('这个账户的直播全域创建页带有「千川星选素材」区块（白名单 inFrozenStarWhiteList），它的字段本工具没有建模，不发页面不会发的请求');

        const name = liveOrderName(Date.now());
        const aigc = req.aigc === 'off' ? false : (awemeRow === null ? null : defaultAigcLive({ authTypes: awemeRow.authTypes, highestAuthType: awemeRow.highestAuthType }));
        const sent = { aigc };
        let body = null;
        if (awemeRow !== null) {
            body = buildUniLiveBody({
                aavid: account.aavid, aweme: { userId: awemeRow.awemeUserInfo.id, nickName: awemeRow.awemeUserInfo.name }, name,
                budgetUnits: req.budget.units, roi: req.roi, schedule: req.schedule, qcpx: QCPX_MODES[req.qcpx], aigc,
                materialTypes: liveMaterialTypes({ authTypes: awemeRow.authTypes, defaultOpenMaterialType: facts.defaultOpenMaterialType }),
            }).body;
        }

        const created = { adId: null, orderId: null };
        pause = pauses ? makePauseAfterCreate({ t, site, account, ctx, execute: opts.execute, kind: 'live', created, idsOf: createdIds, planKey: PLAN_KEY, name }) : null;
        const plans = [{
            id: PLAN_KEY, current: '(not created yet)', desired: name, noChange: false,
            ...(blocked.length ? { blocked } : {}),
            previewDetail: blocked.length ? `blocked: ${blocked.join('; ')}; nothing would be sent` : `would create the plan "${name}"`,
            alsoRequested: expectationsOf(req, sent),
        }];
        const evidence = body === null ? null : evidenceOf();
        // What the result shows of the request is made BEFORE the send: after a write went out nothing here may throw (hideAccount walks the data, it never re-reads JSON text).
        const shown = body === null ? null : hideAccount(body, account.aavid);
        // What a reader of stderr needs BEFORE the create is sent, not after the effects have happened: what the request rests on, and what publishing does to other objects (the
        // page's confirmation this run's --execute stands for).
        if (evidence) ctx.note?.(`note: evidence grade ${evidence.grade} for this request (${evidence.basis}).`);
        if (opts.execute && body !== null && blocked.length === 0) ctx.note?.(`note: ${platformEffects()[0]}`);
        if (pause !== null && body !== null && blocked.length === 0) pause.announce();
        const sendCreate = () => sendWrite(t, site, buildSignedPost(account, PATHS.create, body));
        // Without an adId there is nothing to read: no list request of the 推直播间 plan table has been captured, so no lookup by name.
        const verifyCreate = async () => (created.adId === null ? new Map() : new Map([[PLAN_KEY, await readCreatedPlan(t, account, created.adId)]]));
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'adId', endpointName: 'ad/create', attempts: () => writeAttempts(t),
            describeRequest: () => ({ method: 'POST', path: PATHS.create, query: accountQuery(account), body }),
            preSendCheck: async () => { await readSubmitGates(t, account, { page: 'live', facts }); return null; },
            send: pause === null ? sendCreate : pause.guardSend(sendCreate),
            parse: (data, o) => parseCreateAnswer(data, o, created),
            verify: pause === null ? verifyCreate : pause.verifyAfterPause(verifyCreate),
            readValue: (row) => row.name,
            restorable: false, maxTargets: 1,
        });
        // Only the answer can say this, so only now: a create whose answer named an orderId but no plan the run could identify has no adId to print a way back for.
        if (created.adId === null && (created.orderId !== null || created.orderIdUnreadable === true)) {
            ctx.note?.('note: the answer named an orderId but no plan id the run could read, so there is no way back to print: find the plan in the 推直播间 plan table before pausing or deleting it (this command cannot look it up by name).');
        }
        const paused = pause === null ? null : await pause.finish(outcome);
        return finishWrite({
            site, command: 'plan-create-uni-live', execute: opts.execute, run: paused === null ? outcome : paused.run, ctx,
            extra: {
                plan: { name, aweme: req.aweme, bid: 'custom', budgetYuan: req.budget.yuan, budgetUnits: req.budget.units, roi: req.roi, schedule: req.schedule, qcpx: req.qcpx, aigc: { requested: req.aigc, sent: aigc }, note: req.note },
                created: created.adId === null && created.orderId === null && created.orderIdUnreadable !== true ? null
                    : { adId: created.adId, orderId: created.orderId, ...(created.orderIdUnreadable === true ? { orderIdUnreadable: true } : {}) },
                reads: { accountFacts: facts, submitGates: gates, awemeFound: awemeRow !== null, ...(awemeRow === null ? { awemeListComplete } : {}) },
                evidence, bodyPreview: shown, blocked, platformEffects: platformEffects(),
                wayBack: created.adId === null ? null : {
                    pause: `qianchuan plan-switch --id ${created.adId} --to off`,
                    delete: null,
                    note: 'plan-delete supports product plans only; pause this live plan or manage it in the page',
                },
                ...(paused === null ? {} : paused.extra),
            },
        });
    } finally {
        pause?.close();
        t.close();
    }
}
