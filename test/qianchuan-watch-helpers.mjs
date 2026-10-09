// Shared by the tests of the qc-assets package (not a test file: no ".test." in the name). The dispatcher (src/cli.mjs main) closes every page connection a command left open, after the
// command returned — a good thing for the process, and a blind spot for a test: "as many transports closed as made" is true even for a command that never closes its own. So the tests
// watch the command itself: `watch(factory)` wraps the factory's `make` and `wrap(module)` wraps the command's `run`; a transport counts as closed by the command only when `close()` was
// called before `run` returned. Deleting a `t.close()` of a command makes `unclosed()` non-zero, and the tests assert it is zero after every run.

/**
 * @param {{ make: Function }} factory  a test factory (its `make(site)` returns a transport); `make` is replaced in place
 * @returns {{ wrap: (module: object) => object, unclosed: () => number, made: () => number }}
 */
export function watch(factory) {
    const records = [];
    const state = { ended: false };
    const make = factory.make;
    factory.make = (...args) => {
        const t = make(...args);
        const record = { closedByCommand: false };
        const close = t.close.bind(t);
        t.close = () => {
            if (!state.ended) record.closedByCommand = true;
            return close();
        };
        records.push(record);
        return t;
    };
    return {
        wrap: (module) => ({
            ...module,
            async run(opts, ctx) {
                try {
                    return await module.run(opts, ctx);
                } finally {
                    state.ended = true;
                }
            },
        }),
        unclosed: () => records.filter((r) => !r.closedByCommand).length,
        made: () => records.length,
    };
}
