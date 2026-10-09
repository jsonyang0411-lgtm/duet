#!/usr/bin/env node
// Registers the commands of wave-3 handoffs in a repository directory: imports and SITE_COMMANDS entries (src/cli.mjs), MIN_ARGS
// (test/identity-guard.test.mjs), the per-command rows (7 cells) and example lines of docs/REFERENCE.md (the README until 2026-10-10; the
// handoffs and this tool still call them "README rows"), MODULE-MAP section 9 rows (5 cells).
// The material is taken from the handoffs' own paste blocks, classified by CONTENT (not by heading).
//
//   node apply-registration.mjs <repoDir> <handoff.md>[,<handoff.md>…] [--dry] [--only cmd1,cmd2]
//
// Prints what it would do / did. Never touches anything outside <repoDir>. Idempotent: existing imports, entries, rows are skipped.
import fs from 'node:fs';
import path from 'node:path';

const [repo, handoffs, ...rest] = process.argv.slice(2);
if (!repo || !handoffs) { console.error('usage: apply-registration.mjs <repoDir> <handoff[,handoff]> [--dry] [--only a,b]'); process.exit(2); }
const dry = rest.includes('--dry');
const onlyIdx = rest.indexOf('--only');
const only = onlyIdx >= 0 ? new Set(rest[onlyIdx + 1].split(',')) : null;
const SITES = ['qianchuan', 'compass', 'fxg', 'buyin'];

const cells = (line) => line.trim().replace(/^\|\s*/, '').replace(/\s*\|$/, '').split(' | ').map((c) => c.trim());
const fencedBlocks = (text) => {
    const out = [];
    const re = /```[^\n]*\n([\s\S]*?)```/g;
    let m;
    while ((m = re.exec(text))) out.push(m[1]);
    return out;
};

