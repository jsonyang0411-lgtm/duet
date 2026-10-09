import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { parseArgs } from '../src/args.mjs';
import { main as checkMain } from '../tools/driver-check.mjs';
import { help, options as captureOptions } from '../src/commands/capture.mjs';
import { SCRIPT_MAX_BYTES, SCRIPT_TAIL_MS, prepareScript, scriptFits } from '../src/capture-script.mjs';
import * as realDriver from '../src/page-driver.mjs';
import { LOCK_DIR, TAB, URL_, miniChrome } from './capture-helpers.mjs';
import { ACT, DIR, LOOK, fakeDriver, noBrowser, runScript, scriptArgv, scriptFile, tagged } from './capture-script-helpers.mjs';

// `capture --script`: what is settled before the browser is touched. I1 (the file and the script are read and checked first), I2 (only with --url: the driver acts in the tab the run
// opened, never in one somebody is using), I3 (EVERY script needs --block-writes and --out and no --keep-tab, whatever its steps — S2-01; the script must fit the window after arming less a tail).

// ---- I1: parsed before any browser is touched

test('I1: the script is read and checked before the browser is touched: parseSteps comes first, then the tab is opened; a run that is refused opens nothing and leaves no file', async () => {
    const events = [];
    const f = fakeDriver({ events });
    const page = miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
    const open = page.transport.openFresh;
    page.transport.openFresh = (...a) => { events.push('openFresh'); return open(...a); };
    const r = await runScript(scriptArgv(scriptFile(LOOK)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(events.slice(0, 2), ['parseSteps', 'openFresh'], 'the script is parsed first, the tab opened after');
    const bad = await noBrowser(scriptArgv(scriptFile('[{"do":"eval","code":"1"},{"do":"click"}]')));
    assert.equal(bad.code, 2);
    assert.equal(bad.touched, false, 'nothing was opened');
    assert.equal(bad.wrote, false, 'and no --out file was left behind');
});

test('I1: an invalid script is a usage error (exit 2) whose message names the step — every step that is wrong, with its type — and nothing runs', async () => {
    const cases = [
        ['[{"do":"eval","code":"1"},{"do":"click"}]', /step 0 \(eval\): unknown step type "eval".*step 1 \(click\): needs selector or text/],
        ['[{"do":"survey"},{"do":"click","text":"甲","bogus":1}]', /step 1 \(click\): unknown property "bogus"/],
        ['{"steps":[{"do":"wait","ms":99999}]}', /step 0 \(wait\)/],
        ['{"steps":[]}', /the script has no steps/],
        ['not json', /not valid JSON/],
        [JSON.stringify(Array.from({ length: 201 }, () => ({ do: 'survey' }))), /201 steps: at most 200 are allowed/],
        ['{"steps":[{"do":"survey"}],"extra":1}', /unknown script property "extra"/],
    ];
    for (const [text, why] of cases) {
        const file = scriptFile(text);
        const r = await noBrowser(scriptArgv(file));
        assert.equal(r.code, 2, text.slice(0, 60));
        assert.match(r.err, /^\[USAGE\] --script \S+script-\d+\.json: the script is not valid — /, r.err);
        assert.match(r.err, why, text.slice(0, 60));
        assert.match(r.err, /hint: Nothing was opened or run/);
        assert.equal(r.touched, false, text.slice(0, 60));
        assert.equal(r.wrote, false);
    }
});

test('I1: the file must be a regular file of at most 256 KB — a missing file, a directory, a named pipe (opening one would hang), and a file one byte too big are refused before anything is opened; one of exactly 256 KB is read', async () => {
    const missing = await noBrowser(scriptArgv(path.join(DIR, 'no-such-script.json')));
    assert.equal(missing.code, 2);
    assert.match(missing.err, /--script \S+no-such-script\.json: cannot read it \(ENOENT\)/);
    assert.equal(missing.touched, false);
    const dir = await noBrowser(scriptArgv(DIR));
    assert.equal(dir.code, 2);
    assert.match(dir.err, /is not a regular file/);
    assert.equal(dir.touched, false);
    const pipe = path.join(DIR, 'a-pipe');
    let made = true;
    try { execFileSync('mkfifo', [pipe]); } catch { made = false; }
    if (made) {
        const p = await noBrowser(scriptArgv(pipe));
        assert.equal(p.code, 2, 'a named pipe is not read: the run would wait for ever');
        assert.match(p.err, /is not a regular file/);
        assert.equal(p.touched, false);
    }
    const body = '{"steps":[{"do":"survey"}],"totalTimeoutMs":20000}';
    const exact = scriptFile(body + ' '.repeat(SCRIPT_MAX_BYTES - body.length));
    assert.equal(fs.statSync(exact).size, SCRIPT_MAX_BYTES);
    const ok = await runScript(scriptArgv(exact), undefined, { pageDriver: fakeDriver().pageDriver });
    assert.equal(ok.code, 0, `${SCRIPT_MAX_BYTES} bytes are allowed: ${ok.err}`);
    const big = scriptFile(body + ' '.repeat(SCRIPT_MAX_BYTES + 1 - body.length));
    const tooBig = await noBrowser(scriptArgv(big));
    assert.equal(tooBig.code, 2);
    assert.match(tooBig.err, new RegExp(`is ${SCRIPT_MAX_BYTES + 1} bytes, more than the ${SCRIPT_MAX_BYTES} a script may have`));
    assert.equal(tooBig.touched, false);
    const empty = await noBrowser(['--url', '/a/b', '--script', '']);
    assert.equal(empty.code, 2);
    assert.match(empty.err, /--script needs a file name/);
});

test('I1: whatever the parser throws is a usage error — also an error that is no DyError — and the script is parsed by the driver the run was given (a stand-in), from the text of the file', async () => {
    const seen = [];
    const odd = { pageDriver: { parseSteps: (text) => { seen.push(text); throw new Error('the parser broke'); } } };
    const file = scriptFile(LOOK);
    const r = await noBrowser(scriptArgv(file), odd);
    assert.equal(r.code, 2);
    assert.match(r.err, /^\[USAGE\] --script \S+script-\d+\.json: the parser broke\n/);
    assert.equal(r.touched, false);
    assert.deepEqual(seen, [JSON.stringify(LOOK)], 'the text of the file, as it is');
});

// ---- I2: only with --url

test('I2: --script without --url is a usage error — the driver acts only in the background tab the run opened itself — and nothing is opened, whatever else is given', async () => {
    for (const script of [LOOK, ACT]) {
        const r = await noBrowser(['--block-writes', '--seconds', '60', '--arm-after', '10', '--script', scriptFile(script)]);
        assert.equal(r.code, 2);
        assert.match(r.err, /--script needs --url: the driver acts only in the background tab this run opens itself, never in a tab you are using/);
        assert.match(r.err, /hint: Add --url <page>/);
        assert.equal(r.touched, false);
        assert.equal(r.wrote, false);
    }
    const bare = await noBrowser(['--seconds', '30', '--script', scriptFile(LOOK)], { out: false });
    assert.equal(bare.code, 2, 'also a script that only looks: it would look at a tab somebody is using');
    assert.equal(bare.touched, false);
});

test('I2: with --url the driver is given the page connection the run attached to — the tab the run opened — and no session of a child target; while it runs the tab is not navigated or closed (that is the run\'s own end, after the window)', async () => {
    const page = miniChrome({ tab: { targetId: TAB, href: URL_('/a/b') } });
    const seen = {};
    const f = fakeDriver({ run: async () => {
        Object.assign(seen, { navigations: page.calls('Page.navigate').length, closed: page.conn.closed, closeTargets: page.calls('Target.closeTarget').length });
        return { ok: true, steps: [], requests: 0 };
    } });
    const r = await runScript(scriptArgv(scriptFile(ACT)), undefined, { page, pageDriver: f.pageDriver });
    assert.equal(r.code, 0, r.err);
    assert.equal(f.tabs.length, 1);
    assert.equal(f.tabs[0].conn, page.conn, 'the page\'s own connection');
    assert.deepEqual(f.tabs[0].rest, [], 'no sessionId, no options: it is the tab, not one of its frames');
    assert.equal(f.calls[0].tab, f.tabs[0], 'and that tab is what runSteps drives');
    assert.deepEqual(seen, { navigations: 0, closed: false, closeTargets: 0 }, 'nothing has navigated or closed the tab by the time the driver runs');
    assert.equal(page.calls('Page.navigate').length, 1, 'afterwards the run leaves the page for about:blank under the interception, as at the end of every --url run');
    assert.equal(page.conn.closed, true, 'and closes the tab it opened');
});

// ---- I3 / S2-01: what a script needs — EVERY script, whatever its steps

// SW-01 (the second review) closed the two answers that let the run go on after the driver answered a dialog of the page's own, `accept` and `dismiss`; the third look (S2-01) found that ANY answer does:
// the driver answers every native dialog the page opens by itself (Page.handleJavaScriptDialog), `stop` (the default) and `fail` answer no — and the page then goes on with its own code, a write on
// its No branch, what follows an alert. Measured by the independent check: 4 of 4 pages wrote with nothing intercepting (the default policy, fail, an alert and a prompt); and by the rows of
// tools/capture-e2e.mjs (script-dialog-stop-look and the others). So no script needs nothing: whatever its steps and its dialog policy, a script needs --block-writes and --out and may not go
// with --keep-tab, and a script whose steps only look is just a script whose steps do not act.
const WAITING = [{ do: 'waitFor', selector: '#ready' }, { do: 'wait', ms: 1000 }, { do: 'exists', selector: '#ready', expect: true }];
/** Every kind of script there is: its steps look or act, and its dialog policy is none, or one of the four, in the header or in a step. */
const KINDS = [
    ['steps that only look, no dialog policy', { version: 1, totalTimeoutMs: 20_000, steps: WAITING }],
    ['steps that act', ACT],
    ...['stop', 'fail', 'accept', 'dismiss'].map((policy) => [`steps that only look, the dialog policy ${policy} in the header`, { version: 1, dialog: policy, totalTimeoutMs: 20_000, steps: WAITING }]),
    ...['stop', 'fail', 'accept', 'dismiss'].map((policy) => [`steps that only look, the dialog policy ${policy} in step 1`, { version: 1, totalTimeoutMs: 20_000, steps: WAITING.map((st, i) => (i === 1 ? { ...st, dialog: policy } : st)) }]),
    ['steps that act, the dialog policy accept in the header', { ...ACT, dialog: 'accept' }],
];

test('S2-01: a script of ANY kind — steps that only look or act, no dialog policy or stop, fail, accept, dismiss in the header or in a step — without --block-writes is refused before anything is opened (exit 2, no tab, no file), and the error names the reason: the driver answers the page\'s own dialogs and the page then goes on', async () => {
    for (const [name, script] of KINDS) {
        const file = scriptFile(script);
        // (a --out is given here: the refusal is the script's own, not the one --block-writes makes of a missing --out)
        const r = await noBrowser(['--url', '/a/b', '--seconds', '60', '--script', file]);
        assert.equal(r.code, 2, `${name}: ${r.err}`);
        assert.match(r.err, /^\[USAGE\] --script \S+: a script needs --block-writes \(every write the page sends is intercepted, recorded and failed\), whatever its steps: the driver answers every native dialog the page opens by itself/, `${name}: ${r.err}`);
        assert.match(r.err, /the page then goes on with what its own code does next \(a write, perhaps, on its No branch\)/, name);
        assert.match(r.err, /hint: Add --block-writes and --out <file>\./, name);
        assert.equal(r.touched, false, `${name}: nothing was opened`);
        assert.equal(r.wrote, false, `${name}: and no --out file was left behind`);
    }
    // (the same refusal when --block-writes is given as a plain --block text: that is not every write)
    const onlyBlock = await noBrowser(['--url', '/a/b', '--seconds', '60', '--block', 'modifySku', '--script', scriptFile(ACT)]);
    assert.equal(onlyBlock.code, 2, '--block texts are not every write');
    assert.match(onlyBlock.err, /a script needs --block-writes/);
    assert.equal(onlyBlock.touched, false);
});

test('S2-01: a script of ANY kind with --block-writes but no --out is refused before anything is opened — and with --keep-tab too, whatever its steps: the page the script drove would stay alive with the interception off', async () => {
    for (const [name, script] of KINDS) {
        const file = scriptFile(script);
        const noOut = await noBrowser(['--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', '--script', file], { out: false });
        assert.equal(noOut.code, 2, name);
        assert.match(noOut.err, /--out/, `${name}: --block-writes itself asks for the --out first`);
        assert.equal(noOut.touched, false, name);
        const keep = await noBrowser(scriptArgv(file, ['--keep-tab']));
        assert.equal(keep.code, 2, `${name}: ${keep.err}`);
        assert.match(keep.err, /^\[USAGE\] --keep-tab cannot go with --script, whatever its steps: the page the script drove would stay alive with the interception off/, name);
        assert.match(keep.err, /a page that retries a request it saw fail completes it, and one whose native dialog the driver answered goes on with what it does next/, name);
        assert.match(keep.err, /hint: Without --keep-tab the run leaves that page under the interception and closes the tab\./, name);
        assert.equal(keep.touched, false, name);
        assert.equal(keep.wrote, false, name);
    }
});

test('S2-01: a script of ANY kind that has what it needs runs — the driver is called once, in the tab the run opened, under the interception — and the [SCRIPT] line says what its steps do and that the driver answers a dialog of the page\'s own and the page goes on', async () => {
    for (const [name, script] of KINDS) {
        const f = fakeDriver();
        const r = await runScript(scriptArgv(scriptFile(script)), undefined, { pageDriver: f.pageDriver });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(f.calls.length, 1, `${name}: the script runs`);
        assert.equal(r.result.blockWrites.armed, true, `${name}: under an armed interception`);
        assert.equal(r.result.blockWrites.logoutGuard.active, true, name);
        const line = tagged(r.err).find((l) => l.startsWith('[SCRIPT]'));
        const acts = name.startsWith('steps that act');
        assert.match(line, new RegExp(`^\\[SCRIPT\\] starting 3 step\\(s\\) \\(its steps ${acts ? 'act on' : 'only look at'} the page, total limit 20000 ms of the 50 s left after arming\\) in the tab this run opened`), `${name}: ${line}`);
        assert.match(line, /it answers a native dialog the page opens by itself, and the page then goes on with its own code, which only the interception holds back/, name);
        assert.match(line, /this is no guarantee that nothing is written: read the object back afterwards/, name);
        assert.doesNotMatch(line, /only looks at the page and runs now|needs no interception/, name);
    }
});

test('S2-01: prepareScript refuses a script that lacks --block-writes, --out or has --keep-tab with its own words, whatever its steps — and says whether the STEPS act (acts), nothing more: there is no kind of script that needs nothing', () => {
    const fakeFs = (files) => ({ statFile: (p) => ({ isFile: () => true, size: Buffer.byteLength(files[p]) }), readFile: (p) => files[p] });
    const common = { driver: realDriver, seconds: 60, armAfter: 10, blockWrites: true };
    const prep = (script, opts = { out: 'o.json' }, extra = {}) => prepareScript({ script: 's.json', url: '/a/b', ...opts }, { ...common, ...extra, ...fakeFs({ 's.json': JSON.stringify(script) }) });
    for (const [name, script] of KINDS) {
        assert.throws(() => prep(script, { out: 'o.json' }, { blockWrites: false }), /\[USAGE\] --script s\.json: a script needs --block-writes \(every write the page sends is intercepted, recorded and failed\), whatever its steps/, name);
        assert.throws(() => prep(script, {}), /\[USAGE\] --script s\.json: a script needs --out <file> \(the requests the interception holds are recorded there\), whatever its steps/, name);
        assert.throws(() => prep(script, { out: 'o.json', 'keep-tab': true }), /\[USAGE\] --keep-tab cannot go with --script, whatever its steps/, name);
        const p = prep(script);
        assert.equal(p.acts, name.startsWith('steps that act'), `${name}: acts says what the steps do`);
        assert.equal(Object.hasOwn(p, 'actsBy'), false, 'the dialog policy is no kind of acting any more');
    }
    // (the order: the missing --block-writes is told before the missing --out, and both before the file is read)
    assert.throws(() => prepareScript({ script: 'missing.json', url: '/a/b' }, { ...common, blockWrites: false, statFile: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } }), /a script needs --block-writes/);
    assert.throws(() => prepareScript({ script: 'missing.json', url: '/a/b' }, { ...common, statFile: () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } }), /a script needs --out <file>/);
    // the window is the one after arming, always
    const p = prep(ACT);
    assert.equal(p.windowMs, 50_000);
    assert.equal(p.budgetMs, 48_000);
});

