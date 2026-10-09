// `buyin plan-targeting-edit`: EDIT a delivering 定向计划 — its commission, end time and apply settings, as the page's 「编辑定向计划」 modal does (WRITE: a preview unless --execute).
// Function BY-03.07 (the single-plan edit of editOrienPlan). A MODIFY: nothing is created or deleted, no creator is added, invited or contacted; the creators already bound to the plan get the
// plan's new terms (the page: 下调佣金率生效时间为次日0点 — a commission DECREASE takes effect at 00:00 of the next day; an increase, an end time and the apply settings are the platform's to apply).
//
// The page function: the 定向计划 page (/dashboard/activity/orientation-plan), a delivering plan's row action 编辑 — a modal with 佣金率 (a whole number, 0 to the product's own upper limit, 80 when none is
// known), 合作结束时间 (a date picker with 长期有效), 申请方式 (公开申请 / 不支持申请; disabled for a shop the shopab answer does not entitle), and for a public plan 申请门槛 (无限制 / 设置报名门槛 with the
// 达人等级 ≥LV3 … ≥LV6) and 审核方式 (免审核 / 需要审核); the platform function is editOrienPlan (POST /api/orien/v2/editOrienPlan). The modal submits ONE body with every field, the ones the operator
// did not touch with their current values:
// CITE 2337_7240507192.js @138117 onOk:()=>{var o;z.validateFields().then((o=(0,e._)(function*(o){var a={plan_id:null==u?void 0:u.plan_id,cos_ratio:null==o?void 0:o.cos_ratio,end_time:(null==o?void 0:o.end_time)?c()(null==o?void 0:o.end_time).format(g.i$):"",apply_type:Number(null==o?void 0:o.apply_type),restricted_type:Number(null=
// and answers 提交成功 for code 0 and shows the platform's own words for code 40005:
// CITE 2337_7240507192.js @137235 V=(0,l.useCallback)(o=>{S(o).then(o=>{0===Number(null==o?void 0:o.code)&&(b.ZP.success("\u63D0\u4EA4\u6210\u529F"),I(!1),Y({page:1,page_size:10})),40005===Number(null==o?void 0:o.code)&&b.ZP.error(null==o?void 0:o.msg)})},[S,Y,I]),q=(0,l.useCallback)(()=>{I(!1)},[I]);return(0,l.useEffect)(()=>{M()},
// The request this command builds (evidence grade B, the page's own code; NEVER seen on the wire): JSON { plan_id, cos_ratio, end_time, apply_type, restricted_type, author_level, audit_type } —
// cos_ratio a number, end_time "YYYY/MM/DD HH:mm:ss" (Beijing time), the codes the list shows (apply_type 1 不支持申请 / 2 公开申请, restricted_type 1 无限制 / 2 有门槛, author_level 4 to 7 for ≥LV3 to ≥LV6, audit_type 1 免审核 /
// 2 需要审核). A field nobody asked to change keeps the plan's own value (a number, or null where the list shows none). (Where the page's form leaves out a control it does not show, JavaScript's Number(undefined) writes
// null; this command sends the plan's own value instead, which is what "unchanged" means, and the read-back reports any field that still moved.)
//
// THE PAGE'S OWN RULES, mirrored as blocks (each cited):
//   - the end time must be at least a day away — the modal refuses to save a plan that ends sooner (「结束时间必须大于次日零点」), an unchanged end time included — and the picker offers nothing beyond three years:
// CITE 2337_7240507192.js @138553 .add(1,"day").isAfter(o.end_time)){b.ZP.error("\u7ED3\u675F\u65F6\u95F4\u5FC5\u987B\u5927\u4E8E\u6B21\u65E5\u96F6\u70B9");return}if(2===Number(null==o?void 0:o.apply_type)){if(2===Number(null==o?void 
// CITE 2337_7240507192.js @140690 disabledDate:o=>o&&!(o>=c()().endOf("day")&&o<=c()().add(3,"year").endOf("day"))})}),(0,i.jsx)(m.Z.Item,{name:"apply_type",label:(0,i.jsxs)(i.Fragment,{children:[(0,i.jsx)("span",{className:"promotion
//   - a public plan with a threshold needs a 达人等级 of ≥LV3 or higher (「请先选择达人等级」); and before a plan is saved as PUBLIC the modal asks checkPromotion with the new commission and is_public 1: an answer
//     with hint true REFUSES (the modal shows hint_message and does not save), one with pop true asks the operator to confirm that this plan replaces the product's other public plan (here: --replace-public):
// CITE 2337_7240507192.js @138682 if(2===Number(null==o?void 0:o.apply_type)){if(2===Number(null==o?void 0:o.restricted_type)&&4>Number(null==o?void 0:o.author_level)){b.ZP.error("\u8BF7\u5148\u9009\u62E9\u8FBE\u4EBA\u7B49\u7EA7");return}var r={product_id:null==u?void 0:u.product_id,promotion_id:null==u?void 0:u.promotion_id,plan_id
// CITE 2337_7240507192.js @148147 952055:function(o,a,r){"use strict";r.d(a,{r:function(){return i}});var e=r("110448"),t=r("269555"),n=r("722169"),i=o=>{var{promotionInfo:a,clickOK:r,clickCancel:i}=o;return new Promise(o=>{e.buyin_api_serviceClient.api_ladder_checkPromotion(a).then(a=>{var{pop:e,hint:l=!1,hint_message:d=""}=a.data;
//   - the 申请方式 control is disabled unless the shop is entitled (shopab: data.hit_open_apply true — a captured answer), and the other controls exist only for a public plan:
// CITE 2337_7240507192.js @141273 disabled:!o,value:null==u?void 0:u.apply_type,children:[(0,i.jsx)(p.ZP,{value:2,children:"\u516C\u5F00\u7533\u8BF7"}),(0,i.jsx)(p.ZP,{value:1,children:"\u4E0D\u652F\u6301\u7533\u8BF7"})]})}),D?(0,i.jsxs)(i.Fragment,{chil
// CITE 2337_7240507192.js @147620 hit_open_apply})})(),updateNewPromotionSettingDrawer(a){o.setState({editPromotionVisible:!!a})},updateNewPromotionCopyDrawer(a){o.setState({copyPromotionVisible
//   - the row offers 编辑 only for a plan that is delivering and not waiting to stop, not for one a 鹊桥 activity made (grayed out), and not for one migrated to the new version; a plan a flash-sale activity made
//     asks for a confirmation first (「该定向计划由秒杀活动创建，变更后将会影响参与秒杀活动的达人佣金，请谨慎操作」: here --flash-sale-confirmed):
// CITE 2337_7240507192.js @131264 case 5:yield(null==a?void 0:a.plan_source)!==y.PL.FlashSaleActivityCreate||new Promise(o=>s.ZP.warning({title:(0,i.jsxs)("span",{children:[(0,i.jsx)(m.ZP.WarningIcon,{style:{color:"#c21",marginRight:8,verticalAlign:"-2px"},svgProps:{style:{width:22,height:22}}}),"\u786E\u8BA4\u7F16\u8F91\u5B9A\u5411
//   - the commission is at most the product's own limit (api_promotion_get_product_cos_ratio_limit: self_manage_max / category_max, 80 when none): this command checks the page's 80 and lets the platform
//     apply the product's limit and say so (its code 40005 and words come back as they are):
// CITE 2337_7240507192.js @137836 self_manage_max)||80,l=(null==n?void 0:null===(e=n[u.product_id])||void 0===e?void 0:e.category_max)||80;O((0,j.i)({category_max:l,self_manage_max:i})||80),z.setFieldsValue((0,t._)({},u))})},[u,u.prod
// A commission change that is waiting (the list's new_cos_ratio) would be undone by a save that resends the current commission, so a plan that has one is blocked unless --cos-ratio is given.
// --from is the approved baseline: the current values of the fields being changed, as the preview printed them (currentValue); the plan must still read exactly that — at the first read and again right
// before the write — or nothing is sent (STATE_CONFLICT). A narrowing check, not a lock.
//
// THE READ-BACK is the plan list (plan-lists.mjs), by plan_id: the fields asked for must read as requested — the commission as the one the plan will carry (a waiting new_cos_ratio when there is one, else
// cos_ratio: a decrease shows as waiting until 00:00 of the next day) — and the fields nobody asked to change must not have moved (a moved one is CHANGED_WITH_SIDE_EFFECT). Nothing can be written back with
// one value, so there is no restore agreement: `previous` in the result holds what the plan read before; run the command again with those values.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or a capture shows; real execution NOT authorized; never executed on a real object; the request has
// never been seen on the wire, and the plan list's rows and the checkPromotion answer have never been seen on a non-empty answer.

