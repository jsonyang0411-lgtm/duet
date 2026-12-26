// 售后 · 申诉 (the 售后详情页's 「售后申诉」 drawer: the platform's liability ruling on an after-sales order — compensation, penalty — and the seller's appeal of it): the request that submits
// an appeal, the two reads that tell which duties can be appealed and for what reason, and what the duty must show afterwards. Pure — no browser, no network.
//
// An appeal is a statement to the platform about a ruling that costs the seller money or standing ("与资金/处罚相关"): there is no way to withdraw it on the page (undo null), and the
// platform's answer is its ruling. The words are the seller's own.
//
// Page code (fulfillmentaftersaleark chunk 43.7955b3da module 74240): the detail's opener `V` (@~397600: reads the gray `arbitrationGreyStatus` — when it is on the appeal button
// is replaced by 「查看仲裁」 and no in-page appeal exists), the list drawer `AppealList` (@268700: POST governance/traction/query_dutys {entityId: returnsId, orderId: packageId} →
// duties; the row's 「发起申诉」 when its status is APPEAL_WAIT), the submit form `AppealSubmit` (@244600: query_guidance, the reason select, the 200-character words, the attachments)
// and the two calls `s$` / `s0` (launcher client u8.LV.post, transform FALSE: the keys go out as the page writes them, camelCase). No request was ever captured or sent: the account
// has no duty to appeal.
//
//   duties    POST governance/traction/query_dutys    {entityId: <returns_id>, orderId: <package_id>}                → data {dutyDtos: [{bizId, status, tagReason, appealDeadline, …}]}
//   guidance  POST governance/traction/query_guidance {compensateId: <duty bizId>, channel: 2, orderId: <package_id>} → data {preAppealGuidanceDTO: {reasonList, appealGuidance, …},
//                                                                                                                       appealCompensate: {tagId}, appealDetails: [{appealStatus, summaryReason, appealReason, appealTime}]}
//   appeal    POST governance/traction/batch_appeal   {summaryReason, orderId, compensateIds: [<bizId>], appealReason, channel: 2, sourceType: "pc-aftersale", appealType: "1", attchs: []}
//
// What is NOT built (STATE_CONFLICT, said in the result): the arbitration route (the gray is on: the platform sends the seller to its arbitration page), a duty whose status is not
// 「可申诉」, the attachments (an upload is another write; "非必填"), the customer-service page's appeal (sourceType "pc-kf", appealType "2") and the violation page's.

import { usageError } from '../errors.mjs';
import { APPEAL_CHANNEL, APPEAL_IN_PROGRESS, APPEAL_SOURCE, APPEAL_STATUS, APPEAL_WAIT, changed, either, wordsOf } from './aftersale-forms-write.mjs';

export { AFTERSALE_APP } from './aftersales.mjs';
export const DUTIES_PATH = 'edith:/governance/traction/query_dutys';
export const GUIDANCE_PATH = 'edith:/governance/traction/query_guidance';
export const APPEAL_PATH = 'edith:/governance/traction/batch_appeal';
export const GREY_PATH = 'edith:/ark/violation/check_grey_status';
export const GREY_SCENE = 'arbitrationGreyStatus';
export const WORDS_MAX = 200;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isNil = (v) => v === undefined || v === null;
const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);

/** The operator's inputs → { duty, reason, text, list }. `duty` is the duty row's bizId (the list read shows them); `reason` one of the platform's reasons for it. */
export function appealOptions(opts = {}) {
    const list = Boolean(opts.list);
    let duty = null;
    if (opts.duty !== undefined) {
        const s = String(one(opts.duty)).trim();
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(s)) throw usageError(`--duty takes the duty's id (the bizId "xhs aftersale-appeal --id <returns_id> --list" shows); got "${s.slice(0, 24)}"`);
        duty = s;
    }
    if (list) {
        for (const f of ['reason', 'text']) if (opts[f] !== undefined) throw usageError(`--list only reads the duties; --${f} belongs to the appeal itself`);
        return { duty, reason: null, text: null, list };
    }
    if (duty === null) throw usageError('--duty <bizId> is required: the platform ruling to appeal ("--list" shows the duties of the order and which can be appealed)');
    const reason = opts.reason === undefined ? null : String(one(opts.reason)).trim();
    if (reason !== null && (reason === '' || reason.length > 100)) throw usageError('--reason takes one of the reasons the platform lists for the duty (1 to 100 characters)');
    const text = wordsOf(opts.text === undefined ? undefined : String(one(opts.text)), { name: 'the 申诉说明 sent to the platform', option: '--text', max: WORDS_MAX });
    return { duty, reason, text, list };
}

export const dutiesBody = (returnsId, packageId) => ({ entityId: returnsId, orderId: packageId });
export const guidanceBody = (bizId, packageId) => ({ compensateId: bizId, channel: APPEAL_CHANNEL, orderId: packageId });
export const greyBody = () => ({ scene: [GREY_SCENE] });

