// 售后 · 协商 (the 售后详情页's 「协商修改售后」 drawer and the 协商方案 card's 「修改协商方案」): the two requests that make or change a negotiation offer to the buyer, the page's form for each
// of its scenes, and what the order must show afterwards. Pure — no browser, no network.
//
// The buyer is told at once ("确认发送后买家将即时收到协商消息提醒"), a seller may start ONE negotiation per after-sales application and change it ONE time ("用户未处理前支持修改 1 次"), and when
// the buyer accepts it in time "系统将按照该协商方案自动推进售后流程" — which may refund. So neither request can be taken back (undo null).
//
// Page code (fulfillmentaftersaleark): the drawer chunk 194.f4d95bc7 module 84015 (submit @`V`, 「确认发送」), the store chunk 970.0bbe54c5 module 91253 class H (`submit`: the form's data +
// {negotiateScene, returnsId} + the extra module's payload, then {packageId} for create, {negotiateId} for update), the scenes' form classes W z Y $ J Z Q ee et en er ei eo el ec eu in
// the same module, the wrappers in index.bc91e31f module 28512 (httpPost, transform true: snake_case on the wire, no bill-type). No request of these was ever captured or sent:
//
//   create  POST after-sales/create_negotiate  {…the scene's fields, negotiate_scene, returns_id, [timeout_auto_reject_enabled], package_id}
//   update  POST after-sales/update_negotiate  {…the scene's fields, negotiate_scene, returns_id, [timeout_auto_reject_enabled], negotiate_id}      (no package_id)
//
// What the page does that this tool reproduces (each from the module above, and each a decision a caller can change):
//   * which scenes there are, and each one's form: its fields, its locks (type, reason), its checks (「请修改售后类型」, 「请输入协商文案」, 「退款金额须大于 0」, 「退货金额不能大于订单商品总金额」,
//     「请选择售后原因」, 「请输入3-7天」) — NEGOTIATE_SCENES in src/ark/aftersale-forms-write.mjs and buildNegotiation below;
//   * the scene list is the platform's: GET query_negotiate_scene_template answers the scenes this order may use, each with the order's own type, amount, reason, the amount ceiling
//     (canApplyTotalAmount), the platform's recommended amount, the delay bounds, the template words (merchantComment) and the scene's text (negotiateCommentDesc);
//   * the amount is 元 (a number with two decimals: the input has precision 2 and the card prints ¥ toFixed(2)); a 国补 order can only be refunded in full (the field is locked at the ceiling);
//   * `negotiateChangeComment` is the form's own generated sentence (「售后类型：…（原…），售后原因：…，退款金额：¥…」); it is reproduced exactly (changeText below);
//   * 协商文案: either the platform's template words (the default radio 「文案模板」) or the seller's own (「自定义文案」, 50 characters);
//   * an offer equal to the order's own is refused by the page (「当前方案与原方案一致，需要修改后才能提交」): here NO_CHANGE_NEEDED, nothing sent.
//
// What is NOT built (STATE_CONFLICT, said in the result): scene 28 (the form requires proof photos); the 协商超时自动拒绝 module (a switch, with its own reason and photos — it stays
// off: the body carries `timeout_auto_reject_enabled: 0` exactly when the page would, and never 1); and every continue / bypass flag.

import { usageError } from '../errors.mjs';
import { toWire } from './wire-case.mjs';
import { NEGOTIATE_SCENES, NEGOTIATE_SCENE_NUMBERS, NEGOTIATE_START_CODES, NEGOTIATE_TYPES, NEGOTIATE_TYPE_NAMES, PROOF_CONFLICT, changed, either, fenToYuan, platformYuanToFen, wordsOf, yuanToFen }
    from './aftersale-forms-write.mjs';
import { assertBlockedFlags, describeAction, noButtonsConflict } from './aftersale-action-state.mjs';

export { AFTERSALE_APP } from './aftersales.mjs';
export const WRITE_IDS = Object.freeze({ create: 'aftersale.negotiate.create', update: 'aftersale.negotiate.update' });
export const negotiatePath = (update) => (update ? 'edith:/after-sales/update_negotiate' : 'edith:/after-sales/create_negotiate');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isNil = (v) => v === undefined || v === null;

/** The custom words: the page's text area limits a custom 协商文案 to 50 characters (max-length 50 while it is in 自定义文案 mode). */
export const COMMENT_MAX = 50;
export const DELAY_DEFAULT_MIN = 3;
export const DELAY_DEFAULT_MAX = 7;
/** The platform's dictionary entry the 「已取消」 status of the status scenes is looked up by (the form's `default: 5`). */
export const CANCELLED_STATUS = 5;

// ═══════════ options ═══════════

const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const whole = (v, name, min = 1) => {
    const s = String(one(v)).trim();
    if (!/^\d{1,12}$/.test(s) || Number(s) < min) throw usageError(`${name} takes a whole number of at least ${min} (got "${s.slice(0, 24)}")`);
    return Number(s);
};

/**
 * The operator's inputs, validated as far as the scene alone allows (what depends on the platform's data — the amount ceiling, the reason list, the delay bounds — is judged after
 * the order is read). → { scene, update, type, amountFen, reason, delayDays, addressId, comment, templateComment }.
 */
