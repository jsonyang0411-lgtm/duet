// Preloaded only by test/qianchuan-create-batch-overall-process.test.mjs (node --import ./test/hermetic.mjs --import ./test/qianchuan-create-batch-overall-preload.mjs bin/dy.mjs qianchuan plan-create-batch
// --scene overall …): the same as qianchuan-create-batch-preload.mjs for a batch of 商品乘方 plans — the REAL `qianchuan plan-create-batch` on the REAL dispatcher, the real write base, the real single
// command (plan-create-overall-product) and the real bin/dy.mjs, over the fake 千川 platform of test/qianchuan-create-batch-overall-helpers.mjs behind the real page transport, and a request held where the
// test asks (BATCH_HOLD=create2|pause2|between), so that a signal can be sent to the real process while the second create is in flight, while the second pause is in flight, and between two targets.
// It sends nothing to anything: the platform answers from memory, or never. Every id, endpoint and value is made up. Not a test file (no ".test." in the name).
//
// What it prints on stdout: one line `PROBE-HELD <where>` when the held request has arrived (the test sends its signal after reading it).
import { SITE_COMMANDS } from '../src/cli.mjs';
import * as realCommand from '../src/commands/qianchuan/plan-create-batch.mjs';
import { pageFactory } from './qianchuan-write-helpers.mjs';
import { batchPlatformOverall, freshOverallBatch, holdNth } from './qianchuan-create-batch-overall-helpers.mjs';

const hold = process.env.BATCH_HOLD ?? 'none';
const state = freshOverallBatch();
let waitHeld = false;
if (hold === 'create2' || hold === 'pause2') {
    const held = holdNth(state, hold === 'create2' ? 'create' : 'pause', 2);
    held.arrived.then(() => { process.stdout.write(`PROBE-HELD ${hold}\n`); });
    setInterval(() => {}, 1 << 30); // a request that is still on its way keeps the process alive
} else if (hold === 'between') {
    waitHeld = true;
    setInterval(() => {}, 1 << 30);
}
const factory = pageFactory(batchPlatformOverall(state));

SITE_COMMANDS.qianchuan['plan-create-batch'] = {
    ...realCommand,
    async run(opts, ctx) {
        // the transport factory the dispatcher's ctx offers to tests: the ctx is the one main() made, so the invocation record of this command line stays valid
        ctx.makeTransport = factory.make;
        if (waitHeld) {
            // the pause between two targets never ends: the process is "between targets" for as long as the test wants
            ctx.sleep = () => { process.stdout.write('PROBE-HELD between\n'); return new Promise(() => {}); };
        }
        return realCommand.run(opts, ctx);
    },
};
