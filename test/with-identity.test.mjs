import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn as realSpawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import * as tool from '../tools/with-identity.mjs';

// tools/with-identity.mjs is W0-2 of docs/EVIDENCE-CAMPAIGN.md section 7: it runs `dy` as a child whose environment holds the identity the session must have (DY_EXPECT_SHOP_ID, and for 千川
// DY_EXPECT_AAVID), read from a private baseline file, and nowhere else. These tests are offline: the child is a fake (a stand-in for child_process.spawn) or a stub program that prints
// booleans (test/with-identity-stub.mjs); the real dy is never run, no browser, no platform, no real baseline file. The identity values below are made up and obviously fake: they are the
// canaries — none of them, no digit run of theirs, no first or last four characters, no length may show in anything the tool prints, writes or puts in an argument vector.
const ROOT = path.resolve(import.meta.dirname, '..');
const TOOL = path.join(ROOT, 'tools/with-identity.mjs');
const STUB = path.join(import.meta.dirname, 'with-identity-stub.mjs');
const HERMETIC = path.join(ROOT, 'test/hermetic.mjs');
const NO_SPAWN = path.join(ROOT, 'test/no-spawn.mjs');
const SHOP = '4455667788';
const AAVID = '9988776655443322';
const VALUES = [SHOP, AAVID];
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-withid-'));
let seq = 0;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every string that must be absent from anything the tool says about itself: the values, their digit runs, their first and last four characters. */
const NEEDLES = VALUES.flatMap((v) => [v, v.slice(0, 4), v.slice(-4)]);
const leaks = (text) => NEEDLES.filter((needle) => text.includes(needle));
/** The words of a message without its one fixed hint that holds a number (the mode to set); a message must hold no other digit: a digit could be a length or a part of a value. */
const withoutHint = (text) => text.replaceAll('chmod 600', '');
/**
 * The environment of a process a test starts: this process's without the variables the tool refuses to find set (a developer's shell may have them), then `extra`. It also points everything dy
 * would use at nothing — a closed port instead of the debugging port of Chrome, a session file that does not exist, a home directory of the test's own — so that even a test that is wrong about
 * which program the tool starts reaches no browser and no session.
 */
const cleanEnv = (extra = {}) => {
    const env = { ...process.env };
    for (const name of ['DY_EXPECT_SHOP_ID', 'DY_EXPECT_AAVID', 'DY_EXPECT_USER_ID', 'DY_REQUEST_LOG']) delete env[name];
    return { ...env, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(DIR, 'no-session.json'), DY_TRANSPORT: '', HOME: DIR, USERPROFILE: DIR, ...extra };
};
const WATCHED = ['DY_EXPECT_SHOP_ID', 'DY_EXPECT_AAVID', 'DY_EXPECT_USER_ID'];
const ENV_AT_START = Object.fromEntries(WATCHED.map((name) => [name, process.env[name]]));
/**
 * main() of the tool, but never without a program to run (a stand-in for spawn or a stub as dy: a test that forgot both would start the real dy), and with a look, after every call, at the environment
 * of THIS process: the identity goes to the child's environment only.
 */
const main = async (argv, deps) => {
    assert.ok(deps && (deps.spawn || deps.dyEntry), 'a test must say which program the tool starts: deps.spawn or deps.dyEntry');
    try { return await tool.main(argv, deps); } finally {
        for (const name of WATCHED) assert.equal(process.env[name], ENV_AT_START[name], `${name} of this process was changed by the tool`);
    }
};

const baselineFile = (content = { shopId: SHOP, aavid: AAVID }, mode = 0o600) => {
    const file = path.join(DIR, `baseline-${(seq += 1)}.json`);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content), { mode });
    fs.chmodSync(file, mode);
    return file;
};

/**
 * A stand-in for child_process.spawn: records the call, returns a child the test drives. A child the test does not finish ends by itself with code 0 after `autoMs`: a test that expected a refusal
 * and got a child (a refusal that is missing) then fails on the code or the call it checks, and does not wait for a child that never ends.
 */
function fakeSpawn({ autoMs = 3000 } = {}) {
    const calls = [];
    const spawn = (command, args, options) => {
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.killed = [];
        child.kill = (signal) => { child.killed.push(signal); return true; };
        let finished = false;
        child.finish = (code, signal = null) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            child.stdout.end();
            child.stderr.end();
            setImmediate(() => child.emit('close', code, signal));
        };
        const timer = setTimeout(() => child.finish(0), autoMs);
        timer.unref?.();
        calls.push({ command, args, options, child });
        return child;
    };
    return { spawn, calls };
}
/** Wait for `promise`, but not for ever: a test that waits for a process that is not going to end fails after `ms`. */
const within = (promise, ms, what) => Promise.race([promise, new Promise((_, reject) => { setTimeout(() => reject(new Error(`${what} (waited ${ms} ms)`)), ms).unref?.(); })]);
const write = (stream, chunk) => new Promise((resolve) => stream.write(chunk, resolve)).then(tick);

/** main() with fakes for everything outside the process: the child, the streams, the environment, the signals. */
function harness({ site = 'qianchuan', argv = ['session', 'identity'], env = { PATH: '/usr/bin', WITH_IDENTITY_MARKER: 'marker' }, content, mode, autoMs } = {}) {
    const file = baselineFile(content, mode);
    const out = [];
    const err = [];
    const { spawn, calls } = fakeSpawn({ autoMs });
    const signals = new EventEmitter();
    const args = ['--baseline', file, '--site', site, '--', ...argv];
    const deps = { spawn, env, signals, stdout: { write: (b) => out.push(Buffer.from(b)) }, stderr: { write: (b) => err.push(Buffer.from(b)) } };
    return { args, deps, calls, signals, file, env, text: () => ({ out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }) };
}

