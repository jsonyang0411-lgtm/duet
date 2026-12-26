// 评价管理 · 批量回复、晒单笔记的置顶 / 精选，以及三个写（批量回复、评价申诉、置顶 / 精选）的守卫校验。Pure — no browser, no network.
//
// The writes of /app-item/comment/analysis (frontend `ark-app-item`, md5) beyond the single reply (review-reply) and the reply templates (review-template). Page code: ark-app-item
// chunk 4196 (P), main.7856ce6.js (M) and the shared ticket SDK chunk 8701 (V); the page's HTTP client turns the keys of a body from camelCase into snake_case unless the call says
// `transform: false` (src/ark/wire-case.mjs), and every call here but the ticket SDK's is the default.
//
//   批量回复      POST review/seller_reply   {seller_id, content: {text}, review_id: [id, …]}   (P@101127 `$n`, the dialog's confirm P@109871, the toast 「批量回复成功」 P@127680)
//                 the SAME path as the single reply, told apart by the body: `seller_id` and a list. The page has no count limit and no word about a partly failed batch (it reads
//                 nothing of the answer); every row it lets be selected has text (the checkbox is disabled when `content.text` is empty, P@124072).
//   置顶 / 精选   POST review/topping/operator   {main_item_id, note_id, operator_type}      operator_type 1 = 置顶, 0 = 取消置顶   (P@100846 `qn`, handler P@144384 `Qr`, drawer P@174221)
//                 POST review/selected/operator  {main_item_id, note_id, operator_type}      (P@100894 `Qn`, P@144930 `Jr`, drawer P@174682)
//                 POST review/selected/operator  {operator_type: 1, note_id_list: [id, …]}   the 批量精选 button (P@141369 `Gr`, P@141416 `Hr`; no main_item_id)
//                 The page sends `operatorType: button.status ? 0 : 1` — the button's `status` says whether the note IS topped / selected now.
//                 THE PAGE SAYS THIS FEATURE IS OFFLINE for a shop whose config NOTE_MATERIAL is "true" (POST product/get_common_config {} → configInfo; P@234780): the buttons are
//                 filtered out of the rows and a notice says 晒单笔记管理功能升级…原笔记精选、申诉功能已下线 (P@199103). This module refuses to build the request then.
//   reads         GET  review/seller/show_note_manager/show_note_detail?item_id=&note_id=   → {show_note: {note_id, …}, button_list: [{button_type, status, disabled, text}], ticket_no}
//                 (the drawer's refresh, P@173767; an unknown note answers ok with {show_note: {note_id, xsec_token}} and NO button_list — seen live 2026-10-14)
//                 POST review/v2/seller/show_note_manager {source: 0, page, page_size, …} → {note_info_list: [], total}  (the 晒单笔记 tab's list; empty live 2026-10-14; registered as a
//                 read so `xhs probe` can list the notes and show the note and main item ids this command needs; no command reads it)
//                 GET  seller/info/v2 → data.seller_id (the batch body's seller_id; the page holds it as `userInfo.sellerId`; a 24-character id live 2026-10-14)
//
// The platform's limits that are NOT known are not invented: the batch size limit of 10 below is this tool's own (`BATCH_MAX`), said so wherever it is shown. What the answer of a batch
// reply looks like (whether it lists a result per review) has not been seen — the read-back is per review, on the reviews themselves.

import { XhsError, usageError } from '../errors.mjs';
import { toWire } from './wire-case.mjs';
import { readCounts } from './reviews.mjs';
import {
    INFO_PATH, REPLY_BUTTON, REPLY_MAX_CHARS, REPLY_PATH, REVIEW_APP, checkReplyText, checkReviewId, checkReviewType, infoQuery, judgeReply, observedAfter, readReviewInfo,
} from './review-reply.mjs';

export { INFO_PATH, REPLY_BUTTON, REPLY_MAX_CHARS, REVIEW_APP, checkReplyText, checkReviewId, checkReviewType, infoQuery, readCounts, readReviewInfo };

