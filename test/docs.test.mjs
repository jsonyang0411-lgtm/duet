import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { COMMANDS, SITE_COMMANDS, usage } from '../src/cli.mjs';

// docs/MODULE-MAP.md section 10 ("每轮结束的核对"): the module map, the reference (docs/REFERENCE.md, the README until 2026-10-10) and the code must tell the same story.
// These checks read the documents and the command tables only; nothing here is a platform value or a platform request.
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const docFiles = () => [
    'README.md', 'CLAUDE.md',
    ...fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
    ...fs.readdirSync(path.join(ROOT, 'docs/sources')).map((f) => `docs/sources/${f}`),
];

/** "site command" for every named business command (the session group and the general commands are not business commands). */
const named = () => Object.entries(SITE_COMMANDS)
    .filter(([site]) => site !== 'session')
    .flatMap(([site, commands]) => Object.keys(commands).map((c) => `${site} ${c}`));

/** The first-column command names of the markdown table rows in `text` ("| `fxg products` | …"). */
const tableCommands = (text) => [...text.matchAll(/^\| `((?:overview|fxg|compass|qianchuan|buyin) [a-z][a-z-]*)` \|/gm)].map((m) => m[1]);

test('every named command is in MODULE-MAP section 9, in the per-command table of docs/REFERENCE.md and in the help text — and nothing else is', () => {
    const map = read('docs/MODULE-MAP.md');
    const start = map.indexOf('## 九、逐命令验收索引');
    const end = map.indexOf('## 十、防遗漏的维护办法');
    assert.ok(start >= 0 && end > start, 'MODULE-MAP has the section 9 heading and the section 10 heading after it');
    const inMap = tableCommands(map.slice(start, end));
    const inReadme = tableCommands(read('docs/REFERENCE.md'));
    const help = usage();
    const commands = named();
    const problems = [];
    for (const c of commands) {
        if (!inMap.includes(c)) problems.push(`${c} is in the code but not in MODULE-MAP section 9`);
        if (!inReadme.includes(c)) problems.push(`${c} is in the code but not in the per-command table of docs/REFERENCE.md`);
        if (!help.includes(c)) problems.push(`${c} is missing from the usage text of src/cli.mjs`);
    }
    for (const c of inMap) if (!commands.includes(c)) problems.push(`MODULE-MAP section 9 lists ${c}, which is not in the code`);
    for (const c of inReadme) if (!commands.includes(c)) problems.push(`the table of docs/REFERENCE.md lists ${c}, which is not in the code`);
    for (const list of [inMap, inReadme]) {
        const dup = list.filter((c, i) => list.indexOf(c) !== i);
        if (dup.length) problems.push(`duplicate table rows: ${[...new Set(dup)].join(', ')}`);
    }
    assert.deepEqual(problems, []);
    assert.ok(commands.length >= 10, 'the named commands were found');
    assert.ok(Object.keys(SITE_COMMANDS.session).length >= 3 && Object.keys(COMMANDS).length >= 5, 'the session group and the general commands are still there');
});

test('MODULE-MAP feature ids are unique, and every id any document mentions has a row', () => {
    const rowIds = [...read('docs/MODULE-MAP.md').matchAll(/^\| ([A-Z]+-\d{2}) \|/gm)].map((m) => m[1]);
    assert.ok(rowIds.length >= 90, `the map has its rows (${rowIds.length})`);
    assert.deepEqual([...new Set(rowIds.filter((id, i) => rowIds.indexOf(id) !== i))], [], 'no duplicate rows');
    const problems = [];
    for (const f of docFiles()) {
        for (const m of read(f).matchAll(/\b(BASE|QC|CP|FX|BY|HH|LOCAL|EXT|OUT)-(\d{2})(?:\/(\d{2}))*/g)) {
            // "QC-15/17" means QC-15 and QC-17.
            const ids = m[0].replace(/\/(\d{2})/g, (_, n) => `,${m[1]}-${n}`).split(',');
            for (const id of ids) if (!rowIds.includes(id)) problems.push(`${f} mentions ${id}, which has no row in MODULE-MAP`);
        }
    }
    assert.deepEqual(problems, []);
});

test('relative markdown links in the README, CLAUDE.md and docs resolve to files that exist', () => {
    const problems = [];
    let checked = 0;
    for (const f of docFiles()) {
        for (const m of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
            const link = m[1].split('#')[0];
            if (!link || /^[a-z]+:/i.test(link)) continue;
            checked += 1;
            if (!fs.existsSync(path.normalize(path.join(ROOT, path.dirname(f), link)))) problems.push(`${f} links to ${link}, which does not exist`);
        }
    }
    assert.deepEqual(problems, []);
    assert.ok(checked >= 50, `links were found (${checked})`);
});

test('the entry documents point at the module map and the handoff', () => {
    for (const target of ['MODULE-MAP.md', 'HANDOFF.md']) {
        const from = docFiles().filter((f) => read(f).includes(target));
        assert.ok(from.length >= 2, `${target} is linked from at least two documents (found: ${from.join(', ') || 'none'})`);
    }
    assert.match(read('CLAUDE.md'), /docs\/MODULE-MAP\.md/);
    assert.match(read('README.md'), /docs\/HANDOFF\.md/);
});