/** main() against a stub program as the child (a real process; the stub prints booleans and, on purpose, the values). */
async function withStub({ site = 'qianchuan', argv, env, content, mode, extra = {} }) {
    const file = baselineFile(content, mode);
    const out = [];
    const err = [];
    const code = await main(['--baseline', file, '--site', site, '--', ...argv], {
        dyEntry: STUB, env: env ?? cleanEnv(), stdout: { write: (b) => out.push(Buffer.from(b)) }, stderr: { write: (b) => err.push(Buffer.from(b)) }, signals: new EventEmitter(), ...extra,
    });
    return { code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') };
}

// ---- the command line of the tool

test('parseArguments: --baseline <file> --site <site> -- <the arguments of dy>, in either order, with = or a space; whatever follows the first -- is dy\'s, verbatim', () => {
    assert.deepEqual(tool.parseArguments(['--baseline', 'f', '--site', 'qianchuan', '--', 'session', 'identity']), { baseline: 'f', site: 'qianchuan', dyArgs: ['session', 'identity'] });
    assert.deepEqual(tool.parseArguments(['--site', 'fxg', '--baseline', 'f', '--', 'a']), { baseline: 'f', site: 'fxg', dyArgs: ['a'] });
    assert.deepEqual(tool.parseArguments(['--baseline=f', '--site=compass', '--', 'a', '--site', 'x', '--', 'y', '--baseline']), { baseline: 'f', site: 'compass', dyArgs: ['a', '--site', 'x', '--', 'y', '--baseline'] });
    assert.deepEqual(tool.parseArguments(['--site', 'buyin', '--baseline', 'f', '--', '--help']), { baseline: 'f', site: 'buyin', dyArgs: ['--help'] }, '--help after -- is dy\'s');
    assert.deepEqual(tool.parseArguments(['--help']), { help: true });
    assert.deepEqual(tool.parseArguments(['-h', '--bogus']), { help: true });
    assert.deepEqual(tool.parseArguments(['--baseline', 'f', '--help', '--site', 'fxg', '--', 'a']), { help: true });
});

test('parseArguments: every misuse is a fixed sentence that does not repeat the argument', () => {
    const odd = '--expect-shop-id=4455667788';
    for (const [argv, sentence] of [
        [[], 'the arguments for dy come after --'],
        [['--baseline', 'f', '--site', 'fxg'], 'the arguments for dy come after --'],
        [['--bogus', '--', 'a'], 'unknown option'],
        [[odd, '--', 'a'], 'unknown option'],
        [['-x', '--', 'a'], 'unknown option'],
        [['stray', '--', 'a'], 'unexpected argument before --'],
        [['--baseline', 'f', '--baseline', 'g', '--site', 'fxg', '--', 'a'], '--baseline given twice'],
        [['--baseline', 'f', '--site', 'fxg', '--site', 'fxg', '--', 'a'], '--site given twice'],
        [['--baseline', '--', 'a'], '--baseline needs a value'],
        [['--site'], '--site needs a value'],
        [['--baseline', 'f', '--site', '--', 'a'], '--site needs a value'],
        [['--site', 'fxg', '--', 'a'], 'no --baseline <file> was given'],
        [['--baseline', 'f', '--', 'a'], 'no --site was given'],
        [['--baseline', 'f', '--site', 'taobao', '--', 'a'], '--site is one of qianchuan, fxg, compass, buyin'],
        [['--baseline', 'f', '--site', 'QIANCHUAN', '--', 'a'], '--site is one of qianchuan, fxg, compass, buyin'],
        [['--baseline', 'f', '--site', 'fxg', '--'], 'there are no arguments for dy after --'],
    ]) {
        const r = tool.parseArguments(argv);
        assert.deepEqual(r, { error: sentence }, JSON.stringify(argv));
        assert.ok(!r.error.includes('4455667788'));
    }
});

// ---- the baseline file

test('readBaseline: a private regular file with a shopId and an aavid in digits (a string, or a number that is exact); other keys are ignored; the owner\'s own bits do not matter', () => {
    assert.deepEqual(tool.readBaseline(baselineFile()), { ok: true, shopId: SHOP, aavid: AAVID });
    assert.deepEqual(tool.readBaseline(baselineFile({ shopId: SHOP, aavid: AAVID, more: 'ignored', nested: { a: 1 } })), { ok: true, shopId: SHOP, aavid: AAVID });
    assert.deepEqual(tool.readBaseline(baselineFile({ shopId: 123456789, aavid: 6100000000000777 })), { ok: true, shopId: '123456789', aavid: '6100000000000777' }, 'a number is read as its digits');
    for (const mode of [0o600, 0o400, 0o700]) assert.equal(tool.readBaseline(baselineFile(undefined, mode)).ok, true, mode.toString(8));
    assert.equal(tool.readBaseline(baselineFile({ shopId: '000123456', aavid: '0001234567' })).shopId, '000123456', 'leading zeros are digits too');
});

test('readBaseline: every refusal names the file or the FIELD at fault in a fixed sentence — no digit, no length, no value, no prefix or suffix of one', () => {
    const symlink = path.join(DIR, `link-${(seq += 1)}.json`);
    fs.symlinkSync(baselineFile(), symlink);
    const dangling = path.join(DIR, `dangling-${(seq += 1)}.json`);
    fs.symlinkSync(path.join(DIR, 'nowhere.json'), dangling);
    const gitTree = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-withid-tree-'));
    fs.mkdirSync(path.join(gitTree, '.git'));
    const fifo = path.join(DIR, `fifo-${(seq += 1)}`);
    const madeFifo = spawnSync('mkfifo', [fifo]).status === 0;
    if (madeFifo) fs.chmodSync(fifo, 0o600);
    const cases = [
        [path.join(DIR, 'missing.json'), /^the baseline file could not be read \(ENOENT\)$/],
        [symlink, /^the baseline file is a symbolic link \(not followed\)$/],
        [dangling, /^the baseline file is a symbolic link \(not followed\)$/],
        [DIR, /^the baseline file is not a regular file$/],
        ...(madeFifo ? [[fifo, /^the baseline file is not a regular file$/]] : []),
        [path.join(ROOT, 'package.json'), /^the baseline file lies inside the repository of this tool$/],
        [path.join(gitTree, 'b.json'), null],
        [baselineFile(undefined, 0o644), /^the baseline file must not be accessible by group or others \(chmod 600\)$/],
        [baselineFile(undefined, 0o640), /group or others/], [baselineFile(undefined, 0o604), /group or others/], [baselineFile(undefined, 0o660), /group or others/],
        [baselineFile(''), /^the baseline file is empty$/],
        [baselineFile(`{"shopId":"${SHOP}","aavid":"${AAVID}","pad":"${'x'.repeat(9000)}"}`), /^the baseline file is larger than a baseline file can be$/],
        [baselineFile(`{"shopId":"${SHOP}"`), /^the baseline file is not JSON$/],
        [baselineFile(`${SHOP}${AAVID}`), /^the baseline file is not a JSON object$/],
        [baselineFile(`[${SHOP}, ${AAVID}]`), /^the baseline file is not a JSON object$/],
        [baselineFile('null'), /^the baseline file is not a JSON object$/],
        [baselineFile('"just text"'), /^the baseline file is not a JSON object$/],
        [baselineFile({ aavid: AAVID }), /^the baseline file: field shopId is missing$/],
        [baselineFile({ shopId: SHOP }), /^the baseline file: field aavid is missing$/],
        [baselineFile({ shopId: null, aavid: AAVID }), /^the baseline file: field shopId is missing$/],
        [baselineFile({}), /^the baseline file: field shopId is missing$/],
    ];
    for (const [file, pattern] of cases) {
        if (file === path.join(gitTree, 'b.json')) { fs.writeFileSync(file, JSON.stringify({ shopId: SHOP, aavid: AAVID }), { mode: 0o600 }); }
        const r = tool.readBaseline(file);
        assert.equal(r.ok, false, file);
        if (pattern) assert.match(r.reason, pattern); else assert.match(r.reason, /^the baseline file lies inside a git working tree$/);
        assert.deepEqual(leaks(r.reason), []);
        assert.doesNotMatch(withoutHint(r.reason), /\d/, 'no digit in a message: no length, no value');
        assert.equal(Object.keys(r).join(), 'ok,reason', 'and nothing else is returned');
    }
});

test('readBaseline: the repository is recognised by what the file system says it is, not by how a path is spelled — in another letter case, on a file system that does not tell cases apart (macOS), a baseline file in it is inside it all the same, also in a tree with no .git above it (an export)', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-withid-case-'));
    const file = path.join(root, 'baseline.json');
    fs.writeFileSync(file, JSON.stringify({ shopId: SHOP, aavid: AAVID }), { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    const spelled = file.toUpperCase();
    if (!fs.existsSync(spelled)) { t.diagnostic('this file system tells upper case from lower case: the upper-case spelling is no path here, so there is nothing to find'); return; }
    assert.equal(tool.readBaseline(file).ok, true, 'readable where nobody says it is the repository');
    assert.match(tool.readBaseline(file, { repoRoot: root }).reason, /inside the repository of this tool/);
    const r = tool.readBaseline(spelled, { repoRoot: root });
    assert.equal(r.ok, false, 'the same file, spelled in capitals');
    assert.match(r.reason, /inside the repository of this tool/);
    assert.deepEqual(leaks(r.reason), []);
    const sibling = fs.mkdtempSync(`${root}-sibling-`);
    fs.writeFileSync(path.join(sibling, 'baseline.json'), JSON.stringify({ shopId: SHOP, aavid: AAVID }), { mode: 0o600 });
    assert.equal(tool.readBaseline(path.join(sibling, 'baseline.json'), { repoRoot: root }).ok, true, 'a sibling whose name only begins with the same letters is not inside it');
});

test('readBaseline: a value that is not a usable identifier — whitespace, signs, other digits, decimals, exponents, hex, the wrong length, all zeros, an inexact number, the wrong type — is refused, and the message says which field and nothing else', () => {
    const bad = [
        ' 4455667788', '4455667788 ', '4455667788\n', '\t4455667788', '44 55667788', '4455667788\u0000', '+4455667788', '-4455667788', '4455667788.0', '1e10', '0x4455667788', '4455667788n', '٤٤٥٥٦٦٧٧٨٨', '４４５５６６７７８８',
        '12345', '', '000000000', '44556677889900112233445566', 'abcdefghij', true, false, [], {}, [4455667788], { v: 4455667788 }, -4455667788, 44556677.5, 2 ** 53, 4455667788e10, 'null',
    ];
    for (const value of bad) {
        for (const field of ['shopId', 'aavid']) {
            const content = { shopId: SHOP, aavid: AAVID, [field]: value };
            const r = tool.readBaseline(baselineFile(JSON.stringify(content)));
            assert.equal(r.ok, false, `${field}=${JSON.stringify(value)}`);
            assert.match(r.reason, new RegExp(`^the baseline file: field ${field} (is not a usable identifier \\(a string of digits within the accepted length\\)|is a number that cannot be read exactly \\(write it as a string of digits\\))$`), `${field}=${JSON.stringify(value)}`);
            assert.deepEqual(leaks(r.reason), []);
            assert.doesNotMatch(r.reason, /\d/);
        }
    }
    // the lengths: shopId 6 to 20 digits, aavid 6 to 25
    assert.equal(tool.readBaseline(baselineFile({ shopId: '123456', aavid: '123456' })).ok, true);
    assert.equal(tool.readBaseline(baselineFile({ shopId: '1'.repeat(20), aavid: '1'.repeat(25) })).ok, true);
    assert.equal(tool.readBaseline(baselineFile({ shopId: '1'.repeat(5), aavid: AAVID })).ok, false);
    assert.equal(tool.readBaseline(baselineFile({ shopId: '1'.repeat(21), aavid: AAVID })).ok, false);
    assert.equal(tool.readBaseline(baselineFile({ shopId: SHOP, aavid: '1'.repeat(5) })).ok, false);
    assert.equal(tool.readBaseline(baselineFile({ shopId: SHOP, aavid: '1'.repeat(26) })).ok, false);
    assert.match(tool.readBaseline(baselineFile(`{"shopId":${SHOP},"aavid":61000000000007770001}`)).reason, /field aavid is a number that cannot be read exactly/, 'a JSON number above 2^53 has already been rounded');
});

test('readBaseline: what was checked is what is read — a file that is swapped for another (renamed over, or a hard link) or made open to group or others between the check and the open is refused; with nothing in between it is read', () => {
    const realOpen = fs.openSync;
    /** read the baseline, doing `between(file)` once just before the file is opened (after every check the tool makes on the path) */
    const attempt = (between) => {
        const file = baselineFile();
        let done = false;
        fs.openSync = (p, ...rest) => { if (!done && p === file) { done = true; between(file); } return realOpen(p, ...rest); };
        try { return tool.readBaseline(file); } finally { fs.openSync = realOpen; }
    };
    assert.equal(attempt(() => {}).ok, true, 'nothing in between: read');
    const renamedOver = attempt((file) => { const other = baselineFile({ shopId: '1122334455', aavid: '5544332211' }); fs.renameSync(other, file); });
    assert.deepEqual(renamedOver, { ok: false, reason: 'the baseline file changed while it was being opened' }, 'another regular file renamed over it');
    const linked = attempt((file) => { const other = baselineFile({ shopId: '1122334455', aavid: '5544332211' }); const link = `${file}.link`; fs.linkSync(other, link); fs.renameSync(link, file); });
    assert.deepEqual(linked, { ok: false, reason: 'the baseline file changed while it was being opened' }, 'a hard link to another file put in its place');
    const opened = [0o644, 0o640, 0o660, 0o604, 0o602, 0o610].map((mode) => attempt((file) => fs.chmodSync(file, mode)));
    for (const r of opened) assert.deepEqual(r, { ok: false, reason: 'the baseline file must not be accessible by group or others (chmod 600)' }, 'made open to group or others after the check, whichever bit');
    for (const r of [renamedOver, linked, ...opened]) assert.deepEqual(leaks(r.reason), []);
});

test('readBaseline: the size limit is 8 KiB exactly — a file of 8192 bytes is read, one of 8193 is refused', () => {
    const make = (total) => { const head = `{"shopId":"${SHOP}","aavid":"${AAVID}","pad":"`; const tail = '"}'; return head + 'x'.repeat(total - head.length - tail.length) + tail; };
    assert.equal(make(8192).length, 8192);
    assert.equal(tool.MAX_BASELINE_BYTES, 8192);
    assert.deepEqual(tool.readBaseline(baselineFile(make(8192))), { ok: true, shopId: SHOP, aavid: AAVID });
    assert.deepEqual(tool.readBaseline(baselineFile(make(8193))), { ok: false, reason: 'the baseline file is larger than a baseline file can be' });
});

test('readBaseline: bytes that are not UTF-8 are refused as "not JSON" — also inside a string that would otherwise parse', () => {
    const file = path.join(DIR, `not-utf8-${(seq += 1)}.json`);
    fs.writeFileSync(file, Buffer.concat([Buffer.from(`{"shopId":"${SHOP}","aavid":"${AAVID}","note":"`), Buffer.from([0xff, 0xfe, 0xc3, 0x28]), Buffer.from('"}')]), { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    assert.deepEqual(tool.readBaseline(file), { ok: false, reason: 'the baseline file is not JSON' });
});

test('readBaseline: the first of several problems is the one said, and a file is looked at in the order: link, kind, place, mode, size, text, shape', () => {
    assert.match(tool.readBaseline(path.join(ROOT, 'package.json')).reason, /inside the repository/, 'a loose file in the repository: the place first');
    assert.match(tool.readBaseline(path.join(ROOT, 'tools', 'dev', 'gate.sh')).reason, /inside the repository/, 'also a file deeper down in it');
    const toTools = path.join(DIR, `tools-link-${(seq += 1)}`);
    fs.symlinkSync(path.join(ROOT, 'tools'), toTools);
    assert.match(tool.readBaseline(path.join(toTools, 'with-identity.mjs')).reason, /inside the repository/, 'a link to a directory deeper in the repository: the directories above its real path are the ones that count, not those above the link');
    assert.match(tool.readBaseline(baselineFile('nope', 0o644)).reason, /group or others/, 'a loose file that is not JSON: the mode first');
    // the mode is looked at before the size: a loose file that is also empty, or over the limit, is said to be loose (the mode is looked at once more on the file that was opened, with the same words)
    for (const mode of [0o644, 0o640, 0o604, 0o660]) {
        assert.match(tool.readBaseline(baselineFile('', mode)).reason, /group or others/, `empty and ${mode.toString(8)}`);
        assert.match(tool.readBaseline(baselineFile(`{"shopId":"${SHOP}","aavid":"${AAVID}","pad":"${'x'.repeat(9000)}"}`, mode)).reason, /group or others/, `over the limit and ${mode.toString(8)}`);
    }
    assert.match(tool.readBaseline(baselineFile({ shopId: 'x', aavid: 'y' })).reason, /field shopId/, 'both fields bad: shopId first');
    assert.match(tool.readBaseline('').reason, /no baseline file was given/);
    assert.match(tool.readBaseline(undefined).reason, /no baseline file was given/);
    assert.match(tool.readBaseline(baselineFile(), { repoRoot: DIR }).reason, /inside the repository of this tool/, 'the root can be told (tests)');
});

// ---- the pieces of the environment

test('presetVariables and expectInArguments: any of the three DY_EXPECT_* variables set (also to an empty string) and any --expect-* argument are found; nothing else is', () => {
    assert.deepEqual(tool.presetVariables({ PATH: '/bin' }), []);
    assert.deepEqual(tool.presetVariables({ DY_EXPECT_SHOP_ID: '' }), ['DY_EXPECT_SHOP_ID']);
    assert.deepEqual(tool.presetVariables({ DY_EXPECT_AAVID: '1', DY_EXPECT_USER_ID: '2', DY_EXPECT_SHOP_ID: '3' }), ['DY_EXPECT_SHOP_ID', 'DY_EXPECT_AAVID', 'DY_EXPECT_USER_ID']);
    assert.deepEqual(tool.presetVariables({ DY_EXPECT_SHOP_ID: undefined }), [], 'a key that holds nothing is not a variable that is set');
    assert.deepEqual(tool.presetVariables({ DY_EXPECT_SHOP: 'x', EXPECT_SHOP_ID: 'x', dy_expect_shop_id: 'x' }), [], 'only the three names');
    for (const arg of ['--expect-shop-id', '--expect-aavid', '--expect-user-id', '--expect-shop-id=123456', '--expect-anything', '--expect-']) assert.equal(tool.expectInArguments(['a', arg, 'b']), true, arg);
    for (const args of [[], ['session', 'identity', '--site', 'qianchuan'], ['--expect'], ['expect-shop-id'], ['-expect-shop-id'], ['x--expect-shop-id']]) assert.equal(tool.expectInArguments(args), false, JSON.stringify(args));
});

test('childEnvironment: the shop for every site, the aavid for 千川 only, the other variables as they were, the user variable never; the base is not changed', () => {
    const base = { PATH: '/usr/bin', HOME: '/home/x', WITH_IDENTITY_MARKER: 'm' };
    const frozen = structuredClone(base);
    const baseline = { shopId: SHOP, aavid: AAVID };
    assert.deepEqual(tool.childEnvironment({ site: 'qianchuan', baseline, base }), { ...base, DY_EXPECT_SHOP_ID: SHOP, DY_EXPECT_AAVID: AAVID });
    for (const site of ['fxg', 'compass', 'buyin']) assert.deepEqual(tool.childEnvironment({ site, baseline, base }), { ...base, DY_EXPECT_SHOP_ID: SHOP }, site);
    assert.deepEqual(base, frozen);
    assert.equal('DY_EXPECT_USER_ID' in tool.childEnvironment({ site: 'qianchuan', baseline, base }), false);
});

// ---- the scrubber

/** What a scrubber must make of `text`: every maximal run of bytes that belongs to an occurrence of a value is replaced by one marker (computed from coverage, not by the algorithm of the tool). */
function reference(text, values) {
    const covered = new Uint8Array(text.length);
    for (const value of values) for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) covered.fill(1, at, at + value.length);
    let out = '';
    for (let i = 0; i < text.length;) {
        if (covered[i] === 0) { out += text[i]; i += 1; continue; }
        while (i < text.length && covered[i] === 1) i += 1;
        out += tool.REDACTION;
    }
    return out;
}
const feed = (scrubber, chunks) => Buffer.concat([...chunks.map((c) => scrubber.write(Buffer.from(c, 'latin1'))), scrubber.end()]).toString('latin1');
const cuts = (text, positions) => { const out = []; let from = 0; for (const p of [...positions, text.length]) { out.push(text.slice(from, p)); from = p; } return out; };

test('createScrubber: every literal occurrence of either value is replaced by <redacted>; the masked forms dy prints, other digits and near misses are left alone', () => {
    const scrub = (text) => feed(tool.createScrubber(VALUES), [text]);
    assert.equal(tool.REDACTION, '<redacted>');
    assert.equal(scrub(`shop ${SHOP} aavid ${AAVID}\n`), 'shop <redacted> aavid <redacted>\n');
    assert.equal(scrub(`{"shopId":"${SHOP}","advertiserId":${AAVID}}`), '{"shopId":"<redacted>","advertiserId":<redacted>}');
    assert.equal(scrub(`${SHOP}${SHOP}`), '<redacted>', 'two in a row are one run');
    assert.equal(scrub(`${SHOP} ${SHOP}`), '<redacted> <redacted>');
    assert.equal(scrub('shop ***788 aavid ***322'), 'shop ***788 aavid ***322', 'the masked ids dy prints stay');
    assert.equal(scrub(`${SHOP.slice(0, -1)} ${SHOP.slice(1)} ${AAVID.slice(0, -1)}`), `${SHOP.slice(0, -1)} ${SHOP.slice(1)} ${AAVID.slice(0, -1)}`, 'a value missing a character is not the value');
    assert.equal(scrub(''), '');
    assert.equal(scrub('nothing'), 'nothing');
    assert.equal(feed(tool.createScrubber([]), ['a', SHOP]), `a${SHOP}`, 'no values, nothing to hide');
    assert.equal(feed(tool.createScrubber(['', SHOP]), [`a${SHOP}`]), 'a<redacted>', 'an empty value would match everywhere: it is ignored');
    assert.equal(feed(tool.createScrubber([SHOP, SHOP]), [`a${SHOP}`]), 'a<redacted>', 'twice the same value is once');
});

test('createScrubber: values that overlap, one inside another, or one starting where the other ends — every byte of an occurrence goes, however they are cut', () => {
    const values = ['123456', '456789', '1234567890', '90abcd', '121212'];
    for (const text of ['123456789', '1234567890abcd', 'x1234567890y', '12345678901234567890', '456789456789', '123456123456', 'ab123456', '90abcd90abcd', '12345678', '90ab', '12121212', '1212121212', 'a1212121212121212b', '121212']) {
        assert.equal(feed(tool.createScrubber(values), [text]), reference(text, values), text);
        for (let i = 0; i <= text.length; i += 1) assert.equal(feed(tool.createScrubber(values), cuts(text, [i])), reference(text, values), `${text} cut at ${i}`);
    }
});

test('createScrubber: a value split across chunks is found at EVERY cut point, with one cut and with two, on a line that holds both values', () => {
    const text = `pre ${SHOP} mid ${AAVID} post ${SHOP}${AAVID}\n`;
    const expected = reference(text, VALUES);
    assert.equal(expected, 'pre <redacted> mid <redacted> post <redacted>\n');
    let checked = 0;
    for (let i = 0; i <= text.length; i += 1) {
        assert.equal(feed(tool.createScrubber(VALUES), cuts(text, [i])), expected, `one cut at ${i}`);
        for (let j = i; j <= text.length; j += 1) { assert.equal(feed(tool.createScrubber(VALUES), cuts(text, [i, j])), expected, `cuts at ${i} and ${j}`); checked += 1; }
    }
    assert.ok(checked > 800);
    // one byte at a time
    assert.equal(feed(tool.createScrubber(VALUES), [...text]), expected);
});

test('createScrubber: what is held back is what could still turn out to be the start of a value, and nothing else: a line that ends in no such prefix goes out at once', () => {
    const scrubber = tool.createScrubber(VALUES);
    assert.equal(scrubber.write(Buffer.from('[ARMED] after 20s, 30s left: make the change now\n')).toString(), '[ARMED] after 20s, 30s left: make the change now\n', 'nothing held');
    assert.equal(scrubber.write(Buffer.from('abc 44556')).toString(), 'abc ', 'the five digits that begin a value are held');
    assert.equal(scrubber.write(Buffer.from('67788 tail')).toString(), '<redacted> tail', 'and the value is whole when the rest comes');
    assert.equal(scrubber.write(Buffer.from('x4')).toString(), 'x', 'one digit that begins a value is held');
    assert.equal(scrubber.end().toString(), '4', 'and let go at the end: a prefix is not an occurrence');
    const longer = tool.createScrubber(VALUES);
    assert.equal(longer.write(Buffer.from(`a${SHOP.slice(0, 9)}`)).toString(), 'a');
    assert.equal(longer.write(Buffer.from('z')).toString(), `${SHOP.slice(0, 9)}z`, 'a prefix that turned out not to be one is released');
    const whole = tool.createScrubber(VALUES);
    assert.equal(whole.write(Buffer.from(`x${SHOP}`)).toString(), 'x', 'a whole value at the end is held too: another value may start inside it, or follow it');
    assert.equal(whole.end().toString(), '<redacted>');
    assert.equal(feed(tool.createScrubber(VALUES), []), '', 'nothing written, nothing out');
});

test('createScrubber: bytes are bytes — binary data, invalid UTF-8, a NUL, the values inside a run of them — pass through unchanged around the replacements; a string chunk is taken as UTF-8', () => {
    const noise = Buffer.from([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28, 0xe2, 0x82]);
    const input = Buffer.concat([noise, Buffer.from(SHOP), noise, Buffer.from(AAVID), noise]);
    const s = tool.createScrubber(VALUES);
    const out = Buffer.concat([s.write(input.subarray(0, 11)), s.write(input.subarray(11, 30)), s.write(input.subarray(30)), s.end()]);
    assert.deepEqual(out, Buffer.concat([noise, Buffer.from(tool.REDACTION), noise, Buffer.from(tool.REDACTION), noise]));
    assert.equal(tool.createScrubber(VALUES).write('é键').toString(), 'é键');
    const text = tool.createScrubber(VALUES);
    assert.equal(text.write(`键${SHOP}`).toString(), '键', 'a string chunk is UTF-8 (and a value at its end is held)');
    assert.equal(text.end().toString(), '<redacted>');
});

test('createScrubber: against a reference that works from coverage, on 300 random texts over an alphabet that makes overlaps likely, cut at random', () => {
    let seed = 20261008;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const values = ['12345', '23456', '1234567', '345'];
    for (let round = 0; round < 300; round += 1) {
        let text = '';
        for (let i = 0, n = 5 + Math.floor(random() * 60); i < n; i += 1) text += random() < 0.15 ? values[Math.floor(random() * values.length)] : '1234567890x'[Math.floor(random() * 11)];
        const positions = [];
        for (let i = 0, n = Math.floor(random() * 6); i < n; i += 1) positions.push(Math.floor(random() * (text.length + 1)));
        positions.sort((a, b) => a - b);
        assert.equal(feed(tool.createScrubber(values), cuts(text, positions)), reference(text, values), `${JSON.stringify(text)} cut at ${positions}`);
    }
});

test('createScrubber: three megabytes of random bytes with the values sprinkled in and half-values at the cuts, read in random pieces, come out as the reference says', () => {
    let seed = 7;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const pieces = [];
    let size = 0;
    while (size < 3 * 1024 * 1024) {
        const kind = random();
        const piece = kind < 0.01 ? SHOP : kind < 0.02 ? AAVID : kind < 0.03 ? SHOP.slice(0, 1 + Math.floor(random() * 9)) : kind < 0.04 ? AAVID.slice(1 + Math.floor(random() * 14)) : String.fromCharCode(...Array.from({ length: 1 + Math.floor(random() * 40) }, () => Math.floor(random() * 256)));
        pieces.push(piece);
        size += piece.length;
    }
    const text = pieces.join('');
    const positions = [];
    for (let at = 0; at < text.length; at += 1 + Math.floor(random() * 70000)) positions.push(at);
    const started = Date.now();
    const got = feed(tool.createScrubber(VALUES), cuts(text, positions));
    assert.ok(got === reference(text, VALUES), 'the same bytes as the reference');
    assert.ok(Date.now() - started < 20000, 'and in reasonable time');
    assert.ok(got.includes(tool.REDACTION) && !got.includes(SHOP) && !got.includes(AAVID));
});

// ---- main, with a fake child

test('main: it runs dy (node bin/dy.mjs) with the given arguments verbatim, as a child with its own process group and piped output; nothing of the identity is in the command, the arguments or the options', async () => {
    const h = harness({ argv: ['session', 'identity', '--site', 'qianchuan', '--no-open'] });
    const done = main(h.args, h.deps);
    await tick();
    assert.equal(h.calls.length, 1, 'one child, started at once');
    const { command, args, options, child } = h.calls[0];
    assert.equal(command, process.execPath);
    assert.deepEqual(args, [tool.DY_ENTRY, 'session', 'identity', '--site', 'qianchuan', '--no-open']);
    assert.equal(tool.DY_ENTRY, path.join(ROOT, 'bin/dy.mjs'));
    assert.ok(fs.existsSync(tool.DY_ENTRY));
    assert.deepEqual(options.stdio, ['inherit', 'pipe', 'pipe']);
    assert.equal(options.detached, true, 'its own process group: a signal to this tool and one to the child are never the same signal twice');
    assert.deepEqual(Object.keys(options).sort(), ['detached', 'env', 'stdio']);
    assert.deepEqual(leaks(JSON.stringify([command, args, Object.fromEntries(Object.entries(options).filter(([k]) => k !== 'env'))])), [], 'not in argv, not in an option');
    child.finish(0);
    assert.equal(await done, 0);
    assert.deepEqual(h.text(), { out: '', err: '' }, 'and the tool itself says nothing on a run that went through');
});

test('main: the child\'s environment has the shop for every site and the aavid for 千川 only; everything else is as it was; the user variable is never set; this process\'s own environment is untouched', async () => {
    const before = { shop: process.env.DY_EXPECT_SHOP_ID, aavid: process.env.DY_EXPECT_AAVID };
    for (const site of ['qianchuan', 'fxg', 'compass', 'buyin']) {
        const h = harness({ site });
        const frozen = structuredClone(h.env);
        const done = main(h.args, h.deps);
        await tick();
        const env = h.calls[0].options.env;
        assert.equal(env.DY_EXPECT_SHOP_ID, SHOP, site);
        assert.equal(env.DY_EXPECT_AAVID, site === 'qianchuan' ? AAVID : undefined, site);
        assert.equal(Object.hasOwn(env, 'DY_EXPECT_AAVID'), site === 'qianchuan', site);
        assert.equal(Object.hasOwn(env, 'DY_EXPECT_USER_ID'), false);
        assert.equal(env.PATH, '/usr/bin');
        assert.equal(env.WITH_IDENTITY_MARKER, 'marker');
        h.calls[0].child.finish(0);
        assert.equal(await done, 0);
        assert.deepEqual(h.env, frozen, 'the environment it was given is not changed');
    }
    assert.deepEqual({ shop: process.env.DY_EXPECT_SHOP_ID, aavid: process.env.DY_EXPECT_AAVID }, before, 'nor is the environment of this process');
});

test('main: the exit code is the child\'s, whatever it is; a child that ended by a signal is 130 for the four interrupt signals and 128 plus the number for another', async () => {
    for (const code of [0, 1, 2, 3, 76, 77, 79, 130, 255]) {
        const h = harness();
        const done = main(h.args, h.deps);
        await tick();
        h.calls[0].child.finish(code);
        assert.equal(await done, code, String(code));
    }
    for (const [signal, expected] of [['SIGINT', 130], ['SIGTERM', 130], ['SIGHUP', 130], ['SIGQUIT', 130], ['SIGKILL', 137], ['SIGSEGV', 139], ['SIGUSR1', 128 + os.constants.signals.SIGUSR1]]) {
        const h = harness();
        const done = main(h.args, h.deps);
        await tick();
        h.calls[0].child.finish(null, signal);
        assert.equal(await done, expected, signal);
    }
});

test('main: output is scrubbed on both streams, whole lines at once; a value cut at any point between two reads is still found (through the glue, one cut at every position)', async () => {
    const h = harness();
    const done = main(h.args, h.deps);
    await tick();
    const child = h.calls[0].child;
    await write(child.stdout, `[ARMED] shop ${SHOP}, aavid ${AAVID}\n`);
    assert.equal(h.text().out, '[ARMED] shop <redacted>, aavid <redacted>\n', 'a line is out before the child has ended');
    await write(child.stderr, `warning: ${AAVID}\n`);
    assert.equal(h.text().err, 'warning: <redacted>\n');
    child.finish(0);
    assert.equal(await done, 0);
    const line = `A${SHOP}B${AAVID}C\n`;
    for (let cut = 0; cut <= line.length; cut += 1) {
        for (const stream of ['stdout', 'stderr']) {
            const g = harness();
            const run = main(g.args, g.deps);
            await tick();
            const c = g.calls[0].child;
            await write(c[stream], line.slice(0, cut));
            await write(c[stream], line.slice(cut));
            c.finish(0);
            await run;
            assert.equal(g.text()[stream === 'stdout' ? 'out' : 'err'], 'A<redacted>B<redacted>C\n', `${stream} cut at ${cut}`);
            assert.equal(g.text()[stream === 'stdout' ? 'err' : 'out'], '');
        }
    }
});

test('main: a value held back at the end of the output is let go when the child ends (a prefix of a value is not a value), and the output is complete before the exit code is given', async () => {
    const h = harness();
    const done = main(h.args, h.deps);
    await tick();
    const child = h.calls[0].child;
    await write(child.stdout, `result: ${SHOP.slice(0, 6)}`);
    assert.equal(h.text().out, 'result: ', 'the six digits wait');
    child.finish(1);
    assert.equal(await done, 1);
    assert.equal(h.text().out, `result: ${SHOP.slice(0, 6)}`, 'and are out by the time the code is');
});

test('main: the exit code is not given before the output is complete, even if the child reports its end before its pipes are closed (a stand-in that does what a real child process never does)', async () => {
    const h = harness();
    let resolved = false;
    const done = main(h.args, h.deps).then((code) => { resolved = true; return code; });
    await tick();
    const child = h.calls[0].child;
    await write(child.stdout, 'first part, ');
    child.emit('close', 3, null);
    await pause(40);
    assert.equal(resolved, false, 'the output is not at its end yet');
    await write(child.stdout, `last part ${SHOP}\n`);
    child.stdout.end();
    child.stderr.end();
    assert.equal(await within(done, 2000, 'main did not return'), 3);
    assert.equal(h.text().out, 'first part, last part <redacted>\n');
});

test('main: a reader that has gone away (its stream is destroyed, or ended) does not stop the child from being read to its end — what the child writes is dropped, and the code is still the child\'s', async () => {
    for (const which of ['stdout', 'stderr']) {
        for (const how of ['destroyed', 'ended']) {
            const h = harness();
            const gone = new PassThrough({ highWaterMark: 16 });
            gone.on('error', () => {});
            if (how === 'destroyed') gone.destroy(); else gone.end(); // `| head` has exited: write() answers false from now on and 'drain' never comes
            h.deps[which] = gone;
            const done = main(h.args, h.deps);
            await tick();
            const child = h.calls[0].child;
            // far more than a pipe holds; not awaited: a stream nobody reads never calls back
            for (let i = 0; i < 40; i += 1) child[which].write(`${'x'.repeat(2000)}\n`);
            await pause(30);
            child.finish(7);
            assert.equal(await within(done, 3000, `main did not return (reader of ${which} ${how})`), 7, `${which} ${how}`);
        }
    }
});

test('main: a reader that says "full" but is no stream (a stand-in with a write() and nothing else) is written to and not waited for — it has no drain to wait for', async () => {
    const pieces = [];
    const h = harness();
    h.deps.stdout = { write: (b) => { pieces.push(Buffer.from(b)); return false; } };
    const done = main(h.args, h.deps);
    await tick();
    const child = h.calls[0].child;
    for (let i = 0; i < 5; i += 1) await write(child.stdout, `line ${i}\n`);
    child.finish(0);
    assert.equal(await within(done, 3000, 'main did not return'), 0);
    assert.equal(Buffer.concat(pieces).toString(), 'line 0\nline 1\nline 2\nline 3\nline 4\n');
});

test('main: a reader that goes away while it is being waited for (the child is paused, a drain is awaited) frees the child: it is read to its end and the code is the child\'s', async () => {
    // a reader that took what it was given and never says it is done with it: the tool has to wait; then it goes away, and 'drain' will never come
    const stuck = new Writable({ highWaterMark: 16, write() { /* never calls back */ } });
    stuck.on('error', () => {});
    const h = harness();
    h.deps.stdout = stuck;
    const done = main(h.args, h.deps);
    await tick();
    const child = h.calls[0].child;
    for (let i = 0; i < 10; i += 1) child.stdout.write(`${'x'.repeat(200)}\n`);
    await pause(40); // (the tool has written, been told to wait, and paused the child)
    assert.ok(child.stdout.isPaused(), 'the child is paused while the reader is awaited');
    stuck.destroy();
    for (let i = 0; i < 10; i += 1) child.stdout.write(`${'y'.repeat(200)}\n`);
    await pause(30);
    child.finish(5);
    assert.equal(await within(done, 3000, 'main did not return (the reader went while it was awaited)'), 5);
});

test('main: a reader that is only slow is waited for — the child is paused while the reader\'s buffer is full, every byte arrives, in order, and the end is not held up; nothing of the tool is left on the reader', async () => {
    const received = [];
    let receivedBytes = 0;
    const slow = new Writable({ highWaterMark: 64, write(chunk, _encoding, done) { received.push(chunk); receivedBytes += chunk.length; setTimeout(done, 2); } });
    const h = harness();
    h.deps.stdout = slow;
    const done = main(h.args, h.deps);
    await tick();
    const child = h.calls[0].child;
    const lines = Array.from({ length: 60 }, (_, i) => `line ${i} ${'y'.repeat(50)}\n`);
    for (const line of lines) child.stdout.write(line);
    child.finish(0);
    assert.equal(await within(done, 5000, 'main did not return'), 0);
    // (the reader works through what it was given, 2 ms a piece: wait for it, however long a loaded machine takes, and then for the 'drain' of its last piece)
    for (let i = 0; i < 1000 && (receivedBytes < lines.join('').length || slow.writableLength > 0); i += 1) await pause(10);
    await pause(30);
    assert.ok(Buffer.concat(received).toString() === lines.join(''), 'the same bytes, in the same order');
    // sixty lines went through a buffer of 64 bytes: many times the tool waited. None of those waits may leave a listener behind on a reader that is still open.
    for (const event of ['drain', 'close']) assert.equal(slow.listenerCount(event), 0, `no ${event} listener of the tool is left on the reader`);
    await within(new Promise((resolve) => slow.end(resolve)), 5000, 'the reader did not finish');
});

test('main: an interrupt signal is passed on to the child — once, whichever of the four — and a second one is passed on too; the listeners are gone when it is over, and the code is the child\'s', async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
        const h = harness();
        const done = main(h.args, h.deps);
        await tick();
        const child = h.calls[0].child;
        assert.equal(h.signals.listenerCount(signal), 1, `a listener for ${signal}`);
        h.signals.emit(signal);
        assert.deepEqual(child.killed, [signal], 'once, the same signal');
        h.signals.emit(signal);
        assert.deepEqual(child.killed, [signal, signal], 'a second one goes the same way');
        child.finish(130);
        assert.equal(await done, 130);
        for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) assert.equal(h.signals.listenerCount(s), 0, `no listener left for ${s}`);
    }
    const h = harness();
    const done = main(h.args, h.deps);
    await tick();
    h.signals.emit('SIGUSR2');
    assert.deepEqual(h.calls[0].child.killed, [], 'only the four interrupt signals');
    h.calls[0].child.finish(0);
    await done;
});

