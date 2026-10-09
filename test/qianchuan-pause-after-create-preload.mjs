// Preloaded only by test/qianchuan-pause-after-create-process.test.mjs (node --import ./test/hermetic.mjs --import ./test/qianchuan-pause-after-create-preload.mjs bin/dy.mjs qianchuan plan-create-uni-product …):
// the REAL `qianchuan plan-create-uni-product` on the REAL dispatcher, the real write base and the real bin/dy.mjs, over the fake 千川 platform of the create tests (plus the plan table's
// operation endpoint) behind the real page transport — and a request held where the test asks (PAUSE_HOLD=create|pause|detail), so that a signal can be sent to the real process while the
// create is in flight, while the pause is in flight, and while the pause is answered and the plan has not been read as off yet. It sends nothing to anything: the platform answers from memory,
// or never. Every id, endpoint and value is made up. Not a test file (no ".test." in the name).
//
// What it prints on stdout: one line `PROBE-HELD <where>` when the held request has arrived (the test sends its signal after reading it).
import { SITE_COMMANDS } from '../src/cli.mjs';
import * as realCommand from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import { pageFactory } from './qianchuan-write-helpers.mjs';
import { product, withPause } from './qianchuan-pause-helpers.mjs';

const hold = process.env.PAUSE_HOLD ?? 'none';
const state = product.fresh();
if (hold !== 'none') {
    state.hold = { [hold]: new Promise(() => {}) }; // never answered
    state.arrived = { [hold]: () => { process.stdout.write(`PROBE-HELD ${hold}\n`); } };
    setInterval(() => {}, 1 << 30); // a request that is still on its way keeps the process alive
}
const factory = pageFactory(withPause(product.platform(state), state));

SITE_COMMANDS.qianchuan['plan-create-uni-product'] = {
    ...realCommand,
    async run(opts, ctx) {
        // the transport factory the dispatcher's ctx offers to tests: the ctx is the one main() made, so the invocation record of this command line stays valid
        ctx.makeTransport = factory.make;
        return realCommand.run(opts, ctx);
    },
};
