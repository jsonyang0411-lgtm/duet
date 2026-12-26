import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeOwnerOnly } from '../src/secure-file.mjs';
import { main, COMMANDS } from '../src/cli.mjs';

const modeOf = (f) => fs.statSync(f).mode & 0o777;
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-secure-'));
const listing = (dir) => fs.readdirSync(dir).sort();
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

test('a new file is created owner-only and the reported mode is the real one', () => {
    const dir = tmpDir();
    const f = path.join(dir, 'session.json');
    const r = writeOwnerOnly(f, 'SECRET\n');
    assert.equal(modeOf(f), 0o600);
    assert.equal(r.mode, 0o600);
    assert.equal(fs.readFileSync(f, 'utf8'), 'SECRET\n');
    assert.deepEqual(listing(dir), ['session.json'], 'no temp file left behind');
});

test('overwriting an existing world-readable file leaves it owner-only (writeFileSync mode only applies on create)', () => {
    const dir = tmpDir();
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, 'old');
    fs.chmodSync(f, 0o644);
    // the naive pattern this module replaces keeps 0644: this is the bug being guarded against
    const naive = path.join(dir, 'naive.json');
    fs.writeFileSync(naive, 'old');
    fs.chmodSync(naive, 0o644);
    fs.writeFileSync(naive, 'SECRET', { mode: 0o600 });
    assert.equal(modeOf(naive), 0o644);

    writeOwnerOnly(f, 'SECRET\n');
    assert.equal(modeOf(f), 0o600);
    assert.equal(fs.readFileSync(f, 'utf8'), 'SECRET\n');
    assert.deepEqual(listing(dir), ['naive.json', 'session.json']);
});

test('the credentials are never written into the old inode: another hard link keeps the old content and mode', () => {
    const dir = tmpDir();
    const f = path.join(dir, 'session.json');
    const other = path.join(dir, 'other-name.json');
    fs.writeFileSync(f, 'old');
    fs.chmodSync(f, 0o644);
    fs.linkSync(f, other);
    writeOwnerOnly(f, 'SECRET\n');
    assert.equal(fs.readFileSync(other, 'utf8'), 'old');
    assert.equal(modeOf(other), 0o644);
    assert.equal(modeOf(f), 0o600);
});

test('a symlink at the target is replaced, not followed', () => {
    const dir = tmpDir();
    const real = path.join(dir, 'real.json');
    const link = path.join(dir, 'link.json');
    fs.writeFileSync(real, 'untouched');
    fs.chmodSync(real, 0o644);
    fs.symlinkSync(real, link);
    writeOwnerOnly(link, 'SECRET\n');
    assert.equal(fs.readFileSync(real, 'utf8'), 'untouched');
    assert.equal(modeOf(real), 0o644);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), false);
    assert.equal(modeOf(link), 0o600);
});

test('a missing directory fails with WRITE_FAILED and writes nothing', () => {
    const dir = tmpDir();
    assert.throws(() => writeOwnerOnly(path.join(dir, 'nope', 'session.json'), 'SECRET'), (e) => e.code === 'WRITE_FAILED' && /nothing was written/.test(e.message));
    assert.deepEqual(listing(dir), []);
});

test('an unwritable directory fails, keeps the existing file as it was and leaves no temp file', { skip: isRoot }, () => {
    const dir = tmpDir();
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, 'old');
    fs.chmodSync(f, 0o644);
    fs.chmodSync(dir, 0o500);
    try {
        assert.throws(() => writeOwnerOnly(f, 'SECRET'), (e) => e.code === 'WRITE_FAILED');
    } finally {
        fs.chmodSync(dir, 0o700);
    }
    assert.equal(fs.readFileSync(f, 'utf8'), 'old');
    assert.deepEqual(listing(dir), ['session.json']);
});

// --- through the CLI's --out path (emit) ---

function runCli(argv) {
    let out = '';
    let err = '';
    const io = { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } }, env: {} };
    return main(argv, io).then((code) => ({ code, out, err }));
}

async function withProbe(sensitive, fn) {
    COMMANDS['perm-probe'] = { options: { out: { type: 'string' } }, help: '', run: async () => ({ sensitive, result: { buyer: 'SECRET' } }) };
    try { return await fn(); } finally { delete COMMANDS['perm-probe']; }
}

test('--out for a sensitive result over an existing 0644 file ends owner-only and says the real mode', async () => {
    const dir = tmpDir();
    const f = path.join(dir, 'orders.json');
    fs.writeFileSync(f, 'old');
    fs.chmodSync(f, 0o644);
    const r = await withProbe(true, () => runCli(['perm-probe', '--out', f]));
    assert.equal(r.code, 0);
    assert.equal(modeOf(f), 0o600);
    assert.match(r.err, /mode 600/);
    assert.equal(r.out, '', 'the result goes to the file, not stdout');
});

test('--out for a sensitive result that cannot be locked down is refused: exit 1, nothing on stdout, no claim of mode 600', { skip: isRoot }, async () => {
    const dir = tmpDir();
    fs.chmodSync(dir, 0o500);
    try {
        const r = await withProbe(true, () => runCli(['perm-probe', '--out', path.join(dir, 'orders.json')]));
        assert.equal(r.code, 1);
        assert.equal(r.out, '');
        assert.match(r.err, /WRITE_FAILED/);
        assert.doesNotMatch(r.err, /mode 600/);
    } finally {
        fs.chmodSync(dir, 0o700);
    }
});

test('--out for a non-sensitive result is an ordinary write (mode not forced)', async () => {
    const dir = tmpDir();
    const f = path.join(dir, 'items.json');
    const r = await withProbe(false, () => runCli(['perm-probe', '--out', f]));
    assert.equal(r.code, 0);
    assert.equal(fs.existsSync(f), true);
    assert.doesNotMatch(r.err, /mode 6/);
});