test('S2-01: tools/driver-check.mjs says what the steps do and that `capture --script` needs --block-writes, --out and no --keep-tab for every script — the offline form of the check capture makes', () => {
    const run = (text) => {
        const out = [];
        const code = checkMain(['s.json'], { out: (x) => out.push(x), err: () => {}, readFile: () => text, stat: () => ({ isFile: () => true, size: Buffer.byteLength(text) }) });
        return { code, out: out.join('') };
    };
    for (const [name, script] of KINDS) {
        const r = run(JSON.stringify(script));
        assert.equal(r.code, 0, name);
        assert.match(r.out, new RegExp(`; its steps ${name.startsWith('steps that act') ? 'act on' : 'only look at'} the page: \`capture --script\` needs --block-writes, --out and no --keep-tab for every script, whatever its steps \\(the driver answers a native dialog the page opens by itself, and the page goes on\\)`), `${name}: ${r.out}`);
        assert.doesNotMatch(r.out, /needs no interception|only watches the page/, name);
    }
});

test('I3: a survey that reveals the page\'s own words is refused — what capture prints and records never carries page text — and so is --script-despite-uncovered without --script, and without --block-writes (where, nothing being intercepted, nothing can be uncovered)', async () => {
    const r = await noBrowser(scriptArgv(scriptFile({ totalTimeoutMs: 20000, steps: [{ do: 'waitFor', text: '甲' }, { do: 'survey', reveal: true }] })));
    assert.equal(r.code, 2);
    assert.match(r.err, /step 1 \(survey\) asks for the page's own words \(reveal: true\): what capture prints and records never carries page text/);
    assert.equal(r.touched, false);
    assert.equal(r.wrote, false);
    const d = await noBrowser(['--url', '/a/b', '--script-despite-uncovered', '--block-writes', '--seconds', '30']);
    assert.equal(d.code, 2);
    assert.match(d.err, /--script-despite-uncovered goes with --script/);
    assert.equal(d.touched, false);
    // and it goes with --block-writes: nothing is intercepted without it, so nothing can be uncovered (a flag that does nothing is refused, as --arm-after is) — this is told before the script is asked what it needs
    const flat = await noBrowser(['--url', '/a/b', '--seconds', '30', '--script', scriptFile(LOOK), '--script-despite-uncovered']);
    assert.equal(flat.code, 2);
    assert.match(flat.err, /--script-despite-uncovered goes with --block-writes: nothing is intercepted without it, so nothing can be uncovered/);
    assert.doesNotMatch(flat.err, /a script needs --block-writes/, 'the more specific refusal comes first');
    assert.equal(flat.touched, false);
});

// ---- SW-07: the recording is written over its --out file

// The run writes a placeholder over its --out file the moment it starts and the recording over it when it ends: a script given as --out would be gone, and the file would hold the recording
// (with the request bodies) in the place of the script — a place that may be in a repository.
test('SW-07: --out may not be the script file itself — the same path, the same path spelled another way, a symbolic link to it, a hard link to it — a usage error before anything is opened, and the script is as it was', async () => {
    const f = scriptFile(LOOK);
    const dir = path.dirname(f);
    const link = path.join(DIR, 'a-symlink-to-the-script.json');
    const hard = path.join(DIR, 'a-hard-link-to-the-script.json');
    fs.symlinkSync(f, link);
    fs.linkSync(f, hard);
    const same = [
        ['the same path', f],
        ['another spelling of it', path.join(dir, '.', path.basename(f))],
        ['by way of a directory that is left again', path.join(dir, '..', path.basename(dir), path.basename(f))],
        ['a symbolic link to it', link],
        ['a hard link to it', hard],
    ];
    for (const [name, out] of same) {
        const r = await noBrowser(['--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', '--script', f, '--out', out], { out: false });
        assert.equal(r.code, 2, `${name}: ${r.err}`);
        assert.match(r.err, /^\[USAGE\] --script \S+: --out \S+ is the script file itself: the recording is written over its --out file, and the script would be gone/, `${name}: ${r.err}`);
        assert.match(r.err, /hint: Give --out another file\./, name);
        assert.equal(r.touched, false, `${name}: nothing was opened`);
        assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify(LOOK), `${name}: the script is as it was`);
    }
    // not the same file: a file that is not there yet, another file that is, a file of the same name in another directory
    const other = path.join(DIR, 'another-recording.json');
    fs.writeFileSync(other, '{}');
    const sub = path.join(DIR, 'sub-of-sw07');
    fs.mkdirSync(sub, { recursive: true });
    const samename = path.join(sub, path.basename(f));
    fs.writeFileSync(samename, '{}');
    for (const out of [path.join(DIR, 'not-there-yet.json'), other, samename]) {
        const g = fakeDriver();
        const r = await runScript(['--url', '/a/b', '--block-writes', '--seconds', '60', '--arm-after', '10', '--script', f, '--out', out], undefined, { pageDriver: g.pageDriver });
        assert.equal(r.code, 0, `${out}: a script with an --out of its own is not refused: ${r.err}`);
        assert.equal(g.calls.length, 1, 'and runs');
        assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).blockWrites.armed, true, 'the recording is where --out says');
        assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify(LOOK), 'and the script is as it was');
    }
});