/** The application of every request here: the page is ark-app-item, whatever the path's own prefix would say (review/topping and review/selected default to 晒单有礼's profile). */
export const OPS_APP = REVIEW_APP;
export const OPS_PATHS = Object.freeze({
    sellerInfo: 'edith:/seller/info/v2',
    config: 'edith:/product/get_common_config',
    counts: 'edith:/review/seller/review_list_count_detail',
    reply: REPLY_PATH,
    topping: 'edith:/review/topping/operator',
    selected: 'edith:/review/selected/operator',
    noteDetail: 'edith:/review/seller/show_note_manager/show_note_detail',
});
/** The page's bodies of two reads (get_common_config sends {} with transform false and no query; the counts send {source: 0}). */
export const CONFIG_BODY = Object.freeze({});
export const COUNTS_BODY = Object.freeze({ source: 0 });
/** The most reviews (or notes) one run takes: THIS TOOL's own limit — the page sets none and the platform's is not known; it is said so wherever it is shown. */
export const BATCH_MAX = 10;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 评价管理 page and compare. Nothing was sent on it.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => typeof v === 'number' && Number.isInteger(v);
const ID_TEXT = /^[A-Za-z0-9_-]{6,64}$/;
/** A flag that makes the platform go on after it asked (ignoreWarning, confirmDelivery, bypass…, force, skipCheck): the page sets none of them here, and no body of these writes may carry one. */
const CONTINUE_FLAG = /^(ignore|confirm|bypass|force|skip)/i;
const continueFlag = (b) => Object.keys(b).find((k) => CONTINUE_FLAG.test(k));
const quoted = (s) => JSON.stringify(s);

// ════════ the seller id and the shop's switches ════════

/** seller/info/v2 → the account's seller id. Nothing else of that answer is carried (it holds contact details). A missing or odd id is SCHEMA_MISMATCH: the batch body cannot be built without it. */
export function readSellerId(data) {
    if (!isObject(data)) throw changed('seller/info/v2: the answer\'s data is not an object');
    const id = data.seller_id;
    if (typeof id !== 'string' || !ID_TEXT.test(id)) throw changed('seller/info/v2: the answer has no usable seller_id; the batch reply body cannot be built without it');
    return id;
}

/**
 * get_common_config {} → whether the page still offers 置顶 / 精选: NOTE_MATERIAL "true" = offline (the page filters the buttons out), "false" = offered. Anything else (missing, another
 * value) is SCHEMA_MISMATCH — the page's reading of a missing switch is a display default, not the platform's answer. The inner verdict (data.response.success) is read when present.
 */
export function readNoteMaterial(data) {
    if (!isObject(data)) throw changed('get_common_config: the answer\'s data is not an object');
    const inner = data.response;
    if (inner !== undefined) {
        if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed('get_common_config: data.response is not a {success} verdict');
        if (inner.success !== true) {
            throw new XhsError('PLATFORM_ERROR', `get_common_config answered ok but its inner verdict says failure (code ${inner.code ?? '-'}): ${inner.msg || inner.message || '(no message)'}`, { platformStated: true, responseReceived: true });
        }
    }
    if (!isObject(data.configInfo)) throw changed('get_common_config: the answer has no configInfo object');
    const v = data.configInfo.NOTE_MATERIAL;
    if (v !== 'true' && v !== 'false') {
        throw changed(`get_common_config: NOTE_MATERIAL is ${v === undefined ? 'missing' : JSON.stringify(v)}, not "true" or "false"; whether the page offers 置顶 / 精选 is not known`);
    }
    return { noteMaterial: v, offered: v === 'false' };
}

/** The sentence a shop with the feature offline is given (the page's own notice, shortened). */
export const NOTE_OFFLINE = '页面已下线该功能（config NOTE_MATERIAL 为 "true"）：晒单笔记的精选与置顶在「商品 → 商品素材 → 精选笔记」里设置（xhs item-note-set），原笔记精选、申诉功能已下线';

// ════════ batch reply ════════

/**
 * --reviews "<reviewId>:<reviewType>,…" → [{reviewId, reviewType}]. The review's type is needed to re-read it (the page passes it along); the list's `reviewType` column shows it.
 * At most `max` (this tool's own limit — the page has none and the platform's is not known), none twice.
 */
