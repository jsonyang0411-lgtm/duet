// Work a command must finish before the process exits on Ctrl-C (or a plain kill). bin/dy.mjs runs the registered hooks, waits for them
// for a few seconds, then exits. `capture` uses it: Chrome lets a paused request go when the connection to it closes, so it answers the
// requests it has paused first, and it saves what it recorded (the file is otherwise written only at the end). The write base uses it too: while a
// write request is in flight (src/write-plan.mjs) a hook says on stderr which one it was, because nothing else would.

const hooks = new Set();
let registrations = 0;

/** What bin/dy.mjs gives ALL the hooks together before it exits: a hook that has work that must be done by then (capture's, closing the tab it opened) keeps its own clock to it. */
export const HOOK_MS = 4000;

/**
 * Register an async function to run on an interrupt; returns the function that unregisters it. The hook is called with `{ write }`: the function the
 * interrupt says things with (in bin/dy.mjs the one that wrote the generic line, i.e. stderr). A hook that has something to say says it there, and
 * must not throw out of it (a throwing hook is ignored, but it stops saying whatever it had left).
 */
export function onInterrupt(fn) {
    hooks.add(fn);
    registrations += 1;
    return () => hooks.delete(fn);
}

/** What is registered right now (a copy), and how many registrations there have been since the process started — for tests; nothing in the tool decides by it. */
export const interruptRegistry = () => ({ hooks: [...hooks], registrations });

/**
 * Run every registered hook at once (a hook that throws is ignored), waiting at most `timeoutMs` (HOOK_MS when none is given) for all of them. Each is handed
 * `{ write }`: `write` is what the interrupt handler says things with (stderr when none is given).
 */
export async function runInterruptHooks(timeoutMs = HOOK_MS, write = (text) => process.stderr.write(text)) {
    const all = Promise.allSettled([...hooks].map((fn) => Promise.resolve().then(() => fn({ write }))));
    await Promise.race([all, new Promise((resolve) => setTimeout(resolve, timeoutMs).unref())]);
}

/**
 * The function bin/dy.mjs installs for SIGINT, SIGTERM and SIGHUP: say what happened, run the hooks, exit; a second signal exits at once,
 * even while a hook is stuck. `write` may throw (the terminal can be gone); `exit` is process.exit in production.
 */
export function interruptHandler({ exit, write, message, code, timeoutMs }) {
    let stopping = false;
    return async () => {
        if (stopping) { exit(code); return; }
        stopping = true;
        try { write(message); } catch { /* the terminal is gone */ }
        await runInterruptHooks(timeoutMs, write);
        exit(code);
    };
}

const DEAD_STREAM = new Set(['EPIPE', 'EIO', 'ECONNRESET', 'ERR_STREAM_DESTROYED']);

/**
 * The 'error' handler bin/dy.mjs puts on stdout and stderr: a terminal that went away or a pipe whose reader is gone is ignored (without a
 * handler the first write to it is an unhandled error that ends the process in the middle of a signal handler's clean-up); any other stream
 * error is thrown, i.e. ends the process as an unhandled one would.
 */
export function ignoreDeadStream(err) {
    if (!DEAD_STREAM.has(err?.code)) throw err;
}
