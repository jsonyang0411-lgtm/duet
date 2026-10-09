#!/usr/bin/env node
// Extract the Douyin-family rows of the 阿明查查 parameter table into this project's endpoint catalog.
//
//   node tools/extract-aming.mjs [path-to-阿明-全接口参数全榨表.md]
//
// Writes reference/aming-dy-endpoints.json (every row, with notes) and docs/ENDPOINTS.md (the readable list).
// Categories and the read/write column are derived from the table's own words and are guesses until a
// request has been captured live; the generated files say so.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SOURCE = path.join(process.env.HOME ?? '', 'Desktop/taobao运营/docs/03-接口参考/阿明-全接口参数全榨表.md');

const MODULE_SITE = { 'dy-ztc': 'qianchuan', 'dy-vue': 'compass', 'dy-doudian': 'fxg', 'dy-buyin': 'buyin', 'dy-haohuo': 'haohuo' };
const MODULE_LABEL = { 'dy-ztc': '千川', 'dy-vue': '罗盘数据', 'dy-doudian': '抖店', 'dy-buyin': '巨量百应', 'dy-haohuo': '抖音好货' };
const MODULE_ORDER = ['dy-ztc', 'dy-vue', 'dy-doudian', 'dy-buyin', 'dy-haohuo'];

const HOST_SITE = [
    [/^qianchuan\.jinritemai\.com$/, 'qianchuan'],
    [/^compass\.jinritemai\.com$/, 'compass'],
    [/^fxg\.jinritemai\.com$/, 'fxg'],
    [/^buyin\.jinritemai\.com$/, 'buyin'],
    [/^(haohuo\.jinritemai\.com|ec\.snssdk\.com|ecom\.ecombdapi\.com)$/, 'haohuo'],
];

export function decodeEntities(s) {
    return s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

function splitRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split(' | ').map((c) => decodeEntities(c.trim()));
}