test('main: a child that cannot be started is said with the error code only (exit 70); a child that fails to start after the call returned too', async () => {
    const canary = '4455667788-spawn-secret';
    const thrown = harness();
    thrown.deps.spawn = () => { throw Object.assign(new Error(`cannot start ${canary} ${SHOP}`), { code: 'EACCES' }); };
    assert.equal(await main(thrown.args, thrown.deps), 70);
    assert.match(thrown.text().err, /^with-identity: dy could not be started \(EACCES\)\n$/);
    assert.deepEqual(leaks(thrown.text().err), []);
    const later = harness();
    const done = main(later.args, later.deps);
    await tick();
    later.calls[0].child.emit('error', Object.assign(new Error(`${canary} ${AAVID}`), { code: 'ENOENT' }));
    assert.equal(await done, 70);
    assert.match(later.text().err, /^with-identity: dy could not be started \(ENOENT\)\n$/);
    assert.deepEqual(leaks(later.text().err), []);
    assert.equal(later.signals.listenerCount('SIGTERM'), 0);
    const odd = harness();
    odd.deps.spawn = () => { throw Object.assign(new Error(canary), { code: canary }); };
    assert.equal(await main(odd.args, odd.deps), 70);
    assert.match(odd.text().err, /^with-identity: dy could not be started \(error\)\n$/, 'a code that is not an error code is not passed on');
});

