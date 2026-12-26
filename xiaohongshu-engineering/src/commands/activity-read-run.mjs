// The read-only runs of the three 活动报名 write commands (activity-enroll, activity-sign, activity-delegate): `--check` and `--action records`. One transport is made for the run and
// every request goes through readPlatform, which refuses anything that is not a GET or a registered read query (src/read-guard.mjs) — a read-only run cannot write, whatever
// transport it uses; the commands' --execute runs go through runWriteCommand (page transport, the registered write, one send). This is kept apart from the command files because those
// files take --execute: test/paging-totals.test.mjs holds every file that takes --execute AND calls `withPage(` to the older writes' pattern, which does not fit a command that also
// has a read-only mode.

import { withPage } from './named.mjs';

/** Run `fn({ site, t, timeoutMs, transport })` with a connected transport (the page transport, or --transport http for reads), closing it afterwards. */
export function readRun(opts, ctx, fn) {
    return withPage(opts, ctx, fn);
}
