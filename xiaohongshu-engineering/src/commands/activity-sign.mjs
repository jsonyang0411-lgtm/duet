// `activity-sign`: sign an activity's agreement, open the service guarantees a sub-activity asks for, or sign the 大促长周期报名 agreement (src/ark/activity-sign.mjs).
//
// Write, MONEY — and NOT undoable: the platform has no un-sign. Signing an activity agreement is a contract commitment (大促价保: price-protection service and automatic refund of
// price differences; 买贵必赔: compensation for over-priced orders; 国补 / 超级合拍 / 长周期: their own terms); opening a guarantee takes on compensation duties and — 运费宝 — a
// per-order service fee, and the application offers no way to close it. Each preview says which; `--execute` is the caller's signature.
//
// Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the state is read first (the sub-activity or plan exists and is the one named; an agreement
// that is already signed / a guarantee already open → NO_CHANGE_NEEDED, nothing sent; the guarantee list the platform asks for), ONE request is sent, and the state is read again: the
// agreement must read as signed / the guarantees as opened. The agreement's text is not printed — its length and a digest say which one. `--check` reads and says, sending nothing.
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { EXIT, usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { ACTIVITY_APP, GUARANTEE_NAMES, GUARANTEE_TYPES, checkId, checkPlanNumber, dialogOfAnswer, fenToYuan, parseGuarantee, parseProtocolInfo, parseSubActivity } from '../ark/activity-enroll-common.mjs';
import { PROTOCOL_INFO_PATH, subActivityPath } from '../ark/activity-enroll.mjs';
import { PLAN_PATHS, planDetailBody, planFromAnswer, protocolCheckBody, protocolRow } from '../ark/activity-plans.mjs';
import {
    DELEGATE_PROTOCOL_WRITE_ID, DELEGATE_SIGN_PATH, GUARANTEE_WRITE_ID, PROTOCOL_WRITE_ID, SIGN_PROTOCOL_PATH, delegateSignBody, guaranteeBody, guaranteePath, guaranteeRefusal,
    judgeDelegateSign, judgeGuaranteeOpen, judgeProtocolSign, parseGuaranteeTypes, signProtocolBody,
} from '../ark/activity-sign.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readRun } from './activity-read-run.mjs';
import { previewOf, runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs). */
export const WRITE_IDS = [PROTOCOL_WRITE_ID, GUARANTEE_WRITE_ID, DELEGATE_PROTOCOL_WRITE_ID];

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    what: { type: 'string' }, 'activity-id': { type: 'string' }, 'sub-activity-id': { type: 'string' }, 'plan-id': { type: 'string' }, types: { type: 'string' },
    check: { type: 'boolean' }, execute: { type: 'boolean' },
};

const WHATS = ['protocol', 'guarantee', 'delegate-protocol'];

