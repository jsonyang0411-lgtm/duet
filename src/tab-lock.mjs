// Two `dy capture` runs on the same tab: the outer interception stops the requests, the inner one sees them go by and reports them as escapes that never
// happened (and each one's narrowing at the end is the other's surprise; the service worker bypass is a setting of the tab, so the first to end switches it off for the other). A
// lock file per tab, named after the tab's target id, makes the second run refuse instead. It only knows other dy processes of this user account (the directory is fixed, not
// the temp directory, whose place differs from one shell to another), not DevTools windows, not other tools; a lock whose process is gone is taken over.
//
// The file is made complete or not at all (written aside, then linked into place), so a second run never finds it half written; a stale one is replaced atomically and the
// replacement is checked by reading it back, which catches two runs that replace it one after the other. It does not catch two that take over the same stale lock within the same few
// microseconds (between one run's look at the holder and its rename): both can then think they hold it, and the first one's file is gone. Six runs started at the same moment, with and
// without a stale lock, never hit it; closing it would take a mutex of its own for the takeover.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { usageError } from './errors.mjs';

/** Is this process there? (EPERM: it exists and is another user's.) Exported for tests. */
export const pidAlive = (pid) => {
    try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
};

/** Where the lock files live: a directory of this user, outside the repository (like the session file). */
export const defaultLockDir = () => path.join(os.homedir(), '.douyin-engineering', 'locks');

const readHolder = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/**
 * Take the lock of the tab `targetId`. Throws a usage error (exit 2) naming the other run when it is alive. Returns { file, release(), warning? }; a lock that cannot be made at
 * all (no usable directory) is not an obstacle — the run goes on without it — but `warning` says so, because then a second capture on the tab would not be refused.
 */
export function acquireTabLock(targetId, { dir = defaultLockDir(), pid = process.pid, alive = pidAlive, now = () => new Date().toISOString() } = {}) {
    const file = path.join(dir, `dy-capture-tab-${String(targetId).replace(/[^A-Za-z0-9]/g, '')}.lock`);
    const release = () => {
        try {
            if (JSON.parse(fs.readFileSync(file, 'utf8')).pid === pid) fs.unlinkSync(file);
        } catch { /* gone or not ours */ }
    };
    const without = (why) => ({ file, release: () => {}, warning: `could not take the per-tab lock in ${dir} (${why}): a second dy capture on this tab would not be refused` });
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (err) { return without(err.code ?? err.message); }
    const tmp = path.join(dir, `.dy-lock-${pid}-${crypto.randomBytes(4).toString('hex')}.tmp`);
    const writeTmp = () => fs.writeFileSync(tmp, JSON.stringify({ pid, startedAt: now() }), { mode: 0o600 });
    try {
        writeTmp();
        for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
                fs.linkSync(tmp, file); // complete or not at all
                return { file, release };
            } catch (err) {
                if (err.code !== 'EEXIST') return without(err.code ?? err.message);
            }
            const holder = readHolder(file);
            if (holder?.pid && holder.pid !== pid && alive(holder.pid)) {
                throw usageError(`another dy capture (pid ${holder.pid}${holder.startedAt ? `, started ${holder.startedAt}` : ''}) is attached to this tab`,
                    'Two captures on one tab would report each other\'s interception as escapes. Wait for the other run to end (or stop it), then run this again.');
            }
            // a lock whose process is gone, one that cannot be read, or our own (an earlier run of this process that did not end): replaced in one step, then read back
            fs.renameSync(tmp, file);
            const after = readHolder(file);
            if (after?.pid === pid) return { file, release };
            if (after?.pid && alive(after.pid)) {
                throw usageError(`another dy capture (pid ${after.pid}${after.startedAt ? `, started ${after.startedAt}` : ''}) took this tab at the same moment`,
                    'Wait for the other run to end (or stop it), then run this again.');
            }
            writeTmp(); // (somebody's replacement is already gone again: make ours once more)
        }
        return without('the lock kept changing hands');
    } catch (err) {
        if (err?.exitCode !== undefined) throw err; // the usage error above
        return without(err.code ?? err.message);
    } finally {
        try { fs.unlinkSync(tmp); } catch { /* linked away, renamed, or never there */ }
    }
}
