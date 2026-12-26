// 短信管理 · 新建 / 删除短信模板 (the legacy `ark` frontend's /ark/ecrm/short_messages page): the page's body builder, the page's own validators and the read-back rules. Pure — no browser,
// no network.
//
// A template is the words of a short message the seller keeps so that a later 运营计划 can send it. Submitting one puts it into the platform's review ("提交成功，将于24h(工作日)内审核完成":
// status 0 待审核 → 1 已通过 or 2 已拒绝); nothing is sent to any buyer and nothing is charged by making, keeping or deleting one — a message goes out only when a PLAN uses an approved
// template, and that is another write this tool does not build. The test send (POST crm/sms_test_send) sends a REAL message to the phone numbers typed and is never built or called.
//
// Page code (ark chunk ark-ecrm.49db4e18.js: the API module 68528 and the page ShortMessageManagement @134400–152800; the constants are module 6206 of index.f2478e1e.js @378900–391400).
// The create is `transform:false`, the delete has no `transform` option and single-word keys, so the keys on the wire are the code's:
//
//   POST   /api/edith/crm/sms_template?from=ark             {name, content}                                   (V: post(key, body, {transform: false, params: {from: "ark"}}))
//   DELETE /api/edith/crm/sms_template?from=ark&id=<id>     no body                                           ($: del(key, {}, {params: {from: "ark", id}}))
//
// How the page makes the body (ShortMessageCustomizationModal.handleConfirm, @140586): `name` is the 模板标题 as typed; `content` is
//
//     signature + plainText + " " + "拒收请回复R"      then every variable the seller sees is rewritten to the platform's placeholder, and the text is trimmed
//
// where signature is `【小红书】「<the login's sellerName>」` (the 店铺签名 box: required, disabled, prefilled), plainText is the 短信内容 box's text with the spaces around {短链接} forced to
// exactly one on each side, and the rewrite table is {店铺名称} → $shopName$, {优惠券} → $discount$, {小红书昵称} → $nickname$, {短链接} → $shortLink$ (case-insensitive). The modal offers two
// variables only: {短链接} (required: "模板内容必须包含短链接变量") and {小红书昵称}; the other two are in the table but are never offered, so they are not built here.
//
// The page's limits (the boxes' own, read from the code; whether the platform enforces the same is not known): 模板标题 at most 20 characters (N2), 短信内容 at most 200 (vF; the box stops
// typing at 200), every box at least 3 characters ("最少输入3个字符"); the 店铺签名 box says 20 (GP) but is prefilled, so a longer signature is warned about, not refused.
//
// The page offers 删除 only for a template whose status is 2 (已拒绝, `isDeletable: status === Hx`): that is the rule here too. Whether the platform would also delete a template in review
// or an approved one is not known, and this tool does not try.

import { XhsError, usageError } from '../errors.mjs';

export const SMS_APP = 'ark';
export const SMS_TEMPLATE_PATH = 'edith:/crm/sms_template';
/** The page's `from` query value on both calls. */
export const SMS_FROM = 'ark';

/** 模板标题 box (N2). */
export const TITLE_MAX = 20;
/** 短信内容 box (vF). */
export const TEXT_MAX = 200;
/** 店铺签名 box (GP): the page's number, a warning here. */
export const SIGNATURE_MAX = 20;
/** `notEmpty` of every box: 最少输入3个字符. */
export const MIN_CHARS = 3;
export const UNSUBSCRIBE = '拒收请回复R';
export const SIGNATURE_PREFIX = '【小红书】「';
export const SIGNATURE_SUFFIX = '」';

export const LINK_VARIABLE = '{短链接}';
export const NICKNAME_VARIABLE = '{小红书昵称}';
export const WIRE_LINK = '$shortLink$';
export const WIRE_NICKNAME = '$nickname$';
/** In the page's rewrite table but never offered by the modal: refused in --text. */
export const NOT_OFFERED = Object.freeze(['{店铺名称}', '{优惠券}']);
const REWRITE = Object.freeze([['{店铺名称}', '$shopName$'], ['{优惠券}', '$discount$'], [NICKNAME_VARIABLE, WIRE_NICKNAME], [LINK_VARIABLE, WIRE_LINK]]);

/** The review status of a template (constants 6206: k / L / R; D names them). */
export const STATUS = Object.freeze({ PENDING: 0, APPROVED: 1, REJECTED: 2 });
export const STATUS_NAMES = Object.freeze({ 0: '待审核', 1: '已通过', 2: '已拒绝' });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]+$/;
// the page treats a falsy id as "the template has no id" (要删除的模板缺少id): 0 is no id
const validId = (v) => (typeof v === 'string' && ID.test(v)) || (Number.isSafeInteger(v) && v > 0);
const sameId = (a, b) => String(a) === String(b);
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/;

