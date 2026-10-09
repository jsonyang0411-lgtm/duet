import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DyError } from '../src/errors.mjs';
import { checkDestination, samePlace, writePrivateFile } from '../src/private-file.mjs';

// src/private-file.mjs: where a file with the account's data may go, and how it is written. Real temporary directories (their names start with dy-, the hermetic loader
// removes them at exit); nothing leaves the machine.

const tmp = (label = 'pf') => fs.mkdtempSync(path.join(os.tmpdir(), `dy-${label}-`));
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

function usage(fn, pattern) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    assert.ok(error instanceof DyError, `a DyError was thrown (got ${error?.stack ?? 'nothing'})`);
    assert.equal(error.code, 'USAGE', error.message);
    assert.equal(error.exitCode, 2, 'a destination problem is a usage error, found before anything is asked of a platform');
    if (pattern) assert.match(error.message, pattern);
    return error;
}
const names = (dir) => fs.readdirSync(dir).sort();

test('a new file in an existing directory is accepted; the path comes back with its directory resolved (a link in the path included)', () => {
    const dir = tmp();
    const link = path.join(tmp('pf-link'), 'via');
    fs.symlinkSync(dir, link);
    const direct = checkDestination(path.join(dir, 'report.xlsx'));
    assert.deepEqual(direct, { path: path.join(fs.realpathSync(dir), 'report.xlsx'), replace: false });
    assert.equal(checkDestination(path.join(link, 'report.xlsx')).path, direct.path, 'a symbolic link in the DIRECTORY part is followed to where the file would really go');
    // a relative path is relative to the working directory
    const relative = path.relative(process.cwd(), path.join(dir, 'rel.csv'));
    assert.equal(checkDestination(relative).path, path.join(fs.realpathSync(dir), 'rel.csv'));
});

test('no path, an empty path, a path with a NUL, a path that names a directory: usage errors that name the option', () => {
    usage(() => checkDestination(undefined), /--to needs a file path/);
    usage(() => checkDestination('', { option: '--rows-out' }), /--rows-out needs a file path/);
    usage(() => checkDestination('a\0b'), /not a usable path/);
    usage(() => checkDestination(`${tmp()}/`), /directory path: name the file/);
    usage(() => checkDestination(os.tmpdir() + path.sep), /directory path/);
});

test('the directory must exist, be a directory and be writable', () => {
    const dir = tmp();
    usage(() => checkDestination(path.join(dir, 'missing', 'report.xlsx')), /does not exist/);
    fs.writeFileSync(path.join(dir, 'plain'), 'x');
    usage(() => checkDestination(path.join(dir, 'plain', 'report.xlsx')), /is not a directory|cannot be used|does not exist/);
    if (!isRoot) {
        const locked = path.join(dir, 'locked');
        fs.mkdirSync(locked);
        fs.chmodSync(locked, 0o500);
        try {
            usage(() => checkDestination(path.join(locked, 'report.xlsx')), /is not writable/);
        } finally {
            fs.chmodSync(locked, 0o700);
        }
    }
});