// ---- main, refusing

test('main: it refuses — and starts no child — when a DY_EXPECT_* variable is already set, when the dy arguments hold an --expect-* option, when the arguments for dy are empty, when the baseline is bad; each with its own words and its own exit code, none with a value', async () => {
    const cases = [
        [{ env: { PATH: 'x', DY_EXPECT_SHOP_ID: SHOP } }, 65, /^with-identity: refused: the environment already sets DY_EXPECT_SHOP_ID \(the expected identity comes only from the baseline file; unset it\)\n$/],
        [{ env: { DY_EXPECT_AAVID: AAVID } }, 65, /already sets DY_EXPECT_AAVID /],
        [{ env: { DY_EXPECT_USER_ID: '5550001' } }, 65, /already sets DY_EXPECT_USER_ID /],
        [{ env: { DY_EXPECT_SHOP_ID: '', DY_EXPECT_USER_ID: '' } }, 65, /already sets DY_EXPECT_SHOP_ID, DY_EXPECT_USER_ID /],
        [{ argv: ['session', 'identity', '--expect-shop-id', SHOP] }, 65, /^with-identity: refused: the dy arguments contain an --expect-\* option \(the expected identity comes only from the baseline file\)\n$/],
        [{ argv: [`--expect-aavid=${AAVID}`, 'session', 'identity'] }, 65, /--expect-\* option/],
        [{ argv: ['--expect-user-id', '5550001'] }, 65, /--expect-\* option/],
        [{ content: { shopId: 'nope', aavid: AAVID } }, 65, /^with-identity: refused: the baseline file: field shopId is not a usable identifier \(a string of digits within the accepted length\)\n$/],
        [{ mode: 0o644 }, 65, /^with-identity: refused: the baseline file must not be accessible by group or others \(chmod 600\)\n$/],
    ];
    for (const [options, code, pattern] of cases) {
        const h = harness({ ...options, autoMs: 100 });
        const exit = await main(h.args, h.deps);
        assert.equal(exit, code, JSON.stringify(options).slice(0, 80));
        assert.equal(h.calls.length, 0, 'no child was started');
        assert.match(h.text().err, pattern);
        assert.equal(h.text().out, '');
        assert.deepEqual(leaks(h.text().err), []);
        assert.doesNotMatch(withoutHint(h.text().err), /\d/, 'no digit in a message: no length, no value');
    }
    // usage: 64
    for (const argv of [[], ['--site', 'fxg'], ['--baseline', 'f', '--site', 'nowhere', '--', 'a'], ['--baseline', 'f', '--site', 'fxg', '--']]) {
        const h = harness({ autoMs: 100 });
        h.deps.env = { ...h.deps.env };
        const exit = await main(argv, h.deps);
        assert.equal(exit, 64, JSON.stringify(argv));
        assert.equal(h.calls.length, 0);
        assert.match(h.text().err, /^with-identity: [^\n]+\nusage: node tools\/with-identity\.mjs --baseline <file> --site <qianchuan\|fxg\|compass\|buyin> -- <arguments of dy>\n$/);
    }
    // the help
    const h = harness();
    assert.equal(await main(['--help'], h.deps), 0);
    assert.equal(h.text().out, tool.HELP);
    assert.equal(h.calls.length, 0);
});

