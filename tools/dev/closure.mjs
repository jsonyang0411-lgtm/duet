#!/usr/bin/env node
// Import closure of a file set over UNTRACKED files: which uncommitted files must be committed together with the set?
//   node closure.mjs <glob-ish prefixes as regexes joined by ,>   (run from the repo root)
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
const tracked = new Set(execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean));
const untracked = execSync('git ls-files --others --exclude-standard', { encoding: 'utf8' }).split('\n').filter(Boolean);
const modified = execSync('git diff --name-only', { encoding: 'utf8' }).split('\n').filter(Boolean);
const patterns = process.argv[2].split(',').map((p) => new RegExp(p));
const set = new Set(untracked.filter((f) => patterns.some((r) => r.test(f))));
const extra = new Map();
const queue = [...set];
while (queue.length) {
    const f = queue.pop();
    const text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
        const r = path.normalize(path.join(path.dirname(f), m[1]));
        if (!fs.existsSync(r)) continue;
        const isNew = !tracked.has(r) && !set.has(r);
        const isMod = modified.includes(r) && !set.has(r);
        if (isNew) { set.add(r); extra.set(r, f); queue.push(r); }
        else if (isMod && !extra.has(r)) extra.set(r + ' (tracked, modified)', f);
    }
}
console.log('set size', set.size);
console.log('pulled in from outside the patterns:');
for (const [k, v] of extra) console.log('  ', k, '<-', v);
fs.writeFileSync(process.argv[3] ?? '/dev/null', [...set].sort().join('\n') + '\n');
