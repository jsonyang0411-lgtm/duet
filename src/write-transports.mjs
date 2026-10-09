// The registry of write transports: which transports the write base has put under the record of a run, and what each was made for. A leaf module (it imports
// nothing) so that the write base (write-plan.mjs) and the core layer (qianchuan-account.mjs, which refuses to guess an advertiser account for a write) can both
// ask it without importing each other.
//
// What makes a transport a write transport is being in this WeakMap — not a property on the transport, which anything could set. Only write-plan.mjs
// (recordDirectRequests, called by makeWriteTransport for every transport a command gets) puts one in; a module that names markWriteTransport (or
// declareInvocation) is caught by the static scan of the commands (test/write-command.test.mjs). What the registry hands out is a frozen copy: nothing that asks
// for a transport's brand can change it.
//
// And what a brand says about `--execute` is not taken from the module either: it is the dispatcher's record of the command line (declareInvocation, called by
// main() from the parsed options before the command runs, kept against the ctx the dispatcher made for the invocation). The options a module holds are a plain
// object it may default, normalise or copy (`opts.execute ??= true`); the record is not.

const BRANDS = new WeakMap();
const INVOCATIONS = new WeakMap();

/** What the write base made `t` for — `{ execute, independent }`, frozen — or undefined when `t` is not a write transport. */
export const writeBrandOf = (t) => {
    const brand = t !== null && (typeof t === 'object' || typeof t === 'function') ? BRANDS.get(t) : undefined;
    return brand === undefined ? undefined : Object.freeze({ ...brand });
};

/** Whether `t` is a write transport (a command's transport: what makeWriteTransport returns). */
export const isWriteTransport = (t) => writeBrandOf(t) !== undefined;

/** Registers (or re-registers: the latest caller says what it is for) `t` as a write transport made for `{ execute, independent }`. */
export function markWriteTransport(t, { execute, independent }) {
    BRANDS.set(t, { execute: execute === true, independent: independent === true });
}

/**
 * The dispatcher's record of one invocation: whether the OPERATOR gave --execute (exactly `true`; anything else is a preview), kept against the `ctx` the dispatcher
 * made for it and frozen. Write-once: the first declaration for a ctx stands, whatever a later caller says. makeWriteTransport brands its transports with it.
 */
export function declareInvocation(ctx, { execute } = {}) {
    if (ctx === null || typeof ctx !== 'object') throw new TypeError('declareInvocation needs the ctx of the invocation');
    const known = INVOCATIONS.get(ctx);
    if (known !== undefined) return known;
    const record = Object.freeze({ execute: execute === true });
    INVOCATIONS.set(ctx, record);
    return record;
}

/** The record of the invocation `ctx` belongs to — or undefined: the dispatcher never declared it (a hand-made ctx, a copy of a real one). */
export const invocationOf = (ctx) => INVOCATIONS.get(ctx); // a WeakMap answers undefined for anything that is not an object