test('a path inside a git working tree is refused — a .git directory, a .git file (a worktree), any depth — and so is one inside the tool\'s own directory', () => {
    const root = tmp('pf-git');
    fs.mkdirSync(path.join(root, '.git'));
    fs.mkdirSync(path.join(root, 'a', 'b', 'c'), { recursive: true });
    usage(() => checkDestination(path.join(root, 'report.xlsx')), /inside a git working tree/);
    usage(() => checkDestination(path.join(root, 'a', 'b', 'c', 'report.xlsx')), /inside a git working tree/);
    const worktree = tmp('pf-wt');
    fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: /somewhere/else');
    usage(() => checkDestination(path.join(worktree, 'report.xlsx')), /inside a git working tree/);
    // the message names the tree, the way out, and not the data
    const error = usage(() => checkDestination(path.join(root, 'report.xlsx')), /does not belong in a repository/);
    assert.match(error.hint, /outside every repository/);
    // the real repository of this tool (the working directory of the tests)
    usage(() => checkDestination(path.resolve(import.meta.dirname, '..', 'report.xlsx')));
    // an export of the repository has no .git and is still the repository: the tool's directory is refused on its own
    const exported = tmp('pf-export');
    fs.mkdirSync(path.join(exported, 'out'));
    usage(() => checkDestination(path.join(exported, 'out', 'report.xlsx'), { toolRoot: fs.realpathSync(exported) }), /inside this tool's own directory/);
    assert.equal(checkDestination(path.join(tmp(), 'report.xlsx'), { toolRoot: fs.realpathSync(exported) }).replace, false, 'a path elsewhere is fine');
    // a sibling whose name only starts like the tool's directory is not inside it
    const sibling = `${fs.realpathSync(exported)}-other`;
    fs.mkdirSync(sibling);
    assert.equal(checkDestination(path.join(sibling, 'report.xlsx'), { toolRoot: fs.realpathSync(exported) }).replace, false);
    fs.rmSync(sibling, { recursive: true });
});

/** The same path in capital letters, when this disk reads it as the same path (macOS and Windows disks ignore letter case by default); null when it does not. */
function shouted(real) {
    const other = real.toUpperCase();
    return other !== real && fs.existsSync(other) ? other : null;
}

test('the tool\'s directory is refused however its path is spelled: on a disk that ignores letter case, a path in other letters is the same directory', (t) => {
    const exported = fs.realpathSync.native(tmp('pf-case'));
    fs.mkdirSync(path.join(exported, 'out'));
    const other = shouted(exported);
    if (other === null) {
        t.diagnostic('this file system tells upper case from lower case: the upper-case spelling is no path here, so there is nothing to find');
        return;
    }
    const inside = path.join(exported, 'out', 'report.xlsx');
    usage(() => checkDestination(inside, { toolRoot: exported }), /inside this tool's own directory/);
    // the destination spelled in other letters than the tool's directory is (how a path typed by hand can come out)
    usage(() => checkDestination(path.join(other, 'out', 'report.xlsx'), { toolRoot: exported }), /inside this tool's own directory/);
    // and the tool's directory known by other letters than the destination's
    usage(() => checkDestination(inside, { toolRoot: other }), /inside this tool's own directory/);
    // a directory elsewhere is fine in either spelling, and what comes back is the path as the disk spells it
    const elsewhere = fs.realpathSync.native(tmp('pf-case-else'));
    const there = checkDestination(path.join(elsewhere.toUpperCase(), 'report.xlsx'), { toolRoot: exported });
    assert.deepEqual(there, { path: path.join(elsewhere, 'report.xlsx'), replace: false });
});

test('an existing file is not overwritten unless the caller says so; a symbolic link, a directory and a missing link target are never touched, force or not', () => {
    const dir = tmp();
    const file = path.join(dir, 'report.xlsx');
    fs.writeFileSync(file, 'old');
    const error = usage(() => checkDestination(file), /already exists and is not overwritten/);
    assert.match(error.hint, /--force/);
    assert.deepEqual(checkDestination(file, { force: true }), { path: path.join(fs.realpathSync(dir), 'report.xlsx'), replace: true });
    // a link to a file, and a dangling link
    const real = path.join(dir, 'real.txt');
    fs.writeFileSync(real, 'precious');
    fs.symlinkSync(real, path.join(dir, 'link.xlsx'));
    fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, 'dangling.xlsx'));
    for (const name of ['link.xlsx', 'dangling.xlsx']) {
        usage(() => checkDestination(path.join(dir, name)), /symbolic link/);
        usage(() => checkDestination(path.join(dir, name), { force: true }), /symbolic link/);
    }
    fs.mkdirSync(path.join(dir, 'subdir'));
    usage(() => checkDestination(path.join(dir, 'subdir')), /not a regular file/);
    usage(() => checkDestination(path.join(dir, 'subdir'), { force: true }), /not a regular file/);
    assert.equal(fs.readFileSync(real, 'utf8'), 'precious');
});

test('writePrivateFile: the file is complete, its mode is 0600 whatever the umask, the result says size, SHA-256 and mode, and no temporary file is left', () => {
    const dir = tmp();
    const destination = checkDestination(path.join(dir, 'report.xlsx')).path;
    const data = crypto.randomBytes(300_000);
    const before = process.umask(0o000); // a umask that would make a new file world-writable
    let result;
    try {
        result = writePrivateFile(destination, data);
    } finally {
        process.umask(before);
    }
    assert.deepEqual(result, { path: destination, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), mode: '0600', replaced: false });
    assert.ok(fs.readFileSync(destination).equals(data));
    assert.equal(fs.statSync(destination).mode & 0o777, 0o600);
    assert.deepEqual(names(dir), ['report.xlsx']);
    // an empty file and a Uint8Array are fine too
    assert.equal(writePrivateFile(path.join(fs.realpathSync(dir), 'empty.bin'), new Uint8Array(0)).bytes, 0);
    assert.equal(writePrivateFile(path.join(fs.realpathSync(dir), 'u8.bin'), new Uint8Array([1, 2, 3])).bytes, 3);
});

test('writePrivateFile never overwrites without force: a file that appeared since the check is kept and the write is refused, with nothing left behind', () => {
    const dir = fs.realpathSync(tmp());
    const destination = path.join(dir, 'report.xlsx');
    checkDestination(destination); // it was free when checked
    fs.writeFileSync(destination, 'somebody else\'s');
    usage(() => writePrivateFile(destination, Buffer.from('mine')), /appeared since it was checked/);
    assert.equal(fs.readFileSync(destination, 'utf8'), 'somebody else\'s');
    assert.deepEqual(names(dir), ['report.xlsx']);
});

test('with force the file is replaced atomically — the old content is whole until the new one is published — and the mode is 0600 again', () => {
    const dir = fs.realpathSync(tmp());
    const destination = path.join(dir, 'report.xlsx');
    fs.writeFileSync(destination, 'old content', { mode: 0o644 });
    fs.chmodSync(destination, 0o644);
    const result = writePrivateFile(destination, Buffer.from('new content'), { force: true });
    assert.equal(result.replaced, true);
    assert.equal(fs.readFileSync(destination, 'utf8'), 'new content');
    assert.equal(fs.statSync(destination).mode & 0o777, 0o600);
    assert.deepEqual(names(dir), ['report.xlsx']);
    // force on a name that is free is a plain write
    assert.equal(writePrivateFile(path.join(dir, 'fresh.bin'), Buffer.from('x'), { force: true }).replaced, false);
});

test('with force a symbolic link that appeared after the check is replaced and never written through: the file it pointed at keeps its content', () => {
    const dir = fs.realpathSync(tmp());
    const victim = path.join(dir, 'victim.txt');
    fs.writeFileSync(victim, 'precious');
    const destination = path.join(dir, 'report.xlsx');
    fs.writeFileSync(destination, 'old');
    const checked = checkDestination(destination, { force: true });
    // between the check and the write somebody swaps the report for a link to a file of theirs
    fs.unlinkSync(destination);
    fs.symlinkSync(victim, destination);
    writePrivateFile(checked.path, Buffer.from('new'), { force: true });
    assert.equal(fs.readFileSync(victim, 'utf8'), 'precious', 'the target of the link is untouched');
    assert.equal(fs.lstatSync(destination).isSymbolicLink(), false, 'the link itself was replaced, by a regular file');
    assert.equal(fs.readFileSync(destination, 'utf8'), 'new');
    assert.equal(fs.statSync(destination).mode & 0o777, 0o600);
    assert.deepEqual(names(dir), ['report.xlsx', 'victim.txt'], 'no temporary file is left');
});

test('a write that fails says so and leaves nothing: a directory that went away, a disk that refuses', () => {
    const dir = fs.realpathSync(tmp());
    const gone = path.join(dir, 'vanished');
    fs.mkdirSync(gone);
    const destination = path.join(gone, 'report.xlsx');
    fs.rmdirSync(gone);
    let error = null;
    try { writePrivateFile(destination, Buffer.from('x')); } catch (e) { error = e; }
    assert.ok(error instanceof DyError);
    assert.equal(error.code, 'FILE_WRITE_FAILED');
    assert.equal(error.exitCode, 1);
    assert.match(error.message, /nothing was left behind/);
    // a failure while writing: the temporary file is removed
    const target = path.join(dir, 'report.xlsx');
    const sync = mock.method(fs, 'fsyncSync', () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); });
    try {
        assert.throws(() => writePrivateFile(target, Buffer.from('x')), (e) => e.code === 'FILE_WRITE_FAILED' && /ENOSPC/.test(e.message));
    } finally {
        sync.mock.restore();
    }
    assert.deepEqual(names(dir), []);
});

