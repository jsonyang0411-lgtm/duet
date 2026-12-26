#!/usr/bin/env node
// Extract the metric declarations of the 数据中心 pages from the datacenterark public bundle, so a metric's DISPLAY TYPE (money, percent, count, hour …) is read from the page's
// own code instead of guessed from its name. (Guessing from names is wrong 1 time in 15 on the metrics whose type the page does declare: payPerUser is money, uprPv a
// percent, notePayGmvTd a count — and 40 of those 190 have no naming rule at all.)
//
//   node tools/extract-metrics.mjs            # download the bundle now, write reference/datacenter-metrics.json
//   node tools/extract-metrics.mjs --dir <d>  # the same from bundle files already downloaded (a directory of the app's .js files)
//
// The pages declare a metric as an object literal with a `key` and a display `type` — `{name:"支付金额", key:"payGmv", type:M.Zn.money, metricId:20}` (the enum `Zn`, module
// 91790: origin, count, percent, money, second2DHMS, second, minute, hour, bigMoney, bigCount; a few pages use the component library's `NumberFormatType` with the same names —
// the 店铺主页 cards, the 市集 refund cards) or the same with a string (`type:"percent"`) — in metric tables, column lists and
// config maps. This reads every such object at its top level, so a nested child is its own object, and keeps, per key, how often each type was declared, the names and metric
// ids seen. The type of a key is what its declarations agree on: `resolveType` takes the type at least 90% of them share (bigMoney counts as money, bigCount as count: they are
// the same unit shown in 万/亿) and returns null when they do not agree — a key is never given a type its page code does not.
//
// What this is NOT: a unit table for every metric a block returns. A block answers more metrics than the pages show (售后数据 shows 3 of 17), and a metric no page declares has no type
// here. The commands report `unit: null` for those rather than a guess.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appScripts, asyncChunks, publicBase } from './extract-bundle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP = 'datacenterark';
export const OUT = 'reference/datacenter-metrics.json';
/** The display types of the page enum `Zn` (data-centre chunk 402 module 31809 / chunk 1058 module 91790). */
export const ZN_TYPES = Object.freeze(['origin', 'count', 'percent', 'money', 'second2DHMS', 'second', 'minute', 'hour', 'bigMoney', 'bigCount']);
/** Types that are the same unit shown differently (大数 in 万/亿). */
const UNIT_TYPE = Object.freeze({ bigMoney: 'money', bigCount: 'count' });

/** Split the top-level properties of an object literal text `{a:1,b:{c:2},d:[1,2]}` into [[name, valueText]]; strings and brackets are respected. */
export function topProps(objectText) {
    const props = [];
    let depth = 0;
    let start = 1;
    let inStr = null;
    for (let i = 1; i < objectText.length - 1; i += 1) {
        const c = objectText[i];
        if (inStr) { if (c === '\\') i += 1; else if (c === inStr) inStr = null; continue; }
        if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
        if (c === '{' || c === '[' || c === '(') depth += 1;
        else if (c === '}' || c === ']' || c === ')') depth -= 1;
        else if (c === ',' && depth === 0) { props.push(objectText.slice(start, i)); start = i + 1; }
    }
    props.push(objectText.slice(start, objectText.length - 1));
    return props.map((p) => {
        const m = p.match(/^\s*([A-Za-z_$][\w$]*|"[^"]+")\s*:\s*([\s\S]*)$/);
        return m ? [m[1].replace(/"/g, ''), m[2].trim()] : null;
    }).filter(Boolean);
}

/** The object literal that contains `index`: from its `{` to its matching `}` (strings respected going forward; going back, braces of a string are not expected in a metric table). */
export function enclosingObject(source, index, { back = 3000, forward = 6000 } = {}) {
    let depth = 0;
    let open = -1;
    for (let i = index; i >= 0 && index - i < back; i -= 1) {
        const c = source[i];
        if (c === '}') depth += 1;
        else if (c === '{') { if (depth === 0) { open = i; break; } depth -= 1; }
    }
    if (open < 0) return null;
    depth = 0;
    let inStr = null;
    for (let i = open; i < source.length && i - open < forward; i += 1) {
        const c = source[i];
        if (inStr) { if (c === '\\') i += 1; else if (c === inStr) inStr = null; continue; }
        if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
        if (c === '{') depth += 1;
        else if (c === '}') { depth -= 1; if (depth === 0) return source.slice(open, i + 1); }
    }
    return null;
}

const TYPE_LITERAL = new RegExp(`^"(${ZN_TYPES.join('|')})"$`);
const TYPE_ENUM = /^[A-Za-z_$][\w$]*\.(?:Zn|NumberFormatType)\.(\w+)$/;

/** Every metric declaration in one source: [{key, type, name, metricId}] — an object with a `key` string and a display type (or a metric id). */
export function extractDeclarations(source) {
    const out = [];
    const re = /(?<![\w$])key:"([A-Za-z0-9_]+)"/g;
    let m;
    while ((m = re.exec(source))) {
        const obj = enclosingObject(source, m.index);
        if (!obj) continue;
        const props = Object.fromEntries(topProps(obj));
        if (props.key !== `"${m[1]}"`) continue;
        const t = TYPE_ENUM.exec(props.type ?? '')?.[1] ?? TYPE_LITERAL.exec(props.type ?? '')?.[1] ?? null;
        const type = t && ZN_TYPES.includes(t) ? t : null;
        const metricId = /^\d+$/.test(props.metricId ?? '') ? Number(props.metricId) : null;
        if (type === null && metricId === null) continue;
        const name = /^"([^"]*)"$/.exec(props.name ?? props.title ?? props.label ?? '')?.[1] ?? null;
        out.push({ key: m[1], type, name, metricId });
    }
    return out;
}

/** Declarations → per key: how often each type was declared, the names and the metric ids seen (each with its count), in a stable order. */
export function buildTable(declarations) {
    const byKey = new Map();
    for (const d of declarations) {
        const e = byKey.get(d.key) ?? { types: {}, names: {}, metricIds: {} };
        if (d.type) e.types[d.type] = (e.types[d.type] ?? 0) + 1;
        if (d.name) e.names[d.name] = (e.names[d.name] ?? 0) + 1;
        if (d.metricId !== null) e.metricIds[d.metricId] = (e.metricIds[d.metricId] ?? 0) + 1;
        byKey.set(d.key, e);
    }
    const sortCounts = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))));
    return Object.fromEntries([...byKey.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, e]) => [k, { types: sortCounts(e.types), names: sortCounts(e.names), metricIds: sortCounts(e.metricIds) }]));
}

