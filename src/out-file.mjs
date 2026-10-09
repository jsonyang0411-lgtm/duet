// The file `capture` writes: what can be checked about a path before the browser is touched, how the file is written (private, and a copy elsewhere when the
// path stopped working), and whether the path lies in a git working tree. The file holds request bodies as Chrome handed them over — tokens, account ids,
// business values — so it is created 0600 and the operator is told when it sits inside a repository.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Why `file` cannot be written, without touching it (null: nothing found). Exported for tests; the real check is probeOut().
 * The directory must exist and be a directory (a path below a plain file fails only at write time: ENOTDIR), a link must point somewhere that exists.
 */
export function outProblem(file) {
    const abs = path.resolve(file);
    try {
        const link = fs.lstatSync(abs, { throwIfNoEntry: false });
        if (link?.isSymbolicLink() && !fs.existsSync(abs)) return 'is a link to a place that does not exist';
        if (fs.existsSync(abs)) {
            if (fs.statSync(abs).isDirectory()) return 'is a directory';
            fs.accessSync(abs, fs.constants.W_OK);
        } else {
            const dir = path.dirname(abs);
            if (!fs.statSync(dir).isDirectory()) return 'a part of its path is not a directory';
            fs.accessSync(dir, fs.constants.W_OK);
        }
    } catch (err) {
        return err.code === 'ENOENT' ? 'its directory does not exist' : err.code === 'ENOTDIR' ? 'a part of its path is not a directory' : err.code === 'EACCES' ? 'is not writable' : String(err.message ?? err);
    }
    return null;
}

/**
 * Open the file for real, in append mode: an existing file is not changed, a missing one is created (0600). What outProblem() cannot see (a path below a plain
 * file, a read-only file system, a full disk) shows here, before the browser is touched. `created`: the file did not exist (remove it if the run
 * fails before it writes anything).
 */
export function probeOut(file) {
    const problem = outProblem(file);
    if (problem) return { problem, created: false };
    const abs = path.resolve(file);
    const existed = fs.existsSync(abs);
    try {
        fs.closeSync(fs.openSync(abs, 'a', 0o600));
        return { problem: null, created: !existed };
    } catch (err) {
        return { problem: err.code === 'EACCES' ? 'is not writable' : String(err.message ?? err), created: false };
    }
}

/** Write `text` to `file` with mode 0600. An existing file keeps its mode when it is written, so the mode is made private BEFORE anything is written (fchmod on the open file). */
export function writePrivate(file, text) {
    const fd = fs.openSync(file, 'w', 0o600);
    try {
        fs.fchmodSync(fd, 0o600);
        fs.writeFileSync(fd, text);
    } finally { fs.closeSync(fd); }
}

/**
 * Write the recording. When `file` cannot be written any more (its directory went away during the window), a copy goes to `fallbackDir` (0600) rather than
 * losing what was learned. Returns { path, fallback } — or { path: null, error } when even that failed.
 */
export function writeRecording(file, text, { fallbackDir = os.tmpdir() } = {}) {
    try {
        writePrivate(file, text);
        return { path: file, fallback: false };
    } catch (error) {
        const alt = path.join(fallbackDir, `dy-capture-recovered-${process.pid}-${Date.now()}.json`);
        try {
            writePrivate(alt, text);
            return { path: alt, fallback: true, error };
        } catch (fallbackError) {
            // (a copy whose write failed after it was opened is an empty private file named like a recording: not left behind)
            try { fs.unlinkSync(alt); } catch { /* it was never made */ }
            return { path: null, error, fallbackError };
        }
    }
}

/** The root of the git working tree `file` lies in (a `.git` directory or file above it), or null. */
export function insideGitTree(file) {
    let dir;
    try { dir = fs.realpathSync(path.dirname(path.resolve(file))); } catch { dir = path.dirname(path.resolve(file)); }
    for (;;) {
        if (fs.existsSync(path.join(dir, '.git'))) return dir;
        const up = path.dirname(dir);
        if (up === dir) return null;
        dir = up;
    }
}