// ── the page's text rules ──

/** The page's NN: the display variables → the platform's placeholders, trimming after each step. */
export function toWire(text) {
    if (typeof text !== 'string') return '';
    return REWRITE.reduce((acc, [shown, wire]) => acc.replace(new RegExp(escapeRegExp(shown), 'gi'), () => wire).trim(), text);
}

/** The page's o$ (the list's display of a stored content): placeholders → the variables a seller reads. */
export function toDisplay(text) {
    if (typeof text !== 'string') return '';
    return REWRITE.reduce((acc, [shown, wire]) => acc.replace(new RegExp(escapeRegExp(wire), 'gi'), () => shown).trim(), text);
}

/** The signature the page prefills: 【小红书】「<店铺名>」. */
export const signatureOf = (shopName) => `${SIGNATURE_PREFIX}${shopName}${SIGNATURE_SUFFIX}`;

/**
 * The content the page sends: the signature, the text with exactly one space either side of {短链接}, one space and 拒收请回复R, every variable rewritten to its placeholder.
 * `text` is the plain text of the 短信内容 box (the page strips the chips' HTML to text; here it is given as text).
 */
export function composeContent({ signature, text }) {
    const link = new RegExp(`\\s*(${escapeRegExp(LINK_VARIABLE)})\\s*`, 'gi');
    return toWire(`${signature}${text.replace(link, ' $1 ')} ${UNSUBSCRIBE}`);
}

/** --title: the 模板标题 box. */
export function checkTitle(value) {
    if (typeof value !== 'string' || value.trim() === '') throw usageError('--title is required (the 模板标题)');
    if (/[\r\n]/.test(value)) throw usageError('--title must be one line');
    if (value.length < MIN_CHARS) throw usageError(`--title is ${value.length} character(s); the page asks for at least ${MIN_CHARS} (最少输入3个字符)`);
    if (value.length > TITLE_MAX) throw usageError(`--title is ${value.length} characters; the page's 模板标题 box takes ${TITLE_MAX}`);
    return value;
}

/** --text: the 短信内容 box — what is typed, with {短链接} (required) and optionally {小红书昵称}. */
export function checkText(value) {
    if (typeof value !== 'string' || value.trim() === '') throw usageError('--text is required (the 短信内容 as typed in the box, with {短链接} in it)');
    if (CONTROL.test(value)) throw usageError('--text must be text (it has a control character)');
    if (value.length > TEXT_MAX) throw usageError(`--text is ${value.length} characters; the page's 短信内容 box takes ${TEXT_MAX}`);
    if (!value.includes(LINK_VARIABLE)) throw usageError(`--text must contain ${LINK_VARIABLE}: the page does not submit a template without the short-link variable (模板内容必须包含短链接变量); a typed link cannot wake the app`);
    for (const v of NOT_OFFERED) {
        if (value.includes(v)) throw usageError(`--text contains ${v}: the page's modal offers only ${LINK_VARIABLE} and ${NICKNAME_VARIABLE} (the rewrite table has ${v}, but no way to put it in), so it is not built here`);
    }
    const stray = value.match(/\$[A-Za-z]+\$/g);
    if (stray) throw usageError(`--text contains ${[...new Set(stray)].join(' ')}: write the variables as ${LINK_VARIABLE} / ${NICKNAME_VARIABLE}; the placeholders are made by the page's rewrite`);
    return value;
}

/**
 * --shop-name: the name the page signs with (the login's sellerName, which this tool does not look up). The signature box says 20 characters in all and is prefilled, so a longer one is
 * a warning in the command; the only refusal is this tool's own sanity bound (a "name" of more than 100 characters is a slip, not a shop name — not a rule of the platform).
 */
export const SHOP_NAME_SANITY_MAX = 100;
export function checkShopName(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (name === '') throw usageError('--shop-name is required: the page signs a template 【小红书】「<店铺名>」 with the login\'s shop name, which this tool does not read (it is an account identifier)');
    if (/[\r\n]/.test(name) || CONTROL.test(name)) throw usageError('--shop-name must be one line of text');
    if (name.length > SHOP_NAME_SANITY_MAX) throw usageError(`--shop-name is ${name.length} characters; the signature box says ${SIGNATURE_MAX} in all, and more than ${SHOP_NAME_SANITY_MAX} is not a shop name`);
    return name;
}

export const createQuery = () => ({ from: SMS_FROM });
export const deleteQuery = (id) => {
    if (!validId(id) || !ID.test(String(id))) throw usageError('--id is required (the template\'s id, as "xhs sms-templates --raw" lists it)');
    return { from: SMS_FROM, id: String(id) };
};
/** The create body, as the page builds it: `name` then `content`. */
export const createBody = ({ title, content }) => ({ name: title, content });