test('SW-07: prepareScript compares the paths as the system resolves them and, when both files exist, device and inode — a file that is not there yet, a stat that fails and a directory are not the script', () => {
    const script = JSON.stringify(LOOK);
    const common = { driver: realDriver, seconds: 60, armAfter: 10, blockWrites: true };
    const stat = (table) => (p) => { if (!(p in table)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return table[p]; };
    const file = (ino, dev = 1) => ({ isFile: () => true, size: Buffer.byteLength(script), ino, dev });
    const prep = (out, table) => prepareScript({ script: 's.json', url: '/a/b', out }, { ...common, statFile: stat({ 's.json': file(7), ...table }), readFile: () => script });
    assert.throws(() => prep('s.json', {}), /--out s\.json is the script file itself/, 'the same path');
    assert.throws(() => prep('./s.json', {}), /is the script file itself/, 'another spelling');
    assert.throws(() => prep('other.json', { 'other.json': file(7) }), /is the script file itself/, 'the same device and inode: a link');
    assert.ok(prep('other.json', { 'other.json': file(8) }), 'another inode: another file');
    assert.ok(prep('other.json', { 'other.json': file(7, 2) }), 'the same inode number on another device: another file');
    assert.ok(prep('not-there.json', {}), 'a file that is not there yet cannot be the script');
    assert.ok(prep('a-dir', { 'a-dir': { isFile: () => false, size: 0, ino: 7, dev: 1 } }), 'a directory is no script (and probeOut refuses it later)');
    assert.ok(prep('other.json', { 'other.json': { isFile: () => true, size: 3 } }), 'a stat that tells no inode proves nothing: the paths decide');
    assert.ok(prepareScript({ script: 's.json', url: '/a/b', out: 'o.json' }, { ...common, statFile: stat({ 's.json': { isFile: () => true, size: Buffer.byteLength(script) }, 'o.json': { isFile: () => true, size: 3 } }), readFile: () => script }), 'neither stat tells an inode: the paths decide (they differ)');
    assert.throws(() => prepareScript({ script: 's.json', url: '/a/b', out: 's.json' }, { ...common, statFile: stat({ 's.json': { isFile: () => true, size: Buffer.byteLength(script) } }), readFile: () => script }), /is the script file itself/, 'neither stat tells an inode, and the path is the same: it is the script');
    assert.ok(prep('other.json', { 's.json': file(0), 'other.json': file(0) }), 'an inode number of 0 (a system that has none) proves nothing');
});

// ---- F-04: the one known deviation of "a run without --script is unchanged"

// Registering the options `script` and `script-despite-uncovered` makes them option names for the strict parser (src/args.mjs, G4-14). A run WITHOUT --script is unchanged in everything else, but an
// argument that is the value of --out, --block or --filter and spells one of the two names is refused now (it was taken as the value: `--out --script` wrote a file named "--script"), and
// `--script-despite-uncovered` alone says that it goes with --script instead of "unknown option". Pinned here so that the sentence in the documents is a sentence about a test.
test('F-04: a run without --script is unchanged except for four argument shapes — --out, --block or --filter followed by one of the two new option names is refused (exit 2, nothing opened), --script-despite-uncovered alone says that it goes with --script — and the value written with = is still a value', async () => {
    const cases = [
        [['--out', '--script'], /^\[USAGE\] --out needs a value, and the next argument is the option --script/],
        [['--block', '--script'], /^\[USAGE\] --block needs a value, and the next argument is the option --script/],
        [['--filter', '--script-despite-uncovered'], /^\[USAGE\] --filter needs a value, and the next argument is the option --script-despite-uncovered/],
        [['--script-despite-uncovered'], /^\[USAGE\] --script-despite-uncovered goes with --script/],
    ];
    for (const [argv, why] of cases) {
        const r = await noBrowser(argv, { out: false });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, why, argv.join(' '));
        assert.equal(r.touched, false, `${argv.join(' ')}: nothing was opened`);
    }
    // (the way to give such a value is the form with =: it is a value, as it always was)
    assert.equal(parseArgs(['--site', 'fxg', '--out=--script'], captureOptions).opts.out, '--script');
    assert.equal(parseArgs(['--site', 'fxg', '--filter=--script-despite-uncovered'], captureOptions).opts.filter, '--script-despite-uncovered');
    assert.deepEqual(parseArgs(['--site', 'fxg', '--block=--script'], captureOptions).opts.block, ['--script']);
    // and an argument that is not one of the two names is still the value of an option, as before
    assert.equal(parseArgs(['--site', 'fxg', '--out', 'script.json'], captureOptions).opts.out, 'script.json');
});