export function negotiateOptions(opts = {}) {
    if (opts.scene === undefined) {
        throw usageError(`--scene is required: the platform's scene number of the offer (${NEGOTIATE_SCENE_NUMBERS.map((n) => `${n} ${NEGOTIATE_SCENES[n].name}`).join(' · ')})`,
            '"xhs aftersale-negotiation --id <returns_id> --view scenes" lists the scenes the platform allows for the order; the scene must be one of those.');
    }
    const scene = whole(opts.scene, '--scene');
    if (!Object.hasOwn(NEGOTIATE_SCENES, scene)) throw usageError(`--scene ${scene} is not a scene of the page's table (${NEGOTIATE_SCENE_NUMBERS.join(', ')})`);
    const sc = NEGOTIATE_SCENES[scene];
    const given = (k) => opts[k] !== undefined;
    const where = (flag, ok) => usageError(`${flag} does not belong to scene ${scene} (${sc.constant}): ${ok}`);
    const out = { scene, update: Boolean(opts.update), type: null, amountFen: null, reason: null, delayDays: null, addressId: null, comment: null, templateComment: Boolean(opts['template-comment']) };
    const hasAmount = ['amount', 'exchange-return', 'exchange-choice'].includes(sc.form);
    if (given('type')) {
        const t = String(one(opts.type)).trim();
        if (!NEGOTIATE_TYPE_NAMES.includes(t)) throw usageError(`--type must be ${NEGOTIATE_TYPE_NAMES.join(' | ')} (got "${t.slice(0, 24)}")`);
        if (!['choose', 'refund-only'].includes(sc.type)) throw where('--type', 'its 售后类型 is fixed (the form has no choice)');
        out.type = t;
    }
    if (given('amount')) {
        if (!hasAmount) throw where('--amount', 'its form has no refund amount');
        out.amountFen = yuanToFen(one(opts.amount), '--amount');
    }
    if (given('reason')) {
        if (!sc.reason) throw where('--reason', 'its form has no 售后原因');
        out.reason = whole(opts.reason, '--reason');
    }
    if (given('delay-days')) {
        if (!sc.delay) throw where('--delay-days', 'its form has no 延长时间');
        out.delayDays = whole(opts['delay-days'], '--delay-days');
    } else if (sc.delay) {
        throw usageError(`--delay-days is required for scene ${scene} (${sc.constant}): 请输入延长时间 (the platform's bounds come with the scene template, ${DELAY_DEFAULT_MIN}-${DELAY_DEFAULT_MAX} when it names none)`);
    }
    if (given('address-id')) {
        if (!sc.address) throw where('--address-id', 'its form has no 售后地址');
        out.addressId = whole(opts['address-id'], '--address-id');
    }
    if (given('comment') && out.templateComment) throw usageError('give --comment (your own words) or --template-comment (the platform\'s template words), not both');
    if (given('comment')) out.comment = wordsOf(String(one(opts.comment)), { name: 'the 协商文案 shown to the buyer', option: '--comment', max: COMMENT_MAX });
    else if (!out.templateComment) {
        throw usageError('--comment <words> (your own 协商文案, at most 50 characters) or --template-comment (the platform\'s template words for the scene) is required: the words go to the buyer');
    }
    return out;
}

// ═══════════ the platform's scene template ═══════════

const META_NUMBERS = ['originReturnsType', 'cargoStatus', 'originRefundAmount', 'canApplyTotalAmount', 'governRecommendAmount', 'originReturnsReason', 'originNegotiateDelayDays', 'originReturnsStatus',
    'maxNegotiateDelayDays', 'minNegotiateDelayDays'];
const META_TEXTS = ['negotiateSceneTypeName', 'negotiateSceneDescription', 'merchantComment', 'negotiateCommentDesc', 'packageId'];

/**
 * GET query_negotiate_scene_template's answer → { listPresent, scenes: Map(number → meta), governmentPromotionType }. The inner success must be true and the inner error_code 0
 * (both seen on all 19 returns, which are finished: the answer then has NO list — "the platform omits the list when no scene is allowed", `listPresent: false`, no scene). A scene's
 * row has never been seen: every key the page reads is typed when present (either spelling) and a scene without a numeric number is a changed answer.
 */
