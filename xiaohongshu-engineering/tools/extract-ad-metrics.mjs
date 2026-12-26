#!/usr/bin/env node
// Extract the 乘风 report metric dictionary from the ads-cf bundle: every `{name:"消费",key:"fee",tips:"…",format:"money",…}` object the page's indicator lists define.
//
//   node tools/extract-ad-metrics.mjs [--dir <the bundle's all/ directory>] [--out reference/ad-metrics.json]
//
// The page names a metric (name), says what it counts (tips) and how it is shown (format: money | integer | percentageRaw | raw). The same key can carry several names (a scene's own
// label: fee is 消费, 总消费, 消耗): all are kept, in the order of first appearance in the bundle's files (sorted by file name). Nothing of the account is in the bundle; the file is
// public page text. A bundle downloaded to the evidence directory is the input: ~/Desktop/xiaohongshu-engineering-evidence/bundles/ads-cf/all.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STR = '"((?:[^"\\\\]|\\\\.)*)"';
const VALUE = `(?:${STR}|-?\\d+|!0|!1|[A-Za-z_$][\\w$.]*(?:\\([^)]*\\))?)`;
/** `{name:"…",key:"…"` followed by any number of `,field:value` pairs (string, number, boolean or a simple call). */
const ENTRY = new RegExp(`\\{name:${STR},key:${STR}((?:,[A-Za-z0-9_]+:${VALUE})*)`, 'g');

const unescape = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["\\/])/g, '$1').replace(/\\n/g, '\n');

/** The entries of one bundle text, in order of appearance (duplicates of key + name kept once). */
export function extractEntries(text) {
    const seen = new Set();
    const out = [];
    for (const m of text.matchAll(ENTRY)) {
        const [, rawName, rawKey, rest] = m;
        const field = (n) => { const x = new RegExp(`,${n}:${STR}`).exec(rest); return x ? unescape(x[1]) : undefined; };
        const name = unescape(rawName);
        const key = unescape(rawKey);
        const id = `${key}\u0000${name}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const entry = { key, name };
        const tips = field('tips');
        const format = field('format');
        if (tips !== undefined) entry.tips = tips;
        if (format !== undefined) entry.format = format;
        out.push(entry);
    }
    return out;
}

/** Entries of several files merged by key: { key: [{name, tips?, format?}, …] }, keys sorted. */
export function buildDictionary(files) {
    const byKey = new Map();
    for (const text of files) {
        for (const e of extractEntries(text)) {
            const list = byKey.get(e.key) ?? [];
            if (!list.some((x) => x.name === e.name && x.tips === e.tips && x.format === e.format)) list.push({ name: e.name, ...(e.tips !== undefined ? { tips: e.tips } : {}), ...(e.format !== undefined ? { format: e.format } : {}) });
            byKey.set(e.key, list);
        }
    }
    return Object.fromEntries([...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The dictionary document of some bundle files ({name, text} in file-name order): the metrics and what was found. */
export function buildDocument(files) {
    const metrics = buildDictionary(files.map((f) => f.text));
    const formats = {};
    for (const list of Object.values(metrics)) for (const e of list) formats[e.format ?? '(none)'] = (formats[e.format ?? '(none)'] ?? 0) + 1;
    return {
        _note: '乘风 data/report 的指标字典：页面指标列表里每个 {name, key, tips, format} 的原文，由 tools/extract-ad-metrics.mjs 从 ads-cf 的公开 bundle 抽取；只有页面文字，没有账号数据。format 的含义见 src/ad/metrics.mjs（页面的格式化函数 module 26832）。',
        source: { app: 'ads-cf', files: files.map((f) => f.name), keys: Object.keys(metrics).length, entries: Object.values(metrics).reduce((n, l) => n + l.length, 0), formats },
        metrics,
    };
}

function main(argv) {
    const get = (flag, fallback) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : fallback; };
    const dir = get('--dir', path.join(os.homedir(), 'Desktop/xiaohongshu-engineering-evidence/bundles/ads-cf/all'));
    const out = get('--out', path.join(HERE, 'reference/ad-metrics.json'));
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { process.stderr.write(`no such directory: ${dir} (download the ads-cf bundle first, or give --dir)\n`); return 2; }
    const names = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
    if (names.length === 0) { process.stderr.write(`no .js files in ${dir}\n`); return 2; }
    const doc = buildDocument(names.map((name) => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8') })));
    fs.writeFileSync(out, `${JSON.stringify(doc, null, 1)}\n`);
    process.stdout.write(`wrote ${out}: ${doc.source.keys} keys, ${doc.source.entries} entries, formats ${JSON.stringify(doc.source.formats)}\n`);
    return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = main(process.argv.slice(2));