test('on a file system without hard links the file is created exclusively where it belongs — nothing is overwritten, the mode is 0600, no temporary file is left', () => {
    const dir = fs.realpathSync(tmp());
    const link = mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('not supported'), { code: 'EPERM' }); });
    try {
        const result = writePrivateFile(path.join(dir, 'report.xlsx'), Buffer.from('content'));
        assert.equal(result.bytes, 7);
        assert.equal(fs.readFileSync(path.join(dir, 'report.xlsx'), 'utf8'), 'content');
        assert.equal(fs.statSync(path.join(dir, 'report.xlsx')).mode & 0o777, 0o600);
        assert.deepEqual(names(dir), ['report.xlsx']);
        // a file that is there is still not overwritten
        fs.writeFileSync(path.join(dir, 'taken.xlsx'), 'mine');
        usage(() => writePrivateFile(path.join(dir, 'taken.xlsx'), Buffer.from('theirs')), /appeared since/);
        assert.equal(fs.readFileSync(path.join(dir, 'taken.xlsx'), 'utf8'), 'mine');
        // and a write that fails after the file was created removes it
        let calls = 0;
        const real = fs.fsyncSync;
        const sync = mock.method(fs, 'fsyncSync', (fd) => { calls += 1; if (calls === 2) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); return real(fd); });
        try {
            assert.throws(() => writePrivateFile(path.join(dir, 'half.xlsx'), Buffer.from('half')), (e) => e.code === 'FILE_WRITE_FAILED');
        } finally {
            sync.mock.restore();
        }
        assert.deepEqual(names(dir), ['report.xlsx', 'taken.xlsx']);
    } finally {
        link.mock.restore();
    }
});