export function sceneTemplateOf(data, name = 'the negotiation scene template') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was sent`);
    if (data.success !== true) throw changed(`${name}: the inner answer is not success true (${JSON.stringify(data.success)})`);
    const code = data.error_code ?? data.errorCode;
    if (code !== undefined && code !== 0) throw changed(`${name}: the inner error_code is ${JSON.stringify(code)}, not 0`);
    const raw = either(data, 'negotiateSceneList');
    const scenes = new Map();
    if (raw !== undefined && raw !== null) {
        if (!Array.isArray(raw)) throw changed(`${name}: negotiate_scene_list is not a list`);
        raw.forEach((s, i) => {
            if (!isObject(s)) throw changed(`${name}: scene ${i + 1} is not an object`);
            const n = either(s, 'negotiateSceneType');
            if (!finite(n)) throw changed(`${name}: scene ${i + 1} has no numeric negotiate_scene_type`);
            if (scenes.has(n)) throw changed(`${name}: scene ${n} is listed twice`);
            const meta = { scene: n };
            for (const k of META_NUMBERS) {
                const v = either(s, k);
                if (isNil(v)) continue;
                if (!finite(v)) throw changed(`${name}: scene ${n}: ${k} is not a number`);
                meta[k] = v;
            }
            for (const k of META_TEXTS) {
                const v = either(s, k);
                if (isNil(v)) continue;
                if (typeof v !== 'string') throw changed(`${name}: scene ${n}: ${k} is not text`);
                meta[k] = v;
            }
            const address = either(s, 'originReturnsAddress');
            if (!isNil(address)) {
                if (!isObject(address)) throw changed(`${name}: scene ${n}: origin_returns_address is not an object`);
                const id = either(address, 'sellerAddressRecordId');
                meta.originReturnsAddressId = Number.isSafeInteger(id) && id > 0 ? id : null;
            }
            scenes.set(n, meta);
        });
    }
    const gov = either(data, 'governmentPromotionInfo');
    if (!isNil(gov) && !isObject(gov)) throw changed(`${name}: government_promotion_info is not an object`);
    const govType = either(gov, 'governmentPromotionType');
    return { listPresent: raw !== undefined && raw !== null, scenes, governmentPromotionType: isNil(govType) ? null : govType };
}

// ═══════════ may a negotiation be started or changed on this order now ═══════════

/**
 * The page's gate, before the platform's scene template is asked. CREATE: the server's button (one of the seven *_NEGOTIATE_START codes) is there with blocked false, and the
 * order has no negotiation yet (the page's drawer is for a first offer; the card's 「修改协商方案」 is the second). UPDATE: the card's own switch — the latest negotiate_order says
 * `can_edit` — and the page forces the scene of the existing offer.
 * → { conflict } | { atDesired, existing } | { existing: null | the card's first entry, action }
 */
export function judgeStart({ state, scene, update, inputs }) {
    const first = state.negotiateOrder?.[0] ?? null;
    if (update) {
        if (first === null) return { conflict: 'the order has no negotiation to change (the detail has no negotiate_order): make the first offer without --update' };
        if (first.negotiateScene === null || first.negotiateId === null) {
            throw changed(`after-sales order ${state.returnsId}: the negotiation card names no negotiate_scene / negotiate_id; the page forces the existing scene and sends the id, and neither is known`);
        }
        if (first.canEdit !== true) {
            return { conflict: `the platform shows negotiation ${first.negotiateId} as not editable (can_edit ${first.canEdit === null ? 'not stated' : 'false'}): 协商方案只可修改 1 次，用户确认前可修改` };
        }
        if (first.negotiateScene !== scene) {
            return { conflict: `the page changes an offer in the scene it was made in (the card's scene ${first.negotiateScene}); --scene ${scene} is not it` };
        }
        return { existing: first };
    }
    if (first !== null) {
        const sameScene = first.negotiateScene === scene;
        const sameAmount = inputs.amountFen === null || (first.negotiateReturnsAmount !== null && platformYuanToFen(first.negotiateReturnsAmount, 'negotiate_returns_amount') === inputs.amountFen);
        const wanted = inputs.type === null ? null : NEGOTIATE_TYPES[inputs.type].negotiateReturnsType;
        const sameType = wanted === null || first.negotiateReturnsType === wanted;
        if (sameScene && sameAmount && sameType && (inputs.amountFen !== null || inputs.type !== null)) return { atDesired: true, existing: first };
        return {
            conflict: `the order already has a negotiation (id ${first.negotiateId ?? 'not stated'}, scene ${first.negotiateScene ?? 'not stated'}${first.statusName ? `, ${first.statusName}` : ''}): `
                + 'a seller may make ONE offer per after-sales application and change it once — use --update (while the platform shows can_edit)',
        };
    }
    if (state.actions === null) return { conflict: noButtonsConflict(state, '协商修改售后') };
    const named = state.actions.filter((a) => a.code !== null && NEGOTIATE_START_CODES.includes(a.code));
    if (named.length === 0) {
        const seen = state.actions.filter((a) => a.code !== null && /NEGOTIATE/.test(a.code)).map(describeAction);
        return { conflict: `the platform does not offer 「协商修改售后」 (${NEGOTIATE_START_CODES.join(' / ')}) for this order${seen.length ? `; it does carry ${seen.join(', ')}` : ''}` };
    }
    assertBlockedFlags(named, state.returnsId);
    const enabled = named.filter((a) => a.blocked === false);
    if (enabled.length === 0) {
        const a = named[0];
        return { conflict: `the platform shows 「${a.text ?? '协商修改售后'}」 (${a.code}) disabled (blocked)${a.hint ? `: ${a.hint.slice(0, 160)}` : ''}` };
    }
    return { existing: null, action: enabled[0] };
}

// ═══════════ the page's form logic ═══════════

