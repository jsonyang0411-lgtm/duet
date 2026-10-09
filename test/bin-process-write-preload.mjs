// Preloaded only by test/bin-process-write.test.mjs (node --import ./test/hermetic.mjs --import ./test/bin-process-write-preload.mjs bin/dy.mjs fxg write-probe --execute --hold send):
// one made-up WRITE command on the REAL dispatcher, the real write base and the real bin/dy.mjs, whose transport is a stand-in that holds the request where the test asks
// it to (--hold send|body|verify|after|before|read), so that a signal can be sent to the real process at a chosen moment of a write run. It sends nothing to anything: the
// transport answers from memory, or never. Every id, endpoint and value is made up. Not a test file (no ".test." in the name).
//
// What it prints on stdout: one line `PROBE-HELD <where>` when it starts holding (the test sends its signal after reading it) and, when it is not held, the result of the
// run as any command prints it. Everything else on stderr is what the tool itself says.

import { SITE_COMMANDS } from '../src/cli.mjs';
import { onInterrupt } from '../src/interrupt.mjs';
import { requestLedger } from '../src/ledger.mjs';
import { SITES } from '../src/sites.mjs';
import { WRITE_OPTIONS, finishWrite, makeWriteTransport } from '../src/write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../src/write-plan.mjs';

const URL_ = 'https://fxg.jinritemai.com/probe/update';
// never ends — and keeps the process alive, as a request that is still on its way keeps it (a bare unresolved promise would let the process drain and end with exit 13)
const forever = () => new Promise(() => { setInterval(() => {}, 1 << 30); });
const heldHere = (where) => process.stdout.write(`PROBE-HELD ${where}\n`);
const answer = (body) => ({ sent: true, status: 200, text: JSON.stringify(body), responseURL: URL_, headerNames: [], redirect: null });

SITE_COMMANDS.fxg['write-probe'] = {
    options: { ...WRITE_OPTIONS, hold: { type: 'string' }, ids: { type: 'string' }, endpoint: { type: 'string' }, 'other-hook': { type: 'boolean' }, 'stuck-hook': { type: 'boolean' } },
    help: 'dy fxg write-probe — test only',
    async run(opts, ctx) {
        const site = SITES.fxg;
        const hold = opts.hold ?? 'none';
        const ids = (opts.ids ?? '101,102,103').split(',');
        if (opts['other-hook']) onInterrupt(async ({ write }) => { write('PROBE-OTHER-HOOK-RAN\n'); }); // what capture's hook is to the registry: another command's work to finish
        if (opts['stuck-hook']) onInterrupt(() => forever()); // one that never finishes
        if (hold === 'before') { heldHere('before'); await forever(); }
        // The ledger the real transports write to when DY_REQUEST_LOG is set: one line when the answer ARRIVES (src/ledger.mjs), whatever happens to the body after that.
        const ledger = requestLedger(ctx.env, { command: ctx.command });
        const stand = {
            kind: 'fake', site, requests: 0,
            async request(req, options) {
                stand.requests += 1;
                const note = (status) => ledger?.({ transport: 'fake', site: 'fxg', method: req.method, url: req.url, status, answered: true, purpose: options?.purpose ?? 'request' });
                if (req.method === 'GET') {
                    if (hold === 'read' || hold === 'verify') { heldHere(hold); await forever(); }
                    note(200);
                    return answer({ code: 0, msg: '', data: {} });
                }
                if (hold === 'send') { heldHere('send'); await forever(); } // handed over; never answered
                if (hold === 'body') { note(200); heldHere('body'); await forever(); } // the answer arrived (and is on the ledger); its body never does
                note(200);
                return answer({ code: 0, msg: '', data: {} });
            },
            describe: () => ({ kind: 'fake' }),
            close() {},
        };
        // the hook the dispatcher's ctx offers to tests: the transport factory makeTransport looks at (the ctx is the one main() made, so the invocation record stays valid)
        ctx.makeTransport = () => stand;
        const t = await makeWriteTransport(site, opts, ctx);
        const read = () => t.request({ method: 'GET', url: URL_, headers: [], body: null, bodyType: null }, { purpose: 'request' });
        if (hold === 'read') await read();
        const plans = ids.map((id) => ({ id, current: '10', desired: '20' }));
        const run = await runWritePlan({
            execute: opts.execute, plans, endpointName: opts.endpoint ?? 'probe/update', attempts: () => writeAttempts(t),
            send: () => sendWrite(t, site, {
                method: 'POST', url: URL_, headers: [['cookie', 'SECRET-HEADER-COOKIE']], bodyType: 'json',
                body: JSON.stringify({ ids, token: 'SECRET-BODY-TOKEN' }),
            }),
            verify: async (asked) => { await read(); return new Map(asked.map((p) => [p.id, '20'])); },
        });
        const done = finishWrite({ site, command: 'write-probe', execute: opts.execute, run, ctx });
        if (hold === 'after' || hold === 'preview') { heldHere(hold); await forever(); } // the run is over (a preview when the test gave no --execute): the command does not return
        return done;
    },
};