export function parseReviewRefs(tokens, { max = BATCH_MAX, flag = '--reviews' } = {}) {
    if (!Array.isArray(tokens) || tokens.length === 0) {
        throw usageError(`${flag} is required: the reviews to reply to, each as <reviewId>:<reviewType> ("xhs reviews --view list" shows both), comma-separated or repeated; at most ${max}`);
    }
    const seen = new Set();
    const out = [];
    for (const raw of tokens) {
        const m = /^([^:]+):([^:]+)$/.exec(String(raw).trim());
        if (!m) throw usageError(`${flag} ${quoted(String(raw))}: write each review as <reviewId>:<reviewType>`);
        const reviewId = checkReviewId(m[1].trim());
        const reviewType = checkReviewType(m[2].trim());
        if (seen.has(reviewId)) throw usageError(`${flag}: review ${reviewId} is listed twice`);
        seen.add(reviewId);
        out.push({ reviewId, reviewType });
    }
    if (out.length > max) throw usageError(`${flag} names ${out.length} reviews; one run takes at most ${max} (this tool's own limit: the page sets none and the platform's is not known)`);
    return out;
}

/** What a preview shows where the seller id goes: the id is read from seller/info/v2 when --execute runs, and is never printed. */
export const SELLER_ID_PLACEHOLDER = '<seller_id: read from seller/info/v2 when --execute runs; never printed>';

/**
 * The batch dialog's text: not empty, at most 300 — counted CONSERVATIVELY, as both the JS string length (UTF-16 units) and the number of characters (code points), because the page's
 * text box library decides how it counts and that is not known (the spec of the batch form says so). A text with astral characters (emoji) is therefore held to 300 units: 150 emoji.
 */
export function checkBatchText(text) {
    const t = checkReplyText(text);
    if (t.length > REPLY_MAX_CHARS) {
        throw usageError(`--text is ${t.length} UTF-16 units long (${[...t].length} characters); the page's text box counts in a way this tool does not know, so a batch text is held to ${REPLY_MAX_CHARS} in both`);
    }
    return t;
}

/**
 * The batch reply body as the page's request layer sends it: `{sellerId, content: {text}, reviewId: [..]}` through the camelCase → snake_case conversion → `{seller_id, content: {text},
 * review_id: [..]}`, keys in that order. The text is the page's: not empty, at most 300 (checkBatchText), sent as given.
 */
export function batchBody({ sellerId, text, reviewIds }) {
    if (!Array.isArray(reviewIds) || reviewIds.length === 0) throw usageError('a batch reply names at least one review');
    return toWire({ sellerId, content: { text: checkBatchText(text) }, reviewId: reviewIds.map((id) => checkReviewId(id)) });
}

/**
 * Before anything is sent: one verdict per review, from the review as the platform shows it (src/ark/review-reply.mjs readReviewInfo).
 *   already   this very text is a live reply (under audit or through) — it is NOT sent again (a second public reply)
 *   conflict  the review has no text (the page's batch dialog cannot select it), or the platform sends no 回复评价 button / sends it disabled
 *   ready     goes into the request
 * One conflict stops the whole run (nothing is sent): the operator named these reviews and the platform says one of them cannot be replied to.
 * @param {{ ref: {reviewId, reviewType}, review: object }[]} reviews  `review` is readReviewInfo's result
 */
export function judgeBatch({ reviews, text }) {
    const rows = reviews.map(({ ref, review }) => {
        const base = { reviewId: ref.reviewId, repliesBefore: review.replies.length };
        const same = judgeReply({ review, text });
        if (same.atDesired) return { ...base, state: 'already', why: 'this very text is already a live reply under the review' };
        if (review.text.length === 0) return { ...base, state: 'conflict', why: 'the review has no text: the page\'s batch dialog does not let a review without text be selected' };
        if (same.conflict) return { ...base, state: 'conflict', why: same.conflict };
        return { ...base, state: 'ready' };
    });
    const ready = rows.filter((r) => r.state === 'ready');
    const conflicts = rows.filter((r) => r.state === 'conflict');
    if (conflicts.length) {
        return { rows, ready, conflict: `${conflicts.length} of ${rows.length} review(s) cannot be replied to — ${conflicts.map((r) => `review ${r.reviewId}: ${r.why}`).join('; ')}` };
    }
    if (ready.length === 0) return { rows, ready, atDesired: true };
    return { rows, ready };
}

