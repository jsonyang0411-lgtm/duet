import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import * as interrupt from '../src/interrupt.mjs';

const { interruptHandler, onInterrupt, runInterruptHooks } = interrupt;

// The two things the write base needs from the interrupt registry (src/interrupt.mjs): a hook is handed the function the interrupt says things with — the
// one that already carries the generic line on stderr — so that what a hook prints goes where that line went, and a test can see what is registered. Nothing
// here touches a platform, a transport or a file; the hooks are made up.

/** Registers `fn`, runs the registry once with `args`, and takes the hook out again whatever happened. */
async function runWith(fn, ...args) {
    const off = onInterrupt(fn);
    try {
        await runInterruptHooks(...args);
    } finally {
        off();
    }
}

test('a hook is handed the writer the registry is run with: what it says goes where the generic line went', async () => {
    const said = [];
    let handed;
    await runWith((arg) => { handed = arg; arg.write('from the hook\n'); }, 200, (text) => said.push(text));
    assert.deepEqual(said, ['from the hook\n']);
    assert.equal(typeof handed.write, 'function');
});

test('without a writer the hooks say things on stderr — the stream the generic line of bin/dy.mjs goes to', async () => {
    const written = [];
    const spy = mock.method(process.stderr, 'write', (text) => { written.push(String(text)); return true; });
    try {
        await runWith(({ write }) => { write('default writer\n'); }, 200);
    } finally {
        spy.mock.restore();
    }
    assert.deepEqual(written, ['default writer\n']);
});

test('interruptHandler runs the hooks with its own write: the generic line first, then what the hooks say, then the exit with the code it was given', async () => {
    const order = [];
    const off = onInterrupt(({ write }) => { write('the hook says this\n'); });
    try {
        await interruptHandler({ exit: (code) => order.push(`exit ${code}`), write: (text) => order.push(text.trim()), message: 'generic line\n', code: 130, timeoutMs: 200 })();
    } finally {
        off();
    }
    assert.deepEqual(order, ['generic line', 'the hook says this', 'exit 130']);
});

test('a writer that throws (the terminal is gone) does not stop the other hooks, the registry or the exit', async () => {
    const ran = [];
    const offA = onInterrupt(({ write }) => { ran.push('a'); write('x'); }); // throws inside the hook
    const offB = onInterrupt(async () => { ran.push('b'); });
    const exits = [];
    try {
        await interruptHandler({ exit: (code) => exits.push(code), write: () => { throw new Error('EPIPE'); }, message: 'generic\n', code: 130, timeoutMs: 200 })();
    } finally {
        offA();
        offB();
    }
    assert.deepEqual(ran.sort(), ['a', 'b']);
    assert.deepEqual(exits, [130]);
});

test('interruptRegistry shows the hooks registered now and how many registrations there have been: an unregistered hook is gone, the count does not go back', () => {
    const { interruptRegistry } = interrupt; // (looked up here, so that a registry that has none fails this test only)
    const before = interruptRegistry();
    const fn = () => {};
    const off = onInterrupt(fn);
    const during = interruptRegistry();
    assert.deepEqual(during.hooks, [...before.hooks, fn]);
    assert.equal(during.registrations, before.registrations + 1);
    off();
    off(); // unregistering twice is unregistering once
    const after = interruptRegistry();
    assert.deepEqual(after.hooks, before.hooks);
    assert.equal(after.registrations, before.registrations + 1, 'a registration that was taken back is still one that happened');
    assert.notEqual(after.hooks, interruptRegistry().hooks, 'every look is a copy: what a test does to it changes nothing');
});
