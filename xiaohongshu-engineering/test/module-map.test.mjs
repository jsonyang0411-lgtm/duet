import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COMMANDS } from '../src/cli.mjs';
import { moduleInventory, renderModuleMap } from '../tools/module-map.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../reference/${f}`, import.meta.url), 'utf8'));
const inputs = () => ({ menu: read('ark-menu.json'), status: read('feature-status.json'), plan: read('module-plan.json'), commandNames: Object.keys(COMMANDS) });

test('every menu entry and business command has exactly one owner; all CLI commands are registered', () => {
    const i = inputs();
    const modules = moduleInventory(i);
    assert.equal(modules.flatMap((m) => m.entries).length, i.menu.sidebar.length);
    assert.equal(modules.flatMap((m) => m.commands).length, Object.keys(i.status.commands).length);
    const md = renderModuleMap(i);
    for (const row of i.menu.sidebar) assert.ok(md.includes(`\`${row.code}\``));
    for (const name of i.commandNames) assert.ok(md.includes(`\`${name}\``));
});

test('new menus and CLI commands cannot disappear silently from the map', () => {
    const i = inputs();
    i.menu.sidebar.push({ code: 'NEW', path: ['新模块', '新功能'] });
    assert.throws(() => moduleInventory(i), /unclassified menu group/);
    const j = inputs();
    j.commandNames.push('new-command');
    assert.throws(() => moduleInventory(j), /unclassified CLI command/);
});

test('stale command references and duplicate ownership are rejected', () => {
    const i = inputs();
    i.status.menu.Ark_Home.commands.push('nonexistent');
    assert.throws(() => moduleInventory(i), /unknown menu command/);
    const j = inputs();
    j.plan.modules[1].menuGroups.push('首页');
    assert.throws(() => moduleInventory(j), /duplicate menu group/);
});
