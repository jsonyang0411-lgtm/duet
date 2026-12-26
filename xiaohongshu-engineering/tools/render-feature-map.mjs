#!/usr/bin/env node
// Render docs/FEATURE-MAP.md: 千帆 menu entry → endpoint evidence → command → verification, with the counts kept
// apart (catalogued endpoints, implemented commands, live reads, live writes). Nothing here is counted by hand.
//
//   node tools/render-feature-map.mjs
//
// Inputs: reference/ark-menu.json (the menu, from bench/sidebar), reference/feature-status.json (hand-maintained
// status), reference/endpoints.json (tools/extract-bundle.mjs). Edit feature-status.json, then re-run.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { COMMANDS } from '../src/cli.mjs';
import { RISK, listWrites } from '../src/write-guard.mjs';
import { renderModuleMap } from './module-map.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

/** How far a registered write reaches (src/write-guard.mjs RISK), in words. */
export const RISK_WORDS = Object.freeze({
    [RISK.INTERNAL]: '仅自己后台可见',
    [RISK.CONFIG]: '店铺设置',
    [RISK.BUYER_VISIBLE]: '买家可见',
    [RISK.BUYER_CONTACT]: '触达买家',
    [RISK.MONEY]: '涉及资金',
});

/** Evidence words, strongest first. */
export const EVIDENCE = Object.freeze({ write: '写入验证', rows: '成功读取', empty: '空结果验证', rejection: '拒绝路径验证' });
const ORDER = ['write', 'rows', 'empty', 'rejection'];

/** The strongest live evidence of a command over both transports, or null. */
export function strongest(cmd) {
    const all = [...(cmd?.page ?? []), ...(cmd?.http ?? [])];
    return ORDER.find((e) => all.includes(e)) ?? null;
}

/** The status of one menu entry from its commands and probe, never kinder than they are. Pure; exported for tests. */
export function entryStatus(entry, commands) {
    const cmds = (entry?.commands ?? []).map((c) => commands[c]).filter(Boolean);
    const best = cmds.map(strongest);
    const writes = cmds.filter((c) => c.kind === 'write');
    const writeNote = writes.length && !writes.every((c) => strongest(c) === 'write') ? '（写未验证）' : '';
    if (best.includes('write')) return '写入验证';
    if (best.includes('rows')) return `成功读取${writeNote}`;
    if (best.includes('empty')) return `仅空结果验证${writeNote}`;
    if (best.includes('rejection')) return `仅拒绝路径验证${writeNote}`;
    if (cmds.length) return '已实现未验证';
    if (entry?.probed) return '已探查';
    return '未探查';
}

export function counts({ menu, status, catalog }) {
    const cmds = Object.values(status.commands);
    const frontends = [...new Set(menu.sidebar.map((r) => r.frontend))];
    const by = (e) => cmds.filter((c) => strongest(c) === e).length;
    return {
        entries: menu.sidebar.length,
        probed: menu.sidebar.filter((r) => status.menu[r.code]?.probed).length,
        frontends: frontends.length,
        cataloguedApps: catalog.apps.length,
        endpoints: catalog.endpoints.length,
        calls: catalog.endpoints.filter((e) => e.evidence === 'call').length,
        literals: catalog.endpoints.filter((e) => e.evidence === 'literal').length,
        seen: catalog.endpoints.filter((e) => e.seenLive).length,
        commands: cmds.length,
        readCommands: cmds.filter((c) => c.kind === 'read').length,
        writeCommands: cmds.filter((c) => c.kind === 'write').length,
        rows: by('rows'),
        emptyOnly: by('empty'),
        rejectionOnly: by('rejection'),
        liveWrite: by('write'),
        offlineOnly: cmds.filter((c) => strongest(c) === null).length,
        httpRows: cmds.filter((c) => (c.http ?? []).includes('rows')).length,
        httpAssisted: cmds.filter((c) => c.httpAssisted).length,
    };
}

