import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COMMANDS, SITE_COMMANDS, main } from '../src/cli.mjs';

// docs/PLAYBOOK.md is the operator's guide for a new computer: one command line per step. Nothing tied those lines to the commands, so a renamed option or a new required one would have left
// the guide giving lines that fail at the first step. These checks read the PLAYBOOK and run each of its command lines through the real dispatcher (src/cli.mjs main) with a transport that
// throws: a line passes when its arguments are accepted, i.e. the run gets as far as asking for the transport, which is the first thing a command does that touches the outside world. Nothing is
// sent, no browser is opened, no platform value is read; the placeholders (<计划ID> and the like) are replaced by made-up values of the right shape.
// What this does NOT check: that the line does what the text says, or that its numbers (a budget, a date that has to be in the future) are right for a real plan.

const ROOT = path.resolve(import.meta.dirname, '..');
const PLAYBOOK = fs.readFileSync(path.join(ROOT, 'docs', 'PLAYBOOK.md'), 'utf8');
const STUB = 'PLAYBOOK_TEST_STUB_TRANSPORT_WAS_ASKED_FOR';
const SCRATCH = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-playbook-')));
fs.mkdirSync(path.join(SCRATCH, 'dy-work'), { mode: 0o700 }); // the PLAYBOOK's --out files go to ~/dy-work

const DAY = 86400000;
/** The Beijing calendar date `offset` days from today. */
const day = (offset) => new Date(Date.now() + 8 * 3600000 + offset * DAY).toISOString().slice(0, 10);
const IDS = { plan: '1000000000000001', plans: '1000000000000001,1000000000000002', aweme: '1000000000000003', product: '1000000000000004', products: '1000000000000004,1000000000000005' };
// the PLAYBOOK's example three deletes a batch's plans with `plan-delete --agreement ~/dy-work/batch-delete.json`: the command reads that file before it asks for a transport, so the file has to exist
fs.writeFileSync(path.join(SCRATCH, 'dy-work', 'batch-delete.json'), JSON.stringify({ targets: [{ id: IDS.plan, to: 'deleted', from: '旧名' }] }), { mode: 0o600 });

/** Every `node bin/dy.mjs …` and `node tools/with-identity.mjs …` line of the PLAYBOOK's code blocks, backslash continuations joined: [{ line, text }]. */
function commandLines(markdown) {
    const lines = markdown.split('\n');
    const found = [];
    let inFence = false;
    let current = null;
    lines.forEach((raw, i) => {
        if (raw.startsWith('```')) { inFence = !inFence; current = null; return; }
        if (!inFence) return;
        const text = raw.trim();
        if (current) {
            current.text += ` ${text.replace(/\\$/, '').trim()}`;
            if (!text.endsWith('\\')) { found.push(current); current = null; }
            return;
        }
        if (!/^node (bin\/dy\.mjs|tools\/with-identity\.mjs) /.test(text)) return;
        current = { line: i + 1, text: text.replace(/\\$/, '').trim() };
        if (!text.endsWith('\\')) { found.push(current); current = null; }
    });
    return found;
}

/** The words of a command line as a shell reads them, except that a <…> placeholder is one word whatever is inside it, and a # that starts a word ends the line (a trailing comment). */
function words(line) {
    const out = [];
    let word = '';
    let started = false;
    let quote = null;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (quote) { if (ch === quote) quote = null; else word += ch; continue; }
        if (ch === '<') {
            const close = line.indexOf('>', i);
            if (close > i) { word += line.slice(i, close + 1); i = close; started = true; continue; }
        }
        if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
        if (ch === '#' && !started) break;
        if (/\s/.test(ch)) { if (started) { out.push(word); word = ''; started = false; } continue; }
        word += ch;
        started = true;
    }
    if (started) out.push(word);
    return out;
}

