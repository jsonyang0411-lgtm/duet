// Shared readers of the fulfillment guarantee and configuration answers (the S2 package: freight-insurance, fulfillment-programs, logistics-tools). Pure — no browser, no network.
//
// What the platform's answers of this area do (seen live 2026-10-13 on the account the commands were built on, docs/VALIDATION.md):
//   - the same answer mixes snake_case and camelCase keys (get_seller_carriage_insurance_v2: carriage_insurance_enabled next to itemOpenCount; fake_one_compensate_four:
//     fake_one_compensate_ten_updateTime next to update_time), so a reader names the key the answer really has;
//   - text is sent in a small markup the page renders: `{{ "type": "text", "content": "…" }}` segments, with `link` and `highlight` types (dslText turns it into plain text);
//   - an `update_time` of a program that was never set is the time of the request itself (three answers, three reads, each within seconds of the request), so it is not a
//     "last changed" time: the readers say so when it is that close to the clock (isRequestTime);
//   - an unknown id is answered like a known one without a record (carraige_insurance), so an absent record is never read as "this package has none" without saying what it is.

import { XhsError } from '../errors.mjs';

export const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `value` must be a plain object. */
export function objectOf(value, what) {
    if (!isObject(value)) throw changed(`${what} answered without a data object`);
    return value;
}

/** A required boolean: absent or another type is a changed answer, never "false". */
export function boolOf(o, key, what) {
    if (typeof o[key] !== 'boolean') throw changed(`${what}: "${key}" is not a boolean (${o[key] === undefined ? 'absent' : typeof o[key]}); a missing flag is not "false"`);
    return o[key];
}

/** A required finite number. */
export function numberOf(o, key, what) {
    if (typeof o[key] !== 'number' || !Number.isFinite(o[key])) throw changed(`${what}: "${key}" is not a number (${o[key] === undefined ? 'absent' : typeof o[key]}); a missing count is not zero`);
    return o[key];
}

/** A required string (empty allowed unless `nonEmpty`). */
export function stringOf(o, key, what, { nonEmpty = false } = {}) {
    if (typeof o[key] !== 'string' || (nonEmpty && o[key].trim() === '')) throw changed(`${what}: "${key}" is not ${nonEmpty ? 'a non-empty ' : 'a '}string (${o[key] === undefined ? 'absent' : typeof o[key]})`);
    return o[key];
}

/** A list the answer must carry (an empty list that is present is a real empty result; an absent one is a changed answer). */
export function listOf(o, key, what) {
    if (!Array.isArray(o[key])) throw changed(`${what}: "${key}" is not a list (${o[key] === undefined || o[key] === null ? 'absent' : typeof o[key]}); a missing list is not an empty result`);
    return o[key];
}

/** An optional field: undefined when absent (or null); a value of the wrong type is a changed answer. */
export function optional(o, key, type, what) {
    const v = o[key];
    if (v === undefined || v === null) return undefined;
    if (type === 'number' ? (typeof v !== 'number' || !Number.isFinite(v)) : typeof v !== type) throw changed(`${what}: "${key}" is not a ${type} (${typeof v})`);
    return v;
}

/** The keys of `o` that a reader does not know, sorted — a new field is reported by name and never silently dropped or guessed. */
export function unknownKeys(o, known) {
    const set = new Set(known);
    return Object.keys(o).filter((k) => !set.has(k)).sort();
}

const beijingText = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);

/** A millisecond timestamp the answer carries, as { ms, beijing } (Beijing time, no zone in the text). */
export function stamp(ms) {
    return { ms, beijing: beijingText(ms) };
}

/** How close to the request an `update_time` must be to be called "the time of the request" (the three answers seen were within about five seconds). */
export const REQUEST_TIME_TOLERANCE_MS = 120000;

/** { ms, beijing, isRequestTime }: isRequestTime is true when the stamp is within the tolerance of `now`, i.e. it says nothing about when anything was changed. */
export function updateStamp(ms, now) {
    const s = stamp(ms);
    return { ...s, isRequestTime: now instanceof Date ? Math.abs(now.getTime() - ms) <= REQUEST_TIME_TOLERANCE_MS : null };
}

/**
 * The markup the pages render: text with `{{ "type": "text", "color": …, "content": "…" }}` segments (the page takes what is between `{{` and `}}` and parses it as the
 * body of a JSON object). Returns the plain text (a segment becomes its `content`, the text between segments stays), the links it carried and how many segments could not be read.
 * A segment that is not JSON is left in the text as it was and counted in `unparsed` — it is never guessed at.
 */
export function dslText(input) {
    if (typeof input !== 'string') return { text: '', links: [], segments: 0, unparsed: 0 };
    const links = [];
    let segments = 0;
    let unparsed = 0;
    const text = input.replace(/\{\{\s*([\s\S]*?)\s*\}\}/g, (whole, inner) => {
        segments += 1;
        let parsed = null;
        for (const candidate of [`{${inner}}`, inner]) {
            try {
                const v = JSON.parse(candidate);
                if (isObject(v)) { parsed = v; break; }
            } catch { /* try the next reading */ }
        }
        if (!parsed || typeof parsed.content !== 'string') { unparsed += 1; return whole; }
        if (parsed.type === 'link' && typeof parsed.href === 'string' && parsed.href !== '') links.push({ content: parsed.content, href: publicHref(parsed.href) });
        return parsed.content;
    });
    return { text, links, segments, unparsed };
}

/** A link of the platform's own pages is kept whole; a link elsewhere keeps its host and path only (its query can carry a share code). */
export function publicHref(href) {
    try {
        const u = new URL(href);
        if (/(^|\.)xiaohongshu\.com$/.test(u.hostname)) return u.toString();
        return `${u.protocol}//${u.host}${u.pathname}`;
    } catch {
        return null;
    }
}

/** A plain text or markup field: { text, links } — the page's own words, as text. `null` when the answer has none. */
export function textField(o, key, what) {
    if (o[key] === undefined || o[key] === null) return null;
    if (typeof o[key] !== 'string') throw changed(`${what}: "${key}" is not a string (${typeof o[key]})`);
    const { text, links, unparsed } = dslText(o[key]);
    return { text, ...(links.length ? { links } : {}), ...(unparsed ? { unparsedSegments: unparsed } : {}) };
}
