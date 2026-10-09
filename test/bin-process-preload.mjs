// Preloaded only by test/bin-process.test.mjs (node --import ./test/bin-process-preload.mjs bin/dy.mjs fxg exit-probe --code 76): one made-up
// command on the REAL dispatcher whose result and exit code are whatever the test asks for, so that what bin/dy.mjs does around main() (the exit
// code that stands, where the result goes when a pipe is gone) is tested through the real entry point. It sends nothing and reads nothing. Not a
// test file (no ".test." in the name).

import { SITE_COMMANDS } from '../src/cli.mjs';

SITE_COMMANDS.fxg['exit-probe'] = {
    options: { code: { type: 'string' }, note: { type: 'boolean' }, plain: { type: 'boolean' } },
    help: 'dy fxg exit-probe — test only',
    async run(opts, ctx) {
        // A note goes to stderr, as the identity advice and the warnings of a write do.
        if (opts.note) ctx.note('a note on stderr');
        return {
            exitCode: Number(opts.code ?? 0),
            // `plain`: a result that is not a write's (a read, a local command): no promise that it is printed anywhere else than stdout
            result: { executed: true, probe: true, marker: 'RESULT-OF-THE-RUN' },
            printIfOutFails: !opts.plain,
        };
    },
};
