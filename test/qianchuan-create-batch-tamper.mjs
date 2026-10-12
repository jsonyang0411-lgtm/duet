// Shared by the tests of `qianchuan plan-create-batch` that need the SINGLE command to answer something it never answers on a fake platform (not a test file: no ".test." in the name).
// The batch believes only what the single command's result says (create-batch-report.mjs readExecuted / readPreview): a result that reads VERIFIED_SUCCESS in every row and is still not a
// verified success by the batch's own rules, a run whose request left differently from the one previewed, a preview that comes back with an exit code. Today's single command does not
// produce these, so the tests make the single command's result be altered on its way to the batch.
//
// How: the batch module is read as TEXT and written again into a temporary directory with two changes only — every relative import is made absolute (so the copy shares every module with the
// real world: the same write base, the same interrupt registry, the same page transport), and `./plan-create-uni-product.mjs` is replaced by a wrapper that runs the REAL single command
// and then hands its result to the function the test has set (`tamperWith`). Nothing else of the batch is different: it is the real `run`, the real report, the real stop rule.
// The wrapper's function is called with (done, opts) — `done` is { exitCode, result } as the single command returned it, `opts` what the batch gave it (opts.execute tells a preview from a run);
// what it returns (when it returns something) is what the batch gets instead.
// Which single command is wrapped is the scene's: `tamperedBatch()` wraps plan-create-uni-product (the 全域 batch), `tamperedBatch('overall')` plan-create-overall-product (`--scene overall`); each is a
// copy of the batch module of its own, made once.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SRC = path.resolve(import.meta.dirname, '../src/commands/qianchuan');
const SLOT_NAME = 'dy.test.qianchuan-create-batch.tamper';
const SLOT = Symbol.for(SLOT_NAME);

/** The single command each scene's batch runs, by the specifier the batch module imports it with. */
const SINGLES = Object.freeze({ uni: './plan-create-uni-product.mjs', overall: './plan-create-overall-product.mjs' });
const loaded = {};

/** The batch command with its single command wrapped (the module namespace, to give to `makeGoBatch`). Made once per process and scene. */
export function tamperedBatch(scene = 'uni') {
    const single = SINGLES[scene];
    if (single === undefined) throw new Error(`no scene ${String(scene)}: ${Object.keys(SINGLES).join(', ')}`);
    loaded[scene] ??= (async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-qcb-tamper-'));
        const urlOf = (relative) => pathToFileURL(path.resolve(SRC, relative)).href;
        const wrapper = path.join(dir, 'single.mjs');
        fs.writeFileSync(wrapper, [
            `import * as real from ${JSON.stringify(urlOf(single))};`,
            `export async function run(opts, ctx) {`,
            `    const done = await real.run(opts, ctx);`,
            `    const alter = globalThis[Symbol.for(${JSON.stringify(SLOT_NAME)})];`,
            `    return typeof alter === 'function' ? (alter(done, opts) ?? done) : done;`,
            `}`,
            '',
        ].join('\n'));
        const original = fs.readFileSync(path.join(SRC, 'plan-create-batch.mjs'), 'utf8');
        let swapped = 0;
        const source = original.replace(/(\bfrom\s+)'(\.{1,2}\/[^']+)'/g, (_whole, from, specifier) => {
            if (specifier === single) swapped += 1;
            return `${from}${JSON.stringify(specifier === single ? pathToFileURL(wrapper).href : urlOf(specifier))}`;
        });
        if (swapped !== 1) throw new Error(`the batch module is expected to import the single command exactly once (found ${swapped})`);
        const copy = path.join(dir, 'plan-create-batch.mjs');
        fs.writeFileSync(copy, source);
        return import(pathToFileURL(copy).href);
    })();
    return loaded[scene];
}

/**
 * Runs `body` with `alter` as the function the wrapper hands every result of the single command to (see the top); the function is taken away again whatever happens.
 * `alter(done, opts, n)` gets the number of the call (1, 2, …) as a third argument.
 */
export async function tamperWith(alter, body) {
    let calls = 0;
    globalThis[SLOT] = (done, opts) => { calls += 1; return alter(done, opts, calls); };
    try {
        return await body();
    } finally {
        delete globalThis[SLOT];
    }
}

/** A deep copy of a result of the single command, to be altered by the test (the original is not touched). */
export const copyOf = (done) => ({ ...done, result: structuredClone(done.result) });