test('main: the order of the refusals — the dy arguments, then the environment, then the file — and the file is not even looked at when an earlier one refused', async () => {
    const h = harness({ argv: ['--expect-shop-id', SHOP], env: { DY_EXPECT_SHOP_ID: SHOP }, content: 'not json', mode: 0o644, autoMs: 100 });
    assert.equal(await main(h.args, h.deps), 65);
    assert.match(h.text().err, /--expect-\* option/);
    const g = harness({ env: { DY_EXPECT_SHOP_ID: SHOP }, content: 'not json', mode: 0o644, autoMs: 100 });
    assert.equal(await main(g.args, g.deps), 65);
    assert.match(g.text().err, /already sets/);
});

test('main: the messages of the tool, whatever the refusal, hold no value, no length and no part of one — every refusal above, again, scanned together', async () => {
    const seen = [];
    for (const options of [{ env: { DY_EXPECT_SHOP_ID: SHOP } }, { argv: [`--expect-shop-id=${SHOP}`] }, { content: { shopId: ` ${SHOP}`, aavid: AAVID } }, { content: { shopId: SHOP, aavid: `${AAVID}0000000000` } }, { content: `{"shopId":"${SHOP}"` },
        { content: { shopId: SHOP, aavid: 61000000000007770001 } }, { mode: 0o666 }]) {
        const h = harness({ ...options, autoMs: 100 });
        await main(h.args, h.deps);
        seen.push(h.text().err);
    }
    for (const argv of [[`--expect-aavid=${AAVID}`], [SHOP], ['--baseline', SHOP, '--site', AAVID, '--', 'x']]) {
        const h = harness({ autoMs: 100 });
        await main(argv, h.deps);
        seen.push(h.text().err);
    }
    assert.equal(seen.length, 10);
    assert.deepEqual(leaks(seen.join('\n')), []);
    assert.doesNotMatch(withoutHint(seen.join('\n')), /\d/);
});

