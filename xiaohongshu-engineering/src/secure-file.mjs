// Writing a file that holds credentials or personal data (session export, `--raw` order results, capture with values).
//
// `fs.writeFileSync(f, text, { mode: 0o600 })` only applies the mode when it CREATES the file. Overwriting an existing
// 0644 file keeps 0644, and a chmod afterwards leaves the new content world-readable in between (and a swallowed
// chmod failure leaves it that way for good). So the content is never written into the existing file: it goes to a
// fresh 0600 file created in the same directory (O_EXCL, so no planted name or symlink is followed), the mode is
// checked on the open handle before any byte is written, and the file is renamed over the target. The target ends up
// owner-only or the call throws; nothing reports "mode 600" for a file that is not.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { XhsError } from './errors.mjs';

/**
 * Write `text` to `file` so that only the owner can read it, replacing whatever was there.
 * Returns `{ file, mode }` where `mode` is the permission bits actually on the written file (checked, not assumed).
 */
export function writeOwnerOnly(file, text) {
    const target = path.resolve(file);
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    let fd = null;
    try {
        fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
        // The umask can only remove bits from 0600, but do not rely on it: set and read back before writing.
        fs.fchmodSync(fd, 0o600);
        const bits = fs.fstatSync(fd).mode & 0o777;
        if ((bits & 0o077) !== 0) {
            throw new XhsError('UNSAFE_FILE_MODE', `cannot make ${file} owner-only (permission bits ${bits.toString(8)}); nothing was written`,
                { hint: 'Write to a directory on a filesystem that supports Unix permissions (e.g. your home directory).' });
        }
        fs.writeFileSync(fd, text);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = null;
        fs.renameSync(tmp, target);
        return { file: target, mode: bits };
    } catch (err) {
        if (fd !== null) { try { fs.closeSync(fd); } catch { /* already failing */ } }
        try { fs.unlinkSync(tmp); } catch { /* never created, or already gone */ }
        if (err instanceof XhsError) throw err;
        throw new XhsError('WRITE_FAILED', `cannot write ${file} owner-only: ${err.code || err.message}; nothing was written`,
            { hint: 'Check that the directory exists and is writable. Credentials are never written to a file that could not be locked down.' });
    }
}
