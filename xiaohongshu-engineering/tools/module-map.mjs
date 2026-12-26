// Business scope overview. Status is read from the existing menu/command registry, never copied into the plan.
// Fail on unclassified entries/commands so new work cannot silently disappear from the overview.

const cell = (value) => String(value).replaceAll('|', '\\|').replaceAll('\n', '<br>');
const codeList = (names) => names.map((n) => `\`${n}\``).join('、') || '—';

export function moduleInventory({ menu, status, plan, commandNames }) {
    const owners = new Map();
    const commandOwners = new Map();
    const ids = new Set();
    for (const m of plan.modules) {
        if (!/^[a-z][a-z0-9_]*$/.test(m.id) || ids.has(m.id)) throw new Error(`invalid/duplicate module id: ${m.id}`);
        ids.add(m.id);
        for (const g of m.menuGroups) {
            if (owners.has(g)) throw new Error(`duplicate menu group: ${g}`);
            owners.set(g, m.id);
        }
        for (const g of m.commandModules) {
            if (commandOwners.has(g)) throw new Error(`duplicate command module: ${g}`);
            commandOwners.set(g, m.id);
        }
    }
    const codes = new Set();
    for (const row of menu.sidebar) {
        if (!owners.has(row.path[0])) throw new Error(`unclassified menu group: ${row.path[0]}`);
        if (codes.has(row.code)) throw new Error(`duplicate menu code: ${row.code}`);
        codes.add(row.code);
    }
    for (const [name, c] of Object.entries(status.commands)) {
        if (!commandOwners.has(c.module)) throw new Error(`unclassified command module: ${name} (${c.module})`);
    }
    for (const o of plan.observations ?? []) {
        if (!ids.has(o.module)) throw new Error(`unclassified page observation: ${o.module}`);
    }
    for (const [key, st] of Object.entries(status.menu)) {
        if (!codes.has(key)) throw new Error(`status references unknown menu code: ${key}`);
        for (const c of st.commands ?? []) if (!status.commands[c]) throw new Error(`unknown menu command: ${key} -> ${c}`);
    }
    const registered = [...Object.keys(status.commands), ...plan.shared.flatMap((s) => s.commands)];
    if (new Set(registered).size !== registered.length) throw new Error('duplicate business/shared command registration');
    for (const c of commandNames) if (!registered.includes(c)) throw new Error(`unclassified CLI command: ${c}`);
    for (const c of registered) if (!commandNames.includes(c)) throw new Error(`registered command missing from CLI: ${c}`);
    return plan.modules.map((m) => ({
        ...m,
        entries: menu.sidebar.filter((r) => owners.get(r.path[0]) === m.id),
        commands: Object.entries(status.commands).filter(([, c]) => commandOwners.get(c.module) === m.id),
    }));
}