import { usageError } from '../../errors.mjs';
import { OUTCOME_HELP, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, parseIdList, transportNote, withBlocks } from './coop-common.mjs';
import {
    LIST_HELP, LONG_TERM_END, MAGPIE, PLAN_SOURCE, commonBlocks, describePlan, editRequest, maxPagesOption, readOpenApply, readPublicCheck, runTargeting, stateWord,
} from './plan-targeting-common.mjs';
import { readPlanStates, TARGETING_LIST } from './plan-lists.mjs';
import { commissionOf } from './plan-exclusive-create.mjs';
import { beijingWallMs } from './plan-targeting-end-time.mjs';

const APPLY = Object.freeze({ None: 1, Can: 2 });
const RESTRICT = Object.freeze({ None: 1, Has: 2 });
const AUDIT = Object.freeze({ free: 1, need: 2 });
/** The 达人等级 codes the modal offers for a threshold: ≥LV3 to ≥LV6. */
const LEVEL_MIN = 4;
const LEVEL_MAX = 7;
const DAY_MS = 24 * 3600e3;
const BEIJING_MS = 8 * 3600e3;
export const COS_MAX = 80;
/** What the list shows where a plan has no commission change waiting (and no value the plan could be written back to). */
const NO_PENDING = -1;
/**
 * The status note of this command: its request is the modal's own body EXCEPT in the controls the modal does not show. There the modal has no form value, so `Number(undefined)` makes the body
 * carry null; this command sends the plan's own value instead (what "unchanged" means), so for those fields the request is not what the page builds — and what the page really sends there
 * has not been captured.
 */
