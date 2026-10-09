// `qianchuan ai-repair-status`: the account's 「AI一键过审」 card — whether AI repairs of rejected materials are adopted automatically (自动采纳), how many rejected
// videos and plans the platform has repair plans for, and (when it is on) what it adopted today (QC-10 / QC-11: the review of a plan's materials). Read only.
//
// THE REQUEST (grade A: seen on the wire). Every 千川 page that carries the plan table's header sends it when it loads (12 captured page loads — 11 on
// 2026-09-28, one on 2026-09-30 — with 15 requests, all answered). Two forms were captured, from two different apps of the same page: the plan table's
// header (uni-pmc HeaderBar.f726368a.js @130355 `nI`: `Fzz({ NeedShowData: true })`, its request layer putting the account in the QUERY only) sends
//   POST /ad/api/pmc/v1/audit/get-repair-pack-info?gfversion&aavid        { "NeedShowData": true }
// (the query keys in that order in all three captures of this form), and the tools app's pages send "aavid" also in the body, with the query keys the other
// way round (aavid, gfversion). This command sends the plan table's form: its body (the one key NeedShowData) and its query order (cardRequest; without a
// gfversion the query is the account alone, as everywhere in this module). The page's app headers (X-CSRFToken, qc-*; all 15 captured requests carried them)
// are not sent, as on the module's other POST reads, which the platform answered without them; whether this endpoint needs them was never tried.
//
// THE ANSWER. Seen (grade A, every capture): { status_code, message, data: { status: 0, inactiveData: { newAddMaterialNum, toApproveMaterialNum, toApproveAdNum } } }
// — status 0 on the captured account, the three counts JSON whole numbers, no activeData. The rest is grade B (the page's code, HeaderBar: the card button `nu`
// @118154 with its badge @119050, the texts `nf` @120893 / `ng` @121302, the popover `nR` @124706 and the store `nI` @130355):
//   status          RepairAutoApproveStatus: 0 Inactive ("未启用自动采纳"), 1 Active ("已启用自动采纳") — the store reads a missing status as Inactive
//   inactiveData    toApproveMaterialNum ("发现 N 条拒审视频"), toApproveAdNum ("修复后预计可提升 N 条计划的跑量效果"), newAddMaterialNum (the button's badge)
//   activeData      todayApproveMaterialNum ("今日自动采纳 N 条AI修复视频"), todaySuccessApproveAdNum, todaySuccessApproveMaterialNum, todayApproveFailTaskNum
//                   ("N 条修复失败"), newAddMaterialNum (the badge's red point reads inactiveData's, then activeData's), showVideoMaterial (a cover image: not projected)
// The page reads the blocks by the status — the button reads inactiveData only when the status is Inactive and activeData only when it is Active — and the store
// takes either as {} when it is missing (`l.activeData || {}`, `l.inactiveData || {}`): an answer for another status may leave out the block that does not apply.
// CHECKED: data an object; status a whole number (required: present in every capture). For status 0 — the only status ever seen — inactiveData is an object with
// the three counts as whole numbers of 0 or more (required: present in every capture). For any other status inactiveData may be absent or null (inactive: null);
// when it is there it is an object whose counts, when present, are such whole numbers. activeData, whatever the status, may be absent or null; when it is there it
// is an object whose counts, when present, are such whole numbers. Anything else is SCHEMA_MISMATCH. Other keys of data are named in `otherFields` and kept by
// --raw. A card that is not the captured shape (another status, or an activeData block) says so in `cardShape`.
//
// The write that turns automatic adoption on or off is qianchuan ai-repair-auto-approve; its state read and read-back compare `status` only (autoApproveOf), so
// the counts — advice — can never block it. Not seen: status 1, an activeData block. The HTTP form has not been sampled.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, enumName, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';

export const PATH = '/ad/api/pmc/v1/audit/get-repair-pack-info';
/** RepairAutoApproveStatus (uni-pmc / tools typings: Inactive 0, Active 1) and the card's words. */
export const AUTO_APPROVE = Object.freeze({ 0: 'Inactive', 1: 'Active' });
export const AUTO_APPROVE_WORDS = Object.freeze({ 0: '未启用自动采纳', 1: '已启用自动采纳' });
/** The status every capture carried (Inactive), with inactiveData and its three counts. */
export const CAPTURED_STATUS = 0;
export const INACTIVE_COUNTS = Object.freeze(['toApproveMaterialNum', 'toApproveAdNum', 'newAddMaterialNum']);
export const ACTIVE_COUNTS = Object.freeze(['todayApproveMaterialNum', 'todaySuccessApproveAdNum', 'todaySuccessApproveMaterialNum', 'todayApproveFailTaskNum', 'newAddMaterialNum']);
const READ_FIELDS = ['status', 'inactiveData', 'activeData'];

