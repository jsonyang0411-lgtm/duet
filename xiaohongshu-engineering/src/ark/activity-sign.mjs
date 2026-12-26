// 协议与服务保障 (activityark): signing an activity's agreement, opening the shop's service guarantees a sub-activity asks for, and signing the 大促长周期报名协议. Request builders and the
// judgement of what the platform answered before the write. Pure — no browser, no network.
//
// What each is (page code, activityark; nothing was ever sent by this tool):
//   sign_protocol   POST campaign/sign_protocol {activityId, subActivityId, action: 1}        (transform:true → {activity_id, sub_activity_id, action: 1}; `action` is only ever 1)
//                   the platform's agreement of an activity (国补 supplier agreement, 大促价保 service commitment, 买贵必赔, 超级合拍, 长周期) — a contract commitment; there is NO
//                   un-sign endpoint in the app. Read companion: POST campaign/protocol_info {activity_id, sub_activity_id} → {has_signed, protocol_info: {protocol_content}}.
//   seller_guarantee POST campaign/sub_activity/{id}/seller_guarantee {enableList: [11 | 19 | 23 | 28…]}   (transform:true → {enable_list})
//                   opens SHOP-level services the sub-activity asks for: 正品保障 (11), 运费宝 (19, a per-order service fee), 假一赔四 (23), 假一赔十 (28) — compensation duties and a fee;
//                   the app has no way to close them again (its error guides point at the 售后 pages). GET of the same path lists what is asked ({verify, guarantee_requirements}).
//   delegate sign   POST campaign/delegate/protocal/sign {delegatePlanId}                    (transform:false → camelCase; the platform's spelling "protocal")
//                   the 长周期报名协议: enrolling afterwards puts SKUs into every later 大促 round at the preset price. Read companion: POST …/protocal/sign/check {planId} → {signed}.
//
// The page signs only after the seller scrolled the agreement to its end and ticked it; this tool signs on the explicit command of its caller — the preview and the result say which
// agreement (its digest and length), and nothing is signed on the way to an enrolment (src/commands/activity-enroll.mjs refuses instead and names this command).

import { usageError } from '../errors.mjs';
import { GUARANTEE_NAMES, GUARANTEE_TYPES } from './activity-enroll-common.mjs';
import { toWire } from './wire-case.mjs';

export const PROTOCOL_WRITE_ID = 'activity.protocol.sign';
export const GUARANTEE_WRITE_ID = 'activity.guarantee.open';
export const DELEGATE_PROTOCOL_WRITE_ID = 'activity.delegate.protocol.sign';

export const SIGN_PROTOCOL_PATH = 'edith:/campaign/sign_protocol';
export const DELEGATE_SIGN_PATH = 'edith:/campaign/delegate/protocal/sign';
export const guaranteePath = (subActivityId) => `edith:/campaign/sub_activity/${subActivityId}/seller_guarantee`;

/** The wire bodies, built the way the page builds them and converted the way its request layer converts them. */
export const signProtocolBody = ({ activityId, subActivityId }) => toWire({ activityId, subActivityId, action: 1 });
export const guaranteeBody = (types) => toWire({ enableList: [...types] });
export const delegateSignBody = (planId) => ({ delegatePlanId: planId });