// ---- I3: the window

test('I3: the script\'s total time limit plus a two-second tail must fit in the window after arming (--seconds less --arm-after): one millisecond more is a usage error that says how much is allowed; exactly that much runs', async () => {
    assert.equal(SCRIPT_TAIL_MS, 2000);
    const argv = (file) => ['--url', '/a/b', '--block-writes', '--seconds', '20', '--arm-after', '5', '--script', file]; // a window of 15 s: 13 s for the script
    const mk = (totalTimeoutMs) => scriptFile({ totalTimeoutMs, steps: [{ do: 'survey' }] });
    for (const total of [14_000, 13_001]) {
        const r = await noBrowser(argv(mk(total)));
        assert.equal(r.code, 2, String(total));
        assert.match(r.err, new RegExp(`its total time limit \\(${total} ms\\) does not fit in the 15 s left after arming \\(--seconds 20 less --arm-after 5\\), less the 2 s that late requests need — at most 13000 ms`));
        assert.match(r.err, /hint: Set "totalTimeoutMs" in the script to at most that, or raise --seconds/);
        assert.equal(r.touched, false);
    }
    const f = fakeDriver();
    const ok = await runScript(argv(mk(13_000)), undefined, { pageDriver: f.pageDriver });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(f.calls[0].limits, { totalTimeoutMs: 13_000 }, 'the driver is given the window less the tail');
});