/**
 * What the read-back must show: a live reply with this text under each review that was sent, and — when every one of them had no reply before, so it moves from 未回复 to 已回复 — the
 * platform's own two counts moved by that many. A review that had an earlier reply (a refused one, say) has no known place in those counts, so the counts are then not compared.
 */
export function requestedBatch({ judged, counts }) {
    const requested = {};
    for (const r of judged.ready) requested[`reply:${r.reviewId}`] = 'live';
    const comparable = judged.ready.length > 0 && judged.ready.every((r) => r.repliesBefore === 0);
    if (comparable) {
        requested.repliedCount = counts.reply.replied + judged.ready.length;
        requested.unrepliedCount = counts.reply.unreplied - judged.ready.length;
    }
    return { requested, countsComparable: comparable };
}

/** The read-back, flat for compareFields: per review `reply:<id>` = 'live' | the audit state's name | undefined (no new reply seen), and the two counts. */
export function observedBatch({ judged, before, after, text, counts }) {
    const observed = {};
    const rows = [];
    for (const r of judged.ready) {
        const o = observedAfter({ before: before[r.reviewId], after: after[r.reviewId], text });
        const seen = o.observed.newReplyStatus;
        observed[`reply:${r.reviewId}`] = seen;
        rows.push({
            reviewId: r.reviewId, replies: { before: before[r.reviewId].replies.length, after: after[r.reviewId].replies.length },
            newReply: o.reply ? { status: o.reply.status, statusName: o.reply.statusName, createdAt: o.reply.createdAt, textLength: o.reply.textLength } : null,
        });
    }
    if (counts) {
        observed.repliedCount = counts.reply.replied;
        observed.unrepliedCount = counts.reply.unreplied;
    }
    return { observed, rows };
}

/**
 * What the platform said BESIDE its words when it answered no: the text fields of a dialog-like `data` (title, content, message, tips …). Shown on the FAILED row and never answered —
 * a second confirmation (ignoreWarning, confirmDelivery, 继续) is not a thing this tool can raise. null when the answer has none.
 */
export function platformPrompt(json) {
    const data = isObject(json) ? json.data : null;
    if (!isObject(data)) return null;
    const out = {};
    for (const k of ['title', 'content', 'message', 'msg', 'tips', 'desc', 'description']) {
        if (typeof data[k] === 'string' && data[k].trim() !== '') out[k] = [...data[k]].slice(0, 300).join('');
    }
    return Object.keys(out).length ? out : null;
}

/** The request as a result shows it: the seller id is "***" (an account identifier). Returns a copy. */
export function maskBatchRequest(request) {
    if (!request || !isObject(request.body) || !Object.hasOwn(request.body, 'seller_id') || request.body.seller_id === SELLER_ID_PLACEHOLDER) return request;
    return { ...request, body: { ...request.body, seller_id: '***' } };
}

// ════════ 置顶 / 精选 ════════

/** The two single-note writes; the button type each acts on is the page's enum (P@9944: 1 TOPPING, 2 SELECTED). */
export const NOTE_OPS = Object.freeze({
    topping: Object.freeze({ op: 'topping', write: 'review.note.topping', path: OPS_PATHS.topping, buttonType: 1, label: '置顶', cancelLabel: '取消置顶' }),
    selected: Object.freeze({ op: 'selected', write: 'review.note.selected', path: OPS_PATHS.selected, buttonType: 2, label: '精选', cancelLabel: '取消精选' }),
});
export const NOTE_BATCH_WRITE = 'review.note.selected_batch';

export function checkOp(value) {
    const op = String(value ?? '');
    if (!Object.hasOwn(NOTE_OPS, op)) throw usageError('--op must be topping (置顶) or selected (精选)');
    return op;
}
export function checkNoteId(id, flag = '--note-id') {
    if (typeof id !== 'string' || !ID_TEXT.test(id)) throw usageError(`${flag} is required: the note's id (letters, digits, - and _, 6 to 64 characters)`);
    return id;
}
export function checkItemId(id, flag = '--item-id') {
    if (typeof id !== 'string' || !ID_TEXT.test(id)) throw usageError(`${flag} is required: the main item's id the note belongs to (the 晒单笔记 row's sku_info.main_item_id; letters, digits, - and _, 6 to 64 characters)`);
    return id;
}