/** The page's label of the order's own type (its `updateForm` switch: 退货退款 / 换货 / 仅退款 by the goods state; every other type has no label). */
export function currentTypeLabel(returnsType, cargoStatus) {
    if (returnsType === 1) return NEGOTIATE_TYPES['return-refund'].label;
    if (returnsType === 2) return '换货';
    if (returnsType === 4) return cargoStatus === 1 ? NEGOTIATE_TYPES['refund-not-received'].label : cargoStatus === 2 ? NEGOTIATE_TYPES['refund-received'].label : undefined;
    return undefined;
}

const optionOf = (key) => ({ key, ...NEGOTIATE_TYPES[key] });
const ALL_OPTIONS = Object.freeze(['refund-not-received', 'refund-received', 'return-refund']);
const REFUND_ONLY_OPTIONS = Object.freeze(['refund-not-received', 'refund-received']);

/**
 * The type the form ends with → { label, key|null, negotiateReturnsType, cargoStatus, changed } or { conflict }. `inputs.type` is the operator's choice (a key of NEGOTIATE_TYPES).
 *   choose        the options (two when the order ships without logistics); the order's own label is the value when nothing is chosen — and when it is not an option the form has no
 *                 selected type (「请选择售后类型」);
 *   locked        the order's own label, not editable;
 *   return-refund the one option 退货退款 (the form selects it by itself);
 *   refund-only   the two 仅退款 options; when the order's own label is not among them the form starts at 「仅退款 已收到货」;
 *   exchange-return  the new type 退货退款 as a constant (cargoStatus 0, type 1), always a change; exchange  type 2, cargoStatus 0.
 */
export function selectType({ scene, meta, state, inputs }) {
    const sc = NEGOTIATE_SCENES[scene];
    const origin = currentTypeLabel(meta.originReturnsType, meta.cargoStatus);
    const noSelection = (why) => ({ conflict: `${why}: the page has no selected 售后类型 (请选择售后类型) — the order's own type is ${origin ?? `type ${meta.originReturnsType ?? 'not stated'}`}` });
    switch (sc.type) {
        case 'choose': {
            const keys = state.shipWithoutLogistic === true ? REFUND_ONLY_OPTIONS : ALL_OPTIONS;
            if (inputs.type !== null) {
                if (!keys.includes(inputs.type)) return { conflict: `--type ${inputs.type} is not offered here: the order ships without logistics, so the form drops 退货退款 (options: ${keys.join(', ')})` };
                const o = optionOf(inputs.type);
                return { ...o, changed: o.label !== origin, origin };
            }
            const found = keys.map(optionOf).find((o) => o.label === origin);
            if (!found) return noSelection('--type is needed: the order\'s own type is not one of this scene\'s options');
            return { ...found, changed: false, origin };
        }
        case 'locked': {
            const found = (state.shipWithoutLogistic === true ? REFUND_ONLY_OPTIONS : ALL_OPTIONS).map(optionOf).find((o) => o.label === origin);
            if (!found) return noSelection('the type is locked at the order\'s own, which is not an option of the form');
            return { ...found, changed: false, origin };
        }
        case 'return-refund': {
            const o = optionOf('return-refund');
            return { ...o, changed: o.label !== origin, origin };
        }
        case 'refund-only': {
            if (inputs.type !== null) {
                const o = optionOf(inputs.type);
                return { ...o, changed: o.label !== origin, origin };
            }
            const o = optionOf(REFUND_ONLY_OPTIONS.find((k) => NEGOTIATE_TYPES[k].label === origin) ?? 'refund-received');
            return { ...o, changed: o.label !== origin, origin };
        }
        case 'exchange-return': return { key: null, label: NEGOTIATE_TYPES['return-refund'].label, negotiateReturnsType: 1, cargoStatus: 0, changed: true, origin };
        case 'exchange': return { key: null, label: '换货', negotiateReturnsType: 2, cargoStatus: 0, changed: false, origin };
        default: return { key: null, label: null, negotiateReturnsType: null, cargoStatus: null, changed: false, origin };
    }
}

/**
 * The reason options the page's list shows for the form's type and goods state: the reasons of POST ark_return_reasons, and — for 仅退款 with a goods state — only those whose
 * receivedNeededV2 is 2 or the goods state's own (cargo 1 → 0, cargo 2 → 1). `reasons` are negotiateReasonsOf's.
 */
export function reasonOptionsOf(reasons, { negotiateReturnsType, cargoStatus }) {
    const neededOf = { 1: 0, 2: 1 };       // cargo 1 (not received) → needed 0, cargo 2 (received) → needed 1; cargo 0 is "not applicable" and filters nothing
    return reasons.filter((r) => negotiateReturnsType !== 4 || !cargoStatus || r.receivedNeededV2 === 2 || r.receivedNeededV2 === neededOf[cargoStatus]);
}

/**
 * The form's generated 「变更说明」 (module 91253 `j`): 「售后类型：…，售后原因：…，退款金额：…」, each part with the original in brackets when it changed and 「（未修改）」 when it did not.
 */