/** Split the interface cell into method, host and path. Relative dy-ztc paths live on qianchuan. */
export function parseTarget(cell, module) {
    let text = cell.trim();
    let method = '';
    let backend = false;
    const m = text.match(/^(GET\/POST|GET|POST|PUT|DELETE|PATCH|BACKEND|MTOP)\s+(.*)$/);
    if (m) {
        if (m[1] === 'BACKEND') backend = true;
        else method = m[1];
        text = m[2].trim();
    }
    text = text.replace(/\s*\(.*\)\s*$/, '');
    let host = '';
    let pathname = text;
    const abs = text.match(/^https?:\/\/([^/?#\s]+)(\/[^\s]*)?/);
    if (abs) {
        host = abs[1];
        pathname = abs[2] ?? '/';
    } else if (module === 'dy-ztc' && text.startsWith('/ad/')) {
        host = 'qianchuan.jinritemai.com';
    }
    return { method, host, path: pathname, backend };
}

const PAGE_LINK = /非API|非接口|页面跳转|跳转链接|页面 ?URL|静态资源|基址|公共前缀|iframe 链接|详情页链接|外链/;
const AMING_HOST = /amingchacha|amingtool|zhishuchacha|wordcut/;
const THIRD_HOST = /dataoke|yto\.net|douyinpic/;

export function categorize({ host, path: p, backend }, fn) {
    if (PAGE_LINK.test(fn)) return 'page-link';
    if (backend || AMING_HOST.test(host) || /^\/(index|api\/login|api\/password|api\/sms)\b/.test(p)) return 'aming';
    if (THIRD_HOST.test(host)) return 'third-party';
    return 'platform';
}

export function siteOf(host, module) {
    for (const [re, s] of HOST_SITE) if (re.test(host)) return s;
    return host ? 'other' : MODULE_SITE[module];
}

// The table's function column reads "<area>-<what it does>" or just "<what it does>".
const WRITE_START = /^(批量(修改|设置|删除|启停|操作|将|配置|添加|提交|收藏|为|给|启用|保存|标记|寄样|导入)|创建|新建|新增|修改|更新|删除|提交|保存|设置|上传|发起|向|报名|编辑|将|取消|绑定|解绑|移出|重试)/;
const READ_WORDS = /查询|列表|获取|详情|统计|数据|趋势|排行|榜|概览|分析|校验|预估|建议|推荐|搜索|信息|明细|指标|配置查询|看板|分布|筛选/;
const WRITE_WORDS = /写操作|创建|新建|修改|更新|删除|提交|保存|启停|开启|关闭|报名|发起|上传|添加|加入|设为|打旗|备注|改价|改库存|设置/;

export function rwGuess(fn) {
    if (/写操作/.test(fn)) return 'write';
    const core = fn.replace(/^[^-—：:（(]{1,12}[-—]/, '').trim();
    if (WRITE_START.test(core)) return 'write';
    if (READ_WORDS.test(core)) return 'read';
    return WRITE_WORDS.test(core) ? 'write' : 'read';
}

export function extract(markdown) {
    const rows = [];
    let module = null;
    for (const line of markdown.split('\n')) {
        const h = line.match(/^## (dy-[a-z]+)（/);
        if (h) { module = h[1]; continue; }
        if (/^## /.test(line)) { module = null; continue; }
        if (!module || !line.startsWith('| ') || line.startsWith('| 接口') || line.startsWith('|---')) continue;
        const cols = splitRow(line);
        if (cols.length < 6) continue;
        const [iface, method, query, body, fn, note] = cols;
        const t = parseTarget(iface, module);
        const category = categorize(t, fn);
        rows.push({
            module,
            site: category === 'platform' ? siteOf(t.host, module) : null,
            category,
            method: method || t.method || '',
            host: t.host,
            path: t.path,
            query: query || '',
            body: body || '',
            function: fn,
            rw: category === 'platform' ? rwGuess(fn) : null,
            note,
        });
    }
    return rows;
}

function mdCell(s) {
    return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function renderEndpoints(rows, source) {
    const out = [];
    out.push('# 抖音系接口目录（由阿明参数表生成）', '');
    out.push(`> 生成：\`node tools/extract-aming.mjs\`，来源 \`${path.basename(source)}\`（阿明查查扩展 v2.0.390 解混淆，2026-06-09 整理）。不要手改，改脚本后重新生成。`);
    out.push('> 「读/写」按功能描述推测，「类别」按主机与描述推测；以真实抓包为准。参数与备注全文见 `reference/aming-dy-endpoints.json`。', '');
    out.push('类别：`platform` 平台接口；`aming` 阿明或知数查查自己的后端；`third-party` 第三方；`page-link` 页面跳转链接、不是接口。', '');
    out.push('| 模块 | 接口数 | platform（读 / 写） | aming | third-party | page-link |', '|---|---|---|---|---|---|');
    for (const m of MODULE_ORDER) {
        const r = rows.filter((x) => x.module === m);
        const p = r.filter((x) => x.category === 'platform');
        const c = (k) => r.filter((x) => x.category === k).length;
        out.push(`| ${m} ${MODULE_LABEL[m]} | ${r.length} | ${p.length}（${p.filter((x) => x.rw === 'read').length} / ${p.filter((x) => x.rw === 'write').length}） | ${c('aming')} | ${c('third-party')} | ${c('page-link')} |`);
    }
    out.push('');
    for (const m of MODULE_ORDER) {
        const r = rows.filter((x) => x.module === m);
        out.push(`## ${m} ${MODULE_LABEL[m]}（${r.length}）`, '');
        out.push('| 方法 | 主机 | 路径 | 功能 | 读/写 | 类别 |', '|---|---|---|---|---|---|');
        for (const x of r) {
            out.push(`| ${mdCell(x.method)} | ${mdCell(x.host)} | \`${mdCell(x.path)}\` | ${mdCell(x.function)} | ${x.rw ?? ''} | ${x.category} |`);
        }
        out.push('');
    }
    return out.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const source = process.argv[2] ?? DEFAULT_SOURCE;
    const rows = extract(fs.readFileSync(source, 'utf8'));
    fs.mkdirSync(path.join(ROOT, 'reference'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'reference/aming-dy-endpoints.json'), `${JSON.stringify(rows, null, 2)}\n`);
    fs.writeFileSync(path.join(ROOT, 'docs/ENDPOINTS.md'), `${renderEndpoints(rows, source)}\n`);
    const by = (k) => rows.reduce((a, r) => ({ ...a, [r[k]]: (a[r[k]] ?? 0) + 1 }), {});
    process.stderr.write(`extracted ${rows.length} rows; by module ${JSON.stringify(by('module'))}; by category ${JSON.stringify(by('category'))}\n`);
}