export function render({ menu, status, catalog }) {
    const c = counts({ menu, status, catalog });
    const byApp = (app) => catalog.endpoints.filter((e) => e.app === app);
    const infoApps = (info) => (info ? (info.apps ?? (info.app ? [info.app] : [])) : []);
    const epsOf = (info) => infoApps(info).flatMap(byApp);
    const L = [];
    L.push('# 千帆功能地图', '');
    L.push('模块全貌、开发缺口和范围边界见 [MODULE-MAP.md](MODULE-MAP.md)。本页保留逐入口与逐命令证据。', '');
    L.push('> 由 `tools/render-feature-map.mjs` 从 `reference/ark-menu.json`（菜单，来自 `bench/sidebar`）、`reference/feature-status.json`（手工维护的状态）、`reference/endpoints.json`（bundle 抽取的接口目录）生成，不要手改：改状态请改 `feature-status.json` 后重新生成。');
    L.push('> 入口状态取其命令的最强证据：**未探查**；**已探查**（抓过页面）；**已实现未验证**（只有离线测试）；**仅拒绝路径验证**；**仅空结果验证**；**成功读取**；**写入验证**。「（写未验证）」表示该入口的写命令还没有真实写入。接口数量是目录规模，不是完成度。', '');
    L.push('## 统计（四项分开）', '');
    L.push('| 项 | 数量 |', '|---|---|');
    L.push(`| 菜单入口（侧边栏叶子） | ${c.entries}，分属 ${c.frontends} 个前端路由 |`);
    L.push(`| 已探查的入口 | ${c.probed} |`);
    L.push(`| 接口目录（已抽取 ${c.cataloguedApps} 个前端应用的 bundle） | ${c.endpoints}（代码调用 ${c.calls} / 路径常量 ${c.literals}） |`);
    L.push(`| 其中抓包见过 | ${c.seen} |`);
    L.push(`| 已实现命令 | ${c.commands}（读 ${c.readCommands} / 写 ${c.writeCommands}） |`);
    L.push(`| 真实验证（按最强证据归类，每条命令只算一次） | 成功读取 ${c.rows}；仅空结果验证 ${c.emptyOnly}；仅拒绝路径验证 ${c.rejectionOnly}；写入验证 ${c.liveWrite} |`);
    L.push(`| 只有离线验证的命令 | ${c.offlineOnly} |`);
    L.push(`| HTTP 直连成功读取的命令 | ${c.httpRows}${c.httpAssisted ? `（其中 ${c.httpAssisted} 条为「HTTP 发送、浏览器辅助签名」）` : ''} |`, '');
    L.push('证据词：**成功读取** = 读到真实数据并核对过；**空结果验证** = 平台接受、返回空或全零，行结构没见过；**拒绝路径验证** = 只见过平台拒绝或发送前拒绝；**写入验证** = 真实写入并读回。', '');

    L.push('## 按前端', '');
    L.push('| 前端路由 | bundle 应用 | 签名 | 菜单入口 | 已探查 | 目录接口 | 抓包见过 | 命令 |', '|---|---|---|---|---|---|---|---|');
    const fronts = [...new Set(menu.sidebar.map((r) => r.frontend))];
    for (const f of fronts) {
        const info = status.frontends[f];
        const rows = menu.sidebar.filter((r) => r.frontend === f);
        const eps = epsOf(info);
        const cmds = [...new Set(rows.flatMap((r) => status.menu[r.code]?.commands ?? []))];
        const appCell = infoApps(info).map((a) => `\`${a}\``).join(' / ') || '—';
        L.push(`| \`${f}\` | ${appCell} | ${info?.signing ?? '—'} | ${rows.length} | ${rows.filter((r) => status.menu[r.code]?.probed).length} | ${info ? eps.length : '—'} | ${info ? eps.filter((e) => e.seenLive).length : '—'} | ${cmds.map((x) => `\`${x}\``).join(' ') || '—'} |`);
    }
    L.push('');

    L.push('## 菜单入口 → 接口证据 → 命令 → 验证状态', '');
    const groups = new Map();
    for (const r of menu.sidebar) {
        const g = r.path[0];
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(r);
    }
    for (const [g, rows] of groups) {
        L.push(`### ${g}`, '', '| 入口 | 页面 | 前端 | 接口证据 | 命令 | 状态 |', '|---|---|---|---|---|---|');
        for (const r of rows) {
            const st = status.menu[r.code];
            const info = status.frontends[r.frontend];
            const evidence = st?.probed
                ? `抓包 ${st.probed}${info ? `；目录 ${epsOf(info).length}` : ''}`
                : info ? `目录 ${epsOf(info).length}（入口未抓包）` : '—';
            const name = r.path.slice(1).join(' / ') || r.path[0];
            const note = st?.note ? `<br>${st.note}` : '';
            L.push(`| ${name} | \`${r.link.split('?')[0]}\` | \`${r.frontend}\` | ${evidence} | ${(st?.commands ?? []).map((x) => `\`${x}\``).join(' ') || '—'} | ${entryStatus(st, status.commands)}${note} |`);
        }
        L.push('');
    }
    L.push('### 顶栏入口', '', '| 入口 | 地址 | 说明 |', '|---|---|---|');
    for (const t of menu.topbar) {
        const host = new URL(t.link).host;
        L.push(`| ${t.name} | \`${t.link}\` | ${host === 'ark.xiaohongshu.com' ? '同站，见上表' : `另一个站点（${host}），不在当前站点表里`} |`);
    }
    L.push('');

    L.push('## 命令', '', '| 命令 | 模块 | 读/写 | 页面传输 | HTTP 直连 | 日期 | 说明 |', '|---|---|---|---|---|---|---|');
    const words = (list) => (list?.length ? list.map((e) => EVIDENCE[e] ?? e).join('、') : '—');
    for (const [name, cmd] of Object.entries(status.commands)) {
        const http = cmd.httpAssisted ? `${words(cmd.http)}（浏览器辅助签名）` : words(cmd.http);
        L.push(`| \`${name}\` | ${cmd.module} | ${cmd.kind === 'write' ? '写' : '读'} | ${words(cmd.page)} | ${http} | ${cmd.date ?? '—'} | ${cmd.note ?? ''} |`);
    }
    L.push('');

    // Commands whose strongest live evidence is thin: the platform has not yet shown this account's rows (empty), only refused (rejection), or nothing at all (offline). `pending` says what would raise it.
    const thin = Object.entries(status.commands).map(([name, cmd]) => ({ name, cmd, level: strongest(cmd) })).filter((x) => x.level === null || x.level === 'empty' || x.level === 'rejection');
    L.push('## 待复验清单', '', '> 命令的最强证据只是「空结果」「拒绝路径」或「只有离线测试」：它们能不能读到行、行结构对不对，要等账号有对应的数据或对象才能验证。**这些命令的行结构与筛选效果不要当作已证实**。「缺什么」是手工维护的（`reference/feature-status.json` 命令的 `pending`），没有写的显示为「未登记」。', '',
        `共 ${thin.length} 条：仅空结果 ${thin.filter((x) => x.level === 'empty').length}，仅拒绝路径 ${thin.filter((x) => x.level === 'rejection').length}，只有离线 ${thin.filter((x) => x.level === null).length}。`, '',
        '| 命令 | 模块 | 读/写 | 现状 | 日期 | 缺什么 |', '|---|---|---|---|---|---|');
    for (const x of thin) L.push(`| \`${x.name}\` | ${x.cmd.module} | ${x.cmd.kind === 'write' ? '写' : '读'} | ${x.level ? EVIDENCE[x.level] : '只有离线测试'} | ${x.cmd.date ?? '—'} | ${x.cmd.pending ?? '未登记'} |`);
    L.push('');

    const writes = listWrites();
    L.push('## 写入登记', '', '> 来自 `src/write-guard.mjs`：写命令只能发这里登记的请求（方法、路径、页面的体键），发送前核对。「影响范围」决定首次真实运行怎么书面约定，不决定要不要 `--execute`；「真实验证」为空表示没有在真实平台上跑过。', '',
        `共 ${writes.length} 个写，其中 ${writes.filter((w) => w.live).length} 个做过真实验证。`, '',
        '| 写 | 请求 | 影响范围 | 撤销 | 读回 | 真实验证 | 说明与证据 |', '|---|---|---|---|---|---|---|');
    for (const w of writes) {
        const undo = w.undo === 'self' ? '同一接口取反' : w.undo ? `\`${w.undo}\`` : '不能撤销';
        L.push(`| \`${w.id}\` | ${w.method} \`${w.path}\` | ${RISK_WORDS[w.risk] ?? w.risk} | ${undo} | \`${w.read}\` | ${w.live ? `${w.live.date}（${w.live.section}）` : '—'} | ${w.note ? `${w.note}。` : ''}${w.evidence} |`);
    }
    L.push('');
    return `${L.join('\n')}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const inputs = { menu: read('reference/ark-menu.json'), status: read('reference/feature-status.json'), catalog: read('reference/endpoints.json') };
    // Validate the entire inventory before replacing either generated document.
    const overview = renderModuleMap({ ...inputs, plan: read('reference/module-plan.json'), commandNames: Object.keys(COMMANDS) });
    const text = render(inputs);
    fs.writeFileSync(path.join(ROOT, 'docs/FEATURE-MAP.md'), text);
    fs.writeFileSync(path.join(ROOT, 'docs/MODULE-MAP.md'), overview);
    process.stderr.write('wrote docs/FEATURE-MAP.md and docs/MODULE-MAP.md\n');
}
