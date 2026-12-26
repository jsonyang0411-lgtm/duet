#!/usr/bin/env node
// Extract the endpoint catalog of 千帆 micro-frontends from their own public bundles.
//
//   node tools/extract-bundle.mjs                          # the default apps, downloaded now
//   node tools/extract-bundle.mjs --app itemark --app …    # given apps (formula-static app names)
//   node tools/extract-bundle.mjs --seen <capture.json>    # also mark endpoints seen in a capture (repeatable)
//   node tools/extract-bundle.mjs --merge --app <app> …    # replace ONLY the named apps in the existing catalog; every other app keeps its
//                                                          # endpoints and its seenLive marks (without --merge the catalog is replaced whole)
//
// Writes reference/endpoints.json and docs/ENDPOINTS.md. Bundles are public static files
// (ark.xiaohongshu.com/formula-static/<app>/public/index.html → fe-static.xhscdn.com …/resource/js/*.js, plus
// the async chunks named in the app's bundler runtime); fetching them sends no cookie.
//
// Three kinds of evidence, most specific first:
//   call     the app's HTTP client is called with the path: x.LV.get/post/put/del(…), a destructured alias of
//            them, or an httpGet/httpPost helper — the method is what the code says;
//   literal  the path appears as a string constant (API maps such as PACKAGE_GET_LIST_V3:"/api/…") — method unknown.
// ${….YA} in the 乘风 app is its ads base, /api/edith/ad on ark (bundle module 84282). Whether an endpoint reads or
// writes is a guess from its path until it is captured.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADS_BASE = '/api/edith/ad';

