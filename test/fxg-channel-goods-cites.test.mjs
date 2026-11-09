import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    ALLOWLIST_NAMES, CHECK_STATUS_NAMES, PAGE_WARNINGS, REVIEW_NOTE, STATUS_NAMES, ZERO_STOCK_WARNING,
} from '../src/commands/fxg/channel-goods-common.mjs';

// The `// CITE <file> @<offset> <code>` lines of the 渠道品 commands say where in the goods app's front-end code a request, a body or a rule was read (docs: the header of
// src/commands/fxg/channel-goods-common.mjs). They are only worth something if they are what the scripts hold. The scripts are in the evidence directory outside this repository
// (~/Desktop/douyin-engineering-evidence/bundles-2026-10-20-channel-goods/… and …/bundles/fxg/…): where they are not on the machine, the checks that need them are skipped, and the
// checks that need only the sources still run. Nothing here is a platform value or a platform request.

const ROOT = path.resolve(import.meta.dirname, '..');
const STORE = path.join(os.homedir(), 'Desktop', 'douyin-engineering-evidence');
const JS = 'lf3-fe.ecombdstatic.com/obj/ecom-cdn-default/cyborg_v2/ffa-goods/static/js';
const ROOTS = [path.join(STORE, 'bundles-2026-10-20-channel-goods', JS), path.join(STORE, 'bundles', 'fxg', JS)].filter((d) => fs.existsSync(d));
const SOURCES = fs.readdirSync(path.join(ROOT, 'src/commands/fxg')).filter((f) => /^channel-goods-.*\.mjs$/.test(f)).sort();
const sourceOf = (f) => fs.readFileSync(path.join(ROOT, 'src/commands/fxg', f), 'utf8');
const CITE = /^\/\/ CITE (\S+) @(\d+) (.+)$/gm;
const citesOf = (f) => [...sourceOf(f).matchAll(CITE)].map((m) => ({ file: m[1], offset: Number(m[2]), excerpt: m[3] }));
const scriptText = (file) => {
    for (const dir of ROOTS) {
        for (const full of [path.join(dir, file), path.join(dir, 'async', file)]) if (fs.existsSync(full)) return fs.readFileSync(full, 'utf8');
    }
    return null;
};
const walk = (d, out = []) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p);
    }
    return out;
};
const enc = (text) => [...text].map((c) => (c.charCodeAt(0) > 127 ? `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}` : c)).join('');
const skipWithoutScripts = (t) => { if (ROOTS.length === 0) { t.skip('the script store is not on this machine'); return true; } return false; };

test('the sources cite the page\'s code: the six command files are there, each with CITE lines, the helper with the most; no line is cited twice; every excerpt is real code, not a stub', () => {
    assert.deepEqual(SOURCES, ['channel-goods-bind.mjs', 'channel-goods-common.mjs', 'channel-goods-create.mjs', 'channel-goods-delete.mjs', 'channel-goods-list.mjs', 'channel-goods-status.mjs', 'channel-goods-update.mjs']);
    const counts = Object.fromEntries(SOURCES.map((f) => [f, citesOf(f).length]));
    for (const [f, n] of Object.entries(counts)) assert.ok(n >= 2, `${f} cites ${n} lines`);
    assert.ok(counts['channel-goods-common.mjs'] >= 40, `the helper cites ${counts['channel-goods-common.mjs']} lines`);
    assert.ok(counts['channel-goods-bind.mjs'] >= 12, `bind cites ${counts['channel-goods-bind.mjs']} lines`);
    assert.ok(counts['channel-goods-update.mjs'] >= 8, `update cites ${counts['channel-goods-update.mjs']} lines`);
    const all = SOURCES.flatMap((f) => citesOf(f).map((c) => ({ ...c, from: f })));
    const keys = all.map((c) => `${c.from} ${c.file}@${c.offset}`);
    assert.equal(new Set(keys).size, keys.length, 'no cite twice in one file');
    for (const c of all) {
        assert.match(c.file, /^[\w.@-]+\.js$/, c.file);
        assert.ok(c.excerpt.length >= 20, `${c.from} ${c.file}@${c.offset}: ${c.excerpt}`);
        assert.doesNotMatch(c.excerpt, /\s$/, `${c.file}@${c.offset}: no trailing space`);
    }
    // the scripts the cites name: the goods app's new chunks and the older store
    const files = new Set(all.map((c) => c.file));
    for (const f of ['38492.e3b4103c.js', '92020.51ccd339.js', '82696.ce79c27d.js', 'channel-goods-create.e9f65490.js', 'channel-goods-manage-list.e802c3f2.js', 'main.72e835e5.js']) assert.ok(files.has(f), f);
});

