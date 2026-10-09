// Preloaded only by test/qianchuan-material-tags-set-signal.test.mjs (node --import ./test/hermetic.mjs --import ./test/qianchuan-tags-set-signal-preload.mjs bin/dy.mjs qianchuan
// material-tags-set …): the REAL `qianchuan material-tags-set` on the real dispatcher, the real write base and the real bin/dy.mjs, with two things of a test put into the context main()
// made for it — the page transport of the suite's fake 素材库 (qianchuan-material-helpers.mjs: no Chrome, nothing leaves the process), on a platform that accepts the tag write and never
// shows it, so the read-back waits; and a ctx.sleep that lets the waits pass at once (no real time) except the one named by TAGS_PROBE_HOLD_WAIT (1 is the first wait), where it says
// `PROBE-HELD wait <n> <ms>` on stdout and never returns — the test sends its signal then. Without TAGS_PROBE_HOLD_WAIT nothing is held and the run ends as any run does. Every id, name
// and number is the helpers' made-up ones. Not a test file (no ".test." in the name).

import { SITE_COMMANDS } from '../src/cli.mjs';
import { freshState, materialPlatform, pageFactory, tagRow, video } from './qianchuan-material-helpers.mjs';

const hold = Number(process.env.TAGS_PROBE_HOLD_WAIT ?? 0);
// never ends — and keeps the process alive, as a timer of a real wait does (a bare unresolved promise would let the process drain and end with exit 13)
const forever = () => new Promise(() => { setInterval(() => {}, 1 << 30); });

const real = SITE_COMMANDS.qianchuan['material-tags-set'];
SITE_COMMANDS.qianchuan['material-tags-set'] = {
    ...real,
    async run(opts, ctx) {
        // video 3 carries an empty tags list; tag 2 is in the library: `--type video --id <video 3> --add <tag 2>` writes, and the platform never shows it
        const state = freshState({ videos: [video(1), video(2), video(3, { tags: [] })], tags: [tagRow(1), tagRow(2)], write: 'ignored' });
        ctx.makeTransport = pageFactory(materialPlatform(state)).make;
        let waits = 0;
        ctx.sleep = async (ms) => {
            waits += 1;
            if (waits === hold) {
                process.stdout.write(`PROBE-HELD wait ${waits} ${ms}\n`);
                await forever();
            }
        };
        return real.run(opts, ctx);
    },
};