/** The arguments with every placeholder replaced by a made-up value that has the shape the option wants. `command` is the command's own name (the value of --from / --to depends on it). */
function filled(command, args) {
    const isReport = command === 'report-export';
    const byOption = (option, token) => {
        const many = token.includes('[,');
        switch (option) {
            case '--id': return many ? IDS.plans : IDS.plan;
            case '--aweme': return IDS.aweme;
            case '--product': case '--keyword': return IDS.product;
            case '--add': case '--remove': return many ? IDS.products : IDS.product;
            case '--products-each': return IDS.products; // plan-create-batch: one plan per product, so two distinct products
            case '--name-template': return '测试计划{n}'; // plan-create-batch: the name needs {n} or {productId} when there is more than one target
            case '--name': return '测试计划A';
            case '--budget': return /30 起|至少 30>/.test(token) ? '30' : '300';
            case '--roi': return '2.5';
            case '--start': return isReport ? day(-7) : day(9);
            case '--end': return isReport ? day(-1) : day(10);
            case '--from': return { 'plan-rename': '旧名', 'plan-delete': '旧名', 'plan-budget': '300', 'plan-roi': '2.5', 'plan-edit-schedule': day(10), 'plan-edit-start': day(9) }[command] ?? 'x';
            case '--to': return { 'plan-rename': '新名', 'plan-budget': '400', 'plan-roi': '2.6', 'plan-edit-schedule': day(11), 'plan-edit-start': day(10) }[command] ?? 'x';
            default: return 'PLACEHOLDER';
        }
    };
    return args.map((token, i) => {
        const value = !token.startsWith('--') && /[<>…]/.test(token) ? byOption(args[i - 1], token) : token;
        return value.replace(/^~\//, `${SCRATCH}/`);
    });
}

/** Runs dy's arguments through the real dispatcher. The transport is asked for -> the arguments were accepted. */
async function dispatch(args) {
    const out = [];
    const err = [];
    const io = {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
        env: { HOME: SCRATCH, PATH: process.env.PATH, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(SCRATCH, 'no-session.json') },
        makeTransport: () => { throw new Error(STUB); },
    };
    const code = await main(args, io);
    return { code, out: out.join(''), err: err.join('') };
}

test('the extraction finds the PLAYBOOK\'s command lines, joins continued lines and reads placeholders and comments', () => {
    const sample = ['text', '```bash', 'node bin/dy.mjs qianchuan plan-switch --id <计划ID>[,<计划ID>…] \\', '  --from on --to off --out ~/dy-work/a.json    # 暂停', 'echo not a dy line', '```', 'node bin/dy.mjs not in a fence', '```', 'node bin/dy.mjs fxg product-counts', '```'].join('\n');
    const found = commandLines(sample);
    assert.deepEqual(found.map((f) => f.line), [3, 9]);
    assert.deepEqual(words(found[0].text), ['node', 'bin/dy.mjs', 'qianchuan', 'plan-switch', '--id', '<计划ID>[,<计划ID>…]', '--from', 'on', '--to', 'off', '--out', '~/dy-work/a.json']);
    assert.deepEqual(words('node bin/dy.mjs x --name "<测试计划名>" --budget <日预算，至少 300>'), ['node', 'bin/dy.mjs', 'x', '--name', '<测试计划名>', '--budget', '<日预算，至少 300>']);
    assert.deepEqual(filled('plan-budget', ['--id', '<计划ID>[,<计划ID>…]', '--from', '<现预算>', '--to', '<新预算>', '--out', '~/dy-work/b.json']),
        ['--id', IDS.plans, '--from', '300', '--to', '400', '--out', `${SCRATCH}/dy-work/b.json`]);
});

test('every command line of the PLAYBOOK is accepted by the command it names: its arguments get as far as asking for the transport (nothing is sent)', async () => {
    const lines = commandLines(PLAYBOOK);
    assert.ok(lines.length >= 50, `the PLAYBOOK's command lines were found (${lines.length})`);
    const problems = [];
    const skipped = [];
    let reachedTransport = 0;
    for (const { line, text } of lines) {
        const tokens = words(text);
        if (tokens.includes('…')) { skipped.push(line); continue; } // the one abbreviated line: "plan-create-uni-product … --pause-after-create --execute"
        let args = tokens.slice(2);
        if (tokens[1] === 'tools/with-identity.mjs') {
            // the wrapper: its own options, then "--", then dy's arguments
            const cut = args.indexOf('--');
            assert.ok(cut >= 0, `line ${line}: the wrapper line has a --`);
            args = args.slice(cut + 1);
        }
        const command = ['qianchuan', 'fxg', 'compass', 'buyin', 'session', 'overview'].includes(args[0]) ? args[1] : args[0];
        if (args.includes('--help') || args[0] === 'doctor') continue; // --help prints the usage; doctor asks the browser's debugging port, which these checks never do
        const r = await dispatch(filled(command, args));
        if (r.err.includes(STUB)) reachedTransport += 1;
        else problems.push(`line ${line}: ${text.slice(0, 110)} -> exit ${r.code}: ${r.err.replace(/\s+/g, ' ').slice(0, 260)}`);
    }
    assert.deepEqual(problems, []);
    assert.ok(skipped.length <= 2, `only abbreviated lines are skipped (${skipped.join(', ')})`);
    assert.ok(reachedTransport >= 50, `most lines were run (${reachedTransport})`);
});

test('the commands the PLAYBOOK\'s table of section 11 names exist', () => {
    const start = PLAYBOOK.indexOf('## 11. ');
    assert.ok(start >= 0, 'the PLAYBOOK has its section 11');
    const rows = PLAYBOOK.slice(start).split('\n').filter((l) => l.startsWith('| `'));
    assert.ok(rows.length >= 20, `the table's rows were found (${rows.length})`);
    const everyName = new Set(Object.entries(SITE_COMMANDS).filter(([site]) => site !== 'session').flatMap(([, commands]) => Object.keys(commands)));
    const problems = [];
    for (const row of rows) {
        const firstCell = row.split('|')[1];
        for (const [, token] of firstCell.matchAll(/`([^`]+)`/g)) {
            const parts = token.split(' ');
            if (parts[0] === 'dy') { if (!Object.hasOwn(COMMANDS, parts[1]) && !(parts[1] in SITE_COMMANDS)) problems.push(`dy ${parts[1]} is not a command`); continue; }
            if (parts.length === 2 && Object.hasOwn(SITE_COMMANDS, parts[0])) {
                if (!Object.hasOwn(SITE_COMMANDS[parts[0]], parts[1])) problems.push(`${token} is not a command`);
                continue;
            }
            if (/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(token) && !everyName.has(token)) problems.push(`${token} is not the name of a command of any site`);
        }
    }
    assert.deepEqual(problems, []);
});

test('section 3 leads with `dy overview products` (the catalogue, the figures and the picker in one command), its command lines are in the PLAYBOOK, and the hand-written join script is gone: 3.3 is a note that points to the command', () => {
    const from = PLAYBOOK.indexOf('## 3. ');
    const section = PLAYBOOK.slice(from, PLAYBOOK.indexOf('## 4. ', from));
    const at = (heading) => section.indexOf(heading);
    assert.ok(at('### 3.0 ') >= 0 && at('### 3.0 ') < at('### 3.1 ') && at('### 3.1 ') < at('### 3.2 ') && at('### 3.2 ') < at('### 3.3 '), '3.0 comes first, the single commands follow');
    assert.ok(SITE_COMMANDS.overview?.products, 'the command exists');
    const lines = commandLines(section).map((l) => words(l.text).slice(2).join(' '));
    assert.ok(lines.some((l) => l.startsWith('overview products --aweme <抖音号userId> --out ')), 'the three-source line');
    assert.ok(lines.some((l) => l.startsWith('overview products ') && !l.includes('--aweme')), 'and the two-source line, without --aweme');
    assert.doesNotMatch(section, /node - <<'EOF'/, 'the hand-written join script is gone');
    const note = section.slice(at('### 3.3 '));
    assert.match(note, /overview products/, '3.3 points to the command');
    assert.match(note, /不能当作销售为 0/, 'and keeps the rule a join must not break');
});

// ---- the front page. README.md has been the repository's front page since 2026-10-10 (what the project is, a quick start, the rules of a write, what was verified live, an
// index of the documents); the long reference it used to be is docs/REFERENCE.md. A front page rots the same way the PLAYBOOK would: its command lines, the commands it names and
// its command counts are checked against the code, and it may not grow back into a reference.
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const PLATFORM_SITES = ['qianchuan', 'compass', 'fxg', 'buyin'];

test('every command line of the README front page is accepted by the command it names: its arguments get as far as asking for the transport (nothing is sent)', async () => {
    const lines = commandLines(README);
    assert.ok(lines.length >= 8, `the README's command lines were found (${lines.length})`);
    const problems = [];
    let reachedTransport = 0;
    for (const { line, text } of lines) {
        const tokens = words(text);
        assert.ok(!tokens.includes('…'), `line ${line}: the front page has no abbreviated command line`);
        const args = tokens.slice(2);
        const command = [...PLATFORM_SITES, 'session', 'overview'].includes(args[0]) ? args[1] : args[0];
        if (args.includes('--help') || args[0] === 'doctor') continue;
        const r = await dispatch(filled(command, args));
        if (r.err.includes(STUB)) reachedTransport += 1;
        else problems.push(`line ${line}: ${text.slice(0, 110)} -> exit ${r.code}: ${r.err.replace(/\s+/g, ' ').slice(0, 260)}`);
    }
    assert.deepEqual(problems, []);
    assert.ok(reachedTransport >= 5, `the lines were run (${reachedTransport})`);
    // the front page shows PREVIEWS: a newcomer who copies a block must not write to the platform by doing so (the text says: look at the preview, then add --execute)
    assert.deepEqual(lines.filter(({ text }) => words(text).includes('--execute')).map(({ line }) => line), [], 'no command line of the front page carries --execute');
    assert.match(README, /不加 `--execute` 只是预览/, 'and it says so');
    assert.match(README, /建成就是开着的/, 'and it says that a new plan is ON unless --pause-after-create follows');
});

test('the commands the README names in its tables and command lines exist', () => {
    const everyName = new Set(Object.entries(SITE_COMMANDS).filter(([site]) => site !== 'session').flatMap(([, commands]) => Object.keys(commands)));
    const problems = [];
    let seen = 0;
    for (const [, token] of README.matchAll(/`([^`\n]+)`/g)) {
        const parts = token.split(' ');
        if (Object.hasOwn(SITE_COMMANDS, parts[0]) && parts.length >= 2 && /^[a-z][a-z0-9-]*$/.test(parts[1])) {
            seen += 1;
            if (!Object.hasOwn(SITE_COMMANDS[parts[0]], parts[1])) problems.push(`${parts[0]} ${parts[1]} is not a command`);
            continue;
        }
        // a bare command name of the form plan-budget, report-export …
        if (/^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(token) && /^(plan|report|uni|overview)-/.test(token)) { seen += 1; if (!everyName.has(token)) problems.push(`${token} is not the name of a command of any site`); }
    }
    assert.deepEqual(problems, []);
    assert.ok(seen >= 12, `command names were found (${seen})`);
});

test('the README\'s command counts are the registry\'s: the total, reads and writes, and each platform site', () => {
    const count = (site) => Object.keys(SITE_COMMANDS[site]).length;
    const isWrite = (module) => Object.hasOwn(module.options ?? {}, 'execute');
    const all = PLATFORM_SITES.flatMap((site) => Object.values(SITE_COMMANDS[site]));
    const writes = all.filter(isWrite).length;
    const said = README.match(/\*\*(\d+) 条平台命令\*\*（(\d+) 读、(\d+) 写）：千川 (\d+)、罗盘 (\d+)、抖店 (\d+)、百应 (\d+)/);
    assert.ok(said, 'the README states the counts in the one sentence this test reads');
    assert.deepEqual(said.slice(1).map(Number), [all.length, all.length - writes, writes, count('qianchuan'), count('compass'), count('fxg'), count('buyin')]);
    assert.ok(Object.hasOwn(SITE_COMMANDS, 'overview') && Object.hasOwn(SITE_COMMANDS.overview, 'products'), 'the cross-site command the README names beside them exists');
});

test('the README stays a front page: short, with the links a newcomer needs, and without the per-command table (that is docs/REFERENCE.md)', () => {
    const lines = README.split('\n');
    assert.ok(lines.length <= 150, `at most 150 lines (${lines.length})`);
    assert.ok(README.length <= 20000, `at most 20 000 characters (${README.length})`);
    assert.ok(Math.max(...lines.map((l) => l.length)) <= 400, 'no line is a wall of text');
    for (const target of ['docs/PLAYBOOK.md', 'docs/REFERENCE.md', 'docs/HANDOFF.md', 'docs/VALIDATION.md', 'docs/MODULE-MAP.md']) assert.ok(README.includes(`](${target})`), `links to ${target}`);
    assert.equal([...README.matchAll(/^\| `(?:overview|fxg|compass|qianchuan|buyin) [a-z][a-z-]*` \|/gm)].length, 0, 'no row of a per-command table: tools/dev/apply-registration.mjs and test/docs.test.mjs keep that table in docs/REFERENCE.md');
    assert.match(fs.readFileSync(path.join(ROOT, 'docs', 'REFERENCE.md'), 'utf8'), /\]\(\.\.\/README\.md\)/, 'and the reference points back at the front page');
});