export const help = `xhs activity-sign — sign an activity agreement, open service guarantees, or sign the 长周期报名 agreement (write: money, NOT undoable; preview unless --execute)

  --what protocol           sign the agreement of a sub-activity (POST campaign/sign_protocol): --activity-id and --sub-activity-id
  --what guarantee          open the shop services a sub-activity asks for (POST …/seller_guarantee): --sub-activity-id and --types ${GUARANTEE_TYPES.map((t) => `${t}=${GUARANTEE_NAMES[t]}`).join(' ')}
  --what delegate-protocol  sign the 大促长周期报名 agreement of a plan (POST campaign/delegate/protocal/sign): --plan-id
  --activity-id <id>        (protocol) the activity — checked against the sub-activity's
  --sub-activity-id <id>    the sub-activity ("xhs activity --activity-id …" lists them)
  --types <list>            (guarantee) comma-separated guarantee types to open, e.g. 11,23
  --plan-id <n>             (delegate-protocol) the plan number ("xhs activity-todos" lists the recommended plans)
  --check                   read the state and say what an execution would do, sending nothing
  --execute                 read the state, send ONE request, read it again
${WRITE_PAGE_HELP}
What each does — read it before --execute: an activity agreement is a contract commitment (大促价保: price-protection service and automatic refund of price differences; 买贵必赔:
compensation for over-priced orders; 国补 / 超级合拍 / 长周期: their own terms) and the application has NO un-sign. A guarantee is a shop-level service with compensation duties
(正品保障, 假一赔四, 假一赔十) or a per-order fee (运费宝); this application has no way to close one. The agreement's text is not printed (its length and digest are).
Already signed / already open → NO_CHANGE_NEEDED and nothing is sent. The page's "continue anyway" flags are never sent.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const EFFECTS = Object.freeze({
    protocol: {
        commits: '签署这个子活动的协议：合同承诺（大促价保＝为活动商品提供价保服务、为非活动商品自动退差；买贵必赔＝价高订单的赔付责任；国补、超级合拍、长周期各有条款）',
        money: '签署本身不动钱；之后按协议的赔付 / 退差 / 让利条款执行',
        undo: '不可撤销：应用里没有取消签署的接口',
    },
    guarantee: {
        commits: '开通店铺级服务：正品保障 / 假一赔四 / 假一赔十是赔付责任，运费宝每单收服务费',
        money: '运费宝按单收取服务费（读到的每单价格见结果的 guarantee.feeFen，分）；其余是赔付责任，页面没有写金额上限',
        undo: '不可撤销：本应用没有关闭入口（错误提示指向千帆「售后」里各自的页面）',
    },
    'delegate-protocol': {
        commits: '签署《长周期报名协议》：此后报名的 SKU 会按预设价自动参加之后的每一场大促',
        money: '签署本身不动钱；之后每一场大促按预设价（或准入门槛价）让利',
        undo: '不可撤销：没有取消签署的接口（已托管的商品可以撤销托管：activity-delegate --action withdraw）',
    },
});

const sub = async (read, subActivityId) => parseSubActivity((await read(subActivityPath(subActivityId))).data, subActivityId);
const stateOf = (info) => ({ signed: info.hasSigned, contentLength: info.contentLength, contentDigest: info.contentDigest, signTime: info.signTime });

export async function run(opts, ctx) {
    const what = opts.what;
    if (!WHATS.includes(what)) throw usageError(`--what must be one of ${WHATS.join(', ')} (got ${JSON.stringify(what ?? null)})`);
    if (opts.check && opts.execute) throw usageError('give --check (read and say) or --execute (send), not both');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const read = (t, timeoutMs) => (path, spec = {}, ropts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: ACTIVITY_APP, ...ropts });

    // ── one agreement of a sub-activity ──
    if (what === 'protocol') {
        const activityId = checkId(opts['activity-id'], 'activity-id');
        const subActivityId = checkId(opts['sub-activity-id'], 'sub-activity-id');
        if (opts.types !== undefined || opts['plan-id'] !== undefined) throw usageError('--what protocol takes --activity-id and --sub-activity-id only');
        const infoOf = async (r, activity) => parseProtocolInfo((await r(PROTOCOL_INFO_PATH, { body: { activity_id: activity, sub_activity_id: subActivityId } })).data);
        const judge = async (r) => {
            const s = await sub(r, subActivityId);
            let j = judgeProtocolSign({ sub: s, activityId, info: null });
            if (j.conflict) return { ...j, sub: s };
            const info = await infoOf(r, s.activityId);
            j = judgeProtocolSign({ sub: s, activityId, info });
            return { ...j, sub: s, info };
        };
        const target = { kind: 'activity-protocol', id: subActivityId, request: req(site, SIGN_PROTOCOL_PATH, { body: signProtocolBody({ activityId, subActivityId }) }), requested: { signed: true }, unverifiable: [] };
        if (opts.check) {
            return readRun(opts, ctx, async ({ t, timeoutMs }) => {
                const j = await judge(read(t, timeoutMs));
                const verdict = j.conflict ? 'STATE_CONFLICT' : j.atDesired ? 'NO_CHANGE_NEEDED' : 'WOULD_SEND';
                return {
                    result: {
                        site: site.id, object: 'activity-sign', what, mode: 'check', executed: false, write: { id: PROTOCOL_WRITE_ID }, activityId, subActivityId, verdict, conflict: j.conflict ?? null,
                        subActivity: { type: j.sub.activityType, hasProtocol: j.sub.hasProtocol, name: j.sub.name }, protocol: j.info ? stateOf(j.info) : null,
                        request: j.conflict || j.atDesired ? null : previewOf(target), effects: EFFECTS.protocol, note: 'nothing was sent (--check reads only)',
                    },
                    exitCode: j.conflict ? EXIT.FAILURE : EXIT.OK,
                };
            });
        }
        return runWriteCommand(opts, ctx, {
            site, write: PROTOCOL_WRITE_ID, app: ACTIVITY_APP, targets: [target],
            header: { object: 'activity-sign', what, activityId, subActivityId, effects: EFFECTS.protocol },
            announce: 'sub-activity read, protocol_info read, ONE sign_protocol, protocol_info read',
            previewNote: 'nothing was sent and nothing was read. Signing is a contract commitment with no un-sign: read the agreement first (the sub-activity\'s protocol_info), then --execute.',
            undo: () => null,
            recheck: () => `xhs activity-sign --what protocol --activity-id ${activityId} --sub-activity-id ${subActivityId} --check   (reads whether the agreement is signed)`,
            settle: { attempts: 3, delayMs: 2000 },
            hooks: ({ read: r }) => ({
                failure: (tg, answer) => dialogOfAnswer(answer.env.json),
                readBefore: async () => judge(r),
                atDesired: (tg, before) => Boolean(before.atDesired),
                conflict: (tg, before) => before.conflict ?? null,
                readAfter: async () => {
                    const info = await infoOf(r, activityId);
                    return { id: subActivityId, observed: { signed: info.hasSigned }, info: stateOf(info) };
                },
                report: (tg, before, after) => ({ protocol: { before: before.info ? { signed: before.info.hasSigned } : null, after: after?.info ? { signed: after.info.signed } : null, contentDigest: before.info?.contentDigest ?? null } }),
            }),
        });
    }

    // ── the shop's service guarantees ──
    if (what === 'guarantee') {
        const subActivityId = checkId(opts['sub-activity-id'], 'sub-activity-id');
        if (opts['activity-id'] !== undefined || opts['plan-id'] !== undefined) throw usageError('--what guarantee takes --sub-activity-id and --types only');
        const wanted = parseGuaranteeTypes(opts.types);
        const guaranteeOf = async (r) => parseGuarantee((await r(guaranteePath(subActivityId))).data);
        const judge = async (r) => {
            const s = await sub(r, subActivityId);
            const g = await guaranteeOf(r);
            return { ...judgeGuaranteeOpen({ guarantee: g, wanted }), sub: s, guarantee: g };
        };
        const target = { kind: 'activity-guarantee', id: subActivityId, request: req(site, guaranteePath(subActivityId), { method: 'POST', body: guaranteeBody(wanted) }), requested: Object.fromEntries(wanted.map((t) => [`type${t}`, true])), unverifiable: [] };
        const view = (g) => g.requirements.map((x) => ({ type: x.type, name: x.name, value: x.value, shown: x.shown, required: x.required, upToStandard: x.upToStandard, ...(x.feeFen !== null ? { feeFen: x.feeFen, feeYuan: fenToYuan(x.feeFen) } : {}) }));
        if (opts.check) {
            return readRun(opts, ctx, async ({ t, timeoutMs }) => {
                const j = await judge(read(t, timeoutMs));
                const verdict = j.conflict ? 'STATE_CONFLICT' : j.atDesired ? 'NO_CHANGE_NEEDED' : 'WOULD_SEND';
                return {
                    result: {
                        site: site.id, object: 'activity-sign', what, mode: 'check', executed: false, write: { id: GUARANTEE_WRITE_ID }, subActivityId, types: wanted, verdict, conflict: j.conflict ?? null,
                        verify: j.guarantee.verify, guarantee: view(j.guarantee), guaranteeDesc: j.guarantee.desc,
                        request: j.ok ? previewOf({ request: req(site, guaranteePath(subActivityId), { method: 'POST', body: guaranteeBody(j.enableList) }) }) : null,
                        units: { feeFen: '分/单（运费宝的预估服务费，页面除以 100 显示为元/单）' }, effects: EFFECTS.guarantee, note: 'nothing was sent (--check reads only)',
                    },
                    exitCode: j.conflict ? EXIT.FAILURE : EXIT.OK,
                };
            });
        }
        return runWriteCommand(opts, ctx, {
            site, write: GUARANTEE_WRITE_ID, app: ACTIVITY_APP, targets: [target],
            header: { object: 'activity-sign', what, subActivityId, types: wanted, effects: EFFECTS.guarantee, units: { feeFen: '分/单（运费宝）' } },
            announce: 'sub-activity read, seller_guarantee read, ONE seller_guarantee POST, seller_guarantee read',
            previewNote: 'nothing was sent and nothing was read. With --execute the guarantee list is read first: the request carries the page\'s list (the ones already open plus the asked ones, ascending).',
            undo: () => null,
            recheck: () => `xhs activity-sign --what guarantee --sub-activity-id ${subActivityId} --types ${wanted.join(',')} --check   (reads which guarantees are open)`,
            settle: { attempts: 3, delayMs: 2000 },
            hooks: ({ read: r }) => ({
                failure: (tg, answer) => dialogOfAnswer(answer.env.json),
                readBefore: async (tg) => {
                    const j = await judge(r);
                    if (j.ok) tg.request = req(site, guaranteePath(subActivityId), { method: 'POST', body: guaranteeBody(j.enableList) });
                    return j;
                },
                atDesired: (tg, before) => Boolean(before.atDesired),
                conflict: (tg, before) => before.conflict ?? null,
                refusal: (tg, answer) => guaranteeRefusal(answer.data, wanted),
                readAfter: async () => {
                    const g = await guaranteeOf(r);
                    const observed = {};
                    for (const t of wanted) observed[`type${t}`] = g.requirements.find((x) => x.type === t)?.upToStandard ?? false;
                    return { id: subActivityId, observed, info: { guarantee: view(g) } };
                },
                report: (tg, before, after) => ({ guarantee: { before: view(before.guarantee).filter((x) => wanted.includes(x.type)).map(({ type, upToStandard }) => ({ type, upToStandard })), after: after?.info?.guarantee?.filter((x) => wanted.includes(x.type)).map(({ type, upToStandard }) => ({ type, upToStandard })) ?? null } }),
            }),
        });
    }

    // ── the 大促长周期报名 agreement ──
    const planId = checkPlanNumber(opts['plan-id']);
    if (opts['activity-id'] !== undefined || opts['sub-activity-id'] !== undefined || opts.types !== undefined) throw usageError('--what delegate-protocol takes --plan-id only');
    const planOf = async (r) => {
        const plan = planFromAnswer((await r(PLAN_PATHS.planDetail, { body: planDetailBody(planId) })).env.json, planId);
        return plan;
    };
    const checkOf = async (r) => protocolRow((await r(PLAN_PATHS.protocolCheck, { body: protocolCheckBody(planId) })).data);
    const judge = async (r) => {
        const plan = await planOf(r);
        if (plan === null) return { conflict: `the platform has no 长周期计划 ${planId} (data: null)`, plan: null };
        if (plan.canEnroll !== true) return { conflict: `这个计划你现在不能报名（canEnroll 不是 true：页面会弹出要求抽屉）：不签协议`, plan };
        const check = await checkOf(r);
        return { ...judgeDelegateSign({ plan, check }), plan, check };
    };
    const target = { kind: 'delegate-protocol', id: String(planId), request: req(site, DELEGATE_SIGN_PATH, { body: delegateSignBody(planId) }), requested: { signed: true }, unverifiable: [] };
    if (opts.check) {
        return readRun(opts, ctx, async ({ t, timeoutMs }) => {
            const j = await judge(read(t, timeoutMs));
            const verdict = j.conflict ? 'STATE_CONFLICT' : j.atDesired ? 'NO_CHANGE_NEEDED' : 'WOULD_SEND';
            return {
                result: {
                    site: site.id, object: 'activity-sign', what, mode: 'check', executed: false, write: { id: DELEGATE_PROTOCOL_WRITE_ID }, planId, verdict, conflict: j.conflict ?? null,
                    plan: j.plan ? { planState: j.plan.planState ?? null, canEnroll: j.plan.canEnroll ?? null, requireProtocol: j.plan.requireProtocol ?? null } : null,
                    protocol: j.check ? { signed: j.check.signed } : null, request: j.ok ? previewOf(target) : null, effects: EFFECTS['delegate-protocol'], note: 'nothing was sent (--check reads only)',
                },
                exitCode: j.conflict ? EXIT.FAILURE : EXIT.OK,
            };
        });
    }
    return runWriteCommand(opts, ctx, {
        site, write: DELEGATE_PROTOCOL_WRITE_ID, app: ACTIVITY_APP, targets: [target],
        header: { object: 'activity-sign', what, planId, effects: EFFECTS['delegate-protocol'] },
        announce: 'plan detail read, protocol check read, ONE protocal/sign, protocol check read',
        previewNote: 'nothing was sent and nothing was read. Signing the 长周期报名协议 has no un-sign; enrolling afterwards puts SKUs into every later 大促 round (activity-delegate).',
        undo: () => null,
        recheck: () => `xhs activity-sign --what delegate-protocol --plan-id ${planId} --check   (reads whether the agreement is signed)`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read: r }) => ({
            failure: (tg, answer) => dialogOfAnswer(answer.env.json),
            readBefore: async () => judge(r),
            atDesired: (tg, before) => Boolean(before.atDesired),
            conflict: (tg, before) => before.conflict ?? null,
            readAfter: async () => {
                const c = await checkOf(r);
                return { id: String(planId), observed: { signed: c.signed }, info: { signed: c.signed } };
            },
            report: (tg, before, after) => ({ protocol: { before: before.check ? { signed: before.check.signed } : null, after: after?.info ? { signed: after.info.signed } : null } }),
        }),
    });
}