// ---- main, and the commands of dy that never ask who the session is

test('main: a dy command that never asks who the session is (capture, doctor, sites, session export, session status) is started all the same, with one fixed line on stderr that says the baseline is not applied to it; no other command gets such a line', async () => {
    for (const [argv, name] of [[['capture', '--site', 'qianchuan', '--url', '/x'], 'capture'], [['doctor'], 'doctor'], [['sites'], 'sites'], [['session', 'export'], 'session export'], [['session', 'status', '--no-open'], 'session status'], [['capture', '--help'], 'capture']]) {
        const h = harness({ argv });
        const done = main(h.args, h.deps);
        await tick();
        assert.equal(h.calls.length, 1, `${name} is started`);
        h.calls[0].child.finish(0);
        assert.equal(await done, 0);
        assert.equal(h.text().err, `with-identity: note: dy ${name} does not check who the session is, so the baseline is not applied to it\n`, name);
        assert.deepEqual(leaks(h.text().err), []);
        assert.equal(h.calls[0].options.env.DY_EXPECT_SHOP_ID, SHOP, 'the child has its environment all the same');
    }
    for (const argv of [['session', 'identity'], ['session'], ['session', 'login'], ['qianchuan', 'audience-packages', '--no-open'], ['api', '--site', 'fxg'], ['sign-check'], ['--help'], ['capturex'], ['Capture'], ['__proto__'], ['constructor'], ['toString'], ['hasOwnProperty']]) {
        const h = harness({ argv });
        const done = main(h.args, h.deps);
        await tick();
        h.calls[0].child.finish(0);
        assert.equal(await done, 0);
        assert.equal(h.text().err, '', JSON.stringify(argv));
    }
});

test('main: the note about a command that does not check is not printed when the run is refused, and what is printed is the tool\'s own word for the command, never what was typed', async () => {
    const h = harness({ argv: ['capture', '--expect-shop-id', SHOP], autoMs: 100 });
    assert.equal(await main(h.args, h.deps), 65);
    assert.doesNotMatch(h.text().err, /note:/);
    assert.equal(h.calls.length, 0);
    const g = harness({ argv: ['session', 'export', `--out=${SHOP}`] });
    const done = main(g.args, g.deps);
    await tick();
    g.calls[0].child.finish(0);
    await done;
    assert.deepEqual(leaks(g.text().err), []);
    assert.equal(g.text().err, 'with-identity: note: dy session export does not check who the session is, so the baseline is not applied to it\n');
});

test('the commands of dy that do not check who the session is, as this tool lists them, are exactly the commands whose own help does not offer --expect-shop-id — a command added to dy has to be sorted into one list or the other', async () => {
    const { COMMANDS, SITE_COMMANDS } = await import('../src/cli.mjs');
    const offers = (mod) => /--expect-shop-id/.test(String(mod.help ?? ''));
    const unchecked = [];
    for (const [name, mod] of Object.entries(COMMANDS)) if (!offers(mod)) unchecked.push(name);
    for (const [name, mod] of Object.entries(SITE_COMMANDS.session)) if (!offers(mod)) unchecked.push(`session ${name}`);
    const listed = Object.entries(tool.WITHOUT_IDENTITY_CHECK).flatMap(([name, subs]) => (subs === null ? [name] : subs.map((sub) => `${name} ${sub}`)));
    assert.deepEqual(unchecked.sort(), listed.sort());
    assert.equal(listed.length, 5);
    // and every named command offers the check, so a run of one of them under this tool is a checked run
    let named = 0;
    for (const [site, commands] of Object.entries(SITE_COMMANDS)) {
        if (site === 'session') continue;
        // (a local command — LOCAL_ONLY: report-file-parse reads a file on disk and sends nothing — has no session to check and offers no check)
        for (const [name, mod] of Object.entries(commands)) { named += 1; assert.ok(mod.LOCAL_ONLY === true ? !offers(mod) : offers(mod), `${site} ${name} ${mod.LOCAL_ONLY === true ? 'is local and offers an identity check it cannot run' : 'offers no identity check'}`); }
    }
    assert.ok(named > 300, `named commands (${named})`);
    // what the help of capture says about itself is what this tool says about it
    assert.match(String(COMMANDS.capture.help), /does not check who the session is/);
});

// ---- main, with a stub program as the child

test('with a stub as dy: the child sees DY_EXPECT_SHOP_ID and, for 千川, DY_EXPECT_AAVID, and nothing of the identity is in its argument vector', async () => {
    for (const [site, aavid] of [['qianchuan', true], ['fxg', false], ['compass', false], ['buyin', false]]) {
        const r = await withStub({ site, argv: ['flags', 'one', '--two', 'three'], env: cleanEnv({ WITH_IDENTITY_MARKER: 'marker' }) });
        assert.equal(r.code, 0, r.err);
        const seen = JSON.parse(r.out);
        assert.deepEqual({ shop: seen.shop, aavid: seen.aavid, user: seen.user, marker: seen.marker }, { shop: true, aavid, user: false, marker: 'marker' }, site);
        assert.deepEqual(seen.argv, ['flags', 'one', '--two', 'three'], 'the arguments given, and only those');
        assert.deepEqual(seen.execArgv, [], 'no option for node either');
        assert.deepEqual(leaks(r.out), []);
        assert.equal(r.err, '');
    }
});

test('with a stub as dy: the values the child prints — on stdout, on stderr, inside JSON, twice in a row — never come out; the masked form that dy prints does', async () => {
    const r = await withStub({ argv: ['print-values'] });
    assert.equal(r.code, 0);
    assert.equal(r.out, 'out shop=<redacted> aavid=<redacted> json={"shopId":"<redacted>"} again <redacted>\n');
    assert.equal(r.err, 'err aavid=<redacted> shop=<redacted> masked=***788\n');
    assert.deepEqual(leaks(r.out + r.err), []);
});

