#!/usr/bin/env node
// tools/driver-check.mjs — check a page-driver script (JSON) offline, the way `runSteps` will check it before its first step.
//
//   node tools/driver-check.mjs steps.json [--window-seconds 50]
//
// Opens no browser and no network; reads the one file you name. Prints whether the script is valid (and, if not, every problem with its step index), how many
// steps it has, whether its STEPS act on the page (a step that clicks, types, …) — and that `dy capture --script` needs the interception (`--block-writes`, `--out`, no `--keep-tab`) for EVERY script, whatever its steps:
// the driver answers a native dialog the page opens by itself and the page goes on (S2-01) — and its total time limit (with --window-seconds: whether it fits the window that is left after arming, less the two seconds capture
// keeps for late requests — the way `capture --script` will demand), and whether a survey asks to reveal the page's own words (its result is then for the operator's eyes only). Exit 0 valid, 2 not valid or misused.

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SCRIPT_TAIL_MS, scriptFits } from '../src/capture-script.mjs';
import { DEFAULT_LIMITS, STEP_TYPES, actsOnPage, parseSteps, revealsPageText } from '../src/page-driver.mjs';

const USAGE = 'node tools/driver-check.mjs <steps.json> [--window-seconds <n>]';
const MAX_BYTES = 256 * 1024;

export function main(argv, { out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s), readFile = (p) => fs.readFileSync(p, 'utf8'), stat = (p) => fs.statSync(p) } = {}) {
    let file = null;
    let windowSeconds = null;
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--window-seconds') windowSeconds = Number(argv[i += 1]);
        else if (a === '--help' || a === '-h') { out(`${USAGE}\n`); return 0; }
        else if (a.startsWith('--') || file !== null) { err(`unknown argument ${a}\n${USAGE}\n`); return 2; }
        else file = a;
    }
    if (file === null) { err(`${USAGE}\n`); return 2; }
    if (windowSeconds !== null && !(windowSeconds > 0)) { err('--window-seconds must be a positive number\n'); return 2; }
    let text;
    try {
        const s = stat(file);
        if (!s.isFile()) { err(`${file} is not a file\n`); return 2; }
        if (s.size > MAX_BYTES) { err(`${file} is larger than ${MAX_BYTES} bytes: a script is a few kilobytes\n`); return 2; }
        text = readFile(file);
    } catch (e) { err(`cannot read ${file} (${e.code ?? 'error'})\n`); return 2; }
    let script;
    try { script = parseSteps(text); } catch (e) {
        err(`${e.message}\n`);
        return 2;
    }
    const acts = actsOnPage(script);
    const total = script.options.totalTimeoutMs ?? DEFAULT_LIMITS.totalTimeoutMs;
    const types = STEP_TYPES.map((t) => [t, script.steps.filter((s) => s.do === t).length]).filter(([, n]) => n > 0).map(([t, n]) => `${t} ${n}`).join(', ');
    const reveals = revealsPageText(script);
    out(`valid: ${script.steps.length} step(s) (${types}); total time limit ${total} ms; its steps ${acts ? 'act on' : 'only look at'} the page: \`capture --script\` needs --block-writes, --out and no --keep-tab for every script, whatever its steps (the driver answers a native dialog the page opens by itself, and the page goes on)${reveals ? '; REVEALS page text (survey reveal): its result holds the page\'s own words — keep it out of logs and out of anything committed' : ''}\n`);
    // (the same arithmetic as `capture --script` makes before it opens anything: the window less the tail that late requests need — src/capture-script.mjs)
    if (windowSeconds !== null && !scriptFits(total, windowSeconds * 1000).fits) {
        err(`the total time limit (${total} ms) is longer than the window (${windowSeconds} s) that is left after arming, less the ${SCRIPT_TAIL_MS / 1000} s that capture keeps for late requests: lower totalTimeoutMs or raise --seconds\n`);
        return 2;
    }
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
    process.exitCode = main(process.argv.slice(2));
}