/** --batch "<noteId>:<itemId>,…" → [{noteId, itemId}]: the batch body carries only note ids, but each note is read through its item (show_note_detail takes both). At most BATCH_MAX. */
export function parseNoteRefs(tokens, { max = BATCH_MAX, flag = '--batch' } = {}) {
    if (!Array.isArray(tokens) || tokens.length === 0) {
        throw usageError(`${flag} is required: the notes to select, each as <noteId>:<mainItemId>, comma-separated or repeated; at most ${max}`);
    }
    const seen = new Set();
    const out = [];
    for (const raw of tokens) {
        const m = /^([^:]+):([^:]+)$/.exec(String(raw).trim());
        if (!m) throw usageError(`${flag} ${quoted(String(raw))}: write each note as <noteId>:<mainItemId>`);
        const noteId = checkNoteId(m[1].trim(), flag);
        const itemId = checkItemId(m[2].trim(), flag);
        if (seen.has(noteId)) throw usageError(`${flag}: note ${noteId} is listed twice`);
        seen.add(noteId);
        out.push({ noteId, itemId });
    }
    if (out.length > max) throw usageError(`${flag} names ${out.length} notes; one run takes at most ${max} (this tool's own limit: the page sets none and the platform's is not known)`);
    return out;
}

/** The single-note body (camelCase through the request layer: main_item_id, note_id, operator_type — in that order). `operatorType` 1 = 置顶 / 精选, 0 = 取消. */
export function toggleBody({ mainItemId, noteId, operatorType }) {
    if (operatorType !== 0 && operatorType !== 1) throw usageError('operator_type is 1 (置顶 / 精选) or 0 (取消)');
    return toWire({ mainItemId: checkItemId(mainItemId), noteId: checkNoteId(noteId), operatorType });
}
/** The 批量精选 body: {operator_type: 1, note_id_list: [..]} — no main_item_id; there is no batch of 取消 and none of 置顶 on the page. */
export function batchSelectBody({ noteIds }) {
    if (!Array.isArray(noteIds) || noteIds.length === 0) throw usageError('a batch selection names at least one note');
    return toWire({ operatorType: 1, noteIdList: noteIds.map((id) => checkNoteId(id)) });
}
/** The detail read's query: item_id and note_id (the page's camelCase params through the request layer). */
export const noteDetailQuery = ({ itemId, noteId }) => ({ item_id: checkItemId(itemId), note_id: checkNoteId(noteId) });

/**
 * show_note_detail → { noteId, buttons }. `show_note.note_id` must be the note asked for (an answer about another note is SCHEMA_MISMATCH). `button_list` may be absent — an unknown
 * note id answers ok with a bare {show_note: {note_id, xsec_token}} (seen live 2026-10-14) — and is then `buttons: null`: not "no restrictions", and nothing can be done on it. A button
 * needs a whole-number button_type and a `disabled` of 0 or 1; its `status` is kept as the platform sent it (the toggle buttons' is judged where it is used). The note's own text,
 * title, images and link token are never carried (buyer-authored content).
 */
export function readNoteDetail(data, { noteId }) {
    if (!isObject(data)) throw changed('晒单笔记详情: the answer\'s data is not an object');
    const note = data.show_note;
    if (!isObject(note)) throw changed('晒单笔记详情: the answer has no show_note object');
    if (note.note_id !== noteId) throw changed(`晒单笔记详情: the answer is about note ${quoted(note.note_id)}, not the one asked for; nothing is judged on it`);
    if (data.button_list === undefined || data.button_list === null) return { noteId, buttons: null };
    if (!Array.isArray(data.button_list)) throw changed('晒单笔记详情: button_list is not a list');
    const buttons = data.button_list.map((b, i) => {
        if (!isObject(b) || !whole(b.button_type)) throw changed(`晒单笔记 ${noteId}: button ${i + 1} has no button_type`);
        if (b.disabled !== 0 && b.disabled !== 1) throw changed(`晒单笔记 ${noteId}: button ${i + 1} (type ${b.button_type}) has no disabled flag of 0 or 1`);
        return { type: b.button_type, text: typeof b.text === 'string' ? b.text : null, disabled: b.disabled, status: b.status ?? null };
    });
    return { noteId, buttons };
}