export function changeText({ originLabel, originPrice, typeLabel, typeChanged, refund, refundChanged, reasonName, reasonChanged, defaultReasonName }) {
    let f = '售后类型：';
    if (typeChanged && typeLabel) {
        f += typeLabel;
        if (originLabel) f += `（原${originLabel}）`;
    } else if (originLabel) f += `${originLabel}（未修改）`;
    else f += '（未修改）';
    f += '，售后原因：';
    if (reasonChanged && reasonName) {
        f += reasonName;
        if (defaultReasonName) f += `（原${defaultReasonName}）`;
    } else if (defaultReasonName) f += `${defaultReasonName}（未修改）`;
    else f += '（未修改）';
    f += '，退款金额：';
    const shown = typeof refund === 'number' ? refund.toFixed(2) : refund;
    if (refundChanged && shown) {
        f += `¥${shown}`;
        if (originPrice) f += `（原¥${originPrice.toFixed(2)}）`;
    } else if (originPrice) f += `¥${originPrice.toFixed(2)}（未修改）`;
    else f += '（未修改）';
    return f;
}

const nameOfStatus = (statuses, code) => statuses?.find((s) => s.status === code)?.name;
const sentenceStatus = (statuses, origin, scene) => {
    const from = nameOfStatus(statuses, origin);
    const to = nameOfStatus(statuses, CANCELLED_STATUS);
    return from && to ? `由【${from}】变更为【${to}】` : (NEGOTIATE_SCENES[scene].statusTip === 'cancel' ? '取消售后' : '');
};

/**
 * Whether the page's checks let an offer through, and the request it sends. Everything the platform said is an input (the scene's meta, the order's state, the reason list, the
 * status dictionary, the gray switch, the address list); nothing is read here. → { conflict } | { atDesired } | { page, wire, requested, unverifiable, info }.
 *
 * @param {object} p
 * @param {number} p.scene
 * @param {object} p.meta         the scene's row of the platform's template (sceneTemplateOf)
 * @param {*}      p.governmentPromotionType  the template's (a truthy one: a 国补 order, refund in full only)
 * @param {object} p.state        readFormsState's
 * @param {object} p.inputs       negotiateOptions'
 * @param {object[]|null} p.reasons   negotiateReasonsOf's, for the selected type (null when the form has no reason)
 * @param {{status, name}[]|null} p.statuses  the platform's status dictionary (the status scenes' change text)
 * @param {boolean} p.timeoutModule  whether the page appends {timeoutAutoRejectEnabled: 0} (gray after_sale_ark_negotiate is 1 and the order is not an exchange)
 * @param {object[]|null} p.addressRows  the raw rows of GET after_sales/seller_address (the address scenes)
 */
