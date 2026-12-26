// 订单 · 备注 / 插旗 (the 订单管理 list's 备注 modal, for ONE package): the request and the judgement around it. Pure — no browser, no network.
//
// A package's seller mark is a colour (六种) and a note of at most 200 characters that the seller keeps on the order: nobody but the seller's own staff and tools sees it, no money is involved, and
// it is put back by writing the old values. (Many shops' notes are written by an ERP integration — the operator of a mark says who last wrote it — so a change here is a change to what
// that system left; the old note is returned in the undo hint.) Page code (orders frontend, index chunk 130117 `order/batch_mark`; the spec read from it is in docs/REVERSE-ENGINEERING.md §第十九轮):
//
//   POST fulfillment/order/batch_mark   {packageIds: [id], uid, packageId: id, keepOriginMarkInfo: false, sellerMarkNote, sellerMarkPriority}     (transform:true: snake_case on the wire, and the orders wrapper's
//                                                                                                                                                  `bill-type: xhs` header on every request)
//   → data.res[] one row per package {success, package_id, msg}; the page tells "备注成功" or "部分操作失败" and never shows the rows' `msg`
//
// `uid` is a fresh UUID the page makes for the submit. The detail page has a second endpoint (`order/mark`, camelCase, no header, with an orderId the detail answer does not carry); it is not used.
// The read-back is the package detail's `seller_mark_info` {seller_mark_priority, seller_mark_note, operator, updated_at} — absent on a package that was never marked.

import { createHash, randomUUID } from 'node:crypto';
import { XhsError, usageError } from '../errors.mjs';

export const ORDER_MARK_PATH = 'edith:/fulfillment/order/batch_mark';
/** The header the orders wrapper puts on every request it sends. */
export const ORDER_MARK_HEADERS = Object.freeze([['bill-type', 'xhs']]);
/** The page's colours (sellerMarkPriority) and its note limit (TextArea max-length). */
export const MARK_COLOURS = Object.freeze({ 1: '灰', 2: '红', 3: '橙', 4: '绿', 5: '蓝', 6: '紫' });
export const MARK_NAMES = Object.freeze({ grey: 1, gray: 1, red: 2, orange: 3, green: 4, blue: 5, purple: 6 });
export const NOTE_MAX_CHARS = 200;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 订单 page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const packageText = /^[A-Za-z0-9_-]+$/;
const uuidText = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function checkPackageId(id) {
    if (typeof id !== 'string' || !packageText.test(id)) throw usageError('--package-id is required (the package id, as "xhs orders" shows packageId)');
    return id;
}

/** `--priority 2` or `--priority red` → 2. */
export function checkPriority(value) {
    const s = String(value ?? '').trim().toLowerCase();
    const n = /^\d+$/.test(s) ? Number(s) : MARK_NAMES[s];
    if (!Number.isInteger(n) || !Object.hasOwn(MARK_COLOURS, n)) throw usageError(`--priority must be 1..6 or a colour name: ${Object.entries(MARK_COLOURS).map(([k, v]) => `${k} ${v}`).join(' · ')} (${Object.keys(MARK_NAMES).join(', ')})`);
    return n;
}

export function checkNote(note) {
    if (typeof note !== 'string') throw usageError('--note must be a text');
    if ([...note].length > NOTE_MAX_CHARS) throw usageError(`--note is ${[...note].length} characters; the page's text box takes ${NOTE_MAX_CHARS}`);
    return note;
}

/** The request body, as the page builds it for one package (keys in its order); `uid` is a fresh UUID unless one is given (a test). */
export function markBody({ packageId, priority, note, uid = randomUUID() }) {
    return { packageIds: [checkPackageId(packageId)], uid, packageId, keepOriginMarkInfo: false, sellerMarkNote: checkNote(note), sellerMarkPriority: checkPriority(priority) };
}

/** The wire form of the body (snake_case, as the orders wrapper's `transform:true` makes it). */
export const wireMarkBody = ({ packageId, priority, note, uid }) => {
    const b = markBody({ packageId, priority, note, uid });
    return { package_ids: b.packageIds, uid: b.uid, package_id: b.packageId, keep_origin_mark_info: b.keepOriginMarkInfo, seller_mark_note: b.sellerMarkNote, seller_mark_priority: b.sellerMarkPriority };
};

export const isUuid = (v) => typeof v === 'string' && uuidText.test(v);

/**
 * The package detail's mark: { priority, colour, note, noteLength, updatedAt, operatorKnown } or null for a package never marked. Strict: a mark present without a priority 1..6 or a text note is a
 * changed shape. The operator's name (a staff member or a system) is not carried.
 */
export function readMark(detail, packageId) {
    if (!isObject(detail)) throw changed('订单详情: the answer has no fulfillment_package object');
    if (detail.package_id !== packageId) throw changed(`订单详情: the answer is about package ${JSON.stringify(detail.package_id)}, not the one asked for; nothing is judged on it`);
    const m = detail.seller_mark_info;
    if (m === undefined || m === null) return null;
    if (!isObject(m)) throw changed('订单详情: seller_mark_info is not an object');
    if (!Number.isInteger(m.seller_mark_priority) || !Object.hasOwn(MARK_COLOURS, m.seller_mark_priority)) throw changed(`订单详情: seller_mark_priority ${JSON.stringify(m.seller_mark_priority)} is not one of 1..6`);
    if (typeof m.seller_mark_note !== 'string') throw changed('订单详情: seller_mark_note is not a text');
    return {
        priority: m.seller_mark_priority, colour: MARK_COLOURS[m.seller_mark_priority], note: m.seller_mark_note, noteLength: [...m.seller_mark_note].length,
        updatedAt: typeof m.updated_at === 'string' ? m.updated_at : null, operatorKnown: typeof m.operator === 'string' && m.operator !== '',
    };
}

/**
 * What the mark will be, from the options and the mark now: a field not given keeps what it has. The page needs a colour: a package never marked and no --priority given is a usage error
 * (the page: 请选择一个标记). Returns { priority, note }.
 */
export function targetMark({ current, priority, note }) {
    const p = priority !== undefined ? checkPriority(priority) : current?.priority;
    if (p === undefined) throw usageError('this package has no mark yet: give --priority (the page asks 请选择一个标记)');
    const n = note !== undefined ? checkNote(note) : (current?.note ?? '');
    return { priority: p, note: n };
}

/** Before anything is sent: the mark it already is → at desired. */
export function judgeMark({ current, target }) {
    return current && current.priority === target.priority && current.note === target.note ? { atDesired: true } : {};
}

/** The note is compared by a short digest, so that a mismatch can be reported without printing either text. */
export const noteDigest = (note) => createHash('sha256').update(note, 'utf8').digest('hex').slice(0, 12);
export const requestedAfter = (target) => ({ priority: target.priority, noteDigest: noteDigest(target.note) });
export const observedAfter = (mark) => ({ priority: mark ? mark.priority : undefined, noteDigest: mark ? noteDigest(mark.note) : undefined });

/**
 * The rows of the answer's `res`: the one for this package that says it failed, in the platform's words. A row without a package id is ignored, as the page ignores it (neither success nor
 * failure); a package with no row at all is left to the read-back.
 */
export function failureOfRes(data, packageId) {
    const rows = data?.res;
    if (rows === undefined || rows === null) return null;
    if (!Array.isArray(rows)) return 'res has a shape nobody has seen';
    const mine = rows.filter((r) => isObject(r) && (r.package_id ?? r.packageId) === packageId);
    const bad = mine.find((r) => r.success !== true);
    return bad ? `${packageId}: ${bad.msg || '(no message)'}` : null;
}