const MODULE_RE = /[{,](\d{2,7}):function\([A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*\)\{/g;
const ALIAS_RE = /\{((?:\s*(?:get|post|put|del|delete|patch)\s*:\s*[A-Za-z_$][\w$]*\s*,?)+)\}\s*=\s*(?:[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*\(\d+\))\.LV\b/g;
const CALL_RE = /(?<![\w$.])([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\(\s*(`(?:\$\{(?:[^{}`]|\{[^{}`]*\})*\})?\/[^`]*`|"\/[^"]*")/g;
const VERB = { get: 'GET', post: 'POST', put: 'PUT', del: 'DELETE', delete: 'DELETE', patch: 'PATCH' };
const HELPER_VERB = { httpGet: 'GET', httpPost: 'POST', httpPut: 'PUT', httpDelete: 'DELETE', httpDel: 'DELETE' };
const LITERAL_RE = /["'`](\/(?:api|edith|ark|app_api)\/[A-Za-z0-9_\-/.]+)["'`]/g;

/** The apps catalogued by default: the ones this tool has commands for (formula-static names). */
export const DEFAULT_APPS = Object.freeze(['ads-cf', 'itemark', 'fulfillmentorderark', 'fulfillmentlogisticsark', 'fulfillmentaftersaleark', 'datacenterark', 'systemark', 'activityark', 'promotionark', 'ark-app-promotion', 'app-merchant-ticket', 'ark-app-merchant', 'biz-finance', 'ark-app-circle', 'ark-app-item', 'noteark', 'themisark', 'ark-distribution', 'sellerark', 'ark-app-barley']);
export const APP_LABEL = Object.freeze({ 'ads-cf': '乘风推广', itemark: '商品', fulfillmentorderark: '订单', fulfillmentlogisticsark: '仓库管理/仓库优先级', fulfillmentaftersaleark: '售后', datacenterark: '数据中心', systemark: '首页', activityark: '营销活动', promotionark: '优惠券/营销工具/营销数据', 'ark-app-promotion': '晒单有礼', 'app-merchant-ticket': '投诉纠纷（客服工单）', 'ark-app-merchant': '货款资金/国补订单结算', 'biz-finance': '保证金/结算账单', 'ark-app-circle': '人群运营/运营计划', 'ark-app-item': '评价管理', noteark: '搜索运营', themisark: '店铺体检/违规举报/发货负反馈', 'ark-distribution': '买手合作', sellerark: '买点洞察/出海领航协议页', 'ark-app-barley': '店铺装修' });
/** Apps whose entry page is served from a differently named directory than their scripts (formula-static/<dir>/public/index.html). */
export const ENTRY_DIR = Object.freeze({ 'app-merchant-ticket': 'ark-app-merchant-ticket' });

/** Split a webpack chunk into its modules: [{ id, text }]. */
export function splitModules(source) {
    const starts = [...source.matchAll(MODULE_RE)].map((m) => ({ id: m[1], at: m.index }));
    return starts.map((s, i) => ({ id: s.id, text: source.slice(s.at, i + 1 < starts.length ? starts[i + 1].at : source.length) }));
}

/** Alias name → HTTP method, from destructurings of the client in one module. */
export function aliasesIn(text) {
    const map = new Map();
    for (const m of text.matchAll(ALIAS_RE)) {
        for (const part of m[1].split(',')) {
            const [k, v] = part.split(':').map((s) => s.trim());
            if (k && v && VERB[k]) map.set(v, VERB[k]);
        }
    }
    return map;
}

/** The method a callee stands for, or null when it is not the app's HTTP client. */
export function methodOf(callee, aliases) {
    const parts = callee.split('.');
    const last = parts[parts.length - 1];
    if (parts.length >= 2 && parts[parts.length - 2] === 'LV' && VERB[last]) return VERB[last];
    if (parts.length === 1 && aliases.has(callee)) return aliases.get(callee);
    if (HELPER_VERB[last]) return HELPER_VERB[last];
    return null;
}

/** Normalise a path template: drop a templated query, turn ${…} into {param}. */
export function normalisePath(raw) {
    let p = raw.split('?')[0];
    p = p.replace(/\$\{[^}]*\}/g, '{param}');
    return p;
}

/** Base of a template literal: "ad" for ${x.YA}, the raw expression otherwise, "" for a plain string. */
export function baseOf(literal) {
    if (literal.startsWith('"')) return { base: '', path: literal.slice(1, -1) };
    const inner = literal.slice(1, -1);
    const m = inner.match(/^\$\{((?:[^{}]|\{[^{}]*\})*)\}(\/.*)$/);
    if (!m) return { base: '', path: inner };
    const expr = m[1];
    return { base: /^[A-Za-z_$][\w$]*\.YA$/.test(expr) ? 'ad' : `expr:${expr}`, path: m[2] };
}

export function fullPathOf(base, p) {
    if (base === 'ad') return ADS_BASE + p;
    return p;
}

/** Path words that name a change. */
const WRITE_WORDS = new Set(['create', 'edit', 'update', 'delete', 'del', 'add', 'save', 'bind', 'claim', 'claimall', 'submit',
    'upload', 'appeal', 'apply', 'switch', 'generate', 'remove', 'confirm', 'login', 'logout', 'dispatch', 'setup', 'trigger',
    'joint', 'livequickflag', 'recharge', 'cancel', 'open', 'close', 'register', 'modify', 'set']);

/** A path ending in one of these words reads, whatever came before (joint/info, bind/…/check). */
const READ_TAIL = new Set(['list', 'info', 'detail', 'query', 'get', 'check']);

/** A read/write guess from the path's own words (split on / _ - and camel case). Only a capture settles it. */
export function guessKind(method, p) {
    if (method === 'GET') return 'read';
    const words = p.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s/_-]+/).filter(Boolean);
    const tail = words.filter((w) => !/^v\d+$/.test(w)).pop();
    if (READ_TAIL.has(tail)) return 'read?';
    return words.some((w) => WRITE_WORDS.has(w)) ? 'write?' : 'read?';
}

/** Every client call in a bundle, then every API-looking path constant not already found as a call. */
export function extractEndpoints(source) {
    const found = new Map();
    const called = new Set();
    for (const mod of splitModules(source)) {
        const aliases = aliasesIn(mod.text);
        for (const m of mod.text.matchAll(CALL_RE)) {
            const method = methodOf(m[1], aliases);
            if (!method) continue;
            const { base, path: rawPath } = baseOf(m[2]);
            if (!/^\/[A-Za-z_]/.test(rawPath)) continue;
            const p = normalisePath(rawPath);
            const fullPath = fullPathOf(base, p);
            const key = `${method} ${base} ${fullPath}`;
            let e = found.get(key);
            if (!e) {
                e = { method, base, path: p, fullPath, evidence: 'call', kind: guessKind(method, p), modules: [] };
                found.set(key, e);
            }
            called.add(fullPath);
            if (!e.modules.includes(mod.id)) e.modules.push(mod.id);
        }
    }
    for (const m of source.matchAll(LITERAL_RE)) {
        const p = normalisePath(m[1]);
        if (called.has(p) || /\.(js|css|png|jpg|svg|html)$/.test(p)) continue;
        const key = `? literal ${p}`;
        if (!found.has(key)) found.set(key, { method: '?', base: '', path: p, fullPath: p, evidence: 'literal', kind: guessKind('POST', p), modules: [] });
    }
    return [...found.values()].sort((a, b) => a.fullPath.localeCompare(b.fullPath) || a.method.localeCompare(b.method));
}

/** "METHOD /path" pairs seen in a capture: this tool's capture output, or a raw list of requests. */
export function seenInCapture(json) {
    const out = new Set();
    const add = (method, url) => {
        try {
            const u = new URL(url, 'https://ark.xiaohongshu.com');
            out.add(`${method} ${u.pathname}`);
        } catch { /* ignore */ }
    };
    const list = (v) => (Array.isArray(v) ? v : []);
    for (const e of list(json.endpoints)) if (e.method && e.path) out.add(`${e.method} ${e.path}`);
    for (const r of [...list(json.requests), ...list(json.raw)]) if (r && r.method && r.url) add(r.method, r.url);
    return out;
}

/**
 * Put freshly extracted apps into an existing catalog: the named apps are replaced (their endpoints and their rows), every other app is kept exactly
 * as it was — its endpoints, its seenLive marks, its own extraction date. A fresh app row carries the date it was extracted; the catalog's
 * `extractedAt` is the latest of them, so a merged catalog does not claim that every app is as new as the newest.
 */
export function mergeCatalog(existing, fresh) {
    const names = new Set(fresh.apps.map((a) => a.app));
    const rows = fresh.apps.map((a) => ({ ...a, extractedAt: a.extractedAt ?? fresh.extractedAt }));
    return {
        extractedAt: fresh.extractedAt,
        adsBase: existing.adsBase ?? fresh.adsBase,
        apps: [...existing.apps.filter((a) => !names.has(a.app)), ...rows],
        endpoints: [...existing.endpoints.filter((e) => !names.has(e.app)), ...fresh.endpoints],
    };
}

export function renderMarkdown(catalog) {
    const lines = [];
    lines.push('# 千帆接口目录（按微前端）', '');
    lines.push(`> 由 \`tools/extract-bundle.mjs\` 从各应用自己的公开 bundle 生成，不要手改。抽取于 ${catalog.extractedAt.slice(0, 10)}。`);
    lines.push('> 「证据」：call = 代码里调用 HTTP 客户端（方法可信）；literal = 只是路径常量（方法未知）。「读/写」按路径用词推测（带 `?`），以抓包为准。「抓包」标出真实抓包里见过的接口。');
    lines.push('> 这是接口目录，不代表完成度：命令实现与真实验证见 [FEATURE-MAP.md](FEATURE-MAP.md)。', '');
    lines.push('| 应用 | 模块 | bundle | 接口（call / literal） | 抓包见过 |', '|---|---|---|---|---|');
    for (const a of catalog.apps) {
        const eps = catalog.endpoints.filter((e) => e.app === a.app);
        lines.push(`| \`${a.app}\` | ${APP_LABEL[a.app] ?? ''} | ${a.files} 个文件${a.missingChunks ? `（另有 ${a.missingChunks} 个分块在分块表里但 404）` : ''} | ${eps.length}（${eps.filter((e) => e.evidence === 'call').length} / ${eps.filter((e) => e.evidence === 'literal').length}） | ${eps.filter((e) => e.seenLive).length} |`);
    }
    lines.push('');
    for (const a of catalog.apps) {
        lines.push(`## ${a.app}${APP_LABEL[a.app] ? `（${APP_LABEL[a.app]}）` : ''}`, '', '| 方法 | 路径 | 证据 | 读/写 | 抓包 |', '|---|---|---|---|---|');
        for (const e of catalog.endpoints.filter((x) => x.app === a.app)) {
            const where = e.base && e.base !== 'ad' ? ` \`${e.base.replace(/\|/g, '\\|')}\`` : '';
            lines.push(`| ${e.method} | \`${e.fullPath}\`${where} | ${e.evidence} | ${e.kind} | ${e.seenLive ? '见过' : ''} |`);
        }
        lines.push('');
    }
    return `${lines.join('\n')}\n`;
}

async function fetchText(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) {
        const err = new Error(`${url} answered HTTP ${res.status}`);
        err.httpStatus = res.status;
        throw err;
    }
    return res.text();
}

/** The current index bundle URL of an app, from its entry page. */
export function bundleUrlFromIndex(html, app = 'ads-cf') {
    const re = new RegExp(`(https?:)?//[^"' ]+/formula-static/${app.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/public/resource/js/index\\.[0-9a-f]+\\.js`);
    const m = html.match(re);
    if (!m) return null;
    return m[0].startsWith('//') ? `https:${m[0]}` : m[0];
}

/**
 * The app's own scripts in its entry page (index, numbered chunks, bundler runtime; not the vendor libraries). Two layouts
 * exist: .../public/resource/js/<file> (most apps) and .../public/js/<file> (晒单有礼's older webpack build).
 */
export function appScripts(html, app) {
    const re = /(?:https?:)?\/\/[^"' ]+\/formula-static\/([\w-]+)\/public\/(?:resource\/)?js\/([\w.-]+\.js)/g;
    const out = new Set();
    for (const m of html.matchAll(re)) {
        if (m[1] !== app || m[2].startsWith('library-') || m[2].startsWith('vendor')) continue;
        out.add(m[0].startsWith('//') ? `https:${m[0]}` : m[0]);
    }
    return [...out];
}

/**
 * Async chunk file paths (relative to .../public/) from a script that carries the chunk table — three spellings seen:
 *   "resource/js/async/"+e+"."+({id:hash})[e]+".js"                                  (bundler runtime)
 *   "resource/js/async/"+(({id:"library-x"})[e]||e)+"."+({id:hash})[e]+".js"          (the same with library aliases: promotionark)
 *   "js/"+(478===e?"name":e)+"."+{id:hash}[e]+".chunk.js"                            (webpack 4/5 classic: 晒单有礼)
 */
export function asyncChunks(script) {
    const out = [];
    const named = (aliases, id) => aliases[id] ?? id;
    const a = script.match(/"resource\/js\/async\/"\+(?:\(\((\{[^}]*\})\)\[e\]\|\|e\)|e)\+"\."\+\(?(\{[^}]*\})\)?\[e\]\+"\.js"/);
    if (a) {
        const aliases = Object.fromEntries([...(a[1] ?? '').matchAll(/(\d+):"([\w-]+)"/g)].map(([, id, name]) => [id, name]));
        for (const [, id, hash] of a[2].matchAll(/(\d+):"([0-9a-f]+)"/g)) {
            const name = named(aliases, id);
            if (String(name).startsWith('library-')) continue;   // third-party libraries, as appScripts leaves them out
            out.push(`resource/js/async/${name}.${hash}.js`);
        }
    }
    const c = script.match(/"js\/"\+(?:\((\d+)===e\?"([\w-]+)":e\)|e)\+"\."\+(\{[^}]*\})\[e\]\+"\.chunk\.js"/);
    if (c) {
        const aliases = c[1] ? { [c[1]]: c[2] } : {};
        for (const [, id, hash] of c[3].matchAll(/(\d+):"([0-9a-f]+)"/g)) out.push(`js/${named(aliases, id)}.${hash}.chunk.js`);
    }
    return out;
}

/** https://…/formula-static/<app>/public/ from any script URL of the app. */
export function publicBase(scriptUrl) {
    const i = scriptUrl.indexOf('/public/');
    return i < 0 ? null : scriptUrl.slice(0, i + '/public/'.length);
}

async function appSource(app) {
    const html = await fetchText(`https://ark.xiaohongshu.com/formula-static/${ENTRY_DIR[app] ?? app}/public/index.html`);
    const scripts = appScripts(html, app);
    if (scripts.length === 0) throw new Error(`no scripts of ${app} in its entry page`);
    const texts = [];
    const missing = [];
    const fetched = new Set(scripts);
    for (const url of scripts) {
        const text = await fetchText(url);
        texts.push(text);
        // any script may carry the chunk table (the bundler runtime, or the entry itself for a module-federation app)
        const cdnBase = publicBase(url);
        for (const chunk of cdnBase ? asyncChunks(text) : []) {
            if (fetched.has(cdnBase + chunk)) continue;
            fetched.add(cdnBase + chunk);
            try {
                texts.push(await fetchText(cdnBase + chunk));
            } catch (err) {
                // A chunk named in the table but not hosted (seen on fulfillmentorderark, 2026-09-29): recorded, not fatal.
                if (err.httpStatus !== 404) throw err;
                missing.push(chunk);
            }
        }
    }
    return { source: texts.join('\n'), files: texts.length, missing };
}

async function main(argv) {
    const args = { seen: [], apps: [], merge: false };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--app') args.apps.push(argv[++i]);
        else if (argv[i] === '--seen') args.seen.push(argv[++i]);
        else if (argv[i] === '--merge') args.merge = true;
        else throw new Error(`unknown argument ${argv[i]}`);
    }
    if (args.merge && args.apps.length === 0) throw new Error('--merge needs the apps to replace: --merge --app <app> …');
    const apps = args.apps.length ? args.apps : [...DEFAULT_APPS];
    const seen = new Set();
    for (const f of args.seen) for (const k of seenInCapture(JSON.parse(fs.readFileSync(f, 'utf8')))) seen.add(k);
    const seenPaths = new Set([...seen].map((k) => k.split(' ')[1]));
    const endpoints = [];
    const appRows = [];
    for (const app of apps) {
        const { source, files, missing } = await appSource(app);
        const eps = extractEndpoints(source).map((e) => ({ app, ...e, seenLive: e.method === '?' ? seenPaths.has(e.fullPath) : seen.has(`${e.method} ${e.fullPath}`) }));
        endpoints.push(...eps);
        appRows.push({ app, files, endpoints: eps.length, ...(missing.length ? { missingChunks: missing.length } : {}) });
        process.stderr.write(`${app}: ${files} files, ${eps.length} endpoints (${eps.filter((e) => e.seenLive).length} seen live)${missing.length ? `, ${missing.length} chunk(s) named in its table answered 404` : ''}\n`);
    }
    const fresh = { extractedAt: new Date().toISOString(), adsBase: ADS_BASE, apps: appRows, endpoints };
    const catalog = args.merge ? mergeCatalog(JSON.parse(fs.readFileSync(path.join(ROOT, 'reference/endpoints.json'), 'utf8')), fresh) : fresh;
    fs.writeFileSync(path.join(ROOT, 'reference/endpoints.json'), `${JSON.stringify(catalog, null, 2)}\n`);
    fs.writeFileSync(path.join(ROOT, 'docs/ENDPOINTS.md'), renderMarkdown(catalog));
    process.stderr.write(`${catalog.endpoints.length} endpoints → reference/endpoints.json, docs/ENDPOINTS.md${args.merge ? ` (merged: ${apps.join(', ')} replaced, the other apps kept)` : ''}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main(process.argv.slice(2)).catch((err) => {
        process.stderr.write(`${err.message}\n`);
        process.exitCode = 1;
    });
}