export function buildNegotiation({ scene, meta, governmentPromotionType, state, inputs, update, reasons = null, statuses = null, timeoutModule = false, addressRows = null }) {
    const sc = NEGOTIATE_SCENES[scene];
    if (sc.form === 'proof') return { conflict: `${PROOF_CONFLICT}: scene ${scene} (${sc.constant}, ${sc.name}) 的表单要求「上传凭证」（至少一张图片），上传凭证是另一个写（upload/web/permit 与图床），本命令不做；请在页面上发起` };
    const problems = [];
    const page = {};
    const info = { scene, constant: sc.constant, name: sc.name, form: sc.form, update };
    const gov = !isNil(governmentPromotionType) && governmentPromotionType !== false && governmentPromotionType !== 0 && governmentPromotionType !== '';
    let isChanged = false;

    // ── 售后类型 ──
    const type = selectType({ scene, meta, state, inputs });
    if (type.conflict) return { conflict: type.conflict };
    if (sc.form === 'amount' || sc.form === 'exchange-return' || sc.form === 'exchange-choice') {
        if (type.changed) isChanged = true;
        page.cargoStatus = type.cargoStatus;
        page.negotiateReturnsType = type.negotiateReturnsType;
        info.type = { label: type.label, original: type.origin ?? null, changed: type.changed, negotiateReturnsType: type.negotiateReturnsType, cargoStatus: type.cargoStatus };
        if (sc.typeChangeRequired && !type.changed) problems.push('请修改售后类型');
    }

    // ── 退款金额 ──
    let refundYuan;
    if (['amount', 'exchange-return', 'exchange-choice'].includes(sc.form)) {
        const maxPrice = meta.canApplyTotalAmount || 0;
        const rawDefault = gov ? meta.canApplyTotalAmount : (meta.originRefundAmount || 0);
        const refundDefaultYuan = rawDefault || 0;
        const originIsExchange = type.origin === '换货';
        // module 91253's refund field: a 换货 order whose default is exactly 0 starts with NO value (the seller has to type one), any other starts at the default or 0
        let initial = originIsExchange && rawDefault === 0 ? undefined : (rawDefault || 0);
        const recommended = meta.governRecommendAmount;
        const recommendedUsable = finite(recommended) && recommended > 0 && !isNil(meta.canApplyTotalAmount) && recommended <= meta.canApplyTotalAmount;
        let source = gov ? 'the order\'s ceiling (国补: refund in full only)' : 'the order\'s own amount';
        if (!update && !gov && recommendedUsable) { initial = recommended; source = 'the platform\'s recommended amount (the page\'s default)'; }
        if (inputs.amountFen !== null) {
            if (gov && inputs.amountFen !== platformYuanToFen(maxPrice, 'canApplyTotalAmount')) problems.push(`国家补贴订单仅支持全额退款: --amount must be ${maxPrice.toFixed(2)} 元 (the ceiling) or left out`);
            refundYuan = gov ? maxPrice : fenToYuan(inputs.amountFen);
            source = gov ? source : '--amount';
        } else refundYuan = gov ? maxPrice : initial;
        if (refundYuan === undefined) problems.push('请输入退款金额');
        else if (refundYuan <= 0) problems.push('退款金额须大于 0');
        else if (refundYuan > maxPrice) problems.push(`退货金额不能大于订单商品总金额 (${refundYuan.toFixed(2)} 元 > ${maxPrice.toFixed(2)} 元, canApplyTotalAmount)`);
        const refundChanged = refundYuan !== undefined && platformYuanToFen(refundYuan, 'the amount') !== platformYuanToFen(refundDefaultYuan, 'the order\'s amount');
        if (refundChanged) isChanged = true;
        page.negotiateReturnsAmount = refundYuan;
        info.refund = { yuan: refundYuan ?? null, fen: refundYuan === undefined ? null : platformYuanToFen(refundYuan, 'the amount'), ceilingYuan: maxPrice, originalYuan: meta.originRefundAmount ?? null, changed: refundChanged, source, governmentSubsidy: gov };

        // ── 售后原因 ──
        const defaultReason = meta.originReturnsReason;
        let reasonId;
        const options = reasons ? reasonOptionsOf(reasons, type) : [];
        const mode = sc.reason;
        if (mode === 'locked' || (mode === 'follow' && !type.changed)) {
            if (inputs.reason !== null && inputs.reason !== defaultReason) {
                problems.push(`--reason ${inputs.reason} cannot be chosen: the form locks 售后原因 at the order's own reason (${defaultReason ?? 'not stated'})${mode === 'follow' ? ' until the 售后类型 is changed' : ''}`);
            }
            reasonId = defaultReason;
        } else if (mode === 'follow') {
            reasonId = inputs.reason ?? undefined;     // a changed type clears the reason: it has to be chosen
        } else {
            reasonId = inputs.reason ?? defaultReason;
        }
        if (!reasonId) problems.push('请选择售后原因');
        else if (inputs.reason !== null && reasons && !options.some((r) => r.value === inputs.reason)) {
            problems.push(`--reason ${inputs.reason} is not among the ${options.length} reasons the platform lists for this 售后类型 (${options.slice(0, 12).map((r) => `${r.value} ${r.name}`).join('; ')}${options.length > 12 ? '; …' : ''})`);
        }
        // the page's names come from the SAME list its select shows (the cache is the filtered answer): a reason that is not in it has no name in the sentence
        const reasonName = reasonId === undefined ? undefined : options.find((r) => r.value === reasonId)?.name;
        const defaultReasonName = isNil(defaultReason) ? undefined : options.find((r) => r.value === defaultReason)?.name;
        const reasonChanged = reasonId !== undefined && reasonId !== defaultReason;
        if (reasonChanged) isChanged = true;
        page.negotiateReturnsReason = reasonId;
        info.reason = { id: reasonId ?? null, name: reasonName ?? null, originalId: defaultReason ?? null, changed: reasonChanged, mode };

        // ── 变更说明 ──
        if (sc.form === 'exchange-choice') {
            // the delay form's own sentence (below); the amount forms and the exchange-return form use `j`
        } else {
            page.negotiateChangeComment = changeText({
                originLabel: type.origin, originPrice: meta.originRefundAmount, typeLabel: sc.form === 'exchange-return' ? NEGOTIATE_TYPES['return-refund'].label : type.label,
                typeChanged: sc.form === 'exchange-return' ? true : type.changed, refund: refundYuan, refundChanged, reasonName, reasonChanged, defaultReasonName,
            });
        }
    }

    // ── 延长时间 ──
    let delay;
    if (sc.delay) {
        const min = isNil(meta.minNegotiateDelayDays) ? DELAY_DEFAULT_MIN : meta.minNegotiateDelayDays;
        const max = isNil(meta.maxNegotiateDelayDays) ? DELAY_DEFAULT_MAX : meta.maxNegotiateDelayDays;
        delay = inputs.delayDays;
        if (delay === null || delay === undefined) problems.push(`请输入延长时间，可输入${min}-${max}天`);
        else if (delay > max || delay < min) problems.push(`请输入${min}-${max}天`);
        const originDelay = meta.originNegotiateDelayDays === 0 ? '' : meta.originNegotiateDelayDays;
        const delayChanged = delay !== undefined && delay !== null && delay !== originDelay;
        // 换货延期 is changed by the days alone; the choice forms' type is the constant 退货退款 (always a change, set above), so their days never decide
        if (sc.form === 'exchange-delay') isChanged = delayChanged;
        page.negotiateDelayDays = delay ?? undefined;
        info.delay = { days: delay ?? null, min, max, originalDays: originDelay === '' ? null : originDelay, changed: delayChanged };
        const sentence = sc.form === 'exchange-delay' ? `商家签收${delay}天后发货` : `商家签收${delay}天后发货 或 退货退款`;
        page.negotiateChangeComment = sentence;
    }

    // ── 售后状态 (the status scenes: the one choice the form has is 已取消) ──
    if (sc.form === 'status') {
        const stated = !isNil(meta.originReturnsStatus);
        if (!(sc.statusOptional && !stated)) page.negotiateReturnsStatus = CANCELLED_STATUS;
        page.negotiateChangeComment = sentenceStatus(statuses, meta.originReturnsStatus, scene);
        info.status = { to: stated || !sc.statusOptional ? CANCELLED_STATUS : null, fromStated: stated };
        isChanged = true;
    }
    if (sc.form === 'desc') {
        page.negotiateChangeComment = null;
        isChanged = true;
    }

    // ── 协商文案 ──
    let words;
    let commentMode;
    if (inputs.comment !== null) {
        words = inputs.comment;
        commentMode = 'custom';
    } else {
        words = meta.merchantComment;
        commentMode = 'template';
        if (typeof words === 'string' && sc.delay && typeof delay === 'number') {
            // the template carries a placeholder for the days; the page keeps the number in it equal to the delay field
            const origin = meta.originNegotiateDelayDays;
            let w = words.replace('X', String(origin || 'X'));
            if (delay !== (origin === 0 ? '' : origin)) w = w.replace(/\d+/, 'X').replace('X', String(delay));
            words = w;
        }
    }
    if (typeof words !== 'string' || words === '') problems.push('请输入协商文案');
    info.comment = { mode: commentMode, characters: typeof words === 'string' ? [...words].length : 0 };
    // the page's key order: the form's getFormData keys first, then the scene's text
    const ordered = {};
    for (const k of ['cargoStatus', 'negotiateReturnsType']) if (k in page) ordered[k] = page[k];
    if (sc.form === 'exchange-delay') { ordered.negotiateReturnsType = 2; ordered.cargoStatus = 0; }
    for (const k of ['negotiateReturnsAmount', 'negotiateReturnsReason']) if (k in page) ordered[k] = page[k];
    ordered.negotiateChangeComment = page.negotiateChangeComment ?? (sc.form === 'desc' ? null : '');
    ordered.merchantComment = words;
    if (!isNil(meta.negotiateCommentDesc)) ordered.negotiateCommentDesc = meta.negotiateCommentDesc;
    if ('negotiateReturnsStatus' in page) ordered.negotiateReturnsStatus = page.negotiateReturnsStatus;
    if ('negotiateDelayDays' in page) ordered.negotiateDelayDays = page.negotiateDelayDays;

    // ── 售后地址 ──
    if (sc.address) {
        if (!addressRows) problems.push('the seller\'s return-address list was not read');
        else {
            const wanted = inputs.addressId ?? meta.originReturnsAddressId ?? addressRows[0]?.sellerAddressRecordId;
            const row = addressRows.find((r) => r.sellerAddressRecordId === wanted);
            if (!row) {
                problems.push(inputs.addressId !== null
                    ? `--address-id ${inputs.addressId} is not among the ${addressRows.length} return address(es) the platform lists (ids: ${addressRows.map((r) => r.sellerAddressRecordId).join(', ')})`
                    : `请选择售后地址: the order's own address record (${meta.originReturnsAddressId ?? 'none'}) is not in the platform's list of ${addressRows.length}`);
            } else {
                ordered.returnsAddress = row;
                info.address = { recordId: row.sellerAddressRecordId, version: row.version ?? null, chosen: inputs.addressId !== null ? 'by --address-id' : meta.originReturnsAddressId ? 'the order\'s own record' : 'the first record' };
            }
        }
    }

    if (problems.length === 0 && !isChanged) return { atDesired: true, info };
    if (problems.length) return { conflict: `the page's own checks refuse this offer: ${problems.join('；')}`, info };
    // the envelope, in the page's order: {…form, negotiateScene, returnsId, …extra module, packageId | negotiateId}
    const body = { ...ordered, negotiateScene: scene, returnsId: state.returnsId };
    if (timeoutModule) body.timeoutAutoRejectEnabled = 0;
    if (update) body.negotiateId = state.negotiateOrder?.[0]?.negotiateId;
    else body.packageId = meta.packageId ?? state.packageId;
    info.timeoutAutoReject = timeoutModule ? 'sent as 0 (the page appends the module\'s payload; it stays off)' : 'not sent (gray after_sale_ark_negotiate is off or the order is an exchange)';

    const requested = { negotiateScene: scene };
    if (finite(refundYuan)) requested.negotiateReturnsAmountFen = platformYuanToFen(refundYuan, 'the amount');
    if (finite(page.negotiateReturnsType)) requested.negotiateReturnsType = page.negotiateReturnsType;
    if (update) requested.negotiateId = body.negotiateId;
    const statusName = 'negotiateReturnsStatus' in page ? nameOfStatus(statuses, CANCELLED_STATUS) : undefined;
    if (statusName) requested.negotiateReturnsStatusName = statusName;
    const why = 'the 协商方案 card of the detail shows the scene, the type, the status and the amount only; no field of it is known to carry this';
    const unverifiable = [];
    for (const [key, field] of [['negotiateChangeComment', 'negotiate_change_comment'], ['merchantComment', 'merchant_comment'], ['negotiateCommentDesc', 'negotiate_comment_desc'],
        ['negotiateReturnsReason', 'negotiate_returns_reason'], ['negotiateDelayDays', 'negotiate_delay_days'], ['returnsAddress', 'returns_address'],
        ['timeoutAutoRejectEnabled', 'timeout_auto_reject_enabled']]) {
        if (key in body && body[key] !== undefined) unverifiable.push({ field, reason: why });
    }
    if ('negotiateReturnsStatus' in body && !statusName) unverifiable.push({ field: 'negotiate_returns_status', reason: why });
    if (finite(page.cargoStatus)) unverifiable.push({ field: 'cargo_status', reason: 'the card shows the goods state only as text beside a type 4; no numeric field is known to carry it' });
    return { page: body, wire: toWire(body), requested, unverifiable, info, isChanged };
}