export const STATUS_NOTE = transportNote(', EXCEPT for the controls the modal does not show (for a plan that is not open to public application: restricted_type, author_level and audit_type; for a public plan '
    + 'without a threshold: author_level): the page sends null for them (Number(undefined)) and this command sends the plan\'s own value, so for those fields the request is NOT what the page builds, and '
    + 'what the page really sends there has not been captured');

export const options = {
    id: { type: 'string' }, from: { type: 'string' }, 'cos-ratio': { type: 'string' }, 'end-time': { type: 'string' }, 'long-term': { type: 'boolean' }, apply: { type: 'string' }, restrict: { type: 'string' },
    'author-level': { type: 'string' }, audit: { type: 'string' }, 'replace-public': { type: 'boolean' }, 'flash-sale-confirmed': { type: 'boolean' }, 'max-pages': { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin plan-targeting-edit — EDIT a delivering 定向计划: commission, end time, apply settings (WRITE: a preview unless --execute)

  --id <plan id>       the plan (plan_id, as "buyin plan-targeting-list" lists it): ONE plan a run, like the page's modal
  --cos-ratio <n>      the new commission, a whole number 0 to ${COS_MAX} (the platform applies the product's own upper limit and says so); a decrease takes effect at 00:00 of the next day (the page says so)
  --end-time <t>       the new end time, Beijing time, "YYYY/MM/DD HH:mm:ss": at least a day from now and at most three years (the modal's own rules)
  --long-term          长期有效: the page's fixed end ${LONG_TERM_END} (instead of --end-time)
  --apply public|none  申请方式: 公开申请 or 不支持申请 (the modal disables it for a shop without the entitlement; this command reads the same answer)
  --restrict none|threshold   申请门槛 of a public plan: 无限制, or 设置报名门槛 (then --author-level)
  --author-level <n>   with a threshold: the 达人等级, 3 to 6 (≥LV3 … ≥LV6; the page sends codes 4 to 7)
  --audit free|need    审核方式 of a public plan: 免审核 (creators' applications are approved automatically: the page says to combine it with a threshold) or 需要审核
  --from <text>        the current values you approved, as the preview printed them (its currentValue, e.g. "cos_ratio=23 end_time=2027/06/30 12:00:00": only the fields you change, in that order); a plan that no
                       longer reads exactly that is not written (STATE_CONFLICT), checked again right before the write
  --replace-public     allow making this plan public although the product has another public plan: that one stops being public (the page asks the same)
  --flash-sale-confirmed   you confirm the edit of a plan a flash-sale activity made (the page asks: it changes the commission of the creators in that activity)
${LIST_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row's 编辑 of the 定向计划 page (the modal 编辑定向计划); platform function editOrienPlan with the whole form. What it changes: the plan's commission, end time and apply settings — the
ones given; every other field is sent with the plan's own value. It creates and deletes nothing and adds or contacts no creator; the creators already bound to the plan get the new terms. Only a plan that
is delivering (not waiting to stop) is edited; a plan a 鹊桥 activity made, one migrated to the new version (migrate_status not 2) and one whose end time is less than a day away (the page refuses to save it:
extend it with --end-time) are blocked, and so is one with a commission change waiting unless you give --cos-ratio. Making a plan public asks the page's own question first and blocks until you add
--replace-public where another plan would be replaced; its answer can also REFUSE (hint). The read-back checks the fields asked for (a commission decrease that shows as waiting counts) and that the
others did not move. No restore agreement: "previous" in the result holds what the plan read before.
Not verified: the request on the wire (the modal's own body is used, with the plan's values where the page would send nothing), the real answer (code 0 success, code 40005 a refusal with words), the plan
list's rows, the checkPromotion and shopab answers beyond the captured shopab, and how a waiting commission shows in the list.
${STATUS_NOTE}
${OUTCOME_HELP}`;

/** The picker's ceiling: the end of the Beijing day three years from now, as an instant. */
export function latestEnd(nowMs) {
    const wall = new Date(nowMs + BEIJING_MS);
    wall.setUTCFullYear(wall.getUTCFullYear() + 3);
    return Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), 23, 59, 59, 999) - BEIJING_MS;
}

/** The instant a "YYYY/MM/DD HH:mm:ss" Beijing wall-clock text names, or null when it is not that form. */
export function instantOf(text) {
    try {
        return beijingWallMs(text, 'end time') - BEIJING_MS;
    } catch {
        return null;
    }
}

/** --end-time, checked against the modal's rules (at least a day away, at most three years) before anything is made; 长期有效 is always allowed. */
export function editEndTime(text, nowMs, where) {
    if (text === LONG_TERM_END) return text;
    const at = beijingWallMs(text, where) - BEIJING_MS;
    if (at < nowMs + DAY_MS) throw usageError(`${where}: "${text}" is less than a day from now: the page refuses to save a plan that ends sooner (「结束时间必须大于次日零点」)`);
    if (at > latestEnd(nowMs)) throw usageError(`${where}: "${text}" is more than three years away: the page's date picker offers nothing beyond the end of that day (use --long-term for 长期有效)`);
    return text;
}

const word = (opts, name, allowed) => {
    const v = opts[name];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !Object.hasOwn(allowed, v)) throw usageError(`--${name} must be ${Object.keys(allowed).join(' or ')} (got "${String(v).slice(0, 40)}")`);
    return allowed[v];
};

/** The commission a plan will carry: the one waiting to apply (a decrease shows as waiting until 00:00 of the next day), else the current one. */
export const effectiveCos = (s) => (s.newCosRatio !== null && s.newCosRatio !== NO_PENDING ? s.newCosRatio : s.cosRatio);

const FIELDS = Object.freeze({
    cos: 'cos_ratio', endTime: 'end_time', applyType: 'apply_type', restrictedType: 'restricted_type', authorLevel: 'author_level', auditType: 'audit_type',
});
const textOf = (values, fields) => fields.map((f) => `${FIELDS[f]}=${values[f] ?? 'absent'}`).join(' ');

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const nowMs = (ctx.now ?? Date.now)();
    const ids = parseIdList(opts.id ?? '', { name: 'id', max: 1 });
    const cosWanted = opts['cos-ratio'] === undefined ? undefined : commissionOf(opts['cos-ratio'], '--cos-ratio');
    if (opts['end-time'] !== undefined && opts['long-term'] === true) throw usageError('give --end-time or --long-term, not both');
    const endWanted = opts['long-term'] === true ? LONG_TERM_END : opts['end-time'] === undefined ? undefined : editEndTime(opts['end-time'], nowMs, '--end-time');
    const applyWanted = word(opts, 'apply', { public: APPLY.Can, none: APPLY.None });
    const restrictWanted = word(opts, 'restrict', { none: RESTRICT.None, threshold: RESTRICT.Has });
    const auditWanted = word(opts, 'audit', AUDIT);
    let levelWanted;
    if (opts['author-level'] !== undefined) {
        const t = typeof opts['author-level'] === 'string' ? opts['author-level'].trim() : '';
        if (!/^[3-6]$/.test(t)) throw usageError(`--author-level must be 3, 4, 5 or 6 (got "${String(opts['author-level']).slice(0, 40)}")`);
        levelWanted = Number(t) + 1; // ≥LV3 is code 4 … ≥LV6 is code 7
    }
    if ([cosWanted, endWanted, applyWanted, restrictWanted, levelWanted, auditWanted].every((v) => v === undefined)) {
        throw usageError('give at least one change: --cos-ratio, --end-time or --long-term, --apply, --restrict, --author-level or --audit');
    }
    if (applyWanted === APPLY.None && (restrictWanted !== undefined || levelWanted !== undefined || auditWanted !== undefined)) throw usageError('--restrict, --author-level and --audit apply to a public plan: use them with --apply public (or without --apply), not with --apply none');
    if (restrictWanted === RESTRICT.None && levelWanted !== undefined) throw usageError('--author-level is the level of a threshold: use it with --restrict threshold (or without --restrict), not with --restrict none');
    if (opts.from !== undefined && (typeof opts.from !== 'string' || opts.from.trim() === '' || opts.from.length > 400)) throw usageError('--from must be the current values as the preview printed them (text, at most 400 characters)');
    const maxPages = maxPagesOption(opts);
    const requested = [
        ...(cosWanted === undefined ? [] : ['cos']), ...(endWanted === undefined ? [] : ['endTime']), ...(applyWanted === undefined ? [] : ['applyType']),
        ...(restrictWanted === undefined ? [] : ['restrictedType']), ...(levelWanted === undefined ? [] : ['authorLevel']), ...(auditWanted === undefined ? [] : ['auditType']),
    ];
    const others = Object.keys(FIELDS).filter((f) => !requested.includes(f));
    const settled = new Map(); // plan id -> what evaluate decided (request() builds the body from it)

    function settle(state) {
        const blocked = [];
        const apply = applyWanted ?? state.applyType;
        const restrict = restrictWanted ?? state.restrictedType;
        const level = levelWanted ?? state.authorLevel;
        const audit = auditWanted ?? state.auditType;
        const cos = cosWanted ?? state.cosRatio;
        const endTime = endWanted ?? state.endTime;
        if (apply === APPLY.Can && (state.promotionId === null || state.productId === null)) blocked.push('the plan\'s row carries no promotion_id or product_id, which the page\'s public-application check needs');
        if (cos === null) blocked.push('the plan\'s row carries no commission, which the form resends: give --cos-ratio');
        if (endTime === null) blocked.push('the plan\'s row carries no end time, which the form requires: give --end-time or --long-term');
        if (apply === null) blocked.push('the plan\'s row carries no apply_type, which the form requires: give --apply');
        if (endTime !== null && endWanted === undefined) {
            const at = instantOf(endTime);
            if (at === null) blocked.push(`the plan's end time reads "${String(endTime).slice(0, 40)}", which is not "YYYY/MM/DD HH:mm:ss": give --end-time or --long-term`);
            else if (endTime !== LONG_TERM_END && at < nowMs + DAY_MS) blocked.push('the plan ends in less than a day: the page refuses to save it (「结束时间必须大于次日零点」); extend it in this run with --end-time or --long-term');
        }
        if (cosWanted === undefined && state.newCosRatio !== null && state.newCosRatio !== NO_PENDING) {
            blocked.push(`a commission change to ${state.newCosRatio}% is waiting to apply: the form resends the current commission (${state.cosRatio}%), which would undo it; give --cos-ratio (${state.newCosRatio} keeps it)`);
        }
        if (applyWanted !== undefined && applyWanted !== state.applyType && state.openApply !== true) blocked.push('the page disables 申请方式 for this shop (shopab: hit_open_apply is not true), so it cannot change it');
        if (apply === APPLY.None && (restrictWanted !== undefined || levelWanted !== undefined || auditWanted !== undefined)) blocked.push('the plan is not open to public application, so 申请门槛 / 达人等级 / 审核方式 are not shown: add --apply public');
        if (apply === APPLY.Can) {
            if (restrict === RESTRICT.None && levelWanted !== undefined) blocked.push('the plan has no 申请门槛, so there is no 达人等级 to set; add --restrict threshold');
            if (restrict === RESTRICT.Has && !(level >= LEVEL_MIN && level <= LEVEL_MAX)) blocked.push(`a plan with a 申请门槛 needs a 达人等级 of ≥LV3 to ≥LV6 (codes 4 to 7; the plan reads ${level ?? 'none'}): give --author-level 3 to 6 (the page: 请先选择达人等级)`);
            if (restrict !== RESTRICT.None && restrict !== RESTRICT.Has) blocked.push(`the plan's restricted_type is ${restrict ?? 'absent'}, a code this command does not know; give --restrict`);
            if (audit !== AUDIT.free && audit !== AUDIT.need) blocked.push(`the plan's audit_type is ${audit ?? 'absent'}, a code this command does not know; give --audit`);
        } else if (apply !== APPLY.None) {
            blocked.push(`the plan's apply_type is ${apply ?? 'absent'}, a code this command does not know; give --apply`);
        }
        if (apply === APPLY.Can && cos !== null && state.publicCheck) {
            if (state.publicCheck.hint) blocked.push(`the page's own check REFUSES this plan as a public one: ${state.publicCheck.hintMessage === '' ? '(it gives no words)' : state.publicCheck.hintMessage}`);
            else if (state.publicCheck.pop && !opts['replace-public']) blocked.push(`the product already has ${state.publicCheck.other} open to public application; making this plan public replaces it (the page asks to confirm): add --replace-public`);
        }
        const body = { plan_id: state.planId, cos_ratio: cos, end_time: endTime, apply_type: apply, restricted_type: restrict, author_level: level, audit_type: audit };
        // The controls the modal shows: for a public plan the threshold and the audit way, and the level only with a threshold; none of them for a plan that is not public. The page sends null for
        // the others, this command the plan's own value: each such field that carries a value is named in the preview and the result.
        const shown = apply === APPLY.Can ? (restrict === RESTRICT.Has ? ['restricted_type', 'author_level', 'audit_type'] : ['restricted_type', 'audit_type']) : [];
        const deviations = ['restricted_type', 'author_level', 'audit_type'].filter((f) => !shown.includes(f) && body[f] !== null).map((f) => `${f} ${body[f]}`);
        return { blocked, body, deviations, values: { cos, endTime, applyType: apply, restrictedType: restrict, authorLevel: level, auditType: audit } };
    }

    return runTargeting({
        command: 'plan-targeting-edit', endpointName: 'orien/v2/editOrienPlan (edit)', targets: ids.map((id) => ({ id, to: null, from: null, note: null })), maxTargets: 1, maxPages, restorable: false,
        async read(t, ids2, { phase }) {
            const result = await readPlanStates(t, TARGETING_LIST, ids2, { maxPages });
            let openApply = null;
            for (const state of result.states.values()) {
                if (state === null) continue;
                state.cos = effectiveCos(state);
                if (phase !== 'plan') continue;
                if (applyWanted !== undefined && applyWanted !== state.applyType && openApply === null) openApply = await readOpenApply(t);
                state.openApply = openApply;
                const apply = applyWanted ?? state.applyType;
                const cos = cosWanted ?? state.cosRatio;
                if (apply === APPLY.Can && cos !== null && state.promotionId !== null && state.productId !== null) state.publicCheck = await readPublicCheck(t, state, cos);
            }
            return result;
        },
        evaluate(state) {
            const w = stateWord(state);
            const s = settle(state);
            const blocked = [...commonBlocks(state), ...s.blocked];
            if (w !== 'delivering') blocked.push(`the page offers 编辑 only for a plan that is delivering and not waiting to stop (this one is ${w})`);
            if (state.planSource === PLAN_SOURCE.MagpieCreate) blocked.push(MAGPIE);
            if (state.planSource === PLAN_SOURCE.FlashSaleActivityCreate && !opts['flash-sale-confirmed']) blocked.push('the plan was made by a flash-sale activity: the page asks for a confirmation because a change affects the commission of the creators in that activity; add --flash-sale-confirmed once you confirm');
            settled.set(state.planId, s);
            const notes = [];
            if (cosWanted !== undefined && state.cosRatio !== null && cosWanted < state.cosRatio) notes.push('a commission decrease takes effect at 00:00 of the next day (the page says so)');
            if (s.values.auditType === AUDIT.free && s.values.applyType === APPLY.Can && s.values.restrictedType === RESTRICT.None) notes.push('免审核 without a threshold approves every application automatically (the page advises a threshold with it)');
            if (blocked.length === 0 && s.deviations.length > 0) {
                notes.push(`DEVIATION from the page's own body: the modal shows no control for ${s.deviations.map((d) => d.split(' ')[0]).join(', ')} for this plan and would send null for ${s.deviations.length === 1 ? 'it' : 'them'}; `
                    + `this request sends the plan's own value (${s.deviations.join(', ')}) — what the page really sends there has not been captured`);
            }
            return {
                current: textOf({ cos: state.cos, endTime: state.endTime, applyType: state.applyType, restrictedType: state.restrictedType, authorLevel: state.authorLevel, auditType: state.auditType }, requested),
                desired: textOf(s.values, requested), ...(opts.from === undefined ? {} : { approvedCurrent: opts.from }),
                noChange: blocked.length === 0 && requested.every((f) => (f === 'cos' ? state.cos : state[f]) === s.values[f]),
                blocked, previewDetail: withBlocks(`${describePlan(state)}${notes.length ? `; ${notes.join('; ')}` : ''}`, blocked),
                watched: {
                    planStatus: state.planStatus, planSource: state.planSource, migrateStatus: state.migrateStatus, planFrom: state.planFrom, startTime: state.startTime,
                    ...(requested.includes('cos') ? { cosRatio: state.cosRatio, newCosRatio: state.newCosRatio } : {}), ...Object.fromEntries(others.map((f) => [f, state[f]])),
                },
            };
        },
        request: (accepted) => editRequest(settle(accepted[0].state).body),
        readValue: (state) => textOf({ cos: state.cos, endTime: state.endTime, applyType: state.applyType, restrictedType: state.restrictedType, authorLevel: state.authorLevel, auditType: state.auditType }, requested),
        watchFields: ['planStatus', 'planSource', 'migrateStatus', 'planFrom', 'startTime', ...others],
        expectFields: requested.includes('cos') ? ['cosRatio', 'newCosRatio'] : [],
        extra: (first) => ({
            list: { note: first.notes[0], pages: first.read.pages, complete: first.read.complete, settled: first.read.settled },
            previous: Object.fromEntries([...first.states].filter(([, st]) => st).map(([id, st]) => [id, {
                cos_ratio: st.cosRatio, new_cos_ratio: st.newCosRatio, end_time: st.endTime, apply_type: st.applyType, restricted_type: st.restrictedType, author_level: st.authorLevel, audit_type: st.auditType,
            }])),
        }),
    }, opts, ctx);
}