export const options = { ...ACCOUNT_OPTIONS, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan ai-repair-status — the account's AI一键过审 card: automatic adoption of AI repairs on or off, rejected videos and plans it can repair (read only)

${ACCOUNT_HELP}  --raw                add the platform's whole answer
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request every plan page's header sends: POST ${PATH}?gfversion&aavid { "NeedShowData": true } (seen on the wire, grade A). autoApprove is the
platform's status code with its front-end name (0 Inactive, 1 Active) and the card's words; inactive carries toApproveMaterialNum (rejected videos the
platform has repairs for), toApproveAdNum (plans those repairs would help) and newAddMaterialNum; active carries today's adopted / repaired / failed counts
and newAddMaterialNum. Seen on the wire (grade A): status 0 with the three inactive counts and no active block — for status 0 those counts are required.
The page reads the blocks by the status (inactive when it is off, active when it is on) and takes a missing one as empty, so for another status the
inactive block may be absent (inactive: null) and the active block is read when it is there — never seen, grade B, said in cardShape. The counts are
advice: qianchuan ai-repair-auto-approve (the write that turns it on or off) compares the status only. The HTTP form has not been sampled.
`;

function countOf(obj, field, what, label, { required }) {
    const v = obj[field];
    if ((v === undefined || v === null) && !required) return null;
    if (!Number.isSafeInteger(v) || v < 0) throw mismatch(what, `${label}: "${field}" is ${typeof v === 'number' ? `the number ${v}` : kindOf(v)}, not a count`);
    return v;
}

/** A block of the card (inactiveData / activeData): an object; absent or null only where it is not required (null then). */
function blockOf(data, field, what, { required }) {
    const v = data[field];
    if ((v === undefined || v === null) && !required) return null;
    if (!isObject(v)) throw mismatch(what, `"${field}" is ${kindOf(v)}, not an object${required ? ` (every captured status ${CAPTURED_STATUS} answer carried it)` : ''}`);
    return v;
}

/** The query of the plan table header's form, in the captured order: gfversion, then the account (the tools app's form puts the account first). */
export function cardQuery(account) {
    const q = accountQuery(account);
    return q.gfversion === undefined ? { aavid: q.aavid } : { gfversion: q.gfversion, aavid: q.aavid };
}

/** The card read as the plan table's header sends it: POST, the account in the query only, the body { "NeedShowData": true }. */
export function cardRequest(site, account) {
    return buildRequest({ site, method: 'POST', path: PATH, query: cardQuery(account), body: { NeedShowData: true }, headers: [['Content-Type', 'application/json']] });
}

/**
 * The card's switch alone — the one field a write compares (grade A): data an object, status a whole number, with its front-end name and the card's words.
 * Nothing else of the answer is read, so the counts (advice, and status-dependent) can never stop a write or its way back.
 */
export function autoApproveOf(json, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const status = data.status;
    if (!Number.isSafeInteger(status)) throw mismatch(what, `"status" is ${kindOf(status)}, not a whole number`);
    return { code: status, name: enumName(AUTO_APPROVE, status), words: enumName(AUTO_APPROVE_WORDS, status) };
}

/** The card's state of one answer, checked against the contract above. */
export function repairStatusOf(json, what) {
    const autoApprove = autoApproveOf(json, what);
    const data = json.data;
    // status 0 is the captured shape: inactiveData and its three counts were in every answer; for another status the page itself reads a missing block as empty
    const captured = autoApprove.code === CAPTURED_STATUS;
    const inactive = blockOf(data, 'inactiveData', what, { required: captured });
    const active = blockOf(data, 'activeData', what, { required: false });
    return {
        autoApprove,
        inactive: inactive === null ? null : Object.fromEntries(INACTIVE_COUNTS.map((f) => [f, countOf(inactive, f, what, 'inactiveData', { required: captured })])),
        active: active === null ? null : Object.fromEntries(ACTIVE_COUNTS.map((f) => [f, countOf(active, f, what, 'activeData', { required: false })])),
        otherFields: Object.keys(data).filter((k) => !READ_FIELDS.includes(k)),
        ...(!captured || active !== null ? { cardShape: `unverified: only status ${CAPTURED_STATUS} with its inactive counts and no active block has been seen on the wire; this answer's blocks are read as the page's code reads them (grade B)` } : {}),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = 'AI一键过审 get-repair-pack-info';
        const json = await readJson(t, site, cardRequest(site, account), { what });
        return {
            result: {
                site: site.id, command: 'ai-repair-status', ...repairStatusOf(json, what),
                evidence: {
                    request: 'A (the plan table header\'s form, captured 2026-09-28: the body and the query order)',
                    answer: 'A for status 0 with its three inactive counts; B for their meaning, for another status and for activeData',
                },
                ...(opts.raw ? { raw: json } : {}),
            },
        };
    } finally {
        t.close();
    }
}