// ═══════════ the preview (nothing read) ═══════════

/**
 * The request a preview shows: the wire body with what the order has to say left null (the change text, the scene's own text, the ids, the address, what the platform defaults).
 */
export function previewBody({ scene, update, inputs, returnsId }) {
    const sc = NEGOTIATE_SCENES[scene];
    const form = sc.form === 'proof' ? 'exchange-return' : sc.form;
    const t = inputs.type === null ? null : NEGOTIATE_TYPES[inputs.type];
    const body = {};
    const set = (k, v) => { body[k] = v; };
    if (['amount', 'exchange-return', 'exchange-choice'].includes(form)) {
        set('cargo_status', form === 'amount' ? (t ? t.cargoStatus : null) : 0);
        set('negotiate_returns_type', form === 'amount' ? (t ? t.negotiateReturnsType : null) : 1);
        set('negotiate_returns_amount', inputs.amountFen === null ? null : fenToYuan(inputs.amountFen));
        set('negotiate_returns_reason', inputs.reason);
    }
    if (form === 'exchange-delay') { set('negotiate_returns_type', 2); set('cargo_status', 0); }
    set('negotiate_change_comment', null);
    set('merchant_comment', inputs.comment);
    set('negotiate_comment_desc', null);
    if (form === 'status') set('negotiate_returns_status', CANCELLED_STATUS);
    if (sc.delay) set('negotiate_delay_days', inputs.delayDays);
    if (sc.address) set('returns_address', null);
    set('negotiate_scene', scene);
    set('returns_id', returnsId);
    if (update) set('negotiate_id', null); else set('package_id', null);
    return body;
}

