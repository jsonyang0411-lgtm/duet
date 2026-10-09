#!/usr/bin/env node
import { main } from '../src/cli.mjs';
import { EXIT } from '../src/errors.mjs';
import { ignoreDeadStream, interruptHandler } from '../src/interrupt.mjs';

// A pipe whose reader is gone (`| head`, a supervisor that closed its end, a killed log shipper) or a terminal that went away (SIGHUP) raises EPIPE (or EIO,
// ECONNRESET) on the next write. Nobody listening to that 'error' event makes Node end the process with exit 1, and that replaces the exit code of a run that may
// already have written (0, 76, 77 and 79 all read 1) and, for `capture`, ends the process in the middle of what a signal handler is finishing (measured with a
// fake Chrome: exit 1, nothing saved, nothing answered). Those codes are ignored here — emit() prints the result of a run that may have written on stderr when
// stdout is the one that is gone — and any other stream error still ends the process, as it did before.
for (const stream of [process.stdout, process.stderr]) stream.on('error', ignoreDeadStream);

// Ctrl-C, or a plain kill (SIGTERM) or a closed terminal (SIGHUP) or Ctrl-backslash (SIGQUIT, which a terminal can send by accident and which would otherwise end the process at
// once): say what it means, let the running command finish what must not be left half done (`capture` answers the requests it has paused and saves what it recorded; see
// src/interrupt.mjs), then exit. A second signal exits at once. SIGKILL cannot be handled.
const onSignal = interruptHandler({
    exit: (code) => process.exit(code),
    write: (text) => process.stderr.write(text),
    message: '[INTERRUPTED] stopped; a request already handed to the page may still have reached the platform\n',
    code: EXIT.INTERRUPTED,
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
    try { process.on(signal, onSignal); } catch { /* a platform that has no such signal */ }
}

// A Promise nobody handled (a module handed one where a plain value was expected, or forgot an await) must not end the process and turn the
// exit code of a run that may already have written into 1: it is said on stderr, digit runs masked, and the run's own exit code stands.
process.on('unhandledRejection', (reason) => {
    process.stderr.write(`[UNHANDLED_REJECTION] ${String(reason?.message ?? reason).replace(/\d{6,}/g, '<digits>')}\n`);
});

process.exitCode = await main(process.argv.slice(2));