/** `--types 11,19` → [11, 19] (the page's four types, each once, ascending as the page lists them). */
export function parseGuaranteeTypes(text) {
    const parts = (typeof text === 'string' ? text : '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) throw usageError(`--types names the guarantees to open: ${GUARANTEE_TYPES.map((t) => `${t} ${GUARANTEE_NAMES[t]}`).join(' · ')}`);
    const types = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
    if (types.some((t) => !GUARANTEE_TYPES.includes(t))) throw usageError(`--types takes ${GUARANTEE_TYPES.join(', ')} (${GUARANTEE_TYPES.map((t) => GUARANTEE_NAMES[t]).join(' / ')}), got "${String(text).slice(0, 40)}"`);
    if (new Set(types).size !== types.length) throw usageError('--types lists a guarantee twice');
    return [...types].sort((a, b) => a - b);
}

const conflict = (text) => ({ conflict: text });

/**
 * The activity agreement before signing: the sub-activity belongs to the activity named, it carries an agreement, the agreement has a text, and it is not signed yet.
 * @param {object} p  { sub: parseSubActivity, activityId: given or null, info: parseProtocolInfo, or null before protocol_info has been read }
 */
export function judgeProtocolSign({ sub, activityId, info }) {
    if (activityId !== null && sub.activityId !== activityId) return conflict(`sub-activity ${sub.id} belongs to activity ${sub.activityId}, not to --activity-id ${activityId}`);
    if (!sub.hasProtocol) return conflict('这个子活动不带协议（子活动详情里没有 protocol_info）：没有可签的协议');
    if (info === null) return { ok: true, needInfo: true };      // the checks that need no second read are done: the caller reads protocol_info next
    if (info.contentLength === 0) return conflict('平台答的协议文本是空的：不签一份读不到内容的协议');
    if (info.hasSigned) return { atDesired: true };
    return { ok: true };
}

/**
 * The guarantees against what was asked (`wanted`, types): each must be one the sub-activity shows (value ≠ 0); every guarantee the platform marks as MUST be opened and is not yet
 * opened has to be among the asked ones (the page's button stays disabled until it is ticked); all asked ones already open → nothing to do. The list that goes in the request is the
 * page's: every shown guarantee that is ticked — those already open (pre-ticked and locked on the page) and those asked for — ascending.
 */
export function judgeGuaranteeOpen({ guarantee, wanted }) {
    const byType = new Map(guarantee.requirements.map((r) => [r.type, r]));
    for (const t of wanted) {
        const r = byType.get(t);
        if (!r) return conflict(`这个子活动没有向你要 ${t} ${GUARANTEE_NAMES[t]}（平台没有列出它）：页面不会给你开它`);
        if (!r.shown) return conflict(`${t} ${GUARANTEE_NAMES[t]} 在这个子活动里是「不展示」（value 0）：页面不会给你开它`);
    }
    const openNow = guarantee.requirements.filter((r) => r.shown && r.upToStandard).map((r) => r.type);
    const toOpen = wanted.filter((t) => !byType.get(t).upToStandard);
    if (!toOpen.length) return { atDesired: true, openNow };      // nothing asked for is left to open: nothing is sent, whatever else the sub-activity asks for
    const musts = guarantee.requirements.filter((r) => r.required && !r.upToStandard).map((r) => r.type);
    const missing = musts.filter((t) => !wanted.includes(t));
    if (missing.length) return conflict(`平台要求必须同时开通 ${missing.map((t) => `${t} ${GUARANTEE_NAMES[t]}`).join('、')}（页面里它没勾上，「立即报名」按钮就置灰）：把它们也放进 --types`);
    const enableList = [...new Set([...openNow, ...wanted])].sort((a, b) => a - b);
    return { ok: true, toOpen, enableList, openNow };
}

/** The platform's per-type failure rows of the POST (`data.result`: [{type, success, message}]) for the asked types, in its words; null when it names none. */
export function guaranteeRefusal(data, wanted) {
    const rows = data?.result;
    if (!Array.isArray(rows)) return null;
    const bad = rows.filter((r) => r && typeof r === 'object' && wanted.includes(r.type) && r.success === false);
    if (!bad.length) return null;
    return bad.map((r) => `${r.type} ${GUARANTEE_NAMES[r.type] ?? ''}: ${typeof r.message === 'string' && r.message ? r.message : '(no message)'}`).join('; ');
}

/** The delegate plan's agreement before signing. `plan` is the plan row (planFromAnswer, not null), `check` protocolRow. */
export function judgeDelegateSign({ plan, check }) {
    if (plan.requireProtocol === false) return conflict('这个长周期计划不要求签协议（requireProtocol 为 false）：没有可签的协议');
    if (typeof plan.requireProtocol !== 'boolean') return conflict('计划详情没有答 requireProtocol：不知道它要不要协议，不凭猜测发送');
    if (check.signed) return { atDesired: true };
    return { ok: true };
}
