// A child process for test/http-write-probe-lock.test.mjs (not a test file: no ".test." in the name). It runs the probe's main() against the fake platform with a write that never answers,
// and says IN-FLIGHT on stdout the moment the write is handed to the network — so that the test can kill it, or interrupt it, at the one moment that matters. Nothing leaves the process.
//   node --import ./test/hermetic.mjs test/http-write-probe-child.mjs <session file> <baseline file> <report file>
import { A, BUDGET_PATH, fakePlatform, testPlan } from './http-write-probe-helpers.mjs';
import { main } from '../tools/http-write-probe.mjs';

const [sessionFile, baselineFile, out] = process.argv.slice(2);
const platform = fakePlatform({ plans: { [A]: testPlan() } });
const fetch = async (url, init) => {
    if (new URL(url).pathname !== BUDGET_PATH) return platform(url, init);
    process.stdout.write('IN-FLIGHT\n');
    return new Promise(() => {}); // the platform never answers
};
setInterval(() => {}, 1000); // (a promise that never settles keeps nothing alive by itself)
const code = await main(['--plan-id', A, '--from', '300', '--to', '400', '--identity-from', baselineFile, '--out', out, '--settle-ms', '0', '--go'], {
    env: { DY_SESSION_FILE: sessionFile, DY_HTTP_MIN_INTERVAL_MS: '0' }, fetch,
});
process.exit(code);