/**
 * The appeal body as the page builds it (camelCase: transform false), key for key. `reason` is the summary reason chosen from the platform's list, `text` the words.
 */
export function appealBody({ reason, packageId, bizId, text }) {
    return { summaryReason: reason, orderId: packageId, compensateIds: [bizId], appealReason: text, channel: APPEAL_CHANNEL, sourceType: APPEAL_SOURCE, appealType: '1', attchs: [] };
}
export const previewBody = ({ reason, text, duty }) => appealBody({ reason, packageId: null, bizId: duty, text });

/**
 * POST query_dutys's answer → the duty rows. The page reads `data.dutyDtos ?? <the answer>.dutyDtos ?? []`; the answer's own form was never seen, so both nestings are read and an
 * answer that has the list under neither (and says nothing else) is read as the page does — no duties — but said. A row is typed where the page reads it.
 * → { rows: [{bizId, status, statusName, id, tagReason, appealDeadline, platformRuleName, dutyTime, orderId, skuCount, punish}], listForm }
 */
export function dutiesOf(data, name = 'the duty list') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was sent`);
    const direct = either(data, 'dutyDtos');
    const nested = isObject(data.data) ? either(data.data, 'dutyDtos') : undefined;
    const list = direct ?? nested;
    if (list === undefined || list === null) return { rows: [], listForm: 'no dutyDtos key (read as no duties, as the page does)' };
    if (!Array.isArray(list)) throw changed(`${name}: dutyDtos is not a list`);
    const seen = new Set();
    const rows = list.map((r, i) => {
        if (!isObject(r)) throw changed(`${name}: duty ${i + 1} is not an object`);
        const bizId = either(r, 'bizId');
        if (!((typeof bizId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(bizId)) || (Number.isSafeInteger(bizId) && bizId > 0))) throw changed(`${name}: duty ${i + 1} has no bizId (the id the appeal names)`);
        const key = String(bizId);
        if (seen.has(key)) throw changed(`${name}: duty ${key} is listed twice`);
        seen.add(key);
        const status = either(r, 'status');
        if (!finite(status)) throw changed(`${name}: duty ${key} has no numeric status`);
        const txt = (k) => {
            const v = either(r, k);
            if (isNil(v)) return null;
            if (typeof v !== 'string') throw changed(`${name}: duty ${key}: ${k} is not text`);
            return v;
        };
        const actions = either(r, 'punishActions');
        if (!isNil(actions) && !Array.isArray(actions)) throw changed(`${name}: duty ${key}: punish_actions is not a list`);
        const skus = either(r, 'skuIds');
        if (!isNil(skus) && !Array.isArray(skus)) throw changed(`${name}: duty ${key}: sku_ids is not a list`);
        const deadline = either(r, 'appealDeadline');
        if (!isNil(deadline) && !finite(deadline) && typeof deadline !== 'string') throw changed(`${name}: duty ${key}: appeal_deadline is neither a number nor text`);
        return {
            bizId: key, status, statusName: APPEAL_STATUS[status] ?? null, id: either(r, 'id') ?? null, tagReason: txt('tagReason'), appealDeadline: deadline ?? null,
            platformRuleName: txt('platformRuleName'), dutyTime: either(r, 'dutyTime') ?? null, orderId: txt('orderId'), skuCount: Array.isArray(skus) ? skus.length : null,
            punish: (actions ?? []).filter(isObject).map((p) => ({ type: either(p, 'type') ?? null, desc: typeof either(p, 'desc') === 'string' ? either(p, 'desc') : null })),
        };
    });
    return { rows, listForm: 'dutyDtos' };
}

/**
 * POST query_guidance's answer → { reasons: [text], guidance, statusName, tips, tagId, details: [{appealStatus, summaryReason, appealReason}] }. The reason list is the select's
 * options (text values); the details are the duty's earlier appeals, which the detail view of the drawer reads (`appealDetails[0]`). Never seen.
 */
export function guidanceOf(data, name = 'the appeal guidance') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was sent`);
    const pre = either(data, 'preAppealGuidanceDTO') ?? either(data, 'preAppealGuidanceDto');
    if (!isNil(pre) && !isObject(pre)) throw changed(`${name}: pre_appeal_guidance_d_t_o is not an object`);
    const list = either(pre, 'reasonList');
    if (!isNil(list) && !(Array.isArray(list) && list.every((x) => typeof x === 'string' && x !== ''))) throw changed(`${name}: reason_list is not a list of texts`);
    const text = (o, k) => {
        const v = either(o, k);
        return typeof v === 'string' ? v : null;
    };
    const compensate = either(data, 'appealCompensate');
    if (!isNil(compensate) && !isObject(compensate)) throw changed(`${name}: appeal_compensate is not an object`);
    const details = either(data, 'appealDetails');
    if (!isNil(details) && !Array.isArray(details)) throw changed(`${name}: appeal_details is not a list`);
    return {
        reasons: Array.isArray(list) ? list : null,
        guidance: text(pre, 'appealGuidance'), statusName: text(pre, 'statusName'), tips: text(pre, 'tips'),
        tagId: text(compensate, 'tagId'),
        details: (details ?? []).filter(isObject).map((d) => ({ appealStatus: either(d, 'appealStatus') ?? null, summaryReason: text(d, 'summaryReason'), appealReason: text(d, 'appealReason') })),
    };
}

