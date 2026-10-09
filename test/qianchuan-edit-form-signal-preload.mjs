// Preloaded only by test/qianchuan-edit-form-readback-signal.test.mjs (node --import ./test/hermetic.mjs --import ./test/qianchuan-edit-form-signal-preload.mjs bin/dy.mjs qianchuan
// plan-edit-qcpx …): the REAL `qianchuan plan-edit-qcpx` on the real dispatcher, the real write base and the real bin/dy.mjs, with two things of a test put into the context main() made
// for it — the page transport of the suite's fake 千川 platform behind the edit form (qianchuan-edit-form-helpers.mjs: no Chrome, nothing leaves the process), on a platform that applies the
// update and whose read-backs ALL carry a group of keys the plan did not have, so that the read-back waits through its whole schedule; and a ctx.sleep that lets the waits pass at once (no
// real time) except the one named by EDIT_PROBE_HOLD_WAIT (1 is the first wait), where it says `PROBE-HELD wait <n> <ms>` on stdout and never returns — the test sends its signal then.
// Without EDIT_PROBE_HOLD_WAIT nothing is held and the run ends as any run does. With EDIT_PROBE_REAL_WAIT_MS (a number of ms) every wait that is not held really lasts that long, whatever the
// schedule asks for, so that the run's own clock (no ctx.now is given here: it is the monotonic clock of a real run) has time to count. The plan is a long-term one (no dates): the run does not
// depend on the day it is made. Every id, name and number is the helpers' made-up ones. Not a test file (no ".test." in the name).

import { SITE_COMMANDS } from '../src/cli.mjs';
import { PLAN, formPlan, fresh, pageFactory, platform } from './qianchuan-edit-form-helpers.mjs';

const hold = Number(process.env.EDIT_PROBE_HOLD_WAIT ?? 0);
const realWait = Number(process.env.EDIT_PROBE_REAL_WAIT_MS ?? 0);
// never ends — and keeps the process alive, as a timer of a real wait does (a bare unresolved promise would let the process drain and end with exit 13)
const forever = () => new Promise(() => { setInterval(() => {}, 1 << 30); });

const real = SITE_COMMANDS.qianchuan['plan-edit-qcpx'];
SITE_COMMANDS.qianchuan['plan-edit-qcpx'] = {
    ...real,
    async run(opts, ctx) {
        const state = fresh({
            plans: { [PLAN]: formPlan({ scheduleType: 1, startTime: '', endTime: '' }) },
            // every read after the write carries a group of four keys the plan did not have: the read-back waits for them to go, and they never do
            detailPatch: (data) => { data.adDetailInfo.audience = { age: 0, audienceType: 0, district: 'all', locationType: 0 }; },
        });
        ctx.makeTransport = pageFactory(platform(state)).make;
        let waits = 0;
        ctx.sleep = async (ms) => {
            waits += 1;
            if (waits === hold) {
                process.stdout.write(`PROBE-HELD wait ${waits} ${ms}\n`);
                await forever();
            }
            if (realWait > 0) await new Promise((resolve) => { setTimeout(resolve, realWait); });
        };
        return real.run(opts, ctx);
    },
};