export function renderModuleMap(input) {
    const { menu, status, plan } = input;
    const modules = moduleInventory(input);
    const L = ['# 千帆功能模块总图', '',
        '> 自动生成：`npm run render:feature-map`。模块范围与待办维护在 `reference/module-plan.json`；菜单来自 `reference/ark-menu.json`；实现与验证证据维护在 `reference/feature-status.json`。不要手改此文件。', '',
        '本图回答“整个工具有哪些模块、哪些入口还没做、下一步补什么”。逐命令证据见 [功能明细](FEATURE-MAP.md)，执行顺序和验收见 [路线图](ROADMAP.md)，真实验证记录见 [VALIDATION.md](VALIDATION.md)。', '',
        `当前菜单快照覆盖 **${modules.length} 个业务模块、${menu.sidebar.length} 个菜单入口**。“数据”入口与“数据中心”合并归类；同名入口仍按菜单 code 分开。菜单是当前账号的一次快照，不代表平台所有角色、所有隐藏页面；详情、弹窗、批量操作、导出和新增菜单也要继续登记。`, '',
        '## 总图', '', '```mermaid', 'flowchart LR', '    root["千帆电商工具层"]', '    root --> biz["业务模块"]'];
    for (const m of modules) {
        const covered = m.entries.filter((r) => status.menu[r.code]?.commands?.length).length;
        L.push(`    biz --> ${m.id}["${m.name} · ${m.entries.length} 入口 / ${covered} 个已关联命令"]`);
    }
    L.push('    root --> shared["公共能力"]');
    plan.shared.forEach((s, i) => L.push(`    shared --> shared${i}["${s.name}"]`));
    L.push('    root -.-> outside["范围边界：其他站点 / 授权资金动作 / 调用方业务决策"]', '```', '',
        '图中的“关联命令”只表示某入口有命令映射，不是功能完成率。一个列表命令不能代表编辑、详情、筛选、导出都完成；某命令读到过数据，也不能替它的空结果子视图背书。', '',
        '## 模块覆盖一览', '',
        '| 模块 | 菜单入口 | 已探查 | 有命令关联 | 未关联命令 | 已实现读 / 写命令 | HTTP 有真实数据证据的命令 |',
        '|---|---:|---:|---:|---:|---:|---:|');
    for (const m of modules) {
        const mapped = m.entries.filter((r) => status.menu[r.code]?.commands?.length).length;
        L.push(`| [${m.name}](#module-${m.id}) | ${m.entries.length} | ${m.entries.filter((r) => status.menu[r.code]?.probed).length} | ${mapped} | ${m.entries.length - mapped} | ${m.commands.filter(([, c]) => c.kind === 'read').length} / ${m.commands.filter(([, c]) => c.kind === 'write').length} | ${m.commands.filter(([, c]) => c.http?.includes('rows')).length} |`);
    }
    L.push('', '“已探查”沿用 feature-status 中的接口探查记录，本次仅查看页面的补充单列在各模块下，不抬高该计数。“HTTP 有真实数据证据”统计命令而非入口，空结果、拒绝、离线测试不计入该列。它也不代表全部参数或子视图验证过。HTTP 独立运行还要求有效文件/env 会话；签名需能本地完成，或该只读接口已有免签名成功证据；CDP 获取会话仍依赖浏览器。', '', '## 模块范围与开发缺口', '');
    for (const m of modules) {
        L.push(`<a id="module-${m.id}"></a>`, '', `### ${m.name}`, '',
            `读取范围：${m.readTargets}。`, '', `写入范围：${m.writeTargets}。`, '',
            `现有读命令：${codeList(m.commands.filter(([, c]) => c.kind === 'read').map(([n]) => n))}。`, '',
            `现有写命令：${codeList(m.commands.filter(([, c]) => c.kind === 'write').map(([n]) => n))}。`, '',
            `下一步：${m.next}`, '', '| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |', '|---|---|---|---|---|');
        for (const r of m.entries) {
            const st = status.menu[r.code];
            L.push(`| ${cell(r.path.slice(1).join(' / ') || r.path[0])} | \`${r.code}\` | ${st?.probed ?? '未探查'} | ${codeList(st?.commands ?? [])} | ${cell(st?.note ?? (st?.commands?.length ? '逐命令证据见 FEATURE-MAP；不代表整个入口完成' : '待确认功能与接口，尚无命令映射'))} |`);
        }
        L.push('');
        const observations = (plan.observations ?? []).filter((o) => o.module === m.id);
        if (observations.length) {
            L.push('页面补充（仅确认可见功能，不增加接口或命令验证计数）：', '', '| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |', '|---|---|---|');
            for (const o of observations) L.push(`| ${o.date}<br>\`${o.path}\` | ${cell(o.features.join('；'))} | ${cell(o.note)} |`);
            L.push('');
        }
    }
    L.push('## 公共能力', '', '| 能力 | 通用命令 | 覆盖内容 |', '|---|---|---|');
    for (const s of plan.shared) L.push(`| ${s.name} | ${codeList(s.commands)} | ${cell(s.scope)} |`);
    L.push('', '公共能力的命令不混入业务命令计数。当前 HTTP 的 XYS 接口以免签名方式发送；若服务端要求 XYS，浏览器辅助 HTTP 签名尚未实现，不得标成已支持。', '',
        '## 范围边界', '');
    for (const b of plan.boundaries) L.push(`- ${b}`);
    L.push('', '| 顶栏入口 | 地址 | 当前归属 |', '|---|---|---|');
    for (const t of menu.topbar) L.push(`| ${cell(t.name)} | ${t.link} | ${new URL(t.link).hostname === 'ark.xiaohongshu.com' ? '千帆站内，见对应业务模块' : '外部站点，未纳入本期'} |`);
    L.push('', '原站核对过程与覆盖限制见 [SITE-INVENTORY.md](SITE-INVENTORY.md)。页面补充存放在 `module-plan.json.observations`，与原始菜单快照分开；新增子功能必须归属某个模块。', '', '## 后续开发必须同步的项目', '',
        '1. 开始一项功能前，在上表定位菜单 code；详情、子视图和无菜单命令也要注明所属模块。新菜单组在 `module-plan.json` 归类，新业务命令在 `feature-status.json` 登记；通用命令在 `module-plan.json.shared` 登记。',
        '2. 按功能分别核对列表、详情、筛选、分页、计数、导出和写后读回；尚未探查的动作标为待确认，不能用通用 `api` 或 `data` 的存在宣告完成。',
        '3. 在 `VALIDATION.md` 记录证据；分清页面 / HTTP、会话 / 签名依赖、真实数据 / 空结果 / 拒绝 / 离线 / 真实写入。不同参数与子视图的限制写入菜单和命令 note。',
        '4. 更新模块待办与 `ROADMAP.md`，运行 `npm run render:feature-map` 同时生成两张地图。未归类菜单组、未登记 CLI 命令、悬空菜单或命令引用会直接报错。',
        '5. 菜单、角色权限或前端版本变化后重做范围核对；抓包证据标记的维护与接口目录抽取要保留已有证据，未回填时明确记录。', '');
    return `${L.join('\n')}\n`;
}
