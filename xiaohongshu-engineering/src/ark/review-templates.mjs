// 评价管理 · 回复模板 (the 快捷回复模版 of the 批量回复 dialog): the list, and the requests that add, change and delete one. Pure — no browser, no network.
//
// A template is a piece of text the seller keeps in the back office to paste into review replies: nobody else sees it, no money is involved, and it can be taken back
// completely (delete, or write the old text again). Page code (ark-app-item chunk 4196, component batch-replay-container; the spec read from it is in
// docs/REVERSE-ENGINEERING.md §第十九轮); the client's default `transform` is on, and these bodies have single-word keys, so the wire is the same either way:
//
//   GET    /api/edith/review/v2/seller/reply_template/query          no query, no body  → data {response: {success, error_code, message}, templates: [{id, content, …}]}
//   POST   /api/edith/review/v2/seller/reply_template/add            {content}
//   POST   /api/edith/review/v2/seller/reply_template/update         {content, id}      (in that order)
//   DELETE /api/edith/review/v2/seller/reply_template/delete?id=<id> no body
//
// The page limits: the add button shows only while there are fewer than 20 templates; the text box takes 300 characters. Whether the platform enforces the same is not known, so
// both are applied here the way the page applies them. The page ignores every answer and re-reads the list; so does this: the list decides the result. The platform's inner verdict
// (data.response.success) is read too — the outer success says 成功 even when the inner one does not.
//
// Never sent here: replying to a review (create_reply, seller_reply), appealing, pinning, selecting.

import { XhsError, usageError } from '../errors.mjs';

export const TEMPLATE_APP = 'ark-app-item';
export const TEMPLATE_PATHS = Object.freeze({
    list: 'edith:/review/v2/seller/reply_template/query',
    add: 'edith:/review/v2/seller/reply_template/add',
    update: 'edith:/review/v2/seller/reply_template/update',
    delete: 'edith:/review/v2/seller/reply_template/delete',
});
/** The page shows its add button only while there are fewer than this many templates. */
export const TEMPLATE_MAX_COUNT = 20;
/** The page's text box (max-length). */
export const TEMPLATE_MAX_CHARS = 300;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const validId = (v) => (typeof v === 'string' && v !== '') || Number.isSafeInteger(v);

/**
 * query → the templates. Strict: the inner verdict must be there and true, `templates` must be a list (present and empty for none), every template must have an id (text or whole number)
 * and a text. Only the id and the text are returned: the live answer's rows also carry the seller's account id (`_seller_id`), which is not printed or kept — the NAMES of the other
 * fields are reported in `otherFields`, never their values.
 */
export function readTemplates(data) {
    if (!isObject(data)) throw changed('回复模板: the answer\'s data is not an object');
    const inner = data.response;
    if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed('回复模板: the answer has no response.success verdict; the outer success is not enough for this service');
    if (inner.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `回复模板 answered ok but its inner response says failure (error_code ${inner.error_code ?? '-'}): ${inner.message || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
    if (!Array.isArray(data.templates)) throw changed('回复模板: the answer has no templates list; a missing list is not "no template"');
    const seen = new Set();
    const templates = data.templates.map((t, i) => {
        if (!isObject(t)) throw changed(`回复模板 ${i + 1} is not an object`);
        if (!validId(t.id)) throw changed(`回复模板 ${i + 1} has no id (a text or a whole number)`);
        if (typeof t.content !== 'string') throw changed(`回复模板 ${t.id} has no content text`);
        if (seen.has(String(t.id))) throw changed(`回复模板 id ${t.id} appears twice in one list`);
        seen.add(String(t.id));
        return { id: t.id, content: t.content };
    });
    const otherFields = [...new Set(data.templates.flatMap((t) => Object.keys(t).filter((k) => k !== 'id' && k !== 'content')))].sort();
    return { templates, count: templates.length, otherFields };
}

/** The text of a template as it will be sent: non-empty, at most the page's 300 characters. Sent as given (the page does not trim). */
export function checkContent(content) {
    if (typeof content !== 'string' || content.trim() === '') throw usageError('--content must be a text (not empty)');
    if ([...content].length > TEMPLATE_MAX_CHARS) throw usageError(`--content is ${[...content].length} characters; the page's text box takes ${TEMPLATE_MAX_CHARS}`);
    return content;
}

export const addBody = (content) => ({ content: checkContent(content) });
export function updateBody({ content, id }) {
    if (!validId(id)) throw usageError('--id is required (the template\'s id, as "xhs review-templates" lists it)');
    return { content: checkContent(content), id };
}
export function deleteQuery(id) {
    if (!validId(id) || !/^[A-Za-z0-9_-]+$/.test(String(id))) throw usageError('--id is required (the template\'s id, as "xhs review-templates" lists it)');
    return { id: String(id) };
}

const find = (templates, id) => templates.find((t) => String(t.id) === String(id)) ?? null;

/**
 * Before anything is sent. `templates` is the list now. Returns { conflict } (a reason), { atDesired } (already so) or { row } (the template a change applies to).
 * add: the page's limit of 20 → conflict; the same text already in a template → at desired (the existing template is named). update/delete: an id that is not in the list is a
 * conflict for update and "already gone" for delete.
 */
export function judgeTemplate(action, { templates, content, id }) {
    if (action === 'add') {
        if (templates.length >= TEMPLATE_MAX_COUNT) return { conflict: `there are already ${templates.length} templates: the page offers no add button from ${TEMPLATE_MAX_COUNT}` };
        const same = templates.find((t) => t.content === content);
        return same ? { atDesired: true, row: same } : {};
    }
    const row = find(templates, id);
    if (action === 'update') {
        if (!row) return { conflict: `no template has the id ${id} (xhs review-templates lists them)` };
        return row.content === content ? { atDesired: true, row } : { row };
    }
    if (action === 'delete') return row ? { row } : { atDesired: true };
    throw usageError(`--action must be add, update or delete (got "${action}")`);
}

/** What the list after the write says, in the fields the write asked for. `before` is the list before. */
export function observedAfter(action, { before, after, content, id }) {
    const count = after.length;
    if (action === 'add') {
        const known = new Set(before.map((t) => String(t.id)));
        const fresh = after.filter((t) => !known.has(String(t.id)));
        const mine = fresh.find((t) => t.content === content) ?? null;
        return { id: mine ? mine.id : null, observed: { newContent: mine ? mine.content : undefined, count } };
    }
    const row = find(after, id);
    if (action === 'update') return { id: row ? row.id : id, observed: { content: row ? row.content : undefined, count } };
    return { id, observed: { present: Boolean(row), count } };
}

/** What the write asks the list to say afterwards. */
export function requestedAfter(action, { before, content }) {
    if (action === 'add') return { newContent: content, count: before.length + 1 };
    if (action === 'update') return { content, count: before.length };
    return { present: false, count: before.length - 1 };
}