test('I3: a script that sets no total time limit has the driver\'s default (120 s): it does not fit a 50 s window, and the message says where the number comes from; a window of 190 s takes it', async () => {
    const file = scriptFile({ steps: [{ do: 'survey' }] });
    const r = await noBrowser(scriptArgv(file));
    assert.equal(r.code, 2);
    assert.match(r.err, /its total time limit \(120000 ms, the default: the script sets none\) does not fit in the 50 s left after arming/);
    const f = fakeDriver();
    const wide = await runScript(['--url', '/a/b', '--block-writes', '--seconds', '200', '--arm-after', '10', '--script', file], undefined, { pageDriver: f.pageDriver });
    assert.equal(wide.code, 0, wide.err);
    assert.deepEqual(f.calls[0].limits, { totalTimeoutMs: 188_000 });
});

test('I3: a window of two seconds or less leaves no time for any script, and the window is always the one after arming (--seconds less --arm-after: every script runs under --block-writes)', async () => {
    const file = scriptFile({ totalTimeoutMs: 100, steps: [{ do: 'survey' }] });
    const r = await noBrowser(['--url', '/a/b', '--block-writes', '--seconds', '3', '--arm-after', '1', '--script', file]);
    assert.equal(r.code, 2);
    assert.match(r.err, /does not fit in the 2 s left after arming .* — that leaves no time for a script/);
    assert.match(r.err, /hint: Raise --seconds/);
    const look = scriptFile(LOOK); // 20 s
    const short = await noBrowser(['--url', '/a/b', '--block-writes', '--seconds', '31', '--arm-after', '10', '--script', look]);
    assert.equal(short.code, 2);
    assert.match(short.err, /does not fit in the 21 s left after arming \(--seconds 31 less --arm-after 10\), less the 2 s that late requests need — at most 19000 ms/);
    const f = fakeDriver();
    const fits = await runScript(['--url', '/a/b', '--block-writes', '--seconds', '32', '--arm-after', '10', '--script', look], undefined, { pageDriver: f.pageDriver });
    assert.equal(fits.code, 0, fits.err);
    assert.deepEqual(f.calls[0].limits, { totalTimeoutMs: 20_000 }, '22 s less the tail');
});

