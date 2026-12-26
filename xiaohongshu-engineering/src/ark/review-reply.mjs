// 评价管理 · 回复评价 (the 评价列表 row's 「回复评价」 button and the modal behind it): one review as the page re-reads it, and the request that replies to it. Pure — no browser, no network.
//
// Page code (ark-app-item chunk 4196, component ReviewReply; the spec read from it is in docs/REVERSE-ENGINEERING.md §第十九轮). A reply is the SELLER's text under a buyer's review: it is
// shown to the buyer and on the product page once the platform's audit passes it (the page maps a reply's status to 1 审核中 / 2 审核通过 / 3 审核拒绝), nobody can edit or delete it from
// the page, and it costs nothing. The page has no "reply once" rule of its own: whether a review can be replied to is decided by the SERVER, which sends the row's button list — a button of
// type 9 (回复评价) that is not disabled.
//
//   GET  review/seller/get_review_info_by_review_id?review_id=<id>&review_type=<type>   → data {review_info, button_list, sku_info, tags, user_info}   (the page's own refresh of one row)
//   POST review/seller_reply   {review_id: [<id>], content: {text}}                      (the page's default `transform`: snake_case on the wire; ONE id for a single reply)
//
// The batch form of the same endpoint (the 批量回复 dialog) adds `seller_id` — the account's own id — and a list of ids; it is not built. What is never read or returned by default: the
// buyer (`user_info`: name and avatar), the review's text and images, the text of the replies (the seller's own, public, but kept with --raw like the list's); their lengths and counts are.

import { XhsError, usageError } from '../errors.mjs';

export const REVIEW_APP = 'ark-app-item';
export const INFO_PATH = 'edith:/review/seller/get_review_info_by_review_id';
export const REPLY_PATH = 'edith:/review/seller_reply';
/** The page's text box: a reply has at most this many characters (max-length 300). */
export const REPLY_MAX_CHARS = 300;
/** The server sends the buttons of a row; the reply button is type 9, the appeal button type 7. */
export const REPLY_BUTTON = 9;
export const REPLY_STATUS = Object.freeze({ 1: '审核中', 2: '审核通过', 3: '审核拒绝' });
/** A reply the platform has not refused: under audit or through it. */
export const REPLY_LIVE = Object.freeze([1, 2]);

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 评价管理 page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => typeof v === 'number' && Number.isInteger(v);
const idText = /^[A-Za-z0-9_-]+$/;
/** The platform's times here are milliseconds (the list's are seconds): read both by size, shown as Beijing time. */
const beijing = (t) => new Date((t > 1e11 ? t : t * 1000) + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);

export function checkReviewId(id) {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError('--review-id is required (the review\'s id, as "xhs reviews --view list" shows it)');
    return id;
}
export function checkReviewType(type) {
    const n = typeof type === 'number' ? type : /^\d+$/.test(String(type ?? '').trim()) ? Number(String(type).trim()) : NaN;
    if (!Number.isInteger(n) || n < 0) throw usageError('--review-type is required (the number the review has in "xhs reviews --view list": reviewType)');
    return n;
}
export function checkReplyText(text) {
    if (typeof text !== 'string' || text.trim() === '') throw usageError('--text is required (the reply, not empty)');
    if ([...text].length > REPLY_MAX_CHARS) throw usageError(`--text is ${[...text].length} characters; the page's text box takes ${REPLY_MAX_CHARS}`);
    return text;
}

/** The query the page sends to re-read one row (its camelCase params become snake_case on the wire). */
export const infoQuery = ({ reviewId, reviewType }) => ({ review_id: checkReviewId(reviewId), review_type: checkReviewType(reviewType) });

/** The single reply request, as the page builds it: one id in a list, the text in `content`. */
export const replyBody = ({ reviewId, text }) => ({ review_id: [checkReviewId(reviewId)], content: { text: checkReplyText(text) } });

/**
 * The single-review read → what is needed to reply and to judge the reply. Strict: `review_info` must be this review (`review_id` equal), its type, scores, time and `descendants` must be
 * there, `button_list` a list of buttons. The buyer (`user_info`) is never carried; the review's text and images and the replies' text are carried only as lengths and counts, plus the
 * replies' text itself in `repliesText` for the judgement (the caller does not print it without --raw).
 */