/** The toggle button's state: `status` 0 / false = not topped (selected), 1 / true = it is. Anything else is a shape this tool has not seen: SCHEMA_MISMATCH, never a guess. */
function activeOf(button, noteId) {
    if (button.status === 0 || button.status === false) return false;
    if (button.status === 1 || button.status === true) return true;
    throw changed(`晒单笔记 ${noteId}: the ${button.text ?? `type ${button.type}`} button's status is ${quoted(button.status)}, not 0 or 1; whether the note is ${button.type === 1 ? 'topped' : 'selected'} now is not known`);
}

/**
 * One note, one operation. { conflict } (nothing is sent), { atDesired: true } (already so), or { operatorType, active } (what to send; `active` is the state now).
 * The platform sends the button: missing or disabled → conflict (never the page's "missing = enabled" fallback); the state is the button's `status`.
 */
export function judgeToggle({ detail, op, cancel = false }) {
    const spec = NOTE_OPS[op];
    if (detail.buttons === null) {
        return { conflict: `the platform sent no button list for note ${detail.noteId} (an unknown note, or one it shows no buttons for); the ${spec.label} button cannot be pressed` };
    }
    const button = detail.buttons.find((b) => b.type === spec.buttonType);
    if (!button) return { conflict: `the platform shows no ${spec.label} button on note ${detail.noteId}` };
    if (button.disabled !== 0) return { conflict: `the platform shows the ${button.text ?? spec.label} button of note ${detail.noteId} disabled` };
    const active = activeOf(button, detail.noteId);
    const wantActive = !cancel;
    if (active === wantActive) return { atDesired: true, active };
    return { operatorType: wantActive ? 1 : 0, active };
}

/** The 批量精选 verdicts: per note — selected already (skipped), conflict (the whole run stops), ready (goes into the request). */
export function judgeSelectBatch({ notes }) {
    const rows = notes.map(({ ref, detail }) => {
        const j = judgeToggle({ detail, op: 'selected', cancel: false });
        if (j.conflict) return { noteId: ref.noteId, itemId: ref.itemId, state: 'conflict', why: j.conflict };
        if (j.atDesired) return { noteId: ref.noteId, itemId: ref.itemId, state: 'already', why: 'the note is already selected' };
        return { noteId: ref.noteId, itemId: ref.itemId, state: 'ready' };
    });
    const ready = rows.filter((r) => r.state === 'ready');
    const conflicts = rows.filter((r) => r.state === 'conflict');
    if (conflicts.length) return { rows, ready, conflict: `${conflicts.length} of ${rows.length} note(s) cannot be selected — ${conflicts.map((r) => r.why).join('; ')}` };
    if (ready.length === 0) return { rows, ready, atDesired: true };
    return { rows, ready };
}

/** The state of a note's toggle button after the write, flat for compareFields (`undefined` when the platform sent no such button: not found, not "off"). */
export function observedToggle({ detail, op }) {
    const button = detail.buttons?.find((b) => b.type === NOTE_OPS[op].buttonType);
    if (!button) return { active: undefined };
    return { active: activeOf(button, detail.noteId) };
}

/** The other toggle's state (selecting a note could move its 置顶 or the other way round): reported when it moved, never asked for. */
export function otherToggle({ detail, op }) {
    const other = op === 'topping' ? 'selected' : 'topping';
    const button = detail.buttons?.find((b) => b.type === NOTE_OPS[other].buttonType);
    if (!button || (button.status !== 0 && button.status !== 1 && button.status !== true && button.status !== false)) return null;
    return { op: other, active: button.status === 1 || button.status === true };
}

// ════════ the guard's checks (src/write-guard.mjs imports these) ════════

/**
 * review.reply.batch — POST review/seller_reply with seller_id: the same path as the single reply, told apart by the body. The seller id is a 24-character id from seller/info/v2 (a
 * preview's placeholder text is refused), the text the page's (not empty, at most 300 characters), 1 to BATCH_MAX distinct review ids. The single form (no seller_id) is review.reply.create.
 */