test('scriptFits and prepareScript: the arithmetic and the refusals as functions — the offline form of the checks tools/driver-check.mjs --window-seconds makes', () => {
    assert.deepEqual(scriptFits(13_000, 15_000), { fits: true, budgetMs: 13_000 });
    assert.deepEqual(scriptFits(13_001, 15_000), { fits: false, budgetMs: 13_000 });
    assert.deepEqual(scriptFits(1, 2_000), { fits: false, budgetMs: 0 });
    assert.deepEqual(scriptFits(1, 500), { fits: false, budgetMs: 0 }, 'never below zero');
    const fakeFs = (files) => ({ statFile: (p) => { if (!(p in files)) throw Object.assign(new Error('x'), { code: 'ENOENT' }); return { isFile: () => true, size: Buffer.byteLength(files[p]) }; }, readFile: (p) => files[p] });
    const common = { driver: realDriver, seconds: 60, armAfter: 10, blockWrites: true };
    assert.equal(prepareScript({}, { ...common, ...fakeFs({}) }), null, 'no --script: nothing to prepare');
    const p = prepareScript({ script: 's.json', url: '/a/b', out: 'o.json' }, { ...common, ...fakeFs({ 's.json': JSON.stringify(ACT) }) });
    assert.equal(p.acts, true);
    assert.equal(p.windowMs, 50_000);
    assert.equal(p.budgetMs, 48_000);
    assert.equal(p.totalMs, 20_000);
    assert.equal(p.script.steps.length, 3);
    // a script needs --out by itself too (capture asks --block-writes for it first: the check here is the function's own contract)
    assert.throws(() => prepareScript({ script: 's.json', url: '/a/b' }, { ...common, ...fakeFs({ 's.json': JSON.stringify(ACT) }) }), /a script needs --out <file>/);
    // a file that grew between the check and the read is caught by the read
    assert.throws(() => prepareScript({ script: 's.json', url: '/a/b', out: 'o.json' }, { ...common, statFile: () => ({ isFile: () => true, size: 10 }), readFile: () => ' '.repeat(SCRIPT_MAX_BYTES + 1) }), /is more than 262144 bytes/);
    assert.throws(() => prepareScript({ script: 's.json', url: '/a/b', out: 'o.json' }, { ...common, statFile: () => ({ isFile: () => true, size: 10 }), readFile: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } }), /cannot read it \(EACCES\)/);
});

