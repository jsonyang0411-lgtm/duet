// A file this tool writes that holds the account's data (a downloaded report, the rows of a parsed one): where it may go and how it is written.
//
//   checkDestination(path, { force })   the usage checks, made BEFORE anything is asked of a platform (a result that cannot be saved after a request would be lost)
//   writePrivateFile(path, bytes, { force })   the write: a private temporary file in the same directory, then published without ever overwriting what is there
//
// THE RULES. The file goes OUTSIDE every git working tree (a report is business data, and a repository is where data leaks from) and outside this tool's own repository
// directory (an export of the repository has no .git and is still the repository); both are compared as the file system spells the paths, so a path typed in other letters on a
// disk that ignores letter case is still found to be inside. Its directory exists and is writable. A file that exists is not overwritten unless the caller says so (force), a
// symbolic link is refused (force or not: it is never followed or replaced), and a directory or any other kind of file is never touched. The new file is created with mode
// 0600 whatever the umask, written completely, flushed, and only then given its name — by link(2) when it must not replace anything (so a file that appeared since the check wins
// and the write is refused), by rename(2) when it may: rename replaces what is at the name — a link that appeared after the check included, which is replaced and never written
// through. A failed write leaves no temporary file behind.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DyError, usageError } from './errors.mjs';
import { insideGitTree } from './out-file.mjs';

/**
 * A path as the file system itself spells it: links resolved and, on a disk that ignores letter case (the default on a Mac), the letters the names have ON the disk — what two
 * spellings of one place have in common. (Node's own realpath does not fix the letters; the native one asks the system.) The path as given when it cannot be resolved.
 */
function canonical(file) {
    try { return fs.realpathSync.native(file); } catch { return file; }
}

/** This tool's own repository directory (the parent of src/) as the process was started; checkDestination resolves it with the file system's own spelling at each check. */
const TOOL_ROOT = path.resolve(import.meta.dirname, '..');

const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/**
 * Why `file` cannot be the destination of a private file, as a usage error (exit 2) — or the checked destination.
 * @param {string} file the path as given (relative to the working directory)
 * @param {{ force?: boolean, option?: string, toolRoot?: string }} [p] `option` is how the caller's option is spelled in a message; `toolRoot` is the directory of the tool (tests name another)
 * @returns {{ path: string, replace: boolean }} the absolute path (its directory resolved), and whether an existing file would be replaced
 */
export function checkDestination(file, { force = false, option = '--to', toolRoot = TOOL_ROOT } = {}) {
    if (typeof file !== 'string' || file === '') throw usageError(`${option} needs a file path`);
    if (file.includes('\0')) throw usageError(`${option} is not a usable path`);
    if (/[\\/]$/.test(file)) throw usageError(`${option} ${file} is a directory path: name the file`);
    const absolute = path.resolve(file);
    const dir = path.dirname(absolute);
    let real;
    try {
        if (!fs.statSync(dir).isDirectory()) throw usageError(`${option} ${file}: ${dir} is not a directory`);
        real = fs.realpathSync.native(dir);
        fs.accessSync(real, fs.constants.W_OK);
    } catch (error) {
        if (error?.exitCode === 2) throw error;
        throw usageError(`${option} ${file}: the directory ${dir} ${error?.code === 'ENOENT' ? 'does not exist' : error?.code === 'EACCES' ? 'is not writable' : 'cannot be used'}`, 'Nothing was asked of the platform; create the directory first.');
    }
    const target = path.join(real, path.basename(absolute));
    const tree = insideGitTree(target);
    if (tree !== null) {
        throw usageError(`${option} ${file} is inside a git working tree (${tree}): a report holds the account's data and does not belong in a repository`, 'Write it outside every repository (the evidence directory, a scratch directory).');
    }
    const root = canonical(toolRoot);
    if (within(target, root)) {
        throw usageError(`${option} ${file} is inside this tool's own directory (${root}): a report does not belong there`, 'Write it outside the repository.');
    }
    let replace = false;
    const existing = fs.lstatSync(target, { throwIfNoEntry: false });
    if (existing !== undefined) {
        if (existing.isSymbolicLink()) throw usageError(`${option} ${file} is a symbolic link: it is never followed or replaced`);
        if (!existing.isFile()) throw usageError(`${option} ${file} exists and is not a regular file`);
        if (!force) throw usageError(`${option} ${file} already exists and is not overwritten`, 'Pass --force to replace it, or name a new file.');
        replace = true;
    }
    return { path: target, replace };
}