export function batchReplyProblem(b) {
    const flag = continueFlag(b);
    if (flag !== undefined) return `${flag} is a continue / bypass flag: the page sends none with a batch reply and this tool never carries one`;
    if (typeof b.seller_id !== 'string' || !ID_TEXT.test(b.seller_id)) return 'seller_id must be the account\'s seller id (read from seller/info/v2); the single reply, without it, is review.reply.create';
    const c = b.content;
    if (!isObject(c) || Object.keys(c).join() !== 'text') return 'content must be {text}';
    if (typeof c.text !== 'string' || c.text.trim() === '') return 'content.text must be a non-empty text';
    // held to 300 as UTF-16 units — which is also at most 300 characters (a character is one unit or two): the page's counting is not known, so the stricter of the two is used
    if (c.text.length > REPLY_MAX_CHARS) return `content.text is ${c.text.length} UTF-16 units long (${[...c.text].length} characters); a batch text is held to ${REPLY_MAX_CHARS} in both (the page's counting is not known)`;
    const ids = b.review_id;
    if (!Array.isArray(ids) || ids.length < 1) return 'review_id must be a list of review ids';
    if (ids.length > BATCH_MAX) return `review_id lists ${ids.length} reviews; this tool sends at most ${BATCH_MAX} per request (its own limit: the page sets none)`;
    if (!ids.every((x) => typeof x === 'string' && /^[A-Za-z0-9_-]+$/.test(x))) return 'every review_id must be a review id (letters, digits, - and _)';
    if (new Set(ids).size !== ids.length) return 'review_id lists a review twice';
    return null;
}

/** review.note.topping / review.note.selected — the page's single-note body {main_item_id, note_id, operator_type}: the ids are text, operator_type is 1 or 0; no list form. */
export function noteToggleProblem(b) {
    const flag = continueFlag(b);
    if (flag !== undefined) return `${flag} is a continue / bypass flag: the page sends none and this tool never carries one`;
    if (Object.hasOwn(b, 'note_id_list')) return 'note_id_list is the 批量精选 form (review.note.selected_batch), which has no main_item_id';
    if (typeof b.main_item_id !== 'string' || !ID_TEXT.test(b.main_item_id)) return 'main_item_id must be the main item\'s id (a text)';
    if (typeof b.note_id !== 'string' || !ID_TEXT.test(b.note_id)) return 'note_id must be the note\'s id (a text)';
    if (b.operator_type !== 0 && b.operator_type !== 1) return `operator_type must be 1 (置顶 / 精选) or 0 (取消) (got ${JSON.stringify(b.operator_type)})`;
    return null;
}

/** review.note.selected_batch — {operator_type: 1, note_id_list: [..]}: only the selecting direction (the page has no batch 取消), 1 to BATCH_MAX distinct note ids, no main_item_id. */
export function noteBatchSelectProblem(b) {
    const flag = continueFlag(b);
    if (flag !== undefined) return `${flag} is a continue / bypass flag: the page sends none and this tool never carries one`;
    if (Object.hasOwn(b, 'main_item_id') || Object.hasOwn(b, 'note_id')) return 'main_item_id / note_id are the single-note form (review.note.selected), which has no note_id_list';
    if (b.operator_type !== 1) return `operator_type must be 1: the page's batch only selects (got ${JSON.stringify(b.operator_type)})`;
    const ids = b.note_id_list;
    if (!Array.isArray(ids) || ids.length < 1) return 'note_id_list must be a list of note ids';
    if (ids.length > BATCH_MAX) return `note_id_list lists ${ids.length} notes; this tool sends at most ${BATCH_MAX} per request (its own limit: the page sets none)`;
    if (!ids.every((x) => typeof x === 'string' && ID_TEXT.test(x))) return 'every note_id must be a note id (a text)';
    if (new Set(ids).size !== ids.length) return 'note_id_list lists a note twice';
    return null;
}

// ── the appeal ticket's body check (the template logic that builds it is src/ark/review-appeal.mjs) ──

export const APPEAL_BUSINESS_TYPE = 'ARK_EVALUATION_APPEAL';
export const APPEAL_SOURCE_TYPE = 'ark';
/** The value kinds a field value can have here: text-like fields (1 input, 2 / 2.5 text area, 3 single choice, 7 combo) and 9, a system field the SDK fills in. Images and files (5, 6) are not sent. */
export const APPEAL_VALUE_TYPES = Object.freeze(['1', '2', '2.5', '3', '7', '9']);
/** The SDK's own helper texts: an input takes 100 characters, a text area 5000 (V@1370131 InputConfig). */
export const APPEAL_VALUE_MAX = Object.freeze({ 1: 100, 2: 5000, '2.5': 5000, 3: 100, 7: 100, 9: 5000 });
const VISIBLE_RANGES = Object.freeze(['ALL', 'PLATFORM', 'SELLER', 'USER']);
const APPEAL_ENTRY_KEYS = Object.freeze(['name', 'value', 'visibleRange', 'filedNo', 'filedType']);