// ── reading the list ──

/**
 * The fields of a template row this tool reads (the 短信管理 table's columns and the status cell's two reasons; `bizType`, `updateTime` and `custom` were seen on a real row, 2026-10-15,
 * VALIDATION F54). `sellerId` is on the row too and is deliberately not read: the account's own id is not output.
 */
const KNOWN_FIELDS = Object.freeze(['id', 'name', 'content', 'status', 'createTime', 'comment', 'riskWords', 'updateTime', 'bizType', 'custom']);

/**
 * `GET crm/sms_template` → the templates. Strict: `count` and `smsTemplates` must be there (a missing list is not "no template"); every row needs an id, a title (name), a content text and a
 * numeric status — the page's table columns and its `status === 2` test. One real row has been seen (a template this tool made, in review): its keys were sellerId, status, id, name,
 * content, bizType, createTime, updateTime, custom. The names of fields this reading does not know (sellerId among them) are reported, never their values.
 */
export function readSmsTemplates(data) {
    if (!isObject(data)) throw changed('短信模板: the answer\'s data is not an object');
    if (!Number.isInteger(data.count) || data.count < 0) throw changed(`短信模板: count ${JSON.stringify(data.count)} is not a row count`);
    if (!Array.isArray(data.smsTemplates)) throw changed('短信模板: the answer has no smsTemplates list; a missing list is not "no template"');
    const seen = new Set();
    const rows = data.smsTemplates.map((t, i) => {
        if (!isObject(t)) throw changed(`短信模板 ${i + 1} is not an object`);
        if (!validId(t.id)) throw changed(`短信模板 ${i + 1} has no usable id (letters, digits, _ and -, or a whole number)`);
        if (typeof t.name !== 'string') throw changed(`短信模板 ${t.id} has no name (the 模板名称 column)`);
        if (typeof t.content !== 'string') throw changed(`短信模板 ${t.id} has no content text (the 模板内容 column)`);
        if (!Number.isInteger(t.status)) throw changed(`短信模板 ${t.id} has no numeric status (the 审核状态 column)`);
        if (seen.has(String(t.id))) throw changed(`短信模板 id ${t.id} appears twice in one list`);
        seen.add(String(t.id));
        return {
            id: t.id, name: t.name, content: t.content, status: t.status, statusName: STATUS_NAMES[t.status] ?? null,
            createTime: Number.isInteger(t.createTime) && t.createTime >= 0 ? t.createTime : null,
            updateTime: Number.isInteger(t.updateTime) && t.updateTime >= 0 ? t.updateTime : null,
            comment: typeof t.comment === 'string' ? t.comment : null, riskWords: t.riskWords ?? null,
            bizType: Number.isInteger(t.bizType) ? t.bizType : null, custom: typeof t.custom === 'boolean' ? t.custom : null,
        };
    });
    const otherFields = [...new Set(data.smsTemplates.flatMap((t) => Object.keys(t).filter((k) => !KNOWN_FIELDS.includes(k))))].sort();
    return { total: data.count, rows, otherFields };
}

/**
 * Why a rejected template was rejected, in the page's own words (StatusCell.sensitiveText): the row's `comment`, else the sensitive words of `riskWords` (a JSON list of
 * {word_value}), else 未知原因. Null for a template that is not rejected.
 */
export function reviewNote(row) {
    if (row.status !== STATUS.REJECTED) return null;
    if (typeof row.comment === 'string' && row.comment.trim() !== '') return row.comment;
    let words = [];
    try {
        const parsed = typeof row.riskWords === 'string' ? JSON.parse(row.riskWords) : row.riskWords;
        words = Array.isArray(parsed) ? parsed : [];
    } catch { /* the page ignores risk words that are not JSON */ }
    const list = words.map((w) => (isObject(w) ? w.word_value : undefined)).filter((w) => typeof w === 'string' && w !== '');
    return list.length ? `包含敏感词： ${list.join(',')}` : '未知原因';
}

// ── judging and reading back ──

/**
 * Before anything is sent. create: a template with the same title and the same stored text that is in review or approved is already there (a rejected one is not "the desired state": the
 * same words may be submitted again). delete: an id that is not in the list is already gone; the page offers 删除 only for 已拒绝, so a template in any other state is a conflict.
 */
export function judgeSmsTemplate(action, { rows, title, content, id }) {
    if (action === 'create') {
        const same = rows.find((r) => r.name === title && toWire(r.content) === content && r.status !== STATUS.REJECTED);
        return same ? { atDesired: true, row: same } : {};
    }
    const row = rows.find((r) => sameId(r.id, id)) ?? null;
    if (!row) return { atDesired: true };
    if (row.status !== STATUS.REJECTED) {
        return {
            row,
            conflict: `template ${id} is ${STATUS_NAMES[row.status] ?? `in status ${row.status}`}: the page offers 删除 only for a 已拒绝 template (status 2). Whether the platform would also delete one that is in review or approved is not known `
                + 'and this tool does not try; nothing was sent',
        };
    }
    return { row };
}