test('samePlace: the same file by its resolved directory (a link in the path), by its inode (a hard link, a link to the file), and not two files that only look alike', () => {
    const dir = tmp();
    const real = fs.realpathSync(dir);
    const file = path.join(dir, 'report.xlsx');
    fs.writeFileSync(file, 'x');
    assert.ok(samePlace(file, file));
    assert.ok(samePlace(file, path.join(real, 'report.xlsx')), 'a path through /var and the same one through /private/var');
    assert.ok(samePlace(file, path.join(dir, '.', 'report.xlsx')), 'a dot segment');
    fs.linkSync(file, path.join(dir, 'hard.xlsx'));
    assert.ok(samePlace(file, path.join(dir, 'hard.xlsx')), 'a hard link is the same file');
    fs.symlinkSync(file, path.join(dir, 'soft.xlsx'));
    assert.ok(samePlace(file, path.join(dir, 'soft.xlsx')), 'a symbolic link to the file is the same file');
    fs.writeFileSync(path.join(dir, 'other.xlsx'), 'x');
    assert.ok(!samePlace(file, path.join(dir, 'other.xlsx')), 'a file with the same content is not the same file');
    assert.ok(!samePlace(file, path.join(dir, 'missing.xlsx')));
    assert.ok(!samePlace(file, path.join(dir, 'no', 'such', 'dir.xlsx')));
    const via = path.join(tmp('pf-via'), 'link');
    fs.symlinkSync(dir, via);
    assert.ok(samePlace(file, path.join(via, 'report.xlsx')), 'through a link to the directory');
});

test('samePlace: two spellings of one directory on a disk that ignores letter case are one place, also for files that do not exist yet', (t) => {
    const dir = fs.realpathSync.native(tmp('pf-same'));
    const other = shouted(dir);
    if (other === null) {
        t.diagnostic('this file system tells upper case from lower case: the upper-case spelling is no path here, so there is nothing to find');
        return;
    }
    assert.ok(samePlace(path.join(dir, 'result.json'), path.join(other, 'result.json')), 'neither file exists: only the directory can say they are the same');
    assert.ok(!samePlace(path.join(dir, 'result.json'), path.join(other, 'rows.json')), 'another name is another file');
});

test('samePlace: two names in one directory that differ only in letter case are taken for one file on every disk — a disk that ignores case makes them one, and a report that is replaced is not worth the risk of asking', () => {
    const dir = tmp('pf-fold');
    assert.ok(samePlace(path.join(dir, 'Report.xlsx'), path.join(dir, 'report.xlsx')), 'neither file exists, so the disk cannot be asked');
    assert.ok(samePlace(path.join(dir, 'RESULT.JSON'), path.join(dir, 'result.json')));
    assert.ok(!samePlace(path.join(dir, 'report.xlsx'), path.join(dir, 'report.json')), 'another name is another file');
    assert.ok(!samePlace(path.join(dir, 'a', 'report.xlsx'), path.join(dir, 'b', 'report.xlsx')), 'the same name in two directories is two files');
    assert.ok(!samePlace(path.join(dir, 'report.xlsx'), path.join(dir, 'report.xlsx.bak')), 'a name that only begins like the other is another');
});