/**
 * review.appeal.create — POST cs/ticket/create as the ticket SDK sends an 评价申诉: {businessLineId, ticketTemplateNo, fieldValues, businessType, sourceType} (camelCase, transform
 * false; each field value {name, value, visibleRange?, filedNo, filedType} — `filedNo` / `filedType` are the platform's spelling). The same path creates note appeals and every other
 * ticket, so businessType is held to the evaluation appeal here; the issue levels are not sent (the SDK hides the issue selection for an appeal); an image or file value is not built.
 */
export function appealCreateProblem(b) {
    const flag = continueFlag(b);
    if (flag !== undefined) return `${flag} is a continue / bypass flag: the ticket SDK sends none and this tool never carries one`;
    if (['issueLevelOneNo', 'issueLevelTwoNo', 'issueLevelThreeNo'].some((k) => Object.hasOwn(b, k))) return 'issueLevel*No must be absent: the SDK hides the issue selection for an evaluation appeal, so the page sends none';
    if (!Number.isSafeInteger(b.businessLineId) || b.businessLineId <= 0) return 'businessLineId must be the business line\'s number (a positive whole number, from cs/businessline/list)';
    if (typeof b.ticketTemplateNo !== 'string' || !/^[A-Za-z0-9]{8,64}$/.test(b.ticketTemplateNo)) return 'ticketTemplateNo must be the ticket template\'s number (letters and digits, from cs/ticket/templates)';
    if (b.businessType !== APPEAL_BUSINESS_TYPE) return `businessType must be ${APPEAL_BUSINESS_TYPE}: this write creates an 评价申诉 ticket only (the same path creates note appeals and other tickets)`;
    if (b.sourceType !== APPEAL_SOURCE_TYPE) return 'sourceType must be "ark", as the SDK sends it on ark.xiaohongshu.com';
    const list = b.fieldValues;
    if (!Array.isArray(list) || list.length < 1 || list.length > 50) return 'fieldValues must be a list of 1 to 50 field values';
    const seen = new Set();
    for (const [i, x] of list.entries()) {
        if (!isObject(x)) return `fieldValues[${i}] must be an object`;
        const extra = Object.keys(x).filter((k) => !APPEAL_ENTRY_KEYS.includes(k));
        if (extra.length) return `fieldValues[${i}] carries ${extra.join(', ')}, which the SDK's field value {name, value, visibleRange, filedNo, filedType} does not`;
        if (typeof x.filedNo !== 'string' || !ID_TEXT.test(x.filedNo)) return `fieldValues[${i}].filedNo must be the field's number (a text; the platform's spelling)`;
        if (seen.has(x.filedNo)) return `fieldValues lists field ${x.filedNo} twice`;
        seen.add(x.filedNo);
        if (typeof x.filedType !== 'string' || !APPEAL_VALUE_TYPES.includes(x.filedType)) {
            return `fieldValues[${i}].filedType must be one of ${APPEAL_VALUE_TYPES.join(', ')} (got ${JSON.stringify(x.filedType)}): an image or a file (5, 6) has no upload path here`;
        }
        if (typeof x.name !== 'string' || x.name === '' || [...x.name].length > 100) return `fieldValues[${i}].name must be the field's name (a text of at most 100 characters)`;
        if (typeof x.value !== 'string' || x.value.trim() === '') return `fieldValues[${i}].value must be a non-empty text`;
        const max = APPEAL_VALUE_MAX[x.filedType];
        if ([...x.value].length > max) return `fieldValues[${i}].value is ${[...x.value].length} characters; a field of type ${x.filedType} takes ${max}`;
        if (x.visibleRange !== undefined && !VISIBLE_RANGES.includes(x.visibleRange)) return `fieldValues[${i}].visibleRange must be one of ${VISIBLE_RANGES.join(', ')}`;
    }
    return null;
}