// ---- I9: what the help says

test('I9: dy capture --help describes --script — the order, the conditions, the logout rule, what the driver cannot do — and says that the combination is no guarantee of zero writes', () => {
    assert.match(help, /--script <file>\s+drive the tab this run opened/);
    assert.match(help, /--script-despite-uncovered/);
    assert.match(help, /read and checked, whole, before anything is opened/);
    // S2-01: there is no script that needs nothing
    assert.match(help, /EVERY script needs --block-writes and --out and may not go with --keep-tab, whatever its steps/);
    assert.match(help, /also a script that only looks \(survey, waitFor, waitIdle, count, exists, wait\)/);
    assert.match(help, /the driver answers\s+every native dialog the page opens by itself/);
    assert.match(help, /the page then goes on with its own code/);
    assert.match(help, /A script without --block-writes, without --out or with --keep-tab is refused before anything is opened \(exit 2\)/);
    assert.doesNotMatch(help, /needs none of them|and need nothing|counts as acting too|one that only looks .* need/, 'the notion that a script that only looks needs nothing is gone');
    assert.match(help, /starts only after the \[ARMED\] line and only if the interception is armed and confirmed/);
    assert.match(help, /\[SCRIPT_NOT_RUN\]/);
    assert.match(help, /a request of any method whose path contains "logout", and a navigation to a page of LOGOUT_PAGES of this run's site \(the path as the browser spells it: an escaped, differently cased or double-slashed spelling is not recognised\), is failed/);
    assert.match(help, /a GET passes --block-writes/);
    // F-14 (c): the types the logout rule does not cover; (a) the start conditions are checked once; REG-09 a logout before arming; SW-05 a later login page; SW-06 WebSocket messages and what appears later; SW-08 windows, GET writes
    assert.match(help, /not what is loaded as any other type from such an address\s+\(an image, a script, a stylesheet, a font, a media file, an EventSource, a prefetch\): that arrives, and the run does not report it/);
    assert.match(help, /These conditions are checked once, when the interception is armed: what appears while the script runs \(a shared worker, another tab, a window the page's own script opens\) is named at the end \(\[UNCOVERED\], \[NOT_COMPLETE\]\)\s+and does not stop it, and a tab that goes to a login page later is not noticed/);
    assert.match(help, /A logout the page called before the interception was armed \(\[LOGOUT_CALLED\], exit 77 at the end\) is not seen by that start condition:\s+it does not keep the script from running/);
    assert.match(help, /a message the page sends over one because of a click is\s+counted there, not held back, and does not change the exit code/);
    assert.match(help, /A window the page's own script\s+opens stays open when the run ends \(it is named as uncovered: close it yourself\); a write made with GET is neither failed nor named\./);
    assert.match(help, /Nothing here was run on a real site or on the headed Chrome-Debug/);
    assert.match(help, /told to stop BEFORE the interception is taken off/);
    assert.match(help, /stop a page's own script that navigates, opens a window or starts a download/);
    assert.match(help, /On Ctrl-C the hook of a script run keeps a clock to the 4 s that bin\/dy\.mjs gives all the hooks together/);
    assert.match(help, /the close of the\s+tab is SENT by about 2\.7 s whatever else took long/);
    // S2-02: sent is not done — a busy renderer outlives the close by the browser's unload timeout, and what it sends then is neither stopped nor seen; the tab stays at about:blank
    assert.match(help, /Sent is not done, and closing is not stopping: a page whose renderer is busy \(a click handler that has not returned\) outlives Target\.closeTarget by the browser's unload timeout, about half a second, with nothing intercepting it/);
    assert.match(help, /its handler's save, the beacons and keepalive fetches of its pagehide and unload handlers — is neither stopped nor seen \(measured, headless Chrome 154:/);
    assert.match(help, /the tab, which had been told to leave for about:blank, then stays open there although the close was confirmed/);
    assert.match(help, /A busy old document can outlive "left" the same way/);
    assert.match(help, /where that failed they run as it closes, and what they send is not stopped either/);
    assert.match(help, /a script run says "left" only when the browser lists the tab at about:blank or no longer lists it/);
    assert.match(help, /A page that did not leave — the navigation was started, but the browser still lists\s+the tab at its page — is closed FIRST, with the interception still on, and \[LEAVING\] says that it could not be left/);
    assert.match(help, /NOT a guarantee that nothing was written/);
    assert.match(help, /read the object back/);
});

test('tools/driver-check.mjs --window-seconds makes the same check as capture: the total time limit and the two-second tail must fit — 48 s in a 50 s window, not 49', () => {
    const run = (total, windowSeconds) => {
        const file = scriptFile({ totalTimeoutMs: total, steps: [{ do: 'survey' }] });
        const err = [];
        const code = checkMain([file, '--window-seconds', String(windowSeconds)], { out: () => {}, err: (x) => err.push(x) });
        return { code, err: err.join('') };
    };
    assert.equal(run(48_000, 50).code, 0);
    const over = run(49_000, 50);
    assert.equal(over.code, 2);
    assert.match(over.err, /the total time limit \(49000 ms\) is longer than the window \(50 s\) that is left after arming, less the 2 s that capture keeps for late requests/);
    assert.equal(run(2_000, 3).code, 2, 'a window of three seconds leaves one: nothing fits');
    assert.equal(run(100, 2.2).code, 0, 'fractions of a second count');
});

test('the example scripts the docs ship (docs/examples/capture-script-*.json) are scripts the driver accepts: the survey\'s steps only look and the row delete\'s act, both need --block-writes and --out like every script, both fit a window of 50 s less the tail', () => {
    const dir = new URL('../docs/examples/', import.meta.url);
    const survey = realDriver.parseSteps(fs.readFileSync(new URL('capture-script-survey.json', dir), 'utf8'));
    const del = realDriver.parseSteps(fs.readFileSync(new URL('capture-script-delete-row.json', dir), 'utf8'));
    assert.equal(realDriver.actsOnPage(survey), false);
    assert.equal(realDriver.revealsPageText(survey), false);
    assert.equal(realDriver.actsOnPage(del), true);
    assert.equal(realDriver.revealsPageText(del), false);
    for (const script of [survey, del]) assert.ok(scriptFits(script.options.totalTimeoutMs, 50_000).fits, 'fits the window after arming of --seconds 60 --arm-after 10');
    // (the examples document themselves: a header note says that every script needs --block-writes and --out — also the one whose steps only look — and what window the 20 s of the script need)
    for (const name of ['capture-script-survey.json', 'capture-script-delete-row.json']) {
        const note = JSON.parse(fs.readFileSync(new URL(name, dir), 'utf8')).note;
        assert.match(note, /^Every script needs --block-writes and --out, whatever its steps/, name);
        assert.match(note, /the window after arming must be at least 22 s/, name);
    }
    assert.match(JSON.parse(fs.readFileSync(new URL('capture-script-delete-row.json', dir), 'utf8')).note, /--seconds 40 --arm-after 8 is what docs\/REFERENCE\.md uses/);
    assert.deepEqual(survey.steps.map((s) => s.do), ['waitFor', 'survey', 'count']);
    assert.deepEqual(del.steps.map((s) => s.do), ['waitFor', 'click', 'click', 'waitIdle']);
});