// ═══════════ after the send ═══════════

/** What the order's 协商方案 card shows now, in the fields the request was made of (a field the platform does not state is left out: it is "not found", never a match). */
export function observedAfter(state) {
    const first = state.negotiateOrder?.[0];
    if (!first) return { returnsId: state.returnsId };
    const observed = { returnsId: state.returnsId };
    if (first.negotiateScene !== null) observed.negotiateScene = first.negotiateScene;
    if (first.negotiateReturnsAmount !== null) observed.negotiateReturnsAmountFen = platformYuanToFen(first.negotiateReturnsAmount, 'negotiate_returns_amount');
    if (first.negotiateReturnsType !== null) observed.negotiateReturnsType = first.negotiateReturnsType;
    if (first.negotiateId !== null) observed.negotiateId = first.negotiateId;
    if (first.negotiateReturnsStatusName !== null) observed.negotiateReturnsStatusName = first.negotiateReturnsStatusName;
    return observed;
}

/** What the card shows, for the row (the platform's own words about the offer, no buyer data). */
export function describeCard(state) {
    const first = state.negotiateOrder?.[0];
    if (!first) return { present: false, listed: state.negotiateOrder === null ? 'no negotiate_order in the detail' : 'an empty negotiate_order' };
    return {
        present: true, negotiateId: first.negotiateId, scene: first.negotiateScene, sceneName: first.negotiateSceneName, status: first.status, statusName: first.statusName, canEdit: first.canEdit,
        returnsType: { now: first.negotiateReturnsType, original: first.originNegotiateReturnsType, cargoStatus: first.cargoStatus },
        amount: { now: first.negotiateReturnsAmount, original: first.originNegotiateReturnsAmount },
        statusWords: { now: first.negotiateReturnsStatusName, original: first.originNegotiateReturnsStatusName },
    };
}

/** What moved that nobody asked to move: the order's own status, type and amounts (an offer changes none of them until the buyer answers). */
export function movedUnasked(before, after) {
    const moved = [];
    for (const [name, key] of [['status', 'status'], ['return_type', 'returnType'], ['refunded', 'refunded'], ['applied_amount', 'appliedAmount']]) {
        if (before[key] !== after[key]) moved.push(name);
    }
    return moved;
}

/** The units of everything these forms report. */
export const NEGOTIATE_UNITS = Object.freeze({
    money: '元 — the amount is a number with two decimals (the page\'s input has precision 2; the 协商方案 card prints ¥ toFixed(2)); the read-back compares whole 分 (元 × 100, rounded)',
    delay: 'days (the page\'s input: precision 0, suffix 天; the platform\'s bounds come with the scene, 3 to 7 when it names none)',
    scenes: 'the scene numbers are the page\'s table (NEGOTIATE_SCENES); the platform names the ones this order may use in its scene template',
    time: 'epoch milliseconds (update_at is the order\'s last-change time; the negotiation calls do not send it)',
});