const found = { imports: [], entries: [], minArgs: [], readme: [], map: [], examples: [] };
for (const file of handoffs.split(',')) {
    const text = fs.readFileSync(file, 'utf8');
    for (const block of fencedBlocks(text)) {
        // A block may mix kinds (imports, a comment, the entries line): classify LINE by line.
        for (const raw of block.split('\n')) {
            const l = raw.replace(/\s+$/, '');
            const t = l.trim();
            if (!t || t.startsWith('//')) continue;
            if (/^import \* as [\w$]+ from '\.\/commands\/(qianchuan|compass|fxg|buyin)\/[\w.-]+\.mjs';$/.test(t)) found.imports.push(t);
            else if (/^'[a-z]+ [\w-]+':\s*\[.*\],?$/.test(t)) found.minArgs.push(t.replace(/,?$/, ','));
            else if (/^node bin\/dy\.mjs /.test(t)) found.examples.push(l);
            else if (/^(\s*(?:'[\w-]+'|[\w$]+):\s*[\w$]+,?\s*)+$/.test(t)) {
                for (const m of t.matchAll(/(?:'([\w-]+)'|([A-Za-z_$][\w$]*)):\s*([A-Za-z_$][\w$]*)/g)) found.entries.push({ name: m[1] ?? m[2], id: m[3] });
            }
        }
    }
    for (const line of text.split('\n')) {
        if (!/^\| `(qianchuan|compass|fxg|buyin) [\w-]+` \|/.test(line)) continue;
        const c = cells(line);
        if (c.length === 7 && /^未/.test(c[1])) found.readme.push(line.trimEnd());
        else if (c.length === 5 && /^[A-Z]{2,4}-\d+/.test(c[1])) found.map.push(line.trimEnd());
    }
}
const dedupe = (arr, key) => { const seen = new Set(); return arr.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
found.imports = dedupe(found.imports, (x) => x);
found.entries = dedupe(found.entries, (x) => x.name + ':' + x.id);
found.minArgs = dedupe(found.minArgs, (x) => x.split(':')[0]);
found.readme = dedupe(found.readme, (x) => cells(x)[0]);
found.map = dedupe(found.map, (x) => cells(x)[0]);
found.examples = dedupe(found.examples, (x) => x);

const cmdOf = (row) => cells(row)[0].replace(/`/g, '');
const idSite = new Map(); // import id -> { site, file }
for (const l of found.imports) {
    const m = l.match(/^import \* as ([\w$]+) from '\.\/commands\/(\w+)\/([\w.-]+)\.mjs';$/);
    idSite.set(m[1], { site: m[2], file: m[3] });
}
// the commands this run registers: entries whose id has an import
const commands = found.entries.filter((e) => idSite.has(e.id)).map((e) => ({ ...e, ...idSite.get(e.id), cmd: `${idSite.get(e.id).site} ${e.name}` }));
const wanted = commands.filter((c) => !only || only.has(c.cmd) || only.has(c.name));
const missing = [];
for (const c of wanted) {
    if (!found.readme.some((r) => cmdOf(r) === c.cmd)) missing.push(`${c.cmd}: no README row`);
    if (!found.map.some((r) => cmdOf(r) === c.cmd)) missing.push(`${c.cmd}: no MODULE-MAP row`);
    if (!fs.existsSync(path.join(repo, 'src/commands', c.site, `${c.file}.mjs`))) missing.push(`${c.cmd}: file src/commands/${c.site}/${c.file}.mjs is missing`);
}
console.log(`found: ${found.imports.length} imports, ${found.entries.length} entries, ${found.minArgs.length} MIN_ARGS, ${found.readme.length} README rows, ${found.map.length} MAP rows, ${found.examples.length} examples; commands to register: ${wanted.length}`);
if (missing.length) { console.log('MISSING:\n' + missing.join('\n')); process.exit(1); }

// ---- 1. src/cli.mjs
const cliPath = path.join(repo, 'src/cli.mjs');
let cli = fs.readFileSync(cliPath, 'utf8');
const newImports = found.imports.filter((l) => {
    const id = l.match(/^import \* as ([\w$]+)/)[1];
    return wanted.some((c) => c.id === id) && !cli.includes(l.trim()) && !new RegExp(`^import \\* as ${id.replace('$', '\\$')} from`, 'm').test(cli);
});
const lines = cli.split('\n');
for (const site of SITES) {
    const mine = newImports.filter((l) => l.includes(`./commands/${site}/`));
    if (!mine.length) continue;
    let last = -1;
    lines.forEach((l, i) => { if (l.includes(`from './commands/${site}/`)) last = i; });
    if (last < 0) throw new Error(`no anchor import for ${site}`);
    lines.splice(last + 1, 0, ...mine);
}
cli = lines.join('\n');
const startRe = (site) => new RegExp(`^    ${site}: \\{\\n`, 'm');
for (const site of SITES) {
    const add = wanted.filter((c) => c.site === site);
    if (!add.length) continue;
    const m = startRe(site).exec(cli);
    if (!m) throw new Error(`SITE_COMMANDS.${site} block not found`);
    const from = m.index + m[0].length;
    const end = cli.indexOf('\n    },\n', from);
    const body = cli.slice(from, end);
    // APPEND ONLY: existing lines (spreads such as ...qcToolsCommands, custom formatting) are never rewritten.
    const have = new Set([...body.matchAll(/(?:'([\w-]+)'|([A-Za-z_$][\w$]*)):\s*([A-Za-z_$][\w$]*)/g)].map((x) => x[1] ?? x[2]));
    const items = add.filter((c) => !have.has(c.name)).map((c) => `${/^[a-z][a-z0-9]*$/.test(c.name) ? c.name : `'${c.name}'`}: ${c.id}`);
    if (!items.length) continue;
    const wrapped = [];
    let cur = '        ';
    for (const it of items) {
        if ((cur + it + ', ').length > 124 && cur.trim()) { wrapped.push(cur.replace(/\s+$/, '')); cur = '        '; }
        cur += `${it}, `;
    }
    wrapped.push(cur.replace(/\s+$/, ''));
    cli = cli.slice(0, end) + '\n' + wrapped.join('\n') + cli.slice(end);
}

// ---- 2. test/identity-guard.test.mjs MIN_ARGS
const igPath = path.join(repo, 'test/identity-guard.test.mjs');
let ig = fs.readFileSync(igPath, 'utf8');
const minWanted = found.minArgs.filter((l) => wanted.some((c) => l.startsWith(`'${c.cmd}':`)) && !ig.includes(`'${l.slice(1, l.indexOf("':"))}':`));
if (minWanted.length) {
    const s = ig.indexOf('const MIN_ARGS = {');
    if (s < 0) throw new Error('MIN_ARGS not found');
    const e = ig.indexOf('\n};', s);
    ig = ig.slice(0, e) + '\n' + minWanted.map((l) => `    ${l}`).join('\n') + ig.slice(e);
}

// ---- 3. README rows and examples, 4. MODULE-MAP rows
function insertRows(text, rows, isRow) {
    const ls = text.split('\n');
    for (const row of rows) {
        const cmd = cmdOf(row);
        if (ls.some((l) => isRow(l) && cmdOf(l) === cmd)) continue;
        const site = cmd.split(' ')[0];
        let last = -1;
        ls.forEach((l, i) => { if (isRow(l) && cmdOf(l).startsWith(`${site} `)) last = i; });
        if (last < 0) throw new Error(`no existing row of site ${site} to anchor ${cmd}`);
        ls.splice(last + 1, 0, row);
    }
    return ls.join('\n');
}
const readmePath = path.join(repo, 'docs/REFERENCE.md'); // the per-command table and the example lines live in the reference (the README until 2026-10-10)
let readme = fs.readFileSync(readmePath, 'utf8');
const rmRows = found.readme.filter((r) => wanted.some((c) => c.cmd === cmdOf(r)));
readme = insertRows(readme, rmRows, (l) => /^\| `(qianchuan|compass|fxg|buyin) [\w-]+` \|/.test(l) && cells(l).length === 7);
const exWanted = found.examples.filter((l) => wanted.some((c) => l.includes(`bin/dy.mjs ${c.site} ${c.name}`)) && !readme.includes(l.split('  #')[0].trim()));
if (exWanted.length) {
    const ls = readme.split('\n');
    for (const l of exWanted) {
        const site = l.match(/bin\/dy\.mjs (\w+) /)[1];
        let last = -1;
        ls.forEach((x, i) => { if (x.startsWith(`node bin/dy.mjs ${site} `)) last = i; });
        if (last < 0) { last = ls.findIndex((x) => x.startsWith('node bin/dy.mjs ')); }
        ls.splice(last + 1, 0, l);
    }
    readme = ls.join('\n');
}
const mapPath = path.join(repo, 'docs/MODULE-MAP.md');
let map = fs.readFileSync(mapPath, 'utf8');
const a = map.indexOf('## 九、逐命令验收索引');
const b = map.indexOf('## 十、防遗漏的维护办法');
const sec = insertRows(map.slice(a, b), found.map.filter((r) => wanted.some((c) => c.cmd === cmdOf(r))), (l) => /^\| `(qianchuan|compass|fxg|buyin) [\w-]+` \|/.test(l) && cells(l).length === 5);
map = map.slice(0, a) + sec + map.slice(b);

console.log(`would register ${wanted.length} commands: ${wanted.map((c) => c.cmd).join(', ')}`);
console.log(`cli imports +${newImports.length}, MIN_ARGS +${minWanted.length}, README rows +${rmRows.length}, examples +${exWanted.length}, MAP rows +${found.map.filter((r) => wanted.some((c) => c.cmd === cmdOf(r))).length}`);
if (dry) process.exit(0);
fs.writeFileSync(cliPath, cli);
fs.writeFileSync(igPath, ig);
fs.writeFileSync(readmePath, readme);
fs.writeFileSync(mapPath, map);
console.log('written');