/**
 * The display type a key's declarations agree on: the (unit) type at least 90% of them share — bigMoney is money and bigCount is count, the same unit shown in 万/亿 — or
 * null when there are none or they disagree. `share` says how much of the code agrees; `declarations` how many there were.
 */
export function resolveType(entry, threshold = 0.9) {
    const counts = {};
    let total = 0;
    for (const [t, n] of Object.entries(entry?.types ?? {})) {
        const u = UNIT_TYPE[t] ?? t;
        counts[u] = (counts[u] ?? 0) + n;
        total += n;
    }
    if (total === 0) return null;
    const [type, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return n / total >= threshold ? { type, share: n / total, declarations: total } : null;
}

async function fetchText(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw Object.assign(new Error(`${url} answered HTTP ${res.status}`), { httpStatus: res.status });
    return res.text();
}

/** Every script and async chunk of the app, as [{file, text}] (public static files; no cookie is sent). */
export async function downloadBundle(app = APP) {
    const html = await fetchText(`https://ark.xiaohongshu.com/formula-static/${app}/public/index.html`);
    const scripts = appScripts(html, app);
    if (scripts.length === 0) throw new Error(`no scripts of ${app} in its entry page`);
    const files = [];
    const fetched = new Set(scripts);
    for (const url of scripts) {
        const text = await fetchText(url);
        files.push({ file: path.basename(url), text });
        const base = publicBase(url);
        for (const chunk of base ? asyncChunks(text) : []) {
            if (fetched.has(base + chunk)) continue;
            fetched.add(base + chunk);
            try { files.push({ file: path.basename(chunk), text: await fetchText(base + chunk) }); } catch (err) { if (err.httpStatus !== 404) throw err; }
        }
    }
    return files;
}

/** The reference file's content for the given bundle files. */
export function buildReference(files, extractedAt = new Date().toISOString()) {
    const declarations = files.flatMap((f) => extractDeclarations(f.text));
    const metrics = buildTable(declarations);
    const resolved = Object.fromEntries(Object.entries(metrics).map(([k, e]) => [k, resolveType(e)]).filter(([, r]) => r).map(([k, r]) => [k, r.type]));
    return {
        _note: 'Generated by tools/extract-metrics.mjs from the public bundle of the 数据中心 frontend; do not edit. `metrics[key].types` counts how often the page code declares each display type for the key '
            + '(the enum Zn: origin, count, percent, money, second2DHMS, second, minute, hour, bigMoney, bigCount); `resolved[key]` is the type at least 90% of the declarations agree on (bigMoney counts as money, bigCount as count).',
        app: APP, extractedAt, files: files.length, declarations: declarations.length, metrics, resolved,
    };
}

/** The app's bundle files already on disk (a directory of .js files, as tools/extract-bundle.mjs leaves them). */
export function bundleFromDir(dir) {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort().map((f) => ({ file: f, text: fs.readFileSync(path.join(dir, f), 'utf8') }));
}

async function main() {
    const i = process.argv.indexOf('--dir');
    const files = i > 0 ? bundleFromDir(process.argv[i + 1]) : await downloadBundle();
    const ref = buildReference(files);
    fs.writeFileSync(path.join(ROOT, OUT), `${JSON.stringify(ref, null, 1)}\n`);
    process.stderr.write(`${files.length} files, ${ref.declarations} declarations, ${Object.keys(ref.metrics).length} keys, ${Object.keys(ref.resolved).length} with an agreed type → ${OUT}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err) => { process.stderr.write(`${err.message}\n`); process.exitCode = 1; });
}
