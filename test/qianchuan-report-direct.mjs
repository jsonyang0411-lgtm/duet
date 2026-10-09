// Runs a command module's `run(opts, ctx)` DIRECTLY — not through main() — with the ctx main() builds (src/cli.mjs), and checks what a write command owes its caller: the connection it opened
// is closed when it returns or throws, BY THE COMMAND. main() closes a page connection that is still open after a command is done (a safety net for a command that forgot), so a test that goes
// through main() cannot tell a command that forgot its own `t.close()` from one that did not; a direct run can. (Not a test file: no ".test." in the name.)
import assert from 'node:assert/strict';
import { parseArgs } from '../src/args.mjs';
import { DyError } from '../src/errors.mjs';
import { declareInvocation } from '../src/write-transports.mjs';

/**
 * `module.run` with the ctx of a dispatch and nothing else around it: no dispatcher, no safety net, no printing. The arguments go through the command's own option spec, as the dispatcher's
 * parse does. Returns what `run` returned (`out`) or threw (`error`), the notes it wrote to stderr, and the ctx (its `transports` are what the run made).
 */
export async function runDirect(module, name, argv, factory, { env = {}, now } = {}) {
    const { opts, positionals } = parseArgs(argv, { help: { type: 'boolean' }, ...module.options });
    assert.deepEqual(positionals, [], 'the arguments of a direct run are options only');
    const notes = [];
    const ctx = {
        env, note: (m) => notes.push(m), makeTransport: factory.make, fetch: undefined, now: now === undefined ? undefined : () => now,
        readChromeSession: undefined, httpUnsupported: undefined, command: `qianchuan ${name}`, transports: [],
    };
    declareInvocation(ctx, { execute: opts.execute === true }); // what main() does with the parsed options before it runs a command
    try {
        return { out: await module.run(opts, ctx), error: null, notes, ctx };
    } catch (error) {
        return { out: null, error, notes, ctx };
    }
}

/**
 * The cleanup of one write command, in every way a run can end, asserted right after `run` came back — so that deleting the command's `t.close()` turns this red:
 *   a preview, a write that went through, a failure AFTER the connection was opened (the tab holds no account), a write whose answer was lost, a wrong identity expectation,
 *   and two usage errors (no arguments; --transport http), which must not open a connection at all.
 * @param {object} p
 * @param {object} p.module     the command module
 * @param {string} p.name       its name
 * @param {string[]} p.argv     the arguments of one valid run, without --execute
 * @param {function} p.factoryOf  ({ write?, context? }) => a fresh fake page factory whose fake platform ends the write as `write` says ('ok' by default; 'lost' drops the connection after it was sent)
 * @param {string} p.shop       the shop id the fake identity answer returns
 * @param {string} p.otherShop  a shop id it does not return
 * @param {number} [p.now]      the clock of the run
 */
export async function assertClosesItself({ module, name, argv, factoryOf, shop, otherShop, now }) {
    const writesOf = (factory) => factory.ledger.filter((l) => l.purpose === 'write').length;
    const direct = async (args, options, label, made) => {
        const factory = factoryOf(options);
        const r = await runDirect(module, name, args, factory, { now });
        assert.equal(factory.made, made, `transports made (${label})`);
        assert.equal(factory.closed, factory.made, `the command itself closed every connection it opened — no dispatcher was there to do it (${label})`);
        assert.ok(factory.transports.every((t) => t.conn === null), `no connection of a finished run is left open (${label})`);
        assert.equal(r.ctx.transports.length, made, `the run's transports are the ones that were made (${label})`);
        return { ...r, factory };
    };
    const failed = (r, exitCode, label) => {
        assert.ok(r.error instanceof DyError, `${label}: thrown as the tool's own error (${r.error?.stack ?? 'nothing was thrown'})`);
        assert.equal(r.error.exitCode, exitCode, `${label}: exit ${exitCode}`);
    };
    // a preview: reads, no write
    const preview = await direct(argv, {}, 'a preview', 1);
    assert.equal(preview.error, null, preview.error?.message);
    assert.equal(preview.out.result.executed, false);
    assert.equal(writesOf(preview.factory), 0);
    // a write that went through: one write, and the connection is closed after the read-back too
    const done = await direct([...argv, '--execute', '--expect-shop-id', shop], {}, 'a write', 1);
    assert.equal(done.error, null, done.error?.message);
    assert.equal(done.out.result.executed, true);
    assert.equal(writesOf(done.factory), 1);
    // a failure after the connection was opened, inside the command: the open tab holds no account (a usage error), nothing was asked of the platform
    const noAccount = await direct(argv, { context: null }, 'no account in the tab', 1);
    failed(noAccount, 2, 'no account in the tab');
    assert.equal(noAccount.factory.sent.length, 0, 'no request reached the platform');
    // a write whose connection dropped after the request was handed over: the run ends with a result that says so, and the connection is closed
    const lost = await direct([...argv, '--execute'], { write: 'lost' }, 'a lost answer', 1);
    assert.equal(lost.error, null, lost.error?.message);
    assert.equal(lost.out.result.executed, true);
    assert.equal(writesOf(lost.factory), 1);
    // a wrong identity expectation: the run stops before the command sends anything, the connection that was opened for the check is closed
    const wrong = await direct([...argv, '--execute', '--expect-shop-id', otherShop], {}, 'a wrong shop', 1);
    failed(wrong, 79, 'a wrong shop');
    assert.equal(writesOf(wrong.factory), 0, 'nothing was written');
    // usage errors come before a connection exists
    failed(await direct([], {}, 'no arguments', 0), 2, 'no arguments');
    failed(await direct([...argv, '--transport', 'http'], {}, '--transport http', 0), 2, '--transport http');
}
