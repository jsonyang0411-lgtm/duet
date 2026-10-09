#!/usr/bin/env node
// Summarize `dy capture --url … --with-values` files into a names-only Markdown page per site.
//
//   node tools/summarize-captures.mjs <site> <title> <capture.json>… > docs/captures/<site>-<date>.md
//
// For each captured page: the site's own endpoints the page called, minus the shell every page calls
// (endpoints seen on at least 60% of the pages), with query and body field NAMES, whether the page's SDK
// signed the request, HTTP status, the business code, and whether the 阿明 catalog (June 2026) has the path.
// Values never appear: no URLs with queries, no bodies, no answers.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bodyKeys } from '../src/commands/capture.mjs';
import { SITES } from '../src/sites.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE_ADDED = new Set(['__token', '_bid', '_lid', 'appid', 'a_bogus', 'verifyFp', 'fp', 'msToken']);

const CODE_FIELDS = ['code', 'st', 'status_code'];

/** The top-level business code of an answer. 千川 puts status_code after a large data block, so the head alone is not enough. */
export function codeOf(text) {
    if (typeof text !== 'string' || text === '') return null;
    try {
        const j = JSON.parse(text);
        if (j && typeof j === 'object') {
            for (const f of CODE_FIELDS) if (typeof j[f] === 'number') return `${f} ${j[f]}`;
        }
        return null;
    } catch { /* truncated or not JSON: look at both ends */ }
    const ends = `${text.slice(0, 400)}\n${text.slice(-400)}`;
    const m = ends.match(/"(code|st|status_code)"\s*:\s*(-?\d+)/);
    return m ? `${m[1]} ${m[2]}` : null;
}

export function summarize(siteId, files, catalogPaths) {
    const site = SITES[siteId];
    const pages = [];
    for (const f of files) {
        const d = JSON.parse(fs.readFileSync(f, 'utf8'));
        const eps = new Map();
        for (const r of d.raw ?? []) {
            let u;
            try { u = new URL(r.url); } catch { continue; }
            if (u.origin !== site.origin) continue;
            const key = `${r.method} ${u.pathname}`;
            let e = eps.get(key);
            if (!e) {
                e = { method: r.method, path: u.pathname, query: new Set(), body: new Set(), signed: false, statuses: new Set(), codes: new Set() };
                eps.set(key, e);
            }
            for (const k of u.searchParams.keys()) if (!PAGE_ADDED.has(k)) e.query.add(k);
            if (u.searchParams.has('a_bogus')) e.signed = true;
            const b = bodyKeys(r.requestBody);
            for (const k of b?.keys ?? []) if (!PAGE_ADDED.has(k)) e.body.add(k);
            if (r.status !== null && r.status !== undefined) e.statuses.add(r.status);
            const c = codeOf(r.responseBody);
            if (c) e.codes.add(c);
        }
        pages.push({ name: path.basename(f, '.json'), landing: d.landing ?? null, logoutCalls: d.logoutCalls ?? [], eps });
    }
    const seen = new Map();
    for (const p of pages) for (const k of p.eps.keys()) seen.set(k, (seen.get(k) ?? 0) + 1);
    const shell = new Set([...seen].filter(([, n]) => pages.length >= 3 && n / pages.length >= 0.6).map(([k]) => k));
    return { site, pages, shell, catalogPaths };
}

export function render({ site, pages, shell, catalogPaths }, title) {
    const out = [`# ${title}`, ''];
    out.push(`> 由 \`tools/summarize-captures.mjs\` 从 \`dy capture --url\` 的抓包生成，只含名字：路径、查询与请求体字段名、是否签名、HTTP 状态、业务码。`
        + '页面加上的通用参数（`__token`、`_bid`、`_lid`、`appid`、`a_bogus`、`verifyFp`、`fp`）不列。'
        + '「阿明」列：阿明查查 2026-06 参数表里有没有同一路径（没有即新出现或阿明没用到）。', '');
    out.push(`每个页面都会调的外壳接口（出现在 ≥60% 的页面上，${shell.size} 个）不在各页重复列出：`, '');
    out.push([...shell].sort().map((k) => `\`${k}\``).join('、') || '（无）', '');
    for (const p of pages) {
        const own = [...p.eps.values()].filter((e) => !shell.has(`${e.method} ${e.path}`)).sort((a, b) => a.path.localeCompare(b.path));
        const where = p.landing ? p.landing.page.replace(site.origin, '') : '(existing tab)';
        out.push(`## ${p.name} — \`${where}\``, '');
        if (p.landing?.onLoginPage) out.push('**落到了登录页，下面是登录墙的请求。**', '');
        if (p.logoutCalls.length) out.push(`**页面调用了登出接口：${p.logoutCalls.join('、')}。**`, '');
        if (own.length === 0) { out.push('（除外壳外没有本站接口）', ''); continue; }
        out.push('| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |', '|---|---|---|---|---|---|---|---|');
        for (const e of own) {
            out.push(`| ${e.method} | \`${e.path}\` | ${[...e.query].sort().join(', ')} | ${[...e.body].sort().join(', ')} | ${e.signed ? '是' : ''} | ${[...e.statuses].join(', ')} | ${[...e.codes].join(', ')} | ${catalogPaths.has(e.path) ? '有' : '—'} |`);
        }
        out.push('');
    }
    return out.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [siteId, title, ...files] = process.argv.slice(2);
    if (!SITES[siteId] || !title || files.length === 0) {
        process.stderr.write('usage: node tools/summarize-captures.mjs <site> <title> <capture.json>…\n');
        process.exit(2);
    }
    const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'reference/aming-dy-endpoints.json'), 'utf8'));
    const catalogPaths = new Set(catalog.map((r) => r.path));
    process.stdout.write(`${render(summarize(siteId, files, catalogPaths), title)}\n`);
}