test('every CITE line is what the script holds at that offset (the raw character offset of the decoded file), word for word', (t) => {
    if (skipWithoutScripts(t)) return;
    const wrong = [];
    let checked = 0;
    for (const f of SOURCES) {
        for (const c of citesOf(f)) {
            const text = scriptText(c.file);
            if (text === null) { wrong.push(`${f}: no script ${c.file} in the store`); continue; }
            checked += 1;
            if (!text.startsWith(c.excerpt, c.offset)) wrong.push(`${f}: ${c.file} @${c.offset} does not hold "${c.excerpt.slice(0, 60)}…" (it holds "${text.slice(c.offset, c.offset + 60)}…")`);
        }
    }
    assert.deepEqual(wrong, []);
    assert.ok(checked >= 70, `${checked} cites were checked`);
});

test('the shop flags the tool asks for are the page\'s array, in the page\'s order, all 78', (t) => {
    if (skipWithoutScripts(t)) return;
    const cite = citesOf('channel-goods-common.mjs').find((c) => c.file === 'main.72e835e5.js' && c.excerpt.startsWith('A=["gray_by_shop_conflict_appeal"'));
    assert.ok(cite, 'the array is cited');
    const text = scriptText('main.72e835e5.js');
    const start = cite.offset + 2; // the "[" after "A="
    const end = text.indexOf(']', start);
    assert.equal(text[start], '[');
    assert.deepEqual(JSON.parse(text.slice(start, end + 1)), [...ALLOWLIST_NAMES]);
    assert.equal(ALLOWLIST_NAMES.length, 78);
});

test('the texts the tool repeats from the page are in the page\'s scripts: the three warnings, the zero-stock warning, the success line, the status labels, and every 「…」 quote of the sources', (t) => {
    if (skipWithoutScripts(t)) return;
    const scripts = ROOTS.flatMap((dir) => walk(dir)).map((f) => fs.readFileSync(f, 'utf8'));
    const inPage = (text) => scripts.some((s) => s.includes(enc(text)));
    const missing = [];
    const must = (label, text) => { if (!inPage(text)) missing.push(`${label}: ${text}`); };
    PAGE_WARNINGS.forEach((w, i) => must(`PAGE_WARNINGS[${i}]`, w));
    ZERO_STOCK_WARNING.split('：').forEach((part) => must('ZERO_STOCK_WARNING', part));
    must('REVIEW_NOTE', REVIEW_NOTE.split('（')[0]);
    for (const [n, label] of Object.entries(STATUS_NAMES)) must(`STATUS_NAMES ${n}`, label);
    for (const [n, label] of Object.entries(CHECK_STATUS_NAMES)) must(`CHECK_STATUS_NAMES ${n}`, label);
    // the convention of these sources: a 「…」 quote is the page's own text (an abbreviation has "…" or a placeholder in it and is not checked)
    let quotes = 0;
    for (const f of SOURCES) {
        const code = sourceOf(f).split('\n').filter((l) => !l.startsWith('// CITE')).join('\n');
        for (const m of code.matchAll(/「([^」]+)」/g)) {
            if (/[…<]/.test(m[1]) || /\$\{/.test(m[1])) continue;
            quotes += 1;
            must(`${f} 「…」`, m[1]);
        }
    }
    assert.deepEqual(missing, []);
    assert.ok(quotes >= 10, `${quotes} quotes were checked`);
});

test('the numbers the tool takes from the page\'s code are in the cited code: the price rule (0.01 to 9999999.99, two decimals), the title default of 60, the 200 of the add modal\'s UIDs, the bound-list read\'s page -1', (t) => {
    if (skipWithoutScripts(t)) return;
    const create = scriptText('92020.51ccd339.js');
    assert.ok(create.includes('min:.01*!i,max:9999999.99,precision:2'), 'the price rule');
    assert.ok(create.includes('max_length)?n:60'), 'the title limit default');
    assert.ok(create.includes('k=void 0===j?200:j'), 'the 200 UIDs an add takes');
    assert.ok(create.includes('Nl:function(){return o}') && create.includes('a=20,o=-1'), 'page size -1 for the bound list, 20 for the dropdown');
    const list = scriptText('channel-goods-manage-list.e802c3f2.js');
    assert.ok(list.includes('startPage:1,rowClassName:"row-vertical-top",rowKey:"channel_id"'), 'pages of the list count from startPage 1');
});