test('with a stub as dy: a value written in two pieces, cut at every position, with a moment between the pieces (two separate reads in a real pipe), on both streams, is still found', async () => {
    const line = `A${SHOP}B${AAVID}C\n`;
    for (let cut = 1; cut < line.length; cut += 1) {
        const r = await withStub({ argv: ['split', String(cut), cut % 2 === 0 ? 'stderr' : 'stdout'] });
        assert.equal(r.code, 0);
        const text = cut % 2 === 0 ? r.err : r.out;
        assert.equal(text, 'A<redacted>B<redacted>C\n', `cut at ${cut}`);
        assert.deepEqual(leaks(r.out + r.err), []);
    }
});

test('with a stub as dy: a long output on both streams comes through whole — every line, in order — with the values replaced and nothing else changed', async () => {
    const lines = 30000;
    const r = await withStub({ argv: ['big', String(lines)] });
    assert.equal(r.code, 0);
    const line = (i) => `line ${i} ${i % 97 === 0 ? `shop ${SHOP} and aavid ${AAVID}` : 'nothing here'} ${'x'.repeat(i % 61)}\n`;
    let expectedOut = '';
    let expectedErr = '';
    for (let i = 0; i < lines; i += 1) { expectedOut += line(i); expectedErr += line(i + 1); }
    assert.ok(expectedOut.length > 1_000_000);
    assert.equal(r.out, reference(expectedOut, VALUES));
    assert.equal(r.err, reference(expectedErr, VALUES));
});

test('with a stub as dy: the exit code of the child comes out as it is — and the report of an identity check that does not match (79) is passed on as dy printed it, masked ids and all', async () => {
    for (const code of [0, 1, 2, 76, 77, 79, 130, 255]) assert.equal((await withStub({ argv: ['exit', String(code)] })).code, code, String(code));
    // the stub does what `dy session identity` does with the expectation: the platform's answer is in the arguments
    const match = await withStub({ argv: ['identity', SHOP, AAVID] });
    assert.equal(match.code, 0);
    assert.deepEqual(JSON.parse(match.out), { verdict: 'MATCH', returned: { shopId: '***788', advertiserId: '***322' }, mismatched: [] });
    const other = await withStub({ argv: ['identity', '4455667789', AAVID] });
    assert.equal(other.code, 79, 'a mismatch is exit 79, as dy says');
    assert.deepEqual(JSON.parse(other.out), { verdict: 'MISMATCH', returned: { shopId: '***789', advertiserId: '***322' }, mismatched: ['shopId'] });
    const wrongAavid = await withStub({ argv: ['identity', SHOP, '9988776655443323'] });
    assert.equal(wrongAavid.code, 79);
    assert.deepEqual(JSON.parse(wrongAavid.out).mismatched, ['advertiserId']);
    // for another site only the shop is expected: the aavid is not compared
    const fxg = await withStub({ site: 'fxg', argv: ['identity', SHOP, '9988776655443323'] });
    assert.equal(fxg.code, 0);
    assert.equal(JSON.parse(fxg.out).verdict, 'MATCH');
    for (const r of [match, other, wrongAavid, fxg]) { assert.equal(r.err, ''); assert.deepEqual(leaks(r.out), []); }
});

test('with a stub as dy: a child that ends by a signal it does not handle gives 130 for an interrupt signal and 128 plus the number for another', async () => {
    assert.equal((await withStub({ argv: ['die', 'SIGTERM'] })).code, 130);
    assert.equal((await withStub({ argv: ['die', 'SIGKILL'] })).code, 137);
    assert.equal((await withStub({ argv: ['die', 'SIGINT'] })).code, 130);
});

test('with a stub as dy and a node that does not exist: exit 70 and a sentence with the error code only', async () => {
    const r = await withStub({ argv: ['flags'], extra: { node: path.join(DIR, 'no-such-node') } });
    assert.equal(r.code, 70);
    assert.equal(r.err, 'with-identity: dy could not be started (ENOENT)\n');
    assert.equal(r.out, '');
});

// ---- as a process

/** A small program that runs the tool's main() with the stub as dy — what the command line cannot do, because it does not let anyone name the program it runs. */
function launcher(dir, extra = '') {
    const file = path.join(dir, 'launcher.mjs');
    fs.writeFileSync(file, `import { main } from ${JSON.stringify(pathToFileURL(TOOL).href)};\nprocess.exitCode = await main(process.argv.slice(2), { dyEntry: ${JSON.stringify(STUB)}${extra} });\n`);
    return file;
}

/** Start the launcher with the stub in the given mode and wait for nothing. The process group of the launcher is killed at the end of the test in any case (the stub, which has a group of its own, ends by itself). */
function startLauncher(t, stubArgs) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-withid-run-'));
    const child = realSpawn(process.execPath, ['--import', HERMETIC, launcher(dir), '--baseline', baselineFile(), '--site', 'qianchuan', '--', ...stubArgs], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: cleanEnv() });
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } });
    const exited = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
    return { child, exited };
}

/** Start the launcher with the stub in `wait` mode; resolves when the stub says it is ready. Kills the process group at the end of the test in any case. */
async function startWaiting(t, moment = 150) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-withid-run-'));
    const program = launcher(dir);
    const file = baselineFile();
    const child = realSpawn(process.execPath, ['--import', HERMETIC, program, '--baseline', file, '--site', 'qianchuan', '--', 'wait', String(moment)], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: cleanEnv() });
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } });
    let out = '';
    let err = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { err += b; });
    const exited = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
    for (let i = 0; i < 400 && !out.includes('ready'); i += 1) await pause(25);
    assert.ok(out.includes('ready'), `the stub never said it was ready: ${err}`);
    return { child, exited, output: () => ({ out, err }) };
}

test('as a process: a signal sent to the whole process group of the tool reaches the child exactly once — the child has a group of its own — and the exit code is the child\'s 130', async (t) => {
    const run = await startWaiting(t);
    process.kill(-run.child.pid, 'SIGTERM');
    const { code, signal } = await within(run.exited, 12000, 'the tool did not end');
    assert.equal(signal, null, 'the tool was not killed by it');
    assert.equal(code, 130);
    const { out, err } = run.output();
    assert.deepEqual(out.split('\n').filter((l) => l.startsWith('signal:')), ['signal:SIGTERM:1'], 'one signal, once');
    assert.deepEqual(err.split('\n').filter(Boolean), ['stderr:SIGTERM:1'], 'and what the child said on stderr came through, with nothing of the tool\'s own');
    assert.deepEqual(leaks(out), []);
});

test('as a process: a signal sent to the tool\'s process alone is passed on; a second one is passed on too, and the child\'s own answer (131 for a second) is the exit code', async (t) => {
    const first = await startWaiting(t);
    process.kill(first.child.pid, 'SIGINT');
    const a = await within(first.exited, 12000, 'the tool did not end');
    assert.equal(a.code, 130);
    assert.deepEqual(first.output().out.split('\n').filter((l) => l.startsWith('signal:')), ['signal:SIGINT:1']);
    const second = await startWaiting(t, 4000); // (the child takes its time over the first signal: a machine that is slow to deliver the second one still finds it there)
    process.kill(second.child.pid, 'SIGHUP');
    await pause(40);
    process.kill(second.child.pid, 'SIGQUIT');
    const b = await within(second.exited, 12000, 'the tool did not end');
    assert.equal(b.code, 131, 'the child exits at once on the second signal, as dy does');
    assert.deepEqual(second.output().out.split('\n').filter((l) => l.startsWith('signal:')), ['signal:SIGHUP:1', 'signal:SIGQUIT:2']);
});

test('as a process: a reader that goes away (the pipe of its stdout is closed) does not end the tool — the child is still waited for, its code is still the exit code', async (t) => {
    const run = await startWaiting(t);
    run.child.stdout.destroy(); // nobody reads the tool's stdout or stderr any more: the next thing the child writes on either fails to be written
    run.child.stderr.destroy();
    process.kill(run.child.pid, 'SIGTERM');
    const { code, signal } = await within(run.exited, 12000, 'the tool did not end');
    assert.equal(signal, null);
    assert.equal(code, 130, 'the child\'s own code, not the 1 of an unhandled error');
});

test('as a process: a reader that goes away while the child still writes more than a pipe holds (`| head`) does not hang the tool — the child is read to its end, its output dropped, and its own code is the exit code', async (t) => {
    // (REG-01 / OD-02: the tool paused the child's pipe to wait for a 'drain' that a destroyed reader never gives; the child then waited for ever to write)
    const lines = 30000;
    const immediately = startLauncher(t, ['big', String(lines)]);
    immediately.child.stdout.destroy(); // nobody reads either stream at all
    immediately.child.stderr.destroy();
    const a = await within(immediately.exited, 20000, 'the tool did not end (the reader was gone from the start)');
    assert.deepEqual(a, { code: 0, signal: null });
    const afterFirst = startLauncher(t, ['big', String(lines)]);
    afterFirst.child.stderr.destroy();
    afterFirst.child.stdout.once('data', () => afterFirst.child.stdout.destroy()); // `head -c 10`: it reads the first bytes and goes
    const b = await within(afterFirst.exited, 20000, 'the tool did not end (the reader went after the first bytes)');
    assert.deepEqual(b, { code: 0, signal: null });
});