/**
 * Whether two paths name the same file: the same place once the directory is resolved (a symbolic link in the path, /var → /private/var, the letters of the directory as the disk
 * spells them), or — when both exist — the same inode (a hard link, a link to the file), or two names in one directory that differ only in letter case. The last is one file on a
 * disk that ignores case (the default on a Mac) and cannot be told by its inode while neither exists yet; the disk is not asked: on every disk they are taken for one, because the
 * cost of being wrong is a report replaced by a result. The commands use it to refuse a result file that would replace the report it came from.
 */
export function samePlace(a, b) {
    const place = (file) => {
        const absolute = path.resolve(file);
        try {
            return path.join(fs.realpathSync.native(path.dirname(absolute)), path.basename(absolute));
        } catch {
            return absolute;
        }
    };
    const [x1, y1] = [place(a), place(b)];
    if (x1 === y1) return true;
    if (path.dirname(x1) === path.dirname(y1) && path.basename(x1).toLowerCase() === path.basename(y1).toLowerCase()) return true;
    try {
        const x = fs.statSync(a);
        const y = fs.statSync(b);
        return x.ino === y.ino && x.dev === y.dev;
    } catch {
        return false;
    }
}

// the errors of link(2) that mean "this file system cannot hard-link": the write then creates the file exclusively where it belongs
const NO_LINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK', 'ENOSYS']);

function writeAll(fd, bytes) {
    let at = 0;
    while (at < bytes.length) at += fs.writeSync(fd, bytes, at, bytes.length - at);
}

/**
 * Write `bytes` to `destination` (a path checkDestination accepted), 0600, complete or not at all.
 * @param {string} destination the path from checkDestination
 * @param {Buffer|Uint8Array} bytes
 * @param {{ force?: boolean }} [p] force: an existing regular file may be replaced
 * @returns {{ path: string, bytes: number, sha256: string, mode: '0600', replaced: boolean }}
 */
export function writePrivateFile(destination, bytes, { force = false } = {}) {
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const dir = path.dirname(destination);
    const temporary = path.join(dir, `.dy-write-${process.pid}-${crypto.randomBytes(6).toString('hex')}.part`);
    let fd;
    let created = false; // the destination itself was created by the fallback and must go if the write fails
    try {
        fd = fs.openSync(temporary, 'wx', 0o600);
        fs.fchmodSync(fd, 0o600);
        writeAll(fd, data);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        const replaced = force && fs.lstatSync(destination, { throwIfNoEntry: false })?.isFile() === true;
        if (force) {
            fs.renameSync(temporary, destination);
        } else {
            try {
                fs.linkSync(temporary, destination);
                fs.unlinkSync(temporary);
            } catch (error) {
                if (!NO_LINK.has(error?.code)) throw error;
                // no hard links here: create the destination exclusively, so nothing is overwritten all the same
                const out = fs.openSync(destination, 'wx', 0o600);
                created = true;
                try {
                    fs.fchmodSync(out, 0o600);
                    writeAll(out, data);
                    fs.fsyncSync(out);
                } finally {
                    fs.closeSync(out);
                }
                created = false;
            }
        }
        return { path: destination, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), mode: '0600', replaced };
    } catch (error) {
        if (error?.code === 'EEXIST') {
            throw usageError(`${destination} appeared since it was checked and is not overwritten`, 'Nothing was written. Pass --force to replace it, or name a new file.');
        }
        throw new DyError('FILE_WRITE_FAILED', `could not write ${destination} (${error?.code ?? 'error'}); nothing was left behind`);
    } finally {
        if (fd !== undefined) {
            try { fs.closeSync(fd); } catch { /* already closed */ }
        }
        if (created) {
            try { fs.unlinkSync(destination); } catch { /* it was not made */ }
        }
        try { fs.unlinkSync(temporary); } catch { /* published, or never made */ }
    }
}