/** greyStatus.arbitrationGreyStatus of POST check_grey_status → true | false (a boolean — a missing one is a changed answer, not "off"); { scene: ["arbitrationGreyStatus"] }. */
export function greyOf(data, name = 'the arbitration gray') {
    if (!isObject(data) || !isObject(data.greyStatus)) throw changed(`${name} answer has no greyStatus`);
    if (typeof data.greyStatus[GREY_SCENE] !== 'boolean') throw changed(`${name}: greyStatus.${GREY_SCENE} is not a boolean`);
    return data.greyStatus[GREY_SCENE];
}

/**
 * Whether the duty can be appealed here and now, and the request. → { conflict } | { page, requested, … }.
 * @param {object} p
 * @param {object} p.inputs    appealOptions'
 * @param {boolean} p.arbitration  greyOf's: true → the platform sends the seller to its arbitration page
 * @param {object[]} p.duties  dutiesOf's rows
 * @param {object|null} p.guidance guidanceOf's for the duty (read when the duty can be appealed)
 * @param {string} p.packageId the order's package id (the detail's)
 */
export function judgeAppeal({ inputs, arbitration, duties, guidance, packageId }) {
    if (arbitration) {
        return { conflict: 'the platform routes this seller\'s appeals to its arbitration page (greyStatus.arbitrationGreyStatus is true): the page shows 「查看仲裁」 instead of 「发起申诉」, and the appeal there is not this request' };
    }
    const duty = duties.find((d) => d.bizId === inputs.duty);
    if (!duty) {
        return { conflict: `the order has no duty ${inputs.duty} (${duties.length ? `its duties: ${duties.map((d) => `${d.bizId} ${d.statusName ?? `status ${d.status}`}`).join(', ')}` : 'it has none'})` };
    }
    if (duty.status !== APPEAL_WAIT) {
        return { conflict: `duty ${duty.bizId} is 「${duty.statusName ?? `status ${duty.status}`}」 (status ${duty.status}); the page offers 「发起申诉」 only for 「${APPEAL_STATUS[APPEAL_WAIT]}」 (status ${APPEAL_WAIT})` };
    }
    if (guidance === null) throw changed(`duty ${duty.bizId}: the appeal guidance (query_guidance) was not read; the reasons the platform allows are not known`);
    const reasons = guidance.reasons ?? [];
    if (reasons.length === 0) return { conflict: `the platform lists no appeal reason for duty ${duty.bizId} (preAppealGuidanceDTO.reasonList is ${guidance.reasons === null ? 'absent' : 'empty'}); 请选择申诉原因 cannot be completed` };
    // the page selects the one reason by itself when there is exactly one
    const reason = inputs.reason ?? (reasons.length === 1 ? reasons[0] : null);
    if (reason === null) return { conflict: `--reason is required: one of the platform's reasons for this duty: ${reasons.join(' / ')}` };
    if (!reasons.includes(reason)) return { conflict: `--reason "${reason}" is not one of the platform's reasons for this duty: ${reasons.join(' / ')}` };
    const page = appealBody({ reason, packageId, bizId: duty.bizId, text: inputs.text });
    const requested = { dutyStatus: APPEAL_IN_PROGRESS, summaryReason: reason, appealReason: inputs.text };
    return {
        page, requested, duty,
        unverifiable: [],
        info: { bizId: duty.bizId, tagReason: duty.tagReason, statusBefore: duty.status, statusBeforeName: duty.statusName, reason, guidance: guidance.guidance !== null, words: { characters: [...inputs.text].length } },
    };
}

/** What the duty list and the appeal details show now, in the fields the request was made of. */
export function observedAfter({ duties, guidance, bizId }) {
    const duty = duties.find((d) => d.bizId === bizId);
    const observed = {};
    if (duty) observed.dutyStatus = duty.status;
    const d = guidance?.details?.[0];
    if (d) {
        if (d.summaryReason !== null) observed.summaryReason = d.summaryReason;
        if (d.appealReason !== null) observed.appealReason = d.appealReason;
    }
    return observed;
}

export const APPEAL_UNITS = Object.freeze({
    status: APPEAL_STATUS,
    words: 'characters (the page\'s box: max-length 200, required); the reason is one of the platform\'s own for the duty',
    wire: 'camelCase: the page calls batch_appeal / query_guidance / query_dutys with transform false (launcher client), so the keys go out as written',
});