test('as a process: the command line of the tool, run for real, refuses before it starts anything — usage 64, a refusal 65 — and prints its help; it needs no dy to do so', () => {
    // (no child may be started: this is the real command line, and the program it would start is the real dy)
    const run = (args, env = {}) => spawnSync(process.execPath, ['--import', HERMETIC, '--import', NO_SPAWN, TOOL, ...args], { encoding: 'utf8', timeout: 20000, env: cleanEnv(env) });
    const help = run(['--help']);
    assert.equal(help.status, 0);
    assert.equal(help.stdout, tool.HELP);
    const usage = run([]);
    assert.equal(usage.status, 64);
    assert.equal(usage.stdout, '');
    assert.match(usage.stderr, /^with-identity: the arguments for dy come after --\nusage: /);
    const file = baselineFile();
    const preset = run(['--baseline', file, '--site', 'fxg', '--', 'session', 'identity'], { DY_EXPECT_SHOP_ID: '1' });
    assert.equal(preset.status, 65);
    assert.match(preset.stderr, /^with-identity: refused: the environment already sets DY_EXPECT_SHOP_ID /);
    const expectArg = run(['--baseline', file, '--site', 'fxg', '--', 'session', 'identity', `--expect-shop-id=${SHOP}`]);
    assert.equal(expectArg.status, 65);
    assert.deepEqual(leaks(expectArg.stderr + expectArg.stdout), []);
    const loose = run(['--baseline', baselineFile(undefined, 0o644), '--site', 'qianchuan', '--', 'session', 'identity']);
    assert.equal(loose.status, 65);
    assert.match(loose.stderr, /group or others/);
    const missing = run(['--baseline', path.join(DIR, 'nothing.json'), '--site', 'qianchuan', '--', 'session', 'identity']);
    assert.equal(missing.status, 65);
    assert.match(missing.stderr, /could not be read \(ENOENT\)/);
    for (const r of [help, usage, preset, expectArg, loose, missing]) {
        assert.deepEqual(leaks(r.stdout + r.stderr), []);
        assert.doesNotMatch(r.stderr, /NO-SPAWN/, 'no child was started');
    }
});

test('the guard of those tests works: a process with test/no-spawn.mjs loaded that starts a child — by a named import of spawn, the way the tool does it — ends at once with 97', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-withid-guard-'));
    const probe = path.join(dir, 'probe.mjs');
    fs.writeFileSync(probe, "import { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', '0']);\nprocess.stdout.write('NOT BLOCKED\\n');\n");
    const r = spawnSync(process.execPath, ['--import', HERMETIC, '--import', NO_SPAWN, probe], { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 97);
    assert.match(r.stderr, /^NO-SPAWN: child_process\.spawn was called\n$/);
    assert.equal(r.stdout, '');
});

// ---- what the tool does not do

test('the tool writes no file and makes no connection of its own: run in a process where every writing function of fs throws, with every kind of run, it calls none, opens no socket, and leaves the directories it can see as they were', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-withid-work-'));
    const program = path.join(work, 'spy-launcher.mjs');
    const writers = ['writeFileSync', 'appendFileSync', 'createWriteStream', 'mkdirSync', 'renameSync', 'unlinkSync', 'rmSync', 'rmdirSync', 'writeSync', 'copyFileSync', 'truncateSync', 'chmodSync', 'utimesSync', 'symlinkSync', 'linkSync', 'ftruncateSync', 'fchmodSync', 'mkdtempSync', 'cpSync', 'futimesSync', 'openSync'];
    fs.writeFileSync(program, [
        "import fs from 'node:fs';", "import net from 'node:net';",
        `const called = [];`,
        `const opens = [];`,
        `const realOpen = fs.openSync;`,
        // (openSync is allowed for reading only: the baseline file)
        `for (const name of ${JSON.stringify(writers)}) fs[name] = name === 'openSync' ? (p, flags, ...rest) => { const f = flags ?? 'r'; opens.push([String(p), f]); if (typeof f === 'string' ? f !== 'r' : (f & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_TRUNC)) !== 0) { called.push('openSync(write)'); throw new Error('no'); } return realOpen(p, f, ...rest); } : () => { called.push(name); throw new Error('no'); };`,
        `let connections = 0; const realConnect = net.Socket.prototype.connect; net.Socket.prototype.connect = function spy(...args) { connections += 1; return realConnect.apply(this, args); };`,
        `const { main } = await import(${JSON.stringify(pathToFileURL(TOOL).href)});`,
        `const code = await main(process.argv.slice(2), { dyEntry: ${JSON.stringify(STUB)} });`,
        "process.stderr.write(`\\nREPORT ${JSON.stringify({ called, opens, connections, code })}\\n`);",
        'process.exitCode = code;',
    ].join('\n'));
    const file = baselineFile();
    const watched = [DIR, work];
    const snapshot = () => watched.map((d) => fs.readdirSync(d).sort().map((n) => { try { const st = fs.statSync(path.join(d, n)); return `${n}:${st.size}:${st.mtimeMs}`; } catch { return n; } }).join('|')).join('||');
    const before = snapshot();
    const reports = [];
    for (const [args, env] of [
        [['--baseline', file, '--site', 'qianchuan', '--', 'flags'], {}], [['--baseline', file, '--site', 'fxg', '--', 'print-values'], {}], [['--baseline', file, '--site', 'qianchuan', '--', 'exit', '79'], {}],
        [['--baseline', file, '--site', 'qianchuan', '--', 'flags'], { DY_EXPECT_SHOP_ID: '1' }], [['--help'], {}], [['--baseline', file, '--site', 'qianchuan', '--', 'flags', '--expect-aavid=1'], {}],
    ]) {
        const r = spawnSync(process.execPath, ['--import', HERMETIC, program, ...args], { encoding: 'utf8', timeout: 30000, env: cleanEnv(env), cwd: work });
        const line = r.stderr.split('\n').find((l) => l.startsWith('REPORT '));
        assert.ok(line, `the launcher reported (status ${r.status}): ${r.stderr}`);
        reports.push(JSON.parse(line.slice('REPORT '.length)));
    }
    assert.deepEqual(reports.map((r) => r.code), [0, 0, 79, 65, 0, 65]);
    assert.deepEqual(reports.map((r) => r.called), [[], [], [], [], [], []]);
    // the baseline file is the one file opened — for reading, without following a link, without waiting for a writer — and not at all when the run was refused before it, or only asked for help
    // (the loader of modules opens the tool's own source through the same function, by its file: URL: that one is not the tool's)
    const opened = reports.map((r) => r.opens.filter(([p]) => !p.startsWith('file://')));
    assert.deepEqual(opened.map((o) => o.length), [1, 1, 1, 0, 0, 0]);
    for (const [[path_, flags]] of opened.slice(0, 3)) {
        assert.equal(path_, file);
        assert.equal(flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND), 0);
        assert.notEqual(flags & fs.constants.O_NOFOLLOW, 0);
        assert.notEqual(flags & fs.constants.O_NONBLOCK, 0);
    }
    assert.deepEqual(reports.map((r) => r.connections), [0, 0, 0, 0, 0, 0]);
    assert.equal(snapshot(), before);
});

test('the source of the tool: it imports only fs, path, url and child_process, writes nothing, reads no stdin, names its child by path, and prints nothing but the child\'s output and its own fixed sentences', () => {
    const source = fs.readFileSync(TOOL, 'utf8');
    const imports = [...source.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]).sort();
    assert.deepEqual(imports, ['node:child_process', 'node:fs', 'node:os', 'node:path', 'node:url']);
    for (const banned of [/\bfetch\(/, /WebSocket\(/, /XMLHttpRequest/, /node:net/, /node:http/, /node:dns/, /node:tls/, /\bimport\(/, /\brequire\(/, /process\.stdin/, /writeFile|appendFile|createWriteStream|mkdir|unlink|rename|copyFile|truncate/, /console\./, /shell\s*:/, /\b(?:execSync|execFileSync|execFile|spawnSync|fork)\b/]) {
        assert.doesNotMatch(source, banned);
    }
    assert.match(source, /process\.execPath/);
    assert.equal(/import \{([^}]*)\} from 'node:child_process'/.exec(source)?.[1].trim(), 'spawn as nodeSpawn', 'of child_process, spawn and nothing else');
});

test('neither tool of the evidence campaign is reachable from a registered command: nothing in src/ or bin/ names this one or imports from tools/', () => {
    const hits = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(p);
            else if (/\.(mjs|js|json)$/.test(entry.name) && /with-identity|capture-names|(?:from|import\()\s*['"](?:\.\.?\/)+tools\//.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(ROOT, p));
        }
    };
    walk(path.join(ROOT, 'src'));
    walk(path.join(ROOT, 'bin'));
    assert.deepEqual(hits, []);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'src/cli.mjs'), 'utf8'), /with-identity/);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'), /with-identity|capture-names/);
});

test('the help: what the tool is for, the format of the baseline file, what it refuses, its own exit codes, what it does not hide, which dy commands do not check, and what was run: made-up values and a stub, then a real baseline file with the real dy since 2026-10-08', () => {
    const help = tool.HELP.replace(/\s+/g, ' '); // (the help is wrapped by hand: a phrase may be cut by a line end)
    for (const phrase of [/--baseline <file> --site <qianchuan\|fxg\|compass\|buyin> -- /, /shopId/, /aavid/, /0600/, /DY_EXPECT_SHOP_ID/, /DY_EXPECT_AAVID/, /only for 千川|qianchuan only|only with --site qianchuan/, /already set/i, /--expect-/, /<redacted>/, /64/, /65/, /70/, /130/,
        /literal/i, /same user/i,
        // which commands are checked, and which are not
        /a named command, api --execute or sign-check --execute asks the platform first/, /one more read-only GET than the same command without this tool/, /session identity is that question itself/, /no GET more/,
        /dy capture, doctor, sites, session export and session status never ask who the session is/, /says so in one line on stderr/,
        // what the baseline and the scrubber do and do not do
        /Both fields are required, whatever the site/, /no account of word boundaries/, /bare JSON number/, /copied apart/, /not in the order of the two together/,
        // what was and was not run (docs/VALIDATION.md sections 26, 27, 31, 34)
        /tested with made-up values and a stub in place of dy/, /It has been run on a real baseline file with the real dy since 2026-10-08/, /the baseline values did not appear in the output: section 27/, /reads of sections 31 and 34, identity MATCH each time/]) {
        assert.match(help, phrase);
    }
    assert.doesNotMatch(help, /never been run on a real baseline file/i, 'sections 27, 31 and 34 ran it');
    assert.deepEqual(leaks(help), []);
    assert.doesNotMatch(help, /\bsafe\b|cannot leak|guarantee/i, 'no claim the tests do not show');
});
