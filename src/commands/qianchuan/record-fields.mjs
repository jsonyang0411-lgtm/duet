// The field readers the 千川 audit / repair / pre-audit reads share (audit-suggestions, ai-repair-tasks, pre-audit-tasks): each reads ONE field of a record the
// page's code reads, by the page's own reading — absent or null is null (the page shows nothing), and a value of another kind is SCHEMA_MISMATCH naming the record
// (`label`) and the field: a renamed or retyped field is never read as "none". Not a command: it exports no `run`.

import { mismatch } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';

/** Unix seconds this tool accepts as a time: 2001-01-01 … 2100-01-01 UTC (a time in milliseconds falls outside, and is refused). */
export const SECONDS_MIN = 978307200;
export const SECONDS_MAX = 4102444800;

const shown = (v) => (typeof v === 'string' ? JSON.stringify(v.slice(0, 20)) : kindOf(v));

export function optionalObject(obj, field, what, label) {
    const v = obj[field];
    if (v !== undefined && v !== null && !isObject(v)) throw mismatch(what, `${label}: "${field}" is ${kindOf(v)}, not an object`);
    return v ?? null;
}

export function optionalList(obj, field, what, label) {
    const v = obj[field];
    if (v !== undefined && v !== null && !Array.isArray(v)) throw mismatch(what, `${label}: "${field}" is ${kindOf(v)}, not a list`);
    return v ?? null;
}

/** A code or a small count sent as a JSON whole number. */
export function optionalInt(obj, field, what, label) {
    const v = obj[field];
    if (v !== undefined && v !== null && !Number.isSafeInteger(v)) throw mismatch(what, `${label}: "${field}" is ${kindOf(v)}, not a whole number`);
    return v ?? null;
}

/** A text the page shows (a name, a reason …). */
export function optionalText(obj, field, what, label) {
    const v = obj[field];
    if (v !== undefined && v !== null && typeof v !== 'string') throw mismatch(what, `${label}: "${field}" is ${kindOf(v)}, not text`);
    return v ?? null;
}

export function optionalBool(obj, field, what, label) {
    const v = obj[field];
    if (v !== undefined && v !== null && typeof v !== 'boolean') throw mismatch(what, `${label}: "${field}" is ${kindOf(v)}, not true/false`);
    return v ?? null;
}

/**
 * An id the page shows or sends back (a plan, a material, a task …): absent, null or "" is null (the page shows nothing); text is kept as sent; a whole number this
 * tool can hold exactly becomes its digits; anything else — a number above 2^53 (its digits are already lost), true / false, an object, a list — is SCHEMA_MISMATCH.
 */
export function optionalId(obj, field, what, label) {
    const v = obj[field];
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string') return v;
    if (Number.isSafeInteger(v)) return String(v);
    throw mismatch(what, `${label}: "${field}" is ${typeof v === 'number' ? `the number ${v}, which this tool cannot hold exactly` : kindOf(v)}, not an id`);
}

/** A number the page formats or compares (a time inside a video, a wait in seconds): a JSON number or a number as text, kept as sent. */
export function optionalNumber(obj, field, what, label) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    const ok = typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v));
    if (!ok) throw mismatch(what, `${label}: "${field}" is ${kindOf(v)}, not a number`);
    return v;
}

/**
 * A time the page shows as dayjs(v * 1000): Unix seconds as a whole number or digits, between 2001 and 2100, returned as digits; 0, "0", absent or null is no time
 * (null). Milliseconds, a date text or anything else is SCHEMA_MISMATCH.
 */
export function unixSeconds(obj, field, what, label) {
    const v = obj[field];
    if (v === undefined || v === null || v === 0 || v === '0') return null;
    const text = typeof v === 'string' && /^\d{1,12}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v > 0 ? String(v) : null;
    if (text === null || Number(text) < SECONDS_MIN || Number(text) > SECONDS_MAX) {
        throw mismatch(what, `${label}: "${field}" is ${shown(v)}, not a Unix time in seconds (2001–2100)`);
    }
    return text;
}

/** A count: a whole number of 0 or more, or digits (up to 15 of them). `label` names the value in the message. */
export function countValue(v, what, label) {
    if (Number.isSafeInteger(v) && v >= 0) return v;
    if (typeof v === 'string' && /^\d{1,15}$/.test(v)) return Number(v);
    throw mismatch(what, `${label} is ${shown(v)}, not a count`);
}