export function readReviewInfo(data, { reviewId }) {
    if (!isObject(data)) throw changed('评价: the answer\'s data is not an object');
    const info = data.review_info;
    if (!isObject(info)) throw changed('评价: the answer has no review_info object');
    if (info.review_id !== reviewId) throw changed(`评价: the answer is about review ${JSON.stringify(info.review_id)}, not the one asked for; nothing is judged on it`);
    if (!whole(info.review_type)) throw changed('评价: review_info.review_type is not a whole number');
    if (!whole(info.create_time) || info.create_time <= 0) throw changed('评价: review_info.create_time is not a time');
    for (const f of ['sku_score', 'logistics_score', 'service_score']) if (!whole(info[f]) || info[f] < 0 || info[f] > 5) throw changed(`评价: review_info.${f} is not a score of 0..5 stars`);
    if (!isObject(info.content)) throw changed('评价: review_info.content is not an object');
    const text = info.content.text ?? '';
    const images = info.content.images ?? [];
    if (typeof text !== 'string' || !Array.isArray(images)) throw changed('评价: review_info.content.text / images are not a string / a list');
    if (!Array.isArray(info.descendants)) throw changed('评价: review_info.descendants is not a list; a missing list is not "no reply"');
    if (!Array.isArray(data.button_list)) throw changed('评价: the answer has no button_list; whether the review can be replied to is not known');
    const replies = info.descendants.map((d, i) => {
        if (!isObject(d) || !isObject(d.content) || typeof d.content.text !== 'string') throw changed(`评价 ${reviewId}: reply ${i + 1} has no content.text`);
        if (!whole(d.status)) throw changed(`评价 ${reviewId}: reply ${i + 1} has no whole-number status`);
        if (!whole(d.create_time) || d.create_time <= 0) throw changed(`评价 ${reviewId}: reply ${i + 1} has no time`);
        return { status: d.status, statusName: REPLY_STATUS[d.status] ?? `状态 ${d.status}`, createdAt: beijing(d.create_time), textLength: [...d.content.text].length, text: d.content.text };
    });
    const buttons = data.button_list.map((b, i) => {
        if (!isObject(b) || !whole(b.button_type)) throw changed(`评价 ${reviewId}: button ${i + 1} has no button_type`);
        if (b.disabled !== 0 && b.disabled !== 1) throw changed(`评价 ${reviewId}: button ${i + 1} (type ${b.button_type}) has no disabled flag of 0 or 1`);
        return { type: b.button_type, text: typeof b.text === 'string' ? b.text : null, disabled: b.disabled, status: b.status ?? null };
    });
    const reply = buttons.find((b) => b.type === REPLY_BUTTON) ?? null;
    return {
        reviewId, reviewType: info.review_type, createdAt: beijing(info.create_time), anonymous: info.anonymous ?? null,
        scores: { sku: info.sku_score, logistics: info.logistics_score, service: info.service_score },
        text: { length: [...text].length }, images: { count: images.length }, tagCount: Array.isArray(data.tags) ? data.tags.length : null,
        replies, buttons, replyButton: reply, canReply: Boolean(reply) && reply.disabled === 0,
    };
}

/**
 * Before anything is sent. Returns { conflict } (a reason), { atDesired, row } (this very text is already a live reply) or {}.
 * A review whose 回复评价 button is missing or disabled is the platform saying no; nothing is sent to it.
 */
export function judgeReply({ review, text }) {
    const same = review.replies.find((r) => r.text === text && REPLY_LIVE.includes(r.status));
    if (same) return { atDesired: true, row: same };
    if (!review.replyButton) return { conflict: 'the platform shows no 回复评价 button on this review: it cannot be replied to' };
    if (review.replyButton.disabled !== 0) return { conflict: 'the platform shows the 回复评价 button of this review disabled (a review without text cannot be replied to, and the platform decides the rest)' };
    return {};
}

/** What the re-read says about the new reply: one more reply than before, with this text, that the platform has not refused. */
export function observedAfter({ before, after, text }) {
    const mine = after.replies.filter((r) => r.text === text);
    const fresh = mine.length > before.replies.filter((r) => r.text === text).length ? mine[mine.length - 1] : null;
    return {
        observed: { replyCount: after.replies.length, newReplyStatus: fresh ? (REPLY_LIVE.includes(fresh.status) ? 'live' : fresh.statusName) : undefined },
        reply: fresh,
    };
}

export const requestedAfter = ({ before }) => ({ replyCount: before.replies.length + 1, newReplyStatus: 'live' });