/** What the fields after the write must be (a flat object `compareFields` can compare). */
export function requestedAfter(action, { before, title, content }) {
    if (action === 'create') return { nameOfNew: title, contentOfNew: content, count: before.length + 1 };
    return { present: false, count: before.length - 1 };
}

/** What the list after the write says: the new template (an id that was not there, with the title and the stored text) or the id's presence. */
export function observedAfter(action, { before, after, title, content, id }) {
    const count = after.length;
    if (action === 'create') {
        const known = new Set(before.map((r) => String(r.id)));
        // the new template with this title and this stored text; failing that, a new template with this title and other text — it is the one just made, the text it was stored as is
        // what the row then shows as "read back differently" (and its id is known to the undo hint) rather than "not found"
        const fresh = after.filter((r) => !known.has(String(r.id)) && r.name === title);
        const mine = fresh.find((r) => toWire(r.content) === content) ?? fresh[0] ?? null;
        return {
            id: mine ? mine.id : null,
            observed: { nameOfNew: mine ? mine.name : undefined, contentOfNew: mine ? toWire(mine.content) : undefined, count },
            info: mine ? { templateId: String(mine.id), status: mine.status, statusName: STATUS_NAMES[mine.status] ?? null, ...(reviewNote(mine) ? { reviewNote: reviewNote(mine) } : {}) } : undefined,
        };
    }
    return { id: String(id), observed: { present: after.some((r) => sameId(r.id, id)), count } };
}

// ── the registry's body checks (src/write-guard.mjs) ──

const SIGNATURE_LEAD = new RegExp(`^${escapeRegExp(SIGNATURE_PREFIX)}[^${escapeRegExp(SIGNATURE_SUFFIX)}]+${escapeRegExp(SIGNATURE_SUFFIX)}`);

/** The page's create: ?from=ark and a body {name, content} in the page's shape. A problem text or null. */
export function smsTemplateCreateProblem(b, q = {}) {
    if (q.from !== SMS_FROM) return `the query must carry from=${SMS_FROM}, as the page's create does (got ${JSON.stringify(q.from)})`;
    const extra = Object.keys(b).filter((k) => k !== 'name' && k !== 'content');
    if (extra.length) return `the body carries ${extra.join(', ')}: the page's create has only name and content`;
    if (typeof b.name !== 'string' || b.name.trim() === '') return 'name must be a non-empty text (the 模板标题)';
    if (/[\r\n]/.test(b.name)) return 'name must be one line';
    if (b.name.length < MIN_CHARS) return `name is ${b.name.length} character(s); the page asks for at least ${MIN_CHARS}`;
    if (b.name.length > TITLE_MAX) return `name is ${b.name.length} characters; the page's 模板标题 box takes ${TITLE_MAX}`;
    if (typeof b.content !== 'string') return 'content must be a text';
    if (!SIGNATURE_LEAD.test(b.content)) return `content must begin with the signature ${SIGNATURE_PREFIX}<店铺名>${SIGNATURE_SUFFIX}, as the page composes it`;
    if (!b.content.endsWith(` ${UNSUBSCRIBE}`)) return `content must end with " ${UNSUBSCRIBE}", as the page composes it`;
    if (b.content !== b.content.trim()) return 'content must be trimmed, as the page sends it';
    if (!b.content.includes(WIRE_LINK)) return `content must contain ${WIRE_LINK} (the short-link variable: the page's 模板内容必须包含短链接变量)`;
    for (const shown of [LINK_VARIABLE, NICKNAME_VARIABLE, ...NOT_OFFERED]) {
        if (b.content.includes(shown)) return `content still holds the variable ${shown}: the page rewrites every variable to its placeholder before it sends`;
    }
    const placeholders = [...new Set(b.content.match(/\$[A-Za-z]+\$/g) ?? [])];
    const stray = placeholders.filter((p) => p !== WIRE_LINK && p !== WIRE_NICKNAME);
    if (stray.length) return `content carries ${stray.join(' ')}: the page's modal offers only ${WIRE_LINK} and ${WIRE_NICKNAME}`;
    return null;
}

/** The page's delete: ?from=ark&id=<id> and no body. */
export function smsTemplateDeleteProblem(q = {}) {
    if (q.from !== SMS_FROM) return `the query must carry from=${SMS_FROM}, as the page's delete does (got ${JSON.stringify(q.from)})`;
    return typeof q.id === 'string' && ID.test(q.id) ? null : 'id must be the template\'s id (letters, digits, _ and -)';
}
