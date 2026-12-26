// The 乘风 report metric dictionary (reference/ad-metrics.json, extracted from the ads-cf bundle by tools/extract-ad-metrics.mjs) and what each `format` of it means. Pure but for the
// one read of the JSON file.
//
// The page shows a report cell through its formatter module (ads-cf module 26832, `dR(value, type)`): `money` is Number(value) with two decimals and the unit 元 — it does NOT divide by
// 100 (the list's `fenToYuan` is the formatter that does; the report's cards print Number(fee) beside 「元」, module 45361); `integer` is a whole number; `percentageRaw` and `raw` are
// shown as the platform sends them. So a report's money column is 元 as text, and "-" is "no figure" (the chain ratio of a window with no earlier data), never 0.

import fs from 'node:fs';

export const FORMATS = Object.freeze({
    money: { kind: 'money', unit: 'yuan', unitSource: 'page code: the report\'s money formatter shows Number(value) with two decimals and the unit 元, without dividing (module 26832 money; fenToYuan is the one that divides by 100)' },
    integer: { kind: 'count', unit: 'count', unitSource: 'page code: the integer formatter (a whole number, thousands separated)' },
    percentageRaw: { kind: 'percent', unit: 'percent-text', unitSource: 'page code: shown as the platform sends it — text like "12.5%"; "-" is no figure' },
    raw: { kind: 'raw', unit: null, unitSource: 'page code: shown as sent' },
});

const DEFAULT_FILE = new URL('../../reference/ad-metrics.json', import.meta.url);
let cache = null;

/** A dictionary document read from a file, checked to be one. */
export function loadAdMetrics(file) {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!doc || typeof doc !== 'object' || typeof doc.metrics !== 'object' || doc.metrics === null) throw new Error('reference/ad-metrics.json is not a metric dictionary');
    return doc;
}

/** The dictionary document of the repository (read once). */
export function adMetrics() {
    if (cache === null) cache = loadAdMetrics(DEFAULT_FILE);
    return cache;
}

/**
 * What the page's dictionary says of one column key: its name (the first label; the others the page gives it in other scenes are in `names`), its tips (the first that has text: an
 * empty `tips:""` is the page saying nothing), its format and the unit that format means. A key the dictionary does not have is `known: false`, with nothing guessed from its name.
 */
export function columnInfo(key, doc = adMetrics()) {
    const list = doc.metrics[key];
    if (!Array.isArray(list) || list.length === 0) return { key, known: false, name: null, names: [], tips: null, format: null, unit: null, unitSource: null };
    const withFormat = list.find((e) => typeof e.format === 'string') ?? null;
    const fmt = withFormat ? FORMATS[withFormat.format] ?? null : null;
    return {
        key, known: true, name: list[0].name, names: list.map((e) => e.name), tips: list.find((e) => typeof e.tips === 'string' && e.tips !== '')?.tips ?? null,
        format: withFormat?.format ?? null, unit: fmt?.unit ?? null, unitSource: fmt?.unitSource ?? null,
    };
}

const NUMBER = /^-?\d+(?:\.\d+)?$/;

/**
 * One report cell typed by its column: a money or integer cell that is a plain number becomes a number, "-" and the empty text become null (no figure), anything else stays as sent.
 * `odd` says when a money / integer column held something that is neither (kept as sent, reported by the caller).
 */
export function typedCell(value, info) {
    if (value === null || value === undefined) return { value: null, odd: false };
    if (typeof value !== 'string') return { value, odd: false };
    if (value === '' || value === '-') return { value: null, odd: false };
    if (info.format === 'money' || info.format === 'integer') {
        if (NUMBER.test(value)) return { value: Number(value), odd: false };
        return { value, odd: true };
    }
    return { value, odd: false };
}

/** A parsed report object (totals or a row) with every cell typed by its column; returns {object, odd: [keys]}. */
export function typedObject(obj, infoFor) {
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return { object: obj, odd: [] };
    const out = {};
    const odd = [];
    for (const [k, v] of Object.entries(obj)) {
        const r = typedCell(v, infoFor(k));
        out[k] = r.value;
        if (r.odd) odd.push(k);
    }
    return { object: out, odd };
}
